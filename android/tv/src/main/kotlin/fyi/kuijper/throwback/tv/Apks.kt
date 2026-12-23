package fyi.kuijper.throwback.tv

import com.android.apksig.ApkVerifier
import com.android.apksig.apk.ApkUtils
import com.android.apksig.util.DataSources
import fyi.kuijper.throwback.remote.APP_ID
import java.io.OutputStream
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.HexFormat

internal const val MAX_APK_BYTES = 100_000_000
// Public certificate on the official v1.0.2 and v1.1.0 APKs.
internal const val RELEASE_SIGNER = "322327214e9a6486a787e3ff2602c0a620f7ef20aaf9af253358beeeba953d11"

internal data class ApkInfo(val signer: String, val versionCode: Long, val digest: String)

internal fun verifyThrowback(apk: Path, expectedDigest: String? = null): ApkInfo =
    withTvError("invalid_apk", "Expected a signed APK for $APP_ID with one signing certificate and a valid version code.") {
        require(Files.size(apk) in 1..MAX_APK_BYTES.toLong())
        // Check the private snapshot before parsing it. Reuse its digest for the installed-build comparison.
        val hash = MessageDigest.getInstance("SHA-256")
        DigestInputStream(Files.newInputStream(apk), hash).use { it.transferTo(OutputStream.nullOutputStream()) }
        val digest = "sha256:" + HexFormat.of().formatHex(hash.digest())
        if (expectedDigest != null && digest != expectedDigest) fail("invalid_apk", "The release checksum does not match.")

        val result = ApkVerifier.Builder(apk.toFile()).build().verify()
        require(result.isVerified)
        // A rotated APK can present different signing certificates to different Android versions.
        require((result.signingCertificateLineage?.size() ?: 1) == 1)
        val signer = sha256(result.signerCertificates.single().encoded)
        val manifest = FileChannel.open(apk).use {
            ApkUtils.getAndroidManifest(DataSources.asDataSource(it))
        }
        require(ApkUtils.getPackageNameFromBinaryAndroidManifest(manifest.duplicate()) == APP_ID)
        val versionCode = ApkUtils.getLongVersionCodeFromBinaryAndroidManifest(manifest)
        require(versionCode > 0)
        ApkInfo(signer, versionCode, digest)
    }

internal fun <T> withTemporaryApk(action: (Path) -> T): T {
    val apk = Files.createTempFile("throwback-", ".apk")
    try {
        return action(apk)
    } finally {
        Files.deleteIfExists(apk)
    }
}

internal fun <T> withLocalApk(source: Path, action: (Path, ApkInfo) -> T): T = withTemporaryApk { apk ->
    // Keep the private file's permissions. The user can rebuild the source while the prompt is open.
    withTvError("invalid_apk", "Choose a readable local Throwback APK up to 100 MB.") {
        require(Files.isRegularFile(source) && Files.size(source) in 1..MAX_APK_BYTES.toLong())
        Files.newOutputStream(apk).use { Files.copy(source, it) }
    }
    action(apk, verifyThrowback(apk))
}

enum class InstallAction { NEW, UPDATE, CURRENT }

data class InstallationCheck(val action: InstallAction, val installedVersionCode: Long?, val candidateVersionCode: Long)

internal fun checkTarget(installed: ApkInfo?, signer: String, updateOnly: Boolean) {
    if (updateOnly && installed == null) fail("not_installed", "Install Throwback first.")
    if (installed != null && installed.signer != signer) {
        val source = if (installed.signer == RELEASE_SIGNER) "the official GitHub release"
            else "a build signed with the original key"
        fail("signer_mismatch", "The TV app has a different signing certificate. Use $source. Keep the existing app and its data.")
    }
}

internal fun compareApks(installed: ApkInfo?, candidate: ApkInfo, updateOnly: Boolean): InstallationCheck {
    checkTarget(installed, candidate.signer, updateOnly)
    if (installed != null && installed.versionCode > candidate.versionCode) {
        fail("downgrade", "The TV has version code ${installed.versionCode}. Choose a build at least that new instead of ${candidate.versionCode}.")
    }
    val action = when {
        installed == null -> InstallAction.NEW
        installed.digest == candidate.digest -> InstallAction.CURRENT
        else -> InstallAction.UPDATE
    }
    return InstallationCheck(action, installed?.versionCode, candidate.versionCode)
}
