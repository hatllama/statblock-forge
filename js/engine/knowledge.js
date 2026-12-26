/* TACTICAL ENGINE: knowledge (file list and how the parts share names: js/engine/base.js).
   What each side knows (the k* accessors, learning, the threat estimate), then the estimates both AIs use
   (hitChance, expected, targetValue, effectValue, fightInHand…). */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { avgDice, avgDiceFx, diceOnly, sneakLess, rageBonus, parseDice, ADV_TARGET, ADV_SELF, DIS_TARGET, DIS_SELF, damageMultFor, freqKind, Sim, areaSpec, AI_BASE, tTypeShare, effectName, spellAttack } = ENG;

/* ----- expected outcomes, used by the tactical AI ----- */
/* ===== WHAT EACH SIDE KNOWS =====
   Each side's AI runs in one of three modes (opts.know = { party, foes }):
     open  — reads the real numbers (hit points, AC, saves, resistances, everyone's actions, how many fights are left)
     blind — black box: only what's visible at the table. Size, position, conditions, bloodied or not, the damage it
             has taken and dealt this fight, who it's seen healing or throwing areas around. Hit points, AC, saves and
             damage output come from rough priors by size; resistances are unknown; the day's length is assumed
             (BLIND_FIGHTS, or opts.expectFights).
     learn — knows the day's length (opts.expectFights overrides it); for the rest starts like blind, then reads what it sees: hits and misses bound AC, saves made and failed give the
             save bonus, "it resists that" sticks, the damage that bloodied or dropped a creature gives its hit points.
             It remembers per kind of creature for the rest of the day.
             A learning side on AI v2 is keen: it reads the bloodied flag and its own net damage (learnBounds), and the party starts
             from a threat estimate instead of size (threat, docs/ai-v2.md). opts.threat 'bounds': the bloodied reading alone; false: the classic reading.
   Only the AI's estimates use this; the dice always use the real numbers. */
const SIZE_PRIOR = { Tiny: { hp: 7, dpr: 3 }, Small: { hp: 15, dpr: 6 }, Medium: { hp: 32, dpr: 9 }, Large: { hp: 70, dpr: 16 }, Huge: { hp: 140, dpr: 28 }, Gargantuan: { hp: 260, dpr: 45 } };
const priorOf = t => SIZE_PRIOR[t.size] || SIZE_PRIOR.Medium;
const otherTeam = team => team === 'party' ? 'foes' : 'party';
Sim.prototype.kMode = function (team) { return (this.know && this.know[team]) || 'open'; };
/* what u itself reads: its side's mode, except that a tier's profile (know: 'blind') makes a dull creature read blind even in open mode */
Sim.prototype.kModeFor = function (u) {
  const m = this.kMode(u.team);
  return m === 'open' && u.v2P && u.v2P.know === 'blind' ? 'blind' : m;
};
/* null when u sees the truth about t (its own side, or open mode), else the mode */
Sim.prototype.kOf = function (u, t) {
  if (!u || !t || u.team === t.team) return null;
  const m = this.kModeFor(u);
  return m === 'open' ? null : m;
};
/* what `team` has learned about creatures of t's kind today */
Sim.prototype.kind = function (team, t) {
  const K = this.mem[team];
  let k = K.get(t.tplId);
  if (!k) { k = { acLo: -Infinity, acHi: Infinity, hpLo: 0, hpHi: Infinity, saves: {}, saveEst: {}, mods: null, heals: false, areas: [], range: 0, near: 0, dealt: 0, dealtRoll: 0, turns: 0, caster: false,
                  seen: 0, atk: [], swings: 0, hits: 0, multi: 1, dc: 0, shown: [], conds: [], obsDmg: 0, obsTurns: 0, thAt: -1 }; K.set(t.tplId, k); }
  return k;
};
Sim.prototype.learning = function (team) { return this.kMode(team) === 'learn'; };
/* a learning side on AI v2: reads the bloodied flag and its own net damage, not the classic reading */
Sim.prototype.keen = function (team) { return this.threatMode > 0 && this.kMode(team) === 'learn'; };
/* the party starts from the threat estimate; a keen foe side keeps its size priors */
Sim.prototype.threatOn = function (team) { return this.threatMode === 2 && team === 'party' && this.keen(team); };
Sim.prototype.learnAC = function (att, tgt, base, hit) {
  if (att.team === tgt.team || !this.learning(att.team)) return;
  const k = this.kind(att.team, tgt);
  if (hit) k.acHi = Math.min(k.acHi, base); else k.acLo = Math.max(k.acLo, base + 1);
  if (k.acLo > k.acHi) { k.acLo = hit ? -Infinity : base + 1; k.acHi = hit ? base : Infinity; }   // a buff it couldn't see: start over
};
Sim.prototype.learnSave = function (t, dc, ab, ok) {
  const team = otherTeam(t.team);
  if (!this.learning(team) || dc >= 99) return;
  const k = this.kind(team, t), key = ab || 'any';
  (k.saves[key] = k.saves[key] || []).push([dc, ok ? 1 : 0]);
  if (k.saves[key].length > 40) k.saves[key].shift();
  k.saveEst = {};
};
/* the damage types a creature is seen dealing, by points: this fight on the creature (src.dealtT), today on its kind for a learning side
   that already keeps one (kind().dealtT). Read only by kTypeShare. */
Sim.prototype.seeDealt = function (src, info, dmg) {
  const type = String(info.type || (info.a && info.a.ext && info.a.ext.damageType) || '').toLowerCase();
  if (!type) return;
  const d = src.dealtT = src.dealtT || {};
  d[type] = (d[type] || 0) + dmg;
  const team = otherTeam(src.team), k = this.learning(team) && this.mem[team] ? this.mem[team].get(src.tplId) : null;
  if (k) { const kd = k.dealtT = k.dealtT || {}; kd[type] = (kd[type] || 0) + dmg; }
};
/* the share of the damage u's side expects from these foes that is of one of `types` (a resistance buff's worth; docs/ai-v2.md "Magic items"):
   each foe weighed by its known DPR; its share from its attacks (open), or from what it was seen dealing (blind: this fight; learn: today,
   its kind); a foe with nothing known counts as w.resistUnknown */
Sim.prototype.kTypeShare = function (u, foes, types) {
  const W = (u.v2P || AI_BASE).w;
  let tot = 0, got = 0;
  for (const e of foes) {
    if (e.team === u.team || e.dead || e.hp <= 0) continue;
    const wgt = Math.max(1, this.kDpr(u, e)), m = this.kOf(u, e);
    let s = W.resistUnknown;
    if (!m) {
      let n = 0, acc = 0;
      for (const a of e.actions) { const ty = a.type === 'atk' && (a.actionSlot === 0 || a.actionSlot === 1) && a.ext && a.ext.damageType; if (ty) { acc += tTypeShare(ty, types); n++; } }
      if (n) s = acc / n;
    } else {
      const kk = m === 'learn' && this.mem[u.team] ? this.mem[u.team].get(e.tplId) : null, seen = (kk && kk.dealtT) || e.dealtT;
      if (seen) { let all = 0, hit = 0; for (const ty in seen) { all += seen[ty]; hit += seen[ty] * tTypeShare(ty, types); } if (all) s = hit / all; }
    }
    tot += wgt; got += wgt * s;
  }
  return tot ? got / tot : W.resistUnknown;
};
Sim.prototype.learnType = function (tgt, info, tm) {
  const team = otherTeam(tgt.team);
  if (!this.learning(team)) return;
  const type = String(info.type || (info.a && info.a.ext && info.a.ext.damageType) || '').toLowerCase();
  if (!type || type.indexOf('/') >= 0 || type.indexOf('+') >= 0) return;
  const k = this.kind(team, tgt);
  if (!k.mods) { if (tm === 1) return; k.mods = { resist: [], immune: [], vulnerable: [] }; }
  const m = k.mods;
  ['resist', 'immune', 'vulnerable'].forEach(f => { const i = m[f].indexOf(type); if (i >= 0) m[f].splice(i, 1); });
  if (tm === 0) m.immune.push(type); else if (tm < 1) m.resist.push(type); else if (tm > 1) m.vulnerable.push(type);
};
/* at half HP or less: public, both ways. A keen side hears it in the log. */
Sim.prototype.seeBloodied = function (t) {
  const b = t.hp > 0 && t.hp * 2 <= t.maxHp;
  if (b === t.bloodied) return;
  t.bloodied = b;
  if (t.hp > 0 && this.keen(otherTeam(t.team))) this.ev('effect', `${t.name} is ${b ? 'bloodied' : 'no longer bloodied'}`, { uid: t.uid });
};
/* a keen side's bounds on maximum HP, from the flag and its own net damage only: not bloodied after N means max > 2N,
   bloodied after D means D < max <= 2D, down after D means max <= D. Bounds that cross: something it couldn't see, keep the latest. */
