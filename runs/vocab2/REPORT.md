# Vocabulary v2 for custom mechanics: report (branch `vocab2`)

Design and word list: `docs/custom-mechanics.md` section C. Plan: `runs/vocab2/PLAN.md`.

## Numbers
- **npm test**: 1154 → **1308** checks, all passing (+154: v2 vocabulary and patterns 123, the Ashen Warden on the War Table 8, smoke 18, the rest the new statblock's parse checks).
- **Test time** (`node tests/run.js`, exported copies of main and the branch, alternating, idle machine): main 116 / 116 s, branch 121 / 119 s (**+3%**, inside the +10% budget).
- **Play hashes** (default, KNOW=open, learn, blind, PREFIGHT=0; and `tests/fixtures/hashes-learn.txt`): **identical** after every commit. No hash set moved.
- **ai-compare 200** (full default table, KNOW=open / learn / blind, same seeds): **identical** to the baseline in every row; only the ms-per-day timing lines differ.
- **BOSS malenia** (`node tests/ai-compare.js 200 malenia`): **moved, on purpose**. The parser now reads Malenia's Goddess of Rot (at 0 HP she comes back with 200 HP, capped at the scenario's 150, gets a 150-ft flying speed and uses Scarlet Aeonia at once). She has two lives now, so the party almost never wins:

| arm | before | after |
|---|---|---|
| open cunning | 98.5 ± 0.9 | 14.5 ± 2.5 |
| open boss | 82.5 ± 2.7 | 1.0 ± 0.7 |
| learn cunning | 81.0 ± 2.8 | 0.5 ± 0.5 |
| learn boss | 79.0 ± 2.9 | 0.5 ± 0.5 |
| blind cunning | 82.5 ± 2.7 | 0.0 |
| blind boss | 82.0 ± 2.7 | 0.5 ± 0.5 |

  What changed is how the statblock is read; the AI is the same. That scenario was tuned for a one-life Malenia (150 HP, 0.35 damage), so it needs new numbers if it is to separate the tiers again. That is zaki's call (see below).

## What was added (one commit each)
1. **HP-threshold phases**: `afterDamaged`; `hpBelow`, `flag`, `noFlag` (also in `ext.req`, which switches actions per phase); `heal`, `tempHp`, `flag`, `unflag`, `buff`, `fly`, `cleanse`, `use`; `once: 'fight' | 'day'`; the `reaction` key. Pattern `zero-hp-phase` also turns "(X Form Only)" actions into actions that need the flag.
2. **Auras**: `nearTurnStart`, `nearAttack`, `nearSave` (they need `within`; the holders are found once a fight in `this.tNear`); `within`, `ally`, `foe`, `canAct`; `damage`, `bonus`, `advantage`, `disadvantage`. Pattern `aura-rolls`.
3. **Retaliation**: `damage` aimed at the attacker on `onDamaged`; `attack` (a hit with an attack roll); `reaction: true`; trait damage never sets off more trait damage. Pattern `retaliate`.
4. **Marks and stacks**: `mark`, `unmark`, `marked`. The "isn't modelled" hints now offer stubs for marks and auras.
5. **Interposing**: `allyDamaged` and `redirect` (all or half). Pattern `guard`.
6. **Movement triggers**: `foeEnters`, `stop` (with an optional save), `moved` (a charge). Pattern `enters-reach`.
7. **Absorption**: `beforeDamaged`, `dmgType`, `absorb`, `reduce`. Pattern `absorb`.
8. **Conditional recharges**: `recharge` (by name or 'all'), `crit`. Pattern `recharge-on`.
9. **Effects on the target**: `condition` (lasts round / next / save / fight; Prone through the engine's fall), `push`, each with an optional save.
10. **Distance**: `allyWithin`, `noAllyWithin`, `foeWithin`, `noFoeWithin`. Pattern `alone-advantage`.

The validator (`validateTraits`, which the Forge's `validateMonster` and `checkRealSchema` use) checks every new word's shape and the trigger it is used on. It refuses a word aimed at another creature on a trigger that has no other creature, and an action name the creature does not have. A smoke test checks each mechanic through the Forge's Custom mechanics panel. `traitsV` stays 1: old files load and play as before.

## Deferred
- **Light**: the War Table has no light levels or darkvision, so a light condition would have nothing to read.
- **AI terms for the v2 words**: none were added (AI_BASE unchanged), so the AI does not plan for them. Each needs a `k*` accessor and a scenario. On the roadmap: `docs/ai-roadmap.md`.
- Redirecting a hit to an ally (Goblin Boss's Redirect Attack), Protection-style disadvantage, creating units mid-fight (Troll limbs), absorbing half of a damage type.
- No new pattern for statblock-worded damaging auras or on-hit riders: the older readers already handle those, and their parses were left as they were.

## Parse changes to existing statblocks (whole parse of every SRD 5.2 monster and test statblock compared)
- `malenia.txt`, `malenia-flat.txt`, `malenia-mangled.txt`: Goddess of Rot is read now (a phase trait).
- SRD **Hobgoblin Captain**: Aura of Authority is read now (attack rolls and saves; not while incapacitated). It is in no hash day and no scenario.
- `elparin-homebrew.txt`: one note only. Its charter "looks like an aura" now comes with a stub.
- Nothing else changed.

## Fixture
`tests/statblocks/ashen-warden.txt` (CR 12 homebrew construct) uses the v2 words through its own text: Undying Core, a Molten-only Core Blast, Fire Absorption, Fire Form, Kindled Ward, Grasping Cinders, Wrath Unbound, Lone Furnace, Shield the Forge. Marks and a target effect are pasted in as Custom mechanics ("Cinder Brand"). `tests/run.js` plays 24 AI fights with it and two Goblin Warriors against the default party. The rules checks hold, every mechanic shows in the logs, Core Blast is used only in the Molten form, and at 60 HP the second drop kills it. One played log is in `runs/vocab2/warden-log.txt`. Checked in the browser: the import gives 8 traits and no warnings, a War Table fight logs the mechanics, and there are no console errors.

## Things to eyeball on the War Table
- **The Wizard keeps casting Fireball into Fire Absorption** and heals the Warden by 10–30 HP a cast. The AI does not plan for the v2 words. In learn mode a fully absorbed hit also teaches nothing, because `damage` returns before `learnType`. This is the first AI term worth adding.
- The **Malenia** scenario after Goddess of Rot (table above). She stands back up at full HP and uses Scarlet Aeonia at once.
- **Grasping Cinders** stops a melee character mid-walk, sometimes one square short of reach, so it ends up throwing a javelin instead.
- **Fire Form** retaliates on every damaging melee hit: about 6 hits a fight against the Fighter.
