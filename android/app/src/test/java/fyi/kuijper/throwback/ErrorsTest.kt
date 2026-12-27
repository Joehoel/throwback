package fyi.kuijper.throwback

import fyi.kuijper.throwback.onedrive.GraphFailure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class ErrorsTest {

    @Test
    fun `netwerkfout geeft een wifi-melding`() {
        val msg = Errors.message(UnknownHostException("graph.microsoft.com"))
        assertTrue(msg, msg.contains("internet", ignoreCase = true) || msg.contains("wifi", ignoreCase = true))
    }

    @Test
    fun `onbekende fouten lekken geen tijdelijke urls op de tv`() {
        assertEquals("Er ging iets mis.", Errors.message(IllegalStateException("https://cdn/photo?secret=abc")))
        assertEquals(
            "Geen internetverbinding. Controleer je wifi en probeer opnieuw.", Errors.message(IOException("sentinel.jpg")),
        )
        assertEquals("Deze map is niet meer beschikbaar. Kies een andere map.", Errors.message(GraphFailure(404)))
        assertTrue(Errors.message(GraphFailure(429)).contains("druk"))
        assertEquals("Foto niet beschikbaar", Errors.slideHint(GraphFailure(404)))
    }

    @Test
    fun `een trage fotobron is geen wifi-probleem`() {
        // OkHttp throws the general type when the whole call takes too long.
        for (timeout in listOf(SocketTimeoutException(), InterruptedIOException("timeout"))) {
            assertEquals("De fotobron reageert te langzaam. Probeer het opnieuw.", Errors.message(timeout))
        }
    }
}
