package fyi.kuijper.throwback.tv

import com.android.apksig.ApkVerifier
import com.android.apksig.apk.ApkUtils
import com.android.apksig.util.DataSources
import fyi.kuijper.throwback.remote.APP_ID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.int
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration

internal fun verifyThrowback(apk: Path): String {
    try {
        val result = ApkVerifier.Builder(apk.toFile()).build().verify()
        require(result.isVerified)
        val packageName = FileChannel.open(apk).use {
            ApkUtils.getPackageNameFromBinaryAndroidManifest(ApkUtils.getAndroidManifest(DataSources.asDataSource(it)))
        }
        require(packageName == APP_ID)
        return sha256(result.signerCertificates.single().encoded)
    } catch (_: Exception) {
        fail("invalid_apk", "Expected a valid, signed APK for $APP_ID.")
    }
}

internal data class Release(val tag: String, val size: Int, val digest: String) {
    val version get() = tag.removePrefix("v")
}

internal interface Releases {
    fun latest(): Release
    fun download(release: Release, destination: Path)
}

internal object GitHub : Releases {
    // Certificate of the official throwback-v1.1.0.apk. Rotate deliberately with the app signing key.
    private const val SIGNER = "322327214e9a6486a787e3ff2602c0a620f7ef20aaf9af253358beeeba953d11"
    private const val REPO = "Joehoel/throwback"
    private val http by lazy {
        HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL).build()
    }

    private fun get(url: String, limit: Int): ByteArray {
        val request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(60))
            .header("User-Agent", "Throwback").build()
        val response = http.send(request, HttpResponse.BodyHandlers.ofInputStream())
        return response.body().use { body ->
            if (response.statusCode() != 200) fail("download_failed", "GitHub returned HTTP ${response.statusCode()}.")
            body.readNBytes(limit + 1).also { require(it.size <= limit) }
        }
    }

    override fun latest(): Release = bounded(30) {
        parse(get("https://api.github.com/repos/$REPO/releases/latest", 1_000_000).decodeToString())
    }

    internal fun parse(json: String): Release {
        val data = Json.parseToJsonElement(json).jsonObject
        val tag = data.getValue("tag_name").jsonPrimitive.content
        require(tag.matches(Regex("""v\d+\.\d+\.\d+""")))
        val apk = data.getValue("assets").jsonArray.map { it.jsonObject }.single {
            it["name"]?.jsonPrimitive?.content == "throwback-$tag.apk"
        }
        val size = apk.getValue("size").jsonPrimitive.int
        val digest = apk.getValue("digest").jsonPrimitive.content
        require(size in 1..100_000_000 && digest.matches(Regex("sha256:[a-f0-9]{64}")))
        return Release(tag, size, digest)
    }

    override fun download(release: Release, destination: Path) {
        val tag = release.tag
        val bytes = bounded(75) {
            get("https://github.com/$REPO/releases/download/$tag/throwback-$tag.apk", release.size)
        }
        if (bytes.size != release.size || "sha256:${sha256(bytes)}" != release.digest)
            fail("invalid_apk", "The release checksum does not match.")
        Files.write(destination, bytes)
        if (verifyThrowback(destination) != SIGNER)
            fail("invalid_apk", "The APK is not signed with Throwback's release key.")
    }
}
