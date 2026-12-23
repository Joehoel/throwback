package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphMedia
import fyi.kuijper.throwback.onedrive.LibraryRoot
import fyi.kuijper.throwback.onedrive.OutsideLibrary
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.PhotoOrder
import fyi.kuijper.throwback.ui.SlideImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

interface Playback {
    val hasPhotos: Boolean
    fun next()
    fun previous()
    fun setPaused(paused: Boolean)
}

/** Shared by Activity and DreamService. All cursor changes and frame publication run on main. */
class SlideshowEngine(
    private val db: PhotoDao,
    private val media: GraphMedia,
    private val scope: CoroutineScope,
    loadImage: suspend (LibraryRoot, String) -> SlideImage,
    private val onReauth: () -> Unit = {},
    private val settings: () -> SettingsSnapshot,
) : Playback {
    data class Frame(val photo: PhotoRow, val image: SlideImage)
    data class State(
        val frame: Frame? = null,
        val paused: Boolean = false,
        val userInitiated: Boolean = false,
        val failure: Exception? = null,
        val hasPhotos: Boolean = frame != null,
    )

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    private val images = SlideWindow(scope) { id -> loadImage(checkNotNull(root), id) }
    private var order: PhotoOrder? = null
    private var root: LibraryRoot? = null
    private var loop: Job? = null

    override val hasPhotos get() = state.value.hasPhotos

    /** Install even an empty order before starting the scan, so no streamed batch can be missed. */
    suspend fun open(folder: LibraryRoot, shuffle: Boolean) {
        if (root != folder) {
            reset()
            val beforeLoad = settings().shuffle
            val initial = withContext(Dispatchers.Default) { PhotoOrder(db.playlist(folder.folderId), shuffle) }
            // A live settings change during the load takes precedence over the requested opening order.
            val afterLoad = settings().shuffle
            if (afterLoad != beforeLoad) initial.shuffle = afterLoad
            root = folder
            order = initial
            _state.value = state.value.copy(hasPhotos = initial.hasPhotos)
        } else {
            setShuffle(shuffle)
        }
        runLoop()
    }

    fun update(folderId: String, upserts: List<PhotoKey>, removed: List<String>) {
        if (folderId != root?.folderId) return
        val order = order ?: return
        val current = order.current
        order.update(upserts, removed)
        upserts.forEach { images.discard(it.id) }
        removed.forEach(images::discard)
        // Publish the frame and playlist availability together, including when a load never finished.
        _state.value = state.value.copy(
            frame = state.value.frame?.takeUnless { it.photo.id in removed },
            hasPhotos = order.hasPhotos,
        )
        if (loop != null && (current == null || current in removed || upserts.any { it.id == current })) runLoop()
    }

    /** Reconcile a folder change without reusing any frame or speculative load. */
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
        stop()
        root = null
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

    fun togglePause() = setPaused(!state.value.paused)

    override fun setPaused(paused: Boolean) {
        _state.value = state.value.copy(paused = paused)
    }

    fun setShuffle(shuffle: Boolean) {
        order?.shuffle = shuffle
    }

    private fun runLoop(userInitiated: Boolean = false) {
        loop?.cancel()
        val folder = root ?: return
        val order = order ?: return
        loop = scope.launch {
            var manual = userInitiated
            while (isActive) {
                val playlist = order.playlist
                val id = playlist.current ?: return@launch
                val caption = try {
                    val photo = db.get(folder.folderId, id) ?: throw GraphFailure(404)
                    val image = images.show(id, playlist.window(ahead = 2, behind = 1))
                    // A prefetched photo may have moved after it was decoded.
                    media.requirePhoto(folder, id)
                    val frame = Frame(photo, image)
                    _state.value = State(frame, paused = state.value.paused, userInitiated = manual)
                    if (settings().captionEnabled && photo.description == null) launch { resolveCaption(folder, frame) } else null
                } catch (e: CancellationException) {
                    throw e
                } catch (_: OutsideLibrary) {
                    discardMoved(folder, id)
                    return@launch
                } catch (e: OneDriveAuth.ReauthRequired) {
                    onReauth()
                    return@launch
                } catch (e: Exception) {
                    // Keep another good photo paired with its caption, never a failed replacement.
                    images.discard(id)
                    val previous = state.value.frame?.takeUnless { it.photo.id == id }
                    _state.value = state.value.copy(frame = previous, failure = e)
                    null
                }
                do {
                    delay(settings().slideSeconds * 1000L)
                } while (state.value.paused && isActive)
                caption?.cancel()
                order.playlist.next()
                manual = false
            }
        }
    }

    private suspend fun resolveCaption(folder: LibraryRoot, frame: Frame) {
        try {
            val text = withContext(Dispatchers.Default) { media.description(folder, frame.photo) } ?: return
            db.saveCaption(frame.photo.rootId, frame.photo.id, text)
            if (state.value.frame === frame) {
                _state.value = state.value.copy(frame = frame.copy(photo = frame.photo.copy(description = text)))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: OneDriveAuth.ReauthRequired) {
            onReauth()
        } catch (_: OutsideLibrary) {
            discardMoved(folder, frame.photo.id)
        } catch (_: Exception) {
            // Optional metadata. A later display retries the lookup.
        }
    }

    private fun discardMoved(folder: LibraryRoot, id: String) {
        if (root != folder) return
        update(folder.folderId, emptyList(), listOf(id))
    }
}
