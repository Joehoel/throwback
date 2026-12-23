package fyi.kuijper.throwback.render

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import androidx.core.graphics.withSave
import kotlin.random.Random

/** Prepare once on the decode worker. Both displays can use the same immutable photo. */
class SlideImage(private val photo: Bitmap, id: String) {
    private val transparent = photo.hasAlpha()
    private val backdrop = if (photo.width < photo.height) blurredBackground(photo).apply { prepareToDraw() } else null
    private val portrait get() = backdrop != null
    internal val bytes = photo.allocationByteCount.toLong() + (backdrop?.allocationByteCount ?: 0)

    // One deterministic Ken Burns move per photo. Never pan a portrait horizontally.
    private val zoom: Float
    private val move: Move
    private val direction: Float
    private enum class Move { ZoomIn, ZoomOut, Vertical, Horizontal }

    init {
        val random = Random(id.hashCode())
        zoom = .10f + random.nextFloat() * .06f
        move = Move.entries[random.nextInt(if (portrait) 3 else 4)]
        direction = if (random.nextBoolean()) 1f else -1f
    }

    /** Paint and bounds belong to the surface, never to the shared bitmap. */
    internal fun draw(canvas: Canvas, progress: Float, alpha: Int, paint: Paint, bounds: RectF) {
        val w = canvas.width.toFloat()
        val h = canvas.height.toFloat()
        val base = if (portrait) minOf(w / photo.width, h / photo.height) else maxOf(w / photo.width, h / photo.height)
        val amount = when (move) {
            Move.ZoomIn -> progress
            Move.ZoomOut -> 1f - progress
            else -> 1f
        }
        val scale = base * (1f + zoom * amount + if (portrait) .18f else 0f)
        val dx = (photo.width * scale - w) / 2f
        val dy = (photo.height * scale - h) / 2f
        // Bound travel by the viewport, even for an extreme panorama.
        val pan = direction * (2f * progress - 1f)
        val x = if (move == Move.Horizontal) pan * .6f * minOf(dx, w * zoom / 2f) else 0f
        val y = if (move == Move.Vertical) pan * .5f * dy.coerceIn(0f, h * zoom / 2f) else 0f

        // Translucent files need a black base and a single group fade. Opaque photos can
        // dissolve directly into the surface, without another screen-sized render target.
        val layer = if (transparent && alpha < 255) canvas.saveLayerAlpha(0f, 0f, w, h, alpha) else -1
        if (transparent) canvas.drawColor(Color.BLACK)
        paint.alpha = if (transparent) 255 else alpha
        if (backdrop != null) canvas.withSave {
            // Never fade the blur AND the sharp photo into the same opaque pixel.
            if (!transparent) canvas.clipOutRect(x - dx, y - dy, w + dx + x, h + dy + y)
            val cover = maxOf(w / backdrop.width, h / backdrop.height)
            val bx = (backdrop.width * cover - w) / 2f
            val by = (backdrop.height * cover - h) / 2f
            bounds.set(-bx, -by, w + bx, h + by)
            canvas.drawBitmap(backdrop, null, bounds, paint)
        }
        bounds.set(x - dx, y - dy, w + dx + x, h + dy + y)
        canvas.drawBitmap(photo, null, bounds, paint)
        if (layer >= 0) canvas.restoreToCount(layer)
    }
}
