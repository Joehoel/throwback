package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.jpeg.Coordinates
import fyi.kuijper.throwback.jpeg.Edits
import fyi.kuijper.throwback.library.ExifCaption
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ChangesTest {
    @get:Rule val folder = TemporaryFolder()
    private val source = Fixture(writable = true)
    private var approvals = 0
    private var text = ""
    private var approval = true
    private var onConfirm: () -> Unit = {}
    private val caption = Edits(description = "Twee zeeën")
    private val directory get() = folder.root.toPath()

    private fun changes() = Changes(source, directory) { diff, original ->
        assertArrayEquals(source.bytes, original)
        approvals++
        text = diff
        onConfirm()
        approval
    }

    private suspend fun ref() = source.inspect("item-1").ref
    private suspend fun Changes.propose(edit: Edits = caption) =
        prepare(ref(), edit).getValue("proposalRef").jsonPrimitive.content

    private suspend fun fails(code: String? = null, block: suspend () -> Any) {
        val error = runCatching { block() }.exceptionOrNull()
        assertTrue("Expected a failed operation", error is Exception)
        if (code != null) assertEquals(code, (error as ToolError).code)
    }

    @Test fun onlyLocalApprovalOfTheLatestProposalCanWrite() = runBlocking {
        val edits = changes()
        val before = source.bytes.copyOf()
        val first = edits.propose()
        val second = edits.propose(Edits(rotate = 90))
        fails("expired_proposal") { edits.apply(first) }
        approval = false
        fails("approval_required") { edits.apply(second) }
        fails("expired_proposal") { edits.apply(second) }
        source.writable = false
        val readOnly = edits.propose()
        fails("read_only") { edits.apply(readOnly) }
        assertArrayEquals(before, source.bytes)
        assertEquals(1, approvals)
        assertEquals(0, source.writes)
    }

    @Test fun localReviewShowsCoordinatesAndProviderConflictButProtocolOmitsGps() = runBlocking {
        source.description = "Ouder onderschrift"
        val edits = changes()
        val result = edits.prepare(ref(), caption.copy(location = Coordinates(52.1234, 4.5678), rotate = 90))
        val key = result.getValue("proposalRef").jsonPrimitive.content
        assertFalse(result.toString().contains("52.1234"))
        assertEquals("present", result["after"]!!.jsonObject["location"]!!.jsonPrimitive.content)
        assertEquals(0, source.writes)
        val changed = edits.apply(key)
        assertEquals(ref(), changed)
        assertTrue(text.contains("52.1234") && text.contains("Ouder onderschrift") && text.contains("Twee zeeën"))
        assertEquals(1, source.writes)
        assertEquals(1, approvals)
        val metadata = checkNotNull(ExifCaption.read(source.bytes))
        assertEquals("Twee zeeën", metadata.caption)
        assertEquals(6, metadata.orientation)
        assertTrue(metadata.located == true)
        fails("expired_proposal") { edits.apply(key) }
        assertEquals("no_pending_change", changes().verify(changed))
        assertEquals(1, source.writes)
    }

    @Test fun aPhotoTheApprovalWindowCannotShowIsRefusedUpFront() = runBlocking {
        source.bytes = checkNotNull(javaClass.getResourceAsStream("/jpeg/progressive-rich.jpg")).use { it.readBytes() }
        fails("unsupported_edit") { changes().propose() }
    }

    @Test fun descriptionIsStoredTheWayTheTvReadsIt() = runBlocking {
        val edits = changes()
        edits.apply(edits.propose(Edits(description = " Zee\n  Strand ")))
        assertEquals("Zee Strand", ExifCaption.read(source.bytes)?.caption)
        fails("unsupported_edit") { edits.propose(Edits(description = " \n")) }
    }

    @Test fun versionChangeBeforeOrDuringApprovalInvalidatesProposal() = runBlocking {
        val edits = changes()
        val first = edits.propose()
        source.revision++
        fails { edits.apply(first) }
        assertEquals(0, approvals)
        onConfirm = { source.revision++ }
        val second = edits.propose()
        fails { edits.apply(second) }
        assertEquals(1, approvals)
        assertEquals(0, source.writes)
        assertEquals("no_pending_change", changes().verify(ref()))
    }

    @Test fun interruptionReconcilesByContentAcrossProcessesAndNeverRetries() = runBlocking {
        val edits = changes()
        val key = edits.propose()
        source.loseReply = true
        fails { edits.apply(key) }
        assertEquals(1, source.writes)
        val restarted = changes()
        fails("verification_required") { restarted.propose() }
        val saved = directory.resolve("changes.json").toFile().readText()
        assertFalse(saved.contains("zeeën"))
        assertEquals("verified", restarted.verify(ref()))
        assertEquals("no_pending_change", restarted.verify(ref()))
        fails("expired_proposal") { edits.apply(key) }
        assertEquals(1, source.writes)
    }

    @Test fun mismatchedReadbackBlocksFurtherWritesUntilRecognized() = runBlocking {
        val original = source.bytes.copyOf()
        val edits = changes()
        val key = edits.propose()
        source.onRead = {
            if (source.writes > 0) source.bytes[source.bytes.lastIndex] = 0
        }
        fails { edits.apply(key) }
        source.onRead = {}
        assertEquals("conflict", changes().verify(ref()))
        fails("verification_required") { changes().propose() }
        source.bytes = original
        assertEquals("unchanged", changes().verify(ref()))
        assertEquals(1, source.writes)
    }

    @Test fun clearingShowsEveryDivergentCaptionInLocalReview() = runBlocking {
        val bytes = checkNotNull(javaClass.getResourceAsStream("/jpeg/remove-source.jpg")).use { it.readBytes() }
        val data = bytes.toString(Charsets.ISO_8859_1)
        source.bytes = data.replaceFirst("Verwijderen", "Privetekst!").toByteArray(Charsets.ISO_8859_1)
        approval = false
        val changes = changes()
        val key = changes.propose(Edits(clearDescription = true))
        fails("approval_required") { changes.apply(key) }
        assertTrue(text.contains("Verwijderen") && text.contains("Privetekst!"))
        assertEquals(0, source.writes)
    }
}
