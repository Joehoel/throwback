package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.db.withMetadata
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.PhotoOrder
import fyi.kuijper.throwback.player.SlideClock
import fyi.kuijper.throwback.player.key
import fyi.kuijper.throwback.render.SlideImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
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
import kotlin.time.Duration

interface Playback {
    val hasPhotos: Boolean
    fun next()
    fun previous()
    fun setPaused(paused: Boolean)
}

enum class Order { Shuffle, Chronological }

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
    ) {
        val paused get() = clock.paused
    }

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    override val hasPhotos get() = state.value.hasPhotos

    private val images = SlideWindow<PreparedPhoto>(scope, 48L * 1024 * 1024, { it.bytes }) { id ->
        val member = selection?.get(id) ?: throw PhotoUnavailable()
        member.source.prepare(row(member), ImageSize())
    }
    private var selection: Selection? = null
    private var order: PhotoOrder? = null
    private var intervalMillis: Long? = null
    private var loop: Job? = null
    private var dates: Job? = null
    private val openLock = Mutex()
    private val buffered = mutableListOf<() -> Unit>()
    private val revoked = mutableSetOf<PhotoSource>()

    private suspend fun row(member: Selection.Member): PhotoRow {
        val key = member.key
        val row = db.get(member.source.scopeId, key.id)?.takeIf { it.version == key.version }
            ?: throw PhotoUnavailable()
        return if (row.version == null && key.metadataRead) {
            row.copy(year = key.year, taken = key.taken, metadataRead = true)
        } else row
    }

    /** Install a local order before starting the first scan. Both TV hosts reuse the active show. */
    suspend fun play(
        query: Photos,
        order: Order = if (settings().shuffle) Order.Shuffle else Order.Chronological,
        interval: Duration? = null,
    ): SlideshowEngine = openLock.withLock {
        val shuffle = order == Order.Shuffle
        val millis = interval?.inWholeMilliseconds
        require(millis == null || millis > 0) { "Slide interval must be positive" }
        val reuse = selection?.query === query
        if (reuse && loop?.isActive == true && this.order?.shuffle == shuffle && intervalMillis == millis) {
            return this
        }
        intervalMillis = millis
        if (!reuse) {
            reset()
            val beforeLoad = settings().shuffle
            val candidates = Selection(query)
            selection = candidates
            val initial = try {
                // A difference needs complete negative membership before the first frame.
                for (source in query.exclusions) {
                    source.refresh()
                    val status = source.status.value
                    status.failure?.let { throw it }
                    if (status.rootMissing || status.lastCheckedAt == null) throw PhotoUnavailable()
                }
                withContext(Dispatchers.Default) {
                    // Opening a new selection always starts a refresh below.
                    PhotoOrder(candidates.initialKeys(db::playlist), shuffle, preferMetadata = true)
                }
            } catch (e: Exception) {
                if (selection === candidates) reset()
                throw e
            }
            if (selection !== candidates) return this
            // Remote settings can change while Room is loading the initial order.
            val afterLoad = settings().shuffle
            if (afterLoad != beforeLoad) initial.shuffle = afterLoad
            this.order = initial
            _state.value = State(hasPhotos = initial.hasPhotos, pendingDates = candidates.pending.isNotEmpty())
            buffered.toList().also { buffered.clear() }.forEach { it() }
            if (selection !== candidates) return this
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
        return this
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
        changed.forEach { images.discard(it.id) }
        gone.forEach(images::discard)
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
        images.clear()
        _state.value = state.value.copy(frame = null)
        if (loop != null) runLoop()
    }

    fun stop() {
        loop?.cancel()
        loop = null
        images.clear()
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

    override fun next() {
        activeOrder()?.playlist?.next()
        runLoop(userInitiated = true)
    }

    override fun previous() {
        activeOrder()?.playlist?.previous()
        runLoop(userInitiated = true)
    }

    fun pause() = setPaused(true)
    fun resume() = setPaused(false)
    fun togglePause() = setPaused(!state.value.paused)

    override fun setPaused(paused: Boolean) {
        _state.value = state.value.copy(clock = state.value.clock.withPause(paused, nanoTime()))
    }

    fun setShuffle(shuffle: Boolean) {
        activeOrder()?.shuffle = shuffle
    }

    private fun runLoop(userInitiated: Boolean = false) {
        loop?.cancel()
        val selection = selection ?: return
        if (order == null) return
        loop = scope.launch {
            var manual = userInitiated
            while (isActive) {
                val playlist = activeOrder()?.playlist ?: return@launch
                val id = playlist.current ?: return@launch
                val member = selection[id] ?: return@launch
                val metadata = try {
                    val photo = row(member)
                    val visible = images.show(
                        id, playlist.window(ahead = 2, behind = 1),
                        loadCurrent = { member.source.prepare(photo, ImageSize()) },
                        display = PreparedPhoto::forDisplay,
                    )
                    currentCoroutineContext().ensureActive()
                    val frame = Frame(photo, visible)
                    _state.value = state.value.copy(
                        frame = frame, failure = null, hasPhotos = true,
                        clock = state.value.clock.start(nanoTime(), slideMillis(), manual),
                    )
                    if (!photo.metadataRead) launch { enrich(selection, member, frame) } else null
                } catch (e: CancellationException) {
                    throw e
                } catch (_: PhotoUnavailable) {
                    discard(member)
                    return@launch
                } catch (e: Exception) {
                    currentCoroutineContext().ensureActive()
                    images.discard(id)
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
                metadata?.cancel()
                activeOrder()?.playlist?.next()
                manual = false
            }
        }
    }

    private fun slideMillis() = intervalMillis ?: settings().slideSeconds * 1000L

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
                        enrich(selection, member, frame = null)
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

    private suspend fun enrich(selection: Selection, member: Selection.Member, frame: Frame?) {
        val photo = frame?.photo ?: row(member)
        try {
            val metadata = member.source.metadata(photo) ?: return
            currentCoroutineContext().ensureActive()
            if (selection !== this.selection || member.source in revoked) return
            val enriched = if (photo.version == null) photo.withMetadata(metadata)
                else db.enrich(photo, metadata) ?: return
            if (frame == null) {
                if (enriched.metadataRead) update(photo.rootId, listOf(enriched.key()), emptyList())
            } else if (state.value.frame === frame) {
                _state.value = state.value.copy(frame = frame.copy(photo = enriched))
                val (changed, _) = selection.update(member.source, listOf(enriched.key()), emptyList())
                order?.update(changed)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: PhotoUnavailable) {
            discard(member)
        } catch (_: Exception) {
            // Optional metadata. A later display or date pass can retry.
        }
    }

    private fun discard(member: Selection.Member) {
        update(member.source.scopeId, emptyList(), listOf(member.key.id))
    }
}
