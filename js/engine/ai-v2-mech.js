/* TACTICAL ENGINE: AI v2, the mechanics terms (file list and how the parts share names: js/engine/base.js).
   Split out of ai-v2.js: custom mechanics the AI decides (ext.traits: swings bought, points held, coin flips, accrual), the v2
   custom-mechanics words in the scoring (retaliation, guards, auras, distance words, target effects, marks) and the Phase 11
   maneuvers (grapple, shove, Help, escape). Settings: ai-v2-data.js. Design: docs/ai-v2.md, docs/custom-mechanics.md. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { avgDice, parseDice, AI_BASE, sizeIdx, Sim, areaSpec, damageMultFor, AURA_IF, tMarksOn, ESCAPE_ACT, DETACH_ACT, EXTINGUISH_ACT, tCondName, freqKind } = ENG;

/* ---- custom mechanics the AI decides (ext.traits with optional: true; docs/custom-mechanics.md) ---- */
/* One currency: every term below is v2Value points (expected damage × the target's worth), so a swing bought, a point held, a point gained and a coin
   flipped compare with every other option. Weights: AI_BASE.trait. Nothing here runs for a creature without traits (u.traits null). */
/* u's beforeAction traits that apply to action a as things stand (null: none) */
Sim.prototype.v2TraitsFor = function (u, a) {
  const list = u.traits && u.traits.beforeAction;
  if (!list) return null;
  const live = list.filter(t => this.tCond(u, t.if, { a }));
  return live.length ? live : null;
};
/* the planning copy of action a: k more swings, and what its traits (and, when heads, the coin's heads list) do to the swings */
Sim.prototype.v2TraitCopy = function (u, a, k, heads, tr) {
  const ex = Object.assign({}, a.ext), F = {}, A = {};
  const put = e => { const w = Object.keys(e)[0], v = e[w]; if (w === 'ignoreCover') ex._tNoCover = true; else if (w === 'autoHit' || w === 'autoCrit' || w === 'ignoreResistance') (v === 'first' ? F : A)[w] = true; };
  for (const t of tr || []) for (const e of t.do) { if (e.coin) { if (heads) (e.coin.heads || []).forEach(put); } else put(e); }
  if (Object.keys(F).length) ex._tFirst = F;
  if (Object.keys(A).length) ex._tAll = A;
  return Object.assign({}, a, { targets: (a.targets || 1) + (k || 0), ext: ex });
};
/* the extraAttacks word in these traits: { pay, top (what it may buy now), ai (the AI decides) } or null */
Sim.prototype.v2Extra = function (u, tr) {
  for (const t of tr || []) for (const e of t.do) if (e.extraAttacks) {
    const have = u.uses.get('res:' + e.extraAttacks.pay) || 0;
    return { pay: e.extraAttacks.pay, top: Math.min(have, typeof e.extraAttacks.max === 'number' ? e.extraAttacks.max : have), ai: !!t.optional };
  }
  return null;
};
/* the worth of one point of pool `res` held to the next turn: the best swing it buys then (an action whose extraAttacks pays with it) × keep × the
   chance it is not lost to damage first × the fight going on. 0 when nothing spends the pool (the AI does not value what it cannot use). */
Sim.prototype.v2PointValue = function (u, res, ctx) {
  const T = u.v2P.trait, W = u.v2P.w;
  const ck = ctx.key + '|' + res;
  if (u._tPV && u._tPV.k === ck) return u._tPV.v;
  let best = 0;
  for (const a of u.actions) {
    // next turn's use: the trait's conditions on the action, not on this turn (it may have moved, or hold nothing yet)
    const tr = (u.traits.beforeAction || []).filter(t => t.do.some(e => e.extraAttacks && e.extraAttacks.pay === res) && this.tCond(u, t.if.filter(c => !('notMoved' in c) && !('has' in c)), { a }));
    if (!tr.length) continue;
    const one = this.v2TraitCopy(u, a, 0, false, tr);
    for (const t of ctx.foes) if (t.hp > 0) best = Math.max(best, this.expected(u, one, t) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage);
  }
  let frac = 0;
  for (const t of (u.traits.onDamaged || [])) for (const e of t.do) if (e.lose && e.lose.res === res) frac = Math.max(frac, e.lose.frac || Math.min(1, (e.lose.n || 1) / Math.max(1, u.uses.get('res:' + res) || 1)));
  const pHit = 1 - Math.exp(-ctx.danger.at(u.x, u.y) / Math.max(0.1, T.hitScale));
  const v = best * T.keep * (1 - pHit * frac) * Math.min(1, Math.max(0, ctx.rounds - 1));
  u._tPV = { k: ck, v };
  return v;
};
/* the best way to use action a on t with its traits: how many swings to buy (k) and whether to flip (flip), in v2Value points net of the points spent.
   heads: the coin already came up heads (the swings are bought after the coin) */
Sim.prototype.v2TraitValue = function (u, a, t, ctx, tr, heads) {
  const T = u.v2P.trait, X = this.v2Extra(u, tr), h = X ? this.v2PointValue(u, X.pay, ctx) : 0;
  const bestK = hd => {
    let best = null;
    const ks = !X ? [0] : X.ai ? Array.from({ length: X.top + 1 }, (_, i) => i) : [X.top];
    for (const k of ks) {
      const r = this.v2Value(u, this.v2TraitCopy(u, a, k, hd, tr), t, ctx);
      const net = r.val - k * h;
      if (!best || net > best.net + 1e-9) best = { k, net, r };
    }
    return best;
  };
  const coinT = heads ? null : tr.find(x => x.do.some(e => e.coin));
  const plain = bestK(!!heads);
  if (!coinT) return { val: plain.net, why: plain.r.why, pKill: plain.r.pKill, k: plain.k, flip: false };
  const c = coinT.do.find(e => e.coin).coin, p = typeof c.p === 'number' ? c.p : 0.5;
  const burns = (c.tails || []).some(e => e.burn);
  const hd = bestK(true), tl = burns ? { net: 0, k: 0, r: { why: '', pKill: 0 } } : plain;     // tails that burn: nothing done, nothing spent
  const flipV = (p * hd.net + (1 - p) * tl.net) * T.coin;
  if (!coinT.optional || flipV > plain.net + T.coinMargin) return { val: coinT.optional ? flipV : p * hd.net + (1 - p) * tl.net, why: hd.r.why, pKill: p * hd.r.pKill, k: hd.k, flip: true };
  return { val: plain.net, why: plain.r.why, pKill: plain.r.pKill, k: plain.k, flip: false };
};
/* how many of `top` extra swings to buy for action a now (extraAttacks, optional): the k v2TraitValue picks on the first target */
Sim.prototype.v2ExtraAttacks = function (u, a, targets, top, out) {
  const t = targets && targets[0], tr = this.v2TraitsFor(u, a);
  if (!t || !tr || !u.v2P) return top;
  const r = this.v2TraitValue(u, a, t, this.v2Ctx(u, 0), tr, out && out.coin === 'heads');
  return Math.min(top, r.k);
};
/* flip the coin before action a? (coin, optional) */
Sim.prototype.v2FlipBefore = function (u, a, targets, coin, out) {
  const t = targets && targets[0], tr = this.v2TraitsFor(u, a);
  if (!t || !tr || !u.v2P) return false;
  return this.v2TraitValue(u, a, t, this.v2Ctx(u, 0), tr).flip;
};
/* accrual (turnEnd gain perUnused) as a term: what leaving parts of this turn unused adds, in points held (v2PointValue). null when nothing accrues
   or nothing spends what accrues. gain(parts, spent): parts = the parts of the turn left unused, spent = points this turn's action spends. */
Sim.prototype.v2Accrual = function (u, ctx) {
  const T = u.v2P.trait, out = [];
  for (const t of (u.traits && u.traits.turnEnd) || []) for (const e of t.do) {
    if (!e.gain || !e.gain.perUnused) continue;
    const pv = this.v2PointValue(u, e.gain.res, ctx);
    if (!(pv > 0)) continue;
    const pool = u.resMax && u.resMax[e.gain.res];
    out.push({ res: e.gain.res, n: typeof e.gain.n === 'number' ? e.gain.n : 1, per: e.gain.perUnused, cap: typeof e.gain.cap === 'number' ? e.gain.cap : +(pool && pool.uses) || 0, pv });
  }
  if (!out.length) return null;
  return {
    canWait: !!T.wait && out.some(g => g.per.indexOf('action') >= 0),
    gain: (parts, spent) => out.reduce((s, g) => {
      const have = Math.max(0, (u.uses.get('res:' + g.res) || 0) - (spent || 0)), n = g.n * g.per.filter(p => parts.indexOf(p) >= 0).length;
      return s + Math.max(0, Math.min(n, g.cap - have)) * g.pv * T.accrue;
    }, 0),
  };
};

