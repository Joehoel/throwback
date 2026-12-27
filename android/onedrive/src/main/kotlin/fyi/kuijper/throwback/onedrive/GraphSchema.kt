package fyi.kuijper.throwback.onedrive

import org.apache.commons.text.StringEscapeUtils
import org.json.JSONObject

/** Predicates over a raw Graph `driveItem`, so field-name knowledge lives in one place. */
object GraphSchema {
    fun version(item: JSONObject): String? = item.optStringOrNull("cTag") ?: item.optStringOrNull("eTag")

    /** OneDrive sometimes returns descriptions HTML-encoded. */
    fun description(item: JSONObject): String? =
        item.optStringOrNull("description")?.let(StringEscapeUtils::unescapeHtml4)

    fun isFolder(item: JSONObject): Boolean = item.optJSONObject("folder") != null

    fun isMediaItem(item: JSONObject): Boolean =
        item.optJSONObject("photo") != null || mimeType(item).startsWith("image/")

    /** Some personal drives omit the temporary URL even when it was explicitly selected. */
    fun contentLocation(item: JSONObject): String =
        item.optStringOrNull("@microsoft.graph.downloadUrl")?.takeIf { it.startsWith("https://") }
            ?: "/me/drive/items/${item.getString("id")}/content"

    fun mimeType(item: JSONObject): String =
        item.optJSONObject("file")?.optString("mimeType").orEmpty()
}
