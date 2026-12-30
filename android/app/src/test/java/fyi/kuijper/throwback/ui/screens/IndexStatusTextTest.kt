package fyi.kuijper.throwback.ui.screens

import fyi.kuijper.throwback.Errors
import fyi.kuijper.throwback.engine.Failure
import fyi.kuijper.throwback.engine.IndexPhase
import fyi.kuijper.throwback.engine.Progress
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
        assertNull(text.third)
        assertNull(text.bar)
        assertEquals("Foto-index", text.status.title)
    }

    @Test fun successfulCheckShowsLocalCountAndGpsCoverage() {
        val text = indexStatusText(idle.copy(indexed = 1234, located = 480, geocoded = 312, lastCheckedAt = last))
        assertEquals("Index bijgewerkt", text.status.title)
        assertEquals("1.234 foto’s", text.second?.title)
        assertEquals("312 van 480 foto’s met gps", text.third?.detail)
        assertEquals("0 van 1 foto met gps", indexStatusText(idle.copy(located = 1)).third?.detail)
        assertNull(text.bar)
    }

    @Test fun onlyASeriesOfFailedReadsWarnsAboutMissingCaptions() {
        val state = idle.copy(indexed = 1234, located = 480, geocoded = 312, lastCheckedAt = last)
        assertEquals(indexStatusText(state), indexStatusText(state, unreadable = 4))
        val text = indexStatusText(state, unreadable = 5)
        assertEquals("Index bijgewerkt", text.status.title)
        assertEquals(IndexIcon.Error, text.third?.icon)
        assertEquals("Fotogegevens lezen lukt niet", text.third?.title)
    }

    @Test fun currentFolderAndProcessedCountDoNotImplyATotal() {
        val scan = idle.copy(phase = IndexPhase.Scanning("Vakantie/Texel", 120), indexed = 480)
        val text = indexStatusText(scan)
        assertEquals("120 foto’s verwerkt", text.status.detail)
        assertEquals("Vakantie › Texel", text.second?.detail)
        assertEquals(IndexBar.Moving, text.bar)
        val root = indexStatusText(scan.copy(phase = IndexPhase.Scanning("", 1)))
        assertEquals("Gekozen fotomap", root.second?.detail)
        assertEquals("1 foto verwerkt", root.status.detail)
    }

    @Test fun everyPercentageNamesItsOwnDenominator() {
        fun check(phase: IndexPhase, detail: String, percent: Int) {
            val text = indexStatusText(idle.copy(phase = phase, indexed = 780))
            assertEquals(detail, text.status.detail)
            assertEquals(percent, (text.bar as IndexBar.Measured).percent)
        }
        check(IndexPhase.Rescanning("", Progress(3, 4)), "3 van 4 bekende foto’s teruggevonden", 75)
        check(IndexPhase.ProcessingChanges(Progress(120, 200)), "120 van 200 bestanden gecontroleerd", 60)
        check(IndexPhase.ResolvingPlaces(Progress(6, 8)), "6 van 8 locaties verwerkt", 75)
        check(IndexPhase.ProcessingChanges(Progress(999, 1000)), "999 van 1.000 bestanden gecontroleerd", 99)
        for (phase in listOf(IndexPhase.CheckingChanges, IndexPhase.Finishing)) {
            assertEquals(IndexBar.Moving, indexStatusText(idle.copy(phase = phase)).bar)
        }
    }

    @Test fun invalidOrFinishedWorkCannotBePresentedAsAnActivePercentage() {
        for ((done, total) in listOf(0 to 0, -1 to 5, 5 to 5, 6 to 5)) {
            assertThrows(IllegalArgumentException::class.java) { Progress(done, total) }
        }
    }

    @Test fun failedUpdateKeepsLastSuccessAndIndexedCount() {
        val failure = IndexPhase.Failed(IOException("private url"))
        val text = indexStatusText(idle.copy(phase = failure, indexed = 480, lastCheckedAt = last))
        assertEquals("Bijwerken mislukt", text.status.title)
        assertEquals("Geen verbinding. We proberen het opnieuw.", text.status.detail)
        assertEquals("480 foto’s", text.second?.title)
        assertEquals(checkedAt(last), text.third?.detail)
        assertNull(text.bar)
    }

    @Test fun missingFolderDoesNotImplyAnEmptyIndex() {
        val missing = SourceFailure(Failure.Missing)
        val phase = IndexPhase.Failed(missing, rootMissing = true)
        val text = indexStatusText(idle.copy(phase = phase, lastCheckedAt = last))
        assertEquals(Errors.message(missing), text.status.detail)
        assertEquals(checkedAt(last), text.second?.detail)
        assertNull(text.third)
        assertNull(indexStatusText(idle.copy(phase = phase)).second)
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
