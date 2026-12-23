package fyi.kuijper.throwback.onedrive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * End-to-end [ExifCaption.read] over hand-built JPEGs. metadata-extractor is pure-JVM, so this runs
 * as a plain unit test — no instrumented device. Each JPEG carries real EXIF (Windows XP* tags and/or
 * ImageDescription) and/or an XMP packet, mirroring how a Windows-authored photo stores its caption.
 */
class ExifCaptionParseTest {

    private data class Tag(val id: Int, val type: Int, val value: ByteArray)

    private object TagId { const val IMAGE_DESCRIPTION = 0x010E; const val XP_TITLE = 0x9C9B; const val XP_COMMENT = 0x9C9C; const val XP_SUBJECT = 0x9C9F }

    /** A Windows XP* tag: UTF-16LE text + the two-byte NUL terminator Windows appends (TIFF type BYTE). */
    private fun xp(id: Int, text: String) = Tag(id, 1, text.toByteArray(Charsets.UTF_16LE) + byteArrayOf(0, 0))

    /** An ASCII/UTF-8 EXIF string tag (e.g. ImageDescription), NUL-terminated (TIFF type ASCII). */
    private fun ascii(id: Int, text: String) = Tag(id, 2, text.toByteArray(Charsets.UTF_8) + byteArrayOf(0))

    /** Build a real little-endian JPEG: SOI + EXIF APP1 + optional XMP APP1 + SOS. */
    private fun jpeg(exif: List<Tag> = emptyList(), xmp: String? = null): ByteArray {
        fun u16le(v: Int) = byteArrayOf(v.toByte(), (v ushr 8).toByte())
        fun u32le(v: Int) = byteArrayOf(v.toByte(), (v ushr 8).toByte(), (v ushr 16).toByte(), (v ushr 24).toByte())
        fun u16be(v: Int) = byteArrayOf((v ushr 8).toByte(), v.toByte())

        val out = ArrayList<Byte>()
        out += listOf(0xFF.toByte(), 0xD8.toByte()) // SOI

        if (exif.isNotEmpty()) {
            val dataStart = 8 + 2 + exif.size * 12 + 4 // after TIFF header + IFD entries + next-IFD offset
            val ext = ArrayList<Byte>()
            val entries = ArrayList<Byte>()
            entries += u16le(exif.size).toList()
            for (t in exif) {
                entries += u16le(t.id).toList()
                entries += u16le(t.type).toList()
                entries += u32le(t.value.size).toList()
                if (t.value.size <= 4) entries += t.value.toList() + List(4 - t.value.size) { 0.toByte() }
                else { entries += u32le(dataStart + ext.size).toList(); ext += t.value.toList() }
            }
            entries += u32le(0).toList() // next-IFD offset
            val tiff = ArrayList<Byte>()
            tiff += listOf(0x49.toByte(), 0x49.toByte()) // "II" little-endian
            tiff += u16le(42).toList()                   // TIFF magic
            tiff += u32le(8).toList()                    // IFD0 offset
            tiff += entries; tiff += ext
            val sig = byteArrayOf(0x45, 0x78, 0x69, 0x66, 0x00, 0x00) // "Exif\0\0"
            out += listOf(0xFF.toByte(), 0xE1.toByte())
            out += u16be(2 + sig.size + tiff.size).toList()
            out += sig.toList(); out += tiff
        }

        if (xmp != null) {
            val header = "http://ns.adobe.com/xap/1.0/\u0000".toByteArray(Charsets.US_ASCII)
            val body = xmp.toByteArray(Charsets.UTF_8)
            out += listOf(0xFF.toByte(), 0xE1.toByte())
            out += u16be(2 + header.size + body.size).toList()
            out += header.toList(); out += body.toList()
        }

        out += listOf(0xFF.toByte(), 0xDA.toByte()) // SOS
        return out.toByteArray()
    }

    private fun xmpPacket(tag: String, text: String) = """
        <x:xmpmeta xmlns:x="adobe:ns:meta/">
          <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
                   xmlns:dc="http://purl.org/dc/elements/1.1/">
            <rdf:Description rdf:about="">
              <$tag><rdf:Alt><rdf:li xml:lang="x-default">$text</rdf:li></rdf:Alt></$tag>
            </rdf:Description>
          </rdf:RDF>
        </x:xmpmeta>
    """.trimIndent()

