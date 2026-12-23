package fyi.kuijper.throwback.jpeg

import com.drew.metadata.exif.ExifDirectoryBase.TAG_IMAGE_DESCRIPTION
import com.drew.metadata.exif.ExifDirectoryBase.TAG_ORIENTATION
import com.drew.metadata.exif.ExifDirectoryBase.TAG_WIN_SUBJECT
import com.drew.metadata.exif.ExifDirectoryBase.TAG_WIN_TITLE
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.roundToLong

private const val GPS = 0x8825
private val sizes = intArrayOf(0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8)
private val emptyTiff = byteArrayOf(73, 73, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0)

// Rotate the displayed image clockwise. Mirrored orientations stay mirrored.
private val clockwise = intArrayOf(0, 6, 7, 8, 5, 2, 3, 4, 1)

internal fun rotated(orientation: Int, degrees: Int): Int {
    var result = orientation
    repeat(degrees / 90) { result = clockwise[result] }
    return result
}

/**
 * Keep the original TIFF layout, including MakerNotes, subdirectories and thumbnails.
 * Only a growing directory needs to move. A JPEG APP1 can hold at most 65527 TIFF bytes.
 */
internal class Exif(bytes: ByteArray = emptyTiff) {
    private val tiff = ByteBuffer.allocate(65527).put(bytes)
    private val end = bytes.size
    private val occupied = BooleanArray(end)

    init {
        claim(0, 8)
        tiff.order(when (short(0)) {
            0x4949 -> ByteOrder.LITTLE_ENDIAN
            0x4d4d -> ByteOrder.BIG_ENDIAN
            else -> throw IllegalArgumentException()
        })
        require(short(2) == 42)
    }

    private fun short(pos: Int) = tiff.getShort(pos).toInt() and 0xffff

    // Reject overlapping values before erasing a field that could alias another tag or thumbnail.
    private fun claim(pos: Int, count: Int) {
        require(pos >= 0 && count in 0..end - pos)
        for (i in pos until pos + count) {
            require(!occupied[i])
            occupied[i] = true
        }
    }

    private inner class Directory(private val offset: Int) {
        private val count = if (offset == 0) 0 else short(offset)
        val next = if (offset == 0) 0 else tiff.getInt(offset + 2 + 12 * count)
        private val entries = sortedMapOf<Int, ByteBuffer>()

        init {
            if (offset != 0) claim(offset, 6 + 12 * count)
            repeat(count) {
                val pos = offset + 2 + 12 * it
                val size = Math.multiplyExact(sizes[short(pos + 2)], tiff.getInt(pos + 4))
                require(size > 0)
                if (size > 4) claim(tiff.getInt(pos + 8), size)
                // Strip, tile and SubIFD offsets reference extra data we cannot safely relocate.
                val tag = short(pos)
                require(tag != 0x111 && tag != 0x144 && tag != 0x14a)
                require(entries.put(tag, tiff.slice(pos, 12).order(tiff.order())) == null)
            }
        }

        fun pointer(tag: Int): Int {
            val entry = entries[tag] ?: return 0
            require(entry.getShort(2).toInt() == 4 && entry.getInt(4) == 1)
            return entry.getInt(8).also { require(it in 8..end) }
        }

        fun remove(tag: Int): IntRange {
            val field = entries.remove(tag) ?: return IntRange.EMPTY
            val length = sizes[field.getShort(2).toInt()] * field.getInt(4)
            if (length <= 4) return IntRange.EMPTY
            val start = field.getInt(8)
            tiff.array().fill(0, start, start + length)
            return start until start + length
        }

        fun put(tag: Int, type: Int, value: ByteArray) {
            val available = remove(tag)
            val entry = buffer(12)
            entry.putShort(tag.toShort()).putShort(type.toShort()).putInt(value.size / sizes[type])
            when {
                value.size <= 4 -> entry.put(value)
                value.size <= available.count() -> {
                    tiff.put(available.first, value)
                    entry.putInt(available.first)
                }
                else -> entry.putInt(append(value))
            }
            entries[tag] = entry.rewind()
        }

        fun orientation(): Int {
            val entry = entries[TAG_ORIENTATION] ?: return 1
            require(entry.getShort(2).toInt() == 3 && entry.getInt(4) == 1)
            return entry.getShort(8).toInt().also { require(it in 1..8) }
        }

        fun write(): Int {
            val data = buffer(6 + 12 * entries.size)
            data.putShort(entries.size.toShort())
            entries.values.forEach { data.put(it) }
            data.putInt(next)
            if (offset != 0) tiff.array().fill(0, offset, offset + 6 + 12 * count)
            if (entries.isEmpty() && next == 0) return 0
            if (offset == 0 || entries.size > count) return append(data.array())
            tiff.put(offset, data.array())
            return offset
        }
    }

    private fun append(value: ByteArray): Int {
        if (tiff.position() % 2 != 0) tiff.put(0)
        return tiff.position().also { tiff.put(value) }
    }

    fun edit(edits: Edits): ByteArray {
        val root = Directory(tiff.getInt(4).also { require(it >= 8) })
        val gps = Directory(root.pointer(GPS))
        val exif = Directory(root.pointer(0x8769))
        val interop = Directory(exif.pointer(0xa005))
        val thumbnail = Directory(root.next)
        require(gps.next == 0 && exif.next == 0 && interop.next == 0 && thumbnail.next == 0)
        val start = thumbnail.pointer(0x0201)
        val length = thumbnail.pointer(0x0202)
        require((start == 0) == (length == 0))
        if (start != 0) claim(start, length)

        val orientation = root.orientation()
        edits.rotate?.let { degrees ->
            root.put(TAG_ORIENTATION, 3, buffer(2).putShort(rotated(orientation, degrees).toShort()).array())
        }
        if (edits.clearDescription) {
            root.remove(TAG_IMAGE_DESCRIPTION)
            root.remove(TAG_WIN_TITLE)
            root.remove(TAG_WIN_SUBJECT)
        }
        edits.description?.let {
            // Windows always uses UTF-16LE, even when the enclosing TIFF is big-endian.
            val value = (it + '\u0000').toByteArray(Charsets.UTF_16LE)
            root.put(TAG_WIN_TITLE, 1, value)
            root.put(TAG_WIN_SUBJECT, 1, value)
        }
        if (edits.clearLocation || edits.location != null) {
            if (edits.clearLocation) {
                for (tag in 1..4) gps.remove(tag)
            } else edits.location?.let {
                gps.put(1, 2, (if (it.latitude < 0) "S\u0000" else "N\u0000").toByteArray())
                gps.put(2, 5, dms(it.latitude))
                gps.put(3, 2, (if (it.longitude < 0) "W\u0000" else "E\u0000").toByteArray())
                gps.put(4, 5, dms(it.longitude))
            }
            val offset = gps.write()
            if (offset == 0) root.remove(GPS) else root.put(GPS, 4, buffer(4).putInt(offset).array())
        }
        val offset = root.write()
        if (offset == 0) return emptyTiff
        tiff.putInt(4, offset)
        return tiff.array().copyOf(tiff.position())
    }

    private fun buffer(length: Int) = ByteBuffer.allocate(length).order(tiff.order())

    private fun dms(degrees: Double): ByteArray {
        val ticks = (abs(degrees) * 3_600_000_000L).roundToLong()
        return buffer(24).putInt((ticks / 3_600_000_000L).toInt()).putInt(1)
            .putInt((ticks / 60_000_000 % 60).toInt()).putInt(1)
            .putInt((ticks % 60_000_000).toInt()).putInt(1_000_000).array()
    }
}
