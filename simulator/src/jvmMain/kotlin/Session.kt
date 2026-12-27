// SPDX-License-Identifier: AGPL-3.0-or-later
import io.github.mee1080.umasim.ai.ShuntaisaiActionSelector
import io.github.mee1080.umasim.data.*
import io.github.mee1080.umasim.scenario.Scenario
import io.github.mee1080.umasim.scenario.shuntaisai.*
import io.github.mee1080.umasim.simulation2.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable
data class Session(
    val facility:String, val levels:List<Int>, val bonds:List<Int>, val attending:List<Int>,
    val turn:Int, val motivation:Int, val energy:Int, val max_energy:Int = 100,
    val stats:List<Int> = listOf(0,0,0,0,0,0), val fans:Int = 1,
    val friendship_counts:List<Int> = List(6){0}, val passion:List<Int> = emptyList(),
    val performance_levels:List<Int> = List(5){1}, val gauges:List<Int> = List(5){0},
    val teachings:List<String> = List(5){"none"}, val presentation:List<Int> = listOf(0,20,0),
    val guests:List<String> = emptyList(), val draws:Int = 2000, val assistance:Int = 0,
    val assignments:List<String>? = null, val skill_counts:List<Int>? = null
)
private fun stat(s:String) = if (s=="wit") StatusType.WISDOM else StatusType.valueOf(s.uppercase())
private fun Status.gain() = JsonArray(listOf(speed,stamina,power,guts,wisdom,skillPt,hp).map { JsonPrimitive(it) })
private fun <T> byStat(xs:List<T>) = trainingType.zip(xs).toMap()
private fun key(t:StatusType) = if(t==StatusType.WISDOM) "wit" else t.name.lowercase()

suspend fun snapshot(s:Session, chara:Chara, deck:List<SupportCard>):JsonObject {
    val type=stat(s.facility)
    val raw=Simulator(Scenario.SHUNTAISAI,chara,deck).initialState
    val policy=ShuntaisaiActionSelector()
    policy.init(raw)
    val init=ShuntaisaiScenarioEvents().beforeAction(raw.copy(turn=3),policy)
    val origin=init.shuntaisaiStatus!!
    if(s.performance_levels.any { it>origin.maxLevel }) return buildJsonObject {put("error","performance level")}
    val scenario=origin.copy(turn=s.turn, levels=byStat(s.performance_levels), gauges=byStat(s.gauges),
        joryokuSupportCount=s.assistance,
        teachings=byStat(s.teachings).filterValues{it!="none"}.mapValues{ (_,name) ->
            val names=name.split("+")
            ShuntaisaiTeachingSlot(ShuntaisaiTeaching.valueOf(names[0]),names.getOrNull(1)?.let{ShuntaisaiTeaching.valueOf(it)})
        },
        presentationBonus=ShuntaisaiPresentationBonus(s.presentation[0],s.presentation[1],s.presentation[2]))
    val levels=byStat(s.levels)
    val members=init.member.map { m ->
        if(m.guest) m else m.copy(
            scenarioState=s.assignments?.let { ShuntaisaiMemberState(stat(it[m.index]).takeIf{t->t!=StatusType.NONE}) } ?: m.scenarioState,
            supportState=m.supportState!!.copy(relation=s.bonds[m.index],friendCount=s.friendship_counts[m.index],
                passionTurn=if(m.card.id in s.passion) 1 else 0))
    }
    val state=init.copy(turn=s.turn,member=members,scenarioStatus=scenario,
        training=init.training.map { it.copy(level=levels.getValue(it.type),levelOverride=null) },
        status=Status(s.stats[0],s.stats[1],s.stats[2],s.stats[3],s.stats[4],s.stats[5],
            hp=s.energy,maxHp=s.max_energy,motivation=s.motivation,fanCount=s.fans))
    val attendees=state.support.filter { it.card.id in s.attending }.map {it.copy(position=type)} +
        s.guests.mapIndexed { i,g -> members.filter{it.guest}[i].copy(position=type,scenarioState=ShuntaisaiMemberState(stat(g))) }
    val training=ShuntaisaiCalculator.getTraining(state,type) ?: state.training.first { it.type==type }.current
    val info=state.baseCalcInfo.copy(training=training,member=attendees,
        speedSkillCount=s.skill_counts?.get(0) ?: 0,healSkillCount=s.skill_counts?.get(1) ?: 0,
        accelSkillCount=s.skill_counts?.get(2) ?: 0)
    val (base,extra,friend)=Calculator.calcTrainingSuccessStatusSeparated(info,ShuntaisaiCalculator.getScenarioCalcBonus(info))
    val action=state.calcTrainingResult(training,attendees) as Training
    val placed=Array(6){IntArray(5)}
    val rainbow=Array(6){IntArray(5)}
    val hist=Array(5){IntArray(7)}
    var any=0
    repeat(s.draws) {
        val offered=state.shuffleMember().support
        var best=0
        trainingType.forEachIndexed { j,facility ->
            var friends=0
            for(m in offered) if(facility in m.positions) {
                placed[m.index][j]++
                if(m.isFriendTraining(facility)) {rainbow[m.index][j]++;friends++}
            }
            hist[j][friends]++
            best=maxOf(best,friends)
        }
        if(best>0)any++
    }
    fun rates(counts:IntArray)=JsonArray(counts.map { JsonPrimitive(it.toDouble()/s.draws) })
    return buildJsonObject {
        put("base",base.first.gain());put("scenario",extra.gain());put("success",(base.first+extra).gain())
        put("friendship",friend);put("practice",scenario.isPractice(type));put("failure_percent",action.failureRate)
        put("any_friendship",any.toDouble()/s.draws)
        putJsonArray("cards"){state.support.forEach {m-> add(buildJsonObject {
            put("id",m.card.id);put("performance",key(m.shuntaisaiPerformance ?: StatusType.NONE))
            put("placed",rates(placed[m.index]));put("friendship",rates(rainbow[m.index]))
        })}}
        putJsonObject("friendship_count_probabilities"){trainingType.forEachIndexed { i,t -> put(key(t),rates(hist[i])) }}
    }
}
