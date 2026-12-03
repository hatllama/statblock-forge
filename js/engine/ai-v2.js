/* TACTICAL ENGINE, part 8: AI v2 (file list and how the parts share names: js/engine/base.js).
   Who plays v2 (v2Eligible, v2Setup), casters and slot levels, downed and dead allies, pacing, danger, posture,
   what an option is worth (v2Value, v2SelfValue, v2AllyValue, v2Control), the Legendary Resistance burn plan,
   running concentration (v2Holding), friendly fire. Settings: ai-v2-data.js. Design: docs/ai-v2.md. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { rollDice, avgDice, INCAP, DANGER_CONDS, homeElsewhere, ADV_TARGET, ADV_SELF, sizeIdx, smiteOf, smiteDice, effectName, isHpPool, freqKind, Sim, areaSpec, isHideAction, bodyEdge, offBody, areaOnBody, AI_BASE, aiProfile, tierOf, tierProfile, DUR_WEIGHT, damageMultFor, AURA_IF, tMarksOn, concSpell, makeUnit, summonTemplate, typeOk, HAZARDS, HAZARD_BY_ID, FIRE, ESCAPE_ACT, upBuffed } = ENG;

const isReckless = a => (a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'buff' && a.target === 'self' && a.buff && a.buff.condition === 'Attacks and is attacked with Advantage';

/* every creature plays this AI: the party on the one profile (ext.aiProfile picks another), the monsters on their tier (docs/ai-v2.md "Phase 6 step 2").
   casterKind only says who stands at the back (backLine) */
/* stands at the back: a spellbook, and a full caster or no melee attack (a paladin or an Eldritch Knight is a front-liner) */
Sim.prototype.backLine = function (o) {
  return !!o.hasSpells && (o.casterKind === 'full' || !this.hasMelee(o));
};
Sim.prototype.v2Setup = function (u) {
  u._v2c = null;
  u.reviver = null;
  u.smiteA = null; u.smiteSeq = 0;
  u.smites = u.actions.filter(a => smiteOf(a));
  u.smiteA = u.smites[0] || null;     // Divine Smite and the other smites: riders on a hit, not bonus options (docs/ai-v2.md "Hybrids", "Phase 12")
  u._poolPick = new Map();                                  // Lay on Hands: the points v2 chose, per action and target
  u.reviver = u.isPC && u.slots ? u.actions.find(a => a.ext && a.ext.revivify && a._spell) || null : null;
  u.tier = !u.isPC ? tierOf(u.tpl) : null;      // monsters: their tier (docs/ai-v2.md)
  u.v2P = u.tier ? tierProfile(u.tier, u.tpl.ext && u.tpl.ext.aiProfile, u.tpl) : aiProfile(u.tpl.ext && u.tpl.ext.aiProfile);
  // a summon or companion plays on its owner's profile (its owner directs it) unless its own statblock names one (docs/ai-v2.md "Summons and companions")
  const ow = u.owner && this.byId ? this.byId[u.owner] : null, ox = u.tpl.ext || {};
  if (ow && ow.v2P && !(ox.aiTier || ox.aiProfile)) { u.v2P = ow.v2P; u.tier = ow.tier; }
  u.v2Start = new Map(u.uses);      // what it had when the fight started, for pacing
  u.v2Slots0 = slotLevels(u);
};

/* ---- casters: a spell at a chosen slot level ---- */
const slotLevels = u => u.slots ? u.slots.reduce((t, n, i) => t + n * (i + 1), 0) : 0;
// what the spell does cast at slot level L (upcast dice and targets folded in, as doAction will roll it)
function castCopy(a, L) {
  if (!(a._spell && a._spell.level) || !(L > a._spell.level)) return a;
  const k = L - a._spell.level, o = Object.assign({}, a);
  if (a.ext && a.ext.summon) o._L = L;            // a summon made at this level (v2SummonValue)
  if (a._spell.upcast) {
    const extra = Array(k).fill(a._spell.upcast).join(' + ');
    if (a.type === 'heal') o.amount = a.amount + ' + ' + extra;
    else if (a.type === 'atk') { o.dpr = a.dpr + ' + ' + extra; if (a.ext && a.ext.wtDpr) o.ext = Object.assign({}, a.ext, { wtDpr: a.ext.wtDpr + ' + ' + extra }); }
  }
  if (a._spell.upcastTargets) o.targets = (a.targets || 1) + a._spell.upcastTargets * k;
  if (a.ext && a.ext.upBuff) o.buff = upBuffed(a, L);
  if (a.ext && a.ext.burst && a.ext.burst.up) o.ext = Object.assign({}, o.ext, { burst: Object.assign({}, a.ext.burst, { dice: [a.ext.burst.dice].concat(Array(k).fill(a.ext.burst.up)).join(' + ') }) });
  if (a.ext && a.ext.dot) o.ext = Object.assign({}, o.ext, { dotAt: [a.ext.dot.dice].concat(a.ext.dot.upcast ? Array(k).fill(a.ext.dot.upcast) : []).join(' + ') });
  return o;
}
/* the slot levels worth weighing for a spell: its lowest free slot, and up to two higher ones when upcasting adds something.
   [0] for anything that takes no slot, [] when it can't be cast */
Sim.prototype.v2CastLevels = function (u, a) {
  if (!(a._spell && a._spell.level) || this.sustaining(u, a)) return [0];
  const L0 = this.slotFor(u, a._spell.level);
  if (L0 < 0) return [];
  const out = [L0];
  if (a._spell.upcast || a._spell.upcastTargets || (a.ext && (a.ext.upBuff || (a.ext.burst && a.ext.burst.up))) || smiteOf(a)|| (a.ext && a.ext.summon && (a.ext.summon.scale || a.ext.summon.countUp))) for (let l = L0 + 1; l <= 9 && out.length < 3; l++) if (u.slots[l - 1] > 0) out.push(l);
  return out;
};
/* Arcane Recovery & co.: the levels it will win back on a short rest still ahead today */
Sim.prototype.v2Recovery = function (u) {
  if (!u.recovery || u.recoveryUsed || u.slotReset === 'sr' || !this.leftFor(u)) return 0;
  const restAhead = u.recovery.anyBreak || (typeof this.fightsBeforeRest === 'number' && this.fightsBeforeRest < (this.encountersLeft || 0));
  return restAhead ? u.recovery.levels || 0 : 0;
};

/* ---- Revivify (docs/ai-v2.md, step 2.12 part B): a death makes a caster keep a slot; the fight's end spends it ---- */
const REVIVIFY_ROUNDS = 10;      // the rule: dead for no longer than a minute
const slotsFrom = (u, level) => u.slots ? u.slots.slice(level - 1).reduce((t, n) => t + n, 0) : 0;
/* the party's dead that Revivify can still reach: died this fight, within the minute */
Sim.prototype.revivable = function (team) {
  return this.units.filter(o => o.team === team && o.isPC && o.dead && !o.fled && o.diedFight === this.fightNo && this.round - o.diedRound <= REVIVIFY_ROUNDS);
};
/* who keeps a slot for whom: each of the dead goes to the caster with the most slots free, standing casters first. Worked out afresh, so a
   reserve goes away by itself once the ally is back, the minute is up, or another caster covers it */
Sim.prototype.reviveDuty = function (team) {
  const duty = new Map(), casters = this.units.filter(o => o.team === team && o.reviver && !o.dead);
  const free = o => slotsFrom(o, o.reviver._spell.level) - (duty.get(o.uid) || 0);
  for (const t of this.revivable(team).sort((p, q) => (q.dpr || 0) - (p.dpr || 0))) {
    const c = casters.filter(o => free(o) > 0).sort((p, q) => (q.hp > 0 ? 1 : 0) - (p.hp > 0 ? 1 : 0) || free(q) - free(p))[0];
    if (c) duty.set(c.uid, (duty.get(c.uid) || 0) + 1);
    if (c) (duty.who = duty.who || new Map()).set(c.uid, t);
  }
  return duty;
};
/* what u keeps for its dead: { n slots, their levels, the lowest level that casts it, t: the ally } or null */
Sim.prototype.v2Reserve = function (u) {
  if (!u.reviver) return null;
  const duty = this.reviveDuty(u.team), n = duty.get(u.uid);
  if (!n) return null;
  const min = u.reviver._spell.level;
  let levels = 0, want = n;
  for (let l = min; l <= 9 && want > 0; l++) { const k = Math.min(want, u.slots[l - 1]); levels += k * l; want -= k; }
  return { n, levels, min, t: duty.who.get(u.uid) };
};
/* would spending a slot of level L leave too few for the reserve? */
Sim.prototype.v2Eats = function (u, L) {
  const res = this.v2Reserve(u);
  return !!res && L >= res.min && slotsFrom(u, res.min) <= res.n;
};
/* will u's side fall well before it wins? Its standing HP over the foes' damage against the foes' HP over its damage, as fightInHand reads it.
   Not losing(): that is true whenever someone is dead, which is exactly when a reserve exists */
Sim.prototype.v2Doomed = function (u) {
  const mine = this.alliesOf(u).filter(o => this.alive(o) && o.onBoard), theirs = this.enemiesOf(u).filter(e => this.alive(e) && e.onBoard);
  const myDpr = mine.reduce((t, o) => t + o.dpr, 0) * 0.6, theirDpr = theirs.reduce((t, e) => t + this.kDpr(u, e), 0) * 0.6;
  const toWin = theirs.reduce((t, e) => t + this.kHp(u, e), 0) / Math.max(1, myDpr), toLose = mine.reduce((t, o) => t + o.hp, 0) / Math.max(1, theirDpr);
  return toLose * u.v2P.pacing.reviveDoom < toWin;
};
/* breaking the reserve: the ally's worth, little when the fight is lost anyway (a term: nobody casts Revivify after a defeat) */
Sim.prototype.v2KeepCost = function (u, res, L, F) {
  if (L < res.min || slotsFrom(u, res.min) > res.n) return 0;
  return this.v2KeepWorth(u, res, F);
};
Sim.prototype.v2KeepWorth = function (u, res, F) {
  const P = u.v2P.pacing;
  return (P.reviveLife + (res.t.dpr || 0) * P.reviveDay * (F === undefined ? this.leftFor(u) : F)) * (this.v2Doomed(u) ? P.losing : 1);
};
/* a caster left at 0 HP with a slot: someone standing spends a heal to wake it, inside the minute */
Sim.prototype.wakeReviver = function () {
  const d = this.units.find(o => o.reviver && !o.dead && o.hp <= 0 && slotsFrom(o, o.reviver._spell.level) > 0);
  if (!d) return;
  for (const h of this.units) {
    if (h.team !== d.team || !this.alive(h) || this.incap(h)) continue;
    const a = h.actions.find(o => o.type === 'heal' && (o.actionSlot === 0 || o.actionSlot === 1) && o.target !== 'self' && o._range !== 0 && !o.tempHP && !(o.ext && o.ext.aid) && this.usable(h, o));
    if (a) { this.spend(h, a); this.doActionInner(h, a, {}, {}, [d]); return; }
  }
};
/* the fight is won: each caster with a slot left brings back its dead, at 1 HP (the 300 gp diamond is assumed) */
Sim.prototype.endFightRevives = function () {
  for (const t of this.revivable('party').sort((p, q) => (q.dpr || 0) - (p.dpr || 0))) {
    const standing = () => this.units.filter(o => o.reviver && this.alive(o) && !this.incap(o) && slotsFrom(o, o.reviver._spell.level) > 0).sort((p, q) => slotsFrom(q, q.reviver._spell.level) - slotsFrom(p, p.reviver._spell.level))[0];
    if (!standing()) this.wakeReviver();
    const c = standing();
    if (!c) continue;
    const L = this.slotFor(c, c.reviver._spell.level);
    c.slots[L - 1]--;
    t.dead = false; t.hp = 1; t.deathS = 0; t.deathF = 0; t.stable = false; t.revived = (t.revived || 0) + 1;
    this.boardChanged();
    this.ev('heal', `${c.name} → ${t.name}: ${c.reviver.name}${L > c.reviver._spell.level ? ' (L' + L + ')' : ''}, +1 HP, back from the dead`, { uid: c.uid, target: t.uid });
  }
};

/* ---- layer 3: pacing. What one use of a limited ability costs, in points of damage ---- */
Sim.prototype.v2Pool = function (u, a, L) {
  if (isHpPool(a)) return null;                                          // Lay on Hands: its points are priced where v2 picks them (v2HpPool)
  if (a._spell) return a._spell.level ? { key: 'slots', reset: u.slotReset === 'sr' ? 'sr' : 'lr', n: L || this.slotFor(u, a._spell.level), slots: true } : null;
  const ex = a.ext || {};
  if (ex.resource && u.resMax && u.resMax[ex.resource]) { const r = u.resMax[ex.resource]; return { key: 'res:' + ex.resource, reset: r.reset === 'sr' ? 'sr' : 'lr', n: ex.resourceCost || 1 }; }
  const k = freqKind(a.freq);
  if (k === 'sr' || k === 'lr' || k === '1/day') return { key: a.id, reset: k === 'sr' ? 'sr' : 'lr', n: 1 };
  return null;
};
/* { base, tax }: a use costs base points, and gives up `tax` of what it's worth once this fight has had its share of
   the pool (so it has to be clearly better than the free option to be spent) */
Sim.prototype.v2Pace = function (u, a, L) {
  const pl = this.v2Pool(u, a, L);
  if (!pl || pl.n < 0) return { base: 0, tax: 0 };
  const P = u.v2P.pacing;
  let F = u.team === 'party' ? this.leftFor(u) : 0;                      // a monster's day is this fight
  // slots kept for Revivify are out of the pool, and taking one costs what the ally is worth
  const res = pl.slots ? this.v2Reserve(u) : null, kept = res ? res.levels : 0, keep = res ? this.v2KeepCost(u, res, pl.n, F) : 0;
  if (pl.reset === 'sr') F = Math.min(F, typeof this.fightsBeforeRest === 'number' ? this.fightsBeforeRest : P.srFights);
  // spell slots are one pool counted in slot levels (plus what Arcane Recovery will win back); anything else, in uses
  const base = pl.slots ? P.slot * pl.n * (1 + P.slotUp * (pl.n - 1)) : Math.max(4, u.dpr) * P.costPerUse * pl.n;
  // no fight ahead: a slot is still worth its best use later in this one, when the fight should outlast them
  if (!F) return { base: keep + base * (pl.slots ? Math.min(0.5, Math.max(P.lastFight, (u._v2c ? u._v2c.rounds : 3) * 3 / Math.max(1, slotLevels(u) - kept))) : P.lastFight) * (this.losing(u) ? P.losing : 1), tax: 0 };
  let left, start;
  if (pl.slots) { const rec = this.v2Recovery(u) - kept; left = slotLevels(u) + rec; start = (u.v2Slots0 !== undefined ? u.v2Slots0 : slotLevels(u)) + rec; }
  else { left = u.uses.get(pl.key) || 0; start = u.v2Start && u.v2Start.has(pl.key) ? u.v2Start.get(pl.key) : left; }
  let c = base * F / (F + 1), tax = start - left + pl.n > start / (F + 1) + 1e-9 ? P.overTax : 0;   // this fight has had its share
  if (this.losing(u)) { c *= P.losing; tax *= P.losing; }
  else if (this.fightInHand(u)) { c *= P.easyFight; tax = Math.max(tax, pl.slots ? P.slotEasyTax : P.easyTax); }
  return { base: c + keep, tax };
};
Sim.prototype.v2PaceCost = function (u, a, val, L) {
  const p = this.v2Pace(u, a, L);
  return p.base + p.tax * Math.max(0, val || 0);
};
/* a limited damage-cutting reaction (Stone's Endurance): only on a hit that uses most of it, or that would drop it,
   and is worth the use (at-will ones like Uncanny Dodge go to the first hit) */
Sim.prototype.v2ReactOk = function (u, r, dmg, src, info) {
  if (!this.v2Pool(u, r)) return this.reactCutNow(u, r, dmg, src, info);       // at will: this hit, or a bigger one still to come
  const P = u.v2P.pacing, mult = typeof r.buff.damageTakenMultiplier === 'number' ? r.buff.damageTakenMultiplier : 1, cut = avgDice(r.buff.damageReduction || 0);
  const after = Math.floor(Math.max(0, dmg * mult - cut)), drops = dmg >= u.hp && after < u.hp;
  const full = cut ? cut : dmg * (1 - mult);                                // what a use can save at best
  if (!drops && dmg - after < full * P.reactFull) return false;
  const saved = (dmg - after) * (drops ? P.reactDrop : 1);
  return saved > this.v2PaceCost(u, r, saved);
};

