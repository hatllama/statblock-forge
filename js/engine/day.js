/* TACTICAL ENGINE, the last file: a whole adventuring day (file list and how the parts share names: js/engine/base.js).
   expandTeam, pre-fight buffs (morningCasts), runDay, monteCarlo, summarize, the War Table's previews, and the
   public TacEngine object. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { makeRng, parseDice, rollDice, avgDice, rollDiceFx, avgDiceFx, finalizeAction, inferRange, damageMultFor, casterKind, recoverSlots, makeUnit, freqKind, resetFightState, Sim, areaSpec, areaCells, inArea, AI_BASE, AI_PROFILES, aiProfile, AI_SLIDERS, AI_TIERS, TIER_PROFILES, tierOf, tierProfile, hitP, castCopy, deathOdds, TRAITS_VERSION, TRAIT_WHEN, TRAIT_IF, TRAIT_DO, validateTraits, compileTraits, traitAiWords, summonTemplate, spellStats, commandAction, hitDiceOf, longRestUses, upBuffed, undrain } = ENG;

/* ---------------- a whole adventuring day ---------------- */
/* The most creatures one side of a fight holds (the sum of the counts of one list). A fight's cost grows faster than
   the count (200 goblins took 13 s, 2000 never finished), so a typo in a count box froze the page; the Forge keeps
   the counts under it and says so, and this is the backstop for a file or a caller that did not: later entries lose
   what does not fit. No shipped day, fixture or class roster comes near it. */
const MAX_SIDE = 60;
function expandTeam(list, team, isPC) {
  const out = [];
  let room = MAX_SIDE;
  (list || []).forEach(t => { const n = Math.min(room, Math.max(1, t.count || 1)); room -= n; for (let i = 0; i < n; i++) out.push(makeUnit(t, team, i, n, isPC)); });
  return out;
}

/* Pre-fight buffs (two switches, default on: opts.mageArmor for Mage Armor alone, opts.prefightBuffs for all the
   others; neither touches the other): hours-long, non-concentration buffs
   (8 hours or more) are cast once, at the start of the simulated day, before the first fight; shorter ones are cast before
   each fight (SHORT_SPELLS, shortCasts). Concentration spells are out (casting one pre-fight would block the caster's
   concentration in the fight).
   Party only: monsters never do this (their statblock already assumes preparation). A spell joins by carrying
   ext.prefight (ext.aid for Aid) and an entry in PREFIGHT_SPELLS; the spell is inert in a fight (see usable).
   Each caster ranks what it has by expected HP saved over the day per slot level spent, and spends at most
   PREFIGHT.share (opts.morningShare) of its slot levels (levels x slots, summed) on the lot, each spell at most once, the lowest
   slot that works, a real slot (pacing and later fights see it spent). With no slot or no eligible target it does not cast.
   Effects that last the day sit on the unit: Aid is `aided` (never cleared), Death Ward is `deathWard` (cleared when it
   fires, see damage), and buffs (Mage Armor) go in `dayBuffs`, re-applied by runDay through addBuff after each fight's
   resetFightState. Returns log notes for runEncounter. */
