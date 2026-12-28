// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
use super::*;
#[derive(Deserialize)]
struct Pool {
    chain: Vec<i32>,
    common: Vec<i32>,
}
#[derive(Deserialize)]
struct Hint {
    id: i32,
    name: String,
    level: i32,
}
#[derive(Deserialize)]
struct Branch {
    values: [i32; 10],
    hints: Vec<Hint>,
    conditions: Vec<String>,
    end: bool,
    uncertain: bool,
    #[serde(default)]
    requires: Vec<[i32; 2]>,
    #[serde(default)]
    moods: Vec<i32>,
    energy_min: Option<i32>,
    energy_max: Option<i32>,
}
#[derive(Deserialize)]
struct OptionRow {
    option: i32,
    branches: Vec<Branch>,
}
#[derive(Deserialize)]
struct Skill {
    #[serde(default)]
    id: i32,
    gold: bool,
    fit: String,
    group: i32,
    priority: bool,
    #[serde(default)]
    native_gold: bool,
    activation: Option<f64>,
}
#[derive(Deserialize)]
pub struct EventPlan {
    supports: HashMap<i32, Pool>,
    fixed: HashMap<usize, i32>,
    trainee: Vec<i32>,
    events: HashMap<i32, Vec<OptionRow>>,
    #[serde(default)]
    skills: HashMap<String, Skill>,
    #[serde(default)]
    trials: bool,
    budget: Option<trials::Budget>,
}
#[derive(Default, Serialize)]
pub struct EventSummary {
    fixed: i32,
    uncertain: i32,
    gains: [i32; 9],
    steps: [i32; 6],
    picked: Vec<i32>,
    skipped: Vec<i32>,
    hints: Vec<i32>,
    levels: Vec<(i32, i32)>,
    forced: Vec<i32>,
    fast_learner: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    purchase: Option<trials::Purchase>,
}
#[derive(Clone, Copy)]
pub enum Slot {
    Chain(usize),
    Common(usize),
    Outside,
    Trainee(usize),
    Known(i32, Option<usize>),
}
impl Career<'_> {
    pub fn usable(&self, skill: &str) -> bool {
        self.p
            .events
            .and_then(|e| e.skills.get(skill))
            .map_or(self.p.events.is_none_or(|p| p.skills.is_empty()), |s| {
                s.fit == "eligible"
            })
    }
    pub fn finish_hints(&mut self) {
        if let Some(plan) = self.p.events {
            let mut levels: Vec<_> = self
                .hints
                .iter()
                .filter(|(k, v)| **v > 0 && plan.skills.contains_key(*k))
                .map(|(k, v)| (plan.skills[k].id, *v))
                .collect();
            levels.sort_unstable();
            self.sample.events.levels = levels;
            self.sample.events.fast_learner = self.active.contains("切れ者");
            if let Some(budget) = &plan.budget {
                self.sample.events.purchase = Some(budget.select(
                    self.stats[5],
                    self.stats[4],
                    &self.sample.events.levels,
                    self.sample.events.fast_learner,
                ));
            }
        }
    }
    pub fn queue(&mut self) -> Vec<Slot> {
        let mut slots = vec![];
        if let Some(plan) = self.p.events {
            let mut common = vec![];
            for i in 0..6 {
                let m = &self.m[i];
                if m.card.outing() {
                    continue;
                }
                if let Some(pool) = plan.supports.get(&m.card.id) {
                    slots.extend(vec![Slot::Chain(i); pool.chain.len()]);
                    if !pool.common.is_empty() {
                        common.push(Slot::Known(
                            pool.common[self.rng.idx(pool.common.len())],
                            Some(i),
                        ));
                    }
                }
            }
            self.rng.shuffle(&mut common);
            slots.extend(common.into_iter().take(3));
            let mut trainee = plan.trainee.clone();
            self.rng.shuffle(&mut trainee);
            slots.extend(trainee.into_iter().take(6).map(|id| Slot::Known(id, None)));
        } else {
            let mut ids: Vec<_> = (0..6).filter(|&i| !self.m[i].card.outing()).collect();
            self.rng.shuffle(&mut ids);
            for (i, member) in self.m.iter().take(6).enumerate() {
                let c = member.card;
                if c.outing() {
                    continue;
                }
                slots.extend(vec![Slot::Chain(i); if c.rarity >= 3 { 3 } else { 2 }]);
                if ids.iter().take(3).any(|&v| v == i) {
                    slots.push(Slot::Common(i));
                }
            }
            slots.extend([Slot::Outside; 2]);
            slots.extend((0..6).map(Slot::Trainee));
        }
        self.rng.shuffle(&mut slots);
        // Preserve the JVM shuffle and visit prerequisites before a selected dependent.
        if let Some(plan) = self.p.events {
            let mut pending: Vec<_> = slots
                .iter()
                .filter_map(|s| match s {
                    Slot::Known(id, None) => Some(*id),
                    _ => None,
                })
                .collect();
            for slot in &mut slots {
                if matches!(slot, Slot::Known(_, None)) {
                    let pos = pending
                        .iter()
                        .position(|id| {
                            plan.events
                                .get(id)
                                .into_iter()
                                .flatten()
                                .flat_map(|o| &o.branches)
                                .flat_map(|b| &b.requires)
                                .all(|[prev, _]| !pending.contains(prev))
                        })
                        .unwrap_or(0);
                    *slot = Slot::Known(pending.remove(pos), None);
                }
            }
        }
        slots.reverse();
        slots
    }
    pub fn event(&mut self, event: Slot, step: &mut [usize; 6]) {
        let mut g = Gain::default();
        let stage = match event {
            Slot::Chain(i) => {
                step[i] += 1;
                step[i]
            }
            Slot::Trainee(t) => {
                if t < 5 {
                    g.stats[t] = 15;
                } else {
                    g.hp = 10;
                }
                self.gain(g);
                return;
            }
            _ => 0,
        };
        let j = self.rng.idx(if stage == 1 { 5 } else { 12 });
        match stage {
            1 => {
                g.hp = [20, 10, 10, 10, 0][j];
                g.mood = (j >= 2) as i32;
            }
            3 => {
                if j < 5 {
                    g.stats[j] = 10;
                } else if j < 7 {
                    g.stats[5] = 20;
                } else {
                    g.hp = [30, 20, 10, 10, 10][j - 7];
                }
            }
            _ => {
                if j < 5 {
                    g.stats[j] = 5;
                } else if j < 7 {
                    g.stats[5] = 10;
                } else {
                    g.hp = [20, 10, 10, 10, 0][j - 7];
                    g.mood = (j >= 10) as i32;
                }
            }
        }
        if let Slot::Chain(i) | Slot::Common(i) = event {
            g.stats[self.m[i].card.kind] += 10 + 5 * (stage.max(1) as i32 - 1);
            self.m[i].add_bond(7);
        } else {
            g.stats[self.rng.idx(5)] += 10;
        }
        self.gain(g);
    }
    pub fn jp_event(
        &mut self,
        plan: &EventPlan,
        queue: &mut Vec<Slot>,
        step: &mut [usize; 6],
        ended: &mut [bool; 6],
    ) {
        if let Some(&id) = plan.fixed.get(&self.turn) {
            self.reward(plan, id, None, false, true);
            return;
        }
        if self.turn % 2 != 0
            || self.turn >= 72
            || self.camp()
            || queue.is_empty()
            || self.rng.unit() >= 0.85
        {
            return;
        }
        while let Some(slot) = queue.pop() {
            match slot {
                Slot::Chain(i) if !ended[i] => {
                    let pool = &plan.supports[&self.m[i].card.id];
                    let id = pool.chain[step[i]];
                    step[i] += 1;
                    ended[i] = self.reward(plan, id, Some(i), true, false);
                    return;
                }
                Slot::Known(id, i) => {
                    self.reward(plan, id, i, false, false);
                    return;
                }
                _ => {}
            }
        }
    }
    fn reward(
        &mut self,
        plan: &EventPlan,
        id: i32,
        index: Option<usize>,
        chain: bool,
        fixed: bool,
    ) -> bool {
        let rows = plan.events.get(&id).map(Vec::as_slice).unwrap_or_default();
        let bond = index.map_or(0, |i| self.m[i].bond);
        // Avoid any option that can grant an incompatible gold when a clean option exists.
        // Mixed forced rewards stay in the observed ledger but get no credit for the blocked hint.
        let available = |b: &Branch| {
            b.requires
                .iter()
                .all(|pair| self.sample.events.picked.as_chunks::<2>().0.contains(pair))
                && (b.moods.is_empty() || b.moods.contains(&(self.mood + 3).clamp(1, 5)))
                && b.energy_min.is_none_or(|v| self.hp >= v)
                && b.energy_max.is_none_or(|v| self.hp <= v)
        };
        let blocked = |row: &OptionRow| {
            row.branches.iter().filter(|b| available(b)).any(|b| {
                b.hints.iter().any(|h| {
                    plan.skills
                        .get(&h.name)
                        .is_some_and(|s| s.gold && s.fit == "blocked")
                })
            })
        };
        let clean = rows
            .iter()
            .any(|o| o.branches.iter().any(available) && !blocked(o));
        let score = |b: &Branch| {
            let v = b.values;
            let hp = v[6].clamp(-self.hp, (self.max + v[8] - self.hp).max(0));
            let mood = (self.mood + v[7]).clamp(-2, 2) - self.mood;
            let rel = if index.is_some() {
                v[9].clamp(-bond, 100 - bond)
            } else {
                0
            };
            let energy = if plan.skills.is_empty() {
                hp as f64 * if self.hp < 50 { 2. } else { 1. }
            } else {
                let potential = |h: i32| {
                    h as f64 * 1.6 - (60 - h).max(0) as f64 * 2.7 - (30 - h).max(0) as f64 * 2.
                };
                (potential(self.hp + hp) - potential(self.hp))
                    * ((73. - self.turn as f64) / 5.).clamp(0., 1.)
            };
            let mut points = (0..6).map(|i| v[i] as f64 * self.p.weights[i]).sum::<f64>()
                + energy
                + (mood * 15 + v[8] * 2) as f64
                + rel as f64 * 1.5;
            let mut groups = Vec::new();
            for h in &b.hints {
                let old = self.hints.get(&h.name).copied().unwrap_or(0);
                let up = h.level.min(5 - old);
                if up <= 0 {
                    continue;
                }
                if let Some(s) = plan.skills.get(&h.name) {
                    if s.fit != "eligible" || s.activation == Some(0.0) {
                        continue;
                    }
                    let fresh = !s.native_gold
                        && old == 0
                        && !groups.contains(&s.group)
                        && !self.hints.iter().any(|(name, val)| {
                            *val > 0
                                && plan
                                    .skills
                                    .get(name)
                                    .is_some_and(|x| x.group == s.group && x.gold)
                        });
                    if s.gold && fresh {
                        points += if plan.trials {
                            400. * s.activation.unwrap_or(1.0)
                        } else {
                            225.
                        };
                        groups.push(s.group);
                    }
                    if s.priority && old == 0 {
                        points += 175.;
                    }
                    points += up as f64 * self.p.weights[6] * if s.gold { 13. } else { 8. };
                } else if plan.skills.is_empty() {
                    points += up as f64 * self.p.weights[6] * 6.;
                }
            }
            if chain && b.end {
                points -= 1000.;
            }
            points
        };
        let mut best = None;
        let mut max = f64::NEG_INFINITY;
        for o in rows {
            if clean && blocked(o) {
                continue;
            }
            if let Some(b) = o
                .branches
                .iter()
                .filter(|b| available(b))
                .min_by(|a, b| score(a).total_cmp(&score(b)))
            {
                let value = score(b);
                if value > max {
                    max = value;
                    best = Some((o.option, b));
                }
            }
        }
        let Some((opt, b)) = best else {
            self.sample.events.skipped.push(id);
            return false;
        };
        let v = b.values;
        let hp = self.hp;
        let mood = self.mood;
        let mut g = Gain::new(std::array::from_fn(|i| v[i]), v[6], v[7]);
        g.max = v[8];
        self.gain(g);
        for condition in &b.conditions {
            if self.active.insert(condition.clone()) {
                match condition.as_str() {
                    "愛嬌○" => self.charm = 2,
                    "練習ベタ" => self.conditions += 2,
                    "練習上手○" => self.conditions -= 2,
                    "小さなほころび" => self.conditions += 5,
                    "大輪の輝き" => self.conditions -= 2,
                    _ => {}
                }
            }
        }
        if let Some(i) = index {
            if v[9] != 0 {
                self.m[i].add_bond(v[9].max(-bond) + self.charm);
            }
            if chain {
                self.sample.events.steps[i] += 1;
            }
        }
        for h in &b.hints {
            if self.hints.get(&h.name).copied().unwrap_or(0) < 5
                && h.level > 0
                && !self.sample.events.hints.contains(&h.id)
            {
                self.sample.events.hints.push(h.id);
            }
            self.hint(&h.name, h.level);
        }
        let out = &mut self.sample.events;
        if !clean {
            out.forced.push(id);
        }
        for j in 0..6 {
            out.gains[j] += v[j];
        }
        out.gains[6] += self.hp - hp;
        out.gains[7] += self.mood - mood;
        if let Some(i) = index {
            out.gains[8] += self.m[i].bond - bond;
        }
        out.fixed += fixed as i32;
        out.uncertain += b.uncertain as i32;
        out.picked.extend([id, opt]);
        b.end
    }
}
impl Career<'_> {
    pub fn start_turn(&mut self) {
        if self.refresh > 0 {
            self.gain(Gain::energy(5, 0));
            self.refresh -= 1;
        }
        for i in 0..6 {
            let m = &self.m[i];
            let c = m.card;
            let up = if self.turn > 3 {
                self.effect([m.perf], false).hint + self.scenario.bonus[2]
            } else {
                0
            };
            let rate = (0.025
                + 0.05 * (100 + c.regular[17]) as f64 * (100 + c.unique[17]) as f64 / 10000.)
                * (100 + up) as f64
                / 100.;
            let m = &mut self.m[i];
            m.hint = !c.outing() && self.rng.unit() < rate;
            m.passion = (m.passion - 1).max(0);
            m.current = m.next;
            m.next = 0;
        }
        let targets: Vec<_> = (0..6)
            .filter(|&i| {
                self.m[i].step == 1
                    && self.rng.unit() < if self.m[i].bond >= 60 { 0.5 } else { 0.05 }
            })
            .collect();
        for i in targets {
            self.visit(i);
        }
    }
    fn friend_event(&mut self, i: usize, mut g: Gain, bond: i32, step: usize) {
        let m = &mut self.m[i];
        m.add_bond(bond + self.charm);
        m.step = step.max(m.step);
        for t in TYPES {
            g.stats[t] = (g.stats[t] as f64 * m.card.scale(20)) as i32;
        }
        g.hp = (g.hp as f64 * m.card.scale(19)) as i32;
        self.gain(g);
    }
    pub fn after_training(&mut self, i: usize) {
        if !self.m[i].card.azuma() {
            return;
        }
        if self.m[i].step == 0 {
            let mut g = Gain::new([0, 5, 0, 5, 0, 5], 0, 1);
            g.max = 4;
            self.friend_event(i, g, 15, 1);
        } else if self.rng.unit() < 0.4 {
            self.friend_event(i, Gain::new([0, 0, 0, 4, 0, 4], 0, 0), 5, 0);
        }
    }
    fn outing_hint(&mut self, name: &str, level: i32) {
        if let Some(s) = self.p.events.and_then(|p| p.skills.get(name)) {
            if self.hints.get(name).copied().unwrap_or(0) < 5
                && !self.sample.events.hints.contains(&s.id)
            {
                self.sample.events.hints.push(s.id);
            }
        }
        self.hint(name, level);
    }
    pub fn visit(&mut self, i: usize) {
        if !self.m[i].card.azuma() {
            return;
        }
        let step = self.m[i].step;
        let g = match step {
            1 if self.max - self.hp >= 15 => Gain::new([0, 5, 0, 5, 0, 0], 25, 1),
            1 => {
                self.outing_hint("弧を描いて", 5);
                Gain::new([0, 0, 0, 5, 5, 5], 0, 1)
            }
            2 => Gain::new([10, 0, 0, 10, 0, 10], 35, 1),
            3 => {
                self.outing_hint("快速", 2);
                Gain::new([0, 0, 0, 0, 10, 10], 30, 1)
            }
            4 if self.max - self.hp >= 30 => Gain::energy(50, 1),
            4 => Gain::new([0, 10, 0, 10, 10, 20], 0, 1),
            5 => Gain::new([0, 5, 5, 0, 0, 5], 35, 1),
            6 => {
                self.outing_hint("神速", 3);
                Gain::new([0, 0, 0, 10, 10, 20], 35, 1)
            }
            _ => return,
        };
        self.friend_event(i, g, 5, step + 1);
        if step > 1 {
            self.scenario.level_up(self.scenario.lowest());
        }
    }
    pub fn finish_visits(&mut self) {
        for i in 0..6 {
            if self.m[i].card.azuma() && self.m[i].step >= 2 {
                let points = if self.m[i].step >= 7 { 50 } else { 40 };
                self.friend_event(i, Gain::new([15, 0, 0, 15, 15, points], 0, 0), 0, 0);
            }
        }
    }
}
