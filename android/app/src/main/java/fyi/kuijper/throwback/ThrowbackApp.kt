package fyi.kuijper.throwback

import android.app.Application
import fyi.kuijper.throwback.music.Music

/** Shared by the Activity and the screensaver. */
class ThrowbackApp : Application() {
    // Android can start the process just for the music listener. Do not open the photo library for that.
    val music by lazy { Music(this) }
    val container: AppContainer by lazy { AppContainer(this, music) }
}
