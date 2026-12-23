package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.db.IndexStats
import fyi.kuijper.throwback.db.MetaEntity
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.onedrive.PlaceResolver
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.key
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class IndexUpdaterTest {
    private val dao = FakePhotoDao()
    private val added = mutableListOf<PhotoKey>()
    private val removed = mutableListOf<String>()
    private val updater = IndexUpdater(dao, PlaceResolver { _, _ -> "Urk" }) { root, photos, ids ->
        assertEquals("F", root)
        added.addAll(photos)
        removed.addAll(ids)
    }

    private fun photo(id: String) = PhotoRow(id, id, "E", 2004, null, null, "/2004/E", lat = 52.3, lon = 5.0)

    @Test fun `store publishes path and order for new batches, geocoding can follow later`() = runBlocking {
        updater.store("F", listOf(photo("a"), photo("b")))
        assertEquals(listOf(photo("a").key(), photo("b").key()), added)
        assertEquals(IndexStats(2, 2, 0), dao.stats("F"))
        updater.geocodePending("F")
        assertEquals("Urk", dao.get("F", "a")?.place)
        assertEquals(emptyList<PhotoRow>(), dao.photosNeedingPlace("F"))
    }

    @Test fun `store ignores an empty batch`() = runBlocking {
        updater.store("F", emptyList())
        assertEquals(0, dao.stats("F").indexed)
        assertEquals(emptyList<PhotoKey>(), added)
    }

    @Test fun `changes only affect the chosen root`() = runBlocking {
        dao.upsertAll("other", listOf(photo("old")))
        updater.store("F", listOf(photo("old"), photo("a")))
        added.clear()
        updater.store("F", listOf(photo("new")), listOf("old"))
        assertEquals(listOf("old"), removed)
        assertEquals(listOf(photo("new").key()), added)
        assertEquals(setOf("a", "new"), dao.ids("F").toSet())
        assertEquals(listOf("old"), dao.ids("other"))
    }
}

internal class FakePhotoDao : PhotoDao {
    private val rows = mutableMapOf<Pair<String, String>, PhotoRow>()
    private val meta = mutableMapOf<String, String?>()
    private fun photos(rootId: String) = rows.values.filter { it.rootId == rootId }
    override suspend fun stats(rootId: String) = photos(rootId).let { group ->
        IndexStats(group.size, group.count { it.lat != null && it.lon != null }, group.count { it.place != null })
    }
    override suspend fun get(rootId: String, id: String) = rows[rootId to id]
    override suspend fun playlist(rootId: String) = photos(rootId).map { it.key() }
    override suspend fun ids(rootId: String) = photos(rootId).map { it.id }
    override suspend fun photosNeedingPlace(rootId: String) =
        photos(rootId).filter { it.lat != null && it.lon != null && it.place == null }

    override suspend fun upsertAll(rootId: String, rows: List<PhotoRow>) {
        for (row in rows) this.rows[rootId to row.id] = row.copy(rootId = rootId)
    }

    override suspend fun deleteIds(rootId: String, ids: List<String>) {
        for (id in ids) rows.remove(rootId to id)
    }

    override suspend fun updatePlace(rootId: String, id: String, place: String) {
        get(rootId, id)?.let { rows[rootId to id] = it.copy(place = place) }
    }

    override suspend fun saveCaption(rootId: String, id: String, text: String) {
        get(rootId, id)?.let { rows[rootId to id] = it.copy(description = text) }
    }

    override suspend fun getMeta(key: String) = meta[key]
    override suspend fun setMetaEntity(entity: MetaEntity) { meta[entity.k] = entity.v }
    override suspend fun clearPhotos() = rows.clear()
    override suspend fun clearMeta() = meta.clear()
    override suspend fun insertIgnore(rows: List<PhotoRow>) = error("unused")
    override suspend fun updateKeepingLocation(
        rootId: String, id: String, name: String, event: String, year: Int?, description: String?,
        taken: String?, path: String, lat: Double?, lon: Double?,
    ) = error("unused")
}
