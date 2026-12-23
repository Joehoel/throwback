package fyi.kuijper.throwback.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class PlaylistTest {

    @Test
    fun `twee even grote gebeurtenissen wisselen elkaar de hele ronde af`() {
        val ids = List(80) { "${it % 2}/$it" }
        repeat(40) { seed ->
            val p = Playlist.shuffled(ids, Random(seed)) { it.substringBefore('/') }
            val shown = List(ids.size * 3) {
                p.window(ahead = 3, behind = 1)
                p.current!!.also { p.next() }
            }
            assertTrue("seed $seed", shown.zipWithNext().none { (a, b) -> a.first() == b.first() })
            shown.chunked(ids.size).forEach { assertEquals(ids.toSet(), it.toSet()) }
        }
    }

    @Test
    fun `grote gebeurtenis klit ook aan het eind van een ronde niet samen`() {
        val ids = List(20) { "A/$it" } + List(40) { "map$it/1" }
        repeat(40) { seed ->
            val p = Playlist.shuffled(ids, Random(seed)) { it.substringBefore('/') }
            val shown = List(ids.size) { p.current!!.also { p.next() } }
            assertTrue("seed $seed", shown.zipWithNext().none { (a, b) -> a.startsWith("A/") && b.startsWith("A/") })
        }
    }

    @Test
    fun `onvermijdelijke herhalingen worden over de ronde verdeeld`() {
        val ids = List(30) { "A/$it" } + List(9) { "B/$it" }
        val p = Playlist.shuffled(ids, Random(2)) { it.substringBefore('/') }
        val shown = List(ids.size) { p.current!!.also { p.next() } }
        assertEquals(ids.toSet(), shown.toSet())
        assertTrue(shown.windowed(4).none { run -> run.all { it.startsWith("A/") } })
    }

    @Test
    fun `een enkele andere foto komt in het midden ook als de reeks langer is dan de geschiedenis`() {
        val ids = List(4_000) { "A/$it" } + "B/1"
        val playlist = Playlist.shuffled(ids, Random(5)) { it.substringBefore('/') }
        val round = List(ids.size) {
            playlist.window(ahead = 2, behind = 1)
            playlist.current!!.also { playlist.next() }
        }
        assertEquals(2_000, round.indexOf("B/1"))
    }

    @Test
    fun `nieuwe mappen doen meteen mee ondanks vooruitladen en dubbele ids`() {
        val p = Playlist.shuffled(listOf("A/1"), Random(41)) { it.substringBefore('/') }
        p.window(3, 1)
        p.append(listOf("B/1", "B/1", "A/2", "A/2"))
        assertEquals(listOf("B/1", "A/2"), p.window(3, 0))
        assertEquals("B/1", p.next())
        assertEquals("A/2", p.next())
        assertNotEquals("A/2", p.next())
    }

    @Test
    fun `een nieuwe gebeurtenis doorbreekt de alvast klaargezette reeks`() {
        val p = Playlist.shuffled(List(4) { "A/$it" }, Random(3)) { it.substringBefore('/') }
        p.window(3, 1)
        p.append(List(4) { "B/$it" })
        assertTrue(p.next()!!.startsWith("B/"))
    }

    @Test
    fun `verwijderen na meerdere rondes spoelt de geschiedenis niet terug`() {
        val p = Playlist.shuffled(listOf("1", "2", "3", "4"), Random(1))
        val shown = List(18) { p.current!!.also { p.next() } } + p.current!!
        val drop = (1..4).map(Int::toString).first { it != p.current }
        p.remove(listOf(drop))
        assertEquals(shown.filterNot { it == drop }.reversed(), List(shown.count { it != drop }) {
            p.current!!.also { p.previous() }
        })
    }

    // --- ordered (linear, wrap-around) ---

    @Test
    fun `ordered verwijderen van de laatste foto gaat door naar de eerste overgebleven foto`() {
        val p = Playlist.ordered(listOf("a", "b", "c", "d"))
        p.previous()
        p.remove(listOf("a", "d"))
        assertEquals("b", p.current)
    }

    @Test
    fun `ordered loopt door en wrapt van laatste naar eerste`() {
        val p = Playlist.ordered(listOf("a", "b", "c"))
        assertEquals("a", p.current)
        assertEquals("b", p.next())
        assertEquals("c", p.next())
        assertEquals("a", p.next()) // wrap-around
    }

    @Test
    fun `ordered loopt terug en wrapt van eerste naar laatste`() {
        val p = Playlist.ordered(listOf("a", "b", "c"))
        assertEquals("c", p.previous()) // wrap-around from the first
        assertEquals("b", p.previous())
    }

    @Test
    fun `ordered prefetch-venster geeft buren rondom huidige, gewrapt en zonder huidige`() {
        val p = Playlist.ordered(listOf("a", "b", "c", "d", "e")) // current = a (index 0)
        val window = p.window(ahead = 2, behind = 1)
        assertEquals(setOf("b", "c", "e"), window.toSet()) // ahead: b,c ; behind (wrapped): e
    }

    // --- shuffle bag ---

    @Test
    fun `bag toont elke foto precies een keer per ronde`() {
        val ids = (1..20).map { "p$it" }
        val p = Playlist.shuffled(ids, Random(42))
        val round = mutableListOf(p.current!!)
        repeat(ids.size - 1) { round.add(p.next()!!) }
        assertEquals(ids.toSet(), round.toSet()) // every photo, no loss
        assertEquals(ids.size, round.distinct().size) // no duplicate within a round
    }

    @Test
    fun `bag herschudt elke ronde i p v dezelfde volgorde te herhalen`() {
        val ids = (1..30).map { "p$it" }
        val p = Playlist.shuffled(ids, Random(7))
        val first = (listOf(p.current!!) + (1 until ids.size).map { p.next()!! })
        val second = (1..ids.size).map { p.next()!! }
        assertEquals(ids.toSet(), second.toSet()) // still a full permutation
        assertNotEquals(first, second) // ...but a different order than the previous loop
    }

    @Test
    fun `bag herhaalt de net getoonde foto niet op de rondegrens`() {
        val ids = (1..15).map { "p$it" }
        val p = Playlist.shuffled(ids, Random(3))
        val seq = (listOf(p.current!!) + (1..ids.size * 4).map { p.next()!! })
        for (i in 1 until seq.size) {
            assertNotEquals("repeat at $i in $seq", seq[i - 1], seq[i])
        }
    }

    @Test
    fun `bag determinisme bij gelijke seed`() {
        val ids = (1..40).map { "p$it" }
        fun play(): List<String> {
            val p = Playlist.shuffled(ids, Random(99))
            return listOf(p.current!!) + (1..100).map { p.next()!! }
        }
        assertEquals(play(), play()) // same seed → same walk
    }

    @Test
    fun `bag append laat nieuwe foto nog deze ronde verschijnen`() {
        val p = Playlist.shuffled(listOf("a"), Random(1)) // tiny round, current = a
        p.append((1..50).map { "b$it" })
        // Within the next 50 draws (round size is now 51) we must see at least one b — they're in the pool,
        // not stuck behind a whole round of a's.
        val seen = (1..50).map { p.next()!! }.toSet()
        assertTrue("appended ids never showed: $seen", seen.any { it.startsWith("b") })
    }

    @Test
    fun `bag previous loopt terug door history en clamped aan het begin`() {
        val p = Playlist.shuffled((1..10).map { "p$it" }, Random(5))
        val a = p.current
        val b = p.next()
        val c = p.next()
        assertEquals(b, p.previous())
        assertEquals(a, p.previous())
        assertEquals(a, p.previous()) // clamped — nothing before the start
        assertEquals(b, p.next())     // replays forward through history
        assertEquals(c, p.next())
    }

    @Test
    fun `bag prefetch-venster geeft de echte aankomende foto's`() {
        val p = Playlist.shuffled((1..20).map { "p$it" }, Random(11))
        val ahead = p.window(ahead = 3, behind = 0)
        assertEquals(3, ahead.size)
        // The window must predict exactly what next() then hands out, in order.
        assertEquals(ahead, (1..3).map { p.next()!! })
    }

    @Test
    fun `bag remove van huidige toont een geldige volgende`() {
        val p = Playlist.shuffled((1..10).map { "p$it" }, Random(8))
        val gone = p.current!!
        p.remove(listOf(gone))
        assertEquals(9, p.size)
        assertNotEquals(gone, p.current)
        assertTrue(p.current != null)
    }

    @Test
    fun `bag remove van alles laat lege playlist achter`() {
        val ids = (1..5).map { "p$it" }
        val p = Playlist.shuffled(ids, Random(2))
        p.remove(ids)
        assertEquals(0, p.size)
        assertNull(p.current)
        assertNull(p.next())
    }

    @Test
    fun `bag append op lege playlist werkt`() {
        val p = Playlist.shuffled(emptyList(), Random(4))
        assertNull(p.current)
        p.append(listOf("x", "y", "z"))
        assertTrue(p.next() in setOf("x", "y", "z"))
    }

    // --- shuffle bag: folder spacing guard ---

    @Test
    fun `een volledige ronde met twintigduizend foto's en vooruitladen`() {
        val ids = List(20_000) { "${it / 100}/$it" }
        val playlist = Playlist.shuffled(ids, Random(42)) { it.substringBefore('/') }
        val seen = mutableSetOf<String>()
        var previousFolder: String? = null
        repeat(ids.size) {
            val id = playlist.current!!
            assertTrue("Dubbele foto $id", seen.add(id))
            val folder = id.substringBefore('/')
            assertNotEquals(previousFolder, folder)
            previousFolder = folder
            playlist.window(ahead = 2, behind = 1)
            playlist.next()
        }
        assertEquals(ids.toSet(), seen)
    }

    @Test
    fun `spacing guard breekt de ronde-invariant niet`() {
        // Even with a guard, a round must still show every photo exactly once (soft guard never drops).
        val ids = (1..20).map { "p$it" }
        val folderOf = { id: String -> "f${id.removePrefix("p").toInt() % 3}" } // 3 folders
        val p = Playlist.shuffled(ids, Random(7), folderOf)
        val round = listOf(p.current!!) + (1 until ids.size).map { p.next()!! }
        assertEquals(ids.toSet(), round.toSet())
        assertEquals(ids.size, round.distinct().size)
    }

    @Test
    fun `spacing guard stalt niet als alles uit een map komt`() {
        // Pool is a single folder: the guard can never be satisfied, but draws must still proceed.
        val ids = (1..10).map { "p$it" }
        val p = Playlist.shuffled(ids, Random(3)) { "onlyFolder" }
        val seq = listOf(p.current!!) + (1..30).map { p.next()!! }
        assertEquals(31, seq.size) // never returns null / stalls
    }
}
