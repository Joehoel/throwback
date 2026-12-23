package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.Telemetry
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphMedia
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
import java.io.IOException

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
    loadImage: suspend (String) -> SlideImage,
    private val settings: () -> SettingsSnapshot,
) : Playback {
    data class Frame(val photo: PhotoRow, val image: SlideImage)
    data class State(
        val frame: Frame? = null,
        val paused: Boolean = false,
        val userInitiated: Boolean = false,
        val failure: Exception? = null,
    )

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    private val images = SlideWindow(scope, loadImage)
    private var order: PhotoOrder? = null
    private var root: String? = null
    private var loop: Job? = null

    override val hasPhotos get() = order?.hasPhotos == true

    /** Install even an empty order before starting the scan, so no streamed batch can be missed. */
    suspend fun open(folderId: String, shuffle: Boolean) {
        if (root != folderId) {
            reset()
            val initial = withContext(Dispatchers.Default) { PhotoOrder(db.playlist(folderId), shuffle) }
            root = folderId
            order = initial
        } else {
            order?.shuffle = shuffle
        }
        runLoop()
    }

    fun update(folderId: String, upserts: List<PhotoKey>, removed: List<String>) {
        if (folderId != root) return
        val order = order ?: return
        val current = order.current
        order.update(upserts, removed)
        upserts.forEach { images.discard(it.id) }
        removed.forEach(images::discard)
        if (state.value.frame?.photo?.id in removed) _state.value = state.value.copy(frame = null)
        if (loop != null && (current == null || current in removed || upserts.any { it.id == current })) runLoop()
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
        val folderId = root ?: return
        val order = order ?: return
        loop = scope.launch {
            var manual = userInitiated
            while (isActive) {
                val playlist = order.playlist
                val id = playlist.current ?: return@launch
                val caption = try {
                    val photo = db.get(folderId, id) ?: throw GraphFailure(404)
                    val image = images.show(id, playlist.window(ahead = 2, behind = 1))
                    val frame = Frame(photo, image)
                    _state.value = State(frame, paused = state.value.paused, userInitiated = manual)
                    if (settings().captionEnabled && photo.description == null) launch { resolveCaption(frame) } else null
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Keep the last good photo and its own caption together through an outage.
                    reportFailure(e)
                    if (e is OneDriveAuth.ReauthRequired) return@launch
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

    private suspend fun resolveCaption(frame: Frame) {
        try {
            val text = withContext(Dispatchers.Default) { media.description(frame.photo) } ?: return
            db.saveCaption(frame.photo.rootId, frame.photo.id, text)
            if (state.value.frame === frame) {
                _state.value = state.value.copy(frame = frame.copy(photo = frame.photo.copy(description = text)))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: OneDriveAuth.ReauthRequired) {
            reportFailure(e)
        } catch (e: Exception) {
            Telemetry.captureHandled(e, "slideshow.caption")
        }
    }

    private fun reportFailure(e: Exception) {
        if (state.value.failure == null && e !is IOException && e !is OneDriveAuth.ReauthRequired) {
            if (e !is GraphFailure || e.code != 404) Telemetry.captureHandled(e, "slideshow.thumbnail")
        }
        _state.value = state.value.copy(failure = e)
    }
}
