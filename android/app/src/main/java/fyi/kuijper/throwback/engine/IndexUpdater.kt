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
    ) {
        if (rows.isEmpty() && removed.isEmpty() && checkpoint == null) return
        val changed = db.commit(folderId, rows, removed, checkpoint)
        if (changed.isNotEmpty() || removed.isNotEmpty()) onChange(folderId, changed.map { it.key() }, removed)
    }

    fun clearLocations() = places.clear()

    suspend fun geocodePending(folderId: String) {
        val pending = db.photosNeedingPlace(folderId)
        if (pending.isEmpty()) return
        val labels = withContext(Dispatchers.Default) { places.resolve(pending) }
        if (labels.isNotEmpty()) db.updatePlaces(folderId, labels)
    }
}
