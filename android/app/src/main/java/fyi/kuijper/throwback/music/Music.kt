package fyi.kuijper.throwback.music

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationManagerCompat
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** What someone can do with the music from the slideshow. */
enum class MusicAction { Previous, PlayPause, Next }

data class Track(
    val title: String,
    val artist: String?,
    val cover: Bitmap? = null,
    val playing: Boolean = true,
    /** Only what the music app supports right now. */
    val actions: Set<MusicAction> = emptySet(),
)

private const val COVER_PIXELS = 160
private const val QUIET_MILLIS = 10_000L

private val activeStates = setOf(
    PlaybackState.STATE_PLAYING, PlaybackState.STATE_BUFFERING,
    PlaybackState.STATE_FAST_FORWARDING, PlaybackState.STATE_REWINDING,
    PlaybackState.STATE_SKIPPING_TO_NEXT, PlaybackState.STATE_SKIPPING_TO_PREVIOUS,
    PlaybackState.STATE_SKIPPING_TO_QUEUE_ITEM,
)

/** Follows music from other apps while Android keeps [MusicListener] connected. Main thread only. */
class Music(context: Context) {
    private val app = context.applicationContext
    private val listener = ComponentName(app, MusicListener::class.java)
    private val sessions = app.getSystemService(MediaSessionManager::class.java)
    private val audio = app.getSystemService(AudioManager::class.java)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val connected = MutableStateFlow(false)

    private val _track = MutableStateFlow<Track?>(null)

    /** The music that plays, or that played last and is now paused. */
    val track: StateFlow<Track?> = _track.asStateFlow()

    private val watched = mutableMapOf<MediaSession.Token, Watched>()
    private var shown: Watched? = null
    private val interruption = Interruption<MediaController>()
    private val players = MutableStateFlow<Set<AudioPlaybackConfiguration>>(emptySet())
    private var coverUri: String? = null
    private var coverJob: Job? = null

    init {
        scope.launch {
            connected.collectLatest { if (it) follow() }
        }
    }

    val hasAccess get() = app.packageName in NotificationManagerCompat.getEnabledListenerPackages(app)

    internal fun setConnected(value: Boolean) { connected.value = value }

    /** Resume music that the home screen interrupted, once its TV preview has gone quiet. */
    suspend fun resumeInterrupted() {
        if (!connected.value) return
        // The preview can still start while this app opens.
        delay(PREVIEW_MILLIS)
        val quiet = withTimeoutOrNull(QUIET_MILLIS) { players.first { it.isEmpty() } } != null
        val music = interruption.take(SystemClock.elapsedRealtime())
        if (quiet) music?.transportControls?.play()
    }

    fun perform(action: MusicAction) {
        val current = shown ?: return
        val controls = current.controller.transportControls
        when (action) {
            MusicAction.Previous -> controls.skipToPrevious()
            MusicAction.Next -> controls.skipToNext()
            MusicAction.PlayPause -> if (current.active) {
                current.pausedHere = true
                controls.pause()
            } else controls.play()
        }
    }

    private suspend fun follow() {
        val handler = Handler(Looper.getMainLooper())
        val onSessions = MediaSessionManager.OnActiveSessionsChangedListener { watch(it.orEmpty()) }
        val onPlayers = object : AudioManager.AudioPlaybackCallback() {
            override fun onPlaybackConfigChanged(configs: List<AudioPlaybackConfiguration>) = updatePlayers(configs)
        }
        try {
            players.value = audio.activePlaybackConfigurations.media()
            audio.registerAudioPlaybackCallback(onPlayers, handler)
            sessions.addOnActiveSessionsChangedListener(onSessions, listener, handler)
            watch(sessions.getActiveSessions(listener))
            awaitCancellation()
        } catch (_: SecurityException) {
            // Access was revoked before Android disconnected the listener.
        } finally {
            sessions.removeOnActiveSessionsChangedListener(onSessions)
            audio.unregisterAudioPlaybackCallback(onPlayers)
            watch(emptyList())
            interruption.clear()
            players.value = emptySet()
        }
    }

    private fun List<AudioPlaybackConfiguration>.media() =
        filterTo(mutableSetOf()) { it.audioAttributes.usage == AudioAttributes.USAGE_MEDIA }

