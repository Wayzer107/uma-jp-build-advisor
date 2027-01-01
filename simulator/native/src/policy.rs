// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
use super::*;
struct Policy {
    weights: [f64; 6],
    target: f64,
    hp: f64,
    decay: f64,
    gauge: f64,
    level: f64,
    urgency: f64,
    deficit: [bool; 5],
    risk: f64,
    relation: f64,
}
impl Policy {
    fn new(c: &Career) -> Self {
        let stage = (c.turn - 1) / 24;
        let mut weights = [
            [0.94, 1.66, 1., 0.98, 0.5, 2.1],
            [0.82, 1.87, 1.9, 1.26, 2.4, 2.1],
            [0.378, 1.22, 1., 0.84, 1.41, 2.3],
            [2., 1.5, 1.5, 0.75, 1.5, 3.],
        ][stage];
        for (w, f) in weights.iter_mut().zip(c.p.weights) {
            *w *= f;
        }
        let mut deficit = [false; 5];
        let phase = c.scenario.presentations;
        if phase < 3 && c.turn >= 3 {
            let deadline = [24, 48, 68][phase];
            let bonus = (c.turn..=deadline)
                .filter(|&t| c.p.camp[t] && !c.p.camp[t + 1])
                .count();
            deficit = std::array::from_fn(|t| c.scenario.level[t] + bonus < [3, 5, 6][phase]);
        }
        let left = 72usize.saturating_sub(c.turn) as f64;
        Self {
            weights,
            target: [0., 0., 0.25, 5.][stage],
            hp: [2.1, 5.7, 6.8, 3.][stage],
            decay: (left / 5.).min(1.),
            gauge: [53.782, 103., 103. * (left / 3.).min(1.), 0.][stage],
            level: [27.5, 13., 17.15, 0.][stage],
            urgency: [169., 92., 105., 0.][stage],
            deficit,
            risk: if stage == 3 { 2.1 } else { 1.029 },
            relation: if stage == 3 { 0. } else { 20. },
        }
    }
    fn stats(&self, current: Stats, g: Stats) -> f64 {
        let mut value = g[5] as f64 * self.weights[5];
        for i in TYPES {
            let target = [3200, 2200, 2000, 1400, 2000][i];
            let v = g[i];
            let w = self.weights[i];
            if v <= 0 {
                value += v as f64
                    * (w + if current[i] <= target {
                        self.target
                    } else {
                        0.
                    });
            } else {
                let first = v.min((target - current[i]).max(0));
                let cap = [3200, 2500, 2400, i32::MAX, 2600][i];
                value += first as f64 * (w + self.target);
                value += (v - first).min((cap - 100 - current[i] - first).max(0)) as f64 * w;
            }
        }
        value
    }
}
fn expected(count: i32, skills: usize) -> (f64, f64) {
    if count <= 0 {
        return (0., 0.);
    }
    if skills == 0 {
        return (0., count as f64);
    }
    let rate = skills as f64 / (skills as f64 + 1.);
    let (a, b) = expected(count - 1, skills - 1);
    let (c, d) = expected(count - 1, skills);
    (
        rate * (1. + a) + (1. - rate) * c,
        rate * b + (1. - rate) * (1. + d),
    )
}
impl Career<'_> {
    fn expected_hint(&self, a: &Action) -> (Stats, f64) {
        let mut stats = [0; 6];
        let mut levels = 0.;
        let all = a.all_hint(self);
        let participating = |i: usize| i < 6 && !self.m[i].card.outing() && (all || self.m[i].hint);
        let count = a.members.iter().filter(|&&i| participating(i)).count() as f64;
        if count == 0. {
            return (stats, levels);
        }
        for &i in &a.members {
            let m = &self.m[i];
            if !participating(i) {
                continue;
            }
            let card = m.card;
            let base = 1 + card.base[16];
            let mut available = 0;
            let mut total = 0;
            let mut unknown = 0;
            let mut candidates: i32 = 0;
            for skill in &card.skills {
                let h = self.hints.get(skill);
                let old = h.copied().unwrap_or(0);
                let eligible = self.usable(skill);
                if old < 5 {
                    available += 1;
                    if eligible {
                        total += base.min(5 - old);
                    }
                }
                if h.is_none() {
                    candidates += 1;
                    unknown += i32::from(eligible);
                }
            }
            if all {
                if candidates > 0 {
                    let draws = candidates.min(1 + a.hint_up() + m.hint_up());
                    levels += (unknown * draws * base.min(5)) as f64 / candidates as f64;
                }
            } else {
                let (picks, raw) = expected(1 + a.hint_up() + m.hint_up(), available);
                for j in 0..6 {
                    stats[j] += (card.hint[j] as f64 * (raw / count)).round() as i32;
                }
                if available > 0 {
                    levels += picks * (total as f64 / available as f64) / count;
                }
            }
        }
        (stats, levels)
    }
    pub fn score(&self, a: &Action) -> f64 {
        let p = Policy::new(self);
        let (hint, levels) = self.expected_hint(a);
        let mut score = 0.;
        let total = a.results.iter().map(|x| x.1).sum::<i32>() as f64;
        let q = &a.param;
        for (index, (g, rate)) in a.results.iter().enumerate() {
            let mut value = p.stats(self.stats, std::array::from_fn(|i| g.stats[i] + hint[i]));
            value += levels * (7. * self.p.weights[6]);
            let after = (self.hp + g.hp).clamp(0, (self.max + g.max).max(self.hp));
            let hp = (after - self.hp) as f64 * p.hp - (62 - after).max(0) as f64 * 5.6;
            value += hp * p.decay;
            value += ((self.mood + g.mood).clamp(-2, 2) - self.mood) as f64 * 42.;
            if index == 0 || !matches!(a.kind, Kind::Train(_)) {
                let mut bonds = 0.;
                for &i in &a.members {
                    let m = &self.m[i];
                    if i < 6 && m.bond < m.card.required {
                        bonds += if m.card.outing() {
                            p.relation * 1.5
                        } else {
                            p.relation
                        };
                    }
                }
                value += bonds;
                if self.turn >= 3 {
                    let mut scenario = 0.;
                    for &t in &q.order {
                        let up = q.gauge[t].min(5 - self.scenario.gauge[t]);
                        if up > 0 {
                            scenario += up as f64
                                * (p.gauge + if p.deficit[t] { p.urgency / 5. } else { 0. });
                        }
                    }
                    if let Some(t) = q.practice {
                        if !self.camp() && self.scenario.level[t] < self.scenario.max {
                            scenario += p.level;
                            if p.deficit[t] {
                                scenario += p.urgency;
                            }
                        }
                    }
                    if q.aid {
                        scenario += 30.;
                    }
                    if let Kind::Train(t) = a.kind {
                        if q.effect.additional > 0 {
                            let mut g = [0; 6];
                            g[t] = 20;
                            g[5] = 20;
                            let additional = p.stats(self.stats, g) - 5. * p.hp * p.decay
                                + [53.782, 103., 103., 0.][(self.turn - 1) / 24];
                            scenario += additional * q.effect.additional as f64 / 100.;
                        }
                    }
                    if q.effect.bond > 0 {
                        scenario += (0..6)
                            .filter(|i| {
                                !a.members.contains(i) && self.m[*i].bond < self.m[*i].card.required
                            })
                            .count() as f64
                            * p.relation
                            * 0.3;
                    }
                    value += scenario;
                }
            }
            if value < 0. {
                value *= p.risk;
            }
            score += value * (*rate as f64) / total;
        }
        match a.kind {
            Kind::Race if self.p.goals[self.turn].is_none() => score -= 100.,
            Kind::Visit(i) => {
                score += self.visit_hint_value(i);
                if self.m[i].card.azuma() {
                    let t = self.scenario.lowest();
                    if self.scenario.level[t] < self.scenario.max {
                        score += p.level + if p.deficit[t] { p.urgency } else { 0. };
                    }
                }
            }
            _ => {}
        }
        score
    }
}
