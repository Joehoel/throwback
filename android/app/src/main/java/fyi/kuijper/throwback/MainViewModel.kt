package fyi.kuijper.throwback

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import fyi.kuijper.throwback.engine.FolderPicker
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.engine.SyncEngine
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.onedrive.Session
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.Reply
import fyi.kuijper.throwback.remote.Screen
import fyi.kuijper.throwback.remote.TvSettings
import fyi.kuijper.throwback.remote.TvStatus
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
class MainViewModel(app: Application, private val container: AppContainer) : AndroidViewModel(app) {
    constructor(app: Application) : this(app, (app as ThrowbackApp).container)

    private val store = container.store
    private val session = container.session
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
    private var previousFolder: String? = null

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
        is Nav.Showing -> if (syncS.rootMissing || (!syncS.syncing && !slide.hasPhotos)) {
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
            session.status.collect { status ->
                when (status) {
                    Session.Status.Connected -> if (store.hasFolder) startShow() else openRootFolder()
                    Session.Status.Expired, Session.Status.Disconnected -> {
                        firstPhotosJob?.cancel()
                        picker.reset()
                        previousFolder = null
                        navFlow.value = if (status == Session.Status.Expired) Nav.Failed(Errors.EXPIRED) else Nav.Connect
                    }
                }
            }
        }
    }

    fun connect() {
        connectJob?.cancel()
        connectJob = viewModelScope.launch {
            try {
                val dc = session.startDeviceCode()
                navFlow.value = Nav.ShowingCode(dc)
                session.completeLogin(dc)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                navFlow.value = Nav.Failed(Errors.message(e))
            }
        }
    }

    private fun openRootFolder() {
        firstPhotosJob?.cancel()
        slideshow.stop()
        navFlow.value = Nav.PickingFolder
        picker.openRoot()
    }

    fun changeFolder() = openRootFolder()

    fun cancelFolderPick() {
        if (picker.state.value.preparing) {
            firstPhotosJob?.cancel()
            sync.reset()
            slideshow.reset()
            store.selectFolder(previousFolder)
            previousFolder = null
            picker.cancelPreparing()
        } else if (store.hasFolder) {
            picker.reset()
            startShow()
        }
    }

    fun openFolder(crumb: Crumb) = picker.open(crumb)

    fun back() = picker.back()

    fun selectSuggestion(suggestion: FolderSuggestion) = onFolderChosen(Crumb(suggestion.id, suggestion.name))

    fun selectCurrentFolder() {
        picker.chooseCurrent()?.let(::onFolderChosen)
    }

    private fun onFolderChosen(crumb: Crumb) {
        val id = crumb.id ?: return
        if (!store.isConnected || picker.state.value.preparing) return
        previousFolder = store.folderId
        picker.markPreparing()
        sync.reset()
        slideshow.reset()
        store.selectFolder(id)
        startShow()
    }

    /** Single boot handshake for both hosts. Empty, failed and expired are terminal UI outcomes. */
    private fun startShow() {
        val root = store.root ?: return
        firstPhotosJob?.cancel()
        if (!picker.state.value.preparing) navFlow.value = Nav.Booting
        firstPhotosJob = viewModelScope.launch {
            try {
                slideshow.open(root, settings.shuffle)
                if (root != store.root) return@launch
                sync.ensure(root)
                if (!slideshow.hasPhotos) {
                    val result = combine(sync.state, slideshow.state) { index, show ->
                        index.takeIf { show.hasPhotos || !it.syncing }
                    }.first { it != null }
                    if (root != store.root) return@launch
                    if (!slideshow.hasPhotos) {
                        picker.reset()
                        navFlow.value = Nav.Failed(result?.failure?.let(Errors::message) ?: Errors.EMPTY_FOLDER)
                        return@launch
                    }
                }
                picker.reset()
                previousFolder = null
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

    private fun handleError(e: Throwable) {
        if (e is OneDriveAuth.ReauthRequired) container.expire()
        else navFlow.value = Nav.Failed(Errors.message(e))
    }

    fun retry() {
        connectJob?.cancel()
        firstPhotosJob?.cancel()
        sync.reset()
        slideshow.reset()
        when {
            store.root != null -> startShow()
            store.isConnected -> openRootFolder()
            else -> navFlow.value = Nav.Connect
        }
    }

    fun disconnect() {
        connectJob?.cancel()
        firstPhotosJob?.cancel()
        session.clear()
        viewModelScope.launch { container.clearIndex() }
    }
}
