/* TACTICAL ENGINE: AI v2 (file list and how the parts share names: js/engine/base.js).
   Who plays v2 (v2Eligible, v2Setup), casters and slot levels, downed and dead allies, pacing, danger, posture,
   what an option is worth (v2Value, v2SelfValue, v2AllyValue, v2Control), the Legendary Resistance burn plan,
   running concentration (v2Holding), friendly fire. Settings: ai-v2-data.js. Design: docs/ai-v2.md. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { rollDice, avgDice, gearWeapon, healAvg, INCAP, DANGER_CONDS, homeElsewhere, ADV_TARGET, ADV_SELF, sizeIdx, smiteOf, smiteDice, effectName, isHpPool, freqKind, Sim, areaSpec, areaTest, isHideAction, bodyEdge, offBody, areaOnBody, AI_BASE, aiProfile, tierOf, tierProfile, DUR_WEIGHT, damageMultFor, AURA_IF, concSpell, makeUnit, summonTemplate, typeOk, HAZARDS, HAZARD_BY_ID, FIRE, upBuffed, globeCells, turnEffect, magicSource } = ENG;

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
  o._L = L;                                       // the level it is cast at (v2SummonValue, healAvg)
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
  const free = a.ext && a.ext.freeCast && !smiteOf(a) && this.freeCast(u, a);     // Mystic Arcanum: the free cast is level 0 (smites price theirs in v2SmiteBest)
  if (L0 < 0) return free ? [0] : [];
  const out = free ? [0, L0] : [L0];
  if (a._spell.upcast || a._spell.upcastTargets || (a.ext && (a.ext.upBuff || (a.ext.burst && a.ext.burst.up))) || smiteOf(a)|| (a.ext && a.ext.summon && (a.ext.summon.scale || a.ext.summon.countUp))) for (let l = L0 + 1; l <= ((a.ext && a.ext.maxSlot) || 9) && out.length < 3; l++) if (u.slots[l - 1] > 0) out.push(l);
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
  return this.units.filter(o => o.team === team && o.isPC && o.dead && !o.fled && !o.dust && o.diedFight === this.fightSeq && this.round - o.diedRound <= REVIVIFY_ROUNDS);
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
  return (P.reviveLife + (res.t.dpr || 0) * P.reviveDay * (F === undefined ? this.deathAhead(u) : F)) * (this.v2Doomed(u) ? P.losing : 1);
};
/* the fights a death of one of u's side costs (docs/ai-v2.md "Phase 14"): the rest of today (leftFor), and the fights on later days of the run
   × pacing.laterDays, less raiseCut of those when someone standing on the side can raise the dead at a rest (raiseReady). A one-day run: leftFor */
