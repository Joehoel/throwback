package fyi.kuijper.throwback.render

import org.junit.Assert.*
import org.junit.Test

class OutputSizeTest {
    @Test fun photoLayerNeverExceedsTheViewOrTheMemoryLimit() {
        assertEquals(1920 to 1080, bufferSize(1920, 1080, false))
        assertEquals(1280 to 720, bufferSize(1280, 720, true))
        assertEquals(3840 to 2160, bufferSize(3840, 2160, false))
        assertEquals(3840 to 2160, bufferSize(7680, 4320, false))
        assertEquals(1920 to 1080, bufferSize(3840, 2160, true))
        assertNull(bufferSize(0, 0, false))
    }

    @Test fun ignoresIdleTimeAndAnOccasionalSlowFrame() {
        val monitor = SlowFrames(50f)
        repeat(30) { n ->
            val start = n * 10_000_000_000L + 1
            assertFalse(monitor.overloaded(start, true))
            assertFalse(monitor.overloaded(start + 20_000_000L, true))
            assertFalse(monitor.overloaded(start + if (n == 0) 80_000_000L else 40_000_000L, false))
        }
    }

    @Test fun sustainedMissesAt50And60HzTriggerDownsizing() {
        for (rate in listOf(50f, 59.94f, 60f)) {
            val monitor = SlowFrames(rate)
            var time = 1L
            val period = (1e9 / rate).toLong()
            repeat(60) { index ->
                assertFalse(monitor.overloaded(time, true))
                time += if (index % 4 == 0) period * 2 else period
            }
            assertTrue(monitor.overloaded(time, true))
        }
    }
}
