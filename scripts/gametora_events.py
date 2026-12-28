"""Import numeric events from a pinned GameTora JP snapshot.

The dictionary and feeds form one unit. Event and skill names are never used
as keys. Older balance alternatives in row metadata are deliberately excluded.
"""

import hashlib
import json
import re
from collections import defaultdict
from urllib.request import Request, urlopen

BASE = "https://gametora.com/data/umamusume"
PINS = {
    "dict/evrew": "c7713fa4a44bb93fbc17ab70880d9f97864f7058fc778ce9ea068ec79d7c6127",
    "training_events/ssr": "db697b52acb8e4c0f8f7f5fce75e5dbc81a870f049367c4842ad115ea3b82e64",
    "training_events/sr": "74378236e2a014e47fd9ddd285a8efcdb355e78dc79ab10fb6163d5bb3757649",
    "training_events/shared": "91326a3d9d1337ba41e090c83afca9bd8cfd954a19798f855bec80984dd1c3fb",
    "training_events/char": "00c0ebbe10d95d85916ddbf6c054f62054e6def335c0429ef9c36c7084185f34",
    "training_events/char_card": "55fd3438b57e2a853a1c1ef8b95adedc043b4390146500ea07970fa2798b7417",
    "training_events/friend": "0399fd4ee8adf4e15868efe590bdd2ded49f500bb9035b44b98a752bbf214d1b",
    "training_events/group": "957e36f0d5edbf7905b19555e556b2efdabf5ea70d357360d48e7a11123620cf",
}
SOURCES = {k.split("/")[-1]: f"{BASE}/{k}.{sha[:8]}.json" for k, sha in PINS.items()}


def feeds(folder):
    for key, sha in PINS.items():
        name = key.split("/")[-1]
        if folder:
            data = (folder / (key + ".json")).read_bytes()
        else:
            req = Request(SOURCES[name], headers={"User-Agent": "uma-jp-build-advisor-catalog-updater/1.0"})
            with urlopen(req, timeout=45) as f:
                data = f.read()
        if hashlib.sha256(data).hexdigest() != sha:
            raise ValueError(f"Unreviewed GameTora snapshot: {key}")
        yield name, json.loads(data)


STATS = dict(
    sp="speed",
    st="stamina",
    po="power",
    gu="guts",
    **{"in": "wit"},
    pt="skill_points",
    mo="mood",
    en="energy",
    bo="bond",
    me="max_energy",
)
CONDITIONS = {
    1: "夜ふかし気味",
    2: "なまけ癖",
    4: "太り気味",
    6: "練習ベタ",
    7: "切れ者",
    8: "愛嬌○",
    9: "注目株",
    10: "練習上手○",
    11: "練習上手◎",
    25: "ポジティブ思考",
    26: "幸運体質",
    32: "リフレッシュの心得",
}
# Keep conditional effects visible, even where the simulator lacks the state to apply them.
GATES = {
    "brg",
    "other_cases",
    "both_previous_chain_good",
    "one_previous_chain_good",
    "both_previous_chain_bad",
    "bp2",
    "fans_minimum",
    "fans_maximum",
    "result_good",
    "result_average",
    "result_bad",
    "most_trained",
    "pl",
    "ct",
    "co",
    "sc",
    "se_has",
    "se_h",
    "se_nh",
    "stat_not_disabled",
}
EXTRA = {
    "bo_l_c",
    "bo_r",
    "bo_l",
    "event_block",
    "event_unlock",
    "rtu",
    "fd",
    "et",
    "oofa",
    "ha",
    "shun_act_low",
    "ntsr",
    "yhs_tix",
    "yhs_sr",
    "fe",
    "mt",
    "ds",
    "veggies",
    "all_disc",
    "sga",
    "ttl_gauge",
    "ttl_gauge_all",
    "rf",
    "bf",
    "yf",
}
# Missing chains and missing or misattributed bond parameters in the pinned feed.
CHECKED = {
    830221001: (30221, [[dict(energy=5, stamina=5, bond=5)]]),
    830221002: (30221, [[dict(energy=10, stamina=5, bond=5)]]),
    830221003: (30221, [[dict(energy=10, stamina=5, bond=5, hints=[dict(id=201351, level=1)])]]),
    801140002: (
        30292,
        [[dict(energy=10, stamina=5, power=5, bond=5)], [dict(hints=[dict(id=204102, level=1)], bond=5)]],
    ),
    801075002: (30293, [[dict(wit=20, bond=5)], [dict(hints=[dict(id=203362, level=1)], bond=5)]]),
    830240001: (30240, [[dict(stamina=15, bond=5)]]),
    830240002: (30240, [[dict(stamina=15, bond=5)]]),
    830240003: (30240, [[dict(stamina=15, bond=5, hints=[dict(id=200591, level=1)])]]),
}
GAMEWITH = "https://gamewith.jp/uma-musume/article/show/"
REVIEWED = {
    501105101: (395718, [[dict(wit=25)], [dict(energy=20)], [dict(skill_points=20)]]),
    501083102: (
        392734,
        [[dict(energy=30)], [dict(speed=8, stamina=8, power=8, guts=8, wit=8)], [dict(skill_points=35)]],
    ),
    801095001: (590646, [[dict(speed=15, bond=5)], [dict(guts=15, bond=5)]]),
    801095002: (
        590646,
        [[dict(speed=10, guts=10, bond=5)], [dict(hints=[dict(id=204272, level=1)], bond=5)]],
    ),
    501075524: (
        587801,
        [
            [
                dict(moods=[5], last_training=10, skill_points=10),
                dict(moods=[1, 2, 3, 4], mood=1, skill_points=15),
                dict(when=[["low_energy_threshold_unknown"]], energy=10, last_training=10),
            ]
        ],
    ),
}


