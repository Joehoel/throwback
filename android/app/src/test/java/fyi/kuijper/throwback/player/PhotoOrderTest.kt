package fyi.kuijper.throwback.player

import fyi.kuijper.throwback.onedrive.PhotoRow
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.random.Random

class PhotoOrderTest {

    private fun p(id: String, year: Int?, taken: String? = null) =
        PhotoRow(id = id, name = "$id.jpg", event = "ev", year = year, description = null, taken = taken, path = "/p")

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
        val order = PhotoOrder(listOf(p("a", 2001).key(), p("c", 2003).key()), false)
        order.update(listOf(p("b", 2002).key()))
        assertEquals("b", order.playlist.next())
        order.update(listOf(p("c", 2000).key()))
        assertEquals("b", order.playlist.current)
        assertEquals("c", order.playlist.next())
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
