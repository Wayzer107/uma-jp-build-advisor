// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;

fn fixture(mut cards: [Card; 6], plan: serde_json::Value, test: impl FnOnce(&mut Career)) {
    for (i, c) in cards.iter_mut().enumerate() {
        c.id = i as i32 + 1;
    }
    let db = Db {
        cards: vec![],
        index: HashMap::new(),
        guests: vec![],
        outfits: HashMap::new(),
        goals: HashMap::new(),
        optional: [None; 79],
    };
    let ch = Outfit {
        id: 1,
        growth: [0; 5],
        initial: [0; 5],
        skills: vec![],
    };
    let req:Request=serde_json::from_value(serde_json::json!({"outfit":1,"rank":1,"rarity":1,"runs":1,"factors":[],"decks":[],"eventPlan":plan})).unwrap();
    let plan = Plan::new(
        &db,
        &ch,
        &db.optional,
        cards.iter().collect(),
        [0; 6],
        [1.; 7],
        &req,
    );
    let mut c = Career::new(&plan, 123);
    c.turn = 1;
    test(&mut c);
}
fn cards() -> [Card; 6] {
    std::array::from_fn(|i| Card {
        id: 0,
        name: i.to_string(),
        kind: i.min(4),
        rarity: 3,
        regular: [0; 26],
        unique: [0; 26],
        base: [0; 26],
        skills: vec![],
        hint: [0; 6],
        special: vec![],
        required: 80,
    })
}
#[test]
fn friendship_counter_and_next_turn_specialty_are_member_specific() {
    let mut d = cards();
    d[2].special.push([122, 19, 60, 0, 0, 0]);
    fixture(d, serde_json::Value::Null, |c| {
        for m in &mut c.m[..3] {
            m.pos = 0;
            m.bond = 80;
        }
        let a = c.predict().remove(0);
        c.apply(&a);
        assert_eq!(c.m[0].friends, 1);
        assert_eq!(c.m[1].friends, 0);
        c.start_turn();
        assert_eq!(
            [c.m[0].current, c.m[1].current, c.m[2].current],
            [60, 60, 0]
        );
        c.start_turn();
        assert_eq!(c.m[0].current, 0);
    });
}
#[test]
fn all_hint_practice_combines_scenario_and_bond_bonus() {
    let mut d = cards();
    d[0].special.push([101, 80, 8, 5, 33, 1]);
    d[0].skills = vec!["a".into(), "b".into(), "c".into()];
    fixture(d, serde_json::Value::Null, |c| {
        c.m[0].bond = 79;
        assert_eq!(c.m[0].hint_up(), 0);
        c.m[0].bond = 80;
        c.scenario.level[0] = 4;
        let a = Action {
            kind: Kind::Train(0),
            members: vec![0],
            results: vec![(Gain::default(), 1)],
            param: Param {
                practice: Some(0),
                effect: Effect {
                    more: 1,
                    ..Default::default()
                },
                ..Default::default()
            },
            friends: true,
        };
        c.apply(&a);
        assert_eq!(c.hints.len(), 3);
    });
}
#[test]
fn double_placement_requires_bond_and_distinct_locations() {
    let mut d = cards();
    d[0].kind = 5;
    d[0].special.push([118, 1, 60, 0, 0, 0]);
    fixture(d, serde_json::Value::Null, |c| {
        for bond in [59, 60] {
            c.m[0].bond = bond;
            let mut max = 0;
            for _ in 0..100 {
                c.place();
                let m = &c.m[0];
                max = max.max(TYPES.iter().filter(|&&t| m.at(t)).count());
            }
            assert_eq!(max, if bond == 59 { 1 } else { 2 });
        }
    });
}
#[test]
fn missing_chain_step_cannot_unlock_a_later_reward() {
    fixture(
        cards(),
        serde_json::json!({"supports":{"1":{"chain":[1,2],"common":[]}},"trainee":[],"fixed":{},"events":{"2":[{"option":1,"branches":[{"values":[100,0,0,0,0,0,0,0,0,0],"hints":[],"conditions":[],"uncertain":false,"end":false}]}]}}),
        |c| {
            let mut q = c.queue();
            let mut step = [0; 6];
            let mut ended = [false; 6];
            for t in 1..13 {
                c.turn = t;
                c.jp_event(c.p.events.unwrap(), &mut q, &mut step, &mut ended);
            }
            assert_eq!(c.stats[0], 0);
        },
    );
}
#[test]
fn group_visit_preview_matches_applied_gain_and_costs_an_action() {
    let mut d = cards();
    d[0].kind = 6;
    fixture(
        d,
        serde_json::json!({"supports":{},"trainee":[],"fixed":{},"outings":{"1":{"intro":1,"unlock":2,"visits":[3,4,5,6,7]}},"events":{"3":[{"option":1,"branches":[{"values":[10,0,0,0,0,0,35,1,4,5],"hints":[],"conditions":[],"uncertain":false,"end":false}]}]}}),
        |c| {
            c.m[0].step = 2;
            c.hp = 40;
            let a = c
                .predict()
                .into_iter()
                .find(|a| a.kind == Kind::Visit(0))
                .unwrap();
            assert_eq!(a.results[0].0.hp, 35);
            c.apply(&a);
            assert_eq!(
                (c.hp, c.max, c.stats[0], c.sample.outings, c.m[0].step),
                (75, 104, 10, 1, 3)
            );
        },
    );
}

#[test]
fn undocumented_unlock_grants_no_reward_but_allows_visits() {
    let mut d = cards();
    d[0].kind = 5;
    fixture(
        d,
        serde_json::json!({"supports":{},"trainee":[],"fixed":{},"outings":{"1":{"intro":1,"visits":[3,4,5,6,7]}},"events":{}}),
        |c| {
            c.m[0].step = 1;
            let old = (c.hp, c.stats, c.m[0].bond);
            c.visit(0);
            assert_eq!((c.hp, c.stats, c.m[0].bond), old);
            assert_eq!(c.m[0].step, 2);
        },
    );
}

#[test]
fn energy_headroom_changes_event_choice_and_azuma_advances_only_one_level() {
    let mut d = cards();
    d[0].kind = 5;
    d[0].name = "吾妻".into();
    let branch = |energy, speed| serde_json::json!({"values":[speed,0,0,0,0,0,energy,0,0,0],"hints":[],"conditions":[],"uncertain":false,"end":false});
    fixture(
        d,
        serde_json::json!({"supports":{},"trainee":[],"fixed":{},"outings":{"1":{"intro":1,"visits":[3,4,5,6,7]}},"events":{"3":[{"option":1,"branches":[branch(35,0)]},{"option":2,"branches":[branch(0,30)]}]}}),
        |c| {
            c.m[0].step = 2;
            assert_eq!(c.visit_preview(0).unwrap().stats[0], 30);
            c.hp = 20;
            assert_eq!(c.visit_preview(0).unwrap().hp, 35);
            c.visit(0);
            assert_eq!(c.scenario.level, [2, 1, 1, 1, 1]);
            assert_eq!(c.hp, 55);
        },
    );
}
