package fyi.kuijper.throwback.onedrive

import org.json.JSONObject

/** Predicates over a raw Graph `driveItem`, so field-name knowledge lives in one place. */
internal object GraphSchema {
    fun version(item: JSONObject): String? = item.optStringOrNull("cTag") ?: item.optStringOrNull("eTag")

    fun isFolder(item: JSONObject): Boolean = item.optJSONObject("folder") != null

    fun isMediaItem(item: JSONObject): Boolean =
        item.optJSONObject("photo") != null || mimeType(item).startsWith("image/")

    fun mimeType(item: JSONObject): String =
        item.optJSONObject("file")?.optString("mimeType").orEmpty()
}
