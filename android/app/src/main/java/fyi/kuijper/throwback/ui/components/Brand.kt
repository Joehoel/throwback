package fyi.kuijper.throwback.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import fyi.kuijper.throwback.R
import fyi.kuijper.throwback.ui.theme.Background
import fyi.kuijper.throwback.ui.theme.SafeH
import fyi.kuijper.throwback.ui.theme.SafeV
import fyi.kuijper.throwback.ui.theme.SpaceS

@Composable
fun Wordmark(large: Boolean = false) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Image(
            painterResource(R.drawable.throwback_logo),
            contentDescription = null,
            modifier = Modifier.size(if (large) 76.dp else 36.dp),
        )
        Spacer(Modifier.width(SpaceS))
        Image(
            painterResource(R.drawable.throwback_wordmark),
            contentDescription = "Throwback",
            modifier = Modifier.width(if (large) 274.dp else 128.dp),
        )
    }
}

// The banner is 3:1. Keep the shoreline below the printed lettering and the sky to its right.
// This leaves the live wordmark and controls in the night sky without dimming the illustration.
@Composable
private fun Coast() {
    val banner = painterResource(R.drawable.sunset)
    Canvas(Modifier.fillMaxSize()) {
        val width = size.width * 1.34f
        val height = width / 3f
        val left = size.width * 1.028f - width
        val top = size.height - height
        val sky = Size(size.width * 1.74f, size.width * .58f)
        // Fill the cutout with just the empty strip at the top of the artwork.
        val strip = sky.height * .195f
        var y = 0f
        while (strip > 0 && y < top + height * .7f) {
            translate(top = y) {
                clipRect(bottom = strip) { with(banner) { draw(sky) } }
            }
            y += strip
        }
        translate(left, top) {
            val coast = Path().apply {
                moveTo(0f, height * .70f)
                lineTo(width * .27f, height * .70f)
                lineTo(width * .37f, height * .56f)
                lineTo(width * .54f, height * .54f)
                lineTo(width * .54f, 0f)
                lineTo(width, 0f)
                lineTo(width, height)
                lineTo(0f, height)
                close()
            }
            clipPath(coast) { with(banner) { draw(Size(width, height)) } }
        }
    }
}

@Composable
fun WelcomeLayout(content: @Composable BoxScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(Background)) {
        Coast()
        Box(
            Modifier.fillMaxSize().padding(start = 62.dp, end = SafeH, top = SafeV, bottom = SafeV + 92.dp),
            contentAlignment = Alignment.CenterStart,
            content = content,
        )
    }
}

@Composable
fun MenuLayout(heading: @Composable () -> Unit, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxSize().background(Background)) {
        Box(
            Modifier.fillMaxWidth(.36f).fillMaxHeight().padding(start = SafeH, top = 38.dp, end = 8.dp, bottom = SafeV),
        ) { heading() }
        Box(Modifier.fillMaxSize().padding(vertical = SafeV)) { content() }
    }
}
