package fyi.kuijper.throwback.library

import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class PhotoLibraryTest {
    private val source = object : LibrarySource {
        override val id = SourceId("fixture", "owner", "photos")
        override val root = "root"
        override val images = false
        var inspected = 0
        var revoked = false
        var revokeWhileReading = false
        override suspend fun list(folder: String, cursor: String?) = when {
            folder == root -> Page(listOf(Entry("beach", "Texel", true)), null)
            cursor == null -> Page(emptyList(), "next")
            else -> Page(List(28) { Entry(it.toString(), "scan.jpg", false) }, null)
        }
        override suspend fun inspect(item: String): PhotoDetails {
            inspected++
            return PhotoDetails(PhotoRef(PhotoId(id, item), "1"), "scan.jpg", null, 2, true)
        }
        override suspend fun read(ref: PhotoRef, limit: Int): ByteArray {
            if (revokeWhileReading) revoked = true
            return byteArrayOf(0xff.toByte(), 0xd8.toByte())
        }
        override suspend fun verify(ref: PhotoRef) = check(!revoked)
        override suspend fun verifyFolder(folder: String) = check(!revoked)
    }
    private val library = PhotoLibrary(source)

    @Test fun unknownIsNeverMissingAndWorkIsBounded() = runTest {
        val folder = library.collections(library.start(), 1).items.single()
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

    @Test fun revocationWhileReadingStopsDelivery() = runTest {
        source.revokeWhileReading = true
        assertTrue(runCatching { library.get("photo") }.isFailure)
    }
}
