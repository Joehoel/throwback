@file:OptIn(ExperimentalTvMaterial3Api::class)

package fyi.kuijper.throwback.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.progressSemantics
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.CheckCircleOutline
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.Subtitles
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.Tv
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Icon
import androidx.tv.material3.LocalContentColor
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Switch
import androidx.tv.material3.SwitchDefaults
import androidx.tv.material3.Text
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.MenuLayout
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.rememberInitialFocus
import fyi.kuijper.throwback.ui.theme.SpaceL
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceS

@Composable
fun SettingsScreen(
    state: UiState.Settings,
    providerName: String,
    onSeconds: (Int) -> Unit,
    onShuffle: (Boolean) -> Unit,
    onCaption: (Boolean) -> Unit,
    onClose: () -> Unit,
    onChangeFolder: () -> Unit,
    onOpenScreensaverSettings: () -> Unit,
    onDisconnect: () -> Unit,
    screensaverConfigurable: Boolean,
) {
    val focus = rememberInitialFocus()
    var confirmDisconnect by remember { mutableStateOf(false) }
    BackHandler { onClose() }
    val playback = state.playback
    MenuLayout(heading = { IndexStatus(state.index) }) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 49.dp, vertical = SpaceM),
            verticalArrangement = Arrangement.Center,
        ) {
            SettingRow(
                "Fotomap", Icons.Default.FolderOpen, onChangeFolder, Modifier.focusRequester(focus),
                subtitle = state.folderPath?.let(::breadcrumb) ?: providerName,
            ) {
                Text("Wijzigen", style = MaterialTheme.typography.labelLarge)
                Icon(Icons.Default.ChevronRight, null)
            }
            Spacer(Modifier.height(SpaceL))
            Text(
                "Fotoshow", style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(start = 20.dp, bottom = SpaceS),
            )
            ChoiceRow("Tijd per foto", Icons.Default.Schedule, "${playback.slideSeconds} sec.") { direction ->
                onSeconds(playback.slideSeconds + direction)
            }
            ChoiceRow("Volgorde", Icons.Default.Shuffle, if (playback.shuffle) "Willekeurig" else "Chronologisch") {
                onShuffle(!playback.shuffle)
            }
            SettingRow("Bijschrift tonen", Icons.Default.Subtitles, { onCaption(!playback.captionEnabled) }) {
                Switch(
                    checked = playback.captionEnabled,
                    onCheckedChange = null,
                    colors = SwitchDefaults.colors(
                        checkedTrackColor = MaterialTheme.colorScheme.primary,
                        checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                        checkedBorderColor = MaterialTheme.colorScheme.onPrimary,
                    ),
                )
            }
            Box(
                Modifier.padding(horizontal = 20.dp, vertical = 10.dp).height(1.dp).fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surfaceVariant),
            )
            if (screensaverConfigurable) {
                SettingRow("Screensaver instellen", Icons.Default.Tv, onOpenScreensaverSettings) {
                    Icon(Icons.AutoMirrored.Filled.OpenInNew, null, Modifier.size(20.dp))
                }
            }
            SettingRow("$providerName loskoppelen", Icons.Default.LinkOff, { confirmDisconnect = true }) {
                Icon(Icons.Default.ChevronRight, null)
            }
        }
    }
    if (confirmDisconnect) {
        DisconnectDialog(providerName, onCancel = { confirmDisconnect = false }, onDisconnect = onDisconnect)
    }
}

@Composable
private fun IndexStatus(text: IndexStatusText) {
    Column {
        Wordmark()
        Spacer(Modifier.height(32.dp))
        Text("Instellingen", style = MaterialTheme.typography.headlineLarge)
        Spacer(Modifier.height(32.dp))
        InfoLine(text.status, text.bar)
        text.second?.let { InfoLine(it) }
        text.third?.let { InfoLine(it) }
    }
}

@Composable
private fun InfoLine(line: StatusLine, bar: IndexBar? = null) {
    val colors = MaterialTheme.colorScheme
    val icon = when (line.icon) {
        IndexIcon.Info -> Icons.Default.Info
        IndexIcon.Done -> Icons.Default.CheckCircleOutline
        IndexIcon.Sync -> Icons.Default.Sync
        IndexIcon.Clock -> Icons.Default.Schedule
        IndexIcon.Place -> Icons.Default.LocationOn
        IndexIcon.Photos -> Icons.Default.PhotoLibrary
        IndexIcon.Folder -> Icons.Default.FolderOpen
        IndexIcon.Error -> Icons.Default.ErrorOutline
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(icon, null, Modifier.padding(top = 3.dp).size(22.dp),
            tint = if (line.icon == IndexIcon.Error) colors.error else colors.primary)
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(line.title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                if (bar is IndexBar.Measured) {
                    Text("${bar.percent}%", style = MaterialTheme.typography.titleMedium, color = colors.primary)
                }
            }
            if (line.detail != null) {
                val path = line.icon == IndexIcon.Folder
                Text(
                    line.detail,
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurfaceVariant,
                    maxLines = if (path) 1 else 4,
                    overflow = if (path) TextOverflow.StartEllipsis else TextOverflow.Ellipsis,
                )
            }
            if (bar != null) ProgressBar(bar)
            Spacer(Modifier.height(20.dp))
        }
    }
}

