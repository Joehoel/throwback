package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.catalog.PlaceResolver
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.key
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Commit changes before publishing them to the playlist for the same root. */
class IndexUpdater(
    private val db: PhotoDao,
    private val places: PlaceResolver,
    private val onChange: (String, List<PhotoKey>, List<String>) -> Unit,
) {
    suspend fun store(
        folderId: String, rows: List<PhotoRow>, removed: List<String> = emptyList(), checkpoint: String? = null,
    ): Int {
        if (rows.isEmpty() && removed.isEmpty() && checkpoint == null) return 0
        val (changed, inserted) = db.commit(folderId, rows, removed, checkpoint)
        if (changed.isNotEmpty() || removed.isNotEmpty()) onChange(folderId, changed.map { it.key() }, removed)
        return inserted
    }

    fun clearLocations() = places.clear()

    suspend fun geocodePending(
        folderId: String, onProgress: suspend (done: Int, total: Int) -> Unit = { _, _ -> },
    ): Int {
        val pending = db.photosNeedingPlace(folderId)
        if (pending.isEmpty()) return 0
        val labels = withContext(Dispatchers.Default) { places.resolve(pending, onProgress) }
        if (labels.isNotEmpty()) db.updatePlaces(folderId, labels)
        return labels.size
    }
}
