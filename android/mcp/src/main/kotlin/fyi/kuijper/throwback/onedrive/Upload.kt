package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.PhotoRef
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink

/** The callback rechecks access and journals immediately before PUT. A failed PUT is never retried, even when the response was lost. */
internal suspend fun upload(
    http: OkHttpClient, token: String, ref: PhotoRef, bytes: ByteArray, recheck: suspend () -> Unit,
): PhotoRef {
    val client = http.newBuilder().retryOnConnectionFailure(false).followRedirects(false).build()
    val start = Request.Builder()
        .url("https://graph.microsoft.com/v1.0/me/drive/items/${ref.photo.item}/createUploadSession")
        .header("Authorization", "Bearer $token")
        .header("If-Match", ref.version)
        .post(Once(ByteArray(0)))
        .build()
    val url = client.newCall(start).read { response ->
        if (!response.isSuccessful) throw GraphFailure(response.code)
        response.readJson().getString("uploadUrl").toHttpUrl()
    }
    check(url.isHttps && url.username.isEmpty() && url.password.isEmpty())
    // The preauthenticated URL receives the photo only. If-Match guards creation, not the final PUT.
    val put = Request.Builder().url(url)
        .header("Content-Range", "bytes 0-${bytes.lastIndex}/${bytes.size}")
        .put(Once(bytes)).build()
    recheck()
    return client.forTransfer(bytes.size).newCall(put).read { response ->
        if (response.code != 200 && response.code != 201) throw GraphFailure(response.code)
        val item = response.readJson()
        check(item.getString("id") == ref.photo.item && item.getLong("size") == bytes.size.toLong())
        PhotoRef(ref.photo, checkNotNull(item.optStringOrNull("eTag")))
    }
}

private class Once(private val bytes: ByteArray) : RequestBody() {
    override fun isOneShot() = true
    override fun contentType() = null
    override fun contentLength() = bytes.size.toLong()
    override fun writeTo(sink: BufferedSink) {
        sink.write(bytes)
    }
}