Sim.prototype.deathAhead = function (u) {
  const left = this.leftFor(u);
  if (u.team !== 'party' || !(this.runLeft > this.encountersLeft)) return left;
  const P = u.v2P.pacing;
  return left + (this.runLeft - this.encountersLeft) * P.laterDays *(1 - P.raiseCut * (this.raiseReady(u.team) ? 1 : 0));
};
Sim.prototype.raiseReady = function (team) {
  return this.units.some(o => o.team === team && o.isPC && !o.dead && o.slotsMax && o.actions.some(a => a.ext && a.ext.raise && a._spell && o.slotsMax.slice(a._spell.level - 1).some(n => n > 0)));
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
  if (a._spell && a._spell.level && L === 0 && a.ext && a.ext.freeCast && !smiteOf(a)) {        // the free cast (Mystic Arcanum): one use of its own pool
    const k = a.ext.freeCast, r = u.resMax && u.resMax[k];
    if (r && r.atWill) return null;                                    // Spell Mastery: at will, nothing spent
    // a pool several spells share (Divine Intervention) is worth the highest of them: its use is priced as that cast (docs/ai-v2.md "Phase 15")
    let top = u._freeTop && u._freeTop[k];
    if (top === undefined) { top = 0; for (const x of u.actions) if (x._spell && x.ext && x.ext.freeCast === k) top = Math.max(top, x._spell.level); (u._freeTop = u._freeTop || {})[k] = top; }
    return { key: 'res:' + k, reset: r && r.reset === 'sr' ? 'sr' : 'lr', n: 1, free: Math.max(a._spell.level, top) };
  }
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
  if (a.ext && a.ext.innateSpell && this.sustaining(u, a)) return { base: 0, tax: 0 };      // a held innate spell used again spends nothing
  const pl = this.v2Pool(u, a, L);
  if (!pl || pl.n < 0) return { base: 0, tax: 0 };
  const P = u.v2P.pacing;
  let F = u.team === 'party' ? this.leftFor(u) : 0;                      // a monster's day is this fight
  // slots kept for Revivify are out of the pool, and taking one costs what the ally is worth
  const res = pl.slots ? this.v2Reserve(u) : null, kept = res ? res.levels : 0, keep = res ? this.v2KeepCost(u, res, pl.n, F) : 0;
  if (pl.reset === 'sr') F = Math.min(F, typeof this.fightsBeforeRest === 'number' ? this.fightsBeforeRest : P.srFights);
  // spell slots are one pool counted in slot levels (plus what Arcane Recovery will win back); anything else, in uses
  const base = pl.slots ? P.slot * pl.n * (1 + P.slotUp * (pl.n - 1)) : pl.free ? P.slot * pl.free * (1 + P.slotUp * (pl.free - 1)) * P.freeLevel : Math.max(4, u.dpr) * P.costPerUse * pl.n;
  // no fight ahead: a slot is still worth its best use later in this one, when the fight should outlast them
  if (!F) return { base: keep + base * (pl.slots ? Math.min(P.lastCap, Math.max(P.lastFight, (u._v2c ? u._v2c.rounds : 3) * P.lastRound / Math.max(1, slotLevels(u) - kept))) : P.lastFight) * (this.losing(u) ? P.losing : 1), tax: 0 };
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
  // each side of the draw × the worth per hit point of who takes it (docs/ai-v2.md "AI backlog" 3, w.worthDraw; step 9 used worthHp here)
  const wk = W.drawFire && u.v2P ? (u.isPC ? W.worthDrawPC : W.worthDraw) : 0, worthOf = o => wk ? this.v2WorthOf(u, o, wk) : 1;
  const crowdOn = !!(this.crowdOn && W.crowdRisk), covOn = !!((this.T.any && W.coverRisk) || crowdOn);
  // the cover foe e's shot has at u standing on (x, y), and the weight it is priced at: terrain (w.coverRisk), or a creature in the way
  // (w.crowdRisk, docs/ai-v2.md "Cover from creatures": the one cover u may place itself behind an ally for)
  const coverOf = (e, x, y) => {
    let c = 0, wt = 0;
    if (this.T.any && W.coverRisk) { c = this.coverBetween(e.x, e.y, x, y, e.alt || 0, u.alt || 0); wt = W.coverRisk; }
    if (crowdOn && c < 2) { const cc = this.crowdCover(e.x, e.y, e.n || 1, e.alt || 0, e, u, x, y); if (cc > c) { c = cc; wt = W.crowdRisk; } }
    return { c, wt };
  };
  const bestOn = (e, o) => { let d = 0; for (const a of e.actions) if (a.actionSlot === 0 && a.type === 'atk' && this.usable(e, a) && !(a.ext && a.ext.swallow)) d = Math.max(d, this.expected(e, a, o)); return d; };
  const info = foes.filter(e => !this.incap(e) && e.hp > 0).map(e => {
    let dmg = 0, reach = 5, p = Math.min(0.95, Math.max(0.05, (21 + 5 - this.ac(u)) / 20)), hitDmg = 0, pAny = 0, bestA = null;
    if (blindTo) { dmg = this.kDpr(u, e) * blindHit(u); reach = this.kReach(u, e); hitDmg = dmg; pAny = 0.5; }
    else for (const a of e.actions) {
      if (a.actionSlot !== 0 || a.type !== 'atk' || !this.usable(e, a) || (a.ext && a.ext.swallow)) continue;
      const d = a._near ? this.nearRead(() => this.expected(e, a, u)) : this.expected(e, a, u);     // a long-range attack read at its normal range (far below)
      if (d > dmg) {
        dmg = d; reach = Math.max(5, a._range || 5); p = a.useSaves ? 1 : a._near ? this.nearRead(() => this.hitChance(e, u, a)) : this.hitChance(e, u, a); bestA = a;
        const n = a.targets || 1;
        if (a.useSaves) { hitDmg = 0; pAny = 0; } else { hitDmg = d / Math.max(0.05, p * n); pAny = 1 - Math.pow(1 - p, n); }   // one hit's damage, the chance one lands
      }
    }
    const move = e.grappledBy || this.has(e, ['Restrained']) ? 0 : this.speedOf(e);
    const near = myTeam.filter(o => o !== u && this.dist(o, e) <= move + reach), others = near.length;
    // its best attack has a long range (docs/ai-v2.md "Long range and the next turn's attack"): a square it reaches only past the normal range after
    // its move takes that roll with Disadvantage. dmg was read at the normal range (far.up 1); far.mul: the long band's share of that
    let far = null;
    if (bestA && bestA._near && !bestA.useSaves && this.longDis(e, u, bestA, { far: true })) {
      const pN = this.hitChance(e, u, bestA, { far: false }), pF = this.hitChance(e, u, bestA, { far: true });
      if (pN > 0 && pF > 0) far = { r: move + bestA._near, up: 1, mul: pF / pN };     // (dmg was read at the normal range)
    } else if (blindTo) {
      // learn and blind: what it was seen to use reaches kReach, its normal range kNear; past move + kNear its rolls take Disadvantage, two hits
      // needed where one was (× p, the blind hit chance); kDpr mixes both bands, so dmg stays as read
      const kn = this.kNear(u, e);
      if (kn && kn < reach) far = { r: move + kn, up: 1, mul: Math.min(0.95, Math.max(0.3, (21 + 5 - u.baseAC) / 20)) };
    }
    // draw: what this enemy deals our creatures in its reach, the mean over them (what one more body beside them takes off them, ÷ (N + 1))
    // each × the worth per hit point of who takes it (step 9: v2WorthMap)
    let allyDmg = 0;
    if (W.drawFire && others) { for (const o of near) allyDmg += (blindTo ? this.kDpr(u, e) * blindHit(o) : bestOn(e, o)) * worthOf(o); allyDmg /= others; }
    let cutRaw = 0;
    if (cutR && hitDmg > 0) {
      const mult = typeof cutR.buff.damageTakenMultiplier === 'number' ? cutR.buff.damageTakenMultiplier : 1, red = avgDice(cutR.buff.damageReduction || 0);
      cutRaw = pAny * Math.min(hitDmg, Math.max(hitDmg * (1 - mult), red));
    }
    // the draw is what the others take more than u would in their place (its cut counted): only a harder target draws fire worth having
    const cut = cutRaw * W.soakCut;
    allyDmg = Math.max(0, allyDmg - W.drawHard * Math.max(0, dmg - cutRaw) * worthOf(u));
    // (an aura that sets creatures alight adds the fire ticks u would take, × alight.aura; docs/ai-v2.md "Burning and jumps")
    const alW = () => { const A = (u.v2P || AI_BASE).alight.aura; return A > 0 && u.v2P ? this.v2AlightWorth(u, u) * A : 0; };
    const aura = e.actions.filter(a => (a.actionSlot === 5 || a.actionSlot === 6) && a.type === 'atk' && this.usable(e, a)).map(a => ({ r: Math.max(5, a._range || 10), d: this.expected(e, a, u) + (a.ext && a.ext.burns ? alW() : 0) }));
    // attacks it holds (Held Shot; docs/ai-v2.md "Violana Minuzzi"): whoever moves or acts within their range draws them, as far as u's side knows (v2HeldThreat)
    if (e.held && e.held.n > 0) { const hd = this.v2HeldThreat(u, e); if (hd) aura.push(hd); }
    // a known aura trait that hurts a foe starting its turn within reach (C2, nearTurnStart; vocab.auraDmg)
    const VA = (u.v2P || AI_BASE).vocab.auraDmg;
    if (e.traits && e.traits.nearTurnStart && VA) for (const tr of this.kTraits(u, e, 'nearTurnStart')) {
      const w = tr.if.find(c => c && 'within' in c);
      if (!w || !tr.if.every(c => c && Object.keys(c).every(k => AURA_IF[k])) || !this.tCond(e, tr.if.filter(c => !('within' in c)), { tgt: u })) continue;
      for (const x of tr.do) if (x.damage && (x.damage.to || 'other') === 'other') aura.push({ r: w.within, d: this.v2TraitDmg(u, x.damage) * VA });
      // a condition it gives on a failed save (the Pit Fiend's Fear Aura; docs/ai-v2.md "The last of the SRD", 1): the chance × what the condition costs u
      for (const x of tr.do) if (x.condition && (x.condition.to || 'other') === 'other' && (u.v2P || AI_BASE).srd.auraCond > 0) {
        const sv = x.condition.save, pf = sv ? 1 - Math.min(1, Math.max(0, (21 + this.kSave(u, u, sv.ability) - sv.dc) / 20)) : 1;
        aura.push({ r: w.within, d: pf * this.effectValue({ condition: String(x.condition.name).trim().toLowerCase().replace(/^./, c => c.toUpperCase()), duration: '1 round' }, u, true) * W.ctlRound * VA * (u.v2P || AI_BASE).srd.auraCond });
      }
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
    // a ranged foe's roll against the cover u would have on a square (docs/ai-v2.md "Movement review" 3): its chance to hit with no cover
    // (open: p had the cover u has now in it; learn and blind: an estimate without cover), read per square in `at`
    let cov = null;
    if (covOn && reach > 10 && hitDmg > 0) { const cNow = coverOf(e, u.x, u.y).c; cov = { base: (blindTo ? Math.min(0.95, blindHit(u) * 0.65) : p) + (blindTo ? 0 : cNow / 20), cNow }; }
    return { e, dmg, p, reach: move + reach, others, aura, zone, allyDmg, cut, cov, far };
  });
  // the share of a ranged foe's round that gets past the cover u has on (x, y), against what it has now, × w.coverRisk (the foe may walk round it)
  const covAt = (ti, x, y) => {
    const C = ti.cov, cw = coverOf(ti.e, x, y), c = cw.c;
    if (c === C.cNow) return 1;
    const q = v => Math.min(0.95, Math.max(0.05, C.base - v / 20));
    return 1 + (q(c) / q(C.cNow) - 1) * (cw.wt || W.coverRisk || W.crowdRisk);
  };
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
  // squeezing (docs/ai-v2.md "Squeezing"): on a square where its body has to squeeze, a foe's attack rolls have Advantage: its share × (1 − (1 − p)²) / p, against
  // the roll u has now, × map.squeeze (only a big creature on a map with walls can)
  const sqOn = Mp.squeeze > 0 && this.canSqueeze(u), sqNow = !!u.sqN;
  const sqRatio = (ti, x, y) => {
    if (!sqOn || ti.p >= 1 || ti.p <= 0) return 1;
    const here = this.squeezeAt(u, x, y);
    if (here === sqNow) return 1;
    const g = 1 + ((1 - (1 - ti.p) * (1 - ti.p)) / ti.p - 1) * Mp.squeeze;
    return here ? g : 1 / g;
  };
  const at = (x, y) => {
    let t = 0, soak = 0;
    for (const ti of info) {
      const d = this.distXY(x, y, ti.e), s1 = shareAt(ti, x, y, d), s0 = s1 && ti.cov ? s1 * covAt(ti, x, y) : s1, s2 = s0 && sightD ? s0 * sightAt(ti, x, y) : s0, s = s2 && sqOn ? s2 * sqRatio(ti, x, y) : s2;
      if (s) { t += ti.dmg / (1 + ti.others) * s * (ti.far ? ti.far.up * (d > ti.far.r ? ti.far.mul : 1) : 1); if (ti.cut) soak = Math.max(soak, ti.cut / (1 + ti.others) * s); }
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
  // an aim as a test (areaTest: is this square inside?), and how many of the others it catches
  const onBody = (inside, bx, by, bn) => { for (let j = 0; j < bn; j++) for (let i = 0; i < bn; i++) if (inside(bx + i, by + j)) return true; return false; };
  const caughtIn = inside => { let c = 0; for (const o of mine) if (onBody(inside, o.x, o.y, o.n || 1)) c++; return c; };
  const aimOf = (spec, px, py, ax, ay) => { const inside = areaTest(spec, px, py, ax, ay); return { inside, c: caughtIn(inside) }; };
  const areas = [];
  const addArea = (e, ar, P, per) => {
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
        A.aims.push(aimOf(spec, px, py, ax, ay));
      }
      A.far = (ar.size + 5) / 5;                                     // squares from its body beyond which no aim reaches
    } else if (ar.shape === 'emanation') {
      spec.bn = en;
      A.aims.push(aimOf(spec, e.x, e.y, e.x, e.y));
      A.far = n + 1;
    } else if (ar.prior) {
      // a guessed area (kAreaPrior): the group of us round the square (grpOf) alone, no aims: a guess is not worth pricing each landing point
    } else {
      // a burst set down at a point: centred on one of us, within its range + the move to get there
      A.point = true; A.reachFt = ar.range + (e.grappledBy || this.has(e, ['Restrained']) ? 0 : this.speedOf(e));
      for (const o of mine) if (this.gapTo(o.x, o.y, 1, e) * 5 <= A.reachFt) A.aims.push(aimOf(spec, o.x, o.y, o.x, o.y));
    }
    areas.push(A);
  };
  // the areas a learning side only guesses party members hold (kAreaPrior: one shape, the same for each) are one expected area, its damage the sum
  // of theirs, set off from the nearest of them: priced once, not once per party member (docs/ai-v2.md "Smarter monsters in learn", step 2)
  let guess = null;
  for (const e of foes) if (!this.incap(e)) for (const ar of this.kAreasNext(u, e)) {
    const P = Math.min(1, ar.ready * W.areaUse), per = ar.dmg * W.areaSave;
    if (!(P * per > 0)) continue;
    if (!ar.prior) { addArea(e, ar, P, per); continue; }
    if (!guess) guess = { e, ar, v: 0, P: 0 };
    else if (this.gapTo(u.x, u.y, un, e) < this.gapTo(u.x, u.y, un, guess.e)) guess.e = e;
    guess.v += P * per; guess.P += P;
  }
  if (guess) { const P = Math.min(1, guess.P); addArea(guess.e, guess.ar, P, guess.v / P); }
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
      for (const am of A.aims) if (am.c + 1 > M1 && onBody(am.inside, x, y, un)) M1 = am.c + 1;
      if (A.point && this.gapTo(x, y, 1, A.e) * 5 <= A.reachFt) M1 = Math.max(M1, 1 + caughtIn(areaTest(A.spec, x, y, x, y)));
      // it picks a group of us in proportion to its size (N of us in reach): what u adds to our expected creatures caught, (M1² − (M1 − 1)²) / N
      pen += A.P * A.per * (2 * (M1 - 1) + 1) / A.N;
    }
    spC.set(key, pen);
    return pen;
  };
  const adjC = new Map(), hitC = new Map();
  const oaFoes = foes.filter(e => e.reaction && !e.noOA && !(e.noOAvs && this.oaBarred(e, u)) && !this.incap(e) && this.meleeReach(e) > 0);     // (Pistol Whip: not against u)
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
      const a = this.oaAttack(e, 5);
      v = !a ? 0 : blindTo ? this.kDpr(u, e) * 0.4 : this.expected(e, Object.assign({}, a, { targets: 1 }), u);
      hitC.set(e, v);
    }
    return v;
  };
  const flyby = (u.flyby && u.fly) || u.agile;    // Flyby: its flights provoke nothing (docs/ai-v2.md "Strike, then step back")
  const oa = path => {
    if (!path.length || flyby) return 0;
    let cost = 0, cx = u.x, cy = u.y;
    const used = new Set();
    const pass = st => {
      for (const e of adjAt(cx, cy)) {
        if (used.has(e) || this.distXY(st.x, st.y, e) <= this.meleeReach(e)) continue;
        cost += oaHit(e); used.add(e);
      }
      cx = st.x; cy = st.y;
    };
    for (const st of path) {
      if (st.jump && st.over) for (const v of st.over) pass(v);      // a jump: each square it passes over provokes as a step would (moveAlongSteps)
      pass(st);
    }
    return cost;
  };
  // a flyer changing height beside a foe leaves its reach too (settleAltitude); z = the height it goes to, over the ground there
  const altOa = (x, y, z) => {
    if (flyby) return 0;
    let cost = 0;
    const zm = (this.T.anyH ? this.T.h[x + y * this.W] : 0) + z;
    for (const e of adjAt(x, y)) if (Math.max(this.gapTo(x, y, u.n, e), Math.abs(this.zOf(e) - zm)) * 5 > this.meleeReach(e)) cost += oaHit(e);
    return cost;
  };
  return { info, at, draw, spacing, oa, altOa, haz, hzOn: !!hzE };
};
Sim.prototype.v2Ctx = function (u, speed) {
  const key = this.turnSeq + ':' + (this.posVer || 0) + ':' + speed + ':' + u.hp + ':' + u.buffs.length + ':' + this.units.reduce((t, o) => t + (o.hp > 0 ? 1 : 0), 0) + (u.berserkOn ? ':b' : '');
  if (u._v2c && u._v2c.key === key) return u._v2c;
  // berserk (berserkTick, a rule): the one creature it fights is the nearest it can see, friend or foe
  const mad = u.berserkOn ? this.berserkFoe(u) : null;
  const foes = mad ? [mad] : this.enemiesOf(u).filter(e => e.onBoard && this.alive(e));
  const pol = u.v2P.finishDowned;
  // downed PCs by the policy; a foe down with Regeneration that holds, when the side knows what stops it (kRegenStop)
  const downed = mad ? [] : this.enemiesOf(u).filter(e => e.onBoard && !e.dead && e.hp <= 0 && (e.isPC ? pol !== 'never' && (pol === 'always' || e.downs >= 2) : e.regenDown && !!this.kRegenStop(u, e)));
  const myTeam = this.alliesOf(u).filter(o => o.onBoard && this.alive(o) && o !== mad);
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
  const under = this.enemiesOf(u).filter(e => e.under && this.alive(e));      // foes seen to go under the ground (docs/ai-v2.md "Burrowing"): a readied swing waits for them
  const ctx = { key, speed, foes, under, pool: foes.concat(downed), myTeam, danger, rounds, incoming: Math.max(danger.at(u.x, u.y), proj), main,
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
  // (temporary HP serve an ally at full HP too: healNeeded asks that it has none)
  if (a.type === 'heal') return this.alliesOf(u).filter(o => o.onBoard && !o.dead && ((a.ext && a.ext.aid) || o.hp < o.maxHp || (a.tempHP && o.hp > 0)) && (a.condition !== 'ally at 0 HP' || o.hp <= 0) && this.healNeeded(u, a, o));
  if (a.ext && a.ext.stabilize) return this.alliesOf(u).filter(o => o.onBoard && !o.dead && o.hp <= 0 && !o.stable);
  if (a.ext && a.ext.cure) return this.alliesOf(u).filter(o => o !== u && o.onBoard && !o.dead && this.curable(a, o).length);
  if (a.type === 'buff') return this.alliesOf(u).filter(o => o.onBoard && this.alive(o) && !this.alreadyHas(a, o) && !o.buffs.some(b => b.id === a.id && b.src === u.uid));
  if (a.type !== 'atk' && a.type !== 'debuff') return [];
  if (a.ext && a.ext.consume) return this.enemiesOf(u).filter(t => this.consumable(t) && this.mayHitDowned(u, t));     // by its own policy on the downed
  if (a.ext && a.ext.arcOf) { const t = u.arc && this.byId[u.arc.t]; return t && t.onBoard && !t.dead ? [t] : []; }      // the arc's one creature
  let p = (a.type === 'atk' ? ctx.pool : ctx.foes).filter(e => !this.alreadyHas(a, e) && !this.charmedBy(u, e) && !this.isHidden(e));      // Charmed: not the charmer; a hidden foe's square is unknown (Phase 10)
  if (a.ext && a.ext.swallow) { const mx = sizeIdx(a.ext.swallow.maxSize, 2); p = p.filter(t => t.grappledBy === u.uid && sizeIdx(t.size, 2) <= mx); }
  const types = a.ext && Array.isArray(a.ext.targetTypes) && a.ext.targetTypes.length ? a.ext.targetTypes.map(x => String(x).toLowerCase()) : null;
  if (types) p = p.filter(t => types.includes(String(t.isPC ? 'humanoid' : (t.tpl.type || '')).toLowerCase()));
  if (a.ext && a.ext.targetIf === 'concentrating') p = p.filter(t => t.concentrating);     // Stale Memory: only a creature holding a spell is a target (a rule)
  if (a.ext && a.ext.targetIf === 'grappled') p = p.filter(t => t.grappledBy === u.uid);    // Paralyzing Tentacles: only a creature it holds (a rule)
  if (a.ext && (a.ext.targetIf === 'charmed' || a.ext.targetIf === 'heldOrCharmed')) p = p.filter(t => this.charmedBy(t, u) || (a.ext.targetIf === 'heldOrCharmed' && t.grappledBy === u.uid));    // Consume Memories (a rule)
  if (a.ext && (a.ext.targetIf === 'prone' || a.ext.targetIf === 'incap' || a.ext.targetIf === 'heldOrIncap')) p = p.filter(t => this.mayTake(u, a, t));     // "one prone creature", "one incapacitated creature" (a rule)
  if (a.ext && a.ext.targetIf === 'dispelWeak') p = p.filter(t => t.dispelWeak && this.kShown(u, t, 'dispelWeak') && !this.incap(t));      // Dispel Magic at Antimagic Susceptibility (a rule)
  if (a.ext && a.ext.targetIf === 'inSpace') p = p.filter(t => this.dist(u, t) < 5);        // Cacophony: only a creature in its space (a rule)
  if (u.attachedTo && u.attach && u.attach.only) p = p.filter(t => t.uid === u.attachedTo);   // attached: it can attack only its target (a rule)
  // a spell its side knows does nothing to it, a turning it knows it can't be turned by: not a target ("Limited Magic Immunity, Turn Resistance, Leadership")
  if (p.some(t => t.spellWard)) p = p.filter(t => !this.kWarded(u, a, t));
  if (this.turnN && turnEffect(a)) p = p.filter(t => !this.kTurnImmune(u, t));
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
    const amt = healAvg(u, a);
    if (a.tempHP) {
      // Armor of Agathys: cold damage back at whoever hits it while the temporary HP last
      const back = a.ext && a.ext.retaliate ? a.ext.retaliate.dmg * 0.6 * ctx.foes.filter(e => this.meleeReach(e) > 0 && this.dist(e, u) <= 15).length : 0;
      return Math.max(0, amt - (u.temp || 0)) * 0.7 + back + (a.ext && a.ext.withBuff ? this.v2WithBuff(u, a.ext.withBuff, u) : 0);
    }
    let v = Math.min(amt, u.maxHp - Math.max(0, u.hp)) * (u.hp < u.maxHp * 0.5 ? 1.1 : 0.4);
    if (ctx.posture.kind === 'recover' || ctx.posture.kind === 'retreat') v += W.recover;
    return v;
  }
  if (a.type === 'buff' && a.ext && a.ext.coin) return u.buffs.some(b => b.id === a.id + ':coin') ? -Infinity : this.v2CoinValue(u, a, ctx, plan);
  if (a.ext && a.ext.summon) return this.v2SummonValue(u, a, ctx);          // docs/ai-v2.md "Summons and companions"
  if (a.ext && a.ext.zone && a.ext.zone.globe) return this.v2GlobeValue(u, a, ctx);     // "The last spells"
  if (a.ext && a.ext.refresh) {          // uses regained as an action of its own ("Lowered scores, a next attack's bonus, uses regained")
    const v = this.v2RefreshValue(u, a, ctx) + (a.ext.selfHeal ? Math.min(avgDice(a.ext.selfHeal), Math.max(0, u.maxHp - u.hp)) * W.heal * (u.hp < u.maxHp / 2 ? W.healLow : 0.5) : 0);
    return v > 0 ? v : -Infinity;
  }
  if (a.ext && a.ext.shape) return a.ext.shape.kind === 'polymorph' ? -Infinity : this.v2ShapeValue(u, a, plan);      // "Phase 13"; no ally Polymorph
  if (a.ext && a.ext.starry && a.type === 'buff') return this.v2StarValue(u, a, ctx);      // Starry Form: Chalice, Dragon ("Phase 13b as built", shape.js)
  if (a.ext && a.ext.command) return this.v2CommandValue(u, a, ctx);
  if (a.ext && (a.ext.timeStop || a.ext.stealth)) return this.v2TimeStealth(u, a, ctx);        // "The last spells"
  if (a.ext && a.ext.glowToggle) return u.glowSwitch ? this.v2GlowValue(u) : -Infinity;     // Ignited Illumination ("The last of the SRD", 3)
  if (a.ext && a.ext.bonusMoveOf) return -Infinity;        // Hasten's uses: spent by the bonus move the turn weighs (v2Turn), never on its own
  if (a.ext && a.ext.reel) return this.v2ReelValue(u, a, ctx);
  if (a.type !== 'buff' || isHideAction(a) || this.alreadyHas(a, u) || (u.buffs.some(b => b.id === a.id && b.src === u.uid) && !this.markLoose(u, a))) return -Infinity;
  if (u.buffs.some(b => b.id !== a.id && effectName(b.name) === effectName(a.name))) return -Infinity;     // the same effect doesn't stack
  if (a.ext && a.ext.lead) return this.v2LeadValue(u, a.ext.lead, ctx);        // Leadership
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
  if (a.ext && (a.ext.haste || a.ext.extraSwings || a.ext.atkPen || a.ext.guardTypes || a.ext.heroism || a.ext.grantClimb)) v += this.v2SpellExtra(u, a.ext, u, ctx, false) * R;
  // Boots of Speed (docs/ai-v2.md "Magic items 2"): double speed is worth the swing it brings a foe out of reach into (w.speedGain × the main attack's expected damage a round),
  // Disadvantage on opportunity attacks a share of the damage coming in (w.oaDisGain)
  if (a.ext && !a.ext.haste && a.ext.speedMult > 1) {
    const sp = this.speedOf(u);
    if (m && ctx.foes.length && ctx.foes.every(f => this.dist(u, f) > sp)) v += m.e * u.v2P.spell.speedGain * R;
    if (a.ext.oaDis) v += inc * u.v2P.spell.oaDisGain * R;
  }
  if (a.ext && a.ext.capstone) v += this.v2CapValue(u, a.ext.capstone, ctx, R);   // Avenging Angel, Holy Nimbus, Living Legend, Elder Champion (Phase 15)
  if (a.ext && a.ext.rollField) return v + this.v2FieldValue(u, a, ctx);      // a d20 field (docs/ai-v2.md "Sevrin Vauquelin"): its own term, never the flat fallback
  if (!v && !typed && !b.condition && !b.damage && !b.toHit) v = this.effectValue(b, u, false, u);   // a typed resistance worth nothing here is worth nothing
  return v;
};
/* a minute of Leadership from u (ext.lead = { dice, within }; docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership"), in damage: for each other
   creature of its side the share of its damage a round the die adds to its attacks (+N over a typical hit chance) and saves (lead.save × the share of
   the foes that cast), × the rounds left (at most lead.rounds); lead.near when it is a move out of range; less a die it already has; × lead.value */
