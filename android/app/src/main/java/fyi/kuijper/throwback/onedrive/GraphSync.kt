package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.PhotoRow
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject

/**
 * Enumerate only catalog metadata. The player requests original headers on demand.
 * A missing child can disappear mid-scan. A missing root must surface to the picker.
 */
internal class GraphSync(private val http: GraphHttp) {
    data class Changes(
        val upserts: List<PhotoRow>,
        val deletedIds: List<String>,
        val newDeltaLink: String,
        val foldersChanged: Boolean = false,
        val untypedDeletions: Set<String> = emptySet(),
        /** Only set when the root itself changed, which can also mean a new name. */
        val rootPath: String? = null,
    )

    private suspend fun GraphAccess.photo(id: String): PhotoRow? {
        val item = authorized(id) ?: return null
        return PhotoParser.toPhotoRow(item.getJSONObject("parentReference").optString("path"), item)
    }

    private data class PendingFolder(val id: String, val relativePath: String)

    suspend fun crawl(
        root: LibraryRoot,
        onFolder: (String) -> Unit = {},
        onBatch: suspend (List<PhotoRow>) -> Unit,
    ) {
        val access = GraphAccess(http, root)
        val folderId = root.folderId
        val visited = mutableSetOf<String>()
        val queue = ArrayDeque<PendingFolder>()
        queue.add(PendingFolder(folderId, ""))
        var found = false
        var descent = 0
        while (queue.isNotEmpty()) {
            val (id, relativePath) = queue.removeFirst()
            if (!visited.add(id)) continue
            if (id != folderId && !access.folder(id)) continue
            onFolder(relativePath)
            try {
                http.paginate("/me/drive/items/$id/children?%24select=$ITEM_FIELDS&%24top=200") { page ->
                    val children = page.driveItems().filter { root.directChild(it, id) }
                    // Try one branch first. Bound this head start so an empty subtree cannot starve siblings.
                    var firstFolder = true
                    for (child in children) {
                        if (!GraphSchema.isFolder(child)) continue
                        val childFolder = PendingFolder(
                            child.getString("id"),
                            "$relativePath/${child.optString("name")}".trim('/'),
                        )
                        if (!found && descent < 4 && firstFolder) {
                            queue.addFirst(childFolder)
                            descent++
                        } else queue.addLast(childFolder)
                        firstFolder = false
                    }
                    val path = children.firstNotNullOfOrNull {
                        it.optJSONObject("parentReference")?.optStringOrNull("path")
                    }.orEmpty()
                    val rows = children.mapNotNull { PhotoParser.toPhotoRow(path, it) }
                    if (rows.isNotEmpty()) {
                        found = true
                        onBatch(rows)
                    }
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
    suspend fun refresh(
        root: LibraryRoot, deltaLink: String, onDetails: (done: Int, total: Int) -> Unit = { _, _ -> },
    ): Changes {
        // An item can occur on several pages. Only its last occurrence counts.
        val latest = linkedMapOf<String, JSONObject>()
        val last = http.paginate(deltaLink) { page ->
            for (item in page.driveItems()) latest[item.getString("id")] = item
        }
        val link = last.optStringOrNull("@odata.deltaLink") ?: throw GraphFailure(502)
        val changedRoot = latest.remove(root.folderId)
        if (changedRoot?.isNull("deleted") == false) throw GraphFailure(404)
        // Graph need not replay the descendants of a moved or renamed folder.
        if (latest.values.any(GraphSchema::isFolder)) {
            return Changes(emptyList(), emptyList(), link, foldersChanged = true)
        }
        val access = GraphAccess(http, root)
        val candidates = latest.values.filter { item ->
            item.isNull("deleted") && item.isNull("remoteItem") &&
                (item.isNull("file") || GraphSchema.isMediaItem(item))
        }
        val rows = mutableListOf<PhotoRow>()
        // Keep at most four requests (and jobs) in flight. Any failure cancels the group.
        var checked = 0
        for (page in candidates.chunked(4)) {
            onDetails(checked, candidates.size)
            checked += page.size
            rows += coroutineScope {
                page.map { item -> async { access.photo(item.getString("id")) } }.awaitAll().filterNotNull()
            }
        }
        val removed = latest.keys - rows.map { it.id }.toSet()
        val untyped = latest.filterValues { !it.isNull("deleted") && it.isNull("file") && it.isNull("photo") }
        return Changes(rows, removed.toList(), link, untypedDeletions = untyped.keys, rootPath = changedRoot?.let { access.rootPath() })
    }
}
