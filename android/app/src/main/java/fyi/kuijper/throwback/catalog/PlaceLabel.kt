package fyi.kuijper.throwback.catalog

import fyi.kuijper.throwback.core.HomeCountryCode
import fyi.kuijper.throwback.core.trimToNull

/** Deliberately omits the house number, and the country when it is [HomeCountryCode]. */
internal object PlaceLabel {
    private val JUNK_STREETS = setOf("unnamed road")

    fun compose(
        thoroughfare: String?,
        locality: String?,
        subAdminArea: String?,
        adminArea: String?,
        countryName: String?,
        countryCode: String?,
    ): String? {
        val street = thoroughfare.trimToNull()?.takeUnless { it.lowercase() in JUNK_STREETS }
        val city = locality.trimToNull() ?: subAdminArea.trimToNull() ?: adminArea.trimToNull()
        val country = countryName.trimToNull()
            ?.takeUnless { countryCode.trimToNull()?.equals(HomeCountryCode, ignoreCase = true) == true }
        return listOfNotNull(street, city, country).joinToString(", ").ifBlank { null }
    }
}
