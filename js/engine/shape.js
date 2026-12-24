/* TACTICAL ENGINE: shape-change (file list and how the parts share names: js/engine/base.js; design: docs/ai-v2.md "Phase 13").
   Wild Shape and Polymorph (2024): the same unit takes a beast's body and keeps its own in u.shape.was; its HP stay and it
   gains Temporary HP. shapeCast resolves the actions (ext.shape = { kind: 'wild' | 'polymorph' | 'change' | 'animal' | 'revert' }),
   shapeInto and shapeBack do the swap, v2ShapeValue, v2AnimalValue and v2Polymorph are what the AI pays for them (weights AI_BASE.shape).
   Shapechange ('change') and Animal Shapes ('animal'): docs/ai-v2.md "The last spells". */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { Sim, avgDice, rollDice, makeUnit, SIZES, footOf } = ENG;

/* the forms: the SRD 5.2 beasts in the library (data/srd-monsters.js), as the statblock reader reads them */
const beast = (id, name, cr, hp, AC, size, speed, climb, saves, extra, actions) => ({
  id: 'shape-' + id, name, cr, hp, AC, saveBonus: 0,
  ext: Object.assign({ size, speed, climb, saves }, extra),
  actions: actions.map(a => Object.assign({ actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, target: 'enemy with most HP' }, a, { id: 'shape:' + id + ':' + a.name })),
});
const KNOCK = () => ({ range: 5, damageType: 'piercing', prone: true, riderEffect: { dc: 99, buff: { duration: '1 round', condition: 'Is attacked with Advantage' } } });
const SHAPE_FORMS = [
  beast('rat', 'Giant Rat', 0.125, 7, 13, 'Small', 30, 30, { str: -2, dex: 5, con: 0, int: -4, wis: 0, cha: -3 },
    { senses: { dark: 60 }, passive: 12, athletics: -2, escapeBonus: 3, packTactics: true },
    [{ name: 'Bite', type: 'atk', dpr: '1d4 + 3', toHit: 5, ext: { range: 5, damageType: 'piercing' } }]),
  beast('wolf', 'Wolf', 0.25, 11, 12, 'Medium', 40, 0, { str: 2, dex: 2, con: 1, int: -4, wis: 1, cha: -2 },
    { senses: { dark: 60 }, passive: 15, athletics: 2, escapeBonus: 2, packTactics: true },
    [{ name: 'Bite', type: 'atk', dpr: '1d6 + 2', toHit: 4, ext: KNOCK() }]),
  beast('direwolf', 'Dire Wolf', 1, 22, 14, 'Large', 50, 0, { str: 3, dex: 2, con: 2, int: -4, wis: 1, cha: -2 },
    { senses: { dark: 60 }, passive: 15, athletics: 3, escapeBonus: 3, packTactics: true },
    [{ name: 'Bite', type: 'atk', dpr: '1d10 + 3', toHit: 5, ext: KNOCK() }]),
  beast('spider', 'Giant Spider', 1, 26, 14, 'Large', 30, 30, { str: 2, dex: 3, con: 1, int: -4, wis: 0, cha: -3 },
    { senses: { dark: 60 }, passive: 14, athletics: 2, escapeBonus: 3 },
    [{ name: 'Web', type: 'debuff', freq: { reset: 'recharge', cooldownRounds: 3 }, condition: 'is available', saveDC: 13,
       ext: { range: 60, saveAbility: 'dex' }, buff: { duration: '1 round', condition: 'Restrained' } },
     { name: 'Bite', type: 'atk', dpr: '1d8 + 3 + 2d6', toHit: 5, ext: { range: 5, damageType: 'piercing + poison', damageMix: [['piercing', 7], ['poison', 7]] } }]),
  // the last spells (docs/ai-v2.md "The last spells"): bigger SRD 5.2 beasts for Animal Shapes (Large or smaller, CR 4 or lower) and
  // Shapechange. A Multiattack is one action of that many swings; a mixed one says each swing (ext.seq). Left out: the Scorpion's and the
  // Tyrannosaurus's grapples, the Giant Ape's Boulder Toss and Leap
  beast('polarbear', 'Polar Bear', 2, 42, 12, 'Large', 40, 0, { str: 5, dex: 2, con: 3, int: -4, wis: 1, cha: -2 },
    { senses: { dark: 60 }, passive: 15, athletics: 5, escapeBonus: 5, resist: ['cold'] },
    [{ name: 'Rend', type: 'atk', dpr: '1d8 + 5', toHit: 7, targets: 2, ext: { range: 5, damageType: 'slashing' } }]),
  beast('scorpion', 'Giant Scorpion', 3, 52, 15, 'Large', 40, 0, { str: 3, dex: 1, con: 2, int: -5, wis: -1, cha: -4 },
    { senses: { blind: 60 }, passive: 9, athletics: 3, escapeBonus: 3 },
    [{ name: 'Claws and Sting', type: 'atk', dpr: '1d6 + 3', toHit: 5, targets: 3,
       ext: { range: 5, damageType: 'bludgeoning', seq: [{ dpr: '1d6 + 3', toHit: 5 }, { dpr: '1d6 + 3', toHit: 5 }, { dpr: '1d8 + 3 + 2d10', toHit: 5 }] } }]),
  beast('hippo', 'Hippopotamus', 4, 82, 14, 'Large', 30, 0, { str: 7, dex: -2, con: 2, int: -4, wis: 1, cha: -3 },
    { passive: 13, athletics: 5, escapeBonus: 5 },
    [{ name: 'Bite', type: 'atk', dpr: '2d10 + 5', toHit: 7, targets: 2, ext: { range: 5, damageType: 'piercing' } }]),
  beast('giantape', 'Giant Ape', 7, 168, 12, 'Huge', 40, 40, { str: 6, dex: 2, con: 4, int: -3, wis: 1, cha: -2 },
    { passive: 14, athletics: 9, escapeBonus: 9 },
    [{ name: 'Fist', type: 'atk', dpr: '3d10 + 6', toHit: 9, targets: 2, ext: { range: 10, damageType: 'bludgeoning' } }]),
  beast('trex', 'Tyrannosaurus Rex', 8, 136, 13, 'Huge', 50, 0, { str: 10, dex: 0, con: 4, int: -4, wis: 4, cha: -1 },
    { passive: 14, athletics: 7, escapeBonus: 7 },
    [{ name: 'Bite and Tail', type: 'atk', dpr: '4d12 + 7', toHit: 10, targets: 2,
       ext: { range: 10, damageType: 'piercing', seq: [{ dpr: '4d12 + 7', toHit: 10 }, { dpr: '4d8 + 7', toHit: 10 }] } }]),
];

