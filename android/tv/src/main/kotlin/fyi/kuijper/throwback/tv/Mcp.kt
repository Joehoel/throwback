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

private fun invalid(message: String): Nothing = fail("invalid_input", message)

/** Validate before opening a link, including on hosts that skip client-side schema checks. */
private fun ToolSchema.validate(args: JsonObject) {
    val allowed = checkNotNull(properties).keys
    if (!allowed.containsAll(args.keys)) {
        if (allowed.isEmpty()) invalid("Call list_tvs without arguments.")
        invalid("Unexpected argument. Use only ${allowed.joinToString()}.")
    }
    if ("device" in allowed) {
        val device = args["device"] as? JsonPrimitive
        if (device == null || !device.isString || device.content.isBlank()) {
            invalid("Set device to one exact name from list_tvs.")
        }
    }
    if ("action" in allowed) {
        val action = args["action"] as? JsonPrimitive
        if (action == null || !action.isString || action.content !in playback) {
            invalid("Set action to one of ${playback.keys.joinToString()}.")
        }
    }
}

private fun JsonObject.settingsChange(): SettingsChange {
    if (size == 1) invalid("Specify at least one of interval, shuffle or captions alongside device.")
    fun flag(key: String): Boolean? {
        val value = get(key) ?: return null
        if (value !is JsonPrimitive || value.isString || value.booleanOrNull == null) {
            invalid("Set $key to true or false without quotes.")
        }
        return value.boolean
    }
    val seconds = get("interval")?.let { value ->
        val seconds = (value as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
        if (seconds == null || seconds !in SLIDE_SECONDS) {
            invalid("Set interval to a whole number from ${SLIDE_SECONDS.first} to ${SLIDE_SECONDS.last} seconds.")
        }
        seconds
    }
    return SettingsChange(seconds, flag("shuffle"), flag("captions"))
}

private fun toolFailure(e: Exception, args: JsonObject): JsonObject {
    if (e !is TvFailure) return failure(e)
    val message = when (e.code) {
        "unknown_device" -> "Use list_tvs and select an exact saved name. Ask which TV if the target is unclear."
        "not_installed" -> "Throwback is missing. Request installation only if the user wants it installed."
        "control_unavailable", "not_in_focus" ->
            "Bring Throwback to the foreground with open_throwback. Check that the TV app supports remote control."
        "show_not_ready" -> "Finish setup or return to the slideshow on the TV before controlling playback."
        "approval_required" -> "Installation needs local approval. Stop and let the user confirm before trying again."
        "timeout", "connection_failed" -> when ((args["action"] as? JsonPrimitive)?.content) {
            "next", "previous" -> "The TV may have changed photos. Do not retry automatically. Ask before moving again."
            else -> null
        }
        else -> null
    }
    return if (message == null) failure(e) else failure(TvFailure(e.code, message))
}

internal fun tvServer(sdk: Throwback): Server {
    val server = Server(
        Implementation("throwback", "1.0.0"),
        ServerOptions(capabilities = ServerCapabilities(tools = ServerCapabilities.Tools(listChanged = false))),
    )
    val lock = Mutex()
    fun tool(
        name: String,
        description: String,
        output: ToolSchema,
        input: ToolSchema = McpSchemas.target,
        readOnly: Boolean = false,
        call: (JsonObject) -> JsonObject,
    ) {
        val annotations = ToolAnnotations(
            readOnlyHint = readOnly,
            idempotentHint = name != "control_slideshow",
            openWorldHint = name == "install_throwback",
        )
        server.addTool(name, description, input, outputSchema = output, toolAnnotations = annotations) { request ->
            val args = request.arguments ?: JsonObject(emptyMap())
            val result = try {
                input.validate(args)
                withContext(Dispatchers.IO) {
                    if (name == "list_tvs") call(args) else lock.withLock { call(args) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                toolFailure(e, args)
            }
            // Some clients validate any structuredContent against the success schema, even on errors.
            val isError = "error" in result
            CallToolResult(
                content = listOf(TextContent(result.toString())),
                structuredContent = if (isError) null else result,
                isError = isError,
            )
        }
    }

    fun target(args: JsonObject) = sdk.tv(args.getValue("device").jsonPrimitive.content)

    tool(
        "list_tvs",
        "List saved TV names locally. Use when the target is unknown. Ask which TV if ambiguous. Pair new TVs in the CLI.",
        McpSchemas.devices, McpSchemas.noInput, readOnly = true,
    ) { sdk.listResult() }
    tool(
        "get_tv_status",
        "Check installation, version and control availability. Foreground state includes playback, indexing and settings. SETUP needs attention on the TV.",
        McpSchemas.status, readOnly = true,
    ) { target(it).runCommand("status") }
    tool(
        "open_throwback",
        "Open the installed app and return its current status. If it is still starting, check get_tv_status later. Never installs the app.",
        McpSchemas.opened,
    ) { target(it).runCommand("open") }
    tool(
        "install_throwback",
        "Install or update the official release on explicit request. Requires local approval for changes. Returns the installed version and whether it changed.",
        McpSchemas.installation,
    ) { target(it).runCommand("install") }
    tool(
        "control_slideshow",
        "Pause, resume or show the next or previous photo in the active foreground slideshow. Returns updated state. Never retry next or previous automatically.",
        McpSchemas.playbackState, McpSchemas.control,
    ) { target(it).runCommand(it.getValue("action").jsonPrimitive.content) }
    tool(
        "get_settings",
        "Read seconds per photo, shuffle and captions from the foreground app. Skip when you already have current settings from status or playback.",
        McpSchemas.slideshowSettings, readOnly = true,
    ) { target(it).runCommand("settings") }
    tool(
        "update_slideshow_settings",
        "Set seconds per photo (interval), shuffle or captions together in the foreground app. Supply at least one. Returns all settings, preserving omitted values.",
        McpSchemas.slideshowSettings, McpSchemas.update,
    ) {
        val change = it.settingsChange()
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
