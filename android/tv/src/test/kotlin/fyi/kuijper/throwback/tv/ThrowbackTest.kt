package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.library.Mark
import fyi.kuijper.throwback.library.PhotoId
import fyi.kuijper.throwback.library.Reason
import fyi.kuijper.throwback.library.SourceId
import fyi.kuijper.throwback.remote.*
import kotlinx.serialization.json.*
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
    private val latest = ApkInfo(RELEASE_SIGNER, 10200, "latest")
    private var current = ApkInfo(RELEASE_SIGNER, 10000, "older")
    private var installed = 0
    private var opened = 0
    private var download: Path? = null
    private var onDownload: () -> Unit = {}
    private var controlAvailable = true
    private val commands = mutableListOf<Command>()
    private val fake = object : Link {
        override fun identity() = identity
        override fun version() = version
        override fun installedApk() = current.takeIf { version != null }
        override fun install(apk: Path) {
            assertEquals("apk", Files.readString(apk))
            installed++
            current = latest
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
        override fun latest() = Release("v1.2.0", 3, latest.digest)
        override fun download(release: Release, destination: Path): ApkInfo {
            download = destination
            Files.writeString(destination, "apk")
            onDownload()
            return latest
        }
    }
    private val saved = ThrowbackTv(tv, releases) { fake }
    private val sdk by lazy { Throwback(devices, releases) { fake } }

    private fun error(code: String, action: () -> Unit) =
        assertThrows(TvFailure::class.java, action).also { assertEquals(code, it.code) }

    @Test fun addressesRequireExplicitPairingPort() {
        assertEquals(address, Address.parse("192.168.1.50", defaultPort = 5555))
        assertEquals("[::1]:1234", Address.parse("[::1]:1234").toString())
        for (address in listOf("[fe80::1%en0]:5555", "[fe80::1%4]:5555")) assertEquals(address, Address.parse(address).toString())
        error("invalid_address") { Address.parse("[fe80::1%]:5555") }
        error("missing_port") { Address.parse("tv") }
        error("invalid_address") { Address.parse("tv:65536") }
        error("invalid_address") { Address.parse("tv;reboot:23") }
    }

    @Test fun marksOnlyLeaveThePairedDeviceAndAReplayedReceiptCannotRemoveANewerMark() {
        val first = Mark("first", PhotoId(SourceId("test", "owner", "library"), "item"), Reason.DATE, 1L, "v1")
        val pending = mutableListOf(first)
        val paired = object : Link by fake {
            override fun exchange(command: Command): Reply = when (command.action) {
                Action.PENDING_MARKS -> Reply(marks = markBatch(pending))
                Action.ACKNOWLEDGE_MARKS -> {
                    pending.removeAll { it.id in checkNotNull(command.markIds) }
                    Reply(marks = emptyList())
                }
                else -> error("Unexpected action")
            }
        }
        val local = ThrowbackTv(tv, releases) { paired }
        assertEquals(listOf(first), local.pendingMarks())
        val ids = local.pendingMarks().map { it.id }
        val second = first.copy(id = "second")
        pending += second
        repeat(2) { local.acknowledgeMarks(ids) }
        assertEquals(listOf(second), local.pendingMarks())
        identity = "another TV"
        error("device_changed") { local.pendingMarks() }
        error("device_changed") { local.acknowledgeMarks(listOf(second.id)) }
        assertEquals(listOf(second), pending)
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
        error("unknown_device") { devices.forget("lounge") }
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

    @Test fun sameVersionNameStillRequiresTheRightSignerAndVersionCode() {
        version = "1.2.0"
        current = latest.copy(signer = "debug", digest = "local")
        error("signer_mismatch") { saved.install { _, _ -> error("wrong key") } }
        error("signer_mismatch") { saved.checkInstallation() }
        current = latest.copy(versionCode = 10201, digest = "newer")
        error("downgrade") { saved.install { _, _ -> true } }
        error("downgrade") { saved.checkInstallation() }
        assertEquals(0, installed)
        current = latest.copy(digest = "another build")
        assertEquals(InstallAction.UPDATE, saved.checkInstallation().action)
        assertTrue(saved.install { _, _ -> true }.changed)
        assertEquals(1, installed)
    }

    @Test fun rechecksTheInstalledAppAfterApprovalAndDownload() {
        onDownload = { current = current.copy(signer = "other") }
        error("signer_mismatch") { saved.install { _, _ -> true } }
        onDownload = { current = latest.copy(versionCode = 20000, digest = "newer") }
        current = latest.copy(digest = "different")
        error("downgrade") { saved.install { _, _ -> true } }
        current = latest.copy(digest = "different")
        onDownload = { version = null }
        error("not_installed") { saved.install(updateOnly = true) { _, _ -> true } }
        assertEquals(0, installed)
    }

    @Test fun checkOnlyDistinguishesFreshCurrentAndUpgradeableWithoutWriting() {
        devices.save(tv)
        fun check(command: String) = cli(sdk, listOf(command, "--device", "lounge", "--check-only", "--json"))
        val result = check("update")
        assertEquals(Json.parseToJsonElement(
            """{"device":"lounge","compatible":true,"action":"update","installedVersionCode":10000,"candidateVersionCode":10200}""",
        ), result)
        assertTrue(describe(result).contains("10000 → 10200"))
        current = latest
        assertEquals(JsonPrimitive("current"), check("install")["action"])
        version = null
        val fresh = check("install")
        assertEquals(JsonPrimitive("new"), fresh["action"])
        assertEquals(JsonNull, fresh["installedVersionCode"])
        error("not_installed") { check("update") }
        error("invalid_input") { check("open") }
        error("invalid_input") { cli(sdk, listOf("install", "--check-only", "--check-only")) }
        error("invalid_apk") { cli(sdk, listOf("install", "--apk", "missing.apk", "--check-only", "--json")) }
        assertFalse(Files.exists(requireNotNull(download)))
        assertEquals(0, installed)
        assertEquals(0, opened)
        assertTrue(commands.isEmpty())
    }

    @Test fun refusesFailedVerificationAndUpdatesToMissingApp() {
        onDownload = { fail("invalid_apk", "Bad signature") }
        error("invalid_apk") { saved.install { _, _ -> true } }
        version = null
        error("not_installed") { saved.install(updateOnly = true) { _, _ -> true } }
        assertEquals(Status(null, null), saved.status())
        assertEquals(0, installed)
    }

    @Test fun aSlowReleaseServerIsNotBlamedOnTheTv() {
        val failure = error("timeout") { bounded(0, "GitHub is slow") { Thread.sleep(1_000) } }
        assertEquals("GitHub is slow", failure.message)
    }

    @Test fun hidesTransportDetailsButPreservesSpecificFailures() {
        onDownload = { throw java.io.IOException("private download details") }
        val failure = error("download_failed") { saved.install { _, _ -> true } }
        assertFalse(failure.message.orEmpty().contains("private download details"))
        assertFalse(Files.exists(requireNotNull(download)))
        val timeout = TvFailure("timeout", "Connection lost")
        onDownload = { throw timeout }
        assertSame(timeout, error("timeout") { saved.install { _, _ -> true } })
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