/* ---- what the turn looks like from where it stands: foes, danger, the fight's length, the posture ---- */
Sim.prototype.v2Danger = function (u, foes, myTeam) {
  const blindTo = this.kModeFor(u) !== 'open', W = (u.v2P || AI_BASE).w;
  // soak (docs/ai-v2.md "Drawing fire"): a damage-cutting reaction it has ready takes one hit a round down
  const cutR = (W.soakCut || W.drawFire) && u.reaction ? this.reactFind(u, 'cut', 'damage', { roll: true }) : null;
  const blindHit = o => Math.min(1, Math.max(0.3, (21 + 5 - o.baseAC) / 20)) / 0.65;
  const bestOn = (e, o) => { let d = 0; for (const a of e.actions) if (a.actionSlot === 0 && a.type === 'atk' && this.usable(e, a) && !(a.ext && a.ext.swallow)) d = Math.max(d, this.expected(e, a, o)); return d; };
  const info = foes.filter(e => !this.incap(e) && e.hp > 0).map(e => {
    let dmg = 0, reach = 5, p = Math.min(0.95, Math.max(0.05, (21 + 5 - this.ac(u)) / 20)), hitDmg = 0, pAny = 0;
    if (blindTo) { dmg = this.kDpr(u, e) * blindHit(u); reach = this.kReach(u, e); hitDmg = dmg; pAny = 0.5; }
    else for (const a of e.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || !this.usable(e, a) || (a.ext && a.ext.swallow)) continue;
      const d = this.expected(e, a, u);
      if (d > dmg) {
        dmg = d; reach = Math.max(5, a._range || 5); p = a.useSaves ? 1 : this.hitChance(e, u, a);
        const n = a.targets || 1;
        if (a.useSaves) { hitDmg = 0; pAny = 0; } else { hitDmg = d / Math.max(0.05, p * n); pAny = 1 - Math.pow(1 - p, n); }   // one hit's damage, the chance one lands
      }
    }
    const move = e.grappledBy || this.has(e, ['Restrained']) ? 0 : this.speedOf(e);
    const near = myTeam.filter(o => o !== u && this.dist(o, e) <= move + reach), others = near.length;
    // draw: what this enemy deals our creatures in its reach, the mean over them (what one more body beside them takes off them, ÷ (N + 1))
    let allyDmg = 0;
    if (W.drawFire && others) { for (const o of near) allyDmg += blindTo ? this.kDpr(u, e) * blindHit(o) : bestOn(e, o); allyDmg /= others; }
    let cutRaw = 0;
    if (cutR && hitDmg > 0) {
      const mult = typeof cutR.buff.damageTakenMultiplier === 'number' ? cutR.buff.damageTakenMultiplier : 1, red = avgDice(cutR.buff.damageReduction || 0);
      cutRaw = pAny * Math.min(hitDmg, Math.max(hitDmg * (1 - mult), red));
    }
    // the draw is what the others take more than u would in their place (its cut counted): only a harder target draws fire worth having
    const cut = cutRaw * W.soakCut;
    allyDmg = Math.max(0, allyDmg - W.drawHard * Math.max(0, dmg - cutRaw));
    const aura = e.actions.filter(a => (a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'atk' && this.usable(e, a)).map(a => ({ r: Math.max(5, a._range || 10), d: this.expected(e, a, u) }));
    // a known aura trait that hurts a foe starting its turn within reach (C2, nearTurnStart; vocab.auraDmg)
    const VA = (u.v2P || AI_BASE).vocab.auraDmg;
    if (e.traits && e.traits.nearTurnStart && VA) for (const tr of this.kTraits(u, e, 'nearTurnStart')) {
      const w = tr.if.find(c => c && 'within' in c);
      if (!w || !tr.if.every(c => c && Object.keys(c).every(k => AURA_IF[k])) || !this.tCond(e, tr.if.filter(c => !('within' in c)), { tgt: u })) continue;
      for (const x of tr.do) if (x.damage && (x.damage.to || 'other') === 'other') aura.push({ r: w.within, d: this.v2TraitDmg(u, x.damage) * VA });
    }
    let zone = null;
    if (this.T.any && reach <= 10) {
      const rm = this.reachMap(e, move), r = Math.round(reach / 5), Wd = this.W, Hd = this.H;
      zone = new Uint8Array(Wd * Hd);
      for (let i = 0; i < rm.dist.length; i++) {
        if (rm.dist[i] < 0) continue;
        const cx = i % Wd, cy = (i / Wd) | 0, ch = this.T.h[i];
        for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= Wd || ny >= Hd) continue;
          const n = nx + ny * Wd;
          if (Math.abs(this.T.h[n] - ch) <= r) zone[n] = 1;
        }
      }
    }
    return { e, dmg, p, reach: move + reach, others, aura, zone, allyDmg, cut };
  });
  // the share of an enemy's round that falls on this square (0 when it can't reach it)
  const shareAt = (ti, x, y, d) => ti.zone ? (ti.zone[x + y * this.W] ? 1 : 0) : d <= ti.reach ? (this.T.any && !this.losB(ti.e.x, ti.e.y, ti.e.n, x, y, u.n) ? 0.4 : 1) : 0;
  // light and sight (docs/ai-v2.md "Phase 10"): a foe's attack rolls on this square with the Advantage / Disadvantage the sight there gives,
  // against the sight where u stands now: only the difference a move makes (a blinded creature is as unseen on every square), × light.sightDanger
  const Lg = (u.v2P || AI_BASE).light, sightD = this.sightOn() && Lg.sightDanger ? Lg : null;
  const sMult = (adv, dis) => adv && !dis ? Lg.advMult : dis && !adv ? Lg.disMult : 1;
  if (sightD) for (const ti of info) ti.nowM = ti.p >= 1 && !blindTo ? 1 : sMult(!this.sees(u, ti.e), !this.kSees(u, ti.e, u));
  // (no line at all is shareAt's business: only a square it has a line to changes here)
  const sightAt = (ti, x, y) => (ti.p >= 1 && !blindTo) || !this.losB(ti.e.x, ti.e.y, ti.e.n, x, y, u.n, true) ? 1 : 1 + (sMult(!this.canSee(x, y, ti.e, u, true), !this.kSeesAt(u, ti.e, x, y, u.n)) / ti.nowM - 1) * sightD.sightDanger;
  // painted hazards (docs/ai-v2.md "Map features"): what a hazard square does to u (its dice through u's own resistances), and a fuel square the
  // fire may reach before its next turn (1 − (1 − spread)^burning neighbours, × map.fireNext); on the map for both sides, so read directly
  const Mp = (u.v2P || AI_BASE).map, hzE = this.T.anyHz && !(u.alt > 0 && this.airborne(u)) ? this.v2HazardMap(u, Mp) : null;
  const hzAt = (x, y) => {
    if (un === 1) return hzE[x + y * this.W];
    let m = 0;
    for (let j = 0; j < un; j++) for (let i = 0; i < un; i++) { const p = x + i, q = y + j; if (p < this.W && q < this.H && hzE[p + q * this.W] > m) m = hzE[p + q * this.W]; }
    return m;
  };
  // a walk through hazards: each kind once (the worst square of it on the way), × map.hazardPath
  const haz = path => {
    if (!hzE || !path || !path.length) return 0;
    const worst = {};
    for (const st of path) for (let j = 0; j < un; j++) for (let i = 0; i < un; i++) {
      const p = st.x + i, q = st.y + j;
      if (p >= this.W || q >= this.H) continue;
      const k = p + q * this.W, id = this.T.hz[k];
      if (id && hzE[k] > (worst[id] || 0)) worst[id] = hzE[k];
    }
    let c = 0;
    for (const id in worst) c += worst[id];
    return c * Mp.hazardPath;
  };
  const at = (x, y) => {
    let t = 0, soak = 0;
    for (const ti of info) {
      const d = this.distXY(x, y, ti.e), s0 = shareAt(ti, x, y, d), s = s0 && sightD ? s0 * sightAt(ti, x, y) : s0;
      if (s) { t += ti.dmg / (1 + ti.others) * s; if (ti.cut) soak = Math.max(soak, ti.cut / (1 + ti.others) * s); }
      for (const au of ti.aura) if (d <= au.r) t += au.d;
    }
    return Math.max(0, t - soak) + (hzE ? hzAt(x, y) * Mp.hazardStay : 0);
  };
  // drawing fire (docs/ai-v2.md "Drawing fire"): the damage the enemies reaching this square would have dealt our creatures in their reach,
  // ÷ (N + 1) each, × drawFire: what one more body there takes off the others
  const draw = (x, y) => {
    if (!W.drawFire) return 0;
    let t = 0;
    for (const ti of info) if (ti.allyDmg > 0) { const s = shareAt(ti, x, y, this.distXY(x, y, ti.e)); if (s) t += ti.allyDmg / (1 + ti.others) * s; }
    return t * W.drawFire;
  };
  /* the enemy area attacks it knows of, priced in expected HP (docs/ai-v2.md, breath and cone spacing): for each, the chance it is ready on
     that enemy's next turn × the damage to one creature caught × what this square adds to our creatures caught, (2 (M1 − 1) + 1) / N:
     it picks a group of us in proportion to its size, M1 = u's group here, N = how many of us it can reach.
     Aims: a cone, line or adjacent cube from each square on the edge of the enemy's body × 8 directions; a sphere or set-down cube centred on
     one of us (or on the square itself) within its range + move; an emanation round its body. */
  const un = u.n || 1;
  const mine = myTeam.filter(o => o !== u && o.onBoard && !o.dead && o.hp > 0);
  const caughtBy = (spec, px, py, ax, ay) => { let c = 0; for (const o of mine) if (areaOnBody(spec, px, py, ax, ay, o.x, o.y, o.n || 1)) c++; return c; };
  const areas = [];
  for (const e of foes) if (!this.incap(e)) for (const ar of this.kAreasNext(u, e)) {
    const P = Math.min(1, ar.ready * W.areaUse), per = ar.dmg * W.areaSave;
    if (!(P * per > 0)) continue;
    const spec = { shape: ar.shape, size: ar.size, width: ar.width || 5, placed: !!ar.placed }, n = Math.max(1, Math.round(ar.size / 5)), en = e.n || 1;
    const A = { e, spec, P, per, aims: [], n, point: false, far: 0 };
    // it can move first: a group of us anywhere it can reach is one aim (allies within a cone's length less 5 ft, half a line's, a burst's
    // radius or an emanation's width, body to body)
    const mv = e.grappledBy || this.has(e, ['Restrained']) ? 0 : this.speedOf(e);
    A.grp = Math.max(1, Math.round((ar.shape === 'sphere' ? ar.size : ar.shape === 'emanation' ? ar.size * 2 + 5 * (en - 1) : ar.shape === 'cube' ? ar.size : ar.shape === 'cone' ? ar.size - 5 : ar.size / 2) / 5));
    A.reach = Math.round(((ar.shape === 'sphere' || ar.placed ? ar.range : 0) + mv + ar.size + 5) / 5);
    // how many of the others are within the group's reach of u's body on each square: one map per area, built the first time it is asked
    let gm = null;
    const grpOf = (x, y) => {
      if (!gm) {
        const Wd = this.W, Hd = this.H, g = A.grp;
        gm = new Uint8Array(Wd * Hd);
        for (const o of mine) {
          const on = o.n || 1;
          for (let yy = Math.max(0, o.y - g - un + 1); yy <= Math.min(Hd - 1, o.y + on - 1 + g); yy++) for (let xx = Math.max(0, o.x - g - un + 1); xx <= Math.min(Wd - 1, o.x + on - 1 + g); xx++) gm[xx + yy * Wd]++;
        }
      }
      return gm[x + y * this.W];
    };
    A.grpOf = grpOf;
    A.N = 1;                                                           // of us in its reach, u included (u is counted only where it stands in reach)
    for (const o of mine) if (this.gapTo(o.x, o.y, o.n || 1, e) <= A.reach) A.N++;
    if (ar.shape === 'cone' || ar.shape === 'line' || (ar.shape === 'cube' && !ar.placed)) {
      for (const [px, py] of en > 1 ? bodyEdge(e.x, e.y, en) : [[e.x, e.y]]) for (let k = 0; k < 8; k++) {
        const sx = Math.round(Math.cos(k * Math.PI / 4)), sy = Math.round(Math.sin(k * Math.PI / 4)), ax = px + sx * n, ay = py + sy * n;
        if (en > 1) { const off = offBody(spec, px, py, sx, sy, e.x, e.y, en); if (off === false || (off === null && areaOnBody(spec, px, py, ax, ay, e.x, e.y, en))) continue; }
        A.aims.push({ px, py, ax, ay, c: caughtBy(spec, px, py, ax, ay) });
      }
      A.far = (ar.size + 5) / 5;                                     // squares from its body beyond which no aim reaches
    } else if (ar.shape === 'emanation') {
      spec.bn = en;
      A.aims.push({ px: e.x, py: e.y, ax: e.x, ay: e.y, c: caughtBy(spec, e.x, e.y, e.x, e.y) });
      A.far = n + 1;
    } else {
      // a burst set down at a point: centred on one of us, within its range + the move to get there
      A.point = true; A.reachFt = ar.range + (e.grappledBy || this.has(e, ['Restrained']) ? 0 : this.speedOf(e));
      for (const o of mine) if (this.gapTo(o.x, o.y, 1, e) * 5 <= A.reachFt) A.aims.push({ px: o.x, py: o.y, ax: o.x, ay: o.y, c: caughtBy(spec, o.x, o.y, o.x, o.y) });
    }
    areas.push(A);
  }
  const spC = new Map();
  const spacing = (x, y) => {
    if (!areas.length) return 0;
    const key = x + y * this.W;
    let pen = spC.get(key);
    if (pen !== undefined) return pen;
    pen = 0;
    for (const A of areas) {
      if (this.gapTo(x, y, un, A.e) > A.reach) continue;
      let M1 = 1 + A.grpOf(x, y);
      for (const am of A.aims) if (am.c + 1 > M1 && areaOnBody(A.spec, am.px, am.py, am.ax, am.ay, x, y, un)) M1 = am.c + 1;
      if (A.point && this.gapTo(x, y, 1, A.e) * 5 <= A.reachFt) M1 = Math.max(M1, 1 + caughtBy(A.spec, x, y, x, y));
      // it picks a group of us in proportion to its size (N of us in reach): what u adds to our expected creatures caught, (M1² − (M1 − 1)²) / N
      pen += A.P * A.per * (2 * (M1 - 1) + 1) / A.N;
    }
    spC.set(key, pen);
    return pen;
  };
  const adjC = new Map(), hitC = new Map();
  const oaFoes = foes.filter(e => e.reaction && !e.noOA && !this.incap(e) && this.meleeReach(e) > 0);
  // the same test as adjacentEnemies, on the few foes close enough to matter
  const adjAt = (x, y) => {
    const k = x + y * this.W;
    let l = adjC.get(k);
    if (!l) {
      const zm = (this.T.anyH ? this.T.h[k] : 0) + (u.alt || 0);
      l = oaFoes.filter(e => { const r = this.meleeReach(e); const g = this.gapTo(x, y, u.n, e); return g * 5 <= r && Math.max(g, Math.abs(this.zOf(e) - zm)) * 5 <= r && this.losB(e.x, e.y, e.n, x, y, u.n); });
      adjC.set(k, l);
    }
    return l;
  };
  const oaHit = e => {
    let v = hitC.get(e);
    if (v === undefined) {
      const a = e.actions.find(o => o.type === 'atk' && !o.useSaves && o.actionSlot === 0 && o._range <= 10 && !(o.ext && o.ext.swallow));
      v = !a ? 0 : blindTo ? this.kDpr(u, e) * 0.4 : this.expected(e, Object.assign({}, a, { targets: 1 }), u);
      hitC.set(e, v);
    }
    return v;
  };
  const oa = path => {
    if (!path.length) return 0;
    let cost = 0, cx = u.x, cy = u.y;
    const used = new Set();
    for (const st of path) {
      for (const e of adjAt(cx, cy)) {
        if (used.has(e) || this.distXY(st.x, st.y, e) <= this.meleeReach(e)) continue;
        cost += oaHit(e); used.add(e);
      }
      cx = st.x; cy = st.y;
    }
    return cost;
  };
  // a flyer changing height beside a foe leaves its reach too (settleAltitude); z = the height it goes to, over the ground there
  const altOa = (x, y, z) => {
    let cost = 0;
    const zm = (this.T.anyH ? this.T.h[x + y * this.W] : 0) + z;
    for (const e of adjAt(x, y)) if (Math.max(this.gapTo(x, y, u.n, e), Math.abs(this.zOf(e) - zm)) * 5 > this.meleeReach(e)) cost += oaHit(e);
    return cost;
  };
  return { info, at, draw, spacing, oa, altOa, haz, hzOn: !!hzE };
};
Sim.prototype.v2Ctx = function (u, speed) {
  const key = this.turnSeq + ':' + (this.posVer || 0) + ':' + speed + ':' + u.hp + ':' + u.buffs.length + ':' + this.units.reduce((t, o) => t + (o.hp > 0 ? 1 : 0), 0);
  if (u._v2c && u._v2c.key === key) return u._v2c;
  const foes = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e));
  const pol = u.v2P.finishDowned;
  const downed = pol === 'never' ? [] : this.enemiesOf(u).filter(e => e.onBoard && !e.dead && e.hp <= 0 && e.isPC && (pol === 'always' || e.downs >= 2));
  const myTeam = this.alliesOf(u).filter(o => o.onBoard && this.alive(o));
  const danger = this.v2Danger(u, foes, myTeam);
  const myDpr = myTeam.reduce((t, o) => t + (o.dpr || 0), 0) * 0.6;
  // (a known revive, C1, is more hit points to get through: vocab.revive)
  const rounds = Math.max(1, Math.min(8, foes.reduce((t, e) => t + this.kHp(u, e) + (e.traits && e.traits.afterDamaged && u.v2P.vocab.reviveHp ? this.kRevive(u, e) * u.v2P.vocab.reviveHp : 0), 0) / Math.max(1, myDpr)));
  const proj = foes.reduce((t, e) => t + this.kDpr(u, e), 0) * 0.6 / Math.max(1, myTeam.length);
  // its main attack against the nearest foe: hits per round, for buffs that add damage per hit
  const near = foes.slice().sort((p, q) => this.dist(u, p) - this.dist(u, q))[0];
  let main = null;
  for (const a of u.actions) if (a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && this.usable(u, a) && near) {
    const e = this.expected(u, a, near);
    if (!main || e > main.e) main = { a, e, p: this.hitChance(u, near, a), n: a.targets || 1, melee: (a._range || 5) <= 10 };
  }
  const ctx = { key, speed, foes, pool: foes.concat(downed), myTeam, danger, rounds, incoming: Math.max(danger.at(u.x, u.y), proj), main,
                focusDpr: Math.max(4, myDpr * 1.5 / Math.max(1, foes.length)), press: new Map() };
  ctx.posture = this.v2Posture(u, ctx, speed);
  u._v2c = ctx;
  return ctx;
};
/* the points the posture's target gets; a caster or healer pick is weighed by w.keyPick (the Targets slider) */
Sim.prototype.v2PostPick = function (u, post) {
  return u.v2P.w.pick * (post.key ? u.v2P.w.keyPick : 1);
};
/* ---- layer 1: posture ---- */
Sim.prototype.v2Posture = function (u, ctx, speed) {
  const P = u.v2P.posture, hp = Math.max(0, u.hp) / u.maxHp;
  // falling back only helps with someone to patch it up, or a way to keep fighting from range faster than they close
  if (hp <= P.retreatHp && speed > 0 && ctx.danger.at(u.x, u.y) >= u.hp * P.retreatDanger) {
    const healer = ctx.myTeam.some(o => o !== u && !this.incap(o) && o.actions.some(a => a.type === 'heal' && a.target !== 'self' && a._range !== 0 && this.usable(o, a)));
    const kite = u.actions.some(a => a.actionSlot === 0 && a.type === 'atk' && (a._range || 5) > 15 && this.usable(u, a)) &&
      ctx.foes.every(e => this.meleeReach(e) === 0 || this.speedOf(e) < speed);
    if (healer || kite) return { kind: 'retreat', kite: !healer };
  }
  const heal = u.actions.find(a => (a.actionSlot === 0 || a.actionSlot === 1) && a.type === 'heal' && (a.target === 'self' || a._range === 0) && this.usable(u, a) && this.condOk(u, a) && this.healNeeded(u, a, u));
  if (hp <= P.recoverHp && heal) return { kind: 'recover', heal };
  const atks = u.actions.filter(a => a.actionSlot === 0 && a.type === 'atk' && this.usable(u, a) && this.condOk(u, a));
  const inReach = t => atks.filter(a => this.dist(u, t) - Math.max(5, a._range || 5) <= speed);
  const near = ctx.foes.filter(t => inReach(t).length);
  if (!near.length) return { kind: 'advance' };
  // someone in the face of our back line (a caster's dagger doesn't make it a bodyguard)
  if (this.hasMelee(u) && !this.backLine(u)) {
    let best = null, bv = 0, ally = null;
    for (const o of ctx.myTeam) {
      if (o === u || (this.hasMelee(o) && !this.backLine(o) && o.hp >= o.maxHp * P.protectAllyHp)) continue;
      for (const e of this.adjacentEnemies(o, o.x, o.y)) if (near.includes(e) && this.kDpr(u, e) > bv) { bv = this.kDpr(u, e); best = e; ally = o; }
    }
    if (best) return { kind: 'protect', t: best, ally };
  }
  // their healers and casters, then whatever it can drop this turn, then the softest target
  const pickBy = (list, held) => { let o = null, ov = 0; for (const t of list) { const v = (this.kDpr(u, t) + 1 + (held ? this.kHeld(u, t) / ctx.rounds : 0)) / Math.max(1, this.kHp(u, t)); if (v > ov) { ov = v; o = t; } } return o; };
  // their caster or healer: what it brings a round, and what it holds (slots kept for later, its concentration: kHeld) over the fight's rounds
  const key = pickBy(near.filter(t => this.kCaster(u, t) || this.kHeals(u, t)), true);
  if (key) return { kind: 'focus', t: key, key: true };
  let fin = null;
  for (const t of near) {
    const e = Math.max(...inReach(t).map(a => this.expected(u, a, t)));
    if (e >= this.kHp(u, t) * P.finishAt && (!fin || this.kDpr(u, t) > this.kDpr(u, fin))) fin = t;
  }
  if (fin) return { kind: 'finish', t: fin };
  const avgMax = ctx.foes.reduce((t, e) => t + this.kMax(u, e), 0) / Math.max(1, ctx.foes.length);
  const soft = pickBy(near.filter(t => ctx.foes.length > 1 && this.kMax(u, t) <= avgMax * P.squishyHp));
  if (soft) return { kind: 'focus', t: soft };
  return { kind: 'engage' };
};

