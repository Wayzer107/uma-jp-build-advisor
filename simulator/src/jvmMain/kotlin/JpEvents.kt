// SPDX-License-Identifier: AGPL-3.0-or-later
import io.github.mee1080.umasim.data.Status
import io.github.mee1080.umasim.simulation2.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import kotlin.random.Random

@Serializable
data class EventPool(val chain: List<Int>, val common: List<Int>)

@Serializable
data class EventHint(val id: Int, val name: String, val level: Int)

@Serializable
data class EventBranch(
    val values: List<Int>, val hints: List<EventHint>, val end: Boolean, val uncertain: Boolean,
    val conditions: List<String>,
    val requires: List<List<Int>> = emptyList(),
    val moods: List<Int> = emptyList(),
    val energy_min: Int? = null,
    val energy_max: Int? = null
) {
    fun available(s: Status, choices: Map<Int, Int>): Boolean =
        requires.all { (id, option) -> choices[id] == option } &&
            (moods.isEmpty() || (s.motivation + 3).coerceIn(1, 5) in moods) &&
            (energy_min == null || s.hp >= energy_min) &&
            (energy_max == null || s.hp <= energy_max)

    fun reward(): Status {
        val v = values
        require(v.size == 10)
        return Status(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8],
            skillHint = hints.associate { it.name to it.level })
    }
}

@Serializable
data class EventOption(val option: Int, val branches: List<EventBranch>)

@Serializable
data class EventPlan(
    val supports: Map<Int, EventPool>,
    val fixed: Map<Int, Int>,
    val trainee: List<Int>,
    val events: Map<Int, List<EventOption>>
)

// Replaces RandomEvents. Shuntaisai's scenario, goals and outing callbacks remain upstream.
class JpEvents(state: SimulationState, private val plan: EventPlan, private val weights: List<Double>) :
    SimulationEvents() {
    private data class Slot(val member: Int, val id: Int, val chain: Boolean = false)
    private val slots = ArrayDeque<Slot>()
    private val step = IntArray(6)
    private val ended = BooleanArray(6)
    private val applied = IntArray(6)
    private val choices = mutableMapOf<Int, Int>()
    private val picked = mutableListOf<Int>()
    private val skipped = mutableListOf<Int>()
    private val hintIds = mutableListOf<Int>()
    private var uncertain = 0
    private var fixedCount = 0
    private val gains = IntArray(9)

    init {
        val common = mutableListOf<Slot>()
        state.member.forEach { member ->
            if (!member.guest && !member.outingType) {
                val pool = plan.supports.getValue(member.card.id)
                repeat(pool.chain.size) { slots.add(Slot(member.index, 0, true)) }
                pool.common.randomOrNull()?.let { common.add(Slot(member.index, it)) }
            }
        }
        slots.addAll(common.shuffled().take(3))
        plan.trainee.shuffled().take(6).forEach { slots.add(Slot(-1, it)) }
        slots.shuffle()
        // When both trainee events were sampled, play the prerequisite first.
        // Leave the number and timing of trainee slots unchanged.
        val pending = slots.filter { it.member < 0 }.toMutableList()
        for (index in slots.indices) {
            if (slots[index].member >= 0) continue
            val next = pending.firstOrNull { candidate ->
                plan.events[candidate.id].orEmpty().none { option ->
                    option.branches.any { branch ->
                        branch.requires.any { req -> pending.any { it.id == req.first() } }
                    }
                }
            } ?: error("Cyclic JP trainee prerequisites")
            slots[index] = next
            pending.remove(next)
        }
    }

    // Score actual available energy, mood and bond headroom. Unknown odds use the
    // least valuable whole branch of each choice, never the best random roll.
    private fun score(b: EventBranch, state: SimulationState, member: MemberState?): Double {
        val v = b.values
        val s = state.status
        val energy = v[6].coerceIn(-s.hp, maxOf(0, s.maxHp + v[8] - s.hp))
        val mood = (s.motivation + v[7]).coerceIn(-2, if (s.motivation > 2) 3 else 2) - s.motivation
        val bond = if (member == null) 0 else v[9].coerceIn(-member.relation, 100 - member.relation)
        val levels = b.hints.sumOf { minOf(it.level, 5 - (s.skillHint[it.name] ?: 0)) }
        return (0..5).sumOf { v[it] * weights[it] } + energy * (if (s.hp < 50) 2.0 else 1.0) +
            mood * 15 + bond * 1.5 + v[8] * 2 + levels * weights[6] * 6
    }

    override fun beforeAction(state: SimulationState): SimulationState {
        val fixed = plan.fixed[state.turn]
        if (fixed != null) return applyEvent(state, fixed, -1, false, true)
        val turn = state.turn
        if (turn % 2 != 0 || turn >= 72 || state.shuntaisaiStatus?.campTurns?.contains(turn) == true ||
            slots.isEmpty() || Random.nextDouble() >= 0.85) return state
        while (slots.isNotEmpty()) {
            val slot = slots.removeFirst()
            val index = slot.member
            if (!slot.chain) return applyEvent(state, slot.id, index, false, false)
            if (ended[index]) continue
            val pool = plan.supports.getValue(state.member[index].card.id)
            return applyEvent(state, pool.chain[step[index]++], index, true, false)
        }
        return state
    }

    private fun applyEvent(state: SimulationState, id: Int, index: Int, chain: Boolean, fixed: Boolean): SimulationState {
        val member = state.member.getOrNull(index)
        val candidates = plan.events[id].orEmpty().mapNotNull { option ->
            val branch = option.branches.filter { it.available(state.status, choices) }
                .minByOrNull { score(it, state, member) }
            branch?.let { option.option to it }
        }
        if (candidates.isEmpty()) {
            skipped.add(id)
            return state
        }
        val (choice, branch) = candidates.maxBy { (_, b) ->
            score(b, state, member) - (if (chain && b.end) 1000 else 0)
        }
        val reward = branch.reward()
        var after = state.addStatus(reward)
        if (branch.conditions.isNotEmpty()) {
            after = after.copy(condition = (after.condition + branch.conditions).distinct())
        }
        if (member != null) {
            val bond = branch.values[9]
            if (bond != 0) after = after.addRelation(maxOf(-member.relation, bond), member)
            if (chain) {
                applied[index]++
                ended[index] = branch.end
            }
        }
        val a = after.status
        val s = state.status
        gains[0] += a.speed - s.speed
        gains[1] += a.stamina - s.stamina
        gains[2] += a.power - s.power
        gains[3] += a.guts - s.guts
        gains[4] += a.wisdom - s.wisdom
        gains[5] += a.skillPt - s.skillPt
        gains[6] += a.hp - s.hp
        gains[7] += a.motivation - s.motivation
        if (member != null) gains[8] += after.member[index].relation - member.relation
        branch.hints.forEach {
            if ((a.skillHint[it.name] ?: 0) > (s.skillHint[it.name] ?: 0)) hintIds.add(it.id)
        }
        if (branch.uncertain) uncertain++
        if (fixed) fixedCount++
        choices[id] = choice
        picked.add(id)
        picked.add(choice)
        return after
    }

    fun summary() = buildJsonObject {
        put("fixed", fixedCount)
        put("uncertain", uncertain)
        putJsonArray("gains") { gains.forEach { add(it) } }
        putJsonArray("steps") { applied.forEach { add(it) } }
        putJsonArray("picked") { picked.forEach { add(it) } }
        putJsonArray("skipped") { skipped.forEach { add(it) } }
        putJsonArray("hints") { hintIds.distinct().forEach { add(it) } }
    }
}
