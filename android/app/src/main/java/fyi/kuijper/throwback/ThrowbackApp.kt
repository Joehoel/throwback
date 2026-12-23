package fyi.kuijper.throwback

import android.app.Application

/** Shared by the Activity and the screensaver. */
class ThrowbackApp : Application() {
    val container: AppContainer by lazy { AppContainer(this) }
}