class Unsupported(ValueError):
    """The row needs a separate review before it can replace another source."""


def amounts(value):
    if not isinstance(value, str) or not re.fullmatch(r"[+-]\d+(?:/[+-]\d+)*", value):
        raise Unsupported(f"amount {value}")
    return list(map(int, value.split("/")))


def hint(sid, value, skills):
    levels = amounts(value)
    if sid not in skills or not all(1 <= n <= 5 for n in levels) or len(levels) > 2:
        raise Unsupported(f"hint {sid} {value}")
    item = {"id": sid, "level": levels[0]}
    if len(levels) > 1:
        item["alternative"] = levels[1]
    return item


def effect(b, x, skills, owner):
    code = x[0]
    value = x[1] if len(x) > 1 else None
    target = x[2] if len(x) > 2 else None
    if len(x) > 3:
        if len(x) != 4 or x[3] is not True:
            raise Unsupported(code)
        optional = {}
        effect(optional, x[:3], skills, owner)
        if "conditions" in optional:
            b.setdefault("chance_conditions", []).extend(optional["conditions"])
        else:
            b.setdefault("chance_rewards", []).append(optional)
    elif code in STATS or code == "5s":
        if code == "bo" and target and owner != target:
            if owner:
                raise Unsupported(f"bond recipient {target}")
            b.setdefault("other_bonds", []).append([target, amounts(value)[0]])
            return
        if code == "bo" and target == 1018 and value in ("++5", "++10"):
            value = value[1:]
        values = amounts(value)
        for k in (list(STATS.values())[:5] if code == "5s" else [STATS[code]]):
            if k in b:
                raise Unsupported("duplicate " + k)
            b[k] = values[0] if len(values) == 1 else [min(values), max(values)]
            if len(values) > 2:
                b.setdefault("possible_values", {})[k] = values
    elif code == "sk":
        b.setdefault("hints", []).append(hint(target, value, skills))
    elif code == "sr":
        if "alternatives" in b:
            raise Unsupported(code)
        b["alternatives"] = [hint(k["d"], k["v"], skills) for k in target]
    elif code == "sg" and target in skills:
        b.setdefault("acquired", []).append(target)
    elif code == "ee":
        b["end_chain"] = True
    elif code == "no":
        b["no_effect"] = True
    elif code == "se":
        if target in CONDITIONS:
            b.setdefault("conditions", []).append(CONDITIONS[target])
        else:
            b.setdefault("condition_ids", []).append(target)
    elif code == "he":
        b["cure"] = target or "negative"
    elif code == "brf":
        b["affects_step"] = int(target)
    elif code in ("lo_s", "hi_s", "ls", "rs"):
        b[
            {"lo_s": "lowest_stat", "hi_s": "highest_stat", "ls": "last_training", "rs": "random_stats"}[code]
        ] = ([target, amounts(value)[0]] if code == "rs" else amounts(value)[0])
    elif code in EXTRA:
        b.setdefault("additional_effects", []).append(x)
    else:
        raise Unsupported(code)