Sim.prototype.v2LeadValue = function (u, L, ctx) {
  const P = u.v2P.lead, avg = avgDice(L.dice), foes = ctx.foes;
  const cast = foes.length ? foes.filter(e => this.kCaster(u, e)).length / foes.length : 0;
  let v = 0;
  for (const o of ctx.myTeam) {
    if (o === u || o.hp <= 0 || this.incap(o)) continue;
    const d = this.dist(u, o), near = d <= L.within ? 1 : d <= L.within + this.speedOf(o) ? P.near : 0;
    if (!near) continue;
    const gain = Math.max(0, avg - this.leadAvg(o, u)) / 20;
    v += (o.dpr || 0) * gain * (1 / u.v2P.react.hitP + P.save * cast) * near;
  }
  return v * Math.min(ctx.rounds, P.rounds) * P.value;
};
/* a Paladin capstone's buff (docs/ai-v2.md "Phase 15", step 9; ext.capstone = { within, auraDmg, fright, regen, sureHit }), over R rounds:
   the aura's damage on each foe in reach (or a move from it), the fright as the chance each fails × half its DPR, the healing as what it
   would have lost (capped by the incoming damage), the sure hit as the chance of a miss in its attacks × the damage of a hit; × w.capstone */
Sim.prototype.v2CapValue = function (u, c, ctx, R) {
  const W = u.v2P.w, m = ctx.main, reach = (c.within || 10) + 10;
  const near = ctx.foes.filter(e => e.onBoard && this.dist(u, e) <= reach);
  let v = 0;
  if (c.auraDmg) v += avgDice(c.auraDmg) * near.length * R;
  if (c.fright) for (const e of near) v += Math.min(1, Math.max(0, (c.fright - 1 - this.kSave(u, e, 'wis')) / 20)) * 0.5 * this.kDpr(u, e) * R;
  if (c.regen) v += Math.min(c.regen, ctx.incoming) * W.heal * R;
  if (c.sureHit && m && m.n > 0 && m.p > 0) v += (1 - Math.pow(m.p, m.n)) * (m.e / Math.max(0.05, m.n * m.p)) * R;
  // 2024 subclass buffs: guard = the share of the incoming damage it turns aside (Trance of Order, Unbreakable Majesty); attackAdv = Advantage on its
  // attacks, which adds p (1 - p) to a hit chance p (Invoke Duplicity)
  if (c.guard) v += c.guard * ctx.incoming * R;
  if (c.attackAdv && m && m.n > 0 && m.p > 0) v += c.attackAdv * (1 - m.p) * m.e * R;
  return v * W.capstone;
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
  const base = a._spell ? a._spell.level : (+def.level || 0), L = a._L || Math.max(base, +def.at || 0), k = Math.max(0, L - base);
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
  if (this.summonN && !def.keep && this.units.some(x => x.summon && x.summon.by === u.uid && x.summon.id === a.id && !x.dead)) return -Infinity;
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
  const S = u.v2P.summon;
  if (!S.command) return -Infinity;
  let v = 0, any = false;
  for (const id of a.ext.group || [a.ext.command]) {          // a group (Animate Dead): what each of them adds
    const c = this.byId[id];
    if (!c || c.dead || !c.onBoard || c.commanded) continue;
    any = true;
    let hit = this.v2SummonRound(u, c, ctx, 1);
    if (!(hit > 0) && S.approach) hit = this.v2SummonRound(u, c, ctx, 2) * S.approach;
    let keep = 0;
    if (c.summon && c.summon.idle === 'dodge') for (const e of ctx.foes) if (this.dist(e, c) <= Math.max(5, this.meleeReach(e)) + 5) keep += this.kDpr(u, e) * S.dodge;
    v += (hit - keep) * S.command;
  }
  return any ? v : -Infinity;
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
  if (c.after) return this.v2CoinAfter(u, a);          // called after the action (Testa o Croce: ai-v2-mech.js)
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
    // the levels: a slot (not once this turn's slot is spent), and 0 for the free cast (ext.freeCast)
    const slots = u.slotTurn === u.turnNo && this.current === u ? [] : this.v2CastLevels(u, s);
    for (const L of this.freeCast(u, s) ? [0].concat(slots) : slots) {
      if (t.spellWard && s._spell && this.kWarded(u, L ? { _spell: Object.assign({}, s._spell, { level: L }) } : { _spell: s._spell }, t)) continue;      // a smite spell too low to touch it
      const d = avgDice(smiteDice(sd, s, L, t)) * (crit ? 2 : 1) * mult, kill = Math.max(0, pk(d + f) - pk(f));
      const v = (Math.min(d, Math.max(0, left + W.overkill)) * (1 + tDpr / W.dprScale) * W.damage + kill * (tDpr * W.killRounds + 5) * W.kill) * W.smite + rider * (1 - kill);
      const F = L ? 0 : u.team === 'party' ? this.leftFor(u) : 0;
      const net = v - (L ? this.v2PaceCost(u, s, v, L) : W.smiteFree * u.v2P.pacing.slot * F / (F + 1));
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
  if (t.spellWard && x._spell && this.spellWarded(u, { name: x.name, _spell: x._spell }, t)) { this.wardShrug(u, { name: x.name, _spell: x._spell }, t); this.concIdle(u.uid, x.id); return null; }
  const sd = smiteOf(x), L = u.castLevel || now.L, dice = smiteDice(sd, x, L, t);
  this.smiteRider(u, t, x, sd);
  this.concIdle(u.uid, x.id);          // a concentration smite whose rider was saved against holds nothing
  if (this.record) this.ev('intent', `${u.name} smites${now.kill >= 0.5 ? ' to finish ' + t.name : crit ? ' on the critical hit' : ''}`, { uid: u.uid });
  return { raw: rollDice(dice, this.R, crit), type: sd.type, replace: !!sd.replace, tag: ` + ${x.name}${!now.L ? ' (free)' : L > x._spell.level ? ' (L' + L + ')' : ''}` };
};
/* bare: only what it does to t (damage, kill, control), for the extra creatures an area catches */
/* what a routine's steps add (ext.steps; docs/ai-v2.md "The last of the SRD", 5): each step's best ready action, aimed at the routine's own target as the
   estimate (a held foe for an action that needs one), itself when it targets itself, Reel through v2ReelValue; × its count */
Sim.prototype.v2StepValue = function (u, a, t, ctx) {
  let sum = 0;
  for (const st of a.ext.steps) {
    let best = 0;
    for (const nm of st.acts || [st.act]) {
      const b = u.actions.find(x => x !== a && x.name === nm);
      if (!b || (b.ext && b.ext.steps) || !this.usable(u, b) || !this.condOk(u, b)) continue;
      const ti = b.ext && b.ext.targetIf;
      let v;
      if (b.ext && b.ext.reel) v = this.v2ReelValue(u, b, ctx);
      else if (b.target === 'self' || b._range === 0) v = this.v2SelfValue(u, b, ctx);
      else if ((ti === 'grappled' && t.grappledBy !== u.uid) || (ti === 'concentrating' && !t.concentrating) || (ti === 'inSpace' && !(this.dist(u, t) < 5))) v = 0;
      else v = this.v2Value(u, b, t, ctx, true).val;
      if (v > best) best = v;
    }
    sum += best * (st.n || 1);
  }
  return sum;
};
Sim.prototype.v2Value = function (u, a, t, ctx, bare) {
  const W = u.v2P.w;
  if (a.man) return { val: this.v2ManValue(u, a, t, ctx), why: a.man, pKill: 0 };      // Phase 11
  if (a.ext && a.ext.corrode) return { val: t === u || t.team === u.team ? 0 : this.v2CorrodeValue(u, a, t, ctx), why: 'gear', pKill: 0 };     // Antennae
  if (a.ext && a.ext.consume && t !== u) {
    // Consume Life: the chance it fails × (a death, priced as the other kills of the downed are, plus the hit points it can use)
    const pKill = 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - avgDice(a.saveDC)) / 20)));
    const back = Math.min(u.maxHp - u.hp, avgDice(a.ext.consume.heal));
    return { val: pKill * ((this.kDprW(u, t) * W.killRounds + 5) * W.kill + back * W.damage) * u.v2P.srd.consume, why: 'consume', pKill };
  }
  if (a.ext && a.ext.targetTypes && t !== u && !typeOk(a, t)) return { val: 0, why: '', pKill: 0 };     // Turn Undead's area on a creature it cannot touch
  if (t.spellWard && this.kWarded(u, a, t)) return { val: 0, why: '', pKill: 0 };                       // Limited Magic Immunity ("Limited Magic Immunity, Turn Resistance, Leadership")
  if (this.turnN && turnEffect(a) && t.team !== u.team && this.kTurnImmune(u, t)) return { val: 0, why: '', pKill: 0 };
  if (this.anyGlobe && (a._spell || (a.ext && a.ext.innateSpell)) && this.globeStops(u, a, t, a._spell ? a._spell.level : undefined)) return { val: 0, why: '', pKill: 0 };     // the spell cannot reach it ("The last spells")
  if (t === u || a.type === 'heal' || a.type === 'buff') return { val: t === u ? this.v2SelfValue(u, a, ctx) : this.v2AllyValue(u, a, t, ctx), why: '', pKill: 0 };
  if (t.hp <= 0 && !t.isPC) {
    // down with Regeneration that holds (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): damage of a type that stops it keeps it from getting up,
    // worth its kill value × the chance this action deals it (an attack: any of its swings hits; a save effect: always with half on a save, else a fair coin)
    const st = this.kRegenStop(u, t), ty = String((a.ext && a.ext.damageType) || '').toLowerCase();
    if (a.type !== 'atk' || !st || !st.some(s => ty.indexOf(s) >= 0)) return { val: 0, why: '', pKill: 0 };
    const pKill = a.useSaves ? (a.halfOnSave ? 1 : 0.5) : 1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1);
    return { val: pKill * (this.kDprW(u, t) * W.killRounds + 5) * W.kill * W.regenFinish, why: 'burn', pKill };
  }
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
  if (a.type === 'debuff') {
    val = this.v2Control(u, a, t, ctx, false, bare);
    if (a.ext && a.ext.onHit && a.ext.onHit.scoreDrain) val += this.v2DrainValue(u, a, t, a.ext.onHit.scoreDrain, ctx, 0);
    if (bare) return { val, why: '', pKill: 0 };
    // Power Word Kill at or under its line, Divine Word's 'die' tier: a sure drop, as the turn's other parts read pKill
    const X = a.ext || {}, gh = (X.hpGate && X.hpGate.kill) || X.hpTiers ? this.kHp(u, t) : Infinity;
    const tier = X.hpTiers ? X.hpTiers.find(x => gh <= x[0]) : null;       // the tier v2Control reads
    if ((X.hpGate && X.hpGate.kill && gh <= X.hpGate.max) || (tier && tier[1] === 'die')) { pKill = 1; why = 'finish'; }
  }
  else {
    const ticks = dot ? Math.min(W.dotMax, Math.max(W.dotMin, ctx.rounds - W.dotLag)) * W.concKeep : 1;
    // Regeneration that holds (Troll), known to u's side (kRegenHold), and this action neither deals a known stop type nor finds it already stopped:
    // the HP it takes comes back and a drop is not the end of its turns (it stands at the start of its next one); w.regenHurt, w.regenUp
    let held = false;
    if ((W.regenUp || W.regenHurt) && t.regenHold && this.kRegenHold(u, t)) {
      const st = this.kRegenStop(u, t), ty = String((a.ext && a.ext.damageType) || '').toLowerCase();
      held = !(st && (t.regenOff || st.some(s => ty.indexOf(s) >= 0)));
    }
    val = Math.min(exp * ticks, tHp + W.overkill) * (1 + tDpr / W.dprScale) * W.damage * (dot ? W.dot : 1) * (held ? 1 - W.regenHurt : 1);
    // feeding it: the HP it gets back is worth as much to it as that much damage would have been (docs/ai-v2.md "The v2 custom mechanics in the scoring")
    if (fo && fo.feed > 0) { feed = fo.feed * ticks * (1 + tDpr / W.dprScale) * W.damage * u.v2P.vocab.absorb; val -= feed; }
    pKill = dot ? 0 : 1 / (1 + Math.exp(-5 * (exp - tHp) / Math.max(4, exp)));
    // a known revive (C1: back up at 0 HP): dropping it is a change of form, not the end of its turns
    const rev = t.traits && t.traits.afterDamaged && u.v2P.vocab.revive ? this.kRevive(u, t) : 0;
    val += pKill * (tDpr * W.killRounds + 5) * W.kill * (rev > 0 ? 1 - u.v2P.vocab.revive : 1) * (held ? 1 - W.regenUp : 1);
    // its known mark payoffs one hit from firing on our creatures (C4): dropping it takes them away
    if (t.traits && t.traits.onHit && u.v2P.vocab.markBreak) val += pKill * this.v2MarkThreat(u, t, ctx) * u.v2P.vocab.markBreak;
    if (pKill >= 0.5) why = 'finish';
    // Witch Bolt: the follow-ups it opens, hit or miss, out of what this cast leaves standing
    if (a.ext && a.ext.arc && !bare) val += this.v2ArcValue(u, a, t, ctx, ctx.rounds - 1, tHp - exp);
    // Extra Attack: what's left after it drops goes to the next one in reach
    if (!a.useSaves && (a.targets || 1) > 1 && exp > tHp && ctx.foes.some(o => o !== t && this.dist(o, t) <= Math.max(10, a._range || 5))) val += (exp - tHp) * W.spill;
    // riders: Stunning Strike, Sap… worth the effect, times the chance it lands, unless the hits drop it anyway
    // (a mixed routine, ext.swingFx: each part's own rider, over its own swings)
    const parts = a.ext && a.ext.swingFx && !a.useSaves ? this.swingParts(a) : [a];
    for (const part of parts) {
      const a = part, re = a.riderEffect;
      if (!re || !re.buff || t.buffs.some(b => b.id === a.id && b.src === u.uid)) continue;
      const rab = a.ext && (a.ext.riderSave || a.ext.saveAbility);
      const pFail = re.dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, rab) - re.dc) / 20)));
      const pLand = a.useSaves ? 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - avgDice(a.toHit)) / 20)))
                               : 1 - Math.pow(1 - this.hitChance(u, t, a) * pFail, a.targets || 1);
      const cf = !!(a.ext && a.ext.confuse);
      val += pLand * (this.effectValue(re.buff, t, true, u) * (cf ? u.v2P.round2.confuse : 1) * W.ctlRound + (cf ? 0 : this.v2Expose(u, t, re.buff.condition, ctx))) * (1 - pKill) * W.control;
      if (a.ext && (a.ext.andCond || a.ext.noHeal)) val += pLand * this.v2MoreConds(u, t, a.ext, u.v2P.round2) * W.ctlRound * (1 - pKill) * W.control;
      if (a.ext && a.ext.riderDot) val += pLand * this.v2DotWorth(u, t, a.ext.riderDot, re.buff.duration, re.dc >= 99 ? (a.useSaves ? 1 - pLand : 0) : 1 - pFail, ctx, exp) * (1 - pKill);
      // a worse condition when the save fails by 5 or more (ext.by5; docs/ai-v2.md "The last of the SRD", 1): its chance × what it adds over the plain one
      const b5 = a.ext && a.ext.by5;
      if (b5 && u.v2P.srd.by5 > 0) {
        const dc5 = (re.dc >= 99 ? avgDice(a.toHit) : re.dc) - 4, ab5 = re.dc >= 99 ? a.ext.saveAbility : rab;
        const p5 = 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, ab5) - dc5) / 20)));
        const p5Land = a.useSaves ? p5 : 1 - Math.pow(1 - this.hitChance(u, t, a) * p5, a.targets || 1);
        const more = (this.effectValue({ condition: b5.condition, duration: b5.duration }, t, true, u) * (b5.wake ? W.lull : 1) - this.effectValue(re.buff, t, true, u)) * W.ctlRound
          + this.v2Expose(u, t, b5.condition, ctx) - this.v2Expose(u, t, re.buff.condition, ctx);
        if (more > 0) val += p5Land * more * (1 - pKill) * W.control * u.v2P.srd.by5;
      }
    }
    // a known trait its damage type sets off on t (Aversion to Fire, Freeze; srd.dmgFx, ai-v2-mech.js)
    if (t.traits && t.traits.afterDamaged && t.team !== u.team) val += this.v2DmgFx(u, a, t) * (1 - pKill) * W.control;
    // a swallow (docs/ai-v2.md "The last of the SRD", 5): the chance it lands × its digestion for srd.swallow rounds, priced as damage
    const sw = a.ext && a.ext.swallow;
    if (sw && u.v2P.srd.swallow > 0 && t.grappledBy === u.uid && (u.inside || []).length < (sw.capacity || 1)) {
      const pSw = a.useSaves ? 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - avgDice(a.toHit)) / 20))) : 1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1);
      val += pSw * Math.min(avgDice(sw.digest) * u.v2P.srd.swallow, Math.max(0, tHp - exp) + W.overkill) * (1 + tDpr / W.dprScale) * W.damage * (1 - pKill);
    }
    // the same for a hit that swallows with no grab first (ext.onHit.swallow): the chance one of its swings hits and the save fails
    if (u.v2P.srd.swallow > 0 && !a.useSaves && !t.swallowedBy) for (const p of parts) {
      const os = p.ext && p.ext.onHit && p.ext.onHit.swallow;
      if (!os || (u.inside || []).length >= (os.capacity || 1) || sizeIdx(t.size, 2) > sizeIdx(os.maxSize, 2)) continue;
      const pF = !os.dc ? 1 : 1 - this.kAdv(u, t, p, Math.min(1, Math.max(0, (21 + this.kSave(u, t, os.ab) - os.dc) / 20))), pL = 1 - Math.pow(1 - this.hitChance(u, t, p) * pF, p.targets || 1);
      val += pL * Math.min(avgDice(os.digest) * u.v2P.srd.swallow, Math.max(0, tHp - exp) + W.overkill) * (1 + tDpr / W.dprScale) * W.damage * (1 - pKill);
    }
    // a known Corrosive Form: each melee hit with a nonmagical weapon costs it a point (5% of its damage) for the rounds left (srd.gearHit)
    if (t.traits && t.traits.onDamaged && u.v2P.srd.gearHit > 0 && gearWeapon(a) && (a._range || 5) <= 10) {
      const cr = this.kTraits(u, t, 'onDamaged').find(x => x.do.some(d => d.corrode && d.corrode.kind === 'weapon'));
      if (cr) val -= this.hitChance(u, t, a) * (a.targets || 1) * (u.dpr || 0) * 0.05 * Math.max(1, ctx.rounds || 1) * W.damage * u.v2P.srd.gearHit;
    }
    // a score lowered (Draining Swipe), a bonus the hit gives its next attack roll (Glass Oath)
    if (a.ext && a.ext.onHit && a.ext.onHit.scoreDrain) val += this.v2DrainValue(u, a, t, a.ext.onHit.scoreDrain, ctx, exp) * (1 - pKill);
    if (a.type === 'atk' && !a.useSaves && ((t.traits && t.traits.onDamaged) || (a.ext && a.ext.onHit && a.ext.onHit.nextHit))) val += this.v2NextHit(u, a, t, exp) * W.damage * (1 - pKill);
    // a curse that stops healing (Rotting Fist): the hit chance × the hit points it would have to heal after this hit × srd.curse (the share of them
    // healing would bring back over the day), priced as damage
    const cu = a.ext && a.ext.onHit && a.ext.onHit.curse;
    if (cu && cu.noHeal && !t.curse && u.v2P.srd.curse > 0 && t.team !== u.team)
      val += this.hitChance(u, t, a) * Math.max(0, this.kMax(u, t) - Math.max(0, tHp - exp)) * u.v2P.srd.curse * W.damage * (1 - pKill);
    // a hit that stops healing until a turn comes round, a spell t is known to turn back, a melee hit it sends back (docs/ai-v2.md "Fanmade statblocks, round 2")
    if (a.ext && a.ext.onHit && a.ext.onHit.noHeal) val += this.hitChance(u, t, a) * this.v2NoHealWorth(u, t, exp) * W.damage * (1 - pKill);
    if (t.reflect && t.reflect.on) val -= this.v2TurnBack(u, a, t, 0) * (a.targets || 1);
    if (t.reflectHurt && !a.useSaves && (a._range || 5) <= 15 && !magicSource(a) && !(a.ext && a.ext.magicWeapon) && this.kShown(u, t, 'reflectHurt')) {
      const one = exp / Math.max(1, a.targets || 1), ps = Math.min(1, Math.max(0, (21 + this.kSave(u, t, t.reflectHurt.ability) - one) / 20));
      val -= exp * ps * W.damage * u.v2P.round2.turnBack;
    }
    // setting t alight (ext.onHit.burning; docs/ai-v2.md "Burning and jumps"): the chance a swing lands × the fire ticks it will take × alight.on, as damage
    if (a.ext && a.ext.onHit && a.ext.onHit.burning && u.v2P.alight.on > 0 && t.team !== u.team) {
      const tk = this.v2AlightWorth(u, t, a.ext.onHit.burning);
      if (tk > 0) val += (1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1)) * Math.min(tk, Math.max(0, tHp - exp) + W.overkill) * (1 + tDpr / W.dprScale) * W.damage * u.v2P.alight.on * (1 - pKill);
    }
    // attaching (ext.attach, the Darkmantle's Crush): the hit chance × a round of its condition on t (when the hit can give it) and half again its own
    // damage for the Advantage it then has, for srd.attach rounds
    const at = a.ext && a.ext.attach;
    const on = u.attachedTo === t.uid;
    if (at && (!u.attachedTo || on) && u.v2P.srd.attach > 0) {
      const pA = this.hitChance(u, t, a), cnd = at.cond && sizeIdx(t.size, 2) <= sizeIdx(at.cond.maxSize, 2) && !t.buffs.some(b => b.id === 'attach:' + u.uid) ? at.cond : null;
      const pC = cnd ? (cnd.needAdv ? (this.v2AdvGain(u, a, t) > 0 ? 0 : 1) : 1) : 0;      // covering needs a hit with Advantage: none now, none on this hit
      let g = at.adv && !on ? exp * 0.5 * W.damage : 0;
      if (cnd) g += pC * this.effectValue({ condition: cnd.name, duration: '1 round' }, t, true, u) * W.ctlRound * W.control;
      val += pA * g * u.v2P.srd.attach * (1 - pKill);
    }
    // the other actions the routine uses each turn (ext.steps: Unsettling Visage, Constrict…; srd.step)
    if (a.ext && a.ext.steps && !bare && u.v2P.srd.step > 0) val += this.v2StepValue(u, a, t, ctx) * u.v2P.srd.step;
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
    for (const part of parts) {
      const a = part, gr = a.ext && a.ext.grapple;
      if (gr && u.v2P.man.grapple > 0 && !bare && !t.grappledBy && !t.swallowedBy && sizeIdx(t.size, 2) <= sizeIdx(gr.maxSize, 2)) {
      // a grab on a failed save (2024 Constrict, Engulf): the chance it fails that save (a Con save is the Con save, Str or Dex its better one)
      const sdc = a.useSaves ? avgDice(a.toHit) : a.type === 'debuff' ? avgDice(a.saveDC) : null, sab = a.ext.saveAbility;
      const pHit = sdc === null ? 1 - Math.pow(1 - this.hitChance(u, t, a), a.targets || 1)
        : sab && sab !== 'str' && sab !== 'dex' && sab !== 'strdex' ? 1 - Math.min(1, Math.max(0, (21 + this.kSave(u, t, sab) - sdc) / 20)) : this.v2ManLand(u, t, sdc);
      const pS = typeof gr.dc === 'number' ? this.v2ManLand(u, t, gr.dc) : 1;
      val += pHit * pS * (1 - pKill) * this.v2GrappleValue(u, t, ctx, { dc: gr.escapeDC || 10, restrains: gr.restrains !== false, cond: gr.cond }) * u.v2P.man.grapple;
      if (gr.dot) val += pHit * pS * (1 - pKill) * this.v2DotWorth(u, t, gr.dot, 'repeat the save each round', 0.5, ctx, exp);      // (an even chance each turn that it gets out)
      }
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
  // the HP it regains with it (ext.selfHeal: Psychic Drain), as a heal on itself (docs/ai-v2.md "Monsters that do weirder things", 2)
  // (once a use: an area's other creatures are weighed bare)
  if (a.ext && a.ext.refresh && !bare) val += this.v2RefreshValue(u, a, ctx);
  if (a.ext && a.ext.selfHeal && !bare) val += Math.min(avgDice(a.ext.selfHeal), Math.max(0, u.maxHp - u.hp)) * W.heal * (u.hp < u.maxHp / 2 ? W.healLow : 0.5);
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

/* the round of buff that comes with a grant of temporary HP (ext.withBuff: War Cry's Advantage, Shimmering Shield's +2 AC) on t, as any buff
   (docs/ai-v2.md "Monsters that do weirder things", 2) */
Sim.prototype.v2WithBuff = function (u, b, t) {
  return this.effectValue(Object.assign({}, b, { duration: '1 round' }), t, false, u) * u.v2P.w.buff;
};
/* a heal or buff on an ally (its own side: real numbers) */
Sim.prototype.v2AllyValue = function (u, a, t, ctx) {
  const W = u.v2P.w;
  if (a.type === 'heal') {
    if (isHpPool(a)) return this.v2HpPool(u, a, t, ctx);                            // Lay on Hands: it picks the points, priced in
    const amt = healAvg(u, a), hx = a.ext || {};
    if (t.hp <= 0) return this.v2BackUp(u, a, t, ctx, amt);
    if (hx.aid) return amt * 0.6 * W.heal;
    if (a.tempHP) return Math.max(0, amt - (t.temp || 0)) * 0.7 * W.heal + (hx.withBuff ? this.v2WithBuff(u, hx.withBuff, t) : 0);
    const got = Math.min(amt, Math.max(0, t.maxHp - t.hp));
    let v = got * W.heal * (t.hp < t.maxHp / 2 ? W.healLow : 0.5);
    const inc = this.v2Pressure(u, t, ctx);
    if (inc >= t.hp && inc < t.hp + got) v += W.healDanger * (6 + (t.dpr || 0));          // it keeps it standing
    return v;
  }
  if (a.ext && a.ext.shape) return this.v2AnimalValue(u, a, t);             // Animal Shapes (docs/ai-v2.md "The last spells")
  if (a.type === 'buff') {
    const b = a.buff || {}, conc = concSpell(a), S = u.v2P.spell;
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
  if (swings) {
    const w = this.swingAction(t);
    if (w) {
      // weighed by the threat of the foes it can swing at next round, as any damage; none in reach (a back-liner: none in reach where it stands,
      // since the swing comes from where it ends its turn), nothing (docs/ai-v2.md "Scan findings 7, 9 and 10")
      let th = 1;
      if (S.hasteThreat && ctx) {
        const reach = Math.max(5, w._range || 5), near = ctx.foes.filter(e => this.dist(t, e) <= (this.backLine(t) ? 0 : this.speedOf(t)) + reach);
        th = near.length ? 1 + near.reduce((s, e) => s + this.kDprW(u, e), 0) / near.length / u.v2P.w.dprScale * S.hasteThreat : 0;
      }
      v += avgDice((w.ext && w.ext.wtDpr) || w.dpr) / Math.max(1, w.targets || 1) * 0.65 * swings * th;
    }
  }
  if (x.heroism) v += +x.heroism * S.heroism;
  if (x.grantClimb && this.T.anyH && !t.fly && !(t.climb >= t.speed)) v += (t.dpr || 0) * S.climb;       // Spider Climb: heights cost it nothing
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
  const per = P.slot / P.hpLevel * (F ? 1 : Math.min(P.lastCap, Math.max(P.lastFight, (ctx.rounds || 3) * P.lastRound / Math.max(1, left / P.hpLevel))));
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
/* worth per hit point of u's side (docs/ai-v2.md "Scan findings 7, 9 and 10", step 9): uid → m, what o's going down costs (v2OwnWorth read
   for o, its concentration × w.worthConc) per point of its maximum HP, over the side's mean, within [1 / worthCap, worthCap]. Our own side's
   facts. Once per turn per profile and side; v2GuardOf keeps its per-foe means beside it */
Sim.prototype.v2WorthMap = function (u) {
  const seq = this.turnSeq || 0;
  if (!this._worthC || this._worthC.seq !== seq) this._worthC = { seq, by: new Map() };
  let per = this._worthC.by.get(u.v2P);
  if (!per) this._worthC.by.set(u.v2P, per = {});
  if (per[u.team]) return per[u.team];
  const W = u.v2P.w, mine = this.units.filter(o => o.team === u.team && o.onBoard && !o.dead && o.hp > 0 && o.maxHp > 0);
  const foes = this.units.filter(e => e.team !== u.team && e.onBoard && !e.dead && e.hp > 0);
  const foeDpr = foes.reduce((s, e) => s + this.kDpr(u, e), 0), threat = 1 + foeDpr / Math.max(1, foes.length) / W.dprScale;
  const raw = mine.map(o => {
    // its round as v2RoundWorth prices it, read from its kit (spells and heals while it has the slots: kDprKit) rather than its first attack;
    // a healer's at least its best heal it can still cast, up to the foes' damage a round (what it would undo), × worthHeal (docs/ai-v2.md "AI backlog" 1)
    let heal = 0, heals = false;
    for (const a of o.actions) if (a.type === 'heal' && a.target !== 'self' && a._range !== 0 && (a.actionSlot === 0 || a.actionSlot === 1) && this.usable(o, a)) {
      heals = true;
      if (!a.tempHP && !(a.ext && a.ext.aid)) heal = Math.max(heal, avgDice(a.amount));
    }
    const round = Math.max(this.kDprKit(u, o) * threat, heals ? W.backHealer : 0, Math.min(heal, foeDpr) * W.worthHeal), res = o.v2P ? this.v2Reserve(o) : null;
    return (round * W.dropRounds * W.dropRound + W.dropLife + (res ? this.v2KeepWorth(o, res) : 0) + (o.concentrating ? this.concValue(o, o) * W.worthConc : 0)) / o.maxHp;
  });
  const mean = raw.reduce((s, x) => s + x, 0) / Math.max(1, raw.length), cap = Math.max(1, W.worthCap), m = new Map();
  mine.forEach((o, i) => m.set(o.uid, mean > 0 ? Math.min(cap, Math.max(1 / cap, raw[i] / mean)) : 1));
  m.guard = new Map();
  return (per[u.team] = m);
};
/* o's worth per hit point as a factor at weight k: 1 + k × (m − 1), 1 with k 0 (worthRisk: u's own safety; worthDraw: the draw; docs/ai-v2.md "AI backlog") */
Sim.prototype.v2WorthOf = function (u, o, k) {
  if (!k || !u.v2P) return 1;
  const m = this.v2WorthMap(u).get(o.uid);
  return m === undefined ? 1 : 1 + k * (m - 1);
};
/* how much the creatures foe t threatens are worth, as a factor on its threat: 1 + w.worthHp × (the mean m over u's side within its move and
   reach − 1); 1 when it reaches none of us, or with w.worthHp 0 */
Sim.prototype.v2GuardOf = function (u, t) {
  const k = u && u.v2P && u.v2P.w.worthHp;
  if (!k || !t || t.team === u.team) return 1;
  const m = this.v2WorthMap(u), had = m.guard.get(t.uid);
  if (had !== undefined) return had;
  const far = this.speedOf(t) + this.kReach(u, t);
  let s = 0, n = 0;
  for (const o of this.units) if (m.has(o.uid) && this.dist(o, t) <= far) { s += m.get(o.uid); n++; }
  const g = n ? 1 + k * (s / n - 1) : 1;
  m.guard.set(t.uid, g);
  return g;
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
  const left = t.team === 'party' ? this.deathAhead(u) : 0, dead =round * (ctx.rounds + W.deathDay * left * W.deathFightRounds) * W.backRound + W.deathLife;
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
   gain + the plain damage): when our plain hits drop it anyway, hitting harder adds little. 0 for conditions that change nothing.
   ac: points of AC it loses as well (Slow), each attack's hit chance that much higher (docs/ai-v2.md "Scan findings 7, 9 and 10") */
const EXPOSE = { Paralyzed: 2, Unconscious: 2, Stunned: 1, Petrified: 1, Restrained: 1, Blinded: 1 };   // 1: attacks against it have advantage; 2: and hits from within 5 ft crit
Sim.prototype.v2Expose = function (u, t, c, ctx, ac) {
  const kind = EXPOSE[c] || 0;
  ac = ac > 0 ? ac : 0;
  if ((!kind && !ac) || !ctx) return 0;
  const key = t.uid + ':' + kind + (ac ? ':' + ac : ''), ce = ctx.expose = ctx.expose || new Map();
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
      const pb = ac ? this.hitChance(o, t, a, { bonus: ac }) : p;
      const pa = !kind || hasAdv || ADV_SELF.some(x => this.conds(o).has(x)) || this.featureAdv(o, t) ? pb : Math.max(pb, 1 - (1 - pb) * (1 - pb));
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
/* Slow's lost attacks, one round (docs/ai-v2.md "Scan findings 7, 9 and 10"): all t's attack rolls but one (kSwings) as that share of a lost
   turn (2 × its DPR in effectValue) × ctlRound × spell.slow */
Sim.prototype.v2SlowValue = function (u, t) {
  return this.kDpr(u, t) * (1 - 1 / Math.max(1, this.kSwings(u, t))) * 2 * u.v2P.w.ctlRound * u.v2P.spell.slow;
};
/* Reduce on t (docs/ai-v2.md "Rules backlog, group 2", 1): the damage a round it takes off t's attacks, 1d4 (2.5) a hit: its attacks a turn × the share
   that hit (spell.reduceHit), no more than what it deals by attack rolls (kDpr × kRollShare); × w.ctlRound × spell.reduce */
Sim.prototype.v2ReduceValue = function (u, t) {
  const S = u.v2P.spell;
  if (!S.reduce) return 0;
  return Math.min(2.5 * this.kSwings(u, t) * S.reduceHit, this.kDpr(u, t) * this.kRollShare(u, t)) * u.v2P.w.ctlRound * S.reduce;
};
/* an area of control (docs/ai-v2.md "Scan findings 7, 9 and 10"): each creature it catches is scored bare (no v2Expose), so the cast adds the
   largest exposure among them once (each of our attacks goes to one target): v2Control in full less bare, × w.areaExpose. 0 for anything else */
Sim.prototype.v2AreaExpose = function (u, act, caught, ctx) {
  const k = u.v2P.w.areaExpose;
  if (!k || act.type !== 'debuff' || (act.ext && (act.ext.shape || act.ext.remove))) return 0;
  let m = 0;
  for (const o of caught) {
    if (!o || o.hp <= 0 || o.team === u.team) continue;
    const c = ctx.areaEx = ctx.areaEx || new Map(), key = act.id + '|' + (act._L || 0) + '|' + o.uid;
    let d = c.get(key);
    if (d === undefined) { d = Math.max(0, this.v2Control(u, act, o, ctx, false, false) - this.v2Control(u, act, o, ctx, false, true)); c.set(key, d); }
    if (d > m) m = d;
  }
  return m * k;
};
/* a debuff or control spell on foe t: one round's worth × the chance it lands × the rounds it should last. bare: t is one
   of several it catches, so our side's extra damage (v2Expose, one target per attack) is already counted on the first */
Sim.prototype.v2Control = function (u, a, t, ctx, noLR, bare) {
  if (a.ext && a.ext.shape) return this.v2Polymorph(u, a, t, ctx, noLR);   // "Phase 13"
  if (a.ext && a.ext.remove) return this.v2Remove(u, a, t, ctx, noLR);     // Banishment, Maze, Plane Shift: priced by what happens while it is gone
  if (a.ext && a.ext.possess) return this.v2Possess(u, a, t, ctx, noLR);
  const W = u.v2P.w, b = a.buff || {};
  // an HP gate (Power Word Kill / Stun, Divine Word): at or under the line it drops or is stunned, above it the lesser effect
  const gate = a.ext && (a.ext.hpGate || a.ext.hpTiers);
  if (gate) {
    // a drop is priced as v2Value prices a damage option that surely drops it: its HP × its threat × w.damage, + the kill term (docs/ai-v2.md
    // "Monsters that do weirder things", 5); the dice above the line as damage
    const hp = this.kHp(u, t), tDpr = this.kDpr(u, t), thr = (1 + tDpr / W.dprScale) * W.damage, S = u.v2P.spell;
    const killV = Math.min(hp, 200) * thr + (tDpr * W.killRounds + 5) * W.kill;
    if (a.ext.hpTiers) { const tier = a.ext.hpTiers.find(x => hp <= x[0]); return !tier ? 0 : (tier[1] === 'die' ? killV : tDpr * (tier[1].indexOf('Stunned') >= 0 ? 2 : 0.5)) * S.gate; }
    if (gate.kill) return (hp <= gate.max ? killV : Math.min(avgDice(gate.dice), hp + W.overkill) * thr) * S.gate;
    return hp <= gate.max ? this.effectValue(b, t, true, u) * W.ctlRound * S.gate : 1;
  }
  let per = this.expected(u, Object.assign({}, a, { buff: Object.assign({}, b, { duration: '1 round' }) }), t) * W.ctlRound;
  if (a.ext && a.ext.duel) per += this.kDpr(u, t) * u.v2P.spell.duel * W.ctlRound;          // Compelled Duel: its attacks on the others suffer
  const cf = !!(a.ext && a.ext.confuse), R2 = u.v2P.round2;
  if (cf) per *= R2.confuse * (t.buffs.some(x => x.confuse) ? 0.1 : 1);                       // Confusion: most of its turns, but it is not Incapacitated
  if (b.condition === 'Restrained' && t.freeMove && magicSource(a) && this.kShown(u, t, 'freeMove')) return 0;      // Freedom of Movement: magic can't
  if (W.worthHp) per *= this.v2GuardOf(u, t);                                                // the damage it denies, on whom (step 9)
  // and our side hits it harder while it lasts (advantage, crits up close), if it fails the save
  const ex = bare || cf ? 0 : this.v2Expose(u, t, b.condition, ctx, b.ac !== undefined ? -avgDice(b.ac) : 0);
  if (ex > 0) { const dc = avgDice(a.saveDC); per += ex * (areaSpec(a) ? 1 : this.throughChance(u, t)) * (dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - dc) / 20)))); }
  // Phase 12: Slow takes all its attacks but one (the share of a lost turn, 2 × DPR in effectValue; kSwings: docs/ai-v2.md "Scan findings 7, 9
  // and 10"); a creature held up (Levitate) with only melee and nobody in reach is out of it
  const X = a.ext || {};
  if (X.slowed) { const dc = avgDice(a.saveDC); per += this.v2SlowValue(u, t) * (areaSpec(a) ? 1 : this.throughChance(u, t)) * (dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - dc) / 20)))); }
  if (X.reduce && !t.buffs.some(x => x.reduce)) { const dc = avgDice(a.saveDC); per += this.v2ReduceValue(u, t) * this.throughChance(u, t) * (dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, 'con') - dc) / 20)))); }   // Reduce ("Rules backlog, group 2")
  if (X.andCond || X.noHeal) { const dc = avgDice(a.saveDC); per += this.v2MoreConds(u, t, X, R2) * W.ctlRound * (areaSpec(a) ? 1 : this.throughChance(u, t)) * (dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, X.saveAbility) - dc) / 20)))); }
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
  // a second failure makes it worse (ext.thenOn: Sleep, Paralyzing Breath, Petrifying Gaze): the chance it fails the first repeat × what the
  // worse condition adds over the first for a round × the rounds it then lasts (its own repeats with ext.thenRepeat, else the rest of the fight); w.thenOn
  let then = 0;
  if (X.thenOn && W.thenOn && b.duration === 'repeat the save each round' && !this.kImmune(u, t, X.thenOn)) {
    const dc = avgDice(a.saveDC), s = dc >= 99 ? 0 : this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, X.saveAbility) - dc) / 20)));
    const one = c => this.expected(u, Object.assign({}, a, { buff: Object.assign({}, b, { duration: '1 round', condition: c }) }), t) * W.ctlRound;
    const left = Math.max(0, R - 1);
    let r2 = X.thenRepeat ? (s > 0.001 ? (1 - Math.pow(1 - s, left)) / s : left) : left * (X.endsOnDamage ? W.lull : 1);
    r2 = Math.min(r2, Math.max(0, this.kHp(u, t) / ctx.focusDpr - 0.5));
    then = (1 - s) * Math.max(0, one(X.thenOn) - one(b.condition)) * r2 * W.thenOn;
  }
  r = Math.max(0.5, r) + (per > 0 ? then / per : 0);
  if (concSpell(a)) r *= W.concKeep;
  // a push on the failed save (docs/ai-v2.md "a push from a failed save"): once, where it lands
  let push = 0;
  if (a.ext && a.ext.onHit && a.ext.onHit.push) {
    const dc = avgDice(a.saveDC), pf = dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - dc) / 20)));
    push = pf * (areaSpec(a) ? 1 : this.throughChance(u, t)) * this.v2PushValue(u, a, t, ctx);
  }
  // Incapacitated ends concentration ("Phase 16"): what the foe holds, by the chance it fails the save
  let held = 0;
  if (W.heldConc && t.concentrating && !cf && INCAP.includes(b.condition) && !this.incap(t)) {
    const dc = avgDice(a.saveDC), pf = dc >= 99 ? 1 : 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - dc) / 20)));
    held = this.concValue(u, t) * W.heldConc * pf * (areaSpec(a) ? 1 : this.throughChance(u, t));
  }
  // damage at the start of each of its turns while it lasts (ext.riderDot)
  let dot = 0;
  const dd = X.riderDot || (X.grapple && !t.grappledBy ? X.grapple.dot : null);      // (or while a grab on a failed save holds, the Shambling Mound's Engulf)
  if (dd && t.team !== u.team && !t.buffs.some(x => x.id === a.id && x.src === u.uid)) {
    const dc = avgDice(a.saveDC), s = dc >= 99 ? 0 : this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, X.saveAbility) - dc) / 20)));
    dot = (1 - s) * (areaSpec(a) ? 1 : this.throughChance(u, t)) * this.v2DotWorth(u, t, dd, b.duration, s, ctx, 0);
  }
  return per * Math.max(0.5, r) * W.control + push + held + dot - (t.reflect && t.reflect.on ? this.v2TurnBack(u, a, t, per) : 0);
};
/* one round of what an effect does beside its main condition (docs/ai-v2.md "Fanmade statblocks, round 2"): its further conditions, each with its own
   length (ext.andCond), and the healing it stops (ext.noHeal) */
