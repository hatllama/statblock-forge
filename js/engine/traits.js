/* TACTICAL ENGINE: custom mechanics, the trait hooks (file list and how the parts share names: js/engine/base.js).
   ext.traits (docs/custom-mechanics.md): traitRun and the words' conditions (tCond) and effects (tDo, tDo2), the "near" holders, guards and
   absorption, and the coin flips (ext.coin and the trait word `coin`). Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { Sim, rollDice, avgDice, DANGER_CONDS, freqKind, rcKey, TRAIT_NEAR, tTypeShare, magicSource, tTypeOf, sizeIdx, tCondName, gearWeapon, spellStats } = ENG;

/* a coin flip (ext.coin = { p: 0.5, heads: OUTCOME, tails: OUTCOME }, docs/ai-v2.md "Pasquale Minuzzi"): the seeded generator decides; the outcome's buff goes
   on the flipper (spent by its next attack roll, ended by `lasts`: 'turn' this turn, 'next' its next turn), with the extra damage carried on it.
   Returns { heads, out }; `out.miss` is for the caller (a reaction that turns a hit into a miss). */
/* the coin itself, one draw of the seeded generator: heads with chance c.p (default even). Shared by ext.coin and the trait word `coin` */
/* a die in place of the coin (c.die, c.on 'even' | 'odd': The Copper's d20, docs/custom-mechanics.md G): "heads" is the roll the wording names first; the roll is kept in this.coinRoll */
Sim.prototype.coinHeads = function (c) {
  if (c.die) { const r = this.R.d(c.die); this.coinRoll = r; return (r % 2 === 0) === (c.on !== 'odd'); }
  this.coinRoll = 0;
  return this.R() < (typeof c.p === 'number' ? c.p : 0.5);
};
Sim.prototype.coinFlip = function (u, a) {
  const c = a.ext.coin, heads = this.coinHeads(c), out = (heads ? c.heads : c.tails) || {};
  // Testa o Croce (docs/ai-v2.md "Violana Minuzzi"): every attack roll for the rest of the turn (all), the word on its held attacks until the start of its
  // next turn (held: Disadvantage instead of Advantage, or extra dice; heldShot reads u.heldFx), an attack made at once (coinAttack, after the flip's line)
  if (out.buff && out.all) {
    this.addBuff(u, u, { id: a.id + ':coin', name: a.name }, Object.assign({}, out.buff, { duration: 'until the end of its turn' }), { endTurn: u.turnNo || 0 });
    return { heads, out };
  }
  if (out.held) u.heldFx = Object.assign({}, u.heldFx || {}, out.held, { name: a.name });
  if (out.buff) {
    const extra = {};
    if (out.lasts === 'turn') extra.endTurn = u.turnNo || 0;
    else if (out.lasts === 'next') extra.endTurn = (u.turnNo || 0) + 1;
    if (out.hitDmg) { extra.hitDmg = out.hitDmg; extra.hitType = out.hitType; }
    this.addBuff(u, u, { id: a.id + ':coin', name: a.name }, Object.assign({}, out.buff, { duration: 'next attack roll' }), extra);
  }
  return { heads, out };
};
Sim.prototype.coinWords = function (out) {
  const bits = [];
  if (out.attack) bits.push(`one ${out.attack.weapon || 'weapon'} attack now${out.attack.adv ? ' with advantage' : ''}`);
  if (out.held && out.held.dis) bits.push('its held attacks have disadvantage instead of advantage');
  if (out.held && out.held.dice) bits.push(`+${out.held.dice}${out.held.type ? ' ' + out.held.type : ''} on each held attack that hits`);
  if (out.all && out.buff && out.buff.condition === 'Attacks with Disadvantage') bits.push('disadvantage on attack rolls until the end of its turn');
  else if (out.all && out.buff && out.buff.condition === 'Attacks with Advantage') bits.push('advantage on attack rolls until the end of its turn');
  if (out.miss) bits.push('the attack misses instead');
  if (out.buff && !out.all && out.buff.condition === 'Attacks with Advantage') bits.push('advantage on its next attack roll');
  if (out.buff && !out.all && out.buff.condition === 'Attacks with Disadvantage') bits.push('disadvantage on its next attack roll');
  if (out.hitDmg) bits.push(`+${out.hitDmg}${out.hitType ? ' ' + out.hitType : ''} on a hit`);
  return bits.join(', ') || 'nothing';
};
/* ----- custom mechanics: the trait hooks (ext.traits; docs/custom-mechanics.md) -----
   traitRun(u, when, sc) runs u's traits for one trigger: each one whose conditions hold (and whose `once` is free) applies its effects to `out`,
   which the caller reads: { first, all, dmg, extra, burn, advantage, reroll }. sc is the scope: { a, tgt, natural, kind, nth, unused, src, targets }.
   beforeAction runs the coins first (a burn stops everything after it, nothing is paid), then the rest. Returns null when nothing fired. */
