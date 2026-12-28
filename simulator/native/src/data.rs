// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
use super::*;
pub struct Card {
    pub id: i32,
    pub name: String,
    pub kind: usize,
    pub rarity: i32,
    pub regular: [i32; 26],
    pub unique: [i32; 26],
    pub base: [i32; 26],
    pub skills: Vec<String>,
    pub hint: Stats,
    pub special: Vec<[i32; 6]>,
    pub required: i32,
}
impl Card {
    pub fn special(&self, key: i32) -> i32 {
        self.special
            .iter()
            .filter(|x| x[0] == key)
            .map(|x| x[1])
            .sum()
    }
    pub fn scale(&self, i: usize) -> f64 {
        ((100 + self.regular[i]) * (100 + self.unique[i])) as f64 / 10000.
    }
    pub fn outing(&self) -> bool {
        self.kind >= 5
    }
    pub fn azuma(&self) -> bool {
        self.name == "吾妻"
    }
}
pub struct Outfit {
    pub id: i32,
    pub growth: [i32; 5],
    pub initial: [i32; 5],
    pub skills: Vec<String>,
}
#[derive(Clone, Copy, Default)]
pub struct Race {
    pub fans: i32,
    pub grade: i32,
}
pub type Schedule = [Option<Race>; 79];
pub struct Db {
    pub cards: Vec<Card>,
    pub index: HashMap<(i32, i32), usize>,
    pub guests: Vec<usize>,
    pub outfits: HashMap<(i32, i32, i32), Outfit>,
    pub goals: HashMap<i32, Schedule>,
    pub optional: Schedule,
}
fn kind(s: &str) -> usize {
    match s {
        "スピード" | "S" => 0,
        "スタミナ" | "H" => 1,
        "パワー" | "P" => 2,
        "根性" | "G" => 3,
        "賢さ" | "W" => 4,
        "友人" => 5,
        "グループ" => 6,
        _ => 7,
    }
}
fn num(s: &str) -> i32 {
    s.parse().expect("bad pinned data")
}
fn fields<const N: usize>(t: &[&str], start: usize) -> [i32; N] {
    std::array::from_fn(|i| num(t[start + i]))
}
impl Db {
    pub fn load(root: String) -> std::io::Result<Self> {
        let read =
            |s: &str| std::fs::read_to_string(std::path::Path::new(&root).join(format!("{s}.txt")));
        let mut db = Self {
            cards: vec![],
            index: HashMap::new(),
            guests: vec![],
            outfits: HashMap::new(),
            goals: HashMap::new(),
            optional: [None; 79],
        };
        for l in read("chara")?.lines().filter(|l| !l.trim().is_empty()) {
            let a: Vec<_> = l.trim().split('\t').collect();
            db.outfits
                .entry((num(a[0]), num(a[4]), num(a[5])))
                .or_insert_with(|| Outfit {
                    id: num(a[2]),
                    growth: fields(&a, 6),
                    initial: fields(&a, 11),
                    skills: a[16].split(", ").map(String::from).collect(),
                });
        }
        for l in read("support_card")?
            .lines()
            .filter(|l| !l.trim().is_empty())
        {
            let a: Vec<_> = l.trim().split('\t').collect();
            let k = kind(a[6]);
            if k > 6 {
                continue;
            }
            let id = num(a[0]);
            let lb = num(a[4]);
            let regular: [i32; 26] = fields(&a, 7);
            let unique: [i32; 26] = fields(&a, 33);
            let base = std::array::from_fn(|i| regular[i] + unique[i]);
            let skills = a
                .get(59)
                .unwrap_or(&"")
                .split(", ")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect();
            let mut hint = [0; 6];
            for s in a.get(60).unwrap_or(&"").split(", ") {
                if let Some((ty, v)) = s.split_once(':') {
                    let t = kind(ty);
                    if t < 5 {
                        hint[t] += num(v);
                    }
                }
            }
            if id == 30098 {
                hint = [0, 4, 12, 0, 0, 2];
            }
            let mut special = vec![];
            let mut required = if k == 5 { 60 } else { 80 };
            if let Some(raw) = a.get(61) {
                for x in raw
                    .split(',')
                    .collect::<Vec<_>>()
                    .as_chunks::<6>()
                    .0
                    .iter()
                    .take(2)
                {
                    let f: [i32; 6] = fields(x, 0);
                    if f[0] > 0 {
                        required = required.max(match f[0] {
                            101 | 102 => f[1],
                            118 | 120 => f[2],
                            119 => f[3],
                            _ => 0,
                        });
                        special.push(f);
                    }
                }
            }
            let rarity = num(a[3]);
            if rarity == 1 && lb == 0 && k < 5 {
                db.guests.push(db.cards.len())
            }
            db.index.entry((id, lb)).or_insert(db.cards.len());
            db.cards.push(Card {
                id,
                name: a[2].into(),
                kind: k,
                rarity,
                regular,
                unique,
                base,
                skills,
                hint,
                special,
                required,
            });
        }
        for l in read("goal_race")?.lines().filter(|l| !l.trim().is_empty()) {
            let (c, rows) = l.trim().split_once('\t').expect("goal race");
            let mut races = [None; 79];
            for row in rows.split(',') {
                let a: Vec<_> = row.split(':').collect();
                let turn = num(a[0]) as usize;
                if turn <= 78 && races[turn].is_none() {
                    races[turn] = Some(if a.len() == 1 {
                        Race {
                            fans: match turn {
                                74 => 7000,
                                76 => 10000,
                                78 => 30000,
                                _ => 0,
                            },
                            grade: -1,
                        }
                    } else {
                        Race {
                            fans: num(a[3]),
                            grade: num(a[4]),
                        }
                    })
                }
            }
            db.goals.insert(num(c), races);
        }
        for l in read("race")?.lines() {
            let a: Vec<_> = l.trim().split('\t').collect();
            if a.len() < 11 {
                continue;
            }
            for year in 1..=3 {
                if a[year] == "1" {
                    let t = (year - 1) * 24 + (2 * num(a[4]) + num(a[5]) - 2) as usize;
                    let r = Race {
                        fans: num(a[7]),
                        grade: num(a[8]),
                    };
                    if t <= 72 && db.optional[t].is_none_or(|old| r.fans > old.fans) {
                        db.optional[t] = Some(r)
                    }
                }
            }
        }
        Ok(db)
    }
}