def decode(option, dictionary, skills, owner):
    # The pinned data stores references with an offset of 36, with zero unused.
    branches = []
    gates = {}
    b = {}

    def flush():
        if not b:
            raise Unsupported("empty branch")
        branch = {**gates, **b}
        alternatives = branch.pop("alternatives", None)
        if alternatives:
            for h in alternatives:
                branches.append(dict(branch, hints=branch.get("hints", []) + [h]))
        else:
            branches.append(branch)
        b.clear()

    for ref in option[1]:
        if type(ref) != int or not 36 < ref < 36 + len(dictionary):
            raise Unsupported("reward reference")
        x = dictionary[ref - 36]
        code = x[0]
        if code in ("di", "di_s", "nl"):
            if not b and (code == "nl" or not branches):
                continue
            flush()
            if code != "di_s":
                gates.clear()
        elif code == "brp":
            gates["requires_option"] = [x[2], x[1]]
        elif code == "sc" and x[2][0] == "ev_cn_on" and len(x[2]) == 3 and isinstance(x[2][2], int):
            gates.setdefault("requires_story", []).append(x[2][1:])
        elif code in ("mood_min", "mood_max", "mood_exact", "mood_or"):
            n = x[2]
            gates["moods"] = (
                n
                if code == "mood_or"
                else (
                    list(range(n, 6))
                    if code == "mood_min"
                    else list(range(1, n + 1)) if code == "mood_max" else [n]
                )
            )
        elif code in ("energy_min", "energy_max"):
            gates[code] = x[2]
        elif code in GATES:
            gates.setdefault("when", []).append(x)
        else:
            effect(b, x, skills, owner)
    flush()
    return branches


OWNER = {
    "ssr": "support_card_id",
    "sr": "support_card_id",
    "shared": "support_chara_id",
    "group": "support_card_id",
    "friend": "support_chara_id",
    "char": "trainee_chara_id",
    "char_card": "trainee_outfit_id",
}


