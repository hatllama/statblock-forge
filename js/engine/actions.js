/* TACTICAL ENGINE: carrying out an action (file list and how the parts share names: js/engine/base.js).
   doAction (spell levels, the plan, zones, cover) and doActionInner (heals, buffs, debuffs), resolveAttackAction (save actions and swings),
   attackOnce (one swing and everything a hit sets off), forced movement (push), riders, swallowing, the reactions that cancel or break an action.
   Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { Sim, parseDice, rollDice, avgDice, maxDice, healMaxed, AI_BASE, rollDiceFx, isAttackAction, typeOk, diceOnly, DANGER_CONDS, sizeIdx, damageMultFor, isHpPool, isHideAction, gapAxis, otherTeam, areaSpec, sneakLess, rageBonus, magicSource, fireArea, spellLevelOf, concSpell, liveBuffs, gearWeapon, turnEffect, spellAttack } = ENG;

/* ----- executing actions ----- */
// an attack with more damage dice on it (and on its War Table damage, when it has one of its own)
const withExtraDice = (a, extra) => Object.assign({}, a, { dpr: a.dpr + ' + ' + extra },
  a.ext && a.ext.wtDpr ? { ext: Object.assign({}, a.ext, { wtDpr: a.ext.wtDpr + ' + ' + extra }) } : {});

Sim.prototype.resolveAttackAction = function (u, a, targets, opt) {
  opt = opt || {};
  if (a.useSaves) {
    const fx = a.ext && a.ext.dieFx && a.ext.dieFx.empower ? a.ext.dieFx : null;      // Empowered Spell on a save spell (Phase 14)
    let dmgRoll = rollDiceFx(a.dpr, this.R, false, fx) + this.sumBuff(u, 'damage', true);
    const mult = this.multBuff(u, 'damageMultiplier');
    // separate uses (a routine of one save action n times): each its own roll, and the same target again when fewer are in reach
    const sep = !!(a.ext && a.ext.separate);
    if (sep) { const live = targets.filter(t => !t.dead); targets = live.slice(); for (let i = 0; live.length && targets.length < (a.targets || 1); i++) targets.push(live[i % live.length]); }
    for (let ti = 0; ti < targets.length; ti++) {
      const t = targets[ti];
      if (t.dead) continue;
      if (sep && ti > 0) dmgRoll = rollDiceFx(a.dpr, this.R, false, fx) + this.sumBuff(u, 'damage', true);
      // ext.saveFull: the damage lands either way, the save only keeps the rider off (Mental Prison, Feeblemind), so it saves no damage
      this._saveDmg = a.ext && a.ext.saveFull ? 0 : dmgRoll * (a.ext && a.ext.dot ? 3 : 1); this._saveHalf = a.halfOnSave ? 1 : 0; this._saveA = a;
      if (a.riderEffect && a.riderEffect.buff && DANGER_CONDS.includes(a.riderEffect.buff.condition)) this._saveStakes = 1;
      this._saveCond = a.riderEffect && a.riderEffect.buff ? a.riderEffect.buff.condition : null;
      // ext.noSave (an aura the statblock gives no save for, Fire Aura): it lands, and nothing is rolled or spent on it
      const noSave = !!(a.ext && a.ext.noSave);
      const s = noSave ? { success: false, autoFail: true, total: 0 } : this.saveRoll(t, Number(avgDice(a.toHit)), u, a.ext && a.ext.saveAbility);
      this._saveDmg = 0; this._saveStakes = 0; this._saveCond = null; this._saveA = null;
      const at = this.mark();
      const roll = (a.ext && a.ext.dprIfHurt && t.hp < t.maxHp) ? rollDice(a.ext.dprIfHurt, this.R, false) + this.sumBuff(u, 'damage', true) : dmgRoll;
      let dmg = s.success ? (a.ext && a.ext.saveFull ? Math.floor(roll * mult) : a.halfOnSave ? Math.floor(roll * mult / 2) : 0) : Math.floor(roll * mult);
      // Evasion (Rogue, Monk 7): a Dexterity save for half takes none on a success and half on a failure, while it can act (docs/ai-v2.md "Phase 9")
      // ('all': Avoidance, any save for half; docs/ai-v2.md "Fanmade statblocks")
      if (t.evasion && a.halfOnSave && !(a.ext && a.ext.saveFull) && (t.evasion === 'all' || (a.ext && a.ext.saveAbility === 'dex')) && !this.incap(t)) dmg = s.success ? 0 : Math.floor(roll * mult / 2);
      // Shield Master: Interpose Shield, a reaction after succeeding on a Dexterity save for half: no damage
      if (t.interpose && t.reaction && dmg > 0 && s.success && a.halfOnSave && a.ext && a.ext.saveAbility === 'dex' && !this.incap(t)) { dmg = 0; t.reaction = false; this.ev('react', `${t.name} interposes its shield: no damage`, { uid: t.uid }); }
      if (a.ext && a.ext.dot) {
        // no damage up front: the target is covered and burns at the start of each of its turns
        dmg = 0;
        if (!s.success) {
          const k = a._spell && u.castLevel ? u.castLevel - a._spell.level : 0;
          const dice = [a.ext.dot.dice].concat(k > 0 && a.ext.dot.upcast ? Array(k).fill(a.ext.dot.upcast) : []).join(' + ');
          this.addBuff(t, u, a, { duration: 'entire encounter' }, { dot: dice });
        }
      }
      const dealt = dmg > 0 ? this.damage(u, t, dmg, { attack: !opt.aura, a }) : 0;
      const burnNow = !s.success && a.ext && a.ext.burns && !t.dead;       // "Creatures … in the Emanation start burning" (Fire Aura; docs/ai-v2.md "Burning and jumps")
      const rolled = noSave ? 'no save' : `DC ${avgDice(a.toHit)}${a.ext && a.ext.saveAbility && a.ext.saveAbility !== 'strdex' ? ' ' + a.ext.saveAbility.toUpperCase() : ''} save ${s.autoFail ? 'auto-fail' : s.total >= 0 ? s.total : 'auto-fail'}`;
      this.ev('save', `${u.name} → ${t.name}: ${a.name}, ${rolled} — ${noSave ? 'affected' : s.success ? 'saved' : 'failed'}${dealt ? `, ${dealt} damage` : ''}`,
        { uid: u.uid, target: t.uid, hit: !s.success, dmg: dealt, ranged: this.dist(u, t) > 5 });
      this.hoist(at);
      if (burnNow) this.setBurning(t, u);
      if (!s.success && a.riderEffect) this.applyRider(u, t, a, failBy(s, Number(avgDice(a.toHit))));
      if (s.success && a.ext && a.ext.savedPush) this.pushOn(u, t, a.ext.savedPush);      // pushed on a success (Deadly Leap; "The last of the SRD", 4)
      if (!s.success && a.ext && a.ext.onHit) this.onHitEffects(u, t, a, dealt);    // on a failed save (Arms of Hadar: no reactions)
      this.afterHitExt(u, t, a, !s.success);
      if (!s.success && a.ext && (a.ext.later || a.ext.breakConc)) this.afterEffects(u, t, a);
      if (s.success && t.reflect) this.reflectBack(u, a, t);
    }
    this.dropBuffs(u, b => b.expiry === 'until next attack made');
    return;
  }
  if (a.ext && a.ext.arcOf) { this.arcStrike(u, a); return; }
  // attack rolls: `targets` = number of attacks, re-aimed if the target drops or leaves the board (fled, swallowed):
  // each swing then picks its own target among those in range from where it stands (v2Repick, the same scoring as the first pick)
  const tA = this._tAct && this._tAct.u === u && this._tAct.id === a.id ? this._tAct.out : null;      // Aimed Shot's swings bought with Patience
  let n = (a.ext && a.ext.perHead && u.heads ? Math.max(1, u.headsN) : (a.targets || 1)) + (tA ? tA.extra : 0);      // "as many Bite attacks as it has heads"
  if (!(a.ext && a.ext.darts) && u.buffs.some(b => b.slowed)) n = 1;          // Slow: one attack
  const keepMan = this._manUsed; this._manUsed = false;                    // a maneuver: once an action (attackOnce)
  const cast = targets[0];
  try { this.resolveSwings(u, a, targets, opt, tA, n); } finally { this._manUsed = keepMan; }
  // Witch Bolt: the arc forms hit or miss; the follow-up is there from the next turn
  if (a.ext && a.ext.arc && cast && !u.dead && u.concentrating === a.id) {
    u.arc = { id: a.id, t: cast.uid, turn: u.turnNo || 0 };
    this.arcN = 1;
    this.arcCheck();
  }
};
/* after a hit or a failed save: more damage at the end of its next turn (ext.later), concentration broken (ext.breakConc) */
Sim.prototype.afterEffects = function (u, t, a) {
  const x = a.ext;
  if (x.breakConc && t.concentrating) this.endConcentration(t, `${u.name}'s ${a.name}`);
  if (x.later && !t.dead) {
    const k = a._spell && u.castLevel ? u.castLevel - a._spell.level : 0;
    const dice = [x.later.dice].concat(k > 0 && x.later.up ? Array(k).fill(x.later.up) : []).join(' + ');
    t.buffs.push({ id: 'later:' + a.id, name: a.name, src: u.uid, data: {}, expiry: 'entire encounter', later: dice, laterTurn: (t.turnNo || 0) + 1, dtype: x.damageType, dmagic: true });
  }
};
/* an area round a target (ext.burst, a smite rider's burst): a save for half of nothing — the full dice on a failure, none on a success unless
   `half`; `self` includes the target itself; from 'self': measured from the attacker. Every creature in it but the caster */
Sim.prototype.burstAt = function (u, t, B, name, dc, k) {
  const dice = [B.dice].concat(k > 0 && B.up ? Array(k).fill(B.up) : []).join(' + ');
  const raw = Math.max(0, Math.floor(rollDice(dice, this.R, false))), c = B.from === 'self' ? u : t;
  for (const o of this.units) {
    if (o.dead || !o.onBoard || o === u || (o === t && !B.self) || (o !== c && (this.dist(o, c) > B.radius || !this.losU(c, o)))) continue;
    const s = this.saveRoll(o, dc, u, B.save, { magic: true });
    const dmg = s.success ? (B.half ? Math.floor(raw / 2) : 0) : raw;
    const at = this.mark(), d = dmg > 0 ? this.damage(u, o, dmg, { type: B.type, a: { _spell: true, ext: { damageType: B.type } } }) : 0;
    this.ev('save', `${name} bursts on ${o.name}: ${B.save.toUpperCase()} save ${s.success ? 'saved' : 'failed'}${d ? ', ' + d + ' damage' : ''}`, { uid: u.uid, target: o.uid, hit: !s.success, dmg: d, ranged: true });
    this.hoist(at);
  }
};
Sim.prototype.resolveSwings = function (u, a, targets, opt, tA, n) {
  let cur = targets[0];
  const hitOnce = a.ext && a.ext.distinct ? new Set() : null;          // each attack a different creature (Steel Wind Strike)
  const steps = a.ext && a.ext.steps;           // a step of the routine at its place ("…uses Reel, and makes two Bite attacks")
  // Held Shot (ext.heldShot; docs/ai-v2.md "Violana Minuzzi"): on its own turn some of the routine's swings are held for creatures that act before its next
  // turn (heldSet); how many is the AI's (v2HoldCount)
  if (a.ext && a.ext.heldShot && !opt.inside && this.current === u && u.v2P) {
    const k = Math.min(n, a.ext.heldShot.max || n, this.v2HoldCount(u, a, cur, n));
    if (k > 0) { this.heldSet(u, a, k); n -= k; if (n <= 0) return; }
  }
  const choose = !!(a.ext && (a.ext.pick || a.ext.swingAlt)) && !opt.inside;     // a bolt chosen per swing, a swing replaced (swingChoice)
  for (let i = 0; i < n; i++) {
    // it moved out of range or out of sight mid-routine (a free move: freeShift): the swing is aimed again
    if (cur && this.shiftN && !opt.inside && cur.onBoard && (this.dist(u, cur) > Math.max(5, a._range || 5) || !this.canSee(u.x, u.y, cur, u))) cur = null;
    if (steps && !opt.inside) for (const st of steps) if (st.at === i) { this.routineStep(u, a, st); if (u.dead || u.hp <= 0) return; if (cur && (cur.dead || !cur.onBoard || this.dist(u, cur) > Math.max(5, a._range || 5))) cur = null; }
    if (tA) this._tSwingI = i;
    if (hitOnce) {
      if (i > 0 && cur && hitOnce.has(cur.uid)) {
        const rg = Math.max(5, a._range || 5), more = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && !hitOnce.has(e.uid) && this.dist(u, e) <= rg && this.canSee(u.x, u.y, e, u));
        if (!more.length) break;
        cur = this.orderBySelector(more, a.target)[0];
      }
      if (cur) hitOnce.add(cur.uid);
    }
    if (!cur || cur.dead || (cur.hp <= 0 && !cur.isPC && !(cur.regenDown && opt.finishDowned)) || (cur.hp <= 0 && !opt.finishDowned) || (!cur.onBoard && !opt.inside)) {
      opt = Object.assign({}, opt, { finishDowned: false });
      const range = Math.max(5, a._range || 5);
      const opts = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && (opt.inside ? e.uid === u.swallowedBy : this.dist(u, e) <= range && this.canSee(u.x, u.y, e, u)));
      if (!opts.length) break;
      cur = !opt.inside && opts.length > 1 ? this.v2Repick(u, a, opts, n - i) : this.orderBySelector(opts, a.target)[0];
    }
    if (i > 0 && cur && a.ext && a.ext.darts && !opt.inside && u.v2P) { const alt = this.v2DartPick(u, a, cur, n - i); if (alt) cur = alt; }     // each dart goes where it is worth most (docs/ai-v2.md "Splitting Magic Missile darts")
    // a ray or dart aimed again at a creature the spell does nothing to (Limited Magic Immunity, a Globe of Invulnerability): lost
    if (cur && !opt.inside && cur.spellWard && this.spellWarded(u, a, cur)) { this.wardShrug(u, a, cur); continue; }
    if (cur && !opt.inside && this.anyGlobe && this.globeStops(u, a, cur)) continue;
    this._strikeBy = u; this._strikesLeft = n - i - 1;       // reactions read how many swings are still to come
    // a routine of unlike swings (ext.seq: "four attacks, one of them a burst"): each swing rolls its own damage and bonus
    const sq = a.ext && a.ext.seq && a.ext.seq[i];
    // a swing the routine swaps for another action ("replace one attack with a use of Life Drain"): played by that action while it is ready, else by the attack it replaces
    const swap = sq && sq.act ? this.swapSwing(u, a, sq, cur) : null;
    if (swap) { this._strikeBy = null; this._strikesLeft = 0; if (u.dead || u.hp <= 0) break; continue; }
    const own = a.ext && a.ext.swingFx ? this.swingAct(a, i) : a;      // each part of a mixed routine does its own thing on a hit
    // a swing only some creatures can take ("one prone creature"): another in reach that can, or none
    if (own !== a && own.ext.targetIf && cur && !opt.inside && !this.mayTake(u, own, cur)) {
      const can = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && this.mayTake(u, own, e) && this.dist(u, e) <= Math.max(5, a._range || 5) && this.canSee(u.x, u.y, e, u));
      this._strikeBy = null; this._strikesLeft = 0;
      if (can.length) { this._strikeBy = u; this.attackOnce(u, sq ? Object.assign({}, own, { dpr: sq.dpr, toHit: sq.toHit }) : own, this.orderBySelector(can, a.target)[0], opt); this._strikeBy = null; }
      if (u.dead || u.hp <= 0) break;
      continue;
    }
    let sw = sq ? Object.assign({}, own, { dpr: sq.dpr, toHit: sq.toHit }) : own;
    if (a.ext && a.ext.swings) sw = Object.assign({}, sw, { _weapon: swingName(a, i) });      // whose swing it is, for a trait that names the weapon
    if (choose) {
      const c = this.swingChoice(u, sw, cur, n - i, false);
      if (!c) break;
      this.attackOnce(u, c.a, c.t, c.extra ? Object.assign({}, opt, { extra: c.extra }) : opt);
    } else this.attackOnce(u, sw, cur, opt);
    this._strikeBy = null; this._strikesLeft = 0;
    if (u.dead || u.hp <= 0) break;
  }
  if (steps && !opt.inside && !u.dead && u.hp > 0) for (const st of steps) if (st.at >= n) this.routineStep(u, a, st);
  // Nick (2024 weapon mastery): the extra light-weapon attack is part of the Attack action, once a turn (ext.nick = { name, dpr, toHit })
  const nk = a.ext && a.ext.nick;
  if (nk && u.nickSeq !== this.turnSeq && !u.dead && u.hp > 0 && cur && !cur.dead && cur.hp > 0 && cur.onBoard && !opt.inside) {
    u.nickSeq = this.turnSeq;
    this.attackOnce(u, Object.assign({}, a, { name: nk.name || a.name + ' (Nick)', dpr: nk.dpr, toHit: nk.toHit, targets: 1, ext: Object.assign({}, a.ext, { nick: undefined, seq: undefined, wtDpr: undefined, onHit: nk.onHit })  }), cur, opt);
  }
};
/* the weapon of a mixed routine's swing i (ext.swings: [{ n, name }], in swing order; docs/ai-v2.md "Statblocks with items") */
const swingName = (a, i) => { let at = i; for (const p of a.ext.swings) { if (at < p.n) return p.name; at -= p.n; } return a.ext.swings[0].name; };
/* whom an attack may be made against (ext.targetIf: "one prone creature", "one grappled or incapacitated target") */
Sim.prototype.mayTake = function (u, a, t) {
  const w = a.ext && a.ext.targetIf, held = t.grappledBy === u.uid;
  return w === 'prone' ? this.has(t, ['Prone']) : w === 'grappled' ? held : w === 'incap' ? this.incap(t) : w === 'heldOrIncap' ? held || this.incap(t) : true;
};
/* a mixed routine (ext.swingFx: [{ n, name, riderEffect, ext }], one entry per attack in swing order; docs/ai-v2.md "Fanmade statblocks, round 2"): the action
   as part k's swings play it, with that attack's own effects on a hit and nothing of the others'. Its buffs have an id of their own, so the Tail's Prone and the
   Bite's Poisoned stand side by side. Kept on the action (_sfx, dropped from saved copies with the other underscored fields) */
