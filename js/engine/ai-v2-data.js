/* TACTICAL ENGINE: the AI v2 settings (file list and how the parts share names: js/engine/base.js).
   Plain data: AI_BASE (every weight and threshold, with the generated threat table), the presets (AI_PROFILES),
   the monster tiers (AI_TIERS, tierOf, tierProfile). Design in docs/ai-v2.md. The code that reads it is in
   ai-v2.js, ai-boss.js and ai-v2-turn.js (through each unit's profile, u.v2P); knowledge.js reads the threat table. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { finalizeAction } = ENG;

/* ===== AI v2 (docs/ai-v2.md) =====
   The AI every creature plays (martials and every caster kind; no setting turns it off). Three layers: a posture (what the creature is trying to do this round),
   one utility score per (mode, action, target, square), and resource pacing. It decides; the turn code in `turn`
   carries the decision out with the same rules as before. Every weight and threshold lives in AI_PROFILES. */
const AI_BASE = {
  posture: { retreatHp: 0.3, retreatDanger: 0.5, recoverHp: 0.5, protectAllyHp: 0.35, squishyHp: 0.6, finishAt: 0.9 },
  w: {
    damage: 1, dprScale: 20, overkill: 4, spill: 0.4,           // expected damage (capped near what it has left), × how dangerous the target is
    dprSeenGap: 0,                                               // on kDprOpen's reading, v2Value weighs by the sheet's DPR + this share of what the better reading adds (kDprW); 0.3 cost Zaki's boss day 1 more point
    kill: 1, killRounds: 1.5,                                    // dropping it: its damage for this many rounds, + 5
    regenHurt: 0.5,                                              // the same foe: the share of the damage term lost (the HP comes back)
    regenUp: 0.8,                                               // a foe it knows gets back up at 0 HP (kRegenHold): the share of a drop's kill value lost when the drop will not kill it
    regenFinish: 1,                                             // a foe down with Regeneration that holds: the share of its kill value that fire (what stops it) on it is worth
    control: 1,                                                  // all control: riders (Stunning Strike, Sap, push) and debuff spells (Hold Monster…)
    focus: 1.5, wounded: 4, healer: 4, caster: 4, conc: 1,       // focus fire: per ally on it, how hurt it looks, healers, casters, concentration
    capstone: 1,                                                 // a Paladin capstone's buff (ext.capstone: aura damage, fright, healing, a sure hit; v2CapValue, Phase 15)
    resistTyped: 1, resistUnknown: 0.2,                          // a self-buff's resistance to a non-physical type (Potion of Fire Resistance): × the share of the foes' known damage of that type (kTypeShare; nothing known yet: resistUnknown); 0 = the old flat Rage reading
    pick: 5, protect: 0.6, finishBoost: 0, keyPick: 1,           // the posture's own target; × keyPick when it is their caster or healer
    guard: 4,                                                    // a foe in the face of our casters / back line / badly hurt
    bonus: 0.8, aim: 1,                                          // the bonus attack it could add from a square; Steady Aim
    risk: 0.45, riskRanged: 0.9, hurt: 1.6, downCap: 1.25,       // damage it would take there (melee / back line), more when hurt, capped at its HP × downCap
    retreatSafety: 2.5, retreatOffense: 0.5,
    oa: 1, move: 0.15, dodge: 0.45, meleeShoot: 0.6, hide: 0.3,
    // a ranged foe's damage on a square × its hit chance through the cover there over the cover u has now (docs/ai-v2.md "Movement review" 3).
    // Built and off: at 1 and 0.5, party only and monsters only, the three cover maps (MOVE3, 4, 6) moved within noise (mean +0.1 points at 1)
    coverRisk: 0,
    // the same for cover a creature gives (docs/ai-v2.md "Cover from creatures"): a ranged foe's damage on a square × its hit chance through an ally or enemy in the way. The attack
    // estimates already see that cover; this weight only lets a creature place itself behind another. Built and 0 until the COV rows say otherwise.
    crowdRisk: 0,
    // strike, then step back (docs/ai-v2.md "Strike, then step back"): the rest of the move after the action, × the risk the end square saves over the
    // square it acts from: stepBack with a bonus Disengage (Cunning Action, Nimble Escape) or Flyby, stepWalk a plain walk that leaves no foe's reach
    // stepArea: how much of the area-spacing part of that saving counts (a step or two rarely takes a creature out of a breath's or a fireball's way;
    // at 1 Zaki's rogue spent his bonus action on 5-ft steps beside the dragon, RC5 open 83% → 68%). stepWalk built and off: at 1 archers kited
    // (H1, H4, A8, K6) and the party's own walks cost L20C, F2, FEAT4 (runs/stepback/REPORT.md)
    stepBack: 1, stepWalk: 0, stepArea: 0.5,
    // burrowing (docs/ai-v2.md "Burrowing"): dig 1 weighs each turn again with its move under the board (0: a burrower walks like anyone);
    // stepDig × the danger, area spacing and concentration risk of the square it acted from, saved by going back under with burrowing left
    dig: 1, stepDig: 1,
    // a bonus action that moves it (Leap, a bonus Dash; docs/ai-v2.md "The rest of the SRD"): weighed (1) when the plain turn can't act; taken when it beats it by bonusMoveCost
    bonusMove: 1, bonusMoveCost: 2,
    // Uncanny Metabolism (docs/ai-v2.md "Phase 16", part 2): on Initiative when this share of the Focus Points is spent, or this share of the heal is missing
    metaFocus: 0.6, metaHurt: 1,
    posRoll: 1,                                                  // an attack's hit chance from the square it attacks from (Prone's 5 ft, the map's cover) over the one where it stands (docs/ai-v2.md "Movement review" 1)
    // an enemy's area attack (breath, cone, Fireball: docs/ai-v2.md): HP it costs our side × safety × areaRisk; the share of its damage one creature caught takes; the chance a ready one is used
    areaRisk: 1, areaSave: 0.75, areaUse: 1,
    progress: 0.5,                                               // a full move closer is worth this share of its best hit
    // the progress of the end square counted on an attack from it too (docs/ai-v2.md "AI pass across the tiers" 2): at 0 only Dodge, Ready and Hide
    // had it, so a creature that walked up beside a foe Dodged there when the walk's progress beat its own hit
    progAct: 1,
    // next turn's attack (docs/ai-v2.md "Long range and the next turn's attack"): a square that brings a better attack within next turn's move (the club
    // after the javelin, a throw inside its normal range) is worth setup × what that attack adds over the best one from where it stands; only for a
    // creature with a long-range attack (setupAny 1: any creature with attacks of different ranges). Tiers: animal 0.35, mindless 0.25 (less planning
    // ahead, the same rule). LONG rows (200 runs): 0.5 and 1 play alike; 0 throws more at long range (LONG3, LONG5)
    setup: 0.5, setupAny: 0,
    // drawing fire (docs/ai-v2.md "Drawing fire"): the damage a square takes off our creatures in the reach of the enemies that reach it, × drawFire;
    // a damage-cutting reaction it has ready (Uncanny Dodge) takes one hit a round off what the square costs it, × soakCut.
    // drawHard: the share of u's own damage taken off the allies' (1: only a harder target draws). drawHard 0 (the first form) made RC3 (Tacitus) 64.5 → 76.5 but an
    // all-martial party walk into every reach (three-fight day open 87 → 72): at drawFire = risk the draw cancels a front-liner's own risk. soakCut 1 moved nothing, so 0
    drawFire: 0.45, drawHard: 1, soakCut: 0,
    // worth per hit point of our creatures (docs/ai-v2.md "Scan findings 7, 9 and 10", step 9): a foe's threat × the mean worth of those it reaches (the draw has its
    // own weight since the AI backlog job, worthDraw below); 1 + worthHp × (m − 1), m the creature's worth per max HP over the side's mean, within [1 / worthCap, worthCap]; its concentration × worthConc
    // worthHp 0: measured worse and left off (the undead TIER day about 5 points lower for the party at 600 runs, no win gained elsewhere; docs/ai-v2.md)
    worthHp: 0, worthCap: 2, worthConc: 1,
    // the same worth spent on u's own safety (× 1 + worthRisk × (m − 1); worthRiskPC for the party): a creature worth more per hit point keeps out of harm more; a healer's
    // round in it is at least its best heal up to the foes' damage a round, × worthHeal (docs/ai-v2.md "AI backlog" 1). Party 1, 200 runs: RC3, BAN10, the hard days, the TIER
    // undead and beast days within noise; monsters 1 as well cost the undead cunning day 4 points (noise, but the wrong way), so 0
    worthRisk: 0, worthRiskPC: 1, worthHeal: 3,
    // the draw (drawFire) with each ally's share × its worth and u's own × u's (1 + worthDraw × (m − 1), worthDrawPC for the party; docs/ai-v2.md "AI backlog" 3).
    // Off: the RC3 melee-Tacitus gain is gone on main (melee only 1-2 points worse now); at 1 and 2 every row within 2 points
    worthDraw: 0, worthDrawPC: 0,
    recover: 6, recklessRisk: 0.8, recklessDrop: 3,              // self-heal when hurt; Reckless: extra hits taken, × recklessDrop if they could drop it
    // casters (step 2) and anything that heals, buffs or controls
    area: 1, ffValue: 1,                                         // the others an area catches (bare value each); friendly fire, × the ally's DPR weight
    ffSelf: 1,                                                   // the least its own body caught in its own area counts at (the mindless and animal tiers mind their allies at 0.1 / 0.3)
    ctlRound: 0.5, charm: 0.35, lull: 0.6, thenOn: 1, legRes: 0.4, concKeep: 0.75, shakeOff: 0.55, expose: 1, critDmg: 1.6, areaExpose: 1,
    // control: one round's worth × rounds; damage ends it; a save bought off (legRes / the uses it has left: docs/ai-v2.md); holding it that long; a hold that damage can save it out of (Laughter);
    // our side's extra damage on a foe easier to hit (advantage, crits up close: v2Expose); a crit's damage over a plain hit;
    // an area of control: the largest exposure among those it catches, once (v2AreaExpose; docs/ai-v2.md "Scan findings 7, 9 and 10")
    // a push behind a save (v2PushValue, docs/ai-v2.md): a melee foe taken out of all our reach (its DPR × pushAway); a fall (dice and Prone); a zone of ours it lands in
    pushAway: 0.5, pushFall: 1, pushZone: 1,
    // a long push ("pushed up to 40 feet … and has the Prone condition", Repulsion Breath): each turn of it that cannot get back and swing
    // (it stands, then Dashes back) is its DPR × pushTurns in place of pushAway, counted this many turns ahead at most (docs/ai-v2.md "Monsters that do weirder things", 4)
    pushTurns: 1, pushTurnsMax: 2,
    removeAway: 1, removeGone: 1,                               // a removal (Banishment, Maze: v2Remove): its turns lost while the rest of the fight goes on; gone for good: every turn it had left
    heal: 1, healLow: 1.4, healDanger: 0.8,                     // HP back (more under half), a heal that keeps it standing
    // a downed ally back up (v2BackUp, docs/ai-v2.md): its value per round; the turn it may get even if it drops again; foes beside it turning on it; the blow it soaks for someone else; what a healer's round is worth;
    // a life in points, more per fight still to come; the chance a round an adjacent foe finishes it, first time down and after a second drop
    backRound: 4, backFirst: 0.75, backFocus: 1, backSoak: 0.5, backHealer: 10, backLife: 40, backDay: 0.25, backFinish: 0.1, backFinish2: 0.4,
    // a downed ally about to die (docs/ai-v2.md): the chance it dies before this healer's next turn × what a dead PC loses (its rounds here and,
    // for each fight left today, deathFightRounds more × deathDay; a life no ordinary heal brings back), × deathNow
    deathNow: 8, deathLife: 200, deathDay: 1, deathFightRounds: 4,
    buff: 1, buffRounds: 2, zone: 2,                             // buffs on allies (per round × rounds, counted this many rounds ahead at most); difficult ground
    concSwap: 1, concRisk: 1,                                    // dropping what it holds for a new one; losing it where it stands
    zoneStay: 0.55, zoneFollow: 0.3,                             // a damage zone (Moonbeam…): how many of the later rounds a foe in it stays and burns; more when it follows the caster
    // going down on its own turn (docs/ai-v2.md): how far expected damage understates a hit; the share of its HP a hit must reach before it can drop it; its rounds lost, at most this many, × a weight; a life in points
    dropEdge: 1.5, dropFrom: 0.25, dropRounds: 2, dropRound: 1, dropLife: 60,
    dot: 1, dotLag: 0.5, dotMin: 0.5, dotMax: 3.5, dotHold: 1,   // a burn (Caustic Brew: ext.dot): its value; the rounds it loses because the first tick comes on the foe's turn; the fewest and most ticks counted; what a running one is worth to keep
    arc: 1, arcMax: 3.5,                                         // Witch Bolt's follow-ups still to come (docs/ai-v2.md "Witch Bolt"): their value; the most counted
    casterRisk: 1.2, healReach: 1.5,                           // casters keep back; a healer stays in reach of the hurt
    // Divine Smite (docs/ai-v2.md "Hybrids"): its value on a hit (damage + the kill it makes now), × smite; with swings still to come it waits
    // when a later hit's expected smite × smiteWait is worth more
    smite: 1, smiteWait: 1,
    smiteFree: 0.5,                                              // the free cast's price (ext.freeCast): × a slot's base, scaled by the fights to come
    // open mode: 0 reads an enemy's DPR off its sheet (its first attack); > 0 reads its best action it can still use, blended with what it has dealt at this weight (kDprOpen).
    // dprSeenPC for the party, dprSeen for monsters (1 for every tier: ordinary monsters read the kit, dprKit below; the boss tier reads kDprOpen. kDprOpen alone made undead and
    // the 3-fight day dive the casters and lose, docs/ai-v2.md; mindless and animal monsters read blind, so this changes nothing for them)
    dprSeen: 1, dprSeenPC: 1,
    // learn (docs/ai-v2.md "Smarter monsters in learn"): 1 reads a foe's DPR per turn it touched our side (hostTurns), 0 per turn of the fight; dprActivePC for the party
    // (0: the party's learn play is unchanged). Monsters 1: the cunning Lich 52.5 → 42 % party win, a kiting caster no longer learns that the party is harmless
    dprActive: 1, dprActivePC: 0,
    areaPrior: 1,                                                // learn: × the prior area of a party member that has shown none (kAreaPrior, threat.pcArea); only monsters read party members
    dprSeenDealt: 0,                                             // 1: blend that reading with what the foe has dealt this fight (the boss tier); 0: its best usable action alone (luck in a martial's rolls cost the party)
    // open mode read from the kit (kDprKit, docs/ai-v2.md "Open mode reads a caster's kit"): 1 replaces kDprOpen's best action with what the foe brings a round over
    // kitRounds rounds (its casts left shared over the fights to come; a heal on a hurt ally × kitHeal; a damage zone it holds). dprKitPC for the party, dprKit for monsters
    // (the boss tier keeps kDprOpen: 0 there). kitHeal 3: the forced-cunning undead, 400 runs, party win 25.8 % on the sheet's reading, 37 % on kDprOpen, 29.5 / 31 / 29.5 % on the
    // kit at kitHeal 3 / 1 / 4 (kitRounds 3; 2 the same); the 3-fight day 23.0 % sheet, 24.0 % kit (docs/ai-v2.md)
    dprKit: 1, dprKitPC: 0, kitRounds: 3, kitHeal: 3,
    // what a foe holds (kHeld, the kit reader only; docs/ai-v2.md "Target value 2"): × pacing.slot, the points of a slot level it keeps for the fights after this one (× kitHeal for a healer);
    // × the concentration it holds (concValue). Read by the posture's pick of their caster or healer, ÷ the fight's rounds
    heldSlot: 1, heldConc: 1,
    // learn and blind (docs/ai-v2.md "AI backlog" 2): kHeld on the slots reckoned from what a caster has been seen to cast (kSlotsHeld), × heldSeen of the open price;
    // heldPrior[L − 1]: the slot levels a full caster has when it first casts level L (character level 2L − 1). 1 (the open price): BAN10, H4, H5, the hard and
    // three-fight days, C-Caster, C-Cleric with the monsters learning or blind, 200 runs: every row within 1 point of 0
    heldSeen: 1, heldPrior: [2, 8, 16, 23, 36, 47, 54, 62, 71],
  },
  // Legendary Resistance (docs/ai-v2.md): burn it with cheap control, or race the boss's HP. bias: burn when racing costs more than bias × (burning + margin)
  burn: { modes: ['open'], bias: 1, margin: 4, minFail: 0.25, hold: 12, slotW: 0.5, value: 1, share: 0.6, eff: 0.75, cap: 6, probe: 3, minFollow: 0.2, probeBias: 1, probeP: 0.35, probeMax: 2, probeSlack: 0 },
  pacing: { costPerUse: 0.1, overTax: 0.6, easyFight: 1.5, easyTax: 0.5, losing: 0.3, lastFight: 0.05, lastCap: 0.5, lastRound: 3, srFights: 1, reactDrop: 3, reactFull: 0.75,
            slot: 8, slotUp: 0.35, slotEasyTax: 0.7,             // a spell slot: points per slot level, each level above 1st costing slotUp more, × F/(F+1); its tax when the fight is in hand
            reviveLife: 60, reviveDay: 6, reviveDoom: 2,         // spending the slot kept for a dead ally's Revivify: a life, + its DPR × this many rounds per fight still to come; a fight counts as lost when the side falls in under 1/reviveDoom of the time it needs to win
            laterDays: 1, raiseCut: 0.7,                         // a death across a run of days (docs/ai-v2.md "Phase 14"): fights on later days count laterDays each, less raiseCut of it when the side can raise the dead at a rest
            freeLevel: 1,                                      // a free cast of a spell (Mystic Arcanum, ext.freeCast; not a smite): a slot of its level × this, against its own pool
            hpLevel: 8 },                                    // a hit-point pool (Lay on Hands): this many points cost what one slot level does
  // the threat estimate (docs/ai-v2.md): learn on v2, the party's side. prior + each signal's weight (× n / (n + half)), then the table
  threat: {
    useAc: 1, useSave: 1,                                        // AC, save bonus read from the score too (saves: each ability's own column, see the docs)
    saveShare: 0.5,                                              // how far an unseen save's prior moves from +2 toward its column at the score
    crowd: [[2, 1.5], [3, 2], [7, 2.5], [11, 3], [15, 4]],       // the same budget buys weaker creatures in a crowd: from this many enemies, xp ÷ this (DMG encounter multipliers)
    crPerLevel: 1.4, partySize: 4, level: 5,                     // a typical lone creature for a level; the party that goes with it; a creature with no class level
    prior: 2,
    atk: 3, atkHalf: 4, atkMin: -2, atkMax: 18,                  // attack bonus from plain rolls
    dc: 3,                                                       // the best save DC it has forced: announced, so at full weight at once
    dmg: 2, dmgHalf: 2, hitPrior: 0.65, hitHalf: 4, hitFloor: 0.3,   // damage per active turn ÷ its hit rate
    legRes: 6,                                                   // Legendary Resistance seen: only the strongest have it, the table's legCr at this weight
    floor: 0.25,                                                 // attacks, actions and conditions shown: this share of the way up to what they suggest
    // a party member read in learn before anything is seen (kPrior): the level-5 class roster's mean max HP and sheet DPR (runs/smart-monsters/roster-avg.js), not its size's
    pc: { hp: 41, dpr: 12.8 },
    // a party member that has shown no area attack, read in learn (kAreaPrior): the roster's share with one (10 of 16) and their mean best area as kAreas reads it,
    // a Fireball-like sphere; × fade per turn it touched the reader's side without one. Weighed by the reader's w.areaPrior
    pcArea: { share: 0.625, dmg: 16.8, shape: 'sphere', size: 20, range: 120, fade: 0.5 },
    /* threat-table:start (generated by tools/build-threat.js from data/srd-monsters.js) */
    table: [
      { cr: 0, hp: 5, ac: 12, dpr: 2.5, atk: 3, dc: 11, save: 1, str: -2, dex: 1, con: 0, int: -4, wis: 0, cha: -3, attacks: 1, shown: 1, xp: 10 },   // 47 monsters
      { cr: 0.25, hp: 13, ac: 12, dpr: 6.5, atk: 4, dc: 11, save: 1, str: 1, dex: 2, con: 1, int: -4, wis: 0, cha: -3, attacks: 1, shown: 1, xp: 50 },   // 32 monsters
      { cr: 0.75, hp: 22, ac: 12, dpr: 9, atk: 4, dc: 11, save: 1, str: 2, dex: 2, con: 1, int: -2, wis: 0, cha: -1.5, attacks: 1, shown: 1, xp: 150 },   // 54 monsters
      { cr: 2, hp: 45, ac: 13, dpr: 15.5, atk: 5, dc: 12, save: 1, str: 3, dex: 2, con: 2, int: -2, wis: 1, cha: -1, attacks: 1, shown: 2, xp: 450 },   // 44 monsters
      { cr: 3, hp: 65, ac: 15, dpr: 22.5, atk: 5, dc: 12, save: 1.5, str: 3, dex: 2, con: 2, int: 0, wis: 1, cha: 0, attacks: 2, shown: 2, xp: 700 },   // 27 monsters
      { cr: 5, hp: 105, ac: 15, dpr: 35, atk: 7, dc: 14.5, save: 1.5, str: 4, dex: 2, con: 3, int: 0, wis: 1, cha: 0, attacks: 2, shown: 2, xp: 1800 },   // 27 monsters
      { cr: 6, hp: 123, ac: 15, dpr: 43.5, atk: 7, dc: 14.5, save: 2.8, str: 4, dex: 3, con: 3, int: 0, wis: 3, cha: 1, attacks: 3, shown: 3, xp: 2300 },   // 11 monsters
      { cr: 9, hp: 151, ac: 17, dpr: 51, atk: 9, dc: 16, save: 4, str: 5.5, dex: 3, con: 5, int: 2, wis: 4, cha: 3, attacks: 3, shown: 3, xp: 5000 },   // 24 monsters
      { cr: 20, hp: 323.5, ac: 20, dpr: 78.8, atk: 14, dc: 21, save: 7.5, str: 8, dex: 6, con: 7.5, int: 4, wis: 8.5, cha: 6, attacks: 3, shown: 7, xp: 25000 },   // 12 monsters
    ],
    cond: {Restrained: 5, Poisoned: 3.5, Grappled: 5, Prone: 4},
    legCr: 17,
    /* threat-table:end */
  },
  // reactions (docs/ai-v2.md, "Reactions as a layer"): the reaction itself (what it gives up) in points; a luck point; the share of the foes still to act that count
  // against a Shield or a cut held for later; the chance a later hit lands; the damage a foe's round is split into hits; how much the best of several hits beats an average one;
  // the share of the best ally's DPR that advantage on its next attack is worth; a condition's worth when a save is rerolled; rounds a held spell is worth countering;
  // blind: rounds of the caster's damage a spell is taken to be worth; Ready: the chance a melee foe / a shooter comes into reach
  react: { base: 8, luck: 4, round: 0.6, hitP: 0.6, perFoe: 2, spread: 0.15, maxL: 2, ally: 0.2, stakes: 12, conc: 2, blindRounds: 1.2, blindLevel: 3, readyMelee: 0.8, readyRanged: 0.15, readyUnder: 0.8, readyUnderBase: 0.25, readyGrab: 1,
           portentNeed: 0.5,                             // Portent: a stored d20 is spent when the plain roll's chance of the wished result is at most this
           stroke: 0.8,                                  // Stroke of Luck (docs/ai-v2.md "Phase 15"): a miss is turned into a hit when the hit carries this share of its damage per turn
           brutal: 1,                                    // Brutal Strike (Phase 15): the worth of its extra dice (and push) against the Advantage given up
           // Redirect Attack (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): redirect = the weight of the ally's loss against its own;
           // redirectKeep = the share of `base` the reaction is worth kept (an opportunity attack)
           redirect: 1, redirectKeep: 0.5,
           // a concentration save that matters (docs/ai-v2.md "Rules backlog", 1): Luck, Indomitable and the other rerolls are spent on it when the held
           // spell is worth at least concStake of its own turns (bossHeld against bossTurnWorth); 0 = never
           concStake: 1 },
  // coin flips (ext.coin; docs/ai-v2.md "Pasquale Minuzzi"): tails = the share of one hit a disadvantaged attack roll loses (p(1 - p) at an even hit chance), priced in the
  // creature's best one-hit damage; weight = the expected coin value as a bonus action (Double Down) or reaction (Call It in the Air). Nothing here moves a creature with no coin.
  // adv: the share of its best one-hit damage that Advantage on its next attack roll is worth (The Copper's odd roll; docs/ai-v2.md "Ruggero Minuzzi")
  coin: { tails: 0.25, weight: 1, adv: 0.25 },
  // Orders (ext.order; docs/ai-v2.md "Ruggero Minuzzi"), each × its mode's value in v2Value points: fire (the ally's one weapon swing, less its reaction
  // kept × react), hold (+n AC: the hits it turns away before the commander's next turn), advance (the reach it gives an ally out of reach × reach of its
  // round's damage, and the danger it takes a hurt or engaged ally out of × flee). keepFar: the share of its reaction's worth (react.base × react) kept
  // when no foe stands near enough to draw an opportunity attack. Read only for a creature with an order action.
  order: { fire: 1, hold: 1, advance: 1, reach: 0.7, flee: 1, react: 0.5, keepFar: 0.25 },
  // Follow Through / Tight Grouping: the share of its extra dice `expected` counts (chance two swings of the routine hit × the dice); 0 = not counted
  follow: { weight: 1 },
  // Held attacks, bolt choices, swapped swings, free moves (docs/ai-v2.md "Violana Minuzzi"), all in v2Value points. hold: × a held swing's worth
  // (Advantage, the far dice, the coin's word) against a swing now (v2HoldCount); trigP: the chance a held swing finds a trigger, × trigDecay for each
  // one after the first (trigPer triggers a foe at most); keep: fire at a trigger whose shot is worth at least keep × the best other foe's (v2HeldFire;
  // 0 = the first trigger); slow: × a round of t's DPR, times the chance the slow keeps a foe with melee reach
  // from coming into reach (Hobble: its need, the gap after u moves slowRun of its speed, against its speed less the slow); crit: × a bolt's extra crit chance × the dice;
  // noOA: × one of t's swings, the opportunity attack a Pistol Whip spares; shiftRisk / shiftOff / shiftMargin: a free move's square (v2ShiftPick):
  // danger, × the best attack from there, the gain it needs to move; band: × what an attack's distance words (beyond/within: Sweet Spot) add from a
  // square (offAt); coinAfter: × a coin called after the action (Testa o Croce: the attack it may give, the held attacks it changes); risk: × a foe's held
  // attacks on a square within their range (v2Danger; learn: once seen fired, one of its swings × seenAdv for the Advantage); trigOut: the share a foe
  // outside the range counts as a trigger when it fights in melee (it must come in; a shooter counts none); trigKnown: × that share when the foe's side
  // knows of the hold (it steps out of range or waits)
  held: { hold: 1, trigP: 0.8, trigDecay: 0.85, trigPer: 2, keep: 0.75, slow: 1, slowRun: 0.5, crit: 1, noOA: 0.5, shiftRisk: 1, shiftOff: 0.3, shiftMargin: 1, band: 1, coinAfter: 1, risk: 1, seenAdv: 1.3, trigOut: 0.35, trigKnown: 0.55 },
  shieldMM: 0.25,                                  // Magic Missile into a foe whose Shield is ready (open mode): the share of the darts' damage it is worth (docs/ai-v2.md "Phase 8", 4)
  // Leadership (v2LeadValue; docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership"): value × the damage the die adds for its side; rounds: counted this many
  // ahead at most; near: an ally out of range but a move away; save: what the die is worth on saves, as a share of the ally's damage when every foe casts
  lead: { value: 1, rounds: 4, near: 0.5, save: 0.5 },
  mark: { move: 0.6, far: 0.4 },                  // Hunter's Mark / Hex on one creature (docs/ai-v2.md "Phase 8", 3): the share of the fight left after its creature drops that a moved mark still pays; the weight of a foe out of reach this turn
  mastery: { nick: 1, graze: 1, cleave: 0.8 },     // weapon masteries in `expected` (docs/ai-v2.md "Phase 8", 2): Nick's extra swing, Graze's damage on a miss, Cleave's second attack
  // Push Your Luck (ext.pushLuck; docs/ai-v2.md "Elia Dantes"): a missed attack roll is rerolled when the chance the new die hits × the hit's damage beats
  // `cost` × the average self-damage; `floor` = hit points kept beyond the dice's maximum (it is never done at or below that maximum)
  push: { cost: 1, floor: 0 },
  // summons and companions (docs/ai-v2.md "Summons and companions"). value: × a summon spell's worth (0 = never cast one); soak: the HP its creatures take for
  // the rest of us, as healing; draw: their share of the foes' damage, × n ÷ (our creatures + n); lifeBase: rounds added to how long they live (they act once
  // before being hit); concFoe: × a held summon's DPR (× 3 rounds) in what breaking its caster's concentration is worth; command: × a command's worth;
  // dodge: the share of a nearby foe's DPR a companion's Dodge keeps off it; approach: × its attack for a command that only brings it in reach (a Dash).
  // Read only where a summon or a companion exists.
  summon: { value: 1, soak: 0.5, draw: 1, lifeBase: 0.5, concFoe: 1, command: 1, dodge: 0.3, approach: 0.5 },
  // custom mechanics (ext.traits; docs/custom-mechanics.md (iv)). Read only for a creature with traits, so nothing here moves anyone else.
  // A point of a pool that buys swings (extraAttacks) is worth the swing it buys later: its expected damage in value points × keep (later is worth less
  // than now) × the chance it survives to the next turn (damage before then takes `frac` of the pool: chance hit = 1 − e^(−danger / hitScale)) × the fight
  // going on (rounds left − 1, at most 1). Spending is worth it while a swing now beats a point held; gaining one (accrual from an unused part of the turn,
  // up to the cap) is worth a point held × accrue. coin: × the flip's expected value (tails = nothing done, nothing spent); flip when it beats not
  // flipping by more than coinMargin. wait: also weigh a "do nothing" turn beside Dodge for a creature that accrues from an unused action; off, because
  // Fiorenzo played worse with it (FIO long, open, 200 runs: party win 94.0 ± 1.7 % with it, 85.5 ± 2.5 % without; docs/custom-mechanics.md).
  // keep 0.5: FIO long, open, 200 runs, party win 85.5 / 79.5 / 79.0 / 77.0 % at keep 0.9 / 0.6 / 0.45 / 0.3 (lower = he spends sooner; below 0.6 within 1 SE)
  trait: { keep: 0.5, hitScale: 8, accrue: 1, coin: 1, coinMargin: 0, wait: false, charge: 1 },     // charge: what walking into a charge adds (v2ChargeValue)
  // the v2 custom-mechanics words in the scoring (docs/ai-v2.md "The v2 custom mechanics in the scoring"): each a factor on one term, 0 = the term is off
  // (all 0 = the play before these terms). Read only where a creature on the board has traits (u.traits / this.tNear), so nobody else moves.
  // absorb: a known absorption (C7): the absorbed share is left out of the damage, and the HP it gives back costs what that much damage on it is worth;
  // absorbAlly: an area that heals an absorbing ally of its own is worth that heal (points per HP, as a heal is)
  // retaliate: a known retaliation (C3): the damage it expects back for an option, priced as damage it takes on that square (× safety, and the drop it risks)
  // revive: a known revive (C1: an afterDamaged heal at 0 HP not used yet): the kill term × (1 − revive); reviveHp: its HP back × reviveHp in the fight's length.
  // Both 0: on, they made the party worse (VOC phase open 21.5 → 17.5-18.5 %, VOC warden open 98.5 → 94.5 %, 200 runs; docs/ai-v2.md)
  // enter: a known foeEnters stop (C6): the chance it stops the walk on the first square inside × what the square it wanted beats that one by;
  // enterDmg: a foeEnters hurt, priced as damage taken on the square
  // guard: a known guard by the target (C5) takes a share of the hits: that share is worth what it does to the guard, not the target;
  // guardPos: a guard's square within reach of an ally is worth the damage heading for that ally next round (at most its HP) × guardPos
  // roll: an attack-roll option from a square inside a known nearAttack aura is scaled by the hit chance it gives there (1 = in full);
  // auraDmg: a known nearTurnStart damage aura is incoming damage on the squares it covers; auraSave: a known nearSave aura is in the save estimate;
  // auraAlly: a holder of an aura that helps its allies' attacks values squares that keep them in it (the damage it adds, v2AuraAt). 0: on, it made the
  // Hobgoblin Captains weaker (VOC aura, monsters reading it, 100 runs: party win 43 → 50 % open, 69 → 76 % learn; docs/ai-v2.md)
  // hitDmg / hitFx: its own onHit damage / condition or push on the creature it hits (C9), the chance it fires × its value; proneExpose: Prone's
  // advantage for our attackers is this share of v2Expose's (only melee gains it). hitFx 0: on, it made Hill Giants with a tripping hit weaker
  // (VOC trip, 200 runs, open: party win 65 → 73.5 %): in close calls it pulls them off a foe about to drop (docs/ai-v2.md)
  // mark: its own `marked` payoff (C4), the chance this attack sets it off × what it does; markBreak: a foe whose known payoff is one hit from firing
  // on our creatures is worth that payoff more to drop (× the kill chance)
  vocab: { absorb: 1, absorbAlly: 1, retaliate: 1, revive: 0, reviveHp: 0, enter: 1, enterDmg: 1, guard: 1, guardPos: 0.5, roll: 1, auraDmg: 1, auraSave: 1, auraAlly: 0,
           hitDmg: 1, hitFx: 0, proneExpose: 0.5, mark: 1, markBreak: 1, dist: 1, nextHit: 1,
           acPos: 1 },     // a passive AC bonus behind a distance word (Formation, G): the hits the AC it gains or loses at a square turns away, × acPos
  // d20 fields, roll replacement and the other Sevrin effects (docs/ai-v2.md "Sevrin Vauquelin"); each read only for an option that has them.
  // field: × a d20 field's value (v2FieldValue); crit: a critical hit's extra damage as a share of a hit; foeHit: a foe's hit chance on one of ours when
  // its attacks are not read (learn, blind: kHitP); saveStake: a failed save's worth as a share of the save-based damage aimed at it (half of it lands
  // on a success of a half-damage save); echo: × Precedent's value, echoShare: the share of a round's damage its first attack roll carries;
  // endConc: × the held spell a lost concentration takes; noSpells: × a round of a caster's DPR without spells; slow: a melee foe's DPR × (1 − speed
  // multiplier) × slow, the rate the older −15 ft term used; hop: × the damage a legendary hop dodges before its next turn
  // casterAtk: the share of a caster's DPR taken to come from attack rolls (the rest from saves)
  rolls: { field: 1, crit: 0.6, foeHit: 0.6, saveStake: 0.5, casterAtk: 0.5, echo: 1, echoShare: 0.5, endConc: 1, noSpells: 1, slow: 0.5, hop: 1 },
  // light and sight (docs/ai-v2.md "Phase 10"): priorMon / priorPC: a foe's senses before learn has seen it fight (blind always): darkvision in ft
  // sight: × the change in an attack's value from a square where sight differs (seen or unseen); sightDanger: × the same on a foe's damage on us there;
  // obscureRounds: the rounds an obscuring zone's per-round worth is counted (Fog Cloud, Darkness; was fogRounds)
  // advMult / disMult: an attack roll's damage with Advantage / Disadvantage against plain (a 60% swing: 1 − 0.4² = 0.84, 0.6² = 0.36), in v2ObscureValue and v2Danger's sight
  // sightShare: of a caster's damage that does not roll to hit, the share aimed at "a creature you can see" (the rest is areas, aimed at points)
  light: { priorMon: 60, priorPC: 0, sight: 1, sightDanger: 1, obscureRounds: 2.2, advMult: 1.4, disMult: 0.6, sightShare: 0.5 },
  // painted map features (docs/ai-v2.md "Map features"), in expected HP: hazardStay a hazard under the square it ends on (hit as its next turn
  // starts), hazardPath one hit per hazard kind a walk passes through, fireNext a fuel square the fire may reach (× the chance), pushHazard a foe
  // pushed into one, ignite a foe on fuel a fire area sets alight.
  // place: the War Table's Auto-place (autoPlace), in placement points: depth per square off the wanted line (front line at the front, back line
  // backFt behind it), cover/high for a ranged creature (a wall or cover square toward the foes, a level of height), hazard/fuel/dark (a dark square
  // for one without darkvision) priced, crowd per ally within 5 ft, spread per square off the middle row
  // walkDrop: the action's value × the chance the walk's hazards drop it before it acts
  // hazardCond (Phase 14): a condition from the ground (Restrained in webs, Prone on ice or in a pit) costs this × a round of the creature's damage
  // squeeze (docs/ai-v2.md "Squeezing"): ending a turn squeezed through a gap gives foes' attack rolls Advantage; the danger of that square × this (0 = ignored)
  map: { hazardStay: 1, hazardPath: 1, fireNext: 1, pushHazard: 1, ignite: 1, walkDrop: 1, hazardCond: 1, squeeze: 1,
    place: { backFt: 20, depth: 1, cover: 3, high: 1.5, hazard: 100, fuel: 2, dark: 2, crowd: 2.5, spread: 0.15 } },
  // Phase 11 maneuvers (docs/ai-v2.md): each option kind × its weight (0 = never offered). A grapple: rounds held (capped), t's attack-roll damage on
  // others × dis (the Disadvantage it now has), its damage on creatures it could only reach by walking × pin, u's own swing it cannot walk away from
  // × hold (holdBack for a back-liner or caster); help: × the chance the ally's next attack goes at that foe; escape: the turn's worth held vs free.
  // hold/holdBack are 0 by outcome (^MAN1, 200 runs: 0.25/0.6 cost 63 → 54% against two 2014 Mages, who Misty Step out and cast save spells; 0.1/0.3 → 59)
  // Phase 12 spell effects (docs/ai-v2.md "Phase 12"): smite riders, Haste, Slow, holding up (pin), cures, stabilizing, Heroism's temporary HP,
  // the warding caster's share, extra swings
  // hasteThreat: Haste's extra swing × the foes' threat, as any damage (0: the plain swing); slowSwings: the attack rolls a foe is taken to make when
  // its side has not seen it attack (kSwings; docs/ai-v2.md "Scan findings 7, 9 and 10")
  spell: { rider: 1, haste: 1, hasteThreat: 1, slow: 1, slowSwings: 2, pin: 0.5, cure: 1, cureRounds: 2, stabilize: 1, heroism: 0.7, share: 0.5, duel: 0.2, sanctuary: 0.5, gate: 1, extra: 1, dartSplit: 0.15, speedGain: 0.3, oaDisGain: 0.05, subtle: 1,    // speedGain / oaDisGain: Boots of Speed (a share of the main attack's damage when every foe is out of reach; a share of incoming damage)    // subtle: Subtle Spell's worth × the chance a Counterspell meets the plain cast (Phase 14)
    overchannelMin: 3,                                     // Overchannel's one free use goes to the first damage spell cast with a slot this high or more (Phase 15)
    // the last spells (docs/ai-v2.md "The last spells"): Silence (the caught casters' damage, the rounds before they walk out), Globe of Invulnerability
    // (the foes' spell damage on the allies inside), Plant Growth (melee foes held off); Spider Climb (a share of the creature's damage while
    // there are heights), Pass without Trace (the Advantage a better Hide buys), Time Stop (its main action's damage × the turns counted)
    silence: 1, silenceRounds: 1.5, silenceShare: 0.6, globe: 1, globeRounds: 2, overgrow: 1, overgrowRounds: 1.5,
    climb: 0.1, stealth: 1, stealthAdv: 0.25, timeStop: 1, timeStopTurns: 1.5,
    reduce: 1, reduceHit: 0.6 },                          // Reduce on a foe (docs/ai-v2.md "Rules backlog, group 2", 1): its 1d4 less × attacks a turn × the share that hit
  // the last of the SRD (docs/ai-v2.md "The last of the SRD"): by5, a rider's worse condition on a save failed by 5 or more × its chance
  // auraCond: a known aura that gives a condition to a foe starting its turn in it (Fear Aura), priced in v2Danger as the chance × its effect value
  // water: a known Water Susceptibility's dice per square of deep water (hzCost); dmgFx: a known trait of the target that its damage type sets off
  // (Aversion to Fire, Freeze) × its effect value; reflect: a ranged spell attack at a known Reflective Carapace × the share that is not turned
  // reel: pulling a held foe into its melee reach × that melee attack (v2ReelValue); hopBlind: Whirlwind of Sand's landing, a Blinded foe beside it × its effect value
  // swallow: the rounds of digestion a swallow is counted for, priced as damage (v2Value); step: what the actions a routine uses each turn add to it (v2StepValue)
  // gear: a point of corroded gear (Antennae) × the rounds left, priced as the damage it moves (v2CorrodeValue); gearHit: a known Corrosive Form's cost to a
  // melee hit with a nonmagical weapon, the same 5% of its damage for the rounds left (v2Value)
  // attach: the rounds an attachment (the Darkmantle's Crush) is counted for: its condition and the Advantage it then has (v2Value); curse: the share of
  // a cursed foe's missing hit points that healing would have brought back (Rotting Fist, v2Value)
  // docs/ai-v2.md "Fanmade statblocks, round 2": confuse, a confused creature's round as a share of an Incapacitated one's (eight faces of its d10 of ten);
  // noHeal, the share of a foe's missing hit points a round without healing keeps gone, when its side is known to heal; andCond, an effect's further
  // conditions × their own effect value; turnBack, a spell a foe is known to turn back × the chance it does, priced as damage to its caster
  // dot, damage at the start of each of a foe's turns (ext.riderDot, ext.grapple.dot) × the ticks it will likely take, priced as damage
  // docs/ai-v2.md "Fanmade statblocks, round 3": possess, a possessed body's damage a round turned on its old friends, priced as damage (v2Possess)
  round3: { possess: 2 },
  // lowered scores, uses regained (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained"): zero, × the share of a score left that a use takes
  // when 0 drops the target × its hit points; mod, × the damage a lost modifier point costs its attacks (hit: of its damage, a point of to-hit at a 65%
  // hit chance; dmg: a point a swing × the share that hit); refresh, a use brought back × what the action deals
  drain: { zero: 1, mod: 1, hit: 0.077, dmg: 0.65, refresh: 0.3 },
  round2: { confuse: 0.8, noHeal: 0.1, andCond: 0.5, turnBack: 1, dot: 1 },
  srd: { by5: 1, auraCond: 1, water: 1, dmgFx: 1, slowCut: 0.3, reflect: 1, barbed: 1, reel: 1, hopBlind: 1, swallow: 2, step: 1, gear: 1, gearHit: 1, attach: 1, curse: 0.2, consume: 1 },
  // shape-change (docs/ai-v2.md "Phase 13"): rounds a form's damage is counted for, a temporary HP's worth, the share of a beast's attack that lands
  shape: { value: 1, rounds: 3, temp: 0.7, beastHit: 0.65, slot: 0.75,     // slot: what a slot level left uncast is worth while in a form
           // Starry Form (docs/ai-v2.md "Phase 13b as built"): starHeal — Chalice's rider HP; starCasts — slot heals a round the druid is expected to
           // cast (a prior, capped by its slots); starConc — Dragon's cut in the chance its concentration breaks, × what it holds; starKeep — the
           // margin a constellation must beat the one it has by for Twinkling Constellations to swap; selfGuard — a monster's own form change: the
           // damage a round it no longer takes (AC, resistances) over the rounds counted; selfHit — the foes' typical hit chance a point of AC is
           // measured against (a point is 0.05 of it)
           starHeal: 1, starCasts: 0.35, starConc: 1, starKeep: 2, selfGuard: 1, selfHit: 0.6 },
  man: { grapple: 1, shove: 1, help: 1, escape: 1, rounds: 2, dis: 0.4, pin: 0.5, hold: 0, holdBack: 0, helpNext: 0.7, letGo: 1, tpRounds: 0.25, pinDive: 1,
         rollShare: 0.9, rollShareCaster: 0.4, rollSeen: 1.5 },   // kRollShare: the prior share of a foe's damage made by attack rolls (a known caster's), and its weight in turns of the foe's DPR
  // burning (docs/ai-v2.md "Burning and jumps"): on — a hit or aura that sets a foe alight, × its ticks; ticks — the fire ticks counted (it may put
  // it out); relit — the share of putting it out undone when a foe that sets things alight can reach it first; prone — lying prone's price, per foe
  // that can reach it × that foe's DPR; put — "Put out the flames" (0: never offered); aura — an aura that sets things alight, in v2Danger
  alight: { on: 1, ticks: 2, relit: 0.8, prone: 0.3, put: 1, aura: 1 },
  morale: { fearless: false, bloodied: true, half: true, leader: true, dc: 10 },   // a creature that may lose its nerve (opts.morale on): which triggers count, and the Wisdom save DC; equal to the old rule
  // the boss tier (docs/ai-v2.md "Boss tier"); neutral here (factors 1, weights 0, pickers 'rule'), so only the boss profile changes play.
  // solo/soloOa: self-care and opportunity attacks × solo + (1 − solo) × the share of its side's DPR its allies bring; legendary/lair/legRes: 'rule' (old pickers) or 'weigh' (v2 values);
  // legKeep: a legendary point kept is worth this share of the value per point it has been seeing (legRate: how fast that estimate moves);
  // Legendary Resistance: the price of a use = the worst effect shown × lrKeep × lrSpare^(uses left − 1), at least its own turn × lrFloor; damage it avoids in
  // its HP × its DPR ÷ the party's (× lrDmg), × lrDrop of its HP when failing would drop it; a turn's worth is its DPR × (1 + lrLeg × legendary actions);
  // lrCond: a turn lost per round of the condition, lrTurns the most rounds counted; recharge: the next turn's use a recharge ability gives up now
  // (rechargeCatch: the share of foes a typical use catches); ext.aiPlan hints: planOpen/planSave a share of the option's value (through its pacing tax), planTarget points
  boss: { solo: 1, soloOa: 1, legendary: 'rule', lair: 'rule', legRes: 'rule', legKeep: 0.8, legRate: 0.3,
          lrKeep: 1, lrSpare: 0.6, lrFloor: 1.5, lrDmg: 1, lrDrop: 3, lrLeg: 0.15, lrTurns: 3, lrHorizon: 3,
          lrCond: { Incapacitated: 1, Stunned: 1.5, Paralyzed: 1.5, Unconscious: 1.5, Petrified: 1.5, Restrained: 0.4, Blinded: 0.4, 'Attacks and saves with Disadvantage': 0.35, Frightened: 0.25, other: 0.1 },
          recharge: 0, rechargeCatch: 0.5, planOpen: 0.5, planSave: 0.8, planTarget: 6,
          // what its off-turn kit does from the square it ends on (bossKit, docs/ai-v2.md "Boss kit self-care"): auras × kitAura, legendary and lair actions × kitLeg
          kitAura: 0, kitLeg: 0,
          // a failed concentration save (docs/ai-v2.md "Scan findings 7, 9 and 10", step 10): the spell it would lose, v2Holding × lrConc, is the loss a use buys off
          lrConc: 0 },
  finishDowned: 'second-down',     // downed PCs: 'never' | 'second-down' (the default) | 'always'
  reckless: 'weigh',               // Reckless Attack: 'weigh' each turn | 'always' | 'never'
};
const AI_PRESETS = {
  balanced: {},
  aggressive: { posture: { retreatHp: 0.15 }, w: { risk: 0.25, riskRanged: 0.5, hurt: 0.8, oa: 0.7 }, pacing: { costPerUse: 0.05, overTax: 0.4, easyFight: 1.2, easyTax: 0.15 } },
  cautious: { posture: { retreatHp: 0.45, retreatDanger: 0.35, recoverHp: 0.6 }, w: { risk: 0.8, riskRanged: 1.3, hurt: 2.5, oa: 1.5, recklessRisk: 1.5 }, pacing: { costPerUse: 0.2, overTax: 0.75, easyTax: 0.4 } },
  protector: { posture: { protectAllyHp: 0.6 }, w: { protect: 1.5, pick: 7, risk: 0.5 } },
  assassin: { posture: { squishyHp: 0.9 }, w: { caster: 10, healer: 8, wounded: 6, pick: 8, kill: 1.5 } },
  berserker: { posture: { retreatHp: 0, recoverHp: 0.25 }, w: { risk: 0.1, riskRanged: 0.3, hurt: 0, oa: 0.3, progress: 0.8 }, pacing: { costPerUse: 0.02, overTax: 0.2, easyFight: 1, easyTax: 0.1 }, reckless: 'always' },
  skirmisher: { w: { risk: 0.7, riskRanged: 1.2, meleeShoot: 0.5, oa: 1.5, hide: 0.5, progress: 0.35 } },
  // casters
  controller: { w: { ctlRound: 0.75, concKeep: 0.85, concSwap: 1.3, concRisk: 1.6, control: 1.25 }, burn: { bias: 1.3, probeBias: 1.4 } },
  artillery: { w: { area: 1.15, ffValue: 1.5, casterRisk: 1.5, ctlRound: 0.4, control: 0.8 }, pacing: { slot: 6 }, burn: { bias: 0.75, probeBias: 0.6 } },
  support: { w: { heal: 1.3, healLow: 1.6, healDanger: 1.2, backLife: 60, buff: 1.3, healReach: 3 } },
};
function mergeProfile(base, over) {
  const out = JSON.parse(JSON.stringify(base));
  if (!over || typeof over !== 'object') return out;
  for (const k in over) {
    if (k === 'base') continue;
    if (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && out[k] && typeof out[k] === 'object') Object.assign(out[k], over[k]);
    else out[k] = over[k];
  }
  return out;
}
const AI_PROFILES = {};
for (const k in AI_PRESETS) AI_PROFILES[k] = mergeProfile(AI_BASE, AI_PRESETS[k]);
/* the four user sliders (docs/ai-v2.md "Combat style"), each -2..+2: step + 2 picks the multiplier applied to that setting after the preset (and tier),
   0 leaves it alone. A setting at 0 stays 0. `cap` bounds a setting after multiplying */
