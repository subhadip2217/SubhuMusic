package com.subhadip.subhumusic.viewmodel

import android.app.Application
import android.util.Log
import androidx.compose.runtime.Stable
import androidx.core.content.edit
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.subhadip.subhumusic.data.innertube.AlbumPage
import com.subhadip.subhumusic.data.innertube.ArtistPage
import com.subhadip.subhumusic.data.innertube.HomeSection
import com.subhadip.subhumusic.data.innertube.InnerTubeClient
import com.subhadip.subhumusic.data.innertube.OnlineSong
import com.subhadip.subhumusic.data.innertube.PlaylistPage
import com.subhadip.subhumusic.data.innertube.SearchFilter
import com.subhadip.subhumusic.data.innertube.SearchItem
import com.subhadip.subhumusic.data.innertube.YouTubeMusic
import com.subhadip.subhumusic.util.CrashDiagnostics
import coil.imageLoader
import coil.request.ImageRequest
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.time.Duration.Companion.milliseconds

enum class DetailType {
    ALBUM, PLAYLIST, ARTIST, SECTION
}

/**
 * Immutable hand-off from Explore search results to the shared player.
 * Carry the selected item and queue together so playback never reads stale projected flows.
 */
data class ExplorePlaybackRequest(
    val song: OnlineSong,
    val queue: List<OnlineSong>,
    val index: Int
)

/**
 * ViewModel for the Explore (Online Music) tab.
 * Manages search, home feed, and online playback state.
 */
class ExploreViewModel(application: Application) : AndroidViewModel(application) {

    var cameFromLibrary: Boolean = false

    private val TAG = "ExploreViewModel"

    // ========== Unified MVI State ==========

    private val _uiState = MutableStateFlow(ExploreUiState())
    val uiState: StateFlow<ExploreUiState> = _uiState.asStateFlow()

    private val _subscriptionChanged = MutableStateFlow(false)
    val subscriptionChanged = _subscriptionChanged.asStateFlow()

    fun consumeSubscriptionChanged() {
        _subscriptionChanged.value = false
    }

    // Public delegated StateFlows for external backward compatibility
    val currentOnlineSong: StateFlow<OnlineSong?> = uiState
        .map { it.currentOnlineSong }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    val onlineQueue: StateFlow<List<OnlineSong>> = uiState
        .map { it.onlineQueue }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val currentOnlineIndex: StateFlow<Int> = uiState
        .map { it.currentOnlineIndex }
        .stateIn(viewModelScope, SharingStarted.Eagerly, -1)

    val searchFilter: StateFlow<SearchFilter?> = uiState
        .map { it.searchFilter }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    val isLoadingMoreHome: StateFlow<Boolean> = uiState
        .map { it.isLoadingMoreHome }
        .stateIn(viewModelScope, SharingStarted.Eagerly, false)

    val error: StateFlow<String?> = uiState
        .map { it.error }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    val streamUrl: StateFlow<String?> = uiState
        .map { it.streamUrl }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    val isLoadingStream: StateFlow<Boolean> = uiState
        .map { it.isLoadingStream }
        .stateIn(viewModelScope, SharingStarted.Eagerly, false)

    private var searchContinuation: String? = null
    private var homeContinuationToken: String? = null
    private var homeLoaded = false
    private var explorePageActive = false

    fun setMood(mood: String?) {
        if (_uiState.value.currentMood == mood) return
        _uiState.update { it.copy(currentMood = mood) }
        homeLoaded = false // Force reload
        loadHomeFeed()
    }

    // ========== Search History ==========

    private val prefs = application.getSharedPreferences("explore_prefs", 0)
    private val SEARCH_HISTORY_KEY = "search_history"
    private val MAX_HISTORY = 20

    init {
        loadSearchHistory()
        val speedDialSongs = getPinnedSpeedDialSongs()
        val notInterested = prefs.getStringSet("not_interested_ids", null)?.toSet() ?: emptySet()
        _uiState.update { 
            it.copy(
                pinnedSpeedDialIds = speedDialSongs.map { s -> s.videoId }.toSet(),
                notInterestedIds = notInterested
            )
        }
    }

    private fun loadSearchHistory() {
        val historyString = prefs.getString("search_history_list", null)
        if (historyString != null) {
            val list = historyString.split("\n").filter { it.isNotBlank() }
            _uiState.update { it.copy(searchHistory = list) }
        } else {
            // Fallback & migration from old set-based format
            val oldSet = prefs.getStringSet(SEARCH_HISTORY_KEY, null)
            if (oldSet != null) {
                val list = oldSet.toList()
                _uiState.update { it.copy(searchHistory = list) }
                prefs.edit {
                        putString("search_history_list", list.joinToString("\n"))
                        .remove(SEARCH_HISTORY_KEY)
                }
            } else {
                _uiState.update { it.copy(searchHistory = emptyList()) }
            }
        }
    }

    private fun addToSearchHistory(query: String) {
        if (query.isBlank()) return
        val current = _uiState.value.searchHistory.toMutableList()
        current.remove(query) // Remove duplicate
        current.add(0, query) // Add to top
        val trimmed = current.take(MAX_HISTORY)
        _uiState.update { it.copy(searchHistory = trimmed) }
        prefs.edit {
                putString("search_history_list", trimmed.joinToString("\n"))
            }
    }

    fun removeFromSearchHistory(query: String) {
        val current = _uiState.value.searchHistory.toMutableList()
        current.remove(query)
        _uiState.update { it.copy(searchHistory = current) }
        prefs.edit {
            putString("search_history_list", current.joinToString("\n"))
        }
    }

    fun clearSearchHistory() {
        _uiState.update { it.copy(searchHistory = emptyList()) }
        prefs.edit {
            remove("search_history_list")
                .remove(SEARCH_HISTORY_KEY)
        }
    }

