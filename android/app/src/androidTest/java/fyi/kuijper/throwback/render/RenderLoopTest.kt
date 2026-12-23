package fyi.kuijper.throwback.render

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Use Android's real vsync queue and render looper, including a stop during an in-flight draw. */
class RenderLoopTest {
    @Test(timeout = 30_000) fun idleUntilRequestedAndOnlyContinuesDuringMotion() {
        val frames = LinkedBlockingQueue<Long>()
        var count = 0
        val loop = RenderLoop { now ->
            frames.add(now)
            ++count < 3
        }
        try {
            loop.requestFrame()
            val first = frames.take()
            val second = frames.take()
            val third = frames.take()
            assertTrue(first < second && second < third)
            assertNull(frames.poll(150, TimeUnit.MILLISECONDS))
            loop.requestFrame()
            assertTrue(frames.take() > third)
        } finally {
            loop.stop()
        }
    }

    @Test(timeout = 30_000) fun destructionWaitsEvenIfInterruptedAndDiscardsQueuedWork() {
        val events = ConcurrentLinkedQueue<String>()
        val drawing = CountDownLatch(1)
        val closing = CountDownLatch(1)
        val stopped = CountDownLatch(1)
        val loop = RenderLoop {
            drawing.countDown()
            closing.await()
            // Give an incorrectly non-blocking stop a chance to return mid-frame.
            stopped.await(100, TimeUnit.MILLISECONDS)
            events.add("frame posted")
            true
        }
        loop.requestFrame()
        drawing.await()
        loop.requestFrame()
        closing.countDown()
        Thread.currentThread().interrupt()
        try {
            loop.stop()
            events.add("surface released")
        } finally {
            stopped.countDown()
            assertTrue("Restore caller interrupt", Thread.interrupted())
        }
        assertEquals(listOf("frame posted", "surface released"), events.toList())
    }
}
