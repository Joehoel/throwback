package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.SLIDE_SECONDS
import fyi.kuijper.throwback.remote.SettingsChange
import io.modelcontextprotocol.kotlin.sdk.server.Server
import io.modelcontextprotocol.kotlin.sdk.server.ServerOptions
import io.modelcontextprotocol.kotlin.sdk.server.StdioServerTransport
import io.modelcontextprotocol.kotlin.sdk.types.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.io.asSink
import kotlinx.io.asSource
import kotlinx.io.buffered
import kotlinx.serialization.json.*
import java.io.InputStream
import java.io.OutputStream

private fun field(type: String, description: String) = buildJsonObject {
    put("type", type)
    put("description", description)
}

internal fun tvServer(sdk: Throwback): Server {
    val server = Server(
        Implementation("throwback", "1.0.0"),
        ServerOptions(capabilities = ServerCapabilities(tools = ServerCapabilities.Tools(listChanged = false))),
    )
    val lock = Mutex()
    val device = mapOf("device" to field("string", "Exact saved TV name from list_tvs"))
    val settings = mapOf(
        "interval" to buildJsonObject {
            put("type", "integer")
            put("description", "Seconds per photo")
            put("minimum", SLIDE_SECONDS.first)
            put("maximum", SLIDE_SECONDS.last)
        },
        "shuffle" to field("boolean", "Shuffle photos instead of chronological order"),
        "captions" to field("boolean", "Show captions"),
    )
    fun tool(
        name: String,
        description: String,
        fields: Map<String, JsonObject> = device,
        required: List<String> = listOf("device"),
        call: (JsonObject) -> JsonObject,
    ) {
        val annotations = ToolAnnotations(
            readOnlyHint = name in setOf("list_tvs", "get_tv_status", "get_settings"),
            idempotentHint = name != "control_slideshow",
        )
        server.addTool(name, description, ToolSchema(properties = JsonObject(fields), required = required),
            toolAnnotations = annotations) { request ->
            val args = request.arguments ?: JsonObject(emptyMap())
            val result = try {
                if (!args.keys.containsAll(required) || !fields.keys.containsAll(args.keys)) {
                    fail("invalid_input", "Use only the fields listed in the tool schema. Include all required fields.")
                }
                for ((key, value) in args) {
                    val primitive = value as? JsonPrimitive ?: throw IllegalArgumentException()
                    require(when (fields.getValue(key).getValue("type").jsonPrimitive.content) {
                        "string" -> primitive.isString
                        "boolean" -> !primitive.isString && primitive.booleanOrNull != null
                        "integer" -> !primitive.isString && primitive.intOrNull != null
                        else -> false
                    })
                }
                lock.withLock { withContext(Dispatchers.IO) { call(args) } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failure(e)
            }
            CallToolResult(
                content = listOf(TextContent(result.toString())),
                structuredContent = result,
                isError = "error" in result,
            )
        }
    }

    fun target(args: JsonObject) = sdk.tv(args.getValue("device").jsonPrimitive.content)

    tool("list_tvs", "List locally authorized TV names without scanning the network.", emptyMap(), emptyList()) {
        sdk.listResult()
    }
    tool("get_tv_status", "Check installation, foreground slideshow state and indexing progress.") {
        target(it).runCommand("status")
    }
    tool("open_throwback", "Launch the installed Throwback app on the TV.") { target(it).runCommand("open") }
    tool("install_throwback", "Install or update to the official release. Requires approval on the computer.") {
        target(it).runCommand("install")
    }
    val action = buildJsonObject {
        put("type", "string")
        put("enum", JsonArray(playback.keys.map(::JsonPrimitive)))
    }
    tool("control_slideshow", "Control the foreground slideshow. Do not retry next or previous automatically.",
        device + ("action" to action), listOf("device", "action")) {
        val key = it.getValue("action").jsonPrimitive.content
        if (key !in playback) fail("invalid_input", "Choose pause, resume, next or previous.")
        target(it).runCommand(key)
    }
    tool("get_settings", "Read the interval, shuffle mode and captions setting.") { target(it).runCommand("settings") }
    tool("update_settings", "Change at least one setting. Omitted values remain unchanged.", device + settings) {
        val change = SettingsChange(
            interval = it["interval"]?.jsonPrimitive?.int,
            shuffle = it["shuffle"]?.jsonPrimitive?.boolean,
            captions = it["captions"]?.jsonPrimitive?.boolean,
        )
        target(it).runCommand("settings", change)
    }
    return server
}

internal fun serve(sdk: Throwback, input: InputStream, output: OutputStream) = runBlocking {
    val server = tvServer(sdk)
    val transport = StdioServerTransport(input.asSource().buffered(), output.asSink().buffered())
    val closed = CompletableDeferred<Unit>()
    transport.onClose { closed.complete(Unit) }
    try {
        server.createSession(transport)
        closed.await()
    } finally {
        server.close()
    }
}
