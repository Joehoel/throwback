package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.JpegSegments
import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.CancellationException

private const val MAX_WIDENINGS = 4
private const val SLACK_BYTES = 16 * 1024

/** Read through the JPEG headers, bounding both range size and retries for malformed files. */
internal suspend fun readMetadataHeader(
    initialBytes: Int = 128 * 1024,
    maxBytes: Int = 1024 * 1024,
    fetch: suspend (Int) -> ByteArray?,
): ByteArray? {
    suspend fun read(size: Int) = try {
        fetch(size)
    } catch (e: CancellationException) {
        throw e
    } catch (e: OneDriveAuth.ReauthRequired) {
        throw e
    } catch (e: PhotoUnavailable) {
        throw e
    } catch (_: Exception) {
        null // Optional metadata. Keep any partial header and retry on a later display.
    }

    var bytes = read(initialBytes) ?: return null
    repeat(MAX_WIDENINGS) {
        val needed = JpegSegments.headerEnd(bytes) ?: return bytes
        if (needed <= bytes.size || bytes.size >= maxBytes) return bytes
        // Grow geometrically and leave room for the marker following the truncated segment.
        val next = maxOf(needed + SLACK_BYTES, bytes.size * 2)
        bytes = read(minOf(next, maxBytes)) ?: return bytes
    }
    return bytes
}
