package fyi.kuijper.throwback.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.player.PhotoKey

data class IndexStats(val indexed: Int, val located: Int, val geocoded: Int)

@Dao
interface PhotoDao {
    @Query(
        """SELECT COUNT(*) AS `indexed`, COUNT(CASE WHEN lat IS NOT NULL AND lon IS NOT NULL THEN 1 END) AS located,
           COUNT(place) AS geocoded FROM photo WHERE rootId = :rootId""",
    )
    suspend fun stats(rootId: String): IndexStats

    @Query("SELECT id, path, year, taken, name FROM photo WHERE rootId = :rootId")
    suspend fun playlist(rootId: String): List<PhotoKey>

    @Query("SELECT id FROM photo WHERE rootId = :rootId")
    suspend fun ids(rootId: String): List<String>

    @Query("SELECT * FROM photo WHERE rootId = :rootId AND id = :id")
    suspend fun get(rootId: String, id: String): PhotoRow?

    /** New photos take one insert. Only conflicts need a location-preserving update. */
    @Transaction
    suspend fun upsertAll(rootId: String, rows: List<PhotoRow>) {
        val inserted = insertIgnore(rows.map { it.copy(rootId = rootId) })
        rows.forEachIndexed { index, row ->
            if (inserted[index] == -1L) {
                updateKeepingLocation(
                    rootId, row.id, row.name, row.event, row.year, row.description, row.taken,
                    row.path, row.lat, row.lon,
                )
            }
        }
    }

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(rows: List<PhotoRow>): List<Long>

    // A missing GPS facet must not erase a known fix. Invalidate the label on a real move.
    @Query(
        """UPDATE photo SET name = :name, event = :event, year = :year, description = :description,
           taken = :taken, path = :path,
           place = CASE WHEN (:lat IS NOT NULL AND :lat IS NOT lat) OR (:lon IS NOT NULL AND :lon IS NOT lon)
                        THEN NULL ELSE place END,
           lat = COALESCE(:lat, lat), lon = COALESCE(:lon, lon)
           WHERE rootId = :rootId AND id = :id""",
    )
    suspend fun updateKeepingLocation(
        rootId: String, id: String, name: String, event: String, year: Int?, description: String?,
        taken: String?, path: String, lat: Double?, lon: Double?,
    )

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
