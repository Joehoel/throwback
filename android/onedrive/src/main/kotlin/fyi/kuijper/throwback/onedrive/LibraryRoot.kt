package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.SourceId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.supervisorScope
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

data class DriveIdentity(val id: String, val ownerId: String?) {
    init { require(id.isNotBlank()) }

    // A photo belongs to the verified drive and account across OAuth clients.
    val sourceId get() = SourceId("onedrive", ownerId.orEmpty(), id)
}

suspend fun GraphHttp.driveIdentity(): DriveIdentity {
    val drive = getJson("/me/drive?%24select=id,owner")
    return DriveIdentity(
        checkNotNull(drive.optStringOrNull("id")),
        drive.optJSONObject("owner")?.optJSONObject("user")?.optStringOrNull("id"),
    )
}

/** A root is always bound to the verified personal drive used to read /me/drive. */
data class LibraryRoot(val driveId: String, val folderId: String, val scopeId: String = folderId) {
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

const val ITEM_FIELDS = "id,name,description,folder,file,photo,location,parentReference,remoteItem,deleted,cTag,eTag"

/** IDs survive moves. Resolve the current chain, including for previously indexed photos and URLs. */
class GraphAccess(private val http: GraphHttp, private val root: LibraryRoot) {
    // Only a guess about which folders to request together. Each check still reads and compares every folder.
    private val parents = ConcurrentHashMap<String, String>()

    suspend fun authorized(id: String, fields: String = ITEM_FIELDS): JSONObject? = check(id) {
        val item = current(id, fields) ?: return@check null
        // An incomplete detail response must not be mistaken for a deletion and advance delta.
        if (item.isNull("file") && item.isNull("photo") && item.isNull("folder")) throw GraphFailure(502)
        if (!GraphSchema.isMediaItem(item)) return@check null
        if (item.optJSONObject("parentReference")?.optStringOrNull("id") == null) throw GraphFailure(502)
        item.takeIf { inside(it) }
    }

    suspend fun rootFolder(): JSONObject? {
        val item = current(root.folderId, "id,name,folder,parentReference,remoteItem,deleted") ?: return null
        val parent = item.optJSONObject("parentReference") ?: return null
        if (!GraphSchema.isFolder(item) || parent.optString("driveId") != root.driveId) return null
        return item
    }

    suspend fun rootPath(): String? {
        val item = rootFolder() ?: return null
        val name = item.optStringOrNull("name") ?: return null
        val path = item.getJSONObject("parentReference").optStringOrNull("path") ?: return null
        if ("root:" !in path) return null
        return (path.substringAfter("root:").trim('/') + "/" + name).trimStart('/')
    }

    suspend fun folder(id: String): Boolean = check(id) {
        val item = current(id) ?: return@check false
        GraphSchema.isFolder(item) && inside(item)
    }

    /** A failed guess outside the real chain must not fail the check, nor keep it waiting. */
    private suspend fun <T> check(id: String, block: suspend Chain.() -> T): T = supervisorScope {
        try {
            Chain(this).apply { request(parents[id]) }.block()
        } finally {
            coroutineContext.cancelChildren()
        }
    }

    private suspend fun current(id: String, fields: String = "id,folder,parentReference,remoteItem,deleted"): JSONObject? =
        http.getJsonOrNull("/me/drive/items/$id?%24select=$fields")
            ?.also { if (it.optStringOrNull("id") != id) throw GraphFailure(502) }
            ?.takeIf { it.isNull("deleted") && it.isNull("remoteItem") }

    private inner class Chain(private val scope: CoroutineScope) {
        private val folders = mutableMapOf<String, Deferred<JSONObject?>>()

        fun request(from: String?) {
            var id = from
            while (id != null && id != root.folderId && id !in folders) {
                val folder = id
                folders[folder] = scope.async { current(folder) }
                id = parents[folder]
            }
        }

        suspend fun inside(item: JSONObject): Boolean {
            val seen = mutableSetOf(item.getString("id"))
            var child = item
            while (seen.size <= 256) {
                val parent = child.optJSONObject("parentReference")?.optStringOrNull("id") ?: return false
                if (!root.directChild(child, parent) || !seen.add(parent)) return false
                parents[child.getString("id")] = parent
                if (parent == root.folderId) return true
                request(parent)
                child = folders.getValue(parent).await()?.takeIf(GraphSchema::isFolder) ?: return false
            }
            return false
        }
    }
}
