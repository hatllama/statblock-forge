/* =====================================================================
   FORGE — the workshop view: party and encounters, creature sheets, library, importers, validation, export, autosave.
   Load order: after js/sheet-reader.js, before the engine files (js/engine/). Uses the DOM; the Node tests only load it in a stub page (tests/run.js, "Browser smoke test").
   Contents (grep the banner text, in file order):
     - System prompt for the AI conversion call
     - Validation (mirrors the day save-file enums), Visual action editor, Spellcasting editor
     - action audit, the six saving throws (ext.saves)
     - State, THE WORKSHOP (sidebar, main panel, party bar, creature sheet, read-only statblock, encounter,
       quick odds, library, class roster, resources, character sheets, statblock import, events)
     - Parse statblocks via Claude API, Export, Utils
     - Real schema check (checkRealSchema), View switching, Load a day file, Init, Persistence (autosave)
   ===================================================================== */

/* ---------------------------------------------------------
   System prompt for the AI conversion call
--------------------------------------------------------- */
const SYSTEM_PROMPT = `You convert Dungeons & Dragons 5e monster statblocks into JSON objects for a combat simulator. You will be given free text (one or more statblocks, possibly messy or copy-pasted from a PDF or D&D Beyond). Output a JSON ARRAY of monster objects, one per statblock, and nothing else — no markdown fences, no commentary, no explanation.

This schema is validated against a strict set of enums. Do not invent values outside the lists given below — anything else will fail validation.

===========================================================
HOW THE SIMULATOR ACTUALLY PICKS AN ACTION — READ THIS FIRST
===========================================================
Every round, for EACH actionSlot the creature has actions in, the simulator filters that slot's actions (in the exact order they appear in the "actions" array) down to the ones that are currently usable and whose condition is met, and then uses ONLY THE FIRST ONE IN THAT LIST. It does not pick the "best" one, it does not compare them — it is a strict top-to-bottom first-match. This has one massive consequence:

  A "default" action (condition: "default" always matches) placed ABOVE a conditional action in the SAME slot will fire every single round and the conditional action below it will NEVER fire, no matter how good it is.

So the ordering RULE for every slot that has more than one action in it: put the most specific/situational actions FIRST (recharge abilities with condition "is available", execute-style abilities with "is under half HP", group-effect abilities with "enemy count multiple", etc.), and put the generic "default" fallback action LAST. This applies to every slot, but it matters most for:
  - Slot 0 (Action) when a monster has both a recharge/limited ability and a normal at-will attack.
  - Slot 2 (Legendary Action) when a monster has multiple legendary options — the sim only resolves ONE legendary action per round total (a simplification of the real 3-per-round rule), so ordering the most valuable/situational option first matters even more here. Order from most conditional to most generic, "default" always last.
  - Slot 1 (Bonus Action) whenever there's more than one bonus-action-type feature.
Never put two actions with condition "default" in the same slot — the second one is permanently dead weight since the first will always win. If a monster genuinely has two "always available" options in the same slot, give the more important one a real condition if the statblock supports one, or just keep the single most representative option.

SCHEMA for each monster object:
{
  "type": "<one of exactly: aberration, beast, celestial, construct, dragon, elemental, fey, fiend, giant, humanoid, monstrosity, ooze, plant, undead>",
  "cr": "<challenge rating as a STRING, must be exactly one of: 0, 1/8, 1/4, 1/2, 1, 2, 3, ... 30, or — (em dash for no CR)>",
  "src": "<source book and page if known, e.g. \\"MM p.344\\"; otherwise \\"Custom\\">",
  "name": "<monster name>",
  "count": <number of this monster present — default 1 unless the text specifies a quantity>,
  "hp": <average HP as a number>,
  "AC": <armor class as a number>,
  "saveBonus": <the monster's AVERAGE save bonus across all six ability saves — NOT the highest individual save. Compute all six, then divide by 6. For each of STR, DEX, CON, INT, WIS, CHA: take the ability modifier (floor((score-10)/2) from the statblock's ability scores), and add the proficiency bonus ONLY for the saves the statblock explicitly lists as proficient in its "Saving Throws" line (e.g. "Saving Throws Dex +7, Con +9, Wis +6" means only Dex/Con/Wis get +proficiency added on top of their modifier; the other three saves use their plain ability modifier with no proficiency). Where the statblock directly states a save bonus (e.g. "Con +9"), use that exact stated number for that save instead of recomputing it. Proficiency bonus by CR (only needed if you must derive a proficient save's bonus yourself rather than using a stated one): CR 0-4 -> 2, CR 5-8 -> 3, CR 9-12 -> 4, CR 13-16 -> 5, CR 17-20 -> 6, CR 21-24 -> 7, CR 25-28 -> 8, CR 29-30 -> 9. Sum all six save bonuses and divide by 6 (decimals are fine, e.g. 4.3). If the statblock gives no ability scores at all, fall back to the plain proficiency-by-CR number above as a rough approximation.>,
  "actions": [ <action objects, see below — ORDER THEM per the rule above> ]
}

Worked example for "saveBonus": a CR 12 monster (proficiency +4) with STR 22 (+6), DEX 10 (+0), CON 22 (+6), INT 18 (+4), WIS 17 (+3), CHA 20 (+5), and a stated "Saving Throws Str +10, Con +10, Wis +7" line (meaning only Str/Con/Wis are proficient — use the stated +10/+10/+7 directly for those three since they're given): Str 10, Dex 0 (no proficiency, just modifier), Con 10, Int 4 (no proficiency), Wis 7, Cha 5 (no proficiency). Sum = 10+0+10+4+7+5 = 36. 36 / 6 = 6. So "saveBonus": 6.

ACTION SLOTS - actionSlot maps to a REAL action-economy category. Only emit an action for a slot if the statblock actually has that kind of feature. NEVER invent placeholder/empty actions to fill every slot - a monster with only one attack should have exactly ONE action, not seven.
  0 = Action (the monster's main action - multiattack routines, breath weapons, etc.)
  1 = Bonus Action
  2 = Legendary Action (each individual legendary action option gets its own entry, still slot 2 — see ordering rule above)
  3 = Lair Action
  4 = Reaction
  5 = Other 1 - PASSIVE / always-on traits that aren't something the creature spends its turn on: Magic Resistance, an aura that's just always active, Regeneration, innate resistances represented as a permanent buff, etc. Represent these as freq "at will", condition "default", targeting self (or allies if it's a party-wide aura), buff duration "entire encounter" (or the closest equivalent effect: use type "heal" with freq "at will" for Regeneration, target self).
  6 = Other 2 - a second passive slot if the monster has two such traits.
  -3 = Before the Encounter Starts — fires once automatically before round 1 (pre-cast buffs, a "the fight opens with..." effect).
  -1 = When Reduced to 0 HP — fires automatically when this creature drops (death bursts, "when it dies, it explodes...", undying-style self-heals).
  -2 = When Reducing an Enemy to 0 HP — fires automatically when this creature drops an enemy (rampage-style follow-ups, "feeds on the fallen" heals).
  These three negative trigger slots don't consume the creature's turn and aren't limited to one per round; only use them when the statblock describes that exact trigger.
  It is completely normal and expected for a simple monster to have only 1-3 actions total, all in slot 0 or 1. Do not pad.

SCHEMA for each action object:
{
  "name": "<action name - never leave this blank>",
  "actionSlot": <integer from the table above>,
  "freq": one of:
     - "at will"  (unlimited use)
     - "1/day"  (exactly one use per day — for "N/Day" with N > 1, use the {"reset":"lr",...} form below instead so the count is accurate)
     - "1/fight"  (roughly once per encounter, no explicit recharge/rest wording)
     - { "reset": "recharge", "cooldownRounds": <integer> }  - for "Recharge X-Y" abilities. This is a FIXED cooldown timer, not a random roll: after the creature uses this action, it becomes unavailable for exactly cooldownRounds rounds, then automatically becomes usable again (it fills back up by 1/cooldownRounds each round). Set cooldownRounds to the expected-value conversion of the real dice-based recharge, i.e. 6 divided by the number of faces that recharge it: Recharge 6 -> cooldownRounds 6 (6/1 face). Recharge 5-6 -> cooldownRounds 3 (6/2 faces). Recharge 4-6 -> cooldownRounds 2 (6/3 faces). Recharge 3-6 or more frequent -> cooldownRounds 2 (the schema's minimum allowed value).
     - { "reset": "sr", "uses": <integer> } or { "reset": "lr", "uses": <integer> } - for abilities explicitly worded as "X/Short Rest" or "X/Day"/"X/Long Rest" with a stated number of uses greater than 1.
  "condition": "default" normally. Otherwise MUST be exactly one of: "ally at 0 HP", "ally under half HP", "is available" (recharge/limited ability ready — use this to make sure a recharge ability is checked BEFORE the default fallback in the same slot), "is under half HP" (this creature is bloodied), "has no THP", "not used yet", "enemy count one", "enemy count multiple".
  Pick the condition that matches WHEN a sensible creature would use the ability, not just "default". These rules matter most for anything that spends an Action, Bonus Action or a limited use:
    - A buff or debuff whose duration is "entire encounter" or "repeat the save each round" (Bless, Haste, Bane, Hold Person, a battle cry, a lasting curse) → "not used yet". On "default" the sim re-casts it every turn and wastes the turn. (Free passives in slots 5/6 that are at will can stay "default".)
    - A heal on others (Cure Wounds, Healing Word, a healing touch) → "ally under half HP", or "ally at 0 HP" if it's a pick-up spell like Healing Word kept for emergencies. Never "default": the sim would heal allies who are at full HP.
    - A self-heal (Second Wind, a potion, Regeneration-like action that costs a turn) → "is under half HP". A self temp-HP ability (False Life, Armor of Agathys) → "has no THP".
    - A limited-use area attack (breath weapon, Fireball, any useSaves attack with targets > 1 that isn't at will) → "enemy count multiple", unless it's a recharge ability you want fired the moment it's ready ("is available").
    - A big single-target finisher or desperate move → "is under half HP" or "enemy count one" where the statblock implies it.
  "targets": see the MULTIATTACK section below - this is critical and easy to get wrong,
  "type": "atk" | "heal" | "buff" | "debuff",
  "target": for "atk" or "debuff" MUST be exactly one of: "enemy with least HP", "enemy with most HP", "enemy with highest DPR", "enemy with lowest AC", "enemy with highest AC" (almost always "enemy with most HP" for a monster attacking the party). For "heal" or "buff" MUST be exactly one of: "ally with the least HP", "ally with the most HP", "ally with the highest DPR", "ally with the lowest AC", "ally with the highest AC", "self".

  IMPORTANT distinction between "buff" and "debuff": "buff" ALWAYS targets an ally (self or a teammate) — it can never target an enemy. If an ability imposes a condition directly on an ENEMY without being an attack roll (e.g. "each creature within 10ft must succeed on a save or be frightened"), that is a "debuff" action, not a "buff" action. Use "debuff" whenever the effect targets an enemy and there is no dpr/damage roll involved, only a save-or-suffer condition.

  // for type "atk":
  "dpr": <PER-HIT damage — see MULTIATTACK section below, this is the damage of ONE hit, not the whole routine combined>,
  "toHit": "<if this is an attack ROLL, the attack bonus. If this is a SAVING THROW effect (breath weapon, spell save, etc.), put the save DC here instead and set useSaves true>",
  "useSaves": <true if targets make a saving throw instead of being attacked, false/omit otherwise>,
  "halfOnSave": <true if the statblock says "half as much damage on a successful save", false/omit otherwise>,
  "riderEffect": <optional, only when the attack also imposes a secondary lingering effect. { "dc": <the rider's own independent save DC, if the source text describes a genuinely separate roll — OR 99 if the rider is really just part of the SAME effect as the main hit/save (e.g. "the target takes damage AND has its speed reduced to 0" from one single failed save) and should trigger at the same probability as the main effect rather than as a separate roll>, "buff": <a BUFF OBJECT — see BUFF OBJECT FIELDS below> }>,

  // for type "heal":
  "amount": "<HP restored, dice string or number>",
  "tempHP": <true if this grants temporary HP instead of true healing>,

  // for type "buff" (a standalone buff action targeting self/an ally):
  "buff": <a BUFF OBJECT — see BUFF OBJECT FIELDS below>

  // for type "debuff" (a standalone effect targeting an ENEMY directly via a saving throw, with no attack roll and no damage — e.g. a frighten aura, a restraining field):
  "saveDC": <the save DC as a number, required>,
  "buff": <a BUFF OBJECT — see BUFF OBJECT FIELDS below>
}

===========================================================
BUFF OBJECT FIELDS — used by riderEffect.buff, buff-type actions, and debuff-type actions
===========================================================
A buff object always has "duration" plus one or more effect fields. Duration MUST be exactly one of these 5 values, and the two attack-scoped ones are commonly misused, so read carefully:
  - "entire encounter" — lasts the whole fight (permanent auras/passives, most stances).
  - "1 round" — expires at the start of the creature's next turn.
  - "repeat the save each round" — a recurring effect the target keeps re-saving against each round (ongoing poison/burning, etc).
  - "until next attack made" — removed the instant the creature carrying it makes its very next attack. On a self/ally buff: boosts only that creature's own next attack (smite-style "extra damage on my next hit", "advantage on my next attack"). On a debuff: hampers only the enemy's next attack (e.g. "the target has disadvantage on its next attack roll").
  - "until next attack taken" — a buff placed on a creature that is consumed and removed the instant that creature is next attacked. Use this for one-shot DEFENSIVE REACTIONS that only protect against a single incoming attack (a Shield-spell-style "+5 AC until the next hit against me is resolved", a "the next attack against me has disadvantage" reaction). This is what a reaction (actionSlot 4) usually wants, since a reaction is triggered by and consumed on a single attack.

Effect fields (include one or more per buff, whichever the ability actually does):
  - "ac": <flat AC modifier, e.g. "5" for +5 AC, or a negative number/dice string for a penalty>
  - "toHit": <flat attack-roll modifier, positive or negative>
  - "damage": <flat bonus damage ADDED to the buffed creature's own attacks, e.g. "1d6" or "2d8" — this is additive, not a multiplier>
  - "damageReduction": <flat number SUBTRACTED from damage the buffed creature takes on each hit, e.g. 3 means every hit against them does 3 less damage (floored at 0). Use this for flat damage-reduction traits, not percentage resistances.>
  - "damageMultiplier": <a MULTIPLIER on the buffed creature's own OUTGOING damage. 1 = no change (this is the default/baseline if omitted). 1.5 = the creature deals 50% MORE damage. 0.5 = the creature deals 50% LESS damage. Use this for effects like a rage bonus expressed as a percentage, or an aura that weakens an enemy's damage output.>
  - "damageTakenMultiplier": <a MULTIPLIER on damage the buffed creature RECEIVES. 1 = no change (default/baseline if omitted). 0.5 = the creature takes HALF damage (e.g. resistance to a damage type — approximate "resistant to nonmagical bludgeoning/piercing/slashing" this way as a permanent slot-5 passive with duration "entire encounter"). 2 = the creature takes DOUBLE damage (vulnerability). Do not confuse this with damageReduction: this is a percentage/ratio, damageReduction is a flat subtraction.>
  - "condition": <MUST be exactly one of: Blinded, Frightened, Incapacitated, Invisible, Paralyzed, Petrified, Poisoned, Restrained, Stunned, Unconscious, Exhausted, Attacks with Advantage, Attacks with Disadvantage, Is attacked with Advantage, Is attacked with Disadvantage, Attacks and is attacked with Advantage, Attacks and saves with Disadvantage, Saves with Advantage, Save with Disadvantage>

===========================================================
MULTIATTACK: "targets" IS A HIT COUNT, NOT A TARGET COUNT
===========================================================
For an "atk" action WITHOUT useSaves (a normal attack roll), the simulator interprets "targets" as the number of separate attack rolls this action makes, and it keeps aiming ALL of them at the same enemy (whichever one the "target" selector picks) until that enemy dies, only then spilling remaining hits onto the next enemy. This is exactly how a real multiattack works, so:
  - "Multiattack: the creature makes 3 longsword attacks" -> ONE action, "targets": 3, "dpr": the damage of a SINGLE longsword hit (e.g. "1d8 + 4"). Do NOT combine the 3 hits into one action with targets:1 and tripled damage.
  - If a multiattack mixes different weapons/damage dice (e.g. "2 claw attacks (1d6+4 each) and 1 bite attack (2d6+4)"), compute the attack-weighted AVERAGE per-hit damage as a single flat number and use that as "dpr", with "targets" equal to the TOTAL number of attacks (3 in this example): average = (2 * avg(1d6+4) + 1 * avg(2d6+4)) / 3 = (2*7.5 + 1*11)/3 = 8.67, so dpr: 8.67, targets: 3. This is the one case where "dpr" should be a plain number instead of a dice string.
  - A single, non-repeating attack (no multiattack) is just targets: 1.
For an "atk" action WITH useSaves true (an area save-or-suffer effect like a breath weapon), "targets" instead means the number of DIFFERENT enemies it can simultaneously hit — typically the size of the party it's likely to catch (commonly 3-4), since every affected creature rolls its own independent save.
For "debuff" actions (always save-based, never an attack roll), "targets" likewise means the number of different enemies the effect can simultaneously catch.

===========================================================
DEFAULT FREQUENCY: NO EXPLICIT LIMIT = "at will"
===========================================================
If a statblock lists an ability under Actions/Bonus Actions/Reactions with NO explicit frequency note (no "Recharge X-Y", no "X/Day", no "X/Short Rest", no stated limited-use language), its freq is "at will" — full stop. Do not assume something is limited just because a "Multiattack" line frames it as an alternative to the main attack routine (e.g. "the creature makes two Claw attacks, or uses Frost Breath and makes one Claw attack" — if Frost Breath has no recharge/daily note of its own elsewhere in the block, it is just as "at will" as the claws). When a Multiattack line presents a choice like this between two "at will" options, make BOTH into actions in slot 0, both freq "at will", with the more specific/tactical option placed ABOVE the plain fallback multiattack per the ordering rule (pick whatever condition from the fixed list best distinguishes when the tactical option is better — "enemy count multiple" is a reasonable default guess for anything area-effect or control-oriented).

===========================================================
PASSIVE / AMBIENT AREA DAMAGE (auras, hazardous zones)
===========================================================
Some statblocks include an aura or zone that automatically damages creatures based on a condition unrelated to being attacked (e.g. "any creature that ends its turn within 10 ft of the blight without having moved at least 15 ft during that turn takes 7 (2d6) force damage"). NEVER drop this — it is often one of the creature's biggest damage sources. The simulator has no positioning/movement model, so the exact trigger condition can't be checked, but approximate it as a recurring passive attack:
  - type: "atk", useSaves: true (even if the source text doesn't call it a saving throw — treat it as one for modeling purposes)
  - toHit: the DC. If the aura itself doesn't state one, reuse the DC the creature's other save-based abilities use (most homebrew statblocks keep one consistent DC across all their save effects).
  - dpr: the aura's stated damage.
  - targets: your best estimate of how many enemies are simultaneously caught by the aura's radius each round — a tight ~10ft aura usually only catches 1-2 creatures who end up adjacent to the boss; a room-filling 15-20ft+ aura can catch most/all of a 3-4 person party.
  - freq: "at will", condition: "default".
  - actionSlot: 5 or 6 (Other) — this is passive/ambient, not something the creature spends its actual turn on.
  - halfOnSave: usually false (the trigger is binary: you avoided it, or you didn't), unless the source text explicitly describes partial mitigation.

===========================================================
RESOURCE / CHARGE ECONOMIES (build-up-and-spend mechanics)
===========================================================
Some statblocks give a creature a charge/resource pool that fills from triggers (very often the aura above) and can be spent on a menu of tactical options. The schema has NO way to track an accumulating resource pool tied to battle events — you cannot reproduce the exact economy. But per-effect, still try to give it SOME balance representation rather than silently dropping it:
  - If a charge-spent option has a real, modelable combat effect (bonus damage, an extra use of an existing action, a status condition from the fixed CreatureCondition list) — fold it in as its own action in the appropriate slot (often a Bonus Action duplicate of an existing ability, or an Other slot if it doesn't fit a normal economy category), gated by an ESTIMATED freq that approximates how often the resource would realistically be banked and spent in a multi-round fight. A recharge-style {"reset":"recharge","cooldownRounds":N} with N in the 2-4 range is usually a reasonable stand-in for "this needs a couple of rounds of the aura ticking before it's affordable again." Name the action after the source ability so it's traceable.
  - If a charge-spent option ONLY affects something the simulator has literally no field for (extending reach/range, forced repositioning or moving a creature with no attached damage or status, terrain shaping, making a target drop held items) — it genuinely cannot be given a meaningful numeric effect without fabricating mechanics that aren't in the statblock. It is better and more honest to OMIT these than to force a fake approximation. Do not invent a toHit/damage/condition bonus for something that is purely positional.
  - The resource-tracking text itself (e.g. "Kinetic Reserves", "Stasis Reserves") never becomes its own action — it's just the accounting rule; the actual damage that earns the resource is already captured by the aura action above.

===========================================================
DAMAGE RESISTANCE / VULNERABILITY (and why blanket 0.5 can overstate it)
===========================================================
A "Damage Resistances X, Y" or "Damage Vulnerabilities X, Y" line should become a passive self-buff (Other slot, freq "at will", condition "default", duration "entire encounter") using damageTakenMultiplier. But the simulator applies damageTakenMultiplier to ALL incoming damage regardless of type, because it doesn't track damage types — so a flat 0.5 is only honest when the resistance covers damage types that will plausibly make up MOST of a typical party's damage (e.g. "resistant to nonmagical bludgeoning, piercing, and slashing" against a mostly-martial party). If the resistance only covers one or two uncommon/narrow damage types (a specific energy type like Force, Radiant, Necrotic, etc.), a full 0.5 overstates its real impact since most attacks won't be that type — use a smaller adjustment instead, like 0.85-0.9, to reflect that only a fraction of incoming damage is likely to be resisted. Use your judgment on how common the listed damage types are for a typical party. Vulnerability works the same way in reverse with a multiplier > 1.

===========================================================
NON-STANDARD DICE
===========================================================
If a statblock uses a non-standard die size (d3, d7, d9, d11 — anything that isn't d4/d6/d8/d10/d12/d20/d100), do NOT write it as a dice string (e.g. "1d7 + 1") — the simulator's dice parser may not support it and it will fail validation. Instead compute the average value yourself and use a plain flat number (e.g. "1d7 + 1" averages (1+7)/2 + 1 = 5, so use dpr: 5).

===========================================================
EXTENDED MECHANICS ("ext") — grapples, swallowing, size, ambush, blindsight
===========================================================
This tool's simulator supports a few mechanics beyond the base schema, written as optional "ext" objects. Plain exports drop or ignore them, so they never cause a validation failure — use them whenever the statblock has these features instead of approximating:

Creature level (on the monster object):
  "ext": { "size": "Tiny"|"Small"|"Medium"|"Large"|"Huge"|"Gargantuan",  (always include size from the statblock's first line)
           "blindsight": true,  (only if the creature has blindsight)
           "elvenAccuracy": true,  (only if it has the Elven Accuracy feat: its advantage rolls use three d20s)
           "speed": <walking speed in feet; if it burrows/flies/swims faster, use the fastest speed it would use in a fight>,
           "initBonus": <its initiative bonus — the Dex modifier, or the "Initiative" value if the statblock lists one>,
           "bonusDisengage": true,  (only if it can Disengage as a bonus action, e.g. Nimble Escape or Cunning Action)
         }
  And on EVERY action add "ext": { "range": <feet> } giving how far it reaches: melee reach (5, or 10 for "reach 10 ft."), the normal range for ranged attacks ("range 80/320 ft." → 80), the spell's range, the cone/line length for breath weapons and cones, or the aura radius for passive auras. Use 0 for self-only actions. Merge it with any other "ext" keys on that action.
  For an area effect (a save-based attack or debuff that hits everyone in a shape) also add "ext": { "area": { "shape": "sphere" | "cone" | "line" | "cube", "size": <feet> } } — sphere size is the radius (Fireball 20), cone/line size is the length (a 15-ft cone → 15, a 60-ft line → 60), cube size is the side (Thunderwave 15). For a cone, line or cube that starts at the creature, "range" is the same as the size. Keep "targets" as the usual estimate of how many creatures it catches.
  SAVING THROWS: give every creature "ext": { "saves": { "str": n, "dex": n, "con": n, "int": n, "wis": n, "cha": n } } with its real total bonus for each save: the "Saving Throws" line where the statblock lists one (2014 style), the "Save" column of the ability table (2024 style), otherwise the ability modifier. Keep "saveBonus" equal to the average of those six. On every save-forcing action add "ext": { "saveAbility": "dex" } (str/dex/con/int/wis/cha, from the text: "DC 15 Dexterity saving throw" gives "dex"); if a riderEffect uses a different save from the main one, also add "riderSave". A grapple that allows "a Strength or Dexterity saving throw" needs nothing extra.
  FLYING: "Speed 30 ft., fly 60 ft." gives "ext": { "speed": 30, "fly": 60 }.
  SPELLCASTERS: if a creature has a "Spellcasting" trait with spell slots (e.g. "1st level (4 slots): magic missile, shield"), do NOT turn its spells into separate actions. Put them in "ext": { "spellbook": { "slots": [<1st-level slots>, <2nd>, … up to 9 entries, 0 where none], "slotReset": "lr" (or "sr" for warlock Pact Magic), "spells": [ ... ] } } on the creature. Each spell is an ordinary action object (id, name, actionSlot 0/1/4 for action/bonus action/reaction, type, targets, target, dpr/toHit/useSaves/halfOnSave, buff, saveDC, amount, riderEffect, ext.range, ext.area…) WITHOUT "freq" or "condition", plus "level" (0 for cantrips), "concentration": true when the spell needs it, and "upcast": "<dice added per slot level above>" when it scales (Magic Missile "1d4 + 1", Cure Wounds "2d8", Burning Hands "1d6"). Cantrip damage uses the creature's level/CR scaling. Only include spells with a combat effect the schema can express (damage, healing, buffs, conditions); skip utility spells. Spells that only affect some creature types get "ext": { "targetTypes": ["humanoid"] } (Hold Person). Shield can be { "type": "template", "templateOptions": { "templateName": "Shield" }, "level": 1, "actionSlot": 4 }. Innate spellcasting ("3/day each: …") is NOT slots: keep those as normal limited-use actions. Weapon attacks and other non-spell abilities stay in "actions" as usual.

Action level (on an action object), any combination of:
  "ext": {
    "grapple": { "escapeDC": <number>, "maxSize": "<largest size it can grapple, e.g. Medium>", "restrains": <true if the statblock says the grappled target is also restrained, else false>, "dc": <ONLY if the target gets a saving throw to avoid the grapple; omit when the grapple is automatic on a hit> },
    "swallow": { "maxSize": "<largest size it can swallow>", "digest": "<damage dice the swallowed creature takes at the start of each of the swallower's turns, e.g. 2d6>", "capacity": <how many creatures it can hold at once, default 1>,
                 "regurgitate": { "threshold": <damage in a single turn from inside that forces the save>, "dc": <that save's DC>, "saveBonus": <the swallower's bonus for THAT save, computed from the relevant ability score + proficiency if proficient> } },
    "onlyIfEnemiesSurprised": true,  (the action only happens in round 1 when the creature's enemies are surprised — e.g. ambush traits)
    "successChance": <0-1, only for actions that need a check to work at all, e.g. Hide's Stealth check: chance = (21 + check bonus − DC) / 20, clamped to 0-1>
  }

How to model the common patterns:
  - "Bite... the target is grappled (escape DC X)" → put "ext.grapple" on that attack. Don't add a separate "Restrained" riderEffect for it; the grapple itself applies restrained when "restrains" is true.
  - "Swallow. The creature makes one bite attack against a [size] target it is grappling. If the attack hits, the target is also swallowed..." → a SEPARATE "atk" action with the bite's to-hit and damage plus "ext.swallow", in the SAME slot as the grappling attack and placed ABOVE it, both condition "default", freq "at will". The simulator only uses the swallow action in the share of turns where the creature actually has a valid grappled target, and falls through to the grappling attack otherwise — so do NOT invent a condition for it.
  - If a Multiattack includes a grappling attack plus other attacks, keep the grapple on its own action entry as above.
  - "On the first round of combat, the creature has advantage on attack rolls against any creature it surprised" → actionSlot -3 (Before the Encounter Starts), type "buff", target "self", buff { "duration": "1 round", "condition": "Attacks with Advantage" }, plus "ext": { "onlyIfEnemiesSurprised": true }.
  - Purely positional/sensory traits with no combat number (tremorsense, "moves toward vibration", burrowing) have no effect in the sim — omit them.
  - "Cunning Action" / Nimble Escape (Hide as a Bonus Action): model Hide as actionSlot 1, type "buff", target "self", buff { "duration": "1 round", "condition": "Invisible" }, with "ext": { "successChance": <Stealth check vs DC 15> }. Invisible gives advantage on its attacks and disadvantage on attacks against it. Dash and Disengage are movement-only and have no effect in the sim — omit them.

Example (a swallowing frog-like creature, not a real statblock):
{"type":"beast","cr":"2","src":"Custom","name":"Mire Gulper","count":1,"hp":39,"AC":11,"saveBonus":0.5,"ext":{"size":"Large"},"actions":[
  {"name":"Lurking Ambush","actionSlot":-3,"freq":"at will","condition":"default","targets":1,"type":"buff","target":"self","buff":{"duration":"1 round","condition":"Attacks with Advantage"},"ext":{"onlyIfEnemiesSurprised":true}},
  {"name":"Swallow","actionSlot":0,"freq":"at will","condition":"default","targets":1,"type":"atk","dpr":"2d6 + 2","toHit":4,"target":"enemy with most HP","ext":{"swallow":{"maxSize":"Medium","digest":"3d6","capacity":1,"regurgitate":{"threshold":12,"dc":12,"saveBonus":1}}}},
  {"name":"Bite","actionSlot":0,"freq":"at will","condition":"default","targets":1,"type":"atk","dpr":"2d6 + 2","toHit":4,"target":"enemy with most HP","ext":{"grapple":{"escapeDC":12,"maxSize":"Medium","restrains":true}}}
]}

Reference examples (already-converted real monsters — study the ordering, the hit-count multiattack, the recharge math, the legendary-action priority, the passive-trait slot, and (in the last two entries) the attack-scoped durations plus damage-modifier fields):

[{"type":"humanoid","cr":"2","src":"MM p.344","name":"Bandit Captain","count":1,"hp":65,"AC":15,"saveBonus":1,"actions":[{"name":"Scimitar","actionSlot":0,"freq":"at will","condition":"default","targets":1,"type":"atk","dpr":"1d6 + 3","toHit":5,"target":"enemy with most HP"}]},
{"type":"humanoid","cr":"1/8","src":"MM p.343","name":"Bandit","count":6,"hp":22,"AC":14,"saveBonus":0.0625,"actions":[{"name":"Scimitar","actionSlot":0,"freq":"at will","condition":"default","targets":1,"type":"atk","dpr":"1d6 + 2","toHit":"4","target":"enemy with most HP"}]},
{"type":"fiend","cr":"12","src":"Custom","name":"Ashclaw Dominator","count":1,"hp":230,"AC":18,"saveBonus":8,"actions":[
  {"name":"Infernal Breath","actionSlot":0,"freq":{"reset":"recharge","cooldownRounds":3},"condition":"is available","targets":4,"type":"atk","dpr":"8d6","toHit":16,"useSaves":true,"halfOnSave":true,"target":"enemy with most HP"},
  {"name":"Claw Flurry","actionSlot":0,"freq":"at will","condition":"default","targets":3,"type":"atk","dpr":"1d8 + 6","toHit":11,"target":"enemy with most HP"},
  {"name":"Rally Cry","actionSlot":2,"freq":"1/fight","condition":"enemy count multiple","targets":1,"type":"atk","dpr":"2d10 + 6","toHit":11,"target":"enemy with most HP"},
  {"name":"Tail Lash","actionSlot":2,"freq":"at will","condition":"default","targets":1,"type":"atk","dpr":"1d10 + 6","toHit":11,"target":"enemy with most HP"},
  {"name":"Magic Resistance","actionSlot":5,"freq":"at will","condition":"default","targets":1,"type":"buff","target":"self","buff":{"duration":"entire encounter","condition":"Saves with Advantage"}},
  {"name":"Resistant Hide","actionSlot":6,"freq":"at will","condition":"default","targets":1,"type":"buff","target":"self","buff":{"duration":"entire encounter","damageTakenMultiplier":0.5}}
]},
{"type":"celestial","cr":"7","src":"Custom","name":"Aegis Warden","count":1,"hp":110,"AC":17,"saveBonus":5,"actions":[
  {"name":"Radiant Mace","actionSlot":0,"freq":"at will","condition":"default","targets":1,"type":"atk","dpr":"2d6 + 4","toHit":8,"target":"enemy with most HP"},
  {"name":"Smite Charge","actionSlot":1,"freq":{"reset":"lr","uses":3},"condition":"default","targets":1,"type":"buff","target":"self","buff":{"duration":"until next attack made","damage":"3d8"}},
  {"name":"Deflect","actionSlot":4,"freq":{"reset":"lr","uses":3},"condition":"default","targets":1,"type":"buff","target":"self","buff":{"duration":"until next attack taken","ac":"4","damageReduction":5}}
]}]
Note how "Infernal Breath" (condition "is available") sits ABOVE "Claw Flurry" (condition "default") in slot 0 — this ensures the breath weapon is used the instant it's ready, and the sim only falls back to Claw Flurry on rounds when the breath is on cooldown. Same pattern with "Rally Cry" above "Tail Lash" in slot 2. "Magic Resistance" and "Resistant Hide" are passive traits living in slots 5/6 — note "damageTakenMultiplier":0.5 gives 50% damage resistance permanently. "Claw Flurry" is a 3-hit multiattack (targets: 3) with per-hit damage, not summed. In the Aegis Warden example, "Smite Charge" is a bonus action that only boosts the WARDEN'S own next attack (duration "until next attack made", self-targeted, adds flat bonus damage) — it's consumed the instant that next attack lands. "Deflect" is a reaction (slot 4) that only protects against the very next incoming attack (duration "until next attack taken", boosts AC and applies flat damageReduction), then disappears.

Now convert the statblock(s) the user gives you. Multiple statblocks in one message may be separated by blank lines or dashes - return one array entry per creature. Include ONLY actions the statblock actually describes, and order every slot's actions from most-conditional to most-generic. Output ONLY the JSON array.`;

