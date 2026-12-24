package fyi.kuijper.throwback

import android.graphics.Bitmap
import androidx.room.Room
import androidx.test.platform.app.InstrumentationRegistry
import fyi.kuijper.throwback.catalog.PlaceResolver
import fyi.kuijper.throwback.db.AppDatabase
import fyi.kuijper.throwback.db.EmbeddedMetadata
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.ConnectionUi
import fyi.kuijper.throwback.engine.ImageSize
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.Order
import fyi.kuijper.throwback.engine.PhotoSource
import fyi.kuijper.throwback.engine.PreparedPhoto
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.engine.SourceId
import fyi.kuijper.throwback.engine.SourceStatus
import fyi.kuijper.throwback.engine.photosOf
import fyi.kuijper.throwback.render.SlideImage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import java.time.MonthDay

class SlideshowTest {
    private open class Album(override val scopeId: String) : PhotoSource {
        override val id = SourceId("fixture", "user", "library")
        override val selectionId = scopeId
        var reads = 0
        override val status = MutableStateFlow(SourceStatus())
        override suspend fun refresh() = Unit
        override suspend fun reconnect(ui: ConnectionUi) = Unit
        override suspend fun disconnect() = Unit
        override suspend fun metadata(photo: PhotoRow): EmbeddedMetadata? {
            reads++
            return if (photo.version == null) null else EmbeddedMetadata("2024-06-15T00:01:00", null, true)
        }
        override suspend fun prepare(photo: PhotoRow, size: ImageSize): PreparedPhoto {
            if (photo.id == "b") throw java.io.IOException()
            val bitmap = Bitmap.createBitmap(32, 16, Bitmap.Config.ARGB_8888)
            return PreparedPhoto(SlideImage(bitmap, photo.id)) {}
        }
    }

    private fun photo(id: String) = PhotoRow(id, id, "Event", 2021, "Caption $id", null, "/$id")

