package fyi.kuijper.throwback

import android.net.LocalServerSocket
import android.net.LocalSocket
import android.os.Process
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import fyi.kuijper.throwback.engine.Playback
import fyi.kuijper.throwback.remote.Action
import fyi.kuijper.throwback.remote.CONTROL_SOCKET
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.Reply
import fyi.kuijper.throwback.remote.Screen
import fyi.kuijper.throwback.remote.SettingsChange
import fyi.kuijper.throwback.remote.readFrame
import fyi.kuijper.throwback.remote.writeFrame
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

/** Playback cannot navigate out of a setup screen or accidentally act on the screensaver. */
internal fun Command.applyTo(player: Playback, screen: Screen, update: (SettingsChange) -> Unit): Boolean {
    if (action == Action.STATUS) return true
    settings?.let {
        update(it)
        return true
    }
    if (screen != Screen.SHOW || !player.hasPhotos) return false
    when (action) {
        Action.PAUSE -> player.setPaused(true)
        Action.RESUME -> player.setPaused(false)
        Action.NEXT -> player.next()
        Action.PREVIOUS -> player.previous()
        else -> return false
    }
    return true
}

/** An abstract Unix socket, reachable over ADB without a TCP port or exported Android component. */
internal class TvControl(private val handle: suspend (Command) -> Reply) {
    private var socket: LocalServerSocket? = null
    private var listener: Job? = null

    fun start(scope: CoroutineScope) {
        // A busy socket must never prevent the family from watching the slideshow.
        val server = try { LocalServerSocket(CONTROL_SOCKET) } catch (_: IOException) { return }
        socket = server
        listener = scope.launch(Dispatchers.IO) {
            while (isActive) {
                val client = try { server.accept() } catch (_: IOException) { break }
                try {
                    client.use { serve(it) }
                } catch (_: IOException) {
                    // A client may time out or go away before the reply.
                }
            }
        }
    }

    private suspend fun serve(client: LocalSocket) {
        // adbd opens localabstract streams as shell. Ordinary apps cannot impersonate this UID.
        if (client.peerCredentials.uid != Process.SHELL_UID) return
        client.soTimeout = 2_000
        val command = try {
            client.inputStream.readFrame<Command>()
        } catch (_: IllegalArgumentException) {
            client.outputStream.writeFrame(Reply(error = "invalid_command"))
            return
        }
        val reply = withContext(Dispatchers.Main.immediate) { handle(command) }
        client.outputStream.writeFrame(reply)
    }

    fun stop() {
        listener?.cancel()
        listener = null
        socket?.let {
            // Wake accept() on the IO thread even if there is no client.
            try {
                Os.shutdown(it.fileDescriptor, OsConstants.SHUT_RDWR)
            } catch (_: ErrnoException) {
                // Some Android versions report an unconnected listening socket.
            }
            try {
                it.close()
            } catch (_: IOException) {
                // Nothing left to serve after the listener has stopped.
            }
        }
        socket = null
    }
}
