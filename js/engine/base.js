/* =====================================================================
   TACTICAL ENGINE — plays fights out with real dice on a grid.
   Reads the day JSON exported by the Statblock Forge.
   Pure JS, no DOM. Exposes global `TacEngine`.

   The engine is the files in js/engine/, loaded in the order listed in tools/engine-files.js (index.html and every
   Node script follow that list): after js/forge.js, before js/war-table.js. All of them must stay DOM-free:
   tests/run.js loads them under Node.

   Each file is its own closure. Sim.prototype.* methods find each other through `this`, so their file order does not
   matter. The free helpers and constants a later file needs are handed on through one object, ENG: a file ends with
   `Object.assign(ENG, { what later files use })` and starts with `const { what it uses } = ENG;`. `npm test`
   ("Engine modules") checks both lists against the code. day.js, the last file, replaces the placeholder with the
   public TacEngine.

     base.js        (this file) RNG & dice, constants, range inference, damage types, unit construction, spellbooks,
                    the Sim constructor
     grid.js        areas of effect (areaSpec, areaCells, inArea), terrain, line of sight, cover, hiding, area aiming,
                    distances, occupancy and the movement maps
     ai-v2-data.js  AI_BASE, AI_PROFILES, AI_TIERS: every AI v2 weight and threshold, and who gets which profile
     knowledge.js   WHAT EACH SIDE KNOWS (the k* accessors, learning, the threat estimate) and the estimates both AIs use
     core.js        the rules: events and unit state, buffs & conditions, uses, target selection, movement,
                    damage/healing/death and concentration, reactions on taking damage, triggers
     rolls.js       the d20, d20 fields, saving throws (saveRoll), attack rolls (attackRoll)
     maneuvers.js   grapples, shoves, Help, escape (manDo), dragging, mounts
     board.js       what stays on the board: zones (applyZones, damage zones), hazards and fire, summons, removal from the fight
     shape.js       shape-change: Wild Shape and Polymorph (shapeCast, shapeInto, shapeBack) and what the AI pays for them
     traits.js      custom mechanics: the trait hooks (traitRun, tCond, tDo), coin flips
     actions.js     carrying out an action: doAction, resolveAttackAction, attackOnce, push, riders, swallowing
     reactions.js   reactions as a layer: Shield, Silvery Barbs, Lucky, the damage cutters, Counterspell, Ready
     choose.js      the plain picker the rest of the engine uses: choose, plan / planInner, mayHitDowned, slotCost
     ai-v2.js       the AI: casters, pacing, danger, posture, what an option is worth, the burn plan
     ai-v2-mech.js  the AI's mechanics terms: custom traits it decides and scores (ext.traits), maneuvers (grapple, shove, Help)
     ai-boss.js     the boss tier: legendary and lair actions, Legendary Resistance, recharge, ext.aiPlan
     ai-v2-turn.js  the v2 turn: squares × options (v2TurnInner), intent lines, re-aiming, bonus actions, surges
     encounter.js   a creature's turn (turn), flying height, legendary & lair, morale, running an encounter, placement
     day.js         a whole adventuring day (runDay, monteCarlo, summarize), previews, then the TacEngine export
   ===================================================================== */
(function (root) {
'use strict';
const ENG = {};
root.TacEngine = { _: ENG };

/* ---------------- RNG & dice ---------------- */
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  const R = function () {            // mulberry32
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  R.d = n => 1 + Math.floor(R() * n);
  R.pick = arr => arr[Math.floor(R() * arr.length)];
  return R;
}

const diceCache = new Map();
function parseDice(expr) {
  if (expr === undefined || expr === null || expr === '') return { dice: [], flat: 0 };
  if (typeof expr === 'number') return { dice: [], flat: expr };
  const key = String(expr);
  if (diceCache.has(key)) return diceCache.get(key);
  const s = key.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, '');
  const out = { dice: [], flat: 0 };
  const re = /([+-]?)(\d*)d(\d+)|([+-]?)(\d+(?:\.\d+)?)/gi;
  let m;
  while ((m = re.exec(s))) {
    if (m[3]) out.dice.push({ n: m[2] === '' ? 1 : parseInt(m[2], 10), d: parseInt(m[3], 10), s: m[1] === '-' ? -1 : 1 });
    else if (m[5]) out.flat += (m[4] === '-' ? -1 : 1) * parseFloat(m[5]);
  }
  diceCache.set(key, out);
  return out;
}
function rollDice(expr, R, crit) {
  const p = parseDice(expr);
  let t = p.flat;
  for (const g of p.dice) {
    const n = g.n * (crit ? 2 : 1);
    for (let i = 0; i < n; i++) t += g.s * R.d(g.d);
  }
  return t;
}
function avgDice(expr) {
  const p = parseDice(expr);
  return p.flat + p.dice.reduce((t, g) => t + g.s * g.n * (g.d + 1) / 2, 0);
}
/* every die at its highest (Supreme Healing, docs/ai-v2.md "Phase 15") */
function maxDice(expr) {
  const p = parseDice(expr);
  return p.flat + p.dice.reduce((t, g) => t + g.s * g.n * g.d, 0);
}
/* Supreme Healing: a healing spell's or a Channel Divinity heal's dice count their maximum */
const healMaxed = (u, a) => !!(u.healMax && (a._spell || (a.ext && a.ext.channel)));
/* what a heal restores on average for the healer: Supreme Healing, Disciple of Life (+2 + the slot's level, a slot spell; L the
   level it is cast at, else the spell's own) */
function healAvg(u, a, L) {
  const base = healMaxed(u, a) ? maxDice(a.amount) : avgDice(a.amount);
  return base + (u.disciple && a._spell && a._spell.level && !a.tempHP ? 2 + (L || a._L || a._spell.level) : 0);
}
/* Great Weapon Fighting (docs/ai-v2.md "Phase 9"): a weapon's damage dice with fx = { floor: 3 } (2024: a 1 or 2 counts as 3) or { reroll: 2 } (2014: a 1 or 2 is
   rolled again once); no fx is rollDice. avgDiceFx is its average */
function dieFx(R, d, fx) {
  let v = R.d(d);
  if (fx.floor && v < fx.floor) v = Math.min(d, fx.floor);
  else if (fx.reroll && v <= fx.reroll) v = R.d(d);
  return v;
}
/* an action that works only on some creature types (ext.targetTypes: Hold Person's humanoids, Turn Undead's undead; a party member is a humanoid): does it work on t? */
function typeOk(a, t) {
  const L = a && a.ext && Array.isArray(a.ext.targetTypes) && a.ext.targetTypes.length ? a.ext.targetTypes : null;
  return !L || L.some(x => String(x).toLowerCase() === String(t.isPC ? 'humanoid' : (t.tpl && t.tpl.type) || '').toLowerCase());
}
/* an effect that turns undead, by its name (Turn Undead, 2014 Turn the Unholy): what Turn Resistance and Turn Immunity answer (ext.turnWard; docs/ai-v2.md
   "Limited Magic Immunity, Turn Resistance, Leadership") */
function turnEffect(a) { return !!a && /\bturn (?:undead|the unholy)\b/i.test(a.name || ''); }
/* a cantrip that is a weapon's attack with something on top: its hit is the weapon's, not the spell's */
function weaponCantrip(a) { return !!(a && a._spell && !a._spell.level && /^(?:true strike|booming blade|green-flame blade)\b/i.test(a.name || '')); }
/* a spell attack roll ("any creature that makes a spell attack against it has disadvantage": ext.spellWard.atkDis) */
function spellAttack(a) { return !!a && a.type === 'atk' && !a.useSaves && !!(a._spell || (a.ext && a.ext.innateSpell)) && !weaponCantrip(a); }
/* the Attack action: a main-action attack roll that is not a spell (ext.afterAttack bonus attacks need one this turn, docs/ai-v2.md "Phase 9") */
function isAttackAction(a) { return !!a && a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && !a._spell && !(a.ext && (a.ext.innateSpell || a.ext.darts || a.ext.summon)); }
/* a nonmagical manufactured weapon (docs/ai-v2.md "The last of the SRD", 5: what corrodes, Corrosive Form and Antennae): an attack roll, not a spell, not
   magical, named for a weapon (a claw, a bite, a fist is not one) */
const GEAR_RE = /\b(?:sword|longsword|shortsword|greatsword|scimitar|rapier|dagger|axe|greataxe|handaxe|battleaxe|mace|morningstar|flail|hammer|warhammer|maul|club|greatclub|spear|pike|halberd|glaive|lance|trident|javelin|whip|sickle|pick|war pick|bow|longbow|shortbow|crossbow|sling|dart|scythe|quarterstaff|staff)s?\b/i;
function gearWeapon(a) { return !!a && a.type === 'atk' && !a.useSaves && !a._spell && !(a.ext && (a.ext.innateSpell || a.ext.darts || a.ext.magical || a.ext.magicWeapon || a.ext.summon)) && GEAR_RE.test(a.name || ''); }
function rollDiceFx(expr, R, crit, fx) {
  if (!fx) return rollDice(expr, R, crit);
  const p = parseDice(expr);
  let t = p.flat;
  // Empowered Spell (Metamagic, docs/ai-v2.md "Phase 14"): fx.empower dice that rolled below their average are rolled again, the lowest first
  if (fx.empower) {
    const all = [];
    for (const g of p.dice) for (let i = 0, n = g.n * (crit ? 2 : 1); i < n; i++) all.push({ d: g.d, s: g.s, v: R.d(g.d) });
    all.filter(x => x.s > 0 && x.v < (x.d + 1) / 2).sort((a, b) => (a.v - (a.d + 1) / 2) - (b.v - (b.d + 1) / 2)).slice(0, fx.empower).forEach(x => { x.v = R.d(x.d); });
    return all.reduce((s, x) => s + x.s * x.v, t);
  }
  for (const g of p.dice) for (let i = 0, n = g.n * (crit ? 2 : 1); i < n; i++) t += g.s * dieFx(R, g.d, fx);
  return t;
}
function avgDieFx(d, fx) {
  let s = 0;
  for (let v = 1; v <= d; v++) s += fx.floor ? Math.max(v, Math.min(d, fx.floor)) : fx.reroll && v <= fx.reroll ? (d + 1) / 2 : v;
  return s / d;
}
function avgDiceFx(expr, fx) {
  if (!fx) return avgDice(expr);
  const p = parseDice(expr);
  if (fx.empower) {        // each die below its average rolled again, for as many dice as fx.empower allows (a share of the gain when there are more dice)
    const low = p.dice.reduce((t, g) => t + g.n * Math.floor(g.d / 2) / g.d, 0), share = low ? Math.min(1, fx.empower / low) : 0;   // the dice expected below their average
    return p.flat + p.dice.reduce((t, g) => { const lo = Math.floor(g.d / 2), a = (g.d + 1) / 2, e = (lo * a + (g.d - lo) * (lo + 1 + g.d) / 2) / g.d; return t + g.s * g.n * (a + share * (e - a)); }, 0);
  }
  return p.flat + p.dice.reduce((t, g) => t + g.s * g.n * avgDieFx(g.d, fx), 0);
}
/* Sneak Attack dice less `less` of them (Cunning Strike spends them): "3d6", 1 → "2d6"; "0" when none are left */
function sneakLess(dice, less) {
  const m = String(dice).match(/^(\d+)d(\d+)$/);
  if (!m || !less) return dice;
  return Math.max(0, +m[1] - less) ? Math.max(0, +m[1] - less) + 'd' + m[2] : '0';
}
/* the damage bonus of a Rage that is up (its `damage` buff, a number), 0 with none */
function rageBonus(u) {
  for (const b of u.buffs) if (/^rage\b/i.test(b.name || '') && b.data && b.data.damage !== undefined) return Number(b.data.damage) || 0;
  return 0;
}
/* a damage formula without its flat parts ("1d12 + 4" → "1d12", "0" with no dice): Cleave and Nick leave out the ability modifier */
function diceOnly(s) {
  const parts = (String(s).replace(/\s+/g, '').match(/[+-]?[^+-]+/g) || []).filter(p => /d\d/i.test(p)).map(p => p.replace(/^\+/, ''));
  return parts.length ? parts.join(' + ').replace(/\+ -/g, '- ') : '0';
}

/* ---------------- constants ---------------- */
const INCAP = ['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'];
// conditions worth burning Lucky or Legendary Resistance on
const DANGER_CONDS = ['Incapacitated', 'Paralyzed', 'Stunned', 'Unconscious', 'Petrified', 'Restrained', 'Blinded', 'Frightened', 'Attacks and saves with Disadvantage'];
const ADV_TARGET = ['Blinded', 'Paralyzed', 'Restrained', 'Stunned', 'Unconscious', 'Petrified', 'Is attacked with Advantage', 'Attacks and is attacked with Advantage'];
const ADV_SELF = ['Invisible', 'Attacks with Advantage', 'Attacks and is attacked with Advantage'];
const DIS_TARGET = ['Invisible', 'Is attacked with Disadvantage'];
const DIS_SELF = ['Blinded', 'Frightened', 'Poisoned', 'Prone', 'Restrained', 'Attacks with Disadvantage', 'Attacks and saves with Disadvantage'];
// Banishment (2024): a creature of these types does not come back if the spell lasts the full minute (docs/ai-v2.md "Removed from the fight")
const REMOVE_HOME = ['aberration', 'celestial', 'elemental', 'fey', 'fiend'];
const homeElsewhere = u => { const t = String(u.isPC ? 'humanoid' : (u.tpl && u.tpl.type) || '').toLowerCase().trim(); return REMOVE_HOME.some(k => t.indexOf(k) === 0); };
/* painted map hazards (docs/ai-v2.md "Map features"): the DMG's improvised-damage tiers (coals 1d10, a vat of acid 4d10, a lava stream 10d10).
   id: the code in T.hz; light: feet of bright light a burning square sheds (dim as far again) */
/* hazards on the ground (docs/ai-v2.md "Map features", "Phase 14"): dice/type its damage; save { ab, dc, half } (none: no save);
   cond { condition, duration, ab } on a failed save (or always, with no save); rough: difficult terrain; enter: only on entering, not at the
   start of a turn; once: a trap, spent when it goes off; hidden: the side whose AI does not see it until it goes off; still: does nothing (water) */
const HAZARDS = {
  fire: { id: 1, name: 'burning ground', dice: '1d10', type: 'fire', light: 10 },
  acid: { id: 2, name: 'acid', dice: '4d10', type: 'acid', light: 0 },
  lava: { id: 3, name: 'lava', dice: '10d10', type: 'fire', light: 10 },
  web: { id: 4, name: 'webs', rough: true, save: { ab: 'dex', dc: 12 }, cond: { condition: 'Restrained', duration: 'repeat the save each round', ab: 'str' }, light: 0 },
  ice: { id: 5, name: 'ice', rough: true, enter: true, save: { ab: 'dex', dc: 10 }, cond: { condition: 'Prone', duration: 'until it stands up' }, light: 0 },
  water: { id: 6, name: 'deep water', rough: true, still: true, light: 0 },
  pit: { id: 7, name: 'a hidden pit', dice: '2d6', type: 'bludgeoning', enter: true, once: true, hidden: 'party', save: { ab: 'dex', dc: 13 }, cond: { condition: 'Prone', duration: 'until it stands up' }, light: 0 },
  darts: { id: 8, name: 'a dart trap', dice: '4d4', type: 'piercing', enter: true, once: true, hidden: 'party', save: { ab: 'dex', dc: 13, half: true }, light: 0 },
};
const HAZARD_BY_ID = [null, HAZARDS.fire, HAZARDS.acid, HAZARDS.lava, HAZARDS.web, HAZARDS.ice, HAZARDS.water, HAZARDS.pit, HAZARDS.darts];
/* fire over fuel: the chance a burning fuel square sets each fuel neighbour alight at the start of a round, and the rounds it burns */
const FIRE = { spread: 0.5, burn: 3 };
const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
/* squares a creature covers along each side (5e grid: Large 2x2, Huge 3x3, Gargantuan 4x4). A unit's x,y is the top-left
   square of its footprint; u.n holds the side. */
const FOOT = { Large: 2, Huge: 3, Gargantuan: 4 };
const footOf = size => FOOT[size] || 1;
/* senses in feet (docs/ai-v2.md "Phase 10"): dark (darkvision), blind (blindsight), tremor (tremorsense), truth (truesight), devil (Devil's Sight:
   sees in magical darkness). ext.senses from the parser and the sheet reader; an old ext.blindsight: true without a range is blindsight 30 */
const SENSE_KEYS = ['dark', 'blind', 'tremor', 'truth', 'devil'];
function sensesOf(ex) {
  const s = { dark: 0, blind: 0, tremor: 0, truth: 0, devil: 0 }, src = ex && ex.senses && typeof ex.senses === 'object' ? ex.senses : {};
  for (const k of SENSE_KEYS) { const v = Number(src[k]); if (v > 0) s[k] = v; }
  if (ex && ex.blindsight && !s.blind) s.blind = 30;
  return s;
}
const sizeIdx = (s, d) => { const i = SIZES.indexOf(s || ''); return i < 0 ? d : i; };
const KNOW_MODES = ['open', 'blind', 'learn'];

const TEMPLATES = {
  'Bane':  { actionSlot: 0, type: 'debuff', targets: 3, buff: { duration: 'entire encounter', toHit: '-1d4', save: '-1d4' }, saveDC: 0 },
  'Bless': { actionSlot: 0, type: 'buff', targets: 3, buff: { duration: 'entire encounter', toHit: '1d4', save: '1d4' } },
  'Fireball': { actionSlot: 0, type: 'atk', targets: 2, useSaves: true, dpr: '8d6', halfOnSave: true, toHit: 0 },
  'Heal': { actionSlot: 0, type: 'heal', targets: 1, amount: 70 },
  'Hypnotic Pattern': { actionSlot: 0, type: 'debuff', targets: 2, saveDC: 0, buff: { duration: '1 round', condition: 'Incapacitated' } },
  'Meteor Swarm': { actionSlot: 0, type: 'atk', targets: 4, useSaves: true, dpr: '20d6 + 20d6', halfOnSave: true, toHit: 0 },
  'Shield': { actionSlot: 4, type: 'buff', targets: 1, target: 'self', buff: { duration: '1 round', ac: 5 } },
};

/* Magic Missile: darts, each its own target and damage, no attack roll (docs/ai-v2.md "Rules accuracy pass 2"). Data written before this (one
   3d4 + 3 "attack" at +99, or a plain export of the darts) reads the same: n d4 + n is n darts a swing, one more per slot level above the first */
function magicMissile(a) {
  if (!a || a.type !== 'atk' || a.useSaves || (a.ext && a.ext.darts) || !/^magic missile\b/i.test(a.name || '') || !(avgDice(a.toHit) >= 99)) return a;
  const p = parseDice(a.dpr), d = p.dice[0];
  if (p.dice.length !== 1 || d.d !== 4 || p.flat !== d.n) return a;
  return Object.assign({}, a, { dpr: '1d4 + 1', targets: d.n * (a.targets || 1), upcast: null, upcastTargets: 1, ext: Object.assign({}, a.ext, { darts: true }) });
}
/* Witch Bolt saved before 2026-12 (a free damage tick, ext.onHit.dot) reads as the spell data now has it (docs/ai-v2.md "Witch Bolt") */
function witchBolt(a) {
  if (!a || !a.ext || !a.ext.onHit || !a.ext.onHit.dot || !/^witch bolt\b/i.test(a.name || '')) return a;
  const onHit = Object.assign({}, a.ext.onHit);
  delete onHit.dot;
  return Object.assign({}, a, { ext: Object.assign({}, a.ext, { onHit, arc: '1d12', hold: 10 }) });
}
/* the bonus action a held Witch Bolt gives (ext.arc → ext.arcOf): not a spell, no roll; usable only while its arc holds */
function arcAction(a) {
  return { id: a.id + '~arc', name: a.name + ' (arc)', type: 'atk', actionSlot: 1, targets: 1, freq: 'at will', condition: 'default', target: a.target,
    toHit: 0, dpr: a.ext.arc, ext: { arcOf: a.id, range: a.ext.range || 60, damageType: a.ext.damageType || 'lightning' } };
}
function finalizeAction(a) {
  // a legendary action that costs 2+ is a recharge in the plain export (its stand-in for the cost); the War Table pays the real cost (legendary()), so it plays at will here (docs/ai-v2.md "Phase 8", 5)
  if (a.ext && a.ext.costStandIn && a.actionSlot === 2 && a.freq && a.freq.reset === 'recharge') a = Object.assign({}, a, { freq: 'at will' });
  if (a.type !== 'template') return magicMissile(a);
  const o = a.templateOptions || {};
  const t = TEMPLATES[o.templateName];
  if (!t) return null;
  const r = JSON.parse(JSON.stringify(t));
  Object.assign(r, { id: a.id, name: o.templateName, freq: a.freq, condition: a.condition, target: t.target || o.target, ext: a.ext });
  if (r.type === 'atk' && o.toHit !== undefined) r.toHit = o.toHit;
  if (r.type === 'debuff' && o.saveDC !== undefined) r.saveDC = o.saveDC;
  if (!r.target) r.target = r.type === 'atk' || r.type === 'debuff' ? 'enemy with most HP' : 'ally with the least HP';
  return r;
}

/* ---------------- range inference (when the day file has no ext.range) ---------------- */
function inferRange(a) {
  const ex = a.ext || {};
  if (typeof ex.range === 'number') return { range: ex.range, inferred: false };
  const n = (a.name || '').toLowerCase();
  const g = r => ({ range: r, inferred: true });
  if (a.target === 'self') return g(0);
  if (a.actionSlot === 5 || a.actionSlot === 6) return g(10);                 // passive auras
  if (a.type === 'heal') return g(/word|light|ranged|spirit|potion/.test(n) ? 60 : 5);
  if (a.type === 'buff') return g(30);
  if (/burning hands|cone|breath|thunderwave|shatter|pulse|nova/.test(n)) return g(15);
  if (a.type === 'debuff' || a.useSaves) return g(60);
  if (/longbow|crossbow|shortbow|\bbow\b|arrow/.test(n)) return g(80);
  if (/blast|bolt|ray|orb|missile|sling|dart|spit|squirt|bomb|beam|gaze|rebuke|guiding|hurl|rock/.test(n)) return g(60);
  if (/lash|whip|tether/.test(n)) return g(10);
  if (/throw|javelin|thrown/.test(n)) return g(20);
  return g(5);
}

/* ---------------- damage types ---------------- */
const listOf = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;]/) : []).map(x => String(x).trim().toLowerCase()).filter(Boolean);
function dmgModsOf(ex) {
  const m = { resist: listOf(ex.resist), immune: listOf(ex.immune), vulnerable: listOf(ex.vulnerable) };
  return m.resist.length || m.immune.length || m.vulnerable.length ? m : null;
}
/* how much of a hit of this type gets through: 0 immune, 0.5 resistant, 2 vulnerable (resist + vulnerable = 1).
   "nonmagical slashing" only counts against nonmagical attacks (spells and ext.magical are magical). */
