package fyi.kuijper.throwback.ui.components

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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.ScaleFactor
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

// Frame the right side of the original banner, keeping its embedded lettering outside the crop.
private object CoastScale : ContentScale {
    override fun computeScaleFactor(srcSize: Size, dstSize: Size): ScaleFactor {
        // The illustration occupies the rightmost 46% of the 3:1 banner.
        val scale = maxOf(dstSize.height / srcSize.height, dstSize.width / (srcSize.width * .46f))
        return ScaleFactor(scale, scale)
    }
}

@Composable
private fun Coast(modifier: Modifier, fade: Brush) {
    Box(modifier) {
        Image(
            painterResource(R.drawable.sunset),
            contentDescription = null,
            alignment = Alignment.BottomEnd,
            contentScale = CoastScale,
            modifier = Modifier.fillMaxSize(),
        )
        Box(Modifier.fillMaxSize().background(fade))
    }
}

@Composable
fun WelcomeLayout(content: @Composable BoxScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(Background)) {
        Coast(
            Modifier.align(Alignment.CenterEnd).fillMaxHeight().fillMaxWidth(.70f),
            Brush.horizontalGradient(
                0f to Background,
                .12f to Background.copy(alpha = .94f),
                .48f to Background.copy(alpha = 0f),
            ),
        )
        Box(
            Modifier.fillMaxSize().padding(horizontal = SafeH, vertical = SafeV),
            contentAlignment = Alignment.CenterStart,
            content = content,
        )
    }
}

@Composable
fun MenuLayout(heading: @Composable () -> Unit, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxSize().background(Background)) {
        Box(Modifier.fillMaxWidth(.36f).fillMaxHeight()) {
            Coast(
                Modifier.align(Alignment.BottomStart).fillMaxWidth().fillMaxHeight(.47f),
                Brush.verticalGradient(0f to Background, .46f to Background.copy(alpha = 0f)),
            )
            Box(Modifier.padding(start = SafeH, top = SafeV, end = 16.dp)) { heading() }
        }
        Box(Modifier.fillMaxSize().padding(vertical = SafeV)) { content() }
    }
}
