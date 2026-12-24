/* TACTICAL ENGINE: reactions (file list and how the parts share names: js/engine/base.js).
   Design in docs/ai-v2.md, "Reactions as a layer". */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { rollDice, parseDice, avgDice, damageMultFor, Sim, otherTeam, reactFits, AI_BASE, concSpell } = ENG;

/* ----- reactions as a layer (docs/ai-v2.md, "Reactions as a layer") ----- */
/* what a reaction action is, from its shape; REACT_ON is what each kind is offered at, ext.react.on overrides it */
const REACT_ON = { ac: ['hit'], barbs: ['hit', 'save'], cut: ['damage'], counter: ['spell'], coin: ['hit'], boost: ['save', 'check'] };
function reactKind(x) {
  if (!x || x.actionSlot !== 4) return '';
  const ex = x.ext || {};
  if (ex.counterspell) return 'counter';
  if (ex.boost) return 'boost';          // Burst of Ingenuity: adds to a save or check of its own or of a creature near it (reactBoost)
  if (ex.coin && x.type === 'buff' && x.target === 'self') return 'coin';       // Call It in the Air: a coin flip when hit (docs/ai-v2.md "Pasquale Minuzzi")
  if (x.type === 'buff' && x.target === 'self' && x.buff) {
    if (x.buff.ac !== undefined) return 'ac';
    if (x.buff.damageTakenMultiplier !== undefined || x.buff.damageReduction !== undefined) return 'cut';
  }
  if (x.type === 'debuff' && x.buff && x.buff.condition === 'Attacks with Disadvantage' && !ex.cancelAction) return 'barbs';
  return '';
}
function reactOn(x, trig) {
  const rx = x.ext && x.ext.react, k = reactKind(x);
  return (rx && rx.on ? rx.on : REACT_ON[k] || []).indexOf(trig) >= 0;
}
/* u's first reaction of this kind that this trigger offers and its limits allow (null when it has no reaction left) */
Sim.prototype.reactFind = function (u, kind, trig, info) {
  if (!u.reaction || u.dead || u.hp <= 0 || this.incap(u) || !u.onBoard) return null;
  return u.actions.find(x => reactKind(x) === kind && reactOn(x, trig) && reactFits(x, info || { roll: true }) && this.usable(u, x) && this.condOk(u, x)) || null;
};
/* spend the reaction (and the slot, at level L when set) */
Sim.prototype.reactTake = function (u, x, L) {
  u.reaction = false;
  if (L) u.castAt = L;
  this.spend(u, x); u.castAt = 0;
};
/* the price of taking x for `val` points: the reaction itself, then the pacing cost of its slot, use or resource (Revivify reserve included) */
Sim.prototype.reactPrice = function (u, x, val, L) {
  return u.v2P.react.base + this.v2PaceCost(u, x, Math.max(0, val), L || 0);
};
/* an attack reaction with its own trigger (ext.trig = { on, within, melee, ranged }; docs/ai-v2.md "Charges and reaction triggers"): h answers foe if one
   of its reactions waits for `on`, the foe is in that attack's range and sight, and the trigger's own limits hold (within: to the foe, or to
   info.ally for the ally triggers). this.trigN: someone in the fight has one. */
Sim.prototype.trigStrike = function (h, foe, on, info) {
  if (!h.reaction || h.dead || h.hp <= 0 || !h.onBoard || this.incap(h) || !foe || foe === h || foe.team === h.team || foe.dead || !foe.onBoard) return false;
  for (const a of h.actions) {
    // an attack, or gear that corrodes (Reflexive Antennae: "uses Antennae" on what hit it; docs/ai-v2.md "The last of the SRD", 5)
    const cor = a.ext && a.ext.corrode;
    // a save effect on the foe as its turn starts (Unnerving Gaze: docs/ai-v2.md "Monsters that do weirder things", 3)
    const sv = a.type === 'debuff' && on === 'turnStart';
    const g = a.actionSlot === 4 && (a.type === 'atk' || cor || sv) && a.ext && a.ext.trig;
    if (!g || g.on !== on) continue;
    if (info && ((g.melee && !info.melee) || (g.ranged && info.melee))) continue;
    if (g.within && this.dist(h, (info && info.ally) || foe) > g.within) continue;
    if (this.dist(h, foe) > Math.max(5, a._range || 5) || !this.losU(h, foe) || !this.usable(h, a) || !this.condOk(h, a)) continue;
    if (cor && !this.v2CorrodeKind(h, foe)) continue;
    // "A creature the devil can see … and can see the devil"; one that saved is immune to this one's gaze (ext.saveImmune, h.saveImm)
    if (sv && (!this.sees(h, foe) || !this.sees(foe, h) || (h.saveImm && h.saveImm[a.id + '|' + foe.uid]) || (a.buff && a.buff.condition && this.immuneTo(foe, a.buff.condition)))) continue;
    h.reaction = false; this.spend(h, a);
    this.ev('react', `${h.name} reacts with ${a.name} against ${foe.name}`, { uid: h.uid, target: foe.uid });
    if (cor) this.corrodeDo(h, a, [foe]);
    else if (sv) {
      this.doAction(h, a, { targets: [foe] }, { inside: true });
      if (a.ext.saveImmune && !foe.buffs.some(b => b.src === h.uid && b.id === a.id)) (h.saveImm || (h.saveImm = {}))[a.id + '|' + foe.uid] = true;
    }
    else this.resolveAttackAction(h, a, [foe], { reaction: true });
    return true;
  }
  return false;
};
/* Redirect Attack (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): att is about to make an attack roll with a against t. t may spend its
   reaction to swap squares with an ally that then becomes the target; returns the creature the roll is made against */
