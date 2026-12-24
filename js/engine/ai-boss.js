/* TACTICAL ENGINE: the boss tier of AI v2 (file list and how the parts share names: js/engine/base.js).
   Design in docs/ai-v2.md, "Boss tier". */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { avgDice, freqKind, Sim, areaSpec, concSpell } = ENG;

/* ---- the boss tier (docs/ai-v2.md "Boss tier") ---- */
/* the share of its side's damage its standing allies bring (its own side: real numbers); 0 for a boss alone */
Sim.prototype.bossShare = function (u, ctx) {
  const mine = Math.max(1, u.dpr || 0);
  let others = 0;
  for (const o of ctx.myTeam) if (o !== u && !this.incap(o) && o.hp > 0) others += Math.max(0, o.dpr || 0);
  return others / (others + mine);
};
/* what an option costs on top of its pacing, in points: the recharge price (ext.aiPlan's hints are a tax: bossPlan) */
Sim.prototype.bossAdj = function (u, a, ctx) {
  return this.bossRecharge(u, a, ctx);
};
/* a recharge ability used now gives up using it next turn with chance 1 − p: (1 − p) × what a typical use beats the best at-will option by.
   Main-turn actions only: the parser gives a legendary action that costs 2 or 3 a recharge as its way of limiting it, and pricing that too cost the Tyrant 5 points */
Sim.prototype.bossRecharge = function (u, a, ctx) {
  const B = u.v2P.boss;
  if (!B.recharge || a.actionSlot !== 0 || freqKind(a.freq) !== 'recharge') return 0;
  ctx.bossRc = ctx.bossRc || new Map();
  if (ctx.bossRc.has(a.id)) return ctx.bossRc.get(a.id);
  const foes = ctx.foes.filter(e => e.hp > 0), W = u.v2P.w, sp = areaSpec(a);
  let price = 0;
  if (foes.length) {
    const p = Math.max(1, Math.round(6 / Math.max(1, a.freq.cooldownRounds || 2))) / 6;
    const k = sp ? Math.max(1, Math.round(B.rechargeCatch * foes.length)) : Math.min(a.targets || 1, foes.length);
    const full = foes.map(t => this.v2Value(u, a, t, ctx).val).sort((x, y) => y - x);
    const rest = sp ? foes.map(t => this.v2Value(u, a, t, ctx, true).val).sort((x, y) => y - x).slice(1, k) : full.slice(1, k);
    const typical = Math.max(0, full[0]) + rest.reduce((t, v) => t + Math.max(0, v), 0) * (sp ? W.area : 1);
    let alt = 0;
    for (const b of u.actions) {
      if (b === a || b.actionSlot !== a.actionSlot || freqKind(b.freq) !== 'at will' || (b.type !== 'atk' && b.type !== 'debuff') || !this.usable(u, b) || !this.condOk(u, b)) continue;
      for (const t of foes) alt = Math.max(alt, this.v2Value(u, b, t, ctx).val);
    }
    price = B.recharge * (1 - p) * Math.max(0, typical - alt);
  }
  ctx.bossRc.set(a.id, price);
  return price;
};
/* ext.aiPlan's hints on one action, as a share of its value (added to its pacing tax): open −planOpen on its first turn, save +planSave until bloodied or the round */
Sim.prototype.bossPlan = function (u, a) {
  const P = u.tpl.ext && u.tpl.ext.aiPlan;
  if (!P) return 0;
  const B = u.v2P.boss, nm = String(a.name || '').toLowerCase(), is = s => !!s && nm.indexOf(String(s).toLowerCase()) === 0;
  let d = 0;
  if (is(P.open) && (u.fightTurns || 0) <= 1) d -= B.planOpen;
  for (const s of P.save || []) if (s && is(s.action) && !(s.until === 'bloodied' ? u.hp < u.maxHp / 2 : typeof s.until === 'number' ? this.round >= s.until : false)) d += B.planSave;
  return d;
};
/* ext.aiPlan.target: foes of that kind (read through k*) are worth planTarget points more */
Sim.prototype.bossPlanTarget = function (u, t) {
  const P = u.tpl.ext && u.tpl.ext.aiPlan, kind = P && P.target;
  if (!kind || t.team === u.team) return 0;
  const r = this.kReach(u, t), melee = r === null ? this.hasMelee(t) && !this.backLine(t) : r <= 10;
  const hit = kind === 'caster' ? this.kCaster(u, t) : kind === 'healer' ? this.kHeals(u, t) : kind === 'melee' ? melee : kind === 'ranged' ? !melee : kind === 'wounded' ? this.kFrac(u, t) < 0.5 : false;
  return hit ? u.v2P.boss.planTarget : 0;
};
/* the enemies that still take a turn before u's next one: after `after`'s turn (a legendary action), or from the top of the round (a lair action) */
Sim.prototype.bossBefore = function (u, after) {
  const ord = this.order || [], out = new Set();
  const i = after ? ord.indexOf(after) : (this.lairIdx || 0) - 1;      // a lair action comes on initiative 20: those after that point (lairIdx)
  for (let k = 1; k <= ord.length; k++) { const o = ord[(i + k + ord.length) % ord.length]; if (o === u) break; if (o.team !== u.team && this.alive(o) && o.onBoard) out.add(o); }
  return out;
};
/* the legendary windows still to come before u's next turn after `after`'s: every other creature that takes a turn (allies too: the rule is
   "after another creature's turn"), as the round loop skips them (the dead, foes off the board) */
