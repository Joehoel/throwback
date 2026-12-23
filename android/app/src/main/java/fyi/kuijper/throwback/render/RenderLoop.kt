package fyi.kuijper.throwback.render

import android.os.Handler
import android.os.HandlerThread
import android.view.Choreographer

/** One render looper per live surface. The draw result requests the next vsync. */
internal class RenderLoop(private val frame: Frame) : Choreographer.FrameCallback {
    fun interface Frame {
        fun draw(now: Long): Boolean
    }

    private val worker = HandlerThread("photo-surface-render").apply { start() }
    private val handler = Handler(worker.looper)
    private var scheduled = false // render thread only

    fun requestFrame() {
        handler.post { schedule() }
    }

    private fun schedule() {
        if (scheduled) return
        scheduled = true
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun doFrame(frameTimeNanos: Long) {
        scheduled = false
        if (frame.draw(frameTimeNanos)) schedule()
    }

    /** SurfaceHolder releases the native buffer as soon as surfaceDestroyed returns. */
    fun stop() {
        handler.postAtFrontOfQueue {
            if (scheduled) Choreographer.getInstance().removeFrameCallback(this)
            worker.quit()
        }
        var interrupted = false
        while (worker.isAlive) {
            try {
                worker.join()
            } catch (_: InterruptedException) {
                interrupted = true
            }
        }
        if (interrupted) Thread.currentThread().interrupt()
    }
}
