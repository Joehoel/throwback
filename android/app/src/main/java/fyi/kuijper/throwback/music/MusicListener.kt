package fyi.kuijper.throwback.music

import android.service.notification.NotificationListenerService
import fyi.kuijper.throwback.ThrowbackApp

/**
 * Android only shares media sessions with an enabled notification listener. The manifest
 * filters out every notification type and this service never reads one.
 */
class MusicListener : NotificationListenerService() {
    private val music get() = (application as ThrowbackApp).music

    override fun onListenerConnected() = music.setConnected(true)
    override fun onListenerDisconnected() = music.setConnected(false)

    override fun onDestroy() {
        music.setConnected(false)
        super.onDestroy()
    }
}
