# The last unplayable spells

Branch `claude/project-thread-gd2w3y`, merged into local `main` (not pushed). Design and build notes: `docs/ai-v2.md` "The last spells".

The list that said "not playable" (`SpellUnmodelled`) had 50 spells. 19 now play on the War Table. The other 31 stay unplayable, and each one has a new reason that says what the table would need and what to do instead. The 97 "no combat effect" spells were not touched. The Phase 13/14 gaps are closed too: True Polymorph, Shapechange, Animal Shapes, Blade Barrier's cover and Vow of Enmity.

## Evidence

| Check | Result |
|---|---|
| `npm test` | 2512/2512 (new part `lastspells`, 92 checks) |
| `node tools/spell-check.js` | 0 unexplained differences with `docs/spells-2024.json` (two kept with a reason: Alter Self's attack, Plant Growth's area) |
| Play hashes (default, `KNOW=open`, `blind`, `learn`, `PREFIGHT=0`) | the same as before the work, after every step (`runs/spells-rest/s1`…`s5`, `final`) |
| `node tests/ai-compare.js 10` | every outcome column the same in all 97 rows as the baseline; no row worse |
| Runtime (`node tests/play-hash.js`, same machine and load) | `main` 14.8 s, branch 15.1 s (+2%) |

Nothing moved because the built-in party and the SRD monsters have none of these spells. Zaki's party file lists Pass without Trace as "not in its spell list"; reloading that party from the sheet now gives it to them.

## Per spell

| Spell | Now | How (or why not) |
|---|---|---|
| Foresight | modelled | cast in the morning on one creature: Advantage on attacks and saves, attacks against it at Disadvantage, until a long rest |
| Heroes' Feast | modelled | cast in the morning: +2d10 max HP, immune to Frightened and Poisoned, poison resistance, for the day |
| Mind Blank | modelled | cast in the morning: psychic immunity, Charmed immunity |
| Regenerate | modelled | cast at a short rest (`restHeals`): 4d8 + 15 HP. Goodberry now heals at a short rest too |
| Shapechange | modelled | the caster becomes a form, keeping its spells and Int/Wis/Cha. The form's HP act as temporary HP |
| Animal Shapes | modelled | allies become beasts of CR 4 or lower (no Huge or Gargantuan). Each one can leave the form as a bonus action |
| True Polymorph | modelled | a foe made into an object: removed from the fight. Its concentration ends |
| Alter Self | modelled | Natural Weapons: a 1d6 spell-attack weapon while concentration holds |
| Find Familiar | modelled | a ritual Owl made before the day. It is commanded free |
| Animate Dead | modelled | Skeletons made before the day, kept for the day. One bonus action commands all of them |
| Create Undead | modelled | three Ghouls made before the day, the same way |
| Simulacrum | modelled | a half-HP copy of the caster, made before the day and kept for the run |
| Silence | modelled | a 20-ft zone: no spells with a Verbal component inside it, and no Thunder damage |
| Globe of Invulnerability | modelled | spells of level 5 or lower cast from outside do not reach the creatures inside |
| Plant Growth | modelled | ground that costs 4 ft per foot, which leaves out the caster's side |
| Jump | modelled | +20 ft of speed, cast as a bonus action |
| Spider Climb | modelled | a Climb Speed equal to its Speed while concentration holds. Heights cost it nothing extra |
| Pass without Trace | modelled | +10 to Hide for its side within 30 ft (the chance and the DC) |
| Time Stop | modelled | 1d4 + 1 turns in a row with everyone else's reactions held. The first action that reaches another creature ends it |
| Blade Barrier (gap) | modelled | three-quarters cover through the wall |
| Vow of Enmity (gap) | modelled | Vengeance Paladin, uses Channel Divinity: Advantage against one foe within 30 ft. The vow moves free when that foe drops |
| Phantom Steed | unplayable | 1-minute casting, a horse that cannot attack: give the rider a mount ("Rides") if it matters |
| Planar Ally | unplayable | 10-minute casting and a bargain: add the creature the DM picks as a companion |
| Glyph of Warding | unplayable | 1-hour casting, a trap set before the fight: put it on the map as a hazard |
| Symbol | unplayable | 1-minute casting, a trap with eight DM-picked effects |
| Contingency | unplayable | 10-minute casting, and a trigger the caster words as free text |
| Magic Circle | unplayable | 1-minute casting, a barrier against creature types |
| Gaseous Form | unplayable | the creature cannot attack or cast: it is an escape, and the table does not play escapes |
| Arcane Gate, Teleport, Demiplane, Etherealness, Word of Recall, Transport via Plants | unplayable | they leave the fight or the place; there is no second map |
| Gate | unplayable | it calls a creature the DM names: add that creature to the encounter |
| Wind Walk | unplayable | 1-minute casting |
| Antilife Shell | unplayable | movement blocked by creature type is not a rule here |
| Antimagic Field | unplayable | the table cannot switch magic off square by square |
| Prismatic Wall | unplayable | seven layers, each with its own save and effect, broken one at a time |
| Control Water | unplayable | needs a body of water; paint difficult terrain for a flood |
| Move Earth | unplayable | 2 hours of reshaping: paint the result on the map |
| Mirage Arcane | unplayable | 10-minute casting: paint the terrain on the map |
| Geas, Planar Binding, Forbiddance, Guards and Wards, Magic Jar, Antipathy/Sympathy, Imprisonment, Tsunami | unplayable | each has a casting time of a minute or more, longer than a fight |
| Wish | unplayable | open-ended: give the caster the spell it would copy instead |
| Storm of Vengeance | unplayable | a 300-ft storm whose effect changes every round, larger than the map |

## Things to know

- The AI rarely casts some of the new spells, and in these cases that is what the costs say. A level-5 Wizard never spends its one 9th-level slot on Time Stop: the spell is worth about 27 against a slot cost of about 137. A Ranger's own attack is worth more than an action spent on Pass without Trace. The tests check what the AI thinks these spells are worth, not whether it casts them.
- During Time Stop the AI does not save its turns for one last strike. Its first attack ends the spell.
- Vow of Enmity starts on the Paladin's first turn that has a foe within 30 ft, as a passive. The rules say it starts with the Attack action, so this start is slightly early.
