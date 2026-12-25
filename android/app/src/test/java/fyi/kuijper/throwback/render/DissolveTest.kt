package fyi.kuijper.throwback.render

import fyi.kuijper.throwback.player.SlideClock
import org.junit.Assert.*
import org.junit.Test

class DissolveTest {
    private val a = Any()
    private val b = Any()
    private val c = Any()
    private val start = SlideClock.Idle.start(0, 8000, false)
    private val dissolve = Dissolve<Any>()
    private data class Layer(val image: Any, val progress: Float, val alpha: Int)
    private val layers = mutableListOf<Layer>()

    private fun draw(image: Any, clock: SlideClock, millis: Long): Boolean {
        layers.clear()
        return dissolve.draw(image, clock, millis * 1_000_000L) { photo, progress, alpha ->
            layers += Layer(photo, progress, alpha)
        }
    }

    @Test fun firstFrameIsOpaqueAndMetadataUpdatesDoNotRestartTheMove() {
        assertTrue(draw(a, start, 0))
        assertEquals(listOf(Layer(a, 0f, 255)), layers)
        assertTrue(draw(a, start, 4000))
        assertEquals(listOf(Layer(a, .5f, 255)), layers)
        assertFalse(draw(a, start, 8000))
        assertEquals(listOf(Layer(a, 1f, 255)), layers)
    }

    @Test fun sameMotionAt50And60HzAndFractionalRefreshEvenWithMissedFrames() {
        for (rate in listOf(50.0, 59.94, 60.0)) {
            val transition = Dissolve<Any>()
            for (tick in 0..(rate * 8).toInt() step 3) {
                val time = (tick * 1e9 / rate).toLong()
                transition.draw(a, start, time) { _, progress, _ ->
                    assertEquals(tick / rate / 8, progress.toDouble(), .000001)
                }
            }
            assertFalse(transition.draw(a, start, 8_000_000_000) { _, p, _ -> assertEquals(1f, p) })
        }
    }

    @Test fun pausedNavigationFadesIn200msAndResumeUsesOnlyTimeOnScreen() {
        draw(a, start, 2000)
        val paused = start.withPause(true, 2_000_000_000)
        assertFalse(draw(a, paused, 14000))
        assertEquals(listOf(Layer(a, .25f, 255)), layers)
        val next = paused.start(15_000_000_000, 8000, true)
        assertTrue(draw(b, next, 15000))
        assertEquals(listOf(Layer(a, .25f, 255)), layers)
        assertTrue(draw(b, next, 15100))
        assertEquals(listOf(Layer(a, .25f, 255), Layer(b, 0f, 128)), layers)
        assertFalse(draw(b, next, 15200))
        assertEquals(listOf(Layer(b, 0f, 255)), layers)
        assertTrue(draw(b, next.withPause(false, 50_000_000_000), 52000))
        assertEquals(listOf(Layer(b, .25f, 255)), layers)
    }

    @Test fun automaticDissolveHoldsTheLastVisiblePoseAndReleasesItAfter1500ms() {
        draw(a, start, 4000)
        val next = start.start(4_000_000_000, 8000, false)
        draw(b, next, 4000)
        draw(b, next, 4750)
        assertEquals(listOf(Layer(a, .5f, 255), Layer(b, .09375f, 128)), layers)
        draw(b, next, 5500)
        assertEquals(listOf(Layer(b, .1875f, 255)), layers)
    }

    @Test fun interruptingTheDissolveNeverFlashesAnInvisiblePhoto() {
        draw(a, start, 1000)
        draw(b, start.start(1_000_000_000, 8000, false), 1000)
        val latest = start.start(1_020_000_000, 8000, true)
        draw(c, latest, 1020)
        assertEquals(listOf(Layer(a, .125f, 255)), layers)
        draw(c, latest, 1220)
        assertEquals(listOf(Layer(c, .025f, 255)), layers)
    }

    @Test fun returningToTheOutgoingPhotoKeepsItsPose() {
        draw(a, start, 8000)
        draw(b, start.start(8_000_000_000, 8000, false), 8000)
        draw(b, start.start(8_000_000_000, 8000, false), 8500)
        assertFalse(draw(a, start.start(8_516_000_000, 8000, true), 8516))
        assertEquals(listOf(Layer(a, 1f, 255)), layers)
    }

    @Test fun recheckingTheSamePhotoDoesNotJumpBackToTheBeginning() {
        draw(a, start, 8000)
        val repeated = start.start(9_000_000_000, 8000, false)
        assertFalse(draw(a, repeated, 9000))
        assertEquals(listOf(Layer(a, 1f, 255)), layers)
    }
}
