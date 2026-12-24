package fyi.kuijper.throwback.engine

import fyi.kuijper.throwback.db.PhotoRow
import fyi.kuijper.throwback.player.PhotoKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.time.MonthDay

class PhotosTest {
    private class Album(provider: String, owner: String, override val selectionId: String) : PhotoSource {
        override val id = SourceId(provider, owner, "library")
        override val scopeId = id.prefix + selectionId
        override val status = MutableStateFlow(SourceStatus(lastCheckedAt = 1))
        override suspend fun refresh() = error("No I/O while composing or evaluating a selection")
        override suspend fun reconnect(ui: ConnectionUi) = error("Unexpected sign-in")
        override suspend fun disconnect() = error("Unexpected disconnect")
        override suspend fun prepare(photo: PhotoRow, size: ImageSize) = error("Unexpected image")
        override suspend fun metadata(photo: PhotoRow) = error("Unexpected metadata")
    }

    private val all = Album("one", "a", "all")
    private val album = Album("one", "a", "album")
    private val photo = PhotoKey("p", "1998/Texel", 2024, "2024-06-15T00:01:00", "scan.jpg", "v1", true)

    @Test fun overlappingAlbumsCountOnceAndMembershipSurvivesRevocation() {
        val selection = Selection(photosOf(all.photos, album.photos))
        val id = selection.update(all, listOf(photo), emptyList()).first.single().id
        assertTrue(selection.update(album, listOf(photo), emptyList()).first.isEmpty())
        val (changed, removed) = selection.update(all, emptyList(), listOf("p"))
        assertTrue(removed.isEmpty())
        assertEquals(id, changed.single().id)
        assertSame(album, selection[id]?.source)
        assertEquals(listOf(id), selection.update(album, emptyList(), listOf("p")).second)
    }

    @Test fun initialOrderIncludesOnlyTheFinalMatchesAcrossGrants() = runBlocking {
        val selection = Selection(all.photos - album.photos)
        val keys = selection.initialKeys { scope ->
            if (scope == all.scopeId) listOf(photo, photo.copy(id = "keep")) else listOf(photo)
        }
        assertEquals(listOf(photo.copy(id = all.id.prefix + "keep")), keys)
        val restored = selection.update(album, emptyList(), listOf(photo.id)).first.single()
        assertSame(all, selection[restored.id]?.source)
    }

    @Test fun copiesAndIdenticalIdsInDifferentAccountsAndProvidersRemainDistinct() {
        val otherUser = Album("one", "b", "all")
        val provider = Album("two", "a", "all")
        val selection = Selection(photosOf(all.photos, otherUser.photos, provider.photos))
        val ids = listOf(all, otherUser, provider).flatMap {
            selection.update(it, listOf(photo, photo.copy(id = "copy")), emptyList()).first.map(PhotoKey::id)
        }
        assertEquals(6, ids.toSet().size)
    }

    @Test fun membershipIsEvaluatedAcrossSelectionsBeforeTakingTheDifference() {
        val diff = Selection(all.photos - album.photos)
        val intersect = Selection(all.photos intersect album.photos)
        assertEquals(1, diff.update(all, listOf(photo), emptyList()).first.size)
        assertEquals(1, diff.update(album, listOf(photo), emptyList()).second.size)
        assertTrue(intersect.update(album, listOf(photo), emptyList()).first.isEmpty())
        assertEquals(1, intersect.update(all, listOf(photo), emptyList()).first.size)
    }

    @Test fun datesRemainUndecidedUntilTheOriginalHasBeenRead() {
        val texel = all.photos.folder("1998/Texel")
        val selection = Selection(texel.between(2020, 2024).onThisDay(MonthDay.of(6, 15)))
        val unknown = photo.copy(taken = null, year = null, metadataRead = false)
        assertTrue(selection.update(all, listOf(unknown), emptyList()).first.isEmpty())
        assertEquals(1, selection.pending.size)
        assertEquals(1, selection.update(all, listOf(photo), emptyList()).first.size)
        assertTrue(selection.pending.isEmpty())
        val yearOnly = photo.copy(taken = null)
        assertEquals(1, selection.update(all, listOf(yearOnly), emptyList()).second.size)
        assertTrue(selection.pending.isEmpty())
        val filtered = Selection(all.photos - texel.between(2020, 2024))
        assertTrue(filtered.update(all, listOf(unknown), emptyList()).first.isEmpty())
        assertEquals(1, filtered.pending.size)
    }

    @Test fun aKnownDateWinsAcrossOverlappingAlbumsInEitherOrder() = runBlocking {
        val unknown = photo.copy(taken = null, year = null, metadataRead = false)
        for (query in listOf(
            all.photos + album.photos, album.photos + all.photos,
            all.photos intersect album.photos, album.photos intersect all.photos,
        )) {
            val selection = Selection(query.onThisDay(MonthDay.of(6, 15)))
            val keys = selection.initialKeys { id -> listOf(if (id == all.scopeId) unknown else photo) }
            assertEquals(photo.taken, keys.single().taken)
            assertTrue(selection.pending.isEmpty())
        }
    }

    @Test fun anUnscannedExclusionIsNotAnEmptyAlbum() = runBlocking {
        album.status.value = SourceStatus(phase = IndexPhase.Scanning("", 0))
        val query = all.photos - album.photos
        suspend fun initial() = Selection(query).initialKeys { id ->
            if (id == all.scopeId) listOf(photo) else emptyList()
        }
        assertTrue(initial().isEmpty())
        album.status.value = SourceStatus(lastCheckedAt = 1)
        assertEquals(1, initial().size)
    }
}
