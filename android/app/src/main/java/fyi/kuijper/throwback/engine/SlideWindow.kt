package fyi.kuijper.throwback.engine

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/** One cancellable load per photo. Keep the current frame and evict distant neighbours first. */
internal class SlideWindow<T>(
    private val scope: CoroutineScope,
    private val budget: Long = Long.MAX_VALUE,
    private val weight: (T) -> Long = { 0 },
    private val load: suspend (String) -> T,
) {
    private val requests = mutableMapOf<String, Request>()
    private var priority = emptyList<String>()

    private inner class Request(fetch: suspend () -> T) {
        var bytes = 0L
        var failed = false

        // Insert into the window before a synchronous load can finish on Main.immediate.
        val task = scope.async(start = CoroutineStart.LAZY) {
            try {
                val value = fetch()
                ensureActive()
                bytes = weight(value)
                trim()
                Result.success(value)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed = true
                Result.failure(e)
            }
        }
    }

    /** Start the first photo before the order around it is known. */
    fun preload(id: String, load: suspend () -> T) {
        requests.getOrPut(id) { Request(load) }.task.start()
    }

    suspend fun <R> show(
        id: String,
        neighbours: List<String>,
        loadCurrent: suspend () -> T = { load(id) },
        display: suspend (T) -> R,
    ): R {
        priority = listOf(id) + neighbours
        for (old in requests.keys.toList()) if (old !in priority) discard(old)
        // A prefetch that failed during a brief outage says nothing about the connection now.
        if (requests[id]?.failed == true) discard(id)
        val current = requests.getOrPut(id) { Request(loadCurrent) }
        val value = current.task.await().getOrElse {
            discard(id)
            throw it
        }

        // Even a cached slide needs a fresh access check before speculative work starts.
        val visible = display(value)
        currentCoroutineContext().ensureActive()
        if (current.bytes >= budget) {
            neighbours.forEach(::discard)
        } else {
            for (next in neighbours) requests.getOrPut(next) { Request { load(next) } }.task.start()
        }
        return visible
    }

    private fun trim() {
        for (candidate in priority.asReversed()) {
            if (candidate == priority.first() || requests.values.sumOf { it.bytes } <= budget) break
            discard(candidate)
        }
    }

    fun discard(id: String) {
        requests.remove(id)?.task?.cancel()
    }

    fun clear() {
        requests.values.forEach { it.task.cancel() }
        requests.clear()
        priority = emptyList()
    }
}
