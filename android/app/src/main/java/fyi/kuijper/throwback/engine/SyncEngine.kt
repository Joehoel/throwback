package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphSync
import fyi.kuijper.throwback.onedrive.LibraryRoot
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** One process-wide writer. The checkpoint itself is the completion marker for a root. */
class SyncEngine(
    private val db: PhotoDao,
    private val sync: GraphSync,
    private val index: IndexUpdater,
    private val scope: CoroutineScope,
    private val onReauth: () -> Unit = {},
    private val recheckFrame: () -> Unit = {},
    private val onMissingRoot: () -> Unit = {},
) {
    data class State(
        val syncing: Boolean = false,
        val indexed: Int = 0,
        val processed: Int = 0,
        val total: Int = 0,
        val located: Int = 0,
        val geocoded: Int = 0,
        val failure: Exception? = null,
        val rootMissing: Boolean = false,
    )

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    private var job: Job? = null
    private var activeRoot: LibraryRoot? = null

    fun ensure(root: LibraryRoot) {
        if (job?.isActive == true && root == activeRoot) return
        val oldJob = job
        oldJob?.cancel()
        activeRoot = root
        _state.value = State(syncing = true)
        job = scope.launch {
            oldJob?.join()
            var retryDelay = RETRY_INTERVAL_MS
            while (isActive) {
                val ok = runOnce(root)
                if (state.value.rootMissing || state.value.failure is OneDriveAuth.ReauthRequired) return@launch
                delay(if (ok) REFRESH_INTERVAL_MS else retryDelay)
                retryDelay = if (ok) RETRY_INTERVAL_MS else minOf(retryDelay * 2, REFRESH_INTERVAL_MS)
            }
        }
    }

    /** Also used by synthetic tests to advance the scheduler without wall-clock sleeps. */
    internal suspend fun runOnce(root: LibraryRoot): Boolean {
        val id = root.folderId
        _state.value = _state.value.copy(syncing = true, processed = 0, failure = null)
        return try {
            publishCounts(id, syncing = true)
            val existing = state.value.indexed
            val link = db.deltaLinkFor(id)?.takeIf { it.isNotBlank() }
            if (link == null || existing == 0 || !applyDelta(root, link)) {
                // Invalidate before any partial writes. A restart must repeat an interrupted crawl.
                db.setDeltaLink(id, null)
                if (existing > 0) recheckFrame()
                if (!rebuild(root)) {
                    // A concurrent folder move can omit all descendants from delta. Retry immediately
                    // once, then let the scheduler back off if the tree is still changing.
                    recheckFrame()
                    check(rebuild(root))
                }
            }
            index.geocodePending(id)
            publishCounts(id, syncing = false)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: OneDriveAuth.ReauthRequired) {
            currentCoroutineContext().ensureActive()
            _state.value = State(failure = e)
            onReauth()
            false
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            if (e is GraphFailure && (e.code == 404 || e.code == 403)) {
                // A missing child was already handled by the crawler. Stop playback when the tree is unavailable.
                onMissingRoot()
                _state.value = State(failure = e, rootMissing = true)
            } else {
                _state.value = _state.value.copy(syncing = false, failure = e)
            }
            false
        }
    }

    private suspend fun publishCounts(folderId: String, syncing: Boolean) {
        val counts = db.stats(folderId)
        _state.value = State(
            syncing = syncing, indexed = counts.indexed, total = counts.indexed,
            located = counts.located, geocoded = counts.geocoded,
        )
    }

    private suspend fun rebuild(root: LibraryRoot): Boolean {
        val folderId = root.folderId
        // Seed before listing. A provider without scoped delta can still show the chosen tree.
        // On a temporary failure show the available rows, then retry with an empty checkpoint.
        var seedFailure: Exception? = null
        val seed = try {
            sync.initDeltaToken(folderId)
        } catch (e: Exception) {
            if (e is CancellationException || e is OneDriveAuth.ReauthRequired) throw e
            seedFailure = e
            null
        }
        val stale = db.ids(folderId).toMutableSet()
        val previousSize = stale.size
        coroutineScope {
            val geocoding = launch {
                while (isActive) {
                    delay(GEOCODE_POLL_MS)
                    index.geocodePending(folderId)
                    val counts = db.stats(folderId)
                    _state.value = state.value.copy(located = counts.located, geocoded = counts.geocoded)
                }
            }
            try {
                var processed = 0
                sync.crawl(root) { rows ->
                    index.store(folderId, rows)
                    for (row in rows) stale.remove(row.id)
                    processed += rows.size
                    _state.value = state.value.copy(
                        processed = processed, indexed = processed + stale.size,
                        total = if (previousSize == 0) 0 else maxOf(previousSize, processed),
                    )
                }
            } finally {
                geocoding.cancelAndJoin()
            }
        }
        // Never prune or advance a cursor after a partial listing.
        index.store(folderId, emptyList(), stale.toList())
        seedFailure?.let { throw it }
        return seed == null || applyDelta(root, seed)
    }

    /** A folder event or an unrecognised tombstone can affect descendants omitted from the feed. */
    private suspend fun applyDelta(root: LibraryRoot, link: String): Boolean {
        val changes = try {
            sync.refresh(root, link)
        } catch (e: GraphFailure) {
            if (e.code == 410 || e.code == 404) return false
            throw e
        }
        val folder = root.folderId
        if (changes.foldersChanged || changes.untypedDeletions.any { db.get(folder, it) == null }) return false
        index.store(folder, changes.upserts, changes.deletedIds)
        db.setDeltaLink(folder, changes.newDeltaLink)
        return true
    }

    fun reset() {
        job?.cancel()
        activeRoot = null
        _state.value = State()
    }

    suspend fun awaitStopped() = job?.join()

    private companion object {
        const val REFRESH_INTERVAL_MS = 10 * 60 * 1000L
        const val GEOCODE_POLL_MS = 2_000L
        const val RETRY_INTERVAL_MS = 60_000L
    }
}
