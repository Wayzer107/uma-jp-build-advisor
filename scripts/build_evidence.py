"""Small, server-local joins for planning. No account data or cross-server fallbacks."""
from collections import defaultdict


def build_evidence(db, server, master_hash):
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}

    def rows(table, columns):
        # Both arguments are internal literals. Older clients omit some upgrade tables.
        return db.execute(f"SELECT {columns} FROM {table}") if table in tables else ()

    text = {(category, key): value for category, key, value in db.execute(
        'SELECT category, "index", text FROM text_data WHERE category IN (28, 237, 290)')}
    conditions = defaultdict(list)
    for key, desc, num, sub in rows("skill_upgrade_condition", "id, description_id, num, sub_num"):
        conditions[desc].append([num, sub, key, text.get((290, key))])
    upgrades = defaultdict(list)
    for key, outfit, rank, skill in rows("skill_upgrade_description", "id, card_id, rank, skill_id"):
        upgrades[outfit].append({"rank": rank, "skill_id": skill, "conditions": conditions.get(key)})
    scenarios = {key: text.get((237, key)) for key, in rows("single_mode_scenario", "id")}
    scenario_conditions = {skill: conditions.get(key) for key, skill in
                           rows("skill_upgrade_speciality", "id, skill_id")}
    programs = dict((k, v) for k, v in rows("single_mode_program", "id, race_instance_id"))
    goals = defaultdict(list)
    for key, race_set, group, turn, kind, condition, value, value2 in rows(
        "single_mode_route_race",
        "id, race_set_id, scenario_group_id, turn, condition_type, condition_id, condition_value_1, condition_value_2"
    ):
        instance = programs.get(condition) if kind == 1 else None
        goals[race_set].append([key, group, turn, kind, condition, value, value2, instance, text.get((28, instance))])
    routes = defaultdict(list)
    for chara, scenario, race_set, condition, priority in rows(
        "single_mode_route", "chara_id, scenario_id, race_set_id, condition_set_id, priority"
    ):
        routes[chara].append([scenario, race_set, condition, priority])
    inherited = defaultdict(list)
    groups = defaultdict(list)
    for skill, group, first, second in rows("skill_data", "id, group_id, unique_skill_id_1, unique_skill_id_2"):
        for parent in {first, second} - {0, None}:
            inherited[parent].append(skill)
        if group:
            groups[group].append(skill)
    return {
        "server": server, "master_sha256": master_hash,
        "trials": [[kind, a, b, points] for kind, a, b, points in rows(
            "team_stadium_raw_score", "condition_type, condition_value_1, condition_value_2, score")],
        "trials_bonus": [[kind, a, b, rate] for kind, a, b, rate in rows(
            "team_stadium_score_bonus", "condition_type, condition_value_1, condition_value_2, score_rate")],
        "caps": {rarity: levels for rarity, *levels in rows(
            "support_card_limit", "rarity, limit_0, limit_1, limit_2, limit_3, limit_4")},
        "costs": {k: v for k, v in rows("single_mode_skill_need_point", "id, need_skill_point")},
        "skill_groups": {k: ids for k, ids in groups.items() if len(ids) > 1},
        "unique_links": inherited, "outfit_upgrades": upgrades,
        "scenarios": scenarios, "scenario_conditions": scenario_conditions,
        "routes": routes, "goals": goals,
    }