/* ---- layer 2: what one use of an action on one target is worth (where it stands is scored separately) ---- */
Sim.prototype.v2PoolFor = function (u, a, ctx) {
  if (a.man) return this.v2ManPool(u, a, ctx);          // grapple, shove, Help, escape (Phase 11)
  if (a.target === 'self' || a._range === 0) return (this.alreadyHas(a, u) || !this.healNeeded(u, a, u)) ? [] : [u];
  // heals and buffs on its own side: who could use it (never a full-HP ally; a downed one for a heal)
  if (a.type === 'heal') return this.alliesOf(u).filter(o => o.onBoard && !o.dead && ((a.ext && a.ext.aid) || o.hp < o.maxHp) && (a.condition !== 'ally at 0 HP' || o.hp <= 0) && this.healNeeded(u, a, o));
  if (a.ext && a.ext.stabilize) return this.alliesOf(u).filter(o => o.onBoard && !o.dead && o.hp <= 0 && !o.stable);
  if (a.ext && a.ext.cure) return this.alliesOf(u).filter(o => o !== u && o.onBoard && !o.dead && this.curable(a, o).length);
  if (a.type === 'buff') return this.alliesOf(u).filter(o => o.onBoard && this.alive(o) && !this.alreadyHas(a, o) && !o.buffs.some(b => b.id === a.id && b.src === u.uid));
  if (a.type !== 'atk' && a.type !== 'debuff') return [];
  if (a.ext && a.ext.arcOf) { const t = u.arc && this.byId[u.arc.t]; return t && t.onBoard && !t.dead ? [t] : []; }      // the arc's one creature
  let p = (a.type === 'atk' ? ctx.pool : ctx.foes).filter(e => !this.alreadyHas(a, e) && !this.charmedBy(u, e) && !this.isHidden(e));      // Charmed: not the charmer; a hidden foe's square is unknown (Phase 10)
  if (a.ext && a.ext.swallow) { const mx = sizeIdx(a.ext.swallow.maxSize, 2); p = p.filter(t => t.grappledBy === u.uid && sizeIdx(t.size, 2) <= mx); }
  const types = a.ext && Array.isArray(a.ext.targetTypes) && a.ext.targetTypes.length ? a.ext.targetTypes.map(x => String(x).toLowerCase()) : null;
  if (types) p = p.filter(t => types.includes(String(t.isPC ? 'humanoid' : (t.tpl.type || '')).toLowerCase()));
  if (a.ext && a.ext.targetIf === 'concentrating') p = p.filter(t => t.concentrating);     // Stale Memory: only a creature holding a spell is a target (a rule)
  return p;
};
Sim.prototype.v2AdvGain = function (u, a, t) {
  const e0 = this.expected(u, a, t);
  u.buffs.push({ id: '__v2adv', data: { condition: 'Attacks with Advantage' } });
  let e1;
  try { e1 = this.expected(u, a, t); } finally { u.buffs = u.buffs.filter(b => b.id !== '__v2adv'); }
  // advantage also unlocks Sneak Attack when no ally stands next to the target
  if (u.sneak && a.ext && a.ext.sneak && u.saSeq !== this.turnSeq && !this.featureAdv(u, t) && !this.alliesOf(u).some(o => o !== u && o.onBoard && this.alive(o) && this.dist(o, t) <= 5))
    e1 += avgDice(u.sneak.dice) * 0.6 * this.hitChance(u, t, a) * this.kMult(u, a, t);
  return Math.max(0, e1 - e0);
};
Sim.prototype.v2SelfValue = function (u, a, ctx, plan) {
  const W = u.v2P.w;
  if (a.type === 'heal') {
    if (!this.healNeeded(u, a, u)) return -Infinity;
    if (isHpPool(a)) return this.v2HpPool(u, a, u, ctx);
    const amt = avgDice(a.amount);
    if (a.tempHP) {
      // Armor of Agathys: cold damage back at whoever hits it while the temporary HP last
      const back = a.ext && a.ext.retaliate ? a.ext.retaliate.dmg * 0.6 * ctx.foes.filter(e => this.meleeReach(e) > 0 && this.dist(e, u) <= 15).length : 0;
      return Math.max(0, amt - (u.temp || 0)) * 0.7 + back;
    }
    let v = Math.min(amt, u.maxHp - Math.max(0, u.hp)) * (u.hp < u.maxHp * 0.5 ? 1.1 : 0.4);
    if (ctx.posture.kind === 'recover' || ctx.posture.kind === 'retreat') v += W.recover;
    return v;
  }
  if (a.type === 'buff' && a.ext && a.ext.coin) return u.buffs.some(b => b.id === a.id + ':coin') ? -Infinity : this.v2CoinValue(u, a, ctx, plan);
  if (a.ext && a.ext.summon) return this.v2SummonValue(u, a, ctx);          // docs/ai-v2.md "Summons and companions"
  if (a.ext && a.ext.command) return this.v2CommandValue(u, a, ctx);
  if (a.type !== 'buff' || isHideAction(a) || this.alreadyHas(a, u) || (u.buffs.some(b => b.id === a.id && b.src === u.uid) && !this.markLoose(u, a))) return -Infinity;
  if (u.buffs.some(b => b.id !== a.id && effectName(b.name) === effectName(a.name))) return -Infinity;     // the same effect doesn't stack
  // what it adds over the rounds it lasts
  const b = a.buff || {}, R = b.duration === 'entire encounter' ? ctx.rounds : 1;
  const m = ctx.main, hits = m ? m.n * m.p : 0, inc = ctx.incoming;
  let v = 0, typed = false;
  if (b.damage !== undefined && b.damage !== '') {
    if (a.ext && a.ext.mark) {         // Hunter's Mark / Hex: the dice on one foe, for as long as it lives, then a bonus action to move it (docs/ai-v2.md "Phase 8", 3)
      const pk = this.markPick(u, a, ctx);
      if (!pk) return -Infinity;
      v += avgDice(b.damage) * hits * pk.rounds;
    } else v += avgDice(b.damage) * (b.duration === 'until next attack made' ? (m ? m.p : 0) : hits * R);
  }
  if (b.toHit !== undefined && b.toHit !== '') v += avgDice(b.toHit) * 0.05 * (m ? m.e / Math.max(0.05, m.p) : 0) * R;
  if (typeof b.damageMultiplier === 'number') v += Math.max(0, b.damageMultiplier - 1) * (m ? m.e : 0) * R;
  if (b.condition === 'Attacks with Advantage' && m) v += this.v2AdvGain(u, m.a, ctx.foes[0] || u) * R;
  if (a.ext && a.ext.resist) {
    const types = [].concat(a.ext.resist).map(t => String(t).toLowerCase());
    // Rage: physical damage halved; a resistance to another type (Potion of Fire Resistance) by the share of the foes' damage of that type
    if (!W.resistTyped || types.every(t => t === 'bludgeoning' || t === 'piercing' || t === 'slashing')) v += inc * 0.5 * 0.8 * R;
    else { v += inc * 0.5 * this.kTypeShare(u, ctx.foes, types) * W.resistTyped * R; typed = true; }
  }
  if (b.ac !== undefined && b.ac !== '') v += avgDice(b.ac) * 0.05 * inc * 1.5 * R;
  if (typeof b.damageTakenMultiplier === 'number') v += Math.max(0, 1 - b.damageTakenMultiplier) * inc * R;
  if (b.damageReduction !== undefined) v += Math.min(inc, avgDice(b.damageReduction)) * 0.5 * R;
  if (b.condition === 'Is attacked with Disadvantage') v += inc * 0.4 * R;
  if (b.condition === 'Invisible') {
    // unseen (docs/ai-v2.md "Phase 10"): the foes' attacks with Disadvantage, its own with Advantage; Invisibility (breakOnAct) lasts until its
    // next attack: one round of each
    const Ri = a.ext && a.ext.breakOnAct ? 1 : R;
    v += inc * 0.4 * Ri + (m ? this.v2AdvGain(u, m.a, ctx.foes[0] || u) * Ri : 0);
  }
  if (a.ext && (a.ext.haste || a.ext.extraSwings || a.ext.atkPen || a.ext.guardTypes || a.ext.heroism)) v += this.v2SpellExtra(u, a.ext, u, ctx, false) * R;
  if (a.ext && a.ext.rollField) return v + this.v2FieldValue(u, a, ctx);      // a d20 field (docs/ai-v2.md "Sevrin Vauquelin"): its own term, never the flat fallback
  if (!v && !typed && !b.condition && !b.damage && !b.toHit) v = this.effectValue(b, u, false, u);   // a typed resistance worth nothing here is worth nothing
  return v;
};
/* ---- summons and companions (docs/ai-v2.md "Summons and companions"; weights AI_BASE.summon) ---- */
/* what one creature o of u's side adds in a round: its best attack's expected damage on the foe it is worth most against (capped near that
   foe's HP, × how dangerous the foe is), as any damage option is valued; moves: only foes it can get to with that many moves (1 this turn, 2 a Dash) */
Sim.prototype.v2SummonRound = function (u, o, ctx, moves) {
  const W = u.v2P.w, mv = moves ? this.speedOf(o) * moves : 0;
  let per = 0;
  for (const f of o.actions) {
    if (f.actionSlot !== 0 || f.type !== 'atk') continue;
    for (const t of ctx.foes) {
      if (moves && this.dist(o, t) - Math.max(5, f._range || 5) > mv) continue;
      const v = Math.min(this.expected(o, f, t), this.kHp(u, t) + W.overkill) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage;
      if (v > per) per = v;
    }
  }
  return per;
};
/* the rounds n such creatures with hp each are expected to act: the fight's rounds left (ctx.rounds), at most `left`, at most the rounds
   they live while drawing their share of the foes' damage (summon.draw × n ÷ our creatures + n); also the damage they soak in that time */