Sim.prototype.v2MoreConds = function (u, t, X, R2) {
  let v = 0;
  for (const c of X.andCond || []) v += this.effectValue({ condition: c.condition === 'Prone' ? 'Is attacked with Advantage' : c.condition, duration: c.duration }, t, true, u) * R2.andCond;
  if (X.noHeal) v += this.v2NoHealWorth(u, t, 0);
  return v;
};
/* damage at the start of each of t's turns once it is on (docs/ai-v2.md "Fanmade statblocks, round 2"): its average × the ticks it will likely take, out,
   the chance t ends it at each turn's end, counted when the effect repeats its save; capped by what t has left after `more` damage; priced as damage × round2.dot */
Sim.prototype.v2DotWorth = function (u, t, dot, duration, out, ctx, more) {
  const P = u.v2P, W = P.w;
  if (!(P.round2.dot > 0)) return 0;
  let n = Math.min(W.dotMax, Math.max(W.dotMin, ctx.rounds - W.dotLag));
  if (duration === '1 round') n = Math.min(1, n);
  else if (duration === 'repeat the save each round' && out > 0.001) n = Math.min(n, (1 - Math.pow(1 - out, n)) / out);
  const tick = avgDice(dot.dice) * this.kMult(u, { ext: { damageType: dot.type || '' } }, t), left = Math.max(0, this.kHp(u, t) - (more || 0)) + W.overkill;
  return Math.min(tick * n, left) * (1 + this.kDpr(u, t) / W.dprScale) * W.damage * P.round2.dot;
};
/* a round in which t regains nothing: round2.noHeal × what it is missing (after `more` damage), when its side is known to heal it (a healer, its regeneration) */
Sim.prototype.v2NoHealWorth = function (u, t, more) {
  if (t.team === u.team || t.buffs.some(b => b.noHeal) || t.curse) return 0;
  if (!(t.regen && this.kRegenStop(u, t)) && !this.alliesOf(t).some(o => this.alive(o) && this.kHeals(u, o))) return 0;
  return u.v2P.round2.noHeal * Math.max(0, this.kMax(u, t) - Math.max(0, this.kHp(u, t) - (more || 0)));
};
/* what casting a at t may cost u when t is known to turn back a spell that misses it or that it saves against: the chance × its damage (or eff, a
   condition's round) */