Sim.prototype.redirectTry = function (att, t, a) {
  const R = t.redirect;
  if (!t.reaction || t.dead || t.hp <= 0 || !t.onBoard || this.incap(t) || att.team === t.team || t.grappledBy || t.swallowedBy) return t;
  if (R.sees && !this.sees(t, att)) return t;
  if (this.anyMount && (t.mountedOn || t.rider)) return t;
  if (this.units.some(o => o.grappledBy === t.uid)) return t;
  let best = null;
  for (const o of this.units) {
    if (o === t || o === att || o.team !== t.team || !this.alive(o) || !o.onBoard || o.removed || o.grappledBy || o.swallowedBy || (o.n || 1) !== (t.n || 1)) continue;
    if (this.dist(t, o) > R.within) continue;
    if (R.sizes.length && R.sizes.indexOf(o.size) < 0) continue;
    if (R.kind && String(o.name + ' ' + ((o.tpl && o.tpl.type) || '')).toLowerCase().indexOf(R.kind) < 0) continue;
    if (this.anyMount && (o.mountedOn || o.rider)) continue;
    if (this.units.some(x => x.grappledBy === o.uid)) continue;
    const loss = this.redirectLoss(t, att, a, o);
    if (!best || loss < best.loss) best = { o, loss };
  }
  if (!best) return t;
  const P = t.v2P || { react: AI_BASE.react };
  const val = this.redirectLoss(t, att, a, t) - P.react.redirect * best.loss;
  if (val <= P.react.base * P.react.redirectKeep) return t;
  const o = best.o, tx = t.x, ty = t.y, ta = t.alt || 0;
  t.reaction = false;
  t.x = o.x; t.y = o.y; t.alt = o.alt || 0; o.x = tx; o.y = ty; o.alt = ta;
  this.boardChanged();
  this.ev('react', `${t.name} uses Redirect Attack: it swaps places with ${o.name}, who becomes the target of ${att.name}'s attack`, { uid: t.uid, target: o.uid });
  this.ev('move', `${t.name} and ${o.name} swap places`, { uid: t.uid, path: [{ x: t.x, y: t.y }], from: { x: o.x, y: o.y } });
  this.ev('move', `${o.name} takes ${t.name}'s place`, { uid: o.uid, path: [{ x: o.x, y: o.y }], from: { x: t.x, y: t.y } });
  if (this.arcN) this.arcCheck();
  return o;
};
/* what one swing of a at o costs o's side, as t reads it, in v2Value's currency: the hit chance × (the damage up to its HP × how dangerous it is, + its kill
   value when the hit's average drops it). Hit chance: open, the attacker's real bonus; otherwise the bonus that gives rolls.foeHit against t's own AC */
Sim.prototype.redirectLoss = function (t, att, a, o) {
  const W = (t.v2P || AI_BASE).w, ac = this.ac(o) + this.coverAC(att, o);
  const b = this.kOf(t, att) ? (t.v2P || AI_BASE).rolls.foeHit * 20 - 21 + this.ac(t) + this.coverAC(att, t) : Number(avgDice(a.toHit)) + this.sumBuff(att, 'toHit', false) - this.exhPen(att);
  const dmg = this.kHitDmg(t, att, a), dpr = o.dpr || 0, hp = Math.max(1, o.hp);
  return hitP(b, ac) * (Math.min(dmg, hp) * (1 + dpr / W.dprScale) * W.damage + (dmg >= hp ? (dpr * W.killRounds + 5) * W.kill : 0));
};
/* the other side's creatures answer something foe did (a spell, the end of its turn), or t's own side answers what happened to t */
Sim.prototype.trigFoes = function (foe, on) { for (const h of this.units) if (h.team !== foe.team) this.trigStrike(h, foe, on); };
Sim.prototype.trigAllies = function (t, foe, on, melee) { for (const h of this.units) if (h !== t && h.team === t.team) this.trigStrike(h, foe, on, { ally: t, melee }); };
/* after u's attack roll on t */
Sim.prototype.trigRoll = function (u, t, hit, melee) {
  const info = { melee };
  if (!this.trigStrike(t, u, hit ? 'hit' : 'miss', info)) this.trigStrike(t, u, 'attacked', info);
  if (hit) this.trigAllies(t, u, 'allyHit', melee);
  this.trigAllies(t, u, 'allyAttacked', melee);
};
/* a walk's step: who was watching before it (their distance), then who it set off. 'enter': from outside the reach to inside; 'move': it moved while inside */
Sim.prototype.trigBefore = function (u) {
  const out = [];
  for (const h of this.units) if (h.team !== u.team && h.reaction && h.onBoard && !h.dead)
    for (const a of h.actions) {
      const g = a.actionSlot === 4 && a.type === 'atk' && a.ext && a.ext.trig;
      if (g && (g.on === 'enter' || g.on === 'move')) out.push({ h, on: g.on, d: this.dist(h, u), R: Math.min(g.within || Infinity, Math.max(5, a._range || 5)) });
    }
  return out;
};
Sim.prototype.trigStep = function (u, list) {
  for (const w of list) if (w.on === 'enter' ? w.d > w.R && this.dist(w.h, u) <= w.R : w.d <= w.R) this.trigStrike(w.h, u, w.on);
};
/* the attacker's to-hit bonus as the defender reads it: open, the sheet; otherwise the total it was shown less an average die */
Sim.prototype.kToHit = function (u, att, a, total) {
  if (!this.kOf(u, att)) return Number(avgDice(a.toHit)) + this.sumBuff(att, 'toHit', false);
  return total - 10.5;
};
/* one hit of this attack on u, as u reads it (open: the dice; otherwise the damage the attacker has been seen to deal, per swing) */
Sim.prototype.kHitDmg = function (u, att, a) {
  if (this.kOf(u, att)) return this.kDpr(u, att) / Math.max(1, a.targets || 1);
  return avgDice((a.ext && a.ext.wtDpr) || a.dpr) * this.multBuff(att, 'damageMultiplier') * damageMultFor(a, u) * this.multBuff(u, 'damageTakenMultiplier');
};
/* the foes that still act between now (att's turn) and u's next turn and could reach u */
Sim.prototype.foesToAct = function (u, att) {
  const ord = this.order, n = ord ? ord.length : 0, i0 = n ? ord.indexOf(att) : -1;
  if (i0 < 0 || this.current !== att) return [];
  const out = [];
  for (let k = 1; k < n; k++) {
    const e = ord[(i0 + k) % n];
    if (e === u) break;
    if (e.team === u.team || !e.onBoard || !this.alive(e) || this.incap(e)) continue;
    const reach = this.kOf(u, e) ? this.kReach(u, e) : Math.max.apply(null, [5].concat(e.actions.filter(o => o.type === 'atk' && o.actionSlot === 0).map(o => o._range || 5)));
    if (this.dist(u, e) <= this.speedOf(e) + reach) out.push(e);
  }
  return out;
};
/* chance of a hit on a d20 with bonus b against armor class ac (nat 1 and 20 as ever) */
const hitP = (b, ac) => Math.min(0.95, Math.max(0.05, (21 + b - ac) / 20));
/* faces of a reroll that miss, of 20 (the new die is taken if lower, so only a miss turns a hit into one) */
function missFaces(b, ac) { let n = 0; for (let f = 1; f <= 20; f++) if (f === 1 || (f !== 20 && f + b < ac)) n++; return n; }

