package fyi.kuijper.throwback.ui.screens

import android.view.KeyEvent
import fyi.kuijper.throwback.library.Reason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MarkOptionTest {
    @Test fun digitsAndNumpadMatchTheMenuWhileOtherKeysRemainAvailable() {
        val reasons = listOf(Reason.GENERAL, Reason.DESCRIPTION, Reason.DATE, Reason.LOCATION, Reason.ORIENTATION)
        for (first in listOf(KeyEvent.KEYCODE_0, KeyEvent.KEYCODE_NUMPAD_0)) {
            for ((digit, reason) in reasons.withIndex()) {
                assertEquals(reason, MarkOption.forKey(first + digit)?.reason)
            }
            assertNull(MarkOption.forKey(first + 5))
        }
        assertNull(MarkOption.forKey(KeyEvent.KEYCODE_DPAD_CENTER))
    }
}
