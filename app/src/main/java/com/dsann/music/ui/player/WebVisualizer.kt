package com.dsann.music.ui.player

import android.net.Uri
import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.ColorUtils
import coil.compose.AsyncImage
import com.dsann.music.R
import kotlin.comparisons.minOf
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Compose port of the SubhuMusic web player's visualizer (see `web/` on the
 * `web-player` branch): 24 logarithmic bars rising from a centre line with a
 * soft reflection below, white peak caps, a radial accent glow behind the
 * stage and a vertical white -> accent -> transparent gradient. The spectrum
 * data is the same decoded-PCM feed used by the mini top pill
 * ([com.dsann.music.service.PlaybackAudioVisualizer]) — no microphone is used.
 */
private const val WEB_VISUALIZER_BARS = 24

@Composable
fun WebAudioVisualizerCanvas(
    levels: List<Float>,
    isPlaying: Boolean,
    style: String,
    colorPreset: String,
    accentColor: Color,
    coverColor: Color? = null,
    modifier: Modifier = Modifier
) {
    val vizAccent = remember(colorPreset, accentColor, coverColor) {
        when (colorPreset) {
            "White" -> Color.White
            "Cover" -> coverColor ?: accentColor
            "Amber" -> Color.hsv(34f, 0.86f, 1f)
            "Ocean" -> Color.hsv(184f, 0.86f, 1f)
            "Violet" -> Color.hsv(248f, 0.86f, 1f)
            else -> accentColor
        }
    }
    val smoothed = remember { FloatArray(WEB_VISUALIZER_BARS) }
    val peaks = remember { FloatArray(WEB_VISUALIZER_BARS) }

    // ~30fps redraw loop, matching the web player's frame interval. Reading
    // the frame counter inside the Canvas draw block repaints without
    // recomposing the surrounding screen, and keeps the bars animating back
    // to idle when playback pauses.
    var frame by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        var lastFrameAt = 0L
        while (true) {
            withFrameMillis { millis ->
                if (millis - lastFrameAt >= 33L) {
                    lastFrameAt = millis
                    frame++
                }
            }
        }
    }

    Canvas(modifier = modifier) {
        val currentFrame = frame
        // Read once per draw so the draw phase subscribes to the frame state.
        if (currentFrame < 0) return@Canvas
        val w = size.width
        val h = size.height
        if (w <= 0f || h <= 0f) return@Canvas

        val centerY = h * 0.51f
        val maxBarHeight = h * 0.46f
        val count = WEB_VISUALIZER_BARS

        // Web parity smoothing: fast attack, gentle release, falling peaks.
        var sum = 0f
        repeat(count) { index ->
            val source = if (levels.isEmpty()) 0f else levels[index.coerceAtMost(levels.lastIndex)]
            val target = if (isPlaying) source.coerceIn(0f, 1f) else 0.018f
            val attack = if (target > smoothed[index]) 0.62f else 0.20f
            smoothed[index] += (target - smoothed[index]) * attack
            peaks[index] = max(smoothed[index], peaks[index] - 0.028f)
            sum += smoothed[index]
        }
        val average = sum / count

        // Radial accent glow behind the stage.
        drawRect(
            brush = Brush.radialGradient(
                colors = listOf(vizAccent.copy(alpha = 0.16f), Color.Transparent),
                center = Offset(w / 2f, centerY),
                radius = w * 0.62f
            )
        )

        val gradient = if (colorPreset == "Spectrum") {
            Brush.verticalGradient(
                colorStops = arrayOf(
                    0f to Color(0xFFFF729C),
                    0.25f to Color(0xFFFFC86B),
                    0.5f to Color(0xFF69D7AC),
                    0.75f to Color(0xFF63C9FF),
                    1f to Color(0xFFB99AFF)
                ),
                startY = centerY - maxBarHeight,
                endY = centerY + maxBarHeight
            )
        } else {
            Brush.verticalGradient(
                colors = listOf(
                    Color.White,
                    vizAccent,
                    vizAccent.copy(alpha = 0.78f),
                    vizAccent.copy(alpha = 0.16f)
                ),
                startY = centerY - maxBarHeight,
                endY = centerY + maxBarHeight
            )
        }

        val totalWidth = (w - 24.dp.toPx()).coerceAtLeast(0f)
        val left = (w - totalWidth) / 2f
        val gap = max(2.dp.toPx(), totalWidth / count * 0.24f)
        val barWidth = max(2.dp.toPx(), (totalWidth - gap * (count - 1)) / count)

        when (style) {
            "Wave" -> {
                val upper = Path()
                repeat(count) { index ->
                    val x = left + (totalWidth * index / (count - 1f))
                    val y = centerY - max(3.dp.toPx(), smoothed[index] * maxBarHeight)
                    if (index == 0) upper.moveTo(x, y) else upper.lineTo(x, y)
                }
                // Soft halo pass, then the bright core line (web shadowBlur equivalent).
                drawPath(
                    path = upper,
                    color = vizAccent.copy(alpha = 0.18f),
                    style = Stroke(width = 9.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                )
                drawPath(
                    path = upper,
                    brush = gradient,
                    style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                )
                val lower = Path()
                repeat(count) { index ->
                    val x = left + (totalWidth * index / (count - 1f))
                    val y = centerY + max(3.dp.toPx(), smoothed[index] * maxBarHeight * 0.72f)
                    if (index == 0) lower.moveTo(x, y) else lower.lineTo(x, y)
                }
                drawPath(
                    path = lower,
                    brush = gradient,
                    style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                )
            }

            "Ring" -> {
                val cx = w / 2f
                val cy = h / 2f
                val baseRadius = min(w, h) * 0.22f
                repeat(count) { index ->
                    val angle = (index / count.toFloat()) * 2f * Math.PI.toFloat() - Math.PI.toFloat() / 2f
                    val bar = max(3.dp.toPx(), smoothed[index] * maxBarHeight * 0.55f)
                    val start = Offset(cx + cos(angle) * baseRadius, cy + sin(angle) * baseRadius)
                    val end = Offset(
                        cx + cos(angle) * (baseRadius + bar),
                        cy + sin(angle) * (baseRadius + bar)
                    )
                    drawLine(
                        brush = gradient,
                        start = start,
                        end = end,
                        strokeWidth = max(3.dp.toPx(), barWidth * 0.64f),
                        cap = StrokeCap.Round
                    )
                }
                drawCircle(
                    color = vizAccent.copy(alpha = 0.16f),
                    radius = (baseRadius - 5.dp.toPx()).coerceAtLeast(0f),
                    center = Offset(cx, cy)
                )
            }

            "Pulse" -> {
                val center = Offset(w / 2f, h / 2f)
                val radius = min(w, h) * (0.14f + average * 0.25f)
                drawCircle(
                    color = vizAccent.copy(alpha = 0.20f),
                    radius = radius * 1.18f,
                    center = center
                )
                drawCircle(brush = gradient, radius = radius, center = center)
                drawCircle(
                    color = vizAccent.copy(alpha = 0.58f),
                    radius = radius + 10.dp.toPx() + average * 14.dp.toPx(),
                    center = center,
                    style = Stroke(width = 2.dp.toPx())
                )
            }

            "Dots" -> {
                repeat(count) { index ->
                    val x = left + index * (barWidth + gap)
                    val barHeight = max(4.dp.toPx(), smoothed[index] * maxBarHeight)
                    val dotSize = min(barWidth, h * 0.07f).coerceAtLeast(2.dp.toPx())
                    val step = dotSize * 1.55f
                    val dotCount = max(1, (barHeight / step).toInt())
                    repeat(dotCount) { dot ->
                        val y = centerY - dot * step - dotSize / 2f
                        drawRoundRect(
                            brush = gradient,
                            topLeft = Offset(x + (barWidth - dotSize) / 2f, y - dotSize / 2f),
                            size = Size(dotSize, dotSize),
                            cornerRadius = CornerRadius(dotSize / 2f)
                        )
                        drawRoundRect(
                            color = vizAccent.copy(alpha = 0.30f),
                            topLeft = Offset(x + (barWidth - dotSize) / 2f, centerY + 6.dp.toPx() + dot * step - dotSize / 2f),
                            size = Size(dotSize, dotSize),
                            cornerRadius = CornerRadius(dotSize / 2f)
                        )
                    }
                }
            }

            else -> {
                // "Bars" (with white peak caps) and "Glow" (halo behind each bar).
                drawRect(
                    color = vizAccent.copy(alpha = 0.25f),
                    topLeft = Offset(left, centerY),
                    size = Size(totalWidth, max(1.dp.toPx(), h * 0.006f))
                )
                repeat(count) { index ->
                    val x = left + index * (barWidth + gap)
                    val barHeight = max(4.dp.toPx(), smoothed[index] * maxBarHeight)
                    val radius = min(barWidth / 2f, 5.dp.toPx())
                    if (style == "Glow") {
                        drawRoundRect(
                            color = vizAccent.copy(alpha = 0.20f),
                            topLeft = Offset(x - barWidth * 0.25f, centerY - barHeight - 3.dp.toPx()),
                            size = Size(barWidth * 1.5f, barHeight + 6.dp.toPx()),
                            cornerRadius = CornerRadius(radius * 1.5f)
                        )
                    }
                    drawRoundRect(
                        brush = gradient,
                        topLeft = Offset(x, centerY - barHeight),
                        size = Size(barWidth, barHeight),
                        cornerRadius = CornerRadius(radius)
                    )
                    // Reflection below the centre line, as on the web visualizer.
                    drawRoundRect(
                        brush = gradient,
                        topLeft = Offset(x, centerY + 7.dp.toPx()),
                        size = Size(barWidth, max(3.dp.toPx(), barHeight * 0.66f)),
                        cornerRadius = CornerRadius(radius)
                    )
                    if (style == "Bars") {
                        val peakY = centerY - max(peaks[index] * maxBarHeight, 5.dp.toPx()) - 4.dp.toPx()
                        drawRect(
                            color = Color.White.copy(alpha = 0.72f),
                            topLeft = Offset(x, peakY),
                            size = Size(barWidth, 2.dp.toPx())
                        )
                    }
                }
            }
        }
    }
}

