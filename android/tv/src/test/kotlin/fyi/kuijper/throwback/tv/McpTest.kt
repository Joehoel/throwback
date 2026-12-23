package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.TvSettings
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

class McpTest {
    @get:Rule val folder = TemporaryFolder()

    private val fixture by lazy { McpFixture(folder.root.toPath()) }
    private val lounge get() = fixture.lounge
    private val target = """{"device":"woonkamer"}"""

    private fun session(block: Session.() -> Unit) = Session(fixture.sdk).use(block)

    @Test(timeout = 15_000)
    fun catalogUsesDistinctTasksAndDescribesReadsAndSideEffects() = session {
        assertEquals(
            setOf("list_tvs", "get_tv_status", "open_throwback", "install_throwback",
                "control_slideshow", "get_settings", "update_slideshow_settings", "get_photo_index"),
            tools.keys,
        )
        for ((name, tool) in tools) {
            assertEquals("object", tool.getValue("outputSchema").jsonObject.getValue("type").jsonPrimitive.content)
            assertEquals(
                name in setOf("list_tvs", "get_tv_status", "get_settings", "get_photo_index"),
                tool.getValue("annotations").jsonObject.getValue("readOnlyHint").jsonPrimitive.boolean,
            )
        }
        val controls = tools.getValue("control_slideshow")
        assertFalse(controls.getValue("annotations").jsonObject.getValue("idempotentHint").jsonPrimitive.boolean)
        assertTrue(controls.getValue("description").jsonPrimitive.content.contains("previous"))
        val list = call("list_tvs", "{}")
        assertEquals(Json.parseToJsonElement("""{"devices":["keuken","slaapkamer","woonkamer"]}"""), list)
    }

    @Test(timeout = 15_000)
    fun invalidRequestsExplainHowToRecoverWithoutContactingATv() = session {
        rejected("get_tv_status", """{"device":"192.168.1.1:5555"}""", "unknown_device", "list_tvs")
        rejected("get_tv_status", """{"device":" "}""", hint = "device")
        rejected("install_throwback", """{"device":"woonkamer","approved":true}""", hint = "only device")
        rejected("install_throwback", """{"device":"woonkamer","apk":"untrusted.apk"}""", hint = "only device")
        rejected("control_slideshow", """{"device":"woonkamer","action":"install"}""", hint = "pause")
        rejected("list_tvs", """{"discover":true}""", hint = "without arguments")
        val update = "update_slideshow_settings"
        rejected(update, target, hint = "at least one")
        rejected(update, """{"device":"woonkamer","shuffle":"false"}""", hint = "shuffle to true or false")
        rejected(update, """{"device":"woonkamer","captions":null}""", hint = "captions")
        for (invalid in listOf("-1", "31", "3.5", "\"4\"", "true", "[]")) {
            rejected(update, """{"device":"woonkamer","interval":$invalid,"shuffle":true}""", hint = "3 to 30")
        }
        assertTrue(fixture.televisions.all { it.versionReads == 0 && it.opens == 0 && it.commands.isEmpty() })
    }

    @Test(timeout = 15_000)
    fun explicitIndexReadIsPagedAndLeavesPlaybackAlone() = session {
        val tool = "get_photo_index"
        for (invalid in listOf("-1", "26", "null", "2.5", "\"2\"")) {
            rejected(tool, """{"device":"woonkamer","limit":$invalid}""", hint = "limit")
        }
        rejected(tool, """{"device":"woonkamer","after":null}""", hint = "after")
        val tooLong = "x".repeat(513)
        rejected(tool, """{"device":"woonkamer","after":"$tooLong"}""", hint = "nextAfter")
        rejected(tool, """{"device":"woonkamer","filter":"SQL"}""", hint = "filter")
        rejected(tool, """{"device":"woonkamer","root":"other"}""", hint = "only")
        assertTrue(lounge.commands.isEmpty())
        val counts = call(tool, """{"device":"woonkamer","limit":0}""")
        assertEquals(JsonPrimitive(1), counts.getValue("summary").jsonObject["total"])
        assertTrue(counts.getValue("photos").jsonArray.isEmpty())
        val page = call(tool, """{"device":"woonkamer","filter":"missing_description"}""")
        val photo = page.getValue("photos").jsonArray.single().jsonObject
        assertEquals(JsonPrimitive("IPTC.DateCreated"), photo["dateSource"])
        assertEquals(JsonNull, photo["description"])
        assertEquals(JsonNull, page["nextAfter"])
        val end = call(tool, """{"device":"woonkamer","after":"a"}""")
        assertTrue(end.getValue("photos").jsonArray.isEmpty())
        assertEquals(List(3) { Action.PHOTO_INDEX }, lounge.commands)
        assertFalse(call("get_tv_status", target).toString().contains("scan.jpg"))
    }

    @Test(timeout = 15_000)
    fun settingsReadSkipsVersionLookupAndOnePatchReturnsAllValues() = session {
        val settings = call("get_settings", target).getValue("settings")
        assertEquals(0, lounge.versionReads)
        val state = call("get_tv_status", target).getValue("state").jsonObject
        assertEquals(1, lounge.versionReads)
        assertEquals(settings, state["settings"])
        val result = call("update_slideshow_settings", """{"device":"woonkamer","interval":15,"captions":false}""")
        assertEquals(TvSettings(15, true, false), lounge.settings)
        assertEquals(Json.encodeToJsonElement(lounge.settings), result["settings"])
        assertEquals(listOf(Action.STATUS, Action.STATUS, Action.SETTINGS), lounge.commands)
        assertTrue(fixture.bedroom.commands.isEmpty())
    }

