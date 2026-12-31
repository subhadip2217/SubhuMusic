package com.dsann.music.ui.player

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
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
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
 * Compact in-app visualizer trigger and draggable expanded card.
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
    currentPositionMs: Int,
    durationMs: Int,
    onSeek: (Int) -> Unit,
    onPrevious: () -> Unit,
    onPlayPause: () -> Unit,
    onNext: () -> Unit,
    sizeScale: Float = 1f,
    animateColors: Boolean = true,
    animationSpeed: Float = 1f,
    backgroundTint: Color? = null,
    modifier: Modifier = Modifier
) {
    var expanded by remember { mutableStateOf(false) }
    var dragOffsetX by remember { mutableFloatStateOf(0f) }
    var dragOffsetY by remember { mutableFloatStateOf(0f) }

    val accent = MaterialTheme.colorScheme.primary
    val safeScale = sizeScale.coerceIn(0.75f, 1.35f)
    val safeSpeed = animationSpeed.coerceIn(0.5f, 2f)
    val capsuleBackground by animateColorAsState(
        targetValue = backgroundTint?.copy(alpha = 0.94f) ?: Color(0xF20B0E18),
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
        val cardWidth = minOf(340.dp, (maxWidth - 24.dp).coerceAtLeast(0.dp))
        val density = LocalDensity.current
        val maxDragX = with(density) {
            (maxWidth - cardWidth - 24.dp).toPx().coerceAtLeast(0f)
        }
        // The card sits above the app's bottom controls. Keep its drag range inside
        // the visible activity even on short phones and in landscape orientation.
        val bottomCardPadding = if (maxHeight < 560.dp) 76.dp else 150.dp
        val maxDragY = with(density) {
            (maxHeight - 312.dp - bottomCardPadding - 8.dp).toPx().coerceAtLeast(0f)
        }

        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .statusBarsPadding()
                .padding(top = 8.dp)
                .widthIn(min = 184.dp * safeScale, max = 232.dp * safeScale)
                .height(48.dp * safeScale)
                .shadow(18.dp * safeScale, CircleShape)
                .clip(CircleShape)
                .background(
                    Brush.horizontalGradient(
                        listOf(
                            capsuleBackground.copy(alpha = 0.92f),
                            capsuleBackground.copy(alpha = 0.78f),
                            capsuleBackground.copy(alpha = 0.92f)
                        )
                    )
                )
                .border(1.dp, Color.White.copy(alpha = 0.12f), CircleShape)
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
            Surface(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 12.dp, bottom = bottomCardPadding)
                    .offset { IntOffset(dragOffsetX.roundToInt(), dragOffsetY.roundToInt()) }
                    .width(cardWidth)
                    .shadow(22.dp, RoundedCornerShape(22.dp))
                    .border(1.dp, Color.White.copy(alpha = 0.13f), RoundedCornerShape(22.dp)),
                shape = RoundedCornerShape(22.dp),
                color = Color(0xF20B0D17),
                tonalElevation = 8.dp,
                shadowElevation = 22.dp
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(
                            Brush.linearGradient(
                                listOf(Color(0xF21B1B2B), Color(0xF20A0B12))
                            )
                        )
                        .padding(horizontal = 13.dp, vertical = 12.dp),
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
                                color = accent,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 1.15.sp,
                                maxLines = 1
                            )
                            Text(
                                title,
                                color = Color.White,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                artist,
                                color = Color.White.copy(alpha = 0.62f),
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        IconButton(
                            onClick = { expanded = false },
                            modifier = Modifier.size(34.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Close,
                                contentDescription = "Close floating visualizer",
                                tint = Color.White.copy(alpha = 0.78f)
                            )
                        }
                    }

                    Spacer(Modifier.height(9.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(142.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(
                                        accent.copy(alpha = 0.17f),
                                        Color(0xFF10121D),
                                        Color(0xFF080A10)
                                    )
                                )
                            )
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
                    }

                    Spacer(Modifier.height(5.dp))
                    val safeDuration = durationMs.coerceAtLeast(0)
                    val progress = if (safeDuration > 0) {
                        (currentPositionMs.toFloat() / safeDuration.toFloat()).coerceIn(0f, 1f)
                    } else {
                        0f
                    }
                    Slider(
                        value = progress,
                        onValueChange = { fraction ->
                            if (safeDuration > 0) onSeek((fraction * safeDuration).roundToInt())
                        },
                        enabled = safeDuration > 0,
                        modifier = Modifier.fillMaxWidth().height(30.dp),
                        colors = SliderDefaults.colors(
                            thumbColor = Color.White,
                            activeTrackColor = accent,
                            inactiveTrackColor = Color.White.copy(alpha = 0.18f)
                        )
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            formatVisualizerTime(currentPositionMs),
                            color = Color.White.copy(alpha = 0.70f),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            formatVisualizerTime(durationMs),
                            color = Color.White.copy(alpha = 0.48f),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }

                    Spacer(Modifier.height(3.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.Center
                    ) {
                        IconButton(onClick = onPrevious, modifier = Modifier.size(42.dp)) {
                            Icon(
                                imageVector = Icons.Filled.SkipPrevious,
                                contentDescription = "Previous track",
                                tint = Color.White.copy(alpha = 0.88f),
                                modifier = Modifier.size(24.dp)
                            )
                        }
                        Spacer(Modifier.width(9.dp))
                        Surface(
                            modifier = Modifier.size(48.dp).clickable(onClick = onPlayPause),
                            shape = CircleShape,
                            color = Color.White
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                                    contentDescription = if (isPlaying) "Pause" else "Play",
                                    tint = Color(0xFF10131D),
                                    modifier = Modifier.size(28.dp)
                                )
                            }
                        }
                        Spacer(Modifier.width(9.dp))
                        IconButton(onClick = onNext, modifier = Modifier.size(42.dp)) {
                            Icon(
                                imageVector = Icons.Filled.SkipNext,
                                contentDescription = "Next track",
                                tint = Color.White.copy(alpha = 0.88f),
                                modifier = Modifier.size(24.dp)
                            )
                        }
                        Spacer(Modifier.weight(1f))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Box(
                                Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(if (isPlaying) Color(0xFF70DFA9) else Color.White.copy(alpha = 0.40f))
                            )
                            Text(
                                if (isPlaying) "LIVE" else "STANDBY",
                                color = if (isPlaying) Color(0xFF70DFA9) else Color.White.copy(alpha = 0.48f),
                                fontSize = 9.sp,
                                fontWeight = FontWeight.ExtraBold,
                                letterSpacing = 1.1.sp
                            )
                        }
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
                    color.copy(alpha = 0.18f),
                    topLeft = Offset(x - barWidth * 0.18f, y - 2.dp.toPx()),
                    size = Size(barWidth * 1.36f, barHeight + 4.dp.toPx()),
                    cornerRadius = CornerRadius(barWidth)
                )
                drawRoundRect(
                    color.copy(alpha = 0.98f),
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
            drawPath(
                topPath,
                brush = Brush.horizontalGradient(List(count) { barColor(it) }),
                style = Stroke(width = 3.2.dp.toPx())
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