/* what the body swap carries: always (wild), and the rest of the stat block as well (polymorph) */
const BODY = ['actions', 'baseAC', 'saveBonus', 'saves', 'fly', 'baseFly', 'climb', 'baseClimb', 'swim', 'hover', 'speed', 'size', 'n', 'senses', 'passive', 'blindsight',
  'athletics', 'escapeBonus', 'grappleDC', 'manActs', 'dpr', 'packTactics', 'hasSpells', 'casterKind', 'smites', 'smiteA', 'conSave', 'flyby', 'agile'];
const BLOCK = ['dmgMods', 'condImmune', 'critOn', 'sneak', 'surges', 'traits', 'regen', 'regenStop', 'hasLegendary', 'legendaryLeft', 'legResMax', 'luckMax',
  'indomitable', 'sentinel', 'hew', 'evasion', 'followThrough', 'pushLuck', 'protectors', 'auraImmune', 'saveAdvVs', 'saveAdvAb', 'savage', 'oaDis', 'mountedAdv', 'mageSlayer', 'guardedMind', 'interpose', 'hordeBreaker', 'toHitBoost', 'cutting', 'flare', 'flareTemp', 'restore', 'portent', 'portentDice', 'wardMax', 'killTemp', 'elvenAccuracy', 'sunSens', 'steadyAim', 'warCaster', 'closeShot', 'farShot', 'noOA', 'elusive', 'strokeLuck', 'deathStrike', 'disciple', 'blessedHealer', 'healMax', 'apotheosis', 'spellRecall', 'brutal', 'might', 'retal',
  'undying', 'oaStop', 'studied', 'heroicW', 'defyDeath', 'relentlessMan', 'eldritchStrike', 'prowess', 'redirect', 'heads', 'regenHold', 'sever',
  'passFoes', 'stopIn', 'hostsOthers', 'noHeal', 'enterHit', 'split', 'burrow', 'digRock', 'bonusMove', 'jump', 'invis', 'reactive', 'omenOn', 'starSwap', 'spellWard', 'turnWard', 'lead', 'reflect', 'freeMove', 'noHealAura', 'reflectHurt', 'dispelWeak', 'rampage',
  'advOn', 'critProof', 'critDice', 'escapeAdv', 'killHeal'];