Sim.prototype.v2SummonLife = function (u, n, hp, ctx, left) {
  const S = u.v2P.summon;
  const foeDpr = ctx.foes.reduce((s, e) => s + this.kDpr(u, e), 0) * 0.6;
  const drawn = foeDpr * Math.min(1, S.draw * n / Math.max(1, ctx.myTeam.length + n));
  const life = drawn > 0 ? n * hp / drawn : Infinity;
  const R = Math.min(ctx.rounds, left);
  const rounds = Math.max(0, Math.min(R, life + S.lifeBase));
  return { rounds, soak: Math.min(n * hp, drawn * R) };
};
/* casting a summon (ext.summon): what its creatures add as damage over the rounds they act, × concKeep for concentration, and the damage
   they soak for the rest of us (× summon.soak, valued as healing), × summon.value. Made at the slot level weighed (castCopy's _L) */
Sim.prototype.v2SummonValue = function (u, a, ctx) {
  const S = u.v2P.summon, W = u.v2P.w, def = a.ext.summon;
  if (!S.value) return -Infinity;
  const base = a._spell ? a._spell.level : (+def.level || 0), L = a._L || base, k = Math.max(0, L - base);
  const n = Math.max(1, Math.floor((+def.count || 1) + (+def.countUp || 0) * k));
  if (!u._sumProxy) u._sumProxy = new Map();
  const key = a.id + '|' + L;
  let o = u._sumProxy.get(key);
  if (!o) { o = makeUnit(summonTemplate(def, L, base, u, a.id), u.team, 0, 1, false); o.v2P = u.v2P; o.owner = u.uid; u._sumProxy.set(key, o); }
  o.x = u.x; o.y = u.y; o.n = o.n || 1;
  const per = this.v2SummonRound(u, o, ctx, false);
  const conc = concSpell(a);
  const life = this.v2SummonLife(u, n, o.maxHp, ctx, a.ext.hold || 99);
  // replacing what this action made before (one Eldritch Cannon at a time): only what the new one adds
  if (this.summonN && this.units.some(x => x.summon && x.summon.by === u.uid && x.summon.id === a.id && !x.dead)) return -Infinity;
  return (per * n * life.rounds * (conc ? W.concKeep : 1) + life.soak * S.soak * W.heal) * S.value;
};
/* the summons u holds by its concentration: what they would still add (v2SummonRound × the rounds left) and soak; the spell's worth to keep */
Sim.prototype.v2SummonHeld = function (u, ctx, id) {
  const S = u.v2P.summon, W = u.v2P.w;
  let v = 0;
  for (const o of this.units) {
    if (!o.summon || o.summon.by !== u.uid || o.summon.id !== id || !o.summon.conc || o.dead || !o.onBoard) continue;
    const life = this.v2SummonLife(u, 1, Math.max(0, o.hp), ctx, o.summon.until - this.round + 1);
    v += (this.v2SummonRound(u, o, ctx, false) * life.rounds + life.soak * S.soak * W.heal) * S.value;
  }
  return v;
};
/* the bonus action that commands a companion (ext.command): what it adds attacking this turn (foes it can reach), or, with none in reach, a Dash
   that brings one in reach for next turn (its attack × summon.approach), less what its Dodge would have kept off it (the foes in reach of it ×
   summon.dodge), × summon.command */
Sim.prototype.v2CommandValue = function (u, a, ctx) {
  const S = u.v2P.summon, c = this.byId[a.ext.command];
  if (!c || c.dead || !c.onBoard || !S.command) return -Infinity;
  let hit = this.v2SummonRound(u, c, ctx, 1);
  if (!(hit > 0) && S.approach) hit = this.v2SummonRound(u, c, ctx, 2) * S.approach;
  let keep = 0;
  if (c.summon && c.summon.idle === 'dodge') for (const e of ctx.foes) if (this.dist(e, c) <= Math.max(5, this.meleeReach(e)) + 5) keep += this.kDpr(u, e) * S.dodge;
  return (hit - keep) * S.command;
};
/* a d20 field (ext.rollField; docs/ai-v2.md "Sevrin Vauquelin"): what turning natural 1s and 20s into other numbers does for u's side a round, for the
   creatures in it now (u's own side: real numbers; the other side through kDpr / kHitP / kSave / kDc), × its rounds × rolls.field */
Sim.prototype.v2FieldValue = function (u, a, ctx) {
  const F = a.ext.rollField, Wr = u.v2P.rolls, W = u.v2P.w, map = F.map || {};
  const m1 = map[1] !== undefined ? +map[1] : null, m20 = map[20] !== undefined ? +map[20] : null;
  if (m1 === null && m20 === null) return 0;
  const kinds = F.kinds || ['attack', 'save', 'check'];
  const inF = o => o.onBoard && this.alive(o) && o.hp > 0 && !(F.except === 'self' && o === u) && (F.all || this.dist(u, o) <= (F.radius || 30));
  const mine = ctx.myTeam.filter(inF), theirs = ctx.foes.filter(inF);
  // attack rolls: hit chance p, damage per round dpr; a natural 1 was a miss, a natural 20 a critical hit (1 + crit hits); a mapped number hits when it reaches 21 − 20p
  const att = (p, dpr) => {
    if (!(dpr > 0) || !(p > 0)) return 0;
    const need = 21 - 20 * p, hits = v => (v >= need ? 1 : 0);
    let d = 0;
    if (m1 !== null) d += hits(m1);
    if (m20 !== null) d += hits(m20) - (1 + Wr.crit);
    return dpr / Math.max(0.05, p) / 20 * d;
  };
  // a save with bonus s against DC: the change in its chance to fail
  const fail = (s, dc) => {
    if (!(dc > 0)) return 0;
    let d = 0;
    if (m20 !== null && 20 + s >= dc && m20 + s < dc) d += 1;
    if (m1 !== null && 1 + s < dc && m1 + s >= dc) d -= 1;
    return d / 20;
  };
  let v = 0;
  if (kinds.indexOf('attack') >= 0) {
    for (const o of mine) v += att(this.kHitP(u, o, ctx.foes), this.kCaster(u, o) ? (o.dpr || 0) * Wr.casterAtk : (o.dpr || 0));
    for (const e of theirs) v -= att(this.kHitP(u, e, ctx.myTeam), this.kCaster(u, e) ? this.kDpr(u, e) * Wr.casterAtk : this.kDpr(u, e));
  }
  if (kinds.indexOf('save') >= 0) {
    // ours forcing saves on theirs: u's own DC and ability; what a failed save is worth: saveStake of the save-based damage our casters aim at each of them
    const own = u.actions.filter(x => x.actionSlot === 0 && (x.useSaves || (x.type === 'debuff' && Number(avgDice(x.saveDC)) < 99)) && this.usable(u, x));
    const dc = this.kDc(u, u), ab = own.length ? own[0].ext && own[0].ext.saveAbility : undefined;
    const ourSave = ctx.myTeam.reduce((s, o) => s + (this.kCaster(u, o) ? (o.dpr || 0) : 0), 0) / Math.max(1, ctx.foes.length);
    for (const e of theirs) v += fail(this.kSave(u, e, ab), dc) * ourSave * Wr.saveStake;
    // theirs on ours: their DC as we know it (open: read; else unknown, no term)
    for (const e of ctx.foes) {
      const edc = this.kDc(u, e);
      if (!edc || !this.kCaster(u, e)) continue;
      const per = this.kDpr(u, e) / Math.max(1, ctx.myTeam.length);
      for (const o of mine) v -= fail(this.saveBonusFor(o), edc) * per * Wr.saveStake;
    }
  }
  const R = F.lasts === 'lair' ? 1 : Math.min(ctx.rounds, W.buffRounds) * (F.lasts === 'conc' ? W.concKeep : 1);
  return v * R * Wr.field;
};
/* a coin flip as a bonus action (Double Down, ext.coin): the next attack roll of the main attack, p of one outcome and 1 - p of the other, in damage —
   advantage or disadvantage changes the chance that roll hits (p to 1 - (1 - p)^2, or to p^2) on a hit worth its damage; an outcome's hitDmg lands with it */
