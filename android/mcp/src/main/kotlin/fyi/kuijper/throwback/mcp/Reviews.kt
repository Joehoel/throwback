package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.library.*
import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption.*
import java.nio.file.StandardOpenOption.*

/** A second client can import or review while the first is running. Re-read inside the file lock. */
internal class LocalFile(private val file: Path) {
    inline fun <T> locked(action: () -> T): T {
        Files.createDirectories(file.parent)
        FileChannel.open(file.resolveSibling("${file.fileName}.lock"), CREATE, WRITE).use { channel ->
            channel.lock().use { return action() }
        }
    }

    fun read() = if (Files.notExists(file)) null else Files.readString(file)

    fun save(text: String) = save(text.encodeToByteArray())

    fun save(bytes: ByteArray) {
        val temp = Files.createTempFile(file.parent, "pending-", ".tmp")
        try {
            Files.write(temp, bytes)
            FileChannel.open(temp, WRITE).use { it.force(true) }
            Files.move(temp, file, ATOMIC_MOVE, REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(temp)
        }
    }
}

@Serializable
internal data class Review(val mark: Mark, val resolved: Boolean = false)
internal data class Delivery(val received: Int, val added: Int, val skipped: Int)

/** Retain resolved IDs as receipts so an interrupted acknowledgement cannot reopen a review. */
internal class Reviews(private val source: LibrarySource, directory: Path) {
    private val file = LocalFile(directory.resolve("reviews.json"))

    private fun load() = file.read()?.let { Json.decodeFromString<List<Review>>(it) }.orEmpty()

    suspend fun receive(batch: List<Mark>, acknowledge: (List<String>) -> Unit): Delivery {
        val refs = accessible(batch)
        val accepted = batch.filter { it.photo in refs }
        if (accepted.isEmpty()) return Delivery(0, 0, batch.size)
        val added = file.locked {
            val existing = load().associateByTo(linkedMapOf()) { it.mark.id }
            val before = existing.size
            for (mark in accepted) {
                val previous = existing.putIfAbsent(mark.id, Review(mark))
                check(previous == null || previous.mark == mark)
            }
            if (existing.size > before) file.save(Json.encodeToString(existing.values.toList()))
            existing.size - before
        }
        acknowledge(accepted.map { it.id })
        return Delivery(accepted.size, added, batch.size - accepted.size)
    }

    fun entries(reason: Reason?, resolved: Boolean, after: String? = null) = file.locked {
        val rows = load()
        val start = if (after == null) 0 else rows.indexOfFirst { it.mark.id == after }.also { check(it >= 0) } + 1
        rows.subList(start, rows.size).filter { it.mark.photo.source == source.id && it.resolved == resolved &&
            (reason == null || it.mark.reason == reason) }
    }

    /** Check each distinct photo again after looking up the rest of the batch. */
    suspend fun accessible(batch: List<Mark>): Map<PhotoId, PhotoRef> {
        val refs = mutableMapOf<PhotoId, PhotoRef>()
        for (photo in batch.map { it.photo }.distinct()) {
            if (photo.source != source.id) continue
            try {
                val ref = source.inspect(photo.item).ref
                if (ref.photo == photo) refs[photo] = ref
            } catch (_: PhotoUnavailable) {
                // Leave inaccessible photos on the TV. Temporary failures must abort the import.
            }
        }
        source.verifyFolder(source.root)
        return refs.filterValues { ref ->
            try {
                source.verify(ref)
                true
            } catch (_: PhotoUnavailable) {
                false
            }
        }
    }

    suspend fun resolve(mark: Mark, ref: PhotoRef) {
        require(ref.photo == mark.photo && ref.photo.source == source.id)
        source.verify(ref)
        file.locked {
            val rows = load().toMutableList()
            val index = rows.indexOfFirst { it.mark == mark }
            check(index >= 0)
            if (!rows[index].resolved) {
                rows[index] = Review(mark, resolved = true)
                file.save(Json.encodeToString(rows))
            }
        }
    }
}
