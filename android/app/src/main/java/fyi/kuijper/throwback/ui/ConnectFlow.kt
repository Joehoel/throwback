package fyi.kuijper.throwback.ui

import androidx.compose.runtime.Composable
import fyi.kuijper.throwback.MainViewModel
import fyi.kuijper.throwback.UiState
import fyi.kuijper.throwback.ui.screens.CodeScreen
import fyi.kuijper.throwback.ui.screens.ConnectScreen
import fyi.kuijper.throwback.ui.screens.ErrorScreen
import fyi.kuijper.throwback.ui.screens.FolderPickerScreen
import fyi.kuijper.throwback.ui.screens.LoadingScreen
import fyi.kuijper.throwback.ui.screens.SettingsScreen
import fyi.kuijper.throwback.ui.screens.SlideshowScreen

/**
 * [onExitApp] exits the app (second Back while the show is running);
 * [onOpenScreensaverSettings] opens the Android screensaver setting.
 */
@Composable
fun ConnectFlow(
    state: UiState,
    vm: MainViewModel,
    onExitApp: () -> Unit,
    onOpenScreensaverSettings: () -> Unit,
    screensaverConfigurable: Boolean,
) {
    when (state) {
        is UiState.Loading -> LoadingScreen()
        is UiState.NeedsConnect -> ConnectScreen(vm.providerName, onConnect = vm::connect)
        is UiState.ShowCode -> CodeScreen(state, vm.providerName)
        is UiState.PickFolder -> FolderPickerScreen(
            state = state,
            onOpen = { vm.openFolder(it) },
            onBack = vm::back,
            onSelect = vm::selectCurrentFolder,
            onSelectSuggestion = vm::selectSuggestion,
            onCancel = vm::cancelFolderPick,
            onReload = vm::reloadFolders,
        )
        is UiState.Show -> SlideshowScreen(
            state = state,
            onNext = vm::nextPhoto,
            onPrev = vm::previousPhoto,
            onSetPaused = vm::setPaused,
            onMark = vm::mark,
            onUndo = vm::undo,
            onOpenSettings = vm::openSettings,
            onExitApp = onExitApp,
        )
        is UiState.Settings -> SettingsScreen(
            state = state,
            providerName = vm.providerName,
            onSeconds = vm::setSlideSeconds,
            onShuffle = vm::setShuffle,
            onCaption = vm::setCaptionEnabled,
            onClose = vm::closeSettings,
            onChangeFolder = vm::changeFolder,
            onOpenScreensaverSettings = onOpenScreensaverSettings,
            onDisconnect = vm::disconnect,
            screensaverConfigurable = screensaverConfigurable,
        )
        is UiState.Error -> ErrorScreen(state, onRetry = vm::retry, onChangeFolder = vm::changeFolder)
    }
}
