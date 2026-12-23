package fyi.kuijper.throwback.remote

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.EOFException

class ProtocolTest {
    @Test fun preservesExplicitFalseAndDistinguishesOmittedSettings() {
        val change = Command(Action.SETTINGS, SettingsChange(captions = false))
        val data = ByteArrayOutputStream().apply { writeFrame(change) }.toByteArray()
        assertEquals(change, data.inputStream().readFrame<Command>())
        assertThrows(EOFException::class.java) { data.copyOf(data.size - 1).inputStream().readFrame<Command>() }
    }

    @Test fun refusesMalformedOrAmbiguousRequests() {
        listOf(
            """{"action":"SETTINGS"}""",
            """{"action":"SETTINGS","settings":{}}""",
            """{"action":"SETTINGS","settings":{"interval":31}}""",
            """{"action":"SETTINGS","settings":{"interval":2}}""",
            """{"action":"PAUSE","settings":{"interval":3}}""",
            """{"action":"DISCONNECT"}""",
            """{"action":"NEXT","path":"anything"}""",
        ).forEach { invalid ->
            assertThrows(IllegalArgumentException::class.java) {
                Json.decodeFromString<Command>(invalid)
            }
        }
    }

    @Test fun largeIndexPagesFitTheSocketAndRetainTheContinuation() {
        val text = "a\u0001☀".repeat(300)
        val rows = List(25) { i -> IndexedPhoto("id$i", "scan.jpg", "/Texel", "v1",
            null, null, null, null, text, "provider", text, false, false, false) }
        val page = IndexPage.bounded(true, IndexSummary(25, 25, 0, 25, 0), rows, 25)
        assertTrue(page.photos.size in 1 until rows.size)
        assertEquals(page.photos.last().id, page.nextAfter)
        val data = ByteArrayOutputStream().apply { writeFrame(Reply(index = page)) }.toByteArray()
        assertEquals(page, data.inputStream().readFrame<Reply>().index)
        assertThrows(IllegalArgumentException::class.java) { Command(Action.STATUS, index = IndexQuery()) }
        assertThrows(IllegalArgumentException::class.java) { Command(Action.PHOTO_INDEX) }
        assertThrows(IllegalArgumentException::class.java) { IndexQuery(filter = "unrestricted") }
    }

    @Test fun statusAndFailureAreMutuallyExclusive() {
        val status = TvStatus("1.2.3", Screen.SHOW, true, false, 12, TvSettings(10, false, true))
        val data = ByteArrayOutputStream().apply { writeFrame(Reply(status)) }.toByteArray()
        assertEquals(status, data.inputStream().readFrame<Reply>().status)
        assertThrows(IllegalArgumentException::class.java) { Reply() }
        assertThrows(IllegalArgumentException::class.java) { Reply(status, "error") }
    }
}
