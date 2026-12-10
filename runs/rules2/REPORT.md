# Rules backlog, group 2 (December 2026)

Branch `claude/project-thread-8svh00-rules2`, off main 6b83ed7 (after the lair job, `runs/lair/REPORT.md`). Commits: 102ade5 (Reduce),
e8004a0 (legendary walk that provokes), d44546a (multiclass Hit Dice), 8ca13f0 (`?v=` bump, CLAUDE.md), 6ae68f0 (the lair job's report).
Design in `docs/ai-v2.md` "Rules backlog, group 2" (written before the code). All three items were done; none was skipped.

## 1. Reduce on a foe
2024 text checked against the reference entry (`docs/spells-2024.json`: saves con/str) and the 2024 wording (Con save for an unwilling
target; a size smaller, Disadvantage on Strength checks and saves, 1d4 less damage with its weapons and Unarmed Strikes, not below 1).
- **Rule.** `makeUnit` adds a `Reduce` option beside every Enlarge/Reduce (`reduceActs`, `base.js`): a debuff on a foe, Con save at the
  caster's spell DC (`spellStats`), the same spell (slot, concentration). Saved creatures with the Enlarge flag get it too (Zaki's party file
  included); an innate Enlarge with its own daily uses does not (a copy would have uses of its own). `addBuff` on a failed save: `strDis`
  (Strength saves and the escape check with Disadvantage), `-1d4` attack damage through `rollBuffDamage` with a floor of 1 on a hit, and the body
  a size smaller (`sizeGrow(u, -1)`; back when the spell or the fight ends, as Enlarge). Simplified: every attack roll counts as a reduced weapon.
- **AI term.** `v2ReduceValue`: 2.5 × its attacks a turn (`kSwings`) × `spell.reduceHit` (0.6), at most its attack-roll DPR (`kDpr` ×
  `kRollShare`), × `w.ctlRound` × `spell.reduce` (1); in `v2Control` × the chance the save fails, in `v2Holding` while held.
- **Results.** Tests (`suite-boss` "Reduce on a foe"): the option exists at the right DC, a Large Ogre becomes Medium (1×1), Disadvantage on
  Strength saves (~0.09 of d20s at 15+), a 1-damage hit stays 1, the spell's end restores Large. `scripts/reduce.js` (the class Wizard given
  Enlarge/Reduce and a slot, 100 days each, the three days of the Enlarge job): Reduce is never cast, Enlarge 0 / 0.09 / 0.05 a day, party win
  identical to main (100 / 29 / 97). Against an Ogre the term is worth ~0.75 a round (one swing, 1.5 damage a round kept off), far below a
  2nd-level damage spell; that is the spell's real worth against few-attack foes, so no weight was raised. It would show against a
  many-attack foe.

## 2. A legendary walk that provokes
- **Rule.** Pattern `legendary-walk` ("The X moves up to half its speed.", no "without provoking"): `ext.teleport` = the feet (so every place
  that leaves hops to the boss planner leaves it too) plus `ext.walk`. `legendary()` walks the planned path with `moveAlong` (opportunity
  attacks, zones, hazards as any walk). The open-mode `kTeleport` no longer counts it as a teleport.
- **AI.** `bossHop` with `ext.walk` takes the squares the walk reaches (`reachMap` with that budget) and adds the opportunity attacks on each
  path (`ctx.danger.oa(path)` × `w.oa`, as `v2TurnInner` prices its walks). No new weight. Below the boss tier, legendary hops are not picked
  (as before; `choose` leaves teleports out).
- **Results.** No statblock in the Library (341 SRD 5.2) or `tests/statblocks` reads differently (`pdump.js`, main vs branch): the wording is
  2014-only. Tests: the parser reads "Stride. The vampire moves up to half its speed." as a 15-ft walk; `bossHop` plans a walkable path; a
  walk away from a Fighter draws its opportunity attack. `scripts/walk.js` (a CR 11 2014-style brute with Stride, 60 fights): Stride used
  0.02 a fight (`bossHop` prices safety only, like the hop: a melee brute rarely gains by walking off), party win unchanged.

## 3. Multiclass Hit Dice
- **Rule.** The sheet reader writes `ext.hitDice.pool = [{ die, count }]` when it reads more than one known class (Fighter 3 / Wizard 2 →
  3d10 + 2d6; `die`/`count` stay the largest die and the total for older readers). `hitDiceOf` gives `u.hd.pool` (largest first);
  `shortRestHp` spends the largest die left first and logs "(3d10 + 2d6)"; a long rest gives half the total back, largest dice first (`hdBack`).
  A single class has no pool and plays as before.
- **Tests** (`suite-boss`, the short-rest section): pool built, all five spent when badly hurt, one d10 when 3 down, long rest returns the
  d10s first, the sheet reader's pool for a typed multiclass sheet.

## Evidence
- `npm test`: 2896/2896 (step 1), 2899/2899 (step 2), 2905/2905 (step 3); smoke test 116/116 after the bump.
- Play hashes (default, open, learn, blind, PREFIGHT=0) after every step: 0 of 48 lines moved (`s1/`, `s2/`, `s3/` vs `baseline/`).
- Full ai-compare table, 200 runs, same seeds, against main's (`runs/lair/table-new`, the same code as main 6b83ed7): **1106 rows, all
  identical** (`cmp.txt`; no fixture or scenario creature has Enlarge, a provoking legendary walk or a multiclass sheet).
- Runtime: `node tests/play-hash.js` twice each, main 13.1 s / 12.7 s, branch 12.9 s / 12.9 s. (The table's ms columns are not comparable:
  main's ran beside another table, this one alone.)

## Notes
- One slip against the job rules: in step 1 I ran `sed -i` with an empty script on `tests/suite-boss.js` by mistake. It changed nothing
  (the commit's diff is only the Edit-tool lines); every source change was made with Edit/Write.
- The lair job's report is committed here, since its branch had been merged before it was written.
