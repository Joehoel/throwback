package fyi.kuijper.throwback.catalog

import org.junit.Assert.assertEquals
import org.junit.Test

class GeoClusterTest {

    @Test fun `key has the event and rounded coordinates`() {
        val key = GeoCluster.keyOf("Event", 52.5, 5.0)
        assertEquals("Event|52.500,5.000", key)
    }
}
