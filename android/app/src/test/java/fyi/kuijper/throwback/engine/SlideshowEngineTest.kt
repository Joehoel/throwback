package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.player.PhotoKey
import fyi.kuijper.throwback.player.key
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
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
    private var settings = SettingsSnapshot(8, shuffle = true, captionEnabled = true, surfaceRenderer = false)
    private val source = object : PhotoSource {
        override val id = SourceId("fixture", "owner", "library")
        override val selectionId = "root"
        override val scopeId = "root"
        override val status = MutableStateFlow(SourceStatus())
        override suspend fun refresh() = Unit
        override suspend fun reconnect(ui: ConnectionUi) = error("No login expected")
        override suspend fun disconnect() = error("No logout expected")
        override suspend fun prepare(photo: PhotoRow, size: ImageSize) = error("No image expected")
        override suspend fun metadata(photo: PhotoRow) = error("No metadata expected")
    }

    @Test fun shuffleStartsWithDateAndDescriptionDuringSync() = runTest {
        val bare = PhotoRow("bare", "scan.jpg", "Texel", null, null, null, "/Texel")
        val known = bare.copy(id = "known", year = 2024, taken = "2024-06-15T12:00:00",
            description = "Aan het strand", metadataRead = true)
        val rows = listOf(known.key()) + List(15) { bare.copy(id = "bare$it").key() }
        val catalog = object : PhotoDao by dao {
            override suspend fun playlist(rootId: String) = rows
        }
        source.status.value = SourceStatus(syncing = true)
        val engine = SlideshowEngine(catalog, backgroundScope) { settings }
        repeat(4) {
            engine.play(source.photos)
            runCurrent()
            engine.reset()
        }
        assertEquals(List(4) { "known" }, requested)
    }

    @Test fun shuffleChangeDuringLoadingAppliesToTheFirstPlaylist() = runTest {
        val engine = SlideshowEngine(dao, backgroundScope) { settings }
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
        val engine = SlideshowEngine(dao, backgroundScope) { settings }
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
        val engine = SlideshowEngine(dao, backgroundScope) { settings }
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
}
