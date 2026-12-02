# Phase 0 report: measuring the gap list

Branch `phase0-gap-measure` (merged to local main only if clean; never pushed). Plan under test: `runs/plan/PLAN.md`.
No engine, parser, sheet-reader or data file was changed; the four new files are all under `tools/`, so play hashes cannot move.

## What was built

| File | What it does | Output (regenerate with the command) |
|---|---|---|
| `tools/phb-spells.js` | The 2024 PHB spell list as a table: name, level, school, classes, a combat tag (damage / control / buff / heal / summon / movement / utility) | (data) |
| `tools/spell-coverage.js` | Which PHB spells the engine models, by level, school and class, and which repo statblocks and sheets list each | `node tools/spell-coverage.js` -> `runs/phase0/spell-coverage.md` |
| `tools/parser-notes.js` | Runs the parser over every shipped statblock and the sheet reader over every sample sheet, buckets the "not modelled" notes, ranks what is dropped; also counts which mechanics the statblock text mentions | `node tools/parser-notes.js` -> `runs/phase0/parser-notes.md` |
| `tools/verify-day.js` | Plays two whole days (Zaki's party, the 12 class builds), three knowledge modes, open and walled maps, and checks every fight | `node tools/verify-day.js 8` -> `runs/phase0/verify-day.md` |
| `tools/load-sources.js` | Shared loader (vm, no DOM) for the three scripts above | (library) |

All are plain Node, DOM-free, read-only. Each takes under 30 seconds except `verify-day.js` (80 s at 8 seeds).

## Caveats first

- **The PHB list is hand-written from memory**, not from a data file (no network clone was used). Names, levels and schools are reliable; class lists and the combat tags are approximate; 44 spells from other books that the 2024 PHB may not reprint are marked `other` and kept out of the counts. Treat "402 spells" as roughly right, and the per-class columns as a ranking, not a ledger.
- **The sample is small and chosen.** 47 SRD 5.2 monsters (picked to play well), 30 fixture statblocks (many are Zaki's homebrew), 19 sample sheets (6 are real character sheets with feature lists). Counts of "1" are one creature. The numbers rank gaps; they do not size them.
- A note is only as good as the parser's honesty: a feature the parser silently misreads, or reads with a wrong number, does not appear.

## 1. Spell coverage (PHB 2024 vs the engine)

**130 of 402 PHB spells are modelled (32%); counting only spells that do something in a fight (excluding utility), 130 of 309 (42%).** Full tables: `runs/phase0/spell-coverage.md`.

| Spell level | Combat-relevant | Modelled | | By what it does | Spells | Modelled |
|---|---|---|---|---|---|---|
| Cantrip | 32 | 66% | | damage | 104 | 68% |
| 1 | 50 | 58% | | control | 82 | 33% |
| 2 | 44 | 36% | | summon | 24 | 33% |
| 3 | 41 | 37% | | heal | 21 | 29% |
| 4 | 31 | 45% | | buff | 51 | 25% |
| 5 | 35 | 31% | | movement | 27 | 11% |
| 6-9 | 76 | 29% | | utility | 93 | 0% (fine) |

By class, combat-relevant spells of levels 0-5 modelled: Warlock 57%, Sorcerer 56%, Wizard 53%, Cleric 43%, Bard 43%, Druid 35%, **Paladin 29%, Ranger 25%**. The half-casters and the Druid are the thinnest.

Spells that **repo content lists and the engine lacks**, by how many sources list them (SRD monsters, fixtures, sample sheets, built-in party):

| Spell | Sources | Where | Matters in a fight? |
|---|---|---|---|
| Light, Mage Hand, Detect Magic, Prestidigitation, Thaumaturgy, Message, Minor Illusion, Disguise Self, Identify, Detect Thoughts, Scrying, Druidcraft, Unseen Servant | 2-7 each | most casters | No: utility. A "no combat effect" mark is the right answer; the parser's skip note already says so |
| **Invisibility** | 4 | SRD Mage, SRD Lich, Adult Blue Dragon fixture, Eldar's sheet | Yes. Needs the sight model (Phase 10) |
| **Fly** | 2 | Mage (SRD and 2014 fixture) | Yes (a mover, a flying caster) |
| **Spiritual Weapon** | 3 | SRD Cultist Fanatic (bonus action dropped), Cult Fanatic fixture, Lich-innate fixture | Yes, and **a data-only fix**: the party builds have it but `spell-data.js` and CUSTOM do not, so a monster that casts it loses it |
| **Dispel Magic** | 2 | SRD Priest (menu), SRD Lich | Yes |
| **Lesser Restoration** | 2 | SRD Priest (menu), Niko's sheet | Yes (cures a condition) |
| **Find Familiar** | 2 | Eldar's and Niko's sheets | Yes: a familiar Helps (Help is not modelled) |
| Hunger of Hadar, Daylight, Pass without Trace, Longstrider, Expeditious Retreat, Feather Fall, Elementalism, Animate Dead, Power Word Kill | 1 each | Niko, Tacitus, Eldar, Kraax, the Lich | Mixed: Hunger of Hadar and Daylight are zone / light spells; Animate Dead and Power Word Kill are Lich-only |

**Nothing in the repo lists Haste, Polymorph, Sleep, Heroism, Spike Growth, Sleet Storm or any of the plan's other "confirmed absent" spells.** The plan's call that Haste is a top-five level-3 spell is a fact about the game, not about this corpus; this corpus has no demand for it.

## 2. What the parser and sheet reader drop (`runs/phase0/parser-notes.md`)

96 subjects (47 SRD monsters, 30 fixtures, 19 sample sheets), 238 notes. **44 subjects (46%) lose at least one feature**, and 44 lose something other than a utility spell or sheet bookkeeping.

By frequency (subjects that lose it):

| Dropped | Subjects | What it is |
|---|---|---|
| **Multiattack "replace one attack with X"** | 8 | Werewolf (Bite), Wight and Ash Wight (Life Drain), Gladiator (Shield Bash), Chimera (Fire Breath), Adult Red / Young Red / Adult Blue dragons (Scorching Ray / Shatter in the routine). Only the plain attack routine is modelled; the replacement stays a separate action |
| Utility spells (Light, Mage Hand, Detect Magic, Prestidigitation, Thaumaturgy) | 4-7 each | No combat effect |
| **Sunlight Sensitivity** | 4 | SRD Kobold Warrior, Wight, Wraith, Ash Wight fixture: disadvantage in sunlight. Needs light (Phase 10) |
| Invisibility / Fly (spells) | 4 / 2 | see section 1 |
| Species and class bookkeeping on sheets (Fey Ancestry, Keen Senses, Trance, Elven Lineage, Little Giant, Mountain Born, Primal Path, Spirit Shield) | 2 each | Fey Ancestry needs Charmed; Mountain Born is a cold resistance; the rest are not fight rules |
| Actions the parser finds "nothing to model": Create Specter, Shape-Shift (Werewolf), Deathless Agility, Slow (Stone Golem), Redirect Attack (Goblin Boss), Spiritual Weapon, Replay, Detect (legendary) | 1 each | Shape-change and summon-like actions are the big ones |
| Traits not modelled: Air Form, Evasion, Multiple Heads and Reactive Heads (Hydra), Loathsome Limbs (Troll), Running Water, Stake to the Heart, Sunlight (Vampire Spawn), Spirit Jar (Lich), Incorporeal Movement (Wraith) | 1 each | Mostly one-creature traits |
| **Sheet features, one sheet each:** Cunning Strike (Poison, Trip, Withdraw), Weapon Mastery, Frenzy, Ancestral Protectors, Pact of the Chain, Eldritch Invocations (other than the two read), Fey Touched, Magic Initiate, Alert, Fury of the Small, Uncanny Metabolism, Magical Cunning, Mask of Many Faces | 1 each | **All 6 real character sheets with a feature list lose at least one fight-relevant feature** (Tacitus: Cunning Strike, mastery; Niko: Chain familiar, invocations, Fey Touched; Eldar: Magic Initiate, Fey Ancestry; Kraax: two; both Barbarians: Frenzy or Ancestral Protectors, Spirit Shield) |

What the statblock text itself demands (47 SRD + 30 fixtures; Immunities lines excluded): Darkvision as a sense 45, Prone 13, Blindsight / Tremorsense / Truesight 12, Fly speed 12, Legendary Actions 12, Legendary Resistance 11, Climb 8, Frightened 7, Poisoned 7, Pack Tactics 7, Opportunity-attack wording 7, Restrained 6, Teleport 6. **Only 5 statblocks have a light or darkness *rule*** (sunlight, dim light, darkness) and only 4 mention Invisibility; shape-change 2; **mounts 0; Help-like effects 0; Grapple 3; Charmed 2; Exhaustion 3; Deafened 0; burrow 1; swim 3.**

## 3. Verify pass

- `npm test`: **1682 of 1682 pass** (3 min 53 s), learn-hash replay included, before and after my commits.
- `node tools/verify-day.js 8`: two days (Zaki's six-person party vs goblins, wolves after a short rest, ogres with a priest and a gladiator, an adult red dragon; the twelve class builds vs a troll, hill giant, mage crew, then a lich and two wraiths) x open / learn / blind x open and walled maps x 8 seeds = 96 days. **No exceptions, every fight ended, no hit points out of range, no dead unit with hit points, no `undefined`/`NaN` in any event line.** The adult dragon beats the level-5 party every time (win rate 75% = the first three fights won), which is plausible. No stalemates over 60 rounds.
- **The plan's "(verify)" items:**

| Item | Result |
|---|---|
| Two-weapon / light bonus attack | **Absent.** The sheet reader reads the mastery name Nick but drops it; no code makes an off-hand attack |
| Sentinel, Polearm Master, Mage Slayer | **Absent** (no match in `js/engine/`, the sheet reader or the builds) |
| Hiding in v2 | **Exists** (`hideA`, a `hide` option, `hideAfter` in `ai-v2-turn.js`) but **never fired**: 0 hide events in 48 fights against Bandits+Assassin and goblins (24 open, 24 walled), with a Rogue in the party. It needs cover-breaking squares the test maps rarely give; the Rogue's Cunning Action Hide is effectively dead in play |
| Jumping | **Absent.** The `jump` mode in v2 is a teleport (Misty Step); there is no jump distance rule |
| Poisoned | **Works as disadvantage on attack rolls** (`DIS_SELF`), set by spell riders (Ray of Sickness); the other Poisoned effects (ability checks) do not matter in a fight |
| Multiclass spell slots | **Done** for full and half casters (caster-level sum into the PHB table); two limits: a third-caster (Eldritch Knight, Arcane Trickster) is read only as a single class, and Hit Dice use the main class's die |
| Charmed, Frightened (no moving closer), Exhaustion, Deafened | **Absent as rules**: Charmed and Exhaustion do not appear in the engine outside the vocabulary list; Frightened is only disadvantage on attacks |
| `darkvision`, `swim`, `burrow` | Absent anywhere in the engine (blindsight exists, and is the only sense) |

## 4. What matters most in practice, ranked

Ranked by (how much of the repo's real content it affects) x (how much a fight changes), not by effort.

1. **Zaki's own sheets lose features on every one of the six real character sheets** (Cunning Strike, Weapon Mastery beyond Vex/Slow/Push, Frenzy, Spirit Shield and Ancestral Protectors, Pact of the Chain, Fey Touched, Magic Initiate, Fey Ancestry, Fury of the Small). This is the most-measured, most-repeated gap, and it is entirely parser / sheet-reader work with no new engine surface (plus Charmed for Fey Ancestry). It sits in PLAN Phases 8 and 9.
2. **Spiritual Weapon and the other party-only spells**: one `spell-data.js` entry fixes monsters that cast it (3 statblocks) with no engine change. Same for Dispel Magic, Lesser Restoration, Hunger of Hadar, Find Familiar, Pass without Trace, Longstrider, Daylight: all listed by actual sheets or SRD monsters.
3. **Multiattack swaps** (8 of 77 statblocks, including the dragons and the Wight): the dropped part is a small DPR change on most (a Scorching Ray for a Rend) and a real effect on Life Drain and Fire Breath. Parser job, Sonnet.
4. **Sight and light** (Invisibility 4 sources, Fly 2, Sunlight Sensitivity 4, Hide never fires, darkvision on 45 statblocks as a sense). Real but narrower than the plan implies: 5 of 77 statblocks have a light rule. Big, risky, Opus.
5. **Conditions as rules** (Frightened movement, Charmed attacks, Exhaustion): the monsters in the repo barely use them (7 / 2 / 3 mentions); they come in through PC spells and species traits, which is the same demand as item 1.
6. **Shape-change** (Wild Shape, Polymorph, Werewolf Shape-Shift, Lich Spirit Jar): 2 statblocks and one dropped action each; the plan's "H for Druid tables" holds only if Zaki's party has a Moon Druid (the built-in Druid, Faithwalker, uses Starry Form).
7. **Maneuvers, Help, mounts** (Phase 11): no monster mentions Help or a mount; Grapple 3; the only Help demand is the two sheets with Find Familiar. Cannot be measured from statblocks; stays a design call.
8. **Spell breadth to level 5 for classes not at the table**: the 130/402 figure is the right denominator for Phase 12, but nothing in the repo lists Haste, Polymorph, Sleep, Heroism or the zone spells.

## 5. Does it change the PLAN.md phase order?

Yes, in three small ways; the big structure (8, 9, AI track, 10, 11, 12, 13, 14) survives.

1. **Pull the sheet-feature slice of Phase 9 forward, next to Phase 8.** The plan puts "class features that need no new engine surface" (Cunning Strike, masteries, Frenzy, Pact of the Chain, Magic Initiate, Fey Ancestry) after the conditions work. The measurement says it is the single most repeated gap for Zaki's real table, it needs only Sonnet-level parser and sheet-reader work, and only Fey Ancestry needs Phase 8's Charmed. Do it as Phase 9a straight after Phase 8, before the Opus-design parts of Phase 9 (GWM term, reactions).
2. **Split Phase 12 and run its data half first.** "Spells in existing shapes" needs only `spell-data.js` entries and tests: it can run in parallel with Phase 8 (disjoint files, one engine owner rule untouched), starting with the spells repo content lists (Spiritual Weapon to the spell data, Dispel Magic, Lesser Restoration, Hunger of Hadar, Daylight, Pass without Trace, Longstrider, Find Familiar once Help exists) and then Paladin and Ranger (29% and 25%, the thinnest classes).
3. **Make Phase 10 earn its slot.** Its demand in the repo is narrower than the plan says (5 of 77 statblocks have a light rule; 4 mention Invisibility), and Hide never fires today, so the Rogue's hide loop is already a dead feature. Before scoping it, spend one cheap job on a scripted check (a Rogue on a map with cover, a Wight in sunlight) to size what it changes; keep it after the cheaper items above. Phases 11 and 13 keep their places; nothing here argues for or against them.

Not found to change: Phase 8's own list is right (Charmed, Frightened, Exhaustion, Prone sources, Incapacitated concentration, mastery); the Multiattack swap and the legendary-move parser items from section J belong in it.

## Re-run

```
node tools/spell-coverage.js > runs/phase0/spell-coverage.md
node tools/parser-notes.js   > runs/phase0/parser-notes.md
node tools/verify-day.js 8   > runs/phase0/verify-day.md
```