Sim.prototype.v2CoinValue = function (u, a, ctx, plan) {
  const c = a.ext.coin;
  let m = ctx.main;
  // the action it has planned: only an attack roll feels a coin (a breath or a save-based spell does not), and the roll is that attack's against its target
  if (plan && plan.a) {
    const t = plan.p && plan.p.targets && plan.p.targets[0];
    if (plan.a.type !== 'atk' || plan.a.useSaves || !t || t === u) return 0;
    m = { e: this.expected(u, plan.a, t), p: this.hitChance(u, t, plan.a), n: plan.a.targets || 1 };
  }
  if (!m) return 0;
  const ph = typeof c.p === 'number' ? c.p : 0.5, p = m.p, dmg = m.e / Math.max(0.05, m.n * Math.max(0.05, p));
  const side = o => {
    if (!o) return 0;
    const cond = o.buff && o.buff.condition, pr = cond === 'Attacks with Advantage' ? 1 - (1 - p) * (1 - p) : cond === 'Attacks with Disadvantage' ? p * p : p;
    return dmg * (pr - p) + (o.hitDmg ? avgDice(o.hitDmg) * pr : 0);
  };
  return (ph * side(c.heads) + (1 - ph) * side(c.tails)) * u.v2P.coin.weight;
};
/* ---- Divine Smite on a hit (docs/ai-v2.md "Hybrids"): what it is worth, when it is cast, what keeping the bonus action for it is worth ---- */
// the smite u could add to a's hits: its spell (a slot free, this turn's slot unused), a melee weapon attack
Sim.prototype.v2SmiteReady = function (u, a) {
  if (!u.smiteA || !a || a.type !== 'atk' || a._spell || a.useSaves) return null;
  const far = (a._range || 5) > 10, list = u.smites.filter(s => !!smiteOf(s).ranged === far && this.usable(u, s));
  return list.length ? list : null;
};
/* what a smite's rider adds on t (ext.smite.rider): the chance its save fails × the condition's worth, or its burn */
Sim.prototype.v2RiderValue = function (u, s, sd, t) {
  const R = sd.rider, K = u.v2P.spell.rider;
  if (!R || !K) return 0;
  if (R.burst) return avgDice(R.burst.dice) * (1 - this.kAdv(u, t, true, Math.min(1, Math.max(0, (21 + this.kSave(u, t, R.burst.save) - (+sd.dc || 13)) / 20)))) * K;     // the burst, on the target alone
  const pf = R.save ? 1 - this.kAdv(u, t, true, Math.min(1, Math.max(0, (21 + this.kSave(u, t, R.save) - (+sd.dc || 13)) / 20))) : 1;
  let v = R.dot ? avgDice(R.dot) * 2 : 0;
  if (R.condition && !this.kImmune(u, t, R.condition)) v += this.effectValue({ condition: R.condition, duration: '1 round' }, t, true, u) * (R.until === 'repeat the save each round' ? 2 : 1);
  return pf * v * K;
};
// the best level to smite t at, net of the slot: left = what t has after this hit as u's side reckons it, f = the swings still to come on it
Sim.prototype.v2SmiteBest = function (u, list, t, crit, left, f) {
  const W = u.v2P.w, tDpr = this.kDpr(u, t), pk = x => 1 / (1 + Math.exp(-5 * (x - left) / Math.max(4, x)));
  let best = null;
  for (const s of [].concat(list)) {
    const sd = smiteOf(s), mult = this.kMult(u, { type: 'atk', _spell: s._spell, ext: { damageType: sd.type } }, t), rider = this.v2RiderValue(u, s, sd, t);
    for (const L of this.v2CastLevels(u, s)) {
      const d = avgDice(smiteDice(sd, s, L, t)) * (crit ? 2 : 1) * mult, kill = Math.max(0, pk(d + f) - pk(f));
      const v = (Math.min(d, Math.max(0, left + W.overkill)) * (1 + tDpr / W.dprScale) * W.damage + kill * (tDpr * W.killRounds + 5) * W.kill) * W.smite + rider * (1 - kill);
      const net = v - this.v2PaceCost(u, s, v, L);
      if (!best || net > best.v) best = { s, L, v: net, kill };
    }
  }
  return best;
};
// a smite on the first of k swings still to hit t (left: t's HP before them): the chance one hits × the best smite then, crit or not
Sim.prototype.v2SmiteLater = function (u, s, a, t, left, k) {
  const p = this.hitChance(u, t, a), per = this.expected(u, a, t) / Math.max(1, a.targets || 1), onHit = per / Math.max(0.05, p);
  const c = Math.min(1, (21 - (u.critOn || 20)) / 20 / Math.max(0.05, p));
  const at = crit => { const b = this.v2SmiteBest(u, s, t, crit, left - onHit, Math.max(0, k - 1) * per); return b ? Math.max(0, b.v) : 0; };
  return (1 - Math.pow(1 - p, k)) * ((1 - c) * at(false) + (c > 0 ? c * at(true) : 0));
};
// keeping this turn's bonus action for a smite on a's hits on t
Sim.prototype.v2SmiteHold = function (u, a, t) {
  const s = t && t !== u && t.hp > 0 ? this.v2SmiteReady(u, a) : null;
  return s ? this.v2SmiteLater(u, s, a, t, this.kHp(u, t), a.targets || 1) : 0;
};
// a hit has landed (rawW: its dice): smite now, at which level? Spends the slot and returns the extra dice, or null
Sim.prototype.v2SmiteHit = function (u, a, t, crit, rawW) {
  if (u.smiteSeq !== this.turnSeq || this.current !== u || t.hp <= 0 || t.dead) return null;
  const s = this.v2SmiteReady(u, a);
  if (!s) return null;
  const k = this._strikesLeft || 0, per = k ? this.expected(u, a, t) / Math.max(1, a.targets || 1) : 0;
  const left = this.kHp(u, t) - rawW * this.kMult(u, a, t);
  const now = this.v2SmiteBest(u, s, t, crit, left, k * per);
  if (!now || now.v <= 0) return null;
  // one smite a turn: a later hit that kills or crits may be the better one
  if (k > 0 && this.v2SmiteLater(u, s, a, t, left, k) * u.v2P.w.smiteWait > now.v) return null;
  const x = now.s;
  u.castAt = now.L; this.spend(u, x); u.castAt = 0; u.smoteSeq = this.turnSeq;
  u.smiteSeq = 0;
  const sd = smiteOf(x), L = u.castLevel || now.L, dice = smiteDice(sd, x, L, t);
  this.smiteRider(u, t, x, sd);
  if (this.record) this.ev('intent', `${u.name} smites${now.kill >= 0.5 ? ' to finish ' + t.name : crit ? ' on the critical hit' : ''}`, { uid: u.uid });
  return { raw: rollDice(dice, this.R, crit), type: sd.type, replace: !!sd.replace, tag: ` + ${x.name}${L > x._spell.level ? ' (L' + L + ')' : ''}` };
};
/* bare: only what it does to t (damage, kill, control), for the extra creatures an area catches */
Sim.prototype.v2Value = function (u, a, t, ctx, bare) {
  const W = u.v2P.w;
  if (a.man) return { val: this.v2ManValue(u, a, t, ctx), why: a.man, pKill: 0 };      // Phase 11
  if (a.ext && a.ext.targetTypes && t !== u && !typeOk(a, t)) return { val: 0, why: '', pKill: 0 };     // Turn Undead's area on a creature it cannot touch
  if (t === u || a.type === 'heal' || a.type === 'buff') return { val: t === u ? this.v2SelfValue(u, a, ctx) : this.v2AllyValue(u, a, t, ctx), why: '', pKill: 0 };
  if (t.hp <= 0) {
    // a downed PC: each hit is a failed death save (two up close)
    const hits = a.useSaves ? 1 : (a.targets || 1), p = a.useSaves ? 1 : this.hitChance(u, t, a);
    const pKill = Math.min(1, hits * p * (a.useSaves ? 1 : 2) / Math.max(1, 3 - t.deathF));
    const healers = this.alliesOf(t).filter(o => o !== t && this.alive(o) && this.kHeals(u, o)).length;
    return { val: pKill * (10 + this.kDpr(u, t)) * (healers ? 1.4 : 0.8) * W.kill, why: 'execute', pKill };
  }
  // a burn (ext.dot) deals nothing now: what counts is the tick, on the foe's turns
  // fo: the HP a known absorption gives t back (C7), only asked of a creature with beforeDamaged traits
  const fo = t.traits && t.traits.beforeDamaged ? {} : null;
  const dot = a.ext && a.ext.dot, exp = this.expected(u, dot ? Object.assign({}, a, { dpr: a.ext.dotAt || dot.dice, ext: Object.assign({}, a.ext, { wtDpr: null }) }) : a, t, fo), tHp = this.kHp(u, t), tDpr = this.kDprW(u, t);
  let val, why = '', pKill = 0, feed = 0;
  if (a.type === 'debuff') { val = this.v2Control(u, a, t, ctx, false, bare); if (bare) return { val, why: '', pKill: 0 }; }
  else {
    const ticks = dot ? Math.min(W.dotMax, Math.max(W.dotMin, ctx.rounds - W.dotLag)) * W.concKeep : 1;
    val = Math.min(exp * ticks, tHp + W.overkill) * (1 + tDpr / W.dprScale) * W.damage * (dot ? W.dot : 1);
    // feeding it: the HP it gets back is worth as much to it as that much damage would have been (docs/ai-v2.md "The v2 custom mechanics in the scoring")
    if (fo && fo.feed > 0) { feed = fo.feed * ticks * (1 + tDpr / W.dprScale) * W.damage * u.v2P.vocab.absorb; val -= feed; }
    pKill = dot ? 0 : 1 / (1 + Math.exp(-5 * (exp - tHp) / Math.max(4, exp)));
    // a known revive (C1: back up at 0 HP): dropping it is a change of form, not the end of its turns
    const rev = t.traits && t.traits.afterDamaged && u.v2P.vocab.revive ? this.kRevive(u, t) : 0;
    val += pKill * (tDpr * W.killRounds + 5) * W.kill * (rev > 0 ? 1 - u.v2P.vocab.revive : 1);
    // its known mark payoffs one hit from firing on our creatures (C4): dropping it takes them away
    if (t.traits && t.traits.onHit && u.v2P.vocab.markBreak) val += pKill * this.v2MarkThreat(u, t, ctx) * u.v2P.vocab.markBreak;
    if (pKill >= 0.5) why = 'finish';
    // Witch Bolt: the follow-ups it opens, hit or miss, out of what this cast leaves standing
    if (a.ext && a.ext.arc && !bare) val += this.v2ArcValue(u, a, t, ctx, ctx.rounds - 1, tHp - exp);
    // Extra Attack: what's left after it drops goes to the next one in reach
    if (!a.useSaves && (a.targets || 1) > 1 && exp > tHp && ctx.foes.some(o => o !== t && this.dist(o, t) <= Math.max(10, a._range || 5))) val += (exp - tHp) * W.spill;
    // riders: Stunning Strike, Sap… worth the effect, times the chance it lands, unless the hits drop it anyway
    const re = a.riderEffect;
    if (re && re.buff && !t.buffs.some(b => b.id === a.id && b.src === u.uid)) {
      const rab = a.ext && (a.ext.riderSave || a.ext.saveAbility);
      const pFail = re.dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, rab) - re.dc) / 20)));
      const pLand = a.useSaves ? 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - avgDice(a.toHit)) / 20)))
                               : 1 - Math.pow(1 - this.hitChance(u, t, a) * pFail, a.targets || 1);
      val += pLand * (this.effectValue(re.buff, t, true, u) * W.ctlRound + this.v2Expose(u, t, re.buff.condition, ctx)) * (1 - pKill) * W.control;
    }
    const oh = a.ext && a.ext.onHit;
    if (oh && oh.push && (a.useSaves || oh.pushSave || oh.pushOnRider)) {
      // a push behind a save (docs/ai-v2.md "a push from a failed save"): the chance it happens × what it does where it lands
      const sv = oh.pushSave || (oh.pushOnRider && a.riderEffect ? { dc: a.riderEffect.dc, ab: a.ext.riderSave || a.ext.saveAbility } : null);
      const fail = (dc, ab) => dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, ab) - dc) / 20)));
      const pPush = a.useSaves ? fail(avgDice(a.toHit), a.ext.saveAbility) : (1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1)) * (sv ? fail(sv.dc, sv.ab) : 1);
      val += pPush * this.v2PushValue(u, a, t, ctx) * (1 - pKill);
    } else if (oh && oh.push && this.meleeReach(t) > 0 && this.meleeReach(t) < oh.push + 5 && ctx.myTeam.some(o => o !== u && this.dist(o, t) <= this.meleeReach(t)))
      val += this.kDpr(u, t) * 0.5 * (1 - pKill) * W.control;
    // a statblock grab (ext.grapple, Phase 11): the chance it hits and holds × what holding t is worth (v2GrappleValue)
    const gr = a.ext && a.ext.grapple;
    if (gr && u.v2P.man.grapple > 0 && !bare && !t.grappledBy && !t.swallowedBy && sizeIdx(t.size, 2) <= sizeIdx(gr.maxSize, 2)) {
      const pHit = a.useSaves ? this.v2ManLand(u, t, avgDice(a.toHit)) :1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1);
      const pS = typeof gr.dc === 'number' ? this.v2ManLand(u, t, gr.dc) : 1;
      val += pHit * pS * (1 - pKill) * this.v2GrappleValue(u, t, ctx, { dc: gr.escapeDC || 10, restrains: gr.restrains !== false }) * u.v2P.man.grapple;
    }
    // what its hits set off on t through its custom mechanics (C9 target effects, C4 marks)
    if (u.traits && u.traits.onHit && (u.v2P.vocab.hitFx || u.v2P.vocab.hitDmg || u.v2P.vocab.mark)) val += this.v2HitFx(u, a, t, ctx, pKill);
    // break its concentration
    if (t.concentrating && exp < tHp) {
      const held = this.concValue(u, t);
      if (held > 0) {
        const con = this.kSave(u, t, 'con'), hits = a.useSaves ? 1 : (a.targets || 1), p = a.useSaves ? 1 : this.hitChance(u, t, a);
        const perHit = exp / Math.max(0.05, hits * p);
        const pf = this.concFail(u, t, Math.min(0.95, Math.max(0.05, (Math.max(10, Math.floor(perHit / 2)) - con - 1) / 20)));
        val += held * (1 - Math.pow(1 - p * pf, hits)) * W.conc;
        why = why || 'concentration';
      }
    }
    // Spiritual Weapon, Starry Form: the strike it conjures keeps coming each round
    const gb = a.ext && a.ext.grantsBuff;
    if (gb && !u.buffs.some(b => b.id === gb.id)) {
      const f = u.actions.find(o => o.ext && o.ext.requiresBuff === gb.id && o.type === 'atk');
      if (f) val += Math.min(this.expected(u, f, t), tHp + W.overkill) * Math.max(0, ctx.rounds - 1) * W.concKeep;
    }
    // a damage zone (Spirit Guardians, Moonbeam…) hurts again each round the foe stays in it
    const zd = a.useSaves && a.ext && a.ext.zone && a.ext.zone.dmg;
    if (zd && exp < tHp + W.overkill) {
      const n = Math.max(0, Math.min(a.ext.hold || 10, ctx.rounds) - 1) * Math.min(1, W.zoneStay + (a.ext.zone.follow ? W.zoneFollow : 0)) * W.concKeep;
      val += Math.min(exp * n, Math.max(0, tHp - exp) + W.overkill) * (1 + tDpr / W.dprScale) * W.damage;
    }
    // fuel under it that a fire area sets alight (docs/ai-v2.md "Map features"): one more hit as its next turn starts there, × map.ignite
    if (this.fire && u.v2P.map.ignite && a.type === 'atk' && areaSpec(a) && t.team !== u.team && !(t.alt > 0) && /\bfire\b/i.test(String((a.ext && a.ext.damageType) || '')) && exp < tHp) {
      const tn = t.n || 1;
      let fuel = false;
      for (let j = 0; j < tn && !fuel; j++) for (let i = 0; i < tn; i++) { const k = t.x + i + (t.y + j) * this.W; if (this.T.fuel[k] && this.fire[k] === 0 && !this.T.hz[k]) { fuel = true; break; } }
      if (fuel) val += Math.min(avgDice(HAZARDS.fire.dice) * this.kMult(u, { type: 'atk', ext: { damageType: 'fire' } }, t), Math.max(0, tHp - exp) + W.overkill) * (1 + tDpr / W.dprScale) * W.damage * u.v2P.map.ignite * (1 - pKill);
    }
    if (bare) {
      // what an area adds on a creature besides its target: no targeting bonuses, but don't wake what we put to sleep
      if (t.buffs.some(b => b.endsOnDamage) && this.incap(t) && pKill < 0.5) val -= 6 + tDpr * 1.5;
      return feed ? { val, why: '', pKill, feed } : { val, why: '', pKill };
    }
  }
  const allyOn = ctx.myTeam.filter(o => o !== u && this.dist(o, t) <= 5).length;
  val += allyOn * W.focus + (1 - this.kFrac(u, t)) * W.wounded;
  // a foe in the face of our back line (casters, archers, the badly hurt) is worth more to a front-liner
  if (this.hasMelee(u)) {
    const back = ctx.myTeam.filter(o => o !== u && this.dist(o, t) <= Math.max(5, this.meleeReach(t)) && (this.backLine(o) || !this.hasMelee(o) || o.hp < o.maxHp * u.v2P.posture.protectAllyHp)).length;
    if (back) { val += back * W.guard; why = why || 'guard'; }
  }
  if (this.kHeals(u, t)) { val += W.healer; why = why || 'healer'; }
  if (this.kCaster(u, t)) { val += W.caster; why = why || 'caster'; }
  // leave alone what our side has talked or laughed out of the fight, unless this finishes it
  const lulled = o => o.buffs.some(b => b.endsOnDamage) && this.incap(o);
  if (lulled(t) && ctx.foes.some(o => o !== t && !lulled(o)) && pKill < 0.5) { val = val * 0.1 - 6 - tDpr; why = ''; }
  if (a.type === 'atk' && exp < tHp && t.buffs.some(b => b.saveOnDamage && this.byId[b.src] && this.byId[b.src].team === u.team)) { val *= 0.25; why = ''; }
  if (!why) {
    const top = Math.max(0, ...ctx.foes.map(o => this.kDpr(u, o)));
    if (ctx.foes.length > 1 && tDpr >= top && tDpr > 0) why = 'threat';
    else if (allyOn) why = 'focus';
  }
  return { val, why, pKill };
};

/* a heal or buff on an ally (its own side: real numbers) */
Sim.prototype.v2AllyValue = function (u, a, t, ctx) {
  const W = u.v2P.w;
  if (a.type === 'heal') {
    if (isHpPool(a)) return this.v2HpPool(u, a, t, ctx);                            // Lay on Hands: it picks the points, priced in
    const amt = avgDice(a.amount), hx = a.ext || {};
    if (t.hp <= 0) return this.v2BackUp(u, a, t, ctx, amt);
    if (hx.aid) return amt * 0.6 * W.heal;
    if (a.tempHP) return Math.max(0, amt - (t.temp || 0)) * 0.7 * W.heal;
    const got = Math.min(amt, Math.max(0, t.maxHp - t.hp));
    let v = got * W.heal * (t.hp < t.maxHp / 2 ? W.healLow : 0.5);
    const inc = this.v2Pressure(u, t, ctx);
    if (inc >= t.hp && inc < t.hp + got) v += W.healDanger * (6 + (t.dpr || 0));          // it keeps it standing
    return v;
  }
  if (a.type === 'buff') {
    const b = a.buff || {}, conc = a._spell && a._spell.conc, S = u.v2P.spell;
    // Dispel Magic, the restorations: the ally's rounds it gives back; Spare the Dying: the death it keeps off (docs/ai-v2.md "Phase 12")
    if (a.ext && a.ext.cure) return this.curable(a, t).length ? this.v2RoundWorth(u, t, ctx) * Math.min(S.cureRounds, ctx.rounds) * S.cure : 0;
    if (a.ext && a.ext.stabilize) return t.hp <= 0 && !t.stable && !t.dead ? deathOdds(t.deathS, t.deathF, ctx.rounds, 0, false) * (this.v2RoundWorth(u, t, ctx) + W.dropLife) * S.stabilize : 0;
    const R = b.duration === 'entire encounter' ? Math.min(ctx.rounds, W.buffRounds) * (conc ? W.concKeep : 1) : (DUR_WEIGHT[b.duration] || 1);
    return (this.effectValue(Object.assign({}, b, { duration: '1 round' }), t, false, u) + this.v2SpellExtra(u, a.ext || {}, t, ctx, true)) * R * W.buff;
  }
  return 0;
};
/* a round's worth of a buff's Phase 12 effects on t, of u's side (docs/ai-v2.md "Phase 12"); ally: also what the self value does not read */
Sim.prototype.v2SpellExtra = function (u, x, t, ctx, ally) {
  const S = u.v2P.spell;
  let v = 0;
  const swings = (x.haste ? S.haste : 0) + (x.extraSwings || 0) * S.haste;
  if (swings) { const w = this.swingAction(t); if (w) v += avgDice((w.ext && w.ext.wtDpr) || w.dpr) / Math.max(1, w.targets || 1) * 0.65 * swings; }
  if (x.heroism) v += +x.heroism * S.heroism;
  const guard = x.acMin || x.atkPen || x.guardTypes || x.share || x.sanctuary || (ally && x.resist);
  if (!guard) return v;
  const inc = ctx.foes.reduce((s, e) => s + (this.dist(e, t) <= Math.max(5, this.meleeReach(e)) + 5 ? this.kDpr(u, e) : 0), 0) + 2;
  if (x.sanctuary) v += inc * Math.min(0.9, Math.max(0.05, (+x.sanctuary - 11) / 20)) * S.sanctuary;          // the attacks an average attacker loses
  if (x.acMin) v += Math.max(0, x.acMin - this.ac(t)) * 0.05 * inc * 1.5;
  if (x.atkPen) v += avgDice(x.atkPen) * 0.05 * inc * 1.5;
  if (x.guardTypes && ctx.foes.some(e => !e.isPC && x.guardTypes.indexOf(String((e.tpl && e.tpl.type) || '').toLowerCase()) >= 0)) v += inc * 0.3;
  if (ally && x.resist) v += inc * 0.5 * this.kTypeShare(u, ctx.foes, [].concat(x.resist).map(s => String(s).toLowerCase()));
  if (x.share && t !== u) v -= inc * 0.5 * S.share;
  return v;
};
/* Lay on Hands (docs/ai-v2.md "Hybrids"): how many of the pool's points to put into t (1, enough to stand through next round's damage,
   all it is missing), each valued as any heal (a downed ally through v2BackUp) less the points' price; the pick is kept for doActionInner */
