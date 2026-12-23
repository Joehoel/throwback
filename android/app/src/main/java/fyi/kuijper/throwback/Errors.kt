package fyi.kuijper.throwback

import fyi.kuijper.throwback.onedrive.GraphFailure
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import java.io.IOException
import java.net.SocketTimeoutException

/** Dutch recovery instructions. Never show raw response bodies, signed URLs or exception messages. */
object Errors {
    const val EXPIRED = "Je OneDrive-koppeling is verlopen. Kies ‘Opnieuw’ om weer in te loggen."
    const val EMPTY_FOLDER = "In deze map zijn geen foto’s gevonden. Kies een andere map of probeer opnieuw."

    fun message(e: Throwable): String = when (e) {
        is OneDriveAuth.ReauthRequired -> EXPIRED
        is OneDriveAuth.LoginFailed -> when (e.reason) {
            "expired_token", "code_expired" -> "De inlogcode is verlopen. Vraag een nieuwe code aan."
            "authorization_declined", "access_denied" -> "De aanmelding bij OneDrive is geannuleerd."
            else -> "Inloggen bij OneDrive is niet gelukt. Probeer het opnieuw."
        }
        is GraphFailure -> when (e.code) {
            403 -> "Je hebt geen toegang tot deze map. Kies een andere map."
            404 -> "Deze map is niet meer beschikbaar. Kies een andere map."
            429, 503 -> "OneDrive is druk. Probeer het over een paar minuten opnieuw."
            else -> "OneDrive reageert niet zoals verwacht. Probeer het opnieuw."
        }
        is SocketTimeoutException -> "OneDrive reageert te langzaam. Probeer het opnieuw."
        is IOException -> "Geen internetverbinding. Controleer je wifi en probeer opnieuw."
        else -> "Er ging iets mis."
    }

    fun slideHint(e: Exception): String = when (e) {
        is IOException -> "Geen verbinding"
        is GraphFailure if e.code == 429 || e.code == 503 -> "OneDrive is druk"
        else -> "Foto niet beschikbaar"
    }
}
