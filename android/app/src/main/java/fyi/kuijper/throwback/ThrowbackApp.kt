package fyi.kuijper.throwback

import android.app.Application
import io.sentry.KeyValueCollectionBehavior
import io.sentry.android.core.SentryAndroid

/** Owns the process-wide [AppContainer], shared by the Activity and the screensaver. */
class ThrowbackApp : Application() {
    val container: AppContainer by lazy { AppContainer(this) }

    override fun onCreate() {
        super.onCreate()
        initSentry()
    }

    /**
     * Observability for the index/auth/show operations. The DSN is public (safe to commit); an empty
     * DSN would make the whole SDK a silent no-op. See docs/adr/0007.
     *
     * Privacy (the app shows private family photos): no Session Replay, no PII, and breadcrumb URLs
     * for OneDrive content / SharePoint hosts are stripped of their query string so short-lived SAS
     * tokens never leave the device.
     */
    private fun initSentry() {
        SentryAndroid.init(this) { options ->
            options.dsn = SENTRY_DSN
            options.environment = if (BuildConfig.DEBUG) "debug" else "release"
            options.release =
                "${BuildConfig.APPLICATION_ID}@${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"

            // Low-traffic family app → sample all traces; the transactions (index.crawl/delta, login)
            // are infrequent. Continuous UI profiling is intentionally off: on SDK 8.43 it streams
            // profile chunks that flood the project (HTTP 429) and log "No enum constant …ProfileUi".
            // Re-enable once that SDK issue is resolved.
            options.tracesSampleRate = 1.0
            options.logs.isEnabled = true

            options.isDebug = BuildConfig.DEBUG
            options.dataCollection.apply {
                userInfo = false
                databaseQueryData = false
                filePaths = false
                urlQueryParams = KeyValueCollectionBehavior.off()
                cookies = KeyValueCollectionBehavior.off()
                httpHeaders.request = KeyValueCollectionBehavior.off()
                httpHeaders.response = KeyValueCollectionBehavior.off()
                httpBodies = emptySet()
            }

            // A native crash during teardown (the SurfaceView abort we hit) can't always be reported in the
            // same process, so also pick up tombstones written on a previous run at next startup. Pairs with
            // the io.sentry.tombstone.* manifest flags.
            options.isReportHistoricalTombstones = true
        }
    }

    private companion object {
        // Public DSN (safe to commit) for the "throwback" project, org de-nieuwe-psalmberijming.
        const val SENTRY_DSN =
            "https://da9522b74c61cf253f8cf577a6c74243@o4504564317749248.ingest.us.sentry.io/4511485047013376"
    }
}
