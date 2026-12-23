package fyi.kuijper.throwback.db

import androidx.room.ColumnInfo
import androidx.room.Entity

/**
 * One indexed photo — both the domain model (Graph parser -> slideshow) and the Room row. Deliberately
 * a single model instead of a separate entity + mapper, since the photo flows unchanged from crawl to
 * index to show. [place] is the reverse-geocoded label filled in during indexing (see the catalog).
 *
 * [rootId] is the folder the photo is indexed under (the index is per chosen folder). The crawl leaves
 * it empty. The same photo may be indexed under a parent and a more specific root.
 */
@Entity(tableName = "photo", primaryKeys = ["rootId", "id"])
data class PhotoRow(
    val id: String,
    val name: String,
    val event: String,
    val year: Int?,
    val description: String?,
    val taken: String?,
    val path: String,
    val lat: Double? = null,
    val lon: Double? = null,
    val place: String? = null,
    val rootId: String = "",
    val version: String? = null,
    val embeddedCaption: String? = null,
    val folderYear: Int? = null,
    @ColumnInfo(defaultValue = "0") val metadataRead: Boolean = false,
    val dateSource: String? = null,
    val descriptionSource: String? = null,
)

/** A null date is meaningful only after reading a complete, supported header. */
data class EmbeddedMetadata(
    val original: String?, val caption: String?, val complete: Boolean,
    val dateSource: String? = null, val captionSource: String? = null,
)

fun PhotoRow.withMetadata(metadata: EmbeddedMetadata): PhotoRow {
    val date = metadata.original ?: taken
    val known = metadataRead || date != null || metadata.complete
    return copy(
        taken = date,
        year = date?.take(4)?.toIntOrNull() ?: folderYear.takeIf { known },
        description = description ?: metadata.caption,
        embeddedCaption = metadata.caption ?: embeddedCaption,
        metadataRead = known,
        dateSource = metadata.dateSource ?: dateSource,
        descriptionSource = if (description != null) descriptionSource else metadata.captionSource,
    )
}

internal fun PhotoRow.merge(old: PhotoRow?): PhotoRow {
    if (old == null) return this
    val same = version != null && version == old.version
    val keepDate = same && (old.metadataRead || old.taken != null) && !metadataRead
    val moved = (lat != null && lat != old.lat) || (lon != null && lon != old.lon)
    return copy(
        lat = lat ?: old.lat, lon = lon ?: old.lon, place = if (moved) null else old.place,
        year = if (keepDate) old.taken?.take(4)?.toIntOrNull() ?: folderYear else year,
        taken = if (keepDate) old.taken else taken,
        metadataRead = (keepDate && old.metadataRead) || metadataRead,
        dateSource = if (keepDate) old.dateSource else dateSource,
        descriptionSource = when {
            description != null -> descriptionSource
            same && old.embeddedCaption != null -> old.descriptionSource?.takeIf { old.description == old.embeddedCaption }
                ?: "embedded"
            else -> null
        },
        embeddedCaption = old.embeddedCaption.takeIf { same },
        description = description ?: old.embeddedCaption.takeIf { same },
    )
}
