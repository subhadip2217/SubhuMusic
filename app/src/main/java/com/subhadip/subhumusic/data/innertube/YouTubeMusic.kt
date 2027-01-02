@file:OptIn(DelicateCoroutinesApi::class)
@file:Suppress("DeferredResultUnused")

package com.subhadip.subhumusic.data.innertube

import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlin.time.Duration.Companion.milliseconds

/**
 * High-level YouTube Music API facade.
 * Provides clean, type-safe methods for all YouTube Music operations.
 * This is the main entry point for online music features.
 */
object YouTubeMusic {

    private const val TAG = "YouTubeMusic"

    // Intelligent Streaming Performance Caches
    private val streamUrlCache = ConcurrentHashMap<String, Pair<String, Long>>()
    private data class ActiveStreamRequest(
        val generation: Long,
        val deferred: Deferred<Result<String>>
    )
    private val activeStreamRequests = ConcurrentHashMap<String, ActiveStreamRequest>()
    private val streamSelectionGeneration = AtomicLong(0L)
    // Signed googlevideo URLs are short-lived; cache only until the provider expiry (with a margin).
    private const val CACHE_TTL = StreamUrlCachePolicy.MAX_CACHE_TTL_MS

    /** Head start for the InnerTube JSON clients before the watch-page extractor joins the race. */
    private const val NEWPIPE_RACE_HEAD_START_MS = 350L

    // Safety net for the concurrent resolver. Each source already bounds itself (InnerTube uses a
    // short-deadline HTTP client, NewPipe has its own downloader timeouts), so this only stops a
    // wedged source from holding the player forever.
    private const val STREAM_RACE_DEADLINE_MS = 15_000L

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // ==== Persisted stream URLs ====
    // The in-memory cache only helps inside one process. Persisting the signed URL means the very
    // first tap after an app restart is instant too, which is how the YouTube Music client behaves.
    // Entries keep their provider expiry (checked on every read), so a stale URL is never used.
    private const val PREFS_STREAM_URLS = "stream_url_cache"
    private const val PERSISTED_URL_PREFIX = "url_"
    private const val PERSISTED_URL_SEPARATOR = "|"
    private const val PERSISTED_COMPACTION_THRESHOLD = 200

    @Volatile private var streamUrlContext: android.content.Context? = null
    @Volatile private var persistedUrlWrites = 0

    /** Binds application storage so resolved URLs survive a process restart. */
    fun attachContext(context: android.content.Context) {
        streamUrlContext = context.applicationContext
    }

    private fun streamUrlPrefs(): android.content.SharedPreferences? =
        streamUrlContext?.getSharedPreferences(PREFS_STREAM_URLS, android.content.Context.MODE_PRIVATE)

    private fun readPersistedUrl(
        videoId: String,
        requestGeneration: Long
    ): Pair<String, Long>? {
        if (streamSelectionGeneration.get() != requestGeneration) return null
        val prefs = streamUrlPrefs() ?: return null
        val stored = prefs.getString(PERSISTED_URL_PREFIX + videoId, null) ?: return null
        val separator = stored.lastIndexOf(PERSISTED_URL_SEPARATOR)
        if (separator <= 0) return null
        val url = stored.substring(0, separator)
        val expiresAt = stored.substring(separator + 1).toLongOrNull() ?: return null
        if (url.isBlank() || !StreamUrlCachePolicy.isFresh(expiresAt)) {
            prefs.edit().remove(PERSISTED_URL_PREFIX + videoId).apply()
            return null
        }
        return url to expiresAt
    }

    private fun persistUrl(videoId: String, url: String, expiresAtMs: Long) {
        if (url.isBlank()) return
        // Do not persist a URL that is about to expire: the write would only cost startup work.
        if (!StreamUrlCachePolicy.isFresh(expiresAtMs, System.currentTimeMillis() + 30_000L)) return
        val prefs = streamUrlPrefs() ?: return
        val editor = prefs.edit()
            .putString(
                PERSISTED_URL_PREFIX + videoId,
                url + PERSISTED_URL_SEPARATOR + expiresAtMs
            )
        if (++persistedUrlWrites >= 25) {
            persistedUrlWrites = 0
            editor.apply()
            appScope.launch { compactPersistedUrls() }
            return
        }
        editor.apply()
    }

    /** Drops expired entries so the preference file cannot grow without bound. */
    private fun compactPersistedUrls() {
        val prefs = streamUrlPrefs() ?: return
        val entries = prefs.all.filterKeys { it.startsWith(PERSISTED_URL_PREFIX) }
        if (entries.size < PERSISTED_COMPACTION_THRESHOLD) return
        val now = System.currentTimeMillis()
        val editor = prefs.edit()
        var removals = 0
        for ((key, value) in entries) {
            val stored = value as? String ?: continue
            val separator = stored.lastIndexOf(PERSISTED_URL_SEPARATOR)
            val expiresAt = if (separator <= 0) 0L else {
                stored.substring(separator + 1).toLongOrNull() ?: 0L
            }
            if (expiresAt <= now || separator <= 0) {
                editor.remove(key)
                removals++
            }
        }
        if (removals > 0) editor.apply()
    }

    private fun clearPersistedUrls() {
        streamUrlPrefs()?.edit()?.clear()?.apply()
    }

    private fun cleanExpiredCache() {
        val now = System.currentTimeMillis()
        // ConcurrentHashMap entry removeIf is API 24+ on Android. Conditional
        // remove(key, value) is available on API 23 and remains race-safe.
        for ((key, value) in streamUrlCache.entries) {
            if (value.second < now) {
                streamUrlCache.remove(key, value)
            }
        }
    }

    /**
     * Proactively resolve and cache the streaming URL in the background.
     * Eliminates click-to-play lag entirely for predicted next tracks.
     */
    @JvmStatic
    fun prefetch(videoId: String?) {
        if (videoId.isNullOrEmpty()) return
        // Fire-and-forget resolution call leveraging our deduplicated cache chain
        appScope.launch {
            try {
                getStreamUrl(videoId)
                Log.d(TAG, "Successfully prefetched stream cache for: $videoId")
            } catch (_: Exception) {
                // Prefetch failures are non-critical, silent ignore
            }
        }
    }

    // ========== Search ==========

    /**
     * Search YouTube Music for songs, albums, artists, playlists.
     * Returns mixed results (all types) when no filter is specified.
     */
    suspend fun search(query: String, filter: SearchFilter? = null): Result<SearchResult> =
        withContext(Dispatchers.IO) {
            runCatching {
                kotlinx.coroutines.withTimeout(15000L.milliseconds) {
                    val parsed = when (filter) {
                        SearchFilter.LIVE -> InnerTubeParser.parseLiveSearchResponse(
                            InnerTubeClient.liveSearch(query.trim(), anonymous = true)
                        )
                        SearchFilter.VIDEOS -> searchVideos(query.trim())
                            ?: throw IllegalStateException("YouTube video search returned no results.")
                        else -> InnerTubeParser.parseSearchResponse(
                            InnerTubeClient.search(query.trim(), filter?.value, anonymous = true)
                        )
                    }

                    val typedItems = when (filter) {
                        SearchFilter.VIDEOS -> parsed.items.map { item ->
                            if (item is SearchItem.Song) SearchItem.Song(item.song.copy(isVideo = true)) else item
                        }
                        SearchFilter.EPISODES -> parsed.items.map { item ->
                            if (item is SearchItem.Song) SearchItem.Song(item.song.copy(isEpisode = true)) else item
                        }
                        SearchFilter.PODCASTS -> parsed.items.map { item ->
                            if (item is SearchItem.Playlist) SearchItem.Playlist(item.playlist.copy(isPodcast = true)) else item
                        }
                        else -> parsed.items
                    }
                    if (typedItems.isEmpty()) {
                        Log.w(TAG, "Search returned a response but no parsed items for query: $query filter=$filter")
                    }
                    parsed.copy(items = typedItems)
                }
            }
        }

