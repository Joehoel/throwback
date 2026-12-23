package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.APP_ID
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/** :tv:testApks supplies Android's own signed output. No device, network or signing secrets. */
class ApkIntegrationTest {
    @get:Rule val folder = TemporaryFolder()
    private val app = Path.of(System.getProperty("appApk"))
    private val other = Path.of(System.getProperty("testApk"))
    private val fixture by lazy { McpFixture(folder.root.toPath()) }

    @Test fun checksTheSnapshotDigestBeforeParsingTheApk() {
        val digest = "sha256:" + sha256(Files.readAllBytes(app))
        assertEquals(digest, verifyThrowback(app, expectedDigest = digest).digest)
        val malformed = folder.newFile("partial.apk").toPath()
        Files.writeString(malformed, "partial download")
        val failure = assertThrows(TvFailure::class.java) { verifyThrowback(malformed, expectedDigest = digest) }
        assertEquals("invalid_apk", failure.code)
        assertEquals("The release checksum does not match.", failure.message)
    }

    @Test fun cliComparesLocalBuildWithTheVerifiedInstalledApkWithoutApproval() {
        val listing = """
            package:/system/framework/framework-res.apk=android
            package:/data/app/~~abc==/base.apk=$APP_ID
            throwback-list-complete
        """.trimIndent()
        val apk = requireNotNull(inspectInstalled({ listing }) { _, copy -> Files.copy(app, copy, REPLACE_EXISTING) })
        assertNotEquals(RELEASE_SIGNER, apk.signer)
        assertTrue(apk.versionCode > 0)
        fixture.lounge.apk = apk
        val args = listOf("install", "--device", "woonkamer", "--apk", app.toString(), "--check-only", "--json")
        val result = cli(fixture.sdk, args)
        assertEquals(JsonPrimitive("current"), result["action"])
        assertEquals(JsonPrimitive(apk.versionCode), result["candidateVersionCode"])
        assertEquals(JsonPrimitive(apk.versionCode), result["installedVersionCode"])
        assertTrue(fixture.lounge.commands.isEmpty())
        assertEquals(0, fixture.lounge.opens)
    }

    @Test fun rejectsWrongPackageDamagedFilesAndIncompatibleLocalUpdates() {
        val tv = fixture.sdk.tv("woonkamer")
        fun rejected(code: String, action: () -> Unit) {
            assertEquals(code, assertThrows(TvFailure::class.java, action).code)
        }
        rejected("invalid_apk") { tv.installLocal(other) { error("Wrong app") } }
        val damaged = folder.newFile("corrupt.apk").toPath()
        Files.copy(app, damaged, REPLACE_EXISTING)
        Files.write(damaged, byteArrayOf(0), java.nio.file.StandardOpenOption.APPEND)
        rejected("invalid_apk") { tv.checkLocal(damaged) }
        rejected("signer_mismatch") { tv.installLocal(app) { true } }
        rejected("signer_mismatch") { tv.checkLocal(app) }
        val candidate = verifyThrowback(app)
        fixture.lounge.apk = candidate.copy(versionCode = candidate.versionCode + 1, digest = "newer")
        rejected("downgrade") { tv.installLocal(app) { true } }
        rejected("downgrade") { tv.checkLocal(app) }
        rejected("approval_required") { tv.installLocal(app) { false } }
    }

    @Test fun localInstallationOnlyUsesTheApprovedSnapshot() {
        val source = folder.newFile("local.apk").toPath()
        Files.copy(app, source, REPLACE_EXISTING)
        val candidate = verifyThrowback(source)
        val lounge = fixture.lounge
        lounge.apk = candidate.copy(digest = "older build with the same version")
        var installed: Path? = null
        val link = object : Link by lounge {
            override fun install(apk: Path) {
                assertEquals(candidate, verifyThrowback(apk))
                installed = apk
            }
        }
        val releases = object : Releases {
            override fun latest(): Release = error("No GitHub access for local builds")
            override fun download(release: Release, destination: Path): ApkInfo = error("No downloads")
        }
        val sdk = Throwback(Devices(folder.root.toPath()), releases) { link }
        val result = sdk.tv(lounge.name).installLocal(source) { signer ->
            assertEquals(candidate.signer, signer)
            Files.copy(other, source, REPLACE_EXISTING)
            true
        }
        assertTrue(result.changed)
        assertFalse(Files.exists(requireNotNull(installed)))
    }
}
