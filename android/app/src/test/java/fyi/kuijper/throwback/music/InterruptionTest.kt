package fyi.kuijper.throwback.music

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InterruptionTest {
    private val interruption = Interruption<String>()

    // Slowest preview start measured on a KPN DIW7022.
    @Test fun `music interrupted by the TV preview resumes once`() {
        interruption.paused("Spotify", 10_000)
        interruption.otherPlayerStarted(11_744)
        assertEquals("Spotify", interruption.take(20_000))
        assertNull(interruption.take(20_001))
    }

    // Measured on 30 December 2026: the preview had already ended when Spotify reported its pause.
    @Test fun `music that reports its pause after the preview started resumes once`() {
        interruption.playing(10_000)
        interruption.otherPlayerStarted(30_108)
        interruption.paused("Spotify", 31_760)
        assertEquals("Spotify", interruption.take(37_500))
        assertNull(interruption.take(37_501))
    }

    @Test fun `opening the app while music plays does not hide a later interruption`() {
        interruption.playing(10_000)
        assertNull(interruption.take(20_000))
        interruption.otherPlayerStarted(30_000)
        interruption.paused("Spotify", 31_700)
        assertEquals("Spotify", interruption.take(37_000))
    }

    @Test fun `music someone pauses right after starting it stays paused`() {
        interruption.playing(10_000)
        interruption.otherPlayerStarted(10_045) // Its own player.
        interruption.paused("Spotify", 11_500)
        assertNull(interruption.take(15_000))
    }

    @Test fun `music someone pauses long after another player started stays paused`() {
        interruption.playing(10_000)
        interruption.otherPlayerStarted(20_000)
        interruption.paused("Spotify", 23_001)
        assertNull(interruption.take(27_000))
    }

    @Test fun `music someone paused before going home stays paused`() {
        interruption.paused("Spotify", 10_000)
        interruption.otherPlayerStarted(13_300)
        assertNull(interruption.take(20_000))
    }

    @Test fun `music paused without another player stays paused`() {
        interruption.paused("Spotify", 10_000)
        assertNull(interruption.take(12_500))
    }

    @Test fun `nothing starts when no music was playing beforehand`() {
        interruption.otherPlayerStarted(10_000)
        assertNull(interruption.take(12_500))
    }

    @Test fun `a new pause does not inherit an earlier interruption`() {
        interruption.paused("Spotify", 10_000)
        interruption.otherPlayerStarted(11_000)
        interruption.playing(12_000)
        interruption.paused("Spotify", 15_000)
        assertNull(interruption.take(18_000))
    }

    @Test fun `music does not start again after a long visit elsewhere`() {
        interruption.paused("Spotify", 10_000)
        interruption.otherPlayerStarted(11_300)
        assertNull(interruption.take(130_001))
    }
}
