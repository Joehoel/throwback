@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Tv
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.MenuLayout
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.rememberInitialFocus
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceXl

/** One-time post-setup hint to set Throwback as the system screensaver. */
@Composable
fun ScreensaverHintScreen(onOpenSettings: () -> Unit, onLater: () -> Unit) {
    val focus = rememberInitialFocus()
    BackHandler(enabled = true) { onLater() }
    MenuLayout(heading = {
        Column {
            Wordmark()
            Spacer(Modifier.height(SpaceXl))
            Icon(
                Icons.Default.Tv,
                contentDescription = null,
                modifier = Modifier.size(56.dp),
                tint = MaterialTheme.colorScheme.primary,
            )
        }
    }) {
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = SafeH).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.Center,
        ) {
            Text("Throwback als screensaver?", style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(SpaceM))
            Text(
                "Laat je foto's vanzelf verschijnen als je de tv even niet gebruikt. " +
                    "Kies in de tv-instellingen Systeem → Screensaver → Throwback. " +
                    "Dit kan ook later via Instellingen.",
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(SpaceXl))
            Row(horizontalArrangement = Arrangement.spacedBy(SpaceM)) {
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
}
