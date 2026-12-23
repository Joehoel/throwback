package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.library.*
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.ImageIO

/** An album with no paths, an empty first page, and permissions that can disappear mid-read. */
internal class Fixture(override var images: Boolean = true, override var writable: Boolean = false) : LibrarySource {
    override val id = SourceId("fake", "owner-secret", "library-secret")
    override val root = "root-secret"
    val denied = mutableSetOf<String>()
    var revision = 1
    var description: String? = null
    var reads = 0
    var writes = 0
    var loseReply = false
    var onRead: () -> Unit = {}
    var bytes = ByteArrayOutputStream().also {
        ImageIO.write(BufferedImage(1280, 640, BufferedImage.TYPE_INT_RGB), "jpeg", it)
    }.toByteArray()

    override suspend fun verifyFolder(folder: String) {
        check(root !in denied && folder !in denied && folder in setOf(root, "album"))
    }
    override suspend fun list(folder: String, cursor: String?): Page {
        verifyFolder(folder)
        return when {
            folder == root -> Page(listOf(Entry("album", "Texel", true)), null)
            cursor == null -> Page(emptyList(), "private-cursor")
            else -> Page(List(3) { Entry("item-$it", "photo-$it.jpg", false) }, null)
        }
    }
    override suspend fun inspect(item: String): PhotoDetails {
        verifyFolder("album")
        check(item !in denied)
        return PhotoDetails(PhotoRef(PhotoId(id, item), "secret-$revision"), "photo.jpg", description, bytes.size.toLong(), true)
    }
    override suspend fun verify(ref: PhotoRef) = check(inspect(ref.photo.item).ref == ref)
    override suspend fun read(ref: PhotoRef, limit: Int): ByteArray {
        verify(ref)
        reads++
        onRead()
        return bytes.copyOf(minOf(limit, bytes.size))
    }
    override suspend fun replace(ref: PhotoRef, bytes: ByteArray): PhotoRef {
        check(writable)
        verify(ref)
        writes++
        revision++
        this.bytes = bytes
        check(!loseReply)
        return inspect(ref.photo.item).ref
    }
}
