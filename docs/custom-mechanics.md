# Custom mechanics: a pattern library and a small trait vocabulary

Job: model Fiorenzo Minuzzi (`tests/statblocks/fiorenzo.txt`, a CR 14 halfling sniper) **and** make the next statblock with a similar idea
expressible without a new engine feature for each one. Branch `fiorenzo`. Written before any code (Part A); "As built" notes at the end
are filled in as the steps land.

## A1. Audit: what Fiorenzo needs, by kind

Before this job the Forge gave 10 notes on him: First Stake flavour; Halfling Luck, Lucky Seam, Patience, Sniper's Eye "not modelled";
the Suit "already counted in its Armor Class"; Aimed Shot and Call the Shot "nothing the simulator can model; left out"; Stitch Step
"movement only"; the resistance line averaged for the export and played hit by hit on the War Table. The parser did read La Pazienza
(+12, 4d12 + 7, 200 ft) and Fitted Cut (a +3 AC reaction).

| Kind | Fiorenzo's entry | State before | Where / what was missing |
|---|---|---|---|
| (a) a resource that **accrues** from unused action economy at the end of the turn (movement / bonus action / action unused; a burnt action counts as used), capped, and **loses a fraction** when damaged | Patience | **new** | Pools exist (`ext.resources`, `u.uses['res:<name>']`, spent by `usable`/`spend`, reset on rests) but only ever go down, always start full, and nothing records which parts of a turn were used. `u.movedThisTurn` exists (Steady Aim); action and bonus use were turn locals in `turn()`. |
| (b) an action available only on a **precondition** (has the weapon, has not moved this turn) | Aimed Shot | **partly** | `condition` strings (`'is available'`, `'not used yet'`…) are fixed and about the fight, not the turn. `u.movedThisTurn` already means "walked this turn" (Steady Aim reads it; a teleport does not set it). "Has La Pazienza": the engine has no disarm, so the weapon is always on him. |
| (c) an action whose **number of attacks is variable**, paid for by spending a resource | Aimed Shot | **new** | `targets` is a fixed number of swings; `ext.resource` spends a fixed cost to *use* an action, not to buy swings. |
| (d) per-action **attack modifiers**: ignore half and three-quarters cover, no long-range disadvantage, ignore loading | Aimed Shot | **partly** | `ext.ignoreCover` exists but only `saveRoll` reads it (Sacred Flame); `attackRoll` always adds `coverAC`. Long range: the engine never takes a long-range shot (an attack's reach is its normal range), so the disadvantage never arises (until December 2026: long range is a rule now, and the word takes its Disadvantage away). Loading: never modelled (every shot is ready), as Pasquale's Trained Shooter note already says. |
| (e) an **action-level coin flip** before the action: heads = the first attack auto-hits, is a critical hit and ignores resistance; tails = the action is burnt, no attack, the resource kept | Call the Shot | **partly** | The coin primitive (`ext.coin`, `coinFlip`) exists for a self-buff bonus action and a reaction; its OUTCOME only carries a buff for the next attack roll, extra damage or a miss. Auto-hit, auto-crit, ignore resistance and "burn the action" are new outcomes; "before an action" is a new place to flip. |
| (f) a **once-per-turn rider tied to one weapon** | Sniper's Eye | **partly** | Riders exist per action (`ext.bolt`, `ext.nearBonus`) and once-a-turn per creature (`followThrough`, `saSeq`), but not "once a turn, on any action that uses this weapon". |
| (g) **reroll a natural 1** on attacks, checks and saves | Halfling Luck | **new** | Nothing rerolls a 1 — not for halfling PCs either (`sheet-reader.js` reads a halfling only for its size; `ext.luck` is the Lucky feat's points; `d20()` knows only advantage and Elven Accuracy). Nothing to reuse; the new rule is written so the sheet reader can set it later (not in this job: it would move party play). |
| (h) "if he fails a save he can choose to succeed" under another name, 3/day | Lucky Seam | **supported, not recognised** | That is Legendary Resistance (`ext.legendaryResistance`, `saveRoll`, `bossLR`, `kLegRes`). The parser only knows it by the name "Legendary Resistance"; the "can reroll it" wording goes to Indomitable. |
| (i) "advantage on saving throws against spells and other magical effects" inside a trait that says other things | the Suit | **partly** | The trait is named in the AC line, so the parser skips it whole ("already counted in its Armor Class") and its advantage is lost. Where the same words are a *Magic Resistance* trait, the parser gives advantage on **every** save (a passive `'Saves with Advantage'` buff; the engine has no "against magic" test). |
| (j) a limited-use **bonus-action teleport** | Stitch Step 3/day | **supported, not recognised** | Misty Step's shape (`ext.teleport: 30` on a bonus self-buff) and v2's `jump` option. The parser drops any "teleports up to" entry as movement only. v2 only considers a jump when engaged or under heavy threat. |
| (k) a Parry-style **"+N AC against that attack"** reaction | Fitted Cut | **supported** | Parsed already (`buff.ac` 3, `'until next attack taken'`); `reactKind` gives `'ac'`, the reaction layer prices it (`reactHitV2`); "only one reaction per round" is `u.reaction`. Nothing to do. |
| (l) *added*: **damage resistance from nonmagical attacks** | the resistance line | **supported** | Hit by hit on the War Table (`dmgModsOf`), averaged for the export. "Ignores any resistance" (Call the Shot heads) must reach this. |
| (m) *added*: **the order of events** | Patience | **new** | Damage taken during his own turn (an opportunity attack on the way, a reaction) halves Patience before the end-of-turn gain; the coin is flipped before Patience is spent, so tails keeps it. |
| (n) *added*: **a prerequisite item** | First Stake | **flavour** | "Without the coin he loses Patience, Call the Shot and Lucky Seam": the War Table has no disarm or theft, so the coin is always on him. Kept as a note. |

## A2. The future-proofing design

Two layers, used in this order: **(i)** the parser recognises a mechanic by what its text *says* and writes plain `ext` data (an existing flag
when one fits, a vocabulary trait when none does); **(ii)** a small declarative vocabulary in the engine, `ext.traits`, carries the mechanics that have
no flag. Nothing is a script: every word is a fixed key the engine knows, checked by a validator that rejects anything else.

### (i) Wording-based recognition: the pattern library

`statblock-parser.js` gets one table, `TRAIT_PATTERNS`, beside the existing `readTrait` chain (which stays as it is, so no existing statblock
moves). Each entry is a plain object:

```js
{ id: 'reroll-ones',            // stable id, used by the tests and the docs
  kind: 'reroll',               // what kind of thing it is (also used for the "looks like" notes)
  where: 'trait',               // 'trait' | 'action' | 'bonus' | 'reaction'
  re: /rolls? a 1 on an? (attack roll|ability check|saving throw)[^.]*?reroll the die/i,
  apply(m, P) { P.trait({ when: 'roll', if: [{ natural: 1 }], do: [{ reroll: 'must' }] }); return 'rerolls a natural 1 …'; } }
```

`apply` gets the match and a small helper `P` (`P.h` the creature, `P.nm` the entry's name and usage, `P.text`, `P.trait(t)` adds a trait to
`h.ext.traits`, `P.resource(name, pool)`, `P.action(a)`, `P.later(fn)` to finish once every action is read, for an entry that names an action
listed after it). It returns the note text, or `false` to let the next pattern try. The table runs **after** `readTrait` has said no (traits) and
before the "has nothing the simulator can model" fallback (actions), and on a trait named in the AC line (the Suit) it runs too, so a trait that
explains the AC *and* says something else keeps both. Adding a pattern is one entry: an id, a kind, a regex on the wording (not the name), and
an `apply` of a few lines; a test in `tests/run.js` ("Pattern library") parses a two-line statblock that uses it.

Patterns this job adds (each with a test): `reroll-ones` (Halfling Luck), `choose-to-succeed` (Lucky Seam → `ext.legendaryResistance` = its
uses, `ext.legResName`), `save-adv-magic` (the Suit → `onSave`/`vs: 'magic'`/`advantage`), `accrue-unused` (Patience: gain per unused part of
the turn, `can hold up to N`, `loses half … rounded up`), `weapon-rider-once` (Sniper's Eye), `aimed-action` (an action that "can take this
action only if … has not moved this turn", "makes one … attack with *W*", "spend any number of *R* to make one additional attack … for each",
"ignores half and three-quarters cover", "no disadvantage from long range", "ignores the weapon's loading property"), `coin-before-action`
(Call the Shot), `bonus-teleport` (a **limited-use** bonus action that only teleports, → Misty Step's shape). A pattern must not match any
existing test statblock or SRD 5.2 monster unless that creature is meant to change: the job checks the whole parse of every one of them before
and after.

**Unknown traits.** When nothing reads a trait, the note keeps "isn't modelled" and adds what kind of thing it looks like and a ready-to-edit
stub, from a second small table (`TRAIT_HINTS`: a regex on the wording → a kind and a stub): *resource* ("gains/loses N *X*", "can hold up to"),
*rider* ("extra N (dice) damage", "when … hits"), *reaction* ("when … is hit / targeted"), *reroll* ("reroll"), *aura* ("within N feet … start of"),
*save advantage* ("advantage on saving throws"), *defence* ("resistance", "AC"), *movement* ("teleport", "moves up to"). Example:
`Trait "Grim Tally" isn't modelled. It looks like a resource; a stub for Custom mechanics: {"when":"onHit","do":[{"gain":{"res":"Tally","n":1,"cap":5}}]}`.

### (ii) The trait vocabulary (`ext.traits`, version 1)

```js
ext.traitsV = 1;                         // the vocabulary version (absent = 1); a higher number is refused with a message
ext.traits = [ { name, when, if: [ … ], once: 'turn' | 'round', optional: true, do: [ … ] }, … ];
```
One trait = one trigger, all its conditions, and its effects in order. `name` is for the log. The engine reads the list once per creature
(`compileTraits` in `base.js`, at `makeUnit`) into `u.traits[when]`, so a creature without traits pays one empty-array test at each hook.
The words, each with a test (`tests/run.js`, "Trait vocabulary"):

**Triggers (`when`)** — where the engine calls the hook (`core.js` / `encounter.js`):
- `turnStart`, `turnEnd` — its own turn (`turn`, `endTurn`; `turnEnd` knows which parts of the turn were used).
- `beforeAction` — one of its own actions is about to resolve (`doAction`); the scope is that action. Effects here change that action only.
- `onHit`, `onMiss` — one of its own attack rolls has hit / missed (`attackOnce`), scope the action and the target.
- `onDamaged` — it took damage (at least 1, before temporary hit points; `damage`).
- `onSave` — it is about to roll a saving throw (`saveRoll`), scope the source's action.
- `roll` — it rolled a d20 for an attack, a save or an ability check (`d20` with the roller passed in).

**Conditions (`if`, all must hold)**
- `notMoved: true` — it has not walked this turn (`u.movedThisTurn`, the Steady Aim flag; a teleport is not a move).
- `has: { res, min }` — the pool `res` holds at least `min` (default 1).
- `action: 'name'` — the scope action is the one named (case-insensitive).
- `weapon: 'name'` — the scope action is that weapon or names it as `ext.weapon` (Aimed Shot shoots La Pazienza).
- `ranged: true|false`, `melee: true|false` — the scope action's reach.
- `natural: n` — the d20 showed `n` (`roll`).
- `rollIs: ['attack', 'save', 'check']` — which d20 (`roll`; default all three).
- `vs: 'magic'` — the effect comes from a spell or a magical source (`a._spell`, `ext.innateSpell`, `ext.magical`) (`onSave`).
- `saveIs: ['dex', 'con']` — the ability of the save being rolled (`onSave`, `nearSave`): "its enemies within 60 feet have Disadvantage on Constitution saves".
- `nthHit: n` — this is its n-th hit on this target this turn (`onHit`).

**Trait options**: `once: 'turn' | 'round'` (at most once in its turn / per round), `optional: true` (the AI decides each time; only for words the AI
scores: `coin`, `extraAttacks`), `name`.

**Effects (`do`, in order)**
- `gain: { res, n, perUnused: ['move', 'bonus', 'action'], cap }` — add `n` (default 1), or `n` for each listed part of the turn left unused
  (`turnEnd` only; a burnt action counts as used); never above `cap` (default the pool's size).
- `lose: { res, n | frac, round: 'up' | 'down' }` — take `n`, or `frac` of what it holds rounded as said (default up).
- `extraAttacks: { pay: res, max }` (`beforeAction`) — one more swing of the action for each point spent; the AI picks how many (0 … what it
  holds, at most `max`).
- `ignoreCover: true`, `noLongRangeDisadvantage: true`, `ignoreLoading: true` (`beforeAction`) — every swing of the action ignores half and
  three-quarters cover (total cover still blocks sight); its shots past the normal range have no Disadvantage (long range, December 2026:
  docs/ai-v2.md "Long range and the next turn's attack"; the estimates read it as `u.farShot`). `ignoreLoading` is accepted and recorded but
  changes nothing: the engine never models loading (said on the sheet).
- `autoHit`, `autoCrit`, `ignoreResistance`: `'first' | 'all'` (`beforeAction`, or inside a coin outcome) — the first / every swing hits without a
  roll (no hit reactions: there is no roll to change), is a critical hit, its damage ignores resistance (immunity still applies; resistances from
  buffs too, so Rage's).
- `extraDamage: { dice, type }` (`onHit`) — added to that hit (doubled on a critical hit, as weapon dice are).
- `advantage: true` (`onSave`: on that save; `beforeAction`: on the action's attack rolls).
- `reroll: 'must'` (`roll`) — roll the die again and use the new roll (each die of an advantage roll on its own, as Halfling Luck reads).
- `coin: { p, heads: [effects], tails: [effects] }` (`beforeAction`) — a flip on the engine's seeded generator before anything else in the action;
  the outcome's effects run as if listed in `do`. It extends the coin primitive: same `p`, same seeded draw (`coinFlip`'s `this.R()`), same log line,
  with effect lists as outcomes instead of a buff.
- `burn: true` (`beforeAction`, usually a coin's tails) — the action is lost: no swing, nothing paid for later effects in the list, the action
  counts as used.

**Action preconditions**: an action may carry `ext.req: [conditions]` (the same condition words). `usable` refuses it while one fails, so the
AI never plans it then and the export does not care (an action with `ext.req` is `ext.wtOnly`).

**Resources for traits**: an `ext.resources` pool may say `start: n` (it begins each fight with `n`, default full; monsters are rebuilt for every
fight, so Patience starts at 0 each fight) and `reset: 'fight'` (back to `start` at each fight for a creature that lives through the day, a
party member). `uses` stays the pool's size, the cap.

**Validation** (`validateTraits(ext)` in `base.js`, exported as `TacEngine.validateTraits`; the Forge's `validateMonster` calls it, so
`checkRealSchema` does too): every key of a trait, condition and effect must be a known word with a value of the right shape; a resource a word
names must be an `ext.resources` pool (or the message says so); `optional` only on scored words; a version above 1 is refused. Messages read
like the Forge's other warnings: `Trait 2 ("Patience"): unknown effect "gian" (known: gain, lose, …)`. The engine compiles only valid traits
(an invalid one is skipped, never half-run).

**Exports and files**: `ext.traits`/`ext.traitsV` stay in workspaces and day files (they are `ext`, which plain exports ignore, so they load back
on the War Table). Actions whose meaning depends on the vocabulary (Aimed Shot: `ext.req`) carry `ext.wtOnly`, as Pasquale's coin actions do,
so the plain export leaves them out. A creature without the new fields exports byte-for-byte as before.

### (iii) The Forge: "Custom mechanics (advanced)"

A collapsed panel on the creature sheet (`sheetHtml`), under Resources: a textarea holding `ext.traits` as JSON, an Apply button, and the
validator's messages under it. Invalid JSON, an unknown word or a bad value is shown and **nothing is saved** until it is valid; valid traits are
written to the creature and saved with the workspace. The parser's stub notes can be pasted into it. No visual builder. Under the box: one line per
trait saying what the AI does with it (planned / simulated only).

### (iv) What the AI does with a trait it cannot score

Every rule word runs for every creature on the War Table. v2 *scores* only: `extraAttacks` (how many to buy), `coin` before an action (flip or
not), the `gain` of a pool that some `extraAttacks` spends (the "stay still and build" term), `extraDamage` (added to `expected` once a turn on the
weapon it names), `ignoreCover`/`autoHit` (the hit chance of the action's swings). Any other word is simulated but neutral in scoring: v2 plays as
if it were not there. The sheet and the panel say "simulated on the War Table; the AI does not plan for it" for those.

### (v) Pasquale's and Elia's features in the vocabulary (not migrated)

Not migrated: their flags are read in the hot path and a migration is not hash-trivial. How each would be written, as proof of reach:
- **Follow Through** (`ext.followThrough`): `{ when: 'onHit', if: [{ nthHit: 2 }], once: 'turn', do: [{ extraDamage: { dice: '2d6', type: 'bludgeoning' } }] }`.
- **Hold the Door** (`ext.bolt`): `{ when: 'onHit', if: [{ action: 'Stock Strike' }, { has: { res: 'Hammer Bolts' } }], do: [{ extraDamage: { dice: '2d6 + 2d6' } }, { lose: { res: 'Hammer Bolts', n: 1 } }] }` (the action's `dpr` then being the base).
- **Point-Blank Shot** (`ext.nearBonus`): would need one more condition word, `within: 15` (distance to the target). Not in v1.
- **Trained Shooter** (`ext.closeShot`): `{ when: 'beforeAction', if: [{ ranged: true }], do: [{ noCloseDisadvantage: true }] }` — needs that effect word; not in v1.
- **Trained Fighter** (`ext.meleeHitNoOA`): `{ when: 'onHit', if: [{ melee: true }], do: [{ noOpportunityFrom: 'target' }] }` — needs that effect word; not in v1.
- **Double Down** (bonus-action coin): the coin outcome list `{ coin: { heads: [{ advantage: true }, { extraDamage: { dice: '2d8', type: 'force' } }], tails: [{ disadvantage: true }] } }`
  on a `beforeAction` of the *next* attack — needs a "next attack" scope and `disadvantage`; v1 keeps the old shape.
- **Call It in the Air** (reaction coin): needs an `attacked` trigger with a `miss` effect; v1 keeps it on the reaction layer.
- **Chain Bolts** (`ext.bolt.effect.slowHalf`): needs a condition effect on the target (`slow`); not in v1.
- **Push Your Luck** (`ext.pushLuck`): `{ when: 'onMiss', optional: true, do: [{ reroll: 'must' }, { selfDamage: '1d4' }] }` — needs `selfDamage` and an `onMiss` reroll the AI scores; not in v1.
So five of the nine fit v1 as it stands or with one condition word; the other four each need one effect word. That is the shape the next job extends.

### Decisions taken (the conservative option, nothing waiting on the user)
- **Teleport is not a move**: "has not moved this turn" reads `u.movedThisTurn`, the flag Steady Aim already uses, which a teleport (Misty Step,
  the `jump` option) does not set. So Stitch Step then Aimed Shot is allowed, as 5e reads teleportation. The bonus action is still used (one
  Patience fewer).
- **Lucky Seam is Legendary Resistance**: same rule, same AI, same knowledge (`kLegRes`). Because the tier rule (`tierOf`) gives the boss tier to
  any creature with Legendary Resistance, Fiorenzo plays on the boss tier, as any LR creature does; the Smartness select overrides it.
- **La Pazienza stays an action of its own** (it is listed under Actions): after he has moved he can still shoot once, without Aimed Shot's extras.
- **Patience starts at 0 each fight** (the statblock gives no start; monsters are rebuilt per fight anyway).
- **"Spells and other magical effects"**: spells (`a._spell`), innate spells (`ext.innateSpell`) and actions flagged `ext.magical`. Monster actions
  are not magical unless flagged. The existing Magic Resistance passive (advantage on every save) is left as it is: changing it would move SRD play.
- **Halfling Luck for halfling PCs** is not added to the sheet reader or the built-in party in this job (it would move party play and the hashes);
  `ext.traits` makes it one line when wanted.
- **Ability checks** that `roll` covers: the ones the engine rolls for a creature (initiative, escaping a grapple, the climb check).

## A3. Gap analysis: the next mechanics v1 cannot express (backlog)

1. **Auras that change others** (a paladin's +save aura, a frightful aura, "allies within 10 ft have advantage"): needs an `aura` trigger over creatures in range and effects on *others*.
2. **Retaliation** ("when hit by a melee attack, the attacker takes 2d8 fire", Fire Shield): an `attacked`/`onDamaged` effect that damages the source.
3. **Phases and HP thresholds** ("when first bloodied, it…", new actions below half HP): a `bloodied` trigger and an effect that enables/disables actions.
4. **Marks and stacks on targets** ("each hit adds a stack; at three stacks…"): resources that live on the *target*, not the holder.
5. **Interpose / redirect** (a bodyguard takes the hit for an ally, Sentinel-style reactions to an attack on someone else): a trigger on allies' events.
6. **Movement triggers** ("when a creature moves within 10 ft of it", "its speed becomes 0"): a `foeMoves` trigger and a speed effect.
7. **Damage conversion and absorption** ("absorbs fire damage and regains that many HP"): an effect inside `damage` before resistances.
8. **Conditional recharges** ("recharges when it is bloodied", "regains a use when it scores a critical hit"): an effect that resets an action's use.
9. **Effects on the target** (slowed, pushed, prone, a condition without a save as a rider): effect words aimed at the scope target (`slow`, `push`, `condition`).
10. **Distance and position conditions** (`within N ft`, "if no ally is within 5 ft", "while in dim light"): condition words on geometry and light.

## B. As built (branch `fiorenzo`)

Commits of kind B, one per mechanism: the vocabulary and its hooks (`base.js`, `core.js`, `encounter.js`, `d20` knows its roller); the pattern
library and Fiorenzo's parse (`statblock-parser.js`); v2's scoring (`ai-v2.js`, `ai-v2-turn.js`, `knowledge.js`, `AI_BASE.trait`); the Forge
panel. Every hook reads `u.traits`, which is null for every creature without `ext.traits`, so nothing else moves.

**Pattern library**: the eight patterns of A2 (i), each with a test that uses other wording and another name (`tests/run.js`, "Pattern library").
The whole parse of every test statblock and every SRD 5.2 monster was compared before and after: **no data changed**; two notes changed,
the Hydra's "Multiple Heads" (no hint: the hit points it regains are not a pool) and Elparin's charter ("looks like an aura").
**Vocabulary**: as listed in A2 (ii), plus the condition `ownTurn` (Sniper's Eye is "once on each of his turns"); `lose` and `burn` count as
scored (v2 prices a held point's loss and a tails that burns). **Validation**: `validateTraits` (unknown trigger, key, condition or effect,
a value of the wrong shape, a pool that does not exist, a word on the wrong trigger, `optional` on a word the AI does not decide, two words in one
effect, a coin in a coin, a newer version), run by the Forge's `validateMonster` and so by `checkRealSchema`; `compileTraits` skips an invalid
trait whole, and at run time an unknown condition never holds. **Forge**: the panel of A2 (iii), the Resources row's "each fight" reset and
"Starts at", the statblock view's trait lines, Lucky Seam under its own name.

**What Fiorenzo needed that v1 does not say, and how it was handled**: First Stake (the coin can be lost) and the Suit's removal: the War Table
has no disarm, so both stay notes; long range and loading: accepted words with nothing to do (the engine never shot at long range or modelled
loading), said on the sheet (long range became a rule in December 2026 and its word works); Fitted Cut and Stitch Step needed no word (the reaction layer and Misty Step's teleport already do them).

**Weights** (`AI_BASE.trait`): `keep` 0.5, `hitScale` 8, `accrue` 1, `coin` 1, `coinMargin` 0, `wait` false. Calibrated on FIO long, open, 200 runs
(party win; lower = a stronger Fiorenzo): keep 0.9 / 0.6 / 0.45 / 0.3 → 85.5 / 79.5 / 79.0 / 77.0 %; hitScale 4 / 8 / 16 at keep 0.9 → 83.5 / 85.5 /
88.5 %; accrual off → 87.0 %; the `wait` option (do nothing to build) on → 94.0 %, off → 85.5 %, so it is off.

**Hash sets** (recorded on `main` before the first change and compared after every commit): `tests/play-hash.js` default, `KNOW=open|learn|blind`,
`PREFIGHT=0`, and `tests/fixtures/hashes-learn.txt`: **identical**. The 12-run BOSS + TIER table: identical in every column but `ms`.
`npm test` 877 → 993 checks (+116: vocabulary 54, pattern library 28, Fiorenzo on the War Table 23, smoke 11). Run time: `node tests/run.js`
on `main` (an exported copy) and on the branch, alternating: 108 / 108 s against 108 / 107 s.

**Scenario** (`node tests/ai-compare.js 200 '^FIO'`, Zaki's party, party and Fiorenzo on v2 with the row's knowledge; per fight; "plain" = no
traits, no Aimed Shot, Stitch Step or Lucky Seam):

| block, mode | as written | plain | no coin | no patience | as written: Fio dmg, Aimed Shot swings, Patience gained / lost / spent, flips, Stitch Steps, Lucky Seams |
|---|---|---|---|---|---|
| 78 HP, open | 100.0 | 100.0 | 100.0 | 100.0 | 82, 0.1, 3.2 / 3.0 / 0.1, 0.00, 1.3, 0.5 |
| 78 HP, learn | 99.5 ± 0.5 | 100.0 | 99.5 | 100.0 | 106, 0.3, 3.7 / 3.5 / 0.2, 0.00, 1.3, 1.3 |
| 78 HP, blind | 100.0 | 100.0 | 100.0 | 100.0 | 129, 0.5, 4.6 / 4.1 / 0.3, 0.00, 1.7, 1.4 |
| 234 HP, open | 79.5 ± 2.9 | 100.0 | 79.0 ± 2.9 | 89.5 ± 2.2 | 368, 3.1, 14.3 / 11.8 / 1.8, 0.01, 2.8, 0.9 |
| 234 HP, learn | 77.5 ± 3.0 | 99.5 ± 0.5 | 77.0 ± 3.0 | 86.5 ± 2.4 | 377, 2.3, 14.2 / 12.2 / 1.2, 0.03, 2.9, 1.2 |
| 234 HP, blind | 80.5 ± 2.8 | 100.0 | 80.5 ± 2.8 | 86.5 ± 2.4 | 354, 3.1, 14.2 / 12.0 / 1.6, 0.00, 2.8, 1.4 |

Reading it: as written he lasts 2.7–3.7 rounds at 78 HP and deals 82–129 a fight (24–63 plain); six characters focus him, so the party always
wins. With three times the HP his custom mechanics take the party from 99.5–100 % to 77.5–80.5 %, and Patience alone is worth 6–10 points of that
(the "no patience" arm). He gains about 14 Patience in a long fight and loses 12 of them to damage: with six attackers he rarely starts a turn holding
any, so Aimed Shot buys about one swing a fight. Call the Shot is almost never flipped (0.00–0.03 a fight) and "no coin" equals "as written":
against these characters (AC 11–16, 28–43 HP) a plain shot nearly always hits and nearly drops its target, so heads adds little and tails loses the
turn; v2 flips against a target with high AC, resistance and many hit points (`tests/run.js`), which this party does not have.

**In the replay** (War Table, the default party, one fight): he shoots La Pazienza with Sniper's Eye, gains 2 Patience a turn and loses them to the
next hits, Stitch Steps away when the Fighter closes in, spends a Lucky Seam on a Hold Person the Bard's Cutting Words turned into a fail, and his
Halfling Luck rerolls a natural 1 on a save; nothing looked wrong. One thing that looks odd but is the rules: after Stitch Step he can still take
Aimed Shot (a teleport is not a move).

## C. Vocabulary v2 (branch `vocab2`)

The A3 backlog, as far as the engine allows without new subsystems. Plan: `runs/vocab2/PLAN.md`. Every word is an **addition**: `ext.traitsV` stays 1,
a v1 file validates and plays as before, and nothing old changes meaning (a file that uses a v2 word is refused by an older Forge, by name, as any
unknown word is). The AI plays as if the v2 words were not there (simulated only; the Forge's line says "the AI does not plan for …"): pricing
them needs what the other side has seen of a trait (a `k*` accessor per word) and a scenario each, which is not this job. Every hook is behind
`u.traits` (null without traits) or `this.tNear` (per fight, the holders of an aura, movement or guard trait; null when there are none), so the
play hashes do not move.

**New trait keys.** `once` takes `'fight'` (once a fight) and `'day'` (kept in `u.uses`, so a party member's lasts the day; a monster is rebuilt
each fight). `reaction: true`: the trait spends its holder's reaction, so it needs one, and the holder must be able to act.
**The other creature.** Some triggers have one: the target (onHit, onMiss), whoever hurt it (onDamaged, afterDamaged; the same for later
triggers below). Words that act on someone take `to: 'self' | 'other'`; a word aimed at the other creature on a trigger without one is refused.

### C1. HP-threshold phases
- Trigger **`afterDamaged`**: the damage has come off its hit points (it may be at 0 now; Death Ward and Relentless Rage have had their say). An
  effect that heals it here keeps it standing: it never drops. Scope: `src`, the action, the damage.
- Conditions **`hpBelow: pct`** (its HP at or below that share of its maximum; 0 = at 0 hit points), **`flag: 'name'`**, **`noFlag: 'name'`**.
  The same words work in an action's `ext.req`, which is how a phase switches actions: `ext.req: [{ flag: 'Phase 2' }]` (only in phase 2),
  `[{ noFlag: 'Phase 2' }]` (only before it), `[{ hpBelow: 50 }]` (only while bloodied, no trait needed). Flags last the fight.
- Effects: **`heal: { n | pct, to }`** (n a number or dice, pct of the maximum; default to itself), **`tempHp: { n, to }`**, **`flag`** / **`unflag`**,
  **`buff: { ac, toHit, save, damage, damageReduction, resist }`** (on itself for the rest of the fight; damage is dice added to each hit),
  **`fly: ft`** (gains a flying speed, for the fight), **`cleanse: true`** (ends every condition others put on it, and a grapple),
  **`use: 'action'`** (takes that action at once, outside its turn's economy and without paying legendary actions; never from inside another `use`).
- Pattern **`zero-hp-phase`**: "If X is reduced to 0 hit points, X doesn't die (or fall unconscious). Instead, … regains N hit points / half its hit
  point maximum / all its hit points [, gains a flying speed of N feet] [, uses its A]" → `afterDamaged`, `hpBelow: 0`, `once` 'day' when the entry is
  1/Day or recharges on a rest, else 'fight'; the form it names ("transforms into her Goddess of Rot form") is the flag. It reads Malenia's
  **Goddess of Rot** (`tests/statblocks/malenia.txt` and its flat and mangled copies: the only statblocks whose parse changed): 200 HP back, a
  flying speed of 150 ft, Scarlet Aeonia at once. "The form lasts for one hour" outlasts a fight, so it is not timed. An action of the same
  statblock tagged with that form ("Core Blast (Molten Form Only)") gets `ext.req: [{ flag }]` and `ext.wtOnly`: usable only in that form.

### C2. Auras
- Triggers about **another creature**, each needing a **`within: ft`** condition (how far it reaches, measured between bodies): **`nearTurnStart`**
  (a creature starts its turn; never the holder's own turn, which is `turnStart`), **`nearAttack`** (a creature makes an attack roll; the holder too),
  **`nearSave`** (a creature makes a saving throw; the holder too). The other creature is the one starting its turn, attacking or saving.
  The holders are found once a fight (`tNearSetup` in `runEncounter`: `this.tNear`, null when nobody has such a trait); a dead, absent or downed
  holder has no aura.
- Conditions **`within: ft`**, **`ally: true`** (the other creature is on its side, itself included), **`foe: true`**, **`canAct: true`** (the holder is
  not incapacitated).
- Effects **`damage: { dice, type, save: { ability, dc, half }, to }`** (its own damage instance; to the other creature by default; trait damage
  never sets off more trait damage), **`bonus: n`** (added to that roll; also on `onSave` for its own saves), **`advantage`**, **`disadvantage`**
  (on that roll).
- Pattern **`aura-rolls`**: "[While in a N-foot Emanation originating from X,] X and its allies [within N feet of it] have Advantage / Disadvantage /
  a +N bonus on attack rolls [and saving throws]" (`canAct` when the entry mentions Incapacitated). It reads the **SRD Hobgoblin Captain's Aura of
  Authority** (its parse is the only SRD one that changed; it plays in no hash day or harness scenario). A damaging aura in a statblock's own words
  ("a creature that starts its turn within 5 feet of it takes …") is still read by the older passive-aura reader (an Other action), as before.

### C3. Retaliation
- `onDamaged` with **`damage`** aimed at the other creature (whoever hurt it); `onDamaged` now knows whether the damage came from a hit with an
  attack roll: condition **`attack: true`** (also on the other damage triggers; a save's damage, a Magic Missile dart or a smite's second
  instance is not one); `melee` / `ranged` read the attacker's action, `within` the distance to the attacker.
  `reaction: true` makes it a reaction (Hellish Rebuke's shape: once a round, not while incapacitated). It fires on damage that gets through
  (at least 1), before its hit points go down, so a holder killed by the hit still retaliates. A creature never retaliates against itself,
  and trait damage never sets off more trait damage (two thorned creatures do not ping-pong).
- Pattern **`retaliate`**: "A creature that touches X or hits it with a melee attack while within N feet of it takes N (dice) T damage" and
  "Whenever a creature [within N feet of X] hits X with a [melee / ranged] attack, the attacker takes N (dice) T damage". The second used to
  get "is set off by what other creatures do; not modelled"; no existing statblock uses either wording (no parse changed). Touching is not modelled.

### C4. Marks and stacks
- Effects **`mark: { name, n, cap }`** (add n, default 1, to the marks it has left on the other creature, never above cap, default 99) and
  **`unmark: 'name'`** (clear them); condition **`marked: { name, min }`** (the other creature carries at least min, default 1). Marks live on the
  marked creature (`o.tMarks`, keyed by holder and name: another creature's marks of the same name do not count) and last the fight.
  Conditions are read before any effect runs, so "on the third hit, burst and clear; every hit marks" is two `onHit` traits in that order.
- No pattern: the wordings vary too much. The "isn't modelled" hints now offer a `mark` stub for a trait about marks or stacks, and a
  `nearTurnStart` stub (with the reach it names) for one that looks like an aura; the only note that changed is Elparin's charter ("looks like
  an aura", now with a stub).

### C5. Interposing
- Trigger **`allyDamaged`** (needs `within`): an attack's damage is about to reach a creature on its side (not itself); the other creature is
  that ally (`src` the attacker). Effect **`redirect: 'all' | 'half'`**: the holder takes all of it, or half, as its own damage instance (its own
  resistances and reactions; the ally takes the rest). The first guard whose trait fires takes it; usually `reaction: true`. Only attack damage
  (`info.attack`) is guarded, never damage already redirected. Hook: the top of `damage()`, behind `this.tNear.allyDamaged`.
- Pattern **`guard`** (traits and reactions): "When an ally / a creature X can see within N feet of X is hit by an attack, X can [use its reaction
  to] take [half of] the damage instead". In the Reactions section, or when it says "reaction", it is `reaction: true`. No existing statblock
  uses the wording. (The Goblin Boss's Redirect Attack is the opposite, an ally takes the goblin's hit, and is left as it is.)

### C6. Movement triggers
- Trigger **`foeEnters`** (needs `within`): a foe takes a step that brings it from farther than `within` to within it (`moveAlongSteps`, each
  step; the holders' distances are taken before the step, so moving about inside the reach does not set it off again). The other creature is the
  mover. A push or a teleport is not a step. Its walk so far is logged first, only when a trait fires.
- Effect **`stop: true | { save: { ability, dc } }`** (foeEnters): its walk ends on that square and its speed is 0 until the end of its turn (a
  `speedMult` 0 buff, ended by `endTurn`), or only on a failed save.
- Condition **`moved: ft`**: it walked at least that far this turn (`u._walked`, squares stepped, counted only for a creature with traits and
  reset at the start of each turn; a teleport is not a walk): a charge is `onHit` + `moved` + `extraDamage`.
- Pattern **`enters-reach`**: "When / whenever a [hostile] creature moves into a space / enters a space within N feet of X [for the first time on
  a turn], it [must succeed on a DC N Ability saving throw or] takes N (dice) T damage [and] / its speed becomes 0" (once a turn for "the first
  time on a turn"; with both damage and a stop, each rolls its own save). No existing statblock uses it. Charges in SRD statblocks are written
  inside their attacks ("moved 10+ feet straight toward it"), so no charge pattern was added.

### C7. Absorption
- Trigger **`beforeDamaged`**: damage is about to reach it, before resistances, immunities and temporary hit points (after a guard took its share).
  Condition **`dmgType: [types]`** (also on onDamaged, afterDamaged, allyDamaged): the instance's type (the caller's, else its action's) is one
  of them; a mix ("slashing + fire") counts by its share, a chosen type ("fire / cold") only when every choice is listed (the attacker would
  pick another). Effects **`absorb: true`** (the share of the damage its trait's `dmgType` names, all of it without one, heals it instead: it
  comes before immunity, so an Iron Golem-style creature immune to fire still heals) and **`reduce: n`** (n less, before resistances).
- Pattern **`absorb`**: "Whenever X is subjected to T [or U] damage, it takes no damage and instead regains a number of hit points equal to the
  T damage dealt" and "If X would take T damage, it instead regains hit points equal to the damage".
  `absorb` also takes an object, `{ share, temp, hurts }` (Dec 2026, fanmade round 2): `share` of the damage (0.5 for "half"), as temporary hit points
  (`temp`), and on top of the damage taken (`hurts`: "takes the damage and gains temporary hit points equal to half of it").
  No existing statblock uses it.

### C8. Conditional recharges
- Effect **`recharge: 'action' | 'all'`**: that action of its own (or every limited one) comes back: a recharge roll won, a 1/fight use back, or
  one more use of a per-day / per-rest one (never above its count; dice pools and spell slots are not touched). The Forge checks the name.
- Condition **`crit: true`** (onHit): the hit is a critical hit. "When first bloodied" is `afterDamaged` + `hpBelow: 50` + `once: 'fight'`.
- Pattern **`recharge-on`**: "When X is first bloodied / is reduced to half its hit points or fewer / scores a critical hit, its A recharges /
  regains a use" (a note when no action has that name). These words used to make the parser call such a trait flavour text: "recharge",
  "bloodied" and "critical hit" now count as rules words there (no existing statblock's parse changed).

### C9. Effects on the target
- Effect **`condition: { name, save, lasts, to }`**: one of the conditions the engine reads (Blinded, Charmed, Deafened, Frightened,
  Incapacitated, Paralyzed, Petrified, Poisoned, Prone, Restrained, Stunned, Unconscious; any case), on the other creature by default, after
  an optional save (`{ ability, dc }`; the boss tier's Legendary Resistance sees a disabling one as dangerous). `lasts`: `round` (until the
  start of the holder's next turn), `next` (until the end of the creature's next turn; the default without a save), `save` (it repeats the save
  at the end of each of its turns; the default with one), `fight`. Prone is the engine's fall (until it stands up). Condition immunities hold.
- Effect **`push: { ft, save, to }`**: pushed straight away from the holder (`push`, walls and ledges as for any push), after an optional save.
- They combine with every trigger that has another creature: a restraining `foeEnters` also ends the walk (as a stop does). No pattern:
  a statblock's on-hit riders ("the target is knocked prone") are already read by the older rider reader.

### C10. Distance and light
- Conditions **`allyWithin: ft`**, **`noAllyWithin: ft`**, **`foeWithin: ft`**, **`noFoeWithin: ft`**: a creature of that side (an ally is never
  itself; nobody at 0 hit points, dead or away counts) is / is not within that distance of the holder. They need no other creature, so they
  work on every trigger and in `ext.req`. (`within` from C2 is the distance to the scope's other creature.)
- Pattern **`alone-advantage`**: "While no ally / an ally is within N feet of X, X has advantage on attack rolls [and saving throws]" →
  `beforeAction` / `onSave` + `advantage`. No existing statblock uses it.
- **Light**: see F (Phase 10 built the light model and the word).

### The fixture: the Ashen Warden
`tests/statblocks/ashen-warden.txt`, a CR 12 homebrew construct whose statblock text uses the v2 patterns: Undying Core (zero-hp-phase, with
"Core Blast (Molten Form Only)"), Fire Absorption (absorb), Fire Form (retaliate), Kindled Ward (aura-rolls), Grasping Cinders (enters-reach),
Wrath Unbound (recharge-on), Lone Furnace (alone-advantage), Shield the Forge (guard, a reaction). Marks and a target effect have no statblock
wording, so `tests/run.js` pastes a "Cinder Brand" into its Custom mechanics (every second hit on a creature: a DC 16 Strength save or prone).
"The Ashen Warden on the War Table" plays it with two Goblin Warriors against the default party (24 fights, open and walled maps, full HP and
60 HP): the rule checks hold, every mechanic shows in the logs, Undying Core always uses Core Blast at once and Core Blast is never used
before the Molten form, and at 60 HP the second drop kills it. At full HP it beats the level-5 default party: it is a CR 12 creature with a
second life, and the Wizard keeps throwing Fireballs into Fire Absorption (the AI does not plan for the v2 words: C11).

### C11. What the AI does with the v2 words
Nothing yet: every v2 word is simulated on the War Table and neutral in v2's scoring (the Forge's line says "the AI does not plan for …"). A
phase's actions are planned once its flag makes them usable (that is `usable`, not scoring). Pricing a retaliation before swinging, staying in an
ally's aura or out of a foe's, keeping clear of a guard, avoiding a foeEnters reach, or burning a creature down past a revive needs what the other
side has seen of each trait (a `k*` accessor per word, rule 4) and a scenario each (rule 6): the next job. So `AI_BASE` did not change, and the
ai-compare tables match the baseline (see the report).

## D. Roll fields, roll replacement, references, lair actions (Sevrin Vauquelin)

Sevrin Vauquelin (`tests/statblocks/sevrin.txt`, a CR 15 harengon wizard) is the test case, not the goal: every piece below is read from what a
statblock SAYS, so the next creature written the same way needs no code. Not modelled on purpose (Zaki's call): Engram Siphon's "forgets one
action" and Replay. Engram Siphon is its 6d10 psychic Wisdom save for half, and the Multiattack is Engram Siphon twice.

### D1. d20 fields (`ext.rollField`)
An action (any slot) whose text says natural d20 results count as something else, for creatures in an area or everywhere:
`ext.rollField = { map: { 1: 10, 20: 10 }, kinds: ['attack', 'save', 'check'], radius: 30, all: true, except: 'self', lasts: 'conc' | 'lair' | rounds }`.
- `map`: natural result → the number it counts as, applied to each d20 before advantage picks (a 20 and a 15 with advantage: 15). A mapped 20
  is no longer a critical hit and no longer hits automatically; a mapped 1 no longer misses automatically. A creature's own reroll (Halfling
  Luck) happens first; the field reads the die it keeps.
- `radius`: an emanation from the source's body that moves with it (distance between bodies; walls do not cut it). `all`: the whole battlefield.
- `except: 'self'`: "any creature other than X"; otherwise X is in its own field ("X included").
- `lasts`: `'conc'` (the action carries `ext.conc`, D3, and the field ends with that concentration), `'lair'` ("until initiative count 20 on
  the next round": it ends when the next lair turn starts), or a number of rounds.
- Engine: `this.fields` (per fight; `fieldUp`, `fieldMaps`, `expireFields` in `core.js`), read by `d20` only while one is up (`this.rollFx`), so
  no other fight moves. Each changed die is logged ("X's natural 20 counts as a 10 (Regression Field)").
- Pattern `roll-field` (traits, actions, bonus, legendary and lair actions): "Whenever a creature in the sphere [, X included], rolls a 1 or a 20
  on the d20 for an attack roll, ability check or saving throw, the roll counts as a 10 instead", and "a natural 20 on an attack roll made by
  any creature [other than X] counts as a 10". The area comes from the entry (`areaInfo` now reads "centred" and "himself / herself / themselves").

### D2. Roll replacement (`ext.rollEcho`)
A save effect whose failure says "the next d20 roll the target makes [before the end of its next turn] is replaced by the result of its previous
d20 roll": the target carries a `rollEcho` buff until the end of its next turn; its next d20 (attack, save or check) is its previous one's
result, logged. With no earlier d20 this fight nothing happens and the buff is used up. Every creature's last d20 is kept (`u.lastD20`, reset
each fight; no extra dice, so nothing moves). Read by `readSaveEffect` (`saveRiders`, with D6).

### D3. Concentration on features (`ext.conc`)
`nameAndUsage` reads "Concentration" and "up to N minute(s) / rounds" in an entry's tags ("(3/Day, Concentration, up to 1 minute)"); the action
gets `ext.conc` and `ext.hold`. `spend` starts concentration on it as for a spell (one thing at a time; damage forces the usual save);
`concSpell` says yes for it, so v2 prices giving up what it holds.

### D4. References: "X uses Y", "X casts Z", "See Y above", "As a bonus action, …"
- A legendary, lair or bonus entry whose text is "X uses Y" copies Y (from any section, pattern-made actions too); "X casts Z" copies the
  cantrip Z (its spellbook copy, or the spell list's at the creature's dice) as an innate spell (Counterspell sees it). A levelled spell cast out of
  turn would spend a slot: not modelled, left out with a note. The cost tag stays the entry's.
- "Multiattack. X uses Y twice" (also once / thrice / three times, written after the name) where Y is a save-for-damage action: n separate uses
  (`ext.separate`): no area template, each its own damage roll and its own target in range, the same one again when fewer are there. An
  alternative routine that names something the parser can't use ("or uses Engram Siphon once and Replay once") is dropped.
- When Y has limited uses ("Rabbit Hop (5/Day)"), they become a pool (`ext.resources[Y]`) that Y and every copy spend from.
- "Y. See Y above." is the same feature listed twice: it is read once.
- A trait whose text starts "As a bonus action, …" is read as a bonus action.

### D5. Bonus-action hops (pattern `bonus-hop`)
"[As a bonus action,] X jumps / leaps / hops / bounds up to N feet [horizontally or vertically] without provoking opportunity attacks", with
limited uses or as a legendary action, is Misty Step's shape (`ext.teleport: N`): the AI uses it to get clear or to reposition (a jump needs a
landing it can see; height is not modelled). As a legendary action it moves the creature between other creatures' turns (`hopTo`,
`encounter.js`, shared with the bonus action); v2 prices it by the damage it expects to dodge before its next turn (`bossHop`).

### D6. Saves that end a spell or stop spellcasting
- "… concentrating on a spell [or has cast one since …] must succeed on a DC N Ability saving throw or forget it, losing the spell [and the slot
  used for it]" → `ext.endConc` (a failed save ends the target's concentration; the slot stays spent) and `ext.targetIf: 'concentrating'`. A spell
  cast without concentration has nothing left to lose on the War Table, so only concentration is a target.
- A buff with `noSpells` ("can't cast spells", Feeblemind's failed save): no spells, innate or item spells while it lasts (`usable`).

### D7. Lair actions and the lair toggle
- They come on initiative count 20, losing ties (after every creature whose initiative is 20 or more, before the rest); they came at the top of
  the round before. "Can't use the same effect two rounds in a row" is now exact on the War Table (`ext.noRepeat`: not usable the round after
  it was used; `u.lastRound`); it used to be a recharge roll, which let it repeat half the time (the recharge stays as the plain export's stand-in).
- A lair action's one-round effect lasts until initiative count 20 on the next round (buff expiry `'lair'`, dropped when the next lair turn
  starts), not until its creature's own turn, which can now come right after it.
- **Toggle**: an encounter's `lairActions: false` (Forge encounter page "Lair actions", War Table setup line) turns every lair action of that
  encounter off; absent = on, as before. It is in the day save format (`buildDayObject`; `checkRealSchema`: a boolean when present).
- "Each creature of X's choice within N feet" is a selective area (X's side is not caught).
- A save effect that only moves or stops reactions (or carries a D2 / D6 rider): "speed is halved" is speed × 0.5 (`ext.speedMult`), "until
  the start of its next turn" lasts until the target's next turn starts (`ext.lasts: 'startNext'`), "until the end of its next turn" until it ends
  (`'endNext'`), "until the end of its turn" until the turn it is in ends when it is its own, else its next (`'endTurn'`; Unnerving Gaze). Two older test statblocks read differently now (Osric's Gilded Weight, Elparin's Cite Precedent); no SRD monster does. Hit riders
  and save effects with a condition keep their old reading (a −15 ft slow, "1 round"): changing them would move SRD play (backlog).

### D8. Spells added to the spell list
Counterspell (a reaction, the shape the sheet reader already used; the sheet reader keeps its own copy), Mental Prison (5d10 psychic whatever
the save, `ext.saveFull`; a failed save holds it in place, speed 0, while concentration lasts: leaving would cost it 10d10), Forcecage (no save,
a 10-ft cage: speed 0 for the fight; teleporting out is not modelled), Feeblemind (2014: 4d6 psychic whatever the save; a failed Intelligence
save means no spellcasting for the fight, `noSpells`). Every monster that lists Counterspell now has it (the SRD Mage and Lich, the 2014 Mage
and Osric fixtures); Zaki chose that, so the play hashes of the Mage days moved on purpose (`tests/fixtures/hashes-learn.txt` regenerated).

## E. Words for character features (Phase 9, docs/ai-v2.md "Phase 9")

The sheet reader writes feats, fighting styles and class features as traits where the vocabulary says them (`FEATURES` in `js/sheet-reader.js`).
The words they needed are additions (`ext.traitsV` stays 1), open to statblocks and the Forge's "Custom mechanics" panel like any other:
- Conditions **`targetAlly: true`** and **`targetWithin: ft`** (nearAttack only): the attack roll is aimed at a creature on the holder's side other than
  itself, and that creature is within ft of the holder. Protection: `nearAttack`, `reaction`, `within` (the attacker), `foe`, `targetAlly`, `targetWithin: 5`,
  `canAct` → `disadvantage`.
- Condition **`buffOn: 'name'`**: a buff whose name is (or starts with) that one is up on the holder ("while raging": `buffOn: 'Rage'`).
- Condition **`used: 'name'`** (December 2026): the holder took the action of that name this turn ("…or it makes three Slam attacks if it used
  Hasten this turn": the Clay Golem's three-Slam routine has `ext.req: [{ used: 'Hasten' }]`). `spend` records the turn in `u.usedAt`, only for a
  creature that has the word somewhere (`u.usesUsed`). The reader writes it from any entry that says "only if / only after / unless it used X
  this turn" too, and keeps X (as a self action with no effect, if its own effect is not read); the AI weighs each such gate taken first
  (`u.usedGates`, `v2Turn`). docs/ai-v2.md "Monsters that do weirder things", 1 and "How a new odd mechanic gets in".
- Condition **`spell: true | false`**: the action is (is not) a spell, or an innate one (Divine Strike and Radiant Strikes ride weapon hits only).
- Condition **`shaped: true | false`** (Phase 15): the holder is (is not) in a Wild Shape form (Lunar Form's 2d10 Radiant on a form's hit).
- Condition **`standing: true | false`** (Phase 15): the holder has (has not) at least 1 HP (Survivor's Heroic Rally: `turnStart`, `hpBelow: 50`,
  `standing: true` → `heal`; a downed creature's turn start runs traits too).
- Effect `condition` takes **`lasts: 'damage'`** (Phase 15): for the fight, or until the creature takes damage (Avenging Angel's Frightful Aura,
  Abjure Foes).
- Effect **`reduce`** takes dice as well as a number, and works on **`allyDamaged`** too: the ally takes that much less (rolled when it fires; the
  first guard whose trait fires answers, as for `redirect`). Interception: `allyDamaged`, `reaction`, `within: 5`, `attack` → `reduce: '1d10 + PB'`;
  Spirit Shield: `allyDamaged`, `reaction`, `within: 30`, `buffOn: 'Rage'` → `reduce: '2d6'`. Only attack and save damage reach the guard hook (as before).
  The AI's guard terms (`v2Guards`, `v2GuardSpots`) price `redirect` only; a `reduce` guard plays but is not planned for.

## F. Light (Phase 10, docs/ai-v2.md "Phase 10")
- Condition **`inLight: 'dark' | 'dim' | 'bright' | 'sun'`**: the light where the holder stands (the best on its body; magical darkness is dark;
  'bright' also holds in sunlight). With **`orDarker: true`** it is that light or darker, with **`orBrighter: true`** that light or brighter.
  It needs no other creature, so it works on every trigger and in `ext.req`.
- Pattern **`light-advantage`**: "While in dim light or darkness / darkness / dim light / bright light / sunlight, X has Advantage on attack rolls
  [and saving throws]" → `beforeAction` / `onSave` + `advantage`. No existing statblock uses it (all 77 parse as before).
- Sunlight Sensitivity is not a trait: the parser writes `ext.sunSens` (an engine rule, Disadvantage on attack rolls in sunlight).
- The AI does not plan for the light words (it plays them as they fire).

## G. Commanders, formation, luck (Ruggero Minuzzi; docs/ai-v2.md "Ruggero Minuzzi")
Additions only: `ext.traitsV` stays 1 and every older file means what it meant.

**Vocabulary**
- Trigger **`passive`**: no event. Its effects are a standing state, true while its conditions hold, read where that state is read. Only
  conditions that need no other creature (distance words, `hpBelow`, `flag`, `buffOn`, light…). Effect **`ac: n`** (passive only): +n to its AC
  (`ac()` through `tPassiveAc`, so every attack roll and the AI's hit chances see it). Compiled into `u.traits.passive`; `validateTraits`
  refuses any other effect under `passive`.
- Trigger **`fightStart`**: once, when the fight begins (after initiative, before the first turn). Condition **`surprised: true | false`**: its side
  is surprised (the encounter's surprise setting).
- Conditions on the damage triggers: **`srcUnseen: true`** (it could not see whoever hurt it), **`newAbility: true`** (the action that hurt it had not
  been used before in this fight where it could see it: keyed by the user's statblock and the action's name, so a second goblin's Scimitar is
  not new). A plain weapon attack (a sword, a bow, a javelin) is no "ability": spells, save effects, areas, magical and item actions are
  (`tAbility`). Who watches is set per fight (`this.tWatch`, null when nobody has the word); `doAction` records what each watcher saw (`tSaw`).
  An attacker it could not see is read before the roll gives it away (`attackRoll`'s `unseen`, passed to `damage`).
  **`any: [conditions]`** (any trigger): at least one of them holds.
- Condition **`hitBefore: true`** (onHit): it had already hit this target this turn ("each time X hits a creature it has already hit this turn").
- Effect **`flag`** also takes **`{ name, lasts: 'next' }`**: the flag drops at the end of its next turn (its first turn when set before it).

**Engine flags** (not trait words; each read only when present)
- `ext.nimble` (creature): it moves through the space of any creature larger than it (Halfling Nimbleness; `reachMapRaw`).
- `ext.order` (an action, usually a bonus action): `{ range, hear, modes: [ … ] }`, a command to one ally within range (`orderHears`: on its
  side, standing, not incapacitated, not Deafened when `hear` says hear, seeing the commander when it says see). Modes, each with the name its
  line gives: `{ kind: 'move', frac: 0.5 | feet: n, noOA: true }` (moves up to that share of its speed or that many feet, without opportunity
  attacks when noOA), `{ kind: 'strike' }` (spends its reaction on one at-will weapon swing at a foe it reaches from where it stands),
  `{ kind: 'ac', n }` (+n AC until the start of the commander's next turn). `orderDo` (`maneuvers.js`) carries out the mode the AI chose
  (`plan.order`), else asks `v2OrderBest`. Log kind `order`. The plain export leaves it out (`wtOnly`).
- `ext.coin.die` / `ext.coin.on` (a coin reaction or bonus action): a die rolled in place of the coin, "heads" being the outcome the wording
  names first (`on: 'even'` or `'odd'`) ("Roll a d20. On an even number, … On an odd number, …"); the log shows the roll (`this.coinRoll`).

**Patterns**
- `ally-ac` (trait): "While [at least one / an / no] ally is within N feet of X, X has a +N bonus to AC" → `passive` + `allyWithin` / `noAllyWithin` + `ac`.
- `shaken` (trait): "If X is surprised, or the first time in a combat that X takes damage from a creature X could not see or from an ability X has
  not seen before, X cannot use A and cannot make B attacks until the end of X's next turn" (any of the three clauses) → the triggers above,
  a timed flag named after the trait, and `ext.req: [{ noFlag }]` on A and on B (a Multiattack made of B carries its parts' `req`: `comboAction`).
  An attack name no entry has ("make Second Reading attacks") is read as the statblock's weapon attacks, with a note; anything else no entry
  has is left out with a note.
- Halfling Nimbleness ("can move through the space of any creature that is of a size larger than his") is read by `readTrait` → `ext.nimble`.
- In an attack's Hit text, "Each time X hits a creature that X has already hit this turn, the target takes an extra N (dice) T damage" is taken
  out of the hit's damage and becomes an `onHit` trait (`weapon`, `hitBefore`, `extraDamage`).
- `orders` (bonus, action): "X speaks a command to / commands one ally within N feet [that can hear it]. The ally immediately does one of the
  following …" with one line per mode, each read by its wording (moves up to [half] its speed [without provoking opportunity attacks]; uses its
  reaction to make one weapon attack; gains a +N bonus to AC until the start of X's next turn). A line read by no wording is named in a note.
- `readCoin` also reads "Roll a d20. On an even / odd number, … On an odd / even number, …".

## H. Charges (docs/ai-v2.md "Charges and reaction triggers")
- Condition **`charge: n`** or **`{ ft: n, size: 'Large' }`** (onHit): it walked at least n ft this turn and ends at least n ft closer to the target
  than where its turn started ("moves at least 20 feet straight toward a creature and then hits it"); `size`: the target is that size or smaller.
  Straightness is not traced; a teleport is not a walk. The parser always pairs it with `ownTurn`.

## I. Common monster traits (runs/traits/REPORT.md)
- Conditions (`onHit` and `beforeAction`): **`targetNearAlly: n`** (the target, or every target of the action, has a standing creature of the holder's side, not itself, within n ft of the target and not incapacitated: Martial Advantage, Sneak Attack), **`targetHurt: true`** (the target has lost hit points: Blood Frenzy), **`sneak: true`** (onHit: the attack roll had Advantage, or the target is near an ally and the roll had no Disadvantage: monster Sneak Attack).
- Engine flags: `ext.undeadFortitude` (damage that drops the holder to 0 HP calls a Con save, DC 5 + the damage, unless the damage is Radiant or from a critical hit; a success leaves it at 1 HP; `damage`, `core.js`) and `ext.relentless = { max }` (once a fight, damage of at most `max` that would drop it to 0 leaves it at 1 HP; `core.js`).
- Patterns: `martial-advantage`, `monster-sneak-attack`, `blood-frenzy`, `wounded-fury`, `dive-attack` (traits above plus `hpBelow`, `charge`); `undead-fortitude`, `relentless-monster` (the flags). Redirect Attack, Hydra heads and Troll limbs are section J.

## J. Redirect Attack, heads, limbs (runs/traits3/REPORT.md; rules and AI in docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs")
- `redirect-attack` (reaction or trait): "makes an attack roll against it … chooses a Small or Medium ally within 5 feet … swap places, and the ally becomes the target" (2024), or "targets it with an attack … chooses another goblin within 5 feet … swap places … becomes the target" (2014) → `ext.redirectAttack = { within, sizes, kind, sees }` (`sizes` the size words named, or none; `kind` the creature word of "another goblin"; `sees` from "can see").
- `multiple-heads`: "has N heads. Whenever X takes D damage or more on a single turn, one of its heads dies … grows G heads for each … unless it has taken T damage … regains H Hit Points when it grows new heads" → `ext.heads = { n, dmg, grow, stopBy, heal }`; `reactive-heads` ("For each head … beyond one, it gets an extra Reaction that can be used only for Opportunity Attacks") sets `ext.heads.oa`. The Multiattack that "makes as many X attacks as it has heads" gets `ext.perHead`.
- Regeneration: "dies only if it starts its turn with 0 Hit Points and doesn't regenerate" sets `ext.regen.hold` (`parser/traits.js`, the Regeneration reader).
- `loathsome-limbs`: "(N/Day) If X ends any turn Bloodied and took S+ Slashing damage during that turn, one of its limbs is severed … becomes a Y" → `ext.sever = { n, slash, into: Y }`; `parse` fills `creature` with Y's statblock from the same paste, else from the Library (`SRD_MONSTERS`), else leaves it out (the Exhaustion still counts) and says so.

## K. Held attacks, per-attack choices, free moves (Violana Minuzzi; docs/ai-v2.md "Violana Minuzzi")
- Condition **`beyond: n`** (with an `other` trigger): the other creature is at least n ft from the holder ("at least 15 feet and no more than 30
  feet away": `beyond: 15`, `within: 30`).
- Trigger **`moveEnds`** (a "near" trigger, needs `within`): a creature ends a walk within that distance of the holder (its own walk; a push or a
  teleport is not one).
- Effect **`shift: { ft }`**: the holder moves up to ft without provoking opportunity attacks, to the square its AI picks; nothing when its speed is 0.
- Routine fields: `ext.heldShot` (held attacks, docs/ai-v2.md), `ext.swingAlt: [names]` (a swing may be one of these instead).
- Attack fields: `ext.pick: [{ name, onHit, critOn, extra }]` (an option chosen per attack), `ext.critOn` (crit range), `onHit.slowCap`/`slowLasts`
  (a stacking slow), `onHit.noOAvs` (no opportunity attacks against the attacker until the start of the target's next turn).
- Reaction field `ext.react.shift: n` (a move after the reaction) and `ext.react.sees` (only against a creature it can see).
- Coin calls: `ext.coin.call` ('heads' | 'tails': which call this action is), `after` (taken once the action is done); outcomes `attack`, `all`, `held`.
- Patterns: `held-attacks`, `pull-back`; readers: `readCoin` (calls), `pickOptions`, `readMultiattack` ("replace any of them with").

## L. A next attack's bonus (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained")
- Effect **`nextAttack: { n, to, vs }`**: n (a number or dice) added to that creature's next attack roll; `to` 'other' (the default: who hit it, on `onDamaged`) or 'self';
  `vs: 'holder'` only counts, and is only spent, on a roll at the holder. One source does not add to itself; the fight's end clears it.
- Pattern `gives-next-attack`: "Each time / whenever X is hit [by a melee attack], the attacker gains a +2 bonus [adds 1d4] to its next attack roll [against …]".
- `recharge` also takes `Legendary Resistance` and a pool's name.
