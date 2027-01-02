@file:Suppress("DEPRECATION")

package com.subhadip.subhumusic.service

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import android.util.Size
import androidx.annotation.OptIn
import androidx.annotation.RequiresApi
import androidx.core.graphics.scale
import androidx.core.net.toUri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.Cache
import androidx.media3.datasource.cache.CacheEvictor
import androidx.media3.datasource.cache.CacheSpan
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.subhadip.subhumusic.R
import com.subhadip.subhumusic.data.innertube.YouTubeMusic
import com.subhadip.subhumusic.ui.widget.SpatialFlowWidgetProvider
import com.subhadip.subhumusic.viewmodel.PlayerSharedViewModel
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.TreeSet
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.time.Duration.Companion.milliseconds
import android.media.AudioAttributes as LegacyAudioAttributes

@OptIn(UnstableApi::class)
data class CachedMediaMetadata(
    val title: String,
    val artist: String,
    val songId: String,
    val durationMs: Long = 0L,
    val videoId: String = "",
    val mimeType: String = ""
)

data class CachedAudioFacts(
    val cachedBytes: Long,
    val totalBytes: Long?,
    val mimeType: String?,
    val isComplete: Boolean
)

data class CurrentAudioFormatDetails(
    val bitrateBps: Int?,
    val sampleRateHz: Int?,
    val mimeType: String? = null,
    val durationMs: Long? = null,
    val albumTitle: String? = null
)

@AndroidEntryPoint
class AudioPlaybackService : MediaSessionService() {

    companion object {
        private const val TAG = "AudioPlaybackService"
        
        const val ACTION_PLAY = "com.subhadip.subhumusic.ACTION_PLAY"
        const val ACTION_PAUSE = "com.subhadip.subhumusic.ACTION_PAUSE"
        const val ACTION_PREVIOUS = "com.subhadip.subhumusic.ACTION_PREVIOUS"
        const val ACTION_NEXT = "com.subhadip.subhumusic.ACTION_NEXT"
        const val ACTION_TOGGLE_LOOP = "com.subhadip.subhumusic.ACTION_TOGGLE_LOOP"
        const val ACTION_CYCLE_PLAYBACK_MODE = "com.subhadip.subhumusic.ACTION_CYCLE_PLAYBACK_MODE"
        const val ACTION_TOGGLE_FAV = "com.subhadip.subhumusic.ACTION_TOGGLE_FAV"
        const val ACTION_WIDGET_FETCH_LYRICS = "com.subhadip.subhumusic.ACTION_WIDGET_FETCH_LYRICS"
        const val ACTION_WIDGET_REFRESH_STATE = "com.subhadip.subhumusic.ACTION_WIDGET_REFRESH_STATE"

        private const val PREFS_NAME = "AppSettings"
        private const val KEY_CROSSFADE_DURATION = "crossfade_duration"
        private const val KEY_AUDIO_FOCUS = "audio_focus"

        val CMD_TOGGLE_LOOP = SessionCommand(ACTION_TOGGLE_LOOP, Bundle.EMPTY)
        val CMD_CYCLE_PLAYBACK_MODE = SessionCommand(ACTION_CYCLE_PLAYBACK_MODE, Bundle.EMPTY)
        val CMD_TOGGLE_FAV = SessionCommand(ACTION_TOGGLE_FAV, Bundle.EMPTY)

        private const val KEY_MEDIA_CACHE_ENABLED = "media_cache_enabled"
        // Set the first time the listener opens video mode; from then on the current track's video
        // qualities are warmed in the background so the switch is instant.
        private const val KEY_VIDEO_PREWARM_ENABLED = "video_preview_prewarm_enabled"
        private const val KEY_MEDIA_CACHE_LIMIT_GB = "media_cache_limit_gb"
        private const val DEFAULT_MEDIA_CACHE_LIMIT_GB = 1
        private const val BYTES_PER_GB = 1024L * 1024L * 1024L

        // Do not let background full-track caching consume bandwidth needed by the live player.
        private const val CACHE_START_BUFFER_AHEAD_MS = 24_000L
        private const val CACHE_MIN_BUFFER_AHEAD_MS = 10_000L

        // Fast-start buffering. A tap should produce sound as soon as the first media segment
        // arrives instead of waiting for Media3's 2.5-second default; the forward buffer still
        // fills in the background, which is exactly how the YouTube Music client behaves.
        private const val START_BUFFER_MIN_MS = 15_000
        private const val START_BUFFER_MAX_MS = 60_000
        private const val START_BUFFER_FOR_PLAYBACK_MS = 400
        private const val START_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS = 400

        // Video previews need only a couple of frames before they can be displayed, and they are
        // always started against an audible audio track, so they can start sooner than audio.
        private const val VIDEO_START_BUFFER_MIN_MS = 6_000
        private const val VIDEO_START_BUFFER_MAX_MS = 45_000
        private const val VIDEO_START_BUFFER_FOR_PLAYBACK_MS = 300
        private const val VIDEO_START_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS = 800

        // Recover a remote song when Media3 stays buffering without making forward progress.
        // Stream resolution and re-resolution are now concurrent, so the watchdog can act sooner
        // without risking a recovery storm on a genuinely slow connection.
        private const val BUFFER_STALL_TIMEOUT_MS = 18_000L
        private const val BUFFER_STALL_NO_PROGRESS_MS = 10_000L
        private const val BUFFER_RECOVERY_COOLDOWN_MS = 30_000L
        private const val PREF_MEDIA_CACHE_METADATA = "media_cache_song_metadata"
        private const val CACHE_METADATA_ENTRY_PREFIX = "entry_"

        private var cache: SimpleCache? = null
        private var cacheEvictor: AdjustableCacheEvictor? = null

        // Reverse index over the media cache. A tap used to walk every cached span on disk (one
        // preference read and one database query per cache key) before it could even ask for a
        // stream URL. The index is built once in the background and kept current on writes, so a
        // cached track is found with two map lookups.
        private data class CacheKeyIndex(
            val bySongId: Map<String, List<String>>,
            val byVideoId: Map<String, List<String>>
        )

        @Volatile private var cacheKeyIndex: CacheKeyIndex? = null

        private fun buildCacheKeyIndex(context: Context, currentCache: SimpleCache): CacheKeyIndex {
            val appContext = context.applicationContext
            val bySongId = HashMap<String, MutableList<String>>()
            val byVideoId = HashMap<String, MutableList<String>>()
            for (key in currentCache.keys) {
                val metadata = getCachedMediaMetadata(appContext, key) ?: continue
                if (metadata.songId.isNotBlank()) {
                    bySongId.getOrPut(metadata.songId) { mutableListOf() }.add(key)
                }
                if (metadata.videoId.isNotBlank()) {
                    byVideoId.getOrPut(metadata.videoId) { mutableListOf() }.add(key)
                }
            }
            return CacheKeyIndex(bySongId, byVideoId)
        }

        /** Rebuilds the reverse index. Call from a background thread after cache initialization. */
        @Synchronized
        fun refreshCacheKeyIndex(context: Context) {
            val currentCache = getCache(context.applicationContext)
            cacheKeyIndex = buildCacheKeyIndex(context, currentCache)
        }

        @Synchronized
        private fun addToCacheKeyIndex(context: Context, cacheKey: String, songId: String, videoId: String) {
            val current = cacheKeyIndex ?: return
            val bySongId = HashMap(current.bySongId)
            val byVideoId = HashMap(current.byVideoId)
            if (songId.isNotBlank()) {
                bySongId[songId] = (bySongId[songId].orEmpty() + cacheKey).distinct()
            }
            if (videoId.isNotBlank()) {
                byVideoId[videoId] = (byVideoId[videoId].orEmpty() + cacheKey).distinct()
            }
            cacheKeyIndex = CacheKeyIndex(bySongId, byVideoId)
        }

        /** Cache keys that could hold this track, or null when the index is not ready yet. */
        private fun indexedKeysFor(
            currentCache: SimpleCache,
            songId: String,
            videoId: String?
        ): List<String>? {
            val index = cacheKeyIndex ?: return null
            val matched = LinkedHashSet<String>()
            if (songId.isNotBlank()) matched.addAll(index.bySongId[songId].orEmpty())
            if (!videoId.isNullOrBlank()) matched.addAll(index.byVideoId[videoId].orEmpty())
            if (matched.isEmpty()) return emptyList()
            // A cache key must still exist; evictions can race an index update.
            val existingKeys = currentCache.keys
            return matched.filter { key -> existingKeys.contains(key) }
        }

        @Synchronized
        fun getCache(context: Context): SimpleCache {
            cache?.let { return it }

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val enabled = prefs.getBoolean(KEY_MEDIA_CACHE_ENABLED, true)
            val limitBytes = prefs.getInt(KEY_MEDIA_CACHE_LIMIT_GB, DEFAULT_MEDIA_CACHE_LIMIT_GB)
                .coerceIn(1, 10).toLong() * BYTES_PER_GB
            val evictor = AdjustableCacheEvictor(enabled, limitBytes)
            val createdCache = SimpleCache(
                File(context.cacheDir, "media_cache"),
                evictor,
                StandaloneDatabaseProvider(context)
            )
            try {
                // SimpleCache already reports its loaded spans to the evictor during construction.
                // Configure limits without rescanning every cache key a second time.
                evictor.configure(createdCache, enabled, limitBytes)
                cacheEvictor = evictor
                cache = createdCache
                return createdCache
            } catch (error: Exception) {
                try {
                    createdCache.release()
                } catch (releaseError: Exception) {
                    Log.w(TAG, "Failed to release an incompletely initialized media cache", releaseError)
                }
                throw error
            }
        }

        @Synchronized
        fun updateMediaCacheSettings(context: Context) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val enabled = prefs.getBoolean(KEY_MEDIA_CACHE_ENABLED, true)
            val limitBytes = prefs.getInt(KEY_MEDIA_CACHE_LIMIT_GB, DEFAULT_MEDIA_CACHE_LIMIT_GB)
                .coerceIn(1, 10).toLong() * BYTES_PER_GB
            cache?.let { cacheEvictor?.configure(it, enabled, limitBytes) }
        }

        @Synchronized
        fun getMediaCacheSnapshot(context: Context): Pair<Long, List<Pair<String, Long>>> {
            val currentCache = getCache(context)
            val entries = currentCache.keys.map { key ->
                key to currentCache.getCachedSpans(key).map { it.length }.sum()
            }.filter { it.second > 0L }.sortedByDescending { it.second }
            return currentCache.cacheSpace to entries
        }

        /**
         * Finds a fully cached stream for a track without consulting the user's selected
         * format/bitrate. Returning the exact original URL preserves Media3's cache key, and
         * requiring the full content length prevents an offline tap from silently reaching
         * the network for missing byte ranges.
         */
        @JvmStatic
        @Synchronized
        fun getCachedPlaybackUri(
            context: Context,
            songId: String,
            videoId: String? = null,
            requireComplete: Boolean = true
        ): Uri? {
            val currentCache = getCache(context.applicationContext)
            val keys: Collection<String> =
                indexedKeysFor(currentCache, songId, videoId) ?: currentCache.keys
            if (keys.isEmpty()) return null
            val candidates = keys.mapNotNull { key ->
                val metadata = getCachedMediaMetadata(context, key) ?: return@mapNotNull null
                val matchesSong = songId.isNotBlank() && metadata.songId == songId
                val matchesVideo = !videoId.isNullOrBlank() && metadata.videoId == videoId
                if (!matchesSong && !matchesVideo) return@mapNotNull null

                val contentMetadata = currentCache.getContentMetadata(key)
                val contentLength = androidx.media3.datasource.cache.ContentMetadata
                    .getContentLength(contentMetadata)
                val fullyCached = contentLength > 0L &&
                    currentCache.isCached(key, 0L, contentLength)
                if (requireComplete && !fullyCached) return@mapNotNull null

                val uri = Uri.parse(key)
                if (uri.scheme != "http" && uri.scheme != "https") return@mapNotNull null
                val cachedBytes = currentCache.getCachedSpans(key).sumOf { it.length }
                if (cachedBytes <= 0L) return@mapNotNull null
                Triple(key, cachedBytes, fullyCached)
            }
            // Prefer a completely cached version over a larger partial copy at another quality.
            val completeCandidates = candidates.filter { it.third }
            val preferredCandidates = completeCandidates.ifEmpty { candidates }
            return preferredCandidates.maxByOrNull { it.second }?.first?.let { Uri.parse(it) }
        }

        /** Returns cached byte count and detected format for the current track. */
        @JvmStatic
        @Synchronized
        fun getCachedAudioFacts(
            context: Context,
            songId: String,
            videoId: String? = null,
            streamUri: String? = null
        ): CachedAudioFacts? {
            val currentCache = getCache(context.applicationContext)
            val candidates = currentCache.keys.mapNotNull { key ->
                val metadata = getCachedMediaMetadata(context, key)
                val isExactUri = !streamUri.isNullOrBlank() && key == streamUri
                val matchesMetadata = metadata != null && (
                    (songId.isNotBlank() && metadata.songId == songId) ||
                    (!videoId.isNullOrBlank() && metadata.videoId == videoId)
                )
                if (!matchesMetadata && !isExactUri) return@mapNotNull null

                val spans = currentCache.getCachedSpans(key)
                val cachedBytes = spans.sumOf { it.length }
                if (cachedBytes <= 0L) return@mapNotNull null
                val contentLength = androidx.media3.datasource.cache.ContentMetadata
                    .getContentLength(currentCache.getContentMetadata(key))
                    .takeIf { it > 0L }
                val complete = contentLength != null &&
                    currentCache.isCached(key, 0L, contentLength)
                CachedAudioFacts(
                    cachedBytes = cachedBytes,
                    totalBytes = contentLength,
                    mimeType = metadata?.mimeType?.takeIf { it.isNotBlank() },
                    isComplete = complete
                ) to isExactUri
            }
            // The currently playing cache key is authoritative. Otherwise prefer complete
            // variants, then the largest cached byte range as a best-effort fallback.
            val exactCandidates = candidates.filter { it.second }
            if (exactCandidates.isNotEmpty()) {
                return exactCandidates.maxByOrNull { it.first.cachedBytes }?.first
            }
            val completeCandidates = candidates.filter { it.first.isComplete }
            return completeCandidates.ifEmpty { candidates }
                .maxByOrNull { it.first.totalBytes ?: it.first.cachedBytes }?.first
        }

        /**
         * Associates the opaque Media3 cache key (typically a signed stream URL) with safe display
         * metadata. Only a SHA-256 digest is used as the preference key; signed URLs are not stored
         * in the metadata preference file.
         */
        @Synchronized
        fun rememberMediaCacheMetadata(
            context: Context,
            cacheKey: String,
            title: String,
            artist: String,
            songId: String = "",
            durationMs: Long = 0L,
            videoId: String = "",
            mimeType: String = ""
        ) {
            if (cacheKey.isBlank() || title.isBlank()) return
            val digestKey = cacheMetadataEntryKey(cacheKey)
            // Keep the video ID when a cache playlist later reopens a track using its direct
            // cached URL (that offline queue intentionally has no online resolver ID).
            val previousMetadata = getCachedMediaMetadata(context, cacheKey)
            val resolvedVideoId = videoId.ifBlank { previousMetadata?.videoId.orEmpty() }
            val payload = org.json.JSONObject()
                .put("title", title)
                .put("artist", artist)
                .put("songId", songId)
                .put("durationMs", durationMs)
                .put("videoId", resolvedVideoId)
                .put("mimeType", mimeType.ifBlank { previousMetadata?.mimeType.orEmpty() })
                .toString()
            context.getSharedPreferences(PREF_MEDIA_CACHE_METADATA, Context.MODE_PRIVATE)
                .edit().putString(digestKey, payload).apply()
            // Keep the reverse index in step so the next tap does not have to scan the cache.
            addToCacheKeyIndex(context, cacheKey, songId, resolvedVideoId)
        }

        @JvmStatic
        fun getCachedMediaMetadata(context: Context, cacheKey: String): CachedMediaMetadata? {
            val stored = context.getSharedPreferences(PREF_MEDIA_CACHE_METADATA, Context.MODE_PRIVATE)
                .getString(cacheMetadataEntryKey(cacheKey), null) ?: return null
            return try {
                val json = org.json.JSONObject(stored)
                val title = json.optString("title", "").trim()
                if (title.isEmpty()) return null
                CachedMediaMetadata(
                    title = title,
                    artist = json.optString("artist", "").trim(),
                    songId = json.optString("songId", ""),
                    durationMs = json.optLong("durationMs", 0L),
                    videoId = json.optString("videoId", ""),
                    mimeType = json.optString("mimeType", "")
                )
            } catch (_: Exception) {
                null
            }
        }

        @JvmStatic
        fun getCachedMediaArtworkFile(context: Context, songId: String): File {
            val directory = File(context.cacheDir, "media_artwork")
            return File(directory, cacheMetadataEntryKey("artwork:" + songId) + ".jpg")
        }

