package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.Errors
import fyi.kuijper.throwback.catalog.PlaceResolver
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphHttp
import fyi.kuijper.throwback.onedrive.GraphMedia
import fyi.kuijper.throwback.onedrive.GraphSync
import fyi.kuijper.throwback.onedrive.LibraryRoot
import fyi.kuijper.throwback.onedrive.OkHttpGraphHttp
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.onedrive.OutsideLibrary
import fyi.kuijper.throwback.onedrive.SyncEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

/** Record network intent as well as the resulting index. No personal data or live Graph requests. */
class LibrarySyncTest {
    private val root = LibraryRoot("drive", "root")
    private val db = FakePhotoDao()
    private val added = mutableListOf<String>()
    private val removed = mutableListOf<String>()
    private val updater = IndexUpdater(db, PlaceResolver { _, _ -> null }) { _, rows, deleted ->
        added += rows.map { it.id }
        removed += deleted
    }
    private var expired = false
    private var invalidations = 0

    private fun item(id: String, parent: String = "root", folder: Boolean = false) =
        JSONObject().put("id", id).put(if (folder) "folder" else "photo", JSONObject())
            .put("parentReference", JSONObject().put("driveId", "drive").put("id", parent))
            .put("description", "caption").put("@microsoft.graph.downloadUrl", "https://cdn.invalid/file")
    private fun deletion(id: String) = JSONObject().put("id", id).put("deleted", JSONObject())
    private fun page(vararg items: JSONObject) = JSONObject().put("value", org.json.JSONArray(items.toList()))
    private fun delta(vararg items: JSONObject) = page(*items).put("@odata.deltaLink", "next")
    private val routes = mutableMapOf(
        "root/children" to page(item("p")),
        "root/delta" to page().put("@odata.deltaLink", "seed"),
        "seed" to delta(),
        "p" to item("p"),
    )
    private val failures = mutableMapOf<String, Exception>()
    private val reads = mutableListOf<String>()
    private var bytesRead = 0
    private var throttle = false
    private var moveDuringScan = false
    private val http = object : GraphHttp {
        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit): JSONObject? {
            val route = pathOrUrl.removePrefix("/me/drive/items/").substringBefore('?')
            reads += route
            failures[route]?.let { throw it }
            if (moveDuringScan && route == "seed") {
                moveDuringScan = false
                routes["root/children"] = page()
                return delta(item("album", "elsewhere", true))
            }
            return routes[route]
        }
        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit): ByteArray? {
            if (throttle) {
                routes["p"] = item("p", "outside")
                beforeRetry()
            }
            bytesRead++
            failures["content"]?.let { throw it }
            return null
        }
    }

    private fun CoroutineScope.engine() = SyncEngine(db, GraphSync(http), updater, this,
        onReauth = { expired = true }, recheckFrame = { invalidations++ })

    @Test fun healthyCrawlSeedsBeforeListingAndCatchesConcurrentChanges() = runBlocking {
        routes["seed"] = delta(deletion("p"), item("new"))
        routes["new"] = item("new")
        assertTrue(engine().runOnce(root))
        assertTrue(reads.indexOf("root/delta") < reads.indexOf("root/children"))
        assertEquals(listOf("new"), db.ids("root"))
        assertEquals("next", db.deltaLinkFor("root"))
        assertEquals(0, bytesRead)
    }

    @Test fun failedSeedRecoversAfterRestartEvenWithExistingPhotos() = runBlocking {
        failures["root/delta"] = IOException("private")
        val first = engine()
        assertFalse(first.runOnce(root))
        assertNotNull(first.state.value.failure)
        assertNull(db.deltaLinkFor("root"))
        assertEquals(1, db.stats("root").indexed)
        failures.clear()
        assertTrue(engine().runOnce(root))
        assertEquals("next", db.deltaLinkFor("root"))
    }

    @Test fun transientLookupsPreserveCheckpointAndOptionalContentCanRetryOnDisplay() = runBlocking {
        db.setDeltaLink("root", "old")
        db.upsertAll("root", listOf(PhotoRow("cached", "", "", null, null, null, "")))
        routes["old"] = delta(item("p"))
        routes["p"]!!.remove("description")
        val engine = engine()
        failures["p"] = IOException("sentinel.jpg")
        assertFalse(engine.runOnce(root))
        assertEquals("old", db.deltaLinkFor("root"))
        assertTrue(added.isEmpty())
        assertFalse(Errors.message(engine.state.value.failure!!).contains("sentinel"))
        failures.clear()
        assertTrue(engine.runOnce(root))
        assertEquals(listOf("p"), added)
        assertEquals("next", db.deltaLinkFor("root"))
        assertNull(engine.state.value.failure)
        assertEquals(0, bytesRead)
        val media = GraphMedia(http, root)
        val photo = checkNotNull(db.get("root", "p"))
        failures["content"] = IOException()
        assertNull(media.metadata(photo))
        failures.clear()
        media.metadata(photo)
        assertEquals(2, bytesRead)
    }

    @Test fun aPartialDetailCannotBeInterpretedAsADeletion() = runBlocking {
        db.setDeltaLink("root", "old")
        db.upsertAll("root", listOf(PhotoRow("p", "cached", "", null, null, null, "")))
        routes["old"] = delta(item("p"))
        for (detail in listOf(JSONObject().put("id", "p"), item("p").also { it.remove("parentReference") })) {
            routes["p"] = detail
            assertFalse(engine().runOnce(root))
            assertEquals("old", db.deltaLinkFor("root"))
            assertEquals("cached", db.get("root", "p")?.name)
        }
        assertTrue(removed.isEmpty())
    }

    @Test fun missingTerminalCheckpointCannotCommitPartialChanges() = runBlocking {
        db.setDeltaLink("root", "old")
        db.upsertAll("root", listOf(PhotoRow("cached", "", "", null, null, null, "")))
        routes["old"] = page(item("p")).put("@odata.deltaLink", JSONObject.NULL)
        assertFalse(engine().runOnce(root))
        assertEquals("old", db.deltaLinkFor("root"))
        assertTrue(added.isEmpty())
    }

    @Test fun lastOccurrenceWinsAcrossPagesInBothDirections() = runBlocking {
        routes["first"] = page(item("gone"), deletion("p")).put("@odata.nextLink", "last")
        routes["last"] = delta(deletion("gone"), item("p").put("deleted", JSONObject.NULL), item("vanished"))
        val changes = GraphSync(http).refresh(root, "first")
        assertEquals(listOf("gone", "vanished"), changes.deletedIds)
        assertEquals(listOf("p"), changes.upserts.map { it.id })
        assertFalse(reads.contains("gone"))
    }

    @Test fun movingPhotoOrAncestorOutsideNeverReadsBytesOrThumbnails() = runBlocking {
        routes["seed"] = delta(item("p"))
        routes["p"] = item("p", "album").also { it.remove("description") }
        val invalidParents = listOf(
            item("album", "elsewhere", true),
            item("album", "album", true),
            item("album", folder = true).put("remoteItem", JSONObject()),
            item("album", folder = true).also { it.getJSONObject("parentReference").put("driveId", "other") },
        )
        routes["root/children"] = page(item("album", folder = true))
        for (parent in invalidParents) {
            routes["album"] = parent
            val changes = GraphSync(http).refresh(root, "seed")
            assertTrue(changes.upserts.isEmpty())
            assertEquals(listOf("p"), changes.deletedIds)
            GraphSync(http).crawl(root) { fail("unexpected photo") }
            try {
                GraphMedia(http, root).thumbnailUrl(PhotoRow("p", "", "", null, null, null, ""))
                fail("expected outside library")
            } catch (_: OutsideLibrary) { }
        }
        assertFalse(reads.any { "thumbnails" in it })
        assertEquals(0, bytesRead)
        routes["album"] = item("album", folder = true)
        val photo = GraphSync(http).refresh(root, "seed").upserts.single()
        assertEquals("p", photo.id)
        assertEquals(0, bytesRead)
        GraphMedia(http, root).metadata(photo)
        assertEquals(1, bytesRead)
    }

    @Test fun disappearedChildDoesNotHideHealthySiblingButMissingRootIsFatal() = runBlocking {
        routes["root/children"] = page(item("gone", folder = true), item("good", folder = true))
        for (name in listOf("gone", "good")) routes[name] = item(name, folder = true)
        routes["good/children"] = page(item("p", "good"))
        routes["p"] = item("p", "good")
        assertTrue(engine().runOnce(root))
        assertEquals(listOf("p"), added)
        db.setDeltaLink("root", null)
        routes.remove("root/children")
        val engine = engine()
        assertFalse(engine.runOnce(root))
        assertFalse(engine.state.value.syncing)
        assertNotNull(engine.state.value.failure)
        assertTrue(engine.state.value.rootMissing)
        assertEquals(db.lastCheckedAt("root"), engine.state.value.lastCheckedAt)
    }

    @Test fun folderMoveDuringCrawlTriggersFreshScopedReconciliation() = runBlocking {
        moveDuringScan = true
        assertTrue(engine().runOnce(root))
        assertEquals(2, reads.count { it == "root/delta" })
        assertEquals(0, db.stats("root").indexed)
        assertEquals(listOf("p"), removed)
        assertEquals("next", db.deltaLinkFor("root"))
    }

    @Test fun expiredCheckpointAndAncestorMoveBothReconcileDescendants() = runBlocking {
        for (expiredLink in listOf(true, false)) {
            db.setDeltaLink("root", "old")
            updater.store("root", listOf(PhotoRow("stale", "", "", null, null, null, "")))
            if (expiredLink) failures["old"] = GraphFailure(410)
            else routes["old"] = delta(item("album", "outside", true))
            val before = invalidations
            assertTrue(engine().runOnce(root))
            assertTrue(invalidations > before)
            assertEquals(listOf("p"), db.ids("root"))
            assertEquals("stale", removed.last())
            assertEquals("next", db.deltaLinkFor("root"))
            failures.clear()
        }
    }

    @Test fun onlyARenamedRootRescansThePhotosBelowIt() = runBlocking {
        fun album(name: String) = item("root", "drive", true).put("name", name)
            .also { it.getJSONObject("parentReference").put("path", "/drive/root:/Foto%27s") }
        fun photo(folder: String) = item("p").also {
            it.getJSONObject("parentReference").put("path", "/drive/root:/Foto%27s/$folder")
        }
        routes["root/children"] = page(photo("Zomer%202019"))
        assertTrue(engine().runOnce(root))
        // Any new or removed child also reports the root.
        routes["root"] = album("Zomer 2019")
        routes["next"] = delta(album("Zomer 2019"))
        reads.clear()
        assertTrue(engine().runOnce(root))
        assertFalse(reads.contains("root/children"))

        routes["root"] = album("2020")
        routes["root/children"] = page(photo("2020"))
        // A photo that disappeared with the rename must not look like another rename.
        db.upsertAll("root", listOf(PhotoRow("stale", "", "", null, null, null, "/drive/root:/Foto%27s/Zomer%202019")))
        routes["seed"] = delta(album("2020"))
        assertTrue(engine().runOnce(root))
        assertEquals("2020", db.get("root", "p")?.event)
        assertEquals(2020, db.get("root", "p")?.folderYear)
        assertEquals(listOf("p"), db.ids("root"))
        assertEquals(1, reads.count { it == "root/children" })
    }

    @Test fun emptyOfflineAndExpiredLoginEndInitialWait() = runBlocking {
        routes["root/children"] = page()
        val engine = engine()
        assertTrue(engine.runOnce(root))
        assertFalse(engine.state.value.syncing)
        assertEquals(0, engine.state.value.indexed)
        failures["root/children"] = IOException()
        assertFalse(engine.runOnce(root))
        assertFalse(engine.state.value.syncing)
        failures["root/children"] = OneDriveAuth.ReauthRequired()
        assertFalse(engine.runOnce(root))
        assertTrue(expired)
        assertTrue(engine.state.value.failure is OneDriveAuth.ReauthRequired)
    }

    @Test fun throttleRechecksMembershipBeforeRetryingBytes() = runBlocking {
        routes["p"]!!.remove("description")
        throttle = true
        val photo = PhotoRow("p", "p.jpg", "event", null, null, null, "")
        try {
            GraphMedia(http, root).metadata(photo)
            fail("moved item returned")
        } catch (_: OutsideLibrary) { }
        assertEquals(0, bytesRead)
    }

    @Test fun cancellationReachesCaller() {
        failures["root/delta"] = CancellationException()
        assertThrows(CancellationException::class.java) { runBlocking { engine().runOnce(root) } }
        assertFalse(reads.contains("root/children"))
    }

    @Test fun continuationsAndErrorsDoNotExposePrivateUrls() {
        for (url in listOf("https://other.invalid/private", "http://graph.microsoft.com/v1.0/private",
            "https://graph.microsoft.com@other.invalid/private")) {
            val e = assertThrows(GraphFailure::class.java) {
                runBlocking { OkHttpGraphHttp({ error("No token should be requested") }).getJson(url) }
            }
            assertFalse(e.message!!.contains("private"))
        }
    }

    @Test fun firstPhotoInTwentyYearsTakesSixRequestsIncludingMembershipChecks() = runBlocking {
        val years = (1..20).map { year ->
            val y = "year$year"
            val event = "event$year"
            routes[y] = item(y, folder = true)
            routes["$y/children"] = page(item(event, y, true))
            routes[event] = item(event, y, true)
            routes["$event/children"] = page(item("p$year", event))
            routes.getValue(y)
        }
        routes["root/children"] = page(*years.toTypedArray())
        var first = 0
        var count = 0
        GraphSync(http).crawl(root) {
            if (first == 0) first = reads.size
            count += it.size
        }
        assertEquals(6, first)
        assertEquals(20, count)
        assertEquals(0, bytesRead)
    }

    @Test fun failedCatchUpDoesNotPruneOldMembershipsOrAdvanceTheCursor() = runBlocking {
        db.upsertAll("root", listOf(PhotoRow("old", "old", "", null, null, null, "")))
        failures["seed"] = IOException()
        assertFalse(engine().runOnce(root))
        assertEquals(setOf("old", "p"), db.ids("root").toSet())
        assertNull(db.deltaLinkFor("root"))
        assertTrue(removed.isEmpty())
    }
}
