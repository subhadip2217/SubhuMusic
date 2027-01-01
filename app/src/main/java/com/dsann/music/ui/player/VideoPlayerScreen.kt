package com.dsann.music.ui.player

import android.view.Window
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.Player
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.dsann.music.R
import kotlinx.coroutines.delay
import java.util.Locale
import kotlin.math.roundToLong

/**
 * A dedicated video surface for the expanded player.
 *
 * The audio player remains the transport authority. This composable only observes the muted
 * preview player so its controls stay accurate while the preview is buffering or changing quality.
 * RESIZE_MODE_FIT is intentional: video must never be zoomed or cropped to fill a square artwork
 * slot. The surface uses the whole available screen and Media3 letterboxes unusual aspect ratios.
 */
@Composable
fun SubhuVideoPlayerScreen(
    player: Player?,
    title: String,
    qualityLabel: String?,
    qualityEnabled: Boolean,
    isAudioPlaying: Boolean,
    fallbackDurationMs: Long,
    window: Window?,
    onClose: () -> Unit,
    onPlayPause: () -> Unit,
    onSeek: (Int) -> Unit,
    onOpenQuality: () -> Unit,
    modifier: Modifier = Modifier
) {
    var immersive by remember { mutableStateOf(false) }
    var controlsVisible by remember { mutableStateOf(true) }
    var playbackState by remember(player) {
        mutableIntStateOf(player?.playbackState ?: Player.STATE_IDLE)
    }
    var videoPosition by remember(player) {
        mutableLongStateOf(player?.currentPosition?.coerceAtLeast(0L) ?: 0L)
    }
    var videoDuration by remember(player) {
        mutableLongStateOf(validVideoDuration(player?.duration))
    }
    var videoPlayWhenReady by remember(player) {
        mutableStateOf(player?.playWhenReady ?: isAudioPlaying)
    }

    BackHandler {
        if (immersive) {
            immersive = false
            controlsVisible = true
        } else {
            onClose()
        }
    }

    val insetsController = remember(window) {
        window?.let { WindowInsetsControllerCompat(it, it.decorView) }
    }
    DisposableEffect(immersive, insetsController) {
        if (immersive) {
            insetsController?.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            insetsController?.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            insetsController?.show(WindowInsetsCompat.Type.systemBars())
        }
        onDispose {
            // Leaving video mode or rotating the activity must never leave the system bars hidden.
            insetsController?.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                playbackState = state
                player?.let {
                    videoPosition = it.currentPosition.coerceAtLeast(0L)
                    videoDuration = validVideoDuration(it.duration)
                }
            }

            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                videoPlayWhenReady = playWhenReady
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                player?.let {
                    videoPlayWhenReady = it.playWhenReady
                    if (!isPlaying) videoPosition = it.currentPosition.coerceAtLeast(0L)
                }
            }
        }
        player?.addListener(listener)
        player?.let {
            playbackState = it.playbackState
            videoPosition = it.currentPosition.coerceAtLeast(0L)
            videoDuration = validVideoDuration(it.duration)
            videoPlayWhenReady = it.playWhenReady
        }
        onDispose { player?.removeListener(listener) }
    }

    // ExoPlayer does not emit a position callback on every frame. A small, lifecycle-aware ticker
    // keeps the seek bar smooth without collecting the primary player's position at the UI root.
    LaunchedEffect(player, videoPlayWhenReady) {
        while (videoPlayWhenReady) {
            player?.let {
                videoPosition = it.currentPosition.coerceAtLeast(0L)
                videoDuration = validVideoDuration(it.duration)
            }
            delay(250L)
        }
    }

    LaunchedEffect(immersive, controlsVisible) {
        if (immersive && controlsVisible) {
            delay(3_500L)
            controlsVisible = false
        }
    }

    val duration = videoDuration.takeIf { it > 0L } ?: fallbackDurationMs.coerceAtLeast(0L)
    val position = if (duration > 0L) videoPosition.coerceIn(0L, duration) else videoPosition
    val buffering = playbackState == Player.STATE_BUFFERING
    val transportPlaying = videoPlayWhenReady
    val showCenterControls = (immersive && controlsVisible) || (!immersive && (!transportPlaying || buffering || player == null))

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(Color(0xFF080B14), Color.Black)))
    ) {
        VideoSurface(
            player = player,
            immersive = immersive,
            onToggleControls = { controlsVisible = !controlsVisible },
            modifier = Modifier.fillMaxSize()
        )

        if (showCenterControls) {
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .size(72.dp)
                    .shadow(18.dp, CircleShape)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.58f))
                    .border(1.dp, Color.White.copy(alpha = 0.24f), CircleShape)
                    .clickable(enabled = !buffering && player != null, onClick = onPlayPause),
                contentAlignment = Alignment.Center
            ) {
                if (buffering || player == null) {
                    CircularProgressIndicator(
                        color = Color.White,
                        strokeWidth = 2.5.dp,
                        modifier = Modifier.size(30.dp)
                    )
                } else {
                    Icon(
                        imageVector = if (transportPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                        contentDescription = if (transportPlaying) "Pause video" else "Play video",
                        tint = Color.White,
                        modifier = Modifier.size(34.dp)
                    )
                }
            }
        }

        if (!immersive || controlsVisible) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .height(142.dp)
                    .background(
                        Brush.verticalGradient(
                            listOf(Color(0xB3000000), Color(0x66000000), Color.Transparent)
                        )
                    )
            )
            Row(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onClose) {
                    Icon(
                        imageVector = Icons.Filled.Close,
                        contentDescription = "Close video player",
                        tint = Color.White
                    )
                }
                Column(modifier = Modifier.weight(1f).padding(horizontal = 4.dp)) {
                    Text(
                        text = "NOW PLAYING  •  VIDEO",
                        color = Color(0xFFC4B5FD),
                        fontSize = 9.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.1.sp,
                        maxLines = 1
                    )
                    Text(
                        text = title,
                        color = Color.White,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    qualityLabel?.takeIf { it.isNotBlank() }?.let {
                        Text(
                            text = it,
                            color = Color.White.copy(alpha = 0.66f),
                            fontSize = 10.sp,
                            maxLines = 1
                        )
                    }
                }
                IconButton(
                    onClick = onOpenQuality,
                    enabled = qualityEnabled
                ) {
                    Icon(
                        imageVector = Icons.Filled.Settings,
                        contentDescription = "Choose video quality",
                        tint = Color.White
                    )
                }
                IconButton(onClick = {
                    immersive = !immersive
                    controlsVisible = true
                }) {
                    Icon(
                        imageVector = if (immersive) Icons.Filled.FullscreenExit else Icons.Filled.Fullscreen,
                        contentDescription = if (immersive) "Exit immersive fullscreen" else "Enter immersive fullscreen",
                        tint = Color.White
                    )
                }
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(164.dp)
                    .background(
                        Brush.verticalGradient(
                            listOf(Color.Transparent, Color(0x66000000), Color(0xB3000000))
                        )
                    )
            )
            VideoTransportControls(
                positionMs = position,
                durationMs = duration,
                isPlaying = transportPlaying,
                onPlayPause = onPlayPause,
                onSeek = { target ->
                    videoPosition = target.toLong().coerceAtLeast(0L)
                    onSeek(target)
                },
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 12.dp, vertical = 10.dp)
            )
        }
    }
}

