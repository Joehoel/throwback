package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.SLIDE_SECONDS
import fyi.kuijper.throwback.remote.Screen
import io.modelcontextprotocol.kotlin.sdk.types.ToolSchema
import kotlinx.serialization.json.*

/** The schema of each successful structuredContent object, including nullable Android state. */
internal object McpSchemas {
    private fun type(name: String) = buildJsonObject { put("type", name) }
    private fun nullable(name: String) = buildJsonObject {
        putJsonArray("type") { add(name); add("null") }
    }

    private fun schema(fields: Map<String, JsonObject>, required: List<String> = fields.keys.toList()) =
        ToolSchema(properties = JsonObject(fields), required = required)

    private val string = type("string")
    private val boolean = type("boolean")
    private val device = mapOf("device" to string)
    private val settings = mapOf(
        "interval" to buildJsonObject {
            put("type", "integer")
            put("minimum", SLIDE_SECONDS.first)
            put("maximum", SLIDE_SECONDS.last)
        },
        "shuffle" to boolean,
        "captions" to boolean,
    )
    private val options = Json.encodeToJsonElement(schema(settings)).jsonObject
    private val state = Json.encodeToJsonElement(schema(mapOf(
        "version" to string,
        "screen" to buildJsonObject {
            put("type", "string")
            put("enum", JsonArray(Screen.entries.map { JsonPrimitive(it.name) }))
        },
        "paused" to nullable("boolean"),
        "syncing" to boolean,
        "indexed" to type("integer"),
        "settings" to options,
    ))).jsonObject

    val noInput = schema(emptyMap())
    private val targetFields = mapOf("device" to buildJsonObject {
        put("type", "string")
        put("minLength", 1)
        put("description", "Exact saved TV name from list_tvs")
    })
    val target = schema(targetFields)
    val control = schema(targetFields + ("action" to buildJsonObject {
        put("type", "string")
        put("enum", JsonArray(playback.keys.map(::JsonPrimitive)))
    }))
    val update = schema(targetFields + settings, required = listOf("device"))

    val devices = schema(mapOf("devices" to buildJsonObject {
        put("type", "array")
        put("items", string)
    }))
    private val statusFields = device + mapOf(
        "installed" to boolean,
        "version" to nullable("string"),
        "controlAvailable" to boolean,
        "state" to state,
    )
    val status = schema(statusFields, statusFields.keys.toList() - "state")
    val opened = schema(statusFields + ("opened" to boolean), status.required.orEmpty() + "opened")
    val installation = schema(device + mapOf("version" to string, "changed" to boolean))
    val playbackState = schema(device + ("state" to state))
    val slideshowSettings = schema(device + ("settings" to options))
}
