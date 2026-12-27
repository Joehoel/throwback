package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.library.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ReviewsTest {
    @get:Rule val folder = TemporaryFolder()
    private val source = Fixture()
    private val caption = Mark("first", PhotoId(source.id, "p"), Reason.DESCRIPTION, 100, null)
    private fun reviews() = Reviews(source, folder.root.toPath())

    @Test fun lostReplyAndLateDeliveryKeepIndependentReasonsAndNewMarks() = runBlocking {
        val location = caption.copy(id = "second", reason = Reason.LOCATION)
        val sunday = listOf(caption, location)
        val result = runCatching { reviews().receive(sunday) { error("reply lost") } }
        assertTrue(result.isFailure)
        reviews().resolve(caption, source.inspect("p").ref)
        val newer = caption.copy(id = "third", markedAt = 200)
        reviews().receive(listOf(newer)) {}
        val replay = reviews().receive(sunday) { assertEquals(listOf("first", "second"), it) }
        assertEquals(0, replay.added)
        reviews().resolve(caption, source.inspect("p").ref)
        assertEquals(listOf(location, newer), reviews().entries(null, false).map { it.mark })
        assertEquals(listOf(Review(caption, true)), reviews().entries(Reason.DESCRIPTION, true))
    }

    @Test fun inaccessibleMarksStayOnTv() = runBlocking {
        source.denied += "p"
        val other = caption.copy(photo = PhotoId(source.id.copy(account = "other"), "q"))
        val otherDrive = caption.copy(photo = PhotoId(source.id.copy(library = "other"), "q"))
        assertEquals(Delivery(0, 0, 3), reviews().receive(listOf(caption, other, otherDrive)) { fail() })
        assertTrue(reviews().entries(null, false).isEmpty())
    }

    @Test fun earlierPhotoMovedDuringImportStaysOnTheTv() = runBlocking {
        val next = caption.copy(id = "next", photo = PhotoId(source.id, "q"))
        source.onInspect = { if (it == "q") source.denied += "p" }
        val result = reviews().receive(listOf(caption, next)) { assertEquals(listOf("next"), it) }
        assertEquals(Delivery(1, 1, 1), result)
        assertEquals(listOf(Review(next)), reviews().entries(null, false))
    }

    @Test fun failedLookupDoesNotPretendTheInboxIsEmpty() = runBlocking {
        source.denied += "album"
        val failure = runCatching { reviews().receive(listOf(caption)) { fail() } }.exceptionOrNull()
        assertTrue(failure is IllegalStateException)
    }
}
