@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.ui.components.LoadingRow
import fyi.kuijper.throwback.ui.components.ScreenHeader
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.rememberQrBitmap
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SafeV
import fyi.kuijper.throwback.ui.theme.SpaceL
import fyi.kuijper.throwback.ui.theme.SpaceS

@Composable
fun CodeScreen(state: UiState.ShowCode, providerName: String) {
    val qr = rememberQrBitmap(state.code.verificationUri)
    Column(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
            .padding(horizontal = SafeH, vertical = SafeV),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(54.dp),
        ) {
            // White frame keeps the QR code scannable against the dark background.
            if (qr != null) {
                Image(
                    bitmap = qr,
                    contentDescription = "QR-code naar ${state.code.verificationUri}",
                    modifier = Modifier
                        .clip(RoundedCornerShape(16.dp))
                        .background(Color.White)
                        .padding(16.dp)
                        .size(260.dp),
                )
            }
            Column {
                Wordmark()
                Spacer(Modifier.height(SpaceL))
                ScreenHeader(
                    title = "$providerName koppelen",
                    subtitle = if (qr != null) "Scan de QR-code of ga op je telefoon naar" else "Ga op je telefoon naar",
                )
                Spacer(Modifier.height(SpaceS))
                Text(
                    state.code.verificationUri.removePrefix("https://"),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
                Spacer(Modifier.height(SpaceL))
                Text(
                    "Voer deze code in",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(SpaceS))
                Text(
                    displayCode(state.code.userCode),
                    style = MaterialTheme.typography.displayLarge.copy(
                        fontFamily = FontFamily.Monospace, fontSize = 52.sp, letterSpacing = 1.sp,
                    ),
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier
                        .clip(RoundedCornerShape(14.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = SpaceL, vertical = 10.dp),
                )
                Spacer(Modifier.height(SpaceL))
                LoadingRow("Wachten op inloggen…")
            }
        }
    }
}

// Only group an uninterrupted code. Separators supplied by the provider are significant.
internal fun displayCode(code: String): String =
    if (code.all { it.isLetterOrDigit() }) code.chunked(3).joinToString("\u2009") else code
