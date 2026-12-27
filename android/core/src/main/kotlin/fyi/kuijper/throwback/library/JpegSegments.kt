package fyi.kuijper.throwback.library

/**
 * Finds how many leading bytes of a JPEG hold its headers, so a Range request fetches no more.
 * metadata-extractor needs the EXIF and XMP segments to arrive whole. Both are at most about 64 KB,
 * so the image data normally starts within about 128 KB. Extended XMP or a large ICC profile can push
 * it further.
 */
object JpegSegments {
    private const val SOI = 0xD8   // start of image
    private const val SOS = 0xDA   // start of scan — compressed data begins; the parser stops here
    private const val EOI = 0xD9   // end of image
    private const val TEM = 0x01   // standalone marker, no length

    /** When the whole file fits in the header budget, reject an obviously truncated scan. */
    fun hasImageEnd(bytes: ByteArray): Boolean {
        val scan = headerEnd(bytes) ?: return false
        if (scan > bytes.size || u8(bytes, scan - 1) != SOS) return false
        // Search backwards since some cameras append data beyond the EOI marker.
        return (bytes.lastIndex downTo scan + 1).any { u8(bytes, it) == EOI && u8(bytes, it - 1) == 255 }
    }

    /**
     * Number of leading bytes that cover every JPEG header segment up to (and including) the SOS
     * marker — i.e. the smallest slice the parser can read without hitting a truncated segment.
     * Returns `null` if [bytes] is not a JPEG (no SOI) or is malformed.
     *
     * If SOS has not been reached within [bytes], returns a value **greater than `bytes.size`**: the
     * end a segment is *declared* to reach, or just past the buffer when the next header can't be read
     * yet. Either way it is the caller's signal to widen the read and try again.
     */
    fun headerEnd(bytes: ByteArray): Int? {
        if (bytes.size < 4 || u8(bytes, 0) != 0xFF || u8(bytes, 1) != SOI) return null
        var i = 2
        while (true) {
            if (i + 2 > bytes.size) return maxOf(i, bytes.size + 1) // can't read a marker → need ≥ here
            if (u8(bytes, i) != 0xFF) return null                   // not at a marker → malformed
            val marker = u8(bytes, i + 1)
            if (marker == 0xFF) {                                   // optional fill byte before the marker
                i++
                continue
            }
            if (marker == SOS || marker == EOI) return i + 2   // headers complete (2-byte marker)
            if (marker == TEM || marker in 0xD0..0xD7) {            // standalone markers carry no length
                i += 2
                continue
            }
            if (i + 4 > bytes.size) return i + 4                    // length field not in buffer → need more
            val len = (u8(bytes, i + 2) shl 8) or u8(bytes, i + 3)
            if (len < 2) return null                                // malformed length field
            i += 2 + len                                            // advance past this segment's body
        }
    }

    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 0xFF
}
