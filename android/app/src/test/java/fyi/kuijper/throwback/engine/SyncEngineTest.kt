package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphHttp
import fyi.kuijper.throwback.onedrive.LibraryRoot
import fyi.kuijper.throwback.onedrive.GraphSync
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.onedrive.PlaceResolver
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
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

    private fun TestScope.engine(fetch: suspend (String) -> String): SyncEngine {
        val http = object : GraphHttp {
            override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit) = JSONObject(fetch(pathOrUrl))
            override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) = error("No content while indexing")
        }
        return SyncEngine(dao, GraphSync(http), index, backgroundScope)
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
        engine.ensure(root)
        engine.ensure(root)
        runCurrent()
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
        for (error in listOf(null, IOException(), OneDriveAuth.ReauthRequired("expired"))) {
            val engine = engine { url ->
                if ("token=latest" in url || url == "first") seed else if (error == null) """{"value":[]}""" else throw error
            }
            engine.ensure(root)
            runCurrent()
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
        engine.ensure(root)
        runCurrent()
        assertEquals(1, engine.state.value.indexed)
        engine.reset()
        runCurrent()
        assertEquals(SyncEngine.State(), engine.state.value)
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
        engine.ensure(root)
        runCurrent()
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
        engine.ensure(root)
        runCurrent()
        for (page in listOf(
            "{}", """{"value":[{"photo":{}}]}""", """{"value":[],"@odata.nextLink":42}""",
            """{"value":[{"id":"missing-parent","photo":{}}]}""",
        )) {
            engine.reset()
            dao.setDeltaLink("root", null)
            listing = page
            engine.ensure(root)
            runCurrent()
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
        engine.ensure(root)
        runCurrent()
        assertNull(engine.state.value.failure)
        assertEquals(1, engine.state.value.indexed)
        assertNull(dao.deltaLinkFor("root"))
    }
}