Sim.prototype.v2TurnBack = function (u, a, t, eff) {
  if (!(a._spell || (a.ext && a.ext.innateSpell)) || !this.kShown(u, t, 'reflect')) return 0;
  const dc = a.type === 'debuff' ? avgDice(a.saveDC) : avgDice(a.toHit);
  const miss = a.type === 'debuff' || a.useSaves ? this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext && a.ext.saveAbility) - dc) / 20))) : 1 - this.hitChance(u, t, a);
  return miss * 0.5 * (a.type === 'debuff' ? eff || 0 : avgDice(a.dpr) * u.v2P.w.damage) * u.v2P.round2.turnBack;
};
/* painted hazards for u, per square (docs/ai-v2.md "Map features"): a hazard's dice × u's own damage multiplier; a fuel square the fire may
   reach before u's next turn, that × the chance (1 − (1 − FIRE.spread)^burning fuel neighbours) × map.fireNext */
/* what a hazard costs t, as u's side reckons it (docs/ai-v2.md "Phase 14"): its damage (after the save: the chance it fails, half on a save
   when it says so) through t's damage multiplier (u's own: the real one; a foe's: kMult), plus the condition on a failed save, priced
   map.hazardCond × a round of t's damage. A trap hidden from u's side costs nothing; deep water nothing (its difficult ground is in the paths) */
