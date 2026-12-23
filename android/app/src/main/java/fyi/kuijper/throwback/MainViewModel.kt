package fyi.kuijper.throwback

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import fyi.kuijper.throwback.engine.FolderPicker
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.engine.SyncEngine
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.Reply
import fyi.kuijper.throwback.remote.Screen
import fyi.kuijper.throwback.remote.TvSettings
import fyi.kuijper.throwback.remote.TvStatus
import io.sentry.SentryLevel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/**
 * Coordinator: owns only the navigation flow ([Nav]) and derives [UiState] from it, combined with the
 * shared engines (slideshow/sync/settings). The ongoing state (playlist, sync progress, settings) lives
 * in the engines from [AppContainer], not here, so all mutable state sits with its owner and nothing
 * has to be synced by hand.
 */
class MainViewModel(app: Application) : AndroidViewModel(app) {
    private val container = (app as ThrowbackApp).container
    private val store = container.store
    private val session = container.session
    private val db = container.db
    private val graph = container.graph
    private val settings = container.settings
    private val slideshow: SlideshowEngine = container.slideshow
    private val sync: SyncEngine = container.sync

    // Load errors are routed via handleError (re-login etc.).
    private val picker = FolderPicker(graph, viewModelScope, ::handleError)

    // Determined synchronously at start from SharedPreferences: connected → Booting (Loading), never the
    // connect screen. Avoids the connect-screen flash that occurred when the initial value was
    // NeedsConnect while the async DB read was still running.
    private val navFlow = MutableStateFlow<Nav>(
        if (store.isConnected) Nav.Booting else Nav.Connect
    )

    private var connectJob: Job? = null
    private var identityJob: Job? = null

    // The single in-flight "wait for the first photos, then start the show" waiter (the boot handshake).
    // A new folder choice / retry cancels it, so at most one runs and the show starts exactly once.
    private var firstPhotosJob: Job? = null

    val state: StateFlow<UiState> =
        combine(navFlow, slideshow.state, sync.state, settings.state, picker.state) { nav, slide, syncS, set, pick ->
            render(nav, slide, syncS, set, pick)
        }.stateIn(
            scope = viewModelScope,
            started = SharingStarted.Eagerly,
            initialValue = render(
                navFlow.value, slideshow.state.value, sync.state.value, settings.state.value, picker.state.value,
            ),
        )

    private fun render(
        nav: Nav,
        slide: SlideshowEngine.State,
        syncS: SyncEngine.State,
        set: SettingsSnapshot,
        pick: FolderPicker.State,
    ): UiState = when (nav) {
        is Nav.Booting -> UiState.Loading
        is Nav.Connect -> UiState.NeedsConnect
        is Nav.ShowingCode -> UiState.ShowCode(nav.code)
        is Nav.PickingFolder -> UiState.PickFolder(
            pick.path, pick.folders, pick.suggestions, pick.loading,
            canCancel = store.hasFolder, preparing = pick.preparing,
        )
        is Nav.Showing -> if (slide.frame == null && !syncS.syncing && !slideshow.hasPhotos) {
            UiState.Error(syncS.failure?.let(Errors::message) ?: Errors.EMPTY_FOLDER, canChangeFolder = true)
        } else UiState.Show(
            frame = slide.frame,
            paused = slide.paused,
            captionEnabled = set.captionEnabled,
            hint = slide.failure?.let(Errors::slideHint),
            surfaceRenderer = set.surfaceRenderer,
            slideSeconds = set.slideSeconds,
            userInitiated = slide.userInitiated,
        )
        is Nav.SettingsOpen -> UiState.Settings(
            slideSeconds = set.slideSeconds,
            shuffle = set.shuffle,
            captionEnabled = set.captionEnabled,
            surfaceRenderer = set.surfaceRenderer,
            indexed = syncS.indexed,
            processed = syncS.processed,
            total = syncS.total,
            located = syncS.located,
            geocoded = syncS.geocoded,
            indexing = syncS.syncing,
            syncError = syncS.failure?.let(Errors::message),
        )
        is Nav.Failed -> UiState.Error(nav.message, store.isConnected && store.hasFolder)
    }

    init {
        viewModelScope.launch {
            combine(sync.state, slideshow.state) { index, show ->
                (index.failure as? OneDriveAuth.ReauthRequired) ?: (show.failure as? OneDriveAuth.ReauthRequired)
            }.collect { expired ->
                if (expired != null && store.isConnected) handleError(expired)
            }
        }
        when {
            store.isConnected && store.hasFolder -> startShow()
            store.isConnected -> openRootFolder()
            else -> {} // navFlow is already on Connect
        }
        if (store.isConnected) identifyUser()
    }

    fun connect() {
        connectJob?.cancel()
        connectJob = viewModelScope.launch {
            Telemetry.breadcrumb("connect: start device-code login", "user")
            try {
                val dc = session.startDeviceCode()
                navFlow.value = Nav.ShowingCode(dc)
                session.completeLogin(dc, ::lookupOwner)
                identifyUser()
                if (store.hasFolder) startShow() else openRootFolder()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                handleError(e)
            }
        }
    }

    private suspend fun lookupOwner(): String? = try {
        graph.driveOwnerId()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Telemetry.captureHandled(e, "auth.identify", SentryLevel.INFO)
        null
    }

    /** Normal starts use the cached owner. First login can identify in parallel with folder selection. */
    private fun identifyUser() {
        store.ownerId?.let { Telemetry.setUser(it); return }
        identityJob?.cancel()
        identityJob = viewModelScope.launch {
            val id = lookupOwner() ?: return@launch
            store.ownerId = id
            Telemetry.setUser(id)
        }
    }

