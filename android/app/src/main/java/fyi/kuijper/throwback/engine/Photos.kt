package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.player.PhotoKey
import java.time.MonthDay

/** A query over the local catalog. Constructing or combining queries never opens a source. */
class Photos private constructor(
    internal val sources: Set<PhotoSource>,
    private val evaluate: (Map<PhotoSource, PhotoKey>) -> Match,
) {
    internal sealed interface Match {
        data object Excluded : Match
        data class Pending(val source: PhotoSource) : Match
        data class Selected(val source: PhotoSource) : Match
    }

    internal fun match(rows: Map<PhotoSource, PhotoKey>) = evaluate(rows)

    fun between(firstYear: Int, lastYear: Int): Photos {
        require(firstYear <= lastYear)
        return filter { row -> row.year?.let { it in firstYear..lastYear } ?: row.noDate() }
    }

    fun onThisDay(day: MonthDay = MonthDay.now()): Photos {
        val monthDay = day.toString().drop(2)
        return filter { row -> row.taken?.regionMatches(5, monthDay, 0, monthDay.length) ?: row.noDate() }
    }

    private fun PhotoKey.noDate(): Boolean? = if (metadataRead) false else null

    fun folder(path: String): Photos {
        val folder = path.trim('/')
        require(folder.isNotEmpty())
        return filter { "/$folder/" in "/${it.path.trim('/')}/" }
    }

    private fun filter(predicate: (PhotoKey) -> Boolean?) = Photos(sources) { rows ->
        val match = evaluate(rows)
        val source = when (match) {
            is Match.Selected -> match.source
            is Match.Pending -> match.source
            Match.Excluded -> return@Photos match
        }
        when (predicate(rows.getValue(source))) {
            true -> match
            false -> Match.Excluded
            null -> Match.Pending(source)
        }
    }

    operator fun plus(other: Photos) = combine(other) { left, right ->
        when {
            left is Match.Selected -> left
            right is Match.Selected -> right
            left is Match.Pending -> left
            else -> right
        }
    }

    infix fun intersect(other: Photos) = combine(other) { left, right ->
        when {
            left is Match.Excluded || right is Match.Excluded -> Match.Excluded
            right is Match.Pending -> right
            else -> left
        }
    }

    operator fun minus(other: Photos) = combine(other) { left, right ->
        when {
            left is Match.Excluded || right is Match.Selected -> Match.Excluded
            right is Match.Pending -> right
            else -> left
        }
    }

    private fun combine(other: Photos, operation: (Match, Match) -> Match) =
        Photos(sources + other.sources) { rows -> operation(evaluate(rows), other.evaluate(rows)) }

    companion object {
        internal fun from(source: PhotoSource) = Photos(setOf(source)) { rows ->
            if (source in rows) Match.Selected(source) else Match.Excluded
        }
    }
}

fun photosOf(first: Photos, vararg others: Photos) = others.fold(first, Photos::plus)

/** Keep alternate memberships so losing one grant can fall back to another authorized route. */
internal class Selection(private val query: Photos) {
    data class Member(val source: PhotoSource, val key: PhotoKey)
    // A single selected folder needs no per-photo map of alternate memberships.
    private val candidates = if (query.sources.size > 1) mutableMapOf<String, MutableMap<PhotoSource, PhotoKey>>() else null
    private val selected = mutableMapOf<String, Member>()
    val pending = linkedMapOf<String, Member>()

    operator fun get(id: String) = selected[id]

    fun items(source: PhotoSource) = candidates?.values?.mapNotNull { it[source]?.id }.orEmpty()

    fun update(source: PhotoSource, rows: List<PhotoKey>, removed: List<String>): Pair<List<PhotoKey>, List<String>> {
        val changed = mutableListOf<PhotoKey>()
        val gone = mutableListOf<String>()
        fun change(item: String, key: PhotoKey?) {
            val id = source.id.prefix + item
            val memberships = if (candidates == null) {
                if (key == null) emptyMap() else mapOf(source to key)
            } else {
                val rowsBySource = candidates.getOrPut(id) { mutableMapOf() }
                if (key == null) rowsBySource.remove(source) else rowsBySource[source] = key
                if (rowsBySource.isEmpty()) candidates.remove(id)
                rowsBySource
            }
            pending.remove(id)
            val previous = selected[id]
            when (val result = query.match(memberships)) {
                is Photos.Match.Selected -> {
                    val member = Member(result.source, memberships.getValue(result.source))
                    selected[id] = member
                    if (previous != member || result.source == source) changed += member.key.copy(id = id)
                    return
                }
                is Photos.Match.Pending -> pending[id] = Member(result.source, memberships.getValue(result.source))
                Photos.Match.Excluded -> Unit
            }
            if (selected.remove(id) != null) gone += id
        }
        removed.forEach { change(it, null) }
        rows.forEach { change(it.id, it) }
        return changed to gone
    }
}
