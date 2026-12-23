package fyi.kuijper.throwback.player

import fyi.kuijper.throwback.db.PhotoRow
import kotlin.random.Random

/** Only the fields required to order a library. Captions, GPS and labels stay in Room. */
data class PhotoKey(
    val id: String, val path: String, val year: Int?, val taken: String?, val name: String,
    val version: String? = null, val metadataRead: Boolean = false,
)

fun PhotoRow.key() = PhotoKey(id, path, year, taken, name, version, metadataRead)

/** Keeps both ordering modes in sync with the same stream of index changes. */
class PhotoOrder(initial: List<PhotoKey>, shuffle: Boolean, private val random: Random = Random.Default) {
    private val photos = initial.associateByTo(LinkedHashMap()) { it.id }
    private var cursor = create(shuffle, null)
    private var needsSort = false
    val current get() = cursor.current
    val hasPhotos get() = photos.isNotEmpty()

    val playlist: Playlist
        get() {
            if (needsSort) {
                cursor = create(false, cursor.current)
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
        val added = mutableListOf<String>()
        var moved = false
        for (photo in upserts) {
            val old = photos.put(photo.id, photo)
            if (old == photo) continue
            if (old == null) added.add(photo.id) else if (old.path != photo.path) moved = true
            needsSort = !shuffle
        }
        val bag = cursor as? ShufflePlaylist
        if (moved) bag?.regroup()
        bag?.append(added)
        if (removed.isNotEmpty()) {
            removed.forEach(photos::remove)
            cursor.remove(removed)
        }
    }

    private fun create(shuffle: Boolean, current: String?): Playlist {
        if (shuffle) return ShufflePlaylist(photos.keys.toList(), random, { photos[it]?.path }, current)
        val sorted = photos.values.sortedWith(
            compareBy({ it.year ?: Int.MAX_VALUE }, { it.taken ?: "9999" }, { it.name }, { it.id }),
        )
        return LinearPlaylist(sorted.map { it.id }, current)
    }
}
