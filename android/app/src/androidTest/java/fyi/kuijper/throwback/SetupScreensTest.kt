package fyi.kuijper.throwback

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.tv.material3.Surface
import fyi.kuijper.throwback.engine.SignInCode
import fyi.kuijper.throwback.engine.SourceStatus
import fyi.kuijper.throwback.ui.screens.CodeScreen
import fyi.kuijper.throwback.ui.screens.ConnectScreen
import fyi.kuijper.throwback.ui.screens.FolderPickerScreen
import fyi.kuijper.throwback.ui.screens.MusicHintScreen
import fyi.kuijper.throwback.ui.screens.ScreensaverHintScreen
import fyi.kuijper.throwback.ui.screens.SettingsScreen
import fyi.kuijper.throwback.ui.screens.indexStatusText
import fyi.kuijper.throwback.ui.theme.ThrowbackTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class SetupScreensTest {
    private fun show(content: @Composable () -> Unit) = ui.setContent {
        ThrowbackTheme { Surface(shape = RectangleShape) { content() } }
    }

    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    @Test fun welcomeStartsOnTheConnectButton() {
        show { ConnectScreen("Familiearchief") {} }
        ui.onNodeWithText("Familiearchief koppelen").assertIsDisplayed().assertIsFocused()
    }

    @Test fun anEmptyDriveOffersToLookAgain() {
        var reloads = 0
        val root = UiState.PickFolder(
            listOf(Crumb(null, "OneDrive")), emptyList(), emptyList(), loading = false, canCancel = false, preparing = false,
        )
        show { FolderPickerScreen(root, {}, {}, {}, {}, {}, onReload = { reloads++ }) }
        ui.onNodeWithText("Je OneDrive heeft nog geen mappen", substring = true).assertIsDisplayed()
        ui.onNodeWithText("Opnieuw").assertIsFocused().performKeyInput { pressKey(Key.DirectionCenter) }
        ui.runOnIdle { assertEquals(1, reloads) }
    }

    @Test fun codeAndVerificationAddressFitTogether() {
        val code = SignInCode("B7KH4NPLR", "https://example.invalid/devicelogin")
        show { CodeScreen(UiState.ShowCode(code), "Familiearchief") }
        ui.onNodeWithText("Familiearchief koppelen").assertIsDisplayed()
        ui.onNodeWithText("example.invalid/devicelogin").assertIsDisplayed()
        ui.onNodeWithText("B7K\u2009H4N\u2009PLR").assertIsDisplayed()
        ui.onNodeWithText("Wachten op inloggen…").assertIsDisplayed()
    }

    @Test fun screensaverIsOptional() {
        show { ScreensaverHintScreen({}, {}) }
        ui.onNodeWithText("Open TV-instellingen").assertIsFocused()
        ui.onNodeWithText("Later").assertIsDisplayed()
    }

    @Test fun musicAccessIsOptional() {
        show { MusicHintScreen({}, {}) }
        ui.onNodeWithText("Open TV-instellingen").assertIsDisplayed().assertIsFocused()
        ui.onNodeWithText("Later").assertIsDisplayed()
    }

    @Test fun allSettingsAreVisibleWithScreensaverAndLocationDetails() {
        val state = UiState.Settings(
            playback = SettingsSnapshot(slideSeconds = 8, shuffle = true, captionEnabled = true),
            folderPath = "Familiearchief/Foto’s/Familie",
            index = indexStatusText(
                SourceStatus(indexed = 12486, located = 4010, geocoded = 3812, lastCheckedAt = System.currentTimeMillis()),
            ),
        )
        show {
            SettingsScreen(
                state, providerName = "Familiearchief", onSeconds = {}, onShuffle = {}, onCaption = {}, onClose = {},
                onChangeFolder = {}, onOpenScreensaverSettings = {}, onDisconnect = {},
                screensaverConfigurable = true,
            )
        }
        ui.onNodeWithText("Fotomap").assertIsFocused()
        ui.onNodeWithText("3.812 van 4.010 foto’s met gps").assertIsDisplayed()
        ui.onNodeWithText("Screensaver instellen").assertIsDisplayed()
        ui.onNodeWithText("Familiearchief loskoppelen").assertIsDisplayed()
    }
}
