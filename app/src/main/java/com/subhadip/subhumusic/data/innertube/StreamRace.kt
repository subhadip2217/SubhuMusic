package com.subhadip.subhumusic.data.innertube

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Runs stream resolvers concurrently and returns the first usable result.
 *
 * The SubhuMusic Web Player resolves a track by firing every InnerTube client at once
 * (`Promise.any`) instead of waiting through a sequential fallback chain. The Android app used to
 * do the opposite: a slow NewPipe extraction first, then ANDROID, then IOS — so one slow or
 * bot-checked client added its whole timeout to the tap-to-play delay, and a stalled extractor
 * could leave the UI buffering until the watchdog fired.
 *
 * Every attempt here runs in parallel, the fastest one wins, and the losers are cancelled.
 * This file deliberately stays free of Android and network types so the scheduling behaviour is
 * unit-testable on the JVM.
 */
internal object StreamRace {

    // T is bounded by Any, so a resolved value can always travel through the channel as Any.
    private class Hit(val value: Any)

    private object Miss

    /**
     * @param attempts Resolvers to race. A resolver returns a value on success, or `null`/throws
     * when it cannot serve the track.
     * @param deadlineMs Upper bound for the whole race. Returning `null` when the deadline passes
     * lets the caller continue with its slower, more exhaustive recovery path.
     * @return the first non-null value produced, or `null` if no attempt succeeded in time.
     */
    suspend fun <T : Any> firstSuccess(
        attempts: List<suspend () -> T?>,
        deadlineMs: Long = DEFAULT_DEADLINE_MS,
        dispatcher: CoroutineDispatcher = Dispatchers.IO
    ): T? = coroutineScope {
        if (attempts.isEmpty()) return@coroutineScope null

        val results = Channel<Any>(attempts.size)
        attempts.forEach { attempt ->
            launch(dispatcher) {
                val outcome: Any = try {
                    val value = attempt()
                    if (value != null) Hit(value) else Miss
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // A resolver that failed or timed out is simply out of the race; another
                    // client may still produce a playable URL.
                    Miss
                }
                results.trySend(outcome)
            }
        }

        val startedAtMs = System.currentTimeMillis()
        var winner: T? = null
        var settled = 0
        while (winner == null && settled < attempts.size) {
            val remainingMs = deadlineMs - (System.currentTimeMillis() - startedAtMs)
            if (remainingMs <= 0L) break
            val outcome = withTimeoutOrNull(remainingMs) { results.receive() }
            if (outcome == null) break
            settled++
            val hit = outcome as? Hit
            if (hit != null) {
                @Suppress("UNCHECKED_CAST")
                winner = hit.value as T
            }
        }

        // Stop the losing resolvers so a slow client cannot keep consuming bandwidth that the
        // player now needs for the winning stream.
        coroutineContext.cancelChildren()
        winner
    }

    const val DEFAULT_DEADLINE_MS = 12_000L
}