Sim.prototype.hzCost = function (u, t, hz) {
  const own = u === t;
  // Water Susceptibility: a known one prices deep water as its dice a square (srd.water; docs/ai-v2.md "The last of the SRD", 2)
  if (hz === HAZARDS.water && t.waterHurt && this.kShown(u, t, 'waterHurt')) return avgDice(t.waterHurt.dice) * (own ? damageMultFor(null, t, t.waterHurt.type) : this.kMult(u, { type: 'atk', ext: { damageType: t.waterHurt.type } }, t)) * (u.v2P || AI_BASE).srd.water;
  if (hz.still || (hz.hidden && hz.hidden === u.team)) return 0;
  const pf = hz.save ? 1 - Math.min(1, Math.max(0, (21 + (own ? this.saveBonusFor(t, hz.save.ab) : this.kSave(u, t, hz.save.ab)) - hz.save.dc) / 20)) : 1;
  let c = 0;
  if (hz.dice) c += avgDice(hz.dice) * (own ? damageMultFor(null, t, hz.type) : this.kMult(u, { type: 'atk', ext: { damageType: hz.type } }, t)) * (hz.save ? pf + (hz.save.half ? (1 - pf) / 2 : 0) : 1);
  if (hz.cond) c += pf * ((u.v2P || AI_BASE).map.hazardCond || 0) * Math.max(4, own ? t.dpr || 0 : this.kDpr(u, t));
  return c;
};
Sim.prototype.v2HazardMap = function (u, Mp) {
  const T = this.T, W = this.W, H = this.H, N = W * H, m = new Float32Array(N), per = {};
  const hit = hz => per[hz.id] !== undefined ? per[hz.id] : (per[hz.id] = this.hzCost(u, u, hz));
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
    if (mine.some(o => this.dist(o, t) <= reach) && !mine.some(o => this.gapTo(pp.x, pp.y, tn, o) * 5 <= reach)) {
      // the turns it cannot get back and swing: Prone costs half its speed to stand, then it walks back (and swings: × pushAway, the walk's
      // share of its turn) or Dashes, one whole turn lost each (× pushTurns) until a walk reaches
      const s = W.pushTurns ? this.speedOf(t) : 0, kd = this.kDpr(u, t);
      const need = s > 0 ? Math.min.apply(null, mine.map(o => this.gapTo(pp.x, pp.y, tn, o) * 5)) - reach : 0;
      const m1 = (a.ext.prone || oh.prone || this.has(t, ['Prone'])) ? s / 2 : s;
      const L = s > 0 && need > m1 ? Math.max(1, Math.ceil((need - m1 - 2 * s) / (2 * s)) + 1) : 0;
      v += L ? kd * W.pushTurns * Math.min(L, W.pushTurnsMax) : kd * W.pushAway;
    }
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
  if (hz && hz !== this.hazardOn(t.x, t.y, tn, 0)) v += Math.min(this.hzCost(u, t, hz), hp + W.overkill) * threat * W.damage * Mp.pushHazard;    // webs, ice, pits too (Phase 14)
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
/* possession (ext.possess; docs/ai-v2.md "Fanmade statblocks, round 3"): the chance it lands × the rounds it should last (the fight's, or until t's old friends
   drop the body) × (t's turns lost + its damage on them × round3.possess − the damage u itself no longer deals meanwhile) */
Sim.prototype.v2Possess = function (u, a, t, ctx, noLR) {
  const W = u.v2P.w, dc = avgDice(a.saveDC), others = ctx.foes.filter(e => e !== t && e.hp > 0);
  if (t.poss || (t.possImm && t.possImm[u.tplId])) return 0;
  const pFail = 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - dc) / 20)));
  const hurt = others.reduce((s, e) => s + this.kDpr(u, e), 0), r = Math.min(Math.max(1, ctx.rounds), hurt > 0 ? this.kHp(u, t) / hurt + 0.5 : 1);
  const swing = others.length ? this.kDpr(u, t) * u.v2P.round3.possess : 0;
  let v = pFail * r * Math.max(0, this.effectValue(AWAY_TURN, t, true, u) * W.ctlRound * W.control + (swing - (u.dpr || 0)) * W.damage);
  if (this.incap(t)) v *= 0.1;
  if (!noLR) { const c = this.v2LegResCut(u, a, t, ctx); if (c) { if (c.burn !== undefined) return c.burn; v *= c.mult; } }
  return v;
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
      cands.push({ o, a, ab: ab || 'any', unseen, pFail, pass, alt, price: pace.base + pace.tax * (alt + pFail * costRace / L0), L: lv[0], fv: this.v2Control(o, act, boss, ctx, true), conc: concSpell(a) });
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
      if (b.confuse) v += this.effectValue({ condition: 'Incapacitated', duration: '1 round' }, o, true, u) * u.v2P.round2.confuse * W.ctlRound * rr;
      if (b.slowed) v += this.v2SlowValue(u, o) * rr;                // Slow's lost attacks (docs/ai-v2.md "Scan findings 7, 9 and 10")
      if (b.reduce) v += this.v2ReduceValue(u, o) * rr;               // Reduce's 1d4 less a hit ("Rules backlog, group 2", 1)
      exp = Math.max(exp, this.v2Expose(u, o, b.data && b.data.condition, ctx, b.slowed && b.data && b.data.ac !== undefined ? -avgDice(b.data.ac) : 0) * rr);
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
  if (this.shapeN) v += this.shapeHeld(u, id) * W.control;          // the foes it holds as beasts (Polymorph)
  if (this.summonN) v += this.v2SummonHeld(u, ctx, id);      // the creatures it holds by this spell (docs/ai-v2.md "Summons and companions")
  // a strike it granted (Spiritual Weapon): the strikes still to come, priced as its cast prices them
  for (const b of u.buffs) {
    if (b.heldBy !== id) continue;
    const f = u.actions.find(x => x.ext && x.ext.requiresBuff === b.id && x.type === 'atk');
    if (!f) continue;
    let best = 0;
    for (const e of ctx.foes) best = Math.max(best, Math.min(this.expected(u, f, e), this.kHp(u, e) + W.overkill));
    v += best * Math.max(0, R - 1) * W.concKeep;
  }
  v += exp;
  ctx.holdId = id; ctx.holding = v;
  return v;
};
/* An obscuring or lighting zone (Fog Cloud, Darkness, Daylight) on t from (x, y), in damage per round × light.obscureRounds (docs/ai-v2.md
   "Phase 10"; it replaces "Fog Cloud in one currency"): the zone is put on the board for a moment (the sight arrays only, nothing moves), and for
   every foe and every creature of ours, what each deals the other side is scaled by how the sight between them changes: its attack rolls by
   Advantage / Disadvantage (light.advMult / light.disMult), a caster's share that needs sight ("a creature you can see": light.sightShare of the
   1 − rolls.casterAtk that does not roll) lost while it can't see. The foes' loss less ours. Foes' senses go through kSensesOf; Sunlight Sensitivity counts. */
