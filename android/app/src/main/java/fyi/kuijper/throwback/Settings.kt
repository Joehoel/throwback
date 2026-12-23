package fyi.kuijper.throwback

import android.content.Context
import androidx.core.content.edit
import fyi.kuijper.throwback.remote.SLIDE_SECONDS
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Snapshot of the settings the UI/engine follows reactively. */
data class SettingsSnapshot(
    val slideSeconds: Int,
    val shuffle: Boolean,
    val captionEnabled: Boolean,
    val surfaceRenderer: Boolean,
)

/**
 * App settings for the slideshow. Persisted in SharedPreferences, but also exposed as [state]
 * ([StateFlow]) so a change lands directly in the combined [UiState] without manual copying.
 */
class Settings(context: Context) {
    private val prefs = context.applicationContext
        .getSharedPreferences("throwback_settings", Context.MODE_PRIVATE)

    private val _state = MutableStateFlow(read())
    val state: StateFlow<SettingsSnapshot> = _state.asStateFlow()

    private fun read() = SettingsSnapshot(
        slideSeconds = prefs.getInt("slide_seconds", 8).coerceIn(SLIDE_SECONDS),
        shuffle = prefs.getBoolean("shuffle", true),
        captionEnabled = prefs.getBoolean("caption_enabled", true),
        surfaceRenderer = prefs.getBoolean("surface_renderer", false),
    )

    /** Seconds per photo (clamped 3–30). */
    var slideSeconds: Int
        get() = _state.value.slideSeconds
        set(value) {
            val clamped = value.coerceIn(SLIDE_SECONDS)
            prefs.edit { putInt("slide_seconds", clamped) }
            _state.value = _state.value.copy(slideSeconds = clamped)
        }

    /** True = shuffle, false = chronological. */
    var shuffle: Boolean
        get() = _state.value.shuffle
        set(value) {
            prefs.edit { putBoolean("shuffle", value) }
            _state.value = _state.value.copy(shuffle = value)
        }

    var captionEnabled: Boolean
        get() = _state.value.captionEnabled
        set(value) {
            prefs.edit { putBoolean("caption_enabled", value) }
            _state.value = _state.value.copy(captionEnabled = value)
        }

    /** Use the panel's native resolution through [ui.surface.PhotoSurfaceView]. */
    var surfaceRenderer: Boolean
        get() = _state.value.surfaceRenderer
        set(value) {
            prefs.edit { putBoolean("surface_renderer", value) }
            _state.value = _state.value.copy(surfaceRenderer = value)
        }

    /** Whether the one-time "set as screensaver" hint has been shown. (No reactivity needed.) */
    var screensaverHintShown: Boolean
        get() = prefs.getBoolean("screensaver_hint_shown", false)
        set(value) { prefs.edit { putBoolean("screensaver_hint_shown", value) } }
}