Sim.prototype.v2HpPool = function (u, a, t, ctx) {
  const W = u.v2P.w, P = u.v2P.pacing, left = u.uses.get(a.id) || 0, cap = Math.min(left, a.ext.pool.maxPer || left);
  const down = t.hp <= 0, miss = down ? t.maxHp : Math.max(0, t.maxHp - t.hp);
  if (cap < 1 || !miss) return 0;
  if (!u._poolPick) u._poolPick = new Map();
  const inc = this.v2Pressure(u, t, ctx), F = u.team === 'party' ? this.leftFor(u) : 0, hp0 = Math.max(0, t.hp);
  // a point is priced like a slot level's worth of healing (pacing.hpLevel points to a level); with no fight ahead, like a slot's best use later in this one
  const per = P.slot / P.hpLevel * (F ? 1 : Math.min(0.5, Math.max(P.lastFight, (ctx.rounds || 3) * 3 / Math.max(1, left / P.hpLevel))));
  const start = u.v2Start && u.v2Start.has(a.id) ? u.v2Start.get(a.id) : left;
  // standing again: through v2BackUp up to what keeps it up next round; past that (or for a standing ally) each point is an ordinary heal
  const need = Math.max(1, Math.ceil(inc) + 1), plain = (from, k) => {
    const under = Math.max(0, Math.min(k, Math.ceil(t.maxHp / 2) - from));
    let v = (under * W.healLow + (k - under) * 0.5) * W.heal;
    if (inc >= from && inc < from + k) v += W.healDanger * (6 + (t.dpr || 0));
    return v;
  };
  let best = -Infinity, pick = 0;
  for (const n of new Set([1, need, Math.ceil(t.maxHp / 2) - hp0, miss].map(k => Math.min(cap, miss, Math.max(1, Math.round(k)))))) {
    let v;
    if (down) { const up = Math.min(n, need); v = this.v2BackUp(u, a, t, ctx, up) + (n > up ? plain(up, n - up) : 0); }
    else v = plain(hp0, n);
    let c, tax = 0;
    if (!F) c = per * n * (this.losing(u) ? P.losing : 1);
    else {
      c = per * n * F / (F + 1);
      if (start - left + n > start / (F + 1) + 1e-9) tax = P.overTax;       // this fight has had its share of the pool
      if (this.losing(u)) { c *= P.losing; tax *= P.losing; }
      else if (this.fightInHand(u)) { c *= P.easyFight; tax = Math.max(tax, P.easyTax); }
    }
    const net = v - c - tax * Math.max(0, v);
    if (net > best) { best = net; pick = n; }
  }
  u._poolPick.set(a.id + '|' + t.uid, pick);
  return best;
};
/* the chance a creature at 0 HP dies within `rounds` turns, from s successes and f failures; hit2: the chance a round an attack lands two failures on it */
function deathOdds(s, f, rounds, hit2, stable) {
  const walk = (ds, df, r) => {
    if (df >= 3) return 1;
    if (r <= 0 || (ds >= 3 && !hit2)) return 0;
    const atk = hit2 ? hit2 * walk(ds, df + 2, r - 1) : 0, rest = (1 - hit2);
    if (ds >= 3) return atk + rest * walk(ds, df, r - 1);                                   // stable: only an attack can kill it
    return atk + rest * (0.4 * walk(ds, df + 1, r - 1) + 0.05 * walk(ds, df + 2, r - 1) + 0.5 * walk(ds + 1, df, r - 1));   // the other 5%: a natural 20, back up
  };
  return walk(stable ? 3 : s, f, Math.min(6, Math.ceil(rounds)));
}
/* one round of t on our side: its damage on the same scale as any attack's (× how dangerous the foes are), or a healer's round */
Sim.prototype.v2RoundWorth = function (u, t, ctx) {
  const W = u.v2P.w;
  const heals = t.actions.some(o => o.type === 'heal' && o.target !== 'self' && o._range !== 0 && (o.actionSlot === 0 || o.actionSlot === 1) && this.usable(t, o));
  const threat = 1 + ctx.foes.reduce((s, e) => s + this.kDpr(u, e), 0) / Math.max(1, ctx.foes.length) / W.dprScale;
  return Math.max((t.dpr || 0) * threat, heals ? W.backHealer : 0);
};
/* how likely d, the expected damage of the attacks a move draws, is to drop u: nothing until one attack can take a real share of what it has */
Sim.prototype.v2DropChance = function (u, d) {
  const W = u.v2P.w, p = (d * W.dropEdge / Math.max(1, u.hp) - W.dropFrom) / (1 - W.dropFrom);
  return p > 0 ? Math.min(1, p) : 0;
};
/* what u loses by going down: its turns, a life, and the ally it would have brought back */
Sim.prototype.v2OwnWorth = function (u, ctx) {
  const W = u.v2P.w, res = this.v2Reserve(u);
  return this.v2RoundWorth(u, u, ctx) * Math.min(ctx.rounds, W.dropRounds) * W.dropRound + W.dropLife + (res ? this.v2KeepWorth(u, res) : 0);
};
/* a downed ally back up (docs/ai-v2.md, step 2.12): its turns for the rest of the fight, cut short by the foes around it, plus the
   death it avoids, less the chance it drops again and pays for it anyway */
Sim.prototype.v2BackUp = function (u, a, t, ctx, amt) {
  const W = u.v2P.w, hp = Math.max(1, Math.min(t.maxHp, amt));
  const adj = ctx.foes.filter(e => !this.incap(e) && this.dist(e, t) <= this.meleeReach(e));
  const hit = Math.max(this.v2Pressure(u, t, ctx), adj.reduce((s, e) => s + this.kDpr(u, e), 0) * 0.6 * W.backFocus);
  const turns = Math.min(ctx.rounds, W.backFirst + hp / Math.max(1, hit)), pDrop = Math.min(1, hit / hp);
  // the blow past its HP is one nobody else takes
  const round = this.v2RoundWorth(u, t, ctx), soak = Math.max(0, hit - hp) * W.backSoak;
  const life = W.backLife * (1 + W.backDay * (t.team === 'party' ? this.leftFor(u) : 0));
  const saved = deathOdds(t.deathS || 0, t.deathF || 0, ctx.rounds, Math.min(1, W.backFinish * adj.length), t.stable) - pDrop * deathOdds(0, 0, ctx.rounds, Math.min(1, W.backFinish2 * adj.length));
  // dying before our next turn: a dead PC needs Revivify or worse, not a Healing Word
  const left = t.team === 'party' ? this.leftFor(u) : 0, dead = round * (ctx.rounds + W.deathDay * left * W.deathFightRounds) * W.backRound + W.deathLife;
  const now = deathOdds(t.deathS || 0, t.deathF || 0, 1, Math.min(1, W.backFinish * adj.length), t.stable);
  return round * turns * W.backRound + soak + life * Math.max(0, saved) + W.deathNow * now * dead;
};
/* damage heading for ally o next round, as u's side reckons it */
Sim.prototype.v2Pressure = function (u, o, ctx) {
  let p = ctx.press.get(o.uid);
  if (p !== undefined) return p;
  p = 0;
  for (const e of ctx.foes) {
    if (this.incap(e)) continue;
    let reach = this.kReach(u, e);
    if (reach === null) reach = e.actions.reduce((m, x) => x.actionSlot === 0 && (x.type === 'atk' || x.type === 'debuff') ? Math.max(m, x._range || 5) : m, 5);
    const r = this.speedOf(e) + reach;
    if (this.dist(e, o) > r) continue;
    const near = ctx.myTeam.filter(m => this.dist(e, m) <= r).length;
    p += this.kDpr(u, e) * 0.6 / Math.max(1, near);
  }
  ctx.press.set(o.uid, p);
  return p;
};
/* what one round of condition c on foe t adds to our side's damage, in damage points: for each ally that can reach it next
   round, its best action attack with the condition minus without (advantage unless it already has it; melee hits crit when
   EXPOSE says so), summed, × t's threat like any damage. Capped at the condition's share of what t has left (gain over
   gain + the plain damage): when our plain hits drop it anyway, hitting harder adds little. 0 for conditions that change nothing */
const EXPOSE = { Paralyzed: 2, Unconscious: 2, Stunned: 1, Petrified: 1, Restrained: 1, Blinded: 1 };   // 1: attacks against it have advantage; 2: and hits from within 5 ft crit
Sim.prototype.v2Expose = function (u, t, c, ctx) {
  const kind = EXPOSE[c];
  if (!kind || !ctx) return 0;
  const key = t.uid + ':' + kind, ce = ctx.expose = ctx.expose || new Map();
  if (ce.has(key)) return ce.get(key);
  const W = u.v2P.w, tc = this.conds(t), hasAdv = ADV_TARGET.some(x => tc.has(x));
  let g = 0, plain = 0;
  for (const o of ctx.myTeam) {
    if (this.incap(o)) continue;
    let best = 0, e0 = 0;
    for (const a of o.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || a.useSaves || areaSpec(a) || !this.usable(o, a)) continue;
      const rng = Math.max(5, a._range || 5);
      if (this.dist(o, t) > this.speedOf(o) + rng) continue;
      const e = this.expected(o, a, t), p = this.hitChance(o, t, a);
      if (!(e > 0) || !(p > 0)) continue;
      const pa = hasAdv || ADV_SELF.some(x => this.conds(o).has(x)) || this.featureAdv(o, t) ? p : Math.max(p, 1 - (1 - p) * (1 - p));
      const crit = kind === 2 && rng <= 10 ? W.critDmg : 1;
      const gain = e * (pa * crit / p - 1);
      if (gain > best) { best = gain; e0 = e; }
    }
    g += best; plain += e0;
  }
  const tHp = this.kHp(u, t), v = (g > 0 ? Math.min(g, tHp * g / (g + plain)) : 0) * (1 + this.kDpr(u, t) / W.dprScale) * W.damage * W.expose;
  ce.set(key, v);
  return v;
};
/* a debuff or control spell on foe t: one round's worth × the chance it lands × the rounds it should last. bare: t is one
   of several it catches, so our side's extra damage (v2Expose, one target per attack) is already counted on the first */
Sim.prototype.v2Control = function (u, a, t, ctx, noLR, bare) {
  if (a.ext && a.ext.remove) return this.v2Remove(u, a, t, ctx, noLR);     // Banishment, Maze, Plane Shift: priced by what happens while it is gone
  const W = u.v2P.w, b = a.buff || {};
  // an HP gate (Power Word Kill / Stun, Divine Word): at or under the line it drops or is stunned, above it the lesser effect
  const gate = a.ext && (a.ext.hpGate || a.ext.hpTiers);
  if (gate) {
    const hp = this.kHp(u, t), tDpr = this.kDpr(u, t), killV = Math.min(hp, 200) + tDpr * W.killRounds + 5, S = u.v2P.spell;
    if (a.ext.hpTiers) { const tier = a.ext.hpTiers.find(x => hp <= x[0]); return !tier ? 0 : (tier[1] === 'die' ? killV : tDpr * (tier[1].indexOf('Stunned') >= 0 ? 2 : 0.5)) * S.gate; }
    if (gate.kill) return (hp <= gate.max ? killV : avgDice(gate.dice)) * S.gate;
    return hp <= gate.max ? this.effectValue(b, t, true, u) * W.ctlRound * S.gate : 1;
  }
  let per = this.expected(u, Object.assign({}, a, { buff: Object.assign({}, b, { duration: '1 round' }) }), t) * W.ctlRound;
  if (a.ext && a.ext.duel) per += this.kDpr(u, t) * u.v2P.spell.duel * W.ctlRound;          // Compelled Duel: its attacks on the others suffer
  // and our side hits it harder while it lasts (advantage, crits up close), if it fails the save
  const ex = bare ? 0 : this.v2Expose(u, t, b.condition, ctx);
  if (ex > 0) { const dc = avgDice(a.saveDC); per += ex * (areaSpec(a) ? 1 : this.throughChance(u, t)) * (dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - dc) / 20)))); }
  // Phase 12: Slow takes its extra attacks and bonus actions; a creature held up (Levitate) with only melee and nobody in reach is out of it
  const X = a.ext || {};
  if (X.slowed) per += this.kDpr(u, t) * 0.5 * u.v2P.spell.slow * W.ctlRound;
  if (X.speedMult === 0 && !b.condition && this.meleeReach(t) > 0 && !t.actions.some(o => o.type === 'atk' && (o._range || 5) > 10) && !ctx.myTeam.some(o => this.dist(o, t) <= this.meleeReach(t)))
    per += this.kDpr(u, t) * u.v2P.spell.pin;
  // it already has that condition (another caster's Hold Person, a pattern): nothing new
  if (b.condition && (t.buffs.some(x => x.data && x.data.condition === b.condition) || (INCAP.includes(b.condition) && this.incap(t)))) per *= 0.1;
  // a disabling effect on something that buys off failed saves (Legendary Resistance) mostly burns a use: worth the
  // progress toward emptying it when the plan says burn and this is the cheap effect it picked for u, else a little
  if (b.condition && this.kImmune(u, t, b.condition)) return 0;           // it can't be given that condition at all
  if (!noLR && DANGER_CONDS.includes(b.condition)) {
    const c = this.v2LegResCut(u, a, t, ctx);
    if (c) { if (c.burn !== undefined) return c.burn; per *= c.mult; }
  }
  if (a.ext && a.ext.saveOnDamage) per *= W.shakeOff;
  if (a.ext && a.ext.charm) per *= W.charm;            // Charmed: it still fights, only not the charmer (docs/ai-v2.md "Phase 8")
  const R = ctx.rounds;
  let r = 1;
  if (b.duration === 'repeat the save each round') {
    const dc = avgDice(a.saveDC), s = dc >= 99 ? 0 : this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - dc) / 20)));
    r = s > 0.001 ? (1 - Math.pow(1 - s, R)) / s : R;
  } else if (b.duration === 'entire encounter') r = R * (a.ext && a.ext.endsOnDamage ? W.lull : 1);
  r = Math.min(r, this.kHp(u, t) / ctx.focusDpr + 0.5);                    // it may well drop before then
  if (a._spell && a._spell.conc) r *= W.concKeep;
  // a push on the failed save (docs/ai-v2.md "a push from a failed save"): once, where it lands
  let push = 0;
  if (a.ext && a.ext.onHit && a.ext.onHit.push) {
    const dc = avgDice(a.saveDC), pf = dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - dc) / 20)));
    push = pf * (areaSpec(a) ? 1 : this.throughChance(u, t)) * this.v2PushValue(u, a, t, ctx);
  }
  return per * Math.max(0.5, r) * W.control + push;
};
/* painted hazards for u, per square (docs/ai-v2.md "Map features"): a hazard's dice × u's own damage multiplier; a fuel square the fire may
   reach before u's next turn, that × the chance (1 − (1 − FIRE.spread)^burning fuel neighbours) × map.fireNext */
Sim.prototype.v2HazardMap = function (u, Mp) {
  const T = this.T, W = this.W, H = this.H, N = W * H, m = new Float32Array(N), per = {};
  const hit = hz => per[hz.id] !== undefined ? per[hz.id] : (per[hz.id] = avgDice(hz.dice) * damageMultFor(null, u, hz.type));
  for (let i = 0; i < N; i++) { const hz = HAZARD_BY_ID[T.hz[i]]; if (hz) m[i] = hit(hz); }
  const f = this.fire;
  if (f && Mp.fireNext) {
    const fire = hit(HAZARDS.fire);
    for (let i = 0; i < N; i++) {
      if (!T.fuel[i] || f[i] !== 0 || T.hz[i]) continue;
      const x = i % W, y = (i / W) | 0;
      let k = 0;
      if (x > 0 && f[i - 1] > 0) k++;
      if (x < W - 1 && f[i + 1] > 0) k++;
      if (y > 0 && f[i - W] > 0) k++;
      if (y < H - 1 && f[i + W] > 0) k++;
      if (k) m[i] = fire * (1 - Math.pow(1 - FIRE.spread, k)) * Mp.fireNext;
    }
  }
  return m;
};
/* what a push does where it lands (pushPath; the chance it happens is the caller's), in control points: a melee creature taken out of reach of
   all of ours (a turn's walk back: its DPR × pushAway), a fall (its dice as damage, a round of Prone, × pushFall), a damage zone of ours it lands in
   (one hit, × pushZone); 0 past the push's size limit */
Sim.prototype.v2PushValue = function (u, a, t, ctx) {
  const W = u.v2P.w, oh = a.ext.onHit;
  if (!t.onBoard || t.hp <= 0 || sizeIdx(t.size, 2) > sizeIdx(oh.pushMaxSize || 'Huge', 4)) return 0;
  const pp = this.pushPath(u, t, oh.push);
  if (!pp.path.length) return 0;
  const tn = t.n || 1, hp = this.kHp(u, t), threat = 1 + this.kDprW(u, t) / W.dprScale;
  let v = 0;
  const reach = this.meleeReach(t);
  if (reach > 0 && W.pushAway) {
    const mine = ctx.myTeam.filter(o => o !== t && o.onBoard && this.alive(o));
    if (mine.some(o => this.dist(o, t) <= reach) && !mine.some(o => this.gapTo(pp.x, pp.y, tn, o) * 5 <= reach)) v += this.kDpr(u, t) * W.pushAway;
  }
  if (pp.drop >= 2 && W.pushFall) {
    const fall = 3.5 * Math.floor(pp.drop / 2) * this.kMult(u, { type: 'atk', ext: { damageType: 'bludgeoning' } }, t);
    v += (Math.min(fall, hp + W.overkill) * threat * W.damage + this.effectValue({ condition: 'Prone', duration: '1 round' }, t, true, u) * W.ctlRound) * W.pushFall;
  }
  if (W.pushZone) for (const z of this.zones || []) {
    const src = z.dmg && z.act && this.byId[z.src];
    if (!src || src.team !== u.team) continue;
    let inNow = false, inThen = false;
    for (let j = 0; j < tn; j++) for (let i = 0; i < tn; i++) { if (z.cells.has(t.x + i + (t.y + j) * this.W)) inNow = true; if (z.cells.has(pp.x + i + (pp.y + j) * this.W)) inThen = true; }
    if (inThen && !inNow) v += Math.min(this.expected(src, z.act, t), hp + W.overkill) * threat * W.damage * W.pushZone;
  }
  // a painted hazard it lands in (docs/ai-v2.md "Map features"): one hit, through what u's side knows of its resistances, × map.pushHazard
  const Mp = u.v2P.map, hz = Mp.pushHazard && this.T.anyHz && !(t.alt > 0) ? this.hazardOn(pp.x, pp.y, tn, 0) : null;
  if (hz && hz !== this.hazardOn(t.x, t.y, tn, 0)) v += Math.min(avgDice(hz.dice) * this.kMult(u, { type: 'atk', ext: { damageType: hz.type } }, t), hp + W.overkill) * threat * W.damage * Mp.pushHazard;
  return v * W.control;
};
/* a save-or-lose effect on something with Legendary Resistance left (kLegRes): for the burner the plan picked, its share of the burn
   ({ burn }); for anyone else it lands nothing while uses remain, so it is worth legRes / the uses left ({ mult }); null with none left */
