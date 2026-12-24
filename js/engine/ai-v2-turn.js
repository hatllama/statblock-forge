/* TACTICAL ENGINE: the AI v2 turn (file list and how the parts share names: js/engine/base.js).
   v2TurnInner (squares × options), intent lines (v2Words), re-aiming after the move (v2Aim, v2Act), bonus actions,
   Reckless Attack, Action Surge. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { avgDice, sizeIdx, DANGER_CONDS, smiteOf, Sim, areaSpec, isHideAction, isReckless, castCopy, concSpell, isAttackAction, needsSight, obscures } = ENG;
// the conditions a foeEnters trait can put on a walker that end its walk (core.js tEnter)
const WALK_ENDS = ['restrained', 'paralyzed', 'stunned', 'incapacitated', 'unconscious', 'petrified'];

/* ---- the turn: every square it could end on × every way to spend it ---- */
Sim.prototype.v2Turn = function (u, speed, bonusSpent, onlyAct) {
  const prevF = this._flyer; this._flyer = u.fly && this.airborne(u) ? u : null;
  try {
    let tp = u.under ? null : this.v2TurnInner(u, speed, bonusSpent, onlyAct);
    if (u.burrow && !onlyAct && u.v2P.w.dig > 0) tp = this.v2DigTurn(u, tp, bonusSpent);     // the same turn under the board (docs/ai-v2.md "Burrowing")
    // a bonus action that moves it (Leap, a bonus Dash; docs/ai-v2.md "The rest of the SRD"): the turn weighed again with the bonus action spent on the
    // farther move, when the plain turn has nothing to act on (w.bonusMove; its price, the bonus action, w.bonusMoveCost)
    // An action that waits on the bonus move's own action having been used ("three Slam attacks if it used Hasten this turn": the trait word
    // `used`) is weighed with that action counted as used (docs/ai-v2.md "Monsters that do weirder things", 1), even when the plain turn can act
    const gate = u.usedGates && u.bonusMoveAct ? u.bonusMoveAct.toLowerCase() : null;
    const gated = gate && u.usedGates.indexOf(gate) >= 0;
    if (u.bonusMove && !onlyAct && !bonusSpent && speed > 0 && !u.under && u.v2P.w.bonusMove > 0 && (!tp || tp.mode !== 'act' || gated) && this.bonusMoveOk(u)) {
      const was = gated ? u.usedAt[gate] : undefined;
      if (gated) u.usedAt[gate] = this.turnSeq;
      let tb;
      try { tb = this.v2TurnInner(u, speed + (u.bonusMove === 'speed' ? speed : u.bonusMove), true, false); } finally { if (gated) u.usedAt[gate] = was; }
      if (tb && tb.mode === 'act' && (!tp || tb.score - u.v2P.w.bonusMoveCost > tp.score)) { tb.bonusMove = true; tp = tb; }
    }
    // the same for any other bonus action on itself that an action waits on ("…if it used its Battle Roar this turn"): the turn weighed with it taken
    // first, for its own worth (v2SelfValue less its pacing) less the bonus action's price (w.bonusMoveCost); turn() takes it before the action (tp.preBonus)
    if (u.usedGates && !onlyAct && !bonusSpent && !u.under) for (const g of u.usedGates) {
      if (g === gate) continue;
      const x = u.actions.find(a => a.actionSlot === 1 && String(a.name).toLowerCase() === g);
      if (!x || (x.target !== 'self' && x._range !== 0) || !this.usable(u, x) || !this.condOk(u, x)) continue;
      const was = u.usedAt[g];
      u.usedAt[g] = this.turnSeq;
      let tg;
      try { tg = this.v2TurnInner(u, speed, true, false); } finally { u.usedAt[g] = was; }
      if (!tg || tg.mode !== 'act') continue;
      const own = this.v2SelfValue(u, x, this.v2Ctx(u, speed)), sc = tg.score + own - this.v2PaceCost(u, x, own) - u.v2P.w.bonusMoveCost;
      if (!tp || sc > tp.score) { tg.preBonus = x; tg.score = sc; tp = tg; }
    }
    // the bonus-action Leap (docs/ai-v2.md "Burning and jumps"): the turn weighed again with one jump in its move (u._jump: jumpReach), taken when its path
    // holds the jump and it beats the plain turn by the bonus action's price (w.bonusMoveCost)
    if (u.jump && u.jump.bonus && !onlyAct && !bonusSpent && speed >= u.jump.cost && !u.under && !u.fly && u.v2P.w.bonusMove > 0) {
      let tj = null;
      u._jump = true;
      try { tj = this.v2TurnInner(u, speed, true, false); } finally { u._jump = false; }
      if (tj && tj.path && tj.path.some(s => s.jump) && (!tp || tj.score - u.v2P.w.bonusMoveCost > tp.score)) { tj.leap = true; tp = tj; }
    }
    return !onlyAct && speed > 0 && this.anyGrapple && u.v2P.man.letGo > 0 && this.dragHalves(u) ? this.v2LetGo(u, tp, bonusSpent) : tp;
  } finally { this._flyer = prevF; }
};
/* Burrowing (docs/ai-v2.md "Burrowing"): the turn weighed again with its move under the board (u._dig: digMap's squares, no opportunity attack or
   hazard on the way; it comes up to act, or stays under where nothing reaches it). Underground it has only this turn; on the ground the better of the two */
Sim.prototype.v2DigTurn = function (u, tp, bonusSpent) {
  const ds = this.digSpeed(u);
  if (!u.under && (ds <= 0 || u.alt > 0)) return tp;          // (a flyer digs from the ground)
  const was = u.onBoard;
  let dt = null;
  u._dig = true; u.onBoard = true;
  try { dt = this.v2TurnInner(u, ds, bonusSpent, false); } finally { u._dig = false; u.onBoard = was; }
  if (dt) dt.dig = true;
  if (u.under) return dt;
  return dt && (!tp || dt.score > tp.score) ? dt : tp;
};
/* a grappler drags at half speed (Phase 11): it may let go (no action) when the turn at full speed beats the turn it has by more than holding is worth */
Sim.prototype.v2LetGo = function (u, tp, bonusSpent) {
  const held = this.dragging(u), keep = held.map(t => [t, t.grappleInfo]);
  let free = null, holdV = 0;
  try {
    for (const t of held) { t.grappledBy = null; t.grappleInfo = null; }
    const ctx = this.v2Ctx(u, this.speedOf(u));
    for (const [t, gi] of keep) holdV += this.v2GrappleValue(u, t, ctx, { dc: gi.escapeDC, restrains: gi.restrains });
    free = this.v2TurnInner(u, this.speedOf(u), bonusSpent, false);
  } finally { for (const [t, gi] of keep) { t.grappledBy = u.uid; t.grappleInfo = gi; } }
  if (free && (!tp || free.score - holdV * u.v2P.man.letGo > tp.score)) { free.letGo = held; return free; }
  return tp;
};
/* the turn's options are read with every long-range attack at its normal range; the square's band is a ratio on the whole option (farRatio;
   docs/ai-v2.md "Long range and the next turn's attack") */
