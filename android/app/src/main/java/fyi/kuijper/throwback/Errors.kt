package fyi.kuijper.throwback

import fyi.kuijper.throwback.engine.Failure
import fyi.kuijper.throwback.engine.SourceFailure
import java.io.IOException
import java.io.InterruptedIOException

/** Dutch recovery instructions. Never show raw response bodies, signed URLs or exception messages. */
object Errors {
    const val EXPIRED = "Je koppeling is verlopen. Kies ‘Opnieuw’ om weer in te loggen."
    const val EMPTY_FOLDER = "In deze map zijn geen foto’s gevonden. Kies een andere map of probeer opnieuw."

    fun message(e: Throwable): String = when (e) {
        is SourceFailure -> when (e.reason) {
            Failure.SignIn -> EXPIRED
            Failure.CodeExpired -> "De inlogcode is verlopen. Vraag een nieuwe code aan."
            Failure.Declined -> "De aanmelding is geannuleerd."
            Failure.Login -> "Inloggen is niet gelukt. Probeer het opnieuw."
            Failure.Forbidden -> "Je hebt geen toegang tot deze map. Kies een andere map."
            Failure.Missing -> "Deze map is niet meer beschikbaar. Kies een andere map."
            Failure.Busy -> "De fotobron is druk. Probeer het over een paar minuten opnieuw."
            Failure.Unavailable -> "De fotobron reageert niet zoals verwacht. Probeer het opnieuw."
        }
        // Covers both a stalled read and a call that takes too long as a whole.
        is InterruptedIOException -> "De fotobron reageert te langzaam. Probeer het opnieuw."
        is IOException -> "Geen internetverbinding. Controleer je wifi en probeer opnieuw."
        else -> "Er ging iets mis."
    }

    fun slideHint(e: Exception): String = when (e) {
        is IOException -> "Geen verbinding"
        is SourceFailure if e.reason == Failure.Busy -> "Fotobron is druk"
        else -> "Foto niet beschikbaar"
    }
}