const PREFIGHT = {
  share: 0.25,      // morningShare: part of a caster's slot levels that may go to pre-fight buffs
  intake: 0.5,      // part of its max HP a creature takes in a fight, before armor and luck
  hitP: 0.65,       // typical enemy chance to hit it; one point of AC removes 5% of the rolls, 0.05 / hitP of the damage
  downP: 0.1,       // chance, per fight, it drops to 0 HP
  downCost: 0.6,    // an avoided drop to 0 is worth this part of its max HP (turns lost, risk of dying)
  minGain: 8,       // HP saved per slot level that lets a caster's FIRST morning cast go past the share (about a slot level's price in a fight,
                    // AI_BASE.pacing.slot): a small pool of high slots (a warlock's 2 x 3rd = budget 1) would otherwise never cast at all
  // the last spells (docs/ai-v2.md "The last spells")
  disCut: 0.35,     // Foresight: the part of the hits it takes that Disadvantage turns away
  advGain: 0.25,    // Foresight: the part of its own damage Advantage adds, counted as HP saved (a shorter fight)
  advRounds: 3,     // rounds a fight lasts, for the damage terms
  feastCond: 0.05,  // Heroes' Feast: poison resistance and the two immunities, as a part of max HP
  blank: 0.03,      // Mind Blank: immunity to psychic damage and Charmed, as a part of max HP per fight
  summon: 0.5,      // a companion cast before the day (ext.daySummon): this part of (its HP + its damage over the day's fights)
  summonRounds: 3,
  // short buffs (docs/ai-v2.md "Short buffs"), per fight
  mirrorCut: 0.35,  // Mirror Image: the part of the hits it takes that the images soak
  favorHits: 1.5,   // Divine Favor: hits a round that carry its die
  retalHits: 2      // Fire Shield, Armor of Agathys: melee hits a fight that trigger the damage back
};
const unarmoredAC = o => { const x = (o.tpl && o.tpl.ext) || {}; return x.unarmored ? 13 + (+x.dexMod || 0) : 0; };
const aidAmount = (a, k) => Math.round(avgDice(a.amount) + (k > 0 ? k * avgDice(a._spell.upcast) : 0));
/* per spell: min slot level (rules) · ok(target) eligibility · gain(target, action, upcast steps, fights) in HP saved over the day · apply(sim, caster, action, target, upcast steps) -> log text */
const PREFIGHT_SPELLS = {
  aid:        { min: 2,    // +amt max HP and HP: amt HP, once
                ok: o => !o.aided,
                gain: (o, a, k) => aidAmount(a, k),
                apply: (sim, c, a, o, k) => { const amt = aidAmount(a, k); o.aided = amt; o.maxHp += amt; o.hp += amt; return '+' + amt + ' max HP'; } },     // aided: the HP it gave, taken back at a long rest (dayEnds)
  mageArmor:  { min: 1,    // AC 13 + Dex (unarmored only): (AC gained x 5% / hitP) of the HP it takes in the day, intake x max HP x fights
                ok: o => unarmoredAC(o) > o.baseAC && !(o.dayBuffs || []).some(d => d.kind === 'mageArmor'),
                gain: (o, a, k, f) => (unarmoredAC(o) - o.baseAC) * 0.05 / PREFIGHT.hitP * PREFIGHT.intake * o.maxHp * f,
                apply: (sim, c, a, o) => {
                  const ac = unarmoredAC(o), d = { kind: 'mageArmor', src: c.uid, action: { id: a.id, name: a.name, ext: {} }, data: { duration: 'entire encounter', ac: ac - o.baseAC } };
                  (o.dayBuffs = o.dayBuffs || []).push(d); sim.addBuff(o, { uid: d.src }, d.action, d.data); return 'AC ' + ac; } },
  deathWard:  { min: 4,    // the first drop to 0 HP leaves it at 1 HP: chance of dropping over the day (downP per fight) x downCost x max HP
                ok: o => !o.deathWard && !o.wardSpent,
                gain: (o, a, k, f) => Math.min(1, PREFIGHT.downP * f) * PREFIGHT.downCost * o.maxHp,
                apply: (sim, c, a, o) => { o.deathWard = true; o.wardSpent = true; return 'warded (1 HP instead of 0, once)'; } },
  // the last spells (docs/ai-v2.md "The last spells"): day buffs, re-applied after each fight like Mage Armor
  foresight:  { min: 9,    // Advantage on its attacks and saves, Disadvantage on attacks against it
                ok: o => !dayHas(o, 'foresight'),
                gain: (o, a, k, f) => (PREFIGHT.intake * o.maxHp * PREFIGHT.disCut + (o.dpr || 0) * PREFIGHT.advRounds * PREFIGHT.advGain) * f,
                apply: (sim, c, a, o) => dayBuff(sim, c, a, o, 'foresight', { duration: 'entire encounter', condition: 'Saves with Advantage' }, { also: ['Attacks with Advantage', 'Is attacked with Disadvantage'] }, 'Advantage on attacks and saves, attacked with Disadvantage') },
  feast:      { min: 6,    // up to twelve: +2d10 max HP and HP, poison resistance, immune to Frightened and Poisoned
                ok: o => !o.feast,
                gain: (o, a, k, f) => avgDice('2d10') + PREFIGHT.feastCond * o.maxHp * f,
                apply: (sim, c, a, o) => {
                  const amt = Math.max(2, Math.floor(rollDice('2d10', sim.R, false)));
                  o.feast = amt; o.maxHp += amt; o.hp += amt;
                  dayBuff(sim, c, a, o, 'feast', { duration: 'entire encounter' }, { resist: ['poison'], condImm: ['frightened', 'poisoned'] });
                  return '+' + amt + ' max HP, poison resistance, no fear or poison'; } },
  blank:      { min: 8,    // immune to Psychic damage and Charmed
                ok: o => !dayHas(o, 'blank'),
                gain: (o, a, k, f) => PREFIGHT.blank * o.maxHp * f,
                apply: (sim, c, a, o) => dayBuff(sim, c, a, o, 'blank', { duration: 'entire encounter' }, { dmgImmune: ['psychic'], condImm: ['charmed'] }, 'immune to psychic damage and Charmed') },
  summon:     { min: 1, self: true,   // companions for the day (ext.daySummon): PREFIGHT.summon x (their HP + their damage a round x summonRounds x fights)
                ok: o => true,
                gain: (o, a, k, f, L) => {
                  if (a.ext.daySummon.copy && o.simMade) return 0;                  // one Simulacrum a run
                  const p = petStats(o, a);
                  return PREFIGHT.summon * summonCount(a, L) * (p.hp + p.dpr * PREFIGHT.summonRounds * f); },
                apply: (sim, c, a, o, k, L) => {
                  const D = daySummonDef(c, a), n = summonCount(a, L), pets = sim.dayPets || (sim.dayPets = []), made = [];
                  for (let i = 0; i < n; i++) {
                    const p = makePet(c, D, 'day' + a.id, 'd' + (c.petN = (c.petN || 0) + 1));
                    p.summon.day = D.copy ? 'run' : 'day';
                    pets.push(p); made.push(p);
                  }
                  if (D.copy) c.simMade = true;
                  if (made[0].summon.command === 'bonus') {                          // one bonus action commands them all (Animate Dead, Create Undead)
                    const cmd = commandAction(made[0]);
                    cmd.name = 'Command ' + made[0].name + (n > 1 ? ' (' + n + ')' : ''); cmd.ext.group = made.map(p => p.uid);
                    c.actions.push(cmd);
                  }
                  return 'makes ' + (n > 1 ? n + ' × ' : '') + made[0].name; } }
};
/* companions cast before the day (ext.daySummon, docs/ai-v2.md "The last spells"): { creature, count, up (more per slot level above the
   spell's), ritual (no slot), noSlot (cast before the run), copy (Simulacrum: the caster at half its HP, once a run), command, idle, turn } */
function summonCount(a, L) { const D = a.ext.daySummon; return Math.max(1, (+D.count || 1) + (+D.up || 0) * Math.max(0, (L || 0) - ((a._spell && a._spell.level) || 0))); }
function daySummonDef(c, a) {
  const D = a.ext.daySummon;
  if (!D.copy) return D;
  const t = JSON.parse(JSON.stringify(c.tpl));
  t.name = D.name || c.name + "'s simulacrum"; t.type = 'construct'; t.count = 1; t.hp = Math.max(1, Math.floor((+c.tpl.hp || c.maxHp) / 2));
  t.ext = Object.assign({}, t.ext); delete t.ext.companion; delete t.ext.hitDice;
  return Object.assign({}, D, { name: t.name, creature: t });
}
function petStats(c, a) { const o = makeUnit(summonTemplate(daySummonDef(c, a), 0, 0, c, 'try'), c.team, 0, 1, false); return { hp: o.maxHp, dpr: o.dpr || 0 }; }
function dayHas(o, kind) { return (o.dayBuffs || []).some(d => d.kind === kind); }
/* a buff that lasts the day: kept in dayBuffs (runDay puts it back after each fight's reset) and applied now */
function dayBuff(sim, c, a, o, kind, data, ext, text) {
  const d = { kind, src: c.uid, action: { id: a.id, name: a.name, ext: Object.assign({}, ext) }, data };
  (o.dayBuffs = o.dayBuffs || []).push(d);
  sim.addBuff(o, { uid: d.src }, d.action, d.data);
  return text || '';
}
function prefightKind(a) { return a.ext && (a.ext.aid ? 'aid' : a.ext.prefight); }
function morningCasts(party, sim, opts) {
  const notes = [];
  const share = opts && typeof opts.morningShare === 'number' ? opts.morningShare : PREFIGHT.share;
  const on = kind => (kind === 'mageArmor' ? !(opts && opts.mageArmor === false) : !(opts && opts.prefightBuffs === false));
  for (const u of party) {
    if (u.dead) continue;
    const done = {};
    let budget = u.slots ? Math.floor(share * u.slotsMax.reduce((t, n, i) => t + n * (i + 1), 0) + 1e-9) : 0;
    const fights = Math.max(1, sim.leftFor(u));
    for (;;) {
      let best = null;
      for (const a of u.actions) {
        const kind = prefightKind(a), spec = kind && PREFIGHT_SPELLS[kind];
        if (!spec || done[a.id] || !on(kind)) continue;
        let L = 0;
        const free = a.ext.atWill || (a.ext.daySummon && (a.ext.daySummon.ritual || a.ext.daySummon.noSlot));     // Armor of Shadows; Find Familiar as a ritual; Simulacrum before the run
        if (a._spell && a._spell.level && !free) {
          for (let l = Math.max(a._spell.level, spec.min); l <= 9; l++) if (u.slots && u.slots[l - 1] > 0) { L = l; break; }
          if (!L || (L > budget && (notes.some(n => n.uid === u.uid) || !(share > 0)))) continue;     // past the share: only a first cast, and only if it clears minGain (below)
        }
        const k = L && a._spell.upcast ? L - a._spell.level : 0;
        const n = (a.targets || 1) + (a._spell && a._spell.upcastTargets ? a._spell.upcastTargets * k : 0);
        const ts = party.filter(o => !o.dead && (!spec.self || o === u) && spec.ok(o)).map(o => ({ o, g: spec.gain(o, a, k, fights, L) })).filter(x => x.g > 0)
          .sort((x, y) => y.g - x.g || x.o.maxHp - y.o.maxHp).slice(0, n);
        if (!ts.length) continue;
        const v = ts.reduce((t, x) => t + x.g, 0) / Math.max(1, L);
        if (L > budget && v < PREFIGHT.minGain) continue;
        if (!best || v > best.v) best = { a, spec, L, k, ts, v };
      }
      if (!best) break;
      const text = best.ts.map(x => x.o.name).join(', ') + ' ' + best.spec.apply(sim, u, best.a, best.ts[0].o, best.k, best.L);
      for (let i = 1; i < best.ts.length; i++) best.spec.apply(sim, u, best.a, best.ts[i].o, best.k, best.L);
      if (best.L) { u.slots[best.L - 1]--; budget = Math.max(0, budget - best.L); }
      done[best.a.id] = true;
      notes.push({ uid: u.uid, text: `${u.name} cast ${best.a.name} this morning: ${text}` });
    }
  }
  return notes;
}
/* Short buffs (docs/ai-v2.md "Short buffs"): by spell name. lasts 'fight' (1 to 10 minutes: cast before every fight) or
   'rest' (1 hour: one cast covers the fights up to the next rest). gain(target, cast action, slot level) is HP over one fight */
