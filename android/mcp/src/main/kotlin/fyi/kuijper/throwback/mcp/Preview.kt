package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.library.*
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.stream.MemoryCacheImageInputStream
import javax.imageio.stream.MemoryCacheImageOutputStream

internal const val MAX_JPEG = 50 * 1024 * 1024

internal suspend fun LibrarySource.original(ref: PhotoRef): Pair<PhotoDetails, ByteArray> {
    val detail = inspect(ref.photo.item)
    check(detail.ref == ref && detail.jpeg && detail.size in 1..MAX_JPEG.toLong())
    val bytes = read(ref, detail.size.toInt())
    check(bytes.size.toLong() == detail.size)
    return detail to bytes
}

/** Decode from memory at reduced resolution. Only new RGB pixels reach the encoder. */
internal fun preview(bytes: ByteArray): ByteArray {
    require(JpegSegments.hasImageEnd(bytes))
    val orientation = ExifCaption.read(bytes)?.takeIf { it.complete }?.let { it.orientation ?: 1 }
        ?: error("Unknown orientation")
    val reader = ImageIO.getImageReadersByFormatName("jpeg").next()
    val image = try {
        MemoryCacheImageInputStream(bytes.inputStream()).use {
            reader.setInput(it, true, true)
            val longest = maxOf(reader.getWidth(0), reader.getHeight(0))
            val step = (longest + 1023) / 1024
            reader.read(0, reader.defaultReadParam.apply { setSourceSubsampling(step, step, 0, 0) })
        }
    } finally {
        reader.dispose()
    }
    val rgb = orient(image, orientation)
    val out = ByteArrayOutputStream()
    val writer = ImageIO.getImageWritersByFormatName("jpeg").next()
    try {
        MemoryCacheImageOutputStream(out).use {
            writer.output = it
            writer.write(null, IIOImage(rgb, null, null), null)
        }
    } finally {
        writer.dispose()
    }
    return out.toByteArray()
}

internal fun orient(image: BufferedImage, orientation: Int): BufferedImage {
    require(orientation in 1..8)
    val swap = orientation >= 5
    val width = if (swap) image.height else image.width
    val height = if (swap) image.width else image.height
    val result = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
    val mirrorX = orientation in listOf(2, 3, 6, 7)
    val mirrorY = orientation in listOf(3, 4, 7, 8)
    for (y in 0 until height) for (x in 0 until width) {
        val u = if (mirrorX) width - 1 - x else x
        val v = if (mirrorY) height - 1 - y else y
        result.setRGB(x, y, if (swap) image.getRGB(v, u) else image.getRGB(u, v))
    }
    return result
}
