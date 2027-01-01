# JP scenario 15 training calibration

The compressed JSON contains **15,360 distinct six-card decks** and their mean outcomes over 12 seeded native careers each. Synthetic inventories come from public JP data. No player inventory, parent, job or game log is used. Runs use three stars, awakening 5, no inherited factors and rating-oriented event preferences. Selector weights rotate through rating, Team Trials, default and the corresponding distance. These are simulator measurements with incomplete event coverage.

Each split covers all 32 combinations of four distances, four styles and two surfaces with a different trainee character for each combination. The fit has 360 decks per combination and validation has 120. A given character and unordered set of support IDs stay in one split regardless of outfit, position or limit break. Individual supports intentionally recur. Training includes all 1,585 supported card and LB combinations, with a median of 15 decks per combination and a minimum of three. Validation includes 1,570. The generator mixes broad random draws and analytically favored draws. Rare stages have greater uncertainty.

All seven support types and 448 type distributions are represented. Of 322 SSRs, 30080, 30081, 30276, 30290 and 30305 lack native outing support. They remain in analytical screening. The corpus contains no measurements for them.

## Reproduction

From mcp-server with installed dependencies, run the following commands.

```sh
node calibration/audit.mjs > /tmp/validation.json
node calibration/train.mjs
node --test test/calibration.mjs
```

To regenerate from the JP catalog and the matching installed native engine and data, run these first. Reuse an existing checkpoint directory only to resume the same generation.

```sh
work=$(mktemp -d)
node calibration/generate.mjs "$work"
node calibration/train.mjs "$work"
```

The source object records hashes and engine version. Each row gives the outfit, fold, distance, style, surface, policy, run count, starting seed and parallel arrays of support IDs, LB stages and types. Outputs are the mean projected Speed, Stamina, Power, Guts, Wit and gross SP, in that order. Seeds advance by one within each deck.

## Validation

Multi-output ridge regression adds card and card-stage effects to a baseline using type counts, pooled LB thresholds and policy. Held-out root mean square errors use deck means in each outcome's units. Lower is better.

| Outcome | Baseline | Model |
|---|---:|---:|
| Speed | 154.87 | 110.01 |
| Stamina | 125.03 | 100.84 |
| Power | 115.36 | 89.57 |
| Guts | 100.02 | 72.33 |
| Wit | 111.05 | 86.77 |
| Gross SP | 558.29 | 310.19 |

Of 192 context and outcome comparisons, 191 improved. Long/End/dirt Wit regressed from 128.80 to 133.86. Each validation context has one trainee, so character effects and context effects cannot be separated. The shared regression has no explicit trainee, style or surface terms. The setup-specific screen and fresh career simulations handle those differences. These errors measure simulated training outcomes only. They do not establish purchased skill value, rating rank, race wins or performance in the actual game.
