package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

class GraphHttpTest {
    private val requests = mutableListOf<Request>()

    private fun graph(vararg codes: Int, body: String = "{}", location: String? = null): GraphHttp {
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            val status = codes[requests.size]
            requests.add(request)
            Response.Builder()
                .request(request)
                .protocol(Protocol.HTTP_1_1)
                .code(status)
                .header("Retry-After", "0")
                .header("Content-Range", "bytes 0-7/8")
                .apply { if (location != null && status == 302) header("Location", location) }
                .message("test")
                .body(body.toResponseBody())
                .build()
        }.build()
        return OkHttpGraphHttp({ "test-token" }, http = client)
    }

    @Test fun `rate limits and unavailable responses retry with a finite budget`() = runBlocking {
        val http = graph(429, 503, 200, 503, 503, 503, 503, 503)
        assertNotNull(http.getJson("/item"))
        assertEquals(3, requests.size)
        val error = runCatching { http.getJson("/item") }.exceptionOrNull()
        assertEquals(503, (error as GraphFailure).code)
        assertEquals(8, requests.size)
    }

    @Test fun `a moved item blocks the retry of both content and thumbnail requests`() = runBlocking {
        val http = graph(429, 503)
        val bytes = runCatching { http.getBytes("/content", 3) { throw PhotoUnavailable() } }
        assertTrue(bytes.exceptionOrNull() is PhotoUnavailable)
        val link = runCatching { http.getJsonOrNull("/thumbnails") { throw PhotoUnavailable() } }
        assertTrue(link.exceptionOrNull() is PhotoUnavailable)
        assertEquals(2, requests.size)
    }

    @Test fun `missing item, expired login and malformed response stay distinct`() = runBlocking {
        val http = graph(404, 401, 200, body = "private content")
        assertNull(http.getJsonOrNull("/gone"))
        assertTrue(runCatching { http.getJsonOrNull("/expired") }.exceptionOrNull() is OneDriveAuth.ReauthRequired)
        val error = runCatching { http.getJson("/item?token=private") }.exceptionOrNull()
        assertEquals(502, (error as GraphFailure).code)
        assertFalse(error.toString().contains("private"))
    }

    @Test fun `range limit also applies to a server returning a full response`() = runBlocking {
        val http = graph(200, 206, body = "abcdefgh")
        val url = "https://cdn.invalid/file"
        assertArrayEquals("abc".toByteArray(), http.getBytes(url, 3))
        assertEquals("bytes=0-2", requests.single().header("Range"))
        assertArrayEquals("abcdefgh".toByteArray(), http.getBytes(url, 10))
    }

    @Test fun onlyPhotoTransfersGetMoreTimeThanAShortAnswer() = runBlocking {
        val limits = mutableListOf<Long>()
        val client = oneDriveHttp.newBuilder().addInterceptor { chain ->
            limits += TimeUnit.NANOSECONDS.toSeconds(chain.call().timeout().timeoutNanos())
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("test")
                .body("{}".toResponseBody()).build()
        }.build()
        val http = OkHttpGraphHttp({ "test-token" }, http = client)
        http.getJson("/item")
        http.getBytes("https://cdn.invalid/file", 50 * 1024 * 1024)
        assertEquals(listOf(30L, 554L), limits)
    }

    @Test fun graphContentRedirectSeparatesCredentialsFromTheRangeRequest() = runBlocking {
        val http = graph(302, 206, 302, 401, body = "abcdefgh", location = "https://cdn.invalid/file")
        val path = "/me/drive/items/p/content"
        assertArrayEquals("abc".toByteArray(), http.getBytes(path, 3))
        assertEquals("Bearer test-token", requests[0].header("Authorization"))
        assertNull(requests[0].header("Range"))
        assertEquals("cdn.invalid", requests[1].url.host)
        assertNull(requests[1].header("Authorization"))
        assertEquals("bytes=0-2", requests[1].header("Range"))
        assertNull(http.getBytes(path, 3))
    }

    @Test fun contentLookupRejectsMissingAndUnsafeRedirectsBeforeFetchingBytes() = runBlocking {
        for (location in listOf(null, "/me/drive", "http://cdn.invalid/file", "https://user@cdn.invalid/file")) {
            requests.clear()
            val http = graph(302, location = location)
            val failure = runCatching { http.getBytes("/content", 3) }.exceptionOrNull()
            assertEquals(502, (failure as GraphFailure).code)
            assertEquals(1, requests.size)
        }
    }

    @Test fun `foreign continuation URL is rejected before attaching the bearer`() = runBlocking {
        for (url in listOf("https://other.invalid/private", "http://graph.microsoft.com/v1.0/private",
            "https://graph.microsoft.com@other.invalid/private")) {
            requests.clear()
            val http = graph(200, body = """{"value":[],"@odata.nextLink":"$url"}""")
            val error = runCatching { http.paginate("/items") {} }.exceptionOrNull()
            assertEquals(502, (error as GraphFailure).code)
            assertFalse(error.toString().contains("private"))
            assertEquals("graph.microsoft.com", requests.single().url.host)
            assertEquals("Bearer test-token", requests.single().header("Authorization"))
        }
    }

    @Test fun signedDownloadsNeverReceiveOrInvalidateGraphCredentials() = runBlocking {
        val http = graph(206, 401, body = "abcdefgh")
        assertArrayEquals("abc".toByteArray(), http.getBytes("https://cdn.invalid/private", 3))
        assertEquals("bytes=0-2", requests.single().header("Range"))
        assertNull(requests.single().header("Authorization"))
        assertNull(http.getBytes("https://cdn.invalid/expired", 3))
        assertTrue(runCatching { http.getBytes("http://cdn.invalid/private", 3) }.isFailure)
        assertEquals(2, requests.size)
    }
}
