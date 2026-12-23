package fyi.kuijper.throwback.player

/** Immutable mapping from System.nanoTime (also Choreographer's timebase) to time on this slide. */
class SlideClock private constructor(
    private val startNanos: Long,
    private val pausedAt: Long?,
    internal val durationMillis: Long,
    internal val userInitiated: Boolean,
) {
    val paused get() = pausedAt != null

    internal fun start(now: Long, millis: Long, manual: Boolean) =
        SlideClock(now, if (paused) now else null, millis, manual)

    internal fun withPause(pause: Boolean, now: Long): SlideClock = when {
        pause == paused -> this
        pause -> SlideClock(startNanos, now, durationMillis, userInitiated)
        else -> SlideClock(startNanos + (now - checkNotNull(pausedAt)), null, durationMillis, userInitiated)
    }

    private fun elapsed(now: Long) = ((pausedAt ?: now) - startNanos).coerceAtLeast(0)
    internal fun elapsedMillis(now: Long) = elapsed(now) / 1_000_000L
    internal fun progress(now: Long) = (elapsed(now) / (durationMillis * 1_000_000f)).coerceAtMost(1f)

    companion object {
        internal val Idle = SlideClock(0, null, 1, false)
    }
}
