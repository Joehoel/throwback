package fyi.kuijper.throwback

import fyi.kuijper.throwback.engine.Playback
import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.Screen
import fyi.kuijper.throwback.remote.SettingsChange
import org.junit.Assert.*
import org.junit.Test

class TvControlTest {
    private val player = object : Playback {
        override var hasPhotos = true
        var position = 0
        var stopped = false
        override fun next() { position++ }
        override fun previous() { position-- }
        override fun setPaused(paused: Boolean) { stopped = paused }
    }

    private fun send(action: Action, screen: Screen = Screen.SHOW) =
        Command(action).applyTo(player, screen) { error("Unexpected settings change") }

    @Test fun repeatedPauseAndResumeAreIdempotentAndNavigationMovesOnce() {
        repeat(2) { assertTrue(send(Action.PAUSE)) }
        assertTrue(player.stopped)
        assertTrue(send(Action.NEXT))
        assertEquals(1, player.position)
        assertTrue(send(Action.PREVIOUS))
        assertEquals(0, player.position)
        assertTrue(player.stopped)
        repeat(2) { assertTrue(send(Action.RESUME)) }
        assertFalse(player.stopped)
    }

    @Test fun playbackRequiresTheForegroundShowAndPlaylist() {
        for (screen in Screen.entries - Screen.SHOW) {
            assertFalse(send(Action.NEXT, screen))
            assertFalse(send(Action.PAUSE, screen))
            assertTrue(send(Action.STATUS, screen))
        }
        player.hasPhotos = false
        assertFalse(send(Action.NEXT))
        assertEquals(0, player.position)
        assertFalse(player.stopped)
    }

    @Test fun settingsCanChangeOutsideTheShowWithoutMovingPlayback() {
        var applied: SettingsChange? = null
        val command = Command(Action.SETTINGS, SettingsChange(captions = false))
        assertTrue(command.applyTo(player, Screen.SETTINGS) { applied = it })
        assertEquals(SettingsChange(captions = false), applied)
        assertEquals(0, player.position)
    }
}
