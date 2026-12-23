package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.engine.Failure
import fyi.kuijper.throwback.engine.SourceFailure
import kotlinx.coroutines.delay
import okhttp3.FormBody
import okhttp3.Request
import org.json.JSONObject

/**
 * OAuth 2.0 device authorization grant against the personal Microsoft account. No MSAL SDK needed —
 * two HTTP calls (devicecode + token) plus refresh.
 */
internal object OneDriveAuth {
    const val CLIENT_ID = "0bb9b8c8-a9e6-475d-b44f-74521e46aaf1"
    private const val AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0"
    private const val SCOPE = "Files.Read offline_access"

    data class DeviceCode(
        val deviceCode: String,
        val userCode: String,
        val verificationUri: String,
        val intervalSeconds: Int,
        val message: String,
    )

    data class Tokens(
        val accessToken: String,
        val refreshToken: String?,
        val expiresAtMillis: Long,
    )

    /** The refresh token is invalid/expired: the user must log in again. */
    class ReauthRequired(@Suppress("UNUSED_PARAMETER") message: String) : SourceFailure(Failure.SignIn)

    class LoginFailed(reason: String) : SourceFailure(when (reason) {
        "expired_token", "code_expired" -> Failure.CodeExpired
        "authorization_declined", "access_denied" -> Failure.Declined
        else -> Failure.Login
    })

    suspend fun startDeviceCode(): DeviceCode {
        val json = post("devicecode", "scope" to SCOPE)
        return DeviceCode(
            deviceCode = json.getString("device_code"),
            userCode = json.getString("user_code"),
            verificationUri = json.getString("verification_uri"),
            intervalSeconds = json.optInt("interval", 5).coerceAtLeast(1),
            message = json.optString("message"),
        )
    }

    suspend fun pollForTokens(dc: DeviceCode): Tokens {
        var intervalMs = dc.intervalSeconds * 1000L
        while (true) {
            delay(intervalMs)
            val json = post(
                "token",
                "grant_type" to "urn:ietf:params:oauth:grant-type:device_code",
                "device_code" to dc.deviceCode,
            )
            when (json.optString("error")) {
                "authorization_pending" -> continue
                "slow_down" -> intervalMs += 5000L
                else -> return json.toTokens()
            }
        }
    }

    suspend fun refresh(refreshToken: String): Tokens =
        post("token", "grant_type" to "refresh_token", "scope" to SCOPE, "refresh_token" to refreshToken).toTokens()

    private suspend fun post(endpoint: String, vararg fields: Pair<String, String>): JSONObject {
        val body = FormBody.Builder().add("client_id", CLIENT_ID)
        for ((key, value) in fields) body.add(key, value)
        val request = Request.Builder().url("$AUTHORITY/$endpoint").post(body.build()).build()
        return oneDriveHttp.newCall(request).read { response ->
            if (response.code >= 500) throw GraphFailure(response.code)
            val json = response.readJson()
            when (val reason = json.optStringOrNull("error")) {
                null -> if (!response.isSuccessful) throw GraphFailure(response.code)
                "authorization_pending", "slow_down" -> Unit
                "invalid_grant" -> throw ReauthRequired("OneDrive invalid_grant")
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
