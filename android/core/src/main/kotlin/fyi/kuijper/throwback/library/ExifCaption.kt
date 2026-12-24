package fyi.kuijper.throwback.library

import com.drew.imaging.ImageMetadataReader
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.exif.ExifSubIFDDirectory
import com.drew.metadata.exif.GpsDirectory
import com.drew.metadata.iptc.IptcDirectory
import com.drew.metadata.xmp.XmpDirectory
import java.io.ByteArrayInputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle

/** Absence is only conclusive when the whole header was read without errors. */
data class EmbeddedMetadata(
    val original: String?, val caption: String?, val complete: Boolean,
    val dateSource: String? = null, val captionSource: String? = null,
    val orientation: Int? = null, val located: Boolean? = null,
)

object ExifCaption {
    private data class Field(val source: String, val value: String)

    private val cameraTime = DateTimeFormatter.ofPattern("uuuu:MM:dd HH:mm:ss")
        .withResolverStyle(ResolverStyle.STRICT)

    /** Parse camera wall time directly. A timezone conversion can change the anniversary. */
    fun read(bytes: ByteArray): EmbeddedMetadata? {
        val metadata = try {
            ImageMetadataReader.readMetadata(ByteArrayInputStream(bytes))
        } catch (_: Exception) {
            return null
        }
        val exif = metadata.getFirstDirectoryOfType(ExifSubIFDDirectory::class.java)
        val windows = metadata.getFirstDirectoryOfType(ExifIFD0Directory::class.java)
        val iptc = metadata.getFirstDirectoryOfType(IptcDirectory::class.java)
        val xmp = metadata.getFirstDirectoryOfType(XmpDirectory::class.java)?.xmpProperties.orEmpty()

        // Windows System.Photo.DateTaken can be stored in several schemas. Never use
        // file creation, upload, modification or acquisition times as capture dates.
        val date = cameraDate("EXIF.DateTimeOriginal", exif?.getString(ExifSubIFDDirectory.TAG_DATETIME_ORIGINAL))
            ?: dateOnly("IPTC.DateCreated", iptc?.getString(IptcDirectory.TAG_DATE_CREATED), DateTimeFormatter.BASIC_ISO_DATE)
            ?: xmpDate("xmp:CreateDate", xmp["xmp:CreateDate"])
            ?: cameraDate("EXIF.DateTimeDigitized", exif?.getString(ExifSubIFDDirectory.TAG_DATETIME_DIGITIZED))
            ?: xmpDate("exif:DateTimeOriginal", xmp["exif:DateTimeOriginal"])

        fun caption(source: String, raw: String?) = cleanCaption(raw)?.let { Field(source, it) }
        fun xmpCaption(key: String) = caption(key, xmp[key]?.takeIf { it.isNotBlank() } ?: xmp["$key[1]"])

        val caption = xmpCaption("dc:description")
            ?: xmpCaption("dc:title")
            ?: caption("EXIF.XPTitle", windows?.getDescription(ExifIFD0Directory.TAG_WIN_TITLE))
            ?: caption("EXIF.XPSubject", windows?.getDescription(ExifIFD0Directory.TAG_WIN_SUBJECT))
            ?: caption("EXIF.XPComment", windows?.getDescription(ExifIFD0Directory.TAG_WIN_COMMENT))
            ?: xmpCaption("exif:UserComment")
            ?: caption("EXIF.UserComment", exif?.getDescription(ExifSubIFDDirectory.TAG_USER_COMMENT))
            ?: caption("IPTC.Caption", iptc?.getString(IptcDirectory.TAG_CAPTION))
            ?: caption("EXIF.ImageDescription", windows?.getDescription(ExifIFD0Directory.TAG_IMAGE_DESCRIPTION))
        val complete = JpegSegments.headerEnd(bytes)?.let { it <= bytes.size } == true && !metadata.hasErrors()
        val orientation = windows?.getInteger(ExifIFD0Directory.TAG_ORIENTATION)?.takeIf { it in 1..8 }
        val gps = metadata.getFirstDirectoryOfType(GpsDirectory::class.java)
        val located = when {
            gps?.geoLocation != null -> true
            complete && (gps == null || (1..4).none { gps.containsTag(it) }) -> false
            else -> null
        }
        return EmbeddedMetadata(date?.value, caption?.value, complete, date?.source, caption?.source, orientation, located)
    }

    private fun cameraDate(source: String, raw: String?) = dateTime(source, raw, cameraTime)

    private fun xmpDate(source: String, raw: String?) = if (raw?.trim()?.length == 10) {
        dateOnly(source, raw, DateTimeFormatter.ISO_LOCAL_DATE)
    } else dateTime(source, raw, DateTimeFormatter.ISO_DATE_TIME)

    private fun dateOnly(source: String, raw: String?, format: DateTimeFormatter): Field? =
        raw?.let { runCatching { LocalDate.parse(it.trim(), format) }.getOrNull() }
            ?.takeIf { it.year in 1..9999 }?.let { Field(source, it.toString()) }

    private fun dateTime(source: String, raw: String?, format: DateTimeFormatter): Field? =
        raw?.let { runCatching { LocalDateTime.parse(it.trim(), format) }.getOrNull() }
            ?.takeIf { it.year in 1..9999 }?.let { Field(source, it.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME)) }
}

private val captionWhitespace = Regex("[\\p{Cntrl}\\s]+")

/** Strip control/NUL chars (incl. the UTF-16 null terminator), normalize whitespace; null if empty. */
internal fun cleanCaption(value: String?): String? = value
    ?.let(::repairLatin1Utf8)
    ?.replace(captionWhitespace, " ")
    ?.trim()
    ?.ifBlank { null }

/**
 * Secondary net: undo "UTF-8 bytes decoded as Latin-1" mojibake (a trema "Joël" arriving as "JoÃ«l").
 * metadata-extractor decodes XMP (UTF-8) and the XP tags (UTF-16) correctly; this only catches the
 * last-resort EXIF `ImageDescription`, which it may hand back already stringified that way. We re-
 * interpret the chars as their raw bytes and decode strictly as UTF-8; only a string that *is* exactly
 * such a misread succeeds, so correct text (incl. an already-right "Joël", whose bytes aren't valid
 * UTF-8) and real Unicode pass through.
 */
private fun repairLatin1Utf8(s: String): String {
    if (s.none { it.code in 0xC2..0xF4 }) return s // no UTF-8 lead-byte → nothing to repair
    if (s.any { it.code > 0xFF }) return s          // real Unicode present → not a Latin-1 misread
    return runCatching {
        val bytes = ByteArray(s.length) { s[it].code.toByte() }
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes))
            .toString()
    }.getOrDefault(s)
}
