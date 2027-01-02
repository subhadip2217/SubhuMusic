package com.subhadip.subhumusic.data.innertube

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StreamUrlCachePolicyTest {

    @Test
    fun `unsigned URL uses conservative cache lifetime`() {
        val now = 1_800_000_000_000L

        assertEquals(
            now + StreamUrlCachePolicy.MAX_CACHE_TTL_MS,
            StreamUrlCachePolicy.expiryFor("https://cdn.example/audio", now)
        )
    }

    @Test
    fun `signed URL cache expires before provider expiry`() {
        val now = 1_800_000_000_000L
        val providerExpirySeconds = (now + 10 * 60_000L) / 1_000L

        val expiresAt = StreamUrlCachePolicy.expiryFor(
            "https://cdn.example/audio?expire=$providerExpirySeconds&itag=140",
            now
        )

        assertEquals(now + 10 * 60_000L - 60_000L, expiresAt)
        assertTrue(StreamUrlCachePolicy.isFresh(expiresAt, now))
        assertFalse(StreamUrlCachePolicy.isFresh(expiresAt, expiresAt))
    }

    @Test
    fun `signed URL never exceeds maximum local cache lifetime`() {
        val now = 1_800_000_000_000L
        val providerExpirySeconds = (now + 3 * 60 * 60_000L) / 1_000L

        assertEquals(
            now + StreamUrlCachePolicy.MAX_CACHE_TTL_MS,
            StreamUrlCachePolicy.expiryFor(
                "https://cdn.example/audio?expire=$providerExpirySeconds",
                now
            )
        )
    }

    @Test
    fun `already expired signed URL is not considered fresh`() {
        val now = 1_800_000_000_000L
        val providerExpirySeconds = (now - 10_000L) / 1_000L
        val expiresAt = StreamUrlCachePolicy.expiryFor(
            "https://cdn.example/audio?expire=$providerExpirySeconds",
            now
        )

        assertFalse(StreamUrlCachePolicy.isFresh(expiresAt, now))
    }
}
