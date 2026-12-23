package fyi.kuijper.throwback.ui.screens

import android.view.KeyEvent
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.RotateRight
import androidx.compose.material.icons.filled.CalendarToday
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Place
import androidx.compose.ui.graphics.vector.ImageVector
import fyi.kuijper.throwback.library.Reason

/** Keep shortcut labels, D-pad order and the actual key meanings together. */
internal enum class MarkOption(val number: Int, val label: String, val icon: ImageVector, val reason: Reason) {
    Description(1, "Beschrijving", Icons.Default.Description, Reason.DESCRIPTION),
    Date(2, "Datum", Icons.Default.CalendarToday, Reason.DATE),
    Location(3, "Locatie", Icons.Default.Place, Reason.LOCATION),
    Orientation(4, "Draaiing", Icons.AutoMirrored.Filled.RotateRight, Reason.ORIENTATION),
    General(0, "Algemeen", Icons.Default.Flag, Reason.GENERAL);

    companion object {
        fun forKey(code: Int): MarkOption? = entries.firstOrNull {
            code == KeyEvent.KEYCODE_0 + it.number || code == KeyEvent.KEYCODE_NUMPAD_0 + it.number
        }
    }
}
