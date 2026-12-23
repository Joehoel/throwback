package fyi.kuijper.throwback.onedrive

import com.drew.imaging.ImageMetadataReader
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.exif.ExifSubIFDDirectory
import com.drew.metadata.iptc.IptcDirectory
import com.drew.metadata.xmp.XmpDirectory
import fyi.kuijper.throwback.db.EmbeddedMetadata
import java.io.ByteArrayInputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle

/**
 * Reads the caption from *embedded* photo metadata (EXIF/XMP). Needed since OneDrive's new storage
 * backend (item ids with `!s…`) stops returning the caption as `driveItem.description` even though it
 * is in the file — Windows writes it (Verkenner Details tab: Titel/Onderwerp/Opmerkingen) to the XMP
 * `dc:description`/`dc:title`, the Windows `XP*` tags (UTF-16), and EXIF `ImageDescription`.
 *
 * Parsing is delegated to **metadata-extractor** (Drew Noakes): it reads every format the mixed library
 * holds (JPEG/PNG/HEIC/TIFF), decodes the Windows `XP*` tags as UTF-16LE, and parses XMP via xmpcore —
 * all the byte-level work we used to hand-roll. Crucially it is pure-JVM, so this whole path now unit-
 * tests without an instrumented device (unlike `androidx.exifinterface`, which it replaced).
 *
 * The caller passes a slice from the front of the file ([readMetadataHeader] sizes it via
 * [JpegSegments]); that slice must cover the EXIF + XMP `APP1` segments. We keep only the source
 * *order* ([pickCaption]) and text *clean-up* ([cleanCaption]) here, both pure and Android-free.
 */
internal object ExifCaption {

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
        fun text(key: String) = xmp[key]?.takeIf { it.isNotBlank() } ?: xmp["$key[1]"]

        // Windows System.Photo.DateTaken can be stored in several schemas. Never use
        // file creation, upload, modification or acquisition times as capture dates.
        val date = cameraDate("EXIF.DateTimeOriginal", exif?.getString(ExifSubIFDDirectory.TAG_DATETIME_ORIGINAL))
            ?: dateOnly("IPTC.DateCreated", iptc?.getString(IptcDirectory.TAG_DATE_CREATED), DateTimeFormatter.BASIC_ISO_DATE)
            ?: xmpDate("xmp:CreateDate", xmp["xmp:CreateDate"])
            ?: cameraDate("EXIF.DateTimeDigitized", exif?.getString(ExifSubIFDDirectory.TAG_DATETIME_DIGITIZED))
            ?: xmpDate("exif:DateTimeOriginal", xmp["exif:DateTimeOriginal"])
        val caption = pickCaption(
            xmp = text("dc:description"),
            title = text("dc:title"),
            xpTitle = windows?.getDescription(ExifIFD0Directory.TAG_WIN_TITLE),
            xpSubject = windows?.getDescription(ExifIFD0Directory.TAG_WIN_SUBJECT),
            xpComment = windows?.getDescription(ExifIFD0Directory.TAG_WIN_COMMENT),
            imageDescription = windows?.getDescription(ExifIFD0Directory.TAG_IMAGE_DESCRIPTION),
            xmpComment = text("exif:UserComment"),
            userComment = exif?.getDescription(ExifSubIFDDirectory.TAG_USER_COMMENT),
            iptcCaption = iptc?.getString(IptcDirectory.TAG_CAPTION),
        )
        val complete = JpegSegments.headerEnd(bytes)?.let { it <= bytes.size } == true && !metadata.hasErrors()
        return EmbeddedMetadata(date?.value, caption?.value, complete, date?.source, caption?.source)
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

internal data class Field(val source: String, val value: String)

/** Keep the existing caption priority and try other Windows fields before ImageDescription. */
internal fun pickCaption(
    xmp: String?, xpTitle: String?, xpSubject: String?, xpComment: String?, imageDescription: String?,
    title: String? = null, xmpComment: String? = null, userComment: String? = null, iptcCaption: String? = null,
): Field? {
    fun field(name: String, raw: String?) = cleanCaption(raw)?.let { Field(name, it) }
    return field("dc:description", xmp)
        ?: field("dc:title", title)
        ?: field("EXIF.XPTitle", xpTitle)
        ?: field("EXIF.XPSubject", xpSubject)
        ?: field("EXIF.XPComment", xpComment)
        ?: field("exif:UserComment", xmpComment)
        ?: field("EXIF.UserComment", userComment)
        ?: field("IPTC.Caption", iptcCaption)
        ?: field("EXIF.ImageDescription", imageDescription)
}

/** Strip control/NUL chars (incl. the UTF-16 null terminator), normalize whitespace; null if empty. */
internal fun cleanCaption(value: String?): String? = value
    ?.let(::repairLatin1Utf8)
    ?.replace(Regex("\\p{Cntrl}"), " ")
    ?.replace(Regex("\\s+"), " ")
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
