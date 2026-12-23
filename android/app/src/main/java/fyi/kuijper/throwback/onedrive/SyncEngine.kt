package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.IndexStats
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.SourceStatus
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
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** One process-wide writer. The checkpoint itself is the completion marker for a root. */
internal class SyncEngine(
    private val db: PhotoDao,
    private val sync: GraphSync,
    private val index: IndexUpdater,
    private val scope: CoroutineScope,
    private val onReauth: () -> Unit = {},
    private val recheckFrame: () -> Unit = {},
    private val onMissingRoot: () -> Unit = {},
) {
    private val _state = MutableStateFlow(SourceStatus())
    val state = _state.asStateFlow()
    private var job: Job? = null
    private var activeRoot: LibraryRoot? = null

    /** Join an in-flight pass. A manual retry during the periodic delay runs immediately. */
    suspend fun refresh(root: LibraryRoot) {
        if (activeRoot != root || !state.value.syncing) start(root)
        state.first { !it.syncing }
    }

    private fun start(root: LibraryRoot) {
        val oldJob = job
        oldJob?.cancel()
        activeRoot = root
        _state.value = SourceStatus(syncing = true)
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
        val id = root.scopeId
        _state.value = _state.value.copy(syncing = true, processed = 0, failure = null)
        return try {
            val counts = db.stats(id)
            _state.value = counts.status(syncing = true, lastCheckedAt = db.lastCheckedAt(id))
            val link = db.deltaLinkFor(id)?.takeIf { it.isNotBlank() }
            val result = if (link == null || counts.indexed == 0) Update.Rescan else applyDelta(root, link)
            if (result == Update.Rescan) {
                // Invalidate before any partial writes. A restart must repeat an interrupted crawl.
                db.setDeltaLink(id, null)
                if (counts.indexed > 0) recheckFrame()
                if (!rebuild(root)) {
                    // A concurrent folder move can omit all descendants from delta. Retry immediately
                    // once, then let the scheduler back off if the tree is still changing.
                    recheckFrame()
                    check(rebuild(root))
                }
            }
            val after = if (result == Update.Unchanged && counts.geocoded >= counts.located) counts else {
                index.geocodePending(id)
                db.stats(id)
            }
            val checkedAt = System.currentTimeMillis()
            db.recordCheck(id, checkedAt)
            _state.value = after.status(syncing = false, lastCheckedAt = checkedAt)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: OneDriveAuth.ReauthRequired) {
            currentCoroutineContext().ensureActive()
            _state.value = SourceStatus(failure = e)
            onReauth()
            false
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            if (e is GraphFailure && (e.code == 404 || e.code == 403)) {
                // A missing child was already handled by the crawler. Stop playback when the tree is unavailable.
                onMissingRoot()
                _state.value = SourceStatus(failure = e, rootMissing = true, lastCheckedAt = state.value.lastCheckedAt)
            } else {
                _state.value = _state.value.copy(syncing = false, failure = e, scanningFolder = null)
            }
            false
        }
    }

    private fun IndexStats.status(syncing: Boolean, lastCheckedAt: Long?) = SourceStatus(
        syncing = syncing, indexed = indexed, located = located, geocoded = geocoded, lastCheckedAt = lastCheckedAt,
    )

    private suspend fun rebuild(root: LibraryRoot): Boolean {
        val folderId = root.scopeId
        // Seed before listing. A provider without scoped delta can still show the chosen tree.
        // On a temporary failure show the available rows, then retry with an empty checkpoint.
        var seedFailure: Exception? = null
        val seed = try {
            sync.initDeltaToken(root.folderId)
        } catch (e: Exception) {
            if (e is CancellationException || e is OneDriveAuth.ReauthRequired) throw e
            seedFailure = e
            null
        }
        val stale = db.ids(folderId).toMutableSet()
        _state.value = state.value.copy(processed = 0)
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
                sync.crawl(root, onFolder = { folder ->
                    _state.value = state.value.copy(scanningFolder = folder)
                }) { rows ->
                    index.store(folderId, rows)
                    for (row in rows) stale.remove(row.id)
                    val processed = state.value.processed + rows.size
                    _state.value = state.value.copy(processed = processed, indexed = processed + stale.size)
                }
            } finally {
                geocoding.cancelAndJoin()
            }
        }
        _state.value = state.value.copy(scanningFolder = null)
        // Never prune or advance a cursor after a partial listing.
        seedFailure?.let { throw it }
        if (seed != null) return applyDelta(root, seed, stale) != Update.Rescan
        index.store(folderId, emptyList(), stale.toList())
        return true
    }

    private enum class Update { Applied, Unchanged, Rescan }

    /** A folder event or an unrecognised tombstone can affect descendants omitted from the feed. */
    private suspend fun applyDelta(root: LibraryRoot, link: String, stale: Set<String> = emptySet()): Update {
        val changes = try {
            sync.refresh(root, link)
        } catch (e: GraphFailure) {
            if (e.code == 410 || e.code == 404) return Update.Rescan
            throw e
        }
        val folder = root.scopeId
        if (changes.foldersChanged) return Update.Rescan
        for (ids in changes.untypedDeletions.chunked(900)) {
            if (db.existing(folder, ids).size != ids.size) return Update.Rescan
        }
        // A file missed by a concurrent listing can reappear in the subsequent delta.
        val removed = if (stale.isEmpty()) changes.deletedIds else {
            ((stale - changes.upserts.map { it.id }.toSet()) + changes.deletedIds).toList()
        }
        index.store(folder, changes.upserts, removed, changes.newDeltaLink)
        return if (changes.upserts.isEmpty() && removed.isEmpty()) Update.Unchanged else Update.Applied
    }

    fun reset() {
        job?.cancel()
        activeRoot = null
        _state.value = SourceStatus()
    }

    suspend fun awaitStopped() = job?.join()

    private companion object {
        const val REFRESH_INTERVAL_MS = 10 * 60 * 1000L
        const val GEOCODE_POLL_MS = 2_000L
        const val RETRY_INTERVAL_MS = 60_000L
    }
}
