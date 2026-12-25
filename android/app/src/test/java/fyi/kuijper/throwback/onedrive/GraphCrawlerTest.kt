package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.PhotoRow
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class GraphCrawlerTest {

    private val root = LibraryRoot("drive", "root")

    private fun crawler(tree: Map<String, List<JSONObject>>) = GraphSync(object : GraphHttp {
        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? {
            val path = pathOrUrl.substringAfter("/items/").substringBefore('?')
            val id = path.substringBefore('/')
            if (!path.endsWith("/children")) return tree.values.flatten().find { it.getString("id") == id }
            val items = tree[id] ?: return null
            for (child in items) {
                val parent = child.optJSONObject("parentReference") ?: JSONObject()
                child.put("parentReference", parent.put("driveId", "drive").put("id", id))
            }
            return JSONObject().put("value", JSONArray(items))
        }

        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) = error("Scan should only list metadata")
    })

    private fun item(json: String) = JSONObject(json.trimIndent())

    @Test
    fun `crawlt recursief en levert foto's met gebeurtenis en jaar, documenten overslaand`() = runBlocking {
        // Fake tree: root → 2019 → Bruiloft → (photo + pdf)
        val tree = mapOf(
            "root" to listOf(item("""{"id":"y2019","name":"2019","folder":{"childCount":1}}""")),
            "y2019" to listOf(item("""{"id":"ev","name":"Bruiloft","folder":{"childCount":2}}""")),
            "ev" to listOf(
                item("""{"id":"p1","name":"a.jpg","description":"Dans","file":{"mimeType":"image/jpeg"},
                         "parentReference":{"path":"/drive/root:/Foto's/2019/Bruiloft"}}"""),
                item("""{"id":"d1","name":"draaiboek.pdf","file":{"mimeType":"application/pdf"},
                         "parentReference":{"path":"/drive/root:/Foto's/2019/Bruiloft"}}"""),
            ),
        )
        val crawler = crawler(tree)

        val rows = ArrayList<PhotoRow>()
        val folders = mutableListOf<String>()
        crawler.crawl(root, onFolder = { folders += it }) { rows.addAll(it) }

        assertEquals(listOf("", "2019", "2019/Bruiloft"), folders)
        assertEquals(1, rows.size)
        assertEquals("p1", rows[0].id)
        assertEquals("Bruiloft", rows[0].event)
        assertEquals(2019, rows[0].folderYear)
        assertEquals("Dans", rows[0].description)
    }
}
