package fyi.kuijper.throwback.player

import fyi.kuijper.throwback.db.PhotoRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Test
import kotlin.random.Random

class PhotoOrderTest {

    private fun p(id: String, year: Int?, taken: String? = null) =
        PhotoRow(id = id, name = "$id.jpg", event = "ev", year = year, description = null, taken = taken, path = "/p")

    @Test fun keyDistinguishesARealDescriptionFromEmptyText() {
        val photo = p("a", null)
        assertEquals(photo.key(), photo.copy(description = "  ").key())
        assertNotEquals(photo.key(), photo.copy(description = "Strand").key())
    }

    @Test fun fullDatesAndDescriptionsCountMoreThanAFolderYear() {
        val bare = p("empty", null)
        val rows = listOf(
            bare, p("year", 2000), p("text", null).copy(description = "Tuin"),
            p("date", 2000, "2000-07-04"), p("yearAndText", 2000).copy(description = "Tuin"),
            p("both", 2000, "2000-07-04").copy(description = "Tuin"),
        )
        val list = PhotoOrder(rows.map { it.key() }, true, Random(42), preferMetadata = true).playlist
        val shown = List(rows.size) { list.current!!.also { list.next() } }
        assertEquals(listOf("both", "yearAndText"), shown.take(2))
        assertEquals(setOf("text", "date"), shown.slice(2..3).toSet())
        assertEquals(listOf("year", "empty"), shown.takeLast(2))
    }

    @Test fun preferenceEndsWithSyncWithoutRepeatsOrDiscardingHistory() {
        val full = p("a", 2003, "2003-05-01").copy(description = "Strand")
        val photo = listOf(full, full.copy(id = "b"), p("c", null), p("d", null))
        val after = mutableSetOf<String>()
        repeat(30) { seed ->
            val order = PhotoOrder(photo.map { it.key() }, true, Random(seed), preferMetadata = true)
            val first = order.current!!
            val queue = order.playlist.window(2, 1)
            assertEquals(setOf("a", "b"), setOf(first, queue.first()))
            order.preferMetadata = false
            assertEquals(first, order.current)
            val second = order.playlist.next()!!
            after += second
            assertEquals(first, order.playlist.previous())
            assertEquals(second, order.playlist.next())
            assertEquals(4, setOf(first, second, order.playlist.next(), order.playlist.next()).size)
        }
        assertEquals(setOf("a", "b", "c", "d"), after)
    }

    @Test fun newlyDescribedPhotoOvertakesPrefetchOnlyInShuffle() {
        val a = p("a", 1999)
        val b = p("b", null)
        val c = p("c", null)
        val order = PhotoOrder(listOf(a, b, c).map { it.key() }, true, Random(5))
        val next = order.playlist.window(2, 1).last()
        order.preferMetadata = true
        order.update(listOf(p(next, 2020, "2020-03-01").copy(description = "Bos").key()))
        assertEquals(next, order.playlist.next())
        val chronological = PhotoOrder(listOf(b, a).map { it.key() }, false, preferMetadata = true)
        val playlist = chronological.playlist
        chronological.update(listOf(b.copy(description = "Bos").key()))
        assertSame(playlist, chronological.playlist)
        assertEquals("a", chronological.playlist.current)
        assertEquals("b", chronological.playlist.next())
    }

    private fun chronological(photos: List<PhotoRow>): List<String> {
        val playlist = PhotoOrder(photos.map { it.key() }, shuffle = false).playlist
        return List(photos.size) { playlist.current!!.also { playlist.next() } }
    }

    @Test
    fun `nieuwe mappen doen mee zonder opnieuw te beginnen en wisselen houdt de huidige foto vast`() {
        val a = List(3) { p("A/$it", 2021).copy(path = "/A").key() }
        val b = List(3) { p("B/$it", 2018).copy(path = "/B").key() }
        val order = PhotoOrder(a, shuffle = true, Random(2))
        order.playlist.window(3, 1)
        order.update(b)
        val shown = listOf(order.playlist.current!!) + List(5) { order.playlist.next()!! }
        assertEquals(listOf('A', 'B', 'A', 'B', 'A', 'B'), shown.map { it.first() })
        val current = order.playlist.current
        order.shuffle = false
        assertEquals(current, order.playlist.current)
        val next = order.playlist.next()
        order.shuffle = true
        assertEquals(next, order.playlist.current)
    }

    @Test
    fun `chronologische wijzigingen en nieuwe fotos blijven op datum gesorteerd`() {
        val a = p("a", 2000)
        val order = PhotoOrder(listOf(a.key(), p("c", 2003).key()), false)
        order.update(listOf(p("b", 2002).key()))
        assertEquals("b", order.playlist.next())
        order.update(listOf(p("c", 2001).key(), a.copy(description = "Tuin").key()))
        assertEquals("b", order.playlist.current)
        assertEquals("c", order.playlist.next()) // Now sorts before "b", but has not been shown yet.
        assertEquals("b", order.playlist.next())
    }

    @Test
    fun `datums die tijdens het afspelen bekend worden herhalen geen fotos`() {
        val dates = mapOf("a" to 2015, "b" to 2010, "c" to 2012, "d" to 2008)
        val order = PhotoOrder(dates.keys.map { p(it, null).key() }, shuffle = false)
        fun show(): String {
            val id = order.playlist.current!!
            order.update(listOf(p(id, dates[id]).key()))
            return id
        }
        val first = List(dates.size) {
            show().also { id ->
                val ahead = order.playlist.window(1, 0).single()
                assertEquals(ahead, order.playlist.next())
                if (it == 1) {
                    assertEquals(id, order.playlist.previous())
                    assertEquals(ahead, order.playlist.next())
                }
            }
        }
        assertEquals(listOf("a", "b", "c", "d"), first)
        assertEquals(listOf("b", "c", "a", "d"), List(dates.size) { show().also { order.playlist.next() } })
    }

    @Test
    fun `chronologisch sorteert op jaar, daarna op opnamedatum`() {
        val photos = listOf(
            p("c", 2020),
            p("a", 2018),
            p("b1", 2019, "2019-07-01T00:00:00Z"),
            p("b2", 2019, "2019-03-01T00:00:00Z"),
        )
        assertEquals(listOf("a", "b2", "b1", "c"), chronological(photos))
    }

    @Test
    fun `foto's zonder jaar komen achteraan`() {
        val photos = listOf(p("x", null), p("y", 2010))
        assertEquals(listOf("y", "x"), chronological(photos))
    }
}