/* ---- v2: the same reactions, scored ---- */
/* Shield: this hit if it turns it into a miss, + the attacks still to come before its next turn. Parry and other one-attack buffs ('until next
   attack taken': attackRoll drops them with this roll) protect nothing after it: this hit alone (docs/ai-v2.md "Parry priced by the damage it prevents") */
Sim.prototype.reactShieldValue = function (S, tgt, x) {
  const R = tgt.v2P.react, bonus = avgDice(x.buff.ac), margin = S.total - S.ac;
  const dmg = this.kHitDmg(tgt, S.att, S.a), crit = tgt.v2P.w.critDmg;
  let val = !S.crit && margin < bonus ? dmg : 0;
  if (x.buff.duration === 'until next attack taken') return val;
  const bh = this.kToHit(tgt, S.att, S.a, S.total), ac = this.ac(tgt) + this.coverAC(S.att, tgt);
  const gain = Math.max(0, hitP(bh, ac) - hitP(bh, ac + bonus));
  val += (this._strikeBy === S.att ? this._strikesLeft : 0) * gain * dmg;
  for (const e of this.foesToAct(tgt, S.att)) val += this.kDpr(tgt, e) * Math.min(1, (bonus / 20) / R.hitP) * R.round;
  return val;
};
/* Silvery Barbs / Lucky on a hit: the chance the lower of two dice misses, × the hit */
Sim.prototype.reactRerollValue = function (S, tgt, who) {
  const bh = this.kToHit(tgt, S.att, S.a, S.total), ac = S.ac;
  return missFaces(bh, ac) / 20 * this.kHitDmg(tgt, S.att, S.a) * (S.d === 20 ? who.v2P.w.critDmg : 1);
};
Sim.prototype.reactHitV2 = function (S, opt) {
  for (let round = 0; round < 3 && S.hit; round++) {
    const cands = [];
    const tgt = S.tgt, att = S.att;
    // Shield on the target
    {
      const sh = this.reactFind(tgt, 'ac', 'hit', { roll: true, melee: this.meleeSwing(att, tgt, S.a) });
      const hop = sh && sh.ext && sh.ext.reactHop;       // Whirlwind of Sand: its teleport and blinding are worth it even on a critical hit
      if (sh && (!S.crit || hop)) { const val = this.reactShieldValue(S, tgt, sh) + (hop ? this.reactHopPick(tgt, sh).v : 0), net = val - this.reactPrice(tgt, sh, val, 0); if (net > 0) cands.push({ who: tgt, x: sh, net, kind: 'ac' }); }
    }
    // a coin-flip reaction on the target (Call It in the Air): it shares the one reaction with Shield and the rest, the best net wins
    const cn = this.reactFind(tgt, 'coin', 'hit');
    if (cn) { const val = this.reactCoinValue(S, tgt, cn), net = val - this.reactPrice(tgt, cn, val, 0); if (net > 0) cands.push({ who: tgt, x: cn, net, kind: 'coin' }); }
    // Silvery Barbs from any v2 ally that sees the attacker
    for (const h of this.alliesOf(tgt)) {
      if (!h.reaction || !h.onBoard || this.dist(h, att) > 60) continue;
      const x = this.reactFind(h, 'barbs', 'hit');
      if (!x || (x.ext && x.ext.selfOnly && h !== tgt) || !this.losU(h, att)) continue;
      const ally = this.v2AllyGain(h);
      const val = this.reactRerollValue(S, tgt, h) + ally, net = val - this.reactPrice(h, x, val, 0);
      if (net > 0) cands.push({ who: h, x, net, kind: 'barbs' });
    }
    if (!cands.length) break;
    cands.sort((p, q) => q.net - p.net);
    const c = cands[0];
    if (c.kind === 'ac') this.reactShieldDo(S, c.who, c.x);
    else if (c.kind === 'coin') this.reactCoinDo(S, c.who, c.x);
    else this.reactBarbsDo(S, c.who, c.x);
  }
  // Lucky (no reaction): a luck point against a hit
  const tgt = S.tgt;
  if (S.hit && tgt.luckMax && (tgt.uses.get('__luck') || 0) > 0) {
    const val = this.reactRerollValue(S, tgt, tgt);
    if (val > tgt.v2P.react.luck) {
      tgt.uses.set('__luck', tgt.uses.get('__luck') - 1);
      const d2 = Math.min(S.d, this.R.d(20)), was = Math.round(S.total);
      this.reactApplyDie(S, d2);
      this.ev('react', `${tgt.name} spends a luck point: ${S.att.name}'s attack roll ${was} rerolls to ${Math.round(S.total)} vs AC ${Math.round(S.ac)}, ${S.hit ? 'still hits' : 'now misses'}`, { uid: tgt.uid, target: S.att.uid });
    }
  }
};
/* the best ally's DPR, a share of it for the advantage Silvery Barbs gives */
Sim.prototype.v2AllyGain = function (h) {
  let best = 0;
  for (const o of this.alliesOf(h)) if (o.onBoard && this.alive(o) && !this.incap(o) && o.dpr > best) best = o.dpr;
  return best * h.v2P.react.ally;
};
Sim.prototype.reactApplyDie = function (S, d) {
  S.d = d; S.total = d + S.toHit;
  S.hit = d === 20 || (d !== 1 && S.total >= S.ac); S.crit = d === 20;
};
Sim.prototype.reactShieldDo = function (S, tgt, x) {
  const was = Math.round(S.total), acWas = Math.round(S.ac);
  this.reactTake(tgt, x, 0);
  this.addBuff(tgt, tgt, x, x.buff);
  if (isShield(x) && this.learning(otherTeam(tgt.team))) this.kind(otherTeam(tgt.team), tgt).shield = true;      // a learning side has now seen it (Magic Missile into it is priced down)
  S.ac =this.ac(tgt) + this.coverAC(S.att, tgt);
  S.hit = S.d === 20 || (S.d !== 1 && S.total >= S.ac);
  this.ev('react', `${tgt.name} ${x._spell ? 'casts' : 'uses'} ${x.name}: ${was} would hit AC ${acWas}, ${S.hit ? 'still hits' : 'now misses'} (AC ${Math.round(S.ac)})`, { uid: tgt.uid });
  if (x.ext && x.ext.reactHop) this.reactHopDo(tgt, x);
};
/* Whirlwind of Sand's teleport (ext.reactHop = { ft, cond: { within, condition } }; docs/ai-v2.md "The last of the SRD", 4): to the square its AI picks
   (reactHopPick, ai-boss.js), then each enemy it can see within `within` ft of it there has the condition until the end of its next turn (b.srcEnd) */
