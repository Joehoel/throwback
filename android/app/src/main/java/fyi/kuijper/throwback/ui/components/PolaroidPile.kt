package fyi.kuijper.throwback.ui.components

import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import kotlin.math.pow

// The polaroid from throwback_logo.xml, on the same 108 × 108 canvas.
private const val CANVAS = 108f
private val Center = Offset(CANVAS / 2, CANVAS / 2)
private val Paper = Color(0xFFFFF1D6)
private val Undeveloped = Color(0xFF2B1D1A)
private val Sepia = Color(0xFFA8683A)

private const val CARD_MS = 2400L
private const val DROP_MS = 650f
private const val DEVELOP_DELAY_MS = 300f
private const val DEVELOP_MS = 1500f

/** Three photos stay visible. The fourth fades while a new one lands on top. */
private const val PILE = 3

private class Pose(val rotation: Float, val x: Float, val y: Float)

private val poses = listOf(Pose(-7f, -4f, 2f), Pose(5f, 5f, -1f), Pose(-2f, -2f, 3f), Pose(8f, 4f, 0f))

private class Scenes {
    private fun path(data: String) = PathParser().parsePathString(data).toPath()
    private fun shapes(vararg shapes: Pair<Long, String>) = shapes.map { (color, data) -> Color(color) to path(data) }

    val photo = Path().apply { addRoundRect(RoundRect(Rect(15f, 11f, 93f, 86f), CornerRadius(3f))) }

    private val sea = shapes(
        0xFFFFC34D to "M15 54C40 46 57 70 93 52V72H15Z",
        0xFFFF933B to "M15 65C40 57 57 81 93 63V84H15Z",
        0xFFFE6336 to "M15 76C40 68 57 92 93 74V86H15Z",
    )
    private val mountains = shapes(
        0xFF4F8F97 to "M15 66L36 32L54 60L68 40L93 70V86H15Z",
        0xFFFFF1D6 to "M36 32L28.6 44L34 42L38 46L42.5 42Z M68 40L62 48.6L67 47L71 50L74.6 47.8Z",
        0xFF2F6B62 to "M15 68C36 60 60 76 93 66V86H15Z",
        0xFF1F4F4B to "M15 78C40 70 66 86 93 77V86H15Z",
    )
    private val tent = shapes(
        0xFF3D2347 to "M15 66C34 54 62 60 93 50V86H15Z",
        0xFFFFD477 to "M54 48L74 77H34Z",
        0xFFFF933B to "M54 48L74 77H60Z",
        0xFF662638 to "M54 57L60 77H48Z",
        0xFF36162A to "M15 76C40 73 66 79 93 74V86H15Z",
    )
    private val stars = listOf(Offset(26f, 22f), Offset(40f, 30f), Offset(53f, 19f), Offset(31f, 41f), Offset(84f, 46f))
    private val mill = shapes(
        0xFFB82036 to "M58 66L61 40H71L74 66Z",
        0xFF662638 to "M60 40C60 33 72 33 72 40Z",
    )
    private val fields = shapes(
        0xFF6E8F4E to "M15 66H93V86H15Z",
        0xFFFF6641 to "M15 71H93V74.6H15Z",
        0xFFFFD477 to "M15 77H93V80.6H15Z",
    )

    private fun DrawScope.sky(color: Long) = drawRect(Color(color), Offset(15f, 11f), Size(78f, 75f))
    private fun DrawScope.fill(shapes: List<Pair<Color, Path>>) = shapes.forEach { (color, path) -> drawPath(path, color) }

