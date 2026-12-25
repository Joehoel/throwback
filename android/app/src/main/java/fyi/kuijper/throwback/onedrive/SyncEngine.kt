package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.db.IndexStats
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.engine.IndexPhase
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.Progress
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
import kotlinx.coroutines.withContext
import java.net.URLDecoder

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
        _state.value = SourceStatus(phase = IndexPhase.CheckingChanges)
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
        _state.value = _state.value.copy(phase = IndexPhase.CheckingChanges)
        return try {
            val counts = db.stats(id)
            _state.value = counts.status(IndexPhase.CheckingChanges, db.lastCheckedAt(id))
            val link = db.deltaLinkFor(id)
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
            val current = if (result == Update.Unchanged) counts else db.stats(id)
            val after = if (current.geocoded < current.located) {
                // Location lookups run off main. Only the final pass publishes its own phase.
                val writer = currentCoroutineContext().minusKey(Job)
                val added = index.geocodePending(id) { done, total ->
                    withContext(writer) {
                        _state.value = current.status(IndexPhase.ResolvingPlaces(Progress(done, total)), state.value.lastCheckedAt)
                    }
                }
                current.copy(geocoded = current.geocoded + added)
            } else current
            _state.value = after.status(IndexPhase.Finishing, state.value.lastCheckedAt)
            val checkedAt = System.currentTimeMillis()
            db.recordCheck(id, checkedAt)
            _state.value = state.value.copy(phase = IndexPhase.Idle, lastCheckedAt = checkedAt)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: OneDriveAuth.ReauthRequired) {
            currentCoroutineContext().ensureActive()
            _state.value = SourceStatus(IndexPhase.Failed(e))
            onReauth()
            false
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            if (e is GraphFailure && (e.code == 404 || e.code == 403)) {
                // A missing child was already handled by the crawler. Stop playback when the tree is unavailable.
                onMissingRoot()
                _state.value = SourceStatus(IndexPhase.Failed(e, rootMissing = true), lastCheckedAt = state.value.lastCheckedAt)
            } else {
                _state.value = _state.value.copy(phase = IndexPhase.Failed(e))
            }
            false
        }
    }

    private fun IndexStats.status(phase: IndexPhase, lastCheckedAt: Long?) = SourceStatus(
        phase = phase, indexed = indexed, located = located, geocoded = geocoded, lastCheckedAt = lastCheckedAt,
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
        // A partial first scan can leave rows behind without a successful check.
        val known = if (state.value.lastCheckedAt != null) stale.size else 0
        var indexed = stale.size
        var folder = ""
        fun publishScan() {
            val phase = if (known > 0 && stale.isNotEmpty()) {
                IndexPhase.Rescanning(folder, Progress(known - stale.size, known))
            } else {
                IndexPhase.Scanning(folder, indexed - stale.size)
            }
            _state.value = state.value.copy(phase = phase, indexed = indexed)
        }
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
                sync.crawl(root, onFolder = {
                    folder = it
                    publishScan()
                }) { rows ->
                    indexed += index.store(folderId, rows)
                    for (row in rows) stale.remove(row.id)
                    publishScan()
                }
            } finally {
                geocoding.cancelAndJoin()
            }
        }
        // Never prune or advance a cursor after a partial listing.
        seedFailure?.let { throw it }
        if (seed != null) return applyDelta(root, seed, stale) != Update.Rescan
        index.store(folderId, emptyList(), stale.toList())
        return true
    }

    private enum class Update { Applied, Unchanged, Rescan }

    /** A folder event or an unrecognised tombstone can affect descendants omitted from the feed. */
    private suspend fun applyDelta(root: LibraryRoot, link: String, stale: Set<String> = emptySet()): Update {
        _state.value = state.value.copy(phase = IndexPhase.CheckingChanges)
        val changes = try {
            sync.refresh(root, link) { done, total ->
                _state.value = state.value.copy(phase = IndexPhase.ProcessingChanges(Progress(done, total)))
            }
        } catch (e: GraphFailure) {
            if (e.code == 410 || e.code == 404) return Update.Rescan
            throw e
        }
        val folder = root.scopeId
        if (changes.foldersChanged || changes.rootPath?.let { renamed(folder, it, stale) } == true) return Update.Rescan
        for (ids in changes.untypedDeletions.chunked(900)) {
            if (db.existing(folder, ids).size != ids.size) return Update.Rescan
        }
        // A file missed by a concurrent listing can reappear in the subsequent delta.
        val removed = (stale - changes.upserts.map { it.id }.toSet() + changes.deletedIds).toList()
        index.store(folder, changes.upserts, removed, changes.newDeltaLink)
        return if (changes.upserts.isEmpty() && removed.isEmpty()) Update.Unchanged else Update.Applied
    }

    /** Event and folder year come from the path. Delta need not replay the photos below a renamed root. */
    private suspend fun renamed(folder: String, rootPath: String, stale: Set<String>): Boolean {
        val root = decodePath(rootPath)
        return db.playlist(folder).any { photo ->
            val path = decodePath(photo.path.substringAfter("root:", "")).trim('/')
            path.isNotEmpty() && photo.id !in stale && path != root && !path.startsWith("$root/")
        }
    }

    // Graph can escape a parent path, but never a name.
    private fun decodePath(path: String) = escapes.replace(path) { URLDecoder.decode(it.value, "UTF-8") }

    fun reset() {
        job?.cancel()
        activeRoot = null
        _state.value = SourceStatus()
    }

    suspend fun awaitStopped() = job?.join()

    private companion object {
        val escapes = Regex("(?:%[0-9A-Fa-f]{2})+")
        const val REFRESH_INTERVAL_MS = 10 * 60 * 1000L
        const val GEOCODE_POLL_MS = 2_000L
        const val RETRY_INTERVAL_MS = 60_000L
    }
}
