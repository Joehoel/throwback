package fyi.kuijper.throwback.ui.screens

import android.os.SystemClock
import androidx.compose.animation.core.withInfiniteAnimationFrameMillis
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.ui.components.PolaroidPile
import fyi.kuijper.throwback.ui.theme.SpaceL
import kotlinx.coroutines.delay

private const val QUIET_MS = 1_000L

// Reading the index and waiting for the first photo are two screens. The pile keeps growing across both.
private var startedAt = 0L
private var leftAt = 0L

/** Keep fast starts quiet, but show progress while waiting for photos. */
@Composable
fun LoadingScreen() {
    val start = remember {
        val now = SystemClock.uptimeMillis()
        if (now - leftAt > 100) startedAt = now
        // Until the first screen has left the composition, a second one can only be its successor.
        leftAt = Long.MAX_VALUE / 2
        startedAt + QUIET_MS
    }
    DisposableEffect(Unit) { onDispose { leftAt = SystemClock.uptimeMillis() } }
    var waiting by remember { mutableStateOf(SystemClock.uptimeMillis() >= start) }
    var elapsed by remember { mutableLongStateOf(SystemClock.uptimeMillis() - start) }
    LaunchedEffect(Unit) {
        delay(start - SystemClock.uptimeMillis())
        waiting = true
        while (true) withInfiniteAnimationFrameMillis { elapsed = SystemClock.uptimeMillis() - start }
    }
    Column(
        Modifier.fillMaxSize().background(Color.Black),
        verticalArrangement = Arrangement.spacedBy(SpaceL, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (waiting) {
            PolaroidPile({ elapsed }, Modifier.size(208.dp))
            // The screensaver has no Surface, so its default content colour is black.
            Text(
                "Foto’s laden…",
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
