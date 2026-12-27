package fyi.kuijper.throwback.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import fyi.kuijper.throwback.Crumb
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.engine.Folder
import fyi.kuijper.throwback.ui.components.ActionButton
import fyi.kuijper.throwback.ui.components.LoadingRow
import fyi.kuijper.throwback.ui.components.MenuLayout
import fyi.kuijper.throwback.ui.components.TvSpinner
import fyi.kuijper.throwback.ui.components.WideRow
import fyi.kuijper.throwback.ui.components.Wordmark
import fyi.kuijper.throwback.ui.components.actionColors
import fyi.kuijper.throwback.ui.theme.SpaceL
import fyi.kuijper.throwback.ui.theme.SpaceM
import fyi.kuijper.throwback.ui.theme.SpaceS

@Composable
fun FolderPickerScreen(
    state: UiState.PickFolder,
    onOpen: (Crumb) -> Unit,
    onBack: () -> Unit,
    onSelect: () -> Unit,
    onSelectSuggestion: (Folder) -> Unit,
    onCancel: () -> Unit,
    onReload: () -> Unit,
) {
    val canActOnFolder = state.path.size > 1
    // Back cancels a pending selection or moves up one level.
    BackHandler(enabled = state.preparing || canActOnFolder || state.canCancel) {
        when {
            state.preparing -> onCancel()
            canActOnFolder -> onBack()
            else -> onCancel()
        }
    }

    val chooseFocus = remember { FocusRequester() }
    val listFirstFocus = remember { FocusRequester() }
    // After each (re)load, place focus sensibly: on the choose button while preparing or in a subfolder
    // (the likely action), else at the root on the first row of the list.
    LaunchedEffect(state.path, state.loading, state.folders, state.suggestions, state.preparing) {
        if (state.loading) return@LaunchedEffect
        val target = if (canActOnFolder || state.preparing) chooseFocus else listFirstFocus
        withFrameNanos { } // Let the lazy list attach the new focus target.
        target.requestFocus()
    }
    MenuLayout(heading = {
        Column {
            Wordmark()
            Spacer(Modifier.height(40.dp))
            Text(
                if (state.preparing) "Je fotomap" else "Kies de fotomap",
                style = MaterialTheme.typography.headlineMedium,
            )
            Spacer(Modifier.height(SpaceM))
            Text(
                state.path.joinToString("  ›  ") { it.name },
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.primary,
                maxLines = 4,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(SpaceL))
            Text(
                if (state.preparing) {
                    "We zoeken de eerste foto’s. De rest van de map wordt op de achtergrond geïndexeerd."
                } else {
                    "Ook de foto’s in submappen komen in de fotoshow."
                },
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }) {
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(Modifier.fillMaxWidth(.84f)) {
                when {
                    state.preparing -> {
                        Spacer(Modifier.height(SpaceL))
                        PreparingButton(Modifier.focusRequester(chooseFocus))
                    }
                    canActOnFolder || state.canCancel -> {
                        Spacer(Modifier.height(SpaceL))
                        Row(horizontalArrangement = Arrangement.spacedBy(SpaceM)) {
                            if (canActOnFolder) {
                                ActionButton(
                                    "Kies deze map",
                                    Icons.Default.Check,
                                    onSelect,
                                    modifier = Modifier.focusRequester(chooseFocus),
                                    primary = true,
                                )
                                ActionButton("Terug", Icons.AutoMirrored.Filled.ArrowBack, onBack)
                            }
                            if (state.canCancel) {
                                ActionButton("Annuleren", Icons.Default.Close, onCancel)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(SpaceS))
            }
            when {
                state.loading -> Column(Modifier.fillMaxWidth(.84f)) {
                    LoadingRow("Laden…")
                }
                state.folders.isEmpty() && state.suggestions.isEmpty() -> if (!state.preparing) Column(
                    Modifier.fillMaxWidth(.84f),
                ) {
                    Text(
                        if (canActOnFolder) "Geen submappen hier. Kies deze map of ga terug."
                        else "Je ${state.path.firstOrNull()?.name} heeft nog geen mappen. Zet je foto’s in een map en probeer het opnieuw.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    // The root itself cannot be chosen.
                    if (!canActOnFolder) {
                        Spacer(Modifier.height(SpaceM))
                        ActionButton(
                            "Opnieuw", Icons.Default.Refresh, onReload,
                            modifier = Modifier.focusRequester(listFirstFocus), primary = true,
                        )
                    }
                }
                else -> FolderAndSuggestionList(
                    state = state,
                    // Freeze navigation while preparing; focus sits on the loading button.
                    onOpen = { if (!state.preparing) onOpen(it) },
                    onSelectSuggestion = { if (!state.preparing) onSelectSuggestion(it) },
                    firstFocus = listFirstFocus,
                    upTarget = if (canActOnFolder) chooseFocus else null,
                )
            }
        }
    }
}

/** The "Kies deze map" button turned into a loading state while the first photos are fetched. */
@Composable
private fun PreparingButton(modifier: Modifier = Modifier) {
    Button(onClick = {}, modifier = modifier, colors = actionColors(true)) {
        TvSpinner(size = 20.dp, strokeWidth = 2.dp)
        Spacer(Modifier.width(SpaceM))
        Text("Map voorbereiden…", style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
private fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.primary,
        modifier = modifier.padding(start = 4.dp, bottom = 4.dp, top = 4.dp),
    )
}

@Composable
private fun FolderAndSuggestionList(
    state: UiState.PickFolder,
    onOpen: (Crumb) -> Unit,
    onSelectSuggestion: (Folder) -> Unit,
    firstFocus: FocusRequester,
    upTarget: FocusRequester?,
) {
    // Leave room around the rows for the TV focus scale.
    val rowWidth = Modifier.fillMaxWidth(.84f).focusProperties { canFocus = !state.preparing }
    // The top row sends "up" explicitly to the Choose button; otherwise the focus search geometrically
    // picks the nearest (right) button instead of the intended left one.
    val firstRowMod = rowWidth.focusRequester(firstFocus).let {
        if (upTarget != null) it.focusProperties { up = upTarget } else it
    }
    LazyColumn(
        modifier = Modifier.fillMaxWidth().focusRestorer(firstFocus).alpha(if (state.preparing) .6f else 1f),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(SpaceS),
        contentPadding = PaddingValues(vertical = SpaceS),
    ) {
        if (state.suggestions.isNotEmpty()) {
            item { SectionLabel("Voorgesteld", rowWidth) }
            items(state.suggestions) { s ->
                val mod = if (s == state.suggestions.first()) firstRowMod else rowWidth
                WideRow(
                    title = s.name,
                    icon = Icons.Default.PhotoLibrary,
                    subtitle = "${s.childCount} items",
                    onClick = { onSelectSuggestion(s) },
                    modifier = mod,
                )
            }
        }
        if (state.folders.isNotEmpty()) {
            item { SectionLabel("Mappen", rowWidth) }
            items(state.folders) { item ->
                val isFirstFocusable = state.suggestions.isEmpty() && item == state.folders.first()
                val mod = if (isFirstFocusable) firstRowMod else rowWidth
                WideRow(
                    title = item.name,
                    icon = Icons.Default.Folder,
                    subtitle = "${item.childCount} items",
                    onClick = { onOpen(Crumb(item.id, item.name)) },
                    modifier = mod,
                )
            }
        }
    }
}
