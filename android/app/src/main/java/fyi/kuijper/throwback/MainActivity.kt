package fyi.kuijper.throwback

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.tv.material3.Surface
import fyi.kuijper.throwback.remote.Reply
import fyi.kuijper.throwback.ui.ConnectFlow
import fyi.kuijper.throwback.ui.screens.MusicHintScreen
import fyi.kuijper.throwback.ui.screens.ScreensaverHintScreen
import fyi.kuijper.throwback.ui.theme.ThrowbackTheme
import kotlinx.coroutines.launch

private val musicAccessSettings = Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()
    private val music get() = (application as ThrowbackApp).music
    private var showHint by mutableStateOf(false)
    private var showMusicHint by mutableStateOf(false)
    private val control = TvControl { command ->
        if (hasWindowFocus()) vm.control(command, showHint || showMusicHint) else Reply(error = "not_in_focus")
    }

    private val container get() = (application as ThrowbackApp).container

    override fun onStart() {
        super.onStart()
        container.slideshow.hostStarted()
    }

    override fun onStop() {
        container.slideshow.hostStopped()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        control.start(lifecycleScope)
    }

    override fun onPause() {
        control.stop()
        super.onPause()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val appSettings = container.settings
        // Does this device even have a screensaver settings page? (Emulators / some TV flavors don't.)
        // If not: hide the button and skip the hint.
        val screensaverConfigurable = Intent("android.settings.DREAM_SETTINGS")
            .resolveActivity(packageManager) != null
        showHint = screensaverConfigurable && !appSettings.screensaverHintShown
        fun dismissHint() {
            appSettings.screensaverHintShown = true
            showHint = false
        }
        showMusicHint = !music.hasAccess && !appSettings.musicHintShown &&
            musicAccessSettings.resolveActivity(packageManager) != null
        fun dismissMusicHint() {
            appSettings.musicHintShown = true
            showMusicHint = false
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) { music.resumeInterrupted() }
        }

        setContent {
            ThrowbackTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    shape = RectangleShape,
                ) {
                    val state by vm.state.collectAsState()

                    // One-time hints once the show is running, only if the device can configure screensavers.
                    if (showHint && state is UiState.Show) {
                        ScreensaverHintScreen(
                            onOpenSettings = {
                                dismissHint()
                                openScreensaverSettings()
                            },
                            onLater = ::dismissHint,
                        )
                    } else if (showMusicHint && state is UiState.Show) {
                        MusicHintScreen(
                            onOpenSettings = {
                                dismissMusicHint()
                                try {
                                    startActivity(musicAccessSettings)
                                } catch (_: Exception) {
                                    // The show continues without music.
                                }
                            },
                            onLater = ::dismissMusicHint,
                        )
                    } else {
                        ConnectFlow(
                            state = state,
                            vm = vm,
                            onExitApp = { finish() },
                            onOpenScreensaverSettings = ::openScreensaverSettings,
                            screensaverConfigurable = screensaverConfigurable,
                        )
                    }
                }
            }
        }
    }

    /**
     * Android TV has no guaranteed deeplink to the screensaver setting. Try its page and fall back to
     * general settings.
     */
    private fun openScreensaverSettings() {
        // Only intents that either open the right page or throw cleanly. An explicit component (e.g.
        // com.android.tv.settings/...DaydreamActivity) "succeeds" on some Google TV flavors without
        // showing anything ("Activity is not supported in current flavor") and would mask the working
        // fallback — so we leave it out.
        val candidates = listOf(
            Intent("android.settings.DREAM_SETTINGS"),
            Intent(android.provider.Settings.ACTION_SETTINGS),
        )
        for (intent in candidates) {
            try {
                startActivity(intent)
                return
            } catch (_: Exception) {
                // not available on this device → try the next
            }
        }
    }
}
