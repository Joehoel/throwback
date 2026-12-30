package fyi.kuijper.throwback

import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import fyi.kuijper.throwback.music.MusicAction
import fyi.kuijper.throwback.music.SpotifyStart
import fyi.kuijper.throwback.music.Track
import fyi.kuijper.throwback.player.SlideClock
import fyi.kuijper.throwback.ui.screens.SlideshowScreen
import fyi.kuijper.throwback.ui.theme.ThrowbackTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class MusicControlsTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()

    private val song = Track("Stille nacht", "Koor", actions = MusicAction.entries.toSet())
    private val state = mutableStateOf(UiState.Show(null, SlideClock.Idle, true, "Geen verbinding", song))
    private val actions = mutableListOf<MusicAction>()
    private var photos = 0
    private var starts = 0

    private fun show() = ui.setContent {
        ThrowbackTheme {
            SlideshowScreen(
                state.value, { photos++ }, { photos-- }, {}, actions::add, { starts++ }, { _, _ -> null }, { false }, {}, {},
            )
        }
    }

    private fun key(key: Key) = ui.onNode(isFocused()).performKeyInput { pressKey(key) }

    @Test fun arrowsReachTheMusicAndReturnToThePhotos() {
        show()
        key(Key.DirectionRight)
        ui.runOnIdle { assertEquals(1, photos) }
        key(Key.DirectionDown)
        ui.onNodeWithText("Pauze").assertIsFocused()
        key(Key.DirectionUp)
        ui.onNodeWithContentDescription("Muziek pauzeren").assertIsFocused()
        key(Key.DirectionCenter)
        ui.runOnIdle { state.value = state.value.copy(music = song.copy(playing = false)) }
        ui.onNodeWithContentDescription("Muziek hervatten").assertIsFocused()
        key(Key.DirectionRight)
        ui.onNodeWithContentDescription("Volgend nummer").assertIsFocused()
        key(Key.DirectionCenter)
        key(Key.DirectionLeft)
        key(Key.DirectionLeft)
        key(Key.DirectionCenter)
        ui.runOnIdle {
            assertEquals(listOf(MusicAction.PlayPause, MusicAction.Next, MusicAction.Previous), actions)
            assertEquals(1, photos)
        }
        key(Key.DirectionDown)
        ui.onNodeWithText("Pauze").assertIsFocused()
        key(Key.DirectionDown)
        ui.onNodeWithText("Instellingen").assertDoesNotExist()
    }

    @Test fun focusSurvivesMusicThatStops() {
        show()
        key(Key.DirectionDown)
        key(Key.DirectionUp)
        key(Key.DirectionRight)
        ui.runOnIdle { state.value = state.value.copy(music = song.copy(actions = setOf(MusicAction.PlayPause))) }
        ui.onNodeWithContentDescription("Muziek pauzeren").assertIsFocused()
        ui.onNodeWithContentDescription("Volgend nummer").assertDoesNotExist()
        ui.runOnIdle { state.value = state.value.copy(music = null) }
        ui.onNodeWithText("Pauze").assertIsFocused()
    }

    @Test fun spotifyButtonMakesWayForTheMusicItStarts() {
        state.value = state.value.copy(music = null, spotify = SpotifyStart.Ready)
        show()
        key(Key.DirectionDown)
        repeat(3) { key(Key.DirectionRight) }
        ui.onNodeWithContentDescription("Spotify afspelen").assertIsFocused()
        key(Key.DirectionCenter)
        ui.runOnIdle { assertEquals(1, starts) }
        ui.runOnIdle { state.value = state.value.copy(music = song, spotify = null) }
        ui.onNodeWithContentDescription("Spotify afspelen").assertDoesNotExist()
        ui.onNodeWithContentDescription("Muziek pauzeren").assertIsFocused()
    }

    @Test fun longTitleDoesNotStretchTheBar() {
        state.value = state.value.copy(music = null)
        show()
        key(Key.DirectionDown)
        val before = ui.onNodeWithText("Markeren").assertIsDisplayed().getBoundsInRoot()
        val title = "Een heel lange titel met een Donaudampfschifffahrtsgesellschaftskapitän erin"
        ui.runOnIdle { state.value = state.value.copy(music = song.copy(title = title, artist = title)) }
        val next = ui.onNodeWithContentDescription("Volgend nummer").assertIsDisplayed().getBoundsInRoot()
        val after = ui.onNodeWithText("Markeren").assertIsDisplayed().getBoundsInRoot()
        assertEquals(before, after)
        assertEquals(after.right.value, next.right.value, 1f)
    }
}
