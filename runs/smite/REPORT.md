# Divine Smite audit

Bug (Zaki): "there's a glitch with divine smite" (no details).

## Wrong, and fixed
1. **No free cast.** 2024 Paladin's Smite (level 2) casts Divine Smite once per Long Rest without a slot. It did not exist.
   Now `ext.freeCast` names a pool (`Paladin's Smite`, 1, long rest); written for the built-in Paladin and sheet imports. It does not
   count as the turn's spell slot. The AI prices it with `w.smiteFree` (0.5 of a slot's base, 0 in the last fight).
   Text checked in the 2024 SRD features file (5e-bits/5e-database).
2. **5d8 cap.** That is the 2014 feature. The 2024 spell (`docs/spells-2024.json`) adds 1d8 per slot level with no cap, so a
   5th-level slot is 6d8. The task note said "max 5d8"; the repo's spell reference was followed. To undo: `SMITE_DEF.max` in `base.js`.
3. **Regeneration.** A smite's radiant damage did not stop a Regeneration that radiant damage stops.
4. **Companion command** (small, multiclass only): a bonus-action command given after the action left the smite still allowed. Not
   covered by its own test.

## Checked and right
`runs/smite/probe.js`, built-in Paladin, 200 three-fight days before the change: 495 smites, every one on a melee hit, each took one slot,
no turn spent two bonus actions, levels 1 and 2 both used. By code and tests: no smite on a miss, on a ranged weapon or off its own turn;
dice doubled on a crit; extra die against fiends and undead; radiant resistance and immunity applied to the smite's part only;
one spell slot a turn. Searing, Wrathful and the other smites share the same path and the one bonus action.

After: 616 smites in the same 200 days, the free use taken in all 200.

## Not fixed
- **Thrown weapons on imported sheets** (handaxe, spear, javelin, dagger, trident from D&D Beyond or Foundry) are read as ranged
  attacks at their throwing range, so they never smite, even from 5 ft. This is the sheet reader's weapon model and affects more than smite.
- Counterspell cannot answer a smite.
- No smite on an opportunity attack (correct: no bonus action off your turn).
- Paladins imported or saved before this change need re-importing to get the free cast. The saved built-in Paladin updates itself (party v25).

## Checks
- `npm test` 2528/2528 (six new checks in `tests/suite-downed.js`); runtime unchanged (23.7 s before, 23.4 s after).
- Play hashes: all moved, because every hash day has the Paladin. With the free cast and its pool stripped from the party as it loads
  (`runs/smite/hash-nofree.js`), all five modes match the baseline exactly. `tests/fixtures/hashes-learn.txt` regenerated.
- AI table, 200 runs, same seeds, against the main table from the concentration job (`runs/conc-save/new`): 1047 rows, 992 win cells
  identical, 26 up, 29 down, mean of the changed +0.34 points. No row down beyond 1.5 SE, none up beyond 2 SE.