const SWING_FX = ['targetIf', 'riderSave', 'also', 'by5', 'andCond', 'confuse', 'noHeal', 'prone', 'charm', 'thenOn', 'thenRepeat', 'endsOnDamage', 'exhaust', 'burst', 'dc', 'onHit', 'condDmg', 'riderDot', 'slowed', 'speedMult', 'speedBonus', 'slay', 'grapple'];
Sim.prototype.swingParts = function (a) {
  if (a._sfx && a._sfx.of === a.ext) return a._sfx.list;
  const list = a.ext.swingFx.map((p, k) => {
    const ext = Object.assign({}, a.ext); SWING_FX.forEach(f => { delete ext[f]; }); delete ext.swingFx;
    return Object.assign({}, a, { id: k ? a.id + '~' + k : a.id, targets: p.n || 1, riderEffect: p.riderEffect || null, ext: Object.assign(ext, p.ext || {}), _sfx: null });
  });
  Object.defineProperty(a, '_sfx', { value: { of: a.ext, list }, enumerable: false, configurable: true, writable: true });
  return list;
};
Sim.prototype.swingAct = function (a, i) {
  const list = this.swingParts(a), fx = a.ext.swingFx;
  let k = 0, at = i;
  while (k < fx.length && at >= (fx[k].n || 1)) { at -= fx[k].n || 1; k++; }
  return k < list.length ? Object.assign({}, list[k], { targets: a.targets }) : a;       // (a swing past the parts: one swapped for another action, or an extra one)
};
/* ---- Violana Minuzzi's routine (docs/ai-v2.md "Violana Minuzzi", docs/custom-mechanics.md K) ----
   one swing of a routine with choices: the bolt for this attack (ext.pick: its onHit and crit range on this swing, or extra dice) and the attack a swing
   may be replaced with (ext.swingAlt, at a creature in that attack's reach). The AI chooses (v2SwingPick); without it the first bolt and no swap.
   noAlt: a held attack (only the weapon). Returns { a, t, extra } or null when nothing can be attacked */
Sim.prototype.swingChoice = function (u, a, cur, left, noAlt) {
  const ex = a.ext, cands = [], baseCrit = ex.critOn || 20;
  const base = Object.assign({}, a, { name: ex.weapon || a.name, targets: 1, ext: Object.assign({}, ex, { pick: undefined, swingAlt: undefined, heldShot: undefined }) });
  if (cur && cur.onBoard && !cur.dead && this.dist(u, cur) <= Math.max(5, a._range || 5)) {
    for (const p of ex.pick && ex.pick.length ? ex.pick : [null]) {
      if (!p) { cands.push({ a: base, t: cur, extra: null, pick: null, baseCrit }); continue; }
      const e2 = Object.assign({}, base.ext);
      if (p.onHit) e2.onHit = Object.assign({}, ex.onHit || {}, p.onHit);
      if (p.critOn) e2.critOn = Math.min(p.critOn, ex.critOn || 20);
      cands.push({ a: Object.assign({}, base, { name: `${base.name} (${p.name})`, ext: e2 }), t: cur, extra: p.extra ? [{ dice: p.extra.dice, name: p.name }] : null, pick: p, baseCrit });
    }
  }
  if (!noAlt && ex.swingAlt) for (const nm of ex.swingAlt) {
    const b = u.actions.find(x => x.name === nm && x.type === 'atk' && !x.useSaves);
    if (!b) continue;
    const reach = Math.max(5, b._range || 5);
    for (const t of this.enemiesOf(u)) if (t.onBoard && this.alive(t) && this.dist(u, t) <= reach && this.canSee(u.x, u.y, t, u)) cands.push({ a: Object.assign({}, b, { targets: 1 }), t, extra: null, alt: true });
  }
  if (!cands.length) return null;
  const k = cands.length > 1 && u.v2P ? this.v2SwingPick(u, cands, left) : 0;
  const c = cands[k];
  if (c.alt && this.record) this.ev('effect', `${u.name} swaps one ${base.name} attack for ${c.a.name}`, { uid: u.uid, target: c.t.uid });
  return c;
};
/* Held Shot: k swings of routine a held until the start of u's next turn (u.held; a second hold this turn adds to it) */
Sim.prototype.heldSet = function (u, a, k) {
  if (u.held && u.held.turn === u.turnNo) u.held.n += k;
  else u.held = { n: k, a, spec: a.ext.heldShot, turn: u.turnNo || 0 };
  this.ev('buff', `${u.name} holds ${k} ${a.ext.heldShot.weapon || a.name} attack${k > 1 ? 's' : ''} for whoever acts first within ${a.ext.heldShot.within || 30} ft`, { uid: u.uid });
};
/* the start of its next turn: what it held and did not use is lost, and the coin's word on its held attacks (heldFx) ends */
Sim.prototype.heldLost = function (u) {
  if (u.held && u.held.n > 0 && this.record) this.ev('effect', `${u.name}'s ${u.held.n} held attack${u.held.n > 1 ? 's are' : ' is'} lost`, { uid: u.uid });
  u.held = null; u.heldFx = null;
};
/* o just moved, made an attack, cast a spell or used an object (kind): every creature holding attacks that may answer it does so, one held attack each
   (no reaction spent unless the hold says so), when the AI says the shot is worth taking now (v2HeldFire) */
Sim.prototype.heldTrig = function (o, kind) {
  if (this._heldDepth > 1 || o.dead || !o.onBoard) return;
  for (const h of this.units) {
    const H = h.held;
    if (!H || H.n <= 0 || h === o || h.team === o.team || h.dead || h.hp <= 0 || !h.onBoard || this.incap(h) || o.dead || !o.onBoard || o.hp <= 0) continue;
    const S = H.spec;
    if (S.on && S.on.indexOf(kind) < 0) continue;
    if (S.react && !h.reaction) continue;
    if (this.dist(h, o) > (S.within || 30)) continue;
    if (S.sees && !this.seesCr(h, o)) continue;
    if (S.noDodge && o.buffs.some(b => b.id === 'dodge')) continue;          // "A creature that has taken the Dodge action doesn't trigger a held attack"
    if (h.v2P && !this.v2HeldFire(h, o)) continue;
    this.heldShot(h, o);
  }
};
/* one held attack at o: Advantage (Disadvantage instead while the coin says so), the far dice at its distance, the coin's dice; a bolt chosen as on its turn */
Sim.prototype.heldShot = function (h, o) {
  const H = h.held, S = H.spec, fx = h.heldFx;
  H.n--; h.heldShown = true;          // seen holding (v2HeldThreat in learn)
  if (S.react) h.reaction = false;
  const c = this.swingChoice(h, H.a, o, 1, true);
  if (!c) return;
  const extra = (c.extra || []).slice();
  if (S.far && this.dist(h, o) >= S.far.ft) extra.push({ dice: S.far.dice, name: 'held at range' });
  if (fx && fx.dice) extra.push({ dice: fx.dice, name: fx.name || 'coin' });
  const dis = !!(fx && fx.dis), opt = { held: true, advX: !!S.adv && !dis, disX: dis };
  if (extra.length) opt.extra = extra;
  this.ev('react', `${h.name} looses a held attack at ${o.name} (${H.n} left)`, { uid: h.uid, target: o.uid });
  this._heldDepth = (this._heldDepth || 0) + 1;
  try { this.attackOnce(h, c.a, o, opt); } finally { this._heldDepth--; }
};
/* the weapon an effect names ("one Le Gemelle attack"): an attack of that name, else a routine of that one weapon (ext.weapon), as one swing */
Sim.prototype.weaponNamed = function (u, name) {
  const n = String(name || '').toLowerCase();
  const a = u.actions.find(x => x.type === 'atk' && !x.useSaves && x.name.toLowerCase() === n) ||
            u.actions.find(x => x.type === 'atk' && !x.useSaves && x.ext && x.ext.weapon && x.ext.weapon.toLowerCase() === n);
  return a ? Object.assign({}, a, { targets: 1 }) : null;
};
/* a coin's attack made at once (out.attack = { weapon, adv }: "she immediately makes one Le Gemelle attack with advantage"): at the creature the AI picks in
   range (v2Repick), its bolt chosen as on any swing */
Sim.prototype.coinAttack = function (u, X) {
  const w = this.weaponNamed(u, X.weapon);
  if (!w || u.dead || u.hp <= 0 || this.incap(u)) return;
  const range = Math.max(5, w._range || 5);
  const opts = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && this.dist(u, e) <= range && this.canSee(u.x, u.y, e, u));
  if (!opts.length) return;
  const t = opts.length > 1 && u.v2P ? this.v2Repick(u, w, opts, 1) : this.orderBySelector(opts, w.target)[0];
  const c = w.ext && (w.ext.pick || w.ext.swingAlt) ? this.swingChoice(u, w, t, 1, true) : { a: w, t, extra: null };
  if (!c) return;
  const opt = { advX: !!X.adv };
  if (c.extra) opt.extra = c.extra;
  this.attackOnce(u, c.a, c.t, opt);
};
/* a step of a routine (ext.steps: { act, at }): the action it names, played as part of the routine (no use of its own action) */
/* any other step ("…and uses Unsettling Visage if available"; st.acts: one of several, st.n times) is the action the AI aims best from where it
   stands (v2Aim, v2AimValue), when it is ready and worth something; it spends that action's own use (a recharge, a pool) */
Sim.prototype.routineStep = function (u, a, st) {
  const names = st.acts || [st.act];
  for (let k = 0; k < (st.n || 1); k++) {
    if (u.dead || u.hp <= 0 || this.over()) return;
    let best = null;
    const ctx = u.v2P ? this.v2Ctx(u, 0) : null;
    for (const nm of names) {
      const b = u.actions.find(x => x !== a && x.name === nm);
      if (!b || !this.usable(u, b) || !this.condOk(u, b)) continue;
      if (b.ext && b.ext.reel) { if (!best && this.reelHeld(u, b.ext.reel).some(o => this.dist(u, o) > 5)) best = { b, reel: true, v: 0 }; continue; }
      if (!ctx) continue;
      const p = this.v2Aim(u, b);
      if (!p) continue;
      const v = this.v2AimValue(u, b, p, ctx);
      if (v > 0 && (!best || best.reel || v > best.v)) best = { b, p, v };
    }
    if (!best) return;
    if (best.reel) { this.reelDo(u, best.b, null); continue; }
    u.castAt = best.p.castL || 0; this.spend(u, best.b); u.castAt = 0;
    this.doAction(u, best.b, best.p);
  }
};
/* Antennae (ext.corrode = { n, max }): each target in reach saves, else one of its nonmagical metal objects corrodes: the one u's AI picks (v2CorrodeKind:
   its armor when it wears some, or its weapon), nothing when it has neither */
Sim.prototype.corrodeDo = function (u, a, targets) {
  const C = a.ext.corrode, dc = a.saveDC || avgDice(a.toHit);
  for (const t of targets) {
    if (!t || t === u || t.dead || !t.onBoard || this.dist(u, t) > Math.max(5, a._range || 5)) continue;
    const kind = this.v2CorrodeKind(u, t);
    if (!kind) continue;
    const s = this.saveRoll(t, dc, u, a.ext.saveAbility, { magic: magicSource(a) });
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc} ${String(a.ext.saveAbility || '').toUpperCase()} save ${s.total >= 0 ? s.total : 'auto-fail'} — ${s.success ? 'saved' : 'failed'}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0 });
    if (s.success) continue;
    const said = this.corrodeOn(t, kind.kind, C.n, C.max, u, kind.w);
    if (said) this.ev('effect', said, { uid: t.uid });
  }
};
/* Reel (ext.reel = { ft, all, held: 'grappled'|'restrained', by, within }; docs/ai-v2.md "The last of the SRD", 4): the creatures u holds that way
   (by: the action that holds them, Web Strand) within reach of it are pulled up to ft straight toward it; one (the plan's, else the farthest) or each */
Sim.prototype.reelHeld = function (u, R) {
  const by = R.by ? u.actions.find(x => x.name === R.by) : null;
  return this.units.filter(t => t !== u && !t.dead && t.onBoard && (!R.within || this.dist(u, t) <= R.within) &&
    (R.held === 'grappled' ? t.grappledBy === u.uid : t.buffs.some(b => b.src === u.uid && b.data.condition === 'Restrained' && (!by || b.id === by.id))));
};
Sim.prototype.reelDo = function (u, a, t) {
  const R = a.ext.reel, held = this.reelHeld(u, R).filter(o => this.dist(u, o) > 5);
  if (!held.length) return;
  const list = R.all ? held : [t && held.indexOf(t) >= 0 ? t : held.slice().sort((p, q) => this.dist(u, q) - this.dist(u, p))[0]];
  for (const o of list) {
    const ft = Math.min(R.ft, this.dist(u, o) - 5);
    if (ft < 5) continue;
    this.ev('effect', `${u.name} reels ${o.name} in (${a.name})`, { uid: u.uid, target: o.uid });
    this.push(u, o, -ft);
  }
};
/* the action named by a swapped swing (ext.seq act), if u can play it now */
Sim.prototype.swapAction = function (u, a, name) {
  return u.actions.find(x => x !== a && x.name === name && x.actionSlot === 0 && !(x.ext && x.ext.seq) && this.usable(u, x)) || null;
};
/* play a swapped swing: the other action (a save, a spell; an area is aimed at the target and what stands round it) on the target; false when that action is not ready (the swing is the attack it replaces) */
Sim.prototype.swapSwing = function (u, a, sq, cur) {
  const b = this.swapAction(u, a, sq.act);
  if (!b || !this.condOk(u, b)) return false;
  let targets = [cur];
  if (areaSpec(b)) {
    const ac = this.areaCatch(b, cur, u.x, u.y, this.enemiesOf(u).filter(e => e.onBoard && this.alive(e)), u);
    if (!ac) return false;
    targets = [cur].concat(ac.extra);
  }
  this.spend(u, b);
  this.ev('effect', `${u.name} swaps one attack of ${a.name.replace(/^Multiattack \(.*\)$/, 'its Multiattack')} for ${b.name}`, { uid: u.uid, target: cur.uid });
  this.resolveAttackAction(u, b, targets, {});
  return true;
};
/* can `u` Sneak Attack `t` with this roll? (advantage, or an active ally next to the target; never with disadvantage) */
Sim.prototype.sneakOk = function (u, t, a, r) {
  if (!u.sneak || !(a.ext && a.ext.sneak) || u.saSeq === this.turnSeq || r.dis) return false;
  if (r.adv) return true;
  return this.alliesOf(u).some(o => o !== u && o.onBoard && this.alive(o) && !this.incap(o) && this.dist(o, t) <= 5);
};
/* one Magic Missile dart (ext.darts): no attack roll, so no reactions to a hit, no cover, no attack-roll buffs; its own damage, its own instance.
   Casting still gives away a hidden caster */