Sim.prototype.learnBounds = function (t, k) {
  const n = t.netLost, lo = t.hp <= 0 ? 0 : t.bloodied ? n + 1 : n * 2 + 1, hi = t.hp <= 0 ? n : t.bloodied ? n * 2 : Infinity;
  k.hpLo = Math.max(k.hpLo, lo); k.hpHi = Math.min(k.hpHi, hi);
  if (k.hpLo > k.hpHi) { k.hpLo = lo; k.hpHi = hi; }
  k.seen++;
};
Sim.prototype.learnHp = function (t) {
  const team = otherTeam(t.team);
  this.seeBloodied(t);
  if (!this.learning(team) || !t.startFull) return;
  const k = this.kind(team, t), lost = t.visLost;
  if (this.keen(team)) { this.learnBounds(t, k); return; }
  if (t.hp <= 0) k.hpHi = Math.min(k.hpHi, lost);
  else { k.hpLo = Math.max(k.hpLo, lost + 1); if (t.hp < t.maxHp / 2) k.hpHi = Math.min(k.hpHi, lost * 2); else k.hpLo = Math.max(k.hpLo, lost * 2); }
  if (k.hpLo > k.hpHi) { k.hpLo = lost; k.hpHi = Infinity; }
};
Sim.prototype.learnHeal = function (src) {
  src.seenHeal = true;
  if (this.learning(otherTeam(src.team))) this.kind(otherTeam(src.team), src).heals = true;
};
Sim.prototype.learnAction = function (u, a) {
  if (a._spell) u.seenCaster = true;
  if (a.type === 'atk' || a.type === 'debuff') u.sensesSeen = true;      // how it fights shows what it sees (kSensesOf, learn)
  if ((a.type === 'atk' || a.type === 'debuff') && a._range) { u.seenRange = Math.max(u.seenRange || 0, a._range); u.seenNear = Math.max(u.seenNear || 0, a._near || a._range); }
  const sp = areaSpec(a);
  const area = sp && (a.type === 'atk' || a.type === 'debuff') ? { id: a.id, shape: sp.shape, size: sp.size, range: Math.max(5, a._range || 5), dmg: a.type === 'atk' ? avgDice((a.ext && a.ext.wtDpr) || a.dpr) : 8 } : null;
  if (area) { u.seenAreas = u.seenAreas || []; if (!u.seenAreas.some(x => x.id === a.id)) u.seenAreas.push(area); (u.areaUsed = u.areaUsed || {})[a.id] = true; }
  const team = otherTeam(u.team);
  if (!this.learning(team)) return;
  const k = this.kind(team, u);
  if (a._spell) k.caster = true;
  if (a.type === 'atk' || a.type === 'debuff') { k.range = Math.max(k.range, a._range || 5); k.near = Math.max(k.near || 0, a._near || a._range || 5); }
  if (area && !k.areas.some(x => x.id === a.id)) k.areas.push(area);
  if ((a.type === 'atk' || a.type === 'debuff') && this.threatOn(team) && k.shown.indexOf(a.id) < 0) { k.shown.push(a.id); k.seen++; }
};
/* what the party sees an enemy do, for the threat estimate */
Sim.prototype.learnActive = function (u, k) {            // a turn it did something to us (walking up doesn't count against its damage)
  if (u.obsTurn !== u.fightTurns) { u.obsTurn = u.fightTurns; u.obsSwings = 0; k.obsTurns++; }
};
/* a turn in which src touched the other side (an attack roll, a save it forced, damage): its hostile turns this fight, for kDpr (w.dprActive) */
Sim.prototype.seeHostile = function (src, tgt) {
  if (!src || !tgt || src.team === tgt.team || src.hostAt === src.fightTurns) return;
  src.hostAt = src.fightTurns; src.hostTurns = (src.hostTurns || 0) + 1;
};
Sim.prototype.learnAtk = function (att, tgt, ac, plain, hit) {
  this.seeHostile(att, tgt);
  if (att.team === tgt.team || !this.threatOn(tgt.team)) return;
  const k = this.kind(tgt.team, att);
  this.learnActive(att, k);
  k.multi = Math.max(k.multi, ++att.obsSwings); k.swings++; if (hit) k.hits++;
  if (plain) { k.atk.push([ac, hit ? 1 : 0]); if (k.atk.length > 40) k.atk.shift(); }
  k.seen++;
};
Sim.prototype.learnDc = function (src, t, dc) {
  this.seeHostile(src, t);
  if (!src || !src.team || src.team === t.team || dc >= 99 || !this.threatOn(t.team)) return;
  const k = this.kind(t.team, src);
  this.learnActive(src, k);
  if (dc > k.dc) { k.dc = dc; k.seen++; }
};
/* damage per turn is read against a table of one target: an area counts its first victim only */
Sim.prototype.learnDmg = function (src, tgt, dmg, info) {
  this.seeHostile(src, tgt);
  if (src.team === tgt.team || !this.threatOn(tgt.team)) return;
  const a = info && info.a, k = this.kind(tgt.team, src);
  if (a && (a.useSaves || areaSpec(a))) { const key = a.id + ':' + src.fightTurns; if (src.obsArea === key) return; src.obsArea = key; }
  this.learnActive(src, k);
  k.obsDmg += dmg; k.seen++;
};
Sim.prototype.learnCond = function (src, t, cond) {
  if (src.team === t.team || !this.threatOn(t.team) || !AI_BASE.threat.cond[cond]) return;
  const k = this.kind(t.team, src);
  if (k.conds.indexOf(cond) < 0) { k.conds.push(cond); k.seen++; }
};
/* end of a fight: fold what each creature did into its kind's record */
Sim.prototype.learnFight = function () {
  for (const u of this.units) {
    const team = otherTeam(u.team);
    if (!this.learning(team) || !u.fightTurns) continue;
    const k = this.kind(team, u);
    k.dealt += u.dmgDealt; k.turns += u.fightTurns; k.dealtRoll += u.dmgRoll || 0; k.hostTurns = (k.hostTurns || 0) + (u.hostTurns || 0);
  }
};
/* ---- the threat estimate (docs/ai-v2.md): how strong a kind of creature seems, on the CR scale ---- */
/* the column f of the threat table at score c */
function threatAt(f, c) {
  const r = AI_BASE.threat.table;
  if (c <= r[0].cr) return r[0][f];
  for (let i = 1; i < r.length; i++) if (c <= r[i].cr) return r[i - 1][f] + (r[i][f] - r[i - 1][f]) * (c - r[i - 1].cr) / (r[i].cr - r[i - 1].cr);
  return r[r.length - 1][f];
}
/* the score at which column f reads v; a flat stretch reads as its middle */
function threatCr(f, v) {
  const r = AI_BASE.threat.table;
  let i = 0;
  while (i < r.length && r[i][f] < v) i++;
  if (i === r.length) return r[i - 1].cr;
  if (r[i][f] > v) return i ? r[i - 1].cr + (r[i].cr - r[i - 1].cr) * (v - r[i - 1][f]) / (r[i][f] - r[i - 1][f]) : r[0].cr;
  let j = i;
  while (j + 1 < r.length && r[j + 1][f] === v) j++;
  return (r[i].cr + r[j].cr) / 2;
}
/* before anything is seen: a typical creature for the party's level, shared out over the enemies in view */
Sim.prototype.threatPrior = function (team) {
  const T = AI_BASE.threat, mine = this.units.filter(o => o.team === team), n = Math.max(1, this.units.length - mine.length);
  const level = mine.reduce((s, o) => s + (+(o.tpl && o.tpl.class && o.tpl.class.level) || T.level), 0) / Math.max(1, mine.length);
  let crowd = 1;
  for (const [from, m] of T.crowd) if (n >= from) crowd = m;
  return threatCr('xp', threatAt('xp', level * T.crPerLevel) * mine.length / T.partySize / n / crowd);
};
/* the most likely attack bonus given its plain rolls against our ACs */
function threatAtk(obs) {
  const T = AI_BASE.threat;
  let best = 0, bestL = -Infinity;
  for (let b = T.atkMin; b <= T.atkMax; b++) {
    let L = 0;
    for (const o of obs) { const p = Math.min(0.95, Math.max(0.05, (21 + b - o[0]) / 20)); L += Math.log(o[1] ? p : 1 - p); }
    if (L > bestL) { bestL = L; best = b; }
  }
  return best;
}
/* the score of t's kind as `team` reckons it, and what it reads as; recomputed when something new was seen */
Sim.prototype.threat = function (team, t) {
  const k = this.kind(team, t);
  if (k.thAt === k.seen) return k;
  const T = AI_BASE.threat;
  if (k.thPrior === undefined) k.thPrior = this.threatPrior(team);
  let W = T.prior, S = T.prior * k.thPrior;
  const add = (cr, w) => { S += cr * w; W += w; };
  if (k.atk.length) add(threatCr('atk', threatAtk(k.atk)), T.atk * k.atk.length / (k.atk.length + T.atkHalf));
  if (k.dc) add(threatCr('dc', k.dc), T.dc);
  if (k.legRes) add(T.legCr, T.legRes);
  if (k.obsTurns) {
    const hit = Math.max(T.hitFloor, (k.hits + T.hitPrior * T.hitHalf) / (k.swings + T.hitHalf));
    add(threatCr('dpr', k.obsDmg / k.obsTurns / hit), T.dmg * k.obsTurns / (k.obsTurns + T.dmgHalf));
  }
  let c = S / W;
  const floor = f => { if (f > c) c += (f - c) * T.floor; };
  if (k.multi > 1) floor(threatCr('attacks', k.multi));
  if (k.shown.length > 1) floor(threatCr('shown', k.shown.length));
  for (const x of k.conds) floor(T.cond[x]);
  if (k.hpHi < Infinity) c = Math.min(c, threatCr('hp', k.hpHi));   // the bounds win, and move the score with them
  if (k.hpLo > 0) c = Math.max(c, threatCr('hp', k.hpLo));
  k.th = c; k.thAt = k.seen;
  k.thHp = threatAt('hp', c); k.thAc = threatAt('ac', c);
  if (c !== k.thSaveAt) { k.thSaveAt = c; k.thSave = threatAt('save', c); k.saveEst = {}; }
  return k;
};
// ---- the estimates the AI uses ----
/* the HP and DPR a side starts from before it has seen anything (mode m): the size prior; a party member read in learn by the level-5 roster's
   average (AI_BASE.threat.pc, docs/ai-v2.md "Smarter monsters in learn"), not as a monster of its size. Blind keeps the size prior. */
Sim.prototype.kPrior = function (m, t) {
  const pc = AI_BASE.threat.pc;
  return m === 'learn' && t.isPC && pc ? pc : priorOf(t);
};
Sim.prototype.kMax = function (u, t) {
  const m = this.kOf(u, t); if (!m) return t.maxHp;
  if (this.threatOn(u.team)) {
    const k = this.threat(u.team, t);
    if (k.hpHi < Infinity && k.hpLo > 0) return Math.max(1, (k.hpLo + k.hpHi) / 2);
    return Math.max(1, k.hpLo, Math.min(k.hpHi, k.thHp));
  }
  const pr = this.kPrior(m, t).hp;
  if (m === 'blind') return pr;
  const k = this.kind(u.team, t);
  if (k.hpHi < Infinity && k.hpLo > 0) return Math.max(1, (k.hpLo + k.hpHi) / 2);
  if (k.hpHi < Infinity) return Math.max(1, Math.min(pr, k.hpHi * 0.85));
  if (k.hpLo > 0) return Math.max(pr, k.hpLo * 1.15);
  return pr;
};
/* hit points left out of an estimated max, from the damage seen and bloodied or not */
Sim.prototype.kLeft = function (u, t, max) {
  const keen = this.keen(u.team);
  let est = max - ((keen ? t.netLost : t.visLost) || 0);
  if (keen ? t.bloodied : t.hp < t.maxHp / 2) est = Math.min(est, max * 0.45); else est = Math.max(est, max * 0.55);
  return Math.max(1, est);
};
Sim.prototype.kHp = function (u, t) {
  if (!this.kOf(u, t) || t.dead || t.hp <= 0) return t.hp;        // down and dead are plain to see
  return this.kLeft(u, t, this.kMax(u, t));
};
/* hit points left on a boss-sized creature (one the party reckons has Legendary Resistance), for the burn plan. Learn mode
   without the threat estimate starts from a bigger prior than kHp's flat size prior (a Huge boss is rarely 140), and any
   bound the party has seen (bloodied, down) replaces it. Blind keeps the flat prior; the threat estimate needs neither. */
const BOSS_HP = { Huge: 225, Gargantuan: 400 };
Sim.prototype.kBossHp = function (u, t) {
  if (this.kMode(u.team) !== 'learn' || this.threatOn(u.team) || !this.kOf(u, t) || t.dead || t.hp <= 0 || !BOSS_HP[t.size]) return this.kHp(u, t);
  const k = this.kind(u.team, t);
  let max;
  if (k.hpHi < Infinity) max = this.kMax(u, t);                     // bloodied or down: seen, not guessed
  else max = Math.max(BOSS_HP[t.size], k.hpLo * 1.15);
  return this.kLeft(u, t, max);
};
Sim.prototype.kFrac = function (u, t) { return this.kOf(u, t) ? Math.max(0, Math.min(1, this.kHp(u, t) / this.kMax(u, t))) : Math.max(0, t.hp / t.maxHp); };
Sim.prototype.kDpr = function (u, t) {
  const m = this.kOf(u, t);
  if (!m && this.dprSeenBy(u, t)) return u.v2P.w[u.isPC ? 'dprKitPC' : 'dprKit'] ? this.kDprKit(u, t) : this.kDprOpen(u, t);
  if (!m) return t.dpr;
  const pr = this.kPrior(m, t).dpr;
  let dealt = t.dmgDealt || 0, turns = t.fightTurns || 0;
  if (m === 'learn') {
    // per hostile turn, not per turn (docs/ai-v2.md "Smarter monsters in learn"): a turn spent walking up or out of reach is not a turn of no damage
    const k = this.kind(u.team, t), act = (u.v2P || AI_BASE).w[u.isPC ? 'dprActivePC' : 'dprActive'] || 0;
    dealt += k.dealt; turns += k.turns;
    if (act) turns += ((t.hostTurns || 0) + (k.hostTurns || 0) - (t.fightTurns || 0) - k.turns) * act;
  }
  return (dealt + pr * 1.5) / (turns + 1.5);
};
/* the share of t's damage made by attack rolls, as u's side reckons it (Grappled's and Prone's Disadvantage touch only those; docs/ai-v2.md
   "The Ember Tyrant rows"): what t was seen dealing by attack rolls against all it dealt, this fight (a learning side adds its kind's day),
   pulled toward the prior (man.rollShare, man.rollShareCaster for a known caster) weighed as man.rollSeen turns of its DPR. Every mode sees it. */
Sim.prototype.kRollShare = function (u, t) {
  const M = ((u && u.v2P) || AI_BASE).man, pr = this.kCaster(u, t) ? M.rollShareCaster : M.rollShare;
  let all = t.dmgDealt || 0, roll = t.dmgRoll || 0;
  if (this.kOf(u, t) === 'learn') { const k = this.kind(u.team, t); all += k.dealt; roll += k.dealtRoll; }
  const w = Math.max(0, this.kDpr(u, t) || 0) * M.rollSeen;
  if (all <= 0 || w + all <= 0) return pr;
  return Math.min(1, Math.max(0, (Math.min(roll, all) + pr * w) / (all + w)));
};
/* open mode, read better (w.dprSeen > 0): t.dpr is its first attack's average, which leaves out a caster's spells. kDprOpen (the boss tier, the party): its best
   single action it can still use (spells while it has the slot), blended with what it has dealt this fight, as learn blends its prior (docs/ai-v2.md "Boss tier");
   kDprKit (w.dprKit: ordinary monsters): what its kit brings a round, below */
