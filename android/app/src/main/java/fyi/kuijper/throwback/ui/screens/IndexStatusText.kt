package fyi.kuijper.throwback.ui.screens

import fyi.kuijper.throwback.Errors
import fyi.kuijper.throwback.core.AppLocale
import fyi.kuijper.throwback.engine.SourceStatus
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

internal data class StatusLine(val title: String, val detail: String? = null)

internal data class IndexStatusText(val status: StatusLine, val count: StatusLine?, val places: StatusLine?)

// A previous scan's size is never a denominator for a running crawl.
internal fun indexStatusText(state: SourceStatus): IndexStatusText {
    val last = state.lastCheckedAt?.let { checkedAt(it) }
    if (state.failure != null) {
        val message = Errors.message(state.failure)
        val checked = last?.let { "Laatste controle · $it" }
        val detail = if (state.rootMissing && checked != null) "$message\n$checked" else message
        val count = if (state.rootMissing) null else StatusLine(photos(state.indexed), checked)
        return IndexStatusText(StatusLine("Bijwerken mislukt", detail), count, null)
    }
    val status = when {
        state.scanningFolder != null -> StatusLine(
            "Bezig met indexeren",
            state.scanningFolder.takeIf { it.isNotBlank() }?.let(::breadcrumb) ?: "Je kunt al foto’s bekijken.",
        )
        state.syncing -> StatusLine("Index bijwerken…", last?.let { "Laatste controle · $it" })
        last != null -> StatusLine("Index bijgewerkt", last)
        else -> StatusLine("Foto-index")
    }
    val count = if (state.syncing && state.processed > 0) "${photos(state.processed)} verwerkt" else photos(state.indexed)
    val places = if (state.located > 0) {
        StatusLine("Plaatsnaam gevonden", "Bij ${fmt(state.geocoded)} van ${photos(state.located)} met gps")
    } else null
    return IndexStatusText(status, StatusLine(count, "Inclusief submappen"), places)
}
