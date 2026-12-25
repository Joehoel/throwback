package fyi.kuijper.throwback.ui.screens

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.Place
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.core.AppLocale
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.render.PhotoSurface
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SafeV
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceS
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
            if (state.captionEnabled) Caption(frame.photo, Modifier.align(Alignment.BottomStart))
        } else if (state.hint == null) {
            LoadingScreen()
        }
        Column(
            Modifier.align(Alignment.TopEnd).padding(horizontal = SafeH, vertical = SafeV),
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(SpaceS),
        ) {
            state.hint?.let { StatusBadge(it, Icons.Default.CloudOff) }
            NowPlaying(state.music)
        }
        if (showPauseBadge && state.clock.paused) StatusBadge("Gepauzeerd", Icons.Default.Pause, Modifier.align(Alignment.TopStart).padding(horizontal = SafeH, vertical = SafeV))
    }
}

@Composable
private fun Caption(p: PhotoRow, modifier: Modifier) {
    val date = takenDateLabel(p.taken, p.year)
    if (p.description.isNullOrBlank() && date == null && p.place.isNullOrBlank()) return
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, MaterialTheme.colorScheme.background.copy(alpha = 0.86f))))
            .padding(start = 48.dp, end = 48.dp, bottom = 32.dp, top = 64.dp),
        verticalArrangement = Arrangement.spacedBy(SpaceXs),
    ) {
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
    val date = taken?.take(10)?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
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