const retalOf = (a, L) => { const r = a.ext && a.ext.retaliate; return r ? r.dmg * (r.perLevel ? Math.max(1, L) : 1) : 0; };
const SHORT_SPELLS = {
  'mirror image':     { lasts: 'fight', gain: o => PREFIGHT.mirrorCut * PREFIGHT.intake * o.maxHp },
  'divine favor':     { lasts: 'fight', gain: (o, a) => avgDice((a.buff && a.buff.damage) || 0) * PREFIGHT.favorHits * PREFIGHT.advRounds },
  'fire shield':      { lasts: 'fight', gain: (o, a, L) => PREFIGHT.retalHits * retalOf(a, L) },
  'armor of agathys': { lasts: 'rest',  gain: (o, a, L) => { const t = avgDice(a.amount) - (o.temp || 0); return t > 0 ? t + PREFIGHT.retalHits * retalOf(a, L) : 0; } },
  'barkskin':         { lasts: 'rest',  gain: o => Math.max(0, ((o.baseAC < 17 ? 17 : o.baseAC) - o.baseAC)) * 0.05 / PREFIGHT.hitP * PREFIGHT.intake * o.maxHp },
  'magic weapon':     { lasts: 'rest',  gain: (o, a, L) => { const b = upBuffed(a, L) || {}; return (0.05 * (+b.toHit || 0) * (o.dpr || 0) + (+b.damage || 0)) * PREFIGHT.advRounds; } }
};
const shortKind = a => (a._spell && a._spell.level && !a._spell.conc && SHORT_SPELLS[String(a.name).toLowerCase()]) || null;
/* put one short buff on o, as cast (the action scaled to its slot) */
function shortApply(sim, c, o, a, L) {
  if (a.type === 'heal') {          // temporary hit points and, with them, the damage back (Armor of Agathys, Fire Shield)
    const hx = a.ext || {};
    sim.heal(c, o, rollDice(a.amount, sim.R, false), true, true);
    sim.addBuff(o, c, a, Object.assign({ duration: 'entire encounter' }, hx.tempBuff || {}), { whileTemp: true, retaliate: retalOf(a, L), retaliateType: hx.retaliate && hx.retaliate.type });
  } else sim.addBuff(o, c, a, upBuffed(a, L));
}
/* before a fight: the hour-long buffs still running go back on (the fight's reset dropped them), then each caster casts
   the short spells that are not up. A real slot each time; with none left there is no buff. Returns log notes */
function shortCasts(party, sim) {
  const notes = [];
  for (const o of party) {
    if (o.dead) continue;
    o.restBuffs = (o.restBuffs || []).filter(r => !r.temp || o.temp > 0);          // Armor of Agathys ends with its temporary HP
    for (const r of o.restBuffs) sim.addBuff(o, { uid: r.src }, r.action, r.data, r.extra);
  }
  const has = (o, a) => o.buffs.some(b => b.name === a.name);
  for (const u of party) {
    if (u.dead || !(u.hp > 0) || !u.slots) continue;
    const done = {};
    for (;;) {
      let best = null;
      for (const a of u.actions) {
        const spec = shortKind(a);
        if (!spec || done[a.id]) continue;
        let L = a._spell.level;
        while (L <= 9 && !(u.slots[L - 1] > 0)) L++;
        if (L > 9) continue;
        let base = a._spell.level;                                        // the level it normally costs this caster (a warlock's Pact level)
        while (base < L && !(u.slotsMax[base - 1] > 0)) base++;
        const cast = castCopy(a, L);
        const ts = party.filter(o => !o.dead && o.hp > 0 && (a.target !== 'self' || o === u) && !has(o, a)).map(o => ({ o, g: spec.gain(o, cast, L) })).filter(x => x.g > 0)
          .sort((x, y) => y.g - x.g).slice(0, a.targets || 1);
        if (!ts.length) continue;
        const v = ts.reduce((t, x) => t + x.g, 0) / L;
        if (L > base && v < PREFIGHT.minGain) continue;                    // a dearer slot has to be worth its price
        if (!best || v > best.v) best = { a, cast, spec, L, ts, v };
      }
      if (!best) break;
      for (const x of best.ts) {
        shortApply(sim, u, x.o, best.cast, best.L);
        if (best.spec.lasts === 'rest') {
          const b = x.o.buffs.find(y => y.id === best.cast.id && y.src === u.uid);
          if (b) x.o.restBuffs.push({ src: u.uid, action: best.cast, data: b.data, temp: best.cast.type === 'heal', extra: b.whileTemp ? { whileTemp: true, retaliate: b.retaliate, retaliateType: b.retaliateType } : undefined });
        }
      }
      u.slots[best.L - 1]--;
      done[best.a.id] = true;
      notes.push({ uid: u.uid, text: `${u.name} cast ${best.a.name} before the fight (a level ${best.L} slot): ${best.ts.map(x => x.o.name).join(', ')}` });
    }
  }
  return notes;
}
/* a rest is an hour or more: the hour-long buffs have run out */
function endRestBuffs(party) { for (const u of party) u.restBuffs = []; }
/* a short rest's healing. Rules 'full' (and a creature with no Hit Dice: a monster as a player, a class the table does not know): back to full HP,
   as before. Otherwise (2024) it spends Hit Dice one at a time (a roll of the die plus its Con modifier, 0 at the least) until it is at full HP
   or out of dice, so it spends the fewest it can. Returns the log line for the next fight's start, or null when nothing was spent.
   A long rest (all HP, half the dice back, at least 1) has no place in a one-day run: every day starts with all of them. */