    @Test fun windowsXmpDateKeepsTheDayRecordedOnTheLaptop() {
        for (field in listOf("xmp:CreateDate", "exif:DateTimeOriginal")) {
            val packet = """
                <x:xmpmeta xmlns:x="adobe:ns:meta/">
                  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                    <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"
                        xmlns:exif="http://ns.adobe.com/exif/1.0/" $field="2003-05-01T00:15:00+02:00"/>
                  </rdf:RDF>
                </x:xmpmeta>
            """.trimIndent()
            assertEquals(field, "2003-05-01T00:15:00", ExifCaption.read(jpeg(xmp = packet))?.original)
        }
    }

    @Test fun windowsCommentCanLiveOnlyInXmp() {
        val xmp = xmpPacket("exif:UserComment", "Bij opa en oma")
            .replace("xmlns:dc=", "xmlns:exif=\"http://ns.adobe.com/exif/1.0/\" xmlns:dc=")
        assertEquals("Bij opa en oma", ExifCaption.read(jpeg(xmp = xmp))?.caption)
    }

    @Test fun windowsIptcDateAndCaptionCanStandAlone() {
        fun field(id: Int, text: String) = byteArrayOf(28, 2, id.toByte(), 0, text.length.toByte()) + text.toByteArray()
        val iptc = field(55, "19990605") + field(120, "Op het strand")
        val block = "Photoshop 3.0\u00008BIM".toByteArray() +
            byteArrayOf(4, 4, 0, 0, 0, 0, 0, iptc.size.toByte()) + iptc + ByteArray(iptc.size % 2)
        val bytes = byteArrayOf(-1, -40, -1, -19, 0, (block.size + 2).toByte()) + block + byteArrayOf(-1, -38)
        val metadata = checkNotNull(ExifCaption.read(bytes))
        assertEquals("1999-06-05", metadata.original)
        assertEquals("Op het strand", metadata.caption)
    }

    // The user's bug: caption lives ONLY in the Windows XPTitle (UTF-16). The old reader (and
    // androidx.exifinterface) never looked there, so it was missing on the TV. And the trema survives.
    @Test fun `recovers an XPTitle-only caption with accents`() {
        assertEquals("Joël op vaderdag", ExifCaption.read(jpeg(exif = listOf(xp(TagId.XP_TITLE, "Joël op vaderdag"))))?.caption)
    }

    @Test fun blankTitleFallsBackToSubjectThenComment() {
        val title = xp(TagId.XP_TITLE, " \t ")
        val subject = xp(TagId.XP_SUBJECT, "Onderwerp")
        val comment = xp(TagId.XP_COMMENT, "Opmerking")
        val both = checkNotNull(ExifCaption.read(jpeg(listOf(title, comment, subject))))
        assertEquals("Onderwerp", both.caption)
        assertEquals("EXIF.XPSubject", both.captionSource)
        val onlyComment = checkNotNull(ExifCaption.read(jpeg(listOf(title, comment))))
        assertEquals("Opmerking", onlyComment.caption)
        assertEquals("EXIF.XPComment", onlyComment.captionSource)
        assertNull(ExifCaption.read(jpeg(listOf(title)))?.caption)
    }

    // Clean XMP must win over the mojibake-prone EXIF ImageDescription per ADR-0019's read order.
    @Test fun `XMP description wins over EXIF ImageDescription`() {
        val bytes = jpeg(
            exif = listOf(ascii(TagId.IMAGE_DESCRIPTION, "JoÃ«l"), xp(TagId.XP_TITLE, "iets ouds")),
            xmp = xmpPacket("dc:description", "Wokken op vaderdag"),
        )
        val metadata = checkNotNull(ExifCaption.read(bytes))
        assertEquals("Wokken op vaderdag", metadata.caption)
        assertEquals("dc:description", metadata.captionSource)
    }

    @Test fun `falls back to dc-title when there is no description`() {
        assertEquals("Zomer in de tuin", ExifCaption.read(jpeg(xmp = xmpPacket("dc:title", "Zomer in de tuin")))?.caption)
    }

    // Last resort: only EXIF ImageDescription is present.
    @Test fun `reads EXIF ImageDescription as the last resort`() {
        assertEquals("Vakantie", ExifCaption.read(jpeg(exif = listOf(ascii(TagId.IMAGE_DESCRIPTION, "Vakantie"))))?.caption)
    }

    @Test fun `a photo with no caption metadata yields null`() {
        assertNull(ExifCaption.read(jpeg())?.caption)
        assertNull(ExifCaption.read(ByteArray(0))?.caption)
    }
}
