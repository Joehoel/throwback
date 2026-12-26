package fyi.kuijper.throwback.music

/**
 * The KPN launcher starts its TV preview 1.2 to 1.8 seconds after Home pauses the music.
 * Someone who pauses first and then goes Home starts that preview later.
 */
internal const val PREVIEW_MILLIS = 2_200L
private const val RESUME_MILLIS = 2 * 60_000L

/**
 * Android does not say why music paused. Treat it as an interruption only when another
 * player starts right after it, so music someone paused themselves stays paused.
 */
internal class Interruption<T : Any> {
    private var music: T? = null
    private var pausedAt = 0L
    private var interrupted = false

    fun paused(music: T, now: Long) {
        this.music = music
        pausedAt = now
        interrupted = false
    }

    fun otherPlayerStarted(now: Long) {
        if (music != null && now - pausedAt <= PREVIEW_MILLIS) interrupted = true
    }

    fun clear() {
        music = null
        interrupted = false
    }

    /** The music to resume. Each interruption is used at most once. */
    fun take(now: Long): T? {
        val result = music.takeIf { interrupted && now - pausedAt <= RESUME_MILLIS }
        clear()
        return result
    }
}
