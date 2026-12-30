package fyi.kuijper.throwback.player

import fyi.kuijper.throwback.db.PhotoRow
import kotlin.random.Random

/** Only the fields required to order a library. Captions, GPS and labels stay in Room. */
data class PhotoKey(
    val id: String, val path: String, val year: Int?, val taken: String?, val name: String,
    val version: String? = null, val metadataRead: Boolean = false, val hasDescription: Boolean = false,
) {
    // Count what the TV can actually show. A confirmed year is less precise than a date.
    internal val metadataScore: Int get() = (if (hasDescription) 2 else 0) + when {
        taken != null -> 2
        year != null -> 1
        else -> 0
    }
}

fun PhotoRow.key() = PhotoKey(id, path, year, taken, name, version, metadataRead, !description.isNullOrBlank())

private val chronological = compareBy<PhotoKey>(
    { it.year ?: Int.MAX_VALUE }, { it.taken ?: "9999" }, { it.name }, { it.id },
)

/** Keeps both ordering modes in sync with the same stream of index changes. */
class PhotoOrder(
    initial: List<PhotoKey>, shuffle: Boolean, private val random: Random = Random.Default,
    preferMetadata: Boolean = false, startAt: String? = null,
) {
    var preferMetadata = preferMetadata
        set(value) {
            if (value == field) return
            field = value
            // Return prefetched IDs to the draw without changing the slide, history or round.
            (cursor as? ShufflePlaylist)?.regroup()
        }

    private val photos = initial.associateByTo(LinkedHashMap()) { it.id }
    private var cursor = create(shuffle, startAt)
    private var needsSort = false
    val current get() = cursor.current
    val hasPhotos get() = photos.isNotEmpty()

    val playlist: Playlist
        get() {
            if (needsSort) {
                (cursor as? LinearPlaylist)?.reorder(sorted())
                needsSort = false
            }
            return cursor
        }

    var shuffle: Boolean
        get() = cursor is ShufflePlaylist
        set(value) {
            if (value == shuffle) return
            cursor = create(value, cursor.current)
            needsSort = false
        }

    fun update(upserts: List<PhotoKey>, removed: List<String> = emptyList()) {
        val bag = cursor as? ShufflePlaylist
        val added = mutableListOf<String>()
        var regroup = false
        for (photo in upserts) {
            val old = photos.put(photo.id, photo)
            when {
                bag == null -> needsSort = needsSort || old == null || chronological.compare(old, photo) != 0
                old == null -> added.add(photo.id)
                old.path != photo.path -> regroup = true
                preferMetadata && photo.id != current && old.metadataScore != photo.metadataScore -> regroup = true
            }
        }
        if (regroup) bag?.regroup()
        bag?.append(added)
        if (removed.isNotEmpty()) {
            removed.forEach(photos::remove)
            cursor.remove(removed)
        }
    }

    private fun create(shuffle: Boolean, current: String?): Playlist {
        if (shuffle) return ShufflePlaylist(photos.keys, random, { photos[it]?.path }, current) { id ->
            if (preferMetadata) photos.getValue(id).metadataScore else 0
        }
        return LinearPlaylist(sorted(), current)
    }

    private fun sorted() = photos.values.sortedWith(chronological).map { it.id }
}
