package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.ImageSize
import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Provides a TV-sized thumbnail URL for a photo. Graph renders thumbnails as JPEG regardless of
 * source format (HEIC/PNG/…), so all formats are supported. URLs are short-lived → fetch just
 * before display, don't persist (ADR-0004).
 *
 * We request a custom `c1920x1920` bounding box rather than the predefined `large` (≤800px longest
 * edge): on a 1080p/4K panel 800px is a heavy upscale, made worse by the Ken Burns zoom. The box is
 * square so the *longest* edge is 1920 for both orientations — a 1920x1080 box would cap a portrait
 * photo at 1080px tall, where the Fit layout (SlideshowCanvas) needs its height. Graph fits within
 * the box (no crop), preserving aspect. This realises ADR-0004's stated "~1920px" intent.
 *
 * TRAP: a custom size is *not* a path segment like `large`/`medium`/`small`. Addressing it as
 * `/thumbnails/0/c1920x1920` makes Graph reject the whole OData path ("must end with the navigation
 * property…"). Custom sizes must be requested via `$select` on the thumbnail set; the URL then comes
 * back as a property named after the size (`{ "c1920x1920": { "url": … } }`).
 *
 * A missing thumbnail (404) is legitimate → `null`; a transient error (503) throws and is
 * deliberately caught by [fyi.kuijper.throwback.engine.SlideshowEngine] into an offline hint.
 */
internal class GraphMedia(private val http: GraphHttp) {

    suspend fun requirePhoto(root: LibraryRoot, id: String) = GraphAccess(http, root).requirePhoto(id)

    suspend fun verify(root: LibraryRoot, photo: PhotoRow) {
        val fresh = GraphAccess(http, root).photo(photo.id) ?: throw OutsideLibrary()
        if (photo.version != null && fresh.version != photo.version) throw PhotoUnavailable()
    }

    suspend fun metadata(root: LibraryRoot, photo: PhotoRow) = withContext(Dispatchers.Default) {
        val access = GraphAccess(http, root)
        val bytes = DescriptionResolver({ _, size ->
            val url = access.original(photo) ?: return@DescriptionResolver null
            http.getBytes(url, size) { verify(root, photo) }
        }).header(photo.id) ?: return@withContext null
        val parsed = ExifCaption.read(bytes) ?: return@withContext null
        verify(root, photo)
        parsed
    }

    suspend fun thumbnailUrl(
        root: LibraryRoot, id: String, size: ImageSize = ImageSize(), expected: PhotoRow? = null,
    ): String? {
        suspend fun checkAccess() = if (expected == null) requirePhoto(root, id) else verify(root, expected)
        checkAccess()
        val edge = size.longestEdge.coerceIn(1, 1920)
        val field = "c" + edge + "x" + edge
        return http.getJsonOrNull("/me/drive/items/$id/thumbnails/0?\$select=$field") { checkAccess() }
            ?.optJSONObject(field)?.optStringOrNull("url")?.takeIf { it.startsWith("https://") }
    }
}