const crOf = c => { const p = String(c).split('/'); return p.length > 1 ? +p[0] / +p[1] : +c; };
const spellKey = n => String(n || '').replace(/\s*\(.*$/, '').trim().toLowerCase();     // "Cure Wounds (L2)" → "cure wounds"
/* the CR a Wild Shape may take: 1/4 (levels 2-3), 1/2 (4-7), 1 (8+); Circle of the Moon level / 3, at least 1 (2014: CR 1 up to level 5, then level / 3) */
const wildCap = (S, rule) => S.moon ? (rule === '2014' && S.level < 6 ? 1 : Math.max(1, Math.floor(S.level / 3))) : S.level >= 8 ? 1 : S.level >= 4 ? 0.5 : 0.25;
/* 2014 Wild Shape (docs/ai-v2.md "Phase 14"): the beast's HP are a pool of their own, no temporary HP */
Sim.prototype.wildPool = function () { return this.rules.wildShape === '2014'; };
/* the HP a Wild Shape gives on top of the druid's own: the beast's pool (2014) or the temporary HP (2024) */
Sim.prototype.wildGain = function (u, S, form) { return this.wildPool() ? this.shapeForm(u, form).maxHp : Math.max(0, S.temp - (u.temp || 0)); };
/* the start of a day (runDay): Wild Shape's uses and action under the table's rule. 2014: two uses back on a short rest, an action
   (a bonus action for the Moon druid); 2024: the sheet's uses, all back on a long rest and one on a short rest */
Sim.prototype.shapeDay = function (party) {
  for (const u of party) u.actions.forEach((a, i) => {
    if (!(a.ext && a.ext.shape && a.ext.shape.kind === 'wild')) return;
    if (a.ext.resource) {            // a pool shared with Starry Form (docs/ai-v2.md "Phase 13b as built"): its own rest rules (srGain) are 2024's; 2014 is two uses a short rest
      if (this.wildPool() && u.resMax && u.resMax[a.ext.resource]) {
        u.resMax = Object.assign({}, u.resMax, { [a.ext.resource]: Object.assign({}, u.resMax[a.ext.resource], { uses: 2, reset: 'sr', srGain: 0 }) }); u.uses.set('res:' + a.ext.resource, 2);
        if (!a.ext.shape.moon) u.actions[i] = Object.assign({}, a, { actionSlot: 0 });
      }
      return;
    }
    const f =this.wildPool() ? { reset: 'sr', uses: 2 } : Object.assign({}, a.freq, { srGain: 1 });
    u.actions[i] = Object.assign({}, a, { freq: f }, this.wildPool() && !a.ext.shape.moon ? { actionSlot: 0 } : null);
    u.uses.set(a.id, f.uses || 1);
  });
};

Sim.prototype.shapeForm = function (u, form) {
  const cache = this._shapeUnits || (this._shapeUnits = new Map()), key = form.id + (u.isPC ? ':pc' : '');
  let f = cache.get(key);
  if (!f) { f = makeUnit(form, u.team, 0, 1, u.isPC); cache.set(key, f); }
  return f;
};
/* the forms an action offers u (a Wild Shape by its CR cap; a Polymorph by the target's CR or level) */
Sim.prototype.shapeForms = function (a, t) {
  const S = a.ext.shape;
  let cap = 99;
  if (S.kind === 'wild') cap = wildCap(S, this.rules.wildShape);
  else if (S.kind === 'animal') cap = 4;                                    // Animal Shapes: CR 4 or lower, Large or smaller
  else if (t) { const c = t.tpl.cr !== undefined && t.tpl.cr !== '' ? crOf(t.tpl.cr) : t.tpl.ext && t.tpl.ext.hitDice ? t.tpl.ext.hitDice.count : 99; if (c >= 0) cap = c; }
  if (S.types && S.types.indexOf('beast') < 0) return [];                  // "Beast or Humanoid form only": the forms here are all beasts
  return SHAPE_FORMS.filter(f => f.cr <= cap && !(S.kind === 'animal' && (f.ext.size === 'Huge' || f.ext.size === 'Gargantuan')));
};
Sim.prototype.canShape = function (u) { return !u.noShape && !u.shape &&!u.mountedOn && !u.rider && !u.swallowedBy && !(u.inside && u.inside.length); };
/* a monster's own Shape-Shift (ext.shape.kind 'self', docs/ai-v2.md "Phase 13b as built", gap 3): from its true form or one of its others (never from a
   form a spell gave it), not in sunlight when the text says so (noSun: lightOn 3 is sunlight) */
Sim.prototype.canSelfShape = function (u, a) {
  const S = a.ext.shape;
  if (u.dead || (u.shape && u.shape.kind !== 'self') || u.mountedOn || u.rider || u.swallowedBy || (u.inside && u.inside.length)) return false;
  if (!S.forms || !S.forms.length) return false;
  return !(S.noSun && this.lightOn(u.x, u.y, u.n) >= 3);
};
/* the forms it may take now: each other form's statblock, and its true form when it is in another ({ back: true }) */
Sim.prototype.selfOptions = function (u, a) {
  const S = a.ext.shape, now = u.shape ? u.shape.form : null;
  const out = S.forms.filter(f => f.name !== now).map(f => ({ form: f }));
  if (u.shape) out.push({ back: true });
  return out;
};
/* a form's actions as the unit plays them: one with the same name and slot as one of its true form's (base) takes that one's id, so uses and
   recharges carry from form to form (the vampire's Charm) */
const selfActs = (f, base) => f.actions.map(fa => {
  const same = base.find(x => x.name === fa.name && x.actionSlot === fa.actionSlot);
  return same ? Object.assign({}, fa, { id: same.id }) : fa;
});

/* the nearest square a body n squares across fits, within `reach` squares of where u stands */
Sim.prototype.shapeSpot = function (u, n, reach) {
  const was = u.n, x0 = u.x, y0 = u.y, mid = (was - n) / 2;
  u.n = n;
  let best = null;
  for (let y = y0 - n + was - reach; y <= y0 + reach; y++) for (let x = x0 - n + was - reach; x <= x0 + reach; x++) {
    const d = Math.max(Math.abs(x - x0 - mid), Math.abs(y - y0 - mid));
    if ((!best || d < best.d) && this.fits(u, x, y)) best = { x, y, d };
  }
  u.n = was;
  return best;
};
Sim.prototype.shapeDirty = function (u) {
  u._v2c = null;
  this.boardChanged(); this._flyMapVer = -1; this._sightOn = undefined;
};
Sim.prototype.shapeInto = function (u, form, o) {
  if (u.dead || u.sqN || !this.canShape(u)) return false;      // squeezed in a gap: no room to change (docs/ai-v2.md "Squeezing")
  const f = this.shapeForm(u, form), at = this.shapeSpot(u, f.n, 2);
  if (!at) return false;
  if (o.kind === 'self') return this.selfInto(u, form, f, at, o);
  // Polymorph, Shapechange and Animal Shapes replace the game statistics (the class features too); Wild Shape keeps them
  const poly = o.kind === 'polymorph', full = poly || o.kind === 'change' || o.kind === 'animal', keys = full ? BODY.concat(BLOCK) : BODY, was = {};
  for (const k of keys) was[k] = u[k];
  const held = u.concentrating ? u.actions.find(a => a.id === u.concentrating) : null;
  const plain = a => !a._spell && a.type !== 'atk' && a.type !== 'debuff' && !(a.ext && (a.ext.shape || a.ext.innateSpell || a.ext.itemSpell));
  // the own actions it keeps: none for a Polymorph or Animal Shapes (no spells), the spells too for Shapechange (it keeps Spellcasting)
  // Beast Spells (Druid 18, docs/ai-v2.md "Phase 15"): a Wild Shape keeps the spells too
  const spells = o.kind === 'change' || (o.kind === 'wild' && o.beastSpells);
  // Circle of the Moon (docs/ai-v2.md "Phase 13b as built"): the circle spells are cast in a beast form
  const moonKeep = a => !!(o.kind === 'wild' && o.moonSpells && a._spell && o.moonSpells.indexOf(spellKey(a.name)) >= 0);
  // a monster's Spellcasting action casts too (ext.innateSpell; an item's spells stay with the item)
  const mine = poly || o.kind === 'animal' ? [] : u.actions.filter(a => plain(a) || moonKeep(a) || (spells && (a._spell || (a.ext && a.ext.innateSpell && !a.ext.itemSpell)) && !(a.ext && a.ext.shape)));
  const castsIn = spells || mine.some(moonKeep);
  // Improved Circle Forms: each of the form's attacks deals its own type or Radiant, picked on each hit (the "a / radiant" type bestTypeFor reads); a mix keeps its mix
  const formActs = o.radiant ? f.actions.map(a => {
    const ty = String((a.ext && a.ext.damageType) || '').toLowerCase();
    return a.type === 'atk' && ty && !/[+/]|radiant/.test(ty) ? Object.assign({}, a, { ext: Object.assign({}, a.ext, { damageType: ty + ' / radiant' }) }) : a;
  }) : f.actions;
  const acts = formActs.concat(mine);
  if (held && acts.indexOf(held) < 0) acts.push(Object.assign({}, held, { actionSlot: -98 }));     // still concentrating: it stays listed, unusable
  const leave = o.kind === 'wild' ? 'Leave Wild Shape' : o.kind === 'animal' ? 'Leave Animal Shapes' : '';     // a Bonus Action ends either
  if (leave) acts.push({ id: 'shape:revert', name: leave, actionSlot: 1, type: 'buff', target: 'self', freq: 'at will', condition: 'default', targets: 1, _range: 0, buff: { duration: 'entire encounter' }, ext: { shape: { kind: 'revert' } } });
  const own = u.saves || { str: u.saveBonus, dex: u.saveBonus, con: u.saveBonus, int: u.saveBonus, wis: u.saveBonus, cha: u.saveBonus };
  for (const k of keys) u[k] = f[k];
  if (!poly) {                                                     // Int, Wis and Cha are its own
    u.saves = Object.assign({}, own, { str: f.saves.str, dex: f.saves.dex, con: f.saves.con + (o.conWis || 0) });     // Improved Circle Forms: + Wis to Con saves
    u.packTactics = f.packTactics || was.packTactics;
    u.baseAC = Math.max(f.baseAC, o.minAC || 0);
  }
  u.actions = acts;
  u.hasSpells = castsIn ? was.hasSpells : false; u.casterKind = spells ? was.casterKind : undefined; u.smites = []; u.smiteA = null; u.conSave = u.saves.con;
  u.x = at.x; u.y = at.y;
  if (o.pool) { was.hp = u.hp; was.maxHp = u.maxHp; u.hp = u.maxHp = f.maxHp; }      // 2014 Wild Shape: the beast's HP, its own kept
  else u.temp = Math.max(u.temp || 0, o.temp || 0);
  u.shape = { kind: o.kind, form: form.name, src: o.src, id: o.id, was, pool: !!o.pool, vanish: o.kind === 'change' || o.kind === 'animal', moonSpells: o.moonSpells || null };
  this.shapeN = (this.shapeN || 0) + 1;
  (this.shapeSeen || (this.shapeSeen = new Set())).add(u.uid);
  this.shapeDirty(u);
  this.ev('effect', `${u.name} becomes a ${form.name} (${o.pool ? u.hp + ' HP' : o.temp + ' temporary HP'})`, { uid: u.uid });
  return true;
};
/* a monster's own form (kind 'self'): the whole statblock of the form (actions, AC, saves, speeds, size, senses, traits, resistances), its hit
   points, conditions, buffs, concentration and legendary uses kept, no temporary HP; the Shape-Shift action stays listed, to change again */
Sim.prototype.selfInto = function (u, form, f, at, o) {
  const keys = BODY.concat(BLOCK), was = {};
  for (const k of keys) was[k] = u[k];
  const acts = selfActs(f, u.actions);
  if (o.act && acts.indexOf(o.act) < 0) acts.push(o.act);
  const held = u.concentrating ? u.actions.find(a => a.id === u.concentrating) : null;
  if (held && !acts.some(a => a.id === held.id)) acts.push(Object.assign({}, held, { actionSlot: -98 }));     // still concentrating: it stays listed, unusable
  const leg = u.legendaryLeft;
  for (const k of keys) u[k] = f[k];
  u.actions = acts; u.legendaryLeft = leg;
  u.x = at.x; u.y = at.y;
  u.shape = { kind: 'self', form: form.name, src: u.uid, id: o.id, was, pool: false, vanish: false, moonSpells: null };
  this.shapeN = (this.shapeN || 0) + 1;
  (this.shapeSeen || (this.shapeSeen = new Set())).add(u.uid);
  this.shapeDirty(u);
  this.ev('effect', `${u.name} shape-shifts: ${form.name}`, { uid: u.uid });
  if (u.alt > 0) this.fallCheck(u);
  return true;
};
Sim.prototype.shapeBack = function (u, why) {
  const S = u.shape;
  if (!S) return;
  u.shape = null;
  this.shapeN = Math.max(0, (this.shapeN || 0) - 1);
  const n = S.was.n, leg = u.legendaryLeft;
  for (const k in S.was) u[k] = S.was[k];
  if (S.kind === 'self') u.legendaryLeft = leg;      // its own forms share one count of legendary uses
  if (S.vanish) u.temp = 0;                    // Shapechange, Animal Shapes: the temporary HP left vanish when it ends
  if (n > 1 && !u.dead) { const form = u.n; u.n = 1; const at = this.shapeSpot(u, n, Math.max(this.W, this.H)); u.n = form; if (at) { u.x = at.x; u.y = at.y; } }
  this.shapeDirty(u);
  this.ev('effect', `${u.name} is back in its own form${why ? ' (' + why + ')' : ''}`, { uid: u.uid });
  if (u.alt > 0) this.fallCheck(u);
};
Sim.prototype.shapeCast = function (u, a, targets) {
  const S = a.ext.shape;
  if (S.kind === 'revert') { this.shapeBack(u, 'ends it'); return true; }
  if (S.kind === 'self') {                       // its own Shape-Shift: the form worth most, its true form included (from another, back first)
    if (!this.canSelfShape(u, a)) return true;
    const t = nearestFoe(this, u), kind = u.v2P ? this.selfKind(u, null) : null;
    let best = null, bv = -Infinity;
    for (const op of this.selfOptions(u, a)) { const v = u.v2P ? this.selfWorth(u, a, op, t, kind) : op.back ? 0 : 1; if (v > bv) { bv = v; best = op; } }
    if (!best) return true;
    if (u.shape) this.shapeBack(u, 'shape-shifts');
    if (!best.back) this.shapeInto(u, best.form, { kind: 'self', id: a.id, act: a });
    return true;
  }
  if (S.kind === 'wild') {
    const forms = this.shapeForms(a, u).filter(f => this.shapeSpot(u, this.shapeForm(u, f).n, 2));
    const form = this.shapePick(u, a, forms);
    if (form) this.shapeInto(u, form, { kind: 'wild', temp: S.temp, minAC: S.minAC, src: u.uid, id: a.id, pool: this.wildPool(), beastSpells: !!S.beastSpells,
      moonSpells: S.moonSpells || null, radiant: !!S.radiant, conWis: S.conWis || 0 });
    return true;
  }
  if (S.kind === 'animal') {                     // Animal Shapes: each willing creature (the caster's side) a beast, temporary HP = its HP
    for (const t of targets) {
      if (t.dead || !t.onBoard || t.team !== u.team || !this.canShape(t)) continue;
      const forms = this.shapeForms(a, t).filter(f => this.shapeSpot(t, this.shapeForm(t, f).n, 2));
      const form = this.shapePick(t, a, forms);
      if (form) this.shapeInto(t, form, { kind: 'animal', temp: form.hp, src: u.uid, id: a.id });
    }
    return true;
  }
  if (!S.noConc && u.concentrating !== a.id) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = u.castLevel || 0; u.concUntil = this.round + ((a.ext && a.ext.hold) || 10) - 1; }
  let any = false;
  for (const t of targets) {
    if (t.dead || !t.onBoard || t.shape || !this.canShape(t)) continue;
    const foe = t.team !== u.team;
    if (foe) {
      const dc = Number(avgDice(a.saveDC)), sab = a.ext.saveAbility;
      this._saveStakes = 1; this._saveA = a; this._saveCond = a.buff && a.buff.condition;
      const s = this.saveRoll(t, dc, u, sab);
      this._saveStakes = 0; this._saveCond = null; this._saveA = null;
      this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc} ${String(sab || '').toUpperCase()} — ${s.success ? 'saved' : 'changed'}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: this.dist(u, t) > 5 });
      if (s.success) continue;
    }
    // the weakest beast for a foe, the toughest for a friend
    const forms = this.shapeForms(a, t).filter(f => this.shapeSpot(t, this.shapeForm(t, f).n, 2));
    const score = f => foe ? -(this.shapeForm(t, f).dpr * 3 + f.hp) : f.hp;
    const form = S.kind === 'change' ? this.shapePick(t, a, forms) : forms.sort((p, q) => score(q) - score(p))[0];     // Shapechange: on itself, the form it is worth most in
    if (form && this.shapeInto(t, form, { kind: S.kind === 'change' ? 'change' : 'polymorph', temp: S.noTemp ? 0 : form.hp, src: u.uid, id: a.id })) any = true;
  }
  if (!any && u.concentrating === a.id) this.endConcentration(u);
  return true;
};

