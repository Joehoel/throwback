package fyi.kuijper.throwback.onedrive

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.IOException

class GraphSyncTest {

    /** Fake transport: canned JSON per URL. `paginate` (interface default) comes along for free. */
    private class FakeGraphHttp(private val pages: Map<String, JSONObject>) : GraphHttp {
        override suspend fun getJson(pathOrUrl: String): JSONObject =
            pages[pathOrUrl] ?: error("onbekende URL: $pathOrUrl")
        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? =
            pages[pathOrUrl]
        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) =
            error("No file reads during sync")
    }

    private fun json(s: String) = JSONObject(s.trimIndent())
    private val select = ITEM_FIELDS
    private val root = LibraryRoot("drive", "root")

    @Test
    fun `refresh loopt delta-paginatie af, splitst wijzigingen van verwijderingen, en haalt het nieuwe token op`() = runBlocking {
        val http = FakeGraphHttp(
            mapOf(
                // Delta page 1: a changed photo + a deletion, then nextLink.
                "https://g/delta1" to json(
                    """{"value":[
                         {"id":"p1","photo":{}},
                         {"id":"gone","deleted":{}}
                       ],"@odata.nextLink":"https://g/delta2"}"""
                ),
                // Page 2: another changed photo, and the fresh delta token at the end.
                "https://g/delta2" to json(
                    """{"value":[
                         {"id":"p1","photo":{}},
                         {"id":"p2","file":{"mimeType":"image/png"}}
                       ],"@odata.deltaLink":"https://g/newtoken"}"""
                ),
                // Delta omits description → a full GET per changed item.
                "/me/drive/items/p1?%24select=$select" to json(
                    """{"id":"p1","name":"a.jpg","description":"Dans","file":{"mimeType":"image/jpeg"},
                        "parentReference":{"driveId":"drive","id":"root","path":"/drive/root:/F/2019/Bruiloft"}}"""
                ),
                "/me/drive/items/p2?%24select=$select" to json(
                    """{"id":"p2","name":"b.png","description":"Zomer","file":{"mimeType":"image/png"},
                        "parentReference":{"driveId":"drive","id":"root","path":"/drive/root:/F/2020/Vakantie"}}"""
                ),
            )
        )

        val progress = mutableListOf<Pair<Int, Int>>()
        val changes = GraphSync(http).refresh(root, "https://g/delta1") { done, total -> progress.add(done to total) }
        assertEquals(listOf(0 to 2), progress)

        assertEquals(listOf("gone"), changes.deletedIds)
        assertEquals("https://g/newtoken", changes.newDeltaLink)
        assertEquals(listOf("p1", "p2"), changes.upserts.map { it.id })
        assertEquals("Dans", changes.upserts[0].description)
        assertEquals(2019, changes.upserts[0].folderYear)
        assertEquals("Bruiloft", changes.upserts[0].event)
        assertEquals(2020, changes.upserts[1].folderYear)
    }

    @Test
    fun `initDeltaToken pakt het delta-token van de laatste pagina, over paginatie heen`() = runBlocking {
        val http = FakeGraphHttp(
            mapOf(
                "/me/drive/items/root/delta?token=latest" to json(
                    """{"value":[],"@odata.nextLink":"https://g/more"}"""
                ),
                "https://g/more" to json(
                    """{"value":[],"@odata.deltaLink":"https://g/token-na-paginatie"}"""
                ),
            )
        )

        assertEquals("https://g/token-na-paginatie", GraphSync(http).initDeltaToken("root"))
    }

    @Test
    fun `initDeltaToken geeft null als er geen token komt`() = runBlocking {
        val http = FakeGraphHttp(
            mapOf("/me/drive/items/root/delta?token=latest" to json("""{"value":[]}"""))
        )
        assertNull(GraphSync(http).initDeltaToken("root"))
    }

    @Test
    fun `netwerkfout, verlopen sessie of annulering bij details levert geen bruikbare delta op`() = runBlocking {
        for (error in listOf(IOException(), OneDriveAuth.ReauthRequired(), CancellationException())) {
            val http = object : GraphHttp {
                override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit) = if (pathOrUrl == "d") {
                    json("""{"value":[{"id":"p","photo":{}}],"@odata.deltaLink":"new"}""")
                } else throw error
                override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) = null
            }
            // Coroutines can copy an exception on its way out of async.
            assertEquals(error.javaClass, runCatching { GraphSync(http).refresh(root, "d") }.exceptionOrNull()?.javaClass)
        }
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test fun twelveChangedItemsRequireThreeWavesOfFourDetailRequests() = runTest {
        val http = object : GraphHttp {
            override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject {
                if (pathOrUrl == "delta") {
                    val changes = (1..12).map { JSONObject().put("id", "p$it") }
                    return JSONObject().put("value", org.json.JSONArray(changes)).put("@odata.deltaLink", "done")
                }
                delay(100)
                val id = pathOrUrl.substringAfter("items/").substringBefore('?')
                return json("""{"id":"$id","photo":{},"parentReference":{"driveId":"drive","id":"root"}}""")
            }
            override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) =
                error("Unexpected original download")
        }
        val progress = mutableListOf<Pair<Int, Int>>()
        val result = GraphSync(http).refresh(root, "delta") { done, total -> progress.add(done to total) }
        assertEquals(listOf(0 to 12, 4 to 12, 8 to 12), progress)
        assertEquals(12, result.upserts.size)
        assertEquals(300L, currentTime)
    }
}
