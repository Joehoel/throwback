package fyi.kuijper.throwback.onedrive

import android.content.Context
import android.graphics.Bitmap
import coil3.SingletonImageLoader
import coil3.request.CachePolicy
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import fyi.kuijper.throwback.ui.SlideImage
import fyi.kuijper.throwback.ui.blurredBackground
import fyi.kuijper.throwback.ui.randomKenBurns
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import kotlin.random.Random

internal suspend fun loadSlide(
    context: Context,
    freshLink: suspend () -> String,
    id: String,
    longestEdge: Int,
    decoder: (suspend (String) -> Bitmap?)? = null,
): SlideImage = withContext(Dispatchers.Default) {
    suspend fun decode(url: String): Bitmap {
        if (decoder != null) return decoder(url) ?: throw IOException()
        // The session-owned SlideWindow is the only cache for decoded photos.
        val request = ImageRequest.Builder(context).data(url).allowHardware(false)
            .size(longestEdge, longestEdge)
            .memoryCachePolicy(CachePolicy.DISABLED).diskCachePolicy(CachePolicy.DISABLED).build()
        return when (val result = SingletonImageLoader.get(context).execute(request)) {
            is SuccessResult -> result.image.toBitmap()
            is ErrorResult -> throw result.throwable
        }
    }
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
