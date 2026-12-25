package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.library.Mark
import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.IndexQuery
import fyi.kuijper.throwback.remote.SettingsChange
import fyi.kuijper.throwback.remote.TvStatus
import java.nio.file.Path

data class Status(val version: String?, val foreground: TvStatus?)
data class Installation(val version: String, val changed: Boolean)

/** A saved target can only be created by explicitly authorizing a connection on the local computer. */
class Throwback internal constructor(
    private val devices: Devices,
    private val releases: Releases,
    private val connectLink: (Address) -> Link,
) {
    constructor() : this(Devices(Path.of(System.getProperty("user.home"), ".throwback-tv")), GitHub, ::KadbLink)

    fun devices(): List<String> = devices.list().map { it.name }

    fun pair(address: Address, code: String) {
        devices.prepareKey()
        fyi.kuijper.throwback.tv.pair(address, code)
    }

    fun connect(address: Address, name: String) {
        if (!name.matches(Regex("[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}")))
            fail("invalid_name", "Use a short name with letters, digits, underscores or hyphens.")
        devices.prepareKey()
        val id = withLink(connectLink, address) { it.identity() }
        devices.save(SavedTv(name, address, id))
    }

    fun forget(name: String) = devices.forget(name)

    fun tv(name: String? = null): ThrowbackTv {
        val target = devices.select(name)
        devices.prepareKey()
        return ThrowbackTv(target, releases, connectLink)
    }
}

/** Reading back and sending an APK over slow Wi-Fi takes minutes. A stalled socket still ends sooner. */
private const val APK_SECONDS = 300L

private fun <T> withLink(
    factory: (Address) -> Link, address: Address, seconds: Long = 60, operation: (Link) -> T,
): T =
    withTvError("connection_failed", "Check the TV address, debugging authorization and connection port.") {
        factory(address).use { link -> bounded(seconds) { operation(link) } }
    }

class ThrowbackTv internal constructor(
    private val target: SavedTv,
    private val releases: Releases,
    private val connectLink: (Address) -> Link,
) {
    val name: String get() = target.name

    private fun <T> connected(seconds: Long = 60, block: (Link) -> T): T = withLink(connectLink, target.address, seconds) {
        if (it.identity() != target.identity) fail("device_changed", "The saved address now points to another TV.")
        block(it)
    }

    fun status(): Status = connected { link ->
        val version = link.version() ?: return@connected Status(null, null)
        Status(version, link.foreground())
    }

    private fun Link.foreground(): TvStatus? = try {
        exchange(Command(Action.STATUS)).status
    } catch (e: TvFailure) {
        if (e.code != "control_unavailable") throw e
        null
    }

    fun open(): Status = connected { link ->
        val version = link.version() ?: fail("not_installed", "Install Throwback first.")
        link.open()
        // A successful launch can precede window focus. Never launch twice to obtain a snapshot.
        Status(version, link.foreground())
    }

    fun control(action: Action): TvStatus = checkNotNull(send(Command(action)).status)
    fun settings(change: SettingsChange): TvStatus = checkNotNull(send(Command(Action.SETTINGS, change)).status)
    fun photoIndex(query: IndexQuery) = checkNotNull(send(Command(Action.PHOTO_INDEX, index = query)).index)

    /** Only the local importer sees the source identities. Never expose these operations as TV MCP tools. */
    fun pendingMarks(): List<Mark> = checkNotNull(send(Command(Action.PENDING_MARKS)).marks)

    fun acknowledgeMarks(ids: List<String>) {
        if (ids.isEmpty()) return
        val receipt = send(Command(Action.ACKNOWLEDGE_MARKS, markIds = ids))
        check(receipt.marks?.isEmpty() == true)
    }

    private fun send(command: Command) = connected { link ->
        val reply = link.exchange(command)
        when (reply.error) {
            null -> reply
            "index_unavailable" -> fail("index_unavailable", "Connect an account and choose a folder on the TV first.")
            "marks_unavailable" -> fail("marks_unavailable", "Check the selected folder and sign-in on the TV.")
            "show_not_ready" -> fail("show_not_ready", "Start the slideshow on the TV first.")
            "not_in_focus" -> fail("not_in_focus", "Bring Throwback to the foreground.")
            else -> fail("invalid_command", "The app did not accept this command.")
        }
    }

    private fun latestRelease() =
        withTvError("release_unavailable", "Could not read the latest official GitHub release.") { releases.latest() }

    private fun <T> withRelease(release: Release, action: (Path, ApkInfo) -> T): T =
        withTemporaryApk { apk ->
            val candidate = withTvError("download_failed", "Could not download and verify the official APK.") {
                releases.download(release, apk)
            }
            action(apk, candidate)
        }

    /** Read-only. A later installation always makes its own check against the live TV. */
    fun checkInstallation(updateOnly: Boolean = false): InstallationCheck =
        withRelease(latestRelease()) { _, candidate ->
            connected(APK_SECONDS) { compareApks(it.installedApk(), candidate, updateOnly) }
        }

    internal fun checkLocal(source: Path): InstallationCheck = withLocalApk(source) { _, candidate ->
        connected(APK_SECONDS) { compareApks(it.installedApk(), candidate, updateOnly = false) }
    }

    /** A matching version name is insufficient. Only the exact signed release can skip approval and download. */
    fun install(updateOnly: Boolean = false, approve: (String, String) -> Boolean): Installation {
        val installed = connected(APK_SECONDS) { it.installedApk() }
        checkTarget(installed, RELEASE_SIGNER, updateOnly)
        val release = latestRelease()
        if (installed?.digest == release.digest) return Installation(release.version, changed = false)
        if (!approve(name, release.version)) fail("approval_required", "Installation needs local approval.")
        return withRelease(release) { apk, candidate ->
            installVerified(apk, candidate, release.version, updateOnly = installed != null)
        }
    }

    /** CLI-only. A rebuild while the user is confirming cannot replace the approved file. */
    internal fun installLocal(source: Path, approve: (String) -> Boolean): Installation =
        withLocalApk(source) { apk, candidate ->
            if (!approve(candidate.signer)) fail("approval_required", "Local installation cancelled.")
            installVerified(apk, candidate, expectedVersion = null, updateOnly = false)
        }

    private fun installVerified(
        apk: Path, candidate: ApkInfo, expectedVersion: String?, updateOnly: Boolean,
    ): Installation = connected(APK_SECONDS) { link ->
        // Check the device and its installed package again after the prompt and any download.
        val check = compareApks(link.installedApk(), candidate, updateOnly)
        val changed = check.action != InstallAction.CURRENT
        if (changed) link.install(apk)
        val version = link.version()
        if (version == null || (expectedVersion != null && version != expectedVersion))
            fail("unverified", "Check the installed version on the TV.")
        Installation(version, changed)
    }
}
