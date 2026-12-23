package fyi.kuijper.throwback.library

import java.time.MonthDay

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
    internal val folders: List<String>,
    internal val entries: List<Entry> = emptyList(),
    internal val cursor: String? = null,
    internal val recursive: Boolean = true,
)

data class Results<T>(val items: List<T>, val more: Browse?)

/** Only ever searches one authenticated grant. The TV can keep its own incremental index. */
class PhotoLibrary(val source: LibrarySource) {
    fun start(folder: String = source.root, recursive: Boolean = true) = Browse(listOf(folder), recursive = recursive)

    suspend fun get(item: String): Photo {
        val details = source.inspect(item)
        check(details.ref.photo == PhotoId(source.id, item))
        val embedded = if (details.jpeg) ExifCaption.read(source.read(details.ref, 1024 * 1024)) else null
        source.verify(details.ref)
        return Photo(details, embedded)
    }

    suspend fun collections(position: Browse, limit: Int, search: String = ""): Results<Entry> =
        page(position, limit) { entry ->
            if (entry.folder && entry.name.contains(search, ignoreCase = true)) {
                source.verifyFolder(entry.id)
                entry
            } else null
        }

    suspend fun photos(
        position: Browse, limit: Int, missing: Reason? = null, years: IntRange? = null, day: MonthDay? = null,
    ): Results<Photo> = page(position, limit) { entry ->
        if (entry.folder) return@page null
        val photo = get(entry.id)
        val taken = photo.embedded?.original
        val date = Capture(taken, taken?.take(4)?.toIntOrNull(), photo.embedded?.complete == true)
        photo.takeIf {
            (missing == null || photo.presence(missing) == Presence.MISSING) &&
                (years == null || date.between(years) == true) && (day == null || date.onDay(day) == true)
        }
    }

    // One listing or one buffered page and at most 25 candidates, even when there are no matches.
    private suspend fun <T> page(position: Browse, limit: Int, select: suspend (Entry) -> T?): Results<T> {
        require(limit in 1..25)
        val folders = position.folders.toMutableList()
        val folder = folders.first()
        source.verifyFolder(folder)
        val page = if (position.entries.isEmpty()) source.list(folder, position.cursor)
            else Page(position.entries, position.cursor)
        val items = mutableListOf<T>()
        var count = 0
        while (count < minOf(25, page.entries.size)) {
            val entry = page.entries[count++]
            if (entry.folder && position.recursive) folders.add(entry.id)
            select(entry)?.let(items::add)
            if (items.size == limit) break
        }
        val remaining = page.entries.drop(count)
        if (remaining.isEmpty() && page.next == null) folders.removeAt(0)
        source.verifyFolder(folder)
        val next = if (folders.isEmpty()) null else Browse(folders, remaining, page.next, position.recursive)
        return Results(items, next)
    }
}
