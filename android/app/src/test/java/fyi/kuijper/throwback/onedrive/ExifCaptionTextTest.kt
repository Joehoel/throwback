package fyi.kuijper.throwback.onedrive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExifCaptionTextTest {

    @Test fun `clean normalizes whitespace and empties`() {
        assertEquals("a b", cleanCaption("  a \u0000 \tb\n"))
        assertNull(cleanCaption("   "))
        assertNull(cleanCaption(null))
    }

    // Secondary net for a caption that arrives already mojibake'd (UTF-8 bytes read as Latin-1):
    // a trema (Joël, Israël, Loïs) shows as JoÃ«l. Repair it back to the real characters.
    @Test fun `clean repairs UTF-8 read as Latin-1 (trema mojibake)`() {
        fun mojibake(s: String) = String(s.toByteArray(Charsets.UTF_8), Charsets.ISO_8859_1)
        assertEquals("Joël", cleanCaption(mojibake("Joël")))
        assertEquals("Israël", cleanCaption(mojibake("Israël")))
        assertEquals("Loïs", cleanCaption(mojibake("Loïs")))
    }

    @Test fun `clean leaves correct text untouched`() {
        assertEquals("Joël", cleanCaption("Joël"))       // already-correct trema must survive
        assertEquals("Wokken op vaderdag", cleanCaption("Wokken op vaderdag"))
        assertEquals("Anne & Tom", cleanCaption("Anne & Tom"))
    }
}
