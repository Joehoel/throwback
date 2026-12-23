package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.db.withMetadata
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.PhotoOrder
import fyi.kuijper.throwback.player.key
import fyi.kuijper.throwback.ui.SlideImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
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
    private val settings: () -> SettingsSnapshot,
) : Playback {
    data class Frame(val photo: PhotoRow, val image: SlideImage)
    data class State(
        val frame: Frame? = null,
        val paused: Boolean = false,
        val userInitiated: Boolean = false,
        val failure: Exception? = null,
        val hasPhotos: Boolean = frame != null,
        val pendingDates: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    override val hasPhotos get() = state.value.hasPhotos

    private val images = SlideWindow<PreparedPhoto>(scope, 48L * 1024 * 1024, { it.bytes }) { id ->
        val member = selection?.get(id) ?: throw PhotoUnavailable()
        member.source.prepare(row(member), ImageSize())
    }
    private var photos: Photos? = null
    private var selection: Selection? = null
    private var order: PhotoOrder? = null
    private var intervalMillis: Long? = null
    private var loop: Job? = null
    private var dates: Job? = null
    private val openLock = Mutex()
    private var opening = 0L
    private var loading: Photos? = null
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
        if (photos === query && loop?.isActive == true && this.order?.shuffle == shuffle && intervalMillis == millis) {
            return this
        }
        intervalMillis = millis
        if (photos !== query) {
            reset()
            val beforeLoad = settings().shuffle
            val generation = opening
            loading = query
            val candidates = Selection(query)
            val initial = try {
                withContext(Dispatchers.Default) {
                    val items = mutableMapOf<String, PhotoKey>()
                    for (source in query.sources) {
                        val (changed, removed) = candidates.update(source, db.playlist(source.scopeId), emptyList())
                        for (key in changed) items[key.id] = key
                        removed.forEach(items::remove)
                    }
                    PhotoOrder(items.values.toList(), shuffle)
                }
            } catch (e: Exception) {
                if (generation == opening) reset()
                throw e
            }
            if (generation != opening) return this
            // Remote settings can change while Room is loading the initial order.
            val afterLoad = settings().shuffle
            if (afterLoad != beforeLoad) initial.shuffle = afterLoad
            photos = query
            selection = candidates
            this.order = initial
            _state.value = State(hasPhotos = initial.hasPhotos, pendingDates = candidates.pending.isNotEmpty())
            loading = null
            buffered.toList().also { buffered.clear() }.forEach { it() }
            if (generation != opening) return this
            for (source in query.sources - revoked) scope.launch {
                try {
                    source.refresh()
                } catch (_: PhotoUnavailable) {
                    if (generation == opening) revoke(source.scopeId)
                }
            }
            resolvePending(candidates)
        } else {
            setShuffle(shuffle)
        }
        runLoop()
        return this
    }

    fun update(folderId: String, upserts: List<PhotoKey>, removed: List<String>) {
        if (loading?.sources?.any { it.scopeId == folderId } == true) {
            buffered += { update(folderId, upserts, removed) }
            return
        }
        val source = photos?.sources?.firstOrNull { it.scopeId == folderId } ?: return
        if (source in revoked) return
        val selection = selection ?: return
        val (changed, gone) = selection.update(source, upserts, removed)
        val order = order ?: return
        val current = order.current
        val visible = state.value.frame?.photo
        val shownId = visible?.let { row ->
            photos?.sources?.firstOrNull { it.scopeId == row.rootId }?.id?.prefix?.plus(row.id)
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
        if (loading?.sources?.any { it.scopeId == scopeId } == true) {
            buffered += { revoke(scopeId) }
            return
        }
        val source = photos?.sources?.firstOrNull { it.scopeId == scopeId } ?: return
        if (photos?.sources?.size == 1) {
            reset()
            return
        }
        update(scopeId, emptyList(), selection?.items(source).orEmpty())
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
        opening++
        loading = null
        revoked.clear()
        buffered.clear()
        stop()
        dates?.cancel()
        dates = null
        photos = null
        selection = null
        order = null
        _state.value = State()
    }

    override fun next() {
        order?.playlist?.next()
        runLoop(userInitiated = true)
    }

    override fun previous() {
        order?.playlist?.previous()
        runLoop(userInitiated = true)
    }

    fun pause() = setPaused(true)
    fun resume() = setPaused(false)
    fun togglePause() = setPaused(!state.value.paused)

    override fun setPaused(paused: Boolean) {
        _state.value = state.value.copy(paused = paused)
    }

    fun setShuffle(shuffle: Boolean) {
        order?.shuffle = shuffle
    }

    private fun runLoop(userInitiated: Boolean = false) {
        loop?.cancel()
        val selection = selection ?: return
        val order = order ?: return
        loop = scope.launch {
            var manual = userInitiated
            while (isActive) {
                val playlist = order.playlist
                val id = playlist.current ?: return@launch
                val member = selection[id] ?: return@launch
                val metadata = try {
                    val photo = row(member)
                    var visible: SlideImage? = null
                    images.show(id, playlist.window(ahead = 2, behind = 1)) { visible = it.forDisplay() }
                    currentCoroutineContext().ensureActive()
                    val frame = Frame(photo, checkNotNull(visible))
                    _state.value = state.value.copy(
                        frame = frame, userInitiated = manual, failure = null, hasPhotos = true,
                    )
                    if (!photo.metadataRead) launch { enrich(selection, member, photo, frame) } else null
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
                do {
                    delay(intervalMillis ?: (settings().slideSeconds * 1000L))
                } while (state.value.paused && isActive)
                metadata?.cancel()
                order.playlist.next()
                manual = false
            }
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
                        enrich(selection, member, row(member), null)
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

    private suspend fun enrich(selection: Selection, member: Selection.Member, photo: PhotoRow, frame: Frame?) {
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
