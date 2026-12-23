package fyi.kuijper.throwback.db

import androidx.room.Dao
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import fyi.kuijper.throwback.player.PhotoKey

data class IndexStats(val indexed: Int, val located: Int, val geocoded: Int)

@Dao
interface PhotoDao {
    @Query(
        """SELECT COUNT(*) AS `indexed`, COUNT(CASE WHEN lat IS NOT NULL AND lon IS NOT NULL THEN 1 END) AS located,
           COUNT(place) AS geocoded FROM photo WHERE rootId = :rootId""",
    )
    suspend fun stats(rootId: String): IndexStats

    @Query("SELECT id, path, year, taken, name, version, metadataRead FROM photo WHERE rootId = :rootId")
    suspend fun playlist(rootId: String): List<PhotoKey>

    @Query("SELECT id FROM photo WHERE rootId = :rootId")
    suspend fun ids(rootId: String): List<String>

    @Query("SELECT * FROM photo WHERE rootId = :rootId AND id = :id")
    suspend fun get(rootId: String, id: String): PhotoRow?

    @Query("SELECT * FROM photo WHERE rootId = :rootId AND id IN (:ids)")
    suspend fun existing(rootId: String, ids: List<String>): List<PhotoRow>

    @Upsert
    suspend fun saveRows(rows: List<PhotoRow>)

    /** Return exactly what became visible. A replay of unchanged metadata is a no-op. */
    @Transaction
    suspend fun upsertAll(rootId: String, rows: List<PhotoRow>): List<PhotoRow> {
        val changed = mutableListOf<PhotoRow>()
        for (page in rows.chunked(900)) {
            val old = existing(rootId, page.map { it.id }).associateBy { it.id }
            val updates = page.mapNotNull { incoming ->
                val previous = old[incoming.id]
                incoming.copy(rootId = rootId).merge(previous).takeUnless { it == previous }
            }
            if (updates.isNotEmpty()) saveRows(updates)
            changed.addAll(updates)
        }
        return changed
    }

    /** Delta and its opaque checkpoint become durable together, even across a process crash. */
    @Transaction
    suspend fun commit(
        rootId: String, rows: List<PhotoRow>, removed: List<String>, checkpoint: String?,
    ): List<PhotoRow> {
        for (batch in removed.chunked(900)) deleteIds(rootId, batch)
        val changed = upsertAll(rootId, rows)
        if (checkpoint != null) setDeltaLink(rootId, checkpoint)
        return changed
    }

    @Transaction
    suspend fun enrich(original: PhotoRow, metadata: EmbeddedMetadata): PhotoRow? {
        val current = get(original.rootId, original.id) ?: return null
        if (current.version == null || current.version != original.version) return null
        val updated = current.withMetadata(metadata)
        if (updated != current) saveRows(listOf(updated))
        return updated
    }

    @Query("DELETE FROM photo WHERE rootId = :rootId AND id IN (:ids)")
    suspend fun deleteIds(rootId: String, ids: List<String>)

    @Query("UPDATE photo SET description = :text WHERE rootId = :rootId AND id = :id AND description IS NULL")
    suspend fun saveCaption(rootId: String, id: String, text: String)

    @Query("SELECT * FROM photo WHERE rootId = :rootId AND lat IS NOT NULL AND lon IS NOT NULL AND place IS NULL")
    suspend fun photosNeedingPlace(rootId: String): List<PhotoRow>

    @Query("UPDATE photo SET place = :place WHERE rootId = :rootId AND id = :id")
    suspend fun updatePlace(rootId: String, id: String, place: String)

    @Transaction
    suspend fun updatePlaces(rootId: String, places: Map<String, String>) {
        for ((id, place) in places) updatePlace(rootId, id, place)
    }

    @Query("SELECT v FROM meta WHERE k = :key")
    suspend fun getMeta(key: String): String?

    @Upsert
    suspend fun setMetaEntity(entity: MetaEntity)

    suspend fun setMeta(key: String, value: String?) = setMetaEntity(MetaEntity(key, value))

    suspend fun deltaLinkFor(rootId: String): String? = getMeta("delta_link:$rootId")
    suspend fun setDeltaLink(rootId: String, value: String?) = setMeta("delta_link:$rootId", value)

    @Query("DELETE FROM photo WHERE substr(rootId, 1, length(:prefix)) = :prefix")
    suspend fun removePhotos(prefix: String)

    @Query("DELETE FROM meta WHERE substr(k, 1, length(:prefix)) = :prefix")
    suspend fun removeMeta(prefix: String)

    @Transaction
    suspend fun forget(prefix: String) {
        removePhotos(prefix)
        removeMeta("delta_link:$prefix")
    }

    @Transaction
    suspend fun clearAll() {
        clearPhotos()
        clearMeta()
    }

    @Query("DELETE FROM photo")
    suspend fun clearPhotos()

    @Query("DELETE FROM meta")
    suspend fun clearMeta()
}
