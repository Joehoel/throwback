package fyi.kuijper.throwback.render

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import androidx.core.graphics.createBitmap
import org.junit.Assert.*
import org.junit.Test

class SlideImageTest {
    private val output = createBitmap(320, 180)
    private val canvas = Canvas(output)
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val bounds = RectF()

    @Test fun narrowPortraitBlursBothAxesWithoutSwappingThem() {
        val photo = createBitmap(2, 9)
        for (y in 0..8) {
            photo.setPixel(0, y, Color.rgb(0, y * 20, 0))
            photo.setPixel(1, y, Color.rgb(200, y * 20, 0))
        }
        val blur = blurredBackground(photo)
        for (x in 0..1) {
            assertEquals(Color.rgb(100, 45, 0), blur.getPixel(x, 0))
            assertEquals(Color.rgb(100, 115, 0), blur.getPixel(x, 8))
        }
    }

    @Test fun halfDissolveMixesPortraitAndBackdropOnlyOnce() {
        for (alpha in listOf(false, true)) {
            val bitmap = createBitmap(90, 160).apply {
                eraseColor(Color.RED)
                setHasAlpha(alpha)
            }
            val image = SlideImage(bitmap, "portrait")
            canvas.drawColor(Color.BLUE)
            image.draw(canvas, .5f, 128, paint, bounds)
            for (x in 0 until output.width) {
                val color = output.getPixel(x, 90)
                assertTrue(Color.red(color) in 127..129)
                assertTrue(Color.blue(color) in 126..128)
            }
        }
    }

    @Test fun coverAndPanNeverExposeTheOldBufferAtTheEdges() {
        for ((width, height) in listOf(160 to 90, 100 to 100, 400 to 50, 90 to 160)) {
            val bitmap = createBitmap(width, height).apply {
                eraseColor(Color.GREEN)
                setHasAlpha(false)
            }
            repeat(10) { seed ->
                val image = SlideImage(bitmap, "$seed")
                for (p in listOf(0f, .5f, 1f)) {
                    canvas.drawColor(Color.BLUE)
                    image.draw(canvas, p, 255, paint, bounds)
                    for (x in listOf(0, 160, 319)) for (y in listOf(0, 90, 179)) {
                        assertEquals(Color.GREEN, output.getPixel(x, y))
                    }
                }
            }
        }
    }
}