const tLow = s => String(s || '').replace(/ \(L\d\)$/, '').trim().toLowerCase();
Sim.prototype.tCond = function (u, list, sc) {
  for (const c of list || []) for (const k in c) {
    const v = c[k], a = sc.a;
    if (k === 'notMoved') { if (u.movedThisTurn) return false; }
    else if (k === 'has') { if ((u.uses.get('res:' + v.res) || 0) < (v.min === undefined ? 1 : v.min)) return false; }
    else if (k === 'action') { if (!a || tLow(a.name) !== tLow(v)) return false; }
    else if (k === 'weapon' && a && a.ext && a.ext.swings) { if (tLow(a._weapon || a.ext.swings[0].name) !== tLow(v) && tLow(a.name) !== tLow(v)) return false; }      // a mixed routine: this swing's weapon
    else if (k === 'weapon') { if (!a || (tLow(a.name) !== tLow(v) && !(a.ext && a.ext.weapon && tLow(a.ext.weapon) === tLow(v)))) return false; }
    else if (k === 'ranged') { if (!a || ((a._range || 5) > 10) !== v) return false; }
    else if (k === 'melee') { if (!a || ((a._range || 5) <= 10) !== v) return false; }
    else if (k === 'gear') { if (gearWeapon(a) !== v) return false; }
    else if (k === 'natural') { if (sc.natural !== v) return false; }
    else if (k === 'rollIs') { if (v.indexOf(sc.kind) < 0) return false; }
    else if (k === 'vs') { if (!(typeof sc.magic === 'boolean' ? sc.magic : magicSource(a))) return false; }
    else if (k === 'saveIs') { if (!(sc.ab === 'strdex' ? v.indexOf('str') >= 0 && v.indexOf('dex') >= 0 : v.indexOf(sc.ab) >= 0)) return false; }   // the ability of the save
    else if (k === 'nthHit') { if (sc.nth !== v) return false; }
    else if (k === 'ownTurn') { if ((this.current === u) !== v) return false; }
    // v2 words (docs/custom-mechanics.md "Vocabulary v2")
    else if (k === 'hpBelow') { if (u.hp * 100 > v * u.maxHp) return false; }
    else if (k === 'flag') { if (!(u.tFlags && u.tFlags[v])) return false; }
    else if (k === 'noFlag') { if (u.tFlags && u.tFlags[v]) return false; }
    else if (k === 'within') { const o = tOther(sc); if (!o || !o.onBoard || (o !== u && this.dist(u, o) > v) || (sc.pre !== undefined && sc.pre <= v)) return false; }   // foeEnters: it was outside before the step
    else if (k === 'beyond') { const o = tOther(sc); if (!o || !o.onBoard || this.dist(u, o) < v) return false; }   // "at least 15 feet away" (Sweet Spot; docs/custom-mechanics.md K)
    else if (k === 'moved') { if (((u._walked || 0) * 5) < v) return false; }
    else if (k === 'charge') {          // H: walked that far and ends that much closer to the target than where the turn started
      const o = sc.tgt, ft = typeof v === 'number' ? v : v.ft;
      if (!o || (u._walked || 0) * 5 < ft || this.distXY(u._sx, u._sy, o) - this.dist(u, o) < ft || (v.size && sizeIdx(o.size, 2) > sizeIdx(v.size, 3))) return false;
    }
    else if (k === 'dmgType') { if (!(tTypeShare(sc.dtype, v) > 0)) return false; }
    else if (k === 'crit') { if (!!sc.crit !== v) return false; }
    else if (k === 'allyWithin' || k === 'noAllyWithin' || k === 'foeWithin' || k === 'noFoeWithin') {
      const ally = k === 'allyWithin' || k === 'noAllyWithin', any = this.units.some(o => o !== u && o.onBoard && !o.dead && o.hp > 0 && (o.team === u.team) === ally && this.dist(u, o) <= v);
      if (any !== (k === 'allyWithin' || k === 'foeWithin')) return false;
    }
    else if (k === 'ally') { const o = tOther(sc); if (!o || o.team !== u.team) return false; }
    else if (k === 'foe') { const o = tOther(sc); if (!o || o.team === u.team) return false; }
    else if (k === 'canAct') { if (u.hp <= 0 || this.incap(u)) return false; }
    else if (k === 'attack') { if (!!sc.attack !== v) return false; }
    else if (k === 'marked') { const o = tOther(sc); if (!o || tMarksOn(o, u, v.name) < (v.min === undefined ? 1 : v.min)) return false; }
    // Phase 9: the attack roll's target (nearAttack), a buff up on the holder
    else if (k === 'targetAlly') { const o = sc.vs; if (!o || o === u || o.team !== u.team) return false; }
    else if (k === 'targetWithin') { const o = sc.vs; if (!o || !o.onBoard || this.dist(u, o) > v) return false; }
    else if (k === 'spell') { if (!a || (!!(a._spell || (a.ext && a.ext.innateSpell))) !== v) return false; }
    else if (k === 'shaped') { if (!!(u.shape && u.shape.kind === 'wild') !== v) return false; }      // Lunar Form (docs/ai-v2.md "Phase 15")
    else if (k === 'standing') { if ((u.hp > 0) !== v) return false; }                                 // Survivor's Heroic Rally (Phase 15)
    else if (k === 'buffOn') { const n = tLow(v); if (!u.buffs.some(b => tLow(b.name || '').indexOf(n) === 0)) return false; }
    else if (k === 'used') { if (!(this.current === u && u.usedAt && u.usedAt[tLow(v)] === this.turnSeq)) return false; }    // "if it used Hasten this turn" (spend: u.usedAt)
    // Phase 10: the light where it stands (orDarker / orBrighter widen inLight; read with it)
    else if (k === 'inLight') {
      const want = { dark: 0, dim: 1, bright: 2, sun: 3 }[v], lv = Math.max(0, this.lightOn(u.x, u.y, u.n));
      const ok = list.some(c => c && c.orDarker) ? lv <= want : list.some(c => c && c.orBrighter) ? lv >= want : (want === 2 ? lv >= 2 : lv === want);
      if (!ok) return false;
    }
    else if (k === 'orDarker' || k === 'orBrighter') { /* read with inLight */ }
    // G (docs/custom-mechanics.md, Ruggero Minuzzi): surprise, an unseen source, an ability not seen before, any of several, a hit on a target it already hit
    else if (k === 'surprised') { if (!!(this.surprised && this.surprised[u.team]) !== v) return false; }
    else if (k === 'srcUnseen') { const o = sc.src; if (!o || o === u || this.tUnseen(u, o, sc) !== v) return false; }
    else if (k === 'newAbility') { if ((!!sc.a && !!sc.src && sc.src !== u && tAbility(sc.a) && !(u.tAbil && u.tAbil.has(tAbilKey(sc.src, sc.a)))) !== v) return false; }
    else if (k === 'any') { if (!v.some(c => this.tCond(u, [c], sc))) return false; }
    else if (k === 'hitBefore') { if (((sc.nth || 0) >= 2) !== v) return false; }
    // I: common monster traits (Martial Advantage, Sneak Attack, Blood Frenzy)
    else if (k === 'targetNearAlly') { const ts = tTargetsOf(sc); if (!ts.length || !ts.every(o => this.allyNear(u, o, v))) return false; }
    else if (k === 'targetHurt') { const ts = tTargetsOf(sc); if (!ts.length || !ts.every(o => o.hp < o.maxHp)) return false; }
    else if (k === 'sneak') { const o = sc.tgt; if (!o || !(sc.adv || (this.allyNear(u, o, 5) && !sc.dis))) return false; }
    else return false;                                  // a word this engine does not know: the trait never fires
  }
  return true;
};
/* the scope's other creature: the target of its attack, or whoever is hurting it (v2 words with to: 'other') */
const tOther = sc => (sc && (sc.tgt || sc.src)) || null;
/* the creatures an attack trait looks at: the target of this hit, or every target of the action about to be made */
const tTargetsOf = sc => sc.tgt ? [sc.tgt] : (sc.targets || []);
/* does u have a standing, awake ally (not u, not o) within ft of o? (Martial Advantage, Sneak Attack) */
Sim.prototype.allyNear = function (u, o, ft) {
  return this.units.some(a => a !== u && a !== o && a.team === u.team && a.onBoard && !a.dead && a.hp > 0 && !this.incap(a) && this.dist(a, o) <= ft);
};
/* G (docs/custom-mechanics.md): an ability is its user's statblock and the action's name, so a second goblin's Scimitar is one it has seen */
const tAbilKey = (src, a) => (src.tplId || src.uid) + '|' + tLow(a.name);
/* an "ability" is anything but a plain weapon attack (a sword, a bow, a javelin): a spell, a save effect, an area, a feature's action */
const tAbility = a => !!a && !(a.type === 'atk' && !a.useSaves && !a._spell && !(a.ext && (a.ext.innateSpell || a.ext.area || a.ext.magical || a.ext.itemSpell)));
/* could u not see o as o hurt it? An attack roll says (sc.unseen, taken before the roll gave the attacker away); otherwise sight now */
Sim.prototype.tUnseen = function (u, o, sc) {
  if (sc.unseen) return true;
  return this.sightOn() ? !this.sees(u, o) : (this.has(o, ['Invisible']) && !u.blindsight);
};
/* after an action of u: every watcher (a creature with newAbility in its traits) that could see u has now seen it (this.tWatch: per fight, null without) */
Sim.prototype.tSaw = function (u, a) {
  if (!a || !a.name) return;
  for (const h of this.tWatch) if (h !== u && !h.dead && h.onBoard && this.sees(h, u)) (h.tAbil = h.tAbil || new Set()).add(tAbilKey(u, a));
};
/* a passive trait's standing AC (Formation): the ac of every passive trait whose conditions hold now */
Sim.prototype.tPassiveAc = function (u) {
  let n = 0;
  for (const t of u.traits.passive) if (this.tCond(u, t.if, {})) for (const e of t.do) if (typeof e.ac === 'number') n += e.ac;
  return n;
};
/* the end of u's turn: a flag set to last until the end of its next turn (flag { lasts: 'next' }) drops */
Sim.prototype.tFlagsEnd = function (u) {
  for (const k in u.tFlags) {
    const f = u.tFlags[k];
    if (f && f.until !== undefined && f.until <= (u.turnNo || 0)) { delete u.tFlags[k]; if (this.record) this.ev('effect', `${u.name}: no longer ${k}`, { uid: u.uid }); }
  }
};
/* the marks holder u has left on o under one name (kept on o, per holder: o.tMarks['uid|name'], cleared each fight) */
const tMarksOn = (o, u, name) => (o.tMarks && o.tMarks[u.uid + '|' + name]) || 0;
/* per fight: who holds a trait about what other creatures do (auras, movement, guards); null when nobody does, so the hooks cost one test */
Sim.prototype.tNearSetup = function () {
  let n = null;
  for (const u of this.units) if (u.traits) for (const w of TRAIT_NEAR) if (u.traits[w]) ((n = n || {})[w] = n[w] || []).push(u);
  this.tNear = n;
  // held attacks (ext.heldShot, Held Shot) and moveEnds traits (Pull Back): what moves, attacks, casts or uses an object is watched (docs/ai-v2.md "Violana Minuzzi")
  this.heldN = this.units.some(u => u.actions.some(a => a.ext && a.ext.heldShot));
  this.moveN = !!(n && n.moveEnds) || this.heldN;
  // a free move outside the turn (the trait word shift, a reaction's ext.react.shift): a routine re-aims a swing whose target it took out of range
  this.shiftN = this.units.some(u => u.actions.some(a => a.ext && a.ext.react && a.ext.react.shift) ||
    (u.traits && Object.keys(u.traits).some(k => Array.isArray(u.traits[k]) && u.traits[k].some(t => t.do && t.do.some(e => e && e.shift)))));
  this.trigN = this.units.some(u => u.actions.some(a => a.actionSlot === 4 && a.ext && a.ext.trig));    // a reaction with its own trigger (trigStrike)
  this.sentinels = this.units.some(u => u.sentinel) ? this.units.filter(u => u.sentinel) : null;      // Sentinel holders (docs/ai-v2.md "Phase 9")
  this.anyPortent = this.units.some(u => u.portentDice && u.portentDice.length);                      // a Diviner with stored d20s (portentPick)
  this.turnN = this.units.some(u => u.turnWard);                                                      // Turn Resistance / Immunity (turnWardOn)
  this.leadN = this.units.some(u => u.lead || u.actions.some(a => a.ext && a.ext.lead));              // Leadership (leadOf)
  this.noHealN = this.units.some(u => u.noHealAura) ? this.units.filter(u => u.noHealAura) : null;    // an aura that stops healing (healBlocked)
  if (this.units.some(u => u.dispelWeak)) this.dispelActs();                                          // Antimagic Susceptibility
  this.auraImm = this.units.some(u => u.auraImmune) ? this.units.filter(u => u.auraImmune) : null;    // Aura of Courage holders
  this.vengers = this.units.some(u => u.retal && u.actions.some(a => a.ext && a.ext.vengeance)) ? this.units.filter(u => u.retal && u.actions.some(a => a.ext && a.ext.vengeance)) : null;   // Soul of Vengeance holders (Phase 15)
  // G: who watches for abilities it has not seen (newAbility, also inside any); null when nobody does, so doAction pays one test
  const watches = list => (list || []).some(c => c && (c.newAbility !== undefined || (Array.isArray(c.any) && watches(c.any))));
  const w = this.units.filter(u => u.traits && Object.keys(u.traits).some(k => u.traits[k].some(t => watches(t.if))));
  this.tWatch = w.length ? w : null;
};
/* Antimagic Susceptibility (docs/ai-v2.md "Fanmade statblocks, round 2"): whoever can cast Dispel Magic gets it as a cast at such a creature: a Constitution
   save or Unconscious for a minute. No other creature is a target of it (targetIf 'dispelWeak'), so it stays harmless for the rest of the day */
