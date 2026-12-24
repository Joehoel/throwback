package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.catalog.PlaceResolver
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.FakePhotoDao
import fyi.kuijper.throwback.engine.IndexPhase
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.Progress
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import kotlin.time.Duration.Companion.minutes

@OptIn(ExperimentalCoroutinesApi::class)
class SyncEngineTest {
    private val dao = FakePhotoDao()
    private val index = IndexUpdater(dao, PlaceResolver { _, _ -> null }) { _, _, _ -> }
    private val root = LibraryRoot("drive", "root")
    private val seed = """{"value":[],"@odata.deltaLink":"first"}"""
    private val photo = """{"value":[{"id":"a","photo":{},"parentReference":{"driveId":"drive","id":"root"}}]}"""

    private fun TestScope.engine(updater: IndexUpdater = index, fetch: suspend (String) -> String): SyncEngine {
        val http = object : GraphHttp {
            override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit) = JSONObject(fetch(pathOrUrl))
            override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) = error("No content while indexing")
        }
        return SyncEngine(dao, GraphSync(http), updater, backgroundScope)
    }

    @Test fun `cold scan seeds before listing, retry keeps the last good cursor`() = runTest {
        val calls = mutableListOf<String>()
        var fail = true
        val engine = engine { url ->
            calls.add(url)
            when {
                "token=latest" in url -> seed
                "/children" in url -> photo
                url == "first" && calls.size == 3 -> seed
                url == "first" -> """{"value":[{"id":"a","photo":{},"parentReference":{"driveId":"drive","id":"root"}}],"@odata.deltaLink":"second"}"""
                fail -> throw IOException()
                else -> """{"id":"a","photo":{},"parentReference":{"driveId":"drive","id":"root"},"description":"nieuw"}"""
            }
        }
        engine.refresh(root)
        assertTrue(calls.first().endsWith("token=latest"))
        assertEquals(3, calls.size)
        assertEquals(1, engine.state.value.indexed)
        assertEquals("first", dao.deltaLinkFor("root"))
        advanceTimeBy(10.minutes)
        runCurrent()
        assertTrue(engine.state.value.failure is IOException)
        assertEquals("first", dao.deltaLinkFor("root"))
        fail = false
        advanceTimeBy(10.minutes)
        runCurrent()
        assertEquals("second", dao.deltaLinkFor("root"))
        assertEquals("nieuw", dao.get("root", "a")?.description)
        assertNull(engine.state.value.failure)
    }

    @Test fun `empty, failed and expired first scans stop loading`() = runTest {
        for (error in listOf(null, IOException(), OneDriveAuth.ReauthRequired())) {
            val engine = engine { url ->
                if ("token=latest" in url || url == "first") seed else if (error == null) """{"value":[]}""" else throw error
            }
            engine.refresh(root)
            assertFalse(engine.state.value.syncing)
            assertEquals(0, engine.state.value.indexed)
            assertEquals(error?.javaClass, engine.state.value.failure?.javaClass)
            engine.reset()
            dao.clearAll()
        }
    }

    @Test fun `reset during the second page keeps the first batch and never commits an incomplete scan`() = runTest {
        val engine = engine { url ->
            when {
                "token=latest" in url -> seed
                "children" in url -> """{"value":[{"id":"a","photo":{},"parentReference":{"driveId":"drive","id":"root"}}],"@odata.nextLink":"more"}"""
                else -> awaitCancellation()
            }
        }
        val pending = launch { engine.refresh(root) }
        runCurrent()
        assertEquals(1, engine.state.value.indexed)
        engine.reset()
        pending.join()
        engine.awaitStopped()
        assertEquals(fyi.kuijper.throwback.engine.SourceStatus(), engine.state.value)
        assertNotNull(dao.get("root", "a"))
        assertNull(dao.deltaLinkFor("root"))
    }

    @Test fun `expired delta reconciles and prunes missing items only after a complete listing`() = runTest {
        var listing = photo
        var caughtUp = false
        val engine = engine { url ->
            when {
                "token=latest" in url -> seed
                "/children" in url -> listing
                !caughtUp -> seed.also { caughtUp = true }
                else -> { caughtUp = false; throw GraphFailure(410) }
            }
        }
        engine.refresh(root)
        assertNotNull(dao.get("root", "a"))
        listing = """{"value":[{"id":"b","photo":{},"parentReference":{"driveId":"drive","id":"root"}}]}"""
        advanceTimeBy(10.minutes)
        runCurrent()
        assertEquals(listOf("b"), dao.ids("root"))
        assertNull(engine.state.value.failure)
    }

    @Test fun `a damaged listing is never mistaken for a successful empty scan`() = runTest {
        var listing = photo
        val engine = engine { url -> if ("token=latest" in url || url == "first") seed else listing }
        engine.refresh(root)
        for (page in listOf(
            "{}", """{"value":[{"photo":{}}]}""", """{"value":[],"@odata.nextLink":42}""",
            """{"value":[{"id":"missing-parent","photo":{}}]}""",
        )) {
            engine.reset()
            dao.setDeltaLink("root", null)
            listing = page
            engine.refresh(root)
            assertTrue(engine.state.value.failure is GraphFailure)
            assertEquals(listOf("a"), dao.ids("root"))
            assertNull(dao.deltaLinkFor("root"))
        }
    }

    @Test fun `a drive without token latest can still show photos`() = runTest {
        val engine = engine { url ->
            if ("token=latest" in url) throw GraphFailure(400)
            photo
        }
        engine.refresh(root)
        assertNull(engine.state.value.failure)
        assertEquals(1, engine.state.value.indexed)
        assertNull(dao.deltaLinkFor("root"))
    }

    @Test fun successIsScopedToTheFolderAndSurvivesOfflineRestart() = runTest {
        val first = engine { url -> if ("children" in url) photo else seed }
        first.refresh(root)
        val checked = checkNotNull(first.state.value.lastCheckedAt)
        first.reset()
        val offline = engine { throw IOException() }
        offline.refresh(root)
        assertEquals(checked, offline.state.value.lastCheckedAt)
        assertNotNull(offline.state.value.failure)
        assertNull(dao.lastCheckedAt("other"))
        dao.forget("root")
        assertNull(dao.lastCheckedAt("root"))
    }

    @Test fun scanningShowsTheCurrentSubfolderBeforeItReturnsAnyPhotos() = runTest {
        val child = """{"id":"c","name":"Texel","folder":{},"parentReference":{"driveId":"drive","id":"root"}}"""
        val listing = CompletableDeferred<String>()
        val engine = engine { url ->
            when {
                "/root/children" in url -> """{"value":[$child]}"""
                "/c/children" in url -> listing.await()
                "/c?" in url -> child
                else -> seed
            }
        }
        val scan = launch { engine.refresh(root) }
        runCurrent()
        assertEquals(IndexPhase.Scanning("Texel", 0), engine.state.value.phase)
        assertNull(engine.state.value.lastCheckedAt)
        listing.complete("""{"value":[]}""")
        scan.join()
        assertEquals(IndexPhase.Idle, engine.state.value.phase)
        assertNotNull(engine.state.value.lastCheckedAt)
    }

    private fun page(vararg ids: String, next: String? = null, parent: String = "root", gps: Boolean = false): String {
        val location = if (gps) ""","location":{"latitude":52.0,"longitude":5.0}""" else ""
        val items = ids.joinToString { id ->
            """{"id":"$id","photo":{}$location,"parentReference":{"driveId":"drive","id":"$parent"}}"""
        }
        return JSONObject("""{"value":[$items]}""").put("@odata.nextLink", next).toString()
    }

    @Test fun onlyPreviouslyIndexedIdsCountOnceUntilAllKnownPhotosAreFound() = runTest {
        dao.upsertAll("root", listOf("a", "b").map { PhotoRow(it, it, "", null, null, null, "/old") })
        dao.recordCheck("root", 1)
        lateinit var sync: SyncEngine
        val calls = mutableListOf<String>()
        sync = engine { url ->
            calls.add(url)
            when {
                "token=latest" in url || url == "first" -> seed
                "/children" in url -> page("new", "a", next = "second")
                url == "second" -> {
                    assertEquals(IndexPhase.Rescanning("", Progress(1, 2)), sync.state.value.phase)
                    page("a", next = "third")
                }
                url == "third" -> {
                    assertEquals(IndexPhase.Rescanning("", Progress(1, 2)), sync.state.value.phase)
                    page("b", next = "fourth")
                }
                else -> {
                    assertEquals(3, sync.state.value.indexed)
                    assertEquals(IndexPhase.Scanning("", 3), sync.state.value.phase)
                    page("more")
                }
            }
        }
        sync.refresh(root)
        assertEquals(6, calls.size)
        assertEquals(IndexPhase.Idle, sync.state.value.phase)
        assertEquals(4, sync.state.value.indexed)
    }

    @Test fun interruptedFirstScanRestartsWithoutAPercentageOrOldFolder() = runTest {
        val interrupted = engine { url ->
            when {
                "token=latest" in url -> seed
                "/children" in url -> page("a", "a", next = "broken")
                else -> throw IOException()
            }
        }
        interrupted.refresh(root)
        assertTrue(interrupted.state.value.phase is IndexPhase.Failed)
        assertEquals(1, interrupted.state.value.indexed)
        assertNull(dao.lastCheckedAt("root"))
        interrupted.reset()
        val secondPage = CompletableDeferred<String>()
        val retry = engine { url ->
            when {
                "/children" in url -> page("b", next = "more")
                url == "more" -> secondPage.await()
                else -> seed
            }
        }
        val scan = launch { retry.refresh(root) }
        runCurrent()
        assertEquals(IndexPhase.Scanning("", 1), retry.state.value.phase)
        secondPage.complete(page("c"))
        scan.join()
        assertEquals(2, retry.state.value.indexed)
        assertEquals(IndexPhase.Idle, retry.state.value.phase)
    }

    @Test fun aLargeFlatFolderNeedsOnlyTheNormalPageRequests() = runTest {
        var requests = 0
        lateinit var sync: SyncEngine
        sync = engine { url ->
            requests++
            if ("token=latest" in url || url == "first") seed else {
                val n = url.toIntOrNull() ?: 0
                assertEquals(IndexPhase.Scanning("", n * 200), sync.state.value.phase)
                page(*Array(200) { "p$n-$it" }, next = if (n < 9) (n + 1).toString() else null)
            }
        }
        sync.refresh(root)
        assertEquals(2000, sync.state.value.indexed)
        assertEquals(12, requests)
    }

    @Test fun aDeepTreeShowsTheRelativePathWithoutUsingFolderCountsOrExtraRequests() = runTest {
        val depth = 200
        fun folder(n: Int): String {
            val parent = if (n == 1) "root" else (n - 1).toString()
            return """{"id":"$n","name":"$n","folder":{},"parentReference":{"driveId":"drive","id":"$parent"}}"""
        }
        var requests = 0
        lateinit var sync: SyncEngine
        sync = engine { url ->
            requests++
            val id = url.substringAfter("items/").substringBefore('/').substringBefore('?').toIntOrNull() ?: 0
            when {
                "token=latest" in url || url == "first" -> seed
                "/children" !in url -> folder(id)
                id < depth -> """{"value":[${folder(id + 1)}]}"""
                else -> {
                    assertEquals(IndexPhase.Scanning((1..depth).joinToString("/"), 0), sync.state.value.phase)
                    page("a", parent = id.toString())
                }
            }
        }
        sync.refresh(root)
        assertEquals(1, sync.state.value.indexed)
        // One listing per folder, the existing ancestry checks, and the two delta calls.
        assertEquals(depth + 1 + depth * (depth + 1) / 2 + 2, requests)
    }

    @Test fun onlyTheFinalGeocodingPassTakesOverTheScan() = runTest {
        val phases = mutableListOf<IndexPhase>()
        val firstLookup = CompletableDeferred<Unit>()
        lateinit var sync: SyncEngine
        val resolver = PlaceResolver { _, _ ->
            phases.add(sync.state.value.phase)
            if (phases.size == 1) {
                firstLookup.complete(Unit)
                throw IOException()
            }
            "Urk"
        }
        val updater = IndexUpdater(dao, resolver) { _, _, _ -> }
        val next = CompletableDeferred<String>()
        sync = engine(updater) { url ->
            when {
                "/children" in url -> page("a", next = "more", gps = true)
                url == "more" -> next.await()
                else -> seed
            }
        }
        val scan = launch { sync.refresh(root) }
        advanceTimeBy(2001)
        firstLookup.await()
        next.complete(page("b"))
        scan.join()
        assertEquals(listOf(IndexPhase.Scanning("", 1), IndexPhase.ResolvingPlaces(Progress(0, 1))), phases)
        assertEquals(1, sync.state.value.geocoded)
    }

    @Test fun overlappingRefreshesShareTheSameListing() = runTest {
        val page = CompletableDeferred<String>()
        var scans = 0
        val engine = engine { url ->
            if ("/children" in url) {
                scans++
                page.await()
            } else seed
        }
        val first = async { engine.refresh(root) }
        val second = async { engine.refresh(root) }
        runCurrent()
        assertTrue(engine.state.value.syncing)
        assertFalse(second.isCompleted)
        page.complete(photo)
        first.await()
        second.await()
        assertEquals(1, scans)
        assertEquals(1, engine.state.value.indexed)
    }
}