const AI_SLIDERS = {
  focus: { 'w.focus': [-1, 0, 1, 2, 3], 'w.wounded': [0, 0.5, 1, 1.5, 2] },                         // spread out ... focus fire
  target: { 'w.caster': [0, 0.5, 1, 1.75, 2.5], 'w.healer': [0, 0.5, 1, 1.75, 2.5], 'w.keyPick': [0, 0.5, 1, 1.5, 2], 'w.guard': [2, 1.5, 1, 0.6, 0.3] },   // the front line ... casters and healers
  spend: { 'pacing.costPerUse': [2.5, 1.6, 1, 0.5, 0.2], 'pacing.overTax': [1.5, 1.25, 1, 0.6, 0.2], 'pacing.easyTax': [1.5, 1.25, 1, 0.6, 0.2],
           'pacing.slot': [2, 1.5, 1, 0.6, 0.3], 'pacing.slotEasyTax': [1.3, 1.15, 1, 0.6, 0.2] },     // hoard ... spend freely
  risk: { 'w.risk': [2, 1.4, 1, 0.65, 0.35], 'w.riskRanged': [2, 1.4, 1, 0.65, 0.35], 'w.hurt': [2, 1.4, 1, 0.65, 0.35], 'w.oa': [2, 1.4, 1, 0.65, 0.35],
          'w.recklessRisk': [2, 1.4, 1, 0.65, 0.35], 'posture.retreatHp': [1.5, 1.25, 1, 0.6, 0.2] },   // careful ... bold
};
const AI_SLIDER_CAP = { 'pacing.overTax': 0.95, 'pacing.easyTax': 0.95, 'pacing.slotEasyTax': 0.95, 'posture.retreatHp': 0.8 };
/* p with the sliders of spec applied (a copy), or p itself when none is set */
function applySliders(p, spec) {
  const s = spec && spec.sliders;
  if (!s || typeof s !== 'object') return p;
  let out = null;
  for (const name in AI_SLIDERS) {
    const step = Math.max(-2, Math.min(2, Math.round(+s[name] || 0)));
    if (!step) continue;
    if (!out) out = mergeProfile(p, null);
    for (const path in AI_SLIDERS[name]) {
      const [group, key] = path.split('.'), cap = AI_SLIDER_CAP[path];
      const v = out[group][key] * AI_SLIDERS[name][path][step + 2];
      out[group][key] = cap === undefined ? v : Math.min(cap, v);
    }
  }
  return out || p;
}
/* a creature's settings: ext.aiProfile is a preset name, or { base: 'preset', sliders: { focus, target, spend, risk }, ...overrides } */
function aiProfile(spec) {
  if (typeof spec === 'string') return AI_PROFILES[spec] || AI_PROFILES.balanced;
  if (spec && typeof spec === 'object') return applySliders(mergeProfile(AI_PROFILES[spec.base] || AI_PROFILES.balanced, spec), spec);
  return AI_PROFILES.balanced;
}
/* ---- monster intelligence tiers (docs/ai-v2.md "Monster intelligence tiers"): every monster plays on its tier ----
   A tier is a partial profile merged over AI_BASE, picked per creature: ext.aiTier, else from its Intelligence and type.
   rules: Int ceilings (mindless / animal); types that are mindless at or under mindlessInt; wisRetreat: retreatHp per point of Wisdom modifier (tiers that retreat).
   There was a genius tier (Int 16 and up) until phase 6 step 2; it is cunning now (a saved ext.aiTier 'genius' reads as cunning). */