Sim.prototype.dispelActs = function () {
  for (const u of this.units) {
    const d = u.actions.find(a => /^dispel magic\b/i.test(a.name || '') && (a._spell || (a.ext && a.ext.innateSpell && freqKind(a.freq) === 'at will')));
    if (!d || u.actions.some(a => a.ext && a.ext.targetIf === 'dispelWeak')) continue;
    const dc = spellStats(u).dc;
    u.actions.push(Object.assign({}, d, { id: d.id + ':weak', name: 'Dispel Magic (antimagic)', type: 'debuff', target: 'enemy with highest DPR', targets: 1, condition: 'default', saveDC: dc,
      buff: { duration: 'entire encounter', condition: 'Unconscious' }, _range: 120, _near: undefined,
      ext: Object.assign({}, d._spell ? {} : { innateSpell: true }, { range: 120, saveAbility: 'con', targetIf: 'dispelWeak' }) }));
  }
};
/* ----- docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership" -----
   what t has against effects that turn undead: 'immune', 'adv' or null; its own (within 0), or an aura of a creature on its side (undead only) */
Sim.prototype.turnWardOn = function (t) {
  let r = null;
  if (!this.turnN) return r;
  const undead = /undead/i.test(String((t.tpl && t.tpl.type) || ''));
  for (const h of this.units) {
    if (!h.turnWard || h.team !== t.team || (h !== t && (!undead || h.dead || h.hp <= 0 || !h.onBoard || !t.onBoard))) continue;
    for (const w of h.turnWard) if (h === t || (w.within > 0 && this.dist(h, t) <= w.within)) { if (w.immune) return 'immune'; if (w.adv) r = 'adv'; }
  }
  return r;
};
/* the best Leadership die o has now: { h, dice, avg } or null. A leader on its side, not o itself, within range, able to act, that sees it; one die at a
   time. obs: as obs's side knows it (a foe's leader counts in open mode, or once heard) */
