# Sevrin Vauquelin and the lair toggle (branch `claude/project-thread-w43gwa`)

Sevrin is the test case: every mechanic is read from what a statblock says, so the next creature written the same way needs no code.
Design: `docs/custom-mechanics.md` D (rules and wording), `docs/ai-v2.md` "Sevrin Vauquelin" (AI terms and results).

## What works now
- **Engram Siphon**: a DC 19 Wisdom save, 6d10 psychic, half on a success. The forget / hold rider and **Replay** are not modelled (Zaki's call).
  **Multiattack** is Engram Siphon twice: two separate saves, each its own roll and target it can see (the same one again when alone).
- **Legendary Resistance** 3/day (as before).
- **Rabbit Hop** (5/day): a bonus-action 25-ft jump, no opportunity attacks; the legendary "uses Rabbit Hop" shares the 5 uses.
- **Spellcasting**: all combat spells, including Counterspell, Shield, Slow, Confusion, Synaptic Static, Mental Prison, Forcecage, Feeblemind
  (the last four new in the spell list). Utility spells are skipped with a note.
- **Regression Field** (3/day, bonus, concentration, 1 minute): natural 1s and 20s on attacks, checks and saves count as 10 for everyone within
  30 ft of him, himself included.
- **Legendary**: Mind Sliver (the cantrip, 3d6), Rabbit Hop, Precedent (Wisdom save or the target's next d20 is its previous one).
- **Lair** (on initiative 20, losing ties; not the same one two rounds in a row): Misremembered Footing (selective 60 ft, Wis save: no reactions,
  half speed until the start of its next turn), Flattened Room (everyone else's natural 20s on attacks count as 10 until the next initiative 20),
  Stale Memory (Int save or the target's concentration spell is lost; only concentrating creatures are targets).
- **Lair toggle**: per encounter, `lairActions: false` in the day format. Forge encounter page "Lair actions" checkbox (shown when a monster
  has lair actions), War Table setup line checkbox; `checkRealSchema` refuses a non-boolean. Default on (as before).

## General pieces added (reusable by wording)
d20 fields (`ext.rollField`, patterns `roll-field`, `roll-field-all`), roll replacement (`ext.rollEcho`), concentration on features (`ext.conc`
from "(…, Concentration, up to 1 minute)"), "X uses Y" / "X casts Z" references with shared limited uses, "See Y above", "As a bonus action, …"
traits, `bonus-hop` pattern and legendary hops, save riders (`endConc`/`targetIf`, `noSpells`), `saveFull`, `separate` save routines,
`speedMult` and next-turn durations on save effects, selective "of its choice" areas, `areaInfo` reads "centred on himself".

## Rules fixed on the way (they move existing fights, never a hash day except Counterspell)
1. **Counterspell for monsters** (Zaki chose A): every monster that lists it has it (SRD Mage, Lich; 2014 Mage and Osric fixtures).
   The play hashes of the three Mage days moved (casters vs goblins/ogres/mage, both medium-days, every mode); `tests/fixtures/hashes-learn.txt`
   regenerated. Nothing else in the hash days moved (checked open, learn, blind, default, PREFIGHT=0 after every commit).
2. **Lair actions on initiative 20** (were at the top of the round), **one-round lair effects last until the next initiative 20**, **no repeat
   is exact** (was a 50 % recharge roll). No hash day has lair actions.
3. Extra targets of a multi-target save need sight (a general bug found by the Sevrin wall test; no hash moved).
4. Parse changes on older fixtures (all checked with a full parse snapshot of every SRD monster and test statblock): selective areas on three
   dragon-style Frightful Presences, Osric's Gilded Weight (speed × 0.5, until the end of its next turn), Elparin's Cite Precedent (until the end
   of its next turn).

## Harness (200 runs, same seeds)
SEV (party win, lower = stronger Sevrin): as written 60.5 / 52.5 / 43.5 % (open / learn / blind), plain 76.5 / 68.5 / 52.0, AI terms off
70.5 / 59.5 / 45.0, no lair 67.0 / 63.5 / 47.0. Precedent is never chosen (two Mind Slivers are worth more by its own term); legendary hops
almost never. BOSS/TIER against main: casters with Counterspell stronger (TIER casters open 66.5 → 52.0), Osric weaker (40.0 → 48.5 open boss)
because his lair no longer acts before the party in round 1 (isolated with an engine copy). Tables: `runs/sevrin/harness/`.

## Checks
`npm test` 1359 → 1398 checks, all pass (new section "Sevrin Vauquelin…" in tests/run.js, one smoke check). Runtime: the timing harness is within
1 % of main (188 vs 188 ms, 144 vs 144 ms per day). Safari-safe syntax, engine DOM-free, `?v=` bumped on every changed script.

## Left for later
Engram Siphon's forget/hold and Replay (by request); Precedent is never worth it in these fights (a term, not a veto, so it stays); Stale Memory
only targets concentration (a non-concentration spell has nothing left to lose on the War Table); Mental Prison's 10d10 for leaving and
Forcecage's teleport-out are not modelled; hit riders and conditioned save effects keep the old −15 ft / "1 round" readings (changing them would
move SRD play); `tools/build-party.js` would pick up Counterspell from the spell list if rerun.