Sim.prototype.v2TurnInner = function (u, speed, bonusSpent, onlyAct) {
  return this.nearRead(() => this.v2TurnRead(u, speed, bonusSpent, onlyAct));
};
Sim.prototype.v2TurnRead = function (u, speed, bonusSpent, onlyAct) {
  const ctx = this.v2Ctx(u, speed);
  if (!ctx.foes.length && !(ctx.under.length && !onlyAct && u.v2P.react.readyUnder > 0)) return null;      // (foes under the ground: it may still ready a swing)
  const dig = !!u._dig;      // its move is under the board (v2DigTurn; docs/ai-v2.md "Burrowing")
  if (u.reviver && this.record && !onlyAct) { const res = this.v2Reserve(u); if (res && u.saidKeep !== res.t.uid) { u.saidKeep = res.t.uid; this.ev('intent', `${u.name} keeps a slot for ${res.t.name}'s Revivify`, { uid: u.uid }); } }
  const W = u.v2P.w, Wd = this.W, post = ctx.posture, caster = this.backLine(u), spells = !!u.hasSpells;
  const hpFrac = Math.max(0, u.hp / u.maxHp), meleeSelf = this.hasMelee(u) && !caster;
  let safety = (meleeSelf ? W.risk : W.riskRanged * (caster ? W.casterRisk : 1)) * (1 + W.hurt * (1 - hpFrac)), offMult = 1;
  if (post.kind === 'retreat') { safety *= W.retreatSafety; if (!post.kite) offMult = W.retreatOffense; }
  // a creature worth more per hit point than its side's mean guards its own more (docs/ai-v2.md "AI backlog" 1)
  const wRisk = u.isPC ? W.worthRiskPC : W.worthRisk;
  if (wRisk) safety *= this.v2WorthOf(u, u, wRisk);
  // a boss alone (docs/ai-v2.md "Boss tier"): self-care only pays while someone else holds the line
  const B = u.v2P.boss, share = B.solo !== 1 || B.soloOa !== 1 ? this.bossShare(u, ctx) : 1;
  if (B.solo !== 1) safety *= B.solo + (1 - B.solo) * share;
  const Woa = B.soloOa !== 1 ? W.oa * (B.soloOa + (1 - B.soloOa) * share) : W.oa;
  // what an opportunity attack costs: its damage, and the chance it drops it (docs/ai-v2.md)
  let ownWorth = null;
  const dropCost = d => { const p = this.v2DropChance(u, d); if (!p) return 0; if (ownWorth === null) ownWorth = this.v2OwnWorth(u, ctx); return p * ownWorth; };
  const zHere = (x, y) => this.T.anyH ? this.T.h[x + y * this.W] : 0;
  // it can't lose more than it has: past that, more incoming damage only means going down (a bit worse than its HP)
  const hpCap = Math.max(1, u.hp) * W.downCap;
  const threat = (x, y) => Math.min(ctx.danger.at(x, y), hpCap);
  // painted hazards on the way (docs/ai-v2.md "Map features"): beside the opportunity attacks; a teleport's landing square is one step
  const hzOn = !!ctx.danger.hzOn, hzPath = hzOn && !u._dig, hzLand =(x, y) => hzOn ? ctx.danger.haz([{ x, y }]) * safety : 0;
  const aiPlan = u.tpl.ext && u.tpl.ext.aiPlan, planT = aiPlan && aiPlan.target ? t => this.bossPlanTarget(u, t) : null;
  const postBonus = t => (post.t !== t ? 0 : this.v2PostPick(u, post) * (post.kind === 'protect' ? 1 + W.protect * this.kDpr(u, t) / 5 : post.kind === 'finish' ? 1 + W.finishBoost : 1)) + (planT ? planT(t) : 0);
  // what it's concentrating on: a new concentration spell gives it up, and every hit taken risks it
  const holding = spells ? this.v2Holding(u, ctx) : 0;

  // interposing (C5): a foe's known guards (attacker side); its own guard trait (where it stands)
  const guardsOn = !!(u.v2P.vocab.guard && this.tNear && this.tNear.allyDamaged && this.tNear.allyDamaged.some(g => g.team !== u.team));
  const gSpots = u.v2P.vocab.guardPos && u.traits && u.traits.allyDamaged ? this.v2GuardSpots(u, ctx) : null;
  const guardAt = gSpots && gSpots.length ? (x, y) => { let v = 0; for (const s of gSpots) if (s.v > v && this.distXY(x, y, s.o) <= s.R) v = s.v; return v; } : null;
  // a passive AC bonus behind a condition (Formation, G): the hits the AC it gains or loses at a square turns away (danger × Δac / 20 / react.hitP, at most the danger)
  const acNow = u.v2P.vocab.acPos && u.traits && u.traits.passive ? this.tPassiveAc(u) : null, acC = new Map();
  const acAt = acNow === null ? null : (x, y, th) => {
    const k = x + y * Wd;
    let d = acC.get(k);
    if (d === undefined) { const ox = u.x, oy = u.y; u.x = x; u.y = y; try { d = this.tPassiveAc(u) - acNow; } finally { u.x = ox; u.y = oy; } acC.set(k, d); }
    return d ? Math.max(-th, Math.min(th, th * d / 20 / u.v2P.react.hitP)) * safety * u.v2P.vocab.acPos : 0;
  };
  // auras (C2): what its attack rolls get where it would stand (any holder it knows of), and, holding one that helps its allies, the squares that keep them in it
  const ownRoll = u.v2P.vocab.dist && u.traits && u.traits.beforeAction ? this.v2OwnRoll(u) : null;     // its own advantage behind a distance word (C10)
  const rollOn = !!(u.v2P.vocab.roll && ((this.tNear && this.tNear.nearAttack) || ownRoll)), rollC = new Map(), ratioC = new Map();
  const rollAt = rollOn ? (x, y) => { const k = x + y * Wd; let r = rollC.get(k); if (r === undefined) { r = this.v2RollAt(u, x, y, ownRoll); rollC.set(k, r); } return r; } : null;
  const hitRatio = (pl, t, m) => {
    const k = pl.act.id + '|' + pl.castL + '|' + t.uid + '|' + (m.adv ? 1 : 0) + (m.dis ? 1 : 0) + m.bonus;
    let r = ratioC.get(k);
    if (r === undefined) { r = 1 + (this.hitChance(u, t, pl.act, m) / Math.max(0.05, this.hitChance(u, t, pl.act)) - 1) * u.v2P.vocab.roll; ratioC.set(k, r); }
    return r;
  };
  // sight from each square (docs/ai-v2.md "Phase 10"): an attack's hit chance with the Advantage / Disadvantage light and invisibility give
  // there, against the one it has where it stands (t's senses as u's side knows them), × light.sight
  const sightR = this.sightOn(), Lw = u.v2P.light, sqC = new Map(), sqSee = new Map();
  const sightRatio = (pl, t, x, y) => {
    const sk = t.uid + '|' + x + ',' + y;
    let f = sqSee.get(sk);
    if (f === undefined) { f = (this.kSeesAt(u, t, x, y, u.n) ? 0 : 1) + (this.canSee(x, y, t, u, true) ? 0 : 2); sqSee.set(sk, f); }
    const k = pl.act.id + '|' + pl.castL + '|' + t.uid + '|' + f;
    let r = sqC.get(k);
    if (r === undefined) { r = 1 + (this.hitChance(u, t, pl.act, { seen: true, adv: !!(f & 1), dis: !!(f & 2) }) / Math.max(0.05, this.hitChance(u, t, pl.act)) - 1) * Lw.sight; sqC.set(k, r); }
    return r;
  };
  // the attack roll from the square it would attack from (docs/ai-v2.md "Movement review" 1): Prone's 5 ft and the map's cover read there,
  // against the roll where it stands (sight is sightRatio's), × w.posRoll; only where they can differ (terrain on the map, or a prone target)
  const posW = W.posRoll, posC = new Map(), posB = new Map(), posF = new Map(), proneC = new Map(), sunS = !!(u.sunSens && this.sightOn());
  const sqRoll = this.canSqueeze(u);       // a big creature on a map with walls: a gap squeezes it, Disadvantage on its attack rolls from there (docs/ai-v2.md "Squeezing")
  const posOn = t => { if (!posW) return false; if (this.T.any) return true; let p = proneC.get(t); if (p === undefined) { p = this.conds(t).has('Prone'); proneC.set(t, p); } return p; };
  // what of the square the roll reads (the cover to t, within 5 ft of it, a sun-sensitive creature in sunlight): squares that agree share one estimate
  const posKey = (t, x, y) => {
    let P = posF.get(t);
    if (P === undefined) { P = { at: new Map(), blockers: this.crowdOn ? this.crowdBlockers(u, t) : null }; posF.set(t, P); }
    const c = x + y * Wd;
    let f = P.at.get(c);
    if (f === undefined) {
      const ox = u.x, oy = u.y; u.x = x; u.y = y;
      try { f = this.coverAC(u, t, null, P.blockers) * 2 + (this.dist(u, t) <= 5 ? 1 : 0) + (sunS && this.lightOn(x, y, u.n) >= u.sunSens ? 100 : 0) + (sqRoll && this.squeezeAt(u, x, y) ? 1000 : 0); } finally { u.x = ox; u.y = oy; }
      P.at.set(c, f);
    }
    return f;
  };
  // (the estimates are kept per action, slot level and target: posC, then by posKey)
  const posRatio = (pl, t, x, y) => {
    if (x === u.x && y === u.y) return 1;
    if (!pl.posT) pl.posT = new Map();
    let R = pl.posT.get(t);
    if (R === undefined) {
      const kt = pl.act.id + '|' + pl.castL + '|' + t.uid;
      R = posC.get(kt);
      if (R === undefined) { R = new Map(); posC.set(kt, R); }
      pl.posT.set(t, R);
    }
    const k = posKey(t, x, y);
    let r = R.get(k);
    if (r === undefined) {
      const kb = pl.act.id + '|' + pl.castL + '|' + t.uid;
      let b = posB.get(kb);
      if (b === undefined) { b = this.hitChance(u, t, pl.act, { seen: true }); posB.set(kb, b); }
      // (the long-range band read where it stands: farRatio prices the square's own)
      const m = sqRoll ? { seen: true, at: { x, y }, sq: this.squeezeAt(u, x, y) } : { seen: true, at: { x, y } };
      if (pl.near) m.far = this.longDis(u, t, pl.act);
      r = 1 + (this.hitChance(u, t, pl.act, m) / Math.max(0.05, b) - 1) * posW; R.set(k, r);
    }
    return r;
  };
  // long range (docs/ai-v2.md "Long range and the next turn's attack"): an attack's hit chance in the band of the square it is made from (d ft from t:
  // within the normal range or past it) over the band its value was read in (the normal range: nearRead), × the whole option, as sightRatio does
  const farC = new Map();
  const farRatio = (pl, t, d) => {
    const fSq = d > pl.near, fNow = this.longDis(u, t, pl.act);
    if (fSq === fNow) return 1;
    const k = pl.act.id + '|' + pl.castL + '|' + t.uid;
    let r = farC.get(k);
    if (r === undefined) { r = this.hitChance(u, t, pl.act, { far: !fNow }) / Math.max(0.0025, this.hitChance(u, t, pl.act, { far: fNow })); farC.set(k, r); }
    return r;
  };
  // an onHit trait behind distance words (beyond / within: Sweet Spot, "at least 15 feet and no more than 30 feet away"; docs/ai-v2.md "Violana Minuzzi"):
  // the option was read where it stands (tExpected); a square in or out of the band adds or takes off its dice × the chance a swing hits × held.band
  const bandTr0 = u.v2P.held.band > 0 && u.traits && u.traits.onHit ? u.traits.onHit.filter(tr => tr.if.some(c => c && ('beyond' in c || 'within' in c)) && tr.do.some(e => e.extraDamage)) : null;
  const bandTr = bandTr0 && bandTr0.length ? bandTr0 : null;
  const bandC = new Map();
  const bandAt = (pl, t, d) => {
    const k = pl.act.id + '|' + pl.castL + '|' + t.uid;
    let B = bandC.get(k);
    if (B === undefined) {
      B = [];
      const p = this.hitChance(u, t, pl.act), n = Math.max(1, pl.n), km = this.kMult(u, pl.act, t);
      for (const tr of bandTr) {
        if (!this.tOnceFree(u, tr) || !this.tCond(u, tr.if.filter(c => !('beyond' in c) && !('within' in c) && !('nthHit' in c) && !('ownTurn' in c) && !('hitBefore' in c)), { a: pl.act, tgt: t })) continue;
        const lo = tr.if.reduce((m, c) => 'beyond' in c ? Math.max(m, c.beyond) : m, 0), hi = tr.if.reduce((m, c) => 'within' in c ? Math.min(m, c.within) : m, Infinity);
        const pHit = tr.once ? 1 - Math.pow(1 - p, n) : p * n;
        B.push({ lo, hi, v: tr.do.reduce((s, e) => s + (e.extraDamage ? avgDice(e.extraDamage.dice) : 0), 0) * km * pHit });
      }
      B.now = this.dist(u, t);
      bandC.set(k, B);
    }
    const inB = (b, r) => r >= b.lo && r <= b.hi ? 1 : 0;
    let s = 0;
    for (const b of B) s += (inB(b, d) - inB(b, B.now)) * b.v;
    return s * u.v2P.held.band;
  };
  const aSpots = u.v2P.vocab.auraAlly && u.traits && u.traits.nearAttack ? this.v2AuraSpots(u) : null;
  const auraAt = aSpots && aSpots.length ? (x, y) => this.v2AuraAt(u, aSpots, x, y, ctx) : null;
  // every action-slot option, each spell at every slot level worth weighing
  const plans = [];
  for (const a of u.manActs ? u.actions.concat(this.v2ManActs(u)) : u.actions) {      // + grapple, shove, Help, escape (Phase 11)
    if (a.actionSlot !== 0 || (a.ext && a.ext.teleport) || !this.usable(u, a) || !this.condOk(u, a)) continue;
    const pool = this.v2PoolFor(u, a, ctx);
    if (!pool.length) continue;
    const sp = areaSpec(a), self = a.target === 'self' || a._range === 0;
    for (const L of this.v2CastLevels(u, a)) {
      const act = castCopy(a, L);
      // near: a long-range attack's normal range (0 for any other; docs/ai-v2.md "Long range and the next turn's attack"), past which it rolls with Disadvantage
      const pl = { a, act, castL: L, slot: L > 0, pool, range: Math.max(5, a._range || 5), near: act._near && !u.farShot && !act.useSaves ? act._near : 0, self, ally: !self && (a.type === 'heal' || a.type === 'buff'), n: act.targets || 1,
                   still: !!(a.ext && a.ext.req && a.ext.req.some(c => c.notMoved)), tr: u.traits ? this.v2TraitsFor(u, a) : null,
                   area: !!sp, sphere: !!sp && sp.shape === 'sphere', fog: obscures(a), fogC: new Map(), sight: needsSight(a),
                   pace: this.v2Pace(u, a, L), conc: concSpell(a) && u.concentrating && !this.sustaining(u, a) ? W.concSwap * holding : 0,
                   vals: new Map(), bare: null, multi: new Map() };
      for (const t of pool) pl.vals.set(t.uid, pl.tr && t !== u && act.type === 'atk' ? this.v2TraitValue(u, act, t, ctx, pl.tr) : this.v2Value(u, act, t, ctx));   // custom mechanics: swings bought, the coin
      // a known guard beside the target takes a share of the hits (C5): that share is worth what it does to the guard
      if (guardsOn && act.type === 'atk' && !act.useSaves) for (const t of pool) if (t !== u) this.v2GuardAdj(u, act, t, ctx, pl.vals.get(t.uid));
      if (pl.self && !(pl.vals.get(u.uid).val > 0)) continue;
      // a grapple or shove carries the Attack action's other swings (Phase 11): they meet sight and auras from the square like any attack (offAt)
      if (a.man === 'grapple' || a.man === 'shove') { const w = this.manWeapon(u); if (w && (w.targets || 1) > 1) { const ra = Object.assign({}, w, { id: w.id + ':rest', targets: w.targets - 1 }); pl.restPl = { a: ra, act: ra, castL: 0 }; pl.rest = new Map(); for (const t of pool) pl.rest.set(t.uid, this.v2Value(u, ra, t, ctx).val); } }
      if (pl.area && !pl.fog) { pl.bare = new Map(); for (const t of pool) { const r = this.v2Value(u, act, t, ctx, true); pl.bare.set(t.uid, r.val); if (r.feed) (pl.feed = pl.feed || new Map()).set(t.uid, r.feed); } }
      // an area of control: our side's extra hits on the one it catches where they are worth most (docs/ai-v2.md "Scan findings 7, 9 and 10")
      if (pl.bare && act.type === 'debuff' && W.areaExpose) { pl.ex = new Map(); for (const t of pool) { const d = this.v2AreaExpose(u, act, [t], ctx); if (d > 0) pl.ex.set(t.uid, d); } if (!pl.ex.size) pl.ex = null; }
      // several targets with one save (no template): the others near the first
      if (!sp && !pl.ally && (act.useSaves || act.type === 'debuff') && pl.n > 1) for (const t of pool) {
        const ex = pool.filter(o => o !== t && o.hp > 0 && this.dist(o, t) <= ((a.ext && a.ext.pairWithin) || 10)).map(o => act.type === 'debuff' ? this.v2Control(u, act, o, ctx, false, true) : pl.vals.get(o.uid).val)
          .concat(a.ext && a.ext.separate ? Array(pl.n - 1).fill(pl.vals.get(t.uid).val) : [])      // separate uses: the same target again is an option (ext.separate)
          .sort((p, q) => q - p).slice(0, pl.n - 1);
        pl.multi.set(t.uid, ex.reduce((s, v) => s + Math.max(0, v), 0));
      }
      plans.push(pl);
    }
  }
  const wPl = plans.find(pl => pl.a.ext && pl.a.ext.withdraw) || null;      // Cunning Strike: Withdraw, weighed beside the best attack
  // a boss's recharge price and authored hints (docs/ai-v2.md "Boss tier"): added to what the option spends
  if (B.recharge || aiPlan) for (const pl of plans) { const d = this.bossAdj(u, pl.a, ctx), dt = this.bossPlan(u, pl.a); if (d || dt) pl.pace = { base: pl.pace.base + d, tax: pl.pace.tax + dt }; }
  // a burner (docs/ai-v2.md, Legendary Resistance): the cheap effect the plan picked for it is worth what it gives up, the best
  // other option, plus its progress toward emptying LR (the plan already weighed the cost of burning against racing)
  const burn = u.hasSpells ? this.v2Burn(u, ctx) : null, mine = burn && burn.on ? burn.burners.get(u.uid) : null, probe = burn && !burn.on && burn.probers ? burn.probers.get(u.uid) : null;
  if (probe) {
    let give = 0;
    for (const pl of plans) if (pl.a.id !== probe.a.id) for (const t of pl.pool) { const v = pl.vals.get(t.uid).val; give = Math.max(give, v - pl.pace.base - pl.pace.tax * Math.max(0, v) - pl.conc); }
    for (const pl of plans) {
      const cell = pl.a.id === probe.a.id && pl.pool.includes(burn.t) ? pl.vals.get(burn.t.uid) : null;
      if (cell) cell.val = Math.max(cell.val, (give + probe.voi + pl.pace.base + pl.conc) / (1 - Math.min(0.9, pl.pace.tax)));
    }
  }
  if (mine) {
    let give = 0;
    for (const pl of plans) if (pl.a.id !== mine.a.id) for (const t of pl.pool) { const v = pl.vals.get(t.uid).val; give = Math.max(give, v - pl.pace.base - pl.pace.tax * Math.max(0, v) - pl.conc); }
    for (const pl of plans) {
      const cell = pl.a.id === mine.a.id && pl.pool.includes(burn.t) ? pl.vals.get(burn.t.uid) : null;
      if (cell) cell.val = Math.max(cell.val, (give + cell.val + pl.pace.base + pl.conc) / (1 - Math.min(0.9, pl.pace.tax)));
    }
  }
  // plain options first: an area aim is skipped where even its best case can't beat what a square already offers
  plans.sort((p, q) => (p.area && !p.fog ? 1 : 0) - (q.area && !q.fog ? 1 : 0));
  const atk = plans.filter(pl => !pl.self && !pl.ally);
  const boundOf = (pl, t) => {
    if (!pl.bound) { const sp = areaSpec(pl.act); pl.bound = new Map(); pl.reach = sp ? sp.size * 2 : 0; }
    let b = pl.bound.get(t.uid);
    if (b === undefined) {
      b = Math.max(0, pl.vals.get(t.uid).val) + W.zone;
      let ex = pl.ex ? pl.ex.get(t.uid) || 0 : 0;
      for (const o of pl.pool) if (o !== t && o.hp > 0 && this.dist(o, t) <= pl.reach) { b += Math.max(0, pl.bare.get(o.uid)) * W.area; if (pl.ex) ex = Math.max(ex, pl.ex.get(o.uid) || 0); }
      b += ex;
      pl.bound.set(t.uid, b);
    }
    return b;
  };
  const net = (pl, v) => v - pl.pace.base - pl.pace.tax * Math.max(0, v) - pl.conc;
  // bonus options (Flurry, Martial Arts, a slot-1 Action Surge; Healing Word, Spiritual Weapon, Hex…): what it could add
  // from a square. One spell slot a turn: an action that takes a slot only pairs with a bonus option that doesn't.
  const bonusOpts = [];
  if (!bonusSpent) for (const a of u.actions) {
    if (a.actionSlot !== 1 || (a.ext && a.ext.teleport) || isHideAction(a) || smiteOf(a) || !this.usable(u, a) || !this.condOk(u, a)) continue;
    const off = a.type === 'atk' || a.type === 'debuff', self = a.target === 'self' || a._range === 0;
    const ally = !off && !self && (a.type === 'heal' || a.type === 'buff');
    if (!off && !ally && !(self && a._spell)) continue;
    const L = this.v2CastLevels(u, a)[0];
    if (L === undefined) continue;
    const act = castCopy(a, L), b = { a, sight: needsSight(a), slot: L > 0, range: Math.max(5, a._range || 5), n: ally ? act.targets || 1 : 1, pace: this.v2Pace(u, a, L), self, conc: concSpell(a) && u.concentrating && !this.sustaining(u, a) ? W.concSwap * holding : 0 };
    if (self) { if (!this.v2PoolFor(u, act, ctx).length) continue; b.raw = this.v2SelfValue(u, act, ctx); if (!(b.raw > 0)) continue; }
    else { b.vals = this.v2PoolFor(u, act, ctx).map(t => ({ t, v: ally ? this.v2AllyValue(u, act, t, ctx) : this.v2Value(u, act, t, ctx).val })).filter(o => o.v > 0); if (!b.vals.length) continue; }
    // a bonus attack with a long range (a hand crossbow): past its normal range, its value × the long band's share (f)
    if (!self && off && act._near && !u.farShot && act.type === 'atk' && !act.useSaves) { b.near = act._near; for (const o of b.vals) o.f = this.hitChance(u, o.t, act, { far: true }) / Math.max(0.0025, this.hitChance(u, o.t, act, { far: false })); }
    bonusOpts.push(b);
  }

  const taken = this.takenFor(u);
  const consider = (budget, fn) => {
    const rm = this.reachMap(u, speed > 0 ? budget : 0);
    for (let i = 0; i < rm.dist.length; i++) if (rm.dist[i] >= 0 && !taken[i] && !(rm.noEnd && rm.noEnd[i])) fn(i % Wd, (i / Wd) | 0, rm, rm.dist[i]);
  };
  // how far a square is from being able to use its main action
  const reachOf = new Map();
  // (a long-range attack by its normal range: the reach it has without the long range's Disadvantage)
  for (const pl of atk) for (const t of pl.pool) if (t.hp > 0) reachOf.set(t, Math.max(reachOf.get(t) || 0, pl.near || pl.range));
  if (!reachOf.size) for (const t of ctx.foes) reachOf.set(t, 5);
  const needs = Array.from(reachOf);
  const need = (x, y) => {
    let best = Infinity;
    for (const [t, r] of needs) { const d = this.distXY(x, y, t) - r; if (d < best) best = d; }
    return best === Infinity ? 0 : Math.max(0, best);
  };
  const need0 = need(u.x, u.y);
  // closing in is worth the offense it brings a turn nearer: a full move of progress ≈ W.progress × its best hit
  let offense = 4;
  for (const pl of atk) for (const t of pl.pool) if (t.hp > 0) offense = Math.max(offense, net(pl, pl.vals.get(t.uid).val));
  const progUnit = offense * W.progress / Math.max(5, speed || this.speedOf(u) || 30);
  // next turn's attack (w.setup; docs/ai-v2.md "Long range and the next turn's attack"): the best attack it could make next turn from a square after a
  // full move (its value at the normal range, × the long-range share when only the long band is reached then), against the same from where it stands.
  // Only attacks with a long range count (every attack with w.setupAny): the approach to a melee swing or a one-band attack is what progress prices
  let setupAt = null;
  if (W.setup > 0 && !dig && atk.length) {
    const bands = new Set();
    let farAny = false;
    for (const pl of atk) { bands.add(pl.near || pl.range); if (pl.near) { bands.add(-pl.range); farAny = true; } }
    if (bands.size > 1 && (farAny || W.setupAny > 0)) {      // (w.setupAny: also for attacks of different ranges with no long range among them)
      const mv = this.speedOf(u), cells = [];
      for (const pl of atk) {
        if (pl.fog || !(pl.near || W.setupAny > 0)) continue;
        for (const t of pl.pool) {
          if (!(t.hp > 0) || t.onBoard === false) continue;
          const v = net(pl, pl.vals.get(t.uid).val);
          if (!(v > 0)) continue;
          let vN = v, fr = 0;
          if (pl.near && !pl.area) {
            const pN = this.hitChance(u, t, pl.act, { far: false }), pF = this.hitChance(u, t, pl.act, { far: true });
            fr = pF / Math.max(0.0025, pN);
            if (this.longDis(u, t, pl.act)) vN = v / Math.max(0.01, fr);        // (read at the normal range in the turn: nearRead)
          }
          cells.push({ t, r: pl.near || pl.range, long: pl.near ? pl.range : 0, vN, vF: vN * fr });
        }
      }
      // one distance per target and square (the cells grouped by target)
      const byT = new Map();
      for (const c of cells) { const l = byT.get(c.t); if (l) l.push(c); else byT.set(c.t, [c]); }
      const nextOf = (x, y) => {
        let b = 0;
        for (const [t, l] of byT) {
          const g = this.distXY(x, y, t) - mv;
          for (const c of l) { const v = g <= c.r ? c.vN : c.long && g <= c.long ? c.vF : 0; if (v > b) b = v; }
        }
        return b;
      };
      const n0 = cells.length ? nextOf(u.x, u.y) : 0;
      if (cells.length) setupAt = (x, y) => (nextOf(x, y) - n0) * W.setup;
    }
  }
  const meleeFoes = ctx.foes.filter(e => !this.incap(e) && this.meleeReach(e) > 0);
  const closeFoes = u.closeShot ? [] : ctx.foes.filter(e => !this.incap(e)), hidNow = this.isHidden(u);     // who gives a shot from a square Disadvantage (offAt)
  const engaged = !dig && this.adjacentEnemies(u, u.x, u.y).some(e => e.reaction);       // (a move under the ground leaves nobody's reach in sight)
  const bonusDis = engaged && !bonusSpent && this.canBonusDisengage(u), disCost = u.stepDis ? this.disengagePrice(u) : 0;     // Step of the Wind's Focus Point
  // a path can brush past a foe on the way: count the opportunity attacks whenever one could reach it
  const oaNear = !dig && meleeFoes.some(e => e.reaction && !e.noOA && !(e.noOAvs && this.oaBarred(e, u)) && this.dist(u, e) <= speed * 2 + this.meleeReach(e) + 5);
  const canAim = u.steadyAim && !bonusSpent && !u.movedThisTurn;
  // a healer keeps within reach of the badly hurt
  let healR = 0;
  if (caster) for (const a of u.actions) if ((a.actionSlot === 0 || a.actionSlot === 1) && a.type === 'heal' && a.target !== 'self' && a._range !== 0 && this.usable(u, a)) healR = Math.max(healR, a._range || 5);
  const hurt = healR ? this.alliesOf(u).filter(o => o !== u && o.onBoard && !o.dead && o.hp < o.maxHp * 0.5) : [];
  const reachPen = (x, y) => { let n = 0; for (const o of hurt) if (this.distXY(x, y, o) > healR) n++; return n * W.healReach; };
  // concentration: each hit is a Con save (DC 10 for most hits)
  const pfConc = holding ? this.concFail(u, u, Math.min(0.95, Math.max(0.05, (10 - this.concMod(u) - 1) / 20))) : 0;
  const concR = th => holding && th > 0 ? holding * (1 - Math.pow(1 - pfConc, th / 8)) * W.concRisk : 0;
  // hiding: which squares nobody can see, and how far each square is from one
  const hideA = (this.T.any || this.sightOn()) && !bonusSpent && !bonusDis && !dig ?u.actions.find(a => isHideAction(a) && a.actionSlot === 1 && this.usable(u, a) && this.condOk(u, a)) : null;
  const spSteps = Math.floor(speed / 5);
  let distH = null;
  if (hideA && speed > 0) {
    const N = Wd * this.H, q = [];
    distH = new Int16Array(N).fill(-1);
    for (let i = 0; i < N; i++) if (!this.T.wall[i] && !taken[i] && this.concealedAt(u, i % Wd, (i / Wd) | 0)) { distH[i] = 0; q.push(i); }
    for (let k = 0; k < q.length; k++) {
      const c = q[k], cx = c % Wd, cy = (c / Wd) | 0;
      if (distH[c] >= spSteps) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= Wd || ny >= this.H) continue;
        const n = nx + ny * Wd; if (distH[n] >= 0 || this.T.wall[n]) continue;
        distH[n] = distH[c] + 1; q.push(n);
      }
    }
  }

  // the best way to spend the action from (x, y); noSlot: the bonus action already took this turn's spell slot
  const acShared = new Map();
  let slotRaw = 0, jumpOff = false;      // jumpOff: weighing teleport squares (a teleport is not a move, so "has not moved" actions stay open)
  const touchPl = pl => pl.range <= 10 && (pl.ally || (pl.a.type === 'atk' && !pl.a.useSaves) || pl.a.type === 'debuff' || (!!pl.a.man && pl.a.man !== 'escape' && pl.a.man !== 'detach' && pl.a.man !== 'extinguish'));     // a grapple, shove or Help is a touch too (Phase 11)
  // a retaliation it knows of (C3; docs/ai-v2.md "The v2 custom mechanics in the scoring"): the damage hitting t from d ft brings back, priced as damage taken here
  const Vv = u.v2P.vocab, rtC = new Map();
  const rtl = Vv.retaliate ? (pl, t, d) => {
    const k = pl.act.id + '|' + pl.castL + '|' + t.uid + '|' + d;
    let c = rtC.get(k);
    if (c === undefined) { const e = this.v2Retal(u, pl.act, t, d); c = e > 0 ? (e * safety + dropCost(e)) * Vv.retaliate : 0; rtC.set(k, c); }
    return c;
  } : null;
  const charges = !!(u.traits && u.traits.onHit && u.traits.onHit.some(tr => tr.if.some(c => c && c.charge !== undefined)));
  const offAt = (x, y, noSlot, noTouch) => {
    const seen = new Map(), seenS = new Map(), dC = new Map();
    const dOf = t => { let d = dC.get(t); if (d === undefined) { d = this.distXY(x, y, t); dC.set(t, d); } return d; };
    // ns: the effect needs sight of t ("a creature you can see"); otherwise its location (docs/ai-v2.md "Phase 10", targeting)
    const sees = (t, ns) => { const M = ns ? seenS : seen; let v = M.get(t); if (v === undefined) { v = this.canSee(x, y, t, u, ns); M.set(t, v); } return v; };
    // shooting in melee by the rule (attackRoll; docs/ai-v2.md "Movement review" 2): a foe within 5 ft, not Incapacitated, that sees it
    const engagedHere = closeFoes.some(e => dOf(e) <= 5 && (sightR ? this.kSeesAt(u, e, x, y, u.n) : !hidNow));
    let best = null;
    for (const pl of plans) {
      if (noSlot && pl.slot) continue;
      if (noTouch && !pl.self && touchPl(pl)) continue;
      if (pl.still && !jumpOff && (x !== u.x || y !== u.y)) continue;          // Aimed Shot: only if it has not moved this turn
      if (pl.self) { const raw = pl.vals.get(u.uid).val * offMult, v = net(pl, raw); if (!best || v > best.val) best = { pl, t: u, val: v, raw, why: '' }; continue; }
      if (pl.ally) {
        // heals and buffs: the best targets in reach from here (a multi-target spell sums them)
        let tops = null;
        for (const t of pl.pool) { if (dOf(t) > pl.range || !sees(t, pl.sight)) continue; const v = pl.vals.get(t.uid).val; if (v > 0) (tops = tops || []).push({ t, v }); }
        if (!tops) continue;
        tops.sort((p, q) => q.v - p.v);
        const raw = tops.slice(0, pl.n).reduce((s, o) => s + o.v, 0), v = net(pl, raw);
        if (pl.slot && raw > slotRaw) slotRaw = raw;
        if (!best || v > best.val) best = { pl, t: tops[0].t, val: v, raw, why: '', count: Math.min(pl.n, tops.length) };
        continue;
      }
      for (const t of pl.pool) {
        if (dOf(t) > pl.range || !sees(t, pl.sight)) continue;
        const b = pl.vals.get(t.uid);
        let v = b.val, why = b.why, caught = 1, ff = 0;
        if (pl.fog) {
          // Fog Cloud: the damage it stops ranged foes from dealing (hardly depends on where it's cast from)
          let fv = pl.fogC.get(t.uid);
          if (fv === undefined) { fv = this.v2ObscureValue(u, pl.act, t, pl.pool, x, y); pl.fogC.set(t.uid, fv); }
          if (!(fv > 0)) continue;
          v = fv; why = 'fog';
        } else if (pl.area) {
          if (best && net(pl, boundOf(pl, t) * offMult + postBonus(t)) <= best.val) continue;
          const key = pl.a.id + '|' + t.uid;
          let ac = pl.sphere ? acShared.get(key) : null;
          if (ac && Math.max(Math.abs(ac.ax - x), Math.abs(ac.ay - y)) * 5 > pl.range) ac = null;
          if (!ac) {
            if (!pl.aim) { pl.aim = { memo: new Map(), aims: new Map() }; pl.live = pl.pool.filter(o => o.hp > 0); }      // the same for every square it weighs
            ac = this.areaCatch(pl.act, t, x, y, pl.live, u, pl.aim);
            if (!ac) continue;
            if (pl.sphere) {
              if (!ac.cellSet) { ac.cellSet = new Set(ac.cells.map(c => c[0] + ',' + c[1])); ac.others = ac.friends.filter(f => f !== u); }
              acShared.set(key, ac);
            }
          }
          // an area is worth what it does to everyone in it: each creature caught at its bare value (capped by what it has left), the
          // posture's pick for whichever of them it is (docs/ai-v2.md "An area is worth what it does to everyone in it")
          // (a creature it would heal, a known absorption, C7: what it gets back counts in full, below the floor of 0)
          if (pl.feed) {
            const fd = o => pl.feed.get(o.uid) || 0;
            v = Math.max(0, pl.bare.get(t.uid) + fd(t)) - fd(t);
            for (const o of ac.extra) { const ov = pl.bare.get(o.uid); if (ov !== undefined) v += (Math.max(0, ov + fd(o)) - fd(o)) * W.area + postBonus(o); }
          } else {
            v = Math.max(0, pl.bare.get(t.uid));
            for (const o of ac.extra) { const ov = pl.bare.get(o.uid); if (ov !== undefined) v += Math.max(0, ov) * W.area + postBonus(o); }
          }
          if (pl.ex) { let ex = pl.ex.get(t.uid) || 0; for (const o of ac.extra) ex = Math.max(ex, pl.ex.get(o.uid) || 0); v += ex; }
          caught += ac.extra.length;
          if (ac.extra.length) why = 'cluster';
          const friends = pl.sphere ? (ac.cellSet.has(x + ',' + y) ? ac.others.concat([u]) : ac.others) : ac.friends;
          if (friends.length) { v -= this.v2FF(u, pl.act, friends); ff = friends.length; }
          if (pl.act.ext && pl.act.ext.zone && pl.act.ext.zone.difficult) v += W.zone;
        } else if (pl.multi.has(t.uid)) v += pl.multi.get(t.uid);
        if (rollAt && !pl.area && pl.a.type === 'atk' && !pl.a.useSaves && t.hp > 0) { const m = rollAt(x, y); if (m) v *= hitRatio(pl, t, m); }   // an aura on its attack rolls here (C2)
        if (sightR && !pl.area && pl.a.type === 'atk' && !pl.a.useSaves && t.hp > 0 && !(pl.a.ext && (pl.a.ext.darts || pl.a.ext.arcOf))) v *= sightRatio(pl, t, x, y);   // light and sight from here (Phase 10)
        if (!pl.area && pl.a.type === 'atk' && !pl.a.useSaves && t.hp > 0 && !(pl.a.ext && (pl.a.ext.darts || pl.a.ext.arcOf)) && posOn(t)) v *= posRatio(pl, t, x, y);   // Prone and cover from here (Movement review 1)
        if (pl.near && !pl.area && t.hp > 0) v *= farRatio(pl, t, dOf(t));       // thrown or shot from inside the normal range, or past it
        if (bandTr && !pl.area && pl.a.type === 'atk' && !pl.a.useSaves && t.hp > 0) v += bandAt(pl, t, dOf(t));     // a hit's distance words from here (Sweet Spot)
        if (pl.a.ext && pl.a.ext.subtle && v > 0) v *= 1 + u.v2P.spell.subtle * this.v2CounterRisk(u, x, y);    // Subtle Spell: the Counterspell it slips past (Phase 14)
        if (pl.restPl && t.hp > 0) {         // a maneuver's other swings (Phase 11)
          const rv = Math.max(0, pl.rest.get(t.uid) || 0);
          if (rollAt) { const m = rollAt(x, y); if (m) v += rv * (hitRatio(pl.restPl, t, m) - 1); }
          if (sightR) v += rv * (sightRatio(pl.restPl, t, x, y) - 1);
          if (posOn(t)) v += rv * (posRatio(pl.restPl, t, x, y) - 1);
        }
        if (charges && !pl.area && !jumpOff) v += this.v2ChargeValue(u, pl.act, t, x, y, dOf(t), ctx);             // walking into a charge from here
        if (rtl && t.traits && t.traits.onDamaged) v -= rtl(pl, t, dOf(t));                           // a retaliation it knows of (C3)
        if (t.hp <= 0 && pl.a.type === 'atk' && !pl.a.useSaves && dOf(t) > 5) v *= 0.5;            // a downed foe is crit only up close
        if (pl.range > 10 && !pl.a.useSaves && pl.a.type === 'atk' && engagedHere && !(pl.a.ext && (pl.a.ext.anyRange || pl.a.ext.melee))) v *= W.meleeShoot;  // shooting in melee
        const raw = v * offMult + postBonus(t);
        v = net(pl, raw);
        if (pl.slot && raw > slotRaw) slotRaw = raw;
        if (!best || v > best.val) best = b.k ? { pl, t, val: v, raw, why, caught, ff, k: b.k } : { pl, t, val: v, raw, why, caught, ff };
      }
    }
    return { best, dOf, sees, engagedHere };
  };
  // the best bonus option from a square, given whether the action takes a slot
  const bonusAt = (dOf, sees, slotTaken) => {
    let bon = 0;
    for (const b of bonusOpts) {
      if (b.slot && slotTaken) continue;
      let raw = 0;
      if (b.self) raw = b.raw;
      else if (b.n > 1) { const ok = b.vals.filter(o => dOf(o.t) <= b.range && sees(o.t, b.sight)).map(o => b.near && dOf(o.t) > b.near ? o.v * o.f : o.v).sort((p, q) => q - p); raw = ok.slice(0, b.n).reduce((s, v) => s + v, 0); }
      else for (const o of b.vals) { const ov = b.near && dOf(o.t) > b.near ? o.v * o.f : o.v; if (ov > raw && dOf(o.t) <= b.range && sees(o.t, b.sight)) raw = ov; }
      if (raw > 0) bon = Math.max(bon, raw - b.pace.base - b.pace.tax * raw - b.conc);
    }
    return bon;
  };

  // keeping the bonus action for a Divine Smite on the hits of the square's best attack (docs/ai-v2.md "Hybrids")
  const smC = new Map(), smHold = o => { if (bonusSpent || !u.smiteA || !o || o.t === u || o.pl.slot) return 0; const k = o.pl.a.id + '|' + o.t.uid; let v = smC.get(k); if (v === undefined) { v = this.v2SmiteHold(u, o.pl.act, o.t); smC.set(k, v); } return v; };
  const options = [];
  let anyOffense = false;
  // Ready: a melee creature with nothing in reach holds one swing for a foe that comes to it (a reaction; docs/ai-v2.md)
  // (for a foe under the ground a shot waits as well as a swing: it goes off wherever the foe comes up within its range)
  const readyA = !onlyAct && !dig && u.reaction && !u.readied && !u.grappledBy ? u.actions.filter(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && ((a._range || 5) <= 10 || ctx.under.length) &&!(a.ext && (a.ext.swallow || a.ext.resource || a.ext.pool)) && this.usable(u, a) && this.condOk(u, a))
    .sort((p, q) => avgDice((q.ext && q.ext.wtDpr) || q.dpr) - avgDice((p.ext && p.ext.wtDpr) || p.dpr))[0] : null;
  const holdA = !onlyAct && !dig ? u.actions.find(a => a.actionSlot === 0 && a.ext && a.ext.heldShot && this.usable(u, a) && this.condOk(u, a)) || null : null;      // Held Shot
  // a readied Grapple (docs/ai-v2.md "Answers to a burrower"): held, a foe that came up can't go back under (speed 0), so our side's turns reach it
  const readyG = !onlyAct && !dig && u.reaction && !u.readied && !u.grappledBy && u.v2P.react.readyGrab > 0 && u.v2P.man.grapple > 0 && u.grappleDC
    ? (u.manActs || []).find(a => a.man === 'grapple') || null : null;
  // what one readied swing (or grab) is worth on e: the grab is the chance its save fails × what holding it is worth (× react.readyGrab)
  const readyC = new Map();       // (the same for every square: by action and foe)
  const readyOn = (a, e) => {
    const key = a.id + '|' + e.uid;
    let v = readyC.get(key);
    if (v !== undefined) return v;
    if (!a.man) v = this.expected(u, a, e) / Math.max(1, a.targets || 1);
    else if (sizeIdx(e.size, 2) > sizeIdx(u.size, 2) + 1 || e.grappledBy || e.swallowedBy) v = 0;
    else {
      v = this.v2ManLand(u, e, u.grappleDC) * this.v2GrappleValue(u, e, ctx, { dc: u.grappleDC, restrains: false, under: !e.onBoard }) * u.v2P.react.readyGrab;
      // a grab one of ours has readied already goes first: ours counts only when theirs fails
      for (const o of ctx.myTeam) if (o !== u && o.readied && o.readied.a.man === 'grapple' && o.reaction && !this.incap(o)) v *= 1 - this.v2ManLand(o, e, o.grappleDC);
    }
    readyC.set(key, v);
    return v;
  };
  const readyAt = (x, y, readyA) => {
    const R = u.v2P.react, rng = Math.max(5, readyA._range || 5);
    let miss = 1, top = 0;
    for (const e of ctx.foes) {
      if (e.hp <= 0 || !e.onBoard || this.incap(e)) continue;
      const gap = this.distXY(x, y, e) - rng;
      if (gap <= 0 || gap > this.speedOf(e)) continue;
      miss *= 1 - (R.readyRanged + (R.readyMelee - R.readyRanged) * this.meleeShare(u, e));
      top = Math.max(top, readyOn(readyA, e));
    }
    // a foe under the ground comes up beside the one it goes for, likely where it went down: within reach of that spot, else half the chance
    // that the one it goes for is us or someone within our reach (× react.readyUnder)
    if (ctx.under.length && R.readyUnder > 0) {
      const mine = ctx.myTeam.length ? ctx.myTeam : [u];
      const near = mine.filter(o => o === u || this.distXY(x, y, o) <= rng).length / mine.length;
      for (const e of ctx.under) {
        miss *= 1 - (this.distXY(x, y, e) <= rng ? 1 : near * 0.5) * R.readyUnder;
        top = Math.max(top, readyOn(readyA, e));
      }
    }
    return (1 - miss) * top;
  };
  // a known foeEnters trait (C6; docs/ai-v2.md "The v2 custom mechanics in the scoring"): a walk that comes into its reach from outside may be stopped
  // on the first square inside (the chance it fails its own save × what the square it wanted beats that one by) or hurt there (damage taken)
  const enters = [];
  if ((Vv.enter || Vv.enterDmg) && this.tNear && this.tNear.foeEnters && speed > 0 && !dig) for (const h of this.tNear.foeEnters) {
    if (h.team === u.team || h.dead || !h.onBoard || h.hp <= 0) continue;
    for (const tr of this.kTraits(u, h, 'foeEnters')) {
      const w = tr.if.find(c => c && 'within' in c);
      if (!w || this.distXY(u.x, u.y, h) <= w.within || !this.tOnceFree(h, tr) || (tr.reaction && (!h.reaction || this.incap(h))) || !this.tCond(h, tr.if.filter(c => !(c && 'within' in c)), { tgt: u })) continue;
      let p = 0, dmg = 0;
      for (const e of tr.do) {
        if (e.stop) p = Math.max(p, e.stop === true ? 1 : this.v2OwnFail(u, e.stop.save));
        if (e.condition && WALK_ENDS.indexOf(String(e.condition.name).toLowerCase()) >= 0 && (e.condition.to || 'other') === 'other') p = Math.max(p, e.condition.save ? this.v2OwnFail(u, e.condition.save) : 1);
        if (e.damage && (e.damage.to || 'other') === 'other') dmg += this.v2TraitDmg(u, e.damage);
      }
      if (p || dmg) enters.push({ h, R: w.within, p, dmg });
    }
  }
  const entC = new Map();
  const enterCost = (rm, x, y, val) => {
    let cost = 0, path = null;
    for (const E of enters) {
      if (this.distXY(x, y, E.h) > E.R) continue;                     // (a walk that only passes through its reach is not priced)
      path = path || this.pathTo(rm, x, y);
      const i = path.findIndex(st => this.distXY(st.x, st.y, E.h) <= E.R);
      if (i < 0) continue;
      if (E.dmg) cost += (E.dmg * safety + dropCost(E.dmg)) * Vv.enterDmg;
      if (E.p && i < path.length - 1) {
        const k = path[i].x + path[i].y * Wd;
        let ev = entC.get(k);
        if (ev === undefined) { const o = offAt(path[i].x, path[i].y, false).best; ev = o ? o.val : 0; entC.set(k, ev); }
        cost += E.p * Math.max(0, val - ev) * Vv.enter;
      }
    }
    return cost;
  };
  // accrual (custom mechanics: Patience): the points a turn earns for each part of it left unused, worth what they buy later (v2Accrual); null for nearly everyone
  const acc = u.traits ? this.v2Accrual(u, ctx) : null, bonusFree = !bonusSpent && !bonusOpts.length;
  const accr = (steps, bonusUsed, actUsed, spent) => acc ? acc.gain([steps > 0 || u.movedThisTurn || u.stoodTurn === this.turnSeq ? '' : 'move', bonusUsed ? '' : 'bonus', actUsed ? '' : 'action'], spent || 0) : 0;
  // strike, then step back (docs/ai-v2.md "Strike, then step back"): an act option's twin that walks the rest of its move after the action
  // to the square of least risk it can reach: 'dis' (bonus Disengage, Cunning Action / Nimble Escape), 'free' (Flyby), 'walk' (a plain walk that
  // never leaves a foe's reach); worth w.stepBack (w.stepWalk for 'walk') × the risk the end square saves over the square it acts from
  const backOk = !onlyAct && !dig && speed > 0 && !u.idle && !u.mountedOn && !u.rider && !(this.anyGrapple && this.dragging(u)) && (W.stepBack > 0 || W.stepWalk > 0);
  // a burrower's dive after acting: the squares of burrowing it has after a move of `steps` (2024: switching speeds subtracts the distance moved)
  const digSteps = u.burrow && W.stepDig > 0 && !onlyAct && !(u.alt > 0) ?Math.floor((dig ? speed : this.digSpeed(u)) / 5) - (u._steps || 0) : 0, diveOk = digSteps > 0;
  const flyBy = backOk && !!((u.flyby && u.fly) || u.agile) && W.stepBack > 0, disOk = backOk && !flyBy && !bonusSpent && W.stepBack > 0 && this.canBonusDisengage(u);
  const reachFoes = backOk ? ctx.foes.filter(e => e.onBoard && e.hp > 0 && e.reaction && !e.noOA && !(e.noOAvs && this.oaBarred(e, u)) && !this.incap(e) && this.meleeReach(e) > 0) : [];
  const inReach = (x, y) => reachFoes.some(e => this.gapTo(x, y, u.n, e) * 5 <= this.meleeReach(e));
  // both legs together are one move, so the end square is one consider below reaches: its risk is kept there (riskC, −risk), the twins are made after it (backC)
  // (spC: the area-spacing part of each square's risk, so the twin can count it at w.stepArea)
  const riskC = backOk ? new Float64Array(Wd * this.H).fill(-Infinity) : null, spC = backOk ? new Float64Array(Wd * this.H) : null, backC = [];
  const backFs = {};
  const backField = walk => {
    const key = walk ? 'w' : 'f';
    if (backFs[key]) return backFs[key];
    const R = spSteps + 1, un = u.n || 1, N = Wd * this.H;
    const box = [Math.max(0, u.x - R), Math.max(0, u.y - R), Math.min(Wd - un, u.x + R), Math.min(this.H - un, u.y + R)];
    if (!backFs.end) {
      // standing foes it can't pass (the 2024 rule as reachMapRaw reads it, without the size and Nimbleness exceptions)
      const shut = new Uint8Array(N);
      for (const e of ctx.foes) if (e.onBoard && e.hp > 0 && !this.incap(e) && e.size !== 'Tiny') {
        const en = e.n || 1;
        for (let j = 0; j < en; j++) for (let i = 0; i < en; i++) if (e.x + i < Wd && e.y + j < this.H) shut[(e.x + i) + (e.y + j) * Wd] = 1;
      }
      backFs.end = riskC; backFs.shut = shut;
    }
    let shut = backFs.shut, end = backFs.end;
    if (walk) {
      shut = Uint8Array.from(shut); end = Float64Array.from(end);
      for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) if (inReach(x, y)) { shut[x + y * Wd] = 1; end[x + y * Wd] = -Infinity; }
    }
    const F = this.v2BackField(end, shut, spSteps, box, u);
    F.end = end;
    backFs[key] = F;
    return F;
  };
  consider(speed, (x, y, rm, steps) => {
    const { best, dOf, sees } = offAt(x, y, false);
    const th = threat(x, y), sp = ctx.danger.spacing(x, y) * safety * W.areaRisk;
    const keep = (caster ? reachPen(x, y) : 0) + concR(th) - ctx.danger.draw(x, y) - (guardAt ? guardAt(x, y) : 0) - (auraAt ? auraAt(x, y) : 0) - (acAt ? acAt(x, y, th) : 0);   // drawing fire off the others (or standing guard, C5, or keeping allies in its aura, C2) counts against what the square costs
    const risk = th * safety + sp + keep, walk = steps * W.move;
    if (riskC) { riskC[x + y * Wd] = -risk; spC[x + y * Wd] = sp; }
    const oa0 = (oaNear && steps > 0 ? ctx.danger.oa(this.pathTo(rm, x, y)) * Woa : 0) + (hzPath && steps > 0 ? ctx.danger.haz(this.pathTo(rm, x, y)) * safety : 0) + (dig ? hzLand(x, y) : 0), oa = oa0 + dropCost(oa0);
    const prog = (need0 - need(x, y)) * progUnit + (setupAt ? setupAt(x, y) : 0);
    if (best) {
      anyOffense = true;
      const bon = Math.max(bonusAt(dOf, sees, best.pl.slot), smHold(best)) * W.bonus;
      // a touch from the air means coming level with the target
      const touch = u.alt > 0 && this.airborne(u) && best.t !== u && touchPl(best.pl);
      // coming down takes movement too: a touch it can't get level with this turn is no option from here
      const short = touch && steps + Math.abs(this.zOf(best.t) - zHere(x, y) - u.alt) > spSteps;
      const alt0 = touch ? ctx.danger.altOa(x, y, this.zOf(best.t) - zHere(x, y)) * Woa : 0, alt = alt0 ? alt0 + dropCost(oa0 + alt0) - dropCost(oa0) : 0;
      let aim = 0;
      if (canAim && steps === 0 && best.pl.a.type === 'atk' && !best.pl.a.useSaves && best.t !== u) aim = this.v2AdvGain(u, best.pl.a, best.t) * W.aim;
      const ent = enters.length && steps > 0 ? enterCost(rm, x, y, best.val) : 0;
      // a walk through a hazard that may drop it before it acts: the action is lost with it (× map.walkDrop)
      const hzLose = hzPath && steps > 0 && best.val > 0 ? this.v2DropChance(u, ctx.danger.haz(this.pathTo(rm, x, y))) * best.val * u.v2P.map.walkDrop : 0;
      const opt = { mode: 'act', x, y, rm, off: best, steps, score: best.val + Math.max(bon, aim) - risk - oa - alt - walk - ent - hzLose + prog * W.progAct + (acc ? accr(steps, bonusSpent || bon > 0 || aim > 0, true, best.k) : 0), aim: aim > bon && aim > 0 };
      // its twin that steps back after the action (docs/ai-v2.md "Strike, then step back"), made once every square's risk is known
      if (backOk && !short && spSteps > steps && risk > 0.01) {
        const how = flyBy ? 'free' : inReach(x, y) ? (disOk ? 'dis' : null) : W.stepWalk > 0 ? 'walk' : null;
        if (how && (how === 'walk' ? W.stepWalk : W.stepBack) > 0) backC.push({ opt, score: opt.score, how, risk, sp, less: how === 'dis' ? Math.max(bon, aim) : opt.aim ? aim - bon : 0 });
      }
      // shoot, then use the rest of the move to get out of sight and Hide
      if (distH && !opt.aim && best.pl.a.type === 'atk') {
        const dh = distH[x + y * Wd];
        if (dh >= 0 && dh <= spSteps - steps && (dh === 0 || !this.adjacentEnemies(u, x, y).length)) { opt.hideAfter = spSteps - steps; opt.score += best.val * W.hide + risk * 0.5 + 2 - bon; }
      }
      if (!short) options.push(opt);
      // a burrower that has burrowing left after the move goes back under where it acted (docs/ai-v2.md "Burrowing"): the danger and the area
      // spacing of the square, and the concentration they put at risk, are what it saves (× w.stepDig)
      if (diveOk && !short && digSteps - steps >= 1) {
        const gain = th * safety + sp + concR(th);
        if (gain > 0.01) options.push(Object.assign({}, opt, { back: { x, y, how: 'dig' }, below: true, hideAfter: undefined, score: opt.score + W.stepDig * gain }));
      }
      // the same square without coming down: the option a priced or unreachable touch would otherwise hide
      if (alt > 0 || short) { const far = offAt(x, y, false, true).best; if (far) options.push({ mode: 'act', x, y, rm, off: far, steps, score: far.val + Math.max(bonusAt(dOf, sees, far.pl.slot), smHold(far)) * W.bonus - risk - oa - walk + prog * W.progAct, aim: false }); }
      if (bonusDis && steps > 0) options.push({ mode: 'bonusDis', x, y, rm, off: best, steps, score: best.val - risk - walk - disCost + prog * W.progAct });
      // Cunning Strike: Withdraw: the same hit a Sneak Attack die short, then half a move with no opportunity attacks
      if (wPl && backOk && !short && risk > 0.01 && best.pl !== wPl && best.pl.a.ext && best.pl.a.ext.sneak && dOf(best.t) <= wPl.range) {
        const wv = wPl.vals.get(best.t.uid), bv = best.pl.vals.get(best.t.uid);
        if (wv && bv && wv.val > 0 && bv.val > wv.val) {
          const val = best.val * wv.val / bv.val, o2 = Object.assign({}, opt, { off: Object.assign({}, best, { pl: wPl, val }), score: opt.score - (best.val - val), hideAfter: undefined });
          backC.push({ opt: o2, score: o2.score, how: 'withdraw', risk, sp, less: 0 });
        }
      }
    }
    if (onlyAct) return;
    // under the board: the turn's move ends below, where nothing reaches it (the action and the bonus action unused)
    if (dig) { options.push({ mode: 'under', x, y, rm, steps, prog, below: true, score: prog - walk + (acc ? accr(steps, !bonusFree, false, 0) : 0) }); return; }
    if (engaged && steps > 0 && !u.idle) options.push({ mode: 'actionDis', x, y, rm, steps, score: -risk - walk + prog - 2 });
    options.push({ mode: 'dodge', x, y, rm, steps, prog, score: -th * safety * (1 - W.dodge) - sp - keep - oa - walk + prog + (acc ? accr(steps, !bonusFree, true, 0) : 0) });
    // custom mechanics: a turn that builds by doing nothing (Patience: the action left unused is a point too), beside Dodge
    if (acc && acc.canWait) options.push({ mode: 'wait', x, y, rm, steps, prog, score: -th * safety - sp - keep - oa - walk + prog + accr(steps, !bonusFree, false, 0) });
    if ((readyA || readyG) && !best) { const rs = readyA ? readyAt(x, y, readyA) : 0, rg = readyG ? readyAt(x, y, readyG) : 0, rv = Math.max(rs, rg); if (rv > 0) options.push({ mode: 'ready', readyA: rg > rs ? readyG : readyA, x, y, rm, steps, prog, score: -th * safety - sp - keep - oa - walk + prog + rv - u.v2P.react.base * (ctx.foes.length ? 1 : u.v2P.react.readyUnderBase) }); }   // (with every foe under the ground its reaction has little else to do)
    // Held Shot (docs/ai-v2.md "Violana Minuzzi"): the whole routine held from here for the foes that act before its next turn (v2HoldPlan)
    if (holdA) { const hp = this.v2HoldPlan(u, holdA, x, y); if (hp.v > 0) options.push({ mode: 'hold', holdA, holdN: hp.n, x, y, rm, steps, prog, score: -th * safety - sp - keep - oa - walk + prog + hp.v + (acc ? accr(steps, !bonusFree, true, 0) : 0) }); }
    if (distH && distH[x + y * Wd] === 0) options.push({ mode: 'hide', x, y, rm, steps, score: -th * safety * 0.3 - sp - keep - oa - walk + prog });
  });
  // the step-back twins: the best end square within what is left of the move (v2BackField), worth what it saves
  for (const c of backC) {
    const o = c.opt, F = backField(c.how === 'walk'), i = o.x + o.y * Wd, k = c.how === 'withdraw' ? Math.min(spSteps, Math.floor(this.speedOf(u) / 10)) : spSteps - o.steps, j = F.arg[k][i];
    // the risk here less the end square's, its area-spacing part counted at w.stepArea
    const gain = j >= 0 ? c.risk + F.val[k][i] - (1 - W.stepArea) * (c.sp - spC[j]) : 0;
    if (j >= 0 && j !== i && gain > 0.01) options.push({ mode: 'act', x: o.x, y: o.y, rm: o.rm, off: o.off, steps: o.steps, aim: false, back: { x: j % Wd, y: (j / Wd) | 0, how: c.how, val: F.end },
      score: c.score - c.less - (c.how === 'dis' ? disCost : 0) + (c.how === 'walk' ? W.stepWalk : W.stepBack) * gain });
  }
  // a bonus-action teleport (Misty Step): out of reach without provoking, then the action from there
  // every one it has is weighed (Misty Step and Rabbit Hop: the hop takes no slot), each at its own price
  const jumpAs = !bonusSpent && !onlyAct && !dig ?u.actions.filter(a => a.actionSlot === 1 && a.ext && a.ext.teleport && this.usable(u, a) && this.condOk(u, a)) : [];
  // (a creature whose best shot needs it to stand still also weighs a teleport as a reposition: the shot from the new square, the bonus action's point lost)
  if (jumpAs.length && (engaged || threat(u.x, u.y) >= u.hp * 0.4 || (u.traits && plans.some(pl => pl.still)))) for (const jumpA of jumpAs) {
    const R = Math.round(jumpA.ext.teleport / 5), jp = this.v2Pace(u, jumpA), noSlot = !!(jumpA._spell && jumpA._spell.level);
    jumpOff = true;
    const repos = !(engaged || threat(u.x, u.y) >= u.hp * 0.4);
    for (let y = Math.max(0, u.y - R); y <= Math.min(this.H - 1, u.y + R); y++) for (let x = Math.max(0, u.x - R); x <= Math.min(Wd - 1, u.x + R); x++) {
      if ((x === u.x && y === u.y) || taken[x + y * Wd] || (u.n > 1 ? !this.fits(u, x, y) : this.isWall(x, y)) || !this.losB(u.x, u.y, u.n, x, y, u.n)) continue;
      const { best } = offAt(x, y, noSlot);
      if (!best) continue;
      const th = threat(x, y), risk = th * safety + ctx.danger.spacing(x, y) * safety * W.areaRisk + (caster ? reachPen(x, y) : 0) + concR(th) - ctx.danger.draw(x, y);
      options.push({ mode: 'jump', jumpA, x, y, rm: null, off: best, steps: 0, repos, score: best.val - risk - hzLand(x, y) - jp.base - jp.tax * Math.max(0, best.val) + (acc ? accr(0, true, true, best.k) : 0) });
    }
    jumpOff = false;
  }
  // an action-slot teleport (the Ember Tyrant's Teleport, Dimension Door; docs/ai-v2.md "Boss kit self-care"): the action spent getting clear,
  // from where it stands; scored like Dodge (its danger at the landing square, the same safety) less the teleport's price, plus a departure burst
  const tpAs = !onlyAct && !dig && (engaged || threat(u.x, u.y) >= u.hp * 0.4) ? u.actions.filter(a => a.actionSlot === 0 && a.ext && a.ext.teleport && this.usable(u, a) && this.condOk(u, a)) : [];
  for (const tpA of tpAs) {
    const R = Math.round(tpA.ext.teleport / 5), jp = this.v2Pace(u, tpA), leave = this.v2LeaveValue(u, tpA, ctx);
    let top = null;
    for (let y = Math.max(0, u.y - R); y <= Math.min(this.H - 1, u.y + R); y++) for (let x = Math.max(0, u.x - R); x <= Math.min(Wd - 1, u.x + R); x++) {
      if ((x === u.x && y === u.y) || taken[x + y * Wd] || (u.n > 1 ? !this.fits(u, x, y) : this.isWall(x, y)) || !this.losB(u.x, u.y, u.n, x, y, u.n)) continue;
      const th = threat(x, y), sc = -(th * safety + ctx.danger.spacing(x, y) * safety * W.areaRisk + (caster ? reachPen(x, y) : 0) + concR(th) - ctx.danger.draw(x, y)) - hzLand(x, y);
      if (!top || sc > top.sc) top = { x, y, sc };
    }
    if (top) options.push({ mode: 'tp', tpA, x: top.x, y: top.y, rm: null, steps: 0, score: top.sc + leave - jp.base + (acc ? accr(0, !bonusFree, true, 0) : 0) });
  }
  // nothing to hit from anywhere it can walk: Dash is the other way to spend the action
  // (an uncommanded companion's only action is Dodge: u.idle, companionTurn)
  const dFree = !!u.dashFree && this.dashFreeOk(u);      // Bubble Dash: this Dash provokes nothing
  if (!onlyAct && !anyOffense && speed > 0 && !u.idle && !(u.mountedOn && u.mountDash === this.turnSeq)) consider(speed * 2, (x, y, rm, steps) => {      // (a rider's Dash is its mount's: mountAct)
    if (dig) { options.push({ mode: 'dash', x, y, rm, steps, below: true, score: (need0 - need(x, y)) * progUnit - steps * W.move * 0.5 }); return; }     // dashing under the board: it ends below
    const oa0 = (oaNear && steps > 0 && !dFree ? ctx.danger.oa(this.pathTo(rm, x, y)) * Woa : 0) + (hzOn && steps > 0 ? ctx.danger.haz(this.pathTo(rm, x, y)) * safety : 0), oa = oa0 + dropCost(oa0);
    options.push({ mode: 'dash', x, y, rm, steps, score: (need0 - need(x, y)) * progUnit - threat(x, y) * safety - ctx.danger.spacing(x, y) * safety * W.areaRisk + ctx.danger.draw(x, y) - oa - steps * W.move * 0.5 });
  });
  if (!options.length) return null;
  // a boss: what its off-turn kit (auras, legendary and lair actions) does from the square it ends on (docs/ai-v2.md "Boss kit self-care")
  const kit = B.kitAura || B.kitLeg ? this.bossKit(u, ctx) : null;
  if (kit) for (const o of options) if (!o.below) o.score += kit(o.x, o.y);      // (underground its legendary actions and auras reach nobody)
  options.sort((p, q) => q.score - p.score);
  const best = options[0];
  best.path = best.rm ? this.pathTo(best.rm, best.x, best.y) : [];
  best.note = '';
  // a slot would have done more, but the day ahead needs it more
  if (best.off && !best.off.pl.slot && slotRaw > best.off.raw + 2) best.hold = true;
  best.say = this.v2Words(u, best, ctx, engaged);
  return best;
};
/* Strike, then step back (docs/ai-v2.md): for k = 0..K, the best end value within k steps of each square of the box and where it is.
   end: end values (-Infinity where it can't stop); shut: squares it can't enter (walls are read here; standing foes, and a foe's
   reach for a plain walk, come in shut); box [x0, y0, x1, y1]. A step onto rough ground or cover costs 1 more (Plant Growth's 3), as in
   reachMapT; climbs and others' spaces are not read (the engine re-reads the real path after the action). */
