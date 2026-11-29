# AI v2 scoring for the vocab2 custom mechanics: scope plan (branch `vocab2-ai`)

Baseline (main d833217): `npm test` 1308/1308 checks; the five hash sets (default, KNOW=open|learn|blind, PREFIGHT=0) in
`runs/vocab2-ai/baseline/`; `tests/ai-compare.js 200` with KNOW=open|learn|blind in `baseline/compare-*.txt`.

## Ground rules for every term
- **One unit.** Each term is v2Value points: expected HP (damage dealt, damage taken, HP given back) × the same factors the scoring around it
  uses (`(1 + tDpr / dprScale) × w.damage` for damage to a foe, `safety` for damage to itself, `w.ctlRound`/`w.control` for a condition).
- **Weights** in a new `AI_BASE.vocab` block (one per term). All zero = today's play exactly; that is the "off" arm of every harness row.
- **Gates.** Every term runs only when a creature on the board has `u.traits` (null for everyone else) or `this.tNear` is set, so play with
  no trait holder does not move: the five hash sets and `tests/fixtures/hashes-learn.txt` must stay identical (no hash day has a trait holder;
  checked: no class build, no PARTY_PLAYERS member and no member of Zaki's party has `ext.traits`).
- **Knowledge (rule 4).** A new accessor `kTraits(u, t, when)`: the traits of t that u's side knows. Its own side and open mode: all of them.
  Blind: the ones it has **seen fire this fight** (`t.tSeen`: a trait that fired and did something the table can see: damage, healing, an
  absorbed hit, a stop, a redirect, a mark, a condition, a push, a flag/form, a recharge, advantage or disadvantage; a bare `+N` to a roll is
  not seen). Learn: also the ones seen on that kind of creature earlier today (`kind().traits`). Nothing in the blind priors (SIZE_PRIOR and the
  rest) changes. A creature reads its own marks (they are announced) in every mode.

## Scored (one commit each, docs/ai-v2.md first, tests + harness rows)

| # | Mechanic | Side | Term |
|---|---|---|---|
| 0 | knowledge | both | `kTraits`, `t.tSeen`, the learn memory; the absorbed hit is now something the party has seen (it used to teach nothing in learn) |
| 1 | absorption (C7) | attacker | `expected` leaves out the share a known `absorb` takes (and `reduce` per hit); the HP it gives back costs `w.damage`-scaled points (`vocab.absorb`) on the target and on every creature an area catches. A monster's area catching an absorbing ally: the heal counts for it (`vocab.absorbAlly`). This is the Wizard's Fireball into Fire Absorption. |
| 2 | retaliation (C3) | attacker | per square: expected hits × the known retaliation's damage to itself (save, own resistances), × safety (`vocab.retaliate`); `within` read from the square, so a reach weapon at 10 ft or a ranged option wins when it is close in value |
| 3 | phases (C1) | attacker | a known, unspent revive (`afterDamaged` + `hpBelow: 0` + heal) makes a kill only a phase change: the kill term × (1 − `vocab.revive`), and the HP it gets back counts in the fight's length (`ctx.rounds`) |
| 4 | movement triggers (C6) | mover | a walk into a known `foeEnters` stop: chance it is stopped (its own save) × what the square it would stop on loses against the square it wanted (`vocab.enter`); `foeEnters` damage priced as incoming (`vocab.enterDmg`). Holder: a charge (`onHit` + `moved`) counted on squares the walk makes it true (`vocab.charge`) |
| 5 | interposing (C5) | attacker + guard | attacker: the first hit's share a known guard takes moves its value from the target to the guard (`vocab.guard`); guard: squares within its reach of an ally that is about to be hit are worth the hits it can take for it (`vocab.guardPos`) |
| 6 | auras (C2) | both | rolls: an attack-roll option from a square inside a known `nearAttack` aura is scaled by the hit chance it gives (advantage, disadvantage, +N: allies come into the Hobgoblin Captain's aura, foes weigh a foe's disadvantage aura) (`vocab.aura`); a damage aura on `nearTurnStart` is incoming damage on the squares it covers (`vocab.auraDmg`); a known `nearSave` bonus on a foe's allies goes into the save estimate (`vocab.auraSave`); the holder values squares that keep allies in reach of its aura (`vocab.auraAlly`) |
| 7 | marks and stacks (C4) | holder + marked | holder: hitting a creature with marks near a `marked` threshold is worth the chance a hit sets the trait off × what it does (`vocab.mark`); marked side: the holder is worth more to kill while it has marks near the threshold on our creatures (`vocab.markBreak`). Nothing in the vocabulary lets the marked side clear marks itself, so "breaking" them means killing or avoiding the holder. |
| 8 | target effects (C9) | holder | an `onHit`/`onDamaged` condition, push or damage on the other creature is worth its chance × its effect value (the same `effectValue`/`v2Expose` the riders use) (`vocab.hitFx`); a push has no square model here: only its damage-free worth `w.control × kDpr / 4` when the pushed foe is in melee |
| 9 | distance conditions (C10) | holder | a `beforeAction` advantage behind `noAllyWithin`/`allyWithin`/`foeWithin`/`noFoeWithin` is read at each square (Lone Furnace) (`vocab.roll`, shared with auras) |

## Skipped, and why
- **Conditional recharges (C8)**: nothing to price. No tier holds a recharge ability back (`boss.recharge` is 0 in every profile, Boss tuning), so
  a breath that comes back sooner changes no choice the AI makes now; and "on a critical hit" cannot be planned without lookahead.
- **A phase's `use` (Core Blast at once on revive)** for the attacker's spacing: needs a forecast of the turn the revive happens (lookahead).
- **Pushes on a square model** and **foe-side distance conditions** (keeping a holder's allies near it is the holder's side's choice).
- **Light** is not in the vocabulary (no light model).
- **A boss that knows its own revive plays bolder**: no sound measure without lookahead (how hard to push before the second life); left.

## Checks
- Per commit: `npm test`; the five hash sets against the baseline (must match: no hash day has a trait holder); a "vocab" section in
  `tests/run.js` with unit checks per term (a Fireball into absorption is worth less than the same Fireball on a plain twin, etc.).
- Harness: a `VOC` family in `tests/ai-compare.js` (`node tests/ai-compare.js 200 '^VOC'`), arms **on** (the weights) and **off** (all
  vocab weights 0 = the old play), modes open / learn / blind, same seeds. The Ashen Warden (with the pasted Cinder Brand) and two Goblin
  Warriors against the default party; plus one small scenario per mechanic. Metrics: HP absorbed, retaliation damage taken, stops, redirects,
  marks set off, attacks with advantage. Any row worse than 2 SE gets a written cause. Malenia: reported, not tuned.
- Runtime: `node tests/run.js` and the timing lines of ai-compare within +10%.
