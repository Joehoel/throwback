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
    repeat(2) { boxBlur(pixels, scratch, w, h, 3) }
    return createBitmap(w, h).apply { setPixels(pixels, 0, w, 0, 0, w, h) }
}

/** Separable box-blur (horizontal then vertical) over an [r]-window per channel. */
private fun boxBlur(p: IntArray, tmp: IntArray, w: Int, h: Int, r: Int) {
    for (y in 0 until h) {
        val row = y * w
        for (x in 0 until w) {
            var a = 0; var rr = 0; var g = 0; var b = 0; var n = 0
            for (xi in maxOf(0, x - r)..minOf(w - 1, x + r)) {
                val c = p[row + xi]
                a += (c ushr 24) and 0xff
                rr += (c ushr 16) and 0xff
                g += (c ushr 8) and 0xff
                b += c and 0xff
                n++
            }
            tmp[row + x] = ((a / n) shl 24) or ((rr / n) shl 16) or ((g / n) shl 8) or (b / n)
        }
    }
    for (x in 0 until w) {
        for (y in 0 until h) {
            var a = 0; var rr = 0; var g = 0; var b = 0; var n = 0
            for (yi in maxOf(0, y - r)..minOf(h - 1, y + r)) {
                val c = tmp[yi * w + x]
                a += (c ushr 24) and 0xff
                rr += (c ushr 16) and 0xff
                g += (c ushr 8) and 0xff
                b += c and 0xff
                n++
            }
            p[y * w + x] = ((a / n) shl 24) or ((rr / n) shl 16) or ((g / n) shl 8) or (b / n)
        }
    }
}
