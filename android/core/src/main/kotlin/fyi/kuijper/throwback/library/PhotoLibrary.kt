package fyi.kuijper.throwback.library

import fyi.kuijper.throwback.engine.PhotoUnavailable
import java.time.MonthDay

private val yearPattern = Regex("(?:19|20)[0-9]{2}")
fun folderYear(name: String): Int? = yearPattern.matchEntire(name.trim())?.value?.toInt()

/** A year inferred from a folder can answer a year filter, never a day filter. */
data class Capture(val taken: String?, val year: Int?, val inspected: Boolean) {
    fun between(years: IntRange): Boolean? = year?.let(years::contains) ?: missing()
    fun onDay(day: MonthDay): Boolean? = taken?.regionMatches(5, day.toString(), 2, 5) ?: missing()
    private fun missing(): Boolean? = if (inspected) false else null
}

enum class Presence { PRESENT, MISSING, UNKNOWN }

data class Photo(val details: PhotoDetails, val embedded: EmbeddedMetadata?) {
    val description get() = details.description ?: embedded?.caption

    fun presence(field: Reason): Presence {
        val present = when (field) {
            Reason.DESCRIPTION -> description != null
            Reason.DATE -> embedded?.original != null
            Reason.LOCATION -> return when (embedded?.located) {
                true -> Presence.PRESENT
                false -> Presence.MISSING
                null -> Presence.UNKNOWN
            }
            Reason.ORIENTATION -> embedded?.orientation != null
            Reason.GENERAL -> error("General is not a metadata field")
        }
        return when {
            present -> Presence.PRESENT
            embedded?.complete == true -> Presence.MISSING
            else -> Presence.UNKNOWN
        }
    }
}

/** Remaining work for a bounded traversal. Only the server holds provider IDs and cursors. */
class Browse internal constructor(
    internal val folders: List<Entry>,
    internal val entries: List<Entry> = emptyList(),
    internal val cursor: String? = null,
)

data class Results<T>(val items: List<T>, val more: Browse?)

/** Only ever searches one authenticated grant. The TV can keep its own incremental index. */
class PhotoLibrary(val source: LibrarySource) {
    fun start(folder: String = source.root, year: Int? = null) = Browse(listOf(Entry(folder, "", true, year)))

    suspend fun get(ref: PhotoRef): Photo {
        val details = inspect(ref.photo.item)
        check(details.ref == ref)
        val photo = describe(details)
        source.verify(ref)
        return photo
    }

    private suspend fun inspect(item: String) = source.inspect(item).also {
        check(it.ref.photo == PhotoId(source.id, item))
    }

    private suspend fun describe(details: PhotoDetails): Photo {
        val embedded = if (details.jpeg && details.size > 0) {
            val bytes = source.read(details.ref, 1024 * 1024)
            if (bytes.size.toLong() == details.size && !JpegSegments.hasImageEnd(bytes)) null
            else ExifCaption.read(bytes)
        } else null
        return Photo(details, embedded)
    }

    suspend fun collections(position: Browse, limit: Int, search: String = "", year: Int? = null): Results<Entry> =
        page(position, limit) { entry ->
            if (entry.folder && (year == null || year == entry.year) && entry.name.contains(search, ignoreCase = true)) {
                entry
            } else null
        }.also { result -> result.items.forEach { source.verifyFolder(it.id) } }

    suspend fun photos(
        position: Browse, limit: Int, missing: Reason? = null, years: IntRange? = null, day: MonthDay? = null,
    ): Results<Photo> = page(position, limit) { entry ->
        if (entry.folder) return@page null
        val photo = try {
            val details = inspect(entry.id)
            if (missing == Reason.DESCRIPTION && details.description != null) return@page null
            describe(details)
        } catch (_: PhotoUnavailable) {
            // One photo that left the folder since its listing must not block the rest of the page.
            return@page null
        }
        val taken = photo.embedded?.original
        val inspected = photo.embedded?.complete == true
        val date = Capture(taken, taken?.take(4)?.toIntOrNull() ?: entry.year?.takeIf { inspected }, inspected)
        photo.takeIf {
            (missing == null || photo.presence(missing) == Presence.MISSING) &&
                (years == null || date.between(years) == true) && (day == null || date.onDay(day) == true)
        }
    }.also { result -> result.items.forEach { source.verify(it.details.ref) } }

    // One listing or one buffered page and at most 25 candidates, even when there are no matches.
    private suspend fun <T> page(position: Browse, limit: Int, select: suspend (Entry) -> T?): Results<T> {
        require(limit in 1..25)
        val folders = position.folders.toMutableList()
        val folder = folders.first().id
        val page = if (position.entries.isEmpty()) source.list(folder, position.cursor) else {
            source.verifyFolder(folder)
            Page(position.entries, position.cursor)
        }
        val items = mutableListOf<T>()
        var count = 0
        while (count < minOf(25, page.entries.size)) {
            val raw = page.entries[count++]
            val entry = raw.copy(year = folders.first().year ?: raw.year ?: if (raw.folder) folderYear(raw.name) else null)
            if (entry.folder) folders.add(entry)
            select(entry)?.let(items::add)
            if (items.size == limit) break
        }
        val remaining = page.entries.drop(count)
        if (remaining.isEmpty() && page.next == null) folders.removeAt(0)
        source.verifyFolder(folder)
        val next = if (folders.isEmpty()) null else Browse(folders, remaining, page.next)
        return Results(items, next)
    }
}
