package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.ExifCaption
import fyi.kuijper.throwback.library.EmbeddedMetadata
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.db.withMetadata
import fyi.kuijper.throwback.db.merge
import fyi.kuijper.throwback.engine.FakePhotoDao
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class CaptureDateTest {
    private val scan = PhotoRow("p", "scan.jpg", "Texel", null, null, null, "1998/Texel",
        rootId = "album", version = "1", folderYear = 1998)

    @Test fun replacingTheOriginalCanClearGpsAndItsDerivedLabel() {
        val located = scan.copy(lat = 53.0, lon = 4.8, place = "Texel")
        assertEquals(located, scan.merge(located))
        val replaced = scan.copy(version = "2").merge(located)
        assertNull(replaced.lat)
        assertNull(replaced.lon)
        assertNull(replaced.place)
    }

    /** Real APP1 with IFD0 pointing to an EXIF subdirectory containing DateTimeOriginal. */
    private fun jpeg(value: String, tag: Int = 0x9003): ByteArray {
        val data = ByteBuffer.allocate(64).order(ByteOrder.LITTLE_ENDIAN)
        data.putShort(0x4949).putShort(42).putInt(8)
        data.putShort(1).putShort(0x8769.toShort()).putShort(4).putInt(1).putInt(26).putInt(0)
        data.putShort(1).putShort(tag.toShort()).putShort(2).putInt(20).putInt(44).putInt(0)
        data.put(value.toByteArray()).put(0)
        return byteArrayOf(-1, -40, -1, -31, 0, 72) + "Exif\u0000\u0000".toByteArray() +
            data.array() + byteArrayOf(-1, -38)
    }

    @Test fun cameraDateWinsOverConflictingWindowsFields() {
        val camera = jpeg("2024:06:15 00:01:23")
        val packet = """<x:xmpmeta xmlns:x="adobe:ns:meta/">
            <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
              <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreateDate="2001-02-03"/>
            </rdf:RDF></x:xmpmeta>"""
        val xmp = ("http://ns.adobe.com/xap/1.0/\u0000" + packet).toByteArray()
        val size = xmp.size + 2
        val both = camera.copyOf(camera.size - 2) +
            byteArrayOf(-1, -31, (size shr 8).toByte(), size.toByte()) + xmp + byteArrayOf(-1, -38)
        val result = checkNotNull(ExifCaption.read(both))
        assertEquals("2024-06-15T00:01:23", result.original)
        assertEquals("EXIF.DateTimeOriginal", result.dateSource)
    }

    @Test fun windowsDigitizedDateIsUsedIfOriginalIsMissing() {
        val bytes = jpeg("2001:02:03 04:05:06", tag = 0x9004)
        assertEquals("2001-02-03T04:05:06", ExifCaption.read(bytes)?.original)
    }

    @Test fun originalKeepsTheCameraDayEvenWhenTheFolderYearDiffers() {
        val metadata = checkNotNull(ExifCaption.read(jpeg("2024:06:15 00:01:23")))
        val row = scan.withMetadata(metadata)
        assertEquals("2024-06-15T00:01:23", row.taken)
        assertEquals(2024, row.year)
        assertTrue(row.metadataRead)
    }

    @Test fun typedCaptionWinsWithoutSuppressingTheCameraDate() {
        val metadata = checkNotNull(ExifCaption.read(jpeg("2024:06:15 00:01:23")))
        val row = scan.copy(description = "Getypt").withMetadata(metadata.copy(caption = "Ingebed"))
        assertEquals("Getypt", row.description)
        assertEquals("Ingebed", row.embeddedCaption)
        assertEquals(2024, row.year)
    }

    @Test fun absentOrBlankDescriptionUsesTheEmbeddedCaptionWhenAvailable() {
        val metadata = checkNotNull(ExifCaption.read(jpeg("2024:06:15 00:01:23")))
        for (description in listOf(null, "   ")) {
            val item = JSONObject().put("id", "p").put("photo", JSONObject()).put("description", description)
            val photo = checkNotNull(PhotoParser.toPhotoRow("", item))
            assertNull(photo.withMetadata(metadata).description)
            assertEquals("Ingebed", photo.withMetadata(metadata.copy(caption = "Ingebed")).description)
        }
    }

    @Test fun dateAndCaptionSourcesSurviveAnUnchangedSyncAndExpireWithTheContent() = runBlocking {
        val db = FakePhotoDao()
        val fields = EmbeddedMetadata(
            "2003-05-01", "Strand", true, "xmp:CreateDate", "EXIF.XPTitle",
        )
        db.upsertAll("album", listOf(scan))
        db.enrich(scan, fields)
        db.upsertAll("album", listOf(scan))
        val row = checkNotNull(db.get("album", "p"))
        assertEquals("xmp:CreateDate", row.dateSource)
        assertEquals("EXIF.XPTitle", row.descriptionSource)
        db.upsertAll("album", listOf(scan.copy(version = "2")))
        val replaced = checkNotNull(db.get("album", "p"))
        assertNull(replaced.dateSource)
        assertNull(replaced.descriptionSource)
    }

    @Test fun missingOrInvalidDatesCanUseOnlyTheFolderYear() {
        for (bytes in listOf(jpeg("2023:02:29 00:01:23"), byteArrayOf(-1, -40, -1, -38))) {
            val row = scan.withMetadata(checkNotNull(ExifCaption.read(bytes)))
            assertEquals(1998, row.year)
            assertNull(row.taken)
            assertTrue(row.metadataRead)
        }
    }

    @Test fun inconclusiveHeadersCannotProveAbsence() {
        assertNull(ExifCaption.read(jpeg("2024:06:15 23:59:59").copyOf(28)))
        val undated = jpeg("2023:02:29 00:01:23")
        val result = checkNotNull(ExifCaption.read(undated.copyOf(undated.size - 2) + byteArrayOf(0, 0, -1, -38)))
        assertFalse(result.complete)
        assertNull(result.original)
        assertFalse(scan.withMetadata(result).metadataRead)
    }

    @Test fun aNewVersionInvalidatesEvidenceAndRejectsLateWrites() = runBlocking {
        val db = FakePhotoDao()
        val metadata = checkNotNull(ExifCaption.read(jpeg("2024:06:15 00:01:23")))
        db.upsertAll("album", listOf(scan))
        assertEquals(2024, db.enrich(scan, metadata)?.year)
        assertTrue(db.upsertAll("album", listOf(scan)).changed.isEmpty())
        assertEquals(2024, db.get("album", "p")?.year)
        db.upsertAll("album", listOf(scan.copy(version = "2")))
        assertNull(db.enrich(scan, metadata))
        assertNull(db.get("album", "p")?.year)
    }
}