Sim.prototype.leadOf = function (o, obs) {
  let best = null;
  for (const h of this.units) {
    if (h === o || h.team !== o.team || h.dead || h.hp <= 0 || !h.onBoard || !o.onBoard) continue;
    const up = h.buffs.length ? h.buffs.find(b => b.lead) : null;
    for (const L of [h.lead, up && up.lead]) {
      if (!L || (best && avgDice(L.dice) <= best.avg) || this.dist(h, o) > L.within || this.incap(h) || !this.sees(h, o)) continue;
      if (obs && !h.leadHeard && this.kOf(obs, h)) continue;
      best = { h, dice: L.dice, avg: avgDice(L.dice) };
    }
  }
  return best;
};
/* the die on a roll of o's, rolled (0: nobody leads it) */
Sim.prototype.leadRoll = function (o) {
  const L = this.leadN ? this.leadOf(o) : null;
  if (!L) return 0;
  L.h.leadHeard = true;
  return rollDice(L.dice, this.R, false);
};
/* the same in an estimate of obs's side */
Sim.prototype.leadAvg = function (o, obs) { const L = this.leadN ? this.leadOf(o, obs) : null; return L ? L.avg : 0; };
/* "This effect ends if it is incapacitated" (a minute of Leadership; an always-on one only waits) */
Sim.prototype.leadEnd = function (h) {
  if (!h.buffs.some(b => b.lead)) return;
  this.dropBuffs(h, b => !!b.lead);
  if (this.record) this.ev('effect', `${h.name} can no longer lead its side`, { uid: h.uid });
};
/* every holder's `when` traits about creature o (its turn starting, its attack roll, its save): the effects that land on the roll, summed */
Sim.prototype.tNearRun = function (when, o, sc) {
  const hs = this.tNear && this.tNear[when];
  if (!hs) return null;
  let res = null;
  for (const h of hs) {
    if (h.dead || !h.onBoard || h.hp <= 0 || (when === 'nearTurnStart' && h === o)) continue;     // its own turn is turnStart's
    const r = this.traitRun(h, when, Object.assign({}, sc, { tgt: o }));
    if (!r) continue;
    res = res || { advantage: false, disadvantage: false, bonus: 0 };
    if (r.advantage) res.advantage = true;
    if (r.disadvantage) res.disadvantage = true;
    res.bonus += r.bonus || 0;
  }
  return res;
};
const tOnceKey = (s, t) => t.once === 'round' ? 'r' + s.round : t.once === 'fight' ? 'f' : 't' + s.turnSeq;
Sim.prototype.tOnceFree = function (u, t) {
  if (!t.once) return true;
  if (t.once === 'day') return !u.uses.get('__tday' + t.idx);      // u.uses lives all day (a party member's), a monster's only its fight
  return !(u.tOnce && u.tOnce[t.idx] === tOnceKey(this, t));
};
Sim.prototype.tMark = function (u, t) {
  if (!t.once) return;
  if (t.once === 'day') { u.uses.set('__tday' + t.idx, 1); return; }
  (u.tOnce = u.tOnce || {})[t.idx] = tOnceKey(this, t);
};
Sim.prototype.traitRun = function (u, when, sc) {
  const list = u.traits && u.traits[when];
  if (!list) return null;
  sc = sc || {};
  // reaction: true spends its reaction, so it needs one and must be able to act
  const live = list.filter(t => this.tOnceFree(u, t) && (!t.reaction || (u.reaction && u.hp > 0 && !u.dead && !this.incap(u))) && this.tCond(u, t.if, sc));
  if (!live.length) return null;
  if (sc.before) sc.before();                     // the caller's log first (a walk so far, foeEnters)
  const out = { first: {}, all: {}, dmg: [], extra: 0, burn: false, advantage: false, reroll: false, said: [] };
  live.forEach(t => { this.tMark(u, t); this.learnTrait(u, t); if (t.reaction) { u.reaction = false; out.said.push(`${u.name} uses its reaction (${t.name || 'a trait'})`); } });
  const isCoin = e => e && Object.prototype.hasOwnProperty.call(e, 'coin');
  const passes = when === 'beforeAction' ? [true, false] : [null];
  for (const coins of passes) for (const t of live) {
    if (out.burn) break;
    for (const e of t.do) if (coins === null || isCoin(e) === coins) { this.tDo(u, t, e, sc, out); if (out.burn) break; }
  }
  if (out.said.length && this.record) this.ev('effect', out.said.join('; '), { uid: u.uid });
  return out;
};
/* o touched u without hitting it (a Grapple or Shove; docs/ai-v2.md "The last of the SRD", 6): u's traits that hold whatever hits it in melee (Adhesive:
   an onDamaged trait whose effects are all grapple) hold o too; nothing else of u's onDamaged runs (no damage was dealt) */
