package fyi.kuijper.throwback

import fyi.kuijper.throwback.engine.Folder
import fyi.kuijper.throwback.engine.SignInCode
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.music.SpotifyStart
import fyi.kuijper.throwback.music.Track
import fyi.kuijper.throwback.player.SlideClock
import fyi.kuijper.throwback.ui.screens.IndexStatusText

/** One folder in the picker's navigation path (root = id null). */
data class Crumb(val id: String?, val name: String)

/** What a screen draws. */
sealed interface UiState {
    data object Loading : UiState
    data object NeedsConnect : UiState
    data class ShowCode(val code: SignInCode) : UiState
    data class PickFolder(
        val path: List<Crumb>,
        val folders: List<Folder>,
        val suggestions: List<Folder>,
        val loading: Boolean,
        val canCancel: Boolean,
        /** A folder was just chosen; the "Kies deze map" button shows a loading state until photos arrive. */
        val preparing: Boolean,
    ) : UiState
    /** The running slideshow (the app's "home"). */
    data class Show(
        val frame: SlideshowEngine.Frame?,
        val clock: SlideClock,
        val captionEnabled: Boolean,
        val hint: String?,
        val music: Track? = null,
        /** Only while [music] is absent. */
        val spotify: SpotifyStart? = null,
    ) : UiState
    data class Settings(
        val playback: SettingsSnapshot,
        val index: IndexStatusText,
        val folderPath: String?,
    ) : UiState
    data class Error(val message: String, val canChangeFolder: Boolean) : UiState
}

/** Where the app is. Owned by [MainViewModel]. */
sealed interface Nav {
    /** Connected, waiting for the first photo. */
    data object Booting : Nav
    data object Connect : Nav
    data class ShowingCode(val code: SignInCode) : Nav
    /** Retain the original selection until the first photo arrives or the picker is dismissed. */
    data class PickingFolder(val previousFolder: String?, val fromSettings: Boolean) : Nav
    data object Showing : Nav
    data class SettingsOpen(val folderPath: String?) : Nav
    data class Failed(val message: String) : Nav
}
