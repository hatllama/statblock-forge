# Concentration kept after a made save

Bug (Zaki): "concentration is being kept even when the target saves".

## Which reading was fixed
The caster's side: a caster stayed concentrating on a spell that affected nobody. It happened in three places:
every target saved when the spell was cast; the target shook it off on a repeat save; the target saved out of it on damage.
The other reading (a target keeping its own concentration after saving against a damaging spell) is not a bug: that
check happens on damage taken, whatever the creature saved against, and is unchanged.

Strictly, the rules let such a spell's duration run on. Ending concentration is free and nothing is lost, so the engine ends it.

## Fix
`Sim.prototype.concIdle` (`js/engine/core.js`) ends concentration when the spell holds nothing: no buff, zone, d20 field,
Witch Bolt arc, or creature held away, changed or summoned. Kept for spells re-used on later turns (`ext.sustain`) and ones
that open other actions (`ext.grantsBuff`). Called after a cast, a cancelled action, a smite's rider, a repeat save, a save
on damage, and damage waking a creature. The fight log says "takes no hold: concentration ends".
Also ends an empty concentration after Hypnotic Pattern's targets are woken by damage.
Not changed: a held creature that dies still leaves its buff, and the concentration, as before.

## Checks
- New test section in `tests/suite-rules2.js` (five of its checks failed before the fix). `npm test` 2522/2522.
- Play hashes: moved on purpose (default 12, open 12, blind 8, learn 25, no pre-fight 15 diff lines). With `concIdle` switched
  off, all five modes match the baseline exactly, so every move comes from this fix. In the hash days it fired only for
  Hypnotic Pattern and Hold Person. `tests/fixtures/hashes-learn.txt` regenerated.
- Runtime: unchanged (test run 38 s before and after; scenario group times within 1%).

## AI comparison (200 runs, same seeds; old = concIdle off)
1047 rows, a spell was let go in 584. Win rate unchanged in 833 cells, up in 112, down in 102; mean change +0.10 points.
Up beyond 2 SE: the B5 / K3 / K5 learn fight (34 to 44.5%; the same fight in several rows).
Down by 2 SE, one row: K8 blind (Bard against a dragon), 37.5 to 28.0%.
Rerun at 600 runs: 39.8 to 35.3 ± 2.0 (1.6 SE); on the 400 new seeds alone about 41 to 39. Open went 61.2 to 59.5,
learn 52.5 to 54.5. Cause: mostly chance in the first 200 seeds (an empty spell no longer rolls concentration saves, so
every later die in the fight differs). A small real cost in blind mode can't be ruled out. A likely mechanism, not tested:
the dragon used to spend attacks breaking the Bard's empty concentration, and now picks other targets.
No weight or AI term was changed.

Files: `runs/conc-save/{old,new}/`, `cmp.js`, `k8-*-600.txt` (not committed).