        @JvmStatic
        fun storeCachedMediaArtwork(context: Context, songId: String, bitmap: Bitmap): Boolean {
            if (songId.isBlank()) return false
            val file = getCachedMediaArtworkFile(context, songId)
            val directory = file.parentFile ?: return false
            if (!directory.exists() && !directory.mkdirs()) return false
            return try {
                val written = java.io.FileOutputStream(file).use { output ->
                    bitmap.compress(Bitmap.CompressFormat.JPEG, 90, output)
                }
                if (written && file.isFile && file.length() > 0L) true
                else {
                    file.delete()
                    false
                }
            } catch (error: Exception) {
                Log.w(TAG, "Unable to persist cached artwork", error)
                false
            }
        }

        private fun cacheMetadataEntryKey(cacheKey: String): String {
            val bytes = java.security.MessageDigest.getInstance("SHA-256")
                .digest(cacheKey.toByteArray(Charsets.UTF_8))
            val hex = "0123456789abcdef"
            val out = StringBuilder(bytes.size * 2)
            bytes.forEach { value ->
                val unsigned = value.toInt() and 0xff
                out.append(hex[unsigned ushr 4]).append(hex[unsigned and 0x0f])
            }
            return CACHE_METADATA_ENTRY_PREFIX + out.toString()
        }

        /**
         * Removes all cached stream variants belonging to one song without affecting other songs.
         * The exact cache URI is also matched so entries with missing metadata can still be removed.
         */
        @JvmStatic
        @Synchronized
        fun removeMediaCacheForSong(
            context: Context,
            songId: String,
            videoId: String = "",
            cacheUri: String = ""
        ): Int {
            val appContext = context.applicationContext
            val currentCache = getCache(appContext)
            val metadataPrefs = appContext.getSharedPreferences(
                PREF_MEDIA_CACHE_METADATA,
                Context.MODE_PRIVATE
            )
            val metadataEditor = metadataPrefs.edit()
            var removedResources = 0

            currentCache.keys.toList().forEach { key ->
                val metadata = getCachedMediaMetadata(appContext, key)
                val matchesSong = songId.isNotBlank() && metadata?.songId == songId
                val matchesVideo = videoId.isNotBlank() && metadata?.videoId == videoId
                val matchesExactUri = cacheUri.isNotBlank() && key == cacheUri
                if (!matchesSong && !matchesVideo && !matchesExactUri) return@forEach

                try {
                    currentCache.removeResource(key)
                    metadataEditor.remove(cacheMetadataEntryKey(key))
                    removedResources++
                } catch (error: Exception) {
                    Log.w(TAG, "Could not remove cached resource for song $songId", error)
                }
            }

            metadataEditor.apply()
            if (songId.isNotBlank()) {
                getCachedMediaArtworkFile(appContext, songId).delete()
            }
            cacheEvictor?.refresh(currentCache)
            // Entries just disappeared, so the reverse index has to be rebuilt once here rather
            // than being discovered as stale by the next tap.
            runCatching { refreshCacheKeyIndex(appContext) }
            return removedResources
        }

        /**
         * Removes only the supplied stream URLs. Temporary video cleanup must not remove
         * normal audio cache variants or the track's saved artwork.
         */
        @JvmStatic
        @Synchronized
        fun removeMediaCacheResources(context: Context, cacheUris: Set<String>): Int {
            if (cacheUris.isEmpty()) return 0
            val appContext = context.applicationContext
            val currentCache = getCache(appContext)
            val cachedKeys = currentCache.keys
            val metadataEditor = appContext.getSharedPreferences(
                PREF_MEDIA_CACHE_METADATA,
                Context.MODE_PRIVATE
            ).edit()
            var removedResources = 0

            cacheUris.asSequence()
                .filter { it.isNotBlank() }
                .distinct()
                .forEach { key ->
                    if (key !in cachedKeys) {
                        metadataEditor.remove(cacheMetadataEntryKey(key))
                        return@forEach
                    }
                    try {
                        currentCache.removeResource(key)
                        metadataEditor.remove(cacheMetadataEntryKey(key))
                        removedResources++
                    } catch (error: Exception) {
                        Log.w(TAG, "Could not remove ended video stream cache", error)
                    }
                }

            metadataEditor.apply()
            // SimpleCache reports each removed span to AdjustableCacheEvictor.onSpanRemoved.
            // Avoid refresh(), which would rescan every cache key on disk.
            runCatching { refreshCacheKeyIndex(appContext) }
            return removedResources
        }