/* what a creature gives its party at the start of the day and after each rest (docs/ai-v2.md "2024 coverage"): Inspiring Leader's temporary hit
   points to up to six of them, Musician's Heroic Inspiration (a luck point) to as many as its proficiency bonus who have none */
/* Portent: its d20s are rolled as each day starts */
/* the day's own dice, after each long rest: Portent's d20s; Cosmic Omen's die, even Weal, odd Woe (docs/ai-v2.md "Phase 13b as built") */
function portentDay(party, sim) {
  for (const u of party) {
    if (u.portent) u.portentDice = Array.from({ length: u.portent }, () => sim.R.d(20));
    if (u.omenOn) u.omen = sim.R.d(6) % 2 === 0 ? 'weal' : 'woe';
  }
}
function inspire(party) {
  const live = party.filter(u => !u.dead);
  for (const u of live) {
    if (u.inspire) live.slice(0, 6).forEach(t => { if (u.inspire > (t.temp || 0)) { t.temp = u.inspire; t.tempTimed = false; } });
    if (u.vigor && u.vigor > (u.temp || 0)) { u.temp = u.vigor; u.tempTimed = false; }       // temporary hit points of its own (Fiendish Vigor, Celestial Resilience, Tireless)
    if (u.musician) live.filter(t => !(t.uses.get('__luck') > 0)).slice(0, u.musician).forEach(t => { t.luckMax = Math.max(t.luckMax || 0, 1); t.uses.set('__luck', 1); });
  }
}
/* temporary hit points over a short rest (2024: they last until used or a long rest unless their source says otherwise): a timed source (Armor of
   Agathys, Heroism: `tempTimed`) has ended by now, anything else stays. A dead creature keeps none. Long rests zero them (longRestAll). */
function restTemp(u) {
  if (u.dead || u.tempTimed || !(u.temp > 0)) { u.temp = 0; u.tempTimed = false; }
}
function shortRestHp(u, sim, song) {
  if (u.curse && u.curse.noHeal) return { uid: u.uid, text: `${u.name} is cursed and regains no hit points over the rest` };      // Rotting Fist
  if (!u.hd || sim.rules.rest === 'full') { u.hp = u.maxHp; return null; }
  const hd = u.hd, from = Math.max(0, u.hp), used = {};
  let hp = from, spent = 0;
  while (hp < u.maxHp && hd.left > 0) {
    const p = hd.pool ? hd.pool.find(q => q.left > 0) : null, die = p ? p.die : hd.die;     // a multiclass pool: the largest die left first ("Rules backlog, group 2", 3)
    if (hd.pool && !p) break;
    hp = Math.min(u.maxHp, hp + Math.max(0, sim.R.d(die) + hd.con)); hd.left--; spent++;
    if (p) p.left--;
    used[die] = (used[die] || 0) + 1;
    if (spent === 1 && song) hp = Math.min(u.maxHp, hp + sim.R.d(song));     // Song of Rest (2014 Bard): one extra die for a creature that spends any Hit Dice (Phase 14)
  }
  u.hp = hp;
  const dice = hd.pool ? Object.keys(used).sort((p, q) => q - p).map(d => `${used[d]}d${d}`).join(' + ') : `d${hd.die}`;
  return spent ? { uid: u.uid, text: `${u.name} rests: ${spent} Hit ${spent > 1 ? 'Dice' : 'Die'} (${dice}${spent && song ? `, Song of Rest d${song}` : ''}) for +${hp - from} HP, ${hd.left}/${hd.max} left` } : null;
}
/* n spent Hit Dice back (a long rest): a multiclass pool gets its largest dice back first ("Rules backlog, group 2", 3) */
function hdBack(hd, n) {
  hd.left = Math.min(hd.max, hd.left + n);
  if (!hd.pool) return;
  let k = n;
  for (const p of hd.pool) { const g = Math.min(k, p.max - p.left); p.left += g; k -= g; }
}
/* Prayer of Healing (ext.restHeal, docs/ai-v2.md "Phase 12"): at a short rest, a caster with a free slot of its level heals up to five hurt
   creatures, when at least two are missing the average roll or more. A one-target spell (Regenerate, "The last spells") needs one */
function restHeals(party, sim) {
  const out = [];
  for (const u of party) {
    if (u.dead || !u.slots) continue;
    for (const a of u.actions) {
    if (!(a.ext && a.ext.restHeal)) continue;
    let L = (a._spell && a._spell.level) || 2;
    while (L <= 9 && !(u.slots[L - 1] > 0)) L++;
    const hurt = party.filter(p => !p.dead && !(p.curse && p.curse.noHeal) && p.maxHp - p.hp >= avgDice(a.amount)).sort((p, q) => (q.maxHp - q.hp) - (p.maxHp - p.hp)).slice(0, a.targets || 5);
    if (L > 9 || hurt.length < Math.min(2, a.targets || 5)) continue;
    u.slots[L - 1]--;
    for (const p of hurt) p.hp = Math.min(p.maxHp, p.hp + rollDice(a.amount, sim.R, false));
    out.push({ uid: u.uid, text: `${u.name} casts ${a.name} over the rest (a level ${L} slot) on ${hurt.map(p => p.name).join(', ')}` });
    }
  }
  return out;
}
/* a map saved in the day file (docs/ai-v2.md "Phase 14": { w, h, gapFt, cells, positions }) as a layout, when the caller gives none */
function mapLayout(m) {
  if (!m || typeof m !== 'object') return null;
  return { gapFt: typeof m.gapFt === 'number' ? m.gapFt : 30, positions: m.positions || {}, terrain: m.cells ? { cells: m.cells } : undefined };
}
/* Raising the dead at a rest (docs/ai-v2.md "Phase 14"): Raise Dead, Reincarnate, Resurrection, True Resurrection (ext.raise = { hp: 'one' | 'all',
   pen }) take an hour, so only at a rest. Each of the party's dead, the strongest first, is raised by a standing caster with a free slot of the
   spell's level, the cheapest spell that does it (the components are assumed). `before`: at a long rest, from the slots left before it */
