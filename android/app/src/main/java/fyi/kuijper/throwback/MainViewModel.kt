package fyi.kuijper.throwback

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.Account
import fyi.kuijper.throwback.engine.ConnectionUi
import fyi.kuijper.throwback.engine.Folder
import fyi.kuijper.throwback.engine.FolderPicker
import fyi.kuijper.throwback.engine.FolderSelection
import fyi.kuijper.throwback.engine.IndexPhase
import fyi.kuijper.throwback.engine.PhotoSource
import fyi.kuijper.throwback.engine.SignInCode
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.engine.SourceStatus
import fyi.kuijper.throwback.library.Mark
import fyi.kuijper.throwback.library.Reason
import fyi.kuijper.throwback.music.MusicAction
import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.Reply
import fyi.kuijper.throwback.remote.Screen
import fyi.kuijper.throwback.remote.TvSettings
import fyi.kuijper.throwback.remote.TvStatus
import fyi.kuijper.throwback.ui.screens.indexStatusText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/**
 * Owns the navigation flow ([Nav]) and derives [UiState] from it and the engines in [AppContainer],
 * which hold the playlist, sync progress and settings.
 */
class MainViewModel(app: Application, container: AppContainer) : AndroidViewModel(app) {
    constructor(app: Application) : this(app, (app as ThrowbackApp).container)

    private val music = container.music

    private val db = container.db
    private val marks = container.marks
    private val provider = container.provider
    val providerName get() = provider.browser.name
    private val source get() = provider.sources.value.singleOrNull()
    private val settings = container.settings
    private val slideshow: SlideshowEngine = container.slideshow
    private var choice: CompletableDeferred<FolderSelection?>? = null

    private val prompts = object : ConnectionUi {
        override fun showCode(code: SignInCode) { navFlow.value = Nav.ShowingCode(code) }

        override suspend fun chooseFolder(): FolderSelection? {
            val result = CompletableDeferred<FolderSelection?>()
            choice = result
            navFlow.value = Nav.PickingFolder(source?.selectionId, fromSettings = navFlow.value is Nav.SettingsOpen)
            picker.openRoot()
            return try { result.await() } finally { if (choice === result) choice = null }
        }
    }

    private val picker = FolderPicker(provider.browser, viewModelScope, ::handleError)

    // Read synchronously, so a connected TV never flashes the connect screen.
    private val navFlow = MutableStateFlow<Nav>(
        if (provider.account.value == Account.Connected) Nav.Booting else Nav.Connect
    )

    private var connectJob: Job? = null
    private var folderPathJob: Job? = null

    // The single in-flight "wait for the first photos, then start the show" waiter (the boot handshake).
    // A new folder choice / retry cancels it, so at most one runs and the show starts exactly once.
    private var firstPhotosJob: Job? = null

    @OptIn(ExperimentalCoroutinesApi::class)
    private val status = navFlow.map { it is Nav.SettingsOpen }.distinctUntilChanged().flatMapLatest { open ->
        provider.sources.flatMapLatest { sources ->
            val current = sources.singleOrNull()?.status
            when {
                // Multiple grants require an explicit choice, even while showing index progress.
                sources.size > 1 -> flowOf(null)
                current == null -> flowOf(SourceStatus())
                open -> current.forDisplay()
                else -> current.distinctUntilChanged { previous, next -> previous.syncing && next.syncing }
            }
        }
    }

    val state: StateFlow<UiState> =
        combine(navFlow, slideshow.state, status, settings.state, picker.state) { nav, slide, syncS, set, pick ->
            if (syncS == null && nav !is Nav.PickingFolder) {
                UiState.Error("Kies één fotomap voor de fotoshow.", canChangeFolder = true)
            } else render(nav, slide, syncS ?: SourceStatus(), set, pick)
        }.combine(music.track.combine(music.spotify, ::Pair)) { ui, (track, spotify) ->
            if (ui is UiState.Show) ui.copy(music = track, spotify = spotify) else ui
        }.stateIn(
            scope = viewModelScope,
            started = SharingStarted.Eagerly,
            initialValue = render(
                navFlow.value, slideshow.state.value, source?.status?.value ?: SourceStatus(), settings.state.value, picker.state.value,
            ),
        )