/* u reads t's DPR through kDprOpen or kDprKit: open mode, the other side, a v2 reader whose profile asks for it (dprSeenPC for the party, dprSeen for monsters) */
Sim.prototype.dprSeenBy = function (u, t) {
  return !!(u && t && u.team !== t.team && u.v2P && (u.isPC ? u.v2P.w.dprSeenPC : u.v2P.w.dprSeen) && !this.kOf(u, t));
};
/* the DPR an option's worth in v2Value is weighed by (the damage weight and the kill): on kDprOpen's reading, the sheet's figure plus dprSeenGap of what
   the better reading adds. A martial foe the sheet already reads right keeps its weight; a caster's or a boss's rises partway (docs/ai-v2.md) */
Sim.prototype.kDprW = function (u, t) {
  let d = this.kDpr(u, t);
  if (this.dprSeenBy(u, t)) { const sheet = t.dpr || 0; if (d > sheet) d = sheet + (d - sheet) * u.v2P.w.dprSeenGap; }
  // × the worth of whom it threatens (v2GuardOf, ai-v2.js; docs/ai-v2.md "Scan findings 7, 9 and 10", step 9)
  return u && u.v2P && u.v2P.w.worthHp ? d * this.v2GuardOf(u, t) : d;
};
Sim.prototype.kDprOpen = function (u, t) {
  let best = t.dpr || 0;
  for (const a of t.actions) if (a.actionSlot === 0 && a.type === 'atk' && !(a.ext && a.ext.swallow) && this.usable(t, a))
    best = Math.max(best, avgDice((a.ext && a.ext.wtDpr) || a.dpr) * (a.useSaves ? 1 : (a.targets || 1)));
  if (!u.v2P.w.dprSeenDealt) return best;
  const w = u.isPC ? u.v2P.w.dprSeenPC : u.v2P.w.dprSeen;
  return ((t.dmgDealt || 0) + best * 1.5 * w) / ((t.fightTurns || 0) + 1.5 * w);
};
/* open mode, read from the kit (w.dprKit for monsters, w.dprKitPC for the party; docs/ai-v2.md "Open mode reads a caster's kit"): what t brings
   its side a round over the next w.kitRounds rounds, in damage points. Each round its action is its best at-will attack, or, for as many rounds
   as it has casts (slots left, shared over the fights still to come; a limited action's own use), its best spell or limited action: damage, or
   a heal on a hurt ally × w.kitHeal (up to what that ally is missing; a downed ally takes it all), since a heal undoes our damage. Its bonus
   action adds a heal the same way, from the casts left over. A damage zone it holds (Spirit Guardians, Moonbeam) adds its dice × the creatures
   of u's side in it. Never under t.dpr. */
Sim.prototype.kDprKit = function (u, t) {
  const W = u.v2P.w, H = Math.max(1, W.kitRounds);
  const hurt = this.alliesOf(t).filter(o => o.onBoard && !o.dead).reduce((m, o) => Math.max(m, o.hp <= 0 ? Infinity : o.maxHp - o.hp), 0);
  let atWill = t.dpr || 0, lev = 0, levN = 0, bonus = 0;
  for (const a of t.actions) {
    if ((a.actionSlot !== 0 && a.actionSlot !== 1) || (a.ext && a.ext.swallow) || !this.usable(t, a)) continue;
    let per = 0;
    if (a.type === 'atk' && a.actionSlot === 0) per = avgDice((a.ext && a.ext.wtDpr) || a.dpr) * (a.useSaves ? 1 : (a.targets || 1));
    else if (a.type === 'heal' && a.target !== 'self' && a._range !== 0 && !a.tempHP && !(a.ext && a.ext.aid)) per = Math.min(avgDice(a.amount), hurt) * W.kitHeal;
    if (!(per > 0)) continue;
    const limited = a._spell ? a._spell.level > 0 : freqKind(a.freq) !== 'at will';
    if (a.actionSlot === 1) { if (a.type === 'heal') bonus = Math.max(bonus, per); continue; }
    if (!limited) atWill = Math.max(atWill, per);
    else { if (per > lev) lev = per; if (!a._spell) levN = Math.max(levN, 1); }
  }
  const slots = t.slots ? t.slots.reduce((s, n) => s + n, 0) : 0, share = slots / (1 + (this.encountersLeft || 0));
  const n = Math.min(H, Math.max(levN, lev > atWill ? share : 0)), nb = Math.min(H, Math.max(0, share - n));
  let v = (n * Math.max(lev, atWill) + (H - n) * atWill + nb * bonus) / H;
  for (const z of this.zones || []) if (z.dmg && z.src === t.uid && z.act) {
    let caught = 0;
    for (const o of this.alliesOf(u)) if (o.onBoard && this.alive(o) && z.cells.has(o.x + o.y * this.W)) caught++;
    v += avgDice((z.act.ext && z.act.ext.wtDpr) || z.act.dpr) * caught;
  }
  return Math.max(t.dpr || 0, v);
};
/* what t holds that its side loses with it, in damage points, for the kit reader only (open mode, w.dprKit; 0 otherwise; docs/ai-v2.md "Target value 2"):
   its slot levels kept for the fights after this one (F / (1 + F) of them) at the price pacing puts on a slot level (pacing.slot) × w.heldSlot, × w.kitHeal when
   its kit heals others; the concentration it holds × w.heldConc */
Sim.prototype.kHeld = function (u, t) {
  const W = u.v2P && u.v2P.w;
  if (!W || !(W.heldSlot || W.heldConc) || !W[u.isPC ? 'dprKitPC' : 'dprKit']) return 0;
  // learn and blind (docs/ai-v2.md "AI backlog" 2): the slots reckoned from what it has been seen to cast (kSlotsHeld), at heldSeen of the price
  const m = this.kOf(u, t);
  if (m && !W.heldSeen) return 0;
  if (!m && !this.dprSeenBy(u, t)) return 0;
  let v = 0;
  if (W.heldSlot) {
    const lv = m ? this.kSlotsHeld(u, t, m) : t.slots ? t.slots.reduce((s, n, k) => s + n * (k + 1), 0) : 0;
    if (lv > 0) {
      const F = this.leftFor(u);
      const heals = m ? this.kHeals(u, t) : t.actions.some(a => a.type === 'heal' && a.target !== 'self' && a._range !== 0 && !a.tempHP && !(a.ext && a.ext.aid) && a._spell && a._spell.level > 0);
      v += lv * F / (1 + F) * u.v2P.pacing.slot * W.heldSlot * (heals ? W.kitHeal : 1);
    }
  }
  if (W.heldConc && t.concentrating) v += this.concValue(u, t) * W.heldConc;
  return m ? v * W.heldSeen : v;
};
/* a spell slot t is seen to spend (spend, core.js): the level it was cast at, the slot level paid (0 for none); this fight's and the day's */
Sim.prototype.seeSlot = function (t, L, paid) {
  t.slotSeenF = (t.slotSeenF || 0) + (paid || 0); t.slotSeenD = (t.slotSeenD || 0) + (paid || 0);
  if (L > (t.slotTopF || 0)) t.slotTopF = L;
  if (L > (t.slotTopD || 0)) t.slotTopD = L;
};
/* the slot levels t still holds as u's side reckons it in learn or blind (mode m): a creature seen to cast a levelled spell is taken for a full caster
   who can cast the highest level seen (w.heldPrior[L − 1], its slot levels when that level first comes), less the slot levels seen spent, never below 0.
   Learn remembers the day (a creature that stays from fight to fight: the party); blind this fight only. Nothing seen: 0 */
Sim.prototype.kSlotsHeld = function (u, t, m) {
  const day = m === 'learn', top = day ? t.slotTopD || 0 : t.slotTopF || 0;
  if (!top) return 0;
  const P = u.v2P.w.heldPrior, prior = P[Math.min(P.length, top) - 1] || 0;
  return Math.max(0, prior - (day ? t.slotSeenD || 0 : t.slotSeenF || 0));
};
Sim.prototype.kAc = function (u, t) {
  const m = this.kOf(u, t); if (!m) return this.ac(t);
  const vis = this.sumBuff(t, 'ac', false);
  if (m === 'blind') return 14 + vis;
  const k = this.kind(u.team, t), pr = this.threatOn(u.team) && AI_BASE.threat.useAc ? this.threat(u.team, t).thAc : 14;
  let e = pr;
  if (k.acLo > -Infinity && k.acHi < Infinity) e = (k.acLo + k.acHi) / 2;
  else if (k.acLo > -Infinity) e = Math.max(pr, k.acLo + 0.5);
  else if (k.acHi < Infinity) e = Math.min(pr, k.acHi - 0.5);
  return e + vis;
};
/* the auras (C2, nearSave) u's side knows hold over t's saves as things stand: { bonus, adv, dis }, or null. Only traits whose conditions are
   about where the creatures stand and how the holder is (AURA_IF) are read, so nothing here needs the save's source */
const AURA_IF = { within: 1, ally: 1, foe: 1, canAct: 1, hpBelow: 1, flag: 1, noFlag: 1, allyWithin: 1, noAllyWithin: 1, foeWithin: 1, noFoeWithin: 1, saveIs: 1 };
Sim.prototype.kAuraSave = function (u, t, ab) {
  let r = null;
  for (const h of this.tNear.nearSave) {
    if (h.dead || !h.onBoard || h.hp <= 0) continue;
    for (const tr of this.kTraits(u, h, 'nearSave')) {
      if (!tr.if.every(c => c && Object.keys(c).every(k => AURA_IF[k])) || !this.tOnceFree(h, tr) || !this.tCond(h, tr.if, { tgt: t, ab: ab })) continue;
      for (const e of tr.do) { if (!r) r = { bonus: 0, adv: false, dis: false }; if (e.bonus) r.bonus += e.bonus; if (e.advantage) r.adv = true; if (e.disadvantage) r.dis = true; }
    }
  }
  return r;
};
Sim.prototype.kSave = function (u, t, ab) {
  const V = ((u && u.v2P) || AI_BASE).vocab, au = this.tNear && this.tNear.nearSave && V.auraSave && u ? this.kAuraSave(u, t, ab) : null;    // a known aura on its saves (C2)
  // a leader's die on its saves; a score it has watched drop, taken off a guess (the truth has it already: saveBonusFor)
  const ld = (this.leadN && u ? this.leadAvg(t, u) : 0) - (t.drained && ab && ab !== 'strdex' && this.kOf(u, t) ? this.drainMod(t, ab) : 0);
  if (au && au.bonus) return this.kSaveBase(u, t, ab) + au.bonus * V.auraSave + ld;
  return this.kSaveBase(u, t, ab) + ld;
};
/* t's ability score as u's side reckons it (docs/ai-v2.md "Lowered scores, …"): open, as it stands; otherwise 10 less what it has watched t lose. And the
   ability its attacks use: open, its best attack's; otherwise Strength for one seen only up close, Dexterity for one that shoots */
Sim.prototype.kScore = function (u, t, ab) {
  return this.kOf(u, t) ? Math.max(1, 10 - (t.drained && t.drained[ab] ? t.drained[ab].lost : 0)) : this.scoreOf(t, ab);
};
Sim.prototype.kAtkAbility = function (u, t) {
  if (this.kOf(u, t)) return this.kReach(u, t) > 10 ? 'dex' : 'str';
  let best = null, bd = 0;
  for (const a of t.actions) if (a.actionSlot === 0 && a.type === 'atk' && !a.useSaves) { const d = avgDice(a.dpr) * (a.targets || 1); if (d > bd) { bd = d; best = a; } }
  return best ? this.atkAbility(t, best) : '';
};
/* t's better Strength-or-Dexterity save as u's side knows it (a grapple, a shove, a statblock grab): learnSave files those rolls under
   'strdex', which the 'str' and 'dex' estimates count only a little, so read all three (open mode: they agree) */
