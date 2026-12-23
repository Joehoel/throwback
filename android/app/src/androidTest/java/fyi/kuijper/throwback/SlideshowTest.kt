package fyi.kuijper.throwback

import android.graphics.Bitmap
import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.db.AppDatabase
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphHttp
import fyi.kuijper.throwback.onedrive.LibraryRoot
import org.json.JSONObject
import fyi.kuijper.throwback.onedrive.GraphMedia
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.onedrive.PlaceResolver
import fyi.kuijper.throwback.ui.SlideImage
import fyi.kuijper.throwback.ui.randomKenBurns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import kotlin.random.Random

class SlideshowTest {
    private val offline = GraphMedia(object : GraphHttp {
        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit) = JSONObject(
            """{"id":"${pathOrUrl.substringAfter("items/").substringBefore('?')}","photo":{},"parentReference":{"driveId":"drive","id":"root"}}""",
        )
        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit) = error("Unexpected caption lookup")
    })

    private fun photo(id: String) = PhotoRow(id, id, "Event", 2021, "Caption $id", null, "/$id")

    @Test
    fun streamPauseSkipMissingAndSwitchOrder() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val database = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        try {
            withContext(Dispatchers.Main.immediate) {
                val dao = database.photoDao()
                val engine = SlideshowEngine(dao, offline, this, { _, id ->
                    if (id == "b") throw GraphFailure(404)
                    val bitmap = Bitmap.createBitmap(32, 16, Bitmap.Config.ARGB_8888)
                    SlideImage(bitmap, null, randomKenBurns(Random(1), allowHorizontalPan = true))
                }) { SettingsSnapshot(30, shuffle = true, captionEnabled = true, surfaceRenderer = false) }
                val updater = IndexUpdater(dao, PlaceResolver { _, _ -> null }, engine::update)
                try {
                    withTimeout(10_000) {
                        engine.open(LibraryRoot("drive", "root"), shuffle = true)
                        updater.store("root", listOf(photo("a")))
                        val first = engine.state.first { it.frame != null }.frame
                        assertEquals("a", first?.photo?.id)
                        engine.togglePause()
                        updater.store("other", listOf(photo("wrong")))
                        updater.store("root", listOf(photo("c"), photo("b")))
                        engine.stop()
                        engine.open(LibraryRoot("drive", "root"), shuffle = false)
                        assertTrue(engine.state.value.paused)
                        engine.next()
                        val failed = engine.state.first { it.failure != null }
                        assertEquals("Caption a", failed.frame?.photo?.description)
                        engine.next()
                        val next = engine.state.first { it.frame?.photo?.id == "c" }
                        assertNull(next.failure)
                        assertTrue(next.paused)
                        assertTrue(next.userInitiated)
                        updater.store("root", emptyList(), listOf("c"))
                        engine.state.first { it.frame?.photo?.id == "a" }
                        updater.store("root", emptyList(), listOf("a", "b"))
                        assertNull(engine.state.value.frame)
                        assertFalse(engine.hasPhotos)
                        updater.store("root", listOf(photo("d")))
                        engine.state.first { it.frame?.photo?.id == "d" }
                        assertTrue(engine.hasPhotos)
                        updater.store("root", listOf(photo("d").copy(description = "Nieuwe tekst")))
                        engine.state.first { it.frame?.photo?.description == "Nieuwe tekst" }
                        assertTrue(engine.state.value.paused)
                    }
                } finally {
                    engine.reset()
                }
            }
        } finally {
            database.close()
        }
    }
}
