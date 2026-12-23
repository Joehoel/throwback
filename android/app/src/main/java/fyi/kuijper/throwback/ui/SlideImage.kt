package fyi.kuijper.throwback.ui

import android.graphics.Bitmap

/** Decoded once for both the Compose and native-resolution renderers. */
class SlideImage(val sharp: Bitmap, val blurred: Bitmap?, val kb: KenBurns) {
    val landscape = sharp.width >= sharp.height
}