Sim.prototype.kSaveStrDex = function (u, t) {
  return Math.max(this.kSave(u, t, 'str'), this.kSave(u, t, 'dex'), this.kSave(u, t, 'strdex'));
};
Sim.prototype.kSaveBase = function (u, t, ab) {
  const m = this.kOf(u, t); if (!m) return this.saveBonusFor(t, ab);
  if (m === 'blind') return 2;
  const T = AI_BASE.threat, th = this.threatOn(u.team) && T.useSave, k = th ? this.threat(u.team, t) : this.kind(u.team, t), key = ab || 'any';
  if (k.saveEst[key] !== undefined) return k.saveEst[key];
  // the prior: +2, or with the threat estimate that ability's column at the kind's score (a save with no ability: the all-saves column)
  const pr = th ? 2 + T.saveShare * (threatAt(T.table[0][key] !== undefined ? key : 'save', k.th) - 2) : 2;
  // most likely bonus given the saves seen (this ability counts fully, the others a little), pulled toward the prior
  const obs = [];
  for (const kk in k.saves) for (const o of k.saves[kk]) obs.push([o[0], o[1], kk === key ? 1 : 0.3]);
  let best = 2, bestL = -Infinity;
  for (let b = -2; b <= 14; b++) {
    let L = -((b - pr) * (b - pr)) / 18;
    for (const o of obs) { const p = Math.min(0.95, Math.max(0.05, (21 + b - o[0]) / 20)); L += o[2] * Math.log(o[1] ? p : 1 - p); }
    if (L > bestL) { bestL = L; best = b; }
  }
  k.saveEst[key] = best;
  return best;
};
/* immunities a table knows from the name alone (the user's decision: obvious ones only). Learn on v2 reads them until it has seen what the kind takes */
const NAME_PRIORS = [
  [/\b(red|gold|brass)\b.*\b(dragon|wyrmling)\b/i, ['fire']],
  [/\b(white|silver)\b.*\b(dragon|wyrmling)\b/i, ['cold']],
  [/\b(blue|bronze)\b.*\b(dragon|wyrmling)\b/i, ['lightning']],
  [/\b(black|copper)\b.*\b(dragon|wyrmling)\b/i, ['acid']],
  [/\bgreen\b.*\b(dragon|wyrmling)\b/i, ['poison']],
  [/\bfire (giant|elemental)\b|\b(magma|fire) mephit\b|\bhell hound\b|\bsalamander\b/i, ['fire']],
  [/\bfrost giant\b|\bice mephit\b/i, ['cold']],
  [/\bstorm giant\b/i, ['lightning', 'thunder']],
];
function namePrior(name) {
  const immune = [];
  for (const [re, types] of NAME_PRIORS) if (re.test(name || '')) for (const x of types) if (immune.indexOf(x) < 0) immune.push(x);
  return immune.length ? { resist: [], immune, vulnerable: [] } : null;
}
Sim.prototype.kMult = function (u, a, t) {
  const m = this.kOf(u, t); if (!m) return damageMultFor(a, t);
  if (m === 'blind') return 1;
  const k = this.kind(u.team, t);
  if (k.mods) return damageMultFor(a, { dmgMods: k.mods, buffs: [] });
  const named = this.keen(u.team) ? namePrior((t.tpl && t.tpl.name) || t.name) : null;
  return named ? damageMultFor(a, { dmgMods: named, buffs: [] }) : 1;
};
/* the attack rolls t makes with its action (what Slow takes from it; docs/ai-v2.md "Scan findings 7, 9 and 10"): open, its best attack action's
   swings; learn, the most it was seen making in one turn, once it has been seen attacking; otherwise (blind, unseen) the prior spell.slowSwings */
Sim.prototype.kSwings = function (u, t) {
  const m = this.kOf(u, t);
  if (!m) {
    let best = null;
    for (const a of t.actions) if (a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && this.usable(t, a)) {
      const d = avgDice((a.ext && a.ext.wtDpr) || a.dpr) * (a.targets || 1);
      if (!best || d > best.d) best = { d, n: a.targets || 1 };
    }
    return best ? best.n : 1;
  }
  const k = m === 'learn' && this.mem[u.team] ? this.mem[u.team].get(t.tplId) : null;
  return k && k.swings > 0 ? Math.max(1, k.multi) : (u.v2P || AI_BASE).spell.slowSwings;
};
Sim.prototype.kHeals = function (u, t) {
  const m = this.kOf(u, t); if (!m) return t.actions.some(o => o.type === 'heal' && o.target !== 'self');
  return !!t.seenHeal || (m === 'learn' && this.kind(u.team, t).heals);
};
/* area attacks u's side knows t has: [{ shape, size, range, dmg }] */
Sim.prototype.kAreas = function (u, t) {
  const m = this.kOf(u, t);
  if (!m) return t.actions.filter(a => (a.type === 'atk' || a.type === 'debuff') && a.actionSlot === 0 && (areaSpec(a) || ((a.useSaves || a.type === 'debuff') && (a.targets || 1) > 1)) && this.usable(t, a))
    .map(a => { const sp = areaSpec(a) || { shape: 'sphere', size: 10 }; return { id: a.id, shape: sp.shape, size: sp.size, range: Math.max(5, a._range || 5), dmg: a.type === 'atk' ? avgDice((a.ext && a.ext.wtDpr) || a.dpr) : 8 }; });
  const seen = t.seenAreas || [];
  return m === 'learn' ? seen.concat(this.kind(u.team, t).areas.filter(x => !seen.some(y => y.id === x.id))) : seen;
};
/* the chance a recharge action comes back at the start of its user's turn, from the rules (Recharge 5-6: 1/3), as `turn` rolls it */
const rechargeChance = a => Math.max(1, Math.round(6 / Math.max(1, (a.freq && a.freq.cooldownRounds) || 2))) / 6;
/* area attacks u's side knows t has, each with the chance it is ready on t's next turn (docs/ai-v2.md, breath spacing; AI v2):
   [{ id, shape, size, range, dmg, width, placed, ready }]. Open: the real state (ready 1; a spent recharge its recharge chance; a spent
   limited one 0). Learn and blind: what kAreas knows, ready until it is seen used this fight, then (a recharge) its recharge chance */
Sim.prototype.kAreasNext = function (u, t) {
  const m = this.kOf(u, t);
  const geo = a => { const sp = a && areaSpec(a); return sp ? { width: sp.width || 5, placed: !!sp.placed } : { width: 5, placed: false }; };
  if (!m) {
    const out = [];
    for (const a of t.actions) {
      if (!((a.type === 'atk' || a.type === 'debuff') && a.actionSlot === 0 && (areaSpec(a) || ((a.useSaves || a.type === 'debuff') && (a.targets || 1) > 1)))) continue;
      const ok = this.usable(t, a), ready = freqKind(a.freq) === 'recharge' ? (ok ? 1 : rechargeChance(a)) : ok ? 1 : 0;
      if (!ready) continue;
      const sp = areaSpec(a) || { shape: 'sphere', size: 10 };
      out.push(Object.assign({ id: a.id, shape: sp.shape, size: sp.size, range: Math.max(5, a._range || 5), dmg: a.type === 'atk' ? avgDice((a.ext && a.ext.wtDpr) || a.dpr) : 8, ready }, geo(a)));
    }
    return out;
  }
  const known = this.kAreas(u, t);
  if (!known.length && m === 'learn' && t.isPC) return this.kAreaPrior(u, t);
  return known.map(x => {
    const a = t.actions.find(o => o.id === x.id), used = !!(t.areaUsed && t.areaUsed[x.id]);
    return Object.assign({}, x, geo(a), { ready: used && a && freqKind(a.freq) === 'recharge' ? rechargeChance(a) : 1 });
  });
};
/* a party member that has shown no area attack, read in learn (docs/ai-v2.md "Smarter monsters in learn", step 2): the roster's share that carry one
   (AI_BASE.threat.pcArea), × fade for each turn it touched u's side without one (this fight and its kind's day), × the reader's w.areaPrior */
const NO_AREAS = [];
Sim.prototype.kAreaPrior = function (u, t) {
  const A = AI_BASE.threat.pcArea, wt = (u.v2P || AI_BASE).w.areaPrior || 0;
  if (!A || !wt) return NO_AREAS;
  const turns = (t.hostTurns || 0) + (this.kind(u.team, t).hostTurns || 0);
  return [{ id: '__pcArea', prior: true, shape: A.shape, size: A.size, range: A.range, dmg: A.dmg, width: 5, placed: false, ready: A.share * Math.pow(A.fade, turns) * wt }];
};
Sim.prototype.kCaster = function (u, t) {
  const m = this.kOf(u, t); if (!m) return !!t.hasSpells;
  return !!t.seenCaster || (m === 'learn' && this.kind(u.team, t).caster);
};
/* the damage types that stop t's Regeneration, as u's side knows them (docs/ai-v2.md "Redirect Attack, hydra heads, troll limbs"): its own side and open mode
   read them; learn and blind once the trait has been seen not to work (regenKnown: this fight, or a learning side's memory of the kind); else null */
Sim.prototype.kRegenStop = function (u, t) {
  if (!t.regenStop || !t.regenStop.length) return null;
  if (!this.kOf(u, t) || t.regenSeen || (this.learning(u.team) && this.kind(u.team, t).regenStop)) return t.regenStop;
  return null;
};
/* does u's side know t gets back up at 0 HP (ext.regen.hold)? open (and its own side) reads it; learn and blind once one has been seen to fall (regenFall) */
Sim.prototype.kRegenHold = function (u, t) {
  if (!t.regenHold) return false;
  return !this.kOf(u, t) || !!t.regenFallSeen || !!(this.learning(u.team) && this.kind(u.team, t).regenHold);
};
/* the chance t's attack rolls hit a creature of `vs` (its side's average AC as t's side sees it), as u's side reckons it: its own side and open mode read
   t's best attack roll; learn and blind assume rolls.foeHit (docs/ai-v2.md "Sevrin Vauquelin") */
Sim.prototype.kHitP = function (u, t, vs) {
  if (this.kOf(u, t)) return ((u.v2P || AI_BASE).rolls).foeHit;
  let bonus = null;
  for (const a of t.actions) if (a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && !(a.ext && (a.ext.darts || a.ext.arcOf))) { const b =Number(avgDice(a.toHit)) + this.sumBuff(t, 'toHit', false); if (bonus === null || b > bonus) bonus = b; }
  if (bonus === null || !vs.length) return 0;
  const ac = vs.reduce((s, o) => s + (o.team === u.team && t.team !== u.team ? this.ac(o) : this.kAc(u, o)), 0) / vs.length;
  return Math.min(0.95, Math.max(0.05, (21 + bonus - ac) / 20));
};
/* the save DC t's save effects force, as u's side reckons it: its own side and open mode read the highest; learn and blind: unknown (0) */
Sim.prototype.kDc = function (u, t) {
  if (this.kOf(u, t)) return 0;
  let dc = 0;
  for (const a of t.actions) { const d = a.useSaves ? Number(avgDice(a.toHit)) : a.type === 'debuff' ? Number(avgDice(a.saveDC)) : 0; if (d < 99 && d > dc) dc = d; }
  return dc;
};
/* Legendary Resistance uses t has left, as u's side reckons it. Open: the real count. Blind and learn: none until one is
   seen (a use is a public event), then the usual 3 less the uses seen (learn: or the most seen on that kind today). No
   guess from size: plenty of Huge creatures (Hill Giants) have none, and assuming three made the party shy away from
   control that works. */
