// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
use super::*;
const LINK: [&str; 5] = [
    "ダイワスカーレット",
    "ノーリーズン",
    "マヤノトップガン",
    "ユキノビジン",
    "ブラストワンピース",
];
const OVERFLOW: [[usize; 2]; 5] = [[3, 1], [0, 3], [4, 0], [2, 4], [1, 2]];
#[derive(Default, Copy, Clone)]
pub struct Effect {
    pub bond: i32,
    pub practice_main: i32,
    pub specialty: i32,
    pub hint: i32,
    pub more: i32,
    pub solo: i32,
    pub aid: bool,
    pub cost: i32,
    pub main: i32,
    pub limit: i32,
    pub additional: i32,
    pub friend: i32,
    pub practice_friend: i32,
    pub extra: i32,
    pub safe: bool,
    pub practice_bonus: i32,
    pub sub: i32,
}
pub struct Scenario {
    pub level: [usize; 5],
    pub gauge: [i32; 5],
    pub max: usize,
    pub great: usize,
    pub presentations: usize,
    pub bonus: [i32; 4],
    pub aid: i32,
    slots: [(usize, usize); 5],
}
impl Default for Scenario {
    fn default() -> Self {
        Self {
            level: [1; 5],
            gauge: [0; 5],
            max: 6,
            great: 0,
            presentations: 0,
            bonus: [0, 20, 0, 0],
            aid: 0,
            slots: [(10, 10); 5],
        }
    }
}
impl Scenario {
    pub fn lowest(&self) -> usize {
        TYPES
            .into_iter()
            .min_by_key(|&i| (self.level[i], self.gauge[i]))
            .unwrap()
    }
    pub fn level_up(&mut self, t: usize) {
        self.level[t] = (self.level[t] + 1).min(self.max);
    }
    pub fn lowest_gains(&self, n: usize) -> [i32; 5] {
        let mut g = self.gauge;
        for _ in 0..n {
            if let Some(i) = TYPES
                .into_iter()
                .filter(|&i| g[i] < 5)
                .min_by_key(|&i| (self.level[i], g[i]))
            {
                g[i] += 1;
            }
        }
        std::array::from_fn(|i| g[i] - self.gauge[i])
    }
}
impl<'a> Career<'a> {
    pub fn effect(&self, types: impl IntoIterator<Item = usize>, practice: bool) -> Effect {
        let mut e = Effect::default();
        for t in types {
            if t >= 5 {
                continue;
            }
            let l = self.scenario.level[t] - 1;
            let (cur, old) = self.scenario.slots[t];
            match cur {
                0 => {
                    e.bond = 3;
                    e.practice_main += [3, 5, 7, 9, 10, 11, 12, 13, 14, 15][l];
                }
                1 => e.specialty += [10, 13, 16, 20, 25, 30, 35, 40, 45, 50][l],
                2 => e.hint += [30, 33, 36, 40, 45, 50, 55, 60, 70, 80][l],
                3 => {
                    e.solo += [20, 22, 24, 26, 28, 30, 32, 34, 37, 40][l];
                    e.aid = true;
                }
                4 => e.cost += [1, 2, 3, 4, 5, 6, 8, 10, 12, 15][l],
                5 => {
                    let v = [5, 6, 7, 8, 9, 10, 13, 16, 20, 25][l];
                    e.main += v;
                    e.limit += v;
                }
                6 => {
                    e.additional = e
                        .additional
                        .max([20, 22, 24, 27, 30, 35, 40, 50, 65, 80][l])
                }
                7 => {
                    e.friend += l as i32 + 1;
                    e.extra += 1;
                }
                8 => {
                    e.safe |= self.hp >= [45, 40, 35, 30, 25, 20, 15, 10, 5, 0][l];
                    e.practice_bonus += [0, 0, 0, 0, 0, 0, 0, 1, 3, 5][l];
                }
                9 => {
                    e.sub += [1, 2, 3, 4, 5, 8, 11, 15, 20, 25][l];
                    e.practice_bonus += [1, 2, 3, 4, 5, 7, 9, 11, 13, 15][l];
                }
                _ => {}
            }
            match old {
                0 => {
                    e.practice_main += 15;
                    e.extra += self.camp() as i32
                }
                1 => {
                    e.specialty += 50;
                    e.practice_friend += 10
                }
                2 => {
                    e.hint += 80;
                    e.more += 1
                }
                3 => {
                    e.solo += 20;
                    e.aid = true
                }
                4 if practice => e.cost += 15,
                _ => {}
            }
        }
        e
    }
    fn guest(&mut self, t: usize) {
        let db = self.p.db;
        let free = |i: usize| !self.m.iter().any(|m| m.card.name == db.cards[i].name);
        let idx = db
            .guests
            .iter()
            .rev()
            .copied()
            .find(|&i| db.cards[i].name == LINK[t] && free(i))
            .unwrap_or_else(|| {
                let pool: Vec<_> = db
                    .guests
                    .iter()
                    .copied()
                    .filter(|&i| {
                        db.cards[i].kind == t
                            && !LINK.contains(&db.cards[i].name.as_str())
                            && free(i)
                    })
                    .collect();
                pool[self.rng.idx(pool.len())]
            });
        self.m.push(Member::new(&db.cards[idx], 0, t));
    }
    fn setup(&mut self) {
        let mut counts = [0; 5];
        let mut candidates = vec![];
        for (i, m) in self.m.iter_mut().enumerate() {
            if m.card.azuma() && m.card.rarity == 3 {
                self.scenario.max = 10;
            }
            if let Some(t) = LINK.iter().position(|&n| n == m.card.name) {
                m.perf = t;
                counts[t] += 1;
            } else if !m.card.outing() {
                candidates.push(i);
            }
        }
        self.rng.shuffle(&mut candidates);
        for i in candidates {
            let t = self.m[i].card.kind;
            let picked = [t, OVERFLOW[t][0], OVERFLOW[t][1], 0, 1, 2, 3, 4]
                .into_iter()
                .find(|&d| counts[d] < 2)
                .unwrap_or(t);
            self.m[i].perf = picked;
            counts[picked] += 1;
        }
        for t in TYPES {
            self.guest(t);
            counts[t] += 1;
        }
        if self.p.count[5] > 0 {
            self.guest(TYPES.into_iter().min_by_key(|&i| counts[i]).unwrap());
        }
        self.assign(true);
    }
    fn transform(&mut self, options: &[(usize, usize)]) {
        for &(new, old) in options {
            let targets: Vec<_> = TYPES
                .into_iter()
                .filter(|&i| self.scenario.slots[i].1 == 10)
                .collect();
            let scores: Vec<_> = targets
                .iter()
                .map(|&i| {
                    if self.scenario.slots[i].0 == old {
                        1.
                    } else {
                        0.
                    }
                })
                .collect();
            let t = targets[self.choose(&scores, None)];
            self.scenario.slots[t] = (new, self.scenario.slots[t].0);
        }
        self.assign(false);
    }
    fn assign(&mut self, first: bool) {
        let wanted = match self.turn {
            3 | 13 => [3, 4, 2, 1, 0],
            24 => [5, 2, 4, 3, 6],
            37 => [5, 4, 6, 2, 3],
            48 => [7, 5, 9, 8, 6],
            _ => [7, 5, 6, 8, 9],
        };
        let prior = self.scenario.slots;
        let mut available = TYPES.to_vec();
        for i in TYPES {
            if !first {
                available.sort_by_key(|&t| (t != i, t));
            }
            let slot = if first { (i, 10) } else { prior[i] };
            let scores: Vec<_> = available
                .iter()
                .map(|&t| if wanted[t] == slot.0 { 1. } else { 0. })
                .collect();
            let t = available.remove(self.choose(&scores, None));
            self.scenario.slots[t] = slot;
        }
    }
    pub fn before_action(&mut self) {
        match self.turn {
            3 => self.setup(),
            13 | 37 | 61 => {
                self.gain(Gain::energy(15, 1));
                self.assign(false);
            }
            31 | 55 => self.gain(Gain::new(self.p.factors, 0, 0)),
            _ => {}
        }
    }
    pub fn after_action(&mut self) {
        if self.camp() && !self.p.camp[self.turn + 1] {
            for t in TYPES {
                self.scenario.level_up(t);
            }
            return;
        }
        if self.turn == 67 && self.m[..6].iter().any(|m| m.card.azuma()) {
            self.hint("螺旋のエキスパート", 1);
        }
        let idx = match self.turn {
            24 => 0,
            48 => 1,
            68 => 2,
            _ => return,
        };
        let great = *self.scenario.level.iter().min().unwrap() >= [3, 5, 6][idx];
        let (stat, pt, fans, bonus) = match (idx, great) {
            (0, true) => (5, 200, 1000, [5, 40, 50, 0]),
            (0, false) => (3, 100, 500, [0, 20, 20, 0]),
            (1, true) => {
                self.hint("全身全霊", 1);
                (10, 300, 20000, [10, 60, 100, 0])
            }
            (1, false) => (5, 150, 2000, [5, 40, 50, 0]),
            (_, true) => {
                if self.scenario.great == 2 {
                    self.hint("ハヤテ一文字", 2);
                }
                self.hint("機先の勝負", 2);
                self.hint("彼方の呼び声", 3);
                (15, 400, 45000, [20, 80, 150, 100])
            }
            (_, false) => {
                self.hint("序盤巧者", 1);
                self.hint("彼方の呼び声", 1);
                (10, 200, 5000, [10, 60, 100, 30])
            }
        };
        let mut g = Gain::new([stat, stat, stat, stat, stat, pt], 0, 0);
        g.fans = fans;
        if idx == 2 && great {
            g.hp = 30;
            g.mood = 1;
        }
        self.gain(g);
        if great && idx < 2 {
            for t in TYPES {
                self.facilities[t] = (self.facilities[t] + 1).min(5);
                if idx == 1 {
                    self.guest(t);
                }
            }
        }
        self.scenario.bonus = bonus;
        self.scenario.great += great as usize;
        self.scenario.presentations += 1;
        if idx == 0 {
            self.transform(&[(5, 1), (6, 0)]);
        } else if idx == 1 {
            self.transform(&[(7, 4), (8, 2), (9, 3)]);
        }
    }
    pub fn adjust_positions(&mut self) {
        let practices: Vec<_> = TYPES.into_iter().filter(|&t| self.practice(t)).collect();
        for &t in &practices {
            for m in &mut self.m {
                if m.perf == t {
                    m.pos = t;
                    m.extra &= !(1 << t);
                }
            }
        }
        for &t in &practices {
            while self.occupancy(t) > 5 {
                let idx = self
                    .m
                    .iter()
                    .position(|m| m.at(t) && m.perf != t)
                    .unwrap_or_else(|| self.m.iter().rposition(|m| m.at(t)).unwrap());
                let m = &mut self.m[idx];
                if m.pos == t {
                    m.pos = NONE;
                } else {
                    m.extra &= !(1 << t);
                }
            }
        }
        if let Some(i) = self.m[..6].iter().position(|m| m.card.azuma()) {
            let opts: Vec<_> = practices
                .iter()
                .copied()
                .filter(|&t| self.m[i].at(t) || self.occupancy(t) < 5)
                .collect();
            if !opts.is_empty() {
                self.m[i].pos = opts[self.rng.idx(opts.len())];
                self.m[i].extra = 0;
            }
        }
        for t in TYPES {
            for _ in 0..self.effect([t], false).extra {
                let pool: Vec<_> = (0..6)
                    .filter(|&i| {
                        let m = &self.m[i];
                        m.perf == t && m.pos != NONE && m.extra == 0
                    })
                    .collect();
                if pool.is_empty() {
                    continue;
                }
                let i = pool[self.rng.idx(pool.len())];
                let opts: Vec<_> = TYPES
                    .into_iter()
                    .filter(|&u| !self.m[i].at(u) && self.occupancy(u) < 5)
                    .collect();
                if !opts.is_empty() {
                    self.m[i].extra |= 1 << opts[self.rng.idx(opts.len())];
                }
            }
        }
        if self.turn >= 73 {
            let mut all: Vec<_> = (0..6).filter(|&i| !self.m[i].card.outing()).collect();
            let mut pool: Vec<_> = all
                .iter()
                .copied()
                .filter(|&i| self.m[i].pos == NONE && self.m[i].extra == 0)
                .collect();
            self.rng.shuffle(&mut pool);
            for &t in &practices {
                if self.m[..6].iter().filter(|m| m.at(t)).count() >= 5 {
                    continue;
                }
                if pool.len() < 6 && pool.iter().all(|&i| self.m[i].at(t)) {
                    all.sort_unstable();
                    self.rng.shuffle(&mut all);
                    pool.extend_from_slice(&all);
                }
                if let Some(k) = pool.iter().position(|&i| !self.m[i].at(t)) {
                    let i = pool.remove(k);
                    if self.occupancy(t) >= 5 {
                        if let Some(m) = self.m[6..].iter_mut().rev().find(|m| m.at(t)) {
                            m.pos = NONE;
                        }
                    }
                    self.m[i].extra |= 1 << t;
                }
            }
        }
        if self.p.kinds >= 5 {
            for m in &mut self.m[..6] {
                if !m.card.outing() && practices.iter().any(|&t| m.at(t)) {
                    m.hint = true;
                }
            }
        }
    }
    pub fn occupancy(&self, t: usize) -> usize {
        self.m.iter().filter(|m| m.at(t)).count()
    }
}
