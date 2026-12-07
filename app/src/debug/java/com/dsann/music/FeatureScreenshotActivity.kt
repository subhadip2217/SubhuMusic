package com.dsann.music

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.dsann.music.ui.player.LyricsTranslationActionDialog
import com.dsann.music.ui.player.SongRecognitionDialog
import com.dsann.music.ui.player.TopAudioVisualizerPill
import com.dsann.music.ui.theme.SpatialFlowTheme

/**
 * Debug-only screen used by the README screenshot workflow.
 *
 * It renders the same production Compose components with sample content.
 * This Activity is declared only in src/debug and is never packaged into releases.
 */
class FeatureScreenshotActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val screen = intent.getStringExtra("screen").orEmpty()
        setContent {
            SpatialFlowTheme(darkTheme = true) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(MaterialTheme.colorScheme.background),
                    contentAlignment = Alignment.Center
                ) {
                    when (screen) {
                        "recognizer" -> SongRecognitionDialog(
                            onDismiss = {},
                            onPlaySong = {}
                        )

                        "translation" -> LyricsTranslationActionDialog(
                            source = "A quiet road beneath the stars\nThe city lights are fading\nI keep the rhythm in my heart",
                            onTranslated = {},
                            onDismiss = {}
                        )

                        "visualizer" -> TopAudioVisualizerPill(
                            title = "Midnight Drive",
                            artist = "SubhuMusic Demo",
                            artworkUri = null,
                            levels = List(24) { index ->
                                (0.18f + ((index * 17) % 71) / 100f).coerceIn(0.1f, 0.95f)
                            },
                            isPlaying = true,
                            style = "Bars",
                            colorPreset = "Spectrum",
                            initiallyExpanded = true
                        )

                        else -> TopAudioVisualizerPill(
                            title = "Midnight Drive",
                            artist = "SubhuMusic Demo",
                            artworkUri = null,
                            levels = List(24) { index ->
                                (0.18f + ((index * 17) % 71) / 100f).coerceIn(0.1f, 0.95f)
                            },
                            isPlaying = true,
                            style = "Bars",
                            colorPreset = "Spectrum",
                            initiallyExpanded = true,
                            initiallyFullScreen = true
                        )
                    }
                }
            }
        }
    }
}