/* ---- the v2 custom-mechanics words in the scoring (docs/ai-v2.md "The v2 custom mechanics in the scoring"); weights AI_BASE.vocab ---- */
/* the chance u fails a save of its own (real numbers: it is its own body) */
Sim.prototype.v2OwnFail = function (u, sv) {
  return Math.min(1, Math.max(0, (sv.dc - 1 - this.saveBonusFor(u, sv.ability)) / 20));
};
/* expected damage (its own resistances, its own save) of a trait's `damage` aimed at the other creature, u being that creature */
Sim.prototype.v2TraitDmg = function (u, d) {
  let x = avgDice(d.dice) * damageMultFor(null, u, d.type || null);
  if (d.save) { const f = this.v2OwnFail(u, d.save); x *= f + (d.save.half ? (1 - f) / 2 : 0); }
  return x;
};
/* retaliation (C3): the damage u expects back from t's known onDamaged traits for one use of a on t, standing d ft from it:
   per instance (each hit), or once (a reaction, a once-a-turn trait: the chance any hit lands). An attack roll's hits; any other damage, one instance */
Sim.prototype.v2Retal = function (u, a, t, d) {
  const list = this.kTraits(u, t, 'onDamaged');
  if (!list.length) return 0;
  if (a.man) {           // a grapple or shove: the Attack action's other swings (Phase 11); Help and Escape deal nothing
    const w = a.man === 'grapple' || a.man === 'shove' ? this.manWeapon(u) : null;
    if (!w || (w.targets || 1) < 2) return 0;
    a = Object.assign({}, w, { targets: w.targets - 1 });
  }
  const atk = a.type === 'atk' && !a.useSaves, sc = { src: u, a, attack: atk, dtype: String((a.ext && a.ext.damageType) || '').toLowerCase() };
  let per = 0, once = 0;
  for (const tr of list) {
    if (!this.tOnceFree(t, tr) || (tr.reaction && (!t.reaction || this.incap(t)))) continue;
    const w = tr.if.find(c => c && 'within' in c);
    if ((w && d > w.within) || !this.tCond(t, tr.if.filter(c => !(c && 'within' in c)), sc)) continue;
    for (const e of tr.do) if (e.damage && (e.damage.to || 'other') === 'other') { const x = this.v2TraitDmg(u, e.damage); if (tr.reaction || tr.once) once += x; else per += x; }
  }
  if (!per && !once) return 0;
  if (!atk) return per + once;
  const p = this.hitChance(u, t, a), n = a.targets || 1;
  return per * p * n + once * (1 - Math.pow(1 - p, n));
};
/* interposing (C5), the attacker: the known guards of t (allyDamaged + redirect on t's side, reach and reaction ready as things stand) that would
   take a share of u's attack-roll damage on t: [{ g, frac }], frac = the share of the option's expected damage that goes to g (a reaction guard:
   the first hit only, the chance any lands × one hit's share; otherwise every hit), or null */
Sim.prototype.v2Guards = function (u, a, t) {
  if (!(a.type === 'atk' && !a.useSaves) || t.hp <= 0) return null;
  const sc = { tgt: t, src: u, a, attack: true, dtype: String((a.ext && a.ext.damageType) || '').toLowerCase() };
  for (const g of this.tNear.allyDamaged) {
    if (g === t || g.team !== t.team || g.dead || !g.onBoard || g.hp <= 0) continue;
    for (const tr of this.kTraits(u, g, 'allyDamaged')) {
      const red = tr.do.find(e => e.redirect);
      if (!red || !this.tOnceFree(g, tr) || (tr.reaction && (!g.reaction || this.incap(g))) || !this.tCond(g, tr.if, sc)) continue;
      const share = red.redirect === 'half' ? 0.5 : 1, n = a.targets || 1, p = this.hitChance(u, t, a);
      const frac = tr.reaction || tr.once ? share * (1 - Math.pow(1 - p, n)) / Math.max(0.05, p * n) : share;
      return [{ g, frac: Math.min(1, frac) }];                  // the first guard whose trait fires takes it (core.js tGuard)
    }
  }
  return null;
};
/* the option's value on t with a guard's share moved onto the guard: t's value × (1 − frac), and that much damage on the guard at its worth */
Sim.prototype.v2GuardAdj = function (u, a, t, ctx, cell) {
  const G = this.v2Guards(u, a, t);
  if (!G) return;
  const W = u.v2P.w, V = u.v2P.vocab, { g, frac } = G[0];
  const moved = this.expected(u, a, t) * frac, onG = Math.min(moved * this.kMult(u, a, g), this.kHp(u, g) + W.overkill) * (1 + this.kDprW(u, g) / W.dprScale) * W.damage;
  cell.val += (onG - cell.val * frac) * V.guard;
};
/* interposing (C5), the guard: what standing within reach of an ally is worth to a creature that can take its hits, for each ally the damage heading
   for it next round (v2Pressure, at most its HP) × guardPos; the best one ally (its reaction takes one hit a round). A list of { o, R, v } */
Sim.prototype.v2GuardSpots = function (u, ctx) {
  const out = [], V = u.v2P.vocab;
  for (const tr of u.traits.allyDamaged) {
    const w = tr.if.find(c => c && 'within' in c), red = tr.do.find(e => e.redirect);
    if (!w || !red) continue;
    const share = red.redirect === 'half' ? 0.5 : 1;
    for (const o of ctx.myTeam) if (o !== u && o.hp > 0) { const v = Math.min(this.v2Pressure(u, o, ctx), o.hp) * share * V.guardPos; if (v > 0) out.push({ o, R: w.within, v }); }
  }
  return out;
};
/* auras on attack rolls (C2: nearAttack, both sides' holders it knows of): what u's attack rolls get standing at (x, y), { adv, dis, bonus } or null.
   Only conditions about where creatures stand and how the holder is (AURA_IF); `within` is read from (x, y) */
Sim.prototype.v2RollAt = function (u, x, y, own) {
  let r = null;
  // distance conditions (C10): its own beforeAction advantage behind where creatures stand around it (Lone Furnace), read at (x, y), × vocab.dist
  if (own && u.v2P.vocab.dist) for (const tr of own) {
    if (!this.tOnceFree(u, tr) || !this.tCond(u, tr.if.filter(c => !Object.keys(c).some(k => DIST_IF[k])), {})) continue;
    const ok = tr.if.every(c => Object.keys(c).every(k => {
      if (!DIST_IF[k]) return true;
      const ally = k === 'allyWithin' || k === 'noAllyWithin', any = this.units.some(o => o !== u && o.onBoard && !o.dead && o.hp > 0 && (o.team === u.team) === ally && this.distXY(x, y, o) <= c[k]);
      return any === (k === 'allyWithin' || k === 'foeWithin');
    }));
    if (ok) { if (!r) r = { adv: false, dis: false, bonus: 0 }; r.adv = true; }
  }
  for (const h of (this.tNear && this.tNear.nearAttack) || []) {
    if (h.dead || !h.onBoard || h.hp <= 0) continue;
    for (const tr of this.kTraits(u, h, 'nearAttack')) {
      const w = tr.if.find(c => c && 'within' in c);
      if (!w || (h !== u && this.distXY(x, y, h) > w.within) || !tr.if.every(c => c && Object.keys(c).every(k => AURA_IF[k])) || !this.tOnceFree(h, tr) ||
          !this.tCond(h, tr.if.filter(c => !('within' in c)), { tgt: u })) continue;
      for (const e of tr.do) { if (!r) r = { adv: false, dis: false, bonus: 0 }; if (e.advantage) r.adv = true; if (e.disadvantage) r.dis = true; if (e.bonus) r.bonus += e.bonus; }
    }
  }
  return r;
};
const DIST_IF = { allyWithin: 1, noAllyWithin: 1, foeWithin: 1, noFoeWithin: 1 }, SELF_IF = { hpBelow: 1, flag: 1, noFlag: 1, canAct: 1 };
/* distance conditions (C10): u's beforeAction traits giving its attack rolls advantage behind a distance word and otherwise only words about how
   it is (so they hold for any of its attacks), or null */
