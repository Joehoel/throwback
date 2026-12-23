package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.Account
import fyi.kuijper.throwback.engine.ConnectionUi
import fyi.kuijper.throwback.engine.SignInCode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The Activity and DreamService use the same verified login and observe the same expiry. */
internal class Session(
    val store: TokenStore,
    private val onConnected: () -> Unit = {},
    private val clearIndex: suspend () -> Unit,
) {
    private val _status = MutableStateFlow(if (store.isConnected) Account.Connected else Account.Disconnected)
    val status = _status.asStateFlow()

    private val refreshLock = Mutex()
    private var tokens: OneDriveAuth.Tokens? = null
    private var generation = 0L

    suspend fun accessToken(): String = refreshLock.withLock {
        val startedAt = synchronized(this) {
            tokens?.let { if (it.expiresAtMillis > System.currentTimeMillis()) return it.accessToken }
            generation
        }
        val renewed = OneDriveAuth.refresh(store.refreshToken())
        currentCoroutineContext().ensureActive()
        synchronized(this) {
            if (generation != startedAt || !store.isConnected) throw OneDriveAuth.ReauthRequired("Session changed")
            renewed.refreshToken?.let { store.connect(checkNotNull(store.identity), it) }
            tokens = renewed
            renewed.accessToken
        }
    }

    suspend fun signIn(ui: ConnectionUi, expected: DriveIdentity? = null) {
        val startedAt = synchronized(this) { generation }
        val dc = OneDriveAuth.startDeviceCode()
        ui.showCode(SignInCode(dc.userCode, dc.verificationUri))
        val candidate = OneDriveAuth.pollForTokens(dc)
        // No shared token or cached data becomes available before this independent lookup succeeds.
        val identity = GraphClient(OkHttpGraphHttp({ candidate.accessToken })).identity()
        if (expected != null && identity != expected) {
            throw OneDriveAuth.LoginFailed("different_account")
        }
        acceptLogin(candidate, identity, startedAt)
    }

    internal suspend fun acceptLogin(
        candidate: OneDriveAuth.Tokens,
        identity: DriveIdentity,
        startedAt: Long = synchronized(this) { generation },
    ) = refreshLock.withLock {
        synchronized(this) { requireCurrent(startedAt) }
        val refresh = checkNotNull(candidate.refreshToken?.takeIf { it.isNotBlank() })
        if (identity != store.identity) clearIndex()
        currentCoroutineContext().ensureActive()
        synchronized(this) {
            requireCurrent(startedAt)
            store.connect(identity, refresh)
            generation++
            tokens = candidate
            onConnected()
            _status.value = Account.Connected
        }
    }

    private fun requireCurrent(startedAt: Long) {
        if (generation != startedAt) throw CancellationException("Session changed")
    }

    @Synchronized
    fun invalidate() {
        if (_status.value != Account.Connected) return
        generation++
        tokens = null
        store.invalidate()
        _status.value = Account.Expired
    }

    @Synchronized
    fun clear() {
        generation++
        tokens = null
        store.clear()
        _status.value = Account.Disconnected
    }
}
