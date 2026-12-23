package fyi.kuijper.throwback.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import fyi.kuijper.throwback.ui.components.LoadingRow
import kotlinx.coroutines.delay

/** Keep fast starts quiet, but show progress while waiting on OneDrive. */
@Composable
fun LoadingScreen() {
    var waiting by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(1_000)
        waiting = true
    }
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        if (waiting) LoadingRow("Foto’s laden…")
    }
}
