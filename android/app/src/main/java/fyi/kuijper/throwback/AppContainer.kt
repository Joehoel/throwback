package fyi.kuijper.throwback

import android.app.Application
import android.graphics.Bitmap
import coil3.SingletonImageLoader
import fyi.kuijper.throwback.db.AppDatabase
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.engine.SyncEngine
import fyi.kuijper.throwback.onedrive.GraphClient
import fyi.kuijper.throwback.onedrive.GraphHttp
import fyi.kuijper.throwback.onedrive.GraphMedia
import fyi.kuijper.throwback.onedrive.GraphSync
import fyi.kuijper.throwback.onedrive.OkHttpGraphHttp
import fyi.kuijper.throwback.onedrive.PlaceResolver
import fyi.kuijper.throwback.onedrive.Session
import fyi.kuijper.throwback.onedrive.TokenStore
import fyi.kuijper.throwback.ui.loadSlide
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.withContext

/**
 * Process-wide layer owning one instance of each collaborator + engine, so the Activity and the
 * screensaver [dream.ThrowbackDreamService] share the same session, index and running slideshow. The
 * engines run on a process scope, not viewModelScope, so the show survives the Activity↔Dream transition.
 */
class AppContainer(
    private val app: Application,
    transport: GraphHttp? = null,
    decoder: (suspend (String) -> Bitmap?)? = null,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val settings = Settings(app)
    val store = TokenStore(app)
    val db = AppDatabase.create(app).photoDao()
    val session = Session(store) { clearIndex() }
    // One shared Graph transport (token, retry, pagination, error translation) under all Graph modules.
    private val graphHttp = transport ?: OkHttpGraphHttp(session::accessToken)
    val graph = GraphClient(graphHttp)

    private val media = GraphMedia(graphHttp)
    private val graphSync = GraphSync(graphHttp)
    private val placeResolver = PlaceResolver(app)

    val slideshow = SlideshowEngine(db, media, scope, { root, id ->
        loadSlide(app, media, root, id, decoder)
    }, ::expire) { settings.state.value }
    val sync = SyncEngine(
        db, graphSync, IndexUpdater(db, placeResolver, slideshow::update), scope,
        onReauth = ::expire,
        recheckFrame = slideshow::recheckFrame,
        onMissingRoot = slideshow::reset,
    )

    fun expire() {
        sync.reset()
        slideshow.reset()
        session.invalidate()
    }

    suspend fun clearIndex() {
        sync.reset()
        slideshow.reset()
        sync.awaitStopped()
        placeResolver.clear()
        db.clearAll()
        // Previous releases also let Coil persist signed URL entries on disk.
        withContext(Dispatchers.IO) {
            SingletonImageLoader.get(app).diskCache?.clear()
        }
    }
}
