package fyi.kuijper.throwback.onedrive

import android.graphics.Bitmap
import androidx.core.graphics.createBitmap
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SlideLoaderTest {
    @Test fun smallThumbnailIsNotExpandedToTheRequestedSizeInMemory() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File.createTempFile("photo", ".jpg", context.cacheDir)
        try {
            file.outputStream().use { output ->
                check(createBitmap(160, 90).compress(Bitmap.CompressFormat.JPEG, 90, output))
            }
            val image = loadSlide(context, { file.toURI().toString() }, "small", 1920)
            assertTrue("Unexpected allocation of ${image.bytes} bytes", image.bytes in 1..128 * 1024L)
        } finally {
            file.delete()
        }
    }
}