    private fun render(
        nav: Nav,
        slide: SlideshowEngine.State,
        syncS: SourceStatus,
        set: SettingsSnapshot,
        pick: FolderPicker.State,
    ): UiState = when (nav) {
        is Nav.Booting -> UiState.Loading
        is Nav.Connect -> UiState.NeedsConnect
        is Nav.ShowingCode -> UiState.ShowCode(nav.code)
        is Nav.PickingFolder -> UiState.PickFolder(
            pick.displayPath, pick.folders, pick.suggestions, pick.loading,
            canCancel = nav.previousFolder != null, preparing = pick.preparing,
        )
        is Nav.Showing -> if (syncS.rootMissing || (!syncS.syncing && !slide.hasPhotos && !slide.pendingDates)) {
            UiState.Error(syncS.failure?.let(Errors::message) ?: Errors.EMPTY_FOLDER, canChangeFolder = true)
        } else UiState.Show(
            frame = slide.frame,
            clock = slide.clock,
            captionEnabled = set.captionEnabled,
            hint = slide.failure?.let(Errors::slideHint),
        )
        is Nav.SettingsOpen -> UiState.Settings(set, indexStatusText(syncS, slide.unreadable), nav.folderPath)
        is Nav.Failed -> UiState.Error(nav.message, source != null)
    }

    init {
        viewModelScope.launch {
            provider.account.collect { account ->
                when (account) {
                    Account.Connected -> when {
                        source != null -> startShow()
                        provider.sources.value.isEmpty() && connectJob?.isActive != true -> connect()
                    }
                    Account.Expired, Account.Disconnected -> {
                        cancelPending()
                        picker.reset()
                        navFlow.value = if (account == Account.Expired) Nav.Failed(Errors.EXPIRED) else Nav.Connect
                    }
                }
            }
        }
    }

    private fun cancelPending() {
        folderPathJob?.cancel()
        connectJob?.cancel()
        firstPhotosJob?.cancel()
    }

    fun connect() {
        cancelPending()
        // An immediately rejected folder request can expire the session before launch returns.
        // Publish the job first so the account observer can cancel the correct pending choice.
        val job = viewModelScope.launch(start = CoroutineStart.LAZY) {
            try {
                if (provider.connect(prompts) != null) startShow()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                handleError(e)
            }
        }
        connectJob = job
        job.start()
    }

    fun changeFolder() {
        slideshow.stop()
        connect()
    }

    fun cancelFolderPick() {
        val nav = navFlow.value as? Nav.PickingFolder ?: return
        if (picker.state.value.preparing) {
            firstPhotosJob?.cancel()
            slideshow.reset()
            val restored = provider.select(nav.previousFolder)
            if (nav.fromSettings && restored != null) {
                // A cancelled switch reset the shared sync state. Settings needs the original counts
                // again, even if playback stays stopped until the user presses Back.
                viewModelScope.launch { restored.refresh() }
            }
            picker.cancelPreparing()
        } else if (nav.previousFolder != null) {
            choice?.complete(null)
            picker.reset()
            if (nav.fromSettings) openSettings() else startShow()
        }
    }

    fun startSpotify() = music.startSpotify()
    fun controlMusic(action: MusicAction) = music.perform(action)
    fun openFolder(crumb: Crumb) = picker.open(crumb)
    fun back() = picker.back()
    fun reloadFolders() = picker.openRoot()
    fun selectSuggestion(suggestion: Folder) = onFolderChosen(Crumb(suggestion.id, suggestion.name))
    fun selectCurrentFolder() { picker.chooseCurrent()?.let(::onFolderChosen) }

    private fun onFolderChosen(crumb: Crumb) {
        val id = crumb.id ?: return
        if (provider.account.value != Account.Connected || picker.state.value.preparing) return
        picker.markPreparing(crumb)
        val folder = FolderSelection(id, picker.state.value.displayPath.joinToString("/") { it.name })
        if (choice?.complete(folder) != true) {
            // Back during indexing restores the picker with its previous path and focus.
            provider.select(id, folder.path)
            startShow()
        }
    }

