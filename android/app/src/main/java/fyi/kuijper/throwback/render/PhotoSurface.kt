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
        // Some TV boxes expose only 1080p to Android even with a UHD HDMI signal.
        val mode = display?.mode
        val size = mode?.let { bufferSize(it.physicalWidth, it.physicalHeight, limitToHd) }
        if (size == null) {
            holder.setSizeFromLayout()
            return null
        }
        holder.setFixedSize(size.first, size.second)
        return if (size.first > 1920 || size.second > 1080) SlowFrames(mode.refreshRate) else null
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
            if (canvas == null) {
                // Retry a transient lock failure even on pause. Don't insist on a UHD buffer.
                if (monitor != null) {
                    monitor = null
                    post(reduceSize)
                }
                return@RenderLoop true
            }
            val moving = try {
                dissolve.draw(target.image, target.clock, now) { image, progress, alpha ->
                    image.draw(canvas, progress, alpha, paint, bounds)
                }
            } finally {
                holder.unlockCanvasAndPost(canvas)
            }
            if (monitor?.overloaded(now, moving) == true) {
                monitor = null
                post(reduceSize)
            }
            moving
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