    private fun updatePlayers(configs: List<AudioPlaybackConfiguration>) {
        val current = configs.media()
        if ((current - players.value).isNotEmpty()) interruption.otherPlayerStarted(SystemClock.elapsedRealtime())
        players.value = current
    }

    private fun watch(controllers: List<MediaController>) {
        val tokens = controllers.map { it.sessionToken }
        for (token in watched.keys - tokens.toSet()) watched.remove(token)?.stop()
        for (controller in controllers) watched.getOrPut(controller.sessionToken) { Watched(controller) }
        publish()
    }

    private inner class Watched(val controller: MediaController) : MediaController.Callback() {
        private var state = controller.playbackState?.state
        val active get() = state in activeStates
        val paused get() = state == PlaybackState.STATE_PAUSED

        /** Paused from this app, so never an interruption. */
        var pausedHere = false
        var actions = controller.playbackState.musicActions()
            private set

        init {
            controller.registerCallback(this, Handler(Looper.getMainLooper()))
            if (active) interruption.playing(SystemClock.elapsedRealtime())
        }

        fun stop() = controller.unregisterCallback(this)

        override fun onPlaybackStateChanged(state: PlaybackState?) {
            val wasActive = active
            val changed = state?.state != this.state
            this.state = state?.state
            // Apps withdraw buttons briefly while they load the next song. Keep them in place.
            if (paused || this.state == PlaybackState.STATE_PLAYING) actions = state.musicActions()
            val now = SystemClock.elapsedRealtime()
            // Music also reports its position while playing. That must not hide a preview that just started.
            if (active) {
                if (changed) {
                    pausedHere = false
                    interruption.playing(now)
                }
            } else {
                if (pausedHere) interruption.clear()
                else if (wasActive && paused && controller.isMusic()) interruption.paused(controller, now)
                pausedHere = false
            }
            publish()
        }

        override fun onMetadataChanged(metadata: MediaMetadata?) = publish()
    }

    // Never restart a film or TV channel in the background.
    private fun MediaController.isMusic() =
        playbackInfo?.audioAttributes?.contentType == AudioAttributes.CONTENT_TYPE_MUSIC &&
            metadata?.text(MediaMetadata.METADATA_KEY_ARTIST) != null

    private fun PlaybackState?.musicActions(): Set<MusicAction> {
        val supported = this?.actions ?: 0
        fun has(flags: Long) = supported and flags != 0L
        return buildSet {
            if (has(PlaybackState.ACTION_SKIP_TO_PREVIOUS)) add(MusicAction.Previous)
            if (has(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE)) {
                add(MusicAction.PlayPause)
            }
            if (has(PlaybackState.ACTION_SKIP_TO_NEXT)) add(MusicAction.Next)
        }
    }

    private fun publish() {
        val current = watched.values.firstOrNull { it.active }
            ?: shown?.takeIf { it.paused && it in watched.values && it.controller.isMusic() }
        shown = current
        val metadata = current?.controller?.metadata
        val title = metadata?.text(MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
        if (title == null) {
            coverJob?.cancel()
            coverUri = null
            _track.value = null
            return
        }
        val artist = metadata.text(
            MediaMetadata.METADATA_KEY_ARTIST, MediaMetadata.METADATA_KEY_ALBUM_ARTIST,
            MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE,
        )
        val bitmap = metadata.description.iconBitmap
        val uri = metadata.description.iconUri?.toString().takeIf { bitmap == null }
        val loaded = _track.value?.cover.takeIf { uri != null && uri == coverUri }
        _track.value = Track(title, artist, bitmap ?: loaded, current.active, current.actions)
        if (uri == coverUri) return
        coverUri = uri
        coverJob?.cancel()
        if (uri != null) coverJob = scope.launch {
            val request = ImageRequest.Builder(app).data(uri).size(COVER_PIXELS).allowHardware(false).build()
            val cover = SingletonImageLoader.get(app).execute(request).image?.toBitmap() ?: return@launch
            _track.value = _track.value?.copy(cover = cover)
        }
    }

    private fun MediaMetadata.text(vararg keys: String) =
        keys.firstNotNullOfOrNull { getText(it)?.toString()?.takeIf(String::isNotBlank) }
}
