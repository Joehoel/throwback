package fyi.kuijper.throwback

import android.graphics.Bitmap
import android.graphics.Color
import android.os.SystemClock
import android.util.Log
import android.view.SurfaceView
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasProgressBarRangeInfo
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.core.view.descendants
import androidx.lifecycle.ViewModelStore
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.PhotoProvider
import fyi.kuijper.throwback.engine.PhotoSource
import fyi.kuijper.throwback.library.Reason
import fyi.kuijper.throwback.remote.MARK_BATCH_SIZE
import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.IndexQuery
import fyi.kuijper.throwback.onedrive.DriveIdentity
import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.GraphHttp
import fyi.kuijper.throwback.onedrive.OneDrive
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import fyi.kuijper.throwback.ui.ConnectFlow
import fyi.kuijper.throwback.ui.screens.IndexBar
import fyi.kuijper.throwback.ui.screens.IndexIcon
import fyi.kuijper.throwback.ui.theme.ThrowbackTheme
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** Only runs against the isolated fixture package. No Microsoft login, real photos or network. */
class TvLibraryTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()
    private lateinit var app: AppContainer
    private lateinit var drive: OneDrive
    private val source get() = drive.sources.value.single()
    private lateinit var album: String
    private lateinit var vm: MainViewModel
    private val hosts = ViewModelStore()
    private val userA = DriveIdentity("drive", "A")
    private val tokens = OneDriveAuth.Tokens("test", "synthetic-refresh", Long.MAX_VALUE)
    private var empty = false
    private var missingRoot = false
    private var moved = false
    private var denied = false
    private var block: CompletableDeferred<Unit>? = null
    private var newAlbum: CompletableDeferred<Unit>? = null
    private var remainingPhotos: CompletableDeferred<Unit>? = null
    private var offline = false
    private var folderName = "Testmap"
    private var decodeFailures = 0
    private var downloads = 0
    private var thumbnailRequests = 0
    private var embeddedOnly = false

    private val graph = object : GraphHttp {
        override suspend fun getJson(pathOrUrl: String): JSONObject {
            if (missingRoot && (pathOrUrl == "delta" || "/items/album/" in pathOrUrl)) throw GraphFailure(404)
            val path = pathOrUrl.substringBefore('?')
            val photo = JSONObject("""{"id":"photo","photo":{},"name":"fixture.jpg","cTag":"one","parentReference":{"driveId":"drive","id":"album"}}""")
                .apply {
                    if (!embeddedOnly) {
                        put("@microsoft.graph.downloadUrl", "https://synthetic.invalid/media")
                        put("description", "Testfoto")
                    }
                }.toString()
            return when {
                path.endsWith("root/children") -> {
                    if (denied) throw OneDriveAuth.ReauthRequired()
                    JSONObject("""{"value":[{"id":"album","name":"Testmap","folder":{}}]}""")
                }
                path.endsWith("other/children") -> {
                    newAlbum!!.await()
                    JSONObject("""{"value":[]}""")
                }
                path.endsWith("items/album") -> {
                    if (offline) throw java.io.IOException()
                    JSONObject("""{"id":"album","name":"$folderName","folder":{},"parentReference":{"driveId":"drive","path":"/drive/root:/Foto’s"}}""")
                }
                path.endsWith("album/children") && "photo" !in pathOrUrl -> JSONObject("""{"value":[]}""")
                path.endsWith("album/children") -> {
                    if (offline) throw java.io.IOException()
                    block?.await()
                    if (remainingPhotos != null) {
                        val album = org.json.JSONArray()
                        repeat(6) { album.put(JSONObject(photo).put("id", "sample$it")) }
                        JSONObject().put("value", album).put("@odata.nextLink", "remaining")
                    } else JSONObject(if (empty) """{"value":[]}""" else """{"value":[$photo]}""")
                }
                path == "remaining" -> {
                    remainingPhotos!!.await()
                    val album = org.json.JSONArray()
                    for (n in 6 until 48) album.put(JSONObject(photo).put("id", "sample$n"))
                    JSONObject().put("value", album)
                }
                path.endsWith("photo") -> JSONObject(photo).also {
                    if (moved) it.getJSONObject("parentReference").put("driveId", "other")
                }
                path.substringAfterLast('/').startsWith("sample") -> {
                    val id = path.substringAfterLast('/')
                    JSONObject(photo).put("id", id)
                }
                "thumbnails" in path -> {
                    thumbnailRequests++
                    JSONObject("""{"c1920x1920":{"url":"https://synthetic.invalid/$thumbnailRequests"}}""")
                }
                path.endsWith("delta") -> JSONObject("""{"value":[],"@odata.deltaLink":"delta"}""")
                else -> error("Unexpected Graph call")
            }
        }
        override suspend fun getJsonOrNull(pathOrUrl: String, beforeRetry: suspend () -> Unit) =
            when {
                newAlbum != null && "/special/cameraroll" in pathOrUrl ->
                    JSONObject("""{"id":"other","name":"Camera","folder":{"childCount":3}}""")
                "/special/" in pathOrUrl -> null
                else -> getJson(pathOrUrl)
            }

        override suspend fun getBytes(pathOrUrl: String, byteCount: Int, beforeRetry: suspend () -> Unit): ByteArray {
            if (!embeddedOnly) return byteArrayOf(-1, -40, -1, -38)
            assertEquals("/me/drive/items/photo/content", pathOrUrl)
            val packet = """<x:xmpmeta xmlns:x="adobe:ns:meta/">
                <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                    <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"
                        xmlns:dc="http://purl.org/dc/elements/1.1/" xmp:CreateDate="2003-05-01" dc:title="Strand"/>
                </rdf:RDF></x:xmpmeta>"""
            val xmp = ("http://ns.adobe.com/xap/1.0/\u0000" + packet).toByteArray()
            val size = xmp.size + 2
            // JPEG SOI, APP1 with XMP, then start of scan.
            return byteArrayOf(-1, -40, -1, -31, (size shr 8).toByte(), size.toByte()) + xmp + byteArrayOf(-1, -38)
        }
    }

    @Before fun setup() {
        val application = ui.activity.application
        check(application.packageName.endsWith(".fixture")) { "Use -PtvTest on a disposable emulator" }
        app = AppContainer(application) { context ->
            OneDrive(context, graph) {
                downloads++
                if (downloads <= decodeFailures) null else Bitmap.createBitmap(32, 24, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.rgb(64, 144, 192))
                    setHasAlpha(false)
                }
            }.also { drive = it }
        }
        drive.store.clear()
        app.settings.captionEnabled = true
        app.settings.slideSeconds = 30
        login(userA)
    }

    private fun login(identity: DriveIdentity) = runBlocking {
        withContext(Dispatchers.Main) { drive.session.acceptLogin(tokens, identity) }
    }

    @After fun cleanup() {
        if (!::app.isInitialized) return
        ui.runOnIdle {
            hosts.clear()
        }
        runBlocking { withContext(Dispatchers.Main) { drive.disconnect(); app.db.clearAll() } }
    }

    private fun start(selected: Boolean = true) {
        if (selected) ui.runOnIdle { album = checkNotNull(drive.select("album")).scopeId }
        ui.runOnIdle { vm = MainViewModel(ui.activity.application, app).also { hosts.put("activity", it) } }
        ui.setContent {
            val state by vm.state.collectAsState()
            ThrowbackTheme { ConnectFlow(state, vm, {}, {}, false) }
        }
    }

    @Test fun titleAndDateReachTheScreenWhenOneDriveOmitsTheDownloadLink() {
        embeddedOnly = true
        start()
        waitFor { (vm.state.value as? UiState.Show)?.frame?.photo?.metadataRead == true }
        ui.onNodeWithText("Strand").assertIsDisplayed()
        ui.onNodeWithText("1 mei 2003").assertIsDisplayed()
        val saved = checkNotNull(runBlocking { app.db.get(album, "photo") })
        assertEquals("Strand", saved.description)
        assertEquals("2003-05-01", saved.taken)
    }

    @Test fun indexReadOnlyReturnsTheActiveSelectionAndStopsOnExpiry() {
        start()
        awaitPhoto()
        val before = downloads
        runBlocking {
            withContext(Dispatchers.Main) {
                val query = Command(Action.PHOTO_INDEX, index = IndexQuery("current"))
                val page = checkNotNull(vm.control(query, false).index)
                val row = page.photos.single()
                assertEquals("fixture.jpg", row.name)
                assertEquals("Testfoto", row.description)
                assertEquals("provider", row.descriptionSource)
                assertTrue(row.visible)
                assertEquals(before, downloads)
                drive.expire()
                assertEquals("index_unavailable", vm.control(query, false).error)
            }
        }
    }

    @Test fun multipleSelectionsRequireAnExplicitChoiceBeforeShowingOrExportingPhotos() {
        val application = ui.activity.application
        ui.runOnIdle {
            val first = checkNotNull(drive.select("album"))
            val second = object : PhotoSource by first { override val scopeId = "other" }
            val fixture = AppContainer(application) {
                object : PhotoProvider by drive {
                    override val sources = MutableStateFlow(listOf(first, second))
                }
            }
            vm = MainViewModel(application, fixture).also { hosts.put("activity", it) }
        }
        waitFor { vm.state.value is UiState.Error }
        assertEquals("Kies één fotomap voor de fotoshow.", (vm.state.value as UiState.Error).message)
        runBlocking {
            withContext(Dispatchers.Main) {
                assertEquals("marks_unavailable", vm.control(Command(Action.PENDING_MARKS), false).error)
            }
        }
    }

    @Test fun shortcutsAndDpadMarkTheDisplayedPhotoAndRestorePlayback() {
        start()
        awaitPhoto()
        key(Key.One)
        waitFor { ui.onAllNodesWithText("Beschrijving gemarkeerd", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertFalse(app.slideshow.state.value.paused)
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor { ui.onAllNodesWithText("Markering verwijderd").fetchSemanticsNodes().isNotEmpty() }
        key(Key.DirectionUp)
        assertTrue(app.slideshow.state.value.paused)
        ui.onNodeWithText("1  Beschrijving").assertIsFocused()
        key(Key.DirectionRight)
        key(Key.DirectionCenter)
        waitFor { ui.onAllNodesWithText("Datum gemarkeerd", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertFalse(app.slideshow.state.value.paused)
        key(Key.DirectionCenter)
        key(Key.DirectionUp)
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        assertTrue(app.slideshow.state.value.paused)
        runBlocking {
            MarkOutbox(ui.activity, app.db) { System.currentTimeMillis() + UNDO_MILLIS }.use { outbox ->
                val mark = outbox.pending(source).single()
                assertEquals(Reason.DATE, mark.reason)
                assertEquals("photo", mark.photo.item)
                assertEquals(source.id, mark.photo.source)
            }
        }
    }

    @Test fun durableMarksRespectTheUndoWindowSelectionAndExactReceipts() {
        start()
        awaitPhoto()
        waitFor { !source.status.value.syncing }
        val selected = source
        val photo = checkNotNull(app.slideshow.state.value.frame).photo
        var now = 100L
        fun reopen() = MarkOutbox(ui.activity, app.db) { now }
        runBlocking {
            val first = reopen().use { outbox ->
                val mark = outbox.add(selected, photo, Reason.DESCRIPTION)
                assertTrue(outbox.undo(selected, outbox.add(selected, photo, Reason.DATE)))
                assertTrue(outbox.pending(selected).isEmpty())
                outbox.acknowledge(selected, listOf(mark.id))
                mark
            }
            now += UNDO_MILLIS
            reopen().use { outbox ->
                assertFalse(outbox.undo(selected, first))
                assertEquals(listOf(first), outbox.pending(selected))
                val later = outbox.add(selected, photo, Reason.DESCRIPTION)
                val otherScope = object : PhotoSource by selected { override val scopeId = "other" }
                val otherOwner = object : PhotoSource by selected { override val id = selected.id.copy(account = "B") }
                now += UNDO_MILLIS
                assertTrue(outbox.pending(otherScope).isEmpty())
                assertTrue(outbox.pending(otherOwner).isEmpty())
                outbox.acknowledge(otherScope, listOf(later.id))
                outbox.acknowledge(otherOwner, listOf(later.id))
                repeat(2) { outbox.acknowledge(selected, listOf(first.id)) }
                assertEquals(listOf(later), outbox.pending(selected))
                app.db.deleteIds(album, listOf(photo.id))
                assertTrue(outbox.pending(selected).isEmpty())
                app.db.saveRows(listOf(photo))
                assertEquals(listOf(later), outbox.pending(selected))
                repeat(MARK_BATCH_SIZE) { outbox.add(selected, photo, Reason.LOCATION) }
                now += UNDO_MILLIS
                val batch = outbox.pending(selected)
                assertEquals(MARK_BATCH_SIZE, batch.size)
                assertTrue(outbox.pending(selected).first() !in batch)
                withContext(Dispatchers.Main) {
                    val read = Command(Action.PENDING_MARKS)
                    assertEquals(later, checkNotNull(vm.control(read, false).marks).first())
                    drive.expire()
                    assertEquals("marks_unavailable", vm.control(read, false).error)
                    drive.disconnect()
                }
                // Recreate membership to prove that disconnect erased the outbox itself.
                app.db.saveRows(listOf(photo))
                assertTrue(outbox.pending(selected).isEmpty())
            }
        }
    }

    private fun key(key: Key) {
        ui.waitForIdle()
        ui.onRoot().performKeyInput { pressKey(key) }
    }
    private fun waitFor(condition: () -> Boolean) = ui.waitUntil(10_000, condition)
    private fun awaitPhoto() {
        waitFor { (vm.state.value as? UiState.Show)?.frame != null }
        ui.waitForIdle()
        ui.onNodeWithText("Testfoto").assertIsDisplayed()
    }

    @Test fun roomRetainsOverlappingMembershipsAndDeletesOnlyWithinOneRoot() = runBlocking {
        val row = PhotoRow("same", "fixture", "event", 2019, null, null, "")
        val dao = app.db
        dao.upsertAll("parent", listOf(row, row.copy(id = "sibling")))
        dao.upsertAll("child", listOf(row.copy(description = "child")))
        dao.updatePlace("child", "same", "test")
        assertNull(dao.get("parent", "same")?.place)
        assertNull(dao.get("parent", "same")?.description)
        assertEquals(2, dao.stats("parent").indexed)
        assertEquals(1, dao.stats("child").indexed)
        dao.deleteIds("child", listOf("same"))
        assertEquals(2, dao.stats("parent").indexed)
        assertEquals(0, dao.stats("child").indexed)
    }

    @Test fun encryptedCredentialRejectsRestoreWithoutItsKey() {
        assertEquals(tokens.refreshToken, drive.store.refreshToken())
        val prefs = ui.activity.getSharedPreferences("throwback_onedrive", 0)
        assertFalse(prefs.all.toString().contains(tokens.refreshToken!!))
        java.security.KeyStore.getInstance("AndroidKeyStore").run {
            load(null)
            deleteEntry("throwback.onedrive")
        }
        assertThrows(OneDriveAuth.ReauthRequired::class.java) { drive.store.refreshToken() }
    }

    @Test fun emptyFolderBackAndRetryWithDpad() {
        block = CompletableDeferred()
        start(selected = false)
        waitFor { (vm.state.value as? UiState.PickFolder)?.folders?.isNotEmpty() == true }
        ui.onNodeWithText("Testmap").assertIsFocused()
        key(Key.DirectionCenter)
        waitFor { (vm.state.value as? UiState.PickFolder)?.path?.size == 2 }
        ui.onNodeWithText("Kies deze map").assertIsFocused()
        key(Key.DirectionCenter)
        waitFor { (vm.state.value as? UiState.PickFolder)?.preparing == true }
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor { (vm.state.value as? UiState.PickFolder)?.preparing == false }
        assertNull(drive.store.folderId)
        empty = true
        block!!.complete(Unit)
        key(Key.DirectionCenter)
        waitFor { vm.state.value is UiState.Error }
        ui.onNodeWithText("Andere map").assertIsDisplayed()
        empty = false
        key(Key.DirectionCenter)
        awaitPhoto()
        key(Key.DirectionDown)
        ui.onNodeWithText("Instellingen").assertIsDisplayed()
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        awaitPhoto()
    }

    private fun openSettings() {
        key(Key.DirectionDown)
        ui.onNodeWithText("Andere map").assertDoesNotExist()
        key(Key.DirectionRight)
        ui.onNodeWithText("Instellingen").assertIsFocused()
        key(Key.DirectionCenter)
        waitFor { vm.state.value is UiState.Settings }
        ui.onNodeWithText("Fotomap").assertIsFocused()
    }

    @Test fun dpadSettingsCancelFolderAndDisconnectReturnToTheRightScreen() {
        start()
        awaitPhoto()
        openSettings()
        waitFor { (vm.state.value as? UiState.Settings)?.folderPath == "OneDrive/Foto’s/Testmap" }
        ui.onNodeWithText("OneDrive › Foto’s › Testmap").assertIsDisplayed()
        ui.onNodeWithText("OneDrive loskoppelen").assertIsDisplayed()
        ui.onNodeWithText("Screensaver instellen").assertDoesNotExist()
        key(Key.DirectionCenter)
        waitFor { (vm.state.value as? UiState.PickFolder)?.loading == false }
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor { vm.state.value is UiState.Settings }
        ui.onNodeWithText("Fotomap").assertIsFocused()
        key(Key.DirectionDown)
        key(Key.DirectionLeft)
        ui.onNodeWithText("29 sec.").assertIsDisplayed()
        key(Key.DirectionRight)
        ui.onNodeWithText("30 sec.").assertIsDisplayed()
        key(Key.DirectionDown)
        val shuffle = app.settings.shuffle
        key(Key.DirectionCenter)
        assertEquals(!shuffle, app.settings.shuffle)
        key(Key.DirectionDown)
        key(Key.DirectionCenter)
        assertFalse(app.settings.captionEnabled)
        key(Key.DirectionCenter)
        key(Key.DirectionDown)
        key(Key.DirectionCenter)
        ui.onNodeWithText("Annuleren").assertIsFocused().performKeyInput { pressKey(Key.DirectionCenter) }
        ui.onNodeWithText("OneDrive loskoppelen").assertIsFocused()
        assertTrue(drive.store.isConnected)
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        awaitPhoto()
    }

    @Test fun cancellingPreparationRestoresThePreviousFolderAndCountsInSettings() {
        start()
        awaitPhoto()
        newAlbum = CompletableDeferred()
        openSettings()
        key(Key.DirectionCenter)
        waitFor { (vm.state.value as? UiState.PickFolder)?.suggestions?.isNotEmpty() == true }
        ui.onNodeWithText("Camera-album").assertIsFocused()
        key(Key.DirectionCenter)
        waitFor { (vm.state.value as? UiState.PickFolder)?.preparing == true }
        ui.onNodeWithText("Map voorbereiden…").assertIsFocused()
        assertEquals("OneDrive/Camera-album", source.folderPath)
        offline = true
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor { (vm.state.value as? UiState.PickFolder)?.preparing == false }
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor { (vm.state.value as? UiState.Settings)?.index?.second?.title == "1 foto" }
        ui.onNodeWithText("OneDrive › Foto’s › Testmap").assertIsDisplayed()
        ui.onNodeWithText("Fotomap").assertIsFocused()
        assertEquals("album", source.selectionId)

        offline = false
        folderName = "Hernoemd"
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        awaitPhoto()
        openSettings()
        ui.onNodeWithText("OneDrive › Foto’s › Hernoemd").assertIsDisplayed()
    }

    @Test fun settingsKeepFocusWhileIndexProgressChanges() {
        remainingPhotos = CompletableDeferred()
        start()
        awaitPhoto()
        openSettings()
        ui.onNodeWithText("6 foto’s verwerkt").assertIsDisplayed()
        ui.onNode(hasProgressBarRangeInfo(ProgressBarRangeInfo.Indeterminate)).assertIsDisplayed()
        key(Key.DirectionDown)
        remainingPhotos!!.complete(Unit)
        waitFor { (vm.state.value as? UiState.Settings)?.index?.status?.icon == IndexIcon.Done }
        ui.onNodeWithText("Index bijgewerkt").assertIsDisplayed()
        ui.onNodeWithText("48 foto’s").assertIsDisplayed()
        ui.onNodeWithText("Tijd per foto").assertIsFocused()
    }

    @Test fun rescanShowsOnlyTheKnownPhotoPercentageAndKeepsTheSelectedFolder() {
        remainingPhotos = CompletableDeferred()
        ui.runOnIdle { album = checkNotNull(drive.select("album")).scopeId }
        runBlocking {
            app.db.upsertAll(album, List(8) { PhotoRow("sample$it", "fixture.jpg", "", null, null, null, "") })
            app.db.recordCheck(album, System.currentTimeMillis())
        }
        start(selected = false)
        awaitPhoto()
        openSettings()
        waitFor { ((vm.state.value as? UiState.Settings)?.index?.bar as? IndexBar.Measured)?.percent == 75 }
        ui.onNodeWithText("75%").assertIsDisplayed()
        ui.onNode(hasProgressBarRangeInfo(ProgressBarRangeInfo(.75f, 0f..1f))).assertIsDisplayed()
        ui.onNodeWithText("6 van 8 bekende foto’s teruggevonden").assertIsDisplayed()
        ui.onNodeWithText("Gekozen fotomap").assertIsDisplayed()
        ui.onNodeWithText("OneDrive › Foto’s › Testmap").assertIsDisplayed()
        ui.onNodeWithText("Fotomap").assertIsFocused()
        remainingPhotos!!.complete(Unit)
        waitFor { (vm.state.value as? UiState.Settings)?.index?.status?.icon == IndexIcon.Done }
        ui.onNodeWithText("75%").assertDoesNotExist()
        ui.onNodeWithText("48 foto’s").assertIsDisplayed()
    }

    @Test fun settingsBackFillsThePhotoLayer() {
        start()
        awaitPhoto()
        openSettings()
        ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
        awaitPhoto()
        ui.runOnIdle {
            val root = ui.activity.window.decorView as ViewGroup
            val view = root.descendants.filterIsInstance<SurfaceView>().single()
            val buffer = view.holder.surfaceFrame
            assertEquals(root.width, view.width)
            assertEquals(root.height, view.height)
            assertTrue(buffer.width() in 1..view.width && buffer.height() in 1..view.height)
        }
    }

    @Test fun firstFrameArrivesBeforeTheRestOfALargeAlbum() {
        remainingPhotos = CompletableDeferred()
        val started = SystemClock.elapsedRealtime()
        start()
        awaitPhoto()
        val firstFrame = SystemClock.elapsedRealtime() - started
        assertTrue(source.status.value.syncing)
        assertEquals(6, source.status.value.indexed)
        remainingPhotos!!.complete(Unit)
        waitFor { !source.status.value.syncing }
        val finished = SystemClock.elapsedRealtime() - started
        assertEquals(48, source.status.value.indexed)
        assertEquals("delta", runBlocking { app.db.deltaLinkFor(album) })
        Log.i("ThrowbackTest", "synthetic=48 firstFrameMs=$firstFrame indexedMs=$finished")
    }

    @Test fun missingRootStopsAnAlreadyRunningShowAndOffersAnotherFolder() {
        start()
        awaitPhoto()
        waitFor { !source.status.value.syncing }
        ui.runOnIdle {
            missingRoot = true
            vm.retry()
        }
        waitFor { vm.state.value is UiState.Error }
        assertNull(app.slideshow.state.value.frame)
        ui.onNodeWithText("Andere map").assertIsDisplayed()
        key(Key.DirectionDown)
        key(Key.DirectionCenter)
        waitFor { vm.state.value is UiState.PickFolder }
        ui.onNodeWithText("Testmap").assertIsDisplayed()
    }

    @Test fun offlineBootRecoversAndFailedDecodeClearsThePhoto() {
        offline = true
        start()
        waitFor { vm.state.value is UiState.Error }
        ui.onNodeWithText("Andere map").assertIsDisplayed()
        offline = false
        key(Key.DirectionCenter)
        awaitPhoto()
        val attempts = downloads
        ui.runOnIdle {
            decodeFailures = attempts + 2
            app.slideshow.recheckFrame()
        }
        waitFor { (vm.state.value as? UiState.Show)?.hint != null }
        assertEquals(attempts + 2, downloads)
        ui.onNodeWithText("Testfoto").assertDoesNotExist()
        ui.runOnIdle { vm.nextPhoto() }
        awaitPhoto()
    }

    @Test fun bothHostsForgetExpiredAccountAndOnlyMatchingLoginResumes() {
        start()
        awaitPhoto()
        val second = ui.runOnIdle { MainViewModel(ui.activity.application, app).also { hosts.put("dream", it) } }
        waitFor { second.state.value is UiState.Show }
        ui.runOnIdle {
            denied = true
            vm.changeFolder()
        }
        waitFor { second.state.value is UiState.Error && vm.state.value is UiState.Error }
        assertNull(app.slideshow.state.value.frame)
        assertFalse(drive.store.isConnected)
        denied = false
        login(userA)
        awaitPhoto()
        ui.runOnIdle { drive.expire() }
        login(DriveIdentity("otherDrive", "B"))
        waitFor { vm.state.value is UiState.PickFolder && second.state.value is UiState.PickFolder }
        assertNull(drive.store.folderId)
        assertNull(app.slideshow.state.value.frame)
        assertEquals(0, runBlocking { app.db.stats(album).indexed })
        assertNull(runBlocking { app.db.deltaLinkFor(album) })
        ui.onNodeWithText("Testfoto").assertDoesNotExist()
    }

    @Test fun aDecodedPhotoCannotBeShownAgainAfterItMovesOut() {
        start()
        awaitPhoto()
        val before = thumbnailRequests
        ui.runOnIdle {
            moved = true
            vm.nextPhoto()
        }
        waitFor { vm.state.value is UiState.Error }
        assertEquals(before, thumbnailRequests)
        assertNull(app.slideshow.state.value.frame)
        ui.onNodeWithText("Testfoto").assertDoesNotExist()
    }

    @Test fun failedLinkGetsOneRetryAndRemovalClearsThePhoto() {
        decodeFailures = 1
        start()
        awaitPhoto()
        assertEquals(2, thumbnailRequests)
        ui.runOnIdle { app.slideshow.update(album, emptyList(), listOf("photo")) }
        waitFor { vm.state.value is UiState.Error }
        assertNull(app.slideshow.state.value.frame)
        ui.onNodeWithText("Testfoto").assertDoesNotExist()
        ui.runOnIdle { vm.retry() }
        awaitPhoto()
        ui.runOnIdle { app.slideshow.update(album, emptyList(), listOf("photo")) }
        waitFor { vm.state.value is UiState.Error }
        ui.onNodeWithText("Testfoto").assertDoesNotExist()
    }
}
