package fyi.kuijper.throwback.jpeg

import com.drew.imaging.ImageMetadataReader
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.exif.GpsDirectory
import com.drew.metadata.xmp.XmpDirectory
import fyi.kuijper.throwback.library.ExifCaption
import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Synthetic files from the original codec at 35b31567, web/src/server/jpeg/fixtures. */
class JpegEditorTest {
    private fun fixture(name: String) = checkNotNull(javaClass.getResourceAsStream("/jpeg/$name.jpg")).use { it.readBytes() }

    @Test fun baselineAndProgressiveKeepEveryOriginalSegmentAndScan() {
        for (name in listOf("baseline-minimal", "progressive-minimal", "multipart-icc-unknown")) {
            val original = fixture(name)
            val edited = JpegEditor.edit(original, Edits("Joël & Zoë <é> 🏖️", Coordinates(0.0, 0.0), 90))
            val reread = checkNotNull(ExifCaption.read(edited))
            assertEquals("Joël & Zoë <é> 🏖️", reread.caption)
            assertEquals("dc:description", reread.captionSource)
            assertEquals(6, reread.orientation)
            val insert = if (name == "multipart-icc-unknown") 2 else 20
            val excess = edited.size - original.size
            assertArrayEquals(original, edited.copyOfRange(0, insert) + edited.copyOfRange(insert + excess, edited.size))
        }
    }

    @Test fun allMirrorsAndUnknownDataSurviveUpdatesInBothByteOrders() {
        for (name in listOf("little-endian-rich", "big-endian-rich", "progressive-rich", "replace-source")) {
            val original = fixture(name)
            val caption = "Joël aan zee – nieuw café"
            val edited = JpegEditor.edit(original, Edits(description = caption))
            val result = ImageMetadataReader.readMetadata(edited.inputStream())
            val exif = result.getFirstDirectoryOfType(ExifIFD0Directory::class.java)!!
            val xmp = result.getFirstDirectoryOfType(XmpDirectory::class.java)!!.xmpProperties
            assertEquals(caption, xmp["dc:description[1]"])
            assertEquals(caption, xmp["dc:title[1]"])
            assertEquals(caption, exif.getDescription(ExifIFD0Directory.TAG_WIN_TITLE))
            assertEquals(caption, exif.getDescription(ExifIFD0Directory.TAG_WIN_SUBJECT))
            assertEquals("yes", xmp["custom:keep"])
            assertEquals("unchanged", xmp["custom:value"])
            assertEquals(gps(original), gps(edited))
            val bytes = edited.toString(Charsets.ISO_8859_1)
            assertTrue(bytes.contains("KEEP"))
            assertTrue(bytes.contains("THMB"))
            assertTrue(bytes.contains("SYNTHETIC-MAKERNOTE"))
            assertTrue(bytes.contains("2026:09:27"))
            val source = original.toString(Charsets.ISO_8859_1)
            val thumb = source.indexOf("\u00ff\u00d8", 2)
            assertTrue(thumb > 0)
            assertTrue(bytes.contains(source.substring(thumb, source.indexOf("\u00ff\u00d9", thumb) + 2)))
        }
    }

    @Test fun rotatingClockwisePreservesMirroringAndCaption() {
        for ((file, orientations) in mapOf(
            "big-endian-rich" to listOf(2, 7, 4, 5),
            "little-endian-rich" to listOf(6, 3, 8, 1),
        )) {
            var photo = fixture(file)
            val original = photo.clone()
            for (orientation in orientations) {
                val current = checkNotNull(ExifCaption.read(photo))
                assertEquals(orientation, current.orientation)
                val right = JpegEditor.edit(photo, Edits(rotate = 90))
                val twice = JpegEditor.edit(right, Edits(rotate = 90))
                assertArrayEquals(twice, JpegEditor.edit(photo, Edits(rotate = 180)))
                assertArrayEquals(JpegEditor.edit(twice, Edits(rotate = 90)), JpegEditor.edit(photo, Edits(rotate = 270)))
                photo = right
            }
            assertArrayEquals(original, photo)
        }
    }

    private fun gps(bytes: ByteArray) = ImageMetadataReader.readMetadata(bytes.inputStream())
        .getFirstDirectoryOfType(GpsDirectory::class.java)?.geoLocation

    @Test fun replaceCoordinatesPreservesOtherGpsTagsAndCaption() {
        val original = fixture("replace-source")
        val edited = JpegEditor.edit(original, Edits(location = Coordinates(-41.2866, 174.7756)))
        val location = checkNotNull(gps(edited))
        assertEquals(-41.2866, location.latitude, 1e-7)
        assertEquals(174.7756, location.longitude, 1e-7)
        assertEquals(ExifCaption.read(original)?.caption, ExifCaption.read(edited)?.caption)
        assertTrue(edited.toString(Charsets.ISO_8859_1).contains("2026:09:27"))
    }