Sim.prototype.v2LegResCut = function (u, a, t, ctx) {
  const L = this.kLegRes(u, t);
  if (!(L > 0)) return null;
  const bp = this.v2Burn(u, ctx), mine = bp && bp.on && bp.t === t ? bp.burners.get(u.uid) : null;
  if (mine && mine.a.id === a.id) {
    const ab = a.ext && a.ext.saveAbility, dc = avgDice(a.saveDC);
    const pFail = dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, ab) - dc) / 20)));
    return { burn: pFail * bp.perLR * u.v2P.burn.value };
  }
  return { mult: u.v2P.w.legRes / L };
};
/* ---- removals: Banishment, Maze, 2014 Plane Shift (docs/ai-v2.md "Removed from the fight") ----
   v2Remove: the chance it lands (the save through kSave/kAdv, Plane Shift's touch through hitChance; Maze has none) × what having it away is
   worth (v2RemoveWorth), × 0.1 on a foe already out, Legendary Resistance as for any control (v2LegResCut), × control */
const AWAY_TURN = { condition: 'Incapacitated', duration: '1 round' };      // one turn of it lost
Sim.prototype.v2Remove = function (u, a, t, ctx, noLR) {
  const W = u.v2P.w, X = a.ext.remove, dc = avgDice(a.saveDC), save = dc < 99;
  const pFail = save ? 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - dc) / 20))) : 1;
  const pHit = X.attack ? this.hitChance(u, t, Object.assign({}, a, { type: 'atk', toHit: X.toHit !== undefined ? X.toHit : dc - 8, _range: 5, useSaves: false })) : 1;
  let v = pHit * pFail * this.v2RemoveWorth(u, t, X, ctx);
  if (this.incap(t)) v *= 0.1;                                                // it is out of the fight already (a pattern, a hold)
  if (save && !noLR) { const c = this.v2LegResCut(u, a, t, ctx); if (c) { if (c.burn !== undefined) return c.burn; v *= c.mult; } }
  return v * W.control;
};
/* the chance a removal that lands keeps t away for good: Plane Shift always; Banishment on one of the five types if the caster holds it the
   minute (concKeep: once the rest is down, the side waits it out); otherwise it comes back */
Sim.prototype.v2GoneChance = function (u, t, X) {
  return X.forGood ? 1 : X.kind === 'banishment' && homeElsewhere(t) ? u.v2P.w.concKeep : 0;
};
/* t away, in control points: its turns lost for the rounds the rest of the fight gets done meanwhile (the other foes' kHp over our damage a
   round, at most 8; a lone foe 0: it comes back to a side that waited), capped by how long it stays (Banishment's minute, `left` rounds of
   a running one; Maze's escape chance a round from kSave(int)) and by its life; gone for good, every turn it had left and the kill bonus */
Sim.prototype.v2RemoveWorth = function (u, t, X, ctx, left) {
  const W = u.v2P.w, turn = this.effectValue(AWAY_TURN, t, true, u) * W.ctlRound, life = this.kHp(u, t) / ctx.focusDpr + 0.5;
  const myDpr = ctx.myTeam.reduce((s, o) => s + (o.dpr || 0), 0) * 0.6;
  const rest = Math.min(8, ctx.foes.reduce((s, e) => s + (e === t ? 0 : this.kHp(u, e)), 0) / Math.max(1, myDpr));
  let away = Math.min(rest, left || 10);
  if (X.kind === 'maze') { const p = Math.min(1, Math.max(0, (21 + this.kSave(u, t, 'int') - (X.dc || 20)) / 20)); away = Math.min(away, p > 0.001 ? (1 - Math.pow(1 - p, rest)) / p : rest); }
  if (X.conc) away *= W.concKeep;
  away = Math.min(away, life);
  const g = this.v2GoneChance(u, t, X);
  return (1 - g) * turn * away * W.removeAway + g * (turn * life * W.removeGone + (this.kDpr(u, t) * W.killRounds + 5) * W.kill);
};
/* ---- Legendary Resistance: burn it or race the boss's HP (docs/ai-v2.md) ---- */
// how a condition changes the fight while the boss has it: the share of its damage that still comes, our damage × boost
const BURN_COND = { Paralyzed: [0, 1.4], Unconscious: [0, 1.4], Stunned: [0, 1.2], Petrified: [0, 1.2], Incapacitated: [0, 1],
  Restrained: [0.6, 1.2], Blinded: [0.6, 1.2], Frightened: [0.7, 1], 'Attacks and saves with Disadvantage': [0.7, 1] };
/* the plan for u's side, once a turn: { on, t, burners: Map(uid → { a, pFail, price, alt }), perLR, … } or null when nobody has LR left */
Sim.prototype.v2Burn = function (u, ctx) {
  if (ctx.burn !== undefined) return ctx.burn;
  const cache = this._burnC = this._burnC || {}, c = cache[u.team];
  if (c && c.seq === this.turnSeq) return (ctx.burn = c.plan);
  const plan = u.v2P.burn && u.v2P.burn.modes.indexOf(this.kMode(u.team)) >= 0 ? this.v2BurnPlan(u, ctx, false) : null;
  if (plan && !plan.on && u.v2P.burn.probeBias > 0 && this.kMode(u.team) === 'learn') this.v2Probe(u, ctx, plan);
  cache[u.team] = { seq: this.turnSeq, plan };
  if (plan) this.v2BurnSay(u, plan);
  return (ctx.burn = plan);
};
Sim.prototype.v2BurnPlan = function (u, ctx, doubt) {
  const B = u.v2P.burn, W = u.v2P.w;
  let boss = null, L0 = 0;
  for (const e of ctx.foes) { const l = this.kLegRes(u, e); if (l > 0 && (!boss || this.kHp(u, e) > this.kHp(u, boss))) { boss = e; L0 = l; } }
  if (!boss) return null;
  // what it deals the party a round: its damage (kDpr counts one target; an area attack catches more of us), and in open
  // mode what it has actually dealt so far this fight
  const spread = this.kAreas(u, boss).length ? 1 + 0.75 * Math.min(2, ctx.myTeam.length - 1) : 1, est = this.kDpr(u, boss) * B.share * spread;
  const H = Math.max(1, this.kBossHp(u, boss)), R = Math.max(1, Math.min(8, ctx.rounds));
  let D = est;
  if (this.kMode(u.team) !== 'blind') {                                       // it has watched what the boss does to the party (learn: and this kind earlier today)
    const k = this.kMode(u.team) === 'learn' ? this.kind(u.team, boss) : null;
    D = ((boss.dmgDealt || 0) + (k ? k.dealt : 0) + est * 1.5) / ((boss.fightTurns || 0) + (k ? k.turns : 0) + 1.5);
  }
  // each ally's damage per round against it: its best at-will attack, or 0.7 × a slot spell
  let total = 0;
  const dmg = new Map();
  for (const o of ctx.myTeam) {
    let best = 0;
    for (const a of o.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || !this.usable(o, a) || !this.condOk(o, a)) continue;
      const lv = this.v2CastLevels(o, a);
      if (!lv.length) continue;
      best = Math.max(best, this.expected(o, castCopy(a, lv[0]), boss) * (lv[0] > 0 ? 0.7 : 1));
    }
    dmg.set(o.uid, best * B.eff); total += best * B.eff;
  }
  const altOf = o => dmg.get(o.uid) * (1 + this.kDpr(u, boss) / W.dprScale) * W.damage;
  // damage taken is bounded by what the party has: past a few times its HP it is a lost fight, however long it takes
  const pool = Math.max(1, ctx.myTeam.reduce((t, o) => t + Math.max(0, o.hp), 0)) * B.cap, sat = x => pool * (1 - Math.exp(-x / pool));
  const costRace = sat(H / Math.max(1, total) * D);
  // every disabling save-effect a caster of ours could throw at it: its chance to fail the save, its price, its value once LR is gone
  const cands = [], learnMode = this.kMode(u.team) === 'learn';
  for (const o of ctx.myTeam) {
    if (this.incap(o) || !o.hasSpells) continue;
    for (const a of o.actions) {
      if (a.actionSlot !== 0 || a.type !== 'debuff' || !a.buff || !DANGER_CONDS.includes(a.buff.condition) || (a.ext && a.ext.teleport) || !this.usable(o, a) || !this.condOk(o, a)) continue;
      if (a.ext && a.ext.remove && avgDice(a.saveDC) >= 99) continue;           // Maze: no save, so nothing to burn and nothing LR stops
      const lv = this.v2CastLevels(o, a);
      if (!lv.length) continue;
      const act = castCopy(a, lv[0]), ab = a.ext && a.ext.saveAbility, dc = avgDice(a.saveDC);
      if (!this.v2PoolFor(o, act, ctx).includes(boss)) continue;                // Hold Person on a dragon: not a legal target
      // learn mode with no save of that ability seen yet: give the doubt to the cast (a probe), so the first one finds out
      const unseen = learnMode && !(this.kind(u.team, boss).saves[ab || 'any'] || []).length, guess = unseen && (doubt || !B.probeBias) ? B.probe : 0;
      const pass = dc >= 99 ? 0 : this.kAdv(u, boss, a, Math.min(1, Math.max(0, (21 + this.kSave(u, boss, ab) - guess - dc) / 20)));
      const alt = altOf(o), pFail = 1 - pass;
      const pace = this.v2Pace(o, a, lv[0]);
      cands.push({ o, a, ab: ab || 'any', unseen, pFail, pass, alt, price: pace.base + pace.tax * (alt + pFail * costRace / L0), L: lv[0], fv: this.v2Control(o, act, boss, ctx, true), conc: !!(a._spell && a._spell.conc) });
    }
  }
  const plan = { on: false, t: boss, L0, burners: new Map(), perLR: 0, costRace, costBurn: 0, fu: null, rounds: 0 };
  // the follow-up: the effect worth the most once LR is gone
  let fu = null;
  for (const c of cands) if (!fu || c.fv > fu.fv + 1e-6 || (Math.abs(c.fv - fu.fv) <= 1e-6 && c.price > fu.price)) fu = c;
  if (!fu || fu.pFail < B.minFollow || !(fu.fv > 0)) return plan;
  plan.fu = fu;
  // burners: the cheapest effective effect of each caster not holding something worth more, cheapest caster first
  const picks = [];
  for (const o of ctx.myTeam) {
    let best = null;
    for (const c of cands) if (c.o === o && c !== fu && c.pFail >= B.minFail && (!best || c.price < best.price || (c.price === best.price && c.pFail > best.pFail))) best = c;
    if (!best) continue;
    if (o.concentrating && best.conc && this.v2Holding(o, this.v2Ctx(o, this.speedOf(o))) > B.hold) continue;
    picks.push(best);
  }
  picks.sort((p, q) => p.price - q.price || q.pFail - p.pFail);
  let sum = 0;
  const chosen = [];
  for (const c of picks) { if (sum >= L0) break; chosen.push(c); sum += c.pFail; }
  if (!chosen.length) return plan;
  // the burn: Rb rounds with the burners casting, one round for the follow-up, then the race
  const Rb = Math.max(1, L0 / sum), lost = chosen.reduce((t, c) => t + dmg.get(c.o.uid), 0);
  const M = Math.max(0.01, total - lost);
  let taken, slots = 0;
  const rem1 = H - M * Rb;
  if (rem1 <= 0) taken = sat(H / M * D);                                      // it drops before the LR is gone
  else {
    const fuDmg = dmg.get(fu.o.uid), rem2 = rem1 - Math.max(0.01, total - fuDmg);
    const b = fu.a.buff, cond = (BURN_COND[b.condition] || [0.7, 1]).slice();
    let dur = R;
    if (b.duration === 'repeat the save each round') dur = fu.pass > 0.001 ? (1 - Math.pow(1 - fu.pass, R)) / fu.pass : R;
    if (fu.conc) dur *= W.concKeep;
    if (fu.a.ext && fu.a.ext.endsOnDamage) { dur *= W.lull; cond[1] = 1; }
    let land = 0, miss = 0;
    if (rem2 <= 0) { land = miss = 0; }
    else {
      const d = Math.min(dur, rem2 / Math.max(1, total * cond[1])), rem3 = Math.max(0, rem2 - d * total * cond[1]);
      land = d * D * cond[0] + rem3 / Math.max(1, total) * D;
      miss = rem2 / Math.max(1, total) * D;
      if (fu.a.ext && fu.a.ext.remove) land = (1 - this.v2GoneChance(fu.o, boss, fu.a.ext.remove)) * miss;   // banished: gone for good, or back as it was (the race goes on)
    }
    taken = sat(D * Rb + D + fu.pFail * land + (1 - fu.pFail) * miss);
    plan.rounds = Rb + 1;
    slots += fu.price;
  }
  for (const c of chosen) slots += c.price * Rb;
  plan.costBurn = taken;
  plan.swing = costRace * B.bias - taken - B.slotW * slots - B.margin;
  plan.chosen = chosen;
  plan.cands = cands;
  plan.on = costRace * B.bias > taken + B.slotW * slots + B.margin;
  if (plan.on) {
    plan.perLR = Math.max(0, costRace * B.bias - taken - B.margin) / L0;     // what each use burned is worth: what the whole burn saves, shared out
    for (const c of chosen) plan.burners.set(c.o.uid, { a: c.a, pFail: c.pFail, price: c.price });
  }
  return plan;
};
/* learn mode, plan says race: would it say burn if the saves nobody has tried yet were weak? Then a cheap effect aimed at
   each such save is worth its information: the chance it is weak × what burning would then save (docs/ai-v2.md) */