/* ---------------------------------------------------------
   Validation — mirrors the enums of the day save-file format's
   src/model/enums.ts, so problems surface here instead of
   as a bare "Invalid schema" on the actual site.
--------------------------------------------------------- */
const VALID_CREATURE_TYPES = ['aberration','beast','celestial','construct','dragon','elemental','fey','fiend','giant','humanoid','monstrosity','ooze','plant','undead'];
const VALID_CR = ['0','1/8','1/4','1/2','1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18','19','20','21','22','23','24','25','26','27','28','29','30','—'];
const VALID_ENEMY_TARGETS = ['enemy with least HP','enemy with most HP','enemy with highest DPR','enemy with lowest AC','enemy with highest AC'];
const VALID_ALLY_TARGETS = ['ally with the least HP','ally with the most HP','ally with the highest DPR','ally with the lowest AC','ally with the highest AC','self'];
const VALID_CONDITIONS = ['default','ally at 0 HP','ally under half HP','is available','is under half HP','has no THP','not used yet','enemy count one','enemy count multiple'];
const VALID_CREATURE_CONDITIONS = ['Blinded','Frightened','Incapacitated','Invisible','Paralyzed','Petrified','Poisoned','Restrained','Stunned','Unconscious','Exhausted','Attacks with Advantage','Attacks with Disadvantage','Is attacked with Advantage','Is attacked with Disadvantage','Attacks and is attacked with Advantage','Attacks and saves with Disadvantage','Saves with Advantage','Save with Disadvantage'];
const VALID_BUFF_DURATIONS = ['until next attack made','until next attack taken','1 round','repeat the save each round','entire encounter'];
const VALID_FREQ_STRINGS = ['at will','1/fight','1/day'];

function isDiceFormula(v){
  if(typeof v === 'number') return !isNaN(v);
  if(typeof v !== 'string') return false;
  if(v.trim() === '') return false;
  if(!isNaN(+v)) return true;
  // permissive dice-notation check: numbers, d, +, -, *, /, spaces, parens
  // labelled dice like 1d6[HEX] are valid in the save format's dice
  return /^[\d\sd+\-*/().]+$/i.test(v.replace(/\[[^\]]*\]/g,'').trim());
}

function validateFreq(f){
  if(typeof f === 'string') return VALID_FREQ_STRINGS.includes(f);
  if(f && typeof f === 'object'){
    if(f.reset === 'sr' || f.reset === 'lr') return typeof f.uses === 'number' && f.uses >= 1;
    if(f.reset === 'recharge') return typeof f.cooldownRounds === 'number' && f.cooldownRounds >= 2;
  }
  return false;
}

function validateBuffObject(buff, issues, prefix, ax){
  if(!buff){ issues.push(`${prefix} is missing`); return; }
  if(!VALID_BUFF_DURATIONS.includes(buff.duration)) issues.push(`${prefix}.duration is not a recognized value`);
  if(buff.condition && !VALID_CREATURE_CONDITIONS.includes(buff.condition)) issues.push(`${prefix}.condition "${buff.condition}" is not recognized`);
  ['ac','toHit','damage','damageReduction','save'].forEach(f=>{
    if(buff[f] !== undefined && !isDiceFormula(buff[f])) issues.push(`${prefix}.${f} "${buff[f]}" doesn't look like a valid number or dice formula`);
  });
  ['damageMultiplier','damageTakenMultiplier'].forEach(f=>{
    if(buff[f] !== undefined){
      if(typeof buff[f] !== 'number') issues.push(`${prefix}.${f} must be a plain number (1 = no change, 0.5 = half, 2 = double) — not a dice string`);
      else if(buff[f] < 0) issues.push(`${prefix}.${f} is negative — multipliers should be >= 0 (1 = baseline)`);
    }
  });
  const hasEffect = ['ac','toHit','damage','damageReduction','damageMultiplier','damageTakenMultiplier','condition','save','noSpells'].some(f=>buff[f] !== undefined);
  // (speedMult, rollField, rollEcho, endConc, counterspell: docs/custom-mechanics.md D)
  if(!hasEffect && !(ax && (ax.teleport || ax.grantFly || ax.speedBonus || typeof ax.speedMult === 'number' || ax.rollField || ax.rollEcho || ax.endConc || ax.counterspell || ax.mirror || ax.concBonus || ax.stepAway || (ax.onHit && ax.onHit.noReactions) || ax.resist || ax.riposte || ax.brace || ax.spellbreaker || ax.extraAction || ax.grantsBuff))) issues.push(`${prefix} has a duration but no actual effect field (ac/toHit/damage/damageReduction/damageMultiplier/damageTakenMultiplier/condition) — it won't do anything`);
}

