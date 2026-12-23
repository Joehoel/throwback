package fyi.kuijper.throwback.onedrive

import org.json.JSONObject

/**
 * Enumerate only metadata. Embedded captions are fetched for photos actually displayed.
 * A missing child can disappear mid-scan. A missing root must surface to the picker.
 */
class GraphSync(private val http: GraphHttp) {
    data class Changes(
        val upserts: List<PhotoRow>,
        val deletedIds: List<String>,
        val newDeltaLink: String,
        val foldersChanged: Boolean = false,
        val untypedDeletions: Set<String> = emptySet(),
    )

    suspend fun crawl(root: LibraryRoot, onBatch: suspend (List<PhotoRow>) -> Unit) {
        val access = GraphAccess(http, root)
        val folderId = root.folderId
        val visited = mutableSetOf<String>()
        val queue = ArrayDeque<String>()
        queue.add(folderId)
        while (queue.isNotEmpty()) {
            val id = queue.removeFirst()
            if (!visited.add(id)) continue
            if (id != folderId && !access.folder(id)) continue
            try {
                http.paginate("/me/drive/items/$id/children?%24select=$ITEM_FIELDS&%24top=200") { page ->
                    val children = page.driveItems().filter { root.directChild(it, id) }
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
    suspend fun refresh(root: LibraryRoot, deltaLink: String): Changes {
        // An item can occur on several pages. Only its last occurrence counts.
        val latest = linkedMapOf<String, JSONObject>()
        val last = http.paginate(deltaLink) { page ->
            for (item in page.driveItems()) latest[item.getString("id")] = item
        }
        val link = last.optStringOrNull("@odata.deltaLink") ?: throw GraphFailure(502)
        if (latest.remove(root.folderId)?.isNull("deleted") == false) throw GraphFailure(404)
        // Graph need not replay the descendants of a moved or renamed folder.
        if (latest.values.any(GraphSchema::isFolder)) {
            return Changes(emptyList(), emptyList(), link, foldersChanged = true)
        }
        val access = GraphAccess(http, root)
        val rows = latest.values.mapNotNull { item ->
            when {
                !item.isNull("deleted") || !item.isNull("remoteItem") -> null
                !item.isNull("file") && !GraphSchema.isMediaItem(item) -> null
                // A sparse delta can contain only the ID. Resolve it before deciding it is gone.
                else -> access.photo(item.getString("id"))
            }
        }
        val removed = latest.keys - rows.map { it.id }.toSet()
        val untyped = latest.filterValues { !it.isNull("deleted") && it.isNull("file") && it.isNull("photo") }
        return Changes(rows, removed.toList(), link, untypedDeletions = untyped.keys)
    }
}