Sim.prototype.kLegRes = function (u, t) {
  const m = this.kOf(u, t); if (!m) return t.legResMax ? (t.uses.get('__legres') || 0) : 0;
  const k = m === 'learn' ? this.kind(u.team, t) : null, known = k ? (k.legRes || 0) : 0, seen = t.legSeen || 0;
  return seen || known ? Math.max(0, Math.max(3, known) - seen) : 0;
};
/* does t shrug off condition `cond`? Open: the sheet. Blind: no idea. Learn: once seen ("is immune to being…") */
Sim.prototype.kImmune = function (u, t, cond) {
  const m = this.kOf(u, t), c = String(cond || '').toLowerCase();
  if (!c) return false;
  if (!m) return !!(t.condImmune && t.condImmune.indexOf(c) >= 0);
  return m === 'learn' && !!(t.seenImmune && t.seenImmune.indexOf(c) >= 0);
};
/* Limited Magic Immunity: the highest spell level u's side knows does nothing to t, -1 none. Open: the sheet; learn and blind: what they have seen it
   shrug off (wardShrug). docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership" */
Sim.prototype.kSpellWard = function (u, t) {
  if (!t.spellWard) return -1;
  return !this.kOf(u, t) ? t.spellWard.level : t.wardSeen === undefined ? -1 : t.wardSeen;
};
/* does u's side know that t can't be turned (turnWardOn)? Open: the rule; else once seen */
Sim.prototype.kTurnImmune = function (u, t) {
  return !!this.turnN && (!this.kOf(u, t) || !!t.turnSeen) && this.turnWardOn(t) === 'immune';
};
/* t's custom mechanics (ext.traits, compiled: t.traits[when]) that u's side knows (docs/ai-v2.md "The v2 custom mechanics in the scoring"):
   its own side and open mode, all of them; blind, the ones it has seen fire this fight (t.tSeen); learn, those and the ones seen on its kind
   earlier today (kind().traits). A list of compiled traits (each with its idx), empty when none is known. */
const NO_TRAITS = [];
Sim.prototype.kTraits = function (u, t, when) {
  const list = t.traits && t.traits[when];
  if (!list) return NO_TRAITS;
  const m = this.kOf(u, t);
  if (!m) return list;
  const seen = t.tSeen, k = m === 'learn' ? this.kind(u.team, t).traits : null;
  if (!seen && !k) return NO_TRAITS;
  return list.filter(x => (seen && seen[x.idx]) || (k && k[x.idx]));
};
/* absorption (C7) as u's side knows it: what t's beforeDamaged traits do to one instance of u's action a, { share: of the damage
   (after `reduce`) that heals t instead, reduce: taken off first }, or null. Conditions are read as things stand (the attacker is u). */
Sim.prototype.kAbsorb = function (u, a, t) {
  const list = this.kTraits(u, t, 'beforeDamaged');
  if (!list.length) return null;
  const ty = String((a.ext && a.ext.damageType) || '').toLowerCase(), sc = { src: u, a, attack: a.type === 'atk' && !a.useSaves, dtype: ty };
  let share = 0, reduce = 0, gain = 0;            // share: what is taken off the damage; gain: what comes back to it
  for (const tr of list) {
    if (!this.tOnceFree(t, tr) || (tr.reaction && !t.reaction) || !this.tCond(t, tr.if, sc)) continue;
    const dt = tr.if.find(c => c && c.dmgType);
    for (const e of tr.do) { if (e.absorb) { const s = dt ? tTypeShare(ty, dt.dmgType) : 1; if (!e.absorb.hurts) share = Math.max(share, s); gain = Math.max(gain, s * (e.absorb.share || 1)); } if (e.reduce) reduce += e.reduce; }
  }
  return share > 0 || reduce > 0 || gain > 0 ? { share, reduce, gain } : null;
};
/* a phase (C1) as u's side knows it: the hit points t gets back when it drops to 0 (an afterDamaged trait on hpBelow 0 that heals it and has
   not been used), 0 when it knows of none */
Sim.prototype.kRevive = function (u, t) {
  let hp = 0;
  for (const tr of this.kTraits(u, t, 'afterDamaged')) {
    if (!tr.if.some(c => c && c.hpBelow === 0) || !this.tOnceFree(t, tr)) continue;
    for (const e of tr.do) if (e.heal && (e.heal.to || 'self') === 'self') hp = Math.max(hp, e.heal.pct !== undefined ? t.maxHp * e.heal.pct / 100 : avgDice(e.heal.n));
  }
  return Math.min(hp, t.maxHp);
};
/* trait t of u fired: unless all it did was a bare +N to a roll (which nobody at the table sees), the other side has seen it, for the fight
   (blind) and for that kind of creature for the day (learn) */
const T_QUIET = { bonus: 1 };
Sim.prototype.learnTrait = function (u, t) {
  if (!t.do.some(e => Object.keys(e).some(k => !T_QUIET[k]))) return;
  (u.tSeen = u.tSeen || {})[t.idx] = true;
  const team = otherTeam(u.team);
  if (this.learning(team)) { const k = this.kind(team, u); (k.traits = k.traits || {})[t.idx] = true; }
};
/* can t teleport (a grapple holds it only until it does; Phase 11)? its own side and open mode read its kit; learn once it has been seen
   teleporting (hopTo); blind never knows */
Sim.prototype.kTeleport = function (u, t) {
  const m = this.kOf(u, t);
  if (!m) return t.actions.some(a => a.ext && a.ext.teleport && !a.ext.walk && this.usable(t, a));     // a legendary walk is no teleport
  return m === 'learn' && !!this.kind(u.team, t).teleport;
};
/* does t go under the ground to get away (docs/ai-v2.md "Answers to a burrower"): a way it plays, not a number on its statblock, so every mode
   reads it from what was seen: t going under or coming up this fight, or for learn an earlier one of its kind (a Burrow Speed alone, as on a
   dragon that would rather fly, is not enough) */
Sim.prototype.kBurrow = function (u, t) {
  if (!t.burrow) return false;
  return !!t.digSeen || (this.kOf(u, t) === 'learn' && !!this.kind(u.team, t).burrow);
};
/* does t set creatures alight (Burning; docs/ai-v2.md "Burning and jumps"): open reads its actions; otherwise seen this fight, or for learn an
   earlier one of its kind */
Sim.prototype.kAlights = function (u, t) {
  if (!this.kOf(u, t)) return t.actions.some(a => a.ext && (a.ext.burns || (a.ext.onHit && a.ext.onHit.burning)) && this.usable(t, a));
  return !!t.alightSeen || (this.kOf(u, t) === 'learn' && !!this.kind(u.team, t).alight);
};
/* a rule of t's its foes can't read off it until it goes off (docs/ai-v2.md "The last of the SRD": Water Susceptibility, Reflective Carapace): its own
   side and open mode know it, learn and blind once it has been seen this fight (showRule) */
Sim.prototype.kShown = function (u, t, key) { return !this.kOf(u, t) || !!(t.shown && t.shown[key]); };
Sim.prototype.showRule = function (t, key) { (t.shown = t.shown || {})[key] = true; };
Sim.prototype.kReach = function (u, t) {
  const m = this.kOf(u, t); if (!m) return null;
  return Math.max(5, t.seenRange || 0, m === 'learn' ? this.kind(u.team, t).range : 0);
};
/* the reach of what t was seen to use within its normal range (a bow's or a thrown weapon's first number; long range: docs/ai-v2.md
   "Long range and the next turn's attack"); null when u sees the truth */
Sim.prototype.kNear = function (u, t) {
  const m = this.kOf(u, t); if (!m) return null;
  return Math.max(5, t.seenNear || 0, m === 'learn' ? this.kind(u.team, t).near || 0 : 0);
};
/* fights still to come today, as u's side reckons it. Open and learn: the real count (learn knows the day's length).
   opts.expectFights (the day's length the party expects, all fights counted) overrides learn and blind; blind otherwise
   assumes BLIND_FIGHTS. Before fight 1 (fightNo unset: the morning) it is the whole day. */
const BLIND_FIGHTS = 2;
Sim.prototype.leftFor = function (u) {
  const m = this.kMode(u.team), N = this.expectFights || (m === 'blind' ? BLIND_FIGHTS : 0);
  if (m === 'open' || !N) return this.encountersLeft || 0;
  return this.fightNo === undefined ? N : Math.max(0, N - 1 - this.fightNo);
};

/* o's senses as u's side knows them (docs/ai-v2.md "Phase 10"): its own side and open mode the real ones; a foe in learn once it has attacked
   this fight (u.sensesSeen, set in learnAction); otherwise the prior (AI_BASE.light: darkvision for a monster, nothing for a PC) */
Sim.prototype.kSensesOf = function (u, o) {
  const m = this.kOf(u, o);
  if (!m || (m === 'learn' && o.sensesSeen)) return o.senses;
  const L = (u.v2P || AI_BASE).light;
  return { dark: o.isPC ? L.priorPC : L.priorMon, blind: 0, tremor: 0, truth: 0, devil: 0 };
};
/* can o see t, as u's side reckons it (o's senses through kSensesOf; light, zones, conditions and positions are what anyone sees) */
Sim.prototype.kSees = function (u, o, t) {
  if (!this.sightOn()) return true;
  const S = this.kSensesOf(u, o);
  if (S === o.senses) return this.sees(o, t);
  const keep = o.senses; o.senses = S;
  try { return this.sees(o, t); } finally { o.senses = keep; }
};
/* would o see u if u stood on (x, y) (side n)? o's senses as u's side knows them; u's own invisibility counts */
Sim.prototype.kSeesAt = function (u, o, x, y, n) {
  if (!this.sightOn()) return true;
  const S = this.kSensesOf(u, o), keep = o.senses;
  o.senses = S;
  try { return !this.invisibleTo(o, u) && this.seesAt(o, x, y, n || 1, 0); } finally { o.senses = keep; }
};
/* mod (optional): { adv, dis, bonus, seen } on top, from the custom mechanics (seen: adv/dis already carry the sight, Phase 10) where it would stand (v2RollAt: an aura, a distance condition) */
Sim.prototype.hitChance = function (u, t, a, mod) {
  if (a.ext && (a.ext.darts || a.ext.arcOf)) return 1;       // Magic Missile's darts and Witch Bolt's follow-up don't roll to hit
  // mod.at: the same roll with u standing on that square (Prone's 5 ft and cover read from there; docs/ai-v2.md "Movement review" 1)
  if (mod && mod.at) {
    const ox = u.x, oy = u.y, m2 = Object.assign({}, mod, { at: null });
    u.x = mod.at.x; u.y = mod.at.y;
    try { return this.hitChance(u, t, a, m2); } finally { u.x = ox; u.y = oy; }
  }
  const tc = this.conds(t), atc = this.conds(u);
  const sightR = this.sightOn();        // unseen attackers and targets (docs/ai-v2.md "Phase 10"): sight, as u's side knows the senses (kSees)
  if (sightR) { atc.delete('Blinded'); atc.delete('Invisible'); tc.delete('Invisible'); tc.delete('Blinded'); }
  else if (u.blindsight) { atc.delete('Blinded'); tc.delete('Invisible'); }
  if (atc.has('Frightened') && !this.fearSeen(u)) atc.delete('Frightened');
  const close = this.dist(u, t) <= 5;
  // Phase 11: Grappled gives Disadvantage against anyone but the grappler; ext.advGrappled; a Help mark (docs/ai-v2.md)
  const sqA = mod && mod.sq !== undefined ? !!mod.sq : !!u.sqN;       // squeezing through a gap (docs/ai-v2.md "Squeezing"): mod.sq says it for a planned square
  const adv = ADV_TARGET.some(x => tc.has(x)) || ADV_SELF.some(x => atc.has(x)) || !!this.featureAdv(u, t, a) || !!t.sqN || (tc.has('Prone') && close) || !!(mod && mod.adv) || (sightR && !(mod && mod.seen) && !this.kSees(u, t, u)) ||
    (t.grappledBy === u.uid && !!(a.ext && a.ext.advGrappled)) || (!!t.helped && this.helpOn(t, u)) || (u.attachedTo === t.uid && !!(u.attach && u.attach.adv));
  const dis = DIS_TARGET.some(x => tc.has(x)) || DIS_SELF.some(x => atc.has(x)) || sqA || (tc.has('Prone') && !close) || !!(mod && mod.dis) || (sightR && !(mod && mod.seen) && !this.kSees(u, u, t)) || (u.sunSens && this.lightOn(u.x, u.y, u.n) >= u.sunSens) ||
    (!!u.grappledBy && u.grappledBy !== t.uid) || this.longDis(u, t, a, mod) || (!!t.spellWard && t.spellWard.atkDis && spellAttack(a) && this.kSpellWard(u, t) >= 0);
  let p = Math.min(0.95, Math.max(0.05, (21 + avgDice(a.toHit) + this.sumBuff(u, 'toHit', false) + (this.leadN ? this.leadAvg(u, u) : 0) + (mod ? mod.bonus || 0 : 0) - this.exhPen(u) - (u.gear ? this.gearPen(u, a) : 0) - (u.drained ? this.drainAtk(u, a) : 0) + (u.nextHit ? this.nextHitAvg(u, t) / Math.max(1, a.targets || 1) : 0) - this.kAc(u, t) - (a.ext && a.ext._tNoCover ? 0 : this.coverAC(u, t, a))) / 20));   // _tNoCover: a planning copy whose trait ignores cover (v2TraitCopy)
  if (adv && !dis) p = 1 - Math.pow(1 - p, u.elvenAccuracy ? 3 : 2);
  else if (dis && !adv) p = p * p;
  return p;
};
/* long range in an estimate (docs/ai-v2.md "Long range and the next turn's attack"): does a's roll on t have long range's Disadvantage? mod.far says it
   (true / false) when given; else none while the AI reads its options at the normal range (this._nearRead: the v2 turn and its aims price the band of
   the square as a ratio of the whole option, like sight and cover), else the distance from where u stands (mod.at has put it there);
   u.farShot (Sharpshooter) never has it */