    @Test(timeout = 15_000)
    fun statusAndOpenReportMissingClosedAndSetupStates() = session {
        val kitchen = """{"device":"keuken"}"""
        val missing = call("get_tv_status", kitchen)
        assertEquals(JsonNull, missing["version"])
        assertEquals(JsonPrimitive(false), missing["installed"])
        rejected("open_throwback", kitchen, "not_installed", "installation")
        assertEquals(0, fixture.kitchen.opens)
        val bedroom = """{"device":"slaapkamer"}"""
        val closed = call("get_tv_status", bedroom)
        assertEquals(JsonPrimitive(false), closed["controlAvailable"])
        assertNull(closed["state"])
        rejected("get_settings", bedroom, "control_unavailable", "open_throwback")
        val opened = call("open_throwback", bedroom)
        assertEquals(JsonPrimitive(true), opened["opened"])
        assertEquals(JsonPrimitive(true), opened["controlAvailable"])
        val state = opened.getValue("state").jsonObject
        assertEquals(JsonPrimitive("SETUP"), state["screen"])
        assertEquals(JsonNull, state["paused"])
        assertEquals(1, fixture.bedroom.opens)
        assertEquals(2, fixture.bedroom.versionReads)
        rejected("control_slideshow", """{"device":"slaapkamer","action":"pause"}""", "show_not_ready", "setup")
    }

    @Test(timeout = 15_000)
    fun playbackReturnsCurrentStateAndNeverReplaysALostMove() = session {
        val paused = call("control_slideshow", """{"device":"woonkamer","action":"pause"}""")
        assertEquals(JsonPrimitive(true), paused.getValue("state").jsonObject["paused"])
        lounge.loseNextReply = true
        rejected("control_slideshow", """{"device":"woonkamer","action":"next"}""", "timeout", "Do not retry")
        assertEquals(2, lounge.position)
        assertEquals(listOf(Action.PAUSE, Action.NEXT), lounge.commands)
        assertTrue(lounge.paused)
    }

    @Test(timeout = 15_000)
    fun installReportsCurrentVersionAndStopsIfApprovalIsUnavailable() = session {
        val current = call("install_throwback", target)
        assertEquals(JsonPrimitive("1.2.0"), current["version"])
        assertEquals(JsonPrimitive(false), current["changed"])
        lounge.apk = lounge.apk!!.copy(signer = "debug")
        rejected("install_throwback", target, "signer_mismatch", "original key")
        rejected("install_throwback", """{"device":"keuken"}""", "approval_required", "local approval")
        assertNull(fixture.kitchen.version)
    }
}

/** Real JSON-RPC messages over a fresh pair of stdio streams for each task. */
private class Session(sdk: Throwback) : AutoCloseable {
    private val input = PipedInputStream()
    private val writer = PipedOutputStream(input).bufferedWriter()
    private val responses = PipedInputStream()
    private val output = PipedOutputStream(responses)
    private val reader = responses.bufferedReader()
    private val server = FutureTask { serve(sdk, input, output) }
    private var id = 0
    val tools: Map<String, JsonObject>

    init {
        Thread.ofVirtual().start(server)
        val init = request("initialize", """{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}""")
        assertEquals(JsonPrimitive("throwback"), init.getValue("serverInfo").jsonObject["name"])
        send("""{"jsonrpc":"2.0","method":"notifications/initialized"}""")
        tools = request("tools/list", "{}").getValue("tools").jsonArray.map { it.jsonObject }
            .associateBy { it.getValue("name").jsonPrimitive.content }
    }

    private fun send(data: String) {
        writer.write(data)
        writer.newLine()
        writer.flush()
    }

    private fun request(method: String, params: String): JsonObject {
        id++
        send("""{"jsonrpc":"2.0","id":$id,"method":"$method","params":$params}""")
        val reply = Json.parseToJsonElement(reader.readLine()).jsonObject
        assertEquals(JsonPrimitive(id), reply["id"])
        return reply.getValue("result").jsonObject
    }

    fun call(name: String, args: String, error: Boolean = false): JsonObject {
        val result = request("tools/call", """{"name":"$name","arguments":$args}""")
        assertEquals(result.toString(), error, result.getValue("isError").jsonPrimitive.boolean)
        val text = result.getValue("content").jsonArray.single().jsonObject.getValue("text").jsonPrimitive.content
        val payload = Json.parseToJsonElement(text).jsonObject
        if (error) {
            assertFalse("Clients would validate this against the success schema", "structuredContent" in result)
        } else {
            assertEquals(payload, result.getValue("structuredContent"))
            checkOutputFields(tools.getValue(name).getValue("outputSchema").jsonObject, payload)
        }
        return payload
    }

    private fun checkOutputFields(schema: JsonObject, payload: JsonObject) {
        val properties = schema.getValue("properties").jsonObject
        val required = schema.getValue("required").jsonArray.map { it.jsonPrimitive.content }
        assertTrue(payload.keys.containsAll(required))
        assertTrue(properties.keys.containsAll(payload.keys))
        for ((key, value) in payload) {
            val field = properties.getValue(key).jsonObject
            if (value is JsonObject) checkOutputFields(field, value)
            if (value == JsonNull) assertTrue(JsonPrimitive("null") in field.getValue("type").jsonArray)
        }
    }

    fun rejected(name: String, args: String, code: String = "invalid_input", hint: String) {
        val result = call(name, args, error = true)
        assertEquals(JsonPrimitive(code), result["error"])
        assertTrue(result.toString(), result.getValue("message").jsonPrimitive.content.contains(hint))
    }

    override fun close() {
        writer.close()
        server.get(5, TimeUnit.SECONDS)
        reader.close()
    }
}
