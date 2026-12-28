// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
use super::*;
pub struct Plan<'a> {
    pub db: &'a Db,
    pub ch: &'a Outfit,
    pub goals: &'a Schedule,
    pub cards: Vec<&'a Card>,
    pub camp: [bool; 80],
    pub count: [i32; 7],
    pub kinds: i32,
    pub race: i32,
    pub fan: i32,
    pub weights: [f64; 7],
    pub factors: Stats,
    pub trace: bool,
    pub events: Option<&'a EventPlan>,
}
impl<'a> Plan<'a> {
    pub fn new(
        db: &'a Db,
        ch: &'a Outfit,
        goals: &'a Schedule,
        cards: Vec<&'a Card>,
        factors: Stats,
        weights: [f64; 7],
        request: &'a Request,
    ) -> Self {
        let mut camp = [false; 80];
        for mut start in [13, 37, 61] {
            let mut left = 4;
            while left > 0 && start <= 78 {
                camp[start] = true;
                if goals[start].is_none() {
                    left -= 1;
                }
                start += 1;
            }
        }
        let mut count = [0; 7];
        let mut race = 0;
        let mut fan = 0;
        for c in &cards {
            count[c.kind] += 1;
            race += c.base[14];
            fan += c.base[15];
        }
        let kinds = count.iter().filter(|x| **x > 0).count() as i32;
        Self {
            db,
            ch,
            goals,
            cards,
            camp,
            count,
            kinds,
            race,
            fan,
            weights,
            factors,
            trace: request.trace,
            events: request.event_plan.as_ref(),
        }
    }
}
pub struct Member<'a> {
    pub card: &'a Card,
    pub bond: i32,
    pub friends: i32,
    pub hint: bool,
    pub pos: usize,
    pub extra: u8,
    pub perf: usize,
    pub step: usize,
    pub passion: i32,
    pub next: i32,
    pub current: i32,
}
impl<'a> Member<'a> {
    pub fn new(card: &'a Card, bond: i32, perf: usize) -> Self {
        Self {
            card,
            bond,
            perf,
            pos: NONE,
            extra: 0,
            friends: 0,
            hint: false,
            step: 0,
            passion: 0,
            next: 0,
            current: 0,
        }
    }
    pub fn at(&self, t: usize) -> bool {
        self.pos == t || self.extra & (1 << t) != 0
    }
    pub fn friend(&self, t: usize) -> bool {
        if self.card.kind == 6 {
            self.passion > 0
        } else {
            self.bond >= 80 && self.card.kind == t
        }
    }
    pub fn add_bond(&mut self, v: i32) {
        self.bond = (self.bond + v).min(100);
    }
    pub fn hint_up(&self) -> i32 {
        self.card
            .special
            .iter()
            .map(|&[k, a, b, c, d, e]| {
                if k == 101 && self.bond >= a {
                    c * i32::from(b == 33) + e * i32::from(d == 33)
                } else {
                    0
                }
            })
            .sum()
    }
}
#[derive(Clone, Copy, Default, Debug)]
pub struct Gain {
    pub stats: Stats,
    pub hp: i32,
    pub mood: i32,
    pub fans: i32,
    pub max: i32,
}
impl Gain {
    pub fn new(stats: Stats, hp: i32, mood: i32) -> Self {
        Self {
            stats,
            hp,
            mood,
            ..Self::default()
        }
    }
    pub fn energy(hp: i32, mood: i32) -> Self {
        Self::new([0; 6], hp, mood)
    }
}
pub struct Career<'a> {
    pub p: &'a Plan<'a>,
    pub rng: Rng,
    pub m: Vec<Member<'a>>,
    pub turn: usize,
    pub stats: Stats,
    pub hp: i32,
    pub max: i32,
    pub mood: i32,
    pub fans: i32,
    pub hints: HashMap<String, i32>,
    pub facilities: [usize; 5],
    pub uses: [usize; 5],
    pub scenario: Scenario,
    pub sample: Sample,
    pub raced: [bool; 79],
    pub active: std::collections::HashSet<String>,
    pub conditions: i32,
    pub charm: i32,
    pub refresh: i32,
}
impl<'a> Career<'a> {
    pub fn new(p: &'a Plan<'a>, seed: u32) -> Self {
        let mut stats = [0; 6];
        stats[..5].copy_from_slice(&p.ch.initial);
        stats[5] = 120;
        let mut bonds = 0;
        for c in &p.cards {
            for i in TYPES {
                stats[i] += c.base[8 + i];
            }
            stats[5] += c.base[25];
            for x in &c.special {
                match x[0] {
                    115 if x[1] == 14 => bonds += x[2],
                    105 => {
                        for i in TYPES {
                            stats[i] += 10 * p.count[i] + 2 * (p.count[5] + p.count[6]);
                        }
                    }
                    _ => {}
                }
            }
        }
        let m = p
            .cards
            .iter()
            .map(|c| Member::new(c, (c.base[13] + bonds).min(100), NONE))
            .collect();
        let hints = p.ch.skills.iter().map(|s| (s.clone(), 0)).collect();
        Self {
            p,
            m,
            stats,
            hints,
            rng: Rng::new(seed),
            turn: 0,
            hp: 100,
            max: 100,
            mood: 0,
            fans: 1,
            facilities: [1; 5],
            uses: [0; 5],
            scenario: Scenario::default(),
            sample: Sample::default(),
            raced: [false; 79],
            active: Default::default(),
            conditions: 0,
            charm: 0,
            refresh: 0,
        }
    }
    pub fn gain(&mut self, g: Gain) {
        for (a, b) in self.stats.iter_mut().zip(g.stats) {
            *a += b;
        }
        self.max += g.max;
        self.hp = (self.hp + g.hp).clamp(0, self.hp.max(self.max));
        self.mood = (self.mood + g.mood).clamp(-2, 2);
        self.fans += g.fans;
    }
    pub fn hint(&mut self, s: &str, n: i32) {
        let x = self.hints.entry(s.into()).or_default();
        *x = (*x + n).min(5);
    }
    pub fn camp(&self) -> bool {
        self.p.camp[self.turn]
    }
    pub fn practice(&self, t: usize) -> bool {
        self.turn >= 3 && (self.camp() || self.turn >= 73 || self.scenario.gauge[t] >= 5)
    }
    pub fn choose(&mut self, scores: &[f64], swap: Option<(usize, usize)>) -> usize {
        let mut choice = 0;
        for i in 1..scores.len() {
            if scores[i] > scores[choice] {
                choice = i;
            }
        }
        if let Some((from, to)) = swap {
            if choice == from {
                choice = to;
            }
        }
        if self.p.trace {
            self.sample
                .choices
                .push((self.turn, scores.to_vec(), choice));
        }
        choice
    }
    pub fn play(mut self) -> Sample {
        let mut queue = self.queue();
        let mut chain = [0; 6];
        let mut ended = [false; 6];
        self.gain(Gain::new(self.p.factors, 0, 0));
        for turn in 1..=78 {
            self.turn = turn;
            self.start_turn();
            self.before_action();
            if let Some(plan) = self.p.events {
                self.jp_event(plan, &mut queue, &mut chain, &mut ended);
            } else if turn % 2 == 0
                && !(37..=40).contains(&turn)
                && !(60..=63).contains(&turn)
                && turn < 72
            {
                if let Some(event) = queue.pop() {
                    self.event(event, &mut chain);
                }
            }
            self.place();
            let actions = self.predict();
            let scores: Vec<_> = actions.iter().map(|a| self.score(a)).collect();
            let swap = actions.iter().position(|a| a.kind == Kind::Rest).zip(
                actions
                    .iter()
                    .position(|a| matches!(a.kind, Kind::Visit(_))),
            );
            let selected = self.choose(&scores, swap);
            self.apply(&actions[selected]);
            self.after_action();

            if self.p.trace {
                self.sample.turns.push(serde_json::json!([
                    self.stats,
                    self.hp,
                    self.max,
                    self.mood,
                    self.fans,
                    self.scenario.level,
                    self.scenario.gauge,
                    self.m[..6].iter().map(|m| m.bond).collect::<Vec<_>>(),
                    self.rng.draws
                ]));
            }
        }
        self.finish_visits();
        let (stat, pt) = if self.scenario.great == 3 {
            (30, 350)
        } else {
            (15, 150)
        };
        for i in TYPES {
            self.stats[i] += stat + 3;
        }
        self.stats[5] += pt + 10;
        self.finish_hints();
        self.sample.finish = self.stats;
        self.sample
    }
}