/* ---- what the AI pays (AI_BASE.shape) ---- */
const slotsHeld = u => (u.slots || []).reduce((s, n, i) => s + n * (i + 1), 0);     // slot levels it could not cast in a form
/* the same for a Wild Shape that keeps the Circle of the Moon spells (acts: its own actions): a slot at or above the lowest kept spell's level
   stays usable, the kept spells upcast (docs/ai-v2.md "Phase 13b as built") */
const slotsLost = (u, moon, acts) => {
  const keep = moon ? acts.filter(a => a._spell && a._spell.level && moon.indexOf(spellKey(a.name)) >= 0) : [];
  if (!keep.length) return slotsHeld(u);
  const low = Math.min.apply(null, keep.map(a => a._spell.level));
  return (u.slots || []).reduce((s, n, i) => s + (i + 1 < low ? n * (i + 1) : 0), 0);
};
const nearestFoe = (sim, u) => sim.enemiesOf(u).filter(e => e.onBoard && sim.alive(e)).sort((p, q) => sim.dist(u, p) - sim.dist(u, q))[0] || null;
/* a beast's expected damage on t with its best attack, as u's side reads t's AC */
Sim.prototype.shapeHit = function (u, f, t) {
  let best = 0;
  for (const a of f.actions) {
    if (a.type !== 'atk') continue;
    const p = Math.min(0.95, Math.max(0.05, (21 + Number(avgDice(a.toHit)) - this.kAc(u, t)) / 20));
    best = Math.max(best, p * avgDice(a.dpr));
  }
  return best;
};
Sim.prototype.shapeOwn = function (u, actions, t) {
  let best = 0;
  for (const a of actions) if (a.actionSlot === 0 && a.type === 'atk' && this.usable(u, a)) best = Math.max(best, this.expected(u, a, t));
  return best;
};
Sim.prototype.shapeWorth = function (u, a, form, t) {
  const W = u.v2P.shape, S = a.ext.shape, f = this.shapeForm(u, form);
  let diff = t ? this.shapeHit(u, f, t) - this.shapeOwn(u, u.actions, t) : 0;
  if (S.kind === 'change') diff = Math.max(0, diff);              // Shapechange keeps its spells: the beast's attack is one more choice
  const gain = S.kind === 'wild' ? this.wildGain(u, S, form) : S.noTemp ? 0 : Math.max(0, form.hp - (u.temp || 0));
  return diff * W.rounds + gain * W.temp;
};
Sim.prototype.shapePick = function (u, a, forms) {
  const t = nearestFoe(this, u);
  let best = null, bv = -Infinity;
  for (const f of forms) { const v = u.v2P ? this.shapeWorth(u, a, f, t) : f.hp; if (v > bv) { bv = v; best = f; } }
  return best;
};
/* a monster's own form change (op: { form } or { back }): what the new form's best attack does over the one it has (shapeOwn on both lists) × rounds,
   plus the damage a round it no longer takes (selfGuard): the foes' DPR shared over its side, × the share its resistances and immunities cut (kTypeShare
   on the types) and the hit chance a point of AC takes (0.05 of selfHit), the change × rounds */
