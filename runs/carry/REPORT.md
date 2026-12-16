# Does a day carry state from fight to fight? (carry-state-audit)

**Result: I could not reproduce "the party starts every fight at full HP and resources" in the War Table simulator. The simulator carries state. The Forge's quick odds ("bottom calculator") does start every fight fresh, by design.**

## Simulator (War Table)
- `runDay` (`js/engine/day.js`) builds the party once and plays every fight with the same units. `resetFightState` clears only per-fight things (buffs, reaction, 1/fight uses); HP, slots and per-rest uses stay until a rest.
- Replay (`startReplay`), the odds run (`runOdds`, worker) and `watchFrom` all call `runDay` on the whole day, so they carry too.
- Checked three ways: Node (starter day, default party and Zaki's party file), and in the real page (`buildDayObject()` + `WarTable.simOpts(0)`, then "Play one fight" on fight 2). Fight 2 started with Bard 35/43, Cleric 28/43 and spent slots, matching fight 1's end.
- New guard test (`tests/suite-days.js`, part `daysopen`): across 12 seeded days, every member's HP at the first recorded frame of fight k equals their HP at the end of fight k-1 (216 of 216), and later fights start with someone hurt. It passes; it would fail if a fight rebuilt the party.

## Calculator (Forge quick odds, `runQuickOdds` in `js/forge.js`)
- Passes `only: ei` and empties every other encounter, so it plays one fight against a fresh, fully rested party. The panel says so ("against a fresh, fully rested party"). It does not model what earlier fights cost.
- That is a feature gap, not a regression. A "carry the day up to this fight" option would be a change of behaviour; not done here.

## Likely explanations for what Zaki saw (unconfirmed)
- Fights that cost little (Fighter/Rogue often end at full HP).
- Looking at the calculator's per-fight numbers, which are single-fight by design.
- A day file with "Rest before it: long" on encounters (a long rest refills everything).
Needs a concrete example (day file, seed) if it still looks wrong.

## Notes
- No engine or script change, so play hashes cannot move; `npm test` 3403/3403.
- I made the branch with `git checkout -b` before noticing the no-checkout rule; no other git state was touched.
