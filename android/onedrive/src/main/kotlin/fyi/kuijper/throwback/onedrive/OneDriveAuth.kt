package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.Failure
import fyi.kuijper.throwback.engine.SourceFailure
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.FormBody
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException

/**
 * OAuth 2.0 device authorization grant against the personal Microsoft account. No MSAL SDK needed —
 * two HTTP calls (devicecode + token) plus refresh.
 */
class OneDriveAuth private constructor(val clientId: String, val writable: Boolean) {
    internal val scope = if (writable) "Files.ReadWrite offline_access" else "Files.Read offline_access"

    companion object {
        private const val AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0"
        val tv = OneDriveAuth(TV_CLIENT_ID, writable = false)
        val originalTvId = LEGACY_TV_ID
        val desktopId = MCP_CLIENT_ID.ifEmpty { null }

        fun desktop(id: String, write: Boolean): OneDriveAuth {
            val client = id.lowercase()
            require(client.matches(Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")))
            require(client != tv.clientId && client != LEGACY_TV_ID)
            return OneDriveAuth(client, write)
        }
    }

    data class DeviceCode(
        val deviceCode: String,
        val userCode: String,
        val verificationUri: String,
        val intervalSeconds: Int,
        val expiresInSeconds: Int,
    )

    data class Tokens(
        val accessToken: String,
        val refreshToken: String?,
        val expiresAtMillis: Long,
    )

    /** The refresh token is invalid/expired: the user must log in again. */
    class ReauthRequired : SourceFailure(Failure.SignIn)

    class LoginFailed(reason: String) : SourceFailure(when (reason) {
        "expired_token", "code_expired" -> Failure.CodeExpired
        "authorization_declined", "access_denied" -> Failure.Declined
        else -> Failure.Login
    })

    suspend fun startDeviceCode(): DeviceCode {
        val json = post("devicecode", "scope" to scope)
        return DeviceCode(
            deviceCode = json.getString("device_code"),
            userCode = json.getString("user_code"),
            verificationUri = json.getString("verification_uri"),
            intervalSeconds = json.optInt("interval", 5).coerceAtLeast(1),
            expiresInSeconds = json.optInt("expires_in", 900),
        )
    }

    suspend fun pollForTokens(dc: DeviceCode): Tokens = poll(dc) {
        post("token", "grant_type" to "urn:ietf:params:oauth:grant-type:device_code", "device_code" to dc.deviceCode)
    }

    /** The user may still be typing the code during a brief outage. Only its expiry ends the wait (RFC 8628). */
    internal suspend fun poll(dc: DeviceCode, request: suspend () -> JSONObject): Tokens =
        withTimeoutOrNull(dc.expiresInSeconds * 1000L) {
            var intervalMs = dc.intervalSeconds * 1000L
            var tokens: Tokens? = null
            while (tokens == null) {
                delay(intervalMs)
                val json = try {
                    request()
                } catch (_: IOException) {
                    null
                } catch (e: GraphFailure) {
                    if (e.code < 500) throw e
                    null
                }
                when {
                    json == null || json.optString("error") == "slow_down" -> intervalMs += 5000L
                    json.optString("error") != "authorization_pending" -> tokens = json.toTokens()
                }
            }
            tokens
        } ?: throw LoginFailed("expired_token")

    suspend fun refresh(refreshToken: String): Tokens =
        post("token", "grant_type" to "refresh_token", "scope" to scope, "refresh_token" to refreshToken).toTokens()

    private suspend fun post(endpoint: String, vararg fields: Pair<String, String>): JSONObject {
        val body = FormBody.Builder().add("client_id", clientId)
        for ((key, value) in fields) body.add(key, value)
        val request = Request.Builder().url("$AUTHORITY/$endpoint").post(body.build()).build()
        return oneDriveHttp.newCall(request).read { response ->
            if (response.code >= 500) throw GraphFailure(response.code)
            val json = response.readJson()
            when (val reason = json.optStringOrNull("error")) {
                null -> if (!response.isSuccessful) throw GraphFailure(response.code)
                "authorization_pending", "slow_down" -> Unit
                "invalid_grant" -> throw ReauthRequired()
                else -> throw LoginFailed(reason)
            }
            json
        }
    }

    private fun JSONObject.toTokens(): Tokens {
        val expiresIn = optLong("expires_in", 3600)
        return Tokens(
            accessToken = getString("access_token"),
            refreshToken = optStringOrNull("refresh_token"),
            // 60s margin so we don't use a token right as it expires.
            expiresAtMillis = System.currentTimeMillis() + (expiresIn - 60) * 1000,
        )
    }
}
