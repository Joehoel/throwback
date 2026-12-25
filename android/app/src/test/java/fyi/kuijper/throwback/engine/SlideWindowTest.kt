package fyi.kuijper.throwback.engine

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class SlideWindowTest {
    @Test fun `prefetch is shared, a slow request cannot block its neighbours`() = runTest {
        val calls = mutableListOf<String>()
        val slow = CompletableDeferred<String>()
        val window = SlideWindow(backgroundScope) { id ->
            calls.add(id)
            if (id == "b") slow.await() else id
        }
        assertEquals("a", window.show("a", listOf("b", "c")) { it })
        runCurrent()
        assertEquals("c", window.show("c", listOf("b", "a")) { it })
        val next = async { window.show("b", listOf("a", "c")) { it } }
        runCurrent()
        slow.complete("loaded")
        assertEquals("loaded", next.await())
        assertEquals(listOf("a", "b", "c"), calls)
    }

    @Test fun `obsolete downloads cancel and clearing the window cancels everything`() = runTest {
        val cancelled = mutableListOf<String>()
        val window = SlideWindow(backgroundScope) { id ->
            if (id.startsWith("slow")) try { awaitCancellation() } finally { cancelled.add(id) }
            id
        }
        val old = async { window.show("slow1", emptyList()) { it } }
        runCurrent()
        assertEquals("a", window.show("a", listOf("slow2")) { it })
        runCurrent()
        assertTrue(old.isCancelled)
        assertEquals(listOf("slow1"), cancelled)
        window.clear()
        runCurrent()
        assertEquals(listOf("slow1", "slow2"), cancelled)
    }

    @Test fun `prefetch failures are isolated and can be retried`() = runTest {
        var fail = true
        val window = SlideWindow(backgroundScope) { id ->
            if (id == "b" && fail) throw IOException()
            id
        }
        assertEquals("a", window.show("a", listOf("b")) { it })
        runCurrent()
        assertTrue(runCatching { window.show("b", emptyList()) { it } }.exceptionOrNull() is IOException)
        assertEquals("a", window.show("a", listOf("b")) { it })
        runCurrent()
        // Back online: the failed prefetch must not be replayed when its turn comes.
        fail = false
        assertEquals("b", window.show("b", emptyList()) { it })
    }

    @Test fun verificationPrecedesPrefetchAndTheFarthestImageIsEvictedFirst() = runTest {
        val calls = mutableListOf<String>()
        val window = SlideWindow(backgroundScope, budget = 2L, weight = { 1L }) { id ->
            calls.add(id)
            id
        }
        window.show("a", listOf("b", "c")) { calls.add("verified") }
        runCurrent()
        assertEquals(listOf("a", "verified", "b", "c"), calls)
        window.show("b", listOf("c")) { it }
        runCurrent()
        assertEquals(1, calls.count { it == "b" })
        assertEquals(2, calls.count { it == "c" })
    }

    @Test fun eachLoadIsWeighedOnceAndEveryDisplayIsVerified() = runTest {
        val weighed = mutableListOf<String>()
        val window = SlideWindow(backgroundScope, weight = { id: String -> weighed.add(id); 1L }) { it }
        val displayed = mutableListOf<String>()
        for (id in listOf("a", "b", "a")) {
            val neighbours = listOf("a", "b", "c") - id
            assertEquals("display $id", window.show(id, neighbours) { displayed += it; "display $it" })
            runCurrent()
        }
        assertEquals(listOf("a", "b", "c"), weighed)
        assertEquals(listOf("a", "b", "a"), displayed)
    }

    @Test fun oversizedCurrentCancelsPrefetchButStaysVisible() = runTest {
        val calls = mutableListOf<String>()
        val window = SlideWindow(backgroundScope, budget = 1L, weight = { 2L }) { id -> id.also { calls += id } }
        repeat(2) {
            assertEquals("a", window.show("a", listOf("b")) { it })
            runCurrent()
        }
        assertEquals(listOf("a"), calls)
    }

    @Test fun failedVerificationStartsNoNeighbourDownloads() = runTest {
        val calls = mutableListOf<String>()
        val window = SlideWindow(backgroundScope) { id -> id.also { calls += id } }
        assertTrue(runCatching {
            window.show("a", listOf("b")) { throw PhotoUnavailable() }
        }.exceptionOrNull() is PhotoUnavailable)
        runCurrent()
        assertEquals(listOf("a"), calls)
    }
}
