package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.library.folderYear
import org.json.JSONObject

internal object PhotoParser {
    fun toPhotoRow(folderPath: String, item: JSONObject): PhotoRow? {
        if (!GraphSchema.isMediaItem(item)) return null
        return PhotoRow(
            id = item.getString("id"),
            name = item.optString("name"),
            event = eventFromPath(folderPath),
            year = null,
            folderYear = yearFromPath(folderPath),
            version = GraphSchema.version(item),
            description = GraphSchema.description(item),
            taken = null,
            path = folderPath,
            lat = item.optJSONObject("location")?.coord("latitude"),
            lon = item.optJSONObject("location")?.coord("longitude"),
        )
    }

    private fun JSONObject.coord(key: String): Double? =
        optDouble(key).takeIf { !it.isNaN() }

    fun eventFromPath(path: String): String =
        path.substringAfter("root:", path).trim('/').substringAfterLast('/').ifBlank { "OneDrive" }

    /** Fallback only after the original has confirmed that no usable capture date exists. */
    fun yearFromPath(path: String): Int? =
        path.substringAfter("root:", path).split('/').firstNotNullOfOrNull(::folderYear)
}