Sim.prototype.reactHopDo = function (u, x) {
  const H = x.ext.reactHop, to = this.reactHopPick(u, x);
  if (!to) return;
  if (to.x !== u.x || to.y !== u.y) this.hopTo(u, to.x, to.y, x);
  if (!H.cond || u.dead || !u.onBoard) return;
  const act = { id: x.id + ':hop', name: x.name, ext: {} };
  for (const o of this.enemiesOf(u)) {
    if (o.dead || !o.onBoard || this.dist(u, o) > H.cond.within || !this.sees(u, o)) continue;
    this.addBuff(o, u, act, { condition: H.cond.condition, duration: 'until the end of its maker\'s next turn' }, { srcEnd: (u.turnNo || 0) + 1 });
    this.anySrcEnd = true;
    this.ev('effect', `${o.name} is ${H.cond.condition.toLowerCase()} by ${x.name}`, { uid: u.uid, target: o.uid });
  }
};
/* Shield and Magic Missile (2024: "you take no damage from Magic Missile"): is the dart stopped? Yes while a Shield is up; else the target may answer the first dart
   with its Shield when what it saves (every dart it expects from this cast, then the AC for the attacks before its next turn) beats the price */
const isShield = x => x && x.actionSlot === 4 && /^shield\b/i.test(x.name || '') && x.type !== 'debuff';
Sim.prototype.shieldUp = function (t) { return t.buffs.some(b => /^shield\b/i.test(b.name || '') && b.data && b.data.ac > 0); };
/* t could answer Magic Missile with Shield now (a reaction and a usable Shield) */
Sim.prototype.shieldReady = function (t) {
  return !!t.reaction && !t.dead && t.hp > 0 && t.onBoard && !this.incap(t) && t.actions.some(x => isShield(x) && this.usable(t, x));
};
Sim.prototype.shieldStops = function (u, a, t) {
  if (this.shieldUp(t)) return true;
  if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t) || !t.onBoard) return false;
  const sh = t.actions.find(x => isShield(x) && this.usable(t, x) && this.condOk(t, x));
  if (!sh) return false;
  const R = t.v2P.react, bonus = avgDice(sh.buff.ac), darts = (this._strikeBy === u ? this._strikesLeft : 0) + 1;
  let val = darts * avgDice(a.dpr) * this.multBuff(u, 'damageMultiplier') * damageMultFor(a, t) * this.multBuff(t, 'damageTakenMultiplier');
  const dropP = this.v2DropChance(t, val);                                       // darts that would drop it are worth the creature (what a hit that drops it is priced at elsewhere)
  if (dropP) val += dropP * this.v2OwnWorth(t, this.v2Ctx(t, 0));
  for (const e of this.foesToAct(t, u)) val += this.kDpr(t, e) * Math.min(1, (bonus / 20) / R.hitP) * R.round;
  if (val - this.reactPrice(t, sh, val, 0) <= 0) return false;
  this.reactTake(t, sh, 0);
  this.addBuff(t, t, sh, sh.buff);
  if (this.learning(otherTeam(t.team))) this.kind(otherTeam(t.team), t).shield = true;      // a learning side has now seen it
  this.ev('react', `${t.name} casts ${sh.name} in answer to ${a.name}: its darts do nothing, and AC +${bonus}`, { uid: t.uid, target: u.uid });
  return true;
};
/* Call It in the Air: heads turns this hit into a miss, tails leaves it and costs a disadvantaged attack roll of its own.
   The best one-hit damage the creature has, as the cost of one tails (react.coin.tails of it); the hit as the defender reads it, like Shield */
