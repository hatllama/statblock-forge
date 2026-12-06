# Phase 15: character levels 11-20 (December 2026)

Asked: "finish up all the levels that haven't been implemented yet", read as Phase 15 of the plan: every 2024 class and PHB subclass feature a
level 11-20 character uses in a fight, the 6th-9th level spells, the capstones and the Epic Boons; anything unbounded marked unplayable with a
reason. Branch `claude/project-thread-rj7fv1`, one commit per step. Design and rules per step: `docs/ai-v2.md` "Phase 15". Rules were checked
against the 2024 text (dnd2024.wikidot.com), not memory.

## What changed, by step
1. Fighter Indomitable; a "Class Features:" line is read as a feature list; features already played are listed so; twelve level-20 sheets
   (`tests/sheets/high/`, one per class).
2. Mystic Arcanum: a warlock's 6th-9th level spells once a long rest each (`ext.freeCast` pools), priced by v2 at the pool's level.
3. Rogue: Devious Strikes (Knock Out, Obscure), Elusive, Stroke of Luck, Death Strike.
4. Ranger: Favored Enemy's free Hunter's Marks, Relentless Hunter, Precise Hunter, Foe Slayer, Nature's Veil, Feral Senses, Superior Hunter's Defense.
5. Monk: Deflect Energy, Disciplined Survivor, Perfect Focus, Superior Defense, Quivering Palm.
6. Cleric and Druid: Blessed Strikes and Elemental Fury options, Divine Intervention, Sear Undead, Life Domain healing (Disciple of Life,
   Blessed Healer, Supreme Healing), Avatar of Battle, Moonlight Step, Lunar Form, Beast Spells, Archdruid.
7. Wizard, Sorcerer, Bard: Spell Mastery (at will), Signature Spells, Evoker (Potent Cantrip, Sculpt Spells, Empowered Evocation,
   Overchannel), Arcane Apotheosis, Elemental Affinity, Dragon Wings, Dragon Companion, Superior Inspiration, Valor (Combat Inspiration,
   Battle Magic), Boon of Spell Recall.
8. Barbarian: Brutal Strike (Hamstring Blow), Persistent Rage, Indomitable Might, Mindless Rage, Retaliation, Intimidating Presence, Boon of
   Irresistible Offense.
9. Paladin and Fighter: Abjure Foes, Restoring Touch, the four capstones (Avenging Angel, Holy Nimbus, Living Legend, Elder Champion; one AI
   term `v2CapValue`, weight `w.capstone`), Relentless Avenger, Soul of Vengeance, Undying Sentinel, Studied Attacks, Heroic Warrior,
   Survivor, Relentless, Eldritch Strike, Boon of Combat Prowess.
10. Meteor Swarm's four spheres (`ext.areaCount`, `areaMulti`), the Epic Boons (Truesight, Recovery, Fortitude, Speed, Skill), Wholeness of
   Body, the `L20` ai-compare scenario.

Not modelled, each with its reason on the sheet's feature list: unbounded or out-of-fight effects (Wish, Storm of Vengeance, Greater Divine
Intervention, Clockwork Cavalcade and the rest in `SpellUnmodelled`), and features with no engine shape yet (Glorious Defense, Boon of Fate,
Dimensional Travel, Night Spirit, Energy Resistance, Tactical Mind/Shift/Master, Weapon Mastery without properties on the sheet, and others).

## Coverage
`node tools/feature-coverage.js` (tables in `coverage-before.md` and `coverage-after.md`):

| Sheets | Before | After |
|---|---|---|
| Twelve level-20 sheets (`tests/sheets/high`) | modelled 81, counted 11, not modelled 131 | modelled 152, counted 17, not modelled 50 |
| 24 held-out level 5 and 10 sheets | modelled 130, counted 19, not modelled 72 | modelled 145, counted 19, not modelled 57 |

Every "not modelled" row on the level-20 sheets now says why (a test checks it).

## Checks
- `npm test`: 2674/2674 at step 10 (2642 at step 8; each step's own checks in `tests/suite-phase15.js`, part `phase15`, 122 checks).
- Play hashes: default, open, blind, learn and `PREFIGHT=0` identical to main at every step (the built-in party is level 5, so none of
  this reaches it).
- Runtime: `node tests/play-hash.js` 10.3 s on main and on the branch (two runs each, within 1%).

## The ai-compare table (200 runs, same seeds, main vs the branch)
`runs/phase15/baseline/ac` (main) against `runs/phase15/branch/ac`, compared with `runs/phase15/cmp.js`: 1056 rows, 1037 identical, 9 new
(the `L20` scenario), 10 moved, none by more than 2 SE. All 10 are FEAT3 and FEAT4 rows (largest: FEAT4 learn plain 64.0 → 56.5, 2 SE = 9.8;
FEAT3 open features 25.0 → 29.0). Cause, from `runs/phase15/featdiff.js` (the FEAT parties as each version reads them,
`feat-base.txt` / `feat-branch.txt`):
- Maelis (Life Cleric 5) now has Disciple of Life (Life Domain 3, step 6), in both arms: her healing spells heal 2 + the slot level more.
- The 'plain' arm replaces the feature lines with "Features: Extra Attack" so that nothing in the catalog applies. Since step 1 that line is
  read as the full feature list, so the plain Barbarian loses Danger Sense and the plain Rogue Cunning Action and Uncanny Dodge, which main
  still gave it by level. The plain arm is now as plain as it says.

`L20` (new, `node tests/ai-compare.js 200 '^L20'`), the twelve level-20 sheets in three parties of four against a Lich and an Adult Red
Dragon: `runs/phase15/branch/ac/I-L.txt`.
