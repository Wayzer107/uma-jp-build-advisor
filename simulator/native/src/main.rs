// SPDX-License-Identifier: AGPL-3.0-or-later
// JP Shuntaisai port of mee1080/umasim c4a32d5. See ../README.md.
#![forbid(unsafe_code)]
mod career;
mod data;
mod events;
mod policy;
mod rng;
mod scenario;
mod training;
mod trials;
use career::*;
use data::*;
use events::*;
use rng::Rng;
use scenario::*;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, io::BufRead};
use training::*;

type Stats = [i32; 6];
const TYPES: [usize; 5] = [0, 1, 2, 3, 4];
const NONE: usize = 5;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pick {
    id: i32,
    lb: i32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Factor {
    stat: String,
    stars: usize,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    outfit: i32,
    rarity: i32,
    rank: i32,
    runs: usize,
    factors: Vec<Factor>,
    decks: Vec<[Pick; 6]>,
    weights: Option<[f64; 7]>,
    #[serde(rename = "eventPlan")]
    event_plan: Option<EventPlan>,
    seed: Option<u32>,
    #[serde(default)]
    trace: bool,
}
#[derive(Default, Serialize)]
struct Sample {
    events: EventSummary,
    #[serde(rename = "final")]
    finish: Stats,
    training: Stats,
    sessions: [i32; 5],
    #[serde(rename = "withCard")]
    with_card: Stats,
    friend: Stats,
    failures: i32,
    rainbows: i32,
    rests: i32,
    outings: i32,
    races: i32,
    hints: i32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    choices: Vec<(usize, Vec<f64>, usize)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    turns: Vec<serde_json::Value>,
}
#[derive(Serialize)]
struct Report {
    model: &'static str,
    samples: Vec<Vec<Sample>>,
}
fn run(db: &Db, req: Request, workers: usize) -> Result<Report, String> {
    if !(1..=3).contains(&req.decks.len())
        || !(1..=200).contains(&req.runs)
        || req.decks.len() * req.runs > 200
        || req.factors.len() > 6
    {
        return Err("batch".into());
    }
    let w = req.weights.unwrap_or([1.; 7]);
    if !w.iter().all(|v| (0.1..=3.).contains(v)) {
        return Err("weights".into());
    }
    let ch = db
        .outfits
        .get(&(req.outfit, req.rarity, req.rank))
        .ok_or("outfit")?;
    let goals = db.goals.get(&ch.id).ok_or("goals")?;
    let mut factors = [0; 6];
    for f in &req.factors {
        let t = ["speed", "stamina", "power", "guts", "wit"]
            .iter()
            .position(|&s| s == f.stat)
            .ok_or("factor")?;
        if !(1..=3).contains(&f.stars) {
            return Err("stars".into());
        }
        factors[t] += [0, 5, 12, 21][f.stars];
    }
    let seed = req.seed.unwrap_or_else(|| {
        use std::hash::{BuildHasher, Hasher};
        std::collections::hash_map::RandomState::new()
            .build_hasher()
            .finish() as u32
    });
    let mut samples = Vec::new();
    for (di, deck) in req.decks.iter().enumerate() {
        let cards = deck
            .iter()
            .map(|p| {
                db.index
                    .get(&(p.id, p.lb))
                    .map(|&i| &db.cards[i])
                    .ok_or_else(|| format!("card:{}", p.id))
            })
            .collect::<Result<Vec<_>, _>>()?;
        if cards
            .iter()
            .any(|c| c.outing() && !req.event_plan.as_ref().is_some_and(|p| p.has_outing(c.id)))
        {
            return Err("unsupported_outing".into());
        }
        let plan = Plan::new(db, ch, goals, cards, factors, w, &req);
        let n = workers.min(req.runs);
        let runs = std::thread::scope(|scope| {
            let mut parts = Vec::new();
            let plan = &plan;
            for offset in 0..n {
                parts.push(scope.spawn(move || {
                    (offset..req.runs)
                        .step_by(n)
                        .map(|i| {
                            let id = seed.wrapping_add((di * 10000 + i) as u32);
                            (i, Career::new(plan, id).play())
                        })
                        .collect::<Vec<_>>()
                }));
            }
            let mut rows: Vec<_> = parts
                .into_iter()
                .flat_map(|x| x.join().expect("worker"))
                .collect();
            rows.sort_unstable_by_key(|r| r.0);
            rows.into_iter().map(|r| r.1).collect()
        });
        samples.push(runs);
    }
    Ok(Report {
        samples,
        model: "jp-rust-target-v3",
    })
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db = Db::load(std::env::var("UMA_DATA").unwrap_or_else(|_| "data".into()))?;
    let workers = std::env::var("UMA_THREADS")
        .ok()
        .and_then(|x| x.parse::<usize>().ok())
        .unwrap_or(3)
        .clamp(1, 3);
    for line in std::io::stdin().lock().lines() {
        let result = serde_json::from_str::<Request>(&line?)
            .map_err(|_| "request".to_owned())
            .and_then(|r| run(&db, r, workers));
        match result {
            Ok(report) => println!("{}", serde_json::to_string(&report)?),
            Err(e) => println!("{}", serde_json::json!({"error":e})),
        }
    }
    Ok(())
}

#[cfg(test)]
mod mechanics_tests;
