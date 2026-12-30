package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.SLIDE_SECONDS
import fyi.kuijper.throwback.remote.SettingsChange
import kotlinx.serialization.json.*
import java.io.OutputStream
import java.io.PrintStream
import java.nio.file.Path
import kotlin.system.exitProcess

private val usage = """
    throwback [--json] [--device NAME] COMMAND

    devices [--discover]                    List saved TVs, optionally discover ADB via mDNS
    pair HOST:PORT                          Enter the temporary pairing code from your TV
    connect HOST[:PORT] --name NAME         Authorize and save the connection port (default 5555)
    forget NAME                             Remove a saved TV locally
    install | update [--check-only]         Install the latest signed release after confirmation
    install --apk PATH [--check-only]       Install a local Throwback build from a terminal
    open | status                           Open Throwback or check its version and slideshow
    pause | resume | next | previous        Control the foreground slideshow
    settings [--interval $SLIDE_SECONDS] [--shuffle on|off] [--captions on|off]
    mcp                                     Run the local stdio server

    Select a saved TV with --device when more than one exists.
    Add --check-only to install or update to verify compatibility without changing the TV.
    Pairing and connection ports are different. Use the connection port for connect.
""".trimIndent()

fun main(args: Array<String>) {
    val out = System.out
    // Keep diagnostic output from dependencies out of the protocol and away from pairing secrets.
    System.setOut(PrintStream(OutputStream.nullOutputStream()))
    val json = "--json" in args
    try {
        val sdk = Throwback()
        when {
            args.isEmpty() || args.contentEquals(arrayOf("--help")) -> out.println(usage)
            args.contentEquals(arrayOf("mcp")) -> serve(sdk, System.`in`, out)
            else -> {
                val result = cli(sdk, args.toList())
                out.println(if (json) result.toString() else describe(result))
            }
        }
    } catch (e: Exception) {
        val result = failure(e)
        if (json) out.println(result) else System.err.println(result.getValue("message").jsonPrimitive.content)
        exitProcess(if (result["error"]?.jsonPrimitive?.content == "invalid_input") 2 else 1)
    }
    // JmDNS can leave non-daemon threads behind after discovery, even once it is closed.
    exitProcess(0)
}

internal fun describe(result: JsonObject): String {
    fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.content
    fun JsonObject.flag(name: String) = if (getValue(name).jsonPrimitive.boolean) "on" else "off"
    fun options(data: JsonObject) =
        "${data.text("interval")}s per photo · shuffle ${data.flag("shuffle")} · captions ${data.flag("captions")}"
    val name = result["device"]?.jsonPrimitive?.content
    return when {
        "devices" in result -> buildList {
            val saved = result.getValue("devices").jsonArray
            add(if (saved.isEmpty()) "No saved TVs." else "Saved TVs · " + saved.joinToString { it.jsonPrimitive.content })
            result["discovered"]?.jsonArray?.let { endpoints ->
                if (endpoints.isEmpty()) add("No TVs announced over mDNS.")
                for (entry in endpoints) {
                    val endpoint = entry.jsonObject
                    add("${endpoint.text("service")}  ${endpoint.text("address")}  ${endpoint.text("name")}")
                }
            }
        }.joinToString("\n")
        "connected" in result -> "Saved ${result.text("connected")}."
        "forgotten" in result -> "Removed ${result.text("forgotten")} from this computer."
        "paired" in result -> "Paired. " + result.text("next")
        "opened" in result -> "$name · Opened Throwback."
        "compatible" in result -> {
            val candidate = result.text("candidateVersionCode")
            val summary = when (result.text("action")) {
                "new" -> "Ready for a new installation (version code $candidate)"
                "current" -> "Already installed (version code $candidate)"
                else -> "Compatible update (version code ${result.text("installedVersionCode")} → $candidate)"
            }
            "$name · $summary. Nothing was changed."
        }
        "changed" in result -> {
            val action = if (result.getValue("changed").jsonPrimitive.boolean) "Installed" else "Already installed"
            "$name · $action Throwback ${result.text("version")}."
        }
        "settings" in result -> "$name · " + options(result.getValue("settings").jsonObject)
        "state" in result -> {
            val state = result.getValue("state").jsonObject
            val mode = when (state["paused"]?.jsonPrimitive?.booleanOrNull) {
                true -> "paused"
                false -> "playing"
                null -> state.text("screen").lowercase()
            }
            "$name · Throwback ${state.text("version")} · $mode · ${state.text("indexed")} indexed" +
                (if (state.getValue("syncing").jsonPrimitive.boolean) " · syncing" else "") +
                (state["unreadable"]?.let { " · last ${it.jsonPrimitive.content} caption reads failed" }.orEmpty()) +
                "\n" + options(state.getValue("settings").jsonObject)
        }
        result["version"] == JsonNull -> "$name · Throwback is not installed."
        else -> "$name · Throwback ${result.text("version")} · Open or update the app to enable control."
    }
}

