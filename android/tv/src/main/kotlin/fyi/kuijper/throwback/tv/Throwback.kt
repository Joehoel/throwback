package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.SettingsChange
import fyi.kuijper.throwback.remote.TvStatus
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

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

private fun <T> withLink(factory: (Address) -> Link, address: Address, operation: (Link) -> T): T {
    try {
        return factory(address).use { link -> bounded(60) { operation(link) } }
    } catch (e: TvFailure) {
        throw e
    } catch (_: Exception) {
        fail("connection_failed", "Check the TV address, debugging authorization and connection port.")
    }
}

class ThrowbackTv internal constructor(
    private val target: SavedTv,
    private val releases: Releases,
    private val connectLink: (Address) -> Link,
) {
    val name: String get() = target.name

    private fun <T> connected(block: (Link) -> T): T = withLink(connectLink, target.address) {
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

    fun control(action: Action): TvStatus = send(Command(action))
    fun settings(change: SettingsChange): TvStatus = send(Command(Action.SETTINGS, change))

    private fun send(command: Command) = connected { link ->
        val reply = link.exchange(command)
        reply.status ?: when (reply.error) {
            "show_not_ready" -> fail("show_not_ready", "Start the slideshow on the TV first.")
            "not_in_focus" -> fail("not_in_focus", "Bring Throwback to the foreground.")
            else -> fail("invalid_command", "The app did not accept this command.")
        }
    }

    /** Approval belongs to the local UI. Recheck identity after the download and never uninstall. */
    fun install(updateOnly: Boolean = false, approve: (String, String) -> Boolean): Installation {
        val installed = connected { it.version() }
        if (updateOnly && installed == null) fail("not_installed", "Install Throwback first.")
        val release = try {
            releases.latest()
        } catch (e: TvFailure) {
            throw e
        } catch (_: Exception) {
            fail("release_unavailable", "Could not read the latest official GitHub release.")
        }
        if (installed == release.version) return Installation(installed, changed = false)
        if (!approve(name, release.version)) fail("approval_required", "Installation needs local approval.")
        return withTemporaryApk { apk ->
            try {
                releases.download(release, apk)
            } catch (e: TvFailure) {
                throw e
            } catch (_: Exception) {
                fail("download_failed", "Could not download and verify the official APK.")
            }
            installVerified(apk, release.version)
        }
    }

    /** CLI-only. Verify a private copy so a changed source file cannot replace the approved build. */
    internal fun installLocal(source: Path, approve: (String) -> Boolean): Installation =
        withTemporaryApk { apk ->
            if (!Files.isRegularFile(source) || Files.size(source) !in 1..100_000_000L)
                fail("invalid_apk", "Choose a local Throwback APK up to 100 MB.")
            Files.copy(source, apk, StandardCopyOption.REPLACE_EXISTING)
            val signer = verifyThrowback(apk)
            if (!approve(signer)) fail("approval_required", "Local installation cancelled.")
            installVerified(apk, null)
        }

    private fun installVerified(apk: Path, expectedVersion: String?): Installation = connected { link ->
        link.install(apk)
        val version = link.version()
        if (version == null || (expectedVersion != null && version != expectedVersion))
            fail("unverified", "Check the installed version on the TV.")
        Installation(version, changed = true)
    }

    private fun withTemporaryApk(action: (Path) -> Installation): Installation {
        val apk = Files.createTempFile("throwback-", ".apk")
        try {
            return action(apk)
        } finally {
            Files.deleteIfExists(apk)
        }
    }
}
