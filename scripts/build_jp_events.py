"""Build the JP numeric event supplement. No dialogue, choice text or private data."""

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import unicodedata
import urllib.request
import gametora_events as gt

REV = "b170f482e75e512e76b5b36fbc6ed9ff494b016e"
URL = f"https://github.com/Cilda/UmaUmaChecker/tree/{REV}/UmaUmaChecker/Library"
SHA = {
    "Events": "df89ea02f9b86bc64f386c03d48ec41e61fa465f89624a2e53f5926e51e579ae",
    "Chara": "52eabd4e307e398a69dc29b6938d7880ae81d110d0c9df3805e596b5ccc63034",
}
STATS = dict(
    zip(
        "スピード スタミナ パワー 根性 賢さ スキルPt 体力 やる気 体力最大値".split(),
        "speed stamina power guts wit skill_points energy mood max_energy".split(),
    )
)
LABELS = {"成功": "success", "大成功": "great", "失敗": "failure", "通常": "normal"}


def norm(s):
    return (
        "".join(unicodedata.normalize("NFKC", s or "").split())
        .replace("～", "~")
        .replace("−", "-")
        .replace("◯", "○")
    )


def title_key(s):
    # Require unique owner and event keys even after typographic normalization.
    s = unicodedata.normalize("NFD", norm(s).casefold())
    return "".join(ch for ch in s if ch.isalnum() or ch in "゙゚")


def read_source(name, folder):
    if folder:
        raw = (folder / (name + ".json")).read_bytes()
    else:
        with urllib.request.urlopen(
            URL.replace("github.com", "raw.githubusercontent.com").replace("/tree/", "/")
            + "/"
            + name
            + ".json",
            timeout=45,
        ) as f:
            raw = f.read()
    if hashlib.sha256(raw).hexdigest() != SHA[name]:
        raise ValueError(f"{name} source hash mismatch")
    owners = defaultdict(list)
    for group in json.loads(raw.decode("utf-8-sig"))["Skills" if name == "Events" else "Chara"].values():
        for owner, entry in group.items():
            events = defaultdict(list)
            for item in entry["Events"]:
                for title, choices in item.items():
                    events[title_key(title)].append(choices)
            owners[title_key(owner)].append(events)
    return owners


def parse_effect(text, chara, skills):
    branches = []
    effect = {}
    text = re.sub(r"(?m)^((?:大成功|成功|失敗)時?[：:])(?=\S)", r"\1\n", text)
    for raw in text.splitlines():
        line = (
            norm(raw)
            .replace("全ステータス+", "5種ステータス+")
            .replace("スキルpt", "スキルPt")
            .replace("体力の最大値", "体力最大値")
        )
        if not line:
            continue
        if m := re.fullmatch(r"(成功|大成功|失敗|通常|パターン[1-9])時?:", line):
            if effect:
                branches.append(effect)
            label = m[1]
            effect = {"branch": LABELS.get(label, "pattern_" + label[-1])}
            continue
        if re.fullmatch(r"※?(?:連続イベントが終了(?:する)?|次回イベントが発生しない)", line):
            effect["end_chain"] = True
            continue
        if m := re.fullmatch(r"やる気(?:が)?(?:(\d)段階)?(アップ|ダウン)", line):
            line = "やる気" + ("+" if m[2] == "アップ" else "-") + (m[1] or "1")
        if m := re.fullmatch(r"『(.+?)』のヒントLv\+([1-5])(?:(?:もしくは|または)ヒントLv\+([1-5]))?", line):
            ids = skills.get(norm(m[1]), [])
            if len(ids) == 1:
                effect.setdefault("hints", []).append(
                    {"id": ids[0], "level": int(m[2]), **({"alternative": int(m[3])} if m[3] else {})}
                )
                continue
        if m := re.fullmatch(
            r"(ランダムで?)?[『「](愛嬌○|練習上手○|注目株|切れ者)[』」](?:になる|取得|を獲得)", line
        ):
            if m[1]:
                effect.setdefault("chance_conditions", []).append(m[2])
                continue
            if m[2] in ("愛嬌○", "練習上手○"):
                effect.setdefault("conditions", []).append(m[2])
                continue
        if chara and line.startswith(chara + "の絆ゲージ"):
            line = line[len(chara + "の") :]
        if m := re.fullmatch(r"(.+?)([+-]\d+)(?:~([+-]?\d+))?", line):
            stat, value, high = m.groups()
            keys = []
            if stat in STATS:
                keys = [STATS[stat]]
            elif stat == "絆ゲージ" and chara:
                keys = ["bond"]
            elif stat in ("5種ステータス", "5種ステータスを"):
                keys = list(STATS.values())[:5]
            if keys and not any(k in effect for k in keys):
                for key in keys:
                    if high:
                        other = int(high) * (-1 if value.startswith("-") and high.isdigit() else 1)
                        effect[key] = sorted([int(value), other])
                    else:
                        effect[key] = int(value)
                continue
        # Unparsed lines can change eligibility or polarity. Do not execute this option.
        effect["partial"] = True
    branches.append(effect or {"partial": True})
    if len(branches) > 1 and not all("branch" in b for b in branches):
        for b in branches:
            b["partial"] = True
    return branches


