package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.Crumb
import fyi.kuijper.throwback.FolderSuggestion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlin.coroutines.cancellation.CancellationException

/** Keeps navigation local to each host. The provider owns listing and optional recommendations. */
class FolderPicker(
    private val browser: FolderBrowser,
    private val scope: CoroutineScope,
    private val onError: (Throwable) -> Unit,
) {
    data class State(
        val path: List<Crumb> = emptyList(),
        val folders: List<Folder> = emptyList(),
        val suggestions: List<FolderSuggestion> = emptyList(),
        val loading: Boolean = false,
        /** A folder was chosen and we're waiting for its first photos; freezes the picker meanwhile. */
        val selected: Crumb? = null,
    ) {
        val preparing get() = selected != null
        val displayPath get() = if (selected == null || selected == path.lastOrNull()) path else path + selected
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private var loadJob: Job? = null
    private var interrupted = false

    fun cancel() { loadJob?.cancel() }

    fun reset() {
        cancel()
        _state.value = State()
    }

    /** Choosing a folder can interrupt its listing. Without a new one the folder looks empty. */
    fun cancelPreparing() {
        if (interrupted) load(state.value.path) else _state.value = state.value.copy(selected = null)
    }

    /** Keep the picker visible while the first photos arrive. */
    fun markPreparing(selected: Crumb) {
        cancel()
        interrupted = state.value.loading
        _state.value = _state.value.copy(selected = selected, loading = false)
    }

    /** Start at the OneDrive root (id null is not selectable, only browsable). */
    fun openRoot() = load(listOf(Crumb(null, browser.name)))

    fun open(crumb: Crumb) = load(_state.value.path + crumb)

    /** One level up; no-op at the root. */
    fun back() {
        val path = _state.value.path
        if (path.size > 1) load(path.dropLast(1))
    }

    /** The folder the user is currently in, if selectable (not the root); else null. */
    fun chooseCurrent(): Crumb? = _state.value.path.lastOrNull()?.takeIf { it.id != null }

    private fun load(path: List<Crumb>) {
        _state.value = State(path = path, loading = true) // synchronous: 'loading' at once, no flicker
        loadJob?.cancel()
        loadJob = scope.launch {
            try {
                _state.value = coroutineScope {
                    val suggestions = async { if (path.size == 1) browser.suggestions() else emptyList() }
                    State(path, browser.listFolders(path.last().id), suggestions.await())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                onError(e)
            }
        }
    }
}