    private fun startShow() {
        val current = source ?: return
        firstPhotosJob?.cancel()
        if (!picker.state.value.preparing) navFlow.value = Nav.Booting
        firstPhotosJob = viewModelScope.launch {
            try {
                slideshow.play(current.photos)
                if (source !== current) return@launch
                if (!slideshow.hasPhotos) {
                    val result = combine(current.status, slideshow.state) { index, show ->
                        index.takeIf { show.hasPhotos || (!it.syncing && !show.pendingDates) }
                    }.first { it != null }
                    if (source !== current) return@launch
                    if (!slideshow.hasPhotos) {
                        picker.reset()
                        navFlow.value = Nav.Failed(result?.failure?.let(Errors::message) ?: Errors.EMPTY_FOLDER)
                        // The index keeps retrying in the background, and the screensaver has no retry button.
                        slideshow.state.first { it.hasPhotos }
                        if (source !== current) return@launch
                    }
                }
                picker.reset()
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
    fun setPaused(paused: Boolean) = slideshow.setPaused(paused)

    suspend fun mark(photo: PhotoRow, reason: Reason): Mark? = withSelection { selected ->
        marks.add(selected, photo, reason)
    }

    suspend fun undo(mark: Mark): Boolean = withSelection { selected -> marks.undo(selected, mark) } == true

    fun openSettings() {
        slideshow.stop() // pause the loop so it doesn't keep advancing while in settings
        val current = source ?: return
        val opened = Nav.SettingsOpen(current.folderPath)
        navFlow.value = opened
        folderPathJob?.cancel()
        folderPathJob = viewModelScope.launch {
            try {
                current.refreshFolderPath()
                if (source === current && navFlow.value == opened) {
                    navFlow.value = Nav.SettingsOpen(current.folderPath)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // A failed name lookup must not block settings or replace the cached breadcrumb.
            }
        }
    }

    fun setSlideSeconds(seconds: Int) { settings.slideSeconds = seconds }
    fun setShuffle(shuffle: Boolean) {
        settings.shuffle = shuffle
        slideshow.setShuffle(shuffle)
    }
    fun setCaptionEnabled(enabled: Boolean) { settings.captionEnabled = enabled }

    fun closeSettings() {
        folderPathJob?.cancel()
        startShow()
    }

    /** Re-check the active selection after IO. A stale caller may never receive private data. */
    private suspend fun <T> withSelection(block: suspend (PhotoSource) -> T): T? {
        val selected = source ?: return null
        fun available() = provider.account.value == Account.Connected &&
            source === selected && !selected.status.value.rootMissing
        if (!available()) return null
        return try {
            block(selected).takeIf { available() }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }

    /** Never offer login, folder selection or disconnect over the local connection. */
    internal suspend fun control(command: Command, showHint: Boolean): Reply {
        command.index?.let { request ->
            return withSelection { selected ->
                val visible = slideshow.state.value.frame?.photo?.takeIf { it.rootId == selected.scopeId }
                Reply(index = db.indexPage(selected.scopeId, request, visible?.id, selected.status.value.syncing))
            } ?: Reply(error = "index_unavailable")
        }
        if (command.action == Action.PENDING_MARKS || command.action == Action.ACKNOWLEDGE_MARKS) {
            return withSelection { selected ->
                val ids = command.markIds
                if (ids == null) Reply(marks = marks.pending(selected))
                else {
                    marks.acknowledge(selected, ids)
                    Reply(marks = emptyList())
                }
            } ?: Reply(error = "marks_unavailable")
        }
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
        val syncState = source?.status?.value ?: SourceStatus()
        return Reply(status = TvStatus(
            version = BuildConfig.VERSION_NAME,
            screen = screen,
            paused = slideshow.state.value.paused.takeIf { screen == Screen.SHOW },
            syncing = syncState.syncing,
            indexed = syncState.indexed,
            unreadable = slideshow.state.value.unreadable,
            settings = TvSettings(settings.slideSeconds, settings.shuffle, settings.captionEnabled),
        ))
    }

    private fun handleError(e: Throwable) {
        navFlow.value = Nav.Failed(Errors.message(e))
    }

    fun retry() {
        cancelPending()
        slideshow.reset()
        if (source != null) startShow() else connect()
    }

    fun disconnect() {
        cancelPending()
        viewModelScope.launch { provider.disconnect() }
    }
}

// Coalesce only UI updates. Playback, the first-photo waiter and TV commands read the source directly.
internal fun Flow<SourceStatus>.forDisplay(clock: TimeSource = TimeSource.Monotonic): Flow<SourceStatus> =
    channelFlow {
        var previousPhase: IndexPhase? = null
        var sentAt = clock.markNow()
        collectLatest { next ->
            if (next.syncing && previousPhase?.javaClass == next.phase.javaClass) {
                delay(1.seconds - sentAt.elapsedNow())
            }
            send(next)
            previousPhase = next.phase
            sentAt = clock.markNow()
        }
    }
