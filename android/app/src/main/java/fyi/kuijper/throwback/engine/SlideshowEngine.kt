package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.db.withMetadata
import fyi.kuijper.throwback.library.EmbeddedMetadata
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.PhotoOrder
import fyi.kuijper.throwback.player.SlideClock
import fyi.kuijper.throwback.player.key
import fyi.kuijper.throwback.render.SlideImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

interface Playback {
    val hasPhotos: Boolean
    fun next()
    fun previous()
    fun setPaused(paused: Boolean)
}

private const val HEADER_TIMEOUT_MS = 5_000L
private const val STEP_PATIENCE_MS = 10_000L

/** Cursor changes, source membership and frame publication are serialized on main. */
class SlideshowEngine(
    private val db: PhotoDao,
    private val scope: CoroutineScope,
    private val nanoTime: () -> Long = System::nanoTime,
    private val settings: () -> SettingsSnapshot,
) : Playback {
    data class Frame(val photo: PhotoRow, val image: SlideImage)
    data class State(
        val frame: Frame? = null,
        val clock: SlideClock = SlideClock.Idle,
        val failure: Exception? = null,
        val hasPhotos: Boolean = frame != null,
        val pendingDates: Boolean = false,
        /** Failed attempts in a row to read file details. Playback continues, so Settings reports it. */
        val unreadable: Int = 0,
    ) {
        val paused get() = clock.paused
    }

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    override val hasPhotos get() = state.value.hasPhotos

    private data class Step(val forward: Boolean, val startedNanos: Long)
    private data class Slide(val image: PreparedPhoto, val metadata: EmbeddedMetadata?)

    private val slides = SlideWindow<Slide>(scope, 48L * 1024 * 1024, { it.image.bytes }) { id ->
        val member = selection?.get(id) ?: throw PhotoUnavailable()
        prepare(member.source, row(member))
    }
    private var selection: Selection? = null
    private var order: PhotoOrder? = null
    private var loop: Job? = null
    private var loadingStep: Step? = null // until its photo appears or fails
    private var dates: Job? = null
    private val openLock = Mutex()
    private val buffered = mutableListOf<() -> Unit>()
    private val revoked = mutableSetOf<PhotoSource>()
    private val hosts = MutableStateFlow(0)

    private suspend fun row(member: Selection.Member): PhotoRow {
        val key = member.key
        val row = db.get(member.source.scopeId, key.id)?.takeIf { it.version == key.version }
            ?: throw PhotoUnavailable()
        return if (row.version == null && key.metadataRead) {
            row.copy(year = key.year, taken = key.taken, metadataRead = true)
        } else row
    }

    // The same window owns both downloads. Start the header alongside the image, including
    // on a cold start. A slow or missing header must not hold up the slideshow indefinitely.
    private suspend fun prepare(source: PhotoSource, photo: PhotoRow): Slide = coroutineScope {
        val metadata = if (photo.metadataRead || !settings().captionEnabled) null else async {
            withTimeoutOrNull(HEADER_TIMEOUT_MS) { optionalMetadata { source.metadata(photo) } }.also(::countUnreadable)
        }
        val image = source.prepare(photo)
        Slide(image, metadata?.await())
    }

    /** Install a local order before starting the first scan. Both TV hosts reuse the active show. */
    suspend fun play(query: Photos): Unit = openLock.withLock {
        val shuffle = settings().shuffle
        val reuse = selection?.query === query
        if (reuse && loop?.isActive == true && order?.shuffle == shuffle) return
        if (!reuse) {
            reset()
            val candidates = Selection(query)
            selection = candidates
            val initial = try {
                // A difference needs complete negative membership before the first frame.
                for (source in query.exclusions) {
                    source.refresh()
                    val status = source.status.value
                    status.failure?.let { throw it }
                    if (status.lastCheckedAt == null) throw PhotoUnavailable()
                }
                // Reading a large library takes seconds on a TV. Download the first photo meanwhile.
                val opening = if (shuffle) candidates.opening(db::opening) else null
                if (selection !== candidates) return
                if (opening != null && hosts.value > 0) {
                    val member = checkNotNull(candidates[opening])
                    slides.preload(opening) { prepare(member.source, row(member)) }
                }
                withContext(Dispatchers.Default) {
                    // Opening a new selection always starts a refresh below.
                    PhotoOrder(candidates.initialKeys(db::playlist), shuffle, preferMetadata = true, startAt = opening)
                }
            } catch (e: Exception) {
                if (selection === candidates) reset()
                throw e
            }
            if (selection !== candidates) return
            // Remote settings can change while Room is loading the initial order.
            initial.shuffle = settings().shuffle
            order = initial
            _state.value = State(hasPhotos = initial.hasPhotos, pendingDates = candidates.pending.isNotEmpty())
            buffered.toList().also { buffered.clear() }.forEach { it() }
            if (selection !== candidates) return
            for (source in query.sources - revoked - query.exclusions) scope.launch {
                try {
                    source.refresh()
                } catch (_: PhotoUnavailable) {
                    if (selection === candidates) revoke(source.scopeId)
                }
            }
            resolvePending(candidates)
        } else {
            setShuffle(shuffle)
        }
        runLoop()
    }

    // Sample on each draw or batch, including periodic syncs. No status collector per host.
    private fun activeOrder(): PhotoOrder? = order?.apply {
        preferMetadata = selection?.query?.sources?.any { it !in revoked && it.status.value.syncing } == true
    }

    fun update(folderId: String, upserts: List<PhotoKey>, removed: List<String>) {
        val selection = selection ?: return
        val source = selection.source(folderId) ?: return
        if (source in revoked) return
        val order = activeOrder()
        if (order == null) {
            // Only the immutable query is safe to inspect while the initial selection loads.
            buffered += { update(folderId, upserts, removed) }
            return
        }
        val (changed, gone) = selection.update(source, upserts, removed)
        val current = order.current
        val shownId = state.value.frame?.photo?.let { row ->
            selection.source(row.rootId)?.id?.prefix?.plus(row.id)
        }
        order.update(changed, gone)
        changed.forEach { slides.discard(it.id) }
        gone.forEach(slides::discard)
        _state.value = state.value.copy(
            frame = state.value.frame?.takeUnless {
                shownId in gone || (it.photo.rootId == folderId && it.photo.id in removed)
            },
            hasPhotos = order.hasPhotos,
            pendingDates = selection.pending.isNotEmpty(),
        )
        if (loop != null && (current == null || current in gone || changed.any { it.id == current })) runLoop()
        resolvePending(selection)
    }

    fun revoke(scopeId: String) {
        val selection = selection ?: return
        val source = selection.source(scopeId) ?: return
        if (order == null) {
            buffered += { revoke(scopeId) }
            return
        }
        if (selection.query.sources.size == 1 || source in selection.query.exclusions) {
            reset()
            return
        }
        update(scopeId, emptyList(), selection.items(source))
        revoked.add(source)
    }

    fun recheckFrame() {
        // The first photo is still loading and gets its own access check before it appears.
        if (state.value.frame == null && state.value.failure == null) return
        slides.clear()
        _state.value = state.value.copy(frame = null)
        if (loop != null) runLoop()
    }

    /** The show outlives its hosts. Without a visible one it must not keep downloading for nobody. */
    fun hostStarted() { hosts.value++ }
    fun hostStopped() { hosts.value-- }

    fun stop() {
        loop?.cancel()
        loop = null
        slides.clear()
    }

    fun reset() {
        revoked.clear()
        buffered.clear()
        stop()
        dates?.cancel()
        dates = null
        selection = null
        order = null
        _state.value = State()
    }

    override fun next() = step(forward = true)
    override fun previous() = step(forward = false)

    /**
     * A step cancels the load before it, so pressing on while nothing happens would restart the download forever.
     * Let it finish. Turning back works at once, and a stalled photo can be skipped after a while.
     */
    private fun step(forward: Boolean) {
        val now = nanoTime()
        loadingStep?.let {
            if (it.forward == forward && now - it.startedNanos < STEP_PATIENCE_MS * 1_000_000) return
        }
        val playlist = activeOrder()?.playlist
        if (forward) playlist?.next() else playlist?.previous()
        runLoop(Step(forward, now))
    }

    override fun setPaused(paused: Boolean) {
        _state.value = state.value.copy(clock = state.value.clock.withPause(paused, nanoTime()))
    }

    fun setShuffle(shuffle: Boolean) {
        activeOrder()?.shuffle = shuffle
    }

    private fun runLoop(step: Step? = null) {
        loop?.cancel()
        loadingStep = step
        val selection = selection ?: return
        if (order == null) return
        loop = scope.launch {
            var manual = step != null
            while (isActive) {
                hosts.first { it > 0 }
                val playlist = activeOrder()?.playlist ?: return@launch
                val id = playlist.current ?: return@launch
                val member = selection[id] ?: return@launch
                val background = try {
                    val photo = row(member)
                    val frame = slides.show(
                        id, playlist.window(ahead = 2, behind = 1),
                        loadCurrent = { prepare(member.source, photo) },
                    ) { slide ->
                        val image = slide.image.forDisplay()
                        val details = slide.metadata?.takeUnless { photo.metadataRead && photo.version != null }
                        Frame(details?.let { enrich(photo, it) } ?: photo, image)
                    }
                    // A small album can stay in the window forever. Don't cache a failed read.
                    if (frame.photo.version != null && !frame.photo.metadataRead && settings().captionEnabled) {
                        slides.discard(id)
                    }
                    loadingStep = null
                    if (frame.photo != photo) updateOrder(selection, member, frame.photo)
                    _state.value = state.value.copy(
                        frame = frame, failure = null, hasPhotos = true,
                        clock = state.value.clock.start(nanoTime(), slideMillis(), manual),
                    )
                    // Even with captions off, collect dates for chronological order without waiting.
                    if (!frame.photo.metadataRead && !settings().captionEnabled) launch {
                        resolveMetadata(selection, member, frame)
                    } else null
                } catch (e: CancellationException) {
                    throw e
                } catch (_: PhotoUnavailable) {
                    discard(member)
                    return@launch
                } catch (e: Exception) {
                    currentCoroutineContext().ensureActive()
                    loadingStep = null
                    slides.discard(id)
                    val previous = state.value.frame?.takeUnless {
                        it.photo.id == member.key.id && it.photo.rootId == member.source.scopeId
                    }
                    _state.value = state.value.copy(frame = previous, failure = e)
                    null
                }
                // A failed load leaves the previous image and its motion intact until the retry.
                val clock = state.value.clock
                val deadline = if (state.value.failure == null) clock.durationMillis
                    else clock.elapsedMillis(nanoTime()) + slideMillis()
                awaitDeadline(deadline)
                background?.cancel()
                activeOrder()?.playlist?.next()
                manual = false
            }
        }
    }

    private fun slideMillis() = settings().slideSeconds * 1000L

    private suspend fun awaitDeadline(deadlineMillis: Long) {
        while (true) {
            val clock = state.first { !it.paused }.clock
            val remaining = deadlineMillis - clock.elapsedMillis(nanoTime())
            if (remaining <= 0) return
            // A pause changes the deadline. Metadata and index updates leave the clock alone.
            withTimeoutOrNull(remaining) { state.first { it.clock !== clock } }
        }
    }

    /** Date-filtered queries must also inspect candidates outside the current playback window. */
    private fun resolvePending(selection: Selection) {
        if (selection.pending.isEmpty() || dates?.isActive == true) return
        dates = scope.launch {
            var retryMillis = 60_000L
            while (isActive && selection.pending.isNotEmpty()) {
                for ((id, member) in selection.pending.toMap()) {
                    if (selection.pending[id] != member) continue
                    try {
                        resolveMetadata(selection, member, frame = null)
                    } catch (_: PhotoUnavailable) {
                        discard(member)
                    }
                }
                if (selection.pending.isNotEmpty()) {
                    delay(retryMillis)
                    retryMillis = minOf(retryMillis * 2, 60 * 60_000L)
                }
            }
        }
    }

    private fun updateOrder(selection: Selection, member: Selection.Member, photo: PhotoRow) {
        val (changed, _) = selection.update(member.source, listOf(photo.key()), emptyList())
        order?.update(changed)
    }

    private suspend fun resolveMetadata(selection: Selection, member: Selection.Member, frame: Frame?) {
        val photo = frame?.photo ?: row(member)
        try {
            val metadata = optionalMetadata { member.source.metadata(photo) }.also(::countUnreadable) ?: return
            currentCoroutineContext().ensureActive()
            if (selection !== this.selection || member.source in revoked) return
            val enriched = enrich(photo, metadata)
            if (frame == null) {
                if (enriched.metadataRead) update(photo.rootId, listOf(enriched.key()), emptyList())
            } else if (state.value.frame === frame) {
                _state.value = state.value.copy(frame = frame.copy(photo = enriched))
                updateOrder(selection, member, enriched)
            }
        } catch (_: PhotoUnavailable) {
            discard(member)
        }
    }

    // One damaged or unusual file is normal. A long series means that reading itself is broken.
    private fun countUnreadable(metadata: EmbeddedMetadata?) {
        val count = if (metadata == null) state.value.unreadable + 1 else 0
        if (count != state.value.unreadable) _state.value = state.value.copy(unreadable = count)
    }

    private suspend fun enrich(photo: PhotoRow, metadata: EmbeddedMetadata): PhotoRow {
        if (photo.version == null) return photo.withMetadata(metadata)
        return optionalMetadata { db.enrich(photo, metadata) ?: throw PhotoUnavailable() } ?: photo.withMetadata(metadata)
    }

    private suspend fun <T> optionalMetadata(read: suspend () -> T): T? =
        try {
            read()
        } catch (e: CancellationException) {
            throw e
        } catch (e: PhotoUnavailable) {
            throw e
        } catch (_: Exception) {
            null // Optional metadata. A later display or date pass can retry.
        }

    private fun discard(member: Selection.Member) {
        update(member.source.scopeId, emptyList(), listOf(member.key.id))
    }
}