/* Reflective Carapace (u.reflect = { p }; docs/ai-v2.md "The last of the SRD", 2): a spell that needs a ranged attack roll, or Magic Missile, aimed at it */
Sim.prototype.reflectable = function (u, a, t) {
  const ex = a.ext || {};
  return !!(t.reflect && !t.reflect.on && t !== u && (a._spell || ex.innateSpell) && (ex.darts || (a.type === 'atk' && !a.useSaves && !this.meleeSwing(u, t, a))));
};
/* a spell attack that missed t, or a spell t saved against, is turned on its caster (ext.reflect.on 'save'; docs/ai-v2.md "Fanmade statblocks, round 2"):
   the attack is made against the caster, or it makes the save itself. The spell's other targets are not part of it */
Sim.prototype.reflectBack = function (u, a, t) {
  if (!t.reflect || !t.reflect.on || t === u || t.dead || u.dead || u.hp <= 0 || !(a._spell || (a.ext && a.ext.innateSpell))) return;
  this.showRule(t, 'reflect');
  this.ev('effect', `${a.name} turns back on ${u.name}`, { uid: t.uid, target: u.uid });
  if (a.type === 'atk' && !a.useSaves) { this.attackOnce(u, a, u, { inside: true }); return; }
  if (a.type === 'atk') { this.resolveAttackAction(u, a, [u], {}); return; }
  const dc = Number(avgDice(a.saveDC)), sab = a.ext && a.ext.saveAbility, s = this.saveRoll(u, dc, t, sab);
  if (!s.success) this.addBuff(u, t, a, a.buff, { dc, saveAbility: sab });
  this.ev('save', `${u.name}: ${a.name} turned back, DC ${dc}: ${s.success ? 'saved' : 'affected'}`, { uid: t.uid, target: u.uid, hit: !s.success, dmg: 0 });
};
/* it rolls once for the spell (a cast's darts share the roll): unaffected, or on a 6 (p) the spell turns on its caster. 'none' | 'back' */
Sim.prototype.reflectRoll = function (u, a, t) {
  const key = u.uid + ':' + t.uid + ':' + a.id + ':' + this.turnSeq;
  if (!this._reflect || this._reflect.key !== key) {
    this._reflect = { key, back: this.R() < t.reflect.p };
    this.showRule(t, 'reflect');
    this.ev('effect', `${a.name} glances off ${t.name}'s carapace${this._reflect.back ? ' and turns back on ' + u.name : ''}`, { uid: t.uid, target: u.uid });
  }
  return this._reflect.back ? 'back' : 'none';
};
Sim.prototype.dartOnce = function (u, a, t) {
  if (this.reflectable(u, a, t) && this.reflectRoll(u, a, t) === 'none') return;
  if (this.reflectable(u, a, t)) t = u;
  const at = this.mark();
  this.dropBuffs(u, b => b.expiry === 'hide');
  // Shield (docs/ai-v2.md "Phase 8", 4): the target takes no damage from Magic Missile while it is up, and may cast it in answer to the spell
  if (t.team !== u.team && this.shieldStops(u, a, t)) {
    this.ev('attack', `${u.name} → ${t.name}: ${a.name} dart, stopped by Shield`, { uid: u.uid, target: t.uid, hit: false, dmg: 0, ranged: true });
    this.hoist(at);
    return;
  }
  const raw = rollDice(a.dpr, this.R, false) * this.multBuff(u, 'damageMultiplier');
  const dealt = this.damage(u, t, Math.max(0, Math.floor(raw)), { attack: true, a });
  this.ev('attack', `${u.name} → ${t.name}: ${a.name} dart, ${dealt} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: dealt, ranged: true });
  this.hoist(at);
};
/* Witch Bolt (2024; docs/ai-v2.md "Witch Bolt"): u.arc = { id, t, turn } while it holds. Why it can no longer hold, or '' */
Sim.prototype.arcBroken = function (u) {
  const t = u.arc && this.byId[u.arc.t];
  if (!t || t.dead || !t.onBoard) return 'its target is gone';
  const a = u.actions.find(x => x.id === u.arc.id), range = a ? Math.max(5, a._range || 60) : 60;
  if (this.dist(u, t) > range) return t.name + ' is out of range';
  return this.losU(u, t, true) ? '' : t.name + ' has total cover';
};
/* "the spell ends if the target is ever outside the range or has total cover": asked after a step, a push, a teleport and each turn */
Sim.prototype.arcCheck = function () {
  if (!this.arcN) return;
  for (const u of this.units) {
    if (!u.arc) continue;
    if (u.concentrating !== u.arc.id) { u.arc = null; continue; }
    const why = this.round > (u.concUntil || 0) ? 'the spell runs out' : this.arcBroken(u);
    if (why) this.endConcentration(u, why);
  }
};
/* the follow-up: automatic damage along the arc, no attack roll */
Sim.prototype.arcStrike = function (u, a) {
  const t = u.arc && this.byId[u.arc.t];
  if (!t) return;
  const at = this.mark();
  const raw = rollDice(a.dpr, this.R, false) * this.multBuff(u, 'damageMultiplier');
  const dealt = this.damage(u, t, Math.max(0, Math.floor(raw)), { a });
  this.ev('attack', `${u.name} → ${t.name}: ${a.name}, ${dealt} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: dealt, ranged: true });
  this.hoist(at);
};
Sim.prototype.attackOnce = function (u, a, t, opt) {
  opt = opt || {};
  if (a.ext && a.ext.darts) return this.dartOnce(u, a, t);
  if (t.reflect && !opt.inside && this.reflectable(u, a, t)) {       // Reflective Carapace: unaffected, or the spell's attack is made against its caster
    if (this.reflectRoll(u, a, t) === 'none') return;
    t = u; opt = Object.assign({}, opt, { inside: true });
  }
  // Sanctuary: whoever targets the warded creature saves or loses the attack
  const ward = t.buffs.length && !opt.inside ? t.buffs.find(b => b.sanctuary && b.src !== u.uid) : null;
  if (ward && u.team !== t.team && !this.saveRoll(u, ward.sanctuary, this.byId[ward.src] || null, 'wis', { magic: true }).success) {
    this.ev('effect', `${u.name} cannot bring itself to attack ${t.name} (${ward.name})`, { uid: u.uid, target: t.uid });
    return;
  }
  if (t.redirect && !opt.inside) t = this.redirectTry(u, t, a);      // Redirect Attack: an ally takes its place as the target (reactions.js)
  const r = this.attackRoll(u, t, a, opt);
  let dealt = 0, sa = false, smTag = '', boltFx = null, manNow = false;
  const at = this.mark();
  const ex = a.ext || {};
  // Dragon Slayer, Giant Slayer (docs/ai-v2.md "Magic items 2"): extra dice of the weapon's type against a creature of the named type
  const slayed = r.hit && ex.slay && !t.isPC && ex.slay.types.indexOf(String((t.tpl && t.tpl.type) || '').toLowerCase()) >= 0 ? ex.slay : null;
  const agathys =r.hit && this.dist(u, t) <= 5 ? t.buffs.find(b => b.retaliate > 0) : null;
  if (r.hit) {
    let formula = (ex.dprIfHurt && t.hp < t.maxHp) ? ex.dprIfHurt : (ex.wtDpr || a.dpr);
    if (ex.bloodied && u.hp <= u.maxHp / 2) formula = ex.bloodied.dpr;        // a swarm's smaller dice while it is Bloodied
    // a hit rider that draws on a pool (ext.bolt: Hold the Door's hammer bolts): one per hit; with the pool empty the swing is its base damage
    const boltKey = ex.bolt ? 'res:' + ex.bolt.resource : '', boltOn = !!ex.bolt && (u.uses.get(boltKey) || 0) >= (ex.bolt.cost || 1);
    if (ex.bolt && !boltOn && ex.bolt.base !== undefined) formula = ex.bolt.base;      // an effect-only bolt (Chain Bolts) has no base: the hit is the same without it
    let raw;
    if (ex.leap) {
      // roll the dice one by one: two of the same number on the spell's dice let it leap
      const pd = parseDice(formula), die = pd.dice[0], seen = new Set();
      raw = pd.flat; opt = Object.assign({}, opt, { doubles: false });
      for (const g of pd.dice) for (let i = 0; i < g.n * (r.crit ? 2 : 1); i++) {
        const v = this.R.d(g.d); raw += g.s * v;
        if (die && g.d === die.d) { if (seen.has(v)) opt.doubles = true; seen.add(v); }
      }
      raw += this.rollBuffDamage(u, r.crit, t);
    } else {
      // ext.rerollOne (Piercer): once a turn one low die is rolled again
      let fx = ex.dieFx;
      if (ex.rerollOne && !fx && u.pierceSeq !== this.turnSeq) { u.pierceSeq = this.turnSeq; fx = { empower: 1 }; }
      let w = rollDiceFx(formula, this.R, r.crit, fx);                       // ext.dieFx: Great Weapon Fighting (rollDiceFx)
      // Savage Attacker: once a turn, a weapon's damage dice rolled twice and the higher used
      if (u.savage && this.current === u && u.savageSeq !== this.turnSeq && gearWeapon(a)) { u.savageSeq = this.turnSeq; w = Math.max(w, rollDiceFx(formula, this.R, r.crit, fx)); }
      raw = w + this.rollBuffDamage(u, r.crit, t);
    }
    if (r.crit && ex.critDie) { const bd = parseDice(formula).dice[0]; if (bd) raw += rollDice('1d' + bd.d, this.R, false); }   // Piercer: one more die on a critical hit
    if (raw < 1 && u.buffs.some(b => b.reduce)) raw = 1;          // Reduce's 1d4 less: not below 1 ("Rules backlog, group 2", 1)
    if (u.drained && !spellAttack(a)) raw = Math.max(Math.min(raw, 1), raw - this.drainAtk(u, a));      // a lowered score's modifier (drainScore, core.js)
    // Sorcerous Burst: each highest roll adds another die, up to ext.explode of them
    if (ex.explode > 0) {
      const pd = parseDice(formula).dice[0];
      if (pd) {
        let left = ex.explode, pending = 0;
        for (let i = 0; i < pd.n * (r.crit ? 2 : 1); i++) if (this.R.d(pd.d) === pd.d) pending++;     // the chance a die of the roll was its highest
        while (pending > 0 && left > 0) { pending--; left--; const v = this.R.d(pd.d); raw += v; if (v === pd.d) pending++; }
      }
    }
    if (r.crit && u.brutalCrit && !a._spell && this.dist(u, t) <= 10) { const bd = parseDice(formula).dice[0]; if (bd) raw += rollDice(`${u.brutalCrit}d${bd.d}`, this.R, false); }   // Brutal Critical
    if (r.crit && u.critDice && !a._spell) for (const g of parseDice(formula).dice) if (g.s > 0) raw += rollDice(`${g.n * u.critDice}d${g.d}`, this.R, false);   // "rolls the damage dice three times, instead of twice"
    if (this.sneakOk(u, t, a, r)) {
      sa = true; u.saSeq = this.turnSeq;
      raw += rollDice(sneakLess(u.sneak.dice, ex.sneakLess), this.R, r.crit);      // Cunning Strike spends dice (ext.sneakLess)
      if (ex.withdraw) u.withdrew = this.turnSeq;                                   // Cunning Strike: Withdraw (stepBack, encounter.js)
      if (u.sneak.assassinate && this.round === 1) raw += u.sneak.assassinate;     // Assassinate: Surprising Strikes
      // Death Strike (Assassin 17): round 1, a creature that has not acted: a Con save or the hit's damage is doubled (docs/ai-v2.md "Phase 15")
      if (u.deathStrike && this.round === 1 && !t.tookTurn) {
        const was = this._saveDmg; this._saveDmg = raw;
        const ds = this.saveRoll(t, u.deathStrike, u, 'con');
        this._saveDmg = was;
        if (!ds.success) { raw *= 2; smTag += ' + Death Strike'; }
      }
    }
    // Frenzy (Berserker): the first hit each turn while raging adds as many d6s as the Rage damage (a Strength weapon attack in melee)
    if (u.frenzy && u.frenzySeq !== this.turnSeq && (a._range || 5) <= 10 && !a._spell && !a.useSaves && rageBonus(u) > 0) { u.frenzySeq = this.turnSeq; raw += rollDice(rageBonus(u) + 'd6', this.R, r.crit); smTag += ' + Frenzy'; }
    // a Battle Master maneuver (ext.maneuver = { res, die, name }): on the first hit of the action, one superiority die spent for its damage and the rider
    if (ex.maneuver && !this._manUsed) {
      const mk = 'res:' + ex.maneuver.res, have = u.uses.get(mk) || 0;
      // Relentless (Battle Master 15): the first maneuver of a turn rolls a d8 in place of a die from the pool
      const free = u.relentlessMan && u.relentSeq !== this.turnSeq;
      if (have > 0 || free) {
        manNow = true; this._manUsed = true;
        if (free) u.relentSeq = this.turnSeq; else u.uses.set(mk, have - 1);
        raw += rollDice(free ? '1d8' : '1' + ex.maneuver.die, this.R, r.crit); smTag += ' + ' + ex.maneuver.name + (free ? ' (Relentless)' : '');
      }
    }
    if (boltOn) { u.uses.set(boltKey, u.uses.get(boltKey) - (ex.bolt.cost || 1)); smTag += ' + ' + (ex.bolt.name || 'bolt'); boltFx = ex.bolt.effect || null; }
    if (slayed) { raw += rollDice(slayed.dice, this.R, r.crit); smTag += ' + ' + slayed.name; }
    if (ex.condDmg) for (const c of this.condDmgOn(u, t, ex.condDmg, r.adv)) raw += rollDice(c.dice, this.R, r.crit);
    if (ex.nearBonus && this.dist(u, t) <= ex.nearBonus.within) raw += rollDice(ex.nearBonus.dice, this.R, r.crit);     // "plus 3 (1d6) … if the target is within 15 feet"
    if (r.coinHit && r.coinHit.length) for (const cb of r.coinHit) { raw += rollDice(cb.hitDmg, this.R, r.crit); smTag += ' + ' + (cb.name || 'coin'); }   // Double Down's extra damage
    if (opt.extra) for (const xd of opt.extra) { raw += rollDice(xd.dice, this.R, r.crit); smTag += ' + ' + xd.name; }      // a held attack's far dice, the coin's (heldShot)
    if (u.followThrough) {
      // Follow Through: once a turn, the second hit on one target
      const ft = u.ftHits && u.ftHits.seq === this.turnSeq ? u.ftHits : (u.ftHits = { seq: this.turnSeq, n: {}, used: false });
      ft.n[t.uid] = (ft.n[t.uid] || 0) + 1;
      if (ft.n[t.uid] >= 2 && !ft.used) { ft.used = true; raw += rollDice(u.followThrough.dice, this.R, r.crit); smTag += ' + Follow Through'; }
    }
    if (u.meleeHitNoOA && this.current === u && (a._range || 5) <= 10 && !opt.oa) {
      // Trained Fighter: that creature gets no opportunity attack when it leaves this turn
      if (!u.mhHit || u.mhHit.seq !== this.turnSeq) u.mhHit = { seq: this.turnSeq, set: new Set() };
      u.mhHit.set.add(t.uid);
    }
    // custom mechanics on a hit (ext.traits, onHit: Sniper's Eye): extra dice in the same damage instance, doubled on a critical hit
    if (u.traits && u.traits.onHit) {
      const th = u.tHits && u.tHits.seq === this.turnSeq ? u.tHits : (u.tHits = { seq: this.turnSeq, n: {} });
      th.n[t.uid] = (th.n[t.uid] || 0) + 1;
      const hx = this.traitRun(u, 'onHit', { a, tgt: t, nth: th.n[t.uid], crit: r.crit, adv: r.adv, dis: r.dis });
      if (hx) for (const d of hx.dmg) { raw += rollDice(d.dice, this.R, r.crit); smTag += ' + ' + d.name; }
    }
    // Divine Smite (v2 only): decided now the hit is known, one damage instance with the weapon's, each part of its own type
    const sm = u.smiteSeq === this.turnSeq ? this.v2SmiteHit(u, a, t, r.crit, raw) : null;
    raw *= this.multBuff(u, 'damageMultiplier');
    let apart = 0;
    if (sm) {
      smTag += sm.tag;
      const sR = sm.raw * this.multBuff(u, 'damageMultiplier'), tmW = damageMultFor(a, t), tmS = damageMultFor(null, t, sm.type);
      if (sR > 0) this.learnType(t, { type: sm.type }, tmS);
      if (sm.replace) { raw = 0; apart = sR; }          // Lightning Arrow: instead of the shot's damage
      else if (tmW > 0) raw += sR * tmS / tmW; else apart = sR;
    }
    const dInfo = r.ignoreRes ? { attack: true, roll: true, crit: r.crit, a, ignoreRes: true } : { attack: true, roll: true, crit: r.crit, a };
    if (r.unseen) dInfo.unseen = true;                   // the target could not see it (srcUnseen, docs/custom-mechanics.md G)
    dealt = this.damage(u, t, Math.max(0, Math.floor(raw)), dInfo);
    // inside the weapon's instance the smite's type is not seen by damage(): a Regeneration it stops (radiant) is stopped here
    if (sm && sm.raw > 0 && t.regenStop && damageMultFor(null, t, sm.type) > 0 && t.regenStop.some(s => sm.type.indexOf(s) >= 0)) t.regenOff = true;
    if (apart > 0 && !t.dead) dealt +=this.damage(u, t, Math.floor(apart), { attack: true, crit: r.crit, type: sm.type });
    // Giant Slayer: a Strength save or Prone, after the damage
    if (slayed && slayed.prone && !t.dead && t.hp > 0 && !this.saveRoll(t, slayed.dc, u, 'str').success) { this.fallProne(t); this.ev('effect', `${t.name} is knocked down (${slayed.name}): Prone`, { uid: t.uid }); }
  }
  // Brutal Strike (Phase 15): the extra dice of the weapon's type on the hit that gave up its Advantage (its Hamstring Blow is below)
  if (r.brutal && r.hit && !t.dead) { dealt += this.damage(u, t, Math.floor(rollDice(u.brutal.dice, this.R, r.crit)), { attack: true, crit: r.crit, a }); smTag += ' + Brutal Strike'; }
  const tag = (r.adv ? ' (adv' + (r.fa === 'assassinate' ? ', Assassinate' : r.fa === 'vex' ? ', Vex' : r.fa === 'pack' ? ', Pack Tactics' : '') + ')' : r.dis ? ' (dis)' : '') + (sa ? ' + Sneak Attack' : '') + smTag;
  this.ev('attack', `${u.name} → ${t.name}: ${a.name}${tag}, ${r.total} vs AC ${r.ac} — ${r.crit && r.hit ? 'CRIT' : r.hit ? 'hit' : r.mirror ? 'image' : 'miss'}${r.hit ? `, ${dealt} damage` : ''}`,
    { uid: u.uid, target: t.uid, hit: r.hit, crit: r.crit && r.hit, dmg: dealt, ranged: this.dist(u, t) > 5, oa: !!opt.oa, far: r.far || undefined });     // far: past the normal range (undefined drops out of a saved log)
  this.hoist(at);
  // Hamstring Blow: its Speed 15 ft less for a round (a push would take it out of reach of the swings still to come)
  if (r.brutal && r.hit && !t.dead && t.hp > 0 && t.onBoard) { this.dropBuffs(t, b => b.id === 'brutal:hamstring'); this.addBuff(t, u, { id: 'brutal:hamstring', name: 'Hamstring Blow', ext: { speedBonus: -15 } }, { duration: '1 round' }); }
  // Acid Arrow's splash on a miss, its later acid on a hit; Ice Knife's burst either way
  if (ex.missHalf && !r.hit && !r.mirror && !t.dead) {
    const at3 = this.mark(), d = this.damage(u, t, Math.floor(rollDice(ex.wtDpr || a.dpr, this.R, false) / 2), { a });
    this.ev('attack', `${a.name} splashes ${t.name}, ${d} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: d, ranged: true });
    this.hoist(at3);
  }
  if (ex.later && r.hit) this.afterEffects(u, t, a);
  if (ex.burst && (r.hit || !ex.burst.hit)) this.burstAt(u, t, ex.burst, a.name, ex.dc || 13, a._spell && u.castLevel ? u.castLevel - a._spell.level : 0);
  if (agathys && !u.dead) {
    const at2 = this.mark();
    const d = this.damage(t, u, agathys.retaliate, { type: agathys.retaliateType || 'cold' });
    this.ev('attack', `${t.name}'s ${agathys.name} bites back at ${u.name}, ${d} damage`, { uid: t.uid, target: u.uid, hit: true, dmg: d });
    this.hoist(at2);
  }
  if (r.hit && a.riderEffect && (!ex.maneuver || manNow)) this.applyRider(u, t, a);     // a maneuver's rider only with its die
  if (r.hit && ex.onHit) this.onHitEffects(u, t, a, dealt);
  // Horde Breaker: once a turn, the same weapon again against another creature within 5 ft of the first
  if (u.hordeBreaker && !opt.cleave && this.current === u && u.hordeSeq !== this.turnSeq && gearWeapon(a) && !u.dead) {
    const o = this.enemiesOf(u).filter(e => e !== t && e.onBoard && this.alive(e) && !this.charmedBy(u, e) && this.dist(e, t) <= 5 && this.dist(u, e) <= Math.max(5, a._range || 5)).sort((p, q) => p.hp - q.hp)[0];
    if (o) { u.hordeSeq = this.turnSeq; this.ev('effect', `${u.name} breaks into the horde at ${o.name}`, { uid: u.uid, target: o.uid }); this.attackOnce(u, a, o, Object.assign({}, opt, { cleave: true })); }
  }
  // weapon masteries (docs/ai-v2.md "Phase 8", 2): Cleave on a melee hit, Graze on a miss
  if (r.hit && ex.onHit && ex.onHit.cleave && !opt.cleave && !u.dead) this.cleaveFrom(u, a, t, opt);
  if (!r.hit && !r.mirror && ex.onHit && ex.onHit.graze > 0 && !a.useSaves && !u.dead && !t.dead && t.onBoard) {
    const gt = this.mark(), gd = this.damage(u, t, ex.onHit.graze, { a, type: ex.damageType && ex.damageType.indexOf('+') < 0 ? ex.damageType : undefined });
    this.ev('attack', `${u.name} grazes ${t.name} (${a.name}), ${gd} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: gd, ranged: this.dist(u, t) > 5 });
    this.hoist(gt);
  }
  // a bolt with an effect (Chain Bolts): speed halved until the end of the target's next turn
  if (boltFx && boltFx.slowHalf && !t.dead) {
    this.addBuff(t, u, { id: 'chain:' + u.uid, name: 'Chain bolt', ext: { speedMult: 0.5 } }, { duration: 'until the end of its next turn' }, { endTurn: (t.turnNo || 0) + 1 });
    this.ev('effect', `${t.name}'s speed is halved until the end of its next turn`, { uid: t.uid });
  }
  if (r.hit && ex.leap) this.leap(u, a, t, opt);
  if (!r.hit && u.traits && u.traits.onMiss) this.traitRun(u, 'onMiss', { a, tgt: t });
  this.afterHitExt(u, t, a, r.hit);
  if (r.hit && a.ext && a.ext.attach && !t.dead && t.hp > 0 && !u.dead && (!u.attachedTo || u.attachedTo === t.uid)) this.attachOn(u, t, a.ext.attach, r.adv && !r.dis);     // Crush
  // Ancestral Protectors: the first creature it hits on its turn while raging
  if (u.protectors && r.hit && this.current === u && u.protSeq !== this.turnSeq && !t.dead && t.team !== u.team && rageBonus(u) > 0) {
    u.protSeq = this.turnSeq; t.protBy = { uid: u.uid, turn: u.turnNo || 0 };
    this.ev('effect', `${t.name} is hounded by ${u.name}'s ancestral protectors: Disadvantage on attacks at anyone else, who resist its damage`, { uid: u.uid, target: t.uid });
  }
  // Great Weapon Master's Hew (docs/ai-v2.md "Phase 9"): a critical hit or a kill with a melee weapon on its own turn, the bonus action still free: one more attack
  if (u.hew && r.hit && (r.crit || t.hp <= 0) && !opt.hew && !opt.oa && !opt.counter && !opt.inside && this.current === u && u.freeBonusSeq === this.turnSeq && u.smoteSeq !== this.turnSeq &&
      (a._range || 5) <= 10 && isAttackAction(a) && !u.dead && u.hp > 0) this.hewFrom(u, a, t);
  // Rampage: a creature dropped by a melee attack on its own turn; the move and the attack come once the action is over (rampageGo, encounter.js)
  if (u.rampage && r.hit && t.hp <= 0 && !opt.oa && !opt.counter && !opt.inside && this.current === u && (a._range || 5) <= 15) u.rampDrop = this.turnSeq;
  // the damage of a nonmagical melee hit sent back: a save against that much, and its attacker takes the same (ext.reflectHurt)
  if (t.reflectHurt && r.hit && dealt > 0 && !opt.inside && (a._range || 5) <= 15 && !magicSource(a) && !(ex.magicWeapon) && !t.dead && t.hp > 0 && !u.dead) {
    const s = this.saveRoll(t, dealt, u, t.reflectHurt.ability);
    if (s.success) {
      const m2 = this.mark(), d2 = this.damage(t, u, dealt, { type: t.reflectHurt.type });
      this.showRule(t, 'reflectHurt');
      this.ev('attack', `${t.name}'s ${t.reflectHurt.name} sends the blow back: ${d2} damage to ${u.name}`, { uid: t.uid, target: u.uid, hit: d2 > 0, dmg: d2 });
      this.hoist(m2);
    }
  }
  if (!r.hit && t.reflect && !opt.inside && !this.meleeSwing(u, t, a)) this.reflectBack(u, a, t);
  // Sentinel's Guardian: a foe that hits someone else beside a Sentinel draws its opportunity attack (this.sentinels: per fight, null with none)
  if (r.hit && this.sentinels && !opt.oa && !opt.counter && !opt.inside && !u.dead && u.onBoard) this.sentinelStrike(u, t);
  // Phase 15 (docs/ai-v2.md "Step 9"): Studied Attacks (a miss: Advantage on its next attack roll at that creature until the end of its next turn),
  // Eldritch Strike (a weapon hit: Disadvantage on the target's next save against its spells, as long), Soul of Vengeance (the vowed foe's attack roll)
  if (u.studied && !r.hit && !opt.inside && t.team !== u.team) u.studyOn = { uid: t.uid, until: (u.turnNo || 0) + 1 };
  if (u.eldritchStrike && r.hit && !opt.inside && !a._spell && !a.useSaves && !t.dead) t.eStrike = { by: u.uid, until: (u.turnNo || 0) + 1 };
  if (this.vengers && !opt.inside && !u.dead && u.onBoard) this.vengeance(u);
  if (!r.hit && !opt.inside && !a.useSaves && (a._range || 5) <= 10 && !u.dead && u.onBoard) this.counterAttack(t, u, 'riposte');
  if (this.trigN && !opt.inside && !a.useSaves && !u.dead && u.onBoard) this.trigRoll(u, t, r.hit, (a._range || 5) <= 10);
  // Give: the move after the halved hit, once the hit is over (damage, core.js)
  if (t.shiftAfter) { const s = t.shiftAfter; t.shiftAfter = null; if (!t.dead && t.hp > 0) this.freeShift(t, s.ft, { why: s.why }); }
  if (this.heldN && !opt.inside && !u.dead && u.onBoard) this.heldTrig(u, 'attack');      // "immediately after a creature … makes an attack" (Held Shot)
  return r;
};
Sim.prototype.hewFrom = function (u, a, t) {
  const reach = Math.max(5, a._range || 5);
  const o = t.hp > 0 && !t.dead && t.onBoard ? t : this.enemiesOf(u).filter(e => e.onBoard && e.hp > 0 && !e.dead && !this.charmedBy(u, e) && this.dist(u, e) <= reach).sort((p, q) => p.hp - q.hp)[0];
  if (!o) return;
  u.freeBonusSeq = 0; u.smiteSeq = 0; u.smoteSeq = this.turnSeq;           // the bonus action is spent (smoteSeq: "spent on the hits", read before a Hide after)
  this.ev('effect', `${u.name} hews on (Great Weapon Master, bonus action)`, { uid: u.uid, target: o.uid });
  this.attackOnce(u, Object.assign({}, a, { name: a.name.replace(/ ×\d+.*$/, '') + ' (Hew)', targets: 1 }), o, { hew: true });
};
/* Soul of Vengeance (Oath of Vengeance 15): right after the creature under its Vow of Enmity makes an attack roll, a melee attack at it on the reaction */
Sim.prototype.vengeance = function (att) {
  for (const p of this.vengers) {
    if (p === att || p.team === att.team || !p.vowOn || p.dead || p.hp <= 0 || !p.onBoard || !p.reaction) continue;
    if (p.buffs.some(b => b.vow && b.mark === att.uid)) { this.counterAttack(p, att, 'vengeance'); return; }
  }
};
Sim.prototype.sentinelStrike = function (att, tgt) {
  for (const e of this.sentinels) {
    if (e === tgt || e.team === att.team || e.dead || e.hp <= 0 || !e.onBoard || !e.reaction || this.incap(e) || this.charmedBy(e, att) || this.dist(e, att) > 5) continue;
    const atk = e.actions.find(x => x.type === 'atk' && !x.useSaves && x.actionSlot === 0 && (x._range || 5) <= 10 && !(x.ext && x.ext.swallow));
    if (!atk) continue;
    e.reaction = false;
    this.ev('oa', `${e.name} strikes ${att.name} for attacking ${tgt.name} (Sentinel)`, { uid: e.uid, target: att.uid });
    this.attackOnce(e, Object.assign({}, atk, { targets: 1 }), att, { oa: true });
    return;
  }
};
/* Riposte / Brace: a reaction that answers with one melee attack (ext.riposte or ext.brace: { bonus: '1d10' }) */
/* how much of e's damage is struck in melee, as u reads it: open, the best melee action against the best ranged one; otherwise only what has been seen of its reach */
Sim.prototype.meleeShare = function (u, e) {
  if (this.kOf(u, e)) return this.kReach(u, e) <= 10 ? 1 : 0;
  let m = 0, r = 0;
  for (const o of e.actions) {
    if (o.type !== 'atk' || o.actionSlot !== 0 || (o.ext && (o.ext.swallow || o.ext.wtOnly))) continue;
    const d = avgDice((o.ext && o.ext.wtDpr) || o.dpr) * (o.useSaves ? 1 : Math.max(1, o.targets || 1));
    if ((o._range || 5) <= 10) m = Math.max(m, d); else r = Math.max(r, d);
  }
  return m + r > 0 ? m / (m + r) : 1;
};
/* a readied attack (the Ready action, docs/ai-v2.md): the first foe to come into reach takes one swing, on the reaction */
Sim.prototype.readyStrike = function (e, u) {
  const rd = e.readied;
  if (!rd || !e.reaction || e.dead || e.hp <= 0 || this.incap(e) || !e.onBoard) return false;
  e.readied = null; e.reaction = false;
  this.ev('react', `${e.name}'s readied attack: ${u.name} comes into reach`, { uid: e.uid, target: u.uid });
  if (rd.a.man) { this.manDo(e, rd.a, { targets: [u], one: true }); return true; }      // a readied Grapple: one try, no other swings (docs/ai-v2.md "Answers to a burrower")
  const strike = Object.assign({}, rd.a, { targets: 1 });
  this.attackOnce(e, strike, u, { counter: true });
  return true;
};
Sim.prototype.counterAttack = function (t, u, kind) {
  if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t) || !t.onBoard || t.team === u.team) return false;
  const x = t.actions.find(y => y.actionSlot === 4 && y.ext && y.ext[kind] && this.usable(t, y) && this.condOk(t, y));
  if (!x) return false;
  const melee = t.actions.filter(o => o.type === 'atk' && !o.useSaves && o.actionSlot === 0 && (o._range || 5) <= 10 && !(o.ext && (o.ext.swallow || o.ext.resource)))
    .map(o => ({ o, per: avgDice((o.ext && o.ext.wtDpr) || o.dpr) }))
    .filter(m => this.dist(t, u) <= Math.max(5, m.o._range || 5));
  if (!melee.length) return false;
  const best = melee.sort((p, q) => q.per - p.per)[0].o;
  t.reaction = false; this.spend(t, x);
  const bonus = x.ext[kind].bonus;
  const strike = Object.assign({}, best, { name: x.name, targets: 1, dpr: bonus ? cleanDiceE(best.dpr + ' + ' + bonus) : best.dpr, ext: Object.assign({}, best.ext, { wtDpr: undefined }) });
  this.ev('react', kind === 'riposte' ? `${t.name} ripostes as ${u.name} misses` : kind === 'retaliate' ? `${t.name} retaliates against ${u.name}` : kind === 'vengeance' ? `${t.name} strikes back at ${u.name} (Soul of Vengeance)` : `${t.name} braces as ${u.name} comes into reach`, { uid: t.uid, target: u.uid });
  this.attackOnce(t, strike, u, { counter: true });
  return true;
};
function cleanDiceE(s) { return String(s).replace(/\s+/g, ' ').replace(/\s*\+\s*/g, ' + ').trim(); }
/* Cleave (2024 weapon mastery): after a melee hit, one more attack at a second creature within 5 ft of the first and in reach, once a turn; no ability modifier on its damage */
Sim.prototype.cleaveFrom = function (u, a, t, opt) {
  if (u.cleaveSeq === this.turnSeq || (a._range || 5) > 10) return;
  const reach = Math.max(5, a._range || 5);
  const o = this.enemiesOf(u).filter(e => e !== t && e.onBoard && this.alive(e) && !this.charmedBy(u, e) && this.dist(e, t) <= 5 && this.dist(u, e) <= reach).sort((p, q) => p.hp - q.hp)[0];
  if (!o) return;
  u.cleaveSeq = this.turnSeq;
  this.ev('effect', `${u.name} cleaves on to ${o.name}`, { uid: u.uid, target: o.uid });
  this.attackOnce(u, Object.assign({}, a, { name: a.name + ' (Cleave)', dpr: diceOnly(a.ext && a.ext.wtDpr || a.dpr), targets: 1, ext: Object.assign({}, a.ext, { wtDpr: undefined, seq: undefined, onHit: Object.assign({}, a.ext.onHit, { cleave: undefined }) }) }), o, Object.assign({}, opt, { cleave: true }));
};
/* ext.onHit: { vex, slow: ft, noReactions, splash: { dmg, range } } */
Sim.prototype.onHitEffects = function (u, t, a, dealt) {
  const oh = a.ext.onHit;
  if (oh.vex && dealt > 0 && !t.dead) u.vex = { t: t.uid, turn: u.turnNo || 0 };   // lasts until the end of the attacker's next turn
  if (oh.slow && !oh.slowCap && !t.dead) this.addBuff(t, u, { id: 'slow:' + u.uid, name: 'Slowed', ext: { speedBonus: -oh.slow } }, { duration: '1 round' });
  // a slow that stacks to a cap ("This reduction stacks, to a maximum of 20 feet": Hobble; docs/ai-v2.md "Violana Minuzzi"): one buff per source, its
  // reduction raised by each hit up to the cap, lasting until the end (or the start) of the target's next turn from the last hit
  if (oh.slow && oh.slowCap && !t.dead) {
    const id = 'slowcap:' + u.uid, was = t.buffs.find(b => b.id === id), now = Math.min(oh.slowCap, (was ? was.slowFt || 0 : 0) + oh.slow);
    if (was) this.dropBuffs(t, b => b === was);
    const end = oh.slowLasts === 'startNext' ? { startTurn: (t.turnNo || 0) + 1 } : { endTurn: (t.turnNo || 0) + 1 };
    this.addBuff(t, u, { id, name: 'Hobbled', ext: { speedBonus: -now } }, { duration: oh.slowLasts === 'startNext' ? 'until the start of its next turn' : 'until the end of its next turn' }, end);
    const nb = t.buffs.find(b => b.id === id);
    if (nb) nb.slowFt = now;
    this.ev('effect', `${t.name}'s speed is ${now} ft lower until the ${oh.slowLasts === 'startNext' ? 'start' : 'end'} of its next turn`, { uid: t.uid });
  }
  // "the target can't make opportunity attacks against Violana until the start of its next turn" (Pistol Whip; oaBarred, core.js)
  if (oh.noOAvs && !t.dead) { (t.noOAvs = t.noOAvs || {})[u.uid] = true; this.ev('effect', `${t.name} can't make opportunity attacks against ${u.name} until its next turn`, { uid: t.uid }); }
  if (oh.slowHalf && !t.dead) this.addBuff(t, u, { id: 'halfspeed:' + u.uid, name: 'Speed halved', ext: { speedMult: 0.5 } }, { duration: 'until the end of its next turn' }, { endTurn: (t.turnNo || 0) + 1 });   // "Speed is halved until the end of its next turn"
  // "the target can't regain hit points until the start of its next turn" (ext.onHit.noHeal: 'start' | 'end' of the attacker's next turn, 'fight';
  // healSave: only when that save fails)
  if (oh.noHeal && !t.dead && !(oh.healSave && this.saveRoll(t, oh.healSave.dc, u, oh.healSave.ab, { magic: magicSource(a) }).success)) {
    if (oh.noHeal === 'end') this.anySrcEnd = true;
    this.addBuff(t, u, { id: 'noheal:' + u.uid, name: a.name, ext: { noHeal: true } }, { duration: oh.noHeal === 'start' ? '1 round' : 'entire encounter' }, oh.noHeal === 'end' ? { srcEnd: (u.turnNo || 0) + 1 } : null);
    this.ev('effect', `${t.name} can't regain hit points (${a.name})`, { uid: t.uid });
  }
  if (oh.concDis && !t.dead) this.addBuff(t, u, { id: 'concdis:' + u.uid, name: a.name, ext: { concDis: true } }, { duration: 'until the end of its next turn' }, { endTurn: (t.turnNo || 0) + 1 });   // Disadvantage on Concentration saves
  if (oh.nextAdv) u.vex = { any: true, turn: (u.turnNo || 0) - (oh.nextAdv === 'turn' ? 1 : 0) };   // Advantage on its next attack roll, whoever it is at (the Pirate Captain's Rapier)
  if (oh.noReactions && !t.dead) t.reaction = false;
  // Thorn Whip: pulled up to 10 ft toward the caster (Large or smaller); Dissonant Whispers: its Reaction, away at its speed (no opportunity attacks here)
  // (pullSave: a statblock's pull behind a save)
  if (oh.pull && !t.dead && t.onBoard && sizeIdx(t.size, 2) <= sizeIdx('Large', 3) && !(oh.pullSave && this.saveRoll(t, oh.pullSave.dc, u, oh.pullSave.ab, { magic: magicSource(a) }).success)) this.push(u, t, -Math.min(oh.pull, Math.max(0, this.dist(u, t) - 5)));
  if (oh.flee && !t.dead && t.onBoard && t.reaction && !this.incap(t) && this.speedOf(t) > 0) { t.reaction = false; this.push(u, t, this.speedOf(t)); }
  // Topple: a Constitution save or Prone (docs/ai-v2.md "Phase 8", 2)
  if (oh.topple && !t.dead && t.onBoard && !this.has(t, ['Prone'])) {
    const ts = this.saveRoll(t, oh.topple.dc, u, 'con');
    if (ts.success) this.ev('save', `${t.name} stays on its feet (Topple ${ts.total} vs DC ${oh.topple.dc})`, { uid: t.uid });
    else { this.fallProne(t); this.ev('effect', `${t.name} is toppled (${a.name}): Prone`, { uid: t.uid }); }
  }
  // a curse (Rotting Fist; docs/ai-v2.md "The last of the SRD", 5): it regains no hit points until the run ends (heal, the rests); dropped to 0 by
  // the attack, it dies and turns to dust (no death saves, no revival)
  if (oh.curse) {
    if (oh.curse.dust && t.hp <= 0 && dealt > 0) { t.dust = true; if (!t.dead) this.kill(t, u, 'turned to dust'); this.ev('effect', `${t.name} turns to dust (${a.name})`, { uid: t.uid }); }
    else if (!t.dead && !t.curse && !(oh.curse.save && this.saveRoll(t, oh.curse.save.dc, u, oh.curse.save.ab, { magic: magicSource(a) }).success)) { t.curse = oh.curse; this.ev('effect', `${t.name} is cursed (${a.name}): it can't regain hit points`, { uid: t.uid }); }
  }
  // the Hit Point maximum drops by the damage taken (Life Drain; ext.onHit.maxDrain: the share of it, a typed part of the hit), until the day's end
  // (drainSave: the 2014 wording's "must succeed on a DC 13 Constitution saving throw or its hit point maximum is reduced": only if that save fails)
  if (oh.maxDrain && dealt > 0 && !(oh.drainSave && this.saveRoll(t, oh.drainSave.dc, u, oh.drainSave.ab, { magic: magicSource(a) }).success)) {
    const cut = Math.max(0, Math.round(dealt * (+oh.maxDrain || 1)));
    if (cut) { t.maxHp = Math.max(1, t.maxHp - cut); if (t.hp > t.maxHp) t.hp = t.maxHp; this.ev('effect', `${t.name}'s Hit Point maximum drops by ${cut} (${a.name})`, { uid: t.uid }); }
  }
  // an ability score lowered (the Shadow's Draining Swipe; save: only when that save fails), a bonus on its own next attack roll
  // (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained")
  const sd = oh.scoreDrain;
  if (sd && !t.dead && !(sd.save && this.saveRoll(t, sd.save.dc, u, sd.save.ab, { magic: magicSource(a) }).success)) this.drainScore(u, t, sd, a.name);
  if (oh.refresh && !u.dead) { const back = this.refreshUses(u, oh.refresh); if (back.length) this.ev('effect', `${u.name} regains the use of ${back.join(', ')} (${a.name})`, { uid: u.uid }); }
  if (oh.nextHit) this.nextHitAdd(u, oh.nextHit, a.name, u, false);
  // drain (Vampiric Touch: true, the whole damage; the vampire's Bite: its Necrotic share)
  if (oh.drain && dealt > 0 && !u.dead) { const back = oh.drain === true ? dealt : Math.round(dealt * (+oh.drain || 1)); this.heal(u, u, back, false); this.ev('heal', `${u.name} drains ${back} HP`, { uid: u.uid, target: u.uid }); }
  // a push (pushSave: only if that save fails; pushOnRider: applyRider does it, with the save that gives the condition)
  if (oh.push && !oh.pushOnRider && !t.dead && t.onBoard && !(oh.pushSave && this.saveRoll(t, oh.pushSave.dc, u, oh.pushSave.ab, { magic: magicSource(a) }).success)) this.pushOn(u, t, oh);
  if (oh.burning && !t.dead) this.setBurning(t, u, oh.burning);       // "If the target is a creature …, it starts burning" (docs/ai-v2.md "Burning and jumps")
  if (oh.dot && !t.dead) {
    const k = a._spell && u.castLevel ? u.castLevel - a._spell.level : 0;
    const dice = [oh.dot.dice || oh.dot].concat(k > 0 && oh.dot.upcast ? Array(k).fill(oh.dot.upcast) : []).join(' + ');
    this.addBuff(t, u, a, { duration: 'entire encounter' }, { dot: dice });
  }
  if (oh.splash) {
    const o = this.enemiesOf(u).find(e => e !== t && e.onBoard && this.alive(e) && this.dist(e, t) <= (oh.splash.range || 5));
    if (o) {
      const at = this.mark();
      const d = this.damage(u, o, Math.max(0, Math.floor(rollDice(oh.splash.dmg, this.R, false))), { a, type: oh.splash.type || undefined });
      this.ev('attack', `${a.name} leaps to ${o.name}, ${d} damage`, { uid: u.uid, target: o.uid, hit: true, dmg: d, ranged: true });
      this.hoist(at);
    }
  }
};
/* ext.onHit's push, within its size limit */
Sim.prototype.pushOn = function (u, t, oh) {
  if (!t.dead && t.onBoard && sizeIdx(t.size, 2) <= sizeIdx(oh.pushMaxSize || 'Huge', 4)) this.push(u, t, oh.push);
};
/* forced movement: straight away from the source, stopping at walls, creatures and the map edge.
   No opportunity attacks; a drop of 10 ft or more means falling damage (1d6 per 10 ft) and landing prone. */
