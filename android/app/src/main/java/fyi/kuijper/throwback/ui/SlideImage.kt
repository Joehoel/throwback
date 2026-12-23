package fyi.kuijper.throwback.ui

import android.content.Context
import android.graphics.Bitmap
import coil3.SingletonImageLoader
import coil3.network.HttpException
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphMedia
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.random.Random

/** Decoded once for both the Compose and native-resolution renderers. */
class SlideImage(val sharp: Bitmap, val blurred: Bitmap?, val kb: KenBurns) {
    val landscape = sharp.width >= sharp.height
}

suspend fun loadSlide(context: Context, media: GraphMedia, id: String): SlideImage = withContext(Dispatchers.Default) {
    val loader = SingletonImageLoader.get(context)
    // Signed thumbnail links are short-lived. Retry once with a fresh link if the CDN rejects one.
    suspend fun decode(): Bitmap {
        val url = media.thumbnailUrl(id) ?: throw GraphFailure(404)
        val request = ImageRequest.Builder(context).data(url).allowHardware(false).build()
        return when (val result = loader.execute(request)) {
            is SuccessResult -> result.image.toBitmap()
            is ErrorResult -> throw result.throwable
        }
    }
    val sharp = try {
        decode()
    } catch (e: HttpException) {
        if (e.response.code !in listOf(401, 403, 404, 410)) throw e
        decode()
    }
    val landscape = sharp.width >= sharp.height
    val blurred = if (landscape) null else blurredBackground(sharp)
    SlideImage(sharp, blurred, randomKenBurns(Random(id.hashCode()), allowHorizontalPan = landscape))
}
