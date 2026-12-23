package fyi.kuijper.throwback

import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.db.AppDatabase
import fyi.kuijper.throwback.db.IndexStats
import fyi.kuijper.throwback.db.PhotoRow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class PhotoIndexTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @get:Rule
    val migrations = MigrationTestHelper(instrumentation, AppDatabase::class.java)

    @Test
    fun migrateAndKeepOverlappingRootsIndependent() = runBlocking {
        val name = "migration-test.db"
        migrations.createDatabase(name, 1).use { db ->
            db.execSQL("INSERT INTO photo(id, name, event, path, rootId, place, lat, lon) VALUES ('p', 'p.jpg', 'E', '/E', 'parent', 'Urk', 52.3, 5.0)")
            db.execSQL("INSERT INTO meta VALUES ('delta_link:parent', 'cursor')")
        }
        migrations.runMigrationsAndValidate(name, 2, true, AppDatabase.scopedPhotos).close()
        migrations.runMigrationsAndValidate(name, 3, true, AppDatabase.captureDates("scope:")).close()
        val database = Room.databaseBuilder(instrumentation.targetContext, AppDatabase::class.java, name).build()
        try {
            val dao = database.photoDao()
            assertNull(dao.deltaLinkFor("parent"))
            assertEquals("Urk", dao.get("scope:parent", "p")?.place)
            val photo = PhotoRow("p", "new.jpg", "E", 2018, null, null, "/E")
            dao.upsertAll("scope:parent", listOf(photo))
            dao.upsertAll("child", listOf(photo))
            assertEquals(IndexStats(1, 1, 1), dao.stats("scope:parent"))
            assertEquals("Urk", dao.get("scope:parent", "p")?.place)
            assertEquals("new.jpg", dao.playlist("scope:parent").single().name)
            dao.saveCaption("scope:parent", "p", "Ingebed")
            assertNull(dao.get("child", "p")?.description)
            dao.deleteIds("child", listOf("p"))
            assertEquals("Ingebed", dao.get("scope:parent", "p")?.description)
            dao.upsertAll("scope:parent", listOf(photo.copy(lat = 53.0, lon = 6.0)))
            assertNull(dao.get("scope:parent", "p")?.place)
        } finally {
            database.close()
            instrumentation.targetContext.deleteDatabase(name)
        }
    }
}
