package fyi.kuijper.throwback.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.music.Track
import fyi.kuijper.throwback.ui.theme.SpaceS

// The text sits directly on the photo and must stay legible over snow or sky.
// Text with an ellipsis clips its shadow, so a wide blur would show up as a box.
private val onPhoto = Shadow(Color.Black, Offset(0f, 1f), blurRadius = 4f)

@Composable
internal fun NowPlaying(track: Track?, modifier: Modifier = Modifier) {
    // Keep the last track while it fades out.
    var last by remember { mutableStateOf(track) }
    if (track != null) last = track
    AnimatedVisibility(track != null, modifier, enter = fadeIn(), exit = fadeOut()) {
        val shown = last ?: return@AnimatedVisibility
        Row(
            horizontalArrangement = Arrangement.spacedBy(SpaceS),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val cover = shown.cover
            if (cover != null) {
                val image = remember(cover) { cover.asImageBitmap() }
                Image(image, null, Modifier.size(36.dp).clip(RoundedCornerShape(4.dp)), contentScale = ContentScale.Fit)
            } else {
                Icon(Icons.Default.MusicNote, null, Modifier.size(20.dp), tint = Color.White)
            }
            Column(Modifier.widthIn(max = 200.dp)) {
                Line(shown.title, MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp, lineHeight = 18.sp))
                shown.artist?.let {
                    Line(it, MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 17.sp))
                }
            }
        }
    }
}

@Composable
private fun Line(text: String, style: TextStyle) = Text(
    text, style = style.copy(shadow = onPhoto), color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis,
)