    // Carry the exact selected song/queue in the event. Reading separate StateFlows after an
    // event creates a race where the UI can receive the event before their mapped values update.
    private val _playbackTriggerEvent = MutableSharedFlow<ExplorePlaybackRequest>(
        replay = 0,
        extraBufferCapacity = 1
    )
    val playbackTriggerEvent = _playbackTriggerEvent.asSharedFlow()

    private var searchGeneration = 0L
    private var searchJob: Job? = null
    private var suggestJob: Job? = null
    private var personalizationJob: Job? = null
    private var homeFeedJob: Job? = null
    private var homeRefreshJob: Job? = null
    private var homeContinuationJob: Job? = null
    private var searchContinuationJob: Job? = null
    private var detailLoadJob: Job? = null

    /**
     * Stop page content requests when Explore is hidden but preserve its already-loaded state.
     * Thumbnail prefetches remain cache-only and do not cause hidden pages to be composed.
     */
    fun setExplorePageActive(active: Boolean) {
        if (explorePageActive == active) return
        explorePageActive = active
        if (active) {
            if (!homeLoaded) loadHomeFeed()
            return
        }

        searchGeneration++
        searchContinuation = null
        searchJob?.cancel()
        searchJob = null
        suggestJob?.cancel()
        suggestJob = null
        personalizationJob?.cancel()
        personalizationJob = null
        homeFeedJob?.cancel()
        homeFeedJob = null
        homeRefreshJob?.cancel()
        homeRefreshJob = null
        homeContinuationJob?.cancel()
        homeContinuationJob = null
        searchContinuationJob?.cancel()
        searchContinuationJob = null
        detailLoadJob?.cancel()
        detailLoadJob = null
        _uiState.update {
            it.copy(
                isSearching = false,
                isLoadingHome = false,
                isRefreshing = false,
                isLoadingMoreHome = false,
                isLoadingDetail = false
            )
        }
    }


    // ========== Search Methods ==========

    fun setSearchQuery(query: String) {
        _uiState.update {
            it.copy(searchQuery = query, suggestions = emptyList(), suggestionItems = emptyList())
        }
        if (query.isNotBlank()) {
            fetchSuggestions(query)
        } else {
            suggestJob?.cancel()
            _uiState.update { it.copy(suggestions = emptyList(), suggestionItems = emptyList()) }
        }
    }

    private fun searchItemKey(item: SearchItem): String = when (item) {
        is SearchItem.Song -> "song:${item.song.videoId}"
        is SearchItem.Album -> "album:${item.album.browseId}"
        is SearchItem.Artist -> "artist:${item.artist.browseId}"
        is SearchItem.Playlist -> "playlist:${item.playlist.playlistId}"
    }

    fun setSearchFilter(filter: SearchFilter?) {
        if (_uiState.value.searchFilter == filter) return
        CrashDiagnostics.recordEvent(getApplication(), "explore.filter.${filter?.name ?: "ALL"}")
        val query = _uiState.value.searchQuery
        _uiState.update { it.copy(searchFilter = filter) }
        if (query.isNotBlank()) {
            search(query)
        } else {
            searchGeneration++
            searchJob?.cancel()
            searchJob = null
            searchContinuationJob?.cancel()
            searchContinuationJob = null
            searchContinuation = null
            _uiState.update {
                it.copy(
                    searchResults = emptyList(),
                    searchTopResult = null,
                    searchSections = emptyList(),
                    isSearching = false
                )
            }
        }
    }

    fun search(query: String) {
        val trimmedQuery = query.trim()
        CrashDiagnostics.recordEvent(getApplication(), "explore.search.submit")
        val requestGeneration = ++searchGeneration
        val activeFilter = _uiState.value.searchFilter

        searchJob?.cancel()
        searchContinuationJob?.cancel()
        searchContinuationJob = null
        searchContinuation = null

        _uiState.update {
            it.copy(
                searchQuery = trimmedQuery,
                isSearching = true,
                suggestions = emptyList(),
                suggestionItems = emptyList(),
                searchResults = emptyList(),
                searchTopResult = null,
                searchSections = emptyList(),
                error = null
            )
        }

        searchJob = viewModelScope.launch {
            try {
                if (trimmedQuery.isNotEmpty()) {
                    addToSearchHistory(trimmedQuery)
                }
                val result = if (activeFilter == null) {
                    YouTubeMusic.searchTop(trimmedQuery)
                } else {
                    YouTubeMusic.search(trimmedQuery, activeFilter)
                }

                result.onSuccess { searchResult ->
                    if (requestGeneration != searchGeneration) return@onSuccess

                    val seenIds = mutableSetOf<String>()
                    val uniqueItems = searchResult.items.filter { item ->
                        val isNotInterested = item is SearchItem.Song &&
                            _uiState.value.notInterestedIds.contains(item.song.videoId)
                        !isNotInterested && seenIds.add(searchItemKey(item))
                    }
                    val visibleTop = searchResult.topResult?.takeUnless { top ->
                        top is SearchItem.Song &&
                            _uiState.value.notInterestedIds.contains(top.song.videoId)
                    }

                    // LazyColumn keys must be unique across every section, not just within
                    // each section. Songs and Videos searches commonly return the same ID.
                    val seenSectionIds = mutableSetOf<String>()
                    visibleTop?.let { seenSectionIds.add(searchItemKey(it)) }
                    val visibleSections = searchResult.sections.mapNotNull { section ->
                        val visibleItems = section.items.filter { item ->
                            val isNotInterested = item is SearchItem.Song &&
                                _uiState.value.notInterestedIds.contains(item.song.videoId)
                            !isNotInterested && seenSectionIds.add(searchItemKey(item))
                        }
                        visibleItems.takeIf { it.isNotEmpty() }?.let { section.copy(items = it) }
                    }

                    val visibleResults = uniqueItems.filterNot { item ->
                        visibleTop != null && searchItemKey(item) == searchItemKey(visibleTop)
                    }

                    _uiState.update { state ->
                        if (requestGeneration != searchGeneration) state
                        else state.copy(
                            searchResults = visibleResults,
                            searchTopResult = visibleTop,
                            searchSections = visibleSections,
                            suggestions = emptyList(),
                            suggestionItems = emptyList(),
                            error = null
                        )
                    }
                    searchContinuation = searchResult.continuation

                    // Keep first-frame work light: prefetch visible artwork and only likely
                    // playback targets; background resolution never blocks the tap path.
                    prefetchThumbnails(uniqueItems.take(6))
                    val likelySearchVideoIds = (
                        listOfNotNull((visibleTop as? SearchItem.Song)?.song?.videoId) +
                            uniqueItems.filterIsInstance<SearchItem.Song>().map { it.song.videoId }
                        ).filter { it.isNotBlank() }.distinct()
                    YouTubeMusic.prewarmLikelyTracks(likelySearchVideoIds)
                }

                result.onFailure { error ->
                    if (requestGeneration != searchGeneration) return@onFailure
                    CrashDiagnostics.recordNonFatal(getApplication(), "search_result_error", error)
                    Log.e(TAG, "Search failed", error)
                    _uiState.update { it.copy(error = "Search failed: ${error.message}") }
                }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                if (requestGeneration == searchGeneration) {
                    CrashDiagnostics.recordNonFatal(getApplication(), "search", error)
                    Log.e(TAG, "Search error", error)
                    _uiState.update { it.copy(error = error.message) }
                }
            } finally {
                if (requestGeneration == searchGeneration) {
                    _uiState.update { it.copy(isSearching = false) }
                }
            }
        }
    }

