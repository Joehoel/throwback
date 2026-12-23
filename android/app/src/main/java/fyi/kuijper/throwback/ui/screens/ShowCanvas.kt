@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.ui.surface.PhotoSurfaceView

/** The Activity and DreamService share the same decoded frame, timing and overlays. */
@Composable
fun ShowCanvas(state: UiState.Show, paused: Boolean, modifier: Modifier = Modifier) {
    val slideMillis = state.slideSeconds * 1000
    val fade = if (state.userInitiated) 200 else 1500
    val image = state.frame?.image
    Box(modifier.fillMaxSize().background(Color.Black)) {
        if (image == null) {
            // Detach both renderers immediately when access to the current photo is lost.
            if (state.hint == null) LoadingScreen()
        } else if (state.surfaceRenderer) {
            val context = LocalContext.current
            val view = remember(context) { PhotoSurfaceView(context) }
            AndroidView(factory = { view }, modifier = Modifier.fillMaxSize()) {
                it.setPaused(paused)
                it.setSlideMillis(slideMillis)
            }
            LaunchedEffect(view, image) { view.present(image, fade.toFloat()) }
        } else {
            SlideshowCanvas(image, paused, slideMillis, fade)
        }
        if (state.captionEnabled) state.frame?.let {
            Caption(it.photo, Modifier.align(Alignment.BottomStart))
        }
        state.hint?.let { SlideHint(it, Modifier.align(Alignment.TopEnd)) }
        if (paused) {
            Text(
                "⏸ Gepauzeerd",
                style = MaterialTheme.typography.titleMedium,
                color = Color.White,
                modifier = Modifier.align(Alignment.TopStart).padding(32.dp),
            )
        }
    }
}
