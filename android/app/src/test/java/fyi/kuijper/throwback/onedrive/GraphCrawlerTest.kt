package fyi.kuijper.throwback.onedrive

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class GraphCrawlerTest {

    private fun crawler(tree: Map<String, List<JSONObject>>) = GraphSync(object : GraphHttp {
        override suspend fun getJsonOrNull(pathOrUrl: String): JSONObject? {
            val id = pathOrUrl.substringAfter("/items/").substringBefore('/')
            return tree[id]?.let { JSONObject().put("value", JSONArray(it)) }
        }

        override suspend fun getBytes(pathOrUrl: String, byteCount: Int) = error("Scan should only list metadata")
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
        crawler.crawl("root") { rows.addAll(it) }

        assertEquals(1, rows.size)
        assertEquals("p1", rows[0].id)
        assertEquals("Bruiloft", rows[0].event)
        assertEquals(2019, rows[0].year)
        assertEquals("Dans", rows[0].description)
    }

    @Test
    fun `ontbrekende submap stopt het scannen van andere takken niet`() = runBlocking {
        val tree = mapOf(
            "root" to listOf(
                item("""{"id":"missing","folder":{}}"""),
                item("""{"id":"y18","name":"2018","folder":{}}"""),
                item("""{"id":"y19","name":"2019","folder":{}}"""),
            ),
            "y18" to listOf(item("""{"id":"a.jpg","name":"a.jpg","file":{"mimeType":"image/jpeg"},
                                     "parentReference":{"path":"/drive/root:/F/2018/Kerst"}}""")),
            "y19" to listOf(item("""{"id":"b.jpg","name":"b.jpg","file":{"mimeType":"image/png"},
                                     "parentReference":{"path":"/drive/root:/F/2019/Zomer"}}""")),
        )
        val crawler = crawler(tree)

        val rows = ArrayList<PhotoRow>()
        crawler.crawl("root") { rows.addAll(it) }

        assertEquals(2, rows.size)
        assertEquals(setOf("Kerst", "Zomer"), rows.map { it.event }.toSet())
        assertEquals(setOf(2018, 2019), rows.mapNotNull { it.year }.toSet())
    }

    @Test(expected = GraphFailure::class)
    fun `ontbrekende hoofdmap is wel een fout`() = runBlocking {
        crawler(emptyMap()).crawl("root") { error("unexpected data") }
    }

    @Test
    fun `eerste pagina wordt getoond voordat de tweede wordt opgehaald, zonder bestandsdownloads`() = runBlocking {
        val batches = mutableListOf<String>()
        val graph = GraphSync(object : GraphHttp {
            override suspend fun getJsonOrNull(pathOrUrl: String): JSONObject {
                if (pathOrUrl == "next") {
                    assertEquals(listOf("a"), batches)
                    return item("""{"value":[{"id":"b","photo":{}}]}""")
                }
                return item("""{"value":[{"id":"a","photo":{}}],"@odata.nextLink":"next"}""")
            }
            override suspend fun getBytes(pathOrUrl: String, byteCount: Int) = error("unexpected content GET")
        })
        graph.crawl("root") { batches.add(it.single().id) }
        assertEquals(listOf("a", "b"), batches)
    }
}
