# Preset maps (branch `claude/project-thread-mfzrrc`)

Six presets, picked from the War Table's Map tab ("Preset map") or the Forge encounter page ("Map"):

| id | name | what is on it |
|---|---|---|
| open | Open field | nothing |
| corridor | Corridor | 30-ft hall between walls, two crate stacks (cover) |
| pillars | Pillared hall | 10-ft pillars down the middle (20-ft gaps) and along the flanks |
| forest | Forest | trunks (walls), undergrowth (difficult), logs (cover) |
| chasm | Bridge over a chasm | 20-ft deep drop with one 20-ft bridge |
| dungeon | Dungeon rooms | two walled chambers, a 20-ft doorway, tables (cover) |

## How it works
- `data/maps.js` is plain data: rectangles over the existing terrain model (`wall` / `difficult` / `cover` / height),
  counted from the map's centre, so each preset fits 20x14, 24x16 and 30x20. No new model and **no engine changes**.
- Picking one replaces that encounter's terrain, sets the starting distance to 30 ft and puts everyone back on their
  starting squares. A hand-painted map is only replaced after a confirm. Painting over a preset shows "Painted by hand".
- Maps are **not saved in day files** (they never were): they live in the War Table's browser storage, per encounter
  number. The day format is unchanged.

## Checks
- `npm test`: 1608/1608 (baseline 1398/1398). New: every preset on every size (valid cells, nobody starts in a wall or
  the chasm, party west of the foes, every body up to Huge has a way across, short fights end with no wall steps), and
  the two pickers and the confirm in the smoke test.
- Play hashes, five modes: compared with `runs/maps/baseline/` (see "Final checks" below).
- Browser: each preset drawn, both pickers used, a fight replayed on the chasm; no console errors.

## How the AI does (`ai-check.txt`, `ai-check-hard.txt`; default party, 24x16, 60 seeds)
- No fight stalled on any map. Turns with no action stay in the open field's range (0-6%).
- Win rates move little. The one close matchup (2 young red dragons, SE about 6) reads open 37, corridor 27, pillars 32,
  forest 45, chasm 42, dungeon 38.
- Chasm: creatures sometimes climb down into it and up the other side instead of using the bridge, and some fall
  (1-4% of turns start in it). Legal under the existing climbing rules, but it can look odd in a replay.

## Final checks
- Play hashes in all five modes (default, open, blind, learn, no pre-fight) are identical to the baseline.
- `npm test` took 145-147 s against a 170 s baseline.
- `main` had not moved since the branch was cut, so there was nothing to merge into the branch first.

## Limits (not changed here)
- Layouts are keyed by encounter number, so moving, duplicating or deleting an encounter does not move its map. This
  was already so for painted maps; it is easier to notice now that the encounter page names the map.
- Changing the map size clears every encounter's map (as before).
- A starting distance dragged down to about 10 ft on the chasm can start creatures down in it, as on any painted map.
- Preset fights were checked with parties and groups up to about 25 bodies; much larger groups are untested.