function restRaises(party, sim, before) {
  const out = [];
  for (const t of party.filter(o => o.dead && !o.fled && !o.dust).sort((p, q) => (q.dpr || 0) - (p.dpr || 0))) {
    let best = null;
    for (const c of party) {
      if (c.dead || c === t || !(c.hp > 0) || !c.slots) continue;
      for (const a of c.actions) {
        if (!(a.ext && a.ext.raise && a._spell)) continue;
        let L = a._spell.level;
        while (L <= 9 && !(c.slots[L - 1] > 0)) L++;
        if (L <= 9 && (!best || L < best.L)) best = { c, a, L };
      }
    }
    if (!best) continue;
    const R = best.a.ext.raise;
    best.c.slots[best.L - 1]--;
    t.dead = false; t.hp = R.hp === 'all' ? t.maxHp : 1; t.deathS = 0; t.deathF = 0; t.stable = false; t.revived = (t.revived || 0) + 1;
    if (R.pen) t.raisePen = Math.max(t.raisePen || 0, +R.pen);
    out.push({ uid: best.c.uid, text: `${best.c.name} casts ${best.a.name}${before ? ' before the rest' : ''} (a level ${best.L} slot): ${t.name} is back from the dead with ${t.hp} HP${R.pen ? ', −' + R.pen + ' to D20 Tests' : ''}` });
  }
  return out;
}
/* a long rest (docs/ai-v2.md "Phase 14"): the living (at 1 HP or more, so the downed are set to 1 first) get all their HP, half their Hit Dice
   (at least 1), every slot and use; Exhaustion and the Raise Dead penalty go down by one; the day's spells (Aid, Mage Armor, Death Ward) end.
   The dead stay dead. Companions come back whole */
/* Magical Cunning (Warlock 2, once a long rest; docs/ai-v2.md "Phase 16", part 2): a minute's rite before a fight gives back half the Pact slots
   (rounded up), when that many are spent or it is the day's last fight. A morning note, or null */
function magicalCunning(u, sim) {
  if (!u.magicalCunning || u.dead || u.cunningUsed || !u.slots || u.slotReset !== 'sr') return null;
  const spent = u.slotsMax.reduce((s, n, i) => s + n - u.slots[i], 0), half = Math.ceil(u.slotsMax.reduce((s, n) => s + n, 0) / 2);
  if (!spent || (spent < half && sim.encountersLeft > 0)) return null;
  let back = Math.min(half, spent);
  for (let i = u.slots.length - 1; i >= 0 && back > 0; i--) while (back > 0 && u.slots[i] < u.slotsMax[i]) { u.slots[i]++; back--; }
  u.cunningUsed = true;
  return { uid: u.uid, text: `${u.name} uses Magical Cunning: ${Math.min(half, spent)} Pact slot${Math.min(half, spent) > 1 ? 's' : ''} back` };
}
function longRestAll(party, pets, sim) {
  for (const u of party) {
    if (u.dead) continue;
    undrain(u, 2);                                                   // lowered ability scores (drainScore, core.js)
    if (u.aided) { u.maxHp -= +u.aided || 0; u.aided = 0; }
    if (u.feast) { u.maxHp -= +u.feast || 0; u.feast = 0; }          // Heroes' Feast's 24 hours
    u.dayBuffs = []; u.deathWard = false; u.wardSpent = false;
    // cursed (Rotting Fist): its Hit Point maximum drops each 24 hours (at 0 it dies), it regains none, and the Mummy Lord's gets nothing from the rest
    if (u.curse) {
      if (u.curse.hpMaxDaily) { u.maxHp -= rollDice(u.curse.hpMaxDaily, sim.R, false); if (u.hp > u.maxHp) u.hp = Math.max(0, u.maxHp); }
      if (u.maxHp <= 0) { u.maxHp = 0; u.hp = 0; u.dead = true; u.dust = true; continue; }
      u.temp = 0; u.tempTimed = false;
      if (u.curse.noLongRest) continue;
    } else u.hp = u.maxHp;
    u.temp = 0; u.tempTimed = false;
    if (u.hd) hdBack(u.hd, Math.max(1, Math.floor(u.hd.max / 2)));
    longRestUses(u);
    if (u.exh) u.exh = Math.max(0, u.exh - 1);
    if (u.raisePen) u.raisePen = Math.max(0, u.raisePen - 1);
  }
  // the morning's summons (ext.daySummon): the day's undead and familiar go (cast again the next morning); a Simulacrum stays as it is (it never rests)
  const gone = pets.filter(o => o.summon && o.summon.day === 'day');
  if (gone.length) {
    for (const o of gone) pets.splice(pets.indexOf(o), 1);
    for (const u of party) u.actions = u.actions.filter(a => !(a.ext && a.ext.group && gone.some(o => a.ext.group.indexOf(o.uid) >= 0)));
  }
  for (const o of pets) {
    const own = party.find(u => u.uid === o.owner);
    if (!own || own.dead || (o.summon && o.summon.day === 'run')) continue;
    o.dead = false; o.onBoard = true; o.hp = o.maxHp; o.temp = 0; o.tempTimed = false;
    if (o.hd) hdBack(o.hd, o.hd.max);
    longRestUses(o); undrain(o, 2); o.hp = o.maxHp;
  }
}
/* a short rest (one hour; docs/ai-v2.md "Rests audit"): the dead raised, Prayer of Healing, Hit Dice spent, the per-rest uses and pools that come back,
   Warlock slots, Arcane Recovery. Returns the notes for the replay. Was inline in runDay until the rests audit; tests call it. */
function shortRestAll(party, pets, sim) {
  const restNotes = restRaises(party, sim, false);                  // Raise Dead takes an hour: a short rest is long enough
  party.concat(pets).forEach(u => { if (!u.dead) undrain(u, 1); });     // scores lowered until a short rest are back
  restHeals(party, sim).forEach(n => restNotes.push(n));         // Prayer of Healing, before anyone spends Hit Dice
  const song = party.reduce((m, u) => u.dead || !u.songOfRest ? m : Math.max(m, u.songOfRest), 0);     // a living bard with Song of Rest
  party.forEach(u => { if (!u.dead) { const note = shortRestHp(u, sim, song); if (note) restNotes.push(note); restTemp(u); u.uses.delete('__relentless');     // Relentless Rage: the DC goes back to 10 after a rest
    // srOnce: a gain that comes once between long rests (Sorcerous Restoration), `u.srOnce` holds the keys already used
    const once = key => { if (!u.srOnce) u.srOnce = new Set(); if (u.srOnce.has(key)) return false; u.srOnce.add(key); return true; };
    u.actions.concat(u.surges || []).forEach(a => { if (freqKind(a.freq) === 'sr') u.uses.set(a.id, a.freq.uses || 1); else if (a.freq && a.freq.srGain && (!a.freq.srOnce || ((u.uses.get(a.id) || 0) < (a.freq.uses || 1) && once(a.id)))) u.uses.set(a.id, Math.min(a.freq.uses || 1, (u.uses.get(a.id) || 0) + a.freq.srGain)); });
    if (u.resMax) for (const k in u.resMax) { const r = u.resMax[k]; if (r.reset === 'sr') u.uses.set('res:' + k, +r.uses || 0); else if (r.srGain && (!r.srOnce || ((u.uses.get('res:' + k) || 0) < (+r.uses || 0) && once('res:' + k)))) u.uses.set('res:' + k, Math.min(+r.uses || 0, (u.uses.get('res:' + k) || 0) + (+r.srGain))); }     // srGain: a long-rest pool that gets some back (Channel Divinity, docs/ai-v2.md "Phase 14")
    if (u.slots && u.slotReset === 'sr') u.slots = u.slotsMax.slice(); else if (u.slots && u.recovery && !u.recovery.anyBreak && !u.recoveryUsed) recoverSlots(u); } });
  pets.forEach(o => { if (!o.dead && o.hd) { const note = shortRestHp(o, sim, song); if (note) restNotes.push(note); } restTemp(o);
    if (!o.dead) o.actions.forEach(a => { if (freqKind(a.freq) === 'sr') o.uses.set(a.id, a.freq.uses || 1); }); });   // a companion with Hit Dice spends them; one without none; a per-short-rest use comes back
  inspire(party);
  return restNotes;
}
/* companions (ext.companion on a creature, docs/ai-v2.md "Summons and companions"): made once for the day, so their hit points carry from
   fight to fight; a 'bonus' companion gives its owner a "Command" bonus action */
