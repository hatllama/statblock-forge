# SRD monster audit: report

December 2026, branch `claude/project-thread-73f6mw`. All 341 SRD 5.2 monsters in the Library, checked by `node tools/srd-audit.js`
(DOM-free; `--monster <name>` for one monster, `--json` for the table). Design notes: `docs/ai-v2.md` "SRD monster audit".

## What the audit checks

For every monster it splits the SRD text into its entries (traits, actions, bonus actions, reactions, legendary and lair actions) and
compares each with what the statblock reader made of it:

- each entry: played as an action, read as a trait (a rule the engine applies), named in the reader's notes as left out ("lost"),
  named as having no effect in a fight, or flavour;
- inside each entry it played: the conditions it gives, the damage types, Recharge and X/Day, healing, pushes and pulls, teleports,
  Hit Point maximum drain, swallowing, speed changes, Advantage/Disadvantage;
- the header: condition immunities, damage immunities, resistances and vulnerabilities, Fly/Swim/Climb/Burrow speeds, Hover,
  Darkvision/Blindsight/Tremorsense/Truesight, Legendary Resistance;
- spells in a Spellcasting entry or cast by an action that the spell data has no model for.

A monster is **fully modelled** when nothing it says is lost (an entry with no effect in a fight, such as Amphibious, does not count
as lost), **partially modelled** when at least one gap is left, **not modelled** when the reader made no action at all.

## Counts

Same audit, same yardstick, run on the code before this work (`main`) and after it:

| | Before | After |
|---|---|---|
| Fully modelled | 116 | 225 |
| Partially modelled | 223 | 115 |
| Not modelled | 2 | 1 |

The one monster still not modelled is the **Shrieker Fungus**: its one entry, Shriek (a loud noise when something comes near), is left
out. The **Seahorse**, the second before, now counts as full: it has no attack, Water Breathing is named as no effect in a fight, and
Bubble Dash is only a move.

## What was fixed (one commit each, in order of how many monsters it touched)