function typeMult(mods, type, magical) {
  if (!mods || !type) return 1;
  // ('spells': "damage from spells", whatever its type)
  const has = (list) => list.includes(type) || (!magical && list.includes('nonmagical ' + type)) || (magical === 'spell' && list.includes('spells'));
  if (has(mods.immune)) return 0;
  let m = 1;
  if (has(mods.resist)) m *= 0.5;
  if (has(mods.vulnerable)) m *= 2;
  return m;
}
/* the multiplier for an action's damage against a target: "a / b" = the attacker's best choice, "a + b" = the
   parts by share (ext.damageMix gives the shares; even split otherwise) */
/* the target's damage mods with any buff resistances (Rage…) folded in */
function modsOf(t) {
  if (!t) return null;
  const extra = t.buffs && t.buffs.filter(b => (b.resist && b.resist.length) || b.dmgImmune);
  if (!extra || !extra.length) return t.dmgMods;
  const m = t.dmgMods ? { resist: t.dmgMods.resist.slice(), immune: t.dmgMods.immune, vulnerable: t.dmgMods.vulnerable } : { resist: [], immune: [], vulnerable: [] };
  extra.forEach(b => (b.resist || []).forEach(x => { if (m.resist.indexOf(x) < 0) m.resist.push(x); }));
  extra.forEach(b => { if (b.dmgImmune) m.immune = m.immune.concat(b.dmgImmune); });     // Mind Blank (docs/ai-v2.md "The last spells")
  return m;
}
/* 'spell' for a spell (a caster's or a monster's own), true for other magic, false for plain steel */
const magicOf = a => !a ? false : a._spell || (a.ext && a.ext.innateSpell) ? 'spell' : !!(a.ext && (a.ext.magical || a.ext.magicWeapon));
function damageMultFor(a, t, typeOverride) {
  const mods = modsOf(t);
  const type = typeOverride || (a && a.ext && a.ext.damageType);
  if (!mods || !type) return 1;
  const magical = magicOf(a);      // magicWeapon: its weapon attacks are magical (Magic Weapons), a save they force is no magic
  const s = String(type).toLowerCase();
  if (s.indexOf('/') >= 0) return Math.max(...s.split('/').map(x => typeMult(mods, x.trim(), magical)));
  if (s.indexOf('+') >= 0) {
    const parts = s.split('+').map(x => x.trim());
    const mix = a && a.ext && Array.isArray(a.ext.damageMix) && !typeOverride ? a.ext.damageMix : parts.map(p => [p, 1]);
    const tot = mix.reduce((q, p) => q + (+p[1] || 0), 0) || 1;
    return mix.reduce((q, p) => q + (+p[1] || 0) / tot * typeMult(mods, String(p[0]).toLowerCase(), magical), 0);
  }
  return typeMult(mods, s, magical);
}
/* the type a "a / b / c" attacker picks against this target (for the log) */
function bestTypeFor(a, t) {
  const s = String((a && a.ext && a.ext.damageType) || '').toLowerCase();
  if (s.indexOf('/') < 0 || !t || !t.dmgMods) return null;
  const magical = magicOf(a);
  return s.split('/').map(x => x.trim()).sort((p, q) => typeMult(t.dmgMods, q, magical) - typeMult(t.dmgMods, p, magical))[0];
}

/* ---------------- unit construction ---------------- */
function avgPerTurn(actions) {
  const a = actions.find(x => x && x.type === 'atk' && x.actionSlot === 0);
  return a ? avgDice(a.dpr) * (a.useSaves ? 1 : (a.targets || 1)) : 0;
}


/* ---------------- spellbooks ----------------
   ext.spellbook = { slots: [L1, L2, … L9], slotReset: 'lr' | 'sr', conSave?: n,
                     spells: [ { ...an ordinary action, level: 0-9, concentration?: true, upcast?: '1d8' } ] }
   On the War Table a caster with a spellbook ignores the actions compiled from it for the export
   (ext.fromSpellbook) and instead picks, every turn, whichever spell is worth the slot right now. */
function spellbookOf(tpl) {
  const sb = tpl && tpl.ext && tpl.ext.spellbook;
  return sb && Array.isArray(sb.spells) && sb.spells.length ? sb : null;
}
/* who AI v2 drives as a caster (docs/ai-v2.md "Casters"): 'full' (wizard, sorcerer, warlock, cleric, druid, bard;
   any monster with a spellbook), 'half' (paladin, ranger, artificer), 'third' (any other class with a spellbook),
   'none' (no spellbook). ext.casterKind overrides the guess. */
const FULL_CASTERS = ['wizard', 'sorcerer', 'warlock', 'cleric', 'druid', 'bard'], HALF_CASTERS = ['paladin', 'ranger', 'artificer'];
function casterKind(tpl) {
  const ex = (tpl && tpl.ext) || {};
  if (['full', 'half', 'third', 'none'].includes(ex.casterKind)) return ex.casterKind;
  if (!spellbookOf(tpl)) return 'none';
  const cls = String((tpl.class && tpl.class.type) || '').toLowerCase();
  if (!cls || FULL_CASTERS.includes(cls)) return 'full';
  return HALF_CASTERS.includes(cls) ? 'half' : 'third';
}
/* Divine Smite (2024): a bonus-action spell cast right after a melee weapon hit (docs/ai-v2.md "Hybrids"). The spell keeps its old
   self-buff shape for the exports; ext.smite (or the name, for sheets read before it existed) tells v2 it is a rider */