/* where a push would take t, without moving it: { path, x, y, drop } (drop: squares of height fallen; 2 or more is a fall). push() and the AI's
   estimate of a push (v2PushValue) both read it */
Sim.prototype.pushPath = function (src, t, ft) {
  // straight away from the nearest part of the pusher's body (a big pusher doesn't shove sideways what stands in front of it)
  const tn = t.n || 1, sn = src.n || 1;
  const toward = ft < 0 ? -1 : 1;          // a pull is a push the other way
  const dx = gapAxis(t.x, tn, src.x, sn) ? Math.sign(t.x - src.x) * toward : 0, dy = gapAxis(t.y, tn, src.y, sn) ? Math.sign(t.y - src.y) * toward : 0;
  const path = [];
  let cx = t.x, cy = t.y;
  if (dx || dy) for (let i = 0; i < Math.round(Math.abs(ft) / 5); i++) {
    const nx = cx + dx, ny = cy + dy;
    if (!this.fits(t, nx, ny)) break;
    if (dx && dy && this.T.any && this.T.wall[nx + cy * this.W] && this.T.wall[cx + ny * this.W]) break;      // no slipping between two walls
    if (!t.fly && this.T.anyH && this.hAt(nx, ny) > this.hAt(cx, cy)) break;     // can't be shoved up a ledge
    cx = nx; cy = ny; path.push({ x: nx, y: ny });
  }
  return { path, x: cx, y: cy, drop: path.length && this.T.anyH && !t.fly ? this.hAt(t.x, t.y) - this.hAt(cx, cy) : 0 };
};
Sim.prototype.push = function (src, t, ft) {
  if (this.anyMount && t.mountedOn) this.dismount(t, 'pushed out of the saddle', false, true);      // a rider pushed comes off (Phase 11)
  const from = { x: t.x, y: t.y }, pp = this.pushPath(src, t, ft), path = pp.path;
  if (!path.length) return;
  t.x = pp.x; t.y = pp.y;
  this.boardChanged();
  if (t.sqN || t.n > 1) this.squeezeSet(t);      // out of a gap it is whole again
  this.ev('move', `${t.name} is pushed ${path.length * 5} ft`, { uid: t.uid, path, from });
  if (this.anyAttach) { if (t.attachedTo && this.dist(t, this.byId[t.attachedTo]) > 5) this.detach(t, 'pushed off'); this.attachFollow(t); }
  if (this.anyMount && t.rider) { const r = this.byId[t.rider]; if (r && this.keepSeat(r, 'its mount is shoved')) this.mountSync(t); }     // the mount moved against its will: DC 10 Dex or fall off
  if (this.arcN) this.arcCheck();
  for (const o of this.units) if (o.grappledBy && (o.grappledBy === t.uid || o === t)) {
    const g = o === t ? this.byId[t.grappledBy] : t;
    if (g && this.dist(o, g) > this.gripRange(o)) { o.grappledBy = null; o.grappleInfo = null; this.ev('effect', `${o.name} is no longer grappled`, { uid: o.uid }); }
  }
  const drop = this.T.anyH && !t.fly ? this.hAt(from.x, from.y) - this.hAt(t.x, t.y) : 0;
  if (drop >= 2) {
    const d = this.damage(src, t, Math.floor(rollDice(Math.floor(drop / 2) + 'd6', this.R, false)), { type: 'bludgeoning' });
    this.fallProne(t);
    this.ev('effect', `${t.name} falls ${drop * 5} ft (${d} damage) and lands prone`, { uid: t.uid, dmg: d });
  }
  if (this.T.anyHz) this.hazardHit(t);      // pushed into fire, acid or lava
};
/* Chromatic Orb: doubles on the damage dice make it leap to a new target, up to once per slot level */
Sim.prototype.leap = function (u, a, t, opt) {
  const L = a.ext.leap, max = (a._spell && u.castLevel) || L.max || 1;
  const done = (opt && opt.leapDone) || new Set([t.uid]);
  if (done.size > max) return;
  if (!opt || !opt.doubles) return;
  const next = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && !done.has(e.uid) && this.dist(e, t) <= (L.range || 30) && this.losU(t, e));
  if (!next.length) return;
  const nt = this.orderBySelector(next, a.target)[0];
  done.add(nt.uid);
  this.ev('effect', `${a.name} rolled doubles and leaps ${this.dist(t, nt)} ft from ${t.name} to ${nt.name}`, { uid: u.uid, target: nt.uid, from: t.uid });
  this.attackOnce(u, Object.assign({}, a, { name: a.name + ' (leap)' }), nt, Object.assign({}, opt, { leapDone: done }));
};
Sim.prototype.rollBuffDamage = function (u, crit, vs) {
  let t = 0;
  for (const b of liveBuffs(u)) if (b.data.damage !== undefined && b.data.damage !== '' && !('mark' in b && (!vs || b.mark !== vs.uid))) t += rollDice(b.data.damage, this.R, crit);
  return t;
};
/* how far a failed save missed its DC (an auto-fail: by any amount) */
const failBy = (s, dc) => s.autoFail || !(s.total >= 0) ? 99 : dc - s.total;
/* a save failed by 5 or more (ext.by5 = { condition, also, duration, wake }; docs/ai-v2.md "The last of the SRD", 1): the worse condition, each further
   one beside it as its own buff (so the worse one can end on damage, wake, while the rest stays) */