META = {
    "branch",
    "end_chain",
    "chance_conditions",
    "when",
    "requires",
    "requires_story",
    "requires_option",
    "affects_step",
    "moods",
    "energy_min",
    "energy_max",
}
UNMODELED = {
    "chance_conditions",
    "when",
    "random_stats",
    "last_training",
    "additional_effects",
    "cure",
    "condition_ids",
    "chance_rewards",
    "acquired",
    "other_bonds",
    "highest_stat",
    "lowest_stat",
}


def usable(branches):
    return bool(branches) and all(not b.get("partial") and (b.keys() - META) for b in branches)


def build(records, folder, gametora=None):
    ev = records["events"]
    skills = defaultdict(list)
    for s in records["skills"].values():
        skills[norm(s["name_text"]["ja"])].append(s["id"])
    found = defaultdict(dict)
    decks = {}
    trainees = {}
    for support in (True, False):
        source = read_source("Events" if support else "Chara", folder)
        group = "support-cards" if support else "trainees"
        keys = [title_key(o["name_text"]["ja"]) for o in records[group].values()]
        if len(set(keys)) != len(keys):
            raise ValueError(f"Ambiguous {group} owner names")
        for oid, owner in sorted(records[group].items()):
            assert owner["server"] == "ja"
            key = title_key(owner["name_text"]["ja"])
            if not support and oid == 111701 and not source.get(key):
                key = title_key("[ドラマチック・チュチュ]ウインバリアシオン")
            entries = source.get(key, [])
            chara = norm(owner["character_name_text"]["ja"]) if support else ""
            chain = defaultdict(list)
            common, outfit, regular, fixed = {}, {}, {}, {}
            for i in sorted(set(owner["training_event_ids"] + owner["character_event_ids"])):
                e = ev[i]
                assert e["server"] == "ja"
                story = e["story_id"]
                suffix = story % 1000
                title = title_key(e["title_text"]["ja"])
                if support:
                    if e["support_card_id"] == oid:
                        step = e["chain"]["progress_1_raw"]
                        if step:
                            chain[step].append(i)
                    elif e["support_chara_id"] == owner["character_id"] and not e["support_card_id"]:
                        if title and story // 1000000 == 801 and suffix in (1, 2):
                            common.setdefault(story, i)
                    else:
                        continue
                else:
                    if e["trainee_outfit_id"] and e["trainee_outfit_id"] != oid:
                        continue
                    if e["trainee_chara_id"] != owner["chara_id"] and e["trainee_outfit_id"] != oid:
                        continue
                    if story // 1000 == 500000 + owner["chara_id"] and e["gallery_flag"] == 1:
                        if suffix in (101, 102, 104) and e["event_category_raw"] == 2:
                            fixed[{101: 25, 102: 49, 104: 40}[suffix]] = i
                        if e["event_category_raw"] == 3:
                            if e["trainee_outfit_id"] and (suffix in (513, 514, 515) or 800 <= suffix < 900):
                                outfit.setdefault(story, i)
                            elif suffix in (506, 510, 511, 520, 524) and not e["trainee_outfit_id"]:
                                regular.setdefault(story, i)
                if len(entries) != 1 or not title or len(entries[0][title]) != 1:
                    continue
                choices = entries[0][title][0]
                parsed = [parse_effect(c["Effect"], chara, skills) for c in choices]
                if parsed and any(any(b.keys() - {"partial", "branch"} for b in opt) for opt in parsed):
                    found[i][json.dumps(parsed, sort_keys=True)] = parsed
            if support and owner["support_type"] not in ("Pal", "Group"):
                ordered = []
                for step, ids in sorted(chain.items()):
                    if step != len(ordered) + 1 or any(
                        ev[i]["chain"]["progress_2_raw"] != len(chain) for i in ids
                    ):
                        raise ValueError(f"Check irregular support chain {oid}")
                    # Distinct finale stories at the same step require branch evidence.
                    if len(ids) > 1 and ids not in ([5426, 5427], [7776, 7777]):
                        raise ValueError(f"Review multiple finale stories for {oid}")
                    ordered.append(ids[0])
                decks[oid] = dict(chain=ordered, common=list(common.values()))
            if not support:
                trainees[oid] = dict(
                    fixed=fixed, outfit=list(outfit.values()), regular=list(regular.values())
                )

    rows = {}
    for i, variants in sorted(found.items()):
        if len(variants) != 1:
            continue
        choices = next(iter(variants.values()))
        rows[i] = dict(story=ev[i]["story_id"], choices=choices)
    sources = gt.import_rows(records, rows, decks, trainees, gametora)
    rows = dict(sorted(rows.items()))
    playable = {i for i, r in rows.items() if any(map(usable, r["choices"]))}
    hints = {
        h["id"]
        for r in rows.values()
        for opts in r["choices"]
        for b in opts
        for effect in [b, *b.get("chance_rewards", [])]
        for h in effect.get("hints", [])
    }
    chain_ids = [i for d in decks.values() for i in d["chain"]]
    common = {i for d in decks.values() for i in d["common"]}
    trainee_ids = {
        i for d in trainees.values() for i in d["outfit"] + d["regular"] + list(d["fixed"].values())
    }
    scheduled = set(chain_ids) | common | trainee_ids
    complete = {i for i, row in rows.items() if row["choices"] and all(map(usable, row["choices"]))}
    if not scheduled or scheduled - complete:
        raise ValueError(f"Check incomplete JP event schedule: {sorted(scheduled - complete)}")
    for i, row in rows.items():
        for option in row["choices"]:
            for branch in option:
                if (
                    i in scheduled
                    and ("requires_option" in branch or "requires_story" in branch)
                    and not branch.get("requires")
                ):
                    raise ValueError(f"Unresolved gate for {i}")
                for effect in [branch, *branch.get("chance_rewards", [])]:
                    for hint in effect.get("hints", []):
                        if hint["id"] not in records["skills"] or not all(
                            1 <= n <= 5 for n in (hint["level"], hint.get("alternative", 1))
                        ):
                            raise ValueError(f"Review hint for {i}: {hint}")
    counts = dict(
        catalog_events=len(ev),
        matched=len(rows),
        executable=len(playable),
        all_options_parsed=len(complete),
        gametora_rows=sum("feed" in row for row in rows.values()),
        gametora_chain_steps=sum("feed" in rows[i] for i in chain_ids),
        gametora_scheduled=sum("feed" in rows[i] for i in scheduled),
        common_events=len(common),
        trainee_events=len(trainee_ids),
        scheduled_events=len(scheduled),
        complete_scheduled_events=len(complete & scheduled),
        scheduled_with_unmodeled_effects=sum(
            any(b.keys() & UNMODELED for opt in rows[i]["choices"] for b in opt) for i in scheduled
        ),
        chain_steps=len(chain_ids),
        executable_steps=sum(i in playable for i in chain_ids),
        full_chains=sum(bool(d["chain"]) and set(d["chain"]) <= playable for d in decks.values()),
        supports_with_chains=sum(bool(d["chain"]) for d in decks.values()),
        outfits_with_three_fixed=sum(
            len(d["fixed"]) == 3 and set(d["fixed"].values()) <= playable for d in trainees.values()
        ),
        outfits=len(trainees),
    )
    return dict(
        server="ja",
        source=URL,
        feeds=sources,
        hashes={**SHA, **gt.PINS},
        coverage=counts,
        supports=decks,
        trainees=trainees,
        skills={i: records["skills"][i]["name_text"]["ja"] for i in sorted(hints)},
        events=rows,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source-dir", type=Path, help="Local copies of the pinned Events.json and Chara.json"
    )
    parser.add_argument(
        "--gametora-dir",
        type=Path,
        help="Offline snapshot directory containing dict/evrew.json and training_events/*.json",
    )
    parser.add_argument("--output", type=Path, default=Path("data/supplements/ja/events.json"))
    args = parser.parse_args()
    base = Path("data/ja")
    groups = {}
    for group in ("events", "skills", "support-cards", "trainees"):
        groups[group] = {int(p.stem): json.loads(p.read_bytes()) for p in (base / group).glob("*.json")}
    output = build(groups, args.source_dir, args.gametora_dir)
    output["master"] = json.loads((base / "manifest.json").read_bytes())["source"]["master_sha256"]
    args.output.parent.mkdir(exist_ok=True, parents=True)
    with args.output.open("w", encoding="utf-8", newline="\n") as f:
        f.write("{\n")
        for index, (key, values) in enumerate(output.items()):
            if index:
                f.write(",\n")
            f.write(json.dumps(key) + ":")
            if isinstance(values, dict):
                f.write(
                    "{\n"
                    + ",\n".join(
                        json.dumps(str(k)) + ":" + json.dumps(v, ensure_ascii=False, separators=(",", ":"))
                        for k, v in values.items()
                    )
                    + "\n}"
                )
            else:
                f.write(json.dumps(values))
        f.write("\n}\n")
    print(output["coverage"])


if __name__ == "__main__":
    main()
