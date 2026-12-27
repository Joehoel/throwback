package fyi.kuijper.throwback.catalog

import java.util.Locale

/** Locale-independent "lat,lon" rounded to [decimals] places. */
internal fun formatCoord(lat: Double, lon: Double, decimals: Int): String =
    "%.${decimals}f,%.${decimals}f".format(Locale.US, lat, lon)

/** One lookup per event and coarse cell. The event is in the key so nearby events never share a label. */
internal object GeoCluster {
    /** Decimals for cell rounding; ~111 m, well within the spread of a single event. */
    const val PRECISION = 3

    fun keyOf(event: String, lat: Double, lon: Double): String =
        "$event|${formatCoord(lat, lon, PRECISION)}"
}
