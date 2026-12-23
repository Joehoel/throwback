package fyi.kuijper.throwback.onedrive

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Status only. Continuation URLs and response bodies may contain private data. */
class GraphFailure(val code: Int) : Exception("Microsoft Graph HTTP $code")

interface GraphHttp {
    suspend fun getJson(pathOrUrl: String): JSONObject = getJsonOrNull(pathOrUrl) ?: throw GraphFailure(404)
    suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit = {}): JSONObject?
    suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit = {}): ByteArray?

    /** Consume a page before requesting the next, so a large folder never has to fit in memory. */
    suspend fun paginate(firstPathOrUrl: String, onPage: suspend (JSONObject) -> Unit): JSONObject {
        var url = firstPathOrUrl
        while (true) {
            val page = getJson(url)
            onPage(page)
            if (page.isNull("@odata.nextLink")) return page
            val next = page.optStringOrNull("@odata.nextLink") ?: throw GraphFailure(502)
            if (next == url) throw GraphFailure(502)
            url = next
        }
    }
}

internal val oneDriveHttp = OkHttpClient.Builder()
    .callTimeout(30, TimeUnit.SECONDS)
    .build()

/** A JSON error message may include part of a login response or a private download link. */
internal fun Response.readJson(): JSONObject = try {
    JSONObject(body.string())
} catch (_: JSONException) {
    throw GraphFailure(502)
}

/** Cancels the socket as well as the coroutine on a folder change or remote-control step. */
internal suspend fun <T> Call.read(block: (Response) -> T): T = withContext(Dispatchers.IO) {
    suspendCancellableCoroutine { continuation ->
        continuation.invokeOnCancellation { cancel() }
        try {
            continuation.resume(execute().use(block))
        } catch (e: Exception) {
            continuation.resumeWithException(e)
        }
    }
}

class OkHttpGraphHttp(
    private val accessToken: suspend () -> String,
    private val base: String = "https://graph.microsoft.com/v1.0",
    private val http: OkHttpClient = oneDriveHttp,
) : GraphHttp {
    private val origin = base.toHttpUrl()

    override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? =
        get(pathOrUrl, beforeRetry, parse = Response::readJson)

    override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit): ByteArray? =
        get(pathOrUrl, beforeRetry, byteCount) { response ->
            // Some hosts ignore Range. Never buffer the whole file, even for a 200 response.
            val bytes = ByteArray(byteCount)
            val input = response.body.byteStream()
            var offset = 0
            while (offset < byteCount) {
                val n = input.read(bytes, offset, byteCount - offset)
                if (n < 0) break
                offset += n
            }
            if (offset == byteCount) bytes else bytes.copyOf(offset)
        }

    private suspend fun <T> get(
        path: String,
        beforeRetry: suspend () -> Unit,
        byteCount: Int? = null,
        parse: (Response) -> T,
    ): T? {
        val url = (if (path.startsWith('/')) base + path else path).toHttpUrlOrNull()
            ?: throw GraphFailure(502)
        // Pagination and delta URLs come from the server. Never attach credentials to a different origin.
        if (url.host != origin.host || url.scheme != origin.scheme || url.port != origin.port ||
            url.username.isNotEmpty() || url.password.isNotEmpty()
        ) throw GraphFailure(502)
        val builder = Request.Builder().url(url)
        if (byteCount != null) builder.header("Range", "bytes=0-${byteCount - 1}")
        for (attempt in 0..MAX_RETRIES) {
            val request = builder.header("Authorization", "Bearer ${accessToken()}").build()
            var waitSeconds: Long? = null
            val result = http.newCall(request).read { response ->
                when (response.code) {
                    401 -> throw OneDriveAuth.ReauthRequired("Graph HTTP 401")
                    404 -> null
                    429, 503 -> {
                        if (attempt == MAX_RETRIES) throw GraphFailure(response.code)
                        waitSeconds = response.header("Retry-After")?.toLongOrNull()?.takeIf { it >= 0 }
                            ?: (1L shl attempt)
                        null
                    }
                    in 200..299 -> parse(response)
                    else -> throw GraphFailure(response.code)
                }
            }
            val wait = waitSeconds ?: return result
            delay(TimeUnit.SECONDS.toMillis(wait))
            beforeRetry()
        }
        error("Retry limit reached")
    }

    private companion object {
        const val MAX_RETRIES = 4
    }
}