Sim.prototype.v2OwnRoll = function (u) {
  const out = (u.traits && u.traits.beforeAction || []).filter(tr => tr.do.some(e => e.advantage) && tr.if.some(c => c && Object.keys(c).some(k => DIST_IF[k])) &&
    tr.if.every(c => c && Object.keys(c).every(k => DIST_IF[k] || SELF_IF[k])));
  return out.length ? out : null;
};
/* auras (C2), the holder: its nearAttack traits that help its allies (ally: true), as { R, adv, bonus }; a square is worth, for each ally within R,
   the share of that ally's damage the help adds (advantage: react.ally of it, as a reaction prices advantage on an ally's attack; +N: N / 20 over a
   typical hit chance, react.hitP) × auraAlly */
Sim.prototype.v2AuraSpots = function (u) {
  const out = [];
  for (const tr of u.traits.nearAttack) {
    const w = tr.if.find(c => c && 'within' in c);
    if (!w || !tr.if.some(c => c && c.ally) || tr.if.some(c => c && c.foe)) continue;
    let adv = false, bonus = 0;
    for (const e of tr.do) { if (e.advantage) adv = true; if (e.bonus) bonus += e.bonus; }
    if (adv || bonus > 0) out.push({ R: w.within, adv, bonus });
  }
  return out;
};
Sim.prototype.v2AuraAt = function (u, spots, x, y, ctx) {
  const R = u.v2P.react, V = u.v2P.vocab;
  let v = 0;
  for (const s of spots) {
    const share = (s.adv ? R.ally : 0) + s.bonus / 20 / R.hitP;
    for (const o of ctx.myTeam) if (o !== u && o.hp > 0 && !this.incap(o) && this.distXY(x, y, o) <= s.R) v += (o.dpr || 0) * share;
  }
  return v * V.auraAlly;
};
/* the chance of at least k successes in n tries at p each */
const atLeast = (n, p, k) => {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let s = 0, c = 1;
  for (let i = 0; i <= n; i++) { if (i >= k) s += c * Math.pow(p, i) * Math.pow(1 - p, n - i); c = c * (n - i) / (i + 1); }
  return s;
};
// conditions on an onHit trait that are about the hit itself: priced by v2HitFx, not read as things stand
const HIT_TIME = { nthHit: 1, ownTurn: 1, crit: 1, marked: 1 };
const T_DUR = { round: '1 round', save: 'repeat the save each round', fight: 'entire encounter', next: 'until the end of its next turn',
  damage: 'repeat the save each round' };     // until it takes damage: about as long as a save each round, in the fight's damage
/* target effects (C9): what u's own onHit traits that act on the creature it hits add to one use of attack a on t (docs/ai-v2.md "Target effects") */
Sim.prototype.v2HitFx = function (u, a, t, ctx, pKill) {
  if (a.type !== 'atk' || a.useSaves) return 0;
  const V = u.v2P.vocab, p = this.hitChance(u, t, a), n = a.targets || 1, sc = { a, tgt: t };
  let v = 0;
  for (const tr of u.traits.onHit) {
    const mk = tr.if.find(c => c && c.marked);
    if (mk) { if (V.mark) v += this.v2MarkFire(u, a, t, tr, mk.marked, p, n, sc, ctx, pKill) * V.mark; continue; }
    if (!V.hitFx && !V.hitDmg) continue;
    const nth = tr.if.find(c => c && 'nthHit' in c), crit = tr.if.find(c => c && 'crit' in c), own = tr.if.find(c => c && 'ownTurn' in c);
    if ((own && own.ownTurn === false) || (crit && crit.crit === false) || !this.tOnceFree(u, tr) || !this.tCond(u, tr.if.filter(c => !(c && Object.keys(c).some(k => HIT_TIME[k]))), sc)) continue;
    const fx = this.v2FxValue(u, a, t, tr.do, ctx);
    if (!(fx.dmg > 0) && !(fx.ctl > 0)) continue;
    const ph = crit ? 0.05 : p;
    const fires = nth ? atLeast(n, ph, nth.nthHit) : tr.once ? 1 - Math.pow(1 - ph, n) : ph * n;
    v += fires * (fx.dmg * V.hitDmg + fx.ctl * V.hitFx * (1 - pKill));          // damage counts toward the kill; a condition or push on a dropped foe is nothing
  }
  return v;
};
/* a charge from square (x, y), d ft from t, before it has walked (docs/ai-v2.md "Charges and reaction triggers"): the chance a swing of a lands ×
   (the trait's extra dice and what it does to t) × trait.charge. After the walk `expected` counts the trait itself, so this is 0 then. */
Sim.prototype.v2ChargeValue = function (u, a, t, x, y, d, ctx) {
  if (a.type !== 'atk' || a.useSaves || t.hp <= 0 || u._walked || u._sx === undefined) return 0;
  const T = u.v2P.trait, W = u.v2P.w, walked = Math.max(Math.abs(x - u.x), Math.abs(y - u.y)) * 5;
  let v = 0;
  for (const tr of u.traits.onHit) {
    const c = tr.if.find(o => o && o.charge !== undefined);
    if (!c) continue;
    const ft = typeof c.charge === 'number' ? c.charge : c.charge.ft;
    if (walked < ft || this.distXY(u._sx, u._sy, t) - d < ft || !this.tOnceFree(u, tr)) continue;
    if (c.charge.size && sizeIdx(t.size, 2) > sizeIdx(c.charge.size, 3)) continue;
    if (!this.tCond(u, tr.if.filter(o => !(o && (o.charge !== undefined || o.ownTurn !== undefined))), { a, tgt: t })) continue;
    const p = this.hitChance(u, t, a), fires = tr.once ? 1 - Math.pow(1 - p, a.targets || 1) : p * (a.targets || 1);
    let dmg = 0;
    for (const e of tr.do) if (e.extraDamage) dmg += avgDice(e.extraDamage.dice) * this.kMult(u, a, t);
    const fx = this.v2FxValue(u, a, t, tr.do, ctx);
    v += fires * (Math.min(dmg, this.kHp(u, t) + W.overkill) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage + fx.dmg + fx.ctl) * T.charge;
  }
  return v;
};
/* marks (C4), the holder: the chance this use of a sets off a `marked` payoff on t × what it does (its damage, its condition or push × (1 − the
   kill chance)). The payoff fires on the hit after the marks reach min: with m marks now and `per` marks a hit, k = ⌈(min − m) / per⌉ hits first */
Sim.prototype.v2MarkMore = function (u, name) {
  let per = 0;
  for (const tr of u.traits.onHit) for (const e of tr.do) if (e.mark && e.mark.name === name && !tr.if.some(c => c && c.marked)) per += typeof e.mark.n === 'number' ? e.mark.n : 1;
  return per;
};
Sim.prototype.v2MarkFire = function (u, a, t, tr, mk, p, n, sc, ctx, pKill) {
  if (!this.tOnceFree(u, tr) || !this.tCond(u, tr.if.filter(c => !(c && Object.keys(c).some(k => HIT_TIME[k]))), sc)) return 0;
  const need = Math.max(0, (mk.min === undefined ? 1 : mk.min) - tMarksOn(t, u, mk.name)), per = this.v2MarkMore(u, mk.name);
  const k = need ? (per > 0 ? Math.ceil(need / per) : n) : 0;
  const pf = atLeast(n, p, k + 1);
  if (!(pf > 0)) return 0;
  const fx = this.v2FxValue(u, a, t, tr.do, ctx);
  return pf * (fx.dmg + fx.ctl * (1 - pKill));
};
/* marks (C4), the marked side: what u's side stands to lose to t's known `marked` payoffs on our creatures one hit from firing (marks at min or
   one hit short), the payoff's damage (v2TraitDmg) and a condition (the riders' price; Prone: t's DPR × proneExpose, the advantage it gives) */
