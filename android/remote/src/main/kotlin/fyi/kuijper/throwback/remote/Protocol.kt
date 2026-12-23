package fyi.kuijper.throwback.remote

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.InputStream
import java.io.OutputStream

const val APP_ID = "fyi.kuijper.throwback"
const val CONTROL_SOCKET = "$APP_ID.control.v1"
val SLIDE_SECONDS = 3..30

@Serializable
enum class Action { STATUS, PAUSE, RESUME, NEXT, PREVIOUS, SETTINGS, PHOTO_INDEX }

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
data class Command(val action: Action, val settings: SettingsChange? = null, val index: IndexQuery? = null) {
    init {
        require((action == Action.SETTINGS) == (settings != null))
        require((action == Action.PHOTO_INDEX) == (index != null))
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
)

@Serializable
data class Reply(val status: TvStatus? = null, val error: String? = null, val index: IndexPage? = null) {
    init { require(listOfNotNull(status, error, index).size == 1) }
}

// One request and one reply per ADB stream. A two-byte length prefix bounds each frame to 64 KiB.
inline fun <reified T> InputStream.readFrame(): T = Json.decodeFromString(DataInputStream(this).readUTF())

inline fun <reified T> OutputStream.writeFrame(value: T) {
    DataOutputStream(this).writeUTF(Json.encodeToString(value))
    flush()
}
