/* TACTICAL ENGINE: grapples, shoves, Help, escape and mounts (file list and how the parts share names: js/engine/base.js).
   Phase 11 (docs/ai-v2.md): the maneuvers (manDo), holding and dragging a grappled creature, a rider in its mount's space.
   Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { Sim, sizeIdx, avgDice, freqKind } = ENG;

/* ----- grapples, shoves, Help, escape (Phase 11; docs/ai-v2.md) ----- */
/* how far apart a grapple holds (2024: it ends past the grapple's range): an Unarmed Strike 5 ft, a statblock grab its reach */
Sim.prototype.gripRange = function (t) { return (t.grappleInfo && t.grappleInfo.range) || 5; };
/* the creatures u holds that it must drag when it moves (each foot costs one more unless Tiny or two sizes smaller, or ext.dragFree) */
Sim.prototype.dragging = function (u) {
  if (!this.anyGrapple) return null;
  let out = null;
  for (const t of this.units) if (t.grappledBy === u.uid && t.onBoard && !t.dead) (out = out || []).push(t);
  return out;
};
Sim.prototype.dragHalves = function (u) {
  const d = this.dragging(u);
  return !!d && !u.dragFree && d.some(t => t.size !== 'Tiny' && sizeIdx(u.size, 2) - sizeIdx(t.size, 2) < 2);
};
/* u has moved one step from (px, py): what it holds and is now out of its grip comes along, into the square u's body left or the nearest
   free one beside u (dragged: no opportunity attacks; a hazard there hits it) */
Sim.prototype.dragAlong = function (u, px, py) {
  for (const t of this.dragging(u) || []) {
    if (this.dist(u, t) <= this.gripRange(t)) continue;
    if (t.mountedOn || t.rider) this.mountOff(t, 'dragged away');
    const from = { x: t.x, y: t.y };
    let spot = null;
    if (this.fits(t, px, py) && this.gapTo(px, py, t.n, u) * 5 <= this.gripRange(t)) spot = { x: px, y: py };
    else {
      let bd = Infinity;
      const r = (t.n || 1) + (u.n || 1);
      for (let y = u.y - r; y <= u.y + r; y++) for (let x = u.x - r; x <= u.x + r; x++) {
        if (!this.fits(t, x, y) || this.gapTo(x, y, t.n, u) * 5 > this.gripRange(t)) continue;
        const d = Math.max(Math.abs(x - t.x), Math.abs(y - t.y));
        if (d < bd) { bd = d; spot = { x, y }; }
      }
    }
    if (!spot) continue;                     // nowhere to put it: the grapple ends at the end of the walk (moveAlongSteps)
    t.x = spot.x; t.y = spot.y; this.boardChanged();
    this.ev('move', `${u.name} drags ${t.name}`, { uid: t.uid, path: [{ x: spot.x, y: spot.y }], from });
    if (this.T.anyHz && this.hazardOn(t.x, t.y, t.n || 1, t.alt || 0)) this.hazardHit(t);
  }
};
/* ----- mounts (Phase 11; docs/ai-v2.md): the rider sits in its mount's space ----- */
/* the one that moved (rider or mount) takes the other along */
Sim.prototype.mountSync = function (u) {
  const o = this.byId[u.mountedOn || u.rider];
  if (!o) return;
  o.x = u.x; o.y = u.y; o.alt = u.alt || 0;
};
/* the rider comes off: its own body again, in the nearest free square within 5 ft of the mount (stay: where it is now, e.g. pushed off);
   prone: it lands Prone */
