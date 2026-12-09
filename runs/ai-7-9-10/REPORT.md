# Scan findings 7, 9 and 10 (December 2026)

Branch `claude/project-thread-87lqzc`, off `main` at 24076f3. Design and full numbers: `docs/ai-v2.md` "Scan findings 7, 9 and 10".
Every table here is `tests/ai-compare.js`, 200 runs a row on the same seeds unless it says 600.

## Outcome

| Step | Commit | Ships | Evidence |
|---|---|---|---|
| 7. Slow, Fear, Web, Haste | fe3b2bb | on | wins flat on every SPELL row; casts still rare (the Wizard's Fireball and Hypnotic Pattern are better picks); table: 1 row worse beyond 2 SE of 1088 |
| 9. Which ally is worth protecting | 04434f6, 410a1dc | **off** (`w.worthHp` 0) | measured worse: the undead TIER day about 5 points lower for the party at 600 runs, no win gained anywhere |
| 10. LR to keep concentration | fbccc6f | on (boss tier) | new LRC scenario, open: party win 92.5 → 87.5 (the boss better); no boss, Sevrin or tier row worse |

`npm test` 2829 → 2832 checks, all green (28.7 s idle). Play hashes on the final code equal step 7's in all five sets (default, open,
blind, learn, no pre-fight buffs); step 7 moved learn on 6 of 48 lines (fixture regenerated in its commit).

## Step 7: Slow, Fear, Web and Haste

Why they were never or rarely cast (diagnosed per term): an area debuff's targets were all scored bare, so it lost the exposure value
(our extra hits on a foe that is Restrained, Paralyzed…) a single-target debuff has; Slow was priced at a flat half of a quarter of the
foe's damage whatever its number of attacks, its −2 AC as 3 points; Haste's extra swing was not weighed by the threat factor every other
damage option carries.

Terms: `v2AreaExpose` (`w.areaExpose`), `kSwings` (Slow takes all attacks but one; `spell.slowSwings` the prior), the AC drop through
`v2Expose`, Haste's swing × the threat of the foes in reach (`spell.hasteThreat`).

- SPELL rows: no win moves beyond noise (SPELL7 mages and ghouls 27.5 → 32.0 ± 3.3). Casts a day stay low: Haste 0.23 → 0.15, Slow 0 → 0.04,
  Fear 0 → 0.07, Web 0 → 0.03. The level-5 Wizard also holds Fireball and Hypnotic Pattern; those are the better picks most turns.
- Area control went up where no bigger area exists. Faithwalker now Entangles the Young Red Dragon (200 fights, learn: win 92.5 → 93.0,
  damage taken 183 → 166).
- Whole table against the baseline: 87 rows moved, 1 worse beyond 2 SE, 1 better. The worse row is S3 (harness Adult Red Dragon) in blind:
  76.3 → 71.2 at 600 runs (2 SE), open 89.0 → 86.2, learn 78.3 → 81.5. The cause is `areaExpose` (with it at 0 the rows return to the
  baseline exactly): Entangle on the dragon. The mean over the three modes is inside noise, so the step stays on.
- Fear: the 2024 spell makes the target Dash away each turn; the engine models only Frightened, so the AI rightly values it low. That is
  a rules gap (follow-up below), not an AI one.
- Tests kept on what they check: the breath-aim test runs the party with `areaExpose` 0 (a Restrained dragon cannot line up its breath);
  the zone-spells test takes Entangle from the Ranger; the Entangle guard counts the bandit opener only.

## Step 9: worth per hit point (built, left off)

`v2WorthMap` (what each of our creatures' going down costs, its kit round, a life, its revive duty, its concentration, per max HP, over the
side's mean) and `v2GuardOf` (a foe's threat × the mean worth of those it reaches) feed `kDprW`, `v2Control`'s denial and the draw in
`v2Danger`. Weights `w.worthHp` / `worthCap` / `worthConc`.

What it measured:
- The finding's premise does not hold under the measure. On RC3 the Cleric's worth per hit point is the lowest (0.68, against Tacitus
  1.25 and the Fighter 1.06), because her round is smaller than Tacitus's on the same HP.
- Harness: RC3 +2 (noise), BAN10 within a point, Mixed hard day damage taken 199 → 171, C-Zaki's hard day 110 → 124, no win moved.
- Whole table against step 7: 636 rows moved (both sides play it), 6 worse beyond 2 SE, 1 better. All 6 are the TIER undead and beast days.
- At 600 runs the undead day is about 5 points worse for the party in most arms. With only the party playing it, it is still about 2 worse.

Following the rule that a step measured worse ships off with its cause, `worthHp` is 0 and play equals step 7. What it would need: a
worth that sees what a healer's drop costs her side (the heals not cast), and a reason the undead day loses.

## Step 10: Legendary Resistance to keep concentration

The concentration save now passes its damager (`sopt.from`, read only by the weighed LR). `bossLR` prices the spell it would lose as
`v2Holding` on the boss's own context × `boss.lrConc` (0 in the base, 1 for the boss tier). The use is logged "… to keep concentration
on <spell>".

- No SRD 5.2 monster holds concentration with Legendary Resistance, as the reader builds them (their spells are innate, with no
  concentration). Today this matters for Sevrin and for homebrew bosses.
- LRC (a Mage given LR 3/Day and Hold Person / Hypnotic Pattern for its Fireball and Cone of Cold, 2 Ogres, vs Fighter, Rogue, Cleric,
  Wizard): open 92.5 → 87.5 (the boss keeps its spell 0.46 times a fight); learn 98.0 → 97.5; blind 98.5 → 98.5.
- The weight is flat from 0.5 to 4.
- BOSS, SEV, LRC and TIER rows on the final code against step 7: 2 of 156 rows moved, none beyond 2 SE.
- A boss test: it spends a use on a failed concentration save while holding Hold Person; at `lrConc` 0 the spell drops.

## Follow-ups

- Fear's 2024 rule (Dash away on each turn) is not in the engine: a rules pass.
- Luck points on concentration saves: the same stakes gap as finding 10, on the party side; not done here.
- Worth per hit point, as above: a healer's worth that counts the heals a drop costs, and the undead-day loss explained, before it is
  turned on.
- No SRD monster concentrates: innate spells like Fly or Invisibility carry no concentration flag. Reading it would make step 10 matter
  for SRD casters.

## Files

`baseline/`, `s7/`, `s9/`, `fin/`: tables (`ac/`), hashes, npm output. `t9/`: the TIER 600-run checks. `s3/`: the S3 600-run checks.
Scratch scripts: `probe9.js`, `probe10.js`, `t2*.js`, `t3*.js`, `queue.js`, `cmp.js`.
