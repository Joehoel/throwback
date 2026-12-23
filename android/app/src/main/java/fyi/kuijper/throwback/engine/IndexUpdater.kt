package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.onedrive.PlaceResolver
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
    suspend fun store(folderId: String, rows: List<PhotoRow>, removed: List<String> = emptyList()) {
        if (rows.isEmpty() && removed.isEmpty()) return
        // Older TV boxes limit SQLite to 999 bound parameters in a single statement.
        for (batch in removed.chunked(900)) db.deleteIds(folderId, batch)
        if (rows.isNotEmpty()) db.upsertAll(folderId, rows)
        onChange(folderId, rows.map { it.key() }, removed)
    }

    suspend fun geocodePending(folderId: String) {
        val pending = db.photosNeedingPlace(folderId)
        if (pending.isEmpty()) return
        val labels = withContext(Dispatchers.Default) { places.resolve(pending) }
        if (labels.isNotEmpty()) db.updatePlaces(folderId, labels)
    }
}