Sim.prototype.reactCoinValue = function (S, tgt, x) {
  const R = tgt.v2P, c = x.ext.coin, ph = typeof c.p === 'number' ? c.p : 0.5, dmg = this.kHitDmg(tgt, S.att, S.a) * (S.crit ? R.w.critDmg : 1);
  let mine = 0;
  for (const o of tgt.actions) if (o.type === 'atk' && !o.useSaves && o.actionSlot === 0) mine = Math.max(mine, avgDice((o.ext && o.ext.wtDpr) || o.dpr) / Math.max(1, o.targets || 1));
  // each outcome: a miss is the hit's damage; Disadvantage on its next attack roll costs coin.tails of its best one hit, Advantage gains coin.adv of it
  const side = o => !o ? 0 : (o.miss ? dmg : 0) + (o.buff && o.buff.condition === 'Attacks with Disadvantage' ? -mine * R.coin.tails : 0) + (o.buff && o.buff.condition === 'Attacks with Advantage' ? mine * R.coin.adv : 0);
  return (ph * side(c.heads) + (1 - ph) * side(c.tails)) * R.coin.weight;
};
Sim.prototype.reactCoinDo = function (S, tgt, x) {
  this.reactTake(tgt, x, 0);
  const f = this.coinFlip(tgt, x);
  if (f.heads && f.out.miss) { S.hit = false; S.crit = false; }
  const c = x.ext.coin, said = c.die ? `d${c.die} rolls ${this.coinRoll}` : (f.heads ? 'heads' : 'tails');
  this.ev('react', `${tgt.name} uses ${x.name}: ${said} — ${this.coinWords(f.out)} (${S.att.name}'s ${Math.round(S.total)} vs AC ${Math.round(S.ac)})`, { uid: tgt.uid, target: S.att.uid });
};
Sim.prototype.reactBarbsDo = function (S, h, x) {
  const att = S.att;
  this.reactTake(h, x, 0);
  const xdc = Number(avgDice(x.saveDC));
  const resisted = xdc < 99 && this.saveRoll(att, xdc, h, x.ext && x.ext.saveAbility, { magic: !!x._spell }).success;
  const was = Math.round(S.total);
  if (resisted) { this.ev('react', `${h.name} uses ${x.name}, but ${att.name} resists`, { uid: h.uid, target: att.uid }); return; }
  this.reactApplyDie(S, Math.min(S.d, this.R.d(20)));
  const ally = this.reactGrantAdv(h);
  this.ev('react', `${h.name} ${x._spell ? 'casts' : 'uses'} ${x.name}: ${att.name}'s attack roll ${was} rerolls to ${Math.round(S.total)} vs AC ${Math.round(S.ac)}, ${S.hit ? 'still hits' : 'now misses'}${ally ? `; ${ally.name} gains advantage` : ''}`, { uid: h.uid, target: att.uid });
};
/* Silvery Barbs also gives one ally within 30 ft advantage on its next attack (the best hitter) */
Sim.prototype.reactGrantAdv = function (h) {
  let best = null;
  for (const o of this.alliesOf(h)) if (o.onBoard && this.alive(o) && !this.incap(o) && this.dist(o, h) <= 30 && (!best || o.dpr > best.dpr)) best = o;
  if (best) this.addBuff(best, h, { id: 'barbs-adv', name: 'Silvery Barbs' }, { duration: 'until next attack made', condition: 'Attacks with Advantage' });
  return best;
};
/* Silvery Barbs on a foe's save that succeeded against us: the reroll takes the lower die. The best ally that sees it and finds it worth the slot, or null */
Sim.prototype.reactSaveV2 = function (t, dc, src, ab) {
  const stakes = this._saveStakes || 0, dmg = (this._saveDmg || 0) * (this._saveHalf ? 0.5 : 1);
  let pick = null;
  for (const h of this.alliesOf(src)) {
    if (!h.reaction || !h.onBoard || this.dist(h, t) > 60) continue;
    const x = this.reactFind(h, 'barbs', 'save', { roll: false });
    if (!x || (x.ext && x.ext.selfOnly) || !this.losU(h, t)) continue;
    // the new die fails the save when it is below what the save needs: faces 1 .. need - 1, of 20
    const failFaces = Math.max(0, Math.min(20, Math.ceil(dc - this.kSave(h, t, ab)) - 1));
    const val = (failFaces / 20) * (dmg + stakes * h.v2P.react.stakes) + this.v2AllyGain(h);
    const net = val - this.reactPrice(h, x, val, 0);
    if (net > 0 && (!pick || net > pick.net)) pick = { h, x, net };
  }
  return pick;
};
/* a bonus to a roll that failed (ext.boost = { add, within, self, others }: Burst of Ingenuity; docs/ai-v2.md "The last of the SRD", 5): a creature of t's side
   in reach (t itself when self) whose bonus turns this failure into a success, when what it saves is worth the reaction and the use (val: the
   damage and the stakes of the failure, as in reactSaveV2). Returns the new total, or the old one */