@Composable
private fun ProgressBar(bar: IndexBar) {
    val color = MaterialTheme.colorScheme.primary
    val fraction = (bar as? IndexBar.Measured)?.fraction
    val motion = if (fraction == null) {
        rememberInfiniteTransition(label = "Index").animateFloat(
            initialValue = 0f, targetValue = .65f,
            animationSpec = infiniteRepeatable(tween(1600), RepeatMode.Reverse),
            label = "Activiteit",
        )
    } else null
    val track = Modifier.padding(top = 10.dp).fillMaxWidth().height(6.dp)
    Canvas(if (fraction == null) track.progressSemantics() else track.progressSemantics(fraction)) {
        // Read animation state only in the draw pass, so the menu and focus stay untouched.
        val inset = size.height / 2
        val width = size.width - size.height
        fun point(x: Float) = Offset(inset + x * width, inset)
        drawLine(color.copy(alpha = .21f), point(0f), point(1f), size.height, StrokeCap.Round)
        val start = motion?.value ?: 0f
        val length = fraction ?: .35f
        if (length > 0) drawLine(color, point(start), point(start + length), size.height, StrokeCap.Round)
    }
}

@Composable
private fun ChoiceRow(title: String, icon: ImageVector, value: String, onChange: (Int) -> Unit) {
    val adjust = Modifier.onPreviewKeyEvent { event ->
        val direction = when (event.key) {
            Key.DirectionLeft -> -1
            Key.DirectionRight -> 1
            else -> return@onPreviewKeyEvent false
        }
        if (event.type == KeyEventType.KeyDown) onChange(direction)
        true
    }
    SettingRow(title, icon, { onChange(1) }, adjust) {
        Icon(Icons.Default.ChevronLeft, null)
        Text(value, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = SpaceS))
        Icon(Icons.Default.ChevronRight, null)
    }
}

@Composable
private fun SettingRow(
    title: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    trailing: @Composable () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = modifier.fillMaxWidth(),
        onClick = onClick,
        shape = ClickableSurfaceDefaults.shape(RoundedCornerShape(14.dp)),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1.025f),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = if (subtitle != null) colors.surfaceVariant else Color.Transparent,
            contentColor = colors.onSurface,
            focusedContainerColor = colors.primary,
            focusedContentColor = colors.onPrimary,
        ),
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = if (subtitle != null) 84.dp else 58.dp)
                .padding(horizontal = 20.dp, vertical = SpaceS),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(if (subtitle != null) 28.dp else 24.dp))
            Spacer(Modifier.width(SpaceM))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                if (subtitle != null) {
                    Text(
                        subtitle,
                        style = MaterialTheme.typography.bodyLarge,
                        color = LocalContentColor.current.copy(alpha = .87f),
                        maxLines = 1,
                        overflow = TextOverflow.StartEllipsis,
                    )
                }
            }
            trailing()
        }
    }
}

@Composable
private fun DisconnectDialog(providerName: String, onCancel: () -> Unit, onDisconnect: () -> Unit) {
    Dialog(onDismissRequest = onCancel) {
        val focus = rememberInitialFocus()
        Column(
            Modifier.background(MaterialTheme.colorScheme.surface, RoundedCornerShape(20.dp)).padding(SpaceL),
            verticalArrangement = Arrangement.spacedBy(SpaceM),
        ) {
            Text("$providerName loskoppelen?", style = MaterialTheme.typography.titleLarge)
            Text(
                "De fotoshow stopt. Markeringen die nog op deze tv staan worden gewist. Je foto’s blijven bewaard.",
                style = MaterialTheme.typography.bodyLarge,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(SpaceL)) {
                ActionButton("Annuleren", Icons.Default.Close, onCancel, Modifier.focusRequester(focus))
                ActionButton("Loskoppelen", Icons.Default.LinkOff, onDisconnect)
            }
        }
    }
}