Sim.prototype.touchStick = function (u, o) {
  const list = (u.traits.onDamaged || []).filter(t => t.do.length && t.do.every(e => Object.keys(e)[0] === 'grapple') && this.tOnceFree(u, t));
  if (!list.length) return;
  const out = { first: {}, all: {}, dmg: [], extra: 0, burn: false, advantage: false, reroll: false, said: [] };
  for (const t of list) { this.tMark(u, t); this.learnTrait(u, t); for (const e of t.do) this.tDo(u, t, e, { src: o }, out); }
  if (out.said.length && this.record) this.ev('effect', out.said.join('; '), { uid: u.uid });
};
Sim.prototype.tDo = function (u, t, e, sc, out) {
  const k = Object.keys(e)[0], v = e[k], nm = t.name || 'a trait';
  if (k === 'gain' || k === 'lose') {
    const key = 'res:' + v.res, pool = u.resMax && u.resMax[v.res];
    if (!pool) return;
    const cur = u.uses.get(key) || 0, cap = typeof v.cap === 'number' ? v.cap : +pool.uses || 0;
    let n;
    if (k === 'gain') n = (typeof v.n === 'number' ? v.n : 1) * (v.perUnused ? v.perUnused.filter(p => (sc.unused || []).indexOf(p) >= 0).length : 1);
    else n = typeof v.n === 'number' ? v.n : (v.round === 'down' ? Math.floor : Math.ceil)(cur * v.frac - 1e-9);
    const now = k === 'gain' ? Math.max(cur, Math.min(cap, cur + n)) : Math.max(0, cur - n);
    if (now === cur) return;
    u.uses.set(key, now);
    out.said.push(`${u.name} ${k === 'gain' ? 'gains' : 'loses'} ${Math.abs(now - cur)} ${v.res} (${nm}): ${now}/${cap}`);
  } else if (k === 'extraAttacks') {
    const key = 'res:' + v.pay, have = u.uses.get(key) || 0, top = Math.min(have, typeof v.max === 'number' ? v.max : have);
    const n = t.optional ? Math.max(0, Math.min(top, Math.round(this.v2ExtraAttacks(u, sc.a, sc.targets || [], top, out)))) : top;
    if (n > 0) { u.uses.set(key, have - n); out.extra += n; out.said.push(`${u.name} spends ${n} ${v.pay} for ${n} more attack${n > 1 ? 's' : ''} (${nm})`); }
  } else if (k === 'coin') {
    if (t.optional && !this.v2FlipBefore(u, sc.a, sc.targets || [], v, out)) return;
    const heads = this.coinHeads(v), fx = (heads ? v.heads : v.tails) || [];
    out.said.push(`${u.name} flips the coin (${nm}): ${heads ? 'heads' : 'tails'}${fx.length ? ' — ' + fx.map(x => Object.keys(x)[0]).join(', ') : ''}`);
    out.coin = heads ? 'heads' : 'tails';
    for (const x of fx) { this.tDo(u, t, x, sc, out); if (out.burn) break; }
  } else if (k === 'autoHit' || k === 'autoCrit' || k === 'ignoreResistance') (v === 'first' ? out.first : out.all)[k] = true;
  else if (k === 'ignoreCover') out.all.ignoreCover = true;
  else if (k === 'noLongRangeDisadvantage') out.all.noLong = true;          // long range without Disadvantage (attackRoll; docs/ai-v2.md "Long range and the next turn's attack")
  else if (k === 'extraDamage') out.dmg.push({ dice: v.dice, type: v.type || '', name: nm });
  else if (k === 'advantage') out.advantage = true;
  else if (k === 'reroll') out.reroll = true;
  else if (k === 'burn') { out.burn = true; out.said.push(`${u.name}'s ${sc.a ? sc.a.name : 'action'} is burnt: no attack`); }
  // ignoreLoading: accepted, nothing to do (the War Table never models loading)
  else this.tDo2(u, t, k, v, sc, out, nm);
};
/* what R names of u's comes back (the trait word recharge, ext.refresh; docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained"): a recharge roll won,
   a 1/fight use, R.n uses (0 or none: every one) of a limited action, of a pool by its name, of Legendary Resistance; never above its count. 'all': its
   actions, as the trait word has it. Returns the names. dry: only says what would come back, one { a, n } per action or { res, n } */
