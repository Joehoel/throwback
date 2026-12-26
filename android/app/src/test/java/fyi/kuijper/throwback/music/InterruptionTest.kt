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
        interruption.clear() // Playing again.
        interruption.paused("Spotify", 15_000)
        assertNull(interruption.take(18_000))
    }

    @Test fun `music does not start again after a long visit elsewhere`() {
        interruption.paused("Spotify", 10_000)
        interruption.otherPlayerStarted(11_300)
        assertNull(interruption.take(130_001))
    }
}
