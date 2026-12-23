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

data class SourceStatus(
    val syncing: Boolean = false,
    val indexed: Int = 0,
    val processed: Int = 0,
    /** Wall-clock milliseconds of the last successful check of this selection. */
    val lastCheckedAt: Long? = null,
    /** Relative path during a full scan. Empty at the root, null outside the crawl. */
    val scanningFolder: String? = null,
    val located: Int = 0,
    val geocoded: Int = 0,
    val failure: Exception? = null,
    val rootMissing: Boolean = false,
)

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
