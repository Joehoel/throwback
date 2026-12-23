@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import androidx.compose.material.icons.Icons
import androidx.compose.ui.graphics.vector.ImageVector
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SafeV
import androidx.compose.material.icons.filled.Place
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.core.AppLocale
import fyi.kuijper.throwback.onedrive.PhotoRow
import fyi.kuijper.throwback.ui.SlideImage
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceS
import fyi.kuijper.throwback.ui.theme.SpaceXs
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@Composable
internal fun SlideshowCanvas(
    image: SlideImage?,
    paused: Boolean,
    slideMillis: Int,
    crossfadeMillis: Int,
) {
    Crossfade(targetState = image, animationSpec = tween(crossfadeMillis), label = "foto") { slide ->
        if (slide == null) return@Crossfade
        slide.blurred?.let { background ->
            Image(
                bitmap = remember(background) { background.asImageBitmap() },
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
        val progress = remember(slide) { Animatable(0f) }
        LaunchedEffect(slide, paused) {
            if (!paused) {
                val remaining = ((1f - progress.value) * slideMillis).toInt()
                progress.animateTo(1f, tween(remaining, easing = LinearEasing))
            }
        }
        Image(
            bitmap = remember(slide) { slide.sharp.asImageBitmap() },
            contentDescription = null,
            contentScale = if (slide.landscape) ContentScale.Crop else ContentScale.Fit,
            modifier = Modifier.fillMaxSize().graphicsLayer {
                val p = progress.value
                val kb = slide.kb
                val scale = lerp(kb.scaleStart, kb.scaleEnd, p) + if (slide.landscape) 0f else 0.18f
                scaleX = scale
                scaleY = scale
                translationX = lerp(kb.panXStart, kb.panXEnd, p) * (scale - 1f) * size.width / 2f
                translationY = lerp(kb.panYStart, kb.panYEnd, p) * (scale - 1f) * size.height / 2f
            },
        )
    }
}

@Composable
internal fun Caption(p: PhotoRow, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, MaterialTheme.colorScheme.background.copy(alpha = 0.86f))))
            .padding(start = 48.dp, end = 48.dp, bottom = 32.dp, top = 64.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(SpaceXs)) {
            p.description?.let {
                Text(it, style = MaterialTheme.typography.titleLarge, color = Color.White)
            }
            takenDateLabel(p.taken, p.year)?.let {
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
internal fun StatusBadge(label: String, icon: ImageVector, modifier: Modifier) {
    Row(
        modifier = modifier
            .padding(horizontal = SafeH, vertical = SafeV)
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