Sim.prototype.refreshUses = function (u, R, dry) {
  const all = R.what === 'all', names = all ? [] : R.what.map(tLow), top = R.n > 0 ? R.n : Infinity, back = [];
  const put = (key, max, name, x) => {
    const cur = u.uses.get(key) || 0, n = Math.min(top, max - cur);
    if (!(n > 0)) return;
    if (!dry) u.uses.set(key, cur + n);
    back.push(dry ? Object.assign({ n }, x) : name);
  };
  for (const a of u.actions.concat(u.surges || [])) {
    if (!all && names.indexOf(tLow(a.name)) < 0) continue;
    const f = freqKind(a.freq);
    if (f === 'recharge' && u.recharge.get(rcKey(a)) === false) { if (!dry) u.recharge.set(rcKey(a), true); back.push(dry ? { a, n: 1 } : a.name); }
    else if (f === '1/fight' && u.fightUses.has(a.id)) { if (!dry) u.fightUses.delete(a.id); back.push(dry ? { a, n: 1 } : a.name); }
    else if ((f === 'sr' || f === 'lr' || f === '1/day') && !(a.ext && a.ext.pool)) put(a.id, f === '1/day' ? 1 : (a.freq.uses || 1), a.name, { a });
  }
  if (!all) for (const k in u.resMax || {}) if (names.indexOf(tLow(k)) >= 0) put('res:' + k, +u.resMax[k].uses || 0, k, { res: k });
  if (names.indexOf('legendary resistance') >= 0 && u.legResMax) put('__legres', u.legResMax, 'Legendary Resistance', { res: 'legendary resistance' });
  return back;
};
/* the v2 words' effects (docs/custom-mechanics.md "Vocabulary v2"); `to: 'other'` aims a word at the scope's other creature */
Sim.prototype.tDo2 = function (u, t, k, v, sc, out, nm) {
  const who = to => (to === 'other' ? tOther(sc) : u);
  if (k === 'heal' || k === 'tempHp') {
    const o = who(v.to);
    if (!o || o.dead) return;
    const amt = Math.max(0, Math.round(v.pct !== undefined ? o.maxHp * v.pct / 100 : rollDice(v.n, this.R, false)));
    if (k === 'tempHp') { this.heal(u, o, amt, true); out.said.push(`${o.name} gains ${amt} temporary hit points (${nm})`); return; }
    const was = o.hp;
    if (o.hp <= 0 && !o.isPC) { o.hp = Math.min(o.maxHp, amt); this.boardChanged(); this.seeBloodied(o); }   // a phase that catches it at 0 (afterDamaged): it never went down
    else this.heal(u, o, amt);
    out.said.push(`${o.name} regains ${o.hp - was} hit points (${nm}): ${o.hp}/${o.maxHp}`);
  } else if (k === 'flag' || k === 'unflag') {
    if (k === 'flag' && typeof v === 'object') {
      // a timed flag (G): until the end of its next turn (its first one when set before it); set again, the time starts again
      const was = u.tFlags && u.tFlags[v.name];
      (u.tFlags = u.tFlags || {})[v.name] = { until: (u.turnNo || 0) + 1 };
      if (!was) out.said.push(`${u.name}: ${v.name} until the end of its next turn (${nm})`);
    }
    else if (k === 'flag') { if (u.tFlags && u.tFlags[v]) return; (u.tFlags = u.tFlags || {})[v] = true; out.said.push(`${u.name}: ${v} (${nm})`); }
    else if (u.tFlags && u.tFlags[v]) { delete u.tFlags[v]; out.said.push(`${u.name}: no longer ${v} (${nm})`); }
  } else if (k === 'buff') {
    const data = { duration: 'entire encounter' };
    ['ac', 'toHit', 'save', 'damage', 'damageReduction'].forEach(f => { if (v[f] !== undefined) data[f] = v[f]; });
    this.addBuff(u, u, { id: 'trait:' + t.idx, name: nm, ext: v.resist ? { resist: v.resist.map(x => String(x).toLowerCase()) } : {} }, data);
    out.said.push(`${u.name}: ${Object.keys(v).map(f => f === 'resist' ? 'resists ' + v.resist.join(', ') : (f === 'damage' || f === 'damageReduction' ? f + ' ' + v[f] : f + ' ' + (v[f] >= 0 ? '+' : '') + v[f])).join(', ')} for the rest of the fight (${nm})`);
  } else if (k === 'nextAttack') {         // "the attacker gains a +2 bonus to its next attack roll" (docs/custom-mechanics.md L; nextHitRoll, core.js)
    const o = who(v.to || 'other');
    if (!o || o.dead) return;
    this.nextHitAdd(o, v.n, nm, u, v.vs === 'holder');
    out.said.push(`${o.name} has ${typeof v.n === 'number' && v.n < 0 ? v.n : '+' + v.n} on its next attack roll${v.vs === 'holder' ? ' at ' + u.name : ''} (${nm})`);
  } else if (k === 'corrode') {
    const o = who(v.to || 'other');
    if (!o || o.dead || o === u) return;
    const said = this.corrodeOn(o, v.kind, v.n, v.max, u, sc.a);       // the weapon that hit it
    if (said) out.said.push(`${said} (${nm})`);
  } else if (k === 'fly') {
    if ((u.fly || 0) >= v) return;
    u.fly = v; if (u.speed < v) { if (!u.tSpeed0) u.tSpeed0 = u.speed; u.speed = v; }
    this._flyMapVer = -1; this.boardChanged();
    out.said.push(`${u.name} gains a flying speed of ${v} ft (${nm})`);
  } else if (k === 'cleanse') {
    const n = u.buffs.filter(b => b.data && b.data.condition && b.src !== u.uid).length;
    this.dropBuffs(u, b => b.data && b.data.condition && b.src !== u.uid);
    if (u.grappledBy) { u.grappledBy = null; u.grappleInfo = null; }
    if (n) out.said.push(`${u.name} shakes off every condition on it (${nm})`);
  } else if (k === 'use') {
    // takes that action now, outside its turn's economy (Goddess of Rot "uses her Scarlet Aeonia"); never from inside another `use`
    const a = u.actions.find(x => tLow(x.name) === tLow(v));
    if (!a || this._tUse || u.hp <= 0 || u.dead || !u.onBoard || this.incap(u) || !this.usable(u, a)) return;
    if (out.said.length && this.record) { this.ev('effect', out.said.join('; '), { uid: u.uid }); out.said = []; }
    const mn = this._mn, keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf, this._strikeBy, this._strikesLeft];
    this._mn = u.n || 1; this._tUse = true;
    this._saveDmg = 0; this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveHalf = 0; this._strikeBy = null; this._strikesLeft = 0;
    try {
      this.spend(u, a);
      this.ev('effect', `${u.name} uses ${a.name} (${nm})`, { uid: u.uid });
      const at = this.mark(); this.doAction(u, a, null); this.hoist(at);
    } finally { this._mn = mn; this._tUse = false; [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf, this._strikeBy, this._strikesLeft] = keep; }
  } else if (k === 'bonus') out.bonus = (out.bonus || 0) + v;
  else if (k === 'disadvantage') out.disadvantage = true;
  else if (k === 'damage' && v.to === 'held') { for (const o of this.heldWith(u)) this.tHurt(u, o, v, nm); }     // Barbed Hide: each creature it grapples or that grapples it
  else if (k === 'damage') this.tHurt(u, who(v.to || 'other'), v, nm);
  else if (k === 'speed') {         // Freeze: "its Speed decreases by 20 feet until the end of its next turn" (docs/ai-v2.md "The last of the SRD", 2)
    const o = who(v.to || 'self');
    if (!o || o.dead) return;
    const lasts = v.lasts || 'next';
    this.addBuff(o, u, { id: 'speed:' + u.uid + ':' + nm, name: nm, ext: { speedBonus: v.ft } }, { duration: lasts === 'fight' ? 'entire encounter' : lasts === 'round' ? '1 round' : 'until the end of its next turn' },
      lasts === 'next' ? { endTurn: (o.turnNo || 0) + 1 } : null);
    this._rmCache = null;
    out.said.push(`${o.name}'s speed ${v.ft < 0 ? 'drops' : 'rises'} by ${Math.abs(v.ft)} ft (${nm})`);
  }
  else if (k === 'grapple') {       // Adhesive: the other creature is held (escape DC, its escape checks at Disadvantage)
    const o = tOther(sc);
    if (!o || o === u || o.dead || !o.onBoard || o.grappledBy || o.swallowedBy || this.immuneTo(o, 'grappled') || sizeIdx(o.size, 2) > sizeIdx(v.maxSize || 'Gargantuan', 5)) return;
    o.grappledBy = u.uid; this.anyGrapple = true;
    o.grappleInfo = { escapeDC: v.escape, restrains: false, name: nm, range: 5, escDis: !!v.dis };
    out.said.push(`${o.name} is stuck to ${u.name} (${nm}): grappled, escape DC ${v.escape}${v.dis ? ' at Disadvantage' : ''}`);
  }
  else if (k === 'redirect') out.redirect = out.redirect === 'all' ? 'all' : v;
  else if (k === 'shift') {         // Pull Back: "she can move up to 15 feet without provoking opportunity attacks" (docs/custom-mechanics.md K; freeShift, encounter.js)
    if (out.said.length && this.record) { this.ev('effect', out.said.join('; '), { uid: u.uid }); out.said = []; }
    // ("she can move": staying put is no use of it, so its once a round is still free)
    if (!this.freeShift(u, v.ft, { away: v.away ? tOther(sc) : null, why: nm }) && t.do.length === 1) {
      if (t.once && t.once !== 'day' && u.tOnce) delete u.tOnce[t.idx];
      if (t.reaction) u.reaction = true;
    }
  }
  else if (k === 'recharge') {
    // one use of it (or of every limited one) back
    const back = this.refreshUses(u, { what: tLow(v) === 'all' ? 'all' : [v], n: 1 });
    if (back.length) out.said.push(`${u.name}'s ${back.join(', ')} ${back.length > 1 ? 'recharge' : 'recharges'} (${nm})`);
  }
  else if (k === 'condition' || k === 'push') this.tAfflict(u, who(v.to || 'other'), k, v, nm, out);
  else if (k === 'reduce') {
    const n = typeof v === 'number' ? v : Math.max(0, rollDice(v, this.R, false)), who = sc.tgt && sc.tgt !== u && sc.tgt.team === u.team ? sc.tgt : u;   // allyDamaged: the ally
    out.reduce = (out.reduce || 0) + n; out.said.push(`${who.name} takes ${n} less damage (${who === u ? '' : u.name + "'s "}${nm})`);
  }
  else if (k === 'absorb') {
    const c = (t.if || []).find(x => x && x.dmgType);           // the types it absorbs: its trait's dmgType, or all of it
    out.absorb = out.absorb === true || !c ? true : (out.absorb || []).concat(c.dmgType);
    out.absorbName = nm; out.absorbHow = v === true ? null : v;
  }
  else if (k === 'stop') {
    const o = tOther(sc);
    if (!o || o.dead) return;
    if (v.save) {
      const s = this.saveRoll(o, v.save.dc, u, v.save.ability);
      if (s.success) { out.said.push(`${o.name} pushes on past ${u.name}'s ${nm} (${v.save.ability.toUpperCase()} ${Math.round(s.total)} vs DC ${v.save.dc})`); return; }
    }
    out.stop = true;
    this.addBuff(o, u, { id: 'stop:' + u.uid, name: nm, ext: { speedMult: 0 } }, { duration: 'until the end of its turn' }, { endTurn: this.current === o ? (o.turnNo || 0) : (o.turnNo || 0) + 1 });
    out.said.push(`${o.name} is stopped in its tracks (${u.name}'s ${nm}): speed 0 until the end of its turn`);
  }
  else if (k === 'mark' || k === 'unmark') {
    const o = tOther(sc);
    if (!o || o === u) return;
    const name = k === 'mark' ? v.name : v, key = u.uid + '|' + name, cur = tMarksOn(o, u, name);
    const now = k === 'mark' ? Math.max(cur, Math.min(typeof v.cap === 'number' ? v.cap : 99, cur + (typeof v.n === 'number' ? v.n : 1))) : 0;
    if (now === cur) return;
    (o.tMarks = o.tMarks || {})[key] = now;
    out.said.push(k === 'mark' ? `${o.name} carries ${now} ${name} (${u.name}'s ${nm})` : `${o.name}'s ${name} ${cur > 1 ? 'are' : 'is'} cleared (${nm})`);
  }
};
/* a foe of each foeEnters holder took one step (pre: its distances before the step, -1 for a holder it does not concern): the traits of every
   holder it came within reach of run, with it as the other creature. true when one of them stopped it (the mover's walk ends there) */
