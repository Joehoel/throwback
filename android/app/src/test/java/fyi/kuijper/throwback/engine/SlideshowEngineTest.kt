package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.library.EmbeddedMetadata
import fyi.kuijper.throwback.library.SourceId
import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.key
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class SlideshowEngineTest {
    private val loading = CompletableDeferred<Unit>()
    private val resume = CompletableDeferred<Unit>()
    private val requested = mutableListOf<String>()
    private val dao = object : PhotoDao by FakePhotoDao() {
        override suspend fun playlist(rootId: String): List<PhotoKey> {
            loading.complete(Unit)
            resume.await()
            return listOf("a", "b").map { PhotoKey(it, "/", null, null, it) }
        }
        override suspend fun get(rootId: String, id: String): Nothing? {
            requested += id
            // Keep both entries in the playlist, as a missing row would advance it automatically.
            throw IOException("Offline")
        }
    }
    private var settings = SettingsSnapshot(8, shuffle = true, captionEnabled = true)
    private val source = object : PhotoSource {
        override val id = SourceId("fixture", "owner", "library")
        override val selectionId = "root"
        override val scopeId = "root"
        override val status = MutableStateFlow(SourceStatus())
        override suspend fun refresh() = Unit
        override suspend fun prepare(photo: PhotoRow) = error("No image expected")
        override suspend fun metadata(photo: PhotoRow) = error("No metadata expected")
    }

    private fun TestScope.engine(db: PhotoDao = dao) =
        SlideshowEngine(db, backgroundScope, { testScheduler.currentTime * 1_000_000L }) { settings }.apply { hostStarted() }

    @Test fun localExclusionsPlayFromTheIndexBeforeTheFirstRefreshCompletes() = runTest {
        val engine = engine()
        resume.complete(Unit)
        source.status.value = SourceStatus(IndexPhase.CheckingChanges)
        settings = settings.copy(shuffle = false)
        engine.play(source.photos - source.photos.folder("Private"))
        runCurrent()
        assertEquals(listOf("a"), requested)
    }

    @Test fun subtractingAnUnrelatedAccountCannotBlockPlayback() = runTest {
        val unrelated = object : PhotoSource by source {
            override val id = source.id.copy(account = "other")
            override val scopeId = "other"
            override val photos get() = Photos.from(this)
            override suspend fun refresh() = error("An unrelated library must not be opened")
        }
        val engine = engine()
        resume.complete(Unit)
        settings = settings.copy(shuffle = false)
        engine.play(source.photos - unrelated.photos)
        runCurrent()
        assertEquals(listOf("a"), requested)
    }

    @Test fun shuffleStartsWithDateAndDescriptionDuringSync() = runTest {
        val bare = PhotoRow("bare", "scan.jpg", "Texel", null, null, null, "/Texel")
        val known = bare.copy(id = "known", year = 2024, taken = "2024-06-15T12:00:00",
            description = "Aan het strand", metadataRead = true)
        val rows = listOf(known.key()) + List(15) { bare.copy(id = "bare$it").key() }
        val catalog = object : PhotoDao by dao {
            override suspend fun playlist(rootId: String) = rows
        }
        source.status.value = SourceStatus(IndexPhase.CheckingChanges)
        val engine = engine(catalog)
        repeat(4) {
            engine.play(source.photos)
            runCurrent()
            engine.reset()
        }
        assertEquals(List(4) { "known" }, requested)
    }

    @Test fun pauseUsesOnlyElapsedPlaybackTimeEvenAcrossMultipleDeadlines() = runTest {
        val engine = engine()
        resume.complete(Unit)
        settings = settings.copy(slideSeconds = 6, shuffle = false)
        engine.play(source.photos)
        runCurrent()
        assertEquals(listOf("a"), requested)
        advanceTimeBy(2000)
        engine.setPaused(true)
        advanceTimeBy(30000)
        engine.setPaused(true)
        engine.setPaused(false)
        advanceTimeBy(3999)
        assertEquals(listOf("a"), requested)
        advanceTimeBy(1)
        runCurrent()
        assertEquals(listOf("a", "b"), requested)
    }

    @Test fun repeatedStepsLetASlowPhotoFinishButCanTurnBackOrLeaveAStalledOne() = runTest {
        val finished = mutableListOf<String>()
        var loadMillis = 0L
        val slow = object : PhotoDao by dao {
            override suspend fun playlist(rootId: String) = listOf("a", "b", "c").map { PhotoKey(it, "/", null, null, it) }
            override suspend fun get(rootId: String, id: String): Nothing? {
                requested += id
                delay(loadMillis)
                finished += id
                throw IOException("Offline")
            }
        }
        settings = settings.copy(slideSeconds = 60, shuffle = false)
        val engine = engine(slow)
        engine.play(source.photos)
        runCurrent()
        loadMillis = 4_000
        // Someone who sees nothing happen keeps pressing. That may not restart the download.
        repeat(4) {
            engine.next()
            advanceTimeBy(1_000)
        }
        runCurrent()
        assertEquals(listOf("a", "b"), finished)
        engine.next()
        runCurrent()
        engine.previous()
        runCurrent()
        assertEquals(listOf("a", "b", "c", "b"), requested)
        loadMillis = 60_000
        engine.next()
        runCurrent()
        advanceTimeBy(10_000)
        engine.next()
        runCurrent()
        assertEquals(listOf("a", "b", "c", "b", "c", "a"), requested)
    }

    @Test fun nothingLoadsWithoutAVisibleHost() = runTest {
        settings = settings.copy(shuffle = false)
        val engine = engine()
        resume.complete(Unit)
        engine.play(source.photos)
        runCurrent()
        // The screensaver takes over from the app without a gap or a second loop.
        engine.hostStarted()
        engine.hostStopped()
        advanceTimeBy(8001)
        assertEquals(listOf("a", "b"), requested)
        engine.hostStopped()
        advanceTimeBy(10 * 60_000)
        assertEquals(listOf("a", "b"), requested)
        engine.hostStarted()
        runCurrent()
        assertEquals(listOf("a", "b", "a"), requested)
    }

    @Test fun shuffleChangeDuringLoadingAppliesToTheFirstPlaylist() = runTest {
        val engine = engine()
        val opening = launch { engine.play(source.photos) }
        loading.await()
        settings = settings.copy(shuffle = false)
        engine.setShuffle(false)
        resume.complete(Unit)
        opening.join()
        runCurrent()
        engine.previous()
        runCurrent()
        // Chronological playback wraps immediately. A fresh shuffle has no history to step back through.
        assertEquals(setOf("a", "b"), requested.toSet())
    }

    @Test fun changesDuringLoadingAreReplayedInOrder() = runTest {
        val engine = engine()
        val opening = launch { engine.play(source.photos) }
        loading.await()
        engine.update("root", listOf(PhotoKey("c", "/", null, null, "c")), listOf("a", "b"))
        engine.update("root", listOf(PhotoKey("d", "/", null, null, "d")), listOf("c"))
        resume.complete(Unit)
        opening.join()
        runCurrent()
        assertEquals(listOf("d"), requested)
    }

    @Test fun resetInvalidatesAnUnfinishedPlaylistAndItsBufferedChanges() = runTest {
        val engine = engine()
        val opening = launch { engine.play(source.photos) }
        loading.await()
        engine.update("root", listOf(PhotoKey("c", "/", null, null, "c")), emptyList())
        engine.reset()
        resume.complete(Unit)
        opening.join()
        runCurrent()
        assertEquals(SlideshowEngine.State(), engine.state.value)
        assertEquals(emptyList<String>(), requested)
    }

    private val openingPhoto = PhotoRow("b", "b", "", null, null, null, "/", rootId = "root")
    private val openingCatalog = object : PhotoDao by dao {
        override suspend fun opening(rootId: String) = openingPhoto.key()
        override suspend fun get(rootId: String, id: String) = openingPhoto.copy(id = id)
    }
    private val downloading = CompletableDeferred<Unit>()
    private val slow = object : PhotoSource by source {
        override val photos get() = Photos.from(this)
        override suspend fun prepare(photo: PhotoRow): PreparedPhoto {
            requested += photo.id
            downloading.await()
            throw IOException("Offline")
        }
    }

    @Test fun theFirstPhotoDownloadsOnceWhileTheLibraryStillLoads() = runTest {
        settings = settings.copy(captionEnabled = false)
        val engine = engine(openingCatalog)
        val opening = launch { engine.play(slow.photos) }
        loading.await()
        runCurrent()
        assertEquals(listOf("b"), requested)
        resume.complete(Unit)
        opening.join()
        // The first scan rechecks what is on screen. Nothing is, so the download continues.
        engine.recheckFrame()
        runCurrent()
        assertEquals(listOf("b"), requested)
        downloading.complete(Unit)
        runCurrent()
        assertEquals("Offline", engine.state.value.failure?.message)
    }

    @Test fun failedReadsAreCountedUntilOneSucceeds() = runTest {
        var details: EmbeddedMetadata? = null
        val album = object : PhotoSource by source {
            override val photos get() = Photos.from(this)
            override suspend fun metadata(photo: PhotoRow) = details ?: throw IllegalStateException()
            override suspend fun prepare(photo: PhotoRow): PreparedPhoto {
                delay(100) // The header arrives before the image.
                throw IOException("Offline")
            }
        }
        settings = settings.copy(shuffle = false)
        resume.complete(Unit)
        val engine = engine(openingCatalog)
        engine.play(album.photos)
        advanceTimeBy(200)
        val failed = engine.state.value.unreadable
        assertTrue("$failed", failed > 0)
        engine.next()
        advanceTimeBy(200)
        assertTrue(engine.state.value.unreadable > failed)
        details = EmbeddedMetadata("2024-06-15", null, true)
        engine.next()
        advanceTimeBy(200)
        assertEquals(0, engine.state.value.unreadable)
    }

    @Test fun aFilterAppliesToTheFirstPhotoToo() = runTest {
        val engine = engine(openingCatalog)
        val opening = launch { engine.play(slow.photos.folder("Texel")) }
        loading.await()
        runCurrent()
        assertEquals(emptyList<String>(), requested)
        opening.cancel()
    }
}