Sim.prototype.v2BackField = function (end, shut, K, box, u) {     // u: the mover (a swimmer pays nothing extra for deep water: roughAt)
  const W = this.W, T = this.T, val = [Float64Array.from(end)], arg = [new Int32Array(end.length).fill(-1)];
  const [x0, y0, x1, y1] = box;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const c = x + y * W; if (end[c] > -Infinity) arg[0][c] = c; }
  for (let k = 1; k <= K; k++) {
    const v = Float64Array.from(val[k - 1]), a = Int32Array.from(arg[k - 1]);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = x + y * W;
      if (shut[c] || T.wall[c]) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue;
        const n = nx + ny * W;
        if (shut[n] || T.wall[n] || (dx && dy && T.wall[x + dx + y * W] && T.wall[x + (y + dy) * W])) continue;
        const k0 = k - 1 - (this.roughAt(u, n) || (T.cover[n] ? 1 : 0));
        if (k0 < 0) continue;
        const w = val[k0][n];
        if (w > v[c]) { v[c] = w; a[c] = arg[k0][n]; }
      }
    }
    val.push(v); arg.push(a);
  }
  return { val, arg };
};
/* the replay's "why" line, from the posture and what it chose */
Sim.prototype.v2Words = function (u, o, ctx, engaged) {
  const post = ctx.posture, t = o.off && o.off.t !== u ? o.off.t : null, n = u.name;
  const foeNear = (x, y) => ctx.foes.reduce((m, e) => Math.min(m, this.distXY(x, y, e)), 999);
  if (o.mode === 'bonusDis') return { text: `${n} slips away with a bonus-action Disengage`, key: 'bdis' };
  if (o.mode === 'actionDis') return { text: post.kind === 'retreat' ? `${n} is badly hurt and disengages to get clear` : `${n} disengages to get out of reach`, key: 'adis' };
  if (o.mode === 'hide') return { text: `${n} slips out of sight to hide`, key: 'hide' };
  if (o.mode === 'ready') return { text: `${n} holds its ground and readies an attack for whoever comes into reach`, key: 'ready' };
  if (o.mode === 'hold') return { text: `${n} holds its attacks for whoever moves or acts first`, key: 'hold' };
  if (o.mode === 'dodge') return { text: post.kind === 'retreat' ? `${n} is badly hurt and turns defensive, Dodging` : engaged ? `${n} goes on the defensive and Dodges` : o.prog > 0 ? `${n} closes in carefully, Dodging as it comes` : `${n} holds back and Dodges`, key: 'dodge' };
  if (o.mode === 'dash') return { text: `${n} has nothing in reach and dashes toward the fight`, key: 'dash' };
  if (o.mode === 'jump') return { text: `${n} teleports ${o.repos ? 'to a better square' : 'out of reach'} with ${o.jumpA.name}`, key: 'jump' };
  if (o.mode === 'tp') return { text: `${n} spends its action teleporting out of reach with ${o.tpA.name}`, key: 'tp' };
  if (o.mode === 'wait') return { text: `${n} holds still and waits for the shot`, key: 'wait' };
  if (!t) return null;
  // casters: say what the spell is for
  const a = o.off.pl.a, sp = a._spell ? a.name : '';
  if (a.man === 'grapple') return { text: `${n} grabs ${t.name} to pin it in place`, key: 'grapple', t };
  if (a.man === 'shove') return { text: `${n} tries to shove ${t.name}`, key: 'shove', t };
  if (a.man === 'help') return { text: `${n} distracts ${t.name} so an ally strikes with Advantage`, key: 'help', t };
  if (a.man === 'escape') return { text: `${n} struggles to break ${t.name}'s grip`, key: 'escape', t };
  if (a.man === 'detach') return { text: `${n} tries to pull ${t.name} off`, key: 'escape', t };
  if (a.man === 'extinguish') return { text: `${n} drops and rolls to put out the flames`, key: 'escape', t };
  if (o.off.pl.ally) {
    if (a.type === 'heal') return t.hp <= 0 ? { text: `${n} gets ${t.name} back up with ${a.name}`, key: 'revive', t } : { text: `${n} patches up ${t.name} with ${a.name}`, key: 'heal', t };
    return { text: `${n} casts ${a.name} on ${o.off.count > 1 ? o.off.count + ' allies' : t.name}`, key: 'buff', t };
  }
  if (o.off.why === 'fog') return { text: `${n} drops ${a.name} on the shooters`, key: 'fog', t };
  if (sp && o.off.caught > 1) return { text: `${n} casts ${a.name} to catch ${o.off.caught} of them${o.off.ff ? ` (and ${o.off.ff} of its own)` : ''}`, key: 'cluster', t };
  if (a.type === 'debuff' && DANGER_CONDS.includes(a.buff && a.buff.condition) && this.kLegRes(u, t) > 0) {
    const bp = this.v2Burn(u, ctx), mine = bp && bp.on && bp.t === t ? bp.burners.get(u.uid) : null;
    if (mine && mine.a.id === a.id) return { text: `${n} burns ${t.name}'s resistances with ${a.name}`, key: 'burn', t };
    const pr = bp && !bp.on && bp.t === t && bp.probers ? bp.probers.get(u.uid) : null;
    if (pr && pr.a.id === a.id) return { text: `${n} probes ${t.name}'s ${pr.ab.toUpperCase()} save with ${a.name}`, key: 'probe', t };
  }
  if (a.type === 'debuff' && o.off.caught === 1) {
    const ab = a.ext && a.ext.saveAbility, weak = ab && avgDice(a.saveDC) < 99 && this.kSave(u, t, ab) <= 1;
    return { text: `${n} tries ${a.name} on ${t.name}${weak ? `, whose ${ab.toUpperCase()} save looks weak` : this.kDpr(u, t) >= Math.max(...ctx.foes.map(e => this.kDpr(u, e))) ? ', the biggest threat' : ''}`, key: 'control', t };
  }
  if (post.kind === 'retreat' && o.path.length && foeNear(o.x, o.y) > foeNear(u.x, u.y)) return { text: `${n} is badly hurt and fights from further back`, key: 'retreat', t };
  if (post.t === t) {
    if (post.kind === 'finish') return { text: `${n} moves to finish off ${t.name}`, key: 'finish', t };
    if (post.kind === 'protect') return { text: `${n} steps in to protect ${post.ally.name} from ${t.name}`, key: 'protect', t };
    if (post.kind === 'focus') return { text: `${n} goes for ${this.kCaster(u, t) ? 'the caster' : this.kHeals(u, t) ? 'the healer' : 'the softer target'}, ${t.name}`, key: 'focus', t };
  }
  const why = o.off.why;
  if (why === 'execute') return { text: `${n} decides to finish off ${t.name}, who keeps getting back up`, key: 'execute', t };
  if (why === 'finish') return { text: `${n} goes after ${t.name}, who looks ready to drop`, key: 'finish', t };
  if (why === 'cluster') return { text: `${n} lines up ${o.off.pl.a.name} to catch several of them`, key: 'cluster', t };
  if (why === 'threat') return { text: `${n} focuses ${t.name}, the biggest threat`, key: 'threat', t };
  if (why === 'focus') return { text: `${n} piles onto ${t.name} with the others`, key: 'focus', t };
  if (why === 'guard') return { text: `${n} steps in to protect an ally from ${t.name}`, key: 'guard', t };
  return null;
};
Sim.prototype.v2Say = function (u, tp) {
  const s = tp && tp.say;
  if (!this.record || !s) return;
  const key = 'v2:' + s.key + ':' + (s.t ? s.t.uid : '');
  if (u.lastIntent === key) return;
  u.lastIntent = key;
  this.ev('intent', s.text, s.t ? { uid: u.uid, target: s.t.uid } : { uid: u.uid });
};
/* aim action `a` from where it stands now (after moving, or a bonus action): the best target(s) in reach, at slot level L
   (its lowest free slot when L isn't given or no longer free) */
