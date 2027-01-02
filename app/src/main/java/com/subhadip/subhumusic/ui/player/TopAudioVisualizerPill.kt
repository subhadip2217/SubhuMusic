package com.subhadip.subhumusic.ui.player

import android.net.Uri
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Compact in-app spectrum trigger and draggable glass visualizer/lyrics card.
 *
 * This deliberately stays inside the activity's Compose content. It does not use
 * Android's system Picture-in-Picture APIs, overlay permission, or a background window.
 */
@Composable
fun TopAudioVisualizerPill(
    title: String,
    artist: String,
    artworkUri: Uri?,
    levels: List<Float>,
    isPlaying: Boolean,
    style: String,
    colorPreset: String,
    currentLyric: String?,
    nextLyric: String?,
    isLyricsLoading: Boolean,
    showLyrics: Boolean,
    sizeScale: Float = 1f,
    animateColors: Boolean = true,
    animationSpeed: Float = 1f,
    backgroundTint: Color? = null,
    transparentBackground: Boolean = true,
    modifier: Modifier = Modifier
) {
    var expanded by remember { mutableStateOf(false) }
    var dragOffsetX by remember { mutableFloatStateOf(0f) }
    var dragOffsetY by remember { mutableFloatStateOf(0f) }

    val accent = MaterialTheme.colorScheme.primary
    val safeScale = sizeScale.coerceIn(0.75f, 1.35f)
    val safeSpeed = animationSpeed.coerceIn(0.5f, 2f)
    val capsuleBackground by animateColorAsState(
        targetValue = if (transparentBackground) {
            backgroundTint?.copy(alpha = 0.42f) ?: Color(0xA6101824)
        } else {
            backgroundTint?.copy(alpha = 0.96f) ?: Color(0xF0101824)
        },
        animationSpec = tween(durationMillis = 700),
        label = "TopVisualizerArtworkBackground"
    )
    val colorTransition = rememberInfiniteTransition(label = "TopVisualizerColors")
    val colorPhase by colorTransition.animateFloat(
        initialValue = 0f,
        targetValue = if (animateColors) 360f else 0f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = (7000f / safeSpeed).toInt().coerceIn(1200, 16000),
                easing = LinearEasing
            )
        ),
        label = "TopVisualizerHueCycle"
    )

    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val cardWidth = minOf(344.dp * safeScale, (maxWidth - 24.dp).coerceAtLeast(0.dp))
        val density = LocalDensity.current
        val maxDragX = with(density) {
            (maxWidth - cardWidth - 24.dp).toPx().coerceAtLeast(0f)
        }
        val bottomCardPadding = if (maxHeight < 560.dp) 82.dp else 124.dp
        val cardHeight = 286.dp * safeScale
        val maxDragY = with(density) {
            (maxHeight - cardHeight - bottomCardPadding - 12.dp).toPx().coerceAtLeast(0f)
        }

        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(top = 8.dp)
                .widthIn(min = 184.dp * safeScale, max = 232.dp * safeScale)
                .height(48.dp * safeScale)
                .shadow(16.dp * safeScale, CircleShape)
                .clip(CircleShape)
                .background(
                    Brush.horizontalGradient(
                        if (transparentBackground) {
                            listOf(
                                capsuleBackground,
                                capsuleBackground.copy(alpha = capsuleBackground.alpha * 0.72f),
                                capsuleBackground.copy(alpha = capsuleBackground.alpha * 0.90f)
                            )
                        } else {
                            listOf(
                                capsuleBackground.copy(alpha = 1f),
                                capsuleBackground.copy(alpha = 0.96f),
                                capsuleBackground.copy(alpha = 0.99f)
                            )
                        }
                    )
                )
                .border(1.dp, Color.White.copy(alpha = 0.18f), CircleShape)
                .clickable(
                    role = Role.Button,
                    onClickLabel = if (expanded) "Close floating visualizer" else "Open floating visualizer"
                ) { expanded = !expanded }
                .semantics {
                    contentDescription =
                        if (expanded) "Close floating audio visualizer" else "Open floating audio visualizer"
                }
                .padding(horizontal = 11.dp * safeScale),
            contentAlignment = Alignment.Center
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(30.dp * safeScale)
                        .clip(CircleShape)
                        .background(Brush.linearGradient(listOf(accent, Color(0xFF182A3C)))),
                    contentAlignment = Alignment.Center
                ) {
                    if (artworkUri != null) {
                        AsyncImage(
                            model = artworkUri,
                            contentDescription = null,
                            modifier = Modifier.size(30.dp * safeScale).clip(CircleShape)
                        )
                    } else {
                        Text("♪", color = Color.White, fontSize = 18.sp * safeScale, fontWeight = FontWeight.Bold)
                    }
                }

                Spacer(Modifier.width(12.dp * safeScale))
                CompactSpectrumCanvas(
                    levels = levels,
                    isPlaying = isPlaying,
                    style = style,
                    colorPreset = colorPreset,
                    accent = accent,
                    colorPhase = colorPhase,
                    animateColors = animateColors,
                    modifier = Modifier.weight(1f).height(29.dp * safeScale)
                )
            }
        }

        if (expanded) {
            val cardShape = RoundedCornerShape(26.dp)
            val glassTint = if (transparentBackground) {
                backgroundTint?.copy(alpha = 0.26f) ?: Color(0xFF19313B).copy(alpha = 0.38f)
            } else {
                backgroundTint?.copy(alpha = 0.96f) ?: Color(0xFF17212C)
            }
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 12.dp, bottom = bottomCardPadding)
                    .offset { IntOffset(dragOffsetX.roundToInt(), dragOffsetY.roundToInt()) }
                    .width(cardWidth)
                    .shadow(28.dp, cardShape)
                    .clip(cardShape)
                    .background(
                        Brush.linearGradient(
                            if (transparentBackground) {
                                listOf(
                                    glassTint,
                                    glassTint.copy(alpha = glassTint.alpha * 0.72f),
                                    Color(0x3210161F)
                                )
                            } else {
                                listOf(
                                    glassTint.copy(alpha = 1f),
                                    Color(0xF51A2030),
                                    Color(0xF2101623)
                                )
                            }
                        )
                    )
                    .border(1.dp, Color.White.copy(alpha = 0.24f), cardShape)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .pointerInput(maxDragX, maxDragY) {
                                    detectDragGestures { change, dragAmount ->
                                        change.consume()
                                        dragOffsetX = (dragOffsetX + dragAmount.x).coerceIn(-maxDragX, 0f)
                                        dragOffsetY = (dragOffsetY + dragAmount.y).coerceIn(-maxDragY, 0f)
                                    }
                                }
                        ) {
                            Text(
                                "NOW PLAYING  •  DRAG TO MOVE",
                                color = accent.copy(alpha = 0.95f),
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 1.15.sp,
                                maxLines = 1
                            )
                            Text(
                                title,
                                color = Color.White,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                artist,
                                color = Color.White.copy(alpha = 0.72f),
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        IconButton(
                            onClick = { expanded = false },
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Close,
                                contentDescription = "Close floating visualizer",
                                tint = Color.White.copy(alpha = 0.86f)
                            )
                        }
                    }

                    Spacer(Modifier.height(9.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(174.dp)
                            .clip(RoundedCornerShape(20.dp))
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(
                                        accent.copy(alpha = 0.16f),
                                        Color(0x40121D2D),
                                        Color(0x22080B13)
                                    )
                                )
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        FloatingSpectrumCanvas(
                            levels = levels,
                            isPlaying = isPlaying,
                            style = style,
                            colorPreset = colorPreset,
                            accent = accent,
                            colorPhase = colorPhase,
                            animateColors = animateColors,
                            modifier = Modifier.fillMaxSize()
                        )
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(
                                    Brush.verticalGradient(
                                        listOf(
                                            Color(0x12080B13),
                                            Color(0x1A080B13),
                                            Color(0x52080B13)
                                        )
                                    )
                                )
                        )
                        if (showLyrics) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .align(Alignment.Center)
                                    .padding(horizontal = 18.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center
                            ) {
                                when {
                                    !currentLyric.isNullOrBlank() -> {
                                        Text(
                                            text = currentLyric,
                                            color = Color.White,
                                            fontSize = 17.sp,
                                            lineHeight = 23.sp,
                                            fontWeight = FontWeight.Bold,
                                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        if (!nextLyric.isNullOrBlank()) {
                                            Spacer(Modifier.height(8.dp))
                                            Text(
                                                text = nextLyric,
                                                color = Color.White.copy(alpha = 0.62f),
                                                fontSize = 12.sp,
                                                lineHeight = 17.sp,
                                                fontWeight = FontWeight.Medium,
                                                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                    isLyricsLoading -> Text(
                                        "Finding synced lyrics…",
                                        color = Color.White.copy(alpha = 0.78f),
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                    else -> Text(
                                        "Lyrics aren't available for this track",
                                        color = Color.White.copy(alpha = 0.70f),
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        textAlign = androidx.compose.ui.text.style.TextAlign.Center
                                    )
                                }
                            }
                        }
                    }

                    Spacer(Modifier.height(9.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Box(
                                Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(if (isPlaying) Color(0xFF70DFA9) else Color.White.copy(alpha = 0.42f))
                            )
                            Text(
                                if (isPlaying) "LIVE SPECTRUM" else "SPECTRUM STANDBY",
                                color = Color.White.copy(alpha = 0.72f),
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 1.05.sp
                            )
                        }
                        Text(
                            if (showLyrics) "SYNCED LYRICS" else "VISUALIZER",
                            color = accent.copy(alpha = 0.95f),
                            fontSize = 9.sp,
                            fontWeight = FontWeight.ExtraBold,
                            letterSpacing = 1.05.sp
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CompactSpectrumCanvas(
    levels: List<Float>,
    isPlaying: Boolean,
    style: String,
    colorPreset: String,
    accent: Color,
    colorPhase: Float,
    animateColors: Boolean,
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier) {
        val count = min(PlaybackBands, levels.size).coerceAtLeast(1)
        val centerY = size.height / 2f

        fun barColor(index: Int): Color {
            val fraction = if (count <= 1) 0f else index / (count - 1f)
            if (colorPreset == "Accent" && !animateColors) return accent
            val baseHue = when (colorPreset) {
                "Amber" -> 34f
                "Ocean" -> 184f
                "Violet" -> 248f
                "Accent" -> 218f
                else -> 185f
            }
            val hueSpan = if (colorPreset == "Spectrum") 155f else 24f
            val phase = if (animateColors) colorPhase else 0f
            val saturation = if (colorPreset == "Spectrum") 0.88f else 0.86f
            return Color.hsv((baseHue + fraction * hueSpan + phase) % 360f, saturation, 1f)
        }

        if (style == "Wave") {
            val path = Path()
            repeat(count) { index ->
                val x = if (count == 1) size.width / 2f else size.width * index / (count - 1f)
                val level = if (isPlaying) levels.getOrNull(index)?.coerceIn(0f, 1f) ?: 0.025f else 0.025f
                val y = centerY - (0.04f + level * 0.43f) * size.height
                if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(
                path = path,
                brush = Brush.horizontalGradient(List(count) { barColor(it).copy(alpha = 0.98f) }),
                style = Stroke(width = max(1.8.dp.toPx(), size.height * 0.055f))
            )
            return@Canvas
        }

        val gap = size.width * 0.025f
        val barWidth = ((size.width - gap * (count - 1)) / count).coerceAtLeast(1f)
        repeat(count) { index ->
            val level = if (isPlaying) levels.getOrNull(index)?.coerceIn(0f, 1f) ?: 0.035f else 0.035f
            val barHeight = (size.height * (0.10f + level * 0.86f)).coerceIn(2.dp.toPx(), size.height)
            val x = index * (barWidth + gap)
            val y = centerY - barHeight / 2f
            val color = barColor(index)

            if (style == "Dots") {
                val dotSize = min(barWidth, size.height * 0.16f).coerceAtLeast(2.dp.toPx())
                val step = dotSize * 1.55f
                val dotCount = max(1, (barHeight / step).toInt())
                repeat(dotCount) { dot ->
                    val dotY = centerY + (dotCount - 1) * step / 2f - dot * step - dotSize / 2f
                    drawRoundRect(
                        color.copy(alpha = 0.35f + level * 0.65f),
                        topLeft = Offset(x + (barWidth - dotSize) / 2f, dotY),
                        size = Size(dotSize, dotSize),
                        cornerRadius = CornerRadius(dotSize / 2f)
                    )
                }
            } else {
                drawRoundRect(
                    color.copy(alpha = 0.10f),
                    topLeft = Offset(x - barWidth * 0.30f, y - 3.dp.toPx()),
                    size = Size(barWidth * 1.60f, barHeight + 6.dp.toPx()),
                    cornerRadius = CornerRadius(barWidth)
                )
                drawRoundRect(
                    brush = Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = 0.88f),
                            color,
                            color.copy(alpha = 0.68f)
                        )
                    ),
                    topLeft = Offset(x, y),
                    size = Size(barWidth, barHeight),
                    cornerRadius = CornerRadius(barWidth)
                )
            }
        }
    }
}

@Composable
private fun FloatingSpectrumCanvas(
    levels: List<Float>,
    isPlaying: Boolean,
    style: String,
    colorPreset: String,
    accent: Color,
    colorPhase: Float,
    animateColors: Boolean,
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier) {
        val count = PlaybackBands
        val centerY = size.height * 0.53f
        val maxBarHeight = size.height * 0.40f
        val gap = size.width * 0.018f
        val barWidth = ((size.width - gap * (count - 1)) / count).coerceAtLeast(1f)

        fun barColor(index: Int): Color {
            val fraction = index / (count - 1f)
            if (colorPreset == "Accent" && !animateColors) return accent
            val baseHue = when (colorPreset) {
                "Amber" -> 34f
                "Ocean" -> 184f
                "Violet" -> 248f
                "Accent" -> 218f
                "White" -> 0f
                else -> 185f
            }
            val hueSpan = if (colorPreset == "Spectrum") 190f else 22f
            val phase = if (animateColors) colorPhase else 0f
            return if (colorPreset == "White") Color.White else
                Color.hsv((baseHue + fraction * hueSpan + phase) % 360f, 0.88f, 1f)
        }

        drawCircle(
            brush = Brush.radialGradient(
                listOf(accent.copy(alpha = 0.16f), accent.copy(alpha = 0.035f), Color.Transparent)
            ),
            radius = size.width * 0.48f,
            center = Offset(size.width / 2f, centerY)
        )
        drawLine(
            color = Color.White.copy(alpha = 0.12f),
            start = Offset(10.dp.toPx(), centerY),
            end = Offset(size.width - 10.dp.toPx(), centerY),
            strokeWidth = 1.dp.toPx()
        )

        if (style == "Wave") {
            val topPath = Path()
            val reflectionPath = Path()
            repeat(count) { index ->
                val x = 8.dp.toPx() + (size.width - 16.dp.toPx()) * index / (count - 1f)
                val level = if (isPlaying) levels.getOrNull(index)?.coerceIn(0f, 1f) ?: 0.02f else 0.025f
                val yTop = centerY - max(3.dp.toPx(), level * maxBarHeight)
                val yBottom = centerY + max(2.dp.toPx(), level * maxBarHeight * 0.48f)
                if (index == 0) {
                    topPath.moveTo(x, yTop)
                    reflectionPath.moveTo(x, yBottom)
                } else {
                    topPath.lineTo(x, yTop)
                    reflectionPath.lineTo(x, yBottom)
                }
            }
            val fillPath = Path().apply {
                addPath(topPath)
                lineTo(size.width - 8.dp.toPx(), centerY)
                lineTo(8.dp.toPx(), centerY)
                close()
            }
            drawPath(
                fillPath,
                brush = Brush.verticalGradient(
                    listOf(accent.copy(alpha = 0.24f), accent.copy(alpha = 0.025f), Color.Transparent)
                )
            )
            drawPath(
                topPath,
                brush = Brush.horizontalGradient(
                    List(count) { barColor(it).copy(alpha = 0.16f) }
                ),
                style = Stroke(
                    width = 8.dp.toPx(),
                    cap = androidx.compose.ui.graphics.StrokeCap.Round
                )
            )
            drawPath(
                topPath,
                brush = Brush.horizontalGradient(List(count) { barColor(it) }),
                style = Stroke(
                    width = 3.2.dp.toPx(),
                    cap = androidx.compose.ui.graphics.StrokeCap.Round
                )
            )
            drawPath(
                reflectionPath,
                brush = Brush.horizontalGradient(List(count) { barColor(it).copy(alpha = 0.25f) }),
                style = Stroke(width = 2.dp.toPx())
            )
            return@Canvas
        }

        repeat(count) { index ->
            val rawLevel = if (isPlaying) levels.getOrNull(index)?.coerceIn(0f, 1f) ?: 0.02f else 0.035f
            val level = (0.045f + rawLevel * 0.955f).coerceIn(0.045f, 1f)
            val barHeight = max(3.dp.toPx(), level * maxBarHeight)
            val x = index * (barWidth + gap)
            val color = barColor(index)
            if (style == "Dots") {
                val dot = (barWidth * 0.9f).coerceAtLeast(2.dp.toPx())
                val step = dot * 1.48f
                val dots = max(1, (barHeight / step).toInt())
                repeat(dots) { dotIndex ->
                    val dotY = centerY - dotIndex * step - dot / 2f
                    drawCircle(
                        color.copy(alpha = 0.30f + level * 0.62f),
                        radius = dot / 2f,
                        center = Offset(x + barWidth / 2f, dotY)
                    )
                    drawCircle(
                        color.copy(alpha = 0.13f),
                        radius = dot / 2f,
                        center = Offset(x + barWidth / 2f, centerY + 5.dp.toPx() + dotIndex * step * 0.52f)
                    )
                }
            } else {
                drawRoundRect(
                    color.copy(alpha = 0.07f),
                    topLeft = Offset(x - barWidth * 0.48f, centerY - barHeight - 9.dp.toPx()),
                    size = Size(barWidth * 1.96f, barHeight + 18.dp.toPx()),
                    cornerRadius = CornerRadius(barWidth)
                )
                drawRoundRect(
                    color.copy(alpha = 0.18f),
                    topLeft = Offset(x - barWidth * 0.22f, centerY - barHeight - 4.dp.toPx()),
                    size = Size(barWidth * 1.44f, barHeight + 8.dp.toPx()),
                    cornerRadius = CornerRadius(barWidth)
                )
                drawRoundRect(
                    brush = Brush.verticalGradient(
                        colors = listOf(Color.White.copy(alpha = 0.92f), color, color.copy(alpha = 0.72f))
                    ),
                    topLeft = Offset(x, centerY - barHeight),
                    size = Size(barWidth, barHeight),
                    cornerRadius = CornerRadius(barWidth / 2f)
                )
                // A softer, shorter reflection gives the same depth as the web card.
                drawRoundRect(
                    brush = Brush.verticalGradient(
                        colors = listOf(color.copy(alpha = 0.34f), color.copy(alpha = 0.02f))
                    ),
                    topLeft = Offset(x, centerY + 5.dp.toPx()),
                    size = Size(barWidth, barHeight * 0.48f),
                    cornerRadius = CornerRadius(barWidth / 2f)
                )
                if (style == "Bars") {
                    drawRoundRect(
                        color = Color.White.copy(alpha = 0.78f),
                        topLeft = Offset(x, centerY - barHeight - 3.dp.toPx()),
                        size = Size(barWidth, 2.dp.toPx()),
                        cornerRadius = CornerRadius(barWidth)
                    )
                }
            }
        }
    }
}

private fun formatVisualizerTime(timeMs: Int): String {
    val totalSeconds = timeMs.coerceAtLeast(0) / 1000
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format(Locale.US, "%d:%02d", minutes, seconds)
    }
}

private const val PlaybackBands = 24