/* which of its attacks the comparison counts (the ones it fights with where it is): the kind of the attack its turn plans (plan.a), else its melee
   ones when a foe stands within 5 ft of it, else its ranged ones when it has one ready (a werewolf shooting from afar keeps its bow), else all */
const meleeAct = a => a.ext && typeof a.ext.melee === 'boolean' ? a.ext.melee : (a._range || 5) <= 10;
Sim.prototype.selfKind = function (u, plan) {
  const pa = plan && plan.a;
  if (pa && pa.type === 'atk' && pa.actionSlot === 0) return meleeAct(pa) ? 'melee' : 'ranged';
  if (this.enemiesOf(u).some(e => e.onBoard && this.alive(e) && this.dist(u, e) <= 5)) return 'melee';
  if (u.actions.some(x => x.actionSlot === 0 && x.type === 'atk' && !meleeAct(x) && this.usable(u, x))) return 'ranged';
  return null;
};
Sim.prototype.selfWorth = function (u, a, op, t, kind) {
  const W = u.v2P.shape, base = u.shape ? u.shape.was : u;
  const into = op.back ? { actions: base.actions, dmgMods: base.dmgMods, baseAC: base.baseAC } : this.shapeForm(u, op.form);
  const acts = op.back ? base.actions : selfActs(into, base.actions);
  // a routine with a melee swing swapped in ("1 Longbow, 1 Bite") is a melee one: from afar its Bite is the shot it replaces
  const melee = (x, l) => meleeAct(x) || !!(x.ext && x.ext.swapAct && x.ext.swapAct.some(n => l.some(y => y.name === n && meleeAct(y))));
  const of = l => kind ? l.filter(x => x.type !== 'atk' || melee(x, l) === (kind === 'melee')) : l;
  let dmg = 0;
  if (t) {                     // the form's routines read its own list (a swapped Bite: swapAction)
    const keep = u.actions;
    u.actions = acts;
    try { dmg = this.shapeOwn(u, of(acts), t); } finally { u.actions = keep; }
    dmg -= this.shapeOwn(u, of(u.actions), t);
  }
  const foes = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e));
  const side = Math.max(1, this.alliesOf(u).filter(o => o.onBoard && this.alive(o)).length);
  const inc = foes.reduce((s, e) => s + this.kDpr(u, e), 0) / side;
  const types = l => (l || []).map(x => String(x).replace(/^nonmagical /, ''));
  const share = l => l && l.length ? this.kTypeShare(u, foes, types(l)) : 0;
  const cut = m => m ? Math.min(1, 0.5 * share(m.resist) + share(m.immune)) : 0;
  const ac = (into.baseAC - u.baseAC) * 0.05 / Math.max(0.05, W.selfHit);
  const guard = inc * (cut(into.dmgMods) - cut(u.dmgMods) + ac);
  return dmg * W.rounds + guard * W.rounds * W.selfGuard;
};
/* Wild Shape: the best form's worth. Leave Wild Shape: what its own actions do over the beast's (the temporary HP stay) */
Sim.prototype.v2ShapeValue = function (u, a, plan) {
  const W = u.v2P.shape, t = nearestFoe(this, u);
  if (a.ext.shape.kind === 'self') {
    if (!this.canSelfShape(u, a)) return -Infinity;
    let bv = -Infinity;
    const kind = this.selfKind(u, plan);
    for (const op of this.selfOptions(u, a)) bv = Math.max(bv, this.selfWorth(u, a, op, t, kind));
    return bv > 0 ? bv * W.value : -Infinity;
  }
  if (a.ext.shape.kind === 'revert') {
    if (!u.shape || !t) return -Infinity;
    const form = u.actions, beastDmg = this.shapeHit(u, { actions: form }, t);
    const was = u.shape.was, keep = { actions: u.actions, hasSpells: u.hasSpells };
    u.actions = was.actions; u.hasSpells = was.hasSpells;
    let own;
    try { own = this.shapeOwn(u, u.actions, t); } finally { u.actions = keep.actions; u.hasSpells = keep.hasSpells; }
    return ((own - beastDmg) * W.rounds + slotsLost(u, u.shape.moonSpells, u.shape.was.actions) * W.slot) * W.value;
  }
  if (a.ext.shape.kind === 'animal') { const v = this.v2AnimalValue(u, a, u); return v > 0 ? v : -Infinity; }
  if (!this.canShape(u)) return -Infinity;
  const forms = this.shapeForms(a, u), form = this.shapePick(u, a, forms);
  const lost = a.ext.shape.kind === 'change' ? 0 : slotsLost(u, a.ext.shape.moonSpells, u.actions) * W.slot;     // Shapechange keeps its spells, a Moon druid its circle spells
  return form ? (this.shapeWorth(u, a, form, t) - lost) * W.value : -Infinity;
};
/* Animal Shapes on t of u's side (willing): t's best form's worth, as t's side reads it, less the slots t could not cast */
Sim.prototype.v2AnimalValue = function (u, a, t) {
  if (t.team !== u.team || !this.canShape(t) || !t.v2P) return 0;
  const W = t.v2P.shape, form = this.shapePick(t, a, this.shapeForms(a, t));
  return form ? Math.max(0, (this.shapeWorth(t, a, form, nearestFoe(this, t)) - slotsHeld(t) * W.slot) * u.v2P.shape.value) : 0;
};
/* Polymorph on foe t: the chance it lands x what the beast takes from its damage a round x the rounds the rest of the fight
   takes, less the temporary HP it hands the target */
