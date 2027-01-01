// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
use super::*;
#[path = "tables.rs"]
mod tables;
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Train(usize),
    Rest,
    Outing,
    Visit(usize),
    Race,
}
#[derive(Default)]
pub struct Param {
    pub practice: Option<usize>,
    pub gauge: [i32; 5],
    pub order: Vec<usize>,
    pub effect: Effect,
    pub aid: bool,
}
pub struct Action {
    pub kind: Kind,
    pub members: Vec<usize>,
    pub results: Vec<(Gain, i32)>,
    pub param: Param,
    pub friends: bool,
}
impl Action {
    pub fn all_hint(&self, c: &Career) -> bool {
        self.param
            .practice
            .is_some_and(|t| c.p.kinds >= 5 && c.scenario.level[t] >= 4)
    }
    pub fn hint_up(&self) -> i32 {
        if self.param.practice.is_some() {
            self.param.effect.more
        } else {
            0
        }
    }
}
impl Career<'_> {
    fn special(&self, i: usize, key: i32, t: usize, level: usize, n: i32, friend: bool) -> i32 {
        let m = &self.m[i];
        m.card
            .special
            .iter()
            .map(|&[k, a, b, c, d, e]| match k {
                101 if m.bond >= a => {
                    let eligible = |p| p == key || (p == 41 && (3..=7).contains(&key));
                    c * i32::from(eligible(b)) + e * i32::from(eligible(d))
                }
                102 if key == 8 && m.bond >= a && t != m.card.kind => b,
                103 if key == 8 && self.p.kinds >= a => b,
                104 if key == 8 => b.min(self.fans / a),
                106 if b == key => m.friends.min(a) * c,
                107 if a == 1 && key == 1 => 15 - (self.hp.max(30) - 30) * 15 / 100,
                108 if a == key => {
                    e.min(((self.max - b) as f64 * c as f64 / 100. + d as f64) as i32)
                }
                109 if a == key => self.m[..6].iter().map(|m| m.bond).sum::<i32>() / b,
                110 if a == key => n * b,
                111 if a == key => level.min(5) as i32 * b,
                113 if a == key && friend => b,
                114 if a == key => c - ((100 - self.hp) / b).max(0),
                116 if b == key => {
                    c * d.min((self.stats[5] / 140).min(match a {
                        1 => 5,
                        2 | 3 => 3,
                        _ => 0,
                    }))
                }
                117 if key == 8 && a == 8 => c.min(if self.camp() {
                    25
                } else {
                    self.facilities.iter().sum::<usize>() as i32
                }),
                120 if m.bond >= b => match key {
                    30 => (self.p.count[5] + self.p.count[6]).min(2),
                    3..=7 => self.p.count[(key - 3) as usize].min(2),
                    _ => 0,
                },
                _ => 0,
            })
            .sum()
    }
    fn position(&mut self, i: usize, up: i32, bonus: i32) -> usize {
        let m = &self.m[i];
        let c = m.card;
        if c.kind == 5 {
            return self.rng.pick(&[100, 100, 100, 100, 100, (100 - up).max(0)]);
        }
        let mut rates = [10000; 6];
        rates[5] = 50 * (100 - up).max(0);
        if c.kind < 5 {
            let special = self.special(i, 19, 0, self.facilities[0], 0, false);
            rates[c.kind] = ((100 + c.regular[18]) as i64
                * (100 + c.unique[18]) as i64
                * (100 + special) as i64
                * (100 + bonus) as i64
                / 10000) as i32;
        }
        self.rng.pick(&rates)
    }
    pub fn place(&mut self) {
        let up: i32 = self.m[..6]
            .iter()
            .map(|m| {
                m.card
                    .special
                    .iter()
                    .filter(|x| x[0] == 119 && m.bond >= x[3])
                    .map(|x| x[1])
                    .sum::<i32>()
            })
            .sum();
        let hints: Vec<_> = self.m.iter().map(|m| m.hint).collect();
        loop {
            for (i, &hint) in hints.iter().enumerate() {
                self.m[i].hint = hint;
                let m = &self.m[i];
                if self.turn < 3 && m.card.azuma() {
                    continue;
                }
                let double = m.card.special.iter().any(|x| x[0] == 118 && m.bond >= x[2]);
                let extra = m.current;
                let bonus = if i < 6 && self.turn >= 3 {
                    self.effect([m.perf], false).specialty + self.scenario.bonus[1]
                } else {
                    0
                };
                loop {
                    let a = self.position(i, if i < 6 { up } else { 0 }, bonus + extra);
                    let b = if double {
                        self.position(i, if i < 6 { up } else { 0 }, bonus + extra)
                    } else {
                        NONE
                    };
                    if a != b || a == NONE {
                        self.m[i].pos = a;
                        self.m[i].extra = if b == NONE { 0 } else { 1 << b };
                        break;
                    }
                }
            }
            if self.turn >= 3 {
                self.adjust_positions();
            }
            if TYPES.iter().all(|&t| self.occupancy(t) <= 5) {
                break;
            }
        }
    }
    fn train(&mut self, t: usize) -> Action {
        let members: Vec<_> = (0..self.m.len()).filter(|&i| self.m[i].at(t)).collect();
        let support = members.iter().copied().filter(|i| *i < 6);
        let n = support.clone().count() as i32;
        let friends = support.clone().any(|i| self.m[i].friend(t));
        let practice = self.practice(t);
        let level = if practice {
            self.scenario.level[t]
        } else {
            self.facilities[t]
        };
        let mut base = tables::BASE[t * 5 + if practice { 4 } else { level - 1 }];
        if practice {
            base[..7].copy_from_slice(&tables::PRACTICE[t * 2 + usize::from(self.turn > 24)]);
        }
        let effect = self.effect(members.iter().map(|&i| self.m[i].perf), practice);
        let fail = if self.hp >= 100 {
            0
        } else {
            let mut scale = 1.;
            for &i in &members {
                let card = self.m[i].card;
                let mut v = (100 - card.regular[21]) * (100 - card.unique[21]);
                for x in &card.special {
                    if x[0] == 112 && self.rng.idx(100) < x[1] as usize {
                        v = 0;
                    }
                }
                scale *= v as f64 / 10000.;
            }
            if self.turn >= 73 || effect.safe {
                scale = 0.;
            }
            let raw = (self.hp - 100) * (self.hp * 10 - base[7]);
            (((raw as f64 / 400. * scale).ceil() as i32).clamp(0, 99) + self.conditions)
                .clamp(0, 100)
        };
        let mut friend = 1.;
        let mut mood = 0;
        let mut training = 0;
        let mut bonuses = [0; 6];
        let mut hp = base[6];
        let mut cost = effect.cost;
        for i in support {
            let m = &self.m[i];
            let c = m.card;
            let sp = |k| self.special(i, k, t, level, n, friends);
            if m.friend(t) {
                friend *= ((100 + c.regular[0]) * (100 + c.unique[0]) * (100 + sp(1))) as f64 / 1e6;
                if t == 4 {
                    hp += c.base[24] + sp(31);
                }
            }
            mood += c.base[1] + sp(2);
            training += c.base[7] + sp(8);
            cost += c.base[22] + sp(28);
            for j in TYPES {
                bonuses[j] += c.base[j + 2] + sp(j as i32 + 3);
            }
            bonuses[5] += c.base[23] + sp(30);
        }
        if t != 4 {
            hp -= hp * cost / 100;
        }
        let mood_factor = 1. + self.mood as f64 / 10. * (1. + mood as f64 / 100.);
        let train_factor = 1. + training as f64 / 100.;
        let count = 1. + members.len() as f64 * 0.05;
        let mut gain = Gain::energy(hp, 0);
        let l = level - 1;
        let all = practice && self.p.kinds >= 5;
        let mut fb = if friends {
            self.scenario.bonus[0] + effect.friend
        } else {
            0
        };
        let mut tr = if self.scenario.aid > 0 { 5 } else { 0 };
        if !friends {
            tr += effect.solo;
        }
        let mut main = effect.main;
        if practice {
            if friends {
                fb += [2, 3, 4, 5, 6, 7, 8, 10, 12, 15][l] + effect.practice_friend;
            }
            tr += effect.practice_bonus;
            main += effect.practice_main;
        }
        for j in 0..6 {
            let growth = (100 + self.p.ch.growth.get(j).copied().unwrap_or(0)) as f64 / 100.;
            let raw = (base[j] + bonuses[j]) as f64
                * growth
                * friend
                * mood_factor
                * train_factor
                * count;
            let v = if base[j] == 0 {
                0
            } else {
                (raw + 0.0002).min(100.) as i32
            };
            let mut rate = 100 + tr;
            let mut limit = 100 + effect.limit;
            if j == 5 {
                if all {
                    rate += [20, 25, 30, 40, 50, 60, 80, 100, 135, 170][l];
                    limit += [0, 0, 0, 10, 20, 30, 50, 100, 120, 120][l];
                }
            } else {
                if j != t {
                    rate += effect.sub;
                }
                if all {
                    limit += [0, 0, 0, 0, 0, 0, 0, 0, 20, 25][l];
                }
            }
            let value = v as i64
                * (100 + fb) as i64
                * rate as i64
                * if j == t { 100 + main as i64 } else { 100 };
            gain.stats[j] = v
                + ((value / 1000000) as i32 - v).min(limit)
                + if practice && j < 5 { 10 } else { 0 };
        }
        if self.turn >= 73 {
            gain.hp += 30;
            gain.mood += 1;
        }
        let mut results = vec![(gain, 100 - fail)];
        if fail > 0 {
            let mut bad = Gain::default();
            if t == 4 {
                bad.hp = hp;
            } else if fail >= 30 {
                let mut order = TYPES;
                self.rng.shuffle(&mut order);
                bad.hp = 10;
                bad.mood = -2;
                bad.stats[t] -= 10;
                for &j in &order[..2] {
                    bad.stats[j] -= 10;
                }
            } else {
                bad.mood = -1;
                bad.stats[t] -= 5;
            }
            results.push((bad, fail));
        }
        let mut param = Param {
            effect,
            practice: practice.then_some(t),
            aid: practice && effect.aid,
            ..Param::default()
        };
        if !practice && self.turn >= 3 {
            for &i in &members {
                let m = &self.m[i];
                let u = m.perf;
                if u < 5 {
                    if param.gauge[u] == 0 {
                        param.order.push(u);
                    }
                    param.gauge[u] += 1 + m.friend(t) as i32;
                }
            }
        }
        Action {
            kind: Kind::Train(t),
            members,
            results,
            param,
            friends,
        }
    }
    fn other(&self, kind: Kind, results: Vec<(Gain, i32)>, goal: bool) -> Action {
        let mut param = Param::default();
        if self.turn >= 3 {
            param.gauge = self.scenario.lowest_gains(if goal { 4 } else { 1 });
            param.order = TYPES.to_vec();
        }
        Action {
            kind,
            members: vec![],
            results,
            param,
            friends: false,
        }
    }
    fn race(&mut self, r: Race, goal: bool) -> Action {
        let (n, v, pt) = if goal {
            if r.grade == -1 {
                (
                    5,
                    10,
                    match self.turn {
                        74 => 40,
                        76 => 60,
                        _ => 80,
                    },
                )
            } else {
                (5, 5, 72)
            }
        } else {
            match r.grade {
                100..=199 => (1, 10, 45),
                200..=399 => (1, 8, 35),
                400..=799 => (1, 5, 30),
                _ => (0, 0, 0),
            }
        };
        let bonus = 100 + self.p.race + self.scenario.bonus[3];
        let mut g = Gain::default();
        if n > 0 {
            let mut order = TYPES;
            self.rng.shuffle(&mut order);
            for &t in &order[..n] {
                g.stats[t] = v * bonus / 100;
            }
            g.stats[5] = pt * bonus / 100;
        }
        if !goal {
            g.hp = -15;
            if self.turn > 2 && self.raced[self.turn - 2] && self.raced[self.turn - 1] {
                g.mood = -1;
            }
        }
        g.fans = (r.fans as f64
            * (0.01 + self.rng.unit() * (0.0109 - 0.01))
            * (100 + self.p.fan) as f64) as i32;
        self.other(Kind::Race, vec![(g, 1)], goal)
    }
    pub fn predict(&mut self) -> Vec<Action> {
        if let Some(r) = self.p.goals[self.turn] {
            return vec![self.race(r, true)];
        }
        let mut a: Vec<_> = TYPES.into_iter().map(|t| self.train(t)).collect();
        let g = Gain::energy;
        if self.camp() && matches!(self.turn,37..=40|61..=64) {
            a.push(self.other(Kind::Rest, vec![(g(40, 1), 1)], false));
        } else {
            a.push(self.other(
                Kind::Rest,
                vec![
                    (g(70, 0), 25),
                    (g(50, 0), 62),
                    (g(30, 0), 10),
                    (g(30, -1), 3),
                ],
                false,
            ));
            a.push(self.other(
                Kind::Outing,
                vec![
                    (g(0, 2), 10),
                    (g(10, 1), 4),
                    (g(20, 1), 2),
                    (g(30, 1), 1),
                    (g(10, 1), 8),
                ],
                false,
            ));
            for i in 0..6 {
                if (2..=6).contains(&self.m[i].step) {
                    if let Some(gain) = self.visit_preview(i) {
                        a.push(self.other(Kind::Visit(i), vec![(gain, 1)], false));
                    }
                }
            }
        }
        if let Some(r) = self.p.db.optional[self.turn] {
            a.push(self.race(r, false));
        }
        a
    }
}
impl Career<'_> {
    fn take_hints(&mut self, a: &Action, g: &mut Gain) -> Vec<usize> {
        let mut ids = vec![];
        let mut additions = vec![];
        if a.all_hint(self) {
            for &i in &a.members {
                let c = self.m[i].card;
                if i >= 6 || c.outing() {
                    continue;
                }
                ids.push(i);
                let mut pool: Vec<_> = c
                    .skills
                    .iter()
                    .filter(|s| !self.hints.contains_key(*s))
                    .collect();
                self.rng.shuffle(&mut pool);
                for s in pool
                    .into_iter()
                    .take((1 + a.hint_up() + self.m[i].hint_up()) as usize)
                {
                    additions.push((s, 1 + c.base[16]));
                }
            }
        } else {
            let cards: Vec<_> = a
                .members
                .iter()
                .copied()
                .filter(|&i| self.m[i].hint)
                .collect();
            if cards.is_empty() {
                return ids;
            }
            let index = cards[self.rng.idx(cards.len())];
            ids.push(index);
            let m = &self.m[index];
            let c = m.card;
            for _ in 0..1 + a.hint_up() + m.hint_up() {
                let pool: Vec<_> = c
                    .skills
                    .iter()
                    .filter(|s| {
                        self.hints.get(*s).copied().unwrap_or(0) < 5
                            && !additions.iter().any(|(x, _)| x == s)
                    })
                    .collect();
                let k = self.rng.idx(pool.len() + 1);
                if let Some(&s) = pool.get(k) {
                    additions.push((s, 1 + c.base[16]));
                } else {
                    for j in 0..6 {
                        g.stats[j] += c.hint[j];
                    }
                }
            }
        }
        for (s, n) in additions {
            self.hint(s, n);
        }
        ids
    }
    pub fn apply(&mut self, a: &Action) {
        let k = if a.kind == Kind::Race {
            0
        } else {
            self.rng
                .pick(&a.results.iter().map(|x| x.1).collect::<Vec<_>>())
        };
        let mut g = a.results[k].0;
        match a.kind {
            Kind::Train(t) => {
                self.sample.sessions[t] += 1;
                self.sample.failures += i32::from(k != 0);
                self.sample.rainbows += i32::from(a.friends);
                self.sample.hints += i32::from(a.members.iter().any(|&i| self.m[i].hint));
                for j in 0..6 {
                    self.sample.training[j] += g.stats[j];
                }
                if k == 0 && !self.practice(t) {
                    self.uses[t] += 1;
                    if self.uses[t] >= 4 && self.facilities[t] < 5 {
                        self.facilities[t] += 1;
                        self.uses[t] = 0;
                    }
                }
                let hints = self.take_hints(a, &mut g);
                let mut bond = self.m[..6].iter().map(|m| m.card.special(121)).sum::<i32>();
                let mut specialty = 0;
                for &i in &a.members {
                    if i < 6 {
                        for s in &self.m[i].card.special {
                            match s[0] {
                                121 => bond += s[2],
                                122 if s[1] == 19 => specialty += s[2],
                                _ => {}
                            }
                        }
                    }
                }
                for &i in &a.members {
                    if i >= 6 {
                        continue;
                    }
                    let m = &mut self.m[i];
                    self.sample.with_card[i] += 1;
                    let own_friend = m.friend(t);
                    self.sample.friend[i] += i32::from(own_friend);
                    let mut gain = if m.card.outing() { 4 } else { 7 };
                    gain += self.charm + bond;
                    if hints.contains(&i) {
                        gain += 5 + self.charm;
                    }
                    m.add_bond(gain);
                    if (m.passion > 0 || m.step >= 2 && self.rng.unit() < 0.2) && m.card.kind == 6 {
                        if m.passion == 0 {
                            m.passion = self.rng.pick(&[60, 20, 10, 10]) as i32 + 3;
                        } else if m.passion < 6 && self.rng.unit() < 0.2 {
                            m.passion += 1;
                        }
                    }
                    m.friends += i32::from(own_friend);
                    m.next += specialty
                        - m.card
                            .special
                            .iter()
                            .filter(|x| x[0] == 122 && x[1] == 19)
                            .map(|x| x[2])
                            .sum::<i32>();
                }
                self.gain(g);
                for &i in &a.members {
                    if i < 6 && self.m[i].card.outing() {
                        self.after_training(i);
                    }
                }
                if self.rng.unit() <= 0.2 {
                    self.gain(Gain::energy(5, 0));
                }
            }
            Kind::Race => {
                self.sample.races += 1;
                self.raced[self.turn] = true;
                self.gain(g);
            }
            Kind::Rest => {
                self.sample.rests += 1;
                self.gain(g);
            }
            Kind::Outing => {
                self.sample.outings += 1;
                self.gain(g);
            }
            Kind::Visit(i) => {
                self.sample.outings += 1;
                self.visit(i);
            }
        }
        if self.turn < 3 || k != 0 && matches!(a.kind, Kind::Train(_)) {
            return;
        }
        let p = &a.param;
        if let Some(t) = p.practice {
            if !self.camp() {
                self.scenario.level_up(t);
                self.scenario.gauge[t] = 0;
            }
        }
        for t in TYPES {
            self.scenario.gauge[t] = (self.scenario.gauge[t] + p.gauge[t]).min(5);
        }
        if let Kind::Train(t) = a.kind {
            self.scenario.aid = if p.aid {
                3
            } else {
                (self.scenario.aid - 1).max(0)
            };
            if p.effect.bond > 0 {
                for i in 0..6 {
                    self.m[i].add_bond(
                        p.effect.bond
                            + if a.members.contains(&i) {
                                0
                            } else {
                                self.charm
                            },
                    );
                }
            }
            if (self.rng.idx(100) as i32) < p.effect.additional {
                let mut g = Gain::energy(-5, 0);
                g.stats[t] = 20;
                g.stats[5] = 20;
                self.gain(g);
                let up = self.scenario.lowest_gains(1);
                for j in TYPES {
                    self.scenario.gauge[j] += up[j];
                }
            }
        }
    }
}
