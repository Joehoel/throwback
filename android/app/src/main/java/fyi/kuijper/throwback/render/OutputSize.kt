package fyi.kuijper.throwback.render

/** Only the active TV mode counts. Never request an HDMI switch or an unbounded buffer. */
internal fun bufferSize(width: Int, height: Int, limitToHd: Boolean): Pair<Int, Int>? {
    if (width <= 0 || height <= 0 || width < height) return null
    val scale = if (limitToHd) 1 else 2
    val factor = minOf(1f, 1920f * scale / width, 1080f * scale / height)
    return (width * factor).toInt().coerceAtLeast(1) to (height * factor).toInt().coerceAtLeast(1)
}

/** One slow texture upload is fine. Step down if at least a quarter of 60 intervals miss a vsync. */
internal class SlowFrames(refreshRate: Float) {
    private val lateNanos = 1_500_000_000.0 / refreshRate
    private var previous = 0L
    private var intervals = 0
    private var late = 0

    fun overloaded(now: Long, moving: Boolean): Boolean {
        if (previous != 0L) {
            if (now - previous > lateNanos) late++
            intervals++
        }
        previous = if (moving) now else 0L
        if (intervals < 60) return false
        val overloaded = late >= 15
        intervals = 0
        late = 0
        return overloaded
    }
}