Sim.prototype.v2Polymorph = function (u, a, t, ctx, noLR) {
  const W = u.v2P.w, P = u.v2P.shape;
  if (a.ext.shape.kind !== 'polymorph' || t.shape || !this.canShape(t)) return 0;     // Shapechange and Animal Shapes never go on a foe
  const dc = Number(avgDice(a.saveDC));
  const pFail = 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - dc) / 20)));
  const forms = this.shapeForms(a, t);
  if (!forms.length) return 0;
  const form = forms.slice().sort((p, q) => (this.shapeForm(t, p).dpr * 3 + p.hp) - (this.shapeForm(t, q).dpr * 3 + q.hp))[0];
  const lost = Math.max(0, this.kDpr(u, t) - this.shapeForm(t, form).dpr * P.beastHit);
  const myDpr = ctx.myTeam.reduce((s, o) => s + (o.dpr || 0), 0) * 0.6;
  const rest = Math.min((a.ext && a.ext.hold) || 10, ctx.foes.reduce((s, e) => s + (e === t ? 0 : this.kHp(u, e)), 0) / Math.max(1, myDpr));
  let v = pFail * Math.max(0, lost * Math.min(rest, P.rounds) * W.concKeep - form.hp * P.temp);
  if (this.incap(t)) v *= 0.1;
  if (!noLR) { const c = this.v2LegResCut(u, a, t, ctx); if (c) { if (c.burn !== undefined) return c.burn; v *= c.mult; } }
  return v * W.control * P.value;
};
/* what u's running Polymorph is worth keeping */
Sim.prototype.shapeHeld = function (u, id) {
  let v = 0;
  for (const o of this.units) if (o.shape && o.shape.kind === 'polymorph' && o.shape.src === u.uid && o.shape.id === id && !o.dead && o.team !== u.team) v += Math.max(0, o.shape.was.dpr - o.dpr * u.v2P.shape.beastHit) * u.v2P.shape.rounds;
  if (u.shape && u.shape.kind === 'change' && u.shape.id === id) v += (u.temp || 0) * u.v2P.shape.temp;     // its own Shapechange: the temporary HP it would lose
  return v;
};

