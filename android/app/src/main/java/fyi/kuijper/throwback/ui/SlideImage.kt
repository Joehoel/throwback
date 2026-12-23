package fyi.kuijper.throwback.ui

import android.content.Context
import android.graphics.Bitmap
import coil3.SingletonImageLoader
import coil3.request.CachePolicy
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphMedia
import fyi.kuijper.throwback.onedrive.LibraryRoot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import kotlin.random.Random

/** Decoded once for both the Compose and native-resolution renderers. */
class SlideImage(val sharp: Bitmap, val blurred: Bitmap?, val kb: KenBurns) {
    val landscape = sharp.width >= sharp.height
}

suspend fun loadSlide(
    context: Context,
    media: GraphMedia,
    root: LibraryRoot,
    id: String,
    decoder: (suspend (String) -> Bitmap?)? = null,
): SlideImage = withContext(Dispatchers.Default) {
    suspend fun decode(url: String): Bitmap {
        if (decoder != null) return decoder(url) ?: throw IOException()
        // The session-owned SlideWindow is the only cache for decoded photos.
        val request = ImageRequest.Builder(context).data(url).allowHardware(false)
            .memoryCachePolicy(CachePolicy.DISABLED).diskCachePolicy(CachePolicy.DISABLED).build()
        return when (val result = SingletonImageLoader.get(context).execute(request)) {
            is SuccessResult -> result.image.toBitmap()
            is ErrorResult -> throw result.throwable
        }
    }
    suspend fun freshLink() = media.thumbnailUrl(root, id) ?: throw GraphFailure(404)
    val url = freshLink()
    val sharp = try {
        decode(url)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        // The CDN link may have expired. Verify membership again before trying a new one once.
        decode(freshLink())
    }
    val landscape = sharp.width >= sharp.height
    val blurred = if (landscape) null else blurredBackground(sharp)
    SlideImage(sharp, blurred, randomKenBurns(Random(id.hashCode()), allowHorizontalPan = landscape))
}
