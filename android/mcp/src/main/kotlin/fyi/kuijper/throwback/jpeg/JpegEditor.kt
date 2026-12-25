package fyi.kuijper.throwback.jpeg

import com.adobe.internal.xmp.XMPConst
import com.adobe.internal.xmp.XMPMetaFactory
import com.adobe.internal.xmp.options.ParseOptions
import com.adobe.internal.xmp.options.SerializeOptions
import com.drew.imaging.ImageMetadataReader
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.exif.GpsDirectory
import com.drew.metadata.xmp.XmpDirectory
import fyi.kuijper.throwback.library.ExifCaption
import fyi.kuijper.throwback.library.cleanCaption
import java.nio.ByteBuffer
import javax.xml.stream.XMLInputFactory
import javax.xml.stream.XMLStreamConstants
import kotlin.math.abs

data class Coordinates(val latitude: Double, val longitude: Double)
data class Edits(
    val description: String? = null,
    val location: Coordinates? = null,
    val rotate: Int? = null,
    val clearDescription: Boolean = false,
    val clearLocation: Boolean = false,
)

object JpegEditor {
    /** Never expose partial output or include untrusted metadata in an error. */
    fun edit(original: ByteArray, edits: Edits): ByteArray = try {
        require(edits != Edits())
        // Write the text as the TV reads it, without newlines or outer whitespace.
        val changes = edits.copy(description = edits.description?.let { requireNotNull(cleanCaption(it)) })
        require(changes.description == null || !changes.clearDescription)
        changes.location?.let {
            require(!changes.clearLocation && it.latitude in -90.0..90.0 && it.longitude in -180.0..180.0)
        }
        changes.rotate?.let { require(it == 90 || it == 180 || it == 270) }
        val edited = Jpeg(original).replace(changes)
        verify(original, edited, changes)
        edited
    } catch (_: Exception) {
        throw IllegalArgumentException("Unsupported JPEG or unverifiable metadata change")
    }

    private fun verify(original: ByteArray, edited: ByteArray, changes: Edits) {
        val before = requireNotNull(ExifCaption.read(original))
        val after = requireNotNull(ExifCaption.read(edited))
        require(before.original == after.original)
        val expected = if (changes.clearDescription) null else changes.description ?: before.caption
        require(after.caption == expected)
        require((after.orientation ?: 1) == rotated(before.orientation ?: 1, changes.rotate ?: 0))

        val metadata = ImageMetadataReader.readMetadata(edited.inputStream())
        require(metadata.directories.none {
            it.hasErrors() && (it is ExifIFD0Directory || it is XmpDirectory || it is GpsDirectory)
        })
        val gps = metadata.getFirstDirectoryOfType(GpsDirectory::class.java)
        changes.location?.let {
            val location = requireNotNull(gps?.geoLocation)
            require(abs(location.latitude - it.latitude) < 1e-7 && abs(location.longitude - it.longitude) < 1e-7)
        }
        if (changes.clearLocation) require(gps == null || (1..4).none { gps.containsTag(it) })
        if (changes.description != null || changes.clearDescription) {
            val exif = metadata.getFirstDirectoryOfType(ExifIFD0Directory::class.java)
            for (tag in listOf(ExifIFD0Directory.TAG_WIN_TITLE, ExifIFD0Directory.TAG_WIN_SUBJECT)) {
                require(exif?.getDescription(tag)?.trimEnd('\u0000') == expected)
            }
            val xmp = metadata.getFirstDirectoryOfType(XmpDirectory::class.java)?.xmpProperties.orEmpty()
            require(xmp["dc:description[1]"] == expected && xmp["dc:title[1]"] == expected)
        }
    }
}

private val exifPrefix = "Exif\u0000\u0000".toByteArray()
private val xmpPrefix = "http://ns.adobe.com/xap/1.0/\u0000".toByteArray()
private val extendedPrefix = "http://ns.adobe.com/xmp/extension/\u0000".toByteArray()

