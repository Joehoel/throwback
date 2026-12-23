package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.FolderSuggestion
import fyi.kuijper.throwback.db.EmbeddedMetadata
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.render.SlideImage
import kotlinx.coroutines.flow.StateFlow

/** An account can outlive a folder selection. Only a verified selection yields a PhotoSource. */
interface PhotoProvider {
    val account: StateFlow<Account>
    val sources: StateFlow<List<PhotoSource>>
    val browser: FolderBrowser
    suspend fun connect(ui: ConnectionUi): PhotoSource?
    fun select(folderId: String?, path: String? = null): PhotoSource?
    suspend fun disconnect()
}

enum class Account { Connected, Expired, Disconnected }
data class SignInCode(val userCode: String, val verificationUri: String)
data class Folder(val id: String, val name: String, val childCount: Int)

data class FolderSelection(val id: String, val path: String)

interface ConnectionUi {
    fun showCode(code: SignInCode)
    suspend fun chooseFolder(): FolderSelection?
}

interface FolderBrowser {
    val name: String
    suspend fun listFolders(folderId: String?): List<Folder>
    suspend fun suggestions(): List<FolderSuggestion>
}

/** Only work with a fixed set of items has a denominator. The next phase replaces a finished batch. */
data class Progress(val done: Int, val total: Int) {
    init { require(done in 0 until total) }
}

sealed interface IndexPhase {
    data object Idle : IndexPhase
    data object CheckingChanges : IndexPhase
    data class Scanning(val folder: String, val processed: Int) : IndexPhase
    data class Rescanning(val folder: String, val knownPhotos: Progress) : IndexPhase
    data class ProcessingChanges(val files: Progress) : IndexPhase
    data class ResolvingPlaces(val locations: Progress) : IndexPhase
    data object Finishing : IndexPhase
    data class Failed(val cause: Exception, val rootMissing: Boolean = false) : IndexPhase
}

data class SourceStatus(
    val phase: IndexPhase = IndexPhase.Idle,
    val indexed: Int = 0,
    val lastCheckedAt: Long? = null,
    val located: Int = 0,
    val geocoded: Int = 0,
) {
    val syncing get() = phase != IndexPhase.Idle && phase !is IndexPhase.Failed
    val failure get() = (phase as? IndexPhase.Failed)?.cause
    val rootMissing get() = (phase as? IndexPhase.Failed)?.rootMissing == true
}

enum class Failure { SignIn, CodeExpired, Declined, Login, Forbidden, Missing, Busy, Unavailable }
open class SourceFailure(val reason: Failure) : Exception(reason.name)
open class PhotoUnavailable : Exception()

/** Scope identifies a catalog membership. The same item can belong to several scopes. */
data class SourceId(val provider: String, val account: String, val library: String) {
    internal val prefix = listOf(provider, account, library).joinToString("") { "${it.length}:$it" }
}

interface PhotoSource {
    val id: SourceId
    val selectionId: String
    val folderPath: String? get() = null
    suspend fun refreshFolderPath() {}
    val scopeId: String
    val photos: Photos get() = Photos.from(this)
    val status: StateFlow<SourceStatus>
    suspend fun refresh()
    suspend fun reconnect(ui: ConnectionUi)
    suspend fun disconnect()
    suspend fun prepare(photo: PhotoRow, size: ImageSize): PreparedPhoto
    suspend fun metadata(photo: PhotoRow): EmbeddedMetadata?
}

data class ImageSize(val longestEdge: Int = 1920)

/** Holding a decoded bitmap confers no right to display it. Check again on every replay. */
class PreparedPhoto(private val image: SlideImage, private val verify: suspend () -> Unit) {
    suspend fun forDisplay(): SlideImage {
        verify()
        return image
    }
    internal val bytes: Long get() = image.bytes
}
