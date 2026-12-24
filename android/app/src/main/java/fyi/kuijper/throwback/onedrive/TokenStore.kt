package fyi.kuijper.throwback.onedrive

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import fyi.kuijper.throwback.engine.SourceId
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import java.security.KeyStore

/** One verified personal drive owns the entire local index. The access token stays in memory. */
internal class TokenStore internal constructor(private val prefs: SharedPreferences) {
    constructor(context: Context) : this(context.getSharedPreferences("throwback_onedrive", Context.MODE_PRIVATE))

    init {
        // Old installations had neither a verified drive nor a device-bound credential. Relink once.
        if (prefs.contains("refresh_token") || !prefs.contains("drive_id")) clear()
        // Pre-split credentials were issued to the original TV client only.
        if (prefs.getString("client_id", OneDriveAuth.originalTvId) != OneDriveAuth.tv.clientId) invalidate()
    }

    val identity: DriveIdentity?
        get() = prefs.getString("drive_id", null)?.let { DriveIdentity(it, prefs.getString("owner_id", null)) }

    val folderId: String? get() = prefs.getString("folder_id", null)
    val isConnected: Boolean get() = identity != null && prefs.contains("credential")
    val sourceId: SourceId?
        get() = identity?.sourceId
    val root: LibraryRoot?
        get() {
            if (!isConnected) return null
            val source = sourceId ?: return null
            return folderId?.let { LibraryRoot(source.library, it, source.prefix + it) }
        }

    // Scoped to this verified drive. Retain the old name when Back restores the previous selection.
    fun folderPath(id: String): String? = prefs.getString("folder_path:$id", null)

    fun selectFolder(id: String?, path: String? = null) = prefs.edit {
        putString("folder_id", id)
        if (id != null && path != null) putString("folder_path:$id", path)
    }

    fun connect(drive: DriveIdentity, refresh: String) {
        val credential = DeviceCredential.seal(refresh, drive)
        prefs.edit {
            if (identity != drive) clear()
            putString("drive_id", drive.id)
            putString("owner_id", drive.ownerId)
            putString("client_id", OneDriveAuth.tv.clientId)
            putString("credential", credential)
        }
    }

    fun refreshToken(): String {
        val value = prefs.getString("credential", null) ?: throw OneDriveAuth.ReauthRequired()
        return try {
            DeviceCredential.open(value, checkNotNull(identity))
        } catch (_: Exception) {
            throw OneDriveAuth.ReauthRequired()
        }
    }

    fun invalidate() = prefs.edit { remove("credential") }
    fun clear() = prefs.edit { clear() }
}

private object DeviceCredential {
    private const val ALIAS = "throwback.onedrive"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    private fun key(): SecretKey? = KeyStore.getInstance("AndroidKeyStore").run {
        load(null)
        getKey(ALIAS, null) as? SecretKey
    }

    private fun generate(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build())
        generateKey()
    }

    // Keep the original associated data for existing TV logins, and bind fork credentials to their client.
    private fun DriveIdentity.binding(): ByteArray {
        val client = OneDriveAuth.tv.clientId
        val suffix = if (client == OneDriveAuth.originalTvId) "" else "\u0000$client"
        return "$id\u0000${ownerId.orEmpty()}$suffix".toByteArray()
    }

    fun seal(value: String, drive: DriveIdentity): String = Cipher.getInstance(TRANSFORMATION).run {
        init(Cipher.ENCRYPT_MODE, key() ?: generate())
        updateAAD(drive.binding())
        listOf(iv, doFinal(value.toByteArray())).joinToString(".") { Base64.encodeToString(it, Base64.NO_WRAP) }
    }

    fun open(value: String, drive: DriveIdentity): String = Cipher.getInstance(TRANSFORMATION).run {
        val (iv, ciphertext) = value.split('.').map { Base64.decode(it, Base64.NO_WRAP) }
        init(Cipher.DECRYPT_MODE, checkNotNull(key()), GCMParameterSpec(128, iv))
        updateAAD(drive.binding())
        doFinal(ciphertext).decodeToString()
    }
}