Sim.prototype.byFiveOn = function (u, t, a, b5, extra) {
  for (const c of b5.also || []) this.addBuff(t, u, { id: a.id + ':' + c, name: a.name, ext: {} }, { duration: b5.duration, condition: c }, extra);
  this.addBuff(t, u, { id: a.id, name: a.name, ext: Object.assign({}, b5.wake ? { endsOnDamage: true } : {}, b5.prone ? { prone: true } : {}, b5.confuse ? { confuse: b5.confuse } : {}) }, { duration: b5.duration, condition: b5.condition }, extra);
  this.ev('effect', `${t.name} fails by 5 or more against ${a.name}: ${[b5.condition].concat(b5.also || []).join(', ')}`, { uid: t.uid });
};
Sim.prototype.applyRider = function (u, t, a, by) {
  if (t.dead) return;
  const re = a.riderEffect;
  const rab = a.ext && (a.ext.riderSave || a.ext.saveAbility);
  // a save spell's rider that repeats its save keeps the spell's own DC for the repeats (dc 99 means "no second save to take it on")
  const keepDc = re.dc >= 99 && a.useSaves && re.buff && re.buff.duration === 'repeat the save each round' ? Number(avgDice(a.toHit)) : re.dc;
  let miss = by || 0;
  if (re.dc < 99) {
    this._saveStakes = re.buff && DANGER_CONDS.includes(re.buff.condition) ? 1 : 0; this._saveA = a;
    this._saveCond = re.buff && re.buff.condition;
    const s = this.saveRoll(t, re.dc, u, rab);
    this._saveStakes = 0; this._saveCond = null; this._saveA = null;
    if (s.success) { this.ev('save', `${t.name} resists ${a.name}'s effect (${s.total} vs DC ${re.dc})`, { uid: t.uid }); return; }
    miss = failBy(s, re.dc);
  }
  if (a.ext && a.ext.by5 && miss >= 5) { this.byFiveOn(u, t, a, a.ext.by5, { dc: keepDc, saveAbility: rab }); return; }
  this.addBuff(t, u, a, re.buff, { dc: keepDc, saveAbility: rab });
  this.ev('effect', `${t.name} is affected by ${a.name}${re.buff.condition ? ': ' + re.buff.condition : ''}`, { uid: t.uid });
  const oh = a.ext && a.ext.onHit;
  if (oh && oh.pushOnRider) this.pushOn(u, t, oh);
};
Sim.prototype.afterHitExt = function (u, t, a, hit) {
  const ex = a.ext || {};
  if (!hit || t.dead) return;   // a creature knocked to 0 can still be grabbed or swallowed
  // (grapple.save: "must succeed on a DC 15 Strength saving throw or be grappled": the hit alone does not hold it)
  if (ex.grapple && !t.grappledBy && !t.swallowedBy && sizeIdx(t.size, 2) <= sizeIdx(ex.grapple.maxSize, 2) && !this.immuneTo(t, 'grappled') &&
      !(ex.grapple.save && this.saveRoll(t, ex.grapple.save.dc, u, ex.grapple.save.ab, { magic: magicSource(a) }).success)) {
    let ok = true;
    if (typeof ex.grapple.dc === 'number') ok = !this.saveRoll(t, ex.grapple.dc, u, 'strdex', { magic: magicSource(a) }).success;
    if (ok) {
      t.grappledBy = u.uid; this.anyGrapple = true;
      t.grappleInfo = { escapeDC: ex.grapple.escapeDC || 10, restrains: ex.grapple.restrains !== false, name: a.name, range: Math.max(5, Math.min(10, a._range || 5)) };
      if (ex.grapple.dot) t.grappleInfo.dot = ex.grapple.dot;        // damage at the start of each of its turns while it is held (encounter.js turn)
      if (ex.grapple.noSpells) t.grappleInfo.noSpells = true;      // "Until the grapple ends, the target can't cast spells with a Verbal component" (core.js usable)
      if (ex.grapple.escDis) t.grappleInfo.escDis = true;          // "Ability checks made to escape this grapple have Disadvantage" (the Mimic's Pseudopod)
      this.ev('effect', `${t.name} is grappled by ${u.name}${t.grappleInfo.restrains ? ' and restrained' : ''}`, { uid: t.uid });
      if (t.alt > 0 && !(u.alt > 0)) this.fallCheck(t);
      // a condition that lasts as long as the grip, behind its own save (docs/ai-v2.md "Fanmade statblocks")
      const gc = ex.grapple.cond;
      if (gc && t.hp > 0 && !this.immuneTo(t, gc.name)) {
        this._saveStakes = DANGER_CONDS.includes(gc.name) ? 1 : 0; this._saveA = a; this._saveCond = gc.name;
        const s = this.saveRoll(t, gc.dc, u, gc.ab, { magic: magicSource(a) });
        this._saveStakes = 0; this._saveCond = null; this._saveA = null;
        if (!s.success && t.grappleInfo) {
          t.grappleInfo.cond = gc.name;
          this.ev('effect', `${t.name} is affected by ${a.name}: ${gc.name} while the grapple lasts`, { uid: t.uid });
          if (t.concentrating && this.incap(t)) this.endConcentration(t, 'incapacitated');
        }
      }
    }
  }
  if (ex.swallow && t.grappledBy === u.uid) this.swallowUp(u, t, ex.swallow);
  // a hit that swallows with no grab first, behind its own save (ext.onHit.swallow { dc, ab }; docs/ai-v2.md "Fanmade statblocks, round 2")
  const os = ex.onHit && ex.onHit.swallow;
  if (os && !t.swallowedBy && t.onBoard && (u.inside || []).length < (os.capacity || 1) && sizeIdx(t.size, 2) <= sizeIdx(os.maxSize, 2)) {
    if (!os.dc) { this.swallowUp(u, t, os); return; }         // (no save is given)
    this._saveStakes = 1; this._saveA = a;
    const s = this.saveRoll(t, os.dc, u, os.ab, { magic: magicSource(a) });
    this._saveStakes = 0; this._saveA = null;
    if (s.success) this.ev('save', `${t.name} is not swallowed by ${u.name} (${s.total} vs DC ${os.dc})`, { uid: t.uid });
    else this.swallowUp(u, t, os);
  }
};
Sim.prototype.swallowUp = function (u, t, info) {
  if (u.inside.length >= (info.capacity || 1)) return;
  t.grappledBy = null; t.grappleInfo = null;
  this.mountOff(t, 'its mount is swallowed');
  t.swallowedBy = u.uid; t.swallowInfo = info; t.onBoard = false; this.boardChanged();
  u.inside.push(t.uid);
  this.ev('swallow', `${u.name} swallows ${t.name}!`, { uid: u.uid, target: t.uid });
};
Sim.prototype.expel = function (w, v, why) {
  if (!v) return;
  w.inside = w.inside.filter(x => x !== v.uid);
  v.swallowedBy = null; v.swallowInfo = null; v.onBoard = true;
  // land in the nearest free square
  let best = null, bd = Infinity;
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
    const x = w.x + dx, y = w.y + dy;
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) continue;
    if ((this.occupant(x, y, v.n) && !(w.dead && x === w.x && y === w.y)) || this.isWall(x, y)) continue;
    const d = Math.max(Math.abs(dx), Math.abs(dy)) + this.R() * 0.1;
    if (d < bd) { bd = d; best = { x, y }; }
  }
  if (best) { v.x = best.x; v.y = best.y; }
  this.boardChanged();
  this.fallProne(v);
  this.ev('expel', why === 'freed' ? `${v.name} crawls out of ${w.name}` : `${w.name} regurgitates ${v.name}, who lands prone`, { uid: v.uid, target: w.uid });
};

