package fyi.kuijper.throwback.ui.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.Place
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.core.AppLocale
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.music.Track
import fyi.kuijper.throwback.render.PhotoSurface
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SafeV
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceS
import fyi.kuijper.throwback.ui.theme.SpaceXl
import fyi.kuijper.throwback.ui.theme.SpaceXs
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** The Activity and DreamService observe the same clock, including while controls are visible. */
@Composable
fun ShowCanvas(state: UiState.Show, modifier: Modifier = Modifier, showPauseBadge: Boolean = true) {
    val frame = state.frame
    Box(modifier.fillMaxSize().background(Color.Black)) {
        if (frame != null) {
            PhotoSurface(frame.image, state.clock)
        } else if (state.hint == null) {
            LoadingScreen()
        }
        PhotoText(frame?.photo?.takeIf { state.captionEnabled }, state.music?.takeIf { it.playing }, Modifier.align(Alignment.BottomStart))
        state.hint?.let {
            StatusBadge(it, Icons.Default.CloudOff, Modifier.align(Alignment.TopEnd).padding(horizontal = SafeH, vertical = SafeV))
        }
        if (showPauseBadge && state.clock.paused) StatusBadge("Gepauzeerd", Icons.Default.Pause, Modifier.align(Alignment.TopStart).padding(horizontal = SafeH, vertical = SafeV))
    }
}

/** The caption and the current song share one gradient along the bottom of the photo. */
@Composable
private fun PhotoText(photo: PhotoRow?, music: Track?, modifier: Modifier) {
    val captioned = photo != null &&
        (!photo.description.isNullOrBlank() || takenDateLabel(photo.taken, photo.year) != null || !photo.place.isNullOrBlank())
    // Keep the last song while it fades out.
    var last by remember { mutableStateOf(music) }
    if (music != null) last = music
    val visibility by animateFloatAsState(if (music != null) 1f else 0f, label = "music")
    val song = last?.takeIf { music != null || visibility > 0f }
    if (!captioned && song == null) return
    // A caption appears together with its photo, so only the song may fade the gradient.
    val shade = MaterialTheme.colorScheme.background.copy(alpha = if (captioned) .86f else .86f * visibility)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, shade)))
            .padding(start = SafeH, end = SafeH, bottom = 32.dp, top = 64.dp),
        horizontalArrangement = Arrangement.spacedBy(SpaceXl),
        verticalAlignment = Alignment.Bottom,
    ) {
        Box(Modifier.weight(1f)) { if (photo != null && captioned) Caption(photo) }
        if (song != null) NowPlaying(song, Modifier.graphicsLayer { alpha = visibility }, Modifier.widthIn(max = 210.dp))
    }
}

@Composable
private fun Caption(p: PhotoRow) {
    val date = takenDateLabel(p.taken, p.year)
    Column(verticalArrangement = Arrangement.spacedBy(SpaceXs)) {
        p.description?.let {
            Text(it, style = MaterialTheme.typography.titleLarge, color = Color.White)
        }
        date?.let {
            Text(it, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
        }
        p.place?.let { place ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    Icons.Default.Place,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                    tint = MaterialTheme.colorScheme.primary,
                )
                Spacer(Modifier.width(SpaceXs))
                Text(place, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
            }
        }
    }
}

private val dutchDate = DateTimeFormatter.ofPattern("d MMMM yyyy", AppLocale)

/**
 * Exact capture date from [PhotoRow.taken] (ISO like "2009-08-15T…") in NL format. Uses only the
 * date part (first 10 chars) so a timezone can't shift the day. Falls back to the year when a photo
 * has no date metadata.
 */
private fun takenDateLabel(taken: String?, year: Int?): String? {
    val date = taken?.take(10)?.let { LocalDate.parse(it) }
    return date?.format(dutchDate) ?: year?.toString()
}

@Composable
private fun StatusBadge(label: String, icon: ImageVector, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(20.dp))
            .background(MaterialTheme.colorScheme.background.copy(alpha = .92f))
            .padding(horizontal = SpaceM, vertical = SpaceS),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.width(SpaceS))
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurface)
    }
}
