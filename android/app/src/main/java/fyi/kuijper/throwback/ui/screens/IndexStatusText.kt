package fyi.kuijper.throwback.ui.screens

import fyi.kuijper.throwback.Errors
import fyi.kuijper.throwback.core.AppLocale
import fyi.kuijper.throwback.engine.IndexPhase
import fyi.kuijper.throwback.engine.Progress
import fyi.kuijper.throwback.engine.SourceStatus
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private fun fmt(n: Int) = String.format(AppLocale, "%,d", n)
private fun photos(n: Int) = if (n == 1) "1 foto" else "${fmt(n)} foto’s"

internal fun breadcrumb(path: String): String = path.replace("/", " › ")

private val time = DateTimeFormatter.ofPattern("HH:mm", AppLocale)
private val date = DateTimeFormatter.ofPattern("d MMM yyyy", AppLocale)

internal fun checkedAt(millis: Long, zone: ZoneId = ZoneId.systemDefault(), today: LocalDate = LocalDate.now(zone)): String {
    val stamp = Instant.ofEpochMilli(millis).atZone(zone)
    val day = when (stamp.toLocalDate()) {
        today -> "Vandaag"
        today.minusDays(1) -> "Gisteren"
        else -> stamp.format(date)
    }
    return "$day om ${stamp.format(time)}"
}

enum class IndexIcon { Info, Done, Sync, Folder, Photos, Clock, Place, Error }

data class StatusLine(val icon: IndexIcon, val title: String, val detail: String? = null)

sealed interface IndexBar {
    data object Moving : IndexBar
    data class Measured(private val work: Progress) : IndexBar {
        val fraction get() = work.done.toFloat() / work.total
        val percent get() = (100L * work.done / work.total).toInt()
    }
}

data class IndexStatusText(
    val status: StatusLine,
    val second: StatusLine?,
    val third: StatusLine? = null,
    val bar: IndexBar? = null,
)

private const val UNREADABLE_LIMIT = 5

/** A series of failed reads replaces the last line, as the slideshow itself keeps running without captions. */
internal fun indexStatusText(state: SourceStatus, unreadable: Int = 0): IndexStatusText {
    val text = indexStatusText(state)
    if (unreadable < UNREADABLE_LIMIT) return text
    val detail = "De laatste ${fmt(unreadable)} pogingen zijn mislukt. Beschrijving en datum kunnen ontbreken."
    return text.copy(third = StatusLine(IndexIcon.Error, "Fotogegevens lezen lukt niet", detail))
}

private fun indexStatusText(state: SourceStatus): IndexStatusText {
    val last = state.lastCheckedAt?.let { checkedAt(it) }
    val check = last?.let { StatusLine(IndexIcon.Clock, "Laatste controle", it) }
    val library = StatusLine(IndexIcon.Photos, photos(state.indexed), "Inclusief submappen")
    val places = if (state.located > 0) {
        StatusLine(IndexIcon.Place, "Foto’s met plaatsnaam", "${fmt(state.geocoded)} van ${photos(state.located)} met gps")
    } else null
    fun current(path: String) = StatusLine(IndexIcon.Folder, "Huidige map", breadcrumb(path).ifBlank { "Gekozen fotomap" })

    return when (val phase = state.phase) {
        IndexPhase.Idle -> IndexStatusText(
            if (last == null) StatusLine(IndexIcon.Info, "Foto-index")
            else StatusLine(IndexIcon.Done, "Index bijgewerkt", last),
            library, places,
        )
        is IndexPhase.Scanning -> IndexStatusText(
            StatusLine(IndexIcon.Sync, "Foto’s indexeren", "${photos(phase.processed)} verwerkt"),
            current(phase.folder), places, IndexBar.Moving,
        )
        is IndexPhase.Rescanning -> {
            val (found, total) = phase.knownPhotos
            val known = if (total == 1) "1 bekende foto" else "${fmt(total)} bekende foto’s"
            IndexStatusText(
                StatusLine(IndexIcon.Sync, "Opnieuw indexeren", "${fmt(found)} van $known teruggevonden"),
                current(phase.folder), check, IndexBar.Measured(phase.knownPhotos),
            )
        }
        IndexPhase.CheckingChanges -> IndexStatusText(
            StatusLine(IndexIcon.Sync, "OneDrive controleren", "Wijzigingen zoeken…"),
            library, check, IndexBar.Moving,
        )
        is IndexPhase.ProcessingChanges -> {
            val (done, total) = phase.files
            val files = if (total == 1) "1 bestand" else "${fmt(total)} bestanden"
            IndexStatusText(
                StatusLine(IndexIcon.Sync, "Wijzigingen", "${fmt(done)} van $files gecontroleerd"),
                library, check, IndexBar.Measured(phase.files),
            )
        }
        is IndexPhase.ResolvingPlaces -> {
            val (done, total) = phase.locations
            val locations = if (total == 1) "1 locatie" else "${fmt(total)} locaties"
            IndexStatusText(
                StatusLine(IndexIcon.Place, "Plaatsnamen zoeken", "${fmt(done)} van $locations verwerkt"),
                library, places, IndexBar.Measured(phase.locations),
            )
        }
        IndexPhase.Finishing -> IndexStatusText(
            StatusLine(IndexIcon.Sync, "Index afronden…"), library, places, IndexBar.Moving,
        )
        is IndexPhase.Failed -> {
            val detail = if (phase.cause is IOException) "Geen verbinding. We proberen het opnieuw."
                else Errors.message(phase.cause)
            val status = StatusLine(IndexIcon.Error, "Bijwerken mislukt", detail)
            if (phase.rootMissing) IndexStatusText(status, check) else IndexStatusText(status, library, check)
        }
    }
}
