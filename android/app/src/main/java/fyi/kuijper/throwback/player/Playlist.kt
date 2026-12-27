package fyi.kuijper.throwback.player

import kotlin.random.Random

/** Playback cursor. A window predicts real steps until the library changes. */
sealed interface Playlist {
    val current: String?
    fun next(): String?
    fun previous(): String?
    fun window(ahead: Int, behind: Int): List<String>
    fun remove(ids: List<String>)
}

internal class LinearPlaylist(ids: List<String>, startAt: String? = null) : Playlist {
    private var order = ids.distinct()
    private var index = order.indexOf(startAt).coerceAtLeast(0)
    // Oldest first, ending with the current photo. A date learned during display re-sorts the list,
    // so the position alone cannot tell which photos are still due in this pass.
    private val shown = LinkedHashSet<String>()
    override val current get() = order.getOrNull(index)

    init {
        current?.let(shown::add)
    }

    /** Apply a new order around the current photo without repeating the rest of this pass. */
    fun reorder(ids: List<String>) {
        val id = current
        order = ids.distinct()
        show(id ?: order.firstOrNull())
    }

    private fun show(id: String?): String? {
        index = order.indexOf(id).coerceAtLeast(0)
        if (id != null) {
            shown.remove(id)
            shown.add(id)
        }
        return current
    }

    override fun remove(ids: List<String>) {
        val gone = ids.toHashSet()
        if (current !in gone) {
            index -= (0 until index).count { order[it] in gone }
            order = order - gone
            shown.removeAll(gone)
            return
        }
        val next = upcoming().firstOrNull { it !in gone }
        order = order - gone
        shown.removeAll(gone)
        show(next)
    }

    /** What is left of this pass, followed by the next one. */
    private fun upcoming() = sequence {
        var last = index
        for (i in 1 until order.size) {
            val at = (index + i) % order.size
            if (order[at] !in shown) {
                yield(order[at])
                last = at
            }
        }
        for (i in 1..order.size) yield(order[(last + i) % order.size])
    }

    /** What was really shown in this pass, followed by the photos before it. */
    private fun earlier() = sequence {
        val history = shown.toList()
        yieldAll(history.dropLast(1).asReversed())
        val first = order.indexOf(history.firstOrNull())
        for (i in 1..order.size) yield(order[(first - i + order.size) % order.size])
    }

    override fun next(): String? {
        val id = upcoming().firstOrNull() ?: return null
        if (id in shown) shown.clear()
        return show(id)
    }

    override fun previous(): String? {
        val id = earlier().firstOrNull() ?: return null
        shown.remove(current)
        return show(id)
    }

    override fun window(ahead: Int, behind: Int): List<String> = buildSet<String> {
        addAll(upcoming().take(ahead))
        addAll(earlier().take(behind))
        remove(current)
    }.toList()
}

/**
 * Each ID belongs to one round. Only next() can open a new round. Prefetch reserves
 * unplayed IDs, which go back in the draw when another event arrives during indexing.
 */
