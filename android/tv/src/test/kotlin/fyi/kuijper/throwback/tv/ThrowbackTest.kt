package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.nio.file.Path

class ThrowbackTest {
    @get:Rule val folder = TemporaryFolder()
    private val address = Address("192.168.1.50", 5555)
    private val tv = SavedTv("lounge", address, "a")
    private val devices by lazy { Devices(folder.root.toPath()) }
    private var identity = "a"
    private var version: String? = "1.0.0"
    private var installed = 0
    private var opened = 0
    private var download: Path? = null
    private var onDownload: () -> Unit = {}
    private var controlAvailable = true
    private val commands = mutableListOf<Command>()
    private val fake = object : Link {
        override fun identity() = identity
        override fun version() = version
        override fun install(apk: Path) {
            assertEquals("apk", Files.readString(apk))
            installed++
            version = "1.2.0"
        }
        override fun open() { opened++ }
        override fun exchange(command: Command): Reply {
            if (!controlAvailable) fail("control_unavailable", "No foreground app.")
            commands += command
            return Reply(TvStatus("1.0.0", Screen.SHOW, true, false, 7, TvSettings(10, true, false)))
        }
        override fun close() = Unit
    }
    private val releases = object : Releases {
        override fun latest() = Release("v1.2.0", 3, "unused")
        override fun download(release: Release, destination: Path) {
            download = destination
            Files.writeString(destination, "apk")
            onDownload()
        }
    }
    private val saved = ThrowbackTv(tv, releases) { fake }
    private val sdk by lazy { Throwback(devices, releases) { fake } }

    private fun error(code: String, action: () -> Unit) {
        assertEquals(code, assertThrows(TvFailure::class.java, action).code)
    }

    @Test fun addressesRequireExplicitPairingPort() {
        assertEquals(address, Address.parse("192.168.1.50", defaultPort = 5555))
        assertEquals("[::1]:1234", Address.parse("[::1]:1234").toString())
        error("missing_port") { Address.parse("tv") }
        error("invalid_address") { Address.parse("tv:65536") }
        error("invalid_address") { Address.parse("tv;reboot:23") }
    }

    @Test fun authorizeOnceAndRequireUnambiguousSavedName() {
        error("no_device") { devices.select(null) }
        devices.save(tv)
        assertEquals(tv, devices.select(null))
        devices.save(tv.copy(name = "kitchen"))
        error("ambiguous_device") { devices.select(null) }
        error("unknown_device") { devices.select("192.168.1.50") }
        error("device_changed") { devices.save(tv.copy(identity = "b")) }
        devices.forget("lounge")
        assertEquals("kitchen", devices.select(null).name)
    }

    @Test fun approvalIsBoundToOneReleaseAndTarget() {
        error("approval_required") { saved.install { _, _ -> false } }
        assertNull(download)
        val result = saved.install { target, version -> target == "lounge" && version == "1.2.0" }
        assertEquals(Installation("1.2.0", true), result)
        assertFalse(Files.exists(requireNotNull(download)))
        assertFalse(saved.install { _, _ -> error("already up to date") }.changed)
        assertEquals(1, installed)
    }

    @Test fun refusesDeviceSwapAfterApprovalAndCleansUp() {
        onDownload = { identity = "b" }
        error("device_changed") { saved.install { _, _ -> true } }
        assertEquals(0, installed)
        assertFalse(Files.exists(requireNotNull(download)))
        error("device_changed") { saved.open() }
        assertEquals(0, opened)
    }

    @Test fun refusesFailedVerificationAndUpdatesToMissingApp() {
        onDownload = { fail("invalid_apk", "Bad signature") }
        error("invalid_apk") { saved.install { _, _ -> true } }
        version = null
        error("not_installed") { saved.install(updateOnly = true) { _, _ -> true } }
        assertEquals(Status(null, null), saved.status())
        assertEquals(0, installed)
    }

    @Test fun statusWorksWithAnOlderOrClosedAppAndPlaybackNeverOpensIt() {
        controlAvailable = false
        assertEquals(Status("1.0.0", null), saved.status())
        error("control_unavailable") { saved.control(Action.NEXT) }
        assertEquals(0, opened)
        assertEquals(Status("1.0.0", null), saved.open())
        assertEquals(1, opened)
        version = null
        error("not_installed") { saved.open() }
        assertEquals(1, opened)
    }

    @Test fun cliDispatchesOnlyValidCommandsAndPreservesFlags() {
        devices.save(tv)
        cli(sdk, listOf("settings", "--shuffle", "off", "--interval", "15", "--device", "lounge", "--json"))
        cli(sdk, listOf("pause"))
        cli(sdk, listOf("previous"))
        assertEquals(listOf(
            Command(Action.SETTINGS, SettingsChange(15, false)),
            Command(Action.PAUSE), Command(Action.PREVIOUS),
        ), commands)
        error("invalid_input") { cli(sdk, listOf("pause", "--all")) }
        error("terminal_required") { cli(sdk, listOf("install", "--json", "--apk", "untrusted.apk")) }
        error("invalid_input") { cli(sdk, listOf("settings", "--interval", "31")) }
        error("invalid_input") { cli(sdk, listOf("settings", "--captions", "maybe")) }
        assertEquals(3, commands.size)
    }

    @Test fun invalidLocalBuildCannotReachDeviceOrApproval() {
        val invalid = folder.newFile("fake.apk").toPath()
        Files.writeString(invalid, "not an APK")
        error("invalid_apk") { saved.installLocal(invalid) { error("Unverified file") } }
        assertEquals(0, installed)
    }

    @Test fun releaseMustContainExactlyOneMatchingApkAndChecksum() {
        val digest = "sha256:" + "0".repeat(64)
        val asset = """{"name":"throwback-v1.2.0.apk","size":3,"digest":"$digest"}"""
        fun release(assets: String) = GitHub.parse("""{"tag_name":"v1.2.0","assets":[$assets]}""")
        assertEquals(Release("v1.2.0", 3, digest), release("""{"name":"tool.zip"},$asset"""))
        assertThrows(IllegalArgumentException::class.java) { release("$asset,$asset") }
        assertThrows(IllegalArgumentException::class.java) { release(asset.replace(digest, "wrong")) }
        assertThrows(NoSuchElementException::class.java) { release(asset.replace("throwback", "other")) }
    }
}
