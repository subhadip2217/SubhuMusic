package com.dsann.music.ui.player

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import com.dsann.music.data.features.RecognizedSong
import com.dsann.music.data.features.SongRecognitionService
import com.dsann.music.data.innertube.SearchItem
import com.dsann.music.data.innertube.YouTubeMusic
import com.dsann.music.model.SongItem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun SongRecognitionDialog(
    onDismiss: () -> Unit,
    onPlaySong: (SongItem) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isBusy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("Play music nearby, then start recognition.") }
    var result by remember { mutableStateOf<RecognizedSong?>(null) }
    var resolvedSong by remember { mutableStateOf<SongItem?>(null) }

    val startRecognition: () -> Unit = {
        if (!isBusy) {
            isBusy = true
            result = null
            resolvedSong = null
            status = "Starting microphone…"
            scope.launch {
                try {
                    val match = SongRecognitionService.recognize(context) { stage ->
                        status = stage
                    }
                    result = match
                    resolvedSong = match.youtubeVideoId?.takeIf { it.isNotBlank() }?.let { videoId ->
                        SongItem.createOnlineSong(
                            videoId, match.title, match.artist, "", 0L,
                            match.coverArtUrl, null, match.album
                        )
                    }
                    if (resolvedSong == null) {
                        status = "Searching the SubhuMusic catalogue…"
                        val query = "${match.title} ${match.artist}".trim()
                        val candidates = YouTubeMusic.search(query).getOrNull()?.items.orEmpty()
                        val firstSong = candidates.filterIsInstance<SearchItem.Song>().firstOrNull()
                        resolvedSong = firstSong?.song?.let { song ->
                            SongItem.createOnlineSong(
                                song.videoId, song.title, song.artist, "", song.durationMs,
                                song.thumbnailUrl, song.artistId, song.albumName
                            )
                        }
                    }
                    status = if (resolvedSong != null) {
                        "Song identified and matched in SubhuMusic."
                    } else {
                        "Song identified, but no playable catalogue match was found."
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    status = error.message ?: "Recognition failed. Try again."
                } finally {
                    isBusy = false
                }
            }
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) startRecognition()
        else status = "Microphone permission is needed only when you use song recognition."
    }

    val matchedSong = result
    val playableSong = resolvedSong

    AlertDialog(
        onDismissRequest = { if (!isBusy) onDismiss() },
        title = { Text("Song recognizer") },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    "SubhuMusic captures a short sample locally and sends an audio fingerprint for matching, not the raw recording.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                if (isBusy) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                        Text(status, style = MaterialTheme.typography.bodyMedium)
                    }
                } else {
                    Text(status, style = MaterialTheme.typography.bodyMedium)
                }
                if (matchedSong != null) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        if (!matchedSong.coverArtUrl.isNullOrBlank()) {
                            AsyncImage(
                                model = matchedSong.coverArtUrl,
                                contentDescription = "Recognized song artwork",
                                modifier = Modifier.size(76.dp)
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(matchedSong.title, style = MaterialTheme.typography.titleMedium)
                            Text(
                                matchedSong.artist,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            matchedSong.album?.takeIf { it.isNotBlank() }?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                    if (playableSong != null) {
                        Button(
                            onClick = {
                                onPlaySong(playableSong)
                                onDismiss()
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Play in SubhuMusic")
                        }
                    } else {
                        Text(
                            "The match was identified, but no direct YouTube Music video ID was returned.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    val externalUrl = matchedSong.shazamUrl ?: matchedSong.appleMusicUrl ?: matchedSong.spotifyUrl
                    if (!externalUrl.isNullOrBlank()) {
                        OutlinedButton(
                            onClick = {
                                runCatching {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(externalUrl)))
                                }.onFailure {
                                    status = "Could not open the external song link."
                                }
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Open song details")
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val granted = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                    if (granted) startRecognition()
                    else permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                },
                enabled = !isBusy
            ) {
                Text(if (matchedSong == null) "Start recognition" else "Try again")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isBusy) {
                Text("Close")
            }
        }
    )
}
