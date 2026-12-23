package fyi.kuijper.throwback.render

import android.graphics.Bitmap
import androidx.core.graphics.createBitmap
import androidx.core.graphics.scale

/** Downsample the portrait backdrop before blurring. Works on TVs predating RenderEffect. */
internal fun blurredBackground(input: Bitmap): Bitmap {
    val scale = minOf(1f, 280f / input.width, 512f / input.height)
    val w = (input.width * scale).toInt().coerceAtLeast(1)
    val h = (input.height * scale).toInt().coerceAtLeast(1)
    val pixels = IntArray(w * h)
    input.scale(w, h).getPixels(pixels, 0, w, 0, 0, w, h)
    val scratch = IntArray(pixels.size)
    repeat(2) {
        blurRows(pixels, scratch, w, h)
        blurRows(scratch, pixels, h, w)
    }
    return createBitmap(w, h).apply { setPixels(pixels, 0, w, 0, 0, w, h) }
}

/** Write transposed rows so the same pass blurs columns and restores the original orientation. */
private fun blurRows(input: IntArray, output: IntArray, w: Int, h: Int) {
    val radius = 3
    for (y in 0 until h) {
        val row = y * w
        for (x in 0 until w) {
            val start = maxOf(0, x - radius)
            val end = minOf(w, x + radius + 1)
            var a = 0; var r = 0; var g = 0; var b = 0
            for (i in start until end) {
                val c = input[row + i]
                a += (c ushr 24) and 0xff
                r += (c ushr 16) and 0xff
                g += (c ushr 8) and 0xff
                b += c and 0xff
            }
            val n = end - start
            output[x * h + y] = ((a / n) shl 24) or ((r / n) shl 16) or ((g / n) shl 8) or (b / n)
        }
    }
}
