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
                put("address", Address.parse("${endpoint.host}:${endpoint.port}").toString())
                put("name", endpoint.name)
            }
        }
    }
}

internal fun ThrowbackTv.statusResult(launch: Boolean = false) = buildJsonObject {
    val result = if (launch) open() else status()
    put("device", name)
    if (launch) put("opened", true)
    put("installed", result.version != null)
    put("version", result.version)
    put("controlAvailable", result.foreground != null)
    result.foreground?.let { put("state", Json.encodeToJsonElement(it)) }
}

internal fun Installation.result(device: String) = buildJsonObject {
    put("device", device)
    put("version", version)
    put("changed", changed)
}

internal fun ThrowbackTv.settingsResult(change: SettingsChange? = null) = buildJsonObject {
    val state = if (change == null) control(Action.STATUS) else settings(change)
    put("device", name)
    put("settings", Json.encodeToJsonElement(state.settings))
}

internal fun ThrowbackTv.playbackResult(action: Action) = buildJsonObject {
    put("device", name)
    put("state", Json.encodeToJsonElement(control(action)))
}

internal fun failure(e: Exception, hint: String? = null): JsonObject {
    val error = when (e) {
        is TvFailure -> e
        is IllegalArgumentException -> TvFailure("invalid_input", "Check the argument types and values.")
        else -> TvFailure("internal_error", "Could not complete the request. Check the local configuration.")
    }
    return buildJsonObject {
        put("error", error.code)
        put("message", hint ?: error.message)
    }
}
