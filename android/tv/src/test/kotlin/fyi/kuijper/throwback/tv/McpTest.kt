package fyi.kuijper.throwback.tv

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

    @Test(timeout = 15_000)
    fun stdioRejectsAgentProvidedAddressesApprovalFlagsAndUnknownActions() {
        val devices = Devices(folder.root.toPath())
        devices.save(SavedTv("lounge", Address("example.invalid", 5555), "id"))
        val sdk = Throwback(devices, GitHub) { error("Invalid requests should never open a connection") }
        val requests = PipedInputStream()
        val writer = PipedOutputStream(requests).bufferedWriter()
        val responses = PipedInputStream()
        val output = PipedOutputStream(responses)
        val reader = responses.bufferedReader()
        val session = FutureTask { serve(sdk, requests, output) }
        Thread.ofVirtual().start(session)

        var id = 0
        fun send(data: String) {
            writer.write(data)
            writer.newLine()
            writer.flush()
        }
        fun request(method: String, params: String): JsonObject {
            id++
            send("""{"jsonrpc":"2.0","id":$id,"method":"$method","params":$params}""")
            val reply = Json.parseToJsonElement(reader.readLine()).jsonObject
            assertEquals(JsonPrimitive(id), reply["id"])
            return reply.getValue("result").jsonObject
        }
        fun call(name: String, args: String) =
            request("tools/call", """{"name":"$name","arguments":$args}""")

        writer.use {
            val init = request("initialize", """{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}""")
            assertEquals(JsonPrimitive("throwback"), init.getValue("serverInfo").jsonObject["name"])
            send("""{"jsonrpc":"2.0","method":"notifications/initialized"}""")
            val tools = request("tools/list", "{}").getValue("tools").jsonArray
            assertEquals(
                setOf("list_tvs", "get_tv_status", "open_throwback", "install_throwback",
                    "control_slideshow", "get_settings", "update_settings"),
                tools.map { it.jsonObject.getValue("name").jsonPrimitive.content }.toSet(),
            )
            val list = call("list_tvs", "{}")
            assertEquals(Json.parseToJsonElement("""{"devices":["lounge"]}"""), list["structuredContent"])
            assertFalse(list.toString().contains("example.invalid"))
            fun rejected(name: String, args: String, code: String = "invalid_input") {
                val result = call(name, args)
                assertEquals(JsonPrimitive(true), result["isError"])
                assertEquals(JsonPrimitive(code), result.getValue("structuredContent").jsonObject["error"])
            }
            rejected("get_tv_status", """{"device":"192.168.1.1:5555"}""", "unknown_device")
            rejected("install_throwback", """{"device":"lounge","approved":true}""")
            rejected("install_throwback", """{"device":"lounge","apk":"untrusted.apk"}""")
            rejected("control_slideshow", """{"device":"lounge","action":"install"}""")
            rejected("update_settings", """{"device":"lounge","shuffle":"false"}""")
            rejected("update_settings", """{"device":"lounge"}""")
            rejected("update_settings", """{"device":"lounge","interval":-1}""")
            rejected("list_tvs", """{"discover":true}""")
        }
        session.get(5, TimeUnit.SECONDS)
    }
}
