package fyi.kuijper.throwback.music

/**
 * The KPN launcher starts its TV preview 1.2 to 1.8 seconds after Home pauses the music.
 * Someone who pauses first and then goes Home starts that preview later.
 */
internal const val PREVIEW_MILLIS = 2_200L

/** On a busy TV, Spotify reported its pause up to 1.7 seconds after the preview started. */
private const val LATE_PAUSE_MILLIS = 3_000L

/** Music opens its own player around the time it reports that it plays. */
private const val OWN_PLAYER_MILLIS = 1_000L
private const val RESUME_MILLIS = 2 * 60_000L

/**
 * Android does not say why music paused. Treat it as an interruption only when another
 * player starts around the same time, so music someone paused themselves stays paused.
 */
internal class Interruption<T : Any> {
    private var music: T? = null
    private var pausedAt = 0L
    private var interrupted = false
    private var playingSince: Long? = null
    private var otherStartedAt: Long? = null

    fun playing(now: Long) {
        clear()
        playingSince = now
    }

    fun paused(music: T, now: Long) {
        this.music = music
        pausedAt = now
        interrupted = otherStartedAt?.let { now - it <= LATE_PAUSE_MILLIS } ?: false
        playingSince = null
        otherStartedAt = null
    }

    fun otherPlayerStarted(now: Long) {
        if (playingSince?.let { now - it > OWN_PLAYER_MILLIS } == true) otherStartedAt = now
        if (music != null && now - pausedAt <= PREVIEW_MILLIS) interrupted = true
    }

    fun clear() {
        music = null
        interrupted = false
        playingSince = null
        otherStartedAt = null
    }

    /** The music to resume. Each interruption is used at most once. */
    fun take(now: Long): T? {
        val result = music.takeIf { interrupted && now - pausedAt <= RESUME_MILLIS }
        music = null
        interrupted = false
        return result
    }
}
