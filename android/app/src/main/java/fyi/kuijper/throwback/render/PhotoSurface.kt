package fyi.kuijper.throwback.render

import android.app.ActivityManager
import android.content.Context
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import fyi.kuijper.throwback.player.SlideClock

@Composable
internal fun PhotoSurface(image: SlideImage, clock: SlideClock) {
    AndroidView(factory = ::PhotoView, modifier = Modifier.fillMaxSize()) { it.show(image, clock) }
}

private class PhotoView(context: Context) : SurfaceView(context), SurfaceHolder.Callback {
    private data class Scene(val image: SlideImage, val clock: SlideClock)
    @Volatile private var scene: Scene? = null
    private var loop: RenderLoop? = null
    private var limitToHd = context.getSystemService(ActivityManager::class.java)?.isLowRamDevice != false
    private val reduceSize = Runnable {
        limitToHd = true
        sizeBuffer()
    }

    init {
        holder.setFormat(PixelFormat.RGBX_8888)
        holder.addCallback(this)
    }

    fun show(image: SlideImage, clock: SlideClock) {
        val next = Scene(image, clock)
        if (scene == next) return
        scene = next
        loop?.requestFrame()
    }

    private fun sizeBuffer(): SlowFrames? {
        // The KPN box can output UHD over HDMI but only composite a 1080p app window.
        // Forcing a larger buffer leaves three quarters black after returning from Settings.
        val size = bufferSize(width, height, limitToHd)
        if (size == null || (size.first == width && size.second == height)) {
            holder.setSizeFromLayout()
        } else {
            holder.setFixedSize(size.first, size.second)
        }
        if (size == null || (size.first <= 1920 && size.second <= 1080)) return null
        return display?.mode?.let { SlowFrames(it.refreshRate) }
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        if (loop != null) return
        var monitor = sizeBuffer()
        val dissolve = Dissolve<SlideImage>()
        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        val bounds = RectF()
        loop = RenderLoop { now ->
            val target = scene ?: return@RenderLoop false
            val canvas = try {
                holder.lockHardwareCanvas()
            } catch (_: IllegalStateException) {
                null
            }
            // Retry a transient lock failure even on pause.
            val needsFrame = if (canvas == null) true else try {
                dissolve.draw(target.image, target.clock, now) { image, progress, alpha ->
                    image.draw(canvas, progress, alpha, paint, bounds)
                }
            } finally {
                holder.unlockCanvasAndPost(canvas)
            }
            val active = monitor
            if (active != null && (canvas == null || active.overloaded(now, needsFrame))) {
                monitor = null
                post(reduceSize)
            }
            needsFrame
        }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        loop?.requestFrame()
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        loop?.stop()
        removeCallbacks(reduceSize)
        loop = null
    }
}
