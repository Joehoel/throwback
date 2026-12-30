package fyi.kuijper.throwback.db

import androidx.room.Dao
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import fyi.kuijper.throwback.library.EmbeddedMetadata
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.remote.IndexSummary

data class IndexStats(val indexed: Int, val located: Int, val geocoded: Int)

data class UpsertResult(val changed: List<PhotoRow>, val inserted: Int)

@Dao
interface PhotoDao {
    @Query(
        """SELECT COUNT(*) AS `indexed`, COUNT(CASE WHEN lat IS NOT NULL AND lon IS NOT NULL THEN 1 END) AS located,
           COUNT(place) AS geocoded FROM photo WHERE rootId = :rootId""",
    )
    suspend fun stats(rootId: String): IndexStats

    @Query("""SELECT id, path, year, taken, name, version, metadataRead,
        coalesce(length(trim(description)), 0) > 0 AS hasDescription FROM photo WHERE rootId = :rootId""")
    suspend fun playlist(rootId: String): List<PhotoKey>

    /** One draw from the photos that [PhotoKey.metadataScore] ranks highest, without loading the whole list. */
    @Query("""SELECT id, path, year, taken, name, version, metadataRead,
        coalesce(length(trim(description)), 0) > 0 AS hasDescription FROM photo WHERE rootId = :rootId
        ORDER BY hasDescription * 2 + CASE WHEN taken IS NOT NULL THEN 2 WHEN year IS NOT NULL THEN 1 ELSE 0 END DESC,
        random() LIMIT 1""")
    suspend fun opening(rootId: String): PhotoKey?

    @Query("""SELECT COUNT(*) AS total,
        COUNT(CASE WHEN NOT metadataRead THEN 1 END) AS pending,
        COUNT(taken) AS dated, COUNT(NULLIF(trim(description), '')) AS described,
        COUNT(CASE WHEN taken IS NULL AND NULLIF(trim(description), '') IS NULL THEN 1 END) AS missingBoth
        FROM photo WHERE rootId = :rootId""")
    suspend fun indexSummary(rootId: String): IndexSummary

    // Keep the current photo lookup on the (rootId, id) key, separate from the folder scan.
    @Query("""SELECT * FROM photo WHERE :filter = 'current' AND rootId = :rootId AND id = :visible AND id > :after
        UNION ALL
        SELECT * FROM photo WHERE :filter != 'current' AND rootId = :rootId AND id > :after AND (
        :filter = 'all' OR
        (:filter = 'pending' AND NOT metadataRead) OR
        (:filter = 'missing_date' AND taken IS NULL) OR
        (:filter = 'missing_description' AND NULLIF(trim(description), '') IS NULL) OR
        (:filter = 'missing_both' AND taken IS NULL AND NULLIF(trim(description), '') IS NULL))
        ORDER BY id LIMIT :limit""")
    suspend fun indexRows(rootId: String, filter: String, visible: String?, after: String, limit: Int): List<PhotoRow>

    /** Return one consistent snapshot even when a sync batch is ready to commit. */
    @Transaction
    suspend fun indexSnapshot(rootId: String, filter: String, visible: String?, after: String, limit: Int):
        Pair<IndexSummary, List<PhotoRow>> {
        val summary = indexSummary(rootId)
        val rows = if (limit == 0) emptyList() else indexRows(rootId, filter, visible, after, limit + 1)
        return summary to rows
    }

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
    suspend fun upsertAll(rootId: String, rows: List<PhotoRow>): UpsertResult {
        var inserted = 0
        val changed = mutableListOf<PhotoRow>()
        for (page in rows.chunked(900)) {
            val unique = page.associateBy { it.id }
            val old = existing(rootId, unique.keys.toList()).associateBy { it.id }
            inserted += unique.size - old.size
            val updates = unique.values.mapNotNull { incoming ->
                val previous = old[incoming.id]
                incoming.copy(rootId = rootId).merge(previous).takeUnless { it == previous }
            }
            if (updates.isNotEmpty()) saveRows(updates)
            changed.addAll(updates)
        }
        return UpsertResult(changed, inserted)
    }

    /** Delta and its opaque checkpoint become durable together, even across a process crash. */
    @Transaction
    suspend fun commit(
        rootId: String, rows: List<PhotoRow>, removed: List<String>, checkpoint: String?,
    ): UpsertResult {
        for (batch in removed.chunked(900)) deleteIds(rootId, batch)
        val result = upsertAll(rootId, rows)
        if (checkpoint != null) setDeltaLink(rootId, checkpoint)
        return result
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

    suspend fun lastCheckedAt(rootId: String): Long? = getMeta("last_checked:$rootId")?.toLongOrNull()
    suspend fun recordCheck(rootId: String, time: Long) = setMeta("last_checked:$rootId", time.toString())

    @Query("DELETE FROM photo WHERE substr(rootId, 1, length(:prefix)) = :prefix")
    suspend fun removePhotos(prefix: String)

    @Query("DELETE FROM meta WHERE substr(k, 1, length(:prefix)) = :prefix")
    suspend fun removeMeta(prefix: String)

    @Transaction
    suspend fun forget(prefix: String) {
        removePhotos(prefix)
        removeMeta("delta_link:$prefix")
        removeMeta("last_checked:$prefix")
    }
}