Sim.prototype.tEnter = function (u, pre, before) {
  let stop = false, fired = false;
  this.tNear.foeEnters.forEach((h, i) => {
    if (pre[i] < 0 || h.dead || !h.onBoard || h.hp <= 0 || u.dead || !u.onBoard) return;
    const r = this.traitRun(h, 'foeEnters', { tgt: u, pre: pre[i], before });
    if (r) fired = true;
    if (r && r.stop) stop = true;
  });
  // a trait that restrained, grappled or incapacitated it ends its walk too
  return stop || (fired && !u.dead && (!!u.grappledBy || this.incap(u) || this.has(u, ['Restrained']) || this.speedOf(u) <= 0));
};
/* o ended a move (moveAlong; this.moveN): the held attacks it sets off (heldTrig, actions.js), then every moveEnds holder's traits about it (Pull Back:
   "when a creature ends its move within 15 feet of her"), o as the other creature. A holder's own move is not one of them */
Sim.prototype.moveEnded = function (o) {
  if (this.heldN) this.heldTrig(o, 'move');
  const hs = this.tNear && this.tNear.moveEnds;
  if (hs) for (const h of hs) {
    if (h === o || h.dead || !h.onBoard || h.hp <= 0 || o.dead || !o.onBoard) continue;
    this.traitRun(h, 'moveEnds', { tgt: o });
  }
};
/* beforeDamaged: `reduce` takes n off, then `absorb` turns the share of the damage its trait's dmgType names (all of it without one) into healing.
   Returns what is left to go on through resistances */
Sim.prototype.tAbsorb = function (src, tgt, raw, info) {
  const ty = tTypeOf(info), r = this.traitRun(tgt, 'beforeDamaged', { src, a: info.a, attack: !!info.roll, dmg: raw, dtype: ty });
  if (!r) return raw;
  if (r.reduce) raw = Math.max(0, raw - r.reduce);
  if (r.absorb && raw > 0) {
    const back = Math.floor(raw * (r.absorb === true ? 1 : tTypeShare(ty, r.absorb))), how = r.absorbHow;
    if (back > 0 && how) {
      // a share of it, as temporary hit points, or beside the damage (docs/ai-v2.md "Fanmade statblocks, round 2")
      const was = tgt.hp, wasT = tgt.temp || 0, got = Math.floor(back * (how.share || 1));
      if (how.hurts) (tgt._feedAfter = tgt._feedAfter || []).push({ n: got, temp: !!how.temp, name: r.absorbName, ty });      // once the damage has come off (damage, core.js)
      else {
        this.heal(tgt, tgt, got, !!how.temp);
        raw -= back;
        this.ev('heal', `${tgt.name} absorbs ${back} ${ty || ''} damage (${r.absorbName}): ${how.temp ? Math.max(0, tgt.temp - wasT) + ' temporary HP' : '+' + (tgt.hp - was) + ' HP'}`.replace('  ', ' '), { uid: tgt.uid, target: tgt.uid });
      }
    } else if (back > 0) {
      const was = tgt.hp;
      this.heal(tgt, tgt, back);
      raw -= back;
      this.ev('heal', `${tgt.name} absorbs ${back} ${ty || ''} damage (${r.absorbName}): +${tgt.hp - was} HP`.replace('  ', ' '), { uid: tgt.uid, target: tgt.uid });
    }
  }
  return raw;
};
/* interposing (allyDamaged + redirect): an attack's damage is about to reach tgt; the first guard on its side whose trait fires takes all of it,
   or half, as its own damage instance (its own resistances). Returns what is left for tgt. */