Sim.prototype.bossWindows = function (u, after) {
  const ord = this.order || [], i = ord.indexOf(after);
  let n = 0;
  for (let k = 1; k <= ord.length; k++) { const o = ord[(i + k + ord.length) % ord.length]; if (o === u) break; if (!o.dead && (o.team !== 'foes' || o.onBoard)) n++; }
  return n;
};
/* the uses of one slot's actions (2 legendary, 3 lair) from where it stands: v2 aims and values each one; maxCost limits legendary costs.
   Off its own turn a one-round effect from it ends when its next turn starts, so it only holds back the foes that act before then (before) */
/* the plan for a legendary action that moves first (ext.legMove, ft): where to stand and whom to hit within that walk, the classic planner's budget;
   the walk is the planner's path (legendary() takes it before the action). A move that can end next to nobody is no plan. */
Sim.prototype.legMovePlan = function (u, a, ctx) {
  if (!this.usable(u, a) || !this.condOk(u, a)) return null;
  if (a.ext.legTeleport && ctx) return this.legTelePlan(u, a, ctx);
  const p = this.plan(u, a, a.ext.legMove);
  if (!p || !p.targets.length) return null;
  p.castL = 0;
  return p;
};
/* a legendary teleport, then the attack (ext.legTeleport: Arcane Prowl; docs/ai-v2.md "The last of the SRD", 4): every square it can see within the feet
   where its body fits × every foe the attack reaches from there; the best of the foe's bare value less what the square's danger adds over where it
   stands (× w.risk). Staying put is a square too */
Sim.prototype.legTelePlan = function (u, a, ctx) {
  const R = Math.round(a.ext.legMove / 5), taken = this.takenFor(u), reach = Math.max(5, a._range || 5), here = ctx.danger.at(u.x, u.y), W = u.v2P.w;
  const foes = ctx.foes.filter(e => e.hp > 0 && e.onBoard && !e.dead), val = new Map();
  if (!foes.length) return null;
  const mn = this._mn; this._mn = u.n || 1;
  let best = null;
  try {
    for (let y = Math.max(0, u.y - R); y <= Math.min(this.H - 1, u.y + R); y++) for (let x = Math.max(0, u.x - R); x <= Math.min(this.W - 1, u.x + R); x++) {
      const home = x === u.x && y === u.y;
      if (!home && (taken[x + y * this.W] || (u.n > 1 ? !this.fits(u, x, y) : this.isWall(x, y)) || !this.sightXY(u, u.x, u.y, u.n || 1, u.alt || 0, x, y, u.n || 1, 0))) continue;
      const risk = (ctx.danger.at(x, y) - here) * W.risk;
      for (const t of foes) {
        if (this.distXY(x, y, t) > reach) continue;
        if (!val.has(t)) val.set(t, this.v2Value(u, a, t, ctx, true).val);
        const s = val.get(t) - risk;
        if (!best || s > best.s) best = { s, x, y, t };
      }
    }
  } finally { this._mn = mn; }
  if (!best) return null;
  return { targets: [best.t], dest: best.x === u.x && best.y === u.y ? null : { x: best.x, y: best.y }, path: [], castL: 0, why: '' };
};
/* where a reaction's teleport lands (ext.reactHop: Whirlwind of Sand; docs/ai-v2.md "The last of the SRD", 4): every square it can see within the feet,
   its danger less where it stands (× w.risk), plus the condition on each foe it would see within the reach of the landing (effectValue × srd.hopBlind).
   Returns the square and v, what it gains over staying (0 when it stays) */
