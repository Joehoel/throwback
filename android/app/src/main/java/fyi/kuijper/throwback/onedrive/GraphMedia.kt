package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.ExifCaption
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Graph allows custom thumbnails up to this edge. Decode at the same size. */
internal const val SLIDE_EDGE = 1920

/** One selected folder. Recheck ancestry and the indexed version before serving its media. */
internal class GraphMedia(private val http: GraphHttp, root: LibraryRoot) {
    private val access = GraphAccess(http, root)

    suspend fun verify(photo: PhotoRow) {
        val item = access.authorized(photo.id) ?: throw PhotoUnavailable()
        if (photo.version != null && GraphSchema.version(item) != photo.version) throw PhotoUnavailable()
    }

    suspend fun metadata(photo: PhotoRow) = withContext(Dispatchers.Default) {
        val bytes = readMetadataHeader { size ->
            val item = access.authorized(photo.id, "$ITEM_FIELDS,@microsoft.graph.downloadUrl") ?: throw PhotoUnavailable()
            if (photo.version != null && GraphSchema.version(item) != photo.version) throw PhotoUnavailable()
            http.getBytes(GraphSchema.contentLocation(item), size) { verify(photo) }
        } ?: return@withContext null
        val parsed = ExifCaption.read(bytes) ?: return@withContext null
        verify(photo)
        parsed
    }

    /**
     * Graph returns custom sizes as fields on a thumbnail set (ADR-0004).
     * A square bounding box preserves portrait resolution without cropping. URLs expire.
     */
    suspend fun thumbnailUrl(photo: PhotoRow): String? {
        verify(photo)
        val field = "c${SLIDE_EDGE}x$SLIDE_EDGE"
        return http.getJsonOrNull("/me/drive/items/${photo.id}/thumbnails/0?\$select=$field") { verify(photo) }
            ?.optJSONObject(field)?.optStringOrNull("url")?.takeIf { it.startsWith("https://") }
    }
}