Sim.prototype.reactBoost = function (t, total, dc, kind, val) {
  if (!(dc < 99) || total >= dc || val <= 0) return total;
  let pick = null;
  for (const h of this.units) {
    if (h.team !== t.team || !h.reaction || !h.onBoard) continue;
    const x = this.reactFind(h, 'boost', kind, { roll: false });
    if (!x) continue;
    const B = x.ext.boost;
    if (h === t ? !B.self : (!B.others || this.dist(h, t) > B.within)) continue;
    const most = B.die ? +String(B.die).slice(1) : B.add;            // B.die: a die rolled once it is spent (Cosmic Omen's Weal, docs/ai-v2.md "Phase 13b as built")
    if (total + most < dc) continue;
    const pv = B.die ? Math.min(1, (most + 1 - (dc - total)) / most) : 1;     // the chance the die is enough
    const net = val * pv - this.reactPrice(h, x, val, 0);
    if (net > 0 && (!pick || net > pick.net)) pick = { h, x, net, add: B.add, die: most && B.die ? most : 0 };
  }
  if (!pick) return total;
  this.reactTake(pick.h, pick.x, 0);
  if (pick.die) pick.add = this.R.d(pick.die);
  this.ev('react', `${pick.h.name} uses ${pick.x.name}: +${pick.add} to ${pick.h === t ? 'its' : t.name + '\'s'} ${kind === 'save' ? 'save' : 'check'} (${Math.round(total)} → ${Math.round(total + pick.add)} vs DC ${dc})`, { uid: pick.h.uid, target: t.uid });
  return total + pick.add;
};
/* Uncanny Dodge, Deflect Attacks: at will, once a round: this hit or a bigger one still to come? */
Sim.prototype.reactCutNow = function (u, r, dmg, src, info) {
  const R = u.v2P.react, P = u.v2P.pacing;
  const mult = typeof r.buff.damageTakenMultiplier === 'number' ? r.buff.damageTakenMultiplier : 1, cutAmt = avgDice(r.buff.damageReduction || 0);
  const cutOf = d => d - Math.floor(Math.max(0, d * mult - cutAmt));
  const drops = dmg >= u.hp && Math.floor(Math.max(0, dmg * mult - cutAmt)) < u.hp;
  const now = cutOf(dmg) * (drops ? P.reactDrop : 1);
  if (drops) return now > 0;
  const left = src && this._strikeBy === src ? this._strikesLeft : 0;
  const foes = src && info && info.attack ? this.foesToAct(u, src) : [];
  const L = left + foes.length * R.round;
  if (L <= 0) return now > 0;
  let big = dmg;
  for (const e of foes) big = Math.max(big, this.kDpr(u, e) / R.perFoe);
  big *= 1 + R.spread;
  const wait = (1 - Math.pow(1 - R.hitP, Math.min(L, R.maxL))) * cutOf(big);
  return now > 0 && now >= wait;
};

/* ---- Counterspell (docs/ai-v2.md): a foe casts within 60 ft; its Constitution save against the counter's spell save DC, or the spell fails and the slot comes back ---- */
Sim.prototype.spellDcOf = function (u) {
  if (u._spellDc) return u._spellDc;
  const top = pick => {
    let dc = 0;
    for (const x of u.actions) {
      if (!pick(x)) continue;
      const d = x.type === 'atk' && x.useSaves ? Number(avgDice(x.toHit)) : x.type === 'debuff' && x.saveDC !== undefined ? Number(avgDice(x.saveDC)) : 0;
      if (d < 99 && d > dc) dc = d;
    }
    return dc;
  };
  // a spellbook's DC; a statblock monster without one has it on its innate spells (an item's DC is the item's own)
  return (u._spellDc = top(x => x._spell) || top(x => x.ext && x.ext.innateSpell && !x.ext.item) || 13);
};
/* 2014 Counterspell: the proficiency bonus read off the counter's highest spell slot (no ability scores in the engine: ability bonus = DC - 8 - proficiency) */
const COUNTER_PROF = [2, 2, 3, 3, 4, 4, 5, 5, 6];
Sim.prototype.counterBonus = function (o) {
  let top = 0;
  if (o.slotsMax) o.slotsMax.forEach((n, i) => { if (n) top = i + 1; });
  const cr = Number(o.tpl && o.tpl.cr);                    // no slots: a monster's proficiency goes by its CR
  const prof = top ? COUNTER_PROF[top - 1] : cr >= 5 ? 2 + Math.floor((cr - 1) / 4) : 2;
  return this.spellDcOf(o) - 8 - prof;
};
/* the level a cast spell counts as (2014): the slot it was cast at; an innate-spell monster's own level, 3 when unknown */
Sim.prototype.castSpellLevel = function (u, a) {
  return a._spell ? (a._spell.level ? (u.castLevel || a._spell.level) : 0) : (a.ext && a.ext.innateLevel) || 3;
};
/* does the counter know what it is facing? (open: yes; learn: once this kind has cast it; blind: only that a spell is coming) */
Sim.prototype.counterKnown = function (o, u, a) {
  const m = this.kOf(o, u);
  return !m || (m === 'learn' && this.learning(o.team) && !!(this.kind(o.team, u).spells || {})[a.id]);
};
/* 2014 options for countering a spell of level SL with x: slot level L (0 = the lowest, a 3rd) and the chance it works.
   A Counterspell that is not from a spellbook (a statblock's per-day feature, an item) is a 3rd-level one: there is no slot to raise */