private fun formatVisualizerTime(milliseconds: Int): String {
    val totalSeconds = (milliseconds.coerceAtLeast(0) / 1000)
    val minutes = totalSeconds / 60
    val seconds = totalSeconds % 60
    return if (minutes >= 60) {
        "%d:%02d:%02d".format(minutes / 60, minutes % 60, seconds)
    } else {
        "%d:%02d".format(minutes, seconds)
    }
}

@Composable
private fun VisualizerArtwork(
    artworkUri: Uri?,
    size: Dp,
    accentColor: Color,
    shape: androidx.compose.ui.graphics.Shape
) {
    Box(
        modifier = Modifier
            .size(size)
            .clip(shape)
            .background(Brush.linearGradient(listOf(accentColor, Color(0xFF202B47)))),
        contentAlignment = Alignment.Center
    ) {
        if (artworkUri != null) {
            AsyncImage(
                model = artworkUri,
                contentDescription = null,
                modifier = Modifier.size(size).clip(shape)
            )
        } else {
            Text("♪", color = Color.White, fontSize = (size.value * 0.42f).toInt().coerceAtLeast(8).sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun VisualizerPlayPauseButton(
    isPlaying: Boolean,
    accentColor: Color,
    size: Dp,
    onClick: () -> Unit
) {
    val iconTint = if (ColorUtils.calculateLuminance(accentColor.toArgb()) > 0.6) {
        Color.Black
    } else {
        Color.White
    }
    Box(
        modifier = Modifier
            .size(size)
            .clip(CircleShape)
            .background(accentColor)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            painter = painterResource(id = if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play),
            contentDescription = if (isPlaying) "Pause" else "Play",
            tint = iconTint,
            modifier = Modifier.size(size * 0.55f)
        )
    }
}

@Composable
private fun VisualizerTransportControls(
    isPlaying: Boolean,
    accentColor: Color,
    onPreviousClick: () -> Unit,
    onPlayPauseClick: () -> Unit,
    onNextClick: () -> Unit,
    compact: Boolean = false,
    modifier: Modifier = Modifier
) {
    val sideIconSize = if (compact) 22.dp else 28.dp
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onPreviousClick, modifier = Modifier.size(if (compact) 40.dp else 48.dp)) {
            Icon(
                painter = painterResource(id = R.drawable.ic_skip_previous),
                contentDescription = "Previous track",
                tint = Color.White,
                modifier = Modifier.size(sideIconSize)
            )
        }
        Spacer(Modifier.width(10.dp))
        VisualizerPlayPauseButton(
            isPlaying = isPlaying,
            accentColor = accentColor,
            size = if (compact) 44.dp else 56.dp,
            onClick = onPlayPauseClick
        )
        Spacer(Modifier.width(10.dp))
        IconButton(onClick = onNextClick, modifier = Modifier.size(if (compact) 40.dp else 48.dp)) {
            Icon(
                painter = painterResource(id = R.drawable.ic_skip_next),
                contentDescription = "Next track",
                tint = Color.White,
                modifier = Modifier.size(sideIconSize)
            )
        }
    }
}

@Composable
private fun VisualizerSeekRow(
    currentPositionMs: Int,
    durationMs: Int,
    accentColor: Color,
    onSeekTo: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    var scrubPosition by remember { mutableStateOf<Float?>(null) }
    val durationFloat = durationMs.coerceAtLeast(0).toFloat()
    val positionFloat = currentPositionMs.coerceIn(0, durationMs.coerceAtLeast(0)).toFloat()
    Column(modifier = modifier.fillMaxWidth()) {
        Slider(
            value = scrubPosition ?: positionFloat,
            onValueChange = { scrubPosition = it },
            onValueChangeFinished = {
                scrubPosition?.let { onSeekTo(it.roundToInt()) }
                scrubPosition = null
            },
            valueRange = 0f..max(durationFloat, 1f),
            enabled = durationFloat > 0f,
            colors = SliderDefaults.colors(
                thumbColor = accentColor,
                activeTrackColor = accentColor,
                inactiveTrackColor = Color.White.copy(alpha = 0.25f)
            )
        )
        Row(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = formatVisualizerTime((scrubPosition ?: positionFloat).roundToInt()),
                color = Color.White.copy(alpha = 0.76f),
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium
            )
            Spacer(Modifier.weight(1f))
            Text(
                text = formatVisualizerTime(durationMs),
                color = Color.White.copy(alpha = 0.76f),
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium
            )
        }
    }
}

