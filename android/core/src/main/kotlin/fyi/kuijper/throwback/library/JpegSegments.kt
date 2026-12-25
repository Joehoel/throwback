package fyi.kuijper.throwback.library

/**
 * Tiny, pure JPEG marker-segment walker — just enough to learn how many leading bytes hold the
 * photo's *header* segments (everything before the compressed image data), so a Range-GET can fetch
 * exactly that and no more.
 *
 * Why it exists: [ExifCaption]'s parser (metadata-extractor) walks every header segment
 * (`APP0/APP1/APP2/DQT/DHT/SOF…`) up to the Start-of-Scan (SOS) marker, and a segment cut off by a
 * too-small Range-GET is dropped — so the caption's EXIF/XMP `APP1` must land *whole* inside the slice.
 * A camera JPEG embeds a thumbnail in EXIF, pushing that `APP1` up to
 * its ~64 KB marker limit, with XMP and an ICC `APP2` after it — so the caption (in EXIF/XMP near the
 * front) is lost unless the slice reaches SOS. [headerEnd] reports where SOS begins; when the headers
 * run past the bytes in hand it reports a "need at least this much" value so the caller can widen.
 *
 * Bounds we lean on (EXIF/JEITA + Adobe XMP specs): a single EXIF `APP1` is ≤ ~64 KB and is the first
 * segment after SOI; Standard XMP is likewise one ≤ ~64 KB `APP1`. So for ordinary photos SOS sits
 * within ~128 KB of the start; only Extended XMP or a large ICC profile pushes it further.
 */
object JpegSegments {
    private const val SOI = 0xD8   // start of image
    private const val SOS = 0xDA   // start of scan — compressed data begins; the parser stops here
    private const val EOI = 0xD9   // end of image
    private const val TEM = 0x01   // standalone marker, no length
    private const val SOS_MARKER_LEN = 2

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
            if (marker == SOS || marker == EOI) return i + SOS_MARKER_LEN   // headers complete (2-byte marker)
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
