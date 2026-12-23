package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.core.trimToNull
import org.json.JSONObject

/** Trimmed string at [key], or null when absent or blank. */
fun JSONObject.optStringOrNull(key: String): String? = (opt(key) as? String)?.trimToNull()

/** Only an explicit empty array represents an empty folder. A partial response must never prune the index. */
internal fun JSONObject.driveItems(): List<JSONObject> {
    val items = optJSONArray("value") ?: throw GraphFailure(502)
    return List(items.length()) { index ->
        items.optJSONObject(index)?.takeIf { it.optStringOrNull("id") != null } ?: throw GraphFailure(502)
    }
}