function makeCompanions(list) {
  const out = [];
  for (const u of list) {
    const defs = u.tpl.ext && u.tpl.ext.companion ? [].concat(u.tpl.ext.companion) : [];
    defs.forEach((def, i) => {
      if (!def || !def.creature) return;
      const o = makePet(u, def, 'companion' + i, 'c' + i);
      if (o.summon.command === 'bonus') u.actions.push(commandAction(o));
      out.push(o);
    });
  }
  return out;
}
/* one companion of u from a companion record (def: { creature, command, idle, turn, level }); aid names its template, tag its uid */
function makePet(u, def, aid, tag) {
  const tpl = summonTemplate(def, +def.level || 0, +def.level || 0, u, aid);
  const o = makeUnit(tpl, u.team, 0, 1, false);
  o.uid = u.uid + '>' + tag; o.key = u.key + '>' + tag;
  o.owner = u.uid;
  o.summon = { by: u.uid, id: 'companion', conc: false, until: 1e9, command: def.command === 'bonus' ? 'bonus' : 'free', idle: def.idle === 'none' ? 'none' : 'dodge',
    turn: def.turn === 'roll' ? 'roll' : 'after', name: o.name, companion: true };
  o.hd = tpl.ext.hitDice ? hitDiceOf(tpl) : null;
  return o;
}
function runDay(day, opts) {
  opts = opts || {};
  const sim = new Sim(opts);
  const party = expandTeam(day.players, 'party', true);
  sim.shapeDay(party);                     // Wild Shape's uses and action under the table's rule (shape.js)
  const pets = makeCompanions(party);
  sim.dayPets = pets;                      // the morning's summons join them (ext.daySummon)
  const encs = (opts.only !== undefined) ? [day.encounters[opts.only]] : day.encounters;
  const real = e => !!(e && e.monsters && e.monsters.length);
  // a run of several days (docs/ai-v2.md "Phase 14"): an encounter with longRest starts a new day. Pacing looks as far as the next long rest
  const today = list => { const k = list.findIndex((e, i) => i > 0 && e.longRest); return k < 0 ? list : list.slice(0, k); };
  sim.encountersLeft = today(encs.filter(real)).length;   // the day's length, for leftFor
  sim.runLeft = encs.filter(real).length;
  sim.dayNo = 1;
  sim.morningNotes = morningCasts(party, sim, opts);
  portentDay(party, sim);
  inspire(party);
  const results = [];
  let lostDay = false, dayFights = 0;     // a lost fight ends the day
  encs.forEach((enc, ei) => {
    if (lostDay) return;
    const realIdx = opts.only !== undefined ? opts.only : ei;
    if (opts.until !== undefined && realIdx > opts.until) return;     // a replay of encounter `until`: the day keeps its length (encountersLeft), the later fights are not played
    if (!enc || !enc.monsters || !enc.monsters.length) return;
    if (!party.some(u => !u.dead)) return;
    if (enc.longRest && results.length) {
      const notes = restRaises(party, sim, true);                     // the dead raised before the rest, from a slot still left
      longRestAll(party, pets, sim);
      endRestBuffs(party);
      sim.dayNo++; dayFights = 0; sim.fightNo = undefined;
      sim.encountersLeft = today(encs.slice(ei).filter(real)).length;
      notes.push({ uid: party[0].uid, text: `A long rest: day ${sim.dayNo} begins` });
      restRaises(party, sim, false).forEach(n => notes.push(n));       // and after it, from the morning's slots
      morningCasts(party, sim, opts).forEach(n => notes.push(n));
      portentDay(party, sim);
      inspire(party);
      sim.morningNotes = (sim.morningNotes || []).concat(notes);
    } else if (enc.shortRest && results.length) {
      const restNotes = shortRestAll(party, pets, sim);
      endRestBuffs(party);
      if (restNotes.length) sim.morningNotes = (sim.morningNotes || []).concat(restNotes);
    }
    if (+enc.exhaustion > 0) {                                          // a forced march, a night without sleep: levels before the fight
      const n = Math.min(6, Math.floor(+enc.exhaustion)), ex = [];
      party.forEach(u => { if (u.dead || (u.condImmune && u.condImmune.indexOf('exhaustion') >= 0)) return; u.exh = (u.exh || 0) + n; ex.push(u.name); if (u.exh >= 6) { u.dead = true; u.hp = 0; } });
      if (ex.length) sim.morningNotes = (sim.morningNotes || []).concat([{ uid: party[0].uid, text: `${ex.join(', ')} gain${ex.length > 1 ? '' : 's'} ${n} level${n > 1 ? 's' : ''} of exhaustion before the fight` }]);
      if (!party.some(u => !u.dead)) return;
    }
    party.forEach(u => { if (!u.dead && u.hp <= 0) u.hp = 1; resetFightState(u); (u.dayBuffs || []).forEach(d => sim.addBuff(u, { uid: d.src }, d.action, d.data)); });
    pets.forEach(o => { if (!o.dead) resetFightState(o); });
    const foes = expandTeam(enc.monsters, 'foes', false);
    sim.events = [];
    const layout = (opts.layouts && opts.layouts[realIdx]) || opts.layout || mapLayout(enc.map) || {};
    const after = encs.slice(ei + 1).filter(real), longAt = after.findIndex(e => e.longRest), later = longAt < 0 ? after : after.slice(0, longAt);
    sim.encountersLeft = later.length;                             // fights still to come before the next long rest
    sim.runLeft = after.length;                                    // and in the whole run
    if (results.length) party.forEach(u => { if (!u.dead && u.slots && u.recovery && u.recovery.anyBreak && !u.recoveryUsed && u.slots.some((n, i) => n < u.slotsMax[i])) recoverSlots(u); });
    const cunning = party.map(u => magicalCunning(u, sim)).filter(Boolean);
    if (cunning.length) sim.morningNotes = (sim.morningNotes || []).concat(cunning);
    sim.restBeforeNext = !!(after[0] && (after[0].shortRest || after[0].longRest));
    const restAt = later.findIndex(e => e.shortRest);
    sim.fightsBeforeRest = restAt < 0 ? later.length : restAt;     // fights after this one that short-rest pools must last
    sim.fightNo = dayFights++;                                     // the fight's number today; fightSeq in the whole run
    sim.fightSeq = results.length;
    if (opts.prefightBuffs !== false) {          // after the fight's slot recoveries, so a slot just back can pay
      const casts = shortCasts(party, sim);
      if (casts.length) sim.morningNotes = (sim.morningNotes || []).concat(casts);
    }
    const r = sim.runEncounter(pets.length ? party.concat(pets.filter(o => !o.dead)) : party, foes, enc, layout);
    sim.learnFight();
    results.push({
      index: realIdx, won: r.won, rounds: r.rounds, day: sim.dayNo,
      events: sim.record ? sim.events : null,
      party: party.map(u => ({ uid: u.uid, name: u.name, hp: u.hp, maxHp: u.maxHp, dead: !!u.dead, down: !u.dead && u.hp <= 0, everDowned: u.everDowned, downs: u.downs, dealt: u.dmgDealt, taken: u.dmgTaken, healed: u.healed, revived: u.revived || 0 })),
      foes: foes.map(u => ({ uid: u.uid, name: u.name, hp: u.hp, maxHp: u.maxHp, dead: !!u.dead, fled: u.fled || undefined, dealt: u.dmgDealt, taken: u.dmgTaken })),
      // maxHp as the fight started (a frame's state carries maxHp when it rose since, see unitState), so frame 0 is not drawn against an Aid cast later in the fight
      units: sim.record ? sim.units.map(u => Object.assign({ uid: u.uid, key: u.key, name: u.name, team: u.team, isPC: u.isPC, maxHp: u.maxHp0 !== undefined ? u.maxHp0 : u.maxHp, size: u.size, init: u.init, auras: aurasOf(u), areas: areasOf(u), sheet: sheetOf(u) },
        u.owner ? { owner: u.owner } : null)) : null,
      // companions (docs/ai-v2.md "Summons and companions"): how each ended the fight; never counted with the party
      companions: pets.length ? pets.map(o => ({ uid: o.uid, name: o.name, owner: o.owner, hp: o.hp, maxHp: o.maxHp, dead: !!o.dead, dealt: o.dmgDealt, taken: o.dmgTaken })) : undefined,
    });
    if (!r.won) lostDay = true;
  });
  if (opts._keep) results._sim = sim;      // tests look at what each side learned
  return results;
}

