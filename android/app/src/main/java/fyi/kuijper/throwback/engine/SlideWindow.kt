package fyi.kuijper.throwback.engine

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async

/** The current slide and its neighbours share one cancellable request per photo, including in-flight loads. */
internal class SlideWindow<T>(
    private val scope: CoroutineScope,
    private val load: suspend (String) -> T,
) {
    private val requests = mutableMapOf<String, Deferred<Result<T>>>()

    suspend fun show(id: String, neighbours: List<String>): T {
        for (old in requests.keys.toList()) if (old != id && old !in neighbours) discard(old)
        val current = request(id)
        val result = current.await()
        if (result.isFailure) requests.remove(id)
        // The visible request takes priority. A slow neighbour cannot hold up the others.
        if (result.isSuccess) neighbours.forEach(::request)
        return result.getOrThrow()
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
    }

    fun clear() {
        requests.values.forEach { it.cancel() }
        requests.clear()
    }
}