@Composable
private fun VisualizerLiveBadge(isPlaying: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(if (isPlaying) Color(0xFF58D99B) else Color.White.copy(alpha = 0.35f))
        )
        Spacer(Modifier.width(7.dp))
        Text(
            text = if (isPlaying) "LIVE AUDIO" else "STANDBY",
            color = if (isPlaying) Color(0xFF70DFA9) else Color.White.copy(alpha = 0.45f),
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.1.sp
        )
    }
}

/**
 * Full-screen web-style visualizer opened by tapping the mini top pill.
 * Mirrors the web player's visualizer box: spectrum header with a live dot,
 * the big canvas with a LOW/MID/HIGH foot, plus transport, seek and a
 * picture-in-picture button (the web visualizer's PiP entry point).
 */
@Composable
fun CinematicVisualizerSheet(
    title: String,
    artist: String,
    artworkUri: Uri?,
    levels: List<Float>,
    isPlaying: Boolean,
    visualizerStyle: String,
    visualizerColor: String,
    accentColor: Color,
    coverColor: Color?,
    currentPositionMs: Int,
    durationMs: Int,
    onSeekTo: (Int) -> Unit,
    onPlayPauseClick: () -> Unit,
    onPreviousClick: () -> Unit,
    onNextClick: () -> Unit,
    onClose: () -> Unit,
    onPictureInPictureClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    BackHandler { onClose() }
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF14141F), Color(0xFF06060B))
                )
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 10.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(if (isPlaying) Color(0xFF58D99B) else Color.White.copy(alpha = 0.35f))
                )
                Spacer(Modifier.width(9.dp))
                Text(
                    text = "AUDIO SPECTRUM",
                    color = Color.White.copy(alpha = 0.70f),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.6.sp
                )
                Spacer(Modifier.weight(1f))
                VisualizerLiveBadge(isPlaying = isPlaying)
                Spacer(Modifier.width(8.dp))
                Row(
                    modifier = Modifier
                        .clip(CircleShape)
                        .border(1.dp, accentColor.copy(alpha = 0.35f), CircleShape)
                        .background(accentColor.copy(alpha = 0.12f))
                        .clickable(onClick = onPictureInPictureClick)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_picture_in_picture),
                        contentDescription = "Picture in picture",
                        tint = accentColor,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "Picture in picture",
                        color = Color.White,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                IconButton(onClick = onClose) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_close),
                        contentDescription = "Close visualizer",
                        tint = Color.White.copy(alpha = 0.80f),
                        modifier = Modifier.size(24.dp)
                    )
                }
            }

            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                VisualizerArtwork(
                    artworkUri = artworkUri,
                    size = 54.dp,
                    accentColor = accentColor,
                    shape = RoundedCornerShape(16.dp)
                )
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = title,
                        color = Color.White,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = artist,
                        color = Color.White.copy(alpha = 0.62f),
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Spacer(Modifier.height(16.dp))
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .clip(RoundedCornerShape(18.dp))
                    .background(Color.Black.copy(alpha = 0.34f))
                    .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(18.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp)
            ) {
                WebAudioVisualizerCanvas(
                    levels = levels,
                    isPlaying = isPlaying,
                    style = visualizerStyle,
                    colorPreset = visualizerColor,
                    accentColor = accentColor,
                    coverColor = coverColor,
                    modifier = Modifier.fillMaxWidth().weight(1f)
                )
                Row(
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    listOf("LOW", "MID", "HIGH").forEach { label ->
                        Text(
                            text = label,
                            color = Color.White.copy(alpha = 0.45f),
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 1.8.sp
                        )
                    }
                }
            }

            Spacer(Modifier.height(14.dp))
            VisualizerSeekRow(
                currentPositionMs = currentPositionMs,
                durationMs = durationMs,
                accentColor = accentColor,
                onSeekTo = onSeekTo
            )
            Spacer(Modifier.height(10.dp))
            VisualizerTransportControls(
                isPlaying = isPlaying,
                accentColor = accentColor,
                onPreviousClick = onPreviousClick,
                onPlayPauseClick = onPlayPauseClick,
                onNextClick = onNextClick,
                modifier = Modifier.align(Alignment.CenterHorizontally)
            )
            Spacer(Modifier.height(10.dp))
            Text(
                text = "Press Home while this is open to shrink the visualizer into picture-in-picture.",
                color = Color.White.copy(alpha = 0.50f),
                fontSize = 11.sp,
                modifier = Modifier.align(Alignment.CenterHorizontally)
            )
        }
    }
}