/* Run many days, collect odds. Returns summary + seeds so any run can be replayed. */
function monteCarlo(day, opts, n, baseSeed) {
  const runs = [];
  for (let i = 0; i < n; i++) {
    const seed = (baseSeed + i * 7919) >>> 0;
    const res = runDay(day, Object.assign({}, opts, { seed, record: false }));
    runs.push({ seed, res });
  }
  return summarize(day, runs, opts);
}
function summarize(day, runs, opts) {
  const encs = [];
  const pcNames = (day.players || []).flatMap(t => Array.from({ length: Math.max(1, t.count || 1) }, (_, i) => ({ uid: 'party:' + t.id + ':' + i, name: (t.count || 1) > 1 ? t.name + ' ' + (i + 1) : t.name })));
  const pcStats = {};
  pcNames.forEach(p => pcStats[p.uid] = { name: p.name, deaths: 0, downed: 0, dealt: 0, taken: 0 });
  let tpk = 0, anyDeath = 0, cleared = 0;
  const realEncs = (day.encounters || []).map((e, i) => ({ e, i })).filter(x => x.e.monsters && x.e.monsters.length);
  realEncs.forEach(() => encs.push({ fought: 0, won: 0, rounds: [], hpPct: [], deaths: 0, downs: 0, anyDeath: 0, anyDown: 0, pcs: {} }));
  const maxHp = pcNames.length ? (day.players || []).reduce((t, p) => t + p.hp * Math.max(1, p.count || 1), 0) : 1;
  const runSummaries = runs.map(({ seed, res }) => {
    let died = false;
    const encHp = {}, encDied = {};      // encDied: a party member died in that encounter ("Watch one where a PC dies")
    res.forEach((r, k) => {
      const E = encs[realEncs.findIndex(x => x.i === r.index)];
      if (!E) return;
      E.fought++; if (r.won) E.won++;
      E.rounds.push(r.rounds);
      const hp = r.party.reduce((t, p) => t + Math.max(0, p.hp), 0);
      E.hpPct.push(Math.min(1, hp / Math.max(maxHp, r.party.reduce((t, p) => t + p.maxHp, 0))));
      E.deaths += r.party.filter(p => p.dead).length;
      E.downs += r.party.reduce((t, p) => t + p.downs, 0);
      const wasAlive = k === 0 ? null : new Set(res[k - 1].party.filter(p => !p.dead).map(p => p.uid));
      encDied[r.index] = r.party.some(p => p.dead && (!wasAlive || wasAlive.has(p.uid)));
      if (encDied[r.index]) E.anyDeath++;
      if (r.party.some(p => p.everDowned)) E.anyDown++;
      r.party.forEach(p => {
        const s = E.pcs[p.uid] || (E.pcs[p.uid] = { name: p.name, died: 0, downed: 0, dealt: 0, taken: 0 });
        if (p.dead && (!wasAlive || wasAlive.has(p.uid))) s.died++;
        if (p.everDowned) s.downed++;
        s.dealt += p.dealt; s.taken += p.taken;
      });
      encHp[r.index] = hp / maxHp;
    });
    const last = res[res.length - 1];
    const finalParty = last ? last.party : [];
    finalParty.forEach(p => { const s = pcStats[p.uid]; if (!s) return; if (p.dead) { s.deaths++; died = true; } });
    res.forEach(r => r.party.forEach(p => { const s = pcStats[p.uid]; if (!s) return; s.dealt += p.dealt; s.taken += p.taken; }));
    // ever downed across the day
    const downedSet = new Set(); res.forEach(r => r.party.forEach(p => { if (p.everDowned) downedSet.add(p.uid); }));
    downedSet.forEach(uid => pcStats[uid] && pcStats[uid].downed++);
    const lost = res.some(r => !r.won);
    if (lost) tpk++;
    if (died) anyDeath++;
    if (!lost && res.length === realEncs.length) cleared++;
    const hpEnd = finalParty.reduce((t, p) => t + Math.max(0, p.hp), 0) / maxHp;
    return { seed, encHp, encDied, encWon: Object.fromEntries(res.map(r => [r.index, r.won])), lost, died, hpEnd, rounds: res.reduce((t, r) => t + r.rounds, 0), deaths: finalParty.filter(p => p.dead).length };
  });
  const N = runs.length;
  const pct = (arr, q) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]; };
  return {
    n: N, cleared: cleared / N, partyLost: tpk / N, anyDeath: anyDeath / N,
    encounters: encs.map((E, k) => ({
      index: realEncs[k].i, fought: E.fought, winRate: E.fought ? E.won / E.fought : 0,
      roundsMedian: pct(E.rounds, 0.5), hpMedian: pct(E.hpPct, 0.5), hpP10: pct(E.hpPct, 0.1), hpP90: pct(E.hpPct, 0.9),
      deathsPerFight: E.fought ? E.deaths / E.fought : 0, downsPerFight: E.fought ? E.downs / E.fought : 0,
      anyDeath: E.fought ? E.anyDeath / E.fought : 0, anyDown: E.fought ? E.anyDown / E.fought : 0,
      pcs: Object.values(E.pcs).map(s => ({ name: s.name, died: s.died / E.fought, downed: s.downed / E.fought, dealt: s.dealt / E.fought, taken: s.taken / E.fought })),
      hpHist: hist(E.hpPct),
    })),
    pcs: Object.values(pcStats).map(s => ({ name: s.name, death: s.deaths / N, downed: s.downed / N, dealt: s.dealt / N, taken: s.taken / N })),
    runs: runSummaries,
  };
}
function hist(vals) {
  const b = new Array(10).fill(0);
  vals.forEach(v => b[Math.min(9, Math.max(0, Math.floor(v * 10 - 1e-9)))]++);
  if (vals.length) b[0] += 0;
  return b;
}