Sim.prototype.dismount = function (r, why, prone, stay) {
  const m = this.byId[r.mountedOn];
  r.mountedOn = null; r.mountCtl = '';
  if (m) { m.rider = null; this.dropBuffs(r, b => b.id === 'riderResist:' + m.uid); }      // Confer Fire Resistance ends off the mount
  if (r.footN) { r.n = r.footN; r.footN = 0; }
  this.boardChanged();
  if (!stay && m && r.onBoard && !r.dead) {
    let spot = null, bd = Infinity;
    for (let y = m.y - r.n; y <= m.y + m.n; y++) for (let x = m.x - r.n; x <= m.x + m.n; x++) {
      if (!this.fits(r, x, y) || this.gapTo(x, y, r.n, m) > 1) continue;
      const d = Math.abs(x - r.x) + Math.abs(y - r.y);
      if (d < bd) { bd = d; spot = { x, y }; }
    }
    if (spot) { const from = { x: r.x, y: r.y }; r.x = spot.x; r.y = spot.y; this.boardChanged(); this.ev('move', `${r.name} comes off ${m.name}`, { uid: r.uid, path: [spot], from }); }
  }
  if (this.record && why) this.ev('effect', `${r.name} ${prone ? 'falls off' : 'is off'} ${m ? m.name : 'its mount'} (${why})`, { uid: r.uid });
  if (prone && !r.dead && r.hp > 0 && !this.has(r, ['Prone'])) this.fallProne(r);
  if (r.alt > 0) this.fallCheck(r);
};
/* the mount goes down, is knocked Prone or leaves: its rider's Reaction lands it on its feet, else it falls Prone (2024) */
Sim.prototype.mountDown = function (m, why) {
  const r = this.byId[m.rider];
  if (!r || r.mountedOn !== m.uid) { m.rider = null; return; }
  const feet = r.reaction && !this.incap(r) && !r.dead && r.hp > 0;
  if (feet) r.reaction = false;
  this.dismount(r, why + (feet ? ', it lands on its feet with its reaction' : ''), !feet);
};
/* u drops, dies, flees, is removed, swallowed, teleports or is dragged: the pair comes apart */
Sim.prototype.mountOff = function (u, why) {
  if (!this.anyMount) return;
  if (u.rider) this.mountDown(u, why);
  if (u.mountedOn) this.dismount(u, '', false, true);
};
/* an effect moved the mount against its will, or knocked the rider Prone: a DC 10 Dexterity save keeps the rider on; true if it stays */
Sim.prototype.keepSeat = function (r, why) {
  const s = this.saveRoll(r, 10, null, 'dex');
  if (s.success) return true;
  this.dismount(r, why, true);
  return false;
};
/* Help's mark on t works for att: a creature on the helper's side other than the helper, before the helper's next turn starts */
Sim.prototype.helpOn = function (t, att) {
  const h = t.helped, by = h && this.byId[h.by];
  return !!(by && h.team === att.team && att !== by && !by.dead && (by.turnNo || 0) === h.turn);
};
/* a maneuver (a.man): grapple / shove (a save, Str or Dex at its pick, against u.grappleDC; then the Attack action's other swings), help, escape */
Sim.prototype.manDo = function (u, a, plan) {
  const t = plan && plan.targets && plan.targets[0];
  if (!t || t.dead) return false;
  const k = a.man;
  if (k === 'extinguish') {      // Burning: as an action it puts the fire out on itself by lying prone and rolling (docs/ai-v2.md "Burning and jumps")
    if (!this.putOut(u, 'it rolls on the ground')) return false;
    if (!this.has(u, ['Prone'])) this.fallProne(u);
    return true;
  }
  if (k === 'help') {
    if (this.dist(u, t) > 5 || !t.onBoard) return false;
    t.helped = { team: u.team, by: u.uid, turn: u.turnNo || 0 };
    this.ev('effect', `${u.name} takes the Help action: the next attack on ${t.name} has Advantage`, { uid: u.uid, target: t.uid });
    return true;
  }
  if (k === 'detach') {          // pull off what is attached to it (attachOn): a Strength (Athletics) check, or Dexterity (Acrobatics), against its DC
    const o = t && t.attachedTo === u.uid ? t : this.units.find(x => x.attachedTo === u.uid && !x.dead);
    if (!o || !o.attach) return false;
    let r = this.d20(o.attach.ability !== 'dex' && u.buffs.some(b => b.strAdv), o.attach.ability !== 'dex' && u.buffs.some(b => b.strDis), false, u, 'check') + (o.attach.ability === 'dex' ? u.escapeBonus - this.drainEsc(u) : u.athletics - this.drainMod(u, 'str'));
    if (this.anyBoost && r < o.attach.dc) r = this.reactBoost(u, r, o.attach.dc, 'check', this.v2DetachValue(u, o, {}));      // Burst of Ingenuity
    if (r >= o.attach.dc) this.detach(o, `${u.name} pulls it off, ${r} vs DC ${o.attach.dc}`);
    else this.ev('escape', `${u.name} fails to pull ${o.name} off (${r} vs DC ${o.attach.dc})`, { uid: u.uid });
    return true;
  }
  if (k === 'escape') {
    const g = this.byId[u.grappledBy];
    if (!g || !u.grappleInfo) return false;
    const dc = u.grappleInfo.escapeDC;
    let r = this.d20(!!u.escapeAdv || u.buffs.some(b => b.strAdv), u.buffs.some(b => b.strDis) || !!u.grappleInfo.escDis, false, u, 'check') + u.escapeBonus - this.drainEsc(u);
    if (this.anyBoost && r < dc && u.v2P) r = this.reactBoost(u, r, dc, 'check', this.v2EscapeValue(u, this.v2Ctx(u, 0)));      // Burst of Ingenuity     // Enlarge: Advantage on the Strength (Athletics) check; escDis: "checks made to escape this grapple have Disadvantage" (the Mimic)
    if (r >= dc) { u.grappledBy = null; u.grappleInfo = null; this.boardChanged(); this.ev('escape', `${u.name} breaks free (${r} vs DC ${dc})`, { uid: u.uid }); }
    else this.ev('escape', `${u.name} fails to break free (${r} vs DC ${dc})`, { uid: u.uid });
    return true;
  }
  // Grapple and Shove: one attack of the Attack action
  if (this.current === u) u.atkSeq = this.turnSeq;
  if (this.dist(u, t) <= 5 && t.onBoard && t.hp > 0 && sizeIdx(t.size, 2) <= sizeIdx(u.size, 2) + 1 && !(k === 'grapple' && (t.grappledBy || t.swallowedBy))) {
    const dc = u.grappleDC - this.drainMod(u, 'str'), s =this.saveRoll(t, dc, u, 'strdex');
    let what = '';
    if (!s.success) {
      if (k === 'grapple' && this.immuneTo(t, 'grappled')) what = 'immune';
      else if (k === 'grapple') {
        t.grappledBy = u.uid; this.anyGrapple = true; this.boardChanged();
        t.grappleInfo = { escapeDC: dc, restrains: false, name: 'Grapple', range: 5 };
        what = 'grappled';
      } else if (this.v2ShovePick(u, t) === 'push') { what = 'pushed'; }
      else what = this.has(t, ['Prone']) ? 'already prone' : 'knocked prone';
    }
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc} save ${s.total} — ${s.success ? 'resisted' : what}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0 });
    if (!s.success) {
      if (what === 'pushed') this.push(u, t, 5);
      else if (what === 'knocked prone') this.fallProne(t);
      else if (what === 'grappled' && t.alt > 0 && !(u.alt > 0)) this.fallCheck(t);
    }
    if (t.traits && t.traits.onDamaged && !u.dead) this.touchStick(t, u);      // Adhesive: a grab or a shove touches it
  }
  // the Attack action's other swings: its best melee weapon (Extra Attack)
  const w = plan.one ? null : this.manWeapon(u);        // (one: a readied grab, a single attack on the reaction)
  if (w && (w.targets || 1) > 1 && !u.dead && u.hp > 0 && !this.incap(u)) this.resolveSwings(u, w, [t], {}, null, (w.targets || 1) - 1);
  return true;
};
/* ----- Orders (ext.order; docs/custom-mechanics.md G): a command to one ally that can hear it ----- */
/* can o take u's order a now: on u's side, not u, standing, within range, able to act and to hear (not Deafened) */
Sim.prototype.orderHears = function (u, o, a) {
  const how = (a.ext.order && a.ext.order.hear) || 'hear';
  return !!o && o !== u && o.team === u.team && o.onBoard && !o.dead && o.hp > 0 && !this.incap(o) &&
    (how.indexOf('hear') < 0 || !this.has(o, ['Deafened'])) && (how.indexOf('see') < 0 || this.sees(o, u)) &&
    this.dist(u, o) <= ((a.ext.order && a.ext.order.range) || a._range || 60);
};
/* o's weapon swings an order's strike can use: at-will weapon attacks (not spells, not a mixed routine), each as one swing */
Sim.prototype.orderWeapons = function (o) {
  return o.actions.filter(w => w.actionSlot === 0 && w.type === 'atk' && !w.useSaves && !w._spell && !(w.ext && (w.ext.innateSpell || w.ext.swallow || w.ext.resource || w.ext.pool || w.ext.seq || w.ext.darts)) &&
    freqKind(w.freq) === 'at will');
};
/* how far an order's move takes o: a share of its speed (frac) or a distance in feet */
Sim.prototype.orderFeet = function (o, m) {
  return m.feet ? Math.floor(m.feet / 5) * 5 : Math.floor(this.speedOf(o) * (m.frac || 1) / 5) * 5;
};
/* the foes o can strike from where it stands with weapon w */
Sim.prototype.orderTargets = function (o, w) {
  const reach = Math.max(5, w._range || 5);
  return this.enemiesOf(o).filter(e => e.onBoard && this.alive(e) && this.dist(o, e) <= reach && this.canSee(o.x, o.y, e, o) && !this.charmedBy(o, e));
};
/* carry out the order: plan.targets[0] the ally, plan.order the mode the AI chose ({ kind, x, y, w, t }); without one the AI picks now */
Sim.prototype.orderDo = function (u, a, plan) {
  this.learnAction(u, a);
  let o = plan && plan.targets && plan.targets[0], pick = plan && plan.order;
  if (!pick || !this.orderHears(u, o, a)) { const b = this.v2OrderBest(u, a, this.v2Ctx(u, 0)); if (!b) return false; o = b.o; pick = b.pick; }
  const m = (a.ext.order.modes || []).find(x => x.kind === pick.kind);
  if (!m || !this.orderHears(u, o, a)) return false;
  const what = m.name ? `${m.name} (${a.name})` : a.name;
  if (m.kind === 'ac') {
    this.addBuff(o, u, { id: 'order:' + u.uid, name: what }, { ac: m.n, duration: '1 round' });       // '1 round': until the start of the commander's next turn
    this.ev('order', `${u.name} orders ${o.name}: ${what}, AC +${m.n} until ${u.name}'s next turn`, { uid: u.uid, target: o.uid });
    return true;
  }
  if (m.kind === 'strike') {
    const w = pick.w && o.actions.find(x => x.id === pick.w), t = pick.t && this.byId[pick.t];
    if (!o.reaction || !w || !t || this.orderTargets(o, w).indexOf(t) < 0) { this.ev('order', `${u.name} orders ${o.name}: ${what}, but it has no attack to make`, { uid: u.uid, target: o.uid }); return true; }
    o.reaction = false;
    this.ev('order', `${u.name} orders ${o.name}: ${what}, a weapon attack on its reaction`, { uid: u.uid, target: o.uid });
    const mn = this._mn; this._mn = o.n || 1;
    try { this.attackOnce(o, Object.assign({}, w, { name: w.name.replace(/ ×\d+.*$/, '') + ' (' + what + ')', targets: 1 }), t, { counter: true }); } finally { this._mn = mn; }
    return true;
  }
  // move: up to a share of its speed, without opportunity attacks when the order says so
  const keep = { dis: o.disengaged, moved: o.movedThisTurn, steps: o._steps }, mn = this._mn;
  if (m.noOA) o.disengaged = true;          // the reach map too: with no opportunity attacks, nothing it passes costs it anything
  let rm;
  try { rm = this.reachMapRaw(o, this.orderFeet(o, m)); } finally { o.disengaged = keep.dis; }
  const c = pick.x + pick.y * this.W;
  if (pick.x === undefined || !(rm.dist[c] > 0) || this.occupant(pick.x, pick.y, o.n, o)) { this.ev('order', `${u.name} orders ${o.name}: ${what}, but it stays put`, { uid: u.uid, target: o.uid }); return true; }
  this.ev('order', `${u.name} orders ${o.name}: ${what}${m.noOA ? ', moving without provoking opportunity attacks' : ''}`, { uid: u.uid, target: o.uid });
  if (m.noOA) o.disengaged = true;
  this._mn = o.n || 1;
  try { this.moveAlong(o, this.pathTo(rm, pick.x, pick.y)); } finally { o.disengaged = keep.dis; o.movedThisTurn = keep.moved; o._steps = keep.steps; this._mn = mn; }
  return true;
};
/* the weapon attack of u's Attack action (the most expected damage of its at-will melee weapon attacks), or null */
Sim.prototype.manWeapon = function (u) {
  let best = null, bv = -1;
  for (const a of u.actions) {
    if (a.actionSlot !== 0 || a.type !== 'atk' || a.useSaves || a._spell || (a.ext && (a.ext.innateSpell || a.ext.swallow || a.ext.resource || a.ext.pool || a.ext.seq)) || (a._range || 5) > 10 || freqKind(a.freq) !== 'at will') continue;
    const v = avgDice((a.ext && a.ext.wtDpr) || a.dpr) * (a.targets || 1);
    if (v > bv) { bv = v; best = a; }
  }
  return best;
};
})(typeof window !== 'undefined' ? window : globalThis);