Sim.prototype.v2MarkThreat = function (u, t, ctx) {
  const W = u.v2P.w, V = u.v2P.vocab;
  let v = 0;
  for (const tr of this.kTraits(u, t, 'onHit')) {
    const mk = tr.if.find(c => c && c.marked);
    if (!mk || !this.tOnceFree(t, tr)) continue;
    const min = mk.marked.min === undefined ? 1 : mk.marked.min, per = Math.max(1, this.v2MarkMore(t, mk.marked.name));
    for (const o of ctx.myTeam) {
      if (o.hp <= 0 || tMarksOn(o, t, mk.marked.name) + per < min) continue;
      for (const e of tr.do) {
        if (e.damage && (e.damage.to || 'other') === 'other') v += Math.min(this.v2TraitDmg(o, e.damage), o.hp);
        else if (e.condition && (e.condition.to || 'other') === 'other') {
          const c = String(e.condition.name).trim().toLowerCase().replace(/^./, x => x.toUpperCase()), f = e.condition.save ? this.v2OwnFail(o, e.condition.save) : 1;
          if (this.has(o, [c])) continue;
          v += f * (c === 'Prone' ? this.kDpr(u, t) * V.proneExpose : this.effectValue({ condition: c, duration: T_DUR[e.condition.lasts || (e.condition.save ? 'save' : 'next')] }, o, true) * W.ctlRound) * W.control;
        }
      }
    }
  }
  return v;
};
/* what one firing of these effects on t is worth to u, { dmg, ctl }: damage; a condition or a push on the other creature; each behind its own save */
Sim.prototype.v2FxValue = function (u, a, t, list, ctx) {
  const W = u.v2P.w, V = u.v2P.vocab;
  const fail = sv => sv ? 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, sv.ability) - sv.dc) / 20))) : 1;
  let v = 0, dmg = 0;
  for (const e of list) {
    if (e.damage && (e.damage.to || 'other') === 'other') {
      const f = fail(e.damage.save), d = avgDice(e.damage.dice) * this.kMult(u, { type: 'atk', ext: { damageType: e.damage.type || '' } }, t) * (f + (e.damage.save && e.damage.save.half ? (1 - f) / 2 : 0));
      dmg += Math.min(d, this.kHp(u, t) + W.overkill) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage;
    } else if (e.condition && (e.condition.to || 'other') === 'other') {
      const c = String(e.condition.name).trim().toLowerCase().replace(/^./, x => x.toUpperCase());
      if (this.has(t, [c])) continue;
      const f = fail(e.condition.save);
      if (c === 'Prone') v += f * this.v2Expose(u, t, 'Restrained', ctx) * V.proneExpose * W.control;     // it stands up on its turn: what it costs it is the melee advantage until then
      else v += f * (this.effectValue({ condition: c, duration: T_DUR[e.condition.lasts || (e.condition.save ? 'save' : 'next')] }, t, true, u) * W.ctlRound + this.v2Expose(u, t, c, ctx)) * W.control;
    } else if (e.push && (e.push.to || 'other') === 'other' && t !== u) {
      v += fail(e.push.save) * this.v2PushValue(u, { type: 'atk', ext: { onHit: { push: e.push.ft } } }, t, ctx);
    }
  }
  return { dmg, ctl: v };
};

/* ---- Phase 11 maneuvers (docs/ai-v2.md "Phase 11"): grapple, shove, Help, escape as plans in v2TurnInner; weights AI_BASE.man ---- */
/* the maneuvers u weighs this turn (a kind whose weight is 0 is never offered); Escape while grappled, when the War Table leaves it to v2 */
Sim.prototype.v2ManActs = function (u) {
  const M = u.v2P.man;
  const out = (u.manActs || []).filter(a => M[a.man] > 0);
  if (u.grappledBy && u.grappleInfo && M.escape > 0 && this.escapePolicy === 'smart') out.push(ESCAPE_ACT);
  if (this.anyAttach && M.escape > 0 && this.units.some(o => o.attachedTo === u.uid && !o.dead)) out.push(DETACH_ACT);
  if (u.burnOn && u.v2P.alight.put > 0 && this.burning(u)) out.push(EXTINGUISH_ACT);      // Burning (docs/ai-v2.md "Burning and jumps")
  return out;
};
Sim.prototype.v2ManPool = function (u, a, ctx) {
  if (a.man === 'extinguish') return this.burning(u) ? [u] : [];
  if (a.man === 'escape') { const g = this.byId[u.grappledBy]; return g && g.onBoard && !g.dead ? [g] : []; }
  if (a.man === 'detach') return this.units.filter(o => o.attachedTo === u.uid && !o.dead);
  if (a.man === 'help' && !ctx.myTeam.some(o => o !== u && !this.incap(o))) return [];
  const big = sizeIdx(u.size, 2) + 1, near = (ctx.speed || 0) + 5;      // only what it can reach this turn
  return ctx.foes.filter(t => t.onBoard && t.hp > 0 && this.dist(u, t) <= near && !this.charmedBy(u, t) && !this.isHidden(t) &&
    (a.man === 'help' || (sizeIdx(t.size, 2) <= big && (a.man !== 'grapple' || (!t.grappledBy && !t.swallowedBy)))));
};
/* the chance a Strength-or-Dexterity save against dc fails (t picks the better of its two, as u's side knows them) */
Sim.prototype.v2ManLand = function (u, t, dc) {
  return 1 - Math.min(1, Math.max(0, (21 + this.kSaveStrDex(u, t) - dc) / 20));
};
Sim.prototype.v2ManValue = function (u, a, t, ctx) {
  const M = u.v2P.man, k = a.man;
  if (k === 'help') return this.v2HelpValue(u, t, ctx) * M.help;
  if (k === 'escape') return this.v2EscapeValue(u, ctx) * M.escape;
  if (k === 'extinguish') return this.v2ExtinguishValue(u, ctx) * u.v2P.alight.put;
  if (k === 'detach') return this.v2DetachValue(u, t, ctx) * M.escape;
  const p = this.v2ManLand(u, t, u.grappleDC);
  let v = k === 'grapple' ? p * this.v2GrappleValue(u, t, ctx, { dc: u.grappleDC, restrains: false }) * M.grapple : p * this.v2ShoveValue(u, t, ctx) * M.shove;
  // the Attack action's other swings (Extra Attack)
  const w = this.manWeapon(u);
  if (w && (w.targets || 1) > 1) v += this.v2Value(u, Object.assign({}, w, { targets: w.targets - 1 }), t, ctx).val;
  return v;
};
/* what holding t is worth to u, per the terms in AI_BASE.man: g = { dc: the escape DC, restrains } */
Sim.prototype.v2GrappleValue = function (u, t, ctx, g) {
  const M = u.v2P.man, W = u.v2P.w;
  if ((!t.onBoard && !g.under) || t.hp <= 0 || t.grappledBy || t.swallowedBy || this.incap(t) || this.kImmune(u, t, 'grappled')) return 0;     // known immune: nothing to gain
  // (g.under: a readied grab on a foe under the ground, priced as it comes up)
  const esc =Math.min(0.95, Math.max(0.05, (21 + this.kSaveStrDex(u, t) - g.dc) / 20));
  // a creature known to teleport (kTeleport) is out of the grip on its next turn: × man.tpRounds
  const rounds = this.kTeleport(u, t) || (t.freeMove && this.kShown(u, t, 'freeMove')) ? M.tpRounds : Math.min(M.rounds, 1 / esc);
  const tDpr = this.kDpr(u, t), others = ctx.myTeam.filter(o => o !== u && o.onBoard && this.alive(o));
  let kr = this.kReach(u, t);
  if (kr === null) { kr = 5; for (const b of t.actions) if (b.actionSlot === 0 && b.type === 'atk' && (b._range || 5) > kr) kr = b._range; }
  const far = kr > 10, caster = this.kCaster(u, t), reach = this.kOf(u, t) ? 5 : Math.max(5, this.meleeReach(t));
  const atkShare = this.kRollShare(u, t);        // Disadvantage touches only its attack rolls
  let v = 0;
  if (far) v += tDpr * atkShare * (others.length / (others.length + 1)) * M.dis;      // it can still pick anyone: at Disadvantage unless it picks u
  else {
    const nowIn = others.filter(o => this.dist(o, t) <= reach).length;
    v += tDpr * atkShare * (nowIn / (others.length + 1)) * M.dis;                        // the ones it already reaches: at Disadvantage
    v += tDpr * ((others.length - nowIn) / (others.length + 1)) * M.pin;                 // the ones it would have walked to
  }
  const w = this.manWeapon(u);
  if (w) v += this.expected(u, w, t) * (far || caster ? M.holdBack : M.hold);            // it can't walk away from u's next swings
  for (const b of u.actions) if (b.actionSlot === 0 && b.ext && b.ext.advGrappled && this.usable(u, b)) { v += this.v2AdvGain(u, b, t); break; }
  if (g.restrains) v += this.effectValue({ condition: 'Restrained', duration: '1 round' }, t, true, u) * W.ctlRound + this.v2Expose(u, t, 'Restrained', ctx);
  // a condition that lasts as long as the grip (ext.grapple.cond): the chance its save fails × that round of it
  if (g.cond && !this.kImmune(u, t, g.cond.name.toLowerCase())) v += Math.min(1, Math.max(0, 1 - (21 + this.kSave(u, t, g.cond.ab) - g.cond.dc) / 20)) * (this.effectValue({ condition: g.cond.name, duration: '1 round' }, t, true, u) * W.ctlRound + this.v2Expose(u, t, g.cond.name, ctx));
  if (M.pinDive > 0 && this.kBurrow(u, t)) v += this.v2PinDive(u, t, ctx) * M.pinDive;
  // Barbed Hide (a turn-start trait that hurts each creature holding it or held by it; docs/ai-v2.md "The last of the SRD", 2): t's known one costs u
  // its damage each round held, u's own adds to the hold (srd.barbed)
  const barbed = u.v2P.srd.barbed > 0 && (t.traits || u.traits) ? (this.v2HeldHurt(u, u, t) - this.v2HeldHurt(u, t, u)) * u.v2P.srd.barbed : 0;
  return v * rounds * W.control + barbed * rounds;
};
/* the damage h's known turn-start traits deal a creature it holds or that holds it (damage to: 'held'), to o, as u's side reckons it (u is h or o) */
Sim.prototype.v2HeldHurt = function (u, h, o) {
  let d = 0;
  for (const tr of h === u ? ((u.traits && u.traits.turnStart) || []) : this.kTraits(u, h, 'turnStart'))
    for (const e of tr.do || []) if (e.damage && e.damage.to === 'held') d += o === u ? this.v2TraitDmg(u, e.damage) : avgDice(e.damage.dice) * this.kMult(u, { type: 'atk', ext: { damageType: e.damage.type } }, o);
  return d * (u.v2P.w.damage || 1);
};
/* a burrower held on the board (speed 0: it can't go back under; docs/ai-v2.md "Answers to a burrower"): our side's next turns reach it in
   full, where a foe that dives again meets one readied swing each at best. What each of us gains: its best attack on t from where it can get to,
   less one swing of it; summed, capped at what t has left, in damage-worth (as Help is) */
