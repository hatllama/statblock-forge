# Vocabulary v2 for custom mechanics: scope plan (branch `vocab2`)

Baseline (main e1018ab, an exported copy in `runs/vocab2/snap-base`): `npm test` 1154/1154 checks, 117 s; hash sets and
`ai-compare 200` (KNOW=open|learn|blind) saved in `runs/vocab2/baseline/`; the whole parse of every SRD 5.2 monster and test statblock
in `baseline/parse-all.json` (`runs/vocab2/parse-all.js`).

## Shape

`ext.traitsV` stays **1**. Every v2 word is an addition: a v1 file validates and plays exactly as before, and nothing old changes meaning.
(A file using a new word in an older Forge is refused there by name, as any unknown word is; that is the existing rule.)
New trait keys: `once` gains `'fight'` and `'day'`; `reaction: true` (the trait spends the holder's reaction: it needs one, and it is
not incapacitated). The **other creature** of a scope: the target (onHit, onMiss), the source of the damage (onDamaged, afterDamaged,
beforeDamaged), the creature the aura or movement trigger is about (near*, foeEnters), the ally (allyDamaged). Effects on someone else say
`to: 'other'` (default for words that hurt or hinder), `to: 'self'` the holder.

Every new hook stays behind `u.traits` (null for every creature without traits) or behind `this.tNear` (per fight: the holders of an
aura/movement/guard trait, null when there are none), so creatures without traits play identically: the play hashes must not move.

## Feasible now, in the brief's order (one commit each)

| # | Mechanic | Words |
|---|---|---|
| 1 | HP-threshold phases | trigger `afterDamaged` (after the damage came off its HP, before it dies: an effect that heals it keeps it up); conditions `hpBelow` (percent; 0 = at 0), `flag`, `noFlag`; effects `heal` (n / dice / pct, to), `tempHp`, `flag`, `unflag`, `buff` (ac, toHit, save, damage, damageReduction, resist; the rest of the fight), `fly` (gains a flying speed), `cleanse` (ends its conditions), `use` (takes a named action at once, outside its turn's economy); `once: 'fight' / 'day'`. An action's `ext.req: [{ flag }]` / `[{ noFlag }]` / `[{ hpBelow }]` switches actions per phase. Pattern: "If X is reduced to 0 hit points, X doesn't die … Instead, … regains N hit points" (+ flying speed, "uses its A"). |
| 2 | Auras | triggers `nearTurnStart` (a creature starts its turn), `nearAttack` (a creature makes an attack roll), `nearSave` (a creature makes a save) — the holder is checked against every creature, itself too; conditions `within` (required on these), `ally` (its side, itself included), `foe`, `canAct` (not incapacitated); effects `damage` ({ dice, type, save: { ability, dc, half }, to }), `bonus` (+n to that roll), `advantage` / `disadvantage` on that roll. Pattern: "While in a N-foot Emanation originating from X, X and its allies have Advantage on attack rolls and saving throws" (SRD Hobgoblin Captain's Aura of Authority) and "At the start of each of X's turns, each creature within N feet of it takes N (dice) T damage". |
| 3 | Retaliation | `damage` with `to: 'other'` on `onDamaged` (other = the attacker); conditions `melee`/`ranged` read the attacker's action, `within`; `reaction: true` for a reaction-priced one. Trait damage never sets off more trait damage (no Fire Shield ping-pong). Pattern: "A creature that touches X or hits it with a melee attack while within N feet of it takes N (dice) T damage". |
| 4 | Marks / stacks | effects `mark` ({ name, n, cap }: on the other creature, kept per holder), `unmark`; condition `marked` ({ name, min }). |
| 5 | Interposing | trigger `allyDamaged` (an ally within reach is about to take an attack's damage); effect `redirect` ('all' / 'half': the holder takes it instead, with its own resistances). Usually `reaction: true`. |
| 6 | Movement triggers | trigger `foeEnters` (a foe steps from outside `within` to inside it); effect `stop` (its movement ends, speed 0 until the end of its turn); condition `moved` (it walked at least N ft this turn: a charge). |
| 7 | Absorption | trigger `beforeDamaged` (before resistances); condition `dmgType` (list; also on onDamaged / afterDamaged / allyDamaged); effects `absorb` (the matching share of the damage heals it instead), `reduce` (n less). |
| 8 | Conditional recharges | effect `recharge` (an action by name, or 'all': a recharge roll won, a 1/fight back, one more use of a limited one up to its count); condition `crit` (onHit). Pattern: "regains a use / recharges when X is first Bloodied / scores a critical hit" where the wording is plain. |
| 9 | Target effects | effects `condition` ({ name, to, save, lasts: 'turn' / 'next' / 'save' / 'fight' }; Prone through the engine's fall), `push` ({ ft, to, save }). |
| 10 | Distance conditions | `allyWithin`, `noAllyWithin`, `foeWithin`, `noFoeWithin` (ft, from the holder; allies other than itself). (`within` from 2.) |

## Deferred, and why

- **Light** ("while in dim light or darkness"): the War Table has no light model (no light levels on the map, no darkvision rules);
  a condition word would have nothing to read. Needs a terrain layer first.
- **AI terms for the new words**: v2 plays as if they were not there (as v1 did for its unscored words); the Forge says "simulated on the
  War Table; the AI does not plan for …". Pricing retaliation, auras or phases properly needs a knowledge accessor per word (what the
  other side has seen of a trait: `k*` rule 4) and a calibration scenario each (rule 6). Not in this job; so no AI_BASE change and the
  ai-compare tables must match the baseline except where a parser change gives an existing statblock a mechanic (Malenia's Goddess of
  Rot: the "BOSS malenia" row is a target change, explained in the report).
- **Pasquale/Elia migrations** (Point-Blank Shot, Trained Shooter, Push Your Luck…): still not migrated (hot-path flags, not hash-trivial).
- **"Imposes disadvantage" interposing** (Protection style) and **redirect to an ally** (Goblin Boss's Redirect Attack): a trigger before
  the attack roll on another creature; out of scope here (the Goblin Boss plays in a TIER scenario, so its parse stays as it is).
- **Summoned limbs, Troll's Loathsome Limbs**: needs creating units mid-fight.

## Checks per step

Unit tests per word ("Trait vocabulary"), a pattern test per pattern ("Pattern library"), the Forge's check (smoke: validateMonster /
applyCustomMechanics accept the word and name a bad value). After each step: `npm test`, the five hash sets against the baseline, and the
whole parse of every SRD monster and test statblock against `baseline/parse-all.json` (only the creatures a pattern is meant for may change).
Fixtures: a homebrew phase boss using the new words through its text (`tests/statblocks/`), played in a fight (tests and a log).
