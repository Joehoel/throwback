package fyi.kuijper.throwback

import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.music.Music
import fyi.kuijper.throwback.music.MusicAction
import fyi.kuijper.throwback.music.MusicListener
import fyi.kuijper.throwback.music.Track
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/** Uses a real media session and a real second player through Android's notification access. */
class MusicTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as ThrowbackApp
    private val component = "${app.packageName}/${MusicListener::class.java.name}"
    private val plays = AtomicInteger()
    private val pauses = AtomicInteger()
    private val skips = AtomicInteger()
    private lateinit var music: Music
    private lateinit var session: MediaSession

    private fun shell(command: String) {
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes() }
    }

    @Before fun connect() {
        instrumentation.runOnMainSync {
            music = app.music
            session = MediaSession(app, "music")
            session.setPlaybackToLocal(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(),
            )
            session.setCallback(object : MediaSession.Callback() {
                override fun onPlay() { plays.incrementAndGet() }
                override fun onPause() { pauses.incrementAndGet(); state(PlaybackState.STATE_PAUSED) }
                override fun onSkipToNext() { skips.incrementAndGet() }
            }, Handler(Looper.getMainLooper()))
            session.setMetadata(
                MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, "Stille nacht")
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, "Koor")
                    .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888))
                    .build(),
            )
            state(PlaybackState.STATE_PAUSED)
            session.isActive = true
        }
        shell("cmd notification allow_listener $component")
    }

    @After fun disconnect() {
        instrumentation.runOnMainSync { session.release() }
        shell("cmd notification disallow_listener $component")
    }

    private fun state(state: Int) = session.setPlaybackState(
        PlaybackState.Builder().setState(state, 0, 1f)
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT).build(),
    )

    private suspend fun set(state: Int) = withContext(Dispatchers.Main) { state(state) }

    private suspend fun awaitTrack(present: Boolean): Track? =
        withTimeout(15_000) { music.track.first { (it?.playing == true) == present } }

    /** Stands in for the TV preview on the home screen. */
    private suspend fun preview() {
        val rate = 8000
        val track = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
            .setAudioFormat(
                AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            )
            .setBufferSizeInBytes(rate * 2).setTransferMode(AudioTrack.MODE_STATIC).build()
        track.write(ShortArray(rate), 0, rate)
        track.setLoopPoints(0, rate, -1)
        track.play()
        delay(1_000)
        track.release()
    }

    private suspend fun control(action: MusicAction) = withContext(Dispatchers.Main) { music.perform(action) }

    private suspend fun open() = withContext(Dispatchers.Main) { music.resumeInterrupted() }

    @Test fun interruptedMusicResumesAndOtherMusicStaysPaused() = runBlocking {
        // Nothing played beforehand: a TV preview alone must never start the paused player.
        withTimeout(15_000) { while (!music.hasAccess) delay(100) }
        delay(2_000)
        preview()
        open()
        assertEquals(0, plays.get())
        assertNull(music.track.value)

        // Paused by hand, without another player.
        set(PlaybackState.STATE_PLAYING)
        val track = checkNotNull(awaitTrack(true))
        assertEquals("Stille nacht", track.title)
        assertEquals("Koor", track.artist)
        assertNotNull(track.cover)
        set(PlaybackState.STATE_PAUSED)
        awaitTrack(false)
        open()
        assertEquals(0, plays.get())

        // Paused by the home screen.
        set(PlaybackState.STATE_PLAYING)
        awaitTrack(true)
        set(PlaybackState.STATE_PAUSED)
        awaitTrack(false)
        delay(500)
        preview()
        open()
        withTimeout(5_000) { while (plays.get() == 0) delay(50) }
        open()
        assertEquals(1, plays.get())

        // A busy TV reports the pause only after the preview.
        set(PlaybackState.STATE_PLAYING)
        awaitTrack(true)
        delay(1_500)
        preview()
        set(PlaybackState.STATE_PAUSED)
        awaitTrack(false)
        open()
        withTimeout(5_000) { while (plays.get() == 1) delay(50) }
        open()
        assertEquals(2, plays.get())

        // The slideshow controls the song, and a pause from there is never an interruption.
        set(PlaybackState.STATE_PLAYING)
        assertEquals(setOf(MusicAction.PlayPause, MusicAction.Next), checkNotNull(awaitTrack(true)).actions)
        control(MusicAction.Next)
        withTimeout(5_000) { while (skips.get() == 0) delay(50) }
        control(MusicAction.PlayPause)
        assertEquals("Stille nacht", awaitTrack(false)?.title)
        assertEquals(1, pauses.get())
        preview()
        open()
        assertEquals(2, plays.get())
        control(MusicAction.PlayPause)
        withTimeout(5_000) { while (plays.get() == 2) delay(50) }
    }
}