Sim.prototype.v2PinDive = function (u, t, ctx) {
  const W = u.v2P.w;
  let g = 0;
  for (const o of ctx.myTeam.indexOf(u) < 0 ? ctx.myTeam.concat([u]) : ctx.myTeam) {
    if (!o.onBoard || this.incap(o) || o.idle || o.hp <= 0) continue;
    let full = 0, one = 0;
    for (const a of o.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || areaSpec(a) || !this.usable(o, a)) continue;
      if (this.dist(o, t) > this.speedOf(o) + Math.max(5, a._range || 5)) continue;
      const e = this.expected(o, a, t);
      if (e > full) { full = e; one = e / Math.max(1, a.targets || 1); }
    }
    g += full - one;
  }
  return Math.min(g, this.kHp(u, t)) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage;
};
/* Prone on t, for u's side: the best attack each creature can bring (melee gains Advantage, a ranged one has Disadvantage); t's own
   attacks too while it cannot stand (grappled: speed 0) */
Sim.prototype.v2ProneValue = function (u, t, ctx) {
  const key = t.uid + ':prone', ce = ctx.expose = ctx.expose || new Map();
  if (ce.has(key)) return ce.get(key);
  const W = u.v2P.w, M = u.v2P.man;
  let g = 0;
  for (const o of ctx.myTeam) {
    if (this.incap(o) || !o.onBoard) continue;
    let plain = 0, pr = 0;
    for (const a of o.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || a.useSaves || areaSpec(a) || !this.usable(o, a)) continue;
      const rng = Math.max(5, a._range || 5), d = this.dist(o, t), melee = rng <= 10 || d <= 5;
      if (melee ? d > this.speedOf(o) + rng : d > rng) continue;
      const e = this.expected(o, a, t), p = this.hitChance(o, t, a);
      if (!(e > 0) || !(p > 0)) continue;
      plain = Math.max(plain, e); pr = Math.max(pr, e * (melee ? 1 - (1 - p) * (1 - p) : p * p) / p);
    }
    g += pr - plain;
  }
  const stuck = !!t.grappledBy || this.speedOf(t) <= 0;
  let v = Math.min(g, this.kHp(u, t)) * (1 + this.kDpr(u, t) / W.dprScale) * W.damage * W.expose;
  if (stuck) v = v * M.rounds + this.kDpr(u, t) * this.kRollShare(u, t) * M.dis * M.rounds;
  ce.set(key, v);
  return v;
};
Sim.prototype.v2ShoveValue = function (u, t, ctx) {
  const prone = this.has(t, ['Prone']) || this.kImmune(u, t, 'prone') ? 0 : this.v2ProneValue(u, t, ctx) * u.v2P.w.control;
  return Math.max(prone, this.v2PushValue(u, { type: 'atk', ext: { onHit: { push: 5 } } }, t, ctx));
};
/* the shove's pick once it lands: 5 ft away or Prone, the better (manDo) */
Sim.prototype.v2ShovePick = function (u, t) {
  const ctx = this.v2Ctx(u, 0);
  return this.v2PushValue(u, { type: 'atk', ext: { onHit: { push: 5 } } }, t, ctx) > (this.has(t, ['Prone']) || this.kImmune(u, t, 'prone') ? 0 : this.v2ProneValue(u, t, ctx) * u.v2P.w.control) ? 'push' : 'prone';
};
/* Help on t: the best one-swing Advantage an ally who can reach t brings (Sneak Attack included), × man.helpNext */
Sim.prototype.v2HelpValue = function (u, t, ctx) {
  const M = u.v2P.man, W = u.v2P.w;
  if (t.helped && this.helpOn(t, u)) return 0;
  let best = 0;
  for (const o of ctx.myTeam) {
    if (o === u || !o.onBoard || this.incap(o) || o.idle) continue;
    let top = null, tv = 0;                 // its hardest-hitting attack roll that can reach t this round
    for (const a of o.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || a.useSaves || areaSpec(a) || !this.usable(o, a)) continue;
      if (this.dist(o, t) > this.speedOf(o) + Math.max(5, a._range || 5)) continue;
      const v = avgDice((a.ext && a.ext.wtDpr) || a.dpr);
      if (v > tv) { tv = v; top = a; }
    }
    if (!top) continue;
    const g = this.v2AdvGain(o, (top.targets || 1) > 1 ? Object.assign({}, top, { targets: 1 }) : top, t);
    if (g > best) best = g;
  }
  return Math.min(best, this.kHp(u, t)) * M.helpNext * (1 + this.kDprW(u, t) / W.dprScale) * W.damage;
};
/* Escape: the chance (its Athletics or Acrobatics against the escape DC) × what a round held costs it: a swallow next, Restrained, its attack
   rolls at anyone but the grappler at Disadvantage, and being held where it stands (a back-liner beside the grappler, a melee creature away from the rest) */
/* Detach (attachOn; "The last of the SRD", 5): the chance of the check × a round of what the attached creature costs it: the condition it gives (Blinded)
   and the Advantage it has on its attacks (half again its damage on it, as u knows it); weighed like Escape (man.escape) */
Sim.prototype.v2DetachValue = function (u, o, ctx) {
  const A = o && o.attach;
  if (!A) return 0;
  const bonus = A.ability === 'dex' ? u.escapeBonus : u.athletics;
  const p = Math.min(0.95, Math.max(0.05, (21 + bonus - A.dc) / 20));
  let held = A.adv ? this.kDpr(u, o) * 0.5 : 0;
  const b = u.buffs.find(x => x.id === 'attach:' + o.uid);
  if (b && b.data.condition) held += this.effectValue({ condition: b.data.condition, duration: '1 round' }, u, true, o) * u.v2P.w.ctlRound;
  return p * held;
};
Sim.prototype.v2EscapeValue = function (u, ctx) {
  const g = this.byId[u.grappledBy], M = u.v2P.man, W = u.v2P.w;
  if (!g || !u.grappleInfo) return 0;
  const p1 = Math.min(0.95, Math.max(0.05, (21 + u.escapeBonus - u.grappleInfo.escapeDC) / 20)), p = !u.grappleInfo.escDis === !u.escapeAdv ? p1 : u.escapeAdv ? 1 - (1 - p1) * (1 - p1) : p1 * p1;     // at Disadvantage: both dice; Slippery: either one
  let held = 0;
  if (g.actions.some(a => a.ext && a.ext.swallow && this.usable(g, a))) held += this.kDpr(u, g) * 2 + 10;
  if (u.grappleInfo.restrains) held += this.effectValue({ condition: 'Restrained', duration: '1 round' }, u, true, g) * W.ctlRound;
  const foes = ctx.foes.filter(e => e !== g && e.onBoard && e.hp > 0);
  held += (u.dpr || 0) * (u.hasSpells ? 0.4 : 0.9) * M.dis * (foes.length / (foes.length + 1));
  if (this.backLine(u)) held += this.kDpr(u, g) * M.holdBack;
  else if (foes.length) held += (u.dpr || 0) * M.pin * foes.filter(e => this.dist(u, e) > 5).length / (foes.length + 1);
  return p * held;
};

