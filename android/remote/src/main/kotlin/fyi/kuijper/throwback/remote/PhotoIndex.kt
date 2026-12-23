package fyi.kuijper.throwback.remote

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class IndexQuery(val filter: String = "all", val after: String = "", val limit: Int = 10) {
    init {
        require(filter in FILTERS && limit in 0..MAX_LIMIT && after.length <= MAX_CURSOR)
    }

    companion object {
        const val MAX_LIMIT = 25
        const val MAX_CURSOR = 512
        val FILTERS = listOf("all", "current", "pending", "missing_date", "missing_description", "missing_both")
    }
}

@Serializable
data class IndexSummary(val total: Int, val pending: Int, val dated: Int, val described: Int, val missingBoth: Int)

/** Only returned by the explicit photo index request. No owner, coordinates or media credentials. */
@Serializable
data class IndexedPhoto(
    val id: String, val name: String, val path: String, val version: String?,
    val taken: String?, val year: Int?, val folderYear: Int?, val dateSource: String?,
    val description: String?, val descriptionSource: String?, val embeddedCaption: String?,
    val metadataRead: Boolean, val visible: Boolean, val truncated: Boolean,
)

@Serializable
data class IndexPage(
    val syncing: Boolean, val summary: IndexSummary, val photos: List<IndexedPhoto>, val nextAfter: String?,
) {
    companion object {
        /** writeUTF uses at most three bytes per UTF-16 code unit. Leave room for the envelope and cursor. */
        fun bounded(syncing: Boolean, summary: IndexSummary, rows: List<IndexedPhoto>, limit: Int): IndexPage {
            var remaining = 17_000
            val photos = rows.take(limit).takeWhile {
                remaining -= Json.encodeToString(it).length + 1
                remaining >= 0
            }
            require(photos.isNotEmpty() || rows.isEmpty() || limit == 0)
            val cursor = photos.lastOrNull()?.id?.takeIf { photos.size < rows.size }
            return IndexPage(syncing, summary, photos, cursor)
        }
    }
}