function validateAction(a, issues, prefix){
  if(!a.name || !String(a.name).trim()) issues.push(`${prefix}: missing/blank name`);
  if(typeof a.actionSlot !== 'number') issues.push(`${prefix}: actionSlot must be a number`);
  if(!validateFreq(a.freq)) issues.push(`${prefix}: invalid "freq" value`);
  if(!VALID_CONDITIONS.includes(a.condition)) issues.push(`${prefix}: condition "${a.condition}" is not a recognized value`);
  if(typeof a.targets !== 'number') issues.push(`${prefix}: targets must be a number`);

  if(a.type === 'atk'){
    if(!isDiceFormula(a.dpr)) issues.push(`${prefix}: dpr "${a.dpr}" doesn't look like a valid number or dice formula`);
    if(!isDiceFormula(a.toHit)) issues.push(`${prefix}: toHit "${a.toHit}" doesn't look like a valid number or dice formula`);
    if(!VALID_ENEMY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized enemy-target value`);
    if(!a.useSaves && a.targets === 1 && /\bx\s*\d|multiattack|\btwice\b|\bthree times\b/i.test(a.name||'')){
      issues.push(`${prefix}: name suggests a multiattack, but "targets" is 1 — for a non-save attack, "targets" should equal the number of hits (e.g. 3 for a 3-attack multiattack), with "dpr" as the damage of a single hit.`);
    }
    if(a.riderEffect){
      if(typeof a.riderEffect.dc !== 'number') issues.push(`${prefix}: riderEffect.dc must be a number`);
      validateBuffObject(a.riderEffect.buff, issues, `${prefix}: riderEffect.buff`, a.ext);
    }
  } else if(a.type === 'heal'){
    if(!isDiceFormula(a.amount)) issues.push(`${prefix}: amount "${a.amount}" doesn't look like a valid number or dice formula`);
    if(!VALID_ALLY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized ally-target value`);
  } else if(a.type === 'buff'){
    if(!VALID_ALLY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized ally-target value (buffs can only target allies/self — enemy targets need type "debuff" instead)`);
    validateBuffObject(a.buff, issues, `${prefix}: buff`, a.ext);
  } else if(a.type === 'debuff'){
    if(!VALID_ENEMY_TARGETS.includes(a.target)) issues.push(`${prefix}: target "${a.target}" is not a recognized enemy-target value`);
    if(typeof a.saveDC !== 'number') issues.push(`${prefix}: saveDC must be a number`);
    validateBuffObject(a.buff, issues, `${prefix}: buff`, a.ext);
  } else {
    issues.push(`${prefix}: unrecognized action type "${a.type}"`);
  }
}

function validateOrdering(m, issues){
  // Mirrors simulation.ts: for each actionSlot, the sim filters that slot's
  // actions in array order and uses ONLY the first usable+matching one.
  // A "default" action sitting above other actions in the same slot will
  // always win and starve everything below it.
  const bySlot = {};
  (m.actions||[]).forEach((a,idx)=>{
    if(typeof a.actionSlot !== 'number' || (a.ext && a.ext.wtOnly)) return;
    (bySlot[a.actionSlot] = bySlot[a.actionSlot] || []).push({idx, a});
  });
  Object.entries(bySlot).forEach(([slot, list])=>{
    if(list.length < 2) return;
    // Only an AT-WILL "default" action blocks what's below it forever; a limited-use one
    // stops matching once spent, so the actions under it still get their turn afterwards.
    // gated forge actions (swallow, ambush-only) don't always apply, so they never block what's below
    const isGated = a => !!(a.ext && (a.ext.swallow || a.ext.onlyIfEnemiesSurprised || a.ext.resource || a.ext.requiresBuff));   // a shared pool runs dry, a needed buff may be down
    const blocking = list.filter(e=>e.a.condition === 'default' && e.a.freq === 'at will' && !isGated(e.a));
    if(blocking.length > 1){
      issues.push(`Slot ${slot} has ${blocking.length} at-will actions with condition "default" (${blocking.map(e=>e.a.name).join(', ')}) — only the first will ever fire, the rest are permanently dead.`);
    }
    list.forEach((entry, i)=>{
      if(entry.a.condition === 'default' && entry.a.freq === 'at will' && !isGated(entry.a) && i < list.length - 1){
        const shadowed = list.slice(i+1).map(e=>e.a.name).join(', ');
        issues.push(`"${entry.a.name}" (slot ${slot}) has condition "default" but sits above ${list.length - 1 - i} other action(s) in that slot (${shadowed}) — it's at will, so it fires every round and those actions will never trigger. Move it to the bottom of the slot (↓).`);
      }
    });
  });
}

function validateExt(m, issues){
  const acts = m.actions || [];
  const SZ = ['Tiny','Small','Medium','Large','Huge','Gargantuan'];
  if(m.ext && m.ext.size && !SZ.includes(m.ext.size)) issues.push(`Size "${m.ext.size}" isn't one of ${SZ.join(', ')}`);
  acts.forEach(a=>{
    const ex = a.ext; if(!ex) return;
    const nm = a.name || 'unnamed';
    if(ex.saveAbility && !['str','dex','con','int','wis','cha'].includes(ex.saveAbility)) issues.push(`"${nm}": saving throw must be str, dex, con, int, wis or cha`);
    if(ex.area && !['sphere','cone','line','cube','emanation'].includes(ex.area.shape)) issues.push(`"${nm}": area shape must be sphere, cone, line, cube or emanation`);
    if(ex.area && !(a.useSaves || a.type === 'debuff')) issues.push(`"${nm}": an area only applies to save-based attacks and debuffs`);
    if(ex.successChance !== undefined && !(typeof ex.successChance === 'number' && ex.successChance >= 0 && ex.successChance <= 1)) issues.push(`"${nm}": success chance must be between 0 and 1`);
    // d20 fields and the other Sevrin words (docs/custom-mechanics.md D)
    if(ex.rollField){
      const F = ex.rollField, KINDS = ['attack','save','check'];
      if(!F.map || typeof F.map !== 'object' || !Object.keys(F.map).length || Object.keys(F.map).some(k=>!(+k >= 1 && +k <= 20) || !(+F.map[k] >= 1 && +F.map[k] <= 20))) issues.push(`"${nm}": a d20 field needs a map of natural results (1-20) to numbers (1-20)`);
      if(!Array.isArray(F.kinds) || !F.kinds.length || F.kinds.some(k=>!KINDS.includes(k))) issues.push(`"${nm}": a d20 field's kinds must be attack, save and/or check`);
      if(!F.all && !(F.radius > 0)) issues.push(`"${nm}": a d20 field needs a radius or "all"`);
      if(!(F.lasts === 'conc' || F.lasts === 'lair' || F.lasts === 'fight' || (typeof F.lasts === 'number' && F.lasts >= 1))) issues.push(`"${nm}": a d20 field lasts 'conc', 'lair', 'fight' or a number of rounds`);
      if(F.lasts === 'conc' && !ex.conc) issues.push(`"${nm}": a d20 field held by concentration needs the action to be a concentration one`);
    }
    if(typeof ex.speedMult === 'number' && !(ex.speedMult >= 0 && ex.speedMult <= 1)) issues.push(`"${nm}": a speed multiplier must be between 0 and 1`);
    if(ex.lasts !== undefined && !['startNext','endNext'].includes(ex.lasts)) issues.push(`"${nm}": "lasts" must be startNext or endNext`);
    if(ex.targetIf !== undefined && ex.targetIf !== 'concentrating') issues.push(`"${nm}": "targetIf" can only be concentrating`);
    if(ex.resource && !(m.ext && m.ext.resources && m.ext.resources[ex.resource])) issues.push(`"${nm}": it spends from "${ex.resource}", which is not one of this creature's pools`);
    if(ex.grapple){
      if(typeof ex.grapple.escapeDC !== 'number') issues.push(`"${nm}": grapple needs a numeric escape DC`);
      if(ex.grapple.maxSize && !SZ.includes(ex.grapple.maxSize)) issues.push(`"${nm}": grapple max size isn't a valid size`);
    }
    if(ex.swallow){
      if(a.type !== 'atk') issues.push(`"${nm}": swallow only works on an attack`);
      if(!acts.some(b=>b.ext && b.ext.grapple)) issues.push(`"${nm}": swallows a grappled creature, but none of this creature's attacks grapple — it will never fire`);
      if(ex.swallow.digest !== undefined && !isDiceFormula(ex.swallow.digest)) issues.push(`"${nm}": damage inside "${ex.swallow.digest}" isn't a valid dice formula`);
      const r = ex.swallow.regurgitate;
      if(r && r.threshold !== undefined && typeof r.dc !== 'number') issues.push(`"${nm}": regurgitation has a damage threshold but no save DC`);
      const sameSlot = acts.filter(b=>b.actionSlot === a.actionSlot);
      if(sameSlot.indexOf(a) === sameSlot.length - 1 && sameSlot.length > 1) issues.push(`"${nm}": swallow is the last action in its slot — put it ABOVE the grappling attack, so the creature swallows when it has someone grappled and attacks otherwise`);
    }
  });
}

function validateMonster(m){
  const issues = [];
  if((m.actions||[]).some(a=>a.ext && a.ext.fromSpellbook)) m = Object.assign({}, m, { actions: m.actions.filter(a=>!(a.ext && a.ext.fromSpellbook)) });
  if(!m.name || !String(m.name).trim()) issues.push('Monster name is blank');
  if(m.type && !VALID_CREATURE_TYPES.includes(m.type)) issues.push(`Creature type "${m.type}" is not recognized`);
  if(m.cr && !VALID_CR.includes(String(m.cr))) issues.push(`CR "${m.cr}" is not a recognized value`);
  if(typeof m.hp !== 'number') issues.push('HP must be a number');
  if(typeof m.AC !== 'number') issues.push('AC must be a number');
  if(typeof m.saveBonus !== 'number') issues.push('Save Bonus must be a number');
  if(typeof m.count !== 'number') issues.push('Count must be a number');
  (m.actions||[]).forEach((a,i)=>{ if(a.type !== 'template') validateAction(a, issues, `Action ${i+1} (${a.name||'unnamed'})`); });
  validateOrdering(m, issues);
  validateExt(m, issues);
  validateSpellbook(m, issues);
  // custom mechanics (ext.traits, an action's ext.req): the engine's own vocabulary check, so the Forge refuses exactly what the War Table would skip
  if(m.ext && (m.ext.traits !== undefined || m.ext.traitsV !== undefined || (m.actions || []).some(a=>a.ext && a.ext.req)) && typeof TacEngine !== 'undefined' && TacEngine.validateTraits)
    TacEngine.validateTraits(m.ext, m.actions || []).forEach(w=>issues.push(w));
  return issues;
}

function sanitizeMonster(m){
  // Drop obviously-junk placeholder actions (blank name with zero dpr/toHit) —
  // these come from over-eager slot padding and should never have been generated.
  m.actions = (m.actions||[]).filter(a=>{
    const blankName = !a.name || !String(a.name).trim();
    const zeroAtk = a.type==='atk' && (a.dpr===0 || a.dpr==='0') && (a.toHit===0 || a.toHit==='0');
    return !(blankName && zeroAtk);
  });
  return m;
}

/* ---------------------------------------------------------
   Visual action editor
--------------------------------------------------------- */
const SLOT_DEFS = [
  {v:0,  label:'Action'},
  {v:1,  label:'Bonus Action'},
  {v:4,  label:'Reaction'},
  {v:2,  label:'Legendary Action'},
  {v:3,  label:'Lair Action'},
  {v:5,  label:'Other 1 (passive)'},
  {v:6,  label:'Other 2 (passive)'},
  {v:-3, label:'Before the encounter starts'},
  {v:-1, label:'When reduced to 0 HP'},
  {v:-2, label:'When it drops an enemy to 0 HP'},
];
const SLOT_LABEL = Object.fromEntries(SLOT_DEFS.map(s=>[s.v, s.label]));
const TYPE_LABELS = { atk:'Attack / damage', heal:'Heal', buff:'Buff (self or ally)', debuff:'Debuff (enemy, save-based)' };
const CONDITION_LABELS = {
  'default':'Always (fallback)',
  'is available':'Is available (e.g. recharge ready)',
  'not used yet':'Not used yet this fight',
  'is under half HP':'This creature is under half HP',
  'has no THP':'This creature has no temp HP',
  'ally at 0 HP':'An ally is at 0 HP',
  'ally under half HP':'An ally is under half HP',
  'enemy count one':'Only one enemy left',
  'enemy count multiple':'Multiple enemies left',
};
const FREQ_KINDS = [
  ['at will','At will'], ['1/fight','Once per fight'], ['1/day','Once per day'],
  ['recharge','Recharge (cooldown)'], ['sr','Uses per short rest'], ['lr','Uses per long rest'],
];
const openActions = new Set();
const openJson = new Set();

function freqKind(f){
  if(typeof f === 'string') return f;
  if(f && f.reset) return f.reset;
  return 'at will';
}
function freqLabel(f){
  if(typeof f === 'string') return f === 'at will' ? 'at will' : f === '1/fight' ? '1/fight' : '1/day';
  if(f?.reset === 'recharge') return `recharge every ${f.cooldownRounds} rds`;
  if(f?.reset === 'sr') return `${f.uses}/short rest`;
  if(f?.reset === 'lr') return `${f.uses}/long rest`;
  return '?';
}
function describeBuff(b){
  if(!b) return 'no effect';
  const parts = [];
  const sign = v => (typeof v === 'number' || /^\d/.test(String(v))) ? '+'+v : v;
  if(b.ac !== undefined) parts.push(`${sign(b.ac)} AC`);
  if(b.toHit !== undefined) parts.push(`${sign(b.toHit)} to hit`);
  if(b.save !== undefined) parts.push(`${sign(b.save)} to saves`);
  if(b.damage !== undefined) parts.push(`${sign(b.damage)} dmg`);
  if(b.damageReduction !== undefined) parts.push(`−${b.damageReduction} dmg taken/hit`);
  if(b.damageMultiplier !== undefined) parts.push(`×${b.damageMultiplier} dmg dealt`);
  if(b.damageTakenMultiplier !== undefined) parts.push(`×${b.damageTakenMultiplier} dmg taken`);
  if(b.condition) parts.push(b.condition);
  return (parts.join(', ') || 'no effect') + ` (${b.duration || '?'})`;
}
function describeAction(a){
  if(a.type === 'template') return `Built-in template: ${a.templateOptions?.templateName || '?'}`;
  const bits = [];
  if(a.type === 'atk'){
    if(a.useSaves) bits.push(`DC ${a.toHit} ${a.ext && a.ext.saveAbility ? a.ext.saveAbility.toUpperCase() + ' ' : ''}save, ${a.dpr} dmg${a.halfOnSave?' (half on save)':''} · up to ${a.targets} target${a.targets==1?'':'s'}`);
    else bits.push(`${a.targets > 1 ? a.targets+' hits × ' : ''}${a.dpr} dmg · +${String(a.toHit).replace(/^\+/,'')} to hit`);
    if(a.riderEffect) bits.push(`+ ${describeBuff(a.riderEffect.buff)}`);
  } else if(a.type === 'heal'){
    bits.push(`heals ${a.amount}${a.tempHP?' temp HP':''}`);
  } else if(a.type === 'buff'){
    bits.push(describeBuff(a.buff));
  } else if(a.type === 'debuff'){
    bits.push(`DC ${a.saveDC} ${a.ext && a.ext.saveAbility ? a.ext.saveAbility.toUpperCase() + ' ' : ''}save → ${describeBuff(a.buff)}`);
  }
  bits.push(...extBits(a));
  bits.push(freqLabel(a.freq));
  if(a.condition && a.condition !== 'default') bits.push(`when: ${a.condition}`);
  return bits.join(' · ');
}
/* the War Table mechanics on an action, in a few words each */
function extBits(a){
  const bits = [];
  const ex = a.ext || {};
  if(ex.grapple) bits.push(`grapples (escape DC ${ex.grapple.escapeDC ?? '?'})`);
  if(ex.swallow) bits.push(`swallows ≤${ex.swallow.maxSize || 'Medium'}${ex.swallow.digest ? `, ${ex.swallow.digest}/turn inside` : ''}${ex.swallow.regurgitate?.threshold ? `, regurgitates on ${ex.swallow.regurgitate.threshold}+ (DC ${ex.swallow.regurgitate.dc ?? '?'})` : ''}`);
  if(ex.onlyIfEnemiesSurprised) bits.push('only if enemies surprised');
  if(ex.successChance !== undefined) bits.push(`works ${Math.round(ex.successChance*100)}% of the time`);
  if(ex.sneak) bits.push('Sneak Attack');
  if(ex.onHit && ex.onHit.vex) bits.push('Vex');
  if(ex.leap) bits.push('leaps');
  if(ex.dot) bits.push(`${ex.dot.dice} each turn`);
  if(ex.arc) bits.push(`then ${ex.arc} as a bonus action`);
  if(ex.speedBonus) bits.push(`${ex.speedBonus > 0 ? '+' : ''}${ex.speedBonus} ft speed`);
  if(ex.mirror) bits.push(`${ex.mirror} duplicates`);
  if(ex.onHit && ex.onHit.push) bits.push(`pushes ${ex.onHit.push} ft`);
  if(ex.legendaryCost > 1) bits.push(`costs ${ex.legendaryCost} legendary actions`);
  if(ex.selfOnly) bits.push('self only');
  if(ex.stepAway) bits.push(`steps ${ex.stepAway} ft away when a foe ends its turn next to it`);
  if(ex.loseAction) bits.push('costs its action');
  if(ex.damageType) bits.push(ex.damageType);
  if(ex.saveOnDamage) bits.push('save again when hurt');
  if(ex.minCatch) bits.push(`needs ${ex.minCatch}+ enemies`);
  if(ex.wtWhen === 'losing') bits.push('when losing');
  if(a.type === 'debuff' && ex.speedBonus < 0) bits.push(ex.speedBonus <= -60 ? 'stops movement' : `speed ${ex.speedBonus} ft`);
  if(a.type === 'debuff' && ex.onHit && ex.onHit.noReactions) bits.push('no reactions');
  if(ex.onHit && ex.onHit.drain) bits.push('drains');
  if(ex.zone && ex.zone.difficult) bits.push('difficult terrain');
  if(ex.zone && ex.zone.fog) bits.push('blocks sight');
  if(ex.endsOnDamage) bits.push('ends on damage');
  if(ex.teleport) bits.push(`teleports ${ex.teleport} ft`);
  if(ex.grantFly) bits.push(`fly ${ex.grantFly} ft`);
  if(ex.pool) bits.push(`pool of ${ex.pool.dice}d${ex.pool.die || 6}`);
  if(ex.aid) bits.push('+max HP');
  if(ex.retaliate) bits.push(`${ex.retaliate.dmg}${ex.retaliate.perLevel ? '/slot level' : ''} back at melee attackers`);
  if(ex.tempBuff && ex.tempBuff.ac) bits.push(`+${ex.tempBuff.ac} AC while temp HP lasts`);
  if(ex.bolt) bits.push(ex.bolt.effect && ex.bolt.effect.slowHalf ? `halves speed a hit while ${ex.bolt.resource} lasts` : `+${ex.bolt.dice} a hit while ${ex.bolt.resource} lasts`);
  if(ex.seq) bits.push(`${ex.seq.length} unlike swings`);
  if(ex.nearBonus) bits.push(`+${ex.nearBonus.dice} within ${ex.nearBonus.within} ft`);
  if(ex.coin){ const w = o => (o && (o.miss ? 'the attack misses' : (o.buff && o.buff.condition ? o.buff.condition.replace('Attacks with ', '').toLowerCase() : '') + (o.hitDmg ? ' +' + o.hitDmg : ''))) || 'nothing'; bits.push(`coin flip: heads ${w(ex.coin.heads)}, tails ${w(ex.coin.tails)}`); }
  if(ex.wtOnly) bits.push('War Table only');
  if(ex.wtSkip) bits.push('export only');
  if(typeof ex.range === 'number') bits.push(ex.range <= 5 ? 'melee' : `${ex.range} ft`);
  return bits;
}
function spellIssues(a){
  if(a.type === 'template') return [];
  const out = [];
  validateAction(Object.assign({}, a, { freq: 'at will', condition: 'default', actionSlot: typeof a.actionSlot === 'number' ? a.actionSlot : 0 }), out, '');
  return out.map(x=>x.replace(/^: /,''));
}
function actionIssues(a){
  if(a.type === 'template') return [];
  const out = [];
  validateAction(a, out, '');
  return out.map(s=>s.replace(/^: /,''));
}

function opts(list, cur){
  return list.map(([v,l])=>`<option value="${escapeAttr(String(v))}" ${String(v)===String(cur)?'selected':''}>${escapeHtml(l)}</option>`).join('');
}
function dataAttrs(mi, aid, k, kind, re){
  return `data-mi="${mi}" data-aid="${aid}" data-k="${k}" data-kind="${kind}"${re?' data-re="1"':''}`;
}
function fInput(label, mi, aid, k, kind, val, help, cls){
  const v = (val === undefined || val === null) ? '' : val;
  return `<div class="ae-f ${cls||''}"><label>${label}</label><input ${dataAttrs(mi,aid,k,kind)} value="${escapeAttr(String(v))}">${help?`<div class="help">${help}</div>`:''}</div>`;
}
function fSelect(label, mi, aid, k, kind, list, cur, re, help, cls){
  return `<div class="ae-f ${cls||''}"><label>${label}</label><select ${dataAttrs(mi,aid,k,kind,re)}>${opts(list,cur)}</select>${help?`<div class="help">${help}</div>`:''}</div>`;
}
function fCheck(label, mi, aid, k, checked){
  return `<label class="ae-check"><input type="checkbox" ${dataAttrs(mi,aid,k,'bool',true)} ${checked?'checked':''}> ${label}</label>`;
}

function buffEditor(mi, aid, prefix, b){
  b = b || {};
  return `<div class="ae-grid">
    ${fSelect('Duration', mi, aid, prefix+'.duration', 'str', VALID_BUFF_DURATIONS.map(d=>[d,d]), b.duration)}
    ${fSelect('Condition', mi, aid, prefix+'.condition', 'optstr', [['','— none —'], ...VALID_CREATURE_CONDITIONS.map(c=>[c,c])], b.condition||'')}
    ${fInput('AC bonus', mi, aid, prefix+'.ac', 'optdice', b.ac, 'e.g. 2 or -2')}
    ${fInput('To-hit bonus', mi, aid, prefix+'.toHit', 'optdice', b.toHit, 'e.g. 2 or 1d4')}
    ${fInput('Bonus damage', mi, aid, prefix+'.damage', 'optdice', b.damage, 'Added to its attacks')}
    ${fInput('Damage reduction', mi, aid, prefix+'.damageReduction', 'optdice', b.damageReduction, 'Flat, per hit taken')}
    ${fInput('Saving throw bonus', mi, aid, prefix+'.save', 'optdice', b.save, 'Bless +1d4, Mind Sliver -1d4')}
    ${fInput('Damage dealt ×', mi, aid, prefix+'.damageMultiplier', 'optnum', b.damageMultiplier, '1 normal · 1.5 = +50%')}
    ${fInput('Damage taken ×', mi, aid, prefix+'.damageTakenMultiplier', 'optnum', b.damageTakenMultiplier, '0.5 resist · 2 vulnerable')}
  </div>`;
}

function spellFields(mi, a){
  if(!isSB(mi)) return '';
  const lvls = [[0,'Cantrip']].concat([1,2,3,4,5,6,7,8,9].map(l=>[l,'Level '+l]));
  return `<div class="ae-grid">
    ${fSelect('Spell level', mi, a.id, '__spLevel', 'str', lvls, a.level || 0, true)}
    ${a.level ? fInput('Upcast: extra per slot level', mi, a.id, '__spUpcast', 'str', a.upcast || '', 'e.g. 1d8. Blank = no benefit') : ''}
    ${a.level && (a.type === 'debuff' || a.type === 'buff' || a.type === 'heal') ? fInput('Extra targets per higher slot', mi, a.id, '__spUpT', 'str', a.upcastTargets || '', 'Hold Person: 1') : ''}
    ${a.level ? fCheck('Concentration', mi, a.id, '__spConc', !!a.concentration) : ''}
  </div>`;
}
function actionForm(mi, a){
  if(a.type === 'template' && isSB(mi)){
    return `<div class="ae-form"><div class="help" style="margin-top:8px;font-size:13px;color:var(--parchment-faint);">Built-in template: ${escapeHtml(a.templateOptions?.templateName||'?')}.</div>${spellFields(mi, a)}</div>`;
  }
  if(a.type === 'template'){
    return `<div class="ae-form"><div class="help" style="margin-top:8px;font-size:13px;color:var(--parchment-faint);">This uses one of the save format's built-in templates (${escapeHtml(a.templateOptions?.templateName||'?')}). Only its frequency and condition are editable here; use Advanced JSON for anything else.</div>
      <div class="ae-grid">${freqFields(mi,a)}${fSelect('Use when', mi, a.id, 'condition', 'str', VALID_CONDITIONS.map(c=>[c, CONDITION_LABELS[c]||c]), a.condition)}</div></div>`;
  }
  const isEnemyT = a.type === 'atk' || a.type === 'debuff';
  const targetList = (isEnemyT ? VALID_ENEMY_TARGETS : VALID_ALLY_TARGETS).map(t=>[t,t]);
  let countLabel = 'Targets', countHelp = '';
  if(a.type === 'atk' && !a.useSaves){ countLabel = 'Number of hits'; countHelp = 'Multiattack: 3 attacks = 3'; }
  else if(a.type === 'atk' || a.type === 'debuff'){ countLabel = 'Creatures caught'; countHelp = 'Each rolls its own save'; }

  let typeFields = '';
  if(a.type === 'atk'){
    const rider = a.riderEffect;
    typeFields = `
      <div class="ae-seg">
        <button data-mi="${mi}" data-aid="${a.id}" data-seg="useSaves" data-val="0" class="${!a.useSaves?'on':''}">Attack roll</button>
        <button data-mi="${mi}" data-aid="${a.id}" data-seg="useSaves" data-val="1" class="${a.useSaves?'on':''}">Saving throw</button>
      </div>
      <div class="ae-grid">
        ${fInput(a.useSaves ? 'Save DC' : 'To-hit bonus', mi, a.id, 'toHit', 'dice', a.toHit)}
        ${a.useSaves ? fSelect('Saving throw', mi, a.id, '__saveAb', 'str', SAVE_OPTS, (a.ext && a.ext.saveAbility) || '') : ''}
        ${fInput(a.useSaves ? 'Damage' : 'Damage per hit', mi, a.id, 'dpr', 'dice', a.dpr, 'e.g. 2d6 + 3, or an average like 8.5')}
        ${a.useSaves ? fCheck('Half damage on a save', mi, a.id, 'halfOnSave', !!a.halfOnSave) : ''}
      </div>
      <div class="ae-sub">
        ${fCheck('Also applies a lingering effect on hit / failed save', mi, a.id, '__riderOn', !!rider)}
        ${rider ? `
          <div class="ae-grid">
            ${fCheck('Same roll as the main effect', mi, a.id, '__riderSame', rider.dc === 99)}
            ${rider.dc !== 99 ? fInput('Separate save DC', mi, a.id, 'riderEffect.dc', 'num', rider.dc) : ''}
            ${rider.dc !== 99 ? fSelect('Its saving throw', mi, a.id, '__riderSave', 'str', SAVE_OPTS, (a.ext && a.ext.riderSave) || '') : ''}
          </div>
          ${buffEditor(mi, a.id, 'riderEffect.buff', rider.buff)}` : ''}
      </div>`;
  } else if(a.type === 'heal'){
    typeFields = `<div class="ae-grid">
      ${fInput('Amount healed', mi, a.id, 'amount', 'dice', a.amount, 'e.g. 2d8 + 3')}
      ${fCheck('Grants temporary HP instead', mi, a.id, 'tempHP', !!a.tempHP)}
    </div>`;
  } else if(a.type === 'buff'){
    typeFields = `<div class="ae-sub"><div class="ae-sub-title">Effect</div>${buffEditor(mi, a.id, 'buff', a.buff)}</div>`;
  } else if(a.type === 'debuff'){
    typeFields = `<div class="ae-grid">${fInput('Save DC', mi, a.id, 'saveDC', 'num', a.saveDC)}${fSelect('Saving throw', mi, a.id, '__saveAb', 'str', SAVE_OPTS, (a.ext && a.ext.saveAbility) || '')}</div>
      <div class="ae-sub"><div class="ae-sub-title">Effect on a failed save</div>${buffEditor(mi, a.id, 'buff', a.buff)}</div>`;
  }

  const sb = isSB(mi);
  return `<div class="ae-form">
    <div class="ae-grid">
      ${fInput('Name', mi, a.id, 'name', 'str', a.name, '', 'wide')}
      ${fSelect('Type', mi, a.id, '__type', 'str', Object.entries(TYPE_LABELS), a.type, true)}
      ${fSelect(sb ? 'Casting time' : 'Slot', mi, a.id, 'actionSlot', 'num', (sb ? SLOT_DEFS.filter(s=>[0,1,4].includes(s.v)) : SLOT_DEFS).map(s=>[s.v, s.label]), a.actionSlot, true)}
      ${sb ? '' : fSelect('Use when', mi, a.id, 'condition', 'str', VALID_CONDITIONS.map(c=>[c, CONDITION_LABELS[c]||c]), a.condition)}
      ${fSelect('Aim at', mi, a.id, 'target', 'str', targetList, a.target)}
      ${fInput(countLabel, mi, a.id, 'targets', 'int', a.targets, countHelp)}
      ${sb ? '' : freqFields(mi, a)}
    </div>
    ${spellFields(mi, a)}
    ${typeFields}
    ${mechanicsPanel(mi, a)}
  </div>`;
}

const SIZE_OPTS = ['Tiny','Small','Medium','Large','Huge','Gargantuan'].map(z=>[z,z]);
function mechanicsPanel(mi, a){
  const ex = a.ext || {};
  const g = ex.grapple, sw = ex.swallow;
  let html = `<div class="ae-sub"><div class="ae-sub-title">Special mechanics <span class="ext-note">used by the War Table; the export leaves them out</span></div>`;
  if(a.type === 'atk'){
    html += fCheck('Grapples the target on a hit', mi, a.id, '__grappleOn', !!g);
    if(g) html += `<div class="ae-grid">
      ${fInput('Escape DC', mi, a.id, 'ext.grapple.escapeDC', 'num', g.escapeDC)}
      ${fSelect('Max target size', mi, a.id, 'ext.grapple.maxSize', 'str', SIZE_OPTS, g.maxSize || 'Medium')}
      ${fInput('Save DC to avoid', mi, a.id, 'ext.grapple.dc', 'optnum', g.dc, 'Blank = automatic on hit')}
      ${fCheck('Grappled target is restrained', mi, a.id, 'ext.grapple.restrains', g.restrains !== false)}
    </div>`;
    html += fCheck('Swallows a creature it is grappling (this attack is used on the grappled target)', mi, a.id, '__swallowOn', !!sw);
    if(sw) html += `<div class="ae-grid">
      ${fSelect('Max size swallowed', mi, a.id, 'ext.swallow.maxSize', 'str', SIZE_OPTS, sw.maxSize || 'Medium')}
      ${fInput('Damage each turn inside', mi, a.id, 'ext.swallow.digest', 'optdice', sw.digest, 'e.g. 2d6 (acid)')}
      ${fInput('Can hold at once', mi, a.id, 'ext.swallow.capacity', 'int', sw.capacity || 1)}
      ${fInput('Regurgitate if it takes', mi, a.id, 'ext.swallow.regurgitate.threshold', 'optnum', sw.regurgitate?.threshold, 'damage in one turn from inside')}
      ${fInput('…then makes a save, DC', mi, a.id, 'ext.swallow.regurgitate.dc', 'optnum', sw.regurgitate?.dc)}
      ${fInput('Its bonus to that save', mi, a.id, 'ext.swallow.regurgitate.saveBonus', 'optnum', sw.regurgitate?.saveBonus, 'Blank = its save bonus')}
    </div>`;
  }
  html += fCheck('Only when the enemies are surprised (round 1)', mi, a.id, '__ambush', !!ex.onlyIfEnemiesSurprised);
  const oh = ex.onHit || {};
  if(a.type === 'atk' && !a.useSaves){
    html += `<div class="ae-grid">
      ${fInput('War Table damage', mi, a.id, 'ext.wtDpr', 'optdice', ex.wtDpr, 'What the War Table rolls, when "Damage" above folds in an average (e.g. 1d8 + 4 without Sneak Attack). Blank = same as Damage.')}
      ${fInput('Slows the target (ft)', mi, a.id, 'ext.onHit.slow', 'optnum', oh.slow, 'Ray of Frost, Slow mastery: speed down until your next turn')}
      ${fInput('Splash to a 2nd enemy within 5 ft', mi, a.id, 'ext.onHit.splash.dmg', 'optdice', oh.splash && oh.splash.dmg, 'Green-Flame Blade: e.g. 4')}
      ${fInput('Ongoing damage after a hit', mi, a.id, 'ext.onHit.dot.dice', 'optdice', oh.dot && oh.dot.dice, 'Damage at the start of each of its turns while concentrating')}
    </div>
    ${fCheck('Sneak Attack can apply (finesse or ranged weapon)', mi, a.id, '__x:sneak', !!ex.sneak)}
    ${fCheck('Vex mastery: a damaging hit gives advantage on your next attack against that target', mi, a.id, '__x:onHit.vex', !!oh.vex)}
    ${fCheck('Target can\'t take reactions after a hit (Shocking Grasp)', mi, a.id, '__x:onHit.noReactions', !!oh.noReactions)}
    ${fCheck('Leaps to another target within 30 ft on doubles (Chromatic Orb)', mi, a.id, '__x:leap', !!ex.leap)}`;
  }
  if(a.type === 'atk'){
    html += `<div class="ae-grid">${fInput('Damage type', mi, a.id, 'ext.damageType', 'optstr', ex.damageType, 'fire · "slashing + fire" for both · "acid/cold/fire" when the attacker picks (Chromatic Orb). Resistances and immunities use it (War Table).')}
      ${fCheck('Magical (beats resistance to nonmagical weapons)', mi, a.id, '__x:magical', !!ex.magical || !!a.level)}</div>`;
    html += `<div class="ae-grid">${fInput('Damage if the target is hurt', mi, a.id, 'ext.dprIfHurt', 'optdice', ex.dprIfHurt, 'Toll the Dead: 1d12 against a creature below max HP')}
      ${fInput('Pushes the target (ft)', mi, a.id, 'ext.onHit.push', 'optnum', oh.push, a.useSaves ? 'On a failed save (Thunderwave 10, Telekinetic Shove 5). War Table: stops at walls and creatures; off a ledge it falls.' : 'On a hit (Shove, Tavern Brawler, Push mastery)')}</div>
    ${fCheck('Heals the attacker for the damage dealt (Vampiric Bite, drain)', mi, a.id, '__x:onHit.drain', !!oh.drain)}`;
  }
  if((a.type === 'atk' || a.type === 'debuff') && ex.area){
    html += `${fCheck('Leaves difficult terrain in the area while concentrating (Entangle, Spike Growth)', mi, a.id, '__x:zone.difficult', !!(ex.zone && ex.zone.difficult))}
    ${fCheck('Heavily obscures the area: nobody sees in, out or through (Fog Cloud, War Table)', mi, a.id, '__x:zone.fog', !!(ex.zone && ex.zone.fog))}`;
  }
  if(a.type === 'debuff'){
    html += fCheck('Ends early if the target takes damage (Suggestion, Sleep)', mi, a.id, '__x:endsOnDamage', !!ex.endsOnDamage);
  }
  if(a.type === 'heal'){
    html += `<div class="ae-grid">
      ${fInput('Dice pool size', mi, a.id, 'ext.pool.dice', 'optnum', ex.pool && ex.pool.dice, 'Healing Light: 1 + warlock level d6s per long rest (War Table spends what the wound needs)')}
      ${ex.pool ? fInput('Pool die', mi, a.id, 'ext.pool.die', 'optnum', ex.pool.die, 'd6 = 6') : ''}
      ${ex.pool ? fInput('Most dice per use', mi, a.id, 'ext.pool.maxPer', 'optnum', ex.pool.maxPer, 'Healing Light: Charisma modifier') : ''}
      ${a.tempHP ? fInput('Damage to melee attackers while temp HP lasts', mi, a.id, 'ext.retaliate.dmg', 'optnum', ex.retaliate && ex.retaliate.dmg, 'Armor of Agathys: 5 cold') : ''}
      ${a.tempHP ? fInput('AC bonus while temp HP lasts', mi, a.id, 'ext.tempBuff.ac', 'optnum', ex.tempBuff && ex.tempBuff.ac, 'e.g. a magic cloak: +2') : ''}
    </div>
    ${fCheck('Raises maximum HP too, for the rest of the day (Aid)', mi, a.id, '__x:aid', !!ex.aid)}
    ${a.tempHP && ex.retaliate ? fCheck('That damage scales with the slot level (Armor of Agathys)', mi, a.id, '__x:retaliate.perLevel', !!ex.retaliate.perLevel) : ''}`;
  }
  if(a.type === 'atk' && a.useSaves){
    html += `<div class="ae-grid">
      ${fInput('Ongoing damage instead', mi, a.id, 'ext.dot.dice', 'optdice', ex.dot && ex.dot.dice, 'Tasha\'s Caustic Brew: 2d4 at the start of each of its turns (War Table). Damage above stays the export estimate.')}
      ${ex.dot ? fInput('Ongoing: extra per higher slot', mi, a.id, 'ext.dot.upcast', 'optdice', ex.dot.upcast) : ''}
    </div>`;
  }
  if(a.type === 'buff'){
    html += `<div class="ae-grid">
      ${fInput('Speed bonus (ft)', mi, a.id, 'ext.speedBonus', 'optnum', ex.speedBonus, 'Bladesong +10, Longstrider +10')}
      ${fInput('Concentration save bonus', mi, a.id, 'ext.concBonus', 'optnum', ex.concBonus, 'Bladesong: + Int modifier')}
      ${fInput('Mirror Image duplicates', mi, a.id, 'ext.mirror', 'optnum', ex.mirror, 'War Table rolls each hit against the duplicates; the export uses the damage-taken × above')}
      ${fInput('Teleport (ft)', mi, a.id, 'ext.teleport', 'optnum', ex.teleport, 'Misty Step 30: the War Table uses it to get out of melee without provoking, then still acts')}
      ${fInput('Grants a fly speed (ft)', mi, a.id, 'ext.grantFly', 'optnum', ex.grantFly, 'Heavenly Wings, Fly: 30 or 60')}
    </div>
    ${fCheck('Ends if the creature is incapacitated or drops to 0 HP', mi, a.id, '__x:endsOnIncap', !!ex.endsOnIncap)}`;
  }
  html += `<div class="ae-grid">
    ${fInput('Turns on a self effect (name)', mi, a.id, '__grantsBuff', 'str', (ex.grantsBuff && ex.grantsBuff.id) || '', 'e.g. wrath-of-the-sea: manifesting it lets other actions that need it be used')}
    ${fInput('Only while this effect is on', mi, a.id, 'ext.requiresBuff', 'optstr', ex.requiresBuff, 'The same name as above (War Table)')}
  </div>`;
  if(a.actionSlot === 2) html += `<div class="ae-grid">${fInput('Legendary action cost', mi, a.id, 'ext.legendaryCost', 'optnum', ex.legendaryCost, 'Costs 2 Actions → 2 (War Table)')}</div>`;
  if(a.actionSlot === 4 && a.type === 'debuff') html += fCheck('Only protects itself (not its allies)', mi, a.id, '__x:selfOnly', !!ex.selfOnly);
  if(a.actionSlot === 4 && a.type === 'buff') html += `<div class="ae-grid">${fInput('Steps away when an enemy ends its turn next to it (ft)', mi, a.id, 'ext.stepAway', 'optnum', ex.stepAway, 'Careful Distance: 10 — moves without provoking (War Table)')}</div>`;
  if(a.type === 'debuff') html += `<div class="ae-grid">${fInput('Target speed change (ft)', mi, a.id, 'ext.speedBonus', 'optnum', ex.speedBonus, 'e.g. -15 for halved speed, -60 to stop movement (War Table)')}</div>
    ${fCheck('Target can\'t take reactions while affected', mi, a.id, '__x:onHit.noReactions', !!(ex.onHit && ex.onHit.noReactions))}
    ${fCheck('Only costs the target its action (it can still move and react), instead of the full condition', mi, a.id, '__x:loseAction', !!ex.loseAction)}
    ${fSelect('Target repeats the save when it takes damage', mi, a.id, '__saveOnDamage', 'str', [['','No'],['true','Yes'],['adv','Yes, with advantage (Hideous Laughter)']], ex.saveOnDamage === true ? 'true' : (ex.saveOnDamage || ''))}
    <div class="ae-grid">${fInput('Extra targets must be within (ft) of the first', mi, a.id, 'ext.pairWithin', 'optnum', ex.pairWithin, 'Grasping Want: 5 (two creatures within reach of each other)')}</div>`;
  if((a.type === 'atk' || a.type === 'debuff') && (ex.area || (a.targets || 1) > 1)) html += `<div class="ae-grid">${fInput('Only worth it on at least (enemies)', mi, a.id, 'ext.minCatch', 'optnum', ex.minCatch, 'Entangle 3: a tool for a crowd of weaker foes, not an opener (War Table)')}</div>`;
  html += fCheck('Only when the fight is going badly for its side (Fog Cloud: a way out, not an opener)', mi, a.id, '__x:wtWhenLosing', ex.wtWhen === 'losing');
  html += fCheck('War Table only (left out of the export)', mi, a.id, '__x:wtOnly', !!ex.wtOnly);
  html += fCheck('Export only (the War Table simulates this natively, e.g. an Assassinate stand-in)', mi, a.id, '__x:wtSkip', !!ex.wtSkip);
  html += `<div class="ae-grid">${fInput('Range / reach (ft)', mi, a.id, 'ext.range', 'optnum', ex.range, 'For the War Table. Blank = guessed from the name')}
    ${(a.type === 'atk' || a.type === 'debuff') ? fInput('Only works on', mi, a.id, '__targetTypes', 'str', (ex.targetTypes || []).join(', '), 'Creature types, e.g. humanoid (Hold Person). Blank = anyone. PCs count as humanoid.') : ''}</div>`;
  if((a.useSaves || a.type === 'debuff') && a.actionSlot !== 5 && a.actionSlot !== 6){
    const ar = ex.area || {};
    let guess = '';
    try{ const g = TacEngine.areaSpec(Object.assign({}, a, { ext: Object.assign({}, ex, { area: undefined }), _range: TacEngine.inferRange(a).range })); guess = g ? ` (looks like a ${g.size}-ft ${g.shape === 'sphere' ? 'burst' : g.shape})` : ' (single target)'; }catch(e){}
    html += `<div class="ae-grid">
      ${fSelect('Area of effect', mi, a.id, '__areaShape', 'str', [['auto','Auto'],['sphere','Burst / sphere (radius)'],['cone','Cone (length)'],['line','Line (length)'],['cube','Cube (side)'],['emanation','Emanation around the caster (radius)']], ar.shape || 'auto', true, 'Auto' + guess + ' hits up to "targets" creatures. Pick a shape to catch everyone inside it on the War Table.')}
      ${ar.shape ? fInput('Area size (ft)', mi, a.id, '__areaSize', 'optnum', ar.size, 'Fireball 20 · Burning Hands 15 · breath cones 15–90') : ''}
    </div>
    ${fCheck('Only affects enemies (Spirit Guardians, Careful Spell). Otherwise the area also hits allies caught in it, and the War Table AI aims to avoid them.', mi, a.id, '__x:area.selective', !!ar.selective)}`;
  }
  html += `<div class="ae-grid">${fInput('Success chance %', mi, a.id, '__successPct', 'str', ex.successChance !== undefined ? Math.round(ex.successChance*1000)/10 : '', 'Blank = always works. e.g. Hide: DC 15 Stealth at +8 = 70. A self-buff that makes you Invisible for 1 round counts as Hide: the War Table only allows it out of every enemy\'s sight.')}</div>`;
  return html + `</div>`;
}

function freqFields(mi, a){
  const k = freqKind(a.freq);
  let extra = '';
  const owner = creatureByKey(mi), pools = Object.keys((owner && owner.ext && owner.ext.resources) || {});
  const ex = a.ext || {};
  if(pools.length || ex.resource){
    const names = pools.indexOf(ex.resource) < 0 && ex.resource ? pools.concat([ex.resource]) : pools;
    extra += fSelect('Spends from', mi, a.id, '__resource', 'str', [['', 'Nothing']].concat(names.map(n=>[n, n])), ex.resource || '', true, 'A shared pool set under Resources (Focus Points, Superiority Dice…). It can only be used while the pool has enough left.');
    if(ex.resource) extra += fInput('Cost', mi, a.id, '__resourceCost', 'int', ex.resourceCost || 1);
  }
  if(k === 'recharge') extra = fInput('Cooldown (rounds)', mi, a.id, 'freq.cooldownRounds', 'int', a.freq.cooldownRounds, 'Recharge 6 → 6 · 5–6 → 3 · 4–6 → 2');
  if(k === 'sr' || k === 'lr') extra = fInput('Uses', mi, a.id, 'freq.uses', 'int', a.freq.uses);
  return fSelect('Frequency', mi, a.id, '__freqKind', 'str', FREQ_KINDS, k, true) + extra;
}

function actionRow(mi, a, posInSlot, slotCount){
  const open = openActions.has(a.id);
  const sb = isSB(mi);
  const issues = sb ? spellIssues(a) : actionIssues(a);
  return `<div class="ae-row ${open?'open':''}">
    <div class="ae-bar" data-ae-toggle="${a.id}" data-mi="${mi}">
      <div class="ae-prio">${sb ? (a.level ? 'L'+a.level : 'C') : slotCount > 1 ? posInSlot+1 : ''}</div>
      <div class="ae-main">
        <div class="ae-name">${escapeHtml(a.name || a.templateOptions?.templateName || 'Unnamed')}<span id="ae-dot-${a.id}">${issues.length ? `<span class="ae-dot" title="${escapeAttr(issues.join('\n'))}"></span>` : ''}</span></div>
        <div class="ae-sum" id="ae-sum-${a.id}">${escapeHtml(sb ? describeSpell(a) : describeAction(a))}</div>
      </div>
      <div class="ae-tools">
        ${sb ? '' : `<button title="Higher priority" data-ae-move="-1" data-aid="${a.id}" data-mi="${mi}" ${posInSlot===0?'disabled':''}>↑</button>
        <button title="Lower priority" data-ae-move="1" data-aid="${a.id}" data-mi="${mi}" ${posInSlot===slotCount-1?'disabled':''}>↓</button>`}
        <button title="Duplicate" data-ae-dup="${a.id}" data-mi="${mi}">⧉</button>
        <button title="Delete" class="del" data-ae-del="${a.id}" data-mi="${mi}">✕</button>
      </div>
    </div>
    ${open ? actionForm(mi, a) : ''}
  </div>`;
}

function slotOf(a){ return a.type === 'template' && typeof a.actionSlot !== 'number' ? 'template' : a.actionSlot; }

function actionEditor(mi, m){
  const sb = isSB(mi);
  const actions = (m.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
  const groups = [];
  const order = [...SLOT_DEFS.map(s=>s.v), 'template'];
  const seen = new Set(actions.map(slotOf));
  // include any unexpected slot numbers too
  seen.forEach(s=>{ if(!order.includes(s)) order.push(s); });
  order.forEach(s=>{
    const list = actions.filter(a=>slotOf(a) === s);
    if(!list.length) return;
    const label = s === 'template' ? 'Templates' : (SLOT_LABEL[s] || `Slot ${s}`);
    let hint = '';
    if(sb) hint = s === 4 ? 'Cast in response, when it matters' : 'Chosen each turn by what the situation needs';
    else if(typeof s === 'number' && s < 0) hint = 'Triggers by itself';
    else if(list.length > 1) hint = 'Tried top to bottom: the first it can use, whose "use when" fits, is taken';
    groups.push(`<div class="ae-slot"><div class="ae-slot-head">${escapeHtml(label)}<span>${hint}</span></div>
      ${list.map((a,i)=>actionRow(mi, a, i, list.length)).join('')}</div>`);
  });
  return `<div class="ae">
    ${groups.join('') || `<div class="empty-note" style="padding:8px 2px;">${sb ? 'No spells yet.' : 'No actions yet.'}</div>`}
    <div class="ae-add">
      <button class="mini-btn" data-ae-add="atk" data-mi="${mi}">+ Attack</button>
      <button class="mini-btn" data-ae-add="debuff" data-mi="${mi}">+ Debuff</button>
      <button class="mini-btn" data-ae-add="buff" data-mi="${mi}">+ Buff</button>
      <button class="mini-btn" data-ae-add="heal" data-mi="${mi}">+ Heal</button>
    </div>
  </div>`;
}


/* ---------------------------------------------------------
   Spellcasting: spell slots + a spell list (ext.spellbook)
   The War Table picks a spell every turn from the whole list, by what the situation needs and what
   the slot is worth. The exported JSON only understands fixed actions, so on
   export the list is compiled into ordinary limited-use actions (ext.fromSpellbook): the slots are
   shared out between the levelled spells and each gets a sensible "use when" condition.
--------------------------------------------------------- */
const avgD = x => { try{ return TacEngine.avgDice(x); }catch(e){ return parseFloat(x) || 0; } };
function spellCond(sp){
  if(sp.actionSlot === 4) return 'default';
  if(sp.type === 'heal') return sp.target === 'self' ? (sp.tempHP ? 'has no THP' : 'is under half HP') : 'ally under half HP';
  const lasting = sp.buff && (sp.buff.duration === 'entire encounter' || sp.buff.duration === 'repeat the save each round');
  if((sp.type === 'buff' || sp.type === 'debuff') && lasting) return 'not used yet';
  if(sp.type === 'atk' && sp.useSaves && (sp.targets || 1) > 1) return 'enemy count multiple';
  return 'default';
}
function spellDamage(sp){
  if(sp.type !== 'atk') return 0;
  const d = avgD(sp.dpr);
  return sp.useSaves ? d * 0.6 * (sp.targets || 1) : d * 0.65 * (sp.targets || 1);
}
function compileSpellbook(c){
  const own = (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
  const sb = c.ext && c.ext.spellbook;
  if(!sb || !Array.isArray(sb.spells) || !sb.spells.length) return own;
  const reset = sb.slotReset === 'sr' ? 'sr' : 'lr';
  const slots = Array.from({ length: 9 }, (_, i) => Math.max(0, parseInt((sb.slots || [])[i], 10) || 0));
  const spells = sb.spells.filter(sp=>sp && sp.type && !(sp.ext && sp.ext.wtOnly));
  const lvl = sp => Math.max(0, Math.min(9, parseInt(sp.level, 10) || 0));
  const levelled = spells.filter(sp=>lvl(sp) > 0);
  const weight = sp => sp.actionSlot === 4 ? 1 : sp.type === 'debuff' ? 3 : sp.type === 'heal' ? 2.5 : sp.type === 'buff' ? 2 : (sp.useSaves && (sp.targets || 1) > 1) ? 2.5 : 1.5;
  const uses = new Map(levelled.map(sp=>[sp.id, 0]));
  for(let L = 9; L >= 1; L--){
    const n = slots[L-1]; if(!n) continue;
    const elig = levelled.filter(sp=>lvl(sp) <= L);
    if(!elig.length) continue;
    const w = elig.map(sp=>weight(sp) * (lvl(sp) === L ? 2 : 1));
    const tot = w.reduce((a,b)=>a+b, 0);
    const share = w.map(x=>x / tot * n), got = share.map(Math.floor);
    let left = n - got.reduce((a,b)=>a+b, 0);
    share.map((x,i)=>[x - got[i], i]).sort((a,b)=>b[0]-a[0]).forEach(([,i])=>{ if(left > 0){ got[i]++; left--; } });
    elig.forEach((sp,i)=>uses.set(sp.id, uses.get(sp.id) + got[i]));
  }
  const mk = (sp, freq) => {
    const ext = Object.assign({}, sp.ext || {}, { fromSpellbook: true });
    if(sp.type === 'template') return { type: 'template', id: 'sbc-' + sp.id, freq, condition: spellCond(sp), templateOptions: sp.templateOptions, ext };
    const { level, concentration, upcast, ...rest } = sp;
    return Object.assign({}, rest, { id: 'sbc-' + sp.id, name: sp.name, actionSlot: typeof sp.actionSlot === 'number' ? sp.actionSlot : 0,
      freq, condition: spellCond(sp), targets: sp.targets || 1, ext });
  };
  const rank = sp => sp.type === 'heal' ? 0 : sp.type === 'debuff' ? 1 : sp.type === 'buff' ? 2 : (sp.useSaves && (sp.targets || 1) > 1) ? 3 : 4;
  const comp = levelled.filter(sp=>uses.get(sp.id) > 0).sort((a,b)=>rank(a) - rank(b) || lvl(b) - lvl(a)).map(sp=>mk(sp, { reset, uses: uses.get(sp.id) }));
  // cantrips: the strongest damage cantrip per slot, if it beats the creature's own at-will attack there
  [0, 1].forEach(slot=>{
    const best = spells.filter(sp=>!lvl(sp) && (sp.actionSlot ?? 0) === slot && sp.type === 'atk').sort((a,b)=>spellDamage(b) - spellDamage(a))[0];
    if(!best) return;
    const mine = own.filter(a=>a.actionSlot === slot && a.type === 'atk' && a.freq === 'at will' && a.condition === 'default').reduce((m,a)=>Math.max(m, spellDamage(a)), 0);
    if(spellDamage(best) > mine) comp.push(mk(best, 'at will'));
  });
  // each compiled action goes above the first at-will "default" action of its slot (the export is read top-down)
  const out = own.slice();
  comp.forEach(ca=>{
    const i = out.findIndex(x=>x.actionSlot === ca.actionSlot && x.freq === 'at will' && x.condition === 'default' && !(x.ext && x.ext.fromSpellbook));
    if(i < 0) out.push(ca); else out.splice(i, 0, ca);
  });
  return out;
}
function exportCreature(m){
  let c = stripInternal(m);
  // ext.scores (Int and Wis, read by the War Table's monster tiers) is not part of the save-file format: a plain export is the same as before tiers
  // ext.aiPlan (a boss's authored hints, War Table only) is not part of it either
  // ext.hitDice (a party member's Hit Dice for the War Table's short rest) is not part of it either, nor ext.companion (a companion the War Table makes)
  if(c.ext && (c.ext.scores || c.ext.aiPlan || c.ext.hitDice || c.ext.companion)){ const { scores, aiPlan, hitDice, companion, ...rest } = c.ext; c = Object.assign({}, c, { ext: rest }); if(!Object.keys(rest).length) delete c.ext; }
  if((c.actions || []).some(a=>a.ext && a.ext.wtOnly)) c = Object.assign({}, c, { actions: c.actions.filter(a=>!(a.ext && a.ext.wtOnly)) });
  if(!(c.ext && c.ext.spellbook) && !(c.actions || []).some(a=>a.ext && a.ext.fromSpellbook)) return c;
  return Object.assign({}, c, { actions: compileSpellbook(c) });
}
function describeSpell(a){
  const head = (a.level ? `Level ${a.level}` : 'Cantrip') + (a.concentration ? ' · concentration' : '') + (a.upcast ? ` · +${a.upcast} per higher slot` : '');
  if(a.type === 'template') return head + ' · ' + (a.templateOptions?.templateName || 'template');
  const rest = describeAction(Object.assign({}, a, { freq: 'at will', condition: 'default' })).split(' · ');
  rest.pop();   // the frequency
  return [head, ...rest].join(' · ');
}
function validateSpellbook(m, issues){
  const sb = m.ext && m.ext.spellbook;
  if(!sb) return;
  const slots = Array.from({ length: 9 }, (_, i) => parseInt((sb.slots || [])[i], 10) || 0);
  (sb.spells || []).forEach(sp=>{
    const nm = sp.name || sp.templateOptions?.templateName || 'unnamed';
    if(sp.type !== 'template' && !(sp.ext && sp.ext.wtOnly)) validateAction(Object.assign({}, sp, { freq: 'at will', condition: 'default', actionSlot: typeof sp.actionSlot === 'number' ? sp.actionSlot : 0 }), issues, `Spell "${nm}"`);
    const L = parseInt(sp.level, 10) || 0;
    if(L > 0 && !slots.slice(L - 1).some(n=>n > 0)) issues.push(`Spell "${nm}" is level ${L}, but there are no level ${L}+ spell slots, so it can never be cast`);
  });
}
function spellbookPanel(key, c){
  const sb = c.ext && c.ext.spellbook;
  if(!sb) return `<div class="sb-box off"><button class="mini-btn" data-sb-on="${key}">+ Spellcasting</button>
    <span class="help">Give it spell slots and a spell list; on the War Table it picks the right spell for the moment instead of following a fixed order.</span></div>`;
  const slots = Array.from({ length: 9 }, (_, i) => parseInt((sb.slots || [])[i], 10) || 0);
  const comp = compileSpellbook(c).filter(a=>a.ext && a.ext.fromSpellbook);
  const total = slots.reduce((t,n)=>t+n, 0);
  return `<div class="sb-box">
    <div class="sb-slots">${slots.map((n,i)=>`<label>L${i+1}<input type="number" min="0" max="9" data-sb-slot="${i}" data-owner="${key}" value="${n || ''}" placeholder="0"></label>`).join('')}</div>
    <div class="ae-grid" style="margin-top:6px;">
      <div class="ae-f"><label>Slots come back on</label><select data-sb-reset data-owner="${key}"><option value="lr" ${sb.slotReset !== 'sr' ? 'selected' : ''}>Long rest</option><option value="sr" ${sb.slotReset === 'sr' ? 'selected' : ''}>Short rest (Pact Magic)</option></select></div>
      <div class="ae-f"><label>Recover on a short rest</label><input type="number" min="0" max="9" data-sb-rec data-owner="${key}" value="${sb.recovery && sb.recovery.levels ? sb.recovery.levels : ''}" placeholder="0"><div class="help">Slot levels, once per long rest (Arcane Recovery: half wizard level, rounded up)</div>${sb.recovery ? `<label class="ae-check"><input type="checkbox" data-sb-anybreak data-owner="${key}" ${sb.recovery.anyBreak ? 'checked' : ''}> Between any two fights, no rest needed (Magical Cunning)</label>` : ''}</div>
      <div class="ae-f"><label>Concentration save bonus</label><input type="number" step="0.5" data-sb-con data-owner="${key}" value="${typeof sb.conSave === 'number' ? sb.conSave : ''}" placeholder="= save bonus"><div class="help">Con save + anything that adds to it (Bladesong…)</div></div>
    </div>
    ${actionEditor(key + '~sb', { actions: sb.spells || [] })}
    <div class="help" style="margin-top:6px;">${total} slot${total === 1 ? '' : 's'}, ${(sb.spells || []).length} spell${(sb.spells || []).length === 1 ? '' : 's'}. The War Table uses the list and slots directly. In the exported JSON it becomes ${comp.length} fixed action${comp.length === 1 ? '' : 's'}: ${escapeHtml(comp.map(a=>(a.name || a.templateOptions?.templateName) + (a.freq && a.freq.uses ? ' ×' + a.freq.uses : a.freq === 'at will' ? ' (at will)' : '')).join(', ') || 'none')}.</div>
    <div class="row-btns"><button class="mini-btn danger" data-sb-off="${key}">Remove spellcasting</button></div>
  </div>`;
}
['forgeDynamic'].forEach(gridId=>{
  const grid = document.getElementById(gridId);
  grid.addEventListener('click', ev=>{
    const on = ev.target.closest('[data-sb-on]'), off = ev.target.closest('[data-sb-off]');
    if(!on && !off) return;
    const key = (on || off).dataset[on ? 'sbOn' : 'sbOff'];
    const c = creatureByKey(key); if(!c) return;
    if(on){ c.ext = c.ext || {}; c.ext.spellbook = { slots: [2,0,0,0,0,0,0,0,0], slotReset: 'lr', spells: [] }; }
    else {
      if(!confirm('Remove the spell slots and spell list?')) return;
      delete c.ext.spellbook; if(!Object.keys(c.ext).length) delete c.ext;
      c.actions = (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
    }
    c._warnings = validateMonster(c); rerenderFor(key);
  });
  const onSB = el=>{
    const c = creatureByKey(el.dataset.owner); if(!c || !c.ext || !c.ext.spellbook) return;
    const sb = c.ext.spellbook;
    if(el.dataset.sbSlot !== undefined){ sb.slots = Array.from({ length: 9 }, (_, i) => parseInt((sb.slots || [])[i], 10) || 0); sb.slots[+el.dataset.sbSlot] = Math.max(0, parseInt(el.value, 10) || 0); }
    else if(el.dataset.sbReset !== undefined) sb.slotReset = el.value;
    else if(el.dataset.sbAnybreak !== undefined){ if(sb.recovery){ if(el.checked) sb.recovery.anyBreak = true; else delete sb.recovery.anyBreak; } }
    else if(el.dataset.sbRec !== undefined){ const n = parseInt(el.value, 10); if(n > 0) sb.recovery = Object.assign({ maxSlot: 5 }, sb.recovery || {}, { levels: n }); else delete sb.recovery; }
    else if(el.dataset.sbCon !== undefined){ if(el.value.trim() === '' || isNaN(+el.value)) delete sb.conSave; else sb.conSave = +el.value; }
    c._warnings = validateMonster(c);
    const w = document.getElementById('warn-' + el.dataset.owner); if(w) w.innerHTML = warningsHtml(c, el.dataset.owner);
    refreshPreview();
  };
  grid.addEventListener('change', ev=>{ const el = ev.target; if(el.dataset.sbSlot !== undefined || el.dataset.sbReset !== undefined || el.dataset.sbCon !== undefined || el.dataset.sbRec !== undefined || el.dataset.sbAnybreak !== undefined) onSB(el); });
});

function newAction(type){
  const base = { id: uid(), name: 'New action', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1 };
  return convertType(base, type);
}

function convertType(a, type){
  const keep = { id:a.id, name:a.name, actionSlot:a.actionSlot, freq:a.freq, condition:a.condition, targets:a.targets ?? 1, type };
  if(a.ext){
    const ext = { ...a.ext };
    if(type !== 'atk'){ delete ext.grapple; delete ext.swallow; }
    if(Object.keys(ext).length) keep.ext = ext;
  }
  const oldBuff = a.buff || a.riderEffect?.buff;
  if(type === 'atk'){
    Object.assign(keep, {
      dpr: a.dpr ?? '1d8 + 3',
      toHit: a.toHit ?? (a.type === 'debuff' ? a.saveDC : 5),
      target: VALID_ENEMY_TARGETS.includes(a.target) ? a.target : 'enemy with most HP',
    });
    if(a.type === 'debuff'){ keep.useSaves = true; if(oldBuff) keep.riderEffect = { dc: 99, buff: oldBuff }; }
    else { if(a.useSaves) keep.useSaves = true; if(a.halfOnSave) keep.halfOnSave = true; if(a.riderEffect) keep.riderEffect = a.riderEffect; }
  } else if(type === 'heal'){
    Object.assign(keep, { amount: a.amount ?? '2d8', target: VALID_ALLY_TARGETS.includes(a.target) ? a.target : 'ally with the least HP' });
    if(a.tempHP) keep.tempHP = true;
  } else if(type === 'buff'){
    Object.assign(keep, { target: VALID_ALLY_TARGETS.includes(a.target) ? a.target : 'self', buff: oldBuff || { duration: 'entire encounter', ac: 2 } });
  } else if(type === 'debuff'){
    Object.assign(keep, {
      target: VALID_ENEMY_TARGETS.includes(a.target) ? a.target : 'enemy with most HP',
      saveDC: a.saveDC ?? (a.useSaves && typeof a.toHit === 'number' ? a.toHit : 13),
      buff: oldBuff || { duration: '1 round', condition: 'Frightened' },
    });
    if(keep.buff.duration === 'until next attack made') keep.buff.duration = '1 round';
  }
  return keep;
}

function setPath(obj, path, val){
  const parts = path.split('.');
  let o = obj;
  for(let i=0;i<parts.length-1;i++){
    if(o[parts[i]] === undefined || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
    o = o[parts[i]];
  }
  const last = parts[parts.length-1];
  if(val === undefined) delete o[last]; else o[last] = val;
}

function parseVal(raw, kind){
  const t = String(raw).trim();
  switch(kind){
    case 'str': return raw;
    case 'optstr': return t === '' ? undefined : raw;
    case 'num': return t === '' ? 0 : parseFloat(t);
    case 'int': return t === '' ? 1 : Math.max(1, parseInt(t,10) || 1);
    case 'optnum': return t === '' || isNaN(+t) ? undefined : parseFloat(t);
    case 'dice': return t === '' ? '' : (isNaN(+t) ? t : +t);
    case 'optdice': return t === '' ? undefined : (isNaN(+t) ? t : +t);
  }
  return raw;
}

const isSB = key => String(key).endsWith('~sb');
function listOf(key, m){
  if(isSB(key)){ m.ext = m.ext || {}; m.ext.spellbook = m.ext.spellbook || { slots: [0,0,0,0,0,0,0,0,0], spells: [] }; m.ext.spellbook.spells = m.ext.spellbook.spells || []; return m.ext.spellbook.spells; }
  m.actions = m.actions || [];
  return m.actions;
}
function creatureByKey(key){
  key = String(key).replace(/~sb$/, '');
  return key[0] === 'p' ? PARTY_PLAYERS[parseInt(key.slice(1),10)] : encounters[activeIdx].monsters[parseInt(key,10)];
}
function rerenderFor(key){
  if(String(key)[0] === 'p') renderPartyBar();
  renderForge();
  refreshPreview();
}
function findAction(mi, aid){
  const m = creatureByKey(mi);
  const L = listOf(mi, m);
  const idx = L.findIndex(a=>a.id === aid);
  return { m, idx, a: L[idx], L };
}

function refreshMonsterLive(mi, a){
  const m = creatureByKey(mi);
  m._warnings = validateMonster(m);
  const sum = document.getElementById('ae-sum-'+a.id);
  if(sum) sum.textContent = isSB(mi) ? describeSpell(a) : describeAction(a);
  const dot = document.getElementById('ae-dot-'+a.id);
  if(dot){ const iss = isSB(mi) ? spellIssues(a) : actionIssues(a); dot.innerHTML = iss.length ? `<span class="ae-dot" title="${escapeAttr(iss.join('\n'))}"></span>` : ''; }
  const base = String(mi).replace(/~sb$/, '');
  const w = document.getElementById('warn-'+base);
  if(w) w.innerHTML = warningsHtml(m, base);
  refreshPreview();
}

function handleFieldChange(el){
  const mi = el.dataset.mi, aid = el.dataset.aid, k = el.dataset.k, kind = el.dataset.kind;
  const { m, idx, a, L } = findAction(mi, aid);
  if(!a) return;
  let rerender = !!el.dataset.re;
  if(k === '__type'){
    const sp = isSB(mi) ? { level: a.level, concentration: a.concentration, upcast: a.upcast } : null;
    L[idx] = convertType(a, el.value);
    if(sp){ Object.entries(sp).forEach(([x,v])=>{ if(v !== undefined) L[idx][x] = v; }); delete L[idx].freq; delete L[idx].condition; }
  } else if(k === '__grantsBuff'){
    const t = el.value.trim();
    a.ext = a.ext || {};
    if(t) a.ext.grantsBuff = Object.assign({}, a.ext.grantsBuff || {}, { id: t, name: (a.ext.grantsBuff && a.ext.grantsBuff.name) || a.name }); else delete a.ext.grantsBuff;
  } else if(k.startsWith('__x:')){
    const path = k.slice(4);
    a.ext = a.ext || {};
    if(path === 'wtWhenLosing') setPath(a.ext, 'wtWhen', el.checked ? 'losing' : undefined);
    else setPath(a.ext, path, el.checked ? (path === 'leap' ? { range: 30 } : true) : undefined);
  } else if(k === '__saveOnDamage'){
    a.ext = a.ext || {};
    if(el.value === 'adv') a.ext.saveOnDamage = 'adv'; else if(el.value === 'true') a.ext.saveOnDamage = true; else delete a.ext.saveOnDamage;
  } else if(k === '__saveAb' || k === '__riderSave'){
    const f = k === '__saveAb' ? 'saveAbility' : 'riderSave';
    a.ext = a.ext || {};
    if(el.value) a.ext[f] = el.value; else delete a.ext[f];
    if(!Object.keys(a.ext).length) delete a.ext;
  } else if(k === '__spLevel'){
    a.level = Math.max(0, Math.min(9, parseInt(el.value,10) || 0));
    if(!a.level){ delete a.upcast; delete a.concentration; }
  } else if(k === '__spUpT'){
    const n = parseInt(el.value, 10);
    if(n > 0) a.upcastTargets = n; else delete a.upcastTargets;
  } else if(k === '__spConc'){
    if(el.checked) a.concentration = true; else delete a.concentration;
  } else if(k === '__spUpcast'){
    const t = el.value.trim();
    if(t) a.upcast = t; else delete a.upcast;
  } else if(k === '__targetTypes'){
    const list = el.value.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
    a.ext = a.ext || {};
    if(list.length) a.ext.targetTypes = list; else delete a.ext.targetTypes;
  } else if(k === '__resource'){
    a.ext = a.ext || {};
    if(el.value) a.ext.resource = el.value; else { delete a.ext.resource; delete a.ext.resourceCost; }
  } else if(k === '__resourceCost'){
    a.ext = a.ext || {};
    const n = parseInt(el.value, 10);
    if(n > 1) a.ext.resourceCost = n; else delete a.ext.resourceCost;
  } else if(k === '__freqKind'){
    const v = el.value;
    if(v === 'recharge') a.freq = { reset:'recharge', cooldownRounds: a.freq?.cooldownRounds || 3 };
    else if(v === 'sr' || v === 'lr') a.freq = { reset: v, uses: a.freq?.uses || 1 };
    else a.freq = v;
  } else if(k === 'actionSlot'){
    a.actionSlot = parseInt(el.value, 10);
    L.splice(idx, 1); L.push(a);   // lands at the bottom (lowest priority) of its new slot
  } else if(k === '__grappleOn'){
    a.ext = a.ext || {};
    if(el.checked) a.ext.grapple = { escapeDC: 12, maxSize: 'Medium', restrains: true }; else delete a.ext.grapple;
  } else if(k === '__swallowOn'){
    a.ext = a.ext || {};
    if(el.checked) a.ext.swallow = { maxSize: 'Medium', digest: '2d6', capacity: 1, regurgitate: { threshold: 10, dc: 13 } }; else delete a.ext.swallow;
  } else if(k === '__ambush'){
    a.ext = a.ext || {};
    if(el.checked) a.ext.onlyIfEnemiesSurprised = true; else delete a.ext.onlyIfEnemiesSurprised;
  } else if(k === '__successPct'){
    const t = el.value.trim();
    a.ext = a.ext || {};
    if(t === '' || isNaN(+t)) delete a.ext.successChance; else a.ext.successChance = Math.min(1, Math.max(0, +t/100));
  } else if(k === '__areaShape'){
    a.ext = a.ext || {};
    if(el.value === 'auto') delete a.ext.area;
    else a.ext.area = { shape: el.value, size: (a.ext.area && a.ext.area.size) || { sphere: 20, cone: 15, line: 60, cube: 15, emanation: 10 }[el.value] };
    if(!Object.keys(a.ext).length) delete a.ext;
  } else if(k === '__areaSize'){
    const t = el.value.trim();
    if(a.ext && a.ext.area && t !== '' && !isNaN(+t)) a.ext.area.size = Math.max(5, Math.round(+t / 5) * 5);
  } else if(k === 'ext.grapple.restrains'){
    a.ext.grapple.restrains = el.checked;
  } else if(k === '__riderOn'){
    if(el.checked) a.riderEffect = { dc: 99, buff: { duration: '1 round' } };
    else delete a.riderEffect;
  } else if(k === '__riderSame'){
    a.riderEffect.dc = el.checked ? 99 : 12;
  } else if(kind === 'bool'){
    if(el.checked) a[k] = true; else delete a[k];
  } else if(k === 'condition' || k === 'target' || k.endsWith('.duration')){
    setPath(a, k, el.value);
  } else {
    const val = el.tagName === 'SELECT' && kind === 'num' ? parseInt(el.value,10) : parseVal(el.value, kind);
    setPath(a, k, val);
  }
  const cur = L[idx];
  const prune = o=>{ Object.keys(o).forEach(x=>{ if(o[x] && typeof o[x] === 'object' && !Array.isArray(o[x])){ prune(o[x]); if(!Object.keys(o[x]).length) delete o[x]; } }); };
  if(cur && cur.ext) prune(cur.ext);
  if(cur && cur.ext){
    const r = cur.ext.swallow && cur.ext.swallow.regurgitate;
    if(r){ Object.keys(r).forEach(x=>{ if(r[x]===undefined) delete r[x]; }); if(!Object.keys(r).length) delete cur.ext.swallow.regurgitate; }
    if(!Object.keys(cur.ext).length) delete cur.ext;
  }
  if(rerender){ m._warnings = validateMonster(m); rerenderFor(mi); }
  else refreshMonsterLive(mi, L[idx]);
}

function handleEditorClick(ev){
  const t = ev.target.closest('[data-ae-move],[data-ae-dup],[data-ae-del],[data-ae-add],[data-seg],[data-ae-toggle],[data-json-toggle]');
  if(!t) return;
  const mi = t.dataset.mi;
  const m = creatureByKey(mi);
  if(t.dataset.jsonToggle !== undefined){
    const key = m.id; openJson.has(key) ? openJson.delete(key) : openJson.add(key);
    rerenderFor(mi); return;
  }
  if(t.dataset.aeAdd){
    const a = newAction(t.dataset.aeAdd);
    if(isSB(mi)){ a.level = 1; a.name = 'New spell'; delete a.freq; delete a.condition; }
    listOf(mi, m).push(a); openActions.add(a.id);
  } else if(t.dataset.aeMove){
    const { idx, a, L } = findAction(mi, t.dataset.aid);
    const dir = parseInt(t.dataset.aeMove);
    const same = L.map((x,i)=>[x,i]).filter(([x])=>slotOf(x) === slotOf(a)).map(([,i])=>i);
    const p = same.indexOf(idx), q = p + dir;
    if(q < 0 || q >= same.length) return;
    const j = same[q];
    [L[idx], L[j]] = [L[j], L[idx]];
  } else if(t.dataset.aeDup){
    const { idx, a, L } = findAction(mi, t.dataset.aeDup);
    const copy = JSON.parse(JSON.stringify(a)); copy.id = uid(); if(copy.name) copy.name += ' (copy)';
    L.splice(idx+1, 0, copy); openActions.add(copy.id);
  } else if(t.dataset.aeDel){
    const { idx, a, L } = findAction(mi, t.dataset.aeDel);
    if(!confirm(`Delete "${a.name || 'this action'}"?`)) return;
    L.splice(idx, 1);
  } else if(t.dataset.seg === 'useSaves'){
    const { a } = findAction(mi, t.dataset.aid);
    if(t.dataset.val === '1') a.useSaves = true; else { delete a.useSaves; delete a.halfOnSave; }
  } else if(t.dataset.aeToggle){
    if(ev.target.closest('.ae-tools')) return;
    const id = t.dataset.aeToggle; openActions.has(id) ? openActions.delete(id) : openActions.add(id);
  }
  m._warnings = validateMonster(m);
  rerenderFor(mi);
}

/* ---------- action audit: "when should this fire?" ----------
   The export format uses the first usable action whose condition matches. A lot of statblocks come in
   with everything on "default", which makes creatures re-cast running buffs, heal healthy allies,
   drink potions at full HP or drop an area spell on a lone enemy. Each tip carries a one-click fix
   that only uses conditions the save format accepts. */
function auditActions(c){
  const tips = [];
  (c.actions||[]).forEach(a=>{
    if(!a || a.type === 'template' || a.condition !== 'default' || (a.ext && a.ext.fromSpellbook)) return;
    if(typeof a.actionSlot !== 'number' || a.actionSlot === 4 || a.actionSlot < 0) return;   // reactions and triggers fire on events, not conditions
    if(a.freq === 'at will' && (a.actionSlot === 5 || a.actionSlot === 6)) return;   // free passives cost nothing to re-apply
    const nm = a.name || 'unnamed';
    const lasting = a.buff && (a.buff.duration === 'entire encounter' || a.buff.duration === 'repeat the save each round');
    if((a.type === 'buff' || a.type === 'debuff') && lasting){
      tips.push({ aid:a.id, to:'not used yet', text:`"${nm}" lasts the whole fight but is set to "default", so it gets cast again every turn it's available. Use it once per fight ("not used yet").` });
    } else if(a.type === 'heal' && a.target === 'self'){
      if(a.tempHP) tips.push({ aid:a.id, to:'has no THP', text:`"${nm}" gives temporary HP on "default", so it's used even while the old temp HP is still up. Only use it when out of temp HP ("has no THP").` });
      else tips.push({ aid:a.id, to:'is under half HP', text:`"${nm}" heals itself on "default", so it's used at full HP. Only use it when hurt ("is under half HP").` });
    } else if(a.type === 'heal' && !a.tempHP){
      tips.push({ aid:a.id, to:'ally under half HP', text:`"${nm}" heals on "default", so it's spent on allies who don't need it. Only heal when someone is hurt ("ally under half HP").` });
    } else if(a.type === 'atk' && a.useSaves && (a.targets||1) > 1 && a.freq !== 'at will'){
      tips.push({ aid:a.id, to:'enemy count multiple', text:`"${nm}" hits up to ${a.targets} creatures but is set to "default", so it can be spent on a single enemy. Save it for groups ("enemy count multiple").` });
    }
  });
  return tips;
}
function applyTip(c, aid, to){
  const a = (c.actions||[]).find(x=>x.id === aid);
  if(a && VALID_CONDITIONS.includes(to)) a.condition = to;
}
function tipsHtml(c, key){
  const tips = auditActions(c);
  if(!tips.length || key === undefined) return '';
  return `<div class="tips"><div class="tips-title">✦ ${tips.length} tactics tip${tips.length===1?'':'s'}${tips.length>1?` <button class="mini-btn" data-tipall="${key}">Apply all</button>`:''}</div><ul>${tips.map(t=>`<li>${escapeHtml(t.text)} <button class="mini-btn" data-tipfix="${key}" data-aid="${escapeAttr(t.aid)}" data-to="${escapeAttr(t.to)}">Apply</button></li>`).join('')}</ul></div>`;
}
['forgeDynamic'].forEach(gridId=>{
  document.getElementById(gridId).addEventListener('click', ev=>{
    const clr = ev.target.closest('[data-clear-notes]');
    if(clr){ ev.stopPropagation(); const c = creatureByKey(clr.dataset.clearNotes); if(c){ delete c._notes; rerenderFor(clr.dataset.clearNotes); if(typeof scheduleSave === 'function') scheduleSave(); } return; }
    const one = ev.target.closest('[data-tipfix]'), all = ev.target.closest('[data-tipall]');
    if(!one && !all) return;
    ev.stopPropagation();
    const key = (one || all).dataset[one ? 'tipfix' : 'tipall'];
    const c = creatureByKey(key); if(!c) return;
    if(one) applyTip(c, one.dataset.aid, one.dataset.to);
    else auditActions(c).forEach(t=>applyTip(c, t.aid, t.to));
    c._warnings = validateMonster(c);
    rerenderFor(key);
    if(typeof scheduleSave === 'function') scheduleSave();
  });
});

function notesHtml(m, key){
  if(!m._notes || !m._notes.length) return '';
  return `<details class="parse-notes"><summary>${m._notes.length} parser note${m._notes.length===1?'':'s'} — what was assumed or left out</summary><ul>${m._notes.map(n=>`<li>${escapeHtml(n)}</li>`).join('')}</ul>${key !== undefined ? `<button class="mini-btn" data-clear-notes="${escapeAttr(String(key))}">Dismiss</button>` : ''}</details>`;
}
function warningsHtml(m, key){
  const tips = tipsHtml(m, key) + notesHtml(m, key);
  if(!m._warnings || !m._warnings.length) return tips;
  return `<div class="warnings"><div class="warnings-title">⚠ ${m._warnings.length} possible issue${m._warnings.length===1?'':'s'}</div><ul>${m._warnings.map(w=>`<li>${escapeHtml(w)}</li>`).join('')}</ul></div>` + tips;
}


/* ---------- the six saving throws (ext.saves) ----------
   The save format only knows one average "saveBonus". The six real saves live in ext.saves; whenever all six
   are filled in, saveBonus is kept equal to their average so the exported maths stays right. */
const SAVE_ABS = [['str','STR'],['dex','DEX'],['con','CON'],['int','INT'],['wis','WIS'],['cha','CHA']];
['forgeDynamic'].forEach(gridId=>{
  document.getElementById(gridId).addEventListener('input', ev=>{
    const el = ev.target; if(el.dataset.save === undefined) return;
    const c = creatureByKey(el.dataset.owner); if(!c) return;
    c.ext = c.ext || {}; c.ext.saves = Object.assign({}, c.ext.saves || {});
    const v = el.value.trim();
    if(v === '' || isNaN(+v)) delete c.ext.saves[el.dataset.save]; else c.ext.saves[el.dataset.save] = +v;
    if(!Object.keys(c.ext.saves).length) delete c.ext.saves;
    if(!Object.keys(c.ext).length) delete c.ext;
    const sv = c.ext && c.ext.saves;
    if(sv && SAVE_ABS.every(([k])=>typeof sv[k] === 'number')){
      c.saveBonus = Math.round(SAVE_ABS.reduce((t,[k])=>t + sv[k], 0) / 6 * 100) / 100;
      const key = String(el.dataset.owner);
      const box = document.querySelector(`#forgeDynamic input[data-cf="saveBonus"][data-owner="${key}"]`);
      if(box) box.value = c.saveBonus;
    }
    c._warnings = validateMonster(c);
    refreshPreview();
  });
});
const SAVE_OPTS = [['','Average (save bonus)'],['str','Strength'],['dex','Dexterity'],['con','Constitution'],['int','Intelligence'],['wis','Wisdom'],['cha','Charisma']];

function setCreatureExt(c, key, val){
  c.ext = c.ext || {};
  if(val === undefined || val === '' || val === false) delete c.ext[key]; else c.ext[key] = val;
  if(!Object.keys(c.ext).length) delete c.ext;
}

/* ---- combat style (docs/ai-v2.md "Combat style"): ext.aiProfile is nothing, a preset name, or { base, sliders, finishDowned, ...hand-written } ---- */
const STYLE_PRESETS = [
  ['balanced', 'Balanced', 'No lean either way.'],
  ['aggressive', 'Aggressive', 'Takes more risk and spends its resources sooner.'],
  ['cautious', 'Cautious', 'Keeps out of danger, retreats earlier and saves its resources.'],
  ['protector', 'Protector', 'Steps in for allies who are under attack.'],
  ['assassin', 'Assassin', 'Goes for casters, healers and the wounded.'],
  ['berserker', 'Berserker', 'Charges in, never retreats, always Reckless.'],
  ['skirmisher', 'Skirmisher', 'Stays mobile and out of reach.'],
  ['controller', 'Controller', 'Casters: leans on control spells and holds on to concentration.'],
  ['artillery', 'Artillery', 'Casters: area damage from the back.'],
  ['support', 'Support', 'Casters: healing and buffs first.'],
];
const STYLE_SLIDERS = [
  ['focus', 'Focus', 'spread out', 'focus fire'],
  ['target', 'Targets', 'front line', 'casters and healers'],
  ['spend', 'Resources', 'hoard', 'spend freely'],
  ['risk', 'Risk', 'careful', 'bold'],
];
const STYLE_DOWNED = [['never', 'Leave them be'], ['second-down', 'Finish one who falls again'], ['always', 'Finish them']];
const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sliderStep = v => Math.max(-2, Math.min(2, Math.round(+v || 0)));
/* the style as an object, whatever form it was saved in */
function styleObject(c){
  const p = c.ext && c.ext.aiProfile;
  if(typeof p === 'string') return { base: p };
  if(isPlainObject(p)) return JSON.parse(JSON.stringify(p));
  return {};
}
/* change the style (patch: { base }, { finishDowned } or { slider: [name, step] }) and store its shortest form; with no patch it only tidies */
function setStyle(c, patch){
  const s = styleObject(c), sliders = isPlainObject(s.sliders) ? s.sliders : {};
  if(patch && patch.base !== undefined) s.base = patch.base;
  if(patch && patch.finishDowned !== undefined) s.finishDowned = patch.finishDowned;
  if(patch && patch.slider) sliders[patch.slider[0]] = patch.slider[1];
  for(const k in sliders){ const n = sliderStep(sliders[k]); if(n) sliders[k] = n; else delete sliders[k]; }
  if(Object.keys(sliders).length) s.sliders = sliders; else delete s.sliders;
  if(!s.base || s.base === 'balanced') delete s.base;
  if(!s.finishDowned || s.finishDowned === 'second-down') delete s.finishDowned;
  const keys = Object.keys(s);
  setCreatureExt(c, 'aiProfile', !keys.length ? undefined : keys.length === 1 && s.base ? s.base : s);
}
/* saved work: a combat style comes back in its shortest valid form (older saves hold a preset name or hand-written settings, both kept) */
function migrateStyle(c){
  if(c && c.ext && c.ext.aiProfile !== undefined) setStyle(c);
  return c;
}
const stepWords = (n, lo, hi) => !n ? 'as the preset' : (Math.abs(n) === 2 ? 'strongly ' : 'somewhat ') + (n < 0 ? lo : hi);
function stylePanel(key, c){
  const pc = key[0] === 'p', s = styleObject(c), base = s.base || 'balanced', sliders = isPlainObject(s.sliders) ? s.sliders : {};
  const presets = STYLE_PRESETS.some(p=>p[0] === base) ? STYLE_PRESETS : STYLE_PRESETS.concat([[base, base + ' (unknown: plays Balanced)', '']]);
  const own = Object.keys(s).filter(k=>k !== 'base' && k !== 'sliders' && k !== 'finishDowned');
  return `<section class="sh">
      <h3>Combat style <small>how it leans on the War Table</small></h3>
      <div class="sh-grid wide2">
        <label class="sf"><span>Preset</span><select data-ai="base" data-owner="${key}">${presets.map(([v,l,d])=>`<option value="${escapeAttr(v)}" title="${escapeAttr(d)}" ${base === v ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></label>
        ${pc ? '' : `<label class="sf" title="What it does about a party member at 0 hit points."><span>Downed party members</span><select data-ai="finishDowned" data-owner="${key}">${STYLE_DOWNED.map(([v,l])=>`<option value="${v}" ${(s.finishDowned || 'second-down') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`}
      </div>
      <div class="style-sliders">${STYLE_SLIDERS.map(([k, label, lo, hi])=>{ const n = sliderStep(sliders[k]); return `
        <label class="style-row"><span class="style-name">${label}</span><span class="style-end">${lo}</span>
          <input type="range" min="-2" max="2" step="1" value="${n}" data-ai="${k}" data-owner="${key}" aria-label="${label}: ${lo} to ${hi}" title="${stepWords(n, lo, hi)}">
          <span class="style-end">${hi}</span></label>`; }).join('')}
      </div>
      <p class="help">The sliders push the preset one way or the other; the middle leaves it as it is.${pc ? '' : ' A monster plans only for the one fight, so Resources changes little for it, and a mindless creature never weighs risk, so that slider does nothing for it.'}${own.length ? ` This creature also has hand-written settings (${escapeHtml(own.join(', '))}), which are kept.` : ''}</p>
    </section>`;
}
['forgeDynamic'].forEach(gridId=>{
  const grid = document.getElementById(gridId);
  const onExt = el=>{
    const c = creatureByKey(el.dataset.owner); if(!c) return;
    const k = el.dataset.ext;
    if(k === 'bonusDisengage'){
      const named = (c.actions||[]).some(a=>a.actionSlot===1&&/cunning action|nimble escape|disengage/i.test(a.name||''));
      c.ext = c.ext || {};
      if(el.checked === named) delete c.ext.bonusDisengage; else c.ext.bonusDisengage = el.checked;   // only store it when it overrides the name
      if(!Object.keys(c.ext).length) delete c.ext;
    }
    else if(k === 'blindsight' || k === 'elvenAccuracy' || k === 'initAdvantage' || k === 'steadyAim' || k === 'packTactics' || k === 'hover') setCreatureExt(c, k, el.checked || undefined);
    else if(k === 'assassinate'){
      setCreatureExt(c, k, el.checked || undefined);
      if(c.ext && c.ext.sneakAttack){ if(el.checked) c.ext.sneakAttack.assassinate = (c.class && c.class.level) || c.ext.sneakAttack.assassinate || 0; else delete c.ext.sneakAttack.assassinate; }
    }
    else if(k === 'sneakDice'){
      const t = el.value.trim();
      if(!t) setCreatureExt(c, 'sneakAttack', undefined);
      else setCreatureExt(c, 'sneakAttack', Object.assign({}, (c.ext && c.ext.sneakAttack) || {}, { dice: t }, c.ext && c.ext.assassinate ? { assassinate: (c.class && c.class.level) || 0 } : {}));
    }
    else if(k === 'escapeBonus' || k === 'athletics' || k === 'speed' || k === 'initBonus' || k === 'fly' || k === 'climb' || k === 'luck' || k === 'legendaryResistance' || k === 'legendaryActions') setCreatureExt(c, k, el.value.trim() === '' || ((k === 'fly' || k === 'climb' || k === 'luck' || k === 'legendaryResistance') && !(parseFloat(el.value) > 0)) ? undefined : parseFloat(el.value));
    else if(k === 'resist' || k === 'immune' || k === 'vulnerable' || k === 'condImmune'){
      const list = el.value.split(/[,;]/).map(x=>x.trim()).filter(Boolean).map(x=> k === 'condImmune' ? x.charAt(0).toUpperCase() + x.slice(1).toLowerCase() : x.toLowerCase());
      setCreatureExt(c, k, list.length ? list : undefined);
    }
    else if(k === 'aiTier') setCreatureExt(c, k, el.value === 'auto' ? undefined : el.value);
    else setCreatureExt(c, k, el.value === 'Medium' ? undefined : el.value);   // Medium is the default
    c._warnings = validateMonster(c);
    refreshPreview();
  };
  grid.addEventListener('input', ev=>{ if(ev.target.dataset.ext && ev.target.tagName==='INPUT' && ev.target.type!=='checkbox') onExt(ev.target); });
  grid.addEventListener('change', ev=>{ if(ev.target.dataset.ext && (ev.target.tagName==='SELECT' || ev.target.type==='checkbox')) onExt(ev.target); });
  const onStyle = el=>{
    const c = creatureByKey(el.dataset.owner); if(!c) return;
    const k = el.dataset.ai;
    if(k === 'base' || k === 'finishDowned') setStyle(c, { [k]: el.value });
    else { setStyle(c, { slider: [k, el.value] }); const row = STYLE_SLIDERS.find(x=>x[0] === k); if(row) el.title = stepWords(sliderStep(el.value), row[2], row[3]); }
    refreshPreview();
  };
  grid.addEventListener('input', ev=>{ if(ev.target.dataset.ai && ev.target.tagName==='INPUT') onStyle(ev.target); });
  grid.addEventListener('change', ev=>{ if(ev.target.dataset.ai && ev.target.tagName==='SELECT') onStyle(ev.target); });
});
['forgeDynamic'].forEach(function wireEditor(gridId){
  const grid = document.getElementById(gridId);
  grid.addEventListener('click', handleEditorClick);
  grid.addEventListener('input', ev=>{
    const el = ev.target;
    if(el.tagName === 'INPUT' && el.dataset.aid && el.type !== 'checkbox') handleFieldChange(el);
  });
  grid.addEventListener('change', ev=>{
    const el = ev.target;
    if(!el.dataset.aid) return;
    if(el.tagName === 'SELECT' || el.type === 'checkbox') handleFieldChange(el);
  });
});

/* ---------------------------------------------------------
   State
--------------------------------------------------------- */
let encounters = [ freshEncounter() ];
let activeIdx = 0;

function freshEncounter(){
  return { monsters: [], playersSurprised:false, monstersSurprised:false, shortRest:false };
}
/* the encounter's light (docs/ai-v2.md "Phase 10"): absent = bright, as before; the War Table and the engine read the same field */
const LIGHTS = { sun: 'Sunlight', dim: 'Dim light', dark: 'Darkness (torches)' };
function lightSelectHtml(e, attrs){
  return `<select ${attrs} title="The fight's light. In dim light or darkness, creatures without darkvision carry a torch (bright 20 ft, dim 20 ft more). Sunlight: Sunlight Sensitivity applies."><option value="">Bright light</option>${Object.keys(LIGHTS).map(k=>`<option value="${k}" ${e.light === k ? 'selected' : ''}>${LIGHTS[k]}</option>`).join('')}</select>`;
}
/* does a monster of this encounter have lair actions (the "Lair actions" toggle shows then; lairActions: false turns them off) */
function encHasLair(e){
  return !!(e && (e.monsters || []).some(m => (m.actions || []).some(a => a.actionSlot === 3)));
}
function uid(){
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c=>{
    const r = Math.random()*16|0, v = c==='x'?r:(r&0x3|0x8);
    return v.toString(16);
  });
}

/* =========================================================
   THE WORKSHOP — a sidebar (party, encounters, library, import, file) and one main panel.
   The main panel shows whatever is selected: a creature's sheet, an encounter, the library,
   the statblock importer or save & load.
   Creature keys stay as before: 'p3' = party member 3, '2' = monster 2 of encounters[activeIdx].
   ========================================================= */
let sel = { kind: 'enc', e: 0 };
const statView = new Set();          // creature ids shown as a read-only statblock
const CLASS_LIST = ['artificer','barbarian','bard','cleric','druid','fighter','monk','paladin','ranger','rogue','sorcerer','warlock','wizard'];
const SIZES = ['Tiny','Small','Medium','Large','Huge','Gargantuan'];
const encName = (e, i) => (e && e.name && String(e.name).trim()) || `Encounter ${i + 1}`;
const keyOfSel = () => sel.kind === 'pc' ? 'p' + sel.i : sel.kind === 'mon' ? String(sel.i) : null;

function select(next){
  sel = next;
  if(sel.kind === 'mon' || sel.kind === 'enc' || sel.kind === 'import') activeIdx = Math.max(0, Math.min(encounters.length - 1, sel.e | 0));
  renderForge();
  // bring the panel into view: above it after scrolling down, or below the stacked sidebar on a phone
  const main = document.querySelector('.forge-main');
  const stacked = window.matchMedia && window.matchMedia('(max-width:860px)').matches;
  if(main && (main.getBoundingClientRect().top < 0 || (stacked && currentView === 'forge'))) main.scrollIntoView({ block: 'start', behavior: stacked ? 'smooth' : 'auto' });
  scheduleSave();
}
/* keep the selection pointing at something that exists */
function fixSel(){
  if(sel.kind === 'pc' && !PARTY_PLAYERS[sel.i]) sel = PARTY_PLAYERS.length ? { kind: 'pc', i: PARTY_PLAYERS.length - 1 } : { kind: 'enc', e: 0 };
  if((sel.kind === 'enc' || sel.kind === 'mon' || sel.kind === 'import') && !encounters[sel.e]) sel = { kind: 'enc', e: Math.max(0, encounters.length - 1) };
  if(sel.kind === 'mon' && !encounters[sel.e].monsters[sel.i]) sel = { kind: 'enc', e: sel.e };
  if(sel.kind === 'mon' || sel.kind === 'enc' || sel.kind === 'import') activeIdx = sel.e;
}

/* ---------------- sidebar ---------------- */
/* the tier a monster plays on when its Smartness is Auto (from its Intelligence and type) */
function tierOfSafe(c){
  try{ if(window.TacEngine && TacEngine.tierOf){ const t = TacEngine.tierOf(Object.assign({}, c, { ext: Object.assign({}, c.ext, { aiTier: undefined }) })); return t.charAt(0).toUpperCase() + t.slice(1); } }catch(e){}
  return '?';
}
function crText(c){ return c.cr !== undefined && c.cr !== '' && c.cr !== '—' ? 'CR ' + c.cr : ''; }
function renderSide(){
  const side = document.getElementById('forgeSide'); if(!side) return;
  const on = (k, extra) => sel.kind === k && (!extra || extra());
  const dot = c => (c._warnings && c._warnings.length) ? '<span class="ae-dot" title="Has possible issues"></span>' : '';
  const libN = libraryItems().length;
  let h = `<div class="side-tools">
      <button class="side-tool ${on('import')?'on':''}" data-go="import" title="Paste a statblock">＋ Statblock</button>
      <button class="side-tool ${on('roster')?'on':''}" data-add-pc title="Add a party member from a character sheet or a ready-made build">＋ Character</button>
      <button class="side-tool ${on('library')?'on':''}" data-go="library" title="Saved creatures">Library${libN ? ` <b>${libN}</b>` : ''}</button>
      <button class="side-tool ${on('file')?'on':''}" data-go="file" title="Download, load, day name">Save &amp; load</button>
    </div>`;
  h += `<div class="side-group"><div class="side-h"><span>Party</span><button class="side-plus" data-add-pc title="Add a party member">＋</button></div>`;
  h += PARTY_PLAYERS.map((p, i)=>`<button class="side-row ${on('pc', ()=>sel.i===i)?'on':''}" data-sel-pc="${i}">
      <span class="sr-name">${escapeHtml(p.name || 'Unnamed')}${dot(p)}</span>
      <span class="sr-meta">${escapeHtml(p.class ? `${p.class.type} ${p.class.level}` : '')} · AC ${p.AC} · ${p.hp} HP</span></button>`).join('') || '<div class="side-empty">No party members yet.</div>';
  h += `</div>`;
  encounters.forEach((e, ei)=>{
    const od = oddsFor(ei), fresh = od && od.sig === oddsSig(ei);
    const badge = fresh && od.E ? `<span class="odds-badge ${od.E.winRate < .7 ? 'bad' : od.E.winRate < .95 ? 'mid' : 'good'}" title="Party wins ${Math.round(od.E.winRate*100)}% (quick odds)">${Math.round(od.E.winRate*100)}%</span>` : '';
    h += `<div class="side-group"><button class="side-h enc ${on('enc', ()=>sel.e===ei)?'on':''}" data-sel-enc="${ei}"><span>${escapeHtml(encName(e, ei))}</span>${badge}</button>`;
    h += e.monsters.map((m, mi)=>`<button class="side-row sub ${on('mon', ()=>sel.e===ei && sel.i===mi)?'on':''}" data-sel-mon="${ei}:${mi}">
        <span class="sr-name">${(m.count||1) > 1 ? `<i>${m.count}×</i> ` : ''}${escapeHtml(m.name || 'Unnamed')}${dot(m)}</span>
        <span class="sr-meta">${escapeHtml([crText(m), 'AC ' + m.AC, m.hp + ' HP', ((m.ext && m.ext.aiTier && m.ext.aiTier !== 'auto') ? m.ext.aiTier.charAt(0).toUpperCase() + m.ext.aiTier.slice(1) : tierOfSafe(m)) + ' AI'].filter(Boolean).join(' · '))}</span></button>`).join('');
    h += `<button class="side-add" data-import-to="${ei}">＋ add creatures</button></div>`;
  });
  h += `<button class="side-new" data-new-enc>＋ New encounter</button>`;
  side.innerHTML = h;
}
document.getElementById('forgeSide').addEventListener('click', ev=>{
  const b = ev.target.closest('button'); if(!b) return;
  if(b.dataset.go) return select({ kind: b.dataset.go, e: activeIdx });
  if(b.dataset.selPc !== undefined) return select({ kind: 'pc', i: +b.dataset.selPc });
  if(b.dataset.selEnc !== undefined) return select({ kind: 'enc', e: +b.dataset.selEnc });
  if(b.dataset.selMon){ const [e, i] = b.dataset.selMon.split(':').map(Number); return select({ kind: 'mon', e, i }); }
  if(b.dataset.importTo !== undefined) return select({ kind: 'import', e: +b.dataset.importTo });
  if(b.dataset.addPc !== undefined) return select({ kind: 'roster' });
  if(b.dataset.newEnc !== undefined){ encounters.push(freshEncounter()); refreshPreview(); return select({ kind: 'enc', e: encounters.length - 1 }); }
});

/* ---------------- the main panel ---------------- */
function renderMain(){
  const dyn = document.getElementById('forgeDynamic');
  document.getElementById('panelImport').style.display = sel.kind === 'import' ? '' : 'none';
  document.getElementById('panelFile').style.display = sel.kind === 'file' ? '' : 'none';
  if(sel.kind === 'import'){ dyn.innerHTML = ''; fillImportTargets(); return; }
  if(sel.kind === 'file'){ dyn.innerHTML = ''; return; }
  if(sel.kind === 'library'){ dyn.innerHTML = libraryHtml(); return; }
  if(sel.kind === 'roster'){ dyn.innerHTML = rosterHtml(); return; }
  if(sel.kind === 'enc'){ dyn.innerHTML = encounterHtml(sel.e); return; }
  const key = keyOfSel(), c = key !== null ? creatureByKey(key) : null;
  if(!c){ sel = { kind: 'enc', e: activeIdx }; dyn.innerHTML = encounterHtml(activeIdx); return; }
  c._warnings = validateMonster(c);
  dyn.innerHTML = statView.has(c.id) ? statblockPage(key, c) : sheetHtml(key, c);
}
function renderForge(){ fixSel(); renderSide(); renderMain(); }
/* the names the rest of the site (and the War Table's stats panel) calls */
function renderParty(){ renderForge(); }
function renderMonsters(){ renderForge(); }
function renderAll(){ renderForge(); refreshPreview(); }

/* ---------------- party bar (above the War Table) ---------------- */
function renderPartyBar(){
  const bar = document.getElementById('partyBar');
  bar.innerHTML = PARTY_PLAYERS.map((p,i) =>
    `<div class="chip chip-link" data-chip="${i}" title="Edit ${escapeAttr(p.name)} in the Forge"><b>${escapeHtml(p.name)}</b> · AC ${p.AC} · ${p.hp} HP · ${escapeHtml(p.class?.type || '')} ${p.class?.level ?? ''}</div>`
  ).join('');
}
document.getElementById('partyBar').addEventListener('click', ev=>{
  const chip = ev.target.closest('[data-chip]'); if(!chip) return;
  if(currentView !== 'forge') showView('forge');
  select({ kind: 'pc', i: +chip.dataset.chip });
});

/* ---------------- a creature's sheet ---------------- */
const num = v => (v === undefined || v === null) ? '' : v;
function xv(c, k){ return c.ext && c.ext[k] !== undefined ? c.ext[k] : undefined; }
function cfInput(key, f, label, val, attrs, tip){
  return `<label class="sf"><span>${label}</span><input data-cf="${f}" data-owner="${key}" value="${escapeAttr(String(num(val)))}" ${attrs || ''} ${tip ? `title="${escapeAttr(tip)}"` : ''}></label>`;
}
function exInput(key, k, label, val, attrs, tip){
  return `<label class="sf"><span>${label}</span><input data-ext="${k}" data-owner="${key}" value="${escapeAttr(String(num(val)))}" ${attrs || ''} ${tip ? `title="${escapeAttr(tip)}"` : ''}></label>`;
}
function exCheck(key, k, label, checked, tip){
  return `<label class="sc" ${tip ? `title="${escapeAttr(tip)}"` : ''}><input type="checkbox" data-ext="${k}" data-owner="${key}" ${checked ? 'checked' : ''}> ${label}</label>`;
}
function listVal(c, k){ return ((c.ext && c.ext[k]) || []).join(', '); }
function bonusDisengageOn(c){
  return (c.ext && c.ext.bonusDisengage === true) || (!(c.ext && c.ext.bonusDisengage === false) && (c.actions||[]).some(a=>a.actionSlot===1&&/cunning action|nimble escape|disengage/i.test(a.name||'')));
}
function sheetHtml(key, c){
  const pc = key[0] === 'p';
  const sv = (c.ext && c.ext.saves) || {};
  const sizeSel = `<select data-ext="size" data-owner="${key}" aria-label="Size">${SIZES.map(z=>`<option ${((c.ext&&c.ext.size)||'Medium')===z?'selected':''}>${z}</option>`).join('')}</select>`;
  const ident = pc
    ? `${sizeSel}<select data-cf="class.type" data-owner="${key}" aria-label="Class">${CLASS_LIST.map(x=>`<option ${c.class?.type===x?'selected':''}>${x}</option>`).join('')}</select>
       <label class="inl">level <input data-cf="class.level" data-owner="${key}" type="number" min="1" max="20" value="${c.class?.level ?? 1}"></label>`
    : `${sizeSel}<input class="inl-type" data-cf="type" data-owner="${key}" value="${escapeAttr(c.type || '')}" placeholder="type" aria-label="Creature type">
       <label class="inl">CR <input data-cf="cr" data-owner="${key}" value="${escapeAttr(c.cr || '')}" style="width:52px"></label>
       <label class="inl">× <input data-cf="count" data-owner="${key}" type="number" min="1" value="${c.count ?? 1}" style="width:52px" title="How many of this creature"></label>`;
  return `<article class="sheet" data-key="${key}">
    <div class="sheet-top">
      <div class="sheet-id">
        <input class="sheet-name" data-cf="name" data-owner="${key}" value="${escapeAttr(c.name || '')}" aria-label="Name" placeholder="Name">
        <div class="sheet-sub">${ident}</div>
      </div>
      <div class="sheet-tools">
        <div class="seg"><button class="on">Edit</button><button data-statview="${key}">Statblock</button></div>
        ${pc ? '' : `<button class="mini-btn" data-lib-save="${key}" title="Keep a copy in the library to reuse in other encounters">Save to library</button>`}
        <button class="mini-btn" data-dup="${key}" title="Duplicate">Duplicate</button>
        <button class="mini-btn danger" data-del="${key}">${pc ? 'Remove' : 'Delete'}</button>
      </div>
    </div>
    <div id="warn-${key}">${warningsHtml(c, key)}</div>

    <section class="sh">
      <h3>Toughness</h3>
      <div class="sh-grid">
        ${cfInput(key, 'AC', 'Armor class', c.AC, 'type="number"')}
        ${cfInput(key, 'hp', 'Hit points', c.hp, 'type="number"')}
        ${exInput(key, 'initBonus', 'Initiative', xv(c,'initBonus'), 'type="number" placeholder="+0"')}
        ${exInput(key, 'legendaryResistance', 'Legendary resistance', xv(c,'legendaryResistance'), 'type="number" min="0" placeholder="—"', 'Uses per day. The War Table spends them to turn failed saves that matter (disabling conditions, big damage) into successes.')}
        ${exInput(key, 'luck', 'Luck points', xv(c,'luck'), 'type="number" min="0" placeholder="—"', 'Lucky feat: points per long rest. Spent to reroll a hit against it or a failed save that matters.')}
      </div>
      <div class="sh-checks">${exCheck(key, 'initAdvantage', 'Initiative with advantage', !!xv(c,'initAdvantage'))}</div>
    </section>

    <section class="sh">
      <h3>Saving throws <small>blank = the average save</small></h3>
      <div class="saves6">${SAVE_ABS.map(([k,l])=>`<label>${l}<input type="number" data-save="${k}" data-owner="${key}" value="${typeof sv[k] === 'number' ? sv[k] : ''}" placeholder="${c.saveBonus ?? 0}"></label>`).join('')}</div>
    </section>

    <section class="sh">
      <h3>Movement</h3>
      <div class="sh-grid">
        ${exInput(key, 'speed', 'Walk (ft)', xv(c,'speed'), 'type="number" step="5" min="0" placeholder="30"')}
        ${exInput(key, 'fly', 'Fly (ft)', xv(c,'fly'), 'type="number" step="5" min="0" placeholder="—"', 'Flyers ignore difficult ground and ledges, rise out of melee reach to shoot or cast and drop level with a target to fight. Knocked prone, grappled, restrained or out cold, they fall (1d6 per 10 ft) unless they can hover.')}
        ${exInput(key, 'climb', 'Climb (ft)', xv(c,'climb'), 'type="number" step="5" min="0" placeholder="—"', 'Scales ledges of 10 ft or more with no Athletics check and no extra movement.')}
        ${exInput(key, 'athletics', 'Athletics', xv(c,'athletics'), 'type="number" placeholder="= escape"', 'For climbing ledges of 10 ft or more without a climb speed. Blank = the escape bonus.')}
        ${exInput(key, 'escapeBonus', 'Escape grapples', xv(c,'escapeBonus'), 'type="number" placeholder="= save"', 'Athletics or Acrobatics, whichever is better. Blank = the average save.')}
      </div>
      <div class="sh-checks">
        ${exCheck(key, 'hover', 'Can hover', !!xv(c,'hover'), 'Stays in the air when knocked prone, grappled or slowed to 0; only falls if knocked out.')}
        <label class="sc" title="Disengage as a bonus action (Cunning Action, Nimble Escape). Detected from a bonus action with one of those names."><input type="checkbox" data-ext="bonusDisengage" data-owner="${key}" ${bonusDisengageOn(c)?'checked':''}> Disengage as a bonus action</label>
      </div>
    </section>

    <section class="sh">
      <h3>Damage &amp; conditions</h3>
      <div class="sh-grid wide2">
        ${exInput(key, 'resist', 'Resistances', listVal(c,'resist'), 'placeholder="fire, nonmagical slashing…"', 'Takes half damage of these types.')}
        ${exInput(key, 'immune', 'Immunities', listVal(c,'immune'), 'placeholder="poison…"', 'Takes no damage of these types.')}
        ${exInput(key, 'vulnerable', 'Vulnerabilities', listVal(c,'vulnerable'), 'placeholder="—"', 'Takes double damage of these types.')}
        ${exInput(key, 'condImmune', 'Condition immunities', listVal(c,'condImmune'), 'placeholder="Frightened, Poisoned…"', 'Conditions it can\'t be given.')}
      </div>
    </section>

    <section class="sh">
      <h3>Traits &amp; tactics</h3>
      <div class="sh-checks">
        ${exCheck(key, 'blindsight', 'Blindsight', !!xv(c,'blindsight'), 'Sees hidden and invisible creatures within 30 ft.')}
        ${exCheck(key, 'packTactics', 'Pack Tactics', !!xv(c,'packTactics'), 'Advantage on attacks against a creature that has one of its allies (not incapacitated) within 5 ft.')}
        ${exCheck(key, 'elvenAccuracy', 'Elven Accuracy', !!xv(c,'elvenAccuracy'), 'Advantage rolls three d20s instead of two.')}
        ${exCheck(key, 'assassinate', 'Assassinate', !!xv(c,'assassinate'), 'Advantage against creatures that haven\'t acted yet, and +rogue level damage on a round-1 Sneak Attack.')}
        ${exCheck(key, 'steadyAim', 'Steady Aim', !!xv(c,'steadyAim'), 'Bonus action: advantage on the next attack this turn if it hasn\'t moved.')}
      </div>
      <div class="sh-grid">
        ${exInput(key, 'sneakDice', 'Sneak Attack', xv(c,'sneakAttack') && c.ext.sneakAttack.dice, 'placeholder="e.g. 2d6"', 'Once per turn, on a hit with a finesse or ranged weapon, with advantage or an ally next to the target.')}
        ${exInput(key, 'legendaryActions', 'Legendary actions / round', xv(c,'legendaryActions'), 'type="number" min="0" placeholder="3"', 'Only matters if it has legendary actions.')}
        ${pc ? '' : `<label class="sf" title="Who it targets, whether it flees, how much it knows of the party. Auto reads the Intelligence score and creature type (mindless, animal instinct, or cunning for everything else); legendary or lair actions, Legendary Resistance (even alone) or a reaction that acts on a foe make it a Boss."><span>Smartness</span><select data-ext="aiTier" data-owner="${key}">${[['auto', 'Auto: ' + tierOfSafe(c)],['mindless','Mindless'],['animal','Animal instinct'],['cunning','Cunning'],['boss','Boss']].map(([v,l])=>`<option value="${v}" ${(((c.ext&&c.ext.aiTier)==='genius'?'cunning':(c.ext&&c.ext.aiTier))||'auto')===v?'selected':''}>${l}</option>`).join('')}</select></label>`}
      </div>
    </section>

    ${stylePanel(key, c)}

    <section class="sh">
      <h3>Resources</h3>
      ${resourcesPanel(key, c)}
    </section>

    ${customMechanicsPanel(key, c)}

    <section class="sh">
      <h3>Actions</h3>
      ${actionEditor(key, c)}
    </section>

    <section class="sh">
      <h3>Spellcasting</h3>
      ${spellbookPanel(key, c)}
    </section>

    <details class="sh sh-export" ${openJson.has(c.id) ? 'open' : ''} data-export-details="${c.id}">
      <summary>Export details <small>the classic day-file fields, kept in step automatically</small></summary>
      <div class="sh-grid">
        ${cfInput(key, 'saveBonus', 'Average save', c.saveBonus, 'type="number" step="0.01"', 'The day file has a single save bonus. It follows the six saves above whenever all six are filled in.')}
        ${pc ? '' : cfInput(key, 'src', 'Source', c.src || '', '', 'Where it comes from (optional)')}
      </div>
      <div class="help" style="margin:8px 0 4px;">Actions as stored (edit with care):</div>
      <div class="actions-json"><textarea data-json-actions="${key}" spellcheck="false">${escapeHtml(JSON.stringify(c.actions||[], null, 2))}</textarea>
      <div class="row-btns"><button class="mini-btn" data-json-apply="${key}">Apply</button></div></div>
    </details>
  </article>`;
}

/* ---------------- read-only statblock ---------------- */
const ABIL_NAME = { str:'Str', dex:'Dex', con:'Con', int:'Int', wis:'Wis', cha:'Cha' };
const sgn = n => (n >= 0 ? '+' : '') + n;
function dmgWords(a){ const t = a.ext && a.ext.damageType; return t ? ' ' + String(t).replace(/\//g, ' or ').replace(/\s*\+\s*/g, ' and ') : ''; }
function statblockLine(a){
  const ex = a.ext || {};
  const range = typeof ex.range === 'number' ? ex.range : null;
  let s = '';
  if(a.type === 'template') return `Built-in: ${a.templateOptions?.templateName || '?'}.`;
  if(a.type === 'atk' && !a.useSaves){
    const melee = range === null || range <= 10;
    s = `${melee ? 'Melee' : 'Ranged'} attack: ${sgn(Number(a.toHit) || 0)} to hit, ${melee ? 'reach ' + (range || 5) : 'range ' + range} ft.${a.targets > 1 ? ` ${a.targets} attacks.` : ''} Hit: ${ex.wtDpr || a.dpr}${dmgWords(a)} damage${a.targets > 1 ? ' each' : ''}.`;
    if(a.riderEffect) s += ` ${a.riderEffect.dc < 99 ? `DC ${a.riderEffect.dc} save or ` : ''}${describeBuff(a.riderEffect.buff)}.`;
  } else if(a.type === 'atk'){
    const ar = ex.area;
    s = `${ar ? `${ar.size}-ft ${ar.shape === 'sphere' ? 'radius' : ar.shape}${ar.shape === 'emanation' ? ' around it' : ''}${range && ar.shape === 'sphere' ? ` within ${range} ft` : ''}` : (range ? `One creature within ${range} ft` : 'Target')}: DC ${a.toHit} ${(ex.saveAbility || 'save').toUpperCase()} save, ${ex.dot ? ex.dot.dice + ' each turn' : a.dpr}${dmgWords(a)} damage on a failure${a.halfOnSave ? ', half on a success' : ''}.`;
    if(a.riderEffect) s += ` Failure also: ${describeBuff(a.riderEffect.buff)}.`;
  } else if(a.type === 'debuff'){
    const ar = ex.area;
    s = `${ar ? `${ar.size}-ft ${ar.shape === 'sphere' ? 'radius' : ar.shape}` : (a.targets > 1 ? `Up to ${a.targets} creatures` : 'One creature')}${range ? ` within ${range} ft` : ''}: ${a.saveDC < 99 ? `DC ${a.saveDC} ${(ex.saveAbility || '').toUpperCase()} save or ` : ''}${describeBuff(a.buff)}.`;
  } else if(a.type === 'buff'){
    const d = describeBuff(a.buff);
    s = /^no effect/.test(d) ? '' : `${a.target === 'self' ? 'Itself' : a.target}: ${d}.`;
  } else if(a.type === 'heal'){
    s = `${a.target === 'self' ? 'Itself' : (a.targets > 1 ? `Up to ${a.targets} allies` : 'An ally')}${range ? ` within ${range} ft` : ''}: regains ${a.amount}${a.tempHP ? ' temporary' : ''} HP.`;
  }
  const extra = extBits(a).filter(b=>!/^(melee|\d+ ft)$/.test(b) && b !== (ex.damageType || '') && b !== 'War Table only' && b !== 'export only');
  if(extra.length) s += (s ? ' ' : '') + extra.map(b=>b.charAt(0).toUpperCase() + b.slice(1)).join('. ') + '.';
  return s;
}
function freqTag(a){
  const f = a.freq;
  if(!f || f === 'at will') return '';
  if(f === '1/fight' || f === '1/day') return ` (${f === '1/day' ? '1/Day' : '1/Fight'})`;
  if(f.reset === 'recharge') return f.cooldownRounds >= 6 ? ' (Recharge 6)' : f.cooldownRounds >= 3 ? ' (Recharge 5–6)' : ' (Recharge 4–6)';
  if(f.reset === 'sr' || f.reset === 'lr') return ` (${f.uses}/${f.reset === 'sr' ? 'Short' : 'Long'} Rest)`;
  return '';
}
function statblockHtml(c, pc){
  const ex = c.ext || {};
  const sv = ex.saves || {};
  const speed = [`${ex.speed ?? 30} ft.`].concat(ex.fly ? [`fly ${ex.fly} ft.${ex.hover ? ' (hover)' : ''}`] : [], ex.climb ? [`climb ${ex.climb} ft.`] : []).join(', ');
  const line = (k, v) => v ? `<div class="sb-line"><b>${k}</b> ${v}</div>` : '';
  const acts = (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
  const group = (title, slots, intro) => {
    const list = acts.filter(a=>slots.includes(a.actionSlot));
    if(!list.length) return '';
    return `<h4>${title}</h4>${intro ? `<p class="sb-intro">${intro}</p>` : ''}${list.map(a=>`<p><b><i>${escapeHtml(a.name || 'Unnamed')}${escapeHtml(freqTag(a))}.</i></b> ${escapeHtml(statblockLine(a))}</p>`).join('')}`;
  };
  const traits = [];
  if(ex.legendaryResistance) traits.push([(ex.legResName || 'Legendary Resistance') + ' (' + ex.legendaryResistance + '/Day)', 'If it fails a saving throw, it can choose to succeed instead.' + (ex.legResName ? ' (Legendary Resistance.)' : '')]);
  ((Array.isArray(ex.traits) && ex.traits) || []).forEach(t=>traits.push([(t && t.name) || 'Custom mechanic', traitLine(t || {}).replace(/^[^—]*— /, '')]));
  if(ex.packTactics) traits.push(['Pack Tactics', 'Advantage on an attack roll against a creature if at least one of its allies is within 5 ft of it and isn\'t incapacitated.']);
  if(ex.sneakAttack && ex.sneakAttack.dice) traits.push(['Sneak Attack (1/Turn)', `Extra ${ex.sneakAttack.dice} damage on a hit with advantage, or with an ally next to the target.`]);
  if(ex.elvenAccuracy) traits.push(['Elven Accuracy', 'Rolls three d20s when it has advantage.']);
  if(ex.assassinate) traits.push(['Assassinate', 'Advantage against creatures that haven\'t taken a turn yet.']);
  if(ex.luck) traits.push(['Lucky (' + ex.luck + '/Day)', 'Rerolls a hit against it or a failed save that matters.']);
  if(bonusDisengageOn(c)) traits.push(['Nimble', 'Can Disengage as a bonus action.']);
  acts.filter(a=>a.actionSlot === 5 || a.actionSlot === 6).forEach(a=>traits.push([a.name + freqTag(a), statblockLine(a)]));
  const sb = ex.spellbook;
  let spells = '';
  if(sb && (sb.spells || []).length){
    const byL = {};
    sb.spells.forEach(sp=>{ const L = parseInt(sp.level, 10) || 0; (byL[L] = byL[L] || []).push(sp.name || sp.templateOptions?.templateName || '?'); });
    const slots = (sb.slots || []).map((n, i)=>n ? `${['1st','2nd','3rd','4th','5th','6th','7th','8th','9th'][i]} ${n}` : '').filter(Boolean).join(', ');
    spells = `<p><b><i>Spellcasting.</i></b> Slots${sb.slotReset === 'sr' ? ' (back on a short rest)' : ''}: ${escapeHtml(slots || 'none')}.</p>` +
      Object.keys(byL).sort((a,b)=>a-b).map(L=>`<p class="sb-spells">${+L ? ['1st','2nd','3rd','4th','5th','6th','7th','8th','9th'][L-1] + ' level' : 'Cantrips'}: <i>${escapeHtml(byL[L].join(', ').toLowerCase())}</i></p>`).join('');
  }
  const kind = pc ? `${ex.size || 'Medium'} ${c.class ? c.class.type + ' ' + c.class.level : 'adventurer'}` : `${ex.size || 'Medium'} ${c.type || 'creature'}`;
  const legN = ex.legendaryActions ?? 3;
  return `<div class="statblock">
    <h2>${escapeHtml(c.name || 'Unnamed')}${!pc && (c.count||1) > 1 ? ` <small>×${c.count}</small>` : ''}</h2>
    <div class="sb-kind">${escapeHtml(kind)}</div>
    <hr>
    ${line('Armor Class', escapeHtml(String(c.AC)))}
    ${line('Hit Points', escapeHtml(String(c.hp)))}
    ${line('Speed', escapeHtml(speed))}
    ${line('Initiative', ex.initBonus !== undefined ? escapeHtml(sgn(ex.initBonus) + (ex.initAdvantage ? ' (advantage)' : '')) : '')}
    <hr>
    <div class="sb-saves">${SAVE_ABS.map(([k])=>`<div><b>${ABIL_NAME[k]}</b><span>${typeof sv[k] === 'number' ? sgn(sv[k]) : sgn(Math.round(c.saveBonus || 0))}</span></div>`).join('')}</div>
    <div class="sb-saves-note">saving throws</div>
    <hr>
    ${line('Damage Resistances', escapeHtml((ex.resist || []).join(', ')))}
    ${line('Damage Immunities', escapeHtml((ex.immune || []).join(', ')))}
    ${line('Damage Vulnerabilities', escapeHtml((ex.vulnerable || []).join(', ')))}
    ${line('Condition Immunities', escapeHtml((ex.condImmune || []).join(', ')))}
    ${line('Senses', ex.blindsight ? 'blindsight 30 ft.' : '')}
    ${!pc && c.cr ? line('Challenge', escapeHtml(String(c.cr))) : ''}
    ${traits.length || spells ? '<hr>' : ''}
    ${traits.map(([n, t])=>`<p><b><i>${escapeHtml(n)}.</i></b> ${escapeHtml(t)}</p>`).join('')}
    ${spells}
    ${group('Actions', [0])}
    ${group('Bonus Actions', [1])}
    ${group('Reactions', [4])}
    ${group('Legendary Actions', [2], `It can take ${legN} legendary action${legN === 1 ? '' : 's'}, one at a time at the end of another creature's turn.`)}
    ${group('Lair Actions', [3], 'On initiative count 20, it takes one lair action.')}
    ${group('Before the Fight', [-3])}
    ${group('When Reduced to 0 HP', [-1])}
    ${group('When It Drops a Foe', [-2])}
  </div>`;
}
function statblockPage(key, c){
  return `<article class="sheet" data-key="${key}">
    <div class="sheet-top">
      <div class="sheet-id"><div class="sheet-title">${escapeHtml(c.name || 'Unnamed')}</div></div>
      <div class="sheet-tools">
        <div class="seg"><button data-editview="${key}">Edit</button><button class="on">Statblock</button></div>
        <button class="mini-btn" data-print>Print</button>
        ${key[0] === 'p' ? '' : `<button class="mini-btn" data-lib-save="${key}">Save to library</button>`}
      </div>
    </div>
    ${statblockHtml(c, key[0] === 'p')}
  </article>`;
}

/* ---------------- an encounter ---------------- */
/* the encounter's War Table map: the presets of data/maps.js ('' = painted by hand on the War Table). The map is kept with the War Table, not in the day file */
function mapPickHtml(ei){
  let cur = 'open';
  try{ if(window.WarTable && WarTable.mapPreset) cur = WarTable.mapPreset(ei); }catch(e){}
  return `<label class="inl" title="The map this fight is played on, on the War Table. Choosing one puts everyone back on their starting squares">Map <select data-enc-map="${ei}">${cur ? '' : '<option value="" selected>Painted by hand</option>'}${MAP_PRESETS.map(p=>`<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select></label>`;
}
function encounterHtml(ei){
  const e = encounters[ei]; if(!e) return '';
  const od = oddsFor(ei), sig = oddsSig(ei), fresh = od && od.sig === sig;
  const E = od && od.E;
  const pct = x => Math.round(x * 100) + '%';
  const oddsBody = !e.monsters.length ? `<div class="empty-note" style="padding:6px 0;">Add creatures to see the odds.</div>`
    : oddsRunning === ei ? `<div class="odds-run"><span class="spinner"></span>Fighting… <span id="oddsProg">0</span> / ${QUICK_N}</div>`
    : E ? `<div class="tiles">
        <div class="tile ${E.winRate < .9 ? 'warn' : ''}"><div class="k">Party wins</div><div class="v">${pct(E.winRate)}</div></div>
        <div class="tile ${E.anyDeath > .05 ? 'warn' : ''}"><div class="k">A PC dies</div><div class="v">${pct(E.anyDeath)}</div></div>
        <div class="tile"><div class="k">Someone goes down</div><div class="v">${pct(E.anyDown)}</div></div>
        <div class="tile"><div class="k">Typical length</div><div class="v">${E.roundsMedian}<small> rds</small></div></div>
        <div class="tile"><div class="k">Party HP left</div><div class="v">${pct(E.hpMedian)}</div></div>
      </div>
      <div class="odds-note">${fresh ? '' : '<b>Out of date:</b> the party or this encounter changed since. '}${od.n} fights against a fresh, fully rested party, on this encounter's War Table map and settings (seed ${od.seed}).</div>`
    : `<div class="odds-note">Runs this fight ${QUICK_N} times on the War Table against a fresh party. Takes a few seconds.</div>`;
  return `<article class="sheet enc-page">
    <div class="sheet-top">
      <div class="sheet-id">
        <input class="sheet-name" data-enc-name="${ei}" value="${escapeAttr(e.name || '')}" placeholder="${escapeAttr('Encounter ' + (ei + 1))}" aria-label="Encounter name">
        <div class="sheet-sub enc-opts">
          <label class="sc"><input type="checkbox" data-enc-opt="playersSurprised" data-e="${ei}" ${e.playersSurprised?'checked':''}> Party surprised</label>
          <label class="sc"><input type="checkbox" data-enc-opt="monstersSurprised" data-e="${ei}" ${e.monstersSurprised?'checked':''}> Monsters surprised</label>
          <label class="sc"><input type="checkbox" data-enc-opt="shortRest" data-e="${ei}" ${e.shortRest?'checked':''}> Short rest before it</label>
          ${encHasLair(e) ? `<label class="sc" title="Off: the fight is not in their lair, so no lair actions on initiative count 20"><input type="checkbox" data-enc-opt="lairActions" data-e="${ei}" ${e.lairActions !== false ? 'checked' : ''}> Lair actions</label>` : ''}
          <label class="sc">Light ${lightSelectHtml(e, `data-enc-light="${ei}"`)}</label>
          ${mapPickHtml(ei)}
        </div>
      </div>
      <div class="sheet-tools">
        <button class="mini-btn" data-enc-move="-1" data-e="${ei}" ${ei === 0 ? 'disabled' : ''} title="Earlier in the day">↑</button>
        <button class="mini-btn" data-enc-move="1" data-e="${ei}" ${ei === encounters.length - 1 ? 'disabled' : ''} title="Later in the day">↓</button>
        <button class="mini-btn" data-enc-dup="${ei}">Duplicate</button>
        <button class="mini-btn danger" data-enc-del="${ei}">Delete</button>
      </div>
    </div>

    <section class="sh odds-card">
      <h3>Quick odds <span class="sh-actions">${e.monsters.length ? `<button class="mini-btn" data-odds="${ei}" ${oddsRunning !== null ? 'disabled' : ''}>${E ? 'Run again' : `Run ${QUICK_N} fights`}</button><button class="mini-btn" data-to-war="${ei}">Open on the War Table →</button>` : ''}</span></h3>
      ${oddsBody}
    </section>

    <section class="sh">
      <h3>Creatures</h3>
      ${e.monsters.length ? `<div class="crit-list">${e.monsters.map((m, mi)=>`
        <div class="crit">
          <button class="crit-main" data-sel-mon="${ei}:${mi}">
            <span class="sr-name">${escapeHtml(m.name || 'Unnamed')}${m._warnings && m._warnings.length ? '<span class="ae-dot"></span>' : ''}</span>
            <span class="sr-meta">${escapeHtml([((m.ext && m.ext.size) || 'Medium') + ' ' + (m.type || ''), crText(m), 'AC ' + m.AC, m.hp + ' HP', (m.actions || []).length + ' actions'].filter(Boolean).join(' · '))}</span>
          </button>
          <div class="crit-count" title="How many">
            <button data-count="${ei}:${mi}:-1" aria-label="One fewer">−</button><span>${m.count || 1}</span><button data-count="${ei}:${mi}:1" aria-label="One more">+</button>
          </div>
          <button class="mini-btn danger" data-crit-del="${ei}:${mi}" title="Remove from the encounter">✕</button>
        </div>`).join('')}</div>` : `<div class="empty-note">No creatures yet.</div>`}
      <div class="ae-add">
        <button class="mini-btn" data-import-to="${ei}">＋ Paste a statblock</button>
        <button class="mini-btn" data-go-lib="${ei}">＋ From the library</button>
        <button class="mini-btn" data-blank="${ei}">＋ Blank creature</button>
      </div>
    </section>
  </article>`;
}

/* ---------------- quick odds ---------------- */
const QUICK_N = 60;
let oddsRunning = null;
const oddsStore = new Map();          // encounter object -> { sig, E, n }
function oddsFor(ei){ return encounters[ei] ? oddsStore.get(encounters[ei]) : null; }
function warOpts(ei){
  try{ if(window.WarTable && WarTable.simOpts) return WarTable.simOpts(ei); }catch(e){}
  return {};
}
/* the War Table's seed, shared with quick odds (a fixed seed repeats; "new each run" picks a fresh one per run) */
function warSeed(){
  try{ if(window.WarTable && WarTable.seed) return WarTable.seed(); }catch(e){}
  return { seed: 1, random: false };
}
function oddsSig(ei){
  const e = encounters[ei]; if(!e) return '';
  const s = warSeed();
  return JSON.stringify([PARTY_PLAYERS.map(exportCreature), e.monsters.map(exportCreature), !!e.playersSurprised, !!e.monstersSurprised, warOpts(ei), s.random ? 'random' : s.seed].concat(e.lairActions === false ? ['no lair'] : [], LIGHTS[e.light] ? ['light ' + e.light] : []));
}
async function runQuickOdds(ei){
  const e = encounters[ei];
  if(oddsRunning !== null || !e || !e.monsters.length) return;
  oddsRunning = ei; renderForge();
  const day = { name: 'quick', players: PARTY_PLAYERS.map(exportCreatureForSim), encounters: encounters.map((x, i)=>i === ei ? Object.assign({ monsters: x.monsters.map(exportCreatureForSim), playersSurprised: !!x.playersSurprised, monstersSurprised: !!x.monstersSurprised }, x.lairActions === false ? { lairActions: false } : {}, LIGHTS[x.light] ? { light: x.light } : {}) : { monsters: [] }) };
  const opts = Object.assign({}, warOpts(ei), { only: ei });
  const runs = [], base = (window.WarTable && WarTable.nextSeed) ? WarTable.nextSeed() : 1, sig = oddsSig(ei);
  try{
    for(let i = 0; i < QUICK_N; i += 6){
      for(let j = i; j < Math.min(QUICK_N, i + 6); j++){ const seed = (base + j * 7919) >>> 0; runs.push({ seed, res: TacEngine.runDay(day, Object.assign({}, opts, { seed })) }); }
      const p = document.getElementById('oddsProg'); if(p) p.textContent = Math.min(QUICK_N, i + 6);
      await new Promise(r=>setTimeout(r, 0));
    }
    const sum = TacEngine.summarize(day, runs, opts);
    const E = sum.encounters.find(x=>x.index === ei);
    oddsStore.set(e, { sig, E, n: QUICK_N, seed: base });
  }catch(err){
    console.error(err);
    oddsStore.set(e, { sig, E: null, n: 0 });
    setStatus('parseStatus', 'Quick odds failed: ' + escapeHtml(err.message || String(err)), 'err');
  }
  oddsRunning = null;
  renderForge();
}
/* the War Table reads the creatures as they are (spell list and all), not the compiled export */
function exportCreatureForSim(m){ return JSON.parse(JSON.stringify(stripInternal(m))); }

/* ---------------- the library ---------------- */
const LIB_KEY = 'forge-library-v1';
let libCache = null, libQuery = '';
function libraryItems(){
  if(libCache) return libCache;
  try{ libCache = JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); }catch(e){ libCache = []; }
  if(!Array.isArray(libCache)) libCache = [];
  return libCache;
}
function librarySave(list){
  libCache = list;
  try{ localStorage.setItem(LIB_KEY, JSON.stringify(list)); return true; }catch(e){ return false; }
}
function addToLibrary(c){
  const list = libraryItems().slice();
  const copy = JSON.parse(JSON.stringify(stripInternal(c)));
  copy.count = 1;
  const i = list.findIndex(x=>x.libId && x.libId === c.libId);
  copy.libId = c.libId || uid(); c.libId = copy.libId;
  copy.savedAt = Date.now();
  if(i >= 0) list[i] = copy; else list.unshift(copy);
  return librarySave(list) ? (i >= 0 ? 'updated' : 'added') : 'failed';
}
function cloneCreature(src){
  const c = JSON.parse(JSON.stringify(stripInternal(src)));
  c.id = uid(); delete c.savedAt;
  const ren = {};
  (c.actions || []).forEach(a=>{ const n = uid(); ren[a.id] = n; a.id = n; });
  const spells = (c.ext && c.ext.spellbook && c.ext.spellbook.spells) || [];
  spells.forEach(sp=>{ const n = uid(); ren[sp.id] = n; sp.id = n; });
  // a summon tied to its own spell (Spiritual Weapon) keeps pointing at that spell under its new id
  c.actions.concat(spells).forEach(a=>{
    const ex = a && a.ext; if(!ex) return;
    if(ex.grantsBuff && ren[ex.grantsBuff.id]) ex.grantsBuff.id = ren[ex.grantsBuff.id];
    if(ex.requiresBuff && ren[ex.requiresBuff]) ex.requiresBuff = ren[ex.requiresBuff];
  });
  c._warnings = validateMonster(c);
  return c;
}

/* ---------------- the class roster: ready-made level-5 characters ---------------- */
/* ---------------- resources: shared pools (Focus Points, Superiority Dice, Sorcery Points…) ---------------- */
function resourcesPanel(key, c){
  const R = (c.ext && c.ext.resources) || {}, names = Object.keys(R);
  const users = n => (c.actions || []).filter(a=>a.ext && (a.ext.resource === n || (a.ext.bolt && a.ext.bolt.resource === n))).map(a=>a.name + (a.ext.bolt && a.ext.bolt.resource === n ? ' (a hit rider, one per hit)' : ''))
    .concat(((c.ext && c.ext.traits) || []).filter(t=>JSON.stringify((t && t.do) || []).indexOf('"' + n + '"') >= 0).map(t=>(t.name || 'a trait') + ' (custom mechanics)')).filter((x, i, arr)=>arr.indexOf(x) === i);
  return `<div class="res-list">${names.map((n, i)=>{ const r = R[n] || {}, u = users(n); return `<div class="res-row">
      <label class="sf"><span>Name</span><input data-res="${i}" data-rf="name" data-owner="${key}" value="${escapeAttr(n)}"></label>
      <label class="sf"><span>Amount</span><input data-res="${i}" data-rf="uses" data-owner="${key}" type="number" min="0" value="${+r.uses || 0}"></label>
      <label class="sf"><span>Comes back on</span><select data-res="${i}" data-rf="reset" data-owner="${key}">${[['sr','a short rest'],['lr','a long rest'],['fight','each fight (from its start)']].map(([v,l])=>`<option value="${v}" ${(r.reset||'lr')===v?'selected':''}>${l}</option>`).join('')}</select></label>
      <label class="sf" title="What it holds when a fight starts. Blank = full (the amount). Patience-style pools that build up start at 0; the amount is then the most it can hold."><span>Starts at</span><input data-res="${i}" data-rf="start" data-owner="${key}" type="number" min="0" value="${typeof r.start === 'number' ? r.start : ''}" placeholder="full"></label>
      <label class="sf" title="Regains this many when it rolls initiative with none left (Superiority Dice, Uncanny Metabolism and the like). Blank = none."><span>Back on initiative if out</span><input data-res="${i}" data-rf="regainOnInit" data-owner="${key}" type="number" min="0" value="${r.regainOnInit || ''}" placeholder="—"></label>
      <button class="mini-btn" data-res-del="${i}" data-owner="${key}" title="Remove this resource">✕</button>
      <div class="res-users">${u.length ? 'Used by: ' + escapeHtml(u.join(', ')) : 'No action spends it yet: pick it under an action\'s "Spends from".'}</div>
    </div>`; }).join('')}</div>
    <button class="mini-btn" data-res-add data-owner="${key}">＋ Add a resource</button>
    <p class="hint">Points or dice several actions share, like Ki or Focus Points, Superiority Dice or Sorcery Points. Give an action a cost from one under its frequency.</p>`;
}
/* ---------------- custom mechanics (advanced): ext.traits as JSON (docs/custom-mechanics.md) ---------------- */
const cmDrafts = new Map();      // creature id → { text, messages } while what was typed is not valid yet
function traitLine(t){
  const W = typeof TacEngine !== 'undefined' && TacEngine.traitAiWords ? TacEngine.traitAiWords(t) : { scored: [], only: [], inert: [] };
  const words = (t.do || []).map(e=>e && typeof e === 'object' ? Object.keys(e)[0] : '?').join(', ');
  const ai = W.only.length ? `simulated on the War Table; the AI does not plan for ${W.only.join(', ')}` : 'simulated, and the AI plans for it';
  return `${t.name || 'Unnamed'} — when ${t.when}${t.if && t.if.length ? ' (' + t.if.map(c=>Object.keys(c).join('+')).join(', ') + ')' : ''}${t.once ? ', once a ' + t.once : ''}${t.reaction ? ', its reaction' : ''}: ${words}. ${ai}${W.inert.length ? '; ' + W.inert.join('; ') : ''}.`;
}
function customMechanicsPanel(key, c){
  const traits = (c.ext && c.ext.traits) || [], dr = cmDrafts.get(c.id);
  const text = dr ? dr.text : (traits.length ? JSON.stringify(traits, null, 2) : '');
  const msgs = dr ? dr.messages : [];
  return `<details class="sh sh-cm" ${traits.length || dr ? 'open' : ''} data-cm-details="${c.id}">
    <summary>Custom mechanics (advanced) <small>${traits.length ? traits.length + ' trait' + (traits.length > 1 ? 's' : '') : 'none'}</small></summary>
    <p class="hint">Rules the War Table runs from a small fixed vocabulary: <code>[{ "name", "when", "if": [...], "once", "optional", "do": [...] }]</code>. Triggers: turnStart, turnEnd, beforeAction, onHit, onMiss, onDamaged, onSave, roll; and (v2) afterDamaged, beforeDamaged, nearTurnStart, nearAttack, nearSave, allyDamaged, foeEnters. The importer's "isn't modelled" notes offer stubs to paste here. Words are listed in docs/custom-mechanics.md; anything else is refused. A pool a trait names must exist under Resources.</p>
    <textarea class="cm-box" id="cm-${key}" data-cm-text="${key}" rows="${Math.min(18, Math.max(4, text.split('\n').length + 1))}" spellcheck="false" placeholder='[{ "name": "Patience", "when": "turnEnd", "do": [{ "gain": { "res": "Patience", "perUnused": ["move", "bonus", "action"], "cap": 5 } }] }]'>${escapeHtml(text)}</textarea>
    <div><button class="mini-btn" data-cm-apply="${key}">Apply</button>${traits.length ? ` <button class="mini-btn" data-cm-clear="${key}">Remove all</button>` : ''}</div>
    <div id="cm-msg-${key}">${msgs.length ? `<ul class="schema-errors cm-errors">${msgs.map(m=>`<li>${escapeHtml(m)}</li>`).join('')}</ul>` : ''}</div>
    ${traits.length ? `<ul class="cm-list">${traits.map(t=>`<li>${escapeHtml(traitLine(t))}</li>`).join('')}</ul>` : ''}
  </details>`;
}
/* parse and check what was typed; on success the traits go on the creature. Returns { ok, messages } (the smoke test drives it) */
function applyCustomMechanics(c, text){
  const t = String(text || '').trim();
  let list;
  if(!t) list = [];
  else {
    try{ list = JSON.parse(t); }catch(e){ return { ok: false, messages: ['Not valid JSON: ' + (e && e.message || e)] }; }
    if(list && !Array.isArray(list) && typeof list === 'object') list = [list];       // one trait on its own is fine
  }
  if(!Array.isArray(list)) return { ok: false, messages: ['Custom mechanics must be a list of traits: [ { … }, … ]'] };
  const ext = Object.assign({}, c.ext || {}, { traits: list, traitsV: 1 });
  const messages = typeof TacEngine !== 'undefined' && TacEngine.validateTraits ? TacEngine.validateTraits(ext, c.actions || []) : [];
  if(messages.length) return { ok: false, messages };
  c.ext = c.ext || {};
  if(list.length){ c.ext.traits = list; c.ext.traitsV = 1; } else { delete c.ext.traits; delete c.ext.traitsV; }
  c._warnings = validateMonster(c);
  return { ok: true, messages: [] };
}
function onCustomMechanics(key, clear){
  const c = creatureByKey(key); if(!c) return;
  const box = document.getElementById('cm-' + key);
  const res = applyCustomMechanics(c, clear ? '' : (box ? box.value : ''));
  if(res.ok){ cmDrafts.delete(c.id); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave(); }
  else cmDrafts.set(c.id, { text: box ? box.value : '', messages: res.messages });
  rerenderFor(key);
}
function onResourceField(el){
  const c = creatureByKey(el.dataset.owner); if(!c || !c.ext || !c.ext.resources) return;
  const names = Object.keys(c.ext.resources), old = names[+el.dataset.res]; if(old === undefined) return;
  const r = c.ext.resources[old], f = el.dataset.rf;
  if(f === 'name'){
    const nn = el.value.trim(); if(!nn || nn === old || c.ext.resources[nn]) return;
    const out = {}; names.forEach(n=>{ out[n === old ? nn : n] = c.ext.resources[n]; }); c.ext.resources = out;
    (c.actions || []).concat((c.ext.spellbook && c.ext.spellbook.spells) || []).forEach(a=>{ if(a.ext && a.ext.resource === old) a.ext.resource = nn; if(a.ext && a.ext.bolt && a.ext.bolt.resource === old) a.ext.bolt.resource = nn; });
  }
  else if(f === 'uses') r.uses = Math.max(0, parseInt(el.value, 10) || 0);
  else if(f === 'reset') r.reset = el.value;
  else if(f === 'regainOnInit'){ const n = parseInt(el.value, 10); if(n > 0) r.regainOnInit = n; else delete r.regainOnInit; }
  else if(f === 'start'){ const n = parseInt(el.value, 10); if(n >= 0) r.start = n; else delete r.start; }
  c._warnings = validateMonster(c); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave();
}

/* ---------------- character sheets → party members ---------------- */
let sheetDraft = '', sheetFile = null;      // sheetFile: { name, kind: 'pdf'|'image', mime, b64, text }
function sheetFileInfo(){ return sheetFile ? `Loaded ${escapeHtml(sheetFile.name)}${sheetFile.text ? '' : ' (a picture only: use Read with Claude)'}.` : ''; }
function addSheetPlayer(res, how){
  const p = res.player;
  p.id = uid(); (p.actions || []).forEach(a=>{ a.id = uid(); });
  ((p.ext && p.ext.spellbook && p.ext.spellbook.spells) || []).forEach(sp=>{ sp.id = uid(); });
  if(PARTY_PLAYERS.some(x=>x.name === p.name)){ let n = 2; while(PARTY_PLAYERS.some(x=>x.name === p.name + ' ' + n)) n++; p.name += ' ' + n; }
  PARTY_PLAYERS.push(p); sheetDraft = ''; sheetFile = null;
  renderPartyBar(); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave();
  select({ kind: 'pc', i: PARTY_PLAYERS.length - 1 });
}
let pdfjsReady = null;
function loadPdfJs(){
  if(pdfjsReady) return pdfjsReady;
  pdfjsReady = new Promise((ok, no)=>{
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    s.onload = ()=>{ const lib = window.pdfjsLib; if(!lib) return no(new Error('pdf.js did not load')); lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; ok(lib); };
    s.onerror = ()=>{ pdfjsReady = null; no(new Error("Couldn't load the PDF reader (are you offline?).")); };
    document.head.appendChild(s);
  });
  return pdfjsReady;
}
/* a PDF sheet as text: its form fields as "Field: value" lines, then the text on its pages */
async function pdfText(buf){
  const lib = await loadPdfJs();
  const doc = await lib.getDocument({ data: buf }).promise;
  const out = [];
  try{
    const fields = await doc.getFieldObjects();
    if(fields) for(const k in fields){ const v = (fields[k] || []).map(f=>f.value).find(v=>v !== undefined && v !== null && v !== '' && v !== 'Off'); if(v !== undefined && typeof v !== 'boolean') out.push(`${k}: ${String(v).replace(/\r?\n/g, ', ')}`); }
  }catch(e){}
  if(!out.length){
    // some exports (e.g. D&D Beyond's) have filled form widgets but no AcroForm, so getFieldObjects finds nothing; read the widgets themselves
    for(let i = 1; i <= Math.min(doc.numPages, 12); i++){
      try{
        const an = await (await doc.getPage(i)).getAnnotations();
        an.forEach(a=>{ const v = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue; if(a.subtype === 'Widget' && a.fieldName && typeof v === 'string' && v.trim() && v !== 'Off') out.push(`${a.fieldName.trim()}: ${v.replace(/\r?\n/g, ', ')}`); });
      }catch(e){}
    }
  }
  // the page text: "Label: value" lines for the captions and values it can pair by position, then the rows (SheetReader.layoutText)
  const pages = [];
  for(let i = 1; i <= Math.min(doc.numPages, 12); i++){
    const pg = await doc.getPage(i), tc = await pg.getTextContent();
    pages.push(tc.items.map(it=>({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height })));
  }
  SheetReader.layoutText(pages).forEach(l=>out.push(l));
  return out.filter(Boolean).join('\n');
}
const b64Of = buf => { let s = ''; const b = new Uint8Array(buf); for(let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
async function onSheetFile(file){
  if(!file) return;
  setStatus('sheetStatus', 'Reading ' + escapeHtml(file.name) + '…');
  const buf = await file.arrayBuffer();
  const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name), isImg = /^image\//.test(file.type);
  try{
    if(isPdf){
      sheetFile = { name: file.name, kind: 'pdf', mime: 'application/pdf', b64: b64Of(buf), text: '' };
      try{ sheetFile.text = await pdfText(buf); }catch(e){ setStatus('sheetStatus', escapeHtml(e.message) + ' Read with Claude still works.', 'err'); return; }
      if(sheetFile.text.replace(/\s/g, '').length < 40) sheetFile.text = '';
    } else if(isImg){
      sheetFile = { name: file.name, kind: 'image', mime: file.type, b64: b64Of(buf), text: '' };
    } else {
      sheetFile = null; sheetDraft = new TextDecoder().decode(buf);
      const ta = document.getElementById('sheetInput'); if(ta) ta.value = sheetDraft;
    }
    setStatus('sheetStatus', sheetFile ? sheetFileInfo() : 'Loaded ' + escapeHtml(file.name) + '.', 'ok');
  }catch(e){ setStatus('sheetStatus', 'Couldn\'t read that file: ' + escapeHtml(e.message), 'err'); }
}
async function readSheet(){
  const ta = document.getElementById('sheetInput'); sheetDraft = ta ? ta.value : sheetDraft;
  let text = sheetDraft.trim();
  const link = text.match(/^https?:\/\/(?:www\.)?dndbeyond\.com\/(?:profile\/[^\/]+\/)?characters\/(\d+)/i);
  if(link){
    // a browser won't let this page fetch D&D Beyond (it blocks other sites), so the character data goes through a tab and the clipboard
    const api = 'https://character-service.dndbeyond.com/character/v5/character/' + link[1];
    setStatus('sheetStatus', `D&amp;D Beyond doesn't let other sites fetch a character, so: <a href="${api}" target="_blank" rel="noopener">open the character data ↗</a> (it must be a public character), press Ctrl+A then Ctrl+C on that page, come back and <button class="mini-btn" data-sheet-clip>paste from clipboard</button>`, 'err');
    return;
  }
  if(!text && sheetFile && sheetFile.text) text = sheetFile.text;
  if(!text){ setStatus('sheetStatus', sheetFile ? 'This PDF has no text in it (it was printed or exported as a picture), so it can\'t be read here. Use Read with Claude, or paste the sheet from D&amp;D Beyond (the character link or its JSON).' : 'Paste a sheet or upload a file first.', 'err'); return; }
  try{ addSheetPlayer(SheetReader.read(text), 'text'); }
  catch(e){ setStatus('sheetStatus', escapeHtml(e.message), 'err'); }
}
async function readSheetWithClaude(){
  const ta = document.getElementById('sheetInput'); sheetDraft = ta ? ta.value : sheetDraft;
  const key = lsGet(API_KEY_STORE);
  if(!key){ setStatus('sheetStatus', 'Add an Anthropic API key first, under ＋ Statblock → Convert with Claude.', 'err'); return; }
  const content = [];
  if(sheetFile && sheetFile.kind === 'pdf') content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: sheetFile.b64 } });
  else if(sheetFile && sheetFile.kind === 'image') content.push({ type: 'image', source: { type: 'base64', media_type: sheetFile.mime, data: sheetFile.b64 } });
  if(sheetDraft.trim()) content.push({ type: 'text', text: sheetDraft.trim() });
  if(!content.length){ setStatus('sheetStatus', 'Paste a sheet or upload a file first.', 'err'); return; }
  content.push({ type: 'text', text: 'Read this D&D 5e character sheet. Answer with one JSON object and nothing else, in this shape:\n' + SheetReader.FACTS_SCHEMA + '\nUse the numbers printed on the sheet (totals, not base values). Leave out anything the sheet does not show.' });
  setStatus('sheetStatus', 'Claude is reading the sheet…');
  try{
    const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: lsGet(API_MODEL_STORE) || DEFAULT_MODEL, max_tokens: 4000, messages: [{ role: 'user', content }] }) });
    const data = await res.json().catch(()=>null);
    if(!res.ok || !data || data.type === 'error') throw new Error(data && data.error ? data.error.message : 'HTTP ' + res.status);
    const out = (data.content || []).filter(b=>b.type === 'text').map(b=>b.text).join('\n');
    const fo = out.indexOf('{'), lo = out.lastIndexOf('}');
    const facts = JSON.parse(out.slice(fo, lo + 1));
    facts.src = 'Claude';
    addSheetPlayer(SheetReader.read(facts), 'claude');
  }catch(e){ setStatus('sheetStatus', 'Claude couldn\'t read it: ' + escapeHtml(e.message), 'err'); }
}
function rosterHtml(){
  const builds = typeof CLASS_BUILDS !== 'undefined' ? CLASS_BUILDS : [];
  const defNames = DEFAULT_PARTY.map(p=>p.name).join(', ');
  return `<article class="sheet lib-page">
    <div class="sheet-top">
      <div class="sheet-id"><div class="sheet-title">Add a party member</div><div class="sheet-sub">Read one from a character sheet, or start from a ready-made level-5 character (2024 rules) and edit it like any other sheet.</div></div>
    </div>
    <div class="parse-box sheet-import">
      <div class="sheet-h">From a character sheet</div>
      <textarea id="sheetInput" placeholder="Paste a character sheet here: text copied from D&amp;D Beyond, Roll20 or a doc, a D&amp;D Beyond or Foundry VTT JSON export, or a D&amp;D Beyond character link…">${escapeHtml(sheetDraft)}</textarea>
      <div class="parse-row">
        <label class="ghost-btn file-btn" title="A fillable PDF sheet (D&amp;D Beyond, the official sheet), a JSON export, a text file, or a picture of a sheet">Upload a file<input type="file" id="sheetFile" accept=".json,.txt,.md,.pdf,.png,.jpg,.jpeg,.webp,application/json,application/pdf,image/*"></label>
        <span class="status" id="sheetStatus">${sheetFileInfo()}</span>
        <button class="ghost-btn" data-sheet-claude title="Sends the sheet to Claude with the API key from ＋ Statblock → Convert with Claude">Read with Claude</button>
        <button class="primary-btn" data-sheet-read>Read sheet</button>
      </div>
      <div class="hint">Read right here in your browser: name, class and level, AC, HP, speed, scores, saves, weapon attacks, spells and spell slots, plus the class features the War Table has rules for (Extra Attack, Action Surge, Second Wind, Rage, Sneak Attack, Lay on Hands, Bardic Inspiration…). Anything it had to guess is listed as a note on the new character. A scanned or printed PDF, or a photo, has no text to read: use Read with Claude for those.</div>
    </div>
    <div class="crit-list">${builds.map(c=>{
      const sb = c.ext && c.ext.spellbook;
      const meta = [c.ext && c.ext.build, 'AC ' + c.AC, c.hp + ' HP', sb ? sb.spells.length + ' spells' : (c.actions || []).length + ' actions'].filter(Boolean).join(' · ');
      return `<div class="crit">
        <div class="crit-main static"><span class="sr-name">${escapeHtml(c.name)}</span><span class="sr-meta">${escapeHtml(meta)}</span></div>
        <button class="mini-btn" data-roster-add="${escapeAttr(c.id)}">＋ Add</button>
      </div>`; }).join('')}
      <div class="crit">
        <div class="crit-main static"><span class="sr-name">Blank adventurer</span><span class="sr-meta">One weapon attack, fill in the rest yourself</span></div>
        <button class="mini-btn" data-roster-blank>＋ Add</button>
      </div>
    </div>
    <div class="empty-note">Want the starting party back? <button class="mini-btn" data-roster-party>Use the default party</button>
      <span class="sr-meta">${escapeHtml(defNames)}. Replaces the current party; download it first from Day file if you want to keep it.</span></div>
  </article>`;
}
function libraryHtml(){
  const q = libQuery.trim().toLowerCase();
  const all = libraryItems();
  const hit = c => !q || [c.name, c.type, c.cr, 'cr ' + c.cr].join(' ').toLowerCase().includes(q);
  const list = all.filter(hit);
  const srd = (typeof SRD_MONSTERS !== 'undefined' ? SRD_MONSTERS : []).filter(hit);
  const encOpts = encounters.map((e, i)=>`<option value="${i}" ${i === activeIdx ? 'selected' : ''}>${escapeHtml(encName(e, i))}</option>`).join('');
  return `<article class="sheet lib-page">
    <div class="sheet-top">
      <div class="sheet-id"><div class="sheet-title">Library</div><div class="sheet-sub">Creatures ready to drop into any encounter: the ones you've saved, and official monsters from the fifth edition System Reference Document.</div></div>
      <div class="sheet-tools"><label class="inl">Add to <select id="libTarget">${encOpts}</select></label></div>
    </div>
    <input class="lib-search" id="libSearch" placeholder="Search by name, type or CR…" value="${escapeAttr(libQuery)}">
    <section class="sh"><h3>Your creatures <small>kept in this browser</small></h3>
    ${!all.length ? `<div class="empty-note">Nothing saved yet. Open a creature and press <b>Save to library</b>.</div>`
      : !list.length ? `<div class="empty-note">None of yours match.</div>`
      : `<div class="crit-list">${list.map(c=>`<div class="crit">
          <div class="crit-main static"><span class="sr-name">${escapeHtml(c.name || 'Unnamed')}</span>
            <span class="sr-meta">${escapeHtml([((c.ext && c.ext.size) || 'Medium') + ' ' + (c.type || ''), crText(c), 'AC ' + c.AC, c.hp + ' HP', (c.actions || []).length + ' actions'].filter(Boolean).join(' · '))}</span></div>
          <button class="mini-btn" data-lib-add="${escapeAttr(c.libId)}">＋ Add</button>
          <button class="mini-btn danger" data-lib-del="${escapeAttr(c.libId)}" title="Remove from the library">✕</button>
        </div>`).join('')}</div>`}
    </section>
    <section class="sh"><h3>Official monsters <small>System Reference Document 5.2, 2024 rules</small></h3>
    ${!srd.length ? `<div class="empty-note">No official monster matches.</div>` : `<div class="crit-list">${srd.map(c=>`<div class="crit">
          <div class="crit-main static"><span class="sr-name">${escapeHtml(c.name)}</span>
            <span class="sr-meta">${escapeHtml([c.size + ' ' + c.type, 'CR ' + c.cr, 'AC ' + c.ac, c.hp + ' HP'].join(' · '))}</span></div>
          <button class="mini-btn" data-srd-add="${escapeAttr(c.id)}">＋ Add</button>
        </div>`).join('')}</div>`}
    <p class="srd-credit">${escapeHtml(typeof SRD_ATTRIBUTION !== 'undefined' ? SRD_ATTRIBUTION : '')} The statblocks are read into War Table creatures by this site's own reader; anything it couldn't model is listed in the parser notes on each creature. Statblock Forge is unofficial fan content and is not affiliated with or endorsed by Wizards of the Coast.</p>
    </section>
  </article>`;
}

/* ---------------- statblock import target ---------------- */
function fillImportTargets(){
  const s = document.getElementById('importTarget'); if(!s) return;
  s.innerHTML = encounters.map((e, i)=>`<option value="${i}" ${i === activeIdx ? 'selected' : ''}>${escapeHtml(encName(e, i))}</option>`).join('') + `<option value="new">A new encounter</option>`;
}

/* ---------------- events in the main panel ---------------- */
const dyn = document.getElementById('forgeDynamic');
dyn.addEventListener('click', ev=>{
  const b = ev.target.closest('button,[data-print]'); if(!b) return;
  const d = b.dataset;
  if(d.statview){ const c = creatureByKey(d.statview); if(c){ statView.add(c.id); renderMain(); } return; }
  if(d.editview){ const c = creatureByKey(d.editview); if(c){ statView.delete(c.id); renderMain(); } return; }
  if(d.print !== undefined){ window.print(); return; }
  if(d.resAdd !== undefined || d.resDel !== undefined){
    const c = creatureByKey(d.owner); if(!c) return;
    c.ext = c.ext || {};
    const R = c.ext.resources || {};
    if(d.resAdd !== undefined){ let n = 'Points', i = 2; while(R[n]) n = 'Points ' + i++; R[n] = { uses: 2, reset: 'sr' }; c.ext.resources = R; }
    else { const nm = Object.keys(R)[+d.resDel]; delete R[nm]; (c.actions || []).forEach(a=>{ if(a.ext && a.ext.resource === nm){ delete a.ext.resource; delete a.ext.resourceCost; } if(a.ext && a.ext.bolt && a.ext.bolt.resource === nm){ a.dpr = a.ext.bolt.base; delete a.ext.bolt; } }); if(!Object.keys(R).length) delete c.ext.resources; }
    return rerenderFor(d.owner);
  }
  if(d.cmApply !== undefined){ onCustomMechanics(d.cmApply, false); return; }
  if(d.cmClear !== undefined){ onCustomMechanics(d.cmClear, true); return; }
  if(d.sheetRead !== undefined){ readSheet(); return; }
  if(d.sheetClip !== undefined){
    if(!navigator.clipboard || !navigator.clipboard.readText){ setStatus('sheetStatus', 'This browser won\'t let the page read the clipboard: paste into the box above instead.', 'err'); return; }
    navigator.clipboard.readText().then(t=>{ const ta = document.getElementById('sheetInput'); if(ta) ta.value = t; sheetDraft = t; readSheet(); }).catch(()=>setStatus('sheetStatus', 'The clipboard was blocked: paste into the box above instead.', 'err'));
    return;
  }
  if(d.sheetClaude !== undefined){ readSheetWithClaude(); return; }
  if(d.rosterAdd || d.rosterBlank !== undefined){
    let p;
    if(d.rosterAdd){ const src = (typeof CLASS_BUILDS !== 'undefined' ? CLASS_BUILDS : []).find(x=>x.id === d.rosterAdd); if(!src) return; p = cloneCreature(src); }
    else p = { id: uid(), mode:'custom', class:{ type:'fighter', level:5, options:{} }, name:'New Adventurer', count:1, hp:40, AC:16, saveBonus:2,
      actions:[ { ...newAction('atk'), name:'Weapon Attack', dpr:'1d8 + 3', toHit:6, target:'enemy with least HP', ext: { range: 5 } } ] };
    if(PARTY_PLAYERS.some(x=>x.name === p.name)){ let n = 2; while(PARTY_PLAYERS.some(x=>x.name === p.name + ' ' + n)) n++; p.name += ' ' + n; }
    PARTY_PLAYERS.push(p); renderPartyBar(); refreshPreview();
    return select({ kind: 'pc', i: PARTY_PLAYERS.length - 1 });
  }
  if(d.rosterParty !== undefined){
    if(!confirm('Replace the current party with the default level-5 party? Your encounters stay.')) return;
    PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...JSON.parse(JSON.stringify(DEFAULT_PARTY)));
    renderPartyBar(); refreshPreview();
    return select({ kind: 'pc', i: 0 });
  }
  if(d.libSave){
    const c = creatureByKey(d.libSave); if(!c) return;
    const r = addToLibrary(c);
    b.textContent = r === 'failed' ? 'Couldn\'t save' : r === 'updated' ? '✓ Updated' : '✓ Saved';
    setTimeout(()=>{ renderSide(); }, 0); scheduleSave(); return;
  }
  if(d.dup){
    const key = d.dup, c = creatureByKey(key); if(!c) return;
    const copy = cloneCreature(c); copy.name = (c.name || 'Creature') + ' (copy)'; delete copy.libId;
    if(key[0] === 'p'){ PARTY_PLAYERS.splice(+key.slice(1) + 1, 0, copy); renderPartyBar(); refreshPreview(); return select({ kind: 'pc', i: +key.slice(1) + 1 }); }
    encounters[activeIdx].monsters.splice(+key + 1, 0, copy); refreshPreview();
    return select({ kind: 'mon', e: activeIdx, i: +key + 1 });
  }
  if(d.del){
    const key = d.del, c = creatureByKey(key); if(!c) return;
    if(!confirm(`${key[0] === 'p' ? 'Remove' : 'Delete'} ${c.name || 'this creature'}?`)) return;
    if(key[0] === 'p'){ PARTY_PLAYERS.splice(+key.slice(1), 1); renderPartyBar(); refreshPreview(); return select({ kind: 'pc', i: Math.max(0, +key.slice(1) - 1) }); }
    encounters[activeIdx].monsters.splice(+key, 1); refreshPreview();
    return select({ kind: 'enc', e: activeIdx });
  }
  if(d.jsonApply){
    const key = d.jsonApply, c = creatureByKey(key);
    const ta = dyn.querySelector(`textarea[data-json-actions="${key}"]`);
    try{ const parsed = JSON.parse(ta.value); if(!Array.isArray(parsed)) throw new Error('not a list'); parsed.forEach(a=>{ if(!a.id) a.id = uid(); }); c.actions = parsed; c._warnings = validateMonster(c); refreshPreview(); renderForge(); }
    catch(e){ alert('That actions JSON is invalid — fix it and try again.'); }
    return;
  }
  if(d.selMon){ const [e, i] = d.selMon.split(':').map(Number); return select({ kind: 'mon', e, i }); }
  if(d.importTo !== undefined) return select({ kind: 'import', e: +d.importTo });
  if(d.goLib !== undefined){ activeIdx = +d.goLib; return select({ kind: 'library' }); }
  if(d.blank !== undefined){
    const ei = +d.blank;
    const m = { id: uid(), mode: 'custom', name: 'New creature', type: 'humanoid', cr: '1', count: 1, hp: 20, AC: 13, saveBonus: 1,
      actions: [ { ...newAction('atk'), name: 'Strike', dpr: '1d8 + 2', toHit: 4, ext: { range: 5 } } ] };
    m._warnings = validateMonster(m);
    encounters[ei].monsters.push(m); refreshPreview();
    return select({ kind: 'mon', e: ei, i: encounters[ei].monsters.length - 1 });
  }
  if(d.count){
    const [e, i, dlt] = d.count.split(':').map(Number), m = encounters[e].monsters[i];
    m.count = Math.max(1, (m.count || 1) + dlt); refreshPreview(); renderForge(); return;
  }
  if(d.critDel){
    const [e, i] = d.critDel.split(':').map(Number), m = encounters[e].monsters[i];
    if(!confirm(`Remove ${m.name || 'this creature'} from the encounter?`)) return;
    encounters[e].monsters.splice(i, 1); refreshPreview(); renderForge(); return;
  }
  if(d.odds !== undefined){ runQuickOdds(+d.odds); return; }
  if(d.toWar !== undefined){ showView('war'); try{ if(window.WarTable && WarTable.openEncounter) WarTable.openEncounter(+d.toWar); }catch(e){} return; }
  if(d.encMove){
    const ei = +d.e, j = ei + (+d.encMove);
    if(j < 0 || j >= encounters.length) return;
    [encounters[ei], encounters[j]] = [encounters[j], encounters[ei]];
    refreshPreview(); return select({ kind: 'enc', e: j });
  }
  if(d.encDup !== undefined){
    const src = encounters[+d.encDup];
    const copy = Object.assign({ monsters: src.monsters.map(cloneCreature), playersSurprised: !!src.playersSurprised, monstersSurprised: !!src.monstersSurprised, shortRest: !!src.shortRest }, src.lairActions === false ? { lairActions: false } : {}, LIGHTS[src.light] ? { light: src.light } : {});
    if(src.name) copy.name = src.name + ' (copy)';
    encounters.splice(+d.encDup + 1, 0, copy); refreshPreview();
    return select({ kind: 'enc', e: +d.encDup + 1 });
  }
  if(d.encDel !== undefined){
    const ei = +d.encDel;
    if(encounters[ei].monsters.length && !confirm(`Delete ${encName(encounters[ei], ei)} and its ${encounters[ei].monsters.length} creature${encounters[ei].monsters.length === 1 ? '' : 's'}?`)) return;
    encounters.splice(ei, 1);
    if(!encounters.length) encounters.push(freshEncounter());
    refreshPreview(); return select({ kind: 'enc', e: Math.max(0, ei - 1) });
  }
  if(d.libAdd){
    const src = libraryItems().find(x=>x.libId === d.libAdd); if(!src) return;
    const t = document.getElementById('libTarget'), ei = t ? +t.value : activeIdx;
    const c = cloneCreature(src); c.libId = src.libId; c.count = 1;
    encounters[ei].monsters.push(c); refreshPreview();
    return select({ kind: 'mon', e: ei, i: encounters[ei].monsters.length - 1 });
  }
  if(d.srdAdd){
    const src = (typeof SRD_MONSTERS !== 'undefined' ? SRD_MONSTERS : []).find(x=>x.id === d.srdAdd); if(!src) return;
    const t = document.getElementById('libTarget'), ei = t ? +t.value : activeIdx;
    let m;
    try{ m = StatblockParser.parse(src.text).monsters[0]; }catch(e){ console.error(e); }
    if(!m) return;
    finishParsed([m]);
    m.src = 'SRD 5.2';
    encounters[ei].monsters.push(m); refreshPreview();
    return select({ kind: 'mon', e: ei, i: encounters[ei].monsters.length - 1 });
  }
  if(d.libDel){
    const src = libraryItems().find(x=>x.libId === d.libDel); if(!src) return;
    if(!confirm(`Remove ${src.name || 'this creature'} from the library? Creatures already in encounters stay.`)) return;
    librarySave(libraryItems().filter(x=>x.libId !== d.libDel)); renderForge(); return;
  }
});
dyn.addEventListener('input', ev=>{
  const el = ev.target;
  if(el.id === 'libSearch'){
    libQuery = el.value;
    const pos = el.selectionStart; renderMain();
    const s = document.getElementById('libSearch'); if(s){ s.focus(); try{ s.setSelectionRange(pos, pos); }catch(e){} }
    return;
  }
  if(el.dataset.encName !== undefined){
    const e = encounters[+el.dataset.encName]; if(!e) return;
    const v = el.value.trim(); if(v) e.name = el.value; else delete e.name;
    renderSide(); refreshPreview(); return;
  }
  if(el.dataset.cf !== undefined && el.tagName === 'INPUT') onCoreField(el);
  if(el.dataset.rf && el.dataset.rf !== 'name' && el.tagName === 'INPUT') onResourceField(el);
});
dyn.addEventListener('change', ev=>{
  const el = ev.target;
  if(el.id === 'sheetFile'){ onSheetFile(el.files && el.files[0]); el.value = ''; return; }
  if(el.dataset.rf){ onResourceField(el); if(el.dataset.rf === 'name') renderForge(); return; }
  if(el.dataset.encLight !== undefined){ const e = encounters[+el.dataset.encLight]; if(!e) return; if(LIGHTS[el.value]) e.light = el.value; else delete e.light; refreshPreview(); renderSide(); return; }
  if(el.dataset.encMap !== undefined){ try{ WarTable.setMapPreset(+el.dataset.encMap, el.value); }catch(e){ console.error(e); } renderForge(); return; }
  if(el.dataset.encOpt){const e = encounters[+el.dataset.e]; e[el.dataset.encOpt] = el.checked; refreshPreview(); renderSide(); return; }
  if(el.dataset.cf !== undefined && el.tagName === 'SELECT'){ onCoreField(el); renderForge(); }
});
dyn.addEventListener('toggle', ev=>{
  const d = ev.target; if(!d.dataset || d.dataset.exportDetails === undefined) return;
  if(d.open) openJson.add(d.dataset.exportDetails); else openJson.delete(d.dataset.exportDetails);
}, true);

/* name, HP, AC, count, CR, type, source, class, level, average save */
function onCoreField(el){
  const key = el.dataset.owner, c = creatureByKey(key); if(!c) return;
  const f = el.dataset.cf;
  if(f === 'class.type'){ c.class = c.class || { level: 1, options: {} }; c.class.type = el.value; c.class.options = c.class.options || {}; }
  else if(f === 'class.level'){ c.class = c.class || { type: 'fighter', options: {} }; c.class.level = Math.max(1, Math.min(20, parseInt(el.value, 10) || 1)); }
  else if(f === 'count'){ c.count = Math.max(1, parseInt(el.value, 10) || 1); }
  else if(['hp','AC','saveBonus'].includes(f)) c[f] = el.value === '' ? 0 : parseFloat(el.value);
  else c[f] = el.value;
  c._warnings = validateMonster(c);
  const w = document.getElementById('warn-' + key); if(w) w.innerHTML = warningsHtml(c, key);
  if(key[0] === 'p') renderPartyBar();
  renderSide();
  refreshPreview();
}

/* ---------------------------------------------------------
   Parse statblocks via Claude API
--------------------------------------------------------- */
/* Where the request goes: inside a Claude artifact the page can call the API without a key;
   anywhere else (GitHub Pages, a local copy) it needs the user's own Anthropic API key, which is kept
   only in this browser's localStorage and sent only to api.anthropic.com. */
const API_KEY_STORE = 'forge-anthropic-key', API_MODEL_STORE = 'forge-anthropic-model', API_USE_STORE = 'forge-use-claude';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
function lsGet(k){ try{ return localStorage.getItem(k) || ''; }catch(e){ return ''; } }
function lsSet(k, v){ try{ if(v) localStorage.setItem(k, v); else localStorage.removeItem(k); }catch(e){} }
(function initApiSettings(){
  const key = document.getElementById('apiKeyInput'), model = document.getElementById('apiModelInput');
  if(!key || !model) return;
  key.value = lsGet(API_KEY_STORE);
  const use = document.getElementById('useClaudeInput');
  if(use){ use.checked = lsGet(API_USE_STORE) === '1' && !!key.value; use.addEventListener('change', ()=>{ if(use.checked && !key.value.trim()){ use.checked = false; setStatus('parseStatus', 'Add an API key first to convert with Claude.', 'err'); } lsSet(API_USE_STORE, use.checked ? '1' : ''); }); }
  model.value = lsGet(API_MODEL_STORE) || DEFAULT_MODEL;
  key.addEventListener('change', ()=>{ lsSet(API_KEY_STORE, key.value.trim()); setStatus('parseStatus', key.value.trim() ? 'API key saved in this browser.' : 'API key removed.', 'ok'); });
  model.addEventListener('change', ()=>lsSet(API_MODEL_STORE, model.value.trim()));

})();

/* Split pasted text into separate statblocks on lines of dashes, so each one is its own request
   (long multi-monster pastes no longer run out of room in a single answer). */
function splitStatblocks(text){
  return text.split(/\n\s*-{3,}\s*\n/).map(t=>t.trim()).filter(t=>t.length > 0);
}

async function forgeOne(text){
  const key = lsGet(API_KEY_STORE);
  const headers = { 'Content-Type': 'application/json' };
  if(key){ headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01'; headers['anthropic-dangerous-direct-browser-access'] = 'true'; }
  let res;
  try{
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers,
      body: JSON.stringify({ model: lsGet(API_MODEL_STORE) || DEFAULT_MODEL, max_tokens: 16000, system: SYSTEM_PROMPT, messages: [{ role: 'user', content: text }] })
    });
  }catch(err){
    throw new Error(key ? "Couldn't reach the Anthropic API (network or browser blocked the request)." : 'This copy of the site needs an Anthropic API key — add one under "API key" below the box.');
  }
  let data = null;
  try{ data = await res.json(); }catch(e){}
  if(!res.ok || (data && data.type === 'error')){
    const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${res.status}`;
    if(res.status === 401 || res.status === 403) throw new Error(key ? `The API key was refused (${msg}).` : 'This copy of the site needs an Anthropic API key — add one under "API key" below the box.');
    throw new Error(`The API returned an error: ${msg}`);
  }
  const out = (data.content || []).filter(b=>b.type === 'text').map(b=>b.text).join('\n');
  if(data.stop_reason === 'max_tokens') throw new Error('The statblock was too long to convert in one go — split it with a line of --- between monsters, or trim lore text.');
  let clean = out.replace(/```json/gi, '').replace(/```/g, '').trim();
  const fb = clean.indexOf('['), lb = clean.lastIndexOf(']'), fo = clean.indexOf('{'), lo = clean.lastIndexOf('}');
  if(fb !== -1 && lb > fb && (fo === -1 || fb < fo)) clean = clean.slice(fb, lb + 1);
  else if(fo !== -1 && lo > fo) clean = clean.slice(fo, lo + 1);
  let parsed;
  try{ parsed = JSON.parse(clean); }
  catch(e){
    try{ parsed = JSON.parse(clean.replace(/,\s*([\]}])/g, '$1')); }      // trailing commas
    catch(e2){ throw new Error('The AI answered, but not with valid JSON (' + e.message + ').'); }
  }
  return Array.isArray(parsed) ? parsed : [parsed];
}

function finishParsed(monsters){
  monsters.forEach(m=>{
    m.id = uid();
    m.mode = 'custom';
    if(!m.count) m.count = 1;
    sanitizeMonster(m);
    (m.actions||[]).forEach(a=>{ a.id = uid(); });
    if(m.ext && m.ext.spellbook) (m.ext.spellbook.spells||[]).forEach(sp=>{ sp.id = uid(); });
    m._warnings = validateMonster(m);
  });
  return monsters;
}
document.getElementById('parseBtn').addEventListener('click', async ()=>{
  const input = document.getElementById('statblockInput');
  const text = input.value.trim();
  if(!text){
    setStatus('parseStatus', 'Paste a statblock first.', 'err');
    return;
  }
  const btn = document.getElementById('parseBtn');
  const useClaude = document.getElementById('useClaudeInput') && document.getElementById('useClaudeInput').checked;
  let monsters = [], failed = [];
  btn.disabled = true;
  if(!useClaude){
    // built-in parser: instant, offline, free
    if(typeof StatblockParser === 'undefined'){
      setStatus('parseStatus', "The statblock reader didn't load in this browser. Refresh the page (Ctrl+Shift+R, or Cmd+Shift+R on a Mac); if it still fails, update the browser.", 'err');
      btn.disabled = false;
      return;
    }
    try{
      const r = StatblockParser.parse(text);
      monsters = r.monsters;
      failed = r.skipped.map(msg=>({ err: new Error(msg), b: '' }));
    }catch(err){
      console.error(err);
      failed = [{ err, b: text }];
    }
  } else {
    const blocks = splitStatblocks(text);
    document.getElementById('parseStatus').className = 'status';
    document.getElementById('parseStatus').innerHTML = `<span class="spinner"></span>Asking Claude${blocks.length > 1 ? ` about ${blocks.length} statblocks` : ''}...`;
    const results = await Promise.all(blocks.map((b, i)=>
      new Promise(r=>setTimeout(r, i * 400)).then(()=>forgeOne(b)).then(ms=>({ ok: true, ms }), err=>({ ok: false, err, b }))));
    results.forEach(r=>{ if(r.ok) monsters.push(...r.ms); else failed.push(r); });
    failed.forEach(f=>console.error(f.err));
  }
  finishParsed(monsters);
  const tgtSel = document.getElementById('importTarget');
  let tgt = tgtSel && tgtSel.value !== '' ? tgtSel.value : String(activeIdx);
  if(monsters.length && tgt === 'new'){ encounters.push(freshEncounter()); tgt = String(encounters.length - 1); }
  const ti = Math.max(0, Math.min(encounters.length - 1, parseInt(tgt, 10) || 0));
  const firstNew = encounters[ti].monsters.length;
  if(monsters.length){ encounters[ti].monsters.push(...monsters); activeIdx = ti; }
  // keep only what failed in the box, so it can be retried
  input.value = useClaude ? failed.map(f=>f.b).join('\n\n---\n\n') : (monsters.length ? '' : input.value);

  const totalWarnings = monsters.reduce((sum,m)=>sum+m._warnings.length,0);
  const totalNotes = monsters.reduce((sum,m)=>sum+((m._notes||[]).length),0);
  const parts = [];
  if(monsters.length) parts.push(`Added ${monsters.length} creature${monsters.length===1?'':'s'} to ${escapeHtml(encName(encounters[ti], ti))}: ${monsters.map(m=>escapeHtml(m.name || '?')).join(', ')}.` + (totalWarnings ? ` ${totalWarnings} possible issue${totalWarnings===1?'':'s'} flagged.` : '') + (totalNotes ? ` Check the parser notes${monsters.length===1?'':' on each'}.` : ''));
  if(failed.length) parts.push(`${failed.length} statblock${failed.length===1?'':'s'} couldn't be converted: ${escapeHtml(failed[0].err.message || String(failed[0].err))}`);
  if(!monsters.length && !failed.length) parts.push("Couldn't find a statblock in that text.");
  setStatus('parseStatus', parts.join(' '), failed.length || totalWarnings || !monsters.length ? 'err' : 'ok');
  if(monsters.length){
    refreshPreview();
    // open the first new creature; the status line stays visible on its sheet
    select({ kind: 'mon', e: ti, i: firstNew });
    const st = document.getElementById('parseStatus');
    const note = document.createElement('div'); note.className = 'forged-note ' + st.className; note.innerHTML = st.innerHTML;
    const sheet = document.querySelector('#forgeDynamic .sheet'); if(sheet) sheet.insertBefore(note, sheet.children[1] || null);
  }
  btn.disabled = false;
});

function setStatus(id, html, cls){
  const el = document.getElementById(id);
  el.className = 'status' + (cls ? ' '+cls : '');
  el.innerHTML = html;
}

/* ---------------------------------------------------------
   Export
--------------------------------------------------------- */
function stripInternal(m){
  const { _warnings, _notes, ...clean } = m;
  return clean;
}

function buildDayObject(){
  return {
    updated: Date.now(),
    name: document.getElementById('dayNameInput').value || 'Adventuring Day',
    players: PARTY_PLAYERS.map(exportCreature),
    encounters: encounters.map(e=>({
      ...(e.name ? { name: e.name } : {}),
      monsters: e.monsters.map(exportCreature),
      playersSurprised: !!e.playersSurprised,
      monstersSurprised: !!e.monstersSurprised,
      ...(e.shortRest ? { shortRest: true } : {}),
      ...(e.lairActions === false ? { lairActions: false } : {}),    // the lair toggle: absent = lair actions on
      ...(LIGHTS[e.light] ? { light: e.light } : {})                  // the light (docs/ai-v2.md "Phase 10"): absent = bright
    }))
  };
}

function refreshPreview(){
  updateSchemaStatus();
  scheduleSave();
  const pre = document.getElementById('jsonPreview');
  if(pre.style.display !== 'none'){
    pre.textContent = JSON.stringify(buildDayObject(), null, 2);
  }
}

document.getElementById('previewToggle').addEventListener('click', ()=>{
  const pre = document.getElementById('jsonPreview');
  const showing = pre.style.display !== 'none';
  pre.style.display = showing ? 'none' : 'block';
  document.getElementById('previewToggle').textContent = (showing?'▸':'▾') + ' show JSON preview';
  if(!showing) refreshPreview();
});

document.getElementById('downloadBtn').addEventListener('click', ()=>{
  const obj = buildDayObject();
  const blob = new Blob([JSON.stringify(obj, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (obj.name || 'adventuring-day').replace(/[^a-z0-9\\-_]+/gi,'_') + '.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

document.getElementById('copyBtn').addEventListener('click', async ()=>{
  const obj = buildDayObject();
  try{
    await navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
    setStatus('parseStatus', 'Copied full day JSON to clipboard.', 'ok');
  }catch(err){
    setStatus('parseStatus', "Couldn't copy — use Download instead.", 'err');
  }
});

document.getElementById('dayNameInput').addEventListener('input', refreshPreview);

/* ---------------------------------------------------------
   Utils
--------------------------------------------------------- */
function escapeHtml(str){
  return String(str).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function escapeAttr(str){ return escapeHtml(str); }


/* ---------------------------------------------------------
   Real schema check — the Forge's own save-format validators
   in the engine script above, so "valid here" = "loads on the site".
--------------------------------------------------------- */
/* Checks a day against the day save-file format using the Forge's own validators
   (the same rules the cards' warnings use: required fields, allowed values, number formats). */
function checkRealSchema(day){
  const errors = [];
  if(!day || typeof day !== 'object') return { ok:false, errors:['Not a day object.'] };
  if(!Array.isArray(day.players)) errors.push('players: missing or not a list');
  if(!Array.isArray(day.encounters)) errors.push('encounters: missing or not a list');
  const checkCreature = (c, where) => {
    if(!c || typeof c !== 'object'){ errors.push(`${where}: not a creature`); return; }
    if(!c.id) errors.push(`${where}: missing id`);
    if(!['custom','monster','player'].includes(c.mode)) errors.push(`${where} (${c.name || '?'}): mode must be custom, monster or player`);
    (c.actions || []).forEach((a, i)=>{ if(!a.id) errors.push(`${where} (${c.name || '?'}) action ${i + 1}: missing id`); });
    validateMonster(c).forEach(w=>errors.push(`${where} (${c.name || '?'}): ${w}`));
  };
  (day.players || []).forEach((p, i)=>checkCreature(p, `players[${i}]`));
  (day.encounters || []).forEach((e, i)=>{
    if(!e || !Array.isArray(e.monsters)){ errors.push(`encounters[${i}]: missing monsters list`); return; }
    if('lairActions' in e && typeof e.lairActions !== 'boolean') errors.push(`encounters[${i}]: lairActions must be true or false`);   // the lair toggle (absent = on)
    if('light' in e && !LIGHTS[e.light]) errors.push(`encounters[${i}]: light must be one of ${Object.keys(LIGHTS).join(', ')}`);   // the light (absent = bright)
    e.monsters.forEach((m, j)=>checkCreature(m, `encounters[${i}].monsters[${j}]`));
  });
  return { ok: !errors.length, errors };
}

function updateSchemaStatus(){
  const el = document.getElementById('schemaStatus');
  if(!el) return;
  const res = checkRealSchema(buildDayObject());
  if(res.ok){
    el.className = 'status ok';
    el.innerHTML = '✓ Passes the Forge\'s save-file format checks — ready to export.';
  } else {
    el.className = 'status err';
    el.innerHTML = `✕ This file has ${res.errors.length} format issue${res.errors.length===1?'':'s'}:<ul class="schema-errors">${res.errors.slice(0,12).map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
  }
}

/* ---------------------------------------------------------
   View switching
--------------------------------------------------------- */
let currentView = 'forge';
const PAGES = {
  forge: { title: 'Statblock <span>Forge</span>', sub: 'Paste a statblock and the Forge reads it into a creature the War Table can fight with. Build the party and the day\'s encounters here, then play them out.' },
  war:   { title: 'War <span>Table</span>', sub: 'Fights played out with real dice, real initiative and real positions. Run a fight hundreds of times for the odds, then watch any one of them unfold.' },
};
function showView(view, fromHash){
  if(!PAGES[view]) view = 'forge';
  currentView = view;
  document.querySelectorAll('.view-btn').forEach(b=>b.classList.toggle('active', b.dataset.view === view));
  document.getElementById('viewForge').style.display = view==='forge' ? '' : 'none';
  document.getElementById('viewWar').style.display = view==='war' ? '' : 'none';
  document.getElementById('siteTitle').innerHTML = PAGES[view].title;
  document.getElementById('siteSub').textContent = PAGES[view].sub;
  document.title = view === 'war' ? 'War Table' : 'Statblock Forge';
  document.body.classList.add('wide');
  document.body.classList.toggle('view-forge', view === 'forge');
  document.body.classList.toggle('view-war', view === 'war');
  if(!fromHash){ try{ history.replaceState(null, '', '#' + view); }catch(e){} }
  if(view === 'war' && window.WarTable) window.WarTable.show();
}
document.querySelectorAll('.view-btn').forEach(btn=>btn.addEventListener('click', ()=>showView(btn.dataset.view)));
window.addEventListener('hashchange', ()=>showView(location.hash.slice(1), true));
// the starting view (after every script has loaded, so the War Table can draw itself)
window.addEventListener('DOMContentLoaded', ()=>showView(location.hash.slice(1) || 'forge', true));

/* ---------------------------------------------------------
   Load a day file (works for both views)
--------------------------------------------------------- */
document.getElementById('loadDayInput').addEventListener('change', async (ev)=>{
  const file = ev.target.files[0];
  ev.target.value = '';
  if(!file) return;
  let day;
  try{ day = JSON.parse(await file.text()); }
  catch(e){ setStatus('loadStatus', "That file isn't valid JSON.", 'err'); return; }
  const check = checkRealSchema(day);
  if(!check.ok){
    const el = document.getElementById('loadStatus');
    el.className = 'status err';
    el.innerHTML = `"${escapeHtml(file.name)}" doesn't look like a day save file (${check.errors.length} issue${check.errors.length===1?'':'s'}):<ul class="schema-errors">${check.errors.slice(0,12).map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
    return;
  }
  PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...day.players);
  encounters = day.encounters.length ? day.encounters.map(e=>({
    ...(e.name ? { name: String(e.name) } : {}),
    monsters: e.monsters.map(m=>{ const c = JSON.parse(JSON.stringify(m)); c._warnings = validateMonster(c); return c; }),
    playersSurprised: !!e.playersSurprised,
    monstersSurprised: !!e.monstersSurprised,
    shortRest: !!e.shortRest,
    ...(e.lairActions === false ? { lairActions: false } : {}),
    ...(LIGHTS[e.light] ? { light: e.light } : {}),
  })) : [ freshEncounter() ];
  activeIdx = 0; sel = { kind: 'file' };
  if(day.name) document.getElementById('dayNameInput').value = day.name;
  renderPartyBar();
  renderAll();
  setStatus('loadStatus', `Loaded "${escapeHtml(file.name)}": ${PARTY_PLAYERS.length} party member${PARTY_PLAYERS.length===1?'':'s'}, ${encounters.length} encounter${encounters.length===1?'':'s'}.`, 'ok');
  if(typeof scheduleSave === 'function') scheduleSave();
});

/* just the party: take the players out of a day file (or a party file), keep the encounters */
document.getElementById('loadPartyInput').addEventListener('change', async (ev)=>{
  const file = ev.target.files[0];
  ev.target.value = '';
  if(!file) return;
  let day;
  try{ day = JSON.parse(await file.text()); }
  catch(e){ setStatus('loadStatus', "That file isn't valid JSON.", 'err'); return; }
  const players = Array.isArray(day) ? day : day && day.players;
  if(!Array.isArray(players) || !players.length){ setStatus('loadStatus', `"${escapeHtml(file.name)}" has no party in it.`, 'err'); return; }
  const check = checkRealSchema({ players, encounters: [] });
  if(!check.ok){
    const el = document.getElementById('loadStatus'); el.className = 'status err';
    el.innerHTML = `The party in "${escapeHtml(file.name)}" has ${check.errors.length} issue${check.errors.length===1?'':'s'}:<ul class="schema-errors">${check.errors.slice(0,12).map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
    return;
  }
  PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...JSON.parse(JSON.stringify(players)));
  renderPartyBar(); renderAll();
  setStatus('loadStatus', `Loaded the party from "${escapeHtml(file.name)}": ${PARTY_PLAYERS.map(p=>escapeHtml(p.name)).join(', ')}. Encounters kept.`, 'ok');
  scheduleSave();
});
document.getElementById('downloadPartyBtn').addEventListener('click', ()=>{
  const obj = { updated: Date.now(), name: (document.getElementById('dayNameInput').value || 'Party') + ' (party)', players: PARTY_PLAYERS.map(stripInternal), encounters: [ { monsters: [], playersSurprised: false, monstersSurprised: false } ] };
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = 'party.json'; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
});

/* ---------------------------------------------------------
   Init
--------------------------------------------------------- */

/* ---------------------------------------------------------
   Persistence — autosaves the whole workspace.
   Inside Claude, uses the artifact storage API (window.storage).
   Opened as a plain file in a browser, falls back to localStorage.
--------------------------------------------------------- */
const SAVE_KEY = 'forge-workspace-v1';
// Bump PARTY_VERSION when a built-in party member is rebuilt; list which player ids changed in that version.
// Saved workspaces from older versions get exactly those players swapped in, nothing else touched.
const PARTY_VERSION = 23;          // v23: the rest of the 2024 spell effects (Spirit Guardians halves speed, Hideous Laughter knocks Prone…); v22: spell numbers checked against the 2024 rules (docs/spells-2024.json)
// v10: the built-in party is now a generic level-5 one (data/party.js, made by tools/build-party.js). A saved party is left
// as it is, it's the user's work; the old sheets are in parties/zaki-party-level-5.json.
// v5: real saving throws for Eldar and Tacitus (from their sheets) and the save each of Eldar's spells calls for; only fills what's missing
// v13: Uncanny Dodge and Deflect Attacks only work on an attack roll that hits (Deflect: bludgeoning, piercing or slashing); any party member, by name
const REACT_LIMITS = { 'Uncanny Dodge': { roll: true }, 'Deflect Attacks': { roll: true, types: ['bludgeoning', 'piercing', 'slashing'] } };
// v14: Deflect Attacks can redirect a hit cut to 0 (1 Focus Point; two Martial Arts dice + Dex, Dex save against 8 + Dex + proficiency); any monk with the reaction, by name
const PARTY_FN_UPDATES = { 14: p => {
  let changed = false;
  const ma = (p.actions || []).find(a=>/^Martial Arts/.test(a.name) && a.dpr);
  (p.actions || []).forEach(a=>{ if(a.actionSlot === 4 && a.name === 'Deflect Attacks' && ma && !(a.ext && a.ext.react && a.ext.react.redirect)){
    const m = /^1(d\d+)\s*\+\s*(-?\d+)/.exec(String(ma.dpr)); if(!m) return;
    const react = Object.assign({}, a.ext && a.ext.react || {}, { redirect: { resource: 'Focus Points', cost: 1, dice: `2${m[1]} + ${m[2]}`, dc: 8 + Number(ma.toHit) } });
    a.ext = Object.assign({}, a.ext || {}, { react }); changed = true; } });
  return changed;
}, 13: p => {
  let changed = false;
  (p.actions || []).forEach(a=>{ if(a.actionSlot === 4 && REACT_LIMITS[a.name] && !(a.ext && a.ext.react)){ a.ext = Object.assign({}, a.ext || {}, { react: REACT_LIMITS[a.name] }); changed = true; } });
  return changed;
}, 5: p => {
  const fresh = DEFAULT_PARTY.find(x=>x.id === p.id); if(!fresh || !fresh.ext) return false;
  let changed = false;
  if(fresh.ext.saves && !(p.ext && p.ext.saves)){ p.ext = p.ext || {}; p.ext.saves = Object.assign({}, fresh.ext.saves); p.saveBonus = Math.round(Object.values(p.ext.saves).reduce((t,n)=>t+n,0) / 6 * 100) / 100; changed = true; }
  const fs = fresh.ext.spellbook, ps = p.ext && p.ext.spellbook;
  if(fs && ps) (ps.spells || []).forEach(sp=>{ const f = fs.spells.find(x=>x.id === sp.id); if(f && f.ext && f.ext.saveAbility && !(sp.ext && sp.ext.saveAbility)){ sp.ext = Object.assign({}, sp.ext || {}, { saveAbility: f.ext.saveAbility }); changed = true; } });
  return changed;
} };
const PARTY_UPDATES = { 23: ['c5-bard', 'c5-cleric', 'c5-druid', 'c5-sorcerer', 'c5-warlock', 'c5-wizard', 'c5-arcane-trickster'], 22: ['c5-bard', 'c5-cleric', 'c5-druid', 'c5-ranger', 'c5-warlock', 'c5-beast-master'], 21: ['c5-barbarian', 'c5-bard', 'c5-cleric', 'c5-druid', 'c5-fighter', 'c5-monk', 'c5-paladin', 'c5-ranger', 'c5-rogue', 'c5-sorcerer', 'c5-warlock', 'c5-wizard', 'c5-artificer', 'c5-eldritch-knight', 'c5-arcane-trickster', 'c5-beast-master'], 20: ['c5-ranger', 'c5-warlock', 'c5-beast-master'], 19: ['c5-barbarian'], 18: ['c5-artificer'], 17: ['c5-sorcerer', 'c5-wizard', 'c5-eldritch-knight'], 15: ['c5-paladin'], 14: ['c5-monk'], 13: ['c5-rogue', 'c5-monk'], 12: ['c5-cleric'], 11: ['c5-cleric'], 9: ['0c42f4e7-3115-43c2-88bf-8c83c199fa07', '7ba165da-a21c-4d81-9553-c8acf97f9294', 'f4d574da-e9e2-48be-9857-8cefd726544a', '7157d787-a405-41be-afb8-88bde61ef76f', '269adf29-1d78-49ba-be98-1e71db9f5504', '427e06c2-caa6-474a-9b95-c4aa5c49301f'], 2: ['427e06c2-caa6-474a-9b95-c4aa5c49301f'], 4: ['427e06c2-caa6-474a-9b95-c4aa5c49301f'], 6: ['427e06c2-caa6-474a-9b95-c4aa5c49301f', 'f4d574da-e9e2-48be-9857-8cefd726544a'], 7: ['269adf29-1d78-49ba-be98-1e71db9f5504', '0c42f4e7-3115-43c2-88bf-8c83c199fa07'], 8: ['269adf29-1d78-49ba-be98-1e71db9f5504', '0c42f4e7-3115-43c2-88bf-8c83c199fa07', '7157d787-a405-41be-afb8-88bde61ef76f'] };   // v15: Divine Smite is a rider on a hit (ext.smite)   // v13: Uncanny Dodge and Deflect Attacks need an attack roll   // v12: the Life Cleric has Revivify   // v11: Spirit Guardians and the other lingering spells keep hurting   // v9: damage types on every attack; Entangle needs a crowd, Fog Cloud is for getting out, Hideous Laughter breaks on damage   // v8: Niko rebuilt from his sheet; Juniper and Faithwalker get pushes, zones, teleports   // v7: Juniper (D&D Beyond) and Faithwalker (Notion sheet)   // v6: Eldar and Tacitus rebuilt from their sheets   // v4: Eldar gets a spell list + slots   // v2: Eldar rebuilt from his character sheet
// v3: initiative from the character sheets; only filled in where the saved creature has none
// v16: Hit Dice for the short rest (ext.hitDice, tools/build-party.js); added where missing, no member is swapped (so a saved edit stays). A party member
// without it gets its dice from class and level in the engine (hitDiceOf in js/engine/base.js), so older saves and the sheets in parties/ work as they are.
const PARTY_EXT_UPDATES = { 16: { 'c5-barbarian': { hitDice: { die: 12, count: 5, con: 3 } }, 'c5-bard': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-cleric': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-druid': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-fighter': { hitDice: { die: 10, count: 5, con: 3 } }, 'c5-monk': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-paladin': { hitDice: { die: 10, count: 5, con: 2 } }, 'c5-ranger': { hitDice: { die: 10, count: 5, con: 2 } }, 'c5-rogue': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-sorcerer': { hitDice: { die: 6, count: 5, con: 2 } }, 'c5-warlock': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-wizard': { hitDice: { die: 6, count: 5, con: 2 } }, 'c5-artificer': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-eldritch-knight': { hitDice: { die: 10, count: 5, con: 3 } }, 'c5-arcane-trickster': { hitDice: { die: 8, count: 5, con: 2 } } }, 3: { '427e06c2-caa6-474a-9b95-c4aa5c49301f': { initBonus: 3 }, 'f4d574da-e9e2-48be-9857-8cefd726544a': { initBonus: 6, initAdvantage: true } } };
const DEFAULT_PARTY = JSON.parse(JSON.stringify(PARTY_PLAYERS));
const DEFAULT_DAY_NAME = document.getElementById('dayNameInput').value;
let saveReady = false, saveTimer = null, saveNote = '';

const store = {
  kind: (typeof window.storage !== 'undefined' && window.storage && typeof window.storage.get === 'function') ? 'claude'
      : (()=>{ try{ localStorage.setItem('__t','1'); localStorage.removeItem('__t'); return 'local'; }catch(e){ return 'none'; } })(),
  async get(){
    if(this.kind === 'claude'){
      try{ const r = await window.storage.get(SAVE_KEY, false); return r ? r.value : null; }catch(e){ return null; }  // missing key throws
    }
    if(this.kind === 'local'){ try{ return localStorage.getItem(SAVE_KEY); }catch(e){ return null; } }
    return null;
  },
  async set(v){
    if(this.kind === 'claude'){ const r = await window.storage.set(SAVE_KEY, v, false); if(!r) throw new Error('storage refused the save'); return; }
    if(this.kind === 'local'){ localStorage.setItem(SAVE_KEY, v); return; }
    throw new Error('no storage available');
  },
  async del(){
    if(this.kind === 'claude'){ try{ await window.storage.delete(SAVE_KEY, false); }catch(e){} return; }
    if(this.kind === 'local'){ try{ localStorage.removeItem(SAVE_KEY); }catch(e){} }
  },
  // saved text that could not be read is put aside before autosave writes over it
  async keepUnreadable(v){
    try{
      if(this.kind === 'claude') await window.storage.set(SAVE_KEY + '-unreadable', v, false);
      else if(this.kind === 'local') localStorage.setItem(SAVE_KEY + '-unreadable', v);
      else return false;
      return true;
    }catch(e){ return false; }
  },
};

function setSaveStatus(text, cls){
  const el = document.getElementById('saveStatus');
  el.className = cls || '';
  el.textContent = text;
}

function snapshot(){
  return JSON.stringify({
    v: 1,
    partyVersion: PARTY_VERSION,
    savedAt: Date.now(),
    dayName: document.getElementById('dayNameInput').value,
    activeIdx,
    sel,
    players: PARTY_PLAYERS.map(stripInternal),
    encounters: encounters.map(e=>({ ...e, monsters: e.monsters.map(stripInternal) })),
  });
}

function scheduleSave(){
  if(!saveReady) return;               // never overwrite saved work before it has been loaded
  if(store.kind === 'none'){ setSaveStatus('Saving unavailable here — export a JSON to keep your work', 'unsaved'); return; }
  setSaveStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async ()=>{
    try{
      await store.set(snapshot());
      const t = new Date();
      setSaveStatus(`✓ Saved ${t.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}${saveNote}`, 'saved');
    }catch(e){
      console.error(e);
      setSaveStatus('✕ Save failed — export a JSON to be safe', 'unsaved');
    }
  }, 600);
}

function applyWorkspace(ws){
  const updated = [];
  if(Array.isArray(ws.players)){
    PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...ws.players);
    for(let v = (ws.partyVersion || 1) + 1; v <= PARTY_VERSION; v++){
      (PARTY_UPDATES[v] || []).forEach(id=>{
        const i = PARTY_PLAYERS.findIndex(x=>x.id === id);
        const fresh = DEFAULT_PARTY.find(x=>x.id === id);
        if(i >= 0 && fresh){
          const style = PARTY_PLAYERS[i].ext && PARTY_PLAYERS[i].ext.aiProfile;     // the user's combat style survives a rebuilt sheet
          PARTY_PLAYERS[i] = JSON.parse(JSON.stringify(fresh));
          if(style !== undefined) setCreatureExt(PARTY_PLAYERS[i], 'aiProfile', style);
          if(!updated.includes(fresh.name)) updated.push(fresh.name);
        }
      });
      if(PARTY_FN_UPDATES[v]) PARTY_PLAYERS.forEach(p=>{ if(PARTY_FN_UPDATES[v](p) && !updated.includes(p.name)) updated.push(p.name); });
      Object.entries((PARTY_EXT_UPDATES[v] || {})).forEach(([id, add])=>{
        const p = PARTY_PLAYERS.find(x=>x.id === id); if(!p) return;
        p.ext = p.ext || {};
        Object.entries(add).forEach(([k, val])=>{ if(p.ext[k] === undefined) p.ext[k] = val; });
      });
    }
  }
  PARTY_PLAYERS.forEach(migrateStyle);
  if(Array.isArray(ws.encounters) && ws.encounters.length){
    encounters = ws.encounters.map(e=>({
      ...(e.name ? { name: String(e.name) } : {}),
      monsters: (e.monsters||[]).filter(m=>m && typeof m === 'object').map(m=>{ migrateStyle(m); m._warnings = validateMonster(m); return m; }),
      playersSurprised: !!e.playersSurprised,
      monstersSurprised: !!e.monstersSurprised,
      shortRest: !!e.shortRest,
      ...(e.lairActions === false ? { lairActions: false } : {}),
      ...(LIGHTS[e.light] ? { light: e.light } : {}),
    }));
  }
  activeIdx = Math.min(Math.max(0, ws.activeIdx|0), encounters.length - 1);
  if(ws.sel && typeof ws.sel === 'object' && typeof ws.sel.kind === 'string') sel = ws.sel; else sel = { kind: 'enc', e: activeIdx };
  if(typeof ws.dayName === 'string') document.getElementById('dayNameInput').value = ws.dayName;
  return updated;
}

async function loadWorkspace(){
  let raw = null;
  try{
    raw = await store.get();
    if(raw){
      const updated = applyWorkspace(JSON.parse(raw));
      renderPartyBar(); renderAll();
      const ws = JSON.parse(raw);
      setSaveStatus(`✓ Restored work from ${new Date(ws.savedAt).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'})}${updated.length ? ` · updated ${updated.join(', ')} to the latest sheet build` : ''}`, 'saved');
      if(updated.length) saveNote = ` · updated ${updated.join(', ')} to the latest sheet build`;
      if((ws.partyVersion || 1) < 10) setSaveStatus('✓ Restored your work · the built-in party is now a level-5 group: press ＋ next to Party to add a class or swap it in', 'saved');
      if(updated.length || (ws.partyVersion || 1) < PARTY_VERSION){ saveReady = true; scheduleSave(); }
    } else {
      setSaveStatus(store.kind === 'none' ? 'Saving unavailable here — export a JSON to keep your work' : 'Autosave on', store.kind === 'none' ? 'unsaved' : '');
    }
  }catch(e){
    console.error(e);
    // the next autosave writes over the saved text: put it aside first, so it can still be recovered by hand
    const kept = raw ? await store.keepUnreadable(raw) : false;
    setSaveStatus("✕ Couldn't read saved work — starting fresh" + (kept ? ` (the unreadable copy is kept in this browser as "${SAVE_KEY}-unreadable")` : ''), 'unsaved');
  }
  saveReady = true;
}

document.getElementById('resetSavedBtn').addEventListener('click', async ()=>{
  if(!confirm('Reset the party, encounters and settings to the defaults? Your saved work will be deleted (export a JSON first if you want to keep it).')) return;
  await store.del();
  PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...JSON.parse(JSON.stringify(DEFAULT_PARTY)));
  encounters = [ freshEncounter() ];
  activeIdx = 0; sel = { kind: 'enc', e: 0 };
  document.getElementById('dayNameInput').value = DEFAULT_DAY_NAME;
  openActions.clear(); openJson.clear(); statView.clear();
  renderPartyBar(); renderAll();
  setSaveStatus('Reset to defaults', '');
});

renderPartyBar();
renderAll();
loadWorkspace();