/* Silence: each foe caught that is known to cast loses its spells' damage (spell.silenceShare of it) for spell.silenceRounds (it walks out), less the same for our casters
   caught. Plant Growth: each foe caught (the squares nearer our side left out) that fights in melee and has no one of ours in reach is held
   off for spell.overgrowRounds. Both in damage a round × rounds, × spell.silence / spell.overgrow (docs/ai-v2.md "The last spells") */
/* is e known to cast spells: kCaster, or (open mode) a statblock with innate spells, which kCaster's spellbook test does not see */
Sim.prototype.kCasts = function (u, e) { return this.kCaster(u, e) || (!this.kOf(u, e) && e.actions.some(q => q.ext && q.ext.innateSpell)); };
Sim.prototype.v2HushValue = function (u, a, ac) {
  const S = u.v2P.spell, Z = a.ext.zone, cells = new Set(ac.cells.map(c => c[0] + c[1] * this.W));
  const foes = this.enemiesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o)), mine = this.alliesOf(u).filter(o => o.onBoard && this.alive(o));
  let v = 0;
  if (Z.silence) {
    for (const e of foes) if (this.coversIn(cells, e) && this.kCasts(u, e)) v += this.kDpr(u, e) * S.silenceShare * S.silenceRounds * S.silence;
    for (const o of mine) if (this.coversIn(cells, o) && o.actions.some(q => q._spell && !(q.ext && q.ext.noV))) v -= (o.dpr || 0) * S.silenceShare * S.silenceRounds * S.silence;
    return v;
  }
  this.overgrowCut(u, cells);
  for (const e of foes) {
    if (!this.coversIn(cells, e)) continue;
    const reach = this.kReach(u, e) || this.meleeReach(e) || 5;
    if (reach > 15 || mine.some(o => this.dist(e, o) <= reach)) continue;          // it shoots, or it is already at one of us
    v += this.kDpr(u, e) * S.overgrowRounds * S.overgrow;
  }
  return v;
};
/* Globe of Invulnerability on u: the foes' spell damage a round on the allies it would cover, × spell.globeRounds × spell.globe */
Sim.prototype.v2GlobeValue = function (u, a, ctx) {
  const S = u.v2P.spell;
  if ((this.zones || []).some(z => z.src === u.uid && z.id === a.id)) return -Infinity;
  const cells = globeCells(this, u, a.ext.zone.size || 10);
  const mine = this.alliesOf(u).filter(o => o.onBoard && this.alive(o)), inside = mine.filter(o => this.coversIn(cells, o)).length;
  if (!mine.length) return 0;
  let v = 0;
  for (const e of ctx.foes) if (this.kCasts(u, e)) v += this.kDpr(u, e) * S.silenceShare * inside / mine.length;      // the share of its damage from spells
  return v * S.globeRounds * S.globe;
};
/* Time Stop: its main action's expected damage × the turns counted (one that reaches a foe, the rest moving or warding itself);
   Pass without Trace: for each of its side within 30 ft with a Hide that can fail, the chance +10 adds × the Advantage on its damage, the fight's rounds */
