// SPDX-License-Identifier: AGPL-3.0-or-later
import io.github.mee1080.umasim.ai.ShuntaisaiActionSelector
import io.github.mee1080.umasim.data.*
import io.github.mee1080.umasim.scenario.Scenario
import io.github.mee1080.umasim.simulation2.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.io.File

@Serializable
private data class Copy(val id: Int, val lb: Int)
@Serializable
private data class Factor(val stat: String, val stars: Int)
@Serializable
private data class Request(
    val outfit: Int, val rarity: Int, val rank: Int, val runs: Int,
    val factors: List<Factor>, val decks: List<List<Copy>>, val weights: List<Double> = List(7) { 1.0 }, val session: Session? = null,
    val eventPlan: EventPlan? = null
)

private fun invalid(reason: String): Nothing {
    println(buildJsonObject { put("error", reason) })
    kotlin.system.exitProcess(0)
}

private fun Status.vector() = listOf(speed, stamina, power, guts, wisdom, skillPt)
private fun JsonObjectBuilder.vector(key: String, values: List<Int>) =
    putJsonArray(key) { values.forEach { add(it) } }

fun main() = runBlocking {
    val input = Json.decodeFromString<Request>(readln())
    require(input.decks.size in 1..3 && input.runs in 1..200 && input.runs * input.decks.size <= 200)
    fun data(name: String) = File("data/$name.txt").readText()
    Store.load(data("chara"), data("support_card"), data("team_member"), data("goal_race"), data("race"))
    val chara = Store.getCharaOrNull(input.outfit, input.rarity, input.rank)
        ?: invalid("outfit")
    if (Store.getGoalRaceList(chara.charaId).isEmpty()) invalid("goals")
    val factors = input.factors.map {
        require(it.stars in 1..3)
        (if (it.stat == "wit") StatusType.WISDOM else StatusType.valueOf(it.stat.uppercase())) to it.stars
    }
    val decks = input.decks.map { deck ->
        require(deck.size == 6)
        deck.map {
            val card = Store.getSupportOrNull(it.id, it.lb) ?: invalid("card:" + it.id)
            card
        }
    }
    if (input.session != null) {
        println(snapshot(input.session, chara, decks.single()))
        return@runBlocking
    }
    val w = input.weights
    require(w.size == 7 && w.all { it in 0.1..3.0 })
    val options = ShuntaisaiActionSelector.defaultOptions.map { o ->
        o.copy(speed = o.speed * w[0], stamina = o.stamina * w[1], power = o.power * w[2],
            guts = o.guts * w[3], wisdom = o.wisdom * w[4], skillPt = o.skillPt * w[5],
            skillHint = o.skillHint * w[6], hintSkill = o.hintSkill * w[6])
    }.toTypedArray()
    val eventPlan = input.eventPlan ?: invalid("events")
    val results = decks.map { deck ->
        val samples = List(input.runs) {
            lateinit var events: JpEvents
            val (summary, history) = Simulator(Scenario.SHUNTAISAI, chara, deck, factors)
                .simulateWithHistory(ShuntaisaiActionSelector(*options), eventsProducer = {
                    JpEvents(it, eventPlan, w).also { model -> events = model }
                })
            check(history.size == 78)
            val training = history.filter { it.action is Training }
            val gains = training.map { it.actionResult.status.vector() }
            buildJsonObject {
                vector("final", summary.status.vector())
                vector("training", (0..5).map { i -> gains.sumOf { it[i] } })
                vector("sessions", trainingType.map { summary.trainingCount.getValue(it) })
                vector("withCard", deck.indices.map { summary.support[it].trainingCount })
                vector("friend", deck.indices.map { summary.support[it].friendCount })
                put("failures", training.count { !it.actionResult.success })
                put("rainbows", training.count { (it.action as Training).friendTraining })
                put("rests", summary.sleepCount)
                put("outings", summary.outingCount)
                put("races", summary.raceCount)
                put("hints", summary.trainingHintCount)
                put("events", events.summary())
            }
        }
        JsonArray(samples)
    }
    println(buildJsonObject { put("samples", JsonArray(results)) })
}