Sim.prototype.reactHopPick = function (u, x) {
  const H = x.ext.reactHop, ctx = this.v2Ctx(u, 0), W = u.v2P.w, R = Math.round(H.ft / 5), taken = this.takenFor(u), n = u.n || 1;
  const foes = ctx.foes.filter(e => e.hp > 0 && e.onBoard && !e.dead), fx = new Map();
  const gain = (sx, sy) => {
    let v = -ctx.danger.at(sx, sy) * W.risk;
    if (H.cond) for (const o of foes) {
      if (this.distXY(sx, sy, o) > H.cond.within || !this.sightXY(u, sx, sy, n, 0, o.x, o.y, o.n || 1, o.alt || 0)) continue;
      if (!fx.has(o)) fx.set(o, this.effectValue({ condition: H.cond.condition, duration: '1 round' }, o, true, u) * u.v2P.srd.hopBlind);
      v += fx.get(o);
    }
    return v;
  };
  const mn = this._mn; this._mn = n;
  try {
    const stay = gain(u.x, u.y);
    let best = { x: u.x, y: u.y, v: 0 };
    for (let y = Math.max(0, u.y - R); y <= Math.min(this.H - 1, u.y + R); y++) for (let x2 = Math.max(0, u.x - R); x2 <= Math.min(this.W - 1, u.x + R); x2++) {
      if ((x2 === u.x && y === u.y) || taken[x2 + y * this.W] || (n > 1 ? !this.fits(u, x2, y) : this.isWall(x2, y)) || !this.sightXY(u, u.x, u.y, n, u.alt || 0, x2, y, n, 0)) continue;
      const v = gain(x2, y) - stay;
      if (v > best.v) best = { x: x2, y, v };
    }
    if (!best.v && H.cond) best.v = Math.max(0, stay + ctx.danger.at(u.x, u.y) * W.risk);      // staying blinds who is next to it already
    return best;
  } finally { this._mn = mn; }
};
Sim.prototype.bossOptions = function (u, slot, maxCost, before) {
  const ctx = this.v2Ctx(u, 0), out = [];
  for (const a of u.actions) {
    if (a.actionSlot !== slot) continue;
    const c = slot === 2 ? (a.ext && a.ext.legendaryCost) || 1 : 1;
    if (c > maxCost || !this.usable(u, a) || !this.condOk(u, a)) continue;
    if (a.ext && a.ext.teleport) { const h = slot === 2 ? this.bossHop(u, a, before, ctx) : null; if (h && h.v > 0) out.push(Object.assign(h, { c })); continue; }   // a hop between turns (docs/custom-mechanics.md D5)
    const p = a.ext && a.ext.legMove && !a.ext.legAfter && slot === 2 ? this.legMovePlan(u, a, ctx) : this.v2Aim(u, a);      // a legendary move: the walk first, then the attack (docs/ai-v2.md "Phase 8", 5)
    if (!p || !p.targets[0]) continue;
    let v = this.v2AimValue(u, a, p, ctx);
    if (a.ext && a.ext.legAfter && slot === 2) {        // then its own move (Cloaked Flight: "and it can fly up to half its Fly Speed"): where it is safest, as a legendary walk
      const h = this.bossHop(u, { ext: { teleport: a.ext.legMove, walk: !a.ext.legTeleport } }, before, ctx);
      if (h && h.v > 0) { v += h.v; p.after = h.p; }
    }
    if (before && a.type === 'debuff' && a.buff && a.buff.duration === '1 round') { const foes = p.targets.filter(t => t.team !== u.team); if (foes.length) v *= foes.filter(t => before.has(t)).length / foes.length; }
    v = v * (1 - this.bossPlan(u, a)) + (p.targets[0].team !== u.team ? this.bossPlanTarget(u, p.targets[0]) : 0) - this.bossAdj(u, a, ctx);
    if (a.ext && a.ext.castOf && concSpell(a) && u.concentrating) v -= u.v2P.w.concSwap * this.v2Holding(u, ctx);      // a spell cast out of turn lets go of the one it holds (castAnyActs)
    if (v > 0) out.push({ a, p, v, c });
  }
  return out;
};
/* a legendary hop (ext.teleport; docs/ai-v2.md "Sevrin Vauquelin"): the incoming damage at its square less the best square it can land on (in reach, free,
   in sight), × the share of the foes who act before its next turn × its safety (w.risk) × rolls.hop */
