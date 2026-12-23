package fyi.kuijper.throwback

import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.core.graphics.createBitmap
import androidx.core.view.descendants
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.player.SlideClock
import fyi.kuijper.throwback.render.SlideImage
import fyi.kuijper.throwback.ui.screens.ShowCanvas
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class ShowCanvasTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun frame(color: Int, portrait: Boolean): SlideshowEngine.Frame {
        val photo = PhotoRow("$color", "a.jpg", "Kerst", 2021, "Aan tafel", null, "/2021/Kerst")
        val bitmap = if (portrait) createBitmap(180, 320) else createBitmap(320, 180)
        bitmap.eraseColor(color)
        bitmap.setHasAlpha(false)
        return SlideshowEngine.Frame(photo, SlideImage(bitmap, photo.id))
    }

    private fun surface() = (compose.activity.window.decorView as ViewGroup)
        .descendants.filterIsInstance<SurfaceView>().singleOrNull()

    // Compose semantics alone would also pass if the photo layer stayed black.
    private fun awaitPhoto(color: Int) {
        val pixels = createBitmap(16, 9)
        val main = Handler(Looper.getMainLooper())
        compose.waitUntil(5000) {
            val result = CompletableFuture<Int>()
            compose.runOnUiThread {
                val view = surface()
                if (view == null || !view.holder.surface.isValid) result.complete(PixelCopy.ERROR_SOURCE_NO_DATA)
                else PixelCopy.request(view, pixels, { result.complete(it) }, main)
            }
            result.get(2, TimeUnit.SECONDS) == PixelCopy.SUCCESS &&
                pixels.getPixel(8, 4) == color && pixels.getPixel(0, 4) == color
        }
    }

    @Test fun portraitPauseManualStepAndRemoval() {
        val portrait = frame(Color.RED, portrait = true)
        val landscape = frame(Color.BLUE, portrait = false)
        val paused = SlideClock.Idle.withPause(true, System.nanoTime())
        val state = mutableStateOf(
            UiState.Show(portrait, paused.start(System.nanoTime(), 8000, false), captionEnabled = true, hint = "Geen verbinding"),
        )
        compose.setContent { ShowCanvas(state.value) }
        awaitPhoto(Color.RED)
        compose.onNodeWithText("Aan tafel").assertIsDisplayed()
        compose.onNodeWithText("Geen verbinding").assertIsDisplayed()
        compose.onNodeWithText("Gepauzeerd", substring = true).assertIsDisplayed()
        compose.runOnIdle {
            state.value = state.value.copy(frame = landscape, clock = paused.start(System.nanoTime(), 8000, true))
        }
        awaitPhoto(Color.BLUE)
        compose.runOnIdle { state.value = state.value.copy(frame = null, hint = null) }
        compose.onNodeWithText("Aan tafel").assertDoesNotExist()
        compose.onNodeWithText("Geen verbinding").assertDoesNotExist()
        compose.runOnIdle { assertNull(surface()) }
        repeat(3) {
            compose.runOnIdle {
                state.value = state.value.copy(frame = portrait, clock = SlideClock.Idle.start(System.nanoTime(), 8000, false))
            }
            awaitPhoto(Color.RED)
            compose.runOnIdle { state.value = state.value.copy(frame = null) }
            compose.runOnIdle { assertNull(surface()) }
        }
    }
}
