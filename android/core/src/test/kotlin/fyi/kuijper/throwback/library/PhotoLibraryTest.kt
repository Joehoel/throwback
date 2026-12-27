package fyi.kuijper.throwback.library

import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class PhotoLibraryTest {
    private val source = object : LibrarySource {
        override val id = SourceId("fixture", "owner", "photos")
        override val root = "root"
        override val images = false
        var inspected = 0
        var reads = 0
        var moved: String? = null
        val deleted = mutableSetOf<String>()
        var beforeRead: (String) -> Unit = {}
        var size = 2L
        var description: String? = null
        var revoked = false
        var revokeWhileReading = false
        override suspend fun list(folder: String, cursor: String?) = when {
            folder == root -> Page(listOf(Entry("beach", "Texel", true)), null)
            cursor == null -> Page(emptyList(), "next")
            else -> Page(List(28) { Entry(it.toString(), "scan.jpg", false) }, null)
        }
        override suspend fun inspect(item: String): PhotoDetails {
            inspected++
            if (item in deleted) throw PhotoUnavailable()
            return PhotoDetails(PhotoRef(PhotoId(id, item), "1"), "scan.jpg", description, size, true)
        }
        override suspend fun read(ref: PhotoRef, limit: Int): ByteArray {
            reads++
            beforeRead(ref.photo.item)
            if (revokeWhileReading) revoked = true
            return byteArrayOf(0xff.toByte(), 0xd8.toByte())
        }
        override suspend fun verify(ref: PhotoRef) = check(!revoked && ref.photo.item != moved)
        override suspend fun verifyFolder(folder: String) = check(!revoked)
    }
    private val library = PhotoLibrary(source)

    @Test fun unknownIsNeverMissingAndWorkIsBounded() = runTest {
        val folder = library.collections(library.start(), 1, search = "tex").items.single()
        var position = library.start(folder.id)
        position = checkNotNull(library.photos(position, 3).more)
        val page = library.photos(position, 3, missing = Reason.DESCRIPTION)
        assertTrue(page.items.isEmpty())
        assertEquals(25, source.inspected)
        val last = library.photos(checkNotNull(page.more), 3)
        assertNull(last.more)
        assertEquals(3, last.items.size)
        assertEquals(Presence.UNKNOWN, last.items.first().presence(Reason.DESCRIPTION))
    }

    @Test fun bufferedPageCannotOutliveItsGrant() = runTest {
        val next = checkNotNull(library.photos(library.start("beach"), 1).more)
        val pending = checkNotNull(library.photos(next, 1).more)
        source.revoked = true
        assertTrue(runCatching { library.photos(pending, 1) }.isFailure)
        assertEquals(1, source.inspected)
    }

    @Test fun aPhotoRemovedBetweenPagesDoesNotBlockTheCursor() = runTest {
        val next = checkNotNull(library.photos(library.start("beach"), 2).more)
        val pending = checkNotNull(library.photos(next, 2).more)
        source.deleted += "2"
        assertEquals(listOf("3", "4"), library.photos(pending, 2).items.map { it.details.ref.photo.item })
    }

    @Test fun revocationWhileReadingStopsDelivery() = runTest {
        source.revokeWhileReading = true
        assertTrue(runCatching { library.get(PhotoRef(PhotoId(source.id, "photo"), "1")) }.isFailure)
    }

    @Test fun rejectReplacedPhotosBeforeReadingAndRecheckEarlierHitsBeforeReturning() = runTest {
        val stale = PhotoRef(PhotoId(source.id, "photo"), "old")
        assertTrue(runCatching { library.get(stale) }.isFailure)
        assertEquals(0, source.reads)
        source.beforeRead = { if (it == "1") source.moved = "0" }
        val next = checkNotNull(library.photos(library.start("beach"), 2).more)
        assertTrue(runCatching { library.photos(next, 2) }.isFailure)
    }

    @Test fun emptyFileIsUnknownAndProviderDescriptionEliminatesReads() = runTest {
        val next = checkNotNull(library.photos(library.start("beach"), 2).more)
        source.size = 0
        val page = library.photos(next, 2)
        assertTrue(page.items.all { it.presence(Reason.DESCRIPTION) == Presence.UNKNOWN })
        source.size = 10
        source.description = "present"
        assertTrue(library.photos(checkNotNull(page.more), 2, Reason.DESCRIPTION).items.isEmpty())
        assertEquals(0, source.reads)
    }
}