/** Keep every byte outside the two managed APP1 segments, including all progressive scans. */
private class Jpeg(private val bytes: ByteArray) {
    private var exif: IntRange? = null
    private var xmp: IntRange? = null
    private var extended: ByteBuffer? = null
    private var extensionId: String? = null
    private var insert = 2

    private fun byte(i: Int) = bytes[i].toInt() and 255
    private fun short(i: Int) = byte(i) * 256 + byte(i + 1)

    init {
        require(short(0) == 0xffd8)
        var frame = false
        var scanned = false
        var pos = 2
        while (true) {
            require(byte(pos++) == 255)
            while (byte(pos) == 255) pos++
            val marker = byte(pos++)
            val start = pos - 2
            if (marker == 0xd9) {
                require(scanned && pos == bytes.size)
                break
            }
            require(marker in 0xc0..0xfe && marker !in 0xd0..0xd8)
            val length = short(pos)
            val end = pos + length
            require(length >= 2 && end <= bytes.size)
            pos += 2
            fun starts(prefix: ByteArray) = pos + prefix.size <= end && prefix.indices.all { prefix[it] == bytes[pos + it] }
            when (marker) {
                0xe0 -> if (start == insert) insert = end
                0xe1 -> {
                    require(!scanned)
                    when {
                        starts(exifPrefix) -> { require(exif == null); exif = start until end }
                        starts(xmpPrefix) -> { require(xmp == null); xmp = start until end }
                        starts(extendedPrefix) -> extension(pos + extendedPrefix.size, end)
                    }
                }
                0xc0, 0xc1, 0xc2 -> {
                    require(!frame && length >= 11 && length == 8 + 3 * byte(pos + 5))
                    require(short(pos + 1) > 0 && short(pos + 3) > 0)
                    frame = true
                }
                0xda -> {
                    require(frame && length >= 8 && length == 6 + 2 * byte(pos))
                    scanned = true
                    pos = end
                    while (byte(pos) != 255 || byte(pos + 1) == 0 || byte(pos + 1) in 0xd0..0xd7) {
                        pos += if (byte(pos) == 255) 2 else 1
                    }
                    require(pos > end)
                    continue
                }
            }
            pos = end
        }
    }

    // Accept one bounded, contiguous extended XMP document. Its original APP1 chunks stay untouched.
    private fun extension(start: Int, end: Int) {
        require(start + 40 < end)
        val id = bytes.decodeToString(start, start + 32)
        val header = ByteBuffer.wrap(bytes, start + 32, 8)
        val size = header.int
        require(id.matches(Regex("[0-9A-F]{32}")) && size in 1..minOf(bytes.size, 4_194_304))
        if (extended == null) {
            extended = ByteBuffer.allocate(size)
            extensionId = id
        }
        val data = checkNotNull(extended)
        require(id == extensionId && size == data.capacity() && header.int == data.position())
        data.put(bytes, start + 40, end - start - 40)
    }

    fun replace(edits: Edits): ByteArray {
        val oldExif = exif?.let { bytes.copyOfRange(it.first + 4 + exifPrefix.size, it.last + 1) }
        val oldXmp = xmp?.let { bytes.copyOfRange(it.first + 4 + xmpPrefix.size, it.last + 1) }
        val updated = mutableListOf<Pair<IntRange, ByteArray>>()
        fun app1(range: IntRange?, prefix: ByteArray, payload: ByteArray) {
            val length = 2 + prefix.size + payload.size
            require(length <= 65535)
            val segment = ByteBuffer.allocate(length + 2).putShort(0xffe1.toShort()).putShort(length.toShort())
                .put(prefix).put(payload).array()
            updated.add((range ?: (insert until insert)) to segment)
        }
        if (oldExif != null || edits.description != null || edits.location != null || edits.rotate != null) {
            val tiff = oldExif?.let { Exif(it) } ?: Exif()
            app1(exif, exifPrefix, tiff.edit(edits))
        }
        exif?.let { insert = it.last + 1 }
        require(extended?.hasRemaining() != true)
        updateXmp(oldXmp, edits, extensionId, extended?.array())?.let { app1(xmp, xmpPrefix, it) }

        val output = ByteBuffer.allocate(bytes.size + updated.sumOf { (range, data) -> data.size - range.count() })
        var pos = 0
        for ((range, segment) in updated.sortedWith(compareBy({ it.first.first }, { it.first.last }))) {
            output.put(bytes, pos, range.first - pos).put(segment)
            pos = range.last + 1
        }
        return output.put(bytes, pos, bytes.size - pos).array()
    }
}

