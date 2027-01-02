package com.subhadip.subhumusic.data.innertube

import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

/**
 * Keeps short-lived signed media URLs from lingering in the in-memory playback caches.
 *
 * YouTube stream URLs can carry an explicit "expire" epoch in seconds. We honour that value
 * with a safety margin and also cap our own cache lifetime, so a new play request re-extracts
 * a fresh URL instead of reusing a stale CDN URL.
 */
internal object StreamUrlCachePolicy {
    // Long enough that a tapped track resolved minutes (or a restart) earlier still starts
    // instantly, but short enough that a URL YouTube has already rotated is never reused. The
    // signed `expire` parameter, when present, always wins over this cap.
    const val MAX_CACHE_TTL_MS = 60 * 60 * 1_000L
    private const val EXPIRY_SAFETY_MARGIN_MS = 60 * 1_000L

    fun expiryFor(url: String, nowMs: Long = System.currentTimeMillis()): Long {
        val defaultExpiry = nowMs + MAX_CACHE_TTL_MS
        val signedExpirySeconds = runCatching {
            val rawQuery = URI(url).rawQuery ?: return@runCatching null
            rawQuery.split('&').firstNotNullOfOrNull { parameter ->
                val separator = parameter.indexOf('=')
                if (separator <= 0) {
                    null
                } else {
                    val name = URLDecoder.decode(
                        parameter.substring(0, separator),
                        StandardCharsets.UTF_8.name()
                    )
                    if (name == "expire") {
                        URLDecoder.decode(
                            parameter.substring(separator + 1),
                            StandardCharsets.UTF_8.name()
                        ).toLongOrNull()
                    } else {
                        null
                    }
                }
            }
        }.getOrNull() ?: return defaultExpiry

        val signedExpiryMs = signedExpirySeconds * 1_000L - EXPIRY_SAFETY_MARGIN_MS
        return minOf(defaultExpiry, signedExpiryMs)
    }

    fun isFresh(expiresAtMs: Long, nowMs: Long = System.currentTimeMillis()): Boolean =
        expiresAtMs > nowMs
}