Sim.prototype.counterOptions2014 = function (o, x, SL, bonus, check) {
  const base = x._spell ? this.slotFor(o, 3) : 3, out = [];
  const pCheck = Math.min(1, Math.max(0, (21 + bonus - (10 + SL)) / 20));
  out.push({ L: 0, slot: base, p: SL <= 3 || base >= SL ? 1 : pCheck });
  if (x._spell && SL >= 4 && check) for (let l = Math.max(SL, base + 1); l <= 9; l++) if (o.slots[l - 1] > 0 && !this.v2Eats(o, l)) out.push({ L: l, slot: l, p: 1 });
  return out;
};
/* what the spell would do to the counter's side, as that side reads it: open, the spell as cast; learn, the same once this kind has been seen casting it;
   blind (and a first sight in learn), only that a spell is coming: the caster's damage over a few rounds */
Sim.prototype.counterValue = function (o, u, a, plan) {
  const R = o.v2P.react, m = this.kOf(o, u);
  const known = !m || (m === 'learn' && this.learning(o.team) && (this.kind(o.team, u).spells || {})[a.id]);
  if (!known) return this.kDpr(o, u) * R.blindRounds;
  let v = 0;
  for (const t of plan.targets) {
    if (t.team === u.team) { if (a.type === 'heal') v += avgDice(a.amount) * 0.5; continue; }
    v += Math.max(0, this.expected(u, a, t));
  }
  return v * (concSpell(a) ? R.conc : 1);
};
Sim.prototype.counterCheck = function (u, a, plan) {
  if (a.ext && a.ext.subtle) return false;          // Subtle Spell (Metamagic, Phase 14): no components, nothing to see and counter
  let pick = null;
  for (const o of this.enemiesOf(u)) {
    if (!o.reaction || o.dead || o.hp <= 0 || !o.onBoard || this.dist(o, u) > 60) continue;
    const x = this.reactFind(o, 'counter', 'spell', { roll: false });
    if (!x || !this.losU(o, u)) continue;
    const dc = this.spellDcOf(o);
    // Limited Magic Immunity: a Counterspell of too low a level does not reach its caster (cast with the lowest slot, 3rd; docs/ai-v2.md)
    if (u.spellWard && this.kSpellWard(o, u) >= (x._spell ? this.slotFor(o, 3) : 3)) continue;
    let net, L = 0;
    if (this.rules.counterspell === '2014') {
      const R = o.v2P.react, SL = this.counterKnown(o, u, a) ? this.castSpellLevel(u, a) : R.blindLevel, val = this.counterValue(o, u, a, plan);
      net = -Infinity;
      for (const op of this.counterOptions2014(o, x, SL, this.counterBonus(o), true)) { const n = op.p * val - this.reactPrice(o, x, val, op.L); if (n > net) { net = n; L = op.L; } }
    } else {
      // P(its save fails) x what the spell is worth, against the slot and the reaction (paid whether or not it works)
      const pFail = 1 - this.kAdv(o, u, true, Math.min(1, Math.max(0, (21 + this.kSave(o, u, 'con') - dc) / 20)));
      const val = this.counterValue(o, u, a, plan);
      net = pFail * val - this.reactPrice(o, x, val, 0);
    }
    if (net > 0 && (!pick || net > pick.net)) pick = { o, x, dc, net, L };
  }
  if (this.learning(otherTeam(u.team))) { const k = this.kind(otherTeam(u.team), u); (k.spells = k.spells || {})[a.id] = true; }
  if (!pick) return false;
  const o = pick.o, x = pick.x, dc = pick.dc;
  // the slot the countered spell paid (spend); none for a cantrip, a free cast or a slot already kept
  const lvl = a._spell && a._spell.level ? (u.slotPaid !== undefined ? u.slotPaid : u.castLevel) : 0;
  this.reactTake(o, x, pick.L);
  o.seenCounter = true;             // everyone saw it (v2CounterRisk, Phase 14)
  if (u.spellWard) {
    const cl = x._spell ? o.castLevel || 3 : 3;
    if (cl <= u.spellWard.level) { this.wardShrug(o, x, u, cl); return false; }
  }
  if (this.rules.counterspell === '2014') {
    // SRD 5.1: 3rd level or lower fails; 4th or higher needs an ability check against 10 + its level, unless the slot used is at least its level; the slot of the spell is spent either way
    const SL = this.castSpellLevel(u, a), used = x._spell ? o.castLevel || 3 : 3, bonus = this.counterBonus(o);
    let how = '', ok = SL <= 3 || used >= SL;
    if (!ok) { const r = this.d20(false, false, false, o, 'check'); ok = r + bonus >= 10 + SL; how = ' (check ' + (r + bonus) + ' vs DC ' + (10 + SL) + ')'; }
    if (!ok) { this.ev('react', `${o.name} casts ${x.name} on ${u.name}'s ${a.name}, but it goes off${how}`, { uid: o.uid, target: u.uid }); return false; }
    if (u.concentrating === a.id) u.concentrating = null;          // a spellbook's, an item's or a feature's
    this.ev('react', `${o.name} casts ${x.name}${used > 3 ? ' at level ' + used : ''}: ${u.name}'s ${a.name} fizzles${how}`, { uid: o.uid, target: u.uid });
    return true;
  }
  const sv = this.saveRoll(u, dc, o, 'con', { magic: true });       // against Counterspell, a spell
  if (sv.success) { this.ev('react', `${o.name} casts ${x.name} on ${u.name}'s ${a.name}, but it goes off (Con save ${sv.total} vs DC ${dc})`, { uid: o.uid, target: u.uid }); return false; }
  if (lvl > 0 && u.slots && u.slots[lvl - 1] !== undefined) u.slots[lvl - 1]++;        // a countered spell's slot isn't spent (2024)
  if (u.concentrating === a.id) u.concentrating = null;
  this.ev('react', `${o.name} casts ${x.name}: ${u.name}'s ${a.name} fizzles (Con save ${sv.total} vs DC ${dc}${lvl ? ', slot kept' : ''})`, { uid: o.uid, target: u.uid });
  return true;
};