Sim.prototype.longDis = function (u, t, a, mod) {
  if (!a._near || u.farShot || (a.ext && a.ext._tNoLong)) return false;
  if (mod && mod.far !== undefined) return !!mod.far;
  return !this._nearRead && this.dist(u, t) > a._near;
};
/* fn() with every long-range attack read at its normal range (longDis) */
Sim.prototype.nearRead = function (fn) {
  const keep = this._nearRead;
  this._nearRead = true;
  try { return fn(); } finally { this._nearRead = keep; }
};
/* the share of a's worth on t that is left at long range, from where u stands: its hit chance past the normal range over within it (1: in its normal range, no long range) */
Sim.prototype.farMul = function (u, t, a) {
  if (!a._near || u.farShot || (a.ext && a.ext._tNoLong) || this.dist(u, t) <= a._near) return 1;
  return this.hitChance(u, t, a, { far: true }) / Math.max(0.0025, this.hitChance(u, t, a, { far: false }));
};
/* out (optional): out.feed is set to the hit points t is expected to regain from it (a known absorption, C7: docs/ai-v2.md "The v2 custom
   mechanics in the scoring"); the damage returned leaves out what is absorbed */
/* "plus 2 (1d4) damage if the attack roll had Advantage", "or 12 (2d8 + 3) damage if the target is Grappled by the mimic" (ext.condDmg: [{ when, dice, types }],
   what the hit adds then; docs/ai-v2.md "Fanmade statblocks, round 2"): the extras that count for this hit. adv: the roll had Advantage, or for an estimate
   what the creature can count on (featureAdv, as Sneak Attack reads it). All of it is seen at the table */
Sim.prototype.condDmgOn = function (u, t, list, adv) {
  return list.filter(c => c.when === 'adv' ? adv : c.when === 'held' ? t.grappledBy === u.uid : c.when === 'prone' ? this.has(t, ['Prone']) : c.when === 'bloodied' ? t.hp * 2 <= t.maxHp
    : c.when === 'type' ? c.types.indexOf(String(t.isPC ? 'humanoid' : (t.tpl && t.tpl.type) || '').toLowerCase()) >= 0 : false);
};
Sim.prototype.expected = function (u, a, t, out) {
  const sab = a.ext && a.ext.saveAbility;
  const saveP = dc => this.kAdv(u, t, a, Math.min(1, Math.max(0, (21 + this.kSave(u, t, sab) - dc) / 20)));
  if (t.spellWard && this.kWarded(u, a, t)) return 0;              // Limited Magic Immunity its side knows of
  if (a.type === 'atk') {
    if (a.ext && a.ext.arcOf) return avgDice(a.dpr) * this.multBuff(u, 'damageMultiplier') * this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t);      // automatic: nothing rolls
    if (a.ext && a.ext.darts && this.shieldUp(t)) return 0;      // Shield: no damage from Magic Missile (docs/ai-v2.md "Phase 8", 4)
    // a known Reflective Carapace: the spell does nothing to it on any roll (srd.reflect; docs/ai-v2.md "The last of the SRD", 2)
    if (t.reflect && t.team !== u.team && this.reflectable(u, a, t) && this.kShown(u, t, 'reflect')) {
      const k = 1 - ((u.v2P || AI_BASE).srd.reflect || 0);
      if (k <= 0) return 0;
      const rf = t.reflect; t.reflect = null;
      try { return k * this.expected(u, a, t, out); } finally { t.reflect = rf; }
    }
    const sneakAvg = u.sneak && a.ext && a.ext.sneak && u.saSeq !== this.turnSeq ? avgDice(sneakLess(u.sneak.dice, a.ext.sneakLess)) * (this.featureAdv(u, t) || this.alliesOf(u).some(o => o !== u && o.onBoard && this.alive(o) && this.dist(o, t) <= 5) ? 0.95 : 0.35) : 0;
    const raw = (avgDiceFx((a.ext && a.ext.bloodied && u.hp <= u.maxHp / 2) ? a.ext.bloodied.dpr : (a.ext && a.ext.dprIfHurt && t.hp < t.maxHp) ? a.ext.dprIfHurt : (a.ext && a.ext.wtDpr) || a.dpr, a.ext && a.ext.dieFx) + sneakAvg / Math.max(1, a.targets || 1) + (a.ext && a.ext.nearBonus && this.dist(u, t) <= a.ext.nearBonus.within ? avgDice(a.ext.nearBonus.dice) : 0) + (a.ext && a.ext.darts ? 0 : this.sumBuff(u, 'damage', false, t))) * this.multBuff(u, 'damageMultiplier');
    // absorption it knows of: `reduce` comes off first, then the absorbed share heals it, and only the rest meets its resistances
    const ab = t.traits && t.traits.beforeDamaged && (u.v2P || AI_BASE).vocab.absorb ? this.kAbsorb(u, a, t) : null;
    const dmg = ab ? Math.max(0, raw - ab.reduce) * (1 - ab.share) * this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t)
                   : Math.max(0, raw * this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t));
    const feed = ab ? Math.max(0, raw - ab.reduce) * ab.gain : 0;
    const thru = areaSpec(a) ? 1 : this.throughChance(u, t);
    if (a.useSaves) { const ps = a.ext && a.ext.noSave ? 0 : saveP(avgDice(a.toHit)), land = a.ext && a.ext.saveFull ? 1 : (1 - ps) + (a.halfOnSave ? ps / 2 : 0); if (out) out.feed = thru * feed * land; return thru * dmg * land; }
    const hp = this.hitChance(u, t, a), nSw = a.targets || 1;
    if (out) out.feed = thru * feed * hp * nSw;
    let ft = 0;
    // a slayer weapon's extra dice against its kind (the creature's type is on its statblock, not a hidden number), and Giant Slayer's Prone as the share of a Prone foe's worth it holds: left out
    if (a.ext && a.ext.slay && !t.isPC && a.ext.slay.types.indexOf(String((t.tpl && t.tpl.type) || '').toLowerCase()) >= 0)
      ft += avgDice(a.ext.slay.dice) * hp * nSw * this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t) * (this.multBuff(u, 'damageMultiplier') || 1);
    // extra dice on a condition (condDmgOn), each part of a mixed routine over its own swings
    if (a.ext && (a.ext.condDmg || a.ext.swingFx)) for (const p of a.ext.swingFx || [{ n: nSw, ext: a.ext }]) {
      if (!p.ext || !p.ext.condDmg) continue;
      const on = this.condDmgOn(u, t, p.ext.condDmg, this.featureAdv(u, t));
      if (on.length) ft += on.reduce((s, c) => s + avgDice(c.dice), 0) * hp * (p.n || 1) * this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t) * (this.multBuff(u, 'damageMultiplier') || 1);
    }
    // Tight Grouping / Follow Through: once a turn, the extra dice on the second hit on one target; the chance two of this routine's swings land
    if (u.followThrough && nSw >= 2 && AI_BASE.follow.weight && !(u.ftHits && u.ftHits.seq === this.turnSeq && u.ftHits.used)) {
      const two = 1 - Math.pow(1 - hp, nSw) - nSw * hp * Math.pow(1 - hp, nSw - 1);
      ft = avgDice(u.followThrough.dice) * Math.max(0, two) * AI_BASE.follow.weight;
    }
    if (u.frenzy && u.frenzySeq !== this.turnSeq && (a._range || 5) <= 10 && !a._spell && rageBonus(u) > 0) ft += avgDice(rageBonus(u) + 'd6') * (1 - Math.pow(1 - hp, nSw)) * this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t);     // Frenzy
    // weapon masteries (docs/ai-v2.md "Phase 8", 2): Nick's extra swing, Graze on a miss, Cleave's second attack (no modifier on the damage)
    const Wm = AI_BASE.mastery, mx = a.ext;
    if (mx && (mx.nick || (mx.onHit && (mx.onHit.graze || mx.onHit.cleave)))) {
      const mult = this.multBuff(t, 'damageTakenMultiplier') * this.kMult(u, a, t);
      if (mx.nick && u.nickSeq !== this.turnSeq) ft += Wm.nick * avgDice(mx.nick.dpr) * mult * this.hitChance(u, t, Object.assign({}, a, { toHit: mx.nick.toHit }));
      if (mx.onHit && mx.onHit.graze) ft += Wm.graze * mx.onHit.graze * mult * (1 - hp) * nSw;
      if (mx.onHit && mx.onHit.cleave && u.cleaveSeq !== this.turnSeq && (a._range || 5) <= 10 && this.enemiesOf(u).some(e => e !== t && e.onBoard && this.alive(e) && this.dist(e, t) <= 5 && !this.charmedBy(u, e)))
        ft += Wm.cleave * (1 - Math.pow(1 - hp, nSw)) * avgDice(diceOnly(a.ext.wtDpr || a.dpr)) * mult * hp;
    }
    // the rest of the 2024 spells: Acid Arrow's splash on a miss and later acid, Ice Knife's burst on the target
    if (mx && (mx.missHalf || mx.later || mx.burst)) {
      const k = (u.v2P || AI_BASE).spell.extra * this.kMult(u, a, t);
      if (mx.missHalf) ft += (1 - hp) * dmg / 2 * (u.v2P || AI_BASE).spell.extra;
      if (mx.later) ft += hp * avgDice(mx.later.dice) * k;
      // (a burst that leaves the target out, "except the initial target": what it does to the creatures round it, ours counting against it)
      // (burst.hit: only when it hits; burst.from 'self': round the attacker, the target one of them)
      const bs = mx.burst && mx.burst.from === 'self';
      if (mx.burst && (!mx.burst.self || bs) && !a._spell) for (const o of this.units) {
        if ((o === t && !bs) || o === u || !o.onBoard || !this.alive(o) || (o !== t && this.dist(o, bs ? u : t) > mx.burst.radius)) continue;
        ft += (o.team === u.team ? -1 : 1) * (mx.burst.hit ? hp : 1) * avgDice(mx.burst.dice) * (1 - Math.min(1, Math.max(0, (21 + this.kSave(u, o, mx.burst.save) - (mx.dc || 13)) / 20))) * k;
      } else if (mx.burst) ft += avgDice(mx.burst.dice) * (1 - this.kAdv(u, t, true, Math.min(1, Math.max(0, (21 + this.kSave(u, t, mx.burst.save) - (mx.dc || 13)) / 20)))) * k;
    }
    const tx = (a.ext && (a.ext._tFirst || a.ext._tAll)) || (u.traits && u.traits.onHit) ? this.tExpected(u, a, t, dmg, hp, nSw) : null;
    if (tx) return thru * tx + (ft ? thru * ft : 0);
    // Magic Missile into a foe that can answer with Shield (known only where its kit is known: open mode): worth `w.shieldMM` of its darts, the rest of it is the Shield spent and +5 AC for our round
    // open: its kit; learn: once it has been seen casting Shield (kind(...).shield) and has its reaction; blind never learns
    const kk = a.ext && a.ext.darts ? this.kOf(u, t) : 0;
    const dartF = a.ext && a.ext.darts && (!kk ? this.shieldReady(t) : kk === 'learn' && !!t.reaction && !!this.kind(u.team, t).shield) ? AI_BASE.shieldMM : 1;
    return thru * dmg * hp * nSw * dartF + (ft ? thru * ft : 0);
  }
  if (a.type === 'debuff') {
    let v = this.effectValue(a.buff, t, true, u);
    const ex = a.ext || {};
    if (typeof ex.speedBonus === 'number' && ex.speedBonus < 0) v += this.meleeReach(t) > 0 ? this.kDpr(u, t) * (ex.speedBonus <= -30 ? 0.5 : 0.25) : 1;
    if (ex.onHit && ex.onHit.noReactions && t.reaction) v += 1.5 + (this.cancelReaction(t) || t.actions.some(o => o.actionSlot === 4 && this.usable(t, o)) ? 2 : 0);
    // the Sevrin effects (docs/ai-v2.md "Sevrin Vauquelin"): a slowed melee foe, a replaced roll, a lost concentration spell
    if (typeof ex.speedMult === 'number' || ex.rollEcho || ex.endConc) {
      const Wr = ((u && u.v2P) || AI_BASE).rolls;
      if (typeof ex.speedMult === 'number' && ex.speedMult < 1) v += this.meleeReach(t) > 0 ? this.kDpr(u, t) * (1 - ex.speedMult) * Wr.slow : 1;
      if (ex.rollEcho) v += this.echoValue(u, t) * Wr.echo;
      if (ex.endConc) v += (t.concentrating ? this.concValue(u, t) : 0) * Wr.endConc;
    }
    return (areaSpec(a) ? 1 : this.throughChance(u, t)) * (1 - saveP(avgDice(a.saveDC))) * v;
  }
  return 0;
};

