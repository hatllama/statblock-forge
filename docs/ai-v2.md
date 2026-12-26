# AI v2 — design (built so far: non-casters, full casters, and half and third casters)

Naming: "step 1", "step 2" and "step 2.x" are the finished work (they match the commit names). What is still to build
uses the phases in `docs/ai-roadmap.md` (phase 2 = hybrids, phase 3 = reactions, and so on).

The old tactical AI is a priority list (`choose`) wrapped in a square search with special cases
(`tacticalTurnInner`) and per-action vetoes. v2 replaces the *decision* for one creature's turn with three
separate layers. Rules, dice and turn mechanics are untouched: v2 decides, and the existing `turn` code carries the
decision out. Code: `js/engine/ai-v2-data.js` (`AI_BASE`, `AI_PROFILES`, `AI_TIERS`), `ai-v2.js` (scoring), `ai-boss.js` (the boss
tier) and `ai-v2-turn.js` (`v2TurnInner` … `v2Act`); the knowledge accessors are in `knowledge.js`, the reaction layer in `reactions.js`,
and `turn` (which carries a decision out) in `encounter.js`. Where this document says "the engine", it means those files (the engine was
one file, `tactical-engine.js`, until the cleanup pass of November 2026).

## Where v1 and v2 meet

- Turned on per run: `opts.ai = 'v2'` (both sides) or `{ party: 'v2', foes: 'v1' }`, beside `partyAI`, `know`,
  `morale`. Default (no `ai`) is the old AI, and with the flag off the engine plays exactly as before.
- Switch point: per creature at the start of each fight (`v2Setup` from `runEncounter`), so one fight mixes them.
  A creature uses v2 when its side has the flag, it has **no spellbook**, and it either plays `tactical` (the party
  by default, and monsters the parser marks tactical: Int ≥ 10) or names a profile in `ext.aiProfile`.
  Everything else — casters, `regular`/`beast` monsters without a profile — keeps the old AI.
- Delegated to v1 for the whole creature: bonus-action teleports (`ext.teleport`), zones/fog (`ext.zone`),
  swallowing, healing pools (`ext.pool`, Lay on Hands), heals or buffs aimed at allies. *(Step 1. Since step 2 heals, buffs and
  heal pools are scored by v2, and since step 3a every caster kind is on v2: "Hybrids" below.)*
- In `turn()` v2 takes these decisions: the pre-move bonus action (`v2Bonus 'pre'`: Rage…), move + action
  (`v2Turn`, same result shape as `tacticalTurnInner`: act / bonusDis / actionDis / dodge / dash / hide), Reckless
  Attack (`v2Reckless`), Steady Aim, the post-move bonus action (`v2Bonus 'post'`), re-aiming after the move
  (`v2Act`/`v2Aim`), Action Surge (`v2Surge`), and limited damage-cutting reactions (`v2ReactOk`, called from
  `damage()`). The replay's `intent` lines come from `v2Words` (posture + choice).

## Layer 1 — posture (`v2Posture`, a small decision tree)

First match wins; thresholds are `P.posture.*`. `hp` = own HP fraction; "near" = foes it can reach this turn.

| posture   | when | effect |
|-----------|------|--------|
| `retreat` | `hp ≤ retreatHp`, danger here ≥ `retreatDanger` × HP, **and** an ally can heal it or it can kite (ranged attack, faster than every melee foe) | risk × `retreatSafety`; offense × `retreatOffense` unless kiting |
| `recover` | `hp ≤ recoverHp` and a self-heal is usable (Second Wind) | self-heals get `w.recover` |
| `protect` | (melee only) a near foe stands next to a back-liner: caster, no melee, or under `protectAllyHp` | that foe +`w.pick` × (1 + `w.protect` × its DPR / 5) |
| `focus`   | a near foe is a caster or healer (`kCaster`, `kHeals`) — highest DPR per HP | +`w.pick` |
| `finish`  | a near foe should drop this turn (expected ≥ `finishAt` × `kHp`) — highest DPR | +`w.pick` × (1 + `finishBoost`) |
| `focus`   | a near foe is soft (`kMax` ≤ `squishyHp` × the foes' average) | +`w.pick` |
| `advance` / `engage` | nothing near / otherwise | plain scoring |

Without a healer, falling back only takes damage off the board, so a hurt martial with no one to patch it up fights on.

## Layer 2 — utility scoring (`v2Value` per action × target, `v2TurnInner` per square)

One score per (mode, action, target, square), all other-side facts through `k*` accessors (`kHp`, `kMax`, `kDpr`,
`kAc` via `hitChance`, `kSave`, `kMult` via `expected`, `kHeals`, `kAreas`, `kReach`, `kCaster`, `leftFor`):

- **damage** `min(expected, kHp + overkill) × (1 + kDpr/dprScale)`; **spill** for Extra Attack past a kill.
- **kill** chance it drops (smooth step on expected vs `kHp`) × `(kDpr × killRounds + 5)`.
- **control** riders and debuffs: chance to land × `effectValue` × (1 − kill chance) — Stunning Strike, Sap, a push
  that takes a foe off an ally. Concentration breaking (`concValue`), as v1.
- **focus** per ally already on it, how hurt it looks, healer, caster; **guard** (front-liners) per back-liner it threatens.
- **posture** pick bonus (above). Leaves alone foes our side has talked or laughed out of the fight, as v1.
- **bonus** the best bonus attack reachable from the square (Flurry, Martial Arts, a slot-1 Action Surge), or
  **Steady Aim**'s advantage when standing still, whichever is worth more.
- **risk** expected damage at the square next round (`v2Danger`: v1's threat model) × `risk`/`riskRanged` × hurt
  factor, **capped at its HP × downCap** (past that, more damage only means going down); **oa** opportunity attacks
  along the whole path; **spacing** bunching against known area attacks; **move** per step.
- **progress** for non-attacking modes: feet gained toward a target ÷ speed × its best hit × `progress`. Dodge keeps
  `1 − dodge` of the threat. So it Dashes in when the archers hit it anyway, and walks + Dodges when the last stretch
  is into a brute's reach. Dash is offered when nothing is in reach this turn.
- **Reckless Attack** (`v2Reckless`, per turn, a 1-round buff): advantage gain on this attack vs the extra hits it
  takes until its next turn, × `recklessDrop` when those could drop it. `reckless: 'always' | 'never'` overrides.

Areas (breath weapons) use `areaCatch` like v1, scored per square with `friendPenalty`.

## Layer 3 — resource pacing (`v2Pace`)

For a limited use (per-rest uses, `ext.resource` pools such as Focus Points, 1/day): fights still to come `F`
(`leftFor`; 0 for monsters; for short-rest pools at most the fights before the next short rest). A use costs
`base = costPerUse × own DPR × F/(F+1)` and, once this fight has used its share (`left at start / (F+1)`), gives up
`overTax` of its value — so it has to be clearly better than the free option. Fight in hand (`fightInHand`):
`base × easyFight` and at least `easyTax`; losing (`losing`): both × `losing`. Last fight of the day: `lastFight`
(near free). Limited reactions (`v2ReactOk`): only on a hit that uses `reactFull` of the reduction or would drop
it (× `reactDrop`), and worth the pacing cost. At-will and recharge abilities cost nothing.

## Settings (`AI_PROFILES`, `TacEngine.aiProfile(spec)`)

Plain, serializable: `{ posture: {…}, w: {…}, pacing: {…}, finishDowned, reckless }` (`AI_BASE` in the engine
lists every knob with a comment). Presets: `balanced` (default), `aggressive`, `cautious`, `protector`, `assassin`,
`berserker`, `skirmisher` — each is `balanced` plus a few overrides. A creature picks one with `ext.aiProfile`: a
preset name, or `{ base: 'name', w: { … }, … }` merged over it. Like `ext.ai` it lives under `ext`, which plain
exports ignore; the day format is unchanged. No v2 number lives outside this object.

## Martial features

Scored by v2: Rage (pre-move: rage damage × hits × expected rounds + halved physical damage), Reckless Attack (per
turn), Sneak Attack (in `expected`, ally-adjacent targets, Steady Aim's advantage), Cunning Action (bonus Disengage
and Hide-after-attack modes, as v1's), Action Surge (slot-1 "Action Surge" attacks from sheets/builds and
`ext.extraAction` surges), Stunning Strike, Flurry of Blows, Martial Arts, Focus Points and any `ext.resource` pool,
Patient Defense, Second Wind, Stone's Endurance-style limited reactions.
Kept on the old rule: at-will damage-cutting reactions (Uncanny Dodge, Deflect Attacks: first hit, as before),
Shield/Silvery-Barbs-style reactions and Lucky (decided inside `attackRoll`; step 3b scores them). Divine Smite: a rider on a hit since step 3a ("Hybrids").

## Casters (step 2)

### Who is a caster, and who stays on v1

`casterKind(tpl)` (engine, plain function) classifies a template once; `v2Eligible` reads it.

| kind | who | AI with the flag on |
|------|-----|---------------------|
| `none` | no spellbook (martials; monsters whose spells are plain X/day actions, like SRD 5.2 Mages and Priests) | v2 |
| `full` | a spellbook and `class.type` wizard, sorcerer, warlock, cleric, druid or bard; any **monster** with a spellbook (2014-style "1st level (4 slots)" statblocks); a PC with a spellbook and no class | v2 (caster terms on) |
| `half` | a spellbook and paladin, ranger or artificer | v2 (step 3a, "Hybrids" below) |
| `third` | a spellbook and any other class (Eldritch Knight, Arcane Trickster, a multiclass whose main class is a martial) | v2 (step 3a) |

`ext.casterKind` overrides the guess (`'full' | 'half' | 'third' | 'none'`). Multiclass sheets use the main class the
sheet reader picked. `kCaster` is unchanged: it is what the *other* side knows, not who v2 drives.

Still delegated to v1, for the whole creature: swallowing (`ext.swallow`) and dice pools that are not heals (`ext.pool`). Lay on Hands is a heal pool and plays on v2 since step 3a.
Everything step 1 kept on v1 for want of scoring (heals and buffs aimed at allies, bonus-action teleports, zones and
fog) is now scored by v2, for every creature v2 drives. Reactions (Shield, Hellish Rebuke, Cutting Words,
Counterspell-style cancels) keep v1's rules inside `attackRoll`/`cancelled`, as in step 1.

### One score, more kinds of option

The caster path is the same `v2TurnInner` square × option search; casters only add options and terms.

- **Options.** Every usable action-slot spell × every castable level: its lowest free slot, plus up to two higher
  slots when it has `upcast`/`upcastTargets`. Upcasting is a separate option, so it is chosen only when the extra dice
  or targets beat the higher slot's cost. The chosen level reaches `spend` through `u.castAt` (unset = lowest free
  slot, so v1 is unaffected). Cantrips are options with no slot cost.
- **Damage** (single target or area): as step 1, `min(expected, kHp + overkill)` × threat, plus the kill term.
  `expected` already applies the save (`kSave`, half on success), resistances (`kMult`) and the hit chance (`kAc`).
- **Area spells** are the sum over every creature caught: the target gets its full value, each other creature its
  **bare** value (damage capped by `kHp`, kill chance; no per-target focus or guard bonuses), so a nearly dead goblin
  adds what it has left, not a full goblin. Friendly fire is subtracted with `friendPenalty` (expected damage on the
  ally after its own saves and resistances, a big extra cost when it would drop, more for a downed ally) × `w.ffValue`
  × how much that ally matters (its DPR). Aim comes from `areaCatch`/`aimScore` per square, so moving to a square that
  catches more foes or fewer friends is part of the same search. No "area on one target" veto: one target is simply
  one term, and the slot cost usually makes it lose.
- **Control** (Hold Person, Hypnotic Pattern, Entangle, Faerie Fire): per-round value of the condition (`effectValue`
  for one round × `w.ctlRound`) × the chance the save fails (`kSave`) × the rounds it should last: repeat-save effects
  `(1 − (1−s)^R) / s`, whole-fight effects `R` (× `w.lull` when damage ends it), capped by how long the target is
  likely to stay up. `R` is the fight's expected remaining length. A condition that makes the foe easier to hit
  (Paralyzed, Stunned…) also counts our side's extra damage against it (`v2Expose`, step 2.10 below). A disabling condition on a creature with Legendary
  Resistance left (`kLegRes`, new accessor) is worth only `w.legRes` of that: the save gets bought off. Area control
  sums over everyone caught, single-target control does not; the target values decide which wins.
- **Healing** an ally: missing hit points restored × `w.heal` (× `w.healLow` under half), plus `w.healDanger` × the
  damage heading its way next round that would drop it. A **downed** ally: the "back in the fight" term `v2BackUp`
  (step 2.12, below), which replaces the flat revive bonus. Full-HP allies are never targets. Multi-target heals sum
  their best targets in range. Potions are heal options like any other: a bonus action on a creature within 5 ft.
- **Buffs** on allies (Bless, Shield of Faith, Aid): the per-round `effectValue` for that ally × the rounds it lasts,
  × `w.buff`, summed over targets; self buffs (Hex, Armor of Agathys) use step 1's `v2SelfValue`. Spells that conjure
  a follow-up attack (`ext.grantsBuff` + an action with `ext.requiresBuff`: Spiritual Weapon, Starry Form) add the
  follow-up's value × the rounds it should keep striking.
- **Fog and zones**: Fog Cloud keeps v1's valuation (the damage it stops ranged foes from dealing, minus our shooters'
  lost targets); difficult-ground zones add `w.zone`.

### Concentration

- `v2Holding(u)`: what u's running concentration is worth from now on: the per-round value of the effects it holds on
  foes and allies × the rounds they still have, plus the follow-up attack it keeps up, plus fog/zone value.
- A new concentration spell pays `w.concSwap × v2Holding(u)`: it only replaces the running one when it is worth more.
- Protecting it: at each square, `holding × P(fail a Con save)` for the hits expected there is added to the risk
  (`w.concRisk`), so a caster holding a strong spell stays further back, behind cover or out of reach.
- Engine fact, not changed here: Spirit Guardians, Moonbeam and Call Lightning resolve as one burst per cast (there is
  no per-round damage rule). v2 values them as the bursts they are; since they hold nothing afterwards, they never
  block another concentration spell. "Persistent zone vs burst" therefore only exists for held effects (control,
  buffs, fog, conjured weapons), and is handled by the holding/rounds terms above.
- Also an engine fact: Spiritual Weapon's conjured strike isn't tied to concentration here (its buff has its own id),
  so it keeps striking after the cleric concentrates on something else; v2 counts its follow-up strikes, not a holding.

### Slot pacing (layer 3, extended)

Slots are one pool counted in slot levels. Its budget is the levels left at the start of the fight, plus Arcane
Recovery's levels while a short rest is still ahead and it hasn't been used. A cast at level L costs
`base = pacing.slot × L × (1 + pacing.slotUp × (L − 1)) × F/(F+1)` points (8, 0.35: higher slots are scarcer, so each
level costs more; F = fights still to come, and for short-rest slots — warlocks — only the fights before the next short
rest). Once this fight has spent its share (`budget / (F+1)`) it also gives up `overTax` of its value. Losing: both
× `losing`. Fight in hand: base × `easyFight` and at least `slotEasyTax` (0.7) of its value — a slot rarely beats a
cantrip in a fight that's already won. No fight ahead (the last fight, or any monster): a slot still costs its best use
later in this fight, `base × clamp(rounds left × lastRound / slot levels left, lastFight, lastCap)` (`lastRound` 3 slot levels a round,
`lastCap` 0.5; both in `pacing` since the party AI audit of Dec 2026, before written into the code), so a caster with many slots
spends freely and one with a few keeps them for the target that matters. **A lost fight spends its slots** (step 2.7):
that last-fight price is also × `losing` when the side is losing. Before, only the "fights to come" path had the discount,
so a party losing the *last* fight (B2: a dragon with +14 saves, a race the party loses) died with a third of its slot
levels unspent, and kept a 3rd-level Lightning Bolt in the book to cast Magic Missile instead.

So a high slot is cheap against a crowd (its value grows with what it catches, the cost doesn't) and expensive on one
target: a swarm fight empties the area spells, a boss fight keeps them unless they beat a cantrip there too.
"Holds its spell slots" is logged when a slot option was worth more before pacing and a free option won after.
Calibration: in the harness's ogre fights a 3rd-level slot buys a Hypnotic Pattern or Fireball worth 50–75 points
against a cantrip's 5–20, which is why a slot level is priced well above step 1's per-use cost.

### Positioning

Casters are back-liners for risk (`riskRanged` × `w.casterRisk`) even when they carry a dagger; a spell attack in melee
pays `meleeShoot` like any ranged attack. A caster with heals left adds `w.healReach` per hurt ally a square leaves out
of its heal range. **Bonus-action teleports** (Misty Step, `ext.teleport`) are a mode (`jump`): from where it stands to
any free square in range with line of sight, no opportunity attacks, then the action from there (only non-slot options
when the teleport took this turn's slot). It is offered when a foe threatens the creature where it stands. It wins less often than v1's rule fired: Disengage escapes
for free, and Misty Step takes the turn's spell slot, so walking off (taking a weak opportunity attack) and casting a
levelled spell, or teleporting out of the reach of slow foes that hit hard, are what the numbers pick. Statblocks read
by the parser don't get Misty Step (it isn't in `js/spell-data.js`), so caster monsters can't use it yet.

### Bonus actions

`v2Bonus` scores bonus-action spells too (Healing Word, Spiritual Weapon, Shield of Faith, Hex, Mass Healing Word) and
heals and buffs on allies. The square search adds the best bonus option a square allows and respects the
one-slot-per-turn rule: an action that takes a slot only pairs with non-slot bonus options, so "Healing Word on the
downed Fighter + a cantrip" competes with "Fireball" on the same scale.

### Caster presets

`controller` (control and concentration up), `artillery` (area damage up, less friendly-fire tolerance, stays further
back), `support` (heals, revives and buffs up, healReach up). The step-1 presets set no caster weights, so martials play
exactly as before. Caster defaults live in `AI_BASE.w` (`ctlRound`, `lull`, `legRes`, `heal`, `healLow`, `healDanger`,
`revive`, `reviveRounds`, `buff`, `concSwap`, `concRisk`, `casterRisk`, `healReach`, `ffValue`, `zone`) and
`AI_BASE.pacing.slot`.

### Intent lines

"casts Fireball to catch 4 of them", "holds its slots for a fight still to come", "gets the Fighter back up with
Healing Word", "tries to Hold the Ogre, the biggest threat", "keeps concentrating on Hypnotic Pattern", "teleports out
of reach with Misty Step".

### Legendary Resistance and the burn plan (step 2.6)

**The strategy.** A boss with Legendary Resistance (LR, usually 3 a day) turns a failed save into a success. A party can
spend its cheaper control effects on the save the boss is bad at, force the LR out, and land a strong follow-up (Hold
Monster, Banishment, a big Hypnotic Pattern…) that would have been wasted. It is a judgment call between *burn* and
*race its HP*. It fails when the boss's saves are high across the board, when the party has few cheap effects, when damage
ends the fight first, and when the rounds spent burning cost too much incoming damage.

**The monster side (a rule, unchanged).** `saveRoll` already decides LR as a DM would, from the incoming effect (which
is public): it spends a use only when failing is *dangerous* — a disabling or crippling condition (`DANGER_CONDS`:
incapacitated, paralysed, stunned, unconscious, petrified, restrained, blinded, frightened, disadvantage on attacks and
saves), or damage that would drop it or take 10% of its maximum (25% of what it has left). It accepts everything else
(Bane, a Vicious Mockery, a plain Fireball). Rolls use the real numbers. So an effect only burns LR if it would hurt;
cheap harmless effects burn nothing. Step 2.6 changes no engine rule: logs with the flag off are identical, with or
without LR.

**What the party knows (`kLegRes`).** Open: the real count left. Blind and learn: nothing is known until a use is
seen, and then it is the typical three less each use seen (learn: or less the highest count seen on that kind earlier
today). **No size guess** (step 2.9): until a use is seen every creature is taken to have none, a Hill Giant and an
Adult Red Dragon alike. (Steps 2.6–2.8 assumed three on any Huge or Gargantuan unknown, which priced control on it at
`w.legRes` (0.2): a Hold Monster on a Wisdom −1 dragon with no LR was worth 12 instead of 49.5, so the party took the
damage spell; many Huge creatures have none.) The first control on a boss that does have LR is therefore cast at full
value; the LR it forces is a public event (`legSeen`, kind memory `legRes`), and from then on the usual discount and
the burn/race plan apply. Blind sees the same uses on the creature in front of it, so it also counts down once a use
shows; it just never remembers across fights. The weakest save comes from `kSave` per ability: open reads it, blind
assumes +2 (average) for every ability, learn infers it from the saves seen (`learnSave`). So blind can only burn on
an average-save guess, and learn finds the weak ability by casting at it.

**Martial control** (Stunning Strike, Sap, push riders) never went through this discount: `v2Value` prices a rider as
`pLand × effectValue × (1 − pKill) × w.control` on its own path and does not read `kLegRes`, so it was and is the same in
all three modes. Only spell-style `debuff` actions go through `v2Control`.

**The plan** (`v2Burn`, once per turn per side, cached; the posture layer's fight-level decision). It looks at the
boss with LR left (the one with most HP if several) and compares two estimates, in points of damage the party takes:

- **Race.** `H / P` rounds: `kHp` over the party's damage per round `P` (each member's best `expected` attack against
  the boss, so `kAc` and `kMult` apply; a slot spell counts 0.7, everything × `burn.eff` 0.75 for rounds lost to moving
  and support), times the boss's damage per round `D`: `kDpr` × `burn.share`, × a spread for an area attack (`kAreas`),
  and in open mode blended with what it has actually dealt this fight. Costs are squashed (`sat`) toward `burn.cap` × the
  party's HP, so "everyone dies either way" does not look like a tie of two huge numbers.
- **Burn.** The burners (below) cast instead of attacking; the others keep attacking and the boss keeps hitting.
  Each burner forces out `pFail = 1 − (21 + kSave − DC)/20` uses a round, so `Rb ≈ LR / Σ pFail` rounds. Then one round for
  the follow-up (the legal effect worth the most once LR is gone, by `v2Control` without the LR discount; ties go to the
  dearer slot, since the cheap ones burn). It lands with its fail chance, and if it does the boss is out (or crippled) for
  the rounds it should last (the save-each-round formula, × `concKeep`; `BURN_COND` says how much of its damage still comes and
  how much harder we hit), after which it is a race for what is left; if not, a round was spent and it is a race. Slots are charged
  at `burn.slotW` (0.5, because a race spends slots on damage too) × the pacing price (`v2Pace`).
- It burns when `race × burn.bias > burn + slotW × slots + burn.margin`. Ties go to racing. Recomputed every turn, it flips to
  racing as soon as the numbers flip (a streak of saves made, a burner downed or concentrating on something it holds
  (`burn.hold`), the boss low) and when LR is empty there is nothing to plan and the follow-up is simply the best spell.
- In learn mode, an ability whose save has not been seen on that kind yet is given `burn.probe` (3) of doubt in the cast's
  favour, so the first cast finds out; once saves are seen `kSave` takes over. Blind never probes: average saves, three LR.

**Roles are per creature, not a party switch.** A burner is a caster with a legal disabling effect that is not the follow-up
and fails the save at least `burn.minFail` of the time, not holding a concentration worth more than `burn.hold`. Sorted by
price (cantrip, then slot level, then `pFail`), they are taken until their `Σ pFail` covers the LR left. Martials and the
caster holding the follow-up keep doing what they do. The follow-up is not cast while LR is left (it keeps the 0.2 discount).

**Immune bosses (step 2.7).** `kImmune(u, t, cond)` (open: the sheet; learn: once an "is immune to being…" was seen;
blind: never) makes `v2Control` value a condition the foe cannot take at 0, so a caster aims at damage instead of a spell
that cannot work.

**Valuation.** In race mode, a disabling effect on a creature with LR left is worth `legRes` / the uses left × its normal value (step 2.11; `legRes` 0.4; before that a flat 0.2). In burn mode, for a burner and the effect the plan picked for it, the effect is worth what the
burner gives up (the best other option it has, net of its price) plus its progress, `pFail × perLR × burn.value`, where
`perLR` is what the whole burn saves (`race × bias − burn − margin`) shared out over the LR left. It is applied as a lift in
`v2TurnInner`, so it competes with damage on equal terms and the burn spell then goes through the same pacing cost as any
spell (cheapest first falls out of the burner order).

Two valuation fixes came with it, because the follow-up has to rank right to be chosen: a control that damage can save
the foe out of (Hideous Laughter, `ext.saveOnDamage`) is worth `shakeOff` (0.55) of its value, and Paralyzed/Unconscious is
worth `critBoost` (1.3) × (hits up close crit; replaced in step 2.10 by the allies' actual extra damage, `v2Expose`). These apply to every v2 caster, with or without LR.

**Profile.** `AI_BASE.burn = { bias, margin, minFail, hold, slotW, value, share, eff, cap, probe, minFollow }`, plain data.
`controller` leans toward burning (`bias` 1.3), `artillery` toward racing (`bias` 0.75). `bias: 0` is the step 2.5 behaviour.

**Intent lines.** "Cleric wants the party to burn the Adult Red Dragon's resistances first (3 left)" / "reckons the party
should race the Adult Red Dragon's HP" (once per boss when first decided and again on a flip), and "Wizard burns the Adult Red
Dragon's resistances with Tasha's Hideous Laughter" on each burn cast.

**Not modelled** (so the plan is conservative): a martial's rider (Stunning Strike) also burns LR as it lands — it still
does, it is just not counted; Counterspell-style cancels; the boss's allies. The harness (`tests/ai-compare.js`, scenarios B1–B6) has four
arms on the same seeds, v1, v2 with `burn.bias` 0 (`v2-`), v2 (`v2+`), and v2 with the bias forced up (`v2!`, to show what burning would have cost or won).

### Learn mode: boss HP, probing, Legendary Resistance (step 2.7)

Learn is the party's default knowledge mode. It starts as ignorant as blind and reads what it sees; the burn plan needs
three numbers it does not have at the start: the boss's HP, which save is weak, and how many LR it has. Blind stays on
racing on purpose: it knows nothing and learns nothing, so its plan is always "average saves, three LR, race".

**Boss HP (`kBossHp`).** The flat size prior (Huge 140) made a 256 HP dragon look like a short race. For the plan only, a
creature the party takes for a boss (it has LR left in the party's reckoning) starts from a bigger prior (Huge 200,
Gargantuan 320); once the party has seen something (bloodied, down: `hpLo`/`hpHi` from `learnHp`) the observed bounds take
over, and "not bloodied after N damage" already raises the floor to 2N. So the race estimate grows as damage goes in.
Nothing here is read from the creature's real HP.

**Probing (`v2BurnPlan` → `plan.probers`).** Where the plan says *race* only because an ability's save is unknown, a cheap
effect aimed at it is worth its information. For each ability the party has an effect for and has no save seen on, the
plan is recomputed as if that save were weak (`burn.probe` points of doubt); `swing` is what burning would then save over
racing. `voi = burn.probeP × swing × probeBias` (probeP: the chance an unseen save is weak, 0.35). The cheapest effect
for each such ability (cantrip, then low slot, then the likelier failure) is a probe when `voi` beats its price; at most
`probeMax` (2) a round, one per ability, so the party's Wisdom, Dexterity, … effects are spread. A prober is lifted in
`v2TurnInner` like a burner: it is worth what it gives up plus `voi`. Once a save is seen the ability is no longer unseen,
and `kSave` (via `learnSave`) takes over: weak → the normal plan burns; strong → the doubt is gone and it races. When
every ability it has an effect for has been tried and none is weak it stops probing. Open and blind never probe.

**Legendary Resistance.** Since step 2.9 there is no assumption of three on a Huge unknown (see "What the party knows"),
so the burn plan, and with it the probes, only start once a use of LR has been seen: the party's first control on a
boss is an ordinary cast at full value, and that cast is what shows the LR. Probes before that sighting no longer
happen (there is no boss with LR left to plan against). Open mode is unchanged.

**Profile.** `AI_BASE.burn.probeBias` (1), `probeP` (0.35), `probeMax` (2); `controller` 1.4, `artillery` 0.6. `probeBias: 0` turns probing off.

**Intent lines.** "Wizard probes the Adult Red Dragon's Wisdom save with Hideous Laughter".

### Control value: the party's turns against a held foe (step 2.10, part A)

**What was wrong.** On the no-LR, Wisdom −1 dragon (K2) the Wizard's Hold Monster scored 49.5 against a 5th-level slot priced
48, so it was cast about 1.6 times a day, usually late. Broken down by term at the round-1 decision (open mode):
denial `effectValue(Paralyzed) = 2 × kDpr + 8 = 38` × `ctlRound` 0.5 × pFail 0.8 = 15.2 a round, × `critBoost` 1.3, × 3.4
expected rounds (save at the end of each of its turns) × `concKeep` 0.75. The duration, the cap at the target's
expected life, the single concentration charge and the denied actions (kDpr × rounds) were all counted. The **allies'
side was not**: "attacks against it have advantage, and hits from within 5 ft crit" was the flat `+8` inside
`effectValue` (× 0.5 × 1.3, about 5 points a round), while the Fighter's and Barbarian's extra damage against a
paralysed dragon is about 30 a round. That is the term that made control lose to damage. The slot price (48 for a 5th
level in the last fight, `base × 0.5`) is the other half of the gap; it stays as it is (see the sweep below).

**The term (`v2Expose`).** For a condition that changes how hard our side hits (`EXPOSE`: Paralyzed, Unconscious =
advantage and crits from within 5 ft; Stunned, Petrified, Restrained, Blinded = advantage), the value of one round is
the extra damage the creature's side deals it: for each ally that can reach it next round (speed + range), its best
action attack's expected damage with the condition minus without (advantage on the hit chance unless it already has
it; × `w.critDmg` 1.6 for melee when hits crit), summed. It is capped at the condition's share of what the foe has
left, `kHp × gain / (gain + plain damage)`: when the party's plain hits drop it anyway (a goblin), hitting harder adds
little; on a 200 HP boss the cap does not bind. It is scored in damage units: × (1 + kDpr/`dprScale`) × `w.damage` ×
`w.expose`. Other-side facts come through `kAc` (via `hitChance`), `kHp`, `kDpr`.
- Counted once per cast: each ally attacks one target a round, so an area (Entangle) or a multi-target hold counts the
  exposure on its main target only (the others caught add their denial), and `v2Holding` counts the largest one.
  Without these two rules the first version had the Zaki party's Druid casting Entangle on Goblin Warriors in the
  day's opener: hard-day fell from 87% to 79% (paired seeds: 21 days lost, 5 won).
- `v2Control`: one round = denial (`effectValue` × `ctlRound`, as before) + pFail × exposure; then LR, `shakeOff`, the
  duration and the life cap as before. `critBoost` is gone (the crit is now counted where it happens).
- `v2Holding`: a held effect counts its exposure too (the effect is on; no pFail), so a caster keeps Hold Monster.
- Riders (Stunning Strike): `pLand × (effectValue × ctlRound + exposure) × (1 − pKill)`. Before, a rider counted
  denial at `effectValue` × 1 while spells counted it × `ctlRound` 0.5: one stunned round was worth twice as much from
  a Monk as from a Wizard. Now both are on one scale.
- `w.control` multiplies all of it (riders, pushes and spell control), plain data, swept by outcome below.

**Calibration.** `w.control` swept over 0.8 / 1 / 1.25 / 1.5 / 2 on K1–K8 (K8: the K2 dragon with a Bard, for
Hypnotic Pattern), B1–B9, A1–A8 and the step 1 / step 2 scenarios, 200 runs, same seeds. `controller` and
`artillery` scale it (1.25 / 0.8, both inside the range that held everywhere); no harness scenario uses those
presets, so they are not calibrated by outcome. Win % ± SE (v2 party; K rows per knowledge mode; B rows the v2+ arm),
"before" = the step 2.9 commit; only rows that moved are shown, every other scenario stayed within 1 SE:

| scenario | before | 0.8 | **1.0** | 1.25 | 1.5 | 2.0 |
|---|---|---|---|---|---|---|
| K2 open (no-LR dragon) | 71.5±3.2 | 79.5±2.9 | **80.0±2.8** | 81.0±2.8 | 82.0±2.7 | 82.5±2.7 |
| K2 learn | 49.5±3.5 | 67.5±3.3 | **73.5±3.1** | 78.0±2.9 | 77.0±3.0 | 80.5±2.8 |
| K2 blind | 0.5±0.5 | 17.0±2.7 | **25.5±3.1** | 32.0±3.3 | 30.5±3.3 | 29.5±3.2 |
| K8 open (with a Bard) | 60.5±3.5 | 69.5±3.3 | **67.0±3.3** | 69.0±3.3 | 68.0±3.3 | 67.5±3.3 |
| K8 learn | 20.0±2.8 | 46.0±3.5 | **48.0±3.5** | 49.0±3.5 | 48.5±3.5 | 46.5±3.5 |
| K8 blind | 2.5±1.1 | 25.0±3.1 | **27.0±3.1** | 35.5±3.4 | 34.0±3.3 | 32.5±3.3 |
| K3 / K5 learn (3 LR) | 44.5±3.5 | 48.5±3.5 | **42.0±3.5** | 40.5±3.5 | 38.0±3.4 | 37.5±3.4 |
| B3 (1 LR) | 54.0±3.5 | 57.5±3.5 | **59.0±3.5** | 59.5±3.5 | 61.0±3.4 | 63.0±3.4 |
| B4 open (damage-heavy party) | 78.5±2.9 | 78.0±2.9 | **78.5±2.9** | 78.0±2.9 | 69.0±3.3 | 68.0±3.3 |
| B4 learn | 72.0±3.2 | 73.0±3.1 | **67.0±3.3** | 63.0±3.4 | 63.5±3.4 | 64.0±3.4 |
| B2 / B8 learn (+14 saves) | 13.0±2.4 | 13.0±2.4 | **15.0±2.5** | 10.5±2.2 | 10.5±2.2 | 7.5±1.9 |
| A6 (boss and minions) | 78.5±2.9 | 81.0±2.8 | **80.0±2.8** | 79.0±2.9 | 77.0±3.0 | 68.0±3.3 |
| Zaki's party vs hard-day | 87.0±2.4 | 87.0±2.4 | **86.5±2.4** | 86.0±2.5 | 86.0±2.5 | 85.0±2.5 |
| worse / better beyond 2 SE | | 0 / 4 | **0 / 4** | 0 / 5 | 1 / 5 | 2 / 5 |

**Chosen: `w.control` 1.0.** The corrected term does the work; the multiplier stays neutral. 1.25 still passes the
2 SE test but leans on its edge (B4 learn −9, 1.9 SE); 1.5 and 2 lose B4 open and A6 (racing parties that hold instead
of hitting). Hold Monster on the no-LR dragon (K2 open): cast in 51% of days, first in round 1.65 → every day, round
1.0; on the Hill Giants (K1): never → 99% of days, round 1. Stunning Strike counts are unchanged (K6 4.0, K7 6.7 a day).

### What the party knows, and the day's length (step 2.10, part B)

**Ablation.** From learn and from blind, the party is given the true value of exactly one thing (boss HP, AC, save
bonuses, damage per round, resistances and condition immunities, the day's length) by swapping that one `k*` accessor
for the real number, in a harness script (no engine change). The table, ranked by win points recovered, is at the end
of this section.

**Day length (`leftFor`).** Fights still to come today, as the party reckons it:
- open: the real count (as before).
- learn: the real count too: the party knows the day's true length, total and remaining (a DM tells the table, or the
  party planned its day). `opts.expectFights` (a number: the fights the party expects today, counting this one and
  those already fought) overrides it: fight k (0-based) then has `max(0, expectFights − 1 − k)` to come.
- blind: an assumed length, `opts.expectFights` or `BLIND_FIGHTS` (the default, chosen from the numbers below), same
  formula. No floor: a blind party that has reached the end of the day it assumed spends what it has (the old guess,
  `max(1, 2 − fightNo)`, never believed the day was over, so it hoarded slots even in a one-fight day).
- before fight 1 (pre-fight buffs, `morningCasts`), "fights to come" is the whole day: the real total (open, learn) or
  the expected / assumed total.
Monsters still see their day as the fight in front of them (`v2Pace` uses 0 for them; `slotCost` prices them flat).

**War Table.** "Fights the party expects today": *exact* (default: learn uses the real count, blind its assumption) or
1–6. Saved with the other sim settings (`S.settings.expectFights`), passed through `simOpts()` to odds, single fights and
the replay; changing it clears the cached odds. Open mode ignores it.

**Ablation results** (after part A; v2 party, 200 runs, same seeds; win % change from the plain mode, then damage
dealt and slot levels spent; K2 = the no-LR Wisdom −1 dragon, K8 = the same with a Bard). Ranked by points recovered
(the mean of K2 and K8):

| truth given | blind K2 | blind K8 | blind mean | learn K2 | learn K8 | learn mean |
|---|---|---|---|---|---|---|
| (none) | 25.5±3.1, 190 dealt, 15.8 slots | 27.0±3.1, 184, 13.7 | | 73.5±3.1, 242, 18.1 | 48.0±3.5, 215, 14.7 | |
| boss HP | **+27.0** (211, 18.2) | +9.0 (193, 16.2) | **+18.0** | −3.5 (234, 16.4) | +4.5 (222, 15.7) | +0.5 |
| resistances / immunities | +8.5 (217, 13.4) | +17.5 (218, 11.8) | +13.0 | +0.5 (245, 18.0) | +6.0 (222, 13.9) | +3.3 |
| day length | +9.5 (198, 19.6) | +8.5 (194, 15.8) | +9.0 | −1.0 (242, 23.6) | +6.0 (221, 19.5) | +2.5 |
| save bonuses | +3.5 (199, 15.1) | +14.0 (200, 12.0) | +8.8 | +5.5 (247, 16.4) | +4.5 (224, 14.6) | **+5.0** |
| AC | +2.0 (204, 14.8) | +7.0 (198, 13.2) | +4.5 | +4.5 (246, 17.9) | +2.5 (221, 15.2) | +3.5 |
| damage per round | −10.5 (184, 15.2) | −14.5 (162, 13.2) | −12.5 | +0.5 (245, 18.7) | −17.0 (195, 14.7) | −8.3 |

Control casts per day (Hold Monster, Hypnotic Pattern, Laughter, Command): blind 0.77 / 1.10, learn 1.07 / 1.39
(K2 / K8); true saves raise learn to 1.96 / 2.31, true damage per round drops them to 0.35–0.89.

Reading it: blind's big gap is the boss's HP (the Huge prior is 140, the dragon has 256), then resistances and the day's
length. Learn already reads HP, AC and resistances well enough; its remaining gap is saves (it has to cast to learn
them). **The true damage per round loses points**: the harness dragon hits at a quarter of its real damage (15 a round)
while keeping its full HP, and the Huge prior (28) overstates it. Told the truth, the party values control (denial is
`kDpr` × rounds) and the boss's threat less and plays a long fight too cheaply. That is an AI weakness (the value of
ending a long fight sooner barely depends on the foe's damage), not a reason to keep a wrong prior.

**Day length, the change.** Learn knowing the day (the default): no win change beyond noise on a one-fight day (K2
73.5 → 72.5, K8 48 → 54) or on the harness's multi-fight days (all won or all lost either way), but it stops hoarding:
slot levels spent go up where the old guess of two more fights held them back (K2 18.1 → 23.6, K8 14.7 → 19.5, C-Day
11.1 → 16.3, C-Brute 7.0 → 9.9) and the party takes less damage (K2 182 → 150). With the change in the engine, K and B
learn/blind rows against part A alone: K8 learn 48 → 54, K4 learn 29 → 35.5, K2 blind 25.5 → 31.5, K8 blind 27 → 32,
B9 learn 6.5 → 4.5; nothing worse beyond 2 SE.

**Blind's default (`BLIND_FIGHTS` = 2).** Assumed totals tried in blind (win, slot levels): K2 old guess 25.5 / 15.8,
1 fight 35.0 / 19.6, 2 fights 31.5 / 16.3, 3 25.5 / 15.8 (= the old guess on one fight), 4 28.5 / 14.3; K8 27.0, 35.5,
32.0, 27.0, 30.0. On the multi-fight days (C-Day, C-Long, C-Brute, three-fight martial day, B9) every value gives the
same win rate (100% or 0%), so the cost of spending everything early is not measured there. 2 ("one more fight after
this one") takes most of the one-fight gain and keeps a reserve for a long day; 1 scored 3.5 points higher on the
one-fight days (within noise) but leaves a blind party nothing for fight 2.

**Priors (not changed).** The size priors are low: the Library's 47 SRD monsters average 61 HP for Medium (prior 32),
97 Large (70), 182 Huge (140, from only three: Hill Giant 105, Hydra 184, Adult Red Dragon 256). Raising them is a
one-line change, but three Huge monsters do not justify a number, it moves every blind and learn fight (and the old AI
in those modes), and the damage-per-round row shows that a more honest prior can make play worse until the AI weakness
above is fixed. Left for a decision with a larger sample (the full SRD 5.2 list, by size and CR).

### The threat estimate: learn mode reads strength, not size

**Status: adopted, the default for learn on v2 since step 2.11** (bloodied reading, part A; the threat score, part C; gate at the
end of this section). `opts.threat: 'bounds'` (harness `THREAT=bounds`) is the bloodied reading alone, `opts.threat: false`
(`THREAT=off`) the classic reading, both for comparing. The classic AI's logs do not move; the v2 learn logs move on
purpose, baseline `tests/fixtures/hashes-v2-learn.txt` (`AI=v2 KNOW=learn node tests/flagoff-hash.js`).

Decisions (the user's): blind keeps its size priors and may play badly; open is unchanged; learn stops guessing HP from
size. It judges how strong an enemy *seems* and reads HP from that. Applies when the side plays learn **and** runs AI v2
(`keen(team)`), so the classic AI's learn logs do not move; half casters in a v2 party share their side's estimate.
The score is the party's only (`threatOn`): a learning foe side keeps its size priors and gets the sharper bloodied
reading below.

**The score.** One number per kind of creature, on the CR scale, kept in the kind's record (`threat`, cached until new
evidence arrives).
- *Prior*: a typical creature for the party's level, shared out. `xp(level × crPerLevel) × (party size / 4) / enemies / crowd`,
  read back as a CR. `crowd` (`threat.crowd`) is the DMG's encounter multiplier: the same budget buys weaker creatures in a
  crowd (× 1.5 from 2 enemies, 2 from 3, 2.5 from 7, 3 from 11, 4 from 15). The party knows its own level and sees the head
  count. Nothing about the creature is used.
- *Evidence*, each read back as a CR through the table and averaged with the prior by weight; weights grow with the
  number of observations (`w × n / (n + half)`), so the prior fades as the fight goes on:
  attack bonus (most likely bonus given its hits and misses against our ACs, plain rolls only), the best save DC it has
  forced, damage per active turn divided by its observed hit rate (one victim per area), a sighting of Legendary
  Resistance (the median CR of the Library's monsters that have it), and, as floors that only pull up, the most attacks
  in a turn, the actions it has shown, and the conditions it inflicted.
- *Bounds win* (rule below): the score is moved to fit the HP bounds the moment they arrive, so a boss bloodied after 200
  damage is a strong creature for AC, saves and the race, not a weak one with a clamped HP number.

**From score to numbers.** `kMax` reads HP from the table at the score, inside the seen bounds; with both bounds it takes
their middle. `kHp`, `kFrac`, `kBossHp` and everything built on them (race estimate, pacing, "is the fight won") follow
through the same accessors; the size-based boss prior (225 / 400) is gone from learn. `kAc` takes its prior from the table
too (`useAc`), and the seen evidence works as before. `kSave` read one number for all saves at first, which hid the
harness dragon's weak Wisdom (K2 fell 72.5 → 56), so it was off; it now reads a column per ability, half way from +2 (see "Save priors by ability"). Damage per round (`kDpr`) keeps its size prior.

**The table (`AI_BASE.threat.table`).** Medians by CR measured from the SRD 5.2 Library (`data/srd-monsters.js`) with the
site's own parser, CRs grouped where a CR has few monsters, each column forced to rise with CR. Generated by
`node tools/build-threat.js` (rewrites the marked block in `js/engine/ai-v2-data.js`; rerun it when the Library or the parser changes).
Between rows it interpolates; a flat stretch of a column reads back as its middle.

**Bloodied is a disclosure.** At HP ≤ half of its maximum a creature is bloodied and the other side is told, both ways
(`seeBloodied`, the unit's `bloodied` flag, an "is bloodied" / "is no longer bloodied" line in the log). A keen side reads
that flag and what it did itself: `netLost` is the damage that got through (the hit as rolled, not cut to the HP left)
less the healing it saw. Bounds on maximum HP (`learnBounds`; `hpLo`/`hpHi` on the kind):
- not bloodied after N net damage: max > 2N;
- bloodied after D: max ≤ 2D, and max > D (still standing);
- down after D: max ≤ D;
- healing is seen too: still bloodied after a heal tightens the top, out of bloodied raises the floor;
- bounds that contradict each other mean something unseen happened (healing it could not see): keep the latest.
The classic path (`visLost`, cut to the HP left) wrote the exact maximum into `hpHi` on a kill and used `<` for half;
it stays for the classic AI so its logs do not move, and a keen side never reads it. So a kill bounds a kind's HP by the
hit as rolled, unless the last hit happened to be exact, which is a fair reading.

**The foes' side.** Where a foe side plays learn on v2, the same flag, `netLost` and bounds apply to what it sees of the
party; its starting numbers stay the size priors. Nothing else was added for it.

**Results (learn rows, v2 party, 200 runs, same seeds; `node tests/ai-compare.js` with `KNOW=learn V2ONLY=1`; accuracy with `ACCURACY=1`).**
Across 66 rows, against before: threat estimate 8 worse and 4 better beyond 2 SE (mean 72.7 → 72.4); bloodied reading alone
0 and 0 (72.8). Rows that moved:

| scenario | before | threat | bloodied only |
|---|---|---|---|
| Zaki's party, hard-day | 51.5±3.5 | **73.5±3.1** | 51.0±3.5 |
| Default party, hard-day | 89.5±2.2 | **94.5±1.6** | 91.5±2.0 |
| Caster: 2 Mages + 6 Guards | 35.0±3.4 | 40.5±3.5 | 35.5±3.4 |
| K2 / T1 no-LR dragon | 72.5±3.2 | 72.5±3.2 | 73.0±3.1 |
| K8 no-LR dragon, Bard | 54.0±3.5 | 55.0±3.5 | 53.0±3.5 |
| K3 / B5 learn, 3 LR dragon | 45.5±3.5 | **32.0±3.3** | 43.5±3.5 |
| K5 immune dragon, 3 LR | 44.5±3.5 | **32.5±3.3** | 43.0±3.5 |
| B2 / B8 learn, +14 saves | 14.5±2.5 | **9.0±2.0** | 14.0±2.5 |
| B4 damage-heavy party, 3 LR | 71.0±3.2 | **62.5±3.4** | 70.5±3.2 |

Accuracy (estimated max HP ÷ true, median): the lone dragon at round 3 reads 1.02 with LR, 0.93 without (old 0.65, 0.84);
the Medium brute at round 1 reads 0.60 (old 0.13). But at round 1 the glass cannon reads 2.84 (old 1.07) and the swarm 2.54
(old 1.50), and on hard-day's mixed foes round 5 reads 1.36 / 1.14 (old 0.99 / 0.88) with a 90th percentile above 2. After
the bloodied moment every scenario reads 0.99–1.05.

**Where it fails.** Strength shows through what a creature does, so an enemy whose offence and toughness disagree reads
wrong until the bounds arrive: the glass cannon, and the swarm, whose prior is about CR 1 where the goblins are CR ¼. The
harness dragon at a quarter damage is not read low, as expected beforehand: its attack bonus and save DCs are untouched,
so they carry the score. Hard-day's gain comes with worse accuracy, so part of it is overestimates making the party spend
more, not better reading.

**The gate (step 2.11).** All learn rows, 200 runs, same seeds, on the Part B code (`w.buffRounds` 2): nothing worse beyond 2 SE, so
adopted by the rule set for it. Bloodied reading → threat estimate:

| scenario | bloodied | threat | threat + crowd prior (adopted) |
|---|---|---|---|
| Zaki's party, hard-day | 51.0±3.5 | 73.5±3.1 | **70.0±3.2** |
| Default party, hard-day | 91.5±2.0 | 95.0±1.5 | **96.0±1.4** |
| Caster: 2 Mages + 6 Guards | 35.5±3.4 | 40.5±3.5 | **38.5±3.4** |
| A6 boss and minions | 78.5±2.9 | 81.0±2.8 | **81.5±2.7** |
| K3 / K5 / B5 learn, 3 LR | 58.5±3.5 | 55.0±3.5 | **55.0±3.5** |
| K2 / T1 no-LR dragon | 84.0±2.6 | 79.0±2.9 | **79.0±2.9** |
| K8 no-LR dragon, Bard | 53.0±3.5 | 55.0±3.5 | **55.0±3.5** |
| B2 / B8 learn, +14 saves | 16.0±2.6 | 14.0±2.5 | **14.0±2.5** |
| B4 damage-heavy, 3 LR | 74.0±3.1 | 68.0±3.3 | **68.0±3.3** |
| B9 learn, day | 7.5±1.9 | 6.5±1.7 | **7.5±1.9** |
| C-Caster monster | 73.0±3.1 | 68.5±3.3 | **69.5±3.3** |
| mean of 66 / worse, better beyond 2 SE | 74.5 | 74.7, 0 / 2 | **74.6, 0 / 2** |

The two better rows are one scenario listed twice (the Zaki day). The dragons give back 3.5–6 points each, all inside 2 SE, and they all lean the same way; against the code before step 2.11 they are
still up (K3 43.5 → 55, K2 73 → 79). The adoption rests on the rule, and the
hard-day gain is not better reading (see "Pacing and danger").

**Accuracy after it** (median estimate ÷ true at round 1): swarm 1.18 (2.54 before the crowd prior), Medium brute 0.60, the dragon 0.58, boss
with minions 0.23 (the Hill Giant reads as one of seven; bounds fix it by round 3), glass cannon 2.37. The glass cannon stays: it hits like what it reads as
until the first bloodied moment, and nothing general corrects that sooner. After bloodied every scenario reads 0.99–1.10.

**Run time.** Ms per day, no replay, alternating arms, 100 days: default party hard-day 168 → 212 (+26%), Zaki's party 176 → 160, K3 299 → 291,
swarm 217 → 216. So the +24% is one day, not the estimate: of the 4.4 s added over 100 of those days, `threat`'s own code is under 0.2 s,
and `los` + `areaCatch` (area aiming) are 3.3 s, with call counts level on the first 40 days, so a minority of days carries it.
Not cut: no cheap saving in the estimate, and area aiming is a separate job.

**Why it was not adopted at first.** The LR dragons lost about 12 points whatever the estimate said: `crPerLevel` 1.4 / 2 / 3 and
`legRes` 6 / 20 all left K3 at 32–33.5, and the party cast more control into LR (K3: control casts 1.44 → 1.90, LR burned 1.01 →
1.26, damage dealt 216 → 196). Step 2.11 found the cause elsewhere: heals losing to buffs in a long fight, see "Control against
Legendary Resistance".

### Control against Legendary Resistance, and what the LR rows were really losing to (step 2.11)

**The problem as reported.** With a realistic HP estimate the LR rows lost about 12 points (K3 45.5 → 32), and more
control went into LR. The numbers below say control was not the cause.

**Diagnosis** (K3 learn, bloodied reading, 200 runs; per caster decision with control available on the dragon; `full` is
the best control's value with no LR, `disc` with it, `alt` the best other option net of its price):

| state | decisions/day | control picked | full | disc | alt | plan on |
|---|---|---|---|---|---|---|
| no LR seen (3 left) | 4.00 | 26% | 44.0 | 46.7 | 53.1 | 0% |
| 1 seen (2 left) | 6.88 | 3% | 21.2 | 8.1 | 50.2 | 6% |
| 2 seen (1 left) | 0.46 | 26% | 19.5 | 9.8 | 55.7 | 62% |
| 3 seen (0 left) | 0.50 | 10% | 24.0 | 27.6 | 43.2 | 0% |

- Before the first sighting: 1.05 casts a day, nearly all round 1, nearly all Hold Monster at 5th level (0.94). LR ate 0.75,
  0.30 passed, none landed.
- After it: 0.37 casts a day (threat estimate: 0.85), almost all Command; 0.04 landed.
- Pile-on: 0.01 casts a day shared a round with another after the sighting. Not a problem.
- The burn plan was still running in learn, against the user's decision: on at 62% of the decisions with one use left
  (68% with the threat estimate).

**The fixes that were asked for.**
- *Priced by uses left.* A failed dangerous save is bought off while uses remain, so a cast into a creature with L uses left
  lands nothing and buys one use of the L: `per × w.legRes / L`, in place of a flat `× 0.2`. `w.legRes` swept 0 / 0.2 / 0.4 /
  0.6 / 1 / 1.5 with the plan off: flat from 0 to 0.6 (K3 44 throughout); 1 costs B5 open a point or two, 1.5 costs it 9.5.
  **0.4**, the middle of the flat range (2 uses left reads as the old 0.2).
- *No burn plan in learn or blind.* `burn.modes`, default `['open']`. K3 44 with or without it at the bloodied reading (45.5
  with it), so nothing was lost by honouring the decision. The probing code stays dormant behind it.
- *The first, unavoidable cast.* Tried as a doubt on control at a creature that has shown neither LR nor a failed
  dangerous save, scaled by its share of the HP left. Doubt 0.2 / 0.4 / 0.6: K3 43.5 / 41.5 / 46; K2 73 / 65 / 61; K8 53 / 51 / 43.
  It costs the no-LR bosses far more than it saves, so it was dropped and the cast stays at full value (0.75 uses a day
  for a 5th-level slot, the price of not assuming LR).
- Together: no row moved beyond 2 SE in learn, open or blind. Safe, and not the cure.

**The real cause.** B2 (+14 saves) lost the same 5 points with no LR used at all, so it had to be something else. Actions a day,
K3, bloodied reading against the threat estimate: Cure Wounds 0.86 → 0.36, Healing Word 0.99 → 0.63, Mass Healing Word
0.47 → 0.23, Preserve Life 0.68 → 0.47, Bless 0.90 → 1.29. A buff was worth one round × the fight's expected rounds, up to 8; a
heal is worth the HP it gives back now. So the longer the party expects the fight to be, the more Bless beats healing, and
the party dies sooner (7.7 → 7.0 rounds) with less dealt. The realistic HP number only exposed it.

**A buff's horizon (`w.buffRounds`).** A buff is counted at most this many rounds ahead: `R = min(rounds, buffRounds)`.
Measured: damage, not value. It says how far ahead a concentration buff can be banked on against the same turn spent
healing. LR rows, learn, 200 runs, same seeds:

| scenario | before | 5 | 4 | 3 | **2** | w.buff 0.85 | 0.7 | 0.6 |
|---|---|---|---|---|---|---|---|---|
| K3 / B5 / K5 learn, 3 LR | 44.0 | 44.5 | 45.5 | 53.0 | **58.5** | 50.0 | 57.5 | 59.5 |
| K2 no-LR dragon | 73.0 | 73.0 | 73.0 | 75.0 | **84.0** | 76.0 | 80.0 | 84.5 |
| K8 no-LR dragon, Bard | 53.0 | 53.0 | 53.0 | 53.0 | **53.0** | 53.5 | 53.5 | 54.0 |
| B2 / B8 learn, +14 saves | 14.0 | 14.0 | 14.0 | 15.5 | **16.0** | 13.5 | 14.0 | 15.5 |
| B4 learn, damage-heavy | 71.0 | 71.0 | 71.0 | 71.5 | **74.0** | 71.5 | 72.0 | 72.5 |
| B9 learn, day | 4.5 | 4.5 | 5.0 | 7.0 | **7.5** | 4.5 | 6.5 | 7.5 |
| B5 open | 51.5 | 52.0 | 52.5 | 56.0 | **60.5** | 49.5 | 55.5 | 56.0 |

Chosen **2**: it cuts the term that was wrong rather than every buff. 1.5 is no better (K3 59.5, K2 85.5 learn; K2 87.5 open
against 89.5). Whole table, against the priced-LR code above, 66 rows, 200 runs, nothing worse beyond 2 SE in any mode:

| mode | mean | worse / better beyond 2 SE | rows that moved most |
|---|---|---|---|
| learn | 72.8 → 74.5 | 0 / 5 | K2 73 → 84, K3 44 → 58.5, K5 44 → 58.5, K4 37 → 44.5 |
| open | 77.6 → 79.6 | 0 / 6 | K2 80 → 89.5, K3 51.5 → 60.5, K4 46 → 67, K5 53.5 → 74.5, B7 29.5 → 42 |
| blind | 67.2 → 67.8 | 0 / 1 | B5 learn |

K3 learn after it: Cure Wounds 1.29, Healing Word 1.11, Mass Healing Word 0.58, Preserve Life 0.86; damage dealt 217 → 230, deaths 0.32
→ 0.22. Control still gets cast on a boss with no LR, more than before: K2 1.19 → 1.65 casts a day (K8 1.58 → 1.58). The party stops
casting control into a dragon it has seen use LR (0.37 → 0.00 after the sighting), first cast unchanged (1.17 a day). Open's burn plan
is unaffected: K3 open 51.5 → 60.5. Not capped: `v2Holding` still counts a running buff over the full rounds, so a caster keeps a buff it
already has; the sweep was measured that way.

**Not done.** A rider (Stunning Strike) still has no LR term: a martial's rider into LR is valued as if it lands. Nothing here measured it.

### Pacing and danger: the hard day (step 2.11, diagnostic only)

**The claim tested.** On Zaki's hard day the threat estimate gained 22 points with worse accuracy, which suggested a party that
hoards on hard days and an overestimate that makes it spend. **It does not hoard, and the estimate does not change what it spends.**
Per fight, 200 runs, step 2.11 part A code (bloodied reading / threat estimate; the share is what pacing allows the fight before the tax):

| fight | reached | won | party HP start → end | slot levels start | spent | share | limited uses spent |
|---|---|---|---|---|---|---|---|
| 1 Ogres, goblins | 200 / 200 | 100 / 100 | 100 → 89 / 87 | 29.0 | 10.1 / 10.3 | 25% (7.3) | 4.8 / 4.7 |
| 2 Troll, wolves | 200 / 200 | 100 / 100 | 89 → 82 / 87 → 81 | 19.0 | 4.8 / 4.9 | 33% (6.3) | 4.5 / 4.6 |
| 3 Mage, Priest, 4 Goblins | 200 / 200 | 54.0 / 77.5 | 82 → 19 / 81 → 42 | 14.3 / 14.1 | 5.9 / 6.2 | 50% (7.1) | 5.2 / 4.8 |
| 4 Owlbears | 108 / 155 | 94.4 / 94.8 | 36 → 37 / 55 → 51 | 7.8 / 8.3 | 5.2 / 5.3 | 100% | 4.3 / 3.8 |

Slots spent match to within 0.3 levels in every fight, and fight 1 runs over its share. Fight 3 decides the day, and round 1 of fight 3
decides that: party HP at round 2 is 29% against 46%.

**Does pacing respond to danger?** Yes, fast. `losing` is on before party HP reaches 60% (0.8 rounds before it, in fight 3). Share of caster
decisions spending a slot, fight 3, by party HP: ≥75% 59%, 50–75% 73%, 25–50% 91%, under 25% 94%; a slot's price falls from 8.1 to 2.2.
But it can only respond to damage already taken, and here most of it arrives in one blow: the Mage's Cone of Cold deals 110 a fight in rounds 1–2
(62 with the estimate). The 10 slot levels left on a lost fight are casters who went down before their next turn, not caution.

**The cause.** Who the party hits first. Hits in round 1: Mage 4.07 → 4.75, Priest 2.30 → 3.15, Goblins 2.86 → 2.12; Hold Person 0.20 → 0.37; so the
Mage casts its Cone of Cold in round 1 far less often. The size prior reads a Goblin at 15 HP, a soft target the posture picks (`finish`, `squishyHp`), and in round 1
the party cannot yet know which foe is the caster (`kCaster` needs a cast seen). The estimate reads everyone alike, so the goblins stop soaking up the opening.
Proof by ablation, no estimate: only raising Small foes' unseen HP to 32 takes the day from 51.0 to 66.5, slots spent unchanged. Tried on pacing instead:
`fightInHand` off in round 1, 53.5; slots 40% cheaper and untaxed in round 1, 57.0 (fight 3 63.5, fight 4 89.8: it borrows from the end of the day). Both inside noise of 51.

On the final code, with the estimate on, the same round-1 slot discount makes it worse: 70.0 → 66.0 (fight 4 starts with 5.5 slot levels against 8.6).

**Proposal (not built).** Leave pacing alone. Raise `SIZE_PRIOR.Small.hp` from 15 to 32 (for v2 it only reaches blind, now that learn uses the estimate).
Measured by ablation on the final code: Zaki's hard day under blind 47.5 → 68.0. Expected elsewhere: blind rows with Small swarms may spend more on goblins and lose a little; a full blind table is needed first (the classic AI reads the same prior, so its blind and learn logs would move: that needs the user's call).

### Downed allies: back in the fight (step 2.12, part A)

A heal priced by hit points restored is tiny for an ally at 0. What it really buys is the ally's next turns and the end
of its death saves. `v2BackUp(u, a, t, ctx, amt)` values that, in points of damage like everything else:

```
hp      = what the heal leaves it with
hit     = damage it would take next round if it stood up: the larger of v2Pressure and its adjacent foes' kDpr × 0.6 × backFocus
turns   = min(rounds left, backFirst + hp / hit)                 // it may get a turn even if it drops again at once
round   = its DPR, or backHealer if that is more and it can still heal
pDrop   = min(1, hit / hp)                                       // dropped again next round
up      = round × turns × backRound
life    = backLife × (1 + backDay × fights left)
saved   = deathOdds(left down) − pDrop × deathOdds(down again)   // the avoided death, less the chance of paying for it anyway
value   = up + life × saved
```

- **`deathOdds(s, f, rounds, hit2)`** is the exact chance of dying from `s` successes and `f` failures within `rounds`
  turns (a small table walk, no dice, no search): 40% one failure, 5% two, 5% back up, 50% a success, plus `hit2` a
  round for an attack on it that lands two failures. A stable ally only dies to attacks. Fight's end ends the risk,
  so a short fight leaves little to save.
- **`hit2`**: left down it is `backFinish` × adjacent foes (nobody can know a foe's policy on the downed, so it is a
  weight, not a read of `mayHitDowned`); after a second drop, `backFinish2` × adjacent foes, because foes that spare a
  first-timer do finish someone on the second drop (`mayHitDowned`).
- **The focus risk** is `hit`, and it costs twice: fewer turns up, and `pDrop` taking back the avoided death. Next to
  three foes a 7-point Healing Word buys about one turn and little else; across the room it buys the fight.
- **Bonus or action** needs no rule. A bonus heal is added to the action's score, so it wins whenever the action still
  has a use (a cantrip pairs with it; the one-slot rule makes "Healing Word + cantrip" compete with "Fireball").
  A full-action heal has to beat the whole action, so it wins only for an ally worth it at low risk.
- **Potions** go through the same term, on any creature within 5 ft, bonus action, drawn from `ext.resources`.
- **Own-side facts** (`t.dpr`, `t.deathF`, the heal's dice) are real; foes' damage goes through `kDpr`.

Replaces `w.revive`, `w.reviveRounds` and the failed-saves bonus. New weights in `AI_BASE.w`: `backRound`, `backFirst`,
`backFocus`, `backHealer`, `backLife`, `backDay`, `backFinish`, `backFinish2`; `support` raises `backLife`.

**Healing Light joins v2.** `v2Eligible` sent a creature with a dice-pool heal (`ext.pool`) to v1 for the whole fight,
so Niko, the only member of Zaki's party with Revivify, was not on v2 at all. A heal pool is an ordinary heal to the
scorer: the amount is `a.amount` (the per-use cap), `doAction` rolls the dice. Swallowing still goes to v1.

**Why the flat bonus lost.** Measured before the change: a Cleric with Spirit Guardians up chose Spiritual Weapon (32–48) over Healing Word for
the bonus action. An ally's round was priced in plain damage while every attack carries the threat multiplier, so the first version of this term
made things worse (44% healed, D4 from 53% to 31%). `round` now carries the same multiplier (1 + the foes' mean `kDpr` / `dprScale`), and the sweep
below set `backRound`.

**Calibration.** `DOWNED=1 node tests/ai-compare.js [runs]` counts, per ally at 0 HP with a heal in reach of someone on v2, whether it was healed.
D scenarios: `node tests/ai-compare.js 200 '^D[0-9]'`, one or more allies dropped as fight 1 starts. `backRound` on D1–D9, learn, 200 runs: 2: 68.4,
3: 71.3, 4: 72.2, 5: 72.8, 7: 73.4; it flattens from 4, so 4. `backSoak` 0.5 to 1 and `backFirst` 0.75 to 1 moved nothing beyond noise.

Rate over every harness scenario plus D1–D9, 100 runs each (more events after, because Niko is on v2 and counted):

| mode | events before, healed | after | turns with a bonus heal, used, before | after | turns with only an action heal, used, before | after |
|------|----------------------|-------|---------------------------------------|-------|---------------------------------------------|-------|
| learn | 2848, 70.0% | 3106, 82.6% | 35.1% | 69.5% | 85.9% | 93.8% |
| open | 2839, 69.7% | 3123, 80.5% | 35.6% | 64.8% | 79.7% | 85.8% |
| blind | 3410, 61.2% | 3588, 82.8% | 33.0% | 70.9% | 63.6% | 92.8% |

Win ± 3.5 (D9 ± 2), 200 runs, same seeds, before → after:

| scenario | open | learn | blind |
|----------|------|-------|-------|
| D1 healer, downed Fighter | 71.5 → 86.0 | 68.5 → 87.0 | 70.0 → 84.5 |
| D2 downed Fighter beside 3 foes | 81.0 → 85.0 | 79.0 → 80.0 | 64.0 → 64.5 |
| D3 downed healer | 83.0 → 81.0 | 74.5 → 79.5 | 71.0 → 73.5 |
| D4 two downed | 45.5 → 64.0 | 55.5 → 65.5 | 42.0 → 68.0 |
| D5 potions only | 65.5 → 66.0 | 58.5 → 58.5 | 60.5 → 60.5 |
| D6 a day | 53.0 → 63.0 | 48.0 → 50.5 | 28.0 → 31.5 |
| D7 Zaki, Kraax down | 42.5 → 65.0 | 47.5 → 66.0 | 45.5 → 62.0 |
| D8 Zaki, Faithwalker down | 58.5 → 67.5 | 59.5 → 69.0 | 50.0 → 63.0 |
| D9 Zaki, hard day | 96.5 → 94.0 | 92.5 → 95.0 | 85.5 → 90.0 |

D2 is the focus risk working: next to three foes the heal is priced down and the row does not move. D5 does not move because potions were already
used (93% of chances before): the term had nothing to fix there. Whole table, 66 rows, 200 runs: nothing worse beyond 2 SE in any mode; learn 77.2 → 77.8
(1 better), open 80.6 → 80.8 (1 better), blind 69.9 → 71.7 (10 better).

### Revivify: a death keeps a slot (step 2.12, part B)

**How the dead carry today.** `kill` sets `u.dead`; nothing clears it. `runDay` keeps the same units from fight to fight:
`resetFightState` leaves `hp` and `dead` alone, and `place` takes the dead off the board. So someone dead in fight 1 is
still dead in fight 4. Hit points carry between fights too: only a `shortRest` restores them, a downed creature wakes at
1 HP as the next fight starts, and a lost fight ends the day.

**The rule.** Revivify (level 3, action, touch, a creature dead for no more than a minute, back at 1 HP; the 300 gp
diamond is assumed). It is `ext.revivify` on an ordinary heal action, War Table only, and never a turn option: `usable`
says no, as for morning buffs, so neither AI can pick it or aim it, and it cannot touch the living. `heal()` still does
nothing to the dead and every heal pool still skips them, so ordinary heals cannot bring anyone back.

**The reserve is created by a death, not hoarded.** Nothing is kept until an ally dies.
- `revivable(team)`: the dead who died this fight, within `REVIVIFY_ROUNDS` (10, the minute). Someone dead from an
  earlier fight is out of reach. Fled creatures do not count.
- `reviveDuty(team)`: each of them goes to the caster with the most slots that can cast it, standing casters first.
  It is worked out afresh every time, so a reserve lets go by itself when the ally is back another way, the minute is up,
  or another caster covers it.
- `v2Reserve(u)`: what `u` keeps: the slots, their levels, the ally.

**Out of the pacing share.** In `v2Pace` the kept levels leave the pool: `left`, `start` and the last-fight budget all
drop by them, so the caster's share of this fight shrinks. On top, a cast that would take the last slot that can cast it
pays `v2KeepCost`: `pacing.reviveLife` + the ally's DPR × `pacing.reviveDay` × fights to come, × `pacing.losing` when the
fight looks lost (`v2Doomed`: the side falls in under 1/`pacing.reviveDoom` of the time it needs to win; not `losing`, which is
true whenever someone is dead). That is a term, not a veto: a lost fight still spends the slot, because nobody casts Revivify after a
defeat. Lower slots are untouched.

Reactions have no scorer yet (phase 3), so `usable` keeps them off the last slot that casts it. That is the one hard stop,
and only on v2 creatures holding a reserve.

**The fight's end.** `endFightRevives`, in `runEncounter` before the `end` event, when the party won: each of the dead,
highest DPR first, is brought back by a standing caster with a slot, which it pays for. It is logged as a `heal` event, so
the replay shows it; `results.party[].revived` counts it, and a revived creature is not dead in the results. A
caster who is down when the fight ends has to be woken first: `wakeReviver` has someone standing spend a heal on it
(a slot, a pool die, a potion), inside the minute. With no one to wake it, that ally stays dead.

**v2 only.** The rule runs for creatures on v2 (`u.reviver`), so the old AI's logs do not change. Mid-fight Revivify is
not built: it would take an action and a 3rd-level slot for an ally at 1 HP on a square foes may now stand on, and the
scorer would need a separate target path, so it did not come out naturally.

**Results.** On natural play it almost never fires. On the Zaki day and the Cleric day (R1–R4), rows with and without Revivify are identical, 0.00
revived a day. In 141 deaths on two harder days (200 runs each), the caster was never standing with a slot: it had just died itself (70), was dead
(26) or down (33), or had no slot left (12, all Niko's). Monsters focus healers, so the
casualty usually is the caster. So R5–R7 start the day with a non-caster dead, 200 runs, win / PC deaths / revived a day:

| scenario | mode | no Revivify | Revivify, no `v2KeepCost` | Revivify and reserve |
|----------|------|-------------|---------------------------|----------------------|
| R5 one 3rd-level slot | open | 5.0 / 1.39 / 0 | 5.5 / 1.39 / 0.01 | **34.0** / 1.02 / 0.47 |
| | learn | 2.5 / 1.33 / 0 | 3.5 / 1.33 / 0.01 | **31.0** / 1.02 / 0.45 |
| | blind | 3.0 / 1.27 / 0 | 3.0 / 1.27 / 0 | **21.0** / 1.04 / 0.40 |
| R6 two 3rd-level slots | open | 9.0 / 1.33 / 0 | 59.0 / 0.78 / 0.77 | **68.5** / 0.67 / 0.91 |
| | learn | 6.5 / 1.30 / 0 | 51.0 / 0.79 / 0.73 | **63.0** / 0.69 / 0.92 |
| | blind | 2.0 / 1.28 / 0 | 51.0 / 0.83 / 0.78 | **56.5** / 0.82 / 0.90 |
| R7 Zaki, Kraax dead | open | 66.0 / 1.50 / 0 | 89.5 / 0.46 / 0.73 | **97.5** / 0.12 / 0.97 |
| | learn | 77.0 / 1.29 / 0 | 92.5 / 0.41 / 0.76 | **99.5** / 0.04 / 0.99 |
| | blind | 69.0 / 1.39 / 0 | 85.0 / 0.58 / 0.67 | **97.5** / 0.13 / 0.99 |

With one slot, the keep term is the whole difference: without it the Cleric puts the slot into Spirit Guardians and the ally stays dead. In R5 a win
needs the slot to last the fight, and a reserve can only keep a slot that is still there, so the rate stops near 45%.

**Who has it.** The spell data lacked it; it is in `CUSTOM` in `sheet-reader.js`. The Life Cleric build gets it as a
domain spell. Niko is the only member of Zaki's party who has it (a Celestial patron spell, from the sheet).

### Two audits: Entangle on one foe, Caustic Brew over Chromatic Orb (step 2.12, parts C and D; no code changed)

Zaki's party, 200–300 seeded runs. "Without" removes the spell from that caster's book, same seeds.

**Entangle on a single enemy (Faithwalker).** DC 13 Strength, 1st-level slot, concentration.

| day | mode | casts per run | caught 1 | landed | win with / without |
|-----|------|---------------|----------|--------|--------------------|
| Stone Golem (Str +6) | learn | 1.27 | all | 19% | 100 / 100 |
| Stone Golem | open | 0.25 | all | 26% | 100 / 100 |
| Young Red Dragon (Str +6) | learn | 0.62 | all | 29% | 85.3 / 84.3 |
| Young Red Dragon | open | 0.04 (13 in 300) | all | n/a | 83.3 / 84.0 |
| hard-day.json | learn | 0.27 | two thirds | 62% | 94.7 / 94.7 |

A typical decision: the golem, round 1, nothing held. Entangle 30.7 raw, 26.7 net; Thunderwave 21.9 / 17.9; Toll the Dead 7.6; Guiding
Bolt 8.1 / 4.1. Entangle leads the next option by a median of 8–9 points. The target value decides, as designed; `ext.minCatch` is read by
v1 only, on purpose (terms, not vetoes).

**Verdict: right in kind, wrong in learn against a strong boss.** A lone boss can justify it, and open shows that: it is cast 7% of turns on
the golem. Learn casts it five times as often, because `kSave` reads an unseen Strength save at the +2 prior when the truth is +6, so it prices
a 30% spell as a 50% one. On a boss with a poor Strength it would be the right call. The cost is one 1st-level slot and an action: no row moves
beyond noise with the spell removed, though Faithwalker deals less with it (golem 12 against 18, the three-fight day 31 against 36). Proposed
(not built): let learn's prior for physical saves follow what the threat estimate reads (size or the attack bonus shown), in `kSave`.

**Caustic Brew over Chromatic Orb (Eldar).** What the log says each cast really dealt, a Brew's whole burn included (learn, 200 runs):

| day | Brew L2 | Brew L3 | Orb L1 | Orb L2 | Orb L3 | targets per Brew |
|-----|---------|---------|--------|--------|--------|------------------|
| Young Red Dragon | 3.8 | 7.7 | 11.6 | 11.9 | 19.9 | 1.0 |
| Stone Golem | 3.5 | | 9.9 | 14.4 | | 1.0 |
| hard-day.json | 8.4 | 13.7 | 8.8 | 15.2 | | 2.0 |
| 3 Ogres | | 21.6 | 17.8 | 16.0 | 14.8 | 2.5 |

Eldar deals as much or more with the Brew taken out: dragon 15 to 18 (learn), 24 to 27 (open); hard day 182 to 186, 161 to 165; golem (open) 50 to
56. Taking out the Orb instead costs damage: hard day 182 to 174, 161 to 152; dragon (open) 24 to 19. No win rate moves beyond noise either way.

**Verdict: the preference is wrong, except for a 3rd-level Brew on two or three foes in a long fight.** The cause is the action's data, not
the scorer. The engine deals nothing when it is cast and 2d4 per slot level at the start of each covered creature's turn while concentration
holds. But `dpr: '4d4'` (upcast +4d4) is what the scorer reads, so a 2nd-level Brew counts as 20 damage now, and earns the kill term on top. At
round 3, a dragon on 17 HP and one round left: Brew 74, Orb 42, though the Brew cannot kill it this turn and its first tick averages 10 on a failed
save. Also, `v2Holding` knows nothing of a burn (`holding 0.0` in the logs), so 97 of 309 Brews on the dragon were cast while concentrating, for free.

The change this audit proposed is built: see the next section.

### A burn is scored as a burn (step 2.12, after the audit)

A spell with `ext.dot` (Tasha's Caustic Brew, Phantasmal Force) deals nothing when cast; the engine gives each creature that fails a tick at the start of
its turn while concentration holds. `v2Value` now reads that instead of `a.dpr`, which stays as it is for the rule (`_saveDmg`, what Legendary Resistance weighs):

```
tick    = expected(the action with the tick as its damage): chance of failing × the dice at this slot level × what its resistances leave
ticks   = min(w.dotMax, max(w.dotMin, ctx.rounds − w.dotLag)) × w.concKeep   // the first tick is on its turn, and concentration may not last
value   = min(tick × ticks, kHp + overkill) × (1 + kDpr / dprScale) × w.dot
```

- **No kill term.** A burn cannot drop anything on the turn it is cast.
- **Upcasting.** `castCopy` puts the tick at slot level L in `ext.dotAt`, so each slot level is scored with its own dice.
- **Holding.** `v2Holding` counts a running burn: its tick × the rounds left × `w.concKeep`, per creature burning, capped by `kHp`. So a new concentration
  spell, or a second Brew, pays for what it ends.
- The other caster terms stay: the area sum over a line, slot pacing, the risk of losing concentration where it stands.

New weights: `w.dot`, `w.dotLag`, `w.dotMin`, `w.dotMax`, `w.dotHold` (× a running burn's value in `v2Holding`). `expected`, which the old AI reads, is unchanged.

**The cap.** Without `w.dotMax` the Brew rows gained, but D7 and D8 (twelve foes) fell 7–13 points in every mode: `ctx.rounds` sits at its ceiling of 8 in a crowd, so a burn out-scored
Fireball's damage now. On those rows and E2, E3, E6, 200 runs, open, `dotMax` 9: D7 52, D8 55, E3 88; 4: 60, 64, 87; 3.5: 61, 67, 88; 3: 64, 66, 79; 2: 65, 67, 80. So 3.5.
`dotHold` under 1 only hurts (0.5: D7 47; 0.25: E3 70), and `dot` 0.6–2.2 stays within noise or worse, so both stay at 1.

**Results.** E scenarios (`node tests/ai-compare.js 200 '^E[0-9]'`, Zaki's party), win before → after, 200 runs, same seeds, ±3.5 (E1 ±2.5):

| scenario | open | learn | blind |
|----------|------|-------|-------|
| E1 Young Red Dragon | 86.0 → 86.5 | 86.0 → 88.0 | 86.5 → 85.0 |
| E2 the dragon + 2 Ogres | 66.0 → **73.0** | 69.0 → 68.5 | 65.5 → 62.5 |
| E3 2 Stone Golems | 77.0 → **88.0** | 78.0 → 83.0 | 68.0 → 68.5 |
| E4 7 Ogres | 100 → 100 | 100 → 100 | 100 → 100 |
| E5 24 Gnoll Warriors | 100 → 100 | 99.5 → 99.5 | 99.5 → 99.5 |
| E6 a day | 46.0 → 53.0 | 54.5 → 51.0 | 47.0 → 48.0 |

Damage per cast read from the log (learn, 200 runs), before → after: on the dragon a 2nd-level Brew 3.8 → 13.1 and a 3rd-level one 7.7 → 14.7, because a running burn is kept instead of thrown away (Orb
10–16 there); on 2.2–2.7 foes 21.6 → 26.5 at 3rd level. The Brew now gives about what the Orb does on one target and more on a line, so the choice no longer costs damage. On the hard day it falls from 76 casts to 52.
Whole table against the Part B commit, 83 rows (the 66, D1–D9, R1–R7 and the arms), 200 runs: nothing worse or better beyond 2 SE in any mode (means 78.3 → 78.3, 81.2 → 81.2, 72.7 → 72.8). No hash moved:
neither spell is in the hashed parties.

### The price of going down (after a bug report: Niko, two Young Green Dragons)

**What happened.** Niko, low and flying beside a dragon, chose a touch heal on a downed ally. Touching a creature on the ground means dropping to its height, so
`settleAltitude` took him out of the dragon's reach and drew an opportunity attack. The search priced none of it: `v2Danger.oa` walks the ground path only, and a change of
height is not on it. And a priced opportunity attack is only its damage, capped by nothing and with no cost for what going down loses, while the heal it buys is priced by
`v2BackUp` at everything the ally is worth. So the two sides of the decision were not in the same currency.

**The term.** The same "back in the fight" sum, for the actor:

```
altOa   = opportunity attacks from foes in reach at its height that are out of reach at the target's (touch options, airborne, v2Danger.altOa)
share   = (oa + altOa) × w.dropEdge / its HP                         // expected damage understates a hit that lands
pDrop   = clamp((share − w.dropFrom) / (1 − w.dropFrom), 0, 1)       // nothing until one attack can take a real share of what it has
own     = its round (as in v2BackUp) × min(rounds left, w.dropRounds) × w.dropRound + w.dropLife + what it keeps for a dead ally (v2KeepWorth)
cost    = oa + altOa + pDrop × own
```

So going down costs the actor's turns and, for the only caster with a reserve, the ally it would have brought back. It is one term on the option's score, not a rule, and it
applies to any move: walking off, a touch heal, an action Dash. Rising out of reach at the end of a turn still draws an unpriced attack (backlog).

The height price lands after a square's best option is picked, so a priced touch would hide a ranged option that needs no descent. When a touch carries that price the square also offers its best non-touch
option (`offAt(x, y, false, true)`), unpriced, and the two compete. On the dragons it is offered 170 to 279 times per 300 days and tops the touch beside it 67 to 129 times (Eldritch Blast over Healing Hands, Aid or Mind Spike over Cure Wounds).

New weights: `w.dropEdge`, `w.dropFrom`, `w.dropRounds`, `w.dropRound`, `w.dropLife`.

**`w.dropFrom`.** Without it, `pDrop` grew from the first point of damage, so every small attack near a healthy caster carried part of its worth and casters stopped closing:
"Caster: 2 Mages + 6 Guards", blind, went from 49.5 to 36. Other weights did not cure that, because the fault is the shape, not the size. At 0.25 the row holds (45, within 2 SE) and the
gains stay (blind D2 81, D3 84, D4 72, D7 81, D8 73); at 0.5 they shrink (77, 83, 72, 78, 71), so 0.25.

**Results** (200 runs, same seeds, ±SE per row, against the rules fix alone; committed party):

| | D1 | D2 | D3 | D4 | D5 | D6 | D7 | D8 | D9 | F1 | F2 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| open, before | 86 | 85 | 81 | 64 | 67.5 | 63 | 58 | 66 | 95 | 50.5 | 1 |
| open, after | 89 | 89 | 89.5 | 67 | 69 | 68 | 72 | 74.5 | 96 | 52.5 | 1 |
| learn, before | 87 | 80 | 79.5 | 65.5 | 59.5 | 50.5 | 63 | 72.5 | 94.5 | 54 | 5 |
| learn, after | 92 | 86.5 | 88 | 73.5 | 66.5 | 57 | 78.5 | 74.5 | 95 | 55.5 | 3.5 |
| blind, before | 84.5 | 64.5 | 73.5 | 68 | 60 | 31.5 | 65.5 | 60.5 | 91.5 | 51.5 | 2.5 |
| blind, after | 89 | 80.5 | 84 | 72 | 68.5 | 38.5 | 80.5 | 72.5 | 90.5 | 51 | 2.5 |

R5-R7 (ally revived included): open 34 → 35, 68.5 → 75, 97.5 → 98.5; learn 31 → 35, 63 → 68.5, 99.5 → 100; blind 21 → 22.5, 56.5 → 60, 98.5 → 99.

All 104 rows per mode: 0 worse beyond 2 SE; 4 better in open, 11 in learn, 12 in blind (means 78.0 → 78.9, 75.5 → 76.8, 70.4 → 71.8). Downed allies healed: learn 82.8 → 84.7%, open 80.5 → 81.5%,
blind 82.1 → 84.3%; bonus-action turns 69.3 → 69.7, 63.3 → 64.0, 70.3 → 72.0; action turns 92.2 → 94.1, 85.5 → 85.6, 92.2 → 92.6. Old-AI logs do not change.

**What it does not do.** It is a price, not a veto. In a set-up scene (Cleric at 12 HP, flying beside an 18-damage foe, the only ally dying below) the touch costs 91 of an ally worth 627, and
still beats the best option that stays up (514 against 466), so it goes down to heal. On Zaki's party against two Young Green Dragons (300 days per mode) going down to an opportunity attack on one's own turn
falls from 111 to 77 and attacks drawn from 503 to 366, but F1's win rate does not move beyond noise (50.5 → 52.5, 54 → 55.5, 51.5 → 51): the chain in the report is rarer, not gone, and
that fight is decided elsewhere.

### Save priors by ability (after a War Table log: Adult Red Dragon, learn)

**What happened.** Learn reads an unseen save at +2 (`kSave`'s prior) whatever the creature. A CR 17 dragon (Str +8, Wis +7) read as +2 on every save, so
Faithwalker cast Entangle (DC 15 Strength) twice, the second time dropping her own Fog Cloud for it, and Juniper cast Dissonant Whispers at 3rd level twice: each
priced as a 60% chance when the truth was 30% or less. The same cause as the Entangle audit above. The threat estimate already carries a save column
(`useSave`), but it is off: one number for all six saves hid the test dragon's weak Wisdom (K2 72.5 → 56).

**The change.** The threat table gets a column per ability (`str`, `dex`, `con`, `int`, `wis`, `cha`): the Library's median save bonus for that
ability by CR group, proficiency included (the parser's `ext.saves` holds all six), forced to rise with CR like the other columns
(`tools/build-threat.js`). `kSave`'s prior for an unseen save is that column at the kind's threat score, so a strong creature reads strong on the saves
strong creatures tend to have, and stays lower on the ones they tend not to. A save with no ability named reads the old `save` column. Evidence works as
before: each save seen pulls the estimate. `AI_BASE.threat.useSave` turns it on, `threat.saveShare` is how far the prior moves from +2 toward the column
(1 = all the way), so a sweep can find a middle if the full reading costs a weak-save row. Learn on v2 only (`threatOn`); blind and open, and the old AI,
do not change.

**Results** (200 runs, same seeds, against the tip before it, all 104 rows; open and blind do not move at any share, by construction):

| learn | worse / better beyond 2 SE | mean | K2 | K8 | T1 | K3 / K5 | B2 / B8 | B9 |
|---|---|---|---|---|---|---|---|---|
| before | | 77.7 | 79 | 60.5 | 79 | 61 | 27 | 17.5 |
| `saveShare` 1 | **3 / 0** | 77.1 | **69.5** | **53** | **69.5** | 55.5 | 25.5 | 15.5 |
| `saveShare` 0.5 (adopted) | 0 / 0 | 77.5 | 78 | 56.5 | 78 | 60 | 24.5 | 15.5 |

The full reading costs the same rows as the old single column did, for the same reason: the test dragons have a Wisdom of −1 where the Library's
strong creatures have about +7, so the party stops trying Wisdom spells it would have found work. Half way passes the gate and is adopted; it gains no
row, and the boss rows lean down by 1–4 points inside the noise.

**On the case that prompted it** (Zaki's level-5 party against the Adult Red Dragon, learn, 200 fights at a 60-ft gap): the party loses every fight in
about two rounds at any setting, so win rates say nothing. Dissonant Whispers into its Wisdom falls from 0.09 to 0.03 casts a fight; Entangle stays at
0.41–0.48 casts a fight. Two reasons it moves so little: in round 1 the dragon has shown nothing, so its score is the party-level prior (about CR 7, Strength
+3.5 at full share), and the top CR group is two monsters, the dragon and the Lich (Strength 0), so even a dragon read as CR 19 has a Strength column
of +5. Entangle's choice rests on its control value against the biggest threat more than on the save. A stronger prior there needs more data or a
different model, not a bigger weight.

**Not done (the user's call).** A name-based prior (a red dragon is fire-immune, a skeleton is weak to bludgeoning) would answer the round-1 Fireball,
but learn has never read a creature's name; it is a design question, not a fix.

### A touch from the air lands on the caster (same log, Niko's Healing Hands)

**What happened.** Niko, flying at 30 ft, planned Healing Hands on a downed ally and healed himself for 5. Not the stay-up option and not a
self-preservation term: `turn` re-aims (`v2Act` → `v2Aim`) before `settleAltitude` brings a flyer level with its target, and `v2Aim` measures reach in
three dimensions, so from 30 ft up the ally on the ground is out of touch and the caster itself is the only creature in reach. With nothing else in
reach it does nothing. A second gap: the planner counted a touch as reachable from any square within flat range, without the movement it takes to come
down, so after a full move there was no movement left to drop. In 300 dragon fights (learn, 60-ft gap) an airborne touch heal ended on the caster 11 times.

**The change.** (a) On v2, a flyer comes level with the creature it planned to touch before it aims again (one `settleAltitude` call, moved forward;
an opportunity attack that drops it there ends the action as before). (b) In `v2TurnInner`, a touch from the air needs `steps + |height to the target|`
within its move; where it does not fit, the square offers its best option that stays up instead (the same `offAt(x, y, false, true)` as the priced touch).
The old AI keeps its order, so its logs do not move.

### Reactions that need an attack roll (rules, same log)

**What happened.** Tacitus's Uncanny Dodge halved a Fire Breath (30 → 15) and Kraax's Deflect Attacks cut Fire Breath and fire rays. In 2024 both need an
attack roll that hits; Deflect Attacks also needs Bludgeoning, Piercing or Slashing damage. The engine fires any damage-cutting reaction on any damage
marked `attack`, and save damage was marked `attack` too (it still is, for "when damaged" triggers). Stone's Endurance has the same shape and rightly
works on any damage, so the engine cannot tell them apart without data.

**The change (rules).** A reaction can carry `ext.react`: `{ roll: true }` (an attack roll that hits) and `types: [...]` (the damage must include one of
them; untyped damage counts, as the engine cannot tell). Attack-roll damage now carries `roll: true` into `damage`. The sheet reader and the class builds
set it on Uncanny Dodge (`roll`) and Deflect Attacks (`roll`, bludgeoning / piercing / slashing); `parties/zaki-party-level-5.json` gets it too, and a
saved workspace is updated by name (`PARTY_FN_UPDATES[13]`). Both AIs' logs move where these reactions met a save or a fire ray.

### A death is the worst thing a heal can prevent (same log, Faithwalker's Cure Wounds)

**What happened.** Faithwalker healed Tacitus (one death-save failure) while Eldar stood at two. Set up with both in reach, the "death it avoids" part
did rank Eldar first (67.5% to die against 43.5%), but a death was worth `w.backLife` 40 points, while each one's rounds back for the fight came to about
1,460 (Tacitus) and 650 (Eldar). The stronger ally won whatever the failures, and the term measured a death over the whole fight, where the healer
can still reach the other one next turn.

**The change.** Two parts, both in `v2BackUp`.
- *A death costs what a dead PC loses*: its rounds for the rest of this fight and, for a party member, the fights left today, plus a life that a heal
  will not bring back (`w.deathLife`; a death needs Revivify or worse, not a Healing Word): `dead = round × (rounds left + w.deathDay × fights left × w.deathFightRounds) × w.backRound + w.deathLife`.
- *Urgency*: the chance it dies before this healer's next turn (`deathOdds` over one round, attacks included) times `dead`, weighted `w.deathNow`. The
  rest of the old "saved" term stays as it was. Two downed allies: the one about to die now carries most of its whole worth; the one who can wait carries little.
New weights: `w.deathNow`, `w.deathLife`, `w.deathDay`, `w.deathFightRounds`. Harness: `D10` (two downed, the weaker one at two failures) and `D11`
(the same, the stronger one at two).

**The weight.** The rounds-back term counts the whole fight for whichever ally is healed, though the other will usually be reached next turn, so the
urgency term has to outweigh a strong ally's head start. Set up with both in reach, the dying one is ranked first from `deathNow` 3 (Tacitus against
Eldar) and from 6–8 (a Fighter against a Wizard). On the downed rows the weight is flat from 1 to 8 (D10 learn 77 / 77 / 76 / 76 for 1, 3, 6, 8), so 8, the
value that ranks the dying ally first in both scenes.

**Results** (200 runs, same seeds, `deathNow` 8 against 0):

| | D10 | D11 | D10 deaths | D8 deaths |
|---|---|---|---|---|
| learn | 72 → 76 | 71.5 → 73.5 | 0.65 → 0.54 | 0.45 → 0.51 |
| open | 71.5 → 79 | 72.5 → 75.5 | 0.68 → 0.57 | 0.42 → 0.48 |
| blind | 73.5 → 77 | 69 → 74.5 | 0.54 → 0.51 | 0.50 → 0.46 |

All 104 rows per mode against the tip: 0 worse and 0 better beyond 2 SE (means 76.2 → 76.4, 79.3 → 79.4, 71.3 → 71.3). Downed allies healed: learn 85.6 →
86.6%, open 81.3 → 82.3%, blind 84.3 → 85.4%. D8's deaths lean up in learn and open, inside the noise. Logs: old AI unchanged; v2 2 of 96, v2 learn 2 of 96.

### Obvious immunities from a creature's name (learn, the user's decision)

**What happened.** Learn on first contact priced Fireball at full against an Adult Red Dragon (0.60 fire spells a fight before the first one showed
the immunity). A table knows a red dragon breathes fire.

**The change.** Learn on v2 (`keen`) reads a small table of names (`NAME_PRIORS`): a dragon's colour or metal gives its breath's immunity (red, gold,
brass: fire; white, silver: cold; blue, bronze: lightning; black, copper: acid; green: poison), and fire / frost / ice / storm in a creature's name gives fire,
cold, cold, lightning. `kMult` uses it until the kind has a seen record (`k.mods`), which then wins. Only immunities a table would call obvious; nothing
from size or type. Open, blind and the old AI do not change.

**Results** (200 runs, same seeds, against the tip before it): learn 0 of 104 rows worse beyond 2 SE, one better: E2, Zaki's party against a Young Red
Dragon and 2 Ogres, 68 → 76.5. Open and blind do not move. On the Adult Red Dragon (learn, 200 fights) fire spells cast into it before its immunity was
seen fall from 0.61 a fight to none. The Library holds only 47 monsters, so most of the table is not exercised by the harness; a name it gets wrong is
corrected the first time the kind takes that damage. Logs: no change (no fixture names a coloured dragon).

## Size as a real rule (rules, not AI)

Creatures have footprints (`FOOT`: Large 2×2, Huge 3×3, Gargantuan 4×4; `x,y` is the top-left square, `u.n` the side). Distance, reach,
occupancy, movement, walls, placement and the catch of an area already used the body. This pass audits the rest. A body-to-body test of any
kind tries the top-left pair first, so a Medium creature's test is exactly the old one: the Medium-only guard days (`medium-day` in
`tests/flagoff-hash.js`) keep their hashes.

| # | Mechanic | Before | Now |
|---|----------|--------|-----|
| 1 | Line of sight and line of effect | top-left square to top-left square (`los(u.x,u.y,t.x,t.y)`) | **fixed**: `losB` / `losU`, clear from any square of one body to any square of the other (seeing, reach round a corner, auras, chain attacks, reactions, hiding, a flyer's height for a shot) |
| 1 | Cover | walls, low walls (`T.cover`) and higher ground only; creatures give none | **fixed** for bodies: the least cover over all square pairs (the attacker picks its corner). Creature cover is still not modeled (it never was) |
| 1 | A flyer's height on the sight map | only its top-left square was in the air (`flyMap`) | **fixed**: its whole body |
| 2 | Area caught by a resolved area | the fast search checked every square of a body, the resolved area only the top-left square, so a big creature missed by its corner was searched as caught and then not hit | **fixed**: any square of the body |
| 2 | Cone, line or adjacent cube from a big creature | started at the top-left square, so half a breath fell inside its own body | **fixed**: starts from any square on the body's edge, pointing out of the body; `aimStraight` tries every edge square × 8 directions and keeps the best by `aimScore`. The area never covers the creature's own squares |
| 2 | Emanations and lingering zones that follow (Spirit Guardians, Wrath of the Sea) from a big creature | measured from the top-left square | **fixed**: from the body's edge (`spec.bn`), and a following zone keeps the body |
| 2 | Passive auras (Other 1/2 attacks) | targets by body distance already; the recorded aura squares and the War Table's dashed square were drawn round the top-left square | **fixed**: drawn round the body |
| 3 | Opportunity attacks and reach | provoked when the mover's body leaves the reach of the attacker's body (`adjacentEnemies` uses `gapTo` both ways) | **works**; tests added for a Huge attacker and a Large mover |
| 4 | Moving through creatures | allies always passable; every standing enemy blocks | **fixed**: a hostile creature's space can be passed if it is Tiny, two sizes apart or Incapacitated (2024 rule); another creature's space, ally or foe, is difficult terrain (costs double; it doesn't stack with rough ground); nobody stops in another's space (unchanged). The last two were the user's call: they change every log, Medium days included (see "Passable spaces" below) |
| 5 | Squeezing (a gap one size smaller, double cost, disadvantage on attacks, advantage against it) | a big creature cannot enter a gap narrower than its body | **fixed** in "Squeezing (December 2026)" below |
| 6 | Grapple and shove limits | `ext.grapple.maxSize` / `pushMaxSize` read against the target's real size | **works**; the statblock states the limit, so the grappler's own size is already in it |
| 6 | Shove direction | from top-left to top-left: a big pusher could push sideways | **fixed**: straight away from the pusher's body centre |
| 6 | A grappled creature moves with its grappler | the grappler moving away ends the grapple | **left**: dragging needs half speed for the grappler, a square for the dragged body each step, and the AI to value it; no grappler in the harness drags |
| 6 | Swallowed / engulfed | leaves the grid (`onBoard = false`), comes back out on the swallower's death | **works** |
| 6 | Carry limits | nothing in the engine carries anything | not applicable |
| 7 | Size change mid-fight (Faithwalker's Enlarge/Reduce) | cannot happen: `u.n` is set once; Enlarge is a buff of +1d4 damage, no size, reach or Strength advantage | **left**: needs a buff that sets `u.size`/`u.n` (with a fit check and a nudge when there is no room), restores them on expiry, advantage on Strength checks and saves, and the replay to carry the size per frame |
| 8 | Big flyers | the whole body stays on the grid at any height (nobody stands under a flyer), so landing always has a clear body | **works**, stricter than the rules (a flyer cannot hover over allies); hovering over others is **left** (occupancy would need height) |
| 9 | War Table tokens | token side from the same size table as `FOOT`; positions from each event's state | **works**: a test replays fights with Large, Huge and Gargantuan creatures and checks the frame cells equal the engine cells at every event |
| – | Legendary actions | planned with `_mn` (the side `distXY` measures from) of whoever's turn had just ended | **fixed**: the legendary creature's own body while it picks and acts |

Body-to-body sight answers for a big body are cached until anyone moves (`_lbC`), so the extra squares cost little. **Results:**
`tests/run.js` 436 → 479 checks (one per mechanic and size in "Creature sizes"; the wall and zone rule checks there now accept a line
from any square of a body), run time 92.1 s → 93.4 s on the same machine back to back. Logs: the Medium-only guard days do not move in any arm
(old AI, v2, v2 learn, v2 blind); every other day has a Large creature (hard-day's Ogres, Troll and Owlbears, bandit-day's Sand-Pit Worms, the
casters' Ogres, the Young Green Dragon), so 54 / 49 / 50 / 50 of 96 hashes change (old / v2 / learn / blind). `tests/fixtures/hashes-v2-learn.txt` is regenerated.

### Passable spaces (2024 rule, the user's decision)

"You can pass through the space of an ally, a creature that has the Incapacitated condition, a Tiny creature, or a creature two sizes larger or
smaller than you. Another creature's space is Difficult Terrain for you." `reachMapRaw` blocks a hostile creature only if it is none of those
(Incapacitated: `incap`, which includes Paralyzed, Stunned, Unconscious…; a creature at 0 HP was already passable). It marks every square
where the mover's body would overlap another creature, of either side, at 0 HP or not (`crowd`), and the movement search (`reachMapT`, now used
on open maps too) charges 2 for stepping there, as for rough ground (the two don't stack; a flyer pays it too, since nothing stands under a
flyer here). `moveAlongSteps` charges the same when the move is carried out. Ending in another's space stays impossible. A condition starting or
ending clears the cached movement maps (`_rmCache`), so a foe held by Hold Person opens a corridor at once.

**Results** (200 runs, same seeds, all families × open / learn / blind against the breath-spacing tip): 0 of 333 rows worse or better beyond 2 SE;
mean win 80.0 → 80.2 (open), 76.7 → 77.2 (learn), 71.9 → 72.1 (blind); the largest moves are the three-fight day open +7.5 and E6 open −7.0,
both inside 2 SE. Logs: every day changes, Medium-only guard days included (67 / 75 / 73 / 70 of 96 for old / v2 / learn / blind);
`hashes-v2-learn.txt` regenerated. `npm test` 484 → 488 checks, 78.0 s → 81.6 s back to back. The potion check ("fed to a neighbour") now plays
24 fights instead of 12: feeding still happens (14 times in 60 days against 16 before) but none fell in the first 12.

## Breath and cone spacing: area attacks priced in damage (v2)

**What was wrong** (dragon-fight audit). v2's spacing term (`v2Danger.spacing`) counted allies near a square, × a weight of
`min(3, dmg / 10)` × `w.spacing` 1.2: about 1–3 points a turn against action values of 50–400, so the cone caught 3 of 6, then 5 of 6.
It also ignored recharge: open read `kAreas`, which drops a spent breath until it recharges, and learn kept the cone at full weight while it was spent.

**The term.** For each area attack u's side knows an enemy has, the expected HP u's square costs the side on that enemy's next turn:

    P(ready on its next turn) × expected damage to one creature caught × (2 × (M1 − 1) + 1) / N

- **P** (`kAreasNext`, a new knowledge accessor; the old `kAreas` stays for the old AI). A recharge action: ready → 1; spent → the chance it
  recharges at the start of its turn, from the rules (`faces / 6`: 1/3 for Recharge 5–6). Open reads the real state. Learn and blind know only
  what they saw: ready until they see it used this fight, then the recharge chance (the roll is the DM's; a spent breath that did not come back
  looks the same as one that did and wasn't used). A limited-use area (a spell slot, uses): open 1 while it has them, 0 after; learn/blind 1. At will: 1.
  × `w.areaUse` (1: a ready area attack is used).
- **Expected damage to one creature caught**: its average damage × `w.areaSave` (0.75: half on a save, about half the saves made). Control areas count 8, as before.
- **M0, M1** (the marginal number caught; the body footprints and the Part 1 origins). The aims an enemy can take from where it stands: a cone,
  line or adjacent cube from each square on its body's edge × 8 directions (`bodyEdge`, `areaOnBody`); a sphere or placed cube centred on each of
  our creatures and on the square itself, within its range + move; an emanation round its body. M0 = the most of our other creatures one aim catches
  (any square of a body counts); M1 = the most one aim catches that includes u standing on this square (u + the others). The enemy's choice
  is an estimate: it picks a group of us in proportion to its size, so with N of us in its reach (u included) a group of g is hit with chance
  g / N and catches g² / N of us on average. The square's cost is what u adds: joining a group of M1 − 1 others raises it from (M1 − 1)² / N
  to M1² / N, so (2 (M1 − 1) + 1) / N creatures; alone, 1 / N; out of its reach, nothing.
  *Third version, rejected* (in the commit before this one): the chance was M1 / max(M1, M0), u's group against the biggest one only.
  With the party spread into ones and twos, standing alone still cost a whole creature, as much as joining someone, so no square was cheaper
  than another: in a learn dragon fight after the first breath the price at the chosen square equalled the cheapest reachable one in 33 of
  37 turns, and the same choice with the weight × 1000 picked the same squares. Learn's later breaths barely moved (2.25 → 2.22 caught).
  *First version, rejected:* the enemy always takes its best aim (cost = max(0, M1 − M0), 0 or 1). Each creature then saw no cost in joining a
  smaller group, groups grew until they merged, and allies caught per breath went up (S3 open 3.26 → 3.78; 9 of 333 rows worse beyond 2 SE).
- **Weighing it.** The cost is HP, so it is × the same `safety` as every other hit a square risks (`w.risk` for melee, `w.riskRanged` × `casterRisk`
  for the back line, more when hurt), × `w.areaRisk` (1). A martial closing on the dragon weighs one breath's share of HP at 0.45 against its
  attack's value, so it still closes; it picks the side of the body the others are not on. No cap; `w.spacing` (the old count weight) is gone.
  The old AI keeps its own spacing (`spacingAt`, `kAreas`), so its logs do not move.
- **Same code, other area attackers.** It runs on every enemy area attack `kAreasNext` reports: breath weapons, Fireball and Cone of Cold from
  casters (on either side: monsters on v2 spread from the party's Fireball the same way).
- **It may move first.** Besides the exact aims from where it stands, the enemy can move and then aim: any group of us it can reach (its move +
  the area's length, + range for a burst) counts as one aim, a group being the creatures within a cone's length less 5 ft, half a line's
  length, a burst's radius, a cube's side or an emanation's width of each other (body to body, `gapTo`). M1 takes the bigger of the two readings.
  Cones were half their length until the learn diagnosis below: a 30-ft cone is 30 ft wide at its end, and of 109 learn breaths that caught two or
  more of Zaki's party, 80 caught creatures 20–25 ft apart, which the half-length group (15 ft) counted as apart.
  The group sizes were tried on the dragon fights, K3 and the two Mages (200 runs, 3 modes): a burst's diameter made almost any spacing one group
  against Fireball, so the term only pushed casters apart (C-Caster monster open 76 → 63, beyond 2 SE); a third of a cone's length caught fewer
  breaths and lost S3 open (92.5 → 85); a burst's radius with half a cone's length was clean.
  *Second version, rejected:* aims from where it stands only. Creatures spent movement stepping just past its current reach (it moves 40 ft and
  then breathes), and the dragon fights leaned down (E2 learn 79 → 69.5, E6 open 63.5 → 52.5, beyond 2 SE).
- **Estimate, not lookahead.** No search of where it will move; its own share of the breath is also in `threat` (its best single action split
  among those in reach), a small double count left in on purpose.
- **Cost.** A Huge breather tries every edge square of its body, so the edge test is cheap: a cone or 5-ft line stays off the body exactly when
  its first square does (`offBody`, checked against the full test in 1536 cases), and a cheap "is the target ahead and in reach" test runs before
  `inArea`. A burst's catch skips bodies out of its reach before trying their squares. None of this changes a decision (hashes identical).
  Later (the user's run-time request): a big breather's candidate squares share most of their edge squares, so whether an aim from an edge square
  in a direction reaches the target, and whom it catches (an explicit area only: a guessed one rolls dice to order its targets), are kept until
  anyone moves (`_afC`); the "group around this square" count is one map per area per turn instead of a distance per ally per square. Hashes
  identical. ms per day (fastest of four passes, open, recorded) against the tip before this whole size/spacing work:

  | row | before | with the size, spacing and passable-space work | + these caches |
  |-----|--------|------------------------------------------------|----------------|
  | K3 (Huge harness dragon) | 183 | 196 (+7%) | 180 (−2%) |
  | E1 (Young Red Dragon) | 60 | 71 (+18%) | 65 (+8%) |
  | E2 (Young Red Dragon + 2 Ogres) | 99 | 118 (+19%) | 112 (+13%) |
  | S3 (Huge harness dragon vs six) | 114 | 147 (+29%) | 130 (+14%) |
  | S6 (flying Young Red Dragon) | 76 | 87 (+14%) | 83 (+9%) |

  Part of what is left is the fights playing differently (fight length, more aims tried), and the movement search, which is weighted on open maps
  since passable spaces.

**Scenarios** (`tests/ai-compare.js`, `^S[0-9]`): S1/S2 Zaki's party vs a Young Red Dragon on the ground, spread and clustered starts; S3 the
harness Adult Red Dragon (Huge, 60-ft cone, 0.35 damage), breath after breath; S4 a melee-heavy party (Fighter, Barbarian, Monk, Paladin, Rogue);
S5 two Hill Giants with a harness 20-ft stomp (Huge origin); S6 the flying Young Red Dragon, clustered start. Columns `caught/1st` and
`caught/2nd+` are party creatures caught by each foe area attack, the day's first use of it and the later ones.

**Results** (200 runs, same seeds, against the Part 1 tip; every family in all three modes, 111 rows each): **0 rows worse beyond 2 SE** in open,
learn or blind; better: E6 open 63.5 → 79, F1 open 57.5 → 70, F2 open 3 → 11.5, S6 open 71 → 85, S1 learn 92 → 97, B1/B3/B7 blind 0 → 2.5–3.
Mean win 79.5 → 80.0 (open), 76.7 → 76.7 (learn), 71.9 → 71.9 (blind). Allies caught per area attack, mean of the dragon rows (E1, E2, E6, F1, F2, S1–S6):

| mode | all uses | first use | later uses |
|------|----------|-----------|------------|
| open | 2.79 → 2.53 | 2.97 → 2.80 | 2.45 → 2.07 |
| learn | 2.89 → 2.88 | 3.25 → 3.25 | 2.25 → 2.22 |
| blind | 3.01 → 2.97 | 3.45 → 3.45 | 2.28 → 2.21 |

Learn and blind move little: they know nothing of the breath until they see it (the first use is unchanged by design), and once seen it is
spent, priced at its 1/3 recharge chance, so the later breaths gain only a third of open's effect. One row went the wrong way: S5's Huge giants catch more per stomp
(1.55 → 1.80 in open, not explained yet; the party wins 99.5–100% either way). Logs: old AI unchanged; v2 37, v2 learn 30, v2 blind 23 of 96
change (the days whose enemies have area attacks: medium-day's Mage, hard-day's Mage and Priest, the young dragon); `hashes-v2-learn.txt`
regenerated. `npm test` 479 → 484 checks, 121 s → 109 s back to back against the Part 1 tip (noise; the cheaper edge test also speeds Part 1's Huge
breathers). Harness ms per day against the original tip (open, recorded): K3 251 → 295, E1 101 → 124, E2 159 → 203, S3 175 → 256, S6 128 → 138.

### Learn's later breaths, and the giants' stomp (diagnosis and fix)

**What was seen.** After the first breath, learn's later breaths still caught 2.25 → 2.22 (a dragon in a user fight caught 5 of 6 after a
recharge), and S5's stomp caught more with the term than without (1.55 → 1.80, open).

**Diagnosis** (learn, Zaki's party vs the Young Red Dragon, 40 fights; for each party turn after the first breath, the price at the chosen square,
the cheapest square it could reach, and the choice with `w.areaRisk` × 1000). Not too small, not capped, not beaten by melee: in 33 of 37 turns
the chosen square already was the cheapest, and × 1000 chose the same squares. The price was flat. Two causes:
1. The formula compared u's group with the biggest one only (M1 / max(M1, M0)), so with the party spread into ones and twos, standing alone cost a
   whole creature, the same as joining someone. Fixed: the chance is the group's share of everyone in reach (above).
2. The group for a cone was half its length, but a 30-ft cone is 30 ft wide at its end: 80 of 109 learn breaths that caught two or more caught
   creatures 20–25 ft apart, counted as apart. Fixed: a cone's group is its length less 5 ft.
With (1) alone the later breaths fell little (learn 2.30 → 2.17); with both, 2.30 → 1.91 on the subset, every row inside 2 SE or better.

**S5.** The caught creatures were the martials beside the stomping giant (0.69 → 0.84 a stomp with the old formula): two martials on the same
side of the giant cost no more than one, so they bunched. With the fix, 1.80 → 1.61 (open; 1.55 before any spacing): the wider cone group now
counts a martial 15 ft from another as bunched, so a little remains.

**Results** (200 runs, same seeds, all families × open / learn / blind against the passable-spaces tip): 0 of 333 rows worse beyond 2 SE; better:
B4 open, E6 open (72 → 82), F2 open, the martials' Flyer row open and blind (+11), S6 open, K3/K5/B5 blind (8.5 → 16, one fight counted three times).
Mean win 80.2 → 81.1 (open), 77.2 → 77.6 (learn), 72.1 → 73.0 (blind). Allies caught per area attack, dragon rows:

| mode | all uses | first use | later uses |
|------|----------|-----------|------------|
| open | 2.63 → 2.34 | 2.91 → 2.69 | 2.14 → 1.78 |
| learn | 2.97 → 2.79 | 3.37 → 3.35 | 2.27 → 1.89 |
| blind | 3.11 → 2.92 | 3.61 → 3.59 | 2.26 → 1.86 |

Logs: old AI unchanged; v2 38, learn 22, blind 18 of 96 change (days whose enemies have area attacks); `hashes-v2-learn.txt` regenerated.

## Reactions as a layer (roadmap phase 3, step 3b)

Before this step Shield, Silvery Barbs and Lucky lived inside `attackRoll` behind fixed thresholds (Shield: the attack is 30% of its HP or the
creature is under 60%; Lucky: 30%; Barbs: 25%), the damage cutters fired on the first hit, Counterspell imported as an inert reaction, and a
melee creature with nothing in reach could only Dash or Dodge. A reaction is now an **option offered at a trigger**, scored like any other option
(rule 1, one currency: points of damage) by the `react*` functions below. A creature on v1 keeps its old thresholds, moved verbatim into
`reactBarbsOld`, `reactLuckyOld` and `reactShieldOld`, so old-AI logs do not change (`node tests/flagoff-hash.js`). One reaction per creature per round: `u.reaction` resets at the
start of that creature's turn, as before.

**Triggers and limit flags.** `reactKind(x)` reads a reaction action's shape (`ac` = Shield, `barbs` = Silvery Barbs, `cut` = Uncanny Dodge /
Deflect Attacks / Stone's Endurance, `counter` = `ext.counterspell`) and `REACT_ON` says what each is offered at. The data can narrow it with
`ext.react` (the field the "Reactions that need an attack roll" step added): `roll` (an attack roll that hit), `types` (the damage must include one
of these), and now `on` (`['hit']`, `['damage']`, `['spell']`, `['save']`) to override the kind's default. Uncanny Dodge and Deflect Attacks keep
`roll` / `types`: those limits are data, not code.

| trigger | where | offered to |
|---------|-------|-----------|
| `hit`: an attack roll that would hit | `attackRoll`, after the roll, before Mirror Image | Shield (the target), Silvery Barbs (any ally in 60 ft with line of sight to the attacker), Lucky (the target) |
| `save`: a foe's save that succeeded against our effect | `saveRoll` | Silvery Barbs (Lucky on a save stays the target's own) |
| `damage`: damage about to be taken from an attack | `damage` | Uncanny Dodge, Deflect Attacks, Stone's Endurance |
| `spell`: a foe casts within 60 ft | `doAction`, before the spell resolves | Counterspell |
| `reach`: a foe comes within reach | `moveAlongSteps`, beside Brace | a readied attack (`u.readied`) |

**The price (one function).** `reactPrice(u, x, L, val)` = `react.base` (the reaction itself: the opportunity attack or other reaction it gives up) +
`v2PaceCost(u, x, val, L)` (the slot levels from the pacing share, the Revivify reserve through `v2KeepCost`, a pooled resource such as Focus Points).
A luck point is `react.luck`. The hard stop stays: `usable` keeps a reaction spell off the last slot that can cast a held Revivify. A reaction is
taken when `value - price > 0`; among several on one creature (Eldar holds Shield, Counterspell and Silvery Barbs but one reaction) the best net wins,
and `reactTake` spends it and writes the log line.

**What each one is worth** (points of damage; the attack in front of us is known, the attacker's bonus through `kToHit`):

- *Shield* (+5 AC until its next turn). The hit's margin is `total - AC`; a margin under 5 on a non-crit turns it into a miss: that hit's damage.
  Plus the later attacks before its next turn (`strikesLeft` in this multiattack + `react.round` × the other foes still to act that can reach it),
  each of which Shield turns into a miss 5 times in 20 more often than before, times its damage. Price: the 1st-level slot.
- *Silvery Barbs*, on a hit. The reroll keeps the lower die (as it always did here), so the hit survives only if the new die also hits:
  P(miss after) = the faces that miss ÷ 20; × the hit's damage. Plus advantage for an ally: `react.ally` × the best ally's DPR. Price: the 1st-level slot.
  On a save: a foe saved against our spell; value = P(the reroll fails it) × what failing is worth (`_saveDmg`, half on a save, plus `_saveStakes` for
  a condition), the context Legendary Resistance already reads.
- *Lucky*: the Barbs maths without the ally and without the reaction; price `react.luck` per point.
- *Uncanny Dodge, Deflect Attacks* (cut the damage of an attack roll that hit; free, at will). One use a round, so it goes to the hit that matters most:
  use it now when `cut(now) >= wait`, where `wait` = P(at least one more hit before our next turn) × the cut of the biggest of the `L` hits still to come
  (`L` = strikes left in this multiattack + `react.round` × other foes still to act that reach it; the biggest of `L > 1` hits is its average ×
  (1 + `react.spread`)); `L` counts at most `react.maxL` hits, because waiting only pays against a bigger hit and a swarm of equal ones (Swarm: 16 Gnoll Warriors, 96.4% → 90.8% with the first version) made the cut wait for nothing. A hit that would drop it counts `pacing.reactDrop` times, as `v2ReactOk` does. Pooled ones (Stone's Endurance) keep `v2ReactOk`.
- *Counterspell*: below.
- *Ready*: a melee creature that cannot reach anyone readies an attack. Value = P(a foe comes into reach this round) × one attack's expected damage on it
  − `react.base`; P is `react.readyMelee` when the foe's reach (`kReach`) is 10 ft or less and it is within move + reach, `react.readyRanged` when it is
  known to shoot. It is an option beside Dodge (worth `W.dodge` of the threat at that square) and Dash, in the same units, and costs the reaction.

**Counterspell.** Offered when a foe casts a spell (a cantrip too) within 60 ft with line of sight. 2024 rule: the caster makes a Constitution save
against the counter's spell save DC; on a failure the spell fails and the slot is not spent (a countered cast gives the slot back); on a success the
counter has cost a slot and a reaction for nothing. The 2014 ability check against a spell of higher level than the slot does not exist in 2024 and the
sheets are 2024, so it is not modelled. P(fail) = the save from `kSave`. The value is what the spell would do to us, by what the side knows:

| mode | the spell's value | source |
|------|-------------------|--------|
| open | the real action: `expected` on each target in the plan (damage, control through `effectValue`), × `react.conc` if it is held | the spell as cast |
| learn | the real action if this kind has cast that spell before (`seenAct`), otherwise as blind | what has been seen |
| blind | `kDpr(caster)` × `react.blindRounds`: only that a spell is being cast | the damage prior |

Net = P(its save fails) × value − price, the price being the lowest slot of level 3 or more plus `react.base`, paid whether or not the counter works (a
save that passes costs the slot and the reaction and gains nothing). A v1 creature counters the first damaging or controlling spell of level 1 or more; v1 has no scorer.
Monster spells from a statblock's Spellcasting block are plain actions, so the parser now marks them `ext.innateSpell` (inert elsewhere) and a
creature's own spellbook actions carry `_spell` as before; either can be countered.

### Counterspell rules option (2024 save / 2014 check)

`opts.rules = { counterspell: '2024' | '2014' }` (default `'2024'`; an object so more variants can join later; `Sim.rules`). War Table: "Rules → Counterspell" in the sim settings, saved with them (anything saved before reads as 2024). Both sides follow it, innate-spell monsters too.

- **2024** (unchanged, every log and hash identical): the caster saves Con against the counter's spell DC; on a failure the spell fails and the caster's slot is kept. The counter's slot is spent either way.
- **2014** (SRD 5.1, 5e-database `src/2014/en/5e-SRD-Spells.json`, index `counterspell`): "If the creature is casting a spell of 3rd level or lower, its spell fails and has no effect. If it is casting a spell of 4th level or higher, make an ability check using your spellcasting ability. The DC equals 10 + the spell's level. On a success, the creature's spell fails and has no effect." Higher level: "When you cast this spell using a spell slot of 4th level or higher, the interrupted spell has no effect if its level is less than or equal to the level of the spell slot you used." No save; the interrupted caster's slot **is** spent (nothing is refunded); the counter's slot is spent whether or not it works. The level of the spell is the slot it was cast at (`castLevel`; an innate-spell monster: `ext.innateLevel`, 3 when unknown).
- The engine has no ability scores, so the spellcasting-ability bonus is `spell DC - 8 - proficiency`, with proficiency read off the counter's highest spell slot (`COUNTER_PROF`: top slot 1-2 → +2, 3-4 → +3, 5-6 → +4, 7-8 → +5, 9 → +6; no slots → +2). An approximation, stated here.
- **Counters with no spell slots** (statblock monsters such as the SRD Mage and Lich, whose Counterspell is a per-day feature; also an item's or any other non-spellbook Counterspell):
  - It counts as a 3rd-level Counterspell: no higher slot can be chosen, so a spell of 4th level or higher always needs the check.
  - A creature with no spell slots takes its spell DC from its innate spells (item spells aside), in **both** rules (it was a flat 13). Its 2014 check bonus is `spell DC - 8 - proficiency by CR` (`2 + floor((CR - 1) / 4)`, CR 5+; else 2): Mage +3, Lich +5.
  - A statblock's "(level N version)" of an innate spell is that spell's level (`ext.innateLevel`). Creatures saved before this keep what they were parsed with; import them again.
- Not modelled in either rule: countering a Counterspell.

**AI, 2014.** Same net = P(works) × value − price. Options for a spell at level SL: a 3rd-level slot (P = 1 if SL ≤ 3, else P(d20 + bonus ≥ 10 + SL)), or, for SL ≥ 4, any free slot of level ≥ SL (P = 1, priced at that slot by `reactPrice`); the best net wins. What the counter knows of SL follows the knowledge mode as the value does: open sees it, learn sees it once that spell has been seen, blind assumes `react.blindLevel` (3). The Revivify hard stop applies to each slot level tried (`v2Eats`). v1 casts at 3rd level, as before. Knowledge modes are otherwise untouched.

**Evaluation** (`CS=2014 KNOW=<mode> node tests/ai-compare.js 200 '^RC1|^Zaki'`, 200 runs, same seeds; 2024 is identical to the numbers before the option existed, and the flag-off hashes, v2 and v2-learn included, are unchanged):

| | RC1 open | RC1 learn | RC1 blind | Zaki hard day v2 (open / learn / blind) |
|---|---|---|---|---|
| 2024 | 29.5±3.2 | 5.0±1.5 | 3.5±1.3 | 95.5±1.5 / 93.5±1.7 / 85.0±2.5 |
| 2014 | 41.0±3.5 | 6.5±1.7 | 4.0±1.4 | 96.5±1.3 / 94.0±1.7 / 85.0±2.5 |

2014 is kinder to the counter (a Fireball, 3rd level, fails with no save), so RC1 rises. The Mage never casts above 3rd level, so upcasting and the 4th-level check are covered by tests, not by these scenarios.

### Deflect Attacks: the redirect (step 3b, follow-up)

2024 rule: when Deflect Attacks cuts a hit to 0 damage, the monk can spend 1 Focus Point to redirect the force at a creature it can see within 5 ft (a melee
attack) or 60 ft (a ranged one): a Dexterity save against 8 + Dex + proficiency, or two rolls of the Martial Arts die + Dex as damage. The sheet reader built only
the reduction. It now adds `ext.react.redirect` = `{ resource: 'Focus Points', cost: 1, dice: '2d8 + 4', dc: 15 }` (dice and DC from the sheet's Martial Arts die, Dex and
proficiency); `PARTY_FN_UPDATES[14]` fills it in for saved parties by name, and the Monk build in `tools/build-party.js` carries it. The engine tries it in `damage` when the
cut leaves 0 (`reactRedirect`). The target is the attacker. v2 takes it when P(the attacker's Dex save fails, `kSave`) × the average damage beats the pacing price of the Focus
Point (`v2PaceCost`); v1 takes it whenever it can. The damage is the attack's type. The redirect uses no second reaction. Old-AI hashes do not change: none of the default party
has the data (the Monk is not in it). RC4 (Kraax, Fighter vs 4 Manticores, 400 runs): 24.0 / 20.5 / 24.3% in open / learn / blind against 25.0 / 18.5 / 21.5% without it, so no measurable change there: spikes are
ranged, the redirect needs the Dex save to fail and the Manticores' saves are good. Tests: a hit cut to 0 spends 1 Focus Point and deals damage back; the Monk build carries it.

### Results (step 3b)

Scenarios `RC1`-`RC7` in `tests/ai-compare.js` (`node tests/ai-compare.js 200 "^RC"`; Zaki's own sheets from `parties/zaki-party-level-5.json`; `ENGINE=<old engine>`
plays the same seeds on an older engine). Win rate over 200 runs, before (commit 9b9bcff) → after, with the average damage the party took in brackets; standard error
about 1.5-3.5 points. Deaths and rounds are in the harness output.

| scenario | open win (taken) | learn win (taken) | blind win (taken) |
|---|---|---|---|
| RC1 Counterspell: Eldar, Fighter vs 2 Mages | 15.0±2.5 → 29.5±3.2 (113 → 109) | 2.0±1.0 → 5.0±1.5 (119 → 119) | 3.0±1.2 → 3.5±1.3 (119 → 117) |
| RC2 Shield: Eldar, Fighter vs 2 Hill Giants + Ogre | 41.0±3.5 → 45.0±3.5 (102 → 101) | 34.5±3.4 → 41.5±3.5 (112 → 111) | 23.0±3.0 → 36.5±3.4 (119 → 117) |
| RC3 Uncanny Dodge: Tacitus, Fighter, Cleric vs 2 Gladiators | 87.5±2.3 → 89.0±2.2 (149 → 148) | 88.5±2.3 → 87.5±2.3 (150 → 150) | 86.0±2.5 → 86.0±2.5 (183 → 182) |
| RC4 Deflect Attacks: Kraax, Fighter vs 4 Manticores (spikes) | 25.0±3.1 → 23.5±3.0 (106 → 107) | 18.5±2.7 → 19.0±2.8 (110 → 109) | 21.5±2.9 → 23.5±3.0 (108 → 107) |
| RC5 Ready: Kraax, Tacitus, Fighter vs Young Green Dragon, 30 ft apart | 71.5±3.2 → 71.5±3.2 (89 → 90) | 62.0±3.4 → 62.0±3.4 (92 → 92) | 61.0±3.4 → 61.0±3.4 (96 → 96) |
| RC5b Ready: Kraax, Fighter vs 2 Wyverns, 30 ft apart | 13.5±2.4 → 13.5±2.4 (117 → 117) | 18.0±2.7 → 18.0±2.7 (115 → 115) | 22.0±2.9 → 22.0±2.9 (113 → 113) |
| RC6 Zaki's party on hard-day.json | 94.5±1.6 → 95.5±1.5 (139 → 145) | 91.0±2.0 → 93.0±1.8 (115 → 122) | 82.0±2.7 → 85.0±2.5 (192 → 203) |
| RC7 Zaki's party: goblins / ogres + mage / Young Green Dragon | 90.5±2.1 → 91.0±2.0 (186 → 197) | 78.0±2.9 → 76.5±3.0 (308 → 308) | 82.5±2.7 → 84.5±2.6 (311 → 307) |

What the table says: Counterspell is the one clear win (RC1, open: 15% → 29.5%; the Eldar counters 1.2 Fireballs a day, with learn it counters the second
sight of a spell, blind almost never because only the caster's damage prior is on offer). Shield and Silvery Barbs on saves help most where the party knows least (RC2 blind 23% → 36.5%, RC6 blind 82% → 85%). Uncanny Dodge and Deflect Attacks are held for the hit that matters: they fire a little less often (RC3 open: 2.1 → 1.7 a day) and the
win rate does not move. Ready is priced and, in RC5 / RC5b, beaten by Dodge or an attack every time (the numbers are identical), so those rows are unchanged; in
Zaki's party it is taken about once in 6 days (RC6 open: 0.17 readies, 0.04 strikes a day).

**The full table** (every scenario family, open / learn / blind, 200 runs, same seeds, `V2ONLY=1 KNOW=<mode> node tests/ai-compare.js 200 .`; 336 rows compared): 8 rows better and 3 worse by more than 2 standard errors of the difference, about what chance gives. The three were re-run at 600-800 runs: Swarm: 16 Gnoll Warriors was a real loss (96.4% → 90.8%) because Uncanny Dodge waited for a bigger hit among equal ones, fixed by `react.maxL` (now 95.9%); D6 (a day with a downed Fighter) lost 7 points to cheap Shield casts, fixed by pricing the reaction at `react.base` 8 instead of 1.5 (59% → 65%, before 66.7%); R7 stays within 1.5 standard errors (98.7% → 97.2%). Harness run time, all 100 scenario rows in one mode: 59-62 minutes before, 64-67 after (+8%, three modes plus other work sharing the machine); the no-replay timing rows are unchanged within noise (default party vs hard-day v2: 200 → 228 ms/day in one run, 207 → 210 in the other).

**Hashes.** The old AI: unchanged (96 of 96, `node tests/flagoff-hash.js`). v2, in open, learn and blind: 48 of 96 logs change (every tactical-party day; the
`regular` runs are v1 and do not), because Silvery Barbs now gives an ally advantage and works on saves, and Shield, the damage cutters and Lucky are scored.
`tests/fixtures/hashes-v2-learn.txt` is regenerated.

**Not modelled.** Cutting Words and Spirit Shield are not imported at all (roadmap). Stone's Endurance keeps its old `v2ReactOk` test. A readied attack does not fire on a
flyer that drops into reach without walking (`settleAltitude`), only on a step in `moveAlongSteps`.


## Hybrids: paladin, ranger, artificer, Eldritch Knight, Arcane Trickster (roadmap phase 2, step 3a)

Half and third casters (`casterKind` `half` / `third`) were sent to v1 by `v2Eligible`. They now play on v2 like everyone else. Nothing
here changes the rules the old AI plays by: every new piece is behind `u.v2`.

**Who is a back-liner.** `casterKind` no longer decides who v2 drives; it decides who stands at the back. `backLine(o)` is a spellbook and
either a full caster or no melee attack (an artificer with a crossbow). A paladin, an Eldritch Knight, an Arcane Trickster with a rapier
and a ranger with a sword are front-liners: they take the melee risk weight, can take the `protect` posture, and a Fighter does not
`guard` them. Their spells still go through the caster path: `v2CastLevels`, `castCopy`, `v2Pace` (slots as one pool of slot levels),
concentration through `v2Holding`, Revivify's reserve (`v2Reserve`), heal reach.

**Divine Smite is a rider on a hit** (2024 rules: a bonus-action spell cast right after a melee weapon hit, 2d8 radiant + 1d8 a slot
level above 1st with no lower cap (the 5d8 limit was the 2014 feature), +1d8 against a fiend or undead, doubled on a crit). The spell keeps its old shape (a self buff, `buff.damage`
2d8) so the old AI and the exports are unchanged; `ext.smite` (or the name, for sheets read before) marks it. On v2:

- It is never a bonus option of its own and never cast before the attack. Instead the turn keeps its bonus action for it.
- **At the hit** (`v2SmiteHit`, from `attackOnce`, own turn only, bonus action and this turn's spell slot unused, melee weapon attack):
  for each castable level `L` (`v2CastLevels`) the rider is worth
  ```
  d      = smite dice at L (× 2 on a crit) × kMult(radiant)             // what it does, as this side knows the target
  left   = kHp − this hit's dice × kMult(weapon)                        // what the target has left after the hit, as this side reckons it
  f      = the expected damage of the swings still to come this turn on it
  value  = (min(d, left + overkill) × (1 + kDpr / dprScale) × damage
            + (pk(d + f) − pk(f)) × (kDpr × killRounds + 5) × kill) × smite   // pk: the same smooth kill chance as v2Value
  net    = value − v2PaceCost(slot at L)                                // the slot through the pacing share, Revivify's keep cost included
  ```
  and the best `net > 0` is cast. With swings still to come it waits when the expected net of smiting a later hit (its hit chance, its
  crit chance, the target's estimated HP after this hit) × `smiteWait` beats this one: one smite a turn should go where it kills or crits.
- **The hold** (`v2SmiteHold`): in the square search and in `v2Bonus 'post'`, a melee weapon attack's bonus value is the larger of the
  best real bonus option and `P(a hit) × E[net of the best smite on a hit]` (crit or not), so Shield of Faith, Lay on Hands or a
  bonus attack compete with keeping the bonus action for the smite in one currency. When the hold wins, the turn's bonus action waits.
- Knowledge: only `kHp`, `kMult`, `kDpr`, `kAc` (through `hitChance`); the hit's own dice and whether it crit are this side's own
  numbers. An immune or resistant target the side does not know about is smitten as if it were not, and learn mode learns the type
  from the hit (`learnType`), as for any damage.
- Damage: one instance with the weapon's, each part with its own type (`damageMultFor`), so one concentration save and one reaction cut.

**Bonus-action concentration** (Hunter's Mark, Shield of Faith, Hex, Divine Favor): a bonus option that would end the running
concentration pays `w.concSwap × v2Holding` like an action spell does (it did not before, for full casters too). The same effect does
not stack: a self buff whose name (before any bracket) matches one it already has is no option (the ranger's free Hunter's Mark and the spell).

**Lay on Hands** is a hit-point pool (`ext.pool` with `die: 1`). v2 chooses how many points (`v2HpPool`): for each candidate amount (1,
what keeps it up through next round's expected damage (`v2Pressure` + 1), up to half its maximum, all it is missing; never more than the
pool) the heal is valued and the best net is spent (`u._poolPick`, read by `doActionInner`; the old AI's amount is untouched):
- a downed ally: `v2BackUp` for the points that stand it up through next round, and every point past that as an ordinary heal on an ally
  at that HP. `v2BackUp`'s turns term grows with every point (more HP, more turns up), which made the first version pour all 25 points
  into a pick-up; points past what keeps it standing are a top-up like any other.
- a standing ally: `w.heal × w.healLow` a point up to half its maximum, `0.5 × w.heal` past it, + `w.healDanger` when it keeps it standing.
- the price, a point: `pacing.slot / pacing.hpLevel` (8 points cost what a slot level does), × F/(F+1); with no fight ahead, × the slot
  rule's `min(lastCap, max(lastFight, rounds × lastRound / (points left / hpLevel)))`; the pacing share's tax once this fight has had its share
  (`overTax`), `easyFight` / `easyTax` and `losing` as for any limited use.

Dice pools (Healing Light) keep their per-use price and their old amount, so Zaki's party is untouched.

**Seen on the War Table, fixed.** A Paladin spent its bonus action before moving on Sacred Weapon while an ally lay at 0 HP, then walked
through two opportunity attacks to Cure Wounds it. The pre-move check (`v2Bonus 'pre'`) weighed a self buff only against bonus attacks; it
now also weighs the smite hold and the best bonus heal it can reach this turn (Lay on Hands, Healing Word), and the same fight gives Lay on
Hands as a bonus action plus an action.

**Weights added.** `w.smite` 1, `w.smiteWait` 1, `pacing.hpLevel` 8. No sweep: each is the plain conversion into the existing currency
(a smite is damage and a kill like any attack; a pool point costs what a slot level's worth of healing costs).

**Results** (200 runs, same seeds; before = the tip when the step started, ed0827f, with its own data and harness).
- Every existing family, v2 rows, `V2ONLY=1 KNOW=<mode>` (`runs/3a/run.js`): 120 rows a mode compared. open: 42 moved, 0 worse, 0
  better beyond 2 SE; learn: 42 moved, 0 / 0; blind: 35 moved, 1 worse (D7 Zaki, Kraax down: 98.5 → 94.0, −2.3 SE), 0 better. D7 blind
  re-run at 800 runs: 94.4 → 94.6, noise (it was a "better" row at 98.5 in step 3b's check).
- Zaki's party, hard day (D9), 600 runs: learn 92.0 → 92.7, open 94.7 → 95.0, blind 85.8 → 86.0 (±0.9–1.4). Unchanged, as it should be: no hybrids.
- New families H1–H9 (`node tests/ai-compare.js 200 "^H[0-9]"`), old AI (whole party v1) vs v2:

  | scenario | open v1 → v2 | learn | blind |
  |---|---|---|---|
  | H1 Paladin, Fighter, Cleric vs goblins + captain / ogres / troll | 30.5 → 91.5 | 37.0 → 86.5 | 39.0 → 83.5 |
  | H2 Ranger, … | 28.5 → 75.5 | 50.0 → 79.0 | 42.5 → 75.5 |
  | H3 Artificer, … | 24.0 → 66.0 | 21.5 → 52.5 | 22.5 → 48.0 |
  | H4 Eldritch Knight, … | 34.0 → 76.5 | 45.5 → 69.5 | 41.5 → 64.5 |
  | H5 Arcane Trickster, … | 17.5 → 67.5 | 21.5 → 60.0 | 23.0 → 60.5 |
  | H6 Paladin, Ranger, Wizard, Cleric, Fighter vs hard-day | 61.5 → 81.0 | 56.5 → 76.5 | 52.0 → 67.5 |
  | H7 all five hybrids vs bandits / giant + ogres | 100 → 100 | 100 → 100 | 100 → 100 |
  | H8 Paladin, Fighter, Cleric vs undead | 93.5 → 100 | 99.5 → 100 | 98.5 → 100 |
  | H9 Paladin, Ranger, Rogue; the Rogue down at the start | 96.5 → 99.0 | 99.0 → 98.0 | 98.0 → 99.5 |

  19 of 27 rows better beyond 2 SE, none worse. That arm moves the whole party, so the hybrid alone was isolated with the old engine
  (`ENGINE=` the step's start, `V2ONLY=1`: the hybrid on v1, everyone else on v2) → this step: H1 82.0 → 91.5 / 80.0 → 86.5 / 75.0 → 83.5,
  H5 54.0 → 67.5 / 52.0 → 60.0 / 49.0 → 60.5, H9 open 93.5 → 99.0; 5 rows better beyond 2 SE, none worse. The Artificer gains nothing
  (H3 at 600 runs: learn 56.5 → 54.7, blind 47.8 → 51.0, both noise): its play was already Shatter, the cannon and Fire Bolt.
- Smites a day (v2): 4.5 / 3.9 / 4.1 in H1 (v1's buff: 1.9 / 3.3 / 2.7), about a fifth of them to finish a foe; Lay on Hands 0.8–1.1 uses,
  17–22 points a day where v1 spent 19–24; Hunter's Mark 3.2–3.5 casts against v1's 5 (it no longer stacks the free mark and the spell).
- Hashes: the old AI unchanged (96 of 96). v2 learn: 48 of 96 change, every tactical-party day (each has the Paladin or the Ranger), on
  purpose; `tests/fixtures/hashes-v2-learn.txt` is regenerated. Run time, the whole table in three modes: summed process time
  186.9 → 196.3 min (+5%), wall 10.6 → 10.8 min; no-replay timing rows unchanged within noise.

**Not built (backlog):** Divine Smite under 2014 rules (no bonus action, any number of hits a turn); Hunter's Mark moved to a new target
when the marked one drops (the engine's mark adds its die to every hit); Eldritch Knight War Magic, Arcane Trickster Magical Ambush;
Divine Smite on an opportunity attack or a readied strike (no bonus action off its own turn); the artificer's Eldritch Cannon as a creature
(it is an at-will bonus strike while up, as before).

**Paladin's Smite: the free cast** (smite audit, 2026-12-05; 2024 Paladin level 2: cast Divine Smite without a slot, once per Long Rest).
A spell may carry `ext.freeCast`, the name of a pool in the creature's `ext.resources` (`Paladin's Smite`, 1 use, long rest; written by the
sheet reader and `build-party.js`). While the pool has a use, `usable` allows the spell with no slot and after this turn's slot is spent;
`spend` takes the use when no slot level was asked for (`u.castAt` 0), at the spell's own level, and does not count as the turn's slot.
The bonus action is spent as for any cast. In `v2SmiteBest` it is one more option, level 0: the level 1 dice, priced
`w.smiteFree` (0.5) × `pacing.slot` × F/(F + 1) with F the fights still to come, so it goes before a 1st-level slot and costs nothing in the
last fight. Not read: Counterspell against a smite.
Also: a smite's radiant damage now stops a Regeneration that radiant stops (it is dealt in the weapon's damage instance, which carries the
weapon's type only).


## Existing user-facing AI options → v2 knobs

| today | where | v2 knob |
|-------|-------|---------|
| "The party plays" tactical / regular | War Table `partyAI` | v2 replaces `tactical` for non-casters; `regular` stays v1 (later: a `byTheBook` profile) |
| "Fights like" tactical / regular / beast | Forge + War Table `ext.ai` | `ext.aiProfile`; beast ≈ `berserker` with nearest-target picking (not yet a knob) |
| Knowledge: open / blind / learn | `know.party`, `know.foes` | unchanged: v2 reads only the `k*` accessors |
| Monster morale | `morale` | unchanged (a rule, `moraleBreaks`); later `posture.fleeHp` |
| When grappled: smart / always / never | `escapePolicy` | unchanged (v1 turn code) |
| Downed PCs as targets (beast 5% maul, regular after 2 revivals, tactical from the 2nd down) | `mayHitDowned` | `finishDowned: 'never' / 'second-down' / 'always'` |
| Party saves big resources when the fight is in hand | `holdsResource` / `fightInHand` | `pacing.easyFight`, `pacing.easyTax`, `pacing.costPerUse` |
| Slot cost by level and day length | `slotCost` | `pacing.slot` (+ step 1's share and tax) |
| Dash only when it saves a turn | `dashWorthIt` | `w.progress` vs `w.risk` |
| Back line keeps away, hurt creatures play safe (`safetyW` 0.45 / 0.9, ×1.6 hurt) | `tacticalTurnInner` | `w.risk`, `w.riskRanged`, `w.hurt` |
| Only turtle under 40% HP (`canDodge`) | `tacticalTurnInner` | `posture.retreatHp` + `w.dodge` |
| Shooting in melee ×0.6, focus fire 1.5/ally, healer +4, guard +4, finish 12 + DPR/2 | `targetValue` | `w.meleeShoot`, `w.focus`, `w.healer`, `w.guard`, `w.kill` |
| Reaction thresholds (Shield 30% / 60%, Lucky 30%, Silvery Barbs 25%) | `attackRoll` | v1 keeps them (`reactBarbsOld`, `reactLuckyOld`, `reactShieldOld`); v2 scores them with `AI_BASE.react` |
| Teleport away when hurt (regular, < 40%) | `turn` | v2: the `jump` mode, scored like any other |
| TPK kills, surprise rules, climb DC | sim options | rules, not AI |

## Pre-fight buffs (morning casts and casts before each fight; not part of v2)

Two independent switches, both default on. `opts.mageArmor` (War Table: "Mage Armor") covers Mage Armor alone. `opts.prefightBuffs` (War Table: "Pre-fight
buffs") covers every other spell of both kinds below; turning either off does not touch the other. `PREFIGHT=0` in the scripts turns both off.
**Long** (8 hours or more: Aid, Mage Armor, Death Ward, and the other `PREFIGHT_SPELLS`) are cast once at the start of each day and last across rests until a long rest.
**Short** (`SHORT_SPELLS`, "Short buffs" below) are cast before each fight. Concentration spells are out of both (a pre-fight cast would block the caster's
concentration in the fight). Monsters never cast pre-fight (their statblock assumes prep).

### Short buffs

- **In:** Mirror Image and Divine Favor (1 minute), Fire Shield (10 minutes): `lasts: 'fight'`, gone when the fight ends. Armor of Agathys, Barkskin and Magic Weapon
  (1 hour): `lasts: 'rest'`, one cast covers the fights up to the next short or long rest (a Short Rest is the hour; the sim has no other time between fights,
  and timed temporary Hit Points already end there, `restTemp`). Armor of Agathys also ends when its temporary Hit Points are gone.
- **Out:** situational ones that do nothing against most foes (See Invisibility, True Seeing, Freedom of Movement, Protection from Poison), ones that add next to
  nothing (Longstrider, Jump), Sanctuary (ends when its target attacks) and Warding Bond (moves damage onto the caster). Class features stay in the fight.
- **Policy.** Before each fight, after the day's long buffs are back on, each caster above 0 HP casts every short spell that is not already up, best gain per slot
  level first, the lowest slot that works, a real slot, at most once a fight. No share limit: with no slot left there is no buff. A slot above the
  one the spell normally costs that caster is only spent if the gain per slot level reaches `minGain` (the slot's price), so Mirror Image does not eat Fireball slots. Targets: the caster for a
  self spell, else the ally with the highest gain that does not have it.
- **Gain** (HP, one fight): Mirror Image `mirrorCut` × `intake` × max HP; Divine Favor its die × `favorHits` × `advRounds`; Fire Shield `retalHits` × its damage;
  Armor of Agathys the temporary HP above what it has, plus `retalHits` × its damage; Barkskin AC gained × 5% ÷ `hitP` × `intake` × max HP;
  Magic Weapon (5% × to-hit × damage a round + its damage bonus) × `advRounds`.
- **In the fight** the spells keep their normal action; the AI does not recast what is already up.
- **Measured** (full AI table, 200 runs, 1824 rows against the code before; 18 better beyond 2 SE, 10 worse). The worse rows (MAP3H, LIGHT2H ×4, ITEM3H,
  BUR5, LEAP2, SHAPE1, R6) come from the built-in Wizard now paying for Mage Armor: with the new code and the old party data all seven scenarios are
  identical to before. MAP3H-like probe 50% with the armor free, 43% with one level-1 slot fewer, 35% as built.
- **At will.** `ext.atWill` on a long buff (the Warlock's Armor of Shadows) casts it without a slot.

- **Policy.** Each caster ranks what it knows by *expected HP saved over the day per slot level spent*, casts the best, re-ranks (targets have changed),
  and stops when the budget or the eligible targets run out. Each spell once per caster, the lowest slot that works, a real slot. The budget is
  `PREFIGHT.share` (`opts.morningShare`) of the caster's slot levels (slots × level, summed). Plain data in the `PREFIGHT` block next to `morningCasts`.
- **Day length** comes from `leftFor` (open and learn know the real count; blind assumes `BLIND_FIGHTS`; "Fights the party expects today" overrides learn and blind).
- **Value functions** (units: HP saved over the day; `f` = fights from `leftFor`, `PREFIGHT.*` the weights):
  - Aid: the +amt max HP and HP, per target (amt = 5 + 5 per level above 2). Targets: lowest max HP first, up to 3 (+1 per level above 2).
  - Mage Armor: (13 + Dex − current AC) × 5% ÷ `hitP` × `intake` × max HP × f. Only on a target marked `ext.unarmored` whose 13 + `ext.dexMod` beats its AC.
  - Death Ward: min(1, `downP` × f) × `downCost` × max HP. Highest max HP goes first.
- **Effects.** Aid sets `aided` and raises max HP and HP. Mage Armor is a buff (`data.ac` = the difference, duration `entire encounter`) kept in the unit's `dayBuffs` and
  re-applied through `addBuff` after each fight's `resetFightState`. Death Ward sets `deathWard`; `damage` turns the first drop to 0 (a killing blow too) into 1 HP and clears it.
- **Not cast in a fight:** a spell carrying `ext.prefight` is inert in `usable`. Aid keeps its in-fight cast (never on someone who has it).
- **Data.** Mage Armor and Death Ward are in the sheet reader's `CUSTOM` table (same shape as Aid); the sheet reader marks `ext.unarmored` + `ext.dexMod` from
  D&D Beyond and Foundry sheets (no armor worn). Typed/PDF sheets carry no marker, so Mage Armor is never cast for them. The built-in Wizard and Warlock have it
  as a spell (AC 12 unarmored) so the switch decides whether they wear it; their AC used to count it already, which no switch could turn off.
- **Calibration.** Default share from a sweep over 0 / 0.15 / 0.25 / 0.4 (notes in the commit message and roadmap).

## Seeded odds and combat style (phase 5)

### Seeded odds runs

The engine is deterministic for a seed (`makeRng`); only the War Table picked a new one each click. Now:

- War Table settings `seed` (an integer 1 to 2147483647, default 1) and `randomSeed` (default off), saved with the other War Table settings (a state saved
  before them reads seed 1, fixed). Run `i` of an odds run uses `(seed + i × 7919) >>> 0`, as before.
- Fixed (the default): the same day, maps, settings and AI give the same odds every time. "New seed each run" picks a seed per run and writes it into the
  Seed box, so a result can be reproduced by turning the switch off. The seed is shown with the odds.
- The Forge's quick odds use the same seed. "Play one fight" stays random.
- Changing the party, the encounter, a setting or the AI changes the numbers; the seed only fixes the dice.

### Combat style: presets and sliders

`ext.aiProfile` was already read by the engine (a preset name, or `{ base, ...overrides }` over it; over the tier for a monster). The Forge now edits it per
creature, party and monsters, under "Combat style":

- **Preset**: Balanced (nothing changes), Aggressive, Cautious, Protector, Assassin, Berserker, Skirmisher, Controller, Artillery, Support (`AI_PRESETS`).
- **Four sliders**, each −2 to +2, 0 = leave the preset (and tier) alone. A step multiplies plain-data weights (`AI_SLIDERS` in `ai-v2-data.js`), applied
  after the preset:
  - *Focus* (spread out ↔ focus fire): `w.focus` (negative at −2: keep off a foe others are on), `w.wounded`.
  - *Targets* (front line ↔ healers and casters): `w.caster`, `w.healer`, `w.keyPick` (new, 1: the posture's pick of a caster or healer), `w.guard` the other way.
  - *Resources* (hoard ↔ spend freely): the pacing price and tax (`costPerUse`, `overTax`, `easyTax`, `slot`, `slotEasyTax`); a tax stays under 0.95.
  - *Risk* (careful ↔ bold): `risk`, `riskRanged`, `hurt`, `oa`, `recklessRisk`, `posture.retreatHp` (capped at 0.8).
  Multipliers keep a weight of 0 at 0, so a mindless monster ignores the risk slider.
- **Downed party members** (monsters): `finishDowned` 'never' / 'second-down' (default) / 'always'. `mayHitDowned` (legendary actions below the boss tier,
  lair actions) now reads the same knob; at the default it is the old rule.
- Stored as `ext.aiProfile`: nothing when all is default, the preset name alone, else `{ base, sliders, finishDowned }` (hand-written overrides are kept). The
  day file carries it in `ext`; older workspaces and day files load unchanged (a string or an overrides object still works).
- Workspace migration: a saved `ext.aiProfile` is kept, only tidied (a slider out of range is clamped, defaults are dropped), and a built-in party member
  rebuilt by `PARTY_UPDATES` keeps its style. No older option maps to a slider (the dropped "Fights like" `ext.ai` stays an Int hint only).

### What the styles do (harness)

`node tests/ai-compare.js 200 '^STYLE'` (`STYLE_ARMS='balanced,spend -2'` runs some arms). Fighter, Cleric, Wizard, Rogue; 200 runs, same seeds. A style at
its default is the balanced row, and the play hashes did not move.

| the day (STYLE B: gnolls / ogres / Mage + guards) | party win | what moved |
|---|---|---|
| balanced | 86.5 ± 2.4 % | foes attacked a round 1.56, attacks on the Mage 0.71, slot levels spent 11.8 |
| party, spend −2 / +2 | 88.0 / 84.5 % | slot levels 10.9 / 15.8 |
| party, focus −2 / +2 | 83.0 / 85.0 % | foes a round 1.59 / 1.55 |
| party, target −2 / +2 | 85.5 / 86.5 % | attacks on the Mage 0.70 / 0.71 (already high: it hardly moves) |
| party, risk −2 / +2 | 79.5 / 82.5 % | deaths 0.31 / 0.11 |
| monsters, target −2 / +2 | 85.5 / 86.5 % | attacks on the Cleric and Wizard 0.53 / 0.62 |
| monsters, risk −2 / +2 | 88.0 / 88.5 % | foes a round 1.02 / 1.24 |
| monsters, spend −2 / +2 | 86.5 / 86.5 % | nothing: a monster plans for one fight |

Presets on the day: party 81.0 % (assassin) to 88.0 % (support), monsters (party win) 83.0 % (assassin, skirmisher) to 90.5 % (aggressive); all within about
2 SE of balanced. Two Hill Giants (STYLE A) is 98.5-100 % in every arm.

The Controller and Artillery control multipliers, given to the casters of K1, K2 and K8 (control casts a fight, party win):

| fight | balanced | controller | artillery |
|---|---|---|---|
| K1, 2 Hill Giants | 1.01, 100 % | 2.10, 100 % | 0.68, 100 % |
| K2, dragon, no LR | 1.31, 74.5 ± 3.1 % | 2.30, 77.0 ± 3.0 % | 0.97, 74.0 ± 3.1 % |
| K8, the same with a Bard | 1.67, 55.5 ± 3.5 % | 2.33, 54.0 ± 3.5 % | 1.46, 66.0 ± 3.3 % |

Read with care: careful risk (−2) is the weakest party setting (more deaths), and K8's 10-point artillery gain says the Bard's control is still over-valued
there. Neither was tuned in this phase.

## Not built yet

The default switch to v2 (phase 6), summons and companions (phase 7), lookahead of any kind (never: odds runs
play thousands of fights in the browser). Half and third casters, Divine Smite, reactions, the monster tiers and the boss tier are built (sections above). Harness: `node tests/ai-compare.js [runs] [filter]`.

## Monster intelligence tiers (phase 4)

Status: design written before the code. Results are added below when the harness has run. (Phase 6 step 2 note: the old AI, the `opts.ai` option and the `foes: 'v2'` setting described below are gone, every monster plays on its tier, and the genius tier was merged into cunning: see "Phase 6 step 2" at the end.)

**What the old gate did.** `v2Eligible` let a monster onto v2 only when its `ai` was `tactical` (the parser sets that for Int ≥ 10) or it named
an `ext.aiProfile`. `regular` (Int 4-9) and `beast` (Int ≤ 3, oozes, plants) monsters always played the old AI, and every monster that did
play v2 used the one `balanced` profile. Nothing in the engine stopped a wolf from playing v2: it was a choice. Still excluded for what v2 cannot
score yet: a swallow action, or a dice pool that is not a heal (`v2Eligible`, unchanged).

**Option.** `opts.ai = { party: 'v2', foes: 'tiers' }` (the War Table's Enemy AI select, third entry). `foes: 'v2'` and `ai: 'v2'` keep the old gate
and the `balanced` profile exactly as before, so every existing v2 log (`hashes-v2-learn.txt`) is unchanged. `foes: 'tiers'` means: every
monster plays v2 with the profile of its tier. Party units never take a tier.

**Tier of a creature** (`tierOf`, data in `AI_TIERS.rules`): `ext.aiTier` if set (the Forge's override select), else from the statblock.
`ext.scores = { int, wis }` is read by the parser; an older saved monster without it uses 10 + 2 × its Int save.

| tier | who (default rule) | reads the party | what it changes |
|---|---|---|---|
| mindless | oozes, plants, constructs with Int ≤ 6; undead with Int ≤ 6; swarms; Int ≤ 2 | blind, even when the foes' mode is open | no retreat, no self-care (`risk`, `hurt`, `oa` ≈ 0), picks by reach only (no healer / caster / squishy / wounded terms), ignores enemy areas and its allies' safety, never flees (morale `fearless`) |
| animal | beasts and anything else with Int ≤ 7 (wolves, ogres, hill giants, trolls, owlbears) | blind | pack focus (`focus`), goes for the wounded, no interest in healers or casters, little care for area spacing, flees when bloodied, half its side is down or its leader falls (morale, if the War Table's morale is on); Wis raises how early (`wisRetreat`) |
| cunning | Int 8-15 | the mode (open / learn / blind) | the `balanced` profile: focus fire on healers and casters, areas and friendly fire priced as for the party; flees as the old morale rule says |
| genius | Int ≥ 16 (mages, liches, adult dragons) | the mode | stronger terms for the squishy and the healer, cares more about enemy areas and its own allies, retreats earlier to fight on better terms (`posture.retreatHp` .35); never loses its nerve (morale off), it only retreats by position. A first version also raised `risk`/`hurt`: it made a boss timid and a forced genius weaker than a forced mindless one (see Results), so those stay at the base |

A tier is plain data: `AI_TIERS.profiles[tier]` is a partial profile merged over `AI_BASE` like a preset. `ext.aiProfile` (a preset name or object)
still applies on top of the tier, so "a genius assassin" is `aiTier: 'genius'` + `aiProfile: 'assassin'`. Nothing names a creature.

**Pacing is not a tier knob.** A monster's day is its fight (`v2Pace`: F = 0 for the foes' side), so `pacing` weights barely move a monster; the first draft of the tiers set some and they are gone. A mindless creature "spends everything at once" because no monster saves anything for a later fight.

**Knowledge.** A profile may carry `know: 'blind'`: `kOf` then reads the party as blind even when the foes' mode is open (`kModeFor`). Learn and
blind modes are untouched (SIZE_PRIOR and the rest not edited); `know` only ever moves open to blind. `leftFor`, `kLegRes` and the burn plan
keep reading the team's mode.

**Morale.** `moraleBreaks` reads `u.v2P.morale = { fearless, bloodied, half, leader, dc }` for a v2 creature; the base profile equals the old rules,
so a `foes: 'v2'` log does not change. Morale is still opt-in (`opts.morale`): a tier decides who flees, the War Table setting decides whether anyone does.

**Left out on purpose.** Legendary and lair actions still pick through `choose` (the old picker) on these tiers (phase 4b: the boss tier weighs them): they are one action
with no position, and the turn itself is where the tier shows. Reactions are not tiered (no monster tier changes `AI_BASE.react`).
Swallowers and non-heal dice pools stay on the old AI.

### Results (phase 4)

Weights, all in `AI_TIERS.profiles` (over `AI_BASE`): mindless `know` blind, morale fearless, `posture.retreatHp/recoverHp/protectAllyHp` 0, `w.risk/riskRanged/hurt/oa/dodge/hide/retreatSafety/casterRisk/caster/healer/wounded/pick/guard` 0,
`focus` 0.5, `areaRisk` 0.2, `ffValue` 0.1, `progress` 0.8. Animal: `know` blind, `posture.retreatHp` 0.3 (+0.03 per Wis modifier point, `AI_TIERS.rules.wisRetreat`), `protectAllyHp` 0, `caster/healer/guard/hide` 0, `wounded` 6, `pick` 2, `focus` 1.5, `oa` 0.7, `dodge` 0.2,
`areaRisk` 0.4, `ffValue` 0.3, `casterRisk` 0.5. Cunning: the base. Genius: `morale` no bloodied / half / leader trigger, `posture.retreatHp` 0.35, `retreatDanger` 0.4, `caster` 6, `healer` 6, `wounded` 5, `pick` 6, `guard` 5, `areaRisk` 1.4, `ffValue` 1.3, `casterRisk` 1.5, `oa` 1.2.
Rules: mindless at Int ≤ 6 for ooze / plant / construct / undead, or a "swarm" in the name; animal for beasts and Int ≤ 7; genius at Int ≥ 16. New base data: `AI_BASE.morale` (the old rule).

Party win %, 200 seeded runs per cell (SE 3.1-3.5 points; the party is on v2 and learns). Lower = stronger monsters. v1 = monsters on the old AI; v2 = `foes: 'v2'` (the old gate, one profile); auto = tiers from the statblock; the four right columns force that tier on every monster of the fight.

| open | v1 | v2 | auto | mindless | animal | cunning | genius |
|---|---|---|---|---|---|---|---|
| 5 Owlbears + 8 Dire Wolves | 55 | 55 | 42 | 61 | 42 | 27 | 24 |
| 2 Hill Giants + 3 Ogres | 80.5 | 80.5 | 77.5 | 81 | 77.5 | 75 | 67.5 |
| 5 Mummies + 3 Wights + 8 Zombies | 73 | 47 | 45.5 | 68.5 | 60 | 30.5 | 29.5 |
| 10 Swarms of Rats (45 HP, ×3 damage) | 59.5 | 59.5 | 72.5 | 72.5 | 64 | 39.5 | 42.5 |
| 16 Goblins + 6 Bugbears + 2 Bosses | 63 | 69 | 68.5 | 99 | 92 | 68.5 | 71 |
| Mage + Priest + 4 Guards | 79.5 | 66.5 | 67.5 | 75 | 72 | 66.5 | 69.5 |
| Lich (110 HP, half damage) | 75.5 | 63 | 57.5 | 32.5 | 46 | 63 | 57.5 |
| Ember Tyrant, legendary + lair | 34.5 | 53 | 51.5 | 35.5 | 37.5 | 53 | 51.5 |
| 3-fight day | 87 | 81 | 77 | 90.5 | 81.5 | 83 | 83 |
| **mean** | 67.5 | 63.8 | 62.2 | 68.4 | 63.6 | 56.2 | 55.1 |

Learn and blind, the same nine fights (columns as above; scenario order as above, but the swarm and the pack are named by their short names):

```
learn (party win %, ±~3.4)
scenario          v1       v2     auto mindless   animal  cunning   genius
beasts            55       55       42       59       42       45       48
brutes          80.5     80.5     76.5     83.5     76.5     77.5       77
undead            73     68.5       60     72.5     53.5     56.5       55
swarm           59.5     59.5     69.5     69.5     61.5     66.5     67.5
cunning           63     94.5     90.5       99       94     90.5       93
casters         79.5     72.5     73.5     71.5       72     72.5     74.5
lich            75.5     41.5       38     33.5     45.5     41.5       38
legendary       34.5       29     28.5       29       31       29     28.5
day               87       86       79     86.5     84.5     84.5       83
mean            67.5     65.2     61.9     67.1     62.3     62.6     62.7

blind (party win %, ±~3.4)
scenario          v1       v2     auto mindless   animal  cunning   genius
beasts            55       55       42       61       42       46       47
brutes          80.5     80.5     77.5       81     77.5       75     73.5
undead            73       65       63     68.5       60     55.5     54.5
swarm           59.5     59.5     72.5     72.5       64     68.5        -
cunning           63       93     94.5       99       92     94.5       94
casters         79.5       75     74.5       75       72       75     75.5
lich            75.5     38.5       34     32.5       46     38.5       34
legendary       34.5       32       30     35.5     37.5       32       30
day               87     79.5       84     90.5     81.5     84.5       83
mean            67.5     64.2     63.6     68.4     63.6     63.3     61.4
```

- **Does the tier matter, and does it match intuition?** In open mode, yes: forced on the same monsters the party's win rate goes mindless 68.4, animal 63.6, cunning 56.2, genius 55.1: smarter monsters win more, dumb ones less. The beasts row is the clearest (61 / 42 / 27 / 24). In learn and blind the monsters' own
  knowledge limits what a smarter profile can use, so the tiers above animal sit within noise of each other (62-63).
- **Reversals, with a cause.** The lich (mindless 32.5 against genius 57.5) and the legendary boss (35.5 against 51.5-53) go the other way. Cause: the v2 self-care terms (`risk`, `dodge`, standing off, retreat) cost a lone caster or boss turns, and a creature that zeroes them (the mindless profile) just spends its
  best action each turn; the same gap sits between the old AI (34.5) and v2 (53) on the Tyrant, before any tier. The first draft of genius raised `risk`/`hurt` and widened it, so those were taken out. Lone bosses on v2 are a backlog item (see the roadmap).
- **Not uniformly stronger or weaker.** Auto against the old AI: beasts 55 → 42, undead 73 → 45.5, casters 79.5 → 67.5, lich 75.5 → 57.5, day 87 → 77 (stronger); swarm 59.5 → 72.5 (weaker: a swarm is mindless); brutes, goblins and the Tyrant move within noise or by their v2 gate (the Tyrant 34.5 → 51.5 is the v2 effect above).
- **Party-side rows.** Nothing the party plays changed: `node tests/flagoff-hash.js` and the v2-learn hashes are byte-identical to the tip before this step, so every existing ai-compare row is identical, not just within noise.
- **Zaki's party, hard day, 600 runs (win ± SE).** Monsters on the old AI, before and after this step: blind 86.0 ± 1.4 / 86.0, learn 92.7 ± 1.1 / 92.7, open 95.0 ± 0.9 / 95.0 (identical). Monsters on tiers: blind 86.5 ± 1.4, learn 93.3 ± 1.0, open 95.2 ± 0.9 (within noise, though 8 of its 18 monsters are animals by the rule: ogres, a troll, wolves, owlbears; 9 are cunning and the Mage is a genius, so the effects cancel or are small on that day).
- **Replay observations (60 runs of 6 Dire Wolves against Fighter, Rogue, Cleric, Wizard, morale on).** Animals spread their bites (Fighter 53%, Rogue 15%, Cleric 29%, Wizard 2%) and keep Pack Tactics up (64% of attacks with advantage); cunning wolves dive the Cleric (80%) and geniuses the Cleric and Wizard (97%), with Pack Tactics in 43% of attacks.
  Bloodied animals flee (19 flights in 60 fights), mindless wolves and genius mages never do, cunning ones follow the old rule (43). A genius Mage's area spells caught the same number of the party as a cunning Mage's and never caught its own side in either tier (the area weights show no measurable effect on this fight).
- **Speed.** `node tests/flagoff-hash.js` takes 23 s on the tip before and 22 s after; `node tests/run.js` took 107 s and now 125 s, the increase being the 79 new checks and a fourth AI pass over the day files, not the engine.

**Gate changes.** Every monster plays v2 under `foes: 'tiers'` except swallowers and non-heal dice pools (unchanged `v2Eligible` exclusions; all 47 SRD monsters play on v2 under `tiers`; `tests/run.js` checks they fight). Legendary and lair actions still pick through `choose`.

**Backlog.** Lone bosses and casters on v2 hold back too much (Tyrant, Lich above; done for bosses in phase 4b, "Boss tier" below); legendary and lair actions on v2 (the boss tier weighs them); reactions per tier; a tier for the party's own companions; the War Table could show each monster's tier next to its AI line.

## Boss tier (phase 4b)

Status: built (opt-in, `opts.ai.foes = 'tiers'`). The design was written before the code; the parts marked *(found while building)* came out of the harness, and the results follow.

**Why.** Phase 4 found lone bosses and casters playing worse on v2 than on the old AI (Ember Tyrant: party 34.5 on the old AI, 51.5 on
v2; a mindless Lich 32.5 against a genius one 57.5). Diagnosis on the tip (100 seeded runs, open): the genius Tyrant ends 75% of its turns
with no foe adjacent, standing off at its 10-ft reach, and leaves the Wizard alone (the Wizard takes 36 damage a fight and deals 66; against
the mindless Tyrant 63 and 47). Cutting `risk`/`riskRanged`/`hurt` to a tenth brings the genius Tyrant from 47 to 35 (the old AI 32).
Self-care pays when allies can finish the fight while you hang back; a lone boss that hangs back only gives the party free rounds.
The Lich also lost to two things that are not self-care: a parser bug (its Eldritch Burst, "Melee or Ranged… reach 5 ft. or range 120 ft.", was read as a
5-ft melee attack, so it walked into melee to use it; the SRD Mage's Arcane Burst too: fixed in its own commit, see Results) and, like every v2
monster in open mode, a wrong reading of the party's damage (below, `dprSeen`).

**Tier.** `boss` is a fifth tier in `AI_TIERS` (above genius). Default rule (`tierOf`, `AI_TIERS.rules.boss`): any creature with legendary
actions (`ext.legendaryActions` or an action in slot 2), lair actions (slot 3), Legendary Resistance (`ext.legendaryResistance`), or a
boss-style reaction (a slot-4 action that acts on a foe: a cancel, a debuff, Counterspell; Parry and other self buffs do not count).
`ext.aiTier` still wins, and the Forge's Smartness select has the value. Opt-in as before (`opts.ai.foes = 'tiers'`); nothing else changes.

**The profile** is genius plus an `AI_BASE.boss` block. Every key in `AI_BASE.boss` is neutral in the base (1 for a factor, 0 for a
weight, `'rule'` for a picker), so no other tier or the party changes.

| key | base | boss | what it measures |
|---|---|---|---|
| `solo` | 1 | 0.25 | self-care (`risk`, dodge, spacing, hiding: the `safety` factor) × `solo + (1 − solo) × share`, `share` = the DPR of its standing allies ÷ its side's DPR (its own side: real numbers). A lone boss keeps a quarter of its self-care; with an escort that does most of the damage, nearly all of it |
| `soloOa` | 1 | 0.5 | the same for opportunity attacks along its path |
| `legendary` | `'rule'` | `'weigh'` | `'rule'`: `choose` as before. `'weigh'`: each legendary action it can pay for is aimed and valued by v2 (`v2Aim` / `v2AimValue`, from where it stands now, at whoever is best now), against waiting |
| `legKeep` | 0.8 | 0.8 (0.6 since "Boss tuning") | a point kept for a later turn is worth this share of the best value per point seen this fight (its own running estimate, `u.legPer`) |
| `lair` | `'rule'` | `'weigh'` | the same for lair actions (`lair`, start of each round) |
| `legRes` | `'rule'` | `'weigh'` | `'rule'`: the old "dangerous" test in `saveRoll`. `'weigh'`: spend when what failing costs beats what one more use is worth later (below) |
| `lrKeep` | 1 | 1 | the price of a use: the worst effect the party has shown it (learn and blind: saves forced on it this day; open: also the party's actions) × `lrKeep` × `lrSpare`^(uses left − 1) |
| `lrSpare` | 0.6 | 0.6 (0.3 since "Boss tuning") | the second, third use held back are each worth less |
| `lrFloor` | 1.5 | 1.5 | until something worse has been shown, the price is at least `lrFloor` of its own turns (discounted by `lrSpare` like the rest: undiscounted, the boss kept uses for control that never came) |
| `lrHorizon` | 3 | 3 | *(found while building)* a use kept is worth something only if the fight lasts: the price × min(1, its rounds left ÷ `lrHorizon`), rounds left = its HP ÷ the party's DPR (`kDpr`) |
| `lrDmg` | 1 | 1 | damage a use avoids (full instead of half, or all of it), in its own HP × its DPR ÷ the party's DPR (HP buys rounds, a round is worth its DPR) |
| `lrDrop` | 3 | 3 | failing would drop it: its HP's worth × this |
| `lrCond` | table | table | a turn lost to the condition, per round it lasts: Incapacitated, Stunned, Paralyzed, Unconscious, Petrified 1 (+0.5 for auto-crits); Restrained, Blinded 0.4; Attacks and saves with Disadvantage 0.35; Frightened 0.25; anything else 0.1 |
| `recharge` | 0 | 1 (0 since "Boss tuning": the price made no boss stronger) | a recharge ability used now gives up using it next turn with chance 1 − p (p = its recharge chance): price `recharge × (1 − p) × max(0, typical − alternative)`; typical = its value on the best `max(1, round(rechargeCatch × foes))` targets, alternative = the best at-will option. So a breath that catches one waits, one that catches three goes |
| `rechargeCatch` | 0.5 | 0.5 | the share of the foes a typical use catches |
| `planOpen` / `planSave` | 0.5 / 0.8 | same | `ext.aiPlan` (below): a share of the option's value, added to its pacing tax (so a hint scales with what it is weighed against) |
| `planTarget` | 6 | 6 | `ext.aiPlan.target`, in points |
| `lrLeg` / `lrTurns` / `legRate` | 0.15 / 3 / 0.3 | same | a turn's worth includes this share per legendary action; the most rounds a condition counts; how fast `u.legPer` follows what it sees |
| `w.dprSeen` | 0 | 1 | *(found while building)* open mode: read an enemy's DPR as its best action it can still use, blended with what it has dealt (`kDprOpen`), instead of the sheet's first attack (below) |

A boss's turn, legendary and lair actions all run through v2 scoring, so an unusual toolkit plays by what its parsed actions do (damage,
areas, control, debuffs, heals, buffs): nothing is scripted by name.

**Legendary actions, which and when (`bossLegendary`).** (Since "Boss tuning": after any other creature's turn, allies' too, and `K` counts
those windows.) After each enemy turn: `L` points left, `K` enemy turns left before its own (this
one included). keep(L, K) = min(L, K) × `u.legPer` × `legKeep`. Each action it can pay for scores value + keep(L − cost, K − 1); waiting scores
keep(L, K − 1). Best wins. With more turns ahead than points it waits for a turn where a sweep catches several or a foe stands in reach; with as
many points as turns left it spends. `u.legPer` starts at the first value per point it sees, then follows the best value per point it sees (a
running mean: estimates, not lookahead). *(found while building)* Off its own turn a one-round effect from it ends when its next turn starts, so
a one-round debuff from a legendary or lair action counts only for the foes that still act before then (`bossBefore`): a legendary Command on a
foe who has already acted holds nothing back (the Adult Red Dragon spent 5.7 legendary actions a fight on it before this; 2.5 after).

**Legendary Resistance (`bossLR`).** On a failed save: loss = turns lost (duration: one round 1; "repeat the save" 1 ÷ its chance to pass,
at most 3; longer 3) × `lrCond` × (its DPR + its legendary actions' share) + damage avoided × `lrDmg` × its DPR ÷ the party's DPR (`kDpr`
summed) + `lrDrop` × its HP if the failure would drop it. Spend when loss ≥ price (× the `lrHorizon` factor). The worst effect seen is remembered per creature
(`u.lrSeen`, from saves forced on it, passed or failed), so in learn it learns the party's save-or-suck spells as they are cast. A half-damage
save costs half the damage, so it is rarely worth a use; Hold Monster is. The old rule (any disabling condition, or a big bite of damage) stays
for every other creature.

**`ext.aiPlan` (authored hints, optional, War Table only).** `{ open: 'Action name', save: [{ action: 'Action name', until: 'bloodied' | round }], target: 'caster' | 'healer' | 'melee' | 'ranged' | 'wounded' }`. `open`: the
named action gets `planOpen` points on its first turn. `save`: the named action costs `planSave` points until it is bloodied or the round
comes. `target`: foes of that type (read through `kCaster`, `kHeals`, `kReach`, `kFrac`) get `planTarget` points. Terms, not vetoes: a
strong enough option still wins. Data only, under `ext`; `exportCreature` leaves it out of the day file like `ext.scores` (it is War Table
only); no Forge UI (JSON). Names match from the start, case-insensitive (`'Cinder'` matches Cinder Storm).

**Knowledge.** A boss reads the party only through the `k*` accessors and its mode; learn learns within the fight through the existing code
(`learnSave`, `learnDc` and the rest), plus `u.lrSeen` above. Blind is not edited.

*(found while building)* **Open mode read the party's damage wrong, for every v2 monster.** `kDpr` in open returns `t.dpr`, the average of a
creature's first attack action (`avgPerTurn`). For a caster that is its cantrip: the level-5 Wizard reads as 4.5 a round and the Cleric as 5.5,
while the Wizard deals 55-63 a fight to the Tyrant. So an open-mode monster thinks the casters are harmless, and plays worse with the truth than
blind does (the Tyrant boss: open 42.5, the same boss reading blind 22.5; with each accessor read blind in turn, only `kDpr` moved it, 34.5 →
18.0 with self-care off). The boss reads it through `kDprOpen` (`w.dprSeen` 1): the best action the foe can still use (a spell while it has the
slot), blended with what it has dealt this fight, as learn blends its prior. `t.dpr` itself is not changed (the old AI and the rules use it), and
no other tier reads it this way yet (backlog: it is likely part of why v2 monsters are weaker in open than in learn in the phase 4 tables).

**Left out (decided before the code).** Legendary moves (the parser drops "movement only" legendary actions); damage reactions such as
Searing Retort (no engine rule fires slot-4 attacks; Shield-, Barbs- and cut-style reactions already go through the reaction layer with
the boss's knowledge, and cancels are a rule); summoners (phase 7); phases beyond what the rules already gate (`condition: 'is under half
HP'` actions become usable when bloodied, and v2 scores them then; `aiPlan.save` with `until: 'bloodied'` lets an author hold one back).

### Results (phase 4b)

**Baseline (tip 606c08e).** `npm test` 602/602 (89 s); `node tests/flagoff-hash.js` 16 s; the TIER family reproduced the phase 4 table exactly
(beasts, brutes, undead checked row by row: the engine is deterministic), so the phase 4 table is the "before". Tyrant: old AI 34.5, genius
51.5; Lich: old AI 75.5, genius 57.5.

**What the gap was, and what closed it** (party win %, 200 seeded runs, open unless said):

| cause | evidence | fix |
|---|---|---|
| self-care with no one else holding the line | genius Tyrant stood off at reach 75% of its turns; `risk` cut to a tenth: 47 → 35 | `solo` 0.25: 51.5 → 43 |
| a parser bug: "Melee or Ranged… reach 5 ft. or range 120 ft." read as 5-ft melee (the SRD Lich's Eldritch Burst, the SRD Mage's Arcane Burst) | the open-mode Lich walked into melee for its main attack | own commit (74c2de5): the range is 120 ft, `ext.anyRange` keeps it a melee attack up close. Changes the old AI and every tier for those two monsters |
| open mode read a caster's damage as its cantrip (`kDpr` = `t.dpr`, the first attack: Wizard 4.5, Cleric 5.5) | the same boss reading blind won 22.5 against 42.5 open; reading only `kDpr` blind: 34.5 → 18.0 | `kDprOpen` (`w.dprSeen` 1): Tyrant 42.5 → 26.5, dragon 26 → 21, Lich 46.5 → 40.5 |
| a legendary Command on a foe who had already acted (a one-round effect off its turn ends when its next turn starts) | the dragon spent 5.7 legendary actions a fight on it | `bossBefore`: dragon 33 → 26 |
| the recharge price on legendary actions (the parser gives a 2- or 3-cost action a recharge) | Tyrant: Ember Burst 0.6 a fight against the old AI's 2.2; greedy legendary picker 18.0 against weighed 26.5 | price on main-turn actions only: weighed legendary now ahead of greedy on every boss but the Tyrant in open (21.5 vs 18.0, ~1 SE) |
| Legendary Resistance kept to the end | the boss died with uses left (Zaki's boss day, learn) | `lrHorizon` 3: Zaki learn 65.0 → 60.5, Lich learn 27 → 24 |

Tried and dropped: an explicit "surrounded" term (each melee foe past the second that can reach the square, × its DPR): no gain against Zaki's
six PCs (92 vs 94.5), a loss on the four-PC Tyrant (learn 21.5 → 31.5-34). An undiscounted Legendary Resistance floor (spend only on effects
worth 1.5 of its turns): Zaki's boss day in learn 62.2 → 69.7 (kept for control that never came).

**The boss table** (`node tests/ai-compare.js 200 '^BOSS'`; party Fighter, Barbarian, Cleric, Wizard on v2, learning; the boss's knowledge is
the mode; party win %, SE 1.5-3.5; lower = a stronger boss). Old AI = the monsters on the old AI (it reads the knowledge mode too).

| boss | mode | old AI | genius | boss | shift vs old AI | vs genius |
|---|---|---|---|---|---|---|
| dragon (Adult Red Dragon + lair, 160 HP, 0.35 dmg) | open | 21.0 | 33.0 | 21.0 | 0 | −12 |
| | learn | 23.5 | 30.5 | 16.5 | −7 | −14 |
| | blind | 24.0 | 29.0 | 28.0 | +4 (1.2 SE) | −1 |
| lich (SRD Lich, 110 HP, half dmg) | open | 74.0 | 61.0 | 37.0 | −37 | −24 |
| | learn | 52.5 | 36.5 | 24.0 | −28.5 | −12.5 |
| | blind | 55.0 | 36.5 | 23.0 | −32 | −13.5 |
| brute (Grukk, legendary, no spells, Int 7, 260 HP) | open | 91.0 | 90.5 | 70.0 | −21 | −20.5 |
| | learn | 91.0 | 94.5 | 77.0 | −14 | −17.5 |
| | blind | 91.0 | 95.0 | 75.0 | −16 | −20 |
| tyrant (Ember Tyrant, 140 HP, 0.4 dmg) | open | 34.5 | 51.5 | 21.5 | −13 | −30 |
| | learn | 32.5 | 28.5 | 23.0 | −9.5 | −5.5 |
| | blind | 35.0 | 30.0 | 21.0 | −14 | −9 |
| escort (Osric + lair, 4 Bandits) | open | 82.0 | 77.5 | 49.5 | −32.5 | −28 |
| | learn | 91.0 | 95.5 | 88.5 | −2.5 | −7 |
| | blind | 91.0 | 93.0 | 89.5 | −1.5 | −3.5 |

The boss tier is the strongest of the three on every boss and mode, except the dragon in blind, where it sits 4 points above the old AI (1.2 SE,
noise; it is 1 under genius). In the escort rows only the boss is forced; the Bandits keep their tier.

**TIER rows.** No non-boss row moved from the boss tier (the hashes below, and by construction: every boss key is neutral outside the boss
profile). The parser fix moved the rows with the SRD Mage or Lich for every arm: casters (old AI 79.5 → 76.0, v2 66.5 → 62.0, genius 69.5 → 62.0),
the 3-fight day (old AI 87 → 78.5, genius 83 → 78.0): the Mage now attacks from range, so those monsters got stronger. "auto" on the Tyrant
row is now the boss: open 51.5 → 21.5, learn 28.5 → 23.0, blind 30.0 → 21.0; on the Lich row 57.5 → 37.0, 38 → 24.0, 34 → 23.0. A forced
mindless Lich (29.5 open) still beats the boss Lich in open (37.0); in learn and blind the boss is ahead (24 vs 31, 23 vs 29.5). Cause: the rest
of open mode (true HP, AC, saves) still reads worse than the blind priors for v2 monsters; only `kDpr` was fixed, and only for bosses (backlog).

**Hashes.** `node tests/flagoff-hash.js`, `AI=v2 KNOW=learn` (`tests/fixtures/hashes-v2-learn.txt`) and `AI=v2 FOES=tiers KNOW=learn` are
identical before and after the boss work. The parser commit changed them on purpose for the one hash day with the SRD Mage (medium-day: 9 of
96 flag-off hashes, 6 v2-learn lines; the fixture was regenerated in that commit). `tests/flagoff-hash.js` gained `FOES=` (unset = as before).

**Zaki's party** (`parties/zaki-party-level-5.json`, 600 runs, both sides reading the mode, party win % ± SE). Hard day (no boss), tip → now:
old AI blind 87.7 / 87.7, learn 94.8 / 94.8, open 95.0 / 95.0; tiers blind 91.0 / 91.0, learn 93.8 / 93.8, open 94.8 / 94.8 (identical).
Boss day (hard-day fights 1-2, then the Ember Tyrant at 140 HP and 0.4 damage):

| mode | old AI | tiers on the tip (Tyrant genius) | tiers now (Tyrant boss) |
|---|---|---|---|
| blind | 65.3 ± 1.9 | 63.5 ± 2.0 | 63.3 ± 2.0 |
| learn | 55.8 ± 2.0 | 56.7 ± 2.0 | 60.5 ± 2.0 |
| open | 77.7 ± 1.7 | 85.5 ± 1.4 | 85.8 ± 1.4 |

The one place the boss tier is not ahead: against Zaki's six PCs, five of them melee, arriving after two fights. Blind is level, learn is 4.7
points weaker than the old AI (1.7 SE) and open 8 weaker (3.6 SE), level with the old genius Tyrant. Cause (ablations, 600 runs): every boss knob
costs a little here (all off: learn 56.7, open 79.7), the largest being low self-care (`solo` 1: open 81.2) and weighed Legendary Resistance
(the old rule: learn 60.5 before `lrHorizon`). The four-PC bosses want the opposite settings, so the profile follows the five-boss table; this
day is in the backlog.

**Replays** (`learn`, 50 fights each and one fight read through; the script prints the boss's own events):
- *Legendary actions.* Spent between turns, spread over the round (after each party member's turn, roughly evenly), with 0.3-0.8 holds a fight
  ("holds its legendary actions for a better moment") when the points outnumber the turns left. The dragon: Command after the Barbarian (who acts
  after it), Scorching Ray after the others; the brute: Ground Slam when two or three stand within 10 ft (2.5 caught per Slam against 1.8 on the
  old AI, 47 Slams against 100), Club otherwise; the Lich: Disrupt Life after each turn (as the old AI). Never more points than it has.
- *Legendary Resistance.* The escort's Osric: 29 uses on Hold Person, 9 on Fireball (the old AI: 16 and 37). The brute (2 uses): at 1-15 HP every
  time, as the end nears, never on a full-HP half-damage save. The dragon: Lightning Bolt 13 times, half of them at 128-160 HP: a 20-30 damage
  save is worth a use when three are left and nothing worse has been seen (the discounted floor, kept on purpose: see above). The Lich: Fireball,
  as the old AI.
- *Positioning.* Against four PCs the bosses end a turn with 0.3 foes adjacent on average (the old AI 0.2); the brute 1.0 (old AI 1.45, it stands
  off at its 10-ft reach more). A lone boss does walk into melee for its best target: the Tyrant reaches the Wizard as often as its speed allows.
- *Breath.* The dragon breathes on 2.4 of the party a breath, the old AI 2.9: v2's area aim (genius the same) catches four less often
  (22 of 110 breaths against 51). The recharge price cut one-target breaths only a little (33 against 36 on genius). Area aim is a v2 job, not a
  boss one (backlog). Cinder Storm: 2.9 caught (old AI 2.8); Osric's Ruinous Fortune 3.5 (old AI 2.8).
- *Lair.* The dragon's Fire Geyser every round with a 1-in-270 Choking Smoke (Poisoned is worth little); Osric alternates The Wards Wake
  (Incapacitated, 66) and Shattering Display (84), where the old AI took the first in its list (136 Displays).

**Area and friendly fire at full strength.** `ffValue` works and is not inert: the boss dragon with four Bandits caught 88 of its own escort
in 200 fights with `ffValue` 0 and none at 1.3 or 3; the win rate moved within noise (13.0 / 11.5 / 11.5). `areaRisk` (spacing against the
party's areas) matters for a boss with an escort: 60.0 at 0, 50.5 at 1.4 (the genius value, kept), 39.5 at 3, mostly by keeping Osric where the
party's areas are fewer (348 → 265 a 200 fights). Not raised to 3: one scenario, and calibrating it is a cross-tier job.

**Speed.** `node tests/flagoff-hash.js` 16.3 s → 15.8 s; `node tests/run.js` 89 s → 97 s (+9%, the 26 new checks). Per fight, the boss arm
against the genius arm in the same harness: dragon 220 / 235 ms, Lich 54 / 62, Tyrant 103 / 103, escort 81 / 106, brute 84 / 71 (+18%: each
legendary option is aimed after every enemy turn).

**Left out on purpose.** Legendary moves (dropped by the parser), damage reactions (Searing Retort: no engine rule), summoners (phase 7), phases
beyond `condition` (none of the test bosses has phase data), a Forge UI for `ext.aiPlan`, the open-mode reading fix for the other tiers and the
party (it changes their logs: backlog), v2's area aim.

## Open mode reads a caster's damage (after phase 4b)

Status: built for the party on v2. The design was written first and changed as it was measured; what was tried and dropped is listed.

**The problem.** In open mode `kDpr` returns `t.dpr`, the average of a creature's first attack action (`avgPerTurn`): a caster reads as its
cantrip (a level-5 Wizard 4.5 a round). The boss tier already read better (`kDprOpen`); this step was to give every v2 reader the better reading.

**What is built.** `kDprOpen` reads an enemy's DPR as the best attack it can still use (a spell while it has the slot), never under `t.dpr`.
Who reads it that way is data (`w`):

| key | base | boss | what it does |
|---|---|---|---|
| `dprSeenPC` | 1 | 1 | the party reads `kDprOpen` in open mode |
| `dprSeen` | 0 | 1 | monsters read it (only the boss tier) |
| `dprSeenDealt` | 0 | 1 | blend that reading with what the foe has dealt this fight (prior weight 1.5 turns × `dprSeen`/`dprSeenPC`), as learn does |
| `dprSeenGap` | 0 | 1 | in `v2Value` (the damage weight × (1 + DPR ÷ `dprScale`) and the kill term), weigh by the sheet's DPR plus this share of what the better reading adds (`kDprW`) |

So for the party the better reading drives targeting, posture, focus, threat and danger, while a point of damage is still weighed by the sheet's
DPR. The boss tier keeps exactly what phase 4b calibrated. The old AI never reads any of it (the gate is `u.v2`), and learn and blind do not go
through `kDprOpen`: `node tests/flagoff-hash.js`, `hashes-v2-learn.txt` and `AI=v2 FOES=tiers KNOW=learn` are identical.

**How it was measured, and what was dropped** (party win %; every harness family before and after, 200 runs, same seeds; 600 runs to confirm):

1. *Everyone on, blended* (`dprSeen` 1 in `AI_BASE`). Monsters: big gains where casters matter (the Tyrant on plain v2 53 → 25, the Lich 66 → 45.5)
   but real losses in undead and the 3-fight day (600 runs: undead plain v2 42.8 → 55.2, cunning 28.5 → 40.0, genius 26.3 → 42.0; day cunning
   74.5 → 80.5, genius 74.3 → 80.0; higher = weaker monsters). With the casters read right, slow melee monsters dive the back line and lose: a
   targeting weakness the better input exposes. **Monsters stay off** (`dprSeen` 0) outside the boss tier.
2. *The party alone, blended.* 81 rows moved, 51 up, mean +1.2, none worse beyond 2 SE; but Zaki's boss day (hard-day fights 1-2, then the
   Ember Tyrant; tiered monsters, open) fell 85.8 → 78.7 (−3.2 SE). Not pacing (fights 1-2 spent the same slots); the Tyrant fight was lost more
   often after a depleted start. Ablation (the old reading inside one function at a time, party only) put it in `v2Value`: the damage weight
   grows with the foe's DPR and heals do not, so the higher, truer reading of the Tyrant pulled a worn-down party from healing to damage.
3. *A larger scale for the new reading* (`dprScale` 30 on it): the boss day recovered (83.5) but RC2 (Eldar and a Fighter against two Hill
   Giants and an Ogre) fell 45.7 → 35.5 at 600 runs: the scale cut the weight of martial foes the sheet already read right. Dropped.
4. *The sheet's DPR in `v2Value`* (`dprSeenGap` 0; 0.3 cost the boss day another point): boss day 82.5, RC2 42.0, both within 2 SE, but DUMB 5
   (a Goliath Fighter and a Rogue against goblins, then Ogres) 20.3 → 15.0 at 600 runs. The blend with damage dealt adds luck (an Ogre that missed
   reads harmless) and no information the sheet lacked. `dprSeenDealt` 0 for the party: DUMB 5 17.7, RC2 45.5, boss day 84.7.

**Results (final).** Party families: 343 rows, 315 identical, 28 moved (14 up, 14 down, mean +0.25), **none beyond 1.5 SE either way** (the
worst: −1.0, 0.5 SE). Largest gains: H6 mixed hybrids and casters 81 → 85, the mixed party on the hard day 93.5 → 96, F2 Zaki + two green
dragons 24 → 27. Boss rows identical. Zaki's party in open, 600 runs: hard day 95.0 → 95.7 (old-AI monsters), 94.8 → 97.3 (tiered); boss day
77.7 → 77.2 and 85.8 → 84.5 (noise). The bigger gains of the first two arms (B1/B7 dragon +9.5, Mages + Guards +9) came with the losses above.

`tests/run.js`: a rules scanner fix found on the way. A Warlock's Hellish Rebuke can kill a Mage partway through its Fireball; the rest of the
Fireball's saves are logged after the death, which the scanner counted as acts by the dead. One area effect lands on everyone at once, so the
scanner now accepts saves inside an area its caster began alive (the engine is unchanged).

**Backlog.** The monsters' targeting once casters are read right (undead, the 3-fight day); healing against a big hitter is not weighed by its
DPR the way damage is (why the better reading in `v2Value` hurt a worn-down party); the B1/B7 and Mage gains are there to win back if those two
are fixed.

## Rules accuracy pass (2024 / SRD 5.2; rules, not AI)

Behaviour changes to the rules engine, one commit each; hashes move on purpose. Evidence per step is in the commit message.

**1. Concentration saves.** A hit on a concentrating creature now rolls `saveRoll(tgt, dc, null, 'con', { bonus: concBonusOf(tgt), conc: true })`
instead of `d20 + conSave + concBonus`: the Con save with proficiency, Bless/Bane-style `save` buffs, advantage and disadvantage from conditions,
Indomitable. DC = max(10, damage / 2), at most 30. `concBonusOf` is Bladesong's Int (a buff's `concBonus`) and stays flat. The save context other
rolls set (`_saveDmg`, `_saveStakes`…) is put aside for it and restored. Legendary Resistance and Luck read the "stakes" of a save and a lost spell is
not a danger condition, so they are not spent here (the same rule as other saves, with stakes 0); nobody *learns* from the roll (`conc` skips
`learnSave`). v2's own estimate (`pfConc` in `v2TurnInner`) now reads `concMod(u)`, the same bonus the roll uses; the learn-mode estimate of a
foe's concentration break (`knowledge.js`, `targetValue`) still uses `kSave(.., 'con')` alone. War Caster (advantage on concentration saves) is not read
from sheets yet: backlog.

**2. Prone.** Read first: attacks against a prone creature already had advantage within 5 ft and disadvantage beyond (`attackRoll`, `hitChance`);
a prone attacker's own disadvantage was missing, standing up was free (a fall's Prone buff was `1 round` and ended at the faller's own next turn
start), and nothing cost movement. Now: `DIS_SELF` has `Prone` (the roll and the AI's `hitChance` both read it). `standUp(u)` runs at the start
of a creature's turn (`turn`): a prone creature that `canStand` (not incapacitated, held, restrained, speed above 0) drops its Prone and pays half
its speed (rounded up to 5 ft, `standCost`), recorded as `u.stoodFt` for that turn only (`stoodTurn`). `speedOf` subtracts it, so every movement
budget and the AI's reach estimates see it; a creature still prone, not yet on its turn, is read as having already stood (half speed), so
enemies' reach estimates match what the turn will give. Falls (`fallProne`: climbing, falling from height, spat out) now last `until it stands up`
instead of `1 round`. Crawling covers the same distance as standing then walking (half), and also stays prone, so the engine always stands.
Nothing parsed from a statblock or spell sets Prone yet (only these engine falls do), so the effect is small today.

**3. The dead and initiative.** `runEncounter` rolled initiative for every unit, so a party member lost in an earlier fight (the party carries
its dead through the day) was in the log's "Initiative:" line and `order`, only skipped when its turn came. Now a dead unit takes no roll
(`u.init` is `undefined`; the roll's random draw goes with it, so days with a death change) and is not in `order`. Revives (`endFightRevives`) happen
between fights, and only for someone who died in that fight, so a revived member is alive when the next fight starts and rolls like anyone else;
nobody is raised mid-fight, so `order` never needs an insert.

**4. Short rest with Hit Dice.** `runDay`'s short rest healed every living party member to full. Now `shortRestHp(u, sim)` (`day.js`): a party
member with Hit Dice (`u.hd = { die, max, left, con }`, from `hitDiceOf` in `base.js`) rolls one die at a time plus its Con modifier (0 at the least)
until it is at full HP or out of dice, so it spends the fewest it can; the log's first lines of the next fight say what was spent
("Fighter rests: 2 Hit Dice (d10) for +14 HP, 3/5 left"). The dice are `ext.hitDice = { die, count, con }`: written by `tools/build-party.js` (die by class,
one per level, Con modifier) and the sheet reader (main class's die, total level; a multiclass sheet is approximated by that one die), added to saved
built-in members where missing by `PARTY_EXT_UPDATES[16]` (nobody is swapped, so edits stay; this differs from listing ids in `PARTY_UPDATES`), and
otherwise worked out in the engine from `class.type`/`level` and the Con save (less proficiency for Barbarian, Fighter, Sorcerer), which is how
older saves and `parties/zaki-party-level-5.json` get them with no file change. No class and no dice (a monster used as a player): healed fully as before.
`ext.hitDice` is War Table only and `exportCreature` strips it, so day exports are unchanged. `opts.rules.rest` is `'hitdice'` (default; a saved
workspace with no setting reads as this) or `'full'` (the old rule, which draws no random numbers, so its logs are the old ones); the War Table has
a "Rules: Short rest" select saved with the workspace. Slot, pool and per-rest abilities that recover on a short rest are untouched. The engine has no
long rest (a run is one day, every day starts with all dice), so "half the dice back" is not modelled. AI estimates never assumed a full-HP rest
(only slots and pools read `restBeforeNext`), so nothing there needed to change.

## Pasquale Minuzzi: coin flips, hit riders and a bolt pool (rules + v2; no old-AI behaviour)

A CR 10 homebrew (`tests/statblocks/pasquale.txt`) needed pieces the engine did not have. All of them are **data on `ext`**, read only where the data is
present, so every creature without them plays and hashes exactly as before. Rules go in the engine (every AI gets them); scoring is v2 only, as weights in
`AI_BASE` plus a term, and a creature on the old AI simply never chooses the coin reaction or Double Down (v1 is going away; nothing is added there).

**Trained Shooter** (`ext.closeShot`, creature): a ranged attack made within 5 ft of a hostile creature has no disadvantage (`attackRoll`, the line that
adds it). Loading is not modelled by the engine at all, so "ignores loading" needs no data. No existing flag did this (the sheet reader has no Crossbow
Expert yet); it can reuse this one later. v2's `hitChance` never priced the close-range disadvantage, so scoring is unchanged.

**Trained Fighter** (`ext.meleeHitNoOA`, creature): it does not provoke an opportunity attack from a creature it has hit with a melee attack *this turn*.
`attackOnce` records the target's uid in `u.meleeHits` (stamped with `turnSeq`) on a melee hit on its own turn; `moveAlongSteps` skips an enemy that is in
that set. Per creature, not "disengaged": the others it left alone still get their opportunity attack.

**Hit riders on one action** (`ext.bolt`, on the attack): `{ resource, cost, base, dice }` where `dice` is the rider's damage, `base` the damage without
it, and `dpr` stays the full sum (the number the export, the AI's `expected` and `kDpr` already read). On a *hit* the engine draws `cost` from the pool
`ext.resources[resource]` (the existing shared-pool machinery: `u.uses['res:<name>']`, `resMax`, reset on the day) **per hit, not per attack**: a
Multiattack of three swings is one action, and a bolt is only fired by a swing that hits. When the pool is empty `attackOnce` rolls `base` instead, so the rider
is lost and the swing still works. `expected` is not told the pool is empty (it reads the full `dpr`): a small over-estimate late in a long fight, accepted.
Parsed from "Whenever X hits with a *<action name>*, … (damage) … He carries twelve *<things>*": the trait attaches to the action(s) whose names the
sentence names, and any other action whose text says "from a *<thing>*" (Point-Blank Shot) gets the same pool cost.

**Damage near the target** (`ext.nearBonus: { dice, type, within }`, on the attack): "plus 3 (1d6) piercing damage if the target is within 15 feet".
Rolled on a hit when the target is within `within` ft; `expected` adds its average at that distance. Neither the hit-roll nor `dpr` changes.

**Once per turn, the second hit** (`ext.followThrough: { dice, type }`, creature; Follow Through): the first time in a turn a creature hits the same
target with two attacks (the second hit), the extra dice are added to that second hit's damage (one damage instance, like Sneak Attack). `u.ftSeq`
= `turnSeq` marks it used, the way `saSeq` does for Sneak Attack. The AI is not told: it is worth about 7 per turn and is not in `expected`.

**The coin primitive** (`ext.coin`, on a self-buff action; engine function `coinFlip`):
`{ p: 0.5, heads: OUTCOME, tails: OUTCOME }`, an OUTCOME being `{ buff: { condition, duration }, hitDmg: '2d8', hitType: 'force', miss: true, lasts: 'turn' | 'next' }`.
`p` is the chance of heads (default 0.5), drawn from the engine's seeded generator, so runs reproduce. `buff` is applied to the flipper
through `addBuff` with the new expiry `'next attack roll'` (spent by the next *attack roll*, not by a save-based action; dropped like
`'until next attack made'` in `attackRoll`); `hitDmg` is carried on the buff and added to that attack's damage on a hit (doubled on a crit); `lasts`
sets `endTurn` on the buff: `'turn'` ends it with this turn, `'next'` with the creature's next turn (`endTurn` is checked in `endTurn()`).
`miss: true` is only for a reaction offered at the `hit` trigger: the attack becomes a miss. Both Double Down and Call It in the Air are this one
shape. The action keeps a plain `buff` (heads' advantage) so `validateMonster` is happy and carries `ext.wtOnly`: a plain export would be *wrong*
about a coin, so exports leave both out, as for the other War-Table-only effects.

**Call It in the Air as a reaction** goes through the reaction layer: `reactKind` gives `'coin'` to a slot-4 action with `ext.coin`, `REACT_ON.coin` = `['hit']`,
`reactHitV2` offers it beside Shield and Parry, and `reactCoinDo` flips and applies. It uses `u.reaction`, the one reaction per round, so "once per round"
and "not after Parry" need no flag: whoever is taken first spends it. Value (v2, same points as Shield): `p_heads × (the hit it turns into a miss, × crit weight)
− (1 − p_heads) × tails` with tails priced as `AI_BASE.coin.tails` × the best one-hit damage the creature has (the disadvantage on one attack roll is
worth about p(1 − p) of a hit, 0.25 at an even hit chance), then `reactPrice` as for any reaction. The attacker never reads it: the knowledge modes
learn from the die, and `kAc`/`hitChance` do not mention a coin, so blind and learn see only a miss.

**Double Down as a bonus action** (`v2SelfValue`, `ext.coin` branch): expected damage of the next attack roll with `p` of advantage and `hitDmg`
and `1 − p` of disadvantage, from the main attack's hit chance `m.p` and its damage per hit: `p × (dmg × (pAdv − m.p) + hitDmg × pAdv) + (1 − p) ×
dmg × (pDis − m.p)`, × `AI_BASE.coin.weight` (1). It is skipped in the `pre` phase (nothing to gain by flipping before it moves) and competes in `post`
with Shoulder Check and the other bonus options on the same footing as every self-buff (`offer`). Neutral for creatures with no `ext.coin`.

**Gaps kept, not modelled** (each keeps a note): Shoulder Check's push and prone are read as a debuff only if the parser finds them; the move up to
10 ft after it is movement the War Table already positions. *Parry* in the engine is a +AC against any hit, not only melee (pre-existing: all `adds N to its AC` reactions
read the same; changing it would change other creatures). The coin's extra force damage is added to the weapon's damage in one lump (typed as the weapon).

**Checks.** All hash sets (old AI; v2 open, learn, blind; v2 with tiers; `PREFIGHT=0`; the BOSS and TIER tables) are compared before and after each commit. A
scenario in `tests/ai-compare.js` (`^PASQ`) runs him against `parties/zaki-party-level-5.json` and again with `ext.coin` removed, to show what the coin
features do.

### Results (Pasquale; `node tests/ai-compare.js 200 '^PASQ'`, 200 seeded days, party and Pasquale on v2, both sides' knowledge in the row's mode)

Hash sets before and after (old AI; v2 open, learn, blind; v2 with tiers; `PREFIGHT=0`; the learn fixture) are identical, the TIER and BOSS tables (100 runs, three modes, 216 rows) are identical but for the timing column, and every SRD and test statblock other than Pasquale parses to the same JSON.

Alone against Zaki's party the CR 10 as written is dead in 2 to 3 rounds (the party wins 100% in every mode), too short for a coin or the bolts to count, so the second block gives him 471 HP:

| 471 HP, party win | open | learn | blind |
|---|---|---|---|
| as written | 98.5 ± 0.9 | 99.0 ± 0.7 | 79.5 ± 2.9 |
| without Double Down and Call It | 97.5 ± 1.1 | 100.0 ± 0.0 | 85.0 ± 2.5 |
| as written, `react.base` 3 (a cheap reaction) | 97.5 ± 1.1 | 98.0 ± 1.0 | 75.5 ± 3.0 |

Only blind is outside noise, and then barely (the coin is worth about 5 points of party win there, 1.4 standard errors; with the cheap reaction about 10, 2.5). Double Down is flipped 2 times a long fight (0.7 in the short one), and heads comes up half the time. **Call It in the Air is almost never offered at the shared reaction price** (`react.base` 8: 0.03 to 0.4 a long fight): at an even coin its value is half a hit less a quarter of one of his own, so only a hit of about 20 points or more clears 8. With `react.base` 3 it is used 1 to 1.8 times a fight, half of them heads. That is the same reading every other reaction gets, so it stays; a profile can lower it per creature (`ext.aiProfile: { react: { base: 3 } }`).
Bolts: 1 to 3.4 hits a fight take one (9.5 in the blind long fight), so twelve is not exhausted in these fights; the empty-pool path is covered by the engine test.

## Elia Dantes: a slowing bolt, Push Your Luck and "one of them can be a burst" (rules + v2; no old-AI behaviour)

A CR 7 homebrew (`tests/statblocks/elia.txt`). Same rule as Pasquale: **data on `ext`**, read only where present, so creatures without it hash as before;
rules in the engine, scoring in v2 only as `AI_BASE` weights plus a term, nothing added to `ai-v1.js` (an old-AI Elia never pushes her luck).

**Chain Bolts** (`ext.bolt` with `effect: { slowHalf: true }`, no `dice`): the existing hit-rider pool, but the rider is an effect, not damage. "Elia carries
twelve chain bolts. A creature hit by a chain bolt has its speed halved until the end of its next turn." The statblock does not say which attacks fire one:
**assumed: every Carabina hit (and every Burst hit) takes one bolt from the pool of twelve while it lasts**; with the pool empty the hit is a plain hit.
The effect is a buff with `speedMult: 0.5` (new; `rawSpeed` multiplies after the flat bonuses, so `speedOf`, the movement maps, the AI's reach estimates and
the stand-up cost all read it) and `endTurn` = the target's `turnNo + 1`, so it is dropped at the end of the target's next turn (the coin machinery's
`endTurn`). Halving is a multiplier, not `onHit.slow`'s fixed feet, because the statblock says halved (a 60 ft flyer loses 30). Two hits do not stack (same buff id and source replace).

**Push Your Luck** (`ext.pushLuck: { dice }`, creature): in `attackRoll`, when its own attack roll misses (a natural 1 included) the creature may reroll with the
same advantage or disadvantage and must keep the new die; each use takes `dice` damage (1d4) straight off its hit points (not an attack, no reaction, no concentration
save, but a hit point loss all the same). The decision is `pushLuckValue` (v2, `AI_BASE.push`): the chance the new die hits × the hit's damage (crit weight for a 20), less
`push.cost` × the expected self-damage, and never when `hp <= the dice's maximum` (it cannot be dropped to 0 by it; `push.floor` adds a margin). The target's AC reads through `kAc`, the
damage through `kHitDmg`'s attacker-side twin (`expected`-style, `kDpr` in learn/blind). Opponents do not read it: it leaves no trace but the log line. A creature not on v2 never uses it.

**"One of them can be a burst"** (parser, general): `readMultiattack` already keeps routines whose counts name several attacks; the sentence "One of them can be
a <name>" now yields a second routine, the routine with one swing of the first attack swapped for that one. The `Burst` action itself ("expends three pieces of ammunition for one
carabina attack. On a hit, it deals 17 (3d8 + 4)") is read as a copy of the attack it names with the new damage. The combined routine carries its swings in order
(`ext.seq`, `[ {dpr, toHit} ]`, only on a mixed routine), so the burst is a real 3d8 + 4 swing and not an average. **Ammunition is treated as unlimited** (the statblock gives no count; none is invented). The AI
chooses between the 4 × Carabina and the 3 + 1 routine like any two options, by expected damage.

**Tight Grouping** is `ext.followThrough`, unchanged in the rules. New: `expected` adds its average × the chance of two hits among the routine's swings
(`AI_BASE.follow.weight`, 1; 0 = the old reading). It moves Pasquale's PASQ numbers a little; his hash sets do not contain him.

**Trained Shooter** "ignores loading": a plain note, the engine has no loading.
**Not modelled**: the holy coin ("must be on her person": never lost), Masked.

### Results (Elia; `node tests/ai-compare.js 200 '^ELIA'`, 200 seeded days, party and Elia on v2, both sides' knowledge in the row's mode)
Elia alone is no match for the six-member party: **party win is 98.5 to 100 % in every row**, so win rate cannot show the features; the columns that move are the damage the party takes ("Elia dmg") and the per-fight counts.
Damage Elia deals per fight, as written / without each feature (the long block is 495 HP, 3x):

| | open | learn | blind |
|---|---|---|---|
| as written (165 HP) | 31.1 | 46.1 | 76.8 |
| no Push Your Luck | 23.8 | 34.1 | 60.8 |
| no Chain Bolts | 30.4 | 45.4 | 77.4 |
| no burst routine | 28.7 | 36.9 | 63.4 |
| no Tight Grouping | 26.1 | 35.5 | 62.7 |
| all four removed | 11.0 | 18.3 | 31.2 |
| as written (495 HP) | 54.5 | 104.4 | 218.4 |
| no Push Your Luck | 40.6 | 80.4 | 175.8 |
| no Chain Bolts | 56.3 | 104.9 | 214.7 |
| no burst routine | 47.7 | 86.6 | 178.9 |
| no Tight Grouping | 46.6 | 80.8 | 177.5 |
| all four removed | 21.5 | 43.8 | 94.2 |

Push Your Luck is taken 1.3 times a fight (open, 165 HP) and about 6 in 10 pushes turn a miss into a hit (0.8 of 1.3 in the short open fight); it is worth 7 to 16 damage a fight. The
burst routine and Tight Grouping are each worth 3 to 10 (Tight Grouping lands 0.7 to 1.6 times a fight). **Chain Bolts do nothing measurable**: about 2.4 to 5.7 hits a fight halve a speed, but the party is not trying to close
on a shooter that has 100 ft of range, so a halved speed costs it nothing the damage columns can see. Pool: twelve bolts are not used up in these fights (up to 11.4 slowed in the blind 495 HP fight); the empty-pool path is covered by the engine test.
The party's win rate under blind/learn knowledge of Elia never falls under 98.5 %, so nothing "got worse beyond noise" for the party's side; no existing creature's numbers changed (all hash sets identical).

## Phase 6 step 1: gate and move (November 2026)

Two bugs that distort the tables, then v2 + monster tiers made able to replace the old AI. One subsection per step; tables are 200 runs
(600 for Zaki's days), same seeds (`1000 + i × 7919`), party win % ± SE. Harness scripts live in `runs/gate/` (not committed).

### The fixture "mismatch" (step 0b)

`tests/fixtures/hashes-v2-learn.txt` was reported not to match `AI=v2 KNOW=learn node tests/flagoff-hash.js`. It did match: four runs on
the same tree gave the same hashes (deterministic), and the only difference was line endings (`core.autocrlf` checks the fixture out with
CRLF; the script prints LF). Not stale, not nondeterministic, so it was not regenerated. `npm test` now runs the hash script in a child
process beside its checks and compares it with the fixture (line endings ignored), so the fixture cannot drift silently; `.gitattributes`
keeps the fixture LF. `npm test` time unchanged (110 s), 897 → 898 checks.

### The max HP display (step 1, part A)

**Report.** Zaki's party at the start of a fight on the War Table: Tacitus 38/48, Juniper 28/38, Niko 38/48, Faithwalker 43/53, Eldar 37/47,
Kraax 38/38; the extra 10 disappears with Aid off Niko's list, and the win rate goes up without Aid. Only Mage Armor in the morning notes.

**Cause.** A display bug, not a rules bug. `runDay`'s `units` table (the replay's name, team and max HP per creature) was taken when the
fight *ended*, and the frames carry the current HP only. Niko casts **Aid in the fight** at 3rd level (a Pact slot: +10, 3 targets a cast;
two casts reach 5), so frame 0 drew the fight-start HP against the max HP after the casts. The log line is "Aid (L3), max HP +10", which is
why searching for "Aid, max HP" found nothing. Checked: every party member starts fight 1 with `hp == maxHp` in the simulation (Zaki's
hard day, both AIs, 100 days each: 0 below), the preview (`previewPlacement`) casts nothing, units are rebuilt per day (`expandTeam`).
The morning pass never casts Niko's Aid: his budget is `floor(0.25 × 6 slot levels) = 1`, under the 3rd-level Pact slot.

**Fix.** `runEncounter` records `u.maxHp0`; the units table reports it; `unitState` carries `maxHp` once it differs from the fight's start
(so a log changes only where max HP moved in the fight); the War Table draws `st.maxHp || u.maxHp` (tokens, inspector, initiative list).
Play is unchanged. Hashes move only where an in-fight Aid was cast (v1 4, v2 open 3, learn 4, blind 5, tiers 2 / 2, v1 + tiers 4, `PREFIGHT=0`
21 of 96; the BOSS/TIER table identical); `hashes-v2-learn.txt` regenerated.

**Aid on or off** (Zaki's days, Niko's Aid removed; 600 runs; v1 = old AI on both sides, v2 = party v2 and monsters old AI, v2t = party v2 and tiers):

| day | arm | open on → off | learn | blind |
|---|---|---|---|---|
| hard | v1 | 88.7 → 89.2 | 72.2 → 75.2 | 66.3 → 69.7 |
| hard | v2 | 95.7 → 95.2 | 94.8 → 94.5 | 87.7 → 86.8 |
| hard | v2t | 97.3 → 97.2 | 93.7 → 92.7 | 91.2 → 91.3 |
| boss | v1 | 49.3 → 50.3 | 44.2 → 41.5 | 43.0 → 39.8 |
| boss | v2 | 77.2 → 76.8 | 56.2 → 54.0 | 65.3 → 61.0 |
| boss | v2t | 84.5 → 84.5 | 60.5 → 59.0 | 63.5 → 61.0 |

The report's rise is the old AI on the hard day (+3 to +3.4 in learn and blind, about 1.3 SE each): the old AI spends a Pact slot and an
action on Aid mid-fight (its heal list counts an aid target as hurt). On v2 removing Aid never helps beyond noise and costs a little on the
boss day. The Cleric's Aid (roster days, the morning cast plus in-fight ones) is worth 1–3 points on every arm.

### The morning price of a slot (step 1, part B)

**What was measured** (600 runs, the same days and arms; "base" is the table above with everything on):

| change | day | v1 open / learn / blind | v2t open / learn / blind |
|---|---|---|---|
| base | hard | 88.7 / 72.2 / 66.3 | 97.3 / 93.7 / 91.2 |
| | boss | 49.3 / 44.2 / 43.0 | 84.5 / 60.5 / 63.5 |
| Eldar without Mage Armor | hard | 88.2 / 70.0 / 67.5 | 96.0 / 93.2 / 90.7 |
| | boss | 46.5 / 48.8 / 44.2 | 83.3 / 60.8 / 66.8 |
| Faithwalker also has Aid (cast in the morning at 2nd level) | hard | 90.3 / 78.3 / 75.3 | 97.2 / 94.2 / 92.2 |
| | boss | 59.2 / 49.0 / 49.3 | 86.3 / 68.3 / 69.7 |
| `morningShare` 0.5 (only Niko changes: his Aid in the morning) | hard | 92.8 / 83.8 / 82.8 | 97.5 / 95.5 / 94.5 |
| | boss | 60.8 / 54.5 / 48.7 | 87.7 / 65.7 / 71.8 |

Mage Armor is right as it is (noise either way). A morning Aid is worth a lot: +10 max HP on three members for the whole day. But Niko never
cast it, for a reason that has nothing to do with value: the budget is `floor(share × slot levels)`, and a Pact caster's pool is a few slots of
one high level (2 × 3rd = 6 levels, budget 1), so no spell of 2nd level or more ever fits. Any caster whose cheapest slot is above a quarter of
its slot levels is shut out the same way. The share is the wrong tool for a small pool: it says how much of the day to spend, and rounding it
down to nothing says "spend nothing" whatever the spell is worth.

**The fix (`PREFIGHT.minGain`).** A caster's *first* morning cast may go past the share when it is clearly worth its slot: gain per slot level
≥ `minGain` (8 HP, about what pacing prices a slot level at in a fight, `AI_BASE.pacing.slot`). Later casts keep the share rule. So Niko's Aid
at 3rd level (3 × 10 HP = 10 a level) is cast; a weak first cast past the share (a 1-target Mage Armor worth 5 a level) still is not; the
share itself (0.25) is unchanged, so every caster whose budget already fit is untouched. Short-rest slots are not counted differently: the
hard day has no rest and gains as much as the boss day, so a rest is not what the rule was missing.

**Results** (600 runs; open / learn / blind). v2 + tiers: hard 97.3 / 93.7 / 91.2 → 97.5 / 95.5 / 94.5, boss 84.5 / 60.5 / 63.5 → 87.7 / 65.7 / 71.8
(re-measured on a snapshot of the commit; the commit message's v2 numbers were taken by runs that loaded the next step's re-pick code, and
differ from these by under 1 point). Party v2, monsters old AI (same caveat): hard 95.7 / 94.8 / 87.7 → 98.5 / 96.5 / 95.2, boss 77.2 / 56.2 / 65.3 → 83.2 / 65.8 / 75.8. Old AI on both sides: hard 88.7 /
72.2 / 66.3 → 92.8 / 83.8 / 82.8, boss 49.3 / 44.2 / 43.0 → 60.8 / 54.5 / 48.7. Roster days unchanged; every hash set identical (no Pact caster with a
pre-fight spell in the hashed days).

### Hit Dice against a full short rest (step 2, a check)

An earlier harness had `opts.rules.rest` `'hitdice'` winning more than `'full'` in every pair, which a rest that heals less should not do.
Measured on identical seeds with HP as the only difference (an engine copy whose `'full'` rolls the same Hit Dice and then heals fully, so the
random stream is the same), 600 runs, old AI and v2 + tiers, three modes: Zaki's hard day with a rest before fight 3 and the casters' day
(goblins / ogres after a rest / Mages): **the same days in 3,594 of 3,600 pairs**, the rest's HP gap 0.0–0.5 a rest (level-5 Hit Dice heal
these parties to full nearly every time), never a day the full rest lost and Hit Dice won but one. The real `'full'` rule draws no dice, so
every die after the rest falls differently: then rows differ by noise (casters' day: Hit Dice ahead in 5 of 6 rows by 0.7–2.7 points, the
standard error of an unpaired difference is about 2.3). Not a bug; nothing changed. The step 1 HP bug was a display matter and does not
touch this.

### Each swing picks its own target (step 3)

**What was there.** An action of several attack rolls (a Multiattack, Extra Attack, Eldritch Blast's beams, Scorching Ray's rays: `targets` = the
number of swings) already moved on when its target dropped (`resolveAttackAction`): the next swing went to a foe in range from where the attacker
stands. But the next foe came from the action's **selector** (`orderBySelector`, "enemy with most HP" and the like), the old AI's rule, for every
creature, so a v2 creature that opened on a foe its scoring picked finished its routine on whatever the selector said, with no regard for what the
side knows (`kHp`, `kAc`…), kills, posture or focus. A creature that fled or was swallowed mid-routine (off the board) was also swung at again.

**The change.** Rules: a target that is off the board (fled, swallowed, unless the attacker is inside it) is invalid like a dropped one, for
both AIs. AI: on v2, the next target is `v2Repick(u, a, foes in range, swings left)`: the best `v2Value` of the action with the swings still to
come on each foe in range from the current square, plus the posture's pick bonus, the same scoring as the first pick, so every other-side fact
goes through the `k*` accessors in learn and blind. No movement between swings (the engine never moved there). The old AI keeps its selector, so
its only change is the off-board rule. With one foe in range there is no choice to make and no scoring is run.

**Where it applies.** Every attack-roll routine of either side; legendary and lair actions are single actions (nothing to re-pick). Save
spells with several targets resolve on everyone at once (a dropped one is skipped, as before). Magic Missile is one lump of 3d4 + 3 in the spell
data: its darts cannot pick their own targets until it is three 1d4 + 1 darts (not done in this job, see the final report).

**Results** (v2 party + tiers, every family, 200 runs, same seeds, against the commit before):

| mode | rows | moved | mean | worse / better beyond 2 SE |
|---|---|---|---|---|
| open | 225 | 129 | 70.0 → 69.6 | 0 / 0 |
| learn | 216 | 126 | 69.4 → 69.1 | 0 / 1 (DUMB 5, Stone's Endurance, 9.5 → 18) |
| blind | 216 | 128 | 68.2 → 67.7 | 2 / 0 (H2 Ranger, Fighter, Cleric 73 → 60; ELIA long "no bolts" 100 → 95) |

H2 re-run at 600 runs: open 58.7 → 61.2, learn 73.2 → 68.2, blind 64.3 → 59.3. The loss is the party's re-pick (re-pick on the monsters
only: blind 63.8). It is not v2's scoring: re-picking the foe with the lowest `kHp` instead gives the same numbers (61.8 / 67.8 / 62.2). The old
re-aim's selector ("enemy with least HP" and the like) read the **true** HP of every foe in reach, a knowledge leak in learn and blind; the
honest reading costs those points there and gains a little in open, where it knows as much as the selector did. Kept: rule 4 (other-side facts
through `k*`) is the job's, and the gain the leak gave is not one a table could have. Zaki's days (600 runs, open / learn / blind): hard 97.5 /
95.5 / 94.5 → 97.0 / 96.0 / 94.8, boss 87.7 / 65.7 / 71.8 → 86.8 / 66.2 / 72.5 (noise). Hashes: old AI unchanged (the off-board rule never
fired in them); v2 open 12, learn 2, blind 8, tiers learn 6, tiers open 14, old AI + tiers 2 of 96; `hashes-v2-learn.txt` regenerated.
Run time: the same (Zaki hard day 176 against 182 ms a day).

### Cutting the old AI loose (step 5)

**The trap.** `V1TRAP=1` (in `tools/engine-files.js`, also applied by `tests/smoke.js` to the page's engine) forces every `runDay` /
`monteCarlo` to `ai: { party: 'v2', foes: 'tiers' }` and makes every old-AI-only method throw inside a run: the Sim methods `ai-v1.js`
defines (listed by loading the files and diffing the prototype) and `reactBarbsOld`, `reactLuckyOld`, `reactShieldOld`, `surge`.
`V1TRAP=log` counts the calls by caller instead, to find them all in one pass. Sims a test builds by hand are not trapped.

**First pass** (`V1TRAP=log node tests/run.js`), calls by caller: legendary and lair actions → `choose` (every tier but the boss, which
weighs them); `choose` → `plan` → `planInner` → `mayHitDowned`; the passive self buffs (`turn`), `doAction`'s default plan and Hide
(`slipAndHide`) → `plan`; Hellish Rebuke's price (`onDamaged`) → `slotCost`; the old reaction thresholds, called from `attackRoll` for every
hit; `intent` on every v2 turn (it returns at once: v2's `why` is empty). Whole creatures still on the old AI: party members under
`partyAI: 'regular'` (v2 drives the party only when it plays tactically) and swallowers (`v2Eligible`). No non-heal dice pool in the tests.

**Structural moves** (byte-identical: every hash set and the BOSS/TIER table unchanged). `choose`, `plan`, `planInner`, `mayHitDowned` and
`slotCost` moved unchanged to a new file `js/engine/choose.js`, loaded before `ai-v1.js`: they are the classic picker the rest of the engine
still uses, and the next job can keep or replace them without touching `ai-v1.js`. The three old reaction thresholds are called only when some
unit in the fight is not on v2 (`anyV1`, set by `runEncounter`; each of them already skipped v2 creatures). `intent` is not called for a v2
turn. After these, the only old-AI calls left come from the creatures still on it.

**Everyone on a v2 side plays v2** (behaviour). `v2Eligible` is now just "its side has the flag". What that moves:
- *Swallowers* (`ext.swallow`): v2 already limits a swallow to a creature it has grappled (`v2PoolFor`) and scores it as the attack it is; the
  swallow's own effect (the target leaves the board) is not priced, so it is taken when its damage is worth it. On v2 + tiers this is the only
  change: the harness has no non-heal dice pool and no `regular` party.
- *Non-heal dice pools*: scored as the action they are (no pool term); none in the harness or the Library.
- *`foes: 'v2'`* (and `ai: 'v2'`): every monster plays v2 with the `balanced` profile; before, monsters under Int 10 without a profile kept
  the old AI. `foes: 'tiers'` is unchanged.
- *The party's `regular` setting* (`partyAI`, War Table "The party plays"): with the party on v2 it plays v2 like `tactical` (the `balanced`
  profile). The planned "by the book" profile for it is not built; until then the setting does nothing on v2 (the user's call).

### An area is worth what it does to everyone in it (step 6, item 3)

**What was wrong.** Tier dragons caught fewer of Zaki's party per breath than old-AI dragons: learn, 300 days, E1 (Young Red Dragon) 2.42
against 2.76, E2 (+ 2 Ogres) 2.23 against 2.78, F1 (2 Young Green Dragons) 2.41 against 2.68; first breaths 2.71 / 2.81 / 2.85 against
3.20 / 3.53 / 3.25. Ruled out: the dragon's height (at 30 ft, where most breaths happen, old AI 2.85 and tiers 2.29; the square search
already tilts cones from the flyer's real height), its self-care (`risk`, `hurt`, `oa` 0: 2.42). On the ground (S1, S2) the two catch the same.
**The cause** is how an area aim is scored: the aim's main target counted at its full `v2Value` (focus, posture, guard, healer and caster
bonuses) and every other creature at its bare value (damage and kill chance). An aim built round a favourite target therefore beat an aim
that caught one more creature with the same breath, and the extra creatures barely moved the choice.

**The change.** In the square search (`v2TurnInner`) and in the re-aim after moving (`v2Aim`), an area option is the sum of the **bare**
values of everyone it catches (× `w.area` past the first), plus the posture's pick bonus for whichever of them is the posture target, less
friendly fire as before. One currency: a creature in the area is worth what the area does to it, whoever the aim was built round. A single-target
option keeps its full value. Same seeds, learn, 300 days: E1 2.42 → 2.94 caught a breath, E2 2.23 → 2.44, F1 2.41 → 2.58.
The same holds for `v2AimValue` (how an aimed option compares with others after moving).

**Results.** Every family, v2 party + tiers, 200 runs, same seeds, against the step 4 baseline: open 225 rows, mean 69.6 → 69.9, **0 worse**
/ 2 better beyond 2 SE; learn 216, 69.1 → 69.3, 0 / 3; blind 216, 67.7 → 67.5, 0 / 2 (the better rows are B2 / B8, the +14-save dragon,
2 → 6). The party's own areas use the same scoring, so both sides moved: the young-dragon rows barely change in win rate (the party also
spreads and aims better). Zaki's days (600 runs, open / learn / blind): hard 97.0 / 96.0 / 94.8 → 98.0 / 95.8 / 95.7, boss 86.8 / 66.2 / 72.5
→ 89.5 / 74.3 / 73.2 (learn +8, about 3 SE). Hashes: old AI and `PREFIGHT=0` unchanged; v2 open 86, learn 78, blind 82, tiers learn 80,
tiers open 90, old AI + tiers 48 of 96; `hashes-v2-learn.txt` regenerated.

### Zaki's boss day (step 6, item 1; diagnosis, nothing changed)

Re-measured on the step 5 code (party v2; 600 runs; open / learn / blind): monsters on the old AI 83.2 / 65.8 / 75.8, on tiers 86.8 / 66.2 / 72.5.
The open gap fell from 7.3 points (84.5 against 77.2, before steps 1–3) to 3.6 (about 1.6 SE); learn is level and blind has tiers stronger. The
hard day alone is level (98.5 against 97.0), so what is left is the Ember Tyrant fight. Each boss knob in turn on the Tyrant (open, 600 runs,
base 86.8): `solo` 1 (full self-care when alone) **83.3**, level with the old AI; Legendary Resistance by the old rule 86.0, legendary actions
by the old picker 85.5, lair by the old picker 86.8, no recharge price 87.5, all of them back to genius 86.0; `dprSeen` 0 (the cantrip reading
of the party's damage) 91.5, so the better reading carries the boss. **Cause:** low self-care against six attackers, most of them melee: the
Tyrant spends no turns staying out of reach, and Zaki's party has the bodies to punish that. Phase 4b set `solo` 0.25 on the four-PC BOSS
family, where `solo` 1 cost the Tyrant 8.5 points (51.5 → 43), so raising it trades one scenario for another; the healing and the self-care
leads named in the brief were not the cause here (healing is weighed by `v2BackUp` / `w.heal`, the same in both arms). After the area change
(item 3) the day reads 89.5 / 74.3 / 73.2 on tiers. **Recommendation:** accept; a self-care term that grows with the number of attackers that
can reach a lone boss was tried in phase 4b and lost the four-PC Tyrant, and nothing better is in hand.

### Fog Cloud in one currency (step 6, item 7: the ablation sweep's first flag)

**Found by the sweep.** Removing Faithwalker's Fog Cloud raised Zaki's boss day by 13.0 ± 3.6 (learn) and 6.0 ± 2.5 (open), paired, 200 runs.
v2 still priced Fog Cloud with the old AI's `targetValue`: each ranged foe caught, not engaged, is worth `kDpr × 2.2`; the cost to our side is
**2 points per shooter** × the share of foes caught, whatever those shooters deal. In the engine a fog cloud blocks sight completely (nobody sees
into or out of it), so fogging a lone boss takes every ranged attack on our side off it, and Zaki's party is four ranged casters out of six. Two
currencies in one sum: damage stopped against a flat count.

**The change (`v2FogValue`, v2 only).** Per round, in damage: the ranged damage the foes caught can no longer deal (`kDpr` of each caught foe
that attacks at range and is not engaged, as before) **less the damage our own ranged attackers lose**: each ally with a ranged attack deals its
DPR (own side: real numbers) × the share of the foes it could target that the cloud hides; the caster's own concentration is paid for as usual.
Both × `w.fogRounds` (2.2, the old gain's factor). A melee foe caught still counts −0.2 × its `kDpr`, as before. The old AI keeps `targetValue`.

**Results.** Zaki's boss day (600 runs, open / learn / blind): 89.5 / 74.3 / 73.2 → **93.8 / 82.8 / 79.2**; with Fog Cloud removed now 93.7 / 84.0 / 79.3
(no longer better without it). Hard day 98.0 / 95.8 / 95.7 → 98.0 / 96.0 / 95.7. Every family, 200 runs, same seeds, against the area change:
0 worse beyond 2 SE in any mode, 2 better (H2 open 60.5 → 70, R7 blind 96 → 99.5); against the step 4 baseline (both step 6 changes): open 69.6 →
70.0, learn 69.1 → 69.3, blind 67.7 → 67.6, 0 worse in any mode. A fresh fog on the full-strength Tyrant (73 damage a round, mostly ranged)
still scores +104, so the spell is cast where it stops more than it hides. Hashes: old AI, old AI + tiers and `PREFIGHT=0` unchanged; v2 open 6,
learn 4, blind 6, tiers learn / open 12 / 12 of 96; `hashes-v2-learn.txt` regenerated.

### The ablation sweep (step 6, item 7)

**What it is.** `runs/ablate/ablate.js` (not committed): for Zaki's party, the default party and the nine-caster roster, every action and spell
of every member removed in turn (246 abilities), each party's two standard days (Zaki: hard day and boss day; default party: hard day and bandit
day; casters: the goblins / ogres / Mages day and the priests / Young Green Dragon day), learn and open, v2 party and tiered monsters, 200 runs,
same seeds, compared seed by seed with the full kit (paired SE). 984 cells, 111 min on 19 processes.

**Flags.** 11 cells rose beyond 2 SE; with 984 cells about 22 would by chance, so each flag was re-run paired at 600 runs on the code with the
area change:

| member | ability | day, mode | 200 runs | 600 runs, paired | verdict |
|---|---|---|---|---|---|
| Faithwalker | Fog Cloud | Zaki boss, learn | +13.0 ± 3.6 | (fixed: +1.2 after the change, 600 runs) | **misused, fixed** (Fog Cloud in one currency, above) |
| Faithwalker | Fog Cloud | Zaki boss, open | +6.0 ± 2.5 | (fixed: −0.1) | as above |
| Tacitus | Shortbow | Zaki hard, learn | +2.0 ± 1.0 | **+2.7 ± 0.9** | cause found, not fixed (below) |
| Bard | Hypnotic Pattern | default party hard, learn | +3.0 ± 1.4 | +2.2 ± 0.8 | not confirmed (that day reads high for any change) |
| Cleric | Sacred Flame | default party hard, learn | +5.5 ± 2.6 | +3.2 ± 1.4 | not confirmed (same) |
| Fighter | Action Surge | default party hard, learn | +6.0 ± 2.4 | +2.5 ± 1.4 | noise |
| Paladin | Longsword ×2 | default party hard, learn | +5.5 ± 2.5 | +2.5 ± 1.4 | noise |
| Bard | Sorcerous Burst | default party hard, learn | +5.5 ± 2.4 | +2.0 ± 1.4 | noise |
| Bard | Rapier | default party hard, learn | +2.0 ± 1.0 | +1.2 ± 0.7 | noise |
| Bard | Bardic Inspiration | default party hard, learn | +5.5 ± 2.4 | +1.0 ± 1.5 | noise |
| Fighter | Heavy Crossbow ×2 | default party hard, open | +4.0 ± 1.6 | +0.0 ± 1.1 | noise |

"That day reads high for any change": on the default party's hard day in learn the full kit wins 91.3 of these 600 seeds, and every removal
tried there reads +1 to +3, a Bard's Rapier as much as a Cleric's cantrip; over all 61 removals at 200 runs the mean change on that day is +0.9
(other days −1.2 to 0). A paired SE does not cover the full kit's own luck on a seed set; the two cells that stay over 2 SE there are what that
leaves, and nothing in either ability's use looked wrong in the logs.

**Tacitus's Shortbow (cause found, not fixed).** With the bow he shoots 5.4 times a day and swings 0.6; without it he swings 6.3. He deals
about the same (134 against 130 a day) and takes less himself (15 against 26), but **the party** takes more (125 against 111): in melee, with
Uncanny Dodge, he soaks attacks that otherwise go to the softer members. v2 prices a creature's own risk and has `guard` / `protect` terms for
front-liners standing next to a back-liner, but nothing values drawing attacks off the others. That is a missing term ("draw fire": the damage
a square takes off the allies by being the nearer, harder target), not a misused weapon; it touches every martial's positioning and needs its own
job and tables. Left.

**What carries the most** (removal lowers the win rate most, 200 runs): Niko's Eldritch Blast (boss day learn −25), Eldar's Chromatic Orb (boss
day open −17), Faithwalker's Cure Wounds (boss day open −9).

### Fights worth watching on the War Table (Party AI = New, Monsters = Smart, by intelligence)

About ten replays, each with what to look for (load `parties/zaki-party-level-5.json` with Day file → Load just the party unless said):
1. **Dragon breath spreading**: Zaki's party against a Young Red Dragon (one fight, Library). Look at each breath: does it line up three or
   more (the area change, step 6 item 3), and does the party spread after the first breath (no two on one side of the dragon)?
2. **The flying dragon**: the same dragon left flying. Does it breathe from 30 ft over a group, and does a touch heal from the air come
   down first (Niko)?
3. **The Lich** (Library, alone, against the Fighter / Barbarian / Cleric / Wizard roster): it should cast from range and use its legendary
   actions between your turns; a Lich that stands off doing little is the reversal of item 5 (it plays the boss tier by default).
4. **Zaki's boss day** (hard-day.json fights 1–2, then the Ember Tyrant): in fight 3, Faithwalker should not cast Fog Cloud on the Tyrant
   while the party's shooters are on it (item 7); the Tyrant should spend Legendary Resistance on the saves that matter.
5. **A wolf pack** (6 Dire Wolves against Fighter, Rogue, Cleric, Wizard): animals spread their bites and keep Pack Tactics; with morale on,
   bloodied wolves run.
6. **A swallower** (bandit-day.json, the Sand-Pit Worms): the worm grapples, then swallows the grappled creature (it is on v2 now); the
   swallowed one attacks from inside.
7. **A legendary escort fight** (Osric with 4 Bandits, `tests/statblocks/osric-homebrew.txt` pasted into the Forge): legendary actions after
   any other creature's turn, a bandit's too (since "Boss tuning"; before, only after your side's), lair actions at initiative 20, the bandits keeping out of Osric's areas.
8. **A multiattack that drops its first target** (Ogres or a Troll against the roster with a hurt member, or Kraax's Flurry): after the first
   swing drops someone, the next swings go to another creature in reach, never into the body (step 3).
9. **Undead** (5 Mummies, 3 Wights, 8 Zombies): mindless zombies walk straight in; the Wights (cunning) go for the Cleric and Wizard.
10. **Niko's morning**: the log's first lines, "Niko Aris cast Aid this morning … +10 max HP" (step 1), and the initiative list at full HP on frame 0.

### Ordinary monsters and the party's real damage (step 6, item 2; diagnosis, nothing changed)


`w.dprSeen` stays 0 for every tier but the boss. Measured again (Fighter, Rogue, Cleric, Wizard against 5 Mummies, 3 Wights, 8 Zombies;
the party learns, the monsters open):

| monsters | dprSeen | party win | monster attacks on the Cleric or Wizard | party opportunity attacks a day | monster turns with no attack |
|---|---|---|---|---|---|
| tiers as the rule gives them (zombies and mummies mindless, reading blind), 200 runs | 0 | 44.0 | 51% | 0.74 | |
| | 1 | 47.0 | 62% | 0.83 | |
| every monster forced cunning, 600 runs | 0 | 27.7 | 47% | 0.51 | 33% |
| | 1 | 39.2 | 59% | 0.60 | 31% |

With the tiers as the rule gives them the cost is small (3 points, noise): most of these monsters read blind. Forced cunning shows it: the monsters
win 11.5 points less. **The brief's hypothesis is not what happens**: slow monsters do not waste turns walking through the front line (turns with
no attack 33% → 31%; opportunity attacks they draw 0.51 → 0.60 a day). What changes is whom they hit: 47% → 59% of their attacks go to the
Cleric and the Wizard, read at their best spell, and against this party that is the worse choice (the Fighter and Rogue they leave alone deal
most of the damage, and the casters sit behind them). `dprSeenGap` 0 gives the same (38.0). **Not fixed**: the fix belongs in target value (how
long the party's casters keep their best spell, against how much damage the front line deals now), not in movement; it needs its own job with
the undead, the 3-fight day and the Mage rows.

### Genius and cunning (step 6, item 4; nothing changed)

The nine TIER scenarios, every monster forced to the tier, party win (lower = stronger monsters), step 4 baseline: genius / cunning means
open 52.9 / 54.0, learn 61.9 / 61.6, blind 61.5 / 61.9. No scenario differs beyond 2 SE in any mode (the largest: brutes open 64.5 / 71.5, 1.5 SE).
The genius profile raises the caster, healer, wounded and pick weights and retreats earlier; these change whom it hits, and against these
parties that does not change who wins. **Plainly: the genius tier does not matter as built.** Recommendation: merge genius into cunning
(keeping the Int ≥ 16 rule as a label) or give it something real, such as reading the party's spells in open (`dprSeen`, item 2) or the boss's
legendary-action and recharge weighing; not done here because nothing measured asks for it.

### The Lich and the Tyrant (step 6, item 5; report)

Forced tiers, party win, step 4 baseline (open / learn / blind): the Lich mindless 29.5 / 32.5 / 29.5, genius 62.0 / 34.5 / 37.0, boss (its tier
by rule) 36.0 / 23.0 / 24.0; the Tyrant mindless 33.5 / 29.5 / 33.5, genius 48.0 / 27.5 / 32.5, boss 21.0 / 22.0 / 21.5. **Mindless above genius
remains** for a lone caster (the Lich in every mode, the Tyrant in open): genius keeps full self-care and stands off. **Gone where it matters:**
both get the boss tier by the rule, and the boss is the strongest of the three except the open Lich (36.0 against mindless 29.5, 1.4 SE).

### A coin-flip reaction's price (step 6, item 6; decided, nothing changed)

`reactPrice` = `react.base` (8: the reaction itself, what it gives up, chiefly the opportunity attack) + the pacing price of what it spends. The
coin reaction's own cost (tails: disadvantage on its next attack) is already inside its value (`reactCoinValue`), and it competes with Parry in
the same pick (the best net wins), so neither its own cost nor Parry belongs in the price. Measured at `react.base` 3 for Pasquale alone (step 4
baseline, 200 runs): Call It in the Air 0.9–1.9 times a long fight instead of 0.0–0.5, heads half the time; party win unchanged in five of the
six rows, blind long 79.0 → 69.0 (Pasquale stronger, 2.3 SE). **Decision: the price stays one shared number** and does not depend on the reaction's
own cost: the gap is that `react.base` is a flat guess at an opportunity attack's worth, not that the coin is priced twice. The principled next
step (not built) is to price the reaction by the opportunity attack it can still expect this round (the chance a foe leaves its reach × its
melee hit), which would make every cheap reaction cheaper for a creature nobody walks away from; it changes every reaction row and needs its own job.

### The gate report (phase 6 step 1, final)

**Tables.** Every ai-compare family in three modes, 200 runs, same seeds, the AI forced in every arm (`runs/gate/run.js`, `ARM=`): the old AI on
both sides (the step 4 table; the old AI's logs never moved in this job), v2 + tiers on both sides (the final code), and the middle arm, v2 for the
party with the monsters on the old AI (the final code), which splits each row into a party side (middle − old) and a monster side (v2 + tiers −
middle). Party win %; for a monster row lower is a stronger monster.

| family | rows | open: old AI / v2 + tiers | learn | blind | old AI higher beyond 2 SE (o / l / b) | v2 + tiers higher (o / l / b) |
|---|---|---|---|---|---|---|
| A (area vs single target) | 8 | 91.8 / 95.6 | 93.1 / 93.4 | 91.8 / 91.5 | 0 / 0 / 0 | 1 / 0 / 0 |
| B (Legendary Resistance) | 13 | 14.8 / 27.7 | 12.0 / 19.7 | 9.8 / 15.2 | 0 / 1 / 1 | 10 / 10 / 6 |
| BOSS | 15 | 35.0 / 45.3 | 37.5 / 50.0 | 38.6 / 50.3 | 2 / 2 / 2 | 9 / 10 / 10 |
| C (casters) | 11 | 89.4 / 92.3 | 86.5 / 89.9 | 85.3 / 89.4 | 0 / 0 / 0 | 2 / 3 / 3 |
| D (downed allies) | 11 | 55.8 / 79.1 | 56.2 / 76.8 | 54.3 / 75.2 | 0 / 1 / 1 | 10 / 9 / 10 |
| DUMB | 11 | 91.0 / 91.2 | 91.0 / 90.6 | 91.3 / 90.8 | 0 / 0 / 0 | 0 / 0 / 0 |
| E (Brew, dragons) | 6 | 73.7 / 96.2 | 74.3 / 92.3 | 75.3 / 92.2 | 0 / 0 / 0 | 4 / 4 / 4 |
| ELIA | 12 | 99.8 / 100.0 | 100.0 / 99.7 | 100.0 / 99.0 | 0 / 0 / 2 | 0 / 0 / 0 |
| F (flyers) | 2 | 12.3 / 60.0 | 12.0 / 53.5 | 10.0 / 43.0 | 0 / 0 / 0 | 2 / 2 / 2 |
| H (hybrids) | 9 | 54.1 / 77.7 | 58.8 / 75.8 | 58.4 / 74.1 | 0 / 0 / 0 | 7 / 5 / 5 |
| K (control) | 8 | 57.4 / 61.9 | 48.9 / 53.4 | 40.3 / 39.3 | 1 / 2 / 1 | 2 / 3 / 3 |
| PASQ | 6 | 97.6 / 99.0 | 97.8 / 98.4 | 91.6 / 89.7 | 0 / 0 / 0 | 1 / 0 / 0 |
| R (revive) | 21 | 62.1 / 77.0 | 62.5 / 72.9 | 59.3 / 70.6 | 0 / 0 / 0 | 18 / 12 / 12 |
| RC (reactions) | 8 | 37.4 / 49.0 | 34.5 / 43.1 | 33.4 / 44.8 | 3 / 2 / 1 | 5 / 4 / 4 |
| S (spacing) | 6 | 73.8 / 92.7 | 71.2 / 87.4 | 68.1 / 86.0 | 0 / 1 / 1 | 5 / 4 / 4 |
| T | 5 | 96.4 / 95.5 | 95.6 / 93.5 | 90.1 / 88.5 | 0 / 1 / 0 | 0 / 0 / 0 |
| TIER | 63 | 53.9 / 57.8 | 58.3 / 61.4 | 58.3 / 61.6 | 13 / 6 / 6 | 20 / 20 / 14 |
| step 1–2 scenarios (incl. the foe-side Manticores and Gnoll swarm) | 10 | 79.7 / 67.7 | 75.7 / 63.8 | 74.1 / 64.5 | 2 / 3 / 3 | 2 / 2 / 3 |
| **all** | 225 / 216 / 216 | **62.1 / 70.0** | **63.0 / 69.3** | **61.6 / 67.6** | **21 / 19 / 18** | 98 / 88 / 80 |

**Every one of the 58 "old AI higher" rows is a monster-side row**: in each, the monster side is negative (tier monsters beat the party more than
old-AI monsters do), from −2 to −90 points, and the party side is positive or within noise. Run per side:
- **Party side** (v2 party against the old party, both facing old-AI monsters): v2 higher beyond 2 SE in 139 / 119 / 113 rows; the old party AI
  higher in **one family**: the TIER goblin pack (16 Goblins, 6 Bugbears, 2 Bosses) in **blind** (96.5 against 88.0, 3.2 SE). Explanation: blind
  reads every Small goblin at the size prior (15 HP) and the v2 party's posture finishes "soft" goblins while the Bugbears and Bosses hit (the
  same cause as "Opening hits in blind" in the roadmap); the old AI's selector spreads more evenly. Fix size: small (the proposal to raise the
  Small prior to 32 is written up under "Pacing and danger"), but it moves every blind row and the old AI's blind logs. **Recommendation: accept
  for now** (blind is the "ambush" mode the user decided may play badly) or take the Small-prior proposal as its own job.
- **Monster side** (tiers against old-AI monsters, both facing the v2 party), rows where the **default** tiers are weaker beyond 2 SE (forced
  mindless and animal arms are weak by design; forced genius on a boss is not its tier):

  | row | modes | old-AI monsters / tiers (party win) | what it is | recommendation |
  |---|---|---|---|---|
  | TIER goblin pack | open, blind | 61 / 73, 88 / 94.5 | the pack is cunning; the old AI's goblins all close at once, the tier's spread and stand off (`risk`) | accept or tune the cunning tier's risk on a pack (one scenario: do not tune for it alone) |
  | D4, D6 (giants and ogres, downed allies) | all, blind | 75.5 / 86, 76 / 85.5, 76.5 / 86.5; 28 / 38.5 | Hill Giants and Ogres are animals: no interest in the downed or the casters, by the tier's design | accept (by design) |
  | RC5 (Young Green Dragon, 30 ft apart) | learn, blind | 61.5 / 81, 61 / 76 | the dragon is cunning on v2: it stays at range and breathes, the old AI flew in; a lone monster without the boss tier keeps full self-care (the item 5 effect on a non-legendary loner) | fix candidate: give lone non-legendary monsters the boss tier's `solo` term (a `w`, not a tier rule); measured nowhere yet |
  | F2 (hard day, then 2 Young Green Dragons) | learn | 17 / 27.5 | the same dragons | as RC5 |
  | E6 (Zaki's day ending in a Young Red Dragon) | open | 83 / 91.5 | the same, and a red dragon's breath already catches more since item 3 | as RC5 |

**Zaki's boss day, monster side (item 1, final code).** Tiers 93.8 / 82.8 / 79.2 against old-AI monsters 89.3 / 79.2 / 79.8 (party v2 in both,
600 runs): the boss tier's Tyrant is weaker than the old AI's by 4.5 in open (about 2.4 SE unpaired), 3.6 in learn (1.5 SE), level in blind. The
cause is unchanged (`boss.solo`, low self-care against six attackers); the party's step 6 gains (area aim, Fog Cloud) raised both arms. Accept or
take it to a boss job together with the lone non-legendary self-care row (RC5) below, since both are the same term.

**Run time** (A/B, old and new code alternating under the same outside load): `npm test` 180 / 161 s on `main` against 192 / 182 s now
(**+9.7%**; 897 → 925 checks, the v2 learn fixture replay runs in a child process beside the checks); one harness process (TIER, BOSS and D9 families,
20 runs) 845 / 811 s against 877 / 852 s (**+4.4%**). Both within the +10% the job allows; `npm test` is at the edge.

**Gate status.** The phase 6 gate asks that v2 be no worse than the old AI in any scenario beyond noise. For the **party** that holds except the
blind goblin pack. For the **monsters** the tiers are stronger than the old AI in 70 / 66 / 49 rows and weaker in the rows above; the weaker ones
are by tier design (animals) or the lone non-legendary self-care gap. The user decides on those rows; the ten watched fights are listed above.

**The old AI is unreachable** with v2 for the party and tiers for the monsters: `V1TRAP=1 npm test` runs to the end with no throw, `V1TRAP=log`
reports "no old-AI calls", and every ai-compare family under `V1TRAP=1` (10 runs, three modes, 180 shards) wrote no trap error. Still present and
never called in that mode (the next job deletes them): every method in `js/engine/ai-v1.js` (`optionValue`, `rankSpells`, `notePacing`, `dashWorthIt`,
`tacticalTurn`, `tacticalTurnInner`, `intent`) plus `reactBarbsOld`, `reactLuckyOld`, `reactShieldOld` (`reactions.js`) and `surge` (`encounter.js`).
Still used and kept (`choose.js`): `choose`, `plan`, `planInner`, `mayHitDowned`, `slotCost` (legendary and lair actions below the boss tier,
passives, `doAction`'s default plan, Hide, Hellish Rebuke's price); replacing them is the step after the deletion.

**Zaki's two days** (600 runs, both sides reading the mode; open / learn / blind):

| | job start (main) | final |
|---|---|---|
| hard day, old AI both sides | 88.7 / 72.2 / 66.3 | 92.8 / 83.8 / 82.8 (the morning Aid; the old AI's play is otherwise unchanged) |
| hard day, v2 + tiers | 97.3 / 93.7 / 91.2 | 98.0 / 96.0 / 95.7 |
| boss day, old AI both sides | 49.3 / 44.2 / 43.0 | 60.8 / 54.5 / 48.7 |
| boss day, v2 party, old-AI monsters | 77.2 / 56.2 / 65.3 | 89.3 / 79.2 / 79.8 |
| boss day, v2 + tiers | 84.5 / 60.5 / 63.5 | 93.8 / 82.8 / 79.2 |

**Surprises.** The fixture "mismatch" was only CRLF. The reported HP bug was the replay's unit table, not the rules, and it hid a real price bug
(no morning cast for Pact casters at all). The old multiattack re-aim read every foe's true HP (a knowledge leak the old AI had all along). The
young dragons' weak breaths were the area scoring, not their height. Fog Cloud was still on the old AI's units and cost the party a boss fight in
eight. The ablation sweep's other flags were mostly the full kit's luck on a seed set: with 984 cells, about 22 cross 2 SE by chance, and a
paired SE does not cover the base run's own luck. Outside load on the machine (another program's 20 Python processes from 04:41) slowed every
table after that by about 2.5× uniformly; run times were therefore compared A/B, alternating old and new code under the same load.


## Fiorenzo Minuzzi: custom mechanics as data (rules + v2; November 2026)

The full design, the audit, the vocabulary and the results are in `docs/custom-mechanics.md`; this is what the AI side adds. A CR 14 halfling sniper
(`tests/statblocks/fiorenzo.txt`) whose mechanics are written in a small declarative vocabulary (`ext.traits`) instead of one flag each.
**Rules** (every AI): Patience (`turnEnd` gain per unused part of the turn, cap 5; `onDamaged` loses half, rounded up, on his own turn too), Aimed
Shot (`ext.req` notMoved; `extraAttacks` paid with Patience; `ignoreCover`), Call the Shot (a `coin` before the action: heads auto-hit + crit +
ignore resistance on the first swing, tails `burn`), Sniper's Eye (`onHit` extra 3d6, once on each of his turns, La Pazienza only), Halfling
Luck (`roll` reroll a natural 1), Lucky Seam (Legendary Resistance under its own name, `ext.legResName`, so the boss tier and `kLegRes` apply),
the Suit (`onSave` advantage against magic), Stitch Step (Misty Step's `ext.teleport`), Fitted Cut (the reaction layer's `ac` kind, unchanged).
**v2** (weights `AI_BASE.trait`, read only for a creature with traits): one currency, v2Value points. `v2TraitValue` prices an action with its
`beforeAction` traits on a target: how many swings to buy (a swing now against `v2PointValue`, the swing a held point buys next turn × `keep`
× the chance it survives the damage before then × the fight going on) and whether to flip (p × heads, tails = nothing done and nothing spent).
`v2Accrual` adds what each unused part of the turn earns (the stay-still term). Aimed Shot is planned only from the starting square or a teleport
square; Stitch Step is weighed as a reposition for a creature whose best shot needs it to stand still. `expected` counts the planning copy's
auto-hit/crit/ignore-resistance swings and onHit extra dice (`tExpected`). Neutral for everyone else: every hash set identical, and the
12-run BOSS + TIER table unchanged. Opponents read nothing new: Patience and the coin are not in any `k*` accessor; open mode reads his
actions' damage (Aimed Shot as one swing) as it reads anyone's.

## Phase 6 step 2: the old AI is deleted (November 2026)

**Getting the old AI back.** The commit before the deletion is tagged `old-ai-final` (`git tag` lists it; `git worktree add ../old-ai old-ai-final`
gives a second folder with the whole old engine, `js/engine/ai-v1.js` included). From the deletion on, v2 for the party and tiers for the monsters is
the only AI; no setting chooses one.

**The frozen comparison** (the phase 6 step 1 gate table, copied here so the history survives the deletion). Every ai-compare family, 200 runs, same
seeds, the AI forced in every arm: the old AI on both sides against v2 + tiers on both sides. Party win %; for a monster row lower is a stronger monster.

| family | rows | open: old AI / v2 + tiers | learn | blind | old AI higher beyond 2 SE (o / l / b) | v2 + tiers higher (o / l / b) |
|---|---|---|---|---|---|---|
| A (area vs single target) | 8 | 91.8 / 95.6 | 93.1 / 93.4 | 91.8 / 91.5 | 0 / 0 / 0 | 1 / 0 / 0 |
| B (Legendary Resistance) | 13 | 14.8 / 27.7 | 12.0 / 19.7 | 9.8 / 15.2 | 0 / 1 / 1 | 10 / 10 / 6 |
| BOSS | 15 | 35.0 / 45.3 | 37.5 / 50.0 | 38.6 / 50.3 | 2 / 2 / 2 | 9 / 10 / 10 |
| C (casters) | 11 | 89.4 / 92.3 | 86.5 / 89.9 | 85.3 / 89.4 | 0 / 0 / 0 | 2 / 3 / 3 |
| D (downed allies) | 11 | 55.8 / 79.1 | 56.2 / 76.8 | 54.3 / 75.2 | 0 / 1 / 1 | 10 / 9 / 10 |
| DUMB | 11 | 91.0 / 91.2 | 91.0 / 90.6 | 91.3 / 90.8 | 0 / 0 / 0 | 0 / 0 / 0 |
| E (Brew, dragons) | 6 | 73.7 / 96.2 | 74.3 / 92.3 | 75.3 / 92.2 | 0 / 0 / 0 | 4 / 4 / 4 |
| ELIA | 12 | 99.8 / 100.0 | 100.0 / 99.7 | 100.0 / 99.0 | 0 / 0 / 2 | 0 / 0 / 0 |
| F (flyers) | 2 | 12.3 / 60.0 | 12.0 / 53.5 | 10.0 / 43.0 | 0 / 0 / 0 | 2 / 2 / 2 |
| H (hybrids) | 9 | 54.1 / 77.7 | 58.8 / 75.8 | 58.4 / 74.1 | 0 / 0 / 0 | 7 / 5 / 5 |
| K (control) | 8 | 57.4 / 61.9 | 48.9 / 53.4 | 40.3 / 39.3 | 1 / 2 / 1 | 2 / 3 / 3 |
| PASQ | 6 | 97.6 / 99.0 | 97.8 / 98.4 | 91.6 / 89.7 | 0 / 0 / 0 | 1 / 0 / 0 |
| R (revive) | 21 | 62.1 / 77.0 | 62.5 / 72.9 | 59.3 / 70.6 | 0 / 0 / 0 | 18 / 12 / 12 |
| RC (reactions) | 8 | 37.4 / 49.0 | 34.5 / 43.1 | 33.4 / 44.8 | 3 / 2 / 1 | 5 / 4 / 4 |
| S (spacing) | 6 | 73.8 / 92.7 | 71.2 / 87.4 | 68.1 / 86.0 | 0 / 1 / 1 | 5 / 4 / 4 |
| T | 5 | 96.4 / 95.5 | 95.6 / 93.5 | 90.1 / 88.5 | 0 / 1 / 0 | 0 / 0 / 0 |
| TIER | 63 | 53.9 / 57.8 | 58.3 / 61.4 | 58.3 / 61.6 | 13 / 6 / 6 | 20 / 20 / 14 |
| step 1–2 scenarios (incl. the foe-side Manticores and Gnoll swarm) | 10 | 79.7 / 67.7 | 75.7 / 63.8 | 74.1 / 64.5 | 2 / 3 / 3 | 2 / 2 / 3 |
| **all** | 225 / 216 / 216 | **62.1 / 70.0** | **63.0 / 69.3** | **61.6 / 67.6** | **21 / 19 / 18** | 98 / 88 / 80 |

Every "old AI higher" row is a monster-side row (tier monsters beat the party more than old-AI monsters do); on the party side the old AI was higher
only on the blind goblin pack. Details are in "The gate report" above.

**Baseline for this job** (main at `old-ai-final`): `npm test` 925 / 925 checks; the hash sets of `tests/flagoff-hash.js` for v2 (`AI=v2`) and v2 + tiers
(`AI=v2 FOES=tiers`) in open / learn / blind, and both with `PREFIGHT=0`, were recorded and every commit of the deletion must reproduce them
(commits of kind A change no behaviour). The one behaviour change (step 4, genius merged into cunning) is its own last commit.
(The script is `tests/play-hash.js` since this job; it was `tests/flagoff-hash.js`.)

### What was removed (phase 6 step 2)

Branch `remove-old-ai`: commits of kind A (behaviour byte-identical to v2 for the party and tiers for the monsters) and one of kind B (step 4).

- **Files:** `js/engine/ai-v1.js` (446 lines: `optionValue`, `rankSpells`, `notePacing`, `dashWorthIt`, `tacticalTurn`, `tacticalTurnInner`, `intent`), `tests/verify-compare.js` (an old-vs-v2 copy of the harness, 746 lines).
- **Other engine files** (about 810 lines out, 95 in, tools and the other engine files together): `reactions.js` `reactBarbsOld` / `reactLuckyOld` / `reactShieldOld`; `encounter.js` `surge`, `approach`, the teleport-when-cornered block and the dash-or-walk-and-Dodge block of `turn`, every `u.v2` branch, `u.mauling`; `choose.js` the beast and regular branches of `planInner` and the old `mayHitDowned` rules; `base.js` `AI_TYPES`, `autoAI`, `aiV2` (the `opts.ai` parsing) and the unit fields `ai` / `aiSet`; `day.js` `opts.partyAI`; `core.js` `anyV1` and the old-AI gate on Indomitable (`t.ai !== 'tactical'`); `ai-v2.js` `v2Eligible` and the `u.v2` flag; `knowledge.js` and `grid.js` the `u.ai === 'tactical'` tests. `tools/engine-files.js` lost `V1TRAP` (`v1Trap`, `V1_ONLY`) and the file entry; `index.html` the script tag; every changed script tag got `?v=20261120a`.
- **Options gone:** `opts.ai` (`'v2'`, `{ party, foes: 'v2' | 'tiers' }`), `opts.partyAI`, the unit fields `u.ai`, `u.v2`, `u.mauling`. Still there: `opts.know`, `opts.rules` (counterspell, rest), `opts.morale`, `opts.threat` (the classic learn reading is not the old AI), `ext.aiProfile`, `ext.aiTier`.
- **Kept on purpose:** `choose.js` (`choose`, `plan` / `planInner`, `mayHitDowned`, `slotCost`: legendary and lair actions below the boss tier, passives, `doAction`'s default plan, Hide, Hellish Rebuke's price) and `kAreas`, `holdsResource`, `fightInHand`. A later job can move those to the AI's scoring.

### What the settings migration does

Nothing is rewritten and nothing is lost; the dead values are simply never read.
- **War Table state** (`war-table-v1`): `partyAI`, `aiParty` and `aiFoes` are dropped from the loaded settings (so they are not saved again); everything else loads as before. The three selects (The party plays, Party AI, Enemy AI) are gone from the AI tab, whose text now says everyone plays the one AI. Everyone who had Classic selected now plays the new AI: that is the point of the job.
- **Creatures** (`ext.ai` = `regular` / `tactical` / `beast`, "Fights like"): the Forge and War Table selects are gone. The saved value stays in the file (exports are unchanged: `ext` is ignored by plain exports) and is read in one place only, `tierOf`, as an Int hint for a statblock with neither ability scores nor an Int save. It does **not** override the tier, on purpose: the parser wrote `ext.ai` on every import (`beast` for Int ≤ 3, oozes and plants; `tactical` for Int ≥ 10; else `regular`), so a saved `beast` cannot be told from a user's choice, and mapping it to a tier would have turned every derived mindless ooze into an animal and moved the tier hashes in a kind A commit (tiers already ignored `ext.ai`). Auto is the derived tier; a Smartness the user set (`ext.aiTier`) is the override, as before. The statblock converter's prompt no longer asks Claude for an `ai` field.
- **Smartness** (`ext.aiTier`): `genius` reads as `cunning` (step 4); the Forge and War Table selects show it as Cunning and no longer offer Genius. The War Table creature editor's old "AI" select became the same Smartness select (monsters only). The sidebar and the token inspector show the tier ("Cunning AI") where they showed "Tactical AI".
- Smoke test (`tests/smoke.js`): a workspace with `ext.ai` values and a saved `genius`, and War Table state with the three old settings, loads without error, ignores them, keeps the knowledge setting and plays a fight.

### Hashes and tables through step 3 (kind A)

`tests/play-hash.js` sets recorded on `main` before the first change and compared after every commit (48 rows each: 6 days × open and walled map × 4 seeds): v2 + tiers in open, learn and blind knowledge, and v2 + tiers with `PREFIGHT=0`: **identical** after every commit of steps 1-3.
The sets that played the monsters on the **old AI** (`AI=v2` alone, with and without `PREFIGHT=0`) and the learn fixture built from one of them (`hashes-v2-learn.txt`) cannot exist any more: the old AI is gone. The fixture was regenerated from the v2 + tiers learn set (byte-equal to the baseline recorded on `main`) and renamed `hashes-learn.txt`; that is not a behaviour change.
The 12-run BOSS + TIER table (`node tests/ai-compare.js 12 '^(BOSS|TIER)'`): all 165 rows of the arms that still exist (tiers auto / mindless / animal / cunning / genius, and the BOSS genius and boss arms, in open / learn / blind) are identical to `main` in win %, rounds, deaths, damage dealt and taken (every column but `ms`). The 42 rows that vanished are the `v1` and `foes: 'v2'` arms. A second check: the hybrid fights on the walled map (Paladin and Artificer, 6 seeds) hash the same on the tag with `ai: { party: 'v2', foes: 'tiers' }` as on the branch.

### Tests (phase 6 step 2)

`npm test` 925 → 874 checks (−53 removed, +2 added; counted per section from the verbose output of both trees). Removed, and why:
- **5** the shipped-script checks (syntax, loads) of `ai-v1.js` and **1** its entry in the engine-modules check: the file is gone.
- **40**: the per-AI rule sections of `tests/run.js` (two fixtures × `tactical`, `regular`, `v2`, `tiers` × open and walled, 5 checks each) became default and learn + morale (two arms): the old tactical and regular arms and the first v2 arm played the old AI or the AI the other arms play.
- **3**: the swinger's "old AI" arm (the old selector's pick) in the three knowledge modes.
- **1** `without the flag nobody uses v2`, **1** `foes: "v2" puts every monster on v2`, **1** `the old AI never casts it` (Revivify), **1** `geniuses never lose their nerve` (step 4: no genius tier).
Duplicated arms that kept their checks: Spirit Guardians and Moonbeam (8 fights → 4, thresholds halved), the full-HP check (8 days → 4), the flyer check. Rewritten, each with a comment: Hideous Laughter (the AI rarely casts the spell now; the rule is set up by hand), the hybrid walls check (seeds shifted off the open issue below), the Aid-in-the-fight scene (seed 1000), and the Healing Word, Rage-for-the-boss, burn-plan, Cure Wounds and short-rest checks (their foes now play tiers, so a count or a threshold moved: an animal foe for the downed-ally section, only days on which the Barbarian acts in the boss fight, a day short allowed in the burn plan, ≥ 3 Cure Wounds, a harder first fight). Added: the legacy-workspace and Smartness-select checks in the smoke test (+2). Hand-built Sims in the tests (no `runEncounter`) call `v2Setup` themselves now, since every creature has a profile.

**Run time** (limit +10%): `node tests/run.js` on the tag and on the branch, alternating on one machine, 190 s / 162 s on the tag against 148 s / 174 s on the branch (352 s against 322 s, −8.5%); `npm test` alone 184 s on `main` before the job and 167 s after step 3. The 12-run BOSS + TIER table 8 min 32 s on `main` (with the old arms) against 6 min 03 s. The old AI's code was never on the hot path of v2 play, so no speed-up is claimed beyond the fewer checks and arms.

### Step 4 (kind B): genius merged into cunning

The default tier for Int ≥ 16 is cunning; `AI_TIERS.tiers` is mindless, animal, cunning, boss; `geniusInt` and `profiles.genius` are gone (the boss profile keeps its own copy of the careful weights); a saved `ext.aiTier: 'genius'` reads as cunning. The phase 6 step 1 report ("Genius and cunning") found the genius tier measurably equal to cunning except for morale (a genius never flees) and the squishy-and-healer weights. SRD monsters that moved: **Mage, Assassin, Young Green Dragon** (the only non-boss creatures with Int ≥ 16; the Lich and the Adult Red Dragon are bosses) and the test statblock `mage-2014.txt`. Rows that moved in `tests/play-hash.js` (3 / 7 / 4 / 4 of 48 in open / learn / blind / `PREFIGHT=0`): only days with one of them: default party vs hard-day (a Mage), default party and casters vs medium-day (a Mage), casters vs goblins / ogres / mage, casters vs priests + young dragon. `hashes-learn.txt` was regenerated in that commit (7 lines). The harness `genius` arms went with the tier (the BOSS family's `genius` arm is `cunning` now).

### Open issue found on the way (fixed later: "Rules accuracy pass 2", item 4)

A Spirit Guardians cast whose area comes out empty: with the Cleric in a doorway of the test map, `areaCatch` falls back to `{ cells: [] }` ("walls in the way: just the target"), the cast goes ahead, the zone has no squares, and the one "target" still takes the damage and a save, one square outside where the spell reaches. Seen in the hybrid walls scenario (Artificer seed 300 + 4 × 7919, Arcane Trickster 300 + 2 × 7919, fight 2); the same log on the tag with `foes: 'tiers'`, so it predates this job (it is the roadmap's "a Spirit Guardians hit one square outside its zone"). The hybrid test uses other seeds. A fix is an AI change: no cast when the area catches nobody (a term in `v2AimValue`, not a veto), with a harness row and a learn fixture update.

## Rules accuracy pass 2 (2024 / SRD 5.2; push, Parry, Magic Resistance, areas, Magic Missile, War Caster)

Branch `rules2`. Behaviour changes to the rules and the parser, one commit each; no AI weight is retuned. Evidence per step is in the commit
message and below. Harness scripts live in `runs/rules2/` (not committed): every `ai-compare` family in open / learn / blind (200 runs, same
seeds), the `play-hash` sets (default, open, learn, blind, `PREFIGHT=0`), the 12-run BOSS + TIER table, and Zaki's hard and boss days (600 runs).

### 1. An AC reaction against melee attacks only

"Adds N to its AC against one melee attack" now works against melee attacks only; before, a ranged attack could be parried too. The scope is
data on the reaction: `ext.react.against` = `'melee'` or `'ranged'`, absent = any attack (Shield, Fitted Cut, "against that attack" after "hit by an
attack"). The parser reads it from the trigger and response text ("by / against a|one|the melee … attack"; both words, or neither, = any), and
`reactFits` (`core.js`) checks it against the swing, so the reaction layer neither fires nor prices it. Whether a swing is melee is one rule,
`Sim.prototype.meleeSwing(att, tgt, a)`: `ext.melee` when set (the parser sets it only where the reach test would be wrong: a melee reach over
10 ft), a "Melee or Ranged" attack with one long range (`ext.anyRange`) within 5 ft, else range 10 ft or less. Affected: SRD Bandit, Warrior,
Knight and Gladiator Parry creatures, Bandit Captain, Pasquale's and Malenia's Parry (melee); Fiorenzo's Fitted Cut, Dorian's Molten Screen and
Shield stay "any". A creature saved in a workspace or day file before this has no `ext.react.against` and keeps the old behaviour until re-imported.

### 2. Magic Resistance only against spells and other magical effects

Magic Resistance gave Advantage on every save: it is the passive buff condition `'Saves with Advantage'`, which `saveRoll` read whatever the
save was against. Now the buff is marked (`ext.vsMagic` on the action, set by the parser; a passive named "Magic Resistance" counts too, so
creatures saved before this are right) and counts only when the save is magical. The export is unchanged (the condition stays; `ext` is ignored).
A trait "advantage against magic" (`ext.traits`, `vs: 'magic'`: Fiorenzo's Suit) was already limited, and now uses the same test.

**Is a save magical?** One function, `magicSource(a)` (`core.js`), of the action that forces it: a spell (`a._spell`), an innate spell
(`ext.innateSpell`), an action marked magical (`ext.magical`: magic weapons, the Eldritch Cannon), or an entry whose own text says it is magic
or magical (`ext.magicEffect`, set by the parser on entries that force a saving throw; "nonmagical", "magic weapons" and sentences about ending
an effect "by magic" do not count). **Anything else is not magical** (the safest reading: the advantage is given only when something says so):
breath weapons, poisons, Frightful Presence, grapples, concentration saves, Deflect Attacks' redirect. A buff remembers it (`b.magic`) for its
repeated saves; the saves a reaction forces (Counterspell, Silvery Barbs, a cancel) pass it in (`sopt.magic`).

**The AI's estimates.** `kAdv(u, t, source, p)` takes the pass chance an estimate computed from `kSave` and applies the Advantage `t` really
has against that source (`saveAdvantage`, the function `saveRoll` uses) **when `u` reads `t`'s sheet (open mode)**; a learning or blind side is
not told and only sees the results. Used by `expected`, `v2Control`, riders, the burn plan, the held-spell value, Counterspell's price, the
boss's Legendary Resistance weighing and the cancel chance. Before this the estimates ignored Magic Resistance altogether. No weight changed.

Affected: the Stone Golem (the only SRD 5.2 monster here with it: the SRD Lich has none), the homebrew Ember Tyrant
(`long-homebrew-boss.txt`), Malenia, and Fiorenzo's Suit (only through the estimates).

### 3. Push effects read from statblocks

The engine already had `ext.onHit.push` (spells, weapon masteries), but the parser never wrote it. Now "pushed (up to) N feet (straight) away
[from X]" (and "pushes the target N feet away") on a hit or on a failed save gives `ext.onHit = { push: N, pushMaxSize }`; the size limit is the
one the push sentence or the targeting clause gives ("one Medium or smaller creature"), else Gargantuan (any size: the engine's default of Huge
is for entries that don't say). A push after an attack's own save clause is conditional on that save (`onHit.pushSave`, or `onHit.pushOnRider`
when the same save already gives a condition). A save with no damage or condition, only a push, is now kept (War Table only). A follow-up move
("… can then move up to 10 feet toward it") stays a note: the trait vocabulary has no movement word. Movement rules: a push goes straight away
from the pusher's body, stops before a wall, another creature, a ledge or the map edge, and (new) does not slip diagonally between two walls.
No AI term was added; v2 reads a push on an attack as it did before.

### 4. An area that cannot catch its target

`areaCatch` (`grid.js`) answered "the target is not in this area" (a wall in the way, or the square is off the template) with a made-up area:
no squares, "just the target". The cast went ahead: a Spirit Guardians from a doorway left an empty zone and still hurt one creature, and on an
open field a foe off the corner of a round emanation (3 squares across and 3 up, inside the 15-ft "reach") was hit although no square of the
template held it (the "Open issue" above, and phase 6 step 1's "a hit one square outside its zone"). Now it returns `null`: no area. v2's
searches already skipped such a target; `choose` / `planInner` takes the next best target (`finish` gives `null`), and `v2FogValue` reads
`-Infinity`. This is a rules fix with no AI term: an area is only ever aimed where it catches someone. It covers every emanation, set-down
burst and cube (cones and lines already refused). The hybrid walls test plays its original seeds again. The 10-ft emanation test for big
creatures had passed on the empty area (its target was off the corner); it now aims inside the template.

### 5. Magic Missile as separate darts

Magic Missile was one "attack" at +99 for `3d4 + 3`: it could miss on a natural 1, crit, be parried, and put everything on one creature. Now it is
three darts (`targets: 3`, `dpr: '1d4 + 1'`, `ext.darts`), one more per slot level above 1st (`upcastTargets: 1`). A dart is not an attack
roll (`dartOnce` in `core.js`): it hits, rolls its own `1d4 + 1` force, ignores cover, takes no attack-roll buffs (Hex, Sneak Attack, a coin),
and each is its own damage instance (a concentration save each, a death-save failure each). Targets are picked as for Eldritch Blast's beams and
Scorching Ray: the pick takes darts until it drops (or leaves), then `v2Repick` chooses the next with the same `v2Value` scoring, so `kHp` and
the knowledge mode (nothing reads the true HP). v2's estimate: `hitChance` is 1 for a dart and `expected` adds no damage buffs; the spill term
already values the darts left over. Data saved before this (the one `3d4 + 3` attack: day files, saved parties, the converter's output) is read
as darts by `magicMissile` (`base.js`), by name and shape. Plain exports now say three targets of `1d4 + 1`. Not done: Shield's "no damage from
Magic Missile" (backlog).

### 6. War Caster from sheets

The sheet reader reads the War Caster feat (text "Feats:" lines and feature lists, D&D Beyond feats, Foundry feat items, the PDF/AI facts) into
`ext.warCaster`; the concentration save already took `sopt.adv`, which a War Caster now passes. v2's estimates of a concentration break read it
through `concFail` (the caster's own, and a foe's when the side reads its sheet: open). Its other benefits (somatic components, a spell as an
opportunity attack) are not modelled.

### Results (rules pass 2)

**Hash sets** (default, open, learn, blind, `PREFIGHT=0`: 48 lines each; the 12-run BOSS + TIER table: 181 lines). Items 1, 3 and 6 moved
nothing. Item 2: BOSS + TIER 18 lines (the two Ember Tyrant scenarios). Item 4: BOSS + TIER 54 lines. Item 5: 10 / 10 / 15 / 8 / 7 of 48 and
112 BOSS + TIER lines; `hashes-learn.txt` regenerated (15 lines).

**Every family, 200 runs, same seeds, open / learn / blind** (696 rows; each item against the one before). Rows that moved more than 5 points:

| item | rows | where | cause |
|---|---|---|---|
| 1 Parry | 2 | PASQ long, blind: 81 → 87.5 | Pasquale's Parry no longer answers the party's ranged hits |
| 2 Magic Resistance | 2 | Ember Tyrant, blind, cunning: 30 → 24.5 (one fight, listed in TIER and BOSS) | its only non-magical save is its own Cinder Storm, which catches it; one d20 fewer re-deals the dice (1.3 SE) |
| 3 push | 0 | | |
| 4 empty areas | 13 | the half Lich, every mode: +8 to +15.5 | on the old code 1074 of its 2490 Disrupt Life casts had an empty area and still hurt a creature outside the emanation |
| 4 | 1 | Ember Tyrant, learn, mindless: 29 → 22.5 | does not hold: 1000 runs 26.3 → 24.1 (1.1 SE). Both sides lost free hits (Ember Burst 238 of 477 casts empty, the party's Spirit Guardians 26) |
| 5 darts | 16 | dragon B3 / B5 / K3 / K5 and Ember Tyrant rows, both directions | do not hold: at 1000 runs none moves more than 3.3 points (1.6 SE). A cast no longer rolls a d20 and 3d4 at once, so the dice re-deal |
| 6 War Caster | (no table) | | no harness creature has it and every hash set is identical |

**Zaki's party** (600 runs, both sides reading the mode, open / learn / blind), before → after the whole pass: hard day 98.0 / 95.8 / 95.7 →
98.2 / 95.8 / 95.3; boss day 93.8 / 82.8 / 79.2 → 95.5 / 83.7 / 79.8.

**Tests and run time.** `npm test` 993 → 1055 checks. `main` against the branch, alternating on an idle machine: `node tests/run.js` 105.5 / 105.2 s
against 104.4 / 103.6 s; the 12-run BOSS + TIER table 209 s against 208 s; ms per day (hard-day, 100 days) 162–164 against 162–163.

## Boss tuning (November 2026)

Branch `boss-tune`. Harness scripts in `runs/boss/` (not committed): `table.js` (every family, open / learn / blind, 200 runs, same seeds),
`hashes.sh` (the `play-hash` sets and the 12-run BOSS + TIER table), `zaki.sh` (Zaki's hard and boss days, 600 runs), `sweep.js` / `pool.js` /
`mkjobs.js` (the self-care sweep), `lronly.js` (creatures whose only boss trait is Legendary Resistance). Two rows were added to the BOSS family
first (new rows only): Malenia (`malenia.txt`, scaled to 150 HP and 0.35 damage: as written she wins every fight against Zaki's level-5 party)
and Fiorenzo (`fiorenzo.txt` at 234 HP, 3×: as written he loses every one), both against Zaki's party.

### 1. Legendary actions after any other creature's turn (rules)

SRD 5.2: "Immediately after another creature's turn, the dragon can expend a use to take one of the following actions. It regains all expended
uses at the start of each of its turns." The engine offered a window only after an enemy's turn (`legendary`: `u.team === after.team` skipped
allies), so a boss with an escort had fewer windows than the rule gives. Now every other creature's turn is a window, an ally's included, never
its own; one legendary action per window; the uses come back at the start of its own turn (unchanged). The boss tier's choice (`bossLegendary`)
prices waiting by the windows left before its own turn: `K` = 1 + `bossWindows(u, after)`, every creature that still takes a turn before it (the
round loop's own test: not dead, a monster on the board), allies included. `bossBefore` (the foes a one-round effect still holds back) is
unchanged, so a legendary Command after an ally's turn is still worth only the foes who act before the boss. `keep(L, K)` = min(L, K) ×
`u.legPer` × `legKeep`, as before: more windows ahead make waiting worth more only while there are fewer points than windows, so the boss does
not spend its points after the first ally's turn when enemies still act before its own.

*Results.* Tests: windows after an ally's turn (Osric + 4 Bandits: 6 of 60 legendary actions on the boss tier, 1 of 30 forced cunning), none
after its own, one per window, never more points than it has, points regained (12 of 12 fights with more uses than points). Hashes: the
`play-hash` sets (default, open, learn, blind, `PREFIGHT=0`) identical (no creature with legendary actions plays those days); the 12-run
BOSS + TIER table 27 of 199 lines. Every family (708 rows, 200 runs, same seeds): 183 rows changed, all in scenarios with a legendary
creature (BOSS, the TIER Lich and Tyrant, B, K, T1, S3); 5 moved more than 3 points, none beyond 1.4 SE. A lone boss's forced-cunning arm is
byte-identical (the old picker already spent after a dying PC's turn); its boss arm moved because a dying PC's turn now also counts in the
price of waiting (`bossBefore` left the downed out). Boss rows that moved (party win, boss arm, open / learn / blind): escort 42.0 / 90.5 /
90.0 → 37.5 / 88.5 / 89.0 (the escort's turns are windows now); brute 59.5 / 75.5 / 73.0 → 63.0 / 78.5 / 75.0, dragon 25.0 / 23.5 / 33.0 →
28.0 / 26.5 / 32.5, Malenia 79.0 / 73.0 / 77.5 → 81.5 / 79.0 / 78.5 (all within 1.4 SE; legendary uses a fight unchanged, 9.4 / 9.1 / 12.8;
the timing moved and the dice re-dealt). Lich, Tyrant and Fiorenzo (no legendary actions) within 2 points.

### 2. Self-care against the threat: measured, no term added

**The question.** The boss's self-care is `safety × (solo + (1 − solo) × share)` and opportunity attacks `oa × (soloOa + (1 − soloOa) × share)`
(`share`: its allies' part of its side's DPR; `solo` 0.25, `soloOa` 0.5). Phase 6 step 1 guessed that a lone boss facing six attackers (Zaki's
boss day) wants more self-care than one facing four, and that a hard-hitting party wants more than a soft one. Plan: measure where the boss is
strongest per boss and party, show that the best value follows the attackers and the incoming damage per round over its HP, fit one term on
four bosses and validate on the two held out.

**The sweep** (`runs/boss/sweep.js`, 294 jobs, 882,000 fights, 166 min on 19 processes). Seven bosses (dragon, Lich, brute, Tyrant, Osric's
escort, Malenia, Fiorenzo) × seven level-5 parties from `CLASS_BUILDS` (3: Fighter, Cleric, Wizard; 4: + Barbarian; 5: + Rogue; 6: + Druid; 7:
+ Paladin; and two of four: all martial, Fighter / Barbarian / Paladin / Ranger, and all caster, Cleric / Druid / Bard / Wizard) × open / learn /
blind × two boss HPs × `solo` 0 / 0.25 / 0.5 / 0.75 / 1 × `soloOa` 0 / 0.5 / 1, 200 runs per point, same seeds. The boss's HP was first
calibrated per boss and party so the party wins about half its days in open (60 runs at six HPs, log-interpolated: the multiplier on the BOSS
row's HP runs from 0.57 against three PCs to 1.5-2.8 against seven: a boss's damage spreads over more bodies), then also played at 0.6 of
that (the party deals more of the boss's HP a round: more pressure). Per cell the 15 points are smoothed by a quadratic in (`solo`, `soloOa`)
and its minimum is the best setting; pressure = the party's damage a round ÷ the boss's HP, as played.

**Result: the best self-care does not move with the attackers or the incoming damage.** Over the 252 lone-boss cells the best `solo`
correlates −0.03 with the number of attackers and −0.17 with log pressure (the wrong sign for the hypothesis). Mean best `solo` by party: 3 PCs
0.43, 4 0.47, 5 0.43, 6 0.33, 7 0.42; martial four 0.42, caster four 0.25; by pressure tercile 0.44 / 0.33 / 0.41. What moves it is **the
boss**: Lich 0.03, brute 0.11, Tyrant 0.32, Malenia 0.39, dragon 0.57, Fiorenzo 0.64. The Lich is far stronger with no self-care in every
party (e.g. four PCs, open, party win 44 % at the current setting against 20 % at `solo` 0; seven PCs 43 % against 13 %), Fiorenzo far stronger
with full self-care (three PCs, open, 42 % against 20 %); the dragon's and Malenia's surfaces are nearly flat.

**The fit, validated on held-out bosses** (`runs/boss/fit.js`; six lone bosses, 15 folds of two held out; each candidate fitted on four
bosses on the smoothed surfaces, scored on the two held out against the current constant; lower = stronger bosses):

| term | fitted on all six | held out, mean change | worst fold |
|---|---|---|---|
| current (0.25, 0.5) | | 0 | 0 |
| one constant (`solo`, `soloOa`) | (0, 1): −2.5 points | −0.6 | +3.7 |
| `solo` = a + b (attackers − 4) | b = 0 | −0.6 | +1.9 |
| `solo` = a + b ln(pressure ÷ 0.25) | b = 0 | −0.1 | +3.6 |
| `solo` = a + b (melee attackers − 2) | b = 0 | −0.6 | +3.7 |
| `solo` = a + b (melee share − 0.5) | b = 0 | −0.6 | +2.9 |

Every party-dependent slope fits to zero; what is left is a constant, and the best constant is (0, 1) only because the Lich's surface outweighs
the others: held out it helps one pair of bosses and costs another up to 3.7 points (fitted on the other five, it makes the dragon 1.3,
Malenia 2.4 and Fiorenzo 1.0 points weaker). **Nothing was changed**: `solo` 0.25 and `soloOa` 0.5 stay. A term that scales with the party
would be fitted to noise; the real variation is in the boss's kit (a caster that loses nothing by standing in reach against a sniper that
loses its Patience by moving), which needs a term about what moving costs its own damage, not the party; backlog.

**Zaki's boss day and the young dragons** (the two places named for this term; step 1 code, party win, open / learn / blind):

| | as now (0.25, 0.5) | `solo` 0, `soloOa` 0 | `solo` 0.5, `soloOa` 1 | `solo` 1, `soloOa` 1 | Tyrant forced cunning |
|---|---|---|---|---|---|
| Zaki's boss day (600 runs) | 95.2 / 83.5 / 80.2 | 90.5 / 81.8 / 78.3 | 95.0 / 82.5 / 79.7 | 94.7 / 81.8 / 76.5 | 96.8 / 81.7 / 78.7 |

Against six attackers, both less and more self-care read stronger than the current value in some modes (by 0.2-4.7 points, up to 2.7 SE for
`solo` 0 in open), and neither in all: the surface is flat within noise, not tilted toward caution. The boss Tyrant is level with the cunning
one (open 1.6 stronger, learn and blind 1.8 and 1.5 weaker, about 1 SE). The old-AI gap of phase 6 step 1 is not a self-care gap any more.

| young dragon rows (200 runs) | as derived (cunning) | the boss tier's lone self-care on its cunning tier | forced boss |
|---|---|---|---|
| RC5 (Young Green, three PCs) | 77.5 / 81.5 / 77.0 | 79.0 / 85.5 / 81.0 | 83.0 / 83.5 / 78.0 |
| F2 (hard day, then 2 Young Green) | 38.0 / 25.5 / 14.0 | 37.5 / 26.0 / 13.5 | 55.5 / 29.0 / 18.0 |
| E6 (Zaki's day ending in a Young Red) | 91.5 / 78.0 / 83.0 | 91.0 / 79.0 / 82.5 | 92.0 / 80.0 / 82.5 |

Low self-care does not make a lone young dragon stronger (RC5 is 3-4 points weaker with it), and the boss tier makes them weaker (F2 open
+17.5: the recharge price, below). The phase 6 step 1 note "same cause on lone young dragons" does not hold; those rows are left as they are.

### 4. The rest of the boss tier, re-checked (done before step 3: its result decides step 3)

**Ablation** (`runs/boss/mkablate.js`; step 1 code; the BOSS rows with their own party and HP, open / learn / blind, 200 runs, the BOSS
family's seeds; each knob moved alone; change in party win, negative = the boss stronger; mean over the 21 cells; cells beyond 2 SE better /
worse):

| arm | dragon | Lich | brute | Tyrant | escort | Malenia | Fiorenzo | mean | 2 SE |
|---|---|---|---|---|---|---|---|---|---|
| base (party win) | 28 / 27 / 33 | 47 / 33 / 34 | 63 / 79 / 75 | 21 / 26 / 23 | 38 / 89 / 89 | 82 / 79 / 79 | 69 / 77 / 83 | | |
| `legendary` 'rule' (the old picker) | +3 / +9 / +7 | +5 / +9 / +6 | +25 / +15 / +17 | −2 / −9 / +3 | +19 / +7 / +7 | −6 / −10 / −6 | 0 | +4.6 | 1 / 6 |
| `legKeep` 1 | 0 / +3 / +5 | +2 / +7 / +5 | +2 / +2 / +8 | +3 / −7 / +3 | +8 / +1 / +1 | −1 / +3 / +2 | 0 | +2.1 | 0 / 0 |
| `legKeep` 0.6 | −3 / −2 / +3 | 0 / +1 / 0 | −3 / 0 / 0 | 0 / −2 / −1 | +5 / +1 / −2 | −5 / −6 / −7 | 0 | −0.9 | 0 / 0 |
| `lair` 'rule' | −5 / −4 / +6 | | | | +32 / −2 / −2 | | | +1.2 | 0 / 1 |
| `legRes` 'rule' | −4 / −1 / −1 | −1 / 0 / 0 | −2 / −2 / −1 | −1 / −1 / +3 | −1 / 0 / +1 | 0 | −1 / +2 / +1 | −0.3 | 0 / 0 |
| `lrHorizon` 0 | +1 / +1 / 0 | +2 / +1 / +1 | 0 / 0 / +1 | 0 / +1 / 0 | +1 / 0 / +1 | 0 | +2 / +2 / −1 | +0.5 | 0 / 0 |
| `lrSpare` 1 | +1 / +3 / +2 | +3 / +2 / +4 | 0 / 0 / +1 | 0 / +2 / +4 | +1 / 0 / +1 | +1 / 0 / 0 | +8 / +6 / +4 | +1.8 | 0 / 0 |
| `lrSpare` 0.3 | −6 / −4 / −4 | −3 / −1 / 0 | 0 / −1 / −4 | −1 / −2 / −1 | +1 / +1 / +2 | 0 / 0 / +1 | +2 / +2 / −1 | −0.9 | 0 / 0 |
| `lrFloor` 0.75 | 0 / −4 / −4 | 0 / −1 / +1 | 0 / −1 / −4 | 0 / −2 / −2 | 0 / 0 / +1 | 0 | 0 / 0 / +2 | −0.6 | 0 / 0 |
| `lrFloor` 3 | 0 / +2 / +2 | +1 / +1 / 0 | 0 / 0 / +1 | 0 / +2 / +4 | 0 | 0 | 0 / +3 / +3 | +0.8 | 0 / 0 |
| `recharge` 0 | −2 / −2 / −1 | | | +1 / 0 / +1 | −1 / −1 / −2 | −3 / −7 / +2 | | −0.6 | 0 / 0 |
| `recharge` 0.5 | −3 / −2 / −1 | | | 0 / −1 / −1 | −1 / −1 / −1 | −1 / −3 / +1 | | −0.5 | 0 / 0 |
| `rechargeCatch` 0.3 | −2 / 0 / −1 | | | +1 / 0 / +1 | −1 / −1 / −2 | −2 / −4 / +1 | | −0.5 | 0 / 0 |

(Blank: the boss has nothing the knob reads; the cell is identical.) What earns its weight: **weighed legendary actions** (the old picker
is 4.6 points weaker, 6 cells beyond 2 SE; Malenia is the exception, 6-10 points stronger on the old picker, whose greedy spending suits her
3-point Scarlet Aeonia) and **weighed lair actions** (the escort's open row +32 on the old picker). `lrHorizon` and `lrFloor` sit within a point:
left as they are. Weighed Legendary Resistance barely beats the old rule (+0.3) and gets better the more freely it spends (`lrSpare` 0.3 −0.9,
1 +1.8). The **recharge price** makes no boss stronger and costs the lone young dragons and the Legendary-Resistance carriers below 8-17 points
(F2 forced boss, open: 55.5 with it, 38.0 without; the Young Red Dragon with LR against Zaki's party, learn / blind: 79.5 / 83.0 with it,
69.5 / 75.5 without): a breath held for a better moment against a party that spreads out is a breath lost. `legKeep` 0.6 helps Malenia and
offsets step 1's extra windows.

**Validation on fresh seeds** (days 200-599 of the same generator, 400 runs, never used to choose; the candidates are the three knobs that
helped; change in party win against the profile as it was):

| candidate | dragon | Lich | brute | Tyrant | escort | Malenia | Fiorenzo | mean |
|---|---|---|---|---|---|---|---|---|
| base (party win) | 18.3 / 24.5 / 29.8 | 50.7 / 38.5 / 36.0 | 62.5 / 79.8 / 78.3 | 21.3 / 20.5 / 21.0 | 41.8 / 87.3 / 90.0 | 78.8 / 71.3 / 73.5 | 72.8 / 80.0 / 84.5 | |
| `recharge` 0 | −0.5 / −2.8 / −3.0 | 0 | 0 | 0 / +0.3 / +1.5 | −0.5 / 0 / −0.5 | −2.0 / −0.5 / +0.3 | 0 | −0.37 |
| + `lrSpare` 0.3 | −3.5 / −6.8 / −6.8 | −2.5 / −0.8 / +0.3 | 0 / −2.0 / −4.8 | −0.5 / −2.5 / +0.3 | −1.3 / +0.8 / +0.8 | −2.0 / −0.5 / +0.3 | −2.0 / +0.3 / +2.0 | −1.49 |
| + `legKeep` 0.6 (no `lrSpare`) | −1.3 / −3.5 / −1.5 | −1.2 / −1.3 / −0.5 | +1.2 / +1.0 / +1.5 | −0.5 / +0.3 / +1.8 | −1.5 / −0.5 / −3.3 | −3.3 / −3.3 / −1.3 | 0 | −0.81 |
| **all three** | −3.0 / −6.8 / −7.8 | −4.5 / −2.0 / 0 | +1.2 / −1.5 / −2.8 | −0.8 / −3.3 / +0.8 | −2.5 / +0.3 / −1.8 | −3.3 / −3.0 / −0.3 | −2.0 / +0.3 / +2.0 | **−1.93** |

**Changed** (boss profile, `AI_TIERS.profiles.boss.boss`): `recharge` 1 → **0** (the term stays in `bossRecharge`, neutral at 0), `lrSpare`
0.6 → **0.3**, `legKeep` 0.8 → **0.6**. On the fresh seeds every boss is stronger or level on average and none is weaker in every mode; the
worst cell is +2.0 (Fiorenzo blind, about 1 SE). Behaviour that changed on purpose: the boss spends a spare Legendary Resistance on a big
half-damage save at full HP (Osric against Fireballs: 9 uses above half HP in 12 fights, none at `lrSpare` 0.6; the test checks the
mechanism at 0.6 and records the tuned behaviour), and it breathes whenever the breath is its best option now. Left as they are, with the
reason: `solo`/`soloOa` (step 2), `lrKeep`, `lrFloor`, `lrHorizon`, `lrDmg`, `lrDrop`, `lrCond` (within a point, or not reached by any row),
`rechargeCatch` (unused at `recharge` 0), `planOpen`/`planSave`/`planTarget` (`ext.aiPlan`: no harness boss carries a plan, so no table can
price it; the test of the hint stays), the boss's posture and targeting weights (the genius values: a check on the LR carriers, below, found
them helping, not hurting).

### 3. Who is a boss: Legendary Resistance alone stays a rule

**Who it concerns.** Among the test statblocks and the SRD monsters only Fiorenzo (`fiorenzo.txt`, Lucky Seam) is a boss by Legendary Resistance
alone (`runs/boss/lrscan.js`; the Stagnation Blight is one by a foe-acting reaction alone, the rest have legendary actions). So the evidence
uses Fiorenzo plus nine SRD monsters given Legendary Resistance 3 and made strong enough for a level-5 party (`runs/boss/lronly.js`: Gladiator
with 2 Bandits, the C-Boss row harder; Gladiator, Knight, Mage, Hill Giant, Young Green Dragon alone against the BOSS party; a Warrior Veteran
with 3 Bandits; a Young Red Dragon against Zaki's party; HP and damage scaled per creature). Each plays the boss tier (its tier by the rule)
against its own tier without that rule (cunning; the Hill Giant animal), same seeds, 200 runs, the party learning, the monster reading the mode.

**Step 1 code** (before step 4), mean change in party win over the ten creatures (negative = the boss tier stronger): open **−7.5**, learn
**+2.2**, blind **+2.4**. Split by arm (nine SRD creatures and Fiorenzo at 3×, means of party win):

| arm | open | learn | blind |
|---|---|---|---|
| its own tier | 79.8 | 75.4 | 76.9 |
| boss tier | 71.5 | 77.9 | 79.6 |
| boss tier, full self-care (`solo` 1) | 71.3 | 76.6 | 78.7 |
| its own tier + weighed Legendary Resistance | 80.6 | 76.2 | 77.4 |
| its own tier + the boss's open reading of the party's damage (`dprSeen`) | 69.8 | 75.4 | 76.9 |

Weighed Legendary Resistance alone earns nothing on these creatures; the open-mode gain is the boss's reading of the party's damage; the
learn / blind cost was not self-care but the **recharge price** (the Young Red Dragon: 79.5 / 83.0 on the boss tier, 69.5 / 75.5 without the
price, 68.5 / 70.0 on cunning). Step 4 removed that price for every boss.

**After step 4** (the tuned boss profile; party win, own tier → boss tier, open / learn / blind):

| creature | open | learn | blind |
|---|---|---|---|
| Fiorenzo (234 HP) | 83.5 → 70.5 | 75.0 → 78.0 | 80.5 → 82.5 |
| Gladiator + 2 Bandits | 94.0 → 74.0 | 86.0 → 83.5 | 86.5 → 81.0 |
| Gladiator alone | 82.0 → 76.0 | 83.5 → 83.0 | 83.5 → 87.0 |
| Knight | 55.5 → 52.0 | 63.0 → 68.5 | 67.0 → 74.0 |
| Mage | 63.0 → 45.0 | 47.0 → 50.0 | 47.5 → 49.5 |
| Hill Giant (animal) | 93.5 → 86.0 | 90.5 → 89.0 | 93.5 → 93.0 |
| Warrior Veteran + 3 Bandits | 92.0 → 88.5 | 91.5 → 93.5 | 91.0 → 92.0 |
| Young Green Dragon | 73.5 → 63.5 | 74.0 → 69.5 | 72.5 → 68.5 |
| Young Red Dragon (Zaki's party) | 81.5 → 71.5 | 68.5 → 68.5 | 70.0 → 73.0 |
| **mean change** | **−10.2** | **+0.5** | **+0.9** |

**Decision: Legendary Resistance alone still makes a boss** (`AI_TIERS.rules.boss.legRes` stays true; legendary actions, lair actions and a
foe-acting reaction too). On the default War Table setting (monsters read open) the boss tier makes these creatures 10 points stronger (6 of 9
beyond 1.5 SE), and in learn and blind it is level (+0.5 and +0.9 over nine creatures, about 1 SE; the largest cell, the Knight in blind, +7.0 at
1.5 SE). It is also the option that changes nothing for a saved creature. `ext.aiTier` (the Smartness select) still overrides it both ways.
The Forge and War Table help texts and the War Table AI-tab help now say "Legendary Resistance (even alone)"; the AI-tab help no longer lists the
genius tier (merged into cunning in phase 6 step 2). Test: Fiorenzo is a boss by the rule and Smartness overrides it.

### Results (boss tuning)

**The boss rows** (`tests/ai-compare.js` BOSS family, 200 runs, same seeds; party win, boss tier / forced cunning; lower = stronger boss):

| boss | baseline: open / learn / blind | final: open / learn / blind | final cunning |
|---|---|---|---|
| dragon (Adult Red + lair) | 25.0 / 23.5 / 33.0 | **19.0 / 21.5 / 27.5** | 33.5 / 36.5 / 32.0 |
| Lich (110 HP, half damage) | 47.0 / 35.0 / 33.0 | 44.5 / 32.5 / 33.5 | 68.5 / 43.0 / 44.5 |
| brute (Grukk) | 59.5 / 75.5 / 73.0 | 60.0 / 75.0 / 72.5 | 87.0 / 93.5 / 95.5 |
| Ember Tyrant | 19.5 / 24.0 / 23.5 | 20.0 / 24.0 / 24.5 | 55.0 / 31.0 / 36.5 |
| escort (Osric + 4 Bandits) | 42.0 / 90.5 / 90.0 | 41.5 / 89.5 / 87.0 | 75.5 / 95.0 / 92.0 |
| Malenia (150 HP, 0.35 damage, Zaki's party) | 79.0 / 73.0 / 77.5 | 80.0 / 75.5 / 79.5 | 97.5 / 79.5 / 79.0 |
| Fiorenzo (234 HP, Zaki's party) | 69.0 / 76.5 / 83.0 | 70.5 / 78.0 / 82.5 | 83.5 / 75.0 / 80.5 |

The re-measured Lich (after the Disrupt Life area fix, baseline): 47.0 / 35.0 / 33.0 on the boss tier against 68.5 / 43.0 / 44.5 forced
cunning, so the boss tier still leads by 8-21 points. The boss tier is at least as strong as cunning on every row except Fiorenzo in learn and
blind (78.0 against 75.0, 82.5 against 80.5: 0.7 and 0.5 SE, as at baseline; his kit wants full self-care, step 2) and Malenia blind (79.5
against 79.0). No boss is weaker than baseline beyond noise; Malenia reads 1-2.5 points weaker in all three modes here (each under 0.6 SE) and
2.0 / 3.0 / 0.3 points **stronger** on the fresh seeds of the step 4 validation, so that is the dice.

**Every family** (708 rows, 200 runs, same seeds, baseline → final): 210 rows changed, all in the 34 scenarios with a boss-tier creature (BOSS,
the TIER Lich and Tyrant, FIO, B, K, T1, S3, C-Boss, DUMB C6: the Gladiator with Legendary Resistance). Beyond 2 SE: four B rows in open,
B6 (the dragon last in a day) 20.5 → 9.0 and 27.0 → 16.0, B1 28.0 → 17.5 and 31.5 → 21.5: the party wins less because its opponent, the
Adult Red Dragon with 3 Legendary Resistance on the boss tier, got stronger (the BOSS dragon row 25.0 → 19.0, and in the ablation the dragon
gained most from `lrSpare` 0.3). That is the intended direction; the B family measures the party's burn plan against that boss. No row got
better for the party beyond 2 SE. The lone young dragon rows are byte-identical (they are not bosses): RC5 77.5 / 81.5 / 77.0, F2 38.0 / 25.5
/ 14.0, E6 91.5 / 78.0 / 83.0.

**Zaki's party** (600 runs, both sides reading the mode, open / learn / blind): hard day 98.2 / 95.8 / 95.3 → 98.2 / 95.8 / 95.3 (identical:
no boss); boss day 95.5 / 83.7 / 79.8 → 94.7 / 83.8 / 80.5 (within noise; a cunning Tyrant there: 96.8 / 81.7 / 78.7).

**Hashes** (baseline → final): `play-hash` default, open, learn, blind and `PREFIGHT=0` identical (48 / 48 lines each); `hashes-learn.txt` not
regenerated (it still matches); the 12-run BOSS + TIER table 30 of 199 lines, every one a boss arm (and the escort's cunning arm, whose
Osric gains windows in step 1) or the TIER Lich / Tyrant auto arms.

**Tests and run time.** `npm test` 1055 → 1060 checks (legendary windows: 2, Fiorenzo's tier: 1, the tuned profile: 1, the tuned Legendary
Resistance: 1). `main` against the branch, alternating on one machine: `npm test` 157 / 156 s against 148 / 141 s; the 12-run BOSS + TIER table
304 s against 310 s (+2%, with the two new BOSS scenarios); `tests/play-hash.js` 14 s against 14 s.

### Boss fights worth watching on the War Table (boss tuning)

1. **Osric with 4 Bandits** (`osric-homebrew.txt` in the Forge, plus 4 Bandits): legendary actions now come after a bandit's turn too, never two
   in one window and never after his own; with points left near the end of the round he still holds them for an enemy's turn when one is coming.
2. **The Adult Red Dragon with a lair** against the Fighter / Barbarian / Cleric / Wizard roster: it breathes whenever the breath is its best
   option (no more waiting for three in the cone), and spends a spare Legendary Resistance on a big Fireball or Lightning Bolt at full HP; its
   last use should still go to Hold Monster-style control.
3. **The Lich** against the same roster: casting from range, Disrupt Life only when the emanation holds someone; the boss tier still beats a
   cunning Lich by 8-21 points. Watch how much turn it spends stepping away: the sweep says it plays better without (backlog).
4. **Fiorenzo** against Zaki's party (234 HP to see a long fight): he plays the boss tier by his Lucky Seam; watch whether he moves off a square
   where his Patience would pay (the kit-dependent self-care item in the backlog).
5. **Zaki's boss day** (hard-day fights 1-2, then the Ember Tyrant): level with baseline; the Tyrant spends Legendary Resistance on control and
   on a big save when it has spare uses, and its legendary actions spread over the party's turns.
6. **Malenia** (`malenia.txt`, scaled down for a level-5 party, or as written for a higher party): Scarlet Aeonia costs all three points, so
   watch whether she saves them for it or spends them one at a time (the old greedy picker did better with her: backlog).

## Removed from the fight: Banishment, Maze, Plane Shift (rules + v2; November 2026)

Before this job Banishment was a plain debuff (Incapacitated for the whole fight, 60 ft), Maze was not in the spell data, and Plane Shift
was skipped (the Lich's 2/day copy did nothing). This adds one engine state, *removed from the fight*, the three spells on it, and one v2
term for using them. The rules text is SRD 5.2 (the 5e-database 2024 spell list).

### The rules (engine, not AI)

**What the 2024 text says.**
- *Banishment* (level 4, 30 ft, concentration up to 1 minute): a Charisma save; on a failure the target goes to a harmless demiplane and
  has the Incapacitated condition there. When the spell ends it reappears in the space it left, or the nearest unoccupied one. If it is an
  Aberration, Celestial, Elemental, Fey or Fiend and the spell lasts the full minute, it does not come back. One more target per slot level
  above 4. (The old data had 60 ft; the brief's "native to another plane" is the 2014 wording; 2024 names the five types.)
- *Maze* (level 8, 60 ft, concentration up to 10 minutes): no save. The target can take an action to make a DC 20 Intelligence
  (Investigation) check; on a success it escapes and the spell ends. It reappears as for Banishment.
- *Plane Shift* (level 7): **SRD 5.2 has no hostile use.** The 2024 spell carries you and up to eight willing creatures; the 2014 text
  (SRD 5.1) also let the caster touch an unwilling creature with a melee spell attack, and on a hit it makes a Charisma save or is sent to
  another plane for good. The brief asks for the unwilling form, so it is built behind a rules option like Counterspell's:
  `opts.rules.planeShift` = `'2024'` (default: the action exists, never used) or `'2014'` (melee spell attack, then the save; no
  concentration). War Table setting "Rules: Plane Shift". The Lich's Plane Shift stays inert by default, so its play does not move.

**The state.** `removeFrom(t, u, a)` (core.js) sets `t.removed = { kind, by, id, name, home: {x, y}, until, dc }`, takes it off the board
(`onBoard = false`, as a swallowed creature is), frees whoever it grapples or holds and whoever grapples it, and ends its own
concentration when it is Banishment (2024: Incapacitated breaks concentration; Maze gives no condition, so a mazed caster keeps its
spell, but a zone that follows it, Spirit Guardians, is with it and catches nobody here). Because everything that picks targets, catches
creatures in areas, finds who stands in a square, triggers reactions, auras, zones and opportunity attacks already reads `onBoard`, a
removed creature is not targeted, seen, caught or in the way, and blocks no square. Morale counts it as fallen (its side saw it vanish;
a vanished leader is a lost leader) and `losing` leaves it out. Effects already on it stay as they are, frozen: nothing reaches it to
end or roll them. Its turn (`awayTurn`) keeps its place in the initiative: effects it made that last "until its next turn" end, a mazed
creature makes its Study check (d20 + its Int modifier from `ext.scores`, else its Int save, against 20), and nothing else happens.
Legendary and lair actions need the creature on the board.

**Coming back.** The removal is tied to the caster's concentration on that spell: `endConcentration` returns every creature it holds
(`comeBack`: its own space, or the nearest free space its body fits). So a caster who drops, dies, flees, loses a concentration save or
casts another concentration spell brings the target back, and so does a mazed creature's escape (the spell ends). `removalTick`, at the
start of each round, ends a Banishment whose minute is up: one of the five types is **gone for good**, anything else returns.
Gone for good (that minute, or a failed save against 2014 Plane Shift) is out for the rest of the day: `dead`, `fled: 'banished'`, so
it is not revived (`revivable` skips `fled`) and the day's tally counts it as lost. Innate copies (a statblock's "1/day: Banishment") get
their concentration from the removal itself (`ext.remove.conc`), as the spellbook copies do in `spend`.

**The end of a fight.** A removed creature is still alive, so `over()` is unchanged: a fight is not won while a foe can come back.
- When one side has nobody left on the board who is not dead, and someone of its side is away, **the other side waits it out**
  (`waitOut`): no turns are played. Each removal's end is worked out in turn: Banishment's minute (the caster holds it: nothing on the board
  threatens it), Maze's escape, one Study check a round up to the ten minutes. Time moves on to the first one (zones and concentration
  run out on the clock as they would), the waiting side's downed party members are stabilised (a minute with no foe in sight), and the
  creature returns or is gone for good. Then play goes on: a fight with the returned creature, a win, or another wait.
- Waited rounds count in the fight's rounds but not against the round cap (`maxRounds`, `waitRounds`), so a Maze never ends a fight as
  "stopped" by itself, and every wait ends: Banishment within 10 rounds, Maze within 100. The cap still stops a fight that drags on.
- So one Banishment on a lone boss does nothing when it returns (the wait brings it back with every hit point it had), and is a win when
  it is a fiend that fails the save and the caster holds it. A temporary removal is worth what the rest of the fight gets done meanwhile.
- A party member away while the rest of the party is down but not dead is not waited for: the foes play on (they can finish the downed),
  the round cap applies.

**Legendary Resistance.** The save is an ordinary `saveRoll` with the effect's condition (Incapacitated) as its stakes, so the monster's
side decides LR as it does for Hold Monster (`DANGER_CONDS`, the boss tier's `bossLR`); against 2014 Plane Shift the stakes are the
creature's hit points (failing drops it out of the fight, `_saveDmg`). Maze has no save, so nothing can spend LR on it.

**Exports.** Plane Shift is `ext.wtOnly` (the day format has no such action). Banishment and Maze export as before / as a plain debuff:
Incapacitated for the whole encounter (Maze: no save, `saveDC` 99); `ext.remove` is War Table data that plain exports ignore. Creatures
without these spells export byte for byte as before.

### The AI term (`v2Remove`, `ai-v2.js`)

A removal is a control effect whose value is **what the rest of the fight gets done while it is gone**, plus, when it can be for good,
what a kill is worth. It reaches the same currency as `v2Control` (`effectValue` of Incapacitated × `ctlRound` a round, × `control`):

- *Lands:* Banishment `pFail` (the target's Charisma save through `kSave`, Magic Resistance through `kAdv`); 2014 Plane Shift the melee
  spell attack's `hitChance` (`kAc`) × `pFail`; Maze 1.
- *Rounds away:* `away = min(rest, stay, life)`. `rest` is the rounds our side needs for the other foes on the board (their `kHp` over our
  damage a round, as `v2Ctx` reckons it, at most 8); a lone foe has `rest` 0. `stay` is how long it stays gone: Banishment 10 rounds ×
  `concKeep`, Maze the escape chance `p` a round (`p` from `kSave(int)`, a stand-in for its Intelligence check: `(1 − (1 − p)^rest) / p`),
  for good forever. `life` is its expected time left anyway (`kHp / focusDpr + 0.5`, as in `v2Control`).
- *Gone for good:* `pGone` = 1 for Plane Shift, `concKeep` for Banishment on one of the five types (the wait makes the minute pass once the
  rest is down), 0 otherwise; it adds `effectValue × ctlRound × life × w.removeGone` (every turn it had left) + the kill bonus
  `(kDpr × killRounds + 5) × w.kill`.
- `value = pLand × [ (1 − pGone) × denial(away) × w.removeAway + pGone × gone ] × control`; × 0.1 when it is already incapacitated.
- *Legendary Resistance:* the same rule as `v2Control`: a burner's cast is worth its share of the burn; otherwise × `legRes` / the uses left
  (`kLegRes`). In the burn plan a removal can be a burner or the follow-up; the follow-up lands as "gone" with `pGone` and as nothing
  otherwise (a temporary removal on the boss only delays it: the plan's race goes on afterwards). Maze, with no save, is left out of the plan.
- *Holding it:* `v2Holding` adds a running removal's value for the rounds it still has, so a caster pays `concSwap` to drop it and guards its
  concentration (`concRisk`) as it would for Hold Monster.
- Weights: `AI_BASE.w.removeAway` (1) and `w.removeGone` (1), plain data; nothing else is new.

So a lone non-extraplanar boss is not banished (value 0: it comes back unchanged), a fiend with no LR is a strong target, an LR carrier is a
poor one (× 0.4 / L, as Hold Monster), and a big hitter among minions is banished while the minions fall.

### Tests and scenarios

`tests/run.js` section "Removed from the fight": a failed save removes, a made save does not; the removed creature is never a target, never
in an area, takes no damage from zones, does not block a square, takes no initiative actions; a concentration break, the caster's drop and a
new concentration spell bring it back to its space or the nearest free one; the minute up sends a fiend away for good and brings a giant
back; Maze escape on a Study check; 2014 Plane Shift gone for good, 2024 never cast; the waiting rule (a win against a banished fiend, a
fight against a returned giant, no infinite loop, the cap); an innate Banishment; a plain export with and without the spells.
Harness: `node tests/ai-compare.js 200 '^BAN'` (scenarios and results below).

### Results (removed from the fight)

**Nothing else moved.** Every play-hash set (default, open, learn, blind, `PREFIGHT=0`, the learn fixture) and the 12-run BOSS + TIER
table are identical to `main`, and so is every one of the 708 rows of the full `ai-compare` table (all families, open / learn / blind,
200 runs, same seeds). The Lich's Plane Shift is inert under the default rule, so the Lich rows did not move either.

**BAN rows** (200 seeded days; party = Fighter, Barbarian, Wizard, Cleric with one extra slot; `none` = the slot without the spell,
`with` = the spell in the book; "before" = the same scenarios on `main`'s engine, where Banishment was an Incapacitated debuff).
Win % ± SE, then casts / removals / gone for good / waits a day:

| scenario | mode | none | before (with) | after (with) | after: casts, removed, gone, waits |
|---|---|---|---|---|---|
| BAN2 2 Air Elementals + 2 Ogres | open | 91.0±2.0 | 90.5±2.1 | 88.5±2.3 | 0.47, 0.38, 0.17, 0.17 |
| | learn | 87.5±2.3 | 87.0±2.4 | 87.0±2.4 | 0.12, 0.10, 0.06, 0.06 |
| | blind | 80.0±2.8 | 80.0±2.8 | 80.0±2.8 | 0.05, 0.04, 0.03, 0.03 |
| BAN3 a lone Air Elemental | open | 100 (34 taken) | 100 (34 taken) | 100 (20 taken, 9.2 rounds) | 0.95, 0.78, 0.78, 0.78 |
| | learn / blind | 100 | 100 | 100 | 0.04 / 0 casts |
| BAN4 the lone elemental, 3 LR | all | 100 | 100 | 100 | 0 casts (learn 0.02) |
| BAN5 a lone Hill Giant | all | 100 | 100 (0.01-0.06 casts) | 100 | 0 casts |
| BAN10 a day, elemental + giant last | open | 94.0±1.7 | 94.0±1.7 | 94.0±1.7 | 0.17, 0.11, 0.09, 0.09 |

BAN1 (2 giants + goblins), BAN6 (3 giants), BAN7 (Maze), BAN8 (2014 Plane Shift) and BAN9 (a Mage that can banish) stay at their `none`
rows: the level-5 party wins them in 3-4 rounds, and a 4th-level Spirit Guardians or Fireball is worth more than taking one giant away for two
rounds. No row is worse than `none` by more than 1 SE (BAN2 open −2.5, 0.8 SE).

**What this says.** The term does what the design asks: a lone giant is never banished (it would come back unchanged), a lone elemental is
banished almost every time in open mode (gone after the waited minute: the same win with 14 less damage taken), and the same elemental with 3
Legendary Resistance is left alone (worth 10 instead of 78 points). Learn and blind rarely banish: until it is seen, the Charisma save and the
hit points are priors (learn's value for the same cast is 35 against open's 75, a 4th-level slot costs about 31). No scenario became
implausibly easy: the only one turned into a wait (BAN3) was won every time before.

**Tests and run time.** `npm test` 1060 → 1114 checks (+1 in the smoke test). `main` against the branch, alternating on one machine:
`npm test` 166 / 139 s against 170 / 116 s (noise; the new sections add about 4 s); `tests/play-hash.js` 10.7 s both; the 12-run
BOSS + TIER table 233 s against 232 s; a day without a replay 171 / 173 and 139 / 140 ms against 173 / 172 and 142 / 140 ms (+1% at most).

**Watchlist.** A Cleric who banishes gives up Spirit Guardians (one concentration); v2 has no term for the concentration spell a cast will
block later, so in BAN2 open a few early Banishments were lost to a javelin on the Cleric (a broken concentration brings the elemental
back at full HP). Monster casters rarely banish (BAN9: 0.01 a day). The 2014 Plane Shift is never cast in BAN8: a touch spell costs a
7th-level slot and a walk into the giants' reach.

## Target value (November 2026)

Branch `target-value`. Four steps, one commit each: how ordinary (non-boss) monsters read a caster in open mode, a term for a creature that
draws attacks off its allies, Parry's price, and the value of a push from a failed save. Harness scripts in `runs/target-value/` (not
committed): the full `ai-compare` table in open / learn / blind (200 runs, same seeds; in most families only the party's knowledge is the
row's mode and the monsters read open, in TIER and BOSS the monsters read the row's mode), every play-hash set, and probes.

### Step 1: open mode reads a caster's kit (ordinary monsters)

**The problem.** In open mode an ordinary monster reads a party member's damage as `t.dpr`, the average of its first attack: a level-5
Wizard reads 4.5 (a cantrip), a Cleric 5.5. Measured (forced-cunning undead against Fighter, Rogue, Cleric, Wizard, 200 days), the Wizard
really deals 66 a turn (Fireball on a crowd), the Cleric 12, the Fighter 11, the Rogue 14. `kDprOpen` (the boss tier's best usable action)
reads the Wizard 28 and the Cleric 14, but turned on for ordinary monsters it made them much weaker (party win 24.5 → 42.5 %, 200 days).

**Why kDprOpen lost.** Ablation (the sheet's reading inside one reader at a time, `runs/target-value/probe-dpr.js`): most of the loss is the
posture's focus pick (`v2Posture`: their healers and casters, by DPR over HP), a little the execute value on a downed PC. With the Wizard
read at its best spell, monsters turn from the Cleric to the Wizard (posture `focus:Wizard` 992 → 1689 per 100 days, `focus:Cleric`
1293 → 1131): they put 38 more damage a fight into the Wizard, down and execute him more (swings on the downed 0.27 → 1.77 a fight, more
party deaths), and lose more, because the Cleric's heals undo the damage spread over the others (a Healing Word puts a downed creature back
up for a bonus action). The Wizard's Shield is not the cause (the same without it). kDprOpen has no heals: the Cleric reads as its Guiding
Bolt, below the Wizard.

**The reading** (`kDprKit`, `knowledge.js`; `w.dprKit`, `w.kitRounds`, `w.kitHeal`). What `t` brings its side a round over the next
`kitRounds` (3) rounds, from its real kit:
- its action each round: its best at-will attack (a weapon, a cantrip; never under `t.dpr`), or, for as many rounds as it has casts, its best
  spell or limited action: damage (as kDprOpen reads it), or a heal on its most hurt ally × `kitHeal` (capped by what that ally is missing; a
  downed ally takes the whole heal). Casts = its spell slots left, shared over the fights still to come (open reads the real count), and one
  for a limited non-spell action;
- its bonus action: its best heal, from the casts left over after the action's;
- a damage zone it holds (Spirit Guardians, Moonbeam): the zone's dice × the creatures of the reader's side standing in it.

`dprSeen` is 1 in `AI_BASE` (every tier reads open through it; mindless and animal monsters read blind, so nothing changes for them) with
`dprKit` 1; the boss tier keeps kDprOpen (`dprKit` 0) and its calibration; the party keeps kDprOpen (`dprKitPC` 0). `dprSeenGap` stays 0, so
`v2Value` still weighs a point of damage by the sheet's DPR; the kit reading drives the posture (focus, protect, finish), the execute value,
the threat in `v2RoundWorth`, the "why" line and the rest of the `kDpr` readers.

**Calibration** (party win %, forced-cunning undead and the 3-fight day, party learning, monsters open, 400 runs, same seeds):

| reading | undead | 3-fight day |
|---|---|---|
| the sheet (`t.dpr`, before) | 25.8 | 23.0 |
| kDprOpen (200 runs) | 42.5 | 26.5 |
| kit, kitHeal 1 (200 runs) | 32.5 | |
| kit, kitHeal 3, kitRounds 3 (**chosen**) | 29.5 | 24.0 |
| kit, kitHeal 3, kitRounds 2 | 29.3 | 23.8 |
| kit, kitHeal 4, kitRounds 2 | 29.5 | 21.8 |

The kit with heals weighted 3 closes most of kDprOpen's gap; the undead stay 1.2 SE weaker than on the sheet. Mages + Guards, the hard day
with the default party and with Zaki's, and the undead on their own tiers are level (within 1.5 points at 200 runs).

**Results** (the full table against `main`, 768 rows, 200 runs, same seeds): 259 rows moved, 79 up and 80 down, mean +0.01 points; 8 beyond
2 SE (about 17 would be by chance), 7 of them with the monsters weaker:
- *BAN10 open and blind* (goblins / ogres / elemental + giant, +4 to +5): holds at 600 runs in open (92.7 → 97.7). Only fight 1 moves (the
  goblins are the day's one cunning group). On the sheet's reading the goblins shoot the Cleric (AC 18; 6.1 damage a fight on her, `focus:Cleric`
  on every turn), on the kit's they shoot the Wizard (5.5 on him, 2.2 on her); damage on the Cleric (Spirit Guardians held, the 4th-level slot
  this day keeps for the elemental) costs the party more later than the same on the Wizard, which no reader prices. With the party learning
  the day is level (400 runs: 97.5 → 98.0).
- *C-Caster monster open* (2014 Mages + Guards, +9, 2.1 SE; learn +7.5 and blind +8, 1.6-1.7 SE): 400 runs with the party learning, 68.8 →
  72.5 (1.2 SE). The Mages put more of their fire on the Cleric and the Bard once someone is hurt (the heal term); kitHeal 1 is level (69.3),
  6 costs 13 points (82.3), against the undead's opposite pull (kitHeal 1 there is 3 points worse than 3).
- *R6 blind* (two arms, +10 / +11.5, 2.0 / 2.4 SE): 600 runs, 41.7 → 45.5 and 53.7 → 58.3 (1.3 / 1.6 SE): noise.
- *H4 learn* (Eldritch Knight day, −11.5, the monsters stronger).

The forced-cunning TIER arms read the kit too; the BOSS family's boss rows are unchanged but the escort's (Osric's Bandits are cunning: open 41.5 → 39.5); its forced-cunning arms move.

### Step 2: drawing fire (the Tacitus case)

**The problem** ("The ablation sweep" above): with his Shortbow Tacitus shoots 5.4 times a day and takes 15 damage; without it he swings in
melee and takes 26, but the party takes 14 less (125 against 111), because in melee, with Uncanny Dodge, he soaks attacks that would go to the
softer members. v2 prices a square by the damage its creature takes there (`danger.at` × safety) and has `guard`/`protect` for a front-liner
beside a back-liner, but nothing for the attacks a square takes off the others, and it prices a damage-cutting reaction nowhere in the
square's danger.

**The terms** (`v2Danger`, `ai-v2.js`; weights `w.drawFire`, `w.soakCut`):
- *draw* (`danger.draw(x, y)`): for each enemy that reaches the square and also reaches some of u's allies, its expected damage on those
  allies (the mean over them) ÷ (1 + the allies in its reach). This is what those allies take less when u stands there too: `danger.at`
  already splits an enemy's damage evenly over everyone it reaches, so one more body in its reach takes 1 / (N (N + 1)) of it off each of
  the N, mean ÷ (N + 1) in all. Added to every option's score from that square × `drawFire`. u's own share is its risk, as before, so the net
  is positive where u is the harder target (AC, HP, a cut) and the allies near the enemy are softer.
- *soak*: a creature with its damage-cutting reaction ready (Uncanny Dodge, Deflect Attacks: `reactKind` 'cut') takes less where it stands:
  `danger.at` is lowered by the cut on one hit a round, (1 − its damage multiplier) × the biggest expected hit among the enemies reaching the
  square (or its flat reduction), × `soakCut`.

`drawFire` 0 for the mindless and animal tiers (they weigh no risk of their own, and no ally's).

**Calibration** (the party's weights through `AI_W`, party learning, monsters on their tiers with the term off, 200 runs, same seeds):

| party weights | RC3 Tacitus vs 2 Gladiators | RC5 | Brute | Duelists | C-Default hard day | C-Zaki hard day |
|---|---|---|---|---|---|---|
| none (before) | 64.5 | 81.5 | 85.5 | 37.0 | 93.5 | 95.0 |
| drawFire 0.45 (**chosen**) | **76.5** | 81.5 | 87.0 | 34.5 | 95.0 | 96.0 |
| soakCut 1 | 62.5 | 82.0 | 85.5 | 37.0 | 93.5 | 95.5 |
| drawFire 0.45, soakCut 1 | 75.5 | 82.0 | 86.5 | 32.5 | 95.0 | 96.5 |
| drawFire 0.9, soakCut 1 | 75.5 | 82.0 | 86.0 | 31.5 | 93.0 | 96.0 |

The draw is the gain (RC3 +12, 2.6 SE); the soak adds nothing measurable and costs the Duelists a little, so `soakCut` is 0 (the term stays,
priced and off). `drawFire` 0.45 is the melee `risk` weight: a point of an ally's HP is worth what a point of one's own is to a front-liner.
The base weight also reaches cunning and boss monsters (the full table below).

**The full table said no** (step 2 against step 1, 768 rows): mean +0.6 for the party, but the all-martial party (Barbarian, Fighter, Monk,
Rogue) fell 15 points on the three-fight day in open (87 → 72, 3.8 SE) and 10 against the Duelists (36 → 26, 2.2 SE). The cause is in the
term: u's own share of an enemy's round (its risk, × safety) and the draw (the allies' share, × drawFire) are nearly the same number when u is
no harder than they are, so at `drawFire` = `risk` a front-liner with an ally in the same reach stops weighing danger at all; the martials
walked into every enemy's reach together. What the backlog asked for is the damage taken off the others *by the harder target*: the draw is now
the allies' mean damage less `drawHard` × u's own (cut counted), never below 0 (`drawHard` 1: only a harder target draws).

**Re-swept** (party weights, 200 runs, open / learn; RC3, Brute, Duelists, three-fight day, DUMB 5, C-Zaki hard day):

| drawFire, drawHard | RC3 | Brute | Duelists | three-fight day | C-Zaki |
|---|---|---|---|---|---|
| 0 (none) | 72.5 / 66.0 | 89.5 / 85.5 | 37.5 / 34.0 | 86.0 / 81.0 | 98.5 / 95.5 |
| 0.45, 1 (**chosen**) | 72.5 / 66.0 | 88.5 / 85.5 | 38.0 / 33.0 | 85.0 / 81.5 | 98.0 / 95.5 |
| 0.9, 1 | 72.5 / 65.5 | 87.0 / 85.5 | 37.5 / 34.0 | 84.0 / 82.0 | 98.0 / 95.5 |
| 0.25, 0 (the first form, smaller) | 72.5 / 62.5 | 87.5 / 85.0 | 36.5 / 31.5 | 81.5 / 82.5 | 99.0 / 97.5 |
| 0.9, 0.5 | 82.0 / 76.0 | 87.0 / 87.0 | 32.0 / 28.0 | 81.0 / 76.0 | 97.0 / 95.5 |
| 0.9, 0.75 | 72.5 / 62.5 | 85.5 / 85.5 | 34.0 / 33.0 | 82.5 / 78.5 | 98.0 / 94.5 |

(DUMB 5 18-18.5 in every arm.) **Not solved**: RC3's gain only comes with the martials' loss (0.9, 0.5 buys Tacitus +10 for the Duelists −5
and the three-fight day −5). Measured, a level-5 Tacitus (AC 15, 38 HP, one Uncanny Dodge a round) is not a harder target than the Fighter and
Cleric beside him, so the principled term does not send him in; his melee gain in the ablation sweep is something else (more bodies in reach
splitting the Gladiators' swings, which shifts damage around without lowering it, or his Sneak Attack up close). The term ships in its
principled form, which moves nothing measurable; the Tacitus case stays on the backlog with what was learned.

### Step 3: Parry priced by the damage it prevents

**The problem** (backlog, "Rules accuracy pass 2"): `reactShieldValue` prices an AC reaction as this hit when the bonus turns it into a miss,
+ the swings of this attacker still to come × the drop in their hit chance × a hit, + every enemy still to act before its next turn × its DPR ×
the bonus's share × `react.round`. That is right for Shield (+5 until the start of its next turn) and wrong for Parry and the other one-attack
buffs (`duration: 'until next attack taken'`: SRD Knight, Gladiator, Bandit Captain, Warrior Veteran, Malenia, Pasquale): the buff is dropped
when this attack roll is resolved (`attackRoll`), so nothing after it is protected. Parry was priced as if it were Shield, and taken against hits
it could not stop (a +2 that leaves the roll a hit is worth the later swings only).

**The change** (`reactShieldValue`, `reactions.js`): the later terms count only while the buff lasts: an AC buff that ends with the attack it
answers (`until next attack taken`) is worth this hit when it turns it into a miss, and nothing else. No weight: it is what the rule prevents.

**Measured** (`runs/target-value/probe-parry.js`, party on its default knowledge, 200 fights, same seeds, before → after):

| fight | Parry a fight | turned a hit into a miss | hits stopped a fight | party win |
|---|---|---|---|---|
| Fighter, Barbarian, Cleric, Wizard vs 3 Gladiators | 2.62 → 1.69 | 50 → 100 % | 1.31 → 1.69 | 68.5 → 68.5 |
| Fighter, Rogue, Cleric, Wizard vs 2 Knights + 2 Warrior Veterans | 0.47 → 0.34 | 65 → 100 % | 0.31 → 0.34 | 99.5 → 99.5 |
| the same vs Bandit Captain + 5 Bandits | 0.26 → 0.17 | 62 → 100 % | 0.16 → 0.17 | 100 → 100 |

Half the Gladiators' Parries went on hits the +3 could not stop, spent for the later swings it never protected; now every Parry stops a hit, and
more hits are stopped (the reaction is kept for one it can stop, or for an opportunity attack).

### Step 4: a push from a failed save is worth where it lands

**The problem** (backlog, "Rules accuracy pass 2"): a push gated by a save (Thunderwave, a statblock's "or be pushed 10 feet", `onHit.pushSave`,
`onHit.pushOnRider`, a save whose only effect is the push) had no value of its own: a damage save took the attack's on-hit push term (its
target's DPR × 0.5, as if every target were pushed, with no save chance and no look at where it lands), a debuff-type push took nothing
(`effectValue` of an empty buff), so a push-only save was never worth its action. The push rules (`push`, falls 1d6 per 10 ft and prone) are
right and unchanged; `pushPath` (`core.js`) is `push`'s walk without the move, which `push` now calls (play unchanged by the refactor).

**The term** (`v2PushValue`, `ai-v2.js`; weights `w.pushAway`, `w.pushFall`, `w.pushZone`): where `pushPath` would put the target, × the
chance the push happens (`v2Value`: the save fails, × the hit for a rider on an attack; `v2Control`: the save fails), × `control`, × (1 − the
chance the hit drops it):
- *away*: a melee creature that stood in reach of one of ours and lands out of reach of all of them: a turn's walk back, its DPR × `pushAway`
  (0.5, the old term's figure; since December 2026, when it cannot stand up and walk back in one move, each turn it Dashes is its DPR × `pushTurns`:
  "Monsters that do weirder things", 4);
- *fall*: a drop of 10 ft or more: the fall's average dice (capped by what it has left) as damage (× its threat, like any damage), and a round
  of Prone (`effectValue` × `ctlRound`), × `pushFall`;
- *zone*: it lands in a damage zone of ours it is not already in: one zone hit (`expected` of the zone's spell from its caster), × `pushZone`.

A push with no save (a hit's push, Repelling Blast, the Push mastery) keeps the old term.

### Results (target value)

Full table, 768 rows, open / learn / blind, 200 runs, same seeds (`runs/target-value/`, `compare.js`; "beyond 2 SE": with 768 rows about 17
would be by chance):

| commit | rows moved | mean (party win) | beyond 2 SE |
|---|---|---|---|
| step 1, the kit reading (against `main`) | 259 | +0.01 | 8 (above) |
| step 2, drawing fire, first form | 379 | +0.60 | 14: the all-martial party's three-fight day open −15 and Duelists open −10; RC3 +12.5, DUMB 5 +19 to +24 |
| step 3, Parry | 42 | +0.04 | 0 |
| step 4, the save push | 73 | 0.00 | 0 |
| step 2 reworked (`drawHard` 1) against step 4 | 366 | −0.60 | 13: the first form's rows coming back (three-fight day +12.5, DUMB 5 and RC3 back to their step-1 rows) |
| **the branch against `main`** | 293 | **+0.05** | 10 |

The branch's ten: BAN10 in every mode (+4 to +5) and C-Caster monster open (+8.5), both written up under step 1 (ordinary monsters reading
the kit spend fire on the Wizard and on the healers); the default party's hard day in blind (−5.5 twice, the Mixed and C-Default copies of one
scenario) and H4 learn (−10): stronger monsters, the side the job is about (cunning goblins, bugbears and bandits reading the kit). No party-AI
row is worse beyond 2 SE from a party-side change.

**Watchlist** (boss rows, branch against `main`): BOSS dragon (the lair dragon), lich, brute and tyrant identical in every mode (the boss
tier keeps kDprOpen and the Parry and push changes don't reach them); the Osric escort −1.5 / +1.0 / +0.5, Malenia +2.5 / +3.5 / +2.5
(Parry and Thunderwave), Fiorenzo −1.0 / +5.5 / +3.5 (all under 1.5 SE); FIO, PASQ and ELIA rows under 1.5 SE.

**Tests and run time.** `npm test` 1115 → 1126 checks. `main` against the branch, alternating on an idle machine: `npm test` 147 / 159 s
against 148 / 166 s; `tests/play-hash.js` 15.1 against 15.7 s; a day without a replay 234.5 / 234.5 against 253.8 / 252.4 ms (default party,
hard day: +8 %, the kit reading and the draw are read on every square) and 186 / 185 against 194 / 195 ms (four casters: +5 %).

**Left for later** (docs/ai-roadmap.md): the Tacitus case (a term that values what an extra body in an enemy's reach does to its target
choice, not the even-split draw); concentration and slots held by a creature as a reason to protect or to hit it (the BAN10 cause); the
kit's heal weight is a compromise between the undead (wants more) and the 2014 Mages (want less); a push that takes a foe off a ledge or
into a zone is valued, but no harness scenario has ledges, so it is checked by tests only.

## Target value 2: what a creature holds (November 2026)

Branch `target-value-2`, the follow-up the target-value job left: concentration and spell slots held by a creature as a reason for ordinary
monsters to hit it (BAN10), and the Tacitus case again. Harness scripts in `runs/target-value-2/` (not committed; the table and hash scripts
are `runs/target-value/`'s).

### What BAN10 is (diagnosis, before any code)

`runs/target-value-2/probe-ban10.js`: BAN10's 'none' arm (Fighter, Barbarian, Wizard, Cleric with a spare 4th-level slot; goblins / ogres /
Air Elemental + Hill Giant, **no short rest** between the fights), party open, 200 days, `main`; the goblins (the day's one cunning group)
reading the sheet (`dprSeen` 0) against the kit:

| goblins read | goblin posture, fight 1 | fight 1 damage on | Cleric downed, fight 3 | Wizard downed, fight 3 | heals, fight 3 | fight 3 won |
|---|---|---|---|---|---|---|
| the sheet | `focus:Cleric` (3033 of 3047) | Cleric 15.0, Wizard 0.0 | 30 % | 34 % | 37 | 188 / 200 |
| the kit | `focus:Wizard` (2947 of 2996) | Cleric 0.1, Wizard 21.4 | 10 % | 49 % | 54 | 196 / 200 |

The Cleric does not concentrate in fight 1 (no goblin turn sees her concentrating), so fight 1's choice is not about a spell held now. It is
about the day: with no rest, the 15 points on the Cleric are still missing in fight 3, where she is the one who holds Spirit Guardians
(broken 0.34 times a day against 0.23) and heals the others; she goes down three times as often and heals a third less. Points on the Wizard
cost the party less, because she heals them. Nothing a monster reads prices this: the kit reading is for the next three rounds, and on every
reading of this fight alone the Wizard (Fireball, 32 HP) is the better target per hit point.

### The term (`kHeld`, `knowledge.js`; weights `w.heldSlot`, `w.heldConc`)

What `t` holds that its side loses with it, in damage points, read by the kit reader only (open mode, `dprSeenBy` and `w.dprKit`: ordinary
monsters; 0 for the party, the boss tier and every other mode, so learn and blind are untouched):
- *its slots kept for later*: its spell slot levels left × `heldSlot`, × the share kept for the fights after this one, F / (1 + F)
  (F = `leftFor`, the fights still to come), × `kitHeal` when its kit heals others (a heal slot undoes our damage, as the kit reading counts
  it). The kit reading already counts this fight's share; one fight alone has no stock (F = 0).
- *its concentration*: `concValue` (what the spell it holds does to us and for its side) × `heldConc`.

Read by the posture's pick of their caster or healer (`v2Posture`): (`kDpr` + 1 + `kHeld` / rounds) / `kHp`, rounds the fight's estimated
length (`ctx.rounds`): dropping it takes its damage for the rest of the fight and what it holds once.

**Calibration** (BAN10 'none', party open, 200 days, same seeds; the probe sets the monsters' weights): `heldSlot` 0 / 0.5 keep the goblins
on the Wizard (party 98.0 %); `heldSlot` 1 (a slot level at pacing's own price, 8 points; **chosen**) and 1.5 put them on the Cleric and
replay the sheet's day exactly (94.0 %, `focus:Cleric` 3033 of 3047). The Cleric holds 288 points, the Wizard 85; per hit point, over the
goblins' 8-round estimate, (18.6 + 36) / 39 against (28 + 10.7) / 37. `heldConc` stays 0 in step 1.

**Results, step 1** (full table against `main`, 768 rows, open / learn / blind, 200 runs, same seeds): 83 rows moved, mean −0.13 for the
party (monsters stronger), 9 beyond 2 SE (about 17 by chance), 7 of them monsters stronger:
- *BAN10, every mode and arm* (−4 to −4.5): the regression is undone (open 98 → 94, learn 99 → 94.5, blind 97 → 92.5 / 93).
- *H5 Arcane Trickster, Fighter, Cleric* (goblins + Bandit Captain / ogres / Troll + ogres): open −10, learn −15 (3.1 SE); at 600 runs, learn
  45.8 → 37.2 (3 SE): real. The Cleric is the party's one healer, with two fights to come; the goblins now shoot her, as in BAN10. H4 (Eldritch
  Knight) moves the same way, −6 (1.2 SE).
- *the default party's hard day, blind* (+5.5 in the Mixed and C-Default copies, 2.1 SE): at 600 runs 91.8 → 92.7, noise.
The boss and tier hash set is identical (199 lines): the boss tier and the forced arms read nothing held. Play hashes: default 30 / 48 lines,
open 30, learn 18 (fixture regenerated), blind 21, PREFIGHT=0 27 (every day with cunning monsters and casters on the party).

**Step 2: concentration in the pick** (`heldConc` 1, `concValue` in the same points as `v2Value`'s break term, `w.conc` 1). Against step 1:
19 rows moved, none by more than 4 points, none beyond 2 SE, mean −0.01; play hashes 1 / 48 lines in default, open and PREFIGHT=0, learn,
blind and the boss / tier set identical. Nearly inert, as the probe said: a held Spirit Guardians that catches none of them is worth 3
points to the readers, ÷ the fight's rounds; the pick moves only for a spell that holds one of them (Hold Person, Banishment). Kept: it is
the term the job asked for, in the one currency, and it costs nothing.

### Drawing fire again (Tacitus; measured, nothing changed)

`runs/target-value-2/probe-rc3.js`: RC3 (Tacitus, Fighter, Cleric vs 2 Gladiators), party learning, 400 runs, `main`, Tacitus as he is
against Tacitus without his Shortbow and thrown daggers:

| Tacitus | party win | his swings melee / ranged | Gladiator swings on Tacitus / Fighter / Cleric | taken: Tacitus / Fighter / Cleric / all | dealt: Cleric / all |
|---|---|---|---|---|---|
| as he is | 64.8 % | 1.2 / 4.5 | 6.6 / 10.8 / 8.4 | 37 / 60 / 47 / 144 | 44 / 214 |
| melee only | 74.5 % | 4.1 / 0 | 19.9 / 7.6 / 4.5 | 122 / 45 / 24 / 191 | 64 / 220 |

In melee the party takes 47 *more* damage, and wins 10 points more: the Gladiators put 20 of their 32 swings on Tacitus (they pick him), the
Cleric takes half as much and deals half as much again, and her heals keep him standing. So the even-split draw cannot see it (it is about the
total a square takes off the others, and here the total goes up); the gain is *which* of us the enemy picks, and what that creature's hit
points are worth to our side (the Cleric's more than the Rogue's, the same lesson as BAN10, on the party's side). A term for it needs the
enemy's target choice predicted (its posture's pick read from its side), close to the lookahead rule 3 forbids, and an own-side worth per hit
point; a variant of the draw weighted by the allies' held slots is inert here (one fight: no slots kept; the Cleric's concentration ~24
points over 38 HP gives a draw of about 1 point a Gladiator against Tacitus's own risk of about 5). Left on the backlog with this evidence.

### Results (target value 2)

The branch against `main` (768 rows, open / learn / blind, 200 runs, same seeds): 83 rows moved, mean −0.13 for the party, 11 beyond 2 SE
(about 17 by chance), 9 with the monsters stronger, the side the job is about: BAN10 in every mode (the regression undone), H5 (learn −8.6
at 600 runs), the default party's hard day in learn (Mixed and C-Default copies, −5.5; at 600 runs 94.8 → 91.2, 2.4 SE: the cunning
goblins, bugbears and bandits on the Cleric and the Bard with two fights to come). The two with the monsters weaker are the same hard day in
blind (+5.5, noise at 600 runs). Boss rows and the BOSS / TIER hash set are identical (the boss tier reads kDprOpen, nothing held); FIO, PASQ,
ELIA and STYLE rows unchanged.

**Tests and run time.** `npm test` 1149 → 1154 checks (the "Target value 2" section). `main` against the branch on an idle machine:
`tests/run.js` 140.7 against 139.5 s (a first pair, 179 / 153 s, ran while the machine was still busy); `tests/play-hash.js` 12.5 against
12.3 s; a day 207.7 against 203.8 ms (default party, hard day) and 159.7 against 155.2 ms (four casters). No cost: the term is read only in
the posture's key pick.

**Left for later:** the Tacitus case (above); the party has no own-side worth per hit point (the Cleric's HP worth more than the Rogue's),
which both BAN10 and RC3 point at; `kHeld` reads open mode only, so learn and blind monsters (and the party) still see no held slots.

## The v2 custom mechanics in the scoring (November 2026)

Branch `vocab2-ai`; plan `runs/vocab2-ai/PLAN.md`, report `runs/vocab2-ai/REPORT.md`. The vocab2 job (`docs/custom-mechanics.md` C) gave the
trait vocabulary phases, auras, retaliation, marks, interposing, movement triggers, absorption, conditional recharges, target effects and
distance conditions, and left v2 neutral to all of them. This job prices them, each as a term in v2Value points with a weight in
`AI_BASE.vocab` (0 turns a term off; every weight 0 is the old play, the "off" arm of the harness).

**Who reads what (rule 4).** `kTraits(u, t, when)` (`knowledge.js`) is the list of t's compiled traits for one trigger that u's side knows:
its own side's and, in open mode, all of them; in blind mode the ones it has *seen fire this fight* (`t.tSeen`, set by `learnTrait` when
`traitRun` fires one); in learn mode those and the ones seen on that kind of creature earlier in the day (`kind().traits`). "Seen" means the
trait did something the table sees: damage, healing (an absorbed hit is announced), a stop, a redirect, a mark, a condition, a push, a form
(flag), a recharge, advantage or disadvantage. A bare `+N` to a roll (Kindled Ward) is never seen, so blind and learn never read it (learn
still meets it in the saves it records). Nothing in the blind priors changed. Marks a foe left on our creatures are announced in the log,
so our side reads them in every mode (they are on its own creatures).

**Gates.** Each term starts from `t.traits` (null for a creature with no traits), `this.tNear` (null when nobody on the board holds an
aura, guard or movement trait) or `u.traits`, so a fight with no trait holder plays exactly as before: the play hashes do not move.

The terms, one section each below as they land:
- absorption (C7): `expected` drops the share a known `absorb` takes and `reduce` per hit; the HP given back is a cost (`vocab.absorb`)
- retaliation (C3): per square, the hits it expects to land × the known retaliation's damage to itself (`vocab.retaliate`)
- phases (C1): a known unspent revive makes a kill a phase change (`vocab.revive`)
- movement (C6): a walk into a known `foeEnters` stop prices the square it would stop on (`vocab.enter`, `vocab.enterDmg`); a charge is not priced (no statblock has one)
- interposing (C5): the hit a known guard takes moves value from the target to the guard (`vocab.guard`); a guard stands by allies about to be hit (`vocab.guardPos`)
- auras (C2): rolls from inside a known `nearAttack` aura (`vocab.roll`), a `nearTurnStart` damage aura as incoming damage (`vocab.auraDmg`), a known `nearSave` bonus in the save estimate (`vocab.auraSave`), the holder keeping allies in reach (`vocab.auraAlly`)
- marks (C4): hitting toward a known `marked` threshold (`vocab.mark`), the holder worth more while our creatures carry its marks (`vocab.markBreak`)
- target effects (C9): an on-hit damage (`vocab.hitDmg`), condition or push (`vocab.hitFx`, measured worse: 0) on the other creature
- distance (C10): a `beforeAction` advantage behind a distance word, read at each square (`vocab.dist`, through `vocab.roll`)

Which words now count as planned for in the Forge (`TRAIT_DO[..].ai`, `traitAiWords`): `damage`, `disadvantage`, `mark`, `unmark`, `redirect`,
`stop`, `absorb`, `reduce`. Left as simulated only: `heal` (the revive term is off), `condition` and `push` (priced only as a mark payoff),
`advantage` and `bonus` (also on `onSave`, which nothing prices), `recharge`, and the phase words.
- conditional recharges (C8): **not scored**. No tier holds a recharge ability back (`boss.recharge` is 0 everywhere, "Boss tuning"), so a breath that
  comes back sooner changes no choice, and "on a critical hit" cannot be planned without lookahead.

Harness: `node tests/ai-compare.js 200 '^VOC'` (arms on / off / party / foes; `VOC_ARMS`, `TIER_MODES`).

### Absorption (C7; `kAbsorb`, `vocab.absorb`, `vocab.absorbAlly`)
`kAbsorb(u, a, t)` reads t's known `beforeDamaged` traits for one instance of a (conditions as things stand, the attacker u): `reduce` adds up,
`absorb` takes the share its `dmgType` names (`tTypeShare`, now in `base.js`: a mix "slashing + fire" half, a chosen "fire / cold" none).
`expected(u, a, t, out)` takes `reduce` off the raw damage, then leaves the absorbed share out of what meets resistances, and puts the HP it
would give back in `out.feed`. `v2Value` charges that feed as much as the same damage on t would have been worth, `feed × (1 + tDpr /
dprScale) × w.damage × vocab.absorb`, so a Fire Bolt on Fire Absorption is worth less than nothing. An area counts each creature's feed below
its floor of 0 (`pl.feed`; without it, an area's worth on a creature is never below 0). Its own side: `friendPenalty` prices an absorbing ally
caught in its area as a heal of what it is missing (`w.heal`, `w.healLow` as `v2AllyValue` does, × `vocab.absorbAlly`).
In learn and blind mode the first fire hit is still thrown (the party has not seen the trait yet); the announced absorption then makes it known
(blind for the fight, learn for the day), which is the "an absorbed hit teaches nothing" note of the vocab2 report answered.

### Retaliation (C3; `v2Retal`, `vocab.retaliate`)
`v2Retal(u, a, t, d)` (`ai-v2.js`): the damage u expects back from t's known `onDamaged` traits that aim `damage` at the other creature, for one
use of a on t from d ft. Each trait's conditions are read as the attacker u with action a (`attack`, `melee`, `ranged`, `dmgType`), `within`
against d (the square it would attack from, so a reach weapon at 10 ft or a bow escapes Fire Form). The damage is its own: its own
resistances (`damageMultFor`) and its own save (`v2OwnFail`, `v2TraitDmg`). An attack roll's hits: `hitChance × swings` instances, or the
chance any hit lands for a reaction or a once-limited trait; any other damage is one instance. In `offAt` the option's value on t loses
`(E × safety + dropCost(E)) × vocab.retaliate`: damage taken on that square, as the risk of the square is priced, so a mindless creature
(risk 0) still swings into it. It does not price staying next to it (only hitting it sets it off).

### Phases (C1; `kRevive`, `vocab.revive`, `vocab.reviveHp`: built, **off**)
`kRevive(u, t)`: the hit points t gets back at 0 from a known, unused `afterDamaged` trait on `hpBelow: 0` that heals it (Undying Core: 95;
Goddess of Rot: 200). Blind never knows one before it fires, and then it is spent (once a day); learn knows it in a later fight against the same
kind; open always. Two terms: `revive` scales the kill term down (dropping it is a change of form, not the end of its turns), `reviveHp` adds the
HP back to the fight's length (`ctx.rounds`, which paces slots). Measured at 200 runs, open: VOC phase 21.5 % with both off, 18.0 with the kill
term alone, 18.5 with the length alone, 17.5 with both at 0.5 / 1; VOC warden 98.5 → 94.5 % with both on. Both make the party worse (the kill
term sends it to the goblins first: the Warden then gets Lone Furnace's advantage, and the giants keep swinging while the party mops up), so
both weights are 0 and the party plays a revive as before. A sound price needs what the second life does on the turn it comes (Core Blast at
once, Scarlet Aeonia), a forecast of that turn: lookahead.

### Movement triggers (C6; `vocab.enter`, `vocab.enterDmg`)
At the start of its turn (`v2TurnInner`), for each foe holding a known `foeEnters` trait whose reach (`within`) u is outside of, whose `once`
is free and whose other conditions hold for u: the chance a step in stops it (`stop`: 1, or its own save `v2OwnFail`; a condition that ends a
walk, `WALK_ENDS`) and the damage it takes coming in (`v2TraitDmg`). An action option on a square inside that reach, reached by a walk, pays
the damage (`× safety`, the drop it risks, × `enterDmg`) and, when the walk goes on past the first square inside, the chance it is stopped there
× what the square's option beats the best option from that first square by (`offAt` there, cached) × `enter`. So a melee creature 35 ft from
an Ogre that halts anything coming within 10 ft throws its handaxe from outside the reach instead of ending its walk 10 ft short (test).
Not priced: a walk that only passes through the reach to a square outside it, Dodge and Dash walks, and a holder's charge (`onHit` + `moved`):
no fixture or statblock pattern gives a creature one, so there is nothing to measure it on.

### Interposing (C5; `v2Guards`, `v2GuardAdj`, `v2GuardSpots`, `vocab.guard`, `vocab.guardPos`)
The attacker: `v2Guards(u, a, t)` finds the first known guard of t (an `allyDamaged` trait with `redirect` on t's side whose conditions hold,
reaction ready) for an attack-roll option, and the share of the option's expected damage it would take: a reaction (or once-limited) guard the
first hit only, `share × P(any hit) / expected hits`; otherwise every hit's share. `v2GuardAdj` (on each target cell in `v2TurnInner`) leaves
t `1 − frac` of its value and adds that damage on the guard, priced as damage on the guard is (`min(moved, its HP) × (1 + its DPR / dprScale)
× w.damage`), × `vocab.guard`. So a guarded goblin is no longer a cheap kill, and hitting through it is worth what it does to the Warden.
The guard: `v2GuardSpots` lists its allies with the damage heading for each next round (`v2Pressure`, at most its HP, × the redirected share
× `guardPos`); a square within reach of one is worth the best of them (one reaction a round), taken off the square's cost beside drawing fire.
VOC guard (3 Hill Giants with Shield the Forge + 6 goblins), 100 runs: redirects 1.5 → 2.7 a fight with the giants reading it; party win
44 → 38 % open, 55 → 50 % blind with only the monsters reading it (guardPos 0.25 / 0.5 / 1 within noise of each other). The party side alone
moved nothing (44 / 56 % against 44 / 55 % off).

### Auras (C2; `kAuraSave`, `v2RollAt`, `v2AuraSpots`/`v2AuraAt`, `vocab.auraSave`, `vocab.roll`, `vocab.auraDmg`, `vocab.auraAlly`)
Only aura traits whose conditions are about where creatures stand and how the holder is (`AURA_IF`: within, ally, foe, canAct, hpBelow, flag,
noFlag and the distance words) are read; anything that needs the roll's source or target is left to the rules.
- Saves (`nearSave`): `kAuraSave(u, t)` sums the known auras on t's saves as the creatures stand now; `kSave` adds the bonus × `auraSave` and
  `kAdv` the advantage or disadvantage. So the party counts Kindled Ward on a goblin beside the Warden (open, test). A bare `+N` never fires
  visibly (`learnTrait`), so blind and learn never count Kindled Ward: the table can't see it.
- Attack rolls (`nearAttack`): `v2RollAt(u, x, y)` is the `{ adv, dis, bonus }` u's attacks get from the square it would stand on (both sides'
  holders, `within` measured from that square); `hitChance` takes it as `mod`, and the option on that square is scaled by the hit chance it gives
  over the plain one (`roll`). A Fighter planning a swing from inside a Smoke Veil plans with disadvantage (test).
- Damage (`nearTurnStart`, `damage` to the other creature): each known one is an aura in `v2Danger` (its damage × `auraDmg` on every square in
  reach), so squares inside a Searing Heat cost what it deals (test).
- The holder's help to its allies (`auraAlly`): a square is worth, for each ally in reach, its DPR × what the help adds (advantage `react.ally`,
  `+N` N / 20 over `react.hitP`). Measured at 100 runs, VOC aura (4 Hobgoblin Captains + 4 Guards): party win 43 → 50 % open and 69 → 76 % learn
  with it on (the captains huddle back with the guards instead of pressing in), so `auraAlly` is **0**.
- VOC hot (6 Ogres with Searing Heat 3d6 within 10 ft), 100 runs: party win open 92 % on / 93 % off, blind 88 / 86 %: within noise (the
  Ogres walk into reach anyway, and the melee party has to stand there to hit them). `roll` alone on VOC aura moved nothing beyond noise.
  The terms stay on (1) for the saves, rolls and damage: they are correct prices that cost nothing when no such trait exists (hashes identical).

### Target effects (C9; `v2HitFx`, `v2FxValue`, `vocab.hitFx`, `vocab.proneExpose`)
The holder of an `onHit` trait that acts on the creature it hits (vocab2 `damage`, `condition`, `push` to the other creature; the old
`extraDamage` is already in `expected`): in `v2Value`, an attack-roll option on t adds, per such trait, how often it fires this use × what one
firing is worth × (1 − the kill chance) × `hitFx`. How often: every hit (`p × n`), once a turn (`once`: the chance any lands), on the k-th hit
(`nthHit`: the chance of at least k hits), on a critical hit (5 % a swing). Conditions read when the hit lands (`nthHit`, `ownTurn`, `crit`,
`marked`) are priced so; the rest are read as things stand (`tCond`). One firing (`v2FxValue`), each behind its own save (`kSave`, `kAdv`):
damage at the damage price (`kMult`, capped at its HP, × its threat); a condition at the riders' price (`effectValue` × `ctlRound` +
`v2Expose`), nothing when t has it already; Prone (worth 0 to `effectValue`) as its attacks at disadvantage until it stands plus
`proneExpose` × the advantage our attackers get (`v2Expose` of an advantage-giving condition: half, since only melee gains it); a push at
`v2PushValue` (where it lands). `onDamaged` conditions or pushes on an attacker are not priced (no fixture has one).
Damage (`hitDmg`) counts toward the kill and is not cut by it; a condition or push (`hitFx`) is × (1 − the kill chance).
Measured, 200 runs, monsters reading it: VOC sear (3 Hill Giants, a hit adds 2d8 fire, Con half) party win 19.5 → 20 % open, 24.5 → 24.5 %
learn (neutral; `hitDmg` **1**). VOC trip (3 Hill Giants, a hit knocks prone, Str DC 14) 65 → 73.5 % open, 58.5 → 63 % learn with `hitFx` 1,
and the same direction at every weight tried (0.01: 66, 0.2: 68; `proneExpose` 0 or 1, the kill factor dropped: within a point of 73.5).
Cause, from the seeds that flip: in a close call between finishing a nearly dropped Barbarian (Reckless, so tripping adds nothing on him) and a
fresh foe it can knock down, the few points the trip adds send the giant to the fresh one; the Barbarian keeps swinging and the fight turns.
The finishing margin is thin in the base scoring; this term only exposes it. So `hitFx` is **0** and the creature plays its trips as before.

### Marks and stacks (C4; `v2MarkFire`, `v2MarkMore`, `v2MarkThreat`, `vocab.mark`, `vocab.markBreak`)
The holder: an `onHit` trait behind `marked: { name, min }` fires on the hit after the marks it left on t reach min. With m marks now and `per`
marks a hit (`v2MarkMore`: its own unconditional `mark` words of that name), k = ⌈(min − m) / per⌉ hits come first, so this use sets it off
with the chance of at least k + 1 hits; that × what it does (`v2FxValue`; a condition × (1 − the kill chance)) × `mark`, in `v2Value`. So a
giant two swings into the Cinder Brand is drawn to the foe already carrying a mark (test). This is the one place the trip price is on (`mark`
is its own weight): it fires on a foe the giant has been hitting anyway, so it does not pull it off a kill.
The marked side: `v2MarkThreat(u, t)` is what t's known payoffs (`kTraits`: blind and learn only once one has gone off) would do to our
creatures one hit from it (marks + `per` ≥ min): its damage (`v2TraitDmg`, at most their HP) and a condition (Prone: t's DPR × `proneExpose`,
what its advantage gives it; others at the riders' price), × our own save. `v2Value` adds it × the kill chance × `markBreak`. The vocabulary
gives the marked side no way to clear marks, so breaking them is dropping the holder; stepping out of its reach is the ordinary danger term.
Measured, 200 runs (weights 0 → 1): VOC mark (3 Hill Giants with the Brand vs four martials) party win open 64 → 65 %, learn 58 → 56.5 %;
VOC warden open 97 → 97 %, learn 78 → 78.5 %; Brand prones 0.70 → 0.72 a fight. Neutral; both stay on (1).

### Distance conditions (C10; `v2OwnRoll`, `v2RollAt`, `vocab.dist`)
A creature's own `beforeAction` advantage behind a distance word (`allyWithin`, `noAllyWithin`, `foeWithin`, `noFoeWithin`) and otherwise only
words about how it is (`hpBelow`, `flag`, `noFlag`, `canAct`; so it holds for any of its attacks) is read in `v2RollAt` on the square it would
attack from, the distances measured from that square, and scales the option like an aura (`hitRatio`, × `roll`), × `dist`. So the Warden
values squares 30 ft clear of its goblins for Lone Furnace (test). Not priced: its allies keeping away from it (theirs to choose; an ally
term would be lookahead on its turn) and the other side's reading of it (the party can't move the holder's allies, only kill them).
Measured, 200 runs, `dist` 0 → 1: VOC warden party win open 97 → 97.5 %, learn 78.5 → 77 %, blind 95 → 93.5 %, the Warden's attacks with
advantage 2.6 → 3.4 a fight; VOC lone open 96 → 96 %, learn 97.5 → 96 %, blind 96.5 → 97 %, attacks with advantage 7.0 → 8.0. The trait is
used more, the win rates are within noise; on (1).

## Magic items (November 2026)

Branch `magic-items`; report `runs/magic-items/REPORT.md`. The sheet reader reads the magic items on a character sheet and turns each one it
has rules for into what the engine already plays: numbers on the creature (AC, saves, spell attack and DC), damage types (resistance,
immunity), a passive (Magic Resistance's advantage), a damage rider on a weapon attack, or an action drawing on a pool of uses (potions,
scrolls, wand and staff charges). So an item is data, the day export carries its real effect, and AI v2 scores and paces it like any other
action (`v2Pace` prices a pool by `ext.resource`). One new AI term: a self-buff's resistance to a non-physical type (a Potion of Fire
Resistance) is worth the foes' known share of damage of that type (`kTypeShare`, weights `w.resistTyped`, `w.resistUnknown`); before, it was
read like Rage's physical resistance. The AI already reads every other effect (the harness rows say what it does with them).

**Where.** `js/sheet-reader.js`, section "magic items": `ITEMS` (the catalog: a name pattern, attunement, what it does), `itemsOf` (which of the
sheet's items are active: equipped, attuned), `applyItems(c, items, ctx)` (writes them onto the built creature; also on `SheetReader`, so the
harness and later a Forge panel can give an item to any party member). `build` calls it after the spells. Every facts reader gives a list
`items: [{ name, qty, equipped, attuned }]` (D&D Beyond `inventory` with `isAttuned`/`equipped`, Foundry `system.attuned`/`equipped`, text: the
inventory rows and fields, "Magic items: …" / "Attuned: …" lines, the names under a "MAGIC ITEM ATTUNEMENT" heading, "(attuned)").

**Attunement (2024).** At most three items that need attunement work. Those the sheet marks attuned go first, then the unmarked ones in the
sheet's order; one the sheet marks *not* attuned, or the fourth, works not (a note says so). An item whose attunement names classes
("by a spellcaster", "by a warlock") needs one. A worn item (cloak, ring, bracers) must be equipped where the sheet says (D&D Beyond,
Foundry); a consumable needs not.

**Counted once.** A bonus the sheet's own numbers already hold is not added again: `ctx.counted` says which (`ac`, `saves` per ability,
`dc`, `atk`). D&D Beyond: AC (its modifiers include the items'); Foundry: AC only when set flat; text and the Claude facts: AC when stated,
a save when stated, the spell DC and attack when stated. A +N weapon or armor is always in the sheet's numbers already: only its being
magical is new (`ext.magical`, which beats "nonmagical" resistance).

**The catalog (first set).**
| Item | Effect |
|---|---|
| Cloak / Ring of Protection (A) | +1 AC, +1 every save |
| Stone of Good Luck, Luckstone (A) | +1 every save |
| Bracers of Defense (A) | +2 AC with no armor and no shield |
| Ring / Armor of Resistance (A), Brooch of Shielding (A, force), Staff of Fire (fire) | resistance (`ext.resist`) |
| Periapt of Proof against Poison | poison immunity (`ext.immune`) |
| Mantle of Spell Resistance (A) | a passive "Saves with Advantage" against magic (`ext.vsMagic`; the engine reads spells and magic effects, the item says spells) |
| Rod of the Pact Keeper +N (A, warlock), Amulet of the Devout +N (A, cleric/paladin) | +N spell attack and DC on the spellbook |
| Wand of the War Mage +N (A, spellcaster) | +N spell attack |
| a weapon named +N or a named magic weapon | `ext.magical` on its attack |
| Flame Tongue (A) | +2d6 fire on its attack (assumed lit: the bonus action to light it is not spent) |
| Frost Brand (A) | +1d6 cold on its attack, fire resistance |
| Potions of Healing (four kinds) | a bonus-action heal, one use each (as before) |
| Potion of Heroism | a bonus-action self-buff, +1d4 to attacks and saves (Bless); its 10 temp HP are not given |
| Potion of Resistance (type), of Invulnerability | a bonus-action self-buff: resistance to the type / to all damage |
| Spell Scroll (spell) | one cast of a spell the spell data knows, the scroll's DC and attack by level (13/+5 up to level 2, 15/+7, 17/+9, 18/+10, 19/+11), for a creature with a spellcasting class; Shield keeps its reaction |
| Wand of Magic Missiles (7) | Magic Missile, 1 charge |
| Wand of Web, of Fireballs, of Lightning Bolts (A, spellcaster; 7, DC 15) | the spell at its own level, 1 charge |
| Staff of Fire (A, druid/sorcerer/warlock/wizard; 10) | Burning Hands 1, Fireball 3 charges, the wielder's DC |
| Staff of Healing (A, bard/cleric/druid; 10) | Cure Wounds 1, Mass Cure Wounds 5 charges, the wielder's modifier |

A charge pool is `ext.resources[item name]` with `reset: 'lr'` (the day is one day: a wand's dawn regain never comes). An item spell is an
ordinary action with `ext.innateSpell` (so Counterspell sees it), `ext.innateLevel`, `ext.item` (its item) and, for a concentration spell,
`ext.itemSpell = { level, conc: true }`: **the one engine rule added**: `spend` starts concentration for it like a spellbook spell
(gated on `ext.itemSpell`, so nothing else moves). Not modelled yet (notes say so): Potions of Giant Strength and Fire Breath, a wand's charges
coming back, the class-list check on scrolls; any other magic item is listed in the notes as "no fight rules". (The first job also left out
Potion of Speed, the Necklace of Fireballs, slayer weapons, Boots of Speed, extra charges for a higher level and Wall of Fire from the staff:
all built since, "Magic items 2" below.)

Harness: `node tests/ai-compare.js 200 '^ITEM'` (the same party with and without items, on the same seeds).

**Results** (200 seeded runs per row, run on the owner's PC; output `runs/magic-items/item-200.txt`). Arms: *none* (the party without its
items), *items* (with them), *flat* (with them, `w.resistTyped` 0: a typed resistance read the old flat way). Win = won every fight, ± SE.

| Scenario | Mode | none | items | flat |
|---|---|---|---|---|
| ITEM1 a day: goblins / ogres / Young Green Dragon | open | 79.5 ± 2.9 % | **96.0 ± 1.4 %** | 96.0 ± 1.4 % |
| | learn | 84.5 ± 2.6 % | **93.5 ± 1.7 %** | 93.5 ± 1.7 % |
| | blind | 77.0 ± 3.0 % | **93.5 ± 1.7 %** | 93.5 ± 1.7 % |
| ITEM2 a fire foe: a Chimera and 2 Ogres | open / learn / blind | 100 % | 100 % | 100 % |
| ITEM3 no fire: 4 Ogres | open / learn / blind | 100 % | 100 % | 100 % |
| ITEM4 the hard day (`hard-day.json`) | open | 58.5 ± 3.5 % | **89.0 ± 2.2 %** | 88.0 ± 2.3 % |
| | learn | 43.5 ± 3.5 % | **86.5 ± 2.4 %** | 85.0 ± 2.5 % |
| | blind | 36.5 ± 3.4 % | **87.5 ± 2.3 %** | 88.0 ± 2.3 % |

ITEM2 and ITEM3 are always won; with items the party takes less damage there (ITEM2 63 → 45 open, 67 → 48 learn, 71 → 53 blind; ITEM3
29 → 23, 32 → 25, 37 → 27) and ends a round sooner.

The typed-resistance term, read in the "resist" column (resistance potions drunk per day), fire foe (ITEM2) vs no fire (ITEM3):

| Mode | items: ITEM2 | items: ITEM3 | flat: ITEM2 | flat: ITEM3 |
|---|---|---|---|---|
| open | 1.86 | **0.00** | 2.22 | 2.27 |
| learn | 2.12 | 0.95 | 2.26 | 2.29 |
| blind | 1.84 | 1.86 | 1.99 | 2.01 |

With the term the party drinks fire resistance against the Chimera and not against Ogres when it knows (open), half as often when it has
to learn the foes' damage types (learn: what the kind was seen to deal today), and no differently in blind (nothing is seen before the first
drink, so `w.resistUnknown` decides); flat drinks the same everywhere. Also ITEM1 open: 0 drinks with the term vs 2.67 flat (the dragon
breathes poison). Damage taken is the same with and without the term (ITEM2 45 / 48 / 53 vs 45 / 48 / 52) and no win rate moves beyond 1 SE:
the term saves potions and bonus actions, it does not change who wins these fights. An earlier smaller check in the cloud (20 runs, open)
gave 19 of 20 drinks against the Chimera and 0 of 20 against Ogres.

## Sevrin Vauquelin: d20 fields, roll replacement, lair actions (November 2026)

The rules are in `docs/custom-mechanics.md` D (d20 fields, roll replacement, concentration on features, references, hops, ending a spell,
lair actions at initiative 20 and the lair toggle). The rules engine is not AI; this section is what v2 does with them. Every term is a
weight in `AI_BASE.rolls` and is read only for an option that has the new data, so no other creature moves.

**One currency.** A d20 field changes what natural 1s and 20s do. For one creature c in it and a round of its attack rolls, with p its hit
chance and HR its damage per round if every roll hit (DPR ÷ p): a 1 that counts as 10 becomes a hit when 10 + bonus ≥ AC (h10 = 1 when p ≥ 0.55),
a 20 that counts as 10 loses its critical hit (worth `rolls.crit` × HR more than a hit) and is a hit only if h10:
Δ = HR / 20 × (m1 × h10 + m20 × (h10 − 1 − crit)). For its saves against the other side's DC (its bonus s): a 20 that counts as 10 now fails
when 10 + s < DC ≤ 20 + s, a 1 that counts as 10 now passes when 1 + s < DC ≤ 10 + s; a failed save costs its side what the other side's
save-based damage aimed at it is worth (half of it on a half-damage save). The field is worth, per round, the damage its own side gains minus
what the other side gains (`v2FieldValue`, `ai-v2.js`), for the creatures in it now, × its rounds (`ctx.rounds`, at most `w.buffRounds`, 1 for
`lasts: 'lair'`) × `w.concKeep` for concentration × `rolls.field`. Other-side facts come through `kDpr`, `kSave`, `kAc` and a new `kHitP`
(the foe's chance to hit one of ours: open reads its best attack; learn and blind assume `rolls.foeHit`).

**Precedent** (`rollEcho`): the chance the target fails × what its next attack roll being its last d20 (r0) does: its first swing's damage
(`kDpr` × `rolls.echoShare`) × (1 − s(r0) / p), s(r0) = 1 when r0 would hit (r0 = 20, or r0 ≥ 21 − 20p), 0 when not (r0 = 1). A target whose
last roll was high is worth less than nothing (the term, not a veto, keeps it off). The last d20 is public: it was rolled in the open.

**Stale Memory** (`endConc`): the chance it fails × `concValue` of what the target holds × `rolls.endConc`; nothing held, nothing gained.

**Feeblemind** (`noSpells`): a caster (`kCaster`) loses its spells: its DPR × `rolls.noSpells` a round, for the rounds it lasts.

**Slowed** (`speedMult` < 1 on a save effect): (1 − mult) × the melee foe's DPR × `rolls.slow`, the same rate the old speed term used (−15 ft
counted 0.25 of its DPR; halved speed is 0.5 × 0.5).

**A legendary hop** (`bossHop`, `ai-boss.js`): the incoming damage at its square (`danger.at`) less the best square it can land on, × the
share of the foes who act before its next turn, × the safety its profile gives it (`w.risk`) × `rolls.hop`. A hop that dodges nothing is worth
nothing, so a boss keeps the point.

Lair actions now come on initiative 20, so `bossBefore(u, null)` counts the foes after that point in the order (`this.lairIdx`). The bonus-action
teleport picks the best of its teleports (Misty Step and Rabbit Hop: the hop costs no slot).

### Results (Sevrin Vauquelin)

`node tests/ai-compare.js 200 '^SEV'`, Zaki's party (level 5) against Sevrin alone, both sides on the row's knowledge. Party win ± SE (lower = a
stronger Sevrin). *terms off*: every `AI_BASE.rolls` weight 0 on Sevrin (the field, Precedent, hop, lost-concentration and slow terms priced at
nothing); *plain*: no Regression Field, hops, Precedent or lair actions.

| mode | as written | no lair | terms off | plain |
|---|---|---|---|---|
| open | **60.5 ± 3.5** | 67.0 ± 3.3 | 70.5 ± 3.2 | 76.5 ± 3.0 |
| learn | **52.5 ± 3.5** | 63.5 ± 3.4 | 59.5 ± 3.5 | 68.5 ± 3.3 |
| blind | **43.5 ± 3.5** | 47.0 ± 3.5 | 45.0 ± 3.5 | 52.0 ± 3.5 |

Per fight as written: Regression Field goes up 0.3–1.2 times (more in open, where the field's value reads the party's real attack bonuses), 0.7–3.4
dice changed by a field, 3.1–3.4 lair actions, 8.5–9.6 Mind Slivers, about one bonus-action hop, 0.5–1.2 Counterspells. **Precedent is never
chosen**: two Mind Slivers (its price) are worth more than one replaced roll in these fights, by its own term (a target that just rolled a 2 is
worth about 11 points to Precedent against 29 a point for Mind Sliver); a legendary hop is almost never worth a point either. Both are rules that
work (tests/run.js) and terms that say no, as rule 2 wants. Stale Memory is rare (this party seldom concentrates when it would pay).

Elsewhere (BOSS and TIER at 200 runs, against `main`): the Mage and the Lich are stronger by having Counterspell (TIER casters open 66.5 → 52.0,
TIER day open cunning 78.0 → 66.5, BOSS lich open boss 44.5 → 40.5; the rest within about one SE); Osric is weaker (BOSS escort open boss 40.0 →
48.5 ± 3.5): his lair actions came at the top of round 1, before the party, and now come on initiative 20 as the statblock says. Checked by
putting the lair back at the top in a copy of this engine (40.0); neither the AI's lair reading (`bossBefore`) nor the lair-effect length moved it.
The Ember Tyrant and the Adult Red Dragon with a lair are within one SE.

## Boss kit self-care (November 2026)

Branch `boss-selfcare`; harness scripts in `runs/boss-selfcare/` (not committed). The question: a boss should look after itself with what
its statblock gives it (heals, defences, escapes), and how much it hangs back should follow its kit, not one constant. Written before the code.

**What the kits hold, and what happened to it (diagnosis, step 0).** `runs/boss-selfcare/kit.js` lists every boss's self-care as parsed;
`diag.js` plays a boss 60 times and counts what it does with it. Found:

| kit item | who has it | what the War Table did | cause | kind |
|---|---|---|---|---|
| Regeneration ("regains N hit points at the start of its turn") | Troll (SRD 2024 and 2014), Malenia | nothing: parsed as a slot-5 self heal, and no engine rule runs a passive heal (the passives run buffs, the auras skip heals) | engine gap | rules |
| Shield in "casts Counterspell or Shield in response to the spell's trigger" | the SRD Lich, the SRD Mage | Counterspell only: "shield in response to the spell's trigger" is not a spell name | parser: the menu reader takes the words after the last name as part of it | parser |
| a limited menu, "Protective Magic (3/Day): Counterspell or Shield", "Divine Aid (3/Day): Bless, …, Healing Word" | the SRD Mage, the Priest | each spell got its own 3 uses (6 or 12 in all) | parser: no shared pool for a menu | parser |
| a teleport as an action or a legendary action ("teleports up to N feet to an unoccupied space it can see") | the Ember Tyrant (action), the SRD Lich (Deathly Teleport, which also hurts every creature within 10 ft of the space it left) | dropped, "movement only" | the teleport pattern reads bonus actions only; v2 has no option to spend its action on a teleport | parser + v2 |
| Dimension Door (innate, 2/Day) | the SRD Lich | skipped (not in the spell data) | spell data | spell data |
| legendary actions and auras that reach only so far from its body (Disrupt Life, a 20-ft emanation; Ground Slam; Ember Burst; Fire Aura) | the Lich, Grukk, the Tyrant, Malenia | its end square is scored by its own turn and its danger only | v2: the square score does not count what its kit does from there between its turns | v2 |

The last row is the "self-care is a kit property" item the boss tuning job left (its sweep: best `solo` Lich 0.03, Grukk 0.11, Tyrant 0.32,
Malenia 0.39, dragon 0.57, Fiorenzo 0.64). Measured again here: the Lich at `solo` 0 ends a turn 20 ft from the nearest foe (41 at 0.25), its
Disrupt Lifes catch 9.0 PCs a fight instead of 6.7, and the party wins 17% instead of 40% (60 runs, open). Fiorenzo, the Adult Blue Dragon and
the dragon (whose legendary options reach far or carry their own movement) play as well or better with more self-care. What moves the best
amount of self-care is how much of the boss's own damage depends on where it stands when its turn ends.

**The changes, in order (one commit each).**

1. *Regeneration* (rules, `core.js` `regenTick`). A creature's passive self heal (slot 5 or 6, `type: 'heal'`, `target: 'self'`: what the parser
   has always written for Regeneration, so saved creatures get it without a re-import) heals it at the start of each of its turns while it has
   1 hit point or more. The parser adds the clauses it can read under `ext.regen`: `at: 'end'` ("at the end of its turn"), `stopBy: [types]`
   ("if it takes acid or fire damage, this trait doesn't function at the start of its next turn": damage of those types since its last turn
   start turns it off once), `ifDealt: type` ("if it has dealt slashing damage that turn": damage of that type dealt this turn). Not modelled:
   the Troll's "dies only if it starts its turn with 0 hit points and doesn't regenerate" (a monster at 0 HP dies at once, as before); a
   note says so. The AI does not plan for its own regeneration (a heal it gets anyway); learn mode sees the hit points come back.
2. *Spell menus* (parser). A menu's spell names are matched as the longest known spell name at the start of each part ("shield in response to
   the spell's trigger" → Shield), and a limited menu with more than one spell shares one pool (`ext.resources[menu name]`, each spell
   `ext.resource`), as a reference to a limited action already does. The Lich gets an at-will Shield reaction, the Mage a Shield sharing its 3
   uses with Counterspell, the Priest's Divine Aid 3 uses in all.
3. *Teleports from the kit* (parser, spell data, rules, v2). The teleport pattern reads actions and legendary actions too (an at-will bonus
   teleport stays movement only, as before), and a departure clause ("and each creature within N feet of the space it left takes X damage")
   becomes `ext.leave = { radius, dice, type }`, dealt by `hopTo` before it moves (no attack roll, no save: the statblock gives none).
   Dimension Door joins the spell data (an action, 500 ft; bringing a creature along is not modelled). v2: an action-slot teleport is an option
   in `v2TurnInner` (mode `'tp'`, from the square it stands on: the action spent, nothing hit), scored like Dodge, its danger at the landing
   square (the same `safety`, so `solo` scales it) and the teleport's pacing price; `bossHop` adds a departure burst's damage to the foes
   around it (`v2Value` of the burst, bare) to a legendary hop.
4. *What its kit does from the end square* (v2, `bossKit` in `ai-boss.js`). For a boss, each end square is also worth what its off-turn kit
   does from there before its next turn: (a) its auras (slots 5 and 6, attacks and debuffs with a range: they hit at the end of its turn, the
   foes where they stand now): the value of each foe the aura reaches, as `endTurn` picks them; (b) its legendary actions: uses =
   `legendaryMax`, the best value per point any legendary option has from that square × the uses; an emanation (`areaSpec` shape emanation, or
   no area and a range) counts every foe it reaches from the square at its bare value (the first in full, the rest × `w.area`, as an area aim
   does), any other option the best single foe in its range; (c) lair actions the same way, one a round. Each foe's value per option comes
   from `v2Value` once per turn (bare, from where it is now; the k* accessors as everywhere). The term is `kitAura` × (a) + `kitLeg` × ((b) +
   (c)), weights in `AI_BASE.boss` (0 in the base: no other creature moves); the boss profile's values come from a sweep with `solo`.
   It is an estimate, not lookahead: the foes move before most windows, which the weights absorb. Hops and the burst are left to `bossHop`.
5. *How much self-care* (`solo`, `soloOa`): swept again with the kit term on; the hypothesis is that once the term carries what standing near
   brings, the best `solo` stops depending on the boss.

**Tuning and validation.** Tuning set (choose weights): the dragon with a lair, Grukk, the Ember Tyrant, Fiorenzo, Sevrin, the Adult Blue
Dragon (`dragon-legendary-2024.txt`). Held out (never used to choose, reported once at the end): the SRD Lich (BOSS row), the SRD Mage with
Legendary Resistance 3, Osric with his escort (BOSS row), the 2014 innate Lich (`lich-innate-2014.txt`). Malenia is left out of both (her BOSS
row is saturated at a 1% party win since the Sevrin job, so no change can show). Every family of `tests/ai-compare.js` at 200 runs, same seeds,
before and after; a row more than 2 SE worse for the boss (or for the party, outside the rules fixes) needs a written cause.

**Knowledge.** The kit term reads the boss's own sheet (its legendary actions, auras, legendary uses: real numbers) and the foes only through
`v2Value` and the k* accessors it already uses. Blind is not edited.

*(found while building)* An area legendary action set down in its range (the Adult Blue Dragon's Sonic Boom, a 10-ft sphere at 60 ft) was first
valued as one target, so Tail Swipe (10 ft) looked as good and pulled the dragon into melee: 80.5 → 91.5 party win in learn. It now counts
the foes within the area's size of its pick (× `w.area`), so it is worth about the same from anywhere in range, and the dragon no longer
closes in for it (learn 79.0 at the chosen weights).

### Results (boss kit self-care)

**The sweep** (`runs/boss-selfcare/sweep.js`, tuning set × open / learn / blind × `solo` 0 / 0.25 / 0.5 / 0.75 / 1 × `kitLeg` 0 / 0.3 / 0.6 / 1,
`soloOa` 0.5, `kitAura` 1, 200 runs, the BOSS seeds; party win, lower = a stronger boss). Mean change against the profile as it was (`solo`
0.25, no kit term), and the number of the 18 cells worse by more than 2 SE:

| `solo` | `kitLeg` 0 | 0.3 | 0.6 | **1** |
|---|---|---|---|---|
| 0 | +0.8 / 4 | −0.5 / 3 | −1.1 / 4 | −1.2 / 4 |
| **0.25** | 0 | −2.1 / 0 | −2.6 / 0 | **−3.3 / 0** |
| 0.5 | +0.8 / 1 | −1.4 / 0 | −2.0 / 0 | −2.8 / 0 |
| 0.75 | +1.1 / 1 | −0.6 / 0 | −1.5 / 0 | −2.8 / 0 |
| 1 | +1.8 / 2 | −0.4 / 0 | −1.2 / 0 | −2.6 / 0 |

**Chosen: `kitLeg` 1, `kitAura` 1, `solo` 0.25** (unchanged). 1 is also the weight the term's currency asks for (an off-turn use is worth what
an on-turn use of the same option is worth). Per boss at that point (mean of the three modes, party win, before → after): Grukk 69.3 → 60.3,
the Ember Tyrant 22.8 → 14.8 (its Fire Aura alone, `kitAura`: 22.8 → 16.3), Sevrin 50.7 → 46.3, the Adult Blue Dragon 79.5 → 74.2, the dragon
with a lair and Fiorenzo level (Fiorenzo has no legendary actions: the term is nothing for him).

**The hypothesis of step 5 does not hold.** With the kit term on, the best `solo` still differs by boss (the dragons 0.75-1, Grukk, the
Tyrant and Sevrin 0, Fiorenzo 0.25), but the mean over the set is flat across `solo` (−2.6 to −3.3 from 0.25 to 1) and every other value
leaves a cell worse than 2 SE at some `kitLeg`, so `solo` stays where it was. What standing near brings is now counted; how much a boss
should hang back for the rest stays a constant (backlog).

**Fresh seeds** (days 200-599, 400 runs, tuning set, before → after, open / learn / blind): dragon 13.3 → 12.8 / 18.3 → 17.3 / 24.8 → 24.8;
Grukk 63.8 → 61.5 / 78.3 → 62.3 / 75.5 → 63.5; Tyrant 20.5 → 15.5 / 17.3 → 11.8 / 21.8 → 17.0; Fiorenzo level; Sevrin 37.5 → 37.8 /
56.5 → 51.0 / 52.8 → 49.3; Adult Blue Dragon 68.3 → 61.0 / 78.0 → 76.3 / 79.5 → 81.0. Mean −3.5, worst cell +1.5 (0.5 SE).

**Held out** (never used to choose a weight; standard seeds, 200 runs, the kit term alone: both arms have steps 1-3):

| boss | open | learn | blind |
|---|---|---|---|
| the SRD Lich (BOSS row) | 17.5 → **6.5** (−3.4 SE) | 17.5 → 15.5 | 18.0 → 15.5 |
| the SRD Mage with Legendary Resistance 3 | 64.5 → 64.5 | 71.5 → 71.5 | 74.0 → 74.0 |
| Osric with 4 Bandits (BOSS row) | 48.5 → 56.5 (+1.6 SE) | 86.0 → 85.5 | 90.0 → 90.0 |
| the 2014 innate Lich (110 HP, half damage) | 100 → 100 | 100 → 100 | 100 → 100 |

The Mage has no legendary actions or auras (the term is nothing); the 2014 Lich at that scale never wins a fight, so it says nothing. Osric
in open is the one boss weaker: he ends his turns 2.4 ft nearer the party on average (17.4 against 19.8) to keep more of them inside his 60-ft
Shard and lair actions, and his escort makes self-care worth more to him than to a lone boss (`share`); 1.6 SE, learn and blind level. Honest
note: the Lich is the case that motivated the term (the boss tuning job's sweep and step 0 here); no weight was chosen on it.

**Every family** (`runs/boss-selfcare/table.js`, 960 rows, 200 runs, same seeds; `main` → the branch with all four steps). 195 rows changed;
40 are beyond 2 SE, every one of them a monster getting stronger, and every one with its cause in this job:

| rows | change (party win) | cause |
|---|---|---|
| BOSS lich and TIER lich-style caster, every arm (the cunning, animal and mindless arms too) | boss arm open 40.5 → 6.5, learn 30.5 → 15.5, blind 33.5 → 15.5; other arms −11 to −20 | Shield (step 2) and Deathly Teleport (step 3) on every arm; the kit term (step 4) on the boss arm |
| H1-H5 (a hybrid, the Fighter and the Cleric; fight 3 is a Troll and 2 Ogres) | −14 to −36 | the Troll regenerates (step 1) |
| Caster: 2 Mages + 6 Guards | open 36.0 → 11.0, learn 8.5 → 3.0, blind 19.0 → 4.0 | the SRD Mage's Shield (step 2) |
| BOSS malenia open cunning | 14.5 → 0.0 | Regeneration (step 1); the row was already saturated |
| BOSS brute learn, BOSS tyrant learn (and TIER Tyrant learn auto) | 75.0 → 62.0, 24.0 → 11.0 | the kit term (step 4) |

No row moved toward the party beyond 2 SE. The largest moves that way: BOSS escort open boss +8.0 (above), E6 blind +7.5 (1.9 SE: Zaki's day
with a Troll in fight 2, where the Troll now regenerates; open and learn within 1 point, so dice), Sevrin blind +4.0 / +4.5 (two arms, 1.1 SE).
Zaki's own days (hard and boss) moved within 2.5 points.

**Hashes.** `play-hash` (default, open, learn, blind, `PREFIGHT=0`): step 1 moved the hard day (its Troll) only, step 2 the three days with an
SRD Mage or Priest only, steps 3 and 4 nothing. `tests/fixtures/hashes-learn.txt` regenerated in steps 1 and 2 for those reasons.

**Run time** (`main` against the branch, alternating on one machine, `runs/boss-selfcare/timing.txt`): ms per round on the play-hash
fixtures the same (36-43 against 27-40, noise); `tests/play-hash.js` 12.4 s against 12.6 s (four pairs); the 30-run BOSS family 302.6 s against
306.3 s; `npm test` 184 s against 196 s (four pairs, +6%: 27 new checks, four of them whole fights).

**Left open** (backlog): the Troll's "dies only if it starts its turn at 0 HP and doesn't regenerate"; Invisibility and other self-buffs the
spell data skips (the Lich's, the Mage's); a main-action teleport is taken from the square the creature stands on (no move before or after);
how much a boss hangs back apart from what its kit gains by standing near (`solo` stays a constant); a non-boss with legendary-like kit or an
aura does not read the term (the weights are boss-only, so no other creature moved); Disrupt Life's "can't take this action again until
the start of its next turn" is not read by the parser (the Lich may use it more than once a round).

## Summons and companions (phase 7, December 2026)

Branch `claude/project-thread-x5zwy1`; harness scripts and raw output in `runs/phase7/` (not committed). Written before the code.

**What was there (step 0).** Nothing: `spell-data.js` skipped every summon spell with a note; the parser dropped a monster action that
"summons" or "calls forth" creatures with "add them to the encounter yourself"; the Artillerist's Eldritch Cannon was an at-will bonus strike
behind a self buff (`grantsBuff`/`requiresBuff`), not a creature anyone could hit; no ranger or Battle Smith companion. The engine's units are
fixed when a fight starts (`runEncounter`: `this.units`, `this.byId`, `this.order`).

**The model (rules, not AI).** One record says what a summoned creature is and how it lives, `ext.summon` on an action (a spell or a
feature, either side) and `ext.companion` on a creature (a companion it brings to every fight):

| field | meaning |
|---|---|
| `creature` | a Forge creature (name, hp, AC, ext.speed/fly/size/type/saves/scores, actions…), made into a unit by `makeUnit` like any other |
| `count` | how many (default 1); `countUp`: more per slot level above the spell's |
| `scale` | per slot level above the spell's level: `hp`, `ac`, `dmg` (added to each attack's damage), `attacks` (attacks a turn = ⌊level × attacks⌋, for "a number of attacks equal to half this spell's level") |
| `spellAtk` / `spellDc` | its attacks use the caster's spell attack bonus / its save effects the caster's spell save DC (`spellStats`, read from the caster's spells) |
| `turn` | `'after'` (default: shares the owner's initiative and takes its turn right after it, the 2024 summon spells, Steel Defender, Primal Companion) or `'roll'` (rolls its own) |
| `command` | `'free'` (default: it obeys with no action, the 2024 summon spells) or `'bonus'` (it takes only its `idle` action unless its owner spent a bonus action this turn commanding it; acts freely when its owner is incapacitated or gone) |
| `idle` | what it does uncommanded: `'dodge'` (default) or `'none'` (the cannon) |
| `near` | it appears in an unoccupied space within this many feet of its owner (default 30, the nearest free space to the owner's side of the fight) |

How long it lives comes from what made it: a concentration spell's summons vanish when the concentration ends (`endConcentration` →
`dismiss`), any spell's when its `ext.hold` rounds run out, a companion stays all day (its hit points carry from fight to fight, like a party
member's; a short rest restores its `ext.hitDice` if it has them). Every summon vanishes at 0 HP (a non-PC dies at 0) and when the fight
ends; a companion at 0 HP is gone for the rest of the day (no revive rules). A summon is on its owner's side (`team`), `u.owner` is its
owner's uid, `u.summon` its record (`by`, `id`: the action's id, the owner's concentration; `until`; `command`; `idle`). It enters
`this.units`, `this.byId` and `this.order` when made (`addUnit`): right after its owner's place for `'after'`, sorted by a fresh roll for
`'roll'` (a place already passed this round acts next round), with the lair-action index kept in step. It counts as standing for its side
(`partyStanding`/`foesStanding`), as the rules have it: a beast that is still up keeps fighting. Summoning is magical (it can be
Counterspelled: it goes through `doAction` like any spell).

The command: an owner with a `'bonus'` companion gets a bonus action "Command <name>" (`ext.command`, made by `makeUnit`, not saved) that
marks the companion commanded until its turn ends. An uncommanded companion with `idle: 'dodge'` plays its turn with its actions hidden (it
moves, then Dodges); with `idle: 'none'` it does nothing. Opportunity attacks and reactions are its own either way.

Banishment and the like (`docs/ai-v2.md` "Removed from the fight") work on summons as on any creature, and `homeElsewhere` reads the
summon's type: a Fey or Elemental spirit banished for the full minute is gone for good. A summon whose summoning ends while it is away is
simply gone (it does not come back). A banished summoner loses its concentration (2024, as before), so its spell's summons vanish.

**Spell data.** A new kind `k: 'summon'` with the creature in `sm` (the fields above). First: Summon Beast (land spirit), Summon Fey, Summon
Undead (skeletal, a ranged spirit), Summon Elemental (earth), Summon Construct (metal)… the 2024 numbers (each spirit's AC, HP, attack
and scaling; mood and form riders not modelled, noted). Conjure Animals and the other 2024 Conjure spells are areas of spirits, not
creatures: left for the zone rules. Find Familiar (no attack in 2024) and Animate Dead (made before a fight) are left out.

*(added while building)* **A statblock that summons.** The parser used to drop "summons", "calls forth", "reinforcements" with "add them to
the encounter yourself". `readSummon` now reads "summons 2 wolves that appear … within 30 feet …" when the creature named is one the SRD
library knows (`SRD_MONSTERS`, which the page loads before the parser; singular or plural): the action gets `ext.summon` with that
statblock parsed, how many (a number, a word, or dice: their average), `near` from "within N feet", `turn: 'after'` for "immediately after
it / on its initiative count" (else its own roll), the length from the usage's concentration and "up to"/"for N minutes", and a "N percent
chance" as `ext.successChance` (now checked before the summon is made). A creature the library does not know is left to the user as
before. Fixture `tests/statblocks/pack-matron.txt`; `tests/parse-dump.js` loads the library as the page does.

Gate (the backlog's "a summon: phase 7") is not added: its creature is whatever the caster names and is not under its control, so the spell
data has no creature to give it; a statblock or a Forge action with its own `ext.summon` covers a named arrival.

**Companions in the roster and the sheet reader.** The Artillerist's Eldritch Cannon becomes a creature (created by the action, as before,
1/long rest; AC 18, 5 × artificer level HP, Force Ballista as its own attack with the owner's spell attack; `command: 'bonus'`, `idle:
'none'`): it can now be shot at and destroyed, and it fires from where it stands. The sheet reader gives a Beast Master its Primal Companion
(Beast of the Land) and a Battle Smith its Steel Defender as `ext.companion`. The class roster gets a Beast Master ranger beside the
Hunter (`beast-master`, not in the default party). Not modelled: the Primal Companion's attack-for-strike trade (a command is a bonus
action only), Charge, the Steel Defender's Deflect Attack and Repair.

**The AI (terms, one currency).** Weights in `AI_BASE.summon` (all plain data):

1. *Casting a summon* (`v2SummonValue`, through `v2SelfValue`: a summon action is a self option): what the creature adds, as damage dealt,
   over the rounds it is expected to act: per round, its best attack's `expected` against the foe it values most (`kDpr`, `kAc` through
   `expected` as for any attack) × `(1 + tDpr / dprScale) × w.damage`, × rounds = min(fight rounds left, its `hold`, the rounds it lives:
   its HP ÷ the share of the foes' damage it draws) × `w.concKeep` for concentration; plus the damage it soaks (the share it draws × rounds,
   up to its HP) × `summon.soak`; × `summon.value`. Spent like any spell: `v2Pace` prices the slot, `pl.conc` the concentration it gives up.
2. *Holding one* (`v2Holding`, own side, real numbers): a living summon tied to its concentration is worth what it would still add (the
   same per-round value × the rounds left) — so a hit on the caster risks it, and a new concentration spell gives it up.
3. *The other side breaking it* (`concValue`, foe side): a summon held by the caster's concentration adds its known damage per round
   (`kDpr`) × `summon.concFoe` to the value of breaking that concentration; and a summon is a target like any creature (`v2Value`: its
   hit points, its damage).
4. *Commanding a companion* (`v2CommandValue`, through `v2SelfValue` for the "Command" bonus action): its best expected attack this turn on
   a foe it can reach (speed + reach) minus what its Dodge would have saved it (the foes' damage on it × `w.dodge` share) × `summon.command`,
   against the owner's other bonus options as usual.

**Knowledge.** The summoner's own side reads its summons' real numbers; the other side reads them through the k* accessors, each kind
(`tplId`, made per spell and level) learned like any monster in learn mode. Blind is not edited.

**Harness.** `node tests/ai-compare.js 200 '^SUM'`: summoners against the same days with the spell taken out (does casting it help?),
the Artillerist with the cannon as a creature against the old strike (`grantsBuff`), a Beast Master against a Hunter, Banishment on a summon.
Rule 6 holds: no other row may get worse beyond 2 SE without a written cause; the hashes of days with no summons must not move.

*(found while building)* A companion the action has just made (the cannon) could not be commanded the same turn: the bonus action is
decided before the action runs. After an action that summons, `turn` asks `v2Bonus` once more and takes a Command if it is the pick (only
then, so nobody else's turn changes). And an uncommanded companion out of reach stayed out of reach (it only Dodges); a command with no foe
in reach is now worth its attack × `summon.approach` (0.5), and the commanded companion Dashes in.

### Results (summons and companions)

**`summon.value`** (SUM1-4, 200 runs, three modes; the 'with' arm's win %): 0 (never cast) 878.5 summed over the 12 cells, 0.7 872, **1 886**,
1.5 859.5, 2.5 lower (Summon Elemental cast over Fireball: SUM4 −14 to −20). 1 kept; the other weights are left at their first values.

| scenario (party win %, 200 runs) | open | learn | blind |
|---|---|---|---|
| SUM1 Summon Beast (none → with) | 78.0 → 82.5 | 72.0 → 80.5 | 80.0 → 79.0 |
| SUM2 Summon Undead | 54.5 → 55.0 | 43.5 → 41.5 | 39.0 → 37.5 |
| SUM3 Summon Fey | 98.5 → 97.5 | 97.5 → 98.0 | 94.5 → 97.5 |
| SUM4 Summon Elemental | 73.0 → 73.0 | 66.0 → 67.5 | 76.5 → 76.5 |
| SUM5 the Artillerist (old strike → cannon creature) | 35.0 → 33.0 | 29.5 → 27.5 | 32.0 → 26.0 |
| SUM6 Hunter → Beast Master | 43.0 → 48.5 | 43.5 → 55.5 | 39.0 → 48.5 |
| SUM7 / SUM8 (foe summoners) | 99 / 99 | 100 / 97 | 100 / 90 |

Summons are cast when they beat the caster's other options (Summon Beast about once a day, Undead and Elemental rarely: a Wizard's Fireball
is usually worth more); none of the 'with' arms is worse than 'none' beyond noise. The cannon as a creature costs the Artificer a little
(SUM5 and H3: −2, −2, −6, the largest 1.3 SE): making it now takes the action (the old build made it and fired with one bonus action) and
foes can destroy it (0.07 a day); it is the rules, so it stays. SUM7's Mage almost never summons (its fight is over in two rounds).

**The whole table** (every family, 200 runs, three modes; `runs/phase7/tbl-base` against `tbl-final`): 960 rows, 3 changed (H3, the
Artificer, above), none beyond 2 SE. **Hashes**: `play-hash` open, learn, blind and `PREFIGHT=0` identical to `main` (no summon or companion
in those days; `tests/fixtures/hashes-learn.txt` not regenerated). **Run time**: `tests/play-hash.js` 18.3 / 18.1 s against 18.9 / 18.2 s
(two pairs after a warm-up). `npm test` 1682 checks (47 new).

**Left open** (backlog): the Primal Companion's attack-for-strike trade, Charge, Exceptional Training; the Steel Defender's Deflect Attack;
the cannon's Flamethrower and Protector and making it with a spell slot; summons that last beyond the fight (Animate Dead); the 2024
Conjure spells (areas of spirits); Find Familiar's Help; Gate; a summon that takes the Dodge when its caster gives no command (the AI always
commands a 'free' summon); learn mode's priors for a summoned creature are those of any monster of its kind.

## Phase 8: conditions and small rules (December 2026)

Source: `runs/plan/PLAN.md` Phase 8 and `runs/phase0/REPORT.md`. One commit per item; each says which play hashes moved and why. New AI
behaviour is a weight in `AI_BASE` plus a term, never a veto. Blind knowledge mode is not touched.

### 1. Conditions: Charmed, Frightened, Deafened, Exhaustion

What was wrong: the parser played "Charmed" as Incapacitated (the day export has no Charmed), Frightened was only Disadvantage on attacks, Deafened
and Exhaustion were not rules at all.

**Charmed (2024)**: the charmed creature can't attack the charmer or aim a harmful ability or magical effect at it (area effects still catch it;
they do not target). The export keeps `condition: 'Incapacitated'` on the action (the schema has no Charmed); the action carries `ext.charm`
(War Table only, written by the parser from "charmed" wording, `charmIn`) and `addBuff` turns the live buff into condition `'Charmed'` with
`src` = the charmer (buffs already store `src`). `Sim.prototype.charmedBy(u, t)` says whether u is charmed by t. Enforced where targets are
listed: `v2PoolFor` and `planInner` (so no AI plans a charmer target), opportunity attacks (`moveAlongSteps`). A charmed creature otherwise acts
normally, so charming a foe is worth less than disabling it: `v2Control` scales a charm by `AI_BASE.w.charm` (0.35: the share of its attacks
that were aimed at the charmer's side; a term, not a veto). Fey Ancestry/charm advantage rides on the existing `saveAdvVs` list, which no longer
maps charmed to Incapacitated.

**Frightened (2024)**: Disadvantage on attack rolls and ability checks only while the source of fear is in line of sight, and it can't willingly
move closer to the source. The buff's `src` is the source. `fearSeen(u)` (disadvantage applies: some Frightened buff has no live source, or its
source is on the board and has line of sight, `losU`) replaces the flat `DIS_SELF` entry in `attackRoll` and `hitChance`; the reach map
(`reachMapT`) skips a step that lowers the gap to a fear source (`fearOf(u)`), so every mover, planner and AI sees the same squares. A
Frightened creature with an unknown or dead source keeps the old flat disadvantage and no movement rule.

**Deafened**: no fight rule in 2024 beyond failing hearing checks; it is a known condition (parser words, trait vocabulary, immunity lists) with no
effect on rolls. Said once here so nobody looks for a missing term.

**Exhaustion (2024)**: levels 1-6 on the creature (`u.exh`): every d20 Test (attack roll, save, check) takes −2 per level, speed −5 ft per
level, death at level 6. Applied by a save-effect or hit rider whose text says "gains N level(s) of Exhaustion" (`ext.exhaust` = N; the buff carries
`data.exhaustion`, `addBuff` raises `u.exh` instead of pushing a buff, capped at 6, six kills). `exhPen(u)` is read by `attackRoll`, `saveRoll`,
`hitChance` (the AI sees its own penalty) and `rawSpeed`. Exhaustion is carried between fights of a day and cleared only by a long rest (a day
file starts rested). Hit-point reading by the AI: `kSave`-style estimates of a foe do not model it (it only reads its own).

Hashes: the learn fixture moves only if a fixture or SRD monster in the hash days charms or frightens (checked and listed in the commit).

**Result (item 1)**: `npm test` 1703 checks (21 new: the parse, the Charmed target bar and opportunity attack, Frightened's movement rule and sight,
Exhaustion's speed/d20/death/immunity, 12 played fights). `play-hash` open, learn, blind and `PREFIGHT=0` are identical to `main`: no fight in the
hash days charms, frightens or exhausts anyone, so `tests/fixtures/hashes-learn.txt` is not regenerated. The old "charmed → Incapacitated"
play moves only for statblocks that say "charmed" (none in those days).

### 2. Weapon masteries (Sap, Topple, Graze, Nick, Cleave) and Prone from sources

Vex, Slow and Push were modelled; the other five were read from a sheet's mastery line and dropped. Each is now a field on the weapon action,
written by the sheet reader (`masteryFor` in `sheet-reader.js`) and by the class roster, read by the engine at one hook:

| Mastery | Data | Rule (2024) | Hook |
|---|---|---|---|
| Sap | `riderEffect` (`until next attack made`, Attacks with Disadvantage, no save) | the target has Disadvantage on its next attack roll | the existing rider path |
| Topple | `ext.onHit.topple = { dc }` (8 + proficiency + the attack's ability modifier) | on a hit a Constitution save or Prone | `onHitEffects` → `fallProne` |
| Graze | `ext.onHit.graze = n` (the ability modifier, ≥ 1) | on a miss, n damage of the weapon's type | `attackOnce`, after a miss (not a mirror image) |
| Nick | `ext.nick = { name, dpr, toHit }` (the second light weapon, no modifier on the damage) | the extra light-weapon attack is part of the Attack action | the swing loop in `resolveAttackAction`, once a turn (`u.nickSeq`) |
| Cleave | `ext.onHit.cleave = true` | on a melee hit, one more attack on a second creature within 5 ft of the first and in reach, damage without the ability modifier, once a turn (`u.cleaveSeq`) | `attackOnce` → `cleaveFrom` |

Prone from sources: the day export has no Prone (the parser writes "Is attacked with Advantage" for "knocked prone"), so the action now carries
`ext.prone` (War Table only, parser `proneIn`) and `addBuff` makes the live buff a real `Prone` that lasts until the creature stands up (half its speed;
melee advantage, ranged disadvantage; the engine's existing Prone). A creature already Prone is not given a second buff. This moves every
monster with a "knocked prone" rider (wolves, ghouls, Hill Giant…) from "advantage for one round" to the real rule; the hash days that
include one move on purpose.

AI: `AI_BASE.mastery = { nick, graze, cleave }` weights; `expected` adds the extra Nick swing (its damage × its hit chance), Graze (the miss chance ×
the modifier) and Cleave (the chance a swing lands × the dice-only damage × the hit chance, when a second foe stands next to the target and it
is still free this turn); Sap and Topple are riders and are priced by the existing rider terms (`v2Value` riders; `effectValue` Prone). Terms, no vetoes.

**Result (item 2)**: `npm test` 1722 checks (19 new). Play hashes against `main`: learn and blind identical (the fixture `hashes-learn.txt` is not regenerated);
open and `PREFIGHT=0` moved on 5 of 48 lines, all in the medium-day (default party and casters, open and walled): a monster there has a
"knocked prone" rider, which is now real Prone. The roster Barbarian's Greataxe now cleaves (`PARTY_VERSION` 19, `c5-barbarian`); no hash day
has the Barbarian. Played Barbarian fights cleave (2 of 6 seeded fights in the test day).

### 3. Hunter's Mark and Hex on one target

Both were a self buff of `1d6` on every attack the caster made. The rule: the extra damage is on hits against the marked creature only, and when it
drops the caster can move the mark with a bonus action (no new slot; concentration stays).

- Data: the spell data and the roster's free Hunter's Mark carry `ext.mark = { range }` (spell data `e`), and the spells `ext.sustain` (the
  engine's free re-use of a held concentration spell, Moonbeam's move) so a move costs no slot.
- Casting (`doAction`, a buff with `ext.mark`): `markPick(u, a, ctx)` chooses the foe in range that the mark pays on most: how long it lives
  (`kHp` over the team's pace, capped by the rounds left), × `AI_BASE.mark.far` when it is not reachable this turn; the buff then has `b.mark = uid`.
- The damage: `sumBuff` / `rollBuffDamage` take the target and skip a marked buff for any other creature, and skip it for save effects (the mark is
  "when you hit it with an attack"). `expected` and the Shield price read it with the target, so the AI's own target scoring is pulled to the marked foe.
- Moving: a mark whose creature is dead or off the board is loose (`markLoose`); the action is usable again for free (`usable`, `spend`, `alreadyHas`,
  `stillRunning`), v2 scores it as a mark on the best new target (`v2SelfValue`: the dice × the hits × the rounds the new target lives, a
  move being a bonus action, so `AI_BASE.mark.move` of the fight that is left).
- Terms: `AI_BASE.mark = { move, far }`; the value of casting it is now the dice over the rounds the marked foe lives (not the whole fight), so
  a mark costs relatively more against a pack of small foes.

**Result (item 3)**: `npm test` 1734 checks (12 new). Play hashes against item 2: the "casters" days move in all three knowledge modes (the Ranger and the
Warlock are in them; the default party has neither), so `tests/fixtures/hashes-learn.txt` is regenerated in this commit: it is Hunter's Mark and
Hex on one target, nothing else. `PARTY_VERSION` 20 (`c5-ranger`, `c5-warlock`, `c5-beast-master`).

### 4. Shield against Magic Missile

2024 Shield: "…and you take no damage from Magic Missile". Darts have no attack roll, so `reactHitV2` never saw them and a Shielded target took them.

- `dartOnce` (`core.js`) asks `shieldStops(u, a, t)` first (`reactions.js`): true while the target has a Shield up (`shieldUp`: a buff named Shield with an AC
  bonus; it lasts to the start of its next turn, so later darts and a second cast also do nothing); otherwise, if the target has its reaction and a usable
  Shield, it answers the first dart when the darts still to come from this cast (`_strikesLeft + 1`, their average damage through its resistances) plus the AC for the
  attacks before its next turn (the same term as `reactShieldValue`) beat the price (`reactPrice`: the reaction, the slot, the pacing). One reaction, one spend.
- `expected` returns 0 for Magic Missile into a Shielded target (the AI re-aims its darts).
- Not done (backlog): splitting the darts so that the cast does not feed one Shield; knowing a foe's Shield in learn/blind before it is seen.

**Result (item 4)**: `npm test` 1741 checks (7 new). Hashes against item 3: open 5 lines, blind 8, learn 2, `PREFIGHT=0` 5, all in the
medium-day (its Mage casts Shield against the party's Magic Missile); `hashes-learn.txt` regenerated for that.

### 5. Multiattack "replace one attack with X", legendary moves, costed legendary actions

- **Swapped swings** (8 of 77 shipped statblocks: Werewolf, Wight, Gladiator, Chimera, three dragons): `readMultiattack` reads "can replace one/the X attack with a use of Y
  [to cast Z]" and "can use its Y in place of one X attack", and adds the routine again with one swing played by Y (`{ a: Y, n: 1, act, from }`; the dragons' spell is
  found in the spell actions). `comboAction` counts it in the swings and the average (Y's expected damage for one creature, as dice at the usual hit rate), and writes
  `ext.seq` with `{ act: Y's name, dpr, toHit }` (the replaced attack's own numbers for when Y is not ready) and `ext.swapAct`. Y stays its own action. Engine: the swing loop
  plays `swapSwing` (Y, an area aimed at the target through `areaCatch`, spent as usual) while Y is usable; `usable` refuses the routine when Y is not ready (Fire Breath
  recharging, no slot), so the AI picks it only when it can be played; it competes by `expected` against the plain routine, no veto.
- **Legendary moves**: "moves up to half its Speed, and it makes one Rend attack" (Pounce) reads `ext.legMove` (ft). `legMovePlan` (boss tier) and `choose` plan with that walk as the
  budget; `legendary()` walks the path before the action (opportunity attacks as ever).
- **Costed legendary actions**: a cost of 2+ was written as a recharge (the plain export's stand-in) and the War Table also charged the real cost. The parser marks it
  `ext.costStandIn`; `finalizeAction` plays it at will on the War Table (the legendary uses are the price).

**Result (item 5)**: `npm test` 1751 checks (10 new). All four hash sets identical to item 4 (no hash day has these monsters), fixture unchanged. The BOSS family
(dragons, Lich) is the row to watch in the final sweep.

### 6. Sheet features dropped by the six real sheets

- **Cunning Strike** (Rogue 5, from the sheet's feature list): two weapon variants of the lead attack, `wtOnly`, with `ext.sneakLess` 1 (one Sneak Attack die less, `sneakLess` in `base.js`, read by the
  hit and by `expected`) and a rider at DC 8 + Dex + proficiency: Trip (Dex save, real Prone through `ext.prone`) and Poison (Con save, Poisoned). Withdraw is not modelled. v2 picks a variant over the plain
  strike when the rider is worth the die (the existing rider terms).
- **Frenzy** (Berserker, Barbarian 3): `ext.frenzy`; the first melee weapon hit each turn while a Rage is up adds Rage-damage d6s (`rageBonus`), counted in `expected`.
- **Fey Touched, Magic Initiate**: the spells they give are already on the sheet's spell list (Misty Step, the cantrips); they cost a slot here, their one free cast a day is not modelled, and the
  sheet notes now count them as read.
- **Not done, on purpose**: Spirit Shield and Ancestral Protectors (they protect allies: no ally-side reaction exists), Pact of the Chain (the familiar's Help is Phase 11: no Help action yet).

**Result (item 6)**: `npm test` 1756 checks (5 new); the four hash sets are identical to item 5 (no hash day uses a sheet).

### 7. Spell batch

- **Spiritual Weapon** (spell data: a bonus-action force attack with the spellcasting modifier, `dm`; held by concentration, `sustain`) and a statblock's "Spiritual Weapon (2/Day). The cultist casts the Spiritual Weapon spell,
  using the same spellcasting ability…" (the reference reader accepts the "using…" tail and a leveled spell with its own uses; a "Counterspell or Shield" menu still goes the menu way). The SRD Cultist Fanatic now has it.
  The weapon is one attack a cast on the 2/Day innate form; the spell form with a slot keeps the weapon's later free attacks (`sustain`).
- **Hunger of Hadar**: a 20-ft cold damage zone with difficult ground (`ext.zone`); the end-of-turn acid and the blinding darkness are not modelled.
- **Skipped, with the reason**: Dispel Magic (needs an engine rule that ends a buff or a held spell on a target), Lesser Restoration (needs a "cure a condition" effect kind), Find Familiar (the familiar's Help:
  no Help action yet, Phase 11), Daylight, Invisibility and Fly (the light and sight model, Phase 10, or a mover rule).

**Result (item 7)**: `npm test` 1759 checks (3 new). Hashes against item 6: 16 lines per mode (all in the medium-day: the Cultist Fanatic now casts Spiritual Weapon); `hashes-learn.txt` regenerated.

**Item 4 follow-up (found by the final sweep)**: with the rule in, the TIER and BOSS Lich rows fell (party win 43 → 4 at "open cunning", 100 runs): the Lich answers the Wizard's first dart with Shield, the darts do nothing
and its AC is +5 against the whole party round, and the party's AI kept casting Magic Missile into it. The AI now knows: in `expected`, Magic Missile into a foe whose Shield is ready (`shieldReady`: a reaction and a
usable Shield) is worth `AI_BASE.shieldMM` (0.25) of its darts, and only where the foe's kit is known (`kOf`: open mode; the harness's TIER rows play the party in open mode against each monster knowledge arm). The Lich
rows came back to the baseline except "open cunning" (20 against 43): a Lich that knows the party answers well, which is the rule at work.

**Correction to the follow-up above**: `kOf` is null in open mode (the kit is known) and the mode name otherwise; the price applies in open mode through `shieldReady`, in learn mode once the foe has been seen casting
Shield (`kind(team, foe).shield`, set where Shield is cast) and has its reaction, and never in blind (which does not learn). TIER lich rows (party win, 100 runs, baseline → this): open animal 45 → 29, open cunning 43 → 11,
learn animal 44 → 26, learn cunning 38 → 24, blind animal 45 → 29, blind cunning 34 → 22. Switching the Shield-vs-Magic-Missile rule off brings them all back to the baseline, so what is left is the rule: Magic
Missile into a Lich's Shield is wasted and gives it +5 AC for the party's round. Backlog: a party that avoids casting it at all (and splitting the darts) would recover more.

## Phase 9: class features, feats and fighting styles (December 2026)

Goal: a real character sheet fights as written. Plan: `runs/plan/PLAN.md` Phase 9; frequencies from `runs/phase0/REPORT.md` (every one of the six real sheets loses a fight feature).
Design written before the code; one commit per item. The rules engine changes only where no existing shape says the rule; the AI keeps one currency.

### Design: features are read into shapes the engine already has

1. **One catalog, not a branch per feature.** `FEATURES` in `js/sheet-reader.js` (the twin of `ITEMS`): each entry has a name pattern, what it is (`feat`, `style`, `class`), an optional
   class and level gate, and `apply(c)`, which writes into the creature through the same small set of shapes. The names come from every place a sheet can say them
   (`namedFeatures(f)`: the feature list with bodies, D&D Beyond and Foundry feats, a "Feats:" / "Features:" / "Fighting Style:" line, the free-text features), so a new sheet
   format only has to deliver names. A feature that is in the sheet's numbers already (Defense's +1 AC, Archery's +2, Dueling's +2, Tough, Alert's initiative, Resilient)
   is **read, not added** (`counted`): sheets print totals. A feature with no fight rule is listed as such by the coverage tool, never silently dropped.
2. **The 2014 and 2024 texts.** A feature's body decides the version when the sheet has one ("−5 penalty to the attack roll … +10" is 2014 Great Weapon Master / Sharpshooter);
   without a body the 2024 rule is used (the engine's default rules year). Both are in the catalog.
3. **The shapes, in order of preference** (fix the cause once, every similar feature reuses it):
   - an **`ext.traits` entry** in the custom-mechanics vocabulary (`docs/custom-mechanics.md`; validated by `validateTraits`, scored by the v2 vocabulary terms). Aura of Protection is
     `nearSave` + `bonus`; Protection is `nearAttack` + `disadvantage` + `reaction`; Interception and Spirit Shield are `allyDamaged` + `reduce`; Sharpshooter's cover is `beforeAction` + `ignoreCover`.
     Missing words are added to the vocabulary (general, also for statblocks and the Forge's "Custom mechanics" panel), never as a sheet-only flag:
     `reduce` takes dice and works on `allyDamaged` (a guard that cuts an ally's damage), condition `buffOn: 'name'` (a buff of that name is up on the holder: "while raging").
   - a **weapon action variant** (the Cunning Strike precedent: a `wtOnly` copy of the lead attack). The 2014 power attack (−5 to hit, +10 damage) and the Battle Master's
     maneuvers are variants; v2 already picks among actions by expected value against the target's known AC (`kAc`), so the −5/+10 decision is the existing currency, not a new veto.
   - an **action** (an off-hand or Polearm Master bonus attack, Turn Undead, a reaction): the bonus-action and reaction layers already price them.
   - an **engine rule** behind a creature or action flag only when none of the above says it: Great Weapon Fighting's die floor, Great Weapon Master's Hew, Sentinel, Ancestral Protectors,
     condition save advantage, a type filter on targets. Each is behind its flag, so no hash day moves.
4. **The class roster and the built-in party are not touched** (their numbers are hand-built in `tools/build-party.js`); only sheets go through the catalog. Play hashes must not move.

### The items, by how often a sheet has them

| Item | Rule | Shape |
|---|---|---|
| Fighting styles: Archery, Defense, Dueling, Thrown Weapon | in the sheet's attack, damage and AC numbers | counted |
| Great Weapon Fighting (2024: a 1 or 2 on a damage die of a two-handed or versatile melee weapon counts as 3; 2014: reroll 1s and 2s once) | `ext.dieFx` (`{ floor: 3 }` 2024, `{ reroll: 2 }` 2014) on the weapon actions, read by the hit (`rollDiceFx`) and by `expected` (`avgDiceFx`) | engine flag |
| Two-Weapon Fighting (style) and the off-hand attack (two light melee weapons) | a bonus-action attack after the Attack action, dice only (with the style: + the modifier); Nick still moves it into the action | action, `ext.afterAttack` |
| Protection (shield) / Interception | `nearAttack` + disadvantage on an attack at an ally within 5 ft / `allyDamaged` + reduce 1d10 + PB, a reaction | traits |
| Blind Fighting | blindsight 10 ft | `ext.blindsight` |
| Great Weapon Master | 2024: + PB damage on a Heavy weapon's hits with the Attack action; Hew (both): after a critical hit or a kill with a melee weapon on its turn, one more attack with the free bonus action. 2014: the −5/+10 variant | dpr, `ext.hew`, variant |
| Sharpshooter | ignores half and three-quarters cover (both years), no Disadvantage in melee (2024) / the −5/+10 variant (2014) | traits, `ext.closeShot`, variant |
| Crossbow Expert | no Disadvantage in melee; the hand crossbow's bonus attack (2014) | `ext.closeShot`, action |
| Polearm Master | the butt-end bonus attack (1d4) after the Attack action; Reactive Strike (an opportunity attack when a creature enters its reach) | action, `ext.brace` reaction |
| Sentinel | opportunity attacks despite Disengage; a hit stops the mover; a reaction attack when a creature within 5 ft hits someone else | engine flag `ext.sentinel` |
| Fey Ancestry, Brave and the like | Advantage on saves against a condition | `ext.saveAdvVs: [conditions]` (already read by `saveRoll` through `_saveCond`; the statblock parser writes it too) |
| Fury of the Small, Mountain Born | + PB damage once a turn, PB times a long rest / cold resistance | traits + pool / resist |
| Paladin: Aura of Protection (6), Aura of Courage (10) | + Cha (min 1) to allies' saves within 10 ft (30 at 18) while able to act / allies within it cannot be Frightened | traits (`nearSave` + bonus); `ext.auraImmune` |
| Barbarian (Ancestral Guardian): Spirit Shield (6), Ancestral Protectors (3) | a reaction while raging: an ally within 30 ft takes 2d6 / 3d6 / 4d6 less / the first creature hit each turn while raging has Disadvantage on attacks at others and they resist its damage until its next turn | traits / engine flag `ext.protectors` |
| Battle Master (Fighter 3) | Superiority Dice (4 d8; 5 at 7, d10 at 10), short rest; Trip, Menacing, Pushing, Distracting Strike, Goading as variants spending one die on the first hit; Riposte as a reaction; Precision and Disarming not modelled | pool, variants (`ext.maneuver`), `ext.riposte` |
| Turn Undead (Cleric 2) | Channel Divinity: undead within 30 ft, Wis save or Frightened (and Incapacitated, 2024) for a minute, ended by damage: played as Incapacitated with `endsOnDamage` (the Hypnotic Pattern shape); Sear Undead and Destroy Undead not modelled | action; `ext.targetTypes` (Hold Person's existing key) now also filters an area's catch in `doAction` and prices the others at 0 in `v2Value` (`typeOk`) |
| Metamagic: Quickened Spell | Sorcery Points (level), 2 a cast: a bonus-action copy of a damage cantrip and of the action spells worth it; the one-slot-spell-a-turn rule is already kept (`reserveSlot`) | pool, actions |
| Spirit Shield and Pact of the Chain (the dropped sheet features) | Spirit Shield above; Pact of the Chain needs Help (Phase 11) and stays out, with that reason in the coverage table | |

Not modelled, with the reason in the coverage table: Mage Slayer, Inspiring Leader (temporary hit points after a rest: no per-fight temporary hit point grant yet), Dual Wielder's extra attack,
Twinned and the other Metamagic options, Vow of Enmity and Sacred Weapon (Channel Divinity riders), Precision and Disarming, Cunning Strike Withdraw.

**AI.** Nothing new is a veto. Variants and actions are priced by the existing terms (`expected` with `kAc`, the bonus layer, the reaction layer, the vocabulary terms `v2Guards`, `kAuraSave`).
Two estimates learn the new rules so the currency stays right: `expected` reads `ext.dieFx` (Hew is a passive the planner does not price: it only adds swings), and a maneuver variant's rider is priced by the rider terms already there
(once, on the first hit: `ext.maneuver`). Sentinel and Reactive Strike are dangers the movement planner counts only as plain opportunity attacks; a term for them (with its weight in `AI_BASE`) is
added only if a harness row shows the party walking into them. Harness: `node tests/ai-compare.js 200 '^FEAT'` (each feature on and off on the same sheet, same seeds).

**Validation.** Sheets made for checking, never used to tune: `tests/sheets/heldout/` (a typed sheet for every PHB class at levels 5 and 10, with the subclass, feats and fighting style
a player would take), read by `node tools/feature-coverage.js`, which prints, per class and level, each combat feature as modelled, counted (in the sheet's numbers), or not modelled with the reason.

### As built (Phase 9)

- `FEATURES` (`js/sheet-reader.js`), `applyFeatures` (two phases: on the weapon actions right after they are built, so variants copy the finished lead; and after the spell list), `featureLedger`
  (`ext.features`: every named feature as modelled / counted / not modelled / no fight rule, with the reason; the sheet notes say the counted and not-modelled ones). `namedFeatures` reads the feature list,
  "Feats: / Features: / Species Traits: / Fighting Style: / Maneuvers: / Metamagic: / Invocations:" lines (`featNames`), Foundry feats, D&D Beyond traits and the facts' `features`; the class-feature reader's
  `ent` reads `featNames` too. An entry may come with the level when the sheet names no features (`auto`) or with the subclass (`sub`: Battle Master).
- Engine flags: `ext.dieFx` (`rollDiceFx`/`avgDiceFx`), `ext.afterAttack` (`u.atkSeq`, `isAttackAction`), `ext.hew` (`hewFrom`, `u.freeBonusSeq`), `ext.sentinel` (`sentinelStrike`, `this.sentinels`, the Disengage and
  Halt rules in `moveAlongSteps`), `ext.protectors` (`t.protBy`, `protBy`), `ext.auraImmune` (`auraImmuneOf` in `conds` and `fearOf`, `this.auraImm`), `ext.maneuver` (one die on the action's first hit: `this._manUsed`,
  scoped by `resolveSwings`), `ext.evasion`, `ext.targetTypes` also on an area's catch (`typeOk`), a spell's `ext.resource` (Quickened Spell). Each is null or absent without the feature, and
  every hook tests it first: no hash day moved (open, learn, blind, `PREFIGHT=0` identical after every item).
- Vocabulary (`docs/custom-mechanics.md` E): `targetAlly`, `targetWithin`, `buffOn`, `spell`; `reduce` with dice and on `allyDamaged`.
- Not modelled, each with its reason in the ledger: Mage Slayer, Inspiring Leader, Dual Wielder's attack, Pact of the Chain (Help, Phase 11), Cunning Strike Withdraw, Metamagic other than Quickened, Channel Divinity riders
  (Sacred Weapon, Vow of Enmity, Guided Strike), Sear and Destroy Undead, Precision/Goading/Disarming and the other maneuvers, Wild Shape (Phase 13), Indomitable, Cutting Words, Arcane Ward, Weapon Mastery when the
  sheet's weapons carry no mastery property, Gnomish Cunning (no per-ability save Advantage), and the rest the held-out sheets listed.
- AI: no new weight was needed. The 2014 power attack is a variant v2 picks by expected value against the AC it knows (test: taken against AC 9, not against AC 20); maneuver variants are priced by their riders;
  the off-hand and Polearm Master attacks by the bonus layer; Turn Undead's area by `v2Value` (0 on a creature of another type). Not priced (they only add): Hew, Sentinel and Reactive Strike as dangers, a
  `reduce` guard (`v2Guards` prices `redirect` only), Evasion in damage estimates. A term for any of them needs a harness row that shows a wrong choice first.

### Results (Phase 9)

- Held-out sheets (`runs/phase9/coverage-heldout-run1.md`, then `coverage-heldout.md`): run 1 found 79 modelled, 16 counted, 128 not modelled; its misses were mostly causes, fixed in 9.7
  (named lines unseen by `ent`, species-trait lines not read at all, spells not in the ledger, two features applied but not marked) plus features that fit existing shapes; run 2: 117 modelled, 19 counted, 85 not modelled, every one with its reason.
- `node tests/ai-compare.js 200 '^FEAT'` (plain → features, party win, open / learn / blind): FEAT1 4 Ogres and a Hill Giant 100 / 100 / 99.5 → 100 (damage taken 99–111 → 65–68); FEAT2 undead 100 → 100
  (taken 37–49 → 30–36, Turn Undead cast 0.15–0.58 a day); FEAT3 2 Mages and 4 Bandits 7.5 / 1.5 / 4 → 20 / 15 / 15; FEAT4 the hard day 68.5 / 56 / 57 → 88.5 / 85 / 88.5.

## Witch Bolt (2024)

Rules (2024 Player's Handbook): range 60, ranged spell attack, 2d12 lightning on a hit, concentration up to 1 minute. On each later turn a Bonus Action deals 1d12
lightning to the target automatically, even if the first attack missed. The spell ends if the target is ever beyond its range or has total cover from the caster.
Upcasting raises the first hit only. Attacking or casting a spell without concentration does not end it.

Shape: spell data `ext.arc` (the follow-up dice) and `ext.hold: 10`. `spellActions` (`base.js`) adds a bonus action `<id>~arc` (`ext.arcOf`) beside the spell;
it is not a spell (no slot, no Counterspell). Casting sets `u.arc = { id, t, turn }`; the follow-up is `arcStrike`; `arcCheck` (after a creature's step, a push, a
teleport and at the end of each turn) ends the spell when the target is gone, out of range or behind total cover; `endConcentration` clears it.
Data saved before this (`ext.onHit.dot` on a spell named Witch Bolt) is read as the new shape.

AI: casting is worth the hit plus the follow-ups still to come (`w.arc` × expected rounds, at most `w.arcMax` and the rounds the target is likely to last (HP ÷ the side's focus damage), capped by its HP); the same value is what a
running one is worth to keep (`v2Holding`) and what a foe gains by breaking it (`concValue`). The follow-up is priced as automatic damage and competes with the
other bonus actions. Not modelled in scoring: a move that would leave the range is not penalised beyond what the rules then take away.

## Phase 10: light, sight, invisibility and hiding (December 2026)

Sizing first (the full note is `runs/light/DESIGN.md`, kept on Zaki's PC): darkvision is on 33 of 47 SRD monsters and two of Zaki's PCs, but
every fight was played in bright light with no setting to change it, so none of it could matter. Invisibility (SRD Mage, Lich, a dragon
fixture) and Fly (Mage) were skipped spells; Sunlight Sensitivity (4 monsters) was dropped; Hide never fired in Phase 0's 48 test fights,
because only walls could hide anyone. The minimal model that captures most of the fight impact is below; left out on purpose: guessing a
hidden creature's square, the Search action as an option (passive Perception finds), cover from creatures, Blink/Etherealness, dousing
torches, light from the Light cantrip.

### Rules (engine, not AI)
- **Senses** `u.senses = { dark, blind, tremor, truth, devil }` (feet; `sensesOf`, `base.js`) from `ext.senses`, written by the parser from the
  Senses line and by the sheet reader (Darkvision 60, Superior 120, Devil's Sight 120, Blind Fighting blindsight 10). `ext.blindsight: true`
  without a range is blindsight 30. Passive Perception: `ext.passive`.
  A sheet also gives its senses outside the feature list, and each reader takes them (`f.senses`; the longer range wins): D&D Beyond JSON from
  its `darkvision`/`blindsight`/`tremorsense`/`truesight` modifiers (the largest `set-base`/`set`/`sense` value plus any `bonus`), Foundry
  from `attributes.senses` (or `.ranges`), a text or PDF sheet from a line that is only a senses list ("DARKVISION 60 ft",
  "Passive: DARKVISION 60 ft", "Senses: Darkvision 60 ft., Blindsight 10 ft."; never from running text), the Claude route from `senses`.
  Not read: D&D Beyond's hand-set `customSenses` (no sample to check its ids against).
- **Light**: the encounter field `light` (absent = bright, as before; `'sun'` bright sunlight; `'dim'`; `'dark'`). In dim or dark light a
  creature without darkvision carries a torch (bright 20 ft from its body, dim 20 ft more, stopped by walls). `lightAt` (0 dark, 1 dim,
  2 bright, 3 sunlight) is kept per position version. Zones: Darkness (`ext.zone.dark`, magical darkness), Daylight (`ext.zone.light`:
  sunlight 60 ft, dim 60 ft more; ends a Darkness of 3rd level or lower it overlaps).
- **Sight** `seesAt(o, x, y, n, alt)` / `sees(o, t)` (`grid.js`): walls and high ground block; blindsight, tremorsense (target on the ground)
  and truesight see within range; a Blinded creature sees nothing else; a fog on the line hides, magical darkness too unless truesight or
  Devil's Sight; a dark square needs darkvision in range; the Invisible condition (Hide gives it) needs truesight or blindsight in range
  (See Invisibility: truesight for that). With no light rule in the fight (bright, no dark/fog/light zone, nobody invisible or blinded)
  `seesAt` is the plain line of sight.
- **Unseen attackers and targets** (2024): Disadvantage on an attack against a target the attacker can't see, Advantage against one that
  can't see the attacker; `attackRoll` and `hitChance` read `sees` in place of the Invisible/Blinded entries of the condition lists.
  The ranged-in-melee Disadvantage needs the enemy within 5 ft to see the attacker.
- **Targeting**: an attack needs the target's location (a clear line, the target not hidden); an effect that does not roll to hit needs
  `sees` ("a creature you can see"); areas catch whoever is inside. Fog Cloud therefore no longer stops attacks into or out of it: a creature
  in fog is unseen, so attacks cancel to straight rolls, and "you can see" spells can't target it (moves play where it is cast, on purpose).
- **Hide** (2024): every enemy must be unable to see the square (`seesAt`); an Invisible creature can always try. The total of the Stealth
  check is the DC to find it: an enemy within 5 ft finds it, so does one that can see the square with a passive Perception at least that.
- **Spells**: Darkness, Daylight, Invisibility (ends when the target attacks, deals damage or casts: `ext.breakOnAct`), See Invisibility, Fly
  (`grantFly`). Sunlight Sensitivity (`ext.sunSens`): Disadvantage on attack rolls in sunlight.

### AI (weights in `AI_BASE.light`)
- `kSenses(u, e)`: open real; learn and blind: own side real, a foe's prior darkvision 60 for a monster and none for a PC, nothing else;
  learn reads the real senses once e has attacked this fight. A hidden creature is in no target pool, in any mode.
- `hitChance` reads sight (through `kSenses`), so advantage and disadvantage from light are priced like any condition.
- Where to stand: an attack's value from a square is scaled by its hit chance with the sight from that square (`v2SightMod`, through the
  `rollAt` path), and each foe's damage on a square by its hit chance seeing us there or not (`light.sightDanger`; only a square the foe has a line to).
- Obscuring zones (Fog Cloud, Darkness, Daylight): `v2ObscureValue` (replaces `v2FogValue` and `w.fogRounds`): the zone is laid on the sight arrays
  for a moment; every foe/ally pair's damage is rescaled (attack rolls × `light.advMult`/`disMult`; a caster's non-roll damage, `1 − rolls.casterAtk`,
  loses `light.sightShare` of itself while it can't see), the foes' loss less ours × `light.obscureRounds` (2.2, the old fog factor). Fog Cloud
  between a fighter and a goblin is now worth about nothing (both unseen: the rolls cancel); Darkness around a Devil's Sight caster is worth casting.
- Invisibility: the 'Invisible' buff value counts the foes' Disadvantage and its own Advantage (`v2AdvGain`); Invisibility (`breakOnAct`) one round.
- A hidden foe is in no target pool (`v2PoolFor`), in any knowledge mode.
- A hidden foe inside an area is still caught (December 2026 fix; before it, leaving it out of the pool also left it out of the effect). `areaAt`
  returns it apart, as `unseen`: nothing aims at it or counts it in a value, `doAction` adds it to the targets as it does `friends`. Only for a
  stated template (`ext.area`; a guessed one is a target count, so "creatures you can see" stays so), and not for an instant area that picks its
  creatures (`selective` without a lingering zone: the caster cannot pick one it does not know is there).

### What it changed (Phase 10 results)
- Hash days moved on purpose: Sacred Flame and other "a creature you can see" spells no longer target a Mage under Greater Invisibility; a hidden
  creature an enemy walks into view of stays untargetable unless found; blindsight has its range and needs a line clear of walls; the SRD Mage's
  start state lists Invisibility and Fly; it no longer spends a turn on Invisibility in place of a Fireball; a Druid drops Fog Cloud on a Mage (its
  "you can see" spells are lost in it); a hidden Rogue's Advantage is priced in a foe's danger squares.
- `^LIGHT` (200 runs, open/learn/blind, bright vs the encounter's light, AI light terms off vs on): the rules move fights (a torch-lit party vs
  goblins and bugbears in the dark: rounds 4.6 → 6.6, damage taken 54 → 92 a day, the goblins hide 4-6 times a day; kobolds and a Wight in sunlight:
  taken 23 → 10), but every row stays at its win rate and the AI terms on vs off are level within noise. The terms are in place and priced in one
  currency; none of the six rows shows a wrong choice they fix, so their weights stay 1.
- Saved day files and party files made before Phase 10 have no senses: every creature in them carries a torch in the dark (so a dark fight with
  them plays like a bright one). Re-adding a monster from the Library or re-importing a sheet gives it its senses; Zaki's party file now has
  Tacitus's and Niko's darkvision.
- Not modelled: guessing a hidden creature's square, the Search action as an option, cover from creatures, Blink and Etherealness, dousing a
  torch, the Light cantrip, Fly on another creature priced by the AI (it plays when cast), the War Table does not shade the board for dim or dark light.

## Map features: painted light, hazards, fire, auto-placement (December 2026)

The War Table's map was walls, difficult ground, low cover and height. This adds what a battle map usually has besides: light that is not the
same everywhere, light sources, burning or corrosive ground, things that catch fire, and a way to set the creatures out sensibly. All of it is
opt-in per square: a map without the new fields plays exactly as before (every play hash stays), and the day file format does not change
(maps live in the War Table's saved layouts, not in day files; old layouts load, they just have none of the new fields).

### The cell model (`layout.terrain.cells["x,y"]`, beside `t` and `h`)
- `lit`: `'dark' | 'dim' | 'bright' | 'sun'` — the light on that square before light sources, in place of the encounter's Light. A lit room in a
  dark dungeon, a sunlit clearing, a shadowed alcove in a bright hall.
- `lamp`: feet of bright light from a source on that square (a torch or a brazier, 20; a lantern, 30); dim light as far again (as a torch, 2024).
  Walls stop it (the same line test the carried torches use).
- `hz`: a hazard on the ground: `'fire'` (burning ground, coals or brush: 1d10 fire), `'acid'` (a pool, 4d10 acid), `'lava'` (10d10 fire), the
  DMG's improvised-damage tiers. Data in `HAZARDS` (`base.js`): dice, damage type, the light a burning square sheds (fire and lava: bright 10 ft, dim
  10 more), whether it spreads. A creature takes it when it enters the square (each step of a walk, a push, a teleport landing) or starts its turn there,
  at most once a round per hazard kind, like a damage zone. Not while in the air (`alt` > 0). Damage goes through `damage` (resistances, immunities).
- `fuel`: the square can burn (dry brush, a wooden floor, hay). Fire spreads only over fuel.

### Fire (rules, `core.js`; `FIRE` in `base.js`)
- Ignite: an area attack that deals fire damage (Fireball, Burning Hands, a red dragon's breath) sets every fuel square in its area alight.
- Spread: at the start of each round every burning fuel square sets each fuel neighbour (4 sides) alight with chance `FIRE.spread` (0.5, the seeded
  roll), and burns out after `FIRE.burn` rounds (3), leaving bare ground. A painted fire on a square with no fuel (a fire pit, a burning oil slick) burns all fight.
- The state is `this.fire` (per square: rounds burnt, -1 burnt out), set up per fight from the painted map; nothing is rolled unless fuel is on fire,
  so a map without fuel draws no extra random numbers. Replay: `zone` events with `zkind: 'fire'` (new flames) and `'ash'` (burnt out).
- Not modelled: the Burning hazard on creatures (1d4 a turn until put out with an action; SRD 5.2), smoke, water putting fire out, fire climbing walls.

### Light (`grid.js`)
- `lightMap` starts from `T.litBase` (the painted `lit`, else the encounter's light), adds sunlight zones, the lamps and burning squares (precomputed
  in `T.lampMap` when the terrain or the fire changes), then the carried torches, then magical darkness. `sightOn` and the torch rule see a painted
  square darker than bright (`T.darkAny`) or in sunlight (`T.sunAny`) as they see the encounter's light. With no painted light the map is null, as before.

### AI (weights in `AI_BASE.map`; terms, not vetoes)
- `v2Danger`: `at(x, y)` adds the hazard on the body's squares (its expected damage through `kMult`, × `map.hazardStay`): a turn that ends in fire
  is hit again as the next one starts. `haz(path)` prices the hazards a walk passes through (each kind once, × `map.hazardPath`) and sits beside the
  opportunity attacks in the option score. A square the fire will likely reach next round counts its share (`map.fireNext` × the spread chance).
- Pushes: `v2PushValue` adds the hazard the target lands in (× `map.pushHazard`), as it does for our own damage zones.
- Igniting: a fire area's value adds, for each foe standing on fuel it would set alight, one hazard hit × `map.ignite` (our own creatures near
  the fire see it through `fireNext` and move).
- A walk through a hazard that may drop the creature before it acts loses the action with it: the option's value × `v2DropChance` of the walk's
  hazard damage × `map.walkDrop` (found on the Lava cavern: a Cleric walked into lava to cast Spirit Guardians and dropped first).
- Light: painted light and lamps are read by the sight terms that exist (`canSee`, `v2Danger`'s sight term), nothing new.
- Not a rule: hazards are on the map, seen by both sides, so they are read directly (not other-side facts; no `k*` accessor).

### Auto-placement (`autoPlace`, `encounter.js`; `TacEngine.autoPlacement`)
- The War Table's "Auto-place" button asks the engine where each creature should start and writes it into the layout's positions (the user can still
  drag); it does not run inside a fight, so nothing plays differently unless it is used.
- Each side keeps its half of the map, the starting distance as the gap between the front lines. Each creature (largest first, then the front line,
  then the back line) takes the free square that scores best: front-liners near the front, back-liners (`backLine`) `map.place.backFt` behind it;
  for a ranged creature cover or a wall between it and the other side and higher ground; never a hazard (a large price), fuel and a dark square
  without darkvision priced; and a step apart from allies (`map.place.crowd`, against area attacks). Weights in `AI_BASE.map.place`.

### Presets (`data/maps.js`)
- Shapes may now name the new fields (`MAP_OVERLAY`): `'fire' | 'acid' | 'lava'` (hazard), `'fuel'`, `'lamp'` (20 ft) and `'lamp30'` (30 ft),
  `'lit-dark' | 'lit-dim' | 'lit-bright' | 'lit-sun'`. These merge into a square; `'wall' | 'difficult' | 'cover' | 'open'` and heights replace it
  as before. A preset may set `light` (the encounter's Light it is made for; picking it sets that on the encounter).
- New: Burning village, Torchlit crypt (dark), Lava cavern (dark), Hilltop, Acid marsh, Night camp (dark).

### The War Table
- A second row of tools: Fire, Fuel, Acid, Lava, Torch (click again to take it away), Light with a level select; Erase clears a square of everything.
- The board is shaded from `TacEngine.lightPreview` (the light as the fight starts, torches where the creatures start): dim and dark squares
  darker, magical darkness darkest, lit squares a faint warm glow; nothing when every square is bright. The replay keeps that start-of-fight shading.
- The replay draws spreading flames (`zkind: 'fire'`) and burnt-out squares (`'ash'`) from the events; painted features are drawn with the terrain.
- "Auto-place" beside "Reset positions".

### Height on the preset maps
- Most presets have raised or lowered ground (`data/maps.js`); open field, corridor and burning village stay flat. A numeric shape keeps what stands
  on a square, and a later wall, rubble or cover keeps the ground's height.
- Drawn as ledges (`war-table.js` `drawLedges`): a rock face and shadow in the lower square, a lit lip on the higher one, one "+5 ft" per stretch.
- Sight from the air (`canSee`): outside planning, a creature in the air looks from the height it is at, when the map has height. It looked from
  the ground, so a flyer that planned a shot over a rise found no target when it aimed again and lost its turn, turn after turn.

## Phase 11: grapple, shove, Help, escape, dragging, mounts (December 2026)

Done when a Barbarian pins a Mage, a Rogue gets Help and a Bugbear grapples the Wizard in scripted fights, and the table is no worse.
Rules are the 2024 text (Rules Glossary: Unarmed Strike, Grappled, Help, Mounted Combat). Harness: `^MAN`, `^MOUNT`.

### Rules (engine, not AI)
- **Unarmed Strike: Grapple and Shove** (`core.js` `manDo`). Every party member (`isPC`) has both as a way to use one attack of its Attack
  action (`manActsOf`, `base.js`: not in `u.actions`, nothing is exported). Monsters grapple and shove only as their statblock says (`ext.grapple`,
  pushes), as before. Target within 5 ft, no more than one size larger. It makes a Strength or Dexterity save (the better of the two) against
  `ext.grappleDC` (8 + Str mod + PB, written by `build-party.js` and the sheet reader; a file without it uses 8 + the better of Athletics and the
  Strength save). Grapple: Grappled, escape DC = that DC. Shove: pushed 5 ft straight away (`push`) or Prone, the shover's pick. With Extra Attack the
  other swings of the same action are made with its best melee weapon (`a.manRest`).
- **Grappled (2024)**: speed 0 (as before), and now Disadvantage on attack rolls against anyone other than the grappler (`attackRoll`, `hitChance`).
  The grapple ends when the grappler is Incapacitated or the two are further apart than the grapple's reach (`grappleInfo.range`: 5 ft for an
  Unarmed Strike, the attack's reach for a statblock grab; before, always 5 ft).
- **Dragging**: a grappler that moves takes what it holds along (the held creature is put in the square the grappler's body just left or the
  nearest free square next to it; being moved provokes nothing; hazards it is dragged into hit it). Every foot costs the grappler 1 extra foot unless
  the held creature is Tiny or two sizes smaller, or the grappler has `ext.dragFree` (the Bugbear's Abduct, parsed from "needn't spend extra
  movement to move a creature it is grappling"): `speedOf` halves. Before, a grappler that walked off just let go.
- **Advantage against what it holds**: `ext.advGrappled` on an attack ("with Advantage if the target is Grappled by the bugbear").
- **Escape** (2024): an action; Athletics or Acrobatics (the better, `escapeBonus`) against the escape DC. The War Table's "When grappled" stays:
  `always` / `never` force it; `smart` (the default) now lets v2 decide (below) instead of escaping only from a swallower.
- **Help** (2024, Assist an Attack Roll): an action; an enemy within 5 ft; the next attack roll by one of the helper's allies against it has Advantage;
  gone at the start of the helper's next turn (`t.helped = { team, by, until }`, spent in `attackRoll`). Every creature can Help.
- **Mounts** (Mounted Combat): `ext.rides = { id, ctl }` on an encounter creature names another creature of the same encounter by template id (the
  i-th rider rides the i-th mount), `ctl` `'controlled'` (default) or `'independent'`. The rider must be smaller than the mount. At placement the
  rider takes the mount's space: `u.mountedOn` / `m.rider`, the rider's body is the mount's (`u.n = m.n` while mounted; its size for the rules stays),
  occupancy counts the pair once, areas and reach measure from the mount's squares. Controlled: the rider moves with the mount's speed on its own turn;
  the mount acts then (`mountAct`): it Dashes when the rider has nothing in reach otherwise (the rider moves twice the mount's speed), else Dodges
  (Disengage is not modelled); its own place in the initiative is skipped (the rules move it to the rider's). Independent: the mount plays its own turn
  and carries the rider; the rider's own movement is 0 (it acts from the saddle). Falling off (2024): the mount at 0 HP, removed or knocked Prone
  (the rider's Reaction lands it on its feet, else Prone), or moved against its will or the rider knocked Prone (DC 10 Dexterity save or fall off,
  Prone): `dismount` puts the rider in the nearest free square within 5 ft. A flying mount carries its rider's height.
- Left out: Disarm (not a 2024 rule), squeezing (see "Size as a real rule"), jumping, Tiny creatures sharing a square, mounting or dismounting by
  choice mid-fight, the party on mounts (no Find Steed; `ext.rides` works on the party side in the engine, the War Table only offers it to foes),
  Mounted Combatant, a free hand for grappling, carrying a grappled creature through the air, a controlled mount's Disengage, opportunity
  attacks choosing between rider and mount (the one that moves is attacked), a rider's own fly speed on a flying mount.
- The War Table's creature panel has "Rides" (another creature of the encounter) and controlled / independent for foes; the day export
  ignores `ext.rides` like any other creature extra.

### AI (weights in `AI_BASE.man`; terms, not vetoes)
- Option kinds in `v2TurnInner`: the Grapple, Shove (prone / push) and Help are plans like any action (`pl.man`), valued once per target and
  offered from every square in reach; Escape is an option at the creature's square.
- `v2GrappleValue(u, t)` (also added to a statblock grab's value): the chance it lands (t's better save) × rounds held (`man.rounds`, capped by the
  chance t escapes each round) × [ t's attack-roll damage aimed at others × the Disadvantage it now has (`man.dis`) + its damage on creatures it
  could only reach by moving (`man.pin`) + u's own next swing it can no longer walk away from (`man.hold`, × `man.holdBack` for a back-liner) +
  the advantage u's own `advGrappled` attacks get + Restrained's price for a grab that restrains ].
- `v2ShoveValue`: Prone = `v2Expose` × `vocab.proneExpose` (× `man.rounds` when t cannot stand: grappled), push = `v2PushValue` (out of reach, a fall,
  a hazard), the better one; × the chance it lands. Both plus `a.manRest`'s weapon swings at their expected value.
- `v2HelpValue`: the best ally's `v2AdvGain` with its hardest-hitting attack roll on t (one swing) × `man.helpNext` (the chance it is that ally's
  next attack on t).
- `v2EscapeValue`: the chance (its Athletics or Acrobatics against the escape DC) × what a round held costs it: a swallower's next bite,
  Restrained's price, its attack rolls at anyone but the grappler at Disadvantage (× `man.dis`), and for a melee creature the foes it cannot walk to
  (× `man.pin`), for a back-liner the grappler's damage (× `man.holdBack`). Offered only with "When grappled: smart".
- Grapplers move at half speed (dragging); `v2LetGo` also weighs letting go (the turn at full speed less the grapple's value × `man.letGo`).
- Maneuvers are only offered on foes it can reach this turn (speed + 5 ft). They are touches: no grapple or Help from the air at a creature
  out of reach (`touchPl`). A grapple's or shove's other swings meet the square's sight and aura terms like any attack (`pl.restPl`) and a
  known retaliation (`v2Retal`).
- A creature known to teleport (`kTeleport`, `knowledge.js`: open and its own side read the kit, learn once it has been seen teleporting,
  blind never) is held for `man.tpRounds` (0.25) rounds, not up to `man.rounds`.
- Mounts: the rider's reach map uses the mount's speed and body; a rider never weighs its own Dash; nothing new is scored.

### As built: calibration and results
- `man.hold` / `man.holdBack` are 0 by outcome: at 0.25 / 0.6 the party grappled the 2014 Mages of `^MAN1` (0.99 a day) and won less
  (63.0 → 54.0 ± 3.5 %, 200 runs, open; at 0.1 / 0.3: 59.0): the Mages Misty Step out and cast save spells, which a grapple does not touch, and the
  Barbarian gave up a Greataxe swing for it. Against the 2024 SRD Mages (`^MAN6`, Arcane Burst attack rolls) the same weights went 34.0 → 30.0.
  At 0 the party still grapples where Disadvantage or the pin pays (0.1–0.3 a day on the `^MAN` rows), and every row is within noise of the
  weights-off arm.
- Pre-existing, not changed here: a "Melee or Ranged" thrown weapon kept as an alternative (the Bugbear's Light Hammer) is read as a ranged
  attack, so it has Disadvantage beside a foe even inside its reach ("Thrown weapons up close" in the backlog); the bugbear's Advantage against
  what it holds shows when it holds its prey 10 ft away with its reach-10 Grab. Arcane Burst ("Melee or Ranged", one range) also takes the
  ranged-in-melee Disadvantage within 5 ft.

## Phase 12: spell coverage (December 2026)

Goal: over 90% of the 2024 PHB spells of level 0-5 (a level 1-10 caster) have a combat model or an explicit "no combat effect" mark,
measured by `tools/spell-coverage.js`. Everything new is behind its own `ext` field, so play without these spells does not change.

### Batch 1: existing shapes (data only)
`js/spell-data.js` entries in the shapes the engine already has (attack, save, zone, held bonus-action attack, buff, debuff, heal).
Where a spell's text says more than the shape can, the entry models the main effect and its comment says what is left out.
Walls without new terrain: Wall of Force and Resilient Sphere are removals (the creature is shut away; `ext.remove`), the damaging walls are zones.
Spells with no effect in a fight are listed in `SpellNoCombat` (same file) and noted as such, not as "not modelled".

### Batch 2: new rules (design note)
All are `ext` fields copied onto the buff by `addBuff`; the AI prices each with a term in `AI_BASE.spell` (never a veto).
- **Smites** (`ext.smite = { dice, up, type, rider, save }`): the 2024 smites are all cast as a bonus action right after a hit, Divine Smite's
  shape. A creature with several picks the best at that moment: the dice's value plus `spell.rider` × the chance the save fails × what the
  condition is worth (`effectValue`) while it lasts. One smite a turn, as before.
- **Haste** (`ext.haste`): +2 AC, advantage on Dexterity saves, speed doubled, and one extra weapon attack after its action (one swing, from where
  it stands; the extra Dash/Disengage/Hide is not modelled). When the spell ends the target is Incapacitated with speed 0 until the end of its
  next turn. Worth: `spell.haste` × the target's one-swing damage × rounds, plus the AC.
- **Slow** (`ext.slowed`): speed halved, -2 AC and Dexterity saves, no reactions, one attack a turn, and an action or a bonus action, not both.
- **Enlarge/Reduce** (damage ±1d4 on weapon hits): the size change on the grid is not modelled.
- **Levitate** (`ext.speedMult` 0): a failed Constitution save holds the creature up; it cannot move. Extra worth: `spell.pin` × its damage when it
  fights in melee and has nobody in reach.
- **Cure** (`ext.cure = [conditions]`: Lesser and Greater Restoration, Dispel Magic with `ext.dispel`): cast on an ally; it removes harmful effects
  with those conditions (a dispel: every spell effect a foe put on it; above the slot's level an ability check, DC 10 + level). Worth:
  `spell.cure` × the ally's round × the rounds it would stay. Dispelling a foe's own buffs is not modelled.
- **Spare the Dying** (`ext.stabilize`): a creature at 0 HP stops making death saves. Worth: its chance of dying × `spell.stabilize`.
- **Heroism** (`ext.heroism`): temporary HP equal to the caster's modifier at the start of each of the target's turns; immune to Frightened.
- **Barkskin** (`ext.acMin`), **Blade Ward** (`ext.atkPen`: attacks on it subtract the die), **Warding Bond** (`ext.share`: the caster takes the same
  damage), **Protection from Evil and Good** (`ext.guardTypes`: those creature types attack it with Disadvantage).
- **Prayer of Healing** (`ext.restHeal`): never a turn option; cast at a short rest (a level 2+ slot, up to five creatures).

### As built
Coverage (`node tools/spell-coverage.js`): levels 0-5 went from 113 of 309 modelled (37%, nothing marked) to 280 of 309 (91%): 197 modelled,
83 marked "no combat effect". Counting only the 233 spells the coverage list tags as doing something in a fight, 196 are modelled (84%); of the other
37, 29 are open and 8 are marked (Guidance, Raise Dead, Reincarnate, Teleportation Circle and the like).
`^SPELL` rows (200 runs): no row worse beyond noise; the party with the new spells wins about as often as without (within 2 SE). v2 casts Haste,
Cloud of Daggers, Warding Bond, Spare the Dying and the new smites; it seldom or never picks Slow, Grease, Levitate, Heroism, Aura of Vitality or the
cures in these fights, where its other options are worth more. Open: calibrating those weights; walls as terrain; Enlarge/Reduce's size change and
Reduce on a foe; dispelling a foe's own buffs.

## Spell verification (December 2026)

The reference list is `docs/spells-2024.json` (`tools/build-spells.js`); `tools/spell-check.js` compares every spell model with it and
`npm test` fails on a difference without a reason in `tools/spell-known.js`.

One new rule, from the text of Charm Person, Charm Monster and the Dominate spells: the target saves with Advantage when you or your allies are
fighting it, which every target in a simulated fight is. `ext.foeAdv` on the action: `saveRoll` rolls with Advantage, and `kAdv` counts it in every
knowledge mode (it is the caster's own spell, not a fact about the target).

## The rest of the spells (December 2026)

Follow-up to the spell verification. Every spell on the 2024 list falls into exactly one of three places, and `npm test` checks it:
1. a model (`SpellData` or the sheet reader's `CUSTOM`);
2. `SpellNoCombat`: nothing it does matters in a fight;
3. `SpellUnmodelled` (`spell-data.js`, name → reason): it matters, and the War Table cannot play it. The parser and sheet reader print the reason.
   Long casting times (cast before a fight: add the creature or effect to the encounter by hand), shape changes, barriers and travel go here.

### New effect flags (rules, not AI; each is behind its own `ext` field)
`also` (extra conditions with the main one), `breakConc` (a failed save ends concentration), `missHalf` (half these dice on a miss),
`later` (more dice at the end of the target's next turn), `burst` (an area round the target after the attack or a smite), `thenOn` (the next failed
repeat save worsens the condition: Sleep), `explode` (a maximum die rolls again), `hpGate`/`hpTiers` (Power Word Stun and Kill, Divine Word),
`duel` (Compelled Duel: Disadvantage against others), `sanctuary` (an attacker saves or loses the attack; ends when the ward attacks or casts),
`upBuff` (buff numbers by slot level), `onHit.pull`, `onHit.flee`, `distinct` (each attack a different creature), `oncePerTurn` (Resistance cantrip),
`zone.halve` (Spirit Guardians' halved speed), `smite.replace` (Lightning Arrow), `endCure` (a heal that also ends conditions),
`failDmg` (damage again on a failed repeat save), `grantDark` (Darkvision), `realTypes` (Stoneskin: only the listed physical types).
Also fixed: a spell rider with "repeat the save each round" now keeps the caster's save DC (it was 99, so the repeat never succeeded).
Weight `extra` scales the added damage of `burst`/`later`/`missHalf`.

### AI (weights in `AI_BASE.spell`; terms, not vetoes)
`duel` × the target's damage a round × the duration; `sanctuary` × the chance an attacker fails × the damage coming at the ward; an HP gate is
worth the kill (or the stun) when `kHp` is at or under the line, else its other dice; `burst`/`later`/`missHalf` add their expected damage.

## Phase 13: shape-change (December 2026)

Scope: **Wild Shape** (with the Circle of the Moon's changes) and **Polymorph**, to the 2024 rules.

Rules as built. In 2024 a changed creature keeps its Hit Points and gains Temporary Hit Points (not a second HP pool, as the
plan assumed). Wild Shape: a bonus action; temporary HP = druid level (Moon: 3 x level); Moon AC = the higher of the beast's and
13 + Wis; CR cap 1/4 (levels 2-3), 1/2 (4-7), 1 (8+), Moon level / 3 (at least 1); it keeps Int, Wis, Cha, class features and
concentration but casts nothing; it ends by a bonus action, being Incapacitated, 0 HP or death. Uses 2 (3 at level 6, 4 at 17),
all back on a long rest (the one use a short rest gives back is not modelled). Polymorph: Wisdom save, concentration, the whole
stat block is replaced (HP kept), temporary HP = the beast's HP, no spells; ends on a target with no temporary HP left, or with
the concentration. A willing target gets no save. Temporary HP left over stay (the normal temporary HP rule). Forms end with the fight.

Forms: the four beasts in the SRD library (Giant Rat, Wolf, Dire Wolf, Giant Spider), `SHAPE_FORMS` in `js/engine/shape.js`.

How. The same unit gets the form's body (actions, AC, saves, speeds, senses, size) and its own is kept in `u.shape.was`
(`shapeInto`/`shapeBack`). Same uid, so initiative, buffs and concentration need nothing. A bigger body takes the nearest square
it fits; a form with none is not taken. Mounted, swallowing or swallowed creatures cannot change. Action: `ext.shape =
{ kind: 'wild' | 'polymorph' | 'revert', ... }`. The concentration spell a Wild Shaped druid holds stays listed, unusable.

AI (`AI_BASE.shape`). Wild Shape is a bonus option worth (the form's expected damage a round - its own) x `rounds` + the temporary
HP gained x `temp`. Revert is the same difference the other way (own spells against the form's bite), no vetoes. Polymorph on a foe
is the chance the save fails x (its damage a round - the beast's) x the rounds the rest of the fight takes (at most `rounds`) x
`concKeep`, less the temporary HP it hands the target, through Legendary Resistance like other control. A lone foe is worth
nothing to Polymorph (the beast's temporary HP go at once). The AI does not Polymorph allies: the biggest bundled beast is CR 1.
The slot levels a Wild Shaped caster cannot use cost `slot` (0.75) each.

Results (`node tests/ai-compare.js 200 '^SHAPE'`, party of four, level 5). A druid in the party, with and without Moon Wild
Shape: win rates level or up within noise (99 to 100% and 10.5 to 12% on the two days); `slot` 0, 0.75 and 1.5 all within noise.
A wizard learning Polymorph: identical, the AI keeps Fireball and Lightning Bolt on those days.

Left out: the other Starry Form constellations, True Polymorph, Shapechange, Animal Shapes, shapechanger monsters (none in the
library), bigger beasts (they need the full SRD beast data).

## Phase 14: rests and days, typed terrain, class resources (December 2026)

Everything here is behind a field a file has to set (a long rest, a new map feature, a sheet feature) or a rules switch, so a day
file from before plays as it did, except where noted (the Channel Divinity pool of the built-in party).

### 1. Wild Shape as a second HP pool (`opts.rules.wildShape`, `'2024'` default, `'2014'`)
The default is the 2024 rule (temporary HP); the 2014 rule is a table option (War Table "Rules: Wild Shape"). The default was 2014
when Phase 14 was built and was changed the same month. A saved War Table state holds `rulesWildShape` only once the select has
been changed, so a state without it plays 2024 and a stored `'2014'` or `'2024'` is kept; no migration step. 2014: the druid takes the beast's Hit Points (`u.hp`, `u.maxHp` are the form's; its own are kept in
`u.shape.was`); when the beast drops to 0 HP the druid reverts and the damage left over comes off its own HP (`damage`), and it is
only knocked out if that takes its own HP to 0. No temporary HP. Leaving the form, or the fight ending, gives back the HP it had.
Being Incapacitated does not end it (that is 2024). Circle of the Moon's cap is CR 1 up to level 5, then level / 3. Two uses, back on
a short rest. An action, a bonus action for the Moon druid (Combat Wild Shape; its slot-for-healing is left out). `shapeDay`
(`shape.js`, called by `runDay`) sets the uses and the action slot; the sheet keeps writing the 2024 numbers. AI: the worth of the
form's HP is its whole pool (`shape.temp` × the beast's HP) in place of the temporary HP. 2024 (`'2024'`, the default): as Phase 13,
plus one use back on a short rest (`freq.srGain`, below). Polymorph stays 2024 under both.

### 2. Long rests and runs of several days
- Day file: an encounter may say `longRest: true` (a long rest before it: a new day; it wins over `shortRest`) and `exhaustion: n`
  (levels each party member gains before it: a forced march, a night without sleep). `checkRealSchema` checks both; the Forge's
  encounter page has "Rest before it: none / short / long" and "Exhaustion before it".
- `longRestAll` (`day.js`): all HP, half the Hit Dice back (at least 1), all slots and uses (short- and long-rest), Exhaustion one level
  less, temporary HP gone, the Raise Dead penalty one less (below). Needs 1 HP: the dead stay dead unless raised first.
- Raising the dead (`ext.raise = { hp: 'one' | 'all', pen }` on Raise Dead (5), Reincarnate (5), Resurrection (7), True Resurrection
  (9); 1 hour, so only at a rest): at a short or long rest a living caster with a free slot of its level raises the dead, the
  strongest first (`restRaises`). Raise Dead and Reincarnate: 1 HP, a −4 penalty to D20 Tests (`u.raisePen`, read with Exhaustion's
  in `exhPen`), one less after each long rest. At a long rest the cast comes before the rest (an old slot) when the caster has one,
  else from the morning's slots. The material components are assumed.
- Pacing: `encountersLeft`, `fightsBeforeRest` and `fightNo` count to the next long rest (what a slot is kept for), not the file's
  end. `runLeft` is the fights left in the whole run. A death counts for the run: `v2KeepWorth` and `deathOdds`' worth of a life use
  `pacing.laterDays` × the run's fights beyond today (1; a one-day file is unchanged, it has no later days), cut by `pacing.raiseCut` when a
  living ally can raise the dead at the next rest (`raiseReady`).
- `results[i].day` says which day a fight was on; `summarize` is unchanged (a lost fight still ends the run).

### 3. Saved maps in day files
`buildDayObject` writes each encounter's War Table layout as `map: { w, h, gapFt, cells, positions }` when it has terrain or
positions (`WarTable.mapOf`); loading a day file hands them to `WarTable.setMaps` (a map of another size is still loaded: cells outside the board
are ignored, as `setTerrain` does). `checkRealSchema` checks the shape. `runDay` plays an encounter's `map` when the caller passes
no layout for it (`mapLayout`), so a day file with maps plays the same in Node; the War Table passes its own layouts.

### 4. Typed terrain (`HAZARDS`, `base.js`)
A hazard is data: `dice`/`type` (damage), `save` (`{ ab, dc, half }`), `cond` (a condition and how long), `rough` (difficult
terrain), `enter` (only on entering, not at turn start), `once` (a trap: spent when it goes off), `hidden` (`'party'`: the party's
AI does not see it until it goes off; the monsters, whose lair it is, do). New kinds: `web` (difficult, Dex 12 or Restrained for 1
round), `ice` (difficult, Dex 10 or Prone, on entering), `water` (deep water: difficult, no damage), `pit` (a hidden pit: Dex 13 or
2d6 bludgeoning and Prone, once), `darts` (a hidden dart trap: Dex 13 or 2d4 piercing + 2d4 poison, half on a save, once). `hazardHit`
runs the save, the damage and the condition. The War Table paints them (Web, Ice, Water, Pit, Darts tools).
- Doors (`t: 'door'`): block sight like a wall while shut; anyone may walk through, which opens it for the rest of the fight
  (`T.shut`, read by `los`; `openDoor` in `moveAlongSteps`).
- AI: `v2Danger`'s hazard terms use `hzCost` (expected damage after the save, × `kMult`, plus the condition's price
  `map.hazardCond` × the creature's damage a round) in place of the bare dice; a trap hidden from u's side costs nothing. Pushing a
  foe into one is priced the same way (`v2PushValue`), so monsters shove the party into their pits and webs.

### 5. Conjured walls (`ext.zone.wall` / `ext.zone.opaque`)
A zone may raise a wall: `wall: true` blocks movement and sight on its squares (Wall of Ice), `opaque: true` blocks sight only (Wall of
Fire, Wall of Thorns: 2024 says both are opaque; folded into `T.fog`/`T.fogOnly` as fog is). Blade Barrier's three-quarters cover is
still left out. `applyZones` folds them into the terrain (`T.baseWall`, the caches cleared), and takes them away when the zone ends
(the end of concentration). Squares a creature stands on are left open (the rule pushes it to a side; the engine leaves it a gap).
A wall still needs a creature in its area to be cast (`doAction` needs a target), so it is only ever cast for its damage. The replay
shows a `wall` zone as ice blue. AI: the walls are what the area AI aims for their damage; a wall's
effect on the board is read by sight and paths afterwards, not priced when cast (no lookahead). Wall of Stone and Wall of Force keep
their dome model ("Removed from the fight").

### 6. Class resources
- `freq.srGain` / `resources[k].srGain`: a long-rest pool that gets that many uses back on a short rest (2024 Channel Divinity, 2024
  Wild Shape).
- Channel Divinity (2024): one pool, `ext.resources['Channel Divinity'] = { uses: 2 (3 at 6, 4 at 18; a Paladin 2 from 3, 3 at 11), reset: 'lr', srGain: 1 }`
  (`cdPool` in the sheet reader), shared by Turn Undead, Preserve Life (Life subclass or named), Sacred Weapon (Devotion or named; + Cha
  to attack rolls), Divine Spark (named only: heal or a Con save for radiant, 1d8 + Wis, 2d8 at 7, 3d8 at 13, 4d8 at 18). The built-in
  Life Cleric (Preserve Life) and Devotion Paladin (Sacred Weapon) use it too (party v24): this moves every play hash on purpose
  (tests/fixtures/hashes-learn.txt regenerated); with the old party file the engine changes of this step leave all five hash modes as they were.
  Vow of Enmity was left "not modelled" here; it is built in "The last spells" (step 5).
- Song of Rest (2014 Bard, only when the sheet names it): at a short rest every creature that spends a Hit Die gains 1d6 more (d8 at 9,
  d10 at 13, d12 at 17), `ext.songOfRest` on the bard (`u.songOfRest`; `shortRestHp(u, sim, song)` adds it after the first die).
- Metamagic (2024; Sorcery Points as the `Sorcery Points` pool Quickened Spell uses): `metaCopies` in the sheet reader makes copies of
  the two highest-level action spells each option fits, like Quickened Spell: Twinned (1 point, a spell that adds a target when upcast
  gets one more; Magic Missile adds a dart, not a target), Heightened (2, a one-target save spell: Disadvantage on the target's save,
  `ext.heighten`, read by `saveRoll` and by `kAdv` in every knowledge mode as the caster's own rule; the first save only, not repeats),
  Careful (1, an area save spell spares our own: `ext.careful`, `doAction` leaves `plan.friends` out and `v2FF` is 0; assumes the Cha
  modifier covers them), Empowered (1, also the best damage cantrip: as many dice as the Cha modifier that rolled below their average
  are rolled again, lowest first: `ext.dieFx = { empower: n }`, `rollDiceFx`/`avgDiceFx`, now also on save spells), Subtle (1, cannot
  be Counterspelled: `ext.subtle`, `counterCheck`). The AI prices each copy as an option with the pool's pacing cost; Subtle alone needs
  a term: `v2CounterRisk` (the chance an enemy within 60 ft with its reaction and a Counterspell it is known to have, about even each,
  stops the plain cast; open reads the sheet, blind and learn only a Counterspell they saw, `o.seenCounter`) × `AI_BASE.spell.subtle` (1).
  Distant, Extended, Transmuted and Seeking stay "not modelled".
- Harness rows: `node tests/ai-compare.js 200 '^(CD1|META1)'` (CD1: the pool against the old one use per short rest each; META1: a
  sorcerer sheet with all five against Quickened only).

## The last spells (December 2026)

Follow-up to "The rest of the spells": the 50 spells left in `SpellUnmodelled` (Polymorph left it in Phase 13), worked through by
mechanic on the Phase 13 and 14 engines. Every new rule sits behind a field only these spells write, so the built-in party (which has
none of them) plays as before. Texts read from SRD 5.2 (5e-database, the `description` field); numbers checked against
`docs/spells-2024.json` by `tools/spell-check.js`.

### 1. Cast before the day (`day.js`)
- Pre-fight entries (`PREFIGHT_SPELLS`, `ext.prefight`): **Foresight** (9th, 8 hours, one creature: a day buff with Advantage on its
  attack rolls and saves, Disadvantage on attacks against it; ability checks are not rolled here), **Heroes' Feast** (6th, 24 hours,
  up to twelve: max HP and HP +2d10 rolled for each, Resistance to Poison, immune to Frightened and Poisoned, all taken back at a long
  rest), **Mind Blank** (8th, 24 hours, one creature: immune to Psychic damage and Charmed). Gains in HP saved over the day: Foresight
  `PREFIGHT.disCut` of what it takes plus `PREFIGHT.advGain` of what it deals; the Feast its HP plus `PREFIGHT.feastCond` of its max HP;
  Mind Blank `PREFIGHT.blank` of its max HP. They go through the same share as Aid and Mage Armor.
- **Regenerate** (7th, a 1-minute cast): `ext.restHeal` at a short rest, on one creature (4d8 + 15). `restHeals` now takes a one-target
  spell when one creature is missing its average; the 1 HP a turn for the hour runs out during the rest and is left out.
- Companions cast before the day (`ext.daySummon`, read by `morningCasts`, made like `ext.companion` by `makeCompanions`' code, gone at a
  long rest and cast again the next morning): **Find Familiar** (a ritual: no slot; an Owl that cannot attack, rolls its own
  initiative, Helps, Flyby), **Animate Dead** (3rd: one Skeleton, two more per slot level above), **Create Undead** (6th: three
  Ghouls, four at 7th, five at 8th, six at 9th). Undead are commanded with the bonus action (`command: 'bonus'`), else they Dodge.
  **Simulacrum** (12-hour cast, done before the run: no slot today): a copy of the caster with half its max HP, a Construct, acting
  on the caster's turn, its own slots as the caster's when made; it never rests and it is made once a run. Gain for ranking against the
  buffs: `PREFIGHT.summon` × (its HP + its damage a round × `PREFIGHT.summonRounds` × fights) per creature.
- Built (step 3): `PREFIGHT_SPELLS.summon` (`self`: the caster is the only "target"; `ritual`/`noSlot` cast with no slot), `makePet`
  (shared with `makeCompanions`), `daySummonDef` (Simulacrum's copy of the caster's sheet), `sim.dayPets` (runDay's companion list,
  the morning's summons join it). One bonus action commands a whole cast's group (`commandAction` + `ext.group`, read by `usable`,
  `doAction` and `v2CommandValue`). `longRestAll` drops the day's summons and their command; the Simulacrum is not rested.
  Left out: the Owl's Flyby and shared senses (the familiar is a Celestial Owl that Helps), the Zombie (the Skeleton is the better
  choice), Create Undead's Ghasts, Wights and Mummies, and the Simulacrum's spent slots (it starts each fight from its sheet's slots).

### 2. Shape (Phase 13 engine, `shape.js`)
- Forms: the four beasts plus SRD 5.2 Polar Bear (CR 2), Giant Scorpion (CR 3), Hippopotamus (CR 4), Giant Ape (CR 7), Tyrannosaurus
  Rex (CR 8). Multiattacks are one action with that many swings (`targets`, as summons do).
- **Shapechange** (`ext.shape.kind 'change'`, concentration): on itself; a form of CR up to its level; temporary HP = the form's HP;
  it keeps its spells, slots and Int/Wis/Cha saves (2024: it keeps Spellcasting), so the form's attacks join its own spell list. Ends with
  concentration, 0 HP or the fight. AI: `v2ShapeValue` as Wild Shape (no slot price: nothing is lost).
- **Animal Shapes** (`kind 'animal'`, no concentration): willing allies within 30 ft, a Large or smaller Beast of CR 4 or lower each,
  temporary HP = its HP, its Int/Wis/Cha kept, no spells; each may leave as a bonus action. AI: each ally is worth
  `shapeWorth` (the form's damage over its own × rounds + temporary HP × temp − its slot levels × slot), only allies worth more than 0.
- **True Polymorph**: on a foe, creature into object (Wisdom save): it is out of the fight while concentration lasts, through the
  removal engine (`ext.remove.kind 'object'`, `v2Remove`). Turning a creature into a beast is always the weaker choice against a foe;
  on an ally, and object into creature, are left out.
- **Alter Self** (Natural Weapons): an unarmed strike of 1d6 + the spellcasting modifier, the spell attack bonus to hit, while
  concentration holds (`sustain`, as Spiritual Weapon): later turns strike with no slot. The casting turn's strike stands for the
  Attack action the cast takes (and for the Extra Attack swings the model leaves out). The other two options have no combat effect.
- Built (step 2): `shapeInto` replaces the statistics and class features (`BLOCK`) for Polymorph, Shapechange and Animal Shapes;
  `S.vanish` clears the temporary HP left when Shapechange or Animal Shapes ends; "Leave Animal Shapes" is the bonus action out.
  `v2AnimalValue` prices Animal Shapes per ally (`v2AllyValue`); `shapeHeld` counts a running Shapechange's temporary HP.
  The forms end with the fight (Animal Shapes' 24 hours are not carried to the next fight), and no Magic action changes form again.
  The object True Polymorph makes is off the board (it cannot be attacked or destroyed here).

### 3. Zones
- **Silence** (`zone.silence`): inside the 20-ft sphere no spell with a Verbal component can be cast (`usable`; spells without V carry
  `ext.noV`), and Thunder damage to a creature inside is 0. Deafened has no other rule effect here. AI (`spell.silence`): each foe
  caught that is known to cast (`kCaster`) × its damage a round × `spell.silenceRounds`, less the same for our own casters caught.
- **Globe of Invulnerability** (`zone.globe`, immobile, 10-ft emanation where it was cast): a spell of level up to 5 (+1 a slot level
  above 6) cast from outside does nothing to a creature inside, and leaves those inside out of its area (`globeStops`, read where
  targets are resolved and by damage zones). The AI's own estimate of a spell on a creature behind a globe is 0 (the spell cannot land:
  an estimate, not a veto). Casting it: `spell.globe` × the foes' spell damage a round on the allies inside × `spell.globeRounds`.
- **Plant Growth** (Overgrowth, instantaneous, no concentration): every square within 100 ft of the point that is nearer a foe than
  any of the caster's side (the excluded areas) costs 4 ft per foot: a zone with `rough: 3` (difficult terrain counts `1 + rough`
  squares; plain difficult terrain is `rough` 1 as before). AI (`spell.overgrow`): each foe caught that fights in melee and is out of
  reach × its damage a round × `spell.pin`.
- **Blade Barrier**'s three-quarters cover: a zone with `cover: 5` gives +5 AC and Dexterity saves to attacks and areas whose line
  crosses it (`coverBetween`).
- Built (step 4): `applyZones` sets `anySilence`/`anyGlobe`, `T.rough` holds the extra cost (1 or 3; movement costs `1 + rough` in
  `moveAlongSteps` and the reach maps), `T.cover` holds 5 on a Blade Barrier (`T.baseCover`). `board.js`: `silentAt`, `spellLevelOf`,
  `globeStops`/`globeFilter` (doAction drops the targets a spell cannot reach; `zoneHit` too, damage zones carry `lvl`), `globeCast`
  (Globe is a self spell that makes its zone; `globeCells` adds the caster's own squares), `overgrowCut`. `ext.noV` is set in
  `spell-data.js` on the 2024 spells with no Verbal component (Thunderclap, True Strike, Ice Knife, Mind Spike, Counterspell,
  Hypnotic Pattern, Steel Wind Strike). AI: `obscures` now also covers Silence and Plant Growth, so they go through
  `v2ObscureValue` → `v2HushValue`; `v2GlobeValue` (self); `kCasts` = `kCaster` or, in open mode, a statblock with innate spells
  (`kCaster` reads only a spellbook). Weights `spell.silence`, `silenceRounds`, `silenceShare` (the part of a caster's damage that is
  spells; Globe uses it too), `globe`, `globeRounds`, `overgrow`, `overgrowRounds`. An innate spell with no `innateLevel` counts as
  level 0 for the Globe. The Wizard's Fireball beats Silence and the Globe in the harness days; half casters with them cast them.

### 4. The rest
- **Jump**: once a turn a 30-ft jump for 10 ft of movement, as +20 ft of speed (`speedBonus`); jumping over obstacles is left out.
- **Spider Climb** (`grantClimb`): a climb speed equal to its speed while concentration holds (ledges as `climb` reads them).
- **Pass without Trace** (`stealth: 10` on a buff for the caster and allies within 30 ft): +10 to the Hide roll (the chance and the DC).
- **Time Stop**: the caster takes 1d4 + 1 turns in a row at once; the spell ends after an action or effect of its own touches another
  creature (`timeStop`, `encounter.js`). AI: `spell.timeStop` × the turns × its own round's worth, once.
- **Vow of Enmity** (Oath of Vengeance, Channel Divinity): with the first Attack, Advantage on attack rolls against one creature for
  the fight (`mark` + `vowAdv`; moves to another on its death), as a free passive on its first turn.
- Built (step 5): spell data `jump` (bonus action, `speedBonus: 20`), `spider climb` (`grantClimb`: `addBuff` sets `climb` = speed and keeps
  `climbWas`, `endConcentration` and `resetFightState` (`baseClimb`) put it back), `pass without trace` (`stealth: 10`; `stealthOf` in `grid.js`
  reads the best aura of its side within 30 ft, `this.anyStealth` gates it; the Hide in `doActionInner` adds stealth ÷ 20 to the chance and
  the same roll sets a higher DC), `time stop` (`timeStop: '1d4 + 1'`: `doAction` sets `u.timeStop`, `stoppedTime` in `encounter.js` plays
  the turns right after its turn with every other creature's reaction held (no opportunity attacks, Counterspell or readied attacks) and no
  legendary windows between; `doAction` sets it to 0 when an action's targets include another creature, the action still happening).
  Vow of Enmity: the sheet reader's `vow of enmity` FEATURE (Paladin, Vengeance, level 3) is an actionSlot 5 passive with `ext.vow`,
  `ext.mark: { range: 30 }` and the Channel Divinity pool; the passive loop calls `vowUp` (needs a foe `markPick` finds in 30 ft; the move is
  free through `markLoose`), `featureAdv` returns `'vow'` against the marked creature (so `attackRoll` and `hitChance` both read it).
  AI: `v2TimeStealth` (Time Stop: `ctx.main.e` × `spell.timeStopTurns` × `spell.timeStop`; Pass without Trace: per creature of its side in
  30 ft with a Hide that can fail, (min(1, c + 0.5) − c) × its dpr × `spell.stealthAdv`, × the rounds × `spell.stealth`, 0 with no terrain or
  light rule), Spider Climb in `v2SpellExtra` (its dpr × `spell.climb` per round where there are heights). Measured: a level-5 Wizard never
  spends its one 9th-level slot on Time Stop (value ≈ 27 against a pace price ≈ 137), and a Ranger's attack beats an action on Pass without
  Trace; both are right by the price, and the tests check the values. The AI does not save the stopped turns for a last strike; a first
  attack simply ends them.

### Still not playable (reasons in `SpellUnmodelled`)
Step 6 rewrote each of the 31 reasons to say what the War Table would need and what to do instead (paint terrain, add the creature,
give a mount), with the casting time from `docs/spells-2024.json` where that is the reason.
Travel and leaving the fight, the long rituals whose effect is a story (Geas, Planar Binding), barriers that need per-creature movement
rules (Antilife Shell, Antimagic Field, Prismatic Wall), terrain set before the fight that the map already paints, Gaseous Form,
Phantom Steed, Planar Ally, Glyph of Warding, Symbol, Contingency, Magic Circle, Magic Jar, Wish, Storm of Vengeance, Tsunami.

## Concentration with nothing to hold (December 2026)

Bug: a caster kept concentrating on a spell that affected nobody: every target made its save, the last one shook it off at the end of its
turn, or a save on damage ended it. Strictly, the spell's duration runs on, but ending concentration is free and nothing is lost by it, so
the engine lets it go (`concIdle`, `core.js`; the log says "takes no hold: concentration ends"). It is kept while the spell holds anything:
a buff on any creature, a zone, a d20 field, Witch Bolt's arc, a creature held away, changed or summoned; and for spells used again on later
turns (`ext.sustain`: Moonbeam, Call Lightning, Hex, Hunter's Mark) or that open other actions (`ext.grantsBuff`). Called after a cast
(`doAction`, a cancelled action, a smite's rider), after a repeat save (`endTurn`), after a save on damage and when damage wakes a creature.
A target's own concentration is a separate thing and is unchanged: it is checked on damage taken, whatever it saved against.
Play moves where this happens: no more concentration saves are rolled for an empty spell, and foes no longer value breaking it.
Not changed: a held creature dying leaves its buff, and the concentration, as before.

## Using a running spell is not casting it (December 2026)

Bug: a foe could Counterspell a spell that was already running: the next Call Lightning bolt, moving Moonbeam, another Spiritual Weapon
swing, moving Hex or Hunter's Mark. Nothing is cast on those turns, so there is nothing to counter. Worse, the "countered" re-use gave the
caster back a slot it had not spent and dropped its concentration without ending what the spell held.

`spend` now marks such a use (`u.reuse` = the action's id, set in its sustain and mark-moving branches, cleared by every other spell), and
`doAction` offers no reaction to a cast (Counterspell, a spellbreaker) for it. Counterspell on a real cast is also tidied: it gives back only
the slot that was actually paid (`u.slotPaid`: nothing for a free cast, or a slot Spell Recall had already kept), and it clears
concentration whatever kind of spell set it (an item's or a feature's too, not only a spellbook's).
A spell countered when first cast keeps its slot (2024), so its caster may cast it again next turn and be countered again: that is a new
cast and the rules.

## Phase 15: character levels 11-20 (December 2026)

Goal: every 2024 PHB class and subclass feature a level 11-20 character uses in a fight plays the way the rules say, read from the sheet.
The features were checked against the 2024 class pages, not from memory. The fixtures are `tests/sheets/high/` (one level-20 sheet per class,
features by their book names); `node tools/feature-coverage.js tests/sheets/high` measures them (before this phase: 81 modelled, 11 counted,
131 not modelled). Checks: `tests/suite-phase15.js` (part `phase15`). Most features reuse a shape that exists (an `ext.traits` entry, an
action on a pool, a weapon variant, a buff); the few new engine flags are listed per step. The built-in party is level 5 and has none of
these features, so play hashes are not expected to move.

### Step 1: what was already played, Indomitable
- A sheet that lists its features on a "Class Features:" line (`featNames`) now counts as a feature list for `classFeatures`' `has`: a 2024
  sheet no longer gets 2014 features it does not name (Brutal Critical at Barbarian 9, Danger Sense when absent).
- Fighter Indomitable (2024): reroll a failed save with a bonus equal to the Fighter level, 1 use (2 at 13, 3 at 17), long rest. The engine's
  `ext.indomitable = { uses, bonus }` (monsters' Indomitable) already does it.
- Features that already play and were listed as "not modelled": Two/Three Extra Attacks, Improved/Ultimate Combat Superiority, Aura
  Expansion, Heightened Focus (Flurry's three strikes), Wild Shape (Phase 13 played it; the catalog still said "shape-change is Phase 13").
- The text reader took a leading "o" for a bullet and lost Otto's Irresistible Dance and Otiluke's Freezing Sphere.

### Step 2: Mystic Arcanum
- Rule: from Warlock 11 (7th at 13, 8th at 15, 9th at 17) one chosen spell of each level 6-9 is cast once a long rest without a slot.
- Reader: the first spell the sheet lists at each arcanum level gets `ext.freeCast: 'Mystic Arcanum (level N)'` and its own one-use pool;
  before, a warlock's 6th-9th level spells were dropped ("no slot that high"). A second spell of the same level is a note.
- Engine: `freeCast` (Paladin's Smite's free cast) already casts without a slot, at the spell's own level, and is not the turn's one slot.
- AI: `v2CastLevels` offers level 0 (the free cast) for a spell with `ext.freeCast` that is not a smite (smites price their free cast
  in `v2SmiteBest`, unchanged). `v2Pool` prices it as one use of its own pool, `v2Pace` as a slot of the spell's level × `pacing.freeLevel`
  (1: as dear as the slot it stands in for, but counted against its own pool, so the usual "this fight had its share" tax applies to it).
- Eldritch Master (20) is noted as not modelled: it changes Magical Cunning, which is not modelled (it gives slots back between fights).

### Step 3: Rogue 11-20
- Devious Strikes (14): Knock Out (6 Sneak Attack dice, Con save or Unconscious, a save at the end of each of its turns, ends on damage) and
  Obscure (3 dice, Dex save or Blinded until the end of its next turn) are variants of the lead attack, as Trip and Poison are (`sneakLess`).
  Daze is not modelled (no rule for "only one of move, action or bonus action").
- Improved Cunning Strike (11): not modelled; a hit carries one rider here (two riders on one hit need a second rider slot).
- Elusive (18, `ext.elusive`, unit `elusive`): `attackRoll` drops an attacker's Advantage unless the rogue is Incapacitated. `hitChance` (an estimate of the other side's
  trait) is left alone: monsters guess a little high against it.
- Stroke of Luck (20, `ext.strokeLuck` names a one-use short-rest pool): a missed attack roll of its own becomes a hit, when what the hit
  carries is at least `react.stroke` (0.8) of its damage per turn (its main attack, not an off-hand swing); a failed save becomes a 20 when
  the save matters (the same test as Indomitable: a disabling effect or a quarter of its hit points). Attack first, it comes back on a short rest.
- Death Strike (Assassin 17, `ext.deathStrike` = the DC): in round 1, a Sneak Attack hit on a creature that has not acted forces a Con save
  or the hit's damage is doubled.
- Slippery Mind is in the sheet's save numbers (counted). Envenom Weapons, Thief's Reflexes, Use Magic Device, Spell Thief, Rend Mind:
  not modelled, with reasons.

### Step 4: Ranger 11-20
- Favored Enemy (2024, every level): Hunter's Mark cast free 2 times a long rest (3 at 5, 4 at 9, 5 at 13, 6 at 17): `ext.freeCast:
  'Favored Enemy'` on the spell and its pool. Hunter's Mark is a bonus-action spell; v2 offers the free cast through `v2CastLevels` (step 2).
- Relentless Hunter (13): damage cannot break concentration on Hunter's Mark (`ext.concSafe` on a spell: `damage` skips the
  concentration save while that spell is held).
- Nature's Veil (14): a bonus action, Invisible until the end of its next turn, Wisdom-modifier uses a long rest.
- Precise Hunter (17): Advantage on attack rolls against the creature its Hunter's Mark is on (`ext.markAdv` on the mark spell, copied to
  the buff; `featureAdv` returns 'mark'; `hitChance` reads `featureAdv`, so the AI prices it).
- Feral Senses (18): Blindsight 30 ft. Foe Slayer (20): Hunter's Mark's die is a d10.
- Hunter 15, Superior Hunter's Defense: a reaction that halves one hit, as Uncanny Dodge does (the rule gives resistance to that hit's type
  until the end of the turn: the same for a single hit). Superior Hunter's Prey (11), Gloom Stalker 11/15, Fey Wanderer, Beast Master 15:
  not modelled, with reasons (Dreadful Strike itself has no model).

### Step 5: Monk 11-20
- Deflect Energy (13): Deflect Attacks loses its damage-type limit.
- Disciplined Survivor (14): proficiency in every save is in the sheet's numbers; the reroll of a failed save for 1 Focus Point is
  `ext.indomitable = { res, cost, bonus: 0, name }`: Indomitable's reroll (same "the save matters" test) paid from a pool instead of its own uses.
- Perfect Focus (15): a pool may say `topUpOnInit: n` (rolling Initiative with fewer than n brings it up to n): Focus Points, 4.
- Superior Defense (18): a passive (slot 5) self buff at the start of its turn: 3 Focus Points, resistance to every damage type but Force,
  for the fight (it lasts a minute), ends if Incapacitated. The passive path keeps it up; it is bought in its first turn of a fight.
- Quivering Palm (Open Hand 17): an action for 4 Focus Points against a creature within 5 ft, Con save, 10d12 Force, half on a success.
  The rule is a hit that sets the vibrations, then an action later to end them; modelled as one action (the action spent ending them), its hit
  taken as given (the monk makes several attacks a turn).
- Body and Mind (20) is in the sheet's scores (counted).

### Step 6: Cleric and Druid 11-20
Rules read from the 2024 Player's Handbook text (dnd2024.wikidot.com cleric and druid pages), not from memory.
- Blessed Strikes (Cleric 7) and Elemental Fury (Druid 7) are a choice of two. A sheet that names the option ("Divine Strike",
  "Potent Spellcasting", "Primal Strike") gets it; a sheet that names only the feature gets a default, said in its notes: the cleric
  takes Potent Spellcasting when it has a damage cantrip (else Divine Strike); the druid takes Primal Strike in the Circle of the Moon
  (its beast forms hit every turn) or with no damage cantrip, else Potent Spellcasting.
  - Potent Spellcasting adds the Wisdom modifier to the damage of the class's cantrips (its spell list's damage cantrips, `dpr` + Wis).
  - Primal Strike: an `ext.traits` entry, once a turn on a non-spell hit (a weapon or a beast form's attack), 1d8 Thunder (the type
    least often resisted of the four); 2d8 at 15 (Improved Elemental Fury). Divine Strike is the existing entry (1d8, 2d8 at 14).
  - Improved Elemental Fury's Potent option (+300 ft on a druid cantrip of 10 ft or more) is the range. Improved Blessed Strikes'
    Potent option (temporary HP, twice the Wisdom modifier, when a cantrip deals damage) is not modelled.
- Divine Intervention (Cleric 10): once a long rest, a Magic action casting a cleric spell of level 5 or lower without a slot. Every
  spell of levels 1-5 in the list cast as an action shares one free-cast pool (`ext.freeCast: 'Divine Intervention'`); bonus-action
  and reaction spells are left out (the feature is a Magic action). v2 prices a free cast from a pool shared by several spells at the
  highest level among them (`v2Pool`'s `free`), so the use goes to the spell worth a 5th-level slot, not to the first one in reach.
  A pool held by one spell (Mystic Arcanum, Favored Enemy) prices as before. Greater Divine Intervention (Wish) is unplayable (unbounded).
- Sear Undead (Cleric 5): each undead failing Turn Undead's save takes Wis-mod d8 Radiant (`ext.failDmg` on a debuff, dealt before
  the condition, so it does not end it). v2's price of the action leaves the damage out.
- Life Domain: Disciple of Life (3: +2 + the slot's level on each creature a slot spell heals), Blessed Healer (6: the caster regains
  2 + the slot's level after a slot spell heals someone else), Supreme Healing (17: the dice of a healing spell or a Channel Divinity
  heal count their maximum). Unit fields `disciple`, `blessedHealer`, `healMax`; the slot spent is `u.slotCast` (0 for a free cast,
  which spends no slot). v2's heal estimate (`healAvg`, `base.js`) adds Disciple and Supreme Healing.
- War Domain Avatar of Battle (17): resistance to bludgeoning, piercing and slashing. Light's Corona of Light and Trickery's Improved
  Duplicity are not modelled (no Radiance of the Dawn model; no Invoke Duplicity illusion).
- Druid: Primal Order is in the sheet's numbers (counted). Beast Spells (18): a Wild Shape keeps the druid's spells (`ext.shape.beastSpells`,
  as Shapechange does). Archdruid (20): Evergreen Wild Shape, a Wild Shape use back on rolling Initiative with none left
  (`ext.shape.evergreen`, `resetFightState`); Nature Magician (uses into a slot, once a long rest) is not modelled. Wild Resurgence is not
  modelled (no slot-for-a-use trade in a fight).
- Circle of the Moon: Moonlight Step (10): a bonus-action 30 ft teleport, Wisdom-modifier uses a long rest, with Advantage on its
  next attack roll that turn (buff flag `advOnce`, `featureAdv` 'once', dropped when used or at the end of the turn). Lunar Form (14):
  2d10 Radiant once a turn on a Wild Shape form's hit; a new trait word `shaped` (the holder is in a Wild Shape form). Shared Moonlight
  (taking an ally along) is not modelled.
- Circle of the Land: Nature's Ward (10): immune to Poisoned, and the resistance of the land the sheet names (Arid fire, Polar cold,
  Temperate lightning, Tropical poison). Nature's Sanctuary, Stars' Full of Stars (no Starry Form model) and Sea's Oceanic Gift are not modelled.

### Step 7: Wizard, Sorcerer and Bard 11-20
Rules from the 2024 text (dnd2024.wikidot.com wizard, evoker, sorcerer, draconic, bard, valor pages).
- Spell Mastery (Wizard 18): one 1st- and one 2nd-level spell cast as an action, at their own level without a slot, at will. Each is a
  free-cast pool marked `atWill` (`{ uses: 999, reset: 'fight', atWill: true }`); `v2Pool` prices an at-will free cast at nothing.
  Signature Spells (20): two 3rd-level spells, each once a short rest without a slot (a pool each). A sheet that names the spells
  ("Spell Mastery: Shield, Misty Step" in the feature text) gets them; otherwise the reader picks the action spells of that level
  with the most average damage (all targets), then the rest in list order, and says which in the notes.
- Evoker: Potent Cantrip (3): a save cantrip deals half on a success (`halfOnSave`), an attack cantrip half on a miss (`missHalf`).
  Sculpt Spells (6): a wizard evocation spell with an area spares the wizard's side (`ext.careful`, Careful Spell's flag); the cap of
  1 + the spell's level creatures is not counted. Empowered Evocation (10): + Int to a wizard evocation spell's damage (one roll: the
  `dpr` of a save spell or a single attack, `oneRoll`; a spell of several rays or darts is left without it). Evocation is a fixed list of the wizard's evocation spells taken from `docs/spells-2024.json` (`EVOCATION` in the reader).
  Overchannel (14): the first use each long rest only (the later ones cost necrotic damage and are not taken): a wizard damage spell
  cast with a 1st- to 5th-level slot deals its dice at their maximum. Spells it fits carry `ext.overchannel`; the pool is
  `ext.resources.Overchannel`; `doAction` takes it on the first fitting cast at a slot of `AI_BASE.spell.overchannelMin` (3) or more.
- Sorcerer: Arcane Apotheosis (20): while Innate Sorcery is up, the first Metamagic copy each turn costs no Sorcery Points
  (`u.apotheosis`, `freeMeta` in `core.js`; metamagic copies carry `ext.meta`; v2 prices a copy by its slot only, so its scoring is unchanged). Draconic Elemental Affinity (6): resistance
  to the type the sheet names (or its dragon's colour) and + Cha on that type's spell damage; with no type found it is not modelled.
  Dragon Wings (14): a bonus action, 60 ft flying for the fight (an hour), once a long rest. Dragon Companion (18): Summon Dragon once
  a long rest without a slot (a free-cast pool); casting it without concentration is not modelled. Sorcery Incarnate (a third Innate
  Sorcery for 2 points, two Metamagic options a spell) is not modelled.
- Bard: Superior Inspiration (18): an action may say `ext.topUp: n` (rolling Initiative with fewer uses brings it up to n): Bardic
  Inspiration, 2. Valor: Combat Inspiration (3): the die also adds to the damage of the attack it rides; Battle Magic (14): a weapon
  attack as a bonus action after a spell cast as an action (`ext.afterSpell`, the turn's `u.spellSeq`, read like `afterAttack`).
  Martial Training is in the sheet's numbers. Countercharm and Words of Creation (a second target within 10 ft) are not modelled.
- Boon of Spell Recall (an Epic Boon, 19+): a slot of level 1-4 is kept when a d4 rolls its level (`u.spellRecall`, in `spend`).

### Step 8: Barbarian 11-20
Rules from the 2024 text (dnd2024.wikidot.com barbarian pages).
- Brutal Strike (9): with Reckless Attack up, one melee attack a turn gives up its Advantage for 1d10 more of the weapon's damage
  (2d10 at 17) and an effect on a hit. `u.brutal = { dice }`; `attackRoll` decides on its own turn: it takes the trade when the hit chance
  without Advantage × (damage + the dice × `AI_BASE.react.brutal`) beats the chance with Advantage × the damage (AC through `kAc`). The
  effect played is Hamstring Blow (Speed 15 ft less for a round): Forceful Blow's push would carry the target out of reach of the swings
  still to come, and the engine has no move after it. Improved Brutal Strike's Staggering and Sundering Blows and its two effects a hit
  are not modelled (the 2d10 is).
- Persistent Rage (15): the Rage action says `ext.persistent` (a pool of one use a long rest): rolling Initiative with no Rage use left
  brings all of them back. The 10 minutes are the fight already (Rage lasts the fight here).
- Indomitable Might (18): a Strength save totals at least the Strength score (`u.might`). Primal Champion is in the scores (counted).
- Berserker: Mindless Rage (6), the Rage buff carries `condImm` Charmed and Frightened; Retaliation (10), damaged by a creature within
  5 ft, a melee attack back on the reaction (`counterAttack` kind `retaliate`, called from `damage`; `u.retal` gates it); Intimidating
  Presence (14), a bonus action once a long rest, Wis save (8 + Str + PB) or Frightened, the save repeated each round, in a 30 ft
  emanation of its own choosing (the restore for a Rage use is not modelled).
- Not modelled, each with its reason: Instinctive Pounce, World Tree's Battering Roots and Travel along the Tree, Zealot's Zealous
  Presence and Rage of the Gods, Wild Heart's Power of the Wilds.
- Boon of Irresistible Offense: weapon damage ignores resistance (an `ext.traits` entry, `ignoreResistance` on non-spell actions);
  its extra damage on a 20 is not.

### Step 9: Paladin and Fighter 11-20
Rules from the 2024 text (dnd2024.wikidot.com paladin and fighter pages).
- Abjure Foes (Paladin 9): a Magic action for a Channel Divinity use, up to Cha mod creatures within 60 ft, Wis save (spell DC) or
  Frightened for the fight or until it takes damage (`endsOnDamage`, as Turn Undead). Its "only one of move, action or bonus action" is
  not modelled (Frightened's own limits are).
- Restoring Touch (14): Lay on Hands also ends Blinded, Charmed, Deafened, Frightened, Paralyzed or Stunned, 5 points each
  (a bonus action "Restoring Touch (Lay on Hands)" with `ext.cure`, ending one condition a use as Lesser Restoration does, paid from Lay
  on Hands' pool: `ext.poolFrom` (that action's id) and `ext.poolCost` 5, read by `usable` and `spend`). Aura Expansion (18) is in Aura of
  Protection's 30 ft already (modelled since Phase 9).
- The three capstones that last 10 minutes or a minute (Avenging Angel, Holy Nimbus, Living Legend, Elder Champion) are bonus-action buffs
  for the fight, once a long rest (restoring them with a level 5 slot is not modelled). Their auras are `ext.traits` entries that read the
  buff (`buffOn`), in the Aura of Protection's reach (30 ft at 18):
  - Avenging Angel: Fly 60 (`grantFly`); an enemy starting its turn in the aura makes a Wis save (spell DC) or is Frightened for the fight
    or until it takes damage (`nearTurnStart` → `condition` with the new `lasts: 'damage'`). "Attacks against it have Advantage" is not
    modelled.
  - Holy Nimbus: an enemy starting its turn in the aura takes Cha mod + PB Radiant (`nearTurnStart` → `damage`). Holy Ward and the
    sunlight are not modelled.
  - Living Legend: once a turn a missed weapon attack hits instead (`missToHit` on the buff, read in `attackRoll` as Stroke of Luck is);
    a failed save is rerolled on the reaction (`saveReroll` on the buff, in `saveRoll` where Indomitable is, for saves that matter).
  - Elder Champion: 10 HP at the start of each of its turns (`turnStart` → `heal`). Diminish Defiance and Swift Spells are not modelled.
  - v2 prices them with one term, `v2CapValue` (`ai-v2.js`, weight `w.capstone`): the aura damage × the foes in reach × the rounds; the
    fright as the chance a foe in reach fails × half its DPR × the rounds; the healing as what it would have lost (capped by the incoming
    damage) × the rounds; the sure hit as (1 − p^n) × the damage of a hit × the rounds.
- Vengeance: Relentless Avenger (7), an opportunity attack that hits stops the target (`ext.oaStop`, Sentinel's halt; the half move after
  it is not modelled); Soul of Vengeance (15), a reaction melee attack at the creature under its Vow of Enmity right after that creature's
  attack roll (`counterAttack` kind `vengeance`; per fight `this.vengers`, null without one, so the hook costs one test).
- Glory: Glorious Defense (15) is not modelled (a reaction that raises another creature's AC: reactions here guard only their own
  creature). Aura of Alacrity and Aura of Warding (7) are listed as not modelled with their reason.
- Ancients: Undying Sentinel (15), dropped to 0 HP and not killed outright: 1 HP and 3 × Paladin level more, once a long rest
  (`ext.undying`, an `ext.resources` pool `Undying Sentinel`, in `damage` beside Death Ward).
- Fighter: Studied Attacks (13), a miss gives Advantage on the next attack roll against that creature before the end of its next turn
  (`ext.studied`, `u.studyOn`, `featureAdv`). Tactical Mind (ability checks), Tactical Shift (a move after Second Wind) and Tactical Master
  (needs weapon mastery properties) stay not modelled with their reasons.
- Champion: Heroic Warrior (10), Heroic Inspiration back at the start of each of its turns (`ext.heroicWarrior`, `u.uses '__hero'`): it
  rerolls its own missed attack roll, or a failed save that matters; Survivor (18), Advantage on death saves with 18-20 counted as a 20
  (`ext.defyDeath`) and 5 + Con mod HP at the start of its turns while Bloodied with at least 1 HP (`turnStart`, `hpBelow: 50`, the new
  condition `standing: true` → `heal`).
- Battle Master: Relentless (15), the first maneuver of a turn rolls a free d8 in place of a Superiority Die (`ext.relentlessMan`; the
  maneuver still needs a die left to be picked, and Riposte always spends one). Know Your Enemy tells the player what the AI's knowledge
  mode already decides (not modelled, with that reason).
- Eldritch Knight: Eldritch Strike (10), a weapon hit gives Disadvantage on the next save the target makes against its spells before the
  end of its next turn (`ext.eldritchStrike`, `t.eStrike`, in `saveRoll`). Arcane Charge (a teleport with Action Surge) and Improved War
  Magic are not modelled.
- Psi Warrior: Bulwark of Force and Telekinetic Master are not modelled (Half Cover granted to allies; Telekinesis is unplayable).
- Boon of Combat Prowess (Epic Boon): a miss becomes a hit, then not again until the start of its next turn (`ext.prowess`,
  `u.prowessUsed`; read beside Living Legend's, for any attack roll).

### Step 10: the long tail (multi-point areas, Epic Boons, a level-20 scenario)
- Meteor Swarm's four spheres: `ext.areaCount` on an area spell. `areaCatch` hands it to `areaMulti` (`grid.js`): the first sphere is
  aimed at the target as any area is; each next one at the creature not yet caught that the caster's `expected` damage is highest against,
  kept when `aimScore` of what it adds (the new foes less the new allies caught) is above nothing. A creature in several spheres is caught
  once (the 40d6 is its Fire and Bludgeoning together). The replay draws the squares of all of them.
- Epic Boons: Truesight (60 ft, `ext.senses.truth`); Recovery (Last Stand: `ext.undying` with `half`, 1 HP and half the maximum more
  once a long rest; Recover Vitality: a bonus-action pool of ten d10s, as Healing Light's pool); Fortitude and Speed are in the sheet's
  numbers (counted; the Con on healing and the bonus-action Disengage are not played); Skill has no fight rule. Fate, Dimensional
  Travel, Night Spirit and Energy Resistance are not modelled, each with its reason.
- Open Hand's Wholeness of Body (a bonus-action self heal, Martial Arts die + Wis, Wis uses a long rest). Every feature the twelve
  level-20 sheets name now has a rule, counts as in the sheet's numbers, or gives its reason.
- Scenario `L20` in `tests/ai-compare.js`: the twelve level-20 sheets of `tests/sheets/high/` in parties of four against CR 20+ SRD
  monsters, so a change to a high-level rule has a table to be weighed on.

## Ruggero Minuzzi: commanders, formation, luck (December 2026)
`tests/statblocks/ruggero.txt` (CR 12 halfling) is the test case; every piece is read from wording, so the next commander written the same way
needs no code. Rules and vocabulary in `docs/custom-mechanics.md` G; this section is the AI side and the audit.

### Audit (main before this job)
| feature | before | now |
|---|---|---|
| Brave, Halfling Luck | parsed and played | unchanged |
| Halfling Nimbleness | "flavour text" | `ext.nimble`: it moves through the space of any larger creature (`reachMapRaw`) |
| Formation (+2 AC while an ally is within 5 ft) | "isn't modelled" | trait `passive` + `allyWithin` + `ac` (read by `ac()`) |
| Not in the Book | "isn't modelled" | `fightStart` + `surprised`, `onDamaged` + `any: [srcUnseen, newAbility]`, once a fight → a flag until the end of its next turn; Orders and the attack it names get `ext.req: [{ noFlag }]` |
| The Standing Order's "already hit this turn" 2d8 | folded into every swing's dpr (too much) | `onHit` + `weapon` + `hitBefore` → `extraDamage` |
| Orders (Advance / Fire / Hold) | "movement only", dropped | `ext.order` on the bonus action (`orderDo`) |
| The Copper (d20 even/odd) | dropped | the coin reaction (`ext.coin` with `die: 20, on: 'even'`) |
| "Second Reading" | named, no such entry | not in the statblock: read as the statblock's only weapon attack (and the Multiattack that uses it), with a note |

### AI (weights in `AI_BASE.order`, `AI_BASE.vocab.acPos`, `AI_BASE.coin.adv`; terms, not vetoes)
- **Orders** (`v2OrderValue`, `ai-v2-mech.js`): in `v2Bonus` 'post', every ally in range that can hear and act, every mode it offers, in v2Value points:
  - Fire: the ally's best single weapon swing at a foe it reaches from where it stands (`v2OrderSwing`: `expected` × the target's worth, as
    `v2Value`), less what its reaction is worth kept (`react.base` × `order.react`, × `order.keepFar` when no foe stands near enough to draw an
    opportunity attack from it), × `order.fire`.
  - Hold: the attacks heading for the ally before the commander's next turn (`v2Pressure`) × the hit chance +n AC takes off (n / 20 over
    `react.hitP`), at most its HP, × `order.hold`.
  - Advance: the ally's best square within half its speed (no opportunity attacks): the danger it leaves (`danger` at its square less the
    square's, for a hurt or engaged ally) plus, for an ally that has not yet acted this round and cannot reach a foe now, what it reaches from
    there (its best swing's value × `order.reach`), × `order.advance`.
  It competes with every other bonus option as one more option; nothing is ruled out.
- **Formation** (`v2PassiveAc`, `ai-v2-turn.js`): a square where its passive AC bonus holds (or stops holding) changes the danger there by
  the hits the AC difference turns away (danger × Δac / 20 / `react.hitP`, at most the danger) × `vocab.acPos`, inside the square's `keep`.
- **Escalating hits** (`tExpected`, `knowledge.js`): an `extraDamage` behind `hitBefore` counts on every hit after the first on that target
  this turn (n swings at p: n·p − (1 − (1 − p)^n), all n·p when it has already hit it this turn), so the same target three times is worth more.
- **The Copper** (`reactCoinValue`): the outcome that gives Advantage on its next attack roll is worth its best one-hit damage × `coin.adv`
  (as tails' disadvantage costs `coin.tails` of it); its 1/day use is priced by `reactPrice` (pacing).
- Not in the Book is a rule, not a term: it only makes Orders and the named attack unusable while the flag is up (`usable`).

### Harness
`node tests/ai-compare.js 200 '^RUG'`: Ruggero with two Toughs (the SRD 5.2 Thug) against Zaki's party, as written / without Orders /
without Formation / plain (none of the new pieces). Tests: `tests/suite-ruggero.js` (part custom).

## Charges and reaction triggers (December 2026; runs/scan findings 1 and 2)

### Charges (rules + one AI term)
- Charge, Pounce, Trampling Charge ("If X moves at least N feet straight toward a creature and then hits it with a Y attack on the same turn, …")
  and the 2024 line inside an attack ("If X moved N+ feet straight toward it immediately before the hit, …") are an `onHit` trait behind the new
  condition `charge` (docs/custom-mechanics.md H): extra damage, Prone (with its save if it has one), a push. They were a 60-ft aura (trait) or
  part of every hit (2024 attack). The bonus-action attack on a prone target is not modelled (a note says so).
- Any other trait that starts "If / When / Whenever X moves, hits, drops, dies, takes …" is not an aura: a note, nothing else. Auras keyed on a
  turn's start or end, or on entering them, stay. "When X drops to half its hit points / is bloodied, …" is the same effect behind
  `ext.req: [{ hpBelow: 50 }]`, once a rest (it fires at the end of its next turn, not the instant it drops).
- AI (`v2ChargeValue`, `ai-v2-mech.js`): what the charge adds from a square = P(any swing hits) × (extra dice × known damage multiplier +
  P(fails the save) × what Prone is worth on the target) × `AI_BASE.trait.charge`. Added to that square's attack option before it has walked;
  after the walk `expected` counts the trait itself. A creature next to its target does not back off to charge again.

### Reaction triggers (rules)
- The parser reads a reaction's trigger clause ("Trigger: … Response: …", or the leading "When …") into `ext.trig = { on, within, melee, ranged }`;
  `on`: damage, hit, miss, attacked, enter, move, turnEnd, cast, allyHit, allyAttacked, allyDamaged, allyDown. No `ext.trig` = answers damage, as
  before (older saves, Hellish Rebuke, plain "when it takes damage"). A trigger it cannot read (its own hit, its own death, leaving reach, no
  clause) leaves the reaction out with a note. "Makes one Y attack" uses Y; "one melee attack" the hardest-hitting melee attack.
- `trigStrike` (`reactions.js`) fires it: the reaction free, the foe in the attack's range and sight, `within` measured to the foe (to the ally
  for the ally triggers). Hooks: after an attack roll, on damage and on a drop, before a foe's spell, on each step walked, at a foe's turn end.
  `this.trigN` gates them all, so a fight without such a reaction plays as before. Triggers other than damage are `wtOnly`.
- The AI takes these whenever they fire (as the old damage reactions); it does not plan around an enemy's.

## Scan findings 7, 9 and 10 (December 2026; runs/scan/REPORT.md, report in runs/ai-7-9-10/REPORT.md)

### Step 7: Slow, Fear, Web and Haste
**What was measured.** `runs/ai-7-9-10/spellcasts.js` (100 days, Fighter, Paladin, Wizard, Cleric, the Wizard given the spell and a slot):
Haste 0.08 casts a day, Slow, Fear and Web 0. `runs/ai-7-9-10/diag7.js` prints every option's score at the Wizard's turn, term by term.
At round 1 against a Young Green Dragon (113 HP, 54 DPR) the Wizard's Fireball nets 49; Web, Slow and Fear are not in the top eight.

**What was wrong (three things, all in the scoring).**
1. *An area of control never counts our side's extra hits.* Step 2.10 counts `v2Expose` (advantage, crits up close) once per cast, on the main
   target. Step 6 item 3 then scored every creature an area catches at its **bare** value, the main target too, and `v2Control` drops the
   exposure when bare. So since step 6 no area control (Web, Entangle, Grease…) has counted it at all: Web on the dragon was worth 5.8 a round
   of denial, and the 71 the party's advantage brings was dropped.
2. *Slow prices its lost attacks at a flat half of a quarter.* `kDpr × 0.5 × spell.slow × ctlRound` whatever the creature: the same for an Ogre
   (one swing, so Slow takes nothing from it) as for a dragon with three. Its −2 AC is 3 points in `effectValue`, not the hits our side gains.
3. *Haste's extra swing is not priced as damage.* `v2SpellExtra` counts the swing's dice × 0.65, but every damage option is weighed by the
   target's threat, × (1 + DPR / `dprScale`), × `w.damage`. Against the dragon that factor is 3.7, so the swing was worth a quarter of the
   same damage dealt by a cantrip.

Fear: the 2024 spell makes a Frightened target Dash away on each of its turns; the rules here model only Frightened (Disadvantage while it sees
the caster, no step closer to it), so the AI rightly values it low. That is a rules gap, not an AI one: left for a rules pass (report).

**The terms.**
- `v2AreaExpose` (`ai-v2.js`): an area debuff adds the largest exposure among the creatures it catches (`v2Control` not bare less bare, which is
  that creature's exposure × its fail chance × rounds × `w.control`), once, × `w.areaExpose` (1; 0 is the old scoring). Read in the square
  search (`v2TurnInner`), `v2Aim` and `v2AimValue`, so the aim and the re-aim agree.
- `kSwings` (`knowledge.js`): the attack rolls t makes with its action. Open: its best attack action's swings; learn: the most it was seen
  making in a turn, the prior until it has been seen attacking; blind: the prior, `spell.slowSwings` (2, which is the old flat half).
- Slow (`v2Control`): `kDpr × (1 − 1 / kSwings) × 2 × ctlRound × spell.slow` (a lost turn is 2 × DPR in `effectValue`, so the attacks it takes
  are that share of a turn). Its AC goes through `v2Expose`, which now also takes an AC drop: each ally's best attack with the hit chance
  `ac` points higher, the same cap and threat factor as a condition.
- Haste (`v2SpellExtra`): the swing × (1 + the mean known DPR of the foes within the ally's reach next round / `dprScale` × `spell.hasteThreat`);
  nothing when no foe is in reach (a back-liner's reach is where it stands, since the swing comes from where it ends its turn).
  `spell.hasteThreat` 1; 0 is the old flat swing.
- Weights `w.areaExpose`, `spell.slowSwings`, `spell.hasteThreat` in `AI_BASE`; each 0 / the old value gives back the old score.

**Harness.** `SPELL7 Wizard learns Fear and Web` and a third day in the SPELL rows, `dragon` (Bandit Captain and 8 Bandits, then a Young
Green Dragon), with the new spells' casts a day beside each row.

**Results (200 runs, same seeds).** Wins do not move beyond noise on any SPELL row (SPELL7 mages and ghouls 27.5 → 32.0 ± 3.3). The four spells
are still rare for the level-5 Wizard: casts a day Haste 0.23 → 0.15 (mages), Slow 0 → 0.04 (ogres), Fear and Web 0 → 0.07 / 0.03. That is the
right answer more often than not: the same Wizard holds Fireball and Hypnotic Pattern, and against a crowd one Fireball deals more than a
Slow denies; against a lone big foe Hold Monster or damage wins. The terms make the price honest, they do not make the spells common.
Area debuffs went up the most where a party has no bigger area: Zaki's Faithwalker now Entangles the Young Red Dragon in most fights (200 fights:
win 93.0 → 92.5 %, damage taken 183 → 166, downs a fight 2.20 → 1.97, with `w.areaExpose` 1 vs 0), and a level-5 Ranger opens with Entangle on
two Mages. Two tests moved for that reason and were kept on what they check: the dragon's breath-aim test (`suite-zones.js`) runs the party
with `w.areaExpose` 0 (a Restrained dragon cannot move to line up its breath: 2.33 caught a breath), the zone-spells test (`suite-lastspells.js`)
takes Entangle from the Ranger (Globe was cast 55 times in 200 days, 17 with Entangle). The Entangle guard in `suite-parser.js` now counts the
bandit opener only (half of the 24 casts in the 12 days went to the Sand-Pit Worms, a fair target). Learn play moved on 6 of the 48 hash
lines (the Young Dragon days and one walled medium day); the fixture is regenerated.

### Step 9: which of us is most worth protecting

The finding: every hit point on our side is worth the same to the scoring. A foe's threat factor (1 + DPR / `dprScale`) is its damage whoever it
lands on, and the draw in `v2Danger` ("Drawing fire") compares the damage the others take with the damage u takes, point for point. RC3 and
BAN10 point at the same gap ("Drawing fire again"): the Gladiators hitting the Cleric costs the party more than the same damage on Tacitus,
because the Cleric's turns, heals, slots and concentration ride on fewer hit points.

**Worth per hit point** (`v2WorthMap`, `ai-v2.js`): for each creature o of u's side on the board, what its going down costs, on
`v2OwnWorth`'s scale read for o (its round × `dropRounds` × `dropRound` + `dropLife` + the ally it keeps a revive slot for +
its running concentration, `concValue` × `w.worthConc`), over its maximum HP. Its round is `v2RoundWorth`'s (damage × the foes' threat, at
least `backHealer` for a healer) with the damage read from its kit (`kDprKit`: its best spell while it has the slots, heals on the hurt)
rather than its first attack, so a caster's round is its spells'. Each is divided by the side's mean and kept within
[1 / `worthCap`, `worthCap`]; the factor is 1 + `w.worthHp` × (m − 1). Our own side's facts only (rule 4 is about the other side); the
foes' DPR in o's round goes through `kDpr` as in `v2RoundWorth`. Once per turn per side (`turnSeq`).

**Where it is read.**
- *Whom a foe threatens* (`v2GuardOf(u, t)`): the mean factor over u's side within t's reach next round (its speed + `kReach`); 1 when it
  reaches nobody. `kDprW` multiplies by it, so a foe beside our Cleric is worth more to hit, kill or hold down than the same foe beside our
  Fighter (the damage and kill terms of `v2Value`), and `v2Control` multiplies its one-round denial (`per`) by it.
- *The draw* (`v2Danger`): each ally's damage in the draw × its factor, u's own × u's, so a body that takes hits off a creature worth more per
  hit point draws more (Tacitus beside the Cleric).

Weights `w.worthHp` (0: off, see the results; 1 turns it on), `w.worthCap` (2), `w.worthConc` (1). Both sides would play it (monsters' own
worth: a caster boss among brutes). Harness: RC3, BAN10, the hard days (C-Zaki, Mixed), and the whole table.

**Results: measured worse, left off.** What the measure says is not what the finding expected: on RC3 the Cleric's worth per hit point is the
lowest of the three (0.68 against Tacitus 1.25 and the Fighter 1.06 at the start), because her round (a heal, `backHealer` 10, or her kit's
14) is smaller than Tacitus's 19 on the same 43 HP; her slots are a day's resource, not something a drop costs mid-fight, and her
concentration counts only while she holds a spell. So the term protects the damage dealers, not the healer. With `worthHp` 1, against the
same code at 0 (200 runs): RC3 open 81.0 → 83.0, learn 75.0 → 77.5, blind 87.5 → 87.0; BAN10 within a point; Mixed hard day 96.0 → 95.5 with
damage taken 199 → 171 (sweep 0.5 / 2: 187 / 159); C-Zaki hard day 98.5 → 99.0 with damage taken 110 → 124. The whole table against step 7:
636 of 1088 rows moved (both sides play it, so nearly every log moves), 6 worse beyond 2 SE and 1 better; the 6 are the TIER undead and beast
days (5 Mummies, 3 Wights, 8 Zombies; 5 Owlbears, 8 Dire Wolves). At 600 runs the undead day is about 5 points worse for the party in most
arms (open mindless 70.3 → 63.5, animal 56.3 → 50.2, learn auto 64.7 → 59.3, learn mindless 76.2 → 69.8; open auto the other way, 42.2 →
48.0); with only the party playing it (monsters at 0) still about 2 points worse on average (44.0, 67.8, 53.0, 61.8, 76.2, 55.3 against
42.2, 70.3, 56.3, 64.7, 76.2, 58.3). No row gains a win beyond noise. So `worthHp` ships at 0 (the play hashes are those of step 7) with the
code in place; what it would need: a worth that sees what a drop costs a healer's side (the heals not cast while she is down, on the
damage the others take meanwhile), which the RC3 notes above already ask for, and a reason the undead day loses (the mummies' and wights'
focus moves off the party's front line when the monsters read it).

### Step 10: Legendary Resistance to keep concentration

The finding: `damage` (`core.js`) rolls the concentration save with no source and its stakes set to 0, so the weighed Legendary Resistance
(`bossLR`, boss tier, `legRes: 'weigh'`) never sees it, and a boss holding a spell drops it with its uses unspent.

Who holds concentration with Legendary Resistance: no SRD 5.2 monster as the reader builds them (their spells are innate actions with no
concentration flag; a Lich's or a Mage's Fly and Invisibility are not held), so today it is Sevrin Vauquelin (Regression Field, Slow, Confusion,
Mental Prison, Forcecage) and any homebrew boss with `ext.conc` features or spellbook spells.

**The term.** The concentration save passes the damager to `saveRoll` as `sopt.from` (not as `src`: nothing else on that save may read it,
not learning the DC, Silvery Barbs or cover). `weighLR` takes `src || sopt.from` for "a save against the other side". `bossLR` adds to the
loss what the spell is worth to keep: `v2Holding(t, v2Ctx(t, 0))` (its running concentration as its own turn prices it: the effects it holds
on our side, the zone, its own buff, its summons) × `boss.lrConc`. Nothing else on a concentration save counts (no condition, no damage), so
with `lrConc` 0 the save is never bought, the old play. The price of a use is unchanged (the worst effect shown, `lrKeep`, `lrSpare`, `life`).
The rule path (`legRes: 'rule'`, the tiers below boss) is unchanged: a concentration save still has no stakes there.

Weight `boss.lrConc` (0 in `AI_BASE`, 1 in the boss tier). Harness: the SEV rows and a new `LRC` scenario (a Mage given Legendary
Resistance (3/Day) and Hold Person and Hypnotic Pattern for its Fireball and Cone of Cold, two Ogres, against Fighter, Rogue, Cleric and Wizard).
The LR use is logged "… to keep concentration on <spell>". `v2Holding` is read on the boss's own context (`bossHeld`, its footprint put in
`_mn` while it is read), off its turn.

**Results (200 runs, same seeds; final code, `worthHp` 0).** LRC, party win with `lrConc` 1 against 0: open 87.5 against 92.5 (± 2.3 / 1.9;
the boss keeps its spell 0.46 times a fight and drops it 0.29 times instead of 0.46), learn 97.5 / 98.0, blind 98.5 / 98.5 (the Mage casts its
control spell 0.49 and 0.10 times a fight there, and is down before the question comes up). With step 9 on, the same rows were 86.5 / 93.0. Swept in open (step 9 on): 0.5 → 87.5, 1 → 86.5, 2 → 85.5, 4 → 85.0 (flat inside
noise: a held Hold Person is worth far more than the discounted price of a use, so the weight only decides the close calls). SEV: 7 weighings in
100 open fights, 6 bought, no row moves beyond noise (Sevrin's holds end on a new cast or its death more often than on a failed save with uses
left). Play hashes unchanged (no fixture day has a concentrating creature with Legendary Resistance).

## Threat table regenerated for the whole Library (December 2026; report in runs/threat-table/REPORT.md)

The table in `AI_BASE.threat.table` (learn mode, "The threat estimate") was measured when the Library held 47 monsters (9 rows of 2 to 10 monsters,
`cond` three conditions, `legCr` 19). The Library now holds all 341 SRD 5.2 monsters, so `node tools/build-threat.js` was rerun unchanged (same CR
groups, same medians, same rising columns): rows now rest on 11 to 54 monsters each, the first row is CR 0 (it had begun at 1/8), `cond` has the
eleven conditions with three or more inflicters (Paralyzed, Petrified, Unconscious, Incapacitated, Frightened, Charmed, Blinded, Grappled added),
`legCr` is 17. Only learn reads the table (`threatOn`); open and blind play, and the old classic reading, are untouched, so their play hashes do not
move. Learn play moved on purpose: `tests/fixtures/hashes-learn.txt` is regenerated in the same commit (43 of 48 lines). Numbers: runs/threat-table/REPORT.md.

### Conditions need 20 inflicters (follow-up)

With the whole Library the `cond` list had eleven conditions, three or more inflicters each. Several have a few inflicters over a huge CR range
(Frightened: 13, CR 1 to 30, median 7; Paralyzed 12, Blinded 17, Incapacitated 18, Charmed 8…), so seeing one read the kind as CR 6 to 12 (`floor`
pulls a quarter of the way). The Mummy (CR 3, Dreadful Glare frightens) was read far too strong and the learning party lost 10 to 18 points on the undead
TIER day (bisected: runs/threat-table/REPORT.md). `tools/build-threat.js` now keeps a condition only with `MIN_INFLICT` = 20 inflicters: Restrained 31, Poisoned 24,
Grappled 39, Prone 54. Learn play moves again; the fixture is regenerated in the commit.

## Redirect Attack, hydra heads, troll limbs (December 2026; report in runs/traits3/REPORT.md)

Three monster traits that were left unread by "Common monster traits" (docs/custom-mechanics.md I). Each is read from its wording (docs/custom-mechanics.md J);
the rules are engine flags, the AI gets two terms.

**Redirect Attack** (SRD Goblin Boss; the 2014 "another goblin" wording too). `ext.redirectAttack = { within, sizes, kind, sees }`. Rule (`redirectTry`,
`reactions.js`, called from `attackOnce` before the roll): when a foe makes an attack roll against the holder (not from inside it), the holder has its reaction,
is not incapacitated and (with `sees`) can see the attacker, it may pick an ally within `within` ft (the sizes named, the kind named for "another goblin"; standing,
on the board, not the attacker, its body the same size as the holder's, neither grappled, grappling nor mounted). They swap squares and the ally becomes the
target of that roll. It is decided before the d20 is rolled.
AI term `redirectValue` (one currency: the v2Value of a hit): for the holder and each ally, the hit chance against it × (the damage up to its HP × (1 + its DPR /
`w.dprScale`) × `w.damage`, + the kill value (its DPR × `w.killRounds` + 5) × `w.kill` when the hit's average drops it). Value = the holder's loss − `react.redirect` × the
ally's; it redirects to the ally with the smallest loss when the value beats `react.base` × `react.redirectKeep` (the reaction kept for an opportunity attack).
Hit chances: open, the attacker's real bonus; otherwise a bonus that gives `rolls.foeHit` against the holder's own AC. The attacker does not plan for it.

**Multiple heads** (SRD Hydra). `ext.heads = { n, dmg, grow, stopBy, heal, oa }`; the routine that "makes as many Bite attacks as it has heads" carries
`ext.perHead`. Rules (`core.js` `damage`, `encounter.js` `turn`): 25 damage or more taken during one turn (counted per `turnSeq`) kills one head, once a turn; no head left,
it dies; at the end of its own turn with a head left, each head lost since its last turn grows back as `grow` heads and it regains `heal` HP, unless it took damage of
a `stopBy` type since then. The routine makes one swing per head. Reactive Heads (`oa`): heads − 1 extra reactions for opportunity attacks only (`oaReady`/`oaSpend`).
AI: nothing new. The planning estimates read the routine's starting count; the danger map reads one reaction.

**Regeneration that holds at 0 HP** ("dies only if it starts its turn with 0 Hit Points and doesn't regenerate"; Troll, Troll Limb). `ext.regen.hold`. Rule
(`core.js`): a holder dropped to 0 HP whose Regeneration still works falls (Prone, `u.regenDown`) instead of dying; `alive` is false, so it does not keep its side in the
fight. Damage of a `stopBy` type while down kills it (it cannot regenerate at the start of its turn); at the start of its turn it regains its HP and gets up, or dies if
the trait is off. When the fight is won with one down, the party finishes it. One already stopped (fire since its last turn) dies at once.
AI term (`v2Value`, a downed foe that is not a PC): the chance the action deals a `stopBy` type to it × its kill value (DPR × `w.killRounds` + 5) × `w.kill` × `w.regenFinish`.
The downed foe joins the v2 target pool only when the side knows what stops it (`kRegenStop`: open, its real types; learn and blind, once it has been seen not to regenerate).
A second term prices the drop itself. Dropping a holder whose Regeneration still works does not end its turns: it stands at the start of its next turn and acts.
So when the side knows it holds (`kRegenHold`: open reads `u.regenHold`; learn and blind, once one has been seen to fall), and the drop will not kill it, the kill term of
`v2Value` is × (1 − `w.regenUp`). The drop does not kill it unless the action deals a known `stopBy` type or the trait is already off (`regenOff`, fire since its last turn).
What is left of the kill value stands for the drops that end the fight, because the last foe standing falls. This follows the known-revive term (`vocab.revive`).
Measured on the Troll days without fire (SUM4, SUM6 in `tests/ai-compare.js`); the report is `runs/traits3/REPORT.md`.

**Loathsome Limbs** (SRD Troll). `ext.sever = { n, slash, into, creature }` (`creature`: the Troll Limb's statblock, found in the same paste or the Library). Rule
(`severCheck`, after every creature's turn): a holder that ends the turn Bloodied, having taken `slash`+ Slashing damage during it, loses a limb (`n` a day): the limb
appears as its own creature by it and acts right after its turn; the holder gains a level of Exhaustion per missing limb and loses them all the next time it regains
hit points. AI: nothing new (the limb plays on the tiers like any monster).

## Rules backlog (December 2026; report in runs/backlog-rules/REPORT.md)

Four items from the rules backlog (`runs/plan/PLAN.md` "Phase 8", `runs/scan/REPORT.md` 10 and 11), one commit each.

### 1. Luck, Indomitable and the other rerolls on concentration saves

The finding: a concentration save (`damage`, `core.js`) runs with `_saveStakes` 0, so every reroll in `saveRoll` that waits for "a save that matters"
(Luck points, Indomitable and Disciplined Survivor, Heroic Inspiration, Living Legend, Stroke of Luck, and Legendary Resistance on the rule path
below the boss tier) is never spent to keep a spell. Step 10 of "Scan findings 7, 9 and 10" did it for the boss tier's weighed Legendary Resistance only.

**The term.** On a failed concentration save of a creature that has one of those rerolls, the save counts as one that matters (`_saveStakes` 1) when
the spell it holds is worth at least `react.concStake` of its own turns: `concStake` (`ai-boss.js`) compares `bossHeld(t)` (`v2Holding` on its own
context: the effects it holds on the other side, its allies' buffs, its zone, its summons) with `react.concStake` × `bossTurnWorth(t)` (its DPR, at
least 4; the same two numbers the boss tier's `bossLR` weighs for concentration). The rerolls then follow their own rules unchanged (Luck before
Indomitable, and so on). The weighed Legendary Resistance (boss tier) keeps its own price and does not read this. Nothing is computed for a creature
without a reroll, or when the save passes. `react.concStake` 0 = off, the old play. v2's own estimate of keeping a spell (`pfConc`) does not count
the rerolls (left as before). The log says "… spends a luck point on the save to keep concentration" / "… uses Indomitable: rerolls the save to keep
concentration (…)".

**Results (200 runs, same seeds).** No play hash moved (no fixture day has a concentrating creature with one of these rerolls). New scenario `LUC`
(`tests/ai-compare.js`: the class Wizard with Lucky (3 points), Hold Person and Hypnotic Pattern, the Cleric with Indomitable (1, +5) and Hold Person,
Fighter and Rogue, against a Mage and two Ogres). Party win, on (1) / off (0) / 0.25 / 4: open 79.5 / 80.5 / 79.5 / 79.5 (± 2.9), learn 77.5 / 77.0 /
77.5 / 77.5, blind 83.0 / 84.0 / 83.0 / 82.5. A reroll keeps the spell 0.18 times a fight in open (0.10 learn, 0.07 blind): rare, so the rows are
level inside noise; the weight does not move anything between 0.25 and 4 (a held Hold Person is worth many of a caster's turns). RC6/RC7 (Zaki's party,
Niko has Lucky) level with the term off (largest move 1 point). Ships at 1 as the rule.

### 2. Reactions to damage: any damage from a foe, never an ally's

What fires on damage today: Hellish Rebuke (spell data, `react: true`), statblock reaction attacks with no trigger clause or a damage trigger
(`ext.trig.on` 'damage': "When X takes damage from a creature…", Searing Retort style), and self heals on the reaction; these go through
`onDamaged` (`core.js`). The cut reactions (Uncanny Dodge, Deflect Attacks) and AC reactions (Shield) have their own hooks and are not touched.
Absorb Elements is not a 2024 PHB spell (not in `docs/spells-2024.json`) and has no model: left out.

**The findings.** (1) `damage` called `onDamaged` only for damage marked `attack` (attack rolls, darts, a save action's damage), so damage from
a creature by any other route was never answered: a lingering zone's tick (Spirit Guardians, Moonbeam), damage over time (Witch Bolt's arc is an
attack; Melf's Acid Arrow's later damage, a dot buff, a failed-save rider), a Graze, a splash, Armor of Agathys's cold, a retaliation. Hellish
Rebuke (2024): "in response to taking damage from a creature that you can see within 60 feet". (2) `onDamaged` had no side check: a creature caught
in an ally's Fireball answered its ally with Hellish Rebuke or a statblock retort.

**The rule.** `damage` calls `onDamaged` for any damage dealt by another creature of the other side (`src.team !== tgt.team`), whatever the route.
The reaction's own range and line of sight checks are unchanged. No AI term: the reaction is taken as before (Hellish Rebuke's slot price, `slotCost`).

**Results.** No play hash moved; RC6/RC7 (Zaki's party, two warlocks), C-Long day (Warlock, Wizard's Fireball, Cleric) and LIGHT5 are identical
at 200 runs: in those fights Hellish Rebuke's slot is rarely worth it and no friendly-fire area caught a warlock with its reaction ready. In the
SRD 5.2 Library only four reactions name damage in their trigger (Giant Octopus, Ochre Jelly, Black Pudding, Stone Giant), none an attack back.
Tests: suite-boss "Reactions to damage".

### 3. Enlarge/Reduce: Enlarge's size and Strength

The 2024 text (Enlarge): the target's size increases by one category (Medium to Large); it has Advantage on Strength checks and Strength saving
throws; its attacks with its enlarged weapons or Unarmed Strikes deal an extra 1d4 damage. Before: a buff of +1d4 damage only (the size row of
"Size as a real rule" said so).

**The rule.** The spell data carries `e: { enlarge: true }`. `addBuff` puts `strAdv` on the buff (`saveRoll`: Advantage on a Strength save;
`escapeTry`'s check: Advantage) and grows the body (`sizeGrow`, `shape.js`): the next size of `SIZES`, its `FOOT` side, at the nearest square
within one square where the bigger body fits (`shapeSpot`); no room, the size stays (the 2024 text: "the maximum possible size in the space
available"; with one step that is no change). Not on a creature in another form, mounted, carrying a rider, swallowed or swallowing. The buff
keeps what it was (`sizeWas`); the spell's end (`endConcentration`) or the fight's end puts it back (`sizeBack`: the old side at the nearest
square that fits, as `shapeBack`). The body change uses `shapeSeen`, so the replay draws it. A Small or Tiny creature grows a size with the same
one-square body.

**Left (partial).** Reduce (a foe: Constitution save, a size smaller, Disadvantage on Strength checks and saves, 1d4 less damage) is not an
option: the spell stays one entry, Enlarge on an ally. The AI does not price the size itself (more reach onto it, more squares it blocks,
the grapple size limits it changes); it prices the damage die and, through `effectValue`, nothing for the Strength Advantage. Saved creatures
keep their old Enlarge until re-imported; Zaki's party file (Faithwalker) was given the flag by hand.

**Results.** No play hash moved (the fixture days' saved Enlarge has no flag). RC6/RC7 identical at 200 runs (Faithwalker does not cast it
there). `runs/backlog-rules/scripts/enlarge.js` (the class Wizard given Enlarge/Reduce and a slot, Fighter, Paladin, Cleric, 200 days each):
casts 0 / 0.07 / 0.06 a day on the ogre, mixed and bandit days, every cast grows its target, party win 100 / 24.5 / 96.0 against 100 / 24.5 /
96.5 before. It is still rarely cast (scan finding 7); pricing the size is the AI half left above.

### 4. Legendary moves the reader dropped

`runs/backlog-rules/scripts/legmoves.js` lists every "movement only" note over the 341 SRD 5.2 monsters: 16, four of them legendary (Vampire
Bat Form and Mist Form's Deathless Strike, the Tarrasque's Onslaught and World-Shaking Movement). The 2024 dragons' Pounce ("moves up to half its
Speed, and it makes one Rend attack") was already read (`ext.legMove`, Phase 8 step 5). Why the four were lost:
- **"makes one Claw or Tail attack"**: the reuse of a named attack took the words "Claw or Tail" as one name. Now each named attack is its own
  legendary option (`Onslaught (Claw)`, `Onslaught (Tail)`), with what the entry adds (its move, cost, use); the planner picks one each time. The
  same reading gives the Mummy Lord its Necrotic Strike ("one Rotting Fist or Channel Negative Energy attack"; `lost` in the Library updated by
  hand from `tools/srd-fit.js`, the only monster whose fit moved; `tools/build-srd.js` needs the 5e-database clone).
- **A plain move that provokes no opportunity attacks** (the 2014 Vampire's "Move", a homebrew "Withdraw"): pattern `legendary-move`
  (`parser/patterns.js`): "X moves / flies / swims up to (half) its (fly…) Speed / N feet without provoking opportunity attacks", nothing else, is
  the hop's shape (`ext.teleport` = the feet, `jump`, `legWalk`: the log says "moves"); `bossHop` prices it as a legendary hop. It lands on a
  square it can see within that distance (the path is not traced: a wall it cannot walk round is not checked). Osric's Withdraw is one.
- **Left (partial)**: a legendary walk that provokes (2014 "The tarrasque moves up to half its speed.") stays a note: the legendary planner
  has a walk only before an attack (`legMove`), and a hop would skip the opportunity attacks. World-Shaking Movement (a walk, then a shockwave
  that ends Concentration and knocks Prone) and the 2014 Wing Attack's "then fly up to half its flying speed" (the move after the effect) are
  not read. Vampire Bat Form and Mist Form name a Grave Strike their own statblocks do not have: nothing to reuse.

**Results.** No play hash moved; of the fixture statblocks only Osric reads differently (Withdraw). BOSS escort (Osric, 200 runs) identical: the
boss tier spends its legendary actions on Shard (`scripts/legcount.js`: Shard 9.33 a fight before and after, Withdraw never). The Tarrasque
(300 HP, damage × 0.25, against Fighter, Rogue, Cleric, Wizard, Paladin, 100 fights) had no legendary action before and now uses Onslaught 17.8
times a fight (Claw 12.5, Tail 5.3); party win 1 → 0.

## AI backlog: worth per hit point, held slots in learn and blind, drawing fire (December 2026; report in runs/backlog-ai/REPORT.md)

Three items left by "Scan findings 7, 9 and 10" and "Target value 2", one commit each.

### 1. Our side's hit points are not all worth the same

Step 9 above built a worth per hit point (`v2WorthMap`) and spent it on *targeting* (`v2GuardOf`: a foe beside a creature worth more is worth more
to hit or hold); it measured worse and ships off (`worthHp` 0). Two things are wrong with that version, and this item fixes both:
- *The measure.* A healer's round was `backHealer` (10) or her kit's heals on the hurt, and nobody is hurt when a fight starts, so the Cleric read
  as the least worth per hit point. A healer's going down costs her side the heals she would have cast on the damage the foes deal meanwhile:
  her round is now at least her best heal she can still cast (an action or bonus-action heal on another creature, its average), up to the foes'
  damage a round (what there is to undo), × `w.worthHeal`.
- *Where it is spent.* Not on targeting. A creature worth more per hit point should guard its own hit points more: its `safety` (the weight on
  the damage a square costs it, the opportunity attacks and hazards on the way) × 1 + `w.worthRisk` × (m − 1), m its worth over its side's mean,
  within [1 / `worthCap`, `worthCap`]. The Cleric stays further back, the Fighter steps in more freely. `worthHp` (targeting) stays 0.

The party reads it (`w.worthRiskPC` 1, `w.worthHeal` 3, the kit reading's `kitHeal`); monsters do not (`w.worthRisk` 0). Measured (200 runs,
same seeds, against `main`): RC3 open / learn / blind 81.0 → 82.0, 73.5 → 79.0, 87.5 → 89.5; BAN10 every arm within a point; the TIER undead
day, step 9's regression, +2.5 to −2.5 with a mean of +1 (no row beyond 2 SE); the beast day −1.5 to +0.5; RC5 identical. With the monsters
reading it too the undead cunning arm fell 4 more (open 33 → 29, inside noise but the wrong way), so they stay off; `worthRiskPC` 2 moved
nothing more (RC3 open −3, BAN10 +1.5). On RC3 the factors at the start are Tacitus 1.08, Fighter 0.91, Cleric 1.01 (0.93 with `worthHeal`
0); the default party's Wizard 1.35, Cleric 1.19, Fighter 0.78. A test in "Target value 2"'s neighbourhood (`tests/suite-vocab.js`).
The boss test of `lrSpare` runs its party without it (with it its 12 seeds bring no Fireball save above half HP to spend on).

### 2. Kept slots read in learn and blind

`kHeld` (what a caster holds that its side loses with it: its slots kept for the fights after this one, its concentration) was read by the
kit reader only, open mode. In learn and blind the reader does not know the slots, so it reckons them from what it has seen (`kSlotsHeld`,
`knowledge.js`): a creature seen casting a levelled spell is taken for a full caster who can cast the highest level seen (the slot levels a
full caster has when that level first comes: `SLOT_PRIOR`), less the slot levels it has been seen to spend (learn: today, remembered per
creature; blind: this fight only, it remembers nothing), never below 0. The fights still to come are `leftFor`'s (learn knows the day, blind
assumes `BLIND_FIGHTS`; both are unchanged). Concentration is seen at the table (`t.concentrating`), as it is for the kit reader. Weight
`w.heldSeen` (the share of the open price an estimate is given; 0 is the old play). Read where `kHeld` already is: the posture's pick of
their caster or healer.

Shipped at `heldSeen` 1. The goblins of a BAN10-like day read the Cleric at 148 points held in open, 12 in learn and 8 in blind on average
(learn subtracts every slot it saw spent today; blind assumes two fights and forgets the last one). Measured with the monsters learning
and blind (`FOES=learn|blind node tests/ai-compare.js`, new), 200 runs, on and off: BAN10, H4, H5, the Mixed hard day, the three-fight
day, C-Caster and C-Cleric, every row within 1 point (means −0.12 learn, −0.04 blind). The term is small next to the open one: what the
reader has seen is a fraction of what is there. Play hashes: 1 of 48 lines in default, open and learn (a mindless or animal monster reads
blind even in open mode), learn fixture regenerated. The party still reads nothing held (`dprKitPC` 0).

### 3. Drawing fire (Tacitus)

The draw (`v2Danger`, "Drawing fire") prices what one more body in an enemy's reach takes off our creatures there, less what it would cost u
itself (`drawHard`); every hit point the same, so Tacitus, no harder than the Fighter and the Cleric, never draws. With item 1's worth
per hit point the draw weighs each ally's share by its worth and u's own by u's (`w.worthDraw`, the same factor as `worthRisk`'s): a body
worth less per hit point than the healer beside it draws fire off her.

**Measured: the case is gone, the term ships off** (`worthDrawPC` 0, `worthDraw` 0; step 9 weighed the draw by `worthHp`, which is now the
targeting weight alone). `runs/backlog-ai/t3.js` replays "Drawing fire again" (RC3, party learning, 400 runs, same seeds):

| code | Tacitus | party win | Gladiator swings on Tacitus / Fighter / Cleric | his swings melee / ranged |
|---|---|---|---|---|
| `main` | as he is | 75.0 % | 5.5 / 8.9 / 4.6 | 1.4 / 4.1 |
| `main` | melee only | 74.0 % | 13.7 / 6.5 / 3.4 | 4.2 / 0 |
| item 1 and 2 | as he is | 77.8 % | 5.7 / 8.8 / 4.4 | 1.6 / 4.0 |
| item 1 and 2 | melee only | 76.0 % | 13.8 / 6.7 / 3.2 | 4.1 / 0 |
| `worthDrawPC` 1 | as he is | 79.0 % | 5.8 / 8.7 / 4.3 | 1.8 / 3.8 |

The ten points melee Tacitus was worth in target-value-2 (64.8 against 74.5) are not there any more: the jobs since then (Parry's price,
the Gladiators' kit reading, reactions, the party's area and hold terms) lifted the ranged Tacitus to where the melee one was, and melee only
is now 1 to 2 points *worse*. There is nothing left for a draw term to win. The worth-weighted draw at 1 and 2 against the same code at 0
(RC3, Duelists, the three-fight day, DUMB, C-Zaki, Brute, RC5, the Mixed day; 200 runs) moved every row by 2 points or less (means −0.02
and −0.20); `drawHard` 0.75 with it −0.18. A body worth less than the healer beside it is rare on these parties: on RC3 Tacitus reads 1.08,
the Cleric 1.01. So the code is in place and off; what would make it matter is a party whose key member is soft and in reach.

## The Ember Tyrant rows (December 2026; report in runs/ember-tyrant/REPORT.md)

The TIER "legendary with a lair" and BOSS "tyrant" rows (the Ember Tyrant, `long-homebrew-boss.txt`) fell over Phase 10 (learn animal
34 → 23, by the 2024 Blinded rules, kept) and Phase 11 (blind cunning 27 → 18, the party grappling it). Traced again on main: with the
party's grapple and shove weights at 0 every row of the scenario rises 3 to 12 points. The party (always learning in these tables) tries to
grapple or shove the Tyrant 1.5 times a day and lands one in ten (Str save +12 against DC 15), because it thinks the save is +3 to +5.

**The cause, a knowledge bug.** A grapple's or shove's save is the better of Strength and Dexterity (`saveRoll(t, dc, u, 'strdex')`), so
`learnSave` files what it sees under `'strdex'`. The maneuver terms asked `kSave` for `'str'` and `'dex'` only, where a `'strdex'`
observation counts at 0.3 (the "other abilities" weight), so a day of resisted grapples barely moved the estimate: the fourth try in a day
was priced as the first. Fix: the maneuver terms (`v2ManLand`, which a statblock grab's value uses too, and `v2GrappleValue`'s escape chance)
read the better of `kSave` for `'str'`, `'dex'` and `'strdex'` (`kSaveStrDex`, `knowledge.js`). In open mode the three agree
(`saveBonusFor` already reads `'strdex'` as the better one), so open play does not move; learn and blind learn from every grapple and shove
seen. No weight: the same term, fed the observations it was missing.

**The second cause: Disadvantage priced on all of the foe's damage.** Grappled and Prone give Disadvantage on *attack rolls*; the Tyrant
deals most of its damage by saves (Cinder Storm, Ember Burst, Fire Aura). `v2GrappleValue` (and `v2ProneValue` for a foe that cannot stand)
counted a fixed 0.9 of its DPR (0.4 for a caster) as attack rolls. Now the share is `kRollShare(u, t)` (`knowledge.js`): what t has been
seen dealing by attack rolls against everything it dealt (this fight; a learning side adds its kind's day), with the old figures as the
prior (`man.rollShare` 0.9, `man.rollShareCaster` 0.4), weighed as `man.rollSeen` (1.5) turns of its DPR, as `kDpr` blends its prior.
Damage by attack roll is what anyone at the table sees, so every mode reads it the same way. `damage` counts `u.dmgRoll` beside
`u.dmgDealt`; `learnFight` folds it into the kind (`k.dealtRoll`).

## Unnamed lair effects (December 2026; report in runs/lair/REPORT.md)

The 2014 books write a lair's effects as a list under "…takes a lair action to cause one of the following effects:", each effect a sentence
with no name ("Magma erupts from a point on the ground … DC 15 Dexterity saving throw, taking 21 (6d6) fire damage on a failed save.").
`parseBody` (`parser/entries.js`) only knew "Name. text" entries, so such a line went into the section's intro and the Ember Tyrant's lair
never ran ("Lair actions found but none could be converted"; lair/fight 0 in every BOSS row).

**The rule (parser, wording-driven).** In the Lair Actions section, a line that is not part of an entry and not the section's intro starts an
unnamed effect: a bullet always does; a line after one that ended a sentence (`.` or `:`) and that starts with a capital does; anything else
is the wrapped rest of the line before. A chunk that says "initiative count 20", "lair action" or "the following" is the intro and stays
there (it is what `noRepeatLair` reads). Each effect is then read like any named lair action (attack, save effect, heal, the pattern library);
its name is its first two words, three after an article ("Magma Erupts", "A Tremor Shakes"), and a note says so. Nothing in the engine
changes: a lair action is slot 3, `lair()` (`encounter.js`) runs it at initiative 20, `bossLair` weighs it for a boss, `bossKit` counts it.

**What to expect.** The Tyrant gets a 6d6 fire burst (DC 15 Dex, nothing on a success) every round, so the BOSS "tyrant" and TIER
"legendary with a lair" rows fall; no other fixture or Library monster has an unnamed lair effect, so nothing else may move.

## Rules backlog, group 2 (December 2026; report in runs/rules2/REPORT.md)

Three items left by "Rules backlog" above: Reduce on a foe, a legendary walk that provokes, a multiclass character's Hit Dice.

### 1. Reduce on a foe

The 2024 text (Reduce): an unwilling target makes a Constitution save (no effect on a success); on a failure its size drops one category, it has
Disadvantage on Strength checks and Strength saving throws, and its attacks with its reduced weapons or Unarmed Strikes deal 1d4 less damage
(not below 1). Concentration, up to 1 minute.

**The rule.** The spell data stays one entry (`enlarge/reduce`, Enlarge on an ally). `makeUnit` gives every creature that has Enlarge/Reduce
(`ext.enlarge` on a spell or innate spell) a second option, `Reduce` (`reduceActs`, `base.js`): a debuff on a foe, Constitution save at the
caster's spell DC (`spellStats`), the same spell (level, slot, concentration), `ext.reduce`. Saved creatures with the Enlarge flag get it too.
`addBuff` on a failed save: `b.strDis` (Disadvantage on Strength saves in `saveRoll` and on the escape check), `b.data.damage` '-1d4' (the
attack damage every buff adds, `rollBuffDamage`; a hit that deals 1 or more before it deals at least 1), and the body a size smaller
(`sizeGrow(u, -1)`, `shape.js`: the top-left square stays, a smaller body always fits; Tiny stays Tiny; `sizeWas` puts it back when the
spell ends or the fight does, as Enlarge). Simplified: every attack roll counts as "its reduced weapons" (a monster's natural weapons are).

**The AI term.** `v2ReduceValue(u, t)`: the damage a round it takes off t = the smaller of 2.5 (1d4) × its attacks a turn (`kSwings`) ×
`spell.reduceHit` (the share of attacks that hit) and its DPR by attack rolls (`kDpr` × `kRollShare`), × `w.ctlRound` × `spell.reduce`.
`v2Control` adds it × the chance the save fails (as Slow's term); `v2Holding` counts it for a held Reduce (as Slow). Weights `AI_BASE.spell.reduce`
1, `reduceHit` 0.6. The Strength Disadvantage is left at 0 (it matters only for a grapple or shove, which price the save they read).

### 2. A legendary walk that provokes

"The tarrasque moves up to half its speed." (2014): a legendary action that is a move and nothing else, without "without provoking". Before, a
note. **The rule.** Pattern `legendary-walk` (`parser/patterns.js`, beside `legendary-move`): the same shape (`ext.teleport` = the feet, so
every place that leaves hops to the boss planner leaves it too) plus `ext.walk`. `legendary()` walks it: the path from `reachMap` with that
budget, `moveAlong` (opportunity attacks, hazards, zones, as any walk). The open `kTeleport` does not count a walk.
**The AI term.** `bossHop` with `ext.walk` takes the squares the walk reaches (`reachMap`) instead of those it can see, and each square's
price adds the opportunity attacks on its path (`ctx.danger.oa(path)` × `w.oa`, as `v2TurnInner` prices a walk). No new weight.

### 3. A multiclass character's Hit Dice

Before: one die for all levels, the main class's (a Fighter 3 / Wizard 2 had 5d10). 2024: one die per level, of that level's class. **The
rule.** `ext.hitDice.pool = [{ die, count }]` (the sheet reader, when it reads more than one class it knows; `die`/`count` stay the largest die
and the total, for readers of the old shape). `hitDiceOf` gives `u.hd.pool` (largest die first) beside the totals; `shortRestHp` spends the
largest die left first (the fewest dice to heal), the log names the dice spent; a long rest gives back half the total, largest dice first.
A creature without a pool plays exactly as before.

## Movement review (December 2026; report in runs/movement/REPORT.md)

A look at how v2 picks where to move (both sides): the square search in `v2TurnInner` (every square in reach × every option, the
action taken at the end square), the threat model `v2Danger` (`at`, `oa`, `spacing`, `draw`), Dash / Dodge with `progress`, the Misty Step
`jump` mode, `hideAfter`. What was read and measured (probe `runs/movement/probe.js`, every v2 turn of ten small days, 20 seeds each):

- **The attack roll is priced from the square it starts on, not the one it attacks from.** An option's value (`v2Value`, `pl.vals`) is
  computed once per turn with `hitChance` from where the creature stands; per square only light and sight (`sightRatio`, Phase 10) and auras
  (`rollAt`, C2) are re-read. Two rules that depend on where the attacker stands were not: **Prone** (Advantage within 5 ft, Disadvantage
  from farther: a wolf 30 ft from a knocked-down Fighter read its bite at Disadvantage, though it bites from beside him at Advantage; in the
  wolf fights 48 of 100 wolf turns had a prone foe at range) and **cover** from the map (a low wall or a ledge between the square and the
  target: the shooter's own square was read for every square it could shoot from).
- **Shooting in melee was read from the foe's reach.** `meleeShoot` applied when a foe that could hit u in melee stood within its reach
  (10 ft for a Bugbear's or a Gnoll's reach weapon); the rule (`attackRoll`) is any foe within 5 ft that is not Incapacitated and sees it, and
  none for a creature with `closeShot`. Nothing priced the rule's own cases (a Mage beside the archer).
- **Cover was not in the danger of a square.** `v2Danger.at` read each ranged foe's damage as if u stood where it stands now (its expected
  damage is made with the cover u has now), so ducking behind a low wall was worth nothing.
- Read and left as they are: approach and retreat (the posture's `retreat`/`kite`, the binary reach of `at`: a melee foe deals its round
  where it can walk and strike), opportunity attacks on the whole path (`oa`), area spacing, Dash only when nothing is in reach (`anyOffense`),
  Dodge with `progress`. There is no flanking rule in the engine (2024 has none; Pack Tactics and Sneak Attack read allies, not u's square),
  and no long range. Moving after the action exists only as `hideAfter`; a split move (strike and step back) is left (below).

### 1. The attack roll from the square (`posRatio`, weight `w.posRoll`)

`hitChance(u, t, a, mod)` takes `mod.at = { x, y }`: the same estimate with u standing there (Prone's 5 ft and cover read from that square;
sight is left to `sightRatio`, which already reads it per square: both calls pass `seen`). `offAt` multiplies an attack-roll option on
`t` by `1 + (p_there / p_here − 1) × w.posRoll` when it can differ (the map has terrain, or `t` is Prone); `w.posRoll` 1. It is the same
shape as `sightRatio`. The rule itself is unchanged.

### 2. Shooting in melee by the rule

`engagedHere` (the square's `meleeShoot` factor) becomes the rule's test: a foe within 5 ft of the square, not Incapacitated, that sees it
(when a light rule is on: `kSeesAt`, its senses as u's side knows them; else u not hidden), and never for `u.closeShot`. `w.meleeShoot` keeps its value.

### 3. Cover in a square's danger (`w.coverRisk`)

In `v2Danger.at`, a ranged foe's share is × `1 + (q_there / q_here − 1) × w.coverRisk`, q its chance to hit u with the cover u would have
there from where the foe stands (`coverBetween`, the same rule as `coverAC`) against the cover u has now. The foe may walk round it, so the
weight is the measured part. Open maps (no terrain) are untouched.

**Measured, built and off** (`w.coverRisk` 0). The three cover maps (MOVE3 forest, MOVE4 dungeon, MOVE6 corridor), 200 runs, against step 2:
at 1, open/learn/blind MOVE3 +6 / 0 / +5, MOVE4 −4 / +2.5 / −3.5, MOVE6 −1 / −4 / 0 (mean +0.1, none beyond 2 SE); at 0.5 and on one side only
(party, monsters) the rows move the same few points either way, and the party-only arm gains nothing (MOVE3 +0.5 / −0.5 / −1). Half cover is
+2 AC, a tenth of a ranged foe's hits, and after step 1 the foes walk to a clear line, so the cover a square has from where they stand now
is a weak reading of next turn. A better one would price the foe's best square, as the area spacing does for its aims.

The step 1 reading is cached by what of the square the roll reads (the cover to the target, within 5 ft of it, a sun-sensitive creature in
sunlight: `posKey`), so squares that agree share one `hitChance` (hashes identical to the uncached form).

## Strike, then step back (December 2026; report in runs/stepback/REPORT.md)

The gap the movement review left. The 2024 rules let a creature break up its move: some of its speed before the action, the rest after.
Until now v2 moved, then acted, and the turn's movement ended there (`hideAfter`, walk on to a hiding place and Hide, was the one leg
after the action). A Rogue with Cunning Action, a Goblin with Nimble Escape could only take the bonus Disengage *before* the move
(`bonusDis`: slip out of reach, then act from the new square), never stab and then slip away.

### Rules

- **The second leg** (`encounter.js` `turn`): a v2 plan may carry `back = { x, y, how }`. After the action, the Action Surge, Haste's
  swing and before the flyer settles, the creature walks what is left of its speed (`speed − u._steps`) to that square. `how`:
  `'dis'` takes the bonus-action Disengage first (`canBonusDisengage`: Cunning Action, Nimble Escape, `ext.bonusDisengage`; the bonus
  action must still be free, so v2's post-action bonus and `hideAfter` are not run that turn), `'free'` needs nothing (Flyby, below), `'walk'` a
  plain walk (it provokes as any walk does; v2 only plans one that never leaves a foe's reach). The path is a fresh `reachMap` from where
  it stands after the action: the planned square if it can still get there, else the reachable square that the plan's own end values
  (`back.val`, per square) rate best, else it stays. Not for a creature that is mounted, carries a rider, drags a grappled foe, or is out
  (`out()`).
- **Flyby** ("doesn't provoke an Opportunity Attack when it flies out of an enemy's reach": Owl, Giant Owl, Flying Snake, Pteranodon, Giant
  Wasp, Hippogriff, Gargoyle in the SRD): the reader writes `ext.flyby` (`readTrait`), `makeUnit` `u.flyby`; a walk of a creature with a fly
  speed (`moveAlongSteps`) and its rise or drop (`settleAltitude`) provoke nothing. v2's danger reads it too (`v2Danger.oa`/`altOa` are 0 for
  it). A form's trait: `shape.js` `BODY` carries it.

### AI (one term, `w.stepBack` / `w.stepWalk`)

Each `act` option at square S (reached with `steps`) gets a twin with a second leg when the creature has `r = speed/5 − steps > 0` left:
the best end square E within r steps of S, by the same per-square risk the option already pays at S (`riskAt`: threat × safety + area
spacing + the keep terms). Its score is the act option's, with the bonus it would have added dropped for `'dis'`, plus
**`w.stepBack × (risk(S) − risk(E))`** (`'dis'` and `'free'`) or **`w.stepWalk × (risk(S) − risk(E))`** (`'walk'`): the damage the
creature expects not to take next round because it ends the turn at E, not S. A twin is only made when that is positive. At 1 it is as if
the creature stood at E; at 0 the twin never beats its plain option (off). The area-spacing part of the saving (`spacing(S) − spacing(E)`)
counts at **`w.stepArea`** (0.5 shipped): a step or two rarely takes a creature out of a breath's or a fireball's way, and at 1 that part
alone made Zaki's rogue spend his bonus Disengage on 5-ft steps that never left the dragon's reach (RC5 open 83% → 68%).

Shipped: `stepBack` 1, `stepWalk` 0 (built and off), `stepArea` 0.5. At `stepWalk` 1 monsters' archers kited out of reach and lost the
damage they would have done (H1, H4, A8, K6, META1, TIER's cunning pack, VOC's absorb rows), and the party's own walks away cost L20C,
F2 and FEAT4 (8 to 15 points): the danger reading is binary per foe (inside its move + reach or not), so a walk that ends just beyond one
foe's reach is counted as safe while the turn it costs is real. Results in runs/stepback/REPORT.md.

E is found by one pass per turn (`v2BackField`, `ai-v2-turn.js`): end values on the squares around the creature (2 × its move), relaxed r
times over passable squares (no walls, no standing foes; rough ground and others' spaces cost as `reachMapT` counts them); for `'walk'` every
square in an opportunity-capable foe's reach is closed (start and end), so the planned leg never provokes. It is an estimate (the board
after the action may differ: a target falls, an ally moves); the engine re-reads the path.

What it does not do: Cunning Action's Dash after the action (a longer leg; Disengage is the one that matters next to a foe), Cunning
Strike's Withdraw (half a move after a hit, no bonus action; still "not modelled" in the reader), a leg *between* attacks of one
Multiattack (2024 allows moving between attacks; one leg before and one after is what the turn has).

Harness: `node tests/ai-compare.js 200 '^STEP'` (rows `open` / `learn` / `blind` for both sides, `ENGINE=<old copy>` for before/after;
`AI_SET='{"w":{"stepBack":0}}'` for the arm without it).

## SRD monster audit (December 2026; report in runs/srd-audit/REPORT.md)

`node tools/srd-audit.js` reads every SRD 5.2 monster in the Library against what the statblock reader made of it: each named entry
(played as an action, read as a trait, named as left out in the reader's notes, flavour, or nowhere at all: "silent"), the clauses inside an
entry the reader played (the conditions it gives, damage types, Recharge and X/Day, healing, pushes, teleports, speed riders), and the header
(condition and damage immunities, resistances, speeds, senses, Legendary Resistance). `--monster <name>` prints one monster's entries;
`--json` the whole table. What it found and fixed, in the order of how many monsters each touched:

1. **Condition immunities on the 2024 Immunities line** (75 monsters). The 2024 layout prints one line, damage types then conditions:
   "Immunities Poison; Charmed, Exhaustion, Poisoned". The header reader stopped at the ";" and lost the conditions. Now read
   (`parser/header.js`). Rules: `immuneTo(holder, cond)` (`core.js`, also what `addBuff` uses) is checked by a statblock grab
   (`afterHitExt`), a party Grapple (`manDo`) and `fallProne` (falls and shoves, which `addBuff`'s holder-is-source path skipped); a
   creature immune to Grappled is never grabbed, to Prone never knocked down. AI: `v2GrappleValue` and the shove's Prone part are 0 against a
   foe known to be immune (`kImmune`: open reads it, learn once seen), the same as `v2Control` already did for conditions.
2. **A spell cast by an action** (17 monsters: Sleep, Slow, Invisibility, Fog Cloud, Mirror Image, Wall of Ice, Dominate Person, the
   Drider's and the Couatl's menus, the dragons' Guiding Light / Blazing Light / Mind Invasion). The reader's "casts X" menu
   (`statblock-parser.js`, `castsList`) needed ", using" after the names; the 2024 wording says ", requiring no spell components and using…",
   "casts the Sleep spell", or ends the entry on the spell ("…to cast Guiding Bolt (level 2 version)."). A spell in the menu with no fight
   effect (`SpellNoCombat`: Detect Thoughts, Remove Curse, Dream, Disguise Self) is now named as such, not "not modelled".
3. **"Can't take this action again until the start of its next turn"** (29 legendary monsters: every dragon, the vampire, the lich…). Read
   as `ext.legOnce` (the entry's name, on every action made from it); `legendary()` (`encounter.js`) hides an option already taken since the
   creature's last turn (`u.legUsed`, cleared in `turn`), the same way it hides one that costs more than the uses left. The Mummy Lord's
   "Glare. The mummy uses Dreadful Glare. The mummy can't take this action again…" is now read as a copy of Dreadful Glare (the reference
   reader stopped at the second sentence). `node tools/build-srd.js --refit` rewrites only `fit`/`lost` of `data/srd-monsters.js` from its
   own text after a parser change (no 5e-database clone needed).
4. **What has no effect in a fight, named as such** (about 90 monsters). `OUT_OF_FIGHT` (`parser/traits.js`, `outOfFight`) is a list of
   wordings, each with its reason, read for traits and for actions that would otherwise be "left out": coming back after death (the
   Restoration traits, Spirit Jar), breathing, mimicry, objects and structures, senses for things, 1-inch gaps (not entering a creature's
   space: Air/Water/Fire Form stay "not modelled"), Spider Climb (the Climb Speed already does it), Shape-Shift where "its game statistics
   are the same" (the forms that differ are their own Library statblocks), the vampire's Misty Escape (out of the fight either way), jumps,
   the amulet of a Shield Guardian, and so on. Such a note says "has no effect in a fight (why)"; `tools/srd-fit.js` does not count it as lost.
   Illumination ("sheds Bright Light in a 10-foot radius and Dim Light for an additional 10 feet") is `ext.glow` → `u.glow`, which
   `lightMap` sheds in place of the torch. The Xorn's "Treasure Sense." line was taken for a Treasure line (`STAT_LINE`) and merged into the
   trait above it.
5. **Swim Speed** (62 monsters). The header kept a swim speed only as a fallback walking speed. Now `ext.swim` → `u.swim` (`makeUnit`,
   carried by a shape change). Rule (2024): a creature with a Swim Speed moves through water at no extra cost, so the painted deep-water
   hazard is not difficult terrain for it: `roughAt(u, i)` (`grid.js`) is the extra cost of a square for a mover, read by `reachMapT`,
   `moveAlongSteps` and the step-back field (`v2BackField`). Plant Growth over the water (rough 3) still costs it. No fight in the hash set
   has deep water: play hashes unchanged. Burrow (21 monsters) is not modelled: the map has no under-ground.
6. **2024 auras** (5 monsters: Fire Elemental, Azer Sentinel, Salamander, Balor, Remorhaz). "Each creature in a 10-foot Emanation
   originating from the elemental takes 5 (1d10) Fire damage" at the end of its turns is the same damage aura as the 2014 "within 10 feet"
   (`readTrait`, the passive slot-5 attack), now with its damage type (a fire-immune foe takes none). A trait `outOfFight` names (the
   Aboleth's Mucus Cloud: under water, every 10 minutes) is never an aura. "30foot radius" (the SRD's missing hyphen) glows.
7. **A grab on a failed save** (10 monsters: the Constrict of the snakes, Couatl, Salamander, Behir and Marilith, the Shambling Mound's
   Engulf, the Water Elemental's Whelm, the Invisible Stalker's Vortex, the Bugbear Stalker's Quick Grapple). "Failure: … the target has
   the Grappled condition (escape DC 14), and it has the Restrained condition until the grapple ends" is the attack's `ext.grapple`
   (`readSaveEffect`; the restraint is the grapple's `restrains`, not a second condition), applied on a failed save by `afterHitExt` (the
   save attack path did already; the debuff path now does too). A save that only grabs is a debuff with no condition. AI: the statblock
   grab term in `v2Value` takes the chance of a failed save for a debuff too, on the save it names (Vortex is Con). Left out: the damage at the
   start of each turn while held (Engulf, Whelm, Vortex) and Engulf's Blinded ends with its own save, not with the grapple.
8. **Two-stage saves** (12 monsters: Basilisk, Medusa, Gorgon, Cockatrice, the brass dragons' Sleep Breath, the silver dragons' Paralyzing
   Breath). "First Failure: … Restrained … repeats the save at the end of its next turn … Second Failure: … Petrified condition instead of
   the Restrained condition" was read as the worse condition at once (a round of Petrified). Now `twoStage` (`parser/entries.js`) gives the
   first condition with repeated saves and the engine's `ext.thenOn` (the Sleep spell's second failure), on a save effect or an attack's
   rider; `ext.thenRepeat` when the worse condition repeats its own save (Paralyzing Breath; `endTurn` keeps the repeats), `ext.endsOnDamage`
   when it ends on damage (Sleep Breath). A creature immune to the worse condition stays at the first (`immuneTo`). AI: `v2Control` adds
   the second stage: the chance the first repeat fails × what the worse condition adds over the first for a round × the rounds it then
   lasts (its own repeats, or the rest of the fight, × `w.lull` when damage ends it), weight `w.thenOn` (1). It prices the Sleep spell's second
   stage too; the play hashes did not move.
9. **Hit Point maximum drain** (8 monsters: Specter, Wight, Wraith, Succubus, Clay Golem, Vampire Spawn, the vampire's two forms). "Its Hit
   Point maximum decreases by an amount equal to the (Necrotic) damage taken" is `ext.onHit.maxDrain` (`drainIn`, `parser/entries.js`: the
   share of the damage dealt, the named type's part of the dice), "and the vampire regains Hit Points equal to that amount" `ext.onHit.drain`
   at the same share (Vampiric Touch's `drain: true` stays the whole damage). `onHitEffects` lowers `t.maxHp` (at least 1) for the rest of
   the day: short rests and healing stop below it. No AI term (the damage is already priced; the lost maximum is a later fight's cost).
10. **Wordings** (5 monsters): "While in sunlight, the shadow has Disadvantage on D20 Tests" is sunlight sensitivity (its attack rolls;
   its saves in sunlight are not played); the vampires' Running Water is named as no effect in a fight (the map has no running water).

## Burrowing (December 2026; the SRD audit's gaps, report in runs/gaps4/REPORT.md)

21 SRD monsters have a Burrow Speed (badgers, Ankheg, Bulette, Earth Elemental, Xorn, Remorhaz, Purple Worm, Tarrasque, the brass, white
and blue dragons). The board had no under-ground; a burrower walked.

**Rules** (engine, not AI). The Speed line's "Burrow 40 ft." is `ext.burrow` → `u.burrow`. A burrower's move may go under the board:
`digMap` (`grid.js`, what `reachMap` gives while `u._dig` is set) is 5 ft a square in any direction under creatures, rough ground and
hazards. The map's walls are rock: a burrower goes round them, unless it can dig rock: "can burrow through solid rock at half its Burrow
Speed" (Tunneler) is `ext.digRock` 2 (a square with rock in its body costs 2), "can burrow through nonmagical, unworked earth and stone"
(Earth Glide) 1. It can't come up with rock under its body (`noEnd`). `digTo(u, x, y, steps, stay)` (`encounter.js`) carries a dig out
as one move: no opportunity attack (nobody sees it leave), no hazard or zone on the way. With `stay` it ends **under the ground**:
`u.under`, `onBoard` false, so nothing sees, targets or catches it (areas, auras, zones), it takes no legendary action, and another
creature may stand over it; it keeps its turns (the turn loop's off-board skip lets `u.under` through). Otherwise it comes up at (x, y):
the hazard there, zones, being spotted, and **a readied attack** of any foe whose reach it comes up in (`readyStrike`). `digSpeed`: its
burrow speed with the walking speed's slows in proportion (Prone's cost, Spirit Guardians, buffs); `digLeft`: the squares left after the
distance moved (2024: switching speeds subtracts the distance already moved). A flyer digs only from the ground. The replay draws a
burrower under the ground faint (`away: 'under'`).

**AI** (terms, not vetoes; weights in `AI_BASE.w` and `AI_BASE.react`):
- `v2DigTurn` (`ai-v2-turn.js`, `w.dig` 1): a burrower's turn is weighed a second time with its move under the board (`v2TurnInner` with
  `u._dig`: the dig map's squares, no opportunity attacks or hazards on the path, the landing square's hazard). Its options: come up and
  act (the square's danger counts as for anyone), or stay under at a square (`mode 'under'`, and Dash: progress, no danger). The better of
  the two turns is played; underground it has only the dig turn.
- The dive (`w.stepDig` 1): an act option's twin that goes back under where it acted when burrowing is left after the move
  (`back.how 'dig'`, carried out by `stepBack`): worth the danger, area spacing and concentration risk of that square × `w.stepDig`. A boss's
  off-turn kit (`bossKit`) is not added to an option that ends under.
- The other side: a foe that went under is in `ctx.under` (`v2Ctx`; the dive is seen). A creature with no foe on the board still weighs its
  turn (Dodge, Ready, heals). `readyAt` adds each foe under the ground: it comes up beside the one it goes for, likely where it went down,
  so the chance is 1 within reach of that spot, else half the share of our side within our reach, × `react.readyUnder` (0.8). With every
  foe under, the reaction's price is `react.base` × `react.readyUnderBase` (0.25): it has little else to do. The burrower does not see the
  readied swings from below (no tremorsense on the party), so it does not avoid them.

Left out: tremorsense to find a creature under the ground; a creature of the party with a Burrow Speed (Wild Shape's forms have none);
the tunnel a Tunneler leaves (nobody follows it in a fight); Earth Glide's "unworked" (every wall counts as stone it can pass).

## Answers to a burrower (December 2026; report in runs/burrow-counter/REPORT.md)

zaki: the party should have more ways to answer a burrower than one readied swing (after the BUR rows fell). What was missing:

**Rules** (engine, not AI):
- A Grappled or Restrained burrower could still dig: `digSpeed` read only the walking speed's slows, and `digTo` dropped the grapple as it went
  under. 2024: Grappled and Restrained make its Speed 0, every speed it has. `digSpeed` is now 0 for both, so neither its turn under the board
  (`v2DigTurn`) nor the dive after acting (`stepBack`, `back.how 'dig'`) is open to it. Prone was already right: standing costs half its
  speed first (`speedOf`, `digSpeed` in proportion).
- An action paid in movement ("The bulette spends 5 feet of movement to jump to …", Deadly Leap) is `ext.moveCost` (the statblock reader, beside
  `legOnce`); `usable` refuses it while Grappled or Restrained, or on its own turn with less movement left than it costs. Deadly Leap was
  being made by a grappled, prone Bulette.
- **A readied grab.** The Ready action can hold a Grapple (2024: an Unarmed Strike option, one attack on the reaction). `readyStrike` hands a
  readied maneuver to `manDo` with `one` (no other swings of the Attack action). A burrower that comes up beside the grappler and fails its save
  is held: speed 0, it can't go back under, and the party's next turns reach it in full. It escapes with its action (the tiers' Escape),
  which costs it its attack.

**AI** (terms, not vetoes):
- `kBurrow(u, t)` (`knowledge.js`): t goes under the ground to get away. A way it plays, not only a number on its statblock, so every mode reads
  it from what was seen (`u.digSeen`, set by `digTo` when it goes under or comes up; learn also remembers it for its kind). A dragon with a
  Burrow Speed that would rather fly is not counted as a diver until it dives (open mode counting it from the start made the party grapple the
  young blue dragon: BUR3 open −6).
- `v2PinDive` (`ai-v2-mech.js`, weight `man.pinDive` 1), added to `v2GrappleValue` for a known diver: what each of our side gains on it while
  it is held, its best attack on t less one swing of it (the readied swing it would meet if it dove again), summed, capped at t's hit points,
  in damage-worth (as Help). This prices a grab on a turn and a readied one alike.
- The ready option (`v2TurnInner`) weighs a readied Grapple beside the readied swing (`readyOn`, cached per foe): the chance its save fails ×
  `v2GrappleValue` (with `under: true` for a foe under the ground, priced as it comes up) × `react.readyGrab` (1), × the chance every grab one
  of ours has already readied fails (only one hold is needed). The better of the two is readied.

Rows (`node tests/ai-compare.js 200 '^BUR'`, arm `nograb` = `react.readyGrab` 0 and `man.pinDive` 0, the play of main): BUR5 (xorns and an
earth elemental in the dungeon) open 37 → 64.5, learn 18.5 → 54, blind 4.5 → 28; BUR1 (bulettes) open 71.5 → 78, learn 64.5 → 84.5, blind
75.5 → 77.5; the bulettes dive about a third less. BUR3 (young blue dragon, a flier) 1-4 points lower, inside 2 SE. Left out: readying a spell
(2024: the slot is spent and held with Concentration), casting a lingering zone (Spirit Guardians) for a foe still under the ground,
tremorsense for the party, Earth Glide's "unworked" stone (every map wall counts as stone it can pass).

## Sharing and passing through spaces (December 2026; SRD audit gap 2)

Read from wording by `readTrait` (`parser/traits.js`):
- **Swarm** ("can occupy another creature's space and vice versa") → `ext.swarm`; with "can't regain Hit Points or gain Temporary Hit Points",
  `ext.noHeal`. The unit gets `passFoes` (a hostile space doesn't block it), `stopIn: 'any'` (it may end in anyone's space) and `hostsOthers`
  (anyone may pass and end in its space; `this.anyHost`, set in `mountSetup` and `addUnit`). `heal` does nothing to a `noHeal` creature.
  The "or N (dice) … if the swarm is Bloodied" damage is `ext.bloodied.dpr` on the attack (`readAttack`), rolled by `attackOnce` and
  estimated by `expected` while the attacker is at half its hit points or less.
- **Incorporeal Movement** ("move through other creatures and objects as if they were Difficult Terrain") → `ext.incorporeal` → `passFoes`.
  It may not end in a creature's space (the book's 1d10 Force for ending inside is never taken). Walls stay walls: the map's walls are rock
  and room boundaries, not objects (left out).
- **Air, Fire, Water Form** ("can enter a creature's / an enemy's space and stop there") → `ext.enterSpace` `'any'` | `'enemy'` → `passFoes`,
  `stopIn`. Fire Form's "the first time it enters a creature's space on a turn, that creature takes 5 (1d10) Fire damage" → `ext.enterHit`
  (`{ dice, type }`), dealt in `moveAlongSteps` once per creature per turn.

Rules: `shareOk(mover, o)` says whether a mover may end in o's space; `occupant(x, y, n, skip, share)` skips those when `share`; `fits` and
`takenFor` pass it for a mover that may share (`sharing(u)`), so the AI's end squares and the rules agree; `moveAlong` steps back only from a
space it may not share. `reachMapRaw` does not block a `passFoes` mover or anyone at a swarm's space; another's space is still difficult terrain.
Nothing in the AI changed: it already picks end squares from `takenFor`, and melee reach from inside a body is 0 ft. Fire Form's burn is not
priced (an elemental enters a space only when that square is best for other reasons). Play hashes do not move (no fixture has these traits).
Tests: `TEST_PART=gaps`, section "SRD gaps 2". Rows: `node tests/ai-compare.js 200 '^SHARE'` (`ENGINE=<old copy>` for before).

## Shapechange for monsters (December 2026; SRD audit gap 3)

Twelve SRD monsters (the five adult and five ancient metallic dragons, Couatl, Deva) cast "Shapechange (Beast or Humanoid form only, no Temporary
Hit Points gained from the spell, and no Concentration or Temporary Hit Points required to maintain the spell)" at will. The spell was already
modelled for casters (`ext.shape.kind 'change'`, "The last spells"); the reader lost it because the spell list was split at every comma,
the ones inside the parentheses too. `parseSpellcasting` now splits only outside parentheses, and `make` reads a shape spell's own terms:
`ext.shape.types` (the form types; `shapeForms` offers none when 'beast' is not among them, all `SHAPE_FORMS` being beasts), `noTemp`
(`shapeCast` gives 0 temporary HP, `shapeWorth` counts no gain), `noConc` (no concentration taken). In a form a monster keeps its innate
spells as a caster keeps its spell list (`shapeInto`: `ext.innateSpell`, not an item's), never Shapechange itself (the 2024 Magic action to
take another form is left out, as for casters).

The AI is the casters' (`v2ShapeValue`, `shapeWorth`): with no temporary HP the only gain is a beast's attack beating its own, so a dragon
stays a dragon and a Deva sometimes takes a Tyrannosaurus Rex (its forms: CR at most its own). Rows `SHARE5`, `SHARE6`
(`node tests/ai-compare.js 200 '^SHARE[56]'`); an `ENGINE=` run with the new reader on the old engine is not a fair "before" there (the old
engine gives these monsters the form's temporary HP and concentration). Tests: section "SRD gaps 3".

## Creatures made mid-fight (December 2026; SRD audit gap 4)

All of them ride on the summon machinery ("Summons and companions": `ext.summon` → `summonCast` → `addUnit`), read from wording by patterns in
`parser/patterns.js` (section "creatures made mid-fight"):
- **Create Specter** (pattern `raise-corpse`): "targets a Humanoid corpse within 10 feet … dead for no longer than 1 minute … rises as a Specter …
  under the wraith's control … no more than seven" → an action with `ext.summon = { into, keep, max, real, corpse: { types, within, fresh } }`.
  `corpseFor` (`board.js`) finds the nearest corpse (dead, of those types, `u.diedAt` no more than `fresh` rounds ago, not `risen`, not a summon);
  `summonRoom` gates `usable` (a corpse, fewer than `max` alive). The spirit rises in the corpse's space (or the nearest free one); the corpse is
  `risen`. A party member raised so stays dead (nothing brings it back that day; revival code is not told).
- **Animate Trees** (pattern `animate-kin`): "animates up to two trees … Each tree uses the Treant stat block, except … Intelligence and Charisma scores
  of 1 … lacks this action … until it dies, the treant dies, or it is more than 120 feet from the treant" → `into: 'self'` (a copy of the maker
  without the action, `dull` Int/Cha 1), `withOwner` (`kill` dismisses them), `leash` (`summonTick`). The War Table has no trees: they are
  assumed near the treant, within 60 ft.
- The creature behind `into` is found by `parse` (`statblock-parser.js`), as for the troll's limbs: the same paste, else the Library; without it
  the action is left out, with a note. `def.keep`: casting again keeps the earlier ones (`summonCast`, `v2SummonValue`); `def.real`: a creature of
  its own, "slain" rather than "disappears".
- **Split** (pattern `split`, reaction or trait): `ext.split = { sizes, minHp, types, bloodied, reaction }` → `u.split`; `damage` calls `splitUp`
  when the hit makes it Bloodied or is of a type it names, even one it is immune to ("subjected to"). It stays as one half and a copy joins right
  after it, each a size smaller with half the HP (round down) as their maximum; a Small one no longer splits.
- **Coven Magic** casts only spells with no effect in a fight (Find Familiar is a pre-fight cast, which monsters never make): `idleCasts` in
  `outOfFight` (`parser/traits.js`) names it so, for any trait whose cast list is all such spells.
- **Summon spells cast by monsters** (zaki: summons through spells too): a party caster's Summon Beast & co. already worked; a monster's spellbook
  takes the same path. An innate one (1/Day Each: Summon Beast) now carries `ext.summon.level` (the spell's level) and `at` (its "(level N version)"),
  used by `summonCast` and `v2SummonValue`, and `ext.conc` (its concentration holds the creature). Conjure Animals and the other 2024 conjurations
  are areas, not creatures, in the 2024 rules; Animate Dead and Create Undead take a minute and are pre-fight casts, never cast by monsters.

AI: what exists prices them (`v2SummonValue` for Create Specter, Animate Trees and summon spells; the copies play on the maker's profile). The
party does not plan around Split (it still slashes a pudding). Play hashes do not move. Tests: section "SRD gaps 4" (fixture
`tests/statblocks/grove-caller-homebrew.txt`). Rows `SHARE7`, `SHARE8`.

## The rest of the SRD (December 2026; report in runs/burrow-counter/REPORT.md)

zaki: model the rest of the SRD. The audit (`node tools/srd-audit.js`) found 253 monsters fully modelled, 87 partly and one not (Shrieker
Fungus). Most common gaps first; each is read from wording, so a homebrew statblock with the same words gets it too.

1. **Spells a monster never casts in a fight** (24 monsters). `SpellOutOfFight` (`spell-data.js`): the escapes (Teleport, Etherealness, Word of
   Recall, Gaseous Form…: the War Table plays a fight to its end), the spells whose casting time is longer than a fight (Geas, Wind Walk, Raise
   Dead, Resurrection), Mage Armor (cast before the fight; the statblock's AC already counts it) and Control Water (no water on the map). The
   monster reader names them "Spells a monster never casts in a fight: … (why)", not "skipped"; the party's sheets keep reading
   `SpellUnmodelled` (a caster may do these between fights). **Mind Spike** was missing from the spell data (the dragons cast it): added
   (level 2, Wis save, 3d8 Psychic, half on a success, +1d8 a slot level; its concentration only tracks the target and ends as idle).
2. **Weakening Breath** (the four gold dragons): "Disadvantage on Strength-based D20 Tests and subtracts 2 (1d4) from its damage rolls" is
   `weakIn` (`parser/entries.js`): Ray of Enfeeblement's shape (attack rolls at Disadvantage, the damage less the dice) and `ext.strDis`
   (`addBuff`: `b.strDis`, its Strength saves at Disadvantage, as Reduce).
3. **Leap** (Bulette, Lamia, Half-Dragon, Giant Ape, Hezrou: "jumps up to 30 feet by spending 10 feet of movement") and **Deathless Agility**
   ("takes the Dash or Disengage action"): pattern `bonus-move` → `ext.bonusMove` (20, or 'speed' for a bonus Dash) → `u.bonusMove`. AI:
   `v2Turn` weighs the turn again with the farther move and the bonus action spent, when the plain turn has nothing to act on (`w.bonusMove` 1;
   taken when it beats the plain turn by `w.bonusMoveCost` 2); `turn` spends the bonus action. Deathless Agility also sets `bonusDisengage`.
   **Deadly Leap**'s movement is `ext.moveCost` ("Answers to a burrower").
4. **Agile** (Deer, Rat): "doesn't provoke an Opportunity Attack when it moves out of an enemy's reach" is `ext.agile` → `u.agile`: Flyby for
   every move (the same four checks: `moveAlongSteps`, `stepBack`, `v2Danger`, the step-back twin).
5. **Bloodied Fury / Frenzy** (Boar, Giant Boar, Berserker): pattern `bloodied-advantage` → traits `beforeAction` / `onSave` with `hpBelow: 50`
   (melee only when it says "melee attack rolls").

Batch 2 (audit 283 → 302 fully modelled; tests `TEST_PART=gaps`, "The rest of the SRD, batch 2"). Play hashes do not move (no fixture monster has these).
6. **Evasion** (Assassin): the wording → `ext.evasion` (the engine already had it for Rogues and Monks).
7. **Always Invisible** (Invisible Stalker: "has the Invisible condition" as a trait): `ext.invisible` → `u.invis`; `conds` adds Invisible, and
   `sightOn` turns the sight rules on while one is on the board. See Invisibility, Blindsight and Truesight see it as any invisible creature.
8. **Light Sensitivity** (Cloaker: "While in Bright Light, … Disadvantage on attack rolls"): `ext.lightSens`. `u.sunSens` is now the light level that
   imposes it (3 sunlight, 2 bright); the four places that read it compare `lightOn >= u.sunSens`. An encounter with no light set is bright.
9. **Lightning Absorption** (Shambling Mound): the `absorb` pattern now also takes "the shambling mound" (two lowercase words after "the").
10. **Reactive** (Marilith: "one Reaction on every turn of combat"): `ext.reactive` → `u.reactive`; `turn` gives its Reaction back at the start
    of every other creature's turn (not while slowed). `runEncounter` sets `this.anyReactive`.
11. **Speed and Concentration riders**: "Speed decreases by N feet" (Ocean Spear, Steam Breath) is read as "reduced by"; "Speed is halved" on a
    damaging save (Scorching Sands) is `onHit.slowHalf` (× 0.5 until the end of its next turn, as Chain Bolts); "Disadvantage on saving throws to
    maintain Concentration" (Cloud of Insects) is `onHit.concDis` → buff `concDis`, read by `saveRoll` when `sopt.conc`.
12. **A creature it holds** ("one creature Grappled by the chuul"): `ext.targetIf = 'grappled'`; `doAction` skips any other target and `v2` offers
    only creatures `grappledBy` it. Such an action is no longer fired before the fight from "…and uses Paralyzing Tentacles" (before, the Chuul
    paralyzed someone it was not holding before round 1).
13. **No effect in a fight**: an alarm "audible within N feet" (Shrieker's Shriek), an item "While holding or carrying" (Soul Bag), the "wearer of the
    guardian's amulet" (Shield Guardian's Protection).
The audit also stopped flagging two things the reader already did: `onHit.slow` (Freezing Burst's speed 0) and per-day uses spelled `reset: 'lr'`
(Misty Step 3/Day, Spiritual Weapon, Dominate Mind).

Left, and why: Corrosive Form / Antennae / Reflexive Antennae / Rust Metal (gear corrosion: the War Table has no item AC loss); Berserk (a creature
that attacks its own side, needs a rule for a third side); Aversion to Fire, Water Susceptibility, Freeze, Barbed Hide, Reflective Carapace (each one
creature's rule, worth a word each later); Blurred Form, Vanish, Darkness Aura, Cacophony (light and sight zones from a creature, partly there);
Reel (a pull on a grappled creature); Aquatic Charge, Hasten, Cloaked Flight, Arcane Prowl, Spike (moves and teleports in odd wordings);
Confer Fire Resistance (a rider's resistance on a mount); Ignited Illumination (light it switches on); Harpy's Luring Song (charm that moves the
target toward it); the Homunculus/Pseudodragon/Chuul poison (played as its worse condition, Unconscious or Paralyzed, on any failure, not only
"by 5 or more"); Unsettling Visage (fired once at the start; its Recharge 6 is not replayed); Rakshasa, Pit Fiend, bronze dragons, Mummy Lord
(a second condition of an effect); Giant Toad, Kraken (the swallowed creature's damage type); Darkmantle's Crush (it attaches and covers the target).
All of these are done in the next section.

## The last of the SRD (December 2026; report in runs/srd-last/REPORT.md)

zaki: the 39 SRD monsters still partly modelled, all of them. Each rule is read from wording, so a homebrew statblock with the same words gets it
too; each AI term has its weight in `AI_BASE.srd`. Tests: `TEST_PART=gaps`, "The last of the SRD" sections.

1. **Conditions** (Homunculus, Pseudodragon, Chuul, Swarm of Ravens, Rakshasa, bronze dragons, Pit Fiend):
   - Further conditions of one effect: `condsAlso` (`parser/entries.js`) reads "has the X and Y conditions", "While Poisoned, the target has the
     Paralyzed condition" and "the Deafened condition". The strongest (`COND_STRENGTH`: Paralyzed, Stunned, Petrified, Unconscious, Incapacitated,
     Restrained, Blinded, Frightened, Poisoned) is the buff's `condition`, the rest `ext.also` (the spells' existing field: `conds` reads `b.also`).
     A swallow's or a grapple's own pair is left to those rules. It also changes the Storm Giant (Blinded + Deafened), Kraken's Toxic Ink (Blinded
     with Poisoned, was Poisoned only), Tarrasque's Bellow (Frightened + Deafened), Lamia (Charmed + Poisoned), Phase Spider (Paralyzed + Poisoned).
     Multiattack routines carry the lead attack's `also` (`comboAction`).
   - **Deafened** is a condition on the War Table now (in `also` only: the export has no word for it). Its rule: it can't hear (a commander's
     orders, `maneuvers.js`). Alone it has no other effect in a fight; Cacophony's "While Deafened, also Disadvantage on ability checks and attack
     rolls" is read as Attacks with Disadvantage (`conditionIn` takes "ability checks and attack rolls").
   - **Failure by 5 or more** (`byFive` → `ext.by5 = { condition, also, duration, wake }`): the plain failure gives its own condition (the
     Homunculus: Poisoned until the end of its next turn; the Pseudodragon: Poisoned), failing by 5 or more gives the worse one (Unconscious) with the
     plain one beside it as its own buff, so `wake` ("ends early if the target takes damage", `endsOnDamage`) ends the Unconscious and leaves the
     Poisoned. "1 minute" or "1 hour" with no repeated save lasts the fight. `failBy` (`actions.js`) is how far the save missed; `applyRider` and the
     debuff path call `byFiveOn`. Waking a sleeper with an action (the Pseudodragon's "a creature within 5 feet takes an action to wake it") is not
     an option the AI has; damage wakes it. AI: the rider's value adds the chance of failing by 5 × what the worse condition adds over the plain one
     (`srd.by5`).
   - **Condition auras** ("any enemy that starts its turn in the aura", the Pit Fiend's Fear Aura): pattern `aura-condition` → a `nearTurnStart`
     trait with a `condition` effect. Two vocabulary words: `lasts: 'startNext'` (until the start of the creature's next turn: buff `startTurn`) and
     `immune: true` on `condition` (a success keeps it off that creature for the rest of the fight; the 24 hours outlast the fight). "while it doesn't
     have the Incapacitated condition" is `canAct`. AI: `v2Danger` prices the squares in a known condition aura, the chance to fail × the condition's
     effect value (`srd.auraCond`), as it does a damage aura (`vocab.auraDmg`). It used to be a passive action that frightened one creature within
     60 ft at the end of the fiend's turn (the source writes "20foot", so the area was not read).
   - "one creature in the swarm's space" is `ext.targetIf = 'inSpace'` (Cacophony).
2. **Traits that answer a hit, a hold or the ground** (each one a pattern on the wording, never on the name; the effects are vocabulary words any
   homebrew can use):
   - **A damage type sets off a penalty** (Aversion to Fire, Freeze: pattern `damage-type-penalty`): an `afterDamaged` trait with `dmgType`; its effect is
     `condition` (the new pseudo-condition "Attacks with Disadvantage", `T_COND_MORE`, read through `tCondName`) or the new word
     `speed { ft, lasts }` (a speed buff, `next` = until the end of its next turn). AI: `v2DmgFx` adds to an option on that target what the trait
     does to it × the chance the damage lands (`srd.dmgFx`), so a fire-dealer prefers the golem.
   - **Damage to whoever holds it** (Barbed Hide: pattern `held-damage`): `damage { to: 'held' }` (`tToHeld`) hits every creature grappling it (`heldWith`)
     at its turn start. AI: `v2HeldHurt` in `v2GrappleValue`: a hold on it costs its hide's damage per round, a hold by it adds it (`srd.barbed`).
   - **Sticking to what touches it** (Adhesive: pattern `adhesive`): an `onDamaged` trait for melee attacks with the new word `grapple { escape, dis,
     maxSize }`; "checks made to escape this grapple have Disadvantage" is `grappleInfo.escDis` (also on the Pseudopod's grab, `readAttack`), read
     by `escape` and priced by `v2EscapeValue` (the chance squared).
   - **Blurred Form** (pattern `blurred`): `u.blurred` adds "Is attacked with Disadvantage" in `conds` unless Incapacitated.
   - **Reflective Carapace** (pattern `reflect-spells`, `u.reflect.p` = 1/6): a magic missile or ranged spell attack against it does nothing on 1-5 and
     is made against its caster on a 6 (`reflectable`/`reflectRoll` in `actions.js`, one roll per spell and target per turn). AI: once the carapace has
     been seen (`kShown`/`showRule`), `expected` counts such a spell at 1 − `srd.reflect` of its worth (0).
   - **Water Susceptibility** (pattern `water-hurt`, `u.waterHurt`): `hazardHit` deals its dice for each 5 ft it enters deep water (`hz: 'water'`); a
     seen one makes `hzCost` price deep water at its dice (`srd.water`).
3. **Zones and light that go with a creature.** Before, only a damage zone (Spirit Guardians) followed its caster; a sight or ground zone stayed
   where it was cast. Now any emanation zone with `ext.zone.follow` follows (`zoneCells` → `zoneFollow` in `board.js`: on the creature's moves, at
   every turn start for hops and pushes, at its death; `applyZones` keeps `anyFollow`), its own body inside (`z.body`), the replay told by `zoneShift`.
   - **Darkness Aura** (pattern `darkness-emanation`): a `debuff` action with `ext.zone = { dark, follow }`, an emanation, `ext.conc` (the feature is
     held by concentration, up to its minutes). AI: `v2ObscureValue` as for the Darkness spell, its own squares added.
   - **Aberrant Ground** (pattern `aura-ground`, `ext.auraZone = { name, size, rough }`): `auraZones` (called by `runEncounter`) puts a following
     difficult-ground zone on it from the start; it goes with it at death or under the ground. Its own walk crosses it too (the text puts the
     difficult terrain in its emanation; the zone moves after the walk, so its first squares are slowed).
   - **Vanish** (pattern `vanish`): Invisible on itself, held by concentration, `breakOnAct` (its next attack roll) and `breakOnUse` (the acts it
     names: Consume Life); "the wisp and its light" is `hideGlow` (`lightMap` leaves out the light of a creature with such a buff).
   - **Ignited Illumination** (pattern `light-switch`): `ext.glowSwitch` (the light, out when a fight starts) and a `glowToggle` action that switches
     `u.glow`. AI: `v2GlowValue`, the sight sweep (`v2SightSweep`, split out of `v2ObscureValue`) with the light on and off over `light.obscureRounds`;
     nothing in bright fights. A magmin facing a party without darkvision keeps its light out.
4. **Moves and teleports.**
   - **A legendary action's own move** is read by one pattern (`LEG_MOVE_RE`/`legMoveFt` in `statblock-parser.js`): "moves", "flies", "swims" or
     "teleports" up to a speed (half or whole, the Fly Speed when it says so) or feet. Before the attack as before (`ext.legMove`); a teleport is
     `ext.legTeleport` (Arcane Prowl): `legTelePlan` (`ai-boss.js`) weighs every square it can see within the feet × every foe the attack reaches
     from there (the foe's bare value less what the square's danger adds, × `w.risk`) and `legendary()` hops there, then attacks. After a spell
     ("…cast Invisibility on itself, and it can fly up to half its Fly Speed": Cloaked Flight, the castsList reader) it is `ext.legAfter`: `bossOptions`
     adds the best place to end (`bossHop` as a walk) and `legendary()` moves after the spell. "on itself" makes the copy a self buff.
   - **Bonus moves**: "takes the Dash and Disengage actions" (Hasten) is `ext.bonusMoveDis` (the walk provokes nothing); a limited bonus move is an
     action of its own (`ext.bonusMoveOf`, `ext.bonusMoveAct`) whose uses the move spends (`bonusMoveAction`/`bonusMoveOk`, `encounter.js`; v2 never takes
     it alone). "swims up to its Swim Speed straight toward an enemy it can see" (Aquatic Charge) is its swim speed more, only from deep water
     (`ext.bonusMoveIn`); the path is not held to the water.
   - **Reel** (pattern `reel`, `ext.reel = { ft, all, held, by, within }`): `reelDo` pulls each (or the farthest) creature it holds that way (Grappled by
     it; Restrained by its named action) straight toward it. A routine that "uses Reel" carries `ext.steps` (`readMultiattack`), played after the swings
     named before it (`routineStep` in `resolveSwings`); actions named that way no longer go before the fight. AI: `v2ReelValue`, the melee attack it
     makes possible on each one pulled into reach (`srd.reel`).
   - **Pushed on a success** ("Success: Half damage, and the target is pushed 5 feet", Deadly Leap): `ext.savedPush`.
   - **Whirlwind of Sand** (the +2 AC reaction reader): `ext.reactHop = { ft, cond }`; `reactShieldDo` → `reactHopDo` teleports to the square
     `reactHopPick` (`ai-boss.js`) picks (danger less where it stands, plus the condition on each foe beside it, `srd.hopBlind`) and blinds the enemies it
     sees there until the end of its next turn (buff `srcEnd`, dropped in `endTurn`). Its value is added to the reaction's, also on a critical hit.
5. **Swallows, routines, Roar, corroding gear.**
   - **Swallows** (`readSwallow`): a save action ("Dexterity Saving Throw: DC 25, one creature Grappled by the kraken") is that save on a creature it holds
     (`targetIf 'grappled'`), swallowing on a failure, and its damage now is only what the failure deals (the kraken's 3d8 + 10 piercing, the Behir's none);
     the save reader read the digestion as damage and the regurgitation's Constitution save as the save. Cause: `saveInfo` took the 2014 phrasing anywhere
     in the text before the 2024 header; it now takes the first save the text names. The digestion is the sentence that says when (`ext.swallow.parts`:
     each part and type, the Remorhaz's acid and fire; `when`: start of the swallower's turns, `'end'` of them (Giant Toad), `'victim'` the start of the
     swallowed creature's (Kraken); `once`: the Giant Frog spits it out Prone after one). `digestOne` (`encounter.js`). AI: a swallow on a held foe adds its
     digestion for `srd.swallow` rounds, priced as damage (the Sand-Pit Worm of the bandit day plays differently: the learn and blind hashes of that day move).
   - **The actions a routine uses each turn**: "…makes two Slam attacks and uses Unsettling Visage if available" had been read as once before the fight
     (Unsettling Visage, Dreadful Glare) or dropped (Constrict, Paralyzing Tentacles, Charm, Pummel, Conjure Infernal Chain, Entangling Rope, Kraken's
     choice…). Every "uses X" (one of several, n times, by the spell it casts, "Spellcasting" = any of its spells) is now an `ext.steps` entry played at
     its place (`routineStep`: the AI's best ready one, `v2Aim`/`v2AimValue`, spending its own use). Only an effect that leaves every creature it touched
     immune either way (2014 Frightful Presence) stays once before the fight; "or uses X" is a routine of its own. AI: `v2StepValue` (the step's best
     action on the routine's target, `srd.step`).
   - **Options detailed below** (Roar 3/Day: First, Second, Third Roar): they share the entry's uses (`ext.resources`), in order when the text says a
     sequence (`ext.inOrder`, `usable`); a pool action is never the export's always-on default.
   - **Corroding gear** (word `corrode`, condition `gear`; `gearWeapon` in `base.js`: an attack named for a manufactured weapon, not a spell, not magical):
     `corrodeOn` keeps a per-weapon penalty on the unit for the day (`u.gear.w[name] = { pen, max }`, read by `attackRoll` and `hitChance` through
     `gearPen`, destroyed at max: `gearGone` in `usable`) and armor points off `ac()` (down to 10). Corrosive Form (pattern `corrosive-form`, with the
     Black Pudding's melee retaliation), Antennae (pattern `corrode-gear`, `corrodeDo`: armor when it wears some, else its weapon, `v2CorrodeKind`),
     Reflexive Antennae (a reaction "Trigger: … Response: The X uses Y" is a reference with `ext.trig`; `trigStrike` also fires a corroding one).
     AI: `v2CorrodeValue` (5% of the damage it moves per point × rounds, `srd.gear`), a melee hit with such a weapon on a known Corrosive Form costs
     `srd.gearHit`. Ammunition is never counted, so its loss is not.
6. **The last seven.**
   - **Attaching** (the Darkmantle's Crush; `ext.attach` from "attaches to the target … Its Speed becomes 0 … moves with the target"): `attachOn` (`core.js`)
     holds it to the target (`u.attachedTo`): speed 0, carried along after every move, push or teleport of the target (`attachFollow`), no opportunity attack
     on it, only that target (`v2PoolFor`) with Advantage (`attackRoll`, `hitChance`); a hit with Advantage on a Medium or smaller target covers it (Blinded,
     a buff from the darkmantle). The target may spend its action on the DC 13 Strength (Athletics) check to pull it off (maneuver `detach`, `v2DetachValue`,
     weighed like Escape). It lets go when either drops or leaves. The Stirge's and the Cloaker's own attachments keep their earlier reading. AI: `srd.attach`.
     Suffocation is longer than a fight.
   - **Berserk** (the golems; pattern `berserk` → `ext.berserk`): starting its turn Bloodied it rolls 1d6 and goes berserk on a 6 (`berserkTick`); while it
     is, until it is no longer Bloodied, the one creature it fights is the nearest it can see, friend or foe (`berserkFoe`, read by `v2Ctx` as its only foe).
     The creator's calming is not in the fight.
   - **Luring Song** (the Harpy): Charmed with Incapacitated (`condsAlso` reads "has the Charmed condition … While Charmed, the target has the X condition";
     `charmedBy` reads `also`), held by concentration ("lasts until the harpy's Concentration ends", `ext.conc`), Humanoids and Giants only
     (`ext.targetTypes` from "each Humanoid and Giant in"), the target walks toward the harpy on its turns (`ext.lure`, `lureStep`, provoking; a save
     before a path into a hazard), and damage from anyone but the harpy gives a new save (`saveOnDamage: 'other'`).
   - **Rotting Fist** (Mummy, Mummy Lord; `curseIn` → `ext.onHit.curse`): the target regains no hit points for the rest of the run (`heal`, a natural 20
     on a death save counts as a success, the short rest, Prayer of Healing), its maximum drops by 3d6 at each long rest (at 0 it dies), the Mummy
     Lord's gets nothing from a long rest; dropped to 0 by it, it dies at once and turns to dust (`u.dust`: no Revivify, no raise). AI: `srd.curse`.
   - **Burst of Ingenuity** (Sphinx of Wonder; pattern `boost-roll` → `ext.boost`): a reaction that adds 2 to a save or check of its own side within 30 ft
     once the roll is seen to fail by 2 or less (`reactBoost`, from `saveRoll`, Escape and Detach), when what it saves (the damage and stakes, as Silvery
     Barbs prices them) is worth the reaction and the use (`reactPrice`).
   - **Confer Fire Resistance** (the Nightmare; pattern `rider-resist` → `ext.riderResist`): its rider resists fire while on it (`mountSetup`, `dismount`).
   - **The Ancient Copper Dragon's "Spike"**: the source (5e-database) splits Mind Jolt in two, "… Mind Spike (level 4 version)." then an entry named "Spike
     (level 5 version)". `joinSplit` (`tools/build-srd.js`) puts the version back on Mind Jolt (level 5, as its Spellcasting has it) and drops the stray.
7. **The Library's last "partial" flags** (the audit was clean; these were the reader's own notes):
   - **A routine's swap for another action** (24 monsters: the metallic dragons, Lion, Pirate, Oni, Cloud Giant, Guardian Naga…): "It can replace one attack
     with a use of Roar", "…a use of Spellcasting", "…two attacks with a use of Sleep Breath", "…any attack", "(A) … or (B) …" were read only when the
     swap was one attack. Now each is the routine again with those swings out and a step at its end (`ext.steps`, the same `routineStep` and
     `v2StepValue` as 5), the AI's pick each turn. A werecreature's humanoid form swapping in a Bite it does not have in that form adds nothing.
   - **Bubble Dash** (Seahorse; pattern `dash-free` → `ext.dashFree`): its Dash in deep water provokes nothing (`dashFreeOk`, the dash option in
     `v2TurnInner`). A creature with no actions and every entry accounted for (Shrieker Fungus) is `full` (`tools/srd-fit.js`).
   - **Adhesive**: a Grapple or Shove on the mimic touches it too (`touchStick`, `traits.js`).
   - Left as they are: **Leap** (Lamia, Bulette, Half-Dragon, Giant Ape, Hezrou) is played as 20 ft more movement; the jump does not clear creatures,
     rough ground or heights.

## Phase 13b: what 2024 shape-change still lacks (design, December 2026; report in runs/phase13-design/REPORT.md)

Design only; nothing here is built yet. Written because PLAN.md's Phase 13 paragraph still describes the 2014 rule ("a second stat
block with its own HP pool, revert at 0 HP with carry-over"). That is not what was built: Phase 13 (above) plays the 2024 rules,
and the 2014 pool is only the War Table option "Rules: Wild Shape" (Phase 14 step 1, default `'2024'` in `base.js`). Polymorph,
Shapechange, Animal Shapes, True Polymorph (creature into object) and the dragons', Couatl's and Deva's Shapechange are built too
("The last spells", "Shapechange for monsters"). PLAN.md's Phase 13 should be read as done, and this section lists what is left.

### What is built, checked against the 2024 text
| Rule (2024) | Built | Where |
|---|---|---|
| Wild Shape: bonus action, keeps its own HP, gains Temporary HP = druid level | yes | `shapeCast`/`shapeInto`, `shape.js` |
| Uses 2 / 3 at 6 / 4 at 17; all back on a long rest, one on a short rest | yes | `classFeatures` (sheet), `freq.srGain` (Phase 14) |
| CR cap 1/4 (2-3), 1/2 (4-7), 1 (8+) | yes | `wildCap` |
| Keeps Int/Wis/Cha, class features, concentration; casts no spells | yes | `BODY` (not `BLOCK`) for `'wild'` |
| Ends: bonus action, Incapacitated, death | yes | `shapeBack` |
| Beast Spells (18), Archdruid (20) | yes | Phase 15 |
| Moon Circle Forms: CR = level / 3, AC max(beast, 13 + Wis), Temporary HP = 3 × level | yes | `wildCap`, `ws.minAC`, `ws.temp` |
| Moon: Circle of the Moon spells castable in Wild Shape | **no** | the form's `hasSpells` is cleared for every `'wild'` |
| Moon Improved Circle Forms (6): Radiant on any hit in form; + Wis to Con saves in form | **no** | `classFeatures` lists it as used with no effect |
| Moon Moonlight Step (10), Lunar Form (14: once a turn +2d10 Radiant on a form's hit) | **no** | not in `FEATURES` |
| Known Forms: 4 / 6 / 8 by level, no fly speed before 8 | moot | `SHAPE_FORMS` has nine beasts and no flier |
| Wild Resurgence (5): a slot for a use when out, or a use for a level-1 slot once a long rest | **no** | `FEATURES` says 'no rule' |
| Stars Starry Form: Archer | stand-in | built-in party only, a once-a-day buff + a Luminous Arrow action |
| Stars Starry Form: Chalice, Dragon; Cosmic Omen (6), Twinkling Constellations (10), Full of Stars (14) | **no** | `FEATURES` 'no Starry Form model' |
| Polymorph: Wis save, concentration, whole stat block, HP kept, Temporary HP = the beast's HP, ends at 0 Temporary HP | yes | `kind 'polymorph'` |
| True Polymorph: creature into object | yes | removal engine, `ext.remove.kind 'object'` |
| True Polymorph: creature into creature, object into creature | **no** | left out ("The last spells") |
| Lycanthropes, vampire forms: Shape-Shift as a bonus action, same statistics except size and the "(X Form Only)" actions | **no** | the Library has each form as its own statblock; a creature fights in the form it starts in |

The Moon and Stars rows were checked against secondary summaries of the 2024 PHB (pp. 86-87), not the book; check the PHB text
before building each one, as `docs/spells-2024.json` is checked for spells.

### Gap 1: Circle of the Moon at levels 3-14
- **Spells in form.** Sheet reader: `ws.moonSpells` = the names of the Circle of the Moon spells on the sheet (the always-prepared
  list). `shapeInto` keeps those spell actions (and the slots) for a `'wild'` form with `moonSpells`, as `beastSpells` keeps all.
  Concentration is unchanged (already kept). AI: nothing new; the actions are in the option list. The `slot` price in `v2ShapeValue`
  (slot levels a shaped caster cannot use) counts only the slots no kept spell can use.
- **Improved Circle Forms (6).** Lunar Radiance: the form's attacks carry `damageAlt: 'radiant'` and `attackOnce` deals the
  type the target resists least (the rule lets the druid choose on every hit; best type is what any player picks, no AI term).
  Increased Toughness: `ws.conWis` adds the Wis modifier to `saves.con` in `shapeInto` (the form's Con save, so concentration
  saves get it through `concMod`).
- **Lunar Form (14).** `ws.lunar`: once a turn +2d10 Radiant on a hit by a form's attack (`onHit` rider with `once: 'turn'`, the
  shape `ext.traits` already has). Moonlight Step (10): a bonus-action 30-ft teleport + Advantage on the next attack, Wis-mod uses
  a long rest, reuses `ext.teleport` + `jump` (`bonus-hop`) and a one-attack Advantage buff; uses back for a level-2+ slot is left out.
- No new AI weight: each is a better action, priced by the terms that already price damage, saves and hops.

### Gap 2: Starry Form (Circle of the Stars, level 3)
Rules (to check against the PHB): a bonus action spending a Wild Shape use; 10 minutes (the fight); not a shape-change (stats,
spells and HP unchanged). Archer: a ranged spell attack, 60 ft, 1d8 + Wis Radiant, when it takes the form and as a bonus action
on later turns. Chalice: when a spell slot heals, the druid or a creature within 30 ft regains 1d8 + Wis more. Dragon: a 9 or lower
on Int and Wis checks and on Con saves for concentration counts as 10. Level 10: Archer and Chalice dice 2d8, Dragon a 20-ft fly
speed with hover, and the constellation may change at the start of each of its turns. Level 14: Resistance to Bludgeoning,
Piercing and Slashing while in the form. Cosmic Omen (6): a reaction, Wis-mod uses, +1d6 or −1d6 on a creature's D20 Test within 30 ft.
- **Data.** One action per constellation, `ext.starry = { form: 'archer' | 'chalice' | 'dragon', level }`, drawing on the Wild
  Shape pool (`ext.resource`), a self buff with `ext.grantsBuff` (as the Archer stand-in does now) carrying `starry`.
  Archer's follow-up is the existing `requiresBuff` action. Chalice: buff field `healRider` read where a slot heal resolves
  (`spend` knows the slot; `doAction` adds the rider to the best ally within 30 ft by missing HP). Dragon: buff field `concFloor:
  10` read in `saveRoll` for concentration saves (the floor applies to the d20, as Reliable Talent's does to checks), `fly`/`hover`
  at 10. Full of Stars: buff `resist`. Twinkling Constellations: the constellation is a buff that a free start-of-turn option
  can swap (`v2Bonus` is not spent; a turn-start choice beside `regenTick`).
- **Sheet reader.** `classFeatures` writes the three actions for a Stars druid (subclass + level), replacing the `FEATURES` 'no
  Starry Form model' reasons; `build-party.js` moves the built-in druid to it (party version bump, `PARTY_UPDATES` for the druid id;
  this moves every play hash on purpose).
- **AI (one term each, weights in `AI_BASE.shape`).** Archer: the existing follow-up term (`ai-v2.js`, the `grantsBuff` branch).
  Chalice: `w.starChalice` × the expected extra healing over the slot heals the healer is expected to cast in the fight's rounds
  left (`v2Pace` already estimates slot heals). Dragon: `w.starDragon` × the held concentration's worth (`v2Holding`) × the chance a
  10 floor saves a failed concentration save against the foes' expected hits (`concFail` with and without the floor). The three
  compete as options of the same bonus action; the Wild Shape use they spend is priced as Wild Shape's is (`rounds`, `temp`).
  Cosmic Omen joins `reactKind` as a roll reaction like Silvery Barbs (`reactHitV2`/`reactSaveV2`), priced by `reactPrice`.

### Gap 3: shapechanger monsters (lycanthropes, the vampire)
2024 SRD: "Shape-Shift" (bonus action) into a hybrid or animal form and back; game statistics other than size are the same, and the
actions marked "(Wolf or Hybrid Form Only)" etc. are usable only in those forms. The vampire's forms (Bat, Mist) and Misty Escape
change more than that, which is why `build-srd.js` keeps each form as its own Library statblock.
- **Data.** `build-srd.js` writes `ext.forms = [<library id>, …]` on every form of one creature (the siblings it already makes).
  `parse` resolves them as it resolves `ext.summon.into`. A form's statblock is complete, so no per-action tags are needed.
- **Engine.** A new `ext.shape.kind 'self'` (pattern `shape-shift-forms`, `TRAIT_PATTERNS`, on "shape-shifts into … or returns to its
  true form" with `ext.forms`): `shapeInto` with the sibling's body; HP, conditions, buffs and concentration stay, as for `'wild'`,
  and no Temporary HP. The footprint change is the one `shapeInto` already does (nearest square it fits, else not taken).
  Its own body is `u.shape.was`, as now, so a return is `shapeBack`; going from one other form to another is `shapeBack` then
  `shapeInto` in one bonus action.
- **Misty Escape** (vampire at 0 HP outside sunlight and running water: mist form, fly to its coffin) stays out of the fight as now (it
  leaves the board); no change.
- **AI.** `v2ShapeValue` already prices a form by (its expected damage a round − the current one) × `rounds`; for `'self'` the same
  term with the form's AC/speed effect read through `v2SelfValue`. No new weight; the monster tiers decide how well it is read.

### Gap 4: True Polymorph into a creature, Wild Resurgence
- True Polymorph on an ally into a creature of CR up to its level (or its CR): the ally takes the creature's statistics with Temporary
  HP = its HP, as Shapechange does (`kind 'change'` minus the spell keeping); permanent after a full hour of concentration (so for the
  fight, like Animal Shapes). Needs forms above CR 8 in `SHAPE_FORMS`, which needs the SRD beast data (or any SRD monster, since
  True Polymorph allows any creature: reading the form from `SRD_MONSTERS` through `parse` at day start). AI: `v2AnimalValue`'s
  per-ally worth with one target. Only matters at level 17+, so last.
- Wild Resurgence: when out of Wild Shape uses, spend a slot (no action, once a turn) for one use. AI: price it as the slot spent
  (`v2Pace`'s slot cost) against Wild Shape's value; the use-for-a-level-1-slot half is a morning choice and is left out.

### Order, tests, hashes
1. Moon spells in form, Improved Circle Forms, Lunar Form (sheet reader + `shape.js`; tests in `TEST_PART=phase15` style: a
   level-6 and level-14 Moon sheet in `tests/sheets/`, the forms' saves and damage types). No built-in party member is a Moon druid
   and Zaki's party has none (check `parties/zaki-party-level-5.json` first), so play hashes must not move.
2. Starry Form (data, engine fields, sheet reader, AI terms). Moves the built-in druid: regenerate `tests/fixtures/hashes-learn.txt`
   in that commit and say what moved. Harness rows `STAR` in `ai-compare.js` (each constellation forced, then the AI's pick; 200
   runs, same seeds; the AI's pick must be no worse than the best forced one beyond 2 SE).
3. Lycanthrope Shape-Shift (`build-srd.js`, the pattern, `'self'`); the roster test checks `fit`/`lost`; `SHAPE` rows gain a
   werewolf pack. Monsters only move play in days that field them (no built-in day does: hashes must not move).
4. True Polymorph into a creature, Wild Resurgence.
Each step: `npm test` green, `?v=` bumped on changed scripts, DOM-free engine, Safari-safe syntax.

### Phase 13b as built (December 2026; report in runs/shape13b/REPORT.md)
Gaps 1-3 are built; gap 4 (True Polymorph into a creature, Wild Resurgence) is not. Zaki asked that each rule name its source, since the 2024
book itself has not been read for these features. The sources, and how sure each rule is:
- **[DDB-Moon]** D&D Beyond (Wizards of the Coast's own site), "The 2024 Circle of the Moon Druid and Changes to Wild Shape" (June 2024,
  updated August 2024): Wild Shape (bonus action, Temporary HP = druid level, 2/3/4 uses, CR 1/4, 1/2, 1), Circle Forms (CR = level / 3,
  AC 13 + Wis, Temporary HP 3 × level), Circle of the Moon Spells cast in Beast form, Improved Circle Forms (normal or Radiant damage, chosen
  on each hit; + Wis modifier to Con saves), Moonlight Step, Lunar Form. Read for this job; it is a summary by Wizards, not the book's text.
- **[SRD]** SRD 5.2 (CC-BY, the text in `data/srd-monsters.js`): the monsters' Shape-Shift wording.
- **[TCE]** Circle of the Stars: D&D Beyond's "Updates in the Player's Handbook (2024)" says the 2024 subclass was imported from Tasha's
  Cauldron of Everything with one feature revised, and does not say which. The rules below follow the Tasha's wording; forum posts say the
  revision is the uses (Wisdom modifier in place of Proficiency Bonus). **Not verified against the 2024 book.**
- **[secondary]** the Circle of the Moon Spells table (Cure Wounds, Moonbeam, Starry Wisp at 3; Conjure Animals 5; Fount of Moonlight 7;
  Mass Cure Wounds 9): fan summaries of the 2024 PHB; [DDB-Moon] names only Cure Wounds. **Not verified against the book.**

**Gap 1, Circle of the Moon (sheet reader `classFeatures`, `shape.js` `shapeInto`).**
- Moon spells in form [DDB-Moon] [secondary]: `ext.shape.moonSpells` lists the table's names up to the druid's level; a Wild Shape keeps
  the spell actions with those names (and their slots). `v2ShapeValue`'s slot price (`slotsHeld`) leaves out the slot levels a kept spell
  can still be cast with (`slotsLost`: slots below the lowest kept spell's level, the kept spells upcast).
- Improved Circle Forms (6) [DDB-Moon]: `ext.shape.radiant` makes each form attack's damage type "its type / radiant" (the "a / b" type the
  engine already reads as the attacker's pick on each hit, `bestTypeFor`, and that `damageMultFor` prices); an attack whose damage is a mix
  ("piercing + poison") keeps its mix. `ext.shape.conWis` (the Wis modifier) is added to the form's Con save, so concentration saves get it.
- Moonlight Step and Lunar Form were built in Phase 15 and are unchanged.

**Gap 2, Starry Form (Circle of the Stars, level 3) [TCE].**
- The rule as modelled: a bonus action spending a Wild Shape use; lasts the fight (10 minutes); ends if the druid is Incapacitated or uses
  the feature again; no change of statistics. Archer: on taking the form and as a bonus action on later turns, a ranged spell attack, 60 ft,
  1d8 + Wis Radiant. Chalice: when a spell cast with a slot restores HP, the druid or a creature within 30 ft regains 1d8 + Wis. Dragon: a 9 or
  lower on the d20 of a Con save to keep Concentration counts as 10 (its Int and Wis checks have no fight rule). Twinkling Constellations
  (10): Archer and Chalice 2d8; Dragon gives a 20-ft fly speed with hover; the constellation may change at the start of each of its turns.
  Full of Stars (14): Resistance to Bludgeoning, Piercing and Slashing in the form. Cosmic Omen (6): after a long rest, an even roll gives
  Weal, odd Woe; Wis-modifier uses; a reaction when a creature within 30 ft makes a D20 Test: Weal +1d6, Woe −1d6.
- Data (sheet reader, and `build-party.js` for the built-in druid): a shared pool `ext.resources['Wild Shape']` (long rest, one back on a
  short rest: `srGain`) that Wild Shape and the three Starry Form actions draw on. Each constellation is a bonus action with
  `ext.starry = { form, level, dice }` and `ext.grantsBuff = { id: 'starry', ext: {...} }`; the granted buff carries `starry`, `healRider`
  (Chalice), `concMin` (Dragon), `grantFly` (Dragon at 10) and `resist` (14). Archer is a spell attack that grants the buff, and
  "Luminous Arrow" its follow-up (`requiresBuff`, as the stand-in had).
- Engine: `grantsBuff.ext` fields go to the buff through `addBuff` (it already reads `resist`, `grantFly`); `usable` refuses a second
  Starry Form while one is up; Chalice in `doAction`'s heal branch (`starChalice`: the one within 30 ft with the most HP missing, a downed
  ally first); Dragon's floor in `saveRoll` (`concMin`, as Trance of Order's `d20Min`); a fly speed a buff gave goes when the buff ends
  (`flyWas`, also on Incapacitated). Twinkling Constellations: `starSwap` at the start of the druid's turn (`turn`), no action.
  Cosmic Omen: `u.omen` rolled at the start of each day (`omenRoll`, seeded); Woe is the Cutting Words reaction on a foe's hit
  (`ext.cutting` with `omen: 'woe'`, range 30), Weal a `boost` reaction on an ally's failed save (`ext.boost.die`, `omen: 'weal'`).
- AI (weights in `AI_BASE.shape`, one term each; the three are options of the same bonus action and the use they spend is priced as
  Wild Shape's is): Archer, the follow-up term that exists (the `grantsBuff` branch of `v2Value`). Chalice, `starHeal` × the healing the
  rider adds over the slot heals the druid is expected to cast this fight (`starHeals`: its heal spells and the slots left, capped by the
  rounds left). Dragon, `starConc` × the held concentration's worth (`v2Holding`) × the drop in the chance a hit breaks it (the save
  with and without the floor against the foes' expected hits). Twinkling Constellations swaps to the one these terms rate highest.
  Cosmic Omen is priced as the reactions it reuses are (`reactPrice`).

**Gap 3, shape-changing monsters [SRD].**
- Wording: a "Shape-Shift" entry that "shape-shifts into …" and says its "game statistics … are the same" (or "unchanged") is read
  (pattern `shape-shift-forms`, `TRAIT_PATTERNS`) as a bonus action `ext.shape = { kind: 'self' }` when its other forms are statblocks of
  their own: "Werewolf, Human Form" finds "Werewolf, Hybrid Form" and "Werewolf, Wolf Form" in the same paste, else the Library (`parse`,
  as `ext.sever` and `ext.summon.into` are found; `ext.shape.forms` holds them). With no other form found, the entry stays what it was
  (no effect in a fight). "If the vampire isn't in sunlight …" adds `noSun` (no change in sunlight).
- Engine: `shapeInto` with kind `'self'` takes the whole statblock of the form (as Polymorph does: actions, AC, speeds, size, traits,
  resistances), keeps HP, conditions, buffs, concentration, legendary and recharge state, and gives no Temporary HP. Its own body is
  `u.shape.was`; a change from one other form to another is `shapeBack` then `shapeInto` in the same bonus action. Misty Escape is unchanged.
- AI: `v2ShapeValue` prices a `'self'` change by what the form's best attack does over the current one's (`shapeOwn` on both action
  lists) × `rounds`, plus the change in expected damage taken (AC and resistances: `shapeGuard`, × `w.selfGuard`), as for the other kinds.

As built (step 3):
- Parser: pattern `shape-shift-forms` (bonus or action; the wording "shape-shifts into … game statistics … are the same / unchanged" and a name
  "X, Y Form"). `parse()` finds the other "X, … Form" statblocks in the paste, else the Library (`formDepth` stops a Library form from looking for
  its own); a form's copy loses its own Shape-Shift and takes what the Shape-Shift text says of it ("While in mist form, …": Resistance to all
  damage → every type in `ext.resist`, "can enter an enemy's space and stop there" → `ext.enterSpace`, "can't take any actions" → no Actions).
  None found: the action is dropped and the note says the entry has no effect (the Imp, the Doppelganger, a werewolf pasted alone).
- Engine (`shape.js`): `canSelfShape` (not from a spell's form, not in sunlight with `noSun`: `lightOn` 3), `selfOptions` (the other forms,
  and the true form when in another), `selfInto` (every BODY and BLOCK field from the form, `legendaryLeft` kept both ways, HP, conditions,
  buffs and concentration kept, no temporary HP; an action with the same name and slot as one of the true form's takes its id, so uses and
  recharges carry). `shapeCast` changes to the best option (back first when in another form).
- AI: `selfWorth` (`shapeOwn` on the form's list read with the form's own actions, for swapped swings) × `rounds` + the guard term (the foes'
  `kDpr` ÷ its side's bodies × the change in the share its resistances cut, `kTypeShare`, and in hit chance from AC, 0.05 a point ÷ `w.selfHit`)
  × `rounds` × `w.selfGuard`. Which attacks count is `selfKind`: the kind of the attack its turn plans (post phase), else melee with a foe
  within 5 ft, else ranged when it has a ranged attack ready, else all; a routine with a melee swing swapped in counts as melee. Without
  this a werewolf shooting from afar took the wolf form (the best attack on paper) and walked into melee: the party took less damage
  (SELF1, werewolf ×3: 53 → 50, weretiger ×2: 42 → 25 in 40 runs); with it the forms are within noise of human form only.
- Not modelled: Misty Escape (unchanged), a Polymorph on a monster already in another form (`canShape` refuses), the mist's sunlight
  exception to its resistance, learn/blind reading of an all-types resistance (`kTypeShare`'s prior when nothing is seen).
  Harness: `node tests/ai-compare.js 200 '^SELF'`.

## Phase 16: concentration (December 2026; report in runs/concentration/REPORT.md)

Three 2024 rules were wrong.

1. **A monster's innate spells never used concentration.** A spellbook spell carries `a._spell.conc`; an innate one ("At Will", "1/Day Each") was a plain
   action. The parser (`spellAction`, `parser/traits.js`) now writes `ext.conc` for an innate spell the spell data marks `c` (not for a Shapechange whose
   text says "no Concentration"; a "casts X" reference to a book cantrip keeps it too). `concSpell` already reads `ext.conc`, so `spend`, `endConcentration`,
   summons and the AI's concentration terms follow. Every other place that asked `a._spell.conc` now asks `concSpell(a)`, and an innate spell with
   `ext.sustain` (Moonbeam, Spiritual Weapon) is re-used free while it is held, as a spellbook one is. A creature saved before this gets the flag when the
   workspace or day file loads (`migrateConc`). Innate spells last 100 rounds as spellbook ones do; other `ext.conc` features keep 10.
2. **The Incapacitated condition ends concentration** (2024; Paralyzed, Petrified, Stunned and Unconscious include it). `addBuff` ends the holder's
   concentration when the condition it gains is one of `INCAP`, whoever gave it, itself included (Haste's lethargy). The AI prices it: a disabling effect on a
   concentrating foe is worth what it holds (`concValue` × `w.heldConc`, the weight that already prices a concentration break).
3. **The same effect from two casters does not stack** (2024: the most potent, or the most recent, applies). Both buffs stay (each caster's concentration
   still holds its own), but only one counts while they overlap (`liveBuffs`: the newest of each effect name per source team). When that one ends, the other
   applies again.

Not changed: a conjured strike that is a separate action (`ext.grantsBuff` + `requiresBuff`: the class roster's Spiritual Weapon) still outlives the
concentration that made it.

## Phase 16, part 2: the last features off on the party's sheets (December 2026; report in runs/sheet-features/REPORT.md)

2024 rules. Each is a flag the sheet reader writes, read by the engine; the class roster (`data/party.js`) is unchanged, so no play hash moves.

- **Step of the Wind** (Monk 2): a bonus-action Dash, free (`ext.bonusMove: 'speed'`, the Leap machinery: weighed when the plain turn has nothing to act on); with 1 Focus Point also a
  Disengage (`ext.stepDis`, for a monk without a free one: `canBonusDisengage`; the point is priced as pacing prices a use of the pool).
- **Nimble Escape** (Goblin): the free bonus-action Disengage was already played; now the bonus-action Hide is too, and the ledger says modelled.
- **Uncanny Metabolism** (Monk 2): on rolling Initiative, once a long rest, all Focus Points back and Monk level + Martial Arts die HP. Used when the points spent are at least
  `w.metaFocus` of the pool, the HP missing at least the heal × `w.metaHurt`, or (in the last fight of the day) anything at all.
- **Cunning Strike: Withdraw** (Rogue 5): a Sneak Attack die less; after the hit the rogue moves up to half its Speed without opportunity attacks (`ext.withdraw`; the
  step-back twin of the turn, `back.how 'withdraw'`, weighed beside the plain attack).
- **Magical Cunning** (Warlock 2): once a long rest, before a fight, half the Pact slots (rounded up) come back. Used when that many are spent, or in the day's last fight.
- **Fey Touched** (feat): Misty Step and one level-1 divination or enchantment spell each cast once a long rest without a slot (`ext.freeCast` pools).
- **Pact of the Chain** (Warlock invocation): a familiar cast before the day (`ext.companion`), an Owl (Flyby) when the sheet names no form, on its own Initiative: it cannot
  attack, it takes the Help action.

## SRD warnings (December 2026; report in runs/warnings/REPORT.md)

`tools/srd-audit.js` passed 341/341, yet 44 SRD monsters showed "⚠ possible issues" on their sheet (`validateMonster`) and several parser notes
reported something dropped. Causes and fixes, each at the root:

1. **The format check had fallen behind the engine.** Its list of `ext` words that give a buff an effect (`EFFECT_EXT`) did not know the newer ones
   (dispel, cure, zone, corrode, reel, summon, boost, prefight, hpGate…), `ext.targetIf` 'grappled' / 'inSpace', or a routine of one swing plus
   another act ("Multiattack (1 Bite)"). `npm test` now checks that no SRD monster, built-in or class-roster creature raises a warning, and that a
   day with every SRD monster passes `checkRealSchema`, so the list cannot go stale unnoticed again. Darkness Aura carries the no-save DC 99 other such
   zones carry; Burst of Ingenuity's target is an ally target the format knows; a plain export drops a swallow whose grab it leaves out.
2. **Flat damage was not read** ("Hit: 1 Piercing damage": the "Hit:" is already cut off), so those attacks had no damage type and a note saying no
   damage was found. A hit with no damage at all (the Roper's Tentacle) did 1 damage; it now does none.
3. **An at-will "casts X"** of a levelled spell was dropped when the creature has no spell slots (Cloud Giant's Misty Step, Lich's Frightening Gaze).
4. **A note from a reader that another reader then replaced** ("a save with no damage or condition… left out") stayed. Heart Sight is named as having
   no fight effect. A creature whose statblock has nothing to attack with says so instead of asking for actions.
5. **Consume Life** was read as a free self-heal. It is now `ext.consume`: a living creature at 0 HP within 5 ft makes the save or dies, and only then
   does the wisp regain the hit points (`ext.targetIf` 'down'). Whether it finishes a downed creature is the existing `finishDowned` setting; the AI's
   worth of the kill is `AI_BASE.srd.consume`.
6. **An aura with no save** (Fire Aura, Heat Aura) was rolled as a save against an invented DC. `ext.noSave`: it always lands. A plain export keeps
   the DC, since the format has no such thing.

## Burning and jumps (December 2026; report in runs/burn-leap/REPORT.md)

The two things the SRD warnings job left: "starts burning" was read nowhere (and nothing said so), and Leap was 20 ft more movement.

### Burning

The rule (SRD 5.2 Rules Glossary, "Burning [Hazard]"): a burning creature takes 1d4 Fire damage at the start of each of its turns. As an action it can
put the fire out on itself by giving itself the Prone condition and rolling on the ground. The fire also goes out if it is doused, submerged, or
suffocated. It does not end on its own.

- **Reader.** `burnIn` (`parser/entries.js`) reads "starts burning" / "start burning" in a sentence that names a creature ("If the target is a creature
  or a flammable object, it starts burning"; "Creatures and flammable objects in the Emanation start burning"). An attack gets `ext.onHit.burning`; an
  aura or a save effect gets `ext.burns` (each creature it lands on), and `ext.ignite` when the sentence also names flammable objects (the map's fuel
  squares in the area catch fire). A sentence that names only objects ("If the target is a flammable object that isn't being worn or carried", Hurl
  Flame) has no fight effect and the note says so.
- **Rules.** `setBurning(t, src)` (`board.js`): a buff `burning` (`dot` 1d4, `dtype` fire) that the turn-start ongoing-damage loop already rolls; one
  at a time (a second source does nothing); none on a creature immune to fire or standing in deep water. `putOut(u, why)` ends it. Out by: the
  synthetic action "Put out the flames" (`EXTINGUISH_ACT`, `manDo` kind `extinguish`: the action, then Prone), or entering deep water (`hazardHit`,
  a walk, a push or a landing). The fight's end clears it with the other buffs. Not modelled: dousing by a spell or an object (no water objects or
  Create or Destroy Water target in a fight), suffocation.
- **AI.** Weights `AI_BASE.alight` (`AI_BASE.burn` is the Legendary Resistance plan): `on` (the hit's worth: hit chance × the fire ticks it will take, `ticks`, × fire through the k* view, priced as
  damage), `relit` (the share of putting out that is undone when a foe that sets things alight can reach it before its next turn), `prone` (the price
  of lying prone: each foe in melee reach next turn × its DPR × this share), `put` (the action's weight; 0 = never offered), `aura` (an aura that
  sets creatures alight adds its ticks to the aura's danger in `v2Danger`). Terms: `v2AlightWorth` (`ai-v2-mech.js`: the ticks one foe would take),
  the `burning` line in `v2Value`, `v2ExtinguishValue`.
- **Audit.** `tools/srd-audit.js` flags `clause:burning` when an entry sets a creature alight and the action made from it carries no `burning` / `burns`.

### Jumps

The rules (SRD 5.2 Rules Glossary, "Jumping", "Long Jump", "High Jump"): a Long Jump is horizontal, a High Jump vertical; each foot jumped costs a foot
of movement unless a feature says otherwise. The statblocks give their own numbers: **Leap** ("jumps up to 30 feet by spending 10 feet of movement",
a bonus action: Lamia, Bulette, Half-Dragon, Giant Ape, Hezrou), **Standing Leap** ("Long Jump is up to 20 feet and its High Jump is up to 10 feet with
or without a running start": Frog, Giant Frog, Giant Toad), **Running Leap** ("With a 10-foot running start, the lion can Long Jump up to 25 feet":
Lion, Saber-Toothed Tiger).

The map already has height (`T.h`, 5-ft steps; climbing costs, ledges of 10 ft need an Athletics check), so no new architecture is needed: a jump is
one more kind of edge in the movement search.

- **Unit field.** `u.jump = { long, high, cost, bonus, run }` (feet; `cost` the movement it spends, `null` = a foot a foot; `bonus` it is a bonus
  action, once a turn; `run` the feet it must have moved this turn first), from `ext.jump` that the reader writes. Leap: `{ long: 30, high: 30,
  cost: 10, bonus: true }`; Standing Leap `{ long: 20, high: 10 }`; Running Leap `{ long: 25, high: 5, run: 10 }` (5 ft: a High Jump the text
  does not give is 1 step, what walking up a 5-ft step costs anyway).
- **Search.** `reachMapRaw` with a jumper (`u._jump` while the bonus-action jump is weighed, always for a jump that is part of the move): two
  layers, before and after the one jump. From a square reached on foot, a jump lands on any square whose top-left is within `long` across and
  `high` up (3-D, the grid's bigger-of-the-axes, as distances already are), no more than 5 ft below (a deeper landing is a fall: not planned, as a
  walker does not plan one), its whole body clear (not a wall, nobody there, not a crowded square). The squares it passes over (the line of its body,
  `jumpLine`) must hold no wall and nothing taller than the higher of take-off and landing plus the clearance, a quarter of the long jump (the old
  rule's "low obstacle no taller than a quarter of the jump's distance"; no check rolled): a creature's height by size (Medium and smaller 1 step,
  Large 2, Huge 3, Gargantuan 4), cover 1 step, a ledge its own height. Rough ground, hazards, creatures and gaps below are flown over. A jump costs
  `cost` (or its length, a foot a foot) and no difficult-terrain or climbing cost. The map returned is the usual `{ dist, prev, W }` (the best of
  the two layers per square); the path carries the jump as one step `{ x, y, jump: true, over: [...] }`.
- **Moving.** `moveAlongSteps` takes a jump step: opportunity attacks as for a walk through each square it passes over (leaving a reach in the air
  provokes), no climb check, the landing square's hazard and zones as any step, `_steps` += its cost. `v2Danger.oa` walks the same squares.
- **AI.** A jump the move includes (Standing Leap, Running Leap) is simply part of every move. The bonus-action Leap: the turn is weighed again
  with the jump layer (`u._jump`, same speed) instead of 20 ft more speed, taken when it beats the plain turn by `w.bonusMoveCost` (no new weight:
  the old test, the new map). The bonus action is spent only when the chosen path holds the jump.
- A run-up is feet moved this turn along the walk (5 ft of rough ground is 5 ft of run), read from the walk's path.
- One jump a move (the search has two layers); a frog that could jump twice in one move jumps once.
- Not modelled: jumps for creatures without a jump feature (every creature can Long Jump by its Strength score; that would put the second layer on
  every reach map, and the extra cost is beyond the run-time budget), Jumper (the Cat), landing in difficult terrain, falls from a jump, Deadly Leap's
  landing (the bulette's jump onto creatures stays an attack without a move).

## 2024 coverage (December 2026; report in runs/coverage-2024/REPORT.md)

What a character sheet can name from the 2024 Player's Handbook, and what the War Table does with it. `node tools/feature-audit.js [out.md]`
puts every name in `tools/phb-features.js` on a made-up sheet and reads the reader's own ledger back (modelled, counted, no fight rule, off with a
reason, MISSING). The names are written from memory and are not checked against the book.

Everything new is read from `ext` and is off (null or false) for every other creature, so play only changes for a sheet that names the feature.

| `ext` | What it does |
|---|---|
| `savageAttacker` | once a turn, a weapon's damage dice rolled twice, the higher used |
| `rerollOne`, `critDie` (action) | Piercer: one low die rolled again once a turn; one more die on a critical hit |
| `ignoreRes` (action) | Elemental Adept: resistance ignored |
| `closeShot` (action) | Spell Sniper: no Disadvantage in melee |
| `hitDie` (action) | Durable: the heal spends a Hit Die |
| `oaDis`, `mountedAdv`, `mageSlayer`, `guardedMind`, `interpose` | Speedy, Mounted Combatant, Mage Slayer (concentration and the save), Shield Master |
| `inspire`, `musician`, `vigor` | given at the start of the day and after each rest: temporary HP to the party, Heroic Inspiration, temporary HP of its own |
| `saveAdvAbilities` | Advantage on saves with those abilities |
| `hordeBreaker`, `toHitBoost`, `cutting`, `wardingFlare`, `arcaneWard`, `killTemp` | Horde Breaker; Precision Attack and Guided Strike; Cutting Words; Warding Flare; Arcane Ward; Dark One's Blessing |

Decisions are plain rules, not AI terms: Precision Attack and Guided Strike are spent when the miss is by no more than about the die's average
(Guided Strike: any miss of 10 or less), Cutting Words when the hit is by less than the die's average, Warding Flare on the first attack from
within 30 ft that it can answer. The new actions (Radiance of the Dawn, Nature's Wrath, Land's Aid, Elemental Burst, Hand of Healing and the
rest) are ordinary actions the existing scoring picks.

## 2024 coverage, second pass (December 2026)

The rest of the subclass features, checked against an online 2024 reference (dnd2024.wikidot.com, a fan transcription, not the book). New `ext` keys,
all inert unless set: `wardingFlare` + `flareTemp`, `restoreBalance`, `portent` (dice a day, rolled by `runDay`), action `noAdv`/`d20Min`/`majesty`
(buff flags), `toHitBoost[].act` (an action's own uses), `cutting.res`/`name` (a pool).

- **Portent** is a rule, not a term: a stored d20 is spent when the plain roll's chance of the wished result is at most `react.portentNeed` (0.5), on an
  attack roll, or a save that matters. The decision does not look at the roll the die replaces.
- **Buffs v2 must choose** use the capstone term (`v2CapValue`): `guard` (share of incoming damage turned aside: Trance of Order, Unbreakable
  Majesty, Cloak of Shadows) and `attackAdv` (Invoke Duplicity, Cloak of Shadows), both × `w.capstone`.
- Approximations are written in each sheet's notes (Wrath of the Sea as three rounds of spray per Wild Shape use, Invoke Duplicity without the
  illusion's position, Bastion of Law and Inspiring Smite as temporary hit points).

## Reach melee is not shooting in melee (December 2026)

The Disadvantage for a ranged attack with a foe within 5 ft (and the `w.meleeShoot` factor that prices it) took "ranged" to mean a range over
10 ft, so a 15-ft reach attack (a dragon's Rend, a kraken's Tentacle) had Disadvantage whenever anyone stood beside the attacker. The rules now
ask `meleeSwing`, which reads `ext.melee` and `ext.anyRange` (a "Melee or Ranged" attack on an adjacent target is a melee attack); the AI's factor
skips `ext.melee` as it already skipped `ext.anyRange`. No new weight.

## Long reach makes opportunity attacks (December 2026)

`meleeReach` counted only attacks with a range of 10 ft or less, so a creature whose melee attacks all reach 15 ft or more (ancient dragons, Stone
Giant, Aboleth, Kraken, Tarrasque) made no opportunity attack, and the AI treated it as having no reach. `meleeRange(a)` (`grid.js`) is now the
reach of a melee attack: a range of 10 ft or less, or a longer one marked `ext.melee`; a spell that strikes from afar (Spiritual Weapon, `ext.melee`
with `ext.closeShot`) is not a reach. `oaAttack(e, d)` is the opportunity attack: the first melee attack that reaches d ft, so a creature with a
short and a long weapon no longer swings the short one from too far. No new weight. Harness: `node tests/ai-compare.js 200 '^REACH'`.

## Rests audit (2026-12-15)

Report and probes: `runs/rests-audit/`. The short rest is `shortRestAll(party, pets, sim)` in `day.js` (it was inline in `runDay`; same behaviour, exported on `TacEngine`). New data words: `freq.srGain` / pool `srGain` already gave a number of uses back on a short rest; `srOnce: true` (new) limits that to once until a long rest (`u.srOnce`, cleared by `longRestUses`), for Sorcerous Restoration (Sorcery Points back up to half the Sorcerer level). 2024 one-back-per-short-rest now covers Rage and Second Wind; the Ranger's free Hunter's Marks are 3 at level 5. Tests: `tests/suite-phase14.js` "Rests audit" (class by class, and the fight-start ledger over every class build). Flagged and unchanged: temp HP zeroed by a short rest, Orc Adrenaline Rush, Cutting Words as its own pool, a downed PC waking at 1 HP, pets' per-rest uses.

## Quick odds that carry the day

The Forge's quick odds (`runQuickOdds`, `js/forge.js`) play one fight against a fresh, fully rested party (`opts.only`). The switch "Carry the day" (`quickCarry`, off by default, shown on an encounter that is not the first) plays the day up to the selected fight instead: encounters 0..N with their rests, exhaustion, light and maps (`carryLayouts`), no `only`, later fights left out (the same "nothing still to come" as the single fight). The note says in what share of the runs the party reached the fight (a lost earlier fight ends the day); the tiles are for those runs. The odds signature includes the earlier fights and the switch, so a changed switch marks old numbers out of date. Engine untouched: play hashes cannot move. Test: `tests/smoke.js` ("Carry the day").

## Rules backlog 3 (December 2026; report in runs/rules-backlog/REPORT.md)

Checked each item of the list against the code and the earlier reports; most were already done (see the report). Fixed here:
- **Thrown weapons up close.** "Melee or Ranged Attack Roll … reach 5 ft or range 20/60 ft" (Bugbear Light Hammer, Ogre and Guard Captain Javelin, Spear) now carries `ext.anyRange` on the melee action and its thrown copy: within 5 ft of a foe it is the weapon's own melee attack, so no ranged-in-melee Disadvantage (`meleeSwing`). Moves only "casters vs goblins / ogres / mage" in the play hashes; the learn fixture was regenerated.
- **Companion short-rest uses.** `shortRestAll` gives a pet's `freq.reset: 'sr'` uses back (none of the built-in companions has one; a statblock companion can).
- Checked, correct as built: Orc Adrenaline Rush (2024: all uses back on a Short or Long Rest, which is what the sheet reader does).
- Left, with reasons, in the report: temporary HP on a short rest (done later), a downed character's 1 HP, squeezing and splitting Magic Missile darts (both done in "Squeezing" and "Splitting Magic Missile darts" below).

## Temporary HP over a short rest (December 2026; report in runs/temp-hp-rest/REPORT.md)
Zaki's decision: a short rest keeps temporary HP (2024: they last until used or a Long Rest unless the source says otherwise). The engine had no per-source duration, so the fix records one bit on the unit: `u.tempTimed`, true when the current temporary HP came from a source with its own duration.
- Timed: a temp-HP spell that carries a buff (`ext.retaliate` / `ext.tempBuff`, Armor of Agathys; `heal(src, tgt, amt, true, timed)` in `core.js`) and Heroism's start-of-turn temp HP (`turn`, `encounter.js`). Everything else is persistent: Mantle of Inspiration, Bastion of Law, Inspiring Smite, False Life, Dark One's Blessing (`killTemp`), `inspire`/`vigor` (`day.js`).
- A new gift only replaces the current temp HP when it is larger (the old `Math.max`), and then the flag follows the new source. Damage that uses them up clears the flag; long rests (`longRestAll`, and a pet's) clear both.
- `restTemp(u)` (`day.js`, on `TacEngine`) is what `shortRestAll` now calls in place of `u.temp = 0`: a timed pool is dropped, a persistent one stays; `inspire(party)` still tops the party up after the rest. Pets follow the same rule. Wild Shape and Polymorph temp HP are the form's body and end with it before any rest.
- Tests: `tests/suite-phase14.js` "Rests audit" (persistent survives a short rest and not a long one; timed does not carry; replacement and use-up; the fight-start ledger checks temp HP stays valid and no timed pool crosses a short rest).

## Squeezing (December 2026; report in runs/backlog-rules4/REPORT.md)

The rule (2024 PHB, Rules Glossary "Squeeze"; 2014 the same in "Creature Size"): a creature can move through a space big enough for a creature one size smaller. Each foot of movement there costs 1 extra foot, it has Disadvantage on attack rolls and Dexterity saving throws, and attack rolls against it have Advantage while it is in the space.
Before this a Large or bigger creature could not enter a gap narrower than its body at all (the old "left" in "Size as a real rule" 5).

Design, the smallest that is correct on a grid of squares: **the body shrinks while it squeezes.**
- A *squeeze square* for a body of side n is a top-left square where the n × n footprint has a wall in it (inside the map) but the (n − 1) × (n − 1) footprint at the same corner is clear of walls and of creatures. Only terrain makes a squeeze: nobody squeezes past a creature, and the map's edge is not a narrow space. `squeezeAt(u, x, y)` (`grid.js`).
- `u.sqN` is the full side while squeezed (0 otherwise) and `u.n` is the live body, n − 1, so occupancy, reach, sight and areas read the body that is really there. `squeezeSet(u)` puts the right body on the square u stands on; it runs after every step of `moveAlongSteps`, a step back, a push, a hop and at the start of a turn (a creature carried out of the gap grows back). Mounted creatures, and a body that is already the smallest, never squeeze.
- `reachMapRaw` measures a big mover by its full side (`u.sqN || u.n`), lets it onto squeeze squares and `reachMapT` charges 1 extra per square entered there (it adds to rough ground). A jump does not land on one.
- Rolls: `attackRoll` / `hitChance` give the squeezer Disadvantage and attacks against it Advantage (`u.sqN`; `mod.sq` overrides it for a planned square); `saveRoll` Disadvantage on Dex saves.
- AI (terms, not a veto): the reach map already prices the extra foot. `posRatio` reads the attack roll from a squeeze square (Disadvantage) like Prone's and cover's; `v2Danger` multiplies what each foe's attack rolls do on a squeeze square by the Advantage gain `(1 − (1 − p)²) / p`, × the weight `AI_BASE.map.squeeze` (1; 0 turns the risk off and leaves the rule).
- The replay draws a token at the full size, so a squeezed token shows its whole body (the frames carry cells, not size). Logged as an `effect` line.
- Moves play differently only on maps with walls where a big creature meets a one-square gap; the Medium-only days keep their hashes. Harness: `node tests/ai-compare.js 200 '^SQZ'`.

## Splitting Magic Missile darts (December 2026)

Until now a cast's darts all went at the first pick until it dropped or left (`resolveSwings` re-picked only then), so a Shield answered with the first dart took the rest of the volley with it (they do nothing), and a dart could not go to a second foe while the first was still standing, even when that was worth more.
Now each dart after the first is chosen again (`v2DartPick`, `ai-v2-turn.js`; `resolveSwings` asks it for any `ext.darts` action): the same `v2Value` as a pick, for one dart (`targets: 1`), on each foe in range that the caster sees, from what the caster knows now (so `kHp` / the knowledge mode, and a Shielded foe is worth 0 as `expected` says). The current target is kept unless another beats it by `AI_BASE.spell.dartSplit` (a margin, as a share of the current target's value; 0.15; a huge value keeps the old behaviour: the harness's `off` arm). A creature with no AI profile (a statblock monster without `v2P`) keeps the old rule.
- Why a margin and not a veto: ties and noise in the estimates would otherwise flip the volley between two foes; the margin is plain data like every other weight.
- Harness: `node tests/ai-compare.js 200 '^DART'` (arms on / off, `off` = `spell.dartSplit` 1e9). The TIER and BOSS Lich rows play it too.
- Test: `tests/suite-phase8.js` "Phase 8 Shield against Magic Missile": a Mage's Shield stops the first dart, the next two go to an Ogre; with the margin huge all of them go into the Shield.

### Banish follow-ups (checked, not built)

Imprisonment: a 1-minute casting time (`docs/spells-2024.json`), so it cannot be cast in a round; it stays in `SpellUnmodelled` for that reason. Gate: the creature it brings is named by the caster and is the DM's, not a rule the engine has. Etherealness, Teleport, Word of Recall and Teleportation Circle are escapes (the fight is played to its end; a side that leaves has no result to score), and the reference file keeps only a 200-character summary of Etherealness, not the full text. Misty Step, Dimension Door and Blink are already in. Details and the open design question are in `runs/backlog-rules4/REPORT.md`.

## Magic items 2 (December 2026; report in runs/magic-items-2/REPORT.md)

The items the first job left out. Texts are SRD 5.2 (2024) magic items (5e-bits/5e-database `2024/en/5e-SRD-Magic-Items.json`, saved in `runs/magic-items-2/srd-magic-items-2024.json`); an item whose text is not there is listed in the report and not built.

- **Staff of Fire**: Wall of Fire at 4 charges joins Burning Hands (1) and Fireball (3). Same wielder's DC; it is a concentration spell, so `ext.itemSpell` starts concentration.
- **Wands, extra charges**: Wand of Fireballs and of Lightning Bolts expend 1 to 3 charges, 1 charge = level 3 and +1 level per extra charge; Wand of Magic Missiles 1 to 3 charges, +1 level per extra (SRD text). Each extra charge is its own action ("Fireball (Wand of Fireballs, 2 charges)") with the spell's per-level dice and `resourceCost`; the AI picks among them as it picks among slot levels (nothing new in the AI). Wand of Web has no upcast.
- **Necklace of Fireballs**: no attunement; the beads are a pool (the count in the name, "(5 beads)", else 7: the SRD's 1d6+3 averages 6.5); a bead is Fireball DC 15, each extra bead +1d6, at most 12d6 (5 beads for one throw).
- **Potion of Speed**: a bonus-action self-buff with the Haste effect (`ext.haste`, `speedMult` 2, +2 AC), no concentration, no lethargy afterwards (the SRD says so).
- **Boots of Speed** (A): a bonus action doubles Speed and gives opportunity attacks against the wearer Disadvantage (SRD: "any creature that makes an Opportunity Attack against you has Disadvantage"). The self-buff carries `ext.speedMult` 2 and the new `ext.oaDis`: `addBuff` copies it to `b.oaDis`, and `attackRoll` gives Disadvantage to an attack with `opt.oa` against a holder of it (as for Speedy's creature flag). The SRD ends the magic after 10 minutes of use in all until a Long Rest; 10 minutes is 100 rounds, so the pool is ten uses a day, one per fight of ten rounds. The day-export check for a speed multiplier now allows up to 2 (Haste's).
  AI: one term in `v2SelfValue` (weights `AI_BASE.spell.speedGain` 0.3, `oaDisGain` 0.05): the main attack's expected damage a round × `speedGain` when every foe is farther than the creature's speed (the bonus action puts it in reach), plus a share of the incoming damage for the Disadvantage. Haste and the potion keep their own term (`v2SpellExtra`); nothing else read a speed buff before.
- **Slayer weapons**: Dragon Slayer (+3d6 of the weapon's type against a Dragon), Giant Slayer (+2d6 against a Giant, DC 15 Str save or Prone). `ext.slay = { name, types, dice, prone, dc }` on the weapon's attack (and its copies: Extra Attack, Action Surge). `attackOnce` (`actions.js`) rolls the dice in the weapon's own damage instance (doubled on a crit) when the target is not a PC and its `tpl.type` is in `types`, then the Strength save for Prone. `expected` (`knowledge.js`) adds the dice × hit chance for the same targets, from the creature's type on its statblock (an observable, not a hidden number: it does not go through a `k*` accessor). The Prone is left out of the estimate. One slayer per attack: a second replaces the first. The +1 is in the sheet's numbers already. Sheet reader: `weaponItems` puts `a.slay` on the attack the item's name is in.
- **Forge panel**: the Resources section of a party member's sheet has a "Magic items" panel (`itemsPanel`, `onGiveItem` in `forge.js`): an item name box (suggestions `SheetReader.ITEM_NAMES`, any catalog name works) and, for a weapon item, which attack gets it. `SheetReader.giveItem(c, name, { weapon })` runs the catalog's `applyItems` on the creature, checks attunement against `c.ext.items` (three at most, class rules, no duplicates) and reports `{ ok, note }`. A bonus the creature's numbers already hold cannot be told apart there (a sheet's stated AC is counted by `ctx.counted`; here nothing is), so AC and saves go on top. It only adds: taking an item away is a re-import. `applyItems` has two new context keys for it: `ctx.weapon` (which attacks a rider or slayer goes on) and the slay branch beside `rider`.
- **Not built, reason in the report**: Potion of Fire Breath (not in SRD 5.2), Potion of Giant Strength (the SRD data has no score table for it).

## More maps that scale with size (December 2026; report in runs/maps-scale/REPORT.md)

No engine or AI change. `data/maps.js` and the War Table only; the play hashes do not move.

- **Sizes**: `MAP_SIZES` 20x14, 24x16 (default), 30x20, 36x24, 44x30. The select in the War Table's Map tab lists them; a loaded day file's map size is read if it is in `MAP_SIZES` (older saves keep theirs).
- **Fit**: `mapSizeFor(day, enc?)` is the smallest size where area >= `MAP_ROOM` (14) squares per body square of both sides, and rows >= `MAP_ROWS` (6) per square of the biggest body's side. Without `enc` it is the biggest need of any encounter, since the size is one setting for the day. The "Fit map size" button applies it (starts every map over, like picking a size; asks first when maps exist). Nothing resizes by itself: a map is never changed under someone who painted it.
- **Presets scale**: shapes are counted from the centre, drawn for `MAP_BASE` (24 x 16), and cut at the edge. On a bigger map they are stretched, width and height each on their own: a square edge `e` from the centre moves to `round(e * f)`, so touching shapes stay touching and gaps only widen. A lamp stays one square. 20x14 and 24x16 paint as before (so the play hashes do not move). (The first version centred the same shapes on every size and added a few `extra` ones from 36 wide up, which left a small patch in an empty grid; `extra` is gone.) Widths named in a description are the 24 x 16 ones; the War Table says so on a bigger map.
- **Starting squares**: the formation never puts a creature below ground level (as it never did on a hazard). A Huge body pushed aside on the stretched bridge map would otherwise start in the chasm.
- **Changing the size**: a map that is a preset is painted again at the new size (`resizeMaps`, `war-table.js`); a hand-painted one starts over, and everyone goes back to their starting squares. A big-map preset saved before the stretch reads as painted by hand until it is picked again.
- **New presets**: Ruined keep, River ford, Narrow canyon, Terraced slopes, Ship's deck. `tests/suite-maps.js` runs every preset on every size: valid cells, deployed in the open, a way across for Huge bodies, fights end, no steps onto walls.

## Creature cap and a table that can show a change (December 2026; report in runs/cap-rows/REPORT.md)

No AI change; the play hashes do not move.

- **Creature cap**: a fight's cost grows faster than the count (200 Goblin Warriors took 13 s on the page's thread, 2000 never finished), so one typo in a count box froze the page. `MAX_SIDE` (60, `day.js`, on `TacEngine`) is the most creatures one side holds: `expandTeam` stops there and the later entries lose what does not fit (a count of 0 is still 1). The Forge keeps to it where a count is typed: `fitCount` / `sideCap` / `sideTotal` (`forge-format.js`), `stepCount` and `onCoreField` (`forge.js`; the number box has `max`, the encounter page's note `#capNote`), and `checkRealSchema` names a day file whose encounter or party goes over it ("N creatures in all, over the limit of 60"). No shipped day, fixture or roster comes near it (the biggest has 14 on a side). Tests: `suite-days.js` "One side of a fight holds at most MAX_SIDE creatures", `smoke.js` ("the creature cap").
- **The table runner**: `tools/ac-table.js` (before this a copy in each job's ignored `runs/` folder): `run <out> [runs] [procs] [filter] [--code <dir>]` plays every scenario of `tests/ai-compare.js` as its own job on a pool of processes (a "before" is a copy of an older commit made with `git archive`), `cmp <base> <new>` lists the rows that moved by more than 2 SE, `flat <dir> [--list]` counts the rows at 0-0.5 or 99.5-100 percent win by scenario family.
- **Rows that cannot show a change**: 362 of 1106 rows (33 percent) were flat in the Ember Tyrant table. `tests/ai-compare.js` now has harder twins of the flat scenarios, named with an `H` (MAP1H, LIGHT1H, MOUNT2H, ELIAH, RUGH, FIOH, PASQH, BAN3H, ITEM2H, FEAT1H, MAN2H…): the scenario with `hard: { foes: k, party: n }` (`play()` multiplies every monster count by k and keeps the first n party members), tuned in 30-run probes so the party wins between a tenth and nine tenths of the days. The originals stay so old rows still compare. `HARD='foes=3,party=4' node tests/ai-compare.js 30 '^NAME'` tries a setting on any scenario. Counts are capped by `MAX_SIDE`, so a twin never asks for more than 60 on a side.

## Cover from creatures (December 2026; report in runs/cover/REPORT.md)

The 2024 text (SRD 5.2, "Cover"): a target has Half Cover (+2 to AC and to Dexterity saving throws) if an obstacle blocks at least half of its body, and the obstacle "might be a low wall, a large piece of furniture, a narrow tree trunk, or a creature, whether that creature is an enemy or an ally". It counts against attack rolls and against effects that start on the other side of the obstacle. Until now only terrain gave cover (`coverBetween`).
- **Rule** (`crowdCover`, `grid.js`; setting `opts.rules.creatureCover`, default on, `false` plays as before): a creature other than the attacker (or the area's origin) and the target, standing (on the board, alive, not at 0 HP) at the same height as both, whose body a line crosses gives Half Cover (+2, the same number terrain gives; cover does not add up, so the larger of terrain and creature cover counts). Nothing within 5 ft (as terrain). "At least half of its body": the blocker's width must be at least half the target's (Tiny 0.5 square, Medium 1, Large 2, Huge 3, Gargantuan 4), so a Medium creature covers a Medium or Large one, a Tiny one covers only a Tiny, Small or Medium. The line runs between square centres, and as with terrain the attacker picks its best corner: a big body is covered only if every pair of its squares and the target's has a blocker on the line. Shapes: an attack roll, a Dexterity save against an effect from a caster or an area's point (`saveRoll`, `_coverFrom`), the spell data's `ext.ignoreCover` and Sharpshooter skip it as they skip terrain.
- **Cost**: the creatures in the box between the two bodies are the only candidates (none in most calls: the loop ends there).
- **Estimates**: `hitChance`, the attack estimates and reactions read `coverAC`, so every option is priced with the cover; `hitChance` passes its action, and an action that reaches 5 ft takes no creature cover in an estimate (it will swing from the next square; a melee-only fight plays the same with the rule on and off, tested in `suite-rules2.js`). Terrain keeps its old reading.
- **AI**: where to stand against a ranged foe's cover is `covAt` (`v2Danger`), now through `coverOf`: terrain × `w.coverRisk`, a creature in the way × the new `w.crowdRisk`. Built and 0: at 1 on the ranged and cover scenarios (MOVE, SUM5, TIER, MAP4/5, VOC, STEP, DART, SQZ, FIO; 29 rows) 6 rows moved worse and 6 better beyond 2 SE, which is noise (runs/cover/cmp-crowd1.txt). Term, not a veto.
- **Result** (200 runs per row, 260 scenarios, 1752 rows, `ac-table cmp` in runs/cover/cmp.txt): 666 rows identical, 35 better and 16 worse beyond 2 SE. The rule is symmetric and it moves who wins where a crowd stands in front of its own ranged or area attackers; the causes are in runs/cover/REPORT.md. In a sample day (9 casters, goblins, ogres, bandits, priests) 29 percent of the party's ranged attacks and 29 percent of the foes' got creature cover. All play hashes with a ranged attacker moved (47 or 48 of 48 in every mode); the learn fixture was regenerated. Speed: play-hash 11.2 s before and after, `npm test` unchanged.
- Not done: no War Table switch for `rules.creatureCover` (the engine option exists, default on); Reduce/Enlarge sizes and a blocker's height (a Medium creature behind a Large one) are read by size category only; Lightning Bolt style lines count creatures on the line as cover like any other area.

## Smarter monsters in learn (December 2026; report in runs/smart-monsters/REPORT.md)

Smart monsters played much worse in learn than in open (`TIER`/`BOSS` rows, 200 runs, party learning in every arm; party win, lower = stronger
monsters): the Lich with 110 HP, cunning, 4.5 % open against 52.5 % learn; the undead 24.5 / 55; the beasts 30 / 53.5; the goblin pack 63 / 92.5.

**Ablation (diagnosis).** The monster side was given the truth through one group of `k*` accessors at a time (harness hook
`runs/smart-monsters/ablate-hook.js`, no engine change). The party's damage per round (`kDpr`) alone took the cunning Lich 52.5 → 11; HP, AC, saves and
resistances moved nothing beyond noise; the party's area attacks (`kAreas`) and who casts (`kCaster`) took the beasts, goblins and undead 10-15 points
toward the monsters. Measuring `kDpr` against the truth per round (Lich, `runs/smart-monsters/diag-hook.js`): it reads 10 a round for every hero at round 1
and falls to 4-6 by round 4, where the heroes' real figures are 19-27.

**Two causes in `kDpr` (learn).**
1. It divided the damage a creature was seen dealing by *all* its turns. A turn spent walking up, out of reach, or healing counted as zero damage, so a Lich
   that kept away learned that the party was harmless, then walked in. The party's own threat estimate already counts only active turns (`learnActive`:
   "walking up doesn't count against its damage"); `kDpr` did not, on either side.
2. A party member was read with the size prior meant for monsters (`SIZE_PRIOR.Medium`: 32 HP, 9 a round). The site's own level-5 class roster
   (`CLASS_BUILDS`, `runs/smart-monsters/roster-avg.js`) averages 41 HP and 12.8 a round (its sheet figures), as `SIZE_PRIOR` is the Library's average by size.

**The change.**
- Every creature counts its *hostile turns* (`u.hostTurns`: turns in which it made an attack roll against, forced a save on, or damaged the other side;
  `seeHostile`, called first in `learnAtk`/`learnDc`/`learnDmg`; a kind's day total in `k.hostTurns`, `learnFight`).
- `kDpr` in learn divides by `fightTurns + (hostTurns − fightTurns) × w.dprActive` (`w.dprActivePC` for a party reader): 1 for every monster tier, 0 for the
  party (the party's learn play does not move; the same cause on its side is left for a separate measured change).
- `kDpr`/`kMax` in learn read a party member's prior from `AI_BASE.threat.pc` (`{ hp: 41, dpr: 12.8 }`) instead of its size.
- Blind is not changed (the user's decision: blind keeps its size priors); open is not changed.

**Result, step 1** (`TIER`/`BOSS` learn rows, 200 runs, same seeds; `runs/smart-monsters/step1`, compare with `runs/smart-monsters/cmp.js`): mean party win over 46 rows
58.1 → 55.1, none worse for the monsters beyond 2 SE; better beyond 2 SE: the Lich (cunning 52.5 → 34.5, boss tier 32.5 → 18, mindless 42 → 27.5, animal 55 → 34.5, BOSS lich
cunning 52.5 → 34.5, boss 32.5 → 18). Play hashes unchanged (they play the monsters open). Blind and open rows are unchanged by construction. Run time +7 % (ms per day over the rows).
The boss-tier Adult Red Dragon leans the other way (18 → 19 at 200 runs; at 600 runs 19.5 → 25.2 with the per-turn change alone): its legendary-action picks
(`bossLegendary`/`bossLair`) play worse on the higher, truer reading of the party's damage, as in open mode (22.5); reading those two through the old per-turn figure gave 21.5.
Left as found: it is the boss tier's own reading of damage numbers, not this estimate.

**Step 2: a hero's unseen area attack (`kAreasNext`, learn).** Before a party member has shown an area attack, a learning monster read it as having none,
so a pack stood bunched until the first Fireball. In the ablation the party's areas (`kAreas`) were worth 10-15 points to the beasts, goblins and undead.
The unbiased guess is the roster's: 10 of the 16 level-5 builds carry an area attack (Fireball, Spirit Guardians, Shatter, Entangle…), and those average
16.8 damage as `kAreas` reads them (a debuff area 8). So `kAreasNext` gives a party member that has shown none (this fight, or its kind earlier today) one
prior area, `AI_BASE.threat.pcArea` (`{ share: 0.625, dmg: 16.8, shape: 'sphere', size: 20, range: 120, fade: 0.5 }`): ready = share × fade^(its hostile
turns) × the reader's `w.areaPrior` (1). Each turn it fights without one halves the guess (a fighter swinging a sword soon reads as having none); the
first area it shows replaces it. Learn only, `t.isPC` only: blind and open are unchanged. Prototype (`runs/smart-monsters/area-hook.js`, on step 1,
200 runs, learn): no fade against fade 0.5 the same within noise; fade 0.5 chosen because a guess should give way to what is seen.

**Result, step 2** (`runs/smart-monsters/step2`, same rows and seeds): mean party win 55.1 → 52.3 (58.1 before step 1), none worse for the monsters beyond 2 SE against
main; stronger beyond 2 SE against main: the beasts (auto/animal 53 → 38, cunning 53.5 → 34.5), the goblin pack (92.5 → 79.5, animal 90.5 → 81), the casters (72.5 → 61.5),
the undead cunning (55 → 43), plus the Lich rows of step 1. Mindless rows do not move (their `w.areaRisk` is 0.2). Play hashes unchanged.

**Run time (step 2).** Priced like a seen area, one guessed area per party member cost 10-36 % more per day (beasts, goblins, undead, casters, 100 runs, the
two versions side by side under the same load). Two changes, no rule moved: `v2Danger` folds the guesses into one expected area (`guess`: their chances
and damage summed, set off from the nearest of them; the spacing price is linear in chance × damage, so the sum is kept), and prices it by the group of us
round the square alone (`grpOf`), without the per-landing-point aims a seen burst gets. After: +4 % per round; +14 % per day, because the monsters now
last longer (cunning goblins 5.5 → 6.4 rounds). Win rates the same within noise (beasts cunning 57 → 39 % at 100 runs).

**Full AI table (200 runs, main vs both steps).** 1752 rows: 1511 identical, 241 moved, all learn rows (no open or blind row moved). 61 moved beyond 2 SE,
every one with the monsters stronger (TIER 12, VOC 6, SEV 4, the STEP, MOUNT, LIGHT and MAP twins most of the rest); none with the monsters weaker. Mean party
win rate 73.4 → 72.8 over all rows, 75.0 → 73.1 over the 520 learn rows.

## AI pass across the tiers (December 2026; report in runs/ai-pass/REPORT.md)

The brief: the smart tiers (cunning, boss) use the whole kit; the low tiers (mindless, animal) are less strategic but never stupid (no self-harm,
no wasted turns, no ignored free kills). Audit tool: `runs/ai-pass/audit/audit.js` (every monster turn of the TIER/BOSS days sorted into
acted / dash only / Dodge only / moved only / nothing, with the intent line and the actions used), `trace.js` (one creature's top options per turn).

Causes found, one step each:

1. **A thrown weapon never thrown** (parser). "Melee or Ranged Attack Roll: … reach 5 ft. or range 20/60 ft." is read as its melee swing; the
   throw only existed when a Multiattack or a better default left the weapon over (`statblock-parser.js`). The Guard (one Spear) could not attack
   anything 10 ft away, and Dodged for three rounds. Now a thrown weapon with no ranged use left gets a War Table throw beside the swing
   (`Spear (thrown)`, its short range, `anyRange`: thrown up close it is still the melee swing), and a routine of thrown weapons only gets the
   same routine thrown (`Multiattack (2 Javelin, thrown)`). The melee swing keeps the reach and the opportunity attacks. 16 SRD monsters.
2. **Dodging beside a foe it could hit** (`v2TurnInner`). A square's progress (how much nearer its best target the walk brings it, × `w.progress`
   × the best hit it has anywhere) was added to Dodge, Ready and Hide from that square but not to an attack from the same square. A creature that
   walked up beside a foe compared "Dodge here + progress" with "hit here", and Dodged whenever the progress beat its own hit (a Guard next to the
   Fighter, its best target the concentrating Cleric 40 ft off: Dodge −2.5 against the spear −6.9). Progress is a property of the end square, so every
   option ending there now carries it (`w.progAct` 1: the act, its high-ground twin and the bonus-Disengage act). TIER/BOSS rows (200 runs): 150
   rows, none weaker for the monsters beyond 2 SE, 4 stronger (the rat swarms, mindless: 75 → 62); mean party win 52.6 → 52.1.
3. **Its own body in its own area** (`v2FF`). Friendly fire is × `w.ffValue`, which the mindless (0.1) and animal (0.3) tiers keep low: they mind
   their allies little. Its own body counted at the same rate, so a mindless caster priced catching itself at a tenth. Now its own body counts at
   least × `w.ffSelf` (1): a creature that does not plan still does not hurt itself. Cunning (1) and boss (1.3) are unchanged; no play hash moved.
4. **Ranged packs behind their own line: measured, left off.** The brief named the 16 AI rows the creature-cover rule moved (runs/cover). `w.crowdRisk`
   (a square's ranged danger through the creatures in the way) at 1 for the cunning and boss tiers only: TIER/BOSS 150 rows mean party win 52.64 → 52.70,
   one row beyond 2 SE (Fiorenzo blind, boss stronger); the cover rows (MOVE, MAP, SUM5, VOC hot, STEP1, FIO) within noise, mean 75.2 → 75.6; ms per day
   about +11 %. No gain for the run time, so it stays 0 (runs/ai-pass/s4, s3-cov). The cover itself already reaches every attack estimate (`hitChance`)
   and the square an attacker shoots from (`posKey`).

The audit after steps 1-3 (10 days each, learn, `audit.js`): the casters day (Mage, Priest, 4 Guards) on the cunning tier acted on 68 % of monster
turns, now 94 %; the beasts day on the cunning tier spent 91 of 301 turns on Dodge alone, now 45 of 257. What is left of it is a pack's first
creatures holding back out of the party's reach until the rest come up (a danger term choice, not a scoring gap).

Full AI table after the pass (200 runs a row, same seeds, vs main): 1752 rows, 1009 identical, 29 beyond 2 SE with the monsters stronger
(LIGHT6H kobolds throwing daggers, MAP5H the Gladiator throwing spears, STEP3/STEP5 fast melee creatures attacking on arrival, TIER swarm and
FEAT2H mindless melee creatures attacking from where they stand), 1 with them weaker (MAP2H blind terms on, isolated: read as noise). Mean
party win 72.83 → 72.48; time per day 43.8 → 42.8 ms. Report: runs/ai-pass/REPORT.md.

## Monsters that do weirder things (December 2026; report in runs/weird-ai/REPORT.md)

The brief: monsters with unusual mechanics should use them and play around them. Audit tool: `runs/weird-ai/audit/kit3.js` (every SRD
monster, packs below CR 4 and one raised creature from CR 4, learn mode: per action, the turns it was usable and the times it was used;
reactions counted where they are spent), `vprobe.js` (what `v2Value` gives one creature's matching actions, turn by turn), `one.js` (a fight's
log for the monsters). The audit's list of actions usable on 3+ turns and never used (207 in the first run) is mostly correct play (a single
Rend when Multiattack is ready, Dispel Magic with nothing to end, Hide on an open board with no cover, tiny creatures a Fireball clears before
their turn). The causes below are the ones that are not.

1. **"…or it makes three Slam attacks if it used Hasten this turn"** (Clay Golem). The parser made the three-Slam routine a plain
   alternative, so the golem swung three times every turn and never took Hasten (Hasten is only weighed as a bonus move when the turn has
   nothing to act on). Now the routine carries the precondition as a trait word, `ext.req: [{ used: 'Hasten' }]` (new word `used`: it took
   that action this turn, `spend` records the turn: `u.usedAt`), and `v2Turn` weighs the bonus-move turn also when an action of u waits on
   its bonus-move action having been used (that action counted as used while the turn is weighed). So the golem takes Hasten when it is
   ready and the three Slams are worth the bonus action (`w.bonusMoveCost`), and two Slams otherwise. Harness `'^WEIRD1'` (200 runs, vs main):
   WEIRD1H (two then four golems) three-Slam routines a day 14.3-15.3 → 8.0-9.4, Hasten 2.0-2.5 → 9.3-10.5; party win open 5.0 → 10.0, learn
   6.0 → 1.5, blind 3.5 → 5.5 (the Dash and Disengage that come with Hasten bring the golems to the casters); WEIRD1 stays at 97-100 %.
2. **Gifts of temporary HP and what holds or charms** (parser). (a) "The giant or one creature of its choice … gains 16 (2d10 + 5) Temporary Hit
   Points and has Advantage on attack rolls until the start of the giant's next turn" (War Cry) and "targets itself or one creature … gains 10 (3d6)
   Temporary Hit Points, and its AC increases by 2" (Shimmering Shield) were heals for an ally under half HP within 5 ft, riders lost: the giant
   alone never used it and the unicorn hardly ever. Now `readHeal` reads "X or one creature" as itself or an ally (condition 'default':
   `healNeeded` asks that it has no temporary HP, so `v2PoolFor` keeps an unhurt one), the range from "within N feet" or 60 ft for "can see or
   hear it", and the rider as `ext.withBuff` (a round of Advantage or +AC, added by `doActionInner` beside the temporary HP; priced by
   `v2WithBuff` = `effectValue` × `w.buff`). (b) "one creature within 30 feet that is Charmed or Grappled by the aboleth" (Consume Memories) was
   read as a Charmed rider on anyone in 30 ft, so every Multiattack incapacitated someone. It is a target rule now: `ext.targetIf`
   'heldOrCharmed' / 'charmed' (`charmedBy`, `grappledBy`; `v2PoolFor` and `doActionInner`). (c) "If the aboleth has at least one creature
   Charmed or Grappled, it uses Consume Memories and regains 5 (1d10) Hit Points" (Psychic Drain) was a 1d10 heal for an ally; the reference
   reader takes it as a copy of Consume Memories (only when that action has the matching target rule) with `ext.selfHeal` (`doAction` heals after
   it; `v2Value` adds the HP as a heal on itself). Harness `'^WEIRD2'` (frost giants / unicorns / an aboleth, 100 runs vs main): War Cry 0.9-1.1 →
   3.2-3.7 a day, Shimmering Shield 0.0-0.1 → 0.7-1.3, Psychic Drain 0 → 5-7; party win 99-100 → 93-95 %.
3. **A reaction as a foe starts its turn** ("Trigger: A creature the devil can see starts its turn within 30 feet of the devil and can see the
   devil. Response—Wisdom Saving Throw … Failure: Frightened until the end of its turn. Success: immune to this devil's Unnerving Gaze for 24
   hours", Chain Devil). It was a save action in the reaction slot with nothing to fire it. Now `readTrigger` reads "starts its turn" (`on:
   'turnStart'`), the reader gives such a save reaction `ext.trig` and `ext.saveImmune`, `lastsIn` reads "until the end of its turn" (`ext.lasts:
   'endTurn'`: the turn it is in when it is the target's own, else its next; the "Success: … for 24 hours" sentence no longer sets how long a
   failure lasts), `turn` (`encounter.js`) offers every foe's `trigStrike` as a creature's turn starts, and `trigStrike` takes a save reaction
   then (both must see each other; one that saved is in the holder's `saveImm`). No AI choice: like the other own-trigger reactions it fires
   when it can. Harness `'^WEIRD3'` (a chain devil / two chain devils, 200 runs vs main): gazes a day 0 → 8.1-10.8, Frightened 0 → 4.2-5.8;
   party win 98.0-99.5 → 99.5-100 % (noise), rounds +0.3-0.4, damage taken +4-6. Play hashes did not move.
4. **A long push and Prone** ("pushed up to 40 feet straight away from the dragon and has the Prone condition", Repulsion Breath). `v2PushValue`
   priced any push that takes a melee creature out of reach as half its DPR (a turn's walk back), so 40 ft and Prone was worth what a 10-ft
   shove is. Now it counts the target's turns: Prone costs half its speed to stand, and when what is left cannot bring it back into reach, the
   turn is a Dash and its whole DPR is lost (× `w.pushTurns`, 1), each further such turn too up to `w.pushTurnsMax` (2); a push it walks back
   from keeps × `pushAway`. With a speed of 30 a 40-60 ft push is one turn lost. Harness `'^WEIRD4'` (three bronze wyrmlings / a young bronze
   dragon, 200 runs vs main): Repulsion Breath stays rare (0.01-0.04 caught a day, both): two Rends and the breath (about 44) still lose to three
   Rends (about 51) against a fighter that saves on a Strength of +5 about half the time, which is the right reading; win, rounds and damage the
   same. Play hashes did not move.
5. **Power Word Kill and Divine Word** (the Lich hardly cast Power Word Kill, most of all in learn). `v2Control` priced a drop under the HP
   line as HP + DPR × `killRounds` + 5, with no threat factor and no `w.kill`, while `v2Value` prices a damage option that drops the same
   creature as HP × (1 + DPR / `dprScale`) × `w.damage` + the kill term; and it reported `pKill` 0, so the turn's "finish" reading never saw it.
   Now the drop (and Divine Word's 'die' tier) is priced in `v2Value`'s currency, the dice above the line as damage (capped and × threat), and
   `v2Value` reports `pKill` 1 and 'finish' when what u's side knows of its HP is at or under the line. A sure drop of a level-5 rogue went from
   77 to 119 against 143 for three Eldritch Bursts (pKill 0.94, no slot): the burst still wins when it nearly surely drops it. Harness `'^WEIRD5'`
   (Fighter, Barbarian, Cleric, Wizard vs a Lich with 110 HP and half damage, 200 runs vs main): Power Word Kill drops a day open 0.51 → 0.92,
   learn 0.07 → 0.45, blind 0.00 → 0.01 (blind's size prior puts them over 100 HP); party win open 10.0 → 5.0, learn 19.0 → 13.0, blind 16.5 →
   16.0 (a stronger lich). Play hashes did not move.

Full AI table (200 runs, vs the table of "AI pass across the tiers", same main tree): 1770 rows, 1711 identical, 9 beyond 2 SE. Monsters
stronger: REACH2 (three aboleths; Psychic Drain as the text says, a legendary drain on held heroes after every turn: 74 → 19.5 open), L20A
and L20C (the Lich's Power Word Kill on level-20 casters). Weaker: the cunning-tier half-damage Lich in open mode (party 4.5 → 17.5): it now
kills the raging Barbarian on round 1 rather than spreading Chain Lightning over four, and its 20-ft Disrupt Life then finds fewer targets;
the boss-tier lich gets stronger on the same row (7.0 → 3.0). Time per day about +1 %. Left: Frightful Presence and Fear users, Ghost
Possession and Parry are still rare; blind never sees level-5 heroes under 100 HP.

### How a new odd mechanic gets in

Nothing above is keyed on a monster's name: each one is a reading of wording, a general field, one rule and one AI term, so the next
statblock that says the same thing in its own words is played and priced with no new code. The made-up Gloomfang Warlord and Mindleech
(`tests/statblocks/oddities-homebrew.txt`, `mindleech-homebrew.txt`; `TEST_PART=gaps`) carry all five and are the check of it.

| Wording (any creature) | Reader | Field | Rule | AI |
|---|---|---|---|---|
| "…if it used X this turn", "only if / only after / unless it used X this turn" (any entry or a Multiattack alternative) | `readMultiattack` alts; the per-entry `usedM` read in `parseOne` | `ext.req: [{ used: X }]` (trait word `used`) | `spend` records `u.usedAt`, `usable` reads it | `v2Turn` weighs the turn with each gate (`u.usedGates`) taken first: the bonus move's own action (Hasten), or any bonus action on itself (`tp.preBonus`, taken by `turn` before the action), at its own worth less its pacing and `w.bonusMoveCost` |
| the gate itself, when its own effect is not read | `parseOne` keeps it (a self action with no effect) when another entry names it in "used X this turn"; "has Advantage on attack rolls until …" is a self buff | `type: 'buff'`, `target: 'self'` | | as above |
| "X or one creature … gains N Temporary Hit Points and has Advantage / its AC increases" | `readHeal` | `tempHP`, condition 'default', range, `ext.withBuff` | `doActionInner` | `v2AllyValue`/`v2SelfValue` + `v2WithBuff` |
| "one creature … that is Charmed or Grappled by the X"; "If the X has … Grappled, it uses Y and regains N HP" | `readSaveEffect` (`byHolder`), `refs` | `ext.targetIf`, `ext.selfHeal` | `doActionInner`, `doAction` | `v2PoolFor`, `v2Value` |
| "Trigger: A creature … starts its turn within N feet" (a save or an attack reaction); "until the end of its turn"; "Success: immune to this X's Y" | `readTrigger`, `lastsIn` | `ext.trig.on: 'turnStart'`, `ext.lasts: 'endTurn'`, `ext.saveImmune` | `turn` → `trigFoes` → `trigStrike` | fires when it can, like every own-trigger reaction |
| "pushed up to N feet … and has the Prone condition" | `readSaveEffect` | `ext.onHit.push`, `ext.prone` | `pushOn` | `v2PushValue` counts the turns it cannot stand, walk back and swing (`w.pushTurns`) |
| "If the target has N Hit Points or fewer, it dies / has the Stunned condition. Otherwise, it takes …" (no save) | `readHpGate` | `ext.hpGate` | `hpGateHit` | `v2Control` as a sure drop in `v2Value`'s currency, pKill 1 |

To add the next one: (1) write a made-up statblock that says it in plain 2024 wording and a test that it parses into a general field;
(2) if no field says it, add one (or a trait word, `docs/custom-mechanics.md`), never a name check; (3) give the rule one place in the
engine; (4) price it as a term in `v2Value`'s one currency (damage × threat, a drop as HP × threat + the kill term, control as rounds of
the foe's DPR), with its weight in `AI_BASE`; (5) check the AI picks it on a hand-set board, and measure a harness row before and after.

## Party AI audit (December 2026; report in runs/party-ai/REPORT.md)

An audit of how the party plays its kit, measured on the built-in roster and Zaki's party (learn, 5 parties × 5 days), the D/RC/E
rows and the party-side scenarios. What it found, and what was tried:

- **Kit use is sound.** Almost every party turn acts; "dodge-only" turns are a burrowing dragon (the party readies) or a foe out of
  reach. Low-use options have their reason: Hex and Armor of Agathys lose the Warlock's two pact slots to Fireball, Bless and Shield of
  Faith lose slots to smites and heals (a longer buff horizon, `w.buffRounds` 4 for the party, won nothing: 71.6 → 70.9 % of fights),
  Hide needs concealment, Druid Healing Word is beaten by the Cleric's heals, Luminous Arrow is skipped only when Starry Form ended.
- **Focus fire, heals, concentration.** A round where three or more foes are hit and none drops is 2-6 % of rounds; healers leave a
  downed ally mostly for distance (touch heals) or the 2024 one-slot-a-turn rule; concentration swaps are rare and sensible.
- **Slot pacing.** Casters that lose a fight die holding about 7.5 slot levels, but pricing last-fight slots at 0 changed neither use
  nor wins: they drop before they can cast, it is not hoarding. The last-fight clamp's two numbers were written in the code; they are
  now `pacing.lastCap` (0.5) and `pacing.lastRound` (3) (no change in play, hashes identical).
- **Knowledge is not the lever.** Giving the party the truth about its foes (the ablation hook, every `k*` group) gains +1.1 points
  over 104 rows, mostly in D2/RC5b/D5/RC7, and most of it from things learn cannot know yet (a caster's spells before it casts). Learn
  underreads melee monsters' damage (a Wight at 9 for a sheet 22, an Ogre falling from 13 to 7 as its misses pile up), but reading
  the threat estimate instead (`kDpr` from `threatAt`, as the prior or alone) won +0.19 and −0.19: within noise. Left as it is.
- **Long range (not shipped).** The engine has no long range for thrown weapons and bows. A prototype (long range from the weapon,
  Disadvantage past the normal one, in `attackRoll` and `hitChance`) moved the party +2.8 points over 104 rows, but split by side all
  of it came from the monsters: given long range, Ogres and Gladiators stand back and throw at Disadvantage instead of closing to melee
  (monsters only +3.2, party only 0.0). The rule is right and stays a gap (`noLongRangeDisadvantage` still reads "never shoots at long
  range"); it waits for a monster-side term that prices closing the distance for next turn's better attack, without which adding it makes
  monsters play worse. Done: "Long range and the next turn's attack" below.

## Long range and the next turn's attack (December 2026; report in runs/monster-range/REPORT.md)

The rule the party AI audit left out, and the AI it waited for. Why the prototype made monsters worse: `v2TurnInner`'s progress
(`need`) measures the distance to a square from which some attack can be used, with each attack's `_range`. Given long range, a
javelin's `_range` became 120 ft, so every square within 120 ft read as "in reach": progress fell to 0 there and an Ogre took the
Disadvantage throw from where it stood instead of walking on to its club. The planning roll was also read from where the creature
stands, not from the square it would throw from, so a closer square showed no better throw. Two causes, not a missing veto.

Rules (not AI):
1. **Reading it.** `rangeOf` (`parser/entries.js`) keeps the long range of "range 30/120 ft."; `readAttack` writes `ext.longRange` on any
   attack that prints one (a thrown weapon's melee swing carries it too, and never uses it: below). A ranged routine (`comboAction`,
   "Multiattack (… thrown)") takes the shortest long range of its parts when every part has one. Character sheets: the 2024 PHB weapon
   table (`LONG_RANGE` in `sheet-reader.js`: thrown 20/60, javelin and sling 30/120, bows and crossbows ×4, musket 40/120, pistol 30/90),
   or the "X/Y" the sheet prints. The built-in party's bows, crossbows and thrown weapons the same (`tools/build-party.js`, party v29).
2. **Playing it.** `makeUnit` gives an attack with `ext.longRange` beyond a normal range over 10 ft (an attack roll, not a save, not a
   melee swing: `ext.melee` or a reach of 10 ft or less never has one) `_range` = the long range and `_near` = the normal one. `attackRoll`
   gives Disadvantage past `_near`; `hitChance` the same, from the square `mod.at` puts it on, or as `mod.far` says (true/false) when given.
   An attack with no `ext.longRange` (older saved creatures, spells) plays as before: its range is its only range.
3. **Sharpshooter.** The trait word `noLongRangeDisadvantage` (was inert) now works: `tDo` sets it for the swing (`tSwing().noLong`,
   `attackRoll`), `makeUnit` marks a creature that has the word in any trait `u.farShot` for the estimates (`hitChance`; its other conditions
   are not read there). The sheet reader's Sharpshooter (2014 and 2024) adds the word to its trait; on a statblock the pattern `long-shots`
   (`parser/patterns.js`) reads "its attacks don't have Disadvantage at long range" wherever it is written into the same trait (one named
   action: the aimed-action pattern, as before). `attackRoll` returns `far` and the attack event carries `far: true` (the event's text is
   unchanged; the harness counts throws past the normal range with it).

AI (`ai-v2-turn.js`, `ai-v2.js`):
4. **Progress counts the normal range.** `need` reads each attack's `_near` when it has one: the distance to a square from which an attack
   can be made without the long-range penalty. For everyone without long range this is the old number, so it moves nothing by itself.
5. **The throw from the square.** `offAt` multiplies an attack's value by `farRatio` (its hit chance at the band of the square it is made
   from over the band where it stands, like `posRatio`): a throw from a closer square inside the normal range is worth its full roll.
6. **Next turn's attack (`w.setup`).** A square that brings a better attack within next turn's move is worth it now: `next(x, y)` is the
   best attack with a long range (its value as `offense` reads it, at the normal range) it could make next turn from that square after a
   full move, × its long-range ratio when only the long band is reached then, 0 when nothing is; the term is `w.setup` × (`next(x, y)` −
   `next` where it stands), added to the square's progress (so act, Dodge, Ready and Hide options all see it). It measures the turn after
   this one, so it is a share (`w.setup` < 1) of one attack. Only attacks with a long range count (all of them with `w.setupAny`): the
   approach to a melee swing or any one-band attack is what progress already prices. The first version counted every attack once a creature
   had a long range anywhere, so a Fighter with a crossbow or a Paladin with javelins was pulled toward melee twice (progress and setup):
   the default party against three aboleths (REACH2) fell from 23 to 10 percent, and back to 24 with the party's `w.setup` at 0. Tiers: smarter monsters plan further (cunning and boss at the
   base 0.5, animal 0.35 and mindless 0.25: they still close, through progress, they just weigh the better attack next turn less).
7. **Danger knows the band.** `v2Danger` (open mode, where it reads the foes' actual attacks) reads a long-range attack's damage at its
   normal range and prices a square it can only reach at long range after its move at the Disadvantage ratio, so a square at 100 ft from a
   javelin thrower is not as dangerous as one at 30. (Read from where both stand, a far javelin lost to the club and the throw's reach was not
   counted at all.) Learn and blind: `kReach` is what was seen to reach (a throw's long range), the new accessor `kNear` (`knowledge.js`,
   `u.seenNear`, the kind's `near`) its normal range; past move + `kNear` the share is the blind hit chance (two hits needed for one).
   A foe's Sharpshooter is not known there (no accessor reads `farShot`): it is priced like any thrower.
8. **One read for a whole turn.** Planning reads every attack at its normal range (`nearRead`: `v2TurnInner` wraps `v2TurnRead`; `longDis`
   is false unless a square or `mod.far` says otherwise), and the band is put back once, by `farRatio` for the square the attack is made from
   (and the bonus action's twin). Read from where it stands instead, a far throw's flat target premiums (focus, wounded, healer, caster) were
   not scaled by its Disadvantage while the hit itself was, so a Disadvantage throw at the druid beat a club at the fighter. `v2Aim` and
   `v2Repick` (re-aim after moving) read the same way × `farMul` for where it now stands.

Harness: `node tests/ai-compare.js 200 '^LONG'` (arms `on`, `off` = `w.setup` 0, `hi` = 1, every profile; metrics farF/shotF/melF/farP:
the foes' throws past the normal range, their ranged and melee attacks, the party's throws past the normal range). The made-up monsters are
`tests/statblocks/longrange-{hurler,archer,raider,stalker}-homebrew.txt` (a hurler with a club and a 30/120 stone, an archer 80/320, a javelin raider, a Sharpshooter
stalker 150/600), tests in `tests/suite-longrange.js` (part `gaps`). At 200 runs, with the term counting only long-range attacks, `w.setup`
0, 0.5 and 1 win alike (LONG1 open 69.5 / 70 / 68, LONG3 19.5 / 20 / 20); 0 throws a little more past the normal range (LONG3 3.4 a day
against 3.2, LONG5 2.2 against 2.0). (The first version, counting every attack, read LONG1 64 → 72 with it on, the over-pull of item 6.)
Far throws are a small share of all throws (2-3 a day of 10-60): the normal-range read (4, 5, 8) does most.

Measured on the AI table against main (runs/monster-range, 1816 rows at 200 runs): 17 rows worse for the party beyond 2 SE, every one a
fight where the monsters gained range (Pasquale's pistol 30/90, sunlit kobolds' slings and the Wight's longbow, the lava cavern's bugbears and
hill giant): split by side (only the monsters' long ranges kept), the drop is all theirs. 7 better, all with Ogres, and mixed: three Ogres with
goblins lose a little more with long javelins (party 92 → 96.5 percent), six Ogres with Thorns win more (20 → 16), and a hand-set fight of four
Ogres against four heroes doubles the damage they deal. Valuing every Disadvantage throw at 0 does not move those rows, so the far throws are
not the cause. Runtime: the new engine on main's data plays at main's speed; the 10-13 percent more for the play hashes is the data (bows and
thrown weapons reach four times as far, so a square has more targets to weigh). The report: runs/monster-range/REPORT.md.

## Violana Minuzzi: held attacks, per-attack choices, free moves (December 2026; report in runs/violana/REPORT.md)

Violana (`tests/statblocks/violana.txt`) brings eleven mechanics the reader dropped or misread. Each one is a reading of wording into a general
field, one rule and one AI term (as "How a new odd mechanic gets in"); none is keyed on her name. The made-up Thornwick Ashbough
(`tests/statblocks/thornwick.txt`) says the same things in other words and numbers and is the check. Vocabulary: `docs/custom-mechanics.md` K.
Tests: `tests/suite-violana.js` (part `custom`), `tests/smoke.js` (both validate into the day file); harness `node tests/ai-compare.js 200 '^VIO'`.
Weights: `AI_BASE.held` (`ai-v2-data.js`); the terms are in `ai-v2-mech.js` (`v2SwingWorth`/`v2SwingPick`, `v2HoldCount`/`v2HoldPlan`/`v2HeldFire`,
`v2HeldShots`, `v2ShiftPick`, `v2CoinAfter`, `v2HeldThreat`, `v2CloseRatio`).

| Wording (any creature) | Reader | Field | Rule | AI |
|---|---|---|---|---|
| "Once per turn, when X hits a creature with W that is at least A feet and no more than B feet away from X, …" | `weapon-rider-once` (the name stops before "that is …") | trait conditions `beyond: A`, `within: B` | `tCond` | `tExpected` reads the band from where it shoots |
| "When X uses Multiattack, X can hold any number of its W attacks instead of making them. Until the start of its next turn, immediately after a creature X can see within N feet of X moves, makes an attack, casts a spell or uses an object, X can make one held attack against that creature, with advantage. If the target is at least F feet away, a held attack that hits deals an extra D damage. Making a held attack doesn't use its reaction. A creature that has taken the Dodge action doesn't trigger a held attack, …" | `held-attacks` (trait) | routine `ext.heldShot = { weapon, within, on: [move, attack, spell, object], adv, far: { ft, dice, type }, react: false, noDodge: true, sees: true, max, lasts: 'startNext' }` plus the weapon's numbers (not `ext.hold`: that word is a lasting spell's rounds) | `resolveSwings` holds the AI's count (`heldSet`, `u.held`); `heldTrig` after a walk (`moveAlong` → `moveEnded`), an attack roll (`attackOnce`), a spell or an item's use (`doAction`); `heldShot`; lost at the start of its turn (`heldLost`). A turn with nobody in range is the v2 mode `hold` (the whole routine held) | `v2HoldCount` (each swing: held worth × `trigP` × `trigDecay`^j against a swing now), `v2HoldPlan` (the `hold` option from a square), `v2HeldFire` (shoot this trigger or keep it for a better one, `keep`); the other side: `v2HeldThreat` in `v2Danger`'s aura list (open: real; learn: once seen fired; blind: none) |
| "X makes four attacks with W. X can replace any of them with V" | `readMultiattack` (`replace any of them with`) | routine `ext.swingAlt: [V]` | `resolveSwings` → `swingChoice`: each swing is W (with its option) or V at a creature in V's reach | `v2SwingPick` (`v2SwingWorth`: the swing worth most at that moment; a ranged swing in melee × `v2CloseRatio`; V's no-OA rider × `held.noOA`) |
| "X chooses a bolt for each attack: - Hobble. … - Vein. …" (any noun: "an arrow for each attack") | `readAttack` (`pickOptions`) | attack `ext.pick: [{ name, onHit, critOn, extra }]` | `swingChoice` applies the chosen option to that swing (held and coin swings too) | `v2SwingWorth`: each option's worth on that target |
| "The target's speed is reduced by N feet until the end of its next turn. This reduction stacks, to a maximum of M feet." | `movementEffect` | `onHit: { slow: N, slowCap: M, slowLasts: 'endNext' }` | `onHitEffects` (one stacking buff per source, `slowcap:<uid>`) | `v2SwingWorth`: the chance the slow keeps a melee foe out of reach (its need after u moves `held.slowRun` of its speed, against its speed less the slow, a Dash doubling both) × a round of its DPR × `held.slow` |
| "The attack scores a critical hit on a roll of 19 or 20." ("18, 19 or 20", "18–20") | `critRange` (an option's text and a plain attack's) | `ext.critOn: 19` | `attackRoll` (`critOf`: the lower of the creature's and the swing's) | `v2SwingWorth`: the extra crit chance × the dice × `held.crit` |
| "… and the target can't make opportunity attacks against X until the start of its next turn" | `readAttack` | `onHit: { noOAvs: true }` | `t.noOAvs[u.uid]` until the start of t's turn (`oaBarred`); `moveAlongSteps`, `settleAltitude` and the step-back skip it | `v2Danger`'s `oaFoes`, `oaNear` and the step-back's `reachFoes` skip it |
| "Once per round, when a creature ends its move within N feet of X, X can move up to M feet without provoking opportunity attacks. X can't do this if its speed is 0." | `pull-back` (trait) | trait `{ when: 'moveEnds', if: [{ within: N }], once: 'round', do: [{ shift: { ft: M } }] }` | `moveAlong` → `moveEnded` → `traitRun('moveEnds')` → `freeShift` (a stay releases the once) | `v2ShiftPick` (the square of its reach whose danger and best attack from there weigh best; `shiftRisk`, `shiftOff`, `shiftMargin`) |
| "When a creature X can see hits X with an attack, X halves the attack's damage against X, then moves up to N feet without provoking opportunity attacks." | reaction reader (halves) | reaction `buff.damageTakenMultiplier: 0.5`, `ext.react = { roll: true, sees: true, shift: N }` | `damage` (the cut, `seesCr`), then `attackOnce` → `freeShift` once the hit is over; a routine re-aims a swing whose target left its range or sight | `v2ReactOk` (a limited use on a hit worth it), `v2ShiftPick` |
| "X calls heads or tails and flips its coin. - X calls H (heads), and takes it now. If the coin lands heads, X immediately makes one W attack with advantage. If it lands tails, X has disadvantage on attack rolls until the end of this turn. - X calls T (tails), and waits for it. If the coin lands tails, each held attack … deals an extra D damage on a hit. If it lands heads, its held attacks have disadvantage instead of advantage until the start of its next turn." | `readCoin` (calls) | one action per call, `ext.coin = { p, call, heads, tails, after }`; outcomes `attack: { weapon, adv }`, `buff` with `all: true`, `held: { dice, type }` / `held: { dis: true }` | `coinFlip`, `coinAttack`; `turn` takes an `after` coin once the action is done | `v2CoinAfter` per outcome: an attack's worth (its Advantage), Disadvantage on what is left of the turn (nothing), the held shots it adds to or spoils (× `trigP`); × `held.coinAfter` |
| "X takes the Dash or Disengage action." (bonus) | `bonus-move` (a name with "o" no longer splits the next entry into it: `SMALL` has Italian/Spanish/French joiners) | `bonusMove`, `bonusDisengage` | as before | as before |

### Rules as read (ambiguities, the most natural 5e reading)
- A held attack is one swing of the weapon it holds, made out of turn; "a creature … moves" fires once after each walk it makes (not a push,
  a teleport or a step of a walk), "makes an attack" once after each attack roll, "casts a spell" after the spell, "uses an object" after an
  item's action (a potion, a wand, a scroll: `ext.item`). The wording lets any creature set it off; on the War Table only a foe does
  (she would never shoot an ally). A trigger she passes up (`v2HeldFire`) keeps the held swing for a later one.
- With advantage unless something cancels it (a hostile creature within 5 ft of a ranged shooter: Disadvantage, so a plain roll).
- Held Shot's +2d6 and Croce's +2d6 both add; Sweet Spot's once-per-turn counts each creature's turn (a held shot on another turn can add it).
- Pull Back answers any creature (an ally too: she moves only when a square beats her own, `v2ShiftPick`); it is not a reaction. Give's move happens after the halved
  damage lands (none if it drops her).
- Testa's tails ("disadvantage on attack rolls until the end of this turn") costs nothing when taken after her action, so she flips it
  after attacking; that is the rules' reading and the AI's.
- First Stake: the coin is always on her person (no disarm on the War Table).

### Results (200 seeded days a row; `runs/violana/vio/`)
Violana and two Toughs against the first three of Zaki's party (VIOH; the full party wins every VIO day). Party win, lower is a stronger Violana:

| mode | as written | terms off | plain | mindless | animal |
|---|---|---|---|---|---|
| open | 23.0 ± 3.0 | 20.0 ± 2.8 | 80.5 ± 2.8 | 33.0 ± 3.3 | 24.0 ± 3.0 |
| learn | 3.5 ± 1.3 | 5.5 ± 1.6 | 43.5 ± 3.5 | 11.0 ± 2.2 | 4.5 ± 1.5 |
| blind | 0.5 ± 0.5 | 1.0 ± 0.7 | 42.0 ± 3.5 | 4.0 ± 1.4 | 1.5 ± 0.9 |

- The kit is most of her strength (plain: 80 / 44 / 42). Her own terms (terms off: nothing held, bolts and swaps by damage alone) are within noise
  of the full AI in every mode: the held shots, bolts and swaps it adds are real but small next to Give, Pull Back and Strafe, which play the same.
- Holding depends on what the party knows: in open the party sees the hold and steps out of range (`v2HeldThreat`), so she holds about once in
  five fights (`held.trigKnown`); in blind she holds three to four times a fight and fires most of what she holds.
- Bolts: Vein on foes that can't reach her anyway, Hobble only where 10 ft keeps a melee foe from closing (the first version priced a slow as a
  share of speed and shot Hobble three times in four; measured as no better and replaced by the chance it denies a round of damage).
- Pistol Whip shows rarely in fights: Strafe's Disengage and Pull Back keep her out of reach before she shoots. `tests/suite-violana.js` checks the
  swap when she is pinned.
- Other creatures' play is unchanged: every hook is behind a per-fight flag (`heldN`, `moveN`, `shiftN`, a held or coin action), and the play
  hashes (open, learn, blind, no morning buffs) match main.

## Fanmade statblocks (December 2026; report in runs/fanmade-stress/REPORT.md)
1,108 homebrew statblocks from public pages were run through the reader; what broke was fixed by wording, never by monster name. No AI weight moved
and the play hashes match main.
- Layout: `sectionOf` knows headings in other words, `markNames`/`dropMarks` (`parser/text.js`) keep a name set in bold or italics as a name and take off
  HTML, Homebrewery and 5etools markup. Rules with no name before the first feature are said in the notes.
- Wording: `plainWords` (`parser/entries.js`) puts short hand ("DC 17 DEX save", "+13 to hit, 4d10 psychic damage") into the wording the readers know. Usage
  limits, spell list labels, dice with no average, grabs with no escape DC and several conditions at once are read.
- Save damage on a hit is counted once: `readAttack` takes what the save deals out of the hit's own dice and adds it at the rate it lands (0.55, or 0.75 with
  half on a success). Before, it was counted in full and then again. Of the official monsters only the Pit Fiend's Bite moves.
- A save on a hit that no reader could use is noted, never dropped in silence.
- New `ext` words: `magicWeapon` (its weapon attacks are magical), `noShape` (Immutable Form), `evasion: 'all'` (Avoidance: any save for half), `onHit.pull`/
  `pullSave`, `onHit.drainSave`, `grapple.save` (the hit alone does not hold), `grapple.cond` (`{ name, dc, ab }`: a condition that lasts as long as the grip).
- Not played, and said so in the notes (Limited Magic Immunity, Leadership and Turn Resistance have been since: the section of that name; Freedom of Movement, damage absorption, Rampage, confusion and stopped healing since round 2, below).

## Fanmade character sheets (December 2026; report in runs/fanmade-stress/REPORT.md)
- `fromRoll20` reads a Roll20 character export (`roll20Rows` finds its attributes, whichever wrapper they sit in).
- `plainSheet` runs before `fromText`: front matter, forum tags, HTML and markdown come off; a table becomes "Label: value" lines or "a | b" rows.
- `fromText`: a caption is never the name (`SHEET_CAPTION`); class and level lines come first, then Hit Dice, then the proficiency bonus (with a note); saves
  from a section, a table column or beside a score; attacks typed one a line. A weapon with no attack bonus is worked out from the scores, with a note.
- A subclass's `auto` feature needs that subclass: a sheet that names no features no longer gets Combat Superiority or Arcane Ward from its class alone.
- Limits: printed PDFs whose values sit apart from their captions, sheets not in English, and homebrew classes (the class's own features are missing, with a note).

## Character sheet check (December 2026; report in runs/sheet-check/REPORT.md)
Every sheet we have (Zaki's, the 62 in `tests/sheets`, the 163 fanmade ones in `runs/fanmade-stress/`) compared with what the reader made of it, numbers by hand.
What was misread or left out was fixed by wording, each with a made-up sheet in `tests/suite-sheet-check.js` (`TEST_PART=gaps`). No engine change.
- Scores: the first number after the label wins unless a later one is a consistent pair ("17 (+3)"); a save list under a "Saves" heading, a header row of labels and an
  aside are not scores; "17 (+2)Dex" (score first); a PDF whose fields hold the modifier under the label and the score under "STRmod" (`swapped`).
- Classes: "Fighter - Guardian 11", "- Archetype - Eldritch Knight", a subclass word only on its own line. Extra Attack for Battle Smiths and Armorers (their class's level 5) and any sheet that lists it.
- Spells: names cut short or with their wizard ("Hideous Laughter"), names no book of ours has (a note lists them), lines led by their level ("1 - Magic Missile, Shield"), a Spellbook beside a
  Prepared list (only the prepared ones play), "(+ false life, ray of sickness)" adds spells, "#Bless" and ". Sleep" marks, a spell attack's bonus from its own row
  ("Eldritch Blast: +5/+0") or a PDF's `spellAtkBonus0`, a form field's own number is not the spell DC.
- Attacks: a thrown weapon's printed range on its row or in its name ("Javelin of Lightning(30/120)", "Dagger-ranged … 20/60") is its throw, "Dagger Thrown" given 5 ft gets the
  weapon's range, a second damage type ("2d6+5+2d6 fire" → `mix`), forum tables whose cells stack one weapon a line, a damage modifier column.
- Features: a "Feats:/Features:" line split at commas outside brackets, a description after the name dropped, a short bracket kept as the choice ("Resilient (Constitution)");
  "Defensive" is the Defense style; D&D Beyond and Foundry feats reach the class rules (`ent` reads `f.traits`/`f.feats`: Lucky, Healing Hands); Open Hand Technique is built after
  Flurry of Blows (`phase: 'spells'`); Remarkable Athlete gives Advantage on Initiative; features left out say why.
- Forum layout: a titled `[sblock=X]` stays as "Spoiler: X", a heading (its gear is not a spell list) and never the name; "HP-21".
- Any other JSON: `jsonText` writes it out as labelled text for `fromText`; it is read only when it gives a class, the scores, HP and AC (a note says to check), else refused as before.
- Still left: sheets not in English (Italian "Forza", "Punti Ferita"), templates whose values are placeholders (`[[HP]]`), the official pregen PDFs whose text comes out without its layout.

## Limited Magic Immunity, Turn Resistance, Leadership (December 2026)
Three mechanics fanmade statblocks use a lot, read by wording from any creature. Every hook is behind the creature's own field, so nobody else's play moves.

**Limited Magic Immunity**: `ext.spellWard = { level, atkDis }` → `u.spellWard`.
- `level`: the highest spell level that does nothing to it (0: cantrips only). `atkDis`: spell attack rolls against it have Disadvantage. The "advantage
  on saves against all other spells" half is Magic Resistance's passive buff (`vsMagic`).
- Rule: `spellWarded(u, a, t, lvl)` (`board.js`): the level is the one the spell is cast at (`spellLevelOf`), so an upcast gets through. "Unless it wishes to
  be": its own side's heals and buffs work, nothing else does. Read where the Globe of Invulnerability is (`doAction`, `zoneHit`, `v2Value`), and by
  smites, Hunter's Mark and Hex, and Counterspell (cast on the creature: too low a slot does not reach it). A weapon cantrip (True Strike, Booming
  Blade) is still a weapon's hit, and goes through. Not modelled: walking through a spell's difficult ground or fog as if it were not there.
- AI: `kSpellWard(u, t)`: open reads the sheet; learn and blind know the highest level they have seen shrugged off (`t.wardSeen`). A creature the
  spell is known to do nothing to is not one of its targets (`v2PoolFor`, as one that is already affected is not: worth 0 there, it still won on the small
  bonuses for staying with a target); an area still counts whoever else it catches, and is worth 0 on it.
- A ray or dart aimed at it is lost (`resolveSwings`), and a spell whose only target shrugs it off is spent (`doAction`). Before that check the swings looked for a
  target again and hit the same creature; the Globe of Invulnerability had the same hole and is closed by the same two lines.
- The built-in Sorcerer's Quickened Fire Bolt is a plain attack, so it is known as a cantrip by its name (`wardLevel`).

**Turn Resistance, Turn Immunity, their auras**: `ext.turnWard = [{ immune | adv: true, within }]` → `u.turnWard`; `within` 0 is the creature alone, more covers
undead on its side that close (itself too).
- What turns undead is known by name, "Turn Undead" / "Turn the Unholy" (`turnEffect`, `base.js`), so saved days and pasted priests work as they are.
- Rule: `turnWardOn(t)` gives 'immune', 'adv' or null; immune creatures leave the action's targets (`doAction`), Advantage is in `saveRoll` and `saveAdvantage`.
- AI: `kTurnImmune` (open: the rule; else once seen, `t.turnSeen`) makes the turn worth 0 on it; the Advantage is in `kAdv` (open mode).

**Leadership**: `ext.lead = { dice, within }` on an action (a minute, limited uses) or on the creature (always on: `u.lead`).
- Rule: `leadOf(o)` (`traits.js`) is the best die a leader on o's side gives it: within range, able to act, and the leader sees it. One die at a time (the
  best, never two). The leader does not lead itself ("a creature that it can see within 30 feet of it"). The die is added to attack rolls and saves
  (`attackRoll`, `saveRoll`). An Incapacitated or downed leader's minute is over (`leadEnd`). Hearing and understanding are taken as given.
- `this.leadN` (per fight: somebody here can lead) gates it.
- AI, estimates: `leadAvg(o, obs)` is in `hitChance` and `kSave` for whoever has the die; a foe's leader counts in open mode or once heard (`h.leadHeard`).
- AI, using it: `v2LeadValue`, in the one currency. For each other creature on its side: its damage a round × (the die's average ÷ 20 ÷ `react.hitP`, what
  +N adds to a typical hit chance, + `lead.save` × the average ÷ 20 × the share of foes that cast) × the rounds left (at most `lead.rounds`) ×
  `lead.near` when it is out of range but a move away, 0 further off; less the die it already has; × `lead.value`. So alone, or with the fight nearly
  over, it is worth nothing and the leader attacks.

**Reading them** (`js/parser/traits.js` `spellWardLevel`, `turnWards`; the `leadership` pattern in `patterns.js`): by what the text says, whatever the trait is called.
A ward in a sentence that opens with a condition ("While in dim light…") is left unread; "Turn Resistance." alone is read by its name; a Leadership with no
limited use and no "for 1 minute" is always on. Of 54 sample files with one of these wordings, 49 hold the mechanic and are read; the other five only use
the words in passing (four) or have no line the reader can split (one).

**Measured** (`node tests/ai-compare.js 200 '^LEAD'`, `'^WARD'`; 200 runs a cell, same seeds, party win ± SE; for LEAD lower is better play by the monsters):

| LEAD, a Reed Marshal with | mode | never | value × 0.5 | as it is | × 2 | always |
|---|---|---|---|---|---|---|
| A: 7 Ogres | open | 79.5 ± 2.9 | 81.5 | 82.0 ± 2.7 | 82.0 | 81.5 |
| | learn | 82.5 ± 2.7 | 77.0 | 70.0 ± 3.2 | 70.5 | 70.5 |
| | blind | 70.5 ± 3.2 | | 65.0 ± 3.4 | | |
| B: 40 Guards | open | 93.0 ± 1.8 | | 94.0 ± 1.7 | | |
| | learn | 98.5 ± 0.9 | | 93.0 ± 1.8 | | |
| C: 2 Ogres, against two | open | 88.5 ± 2.3 | 89.5 | 89.0 ± 2.2 | 84.5 | 84.5 |
| | learn | 86.5 ± 2.4 | 87.0 | 87.0 ± 2.4 | 82.5 | 82.0 |
| | blind | 75.0 ± 3.1 | | 75.5 ± 3.0 | | |
| D: 3 Hill Giants | open | 45.0 ± 3.5 | 44.0 | 41.5 ± 3.5 | 43.0 | 42.0 |
| | learn | 48.5 ± 3.5 | 50.0 | 47.0 ± 3.5 | 45.0 | 45.0 |
| | blind | 34.5 ± 3.4 | | 32.0 ± 3.3 | | |
| E: 18 Hobgoblin Warriors | open | 65.5 ± 3.4 | 66.5 | 68.0 ± 3.3 | 66.5 | 65.0 |
| | learn | 68.5 ± 3.3 | 66.0 | 64.5 ± 3.4 | 67.5 | 66.5 |
| | blind | 83.5 ± 2.6 | | 82.0 ± 2.7 | | |

`lead.value` stays 1, the estimate as it stands: clearly better than never using it in A and B (learn), within noise everywhere else, and no other value beats it
beyond noise. It is used in 74-97% of the fights with a crowd of ogres or giants and in 21-41% with two ogres, where the halberd is often worth more.

| WARD, a Glass Oracle (level 2 and lower) | the party reads the ward | it does not | spells wasted a fight |
|---|---|---|---|
| open | 98.5 ± 0.9 | 92.0 ± 1.9 | 0 against 9.2 |
| learn | 99.0 ± 0.7 | 94.0 ± 1.7 | 1.7 against 10.2 |
| blind | 91.5 ± 2.0 | 63.5 ± 3.4 | 2.5 against 34.2 |

## Fanmade statblocks, round 2 (December 2026; report in runs/fanmade-round-2/REPORT.md)
The entries the first round flagged were compared with their sources one by one; the real misreads are fixed by wording, and the mechanics it only named are
played. Every engine hook is behind a field only such a creature has.

**Reading**
- 2014 degrees: "fails by 5 or more, … also paralyzed" is `ext.by5` (`byFive`); "begins to turn to stone and is restrained … repeats the save … On a failure,
  petrified" is the two-stage save (`twoStage` → `ext.thenOn`).
- The condition comes from the save's own sentence on (`effectText`): averting eyes, teleporting out of a circle and what stood before the save are not it. A
  condition named there beats the Disadvantage that comes with it.
- Two conditions with two lengths ("poisoned for 1 minute and paralyzed until the end of its next turn"): the stronger is the buff, the other is its own
  buff beside it (`ext.andCond: [{ condition, duration }]`, applied by `addBuff`).
- Damage the creature deals itself is not the target's; "If the attack hits, the target takes an extra N" is in the hit. A numbered table of results
  ("1. Red. …") plays the row whose damage is nearest the average, and the note names it.
- A mixed routine keeps what each of its swings does (`ext.swingFx: [{ n, name, riderEffect, ext }]` in swing order; `swingParts`/`swingAct` in `actions.js`,
  whose list `SWING_FX` must match `HIT_FX` in `parser/multiattack.js`): the Brown Bear's claw knocks prone, its bite does not. v2 weighs riders, grabs and
  swallows part by part.
- "Hit or Miss: each creature within 5 feet of the target …" is `ext.burst` (without `self` the target is left out). "… or be swallowed" on a hit is
  `ext.onHit.swallow` (`swallowUp`). "Multiattack 2" beside "Multiattack 1", names ending in a number or in brackets, and "Variant: …" sidebars (another
  creature's rules: named in the notes, not added) are read as what they are.
- Conditional damage: `ext.condDmg: [{ when, dice, types }]` (`condDmgOn`, `knowledge.js`): the attack roll had Advantage (`adv`, the 2024 goblins), a
  creature it holds (`held`, the Mimic), a Bloodied target (`bloodied`, the Blood Hawk), a creature type (`type`). `expected` counts it. "If it moved 20+ feet
  straight toward the target" in a hit is a charge (an `onHit` trait).
- Damage every turn: "it takes 7 (2d6) fire damage at the start of each of its turns" is `ext.riderDot: { dice, type }` on the rider or debuff (a bleed that is
  only that has a rider of its own), and `ext.grapple.dot` while a grab holds. It used to be added to the hit itself. `dotIn` (`parser/entries.js`) takes the
  words out before the hit's damage is read; `addBuff` puts it on the buff as `b.dot`, `turn` rolls it. AI: `v2DotWorth`, the chance it lands × the ticks it is
  likely to take (its repeated saves counted, `w.dotMax` at most) as damage × `round2.dot`.
- Options behind one recharge: "Breath Weapons (Recharge 5-6). The dragon uses one of the following breath weapons:" and the entries after it. They used to be read
  as separate actions at will, a breath every turn. Each option has the recharge as its frequency and `ext.shareRc: { of, rounds }`; `u.recharge` holds one state
  for all of them (`rcKey`, `base.js`), one roll at the start of the turn. "Once a gadget is used, it can't use it again until it finishes a long rest": each is
  1/day as well. With uses in place of a recharge ("3/Day … one of the following") the options share an `ext.resources` pool, as Roar's do. Bosses price a use of any of them
  by the recharge it gives up (`bossRecharge`); nothing else in the AI changes.
- A burst on a hit round the attacker ("each creature other than the X within 10 feet … saving throw or take") is `ext.burst` with `hit: true`, `from: 'self'`;
  `expected` counts it by the hit chance. "It regains hit points equal to half the damage dealt" is `ext.onHit.drain: 0.5`. "It may substitute two claw attacks for a
  tail attack" and "Alternatively, it makes four …" are routines of their own. "For 1 minute or until it takes any damage" is `ext.endsOnDamage`.
- An aura says how near: a trait with a save is one only when its text gives a distance, touch, or "starts its turn", and it does not aim itself at a creature it
  picks. "In a 10-foot radius around it / its body" goes with the creature (an emanation). "Within N miles" is the whole map.
- Whom an attack may be made against: "one prone creature", "one incapacitated creature", "one grappled or incapacitated target" are `ext.targetIf` `prone`,
  `incap`, `heldOrIncap` (beside `grappled`). `mayTake` (`actions.js`) is the rule; `v2PoolFor` reads it. A routine that does not name its attacks never fills
  itself with one; a routine that names one keeps the restriction on that swing (in `swingFx`), and the swing goes to a creature in reach that qualifies, or is lost.
- "Makes one weapon attack. On a hit, the attack deals an additional …" is its best weapon attack with that added. "Makes one bite, tail, and claw attack" is one of
  each. "Dependent on its form:" and the entries after it are options behind one recharge, with the area the first text gives.
- Not part of a hit: what happens every hour or day after it, the damage "on a critical hit", and a paragraph of lore printed under the last attack.
- "Levitate (self only)": never cast at another creature (the SRD Night Hag's Plane Shift, the Green Hag's Invisibility).
- Which kinds of creature an effect works on ("other than an elf or undead", "that is a celestial") is not checked; the creature's notes say so.
- What sets a trait off counts: harm for being hit "from behind", for touching it or at its landing point is no aura on everyone near it; such a trait is named as not modelled.
- Nothing is dropped in silence: `parseOne` ends with `sayMissed`, which looks for each entry's damage dice, save DCs and conditions in what was made of it and
  in the notes. What is in neither gets "Name: X in its text isn't modelled", an entry nothing mentions is named whole.

**Confusion** (`ext.confuse` on a save effect, a hit or the spell; 2024 rules): no bonus actions or reactions; as its turn starts a d10: 1 it walks a random
way and does nothing else, 2-6 nothing, 7-8 it stands and makes one melee attack on a random creature in reach, friend or foe, 9-10 it acts.
`confusedTurn` (`encounter.js`), on the buff as `b.confuse`; the export keeps Incapacitated. AI: Incapacitated's worth × `round2.confuse` (0.8: eight faces of ten lose the turn).

**Absorption**: `absorb` in the vocabulary takes an object too, `{ share, temp, hurts }`: a share of the damage, as temporary hit points, or on top of the
damage taken ("gains temporary hit points equal to half the damage taken").

**Freedom of Movement**: `ext.freeMove` → `u.freeMove`: difficult ground costs it nothing extra, magic can't slow it or make it Restrained, and 5 feet of its
move ends a grapple as its turn starts (`freeMoveTick`). The AI's view: magic that Restrains it is worth nothing once that is known (`kShown`), and a grab holds
it for the rounds a teleporter is held (`man.tpRounds`).

**Stopped healing**: a buff with `noHeal` (`ext.onHit.noHeal`: 'start' | 'end' | 'fight' on a hit, `ext.noHeal` on a save effect: as long as it lasts), or
an aura `ext.noHealAura = { within, spare }`; `healSave` when a save gates it. `healBlocked` (`core.js`) is asked by `heal`; an AI heal on such a creature is no
option (`healNeeded`). What stopping it is worth: `round2.noHeal` × the hit points it is missing, when its side is known to heal it (`v2NoHealWorth`).

**Reflection**: `ext.reflect.on: 'save'`: a spell attack that misses it, or a spell it saves against, is turned on the caster (`reflectBack`); `ext.reflectHurt`
(damage dealt by a melee hit goes back on a Constitution save against that much). AI: `v2TurnBack` (`round2.turnBack`), once it has been seen.

**Antimagic Susceptibility**: `ext.dispelWeak` → a creature that knows Dispel Magic may cast it at it: a Constitution save or Unconscious for a minute
(`dispelActs`, made per fight). There is no antimagic field on the table, so that half never comes up.

**Rampage**: `ext.rampage = { attack, bonus }`: after a melee attack on its turn drops a creature, it moves up to half its speed and makes that attack
(`rampage`, `encounter.js`), at the target the AI scores best in reach of that move.

**Results** (`node tests/ai-compare.js 200 '^RND'`: three made-up monsters with one mechanic each against Fighter, Wizard, Cleric, Rogue; party win %, ±3.5; lower =
the monsters played better, except the last row, where the party reads the weight)

| weight | open 0 / on / double | learn 0 / on / double | blind 0 / on / double |
|---|---|---|---|
| `confuse` (a confusing cone) | 69.5 / 52.5 / 53.0 | 72.0 / 57.0 / 60.0 | 60.0 / 49.5 / 46.5 |
| `dot` (a cone of damage each turn) | 72.0 / 58.0 / 54.0 | 70.5 / 56.5 / 55.5 | 60.0 / 51.0 / 51.0 |
| `noHeal` (a hit that stops healing) | 66.5 / 66.5 / 64.0 | 70.0 / 70.0 / 70.0 | 61.5 / 61.5 / 61.0 |
| `turnBack` (a hide that turns spells back) | 37.0 / 43.5 / 35.0 | 33.5 / 32.0 / 31.5 | 29.5 / 33.5 / 36.5 |

Confusion and damage each turn are what the terms were for: at 0 the ability was hardly used. The other two are within noise and kept as they are.
Play hashes: only days with 2024 Goblin Warriors move, and only where one of them has Advantage (their extra 1d4 on such a hit was never dealt).
Samples: 886 of the 1,108 collected statblocks read clean before this round, 920 after it, with more kinds of omission counted as open.

## Fanmade statblocks, round 3
What the second round still named as left out, by how often the wording comes up in the collected statblocks (1,765 entries nothing read). All of it is
read from wording, in `js/parser/patterns-homebrew.js` (the same table as `patterns.js`, loaded after it, so it only sees what nothing older took).

**Rules of the creature** (unit fields, one hook each)

- `ext.advOn` (`advFits`): a list of `{ melee, hurt, below, self, conds, held, grappled, sizes, types, ally, crowd, alone }`: Advantage on its attack rolls against a target that fits every
  key of one entry (missing hit points, at or below a percent, itself at or below a percent, one of these conditions, grappled by it, these sizes, these
  types, one of the target's foes within N ft, no ally of the target within N ft). Read by `featureAdv` (`rolls.js`), so the roll and the AI's `hitChance` agree.
- `ext.critProof`: a critical hit against it is a normal hit (`attackRoll`; a 20 still hits). `ext.critDice`: a critical hit rolls that many more of the weapon's
  dice, melee or ranged (`brutalCritical` is melee only).
- `ext.escapeAdv`: Advantage on checks and saves to escape a grapple (`manDo`, `v2EscapeValue`).
- The trait word `saveIs` (`onSave`, `nearSave`): the abilities of the save. `kAuraSave` reads it.
- `ext.killHeal` `{ n, temp }`: hit points when it drops a creature.

**Rage** is what the character sheets already use (a bonus-action buff: bonus damage, resistance, Advantage on Strength saves through `ext.strAdv`),
ended by Incapacitated.

**Casting any spell** (`ext.castAny` `{ max, cantrip, perLevel }` on a legendary or bonus action): `castAnyActs` (`base.js`) turns the one action into a copy of
each spell the creature casts with its action that fits (a cantrip, or a slot of at most `max`; `only` names the spells, `perLevel` prices a legendary action a
level), marked `ext.castOf`, in a slot of at most `ext.maxSlot`. A spellbook copy spends the slot; a "2/day" spell becomes a pool of that many that the original
and its copy both draw on (`ext.resource`). The export has no word for it: War Table only.

**Possession** (`ext.possess` on a Charisma save; `possessCast`, `possessInto`, `possessEnd` in `board.js`): on a failure the possessor leaves the board inside
the target and the target changes sides (`t.poss` keeps its own side, actions and profile). It fights with its weapon attacks only: the wording gives
the possessor the body's statistics, not its features or its knowledge. Its old friends may attack it. It ends when the body drops to 0 hit points (the
possessor appears beside it and the body is its own again, making death saves), when the possessor dies, or with the fight. A target that saved, or was
possessed once, is immune to that creature. The body is hit for lethal damage as usual: knocking out is what 0 hit points already is here.
AI (`v2Possess`): the chance it lands × the rounds it should last × (the target's lost turns + `round3.possess` × the body's damage turned on its friends −
the damage the possessor itself no longer deals). `round3.possess` is 2, by outcome: party win of three lurkers with it, 200 fights each, ±3.5 (none / 0 / 1 / 2 / 4):
open 66 / 56 / 27.5 / 15.5 / 16.5, learn 69.5 / 69 / 43.5 / 20.5 / 15, blind 61.5 / 62 / 55 / 39 / 22. Lower is better play by the monsters. Known simplifications: the possessor never leaves on its own, and turning or Dispel Evil and Good does not drive it out.

**Disease**: what a disease does in the fight (Poisoned, no healing, damage at once) is read from the text after "contracts" as for any failed save;
what comes hours later is named as after the fight, not as something missing.

**Notes.** `sayRules` (`statblock-parser.js`) goes through each entry that was read and looks for rules with no dice, DC or condition: a table of `[what the
text says, the words of what would have been built for it, how the note calls it]`. A rule the text states and nothing built or noted shows is named: `X: "can't
take reactions" in its text isn't modelled.` Lore, senses, ageing, talk and what happens after a fight are in `OUT_OF_FIGHT` instead. The table is `SAY_RULES`, with
`SAY_SKIP` and `DISEASE_RE` beside it; `sayMissed` runs it.

**Smaller ones.** `onHit.nextAdv` ('turn' | 'next': Advantage on its next attack roll, through `u.vex` with `any`), `grapple.noSpells` (what it holds casts nothing:
`usable`), pushes and pulls in more words (`pushIn`; not a weapon or a thrown bomb), `ext.indomitable` and `ext.extraAction` for monsters, `ext.slay` on a monster's
attack ("If the target is a fiend or undead, it takes an additional 4 (1d8)"), extra dice on a critical hit as an `onHit` trait behind `crit`, and the word
`spells` in `resist`/`immune`/`vulnerable` ("damage from spells", whatever its type; `magicOf` tells a spell from other magic).

**Harness** (`node tests/ai-compare.js 200 '^FAN'`, party win without / with, ±3.5): casting any spell as a legendary action, open 51 / 45, learn 37 / 26.5, blind
37.5 / 15.5; a rage (+3 damage, Advantage, half weapon damage), open 66 / 4, learn 69.5 / 0, blind 61.5 / 0.5. No play hash moved.


## Statblocks with items
Creatures and NPCs that carry gear and magic items, and items written up on their own. All of it lives in `js/parser/items.js`; the catalog of known items stays
in `js/sheet-reader.js` (`ITEMS`, `applyItems`), which the parser reads when it runs, not when it loads. Without the sheet reader (a script that loads only the
parser) a known item is a note.

**Plain misreads fixed first.** "9 (1d4 + 7) slashing damage in melee, or 9 (1d4 + 7) slashing damage at range" is one hit, not two. An attack is magical
(`ext.magical`) when its name or its text says so ("+2 Greatsword", "Dagger +2", "this is a +1 magic weapon"). "The dagger critically hits on a 19 or 20" is a
crit range. "X can drink a Potion of Healing to regain 2d4 + 2 hit points" is a heal.

**Which items a statblock names** (`itemsNamed`): the "Special Equipment" trait and its other headings, the Gear line, and the words in the Armor Class parentheses.
The creature's own entry always wins: an item that has an action or a trait of its own in the statblock is not added a second time from the catalog.
A known item goes through `applyItems`, with two differences from a character sheet: no attunement limit (the statblock says what it wears), and the numbers are
already in the statblock. AC and attack bonuses are never added. A save bonus is added only to a save that equals the plain modifier (with or without proficiency)
and never when the text says "included" or "accounted for". A healing potion is a bonus action with a pool, as for a character.
An item that does nothing in a fight is said so; one the reader has no rules for is named, with the advice to paste its write-up along.

**Item write-ups** (`readItem`, `itemEntries`): a block that opens with a name and a line "Wondrous item, rare (requires attunement)" is an item, not a creature. Its text
is written for "you"; it is put into the third person, the "while wearing it" conditions the wearer always meets are taken off, and each rule becomes a trait, action,
bonus action or reaction with its own use limit, read by the same readers as the creature's own entries. Charges become a pool (`ext.resources`), and
"expend 3 charges to cast fireball (save DC 15)" an action that draws on it. What the item says and nothing models is named in the notes, as for a statblock.
A write-up pasted with statblocks goes to the creature that names it (or to the only creature in the paste). The Magic items box in the Forge takes a
known item's name or a whole write-up, for party members and for monsters.

**The free rules' items** (`data/srd-items.js`, `SRD_ITEMS`, built by `tools/build-srd-items.js` from the SRD 5.2.1): an item a statblock only names, with no entry
of its own and none in the catalog, is read from its SRD text (`srdItem`). Items that only matter outside a fight are skipped in silence (`idleItem`).

**One note per item** (`gearNotes`): what nothing plays is quoted once, item by item. A rule on hits that depends on something nothing checks ("a prone creature", "a
Noble", "in darkness") is quoted too, not played on every hit. A thrown item is an attack of its own; magic ammunition works once a day with a bow or crossbow.

**An item given by hand** (`StatblockParser.giveWriteUp(creature, item, { weapon })`; the Forge's Magic items box): the write-up is read on a stand-in with the creature's
own numbers and attacks, once with the item and once without, and the difference is put on the creature. Here the bonuses are added (`counted` false): +N on
the chosen weapon, on AC, saves, spell attacks and save DC.

**A weapon inside a mixed routine.** A trait with a `weapon` condition ("when it hits with its longsword") never fired inside "2 Longsword, 1 Dagger": the routine is one
action with a name of its own. `ext.swings` (`[{ n, name }]`, in swing order, written by the parser when a trait names one of the parts) tells the engine whose swing
it is (`_weapon` on the swing, read by `tCond`); a routine read as one attack (an opportunity attack) counts as its first part. `tExpected` counts the
trait's dice over that weapon's swings only.

**Spells held in an item.** "Soelma casts a spell from her staff of power" as a legendary action is one option for each spell the staff holds, on the same charges (`FROM_ITEM`
in `statblock-parser.js`); "from its Innate Spellcasting" is each of those spells, sharing their uses. An attack named after an official item no longer hides the item's own rules.
"The staff has 15 charges remaining" sets the pool.

**Looser write-ups.** "When activated, it fires a 25-foot cone …" and the paragraphs after it ("Each creature in the cloud must …") are one action. A write-up with charges and one
thing to do with them spends one each. What is consumed, destroyed or shatters is used once, a jar of six doses six times. A save its user must make is left out and said.
A critical hit's save, a bonus to one ability's saves and "deals cold damage instead of piercing" are read (`item-one-save`, `item-damage-type`).

**Measured** (`node tests/ai-compare.js 200 '^GEAR'`, made-up items given by hand to Toll Wardens; party win, ±3.5 at most, lower = the monsters played better):

| row | open without / with | learn | blind |
| --- | --- | --- | --- |
| blade (+1, 1d6 fire) | 78.5 / 54.5 | 76.5 / 34.0 | 84.5 / 36.5 |
| wand (3 fireballs) | 78.5 / 5.0 | 76.5 / 1.0 | 84.5 / 0.0 |
| cloak (+1 AC and saves, fire resistance) | 78.5 / 63.5 | 76.5 / 53.0 | 84.5 / 49.5 |
| jar (a cloud that incapacitates) | 78.5 / 63.0 | 76.5 / 31.0 | 84.5 / 44.0 |
| all four | 78.5 / 0.0 | 76.5 / 0.0 | 84.5 / 0.0 |
| blade in a routine of two weapons, without `ext.swings` | 58.0 / 29.5 | 49.5 / 23.5 | 54.5 / 33.5 |
| the same with it | 58.0 / 19.0 | 49.5 / 8.5 | 54.5 / 13.5 |

Play hashes do not move: no shipped creature carries an item that is read this way.

No new AI weights: an item's actions are the shapes the AI already weighs (`innateSpell`, pools, self-buffs, riders).


## Accuracy check on fanmade imports
A hand check of fanmade creatures nobody had looked at (Dec 2026): each source text read beside what the importer made of it. A mistake is a rule read wrong, or
dropped without a word in the notes. The causes found, each fixed in the wording it comes from (`tests/suite-accuracy.js`, `TEST_PART=gaps`):

**Routines.**
- "makes two attacks", "three weapon attacks", "three attacks with his axe or his bow": the routine is read with its best melee weapon and once more with its best ranged one.
- "It can't make both attacks against the same target": `ext.distinct` (each swing a different creature, the Steel Wind Strike rule). The AI prices it like any routine.
- "…and casts a cantrip": a step of the routine (`ext.steps`) that casts one of its attack cantrips, the AI's pick.
- "If he is in his Last Stand, he takes three attacks …": a routine behind a condition is no part of the plain one; it is said in the notes.
- An attack that takes "all targets in its space" or "up to 3 targets" is that many swings, each at a different creature.
- "can bite only the grappled creature and has advantage on attack rolls to do so": `ext.advGrappled`.

**Areas and targets.** "each enemy within 60 feet", "every target within 60 feet", "each non-undead creature within 20 feet of the lich" and "each creature of its choice in
a 10 ft. radius" are areas around the creature. A second area in one entry ("All creatures within a 20-foot cube … must then make a DC 24 …") is cut from the first and said.
"a creature charmed by it" is `targetIf: 'charmed'`, and a kiss or a touch is at 5 feet. Rays under "one to seven targets it can see within 150 feet" take that range.

**Saves.** A second save inside a failed one ("falls prone, and must succeed on a DC 15 Constitution saving throw or be blinded") leaves the first effect in place and is
said. What a helper takes, what a creature takes by choice and "drops to 0 hit points" are not the save's damage. A consequence far down the road ("If this poison reduces its
Strength score to 0, the creature is paralyzed") does not replace the condition of the save.

**Numbers in the header.** An Armor Class or Speed given per form is read for the form that fights (hybrid first, then the animal's), and said. "15 (18 with mage armor)" is 18;
an AC of 10 + Dexterity on a creature that knows Mage Armor is raised to 13 + Dexterity, since a monster never casts it in a fight. Semicolons in a damage list, "poison" as a condition.

**Heals and buffs of many.** "Each beast or plant creature of its choice within 30 feet regains …", "all allies within 120 feet … gain 10 temporary hit points": `targets` counts
several and the range is the one stated.

**Attack lines.** "Melee Weapon Attack … range 60/180 ft." is a ranged attack; "Melee or Ranged" with a reach and no range is a melee one; an attack bonus with "reach 5 ft. or range 60 ft." and no label is both.

**A second sample** (60 more, read only after the fixes above) gave these, fixed the same way:
- A spell written "blight (8th level)" is cast at that level, like "(level 8 version)".
- "If the target is prone, it takes an additional 14 (4d6) damage": `ext.condDmg` with `when: 'prone'` (`condDmgOn`), not part of every hit and no knockdown.
- "(swarm has more than half HP)" and "(swarm has half HP or less)" on two entries of one name: one attack, the second's dice in `ext.bloodied`.
- "+12 to hit, 60/240 ft.", "unlimited range", "DC18 Dexterity Save", "with 20 feet of him", "a line 1 ft. wide and 30 ft. long", "launching 30 feet in a straight line": the plain wording.
- "one claw attack against each creature within 5 feet of it", "a rope lash attack against all creatures it can reach": that attack, one roll at each of several (`ext.distinct`).
- "can't take actions" after a save: for one turn it loses its action (`ext.loseAction`), for longer it is Incapacitated.
- "Acid Cloud. (Costs 3 Actions) …" keeps its cost; a heading with a usage tag starts an entry however it is capitalised; "Blood Frenzy If the …" is a heading with its full stop left out.
- Legendary "makes 2 bite attacks", "can attack once with her pincers or longsword"; routines "two melee or ranged attacks", "or he may make three ranged attacks", "two attacks, only one of which can be a bite, or …",
  "uses either his A or his B, then makes two slams". "one attack for each arm it has" is made once, and said.
- "explodes" at 0 hit points is a death burst; "the triggering attack still deals its original damage" halves nothing; damage "for every 5 feet a creature moves" or to others near the target is not the save's or the hit's.
- A rule on every hit ("When it hits a creature with an attack, the target must succeed on …") is an `onHit` trait.
- "it can take either an action or a bonus action on its turn, not both" (Slowing Breath, Fetid Cloud): `ext.oneAct` on the effect, the rule Slow already had (`turn`, `encounter.js`). The AI has no term for it.
- What has no model yet is named: a cost in souls or in its own hit points, an attack it can't use while it grapples, damage by the foot walked or thrown.

**A third sample** (20 more, read after both rounds of fixes):
- The heading "Actions" left out: an attack listed among the traits is an action (`parseBody`), and one named with a comma ("Crossbow, light.") is an entry of its own.
- A bonus action that only Hides (Shadow Stealth) no longer gives a bonus Disengage; the SRD's Shadow and Weretiger had it too.
- "slashing from non magical attacks"; "a hostile creature's space"; "directly above it" is within reach; "three rays"; "reduces a creature or a Gargantuan object to 0"; "one with its bite or tail and one with its claws" (both routines).
- What touching the pools a breath leaves does, and what a creature takes when its own check to use the action fails, are not the save's damage. "…and if the target fails and is knocked prone" after a charge is the attack's own save, not a knockdown.
- A spell on the spell list that is written out as an entry too is one action, the entry.
- Named: ability scores lowered, conditions a heal ends, a superiority die spent, what a die decides the target does, where a creature must be to repeat its save, armor its attacks ignore.

**The measure.** 40 of 60 had a mistake in the first sample, 37 of 60 in the second (after the first fixes), 14 of 20 in the third (after both); among those the importer flags nothing on, 28 of 44, 21 of 40 and
10 of 14. So the fixes hold for the wordings they are about, and the rate on creatures never seen does not measurably fall: nearly every mistake was a wording met once. The 1 in 4 of round 3 was
counted on creatures with nothing flagged, from tidier sources, less strictly. A next round should go after the kinds that repeat (what an entry says and the notes leave out), not more samples of the same size.

**What the notes say.** A trait on sunk ground, magical darkness or invisibility is no flavour text; a swap naming an action the creature has but the importer left out says that; an entry with "&" in its name is
an entry; two critical ranges keep the wider one; "(5-6)" alone is a recharge.


## Unread rules

After an import the Forge lists the rules sentences the reader made nothing of, or only part of, so they can be added by hand
(`js/statblock-unread.js`; nothing in the engine or the reader's result changes).

**The test.** No list of wordings can say what the reader missed, so the reader is asked: the statblock is read again with one
sentence, clause or number changed (`parseOne`'s `probe` hook edits the parsed entries), and if the creature that comes out is the
same, those words were not read. Sentences first; in a sentence that was read, its clauses, then its facts (dice, DCs, distances, to
hit, conditions, how many targets or attacks, a spell's level). A header list (resistances, immunities, saves, speed) is tested item by item.

**What is left out.** `RULE`: a sentence or clause with no word of a fight's rules is lore. `IDLE`: wordings that hold in every fight, come
up in none, or repeat a number said before. A note that says how the words were taken means they were read (`taken`); one that says they
are missing is attached to the item. `BY_NAME`: Legendary Resistance and Magic Resistance are read from their names.

**On the page.** `findUnread` (`forge-import.js`) runs `unreadJob` in 40 ms slices and puts the list on the creature as `_unread`, shown by
`unreadHtml` (`forge-editors.js`) with the missed words marked. It is dropped from exports, swaps and the party comparison like `_notes`.
A plain creature takes a few hundredths of a second, a page-long one (Tiamat) about 5 s.

**Measured** on the hand-checked samples of the accuracy check, with the parser as it was when each was checked: 63 of the 91 creatures with
a mistake have it pointed out (matched by hand-written pattern per mistake, `runs/unread/recall.js`). What it cannot see: a wrong
reading that does change the creature (the wrong target count, two areas read as one), and text cut into the wrong entry. On the
341 SRD monsters 264 get nothing; on the 179 fanmade ones, about 3 items a creature.

## Lowered scores, a next attack's bonus, uses regained
Three rules the import used to list as unread, read from wording (`runs/porter/REPORT.md`; tests `tests/suite-porter.js`, `TEST_PART=gaps`).

**Lowered ability scores.** `ext.onHit.scoreDrain = { ab: ['str'], dice, zero, save, lasts }` on an attack (a hit, or a hit and a failed `save`) or a save action (a failed save): the SRD Shadow,
the 2014 "Strength Drain", "have their Constitution score reduced by 1d8". `drainScore` (`core.js`) keeps what was lost in `u.drained`.
- *The score.* `ext.scores` holds all six (since Dec 2026: the statblock reader, the sheet reader, `build-party.js`, the summons' stat blocks) and `scoreOf` starts from the printed number (`scoreGiven`, `base.js`).
  A score that isn't there is estimated as 10 + 2 × a modifier worked out of the save (`abilityMod`): a creature saved before (Int and Wis at most), a sheet's score that was not found, a creature loaded from a
  day file (the plain export leaves `ext.scores` out, as before). For a character: Strength from the grapple DC, else the save less the proficiency bonus where the class has that save. For a monster nothing says
  which saves are proficient, so Strength is at most its Athletics and Dexterity at most its Initiative; a proficient save overstates the others by twice the bonus.
- *What else reads `ext.scores`.* The tier (`tierOf`: monsters, and a party member moved to an encounter), Maze's Intelligence check (`intCheck`: a character's Intelligence, no longer its save), a monster's passive
  Perception when none is printed. A character's passive Perception stays the flat 11: its Wisdom alone, without the skill, would be another wrong number.
- *What falls with the modifier* (`drainMod`): saves of that ability; attack rolls and damage of the attacks that use it (`drainAtk`: a ranged attack Dexterity, a melee one the better of Strength and
  Dexterity, a spell attack the best mental score); for a mental score the save DC of its spells; Strength: Athletics, the grapple DC; Dexterity: the AC it had from a positive modifier; Constitution: Hit Points,
  one per Hit Die and point.
- *At 0* (`zero`): `'dies'`, or a condition for the fight (Unconscious, Stunned, Paralyzed, Incapacitated, Petrified). With no such rule a score stops at 0.
- *How long* (`lasts`): `'rest'` (a short or a long rest), `'lr'`, `'fight'` ("for 1 hour" and shorter). A text that says nothing (the 2024 Shadow) lasts until a long rest, as the Hit Point maximum's loss does.
  Greater Restoration (`ext.restoreScores`) brings it back, with what a score of 0 did; the AI casts it for the latter (`curable`).
- *AI* (`v2DrainValue`, weights `AI_BASE.drain`): the chance it lands × (`zero`: the share of the score left it takes, when 0 drops the target, × the target's hit points left, as damage; `mod`: the
  damage a lost modifier point takes off the target's attacks for the rounds left, when they use that ability, `hit` its share in hits and `dmg` in damage). Scores through `kScore` (and `kAtkAbility`,
  the ability its attacks use): open reads the estimate, otherwise 10 less what was seen lost.

**A bonus on the next attack roll.** Trait effect `nextAttack: { n, to, vs }` (`docs/custom-mechanics.md` L) and `ext.onHit.nextHit` (the attacker's own): a number or dice added to that creature's next
attack roll, kept in `u.nextHit` until it rolls one (a new one of the same source replaces it; the fight's end clears it), read by `attackRoll` and `hitChance`. "Against it / the porter" is `vs: 'holder'`: kept for a roll at
that creature. *A target the War Table has none of* ("against a mirror"): the bonus counts on the next attack roll whoever it is aimed at, and the note says so. AI: hitting a creature known to give it is worth
the bonus on one more swing (`vocab.nextHit`).

**Uses regained.** `ext.refresh = { what: [names] | 'all', n }`: after the action, what those names match comes back (`refreshUses`, `traits.js`, shared with the trait word `recharge`): a recharge, a use, every use when the
text says "any" or "all"; a pool by its name; `Legendary Resistance`. A group ("its songs") is every ability with that word in its name; one that matches nothing is named in the notes. Uses counted for a turn
(legendary actions) are not in it. "… and heals 5 hit points" in an attack or a save is `ext.selfHeal`, which was there. AI: `v2RefreshValue`, a spent use brought back × `drain.refresh` of what the action is worth.
On an attack's hit it is `ext.onHit.refresh`. What a rest gives back ("when it finishes a long rest") is not read as one.

**Results** (`node tests/ai-compare.js 200 '^PORT'`, party win open / learn / blind; lower = the monsters played better; ±3.4). Score loss on a save (`wail`): without 70 / 73 / 61, weights 0 the same (the AI never
uses what it sees no worth in), on 41 / 44 / 35, double 45 / 40 / 39. Score loss on a second attack (`drain`): 0 66 / 70 / 62, on 70 / 66 / 55, double 73 / 73 / 63. Ten Shadows: the party wins every row;
0.09 deaths a fight in learn where there were none without the loss. Regaining a song (`bellow`): without 37 / 28 / 28, with it 33 / 28 / 21, the weight moves nothing (the attack is used anyway). The attacker's
+4 (`oath`): without 66 / 70 / 62, 0 72 / 75 / 70, on 73 / 77 / 70. The weights stay at 1; double is no better.

## Speed
None of this moves play (762 generated days compared event by event, and the play hashes). Inside one `v2TurnRead` nobody else moves and
nobody's state changes, so what does not depend on the square being weighed is worked out once:
- `areaTest(spec, ox, oy, tx, ty)` (`grid.js`) works out an aim's direction once and returns a test `(x, y)`; `inArea` is one call of it.
  `v2Danger` keeps the test on each enemy aim.
- `areaCatch(…, pool, caster, plan)`: `plan` (`pl.aim` in `offAt`: `memo`, `aims`) keeps a stated burst's landing points and what each catches
  (`burstCatch`, `burstAims`) and the straight aims (`aimStraight`) from one square to the next. An area the reader only guessed rolls dice for
  its catch, so it never uses the plan: the number of rolls must stay the same.
- `crowdBlockers(skip, t)` lists who could give t cover against skip; `crowdCover`/`coverAC` take the list. `posKey`/`posRatio` keep their
  numbers in a map per target.
- `runDay`'s `opts.until`: stop after that encounter (the War Table's replay). The day keeps its length for `leftFor`.
