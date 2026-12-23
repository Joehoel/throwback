package fyi.kuijper.throwback.onedrive

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The Activity and DreamService use the same verified login and observe the same expiry. */
class Session(
    val store: TokenStore,
    private val clearIndex: suspend () -> Unit,
) {
    enum class Status { Connected, Expired, Disconnected }
    private val _status = MutableStateFlow(if (store.isConnected) Status.Connected else Status.Disconnected)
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

    suspend fun startDeviceCode() = OneDriveAuth.startDeviceCode()

    suspend fun completeLogin(dc: OneDriveAuth.DeviceCode) {
        val candidate = OneDriveAuth.pollForTokens(dc)
        // No shared token or cached data becomes available before this independent lookup succeeds.
        val identity = GraphClient(OkHttpGraphHttp({ candidate.accessToken })).identity()
        acceptLogin(candidate, identity)
    }

    internal suspend fun acceptLogin(candidate: OneDriveAuth.Tokens, identity: DriveIdentity) = refreshLock.withLock {
        val refresh = checkNotNull(candidate.refreshToken?.takeIf { it.isNotBlank() })
        if (identity != store.identity) clearIndex()
        currentCoroutineContext().ensureActive()
        synchronized(this) {
            store.connect(identity, refresh)
            generation++
            tokens = candidate
            _status.value = Status.Connected
        }
    }

    @Synchronized
    fun invalidate() {
        if (_status.value != Status.Connected) return
        generation++
        tokens = null
        store.invalidate()
        _status.value = Status.Expired
    }

    @Synchronized
    fun clear() {
        generation++
        tokens = null
        store.clear()
        _status.value = Status.Disconnected
    }
}