/* Precedent (ext.rollEcho): what t's next attack roll being its last d20 (r0) costs its side, as u reckons it: its first swing's damage (kDpr × echoShare) ×
   (1 − s(r0) / p), s(r0) = 1 when r0 would hit (a natural 20, or r0 ≥ 21 − 20p), 0 when not; negative when r0 was a good roll. 0 with no roll yet */
Sim.prototype.echoValue = function (u, t) {
  const r0 = t.lastD20, Wr = ((u && u.v2P) || AI_BASE).rolls;
  if (r0 === undefined) return 0;
  const vs = this.enemiesOf(t).filter(o => o.onBoard && this.alive(o)), p = this.kHitP(u, t, vs);
  if (!(p > 0)) return 0;
  const s = r0 >= 20 ? 1 : r0 <= 1 ? 0 : r0 >= 21 - 20 * p ? 1 : 0;
  return this.kDpr(u, t) * Wr.echoShare * (1 - s / p);
};
/* custom mechanics in the damage estimate (docs/custom-mechanics.md (iv)): a planning copy's swings that auto-hit, crit or ignore resistance
   (ext._tFirst: the first swing, ext._tAll: every one; set by v2TraitCopy), and onHit extra dice (Sniper's Eye: once a turn = the chance any swing hits).
   dmg is one swing's average as `expected` reads it, hp its hit chance. Returns the expected damage of the nSw swings, before throughChance. */
Sim.prototype.tExpected = function (u, a, t, dmg, hp, nSw) {
  const ex = a.ext || {}, A = ex._tAll || {}, F = ex._tFirst || {};
  const f = (ex.wtDpr) || a.dpr, pd = parseDice(f), diceAvg = avgDice(f) - pd.flat;
  const km = this.kMult(u, a, t), dtm = this.multBuff(t, 'damageTakenMultiplier');
  const base = km > 0 && dtm > 0 ? dmg / (km * dtm) : 0;                         // the swing's damage before resistance
  const swing = (o) => {
    const res = o.ignoreResistance && km > 0 ? Math.max(1, km) * Math.max(1, dtm) : km * dtm;
    const pH = o.autoHit ? 1 : hp, crit = o.autoCrit ? 1 : 0;              // as `expected`: an ordinary swing counts no crits
    return pH * (base + crit * diceAvg) * res;
  };
  const allO = { autoHit: A.autoHit, autoCrit: A.autoCrit, ignoreResistance: A.ignoreResistance };
  const firstO = { autoHit: A.autoHit || F.autoHit, autoCrit: A.autoCrit || F.autoCrit, ignoreResistance: A.ignoreResistance || F.ignoreResistance };
  const plain = !(ex._tFirst || ex._tAll);
  let out = plain ? dmg * hp * nSw : swing(firstO) + Math.max(0, nSw - 1) * swing(allO);
  // onHit extra dice
  for (const tr of (u.traits && u.traits.onHit) || []) {
    const ed = tr.do.filter(e => e.extraDamage);
    if (!ed.length) continue;
    const conds = tr.if.filter(c => !('nthHit' in c) && !('ownTurn' in c) && !('hitBefore' in c));
    // a mixed routine (ext.swings): only the swings of the weapon the trait names
    if (ex.swings && !a._weapon) {
      const n = Math.min(nSw, ex.swings.reduce((s, p) => s + (this.tCond(u, conds, { a: Object.assign({}, a, { _weapon: p.name }), tgt: t }) ? p.n : 0), 0));
      if (n > 0 && this.tOnceFree(u, tr)) out += (tr.once ? 1 - Math.pow(1 - hp, n) : hp * n) * ed.reduce((s, e) => s + avgDice(e.extraDamage.dice), 0) * km * dtm;
      continue;
    }
    if (!this.tCond(u, conds, { a, tgt: t }) || !this.tOnceFree(u, tr)) continue;
    const p1 = firstO.autoHit ? 1 : hp, pAny = 1 - (1 - p1) * Math.pow(1 - hp, Math.max(0, nSw - 1));
    const add = ed.reduce((s, e) => s + avgDice(e.extraDamage.dice), 0) * km * dtm;
    // behind hitBefore (G): every hit on t after the first this turn: all of them when it has already hit t this turn, else n·p less the chance any hits
    const hb = tr.if.find(c => 'hitBefore' in c);
    if (hb) {
      const before = u.tHits && u.tHits.seq === this.turnSeq ? (u.tHits.n[t.uid] || 0) : 0, hits = p1 + hp * Math.max(0, nSw - 1);
      out += (hb.hitBefore ? (before > 0 ? hits : hits - pAny) : (before > 0 ? 0 : pAny)) * add;
      continue;
    }
    out += (tr.once ? pAny : p1 + hp * Math.max(0, nSw - 1)) * add;
  }
  return out;
};
/* How much a tactical creature wants to use action `a` on `t`, standing at (x,y) */
Sim.prototype.friendPenalty = function (u, a, friends) {
  let p = 0;
  for (const f of friends) {
    // a downed ally takes a failed death save (or dies); a standing one takes the hit and the condition
    if (f.hp <= 0) p += 40 + f.deathF * 20;
    else {
      const fo = f.traits && f.traits.beforeDamaged ? {} : null, e = this.expected(u, a, f, fo);
      p += e * (f === u ? 1.4 : 1.7) + (e >= f.hp ? 25 : 0);
      // an ally that absorbs it (C7): the HP it would get back is a heal, priced as one (v2AllyValue)
      if (fo && fo.feed > 0) { const W = (u.v2P || AI_BASE).w; p -= Math.min(fo.feed, f.maxHp - f.hp) * W.heal * (f.hp < f.maxHp / 2 ? W.healLow : 0.5) * (u.v2P || AI_BASE).vocab.absorbAlly; }
    }
  }
  return p;
};
Sim.prototype.targetValue = function (u, a, t, pool, x, y, noArea) {
  const offensive = a.type === 'atk' || a.type === 'debuff';
  let val = 0, why = '';
  if (offensive && t.hp <= 0) {
    // each hit is a failed death save; within 5 ft it's a crit, so two
    const near = this.distXY(x, y, t) <= 5;
    const hits = a.useSaves ? 1 : (a.targets || 1);
    const p = a.useSaves ? 1 : this.hitChance(u, t, a);
    const need = Math.max(1, 3 - t.deathF);
    const pKill = Math.min(1, hits * p * (near && !a.useSaves ? 2 : 1) / need);
    const healers = this.alliesOf(t).filter(o => o !== t && this.alive(o) && this.kHeals(u, o)).length;
    return { val: pKill * (10 + this.kDpr(u, t)) * (healers ? 1.4 : 0.8), why: 'execute' };
  }
  if (offensive) {
    const exp = this.expected(u, a, t);
    const tHp = this.kHp(u, t), tDpr = this.kDpr(u, t);
    val = Math.min(exp, tHp + 4) * (1 + tDpr / 20);
    if (a.type === 'atk' && exp >= tHp * 0.9) { val += 12 + tDpr * 0.5; why = 'finish'; }
    if (this.kHeals(u, t)) { val += 4; why = why || 'healer'; }
    // break its concentration: worth what the spell it's holding is doing, times the chance the hits make it drop
    if (t.concentrating && a.type === 'atk' && exp < tHp) {
      const held = this.concValue(u, t);
      if (held > 0) {
        const con = this.kOf(u, t) ? this.kSave(u, t, 'con') : (t.conSave || 0);
        const hits = a.useSaves ? 1 : (a.targets || 1), p = a.useSaves ? 1 : this.hitChance(u, t, a);
        const perHit = exp / Math.max(0.05, hits * p);
        const pf = this.concFail(u, t, Math.min(0.95, Math.max(0.05, (Math.max(10, Math.floor(perHit / 2)) - con - 1) / 20)));
        val += held * (1 - Math.pow(1 - p * pf, hits));
        why = why || 'concentration';
      }
    }
    val += (1 - this.kFrac(u, t)) * 4;
    const allyOn = this.alliesOf(u).filter(o => o !== u && this.alive(o) && o.onBoard && this.dist(o, t) <= 5).length;
    val += allyOn * 1.5;   // focus fire
    // don't wake up a creature our side has laughing (Hideous Laughter breaks on a save each time it's hurt), unless it'll drop
    if (a.type === 'atk' && exp < tHp && t.buffs.some(b => b.saveOnDamage && this.byId[b.src] && this.byId[b.src].team === u.team)) { val *= 0.25; why = why || 'leave it laughing'; }
    // protect our casters: whoever is in their face is worth more
    const menacing = this.alliesOf(u).filter(o => o !== u && this.alive(o) && o.onBoard && this.dist(o, t) <= 5 && !this.hasMelee(o)).length;
    if (menacing && this.hasMelee(u)) { val += 4 * menacing; why = why || 'guard'; }
    const fromT = x === undefined || (x === t.x && y === t.y);
    const ac = noArea ? null : this.areaCatch(a, t, fromT ? u.x : x, fromT ? u.y : y, pool.filter(o => o.hp > 0), u);
    let friendly = false;
    if (ac) {
      const extra = ac.extra;
      val += extra.reduce((sum, o) => sum + this.expected(u, a, o), 0);
      if (extra.length) why = 'cluster';
      if (ac.friends.length) { friendly = true; val -= this.friendPenalty(u, a, ac.friends); }
    }
    const top = Math.max(0, ...pool.filter(o => o.hp > 0).map(o => this.kDpr(u, o)));
    const others = pool.filter(o => o !== t && o.hp > 0).map(o => this.kDpr(u, o));
    if (!why && others.length && tDpr >= top && tDpr > 0 && Math.min(...others) < tDpr * 0.8) why = 'threat';
    if (!why && allyOn) why = 'focus';
    // leave a creature that's been talked out of the fight (Suggestion) alone, unless this kills it
    const lulled = o => o.buffs.some(b => b.endsOnDamage) && this.incap(o);
    if (lulled(t) && pool.some(o => o !== t && o.hp > 0 && !lulled(o)) && !(a.type === 'atk' && exp >= tHp * 0.9)) { val = val * 0.1 - 6 - tDpr; why = ''; }
    if (ac && a.type === 'atk') for (const o of ac.extra) if (lulled(o)) val -= 6 + this.kDpr(u, o) * 1.5;
    if (friendly && !why) why = 'cluster';
    // Fog Cloud: worth the damage it stops ranged enemies (not already in someone's face) from dealing,
    // minus the targets it takes away from our own shooters
    if (a.ext && a.ext.zone && a.ext.zone.fog && !noArea) {
      if (this.zones && this.zones.some(z => z.fog && z.src === u.uid)) return { val: -Infinity, why: '' };
      const mine = this.alliesOf(u).filter(o => o.onBoard && this.alive(o));
      const shooters = mine.filter(o => o.actions.some(q => q.type === 'atk' && q.actionSlot === 0 && (q._range || 5) > 15)).length;
      const caught = [t].concat(ac ? ac.extra : []);
      val = 0;
      for (const c of caught) {
        const engagedC = mine.some(o => this.dist(o, c) <= Math.max(5, this.meleeReach(c)));
        const kr = this.kReach(u, c);
        const rangedC = kr !== null ? kr > 15 : (this.meleeReach(c) === 0 || c.actions.some(q => q.type === 'atk' && (q._range || 5) > 15));
        val += rangedC && !engagedC ? this.kDpr(u, c) * 2.2 : -this.kDpr(u, c) * 0.2;
      }
      val -= shooters * 2 * caught.length / Math.max(1, pool.length);
      return { val, why: 'cluster' };
    }
    return { val, why, friendly };
  }
  if (a.type === 'heal') return { val: (t.hp <= 0 ? 50 : 0) + (1 - t.hp / t.maxHp) * 20, why: t.hp <= 0 ? 'revive' : '' };
  return { val: this.effectValue(a.buff, t, false, u) + (t === u ? 0.3 : 0), why: '' };
};
const AWAY_HELD = { condition: 'Incapacitated', duration: 'entire encounter' };   // a creature held away by a removal, as concValue prices it
/* what t's concentration spell is worth to t's side, as u sees it: the effects it holds on u's side and on its own,
   the zone it keeps up, the weapon it conjured */