| # | Fix | Monsters |
|---|---|---|
| 1 | Condition immunities on the 2024 "Immunities Poison; Charmed, Exhaustion, Poisoned" line were lost after the ";". Now read; a creature immune to Grappled or Prone is never grabbed (statblock grabs, the party's Grapple) or knocked down (falls, shoves); the AI does not price a grab or a Prone on a foe known to be immune. | 75 |
| 2 | A spell cast by an action ("casts the Sleep spell, requiring no spell components…", "uses Spellcasting to cast Guiding Bolt (level 2 version)."). Menu spells with no fight effect are named as such. | 17 |
| 3 | Legendary actions that say "can't take this action again until the start of its next turn" are once between two of its turns. The Mummy Lord's Glare is read. | 29 |
| 4 | Traits and actions with no effect in a fight (restorations after death, breathing, mimicry, senses for things, 1-inch gaps, Shape-Shift with the same statistics, Siege Monster…) are named so by wording, with the reason. Illumination sheds its own light in dim or dark fights. | about 90 |
| 5 | Swim Speed: deep water is no longer difficult terrain for a swimmer. | 62 |
| 6 | 2024 damage auras ("each creature in a 10-foot Emanation originating from the elemental takes 5 (1d10) Fire damage") with their damage type. | 5 |
| 7 | A grab on a failed save (Constrict, Engulf, Whelm, Vortex, Quick Grapple), with the restraint while held. | 10 |
| 8 | Two-stage saves: Petrifying Gaze/Breath/Bite (Restrained, then Petrified), Sleep Breath (Incapacitated, then Unconscious, waking on damage), Paralyzing Breath (Incapacitated, then Paralyzed with its own repeats). They were played as the worse condition at once. The AI prices the second stage (`w.thenOn`). | 12 |
| 9 | Hit Point maximum drain (Life Drain, the vampires' Bite, the Clay Golem's Slam), and the vampires regain the Necrotic share. | 8 |
| 10 | Sunlight "Disadvantage on D20 Tests" (Shadow) is sunlight sensitivity; Running Water (vampires) has no effect in a fight. | 5 |

Checks: `npm test` passes after every fix (2913 checks at the start, 2935 now); the play hashes (open, learn, blind, no pre-fight
buffs) are identical to the baseline after every fix, so none of this moved the fights the hash set plays. AI comparison: see below.

## What is left (115 monsters partially modelled)

Grouped by kind, with the monsters each touches. The ones marked **big** need engine work beyond a wording rule; they are listed for
you to decide, not started.

### Movement the map does not have

- **Burrow** (21 monsters: Badger, Giant Badger, Ankheg, Bulette, Earth Elemental, Xorn, Remorhaz, Purple Worm, Tarrasque, the brass,
  white and blue dragons). **Big**: the board has no under-ground; a burrower would need a hidden layer (like a flier's altitude) with its
  own sight, reach and targeting rules. Tunneler (Ankheg, Purple Worm) goes with it.
- **Incorporeal Movement** (Specter, Will-o'-Wisp, Ghost, Wraith) and **Air Form / Water Form / Fire Form** (Air Elemental, Invisible
  Stalker, Water Elemental, Fire Elemental): moving through creatures and objects, or into a creature's space. **Big**: occupancy and
  wall rules would need a "passes through" mover and a body sharing a square.
- **Swarm** (7 swarms): a swarm occupies another creature's space and moves through gaps. **Big**, same occupancy work as above.
- **Leap** (Lamia, Bulette, Half-Dragon, Giant Ape, Hezrou), Aquatic Charge, Deadly Leap's push, Deathless Agility (a free Disengage or
  Dash), Agile (Deer, Rat: no opportunity attacks). Smaller: most are a move or a Disengage the engine has elsewhere (Cunning Action's
  Disengage, `ext.legWalk`); each needs its wording read.
- Speed riders inside an attack (7: Ocean Spear, Crush, Steam Breath, Scorching Sands, Freezing Burst): "its Speed decreases by 10 feet"
  variants the movement reader misses. Small.

### Spells with no model (31 monsters)

Shapechange (12: the metallic dragons, Couatl, Deva), Geas (4), Gaseous Form (4), Mind Spike (4, and the dragons' Mind Jolt / Mind
Invasion that cast it), Etherealness (3), Word of Recall, Teleport, Raise Dead, Resurrection, Wind Walk, Control Water, Mage Armor
(Mage, Archmage: a pre-fight cast for the party only today), Invisibility (Green Hag's), Cloaked Flight's "fly up to half its fly speed".
Mind Spike is a plain damage spell and would be the cheapest to add; the rest are out of the fight or need Shapechange's form choice.

### Traits and actions the reader leaves out (about 45 entries)

- Weakening Breath (4 gold dragons): Disadvantage on Strength D20 Tests and −1d6 to damage. Needs a "minus dice to damage" buff.
- Light Sensitivity (Cloaker): Disadvantage on attack rolls in Bright Light, not only sunlight (sunlight sensitivity would need a "bright" level).
- Coven Magic (3 hags), Split (Ochre Jelly, Black Pudding: a new creature on damage), Create Specter, Animate Trees: new creatures
  mid-fight from a statblock entry (the summon machinery exists for spells; **medium**).
- Corrosive Form (Gray Ooze, Black Pudding: damage to whoever hits it and its weapon), Barbed Hide, Reflective Carapace, Lightning
  Absorption, Freeze, Water Susceptibility, Aversion to Fire, Berserk and Bloodied Fury/Frenzy (Boar, Berserker, Flesh and Clay Golems),
  Evasion (Assassin), Reactive (Marilith), Blurred Form, Invisibility (Invisible Stalker), Vanish, Adhesive (Mimic), Reel (Ettercap,
  Roper), Hasten, Protection (Shield Guardian), Roar, Cacophony, Darkness Aura, Rust Monster's Antennae, Burst of Ingenuity,
  Aberrant Ground, Soul Bag, Confer Fire Resistance, Ignited Illumination, Shriek. Most are one wording each in the existing vocabulary
  (`ext.traits`, `TRAIT_PATTERNS`); a few (Berserk's random control, Reflective Carapace's bounce) need a new word.
- The Ancient Copper Dragon's "Spike" legendary action: the SRD text is broken (no damage line).

### Conditions and clauses still unread (about 20)

Thunderclap's Deafened (bronze dragons; the engine has no Deafened), Pit Fiend's Fear Aura (Frightened at the start of an enemy's turn,
immune after a success), Baleful Command's second condition (Frightened and Incapacitated: only the first is kept), the Chuul's
"Poisoned … while Poisoned it is Paralyzed" (read as Paralyzed, the right effect, the audit flags the Poisoned name), the poisoned bites
of the Homunculus and Pseudodragon (two-stage Poisoned then Unconscious, a long duration), Harpy's Luring Song (a pull), the Mummy Lord's
curse and Whirlwind of Sand, Arcane Prowl's teleport, Cloud of Insects' Disadvantage, swallow damage types (Giant Toad, Kraken),
Unsettling Visage's Recharge inside the Doppelganger's Multiattack, X/Day spells shared by name (Mage's and Archmage's Misty Step,
the Cultist Fanatic's Spiritual Weapon, the Aboleth's Dominate Mind).

## AI comparison

Full `node tests/ai-compare.js 200` table (same seeds), the `main` engine (`ENGINE=`) against the branch (`cmp-main.txt`, `cmp-branch.txt`).
Fix 10 landed after this run started, but it only changes how the reader reads wording and touches no engine code.

- **No row is worse beyond noise.** Every win rate that moved is in the B family (the harness's Adult Red Dragon). All of them moved toward
  the party, and many by more than 2 SE: B1 13.5 → 22.5 % (v2-), 20.0 → 33.0 % (v2+); B2 13.5 → 21.0; B3 43.5 → 55.0 (v2+);
  B4 58.5 → 70.0; B5 open 50.5 → 66.5, B5 learn 46.5 → 59.0; B7 13.5 → 22.5; B6 4.0 → 15.5 (v2-). B9 learn went 3.0 → 2.5, inside noise.
- **Cause: fix 3.** The parsed Adult Red Dragon's Commanding Presence and Fiery Rays legendary actions "can't be taken again until the start of
  its next turn". Before the fix it could take Fiery Rays three times between two of its turns. Check: the branch engine with only the `legOnce`
  bookkeeping switched off (`runs/srd-audit/nolo`) gives exactly main's numbers on B1 and B6. So this is the rule being played correctly,
  not an AI change. The dragon is now a little weaker, as it is in the book.
- Every other row is identical in win rate, rounds, deaths, damage and the boss columns. Only the ms column changes.
- Runtime: about the same (`hard-day` 191.0 ms a day on the branch against 193.6 on main; `goblins / ogres` 139.8 against 141.9).

## Files

- `tools/srd-audit.js`: the audit. `tools/build-srd.js --refit`: rewrites `fit`/`lost` in `data/srd-monsters.js` from its own text.
- `runs/srd-audit/before-audit.md`, `final-audit.md`: the full per-monster audit before and after (scratch, not committed).
- Tests: `tests/suite-roster.js`, section "SRD monster audit" (one check group per fix).