    fun loadMoreResults() {
        val stateAtStart = _uiState.value
        if (!explorePageActive || stateAtStart.isSearching || stateAtStart.searchQuery.isBlank()) return
        val continuation = searchContinuation ?: return
        CrashDiagnostics.recordEvent(getApplication(), "explore.search.pagination")
        val requestGeneration = searchGeneration
        val activeFilter = stateAtStart.searchFilter

        // Synchronously lock pagination and consume this token so repeated bottom-of-list
        // callbacks cannot launch overlapping continuation requests for the same page.
        searchContinuation = null
        _uiState.update { it.copy(isSearching = true) }

        searchContinuationJob?.cancel()
        searchContinuationJob = viewModelScope.launch {
            try {
                val result = YouTubeMusic.searchContinuation(continuation, activeFilter)
                result.onSuccess { searchResult ->
                    if (requestGeneration != searchGeneration ||
                        activeFilter != _uiState.value.searchFilter
                    ) return@onSuccess

                    val state = _uiState.value
                    val seenIds = state.searchResults.mapTo(mutableSetOf(), ::searchItemKey)
                    val uniqueNewItems = searchResult.items.filter { item ->
                        val isNotInterested = item is SearchItem.Song &&
                            state.notInterestedIds.contains(item.song.videoId)
                        !isNotInterested && seenIds.add(searchItemKey(item))
                    }

                    _uiState.update { latest ->
                        if (requestGeneration != searchGeneration ||
                            activeFilter != latest.searchFilter
                        ) latest
                        else latest.copy(searchResults = latest.searchResults + uniqueNewItems)
                    }
                    searchContinuation = searchResult.continuation
                        ?.takeIf { it != continuation }
                    prefetchThumbnails(uniqueNewItems.take(8))
                }

                result.onFailure { error ->
                    if (requestGeneration == searchGeneration) {
                        CrashDiagnostics.recordNonFatal(getApplication(), "search_page_error", error)
                        Log.e(TAG, "Load more failed", error)
                    }
                }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                if (requestGeneration == searchGeneration) {
                    CrashDiagnostics.recordNonFatal(getApplication(), "search_pagination", error)
                    Log.e(TAG, "Load more failed", error)
                }
            } finally {
                if (requestGeneration == searchGeneration) {
                    _uiState.update { it.copy(isSearching = false) }
                }
            }
        }
    }

