package fyi.kuijper.throwback.onedrive

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Owns the OneDrive connection: token cache, automatic refresh, device-code login and disconnect.
 * The refresh token is persisted in [TokenStore]; the access token lives only in memory. The
 * [Mutex] prevents the slideshow and sync engines from refreshing simultaneously (they now share
 * one session). The folder choice stays owned by [TokenStore] itself.
 */
class Session(private val store: TokenStore) {

    @Volatile
    private var tokens: OneDriveAuth.Tokens? = null
    private val refreshLock = Mutex()

    /** A valid access token, refreshed (thread-safe) if needed. Throws [OneDriveAuth.ReauthRequired]. */
    suspend fun accessToken(): String {
        tokens?.let { if (it.expiresAtMillis > System.currentTimeMillis()) return it.accessToken }
        return refreshLock.withLock {
            // Double-check: another coroutine may have refreshed while we waited for the lock.
            tokens?.let { if (it.expiresAtMillis > System.currentTimeMillis()) return it.accessToken }
            val rt = store.refreshToken ?: error("Niet gekoppeld")
            val fresh = OneDriveAuth.refresh(rt)
            tokens = fresh
            fresh.refreshToken?.let { store.refreshToken = it }
            fresh.accessToken
        }
    }

    suspend fun startDeviceCode(): OneDriveAuth.DeviceCode = OneDriveAuth.startDeviceCode()

    /** A fresh login may belong to a different drive. Verify before resuming the previous folder. */
    suspend fun completeLogin(dc: OneDriveAuth.DeviceCode, readOwner: suspend () -> String?) {
        val t = OneDriveAuth.pollForTokens(dc)
        val refresh = t.refreshToken ?: throw OneDriveAuth.LoginFailed("missing_refresh_token")
        tokens = t
        val owner = if (store.hasFolder && store.ownerId != null) readOwner() else null
        store.signIn(refresh, owner)
    }

    /** Connection expired (reauth needed): forget the tokens so 'Opnieuw' leads back to login. */
    fun invalidate() {
        tokens = null
        store.refreshToken = null
    }

    /** Full disconnect: clears tokens + the stored folder. */
    fun clear() {
        tokens = null
        store.clear()
    }
}