/* Deflect Attacks, redirect (2024): a hit cut to 0 can be sent back for 1 Focus Point: the attacker (within 5 ft of a melee attack, 60 ft of a ranged one)
   saves against the monk's DC or takes two Martial Arts dice + Dex. It weighs P(the save fails) x the damage against the point's pacing price. */
Sim.prototype.reactRedirect = function (u, r, src, info) {
  const rd = r.ext.react.redirect, key = 'res:' + rd.resource;
  if (!src || src === u || src.team === u.team || src.dead || src.hp <= 0 || !src.onBoard || (u.uses.get(key) || 0) < (rd.cost || 1)) return;
  const melee = !info.a || (info.a._range || 5) <= 10;
  if (this.dist(u, src) > (melee ? 5 : 60) || !this.losU(u, src)) return;
  const pFail = Math.min(1, Math.max(0, 1 - (21 + this.kSave(u, src, 'dex') - rd.dc) / 20)), val = pFail * avgDice(rd.dice);
  if (val <= this.v2PaceCost(u, { id: r.id + ':redirect', ext: { resource: rd.resource, resourceCost: rd.cost || 1 } }, val, 0)) return;
  u.uses.set(key, u.uses.get(key) - (rd.cost || 1));
  const sv = this.saveRoll(src, rd.dc, u, 'dex');
  if (sv.success) { this.ev('react', `${u.name} redirects the blow at ${src.name}, who dodges it (Dex save ${sv.total} vs DC ${rd.dc})`, { uid: u.uid, target: src.uid }); return; }
  const d = this.damage(u, src, Math.max(0, Math.floor(rollDice(rd.dice, this.R, false))), { type: info.type || (info.a && info.a.ext && info.a.ext.damageType) || 'bludgeoning' });
  this.ev('react', `${u.name} redirects the blow at ${src.name} (Dex save ${sv.total} vs DC ${rd.dc}): ${d} damage`, { uid: u.uid, target: src.uid, dmg: d });
};

/* ---- Push Your Luck (ext.pushLuck: { dice }; docs/ai-v2.md "Elia Dantes") ----
   A miss on its own attack roll may be rerolled (same advantage or disadvantage, the new die stands) for `dice` damage to the creature itself.
   Worth it when the chance the new roll hits × one hit's damage (a 20 counts the crit weight) beats cost × the average self-damage; never when the
   dice's maximum (+ floor) could take it to 0. The target's AC reads through kAc. Returns true when it rerolled (S holds the new roll). */
Sim.prototype.pushLuckTry = function (S) {
  const att = S.att, pl = att.pushLuck, P = att.v2P.push;
  if (!pl || S.hit || att.dead || att.hp <= 0) return false;
  const pd = parseDice(pl.dice), top = pd.flat + pd.dice.reduce((s, g) => s + g.n * g.d, 0);
  if (att.hp <= top + P.floor) return false;
  const a = S.a, bonus = S.toHit, ac = this.kAc(att, S.tgt) + this.coverAC(att, S.tgt);
  let p = Math.min(0.95, Math.max(0.05, (21 + bonus - ac) / 20));
  if (S.adv && !S.dis) p = 1 - Math.pow(1 - p, att.elvenAccuracy ? 3 : 2); else if (S.dis && !S.adv) p *= p;
  const dmg = avgDice((a.ext && a.ext.wtDpr) || a.dpr) * this.multBuff(att, 'damageMultiplier') * damageMultFor(a, S.tgt) + this.sumBuff(att, 'damage', false, S.tgt);
  if (p * dmg <= P.cost * avgDice(pl.dice)) return false;
  const cost = Math.max(0, Math.floor(rollDice(pl.dice, this.R, false)));
  const was = Math.round(S.total), d2 = this.d20(S.adv, S.dis, att.elvenAccuracy, att, 'attack');
  att.hp = Math.max(1, att.hp - cost);
  this.reactApplyDie(S, d2);
  this.ev('react', `${att.name} pushes their luck, taking ${cost}: the attack roll ${was} rerolls to ${Math.round(S.total)} vs AC ${Math.round(S.ac)}, ${S.hit ? 'a hit' : 'still a miss'}`, { uid: att.uid, target: att.uid, dmg: cost });
  return true;
};

Object.assign(ENG, { hitP });
})(typeof window !== 'undefined' ? window : globalThis);
