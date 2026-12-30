package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.library.Capture
import fyi.kuijper.throwback.player.PhotoKey
import java.time.MonthDay

/** A query over the local catalog. Constructing or combining queries never opens a source. */
class Photos private constructor(
    internal val sources: Set<PhotoSource>,
    internal val exclusions: Set<PhotoSource> = emptySet(),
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
        val years = firstYear..lastYear
        return filter { it.date().between(years) }
    }

    fun onThisDay(day: MonthDay = MonthDay.now()) = filter { it.date().onDay(day) }

    private fun PhotoKey.date() = Capture(taken, year, metadataRead)

    fun folder(path: String): Photos {
        val folder = path.trim('/')
        require(folder.isNotEmpty())
        return filter { "/$folder/" in "/${it.path.trim('/')}/" }
    }

    private fun filter(predicate: (PhotoKey) -> Boolean?) = Photos(sources, exclusions) { rows ->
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

    operator fun plus(other: Photos) = combine(other) { left, right, rows ->
        when {
            left is Match.Selected && right is Match.Selected -> preferKnownDate(left, right, rows)
            left is Match.Selected -> left
            right is Match.Selected -> right
            left is Match.Pending -> left
            else -> right
        }
    }

    private fun preferKnownDate(
        left: Match.Selected, right: Match.Selected, rows: Map<PhotoSource, PhotoKey>,
    ): Match.Selected {
        val a = rows.getValue(left.source)
        val b = rows.getValue(right.source)
        return if (a.version != null && a.version == b.version && b.dateQuality > a.dateQuality) right else left
    }

    private val PhotoKey.dateQuality: Int get() = when {
        taken != null -> 3
        year != null -> 2
        metadataRead -> 1
        else -> 0
    }

    infix fun intersect(other: Photos) = combine(other) { left, right, rows ->
        when {
            left is Match.Selected && right is Match.Selected -> preferKnownDate(left, right, rows)
            left is Match.Excluded || right is Match.Excluded -> Match.Excluded
            right is Match.Pending -> right
            else -> left
        }
    }

    operator fun minus(other: Photos): Photos {
        // Only a separate selection on the same library can hide an as-yet unindexed membership.
        val relevant = other.sources.filterTo(linkedSetOf()) { right -> sources.any { it.id == right.id } }
        if (relevant.isEmpty()) return this
        val separate = relevant.filter { right -> sources.any { it.id == right.id && it != right } }
        return Photos(sources + relevant, exclusions + separate) { rows ->
            val left = evaluate(rows)
            val right = other.evaluate(rows)
            when {
                left is Match.Excluded || right is Match.Selected -> Match.Excluded
                separate.any { source ->
                    source !in rows && rows.keys.any { it.id == source.id } && source.status.value.lastCheckedAt == null
                } -> Match.Excluded
                right is Match.Pending -> right
                else -> left
            }
        }
    }

    private fun combine(
        other: Photos,
        operation: (Match, Match, Map<PhotoSource, PhotoKey>) -> Match,
    ) = Photos(sources + other.sources, exclusions + other.exclusions) { rows ->
        operation(evaluate(rows), other.evaluate(rows), rows)
    }

    companion object {
        internal fun from(source: PhotoSource) = Photos(setOf(source)) { rows ->
            if (source in rows) Match.Selected(source) else Match.Excluded
        }
    }
}

fun photosOf(first: Photos, vararg others: Photos) = others.fold(first, Photos::plus)

/** Keep alternate memberships so losing one grant can fall back to another authorized route. */
internal class Selection(val query: Photos) {
    data class Member(val source: PhotoSource, val key: PhotoKey)
    // A single selected folder needs no per-photo map of alternate memberships.
    private val candidates = if (query.sources.size > 1) mutableMapOf<String, MutableMap<PhotoSource, PhotoKey>>() else null
    private val selected = mutableMapOf<String, Member>()
    val pending = linkedMapOf<String, Member>()

    operator fun get(id: String) = selected[id]

    fun source(scopeId: String) = query.sources.firstOrNull { it.scopeId == scopeId }

    /** Overlapping grants must settle before emitting the initial playlist. */
    suspend fun initialKeys(load: suspend (String) -> List<PhotoKey>): List<PhotoKey> {
        for (source in query.sources) {
            for (key in load(source.scopeId)) put(source, source.id.prefix + key.id, key)
        }
        return selected.map { (id, member) -> member.key.copy(id = id) }
    }

    /** Select one photo ahead of the full list. Several libraries must settle their overlap first. */
    suspend fun opening(load: suspend (String) -> PhotoKey?): String? {
        val source = query.sources.singleOrNull() ?: return null
        val key = load(source.scopeId) ?: return null
        val id = source.id.prefix + key.id
        put(source, id, key)
        return id.takeIf { it in selected }
    }

    fun items(source: PhotoSource) = candidates?.values?.mapNotNull { it[source]?.id }.orEmpty()

    fun update(source: PhotoSource, rows: List<PhotoKey>, removed: List<String>): Pair<List<PhotoKey>, List<String>> {
        val changed = mutableListOf<PhotoKey>()
        val gone = mutableListOf<String>()
        fun change(item: String, key: PhotoKey?) {
            val id = source.id.prefix + item
            val previous = selected[id]
            put(source, id, key)
            val member = selected[id]
            // A same-source update can change a caption without changing its ordering key.
            if (member == null) {
                if (previous != null) gone += id
            } else if (previous != member || member.source == source) {
                changed += member.key.copy(id = id)
            }
        }
        removed.forEach { change(it, null) }
        rows.forEach { change(it.id, it) }
        return changed to gone
    }

    private fun put(source: PhotoSource, id: String, key: PhotoKey?) {
        val memberships = if (candidates == null) {
            if (key == null) emptyMap() else mapOf(source to key)
        } else {
            val rows = candidates.getOrPut(id) { mutableMapOf() }
            if (key == null) rows.remove(source) else rows[source] = key
            if (rows.isEmpty()) candidates.remove(id)
            rows
        }
        pending.remove(id)
        when (val match = query.match(memberships)) {
            is Photos.Match.Selected -> {
                selected[id] = Member(match.source, memberships.getValue(match.source))
                return
            }
            is Photos.Match.Pending -> pending[id] = Member(match.source, memberships.getValue(match.source))
            Photos.Match.Excluded -> Unit
        }
        selected.remove(id)
    }
}
