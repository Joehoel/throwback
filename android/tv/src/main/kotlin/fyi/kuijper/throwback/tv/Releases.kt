package fyi.kuijper.throwback.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.int
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration

internal data class Release(val tag: String, val size: Int, val digest: String) {
    val version = tag.removePrefix("v")
}

internal interface Releases {
    fun latest(): Release
    fun download(release: Release, destination: Path): ApkInfo
}

internal object GitHub : Releases {
    private const val REPO = "Joehoel/throwback"
    private const val LATE = "GitHub did not respond in time. Nothing was installed. Try again later."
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

    override fun latest(): Release = bounded(30, LATE) {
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
        require(size in 1..MAX_APK_BYTES && digest.matches(Regex("sha256:[a-f0-9]{64}")))
        return Release(tag, size, digest)
    }

    override fun download(release: Release, destination: Path): ApkInfo {
        val tag = release.tag
        val bytes = bounded(75, LATE) {
            get("https://github.com/$REPO/releases/download/$tag/throwback-$tag.apk", release.size)
        }
        if (bytes.size != release.size) fail("invalid_apk", "The release checksum does not match.")
        Files.write(destination, bytes)
        val candidate = verifyThrowback(destination, expectedDigest = release.digest)
        if (candidate.signer != RELEASE_SIGNER)
            fail("invalid_apk", "The APK is not signed with Throwback's release key.")
        return candidate
    }
}