    private fun openRootFolder() {
        navFlow.value = Nav.PickingFolder
        picker.openRoot()
    }

    /** Open the folder picker without clearing the connection — "Other folder". */
    fun changeFolder() {
        Telemetry.breadcrumb("user opened the folder picker", "user")
        firstPhotosJob?.cancel()
        slideshow.stop()
        openRootFolder()
    }

    /** Cancel in the picker: back to the show if a folder already exists. */
    fun cancelFolderPick() {
        if (store.hasFolder) startShow()
    }

    fun openFolder(crumb: Crumb) = picker.open(crumb)

    fun back() = picker.back()

    fun selectSuggestion(suggestion: FolderSuggestion) = onFolderChosen(Crumb(suggestion.id, suggestion.name))

    fun selectCurrentFolder() {
        picker.chooseCurrent()?.let(::onFolderChosen)
    }

    private fun onFolderChosen(crumb: Crumb) {
        val id = crumb.id ?: return
        picker.markPreparing()
        if (id != store.folderId || !slideshow.hasPhotos) {
            sync.reset()
            slideshow.reset()
            store.folderId = id
        }
        startShow()
    }

    /** One cancellable handshake for boot, retry, settings and folder changes (ADR-0006). */
    private fun startShow() {
        firstPhotosJob?.cancel()
        picker.cancel()
        val root = store.folderId ?: return openRootFolder()
        if (navFlow.value !is Nav.PickingFolder || !picker.state.value.preparing) navFlow.value = Nav.Booting
        firstPhotosJob = viewModelScope.launch {
            try {
                slideshow.open(root, settings.shuffle)
                sync.ensure(root)
                if (!slideshow.hasPhotos) {
                    val result = sync.state.first { it.indexed > 0 || !it.syncing }
                    if (!slideshow.hasPhotos) {
                        navFlow.value = Nav.Failed(result.failure?.let(Errors::message) ?: Errors.EMPTY_FOLDER)
                        return@launch
                    }
                }
                navFlow.value = Nav.Showing
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                handleError(e)
            }
        }
    }

    fun nextPhoto() = slideshow.next()
    fun previousPhoto() = slideshow.previous()
    fun togglePause() = slideshow.togglePause()

    fun openSettings() {
        slideshow.stop() // pause the loop so it doesn't keep advancing while in settings
        navFlow.value = Nav.SettingsOpen
    }

    // Writing to [settings] updates settings.state → the combined UiState follows automatically.
    fun setSlideSeconds(seconds: Int) { settings.slideSeconds = seconds }
    fun setShuffle(shuffle: Boolean) {
        settings.shuffle = shuffle
        slideshow.setShuffle(shuffle)
    }
    fun setCaptionEnabled(enabled: Boolean) { settings.captionEnabled = enabled }
    fun setSurfaceRenderer(enabled: Boolean) { settings.surfaceRenderer = enabled }

    fun closeSettings() = startShow()

    /** Same operations as the remote control. Never offer login, folder selection or disconnect. */
    internal fun control(command: Command, showHint: Boolean): Reply {
        val screen = when (state.value) {
            is UiState.Show -> if (showHint) Screen.SETUP else Screen.SHOW
            UiState.Loading -> Screen.LOADING
            is UiState.Settings -> Screen.SETTINGS
            is UiState.Error -> Screen.ERROR
            else -> Screen.SETUP
        }
        val applied = command.applyTo(slideshow, screen) { change ->
            change.interval?.let(::setSlideSeconds)
            change.shuffle?.let(::setShuffle)
            change.captions?.let(::setCaptionEnabled)
        }
        if (!applied) return Reply(error = "show_not_ready")
        val syncState = sync.state.value
        return Reply(status = TvStatus(
            version = BuildConfig.VERSION_NAME,
            screen = screen,
            paused = slideshow.state.value.paused.takeIf { screen == Screen.SHOW },
            syncing = syncState.syncing,
            indexed = syncState.indexed,
            settings = TvSettings(settings.slideSeconds, settings.shuffle, settings.captionEnabled),
        ))
    }

    /** Central error handling: an expired connection also tears down the session so 'Retry' re-logs in. */
    private fun handleError(e: Throwable) {
        if (e is OneDriveAuth.ReauthRequired) {
            // Routine (refresh token expired) → INFO, not a warning; useful to see how often it happens.
            Telemetry.captureHandled(e, "auth.reauth", SentryLevel.INFO)
            session.invalidate() // forces NeedsConnect on 'Retry'
            Telemetry.clearUser()
            connectJob?.cancel()
            firstPhotosJob?.cancel()
            identityJob?.cancel()
            picker.cancel()
            slideshow.reset()
            sync.reset()
        } else {
            Telemetry.captureHandled(e, "load")
        }
        navFlow.value = Nav.Failed(Errors.message(e))
    }

    fun retry() {
        Telemetry.breadcrumb("user tapped retry", "user")
        connectJob?.cancel()
        firstPhotosJob?.cancel()
        sync.reset()
        when {
            store.isConnected && store.hasFolder -> startShow()
            store.isConnected -> openRootFolder()
            else -> navFlow.value = Nav.Connect
        }
    }

    /** Disconnect: wipes token + folder and returns to the connect screen (only from Settings). */
    fun disconnect() {
        Telemetry.breadcrumb("user disconnected OneDrive", "user")
        connectJob?.cancel()
        firstPhotosJob?.cancel()
        identityJob?.cancel()
        picker.cancel()
        slideshow.reset()
        sync.reset()
        session.clear()
        Telemetry.clearUser()
        navFlow.value = Nav.Connect
        viewModelScope.launch {
            try {
                db.clearAll()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Telemetry.captureHandled(e, "index.clear")
            }
        }
    }
}
