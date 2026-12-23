package fyi.kuijper.throwback

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.core.graphics.createBitmap
import fyi.kuijper.throwback.engine.SlideshowEngine
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.ui.SlideImage
import fyi.kuijper.throwback.ui.blurredBackground
import fyi.kuijper.throwback.ui.randomKenBurns
import fyi.kuijper.throwback.ui.screens.ShowCanvas
import org.junit.Rule
import org.junit.Test
import kotlin.random.Random

class ShowCanvasTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun portraitCaptionPauseAndConnectionHintSurviveRendererChanges() {
        val photo = PhotoRow("a", "a.jpg", "Kerst", 2021, "Aan tafel", null, "/2021/Kerst")
        val bitmap = createBitmap(180, 320)
        val image = SlideImage(bitmap, blurredBackground(bitmap), randomKenBurns(Random(1), false))
        val frame = SlideshowEngine.Frame(photo, image)
        val state = mutableStateOf(
            UiState.Show(
                frame, paused = true, captionEnabled = true, hint = "Geen verbinding",
                surfaceRenderer = false, slideSeconds = 8, userInitiated = false,
            ),
        )
        compose.setContent { ShowCanvas(state.value, paused = state.value.paused) }
        for (surface in listOf(false, true, false)) {
            compose.runOnIdle { state.value = state.value.copy(surfaceRenderer = surface) }
            compose.onNodeWithText("Aan tafel").assertIsDisplayed()
            compose.onNodeWithText("Geen verbinding").assertIsDisplayed()
            compose.onNodeWithText("Gepauzeerd", substring = true).assertIsDisplayed()
        }
        compose.runOnIdle { state.value = state.value.copy(frame = null, hint = null, paused = false) }
        compose.onNodeWithText("Aan tafel").assertDoesNotExist()
        compose.onNodeWithText("Geen verbinding").assertDoesNotExist()
    }
}