Sim.prototype.bossHop = function (u, a, before, ctx) {
  const foes = ctx.foes.filter(e => e.hp > 0);
  if (!foes.length) return null;
  const share = before ? foes.filter(e => before.has(e)).length / foes.length : 1, leave = this.v2LeaveValue(u, a, ctx);    // + a departure burst (Deathly Teleport)
  if (!share && !(leave > 0)) return null;
  const here = ctx.danger.at(u.x, u.y), R = Math.round(a.ext.teleport / 5), taken = this.takenFor(u);
  let best = null;
  // a walk that provokes (ext.walk; docs/ai-v2.md "Rules backlog, group 2", 2): the squares its walk reaches, each with the opportunity attacks on the way (× w.oa)
  if (a.ext.walk) {
    const rm = this.reachMap(u, a.ext.teleport), Wd = this.W, Woa = u.v2P.w.oa;
    for (let i = 0; i < rm.dist.length; i++) {
      if (!(rm.dist[i] > 0) || taken[i]) continue;
      const x = i % Wd, y = (i / Wd) | 0, path = this.pathTo(rm, x, y), d = ctx.danger.at(x, y) + ctx.danger.oa(path) * Woa;
      if (!best || d < best.d) best = { x, y, d, path };
    }
    if (!best) return null;
    const v = Math.max(0, Math.min(here, Math.max(1, u.hp)) - best.d) * share * u.v2P.w.risk * u.v2P.rolls.hop;
    return { a, p: { targets: [u], dest: { x: best.x, y: best.y }, path: best.path }, v };
  }
  for (let y = Math.max(0, u.y - R); y <= Math.min(this.H - 1, u.y + R); y++) for (let x = Math.max(0, u.x - R); x <= Math.min(this.W - 1, u.x + R); x++) {
    if ((x === u.x && y === u.y) || taken[x + y * this.W] || (u.n > 1 ? !this.fits(u, x, y) : this.isWall(x, y)) || !this.losB(u.x, u.y, u.n, x, y, u.n)) continue;
    const d = ctx.danger.at(x, y);
    if (!best || d < best.d) best = { x, y, d };
  }
  if (!best) return null;
  const v = Math.max(0, Math.min(here, Math.max(1, u.hp)) - best.d) * share * u.v2P.w.risk * u.v2P.rolls.hop + leave;
  return { a, p: { targets: [u], dest: { x: best.x, y: best.y } }, v };
};
/* what its off-turn kit does from an end square (docs/ai-v2.md "Boss kit self-care", step 4): (x, y) → points, or null when it has nothing.
   Auras (slots 5, 6: they strike at the end of its turn) × kitAura; legendary actions (its uses a round, spent greedily on the best value per
   point from there, a recharge one once) and a lair action (one a round) × kitLeg. Each option's value per foe is v2Value (bare) from now; an
   emanation counts every foe it reaches from the square (the first in full, the rest × w.area), an aura its `targets` best, anything else the
   best foe in its range (an area set down there with the foes within its size of that one × w.area). The foes are taken where they stand:
   an estimate, not lookahead */