/* ---- burning (docs/ai-v2.md "Burning and jumps"; weights AI_BASE.alight) ---- */
const FIRE_A = { ext: { damageType: 'fire' } };
/* the fire t would take once alight, as u's side sees t (a 1d4 tick × fire through the k* view × alight.ticks); 0 when it burns already */
Sim.prototype.v2AlightWorth = function (u, t, dice) {      // (dice: a fire of the statblock's own, ext.onHit.burning as a string)
  if (this.burning(t)) return 0;
  return avgDice(typeof dice === 'string' ? dice : '1d4') * (t.team === u.team ? damageMultFor(FIRE_A, t) : this.kMult(u, FIRE_A, t)) * u.v2P.alight.ticks;
};
/* "Put out the flames": the ticks it saves (less alight.relit when a foe that sets things alight can reach it before its next turn), less lying
   prone (alight.prone × the DPR of each foe that can reach it in melee), in the units of damage its own hit points are worth */
Sim.prototype.v2ExtinguishValue = function (u, ctx) {
  if (!this.burning(u)) return 0;
  const A = u.v2P.alight, W = u.v2P.w;
  let relit = 0, prone = 0;
  for (const e of ctx.foes) {
    if (!e.onBoard || this.incap(e) || e.hp <= 0) continue;
    const r = this.meleeReach(e), near = this.dist(u, e) <= this.speedOf(e) + Math.max(5, r);
    if (!near) continue;
    if (this.kAlights(u, e)) relit = A.relit;
    if (r > 0) prone += this.kDpr(u, e) * A.prone;
  }
  const saved = avgDice((u.buffs.find(b => b.id === 'burning') || {}).dot || '1d4') * damageMultFor(FIRE_A, u) * A.ticks * (1 - relit);
  return (saved - prone) * (1 + (u.dpr || 0) / W.dprScale) * W.damage;
};

/* ---- Orders (ext.order; docs/ai-v2.md "Ruggero Minuzzi"): a command to one ally, in v2Value points. Weights: AI_BASE.order ---- */
/* one swing of ally o's weapon w at foe t, valued as u's v2Value values damage (u's view of t through the k* accessors) */
Sim.prototype.v2OrderSwing = function (u, o, w, t) {
  const W = u.v2P.w, exp = this.expected(o, Object.assign({}, w, { targets: 1 }), t);
  return Math.min(exp, this.kHp(u, t) + W.overkill) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage;
};
/* the best foe o can hit with one swing from (x, y) (its own square when x is undefined): { w, t, v } or null */
Sim.prototype.v2OrderStrike = function (u, o, x, y) {
  let best = null;
  const ox = o.x, oy = o.y;
  if (x !== undefined) { o.x = x; o.y = y; }
  try {
    for (const w of this.orderWeapons(o)) for (const t of this.orderTargets(o, w)) {
      const v = this.v2OrderSwing(u, o, w, t);
      if (!best || v > best.v) best = { w, t, v };
    }
  } finally { o.x = ox; o.y = oy; }
  return best;
};
/* what order a given to ally o in mode m is worth: { v, pick } (pick: what orderDo carries out) or null */
Sim.prototype.v2OrderValue = function (u, a, o, m, ctx) {
  const O = u.v2P.order, R = u.v2P.react;
  if (m.kind === 'ac') {
    // the hits heading for it before the commander's next turn that +n AC turns away
    const avoid = Math.min(o.hp, this.v2Pressure(u, o, ctx) * (m.n / 20) / R.hitP);
    return { v: avoid * O.hold, pick: { kind: 'ac' } };
  }
  if (m.kind === 'strike') {
    if (!o.reaction) return null;
    const s = this.v2OrderStrike(u, o);
    if (!s) return null;
    // its reaction is worth keeping mostly when a foe stands where it could draw an opportunity attack
    const close = ctx.foes.some(e => this.dist(o, e) <= this.meleeReach(o) + 5);
    const kept = R.base * O.react * (close ? 1 : O.keepFar);
    return { v: (s.v - kept) * O.fire, pick: { kind: 'strike', w: s.w.id, t: s.t.uid } };
  }
  // move: its best square within the share of its speed the order gives
  const sp = this.orderFeet(o, m);
  if (sp <= 0 || o.grappledBy || this.has(o, ['Restrained'])) return null;
  const idx = this.order.indexOf(o), toAct = idx > (this.oi || 0);
  const here = this.v2OrderStrike(u, o), dHere = ctx.danger.at(o.x, o.y);
  const engaged = ctx.foes.some(e => this.dist(o, e) <= this.meleeReach(e));
  const flee = (o.hp < o.maxHp || engaged) ? O.flee : 0;
  const keep = { dis: o.disengaged };
  if (m.noOA) o.disengaged = true;
  let rm;
  try { rm = this.reachMapRaw(o, sp); } finally { o.disengaged = keep.dis; }
  let best = null;
  for (let c = 0; c < rm.dist.length; c++) {
    if (!(rm.dist[c] > 0)) continue;
    const x = c % this.W, y = (c / this.W) | 0;
    if (this.occupant(x, y, o.n, o)) continue;
    let v = (dHere - ctx.danger.at(x, y)) * flee;
    // an ally still to act this round that reaches nobody now: what it reaches from there
    if (toAct && !here) { const s = this.v2OrderStrike(u, o, x, y); if (s) v += s.v * O.reach; }
    v -= rm.dist[c] * 0.01;
    if (!best || v > best.v) best = { v, pick: { kind: 'move', x, y } };
  }
  if (!best) return null;
  best.v *= O.advance;
  return best;
};
/* the best order a: { o, pick, v } over every ally that hears it and every mode it offers, or null */
Sim.prototype.v2OrderBest = function (u, a, ctx) {
  let best = null;
  for (const o of ctx.myTeam) {
    if (!this.orderHears(u, o, a)) continue;
    for (const m of a.ext.order.modes || []) {
      const r = this.v2OrderValue(u, a, o, m, ctx);
      if (r && r.v > 0 && (!best || r.v > best.v)) best = { o, pick: r.pick, v: r.v };
    }
  }
  return best;
};
/* what a's damage sets off on t through a known trait of t's that hurts it (docs/ai-v2.md "The last of the SRD", 2): "If the golem takes Fire damage, it has
   Disadvantage on attack rolls … until the end of its next turn" (Aversion to Fire), "If the elemental takes Cold damage, its Speed decreases by 20 feet" (Freeze).
   The condition's effect value × ctlRound, a speed cut as its share of t's speed × t's DPR × srd.slowCut; × the chance the damage lands × srd.dmgFx */
Sim.prototype.v2DmgFx = function (u, a, t) {
  const S = u.v2P.srd, W = u.v2P.w;
  const types = String((a.ext && a.ext.damageType) || '').toLowerCase().split(/\s*\+\s*/).filter(Boolean);
  if (!types.length || !(S.dmgFx > 0)) return 0;
  let v = 0;
  for (const tr of this.kTraits(u, t, 'afterDamaged')) {
    const c = (tr.if || []).find(x => x && x.dmgType);
    if (!c || !c.dmgType.some(x => types.indexOf(String(x).toLowerCase()) >= 0) || (tr.if || []).some(x => x && !x.dmgType && !('attack' in x))) continue;
    for (const e of tr.do || []) {
      if (e.condition && (e.condition.to || 'other') === 'self') v += this.effectValue({ condition: tCondName(e.condition.name), duration: '1 round' }, t, true, u) * W.ctlRound;
      if (e.speed && (e.speed.to || 'self') === 'self' && e.speed.ft < 0) v += Math.min(1, -e.speed.ft / Math.max(30, t.speed || 30)) * this.kDpr(u, t) * S.slowCut;
    }
  }
  if (!v) return 0;
  const p = a.useSaves ? 1 : 1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1);
  return v * p * S.dmgFx;
};

