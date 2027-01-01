# Extensive simulator calibration

**Goal** Measure at least 10,000 distinct six-card combinations and 100,000 fresh JP scenario 15 careers. Keep the whole SSR screen and independent confirmation.

**Architecture** Generate seeded synthetic decks from public catalog data and the native simulator, split by character and unordered support IDs, train a reusable training-output model and add its predictions to the objective-specific pilot regression. Keep final scores independent. Record counts, baselines and error.

**Stack** Node, TypeScript, Rust career engine and existing release gates.

1. Exercise duplicate, leakage, insufficient coverage and stale provenance cases before implementing the corpus generator and validation.
2. Run the full corpus. Check all distances, styles, both surfaces, support roles, limit breaks, distinct characters and an entirely unseen validation set.
3. Ship only a compact validated model and audit metadata. Bind it to the JP catalog, event model and simulator data. Keep local-only fallback and replay compatibility.
4. Test integration, stage and check package, verify live private plugin and job evidence. Keep private profiles out of generation.
