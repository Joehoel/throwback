@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.MenuLayout
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.rememberInitialFocus
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceXl

@Composable
fun ErrorScreen(state: UiState.Error, onRetry: () -> Unit, onChangeFolder: () -> Unit) {
    val focus = rememberInitialFocus()
    MenuLayout(heading = {
        Column {
            Wordmark()
            Spacer(Modifier.height(SpaceXl))
            Icon(
                Icons.Default.ErrorOutline,
                contentDescription = null,
                modifier = Modifier.size(56.dp),
                tint = MaterialTheme.colorScheme.error,
            )
        }
    }) {
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = SafeH).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.Center,
        ) {
            Text("Er ging iets mis", style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(SpaceM))
            Text(
                state.message,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(SpaceXl))
            ActionButton(
                label = "Opnieuw",
                icon = Icons.Default.Refresh,
                onClick = onRetry,
                modifier = Modifier.focusRequester(focus),
                primary = true,
            )
            if (state.canChangeFolder) {
                Spacer(Modifier.height(SpaceM))
                ActionButton("Andere map", Icons.Default.Folder, onChangeFolder)
            }
        }
    }
}
