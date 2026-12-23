package fyi.kuijper.throwback

import fyi.kuijper.throwback.onedrive.GraphFailure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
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
        assertTrue(Errors.message(GraphFailure(404)).contains("andere map"))
        assertTrue(Errors.message(GraphFailure(429)).contains("druk"))
        assertEquals("Foto niet beschikbaar", Errors.slideHint(GraphFailure(404)))
    }

    @Test
    fun `fout zonder melding geeft een nette terugval`() {
        assertEquals("Er ging iets mis.", Errors.message(RuntimeException()))
    }
}