    val draw: List<DrawScope.() -> Unit> = listOf(
        {
            sky(0xFFFF6641)
            drawCircle(Color(0xFFFFE698), 25f, Offset(54f, 42f))
            fill(sea)
        },
        {
            sky(0xFF9AD0D3)
            drawCircle(Paper, 8f, Offset(76f, 28f))
            fill(mountains)
        },
        {
            sky(0xFF292B4B)
            drawCircle(Color(0xFFFFE8C2), 8f, Offset(74f, 27f))
            drawCircle(Color(0xFF292B4B), 7.4f, Offset(70.5f, 25f))
            stars.forEach { drawCircle(Color(0xFFFFE8C2), 1.1f, it) }
            fill(tent)
        },
        {
            sky(0xFFFFC98A)
            drawRect(Color(0xFFFFE698), Offset(15f, 52f), Size(78f, 16f))
            drawCircle(Color(0xFFFF6641), 9f, Offset(30f, 46f))
            fill(mill)
            val hub = Offset(66f, 40f)
            repeat(4) { sail ->
                rotate(26f + 90f * sail, hub) {
                    drawRect(Paper, hub + Offset(-.7f, 0f), Size(1.4f, 21f))
                    drawRect(Paper, hub + Offset(.7f, 6f), Size(4.4f, 15f))
                }
            }
            fill(fields)
        },
    )
}

/** Holiday snaps drop onto a pile and develop. [elapsedMillis] is only read while drawing. */
@Composable
fun PolaroidPile(elapsedMillis: () -> Long, modifier: Modifier = Modifier) {
    val scenes = remember { Scenes() }
    Spacer(modifier.drawBehind {
        val elapsed = elapsedMillis()
        if (elapsed < 0) return@drawBehind
        val newest = (elapsed / CARD_MS).toInt()
        val landed = smooth((elapsed % CARD_MS) / DROP_MS)
        scale(size.minDimension / CANVAS, pivot = Offset.Zero) {
            for (depth in minOf(PILE, newest) downTo 0) {
                card(
                    scenes, newest - depth, age = elapsed % CARD_MS + depth * CARD_MS,
                    shade = (depth - 1 + landed).coerceAtLeast(0f) * .2f,
                    fade = if (depth == PILE) 1 - landed else 1f,
                )
            }
        }
    })
}

private fun DrawScope.card(scenes: Scenes, number: Int, age: Long, shade: Float, fade: Float) {
    val pose = poses[number % poses.size]
    val drop = (age / DROP_MS).coerceIn(0f, 1f)
    val lift = 1 - overshoot(drop)
    val developed = ((age - DEVELOP_DELAY_MS) / DEVELOP_MS).coerceIn(0f, 1f)
    // Fade the finished card as a whole, or the picture would show through its undeveloped layer.
    val opacity = fade * (drop * 3).coerceAtMost(1f)
    if (opacity <= 0f) return
    withTransform({
        translate(pose.x, pose.y - lift * 46)
        rotate(pose.rotation + lift * if (pose.rotation > 0) 14 else -14, Center)
        scale(1 + lift * .14f, 1 + lift * .14f, Center)
    }) {
        val canvas = drawContext.canvas
        if (opacity < 1) canvas.saveLayer(Rect(4f, 0f, 104f, CANVAS), Paint().apply { alpha = opacity })
        drawRoundRect(Color.Black.copy(alpha = .28f), Offset(8.5f, 6f), Size(91f, 99f), CornerRadius(7f))
        drawRoundRect(Paper, Offset(10f, 6f), Size(88f, 96f), CornerRadius(6f))
        clipPath(scenes.photo) {
            val scene = scenes.draw[number % scenes.draw.size]
            scene()
            drawRect(Sepia, Offset(15f, 11f), Size(78f, 75f), alpha = .85f * (1 - smooth((developed - .25f) / .75f)))
            drawRect(Undeveloped, Offset(15f, 11f), Size(78f, 75f), alpha = 1 - smooth(developed / .7f))
        }
        if (shade > 0) drawRoundRect(Color.Black.copy(alpha = shade), Offset(10f, 6f), Size(88f, 96f), CornerRadius(6f))
        if (opacity < 1) canvas.restore()
    }
}

private fun smooth(x: Float): Float = x.coerceIn(0f, 1f).let { it * it * (3 - 2 * it) }

private fun overshoot(x: Float): Float = 1 + 2.2f * (x - 1).pow(3) + 1.2f * (x - 1).pow(2)
