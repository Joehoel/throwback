package fyi.kuijper.throwback.onedrive

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/** App-private preferences for the refresh token and chosen root folder. */
class TokenStore internal constructor(private val prefs: SharedPreferences) {
    constructor(context: Context) : this(context.getSharedPreferences("throwback_onedrive", Context.MODE_PRIVATE))

    var refreshToken: String?
        get() = prefs.getString("refresh_token", null)
        set(value) { prefs.edit { putString("refresh_token", value) } }

    var folderId: String?
        get() = prefs.getString("folder_id", null)
        set(value) { prefs.edit { putString("folder_id", value) } }

    /** The drive owner's Graph id, cached after the first lookup so later boots identify without a call. */
    var ownerId: String?
        get() = prefs.getString("owner_id", null)
        set(value) { prefs.edit { putString("owner_id", value) } }

    // Persist the token and its owner in a single edit. Only the same verified owner can resume a show.
    fun signIn(token: String, owner: String?) {
        val sameOwner = owner != null && owner == ownerId
        prefs.edit {
            putString("refresh_token", token)
            putString("owner_id", owner)
            if (!sameOwner) remove("folder_id")
            remove("folder_name")
        }
    }

    val isConnected: Boolean get() = refreshToken != null
    val hasFolder: Boolean get() = folderId != null

    fun clear() = prefs.edit { clear() }
}