def import_rows(records, rows, decks, trainees, folder):
    events = records["events"]
    by_story = defaultdict(list)
    for i, rec in events.items():
        by_story[rec["story_id"]].append(i)
    data = dict(feeds(folder))
    dictionary = data.pop("evrew")
    scheduled = {i for d in decks.values() for i in d["chain"] + d["common"]}
    scheduled.update(
        i for d in trainees.values() for i in d["regular"] + d["outfit"] + list(d["fixed"].values())
    )
    imported = {}
    for key, owners in data.items():
        for entry in owners:
            owner = entry[0]
            groups = entry[2:5] if key == "char" else entry[2:] if key == "group" else entry[1:]
            if key == "char":
                # GameTora compresses the two Dance Lesson rewards into its character header.
                sid = 500000000 + owner * 1000 + 506
                choices = [[{STATS[stat]: 20 if stat == "pt" else 10}] for stat in entry[1][1]]
                if len(choices) != 2:
                    raise ValueError(f"Check lesson {sid}")
                for i in by_story[sid]:
                    if events[i]["trainee_chara_id"] == owner and i in scheduled:
                        imported[i] = dict(story=sid, choices=choices, feed=key)
            for group in groups:
                for t in group:
                    if not t or len(t) < 3 or not isinstance(t[1], list) or not str(t[2]).isdigit():
                        continue
                    sid = int(t[2])
                    if sid in CHECKED or sid in REVIEWED:
                        continue
                    ids = [i for i in by_story[sid] if events[i][OWNER[key]] == owner]
                    if not ids:
                        continue
                    who = (
                        records["support-cards"][owner]["character_id"]
                        if key in ("sr", "ssr")
                        else owner if key in ("shared", "friend") else None
                    )
                    try:
                        options = t[1]
                        # Smart Falcon's last case ends in a placeholder. Only
                        # the published +30 energy / +45 SP result is documented.
                        if sid == 501046804:
                            refs = options[0][1]
                            if [dictionary[j - 36] for j in refs[-2:]] != [["di_s"], ["ct", None, "???"]]:
                                raise ValueError("Recheck Smart Falcon alternate")
                            options = [[options[0][0], refs[:-2]]]
                        choices = [decode(op, dictionary, records["skills"], who) for op in options]
                        if not choices:
                            raise Unsupported("empty list")
                    except Unsupported as exc:
                        if scheduled.intersection(ids):
                            raise ValueError(f"Review JP story {sid}: {exc}") from exc
                        continue
                    for i in ids:
                        record = dict(story=sid, choices=choices, feed=key)
                        if i in (14816, 10007):
                            record["limitation"] = (
                                "Published amounts differ between sources. Uses the pinned GameTora value."
                            )
                        if sid == 501046804:
                            record["supplement"] = (
                                "https://kamigame.jp/umamusume/page/366949024097426530.html"
                            )
                            record["limitation"] = (
                                "Unconfirmed extra outcome under previous option 3 excluded."
                            )
                        if i in imported and record != imported[i]:
                            raise ValueError(f"Ambiguous source for {i}")
                        imported[i] = record
    rows.update(imported)
    for sid, (card, choices) in CHECKED.items():
        for i in by_story[sid]:
            rec = events[i]
            if (
                rec["support_card_id"] == card
                or rec["support_chara_id"] == records["support-cards"][card]["character_id"]
            ):
                rows[i] = dict(
                    story=sid,
                    choices=choices,
                    source=f"https://xn--gck1f423k.xn--1bvt37a.tools/supports/{card}/event",
                )
    for sid, (article, choices) in REVIEWED.items():
        for i in by_story[sid]:
            if i in scheduled:
                rows[i] = dict(story=sid, choices=choices, source=GAMEWITH + str(article))
    # Each pair represents one gated finale. Preserve the master identity of
    # both stories without scheduling two finales or guessing which ID fired.
    for i, j in [(5426, 5427), (7776, 7777)]:
        if i not in imported or events[i]["support_card_id"] != events[j]["support_card_id"]:
            raise ValueError(f"Review linked finale {i}")
        rows[i]["merged_event_ids"] = [i, j]
        rows[j] = dict(rows[i], story=events[j]["story_id"])
    # Convert source stage and story references to catalog event IDs. Only
    # resolve within this very chain or outfit, never by title similarity.
    for schedule in [
        *[x["chain"] for x in decks.values()],
        *[x["outfit"] + x["regular"] + list(x["fixed"].values()) for x in trainees.values()],
    ]:
        stories = {events[i]["story_id"]: i for i in schedule}
        for i in schedule:
            if i not in rows:
                continue
            for opt in rows[i]["choices"]:
                for b in opt:
                    if "requires_option" in b:
                        stage, choice = b["requires_option"]
                        if not 1 <= stage <= schedule.index(i):
                            raise ValueError(f"Bad prerequisite in {i}")
                        b["requires"] = [[schedule[stage - 1], choice]]
                    if "requires_story" in b:
                        b["requires"] = [[stories[s], choice] for s, choice in b["requires_story"]]
                    for prev, choice in b.get("requires", []):
                        if not 1 <= choice <= len(rows[prev]["choices"]):
                            raise ValueError(f"Bad prerequisite choice in {i}: {prev}/{choice}")
    # Seven JP shrine visits really do list 30 SP in the reviewed sources.
    # Preserve these exceptions to the more common 35 instead of normalizing.
    shrine_30 = {
        501025102: 302006,
        501031102: 343540,
        501057102: 389522,
        501064102: 427574,
        501066102: 389502,
        501085102: 391588,
        501113102: 509257,
    }
    for i, row in rows.items():
        sid = row["story"]
        if i in scheduled and sid in shrine_30:
            if row["choices"][2] != [{"skill_points": 30}]:
                raise ValueError(f"Recheck shrine reward in {i}")
            row["supplement"] = GAMEWITH + str(shrine_30[sid])
        if i in scheduled and sid == 501026506:
            row["supplement"] = GAMEWITH + "302242"
        if row["story"] != events[i]["story_id"]:
            raise ValueError(f"Story mismatch {i}")
    return dict(SOURCES)