/* ---- Held attacks, bolt choices, swapped swings, free moves, coins called after the action (docs/ai-v2.md "Violana Minuzzi"; weights AI_BASE.held) ----
   One currency: each term is expected damage (v2Value points without the target's worth), so a swing now, a swing held, a bolt and a swap compare. */
// shooting in melee (attackRoll's 5-ft rule): a ranged swing with a foe that is not incapacitated within 5 ft rolls with Disadvantage; the hit chance's ratio
Sim.prototype.v2CloseRatio = function (u, a, t) {
  if ((a._range || 5) <= 10 || u.closeShot || (a.ext && (a.ext.anyRange || a.ext.melee))) return 1;
  if (!this.enemiesOf(u).some(e => e.onBoard && e.hp > 0 && !this.incap(e) && this.dist(u, e) <= 5)) return 1;
  const p = this.hitChance(u, t, a);
  return p > 0 ? this.hitChance(u, t, a, { dis: true }) / p : 1;
};
/* one candidate swing (swingChoice): its expected damage (in melee a shot's Disadvantage) and extra dice, a bolt's wider crit range (× held.crit) and
   stacking slow (a foe with melee reach: the speed it loses as a share of its speed × its DPR × held.slow), a swapped swing's rider that bars an
   opportunity attack against u (one of t's swings × held.noOA, when t has its reaction and u wants range: its routine is ranged) */
Sim.prototype.v2SwingWorth = function (u, c) {
  const H = u.v2P.held, a = c.a, t = c.t, cr = this.v2CloseRatio(u, a, t), p = this.hitChance(u, t, a) * cr, km = this.kMult(u, a, t);
  let v = this.expected(u, a, t) * cr;
  if (c.extra) for (const x of c.extra) v += avgDice(x.dice) * p * km;
  const P = c.pick;
  if (P && P.critOn) {
    const was = Math.min(u.critOn || 20, c.baseCrit || 20), now = Math.min(was, P.critOn), dice = Math.max(0, avgDice(a.dpr) - parseDice(a.dpr).flat);
    v += (was - now) / 20 * dice * km * H.crit;
  }
  if (P && P.onHit && P.onHit.slow && this.kReach(u, t) <= 10) {
    // the round of t's damage the slow keeps from reaching u: the share of the feet it takes off that t needs to come into reach, after u opens
    // the gap by held.slowRun of its own move (a Dash doubles both sides); nothing for a foe already in reach or out of reach either way
    const was = t.buffs.find(b => b.id === 'slowcap:' + u.uid), cur = was ? was.slowFt || 0 : 0, add = Math.min(P.onHit.slowCap || P.onHit.slow, cur + P.onHit.slow) - cur;
    if (add > 0) {
      const spd = this.speedOf(t), aft = Math.max(0, spd - add), need = Math.max(0, this.dist(u, t) + H.slowRun * this.speedOf(u) - this.kReach(u, t));
      const deny = need <= spd ? Math.min(1, Math.max(0, (need - aft) / add)) : need <= 2 * spd ? Math.min(1, Math.max(0, (need - 2 * aft) / (2 * add))) : 0;
      if (deny > 0) v += p * deny * this.kDpr(u, t) * H.slow;
    }
  }
  if (c.alt && c.a.ext && c.a.ext.onHit && c.a.ext.onHit.noOAvs && t.reaction && !this.oaBarred(t, u) && this.kReach(u, t) <= 10)
    v += p * this.kDpr(u, t) / Math.max(1, this.kSwings(u, t)) * H.noOA;
  return v;
};
/* the swing to make (swingChoice): the candidate worth most; the first on a tie */
Sim.prototype.v2SwingPick = function (u, cands) {
  let k = 0, top = -Infinity;
  cands.forEach((c, i) => { const v = this.v2SwingWorth(u, c); if (v > top + 1e-9) { top = v; k = i; } });
  return k;
};
// will e act (move, attack, cast) before h's next turn starts? Its place in the order after the one playing now and before h's
Sim.prototype.v2ActsBefore = function (h, e) {
  const ord = this.order, L = ord ? ord.length : 0;
  if (!L) return true;
  const i = ord.indexOf(h), j = ord.indexOf(e), c = Math.min(this.oi || 0, L - 1);
  if (i < 0 || j < 0) return true;
  return (j - c + L) % L < ((i - c + L) % L || L);
};
/* one held attack's worth on e from where h stands: Advantage (Disadvantage while the coin says so), the far dice at e's distance, the coin's dice */
Sim.prototype.v2HeldShotValue = function (h, a, e) {
  const S = a.ext.heldShot, fx = h.heldFx, sw = Object.assign({}, a, { targets: 1 });
  const p = this.hitChance(h, e, sw), dis = !!(fx && fx.dis), pa = this.hitChance(h, e, sw, dis ? { dis: true } : { adv: !!S.adv }), km = this.kMult(h, sw, e);
  let v = this.expected(h, sw, e) * (p > 0 ? pa / p : 1);
  if (S.far && this.dist(h, e) >= S.far.ft) v += avgDice(S.far.dice) * pa * km;
  if (fx && fx.dice) v += avgDice(fx.dice) * pa * km;
  return v;
};
/* the creatures that may set off a held attack before h's next turn (foes that act before then, within the hold's range or a move away from it), each
   with the shot's worth and the share it counts: 1 within the range now, held.trigOut for one that must come in (one that fights in melee, × the reach
   h's side knows it has: a shooter has no need to come closer), × held.trigKnown when e's side knows of the hold (it plays around it: v2HeldThreat
   reads open, and learn once one has been seen fired), best first */
Sim.prototype.v2HeldShots = function (h, a) {
  const S = a.ext.heldShot, H = (h.v2P || AI_BASE).held, R = S.within || 30, out = [];
  for (const e of this.enemiesOf(h)) {
    if (!e.onBoard || e.hp <= 0 || e.dead || this.incap(e) || !this.v2ActsBefore(h, e)) continue;
    const d = this.dist(h, e);
    if (d > R + Math.max(0, e.speed || 0)) continue;
    const km = e.v2P ? this.kModeFor(e) : 'blind', known = km === 'open' || (km === 'learn' && h.heldShown);
    const p = (d <= R ? 1 : this.kReach(h, e) <= 10 ? H.trigOut : 0) * (known ? H.trigKnown : 1);
    if (p > 0) out.push({ t: e, v: this.v2HeldShotValue(h, a, e), p });
  }
  return out.sort((p, q) => q.v * q.p - p.v * p.p);
};
/* the worth of holding the j-th swing: the j-th best trigger's shot × its share (each foe sets off up to held.trigPer) × trigP × trigDecay^j */
Sim.prototype.v2HoldVals = function (h, a, n) {
  const H = h.v2P.held, vals = [];
  for (const s of this.v2HeldShots(h, a)) for (let i = 0; i < H.trigPer; i++) vals.push(s.v * s.p);
  vals.sort((p, q) => q - p);
  const out = [];
  let pr = H.trigP;
  for (let j = 0; j < Math.min(n, vals.length); j++) { out.push(vals[j] * pr * H.hold); pr *= H.trigDecay; }
  return out;
};
/* how many of a routine's n swings to hold, on its turn (resolveSwings): each while its held worth beats a swing now at cur */
Sim.prototype.v2HoldCount = function (u, a, cur, n) {
  if (!(u.v2P.held.hold > 0)) return 0;
  const sw = Object.assign({}, a, { targets: 1 }), now = cur && cur.onBoard && cur.hp > 0 ? this.expected(u, sw, cur) * this.v2CloseRatio(u, sw, cur) : 0;
  const vals = this.v2HoldVals(u, a, Math.min(n, a.ext.heldShot.max || n));
  let k = 0;
  while (k < vals.length && vals[k] > now) k++;
  return k;
};
/* the whole routine held from (x, y) (v2TurnInner's 'hold' option, nothing struck now): { v, n } */
Sim.prototype.v2HoldPlan = function (u, a, x, y) {
  const ox = u.x, oy = u.y;
  u.x = x; u.y = y;
  try {
    const vals = this.v2HoldVals(u, a, Math.min(a.targets || 1, a.ext.heldShot.max || a.targets || 1));
    return { v: vals.reduce((s, v) => s + v, 0), n: vals.length };
  } finally { u.x = ox; u.y = oy; }
};
/* a trigger by o: fire a held attack now, or keep it for a foe still to act that is worth more (more of them than shots it holds, each worth more than
   1 / held.keep of this one) */
