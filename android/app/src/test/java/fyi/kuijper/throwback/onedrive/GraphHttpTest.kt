package fyi.kuijper.throwback.onedrive

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test

class GraphHttpTest {
    private val requests = mutableListOf<Request>()

    private fun graph(vararg codes: Int, body: String = "{}"): GraphHttp {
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
        val bytes = runCatching { http.getBytes("/content", 3) { throw OutsideLibrary() } }
        assertTrue(bytes.exceptionOrNull() is OutsideLibrary)
        val link = runCatching { http.getJsonOrNull("/thumbnails") { throw OutsideLibrary() } }
        assertTrue(link.exceptionOrNull() is OutsideLibrary)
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
        assertArrayEquals("abc".toByteArray(), http.getBytes("/content", 3))
        assertEquals("bytes=0-2", requests.single().header("Range"))
        assertArrayEquals("abcdefgh".toByteArray(), http.getBytes("/content", 10))
    }

    @Test fun `foreign continuation URL is rejected before attaching the bearer`() = runBlocking {
        val http = graph(200, body = """{"value":[],"@odata.nextLink":"https://other.invalid/private"}""")
        val error = runCatching { http.paginate("/items") {} }.exceptionOrNull()
        assertEquals(502, (error as GraphFailure).code)
        assertEquals("graph.microsoft.com", requests.single().url.host)
        assertEquals("Bearer test-token", requests.single().header("Authorization"))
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
