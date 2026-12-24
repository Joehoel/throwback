package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.library.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.awt.image.BufferedImage
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import javax.imageio.ImageIO

class ServerTest {
    @get:Rule val folder = TemporaryFolder()
    private val source = Fixture()
    private val directory get() = folder.root.toPath()

    @Test(timeout = 15000) fun independentTextClientFollowsEmptyPagesWithoutSeeingPrivateIds() {
        val original = source.bytes.copyOf()
        val input = PipedInputStream()
        val output = PipedInputStream()
        val server = FutureTask { serve(input, PipedOutputStream(output)) { Session(source, directory) } }
        Thread.ofVirtual().start(server)
        val reader = output.bufferedReader()
        PipedOutputStream(input).bufferedWriter().use { writer ->
            var id = 0
            fun request(method: String, params: String): JsonObject {
                writer.write("""{"jsonrpc":"2.0","id":${++id},"method":"$method","params":$params}""")
                writer.newLine()
                writer.flush()
                val response = reader.readLine()
                assertFalse(response.contains("secret") || response.contains("private-cursor"))
                return Json.parseToJsonElement(response).jsonObject.getValue("result").jsonObject
            }
            request("initialize", """{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"text","version":"1"}}""")
            writer.write("""{"jsonrpc":"2.0","method":"notifications/initialized"}""")
            writer.newLine()
            val names = request("tools/list", "{}").getValue("tools").jsonArray.map { it.jsonObject["name"]!!.jsonPrimitive.content }
            assertEquals(operations.map { it.name }.toSet(), names.toSet())
            fun call(name: String, args: String, error: String? = null): JsonObject {
                val result = request("tools/call", """{"name":"$name","arguments":{$args}}""")
                val text = result.getValue("content").jsonArray.single().jsonObject["text"]!!.jsonPrimitive.content
                val payload = Json.parseToJsonElement(text).jsonObject
                assertEquals(text, error != null, result["isError"]!!.jsonPrimitive.boolean)
                if (error == null) assertEquals(payload, result["structuredContent"])
                else assertEquals(JsonPrimitive(error), payload["error"])
                return payload
            }
            for (bad in listOf("0", "26", "true", "3.5", "\"2\"", "null")) {
                call("list_photos", "\"limit\":$bad", "invalid_input")
            }
            call("list_events", """"path":"file:///x"""", "invalid_input")
            call("list_photos", """"cursor":"stale"""", "expired_reference")
            call("list_photos", """"day":"02-30"""", "invalid_input")
            val event = call("list_events", """"search":"tex","year":2019""")["events"]!!.jsonArray.single().jsonObject
            val filter = """"eventRef":${event["eventRef"]},"missing":"description""""
            val first = call("list_photos", filter)
            assertTrue(first["photos"]!!.jsonArray.isEmpty())
            val cursor = """"cursor":${first["cursor"]}"""
            call("list_photos", cursor, "invalid_cursor")
            val page = call("list_photos", "$filter,$cursor")
            val photos = page["photos"]!!.jsonArray
            assertEquals(3, photos.size)
            assertEquals(JsonNull, page["cursor"])
            val ref = """"photoRef":${photos.first().jsonObject["photoRef"]}"""
            assertEquals(photos.first(), call("get_photo", ref))
            call("prepare_changes", """$ref,"rotate":91""", "invalid_input")
            call("prepare_changes", """$ref,"latitude":5""", "invalid_input")
            call("prepare_changes", """$ref,"latitude":90,"longitude":181""", "invalid_input")
            call("prepare_changes", """$ref,"date":"2020-05-04"""", "invalid_input")
            val prepared = call("prepare_changes", """$ref,"description":"Zee","rotate":90""")
            val proposal = """"proposalRef":${prepared["proposalRef"]}"""
            call("apply_changes", """$proposal,"approved":true""", "invalid_input")
            call("apply_changes", proposal, "read_only")
            call("apply_changes", proposal, "expired_proposal")
            source.images = false
            val before = source.reads
            call("get_preview", ref, "images_disabled")
            source.images = true
            source.revision++
            call("get_preview", ref, "unavailable_or_changed")
            assertEquals(before, source.reads)
            source.denied += "album"
            call("list_photos", "$filter,$cursor", "unavailable_or_changed")
            assertArrayEquals(original, source.bytes)
            assertEquals(0, source.writes)
        }
        server.get(5, TimeUnit.SECONDS)
    }

    @Test fun markCursorSurvivesResolutionAndChangedPhotosNeedFreshReview() = runBlocking {
        val session = Session(source, directory)
        val marks = List(3) { Mark("id-$it", PhotoId(source.id, "item-$it"), Reason.DATE, 1, null) }
        Reviews(source, directory).receive(marks) {}
        fun query(cursor: JsonElement? = null) = buildJsonObject { put("limit", 1); cursor?.let { put("cursor", it) } }
        fun ref(page: JsonObject, key: String) = buildJsonObject { put(key, page["marks"]!!.jsonArray.single().jsonObject[key]!!) }
        val first = session.call("list_marks", query()).data
        session.call("resolve_mark", ref(first, "markRef"))
        val next = session.call("list_marks", query(first["cursor"])).data
        source.revision++
        assertTrue(runCatching { session.call("resolve_mark", ref(next, "markRef")) }.isFailure)
        val recent = session.call("list_marks", query()).data
        source.onRead = { source.images = false }
        assertTrue(runCatching { session.call("get_preview", ref(recent, "photoRef")) }.isFailure)
        source.images = true
        source.onRead = { source.denied += "album" }
        assertTrue(runCatching { session.call("get_preview", ref(recent, "photoRef")) }.isFailure)
    }

    @Test fun earlierPhotoMovedDuringMarkListingIsNotReturned() = runBlocking {
        val marks = List(2) { Mark("id-$it", PhotoId(source.id, "item-$it"), Reason.DATE, it.toLong(), null) }
        Reviews(source, directory).receive(marks) {}
        source.onInspect = { if (it == "item-1") source.denied += "item-0" }
        val rows = Session(source, directory).call("list_marks", buildJsonObject {}).data.getValue("marks").jsonArray
        assertEquals(listOf(JsonPrimitive(1)), rows.map { it.jsonObject["markedAt"] })
    }

    @Test fun previewHandlesAllEightOrientationsAndStripsCameraData() {
        val image = BufferedImage(3, 2, BufferedImage.TYPE_INT_RGB)
        for (i in 0..5) image.setRGB(i % 3, i / 3, i + 1)
        val expected = listOf("123456", "321654", "654321", "456123", "142536", "415263", "635241", "362514")
        for (o in 1..8) {
            val rotated = orient(image, o)
            val pixels = (0..5).map { rotated.getRGB(it % rotated.width, it / rotated.width) and 255 }
            assertEquals(expected[o - 1], pixels.joinToString(""))
        }
        val bytes = preview(source.bytes)
        val small = ImageIO.read(bytes.inputStream())
        assertTrue(small.width <= 1024 && small.height * 2 == small.width)
        val rich = checkNotNull(javaClass.getResourceAsStream("/jpeg/replace-source.jpg")).use { it.readBytes() }
        val clean = checkNotNull(ExifCaption.read(preview(rich)))
        assertNull(clean.orientation)
        assertNull(clean.caption)
        assertNull(clean.original)
        assertEquals(false, clean.located)
    }
}