    /**
     * Race standard YouTube video search against the previous YouTube Music Videos filter.
     * Whichever source returns usable results first wins; the slower request is cancelled.
     */
    private suspend fun searchVideos(query: String, continuation: String? = null): SearchResult? {
        val attempts: List<suspend () -> SearchResult?> = listOf(
            {
                InnerTubeParser.parseVideosSearchResponse(
                    InnerTubeClient.videoSearch(query, continuation)
                ).takeIf { it.items.isNotEmpty() }
            },
            {
                val response = InnerTubeClient.search(
                    query,
                    SearchFilter.VIDEOS.value,
                    continuation,
                    anonymous = true
                )
                val parsed = InnerTubeParser.parseSearchResponse(response)
                val videos = parsed.items.mapNotNull { item ->
                    (item as? SearchItem.Song)?.let { SearchItem.Song(it.song.copy(isVideo = true)) }
                }
                parsed.copy(items = videos).takeIf { it.items.isNotEmpty() }
            }
        )
        return StreamRace.firstSuccess(attempts = attempts, deadlineMs = 9_500L)
    }

    /**
     * Prism-style Top results: request each YouTube Music category independently, then keep
     * the result groups separate so the UI can show songs as rows and browseable collections
     * as horizontal shelves. The unfiltered response supplies an extra best-match candidate.
     */
    suspend fun searchTop(query: String): Result<SearchResult> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(30000L.milliseconds) {
                coroutineScope {
                    val normalizedQuery = query.trim()
                    require(normalizedQuery.isNotEmpty()) { "Enter a search query." }

                    // Prism's strategy: independent searches for each result kind, plus
                    // YouTube Music's own unfiltered Top result card. Do not let a mixed,
                    // trend-heavy shelf decide what the query means.
                    val cardRequest = async(Dispatchers.IO) {
                        runCatching {
                            InnerTubeClient.search(normalizedQuery, anonymous = true)
                                .let(InnerTubeParser::parseTopSearchCard)
                        }.getOrNull()
                    }
                    val requests = SearchFilter.values().map { filter ->
                        filter to async(Dispatchers.IO) {
                            search(normalizedQuery, filter).getOrNull()?.items.orEmpty()
                        }
                    }

                    val results = requests.map { (filter, deferred) -> filter to deferred.await() }
                    val card = cardRequest.await()
                    if (results.all { it.second.isEmpty() } && card == null) {
                        throw IllegalStateException("No results were returned for this search.")
                    }

                    val ranked = SearchRank.rank(normalizedQuery, results, card)
                    ranked
                }
            }
        }
    }

    private fun searchItemKey(item: SearchItem): String = when (item) {
        is SearchItem.Song -> "song:" + item.song.videoId
        is SearchItem.Album -> "album:" + item.album.browseId
        is SearchItem.Artist -> "artist:" + item.artist.browseId
        is SearchItem.Playlist -> "playlist:" + item.playlist.playlistId
    }

    private fun normalizeSearchText(value: String): String =
        java.text.Normalizer.normalize(value.lowercase(), java.text.Normalizer.Form.NFD)
            .replace(Regex("\\p{Mn}+"), "")
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()

    /**
     * Load more search results using continuation token.
     */
    suspend fun searchContinuation(
        continuation: String,
        filter: SearchFilter? = null
    ): Result<SearchResult> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(9000L.milliseconds) {
                when (filter) {
                    SearchFilter.LIVE -> InnerTubeParser.parseLiveSearchResponse(
                        InnerTubeClient.liveSearch("", continuation)
                    )
                    SearchFilter.VIDEOS -> searchVideos("", continuation)
                        ?: throw IllegalStateException("No more video results were returned.")
                    else -> {
                        val response = InnerTubeClient.search("", filter?.value, continuation)
                        InnerTubeParser.parseSearchResponse(response)
                    }
                }
            }
        }
    }

    /**
     * Fetch both text completions and the songs, albums, artists or playlists YouTube attaches
     * to its suggestions response. Those entities are rendered as image rows while typing.
     */
    suspend fun searchSuggestionsWithItems(query: String): Result<SearchSuggestions> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(5000L.milliseconds) {
                InnerTubeParser.parseSearchSuggestions(InnerTubeClient.searchSuggestions(query))
            }
        }
    }

    /**
     * Get search suggestions as user types.
     */
    suspend fun searchSuggestions(query: String): Result<List<String>> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(2500L.milliseconds) {
                val response = InnerTubeClient.searchSuggestions(query)
                val suggestions = mutableListOf<String>()

                val contents = response.path("contents")?.asJsonArray
                contents?.forEach { section ->
                    val renderer = section.asJsonObject
                        .getAsJsonObject("searchSuggestionsSectionRenderer")
                    val sectionContents = renderer?.getAsJsonArray("contents")
                    sectionContents?.forEach { item ->
                        val suggestion = item.asJsonObject
                            .getAsJsonObject("searchSuggestionRenderer")
                            ?.path("suggestion.runs")?.asJsonArray
                            ?.joinToString("") { it.asJsonObject.get("text")?.asString ?: "" }
                        suggestion?.let { suggestions.add(it) }
                    }
                }
                suggestions
            }
        }
    }

    // ========== Player & Streaming ==========

    suspend fun player(
        videoId: String?,
        metadataOnly: Boolean = false
    ): Result<PlayerResult> = withContext(Dispatchers.IO) {
        runCatching {
            if (videoId.isNullOrEmpty()) throw IllegalArgumentException("Invalid videoId")

            cleanExpiredCache()

            coroutineScope {
                val newPipeDeferred = async(Dispatchers.IO) {
                    try {
                        NewPipeStreamExtractor.getPlayerResult(videoId, metadataOnly = metadataOnly)
                    } catch (e: Exception) {
                        Log.e("YouTubeTelemetry", "NewPipe stream extraction failed for $videoId: ${e.message}", e)
                        null
                    }
                }

                val trackingDeferred = async(Dispatchers.IO) {
                    var pbUrl: String? = null
                    var wtUrl: String? = null
                    if (!InnerTubeClient.cookie.isNullOrBlank()) {
                        try {
                            val playerJson = InnerTubeClient.playerWebRemix(videoId)
                            Log.d("YouTubeTelemetry", "playerWebRemix keys: ${playerJson.keySet()}")
                            if (playerJson.has("playabilityStatus")) {
                                Log.d("YouTubeTelemetry", "playabilityStatus: ${playerJson.getAsJsonObject("playabilityStatus")}")
                            }
                            val tracking = playerJson.getAsJsonObject("playbackTracking")
                            pbUrl = tracking?.getAsJsonObject("videostatsPlaybackUrl")?.get("baseUrl")?.asString
                            wtUrl = tracking?.getAsJsonObject("videostatsWatchtimeUrl")?.get("baseUrl")?.asString
                            Log.d("YouTubeTelemetry", "Fetched watch history URLs from WebRemix player: playbackUrl=$pbUrl, watchtimeUrl=$wtUrl")
                        } catch (e: Exception) {
                            Log.e("YouTubeTelemetry", "Failed to fetch watch history URLs from WebRemix player: ${e.message}", e)
                        }
                    }
                    Pair(pbUrl, wtUrl)
                }

                val newPipeResult = newPipeDeferred.await()
                val (playbackUrl, watchtimeUrl) = trackingDeferred.await()

                newPipeResult?.copy(
                    playbackUrl = playbackUrl,
                    watchtimeUrl = watchtimeUrl
                ) ?: PlayerResult(
                    videoId = videoId,
                    title = "Unknown",
                    artist = "Unknown Artist",
                    thumbnailUrl = null,
                    durationMs = 0,
                    streams = emptyList(),
                    likesCount = null,
                    playbackUrl = playbackUrl,
                    watchtimeUrl = watchtimeUrl
                )
            }
        }
    }

    /**
     * Atomically acquires the best audio stream URL for a given video ID.
     * Implements absolute deduped parallelism prevention and automatic caching.
     */
    suspend fun getStreamUrl(
        videoId: String?,
        promptForFormatChoice: Boolean = false
    ): Result<String> = coroutineScope {
        if (videoId.isNullOrEmpty()) return@coroutineScope Result.failure(IllegalArgumentException("Video ID null"))

        cleanExpiredCache()
        val requestGeneration = streamSelectionGeneration.get()

        // A cached URL is valid only for the current quality-preference generation. Every write is
        // scoped to that generation (invalidated when the listener changes format/bitrate), so a
        // prefetched URL is safe to reuse even when the request can prompt for a format choice.
        // Re-resolving it here used to throw away the prefetch and add its full latency to the tap.
        val cached = streamUrlCache[videoId]
        if (cached != null && StreamUrlCachePolicy.isFresh(cached.second) &&
            streamSelectionGeneration.get() == requestGeneration
        ) {
            return@coroutineScope Result.success(cached.first)
        }

        // Second chance: a URL resolved during a previous app session.
        val persisted = readPersistedUrl(videoId, requestGeneration)
        if (persisted != null) {
            streamUrlCache[videoId] = persisted
            Log.d(TAG, "Cache HIT (persisted URL) for $videoId")
            return@coroutineScope Result.success(persisted.first)
        }

        // Separate interactive and background requests so prefetch cannot consume a foreground
        // format-choice request before its dialog has a chance to appear.
        val id = videoId
        val requestKey = "$id#format-choice=$promptForFormatChoice"
        val activeTask = synchronized(activeStreamRequests) {
            val currentRequest = activeStreamRequests[requestKey]
            if (currentRequest != null && currentRequest.generation == requestGeneration) {
                currentRequest.deferred
            } else {
                val newDeferred = appScope.async(start = kotlinx.coroutines.CoroutineStart.LAZY) {
                try {
                    // Fast path, mirroring the SubhuMusic Web Player: every resolver runs at the
                    // same time and the first playable URL wins. The old chain ran NewPipe
                    // extraction first and only then the InnerTube clients, so a single slow
                    // resolver decided how long the listener stared at a buffering spinner.
                    var bestUrl: String? = try {
                        raceStreamSources(id)
                    } catch (userDecision: AudioFormatSelectionCancelledException) {
                        throw userDecision
                    } catch (unavailable: RequestedAudioFormatUnavailableException) {
                        throw unavailable
                    }

                    if (bestUrl.isNullOrEmpty()) {
                        // Nothing matched the configured container/bitrate yet. Only now is a
                        // format-choice question fair, because it needs the full stream list that
                        // the non-interactive race deliberately skipped.
                        Log.d(TAG, "Concurrent resolution found no matching stream for $id; retrying interactively")
                        bestUrl = try {
                            NewPipeStreamExtractor.getStreamUrl(id, allowFormatChoice = promptForFormatChoice)
                        } catch (extractorEx: Exception) {
                            if (extractorEx is AudioFormatSelectionCancelledException ||
                                extractorEx is RequestedAudioFormatUnavailableException
                            ) throw extractorEx
                            Log.e(TAG, "NewPipe extraction failed for $id; trying InnerTube fallback", extractorEx)
                            null
                        }

                        if (bestUrl.isNullOrEmpty()) {
                            Log.d(TAG, "NewPipe extractor returned empty for $id. Falling back to native InnerTube player client...")
                            try {
                                val playerJson = InnerTubeClient.player(id)
                                val parsed = InnerTubeParser.parsePlayerResponse(playerJson)
                                bestUrl = chooseInnerTubeStream(
                                    parsed = parsed,
                                    videoId = id,
                                    promptForFormatChoice = promptForFormatChoice
                                )
                                if (!bestUrl.isNullOrEmpty()) {
                                    Log.d(TAG, "Successfully resolved fallback stream via InnerTube player for $id")
                                }
                            } catch (fallbackEx: Exception) {
                                if (fallbackEx is AudioFormatSelectionCancelledException ||
                                    fallbackEx is RequestedAudioFormatUnavailableException
                                ) throw fallbackEx
                                Log.e(TAG, "InnerTube player fallback failed for $id: ${fallbackEx.message}")
                            }
                        }
                    }

                    if (!bestUrl.isNullOrEmpty()) {
                        // Commit successfully resolved URL to the memory cache and to disk, so the
                        // next app session does not pay for extraction again.
                        if (streamSelectionGeneration.get() == requestGeneration) {
                            val expiresAt = minOf(
                                System.currentTimeMillis() + CACHE_TTL,
                                StreamUrlCachePolicy.expiryFor(bestUrl)
                            )
                            streamUrlCache[id] = bestUrl to expiresAt
                            persistUrl(id, bestUrl, expiresAt)
                            warmUnthrottledUrl(id, bestUrl, requestGeneration)
                        }
                        Result.success(bestUrl)
                    } else {
                        Result.failure(IllegalStateException("Stream extraction total exhaustion"))
                    }
                } catch (e: Exception) {
                    Result.failure(e)
                } finally {
                    // Remove only this request generation; retain newer work for the same song.
                    synchronized(activeStreamRequests) {
                        val active = activeStreamRequests[requestKey]
                        if (active != null && active.generation == requestGeneration) {
                            activeStreamRequests.remove(requestKey, active)
                        }
                    }
                }
                }
                val request = ActiveStreamRequest(requestGeneration, newDeferred)
                activeStreamRequests[requestKey] = request
                newDeferred.start()
                newDeferred
            }
        }

        return@coroutineScope activeTask.await()
    }


    /**
     * Resolves a playable audio URL through every available source concurrently, the way the
     * SubhuMusic Web Player does it. Attempt order is irrelevant because they all run at once; the
     * fastest source that can serve the configured container wins and the others are cancelled.
     *
     * Attempts are deliberately non-interactive: a source that cannot honour the configured
     * container returns null instead of opening the format dialog. That keeps exactly one dialog
     * able to appear and stops a slow resolver from sitting in front of playback.
     */
    private suspend fun raceStreamSources(videoId: String): String? {
        // Audio-only extraction: StreamInfo's related-video and uploader collection is one extra
        // round trip that playback never uses, so the tap path skips it.
        val fastNewPipeAttempt: suspend () -> String? = {
            // Give the JSON clients a short head start. A NewPipe extraction has to download the
            // whole watch page, and on a mobile connection those megabytes compete with the audio
            // bytes the tap is waiting for. When the fast clients answer (the normal case) this
            // attempt is cancelled before it touches the network; when they are blocked or
            // rate-limited it still runs, an eighth of a second later.
            delay(NEWPIPE_RACE_HEAD_START_MS)
            NewPipeStreamExtractor.getFastAudioStreamUrl(videoId)
        }
        val nativeInnerTubeAttempt: suspend () -> String? = {
            val playerJson = InnerTubeClient.player(videoId)
            // No player-script evaluation here: the signed URL is playable as-is, exactly like a
            // browser would use it. That is what keeps the tap path free of multi-second work.
            val parsed = InnerTubeParser.parsePlayerResponse(
                playerJson,
                unthrottleAudioStreams = false
            )
            // The payload is already in memory: warm video qualities for free so switching to
            // video mode later needs no extraction at all.
            offerPlayerResponseToVideoCache(videoId, playerJson)
            pickInnerTubeAudioUrl(parsed)
        }
        val webRemixAttempt: suspend () -> String? = {
            // WEB_REMIX is the same client family a browser session uses, and it is an
            // independent route when the native clients get blocked or rate-limited.
            val playerJson = InnerTubeClient.playerWebRemix(videoId)
            val parsed = InnerTubeParser.parsePlayerResponse(
                playerJson,
                unthrottleAudioStreams = false
            )
            offerPlayerResponseToVideoCache(videoId, playerJson)
            pickInnerTubeAudioUrl(parsed)
        }

        val startedAtMs = System.currentTimeMillis()
        val resolved = StreamRace.firstSuccess(
            attempts = listOf(fastNewPipeAttempt, nativeInnerTubeAttempt, webRemixAttempt),
            deadlineMs = STREAM_RACE_DEADLINE_MS
        )
        Log.d(
            TAG,
            "Concurrent stream resolution for $videoId ${if (resolved != null) "succeeded" else "found nothing"} " +
                "in ${System.currentTimeMillis() - startedAtMs}ms"
        )
        return resolved
    }

    /**
     * Resolve YouTube's `n` throttling parameter for an already-resolved URL, in the background,
     * and replace the cached entry with the result.
     *
     * The tap path plays the signed URL untouched so the first sample arrives immediately. That
     * URL is throttled to a fraction of the CDN's throughput, which is fine for music bitrates but
     * leaves less headroom for a long track. Once the song is actually playing, this upgrades the
     * cache so replays, prefetched queue entries and the next app session start from the
     * unthrottled URL. The delay keeps the player-script download from competing with the audio
     * bytes the tap is waiting for.
     */
    private fun warmUnthrottledUrl(videoId: String, url: String, generation: Long) {
        if (!url.contains("n=")) return
        appScope.launch {
            try {
                delay(4_000L)
                if (streamSelectionGeneration.get() != generation) return@launch
                val warmed = InnerTubeParser.unthrottleStreamUrl(videoId, url)
                if (warmed.isBlank() || warmed == url) return@launch
                if (streamSelectionGeneration.get() != generation) return@launch
                val expiresAt = minOf(
                    System.currentTimeMillis() + CACHE_TTL,
                    StreamUrlCachePolicy.expiryFor(warmed)
                )
                streamUrlCache[videoId] = warmed to expiresAt
                persistUrl(videoId, warmed, expiresAt)
                Log.d(TAG, "Cached an unthrottled stream URL for $videoId")
            } catch (cancel: kotlinx.coroutines.CancellationException) {
                throw cancel
            } catch (error: Exception) {
                // A throttled but playable URL is better than none; never raise this to playback.
                Log.d(TAG, "Throttle warm-up skipped for $videoId: ${error.message}")
            }
        }
    }

    /**
     * Parses video qualities from a player payload the audio path already downloaded. This runs on
     * the background scope so the video-mode cache fills without adding work to the tap-to-play
     * request.
     */
    private fun offerPlayerResponseToVideoCache(videoId: String, playerJson: com.google.gson.JsonObject) {
        if (playerJson.entrySet().isEmpty()) return
        appScope.launch {
            try {
                NewPipeStreamExtractor.cacheVideoOptionsFromPlayerResponse(videoId, playerJson)
            } catch (_: Exception) {
                // Video qualities are optional; audio playback must never depend on them.
            }
        }
    }

    /**
     * Selects a stream matching the configured container/bitrate without prompting. A null result
     * simply means this source cannot serve the current settings.
     */
    private fun pickInnerTubeAudioUrl(parsed: PlayerResult?): String? {
        val audio = parsed?.streams.orEmpty()
            .filter { it.mimeType.contains("audio", ignoreCase = true) && it.url.isNotBlank() }
        if (audio.isEmpty()) return null

        val requestedFormat = NewPipeStreamExtractor.getPlaybackAudioFormat()
        val targetKbps = NewPipeStreamExtractor.getTargetBitrateKbps()
        val matching = audio.filter {
            NewPipeStreamExtractor.matchesAudioFormat(
                it.mimeType,
                preferredFormat = requestedFormat
            )
        }
        val candidates = when {
            requestedFormat == "auto" -> audio.filter {
                it.mimeType.contains("audio/mp4", ignoreCase = true)
            }.ifEmpty { audio }
            matching.isNotEmpty() -> matching
            else -> return null
        }

        return candidates.minByOrNull { stream ->
            val kbps = if (stream.bitrate > 1000) stream.bitrate / 1000 else stream.bitrate
            if (kbps > 0) kotlin.math.abs(kbps - targetKbps) else Int.MAX_VALUE
        }?.url
    }

    private suspend fun chooseInnerTubeStream(
        parsed: PlayerResult?,
        videoId: String,
        promptForFormatChoice: Boolean
    ): String? {
        val audio = parsed?.streams.orEmpty()
            .filter { it.mimeType.contains("audio", ignoreCase = true) && it.url.isNotBlank() }
        if (audio.isEmpty()) return null

        pickInnerTubeAudioUrl(parsed)?.let { return it }

        val requestedFormat = NewPipeStreamExtractor.getPlaybackAudioFormat()
        val targetKbps = NewPipeStreamExtractor.getTargetBitrateKbps()

        if (requestedFormat == "auto") return null
        if (!promptForFormatChoice) throw RequestedAudioFormatUnavailableException(requestedFormat)

        val options = audio.mapIndexed { index, stream ->
            val bitrateKbps = if (stream.bitrate > 1000) (stream.bitrate + 500) / 1000 else stream.bitrate
            AvailableAudioFormat(
                id = "innertube:$videoId:$index",
                url = stream.url,
                mimeType = stream.mimeType.substringBefore(';').trim(),
                codec = null,
                bitrateKbps = bitrateKbps,
                contentLength = stream.contentLength,
                formatLabel = audioFormatDisplayLabel(stream.mimeType)
            )
        }.sortedWith(compareByDescending<AvailableAudioFormat> { it.bitrateKbps }.thenBy { it.formatLabel })

        return AudioFormatSelectionCoordinator.choose(
            songTitle = parsed?.title ?: videoId,
            purpose = AudioFormatPurpose.PLAYBACK,
            requestedFormat = requestedFormat,
            targetBitrateKbps = targetKbps,
            options = options
        ).url
    }

    /**
     * Resolve an alternate audio URL through InnerTube directly, bypassing NewPipe and both
     * URL caches. This is deliberately reserved for recovery after Media3 rejected an extracted
     * URL; repeating the same resolver can otherwise return another URL of the same failing type.
     */
    suspend fun getStreamUrlFromInnerTube(videoId: String?): Result<String> =
        withContext(Dispatchers.IO) {
            runCatching {
                val id = videoId?.takeIf { it.isNotBlank() }
                    ?: throw IllegalArgumentException("Video ID is blank")
                val playerJson = InnerTubeClient.player(id)
                val parsed = InnerTubeParser.parsePlayerResponse(playerJson)
                val streams = parsed?.streams.orEmpty()
                    .filter { it.mimeType.contains("audio", ignoreCase = true) && !it.url.isNullOrBlank() }
                // The parser selects by configured format and bitrate, with a native-source
                // fallback when the preferred format is unavailable.
                streams.firstOrNull()
                    ?.url
                    ?.takeIf { it.startsWith("http", ignoreCase = true) }
                    ?: throw IllegalStateException("InnerTube returned no usable audio stream for $id")
            }
        }

    /**
     * Fast recovery after Media3 rejects a stream URL. WEB_REMIX and the native Android/iOS
     * InnerTube player clients are independent, so race them and use the first playable stream
     * rather than serially waiting for each client. Bypasses the URL cache that just failed.
     */
    suspend fun getFastRecoveryStreamUrl(videoId: String?): Result<String> =
        withContext(Dispatchers.IO) {
            runCatching {
                val id = videoId?.takeIf { it.isNotBlank() }
                    ?: throw IllegalArgumentException("Video ID is blank")
                val attempts: List<suspend () -> String?> = listOf(
                    {
                        pickInnerTubeAudioUrl(
                            InnerTubeParser.parsePlayerResponse(InnerTubeClient.player(id))
                        )
                    },
                    {
                        pickInnerTubeAudioUrl(
                            InnerTubeParser.parsePlayerResponse(InnerTubeClient.playerWebRemix(id))
                        )
                    }
                )
                StreamRace.firstSuccess(attempts = attempts, deadlineMs = 9_500L)
                    ?: throw IllegalStateException("No fast recovery stream was available for $id")
            }
        }

    /**
     * Resolve a playback URL using YouTube Music's WEB_REMIX player client.
     * This is a separate recovery route, used when Media3 rejects the initial stream.
     */
    suspend fun getStreamUrlFromWebRemix(videoId: String?): Result<String> =
        withContext(Dispatchers.IO) {
            runCatching {
                val id = videoId?.takeIf { it.isNotBlank() }
                    ?: throw IllegalArgumentException("Video ID is blank")
                val response = InnerTubeClient.playerWebRemix(id)
                val parsed = InnerTubeParser.parsePlayerResponse(response)
                val url = parsed?.streams.orEmpty()
                    .firstOrNull { it.mimeType.contains("audio", ignoreCase = true) }
                    ?.url
                    ?.takeIf { it.startsWith("https://", ignoreCase = true) }
                url ?: throw IllegalStateException("WEB_REMIX returned no usable audio stream for $id")
            }
        }

    /** Resolve a decoder-compatible NewPipe audio stream for the final recovery attempt. */
    suspend fun getCompatibleFallbackStreamUrl(videoId: String?): Result<String> =
        withContext(Dispatchers.IO) {
            runCatching {
                val id = videoId?.takeIf { it.isNotBlank() }
                    ?: throw IllegalArgumentException("Video ID is blank")
                NewPipeStreamExtractor.getFallbackAudioStreamUrl(id)
                    ?: throw IllegalStateException("No compatible fallback audio stream for $id")
            }
        }

    /**
     * Invalidate a possibly expired/broken stream URL so the next request re-runs extraction.
     */
    fun invalidateStreamUrl(videoId: String?) {
        if (videoId.isNullOrBlank()) return
        streamUrlCache.remove(videoId)
        streamUrlPrefs()?.let { prefs ->
            prefs.edit().remove(PERSISTED_URL_PREFIX + videoId).apply()
        }
        NewPipeStreamExtractor.clearVideoCache(videoId)
    }

    /**
     * Invalidate all quality-dependent URLs and extracted formats after a bitrate preference change.
     */
    fun invalidateAllStreamUrls() {
        streamSelectionGeneration.incrementAndGet()
        streamUrlCache.clear()
        synchronized(activeStreamRequests) {
            activeStreamRequests.clear()
        }
        clearPersistedUrls()
        NewPipeStreamExtractor.clearCache()
    }

    /**
     * Extracts YouTube's native 'loudnessDb' parameter for a given video ID.
     * This metric indicates how much the track deviates from YouTube's target of -14 LUFS.
     */
    suspend fun getLoudnessDb(videoId: String): Result<Float> = withContext(Dispatchers.IO) {
        runCatching {
            android.util.Log.d("YouTubeMusic", "Fetching loudnessDb for videoId: $videoId via playerWebRemix")
            // Using playerWebRemix (Client 67) instead of player (Android/iOS) to bypass HTTP 400 blocks
            val playerJson = InnerTubeClient.playerWebRemix(videoId)
            val playerConfig = playerJson.getAsJsonObject("playerConfig")
            val audioConfig = playerConfig?.getAsJsonObject("audioConfig")
            val loudnessDb = audioConfig?.get("loudnessDb")?.asFloat
            
            if (loudnessDb == null) {
                android.util.Log.w("YouTubeMusic", "Loudness DB not found in playerWebRemix response for $videoId")
                throw Exception("Loudness DB not found in player response")
            } else {
                android.util.Log.d("YouTubeMusic", "Successfully fetched loudnessDb: $loudnessDb for $videoId")
                loudnessDb
            }
        }.onFailure { e ->
            android.util.Log.e("YouTubeMusic", "Failed to fetch loudnessDb for $videoId: ${e.message}", e)
        }
    }

    // ========== Home Feed ==========

    /**
     * Get the YouTube Music home page with personalized recommendations.
     */
    suspend fun home(): Result<HomePage> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(7000L.milliseconds) {
                val response = InnerTubeClient.browse(browseId = "FEmusic_home")
                InnerTubeParser.parseHomePage(response)
            }
        }
    }

    /**
     * Load more home page sections.
     */
    suspend fun homeContinuation(continuation: String): Result<HomePage> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(7000L.milliseconds) {
                val response = InnerTubeClient.browse(continuation = continuation)
                InnerTubeParser.parseHomePage(response)
            }
        }
    }

    /**
     * Get the Explore/Charts page.
     */
    suspend fun explore(): Result<HomePage> = withContext(Dispatchers.IO) {
        runCatching {
            kotlinx.coroutines.withTimeout(7000L.milliseconds) {
                val response = InnerTubeClient.browse(browseId = "FEmusic_explore")
                InnerTubeParser.parseHomePage(response)
            }
        }
    }

    // ========== Albums ==========

    /**
     * Get an album's details and songs.
     */
    suspend fun album(browseId: String): Result<AlbumPage> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = browseId)
            InnerTubeParser.parseAlbumPage(response, browseId)
                ?: throw Exception("Failed to parse album $browseId")
        }
    }

    // ========== Artists ==========

    /**
     * Get an artist's page with songs, albums, etc.
     */
    suspend fun artist(browseId: String): Result<ArtistPage> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = browseId)

            // Parse artist header
            val header = response.path("header.musicImmersiveHeaderRenderer")?.asJsonObject
                ?: response.path("header.musicVisualHeaderRenderer")?.asJsonObject
                ?: response.path("header.musicHeaderRenderer")?.asJsonObject

            val title = header?.path("title.runs.0.text")?.asString ?: "Unknown Artist"
            val thumbnail = header?.path("thumbnail.musicThumbnailRenderer.thumbnail.thumbnails")
                ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                ?: header?.path("foregroundThumbnail.musicThumbnailRenderer.thumbnail.thumbnails")
                    ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                ?: header?.path("avatar.musicThumbnailRenderer.thumbnail.thumbnails")
                    ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                ?: response.path("header.musicHeaderRenderer.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails")
                    ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                ?: response.path("header.musicHeaderRenderer.avatar.musicThumbnailRenderer.thumbnail.thumbnails")
                    ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
            val finalThumbnail = InnerTubeParser.getHighResThumbnailUrl(thumbnail)
            val description = header?.path("description.runs.0.text")?.asString

            val subCount = header?.path("subtitle.runs")?.asJsonArray
                ?.joinToString("") { run ->
                    run.takeIf { run.isJsonObject }?.asJsonObject?.get("text")?.asString ?: ""
                }?.takeIf { it.isNotBlank() }
                ?: header?.path("subscriptionButton.subscribeButtonRenderer.subscriberCountWithConfirm.runs.0.text")?.asString
                ?: header?.path("subscriptionButton.subscribeButtonRenderer.subscriberCountText.runs.0.text")?.asString

            val additionalInfo = header?.path("additionalInfo.runs")?.asJsonArray
                ?.joinToString("") { run ->
                    run.takeIf { run.isJsonObject }?.asJsonObject?.get("text")?.asString ?: ""
                }?.takeIf { it.isNotBlank() }

            var combinedSubCount = subCount ?: ""
            if (!additionalInfo.isNullOrEmpty()) {
                if (combinedSubCount.isNotEmpty() && !combinedSubCount.contains(additionalInfo)) {
                    combinedSubCount = "$combinedSubCount • $additionalInfo"
                } else if (combinedSubCount.isEmpty()) {
                    combinedSubCount = additionalInfo
                }
            }

            // Regex extraction from description as a solid fallback
            if (description != null && !combinedSubCount.lowercase().contains("monthly")) {
                val regex = Regex("([0-9a-zA-Z.,]+)\\s*(monthly listeners|monthly audience|listeners|audience)", RegexOption.IGNORE_CASE)
                val match = regex.find(description)
                if (match != null) {
                    val count = match.groupValues[1]
                    val label = match.groupValues[2]
                    val suffix = if (label.lowercase().contains("listener")) "Monthly Listeners" else "Monthly Audience"
                    combinedSubCount = if (combinedSubCount.isNotEmpty()) {
                        "$combinedSubCount • $count $suffix"
                    } else {
                        "$count $suffix"
                    }
                }
            }

            // Extract subscription status
            val isSubscribed = header?.path("subscriptionButton.subscribeButtonRenderer.subscribed")?.asBoolean ?: false

            // Parse content sections (reuse home section parser)
            val homePage = InnerTubeParser.parseHomePage(response)

            ArtistPage(
                artist = OnlineArtist(
                    browseId = browseId,
                    title = title,
                    thumbnailUrl = finalThumbnail,
                    subscriberCount = combinedSubCount.takeIf { it.isNotBlank() },
                    isSubscribed = isSubscribed
                ),
                sections = homePage.sections,
                description = description
            )
        }
    }

    // ========== Playlists ==========

    /**
     * Get a playlist's details and songs.
     */
    suspend fun playlist(playlistId: String): Result<PlaylistPage> = withContext(Dispatchers.IO) {
        runCatching {
            val isPodcast = playlistId.startsWith("MPSP")
            val browseId = if (isPodcast) playlistId else "VL$playlistId"
            val response = InnerTubeClient.browse(browseId = browseId)

            val editableHeader = InnerTubeParser.findFirstObject(response, "musicEditablePlaylistDetailHeaderRenderer")
            val editHeader = editableHeader?.let {
                InnerTubeParser.findFirstObject(it, "musicPlaylistEditHeaderRenderer")
            }
            val header = InnerTubeParser.findFirstObject(response, "musicResponsiveHeaderRenderer")
                ?: response.path(
                    "contents.twoColumnBrowseResultsRenderer.tabs.0.tabRenderer.content.sectionListRenderer.contents.0.musicEditablePlaylistDetailHeaderRenderer.header.musicResponsiveHeaderRenderer"
                )?.asJsonObject
                ?: response.path(
                    "contents.singleColumnBrowseResultsRenderer.tabs.0.tabRenderer.content.sectionListRenderer.contents.0.musicEditablePlaylistDetailHeaderRenderer.header.musicResponsiveHeaderRenderer"
                )?.asJsonObject

            val title = header?.path("title.runs.0.text")?.asString ?: "Playlist"
            val authorRun = header?.path("straplineTextOne.runs.0")?.asJsonObject
            val author = authorRun?.let {
                OnlineArtistRef(
                    name = it.get("text")?.asString ?: "",
                    id = it.path("navigationEndpoint.browseEndpoint.browseId")?.asString
                )
            }
            val thumbnail = InnerTubeParser.getHighResThumbnailUrl(
                header?.path("thumbnail.musicThumbnailRenderer.thumbnail.thumbnails")
                    ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
            )
            val songCount = header?.path("secondSubtitle.runs.0.text")?.asString

            // Parse songs
            var songContents = response.path(
                "contents.twoColumnBrowseResultsRenderer.secondaryContents.sectionListRenderer.contents.0.musicPlaylistShelfRenderer.contents"
            )?.asJsonArray
            if (songContents == null) {
                songContents = response.path(
                    "contents.singleColumnBrowseResultsRenderer.tabs.0.tabRenderer.content.sectionListRenderer.contents.0.musicPlaylistShelfRenderer.contents"
                )?.asJsonArray
            }

            val songs = mutableListOf<OnlineSong>()
            if (isPodcast) {
                songs.addAll(InnerTubeParser.parsePodcastEpisodes(response))
                if (songs.isEmpty()) {
                    songs.addAll(
                        InnerTubeParser.parseSearchResponse(response).items
                            .filterIsInstance<SearchItem.Song>()
                            .map { it.song }
                            .filter { it.isEpisode }
                    )
                }
            } else songContents?.forEach { item ->
                val obj = item.takeIf { it.isJsonObject }?.asJsonObject ?: return@forEach
                val renderer = obj.getAsJsonObject("musicResponsiveListItemRenderer") ?: return@forEach
                val flexColumns = renderer.getAsJsonArray("flexColumns")
                val songTitle = flexColumns.getOrNull(0)?.asJsonObject
                    ?.path("musicResponsiveListItemFlexColumnRenderer.text.runs.0.text")?.asString ?: return@forEach
                val videoId = renderer.path("overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint.watchEndpoint.videoId")?.asString
                    ?: renderer.path("navigationEndpoint.watchEndpoint.videoId")?.asString
                    ?: flexColumns.getOrNull(0)?.asJsonObject
                        ?.path("musicResponsiveListItemFlexColumnRenderer.text.runs.0.navigationEndpoint.watchEndpoint.videoId")?.asString
                    ?: return@forEach
                val subtitleRuns = flexColumns.getOrNull(1)?.asJsonObject
                    ?.path("musicResponsiveListItemFlexColumnRenderer.text.runs")?.asJsonArray
                val artistText = subtitleRuns?.joinToString("") { run ->
                    run.takeIf { it.isJsonObject }?.asJsonObject?.get("text")?.asString ?: ""
                } ?: ""
                val fixedColumns = renderer.getAsJsonArray("fixedColumns")
                val duration = fixedColumns?.getOrNull(0)?.asJsonObject
                    ?.path("musicResponsiveListItemFixedColumnRenderer.text.runs.0.text")?.asString
                val songThumbnail = InnerTubeParser.getHighResThumbnailUrl(
                    renderer.path("thumbnail.musicThumbnailRenderer.thumbnail.thumbnails")
                        ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                )

                songs.add(OnlineSong(
                    videoId = videoId,
                    title = songTitle,
                    artist = artistText.trim(),
                    duration = duration,
                    durationMs = parseDuration(duration),
                    thumbnailUrl = songThumbnail
                ))
            }

            var currentContinuation = response.path(
                "contents.twoColumnBrowseResultsRenderer.secondaryContents.sectionListRenderer.contents.0.musicPlaylistShelfRenderer.continuations.0.nextContinuationData.continuation"
            )?.asString
            if (currentContinuation == null) {
                currentContinuation = response.path(
                    "contents.singleColumnBrowseResultsRenderer.tabs.0.tabRenderer.content.sectionListRenderer.contents.0.musicPlaylistShelfRenderer.continuations.0.nextContinuationData.continuation"
                )?.asString
            }
            if (currentContinuation == null && isPodcast) {
                currentContinuation = InnerTubeParser.findFirstObject(response, "musicShelfRenderer")
                    ?.path("continuations.0.nextContinuationData.continuation")?.asString
            }

            val descriptionText = header?.path("description.runs")?.asJsonArray
                ?.joinToString("") { run ->
                    run.takeIf { it.isJsonObject }?.asJsonObject?.get("text")?.asString.orEmpty()
                }?.takeIf { it.isNotBlank() }
                ?: header?.path("description.simpleText")?.asString
                ?: header?.path("description.text")?.asString
            val editable = editableHeader != null && !InnerTubeClient.cookie.isNullOrBlank()
            val privacy = editHeader?.get("privacy")?.asString
                ?: editableHeader?.path("privacy")?.asString

            PlaylistPage(
                playlist = OnlinePlaylist(
                    playlistId = playlistId.removePrefix("VL"),
                    title = title,
                    author = author,
                    songCount = songCount ?: "${songs.size} songs",
                    thumbnailUrl = thumbnail,
                    isPodcast = isPodcast
                ),
                songs = songs.distinctBy { it.videoId },
                continuation = currentContinuation,
                description = descriptionText,
                isOwned = editable,
                privacy = privacy
            )
        }
    }

    // ========== Lyrics ==========

    /**
     * Fetch lyrics for a song by first getting the lyrics browseId from the next endpoint,
     * then fetching the actual lyrics via browse.
     */
    suspend fun lyrics(videoId: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val nextResponse = InnerTubeClient.next(videoId)
            val tabs = nextResponse.path("contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer.watchNextTabbedResultsRenderer.tabs")?.asJsonArray

            // Lyrics tab is typically the second tab (index 1)
            var lyricsBrowseId: String? = null
            tabs?.forEach { tab ->
                val tabRenderer = tab.asJsonObject?.getAsJsonObject("tabRenderer")
                val endpoint = tabRenderer?.path("endpoint.browseEndpoint")?.asJsonObject
                val browseId = endpoint?.get("browseId")?.asString
                if (browseId != null && browseId.startsWith("MPLYt")) {
                    lyricsBrowseId = browseId
                }
            }

            if (lyricsBrowseId == null) throw IllegalStateException("No lyrics available for $videoId")

            val lyricsResponse = InnerTubeClient.browse(lyricsBrowseId)
            InnerTubeParser.parseLyrics(lyricsResponse)
        }
    }

    // ========== Start Radio ==========

    /**
     * Start a radio (mix) based on a song, returning the full auto-generated playlist.
     */
    suspend fun startRadio(videoId: String): Result<List<OnlineSong>> = withContext(Dispatchers.IO) {
        runCatching {
            val playlistId = "RDAMVM$videoId"
            val response = InnerTubeClient.next(videoId, playlistId = playlistId)
            val songs = mutableListOf<OnlineSong>()

            val playlistContents = response.path("contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer.watchNextTabbedResultsRenderer.tabs.0.tabRenderer.content.musicQueueRenderer.content.playlistPanelRenderer.contents")?.asJsonArray

            playlistContents?.forEach { content ->
                val renderer = content.asJsonObject.getAsJsonObject("playlistPanelVideoRenderer") ?: return@forEach
                val id = renderer.get("videoId")?.asString ?: return@forEach
                val titleText = renderer.path("title.runs.0.text")?.asString ?: return@forEach
                val shortByline = renderer.path("shortBylineText.runs")?.asJsonArray
                    ?.joinToString("") { it.asJsonObject.get("text")?.asString ?: "" } ?: ""
                val lengthText = renderer.path("lengthText.runs.0.text")?.asString
                val thumb = InnerTubeParser.getHighResThumbnailUrl(
                    renderer.path("thumbnail.thumbnails")
                        ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                )

                songs.add(OnlineSong(
                    videoId = id,
                    title = titleText,
                    artist = shortByline.trim(),
                    duration = lengthText,
                    durationMs = parseDuration(lengthText),
                    thumbnailUrl = thumb
                ))
            }
            songs
        }
    }

    // ========== Playlist Management ==========

    /**
     * Create a new playlist on the user's YouTube Music account.
     */
    suspend fun createPlaylist(
        title: String,
        description: String = "",
        privacyStatus: String = "PRIVATE",
        videoIds: List<String> = emptyList()
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.createPlaylist(title, description, privacyStatus, videoIds)
            response.get("playlistId")?.asString ?: throw IllegalStateException("Failed to create playlist")
        }
    }

    /**
     * Edit title, description and visibility of a playlist owned by the connected account.
     */
    suspend fun editPlaylist(
        playlistId: String,
        title: String? = null,
        description: String? = null,
        privacyStatus: String? = null
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            check(!InnerTubeClient.cookie.isNullOrBlank()) { "Connect your YouTube Music account first." }
            InnerTubeClient.editPlaylist(playlistId, title, description, privacyStatus)
            Unit
        }
    }

    /**
     * Delete a playlist from the user's YouTube Music library.
     */
    suspend fun deletePlaylist(playlistId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            require(playlistId.isNotBlank()) { "Playlist ID is missing." }
            check(!InnerTubeClient.cookie.isNullOrBlank()) {
                "Connect your YouTube Music account first."
            }
            val response = InnerTubeClient.deletePlaylist(playlistId)
            response.getAsJsonObject("error")?.let { error ->
                throw IllegalStateException(
                    error.get("message")?.asString ?: "YouTube Music could not delete this playlist."
                )
            }
            if (response.entrySet().isEmpty()) {
                throw IllegalStateException("YouTube Music returned an empty delete response.")
            }
            true
        }
    }

    /**
     * Add songs to an existing YouTube Music playlist.
     */
    suspend fun addToPlaylist(playlistId: String, videoIds: List<String>): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.addToPlaylist(playlistId, videoIds)
            response.has("status") || response.has("playlistEditResults") || response.has("responseContext")
        }
    }

    // ========== Subscriptions ==========

    suspend fun subscribeArtist(channelId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.subscribe(channelId)
            if (response.has("error")) {
                val errorMsg = response.getAsJsonObject("error")?.get("message")?.asString ?: "Subscription failed"
                throw Exception(errorMsg)
            }
            if (response.entrySet().isEmpty()) {
                throw Exception("Empty response from subscribe API")
            }
            true
        }
    }

    /**
     * Unsubscribe from an artist on YouTube Music.
     */
    suspend fun unsubscribeArtist(channelId: String): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.unsubscribe(channelId)
            if (response.has("error")) {
                val errorMsg = response.getAsJsonObject("error")?.get("message")?.asString ?: "Unsubscription failed"
                throw Exception(errorMsg)
            }
            if (response.entrySet().isEmpty()) {
                throw Exception("Empty response from unsubscribe API")
            }
            true
        }
    }

    // ========== Related / Next ==========

    /**
     * Get related songs for a given video.
     */
    suspend fun relatedSongs(videoId: String): Result<List<OnlineSong>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.next(videoId)
            val songs = mutableListOf<OnlineSong>()

            val tabs = response.path("contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer.watchNextTabbedResultsRenderer.tabs")?.asJsonArray
            val upNextTab = tabs?.getOrNull(0)?.asJsonObject
            val playlistContents = upNextTab?.path("tabRenderer.content.musicQueueRenderer.content.playlistPanelRenderer.contents")?.asJsonArray

            playlistContents?.forEach { content ->
                val renderer = content.asJsonObject.getAsJsonObject("playlistPanelVideoRenderer") ?: return@forEach
                val id = renderer.get("videoId")?.asString ?: return@forEach
                val titleText = renderer.path("title.runs.0.text")?.asString ?: return@forEach
                val shortByline = renderer.path("shortBylineText.runs")?.asJsonArray
                    ?.joinToString("") { it.asJsonObject.get("text")?.asString ?: "" } ?: ""
                val lengthText = renderer.path("lengthText.runs.0.text")?.asString
                val thumb = InnerTubeParser.getHighResThumbnailUrl(
                    renderer.path("thumbnail.thumbnails")
                        ?.asJsonArray?.lastOrNull()?.asJsonObject?.get("url")?.asString
                )

                songs.add(OnlineSong(
                    videoId = id,
                    title = titleText,
                    artist = shortByline.trim(),
                    duration = lengthText,
                    durationMs = parseDuration(lengthText),
                    thumbnailUrl = thumb
                ))
            }
            songs
        }
    }

    // ========== Library & Account ==========

    /**
     * Browse a specific section using browseId and params.
     * Often returns a list of items similar to a playlist or artist page.
     * For simplicity, we can parse it as a PlaylistPage if it contains items.
     */
    suspend fun section(browseId: String, params: String?): Result<HomeSection> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = browseId, params = params)
            // A section often has the same structure as a playlist (a list of items)
            InnerTubeParser.parseSectionPage(response) ?: throw Exception("Failed to parse section")
        }
    }

    /**
     * Fetch the current user's profile details (name, avatar)
     */
    suspend fun accountProfile(): Result<UserProfile> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.accountMenu()
            InnerTubeParser.parseAccountProfile(response)
                ?: throw Exception("Failed to parse user profile")
        }
    }

    /**
     * Fetch user's library playlists
     */
    suspend fun libraryPlaylists(): Result<List<OnlinePlaylist>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = "FEmusic_liked_playlists")
            val list = InnerTubeParser.parseLibraryPlaylists(response).toMutableList()
            var continuation = InnerTubeParser.extractLibraryContinuation(response)
            var iterations = 0
            while (continuation != null && iterations < 25) {
                iterations++
                try {
                    val nextResponse = InnerTubeClient.browse(continuation = continuation)
                    val (items, nextToken) = InnerTubeParser.extractContinuationItemsAndNextToken(nextResponse)
                    if (items != null && items.size() > 0) {
                        list.addAll(InnerTubeParser.parseLibraryPlaylistsList(items))
                    }
                    continuation = nextToken
                } catch (e: Exception) {
                    Log.e("YouTubeMusic", "Error fetching playlist continuation", e)
                    break
                }
            }
            list
        }
    }

    /**
     * Fetch user's library artists (followed/subscribed artists)
     */
    suspend fun libraryArtists(): Result<List<OnlineArtist>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = "FEmusic_library_corpus_artists")
            val list = InnerTubeParser.parseLibraryArtists(response).toMutableList()
            var continuation = InnerTubeParser.extractLibraryContinuation(response)
            var iterations = 0
            while (continuation != null && iterations < 25) {
                iterations++
                try {
                    val nextResponse = InnerTubeClient.browse(continuation = continuation)
                    val (items, nextToken) = InnerTubeParser.extractContinuationItemsAndNextToken(nextResponse)
                    if (items != null && items.size() > 0) {
                        list.addAll(InnerTubeParser.parseLibraryArtistsList(items))
                    }
                    continuation = nextToken
                } catch (e: Exception) {
                    Log.e("YouTubeMusic", "Error fetching artist continuation", e)
                    break
                }
            }
            list
        }
    }

    suspend fun libraryAlbums(): Result<List<OnlineAlbum>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = "FEmusic_library_corpus_albums")
            val list = InnerTubeParser.parseLibraryAlbums(response).toMutableList()
            var continuation = InnerTubeParser.extractLibraryContinuation(response)
            var iterations = 0
            while (continuation != null && iterations < 25) {
                iterations++
                try {
                    val nextResponse = InnerTubeClient.browse(continuation = continuation)
                    val (items, nextToken) = InnerTubeParser.extractContinuationItemsAndNextToken(nextResponse)
                    if (items != null && items.size() > 0) {
                        list.addAll(InnerTubeParser.parseLibraryAlbumsList(items))
                    }
                    continuation = nextToken
                } catch (e: Exception) {
                    Log.e("YouTubeMusic", "Error fetching album continuation", e)
                    break
                }
            }
            list
        }
    }

    /**
     * Fetch user's library podcasts (subscribed podcasts)
     */
    suspend fun libraryPodcasts(): Result<List<OnlinePlaylist>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse(browseId = "FEmusic_library_corpus_podcasts")
            val list = InnerTubeParser.parseLibraryPlaylists(response).toMutableList()
            var continuation = InnerTubeParser.extractLibraryContinuation(response)
            var iterations = 0
            while (continuation != null && iterations < 25) {
                iterations++
                try {
                    val nextResponse = InnerTubeClient.browse(continuation = continuation)
                    val (items, nextToken) = InnerTubeParser.extractContinuationItemsAndNextToken(nextResponse)
                    if (items != null && items.size() > 0) {
                        list.addAll(InnerTubeParser.parseLibraryPlaylistsList(items))
                    }
                    continuation = nextToken
                } catch (e: Exception) {
                    Log.e("YouTubeMusic", "Error fetching podcast continuation", e)
                    break
                }
            }
            list
        }
    }

    /**
     * Prefetch a stream in background to speed up playback switches.
     *
     * Warms the exact resolver the play button uses (concurrent InnerTube + NewPipe race) instead
     * of only pre-running the slowest source, so a warm-up can never be wasted work.
     */
    fun prefetchStream(videoId: String?) {
        if (videoId.isNullOrEmpty()) return
        prefetch(videoId)
    }

    /**
     * Warm resolvers for the tracks a listener is most likely to tap next — quick picks, the top
     * search result, the first songs of an album or playlist that just opened. This is the app
     * counterpart of the web player's visible-track prewarming: it moves stream resolution out of
     * the tap-to-play path entirely.
     *
     * Tracks are warmed one at a time so background work cannot steal bandwidth from playback.
     */
    fun prewarmLikelyTracks(videoIds: List<String?>, limit: Int = 2) {
        val targets = videoIds.filterNot { it.isNullOrBlank() }.distinct().take(limit)
        if (targets.isEmpty()) return
        appScope.launch {
            targets.forEach { videoId ->
                try {
                    getStreamUrl(videoId)
                } catch (_: Exception) {
                    // Prewarming is best-effort; a miss simply leaves the tap to resolve normally.
                }
            }
        }
    }

    /**
     * High level convenience to kick off pre-caching for upcoming track
     */
    fun preCacheNextSong(song: com.subhadip.subhumusic.model.SongItem) {
        prefetchStream(song.videoId)
    }

    // ========== Auth / Account ==========

    /**
     * Fetch the authenticated user's YouTube Music listening history.
     */
    suspend fun history(): Result<List<OnlineSong>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.browse("FEmusic_history")
            InnerTubeParser.parseHistory(response)
        }
    }

    /**
     * Set authentication cookie for logged-in features.
     */
    fun setCookie(cookie: String?) {
        InnerTubeClient.cookie = cookie
    }

    // ========== Utility ==========

    private fun parseDuration(duration: String?): Long {
        if (duration == null) return 0
        return try {
            val parts = duration.split(":")
            when (parts.size) {
                2 -> (parts[0].toLong() * 60 + parts[1].toLong()) * 1000
                3 -> (parts[0].toLong() * 3600 + parts[1].toLong() * 60 + parts[2].toLong()) * 1000
                else -> 0
            }
        } catch (_: Exception) { 0 }
    }

    @JvmStatic
    fun fetchAndAppendRelatedSongs(viewModel: com.subhadip.subhumusic.viewmodel.PlayerSharedViewModel, videoId: String) {
        if (!viewModel.isAutoplayEnabled()) return
        kotlinx.coroutines.CoroutineScope(Dispatchers.Main).launch {
            try {
                val result = relatedSongs(videoId)
                result.onSuccess { related ->
                    related.forEach { onlineSong ->
                        val songItem = com.subhadip.subhumusic.model.SongItem.createOnlineSong(
                            onlineSong.videoId,
                            onlineSong.title,
                            onlineSong.artist,
                            "", // streamUrl placeholder
                            onlineSong.durationMs,
                            onlineSong.thumbnailUrl,
                            onlineSong.artistId
                        ).apply {
                            isAutoplayRecommendation = true
                        }
                        viewModel.addToQueue(songItem)
                    }
                    Log.d(TAG, "Successfully auto-appended ${related.size} related songs to queue.")
                    viewModel.playNextSong(true)
                }
                result.onFailure { e ->
                    Log.e(TAG, "Failed to fetch related songs for auto-queue", e)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error fetching related songs", e)
            }
        }
    }

    enum class LikeStatus {
        LIKE, DISLIKE, INDIFFERENT
    }

    /**
     * Update the like status of a song on YouTube Music.
     */
    suspend fun updateLikeStatus(videoId: String, status: LikeStatus): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val response = when (status) {
                LikeStatus.LIKE -> InnerTubeClient.like(videoId)
                LikeStatus.DISLIKE -> InnerTubeClient.dislike(videoId)
                LikeStatus.INDIFFERENT -> InnerTubeClient.removeLike(videoId)
            }
            response.has("actions") || response.has("responseContext")
        }
    }

    /**
     * Fetch the user's authentic last watched position for a track to sync cross-device resumes.
     */
    suspend fun getPlaybackPosition(videoId: String): Result<Long> = withContext(Dispatchers.IO) {
        runCatching {
            val response = InnerTubeClient.playerWebRemix(videoId)
            val startSeconds = response.path("playerConfig.playbackStartConfig.startSeconds")?.asLong ?: 0L
            startSeconds * 1000L
        }
    }
}
