package fyi.kuijper.throwback

import android.graphics.Color
import android.util.Log
import android.view.SurfaceView
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.mutableStateOf
import androidx.core.graphics.createBitmap
import androidx.core.view.descendants
import androidx.test.core.app.ActivityScenario
import androidx.test.filters.LargeTest
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.player.SlideClock
import fyi.kuijper.throwback.render.SlideImage
import fyi.kuijper.throwback.ui.screens.ShowCanvas
import kotlin.random.Random
import org.junit.Test

/** Fixed workload for SurfaceFlinger timestats. See docs/tv-testing.md for capture and interpretation. */
@LargeTest
class RenderProbeTest {
    @Test fun motion() {
        val slides = List(2) { i ->
            val portrait = i == 1
            val bitmap = if (portrait) createBitmap(1080, 1920) else createBitmap(1920, 1080)
            val random = Random(i)
            val row = IntArray(bitmap.width)
            repeat(bitmap.height) { y ->
                for (x in row.indices) row[x] = Color.rgb(x % 256, y % 256, random.nextInt(256))
                bitmap.setPixels(row, 0, row.size, 0, y, row.size, 1)
            }
            bitmap.setHasAlpha(false)
            bitmap.prepareToDraw()
            val photo = PhotoRow("$i", "$i.jpg", "Kerst", 2021, "Aan tafel", null, "/2021/Kerst")
            val image = SlideImage(bitmap, photo.id)
            SlideshowEngine.Frame(photo, image)
        }
        fun slide(i: Int) = UiState.Show(
            slides[i % 2], SlideClock.Idle.start(System.nanoTime(), 3000, false), captionEnabled = true, hint = null,
        )
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            val state = mutableStateOf(slide(0))
            scenario.onActivity { it.setContent { ShowCanvas(state.value) } }
            repeat(4) { i ->
                if (i > 0) scenario.onActivity { state.value = slide(i) }
                Thread.sleep(3000)
            }
            scenario.onActivity { activity ->
                val root = activity.window.decorView as ViewGroup
                val view = root.descendants.filterIsInstance<SurfaceView>().single()
                check(view.holder.surface.isValid)
                Log.i("ThrowbackTest", "mode=${view.display.mode} ui=${view.width}x${view.height} buffer=${view.holder.surfaceFrame}")
            }
        }
    }
}
