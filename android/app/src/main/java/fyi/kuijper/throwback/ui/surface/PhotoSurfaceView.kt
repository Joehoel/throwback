package fyi.kuijper.throwback.ui.surface

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.os.SystemClock
import android.util.AttributeSet
import android.view.SurfaceHolder
import android.view.SurfaceView
import fyi.kuijper.throwback.ui.SlideImage
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.max
import kotlin.math.min

/** Renders at the panel's native resolution even when Android composites the UI at 1080p. */
class PhotoSurfaceView @JvmOverloads constructor(context: Context, attrs: AttributeSet? = null) :
    SurfaceView(context, attrs), SurfaceHolder.Callback {

    // A single atomic hand-off. Only the render thread mutates slide and animation state.
    private data class Transition(val image: SlideImage?, val fadeMillis: Float)
    private val pending = AtomicReference<Transition?>()
    private var cur: SlideImage? = null
    private var prev: SlideImage? = null
    @Volatile private var paused = false
    @Volatile private var slideMillis = 15_000

    // Per-slide animation clocks in ms, advanced by frame delta (so pause just stops advancing them).
    private var slideClock = 0L          // drives the current slide's Ken Burns progress
    private var fadeClock = 0L           // drives the crossfade-in of the current slide
    private var fadeMs = 1500f            // this slide's crossfade length, set per present() (manual = short)
    private var prevFrozenProgress = 1f  // the outgoing slide is held at the progress it had at swap
    private var lastFrameUptime = 0L

    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val matrix = Matrix()

    private val renderLoop = RenderLoop(FRAME_MS)
    init {
        holder.addCallback(this)
        // Behind the window (default), so Compose overlays (caption, hints) draw on top in the UI layer.
        setZOrderMediaOverlay(false)
    }

    fun present(image: SlideImage?, fadeMillis: Float) {
        pending.set(Transition(image, fadeMillis))
    }

    fun setPaused(value: Boolean) { paused = value }

    fun setSlideMillis(value: Int) { slideMillis = value }

    // --- SurfaceHolder.Callback ------------------------------------------------------------------

    override fun surfaceCreated(h: SurfaceHolder) {
        val (nw, nh) = nativeModeSize()
        // Ask SurfaceFlinger for a native-resolution buffer regardless of this view's on-screen box.
        if (nw > 0 && nh > 0) h.setFixedSize(nw, nh) // -> surfaceChanged fires again with the new size
        startRenderLoop()
    }

    override fun surfaceChanged(h: SurfaceHolder, format: Int, width: Int, height: Int) = Unit

    override fun surfaceDestroyed(h: SurfaceHolder) {
        // Blocks until the render thread has finished any in-flight frame, so nothing locks/posts the
        // canvas after this returns and the surface is released — the alternative aborts natively (SIGABRT
        // on the graphics buffer) when the screensaver/show is dismissed mid-frame. See [RenderLoop.stop].
        renderLoop.stop()
    }

    // --- render loop -----------------------------------------------------------------------------

    private fun startRenderLoop() {
        lastFrameUptime = SystemClock.uptimeMillis()
        renderLoop.start { drawFrame() }
    }

    private fun drawFrame() {
        val now = SystemClock.uptimeMillis()
        val dt = now - lastFrameUptime
        lastFrameUptime = now
        pending.getAndSet(null)?.let { transition ->
            prevFrozenProgress = progressOf(slideClock)
            prev = if (transition.image == null) null else cur
            cur = transition.image
            slideClock = 0L
            fadeClock = 0L
            fadeMs = transition.fadeMillis
        }
        // Keep the crossfade active when stepping manually during pause.
        fadeClock += dt
        if (!paused) slideClock += dt

        val canvas = try {
            holder.lockHardwareCanvas()
        } catch (e: IllegalStateException) {
            null
        } ?: return
        try {
            canvas.drawColor(Color.BLACK)
            val current = cur ?: return
            val fade = min(1f, fadeClock.toFloat() / fadeMs)
            // Outgoing slide stays visible underneath until the new one has fully faded in (no black flash).
            if (fade < 1f) prev?.let { drawSlide(canvas, it, prevFrozenProgress, alpha = 1f) } else prev = null
            drawSlide(canvas, current, progressOf(slideClock), alpha = fade)
        } finally {
            holder.unlockCanvasAndPost(canvas)
        }
    }

    private fun progressOf(clock: Long): Float =
        min(1f, clock.toFloat() / slideMillis.coerceAtLeast(1))

    /** Draw one slide at [progress] (0..1 Ken Burns) and [alpha], cover-filling or fit+blur per orientation. */
    private fun drawSlide(canvas: Canvas, slide: SlideImage, progress: Float, alpha: Float) {
        val sw = canvas.width.toFloat()
        val sh = canvas.height.toFloat()
        if (sw <= 0 || sh <= 0) return
        val kb = slide.kb
        val scale = lerp(kb.scaleStart, kb.scaleEnd, progress)
        paint.alpha = (alpha * 255f).toInt().coerceIn(0, 255)

        if (slide.landscape) {
            // Cover-fill the screen, then pan within the overscan the zoom created.
            drawCover(canvas, slide.sharp, sw, sh, scale, panX = lerp(kb.panXStart, kb.panXEnd, progress),
                panY = lerp(kb.panYStart, kb.panYEnd, progress))
        } else {
            // Portrait: blurred cover behind, the whole photo fit on top (bumped to fill more height).
            slide.blurred?.let { drawCover(canvas, it, sw, sh, scale = 1.08f, panX = 0f, panY = 0f) }
            drawFit(canvas, slide.sharp, sw, sh, scale = scale + PORTRAIT_BUMP,
                panY = lerp(kb.panYStart, kb.panYEnd, progress))
        }
    }

    private fun drawCover(c: Canvas, bmp: Bitmap, sw: Float, sh: Float, scale: Float, panX: Float, panY: Float) {
        val bw = bmp.width.toFloat()
        val bh = bmp.height.toFloat()
        val s = max(sw / bw, sh / bh) * scale
        val drawW = bw * s
        val drawH = bh * s
        val left = (sw - drawW) / 2f + panX * (drawW - sw) / 2f
        val top = (sh - drawH) / 2f + panY * (drawH - sh) / 2f
        matrix.setScale(s, s)
        matrix.postTranslate(left, top)
        c.drawBitmap(bmp, matrix, paint)
    }

    private fun drawFit(c: Canvas, bmp: Bitmap, sw: Float, sh: Float, scale: Float, panY: Float) {
        val bw = bmp.width.toFloat()
        val bh = bmp.height.toFloat()
        val s = min(sw / bw, sh / bh) * scale
        val drawW = bw * s
        val drawH = bh * s
        val left = (sw - drawW) / 2f
        // Only pan within whatever vertical overscan the scale produced (0 if the photo fits within height).
        val top = (sh - drawH) / 2f + panY * max(0f, drawH - sh) / 2f
        matrix.setScale(s, s)
        matrix.postTranslate(left, top)
        c.drawBitmap(bmp, matrix, paint)
    }

    // --- sizing / diagnostics --------------------------------------------------------------------

    /** The display's full native mode size (= what a SurfaceView buffer can reach), or (0,0) if unknown. */
    private fun nativeModeSize(): Pair<Int, Int> {
        val mode = display?.mode ?: return 0 to 0
        return mode.physicalWidth to mode.physicalHeight
    }

    private companion object {
        const val FRAME_MS = 16L
        const val PORTRAIT_BUMP = 0.18f
    }
}

private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t
