package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class GraphMediaTest {
    private val root = LibraryRoot("D", "root")
    private val photo = PhotoRow("p1", "p.jpg", "", null, null, null, "")

    /** Fake transport: one lambda decides what a GET returns (or `null` = 404). */
    private class FakeGraphHttp(private val onGet: (String) -> JSONObject?) : GraphHttp {
        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? =
            if (pathOrUrl.startsWith("/me/drive/items/p1?")) {
                JSONObject("""{"id":"p1","photo":{},"parentReference":{"driveId":"D","id":"root"}}""")
            } else onGet(pathOrUrl)
        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit): ByteArray? = null
    }

    @Test fun aStaleVersionStopsBeforeRequestingAThumbnail() = runBlocking {
        val media = GraphMedia(FakeGraphHttp { error("Unexpected thumbnail request") }, root)
        val failure = runCatching { media.thumbnailUrl(photo.copy(version = "old")) }.exceptionOrNull()
        assertEquals(PhotoUnavailable::class.java, failure?.javaClass)
    }

    @Test
    fun `vraagt een TV-formaat thumbnail via select (geen path-segment, geen kleine 'large')`() = runBlocking {
        // Locks in the quality decision (ADR-0004 "~1920px"): a regression back to the predefined
        // `large` (≤800px) upscales hard on a 1080p/4K panel. And it pins the addressing: a custom
        // size MUST go through `$select` — as a path segment Graph rejects the whole OData path.
        var requested: String? = null
        val media = GraphMedia(FakeGraphHttp { path ->
            requested = path
            JSONObject("""{"c1920x1920":{"url":"https://cdn/x.jpg"}}""")
        }, root)
        assertEquals("https://cdn/x.jpg", media.thumbnailUrl(photo))
        assertEquals("/me/drive/items/p1/thumbnails/0?\$select=c1920x1920", requested)
    }

    @Test
    fun `geeft null als de thumbnail (nog) niet bestaat`() = runBlocking {
        // 404 → getJsonOrNull returns null; legitimately absent, not an error.
        val media = GraphMedia(FakeGraphHttp { null }, root)
        assertNull(media.thumbnailUrl(photo))
    }

    @Test
    fun `slikt een transiente fout niet in maar laat 'm door`() {
        // The caller decides how to degrade.
        val media = GraphMedia(FakeGraphHttp { throw GraphFailure(503) }, root)
        assertThrows(GraphFailure::class.java) { runBlocking { media.thumbnailUrl(photo) } }
    }

    /** Every Graph call takes 100 ms. The photo sits three folders below the root. */
    private class SlowTree : GraphHttp {
        val parents = mutableMapOf("p1" to "c", "c" to "b", "b" to "a", "a" to "root")
        val reads = mutableListOf<String>()
        val broken = mutableSetOf<String>()

        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? {
            val id = pathOrUrl.removePrefix("/me/drive/items/").substringBefore('?')
            reads += id
            delay(100)
            if (id in broken) throw GraphFailure(500)
            val kind = if (id == "p1") "photo" else "folder"
            return JSONObject("""{"id":"$id","$kind":{},"parentReference":{"driveId":"D","id":"${parents[id]}"}}""")
        }
        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit): ByteArray? = null
    }

    private val tree = SlowTree()
    private val nested = GraphMedia(tree, root)

    @Test fun aRepeatedCheckReadsEveryFolderAtOnce() = runTest {
        nested.verify(photo)
        assertEquals(400, currentTime)
        tree.reads.clear()
        nested.verify(photo)
        assertEquals(500, currentTime)
        assertEquals(setOf("p1", "c", "b", "a"), tree.reads.toSet())
    }

    @Test fun aRepeatedCheckStillNoticesAFolderThatLeftTheLibrary() = runTest {
        nested.verify(photo)
        tree.parents["b"] = "b"
        val failure = runCatching { nested.verify(photo) }.exceptionOrNull()
        assertEquals(PhotoUnavailable::class.java, failure?.javaClass)
    }

    @Test fun aFailureInAFormerFolderCannotBlockAMovedPhoto() = runTest {
        nested.verify(photo)
        tree.parents["p1"] = "a"
        tree.broken += listOf("b", "c")
        nested.verify(photo)
        assertEquals(500, currentTime)
    }
}
