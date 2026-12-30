package fyi.kuijper.throwback.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.keepScreenOn
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.R
import fyi.kuijper.throwback.UNDO_MILLIS
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.library.Mark
import fyi.kuijper.throwback.library.Reason
import fyi.kuijper.throwback.music.MusicAction
import fyi.kuijper.throwback.music.SpotifyStart
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.RoundButton
import fyi.kuijper.throwback.ui.theme.SafeV
import fyi.kuijper.throwback.ui.theme.SpaceM
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val CONTROLS_HIDE_DELAY_MS = 8_000L

private sealed interface Panel {
    data object Controls : Panel
    data class Marking(val photo: PhotoRow, val wasPaused: Boolean) : Panel {
        fun matches(current: PhotoRow?) = current != null && current.id == photo.id &&
            current.rootId == photo.rootId && current.version == photo.version
    }
}

private data class Notice(val message: String, val undo: Mark? = null)

@Composable
fun SlideshowScreen(
    state: UiState.Show,
    onNext: () -> Unit,
    onPrev: () -> Unit,
    onSetPaused: (Boolean) -> Unit,
    onMusic: (MusicAction) -> Unit,
    onStartSpotify: () -> Unit,
    onMark: suspend (PhotoRow, Reason) -> Mark?,
    onUndo: suspend (Mark) -> Boolean,
    onOpenSettings: () -> Unit,
    onExitApp: () -> Unit,
) {
    var panel by remember { mutableStateOf<Panel?>(null) }
    var notice by remember { mutableStateOf<Notice?>(null) }
    val scope = rememberCoroutineScope()
    val showFocus = remember { FocusRequester() }
    val barFocus = remember { FocusRequester() }
    val musicFocus = remember { FocusRequester() }
    var inMusic by remember { mutableStateOf(false) }
    var startedMusic by remember { mutableStateOf(false) }
    var lastKey by remember { mutableIntStateOf(0) }
    val photo = state.frame?.photo
    val musicActions = state.music?.actions.orEmpty()
    val marking = panel as? Panel.Marking

    fun openMarks() {
        if (photo != null) panel = Panel.Marking(photo, state.clock.paused)
    }

    fun mark(option: MarkOption) {
        panel = null
        if (photo == null || marking?.matches(photo) == false) return
        val recent = notice?.undo
        if (recent?.photo?.item == photo.id && recent.reason == option.reason) return
        scope.launch {
            val result = onMark(photo, option.reason)
            notice = if (result == null) Notice("Markeren is niet gelukt")
                else Notice("${option.label} gemarkeerd   ·   Terug om ongedaan te maken", result)
        }
    }

    BackHandler {
        val undo = notice?.undo
        when {
            panel != null -> panel = null
            undo != null -> {
                notice = null
                scope.launch {
                    notice = Notice(if (onUndo(undo)) "Markering verwijderd" else "Ongedaan maken is niet gelukt")
                }
            }
            else -> onExitApp()
        }
    }

    LaunchedEffect(notice) {
        val current = notice ?: return@LaunchedEffect
        val remaining = current.undo?.let { it.markedAt + UNDO_MILLIS - System.currentTimeMillis() }
        delay(remaining?.coerceIn(0, UNDO_MILLIS) ?: 2_000L)
        notice = null
    }

    // Only the picker pauses playback. A new frame from another host cancels it rather than changing the target.
    if (marking != null) {
        DisposableEffect(marking) {
            if (!marking.wasPaused) onSetPaused(true)
            onDispose { if (!marking.wasPaused) onSetPaused(false) }
        }
        if (!marking.matches(photo)) LaunchedEffect(Unit) { panel = null }
    }

    LaunchedEffect(panel) {
        inMusic = false
        startedMusic = false
        if (panel == null) showFocus.requestFocus() else barFocus.requestFocus()
    }

    // Skipping a few songs takes a while, so every key keeps the controls open.
    val starting = state.spotify == SpotifyStart.Starting
    LaunchedEffect(panel, lastKey, starting) {
        if (panel == Panel.Controls && !starting) {
            delay(CONTROLS_HIDE_DELAY_MS)
            panel = null
        }
    }

    // The focused music button can disappear with its app or its song, and the Spotify button once music plays.
    LaunchedEffect(musicActions) {
        if (panel != Panel.Controls) return@LaunchedEffect
        inMusic = musicActions.isNotEmpty() && (inMusic || startedMusic)
        startedMusic = false
        if (inMusic) musicFocus.requestFocus()
    }
    LaunchedEffect(state.music == null) {
        if (panel == Panel.Controls && !inMusic) barFocus.requestFocus()
    }

    Box(
        // A paused photo stands still, so leave that one to the screensaver.
        modifier = (if (photo != null && !state.clock.paused) Modifier.keepScreenOn() else Modifier)
            .fillMaxSize()
            .focusRequester(showFocus)
            .focusable()
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                lastKey++
                val repeat = e.nativeKeyEvent.repeatCount > 0
                val option = MarkOption.forKey(e.nativeKeyEvent.keyCode)
                when {
                    option != null -> if (!repeat) mark(option)
                    panel == Panel.Controls && musicActions.isNotEmpty() && e.key == Key.DirectionUp -> if (!inMusic) {
                        inMusic = true
                        musicFocus.requestFocus()
                    }
                    inMusic && e.key == Key.DirectionDown -> {
                        inMusic = false
                        barFocus.requestFocus()
                    }
                    e.key == Key.DirectionUp -> if (!repeat) {
                        if (marking == null) openMarks() else panel = null
                    }
                    e.key == Key.DirectionDown -> if (!repeat) {
                        panel = if (panel == null) Panel.Controls else null
                    }
                    panel != null -> return@onPreviewKeyEvent false
                    e.key == Key.DirectionLeft -> onPrev()
                    e.key == Key.DirectionRight -> onNext()
                    e.key == Key.DirectionCenter || e.key == Key.Enter -> if (!repeat) onSetPaused(!state.clock.paused)
                    else -> return@onPreviewKeyEvent false
                }
                true
            },
    ) {
        ShowCanvas(
            state = if (panel != null) state.copy(captionEnabled = false, music = null) else state,
            showPauseBadge = panel == null,
        )
        notice?.let {
            Text(
                it.message,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = SafeV)
                    .background(MaterialTheme.colorScheme.background.copy(alpha = .94f), RoundedCornerShape(24.dp))
                    .padding(SpaceM),
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface,
            )
        }

        if (marking != null) {
            Row(
                Modifier.align(Alignment.BottomCenter).controlBar(),
                horizontalArrangement = Arrangement.spacedBy(SpaceM),
            ) {
                MarkOption.entries.forEachIndexed { index, option ->
                    ActionButton(
                        "${option.number}  ${option.label}", option.icon, { mark(option) },
                        if (index == 0) Modifier.focusRequester(barFocus) else Modifier,
                    )
                }
            }
        } else AnimatedVisibility(
            visible = panel == Panel.Controls,
            enter = slideInVertically { it } + fadeIn(),
            exit = slideOutVertically { it } + fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            // The photo buttons set the width. A long title may not stretch the bar.
            Column(
                Modifier.controlBar(top = if (state.music != null) CoverCorner + SpaceM else 40.dp).width(IntrinsicSize.Min),
                verticalArrangement = Arrangement.spacedBy(SpaceM),
            ) {
                state.music?.let { MusicControls(it, musicFocus, onMusic) }
                Row(horizontalArrangement = Arrangement.spacedBy(SpaceM)) {
                    val paused = state.clock.paused
                    ActionButton(
                        label = if (paused) "Hervatten" else "Pauze",
                        icon = if (paused) Icons.Default.PlayArrow else Icons.Default.Pause,
                        onClick = { onSetPaused(!paused); panel = null },
                        modifier = Modifier.focusRequester(barFocus),
                        primary = true,
                    )
                    ActionButton("Instellingen", Icons.Default.Settings, onOpenSettings)
                    ActionButton("Markeren", Icons.Default.Flag, ::openMarks)
                    if (state.music == null && state.spotify != null) RoundButton(
                        "Spotify afspelen", ImageVector.vectorResource(R.drawable.spotify),
                        onClick = { startedMusic = true; onStartSpotify() }, busy = starting,
                    )
                }
            }
        }
    }
}

/** [top] follows the corners of the album cover. The rows of round buttons need the full 40 dp. */
@Composable
private fun Modifier.controlBar(top: Dp = 40.dp) = padding(bottom = 32.dp)
    .background(
        MaterialTheme.colorScheme.background.copy(alpha = .94f),
        RoundedCornerShape(topStart = top, topEnd = top, bottomStart = 40.dp, bottomEnd = 40.dp),
    )
    .padding(SpaceM)