Sim.prototype.bossKit = function (u, ctx) {
  const B = u.v2P.boss, W = u.v2P.w;
  const foes = ctx.foes.filter(e => e.hp > 0 && e.onBoard && !e.dead);
  if (!foes.length) return null;
  const leg = [], lair = [], aura = [];
  for (const a of u.actions) {
    const s = a.actionSlot;
    const kind = s === 2 && B.kitLeg && u.legendaryMax > 0 ? leg : s === 3 && B.kitLeg && this.lairOn ? lair : (s === 5 || s === 6) && B.kitAura && (a.type === 'atk' || a.type === 'debuff') ? aura : null;
    if (!kind || (a.ext && a.ext.teleport) || !(a.type === 'atk' || a.type === 'debuff') || !this.usable(u, a) || !this.condOk(u, a)) continue;
    const sp = kind === aura ? null : areaSpec(a), vals = [];
    for (const t of foes) { const v = this.v2Value(u, a, t, ctx, true).val; if (v > 0) vals.push({ t, v }); }
    if (!vals.length) continue;
    vals.sort((p, q) => q.v - p.v);
    // an area set down in its range (a sphere, a cone, a line): the foes around its pick come with it (× w.area), wherever it stands in range
    if (sp && sp.shape !== 'emanation') for (const e of vals) e.v += vals.reduce((s, o) => s + (o !== e && this.dist(o.t, e.t) <= sp.size ? o.v * W.area : 0), 0);
    kind.push({ a, vals, R: kind === aura ? Math.max(5, a._range || 10) : sp && sp.shape === 'emanation' ? sp.size : Math.max(5, a._range || 5),
                all: kind !== aura && !!sp && sp.shape === 'emanation', n: kind === aura ? (a.useSaves || a.type === 'debuff' ? (a.targets || 1) : 1) : 1,
                c: s === 2 ? (a.ext && a.ext.legendaryCost) || 1 : 1, once: freqKind(a.freq) !== 'at will' });
  }
  if (!leg.length && !lair.length && !aura.length) return null;
  const valAt = (o, x, y) => {
    let v = 0, k = 0;
    for (const e of o.vals) {
      if (this.distXY(x, y, e.t) > o.R) continue;
      if (o.all) { v += k ? e.v * W.area : e.v; k++; continue; }
      v += e.v; if (++k >= o.n) break;
    }
    return v;
  };
  const cache = new Map();
  return (x, y) => {
    const key = x + y * this.W;
    let v = cache.get(key);
    if (v !== undefined) return v;
    v = 0;
    for (const o of aura) v += valAt(o, x, y) * B.kitAura;
    if (leg.length) {
      const opts = leg.map(o => ({ o, v: valAt(o, x, y) })).filter(p => p.v > 0).sort((p, q) => q.v / q.o.c - p.v / p.o.c);
      let pts = u.legendaryMax, got = 0;
      for (const p of opts) { while (pts >= p.o.c) { got += p.v; pts -= p.o.c; if (p.o.once) break; } if (pts <= 0) break; }
      v += got * B.kitLeg;
    }
    if (lair.length) { let top = 0; for (const o of lair) top = Math.max(top, valAt(o, x, y)); v += top * B.kitLeg; }
    cache.set(key, v);
    return v;
  };
};
/* a lair action: the best one by value (a lair action unused is lost) */
Sim.prototype.bossLair = function (u) {
  let best = null;
  for (const o of this.bossOptions(u, 3, 1, this.bossBefore(u, null))) if (!best || o.v > best.v) best = o;
  return best;
};
/* legendary actions, which and when: each one it can pay for = its value + what the points left are worth later; waiting = the points kept.
   keep(L, K) = min(L, K) × its running value per point × legKeep, K = the windows before its own turn (this one included: any other creature's turn) */
Sim.prototype.bossLegendary = function (u, after) {
  const B = u.v2P.boss, L = u.legendaryLeft, before = this.bossBefore(u, after), K = 1 + this.bossWindows(u, after);
  const opts = this.bossOptions(u, 2, L, before);
  const top = opts.reduce((m, o) => Math.max(m, o.v / o.c), 0);
  if (top > 0) u.legPer = u.legPer ? u.legPer + (top - u.legPer) * B.legRate : top;
  const keep = (l, k) => Math.min(l, Math.max(0, k)) * (u.legPer || 0) * B.legKeep;
  const wait = keep(L, K - 1);
  let best = null;
  for (const o of opts) { const s = o.v + keep(L - o.c, K - 1); if (!best || s > best.s) best = Object.assign(o, { s }); }
  if (!best || best.s <= wait) {
    if (best && this.record && u.legSaid !== this.round) { u.legSaid = this.round; this.ev('intent', `${u.name} holds its legendary actions for a better moment`, { uid: u.uid }); }
    return null;
  }
  return best;
};
/* Legendary Resistance, weighed (bossLR): what failing costs (turns lost to the condition, damage it avoids, being dropped) against what one more use is worth later.
   A condition's cost: lrCond × the rounds it lasts (one round 1; repeat the save: 1 ÷ its chance to pass, at most lrTurns; longer lrTurns) × a turn of its own */