const SMITE_DEF = { dice: '2d8', up: 1, max: 10,type: 'radiant', foes: ['fiend', 'undead'], foeDice: 1 };
function smiteOf(a) {
  if (!a || !a._spell || !a._spell.level) return null;
  const s = a.ext && a.ext.smite;
  if (s) return typeof s === 'object' ? Object.assign({}, SMITE_DEF, s) : SMITE_DEF;
  return /^divine smite\b/i.test(a.name || '') && a.type === 'buff' ? SMITE_DEF : null;
}
/* the smite's dice cast at slot level L on t (an extra die on a fiend or undead), as "Nd8" */
function smiteDice(s, a, L, t) {
  const g = parseDice(s.dice).dice[0] || { n: 2, d: 8 };
  let n = Math.min(s.max, g.n + (s.up || 0) * Math.max(0, L - a._spell.level));
  if (t && !t.isPC && s.foes && s.foes.indexOf(String((t.tpl && t.tpl.type) || '').toLowerCase()) >= 0) n += s.foeDice || 0;
  return n + 'd' + g.d;
}
// the same effect doesn't stack: "Hunter's Mark (Favored Enemy, free)" and the spell Hunter's Mark
const effectName = n => String(n || '').toLowerCase().replace(/\s*\(.*$/, '').trim();
/* 2024 ("Phase 16"): effects of the same name don't combine while they overlap: the most potent counts, the most recent when they are equal. Both buffs
   stay on u (each caster's concentration holds its own); this is the list the numbers are read from. u.dup: set by addBuff once u holds two of a name */
const potency = b => ['toHit', 'save', 'damage', 'ac'].reduce((n, k) => n + (b.data[k] !== undefined && b.data[k] !== '' ? Math.abs(avgDice(b.data[k])) : 0), Math.abs(b.speedBonus || 0));
function liveBuffs(u) {
  if (!u.dup) return u.buffs;
  const best = new Map();
  for (const b of u.buffs) {
    const k = effectName(b.name), was = best.get(k);
    if (!was || potency(b) >= potency(was)) best.set(k, b);
  }
  return u.buffs.filter(b => best.get(effectName(b.name)) === b);
}
// a pool of hit points (Lay on Hands: ext.pool with die 1): v2 picks how many to spend (docs/ai-v2.md "Hybrids")
const isHpPool = a => !!(a && a.type === 'heal' && a.ext && a.ext.pool && a.ext.pool.die === 1);
function spellActions(sb) {
  const out = sb.spells.filter(sp => sp && sp.type).map(magicMissile).map(witchBolt).map(sp => {
    const lvl = Math.max(0, Math.min(9, parseInt(sp.level, 10) || 0));
    const base = Object.assign({}, sp, { id: 'sb:' + sp.id, freq: 'at will', condition: 'default',
      actionSlot: typeof sp.actionSlot === 'number' ? sp.actionSlot : 0, targets: sp.targets || 1 });
    const a = finalizeAction(base);
    if (!a) return null;
    a._spell = { level: lvl, conc: !!sp.concentration, upcast: sp.upcast || null, upcastTargets: sp.upcastTargets || 0 };
    return a;
  }).filter(Boolean);
  return out.concat(out.filter(a => a.ext && a.ext.arc).map(arcAction));
}
/* Arcane Recovery and the like: on a short rest, win back expended slots up to a total level, highest first */
function recoverSlots(u) {
  let budget = u.recovery.levels, got = false;
  const top = Math.min(9, u.recovery.maxSlot || 5);
  for (let l = Math.min(top, budget); l >= 1; l--) {
    while (budget >= l && u.slots[l - 1] < u.slotsMax[l - 1]) { u.slots[l - 1]++; budget -= l; got = true; }
  }
  if (!got) return;
  u.recoveryUsed = true;
  (u.recovery.restores || []).forEach(id => { const a = u.actions.find(x => x.id === id); if (a && u.uses.has(id)) u.uses.set(id, Math.min((a.freq && a.freq.uses) || 1, u.uses.get(id) + 1)); });
}
/* Hit Dice for the short rest (2024): ext.hitDice = { die, count, con } when the creature declares them (the class builds and the
   sheet reader do); otherwise from its class and level (older saved parties, Zaki's party file), with the Con modifier read back from its
   Con save (less proficiency for the classes that have it). No class and no hitDice: null, and a short rest heals it fully as before. */
const HIT_DIE = { barbarian: 12, fighter: 10, paladin: 10, ranger: 10, artificer: 8, bard: 8, cleric: 8, druid: 8, monk: 8, rogue: 8, warlock: 8, sorcerer: 6, wizard: 6 };
const CON_SAVE_CLASSES = { barbarian: 1, fighter: 1, sorcerer: 1 };
function hitDiceOf(tpl) {
  const ex = tpl.ext || {}, h = ex.hitDice;
  // a multiclass character (docs/ai-v2.md "Rules backlog, group 2", 3): h.pool = [{ die, count }], one die per level of each class; u.hd.pool largest die first
  const pool = h && Array.isArray(h.pool) ? h.pool.filter(p => p && +p.die > 0 && +p.count > 0).map(p => ({ die: +p.die, max: +p.count, left: +p.count })).sort((p, q) => q.die - p.die) : [];
  if (pool.length > 1) { const n = pool.reduce((t, p) => t + p.max, 0); return { die: pool[0].die, max: n, left: n, con: Math.round(+h.con || 0), pool }; }
  if (h && +h.die > 0 && +h.count > 0) return { die: +h.die, max: +h.count, left: +h.count, con: Math.round(+h.con || 0) };
  const c = tpl.class, die = c && HIT_DIE[c.type], lv = c ? Math.floor(+c.level) : 0;
  if (!die || !(lv > 0)) return null;
  const pb = 2 + Math.floor((lv - 1) / 4), sv = ex.saves && typeof ex.saves.con === 'number' ? ex.saves.con : 0;
  return { die, max: lv, left: lv, con: Math.round(sv - (CON_SAVE_CLASSES[c.type] ? pb : 0)) };
}
/* ability scores (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained"). scoreGiven: the number its statblock or sheet gives (ext.scores; not in
   another shape), else null. abilityMod: that score's modifier; without one (a creature saved before scores were kept) an estimate: Strength from a sheet's
   grapple DC, else the save less the proficiency bonus where the class has that save; a monster's Strength at most its Athletics, its Dexterity its Initiative */
function scoreGiven(u, ab) {
  const sc = !u.shape && u.tpl && u.tpl.ext && u.tpl.ext.scores;
  return sc && typeof sc[ab] === 'number' ? sc[ab] : null;
}
const CLASS_SAVES = { artificer: ['con', 'int'], barbarian: ['str', 'con'], bard: ['dex', 'cha'], cleric: ['wis', 'cha'], druid: ['int', 'wis'], fighter: ['str', 'con'], monk: ['str', 'dex'],
  paladin: ['wis', 'cha'], ranger: ['str', 'dex'], rogue: ['dex', 'int'], sorcerer: ['con', 'cha'], warlock: ['wis', 'cha'], wizard: ['int', 'wis'] };
function abilityMod(u, ab) {
  const ex = (u.tpl && u.tpl.ext) || {}, c = u.tpl && u.tpl.class, pb = c ? 2 + Math.floor((Math.max(1, +c.level || 1) - 1) / 4) : 0;
  const given = scoreGiven(u, ab);
  if (given !== null) return Math.floor((given - 10) / 2);
  if (ab === 'str' && c && typeof ex.grappleDC === 'number' && !u.shape) return ex.grappleDC - 8 - pb;
  const sv = u.saves && typeof u.saves[ab] === 'number' ? u.saves[ab] : u.saveBonus || 0;
  const top = !c && !u.shape ? { str: ex.athletics, dex: ex.initBonus }[ab] : undefined;
  if (typeof top === 'number') return Math.round(Math.min(sv, top));
  return Math.round(sv - (c && !u.shape && (CLASS_SAVES[c.type] || []).indexOf(ab) >= 0 ? pb : 0));
}
/* the lowered scores that end now come back (u.drained): end 0 a fight's end, 1 a short rest, 2 a long rest or a Greater Restoration. The names of the abilities, for a note */
const DRAIN_ENDS = { fight: 0, rest: 1, lr: 2 };
function undrain(u, end) {
  if (!u.drained) return [];
  const back = Object.keys(u.drained).filter(ab => DRAIN_ENDS[u.drained[ab].lasts] <= end);
  for (const ab of back) { u.maxHp += u.drained[ab].hp; delete u.drained[ab]; }
  if (!Object.keys(u.drained).length) u.drained = null;
  return back;
}
/* ---------------- custom mechanics: the trait vocabulary (ext.traits, docs/custom-mechanics.md) ----------------
   A trait is { name, when, if: [conditions], once, optional, do: [effects] }: plain data, every key a word below, nothing evaluated.
   validateTraits says what is wrong in words; compileTraits keeps the valid ones, grouped by trigger, for makeUnit (u.traits).
   `ai`: v2 scores the word (docs/custom-mechanics.md (iv)); every other word is simulated and neutral in scoring. */
const TRAITS_VERSION = 1;
// v2 words (docs/custom-mechanics.md "Vocabulary v2") are additions: traitsV stays 1 and a v1 file means what it meant
// passive and fightStart (docs/custom-mechanics.md G): a standing state read where it is read (ac), and the start of a fight
// moveEnds (K, Violana's Pull Back): another creature ended a move within reach of the holder (moveEnded, traits.js)
const TRAIT_WHEN = ['turnStart', 'turnEnd', 'beforeAction', 'onHit', 'onMiss', 'onDamaged', 'onSave', 'roll', 'afterDamaged', 'nearTurnStart', 'nearAttack', 'nearSave', 'allyDamaged', 'foeEnters', 'beforeDamaged', 'passive', 'fightStart', 'moveEnds'];
const TRAIT_KEYS = ['name', 'when', 'if', 'do', 'once', 'optional', 'reaction'];
const TRAIT_ONCE = ['turn', 'round', 'fight', 'day'];
// the triggers whose scope has another creature (the target, the source of the damage, the creature an aura or a step is about)
const TRAIT_OTHER = ['onHit', 'onMiss', 'onDamaged', 'afterDamaged', 'nearTurnStart', 'nearAttack', 'nearSave', 'allyDamaged', 'foeEnters', 'beforeDamaged', 'moveEnds'];
const DMG_WHEN = ['onDamaged', 'afterDamaged', 'allyDamaged', 'beforeDamaged'];
// triggers about what other creatures do (core.js tNearRun, tGuard, tEnter): every one needs a `within` condition, how far it reaches
const TRAIT_NEAR = ['nearTurnStart', 'nearAttack', 'nearSave', 'allyDamaged', 'foeEnters', 'moveEnds'];
const ABILS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const tSave = v => v === undefined || (tObj(v) && tOnly(v, ['ability', 'dc', 'half']) && ABILS.indexOf(v.ability) >= 0 && tNum(v.dc) && (v.half === undefined || typeof v.half === 'boolean'));
const tStr = v => typeof v === 'string' && v.trim() !== '';
const tNum = v => typeof v === 'number' && isFinite(v);
const tDice = v => tNum(v) || (tStr(v) && /^[\d\sd+\-]+$/i.test(v) && /\d/.test(v));
const tScope = v => v === true || v === 'first' || v === 'all';
const tTo = v => v === undefined || v === 'self' || v === 'other';
const tToHeld = v => tTo(v) || v === 'held';      // damage: 'held' = every creature it grapples or that grapples it (Barbed Hide)
const tPct = v => tNum(v) && v >= 0 && v <= 100;
const tObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const tOnly = (v, keys) => Object.keys(v).every(k => keys.indexOf(k) >= 0);
const BUFF_KEYS = ['ac', 'toHit', 'save', 'damage', 'damageReduction', 'resist'];
const tBuff = v => tObj(v) && Object.keys(v).length > 0 && tOnly(v, BUFF_KEYS) && ['ac', 'toHit', 'save'].every(k => v[k] === undefined || tNum(v[k])) &&
  ['damage', 'damageReduction'].every(k => v[k] === undefined || tDice(v[k])) && (v.resist === undefined || (Array.isArray(v.resist) && v.resist.length > 0 && v.resist.every(tStr)));
const PARTS = ['move', 'bonus', 'action'], ROLLS = ['attack', 'save', 'check'];
// the conditions a trait can give (the ones the engine reads), and how long: round = until the start of the holder's next turn,
// next = until the end of the creature's next turn, save = it repeats the save at the end of each of its turns, fight = the rest of the fight
const T_CONDS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Incapacitated', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];
const T_LASTS = ['round', 'next', 'save', 'fight', 'damage', 'startNext'];       // damage: the fight, or until the creature takes damage (Phase 15); startNext: until the start of the creature's next turn
const tCap = s => String(s || '').trim().toLowerCase().replace(/^./, c => c.toUpperCase());
// a condition word's name as the engine spells it: the conditions, and the export's "Attacks with Disadvantage" (Aversion to Fire); null if neither
const T_COND_MORE = ['Attacks with Disadvantage', 'Is attacked with Advantage'];
const tCondName = s => { const c = tCap(s); return T_CONDS.indexOf(c) >= 0 ? c : T_COND_MORE.find(x => x.toLowerCase() === c.toLowerCase()) || null; };
const TRAIT_IF = {
  notMoved: { ok: v => v === true, want: 'true' },
  has: { ok: v => !!v && tStr(v.res) && (v.min === undefined || tNum(v.min)), want: '{ res, min }', res: v => v.res },
  action: { ok: tStr, want: 'an action name' },
  weapon: { ok: tStr, want: 'a weapon (action) name' },
  ranged: { ok: v => typeof v === 'boolean', want: 'true or false' },
  melee: { ok: v => typeof v === 'boolean', want: 'true or false' },
  natural: { ok: v => tNum(v) && v >= 1 && v <= 20, want: 'a number 1-20', when: ['roll'] },
  rollIs: { ok: v => Array.isArray(v) && v.length > 0 && v.every(x => ROLLS.indexOf(x) >= 0), want: 'a list of attack, save, check', when: ['roll'] },
  vs: { ok: v => v === 'magic', want: '"magic"', when: ['onSave'] },
  saveIs: { ok: v => Array.isArray(v) && v.length > 0 && v.every(x => ABILS.indexOf(x) >= 0), want: 'a list of str, dex, con, int, wis, cha (the ability of the save)', when: ['onSave', 'nearSave'] },
  nthHit: { ok: v => tNum(v) && v >= 1, want: 'a number from 1', when: ['onHit'] },
  ownTurn: { ok: v => typeof v === 'boolean', want: 'true or false' },
  // v2: phases
  hpBelow: { ok: tPct, want: 'a percent of its hit point maximum, 0-100 (0: at 0 hit points)' },
  flag: { ok: tStr, want: 'a flag name (set with the effect "flag")' },
  noFlag: { ok: tStr, want: 'a flag name (set with the effect "flag")' },
  // v2: auras, distance (the other creature, measured from the holder's body)
  within: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet', other: true },
  // K: the other creature is at least this far (with within: a band, Sweet Spot's "at least 15 feet and no more than 30 feet away")
  beyond: { ok: v => tNum(v) && v > 0, want: 'a distance in feet', other: true },
  ally: { ok: v => v === true, want: 'true (the other creature is on its side, itself included)', other: true },
  foe: { ok: v => v === true, want: 'true (the other creature is on the other side)', other: true },
  canAct: { ok: v => v === true, want: 'true (it is not incapacitated)' },
  // v2: retaliation
  attack: { ok: v => typeof v === 'boolean', want: 'true or false (the damage came from a hit with an attack roll)', when: DMG_WHEN },
  dmgType: { ok: v => Array.isArray(v) && v.length > 0 && v.every(tStr), want: 'a list of damage types', when: DMG_WHEN },
  // v2: marks it left on the other creature (its own, counted per holder)
  marked: { ok: v => tObj(v) && tOnly(v, ['name', 'min']) && tStr(v.name) && (v.min === undefined || tNum(v.min)), want: '{ name, min }', other: true },
  // v2: movement (a charge: it walked at least this far this turn; a teleport is not a walk)
  moved: { ok: v => tNum(v) && v > 0, want: 'a distance in feet' },
  // H: a charge: it walked at least this far this turn and ends that much closer to the target than where its turn started
  charge: { ok: v => (tNum(v) && v > 0) || (tObj(v) && tOnly(v, ['ft', 'size']) && tNum(v.ft) && v.ft > 0 && (v.size === undefined || SIZES.indexOf(v.size) >= 0)),
            want: 'a distance in feet, or { ft, size } (the target that size or smaller)', when: ['onHit'] },
  // v2: conditional recharges (a critical hit)
  crit: { ok: v => typeof v === 'boolean', want: 'true or false (the hit is a critical hit)', when: ['onHit'] },
  // v2: distance from the holder to the creatures around it (allies: not itself; nobody down or away counts)
  allyWithin: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet' },
  noAllyWithin: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet' },
  foeWithin: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet' },
  noFoeWithin: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet' },
  // Phase 9 (docs/custom-mechanics.md E): the attack's target (nearAttack: Protection), a buff that is up on the holder ("while raging")
  targetAlly: { ok: v => v === true, want: 'true (the attack roll is aimed at a creature on its side, not itself)', when: ['nearAttack'] },
  targetWithin: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet (from the holder to the attack\'s target)', when: ['nearAttack'] },
  spell: { ok: v => typeof v === 'boolean', want: 'true or false (the action is a spell)' },
  shaped: { ok: v => typeof v === 'boolean', want: 'true or false (the holder is in a Wild Shape form)' },
  standing: { ok: v => typeof v === 'boolean', want: 'true or false (the holder has at least 1 hit point)' },
  buffOn: { ok: tStr, want: 'a buff name (one of that name, or starting with it, is up on the holder: "Rage")' },
  used: { ok: tStr, want: 'an action name (the holder took that action this turn: "if it used Hasten this turn")' },
  // Phase 10 (docs/custom-mechanics.md F): the light where the holder stands, "while in dim light or darkness" ({ inLight: 'dim', orDarker: true }),
  // "in sunlight" ('sun'); magical darkness counts as dark
  inLight: { ok: v => ['dark', 'dim', 'bright', 'sun'].indexOf(v) >= 0, want: '"dark", "dim", "bright" or "sun"' },
  orDarker: { ok: v => typeof v === 'boolean', want: 'true or false (with inLight: that light or darker)' },
  orBrighter: { ok: v => typeof v === 'boolean', want: 'true or false (with inLight: that light or brighter)' },
  // G (Ruggero Minuzzi): surprise, an unseen source, an ability not seen before, any of several, a second hit on the same target
  surprised: { ok: v => typeof v === 'boolean', want: 'true or false (its side is surprised)' },
  srcUnseen: { ok: v => typeof v === 'boolean', want: 'true or false (it could not see whoever hurt it)', when: DMG_WHEN },
  gear: { ok: v => typeof v === 'boolean', want: 'true or false (the action is an attack with a nonmagical manufactured weapon: a sword, a bow…)' },
  newAbility: { ok: v => typeof v === 'boolean', want: 'true or false (the action that hurt it had not been seen before in this fight)', when: DMG_WHEN },
  any: { ok: v => Array.isArray(v) && v.length > 0 && v.every(tObj), want: 'a list of conditions (any one of them holds)', list: true },
  hitBefore: { ok: v => typeof v === 'boolean', want: 'true or false (it had already hit this target this turn)', when: ['onHit'] },
  // I (docs/custom-mechanics.md): common monster traits read from wording
  targetNearAlly: { ok: v => tNum(v) && v >= 0, want: 'a distance in feet (the target is that close to a standing ally of the holder that is not incapacitated)', when: ['onHit', 'beforeAction'] },
  targetHurt: { ok: v => v === true, want: 'true (the target is missing hit points)', when: ['onHit', 'beforeAction'] },
  sneak: { ok: v => v === true, want: 'true (the attack roll had Advantage, or the target is near an ally and the roll had no Disadvantage)', when: ['onHit'] },
};
const TRAIT_DO = {
  gain: { ok: v => !!v && tStr(v.res) && (v.n === undefined || tNum(v.n)) && (v.cap === undefined || tNum(v.cap)) && (v.perUnused === undefined || (Array.isArray(v.perUnused) && v.perUnused.every(x => PARTS.indexOf(x) >= 0))),
          want: '{ res, n, perUnused: [move, bonus, action], cap }', res: v => v.res, ai: true },
  lose: { ok: v => !!v && tStr(v.res) && (v.n !== undefined ? tNum(v.n) : tNum(v.frac) && v.frac > 0 && v.frac <= 1) && (v.round === undefined || v.round === 'up' || v.round === 'down'),
          want: '{ res, n } or { res, frac, round: up|down }', res: v => v.res, ai: true },      // v2PointValue: what damage is expected to take from a held pool
  extraAttacks: { ok: v => !!v && tStr(v.pay) && (v.max === undefined || tNum(v.max)), want: '{ pay, max }', res: v => v.pay, when: ['beforeAction'], ai: true, optional: true },
  ignoreCover: { ok: v => v === true, want: 'true', when: ['beforeAction'], ai: true },
  noLongRangeDisadvantage: { ok: v => v === true, want: 'true', when: ['beforeAction'], ai: true },     // tSwing().noLong; the estimates read u.farShot
  ignoreLoading: { ok: v => v === true, want: 'true', when: ['beforeAction'], inert: 'loading is never modelled' },
  autoHit: { ok: tScope, want: '"first" or "all"', when: ['beforeAction'], ai: true },
  autoCrit: { ok: tScope, want: '"first" or "all"', when: ['beforeAction'], ai: true },
  ignoreResistance: { ok: tScope, want: '"first" or "all"', when: ['beforeAction'], ai: true },
  extraDamage: { ok: v => !!v && tDice(v.dice) && (v.type === undefined || typeof v.type === 'string'), want: '{ dice, type }', when: ['onHit'], ai: true },
  advantage: { ok: v => v === true, want: 'true', when: ['onSave', 'beforeAction', 'nearAttack', 'nearSave'] },
  reroll: { ok: v => v === 'must', want: '"must"', when: ['roll'] },
  coin: { ok: v => !!v && (v.p === undefined || (tNum(v.p) && v.p >= 0 && v.p <= 1)) && (v.heads === undefined || Array.isArray(v.heads)) && (v.tails === undefined || Array.isArray(v.tails)),
          want: '{ p, heads: [effects], tails: [effects] }', when: ['beforeAction'], ai: true, optional: true },
  burn: { ok: v => v === true, want: 'true', when: ['beforeAction'], ai: true },         // a coin's tails that burns is priced as nothing done (v2TraitValue)
  // v2: phases (simulated; the AI plays as if they were not there). `to` (where a word takes it): 'self' the holder, 'other' the scope's other creature
  heal: { ok: v => tObj(v) && tOnly(v, ['n', 'pct', 'to']) && (v.n !== undefined ? tDice(v.n) && v.pct === undefined : tPct(v.pct)) && tTo(v.to), want: '{ n (a number or dice) or pct (of its maximum), to: self|other }', to: v => v.to || 'self' },
  tempHp: { ok: v => tObj(v) && tOnly(v, ['n', 'to']) && tDice(v.n) && tTo(v.to), want: '{ n (a number or dice), to: self|other }', to: v => v.to || 'self' },
  flag: { ok: v => tStr(v) || (tObj(v) && tOnly(v, ['name', 'lasts']) && tStr(v.name) && (v.lasts === undefined || v.lasts === 'next')), want: 'a flag name, or { name, lasts: "next" } (until the end of its next turn)' },
  // G: a standing AC bonus while the passive trait's conditions hold (Formation)
  ac: { ok: tNum, want: 'a number added to its AC', when: ['passive'] },
  unflag: { ok: tStr, want: 'a flag name' },
  buff: { ok: tBuff, want: '{ ac, toHit, save (numbers), damage, damageReduction (dice), resist: [types] }: the rest of the fight' },
  fly: { ok: v => tNum(v) && v > 0, want: 'a flying speed in feet' },
  cleanse: { ok: v => v === true, want: 'true' },
  use: { ok: tStr, want: 'an action name', act: v => v },
  // v2: auras (and retaliation: damage to: 'other' on onDamaged)
  damage: { ok: v => tObj(v) && tOnly(v, ['dice', 'type', 'save', 'to']) && tDice(v.dice) && (v.type === undefined || typeof v.type === 'string') && tSave(v.save) && tToHeld(v.to),
            want: '{ dice, type, save: { ability: str|dex|con|int|wis|cha, dc, half }, to: other|self|held }', to: v => v.to || 'other', ai: true },
  bonus: { ok: tNum, want: 'a number added to the roll', when: ['onSave', 'nearAttack', 'nearSave'] },
  disadvantage: { ok: v => v === true, want: 'true', when: ['nearAttack', 'nearSave'], ai: true },
  // v2: marks and stacks on the other creature (they last the fight)
  mark: { ok: v => tObj(v) && tOnly(v, ['name', 'n', 'cap']) && tStr(v.name) && (v.n === undefined || tNum(v.n)) && (v.cap === undefined || tNum(v.cap)), want: '{ name, n, cap }', to: () => 'other', ai: true },
  unmark: { ok: tStr, want: 'a mark name', to: () => 'other', ai: true },
  // v2: interposing (allyDamaged: it takes an ally's hit instead)
  redirect: { ok: v => v === 'all' || v === 'half', want: '"all" or "half"', when: ['allyDamaged'], ai: true },
  // v2: movement (foeEnters: the foe that stepped in stops there, speed 0 until the end of its turn)
  stop: { ok: v => v === true || (tObj(v) && tOnly(v, ['save']) && !!v.save && tSave(v.save)), want: 'true, or { save: { ability, dc } } (stopped on a failed save)', when: ['foeEnters'], ai: true },
  // v2: absorption (beforeDamaged, before resistances): the damage of the types its dmgType names heals it instead; reduce takes n off
  // { share, temp, hurts }: that share of it, as temporary hit points, on top of the damage taken
  absorb: { ok: v => v === true || (tObj(v) && tOnly(v, ['share', 'temp', 'hurts']) && (v.share === undefined || (tNum(v.share) && v.share > 0 && v.share <= 1)) && (v.temp === undefined || v.temp === true) && (v.hurts === undefined || v.hurts === true)),
            want: 'true, or { share: 0-1, temp: true, hurts: true }', when: ['beforeDamaged'], ai: true },
  reduce: { ok: v => (tNum(v) && v > 0) || (tStr(v) && tDice(v)), want: 'a number of hit points, or dice', when: ['beforeDamaged', 'allyDamaged'], ai: true },   // allyDamaged: the ally takes that much less (Spirit Shield, Interception)
  // v2: conditional recharges: an action of its own by name, or 'all' of its limited ones
  recharge: { ok: tStr, want: 'an action name, a resource name, "Legendary Resistance", or "all"', act: v => v },
  // v2: effects on the other creature (a condition, a push), each with an optional save
  // immune: a success keeps this trait off that creature for the rest of the fight ("immune to this pit fiend's aura for 24 hours")
  condition: { ok: v => tObj(v) && tOnly(v, ['name', 'to', 'save', 'lasts', 'immune']) && tStr(v.name) && !!tCondName(v.name) && tTo(v.to) && tSave(v.save) &&
                 (v.lasts === undefined || T_LASTS.indexOf(v.lasts) >= 0) && !(v.lasts === 'save' && !v.save) && (v.immune === undefined || (v.immune === true && !!v.save)),
               want: `{ name: ${T_CONDS.join('|')}, save: { ability, dc }, lasts: ${T_LASTS.join('|')} (save needs a save), immune: true (needs a save), to }`, to: v => v.to || 'other' },
  push: { ok: v => tObj(v) && tOnly(v, ['ft', 'to', 'save']) && tNum(v.ft) && v.ft > 0 && tTo(v.to) && tSave(v.save), want: '{ ft, save: { ability, dc }, to }', to: v => v.to || 'other' },
  // the other creature's gear corrodes (Corrosive Form): a cumulative penalty to its nonmagical weapons' attack rolls, or its armor's AC, for the day; the weapon
  // is destroyed at `max`, the armor at AC 10 (corrodeOn, core.js)
  corrode: { ok: v => tObj(v) && tOnly(v, ['kind', 'n', 'max', 'to']) && (v.kind === 'weapon' || v.kind === 'armor') && (v.n === undefined || tNum(v.n)) && (v.max === undefined || tNum(v.max)) && tTo(v.to),
             want: '{ kind: weapon|armor, n, max, to }', to: v => v.to || 'other', ai: true },
  // L: a bonus on that creature's next attack roll ("each time it is hit, the attacker gains a +2 bonus to its next attack roll"); vs: only one at the holder
  nextAttack: { ok: v => tObj(v) && tOnly(v, ['n', 'to', 'vs']) && tDice(v.n) && tTo(v.to) && (v.vs === undefined || v.vs === 'holder'), want: '{ n (a number or dice), to: other|self, vs: "holder" }', to: v => v.to || 'other', ai: true },
  // the last of the SRD (docs/ai-v2.md "The last of the SRD", 2): a speed change ("its Speed decreases by 20 feet until the end of its next turn": Freeze),
  // a grab ("A Huge or smaller creature adhered to the mimic has the Grappled condition (escape DC 13). Ability checks made to escape this grapple have Disadvantage")
  speed: { ok: v => tObj(v) && tOnly(v, ['ft', 'lasts', 'to']) && tNum(v.ft) && v.ft !== 0 && (v.lasts === undefined || ['next', 'round', 'fight'].indexOf(v.lasts) >= 0) && tTo(v.to),
           want: '{ ft (added to its speed, negative to slow), lasts: next|round|fight, to }', to: v => v.to || 'self', ai: true },
  // K (Violana's Pull Back): the holder moves up to ft without provoking opportunity attacks, to the square its AI picks (or stays); none with a
  // speed of 0; away: only farther from the other creature (freeShift, traits.js)
  shift: { ok: v => tObj(v) && tOnly(v, ['ft', 'away']) && tNum(v.ft) && v.ft >= 5 && (v.away === undefined || typeof v.away === 'boolean'), want: '{ ft, away: true (only farther from the other creature) }', ai: true },
  grapple: { ok: v => tObj(v) && tOnly(v, ['escape', 'dis', 'maxSize', 'to']) && tNum(v.escape) && (v.dis === undefined || typeof v.dis === 'boolean') && (v.maxSize === undefined || SIZES.indexOf(v.maxSize) >= 0) && (v.to === undefined || v.to === 'other'),
             want: '{ escape (its DC), dis: true (escape checks at Disadvantage), maxSize, to: other }', to: () => 'other', ai: true },
};
const tList = o => Object.keys(o).join(', ');
/* what is wrong with these traits, in words (an empty list: nothing). ext is the creature's ext; actions (optional) are checked for ext.req */
function validateTraits(ext, actions) {
  const out = [], ex = ext || {}, pools = ex.resources && typeof ex.resources === 'object' ? ex.resources : {};
  if (ex.traitsV !== undefined && !(ex.traitsV === TRAITS_VERSION)) out.push(`Custom mechanics: version ${ex.traitsV} is not one this Forge reads (it reads ${TRAITS_VERSION})`);
  const pool = (res, where) => { if (tStr(res) && !pools[res]) out.push(`${where}: no resource "${res}" (add it under Resources)`); };
  const conds = (list, when, where) => {
    if (!Array.isArray(list)) { out.push(`${where}: "if" must be a list of conditions`); return; }
    list.forEach((c, j) => {
      if (!c || typeof c !== 'object' || Array.isArray(c)) { out.push(`${where}, condition ${j + 1}: not an object`); return; }
      for (const k in c) {
        const w = TRAIT_IF[k];
        if (!w) { out.push(`${where}: unknown condition "${k}" (known: ${tList(TRAIT_IF)})`); continue; }
        if (!w.ok(c[k])) out.push(`${where}: condition "${k}" must be ${w.want}`);
        else if (w.res) pool(w.res(c[k]), where);
        else if (w.list) conds(c[k], when, where + ' (any)');            // any: each of its conditions is checked as one of the list
        if (w.when && when && w.when.indexOf(when) < 0) out.push(`${where}: condition "${k}" only works with when: ${w.when.join(' or ')}`);
        if (w.other && (when === null || TRAIT_OTHER.indexOf(when) < 0)) out.push(`${where}: condition "${k}" is about another creature, and ${when ? 'when: ' + when : 'an action precondition'} has none (it has one with ${TRAIT_OTHER.join(', ')})`);
      }
    });
  };
  const effects = (list, when, where, inCoin, optional) => {
    if (!Array.isArray(list) || (!inCoin && !list.length)) { out.push(`${where}: "do" must be a list of effects`); return; }
    list.forEach((e, j) => {
      const keys = e && typeof e === 'object' && !Array.isArray(e) ? Object.keys(e) : null;
      if (!keys || keys.length !== 1) { out.push(`${where}, effect ${j + 1}: each effect is an object with one word, like { "gain": … }`); return; }
      const k = keys[0], w = TRAIT_DO[k];
      if (!w) { out.push(`${where}: unknown effect "${k}" (known: ${tList(TRAIT_DO)})`); return; }
      if (!w.ok(e[k])) { out.push(`${where}: effect "${k}" must be ${w.want}`); return; }
      if (w.res) pool(w.res(e[k]), where);
      if (w.when && when && w.when.indexOf(when) < 0) out.push(`${where}: effect "${k}" only works with when: ${w.when.join(' or ')}`);
      else if (when === 'passive' && !w.when) out.push(`${where}: when: passive takes only ac (a standing state); "${k}" needs an event`);
      if (w.to && w.to(e[k]) === 'other' && TRAIT_OTHER.indexOf(when) < 0) out.push(`${where}: effect "${k}" is aimed at another creature (to: other), and when: ${when} has none (it has one with ${TRAIT_OTHER.join(', ')})`);
      if (w.act && actions) { const nm = String(w.act(e[k])).trim().toLowerCase(); if (nm !== 'all' && nm !== 'legendary resistance' && !Object.keys(pools).some(p => p.trim().toLowerCase() === nm) && !actions.some(a => a && String(a.name || '').replace(/ \(L\d\)$/, '').trim().toLowerCase() === nm)) out.push(`${where}: effect "${k}" names "${w.act(e[k])}", which is not one of its actions`); }
      if (k === 'gain' && e[k].perUnused && when !== 'turnEnd') out.push(`${where}: "perUnused" only works with when: turnEnd`);
      if (k === 'coin') {
        if (inCoin) out.push(`${where}: a coin inside a coin`);
        else { effects(e.coin.heads || [], when, where + ' (heads)', true); effects(e.coin.tails || [], when, where + ' (tails)', true); }
      }
    });
    if (optional && !list.some(e => e && typeof e === 'object' && Object.keys(e).some(k => TRAIT_DO[k] && TRAIT_DO[k].optional))) out.push(`${where}: "optional" only works with a word the AI decides (coin, extraAttacks)`);
  };
  if (ex.traits !== undefined) {
    if (!Array.isArray(ex.traits)) out.push('Custom mechanics: ext.traits must be a list');
    else ex.traits.forEach((t, i) => {
      const where = `Trait ${i + 1}${t && tStr(t.name) ? ` ("${t.name}")` : ''}`;
      if (!t || typeof t !== 'object' || Array.isArray(t)) { out.push(`${where}: not an object`); return; }
      for (const k in t) if (TRAIT_KEYS.indexOf(k) < 0) out.push(`${where}: unknown key "${k}" (known: ${TRAIT_KEYS.join(', ')})`);
      if (TRAIT_WHEN.indexOf(t.when) < 0) out.push(`${where}: unknown trigger "${t.when}" (known: ${TRAIT_WHEN.join(', ')})`);
      if (t.once !== undefined && TRAIT_ONCE.indexOf(t.once) < 0) out.push(`${where}: "once" must be ${TRAIT_ONCE.map(x => '"' + x + '"').join(', ')}`);
      if (t.optional !== undefined && typeof t.optional !== 'boolean') out.push(`${where}: "optional" must be true or false`);
      if (t.reaction !== undefined && typeof t.reaction !== 'boolean') out.push(`${where}: "reaction" must be true or false`);
      if (t.if !== undefined) conds(t.if, t.when, where);
      if (TRAIT_NEAR.indexOf(t.when) >= 0 && !(Array.isArray(t.if) && t.if.some(c => c && typeof c === 'object' && tNum(c.within)))) out.push(`${where}: when: ${t.when} needs a "within" condition (how far it reaches, in feet)`);
      effects(t.do, t.when, where, false, t.optional === true);
    });
  }
  (actions || []).forEach(a => { if (a && a.ext && a.ext.req !== undefined) conds(a.ext.req, null, `Action "${a.name || '?'}" (requires)`); });
  return out;
}
/* the valid traits by trigger ({ turnEnd: [trait…], … }), or null when there are none */
function compileTraits(ext) {
  const ex = ext || {};
  if (!Array.isArray(ex.traits) || !ex.traits.length || (ex.traitsV !== undefined && ex.traitsV !== TRAITS_VERSION)) return null;
  let out = null;
  ex.traits.forEach((t, i) => {
    if (validateTraits({ resources: ex.resources, traits: [t] }).length) return;      // an invalid trait is skipped whole, never half-run
    out = out || {};
    (out[t.when] = out[t.when] || []).push(Object.assign({ idx: i }, t, { if: t.if || [] }));
  });
  return out;
}
/* what v2 does with each trait: 'planned' when every word it uses is scored, otherwise the words it only simulates */
function traitAiWords(t) {
  const words = [];
  const walk = list => (list || []).forEach(e => { if (!e || typeof e !== 'object') return; for (const k in e) { words.push(k); if (k === 'coin') { walk(e.coin.heads); walk(e.coin.tails); } } });
  walk(t && t.do);
  return { scored: words.filter(k => TRAIT_DO[k] && TRAIT_DO[k].ai), only: words.filter(k => TRAIT_DO[k] && !TRAIT_DO[k].ai), inert: words.filter(k => TRAIT_DO[k] && TRAIT_DO[k].inert).map(k => k + ': ' + TRAIT_DO[k].inert) };
}
/* Phase 11 (docs/ai-v2.md): the maneuvers every creature has without a statblock line. Grapple and Shove are a party member's Unarmed
   Strike options (one attack of its Attack action); Help is anyone's action; Escape is offered to a grappled creature. Never in u.actions,
   never exported. */
const manAct = (kind, name) => ({ id: '_man:' + kind, name, man: kind, type: 'man', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, target: 'enemy', _range: kind === 'escape' ? 120 : 5, ext: {} });
const ESCAPE_ACT = manAct('escape', 'Escape');
const DETACH_ACT = manAct('detach', 'Detach');        // pull off what is attached to it (attachOn; "The last of the SRD", 5)
// put out the fire on itself: the action, then Prone (Burning; docs/ai-v2.md "Burning and jumps")
const EXTINGUISH_ACT = Object.assign(manAct('extinguish', 'Put out the flames'), { target: 'self', _range: 0 });
function manActsOf(u) { return (u.isPC ? [manAct('grapple', 'Grapple'), manAct('shove', 'Shove')] : []).concat([manAct('help', 'Help')]); }
/* an attack's long range (ext.longRange, from "range 30/120 ft." or a sheet's weapon): only an attack roll used at range (a normal range over
   10 ft, not a melee swing, not a spell), and only past its normal range; 0 when it has none (docs/ai-v2.md "Long range and the next turn's attack") */
function longRangeOf(a, near) {
  const L = a && a.ext && +a.ext.longRange;
  return L > near && near > 10 && a.type === 'atk' && !a.useSaves && !a._spell && !a.ext.melee && !a.ext.innateSpell && !a.ext.area ? L : 0;
}
/* does any of its custom mechanics take away long range's Disadvantage (the trait word noLongRangeDisadvantage, Sharpshooter)? For the estimates;
   the roll itself reads the swing's traits (tSwing) */
/* "She casts a cantrip, or a spell using a spell slot of 3rd level or lower" (ext.castAny: { max, cantrip, only, perLevel }, on a legendary or bonus action;
   docs/ai-v2.md "Fanmade statblocks, round 3"): one copy per spell it casts with its action that fits, in that slot. A spellbook copy spends the slot; a spell with
   its own uses ("2/day each") becomes a pool both draw on, so a use is a use wherever it goes. only: these spell names; perLevel: a legendary action a level */
function castAnyActs(acts) {
  const pools = {}, out = acts.filter(a => !(a.ext && a.ext.castAny));
  for (const h of acts) {
    const C = h.ext && h.ext.castAny;
    if (!C) continue;
    out.slice().forEach((a, i) => {
      if (a.actionSlot !== 0 || !(a._spell || (a.ext && a.ext.innateSpell)) || (a.ext && a.ext.castOf)) return;
      const lim = freqKind(a.freq) !== 'at will', lv = a._spell ? a._spell.level : a.ext.innateLevel !== undefined ? +a.ext.innateLevel || 0 : lim ? 1 : 0;
      if (lv ? lv > (C.max || 0) : !C.cantrip) return;
      if (Array.isArray(C.only) && C.only.indexOf(String(a.name || '').toLowerCase()) < 0) return;
      let src = a;
      if (!a._spell && lim && !a.ext.resource) {
        pools[a.name] = { uses: a.freq === '1/day' ? 1 : +a.freq.uses || 1, reset: freqKind(a.freq) === 'sr' ? 'sr' : 'lr' };
        src = Object.assign({}, a, { freq: 'at will', ext: Object.assign({}, a.ext, { resource: a.name }) });
        out[i] = src;
      }
      const ext = Object.assign({}, src.ext, { castOf: h.name, wtOnly: true });
      if (a._spell && lv) ext.maxSlot = C.max;
      const cost = C.perLevel ? Math.max(1, lv) : h.ext.legendaryCost || 1;
      if (cost > 1) ext.legendaryCost = cost;
      out.push(Object.assign({}, src, { id: h.id + ':' + src.id, name: src.name + ' (' + h.name + ')', actionSlot: h.actionSlot, ext }));
    });
  }
  return { actions: out, pools };
}
const farShotOf = ex => !!(ex && Array.isArray(ex.traits) && ex.traits.some(t => t && Array.isArray(t.do) && t.do.some(e => e && typeof e === 'object' && 'noLongRangeDisadvantage' in e)));
/* a pool's number at the start of a fight: `start` when the pool says (Patience: 0), else full */
const poolStart = r => (r && tNum(r.start) ? Math.max(0, r.start) : +(r && r.uses) || 0);
function makeUnit(tpl, team, idx, count, isPC) {
  const ex = tpl.ext || {};
  const sb = spellbookOf(tpl);
  const baseActs = (tpl.actions || []).filter(a => !(sb && a.ext && a.ext.fromSpellbook) && !(a.ext && a.ext.wtSkip));   // wtSkip: export-only stand-ins for features simulated natively here
  let actions0 = baseActs.map(finalizeAction).filter(Boolean).concat(sb ? spellActions(sb) : []);
  let anyRes = null;                               // the pools "casts a spell" options share with the spells they copy (castAnyActs)
  if (actions0.some(a => a.ext && a.ext.castAny)) { const c = castAnyActs(actions0); actions0 = c.actions; anyRes = c.pools; }
  const actions = actions0.concat(reduceActs(actions0)).map(a => {
    const r = inferRange(a), lr = longRangeOf(a, r.range);
    // a long range (docs/ai-v2.md "Long range and the next turn's attack"): it reaches that far, with Disadvantage past _near (attackRoll, hitChance)
    return Object.assign({}, a, lr ? { _range: lr, _near: r.range, _rangeInferred: r.inferred } : { _range: r.range, _rangeInferred: r.inferred });
  });
  const u = {
    uid: team + ':' + tpl.id + ':' + idx,
    key: team + '|' + tpl.id + '|' + idx,
    tplId: tpl.id,
    name: count > 1 ? tpl.name + ' ' + (idx + 1) : tpl.name,
    team, isPC,
    tpl, actions,
    maxHp: tpl.hp, hp: tpl.hp, temp: 0, tempTimed: false,
    baseAC: tpl.AC, saveBonus: tpl.saveBonus || 0,
    saves: ex.saves && typeof ex.saves === 'object' ? ex.saves : null,     // { str, dex, con, int, wis, cha }
    fly: typeof ex.fly === 'number' && ex.fly > 0 ? ex.fly : 0,
    climb: typeof ex.climb === 'number' && ex.climb > 0 ? ex.climb : 0,
    swim: typeof ex.swim === 'number' && ex.swim > 0 ? ex.swim : 0,        // a Swim Speed: deep water is not difficult for it (roughAt)
    burrow: typeof ex.burrow === 'number' && ex.burrow > 0 ? ex.burrow : 0,  // a Burrow Speed: it can move under the board (docs/ai-v2.md "Burrowing"; digTo)
    digRock: +ex.digRock || 0,                                              // it burrows through walls: the cost of a wall square (Tunneler 2, Earth Glide 1); 0 goes round
    // a bonus action that moves it (docs/ai-v2.md "The rest of the SRD"): 'speed' (a bonus Dash: Deathless Agility) or the feet it adds (Leap: 30 ft for 10, so 20)
    bonusMove: ex.bonusMove === 'speed' || +ex.bonusMove > 0 ? ex.bonusMove : 0, bonusMoveName: ex.bonusMoveName || 'a bonus move',
    // the bonus move's Disengage at once (Hasten), the action whose uses it spends (a recharge), where it may start ('water': Aquatic Charge); "The last of the SRD", 4
    bonusMoveDis: !!ex.bonusMoveDis, bonusMoveAct: ex.bonusMoveAct ? String(ex.bonusMoveAct) : null, bonusMoveIn: ex.bonusMoveIn === 'water' ? 'water' : null,
    // its own jump (docs/ai-v2.md "Burning and jumps"; grid.js jumpReach): feet across and up, the movement it costs (0: a foot a foot), a bonus action
    // once a turn (Leap), the feet it must have moved first (Running Leap)
    jump: ex.jump && +ex.jump.long > 0 ? { long: +ex.jump.long, high: Math.max(0, +ex.jump.high || 0), cost: Math.max(0, +ex.jump.cost || 0), bonus: !!ex.jump.bonus, run: Math.max(0, +ex.jump.run || 0), name: String(ex.jump.name || 'Leap') } : null,
    // sharing spaces (docs/ai-v2.md "Sharing and passing through spaces"): a swarm occupies another's space and vice versa; an incorporeal creature passes
    // through others; an elemental's form enters a creature's (or an enemy's) space and stops there. passFoes: hostile spaces don't block it; stopIn: where it may end
    // ('any' | 'enemy'); hostsOthers: anyone may enter and end in its space; noHeal: regains no HP; enterHit: damage the first time on a turn it enters a creature's space
    passFoes: !!(ex.swarm || ex.incorporeal || ex.enterSpace),
    stopIn: ex.swarm ? 'any' : ex.enterSpace === 'any' ? 'any' : ex.enterSpace ? 'enemy' : null,
    hostsOthers: !!ex.swarm,
    noHeal: !!ex.noHeal,
    enterHit: ex.enterHit && ex.enterHit.dice ? ex.enterHit : null,
    split: ex.split && ex.split.sizes ? ex.split : null,                    // Split (Ochre Jelly, Black Pudding): splitUp in core.js
    hover: !!ex.hover,                                                     // can stay up when knocked prone or stopped
    alt: 0,                                                                 // height above the ground under it, in 5-ft steps (flyers only)
    noOA: !!ex.noOpportunityAttacks,
    agile: !!ex.agile,                                                      // Agile: no move out of a foe's reach provokes (Flyby on the ground too)
    flyby: !!ex.flyby,                                                 // Flyby: its flights out of a foe's reach provoke nothing (docs/ai-v2.md "Strike, then step back")
    closeShot: !!ex.closeShot,                                              // Trained Shooter: ranged attacks within 5 ft of a foe have no disadvantage
    farShot: farShotOf(ex),                                                 // Sharpshooter's Long Shots (the trait word noLongRangeDisadvantage), for the estimates
    warCaster: !!ex.warCaster,                                              // advantage on concentration saves
    meleeHitNoOA: !!ex.meleeHitNoOA,                                        // Trained Fighter: no opportunity attack from a creature it hit with a melee attack this turn
    followThrough: ex.followThrough && ex.followThrough.dice ? ex.followThrough : null,   // once a turn, the second hit on one target: { dice, type }
    pushLuck: ex.pushLuck && ex.pushLuck.dice ? ex.pushLuck : null,        // Push Your Luck: reroll its own missed attack roll for { dice } damage to itself
    // reroll a failed save; res: paid from a pool (Disciplined Survivor's Focus Point) instead of its own uses
    indomitable: ex.indomitable && (ex.indomitable.uses || ex.indomitable.res) ? { uses: +ex.indomitable.uses || 0, bonus: +ex.indomitable.bonus || 0, res: ex.indomitable.res || '', cost: +ex.indomitable.cost || 1, name: ex.indomitable.name || 'Indomitable' } : null,
    elusive: !!ex.elusive,                                                  // Elusive (Rogue 18): no attack roll against it has Advantage while it can act
    strokeLuck: typeof ex.strokeLuck === 'string' && ex.strokeLuck ? ex.strokeLuck : '',   // Stroke of Luck (Rogue 20): the pool (ext.resources) of its one use
    deathStrike: +ex.deathStrike || 0,                                      // Death Strike (Assassin 17): the Con save's DC
    disciple: !!ex.disciple, blessedHealer: !!ex.blessedHealer, healMax: !!ex.healMax,   // Life Domain: Disciple of Life, Blessed Healer, Supreme Healing (Phase 15)
    apotheosis: !!ex.apotheosis, spellRecall: !!ex.spellRecall,               // Arcane Apotheosis (Sorcerer 20), Boon of Spell Recall (Phase 15)
    brutal: ex.brutal && ex.brutal.dice ? { dice: String(ex.brutal.dice) } : null,   // Brutal Strike (Barbarian 9): its extra dice
    might: +ex.might || 0,                                                    // Indomitable Might (Barbarian 18): the Strength score, a floor on Strength saves
    retal: (tpl.actions || []).some(a => a && a.ext && (a.ext.retaliate || a.ext.vengeance)),   // Retaliation / Soul of Vengeance reactions (counterAttack)
    // Phase 15 step 9: Undying Sentinel (HP on the drop, from a pool), Relentless Avenger (an opportunity attack's hit stops), Studied Attacks,
    // Heroic Warrior, Survivor's Defy Death, Relentless (a free d8 maneuver a turn), Eldritch Strike, Boon of Combat Prowess (a miss → a hit a turn)
    undying: ex.undying && (+ex.undying.hp > 0 || ex.undying.half || ex.undying.bare) ?{ hp: +ex.undying.hp || 0, half: !!ex.undying.half, res: String(ex.undying.res || 'Undying Sentinel') } : null,   // half: Last Stand (Boon of Recovery)
    oaStop: !!ex.oaStop, studied: !!ex.studied, heroicW: !!ex.heroicWarrior, defyDeath: !!ex.defyDeath, relentlessMan: !!ex.relentlessMan,
    eldritchStrike: !!ex.eldritchStrike, prowess: !!ex.prowess,
    metabolism: ex.metabolism || null, magicalCunning: !!ex.magicalCunning, cunningUsed: false, stepDis: !!ex.stepDis, withdrew: -1,
    saveAdvVs: Array.isArray(ex.saveAdvVs) ? ex.saveAdvVs.map(c => String(c).toLowerCase()) : [],                          // Advantage on saves against these conditions
    // 2024 feats (docs/ai-v2.md "2024 coverage"): Savage Attacker, Speedy, Mounted Combatant, Mage Slayer, Shield Master, Inspiring Leader, Musician
    savage: !!ex.savageAttacker, oaDis: !!ex.oaDis, mountedAdv: !!ex.mountedAdv, mageSlayer: !!ex.mageSlayer, guardedMind: ex.guardedMind || '',
    interpose: !!ex.interpose, inspire: ex.inspire > 0 ? +ex.inspire : 0, musician: ex.musician > 0 ? +ex.musician : 0,
    // 2024 subclass features: Horde Breaker, Precision Attack and Guided Strike, Cutting Words, Warding Flare, Arcane Ward, Dark One's Blessing, temporary HP of its own
    hordeBreaker: !!ex.hordeBreaker, toHitBoost: Array.isArray(ex.toHitBoost) ? ex.toHitBoost : null, cutting: ex.cutting || null, flare: ex.wardingFlare || '',
    wardMax: ex.arcaneWard > 0 ? +ex.arcaneWard : 0, killTemp: ex.killTemp > 0 ? +ex.killTemp : 0, vigor: ex.vigor > 0 ? +ex.vigor : 0,
    // Improved Warding Flare's temporary HP, Restore Balance's pool, Portent's dice a day
    flareTemp: ex.wardingFlare && ex.flareTemp ? String(ex.flareTemp) : '', restore: ex.restoreBalance || '', portent: ex.portent > 0 ? +ex.portent : 0, portentDice: null,
    omenOn: !!ex.cosmicOmen, omen: null, starSwap: !!ex.starSwap,     // Cosmic Omen (Weal or Woe for the day), Twinkling Constellations (docs/ai-v2.md "Phase 13b as built")
    saveAdvAb: Array.isArray(ex.saveAdvAbilities)&& ex.saveAdvAbilities.length ? ex.saveAdvAbilities.map(a => String(a).toLowerCase()) : null,   // Advantage on every save with these abilities (Gnomish Cunning)
    resMax: anyRes ? Object.assign({}, ex.resources, anyRes) : ex.resources && typeof ex.resources === 'object' ? ex.resources : null,                                        // shared pools: { 'Superiority Dice': { uses, reset, regainOnInit } }                                        // "can't make opportunity attacks"
    critOn: typeof ex.critRange === 'number' && ex.critRange >= 15 && ex.critRange < 20 ? ex.critRange : 20,   // Champion: weapon crits on 19–20
    dmgMods: dmgModsOf(ex),                                                 // { resist, immune, vulnerable } by damage type, or null
    condImmune: Array.isArray(ex.condImmune) ? ex.condImmune.map(c => String(c).toLowerCase()) : [],     // climb speed: scales ledges with no check and no extra cost
    sneak: ex.sneakAttack && ex.sneakAttack.dice ? ex.sneakAttack : null,   // { dice: '2d6', assassinate: 4 }
    assassinate: !!ex.assassinate,                                          // advantage vs anyone who hasn't acted yet, round 1
    luckMax: typeof ex.luck === 'number' ? ex.luck : 0,
    legResMax: typeof ex.legendaryResistance === 'number' ? ex.legendaryResistance : 0,
    legResName: typeof ex.legResName === 'string' && ex.legResName ? ex.legResName : '',   // the same rule under another name (Lucky Seam), for the log   // Legendary Resistance uses per day                     // Lucky feat points per long rest
    steadyAim: !!ex.steadyAim,
    packTactics: !!ex.packTactics,                                          // advantage when an ally is next to the target
    speed: Math.max(typeof ex.speed === 'number' ? ex.speed : 30, typeof ex.fly === 'number' ? ex.fly : 0),
    size: ex.size || 'Medium',
    n: footOf(ex.size),
    blindsight: !!ex.blindsight, elvenAccuracy: !!ex.elvenAccuracy,
    senses: sensesOf(ex),                                                   // ranges in feet (docs/ai-v2.md "Phase 10")
    sunSens: ex.sunSens ? 3 : ex.lightSens ? 2 : 0,                         // Disadvantage on attack rolls in light this bright or brighter (lightOn): Sunlight Sensitivity 3, Light Sensitivity 2 (bright)
    invis: !!ex.invisible, reactive: !!ex.reactive,                        // always Invisible (Invisible Stalker); a Reaction on every turn (Marilith's Reactive)
    // the last of the SRD (docs/ai-v2.md "The last of the SRD", 2): attacks against it at Disadvantage while it can act (Blurred Form); damage for each
    // 5 ft it moves in water (Water Susceptibility: { dice, type }); ranged spell attacks and Magic Missile turned (Reflective Carapace: { p })
    blurred: !!ex.blurred, waterHurt: ex.waterHurt && ex.waterHurt.dice ? { dice: String(ex.waterHurt.dice), type: String(ex.waterHurt.type || 'cold') } : null,
    // (reflect.on 'save': only a spell attack that misses it or a spell it saves against turns back; docs/ai-v2.md "Fanmade statblocks, round 2")
    reflect: ex.reflect && +ex.reflect.p > 0 ? { p: +ex.reflect.p, on: ex.reflect.on === 'save' ? 'save' : '' } : null,
    // the same section: Freedom of Movement, an aura that stops healing, damage of a melee hit sent back, Antimagic Susceptibility, Rampage
    freeMove: !!ex.freeMove, dispelWeak: !!ex.dispelWeak,
    noHealAura: ex.noHealAura && +ex.noHealAura.within > 0 ? { within: +ex.noHealAura.within, spare: !!ex.noHealAura.spare, not: Array.isArray(ex.noHealAura.not) ? ex.noHealAura.not : null, name: String(ex.noHealAura.name || 'an aura') } : null,
    reflectHurt: ex.reflectHurt && ex.reflectHurt.ability ? { ability: String(ex.reflectHurt.ability), type: String(ex.reflectHurt.type || 'force'), name: String(ex.reflectHurt.name || 'Reflection') } : null,
    rampage: ex.rampage ? { attack: String(ex.rampage.attack || ''), bonus: !!ex.rampage.bonus, still: !!ex.rampage.still, react: !!ex.rampage.react, name: String(ex.rampage.name || 'Rampage') } : null,
    glow: ex.glow && typeof ex.glow.bright === 'number' ? { bright: ex.glow.bright, dim: ex.glow.dim || 0 } : null,     // Illumination: the light it sheds (grid.js lightMap)
    // a light it lights and puts out (ext.glowSwitch, Ignited Illumination: out at the start; a glowToggle action switches u.glow) and an aura of
    // its body that is a zone (ext.auraZone, Aberrant Ground: board.js auraZones); docs/ai-v2.md "The last of the SRD", 3
    glowSwitch: ex.glowSwitch && typeof ex.glowSwitch.bright === 'number' ? { bright: ex.glowSwitch.bright, dim: ex.glowSwitch.dim || 0 } : null,
    auraZone: ex.auraZone && +ex.auraZone.size > 0 ? { name: String(ex.auraZone.name || 'Aura'), size: +ex.auraZone.size, rough: +ex.auraZone.rough || 1 } : null,
    passive: typeof ex.passive === 'number' ? ex.passive : 10 + (ex.scores && !tpl.class && typeof ex.scores.wis === 'number' ? Math.floor((ex.scores.wis - 10) / 2) : 1),   // passive Perception: finds a hidden creature
    sentinel: !!ex.sentinel, hew: !!ex.hew, evasion: ex.evasion === 'all' ? 'all' : !!ex.evasion, noShape: !!ex.noShape, songOfRest: +ex.songOfRest || 0,       // Sentinel, Great Weapon Master's Hew (docs/ai-v2.md "Phase 9"); Song of Rest's die at a short rest (Phase 14)
    protectors: !!ex.protectors, auraImmune: ex.auraImmune && Array.isArray(ex.auraImmune.conds) ? ex.auraImmune : null,   // Ancestral Protectors, Aura of Courage
    // docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership": spells that do nothing to it, effects that turn undead, an always-on die for its side
    spellWard: ex.spellWard && typeof ex.spellWard.level === 'number' ? { level: ex.spellWard.level, atkDis: !!ex.spellWard.atkDis } : null,
    turnWard: Array.isArray(ex.turnWard) && ex.turnWard.length ? ex.turnWard : null,
    lead: ex.lead && ex.lead.dice ? { dice: String(ex.lead.dice), within: +ex.lead.within || 30 } : null,
    // docs/ai-v2.md "Fanmade statblocks, round 3": Advantage against the targets it names (rolls.js advFits), critical hits that are normal ones against it,
    // more of the dice on its own, Advantage on escaping a grapple, hit points when it drops a creature
    advOn: Array.isArray(ex.advOn) && ex.advOn.length ? ex.advOn : null, critProof: !!ex.critProof, critDice: +ex.critDice || 0, escapeAdv: !!ex.escapeAdv,
    killHeal: ex.killHeal && ex.killHeal.n ? { n: ex.killHeal.n, temp: !!ex.killHeal.temp } : null,
    initBonus: typeof ex.initBonus === 'number' ? ex.initBonus : 0,
    initAdv: !!ex.initAdvantage,
    dexAdv: !!ex.dexSaveAdvantage,                                          // Danger Sense: advantage on Dex saves while it can see and act
    dashFree: ex.dashFree || null,                                                 // Bubble Dash: { name, in: 'water' }: its Dash provokes nothing (dashFreeOk)
    berserk: ex.berserk || null,                                                  // Berserk (the golems): { die, on, untilHealed } (berserkTick, encounter.js)
    frenzy: !!ex.frenzy,                                                          // Berserker: the first hit each turn while raging adds d6s (docs/ai-v2.md "Phase 8", 6)
    brutalCrit: typeof ex.brutalCritical === 'number' ? ex.brutalCritical : 0,   // extra weapon dice on a melee crit
    relentless: ex.relentlessRage && +ex.relentlessRage.hp > 0 ? { hp: +ex.relentlessRage.hp } : null,   // drops to this many HP instead of 0 while raging (Con save)
    undeadFort: ex.undeadFortitude ? { radiant: !(ex.undeadFortitude && ex.undeadFortitude.radiant === false), crit: !(ex.undeadFortitude && ex.undeadFortitude.crit === false) } : null,                                       // Zombie: a Con save (DC 5 + damage) at 0 HP leaves it at 1 (not Radiant, not a crit)
    relentlessMon: ex.relentless && +ex.relentless.max > 0 ? { max: +ex.relentless.max } : null,   // a monster's Relentless: damage of at most max that would drop it to 0 leaves it at 1, once a fight
    // Multiple Heads (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): headsN living heads, oaHeads the extra reactions left for opportunity attacks
    heads: ex.heads && +ex.heads.n > 0 ? { n: +ex.heads.n, dmg: +ex.heads.dmg || 0, grow: +ex.heads.grow || 0, stopBy: (ex.heads.stopBy || []).map(s => String(s).toLowerCase()), heal: +ex.heads.heal || 0, healPer: ex.heads.healPer === 'head' ? 'head' : 'grow', oa: !!ex.heads.oa } : null,
    headsN: ex.heads && +ex.heads.n > 0 ? +ex.heads.n : 0,
    oaHeads: ex.heads && ex.heads.oa && +ex.heads.n > 1 ? +ex.heads.n - 1 : 0,
    redirect: ex.redirectAttack && +ex.redirectAttack.within > 0 ? { within: +ex.redirectAttack.within, sizes: (ex.redirectAttack.sizes || []).map(String), kind: String(ex.redirectAttack.kind || '').toLowerCase(), sees: ex.redirectAttack.sees !== false } : null,   // Redirect Attack (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs")
    escapeBonus: (ex.escapeBonus !== undefined && ex.escapeBonus !== '') ? Number(ex.escapeBonus) : (tpl.saveBonus || 0),
    athletics: typeof ex.athletics === 'number' ? ex.athletics : ((ex.escapeBonus !== undefined && ex.escapeBonus !== '') ? Number(ex.escapeBonus) : (ex.saves && typeof ex.saves.str === 'number' ? ex.saves.str : (tpl.saveBonus || 0))),
    legendaryMax: typeof ex.legendaryActions === 'number' ? ex.legendaryActions : 3,
    hasLegendary: actions.some(a => a.actionSlot === 2),
    dpr: avgPerTurn(actions),
    uses: new Map(),           // day-persistent limited uses
    x: 0, y: 0,
  };
  if (sb) {
    u.slotsMax = Array.from({ length: 9 }, (_, i) => Math.max(0, parseInt((sb.slots || [])[i], 10) || 0));
    u.slots = u.slotsMax.slice();
    u.slotReset = sb.slotReset === 'sr' ? 'sr' : 'lr';
    u.conSave = typeof sb.conSave === 'number' ? sb.conSave : (u.saves && typeof u.saves.con === 'number' ? u.saves.con : u.saveBonus);
    u.hasSpells = true;
    u.casterKind = casterKind(tpl);
    u.recovery =sb.recovery && sb.recovery.levels ? sb.recovery : null;   // e.g. Arcane Recovery { levels: 2, maxSlot: 5, restores: [actionId] }
  }
  u.baseFly = u.fly; u.baseClimb = u.climb;
  u.hd = isPC ? hitDiceOf(tpl) : null;      // Hit Dice left for short rests (day.js)
  // "takes one additional action" (Action Surge) sits outside the normal action lists: it's used at the end of a turn
  u.surges = u.actions.filter(a => a.ext && a.ext.extraAction);
  if (u.surges.length) { u.actions = u.actions.filter(a => !u.surges.includes(a)); u.surges.forEach(a => initUses(u, a)); }
  if (u.resMax) for (const k in u.resMax) u.uses.set('res:' + k, poolStart(u.resMax[k]));
  u.traits = compileTraits(ex);                     // custom mechanics (docs/custom-mechanics.md); null for nearly everyone
  // the trait word `used` ("if it used Hasten this turn"; docs/ai-v2.md "Monsters that do weirder things", 1): spend records each action's turn in u.usedAt
  u.usesUsed = /"used":/.test(JSON.stringify(u.actions.map(a => a.ext && a.ext.req || null).concat([ex.traits || null])));
  u.usedAt = u.usesUsed ? {} : null;
  // the actions its own actions wait on (ext.req `used`), lower case: v2Turn weighs the turn with each one taken first (u.usedGates; null without)
  const gates = [];
  for (const a of u.actions) for (const c of (a.ext && a.ext.req) || []) if (c && typeof c.used === 'string' && gates.indexOf(c.used.toLowerCase()) < 0) gates.push(c.used.toLowerCase());
  u.usedGates = gates.length ? gates : null;
  // Regeneration: a passive self heal (Other 1 / Other 2), run by regenTick (core.js); null for nearly everyone
  const regen = u.actions.filter(a => (a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'heal' && a.target === 'self');
  u.regen = regen.length ? regen : null;
  u.regenStop = u.regen ? [].concat.apply([], u.regen.map(a => (a.ext && a.ext.regen && a.ext.regen.stopBy) || [])).map(s => String(s).toLowerCase()) : null;
  // "dies only if it starts its turn with 0 Hit Points and doesn't regenerate" (ext.regen.hold; docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"); a monster's own trait
  u.regenHold = !isPC && !!u.regen && u.regen.some(a => a.ext && a.ext.regen && a.ext.regen.hold);
  // Loathsome Limbs (ext.sever = { n, slash, into, creature }): limbs severed at the end of a turn
  u.sever = !isPC && ex.sever && +ex.sever.n > 0 && +ex.sever.slash > 0 ? { n: +ex.sever.n, slash: +ex.sever.slash, into: String(ex.sever.into || 'limb'), creature: ex.sever.creature || null } : null;
  // grapple and shove DC (8 + Str mod + PB: ext.grappleDC, written by build-party and the sheet reader; else from Athletics / the Strength save)
  u.grappleDC = typeof ex.grappleDC === 'number' ? ex.grappleDC : 8 + Math.max(u.athletics, u.saves && typeof u.saves.str === 'number' ? u.saves.str : u.athletics);
  u.dragFree = !!ex.dragFree;                       // Abduct: no extra movement to drag what it grapples
  u.nimble = !!ex.nimble;                           // Halfling Nimbleness: through the space of any larger creature (docs/custom-mechanics.md G)
  u.manActs = manActsOf(u);
  if (u.indomitable) u.uses.set('__indom', u.indomitable.uses);
  u.uses.set('__luck', u.luckMax);
  u.uses.set('__legres', u.legResMax);
  resetFightState(u);
  u.actions.forEach(a => initUses(u, a));
  return u;
}
/* a long rest's uses (docs/ai-v2.md "Phase 14"): every limited use, pool, slot and day-long counter back, as makeUnit set them */
function longRestUses(u) {
  u.actions.forEach(a => initUses(u, a));
  (u.surges || []).forEach(a => initUses(u, a));
  if (u.resMax) for (const k in u.resMax) u.uses.set('res:' + k, poolStart(u.resMax[k]));
  if (u.indomitable) u.uses.set('__indom', u.indomitable.uses);
  u.uses.set('__luck', u.luckMax);
  u.uses.set('__legres', u.legResMax);
  u.uses.delete('__relentless');
  if (u.slotsMax) u.slots = u.slotsMax.slice();
  u.recoveryUsed = false; u.cunningUsed = false; u.srOnce = null;
  u.slotSeenD = 0; u.slotTopD = 0;          // what the other side has seen it spend today (kSlotsHeld, knowledge.js)
}
function freqKind(f) { return typeof f === 'string' ? f : (f && f.reset) || 'at will'; }
/* where u.recharge keeps an action's state: its own, or the one its options share ("Breath Weapons (Recharge 5-6). … uses one of the following": ext.shareRc) */
const rcKey = a => (a.ext && a.ext.shareRc ? 'rc:' + a.ext.shareRc.of : a.id);
function initUses(u, a) {
  if (a.ext && a.ext.pool) { u.uses.set(a.id, a.ext.pool.dice || 1); return; }    // a pool of dice (Healing Light)
  const k = freqKind(a.freq);
  if (k === '1/day') u.uses.set(a.id, 1);
  else if (k === 'sr' || k === 'lr') u.uses.set(a.id, a.freq.uses || 1);
}
function resetFightState(u) {
  u.buffs = []; u.dup = false;
  u.fightUses = new Map();     // 1/fight
  u.usedThisFight = new Set();
  u.recharge = new Map();      // actionId -> ready
  u.lastRound = new Map();     // actionId -> the round it was last used (ext.noRepeat: not two rounds in a row)
  u.reaction = true;
  u.ward = u.wardMax || 0;
  u.legendaryLeft = 0;
  u.grappledBy = null; u.grappleInfo = null;
  u.attachedTo = null; u.attach = null;      // attachOn (the Darkmantle's Crush)
  u.berserkOn = false;                       // Berserk (berserkTick)
  u.noOAvs = null; u.held = null; u.heldFx = null; u.heldShown = false; u.shiftAfter = null;     // Pistol Whip's bar on opportunity attacks, held attacks and the coin's word on them (Violana)
  u.helped = null;            // Help (Phase 11): { team, by, turn }: the next attack roll by that side against it has Advantage
  if (u.footN) { u.n = u.footN; u.footN = 0; }      // mounts (Phase 11): a rider's body is its mount's while mounted (mountSetup, encounter.js)
  if (u.sqN) { u.n = u.sqN; u.sqN = 0; }           // squeezing: a new fight starts with the whole body (docs/ai-v2.md "Squeezing")
  u.mountedOn = null; u.rider = null; u.mountCtl = '';
  u.swallowedBy = null; u.swallowInfo = null;
  u.inside = [];               // uids this unit has swallowed
  u.insideDamage = new Map();
  u.deathS = 0; u.deathF = 0; u.stable = false;
  u.everDowned = false; u.downs = 0;
  u.focus = null; u.lastAttacker = null; u.lastIntent = ''; u.notedPacing = false;
  u.dmgDealt = 0; u.dmgTaken = 0; u.healed = 0; u.dmgRoll = 0;
  u.fightTurns = 0; u.visLost = 0; u.startFull = u.hp >= u.maxHp;           // what the other side can see happen this fight
  u.hostTurns = 0; u.hostAt = -1;                                            // its turns that touched the other side (seeHostile; kDpr's w.dprActive)
  u.netLost = 0; u.bloodied = u.hp > 0 && u.hp * 2 <= u.maxHp;              // the damage that got through less the healing seen; at half HP or less, and the table is told
  u.sensesSeen = false; u.seeInvis = false;                           // learn: its senses read once it has attacked this fight (kSensesOf, Phase 10)
  u.seenHeal = false; u.seenRange = 0; u.seenNear = 0; u.seenAreas = null; u.areaUsed = null; u.seenCaster = false; u.seenCancel = false; u.legSeen = 0;
  u.slotSeenF = 0; u.slotTopF = 0;           // slot levels seen spent this fight and the highest spell level seen (kSlotsHeld; the day's in slotSeenD / slotTopD)
  u.onBoard = true; u.removed = null;        // removed: away from the fight (Banishment, Maze), core.js removeFrom
  // Relentless & co.: rolling initiative with an empty pool gives one back
  if (u.resMax) for (const k in u.resMax) if (u.resMax[k].regainOnInit && !(u.uses.get('res:' + k) > 0)) u.uses.set('res:' + k, +u.resMax[k].regainOnInit);
  if (u.resMax) for (const k in u.resMax) if (u.resMax[k].topUpOnInit && (u.uses.get('res:' + k) || 0) < +u.resMax[k].topUpOnInit) u.uses.set('res:' + k, +u.resMax[k].topUpOnInit);   // Perfect Focus (docs/ai-v2.md "Phase 15")
  for (const a of u.actions) {
    if (!a.ext) continue;
    if (a.ext.shape && a.ext.shape.evergreen) { const k = a.ext.resource ? 'res:' + a.ext.resource : a.id; if (!(u.uses.get(k) > 0)) u.uses.set(k, 1); }   // Archdruid's Evergreen Wild Shape (the shared pool of a Stars druid, Phase 13b)
    if (a.ext.topUp && (u.uses.get(a.id) || 0) < a.ext.topUp) u.uses.set(a.id, +a.ext.topUp);     // Superior Inspiration
    const pk = a.ext.persistent ? 'res:' + a.ext.persistent : '';                                  // Persistent Rage: all its uses back, once a long rest, when none are left
    // (makeUnit runs this before the uses are set: has() keeps the pool for a real fight start)
    if (pk && u.uses.has(a.id) && !(u.uses.get(a.id) > 0) && (u.uses.get(pk) || 0) > 0) { u.uses.set(a.id, (a.freq && +a.freq.uses) || 1); u.uses.set(pk, u.uses.get(pk) - 1); }
  }
  if (u.resMax) for (const k in u.resMax) if (u.resMax[k].reset === 'fight') u.uses.set('res:' + k, poolStart(u.resMax[k]));   // a pool that starts every fight afresh (Patience)
  u.tOnce = null;                                   // traits used this turn / round / fight (once: 'turn' | 'round' | 'fight'; 'day' lives in u.uses)
  u.protBy = null;                                  // Ancestral Protectors' mark on it (docs/ai-v2.md "Phase 9")
  u.tFlags = null; u.tMarks = null;                 // v2 words: flags it set on itself (phases), marks other creatures left on it
  u.tSeen = null;                                   // its traits the other side has seen fire this fight (knowledge.js kTraits)
  u.tAbil = null;                                   // the abilities it has seen used this fight (condition newAbility; traits.js tSaw)
  if (u.tSpeed0) { u.speed = u.tSpeed0; u.tSpeed0 = 0; }   // a flying speed a trait gave it lasts the fight
  u.concentrating = null; u.slotTurn = -1; u.reserveSlot = false;
  u.tookTurn = false; u.vex = null; u.saSeq = -1; u.movedThisTurn = false;
  u.nextHit = null;                                 // bonuses waiting for its next attack roll (nextHitOn, core.js)
  undrain(u, 0);                                    // scores lowered for a fight at most
  if (u.baseFly !== undefined) u.fly = u.baseFly;
  if (u.baseClimb !== undefined) u.climb = u.baseClimb;      // Spider Climb lasts the fight at most
  u.timeStop = 0;
  u.alt = 0;
  u.under = false;                                  // underground (a burrower): off the board, untargetable (digTo)
}

/* ---------------- the encounter simulator ---------------- */
function Sim(opts) {
  this.R = makeRng(opts.seed);
  this.record = !!opts.record;
  this.events = [];
  this.W = opts.width || 24; this.H = opts.height || 16;
  this.escapePolicy = opts.escapePolicy || 'smart';
  this.surpriseRules = opts.surpriseRules || '2024';
  this.climbDC = typeof opts.climbDC === 'number' ? opts.climbDC : 10;    // Athletics DC to scale a ledge 10 ft or higher (99: climb speed only)
  this.tpkKills = !!opts.tpkKills;     // the whole party down with foes still standing: nobody is left to save them
  this.maxRounds = opts.maxRounds || 40;
  // rule variants (docs/ai-v2.md, "Counterspell rules option", "Rules accuracy pass"): rest 'hitdice' (default) spends Hit Dice on a short rest, 'full' heals everyone fully
  this.rules = { counterspell: opts.rules && opts.rules.counterspell === '2014' ? '2014' : '2024', rest: opts.rules && opts.rules.rest === 'full' ? 'full' : 'hitdice',
    planeShift: opts.rules && opts.rules.planeShift === '2014' ? '2014' : '2024',      // 2024: Plane Shift has no hostile use; 2014: touch, Cha save, gone
    wildShape: opts.rules && opts.rules.wildShape === '2014' ? '2014' : '2024',      // 2024 (default): temporary HP; 2014: the beast's HP are a second pool (docs/ai-v2.md "Phase 14")
    creatureCover: !(opts.rules && opts.rules.creatureCover === false) };            // 2024: a creature in the way gives Half Cover (docs/ai-v2.md "Cover from creatures"); false plays as before
  this.crowdOn = this.rules.creatureCover;
  this.morale = opts.morale === 'on' || opts.morale === true;      // monsters may flee or surrender
  this.tNear = null;                                               // holders of aura / movement / guard traits, per fight (core.js tNearSetup)
  this.trigN = false;                                              // someone has a reaction with its own trigger (ext.trig), same place
  this.anyPortent = false;                                         // someone holds Portent dice, same place
  const kn = opts.know || {};
  this.know = { party: KNOW_MODES.includes(kn.party) ? kn.party : 'open', foes: KNOW_MODES.includes(kn.foes) ? kn.foes : 'open' };
  this.mem = { party: new Map(), foes: new Map() };     // learned per kind of creature, kept all day
  this.expectFights = +opts.expectFights > 0 ? Math.round(+opts.expectFights) : 0;   // fights the party expects today (learn/blind; 0 = learn knows, blind assumes)
  this.threatMode = opts.threat === false ? 0 : opts.threat === 'bounds' ? 1 : 2;   // learn on v2 (keen): 2 the threat estimate and the bloodied reading (default), 1 the bloodied reading alone, 0 the classic reading (docs/ai-v2.md)
  this.setTerrain(null);
}
/* how much of a damage instance of type `ty` ("fire", "slashing + fire", "fire / cold") is one of `list`: 1, 0, or the share of a mix
   (a chosen type "a / b" counts only when every choice is in the list: the attacker would pick another). The trait words (core.js) and
   the AI's estimate of an absorbed share (knowledge.js kAbsorb) */
function tTypeShare(ty, list) {
  const s = String(ty || '').toLowerCase().replace(/nonmagical /g, ''), L = list.map(x => String(x).toLowerCase());
  if (!s) return 0;
  if (s.indexOf('/') >= 0) return s.split('/').every(x => L.indexOf(x.trim()) >= 0) ? 1 : 0;
  const parts = s.split('+').map(x => x.trim()).filter(Boolean);
  return parts.filter(x => L.indexOf(x) >= 0).length / (parts.length || 1);
}
/* a concentration spell: from the spellbook (a._spell.conc), or cast from a magic item (ext.itemSpell, docs/ai-v2.md "Magic items") */
function concSpell(a) { return !!((a._spell && a._spell.conc) || (a.ext && ((a.ext.itemSpell && a.ext.itemSpell.conc) || (a.ext.conc && !a._spell)))); }   // ext.conc: a feature held by concentration (docs/custom-mechanics.md D3)

/* ---------------- summons and companions (docs/ai-v2.md "Summons and companions") ---------------- */
/* a caster's spell attack bonus and spell save DC, read from its spells (an attack spell's to-hit, a save spell's DC; one gives the other
   by ±8); 5 and 13 when it has neither. A summon's attacks use them (ext.summon spellAtk / spellDc) */
/* Enlarge/Reduce's other half (docs/ai-v2.md "Rules backlog, group 2", 1): for each Enlarge (ext.enlarge on a spell or an innate spell), a Reduce on a foe,
   the same spell: a Constitution save at the caster's spell DC; ext.reduce does the rest in addBuff. An innate one with its own uses (2/Day) is
   left alone: a copy would get uses of its own */
function reduceActs(actions) {
  const en = actions.filter(a => a.ext && a.ext.enlarge && (a._spell || (a.ext.innateSpell && freqKind(a.freq) === 'at will')) && !a.ext.noReduce);
  if (!en.length) return [];
  const dc = spellStats({ actions }).dc;
  return en.map(a => {
    const ext = Object.assign({}, a.ext, { reduce: true, saveAbility: 'con' });
    delete ext.enlarge;
    return Object.assign({}, a, { id: a.id + ':reduce', name: 'Reduce' + (/^enlarge\/reduce$/i.test(a.name || '') ? '' : ' (' + a.name + ')'), type: 'debuff', saveDC: dc,
      target: 'enemy with highest DPR', targets: 1, buff: { duration: 'entire encounter' }, ext });
  });
}
function spellStats(u) {
  let atk = -99, dc = 0;
  for (const a of u.actions) {
    if (!(a._spell || (a.ext && a.ext.innateSpell))) continue;
    if (a.type === 'atk' && !a.useSaves) atk = Math.max(atk, Number(avgDice(a.toHit)) || 0);
    else if (a.type === 'atk' && a.useSaves) dc = Math.max(dc, Number(avgDice(a.toHit)) || 0);
    else if (a.type === 'debuff') { const d = Number(avgDice(a.saveDC)); if (d < 99) dc = Math.max(dc, d || 0); }
  }
  if (atk === -99 && dc) atk = dc - 8;
  if (!dc && atk > -99) dc = atk + 8;
  if (atk === -99) { atk = 5; dc = 13; }
  return { atk, dc };
}
/* the creature an ext.summon (or ext.companion) record makes, cast at slot level L (base: the spell's own level; 0 for a feature):
   a plain Forge creature for makeUnit. scale: per level above base, hp, ac, dmg (added to each attack), attacks (attacks a turn =
   floor(L x attacks), "a number of attacks equal to half this spell's level"); spellAtk / spellDc: the owner's numbers */
function summonTemplate(def, L, base, owner, aid) {
  const c = JSON.parse(JSON.stringify(def.creature || {})), S = def.scale || {}, k = Math.max(0, (L || 0) - (base || 0));
  const st = def.spellAtk || def.spellDc ? spellStats(owner) : null;
  c.ext = c.ext || {};
  c.hp = Math.max(1, Math.round((+c.hp || 1) + (+S.hp || 0) * k));
  c.AC = (+c.AC || 10) + (+S.ac || 0) * k;
  c.actions = (c.actions || []).map((a0, i) => {
    const a = Object.assign({}, a0, { id: (a0.id || 'a' + i) });
    if (a.type === 'atk') {
      if (S.dmg && k) { a.dpr = a.dpr + ' + ' + (S.dmg * k); if (a.ext && a.ext.wtDpr) a.ext = Object.assign({}, a.ext, { wtDpr: a.ext.wtDpr + ' + ' + (S.dmg * k) }); }
      if (S.attacks && a.actionSlot === 0 && !a.useSaves) a.targets = Math.max(1, Math.floor((L || base || 1) * S.attacks));
      if (st && def.spellAtk && !a.useSaves) a.toHit = st.atk;
      if (st && def.spellDc && a.useSaves) a.toHit = st.dc;
    }
    if (a.type === 'debuff' && st && def.spellDc) a.saveDC = st.dc;
    return a;
  });
  c.name = def.name || c.name || 'Summoned creature';
  c.id = 'summon:' + owner.tplId + ':' + aid + (k ? ':L' + L : '');
  c.count = 1;
  c.ext.summoned = true;
  return c;
}
/* the owner's bonus action that commands a companion (command: 'bonus'); made here, never saved */
function commandAction(comp) {
  return { id: 'cmd:' + comp.uid, name: 'Command ' + comp.name, actionSlot: 1, type: 'buff', target: 'self', freq: 'at will', condition: 'default', targets: 1,
    ext: { command: comp.uid, range: 0 }, _range: 0, _rangeInferred: false };
}

Object.assign(ENG, { rcKey, SIZES, footOf,makeRng, parseDice, rollDice, avgDice, maxDice, healMaxed, healAvg, rollDiceFx, avgDiceFx, isAttackAction, gearWeapon, typeOk, turnEffect, weaponCantrip, spellAttack, diceOnly, sneakLess, rageBonus, INCAP, DANGER_CONDS, REMOVE_HOME, homeElsewhere, HAZARDS, HAZARD_BY_ID, FIRE, ADV_TARGET, ADV_SELF, DIS_TARGET, DIS_SELF, sizeIdx, finalizeAction, inferRange, listOf, damageMultFor, bestTypeFor, casterKind, smiteOf, smiteDice, effectName, liveBuffs, isHpPool, recoverSlots, makeUnit, freqKind, resetFightState, Sim, ESCAPE_ACT, DETACH_ACT, EXTINGUISH_ACT,
  TRAITS_VERSION, TRAIT_WHEN, TRAIT_IF, TRAIT_DO, TRAIT_NEAR, validateTraits, tCondName, compileTraits, traitAiWords, tTypeShare, concSpell, spellStats, summonTemplate, commandAction, hitDiceOf, longRestUses, scoreGiven, abilityMod, undrain, DRAIN_ENDS });
})(typeof window !== 'undefined' ? window : globalThis);
