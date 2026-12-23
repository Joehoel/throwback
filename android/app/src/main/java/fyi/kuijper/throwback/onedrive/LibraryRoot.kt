package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.PhotoUnavailable
import org.json.JSONObject

internal data class DriveIdentity(val id: String, val ownerId: String?) {
    init { require(id.isNotBlank()) }
}

/** A root is always bound to the verified personal drive used to read /me/drive. */
internal data class LibraryRoot(val driveId: String, val folderId: String, val scopeId: String = folderId) {
    init { require(driveId.isNotBlank() && folderId.isNotBlank()) }

    fun directChild(item: JSONObject, folder: String): Boolean {
        if (!item.isNull("remoteItem") || !item.isNull("deleted")) return false
        // A missing field is not evidence that the file left the library. Retry the page.
        val parent = item.optJSONObject("parentReference") ?: throw GraphFailure(502)
        val drive = parent.optStringOrNull("driveId") ?: throw GraphFailure(502)
        val id = parent.optStringOrNull("id") ?: throw GraphFailure(502)
        return drive == driveId && id == folder
    }
}

internal const val ITEM_FIELDS = "id,name,description,folder,file,photo,location,parentReference,remoteItem,deleted,cTag,eTag"

/** IDs survive moves. Resolve the current chain, including for previously indexed photos and URLs. */
internal class GraphAccess(private val http: GraphHttp, private val root: LibraryRoot) {
    suspend fun photo(id: String): PhotoRow? {
        val item = authorized(id) ?: return null
        return PhotoParser.toPhotoRow(item.getJSONObject("parentReference").optString("path"), item)
    }

    suspend fun authorized(id: String, fields: String = ITEM_FIELDS): JSONObject? {
        val item = current(id, fields) ?: return null
        // An incomplete detail response must not be mistaken for a deletion and advance delta.
        if (item.isNull("file") && item.isNull("photo") && item.isNull("folder")) throw GraphFailure(502)
        if (!GraphSchema.isMediaItem(item)) return null
        if (item.optJSONObject("parentReference")?.optStringOrNull("id") == null) throw GraphFailure(502)
        return item.takeIf { inside(it) }
    }

    suspend fun rootPath(): String? {
        val item = current(root.folderId, "id,name,folder,parentReference,remoteItem,deleted") ?: return null
        val parent = item.optJSONObject("parentReference") ?: return null
        if (!GraphSchema.isFolder(item) || parent.optString("driveId") != root.driveId) return null
        val name = item.optStringOrNull("name") ?: return null
        val path = parent.optStringOrNull("path") ?: return null
        if ("root:" !in path) return null
        return (path.substringAfter("root:").trim('/') + "/" + name).trimStart('/')
    }

    suspend fun folder(id: String): Boolean {
        val item = current(id) ?: return false
        return GraphSchema.isFolder(item) && inside(item)
    }

    private suspend fun current(id: String, fields: String = "id,folder,parentReference,remoteItem,deleted"): JSONObject? =
        http.getJsonOrNull("/me/drive/items/$id?%24select=$fields")
            ?.also { if (it.optStringOrNull("id") != id) throw GraphFailure(502) }
            ?.takeIf { it.isNull("deleted") && it.isNull("remoteItem") }

    private suspend fun inside(item: JSONObject): Boolean {
        val seen = mutableSetOf(item.getString("id"))
        var child = item
        while (seen.size <= 256) {
            val parent = child.optJSONObject("parentReference")?.optStringOrNull("id") ?: return false
            if (!root.directChild(child, parent) || !seen.add(parent)) return false
            if (parent == root.folderId) return true
            child = current(parent)?.takeIf(GraphSchema::isFolder) ?: return false
        }
        return false
    }
}

internal class OutsideLibrary : PhotoUnavailable()