internal fun cli(sdk: Throwback, args: List<String>): JsonObject {
    val rest = args.toMutableList()
    fun invalid(): Nothing = fail("invalid_input", "Invalid arguments. See throwback --help.")
    fun option(key: String): String? {
        val index = rest.indexOf(key)
        if (index == -1) return null
        rest.removeAt(index)
        if (index >= rest.size || rest[index].startsWith("--")) invalid()
        return rest.removeAt(index)
    }
    fun toggle(key: String) = when (option(key)) {
        null -> null
        "on" -> true
        "off" -> false
        else -> fail("invalid_input", "Use $key on or $key off.")
    }
    val console = if (rest.remove("--json")) null else System.console()
    val device = option("--device")
    val command = rest.removeFirstOrNull() ?: invalid()
    fun checkEmpty() { if (rest.isNotEmpty()) invalid() }
    if (device != null && command in setOf("devices", "pair", "connect", "forget")) invalid()

    return when (command) {
        "devices" -> {
            val discovery = rest.remove("--discover")
            checkEmpty()
            sdk.listResult(discovery)
        }
        "pair" -> {
            val address = Address.parse(rest.singleOrNull() ?: invalid())
            if (console == null) fail("terminal_required", "Pair from an interactive terminal.")
            val input = console.readPassword("Pairing code on TV: ") ?: invalid()
            try { sdk.pair(address, String(input)) } finally { input.fill(' ') }
            buildJsonObject {
                put("paired", true)
                put("next", "Use connect with the connection port from Wireless debugging.")
            }
        }
        "connect" -> {
            val name = option("--name") ?: invalid()
            val address = Address.parse(rest.singleOrNull() ?: invalid(), defaultPort = 5555)
            sdk.connect(address, name)
            buildJsonObject { put("connected", name) }
        }
        "forget" -> {
            val name = rest.singleOrNull() ?: invalid()
            sdk.forget(name)
            buildJsonObject { put("forgotten", name) }
        }
        "status", "open" -> {
            checkEmpty()
            sdk.tv(device).statusResult(launch = command == "open")
        }
        "settings" -> {
            if (rest.isEmpty()) return sdk.tv(device).settingsResult()
            val interval = option("--interval")?.let {
                it.toIntOrNull()?.takeIf(SLIDE_SECONDS::contains)
                    ?: fail("invalid_input", "Use --interval with a whole number from ${SLIDE_SECONDS.first} to ${SLIDE_SECONDS.last}.")
            }
            val shuffle = toggle("--shuffle")
            val captions = toggle("--captions")
            checkEmpty()
            sdk.tv(device).settingsResult(SettingsChange(interval, shuffle, captions))
        }
        "install", "update" -> {
            val checkOnly = rest.remove("--check-only")
            val updateOnly = command == "update"
            val source = if (updateOnly) null else option("--apk")
            checkEmpty()
            if (source != null && !checkOnly) {
                if (console == null) fail("terminal_required", "Confirm a local APK in an interactive terminal.")
                val tv = sdk.tv(device)
                val apk = Path.of(source).toAbsolutePath()
                return tv.installLocal(apk) { signer ->
                    console.printf("Local file %s%nSigner SHA-256 %s%n", apk, signer)
                    console.readLine("Trust this build and install on %s? [y/N] ", tv.name)?.lowercase() in listOf("y", "yes")
                }.result(tv.name)
            }
            val tv = sdk.tv(device)
            if (checkOnly) {
                val check = if (source == null) tv.checkInstallation(updateOnly) else tv.checkLocal(Path.of(source))
                return buildJsonObject {
                    put("device", tv.name)
                    put("compatible", true)
                    put("action", check.action.name.lowercase())
                    put("installedVersionCode", check.installedVersionCode)
                    put("candidateVersionCode", check.candidateVersionCode)
                }
            }
            tv.install(updateOnly) { name, version ->
                if (console == null) installationDialog(name, version)
                else console.readLine("Install Throwback %s on %s? [y/N] ", version, name)?.lowercase() in listOf("y", "yes")
            }.result(tv.name)
        }
        else -> {
            val action = playback[command] ?: invalid()
            checkEmpty()
            sdk.tv(device).playbackResult(action)
        }
    }
}
