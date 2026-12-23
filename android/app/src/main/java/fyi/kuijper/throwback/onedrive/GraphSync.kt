package fyi.kuijper.throwback.onedrive

/**
 * Enumerate only metadata. Embedded captions are fetched for photos actually displayed.
 * A missing child can disappear mid-scan. A missing root must surface to the picker.
 */
class GraphSync(private val http: GraphHttp) {
    private val select = "id,name,description,folder,file,photo,location,parentReference"

    data class Changes(val upserts: List<PhotoRow>, val deletedIds: List<String>, val newDeltaLink: String)

    suspend fun crawl(folderId: String, onBatch: suspend (List<PhotoRow>) -> Unit) {
        val queue = ArrayDeque<String>()
        queue.add(folderId)
        while (queue.isNotEmpty()) {
            val id = queue.removeFirst()
            try {
                http.paginate("/me/drive/items/$id/children?%24select=$select&%24top=200") { page ->
                    val children = page.driveItems()
                    for (child in children) {
                        if (GraphSchema.isFolder(child)) queue.add(child.getString("id"))
                    }
                    val path = children.firstNotNullOfOrNull {
                        it.optJSONObject("parentReference")?.optStringOrNull("path")
                    }.orEmpty()
                    val rows = PhotoParser.toPhotoRows(path, children)
                    if (rows.isNotEmpty()) onBatch(rows)
                }
            } catch (e: GraphFailure) {
                if (e.code != 404 || id == folderId) throw e
            }
        }
    }

    suspend fun initDeltaToken(folderId: String): String? = try {
        http.paginate("/me/drive/items/$folderId/delta?token=latest") {}.optStringOrNull("@odata.deltaLink")
    } catch (e: GraphFailure) {
        // A drive can support children but not token=latest. Keep the listing usable without a cursor.
        if (e.code != 400 && e.code != 405 && e.code != 501) throw e
        null
    }

    /** A failed detail read aborts this tick. Only a complete refresh can advance the stored link. */
    suspend fun refresh(deltaLink: String): Changes {
        val changed = linkedSetOf<String>()
        val deleted = linkedSetOf<String>()
        val last = http.paginate(deltaLink) { page ->
            for (item in page.driveItems()) {
                val id = item.getString("id")
                // An item can occur on several pages. Only its last occurrence counts.
                changed.remove(id)
                deleted.remove(id)
                when {
                    item.optJSONObject("deleted") != null -> deleted.add(id)
                    GraphSchema.isMediaItem(item) -> changed.add(id)
                }
            }
        }
        val link = last.optStringOrNull("@odata.deltaLink") ?: throw GraphFailure(502)
        val rows = changed.mapNotNull { id ->
            val full = http.getJsonOrNull("/me/drive/items/$id?%24select=$select")
            if (full == null) {
                deleted.add(id)
                return@mapNotNull null
            }
            if (full.optStringOrNull("id") != id) throw GraphFailure(502)
            val path = full.optJSONObject("parentReference")?.optStringOrNull("path").orEmpty()
            PhotoParser.toPhotoRow(path, full) ?: throw GraphFailure(502)
        }
        return Changes(rows, deleted.toList(), link)
    }
}
