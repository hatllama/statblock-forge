# Party file update: `parties/zaki-party-level-5.json` (2026-12-04)

Brought up to Phases 8-14. The file as it was is `parties/zaki-party-level-5.json.bak` (to load it in the Forge, rename a copy to `.json`).

## How
- Niko, Tacitus and Eldar: their sheets in `tests/sheets/` read again with the current reader; only new or changed things taken over.
- Kraax: the sample D&D Beyond sheet is level 4, so it was read with the level set to 5 and only the new fields taken.
- Juniper and Faithwalker: no sample sheet. Their spells were rebuilt with the current reader and changed only where effects or rules numbers differ.
- `apply.js` (run from the repo root) lists every change; it edits the data file only, from the `.bak`. Source edits were made by hand.
- Names, HP, AC, saves, to-hit, DCs, existing actions, gear, notes about hand choices and the encounters are unchanged.

## What changed
Everyone: `grappleDC` (Grapple and Shove) and `hitDice`.

| Member | Changes |
| --- | --- |
| Faithwalker | Thorn Whip pulls 10 ft; Entangle is a 20-ft square (was 10-ft sphere); **Wild Shape** added (2 uses, War Table only) |
| Kraax | Fury of the Small now modelled (3 uses, +3 damage); darkvision 60; feature list and notes |
| Tacitus | **Cunning Strike: Trip and Poison on the Rapier**; advantage on saves vs charmed; feature list and notes |
| Niko | Eldritch Blast pushes (Repelling Blast); Armor of Agathys is a bonus action; Hex can move; new spells Lesser Restoration, Daylight, Hunger of Hadar; off-hand thrown dagger |
| Juniper | Hex can move; Mind Sliver -1d4 save rider; Dissonant Whispers forces flight; Hideous Laughter knocks Prone; Sorcerous Burst explodes; **Chill Touch is melee (5 ft) and 2d10** (was 120 ft, 2d8); Phantasmal Force `dpr` 2d8 (was 4d8, War Table already used 2d8); new spells Invisibility, Hunger of Hadar; the "no rules yet" note removed |
| Eldar | New spells Expeditious Retreat, Invisibility; darkvision 60; advantage on saves vs charmed; feature list and notes |

Song of Rest, the shared Channel Divinity pool and Metamagic apply to nobody in this party (no Bard or Sorcerer; one Cleric level has no Channel Divinity).

## Choices to check
- Tacitus's Pressurized Flame Squirter stays out of the actions (removed by hand earlier as limited-use). The reader would add it at will.
- Faithwalker had no Wild Shape before. Wrath of the Sea does not spend from the same uses (in 2024 it does): it is still at will.
- Juniper and Faithwalker have no feature list, and Juniper's species senses are unknown, so none were added.
- Add darkvision to Juniper or Faithwalker if they have it.

## Outside the party file
- `js/forge-format.js`: the save-file check refused the sheet reader's own Wild Shape action ("no actual effect"). `ext.shape` now counts; `?v=` bumped.
- `tests/smoke.js`: the party file must pass `checkRealSchema`. `tests/suite-boss.js`: the "no hitDice" check removes the dice itself.

## Found, not fixed
- The sheet reader misses darkvision from D&D Beyond JSON (Kraax) and from Eldar's "Passive: DARKVISION 60 ft" line. Both added in the file.
- The reader still reads the Squirter as an at-will attack and its second mode is not modelled (already in the roadmap).

## Checks
- `checkRealSchema`: passes before and after. Trait validation: no warnings.
- `npm test`: 2412/2412.
- Hard day, 600 runs: cleared 97.7% before, 98.7% after; any death 2.0% to 1.3%. Near the ceiling, so it says little beyond "nothing broke".
- In 40 recorded days Wild Shape, Fury of the Small, Hunger of Hadar and Daylight appear; Cunning Strike, the off-hand dagger and Lesser Restoration never do.
- `tests/ai-compare.js` scenarios that use this party will give different numbers than the ones recorded in `docs/ai-v2.md`; the tables were not rerun.
