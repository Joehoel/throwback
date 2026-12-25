package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.PhotoUnavailable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class MetadataHeaderTest {
    @Test fun cancellationAndLostAccessPropagate() = runBlocking {
        for (error in listOf(CancellationException(), OneDriveAuth.ReauthRequired(), PhotoUnavailable())) {
            assertSame(error, runCatching { readMetadataHeader { throw error } }.exceptionOrNull())
        }
    }

    @Test fun aFailedFirstDownloadLeavesMetadataUnknown() = runBlocking {
        assertNull(readMetadataHeader { error("netwerkfout") })
    }

    private fun jpegWithApp1(declaredLen: Int): ByteArray {
        val app1End = 2 + 2 + declaredLen           // SOI(2) + marker(2) + declaredLen
        val total = app1End + 2                      // + SOS marker
        return ByteArray(total).also {
            it[0] = 0xFF.toByte(); it[1] = 0xD8.toByte()                 // SOI
            it[2] = 0xFF.toByte(); it[3] = 0xE1.toByte()                 // APP1 marker
            it[4] = (declaredLen ushr 8).toByte(); it[5] = (declaredLen and 0xFF).toByte()
            it[app1End] = 0xFF.toByte(); it[app1End + 1] = 0xDA.toByte() // SOS (start of scan)
        }
    }

    @Test fun onlyWidenUntilTheScanIsReached() = runBlocking {
        val full = jpegWithApp1(declaredLen = 200)
        val windows = mutableListOf<Int>()
        val bytes = readMetadataHeader(initialBytes = 8) { size ->
            windows += size
            full.copyOf(minOf(size, full.size))
        }
        assertArrayEquals(full, bytes)
        assertEquals(2, windows.size)
        assertEquals(8, windows.first())
        assertTrue(windows.last() > 8)
    }

    // A camera thumbnail can fill one EXIF segment up to its 64 KB limit. The first read covers it.
    @Test fun aCompleteHeaderNeedsOneRequest() = runBlocking {
        val full = jpegWithApp1(declaredLen = 40)
        val windows = mutableListOf<Int>()
        assertSame(full, readMetadataHeader { size -> windows += size; full })
        assertEquals(listOf(128 * 1024), windows)
    }

    @Test fun wideningStopsAtTheByteLimit() = runBlocking {
        val full = jpegWithApp1(declaredLen = 5000)
        val windows = mutableListOf<Int>()
        val bytes = readMetadataHeader(initialBytes = 8, maxBytes = 64) { size ->
            windows += size
            full.copyOf(size)
        }
        assertArrayEquals(full.copyOf(64), bytes)
        assertEquals(listOf(8, 64), windows)
    }

    @Test fun aFailedWideningPreservesTheFirstSlice() = runBlocking {
        val first = jpegWithApp1(declaredLen = 200).copyOf(8)
        assertSame(first, readMetadataHeader(initialBytes = 8) { if (it == 8) first else error("netwerkfout") })
    }
}