Sim.prototype.v2Aim = function (u, a, prefer, L) {
  if (!this.usable(u, a) || !this.condOk(u, a)) return null;
  const lv = this.v2CastLevels(u, a);
  if (!lv.length) return null;
  if (!(L !== undefined && lv.indexOf(L) >= 0)) L = lv[0];
  const act = castCopy(a, L), ctx = this.v2Ctx(u, 0), W = u.v2P.w;
  if (a.target === 'self' || a._range === 0) return this.v2PoolFor(u, act, ctx).length ? { dest: { x: u.x, y: u.y }, path: [], targets: [u], castL: L } : null;
  const pool = this.v2PoolFor(u, act, ctx), range = Math.max(5, a._range || 5), live = pool.filter(o => o.hp > 0);
  if (a.type === 'heal' || a.type === 'buff') {
    const ns = needsSight(a);
    const ok = pool.filter(t => this.dist(u, t) <= range && this.canSee(u.x, u.y, t, u, ns)).map(t => ({ t, v: this.v2AllyValue(u, act, t, ctx) + (t === prefer ? W.pick : 0) }))
      .filter(o => o.v > 0).sort((p, q) => q.v - p.v);
    return ok.length ? { dest: { x: u.x, y: u.y }, path: [], targets: ok.slice(0, act.targets || 1).map(o => o.t), why: '', castL: L } : null;
  }
  const fog = obscures(a), ns = needsSight(a);
  let best = null;
  for (const t of pool) {
    if (this.dist(u, t) > range || !this.canSee(u.x, u.y, t, u, ns)) continue;
    // (a long-range attack: its worth at the normal range × the share left at the range it is from here, as the turn's search priced it)
    let v = (fog ? this.v2ObscureValue(u, act, t, pool, u.x, u.y) : act._near ? this.nearRead(() => this.v2Value(u, act, t, ctx).val) * this.farMul(u, t, act) : this.v2Value(u, act, t, ctx).val) + (t === prefer ? W.pick : 0) + (ctx.posture.t === t ? this.v2PostPick(u, ctx.posture) : 0), ac = null;
    if (areaSpec(act)) {
      ac = this.areaCatch(act, t, u.x, u.y, live, u);
      if (!ac) continue;
      if (!fog) {
        // the same as the square search: everyone caught at its bare value, the pick bonus for whichever of them it goes to
        v = Math.max(0, this.v2Value(u, act, t, ctx, true).val) + (t === prefer ? W.pick : 0) + (ctx.posture.t === t ? this.v2PostPick(u, ctx.posture) : 0);
        for (const o of ac.extra) v += Math.max(0, this.v2Value(u, act, o, ctx, true).val) * W.area + (ctx.posture.t === o ? this.v2PostPick(u, ctx.posture) : 0);
        v += this.v2AreaExpose(u, act, [t].concat(ac.extra), ctx);          // an area of control: the exposure it brings, once
        if (ac.friends.length) v -= this.v2FF(u, act, ac.friends);
      }
    }
    if (!best || v > best.v) best = { t, v, ac };
  }
  if (!best || (best.ac && best.v <= 0)) return null;
  const t = best.t, ac = best.ac;
  if (ac) return { friends: ac.friends, unseen: ac.unseen, dest:{ x: u.x, y: u.y }, path: [], targets: [t].concat(ac.extra), why: '', castL: L,
                   area: { shape: ac.spec.shape, size: ac.spec.size, ox: ac.ox !== undefined ? ac.ox : u.x, oy: ac.oy !== undefined ? ac.oy : u.y, tx: ac.ax, ty: ac.ay, cells: ac.cells, bn: ac.spec.bn } };
  const targets = [t], n = act.targets || 1;
  if (n > 1 && (act.useSaves || act.type === 'debuff'))
    // (each extra target is one it can see)
    targets.push(...live.filter(o => o !== t && this.dist(o, t) <= ((a.ext && a.ext.pairWithin) || 10) && this.dist(u, o) <= range && this.canSee(u.x, u.y, o, u, ns)).sort((p, q) => this.dist(p, t) - this.dist(q, t)).slice(0, n - 1));
  return { dest: { x: u.x, y: u.y }, path: [], targets, why: '', castL: L };
};
/* a swing's target dropped (or fled) partway through an action of several attack rolls (Multiattack, Extra Attack, Eldritch Blast's beams,
   Scorching Ray's rays): pick the next one from those in range where it stands now, with the same scoring as the first pick (v2Value, so the
   k* accessors in learn and blind), for the swings still to come; the posture's pick keeps its bonus. No movement between swings. */