/**
 * Compact visualizer shown inside the system picture-in-picture window.
 * Kept deliberately sparse (canvas, track line, transport) because PiP
 * windows are small; the system PiP menu also carries prev/play-pause/next
 * RemoteActions supplied by MainActivity.
 */
@Composable
fun PictureInPictureVisualizerContent(
    title: String,
    artist: String,
    artworkUri: Uri?,
    levels: List<Float>,
    isPlaying: Boolean,
    visualizerStyle: String,
    visualizerColor: String,
    accentColor: Color,
    coverColor: Color?,
    onPlayPauseClick: () -> Unit,
    onPreviousClick: () -> Unit,
    onNextClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF14141F), Color(0xFF06060B))
                )
            )
    ) {
        WebAudioVisualizerCanvas(
            levels = levels,
            isPlaying = isPlaying,
            style = visualizerStyle,
            colorPreset = visualizerColor,
            accentColor = accentColor,
            coverColor = coverColor,
            modifier = Modifier.fillMaxSize()
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(64.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Black.copy(alpha = 0.55f), Color.Transparent)
                    )
                )
        )
        Row(
            modifier = Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            VisualizerArtwork(
                artworkUri = artworkUri,
                size = 30.dp,
                accentColor = accentColor,
                shape = CircleShape
            )
            Spacer(Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = Color.White,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = artist,
                    color = Color.White.copy(alpha = 0.65f),
                    fontSize = 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            VisualizerLiveBadge(isPlaying = isPlaying)
        }
        VisualizerTransportControls(
            isPlaying = isPlaying,
            accentColor = accentColor,
            onPreviousClick = onPreviousClick,
            onPlayPauseClick = onPlayPauseClick,
            onNextClick = onNextClick,
            compact = true,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 6.dp)
        )
    }
}