Sim.prototype.v2HeldFire = function (h, o) {
  const H = h.v2P.held, a = h.held.a, v = this.v2HeldShotValue(h, a, o);
  if (!(v > 0)) return false;
  if (!(H.keep > 0)) return true;
  const better = this.v2HeldShots(h, a).filter(s => s.t !== o && s.v * s.p * H.keep > v).length;
  return better < h.held.n;
};
/* what a foe's held attacks threaten on u standing within their range (v2Danger's aura list): open reads them, learn once one has been seen fired this
   fight (the count unknown: one), blind not at all; × held.risk */
Sim.prototype.v2HeldThreat = function (u, e) {
  const R = (u.v2P || AI_BASE).held, mode = this.kModeFor(u);
  if (!(R.risk > 0) || mode === 'blind' || (mode === 'learn' && !e.heldShown)) return null;
  const S = e.held.spec;
  let d;
  if (mode === 'open') { const n = Math.min(e.held.n, R.trigPer); d = n * this.v2HeldShotValue(e, e.held.a, u); }
  else d = this.kDpr(u, e) / Math.max(1, this.kSwings(u, e)) * R.seenAdv;
  return { r: S.within || 30, d: d * R.risk };
};
/* where a free move ends (freeShift: Pull Back, Give): the square of the reach map rm (its move) whose danger (v2Danger.at, capped at its hit points,
   × held.shiftRisk) and best attack from there (× held.shiftOff) weigh best; it stays unless a square beats its own by held.shiftMargin.
   away: only squares farther from that creature. null: stay */
Sim.prototype.v2ShiftPick = function (u, rm, away) {
  const H = u.v2P.held, ctx = this.v2Ctx(u, 0), Wd = this.W, x0 = u.x, y0 = u.y;
  const atks = H.shiftOff > 0 ? u.actions.filter(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && this.usable(u, a)) : [];
  const foes = ctx.foes.filter(e => e.onBoard && e.hp > 0);
  const taken = this.takenFor(u);
  const score = (x, y) => {
    let off = 0;
    if (atks.length) {
      u.x = x; u.y = y;
      try { for (const a of atks) { const r = Math.max(5, a._range || 5); for (const e of foes) if (this.dist(u, e) <= r) off = Math.max(off, this.expected(u, a, e) * this.v2CloseRatio(u, a, e)); } }
      finally { u.x = x0; u.y = y0; }
    }
    return off * H.shiftOff - Math.min(ctx.danger.at(x, y), u.hp) * H.shiftRisk;
  };
  let best = null, bs = score(x0, y0) + H.shiftMargin;
  const far0 = away ? this.dist(u, away) : 0;
  for (let c = 0; c < rm.dist.length; c++) {
    if (rm.dist[c] <= 0 || taken[c] || (rm.noEnd && rm.noEnd[c])) continue;
    const x = c % Wd, y = (c / Wd) | 0;
    if (away && this.distXY(x, y, away) <= far0) continue;
    const s = score(x, y);
    if (s > bs) { bs = s; best = { x, y }; }
  }
  return best;
};
/* a coin called after the action (ext.coin.after: Testa o Croce): each side × its chance. An attack it makes at once (the best target in range, its
   Advantage), Disadvantage for the rest of the turn (nothing left to roll), the word on its held attacks (the dice they add, or Advantage turned to
   Disadvantage, on the shots it holds × held.trigP); × held.coinAfter × coin.weight */
Sim.prototype.v2CoinAfter = function (u, a) {
  const c = a.ext.coin, H = u.v2P.held, ph = typeof c.p === 'number' ? c.p : 0.5;
  const held = u.held && u.held.n > 0 ? u.held : null;
  const side = o => {
    if (!o) return 0;
    let v = 0;
    if (o.attack) {
      const w = this.weaponNamed(u, o.attack.weapon);
      if (w) for (const e of this.enemiesOf(u)) {
        if (!e.onBoard || e.hp <= 0 || e.dead || this.dist(u, e) > Math.max(5, w._range || 5) || !this.canSee(u.x, u.y, e, u)) continue;
        const p = this.hitChance(u, e, w), pa = o.attack.adv ? this.hitChance(u, e, w, { adv: true }) : p;
        v = Math.max(v, this.expected(u, w, e) * this.v2CloseRatio(u, w, e) * (p > 0 ? pa / p : 1));
      }
    }
    if (o.held && held) {
      const fx0 = u.heldFx, shots = this.v2HeldShots(u, held.a).slice(0, held.n);
      const base = shots.reduce((s, x) => s + x.v * x.p, 0);
      u.heldFx = Object.assign({}, fx0 || {}, o.held);
      try { v += (this.v2HeldShots(u, held.a).slice(0, held.n).reduce((s, x) => s + x.v * x.p, 0) - base) * H.trigP; } finally { u.heldFx = fx0; }
    }
    return v;
  };
  return (ph * side(c.heads) + (1 - ph) * side(c.tails)) * H.coinAfter * u.v2P.coin.weight;
};

/* ---- lowered scores, a next attack's bonus, uses regained (docs/ai-v2.md, the section of that name); weights AI_BASE.drain ---- */
/* what lowering t's scores with a is worth (ext.onHit.scoreDrain): the expected loss, as the share of what is left of a score whose end drops t × the hit
   points t has left after the action's damage (exp), and as the damage t's attacks lose with the modifier over the rounds left */
Sim.prototype.v2DrainValue = function (u, a, t, D, ctx, exp) {
  const W = u.v2P.drain;
  if (t.team === u.team || !(W.zero > 0 || W.mod > 0)) return 0;
  const fail = (dc, ab) => dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, ab) - dc) / 20)));
  let n = a.type === 'debuff' ? fail(avgDice(a.saveDC), a.ext.saveAbility) : a.useSaves ? fail(avgDice(a.toHit), a.ext.saveAbility) : this.hitChance(u, t, a) * (a.targets || 1);
  if (D.save) n *= fail(D.save.dc, D.save.ab);
  const one = avgDice(D.dice), left = Math.max(0, this.kHp(u, t) - exp);
  let v = 0;
  for (const ab of D.ab) {
    const s = this.kScore(u, t, ab);
    if (s <= 0) continue;
    if (D.zero) v += Math.min(1, n * one / s) * left * W.zero;
    if (W.mod > 0 && ab === this.kAtkAbility(u, t)) v += Math.min(n * one, s) / 2 * (this.kDpr(u, t) * W.hit + this.kSwings(u, t) * W.dmg) * Math.max(0, ctx.rounds - 1) * W.mod;
  }
  return v * u.v2P.w.damage;
};
/* the bonus a hit on t gives u's next attack roll (a known onDamaged nextAttack of t's; the action's own ext.onHit.nextHit), as a share of this action's
   damage: one more swing like these, that much likelier to hit (each point 5%) */
Sim.prototype.v2NextHit = function (u, a, t, exp) {
  let n = a.ext && a.ext.onHit && a.ext.onHit.nextHit ? avgDice(a.ext.onHit.nextHit) : 0;
  if (t.traits && t.traits.onDamaged) for (const tr of this.kTraits(u, t, 'onDamaged'))
    if (this.tOnceFree(t, tr) && !(tr.reaction && (!t.reaction || this.incap(t)))) for (const e of tr.do) if (e.nextAttack && (e.nextAttack.to || 'other') === 'other') n += avgDice(e.nextAttack.n);
  return n * 0.05 * exp * u.v2P.vocab.nextHit;
};
/* what a's ext.refresh would bring back now: each use × a share (drain.refresh) of what the action deals (one that deals none, or Legendary Resistance: its
   average turn), no more uses than rounds left to spend them in; a recharge would have come back by itself with its own chance */
Sim.prototype.v2RefreshValue = function (u, a, ctx) {
  const R = Math.max(0, ctx.rounds - 1);
  let v = 0;
  for (const x of this.refreshUses(u, a.ext.refresh, true)) {
    const worth = Math.max(u.dpr || 0, x.a && x.a.dpr ? avgDice(x.a.dpr) * (x.a.targets || 1) : 0);
    const p = x.a && freqKind(x.a.freq) === 'recharge' ? Math.max(1, Math.round(6 / Math.max(1, x.a.freq.cooldownRounds || 2))) / 6 : 0;
    v += Math.min(x.n, R) * worth * (1 - p);
  }
  return v * u.v2P.drain.refresh;
};

Object.assign(ENG, {});
})(typeof window !== 'undefined' ? window : globalThis);
