package fyi.kuijper.throwback.ui.screens

import fyi.kuijper.throwback.Errors
import fyi.kuijper.throwback.engine.Failure
import fyi.kuijper.throwback.engine.SourceFailure
import fyi.kuijper.throwback.engine.SourceStatus
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

class IndexStatusTextTest {
    private val idle = SourceStatus()
    private val last = Instant.parse("2026-03-22T23:10:00Z").toEpochMilli()

    @Test fun noInventedSuccessfulCheckOrGpsCount() {
        val text = indexStatusText(idle)
        assertNull(text.status.detail)
        assertNull(text.places)
        assertEquals("Foto-index", text.status.title)
    }

    @Test fun successfulCheckShowsLocalCountAndGpsCoverage() {
        val text = indexStatusText(idle.copy(indexed = 1234, located = 480, geocoded = 312, lastCheckedAt = last))
        assertEquals("Index bijgewerkt", text.status.title)
        assertEquals("1.234 foto’s", text.count?.title)
        assertEquals("Bij 312 van 480 foto’s met gps", text.places?.detail)
    }

    @Test fun progressIsNeverDividedByAPreviousScanSize() {
        val scan = idle.copy(syncing = true, scanningFolder = "Vakantie/Texel", indexed = 480, processed = 120)
        val text = indexStatusText(scan)
        assertEquals("120 foto’s verwerkt", text.count?.title)
        assertEquals("Vakantie › Texel", text.status.detail)
        assertEquals("1 foto verwerkt", indexStatusText(scan.copy(processed = 1)).count?.title)
        assertEquals("Index bijwerken…", indexStatusText(idle.copy(syncing = true)).status.title)
    }

    @Test fun failedUpdateKeepsLastSuccessAndIndexedCount() {
        val offline = IOException("private response")
        val text = indexStatusText(idle.copy(indexed = 480, processed = 25, failure = offline, lastCheckedAt = last))
        assertEquals(StatusLine("Bijwerken mislukt", Errors.message(offline)), text.status)
        assertEquals("480 foto’s", text.count?.title)
        assertTrue(text.count?.detail.orEmpty().contains(checkedAt(last)))
    }

    @Test fun missingFolderDoesNotImplyAnEmptyIndex() {
        val missing = SourceFailure(Failure.Missing)
        val text = indexStatusText(idle.copy(rootMissing = true, failure = missing, lastCheckedAt = last))
        assertNull(text.count)
        assertTrue(text.status.detail.orEmpty().contains(Errors.message(missing)))
        assertTrue(text.status.detail.orEmpty().contains(checkedAt(last)))
    }

    @Test fun checkTimeUsesTheTvTimeZoneAndLocalDay() {
        val zone = ZoneId.of("Europe/Amsterdam")
        val today = LocalDate.of(2026, 3, 23)
        assertEquals("Vandaag om 00:10", checkedAt(last, zone, today))
        assertEquals("Gisteren om 00:10", checkedAt(last, zone, today.plusDays(1)))
        assertTrue(checkedAt(last, zone, today.plusDays(2)).endsWith("2026 om 00:10"))
    }

    @Test fun loginGroupingPreservesProviderSeparatorsAndEveryCharacter() {
        assertEquals("B7K\u2009H4N\u2009PLR", displayCode("B7KH4NPLR"))
        assertEquals("ABCD-EFGH", displayCode("ABCD-EFGH"))
    }
}