@Composable
private fun VideoSurface(
    player: Player?,
    immersive: Boolean,
    onToggleControls: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .then(if (immersive) Modifier else Modifier.clip(RoundedCornerShape(20.dp)))
            .background(Color.Black)
    ) {
        AndroidView(
            factory = { viewContext ->
                (android.view.LayoutInflater.from(viewContext)
                    .inflate(R.layout.view_video_player, null) as PlayerView).apply {
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
                    keepScreenOn = true
                }
            },
            update = { playerView ->
                playerView.player = player
                playerView.useController = false
                playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            },
            modifier = Modifier.fillMaxSize()
        )
        if (immersive) {
            // Tapping the picture reveals the controls; tapping again hides them for a clean view.
            Box(Modifier.fillMaxSize().clickable(onClick = onToggleControls))
        }
    }
}

@Composable
private fun VideoTransportControls(
    positionMs: Long,
    durationMs: Long,
    isPlaying: Boolean,
    onPlayPause: () -> Unit,
    onSeek: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    var scrubPosition by remember { mutableFloatStateOf<Float?>(null) }
    val safeDuration = durationMs.coerceAtLeast(1L)
    val sliderMax = safeDuration.toFloat()
    val displayedPosition = (scrubPosition ?: positionMs.toFloat()).coerceIn(0f, sliderMax)

    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        IconButton(onClick = onPlayPause, modifier = Modifier.size(48.dp)) {
            Icon(
                imageVector = if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                contentDescription = if (isPlaying) "Pause" else "Play",
                tint = Color.White,
                modifier = Modifier.size(30.dp)
            )
        }
        Text(
            text = formatMediaTime(if (scrubPosition == null) positionMs else (scrubPosition!! / sliderMax * safeDuration).toLong()),
            color = Color.White.copy(alpha = 0.82f),
            fontSize = 11.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.width(42.dp)
        )
        Slider(
            value = displayedPosition,
            onValueChange = { scrubPosition = it },
            onValueChangeFinished = {
                val target = ((scrubPosition ?: displayedPosition) / sliderMax * safeDuration)
                    .roundToLong()
                    .coerceIn(0L, Int.MAX_VALUE.toLong())
                    .toInt()
                onSeek(target)
                scrubPosition = null
            },
            enabled = durationMs > 0L,
            valueRange = 0f..sliderMax,
            colors = SliderDefaults.colors(
                thumbColor = Color.White,
                activeTrackColor = Color(0xFFC4B5FD),
                inactiveTrackColor = Color.White.copy(alpha = 0.24f)
            ),
            modifier = Modifier.weight(1f).padding(horizontal = 5.dp)
        )
        Text(
            text = formatMediaTime(durationMs),
            color = Color.White.copy(alpha = 0.66f),
            fontSize = 11.sp,
            textAlign = TextAlign.End,
            modifier = Modifier.width(42.dp)
        )
    }
}

private fun validVideoDuration(value: Long?): Long =
    value?.takeIf { it > 0L } ?: 0L

private fun formatMediaTime(timeMs: Long): String {
    val totalSeconds = timeMs.coerceAtLeast(0L) / 1000L
    val hours = totalSeconds / 3600L
    val minutes = (totalSeconds % 3600L) / 60L
    val seconds = totalSeconds % 60L
    return if (hours > 0L) {
        String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format(Locale.US, "%d:%02d", minutes, seconds)
    }
}