    @Test fun explicitlyClearsAllManagedCaptionAndCoordinateFields() {
        val original = fixture("remove-source")
        val edited = JpegEditor.edit(original, Edits(clearDescription = true, clearLocation = true))
        assertNull(gps(edited))
        val metadata = checkNotNull(ExifCaption.read(edited))
        assertNull(metadata.caption)
        assertEquals(false, metadata.located)
        assertFalse(edited.toString(Charsets.ISO_8859_1).contains("Verwijderen"))
        assertFalse(edited.toString(Charsets.ISO_8859_1).contains("Verwijderen".toByteArray(Charsets.UTF_16LE).toString(Charsets.ISO_8859_1)))
    }

    @Test fun tinyInlineTitleAndCoordinatesCanBeEditedAgainWithoutGrowingTheFile() {
        val original = fixture("baseline-minimal")
        val first = JpegEditor.edit(original, Edits("é", Coordinates(-90.0, -180.0)))
        val second = JpegEditor.edit(first, Edits("â", Coordinates(52.123456, -0.001)))
        assertEquals(first.size, second.size)
        assertEquals("â", ExifCaption.read(second)?.caption)
        val cleared = JpegEditor.edit(second, Edits(clearLocation = true))
        assertEquals("â", ExifCaption.read(cleared)?.caption)
        assertNull(gps(cleared))
        assertArrayEquals(original, JpegEditor.edit(original, Edits(clearDescription = true, clearLocation = true)))
    }

    @Test fun sharedStorageWithAnUnknownTagOrThumbnailCannotBeOverwritten() {
        val rich = fixture("little-endian-rich")
        val tiff = ByteBuffer.wrap(rich).order(ByteOrder.LITTLE_ENDIAN)
        val title = 12 + 8 + 2 + 4 * 12
        assertEquals(ExifIFD0Directory.TAG_WIN_TITLE, tiff.getShort(title).toInt() and 0xffff)
        val thumbnail = 12 + tiff.getInt(12 + 8 + 2 + 7 * 12)
        tiff.putInt(title + 8, tiff.getInt(thumbnail + 2 + 8))
        val snapshot = rich.clone()
        assertThrows(IllegalArgumentException::class.java) { JpegEditor.edit(rich, Edits("Nieuw")) }
        assertArrayEquals(snapshot, rich)
    }

    @Test fun preservesExtendedXmpChunks() {
        val original = fixture("extended-xmp")
        val edited = JpegEditor.edit(original, Edits("Nieuw standaard XMP"))
        fun tail(bytes: ByteArray) = bytes.toString(Charsets.ISO_8859_1).substringAfter("http://ns.adobe.com/xmp/extension/")
        assertEquals(tail(original), tail(edited))
        val firstId = original.toString(Charsets.ISO_8859_1).indexOf("7E1AA8F4")
        original[firstId] = '9'.code.toByte()
        assertThrows(IllegalArgumentException::class.java) { JpegEditor.edit(original, Edits("Nieuw")) }
    }

    @Test fun rejectsMalformedOrAmbiguousPhotosAndInvalidEdits() {
        val edit = Edits("Nieuw")
        val rich = fixture("big-endian-rich")
        val duplicate = rich.copyOfRange(0, 2) + rich.copyOfRange(2, 2 + 0x440 + 2) + rich.copyOfRange(2, rich.size)
        val invalidOffset = rich.clone().apply { set(16, 0x7f) }
        for (bytes in listOf(byteArrayOf(), fixture("malformed-xmp"), fixture("malformed-truncated"), duplicate, invalidOffset)) {
            assertThrows(IllegalArgumentException::class.java) { JpegEditor.edit(bytes, edit) }
        }
        for (changes in listOf(Edits(), Edits("a", clearDescription = true), Edits("a".repeat(33_000)),
            Edits(rotate = 45), Edits(location = Coordinates(Double.NaN, 5.0)))) {
            assertThrows(IllegalArgumentException::class.java) { JpegEditor.edit(rich, changes) }
        }
    }

    @Test fun nonRdfCannotDisappearAndEmptyClearDoesNotReformatXmp() {
        val jpeg = fixture("baseline-minimal")
        fun withXmp(xml: String): ByteArray {
            val packet = ("http://ns.adobe.com/xap/1.0/\u0000" + xml).toByteArray()
            val marker = ByteBuffer.allocate(packet.size + 4).putShort(0xffe1.toShort())
                .putShort((packet.size + 2).toShort()).put(packet).array()
            return jpeg.copyOfRange(0, 2) + marker + jpeg.copyOfRange(2, jpeg.size)
        }
        val namespace = """xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#""""
        val invalid = withXmp("<private $namespace>Keep me</private>")
        assertThrows(IllegalArgumentException::class.java) { JpegEditor.edit(invalid, Edits("Nieuw")) }
        val other = withXmp("""<rdf:RDF $namespace><rdf:Description xmlns:v="urn:test:" v:flag="yes"/></rdf:RDF>""")
        assertArrayEquals(other, JpegEditor.edit(other, Edits(clearDescription = true)))
    }
}