    private fun fetchSuggestions(query: String) {
        if (!explorePageActive) return
        suggestJob?.cancel()
        suggestJob = viewModelScope.launch {
            delay(300.milliseconds)
            try {
                val result = YouTubeMusic.searchSuggestionsWithItems(query)
                result.onSuccess { suggestions ->
                    _uiState.update {
                        if (it.searchQuery != query) it
                        else it.copy(
                            suggestions = suggestions.queries.take(8),
                            suggestionItems = suggestions.items.take(3)
                        )
                    }
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                // Suggestions are supplementary; the submitted query remains searchable.
            }
        }
    }

    fun clearSearch() {
        searchGeneration++
        searchJob?.cancel()
        searchJob = null
        searchContinuationJob?.cancel()
        searchContinuationJob = null
        searchContinuation = null
        _uiState.update {
            it.copy(
                searchQuery = "",
                searchResults = emptyList(),
                suggestions = emptyList(),
                suggestionItems = emptyList(),
                searchTopResult = null,
                searchSections = emptyList(),
                searchFilter = null,
                isSearching = false,
                error = null
            )
        }
        searchContinuation = null
    }

    // ========== Home Feed ==========

    private suspend fun getPersonalizedSections(): List<HomeSection> {
        val historyString = prefs.getString("recent_artists_list", "") ?: ""
        if (historyString.isBlank()) return emptyList()
        // Limit the optional personalization queries on slower devices.
        val artists = historyString.split("|").map { it.trim() }.filter { it.isNotBlank() }.take(3)
        
        val sections = mutableListOf<HomeSection>()
        val allMixedSongs = mutableListOf<SearchItem>()
        
        artists.forEachIndexed { index, artist ->
            try {
                val result = YouTubeMusic.search(artist, SearchFilter.SONGS)
                val searchResult = result.getOrNull()
                if (searchResult != null && searchResult.items.isNotEmpty()) {
                    val title = when (index) {
                        0 -> "More from $artist"
                        1 -> "Because you listened to $artist"
                        else -> "Vibes like $artist"
                    }
                    // Shuffle the fetched items to ensure fresh songs show up on every refresh
                    val shuffledItems = searchResult.items.shuffled()
                    sections.add(HomeSection(title, shuffledItems.take(10)))
                    allMixedSongs.addAll(shuffledItems)
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Log.e(TAG, "Failed to load personalized section for $artist", e)
            }
        }
        
        // Generate a combined "Your Personalized Mix" that dynamically shuffles on every refresh
        if (allMixedSongs.isNotEmpty()) {
            val shuffledMix = allMixedSongs.distinctBy { item ->
                when (item) {
                    is SearchItem.Song -> item.song.videoId
                    is SearchItem.Album -> item.album.browseId
                    is SearchItem.Artist -> item.artist.browseId
                    is SearchItem.Playlist -> item.playlist.playlistId
                }
            }.shuffled().take(12)
            
            if (shuffledMix.isNotEmpty()) {
                sections.add(0, HomeSection("Your Personalized Mix", shuffledMix))
            }
        }
        
        return sections
    }

    private fun syncCookieFromDisk() {
        val ctx = getApplication<Application>()
        val cookie = ctx.getSharedPreferences("AppSettings", 0).getString("yt_cookies", null)
        InnerTubeClient.cookie = cookie
    }

    fun forceReloadHomeFeed() {
        syncCookieFromDisk()
        homeLoaded = false
        loadHomeFeed()
    }

    private suspend fun fetchMergedHomeFeed(): List<HomeSection> = coroutineScope {
        val sections = mutableListOf<HomeSection>()
        val mood = _uiState.value.currentMood

        if (mood != null) {
            // Parallel Synthesis: Mood specific feed creation
            try {
                val playTask = async { YouTubeMusic.search(mood, SearchFilter.PLAYLISTS) }
                val songTask = async { YouTubeMusic.search("$mood music", SearchFilter.SONGS) }
                val albumTask = async { YouTubeMusic.search("$mood releases", SearchFilter.ALBUMS) }

                // Wait for all simultaneously
                val responses = awaitAll(playTask, songTask, albumTask)
                
                responses[0].onSuccess { res ->
                    if (res.items.isNotEmpty()) sections.add(HomeSection("$mood Curations", res.items.shuffled().take(12)))
                }
                responses[1].onSuccess { res ->
                    if (res.items.isNotEmpty()) sections.add(HomeSection("Top $mood Tracks", res.items.take(20)))
                }
                responses[2].onSuccess { res ->
                    if (res.items.isNotEmpty()) sections.add(HomeSection("$mood Spotlight", res.items.shuffled().take(12)))
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Log.e(TAG, "Failed to synthesize mood feed", e)
            }
            return@coroutineScope sections
        }

        // Standard Feed Scenario: Launch Parallel background queries
        val homeTask = if (InnerTubeClient.cookie != null) {
            async { YouTubeMusic.home().getOrNull() }
        } else null
        
        val exploreTask = async { YouTubeMusic.explore().getOrNull() }

        // Fetch the online feed first so local personalization cannot delay first content.

        // 2. Await Network streams
        val homePage = homeTask?.await()
        homeContinuationToken = homePage?.continuation
        val explorePage = exploreTask.await()

        // Extract Moods
        val allMoods = mutableListOf<String>()
        homePage?.moods?.let { allMoods.addAll(it) }
        if (allMoods.isEmpty()) {
            explorePage?.moods?.let { allMoods.addAll(it) }
        }
        if (allMoods.isNotEmpty()) {
            _uiState.update { it.copy(homeMoods = allMoods.distinct()) }
        }

        // 3. Merge Results safely in explicit priority order
        // Priority A: Personalized Home Content from YT
        homePage?.sections?.let { sections.addAll(it) }

        // Priority B: Generic trending explore feeds
        explorePage?.sections?.forEach { sec ->
            if (sections.none { it.title.equals(sec.title, ignoreCase = true) }) {
                sections.add(sec)
            }
        }

        // 4. Post-processing: Filter out disliked / not interested songs, and inject/merge local Speed Dial!
        val notInterested = _uiState.value.notInterestedIds
        val pinnedSongs = getPinnedSpeedDialSongs().filterNot { notInterested.contains(it.videoId) }

        val processedSections = sections.map { sec ->
            sec.copy(items = sec.items.filterNot { item ->
                item is SearchItem.Song && notInterested.contains(item.song.videoId)
            })
        }.filter { it.items.isNotEmpty() }.toMutableList()

        // Handle Speed dial merging
        if (pinnedSongs.isNotEmpty()) {
            val speedDialIndex = processedSections.indexOfFirst { it.title.contains("speed dial", ignoreCase = true) }
            if (speedDialIndex != -1) {
                val originalSec = processedSections[speedDialIndex]
                val originalItems = originalSec.items
                val pinnedItems = pinnedSongs.map { SearchItem.Song(it) }
                val mergedItems = (pinnedItems + originalItems).distinctBy { item ->
                    when (item) {
                        is SearchItem.Song -> item.song.videoId
                        is SearchItem.Album -> item.album.browseId
                        is SearchItem.Artist -> item.artist.browseId
                        is SearchItem.Playlist -> item.playlist.playlistId
                    }
                }.take(9)
                processedSections[speedDialIndex] = originalSec.copy(items = mergedItems)
            } else {
                val pinnedItems = pinnedSongs.map { SearchItem.Song(it) }.take(9)
                val insertIndex = if (processedSections.isNotEmpty() && processedSections[0].title.contains("personalized mix", ignoreCase = true)) 1 else 0
                processedSections.add(insertIndex, HomeSection("Speed dial", pinnedItems))
            }
        }

        processedSections
    }

    private fun loadPersonalizedSectionsInBackground() {
        if (!explorePageActive || _uiState.value.currentMood != null || personalizationJob?.isActive == true) return

        personalizationJob = viewModelScope.launch {
            try {
                val localStats = getPersonalizedSections()
                if (localStats.isNotEmpty()) {
                    _uiState.update { state ->
                        if (state.currentMood != null) {
                            state
                        } else {
                            val updatedSections = state.homeSections.toMutableList()
                            val additions = localStats.filter { section ->
                                updatedSections.none {
                                    it.title.equals(section.title, ignoreCase = true)
                                }
                            }
                            if (additions.isEmpty()) {
                                state
                            } else {
                                updatedSections.addAll(minOf(3, updatedSections.size), additions)
                                state.copy(homeSections = updatedSections)
                            }
                        }
                    }
                    prefetchThumbnails(localStats.take(2).flatMap { it.items.take(3) })
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Log.w(TAG, "Personalized sections failed to load", e)
            }
        }
    }

    fun loadHomeFeed() {
        if (!explorePageActive || homeLoaded || _uiState.value.isLoadingHome) return

        syncCookieFromDisk()
        _uiState.update { it.copy(isLoadingHome = true) }
        homeFeedJob?.cancel()
        homeFeedJob = viewModelScope.launch {
            try {
                val mergedSections = fetchMergedHomeFeed()
                // Publish the main feed immediately; personalization is optional and loaded afterwards.
                _uiState.update { it.copy(homeSections = mergedSections, isLoadingHome = false) }
                homeLoaded = true
                prefetchThumbnails(mergedSections.take(3).flatMap { it.items.take(3) })
                // The web player stays instant on the first tap because it warms likely first-play
                // tracks while the listener browses. Do the same for the leading home cards — one
                // track only, so browsing never competes with playback for bandwidth.
                YouTubeMusic.prewarmLikelyTracks(
                    videoIds = mergedSections.take(2).flatMap { section ->
                        section.items.filterIsInstance<SearchItem.Song>().map { it.song.videoId }
                    },
                    limit = 1
                )
                loadPersonalizedSectionsInBackground()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Log.e(TAG, "Home feed error", e)
                _uiState.update { it.copy(error = e.message) }
            } finally {
                _uiState.update { if (it.isLoadingHome) it.copy(isLoadingHome = false) else it }
            }
        }
    }

    fun refreshHomeFeed() {
        if (!explorePageActive) return
        syncCookieFromDisk()
        homeLoaded = false
        _uiState.update { it.copy(isRefreshing = true) }
        homeFeedJob?.cancel()
        homeRefreshJob?.cancel()
        homeRefreshJob = viewModelScope.launch {
            try {
                val mergedSections = fetchMergedHomeFeed()
                _uiState.update { it.copy(homeSections = mergedSections) }
                homeLoaded = true
                prefetchThumbnails(mergedSections.take(3).flatMap { it.items.take(3) })
                loadPersonalizedSectionsInBackground()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Log.e(TAG, "Refresh error", e)
                _uiState.update { it.copy(error = e.message) }
            } finally {
                _uiState.update { it.copy(isRefreshing = false) }
            }
        }
    }

    fun loadMoreHomeSections() {
        if (!explorePageActive) return
        val token = homeContinuationToken ?: return
        if (_uiState.value.isLoadingHome || _uiState.value.isLoadingMoreHome) return

        _uiState.update { it.copy(isLoadingMoreHome = true) }
        homeContinuationJob?.cancel()
        homeContinuationJob = viewModelScope.launch {
            try {
                val result = YouTubeMusic.homeContinuation(token)
                result.onSuccess { page ->
                    val current = _uiState.value.homeSections.toMutableList()
                    page.sections.forEach { newSec ->
                        if (current.none { it.title.equals(newSec.title, ignoreCase = true) }) {
                            current.add(newSec)
                        }
                    }
                    _uiState.update { it.copy(homeSections = current) }
                    homeContinuationToken = page.continuation
                    prefetchThumbnails(page.sections.take(3).flatMap { it.items.take(4) })
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Log.e(TAG, "Load more home sections failed", e)
            } finally {
                _uiState.update { it.copy(isLoadingMoreHome = false) }
            }
        }
    }

    // ========== Online Playback ==========

    /** Clear stale Explore "now playing" highlights when playback is handed to Cache/Library. */
    fun clearOnlinePlaybackSelection() {
        _uiState.update { state ->
            state.copy(
                currentOnlineSong = null,
                onlineQueue = emptyList(),
                currentOnlineIndex = -1,
                streamUrl = null,
                isLoadingStream = false,
                streamError = null
            )
        }
    }

    fun playOnlineSong(song: OnlineSong) {
        _uiState.update { 
            it.copy(
                currentOnlineSong = song,
                isLoadingStream = false,
                streamError = null
            )
        }

        // Track played artist for home feed personalization
        if (song.artist.isNotBlank() && !song.artist.equals("<unknown>", ignoreCase = true)) {
            val historyString = prefs.getString("recent_artists_list", "") ?: ""
            val currentList = if (historyString.isBlank()) {
                mutableListOf()
            } else {
                historyString.split("|").map { it.trim() }.filter { it.isNotBlank() }.toMutableList()
            }
            currentList.remove(song.artist.trim())
            currentList.add(0, song.artist.trim())
            val trimmedList = currentList.take(3)
            prefs.edit {
                putString("recent_artists_list", trimmedList.joinToString("|"))
                    .putString("last_played_artist", song.artist) // Backwards compatibility
            }
        }

        // EXTREME LATENCY REMOVAL: Deleted explicit blocking network call! 
        // ExoPlayer uses ResolvingDataSource to resolve URIs asynchronously in the background AFTER opening the player instantly!
    }

    /**
     * Play an online song and set queue context.
     */
    fun playOnlineSongWithQueue(song: OnlineSong, queue: List<OnlineSong>, index: Int) {
        CrashDiagnostics.recordEvent(getApplication(), "explore.search_result.play")
        if (song.videoId.isBlank()) {
            Log.w(TAG, "Ignoring an online playback request without a video ID")
            return
        }

        // Remove duplicate/invalid IDs and guarantee that the selected song is in the queue.
        val stableQueue = (queue + song)
            .filter { it.videoId.isNotBlank() }
            .distinctBy { it.videoId }
        val selectedIndex = stableQueue.getOrNull(index)
            ?.takeIf { it.videoId == song.videoId }
            ?.let { index }
            ?: stableQueue.indexOfFirst { it.videoId == song.videoId }
        if (selectedIndex !in stableQueue.indices) {
            Log.w(TAG, "Selected search result is missing from its playback queue")
            return
        }

        _uiState.update {
            it.copy(
                onlineQueue = stableQueue,
                currentOnlineIndex = selectedIndex
            )
        }
        playOnlineSong(song)

        // Carry the same immutable selection that was just committed to MVI state. The
        // receiver no longer races currentOnlineSong/onlineQueue StateFlow projections.
        val request = ExplorePlaybackRequest(song, stableQueue, selectedIndex)
        if (!_playbackTriggerEvent.tryEmit(request)) {
            Log.w(TAG, "Explore playback hand-off buffer was full; request was not queued")
        }

        if (selectedIndex + 1 < stableQueue.size) {
            YouTubeMusic.prefetchStream(stableQueue[selectedIndex + 1].videoId)
        }
    }

    fun addToQueueNext(song: OnlineSong) {
        val currentQueue = _uiState.value.onlineQueue.toMutableList()
        val currentIndex = _uiState.value.currentOnlineIndex
        currentQueue.add(currentIndex + 1, song)
        _uiState.update { it.copy(onlineQueue = currentQueue) }
    }

    fun addToQueueLast(song: OnlineSong) {
        val currentQueue = _uiState.value.onlineQueue.toMutableList()
        currentQueue.add(song)
        _uiState.update { it.copy(onlineQueue = currentQueue) }
    }

    fun updateActiveSongAndIndex(index: Int, song: OnlineSong?) {
        _uiState.update { 
            it.copy(
                currentOnlineIndex = index,
                currentOnlineSong = song
            )
        }
    }

    // ========== Detail Pages ==========

    fun loadAlbum(browseId: String) {
        _uiState.update { it.copy(isLoadingDetail = true) }
        detailLoadJob?.cancel()
        detailLoadJob = viewModelScope.launch {
            try {
                val result = YouTubeMusic.album(browseId)
                result.onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            albumDetail = res,
                            detailStack = it.detailStack + DetailType.ALBUM
                        )
                    }
                    prefetchUrls(listOfNotNull(res.album.thumbnailUrl) + res.songs.map { it.thumbnailUrl })
                    // An opened album almost always starts at its first track: warm those stream
                    // URLs now so tapping Play does not wait on resolution.
                    YouTubeMusic.prewarmLikelyTracks(res.songs.map { it.videoId })
                }
                result.onFailure { _uiState.update { it.copy(error = "Failed to load album") } }
            } finally {
                _uiState.update { it.copy(isLoadingDetail = false) }
            }
        }
    }

    fun loadArtist(browseId: String, fallbackThumbnailUrl: String? = null) {
        _uiState.update { it.copy(isLoadingDetail = true) }
        detailLoadJob?.cancel()
        detailLoadJob = viewModelScope.launch {
            try {
                val result = YouTubeMusic.artist(browseId)
                result.onSuccess { res ->
                    _uiState.update { state ->
                        val correctedThumbnailUrl = res.artist.thumbnailUrl.takeIf { !it.isNullOrBlank() } ?: fallbackThumbnailUrl
                        val updatedArtist = res.artist.copy(thumbnailUrl = correctedThumbnailUrl)
                        state.copy(
                            artistDetail = res.copy(artist = updatedArtist),
                            detailStack = state.detailStack + DetailType.ARTIST
                        )
                    }
                    prefetchUrls(listOfNotNull(res.artist.thumbnailUrl))
                    prefetchThumbnails(res.sections.flatMap { it.items.take(4) })
                }
                result.onFailure { _uiState.update { it.copy(error = "Failed to load artist") } }
            } finally {
                _uiState.update { it.copy(isLoadingDetail = false) }
            }
        }
    }

    fun loadPlaylist(playlistId: String) {
        _uiState.update { it.copy(isLoadingDetail = true) }
        detailLoadJob?.cancel()
        detailLoadJob = viewModelScope.launch {
            try {
                val result = YouTubeMusic.playlist(playlistId)
                result.onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            playlistDetail = res,
                            detailStack = it.detailStack + DetailType.PLAYLIST
                        )
                    }
                    prefetchUrls(listOfNotNull(res.playlist.thumbnailUrl) + res.songs.map { it.thumbnailUrl })
                    // Same as albums: the first tracks of a freshly opened playlist are warmed so
                    // the first tap plays immediately.
                    YouTubeMusic.prewarmLikelyTracks(res.songs.map { it.videoId })
                }
                result.onFailure { _uiState.update { it.copy(error = "Failed to load playlist") } }
            } finally {
                _uiState.update { it.copy(isLoadingDetail = false) }
            }
        }
    }

    fun updatePlaylistDetails(
        playlistId: String,
        title: String,
        description: String,
        privacy: String
    ) {
        _uiState.update { state ->
            val page = state.playlistDetail
            if (page?.playlist?.playlistId != playlistId) {
                state
            } else {
                state.copy(
                    playlistDetail = page.copy(
                        playlist = page.playlist.copy(title = title),
                        description = description.takeIf { it.isNotBlank() },
                        privacy = privacy
                    )
                )
            }
        }
    }

    fun loadSectionDetails(browseId: String, params: String?, fallbackTitle: String = "Section") {
        _uiState.update { it.copy(isLoadingDetail = true) }
        detailLoadJob?.cancel()
        detailLoadJob = viewModelScope.launch {
            try {
                val result = YouTubeMusic.section(browseId, params)
                result.onSuccess { res ->
                    _uiState.update {
                        val correctedTitle = if (res.title == "Section") fallbackTitle else res.title
                        it.copy(
                            sectionDetail = res.copy(title = correctedTitle),
                            detailStack = it.detailStack + DetailType.SECTION
                        )
                    }
                    prefetchThumbnails(res.items.take(12))
                }
                result.onFailure { _uiState.update { it.copy(error = "Failed to load section") } }
            } finally {
                _uiState.update { it.copy(isLoadingDetail = false) }
            }
        }
    }
    fun popDetailStack() {
        _uiState.update { state ->
            if (state.detailStack.isEmpty()) return@update state
            val nextStack = state.detailStack.dropLast(1)
            val popped = state.detailStack.last()
            when (popped) {
                DetailType.ALBUM -> state.copy(albumDetail = null, detailStack = nextStack)
                DetailType.PLAYLIST -> state.copy(playlistDetail = null, detailStack = nextStack)
                DetailType.ARTIST -> state.copy(artistDetail = null, detailStack = nextStack)
                DetailType.SECTION -> state.copy(sectionDetail = null, detailStack = nextStack)
            }
        }
    }

    fun resetToHome() {
        _uiState.update { state ->
            state.copy(
                albumDetail = null,
                artistDetail = null,
                playlistDetail = null,
                sectionDetail = null,
                detailStack = emptyList(),
                searchQuery = "",
                searchResults = emptyList(),
                suggestionItems = emptyList(),
                searchTopResult = null,
                searchSections = emptyList(),
                isSearching = false
            )
        }
        cameFromLibrary = false
    }
    // ========== Start Radio ==========

    fun startRadio(videoId: String) {
        startRadioInternal(videoId, seedSong = null)
    }

    /** Start a mix from a specific song and keep that song at the front of the queue. */
    fun startRadio(seedSong: OnlineSong) {
        startRadioInternal(seedSong.videoId, seedSong)
    }

    private fun startRadioInternal(videoId: String, seedSong: OnlineSong?) {
        _uiState.update { it.copy(isLoadingStream = true, error = null, streamError = null) }
        viewModelScope.launch {
            try {
                val radioResult = YouTubeMusic.startRadio(videoId)
                val radioSongs = radioResult.getOrElse { radioError ->
                    Log.w(TAG, "Radio request failed; falling back to related songs", radioError)
                    emptyList()
                }

                // A radio response may be empty or contain only the seed song. Fall back
                // to related songs so Start mix can still populate a multi-song queue.
                val needsRelatedFallback = radioSongs.isEmpty() ||
                    (seedSong != null && radioSongs.none { it.videoId != seedSong.videoId })
                val candidates = if (!needsRelatedFallback) {
                    radioSongs
                } else {
                    YouTubeMusic.relatedSongs(videoId).getOrElse { relatedError ->
                        Log.w(TAG, "Related-song fallback failed for $videoId", relatedError)
                        emptyList()
                    }
                }

                val mixQueue = if (seedSong != null) {
                    listOf(seedSong) + candidates.filterNot { it.videoId == seedSong.videoId }
                } else {
                    candidates
                }

                if (mixQueue.isNotEmpty()) {
                    playOnlineSongWithQueue(mixQueue.first(), mixQueue, 0)
                    if (seedSong != null && mixQueue.size == 1) {
                        _uiState.update {
                            it.copy(error = "Could not load related songs; playing the selected song only")
                        }
                    }
                } else {
                    _uiState.update { it.copy(error = "Failed to start radio: no songs were returned") }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to start radio for $videoId", e)
                _uiState.update { it.copy(error = "Failed to start radio") }
            } finally {
                _uiState.update { it.copy(isLoadingStream = false) }
            }
        }
    }

    // ========== YouTube Playlist Management ==========

    fun subscribeToArtist(channelId: String) {
        // Optimistically update UI state
        _uiState.update { state ->
            if (state.artistDetail?.artist?.browseId == channelId) {
                state.copy(
                    artistDetail = state.artistDetail.copy(
                        artist = state.artistDetail.artist.copy(isSubscribed = true)
                    )
                )
            } else {
                state
            }
        }
        viewModelScope.launch {
            try {
                val result = YouTubeMusic.subscribeArtist(channelId)
                result.onSuccess {
                    Log.d(TAG, "Subscribed to artist $channelId")
                    _subscriptionChanged.value = true
                    _uiState.update { state ->
                        if (state.artistDetail?.artist?.browseId == channelId) {
                            state.copy(
                                artistDetail = state.artistDetail.copy(
                                    artist = state.artistDetail.artist.copy(isSubscribed = true)
                                )
                            )
                        } else {
                            state
                        }
                    }
                }
                result.onFailure { e ->
                    Log.e(TAG, "Subscribe failed, reverting", e)
                    _uiState.update { state ->
                        if (state.artistDetail?.artist?.browseId == channelId) {
                            state.copy(
                                artistDetail = state.artistDetail.copy(
                                    artist = state.artistDetail.artist.copy(isSubscribed = false)
                                )
                            )
                        } else {
                            state
                        }
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Subscribe error", e)
            }
        }
    }

    fun unsubscribeFromArtist(channelId: String) {
        // Optimistically update UI state
        _uiState.update { state ->
            if (state.artistDetail?.artist?.browseId == channelId) {
                state.copy(
                    artistDetail = state.artistDetail.copy(
                        artist = state.artistDetail.artist.copy(isSubscribed = false)
                    )
                )
            } else {
                state
            }
        }
        viewModelScope.launch {
            try {
                val result = YouTubeMusic.unsubscribeArtist(channelId)
                result.onSuccess {
                    Log.d(TAG, "Unsubscribed from artist $channelId")
                    _subscriptionChanged.value = true
                    _uiState.update { state ->
                        if (state.artistDetail?.artist?.browseId == channelId) {
                            state.copy(
                                artistDetail = state.artistDetail.copy(
                                    artist = state.artistDetail.artist.copy(isSubscribed = false)
                                )
                            )
                        } else {
                            state
                        }
                    }
                }
                result.onFailure { e ->
                    Log.e(TAG, "Unsubscribe failed, reverting", e)
                    _uiState.update { state ->
                        if (state.artistDetail?.artist?.browseId == channelId) {
                            state.copy(
                                artistDetail = state.artistDetail.copy(
                                    artist = state.artistDetail.artist.copy(isSubscribed = true)
                                )
                            )
                        } else {
                            state
                        }
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Unsubscribe error", e)
            }
        }
    }



    fun clearError() {
        _uiState.update { 
            it.copy(
                error = null,
                streamError = null
            )
        }
    }

    // ========== Speed Dial & Not Interested ==========

    private val gson = com.google.gson.Gson()

    fun getPinnedSpeedDialSongs(): List<OnlineSong> {
        val json = prefs.getString("speed_dial_songs_json", null) ?: return emptyList()
        return try {
            val type = object : com.google.gson.reflect.TypeToken<List<OnlineSong>>() {}.type
            gson.fromJson(json, type) ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun savePinnedSpeedDialSongs(songs: List<OnlineSong>) {
        prefs.edit { putString("speed_dial_songs_json", gson.toJson(songs)) }
        _uiState.update { state -> state.copy(pinnedSpeedDialIds = songs.map { it.videoId }.toSet()) }
    }

    fun pinToSpeedDial(song: OnlineSong) {
        val current = getPinnedSpeedDialSongs().toMutableList()
        val exists = current.any { it.videoId == song.videoId }
        if (exists) {
            current.removeAll { it.videoId == song.videoId }
            viewModelScope.launch {
                try {
                    YouTubeMusic.updateLikeStatus(song.videoId, YouTubeMusic.LikeStatus.INDIFFERENT)
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to send indifferent status to YT", e)
                }
            }
        } else {
            current.add(0, song)
            viewModelScope.launch {
                try {
                    YouTubeMusic.updateLikeStatus(song.videoId, YouTubeMusic.LikeStatus.LIKE)
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to send like status to YT", e)
                }
            }
        }
        savePinnedSpeedDialSongs(current)
        
        viewModelScope.launch {
            val mergedSections = fetchMergedHomeFeed()
            _uiState.update { it.copy(homeSections = mergedSections) }
        }
    }

    fun setNotInterested(song: OnlineSong) {
        val current = _uiState.value.notInterestedIds.toMutableSet()
        current.add(song.videoId)
        _uiState.update { it.copy(notInterestedIds = current) }
        
        prefs.edit { putStringSet("not_interested_ids", current) }

        viewModelScope.launch {
            try {
                YouTubeMusic.updateLikeStatus(song.videoId, YouTubeMusic.LikeStatus.DISLIKE)
            } catch (e: Exception) {
                Log.e(TAG, "Failed to send not interested/dislike feedback to YouTube Music", e)
            }
            
            val mergedSections = fetchMergedHomeFeed()
            _uiState.update { it.copy(homeSections = mergedSections) }
        }

        val filteredSearchResults = _uiState.value.searchResults.filterNot { item ->
            item is SearchItem.Song && item.song.videoId == song.videoId
        }
        
        val updatedAlbumDetail = _uiState.value.albumDetail?.let { album ->
            album.copy(songs = album.songs.filterNot { it.videoId == song.videoId })
        }
        val updatedPlaylistDetail = _uiState.value.playlistDetail?.let { playlist ->
            playlist.copy(songs = playlist.songs.filterNot { it.videoId == song.videoId })
        }

        _uiState.update { state ->
            state.copy(
                searchResults = filteredSearchResults,
                albumDetail = updatedAlbumDetail,
                playlistDetail = updatedPlaylistDetail
            )
        }
    }

    private fun prefetchThumbnails(items: List<SearchItem>) {
        val urls = items.mapNotNull { item ->
            when (item) {
                is SearchItem.Song -> item.song.thumbnailUrl
                is SearchItem.Album -> item.album.thumbnailUrl
                is SearchItem.Artist -> item.artist.thumbnailUrl
                is SearchItem.Playlist -> item.playlist.thumbnailUrl
            }
        }
        prefetchUrls(urls)
    }

    private fun prefetchUrls(urls: List<String?>) {
        val applicationContext = getApplication<Application>()
        viewModelScope.launch {
            val loader = applicationContext.imageLoader
            urls.forEach { url ->
                if (!url.isNullOrBlank()) {
                    val req = ImageRequest.Builder(applicationContext)
                        .data(url)
                        .build()
                    loader.enqueue(req)
                }
            }
        }
    }
}

@Stable
data class ExploreUiState(
    val searchQuery: String = "",
    val searchResults: List<SearchItem> = emptyList(),
    val searchTopResult: SearchItem? = null,
    val searchSections: List<com.subhadip.subhumusic.data.innertube.SearchResultSection> = emptyList(),
    val suggestions: List<String> = emptyList(),
    val suggestionItems: List<SearchItem> = emptyList(),
    val isSearching: Boolean = false,
    val homeSections: List<HomeSection> = emptyList(),
    val isLoadingHome: Boolean = false,
    val isLoadingStream: Boolean = false,
    val currentMood: String? = null,
    val currentOnlineSong: OnlineSong? = null,
    val error: String? = null,
    val albumDetail: AlbumPage? = null,
    val artistDetail: ArtistPage? = null,
    val playlistDetail: PlaylistPage? = null,
    val sectionDetail: HomeSection? = null,
    val isLoadingDetail: Boolean = false,
    val isRefreshing: Boolean = false,
    val searchHistory: List<String> = emptyList(),
    val homeMoods: List<String> = emptyList(),
    val searchFilter: SearchFilter? = null,
    val streamUrl: String? = null,
    val streamError: String? = null,
    val onlineQueue: List<OnlineSong> = emptyList(),
    val currentOnlineIndex: Int = -1,
    val isLoadingMoreHome: Boolean = false,
    val pinnedSpeedDialIds: Set<String> = emptySet(),
    val notInterestedIds: Set<String> = emptySet(),
    val detailStack: List<DetailType> = emptyList()
)
