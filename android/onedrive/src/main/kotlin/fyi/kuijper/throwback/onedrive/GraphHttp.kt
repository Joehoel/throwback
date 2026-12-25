package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.Failure
import fyi.kuijper.throwback.engine.SourceFailure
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
class GraphFailure(val code: Int) : SourceFailure(when (code) {
    403 -> Failure.Forbidden
    404 -> Failure.Missing
    429, 503 -> Failure.Busy
    else -> Failure.Unavailable
})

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

private const val CALL_TIMEOUT_MS = 30_000L

val oneDriveHttp = OkHttpClient.Builder()
    .followSslRedirects(false)
    .callTimeout(CALL_TIMEOUT_MS, TimeUnit.MILLISECONDS)
    .build()

/** A photo can be 50 MiB. Allow 100 kB/s on top of the usual limit. A stalled socket still ends sooner. */
fun OkHttpClient.forTransfer(bytes: Int): OkHttpClient =
    newBuilder().callTimeout(CALL_TIMEOUT_MS + bytes / 100, TimeUnit.MILLISECONDS).build()

/** A JSON error message may include part of a login response or a private download link. */
fun Response.readJson(): JSONObject = try {
    JSONObject(body.string())
} catch (_: JSONException) {
    throw GraphFailure(502)
}

/** Cancels the socket as well as the coroutine on a folder change or remote-control step. */
suspend fun <T> Call.read(block: (Response) -> T): T = withContext(Dispatchers.IO) {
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
    private val contentLookup = http.newBuilder().followRedirects(false).build()

    override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? =
        get(pathOrUrl, beforeRetry, parse = Response::readJson)

    override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit): ByteArray? {
        // Graph /content returns a temporary URL. Send Range only to that URL, without the bearer.
        val url = if (pathOrUrl.startsWith('/')) {
            get(pathOrUrl, beforeRetry, resolveContent = true) { response ->
                response.header("Location")?.takeIf { it.startsWith("https://") } ?: throw GraphFailure(502)
            }?.also {
                // A move or revocation during /content must stop the unauthenticated request.
                beforeRetry()
            } ?: return null
        } else pathOrUrl
        return get(url, beforeRetry, byteCount) { response ->
            if (response.code == 206 && response.header("Content-Range")?.startsWith("bytes 0-") != true) {
                throw GraphFailure(502)
            }
            // Some hosts ignore Range. Never buffer the whole file, even for a 200 response.
            val source = response.body.source()
            source.request(byteCount.toLong())
            source.buffer.readByteArray(minOf(byteCount.toLong(), source.buffer.size))
        }
    }

    private suspend fun <T> get(
        path: String,
        beforeRetry: suspend () -> Unit,
        byteCount: Int? = null,
        resolveContent: Boolean = false,
        parse: (Response) -> T,
    ): T? {
        val url = (if (path.startsWith('/')) base + path else path).toHttpUrlOrNull()
            ?: throw GraphFailure(502)
        // Pagination and delta URLs come from the server. Never attach credentials to a different origin.
        val download = byteCount != null
        if (url.username.isNotEmpty() || url.password.isNotEmpty()) throw GraphFailure(502)
        if (download) {
            if (!url.isHttps) throw GraphFailure(502)
        } else if (url.host != origin.host || url.scheme != origin.scheme || url.port != origin.port) {
            throw GraphFailure(502)
        }
        val builder = Request.Builder().url(url)
        val client = when {
            resolveContent -> contentLookup
            byteCount != null -> http.forTransfer(byteCount)
            else -> http
        }
        if (byteCount != null) builder.header("Range", "bytes=0-${byteCount - 1}")
        for (attempt in 0..MAX_RETRIES) {
            val request = if (download) builder.build() else builder.header("Authorization", "Bearer ${accessToken()}").build()
            var waitSeconds: Long? = null
            val result = client.newCall(request).read { response ->
                when (response.code) {
                    302 -> if (resolveContent) parse(response) else throw GraphFailure(302)
                    401 -> if (download) null else throw OneDriveAuth.ReauthRequired()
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
