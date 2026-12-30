package fyi.kuijper.throwback.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.LayoutModifier
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.music.MusicAction
import fyi.kuijper.throwback.music.Track
import fyi.kuijper.throwback.ui.components.RoundButton
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceS

@Composable
internal fun NowPlaying(track: Track, modifier: Modifier = Modifier, textModifier: Modifier = Modifier, coverSize: Dp = 44.dp) {
    Row(modifier, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        // At 64 dp the corner is 24 dp: the 40 dp corner of the control bar minus its 16 dp padding.
        val shape = RoundedCornerShape(coverSize * .375f)
        val cover = track.cover
        if (cover != null) {
            val image = remember(cover) { cover.asImageBitmap() }
            Image(image, null, Modifier.size(coverSize).clip(shape), contentScale = ContentScale.Crop)
        } else {
            Box(Modifier.size(coverSize).background(MaterialTheme.colorScheme.surfaceVariant, shape), Alignment.Center) {
                Icon(Icons.Default.MusicNote, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
            }
        }
        Column(textModifier) {
            Text(
                track.title, color = Color.White, style = MaterialTheme.typography.labelLarge,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            track.artist?.let {
                Text(
                    it, color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Lets a long title shrink instead of setting the width of its container. */
private object NoMinWidth : LayoutModifier {
    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult {
        val content = measurable.measure(constraints)
        return layout(content.width, content.height) { content.place(0, 0) }
    }

    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurable: IntrinsicMeasurable, height: Int) = 0
}

/** [focus] goes to play or pause, or to the first button when the music app has neither. */
@Composable
internal fun MusicControls(track: Track, focus: FocusRequester, onAction: (MusicAction) -> Unit, modifier: Modifier = Modifier) {
    val first = if (MusicAction.PlayPause in track.actions) MusicAction.PlayPause else track.actions.firstOrNull()
    Row(modifier.fillMaxWidth(), Arrangement.spacedBy(SpaceM), Alignment.CenterVertically) {
        NowPlaying(track, Modifier.weight(1f).then(NoMinWidth), Modifier.weight(1f), coverSize = 64.dp)
        Row(horizontalArrangement = Arrangement.spacedBy(SpaceS)) {
            for (action in MusicAction.entries) if (action in track.actions) {
                val (label, icon) = when (action) {
                    MusicAction.Previous -> "Vorig nummer" to Icons.Default.SkipPrevious
                    MusicAction.PlayPause -> if (track.playing) "Muziek pauzeren" to Icons.Default.Pause
                        else "Muziek hervatten" to Icons.Default.PlayArrow
                    MusicAction.Next -> "Volgend nummer" to Icons.Default.SkipNext
                }
                RoundButton(label, icon, { onAction(action) }, if (action == first) Modifier.focusRequester(focus) else Modifier)
            }
        }
    }
}