Sim.prototype.v2Probe = function (u, ctx, plan) {
  const B = u.v2P.burn, hyp = this.v2BurnPlan(u, ctx, true);
  // the estimates of its HP and damage are priors: a burn that looks a little worse than racing may be better once seen
  const swing = hyp && hyp.cands ? hyp.swing + B.probeSlack * hyp.costRace : 0;
  if (!(swing > 0)) return;
  const need = new Set(hyp.chosen.map(c => c.ab));
  if (hyp.fu) need.add(hyp.fu.ab);
  const cheapest = new Map();                                              // each untried save: its cheapest effect
  for (const c of hyp.cands) {
    if (!c.unseen || !need.has(c.ab) || !(c.pFail > 0)) continue;
    if (c.o.concentrating && c.conc && this.v2Holding(c.o, this.v2Ctx(c.o, this.speedOf(c.o))) > B.hold) continue;
    const b = cheapest.get(c.ab);
    if (!b || c.price < b.price || (c.price === b.price && c.pFail > b.pFail)) cheapest.set(c.ab, c);
  }
  const voi = B.probeP * swing * B.probeBias, picks = Array.from(cheapest.values()).sort((p, q) => p.price - q.price || q.pFail - p.pFail);
  const probers = new Map();
  for (const c of picks) {
    if (probers.size >= B.probeMax) break;
    if (voi > c.price && !probers.has(c.o.uid)) probers.set(c.o.uid, { a: c.a, ab: c.ab, voi, price: c.price });
  }
  if (probers.size) { plan.probers = probers; plan.voi = voi; }
};
// one intent line when the plan is first made for a boss, and again when it flips
Sim.prototype.v2BurnSay = function (u, plan) {
  if (!this.record) return;
  const said = this._burnSaid = this._burnSaid || {}, key = u.team + '|' + plan.t.uid;
  const now = plan.on ? 'burn' : 'race';
  if (said[key] === now) return;
  said[key] = now;
  this.ev('intent', plan.on ? `${u.name} wants the party to burn ${plan.t.name}'s resistances first (${plan.L0} left)` : `${u.name} reckons the party should race ${plan.t.name}'s HP`, { uid: u.uid, target: plan.t.uid });
};
/* what Witch Bolt's follow-ups on t are worth over `rounds` more of u's turns, with `hp` of t's left to take (a: the spell) */
Sim.prototype.v2ArcValue = function (u, a, t, ctx, rounds, hp) {
  const W = u.v2P.w, tick = avgDice(a.ext.arc) * this.kMult(u, a, t);
  const life = Math.max(0, hp) / ctx.focusDpr;                  // its side may well drop it before u's next turn
  const n = Math.min(W.arcMax, Math.max(0, rounds), life) * W.concKeep;
  return Math.min(tick * n, Math.max(0, hp)) * (1 + this.kDprW(u, t) / W.dprScale) * W.damage * W.arc;
};
/* what u's running concentration is still worth: the effects it holds on both sides × the rounds they have left, its fog */
Sim.prototype.v2Holding = function (u, ctx) {
  const id = u.concentrating;
  if (!id) return 0;
  if (ctx.holdId === id) return ctx.holding;
  const W = u.v2P.w, R = ctx.rounds;
  let v = 0, exp = 0;                 // our side's extra damage counts once, on the held foe where it is worth most
  for (const o of this.units) {
    if (!o.onBoard || o.dead || o.hp <= 0) continue;
    for (const b of o.buffs) {
      if (b.src !== u.uid || b.id !== id) continue;
      if (b.dot) {
        const a = u.actions.find(x => x.id === id), tick = avgDice(b.dot) * (a ? this.kMult(u, a, o) : 1);
        v += Math.min(tick * Math.min(W.dotMax, Math.max(W.dotMin, R - W.dotLag)) * W.concKeep, this.kHp(u, o) + W.overkill) * (1 + this.kDpr(u, o) / W.dprScale) * W.damage * W.dot * W.dotHold;
      }
      const one = Object.assign({}, b.data, { duration: '1 round' });
      if (o.team === u.team) {
        v += this.effectValue(one, o, false, u) * W.buff * R;
        // Haste: dropping it also costs the ally a turn (lethargy)
        if (b.haste || b.extraSwings || b.heroism) v += this.v2SpellExtra(u, b, o, ctx, false) * W.buff * R + (b.haste ? this.v2RoundWorth(u, o, ctx) : 0);
        continue;
      }
      let r = R;
      if (b.expiry === 'repeat the save each round' && typeof b.dc === 'number' && b.dc < 99) {
        const s = this.kAdv(u, o, !!b.magic, Math.min(1, Math.max(0, (21 + this.kSave(u, o, b.saveAbility) - b.dc) / 20)));
        r = s > 0.001 ? (1 - Math.pow(1 - s, R)) / s : R;
      }
      if (b.endsOnDamage) r *= W.lull;
      const rr = Math.min(r, this.kHp(u, o) / ctx.focusDpr + 0.5) * W.control;
      v += this.effectValue(one, o, true, u) * W.ctlRound * rr;
      exp = Math.max(exp, this.v2Expose(u, o, b.data && b.data.condition, ctx) * rr);
    }
  }
  if (u.arc && u.arc.id === id) {      // a held Witch Bolt: its follow-ups still to come
    const a = u.actions.find(x => x.id === id), t = this.byId[u.arc.t];
    if (a && t && t.onBoard && !t.dead && t.hp > 0) v += this.v2ArcValue(u, a, t, ctx, R, this.kHp(u, t));
  }
  // a foe it holds away (Banishment, Maze): what the rest of its time away is worth
  if (this.awayN) for (const o of this.units) if (o.removed && o.removed.by === u.uid && o.removed.id === id && o.team !== u.team && !o.dead) {
    const sp = u.actions.find(x => x.id === id), X = sp && sp.ext && sp.ext.remove;
    if (X) v += this.v2RemoveWorth(u, o, X, ctx, Math.max(1, o.removed.until - this.round + 1)) * W.control;
  }
  for (const z of this.zones || []) {
    if (z.src !== u.uid || z.id !== id) continue;
    if (z.rough) v += W.zone;
    if (z.fog || z.dark) for (const e of ctx.foes) if (z.cells.has(e.x + e.y * this.W)) v += this.kDpr(u, e) * 0.5;
    if (z.dmg) for (const e of ctx.foes) if (this.coversIn(this.zoneCells(z), e)) v += Math.min(this.expected(u, z.act, e), this.kHp(u, e)) * (1 + this.kDpr(u, e) / W.dprScale) * W.damage * Math.min(1, W.zoneStay + (z.follow ? W.zoneFollow : 0)) * R;
  }
  if (this.summonN) v += this.v2SummonHeld(u, ctx, id);       // the creatures it holds by this spell (docs/ai-v2.md "Summons and companions")
  v += exp;
  ctx.holdId = id; ctx.holding = v;
  return v;
};
/* An obscuring or lighting zone (Fog Cloud, Darkness, Daylight) on t from (x, y), in damage per round × light.obscureRounds (docs/ai-v2.md
   "Phase 10"; it replaces "Fog Cloud in one currency"): the zone is put on the board for a moment (the sight arrays only, nothing moves), and for
   every foe and every creature of ours, what each deals the other side is scaled by how the sight between them changes: its attack rolls by
   Advantage / Disadvantage (light.advMult / light.disMult), a caster's share that needs sight ("a creature you can see": light.sightShare of the
   1 − rolls.casterAtk that does not roll) lost while it can't see. The foes' loss less ours. Foes' senses go through kSensesOf; Sunlight Sensitivity counts. */
Sim.prototype.v2ObscureValue = function (u, a, t, pool, x, y) {
  const Z = a.ext.zone;
  if (this.zones && this.zones.some(z => z.src === u.uid && z.id === a.id)) return -Infinity;      // one of its own is up already
  const L = u.v2P.light, Wr = u.v2P.rolls, live = pool.filter(o => o.hp > 0);
  const ac = this.areaCatch(a, t, x, y, live, u);
  if (!ac) return -Infinity;
  const foes = this.enemiesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o) && !this.isHidden(o));
  const mine = this.alliesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o));
  if (!foes.length || !mine.length) return 0;
  const T = this.T, N = this.W * this.H, cells = ac.cells.map(c => c[0] + c[1] * this.W);
  const share = (o, own) => (own ? o.actions.some(q => q._spell) : this.kCaster(u, o)) ? Wr.casterAtk : 1;     // the part of its damage from attack rolls
  const mult = (A, B) => {       // what A deals B, as a share of its plain damage, with the sight as it stands
    const see = this.kSees(u, A, B), seen = this.kSees(u, B, A), adv = !seen, dis = !see || (A.sunSens && this.lightOn(A.x, A.y, A.n) === 3);
    const r = adv && !dis ? L.advMult : dis && !adv ? L.disMult : 1, sh = share(A, A.team === u.team);
    return sh * r + (1 - sh) * (see ? 1 : 1 - L.sightShare);      // of the rest, the share aimed at "a creature you can see" (areas are not)
  };
  const dpr = (A) => A.team === u.team ? (A.dpr || 0) : this.kDpr(u, A);
  const sweep = () => {
    let f = 0, m = 0;
    for (const A of foes) { let s = 0; for (const B of mine) s += mult(A, B); f += dpr(A) * s / mine.length; }
    for (const A of mine) { let s = 0; for (const B of foes) s += mult(A, B); m += dpr(A) * s / foes.length; }
    return { f, m };
  };
  const before = sweep();
  // the zone, for a moment: the sight arrays and their caches only (applyZones would move the board's version)
  const keep = { fog: T.fog, fogOnly: T.fogOnly, mdark: T.mdark, sunZ: T.sunZ, losC: T.losC, fogOC: T.fogOC, any: T.any, lm: this._lm, lmVer: this._lmVer, so: this._sightOn, sv: this._sightVer, lb: this._lbC, lbv: this._lbVer };
  const add = (arr, v) => { const m = arr ? arr.slice() : new Uint8Array(N); for (const i of cells) if (i >= 0 && i < N) m[i] = v; return m; };
  try {
    if (Z.fog || Z.dark) { T.fog = add(T.fog, 1); if (Z.fog) T.fogOnly = add(T.fogOnly, 1); else T.mdark = add(T.mdark, 1); }
    if (Z.light) {
      T.sunZ = add(T.sunZ, 3);
      const L3 = (this.zones || []).filter(z => z.dark && (z.lvl || 0) <= 3 && cells.some(i => z.cells.has(i)));      // the Darkness it would end
      if (L3.length && T.mdark) { T.mdark = T.mdark.slice(); T.fog = T.fog.slice(); for (const z of L3) z.cells.forEach(i => { T.mdark[i] = 0; if (!(T.fogOnly && T.fogOnly[i])) T.fog[i] = 0; }); }
    }
    T.losC = new Map(); T.fogOC = new Map(); T.any = true; this._lm = null; this._sightOn = undefined; this._lbC = null;
    const after = sweep();
    return ((before.f - after.f) - (before.m - after.m)) * L.obscureRounds;
  } finally {
    T.fog = keep.fog; T.fogOnly = keep.fogOnly; T.mdark = keep.mdark; T.sunZ = keep.sunZ; T.losC = keep.losC; T.fogOC = keep.fogOC; T.any = keep.any;
    this._lm = keep.lm; this._lmVer = keep.lmVer; this._sightOn = keep.so; this._sightVer = keep.sv; this._lbC = keep.lb; this._lbVer = keep.lbv;
  }
};
/* friendly fire: what catching these allies costs, more for the ones that matter */
/* a teleport's departure burst (ext.leave, Deathly Teleport): the foes within its radius of where u stands now at their bare value, less its
   friendly fire (docs/ai-v2.md "Boss kit self-care"); a failed DC 99 save is the statblock's "takes" (no roll) */
Sim.prototype.v2LeaveValue = function (u, a, ctx) {
  const L = a.ext && a.ext.leave;
  if (!L) return 0;
  if (!a._leaveAct) a._leaveAct = { id: a.id + '-leave', name: a.name, type: 'atk', useSaves: true, toHit: 99, halfOnSave: false, dpr: L.dice, targets: 1, target: 'enemy with most HP', freq: 'at will', condition: 'default', actionSlot: -9, ext: { damageType: L.type, range: L.radius, magicEffect: true } };
  let v = 0;
  const friends = [];
  for (const t of this.units) {
    if (t === u || t.dead || !t.onBoard || this.dist(u, t) > L.radius) continue;
    if (t.team === u.team) friends.push(t); else v += Math.max(0, this.v2Value(u, a._leaveAct, t, ctx, true).val);
  }
  return friends.length ? v - this.v2FF(u, a._leaveAct, friends) : v;
};
Sim.prototype.v2FF = function (u, a, friends) {
  const W = u.v2P.w;
  let p = 0;
  for (const f of friends) p += this.friendPenalty(u, a, [f]) * (f === u ? 1 : 1 + (f.dpr || 0) / W.dprScale);
  return p * W.ffValue;
};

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
const T_DUR = { round: '1 round', save: 'repeat the save each round', fight: 'entire encounter', next: 'until the end of its next turn' };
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
  return out;
};
Sim.prototype.v2ManPool = function (u, a, ctx) {
  if (a.man === 'escape') { const g = this.byId[u.grappledBy]; return g && g.onBoard && !g.dead ? [g] : []; }
  if (a.man === 'help' && !ctx.myTeam.some(o => o !== u && !this.incap(o))) return [];
  const big = sizeIdx(u.size, 2) + 1, near = (ctx.speed || 0) + 5;      // only what it can reach this turn
  return ctx.foes.filter(t => t.onBoard && t.hp > 0 && this.dist(u, t) <= near && !this.charmedBy(u, t) && !this.isHidden(t) &&
    (a.man === 'help' || (sizeIdx(t.size, 2) <= big && (a.man !== 'grapple' || (!t.grappledBy && !t.swallowedBy)))));
};
/* the chance a Strength-or-Dexterity save against dc fails (t picks the better of its two, as u's side knows them) */
Sim.prototype.v2ManLand = function (u, t, dc) {
  return 1 - Math.min(1, Math.max(0, (21 + Math.max(this.kSave(u, t, 'str'), this.kSave(u, t, 'dex')) - dc) / 20));
};
Sim.prototype.v2ManValue = function (u, a, t, ctx) {
  const M = u.v2P.man, k = a.man;
  if (k === 'help') return this.v2HelpValue(u, t, ctx) * M.help;
  if (k === 'escape') return this.v2EscapeValue(u, ctx) * M.escape;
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
  if (!t.onBoard || t.hp <= 0 || t.grappledBy || t.swallowedBy || this.incap(t)) return 0;
  const esc = Math.min(0.95, Math.max(0.05, (21 + Math.max(this.kSave(u, t, 'str'), this.kSave(u, t, 'dex')) - g.dc) / 20));
  // a creature known to teleport (kTeleport) is out of the grip on its next turn: × man.tpRounds
  const rounds = this.kTeleport(u, t) ? M.tpRounds : Math.min(M.rounds, 1 / esc);
  const tDpr = this.kDpr(u, t), others = ctx.myTeam.filter(o => o !== u && o.onBoard && this.alive(o));
  let kr = this.kReach(u, t);
  if (kr === null) { kr = 5; for (const b of t.actions) if (b.actionSlot === 0 && b.type === 'atk' && (b._range || 5) > kr) kr = b._range; }
  const far = kr > 10, caster = this.kCaster(u, t), reach = this.kOf(u, t) ? 5 : Math.max(5, this.meleeReach(t));
  const atkShare = caster ? 0.4 : 0.9;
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
  return v * rounds * W.control;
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
  if (stuck) v = v * M.rounds + this.kDpr(u, t) * (this.kCaster(u, t) ? 0.4 : 0.9) * M.dis * M.rounds;
  ce.set(key, v);
  return v;
};
Sim.prototype.v2ShoveValue = function (u, t, ctx) {
  const prone = this.has(t, ['Prone']) ? 0 : this.v2ProneValue(u, t, ctx) * u.v2P.w.control;
  return Math.max(prone, this.v2PushValue(u, { type: 'atk', ext: { onHit: { push: 5 } } }, t, ctx));
};
/* the shove's pick once it lands: 5 ft away or Prone, the better (manDo) */
Sim.prototype.v2ShovePick = function (u, t) {
  const ctx = this.v2Ctx(u, 0);
  return this.v2PushValue(u, { type: 'atk', ext: { onHit: { push: 5 } } }, t, ctx) > (this.has(t, ['Prone']) ? 0 : this.v2ProneValue(u, t, ctx) * u.v2P.w.control) ? 'push' : 'prone';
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
Sim.prototype.v2EscapeValue = function (u, ctx) {
  const g = this.byId[u.grappledBy], M = u.v2P.man, W = u.v2P.w;
  if (!g || !u.grappleInfo) return 0;
  const p = Math.min(0.95, Math.max(0.05, (21 + u.escapeBonus - u.grappleInfo.escapeDC) / 20));
  let held = 0;
  if (g.actions.some(a => a.ext && a.ext.swallow && this.usable(g, a))) held += this.kDpr(u, g) * 2 + 10;
  if (u.grappleInfo.restrains) held += this.effectValue({ condition: 'Restrained', duration: '1 round' }, u, true, g) * W.ctlRound;
  const foes = ctx.foes.filter(e => e !== g && e.onBoard && e.hp > 0);
  held += (u.dpr || 0) * (u.hasSpells ? 0.4 : 0.9) * M.dis * (foes.length / (foes.length + 1));
  if (this.backLine(u)) held += this.kDpr(u, g) * M.holdBack;
  else if (foes.length) held += (u.dpr || 0) * M.pin * foes.filter(e => this.dist(u, e) > 5).length / (foes.length + 1);
  return p * held;
};

Object.assign(ENG, { isReckless, castCopy, deathOdds });
})(typeof window !== 'undefined' ? window : globalThis);
