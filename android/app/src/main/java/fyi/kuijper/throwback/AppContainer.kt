package fyi.kuijper.throwback

import android.app.Application
import fyi.kuijper.throwback.catalog.PlaceResolver
import fyi.kuijper.throwback.db.AppDatabase
import fyi.kuijper.throwback.db.PhotoDao
import fyi.kuijper.throwback.engine.IndexUpdater
import fyi.kuijper.throwback.engine.PhotoProvider
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.library.SourceId
import fyi.kuijper.throwback.music.Music
import fyi.kuijper.throwback.onedrive.OneDrive
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** The Activity and DreamService share one catalog, provider session and playback window. */
class AppContainer(
    app: Application,
    val music: Music = Music(app),
    createProvider: (ProviderContext) -> PhotoProvider = { OneDrive(it) },
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val settings = Settings(app)
    val db = AppDatabase.create(app, OneDrive.legacyOwner(app)).photoDao()
    internal val marks = MarkOutbox(app, db)
    val slideshow = SlideshowEngine(db, scope) { settings.state.value }
    private val places = PlaceResolver(app)
    private val index = IndexUpdater(db, places, slideshow::update)
    val provider = createProvider(ProviderContext(app, scope, db, index, slideshow::revoke, slideshow::recheckFrame, marks::forget))
}

class ProviderContext(
    val app: Application,
    val scope: CoroutineScope,
    val db: PhotoDao,
    val index: IndexUpdater,
    val revoke: (String) -> Unit,
    val recheck: () -> Unit,
    val forgetMarks: suspend (SourceId) -> Unit,
)
