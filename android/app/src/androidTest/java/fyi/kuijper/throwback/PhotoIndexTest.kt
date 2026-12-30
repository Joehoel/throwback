package fyi.kuijper.throwback

import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.db.AppDatabase
import fyi.kuijper.throwback.db.IndexStats
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.library.EmbeddedMetadata
import fyi.kuijper.throwback.remote.IndexQuery
import fyi.kuijper.throwback.remote.IndexSummary
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PhotoIndexTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @get:Rule
    val migrations = MigrationTestHelper(instrumentation, AppDatabase::class.java)

    @Test
    fun migrationRetriesOnlyIncompleteRowsAndKeepsTheCheckpoint() = runBlocking {
        val name = "windows-migration-test.db"
        migrations.createDatabase(name, 3).use { db ->
            db.execSQL("""INSERT INTO photo(id, name, event, path, rootId, version, year, taken, description, metadataRead)
                VALUES ('a','a.jpg','E','/E','root','v1',1998,NULL,NULL,1),
                       ('b','b.jpg','E','/E','root','v1',2001,'2001-02-03T04:05:06',NULL,1),
                       ('c','c.jpg','E','/E','root','v1',2001,'2001-02-03T04:05:06','Opa',1)""")
            db.execSQL("INSERT INTO meta VALUES ('delta_link:root', 'cursor')")
        }
        migrations.runMigrationsAndValidate(name, 4, true, AppDatabase.windowsMetadata).close()
        val database = Room.databaseBuilder(instrumentation.targetContext, AppDatabase::class.java, name).build()
        try {
            val dao = database.photoDao()
            assertEquals("cursor", dao.deltaLinkFor("root"))
            assertNull(dao.get("root", "a")?.year)
            // An unchanged sync must preserve the known date and the pending caption read.
            dao.upsertAll("root", listOf(PhotoRow("b", "b.jpg", "E", null, null, null, "/E", version = "v1")))
            val pending = checkNotNull(dao.get("root", "b"))
            assertEquals("2001-02-03T04:05:06", pending.taken)
            assertEquals(false, pending.metadataRead)
            assertEquals(true, dao.get("root", "c")?.metadataRead)
            assertEquals(IndexSummary(3, 2, 2, 1, 1), dao.indexSummary("root"))
            val new = EmbeddedMetadata("1999-06-05", "Oma", true, "IPTC.DateCreated", "IPTC.Caption")
            dao.enrich(checkNotNull(dao.get("root", "a")), new)
            val photo = dao.indexPage("root", IndexQuery("current"), "a", true).photos.single()
            assertEquals("1999-06-05", photo.taken)
            assertEquals("IPTC.DateCreated", photo.dateSource)
            assertEquals("IPTC.Caption", photo.descriptionSource)
            assertEquals(true, photo.visible)
            assertEquals(true, dao.playlist("root").first { it.id == "a" }.hasDescription)
        } finally {
            database.close()
            instrumentation.targetContext.deleteDatabase(name)
        }
    }

    @Test
    fun readIndexByFolderWithBoundedPagesAndMissingFieldFilters() = runBlocking {
        val database = Room.inMemoryDatabaseBuilder(instrumentation.targetContext, AppDatabase::class.java).build()
        try {
            val dao = database.photoDao()
            val photo = PhotoRow("a", "scan.jpg", "Texel", null, null, null, "/Texel")
            dao.upsertAll("elsewhere", listOf(photo.copy(description = "Private")))
            dao.upsertAll("root", listOf(photo, photo.copy(id = "b", description = "Strand"),
                photo.copy(id = "c", taken = "2001-01-02", year = 2001, metadataRead = true)))
            assertNull(dao.opening("missing"))
            // A date and a description rank equally. Neither depends on the order of the rows.
            assertEquals(setOf("b", "c"), List(40) { dao.opening("root")?.id }.toSet())
            suspend fun page(filter: String, after: String = "", limit: Int = 10, visible: String? = "b") =
                dao.indexPage("root", IndexQuery(filter, after, limit), visible, false)
            assertEquals("b", page("current", after = "a").photos.single().id)
            assertTrue(page("current", after = "b").photos.isEmpty())
            assertTrue(page("current", visible = null).photos.isEmpty())
            assertNull(page("current", visible = "a").photos.single().description)
            assertEquals(IndexSummary(3, 2, 1, 1, 1), page("all", limit = 0).summary)
            assertEquals(emptyList<String>(), page("all", limit = 0).photos.map { it.id })
            assertEquals(listOf("a", "b"), page("pending").photos.map { it.id })
            assertEquals(listOf("a", "c"), page("missing_description").photos.map { it.id })
            assertEquals(listOf("a", "b"), page("missing_date").photos.map { it.id })
            assertNull(page("missing_both").photos.single().description)
            val first = page("all", limit = 1)
            assertEquals("a", first.nextAfter)
            val rest = page("all", checkNotNull(first.nextAfter))
            assertEquals(listOf("b", "c"), rest.photos.map { it.id })
            assertNull(rest.nextAfter)
        } finally {
            database.close()
        }
    }

    @Test
    fun migrateAndKeepOverlappingRootsIndependent() = runBlocking {
        val name = "migration-test.db"
        migrations.createDatabase(name, 2).use { db ->
            db.execSQL("INSERT INTO photo(id, name, event, path, rootId, place, lat, lon) VALUES ('p', 'p.jpg', 'E', '/E', 'parent', 'Urk', 52.3, 5.0)")
            db.execSQL("INSERT INTO meta VALUES ('delta_link:parent', 'cursor')")
        }
        migrations.runMigrationsAndValidate(name, 3, true, AppDatabase.captureDates("scope:")).close()
        migrations.runMigrationsAndValidate(name, 4, true, AppDatabase.windowsMetadata).close()
        val database = Room.databaseBuilder(instrumentation.targetContext, AppDatabase::class.java, name).build()
        try {
            val dao = database.photoDao()
            assertNull(dao.deltaLinkFor("parent"))
            assertEquals("Urk", dao.get("scope:parent", "p")?.place)
            val photo = PhotoRow("p", "new.jpg", "E", 2018, null, null, "/E")
            dao.upsertAll("scope:parent", listOf(photo))
            dao.upsertAll("child", listOf(photo))
            assertEquals(IndexStats(1, 1, 1), dao.stats("scope:parent"))
            dao.updatePlace("child", "p", "Elders")
            assertEquals("Urk", dao.get("scope:parent", "p")?.place)
            assertEquals("new.jpg", dao.playlist("scope:parent").single().name)
            dao.upsertAll("scope:parent", listOf(photo.copy(description = "Ingebed")))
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
