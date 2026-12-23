package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.SettingsSnapshot
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.onedrive.GraphMedia
import fyi.kuijper.throwback.onedrive.LibraryRoot
import fyi.kuijper.throwback.onedrive.OkHttpGraphHttp
import fyi.kuijper.throwback.player.PhotoKey
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SlideshowEngineTest {
    @Test fun shuffleChangeDuringLoadingAppliesToTheFirstPlaylist() = runTest {
        val loading = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        val requested = mutableListOf<String>()
        val dao = object : PhotoDao by FakePhotoDao() {
            override suspend fun playlist(rootId: String): List<PhotoKey> {
                loading.complete(Unit)
                resume.await()
                return listOf("a", "b").map { PhotoKey(it, "/", null, null, it) }
            }
            override suspend fun get(rootId: String, id: String): Nothing? {
                requested += id
                return null
            }
        }
        var settings = SettingsSnapshot(8, shuffle = true, captionEnabled = true, surfaceRenderer = false)
        val media = GraphMedia(OkHttpGraphHttp({ error("No network expected") }))
        val engine = SlideshowEngine(dao, media, backgroundScope, { _, _ -> error("No image expected") }) { settings }
        val opening = launch { engine.open(LibraryRoot("drive", "root"), settings.shuffle) }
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
}
