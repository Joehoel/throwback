package fyi.kuijper.throwback.tv

import com.flyfishxu.kadb.Kadb
import com.flyfishxu.kadb.mdns.KadbMdnsJvm
import com.flyfishxu.kadb.mdns.MdnsEndpoint
import fyi.kuijper.throwback.remote.APP_ID
import fyi.kuijper.throwback.remote.CONTROL_SOCKET
import fyi.kuijper.throwback.remote.Command
import fyi.kuijper.throwback.remote.Reply
import fyi.kuijper.throwback.remote.readFrame
import fyi.kuijper.throwback.remote.writeFrame
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import okio.source
import java.nio.file.Path
import java.security.MessageDigest
import java.util.HexFormat
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

internal interface Link : AutoCloseable {
    fun identity(): String
    fun version(): String?
    fun install(apk: Path)
    fun open()
    fun exchange(command: Command): Reply
}

internal fun sha256(bytes: ByteArray): String =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))

/** Kadb's pairing and some stream reads can block past the socket timeout. Never replay a command. */
internal fun <T> bounded(seconds: Long, operation: () -> T): T {
    val task = FutureTask(operation)
    Thread.ofVirtual().start(task)
    try {
        return task.get(seconds, TimeUnit.SECONDS)
    } catch (_: TimeoutException) {
        task.cancel(true)
        fail("timeout", "The TV did not respond in time. Check its status before trying again.")
    } catch (e: ExecutionException) {
        throw e.cause ?: e
    }
}

internal fun pair(address: Address, code: String) {
    if (!Regex("[0-9]{6}").matches(code)) fail("invalid_code", "Expected a six-digit pairing code.")
    try {
        bounded(40) { runBlocking { Kadb.pair(address.host, address.port, code, "Throwback") } }
    } catch (e: TvFailure) {
        throw e
    } catch (_: Exception) {
        fail("pair_failed", "Check wireless debugging, the temporary pairing port and the six-digit code.")
    }
}

internal fun discover(): List<MdnsEndpoint> = bounded(12) {
    KadbMdnsJvm().use { mdns ->
        mdns.start()
        runBlocking { delay(3_000) }
        mdns.state.value.allDevices
    }
}

internal class KadbLink(address: Address) : Link {
    // On first use the TV may be waiting for the user to approve this computer.
    private val adb = Kadb.create(address.host, address.port, connectTimeout = 5_000, socketTimeout = 45_000)

    // All shell commands are constants. No CLI, MCP or device data is interpolated.
    private fun shell(command: String): String {
        val response = adb.shell(command)
        if (response.exitCode != 0) fail("device_error", "Android could not complete the request.")
        return response.output.trim()
    }

    override fun identity(): String {
        val id = shell("getprop ro.serialno; settings get secure android_id")
        if (id.lines().none { it.isNotBlank() && it !in listOf("null", "unknown") })
            fail("identity_unavailable", "Cannot identify this TV.")
        return sha256(id.toByteArray())
    }

    override fun version(): String? {
        val dump = shell("dumpsys package $APP_ID")
        return Regex("""(?m)^\s*versionName=(\S+)""").find(dump)?.groupValues?.get(1)
    }

    override fun install(apk: Path) {
        try {
            apk.toFile().source().use { adb.install(it, apk.toFile().length(), "-r") }
        } catch (_: IllegalStateException) {
            fail("install_failed", "Android refused the update. Check the installed version and signing key. No uninstall was attempted.")
        }
    }

    override fun open() {
        val reply = shell("am start -W -a android.intent.action.MAIN -c android.intent.category.LEANBACK_LAUNCHER -n $APP_ID/.MainActivity")
        if ("Error" in reply || "Status: timeout" in reply)
            fail("open_failed", "Android could not launch Throwback.")
    }

    override fun exchange(command: Command): Reply {
        val stream = try {
            adb.open("localabstract:$CONTROL_SOCKET")
        } catch (_: Exception) {
            fail("control_unavailable", "Open Throwback in the foreground and make sure the app supports TV control.")
        }
        return stream.use {
            it.sink.outputStream().writeFrame(command)
            it.source.inputStream().readFrame<Reply>()
        }
    }

    override fun close() = adb.close()
}
