package fyi.kuijper.throwback.mcp

import com.drew.imaging.ImageMetadataReader
import com.drew.metadata.exif.GpsDirectory
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.xmp.XmpDirectory
import fyi.kuijper.throwback.jpeg.Edits
import fyi.kuijper.throwback.jpeg.JpegEditor
import fyi.kuijper.throwback.library.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.awt.GraphicsEnvironment
import java.awt.Image
import java.nio.file.Path
import java.security.MessageDigest
import java.util.HexFormat
import java.util.UUID
import javax.swing.*

private fun ByteArray.digest() = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(this))

/** Keep only fingerprints on disk, never originals, coordinates, proposed text or reusable approval. */
@Serializable
private data class Pending(val photo: PhotoId, val original: String, val expected: String)
private data class Proposal(val ref: PhotoRef, val edits: Edits, val pending: Pending)

private fun fields(bytes: ByteArray) = buildJsonObject {
    val data = checkNotNull(ExifCaption.read(bytes))
    put("description", data.caption)
    put("orientation", data.orientation ?: 1)
    put("location", when (data.located) {
        true -> "present"
        false -> "missing"
        null -> "unknown"
    })
}

internal class Changes(
    private val source: LibrarySource,
    directory: Path,
    private val confirm: (String, ByteArray) -> Boolean = ::confirmLocally,
) {
    private val proposals = linkedMapOf<String, Proposal>()
    private val journal = LocalFile(directory.resolve("changes.json"))
    private fun pending() = journal.read()?.let { Json.decodeFromString<List<Pending>>(it) }.orEmpty()

    suspend fun prepare(ref: PhotoRef, edits: Edits): JsonObject {
        proposals.values.removeAll { it.ref.photo == ref.photo }
        journal.locked { if (pending().any { it.photo == ref.photo }) throw ToolError("verification_required") }
        val (details, original) = source.original(ref)
        val edited = try {
            // The approval window has to show the original. Refuse now if it cannot.
            preview(original)
            JpegEditor.edit(original, edits)
        } catch (_: Exception) {
            throw ToolError("unsupported_edit")
        }
        if (edited.size > MAX_JPEG || edited.contentEquals(original)) throw ToolError("no_supported_change")
        val key = UUID.randomUUID().toString()
        val record = Pending(ref.photo, original.digest(), edited.digest())
        val result = buildJsonObject {
            put("proposalRef", key)
            put("before", fields(original))
            put("after", fields(edited))
            put("locationChanged", edits.location != null || edits.clearLocation)
            put("providerDescription", details.description?.take(4096))
            put("writable", source.editor != null)
        }
        source.verify(ref)
        if (proposals.size >= 32) proposals.remove(proposals.keys.first())
        proposals[key] = Proposal(ref, edits, record)
        return result
    }

    suspend fun apply(key: String): PhotoRef {
        val (ref, edits, record) = proposals.remove(key) ?: throw ToolError("expired_proposal")
        val editor = source.editor ?: throw ToolError("read_only")
        val (details, original) = source.original(ref)
        val edited = JpegEditor.edit(original, edits)
        check(original.digest() == record.original && edited.digest() == record.expected)
        if (!confirm(difference(details, original, edited), original)) throw ToolError("approval_required")

        // Serialize the last permission check, upload and read-back across local MCP processes.
        return journal.locked {
            val previous = pending()
            if (previous.any { it.photo == ref.photo }) throw ToolError("verification_required")
            source.verify(ref)
            val updated = editor.replace(ref, edited) {
                journal.save(Json.encodeToString(previous + record))
            }
            check(updated.photo == ref.photo && updated.version != ref.version)
            check(source.original(updated).second.digest() == record.expected)
            source.verify(updated)
            journal.save(Json.encodeToString(previous))
            updated
        }
    }

    /** After a lost reply only observe. A third, unexpected file stays blocked. */
    suspend fun verify(ref: PhotoRef): String = journal.locked {
        val records = pending()
        val record = records.singleOrNull { it.photo == ref.photo }
        if (record == null) {
            source.verify(ref)
            return@locked "no_pending_change"
        }
        val digest = source.original(ref).second.digest()
        source.verify(ref)
        val status = when (digest) {
            record.expected -> "verified"
            record.original -> "unchanged"
            else -> return@locked "conflict"
        }
        journal.save(Json.encodeToString(records - record))
        status
    }
}

// File names and descriptions are data. Quote newlines and directional controls in the trusted UI.
private fun quoted(value: String?) = JsonPrimitive(value).toString().map {
    if (it.category == CharCategory.FORMAT || it.isISOControl()) "\\u" + it.code.toString(16).padStart(4, '0')
    else it.toString()
}.joinToString("")

private fun difference(details: PhotoDetails, before: ByteArray, after: ByteArray) = buildString {
    fun show(label: String, bytes: ByteArray) {
        val data = checkNotNull(ExifCaption.read(bytes))
        val metadata = ImageMetadataReader.readMetadata(bytes.inputStream())
        val gps = metadata.getFirstDirectoryOfType(GpsDirectory::class.java)
        val exif = metadata.getFirstDirectoryOfType(ExifIFD0Directory::class.java)
        val xmp = metadata.getFirstDirectoryOfType(XmpDirectory::class.java)?.xmpProperties.orEmpty()
        appendLine(label)
        appendLine("Beschrijving     " + quoted(data.caption))
        val captions = mapOf(
            "dc:description" to (xmp["dc:description[1]"] ?: xmp["dc:description"]),
            "dc:title" to (xmp["dc:title[1]"] ?: xmp["dc:title"]),
            "XPTitle" to exif?.getDescription(ExifIFD0Directory.TAG_WIN_TITLE),
            "XPSubject" to exif?.getDescription(ExifIFD0Directory.TAG_WIN_SUBJECT),
            "ImageDescription" to exif?.getDescription(ExifIFD0Directory.TAG_IMAGE_DESCRIPTION),
        )
        for ((key, value) in captions) {
            if (value != null && value != data.caption) appendLine("    $key    " + quoted(value))
        }
        appendLine("Oriëntatie       " + (data.orientation ?: 1))
        appendLine("Locatie          " + (gps?.geoLocation?.let { "${it.latitude}, ${it.longitude}" } ?: "—"))
    }
    appendLine("Bestand          " + quoted(details.name))
    appendLine("Versie           " + quoted(details.ref.version))
    details.description?.let { appendLine("De tv geeft voorrang aan de providertekst " + quoted(it)) }
    appendLine()
    show("Huidig", before)
    appendLine()
    show("Na opslaan", after)
}

private fun confirmLocally(text: String, original: ByteArray): Boolean {
    if (GraphicsEnvironment.isHeadless()) return false
    val image = ImageIcon(preview(original))
    val thumbnail = ImageIcon(image.image.getScaledInstance(
        if (image.iconWidth >= image.iconHeight) 260 else -1,
        if (image.iconWidth >= image.iconHeight) -1 else 260, Image.SCALE_SMOOTH,
    ))
    var approved = false
    SwingUtilities.invokeAndWait {
        val details = JTextArea(text, 16, 64).apply {
            isEditable = false
            lineWrap = true
            caretPosition = 0
        }
        val options = arrayOf("Annuleren", "Eén keer opslaan")
        approved = JOptionPane.showOptionDialog(null, arrayOf<Any>(thumbnail, JScrollPane(details)),
            "Throwback · Controleer de wijziging", JOptionPane.DEFAULT_OPTION, JOptionPane.PLAIN_MESSAGE,
            null, options, options.first()) == 1
    }
    return approved
}