Sim.prototype.tGuard = function (src, tgt, raw, info) {
  for (const h of this.tNear.allyDamaged) {
    if (h === tgt || h.team !== tgt.team || h.dead || !h.onBoard || h.hp <= 0) continue;
    const r = this.traitRun(h, 'allyDamaged', { tgt, src, a: info.a, attack: !!info.roll, dmg: raw, dtype: tTypeOf(info) });
    if (r && r.reduce && !r.redirect) return Math.max(0, raw - r.reduce);         // a guard that cuts it (Spirit Shield, Interception)
    if (!r || !r.redirect) continue;
    const share = r.redirect === 'half' ? Math.floor(raw / 2) : raw;
    this.ev('react', `${h.name} takes ${r.redirect === 'half' ? 'half of ' : ''}the hit meant for ${tgt.name}`, { uid: h.uid, target: tgt.uid });
    if (share > 0) this.damage(src, h, share, Object.assign({}, info, { redirected: true }));
    return raw - share;
  }
  return raw;
};
/* a trait's condition or push on o (a save first when it has one): lasts round / next / save / fight (docs/custom-mechanics.md C9) */
Sim.prototype.tAfflict = function (u, o, k, v, nm, out) {
  if (!o || o.dead || !o.onBoard) return;
  const cond = k === 'condition' ? tCondName(v.name) || String(v.name).trim().toLowerCase().replace(/^./, c => c.toUpperCase()) : null;
  const imm = v.immune ? u.uid + ':' + nm : null;           // immune after a success (the rest of the fight)
  if (imm && o.tImm && o.tImm[imm]) return;
  if (v.save) {
    const keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf];
    this._saveDmg = 0; this._saveStakes = cond && DANGER_CONDS.includes(cond) ? 1 : 0; this._saveCond = cond; this._saveA = null; this._saveHalf = 0;
    const s = this.saveRoll(o, v.save.dc, u, v.save.ability);
    [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf] = keep;
    if (s.success) { if (imm) (o.tImm = o.tImm || {})[imm] = true; out.said.push(`${o.name} resists ${u.name}'s ${nm} (${v.save.ability.toUpperCase()} ${Math.round(s.total)} vs DC ${v.save.dc})${imm ? ' and is immune to it now' : ''}`); return; }
  }
  if (k === 'push') { if (o !== u) { const at = this.mark(); this.push(u, o, v.ft); this.hoist(at); } return; }
  if (cond === 'Prone') { if (!this.has(o, ['Prone'])) { this.fallProne(o); out.said.push(`${o.name} is knocked prone (${u.name}'s ${nm})`); } return; }
  const lasts = v.lasts || (v.save ? 'save' : 'next');
  const data = { condition: cond, duration: lasts === 'round' ? '1 round' : lasts === 'save' ? 'repeat the save each round' : lasts === 'fight' || lasts === 'damage' ? 'entire encounter' : lasts === 'startNext' ? 'until the start of its next turn' : 'until the end of its next turn' };
  const extra = lasts === 'save' ? { dc: v.save.dc, saveAbility: v.save.ability } : lasts === 'next' ? { endTurn: (o.turnNo || 0) + 1 } : lasts === 'startNext' ? { startTurn: (o.turnNo || 0) + 1 } : null;
  const b = this.addBuff(o, u, { id: 'trait:' + u.uid + ':' + nm, name: nm, ext: lasts === 'damage' ? { endsOnDamage: true } : undefined }, data, extra);
  if (!b.immune) out.said.push(`${o.name} is ${cond.toLowerCase()} (${u.name}'s ${nm}${lasts === 'save' ? ', save ends' : lasts === 'round' ? ', until its next turn' : lasts === 'fight' ? ', for the fight' : lasts === 'damage' ? ', until it takes damage' : lasts === 'startNext' ? ', until the start of its next turn' : ', until the end of its next turn'})`);
};
/* a trait's damage (an aura, a retaliation): its own instance, a save first if it has one; trait damage never sets off more trait damage */
Sim.prototype.tHurt = function (u, o, v, nm) {
  if (!o || o.dead || !o.onBoard || this._tHurt || (o === u && v.to !== 'self')) return;     // hurting itself only when the trait says to: 'self'
  let amt = Math.max(0, Math.floor(rollDice(v.dice, this.R, false))), note = '';
  if (v.save) {
    const keep = [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf];
    this._saveDmg = amt; this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveHalf = v.save.half ? Math.floor(amt / 2) : 0;
    const s = this.saveRoll(o, v.save.dc, u, v.save.ability);
    [this._saveDmg, this._saveStakes, this._saveCond, this._saveA, this._saveHalf] = keep;
    note = ` (${v.save.ability.toUpperCase()} ${Math.round(s.total)} vs DC ${v.save.dc}${s.success ? ', saved' : ''})`;
    if (s.success) amt = v.save.half ? Math.floor(amt / 2) : 0;
  }
  const at = this.mark();
  this._tHurt = true;
  let d = 0;
  try { d = amt > 0 ? this.damage(u, o, amt, { type: v.type || '' }) : 0; } finally { this._tHurt = false; }
  this.ev('attack', `${u.name}'s ${nm} hurts ${o.name}${note}: ${d} damage`, { uid: u.uid, target: o.uid, hit: d > 0, dmg: d });
  this.hoist(at);
};
/* the trait effects that apply to one swing of u's action a (beforeAction's, set by doAction): { autoHit, autoCrit, ignoreResistance, ignoreCover, advantage } or null */
Sim.prototype.tSwing = function (u, a) {
  const T = this._tAct;
  if (!T || T.u !== u || T.id !== a.id) return null;
  const f = this._tSwingI === 0 ? T.out.first : {};
  return { autoHit: !!(T.out.all.autoHit || f.autoHit), autoCrit: !!(T.out.all.autoCrit || f.autoCrit), ignoreResistance: !!(T.out.all.ignoreResistance || f.ignoreResistance),
           ignoreCover: !!T.out.all.ignoreCover, noLong: !!T.out.all.noLong, advantage: !!T.out.advantage };
};
/* which parts of u's turn went unused, for turnEnd (a burnt action counts as used: it was spent) */
Sim.prototype.tUnused = function (u) {
  const s = this.turnSeq, out = [];
  if (!u.movedThisTurn && !((u._steps || 0) > 0) && u.stoodTurn !== s) out.push('move');
  if (u._bonSeq !== s) out.push('bonus');
  if (u._actSeq !== s) out.push('action');
  return out;
};

Object.assign(ENG, { tMarksOn });
})(typeof window !== 'undefined' ? window : globalThis);
