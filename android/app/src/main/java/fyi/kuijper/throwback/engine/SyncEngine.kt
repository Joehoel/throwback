package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.Telemetry
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphSync
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** One process-wide indexer. Control and publication run on the same dispatcher as playback. */
class SyncEngine(
    private val db: PhotoDao,
    private val sync: GraphSync,
    private val index: IndexUpdater,
    private val scope: CoroutineScope,
) {
    data class State(
        val syncing: Boolean = false,
        val indexed: Int = 0,
        val processed: Int = 0,
        val total: Int = 0,
        val located: Int = 0,
        val geocoded: Int = 0,
        val failure: Exception? = null,
    )

    private val _state = MutableStateFlow(State())
    val state = _state.asStateFlow()
    private var job: Job? = null

    fun ensure(folderId: String) {
        if (job?.isActive == true) return
        _state.value = State(syncing = true)
        job = scope.launch {
            while (isActive) {
                _state.value = state.value.copy(syncing = true, processed = 0, failure = null)
                try {
                    refresh(folderId)
                    publishCounts(folderId, syncing = false)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (e !is OneDriveAuth.ReauthRequired) Telemetry.captureHandled(e, "index.refresh")
                    _state.value = state.value.copy(syncing = false, failure = e)
                    if (e is OneDriveAuth.ReauthRequired) return@launch
                }
                delay(REFRESH_INTERVAL_MS)
            }
        }
    }

    private suspend fun publishCounts(folderId: String, syncing: Boolean) {
        val counts = db.stats(folderId)
        _state.value = State(
            syncing = syncing, indexed = counts.indexed, total = counts.indexed,
            located = counts.located, geocoded = counts.geocoded,
        )
    }

    private suspend fun refresh(folderId: String) {
        publishCounts(folderId, syncing = true)
        val link = db.deltaLinkFor(folderId)
        val reconcileKey = "reconcile:$folderId"
        val current = !link.isNullOrBlank() && db.getMeta(reconcileKey) == RECONCILE_TAG
        if (current) {
            try {
                Telemetry.trace("Delta refresh", "index.delta") {
                    val changes = sync.refresh(link)
                    index.store(folderId, changes.upserts, changes.deletedIds)
                    db.setDeltaLink(folderId, changes.newDeltaLink)
                }
            } catch (e: GraphFailure) {
                if (e.code != 410) throw e
                // Expired delta cursor. Keep displaying the old index until reconciliation succeeds.
                db.setDeltaLink(folderId, null)
                crawl(folderId, reconcileKey)
            }
        } else {
            crawl(folderId, reconcileKey)
        }
        Telemetry.trace("Reverse-geocode", "index.geocode") { index.geocodePending(folderId) }
    }

    private suspend fun crawl(folderId: String, reconcileKey: String) = Telemetry.trace("Index folder", "index.crawl") {
        // Changes made during a long scan must still be visible on the next delta.
        val seed = sync.initDeltaToken(folderId)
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
                sync.crawl(folderId) { rows ->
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
        db.setDeltaLink(folderId, seed)
        db.setMeta(reconcileKey, RECONCILE_TAG)
    }

    fun reset() {
        job?.cancel()
        job = null
        _state.value = State()
    }

    private companion object {
        const val REFRESH_INTERVAL_MS = 10 * 60 * 1000L
        const val GEOCODE_POLL_MS = 2_000L
        const val RECONCILE_TAG = "v8-per-root"
    }
}
