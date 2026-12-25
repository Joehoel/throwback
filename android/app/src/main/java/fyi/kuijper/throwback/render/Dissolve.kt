package fyi.kuijper.throwback.render

import fyi.kuijper.throwback.player.SlideClock
import kotlin.math.roundToInt

/** Sample the two visible photos without retaining a history or allocating on every vsync. */
internal class Dissolve<T : Any> {
    private var current: T? = null
    private var progress = 0f
    private var outgoing: T? = null
    private var frozen = 0f
    private var fadeStart = 0L
    private var opacity = 1f

    /** Returns true only while another vsync is needed. A manual step dissolves even on pause. */
    inline fun draw(image: T, clock: SlideClock, now: Long, paint: (T, Float, Int) -> Unit): Boolean {
        if (current !== image) {
            // Rapid navigation must not flash an intermediate photo that was barely visible.
            if (opacity >= .5f) {
                outgoing = current
                frozen = progress
            }
            // Returning to the photo that is still visible continues from its pose.
            progress = if (outgoing === image) frozen else 0f
            if (outgoing === image) outgoing = null
            current = image
            fadeStart = now
        }
        // Rechecking a single-photo album must not snap back to the start of the move.
        progress = maxOf(progress, clock.progress(now))
        val fadeNanos = if (clock.userInitiated) 200_000_000f else 1_500_000_000f
        opacity = if (outgoing == null) 1f else ((now - fadeStart) / fadeNanos).coerceIn(0f, 1f)
        if (opacity >= 1f) outgoing = null
        outgoing?.let { paint(it, frozen, 255) }
        if (opacity > 0f) paint(image, progress, (opacity * 255).roundToInt())
        return outgoing != null || (!clock.paused && progress < 1f)
    }
}
