package fyi.kuijper.throwback.library

import kotlinx.serialization.Serializable

/** Two selections on one drive share identities, even when their permissions differ. */
@Serializable
data class SourceId(val provider: String, val account: String, val library: String) {
    @kotlinx.serialization.Transient val prefix: String = listOf(provider, account, library).joinToString("") { "${it.length}:$it" }
}

@Serializable
data class PhotoId(val source: SourceId, val item: String)

@Serializable
enum class Reason { DESCRIPTION, DATE, LOCATION, ORIENTATION, GENERAL }

@Serializable
data class Mark(val id: String, val photo: PhotoId, val reason: Reason, val markedAt: Long, val version: String?)

/** Only usable through the authenticated source that issued it. Never accepted as MCP input. */
data class PhotoRef(val photo: PhotoId, val version: String)
data class Entry(val id: String, val name: String, val folder: Boolean, val year: Int? = null)
data class Page(val entries: List<Entry>, val next: String?)
data class PhotoDetails(
    val ref: PhotoRef, val name: String, val description: String?, val size: Long, val jpeg: Boolean,
)

/** One configured grant. Cursors stay inside the process. Every read enforces this grant. */
interface LibrarySource {
    val id: SourceId
    val root: String
    val images: Boolean
    val editor: PhotoEditor? get() = null
    suspend fun verifyFolder(folder: String)
    suspend fun list(folder: String, cursor: String?): Page
    suspend fun inspect(item: String): PhotoDetails
    suspend fun read(ref: PhotoRef, limit: Int): ByteArray
    suspend fun verify(ref: PhotoRef)
}

/** Call beforeUpload once, after preconditions succeed and before transmitting any bytes. */
fun interface PhotoEditor {
    suspend fun replace(ref: PhotoRef, bytes: ByteArray, beforeUpload: () -> Unit): PhotoRef
}
