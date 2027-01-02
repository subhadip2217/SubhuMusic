package com.subhadip.subhumusic.data.innertube

import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Covers the scheduling contract the fast playback path relies on: the first resolver that produces
 * a stream URL wins, and neither a failing nor a wedged resolver may delay that result.
 */
class StreamRaceTest {

    @Test
    fun `fastest resolver wins and slow resolvers do not add latency`() = runBlocking {
        val attempts: List<suspend () -> String?> = listOf(
            { delay(3_000L); "slow-client" },
            { "fast-client" },
            { delay(6_000L); "slowest-client" }
        )
        val startedAt = System.currentTimeMillis()

        val winner = StreamRace.firstSuccess(attempts = attempts, deadlineMs = 20_000L)

        val elapsedMs = System.currentTimeMillis() - startedAt
        assertEquals("fast-client", winner)
        // A sequential chain would need at least the 3-second loser here.
        assertTrue("Race took ${elapsedMs}ms; losers must not block the winner", elapsedMs < 1_500L)
    }

    @Test
    fun `failing resolver is skipped without blocking the winner`() = runBlocking {
        val attempts: List<suspend () -> String?> = listOf(
            { throw IllegalStateException("bot check") },
            { delay(60L); null },
            { delay(120L); "android-client" }
        )

        val winner = StreamRace.firstSuccess(attempts = attempts, deadlineMs = 5_000L)

        assertEquals("android-client", winner)
    }

    @Test
    fun `no usable stream returns null once every resolver reported`() = runBlocking {
        val attempts: List<suspend () -> String?> = listOf(
            { null },
            { throw IllegalStateException("no formats") },
            { delay(80L); null }
        )
        val startedAt = System.currentTimeMillis()

        val winner = StreamRace.firstSuccess(attempts = attempts, deadlineMs = 5_000L)

        val elapsedMs = System.currentTimeMillis() - startedAt
        assertNull(winner)
        assertTrue("Race took ${elapsedMs}ms; it must stop once all resolvers reported", elapsedMs < 2_000L)
    }

    @Test
    fun `wedged resolver is bounded by the race deadline`() = runBlocking {
        val attempts: List<suspend () -> String?> = listOf({ delay(60_000L); "never-arrives" })
        val startedAt = System.currentTimeMillis()

        val winner = StreamRace.firstSuccess(attempts = attempts, deadlineMs = 250L)

        val elapsedMs = System.currentTimeMillis() - startedAt
        assertNull(winner)
        assertTrue("Race took ${elapsedMs}ms; the deadline must cap a hung resolver", elapsedMs < 3_000L)
    }

    @Test
    fun `empty attempt list resolves nothing`() = runBlocking {
        val attempts: List<suspend () -> String?> = emptyList()
        assertNull(StreamRace.firstSuccess(attempts = attempts, deadlineMs = 100L))
    }
}
