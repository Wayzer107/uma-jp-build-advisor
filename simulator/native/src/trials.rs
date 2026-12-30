// SPDX-License-Identifier: AGPL-3.0-or-later
//! One-runner skill budget. Only actually hinted or independently available
//! skills enter the budget. A group can pay for one terminal skill at most.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

// The adapter evaluates the same catalog routes for standalone and career
// scoring. Cases arrive in descending threshold order, most specific first.
#[derive(Deserialize)]
struct StatCase {
    min: [i32; 5],
    probability: f64,
    timing: Option<[f64; 3]>,
}

#[derive(Deserialize)]
struct OfferInput {
    #[serde(flatten)]
    base: Offer,
    points: Option<f64>,
    #[serde(default)]
    stat_cases: Vec<StatCase>,
}

#[derive(Deserialize, Clone)]
pub struct Offer {
    id: i32,
    group: i32,
    available: bool,
    steps: Vec<[i32; 2]>,
    expected: f64,
    probability: f64,
    lot: bool,
    timing: [f64; 3],
    count: Option<[usize; 2]>,
    #[serde(default)]
    heal: bool,
    #[serde(default)]
    passive: bool,
}

#[derive(Deserialize)]
pub struct Budget {
    reserve: i32,
    wit_cap: i32,
    stat_caps: Option<[i32; 5]>,
    mood: f64,
    offers: Vec<OfferInput>,
}

#[derive(Default, Serialize, Clone)]
pub struct Purchase {
    spent: i32,
    skills: Vec<i32>,
    points: f64,
}

impl Offer {
    // Poisson-binomial tail for the *other* purchased, independent skills.
    // Excluding count-gated skills breaks self-supporting dependency cycles.
    fn gate(&self, selected: &[&Offer]) -> f64 {
        let Some([phase, n]) = self.count else {
            return 1.;
        };
        let independent = selected
            .iter()
            .copied()
            .filter(|s| s.group != self.group && s.count.is_none());
        // For a specific prerequisite n is a skill ID, never a counter size.
        if phase == 7 {
            return independent
                .filter(|s| s.id as usize == n)
                .map(|s| s.probability)
                .next()
                .unwrap_or(0.);
        }
        if n > selected.len() || n == 0 || phase > 6 {
            return 0.;
        }
        let mut mass = vec![0.; n + 1];
        mass[0] = 1.;
        for other in independent {
            let weight = match phase {
                0..=2 => other.timing[phase],
                3 => 1.,
                // The last third of the middle phase is in the second half.
                4 => other.timing[2] + other.timing[1] / 3.,
                5 if other.heal => 1.,
                6 if other.passive => 1.,
                _ => continue,
            };
            let p = other.probability * weight;
            for k in (0..n).rev() {
                let moved = mass[k] * p;
                mass[k] -= moved;
                mass[k + 1] += moved;
            }
        }
        mass[n].clamp(0., 1.)
    }
}

impl Budget {
    pub fn select(&self, raw: super::Stats, levels: &[(i32, i32)], fast: bool) -> Purchase {
        let sp = raw[5];
        let mut caps = self.stat_caps.unwrap_or([i32::MAX; 5]);
        caps[4] = caps[4].min(self.wit_cap);
        let stats: [i32; 5] = std::array::from_fn(|i| {
            let displayed = raw[i].min(1200) + (raw[i] - 1200).max(0) / 2;
            displayed.min(caps[i])
        });
        let base = (stats[4] as f64 * self.mood).clamp(1., 2000.);
        let roll = (1. - 90. / base).max(0.2);
        let priced: Vec<_> = self
            .offers
            .iter()
            .filter_map(|input| {
                let offer = &input.base;
                if !offer.available && !levels.iter().any(|(id, lv)| *id == offer.id && *lv > 0) {
                    return None;
                }
                let mut s = offer.clone();
                if let Some((case, points)) = input
                    .stat_cases
                    .iter()
                    .find(|case| stats.iter().zip(case.min).all(|(&value, min)| value >= min))
                    .zip(input.points)
                {
                    // A zero benchmark may still qualify at actual career stats.
                    s.probability = case.probability;
                    s.expected = points * case.probability;
                    s.timing = case.timing.unwrap_or(s.timing);
                }
                if s.lot {
                    s.expected *= roll;
                    s.probability *= roll;
                }
                (s.expected > 0.).then_some(s)
            })
            .collect();
        let regular: Vec<_> = priced.iter().filter(|s| s.count.is_none()).collect();
        let initial = self.solve(sp, levels, fast, &regular);
        if regular.len() == priced.len() {
            return initial;
        }
        let independent: Vec<_> = regular
            .iter()
            .copied()
            .filter(|s| initial.skills.contains(&s.id))
            .collect();
        let mut adjusted = priced.clone();
        for offer in &mut adjusted {
            offer.expected *= offer.gate(&independent);
        }
        let mut revised = self.solve(sp, levels, fast, &adjusted.iter().collect::<Vec<_>>());
        let final_set: Vec<_> = priced
            .iter()
            .filter(|s| revised.skills.contains(&s.id))
            .collect();
        revised.points = final_set
            .iter()
            .map(|s| s.expected * s.gate(&final_set))
            .sum();
        if revised.points > initial.points {
            revised
        } else {
            initial
        }
    }

    fn solve(&self, sp: i32, levels: &[(i32, i32)], fast: bool, offers: &[&Offer]) -> Purchase {
        let budget = (sp - self.reserve).max(0);
        let hints: HashMap<_, _> = levels.iter().copied().collect();
        let mut groups = BTreeMap::new();
        for &skill in offers {
            if !(skill.available || hints.contains_key(&skill.id)) || skill.expected <= 0.0 {
                continue;
            }
            let cost: i32 = skill
                .steps
                .iter()
                .map(|[id, base]| {
                    let level = hints.get(id).copied().unwrap_or(0).clamp(0, 5);
                    let discount =
                        [0, 10, 20, 30, 35, 40][level as usize] + if fast { 10 } else { 0 };
                    base * (100 - discount) / 100
                })
                .sum();
            if cost > 0 && cost <= budget {
                groups
                    .entry(skill.group)
                    .or_insert_with(Vec::new)
                    .push((cost, skill));
            }
        }
        // If every group's best choice fits, skip the dynamic program.
        let mut best = Purchase::default();
        for options in groups.values() {
            if let Some((cost, s)) = options.iter().max_by(|a, b| {
                a.1.expected
                    .total_cmp(&b.1.expected)
                    .then(b.0.cmp(&a.0))
                    .then(b.1.id.cmp(&a.1.id))
            }) {
                best.spent += cost;
                best.skills.push(s.id);
                best.points += s.expected;
            }
        }
        if best.spent <= budget {
            return best;
        }
        // Frontier ordered by increasing SP. Remove states for which a cheaper
        // alternative scores at least as well. Never expand two offers from one group.
        let mut frontier = vec![Purchase::default()];
        for options in groups.values() {
            let mut next = frontier.clone();
            for state in &frontier {
                for (cost, s) in options {
                    if state.spent + cost > budget {
                        continue;
                    }
                    let mut candidate = state.clone();
                    candidate.spent += cost;
                    candidate.points += s.expected;
                    candidate.skills.push(s.id);
                    next.push(candidate);
                }
            }
            next.sort_by(|a, b| a.spent.cmp(&b.spent).then(b.points.total_cmp(&a.points)));
            let mut high = -1.;
            next.retain(|v| {
                if v.points <= high {
                    return false;
                }
                high = v.points;
                true
            });
            frontier = next;
        }
        frontier.pop().unwrap_or_default()
    }
}