private fun updateXmp(packet: ByteArray?, edits: Edits, extensionId: String?, extension: ByteArray?): ByteArray? {
    val strict = ParseOptions().setDisallowDoctype(true).setAcceptLatin1(false)
        .setFixControlChars(false).setStrictAliasing(true).setOmitNormalization(true)
    fun parse(bytes: ByteArray) = XMPMetaFactory.parseFromBuffer(bytes, strict).also {
        // The XMP reader accepts arbitrary XML without RDF as an empty packet.
        val xml = XMLInputFactory.newDefaultFactory().apply {
            setProperty(XMLInputFactory.SUPPORT_DTD, false)
            setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false)
        }.createXMLStreamReader(bytes.inputStream())
        try {
            xml.nextTag()
            val wrapped = xml.namespaceURI == "adobe:ns:meta/" && xml.localName == "xmpmeta"
            if (wrapped) xml.nextTag()
            xml.require(XMLStreamConstants.START_ELEMENT, XMPConst.NS_RDF, "RDF")
            // Reject unparsed siblings that would be discarded during serialization.
            var depth = 1
            while (depth > 0) when (xml.next()) {
                XMLStreamConstants.START_ELEMENT -> depth++
                XMLStreamConstants.END_ELEMENT -> depth--
            }
            if (wrapped) require(xml.nextTag() == XMLStreamConstants.END_ELEMENT)
        } finally {
            xml.close()
        }
    }
    val xmp = packet?.let(::parse) ?: XMPMetaFactory.create()
    require(xmp.getPropertyString(XMPConst.NS_XMP_NOTE, "HasExtendedXMP") == extensionId)
    val extra = extension?.let(::parse)
    val fields = listOf("description", "title")
    // Reject other representations of the same fields rather than leave conflicting values.
    for (doc in listOfNotNull(xmp, extra)) {
        if (edits.rotate != null) require(!doc.doesPropertyExist(XMPConst.NS_TIFF, "Orientation"))
        if (edits.location != null || edits.clearLocation) {
            require(!doc.doesPropertyExist(XMPConst.NS_EXIF, "GPSLatitude"))
            require(!doc.doesPropertyExist(XMPConst.NS_EXIF, "GPSLongitude"))
        }
    }
    if (edits.description == null && !edits.clearDescription) return null
    require(fields.none { extra?.doesPropertyExist(XMPConst.NS_DC, it) == true })
    if (edits.clearDescription && fields.none { xmp.doesPropertyExist(XMPConst.NS_DC, it) }) return null
    val options = SerializeOptions().setOmitPacketWrapper(true).setSort(true)
    for (field in fields) {
        val shape = xmp.getProperty(XMPConst.NS_DC, field)?.options ?: continue
        require(shape.isSimple || shape.isArrayAltText && xmp.countArrayItems(XMPConst.NS_DC, field) <= 1)
        xmp.deleteProperty(XMPConst.NS_DC, field)
    }
    val preserved = XMPMetaFactory.serializeToBuffer(xmp, options)
    edits.description?.let { text ->
        for (field in fields) xmp.setLocalizedText(XMPConst.NS_DC, field, null, "x-default", text)
    }
    val result = XMPMetaFactory.serializeToBuffer(xmp, options)
    val reread = XMPMetaFactory.parseFromBuffer(result, strict)
    for (field in fields) reread.deleteProperty(XMPConst.NS_DC, field)
    require(preserved.contentEquals(XMPMetaFactory.serializeToBuffer(reread, options)))
    return result
}