Sim.prototype.concValue = function (u, t) {
  const id = t.concentrating;
  if (!id) return 0;
  let v = 3;
  for (const o of this.units) {
    if (!o.onBoard || o.dead) continue;
    for (const b of o.buffs) if (b.src === t.uid && b.id === id) v += o.team === u.team ? this.effectValue(b.data, o, true) : this.effectValue(b.data, o, false, u) * 0.6;
  }
  if (t.buffs.some(b => b.id === id && b.src === t.uid)) v += 5;
  if (t.arc && t.arc.id === id && this.byId[t.arc.t] && this.byId[t.arc.t].team === u.team) {      // its Witch Bolt on one of ours
    const a = t.actions.find(x => x.id === id);
    if (a) v += avgDice(a.ext.arc) * DUR_WEIGHT['entire encounter'];
  }
  if (this.awayN) for (const o of this.units) if (o.removed && o.removed.by === t.uid && o.removed.id === id && o.team === u.team) v += this.effectValue(AWAY_HELD, o, true);   // one of ours it holds away (Banishment)
  for (const z of this.zones || []) if (z.src === t.uid && z.conc) for (const o of this.alliesOf(u)) if (o.onBoard && this.alive(o) && this.coversIn(this.zoneCells(z), o)) v += 3;
  // the creatures it holds by this spell (docs/ai-v2.md "Summons and companions"): their damage as u knows it, for the rounds an 'entire encounter' effect counts
  if (this.summonN) for (const o of this.units) if (o.summon && o.summon.conc && o.summon.by === t.uid && o.summon.id === id && !o.dead && o.onBoard)
    v += this.kDpr(u, o) * DUR_WEIGHT['entire encounter'] * (u.v2P || AI_BASE).summon.concFoe;
  return v;
};
/* the value of putting buff/debuff `b` on `t` (tactical) */
const DUR_WEIGHT = { 'entire encounter': 3, 'repeat the save each round': 2, '1 round': 1, 'until next attack made': 0.6, 'until next attack taken': 0.6 };
Sim.prototype.effectValue = function (b, t, hostile, obs) {
  if (!b) return 0;
  const tDpr = obs ? this.kDpr(obs, t) : t.dpr;
  const dur = DUR_WEIGHT[b.duration] || 1;
  let v = 0;
  const c = b.condition;
  if (hostile) {
    // the target's own offence it loses, and how much easier it becomes to hit
    if (['Incapacitated', 'Paralyzed', 'Stunned', 'Unconscious', 'Petrified'].includes(c)) v += tDpr * 2 + 8;
    else if (c === 'Restrained') v += tDpr * 0.4 + 4;
    else if (c === 'Blinded') v += tDpr * 0.4 + 3;
    else if (['Frightened', 'Poisoned', 'Attacks with Disadvantage', 'Attacks and saves with Disadvantage'].includes(c)) v += tDpr * 0.3 + 1;
    else if (c === 'Is attacked with Advantage' || c === 'Attacks and is attacked with Advantage') v += 3;
    if (b.toHit !== undefined) v += Math.max(0, -avgDice(b.toHit)) * 0.05 * tDpr * 2;
    if (b.ac !== undefined) v += Math.max(0, -avgDice(b.ac)) * 1.5;
    if (typeof b.damageTakenMultiplier === 'number') v += Math.max(0, b.damageTakenMultiplier - 1) * 12;
    if (typeof b.damageMultiplier === 'number') v += Math.max(0, 1 - b.damageMultiplier) * tDpr * 1.5;
    if (b.damage !== undefined) v += Math.max(0, avgDice(b.damage));
    if (b.noSpells && (obs ? this.kCaster(obs, t) : t.hasSpells)) v += tDpr * ((obs && obs.v2P) || AI_BASE).rolls.noSpells;     // Feeblemind: a caster without its spells
    // no point spending it on something about to drop
    v *= obs ? Math.min(1, this.kHp(obs, t) / Math.max(8, this.kMax(obs, t) * 0.25)) : Math.min(1, t.hp / Math.max(8, t.maxHp * 0.25));
  } else {
    const incoming = this.enemiesOf(t).filter(e => e.onBoard && this.alive(e) && this.dist(e, t) <= Math.max(5, this.meleeReach(e)) + 5).reduce((sum, e) => sum + (obs ? this.kDpr(obs, e) : e.dpr), 0);
    if (b.toHit !== undefined) v += Math.max(0, avgDice(b.toHit)) * 0.05 * tDpr * 2;
    if (b.damage !== undefined) v += Math.max(0, avgDice(b.damage)) * 0.65 * Math.max(1, tDpr / 8);
    if (typeof b.damageMultiplier === 'number') v += Math.max(0, b.damageMultiplier - 1) * tDpr;
    if (c === 'Attacks with Advantage') v += tDpr * 0.25;
    if (b.ac !== undefined) v += Math.max(0, avgDice(b.ac)) * 0.05 * (incoming + 2) * 1.5;
    if (typeof b.damageTakenMultiplier === 'number') v += Math.max(0, 1 - b.damageTakenMultiplier) * (incoming + 2);
    if (b.damageReduction !== undefined) v += Math.max(0, avgDice(b.damageReduction)) * 0.5;
    if (c === 'Is attacked with Disadvantage' || c === 'Invisible') v += (incoming + 2) * 0.3;
    if (!v) v = 2;
  }
  return v * dur;
};
/* would this buff/debuff be wasted on `t` because the effect is already there? */
Sim.prototype.alreadyHas = function (a, t) {
  if (a.type !== 'buff' && a.type !== 'debuff') return false;
  // all it does is take away reactions, and this one has already spent its reaction
  if (a.type === 'debuff' && a.ext && a.ext.onHit && a.ext.onHit.noReactions && !(a.buff && a.buff.condition) && !t.reaction) return true;
  const d = a.buff && a.buff.duration;
  if (d !== 'entire encounter' && d !== 'repeat the save each round') return false;
  if (a.ext && a.ext.mark && this.markLoose(t, a)) return false;       // a loose mark is moved, not "had"
  const n = effectName(a.name);
  return t.buffs.some(b => b.id === a.id || effectName(b.name) === n);     // the same effect from anyone doesn't stack ("Phase 16")
};
/* heals marked "default" only make sense when someone actually needs them */
Sim.prototype.healNeeded = function (u, a, t) {
  if (a.type !== 'heal') return true;
  if (!a.tempHP && (this.noHealN || t.buffs.length || t.curse) && this.healBlocked(t)) return false;     // it can't regain any now (a rule: docs/ai-v2.md "Fanmade statblocks, round 2")
  if (a.ext && a.ext.aid) return !t.aided;
  if (a.tempHP && a.target === 'self') return !(t.temp > 0);
  if (t.hp <= 0) return true;
  if (a.condition !== 'default') return true;
  if (a.tempHP) return !t.temp;
  return t.hp < t.maxHp * 0.5;
};
/* party pacing: hold long-rest resources when the fight is in hand and more fights are coming */
Sim.prototype.fightInHand = function (u) {
  if (u.team !== 'party' || !this.leftFor(u)) return false;
  const mine = this.alliesOf(u).filter(o => this.alive(o) && o.onBoard), theirs = this.enemiesOf(u).filter(e => this.alive(e) && e.onBoard);
  const myDpr = mine.reduce((t, o) => t + o.dpr, 0) * 0.6, theirDpr = theirs.reduce((t, e) => t + this.kDpr(u, e), 0) * 0.6;
  const roundsToWin = theirs.reduce((t, e) => t + this.kHp(u, e), 0) / Math.max(1, myDpr);
  const roundsToLose = mine.reduce((t, o) => t + o.hp, 0) / Math.max(1, theirDpr);
  return roundsToLose >= roundsToWin * 3 && mine.every(o => o.hp > o.maxHp * 0.35);
};
Sim.prototype.holdsResource = function (u, a) {
  if (!(a.type === 'atk' || a.type === 'debuff')) return false;
  const k = freqKind(a.freq);
  if (k === 'at will' || k === 'recharge' || k === '1/fight') return false;
  if (u._noHold) return false;                                   // holding back would mean wasting the turn
  if (k === 'sr' && this.restBeforeNext) return false;           // it comes back before the next fight anyway
  return this.fightInHand(u);
};

Sim.prototype.hasMelee = function (u) {
  return u.actions.some(a => a.type === 'atk' && !a.useSaves && a.actionSlot === 0 && (a._range || 5) <= 10 && !(a.ext && a.ext.swallow));
};
Sim.prototype.canBonusDisengage = function (u) {
  return this.freeDisengage(u) || !!u.stepDis && this.usable(u, STEP_DIS);
};
/* a bonus-action Disengage that costs nothing (Cunning Action, Nimble Escape); Step of the Wind's takes a Focus Point (u.stepDis) */
Sim.prototype.freeDisengage = function (u) {
  if (u.tpl.ext && u.tpl.ext.bonusDisengage === true) return true;
  if (u.tpl.ext && u.tpl.ext.bonusDisengage === false) return false;   // explicitly switched off
  return u.actions.some(a => a.actionSlot === 1 && /cunning action|nimble escape|disengage/i.test(a.name || ''));
};
const STEP_DIS = { id: 'step-of-the-wind', name: 'Step of the Wind', freq: 'at will', actionSlot: 1, type: 'buff', target: 'self', ext: { resource: 'Focus Points', resourceCost: 1 } };
Sim.prototype.payDisengage = function (u) { if (!this.freeDisengage(u)) this.spend(u, STEP_DIS); };
/* what the Focus Point is worth to the AI, as any use of that pool (v2Pace) */
Sim.prototype.disengagePrice = function (u) { return this.freeDisengage(u) ? 0 : this.v2Pace(u, STEP_DIS).base; };

Object.assign(ENG, { otherTeam, threatAt, DUR_WEIGHT, AURA_IF });
})(typeof window !== 'undefined' ? window : globalThis);
