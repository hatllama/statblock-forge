# Strike, then step back: report

Branch `claude/project-thread-qc5jwb`. Design: docs/ai-v2.md "Strike, then step back".

## What was built

- **Rules.** A v2 plan may carry a second leg after the action (`back = { x, y, how, val }`), walked by `stepBack` in `encounter.js`:
  - `'dis'` takes the bonus-action Disengage (Cunning Action, Nimble Escape, `ext.bonusDisengage`), so the bonus action is spent that turn;
  - `'free'` is Flyby: no opportunity attacks for a flier's walk or its rise and drop;
  - `'walk'` is a plain walk that leaves no foe's reach.
- **Flyby** is now read by the parser (`ext.flyby`). Seven SRD monsters go from "partial" to "full": Owl, Flying Snake, Giant Owl, Pteranodon, Giant Wasp, Hippogriff and Gargoyle.
- **AI.** Each act option gets a twin that steps back. It is worth `w.stepBack` (or `w.stepWalk`) × the risk saved between the square it acts from and the best end square in reach (`v2BackField`). The area-spacing part of that saving counts at `w.stepArea`.
- **Harness.** The STEP family has six days, with arms `on`, `back`, `off`, `party` and `foes`. `AI_SET_PARTY` and `AI_SET_FOES` patch one side's weights.

## Shipped weights

`stepBack` 1, `stepWalk` 0 (built and off), `stepArea` 0.5.

## How the weights were found

With both weights at 1, the full table showed 22 rows worse than main beyond 2 SE and 35 better (mean +0.26). Splitting the arms (party only, foes only, no plain walk) found two causes.

1. **The plain walk (`stepWalk`).** It caused almost every worse row.
   - Monsters' archers kited out of reach and lost the damage they would have done: H1, H4, A8, K6, META1, TIER's cunning pack and VOC's absorb rows.
   - The party's own walks away cost L20C (−15.5), F2 (−11.5) and FEAT4 (−8).
   - The cause is that the danger reading is binary per foe: inside its move + reach or not. A walk that ends just past one foe's reach is counted as safe, while the turn it costs is real.
   - With `stepWalk` at 0, every one of these rows went back to main, except RC5.
2. **RC5 open, 83% → 68%.** Zaki's rogue Tacitus stabbed the dragon, then spent his bonus Disengage on a single 5-ft step that never left the dragon's reach (about one per day).
   - The traced gain was all area spacing: the breath cone's estimate fell from 25.7 to 5.1 for one diagonal step away from his allies.
   - `w.stepArea` counts that part at a fraction. At 0, RC5 won 166/200; at 0.5 it won 167/200; at 1 it won 136/200.
   - 0.5 was kept, so a creature that really gets clear of a breath still values it.

## Results with the shipped weights

**STEP family** (200 runs; party win %, arms `on` vs `off`):

| Day | open on / off | learn on / off | blind on / off |
|---|---|---|---|
| STEP1 goblins (Nimble Escape) | 9.5 / 10.0 | 43.5 / 41.5 | 59.5 / 60.0 |
| STEP2 martials vs zombies | 30.0 / 33.5 | 24.0 / 22.5 | 10.0 / 9.5 |
| STEP3 Flyby fliers | 71.0 / 84.5 | 56.0 / 65.0 | 66.0 / 73.0 |
| STEP4 goblins in the dungeon | 36.0 / 37.0 | 47.5 / 52.0 | 49.5 / 50.0 |
| STEP5 panthers (Nimble Escape, speed 50) | 75.5 / 89.0 | 70.0 / 86.0 | 70.5 / 90.0 |
| STEP6 scouts and bandits | 44.0 / 44.0 | 82.0 / 82.0 | 87.0 / 87.0 |

- **The party's own step backs are level.** STEP1, 2, 4 and 6 are within noise.
- **The monsters that can hit and run now do, and they are harder for it.**
  - In STEP3 Flyby wasps and pteranodons lose the party 7 to 13 points.
  - In STEP5 fast panthers with Nimble Escape lose it 14 to 20.
  - This is the feature working as intended: these creatures' statblocks are written for it.
  - In STEP3, Flyby as a rule alone (the `back` arm, earlier run) costs the party 5 to 15.

**Full table:** all 1106 rows were compared with main (`runs/movement/table-new`, 200 runs, the same seeds). The mean difference is −0.03 points. No row is worse beyond 2 SE and none is better. Details are in `runs/stepback/cmp-final.txt`.

**Learn play hashes:** one line of 48 differs from main (default party vs hard-day). The fixture was regenerated in step 4.

**Runtime:** `KNOW=learn node tests/play-hash.js` takes 17.6 s on the branch and 17.6 s on main (two runs each). It was +7.8% with both weights at 1.
The full table took 4566 s here and 3204 s on main. Most of the difference is the six new STEP days and the machine's load, not the turn.

**Tests:** `npm test` passes 2913/2913.

## Not done (in docs/ai-roadmap.md)

- A plain walk out of reach that pays (needs a danger reading in which a foe that chases pays its own price).
- Cunning Action's Dash after the action.
- Cunning Strike's Withdraw.
- A move between the attacks of one Multiattack.

## Commits

- 71e5089 design
- ae2cd87 rules and AI
- 16532ca STEP harness
- 30fdf2a learn fixture, ?v=, notes
- d07a5ac the final weights (`stepWalk` 0, `stepArea` 0.5), the per-side `AI_SET`, the fixture
