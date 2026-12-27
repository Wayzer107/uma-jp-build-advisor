// SPDX-License-Identifier: AGPL-3.0-or-later
import java.util.concurrent.Executors
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

// Schedule whole careers only. Each invocation owns its selector, events and history.
// The Pi has four cores. Keep one free for other services when running a single batch.
internal suspend fun <T> careerBatches(
    decks: List<T>, runs: Int, simulate: suspend (T) -> JsonObject,
): List<JsonArray> {
    val workers = Integer.getInteger("uma.career.workers", 3).coerceIn(1, 3)
    if (workers == 1 || runs == 1) {
        return decks.map { deck -> JsonArray(List(runs) { simulate(deck) }) }
    }
    return Executors.newFixedThreadPool(minOf(workers, runs)).asCoroutineDispatcher().use { pool ->
        decks.map { deck ->
            coroutineScope {
                // Await in submission order so a slow run cannot reorder the samples.
                JsonArray(List(runs) { async(pool) { simulate(deck) } }.awaitAll())
            }
        }
    }
}
