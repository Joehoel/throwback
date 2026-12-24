package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.SourceId
import org.json.JSONObject
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

// File layout: salt, GCM nonce, ciphertext with authentication tag.
private const val SALT = 16
private const val NONCE = 12
private const val HEADER = SALT + NONCE
private const val MAX_FILE_SIZE = 64 * 1024

/** Reconfiguration generates a new salt and key, even when the folder and passphrase stay the same. */
internal class DesktopVault(private val file: Path, private val expectedClient: String? = OneDriveAuth.desktopId) {
    fun configure(id: SourceId, root: String, images: Boolean, auth: OneDriveAuth, token: String, password: CharArray) {
        val salt = SecureRandom().generateSeed(SALT)
        val key = derive(password, salt)
        val settings = JSONObject().put("drive", id.library).put("account", id.account).put("root", root)
            .put("images", images).put("write", auth.writable).put("client", auth.clientId).put("refresh", token)
        locked { save(salt, key, settings) }
    }

    fun disconnect() = locked { Files.deleteIfExists(file) }

    fun unlock(password: CharArray): Grant = try {
        val bytes = contents()
        val key = derive(password, bytes.copyOf(SALT))
        Grant(key, decrypt(bytes, key))
    } finally {
        password.fill('\u0000')
    }

    inner class Grant(private val key: SecretKey, settings: JSONObject) {
        val auth: OneDriveAuth
        init {
            val clientId = settings.optString("client")
            if (clientId.isBlank() || expectedClient != null && clientId != expectedClient) throw OneDriveAuth.ReauthRequired()
            auth = OneDriveAuth.desktop(clientId, settings.getBoolean("write"))
        }

        val id = SourceId("onedrive", settings.getString("account"), settings.getString("drive"))
        val root = settings.getString("root")
        val images = settings.getBoolean("images")

        /** Re-reading authenticates the current configuration and fails closed on disconnect or replacement. */
        fun checkActive() = check(refreshToken().isNotBlank())
        fun refreshToken(): String = decrypt(contents(), key).getString("refresh")

        fun rotate(previous: String, next: String) = locked {
            val bytes = contents()
            val grant = decrypt(bytes, key)
            if (grant.getString("refresh") == previous) save(bytes.copyOf(SALT), key, grant.put("refresh", next))
        }
    }

    private fun contents() = Files.newInputStream(file).use { it.readNBytes(MAX_FILE_SIZE + 1) }
        .also { check(it.size in (HEADER + 16)..MAX_FILE_SIZE) }

    private fun decrypt(bytes: ByteArray, key: SecretKey): JSONObject {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, SALT, NONCE))
        cipher.updateAAD(bytes, 0, SALT)
        return JSONObject(cipher.doFinal(bytes, HEADER, bytes.size - HEADER).decodeToString())
    }

    private fun derive(password: CharArray, salt: ByteArray): SecretKey {
        val spec = try {
            PBEKeySpec(password, salt, 600_000, 256)
        } finally {
            password.fill('\u0000')
        }
        return try {
            val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec)
            SecretKeySpec(key.encoded, "AES")
        } finally {
            spec.clearPassword()
        }
    }

    private fun save(salt: ByteArray, key: SecretKey, settings: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        cipher.updateAAD(salt)
        val encrypted = salt + cipher.iv + cipher.doFinal(settings.toString().encodeToByteArray())
        check(cipher.iv.size == NONCE && encrypted.size <= MAX_FILE_SIZE)
        val tmp = Files.createTempFile(file.parent, "drive-", ".tmp")
        try {
            Files.write(tmp, encrypted)
            Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(tmp)
        }
    }

    /** A concurrent OAuth refresh must never restore a disconnected or replaced account. */
    private fun locked(block: () -> Unit) {
        Files.createDirectories(file.parent)
        FileChannel.open(file.resolveSibling("onedrive.lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE)
            .use { channel -> channel.lock().use { block() } }
    }
}
