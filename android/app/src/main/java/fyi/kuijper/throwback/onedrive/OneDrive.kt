package fyi.kuijper.throwback.onedrive

import android.app.Application
import android.graphics.Bitmap
import coil3.SingletonImageLoader
import fyi.kuijper.throwback.ProviderContext
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.ConnectionUi
import fyi.kuijper.throwback.engine.FolderBrowser
import fyi.kuijper.throwback.engine.PhotoProvider
import fyi.kuijper.throwback.engine.PhotoSource
import fyi.kuijper.throwback.engine.PhotoUnavailable
import fyi.kuijper.throwback.engine.Photos
import fyi.kuijper.throwback.engine.PreparedPhoto
import fyi.kuijper.throwback.library.SourceId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/** Account and folder changes are serialized on main, shared by both TV hosts. */
internal class OneDrive(
    private val context: ProviderContext,
    transport: GraphHttp? = null,
    private val decoder: (suspend (String) -> Bitmap?)? = null,
) : PhotoProvider {
    internal val store = TokenStore(context.app)
    internal val session = Session(store, ::restore) { forget() }
    private val http = transport ?: OkHttpGraphHttp(session::accessToken)
    private val downloads = Semaphore(2)
    private val graph = GraphClient(http)
    private val sync = SyncEngine(
        context.db, GraphSync(http), context.index, context.scope,
        onReauth = ::expire, recheckFrame = context.recheck, onMissingRoot = ::revoke,
    )
    private val active = MutableStateFlow<List<PhotoSource>>(emptyList())
    override val sources = active.asStateFlow()
    override val account = session.status
    override val browser: FolderBrowser = object : FolderBrowser by graph {
        override suspend fun listFolders(folderId: String?) = authenticated { graph.listFolders(folderId) }
        override suspend fun suggestions() = authenticated { graph.suggestions() }
    }

    init {
        restore()
        // Renewing the login takes half a second on a TV. Do it while Room opens.
        if (transport == null && active.value.isNotEmpty()) context.scope.launch {
            try {
                authenticated { session.accessToken() }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The first photo tries again and reports the failure.
            }
        }
    }

    private fun revoke() {
        active.value.forEach { context.revoke(it.scopeId) }
    }

    private fun restore() {
        active.value = listOfNotNull(store.root?.let { Source(it) })
    }

    override suspend fun connect(ui: ConnectionUi): PhotoSource? {
        if (!store.isConnected) {
            session.signIn(ui)
            active.value.singleOrNull()?.let { return it }
        }
        val identity = store.identity
        val folder = ui.chooseFolder() ?: return null
        currentCoroutineContext().ensureActive()
        if (!store.isConnected || identity != store.identity) return null
        return select(folder.id, folder.path)
    }

    override fun select(folderId: String?, path: String?): PhotoSource? {
        if (folderId != store.folderId) {
            sync.reset()
            revoke()
            store.selectFolder(folderId, path)
            restore()
        } else if (path != null) {
            store.selectFolder(folderId, path)
        }
        return active.value.singleOrNull()
    }

    private suspend fun <T> authenticated(block: suspend () -> T): T = try {
        block()
    } catch (e: OneDriveAuth.ReauthRequired) {
        currentCoroutineContext().ensureActive()
        expire()
        throw e
    }

    private fun detach() {
        sync.reset()
        revoke()
        active.value = emptyList()
    }

    internal fun expire() {
        detach()
        session.invalidate()
    }

    private suspend fun forget(owner: SourceId? = store.sourceId) {
        detach()
        sync.awaitStopped()
        context.index.clearLocations()
        if (owner != null) {
            context.db.forget(owner.prefix)
            context.forgetMarks(owner)
        }
        // Old releases wrote signed URLs to disk.
        withContext(Dispatchers.IO) { SingletonImageLoader.get(context.app).diskCache?.clear() }
    }

    override suspend fun disconnect() = withContext(NonCancellable) {
        val owner = store.sourceId
        session.clear()
        forget(owner)
    }

    private inner class Source(private val root: LibraryRoot) : PhotoSource {
        private val media = GraphMedia(http, root)
        override val id = checkNotNull(store.sourceId)
        override val scopeId = root.scopeId
        override val selectionId = root.folderId
        override val folderPath get() = store.folderPath(selectionId)
        override val photos = Photos.from(this)
        override val status = sync.state

        private fun checkActive() {
            if (active.value.singleOrNull() !== this || store.root != root) throw PhotoUnavailable()
        }

        override suspend fun refresh() {
            checkActive()
            sync.refresh(root)
        }

        // Older selections and renamed folders can be resolved without delaying playback.
        override suspend fun refreshFolderPath() {
            checkActive()
            val relative = authenticated { GraphAccess(http, root).rootPath() } ?: return
            checkActive()
            val path = "${graph.name}/$relative"
            if (path != folderPath) store.selectFolder(selectionId, path)
        }

        override suspend fun prepare(photo: PhotoRow): PreparedPhoto {
            checkActive()
            require(photo.rootId == scopeId)
            val image = downloads.withPermit {
                authenticated {
                    loadSlide(context.app, {
                        checkActive()
                        media.thumbnailUrl(photo) ?: throw GraphFailure(404)
                    }, photo.id, decoder)
                }
            }
            return PreparedPhoto(image) {
                checkActive()
                authenticated { media.verify(photo) }
                checkActive()
            }
        }

        override suspend fun metadata(photo: PhotoRow) = authenticated {
            checkActive()
            require(photo.rootId == scopeId)
            media.metadata(photo).also { checkActive() }
        }
    }

    companion object {
        fun legacyOwner(app: Application) = TokenStore(app).sourceId?.prefix
    }
}