/* Describe how each action's range was decided (for the setup panel) */
function describeRanges(day) {
  const out = [];
  const add = (c, team) => (c.actions || []).map(finalizeAction).filter(Boolean).forEach(a => {
    const r = inferRange(a);
    out.push({ creature: c.name, team, action: a.name, slot: a.actionSlot, range: r.range, inferred: r.inferred, id: a.id, creatureId: c.id });
  });
  (day.players || []).forEach(p => add(p, 'party'));
  (day.encounters || []).forEach(e => (e.monsters || []).forEach(m => add(m, 'foes')));
  return out;
}

function aurasOf(u) {
  return u.actions.filter(a => (a.actionSlot === 5 || a.actionSlot === 6) && (a.type === 'atk' || a.type === 'debuff'))
    .map(a => ({ name: a.name, r: Math.max(5, a._range || 10) }));
}
/* what a creature is, for the token inspector (the parts that don't change during a fight) */
function sheetOf(u) {
  const ex = (u.tpl && u.tpl.ext) || {};
  return { ac: u.baseAC, speed: u.speed, fly: u.fly || 0, climb: u.climb || 0, saves: u.saves, saveBonus: u.saveBonus, mods: u.dmgMods, condImmune: u.condImmune && u.condImmune.length ? u.condImmune : null,
    type: u.tpl && u.tpl.type, cr: u.tpl && u.tpl.cr, build: ex.build || '', tier: u.isPC ? '' : tierOf(u.tpl), slots: u.slotsMax ? u.slotsMax.map(n => n + '/' + n).slice(0, u.slotsMax.reduce((m, n, i) => n ? i + 1 : m, 0)).join(' ') : '' };
}
function areasOf(u) {
  return u.actions.map(a => { const s = areaSpec(a); return s ? { name: a.name, shape: s.shape, size: s.size, range: Math.max(5, a._range || 5) } : null; }).filter(Boolean);
}
function previewPlacement(day, encIndex, layout, opts) {
  const sim = new Sim(Object.assign({ seed: 1 }, opts || {}));
  const party = expandTeam(day.players, 'party', true);
  const enc = (day.encounters || [])[encIndex] || { monsters: [] };
  const foes = expandTeam(enc.monsters, 'foes', false);
  sim.units = party.concat(foes);
  sim.setTerrain(layout && layout.terrain);
  sim.place(party, foes, layout || {});
  return sim.units.map(u => ({ uid: u.uid, key: u.key, name: u.name, team: u.team, x: u.x, y: u.y, maxHp: u.maxHp, size: u.size, auras: aurasOf(u), areas: areasOf(u), sheet: sheetOf(u),
    state: sim.unitState(u) }));
}

/* the War Table's Auto-place (docs/ai-v2.md "Map features"): starting squares for an encounter's creatures on its map, { key: { x, y } } */
function autoPlacement(day, encIndex, layout, opts) {
  const sim = new Sim(Object.assign({ seed: 1 }, opts || {}));
  const party = expandTeam(day.players, 'party', true);
  const enc = (day.encounters || [])[encIndex] || { monsters: [] };
  const foes = expandTeam(enc.monsters, 'foes', false);
  sim.units = party.concat(foes);
  sim.byId = {}; sim.units.forEach(u => { sim.byId[u.uid] = u; });
  sim.setTerrain(layout && layout.terrain);
  sim.setLight(enc.light);
  sim.place(party, foes, Object.assign({}, layout || {}, { positions: {} }));
  return sim.autoPlace(party, foes, layout || {});
}
/* the light on each square as the fight starts (lit, lamps, burning squares, the encounter's light, the torches of those who carry one, where
   they start): the War Table's shading. null when every square is bright */
function lightPreview(day, encIndex, layout, opts) {
  const sim = new Sim(Object.assign({ seed: 1 }, opts || {}));
  const enc = (day.encounters || [])[encIndex] || { monsters: [] };
  const party = expandTeam(day.players, 'party', true), foes = expandTeam(enc.monsters || [], 'foes', false);
  sim.units = party.concat(foes);
  sim.setTerrain(layout && layout.terrain);
  sim.setLight(enc.light);
  sim.place(party, foes, layout || {});
  sim.boardChanged();
  const m = sim.lightMap();
  return m ? Array.from(m) : null;
}

root.TacEngine = { restTemp, shortRestHp, shortRestAll, longRestAll, restRaises, restHeals, morningCasts, autoPlacement, lightPreview, Sim, AI_BASE, AI_SLIDERS, AI_PROFILES,AI_TIERS, TIER_PROFILES, tierOf, tierProfile, aiProfile, casterKind, deathOdds, castCopy, damageMultFor, areaSpec, areaCells, inArea, previewPlacement, runDay, monteCarlo, summarize, describeRanges, makeRng, rollDice, avgDice, parseDice, inferRange, expandTeam, MAX_SIDE,
  TRAITS_VERSION, TRAIT_WHEN, TRAIT_IF, TRAIT_DO, validateTraits, compileTraits, traitAiWords,       // custom mechanics (docs/custom-mechanics.md)
  summonTemplate, spellStats,                                                                       // summons and companions (docs/ai-v2.md)
  rollDiceFx, avgDiceFx,                                                                            // Great Weapon Fighting's dice (docs/ai-v2.md "Phase 9")
  resetFightState };                                                                                // a unit's fight start (tests: Evergreen Wild Shape, Phase 15)
})(typeof window !== 'undefined' ? window : globalThis);

