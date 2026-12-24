package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.Entry
import fyi.kuijper.throwback.library.Mark
import fyi.kuijper.throwback.library.Reason
import fyi.kuijper.throwback.mcp.Reviews
import org.junit.Rule
import org.junit.rules.TemporaryFolder
import fyi.kuijper.throwback.library.PhotoId
import fyi.kuijper.throwback.library.PhotoRef
import fyi.kuijper.throwback.library.SourceId
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class DesktopLibraryTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun markFromTheTvIsAcknowledgedOnlyForTheSamePersonalDrive() = runBlocking {
        val tv = DriveIdentity("drive", "owner").sourceId
        val desktop = OkHttpGraphHttp({ "fake" }, http = http).account()
        assertEquals(tv, desktop)
        val mark = Mark("first", PhotoId(tv, "photo"), Reason.DESCRIPTION, 100, null)
        val other = mark.copy(id = "foreign", photo = PhotoId(tv.copy(library = "unrelated"), "photo"))
        val reviews = Reviews(library(), folder.root.toPath())
        val result = reviews.receive(listOf(mark, other)) { assertEquals(listOf(mark.id), it) }
        assertEquals(1, result.added)
        assertEquals(1, result.skipped)
    }

    private val id = SourceId("onedrive", "owner", "drive")
    private val ref = PhotoRef(PhotoId(id, "photo"), "v1")
    private val requests = mutableListOf<Request>()
    private var active = true
    private var owner = id.account
    private var rootPresent = true
    private var albumParent = "root"
    private var tag = "v1"
    private var createStatus = 200
    private var includeDownloadLink = true
    private var onRequest: (Request) -> Unit = {}

    // Exercise the real transport without ever opening a connection.
    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        requests += request
        onRequest(request)
        val path = request.url.encodedPath.removePrefix("/v1.0/me/drive")
        if (request.url.host == "graph.microsoft.com") assertEquals("Bearer fake", request.header("Authorization"))
        else assertNull(request.header("Authorization"))
        var status = 200
        val body = when (path) {
            "" -> """{"id":"drive","owner":{"user":{"id":"$owner"}}}"""
            "/items/root" -> {
                if (!rootPresent) status = 404
                """{"id":"root","folder":{},"parentReference":{"driveId":"drive","id":"parent"}}"""
            }
            "/items/album" -> """{"id":"album","folder":{},"parentReference":{"driveId":"drive","id":"$albumParent"}}"""
            "/items/foreign" -> { status = 404; "{}" }
            "/items/album/children" -> if (request.url.query == "page=2") {
                """{"value":[{"id":"photo","name":"pic.jpg","file":{"mimeType":"image/jpeg"},
                    "parentReference":{"driveId":"drive","id":"album"}}]}"""
            } else {
                """{"value":[{"id":"p","file":{"mimeType":"image/jpeg"},"parentReference":{"id":"other","driveId":"drive"}},
                    {"id":"remote","remoteItem":{}}],"@odata.nextLink":
                    "https://graph.microsoft.com/v1.0/me/drive/items/album/children?page=2"}"""
            }
            "/items/photo" -> JSONObject("""{"id":"photo","file":{"mimeType":"image/jpeg"},"size":4,"name":"pic.jpg",
                "parentReference":{"driveId":"drive","id":"album"},"description":"F&amp;F","eTag":"$tag",
                "cTag":"content"}""").apply {
                if (includeDownloadLink) put("@microsoft.graph.downloadUrl", "https://download.invalid/content")
            }.toString()
            "/items/photo/content" -> {
                status = 302
                ""
            }
            "/content" -> "abcd"
            "/items/photo/createUploadSession" -> {
                status = createStatus
                """{"uploadUrl":"https://upload.invalid/put"}"""
            }
            "/put" -> {
                tag = "v2"
                """{"id":"photo","eTag":"v2","size":4}"""
            }
            else -> throw AssertionError("Unexpected path $path")
        }
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(status).message("fixture")
            .apply { if (status == 302) header("Location", "https://download.invalid/content") }
            .body(body.toResponseBody()).build()
    }.build()

    private fun library(write: Boolean = false) =
        DesktopLibrary(id, "root", false, write, { check(active) }, { "fake" }, http)

    private suspend fun denied(block: suspend () -> Unit) {
        try {
            block()
            fail("Access should have been denied")
        } catch (_: IllegalStateException) {
        } catch (_: IllegalArgumentException) {
        } catch (_: GraphFailure) {
        } catch (_: OutsideLibrary) {
        }
    }

    @Test fun listKeepsEmptyPagesAndRejectsOtherFolders() = runBlocking {
        val source = library()
        val first = source.list("album", null)
        assertTrue(first.entries.isEmpty())
        val next = checkNotNull(first.next)
        assertEquals(listOf(Entry("photo", "pic.jpg", false)), source.list("album", next).entries)
        denied { source.list("root", next) }
        denied { source.list("album", next.replace("graph.microsoft.com", "foreign.invalid")) }
        onRequest = { if (it.url.encodedPath.endsWith("/children")) albumParent = "foreign" }
        denied { source.list("album", null) }
    }

    @Test fun readsOnlyTheRequestedPrefixOfTheReviewedVersion() = runBlocking {
        val source = library()
        val details = source.inspect("photo")
        assertEquals(ref, details.ref)
        assertEquals("F&F", details.description)
        assertTrue(details.jpeg)
        assertEquals("ab", source.read(ref, 2).decodeToString())
        assertEquals("bytes=0-1", requests.single { it.url.host == "download.invalid" }.header("Range"))
    }

    @Test fun rejectsUntrustedIdentityExpiredVersionAccountSwitchAndMissingRootBeforeDownload() = runBlocking {
        val source = library()
        denied { source.inspect("../outside") }
        denied { source.read(ref.copy(photo = PhotoId(id.copy(account = "other"), "photo")), 4) }
        assertTrue(requests.isEmpty())
        denied { source.read(ref.copy(version = "content"), 4) }
        albumParent = "foreign"
        denied { source.read(ref, 4) }
        albumParent = "root"
        owner = "other"
        denied { source.read(ref, 4) }
        owner = "owner"
        rootPresent = false
        denied { source.read(ref, 4) }
        assertTrue(requests.none { it.url.host == "download.invalid" })
    }

    @Test fun missingDownloadAnnotationUsesTheSameScopedContentRequestAsTheTv() = runBlocking {
        includeDownloadLink = false
        assertEquals("ab", library().read(ref, 2).decodeToString())
        assertNull(requests.single { it.url.encodedPath.endsWith("/photo/content") }.header("Range"))
        assertEquals("bytes=0-1", requests.single { it.url.host == "download.invalid" }.header("Range"))
    }

    @Test fun moveWhileResolvingContentDoesNotStartADownload() = runBlocking {
        includeDownloadLink = false
        onRequest = { if (it.url.encodedPath.endsWith("/photo/content")) albumParent = "foreign" }
        denied { library().read(ref, 4) }
        assertTrue(requests.any { it.url.encodedPath.endsWith("/photo/content") })
        assertTrue(requests.none { it.url.host == "download.invalid" })
    }

    @Test fun lostGrantOrVersionDuringDownloadPreventsRelease() = runBlocking {
        val source = library()
        onRequest = { if (it.url.host == "download.invalid") tag = "new" }
        denied { source.read(ref, 4) }
        tag = "v1"
        onRequest = { if (it.url.host == "download.invalid") active = false }
        denied { source.read(ref, 4) }
        assertEquals(2, requests.count { it.url.host == "download.invalid" })
    }

    @Test fun replacementUsesAnEtagSessionAndASingleUnauthenticatedPut() = runBlocking {
        val bytes = "edit".encodeToByteArray()
        assertNull(library().editor)
        assertTrue(requests.isEmpty())
        var recorded = false
        val updated = checkNotNull(library(write = true).editor).replace(ref, bytes) {
            assertTrue(requests.none { it.method == "PUT" })
            recorded = true
        }
        assertTrue(recorded)
        assertEquals(ref.copy(version = "v2"), updated)
        assertEquals("v1", requests.single { it.method == "POST" }.header("If-Match"))
        val put = requests.single { it.method == "PUT" }
        assertTrue(checkNotNull(put.body).isOneShot())
        assertEquals("bytes 0-3/4", put.header("Content-Range"))
    }

    @Test fun lostUploadReplyNeverReplaysTheWrite() = runBlocking {
        onRequest = { if (it.method == "PUT") throw IOException("Lost final response") }
        try {
            checkNotNull(library(write = true).editor).replace(ref, "edit".encodeToByteArray()) {}
            fail("A lost upload response must be verified before proceeding")
        } catch (_: IOException) {
            assertEquals(1, requests.count { it.method == "PUT" })
            assertEquals(1, requests.count { it.method == "POST" })
        }
    }

    @Test fun conflictOrMoveAfterCreatingSessionNeverReplaysTheWrite() = runBlocking {
        val source = library(write = true)
        val bytes = "edit".encodeToByteArray()
        createStatus = 412
        denied { checkNotNull(source.editor).replace(ref, bytes) { fail("No upload should be journalled") } }
        assertEquals(1, requests.count { it.method == "POST" })
        createStatus = 200
        onRequest = { if (it.method == "POST") albumParent = "foreign" }
        denied { checkNotNull(source.editor).replace(ref, bytes) { fail("No upload should be journalled") } }
        assertEquals(2, requests.count { it.method == "POST" })
        assertTrue(requests.none { it.method == "PUT" })
    }
}