Sim.prototype.v2TimeStealth = function (u, a, ctx) {
  const S = u.v2P.spell;
  if (a.ext.timeStop) return u.timeStop > 0 ? -Infinity : (ctx.main ? ctx.main.e : 0) * S.timeStopTurns * S.timeStop;
  if (u.buffs.some(b => b.id === a.id)) return -Infinity;
  if (!(this.T.any || this.sightOn())) return 0;           // nowhere to hide
  let v = 0;
  for (const o of this.alliesOf(u)) {
    if (!o.onBoard || !this.alive(o) || this.dist(o, u) > 30) continue;
    const h = o.actions.find(q => isHideAction(q));
    const c = h && h.ext && typeof h.ext.successChance === 'number' ? h.ext.successChance : 1;
    if (h && c < 1) v += (Math.min(1, c + a.ext.stealth / 20) - c) * (o.dpr || 0) * S.stealthAdv;
  }
  return v * ctx.rounds * S.stealth;
};
/* Reel (ext.reel; docs/ai-v2.md "The last of the SRD", 4): a creature it holds pulled from out of its melee reach into it is worth its melee
   attack on that creature (its main option's, when that is melee), each one for "each", the best for "one"; × srd.reel. Nothing to pull: -Infinity */
Sim.prototype.v2ReelValue = function (u, a, ctx) {
  const R = a.ext.reel, held = this.reelHeld(u, R).filter(o => this.dist(u, o) > 5);
  if (!held.length) return -Infinity;
  const m = u.actions.filter(x => x.actionSlot === 0 && x.type === 'atk' && !x.useSaves && (x._range || 5) <= 10 && this.usable(u, x)).sort((p, q) => (q._avg || 0) - (p._avg || 0))[0];
  if (!m) return 0;
  const reach = Math.max(5, m._range || 5);
  let v = 0, best = 0;
  for (const o of held) {
    const d = this.dist(u, o), after = d - Math.min(R.ft, d - 5);
    if (d <= reach || after > reach) continue;
    const e = this.expected(u, m, o) * (m.targets || 1);
    v += e; if (e > best) best = e;
  }
  return (R.all ? v : best) * u.v2P.srd.reel;
};
/* corroding gear (Antennae; docs/ai-v2.md "The last of the SRD", 5): per point, its armor is 5% more of our side's damage landing on it (our damage over the
   foes we face), its weapon 5% less of its damage on us (kDpr, when the weapons it carries are what it fights with: seen, not read), for the rounds left;
   v2CorrodeKind is the larger, null when it has neither (armor: a character that wears armor; natural armor and claws do not corrode) */
Sim.prototype.v2CorrodeGain = function (u, t, ctx) {
  const wears = t.isPC && !(t.tpl && t.tpl.ext && t.tpl.ext.unarmored) && this.ac(t) > 10;
  const fights = t.actions.filter(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && this.usable(t, a));
  const best = fights.sort((p, q) => (q._avg || 0) * (q.targets || 1) - (p._avg || 0) * (p.targets || 1))[0];
  const armed = best && gearWeapon(best);
  const mine = (ctx.myTeam || []).reduce((s, o) => s + (o.hp > 0 ? (o.dpr || 0) : 0), 0) / Math.max(1, (ctx.foes || []).filter(o => o.hp > 0).length);
  return { armor: wears ? mine * 0.05 : 0, weapon: armed ? this.kDpr(u, t) * 0.05 : 0, w: armed ? best : null };
};
Sim.prototype.v2CorrodeKind = function (u, t) {
  const G = this.v2CorrodeGain(u, t, this.v2Ctx(u, 0));
  return G.armor <= 0 && G.weapon <= 0 ? null : G.armor >= G.weapon ? { kind: 'armor' } : { kind: 'weapon', w: G.w };
};
Sim.prototype.v2CorrodeValue = function (u, a, t, ctx) {
  const C = a.ext.corrode, G = this.v2CorrodeGain(u, t, ctx), per = Math.max(G.armor, G.weapon);
  if (per <= 0) return 0;
  const dc = a.saveDC || avgDice(a.toHit);
  const pFail = 1 - this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, a.ext.saveAbility) - dc) / 20)));
  return pFail * per * (C.n || 1) * Math.max(1, ctx.rounds || 1) * u.v2P.w.damage * u.v2P.srd.gear;
};
/* the damage each side deals the other with the sight as it stands (f: the foes' on us, m: ours on them), each attack roll with the
   Advantage or Disadvantage what each sees gives it; v2ObscureValue and v2GlowValue weigh a change of sight by it */
Sim.prototype.v2SightSweep = function (u, foes, mine) {
  const L = u.v2P.light, Wr = u.v2P.rolls;
  const share = (o, own) => (own ? o.actions.some(q => q._spell) : this.kCaster(u, o)) ? Wr.casterAtk : 1;     // the part of its damage from attack rolls
  const mult = (A, B) => {       // what A deals B, as a share of its plain damage, with the sight as it stands
    const see = this.kSees(u, A, B), seen = this.kSees(u, B, A), adv = !seen, dis = !see || (A.sunSens && this.lightOn(A.x, A.y, A.n) >= A.sunSens);
    const r = adv && !dis ? L.advMult : dis && !adv ? L.disMult : 1, sh = share(A, A.team === u.team);
    return sh * r + (1 - sh) * (see ? 1 : 1 - L.sightShare);      // of the rest, the share aimed at "a creature you can see" (areas are not)
  };
  const dpr = (A) => A.team === u.team ? (A.dpr || 0) : this.kDpr(u, A);
  let f = 0, m = 0;
  for (const A of foes) { let s = 0; for (const B of mine) s += mult(A, B); f += dpr(A) * s / mine.length; }
  for (const A of mine) { let s = 0; for (const B of foes) s += mult(A, B); m += dpr(A) * s / foes.length; }
  return { f, m };
};
/* Ignited Illumination (ext.glowToggle; docs/ai-v2.md "The last of the SRD", 3): what lighting or putting out its own light changes in the
   sight sweep, over light.obscureRounds; nothing when nobody's sight turns on light */
Sim.prototype.v2GlowValue = function (u) {
  if (!(this.ambient < 2 || (this.T && this.T.darkAny))) return 0;
  const foes = this.enemiesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o) && !this.isHidden(o));
  const mine = this.alliesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o));
  if (!foes.length || !mine.length) return 0;
  const was = u.glow, keep = { lm: this._lm, lmVer: this._lmVer, so: this._sightOn, sv: this._sightVer };
  try {
    const before = this.v2SightSweep(u, foes, mine);
    u.glow = was ? null : u.glowSwitch; this._lm = null; this._sightOn = undefined;
    const after = this.v2SightSweep(u, foes, mine);
    return ((before.f - after.f) - (before.m - after.m)) * u.v2P.light.obscureRounds;
  } finally { u.glow = was; this._lm = keep.lm; this._lmVer = keep.lmVer; this._sightOn = keep.so; this._sightVer = keep.sv; }
};
Sim.prototype.v2ObscureValue = function (u, a, t, pool, x, y) {
  const Z = a.ext.zone;
  if (this.zones && this.zones.some(z => z.src === u.uid && z.id === a.id)) return -Infinity;      // one of its own is up already
  const L = u.v2P.light, Wr = u.v2P.rolls, live = pool.filter(o => o.hp > 0);
  const ac = this.areaCatch(a, t, x, y, live, u);
  if (!ac) return -Infinity;
  if (Z.silence || Z.overgrow) return this.v2HushValue(u, a, ac);         // Silence, Plant Growth ("The last spells")
  const foes = this.enemiesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o) && !this.isHidden(o));
  const mine = this.alliesOf(u).filter(o => o.onBoard && this.alive(o) && !this.incap(o));
  if (!foes.length || !mine.length) return 0;
  const T = this.T, N = this.W * this.H, cells = ac.cells.map(c => c[0] + c[1] * this.W);
  if (Z.follow) { const n = u.n || 1; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cells.push(u.x + i + (u.y + j) * this.W); }     // its own body is in it (Darkness Aura)
  const sweep = () => this.v2SightSweep(u, foes, mine);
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
/* the chance a spell cast from (x, y) is countered (Subtle Spell's worth, docs/ai-v2.md "Phase 14"): an enemy within 60 ft that has its reaction and a
   Counterspell it is known to have (open mode reads the sheet; blind and learn only count a Counterspell they have seen, counterCheck's o.seenCounter) */
Sim.prototype.v2CounterRisk = function (u, x, y) {
  let none = 1;
  for (const o of this.enemiesOf(u)) {
    if (!o.reaction || o.dead || o.hp <= 0 || !o.onBoard || this.distXY(x, y, o) > 60) continue;
    const r = this.reactFind(o, 'counter', 'spell', { roll: false });
    if (!r || (this.kOf(u, o) && !o.seenCounter)) continue;
    none *= 0.5;          // its own check against the spell's level: about even
  }
  return 1 - none;
};
Sim.prototype.v2FF = function (u, a, friends) {
  if (a && a.ext && a.ext.careful) return 0;          // Careful Spell (Metamagic, Phase 14): our own in the area are spared
  const W = u.v2P.w;
  let p = 0, self = 0;
  for (const f of friends) { const d = this.friendPenalty(u, a, [f]); if (f === u) self += d; else p += d * (1 + (f.dpr || 0) / W.dprScale); }
  // its own body in its own area: at least × ffSelf, however little a tier minds its allies (ffValue; docs/ai-v2.md "AI pass across the tiers" 3)
  return p * W.ffValue + self * Math.max(W.ffValue, W.ffSelf);
};

/* custom mechanics the AI decides, the v2 custom-mechanics words in the scoring and the Phase 11 maneuvers: js/engine/ai-v2-mech.js */
Object.assign(ENG, { isReckless, castCopy, deathOdds });
})(typeof window !== 'undefined' ? window : globalThis);