/* ---- Starry Form (Circle of the Stars; docs/ai-v2.md "Phase 13b as built"). A constellation is a buff with b.starry: Archer's strikes come
   from its follow-up action (requiresBuff), Chalice's heal rider and Dragon's floor are read by doAction and saveRoll ---- */
/* Chalice: the druid or a creature of its side within 30 ft regains the rider's HP; one at 0 HP first, then the one missing most */
Sim.prototype.starChalice = function (u, b) {
  let best = null, bv = 0;
  for (const o of this.units) {
    if (o.team !== u.team || o.dead || !o.onBoard || o.hp >= o.maxHp || (o !== u && this.dist(u, o) > 30)) continue;
    const v = (o.hp <= 0 ? o.maxHp : 0) + o.maxHp - o.hp;
    if (v > bv) { bv = v; best = o; }
  }
  if (!best) return;
  const was = best.hp;
  this.heal(u, best, rollDice(b.healRider, this.R, false), false);
  this.ev('heal', `${u.name} → ${best.name}: Starry Form: Chalice, +${best.hp - was} HP`, { uid: u.uid, target: best.uid });
};
/* the buff a constellation's action puts on (Archer's comes with its strike: ext.grantsBuff) */
const starBuff = a => { const g = a.ext.grantsBuff; return g ? { act: { id: g.id, name: g.name || a.name, ext: Object.assign({ endsOnIncap: g.endsOnIncap !== false }, g.ext) }, data: { duration: g.duration || 'entire encounter' } } : { act: a, data: a.buff || { duration: 'entire encounter' } }; };
/* what a constellation adds over the rest of the fight (AI_BASE.shape: starHeal, starCasts, starConc). Archer: its strike each later round;
   Chalice: the rider on the slot heals expected; Dragon: the held concentration × how much less likely the foes' hits are to break it.
   Full of Stars' resistance is on all three alike, so it does not tell them apart (the activation's value adds it: v2StarValue) */
