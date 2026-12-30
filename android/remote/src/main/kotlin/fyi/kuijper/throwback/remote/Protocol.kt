package fyi.kuijper.throwback.remote

import fyi.kuijper.throwback.library.Mark
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.InputStream
import java.io.OutputStream

const val APP_ID = "fyi.kuijper.throwback"
const val CONTROL_SOCKET = "$APP_ID.control.v1"
const val MARK_BATCH_SIZE = 25
val SLIDE_SECONDS = 3..30

@Serializable
enum class Action { STATUS, PAUSE, RESUME, NEXT, PREVIOUS, SETTINGS, PHOTO_INDEX, PENDING_MARKS, ACKNOWLEDGE_MARKS }

@Serializable
data class SettingsChange(
    val interval: Int? = null,
    val shuffle: Boolean? = null,
    val captions: Boolean? = null,
) {
    init {
        require(interval == null || interval in SLIDE_SECONDS)
        require(interval != null || shuffle != null || captions != null)
    }
}

@Serializable
data class Command(
    val action: Action,
    val settings: SettingsChange? = null,
    val index: IndexQuery? = null,
    val markIds: List<String>? = null,
) {
    init {
        require((action == Action.SETTINGS) == (settings != null))
        require((action == Action.PHOTO_INDEX) == (index != null))
        require((action == Action.ACKNOWLEDGE_MARKS) == (markIds != null))
        if (markIds != null) {
            require(markIds.size in 1..MARK_BATCH_SIZE && markIds.all { it.isNotBlank() && it.length <= 64 })
        }
    }
}

@Serializable
data class TvSettings(val interval: Int, val shuffle: Boolean, val captions: Boolean)

@Serializable
enum class Screen { SETUP, LOADING, SHOW, SETTINGS, ERROR }

/** Deliberately excludes account, login codes, photos, filenames, URLs and exception messages. */
@Serializable
data class TvStatus(
    val version: String,
    val screen: Screen,
    val paused: Boolean?,
    val syncing: Boolean,
    val indexed: Int,
    val settings: TvSettings,
    /** Failed attempts in a row to read a photo’s description and date. Omitted when zero. */
    val unreadable: Int = 0,
)

@Serializable
data class Reply(
    val status: TvStatus? = null,
    val error: String? = null,
    val index: IndexPage? = null,
    /** Private local transfer only. An acknowledgement returns an empty list. */
    val marks: List<Mark>? = null,
) {
    init {
        require(listOfNotNull(status, error, index, marks).size == 1)
        require(marks == null || marks.size <= MARK_BATCH_SIZE)
    }
}

fun markBatch(marks: List<Mark>): List<Mark> = frameItems(marks, MARK_BATCH_SIZE)

/** writeUTF uses at most three bytes per UTF-16 code unit. Leave room for the envelope and cursor. */
internal inline fun <reified T> frameItems(rows: List<T>, limit: Int): List<T> {
    var remaining = 17_000
    val items = rows.take(limit).takeWhile {
        remaining -= Json.encodeToString(it).length + 1
        remaining >= 0
    }
    require(items.isNotEmpty() || rows.isEmpty() || limit == 0)
    return items
}

// One request and one reply per ADB stream. A two-byte length prefix bounds each frame to 64 KiB.
inline fun <reified T> InputStream.readFrame(): T = Json.decodeFromString(DataInputStream(this).readUTF())

inline fun <reified T> OutputStream.writeFrame(value: T) {
    DataOutputStream(this).writeUTF(Json.encodeToString(value))
    flush()
}