const AI_TIERS = {
  tiers: ['mindless', 'animal', 'cunning', 'boss'],
  // boss: what makes a creature a boss (legendary actions, lair actions, Legendary Resistance, a reaction that acts on a foe). Legendary Resistance alone
  // stays a rule (boss tuning step 3: nine such creatures, boss tier against their own tier, 10.2 points stronger in open, level in learn and blind)
  rules: { mindlessInt: 6, mindlessTypes: ['ooze', 'plant', 'construct', 'undead'], mindlessAny: 0, animalInt: 7, wisRetreat: 0.03,
           boss: { legendary: true, lair: true, legRes: true, react: true } },
  profiles: {
    mindless: {
      know: 'blind', morale: { fearless: true },
      posture: { retreatHp: 0, recoverHp: 0, protectAllyHp: 0 },
      w: { risk: 0, riskRanged: 0, hurt: 0, oa: 0, dodge: 0, hide: 0, retreatSafety: 0, casterRisk: 0, caster: 0, healer: 0, wounded: 0, pick: 0, guard: 0, focus: 0.5, areaRisk: 0.2, ffValue: 0.1, progress: 0.8, drawFire: 0, setup: 0.25 },
      held: { keep: 0, hold: 0.5, band: 0, shiftRisk: 0.5, noOA: 0 },      // fires at the first trigger, holds little, no eye for range bands or the whip's opening
    },
    animal: {
      know: 'blind', morale: {},
      posture: { retreatHp: 0.3, protectAllyHp: 0 },
      w: { caster: 0, healer: 0, wounded: 6, pick: 2, guard: 0, focus: 1.5, oa: 0.7, dodge: 0.2, hide: 0, areaRisk: 0.4, ffValue: 0.3, casterRisk: 0.5, drawFire: 0, setup: 0.35 },
      held: { keep: 0.3, band: 0.5 },
    },
    cunning: {},
    // the careful weights of the old genius tier, plus the boss block: little self-care when alone, legendary and lair actions and Legendary Resistance weighed.
    // Boss tuning (docs/ai-v2.md "Boss tuning"): recharge 0 (the price made every boss with a recharge action weaker or level, and lone young dragons and
    // Legendary-Resistance carriers 8-17 points weaker), lrSpare 0.3 (a second and third use held back cheaper), legKeep 0.6 (a kept legendary point worth less);
    // BOSS rows on fresh seeds (400 runs, three modes): 1.9 points stronger on average, no boss weaker in every mode
    boss: {
      morale: { bloodied: false, half: false, leader: false },
      posture: { retreatHp: 0.35, retreatDanger: 0.4 },
      w: { caster: 6, healer: 6, wounded: 5, pick: 6, guard: 5, areaRisk: 1.4, ffValue: 1.3, casterRisk: 1.5, oa: 1.2, dprSeen: 1, dprKit: 0, dprSeenGap: 1, dprSeenDealt: 1 },
      // kitLeg/kitAura: what its legendary/lair actions and auras do from the end square (docs/ai-v2.md "Boss kit self-care": swept on six bosses)
      boss: { solo: 0.25, soloOa: 0.5, legendary: 'weigh', lair: 'weigh', legRes: 'weigh', recharge: 0, lrSpare: 0.3, legKeep: 0.6, kitLeg: 1, kitAura: 1, lrConc: 1 },
    },
  },
};
/* a reaction that acts on a foe (a cancel, a debuff): a boss's; Parry and other self buffs are not, nor a template that is one (Shield) */
const bossReact = a => { if (a.actionSlot !== 4) return false; const f = a.type === 'template' ? finalizeAction(a) : a; return !(f && f.type === 'buff' && f.target === 'self'); };
const TIER_PROFILES = {};
for (const k of AI_TIERS.tiers) TIER_PROFILES[k] = mergeProfile(AI_BASE, AI_TIERS.profiles[k]);
/* a creature's tier: ext.aiTier, else the statblock (ext.scores from the parser; an older saved monster uses its Int save) */
function tierOf(tpl) {
  const ex = (tpl && tpl.ext) || {}, R = AI_TIERS.rules;
  if (ex.aiTier === 'genius') return 'cunning';          // a saved choice from when the genius tier existed
  if (AI_TIERS.tiers.includes(ex.aiTier)) return ex.aiTier;
  const B = R.boss, acts = (tpl && tpl.actions) || [];
  if (B && ((B.legendary && (ex.legendaryActions > 0 || acts.some(a => a.actionSlot === 2))) || (B.lair && acts.some(a => a.actionSlot === 3)) ||
            (B.legRes && ex.legendaryResistance > 0) || (B.react && acts.some(bossReact)))) return 'boss';
  const type = String((tpl && tpl.type) || '').toLowerCase();
  const int = ex.scores && typeof ex.scores.int === 'number' ? ex.scores.int : ex.saves && typeof ex.saves.int === 'number' ? 10 + 2 * ex.saves.int : (ex.ai === 'beast' ? 3 : ex.ai === 'tactical' ? 12 : 8);
  if (int <= R.mindlessAny || /\bswarm\b/i.test(String((tpl && tpl.name) || '')) || (R.mindlessTypes.includes(type) && int <= R.mindlessInt)) return 'mindless';
  if (type === 'beast' || int <= R.animalInt) return 'animal';
  return 'cunning';
}
/* the profile of a tiered creature: its tier, a Wisdom nudge to when it retreats, then ext.aiProfile on top */
function tierProfile(tier, spec, tpl) {
  let p = TIER_PROFILES[tier] || TIER_PROFILES.cunning;
  const wis = tpl && tpl.ext && tpl.ext.scores && typeof tpl.ext.scores.wis === 'number' ? tpl.ext.scores.wis : 10;
  if (p.posture.retreatHp > 0) { p = mergeProfile(p, null); p.posture.retreatHp = Math.min(0.8, Math.max(0, p.posture.retreatHp + Math.floor((wis - 10) / 2) * AI_TIERS.rules.wisRetreat)); }
  if (typeof spec === 'string') return AI_PRESETS[spec] ? mergeProfile(p, AI_PRESETS[spec]) : p;
  if (spec && typeof spec === 'object') return applySliders(mergeProfile(mergeProfile(p, AI_PRESETS[spec.base] || null), spec), spec);
  return p;
}

Object.assign(ENG, { AI_BASE, AI_PROFILES, aiProfile, AI_SLIDERS,AI_TIERS, TIER_PROFILES, tierOf, tierProfile });
})(typeof window !== 'undefined' ? window : globalThis);