    private fun withShow(
        vararg ids: String, captions: Boolean = true,
        test: suspend (SlideshowEngine, PhotoDao) -> Unit,
    ) = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val database = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        try {
            withContext(Dispatchers.Main.immediate) {
                val dao = database.photoDao()
                dao.upsertAll("root", ids.map { photo(it).copy(year = null, description = null, version = "1") })
                val engine = SlideshowEngine(dao, this) { SettingsSnapshot(8, false, captions) }
                try {
                    withTimeout(8_000) { test(engine, dao) }
                } finally {
                    engine.reset()
                }
            }
        } finally {
            database.close()
        }
    }

    @Test fun firstFrameIncludesTheCaptionAndUpcomingMetadataIsReadOnlyOnce() = withShow("a", "c") { engine, _ ->
        val upcoming = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val album = object : Album("root") {
            override suspend fun metadata(photo: PhotoRow): EmbeddedMetadata {
                reads++
                if (photo.id == "c") {
                    upcoming.complete(Unit)
                    release.await()
                } else delay(100) // The first image decodes before its header arrives.
                return EmbeddedMetadata("2024-06-15", "Title ${photo.id}", true)
            }
        }
        engine.play(album.photos)
        val first = engine.state.first { it.frame != null }.frame!!.photo
        assertEquals("Title a", first.description)
        assertEquals("2024-06-15", first.taken)
        upcoming.await()
        assertEquals("a", engine.state.value.frame?.photo?.id)
        engine.next()
        release.complete(Unit)
        val next = engine.state.first { it.frame?.photo?.id == "c" }.frame!!.photo
        assertEquals("Title c", next.description)
        assertEquals("2024-06-15", next.taken)
        engine.previous()
        val back = engine.state.first { it.frame?.photo?.id == "a" }
        assertEquals("Title a", back.frame?.photo?.description)
        assertEquals(2, album.reads)
    }

    @Test fun stalledHeaderCannotBlockPlaybackAndIsRetriedOnReplay() = withShow("a") { engine, _ ->
        val album = object : Album("root") {
            override suspend fun metadata(photo: PhotoRow): EmbeddedMetadata {
                if (++reads == 1) awaitCancellation()
                return EmbeddedMetadata("2024-06-15", "Recovered", true)
            }
        }
        engine.play(album.photos)
        val first = engine.state.first { it.frame != null }
        assertNull(first.frame?.photo?.description)
        assertNull(first.failure)
        engine.next()
        val replay = engine.state.first { it.clock !== first.clock }
        assertEquals("Recovered", replay.frame?.photo?.description)
    }

    @Test fun hiddenCaptionsDoNotDelayTheImageOrStopDateIndexing() = withShow("a", captions = false) { engine, dao ->
        val release = CompletableDeferred<Unit>()
        val album = object : Album("root") {
            override suspend fun metadata(photo: PhotoRow): EmbeddedMetadata? {
                release.await()
                return super.metadata(photo)
            }
        }
        engine.play(album.photos)
        val first = engine.state.first { it.frame != null }
        release.complete(Unit)
        val updated = engine.state.first { it.frame?.photo?.taken != null }
        assertSame(first.clock, updated.clock)
        assertEquals(2024, dao.get("root", "a")?.year)
    }

    @Test fun revokingAnAlbumCancelsItsPrefetchedHeader() = withShow("a", "c") { engine, dao ->
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        val album = object : Album("root") {
            override suspend fun metadata(photo: PhotoRow): EmbeddedMetadata? {
                if (photo.id == "c") try {
                    started.complete(Unit)
                    awaitCancellation()
                } finally {
                    cancelled.complete(Unit)
                }
                return super.metadata(photo)
            }
        }
        engine.play(album.photos)
        started.await()
        engine.revoke("root")
        cancelled.await()
        assertNull(engine.state.value.frame)
        assertFalse(dao.get("root", "c")!!.metadataRead)
    }

    @Test
    fun streamPauseSkipMissingAndSwitchOrder() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val database = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        try {
            withContext(Dispatchers.Main.immediate) {
                val rows = database.photoDao()
                var reads = 0
                val dao = object : PhotoDao by rows {
                    override suspend fun get(rootId: String, id: String): PhotoRow? {
                        reads++
                        return rows.get(rootId, id)
                    }
                }
                val photos = Album("root").photos
                val engine = SlideshowEngine(dao, this) { SettingsSnapshot(30, shuffle = true, captionEnabled = true) }
                val updater = IndexUpdater(dao, PlaceResolver { _, _ -> null }, engine::update)
                try {
                    withTimeout(10_000) {
                        engine.play(photos, Order.Shuffle)
                        updater.store("root", listOf(photo("a")))
                        val first = engine.state.first { it.frame != null }.frame
                        assertEquals("a", first?.photo?.id)
                        assertEquals(1, reads)
                        rows.upsertAll("root", listOf(photo("a").copy(description = "Gewijzigd")))
                        engine.next()
                        val replay = engine.state.first { it.frame?.photo?.description == "Gewijzigd" }
                        assertSame(first?.image, replay.frame?.image)
                        assertEquals(2, reads)
                        engine.togglePause()
                        updater.store("other", listOf(photo("wrong")))
                        updater.store("root", listOf(photo("c"), photo("b")))
                        engine.stop()
                        engine.play(photos, Order.Chronological)
                        assertTrue(engine.state.value.paused)
                        engine.next()
                        val failed = engine.state.first { it.failure != null }
                        assertEquals("Gewijzigd", failed.frame?.photo?.description)
                        engine.next()
                        val next = engine.state.first { it.frame?.photo?.id == "c" }
                        assertNull(next.failure)
                        assertTrue(next.paused)
                        assertTrue(next.clock.userInitiated)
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

    @Test
    fun dateFilterReadsOriginalOnceAndPlaysThroughAnotherGrantAfterRevocation() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val database = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java).build()
        try {
            withContext(Dispatchers.Main.immediate) {
                val dao = database.photoDao()
                val engine = SlideshowEngine(dao, this) { SettingsSnapshot(30, true, true) }
                val all = Album("all")
                val album = Album("album")
                val scan = photo("scan").copy(year = null, folderYear = 1998, version = "v1")
                val query = photosOf(all.photos, album.photos).between(2024, 2024).onThisDay(MonthDay.of(6, 15))
                try {
                    dao.upsertAll("all", listOf(scan))
                    dao.upsertAll("album", listOf(scan))
                    withTimeout(10_000) {
                        engine.play(query)
                        val first = engine.state.first { it.frame != null }
                        assertEquals(2024, first.frame?.photo?.year)
                        assertEquals("all", first.frame?.photo?.rootId)
                        assertEquals(1, all.reads)
                        engine.reset()
                        engine.play(query)
                        engine.state.first { it.frame != null }
                        assertEquals(1, all.reads)
                        engine.revoke("all")
                        engine.state.first { it.frame?.photo?.rootId == "album" }
                        engine.revoke("album")
                        assertNull(engine.state.value.frame)
                        assertFalse(engine.hasPhotos)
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