/**
 * In-app floating visualizer card — the mobile fallback from the web player
 * for browsers/devices without a system PiP window. It floats over the app,
 * can be dragged anywhere by its header, and its PiP button retries a real
 * system picture-in-picture window wherever the device allows one.
 */
@Composable
fun FloatingVisualizerCard(
    title: String,
    artist: String,
    artworkUri: Uri?,
    levels: List<Float>,
    isPlaying: Boolean,
    visualizerStyle: String,
    visualizerColor: String,
    accentColor: Color,
    coverColor: Color?,
    currentPositionMs: Int,
    durationMs: Int,
    onSeekTo: (Int) -> Unit,
    onPlayPauseClick: () -> Unit,
    onPreviousClick: () -> Unit,
    onNextClick: () -> Unit,
    onClose: () -> Unit,
    onPictureInPictureClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    BoxWithConstraints(modifier = modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val cardWidthDp = minOf(maxWidth * 0.92f, 340.dp)
        val containerWidthPx = with(density) { maxWidth.toPx() }
        val containerHeightPx = with(density) { maxHeight.toPx() }
        val cardWidthPx = with(density) { cardWidthDp.toPx() }
        val canvasHeightDp = (cardWidthDp - 24.dp) * 9f / 16f
        val estimatedHeightDp = canvasHeightDp + 176.dp
        val estimatedHeightPx = with(density) { estimatedHeightDp.toPx() }
        val edgePaddingPx = with(density) { 12.dp.toPx() }

        var offsetX by remember {
            mutableFloatStateOf(
                (containerWidthPx - cardWidthPx - edgePaddingPx).coerceAtLeast(0f)
            )
        }
        var offsetY by remember {
            mutableFloatStateOf(
                (containerHeightPx - estimatedHeightPx - with(density) { 92.dp.toPx() }).coerceAtLeast(0f)
            )
        }
        var cardHeightPx by remember { mutableFloatStateOf(estimatedHeightPx) }

        // Keep the card on screen after rotation/resize changes the container.
        LaunchedEffect(containerWidthPx, containerHeightPx, cardWidthPx, cardHeightPx) {
            offsetX = offsetX.coerceIn(0f, (containerWidthPx - cardWidthPx).coerceAtLeast(0f))
            offsetY = offsetY.coerceIn(0f, (containerHeightPx - cardHeightPx).coerceAtLeast(0f))
        }

        Column(
            modifier = Modifier
                .offset { IntOffset(offsetX.roundToInt(), offsetY.roundToInt()) }
                .width(cardWidthDp)
                .onSizeChanged { cardHeightPx = it.height.toFloat() }
                .clip(RoundedCornerShape(18.dp))
                .background(
                    Brush.linearGradient(
                        listOf(Color(0xFF1A1A28), Color(0xFF08080E))
                    )
                )
                .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(18.dp))
                .padding(10.dp)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .pointerInput(containerWidthPx, containerHeightPx, cardWidthPx, cardHeightPx) {
                        detectDragGestures { change, dragAmount ->
                            change.consume()
                            val maxX = (containerWidthPx - cardWidthPx).coerceAtLeast(0f)
                            val maxY = (containerHeightPx - cardHeightPx).coerceAtLeast(0f)
                            offsetX = (offsetX + dragAmount.x).coerceIn(0f, maxX)
                            offsetY = (offsetY + dragAmount.y).coerceIn(0f, maxY)
                        }
                    }
                    .padding(bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = title,
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = artist,
                        color = Color.White.copy(alpha = 0.62f),
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                IconButton(
                    onClick = onPictureInPictureClick,
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_picture_in_picture),
                        contentDescription = "Open system picture-in-picture",
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(18.dp)
                    )
                }
                IconButton(onClick = onClose, modifier = Modifier.size(32.dp)) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_close),
                        contentDescription = "Close floating visualizer",
                        tint = Color.White.copy(alpha = 0.80f),
                        modifier = Modifier.size(18.dp)
                    )
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 9f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color.Black.copy(alpha = 0.40f))
            ) {
                WebAudioVisualizerCanvas(
                    levels = levels,
                    isPlaying = isPlaying,
                    style = visualizerStyle,
                    colorPreset = visualizerColor,
                    accentColor = accentColor,
                    coverColor = coverColor,
                    modifier = Modifier.fillMaxSize()
                )
            }

            VisualizerSeekRow(
                currentPositionMs = currentPositionMs,
                durationMs = durationMs,
                accentColor = accentColor,
                onSeekTo = onSeekTo,
                modifier = Modifier.padding(top = 4.dp)
            )
            VisualizerTransportControls(
                isPlaying = isPlaying,
                accentColor = accentColor,
                onPreviousClick = onPreviousClick,
                onPlayPauseClick = onPlayPauseClick,
                onNextClick = onNextClick,
                compact = true,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}