Sim.prototype.doAction = function (u, a, plan, opt) {
  if (a.ext && a.ext.order) return this.orderDo(u, a, plan);     // a command to an ally (Orders; docs/custom-mechanics.md G)
  // "The porter then regains any expended uses of its songs" (ext.refresh = { what: [names] | 'all', n }; refreshUses, traits.js), once the action is done
  if (a.ext && a.ext.refresh && plan && plan.targets && plan.targets.length) {
    const r = this.doAction(u, Object.assign({}, a, { ext: Object.assign({}, a.ext, { refresh: null }) }), plan, opt);
    if (!u.dead && u.hp > 0) {
      const back = this.refreshUses(u, a.ext.refresh);
      if (back.length) this.ev('effect', `${u.name} regains the use of ${back.join(', ')} (${a.name})`, { uid: u.uid });
    }
    return r;
  }
  // "…it uses Consume Memories and regains 5 (1d10) Hit Points" (ext.selfHeal, Psychic Drain; docs/ai-v2.md "Monsters that do weirder things", 2)
  if (a.ext && a.ext.selfHeal && plan && plan.targets && plan.targets.length) {
    const r = this.doAction(u, Object.assign({}, a, { ext: Object.assign({}, a.ext, { selfHeal: null }) }), plan, opt);
    if (!u.dead && u.hp > 0) { const amt = rollDice(a.ext.selfHeal, this.R, false), was = u.hp; this.heal(u, u, amt, false); if (this.record) this.ev('heal', `${u.name} regains ${u.hp - was} HP (${a.name})`, { uid: u.uid, target: u.uid }); }
    return r;
  }
  if (this.heldN && !a.man) {         // held attacks go off immediately after a creature casts a spell or uses an object (heldTrig; docs/ai-v2.md "Violana Minuzzi")
    const r = this.tWatch ? (() => { try { return this.doActionMain(u, a, plan, opt); } finally { this.tSaw(u, a); } })() : this.doActionMain(u, a, plan, opt);
    const kind = a._spell || (a.ext && a.ext.innateSpell) ? 'spell' : a.ext && (a.ext.item || a.ext.potion) ? 'object' : '';
    if (kind && !u.dead && u.onBoard) this.heldTrig(u, kind);
    return r;
  }
  if (!this.tWatch) return this.doActionMain(u, a, plan, opt);
  // a creature that watches for abilities it has not seen (newAbility) sees this one once it is over (so its first damage still counts as new)
  try { return this.doActionMain(u, a, plan, opt); } finally { this.tSaw(u, a); }
};
Sim.prototype.doActionMain = function (u, a, plan, opt) {
  if (a.man) return this.manDo(u, a, plan);          // grapple, shove, Help, escape (Phase 11)
  opt = opt || {};
  this.learnAction(u, a);
  if (isAttackAction(a) && this.current === u) u.atkSeq = this.turnSeq;     // it took the Attack action this turn (ext.afterAttack bonus attacks)
  if (!isHideAction(a) && (a._spell || a.useSaves || a.type === 'debuff') && !(a.type === 'atk' && !a.useSaves) && this.isHidden(u)) {
    this.dropBuffs(u, b => b.expiry === 'hide');
    if (this.record) this.ev('effect', `${u.name} gives away its hiding place`, { uid: u.uid });
  }
  if ((a._spell || (a.ext && a.ext.innateSpell)) && u.buffs.some(b => b.breakOnAct) && !(a.buff && a.buff.condition === 'Invisible') && !(a.type === 'atk' && !a.useSaves)) this.breakInvis(u, 'casts a spell');   // a spell attack: after its roll (attackRoll)
  // "…which ends early immediately after the wisp makes an attack roll or uses Consume Life" (Vanish; docs/ai-v2.md "The last of the SRD", 3)
  if (u.buffs.length && u.buffs.some(b => b.breakOnUse && b.breakOnUse.indexOf(a.name) >= 0)) this.breakInvis(u, 'uses ' + a.name);
  if (a.ext && a.ext.reel) { this.reelDo(u, a, plan && plan.reelT ? plan.reelT : null); return true; }      // Reel ("The last of the SRD", 4)
  if (a.ext && a.ext.corrode) { this.corrodeDo(u, a, (plan && plan.targets) || []); return true; }       // Antennae ("The last of the SRD", 5)
  if (a.ext && a.ext.glowToggle && u.glowSwitch) {          // Ignited Illumination: it lights or puts out its own light
    u.glow = u.glow ? null : u.glowSwitch; this._lm = null; this.boardChanged();
    if (this.record) this.ev('effect', u.glow ? `${u.name} sets itself ablaze` : `${u.name} puts out its flames`, { uid: u.uid });
    return true;
  }
  let granted = null;
  if (a.ext && a.ext.grantsBuff) {
    const g = a.ext.grantsBuff;
    granted = this.addBuff(u, u, { id: g.id, name: g.name || a.name, ext: Object.assign({ endsOnIncap: g.endsOnIncap !== false }, g.ext) }, { duration: g.duration || 'entire encounter' });     // g.ext: the buff's own fields (Starry Form: Archer)
    // granted by a concentration spell (Spiritual Weapon): it goes when the concentration does, whatever its own id is
    if (concSpell(a) && u.concentrating === a.id) granted.heldBy = a.id;
    this.ev('buff', `${u.name}: ${g.name || a.name}`, { uid: u.uid });
  }
  // an attack an upcast spell granted keeps the slot's extra dice (the later strikes of an upcast Spiritual Weapon)
  if (a.ext && a.ext.requiresBuff && a.type === 'atk') {
    const b = u.buffs.find(x => x.id === a.ext.requiresBuff && x.upcast);
    if (b) a = withExtraDice(a, b.upcast);
  }
  if (a._spell && a._spell.level) {
    const k = (u.castLevel || a._spell.level) - a._spell.level;
    const extra = a._spell.upcast && k > 0 ? Array(k).fill(a._spell.upcast).join(' + ') : '';
    if (granted && extra && a.type === 'atk') granted.upcast = extra;       // the attack it grants deals them too
    const extraT = a._spell.upcastTargets && k > 0 ? { targets: (a.targets || 1) + a._spell.upcastTargets * k } : {};
    a = Object.assign({}, a, { name: `${a.name} (L${u.castLevel || a._spell.level})` }, extraT,
      extra ? (a.type === 'heal' ? { amount: a.amount + ' + ' + extra } : a.type === 'atk' ? { dpr: a.dpr + ' + ' + extra } : {}) : {});
    if (extra && a.type === 'atk' && a.ext && a.ext.wtDpr) a.ext = Object.assign({}, a.ext, { wtDpr: a.ext.wtDpr + ' + ' + extra });
    // Overchannel (docs/ai-v2.md "Phase 15"): its first use a long rest, a damage spell cast with a slot of 1-5 deals its dice at their maximum
    const oc = u.uses.get('res:Overchannel') || 0;
    if (oc > 0 && a.ext && a.ext.overchannel && a.type === 'atk' && a.dpr && u.slotCast <= 5 && u.slotCast >= Math.max(1, (u.v2P || AI_BASE).spell.overchannelMin)) {
      u.uses.set('res:Overchannel', oc - 1);
      a = Object.assign({}, a, { dpr: String(maxDice(a.dpr)) });
      if (a.ext.wtDpr) a.ext = Object.assign({}, a.ext, { wtDpr: String(maxDice(a.ext.wtDpr)) });
      this.ev('effect', `${u.name} overchannels ${a.name}: ${a.dpr} damage`, { uid: u.uid });
    }
  }
  if (!plan) plan = this.plan(u, a, 0) || { targets: [] };
  let targets = plan.friends && plan.friends.length && !(a.ext && a.ext.careful) ? plan.targets.concat(plan.friends.filter(f => !plan.targets.includes(f) && !f.dead)) : plan.targets;
  // the hidden creatures inside an area (areaAt's `unseen`): nobody aimed at them, it hits them all the same
  if (plan.unseen && plan.unseen.length) targets = targets.concat(plan.unseen.filter(o => targets.indexOf(o) < 0 && !o.dead && o.onBoard));
  if (!targets.length && a.target !== 'self') return false;
  // custom mechanics before the action (ext.traits, beforeAction): a coin first (tails can burn the action), then swings bought, cover ignored…
  const tB = u.traits && u.traits.beforeAction && !opt.inside ? this.traitRun(u, 'beforeAction', { a, targets }) : null;
  if (tB && tB.burn) return true;
  const reuse = !!((a._spell || (a.ext && a.ext.innateSpell)) && u.reuse === a.id);          // a running spell used again (spend): nothing is cast, nothing to react to
  if ((a._spell || (a.ext && a.ext.innateSpell)) && !reuse && !opt.inside && this.counterCheck(u, a, plan)) return true;      // a foe's Counterspell
  if (this.trigN && (a._spell || (a.ext && a.ext.innateSpell)) && !reuse && !opt.inside) { this.trigFoes(u, 'cast'); if (u.dead || u.hp <= 0) return true; }
  if ((a.type === 'atk' || a.type === 'debuff') && !plan.area && !opt.inside && this.cancelled(u, a, targets)) { this.concIdle(u.uid, a.id); return true; }
  if (u.timeStop > 0 && targets.some(t => t !== u)) {               // Time Stop ends when what it does reaches another creature (this action still happens)
    u.timeStop = 0;
    this.ev('effect', `${u.name}'s Time Stop ends: ${a.name} reaches another creature`, { uid: u.uid });
  }
  if (a._spell && !reuse && (a.type === 'atk' || a.type === 'debuff') && !opt.inside) a = this.spellbreak(u, a);
  if (this.anyGlobe && !opt.inside && (a._spell || (a.ext && a.ext.innateSpell))) targets = this.globeFilter(u, a, targets);     // behind a Globe of Invulnerability
  // Limited Magic Immunity: a spell of too low a level does nothing to it
  if (!opt.inside && targets.some(t => t.spellWard && this.spellWarded(u, a, t))) targets = targets.filter(t => { const w = t.spellWard && this.spellWarded(u, a, t); if (w) this.wardShrug(u, a, t); return !w; });
  // nobody it was aimed at is left: the spell is spent (without this the swings would look for a target again and find the same creature)
  if (!targets.length && !plan.area && a.target !== 'self' && !opt.inside) { this.concIdle(u.uid, a.id); return true; }
  if (a.ext && a.ext.zone && a.ext.zone.globe) return this.globeCast(u, a);     // "The last spells"
  if (plan.area && a.ext && a.ext.zone) {
    const cells = new Set(plan.area.cells.map(c => c[0] + c[1] * this.W));
    const old = this.zones.filter(z => z.src === u.uid && z.id === a.id);
    this.zones = this.zones.filter(z => !(z.src === u.uid && z.id === a.id));
    old.forEach(z => this.ev('zoneEnd', `${a.name} moves`, { uid: u.uid, zid: z.zid }));
    const zid = this.zoneSeq = (this.zoneSeq || 0) + 1;
    const zn = { zid, src: u.uid, id: a.id, cells, rough: a.ext.zone.rough || !!a.ext.zone.difficult, fog: !!a.ext.zone.fog, conc: concSpell(a) };
    if (a.ext.zone.halve) { zn.halve = true; this.anyHalve = true; }          // Spirit Guardians: enemies in it move at half speed
    // the last spells (docs/ai-v2.md "The last spells"): Silence; Blade Barrier's cover; Plant Growth leaves out the squares nearer the caster's side
    if (a.ext.zone.silence) zn.silence = true;
    if (a.ext.zone.cover) zn.cover = a.ext.zone.cover;
    if (a.ext.zone.overgrow) this.overgrowCut(u, cells);
    if (zn.silence || zn.cover || a.ext.zone.overgrow) zn.lvl = spellLevelOf(u, a);
    // conjured walls (docs/ai-v2.md "Phase 14"): a wall blocks movement and sight on its squares, an opaque one sight only. The squares a creature
    // stands on are left open (the rule pushes it to a side; here it keeps a gap)
    if (a.ext.zone.wall) zn.wall = [...cells].filter(i => !this.units.some(o => o.onBoard && !o.dead && o.x !== undefined && i % this.W >= o.x && i % this.W < o.x + (o.n || 1) && ((i / this.W) | 0) >= o.y && ((i / this.W) | 0) < o.y + (o.n || 1)));
    if (a.ext.zone.opaque) zn.opaque = true;
    if (a.ext.zone.dmg && a.useSaves) {
      const ar = plan.area;
      Object.assign(zn, { dmg: true, follow: !!a.ext.zone.follow, spec: { shape: ar.shape, size: ar.size, explicit: true, square: !!ar.square, bn: ar.bn }, act: a,
        spare: !!(a.ext.area && a.ext.area.selective), name: a.name.replace(/ \(L\d\)$/, ''), hit: {}, lvl: spellLevelOf(u, a),
        until: concSpell(a) && u.concentrating === a.id && u.concUntil ? u.concUntil : this.round + ((a.ext.hold) || 10) - 1 });
      for (const t of targets) zn.hit[t.uid] = this.round;
    }
    // light and darkness (docs/ai-v2.md "Phase 10"): Darkness is magical darkness; Daylight is sunlight around its point and ends a Darkness
    // of 3rd level or lower that it overlaps
    if (a.ext.zone.dark || a.ext.zone.light) {
      Object.assign(zn, { dark: !!a.ext.zone.dark, light: !!a.ext.zone.light, at: { x: plan.area.tx, y: plan.area.ty }, radius: plan.area.size || 15, lvl: u.castLevel || (a._spell && a._spell.level) || 0 });
      if (zn.light) for (const d of this.zones.filter(z => z.dark && (z.lvl || 0) <= 3 && [...z.cells].some(i => cells.has(i)))) {
        this.zones = this.zones.filter(z => z !== d);
        this.ev('zoneEnd', `${a.name.replace(/ \(L\d\)$/, '')} dispels the darkness`, { uid: u.uid, zid: d.zid });
        const ds = this.byId[d.src];
        if (ds && ds.concentrating === d.id) this.endConcentration(ds, 'dispelled');
      }
    }
    zn.zkind = a.ext.zone.fog ? 'fog' : zn.dark ? 'dark' : zn.light ? 'light' : zn.dmg ? 'dmg' : zn.wall ? 'wall' : zn.silence ? 'ward' : 'rough';
    // a sight or ground zone that moves with its creature (Darkness Aura: "fills a 15-foot Emanation originating from the darkmantle"; docs/ai-v2.md
    // "The last of the SRD", 3): its squares follow it as a damage zone's do, its own body inside (zoneCells, zoneFollow)
    if (a.ext.zone.follow && !zn.dmg && plan.area.shape === 'emanation') {
      const ar = plan.area;
      Object.assign(zn, { follow: true, body: true, spec: { shape: ar.shape, size: ar.size, explicit: true, square: !!ar.square, bn: ar.bn }, name: a.name.replace(/ \(L\d\)$/, '') });
      zn.cells = this.zoneCells(zn);
    }
    this.zones.push(zn);
    this.applyZones();
    this._pendingZone = { zid, cells: [...zn.cells].map(i => [i % this.W, (i / this.W) | 0]), zkind: zn.zkind, name: a.name, uid: u.uid };
  }
  if (plan.area && this.fire && a.type === 'atk' && fireArea(a)) this.ignite(plan.area.cells, u);     // fuel it catches burns (docs/ai-v2.md "Map features")
  if (plan.area && this.record) {
    const ar = plan.area;
    const label = { sphere: `${ar.size}-ft-radius burst`, cone: `${ar.size}-ft cone`, line: `${ar.size}-ft line`, cube: `${ar.size}-ft cube`, emanation: ar.square || (a.ext.area && a.ext.area.square) ? `${ar.size * 2}-ft square around it` : `${ar.size} ft around it` }[ar.shape];
    const ff = plan.friends ? plan.friends.filter(f => targets.includes(f)).length : 0;
    this.ev('aoe', `${u.name} unleashes ${a.name} (${label}), catching ${targets.length}${ff ? ` (${ff} of them on its own side)` : ''}`, { uid: u.uid, target: targets[0] && targets[0].uid, shape: ar.shape, size: ar.size, ox: ar.ox, oy: ar.oy, tx: ar.tx, ty: ar.ty, cells: ar.cells, hits: targets.map(t => t.uid), harm: a.type === 'atk' ? 'dmg' : 'cond' });
  }
  if (this._pendingZone) {
    const z = this._pendingZone; this._pendingZone = null;
    this.ev('zone', z.zkind === 'fog' ? `${z.name} fills the area: nobody sees into or out of it` : z.zkind === 'dark' ? `${z.name}: magical darkness fills the area (darkvision can't see through it)` : z.zkind === 'light' ? `${z.name}: sunlight fills the area` : z.zkind === 'dmg' ? `${z.name} lingers: it hurts whoever starts a turn in it or walks in` : z.zkind === 'wall' ? `${z.name} stands: nobody walks or sees through it`
      : z.zkind === 'ward' ? `${z.name}: no sound inside, no spell with a Verbal component cast there` : `${z.name} turns the ground into difficult terrain`, { uid: z.uid, zid: z.zid, cells: z.cells, zkind: z.zkind });
  }
  if (a.ext && a.ext.zone && (a.ext.zone.fog || a.ext.zone.dark || a.ext.zone.light || a.ext.zone.silence || a.ext.zone.overgrow)) return true;
  if (a.ext && a.ext.targetTypes) targets = targets.filter(t => typeOk(a, t));      // only creatures of those types (Turn Undead's area, docs/ai-v2.md "Phase 9")
  if (this.turnN && turnEffect(a)) targets = targets.filter(t => {                    // Turn Immunity, its own or an aura's
    if (t.team === u.team || this.turnWardOn(t) !== 'immune') return true;
    t.turnSeen = true;
    if (this.record) this.ev('effect', `${t.name} can't be turned`, { uid: t.uid });
    return false;
  });
  // cover against Dexterity saves is measured from where the effect comes from: a burst's point, else the caster
  const ar0 = plan.area, keepC = this._coverFrom, keepI = this._ignoreCover;   // reactions can resolve inside another action
  this._coverFrom = ar0 && (ar0.shape === 'sphere' || (ar0.shape === 'cube' && Math.max(Math.abs(ar0.tx - ar0.ox), Math.abs(ar0.ty - ar0.oy)) > 1)) ? { x: ar0.tx, y: ar0.ty } : null;
  this._ignoreCover = /sacred flame/i.test(a.name || '') || !!(a.ext && a.ext.ignoreCover);
  // concIdle: a concentration spell nothing came of (every target saved) is let go
  if (!u.traits && !this._tAct && !this._actA) { try { const r = this.doActionInner(u, a, plan, opt, targets); if (!opt.inside) this.concIdle(u.uid, a.id); return r; } finally { this._coverFrom = keepC; this._ignoreCover = keepI; } }
  const keepT = this._tAct, keepA = this._actA, keepS = this._tSwingI;
  this._tAct = tB ? { u, id: a.id, out: tB } : null; this._actA = a; this._tSwingI = 0;
  try { const r = this.doActionInner(u, a, plan, opt, targets); if (!opt.inside) this.concIdle(u.uid, a.id); return r; } finally { this._coverFrom = keepC; this._ignoreCover = keepI; this._tAct = keepT; this._actA = keepA; this._tSwingI = keepS; }
};
/* a reaction that voids an attack or spell aimed at its user (ext.cancelAction): the attacker saves or loses the action */
Sim.prototype.cancelReaction = function (t) {
  if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t)) return null;
  return t.actions.find(y => y.actionSlot === 4 && y.ext && y.ext.cancelAction && this.usable(t, y) && this.condOk(t, y)) || null;
};
Sim.prototype.cancelled = function (u, a, targets) {
  for (const t of targets) {
    if (t.team === u.team) continue;
    const x = this.cancelReaction(t);
    if (!x || this.dist(t, u) > Math.max(5, x.ext.range || 60)) continue;
    t.reaction = false; this.spend(t, x);
    t.seenCancel = true;
    if (this.learning(otherTeam(t.team))) this.kind(otherTeam(t.team), t).cancel = true;
    const dc = Number(avgDice(x.saveDC));
    const s = dc < 99 ? this.saveRoll(u, dc, t, x.ext.saveAbility, { magic: magicSource(x) }) : { success: false, total: 0 };
    if (s.success) { this.ev('react', `${t.name} uses ${x.name}, but ${u.name} pushes through (${s.total} vs DC ${dc})`, { uid: t.uid, target: u.uid }); return false; }
    this.ev('react', `${t.name} uses ${x.name}: ${u.name}'s ${a.name} is cancelled${dc < 99 ? ` (${s.total} vs DC ${dc})` : ''}`, { uid: t.uid, target: u.uid });
    return true;
  }
  return false;
};
/* a reaction that strikes at a spell cast next to it (ext.spellbreaker): a damaging spell loses what the blow deals,
   any other spell's DC drops by 2 */