internal class ShufflePlaylist(
    ids: Collection<String>,
    private val random: Random,
    private val folderOf: (String) -> String?,
    startAt: String? = null,
    private val priorityOf: (String) -> Int = { 0 },
) : Playlist {
    private val library = LinkedHashSet(ids)
    // Each rank uses the same folder balancing. A normal round has a single rank.
    private val remaining = sortedMapOf<Int, MutableMap<String?, MutableList<String>>>()
    private val upcoming = ArrayDeque<String>()
    private val history = ArrayDeque<String>()
    private var position = -1
    // The last run can be longer than the history retained for the Back button.
    private var lastRun = 1

    override val current get() = history.getOrNull(position)

    val size get() = library.size

    init {
        if (startAt != null && startAt in library) {
            for (id in library) if (id != startAt) add(id)
            history.add(startAt)
            position = 0
        } else {
            next()
        }
    }

    private fun add(id: String) {
        val folders = remaining.getOrPut(priorityOf(id)) { linkedMapOf() }
        folders.getOrPut(folderOf(id)) { ArrayList() }.add(id)
    }

    fun append(ids: List<String>) {
        if (ids.isEmpty()) return
        val before = size
        for (id in ids) if (library.add(id)) add(id)
        if (size == before) return
        while (upcoming.isNotEmpty()) add(upcoming.removeFirst())
        if (current == null) next()
    }

    /** Re-group only unplayed photos after moves or deletions. */
    fun regroup() {
        val pending = remaining.values.flatMap { it.values }
        remaining.clear()
        for (group in pending) for (id in group) if (id in library) add(id)
        while (upcoming.isNotEmpty()) {
            val id = upcoming.removeFirst()
            if (id in library) add(id)
        }
        val last = history.lastOrNull() ?: return
        lastRun = 1
        while (lastRun < history.size && folderOf(history[history.lastIndex - lastRun]) == folderOf(last)) lastRun++
    }

    override fun remove(ids: List<String>) {
        val gone = ids.toHashSet()
        if (!library.removeAll(gone)) return
        // The same photo may occur in multiple rounds. Preserve this occurrence.
        position -= (0 until position).count { history[it] in gone }
        history.removeAll(gone)
        regroup()
        if (position == history.size) {
            position--
            next()
        }
    }

    override fun next(): String? {
        if (library.isEmpty()) return null
        if (position == history.lastIndex) {
            if (upcoming.isEmpty() && remaining.isEmpty()) library.forEach(::add)
            val id = upcoming.removeFirstOrNull() ?: draw()
            lastRun = if (history.lastOrNull()?.let { folderOf(it) == folderOf(id) } == true) lastRun + 1 else 1
            history.addLast(id)
            if (history.size > MAX_HISTORY) history.removeFirst()
            position = history.lastIndex
        } else {
            position++
        }
        return current
    }

    override fun previous(): String? {
        if (position > 0) position--
        return current
    }

    override fun window(ahead: Int, behind: Int): List<String> {
        val replay = minOf(ahead, history.lastIndex - position)
        val needed = ahead - replay
        while (upcoming.size < needed && remaining.isNotEmpty()) upcoming.addLast(draw())
        return buildSet<String> {
            for (i in 1..replay) add(history[position + i])
            for (i in 0 until minOf(needed, upcoming.size)) add(upcoming[i])
            for (i in 1..minOf(position, behind)) add(history[position - i])
            remove(current)
        }.toList()
    }

    private fun recent(offset: Int): String? =
        if (offset < upcoming.size) upcoming[upcoming.lastIndex - offset]
        else history.getOrNull(history.lastIndex - (offset - upcoming.size))

    private fun draw(): String {
        val rank = remaining.lastKey()
        val folders = remaining.getValue(rank)
        val key = chooseFolder(folders)
        val photos = folders.getValue(key)
        var i = random.nextInt(photos.size)
        if (photos.size > 1 && photos[i] == recent(0)) {
            i = (i + 1 + random.nextInt(photos.size - 1)) % photos.size
        }
        val id = photos[i]
        photos[i] = photos.last()
        photos.removeAt(photos.lastIndex)
        if (photos.isEmpty()) folders.remove(key)
        if (folders.isEmpty()) remaining.remove(rank)
        return id
    }

    private fun chooseFolder(remaining: Map<String?, List<String>>): String? {
        if (remaining.size == 1) return remaining.keys.first()
        val largest = remaining.maxBy { it.value.size }
        val count = largest.value.size
        val total = remaining.values.sumOf { it.size }
        val others = total - count

        // After the next separator, the other photos allow 'others' more runs.
        // Fill this run until the remaining photos can fit in runs of the same length.
        if (count > others) {
            var run = if (history.lastOrNull()?.let { folderOf(it) == largest.key } == true) lastRun else 0
            for (id in upcoming) run = if (folderOf(id) == largest.key) run + 1 else 0
            if (run.toLong() * others < count) return largest.key
        }

        // Scale the gap to the remaining mix. At least one folder is always eligible.
        val gap = (total / count - 1).coerceIn(1, MAX_GAP)
        val blocked = buildSet {
            for (i in 0 until gap) recent(i)?.let { add(folderOf(it)) }
        }
        var ticket = random.nextInt(total - blocked.sumOf { remaining[it]?.size ?: 0 })
        for ((key, photos) in remaining) {
            if (key in blocked) continue
            ticket -= photos.size
            if (ticket < 0) return key
        }
        error("No eligible folder")
    }

    private companion object {
        const val MAX_HISTORY = 1000
        const val MAX_GAP = 8
    }
}