Sim.prototype.bossEffect = function (t, cond, dur, dc, ab) {
  const B = t.v2P.boss;
  if (!cond) return 0;
  const sev = B.lrCond[cond] !== undefined ? B.lrCond[cond] : B.lrCond.other;
  let turns = 1;
  if (dur === 'repeat the save each round') {
    let pass = Math.min(0.95, Math.max(0.05, (21 + this.saveBonusFor(t, ab) - dc) / 20));
    if (this.saveAdvantage(t, this._saveMagic || this._saveA)) pass = 1 - (1 - pass) * (1 - pass);     // its own sheet: Magic Resistance on the repeat saves
    turns = Math.min(B.lrTurns, 1 / pass);
  }
  else if (dur && dur !== '1 round' && !/^until/.test(dur)) turns = B.lrTurns;
  return sev * turns * this.bossTurnWorth(t);
};
Sim.prototype.bossTurnWorth = function (t) {
  return Math.max(4, t.dpr || 0) * (1 + t.v2P.boss.lrLeg * (t.hasLegendary ? t.legendaryMax : 0));
};
/* the effect a save is against: its condition and duration (this._saveA, the action being resolved) */
Sim.prototype.bossEffectOf = function (t, dc, ab) {
  const a = this._saveA, b = a && (a.type === 'debuff' ? a.buff : a.riderEffect && a.riderEffect.buff);
  return this.bossEffect(t, this._saveCond || (b && b.condition), b && b.duration, dc, ab);
};
/* what t's running concentration is worth to it now (v2Holding on its own context), read off its turn: distXY measures from the acting
   creature's footprint (this._mn), so t's is put in while it is read */
Sim.prototype.bossHeld = function (t) {
  const mn = this._mn;
  this._mn = t.n || 1;
  try { return this.v2Holding(t, this.v2Ctx(t, 0)); } finally { this._mn = mn; }
};
/* a failed concentration save that matters (docs/ai-v2.md "Rules backlog", 1): t has a reroll that waits for one (Luck, Indomitable, Heroic
   Inspiration, Living Legend, Stroke of Luck, Legendary Resistance on the rule path) and the spell it holds is worth react.concStake of its turns */
Sim.prototype.concStake = function (t) {
  const R = t.v2P && t.v2P.react;
  if (!R || !(R.concStake > 0) || !t.concentrating) return false;
  const has = (t.luckMax && (t.uses.get('__luck') || 0) > 0) || t.indomitable || t.heroicW || t.strokeLuck || (t.legResMax && t.v2P.boss.legRes !== 'weigh') || t.buffs.some(b => b.saveReroll);
  return !!has && this.bossHeld(t) >= R.concStake * this.bossTurnWorth(t);
};
Sim.prototype.bossLR = function (t, dc, ab, failDmg, seenBefore, conc) {
  const B = t.v2P.boss, worth = this.bossTurnWorth(t);
  const foes = this.enemiesOf(t).filter(e => e.onBoard && this.alive(e));
  const incoming = Math.max(1, foes.reduce((s, e) => s + (this.kDpr(t, e) || 0), 0)), ratio = worth / incoming;
  const saved = failDmg * (this._saveHalf ? 0.5 : 1);
  // a concentration save: the loss is the spell it holds, as its own turn prices keeping it (v2Holding; step 10), × lrConc
  const loss = conc ? (t.concentrating && B.lrConc ? this.bossHeld(t) * B.lrConc : 0)
    : this.bossEffectOf(t, dc, ab) + saved * B.lrDmg * ratio + (failDmg >= t.hp ? B.lrDrop * t.hp * ratio : 0);
  // the price: the worst it has been shown before this save (open: also what the party carries), at least lrFloor of its own turns, × lrSpare^(uses left − 1).
  // The floor is discounted too: kept for control that never comes, a use is wasted (an undiscounted floor cost the boss 7 points on Zaki's boss day in learn)
  let shown = Math.max(seenBefore || 0, B.lrFloor * worth);
  if (this.kModeFor(t) === 'open') for (const e of foes) for (const x of e.actions) {
    const b = x.type === 'debuff' ? x.buff : x.riderEffect && x.riderEffect.buff;
    if (b && b.condition && B.lrCond[b.condition] !== undefined)
      shown = Math.max(shown, this.bossEffect(t, b.condition, b.duration, Number(avgDice(x.type === 'debuff' ? x.saveDC : x.riderEffect.dc)) || 10, x.ext && (x.ext.saveAbility || x.ext.riderSave)));
  }
  const n = t.uses.get('__legres') || 0;
  // a use kept is only worth something if the fight lasts: × min(1, its rounds left (HP ÷ the party's DPR) ÷ lrHorizon)
  const life = B.lrHorizon ? Math.min(1, t.hp / incoming / B.lrHorizon) : 1;
  return loss >= B.lrKeep * shown * Math.pow(B.lrSpare, Math.max(0, n - 1)) * life;
};

})(typeof window !== 'undefined' ? window : globalThis);