Sim.prototype.spellbreak = function (u, a) {
  for (const t of this.enemiesOf(u)) {
    if (!t.reaction || t.dead || t.hp <= 0 || this.incap(t) || !t.onBoard) continue;
    const x = t.actions.find(y => y.actionSlot === 4 && y.ext && y.ext.spellbreaker && this.usable(t, y) && this.condOk(t, y));
    if (!x || this.dist(t, u) > Math.max(5, x.ext.spellbreaker.range || 5)) continue;
    const w = t.actions.filter(o => o.type === 'atk' && !o.useSaves && o.actionSlot === 0).map(o => avgDice((o.ext && o.ext.wtDpr) || o.dpr) / Math.max(1, o.targets || 1)).sort((p, q) => q - p)[0] || 0;
    t.reaction = false; this.spend(t, x);
    const blow = Math.max(0, Math.round(rollDice(String(Math.round(w * 2) / 2 || 0), this.R, false)));
    if (a.type === 'atk' && a.useSaves) {
      a = Object.assign({}, a, { toHit: Number(avgDice(a.toHit)) - 2, dpr: blow ? a.dpr + ' - ' + Math.round(blow / Math.max(1, a.targets || 1)) : a.dpr });
      this.ev('react', `${t.name} strikes at ${u.name}'s ${a.name}: DC down by 2, ${blow} less damage`, { uid: t.uid, target: u.uid });
    } else if (a.type === 'atk') {
      a = Object.assign({}, a, { dpr: blow ? a.dpr + ' - ' + Math.round(blow / Math.max(1, a.targets || 1)) : a.dpr });
      this.ev('react', `${t.name} strikes at ${u.name}'s ${a.name}: ${blow} less damage`, { uid: t.uid, target: u.uid });
    } else {
      a = Object.assign({}, a, { saveDC: Number(avgDice(a.saveDC)) - 2 });
      this.ev('react', `${t.name} strikes at ${u.name}'s ${a.name}: its DC drops by 2`, { uid: t.uid, target: u.uid });
    }
    return a;
  }
  return a;
};
/* the chance u's action against t goes through, as u's side sees it */
Sim.prototype.throughChance = function (u, t) {
  if (t.team === u.team) return 1;
  const m = this.kOf(u, t);
  if (m && !(t.seenCancel || (m === 'learn' && this.kind(u.team, t).cancel))) return 1;
  const x = this.cancelReaction(t);
  if (!x) return 1;
  const dc = Number(avgDice(x.saveDC));
  if (dc >= 99) return 0.05;
  const pass = Math.min(1, Math.max(0.05, (21 + this.saveBonusFor(u, x.ext.saveAbility) - dc) / 20));
  return this.saveAdvantage(u, x) ? 1 - (1 - pass) * (1 - pass) : pass;      // u knows its own sheet
};
Sim.prototype.doActionInner = function (u, a, plan, opt, targets) {
  if (a.type === 'atk') {
    if (opt.inside) this.resolveAttackAction(u, a, targets, { inside: true });
    else this.resolveAttackAction(u, a, targets, opt);
    return true;
  }
  if (a.type === 'heal') {
    const hx = a.ext || {};
    for (const t of targets) {
      let amt;
      if (hx.pool) {
        // spend as many dice from the pool as the wound needs, up to the per-use cap
        const avgDie = ((hx.pool.die || 6) + 1) / 2, left = u.uses.get(a.id) || 0;
        const need = t.hp <= 0 ? t.maxHp * 0.5 : t.maxHp - t.hp;
        const pick = isHpPool(a) && u._poolPick ? u._poolPick.get(a.id + "|" + t.uid) : 0;      // v2 chose the points (v2HpPool)
        const n = Math.max(1, Math.min(hx.pool.maxPer || left, left, pick || Math.ceil(need / avgDie)));
        u.uses.set(a.id, left - n);
        amt = rollDice(n + 'd' + (hx.pool.die || 6), this.R, false);
      } else amt = healMaxed(u, a) ? maxDice(a.amount) : rollDice(a.amount, this.R, false);      // Supreme Healing: the dice at their maximum
      if (u.disciple && a._spell && u.slotCast && !a.tempHP) amt += 2 + u.slotCast;           // Disciple of Life (docs/ai-v2.md "Phase 15")
      if (hx.aid) {
        // Aid: maximum and current hit points both go up, for the rest of the day
        if (!t.aided) { t.aided = true; t.maxHp += Math.round(amt); }
        this.heal(u, t, amt, false);
        this.ev('heal', `${u.name} → ${t.name}: ${a.name}, max HP +${Math.round(amt)}`, { uid: u.uid, target: t.uid });
        continue;
      }
      const hpWas = t.hp;
      this.heal(u, t, amt, a.tempHP, !!(hx.retaliate || hx.tempBuff));
      if (a.tempHP && (hx.retaliate || hx.tempBuff)) {
        const lvl = (a._spell && u.castLevel) || 1;
        const data = Object.assign({ duration: 'entire encounter' }, hx.tempBuff || {});
        this.addBuff(t, u, a, data, { whileTemp: true, retaliate: hx.retaliate ? hx.retaliate.dmg * (hx.retaliate.perLevel ? lvl : 1) : 0, retaliateType: hx.retaliate && hx.retaliate.type });
      }
      this.ev('heal', `${u.name} → ${t.name}: ${a.name}, +${a.tempHP ? Math.round(amt) : t.hp - hpWas}${a.tempHP ? ' temp' : ''} HP`, { uid: u.uid, target: t.uid });
      if (hx.withBuff) this.addBuff(t, u, a, hx.withBuff);          // War Cry's Advantage, Shimmering Shield's AC, for a round (docs/ai-v2.md "Monsters that do weirder things", 2)
      if (hx.endCure) this.dropBuffs(t, b => hx.endCure.indexOf(b.data.condition) >= 0);          // Mass Heal, Power Word Heal
    }
    // Starry Form: Chalice (docs/ai-v2.md "Phase 13b as built"): a spell cast with a slot that restores HP: the druid or a creature within 30 ft regains more
    if (a._spell && u.slotCast && !a.tempHP && !hx.aid && !u.dead && u.buffs.length) { const cb = u.buffs.find(b => b.healRider); if (cb) this.starChalice(u, cb); }
    // Blessed Healer: a slot spell that healed someone else gives the caster 2 + the slot's level
    if (u.blessedHealer && a._spell && u.slotCast && !a.tempHP && !u.dead && targets.some(t => t !== u)) {
      const hpWas = u.hp;
      this.heal(u, u, 2 + u.slotCast, false);
      if (u.hp > hpWas) this.ev('heal', `${u.name}: Blessed Healer, +${u.hp - hpWas} HP`, { uid: u.uid, target: u.uid });
    }
    return true;
  }
  if (a.ext && a.ext.command) {
    for (const id of a.ext.group || [a.ext.command]) {         // a group (Animate Dead): one bonus action commands them all
      const c = this.byId[id];
      if (c && !c.dead) { c.commanded = true; this.ev('buff', `${u.name} commands ${c.name}`, { uid: u.uid, target: c.uid }); }
    }
    return true;
  }
  if (a.type === 'buff' && a.ext && a.ext.coin) {
    const f = this.coinFlip(u, a);
    this.ev('buff', `${u.name} flips the coin (${a.name}): ${f.heads ? 'heads' : 'tails'} — ${this.coinWords(f.out)}`, { uid: u.uid });
    if (f.out.attack) this.coinAttack(u, f.out.attack);
    return true;
  }
  const st = this.anyStealth && isHideAction(a) ? this.stealthOf(u) : 0;          // Pass without Trace: +10 on the Stealth check
  const succ = ((a.ext && typeof a.ext.successChance === 'number') ? a.ext.successChance : 1) + st / 20;
  const sr = succ < 1 || st ? this.R() : -1;
  if (succ < 1 && sr >= succ) { this.ev('fail', `${u.name} tries ${a.name} — fails`, { uid: u.uid }); return true; }
  // Hide: the Stealth total (15 or more) is the DC to find it (docs/ai-v2.md "Phase 10"); read off the same roll: the chance is (21 + Stealth − 15) / 20
  if (isHideAction(a)) this._hideDc = sr < 0 ? 20 : 14 + Math.max(1, Math.ceil((succ - sr) * 20));
  if (a.ext && a.ext.summon) return this.summonCast(u, a);         // docs/ai-v2.md "Summons and companions"
  if (a.ext && a.ext.shape) return this.shapeCast(u, a, targets);  // docs/ai-v2.md "Phase 13"
  if (a.ext && a.ext.timeStop) {                                    // Time Stop: 1d4 + 1 turns in a row after this one (encounter.js stoppedTime)
    u.timeStop = Math.max(1, Math.round(rollDice(a.ext.timeStop, this.R, false)));
    this.ev('buff', `${u.name}: ${a.name}, ${u.timeStop} turns in a row`, { uid: u.uid });
    return true;
  }
  if (a.type === 'buff' && a.ext && a.ext.cure) { for (const t of targets) this.cureCast(u, a, t); return true; }
  if (a.type === 'buff' && a.ext && a.ext.stabilize) {
    for (const t of targets) if (t.hp <= 0 && !t.dead) { t.stable = true; t.deathF = 0; t.deathS = 0; this.ev('buff', `${u.name}: ${a.name}, ${t.name} is stable`, { uid: u.uid, target: t.uid }); }
    return true;
  }
  if (a.type === 'buff') {
    let mk = a.ext && a.ext.mark ? this.markPick(u, a) : null;       // Hunter's Mark / Hex: one creature (docs/ai-v2.md "Phase 8", 3)
    if (mk && mk.t.spellWard) { const d = { name: a.name, _spell: a._spell, ext: a.ext, type: 'debuff' }; if (this.spellWarded(u, d, mk.t)) { this.wardShrug(u, d, mk.t); mk = null; } }
    const bdata = upBuffed(a, u.castLevel);
    for (const t of targets) this.addBuff(t, u, a, bdata, a.ext && a.ext.mark ? { mark: mk ? mk.t.uid : null } : undefined);
    if (a.ext && a.ext.rollField) this.fieldUp(u, a);          // a d20 field (docs/custom-mechanics.md D1)
    this.ev('buff', `${u.name}: ${a.name}${mk ? ' → ' + mk.t.name : targets.length === 1 && targets[0] === u ? '' : ' → ' + targets.map(t => t.name).join(', ')}`, { uid: u.uid, target: mk ? mk.t.uid : targets[0] && targets[0].uid });
    return true;
  }
  if (a.type === 'debuff' && a.ext && a.ext.remove) return this.removeCast(u, a, targets);
  if (a.type === 'debuff' && a.ext && a.ext.possess) return this.possessCast(u, a, targets);      // docs/ai-v2.md "Fanmade statblocks, round 3"
  if (a.type === 'debuff') {
    const ax = a.ext || {};
    for (const t of targets) {
      if (ax.targetIf === 'concentrating' && !t.concentrating) { if (this.record) this.ev('effect', `${a.name}: ${t.name} holds no spell, so nothing happens`, { uid: u.uid, target: t.uid }); continue; }
      if (ax.targetIf === 'grappled' && t.grappledBy !== u.uid) continue;      // "one creature Grappled by the chuul": only one it holds
      if ((ax.targetIf === 'charmed' || ax.targetIf === 'heldOrCharmed') && !this.charmedBy(t, u) && !(ax.targetIf === 'heldOrCharmed' && t.grappledBy === u.uid)) continue;     // Consume Memories
      if (ax.targetIf === 'inSpace' && !(this.dist(u, t) < 5)) continue;      // "one creature in the swarm's space" (Cacophony)
      if (ax.targetIf === 'dispelWeak' && !t.dispelWeak) continue;            // Dispel Magic at a creature with Antimagic Susceptibility
      if (ax.targetIf === 'down' && !this.consumable(t)) continue;           // "one living creature … that has 0 Hit Points" (Consume Life)
      if (ax.consume) { this.consumeHit(u, a, t); continue; }
      if (ax.hpGate) { this.hpGateHit(u, a, t); continue; }          // Power Word Stun and Kill
      if (ax.hpTiers) { this.hpTierHit(u, a, t); continue; }          // Divine Word
      const dc = Number(avgDice(a.saveDC));
      const sab = ax.saveAbility;
      this._saveStakes = a.buff && DANGER_CONDS.includes(a.buff.condition) ? 1 : 0; this._saveA = a;
      this._saveCond = a.buff && a.buff.condition;
      const s = this.saveRoll(t, dc, u, sab);
      this._saveStakes = 0; this._saveCond = null; this._saveA = null;
      if (!s.success) {
        // how long it lasts in the target's own turns (docs/custom-mechanics.md D7): until its next turn starts / ends
        // 'endTurn' ("until the end of its turn"): the turn it is in when it is its own, else its next
        const tn = t.turnNo || 0, lx = ax.lasts === 'startNext' ? { startTurn: tn + 1 } : ax.lasts === 'endNext' ? { endTurn: tn + 1 } : ax.lasts === 'endTurn' ? { endTurn: this.current === t ? tn : tn + 1 } : null;
        const data = lx ? Object.assign({}, a.buff, { duration: ax.lasts === 'startNext' ? 'until the start of its next turn' : ax.lasts === 'endTurn' ? 'until the end of its turn' : 'until the end of its next turn' }) : a.buff;
        // Sear Undead (docs/ai-v2.md "Phase 15"): damage on the failed save, dealt before the condition so it does not end it
        if (ax.failDmg) { const d = this.damage(u, t, Math.floor(rollDice(ax.failDmg.dice, this.R, false)), { a, type: ax.failDmg.type }); this.ev('effect', `${a.name}: ${t.name} takes ${d} ${ax.failDmg.type}`, { uid: u.uid, target: t.uid, dmg: d }); if (t.dead || t.hp <= 0) continue; }
        if (ax.by5 && failBy(s, dc) >= 5) this.byFiveOn(u, t, a, ax.by5, { dc, saveAbility: sab });
        else this.addBuff(t, u, a, data, Object.assign({ dc, saveAbility: sab }, lx));
        if (ax.grapple) this.afterHitExt(u, t, a, true);              // a grab on a failed save (the Shambling Mound's Engulf)
        if (ax.onHit) this.onHitEffects(u, t, a, 0);
        if ((ax.endConc || ax.breakConc) && t.concentrating) this.endConcentration(t, `${u.name}'s ${a.name}`);      // Stale Memory: the spell is lost (D6)
      } else if (t.reflect) this.reflectBack(u, a, t);
      this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc >= 99 ? '—' : dc}${sab && sab !== 'strdex' && dc < 99 ? ' ' + sab.toUpperCase() : ''} — ${s.autoFail ? 'auto-fails, ' : ''}${s.success ? 'saved' : 'affected' + (a.buff.condition ? ' (' + a.buff.condition + ')' : '')}`,
        { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: this.dist(u, t) > 5 });
    }
    return true;
  }
  return false;
};
/* Power Word Kill / Stun (ext.hpGate = { max, kill | stun, dice, type }): no save; at `max` HP or fewer it dies or is Stunned, above that
   it takes the dice, or (stun) its Speed is 0 until the caster's next turn */
/* Consume Life (ext.consume): a failed save and the downed creature dies, and its consumer regains the dice */
Sim.prototype.consumeHit = function (u, a, t) {
  const s = this.saveRoll(t, Number(avgDice(a.saveDC)), u, a.ext.saveAbility);
  if (s.success) { this.ev('save', `${u.name} → ${t.name}: ${a.name}, ${t.name} holds on`, { uid: u.uid, target: t.uid, hit: false, ranged: true }); return; }
  this.ev('effect', `${a.name}: ${t.name} dies`, { uid: u.uid, target: t.uid });
  this.kill(t, u, a.name);
  const was = u.hp;
  this.heal(u, u, rollDice(a.ext.consume.heal, this.R, false));
  this.ev('heal', `${u.name}: ${a.name}, +${u.hp - was} HP`, { uid: u.uid, target: u.uid });
};
Sim.prototype.hpGateHit = function (u, a, t) {
  const g = a.ext.hpGate, dc = a.ext.dc || Number(avgDice(a.saveDC)) || 13;
  if (g.kill) {
    if (t.hp <= g.max) { this.ev('effect', `${a.name}: ${t.name} dies`, { uid: u.uid, target: t.uid }); t.hp = 0; this.kill(t, u, a.name); return; }
    const at = this.mark(), d = this.damage(u, t, Math.floor(rollDice(g.dice, this.R, false)), { a, type: g.type });
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, ${d} damage`, { uid: u.uid, target: t.uid, hit: true, dmg: d, ranged: true });
    this.hoist(at);
    return;
  }
  if (t.hp <= g.max) {
    this.addBuff(t, u, a, a.buff, { dc: dc, saveAbility: a.ext.saveAbility || 'con' });
    this.ev('effect', `${t.name} is affected by ${a.name}: ${a.buff.condition}`, { uid: u.uid, target: t.uid });
  } else {
    this.addBuff(t, u, { id: a.id, name: a.name, ext: { speedMult: 0 } }, { duration: '1 round' });
    this.ev('effect', `${t.name} cannot move (${a.name})`, { uid: u.uid, target: t.uid });
  }
};
/* Divine Word (ext.hpTiers = [[hp, 'die' | [conditions]], …], ext.banish: types sent away on a failed save) */
Sim.prototype.hpTierHit = function (u, a, t) {
  const s = this.saveRoll(t, Number(avgDice(a.saveDC)), u, a.ext.saveAbility);
  this.ev('save', `${u.name} → ${t.name}: ${a.name} — ${s.success ? 'saved' : 'failed'}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: true });
  if (s.success) return;
  const tier = a.ext.hpTiers.find(x => t.hp <= x[0]);
  if (tier && tier[1] === 'die') { t.hp = 0; this.kill(t, u, a.name); return; }
  if (a.ext.banish && a.ext.banish.indexOf(String((t.tpl && t.tpl.type) || '').toLowerCase()) >= 0) { this.goneForGood(t, a.name); return; }
  if (tier) this.addBuff(t, u, a, { duration: 'entire encounter', condition: tier[1][0] }, { also: tier[1].slice(1) });
};
/* a buff's numbers at the slot it was cast with (ext.upBuff = { level: { toHit, damage } }: Magic Weapon, Elemental Weapon) */
function upBuffed(a, level) {
  const up = a.ext && a.ext.upBuff;
  if (!up || !level) return a.buff;
  let out = a.buff;
  for (const k of Object.keys(up).map(Number).sort((p, q) => p - q)) if (level >= k) out = Object.assign({}, a.buff, up[k]);
  return out;
}

Object.assign(ENG, { upBuffed });
})(typeof window !== 'undefined' ? window : globalThis);
