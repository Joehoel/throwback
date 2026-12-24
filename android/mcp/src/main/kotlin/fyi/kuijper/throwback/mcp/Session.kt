package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.library.*
import fyi.kuijper.throwback.jpeg.Coordinates
import fyi.kuijper.throwback.jpeg.Edits
import fyi.kuijper.throwback.tv.Throwback
import kotlinx.serialization.json.*
import java.nio.file.Path
import java.time.MonthDay
import java.util.UUID

/** References are scoped to one stdio connection. Never interpret client input as a provider ID. */
internal class References<T>(private val capacity: Int) {
    private val values = linkedMapOf<String, T>()
    fun add(value: T): String {
        if (values.size >= capacity) values.remove(values.keys.first())
        return UUID.randomUUID().toString().also { values[it] = value }
    }
    operator fun get(key: String) = values[key] ?: throw ToolError("expired_reference")
}

private data class Cursor(val operation: String, val filters: JsonObject, val page: Browse? = null, val after: String? = null)
internal data class Answer(val data: JsonObject, val image: ByteArray? = null)

internal class Session(private val source: LibrarySource, directory: Path) {
    private val library = PhotoLibrary(source)
    private val reviews = Reviews(source, directory)
    private val changes = Changes(source, directory)
    private val cursors = References<Cursor>(64)
    private val events = References<Entry>(512)
    private val photos = References<PhotoRef>(1024)
    private val marks = References<Pair<Mark, PhotoRef>>(512)

    private fun describe(photo: Photo, key: String = photos.add(photo.details.ref)) = buildJsonObject {
        put("photoRef", key)
        put("jpeg", photo.details.jpeg)
        put("description", photo.description?.take(4096))
        put("descriptionSource", if (photo.details.description != null) "provider" else photo.embedded?.captionSource)
        put("embeddedDescription", photo.embedded?.caption?.take(4096))
        put("taken", photo.embedded?.original)
        put("dateSource", photo.embedded?.dateSource)
        put("orientation", photo.embedded?.orientation)
        putJsonObject("status") {
            for (field in metadataFields) {
                put(field.name.lowercase(), photo.presence(field).name.lowercase())
            }
        }
    }

    suspend fun call(name: String, args: JsonObject): Answer {
        fun text(key: String) = args[key]?.jsonPrimitive?.content
        fun required(key: String) = checkNotNull(text(key))
        fun reason(key: String) = text(key)?.let { Reason.valueOf(it.uppercase()) }
        val limit = text("limit")?.toInt() ?: 10
        val year = text("year")?.toInt()
        val filters = JsonObject(args - "cursor" - "limit")
        val cursor = text("cursor")?.let {
            cursors[it].takeIf { c -> c.operation == name && c.filters == filters } ?: throw ToolError("invalid_cursor")
        }
        fun page(key: String, rows: List<JsonObject>, more: Browse? = null, after: String? = null) = buildJsonObject {
            put(key, JsonArray(rows))
            val next = if (more == null && after == null) null else cursors.add(Cursor(name, filters, more, after))
            put("cursor", next)
        }
        val data = when (name) {
            "list_sources" -> {
                source.verifyFolder(source.root)
                buildJsonObject {
                    putJsonArray("sources") {
                        addJsonObject {
                            put("provider", source.id.provider)
                            put("images", source.images)
                            put("writable", source.editor != null)
                        }
                    }
                }
            }
            "list_events" -> {
                val result = library.collections(cursor?.page ?: library.start(), limit, text("search").orEmpty(), year)
                page("events", result.items.map {
                    buildJsonObject {
                        put("eventRef", events.add(it))
                        put("name", it.name.take(512))
                        put("year", it.year)
                    }
                }, result.more)
            }
            "list_photos" -> {
                val day = text("day")?.let {
                    try {
                        MonthDay.parse("--$it")
                    } catch (_: java.time.DateTimeException) {
                        throw ToolError("invalid_input")
                    }
                }
                val start = cursor?.page ?: text("eventRef")?.let {
                    val event = events[it]
                    library.start(event.id, year = event.year)
                } ?: library.start()
                val result = library.photos(start, limit, reason("missing"), year?.let { it..it }, day)
                page("photos", result.items.map { describe(it) }, result.more)
            }
            "get_photo" -> {
                val key = required("photoRef")
                describe(library.get(photos[key]), key)
            }
            "get_preview" -> {
                if (!source.images) throw ToolError("images_disabled")
                val ref = photos[required("photoRef")]
                val image = preview(source.original(ref).second)
                source.verify(ref)
                if (!source.images) throw ToolError("images_disabled")
                return Answer(args, image)
            }
            "import_marks" -> {
                val tv = Throwback().tv(required("device"))
                val delivery = reviews.receive(tv.pendingMarks(), tv::acknowledgeMarks)
                buildJsonObject {
                    put("received", delivery.received)
                    put("added", delivery.added)
                    put("skipped", delivery.skipped)
                }
            }
            "list_marks" -> {
                val entries = reviews.entries(reason("reason"), text("resolved") == "true", cursor?.after)
                val batch = entries.take(limit)
                val refs = reviews.accessible(batch.map { it.mark })
                val rows = batch.mapNotNull { review ->
                    val mark = review.mark
                    val ref = refs[mark.photo] ?: return@mapNotNull null
                    buildJsonObject {
                        put("markRef", marks.add(mark to ref))
                        put("photoRef", photos.add(ref))
                        put("reason", mark.reason.name.lowercase())
                        put("markedAt", mark.markedAt)
                        put("resolved", review.resolved)
                    }
                }
                page("marks", rows, after = if (entries.size > limit) batch.last().mark.id else null)
            }
            "resolve_mark" -> {
                val (mark, ref) = marks[required("markRef")]
                reviews.resolve(mark, ref)
                buildJsonObject { put("resolved", true) }
            }
            "prepare_changes" -> {
                val latitude = text("latitude")?.toDouble()
                val longitude = text("longitude")?.toDouble()
                if ((latitude == null) != (longitude == null)) throw ToolError("invalid_input")
                val edits = Edits(
                    description = text("description"),
                    location = if (latitude != null && longitude != null) Coordinates(latitude, longitude) else null,
                    rotate = text("rotate")?.toInt(),
                    clearDescription = text("clearDescription") == "true",
                    clearLocation = text("clearLocation") == "true",
                )
                changes.prepare(photos[required("photoRef")], edits)
            }
            "apply_changes" -> {
                val updated = changes.apply(required("proposalRef"))
                buildJsonObject {
                    put("photoRef", photos.add(updated))
                    put("verified", true)
                }
            }
            "verify_change" -> {
                val status = changes.verify(photos[required("photoRef")])
                buildJsonObject { put("status", status) }
            }
            else -> throw ToolError("unknown_tool")
        }
        return Answer(data)
    }
}