Sim.prototype.starWorth = function (u, a, ctx) {
  const W = u.v2P.shape, sx = starBuff(a).act.ext, R = ctx.rounds;
  let v = 0;
  if (sx.starry === 'archer') {
    const f = u.actions.find(o => o.ext && o.ext.requiresBuff === a.ext.grantsBuff.id && o.type === 'atk'), t = nearestFoe(this, u);
    if (f && t) v += this.expected(u, f, t) * Math.max(0, R - 1) * u.v2P.w.concKeep;
  }
  if (sx.healRider) {
    const heals = u.actions.some(o => o.type === 'heal' && o._spell && o._spell.level > 0 && !o.tempHP);
    const slots = (u.slots || []).reduce((s, n) => s + n, 0);
    if (heals) v += Math.min(slots, R * W.starCasts) * avgDice(sx.healRider) * W.starHeal;
  }
  if (sx.concMin && u.concentrating) {
    const held = this.v2Holding(u, ctx);
    if (held > 0 && ctx.incoming > 0) {
      const per = Math.max(5, ctx.incoming / Math.max(1, Math.min(3, ctx.foes.length))), hits = ctx.incoming / per;
      const need = Math.max(10, Math.floor(per / 2)) - this.concMod(u);           // the d20 that keeps it
      let p0 = Math.min(1, Math.max(0, (need - 1) / 20));
      const p1 = need <= sx.concMin ? 0 : p0;
      if (u.warCaster) p0 *= p0;
      const brk = p => 1 - Math.pow(1 - p, hits * R);
      v += held * Math.max(0, brk(p0) - brk(u.warCaster ? p1 * p1 : p1)) * W.starConc;
    }
  }
  return v;
};
/* taking a constellation as a bonus action (Chalice, Dragon; Archer is an attack, priced by v2Value with its strikes to come) */
Sim.prototype.v2StarValue = function (u, a, ctx) {
  if (u.buffs.some(b => b.starry)) return -Infinity;
  const sx = starBuff(a).act.ext;
  const guard = sx.resist ? ctx.incoming * 0.5 * 0.8 * ctx.rounds : 0;          // Full of Stars, as Rage's resistance is priced (v2SelfValue)
  return (this.starWorth(u, a, ctx) + guard) * u.v2P.shape.value;
};
/* Twinkling Constellations (level 10): as its turn starts, the constellation it is worth most in, if that beats the one it has by starKeep */
Sim.prototype.starSwap = function (u) {
  const cur = u.buffs.find(b => b.starry);
  if (!cur || this.incap(u)) return;
  const ctx = this.v2Ctx(u, this.speedOf(u)), W = u.v2P.shape;
  const opts = u.actions.filter(a => a.ext && a.ext.starry);
  const now = opts.find(a => a.ext.starry === cur.starry);
  let best = null, bv = now ? this.starWorth(u, now, ctx) : 0;
  for (const a of opts) if (a !== now) { const v = this.starWorth(u, a, ctx) - W.starKeep; if (v > bv) { bv = v; best = a; } }
  if (!best) return;
  const nb = starBuff(best);
  this.dropBuffs(u, b => b === cur);
  this.addBuff(u, u, nb.act, Object.assign({}, nb.data));
  this.ev('buff', `${u.name}: Twinkling Constellations, ${nb.act.name}`, { uid: u.uid });
};

/* Enlarge (docs/ai-v2.md "Rules backlog", 3): u grows one size, its body at the nearest square within one square where it fits; no room, no change.
   Returns what it was ({ size, n }) or null. sizeBack puts it back (the spell's end, the fight's end). step −1: Reduce, a size smaller ("Rules backlog,
   group 2"): the top-left square stays (a smaller body fits where the bigger one stood); Tiny stays Tiny */
Sim.prototype.sizeGrow = function (u, step) {
  if (u.sizeWas || u.sqN || u.shape || u.mountedOn || u.rider || u.swallowedBy || (u.inside && u.inside.length) || !u.onBoard) return null;
  const i = SIZES.indexOf(u.size || 'Medium'), j = i + (step === -1 ? -1 : 1);
  if (i < 0 || j < 0 || j >= SIZES.length) return null;
  const next = SIZES[j], n = footOf(next), was = { size: u.size, n: u.n };
  if (n < u.n) u.n = n;
  else if (n !== u.n) {
    const at = this.shapeSpot(u, n, 1);
    if (!at) return null;
    u.x = at.x; u.y = at.y; u.n = n;
  }
  u.size = next; u.sizeWas = was;
  (this.shapeSeen || (this.shapeSeen = new Set())).add(u.uid);
  this.shapeDirty(u);
  return was;
};
Sim.prototype.sizeBack = function (u) {
  const was = u.sizeWas;
  if (!was) return;
  u.sizeWas = null; u.size = was.size;
  if (was.n !== u.n) {
    const at = u.dead ? null : this.shapeSpot(u, was.n, Math.max(this.W, this.H));
    if (at) { u.x = at.x; u.y = at.y; }
    u.n = was.n;
  }
  this.shapeDirty(u);
  if (this.record && !u.dead) this.ev('effect', `${u.name} is back to its own size (${u.size})`, { uid: u.uid });
};

Object.assign(ENG, { SHAPE_FORMS });
})(typeof window !== 'undefined' ? window : globalThis);
