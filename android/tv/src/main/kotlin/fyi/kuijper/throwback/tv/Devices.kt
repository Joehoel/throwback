package fyi.kuijper.throwback.tv

import com.flyfishxu.kadb.cert.KadbCert
import com.flyfishxu.kadb.cert.KadbCertPolicy
import com.flyfishxu.kadb.cert.OkioFilePrivateKeyStore
import okio.Path.Companion.toOkioPath
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import java.util.Properties

class TvFailure(val code: String, message: String) : Exception(message)

internal fun fail(code: String, message: String): Nothing = throw TvFailure(code, message)

/** Keep specific TV failures and hide raw transport details from callers. */
internal inline fun <T> withTvError(code: String, message: String, operation: () -> T): T = try {
    operation()
} catch (e: TvFailure) {
    throw e
} catch (_: Exception) {
    fail(code, message)
}

data class Address(val host: String, val port: Int) {
    init {
        if (!host.matches(Regex("[a-zA-Z0-9._:%-]+")) || port !in 1..65535)
            fail("invalid_address", "Use a TV address like 192.168.1.50:5555.")
    }

    override fun toString() = if (':' in host) "[$host]:$port" else "$host:$port"

    companion object {
        fun parse(input: String, defaultPort: Int? = null): Address {
            val parsed = Regex("""(?:\[([a-fA-F0-9:.]+(?:%[\w.-]+)?)]|([\w.-]+))(?::(\d{1,5}))?""").matchEntire(input)
                ?: fail("invalid_address", "Use host:port or [IPv6]:port.")
            val (ipv6, host, port) = parsed.destructured
            return Address(ipv6.ifEmpty { host }, port.toIntOrNull() ?: defaultPort
                ?: fail("missing_port", "Use the pairing port shown on the TV."))
        }
    }
}

internal data class SavedTv(val name: String, val address: Address, val identity: String)

/** Only the local CLI can write this list. MCP calls resolve an exact alias, never a network address. */
internal class Devices(private val dir: Path) {
    private val file = dir.resolve("devices.properties")

    fun prepareKey() {
        Files.createDirectories(dir)
        val posix = "posix" in dir.fileSystem.supportedFileAttributeViews()
        if (posix) Files.setPosixFilePermissions(dir, PosixFilePermissions.fromString("rwx------"))
        val key = dir.resolve("adbkey")
        KadbCert.configure(OkioFilePrivateKeyStore(key.toOkioPath()), KadbCertPolicy(autoHealInvalidPrivateKey = false))
        KadbCert.ensureReady()
        if (posix) Files.setPosixFilePermissions(key, PosixFilePermissions.fromString("rw-------"))
    }

    fun list(): List<SavedTv> {
        if (!Files.exists(file)) return emptyList()
        val props = Properties().apply { Files.newInputStream(file).use { load(it) } }
        return props.stringPropertyNames().sorted().map { key ->
            val value = props.getProperty(key)
            SavedTv(key, Address.parse(value.substringBefore(' ')), value.substringAfter(' '))
        }
    }

    private fun List<SavedTv>.named(name: String) =
        firstOrNull { it.name == name }
            ?: fail("unknown_device", "Unknown TV. Choose a saved name from devices.")

    fun select(name: String?): SavedTv {
        val known = list()
        if (name != null) return known.named(name)
        return known.singleOrNull() ?: if (known.isEmpty()) fail("no_device", "Connect a TV first with throwback connect.")
            else fail("ambiguous_device", "Choose one TV by name.")
    }

    fun save(tv: SavedTv) {
        val existing = list()
        if (existing.any { it.name == tv.name && it.identity != tv.identity })
            fail("device_changed", "This name belongs to another TV. Forget it first or choose another name.")
        write(existing.filterNot { it.name == tv.name } + tv)
    }

    fun forget(name: String) {
        val known = list()
        write(known - known.named(name))
    }

    private fun write(devices: List<SavedTv>) {
        val props = Properties()
        devices.forEach { props.setProperty(it.name, "${it.address} ${it.identity}") }
        val tmp = Files.createTempFile(dir, "devices-", ".tmp")
        try {
            Files.newOutputStream(tmp).use { props.store(it, "Throwback") }
            Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(tmp)
        }
    }
}
