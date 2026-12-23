package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.SettingsChange
import kotlinx.serialization.json.*
import java.awt.GraphicsEnvironment
import javax.swing.JOptionPane
import javax.swing.SwingUtilities

internal val playback = mapOf(
    "pause" to Action.PAUSE, "resume" to Action.RESUME,
    "next" to Action.NEXT, "previous" to Action.PREVIOUS,
)

internal fun installationDialog(name: String, version: String): Boolean {
    if (GraphicsEnvironment.isHeadless()) return false
    var approved = false
    SwingUtilities.invokeAndWait {
        approved = JOptionPane.showOptionDialog(
            null, "Install the official Throwback $version on $name?",
            "Throwback", JOptionPane.YES_NO_OPTION, JOptionPane.QUESTION_MESSAGE,
            null, arrayOf("Cancel", "Install"), "Cancel",
        ) == 1
    }
    return approved
}

internal fun Throwback.listResult(discovery: Boolean = false) = buildJsonObject {
    put("devices", JsonArray(devices().map(::JsonPrimitive)))
    if (discovery) putJsonArray("discovered") {
        discover().forEach { endpoint ->
            addJsonObject {
                put("service", endpoint.serviceType.name)
                put("address", Address(endpoint.host, endpoint.port).toString())
                put("name", endpoint.name)
            }
        }
    }
}

internal fun ThrowbackTv.runCommand(
    command: String,
    change: SettingsChange? = null,
    approve: (String, String) -> Boolean = ::installationDialog,
) = buildJsonObject {
    put("device", name)
    when (command) {
        "open" -> {
            open()
            put("opened", true)
        }
        "install", "update" -> {
            val result = install(command == "update", approve)
            put("version", result.version)
            put("changed", result.changed)
        }
        "status" -> {
            val result = status()
            put("installed", result.version != null)
            put("version", result.version)
            put("controlAvailable", result.foreground != null)
            result.foreground?.let { put("state", Json.encodeToJsonElement(it)) }
        }
        "settings" -> {
            val state = if (change == null) control(Action.STATUS) else settings(change)
            put("settings", Json.encodeToJsonElement(state.settings))
        }
        else -> {
            val action = playback[command] ?: fail("invalid_command", "Unknown operation.")
            put("state", Json.encodeToJsonElement(control(action)))
        }
    }
}

internal fun failure(e: Exception): JsonObject {
    val error = when (e) {
        is TvFailure -> e
        is IllegalArgumentException -> TvFailure("invalid_input", "Check the argument types and values. Use 3–30 seconds for the interval.")
        else -> TvFailure("internal_error", "Could not complete the request. Check the local configuration.")
    }
    return buildJsonObject {
        put("error", error.code)
        put("message", error.message)
    }
}
