package fyi.kuijper.throwback.engine

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/** One cancellable load per photo. Keep the current frame and evict distant neighbours first. */
internal class SlideWindow<T>(
    private val scope: CoroutineScope,
    private val budget: Long = Long.MAX_VALUE,
    private val weight: (T) -> Long = { 0 },
    private val load: suspend (String) -> T,
) {
    private val requests = mutableMapOf<String, Deferred<Result<T>>>()
    private val weights = mutableMapOf<String, Long>()
    private var priority = emptyList<String>()

    suspend fun show(id: String, neighbours: List<String>, verify: suspend (T) -> Unit = {}): T {
        priority = listOf(id) + neighbours
        for (old in requests.keys.toList()) if (old !in priority) discard(old)
        val current = request(id)
        val result = current.await()
        if (result.isFailure) discard(id)
        val value = result.getOrThrow()
        // The visible frame's last access check has priority over speculative work.
        verify(value)
        remember(id, value)
        if (weights.getValue(id) >= budget) {
            neighbours.forEach(::discard)
            return value
        }
        neighbours.forEach { neighbour ->
            val task = request(neighbour)
            scope.launch {
                val loaded = task.await().getOrNull() ?: return@launch
                if (requests[neighbour] === task) remember(neighbour, loaded)
            }
        }
        return value
    }

    private fun remember(id: String, value: T) {
        weights[id] = weight(value)
        for (candidate in priority.asReversed()) {
            if (weights.values.sum() <= budget || candidate == priority.first()) break
            discard(candidate)
        }
    }

    private fun request(id: String) = requests.getOrPut(id) {
        scope.async {
            try {
                Result.success(load(id))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            }
        }
    }

    fun discard(id: String) {
        requests.remove(id)?.cancel()
        weights.remove(id)
    }

    fun clear() {
        requests.values.forEach { it.cancel() }
        requests.clear()
        weights.clear()
        priority = emptyList()
    }
}
