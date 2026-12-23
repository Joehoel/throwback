package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.Entry
import fyi.kuijper.throwback.library.LibrarySource
import fyi.kuijper.throwback.library.Page
import fyi.kuijper.throwback.library.PhotoDetails
import fyi.kuijper.throwback.library.PhotoEditor
import fyi.kuijper.throwback.library.PhotoId
import fyi.kuijper.throwback.library.PhotoRef
import fyi.kuijper.throwback.library.SourceId
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.apache.commons.text.StringEscapeUtils
import org.json.JSONObject

/** Personal OneDrive item IDs are single path segments. Reject arbitrary paths from imported marks. */
private val itemId = Regex("[A-Za-z0-9!_-]{1,512}")
private const val MAX_BYTES = 50 * 1024 * 1024

internal suspend fun GraphHttp.account(): SourceId {
    val drive = driveIdentity()
    return SourceId("onedrive", checkNotNull(drive.ownerId), drive.id)
}

/** A page can contain only non-photos. Preserve its continuation even when the result is empty. */
internal suspend fun GraphHttp.children(
    drive: String, folder: String, cursor: String?, beforeRetry: suspend () -> Unit = {},
): Page {
    require(itemId.matches(folder))
    val path = "/me/drive/items/$folder/children"
    fun continuation(link: String): String {
        val url = link.toHttpUrl()
        check(url.isHttps && url.host == "graph.microsoft.com" && url.port == 443)
        val decoded = url.pathSegments.joinToString("/")
        check(decoded == "v1.0$path" || decoded == "v1.0/drives/$drive/items/$folder/children")
        return link
    }
    val url = cursor?.let(::continuation)
        ?: "$path?%24select=id,name,folder,file,photo,parentReference,deleted,remoteItem&%24top=50"
    val page = getJsonOrNull(url, beforeRetry) ?: throw GraphFailure(404)
    val parent = LibraryRoot(drive, folder)
    val entries = page.driveItems().mapNotNull { item ->
        if (!parent.directChild(item, folder)) return@mapNotNull null
        val directory = GraphSchema.isFolder(item)
        if (!directory && !GraphSchema.isMediaItem(item)) return@mapNotNull null
        val id = item.getString("id")
        check(itemId.matches(id))
        Entry(id, item.getString("name"), directory)
    }
    val next = if (page.isNull("@odata.nextLink")) null else continuation(page.getString("@odata.nextLink"))
    check(next == null || next != cursor)
    return Page(entries, next)
}

/** The TV and this process have independent grants. A mark supplies an identity, never permission. */
internal class DesktopLibrary(
    override val id: SourceId,
    override val root: String,
    override val images: Boolean,
    writable: Boolean,
    private val active: () -> Unit,
    private val token: suspend () -> String,
    private val http: OkHttpClient = oneDriveHttp,
) : LibrarySource {
    private val graph = OkHttpGraphHttp(::accessToken, http = http)
    private val membership = GraphAccess(graph, LibraryRoot(id.library, root))

    // Refresh reads the current grant itself. Also check after waiting on another refresh.
    private suspend fun accessToken(): String = token().also { active() }

    private suspend fun checkRoot() {
        check(itemId.matches(root) && graph.account() == id)
        checkNotNull(membership.rootFolder())
    }

    override suspend fun verifyFolder(folder: String) {
        require(itemId.matches(folder))
        checkRoot()
        check(folder == root || membership.folder(folder))
        active()
    }

    override suspend fun list(folder: String, cursor: String?): Page {
        verifyFolder(folder)
        val page = graph.children(id.library, folder, cursor) { verifyFolder(folder) }
        verifyFolder(folder)
        return page
    }

    private suspend fun authorized(item: String, download: Boolean = false): JSONObject {
        if (!itemId.matches(item)) throw OutsideLibrary()
        checkRoot()
        val fields = if (download) "$ITEM_FIELDS,size,@microsoft.graph.downloadUrl" else "$ITEM_FIELDS,size"
        val current = membership.authorized(item, fields) ?: throw OutsideLibrary()
        active()
        return current
    }

    override suspend fun inspect(item: String): PhotoDetails {
        val current = authorized(item)
        val ref = PhotoRef(PhotoId(id, item), checkNotNull(current.optStringOrNull("eTag")))
        return PhotoDetails(
            ref, current.getString("name"),
            current.optStringOrNull("description")?.let(StringEscapeUtils::unescapeHtml4),
            current.getLong("size").also { check(it >= 0) },
            GraphSchema.mimeType(current).equals("image/jpeg", ignoreCase = true),
        )
    }

    private suspend fun checked(ref: PhotoRef, download: Boolean = false): JSONObject {
        require(ref.photo.source == id)
        val current = authorized(ref.photo.item, download)
        check(current.optStringOrNull("eTag") == ref.version)
        return current
    }

    override suspend fun verify(ref: PhotoRef) {
        checked(ref)
    }

    override suspend fun read(ref: PhotoRef, limit: Int): ByteArray {
        require(limit in 1..MAX_BYTES)
        val current = checked(ref, download = true)
        val url = current.getString("@microsoft.graph.downloadUrl")
        check(url.startsWith("https://"))
        val size = current.getLong("size")
        check(size > 0)
        val count = minOf(size, limit.toLong()).toInt()
        val bytes = checkNotNull(graph.getBytes(url, count) { verify(ref) })
        check(bytes.size == count)
        verify(ref)
        return bytes
    }

    override val editor = if (!writable) null else PhotoEditor { ref, bytes, beforeUpload ->
        require(bytes.size in 1..MAX_BYTES)
        check(GraphSchema.mimeType(checked(ref)).equals("image/jpeg", ignoreCase = true))
        val updated = upload(http, accessToken(), ref, bytes) {
            verify(ref)
            beforeUpload()
        }
        verify(updated)
        updated
    }
}
