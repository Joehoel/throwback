package fyi.kuijper.throwback.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Tv
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.rememberInitialFocus
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceXl

/** One-time post-setup hint to set Throwback as the system screensaver. */
@Composable
fun ScreensaverHintScreen(onOpenSettings: () -> Unit, onLater: () -> Unit) = HintScreen(
    title = "Throwback als screensaver?",
    body = "Laat je foto’s vanzelf verschijnen als je de tv even niet gebruikt.",
    path = "Systeem → Screensaver → Throwback",
    onOpenSettings, onLater,
)

/** Asked once. Android only shares the current song with apps that have notification access. */
@Composable
fun MusicHintScreen(onOpenSettings: () -> Unit, onLater: () -> Unit) = HintScreen(
    title = "Muziek bij je foto’s?",
    body = "Zie welk nummer speelt en laat muziek doorgaan na het startscherm. Throwback leest je meldingen niet.",
    path = "Toegang tot meldingen → Throwback",
    onOpenSettings, onLater,
)

@Composable
private fun HintScreen(title: String, body: String, path: String, onOpenSettings: () -> Unit, onLater: () -> Unit) {
    val focus = rememberInitialFocus()
    BackHandler(enabled = true) { onLater() }
    Column(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState()).padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Wordmark()
        Spacer(Modifier.height(32.dp))
        Text(title, style = MaterialTheme.typography.headlineMedium)
        Spacer(Modifier.height(SpaceM))
        Text(
            body,
            modifier = Modifier.widthIn(max = 410.dp),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(SpaceM))
        Text("Kies in de tv-instellingen", style = MaterialTheme.typography.bodyMedium)
        Text(
            path,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.primary,
        )
        Spacer(Modifier.height(SpaceXl))
        Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            ActionButton(
                label = "Open TV-instellingen",
                icon = Icons.Default.Tv,
                onClick = onOpenSettings,
                modifier = Modifier.focusRequester(focus),
                primary = true,
            )
            ActionButton("Later", Icons.Default.Close, onLater)
        }
    }
}
