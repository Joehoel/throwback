package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.ExifCaption
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.ImageSize
import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** One selected folder. Recheck ancestry and the indexed version before serving its media. */
internal class GraphMedia(private val http: GraphHttp, root: LibraryRoot) {
    private val access = GraphAccess(http, root)

    suspend fun verify(photo: PhotoRow) {
        val item = access.authorized(photo.id) ?: throw OutsideLibrary()
        if (photo.version != null && GraphSchema.version(item) != photo.version) throw PhotoUnavailable()
    }

    suspend fun metadata(photo: PhotoRow) = withContext(Dispatchers.Default) {
        val bytes = readMetadataHeader { size ->
            val item = access.authorized(photo.id, "$ITEM_FIELDS,@microsoft.graph.downloadUrl") ?: throw OutsideLibrary()
            if (photo.version != null && GraphSchema.version(item) != photo.version) throw OutsideLibrary()
            // Some personal drives omit the annotation even when explicitly selected.
            val url = item.optStringOrNull("@microsoft.graph.downloadUrl")
                ?.takeIf { it.startsWith("https://") } ?: "/me/drive/items/${photo.id}/content"
            http.getBytes(url, size) { verify(photo) }
        } ?: return@withContext null
        val parsed = ExifCaption.read(bytes) ?: return@withContext null
        verify(photo)
        parsed
    }

    /**
     * Graph returns custom sizes as fields on a thumbnail set (ADR-0004).
     * A square bounding box preserves portrait resolution without cropping. URLs expire.
     */
    suspend fun thumbnailUrl(photo: PhotoRow, size: ImageSize = ImageSize()): String? {
        verify(photo)
        val edge = size.longestEdge.coerceIn(1, 1920)
        val field = "c${edge}x$edge"
        return http.getJsonOrNull("/me/drive/items/${photo.id}/thumbnails/0?\$select=$field") { verify(photo) }
            ?.optJSONObject(field)?.optStringOrNull("url")?.takeIf { it.startsWith("https://") }
    }
}
