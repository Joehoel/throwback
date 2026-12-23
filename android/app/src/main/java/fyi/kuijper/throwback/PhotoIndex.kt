package fyi.kuijper.throwback

import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.remote.IndexPage
import fyi.kuijper.throwback.remote.IndexQuery
import fyi.kuijper.throwback.remote.IndexedPhoto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A local diagnostic read must never trigger a download or move the playback cursor. */
internal suspend fun PhotoDao.indexPage(root: String, query: IndexQuery, visible: String?, syncing: Boolean) =
    withContext(Dispatchers.IO) {
        val (summary, rows) = indexSnapshot(root, query.filter, visible, query.after, query.limit)
        IndexPage.bounded(syncing, summary, rows.map { it.details(visible) }, query.limit)
    }

private fun PhotoRow.details(visibleId: String?): IndexedPhoto {
    var truncated = false
    fun String.clip(max: Int): String {
        if (length <= max) return this
        truncated = true
        return take(if (this[max - 1].isHighSurrogate()) max - 1 else max)
    }
    val textSource = description?.let { descriptionSource ?: "provider" }
    return IndexedPhoto(
        id, name.clip(256), path.substringAfter("root:").clip(512), version?.clip(160),
        taken, year, folderYear, dateSource ?: "folder".takeIf { year != null && taken == null },
        description?.clip(1024), textSource, embeddedCaption?.takeIf { it != description }?.clip(512),
        metadataRead, id == visibleId, truncated,
    )
}