Sim.prototype.v2Repick = function (u, a, opts, left) {
  const act = Object.assign({}, castCopy(a, u.castLevel), { targets: left }), ctx = this.v2Ctx(u, 0);
  let best = null;
  for (const t of opts) {
    const v = (act._near ? this.nearRead(() => this.v2Value(u, act, t, ctx).val) * this.farMul(u, t, act) : this.v2Value(u, act, t, ctx).val) + (ctx.posture.t === t ? this.v2PostPick(u, ctx.posture) : 0);   // (long range as v2Aim reads it)
    if (!best || v > best.v) best = { t, v };
  }
  return best && best.t;
};
/* Magic Missile's next dart (docs/ai-v2.md "Splitting Magic Missile darts"): the same scoring as a pick, for one dart, on each foe in range that u sees
   (kHp and the knowledge mode through v2Value; a Shielded foe is worth nothing). The current target keeps it unless another beats it by spell.dartSplit
   (a share of its value). Returns the other target or null */
Sim.prototype.v2DartPick = function (u, a, cur, left) {
  const S = u.v2P && u.v2P.spell, margin = S ? S.dartSplit : -1;
  if (!(margin >= 0) || margin > 1e6) return null;
  const range = Math.max(5, a._range || 5);
  const opts = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && this.dist(u, e) <= range && this.canSee(u.x, u.y, e, u));
  if (opts.length < 2) return null;
  const act = Object.assign({}, castCopy(a, u.castLevel), { targets: 1 }), ctx = this.v2Ctx(u, 0);
  const val = t => this.v2Value(u, act, t, ctx).val + (ctx.posture.t === t ? this.v2PostPick(u, ctx.posture) : 0);
  const vc = opts.indexOf(cur) >= 0 ? val(cur) : -Infinity;
  let best = null;
  for (const t of opts) {
    if (t === cur) continue;
    const v = val(t);
    if (v > vc + margin * (vc > 0 ? vc : 0) && (!best || v > best.v)) best = { t, v };
  }
  return best && best.t;
};
/* what an aimed action is worth, net of what it spends */
Sim.prototype.v2AimValue =function (u, a, p, ctx) {
  const act = castCopy(a, p.castL);
  let v;
  if (p.targets[0] === u && (a.target === 'self' || a._range === 0)) v = this.v2SelfValue(u, act, ctx);
  else if (a.type === 'heal' || a.type === 'buff') v = p.targets.reduce((s, t) => s + this.v2AllyValue(u, act, t, ctx), 0);
  else if (obscures(a)) v = this.v2ObscureValue(u, act, p.targets[0], ctx.foes, u.x, u.y);
  else if (p.area) { v = this.v2AreaExpose(u, act, p.targets, ctx); p.targets.forEach((o, i) => { v += Math.max(0, this.v2Value(u, act, o, ctx, true).val) * (i ? u.v2P.w.area : 1); }); }     // an area: everyone at its bare value, + an area of control's exposure once
  else v = this.v2Value(u, act, p.targets[0], ctx).val;
  return v - this.v2PaceCost(u, a, v, p.castL);
};
/* the bonus action: 'pre' = a self-buff worth taking before it moves (Rage), 'post' = the best one from where it ended up */
Sim.prototype.v2Bonus = function (u, phase, choice) {
  const speed = (this.has(u, ['Restrained']) || u.grappledBy) ? 0 : this.speedOf(u);
  const ctx = this.v2Ctx(u, phase === 'pre' ? speed : 0);
  // a bonus attack that comes with the Attack action (ext.afterAttack: off-hand, Polearm Master): only after moving, with a weapon attack planned or taken this turn
  // Battle Magic (ext.afterSpell, docs/ai-v2.md "Phase 15"): only after a spell cast as an action this turn
  const afterOk = a => {
    const x = a.ext || {};
    if (x.afterAttack) return phase === 'post' && (u.atkSeq === this.turnSeq || !!(choice && isAttackAction(choice.a)));
    if (x.afterSpell) return phase === 'post' && (u.spellSeq === this.turnSeq || !!(choice && choice.a && choice.a._spell && choice.a.actionSlot === 0));
    return true;
  };
  const list = u.actions.filter(a => a.actionSlot === 1 && !(a.ext && a.ext.teleport) && !isHideAction(a) && !smiteOf(a) && !(phase === 'pre' && a._spell && a._spell.level) && afterOk(a) && this.usable(u, a) && this.condOk(u, a));
  let best = null;
  let held = null;
  // a concentration spell gives up the one it holds (docs/ai-v2.md "Hybrids": bonus-action concentration)
  const conc = a => concSpell(a) && u.concentrating && !this.sustaining(u, a) ? u.v2P.w.concSwap * this.v2Holding(u, ctx) : 0;
  const offer = (a, p, v) => { v -= conc(a); if (v > 0 && (!best || v > best.v)) best = { a, p, v }; };
  for (const a of list) {
    if (a.ext && a.ext.order) {          // Orders (docs/ai-v2.md "Ruggero Minuzzi"): one more bonus option, after it has moved
      const b = phase === 'post' ? this.v2OrderBest(u, a, ctx) : null;
      if (b) offer(a, { dest: { x: u.x, y: u.y }, path: [], targets: [b.o], order: b.pick }, b.v);
      continue;
    }
    if (a.target === 'self' || a._range === 0) {
      if (phase === 'pre' && (a.type !== 'buff' || (a.ext && a.ext.coin))) continue;     // a coin is flipped after it has moved, beside the other bonus options
      const L = this.v2CastLevels(u, a)[0];
      if (L === undefined || !this.v2PoolFor(u, a, ctx).length) continue;
      const v = this.v2SelfValue(u, a, ctx, phase === 'post' && choice ? choice : null);
      offer(a, { dest: { x: u.x, y: u.y }, path: [], targets: [u], castL: L }, v - this.v2PaceCost(u, a, v, L));
      if (phase === 'pre' && v > 0 && v - this.v2PaceCost(u, a, v, L) <= 0) held = a;
    } else if (phase === 'post' && (a.type === 'atk' || a.type === 'debuff' || a.type === 'heal' || a.type === 'buff')) {
      const p = this.v2Aim(u, a);
      if (p && p.targets[0]) offer(a, p, this.v2AimValue(u, a, p, ctx));
    }
  }
  if (phase === 'pre' && !best && held) this.v2NotePacing(u, held);
  if (phase === 'pre' && best) {
    // a buff now takes the bonus action: worth it only over the best bonus attack it could make this turn
    let atk = 0;
    for (const a of list) if (a.type === 'atk') for (const t of this.v2PoolFor(u, a, ctx)) if (this.dist(u, t) - Math.max(5, a._range || 5) <= speed) { const v = this.v2Value(u, a, t, ctx).val; atk = Math.max(atk, v - this.v2PaceCost(u, a, v)); }
    // or keeping it for a Divine Smite on the main attack's hits against the nearest foe
    if (u.smiteA && ctx.main && ctx.main.melee) { const t = ctx.foes.slice().sort((p, q) => this.dist(u, p) - this.dist(u, q))[0]; atk = Math.max(atk, this.v2SmiteHold(u, ctx.main.a, t)); }
    // or a bonus heal on an ally it can reach this turn (Lay on Hands, Healing Word on the downed: step 3a)
    for (const a of u.actions) {
      if (a.actionSlot !== 1 || a.type !== 'heal' || a.target === 'self' || a._range === 0 || !this.usable(u, a) || !this.condOk(u, a)) continue;
      const L = this.v2CastLevels(u, a)[0];
      if (L === undefined) continue;
      for (const t of this.v2PoolFor(u, a, ctx)) if (t !== u && this.dist(u, t) - Math.max(5, a._range || 5) <= speed) { const v = this.v2AllyValue(u, castCopy(a, L), t, ctx); atk = Math.max(atk, v - this.v2PaceCost(u, a, v, L)); }
    }
    if (best.v <= atk * u.v2P.w.bonus) return null;
  }
  // after moving: a smite on the planned attack's hits is worth keeping the bonus action for when it beats the best bonus option
  if (phase === 'post' && u.smiteA && choice && choice.p && choice.p.targets && choice.p.targets[0]) {
    const hold = this.v2SmiteHold(u, castCopy(choice.a, choice.p.castL), choice.p.targets[0]);
    if (hold > 0 && (!best || hold >= best.v)) return null;
  }
  return best;
};
/* Reckless Attack: advantage on its attacks this turn against advantage on everyone's attacks on it until its next turn */
Sim.prototype.v2Reckless = function (u, a, p) {
  const rk = u.actions.find(isReckless);
  if (rk && (a.man === 'grapple' || a.man === 'shove')) { a = this.manWeapon(u); if (!a || (a.targets || 1) < 2) return; }     // the Attack action's other swings (Phase 11)
  if (!rk || a.type !== 'atk' || a.useSaves || (a._range || 5) > 10 || !p || !p.targets[0] || p.targets[0] === u) return;
  if (u.buffs.some(b => b.data && b.data.condition === rk.buff.condition)) return;
  const mode = u.v2P.reckless;
  if (mode === 'never') return;
  if (mode !== 'always') {
    const t = p.targets[0], W = u.v2P.w, ctx = this.v2Ctx(u, 0);
    const gain = this.v2AdvGain(u, a, t) * (1 + this.kDpr(u, t) / W.dprScale);
    let extra = 0, incoming = 0;
    for (const ti of ctx.danger.info) if (this.distXY(u.x, u.y, ti.e) <= ti.reach && ti.p < 1) { extra += ti.dmg * (1 - ti.p) / (1 + ti.others); incoming += ti.dmg / (1 + ti.others); }
    // the extra hits could be the ones that drop it
    if (incoming + extra >= u.hp) extra *= W.recklessDrop;
    if (gain <= extra * W.recklessRisk * (1 + W.hurt * (1 - Math.max(0, u.hp / u.maxHp)))) return;
  }
  this.addBuff(u, u, rk, Object.assign({}, rk.buff, { duration: '1 round' }));
  this.ev('buff', `${u.name}: ${rk.name}`, { uid: u.uid });
};
/* Action Surge (ext.extraAction): one more action when it's worth the use */
Sim.prototype.v2Surge = function (u) {
  const s = u.surges.find(a => this.usable(u, a));
  if (!s || !this.enemiesOf(u).some(e => e.onBoard && this.alive(e))) return;
  const left = this.has(u, ['Restrained']) || u.grappledBy ? 0 : Math.max(0, this.speedOf(u) - (u._steps || 0) * 5);
  const tp = this.v2Turn(u, left, true, true);
  if (!tp || tp.mode !== 'act' || !tp.off || tp.off.t === u || (tp.off.pl.a.type !== 'atk' && tp.off.pl.a.type !== 'debuff')) return;
  if (tp.off.val <= this.v2PaceCost(u, s, tp.off.val)) { this.v2NotePacing(u, s); return; }
  this.spend(u, s);
  if (tp.path.length) { this.moveAlong(u, tp.path); if (u.dead || u.hp <= 0) return; }
  if (s.buff && (s.buff.damage || s.buff.toHit || s.buff.ac || s.buff.condition)) this.addBuff(u, u, s, s.buff);
  this.ev('buff', `${u.name} uses ${s.name}: one more action`, { uid: u.uid });
  const a = tp.off.pl.a, p = this.v2Aim(u, a, tp.off.t);
  if (!p) return;
  this.v2Say(u, tp);
  this.v2Reckless(u, a, p);
  this.spend(u, a);
  this.doAction(u, a, p);
};
Sim.prototype.v2NotePacing = function (u, a) {
  if (!this.record || u.notedPacing || u.team !== 'party' || !this.leftFor(u)) return;
  u.notedPacing = true;
  this.ev('intent', a ? `${u.name} holds ${a.name} back: it's worth more in a fight still to come` : `${u.name} holds its spell slots for a fight still to come`, { uid: u.uid });
};
/* after it moved: aim the planned action again, or the best other one from here */
Sim.prototype.v2Act = function (u, choice) {
  let a = choice.a, p = this.v2Aim(u, a, choice.p.targets[0], choice.p.castL);
  if (!p) {
    const ctx = this.v2Ctx(u, 0);
    let best = null;
    for (const b of u.actions) {
      if (b.actionSlot !== 0 || (b.ext && b.ext.teleport) || !this.usable(u, b) || !this.condOk(u, b)) continue;
      const q = this.v2Aim(u, b);
      if (!q || !q.targets[0]) continue;
      const v = this.v2AimValue(u, b, q, ctx);
      if (!best || v > best.v) best = { a: b, p: q, v };
    }
    if (!best) return null;
    a = best.a; p = best.p;
  }
  return { a, p };
};

})(typeof window !== 'undefined' ? window : globalThis);