        @Synchronized
        fun clearMediaCache(context: Context) {
            context.getSharedPreferences(PREF_MEDIA_CACHE_METADATA, Context.MODE_PRIVATE).edit().clear().apply()
            File(context.cacheDir, "media_artwork").deleteRecursively()
            val currentCache = cache
            if (currentCache == null) {
                File(context.cacheDir, "media_cache").deleteRecursively()
                return
            }
            currentCache.keys.toList().forEach { key ->
                try { currentCache.removeResource(key) }
                catch (error: Exception) { Log.w(TAG, "Could not clear one cached resource", error) }
            }
            cacheEvictor?.refresh(currentCache)
            runCatching { refreshCacheKeyIndex(context) }
        }
    }

    private val binder: IBinder = LocalBinder()
    private val serviceScope = MainScope()
    internal lateinit var player: ExoPlayer

    // Service callbacks must return quickly on older devices. Disk-cache initialization is
    // performed on IO before ExoPlayer is built; local UI binding remains available meanwhile.
    private var isPlayerInitialized = false
    private val playerReadyCallbacks = mutableListOf<() -> Unit>()
    private var pendingViewModel: PlayerSharedViewModel? = null
    private val pendingServiceActions = mutableListOf<String>()
    private var pendingPlaybackRequest: PendingPlaybackRequest? = null
    private var pendingSeekToPosition: Long? = null

    private data class PendingPlaybackRequest(
        val uri: Uri,
        val startPosition: Long,
        val autoPlay: Boolean
    )
    private var mediaSession: MediaSession? = null
    private var viewModel: PlayerSharedViewModel? = null
    private var widgetLyricsObserverJob: Job? = null
    private lateinit var handler: Handler
    private lateinit var progressUpdateRunnable: Runnable

    private var currentSourceUri: Uri? = null
    private var originalSourceUri: Uri? = null
    private var isNextSongPreCached = false

    // Complete the active remote track in SimpleCache, not just ExoPlayer's short playback buffer.
    private var fullTrackCacheJob: Job? = null
    @Volatile private var fullTrackCacheKey: String? = null
    @Volatile private var activeFullTrackCacheWriter: CacheWriter? = null
    private var cacheAssetsSongId: Long? = null
    @Volatile private var activeVideoCacheVideoId: String? = null
    @Volatile private var activeVideoCacheUris: Set<String> = emptySet()
    private var currentSongName = "SubhuMusic"
    private var currentAlbumArt: Bitmap? = null
    private var currentAlbumArtSongId: String? = null
    private var artworkRequestGeneration: Long = 0L
    private var lastWidgetProgressUpdateAtMs: Long = 0L
    private var lastPositionPersistedAtMs: Long = 0L
    private var lastTelemetryUpdateAtMs: Long = 0L
    private var shouldAutoPlay = false
    private var pendingSeekPos: Long = -1
    
    // Instant cancellation of stale stream resolutions — prevents race conditions on rapid clicks
    private var resolveJob: Job? = null
    // Track the unique song ID that the current resolution is targeting
    private var resolveTargetSongId: String? = null
    private var lastPlaybackRecoveryVideoId: String? = null
    private var failedStreamVideoId: String? = null
    private var forceWebRemixOnNextResolveVideoId: String? = null
    private var forceCompatibleFallbackOnNextResolveVideoId: String? = null
    private var playbackRecoveryStage = 0
    private var isRecoveringPlaybackError = false
    // One free in-place reopen per track, so a transient network error does not immediately cost
    // the listener a full re-resolution onto another stream.
    private var quickStreamRetryVideoId: String? = null
    private var isResolvingVideoMode = false

    // Buffer health is sampled on the main playback heartbeat and shared with the cache worker.
    @Volatile private var playbackBufferAheadMs = 0L
    @Volatile private var playbackNeedsPriority = false
    @Volatile private var cachePausedForPlaybackKey: String? = null
    private var bufferingStartedAtMs = 0L
    private var lastBufferProgressAtMs = 0L
    private var lastObservedBufferedPositionMs = 0L
    private var lastBufferRecoveryAtMs = 0L
    private var bufferingRecoveryPending = false

    private lateinit var telemetryManager: com.subhadip.subhumusic.data.innertube.YouTubeTelemetryManager

    private var audioManager: AudioManager? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var isPausedByFocusLoss = false
    private var audioFocusEnabled = true

    private val streamHttpClient: okhttp3.OkHttpClient by lazy {
        // A wedged CDN socket used to sit on the read timeout for a full minute, which is what the
        // listener experienced as "the song just stopped". Reporting a dead read within 20 seconds
        // lets the playback recovery paths below act while the buffered audio is still playing out.
        com.subhadip.subhumusic.data.innertube.InnerTubeClient.httpClient.newBuilder()
            .connectTimeout(10, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
            .addInterceptor(com.subhadip.subhumusic.data.stream.YouTubeStreamInterceptor())
            .build()
    }


    private var crossfadeDurationMs = 0
    private var isCrossfading = false
    private var crossfadeNextSongStarted = false
    private var nextPlayer: ExoPlayer? = null
    
    private var currentBaseVolume = 1.0f

    private var prefListener: SharedPreferences.OnSharedPreferenceChangeListener? = null

    private var crossfadeAnimator: android.animation.ValueAnimator? = null

    // Video preview runs on its own muted player. The main ExoPlayer remains the audio source
    // and continues uninterrupted while a video URL resolves or its first frames buffer.
    private var videoPlayer: ExoPlayer? = null
    private var activeVideoPlayerSongId: Long? = null
    private var lastVideoSeekAtMs = 0L
    private var videoPrewarmVideoId: String? = null

    private val videoSyncRunnable = object : Runnable {
        override fun run() {
            val preview = videoPlayer ?: return
            if (!isPlayerInitialized || viewModel?.isVideoMode?.value != true) {
                handler.removeCallbacks(this)
                return
            }
            if (preview.playbackState == Player.STATE_READY) {
                val audioPosition = player.currentPosition.coerceAtLeast(0L)
                val driftMs = kotlin.math.abs(preview.currentPosition - audioPosition)
                // Let the video run freely between corrections. A cooldown prevents the old
                // every-700ms seek loop from repeatedly flushing the decoder and causing stutter.
                val now = System.currentTimeMillis()
                if (driftMs > 1_500L && now - lastVideoSeekAtMs > 2_500L) {
                    preview.seekTo(audioPosition)
                    lastVideoSeekAtMs = now
                }
                syncVideoPlayerPlaybackState()
            }
            handler.postDelayed(this, 700L)
        }
    }

    private val videoPlayerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_BUFFERING) {
                viewModel?.setLoading(true)
            } else if (state == Player.STATE_READY) {
                val preview = videoPlayer ?: return
                // The audio track has continued during video buffering. Join it at the current
                // timestamp, but avoid a redundant seek when both players are already aligned.
                val audioPosition = player.currentPosition.coerceAtLeast(0L)
                if (kotlin.math.abs(preview.currentPosition - audioPosition) > 250L) {
                    preview.seekTo(audioPosition)
                    lastVideoSeekAtMs = System.currentTimeMillis()
                }
                syncVideoPlayerPlaybackState()
                viewModel?.setLoading(false)
                handler.removeCallbacks(videoSyncRunnable)
                handler.post(videoSyncRunnable)
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            val failedSongId = activeVideoPlayerSongId
            Log.w(TAG, "Video preview failed; keeping audio playback active", error)
            handler.post {
                if (videoPlayer != null && activeVideoPlayerSongId == failedSongId) {
                    releaseVideoPlayer()
                    viewModel?.setVideoModeState(false)
                    viewModel?.setLoading(false)
                    com.subhadip.subhumusic.ui.SnackbarController.showMessage(
                        "Video could not be loaded. Audio playback is still available."
                    )
                }
            }
        }
    }

    private fun syncVideoPlayerPlaybackState() {
        val preview = videoPlayer ?: return
        if (viewModel?.isVideoMode?.value != true) return
        // Follow app-wide playback speed while the audio player remains the source of truth.
        // Avoid assigning an unchanged parameter object on every sync tick.
        if (preview.playbackParameters != player.playbackParameters) {
            preview.playbackParameters = player.playbackParameters
        }
        val audioWantsPlayback = player.playWhenReady && player.playbackState != Player.STATE_ENDED
        if (audioWantsPlayback && !preview.playWhenReady) {
            preview.play()
        } else if (!audioWantsPlayback && preview.playWhenReady) {
            preview.pause()
        }
    }

    private fun getOrCreateVideoPlayer(): ExoPlayer {
        videoPlayer?.let { return it }
        val loadControl = androidx.media3.exoplayer.DefaultLoadControl.Builder()
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBufferDurationsMs(
                /* minBufferMs = */ VIDEO_START_BUFFER_MIN_MS,
                /* maxBufferMs = */ VIDEO_START_BUFFER_MAX_MS,
                /* bufferForPlaybackMs = */ VIDEO_START_BUFFER_FOR_PLAYBACK_MS,
                /* bufferForPlaybackAfterRebufferMs = */ VIDEO_START_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS
            )
            .build()
        val sourceFactory = androidx.media3.exoplayer.source.DefaultMediaSourceFactory(
            createCacheDataSourceFactory(applicationContext)
        )
        val created = ExoPlayer.Builder(this)
            .setRenderersFactory(
                androidx.media3.exoplayer.DefaultRenderersFactory(this).setEnableDecoderFallback(true)
            )
            .setMediaSourceFactory(sourceFactory)
            .setLoadControl(loadControl)
            .build()
        created.volume = 0f
        // Muxed sources may contain audio, but the primary player already supplies it.
        // Disable the preview player's audio renderer to avoid duplicate decoding/bandwidth.
        created.trackSelectionParameters = created.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true)
            .build()
        created.addListener(videoPlayerListener)
        videoPlayer = created
        return created
    }

    private fun releaseVideoPlayer() {
        if (::handler.isInitialized) handler.removeCallbacks(videoSyncRunnable)
        videoPlayer?.let { preview ->
            preview.removeListener(videoPlayerListener)
            preview.release()
        }
        videoPlayer = null
        activeVideoPlayerSongId = null
        lastVideoSeekAtMs = 0L
    }

    private val mainPlayerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            viewModel?.postIsPlaying(isPlaying)
            PlaybackAudioVisualizer.setPlaying(isPlaying)
            telemetryManager.onPlaybackStateChanged(isPlaying)
            playbackNeedsPriority = isPlaying || player.playWhenReady &&
                player.playbackState == Player.STATE_BUFFERING
            val bufferingForPlayback = player.playWhenReady &&
                player.playbackState == Player.STATE_BUFFERING
            if (isPlaying || bufferingForPlayback) {
                // Keep the heartbeat alive during buffering; it drives stalled-stream recovery.
                handler.removeCallbacks(progressUpdateRunnable)
                handler.post(progressUpdateRunnable)
            } else {
                handler.removeCallbacks(progressUpdateRunnable)
            }
            updateWidgetState(isPlaying)
            syncVideoPlayerPlaybackState()
            if (isPlaying) {
                ensureCurrentTrackCacheAssets()
                startCurrentTrackCache()
                scheduleVideoPrewarm()
            }
        }

        override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) {
            viewModel?.let { vm ->
                if (vm.isShuffleEnabled.value != shuffleModeEnabled) {
                    vm.setShuffleEnabled(shuffleModeEnabled)
                }
            }
        }

        @RequiresApi(Build.VERSION_CODES.O)
        override fun onPlaybackStateChanged(state: Int) {
            Log.d(TAG, "Player state=${state} ready=${state == Player.STATE_READY} playWhenReady=${player.playWhenReady} uri=${player.currentMediaItem?.localConfiguration?.uri}")
            val isPlayingState = player.playWhenReady && state == Player.STATE_READY
            viewModel?.postIsPlaying(isPlayingState)

            if (state == Player.STATE_BUFFERING) {
                // Arm the watchdog from the state callback itself; callback order relative to
                // onIsPlayingChanged(false) differs across Media3 transitions.
                handler.removeCallbacks(progressUpdateRunnable)
                handler.post(progressUpdateRunnable)
                viewModel?.setLoading(true)
                playbackNeedsPriority = player.playWhenReady
                val now = System.currentTimeMillis()
                if (bufferingStartedAtMs == 0L) {
                    bufferingStartedAtMs = now
                    lastBufferProgressAtMs = now
                    lastObservedBufferedPositionMs = player.bufferedPosition.coerceAtLeast(0L)
                }
            }
            if (state == Player.STATE_READY) {
                bufferingStartedAtMs = 0L
                lastBufferProgressAtMs = 0L
                lastObservedBufferedPositionMs = 0L
                bufferingRecoveryPending = false
                playbackNeedsPriority = false
                viewModel?.setLoading(false)
                viewModel?.setPlaybackReady(true)
                persistCurrentCacheMimeType()
                if (player.isPlaying) {
                    ensureCurrentTrackCacheAssets()
                    startCurrentTrackCache()
                }
                if (pendingSeekPos >= 0) {
                    // Keep the requested resume point until the replacement media item is READY.
                    // A pre-prepare seek can be discarded by a source transition on some devices.
                    val requestedPosition = pendingSeekPos
                    val duration = player.duration.takeIf {
                        it > 0L && it != C.TIME_UNSET
                    }
                    val targetPosition = duration?.let { requestedPosition.coerceAtMost((it - 1L).coerceAtLeast(0L)) }
                        ?: requestedPosition
                    player.seekTo(targetPosition)
                    pendingSeekPos = -1
                }
            }
            
            if (state == Player.STATE_ENDED) {
                handlePlaybackCompleted()
            }
            syncVideoPlayerPlaybackState()
        }

        override fun onPlayerError(error: PlaybackException) {
            bufferingRecoveryPending = false
            val sourceUri = player.currentMediaItem?.localConfiguration?.uri ?: currentSourceUri
            Log.e(
                TAG,
                "Player failure: code=${error.errorCodeName} type=${error.javaClass.simpleName} " +
                    "source=$sourceUri cause=${error.cause?.javaClass?.name}: ${error.cause?.message}",
                error
            )
            viewModel?.setIsPlaying(false)

            val song = viewModel?.currentSong?.value
            val videoId = song?.videoId?.takeIf { it.isNotBlank() }

            // The main player is always the audible audio source. If that source fails while
            // a preview is visible, drop only the preview and let normal audio recovery proceed.
            if (viewModel?.isVideoMode?.value == true) {
                releaseVideoPlayer()
                viewModel?.setVideoModeState(false)
            }
            viewModel?.setLoading(videoId != null && playbackRecoveryStage < 2)

            // A dropped CDN socket mid-song is the failure the listener described as "the song
            // stops and starts trying another stream". Media3 still holds this item, its timeline
            // and the buffer already downloaded, so the cheap fix is to reopen the same stream and
            // carry on from the same position. That resumes in a fraction of a second and keeps a
            // momentary network blip from becoming a slow alternate-stream re-resolution.
            if (videoId != null && shouldRetryStreamInPlace(error, sourceUri)) {
                val resumePosition = player.currentPosition.coerceAtLeast(0L)
                if (resumePosition > 0L && quickStreamRetryVideoId != videoId) {
                    quickStreamRetryVideoId = videoId
                    val wasWantsPlayback = player.playWhenReady
                    Log.w(
                        TAG,
                        "Transient stream failure for $videoId at ${resumePosition}ms; " +
                            "reopening the same stream instead of switching source",
                        error
                    )
                    handler.postDelayed({
                        if (viewModel?.currentSong?.value?.videoId != videoId) return@postDelayed
                        try {
                            // Keep the resume point in the source transition itself; a plain seek on
                            // some devices is dropped while the source is being rebuilt.
                            pendingSeekPos = resumePosition
                            player.prepare()
                            if (wasWantsPlayback) player.play()
                        } catch (error2: Exception) {
                            Log.w(TAG, "In-place stream reopen failed for $videoId", error2)
                            viewModel?.setLoading(false)
                        }
                    }, 120L)
                    return
                }
            }

            if (videoId != null && playbackRecoveryStage < 2) {
                if (lastPlaybackRecoveryVideoId != videoId) {
                    lastPlaybackRecoveryVideoId = videoId
                    playbackRecoveryStage = 1
                    forceWebRemixOnNextResolveVideoId = videoId
                    Log.w(TAG, "Playback recovery 1/2: retrying $videoId with a fresh WEB_REMIX URL")
                    com.subhadip.subhumusic.ui.SnackbarController.showMessage("Restoring playback…")
                } else {
                    playbackRecoveryStage = 2
                    forceCompatibleFallbackOnNextResolveVideoId = videoId
                    Log.w(TAG, "Playback recovery 2/2: retrying $videoId with an AAC-compatible stream")
                    com.subhadip.subhumusic.ui.SnackbarController.showMessage("Switching to a compatible audio stream…")
                }

                val resumePosition = player.currentPosition.coerceAtLeast(0L)
                handler.postDelayed({
                    if (viewModel?.currentSong?.value?.videoId == videoId) {
                        // Invalidate both application-level and NewPipe URL/player caches before
                        // asking the next resolver. Media3 gets a new URI instead of reusing the
                        // URL that just failed.
                        YouTubeMusic.invalidateStreamUrl(videoId)
                        isRecoveringPlaybackError = true
                        try {
                            loadAndPlay("innertube://$videoId".toUri(), resumePosition)
                        } finally {
                            isRecoveringPlaybackError = false
                        }
                    }
                }, 250)
                return
            }

            viewModel?.setLoading(false)
            val message = if (videoId != null) {
                "Playback failed after retry. Check your connection and try again."
            } else {
                "This audio file could not be played. Try another file."
            }
            com.subhadip.subhumusic.ui.SnackbarController.showMessage(message)
            // Keep the failed item selected so the user can retry or inspect the failure.
            // Silently skipping every errored track made a complete stream failure look like
            // the Play button was broken.
        }

        override fun onPositionDiscontinuity(
            oldPosition: Player.PositionInfo,
            newPosition: Player.PositionInfo,
            reason: Int
        ) {
            viewModel?.setCurrentPosition(
                newPosition.positionMs.coerceAtLeast(0L).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
            )
            if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION) {
                Log.d(TAG, "Auto-transition detected natively")
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                Log.d(TAG, "⚡ NATIVE GAPLESS TRANSITION COMPLETED! Resynchronizing UI.")
                
                // Sleep Timer Interception flags
                var interceptForSleepTimer = false
                viewModel?.let { vm ->
                    if (vm.sleepTimerMode.value == PlayerSharedViewModel.SleepTimerMode.END_OF_SONG) {
                        interceptForSleepTimer = true
                    }
                    if (vm.sleepTimerMode.value == PlayerSharedViewModel.SleepTimerMode.END_OF_QUEUE) {
                        if (vm.currentSongIndex.value == vm.songList.value.size - 1) {
                            interceptForSleepTimer = true
                        }
                    }
                }

                // Maintain a 2-item sliding window queue: 
                // Safely excise the deprecated previous item to purge expired URL reference and free heap memory.
                if (player.mediaItemCount > 1) {
                    player.removeMediaItem(0)
                }

                // Use mediaId-based resync for accuracy in Shuffle Mode
                val transitionedMediaId = mediaItem?.mediaId
                viewModel?.let { vm ->
                    val songs = vm.songList.value
                    
                    // Find exact match by mediaId (stable song identifier)
                    val matchedIdx = if (!transitionedMediaId.isNullOrEmpty()) {
                        songs.indexOfFirst { it.id.toString() == transitionedMediaId }
                    } else {
                        -1
                    }
                    
                    val nextIdx = if (matchedIdx >= 0) matchedIdx else vm.getNextSongIndex()
                    if (nextIdx >= 0) {
                        val nextSong = songs.getOrNull(nextIdx)
                        cleanupEndedVideoCacheIfNeeded(vm.currentSong.value, nextSong)
                        vm.updateSongIndexOnly(nextIdx)
                        
                        songs.getOrNull(nextIdx)?.let { song ->
                            currentSongName = song.title
                            if (song.thumbnailUrl != null) {
                                setSongMetadataByUrl(song.title, song.thumbnailUrl)
                            } else {
                                setSongMetadataById(song.title, song.albumId)
                            }
                            if (!song.videoId.isNullOrEmpty()) {
                                telemetryManager.onSongChanged(song.videoId!!, song.duration)
                            }
                        }
                        
                        if (interceptForSleepTimer) {
                            pause()
                            vm.setSleepTimerMode(PlayerSharedViewModel.SleepTimerMode.OFF)
                        }

                        handler.postDelayed({ preloadNextSongIntoQueue() }, 300)
                    }
                }
            }
            // The visual preview belongs to one exact queue item. Release it as soon as
            // the authoritative audio player moves to another song.
            activeVideoPlayerSongId?.let { videoSongId ->
                if (viewModel?.currentSong?.value?.id != videoSongId) {
                    releaseVideoPlayer()
                    viewModel?.setVideoModeState(false)
                }
            }
            // A user-selected track can replace the current item without changing the
            // playing/paused state, so onIsPlayingChanged is not guaranteed to run.
            cancelCurrentTrackCache()
            cacheAssetsSongId = null
            updateWidgetState(player.isPlaying)
            if (player.isPlaying) {
                handler.post {
                    ensureCurrentTrackCacheAssets()
                    startCurrentTrackCache()
                }
            }
        }
    }

    private val audioFocusChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        when (focusChange) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                player.volume = currentBaseVolume
                if (isPausedByFocusLoss) {
                    play()
                    isPausedByFocusLoss = false
                }
            }
            AudioManager.AUDIOFOCUS_LOSS -> {
                pause()
                isPausedByFocusLoss = false
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                if (player.isPlaying) {
                    pause()
                    isPausedByFocusLoss = true
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                if (player.isPlaying) player.volume = currentBaseVolume * 0.3f
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        // No-op for behavior in older Media3 or if unresolved
        audioManager = getSystemService(AUDIO_SERVICE) as AudioManager
        handler = Handler(Looper.getMainLooper())

        telemetryManager = com.subhadip.subhumusic.data.innertube.YouTubeTelemetryManager(
            httpClient = com.subhadip.subhumusic.data.innertube.InnerTubeClient.httpClient,
            clientProvider = { com.subhadip.subhumusic.data.innertube.InnerTubeClient }
        )
        
        // SimpleCache construction scans disk and can block for seconds on Android 6 storage.
        // Do not do that work inside Service.onCreate(), whose startup timeout is strict.
        serviceScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    getCache(applicationContext)
                    // Build the reverse index once, off the tap path.
                    runCatching { refreshCacheKeyIndex(applicationContext) }
                }

                initializePlayer()
                setupMediaSession()
                loadAudioPreferences()
                setupPreferenceListener()
                setupProgressTracking()
                isPlayerInitialized = true

                pendingViewModel?.let { vm ->
                    pendingViewModel = null
                    setViewModel(vm)
                }

                val readyCallbacks = playerReadyCallbacks.toList()
                playerReadyCallbacks.clear()
                readyCallbacks.forEach { callback ->
                    try {
                        callback()
                    } catch (error: Exception) {
                        Log.e(TAG, "Player-ready callback failed", error)
                    }
                }

                pendingPlaybackRequest?.let { request ->
                    pendingPlaybackRequest = null
                    if (request.autoPlay) {
                        loadAndPlay(request.uri, request.startPosition)
                    } else {
                        loadAudio(request.uri, request.startPosition)
                    }
                }
                pendingSeekToPosition?.let { position ->
                    pendingSeekToPosition = null
                    player.seekTo(position)
                }

                val actions = pendingServiceActions.toList()
                pendingServiceActions.clear()
                actions.forEach(::handleServiceAction)
                Log.i(TAG, "Playback service initialized asynchronously")
            } catch (error: Exception) {
                Log.e(TAG, "Asynchronous playback service initialization failed", error)
            }
        }
    }

    /**
     * Run code that needs ExoPlayer only after its disk cache and player are ready.
     * Callbacks run on the service main thread.
     */
    fun runWhenPlayerReady(callback: () -> Unit) {
        if (isPlayerInitialized) {
            callback()
        } else {
            playerReadyCallbacks.add(callback)
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        intent?.action?.let { action ->
            if (isPlayerInitialized) {
                handleServiceAction(action)
            } else {
                // Android can deliver media-button/notification actions while disk setup is running.
                pendingServiceActions.add(action)
            }
        }
        return super.onStartCommand(intent, flags, startId)
    }

    private fun handleServiceAction(action: String) {
        when (action) {
            ACTION_PLAY -> play()
            ACTION_PAUSE -> pause()
            ACTION_PREVIOUS -> playPrevious()
            ACTION_NEXT -> playNext()
            ACTION_TOGGLE_LOOP -> {
                viewModel?.toggleLoopMode()
                if (isPlayerInitialized) updateWidgetState(player.isPlaying)
            }
            ACTION_CYCLE_PLAYBACK_MODE -> cycleNotificationPlaybackMode()
            ACTION_TOGGLE_FAV -> viewModel?.toggleFavorite()
            ACTION_WIDGET_FETCH_LYRICS -> requestWidgetLyrics()
            ACTION_WIDGET_REFRESH_STATE -> {
                updateWidgetState(player.isPlaying)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? {
        return if (intent?.action == SERVICE_INTERFACE) super.onBind(intent) else binder
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (mediaSession?.player?.playWhenReady == false) stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    fun dismissService() {
        releaseVideoPlayer()
        player.stop()
        player.clearMediaItems()
        abandonAudioFocus()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    override fun onDestroy() {
        super.onDestroy()
        prefListener?.let {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(it)
        }
        if (::progressUpdateRunnable.isInitialized) {
            handler.removeCallbacks(progressUpdateRunnable)
        }
        abandonAudioFocus()
        cancelCurrentTrackCache()
        releaseVideoPlayer()
        PlaybackAudioVisualizer.setPlaying(false)

        if (isPlayerInitialized) {
            viewModel?.cleanupBgScope()
            player.removeListener(mainPlayerListener)
            player.release()
            nextPlayer?.release()
        }
        mediaSession?.release()
        playerReadyCallbacks.clear()
        serviceScope.cancel()
    }

    private fun configurePlayerAudio(target: ExoPlayer) {
        val attrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()
        target.setAudioAttributes(attrs, audioFocusEnabled)
        target.setWakeMode(C.WAKE_MODE_NETWORK)
        target.skipSilenceEnabled = false
    }

    private fun initializePlayer() {
        player = buildExoPlayer()
        configurePlayerAudio(player)
        player.addListener(mainPlayerListener)
    }

    /**
     * Use Media3's stock audio renderer/sink for maximum decoder and output compatibility.
     * Custom PCM processing is deliberately kept out of the critical audio path: a failure
     * in a visualizer/haptics processor must never prevent both local and remote tracks.
     */
    @OptIn(UnstableApi::class)
    private fun createCacheDataSourceFactory(context: Context): CacheDataSource.Factory {
        val httpDataSourceFactory = androidx.media3.datasource.okhttp.OkHttpDataSource.Factory(streamHttpClient)
            .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0")
        // Keep playback and full-track caching on the exact same upstream/interceptor path.
        val upstreamFactory = androidx.media3.datasource.DefaultDataSource.Factory(context, httpDataSourceFactory)
        return CacheDataSource.Factory()
            .setCache(getCache(context.applicationContext))
            .setUpstreamDataSourceFactory(upstreamFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    }

    @OptIn(UnstableApi::class)
    private fun buildExoPlayer(captureVisualizer: Boolean = true): ExoPlayer {
        // Keep the stock Media3 sink and decoder path. The optional analyser only observes
        // decoded PCM and copies every byte unchanged to the output buffer.
        val renderersFactory = (
            if (captureVisualizer) {
                object : androidx.media3.exoplayer.DefaultRenderersFactory(this) {
                    override fun buildAudioSink(
                        context: Context,
                        enableFloatOutput: Boolean,
                        enableAudioOutputPlaybackParams: Boolean
                    ): androidx.media3.exoplayer.audio.AudioSink {
                        return androidx.media3.exoplayer.audio.DefaultAudioSink.Builder(context)
                            .setEnableFloatOutput(enableFloatOutput)
                            .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
                            .setAudioProcessors(
                                arrayOf<androidx.media3.common.audio.AudioProcessor>(
                                    PlaybackAudioProcessor()
                                )
                            )
                            .build()
                    }
                }
            } else {
                androidx.media3.exoplayer.DefaultRenderersFactory(this)
            }
        ).setEnableDecoderFallback(true)

        val cacheDataSourceFactory = createCacheDataSourceFactory(this)
        val mediaSourceFactory = androidx.media3.exoplayer.source.DefaultMediaSourceFactory(this)
            .setDataSourceFactory(cacheDataSourceFactory)

        // Media3's default waits for 2.5 seconds of buffered audio before it lets a song start.
        // That is the single biggest reason a tap felt slow compared with the web player, which
        // starts as soon as a fraction of a second of audio is available and keeps filling ahead.
        // Start after ~0.4 seconds (roughly the first AAC frame group the CDN delivers), resume
        // just as fast after a rebuffer, and keep a generous forward buffer so the sooner start
        // does not turn into mid-song stalls.
        val loadControl = androidx.media3.exoplayer.DefaultLoadControl.Builder()
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBufferDurationsMs(
                /* minBufferMs = */ START_BUFFER_MIN_MS,
                /* maxBufferMs = */ START_BUFFER_MAX_MS,
                /* bufferForPlaybackMs = */ START_BUFFER_FOR_PLAYBACK_MS,
                /* bufferForPlaybackAfterRebufferMs = */ START_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS
            )
            .build()

        return ExoPlayer.Builder(this)
            .setRenderersFactory(renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
            .setLoadControl(loadControl)
            .build()
    }

    fun setViewModel(vm: PlayerSharedViewModel) {
        if (!isPlayerInitialized) {
            pendingViewModel = vm
            return
        }
        val oldVm = this.viewModel
        if (oldVm != null && oldVm !== vm) {
            // Memory Leak Extermination: 
            // The old ViewModel instance became a zombie when the Activity was destroyed.
            // Before discarding it, copy its queue and playback state to the new UI ViewModel.
            vm.restoreStateFrom(oldVm)
            oldVm.cleanupBgScope()
        }
        this.viewModel = vm

        // Keep widget lyrics live after the activity has closed. Tapping the widget's
        // lyrics page starts the normal provider pipeline, and each result updates RemoteViews.
        widgetLyricsObserverJob?.cancel()
        widgetLyricsObserverJob = serviceScope.launch {
            vm.syncedLyrics.collect { lyrics ->
                val position = player.currentPosition.coerceAtLeast(0L)
                val duration = player.duration.coerceAtLeast(0L)
                val currentText = currentWidgetLyricText(position)
                if (currentText != "...") {
                    SpatialFlowWidgetProvider.updateAllWidgetsPartial(
                        this@AudioPlaybackService,
                        position.toInt(),
                        duration.toInt(),
                        currentText
                    )
                }
            }
        }
        serviceScope.launch {
            vm.plainLyrics.collect { plain ->
                if (vm.syncedLyrics.value.isNullOrEmpty() && !plain.isNullOrBlank()) {
                    val position = player.currentPosition.coerceAtLeast(0L)
                    val duration = player.duration.coerceAtLeast(0L)
                    SpatialFlowWidgetProvider.updateAllWidgetsPartial(
                        this@AudioPlaybackService,
                        position.toInt(),
                        duration.toInt(),
                        currentWidgetLyricText(position)
                    )
                }
            }
        }

        player.shuffleModeEnabled = vm.isShuffleEnabled.value

        // Dynamic observations to trigger custom layout updates whenever loop/fav changes
        serviceScope.launch {
            vm.repeatMode.collect {
                updateMediaSessionCustomLayout()
            }
        }
        serviceScope.launch {
            vm.isCurrentSongFavorite.collect {
                updateMediaSessionCustomLayout()
            }
        }
        serviceScope.launch {
            vm.isShuffleEnabled.collect { enabled ->
                if (player.shuffleModeEnabled != enabled) {
                    player.shuffleModeEnabled = enabled
                }
                updateMediaSessionCustomLayout()
            }
        }

        // The service can begin playback before the Activity binds its ViewModel (for example,
        // after a notification/widget action). Resume cover/lyrics preparation when it binds.
        if (player.isPlaying) {
            cacheAssetsSongId = null
            ensureCurrentTrackCacheAssets()
            startCurrentTrackCache()
        }
    }

    @JvmOverloads
    fun loadAudio(uri: Uri, startPosition: Long = -1) {
        if (!isPlayerInitialized) {
            pendingPlaybackRequest = PendingPlaybackRequest(uri, startPosition, autoPlay = false)
            return
        }
        shouldAutoPlay = false
        pendingSeekPos = startPosition
        resolveAndLoad(uri)
    }

    @JvmOverloads
    fun loadAndPlay(uri: Uri, startPosition: Long = -1) {
        if (!isPlayerInitialized) {
            pendingPlaybackRequest = PendingPlaybackRequest(uri, startPosition, autoPlay = true)
            viewModel?.setLoading(true)
            return
        }
        // A user-initiated track load permits one new recovery attempt. The automatic
        // recovery itself must not reset its guard, or a broken URL can retry forever.
        if (!isRecoveringPlaybackError) {
            bufferingRecoveryPending = false
            bufferingStartedAtMs = 0L
            lastBufferProgressAtMs = 0L
            lastBufferRecoveryAtMs = 0L
            lastPlaybackRecoveryVideoId = null
            playbackRecoveryStage = 0
            forceWebRemixOnNextResolveVideoId = null
            forceCompatibleFallbackOnNextResolveVideoId = null
            quickStreamRetryVideoId = null
        }
        shouldAutoPlay = true
        pendingSeekPos = startPosition
        resolveAndLoad(uri)
    }

    /**
     * Centralized execution gate resolving dynamic identifiers OUTSIDE the buffer pipeline
     * prior to injecting raw HTTP/File resource pointers into ExoPlayer.
     */
    private fun resolveAndLoad(uri: Uri) {
        viewModel?.setLoading(true)
        originalSourceUri = uri
        if (uri.scheme == "innertube") {
            val videoId = uri.host
            if (videoId.isNullOrBlank()) {
                viewModel?.setLoading(false)
                return
            }
            val useWebRemixRetry = forceWebRemixOnNextResolveVideoId == videoId
            val useCompatibleFallbackRetry = forceCompatibleFallbackOnNextResolveVideoId == videoId
            if (useWebRemixRetry) forceWebRemixOnNextResolveVideoId = null
            if (useCompatibleFallbackRetry) forceCompatibleFallbackOnNextResolveVideoId = null
            
            // INSTANT CANCELLATION: Kill any in-flight resolution immediately
            resolveJob?.cancel()
            resolveTargetSongId = videoId
            
            resolveJob = serviceScope.launch {
                Log.d(TAG, "Pre-resolving stream ahead of injector injection: $videoId")
                val activeSong = viewModel?.currentSong?.value?.takeIf { it.videoId == videoId }

                // A fully cached stream wins over format/bitrate preferences. Play it through
                // its exact cache key, otherwise an explicit setting can force a network fetch
                // even though another quality/container is already available offline.
                if (!useWebRemixRetry && !useCompatibleFallbackRetry) {

                    // A real downloaded audio file is the highest-priority offline source.
                    // Resolve it by video ID first so even non-default format/bitrate downloads
                    // are used rather than extracting a fresh URL for another online stream.
                    val cacheSongId = activeSong?.id?.toString()
                        ?: videoId.hashCode().toLong().toString()
                    // One IO hop for both local probes: each withContext on the tap path costs a
                    // dispatch, and these two answers are always needed together.
                    val (downloadedUri, cachedUri) = withContext(Dispatchers.IO) {
                        val downloaded = activeSong?.let { song ->
                            com.subhadip.subhumusic.util.SongDownloader.findDownloadedUri(
                                applicationContext,
                                videoId,
                                song.title,
                                song.artist
                            )
                        }
                        val cached = if (downloaded != null) {
                            null
                        } else {
                            getCachedPlaybackUri(
                                applicationContext,
                                cacheSongId,
                                videoId,
                                requireComplete = true
                            )
                        }
                        downloaded to cached
                    }
                    if (downloadedUri != null) {
                        ensureActive()
                        if (resolveTargetSongId != videoId) return@launch
                        activeSong?.let { song ->
                            viewModel?.refreshCurrentSongSource(
                                song.withPlaybackSource(
                                    downloadedUri,
                                    cached = false,
                                    downloaded = true
                                )
                            )
                        }
                        Log.i(TAG, "Using downloaded offline audio for $videoId: $downloadedUri")
                        originalSourceUri = downloadedUri
                        loadAudioInternal(downloadedUri, keepPlayingUntilReady = true)
                        return@launch
                    }

                    if (cachedUri != null) {
                        ensureActive()
                        if (resolveTargetSongId != videoId) return@launch
                        activeSong?.let { song ->
                            viewModel?.refreshCurrentSongSource(
                                song.withPlaybackSource(
                                    cachedUri,
                                    cached = true,
                                    downloaded = false
                                )
                            )
                        }
                        Log.i(TAG, "Using cached stream for $videoId regardless of selected format/bitrate")
                        originalSourceUri = cachedUri
                        loadAudioInternal(cachedUri, keepPlayingUntilReady = true)
                        return@launch
                    }
                }

                // Fetch stream URL only, don't wait for position yet. Cancelling a format-choice
                // dialog is a user decision, not an extraction error: don't auto-switch formats
                // or immediately show the same request again.
                var formatChoiceCancelled = false
                var streamUrl = async(Dispatchers.IO) {
                    when {
                        useWebRemixRetry -> YouTubeMusic.getFastRecoveryStreamUrl(videoId).getOrNull()
                        useCompatibleFallbackRetry -> YouTubeMusic.getCompatibleFallbackStreamUrl(videoId).getOrNull()
                        else -> {
                            val result = YouTubeMusic.getStreamUrl(videoId, promptForFormatChoice = true)
                            formatChoiceCancelled =
                                result.exceptionOrNull() is com.subhadip.subhumusic.data.innertube.AudioFormatSelectionCancelledException
                            result.getOrNull()
                        }
                    }
                }.await()

                if (formatChoiceCancelled) {
                    ensureActive()
                    if (resolveTargetSongId == videoId) {
                        shouldAutoPlay = false
                        viewModel?.setIsPlaying(false)
                        viewModel?.setLoading(false)
                    }
                    return@launch
                }

                if (streamUrl.isNullOrEmpty()) {
                    when {
                        useWebRemixRetry -> {
                            Log.w(TAG, "Fast WEB_REMIX/InnerTube recovery unavailable for $videoId; trying the full resolver")
                            streamUrl = async(Dispatchers.IO) {
                                YouTubeMusic.getStreamUrl(videoId).getOrNull()
                            }.await()
                        }
                        useCompatibleFallbackRetry -> {
                            Log.e(TAG, "Compatible fallback stream resolution failed for $videoId")
                        }
                        else -> {
                            Log.w(TAG, "Initial stream resolution failed for $videoId; invalidating caches and retrying once")
                            withContext(Dispatchers.IO) { YouTubeMusic.invalidateStreamUrl(videoId) }
                            delay(250L)
                            streamUrl = async(Dispatchers.IO) {
                                YouTubeMusic.getStreamUrl(videoId).getOrNull()
                            }.await()
                        }
                    }
                }

                // Guard: If user clicked another song while we were resolving, abort silently
                ensureActive()
                if (resolveTargetSongId != videoId) {
                    Log.d(TAG, "Stale resolution for $videoId discarded (target changed to $resolveTargetSongId)")
                    return@launch
                }
                
                if (!streamUrl.isNullOrEmpty()) {
                    failedStreamVideoId = null
                    activeSong?.let { song ->
                        val resolverUri = "innertube://$videoId".toUri()
                        val sourceChanged = song.isCachedTrack ||
                            song.isDownloadedOffline ||
                            song.contentUri != resolverUri
                        if (sourceChanged) {
                            viewModel?.refreshCurrentSongSource(
                                song.withPlaybackSource(
                                    resolverUri,
                                    cached = false,
                                    downloaded = false
                                )
                            )
                        }
                    }
                    loadAudioInternal(streamUrl.toUri(), keepPlayingUntilReady = true)
                    
                    // Asynchronously fetch and apply resume position with a 2-second timeout
                    if (pendingSeekPos <= 0) {
                        launch(Dispatchers.IO) {
                            val position = kotlinx.coroutines.withTimeoutOrNull(2000L.milliseconds) {
                                YouTubeMusic.getPlaybackPosition(videoId).getOrNull() ?: 0L
                            } ?: return@launch
                            
                            if (position > 2000L) {
                                withContext(Dispatchers.Main) {
                                    Log.d(TAG, "Synced cross-device playback position: ${position}ms asynchronously")
                                    pendingSeekPos = position
                                    // If player already started playing from 0, seek it now
                                    if (player.playbackState == Player.STATE_READY) {
                                        player.seekTo(position)
                                        pendingSeekPos = -1
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Log.e(TAG, "Failed resolving stream after retry for: $videoId")
                    failedStreamVideoId = videoId
                    shouldAutoPlay = false
                    viewModel?.setIsPlaying(false)
                    viewModel?.setLoading(false)
                    com.subhadip.subhumusic.ui.SnackbarController.showMessage(
                        "Couldn't load this song. Check your connection and tap Play to retry."
                    )
                }
            }
        } else {
            // Local or pre-determined resource, injection is instant
            resolveJob?.cancel()
            resolveTargetSongId = null
            loadAudioInternal(uri)
        }
    }

    /**
     * The Ultimate Solution: Proactively builds the native ExoPlayer queue by resolving the NEXT track
     * in background and adding it to the pipeline BEFORE the current track completes.
     */
    private fun preloadNextSongIntoQueue() {
        val vm = viewModel ?: return
        val songs = vm.songList.value
        if (songs.isEmpty()) return
        
        // Shuffle-aware next index prediction
        val nextIndex = vm.getNextSongIndex() 
        if (nextIndex < 0 || nextIndex >= songs.size) {
            // Keep the existing radio extension, but respect the listener's Autoplay setting.
            if (!isAutoplayEnabled()) return
            val currentSong = vm.currentSong.value
            if (currentSong != null && !currentSong.videoId.isNullOrEmpty()) {
                // Use the same de-duplicated request the end-of-queue transition awaits.
                // This fills recommendations before the last track finishes without issuing
                // a second independent request when STATE_ENDED arrives.
                vm.prefetchAutoplayRecommendations(currentSong.videoId!!)
            }
            return
        }
        
        val nextSong = songs[nextIndex]
        Log.d(TAG, "Initializing proactive queue preloading for native transition: ${nextSong.title}")
        
        serviceScope.launch {
            var nextUri = nextSong.contentUri
            
            // 1. Check dynamic cache & resolve if online source
            val targetVideoId = nextSong.videoId
            if (!targetVideoId.isNullOrEmpty()) {
                val resolvedUrl = withContext(Dispatchers.IO) {
                    YouTubeMusic.getStreamUrl(targetVideoId).getOrNull()
                }
                if (!resolvedUrl.isNullOrEmpty()) {
                    nextUri = resolvedUrl.toUri()
                    Log.d(TAG, "Next track stream URL pre-resolved successfully")
                    
                    // First-chunk byte pre-caching: download first 512KB into SimpleCache
                    preCacheFirstChunk(resolvedUrl)
                }

                // Warm the track after the next one as well. Resolving its URL costs one small
                // request, so two skips in a row never wait on a resolver — the same trick the web
                // player uses by keeping the next tracks prewarmed.
                if (!vm.isShuffleEnabled.value) {
                    songs.getOrNull(nextIndex + 1)?.videoId?.let { YouTubeMusic.prefetchStream(it) }
                }
            }

            // 2. Warm-inject into ExoPlayer Natively with mediaId for accurate resync
            withContext(Dispatchers.Main) {
                if (crossfadeDurationMs > 0) {
                    if (nextPlayer == null) {
                        nextPlayer = buildExoPlayer(captureVisualizer = false)
                    configurePlayerAudio(nextPlayer!!)
                    }
                    val nextItem = buildMediaItem(nextUri, nextSong.title, nextSong.artist, nextSong.id.toString())
                    if (nextSong.isCachedTrack) {
                        nextPlayer?.setMediaSource(buildCacheOnlyMediaSource(nextItem))
                    } else {
                        nextPlayer?.setMediaItem(nextItem)
                    }
                    nextPlayer?.prepare()
                    nextPlayer?.playWhenReady = false
                    nextPlayer?.volume = 0f
                    Log.d(TAG, "⚡ SUCCESSFULLY HOT-QUEUED NEXT SONG INTO CROSSFADE PLAYER! READY FOR OVERLAP TRANSITION.")
                } else {
                    if (player.mediaItemCount < 2) {
                        val nextItem = buildMediaItem(nextUri, nextSong.title, nextSong.artist, nextSong.id.toString())
                        if (nextSong.isCachedTrack) {
                            player.addMediaSource(buildCacheOnlyMediaSource(nextItem))
                        } else {
                            player.addMediaItem(nextItem)
                        }
                        Log.d(TAG, "⚡ SUCCESSFULLY HOT-QUEUED NEXT SONG INTO NATIVE PIPELINE! READY FOR ZERO-GAP TRANSITION.")
                    }
                }
            }
        }
    }

    fun refreshNativeQueue() {
        // Clear out any currently preloaded next song
        if (crossfadeDurationMs > 0) {
            nextPlayer?.stop()
            nextPlayer?.clearMediaItems()
            nextPlayer = null
        } else {
            // Keep the currently playing item (index 0) but remove the next ones
            while (player.mediaItemCount > 1) {
                player.removeMediaItem(1)
            }
        }
        // Force a fresh proactive preload with the newly updated queue
        preloadNextSongIntoQueue()
    }


    /**
     * Makes entering video mode instant for listeners who actually use it.
     *
     * The qualities of the current song are resolved in the background right after audio starts,
     * and the muted preview player is built in advance. Both are skipped for listeners who have
     * not opened video mode recently, so nobody pays for a request they never use.
     */
    private fun scheduleVideoPrewarm() {
        if (!isPlayerInitialized) return
        if (viewModel?.isVideoMode?.value == true) return
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_VIDEO_PREWARM_ENABLED, false)) return
        val videoId = viewModel?.currentSong?.value?.videoId?.takeIf { it.isNotBlank() } ?: return
        if (videoPrewarmVideoId == videoId) return
        videoPrewarmVideoId = videoId

        serviceScope.launch {
            // Let the first seconds of audio settle before spending a request on video qualities.
            delay(1_500L)
            withContext(Dispatchers.IO) {
                com.subhadip.subhumusic.data.innertube.NewPipeStreamExtractor
                    .prewarmVideoOptions(videoId)
            }
            withContext(Dispatchers.Main) {
                if (viewModel?.currentSong?.value?.videoId != videoId) return@withContext
                if (viewModel?.isVideoMode?.value == true) return@withContext
                // Building the player (renderers, audio attributes) is main-thread work that used
                // to happen while the listener was already waiting for the video.
                runCatching { getOrCreateVideoPlayer() }
            }
        }
    }

    private fun markVideoModeUsed() {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_VIDEO_PREWARM_ENABLED, true)
            .apply()
    }

    /**
     * Prepare the non-audio requirements of a Cache playlist item. The cache folder deliberately
     * contains only tracks with a saved cover and a positive lyrics result.
     */
    private fun ensureCurrentTrackCacheAssets() {
        val vm = viewModel ?: return
        val song = vm.currentSong.value ?: return
        if (song.isCachedTrack || song.isDownloadedOffline) return
        if (cacheAssetsSongId == song.id) return
        cacheAssetsSongId = song.id

        val artwork = getCachedMediaArtworkFile(applicationContext, song.id.toString())
        if (artwork.isFile && artwork.length() > 0L) {
            // A cache hit must also hydrate the live MediaSession/notification artwork.
            // Previously the file suppressed a network fetch but was never decoded again.
            setSongMetadataFromCache(song.title, artwork, song.id.toString())
        } else {
            when {
                !song.thumbnailUrl.isNullOrBlank() -> setSongMetadataByUrl(song.title, song.thumbnailUrl)
                song.albumId > 0L -> setSongMetadataById(song.title, song.albumId)
            }
        }

        // LyricsFetchManager checks its persistent cache first, so this does not re-download
        // existing lyrics. It fills the lyrics prerequisite automatically during normal playback.
        if (vm.syncedLyrics.value.isNullOrEmpty() &&
            vm.plainLyrics.value.isNullOrBlank() &&
            !vm.isLyricsLoading.value
        ) {
            vm.fetchLyricsForCurrentSong()
        }
    }

    private fun cancelCurrentTrackCache() {
        activeFullTrackCacheWriter?.cancel()
        activeFullTrackCacheWriter = null
        fullTrackCacheJob?.cancel()
        fullTrackCacheJob = null
        fullTrackCacheKey = null
        cachePausedForPlaybackKey = null
    }

    /**
     * ExoPlayer normally caches only the ranges needed for its rolling playback buffer. The Cache
     * playlist requires a complete stream, so finish the current remote resource in the same
     * SimpleCache while playback continues. CacheWriter reuses every range already downloaded by
     * ExoPlayer and stores the remaining bytes under the exact same URI cache key.
     */
    @OptIn(UnstableApi::class)
    private fun startCurrentTrackCache() {
        if (!isPlayerInitialized || !player.isPlaying) return
        if (viewModel?.isVideoMode?.value == true) return
        if (!getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_MEDIA_CACHE_ENABLED, true)
        ) return

        val item = player.currentMediaItem ?: return
        val uri = item.localConfiguration?.uri ?: return
        if (uri.scheme != "http" && uri.scheme != "https") return

        val song = viewModel?.currentSong?.value
        if (song?.isCachedTrack == true || song?.isDownloadedOffline == true) return

        val cacheKey = uri.toString()
        if (fullTrackCacheKey == cacheKey && fullTrackCacheJob?.isActive == true) return

        val songId = item.mediaId.takeIf { it.isNotBlank() }
            ?: song?.id?.toString()?.takeIf { it.isNotBlank() }
            ?: return
        val title = item.mediaMetadata.title?.toString()?.takeIf { it.isNotBlank() }
            ?: song?.title?.takeIf { it.isNotBlank() }
            ?: return
        val artist = item.mediaMetadata.artist?.toString()?.takeIf { it.isNotBlank() }
            ?: song?.artist.orEmpty()
        val durationMs = player.duration.takeIf {
            it > 0L && it != C.TIME_UNSET
        } ?: song?.duration ?: 0L
        val videoId = song?.videoId.orEmpty()

        cancelCurrentTrackCache()
        fullTrackCacheKey = cacheKey

        fullTrackCacheJob = serviceScope.launch(Dispatchers.IO) {
            try {
                // Give ExoPlayer time to establish its rolling buffer before a second reader
                // starts filling the full-track cache.
                kotlinx.coroutines.delay(2_000L)
                val canCacheNow = withContext(Dispatchers.Main) {
                    if (!player.isPlaying ||
                        player.currentMediaItem?.mediaId != songId ||
                        fullTrackCacheKey != cacheKey
                    ) {
                        false
                    } else {
                        val bufferedAhead = (player.bufferedPosition - player.currentPosition).coerceAtLeast(0L)
                        val remaining = (player.duration.takeIf { it > 0L && it != C.TIME_UNSET }
                            ?: durationMs).minus(player.currentPosition).coerceAtLeast(0L)
                        bufferedAhead >= CACHE_START_BUFFER_AHEAD_MS || remaining <= 8_000L
                    }
                }
                if (!canCacheNow) {
                    withContext(Dispatchers.Main) {
                        if (fullTrackCacheKey == cacheKey) {
                            fullTrackCacheKey = null
                            handler.postDelayed({
                                if (player.isPlaying && player.currentMediaItem?.mediaId == songId) {
                                    startCurrentTrackCache()
                                }
                            }, 5_000L)
                        }
                    }
                    return@launch
                }
                rememberMediaCacheMetadata(
                    applicationContext,
                    cacheKey,
                    title,
                    artist,
                    songId,
                    durationMs,
                    videoId
                )

                val existingFacts = getCachedAudioFacts(
                    applicationContext,
                    songId,
                    videoId,
                    cacheKey
                )
                if (existingFacts?.isComplete == true) {
                    Log.d(TAG, "Current track is already fully cached: $title")
                    return@launch
                }

                lateinit var writer: CacheWriter
                writer = CacheWriter(
                    createCacheDataSourceFactory(applicationContext).createDataSourceForDownloading(),
                    DataSpec.Builder().setUri(uri).setKey(cacheKey).build(),
                    null,
                    CacheWriter.ProgressListener { _, _, _ ->
                        // Cancel only this writer: a new song may already own the active writer slot.
                        if (playbackNeedsPriority &&
                            playbackBufferAheadMs < CACHE_MIN_BUFFER_AHEAD_MS &&
                            fullTrackCacheKey == cacheKey &&
                            activeFullTrackCacheWriter === writer
                        ) {
                            cachePausedForPlaybackKey = cacheKey
                            writer.cancel()
                        }
                    }
                )

                synchronized(this@AudioPlaybackService) {
                    // A newer song may have replaced this one while metadata/cache checks ran.
                    if (fullTrackCacheKey != cacheKey) {
                        writer.cancel()
                        return@launch
                    }
                    activeFullTrackCacheWriter = writer
                }

                try {
                    writer.cache()
                    val completedFacts = getCachedAudioFacts(
                        applicationContext,
                        songId,
                        videoId,
                        cacheKey
                    )
                    Log.i(
                        TAG,
                        "Full-track cache finished for '$title': " +
                            "${completedFacts?.cachedBytes ?: 0L} bytes, complete=${completedFacts?.isComplete == true}"
                    )
                } finally {
                    synchronized(this@AudioPlaybackService) {
                        if (activeFullTrackCacheWriter === writer) {
                            activeFullTrackCacheWriter = null
                        }
                    }
                }
            } catch (error: Exception) {
                if (cachePausedForPlaybackKey == cacheKey) {
                    cachePausedForPlaybackKey = null
                    withContext(Dispatchers.Main) {
                        if (fullTrackCacheKey == cacheKey) {
                            // Resume optional offline filling only after playback has recovered.
                            fullTrackCacheKey = null
                            handler.postDelayed({
                                if (player.isPlaying && player.currentMediaItem?.mediaId == songId) {
                                    startCurrentTrackCache()
                                }
                            }, 8_000L)
                        }
                    }
                    Log.d(TAG, "Paused full-track caching to prioritize playback for '$title'")
                } else if (fullTrackCacheKey == cacheKey) {
                    Log.w(TAG, "Full-track cache failed for '$title': ${error.message}", error)
                }
            }
        }
    }

    /**
     * Pre-cache the first 512KB of the audio stream into SimpleCache for instant playback start.
     */
    private fun preCacheFirstChunk(streamUrl: String) {
        if (!getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_MEDIA_CACHE_ENABLED, true)) {
            Log.d(TAG, "Skipping first-chunk pre-cache because audio caching is disabled")
            return
        }
        serviceScope.launch(Dispatchers.IO) {
            try {
                // A next-track warmup is best-effort. Never let it compete with an active
                // track that has less than the safe playback buffer ahead.
                val canWarmNextTrack = withContext(Dispatchers.Main) {
                    !player.playWhenReady ||
                        (player.bufferedPosition - player.currentPosition).coerceAtLeast(0L) >=
                        CACHE_START_BUFFER_AHEAD_MS
                }
                if (!canWarmNextTrack) {
                    Log.d(TAG, "Skipping next-track byte warmup while active playback buffer is low")
                    return@launch
                }

                val cacheDataSourceFactory = createCacheDataSourceFactory(applicationContext)
                val dataSpec = DataSpec.Builder()
                    .setUri(streamUrl)
                    .setLength(512 * 1024) // 512KB first chunk
                    .build()
                
                val cacheWriter = CacheWriter(
                    cacheDataSourceFactory.createDataSource(),
                    dataSpec,
                    null, // no progress listener
                    null  // no cancellation
                )
                cacheWriter.cache()
                Log.d(TAG, "⚡ First-chunk pre-cached (512KB) for instant start")
            } catch (e: Exception) {
                // Non-critical: pre-caching failure just means normal buffering on play
                Log.w(TAG, "First-chunk pre-cache failed (non-critical): ${e.message}")
            }
        }
    }

    fun play() {
        if (!isPlayerInitialized) {
            pendingServiceActions.add(ACTION_PLAY)
            return
        }
        val activeSong = viewModel?.currentSong?.value
        val failedVideoId = failedStreamVideoId
        if (!failedVideoId.isNullOrBlank() && activeSong?.videoId == failedVideoId) {
            loadAndPlay("innertube://$failedVideoId".toUri(), player.currentPosition.coerceAtLeast(0L))
            return
        }

        if (player.playerError != null) {
            val retryUri = viewModel?.songUri?.value ?: originalSourceUri ?: currentSourceUri
            if (retryUri != null) {
                loadAndPlay(retryUri, player.currentPosition.coerceAtLeast(0L))
                return
            }
        }

        if (player.currentMediaItem == null) {
            val uri = viewModel?.songUri?.value
            if (uri != null) {
                val pos = viewModel?.currentPosition?.value ?: 0
                loadAndPlay(uri, pos.toLong())
                return
            }
        }
        if (!player.playWhenReady) {
            player.play()
            if (isCrossfading) {
                nextPlayer?.play()
                crossfadeAnimator?.resume()
            }
            isPausedByFocusLoss = false
        }
        syncVideoPlayerPlaybackState()
    }

    fun togglePlayback() {
        if (!isPlayerInitialized) return
        if (player.playWhenReady) pause() else play()
    }

    fun pause() {
        if (!isPlayerInitialized) {
            pendingServiceActions.add(ACTION_PAUSE)
            return
        }
        if (player.playWhenReady) {
            player.pause()
            if (isCrossfading) {
                nextPlayer?.pause()
                crossfadeAnimator?.pause()
            }
            com.subhadip.subhumusic.util.PlaybackStateManager.savePosition(applicationContext, player.currentPosition)
        }
        syncVideoPlayerPlaybackState()
    }

    fun setShuffleModeEnabled(enabled: Boolean) {
        if (!isPlayerInitialized) return
        if (player.shuffleModeEnabled != enabled) {
            player.shuffleModeEnabled = enabled
        }
    }

    fun stop() {
        if (!isPlayerInitialized) {
            pendingPlaybackRequest = null
            pendingServiceActions.clear()
            return
        }
        player.stop()
        if (isCrossfading) {
            nextPlayer?.stop()
            crossfadeAnimator?.cancel()
            crossfadeAnimator = null
        }
        abandonAudioFocus()
    }

    fun seekTo(position: Int) {
        if (!isPlayerInitialized) {
            pendingSeekToPosition = position.toLong()
            return
        }
        val targetPosition = position.toLong().coerceAtLeast(0L)
        player.seekTo(targetPosition)
        // The preview is muted, but it must follow explicit seeks immediately rather than waiting
        // for the periodic drift correction (which can otherwise look like a frozen video).
        if (viewModel?.isVideoMode?.value == true) {
            videoPlayer?.let { preview ->
                if (preview.playbackState != Player.STATE_IDLE) {
                    preview.seekTo(targetPosition)
                    lastVideoSeekAtMs = System.currentTimeMillis()
                }
            }
            handler.removeCallbacks(videoSyncRunnable)
            handler.postDelayed(videoSyncRunnable, 150L)
        }
    }

    fun playPrevious() = viewModel?.playPreviousSong()
    fun playNext() = viewModel?.playNextSong()

    private fun buildMediaItem(uri: Uri): MediaItem {
        val songId = viewModel?.currentSong?.value?.id?.toString() ?: ""
        return buildMediaItem(uri, currentSongName, viewModel?.currentSong?.value?.artist ?: "Unknown Artist", songId)
    }

    private fun buildMediaItem(uri: Uri, title: String, artist: String, songId: String = ""): MediaItem {
        val metadataBuilder = androidx.media3.common.MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
        val activeSong = viewModel?.currentSong?.value?.takeIf { it.id.toString() == songId }
        activeSong?.albumName?.takeIf { it.isNotBlank() }?.let { metadataBuilder.setAlbumTitle(it) }
        activeSong?.thumbnailUrl?.takeIf { it.isNotBlank() }?.let { metadataBuilder.setArtworkUri(it.toUri()) }

        // We only compress current cover for the active track to conserve heap space
        if (currentAlbumArtSongId == songId) {
            currentAlbumArt?.let {
                val stream = java.io.ByteArrayOutputStream()
                it.compress(Bitmap.CompressFormat.PNG, 100, stream)
                metadataBuilder.setArtworkData(stream.toByteArray(), androidx.media3.common.MediaMetadata.PICTURE_TYPE_FRONT_COVER)
            }
        }
        
        if (uri.scheme == "http" || uri.scheme == "https") {
            val cachedSong = viewModel?.songList?.value?.firstOrNull { it.id.toString() == songId }
                ?: viewModel?.currentSong?.value?.takeIf { it.id.toString() == songId }
            rememberMediaCacheMetadata(
                this,
                uri.toString(),
                title,
                artist,
                songId,
                cachedSong?.duration ?: 0L,
                cachedSong?.videoId.orEmpty()
            )
        }

        return MediaItem.Builder()
            .setUri(uri)
            .setMediaId(songId) // Stable ID for shuffle-mode resync
            .setMediaMetadata(metadataBuilder.build())
            .build()
    }

    /**
     * Create an offline-only media source for Cache playlist entries. Without an upstream data
     * source, evicted or missing bytes cannot silently fall back to online streaming.
     */
    @OptIn(UnstableApi::class)
    private fun buildCacheOnlyMediaSource(
        mediaItem: MediaItem
    ): androidx.media3.exoplayer.source.MediaSource {
        val cacheOnlyFactory = CacheDataSource.Factory()
            .setCache(getCache(applicationContext))
            .setUpstreamDataSourceFactory(null)
        return androidx.media3.exoplayer.source.DefaultMediaSourceFactory(this)
            .setDataSourceFactory(cacheOnlyFactory)
            .createMediaSource(mediaItem)
    }

    /** Save the real container MIME after ExoPlayer has identified the active audio track. */
    private fun persistCurrentCacheMimeType() {
        if (!isPlayerInitialized) return
        val item = player.currentMediaItem ?: return
        val uri = item.localConfiguration?.uri ?: return
        if (uri.scheme != "http" && uri.scheme != "https") return

        val audioFormat = player.currentTracks.groups
            .flatMap { group -> (0 until group.length).map { group.getTrackFormat(it) } }
            .firstOrNull { it.sampleMimeType?.startsWith("audio/") == true }
        val mimeType = listOf(audioFormat?.containerMimeType, audioFormat?.sampleMimeType)
            .firstOrNull { candidate ->
                !candidate.isNullOrBlank() && listOf("webm", "mp4", "mpeg", "ogg", "flac", "wav")
                    .any { candidate.contains(it, ignoreCase = true) }
            } ?: audioFormat?.sampleMimeType ?: return

        val activeSong = viewModel?.currentSong?.value
        val durationMs = player.duration.takeIf {
            it > 0L && it != androidx.media3.common.C.TIME_UNSET
        } ?: activeSong?.duration ?: 0L
        rememberMediaCacheMetadata(
            applicationContext,
            uri.toString(),
            item.mediaMetadata.title?.toString() ?: activeSong?.title.orEmpty(),
            item.mediaMetadata.artist?.toString() ?: activeSong?.artist.orEmpty(),
            item.mediaId.ifBlank { activeSong?.id?.toString().orEmpty() },
            durationMs,
            activeSong?.videoId.orEmpty(),
            mimeType
        )
    }

    private fun persistCurrentSongArtwork(bitmap: Bitmap?, expectedSongId: String) {
        val artwork = bitmap ?: return
        if (expectedSongId.isBlank()) return
        val activeSong = viewModel?.currentSong?.value ?: return
        // The request's captured song ID, not whichever track is active later, owns this image.
        if (activeSong.id.toString() != expectedSongId) return
        val mediaUri = if (isPlayerInitialized) player.currentMediaItem?.localConfiguration?.uri else null
        val isRemoteTrack = !activeSong.videoId.isNullOrBlank() ||
            mediaUri?.scheme == "http" || mediaUri?.scheme == "https"
        if (!isRemoteTrack) return
        serviceScope.launch(Dispatchers.IO) {
            storeCachedMediaArtwork(applicationContext, expectedSongId, artwork)
        }
    }

    fun getCurrentAudioFormatDetails(songId: String): CurrentAudioFormatDetails? {
        if (!isPlayerInitialized) return null
        return try {
            val activeItem = player.currentMediaItem ?: return null
            if (activeItem.mediaId != songId) return null
            val format = player.currentTracks.groups
                .flatMap { group -> (0 until group.length).map { group.getTrackFormat(it) } }
                .firstOrNull { it.sampleMimeType?.startsWith("audio/") == true }
            val durationMs = player.duration.takeIf {
                it > 0L && it != androidx.media3.common.C.TIME_UNSET
            }
            val details = CurrentAudioFormatDetails(
                bitrateBps = format?.bitrate?.takeIf { it > 0 },
                sampleRateHz = format?.sampleRate?.takeIf { it > 0 },
                mimeType = format?.sampleMimeType ?: format?.containerMimeType,
                durationMs = durationMs,
                albumTitle = activeItem.mediaMetadata.albumTitle?.toString()
                    ?.takeIf { it.isNotBlank() && !it.equals("<unknown>", ignoreCase = true) }
            )
            // Duration or descriptive media metadata is still valuable before the audio
            // renderer has reported a complete Format object.
            details.takeIf {
                it.bitrateBps != null || it.sampleRateHz != null || it.mimeType != null ||
                    it.durationMs != null || it.albumTitle != null
            }
        } catch (error: Exception) {
            Log.d(TAG, "Current audio format is not available yet", error)
            null
        }
    }

    @OptIn(UnstableApi::class)
    private fun refreshMediaNotification() {
        if (!::handler.isInitialized) return
        handler.post {
            if (mediaSession != null) {
                try {
                    // Artwork can arrive after the notification has already been posted.
                    // Rebuild it so legacy notifications receive their large icon and newer
                    // System UI sees the updated MediaItem metadata.
                    triggerNotificationUpdate()
                } catch (error: Exception) {
                    Log.w(TAG, "Unable to refresh the media notification artwork", error)
                }
            }
        }
    }

    private fun setSongMetadata(
        songName: String?,
        albumArt: Bitmap?,
        expectedSongId: String,
        requestGeneration: Long,
        persistArtwork: Boolean = true
    ) {
        val activeSong = viewModel?.currentSong?.value
        if (expectedSongId.isBlank() ||
            activeSong?.id?.toString() != expectedSongId ||
            requestGeneration != artworkRequestGeneration
        ) return

        currentSongName = songName?.takeIf { it.isNotBlank() } ?: activeSong.title
        currentAlbumArt = albumArt?.let {
            val size = min(it.width, it.height)
            Bitmap.createBitmap(it, (it.width - size) / 2, (it.height - size) / 2, size, size)
                .scale(512, 512, true)
        }
        currentAlbumArtSongId = expectedSongId.takeIf { currentAlbumArt != null }
        if (persistArtwork) persistCurrentSongArtwork(currentAlbumArt, expectedSongId)

        val mediaItem = if (isPlayerInitialized) player.currentMediaItem else null
        if (mediaItem != null && mediaItem.mediaId == expectedSongId) {
            val metadataBuilder = mediaItem.mediaMetadata.buildUpon()
                .setTitle(currentSongName)
                .setArtist(activeSong.artist.ifBlank { "Unknown Artist" })
            activeSong.thumbnailUrl?.takeIf { it.isNotBlank() }?.let {
                metadataBuilder.setArtworkUri(it.toUri())
            }
            currentAlbumArt?.let {
                val stream = java.io.ByteArrayOutputStream()
                it.compress(Bitmap.CompressFormat.PNG, 100, stream)
                metadataBuilder.setArtworkData(
                    stream.toByteArray(),
                    androidx.media3.common.MediaMetadata.PICTURE_TYPE_FRONT_COVER
                )
            }
            player.replaceMediaItem(
                player.currentMediaItemIndex,
                mediaItem.buildUpon().setMediaMetadata(metadataBuilder.build()).build()
            )
        }
        refreshMediaNotification()
    }

    private fun setSongMetadataFromCache(songName: String?, artworkFile: File, expectedSongId: String) {
        if (expectedSongId.isBlank()) return
        val requestGeneration = ++artworkRequestGeneration
        serviceScope.launch(Dispatchers.IO) {
            val cachedArtwork = BitmapFactory.decodeFile(artworkFile.absolutePath)
            if (cachedArtwork == null) artworkFile.delete()
            withContext(Dispatchers.Main) {
                if (cachedArtwork != null) {
                    setSongMetadata(
                        songName,
                        cachedArtwork,
                        expectedSongId,
                        requestGeneration,
                        persistArtwork = false
                    )
                } else {
                    val activeSong = viewModel?.currentSong?.value
                        ?.takeIf { it.id.toString() == expectedSongId } ?: return@withContext
                    when {
                        !activeSong.thumbnailUrl.isNullOrBlank() ->
                            setSongMetadataByUrl(activeSong.title, activeSong.thumbnailUrl)
                        activeSong.albumId > 0L ->
                            setSongMetadataById(activeSong.title, activeSong.albumId)
                        else -> setSongMetadata(
                            songName,
                            null,
                            expectedSongId,
                            requestGeneration,
                            persistArtwork = false
                        )
                    }
                }
            }
        }
    }

    fun setSongMetadataById(songName: String?, albumId: Long) {
        val expectedSongId = viewModel?.currentSong?.value?.id?.toString() ?: return
        val requestGeneration = ++artworkRequestGeneration
        setSongMetadata(songName, null, expectedSongId, requestGeneration)
        serviceScope.launch(Dispatchers.IO) {
            var albumArt: Bitmap? = null
            if (albumId > 0) {
                try {
                    val artUri = "content://media/external/audio/albumart/$albumId".toUri()
                    albumArt = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        contentResolver.loadThumbnail(artUri, Size(512, 512), null)
                    } else {
                        @Suppress("DEPRECATION") MediaStore.Images.Media.getBitmap(contentResolver, artUri)
                    }
                } catch (_: Exception) {}
            }
            withContext(Dispatchers.Main) {
                setSongMetadata(songName, albumArt, expectedSongId, requestGeneration)
            }
        }
    }

    fun setSongMetadataByUrl(songName: String?, url: String?) {
        val activeSong = viewModel?.currentSong?.value ?: return
        val expectedSongId = activeSong.id.toString()
        val requestGeneration = ++artworkRequestGeneration
        setSongMetadata(songName, null, expectedSongId, requestGeneration)

        val resolvedUrl = url?.takeIf { it.isNotBlank() }
            ?: activeSong.videoId?.takeIf { it.isNotBlank() }
                ?.let { "https://img.youtube.com/vi/$it/hqdefault.jpg" }
        if (resolvedUrl.isNullOrBlank()) return

        com.bumptech.glide.Glide.with(applicationContext)
            .asBitmap()
            .load(resolvedUrl)
            .override(512, 512)
            .into(object : com.bumptech.glide.request.target.CustomTarget<Bitmap>() {
                override fun onResourceReady(resource: Bitmap, transition: com.bumptech.glide.request.transition.Transition<in Bitmap>?) {
                    setSongMetadata(songName, resource, expectedSongId, requestGeneration)
                }
                override fun onLoadCleared(placeholder: android.graphics.drawable.Drawable?) {}
                override fun onLoadFailed(errorDrawable: android.graphics.drawable.Drawable?) {
                    setSongMetadata(songName, null, expectedSongId, requestGeneration)
                }
            })
    }

    fun isPlaying(): Boolean = player.isPlaying
    fun getCurrentSourceUri(): Uri? = originalSourceUri ?: currentSourceUri

    private fun loadAudioInternal(uri: Uri, keepPlayingUntilReady: Boolean = false) {
        cancelCurrentTrackCache()
        cacheAssetsSongId = null
        if (!keepPlayingUntilReady) {
            player.pause()
            player.stop()
            player.clearMediaItems()
        }

        if (isCrossfading) {
            nextPlayer?.stop()
            nextPlayer?.release()
            nextPlayer = null
            crossfadeAnimator?.cancel()
            crossfadeAnimator = null
            isCrossfading = false
            crossfadeNextSongStarted = false
            player.volume = currentBaseVolume
        }

        currentSourceUri = uri
        isNextSongPreCached = false
        
        try {
            val scheme = uri.scheme
            if (scheme == "http" || scheme == "https" || scheme == "innertube") {
                Log.d(TAG, "Loading remote stream: ${uri.toString().take(80)}...")
            }
            
            val currentSong = viewModel?.currentSong?.value
            if (currentSong != null && !currentSong.videoId.isNullOrEmpty()) {
                telemetryManager.onSongChanged(currentSong.videoId!!, currentSong.duration)
            }
            
            val mediaItem = buildMediaItem(uri)
            val requestedStartPosition = pendingSeekPos
            // A Cache playlist item is cache-only only while it is still using its exact
            // cached URI. Switching that item to a freshly resolved video/audio stream must use
            // the network source, not an offline-only CacheDataSource.
            if (currentSong?.isCachedTrack == true && uri == currentSong.contentUri) {
                val cacheSource = buildCacheOnlyMediaSource(mediaItem)
                if (requestedStartPosition >= 0L) {
                    player.setMediaSource(cacheSource, requestedStartPosition)
                } else {
                    player.setMediaSource(cacheSource)
                }
            } else {
                if (requestedStartPosition >= 0L) {
                    player.setMediaItem(mediaItem, requestedStartPosition)
                } else {
                    player.setMediaItem(mediaItem)
                }
            }
            // Store the resume point inside the new Media3 media source transaction. This
            // survives video/audio swaps more reliably than seeking before prepare. Later
            // asynchronous cross-device resume requests still use the READY listener.
            if (requestedStartPosition >= 0L) pendingSeekPos = -1L

            // Effects/normalization were removed; every newly loaded track must start
            // with normal playback gain rather than inherit a stale crossfade volume.
            player.volume = currentBaseVolume.coerceIn(0f, 1f)
            player.prepare()

            if (shouldAutoPlay) {
                // Media3 manages focus from AudioAttributes. Do not gate playback on a
                // separate focus request that can be denied/delayed before service promotion.
                player.play()
                isPausedByFocusLoss = false
                shouldAutoPlay = false
            }

            // Proactively stack the next song for gapless transition
            handler.postDelayed({
                preloadNextSongIntoQueue()
            }, 200)
        } catch (e: Exception) {
            viewModel?.setLoading(false)
            Log.e(TAG, "Failed to load audio: ${e.message}")
        }
    }

    /**
     * Decides whether a failed remote stream is worth reopening in place before the player starts
     * hunting for another source. A URL the CDN explicitly rejected (bad HTTP status) or a local
     * file must not be reopened, so both keep the existing recovery ladder.
     */
    @OptIn(UnstableApi::class)
    private fun shouldRetryStreamInPlace(error: PlaybackException, sourceUri: Uri?): Boolean {
        val scheme = sourceUri?.scheme
        if (scheme != "http" && scheme != "https") return false
        return when (error.errorCode) {
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
            PlaybackException.ERROR_CODE_IO_UNSPECIFIED -> true
            else -> false
        }
    }

    /**
     * Detects a remote stream that has stopped making buffer progress even though playback is
     * still requested. Media3 normally reports errors for failed requests, but some CDN/network
     * stalls can remain in STATE_BUFFERING; in that case force a fresh signed URL and use the
     * same two compatible resolver paths as onPlayerError().
     */
    private fun updateBufferingHealth(nowMs: Long) {
        if (!isPlayerInitialized) return
        val wantsPlayback = player.playWhenReady
        val state = player.playbackState
        val bufferedPosition = player.bufferedPosition.coerceAtLeast(0L)
        playbackBufferAheadMs = (bufferedPosition - player.currentPosition.coerceAtLeast(0L))
            .coerceAtLeast(0L)
        playbackNeedsPriority = wantsPlayback &&
            (player.isPlaying || state == Player.STATE_BUFFERING)

        if (!wantsPlayback || state != Player.STATE_BUFFERING) {
            bufferingStartedAtMs = 0L
            lastBufferProgressAtMs = 0L
            lastObservedBufferedPositionMs = 0L
            if (!wantsPlayback) bufferingRecoveryPending = false
            return
        }

        if (bufferingStartedAtMs == 0L) {
            bufferingStartedAtMs = nowMs
            lastBufferProgressAtMs = nowMs
            lastObservedBufferedPositionMs = bufferedPosition
            return
        }

        if (bufferedPosition >= lastObservedBufferedPositionMs + 750L) {
            lastObservedBufferedPositionMs = bufferedPosition
            lastBufferProgressAtMs = nowMs
        }

        val stalledLongEnough = nowMs - bufferingStartedAtMs >= BUFFER_STALL_TIMEOUT_MS &&
            nowMs - lastBufferProgressAtMs >= BUFFER_STALL_NO_PROGRESS_MS
        val cooldownComplete = nowMs - lastBufferRecoveryAtMs >= BUFFER_RECOVERY_COOLDOWN_MS
        if (!stalledLongEnough || !cooldownComplete || bufferingRecoveryPending) return

        val videoId = viewModel?.currentSong?.value?.videoId?.takeIf { it.isNotBlank() }
        if (videoId == null) {
            Log.w(TAG, "Local media remains buffering without progress; leaving its source untouched")
            return
        }

        bufferingRecoveryPending = true
        lastBufferRecoveryAtMs = nowMs
        val resumePosition = player.currentPosition.coerceAtLeast(0L)
        val nextStage = when {
            lastPlaybackRecoveryVideoId != videoId -> 1
            playbackRecoveryStage < 2 -> 2
            else -> 0
        }

        if (nextStage == 0) {
            bufferingRecoveryPending = false
            viewModel?.setLoading(false)
            com.subhadip.subhumusic.ui.SnackbarController.showMessage(
                "Playback is still stuck. Check your connection and tap Play to retry."
            )
            Log.e(TAG, "Buffering watchdog exhausted recovery for $videoId")
            return
        }

        lastPlaybackRecoveryVideoId = videoId
        playbackRecoveryStage = nextStage
        if (nextStage == 1) {
            forceWebRemixOnNextResolveVideoId = videoId
            Log.w(TAG, "Buffering watchdog recovery 1/2: requesting a fresh WEB_REMIX URL for $videoId")
            com.subhadip.subhumusic.ui.SnackbarController.showMessage("Refreshing the song stream…")
        } else {
            forceCompatibleFallbackOnNextResolveVideoId = videoId
            Log.w(TAG, "Buffering watchdog recovery 2/2: switching to a compatible AAC stream for $videoId")
            com.subhadip.subhumusic.ui.SnackbarController.showMessage("Switching to a compatible audio stream…")
        }

        YouTubeMusic.invalidateStreamUrl(videoId)
        handler.postDelayed({
            if (viewModel?.currentSong?.value?.videoId == videoId && player.playWhenReady) {
                isRecoveringPlaybackError = true
                try {
                    loadAndPlay("innertube://$videoId".toUri(), resumePosition)
                } finally {
                    isRecoveringPlaybackError = false
                }
            }
            bufferingRecoveryPending = false
            bufferingStartedAtMs = System.currentTimeMillis()
            lastBufferProgressAtMs = bufferingStartedAtMs
            lastObservedBufferedPositionMs = player.bufferedPosition.coerceAtLeast(0L)
        }, 200L)
    }

    private fun setupProgressTracking() {
        progressUpdateRunnable = object : Runnable {
            override fun run() {
                updateBufferingHealth(System.currentTimeMillis())
                if (player.playbackState != Player.STATE_IDLE && player.playbackState != Player.STATE_ENDED) {
                    val pos = player.currentPosition
                    val dur = player.duration
                    viewModel?.setCurrentPosition(pos.toInt())
                    if (dur > 0) viewModel?.setDuration(dur.toInt())

                    val nowMs = System.currentTimeMillis()
                    // Telemetry has second-level heartbeat semantics; update it once per second.
                    if (nowMs - lastTelemetryUpdateAtMs >= 1_000L) {
                        telemetryManager.updateProgress(pos, dur)
                        lastTelemetryUpdateAtMs = nowMs
                    }

                    // Persist a single position snapshot every five seconds. The old modulo test
                    // could persist repeatedly across the same 250ms boundary.
                    if (player.isPlaying && nowMs - lastPositionPersistedAtMs >= 5_000L) {
                        com.subhadip.subhumusic.util.PlaybackStateManager.savePosition(applicationContext, pos)
                        lastPositionPersistedAtMs = nowMs
                    }

                    if (player.isPlaying && nowMs - lastWidgetProgressUpdateAtMs >= 1_000L) {
                        lastWidgetProgressUpdateAtMs = nowMs
                        updateWidgetProgress(pos, dur)
                    }

                    if (player.isPlaying && crossfadeDurationMs > 0 && dur > 0 &&
                        (dur - pos) <= crossfadeDurationMs && !isCrossfading
                    ) {
                        startCrossfadeOut()
                    }

                    if (player.isPlaying && dur > 0 && !isNextSongPreCached &&
                        (pos.toFloat() / dur.toFloat() >= 0.8f)
                    ) {
                        isNextSongPreCached = true
                        viewModel?.let { vm ->
                            val songs = vm.songList.value
                            val nextIndex = vm.getNextSongIndex()
                            if (nextIndex >= 0 && nextIndex < songs.size) {
                                YouTubeMusic.preCacheNextSong(songs[nextIndex])
                            }
                        }
                    }
                }
                // Lyrics remain more responsive than normal playback, without the old 80ms
                // Compose update cadence that was excessive on slower devices.
                val intervalMs = if (viewModel?.isLyricsModeEnabled?.value == true && player.isPlaying) {
                    180L
                } else {
                    400L
                }
                handler.postDelayed(this, intervalMs)
            }
        }
        handler.post(progressUpdateRunnable)
    }

    private fun requestWidgetLyrics() {
        val vm = viewModel
        val activeSong = vm?.currentSong?.value
        if (vm != null && activeSong != null) {
            if (vm.syncedLyrics.value.isNullOrEmpty() && vm.plainLyrics.value.isNullOrBlank()) {
                vm.fetchLyricsForCurrentSong()
            }
            updateWidgetState(player.isPlaying)
            return
        }

        // A widget can be tapped while the Activity (and its ViewModel) is not bound.
        // Recover the current track from the active Media3 item and use the same lyrics
        // provider pipeline instead of leaving the lyrics page permanently blank.
        val item = player.currentMediaItem ?: return
        val title = item.mediaMetadata.title?.toString()?.trim().orEmpty()
        val artist = item.mediaMetadata.artist?.toString()?.trim().orEmpty()
        if (title.isBlank()) return
        val uri = item.localConfiguration?.uri
        val cachedMetadata = uri?.let { getCachedMediaMetadata(applicationContext, it.toString()) }
        val durationMs = player.duration.takeIf {
            it > 0L && it != androidx.media3.common.C.TIME_UNSET
        } ?: cachedMetadata?.durationMs ?: 0L

        com.subhadip.subhumusic.data.lyrics.LyricsRepository.getInstance(applicationContext).fetchLyrics(
            title = title,
            artist = artist.ifBlank { "Unknown Artist" },
            album = item.mediaMetadata.albumTitle?.toString(),
            durationMs = durationMs,
            filePath = uri?.toString(),
            videoId = cachedMetadata?.videoId,
            callback = object : com.subhadip.subhumusic.data.lyrics.LyricsRepository.ExtendedLyricsCallback {
                override fun onLyricsFound(result: com.subhadip.subhumusic.data.lyrics.LyricsResult) {
                    publishWidgetLyrics(result)
                }

                override fun onLyricsUpgraded(betterResult: com.subhadip.subhumusic.data.lyrics.LyricsResult) {
                    publishWidgetLyrics(betterResult)
                }

                override fun onLyricsNotFound(reason: String) {
                    publishWidgetLyrics(null, "Lyrics not found")
                }

                override fun onInstrumental() {
                    publishWidgetLyrics(null, "Instrumental")
                }

                override fun onSearchStatus(message: String) {
                    publishWidgetLyrics(null, message)
                }
            }
        )
    }

    private fun publishWidgetLyrics(
        result: com.subhadip.subhumusic.data.lyrics.LyricsResult?,
        fallbackText: String? = null
    ) {
        handler.post {
            val position = player.currentPosition.coerceAtLeast(0L)
            val duration = player.duration.coerceAtLeast(0L)
            val synced = result?.syncedLyrics
            val timedLine = if (!synced.isNullOrBlank()) {
                SpatialFlowWidgetProvider.findCurrentLyricLine(
                    com.subhadip.subhumusic.data.lyrics.LrcParser.parse(synced),
                    position.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
                )
            } else null
            val plain = result?.plainLyrics.orEmpty()
                .lineSequence()
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .take(4)
                .joinToString("\n")
            val text = timedLine?.takeIf { it.isNotBlank() }
                ?: plain.ifBlank { fallbackText.orEmpty() }
            if (text.isNotBlank()) {
                SpatialFlowWidgetProvider.updateAllWidgetsPartial(
                    this@AudioPlaybackService,
                    position.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
                    duration.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
                    text
                )
            }
        }
    }

    /**
     * Prefer time-synchronised lyrics; when only plain lyrics exist, show several readable
     * lines instead of replacing the widget content with "..." on every progress tick.
     */
    private fun currentWidgetLyricText(positionMs: Long): String {
        val vm = viewModel ?: return "..."
        val synced = vm.syncedLyrics.value
        if (!synced.isNullOrEmpty()) {
            return SpatialFlowWidgetProvider.findCurrentLyricLine(synced, positionMs.toInt())
                ?.takeIf { it.isNotBlank() } ?: "..."
        }
        val plain = vm.plainLyrics.value.orEmpty()
            .lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .take(4)
            .joinToString("\n")
        return plain.ifBlank { "..." }
    }

    private fun updateWidgetProgress(pos: Long, dur: Long) {
        SpatialFlowWidgetProvider.updateAllWidgetsPartial(
            this,
            pos.toInt(),
            dur.toInt(),
            currentWidgetLyricText(pos)
        )
    }

    fun updateWidgetState(isPlaying: Boolean) {
        val position = player.currentPosition.coerceAtLeast(0L)
        val duration = player.duration.coerceAtLeast(0L)
        val activeSong = viewModel?.currentSong?.value
        val item = player.currentMediaItem
        val song = activeSong ?: item?.let { mediaItem ->
            val uri = mediaItem.localConfiguration?.uri
            val id = mediaItem.mediaId.toLongOrNull()
                ?: uri?.toString()?.hashCode()?.toLong()
                ?: return@let null
            com.subhadip.subhumusic.model.SongItem(
                id,
                mediaItem.mediaMetadata.title?.toString()?.ifBlank { "SubhuMusic" } ?: "SubhuMusic",
                mediaItem.mediaMetadata.artist?.toString()?.ifBlank { "Unknown Artist" } ?: "Unknown Artist",
                -1L,
                uri?.toString(),
                duration,
                System.currentTimeMillis()
            ).apply {
                if (uri != null) contentUri = uri
                thumbnailUrl = mediaItem.mediaMetadata.artworkUri?.toString()
            }
        }
        SpatialFlowWidgetProvider.updateAllWidgets(
            this,
            song,
            isPlaying,
            position.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
            duration.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
            currentWidgetLyricText(position)
        )
    }

    private fun setupMediaSession() {
        createNotificationChannel()
        val intent = Intent(this, com.subhadip.subhumusic.MainActivity::class.java)
        val pendingIntent = android.app.PendingIntent.getActivity(
            this, 0, intent,
            android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
        )

        // Force standard commands to be available so buttons show in System UI
        val forwardingPlayer = object : ForwardingPlayer(player) {
            override fun getAvailableCommands(): Player.Commands {
                return super.getAvailableCommands().buildUpon()
                    .add(COMMAND_SEEK_TO_NEXT)
                    .add(COMMAND_SEEK_TO_PREVIOUS)
                    .add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                    .add(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                    .add(COMMAND_SET_SHUFFLE_MODE)
                    .build()
            }

            override fun isCommandAvailable(command: Int): Boolean {
                return when (command) {
                    COMMAND_SEEK_TO_NEXT,
                    COMMAND_SEEK_TO_PREVIOUS,
                    COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                    COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
                    COMMAND_SET_SHUFFLE_MODE -> true
                    else -> super.isCommandAvailable(command)
                }
            }

            override fun setShuffleModeEnabled(shuffleModeEnabled: Boolean) {
                super.setShuffleModeEnabled(shuffleModeEnabled)
                viewModel?.let { vm ->
                    if (vm.isShuffleEnabled.value != shuffleModeEnabled) {
                        vm.setShuffleEnabled(shuffleModeEnabled)
                    }
                }
            }

            override fun seekToNext() { playNext() }
            override fun seekToPrevious() { playPrevious() }
            override fun seekToNextMediaItem() { playNext() }
            override fun seekToPreviousMediaItem() { playPrevious() }
        }

        val session = MediaSession.Builder(this, forwardingPlayer)
            .setId(TAG)
            .setCallback(mediaSessionCallback)
            .setSessionActivity(pendingIntent)
            .build()
            
        mediaSession = session
        addSession(session)

        setMediaNotificationProvider(CustomMediaNotificationProvider(this))
        updateMediaSessionCustomLayout()
    }

    private enum class NotificationPlaybackMode {
        SHUFFLE,
        LOOP_ONE,
        LOOP_ALL
    }

    private fun currentNotificationPlaybackMode(vm: PlayerSharedViewModel?): NotificationPlaybackMode {
        val repeatMode = vm?.repeatMode?.value ?: PlayerSharedViewModel.REPEAT_OFF
        val shuffleEnabled = vm?.isShuffleEnabled?.value == true
        return when {
            shuffleEnabled -> NotificationPlaybackMode.SHUFFLE
            repeatMode == PlayerSharedViewModel.REPEAT_ONE -> NotificationPlaybackMode.LOOP_ONE
            repeatMode == PlayerSharedViewModel.REPEAT_ALL -> NotificationPlaybackMode.LOOP_ALL
            else -> NotificationPlaybackMode.SHUFFLE
        }
    }

    private fun notificationPlaybackModeIcon(mode: NotificationPlaybackMode): Int {
        return when (mode) {
            NotificationPlaybackMode.SHUFFLE -> R.drawable.ic_shuffle_noti
            NotificationPlaybackMode.LOOP_ONE -> R.drawable.ic_repeat_one_noti
            NotificationPlaybackMode.LOOP_ALL -> R.drawable.ic_repeat_noti
        }
    }

    private fun cycleNotificationPlaybackMode() {
        val vm = viewModel ?: return
        val repeatMode = vm.repeatMode.value
        val shuffleEnabled = vm.isShuffleEnabled.value
        when {
            !shuffleEnabled && repeatMode == PlayerSharedViewModel.REPEAT_OFF -> {
                vm.setRepeatMode(PlayerSharedViewModel.REPEAT_OFF)
                vm.setShuffleEnabled(true)
            }
            shuffleEnabled -> {
                vm.setShuffleEnabled(false)
                vm.setRepeatMode(PlayerSharedViewModel.REPEAT_ONE)
            }
            repeatMode == PlayerSharedViewModel.REPEAT_ONE -> {
                vm.setShuffleEnabled(false)
                vm.setRepeatMode(PlayerSharedViewModel.REPEAT_ALL)
            }
            else -> {
                vm.setShuffleEnabled(false)
                vm.setRepeatMode(PlayerSharedViewModel.REPEAT_OFF)
            }
        }
        updateMediaSessionCustomLayout()
        updateWidgetState(player.isPlaying)
    }

    fun updateMediaSessionCustomLayout() {
        val session = mediaSession ?: return
        val vm = viewModel

        val mode = currentNotificationPlaybackMode(vm)
        val modeButton = CommandButton.Builder()
            .setDisplayName("Playback Mode")
            .setSessionCommand(CMD_CYCLE_PLAYBACK_MODE)
            .setIconResId(notificationPlaybackModeIcon(mode))
            .setEnabled(true)
            .build()
            
        val favIcon = if (vm?.isCurrentSongFavorite?.value == true) R.drawable.ic_favorite else R.drawable.ic_favorite_border
        val favButton = CommandButton.Builder()
            .setDisplayName("Favorite")
            .setSessionCommand(CMD_TOGGLE_FAV)
            .setIconResId(favIcon)
            .setEnabled(true)
            .build()
            
        session.setCustomLayout(listOf(modeButton, favButton))
    }

    private val mediaSessionCallback = object : MediaSession.Callback {
        override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
            val playerCommands = MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon()
                .add(Player.COMMAND_PLAY_PAUSE)
                .add(Player.COMMAND_SEEK_TO_NEXT)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                .build()

            val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
                .add(CMD_TOGGLE_LOOP)
                .add(CMD_CYCLE_PLAYBACK_MODE)
                .add(CMD_TOGGLE_FAV)
                .build()

            return MediaSession.ConnectionResult.accept(sessionCommands, playerCommands)
        }

        override fun onCustomCommand(session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {
            when (customCommand.customAction) {
                ACTION_TOGGLE_LOOP -> {
                    viewModel?.toggleLoopMode()
                    updateWidgetState(player.isPlaying)
                }
                ACTION_CYCLE_PLAYBACK_MODE -> {
                    cycleNotificationPlaybackMode()
                }
                ACTION_TOGGLE_FAV -> viewModel?.toggleFavorite()
            }
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }
    }

    private fun getActionIntent(action: String, requestCode: Int): android.app.PendingIntent {
        val intent = Intent(this, AudioPlaybackService::class.java).apply { this.action = action }
        return android.app.PendingIntent.getService(
            this, requestCode, intent, android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = android.app.NotificationChannel(
                "audio_playback_channel", "Audio Playback", android.app.NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Shows currently playing audio"
                setShowBadge(false)
                lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
                enableVibration(false)
                setSound(null, null)
            }
            val manager = getSystemService(NOTIFICATION_SERVICE) as android.app.NotificationManager
            manager.createNotificationChannel(channel)
        }
    }




    private fun requestAudioFocus(): Boolean {
        if (!audioFocusEnabled) return true
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val playbackAttrs = LegacyAudioAttributes.Builder()
                .setUsage(LegacyAudioAttributes.USAGE_MEDIA)
                .setContentType(LegacyAudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
            audioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(playbackAttrs)
                .setAcceptsDelayedFocusGain(true)
                .setOnAudioFocusChangeListener(audioFocusChangeListener)
                .build()
            audioManager?.requestAudioFocus(audioFocusRequest!!) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        } else {
            @Suppress("DEPRECATION")
            audioManager?.requestAudioFocus(audioFocusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        }
    }

    private fun abandonAudioFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest?.let { audioManager?.abandonAudioFocusRequest(it) }
        } else {
            @Suppress("DEPRECATION")
            audioManager?.abandonAudioFocus(audioFocusChangeListener)
        }
    }

    private fun startCrossfadeOut() {
        if (isCrossfading || nextPlayer == null) return
        isCrossfading = true
        crossfadeNextSongStarted = true

        val incomingPlayer = nextPlayer!!
        incomingPlayer.volume = 0f
        incomingPlayer.play()

        crossfadeAnimator = android.animation.ValueAnimator.ofFloat(0f, 1f).apply {
            duration = crossfadeDurationMs.toLong()
            addUpdateListener { animator ->
                val fraction = animator.animatedValue as Float
                player.volume = currentBaseVolume * (1f - fraction)
                incomingPlayer.volume = currentBaseVolume * fraction
            }
            addListener(object : android.animation.AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: android.animation.Animator) {
                    completeCrossfadeHandoff()
                }
            })
            start()
        }
    }

    private fun completeCrossfadeHandoff() {
        crossfadeAnimator = null
        val oldPlayer = player
        val newPlayer = nextPlayer ?: return

        player = newPlayer
        

        // Stop old player and release it
        oldPlayer.stop()
        oldPlayer.removeListener(mainPlayerListener)
        oldPlayer.release()

        // Re-initialize a fresh nextPlayer for the future
        nextPlayer = buildExoPlayer()
                    configurePlayerAudio(nextPlayer!!)

        // Apply listeners to the new primary player
        player.addListener(mainPlayerListener)
        mediaSession?.player = player

        // Re-attach hardware audio effects to the new audio session ID!

        isCrossfading = false
        crossfadeNextSongStarted = false

        // Inform the view model that a transition has occurred
        viewModel?.let { vm ->
            val nextIdx = vm.getNextSongIndex()
            if (nextIdx >= 0) {
                vm.updateSongIndexOnly(nextIdx)
                vm.songList.value.getOrNull(nextIdx)?.let { song ->
                    currentSongName = song.title
                    if (song.thumbnailUrl != null) {
                        setSongMetadataByUrl(song.title, song.thumbnailUrl)
                    } else {
                        setSongMetadataById(song.title, song.albumId)
                    }
                    if (!song.videoId.isNullOrEmpty()) {
                        telemetryManager.onSongChanged(song.videoId!!, song.duration)
                    }
                }
                // Preload the next song into the newly initialized nextPlayer
                handler.postDelayed({ preloadNextSongIntoQueue() }, 300)
            }
        }
    }

    private fun handlePlaybackCompleted() {
        if (isCrossfading && crossfadeNextSongStarted) return
        viewModel?.let { vm ->
            val endedSong = vm.currentSong.value
            val nextSong = vm.getNextSongIndex().let { index ->
                vm.songList.value.getOrNull(index)
            }
            cleanupEndedVideoCacheIfNeeded(endedSong, nextSong)
            vm.setCurrentPosition(0)
            handler.post { vm.playNextSong() }
        }
    }

    /**
     * Remove only the video URL(s) used by the finished video session. Audio cache variants
     * and artwork are deliberately retained. The short delay lets Media3 finish replacing the
     * ended item; a quick replay of the same cached video cancels this cleanup safely.
     */
    private fun cleanupEndedVideoCacheIfNeeded(
        endedSong: com.subhadip.subhumusic.model.SongItem?,
        nextSong: com.subhadip.subhumusic.model.SongItem?
    ) {
        val finishedSong = endedSong ?: return
        val endedVideoId = finishedSong.videoId?.takeIf { it.isNotBlank() } ?: return
        if (activeVideoCacheVideoId != endedVideoId) return
        if (nextSong?.videoId == endedVideoId) return

        val cacheUris = activeVideoCacheUris
        if (cacheUris.isEmpty()) {
            activeVideoCacheVideoId = null
            return
        }

        // ExoPlayer is main-looper confined. Inspect its active item here, then do disk/cache
        // removal on IO so cleanup cannot stall playback or access the player from the wrong thread.
        serviceScope.launch {
            delay(180L)
            val currentSong = viewModel?.currentSong?.value
            val currentUri = if (isPlayerInitialized) {
                player.currentMediaItem?.localConfiguration?.uri?.toString()
            } else null
            val sameVideoRestarted = currentSong?.videoId == endedVideoId &&
                currentUri != null && currentUri in cacheUris &&
                isPlayerInitialized &&
                player.playbackState != Player.STATE_ENDED
            if (sameVideoRestarted) return@launch

            val removed = withContext(Dispatchers.IO) {
                removeMediaCacheResources(applicationContext, cacheUris)
            }
            Log.i(TAG, "Removed " + removed + " temporary video cache resource(s) after '" +
                finishedSong.title + "' ended")
            if (activeVideoCacheVideoId == endedVideoId && activeVideoCacheUris == cacheUris) {
                activeVideoCacheVideoId = null
                activeVideoCacheUris = emptySet()
            }
        }
    }

    private fun loadAudioPreferences() {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        crossfadeDurationMs = (prefs.getFloat(KEY_CROSSFADE_DURATION, 0f) * 1000).toInt()
        audioFocusEnabled = prefs.getBoolean(KEY_AUDIO_FOCUS, true)
        if (::player.isInitialized) configurePlayerAudio(player)
        nextPlayer?.let(::configurePlayerAudio)
    }

    private fun setupPreferenceListener() {
        prefListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (KEY_CROSSFADE_DURATION == key || KEY_AUDIO_FOCUS == key) loadAudioPreferences()
            if (com.subhadip.subhumusic.ui.SettingsViewModel.KEY_VOLUME_NORMALIZATION_ENABLED == key || 
                com.subhadip.subhumusic.ui.SettingsViewModel.KEY_TARGET_LUFS == key) {
                }
        }
    }

    private fun isAutoplayEnabled(): Boolean =
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean("autoplay_enabled", true)

    /**
     * Load a muted visual preview without replacing the main audio item. This lets the
     * original audio continue playing while Media3 buffers the video renderer.
     */
    private fun loadVideoWithMuxedStream(
        videoUrl: String,
        startPositionMs: Long,
        autoPlay: Boolean,
        videoMimeType: String?
    ) {
        if (!isPlayerInitialized || videoUrl.isBlank()) return
        val videoUri = videoUrl.toUri()
        viewModel?.setLoading(true)

        try {
            val mediaItem = buildMediaItem(videoUri).buildUpon()
                .setMimeType(videoMimeType?.takeIf { it.isNotBlank() } ?: "video/mp4")
                .build()
            val sourceFactory = androidx.media3.exoplayer.source.DefaultMediaSourceFactory(
                createCacheDataSourceFactory(applicationContext)
            )
            val source = sourceFactory.createMediaSource(mediaItem)
            val preview = getOrCreateVideoPlayer()
            preview.volume = 0f
            preview.setMediaSource(source, startPositionMs.coerceAtLeast(0L))
            preview.prepare()
            preview.playWhenReady = autoPlay
            if (autoPlay) preview.play() else preview.pause()
            lastVideoSeekAtMs = System.currentTimeMillis()

            handler.removeCallbacks(videoSyncRunnable)
            handler.postDelayed(videoSyncRunnable, 700L)
            Log.d(
                TAG,
                "Loaded muted video preview: mime=${videoMimeType ?: "video/mp4"}, " +
                    "start=${startPositionMs}ms autoPlay=${autoPlay}; audio player left untouched"
            )
        } catch (error: Exception) {
            viewModel?.setLoading(false)
            releaseVideoPlayer()
            Log.e(TAG, "Could not load muted video preview", error)
            throw error
        }
    }

    /**
     * Adaptive video-only streams are sufficient here: the main audio player is already
     * supplying the soundtrack, so downloading a second audio stream would waste bandwidth.
     */
    @Suppress("UNUSED_PARAMETER")
    private fun loadVideoWithSeparateAudio(
        videoUrl: String,
        audioUrl: String,
        startPositionMs: Long,
        autoPlay: Boolean,
        videoMimeType: String? = null,
        audioMimeType: String? = null
    ) {
        loadVideoWithMuxedStream(
            videoUrl = videoUrl,
            startPositionMs = startPositionMs,
            autoPlay = autoPlay,
            videoMimeType = videoMimeType
        )
    }

    /**
     * Show a muted video preview for the current song while the primary audio ExoPlayer
     * remains untouched and authoritative for transport, position, and audible output.
     */
    fun setVideoMode(enabled: Boolean) {
        val vm = viewModel ?: return
        val song = vm.currentSong.value ?: return
        val videoId = song.videoId?.takeIf { it.isNotBlank() } ?: run {
            com.subhadip.subhumusic.ui.SnackbarController.showMessage("No online video is available for this track.")
            return
        }
        if (!isPlayerInitialized || isResolvingVideoMode) return

        if (!enabled) {
            if (!vm.isVideoMode.value) return
            releaseVideoPlayer()
            vm.setVideoModeState(false)
            vm.setLoading(false)
            return
        }

        if (vm.isVideoMode.value) return
        markVideoModeUsed()
        val songId = song.id
        isResolvingVideoMode = true
        vm.setLoading(true)
        // Do not pause, stop or replace the primary audio player while resolving the video.
        serviceScope.launch {
            try {
                val videoOption = withContext(Dispatchers.IO) {
                    com.subhadip.subhumusic.data.innertube.NewPipeStreamExtractor.getDataSaverVideoOption(videoId)
                }

                if (viewModel?.currentSong?.value?.id != songId) {
                    vm.setLoading(false)
                    return@launch
                }
                if (videoOption == null) {
                    vm.setLoading(false)
                    com.subhadip.subhumusic.ui.SnackbarController.showMessage(
                        "No video available for this track."
                    )
                    return@launch
                }

                // Audio has continued during extraction; start the video preview at its live position.
                val startPositionMs = captureVideoModePosition(vm)
                val shouldAutoPlay = player.playWhenReady
                activeVideoCacheVideoId = videoId
                activeVideoCacheUris = setOf(videoOption.url)
                activeVideoPlayerSongId = songId
                vm.setVideoModeState(true)
                vm.setVideoPlaybackMetadata(
                    com.subhadip.subhumusic.viewmodel.VideoPlaybackMetadata(
                        title = videoOption.videoTitle?.takeIf { it.isNotBlank() } ?: song.title,
                        uploader = videoOption.videoUploader?.takeIf { it.isNotBlank() } ?: song.artist,
                        durationMs = videoOption.durationMs.takeIf { it > 0L } ?: song.duration,
                        resolution = videoOption.label,
                        mimeType = videoOption.mimeType,
                        description = videoOption.videoDescription,
                        viewCount = videoOption.videoViewCount,
                        likeCount = videoOption.videoLikeCount,
                        uploadDate = videoOption.videoUploadDate,
                        thumbnailUrl = videoOption.videoThumbnailUrl,
                        uploaderUrl = videoOption.videoUploaderUrl
                    )
                )
                if (videoOption.usesSeparateAudio) {
                    loadVideoWithSeparateAudio(
                        videoUrl = videoOption.url,
                        audioUrl = videoOption.audioUrl.orEmpty(),
                        startPositionMs = startPositionMs,
                        autoPlay = shouldAutoPlay,
                        videoMimeType = videoOption.mimeType,
                        audioMimeType = videoOption.audioMimeType
                    )
                } else {
                    loadVideoWithMuxedStream(
                        videoUrl = videoOption.url,
                        startPositionMs = startPositionMs,
                        autoPlay = shouldAutoPlay,
                        videoMimeType = videoOption.mimeType
                    )
                }
            } catch (error: Exception) {
                releaseVideoPlayer()
                vm.setLoading(false)
                vm.setVideoModeState(false)
                Log.w(TAG, "Video preview switch failed for $videoId; audio remains active", error)
                com.subhadip.subhumusic.ui.SnackbarController.showMessage(
                    "Could not load video. Audio playback continues."
                )
            } finally {
                isResolvingVideoMode = false
            }
        }
    }

    /**
     * Switch only the muted video preview quality. The audible audio player continues
     * without a source transition, interruption, or independent controller state.
     */
    fun setVideoStreamQuality(
        streamUrl: String,
        audioUrl: String? = null,
        videoMimeType: String? = null,
        audioMimeType: String? = null
    ) {
        val vm = viewModel ?: return
        if (!isPlayerInitialized || !vm.isVideoMode.value || streamUrl.isBlank()) return
        val song = vm.currentSong.value ?: return
        val videoId = song.videoId?.takeIf { it.isNotBlank() } ?: return
        val position = captureVideoModePosition(vm)
        val shouldAutoPlay = player.playWhenReady
        if (activeVideoCacheVideoId != videoId) {
            activeVideoCacheVideoId = videoId
            activeVideoCacheUris = emptySet()
        }
        activeVideoCacheUris = activeVideoCacheUris + streamUrl
        if (!audioUrl.isNullOrBlank()) {
            loadVideoWithSeparateAudio(
                videoUrl = streamUrl,
                audioUrl = audioUrl,
                startPositionMs = position,
                autoPlay = shouldAutoPlay,
                videoMimeType = videoMimeType,
                audioMimeType = audioMimeType
            )
        } else {
            loadVideoWithMuxedStream(
                videoUrl = streamUrl,
                startPositionMs = position,
                autoPlay = shouldAutoPlay,
                videoMimeType = videoMimeType
            )
        }
    }

    private fun captureVideoModePosition(vm: PlayerSharedViewModel): Long {
        val fallbackPosition = vm.currentPosition.value.toLong().coerceAtLeast(0L)
        if (!isPlayerInitialized || player.currentMediaItem == null || player.playbackState == Player.STATE_IDLE) {
            return fallbackPosition
        }
        return player.currentPosition.coerceAtLeast(0L)
    }

    fun getPlayerInstance(): ExoPlayer = player

    fun getVideoPlayerInstance(): ExoPlayer? = videoPlayer

    inner class LocalBinder : Binder() {
        fun getService(): AudioPlaybackService = this@AudioPlaybackService
    }

    @OptIn(UnstableApi::class)
    private inner class CustomMediaNotificationProvider(context: Context) : 
        DefaultMediaNotificationProvider(context) {
        
        override fun addNotificationActions(
            mediaSession: MediaSession,
            mediaButtons: com.google.common.collect.ImmutableList<CommandButton>,
            notificationBuilder: androidx.core.app.NotificationCompat.Builder,
            actionFactory: androidx.media3.session.MediaNotification.ActionFactory
        ): IntArray {
            val isPlaying = player.isPlaying
            Log.d(TAG, "Notification update: isPlaying=$isPlaying, song=$currentSongName")
            
            // Explicitly set channel and properties to match Java example exactly
            notificationBuilder.setSmallIcon(R.drawable.ic_music_note)
            val activeMediaItem = player.currentMediaItem
            val activeMetadata = activeMediaItem?.mediaMetadata
            val notificationTitle = activeMetadata?.title?.toString()
                ?.takeIf { it.isNotBlank() } ?: currentSongName
            val notificationArtist = activeMetadata?.artist?.toString()
                ?.takeIf { it.isNotBlank() } ?: "Now Playing"
            val notificationArtwork = currentAlbumArt?.takeIf {
                !activeMediaItem?.mediaId.isNullOrBlank() &&
                    currentAlbumArtSongId == activeMediaItem?.mediaId
            }
            notificationBuilder.setContentTitle(notificationTitle)
            notificationBuilder.setContentText(notificationArtist)
            notificationBuilder.setSubText("SubhuMusic")
            notificationBuilder.setChannelId("audio_playback_channel")
            notificationBuilder.setOngoing(isPlaying)
            notificationBuilder.setPriority(androidx.core.app.NotificationCompat.PRIORITY_HIGH)
            notificationBuilder.setVisibility(androidx.core.app.NotificationCompat.VISIBILITY_PUBLIC)
            notificationBuilder.setOnlyAlertOnce(true)
            notificationBuilder.setShowWhen(false)
            notificationBuilder.setCategory(androidx.core.app.NotificationCompat.CATEGORY_TRANSPORT)
            
            // Do not clear Media3's metadata artwork when our asynchronous bitmap has not
            // arrived yet. Only replace the provider's icon with a confirmed matching cover.
            notificationArtwork?.let(notificationBuilder::setLargeIcon)

            // Order: Mode | Prev | Play | Next | Fav
            notificationBuilder.clearActions()
            
            // 0: Playback mode cycle: Shuffle -> Loop One -> Loop
            val mode = currentNotificationPlaybackMode(viewModel)
            notificationBuilder.addAction(
                notificationPlaybackModeIcon(mode),
                "Mode",
                getActionIntent(ACTION_CYCLE_PLAYBACK_MODE, 10)
            )
            
            // 1: Previous
            notificationBuilder.addAction(android.R.drawable.ic_media_previous, "Previous", getActionIntent(ACTION_PREVIOUS, 11))
            
            // 2: Play/Pause
            notificationBuilder.addAction(
                if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play, 
                if (isPlaying) "Pause" else "Play", 
                if (isPlaying) getActionIntent(ACTION_PAUSE, 12) else getActionIntent(ACTION_PLAY, 13)
            )
            
            // 3: Next
            notificationBuilder.addAction(android.R.drawable.ic_media_next, "Next", getActionIntent(ACTION_NEXT, 14))
            
            // 4: Favorite
            val favIcon = if (viewModel?.isCurrentSongFavorite?.value == true) R.drawable.ic_favorite else R.drawable.ic_favorite_border
            notificationBuilder.addAction(favIcon, "Favorite", getActionIntent(ACTION_TOGGLE_FAV, 15))
            
            // Compact view indices (Prev, Play, Next)
            val style = androidx.media3.session.MediaStyleNotificationHelper.MediaStyle(mediaSession)
                .setShowActionsInCompactView(1, 2, 3)
            notificationBuilder.setStyle(style)

            return intArrayOf(1, 2, 3)
        }
    }

}


@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
private class AdjustableCacheEvictor(initialEnabled: Boolean, initialMaxBytes: Long) : CacheEvictor {
    private val lock = Any()
    private val spans = TreeSet<CacheSpan>(Comparator { a, b ->
        val touched = a.lastTouchTimestamp.compareTo(b.lastTouchTimestamp)
        if (touched != 0) touched else {
            val keyOrder = a.key.compareTo(b.key)
            if (keyOrder != 0) keyOrder else a.position.compareTo(b.position)
        }
    })
    @Volatile private var enabled = initialEnabled
    @Volatile private var maxBytes = initialMaxBytes
    @Volatile private var initialized = false
    @Volatile private var activeCache: Cache? = null

    override fun requiresCacheSpanTouches(): Boolean = true
    override fun onCacheInitialized() {
        initialized = true
        activeCache?.let { evictIfNeeded(it) }
    }
    override fun onStartFile(cache: Cache, key: String, position: Long, length: Long) {
        activeCache = cache
        if (initialized) evictIfNeeded(cache, length.coerceAtLeast(0L))
    }
    override fun onSpanAdded(cache: Cache, span: CacheSpan) {
        activeCache = cache
        synchronized(lock) { spans.add(span) }
        if (initialized) evictIfNeeded(cache)
    }
    override fun onSpanRemoved(cache: Cache, span: CacheSpan) {
        activeCache = cache
        synchronized(lock) { spans.remove(span) }
    }
    override fun onSpanTouched(cache: Cache, oldSpan: CacheSpan, newSpan: CacheSpan) {
        activeCache = cache
        synchronized(lock) { spans.remove(oldSpan); spans.add(newSpan) }
        if (initialized) evictIfNeeded(cache)
    }
    fun configure(cache: Cache, enabled: Boolean, maxBytes: Long) {
        this.enabled = enabled
        this.maxBytes = maxBytes.coerceAtLeast(1L)
        activeCache = cache
        // Spans are tracked by onSpanAdded/onSpanRemoved callbacks from SimpleCache. Avoid
        // cache.keys/getCachedSpans scans here: they duplicate SimpleCache's startup index scan.
        if (initialized) evictIfNeeded(cache)
    }
    fun refresh(cache: Cache) {
        activeCache = cache
        synchronized(lock) {
            spans.clear()
            cache.keys.forEach { key -> spans.addAll(cache.getCachedSpans(key)) }
        }
        if (initialized) evictIfNeeded(cache)
    }
    private fun evictIfNeeded(cache: Cache, incomingBytes: Long = 0L) {
        while (true) {
            val removeOne = synchronized(lock) { !enabled || cache.cacheSpace + incomingBytes > maxBytes }
            if (!removeOne) return
            val oldest = synchronized(lock) { if (spans.isEmpty()) null else spans.pollFirst() } ?: return
            try { cache.removeSpan(oldest) }
            catch (error: Exception) { android.util.Log.w("SubhuMusicCache", "Unable to evict cached audio", error) }
        }
    }
}
