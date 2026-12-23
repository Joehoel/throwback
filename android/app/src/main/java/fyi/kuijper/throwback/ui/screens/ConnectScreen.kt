@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Link
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.WelcomeLayout
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.rememberInitialFocus
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceXl

@Composable
fun ConnectScreen(providerName: String, onConnect: () -> Unit) {
    val focus = rememberInitialFocus()
    WelcomeLayout {
        Column(Modifier.widthIn(max = 410.dp)) {
            Wordmark(large = true)
            Spacer(Modifier.height(SpaceM))
            Text(
                "Je mooiste foto's uit $providerName,\nop het grote scherm.",
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(SpaceXl))
            ActionButton(
                label = "$providerName koppelen",
                icon = Icons.Default.Link,
                onClick = onConnect,
                modifier = Modifier.focusRequester(focus),
                primary = true,
            )
        }
    }
}
