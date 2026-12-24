/* TACTICAL ENGINE: what an action leaves on the board (file list and how the parts share names: js/engine/base.js).
   Zones (applyZones: rough ground, fog, darkness, sunlight; damage zones that hurt as the rounds go by), painted hazards and spreading fire,
   summons and companions, creatures removed from the fight (Banishment, Maze, Plane Shift).
   Not AI: AI work does not change this file. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { Sim, rollDice, avgDice, concSpell, makeUnit, summonTemplate, HAZARDS, FIRE, damageMultFor, weaponCantrip, freqKind } = ENG;

Sim.prototype.applyZones = function () {
  const T = this.T, N = this.W * this.H;
  if (!T.baseRough) T.baseRough = T.rough.slice();
  T.rough = T.baseRough.slice();
  // a square's extra cost: 1 (difficult terrain), 3 (Plant Growth: 4 ft for each foot; docs/ai-v2.md "The last spells")
  for (const z of this.zones || []) if (z.rough) z.cells.forEach(i => { if (i >= 0 && i < N) T.rough[i] = Math.max(T.rough[i], +z.rough || 1); });
  // Blade Barrier: three-quarters cover across its squares (coverBetween reads 5)
  const cov = (this.zones || []).filter(z => z.cover);
  if (cov.length || T.baseCover) {
    if (!T.baseCover) T.baseCover = T.cover.slice();
    T.cover = T.baseCover.slice();
    for (const z of cov) z.cells.forEach(i => { if (i >= 0 && i < N) T.cover[i] = Math.max(T.cover[i], z.cover); });
  }
  this.anySilence = (this.zones || []).some(z => z.silence);
  this.anyFollow = (this.zones || []).some(z => z.follow && !z.dmg);      // sight and ground zones that move with a creature (zoneFollow)
  this.anyGlobe = (this.zones || []).some(z => z.globe);
  // conjured walls (docs/ai-v2.md "Phase 14"): the painted walls plus the squares of each wall zone, while it lasts
  const walls = (this.zones || []).filter(z => z.wall);
  if (walls.length || T.baseWall) {
    if (!T.baseWall) T.baseWall = T.wall.slice();
    T.wall = T.baseWall.slice();
    for (const z of walls) for (const i of z.wall) if (i >= 0 && i < N) T.wall[i] = 1;
    T.solC = new Map(); this._flyMapVer = -1; T.lampDirty = true;
  }
  // sight (docs/ai-v2.md "Phase 10"): T.fog blocks sight (fog and magical darkness), T.fogOnly the fog alone, T.mdark magical darkness,
  // T.sunZ sunlight from a spell (3 inside, 1 in the dim ring as far again around it). An opaque wall (Wall of Fire) blocks sight as fog does (Phase 14)
  const opq = (this.zones || []).filter(z => z.opaque);
  const fogZ = (this.zones || []).filter(z => z.fog || z.dark), only = fogZ.filter(z => z.fog), dark = fogZ.filter(z => z.dark), sun = (this.zones || []).filter(z => z.light);
  const mark = (list, init) => { if (!list.length) return null; const m = new Uint8Array(N); for (const z of list) z.cells.forEach(i => { if (i >= 0 && i < N) m[i] = init; }); return m; };
  T.fog = mark(opq.length ? fogZ.concat(opq) : fogZ, 1); T.fogOnly = mark(opq.length ? only.concat(opq) : only, 1); T.mdark = mark(dark, 1);
  T.sunZ = null;
  if (sun.length) {
    T.sunZ = new Uint8Array(N);
    for (const z of sun) {
      const r = (z.radius || 60) / 5, cx = z.at ? z.at.x : 0, cy = z.at ? z.at.y : 0;
      for (let y = Math.max(0, cy - 2 * r); y <= Math.min(this.H - 1, cy + 2 * r); y++) for (let x = Math.max(0, cx - 2 * r); x <= Math.min(this.W - 1, cx + 2 * r); x++) { const i = x + y * this.W; if (!T.sunZ[i]) T.sunZ[i] = 1; }
      z.cells.forEach(i => { if (i >= 0 && i < N) T.sunZ[i] = 3; });
    }
  }
  T.losC = new Map(); T.covC = new Map(); T.fogOC = new Map(); this._sightOn = undefined; this._lm = null;
  T.any = T.any || (this.zones || []).length > 0;
  this.boardChanged();
};
/* ----- damage zones (ext.zone.dmg): Spirit Guardians, Moonbeam, Wall of Fire… hurt whoever is in them as the rounds go by.
   A creature takes the spell's save-for-damage when it starts its turn in the zone or moves into it (or the zone moves onto it),
   at most once a round per zone; the cast itself counts as that round's hit. A zone with ext.zone.follow moves with its caster;
   it ends when concentration does, or after ext.hold rounds ----- */
Sim.prototype.zoneCells = function (z) {
  if (!z.follow) return z.cells;
  const s = this.byId[z.src];
  if (!s || s.x === undefined) return z.cells;
  if (s.removed) return NO_CELLS;                       // it went with its caster (Maze): nothing here is in it
  if (z.aura && (s.dead || !s.onBoard)) return NO_CELLS;      // an aura of its body (Aberrant Ground) goes with it: dead, under the ground
  const n = s.n || 1, key = s.x + ',' + s.y + ',' + n;
  if (z._at !== key) {
    z._at = key;
    const c = new Set(this.cellsFor(Object.assign({}, z.spec, { bn: n > 1 ? n : z.spec.bn }), s.x, s.y, s.x, s.y, s.x, s.y).map(q => q[0] + q[1] * this.W));   // walls and sight lines cut it, as for an instant burst
    if (z.body) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (s.x + i < this.W && s.y + j < this.H) c.add(s.x + i + (s.y + j) * this.W);   // its own body is in it (Darkness Aura)
    z._cells = c;
  }
  return z._cells;
};
const NO_CELLS = new Set();
/* the sight and ground zones that follow a creature (docs/ai-v2.md "The last of the SRD", 3): where it stands now (applyZones reads z.cells).
   u: only its own (it moved, died, went under); null: every one (a turn starts: a hop or a push moved one) */
Sim.prototype.zoneFollow = function (u) {
  let moved = false;
  for (const z of this.zones) {
    if (!z.follow || z.dmg || (u && z.src !== u.uid)) continue;
    const c = this.zoneCells(z);
    if (c === z.cells) continue;
    z.cells = c; moved = true;
    this.zoneShift(z);
  }
  if (moved) this.applyZones();
};
/* always-on auras of a creature's body (ext.auraZone = { name, size, rough }: "The ground in a 10-foot Emanation originating from the mouther is
   Difficult Terrain"): a following zone from the start of the fight */
Sim.prototype.auraZones = function () {
  let any = false;
  for (const u of this.units) {
    const A = u.auraZone;
    if (!A || u.dead || !u.onBoard) continue;
    const zid = this.zoneSeq = (this.zoneSeq || 0) + 1;
    const z = { zid, src: u.uid, id: 'aura:' + A.name, name: A.name, aura: true, follow: true, spec: { shape: 'emanation', size: A.size, explicit: true }, rough: A.rough || 0, cells: NO_CELLS, zkind: 'rough' };
    z.cells = this.zoneCells(z);
    this.zones.push(z); any = true;
    if (this.record) this.ev('zone', `${A.name}: the ground around ${u.name} is difficult`, { uid: u.uid, zid, cells: [...z.cells].map(i => [i % this.W, (i / this.W) | 0]), zkind: 'rough' });
  }
  if (any) this.applyZones();
};
Sim.prototype.zoneHit = function (z, t) {
  const s = this.byId[z.src];
  if (!s || t.dead || !t.onBoard || z.hit[t.uid] === this.round) return;
  if (z.spare && t.team === s.team) return;            // the creatures the caster picked to spare
  if (this.anyGlobe && this.globeStops(s, z.act, t, z.lvl)) return;      // behind a Globe of Invulnerability
  z.hit[t.uid] = this.round;
  if (t.spellWard && this.spellWarded(s, z.act, t, z.lvl)) { this.wardShrug(s, z.act, t, z.lvl); return; }
  let act = z.act;
  if (act.riderEffect && t.buffs.some(b => b.id === act.id && b.src === s.uid)) act = Object.assign({}, act, { riderEffect: null });   // already held
  const at = this.mark(), keepC = this._coverFrom;
  this._coverFrom = null;
  try { this.resolveAttackAction(s, act, [t], { aura: true }); } finally { this._coverFrom = keepC; }
  this.hoist(at);
};
/* start of u's turn */
Sim.prototype.zoneTick = function (u) {
  if (!this.zones || !this.zones.length) return;
  if (this.anyFollow) this.zoneFollow(null);
  if (!u.onBoard) return;
  for (const z of this.zones.slice()) if (z.dmg && !u.dead && this.coversIn(this.zoneCells(z), u)) this.zoneHit(z, u);
};
/* after u has moved: it walked into a zone, or it is the caster and its zone has moved onto others */
Sim.prototype.zoneEnter = function (u) {
  if (!this.zones || !this.zones.length) return;
  if (this.anyFollow) this.zoneFollow(u);
  for (const z of this.zones.slice()) {
    if (!z.dmg) continue;
    if (z.follow && z.src === u.uid) {
      this.zoneShift(z);
      for (const o of this.units.slice()) if (o !== u && o.onBoard && !o.dead && this.coversIn(this.zoneCells(z), o)) this.zoneHit(z, o);
    } else if (!u.dead && u.onBoard && this.coversIn(this.zoneCells(z), u)) this.zoneHit(z, u);
  }
};
Sim.prototype.zoneShift = function (z) {
  if (!this.record) return;
  const cells = [...this.zoneCells(z)];
  this.ev('zoneEnd', `${z.name} moves`, { uid: z.src, zid: z.zid });
  z.zid = this.zoneSeq = (this.zoneSeq || 0) + 1;
  this.ev('zone', `${z.name} follows its caster`, { uid: z.src, zid: z.zid, cells: cells.map(i => [i % this.W, (i / this.W) | 0]), zkind: z.zkind || 'dmg' });
};
/* a damage zone whose duration has run out */
Sim.prototype.expireZones = function () {
  for (const z of (this.zones || []).slice()) {
    if (!z.dmg || this.round <= z.until) continue;
    const s = this.byId[z.src];
    if (s && s.concentrating === z.id) this.endConcentration(s, 'the spell runs out');
    else if (this.zones.includes(z)) { this.zones = this.zones.filter(x => x !== z); this.ev('zoneEnd', `${z.name} fades`, { uid: z.src, zid: z.zid }); this.applyZones(); }
  }
};
/* ----- Silence and Globe of Invulnerability (docs/ai-v2.md "The last spells") ----- */
/* is u inside a Silence (no spell with a Verbal component; immune to Thunder damage) */
Sim.prototype.silentAt = function (u) {
  if (!this.anySilence || !u.onBoard) return false;
  for (const z of this.zones) if (z.silence && this.coversIn(z.cells, u)) return true;
  return false;
};
/* the spell's level as cast (a cantrip 0; an innate spell its own level), or -1 for something that is not a spell */
const spellLevelOf = (u, a) => a._spell ? (a._spell.level ? (u.castLevel || a._spell.level) : 0) : a.ext && a.ext.innateSpell ? (+a.ext.innateLevel || 0) : -1;
/* does a Globe of Invulnerability keep u's spell a off t: t inside a globe, u outside it, the spell's level at most the globe's */
Sim.prototype.globeStops = function (u, a, t, lvl) {
  if (!this.anyGlobe || !t.onBoard) return false;
  const L = lvl !== undefined ? lvl : spellLevelOf(u, a);
  if (L < 0) return false;
  for (const z of this.zones) if (z.globe && L <= z.globe && this.coversIn(z.cells, t) && !(u.onBoard && this.coversIn(z.cells, u))) return true;
  return false;
};
/* Limited Magic Immunity (u.spellWard; docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership"): does u's spell a, cast at lvl, do nothing to t?
   "Unless it wishes to be": the heals and buffs of its own side work. A weapon cantrip's hit is the weapon's */
Sim.prototype.spellWarded = function (u, a, t, lvl) {
  if (!t.spellWard || t === u || t.dead || (u.team === t.team && (a.type === 'heal' || a.type === 'buff')) || weaponCantrip(a)) return false;
  const L = lvl !== undefined && lvl >= 0 ? lvl : wardLevel(u, a);
  return L >= 0 && L <= t.spellWard.level;
};
/* spellLevelOf, and a Quickened cantrip written as a plain attack (the built-in Sorcerer's) is a cantrip */
const wardLevel = (u, a) => { const L = spellLevelOf(u, a); return L < 0 && a.ext && a.ext.magical && /^quickened /i.test(a.name || '') ? 0 : L; };
/* the same as u's side knows it (kSpellWard), for its AI; a planning copy carries the level it would be cast at */
Sim.prototype.kWarded = function (u, a, t) {
  if (!t.spellWard) return false;
  const L = a._spell ? a._spell.level || 0 : wardLevel(u, a);
  return L <= this.kSpellWard(u, t) && this.spellWarded(u, a, t, L);
};
/* it shrugs the spell off, and everybody sees at what level (t.wardSeen, read by kSpellWard) */
Sim.prototype.wardShrug = function (u, a, t, lvl) {
  t.wardSeen = Math.max(t.wardSeen === undefined ? -1 : t.wardSeen, lvl !== undefined ? lvl : wardLevel(u, a));
  if (this.record) this.ev('effect', `${t.name} is unaffected by ${a.name}`, { uid: t.uid });
};
/* the squares of a globe around u: the emanation and u's own body */
function globeCells(sim, u, size) {
  const n = u.n || 1, cells = new Set(sim.cellsFor({ shape: 'emanation', size, explicit: true, bn: n }, u.x, u.y, u.x, u.y, u.x, u.y).map(c => c[0] + c[1] * sim.W));
  for (let y = u.y; y < u.y + n; y++) for (let x = u.x; x < u.x + n; x++) cells.add(x + y * sim.W);
  return cells;
}
/* casting Globe of Invulnerability: an immobile 10-ft emanation where the caster stands, against spells of 5th level or lower (one more a slot level above 6th) */
Sim.prototype.globeCast = function (u, a) {
  if (concSpell(a) && u.concentrating !== a.id) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = u.castLevel || 0; u.concUntil = this.round + ((a.ext && a.ext.hold) || 10) - 1; }
  const L = spellLevelOf(u, a), size = a.ext.zone.size || 10;
  const cells = globeCells(this, u, size);
  const zid = this.zoneSeq = (this.zoneSeq || 0) + 1, name = String(a.name).replace(/ \(L\d\)$/, '');
  this.zones = this.zones.filter(z => !(z.src === u.uid && z.id === a.id));
  this.zones.push({ zid, src: u.uid, id: a.id, cells, globe: 5 + Math.max(0, L - 6), lvl: L, conc: concSpell(a), name });
  this.applyZones();
  this.ev('zone', `${name}: no spell of level ${5 + Math.max(0, L - 6)} or lower cast from outside reaches inside`, { uid: u.uid, zid, cells: [...cells].map(i => [i % this.W, (i / this.W) | 0]), zkind: 'ward' });
  return true;
};
/* Plant Growth's excluded areas: the caster leaves out every square nearer one of its own side than any foe (cells: a Set, changed in place) */
Sim.prototype.overgrowCut = function (u, cells) {
  const W = this.W, mine = this.alliesOf(u).filter(o => o.onBoard && !o.dead), foes = this.enemiesOf(u).filter(o => o.onBoard && !o.dead);
  const near = (list, x, y) => list.reduce((m, o) => Math.min(m, this.gapTo(x, y, 1, o)), Infinity);
  for (const i of [...cells]) { const x = i % W, y = (i / W) | 0; if (near(mine, x, y) <= near(foes, x, y)) cells.delete(i); }
};
/* the targets a spell can still affect (doAction) */
Sim.prototype.globeFilter = function (u, a, targets) {
  const out = targets.filter(t => !this.globeStops(u, a, t));
  if (out.length < targets.length) this.ev('effect', `the Globe of Invulnerability stops ${u.name}'s ${a.name} (${targets.filter(t => out.indexOf(t) < 0).map(t => t.name).join(', ')})`, { uid: u.uid });
  return out;
};
/* an area attack that deals fire damage (it sets fuel alight) */
const fireArea = a => !!(a && a.ext && /\bfire\b/i.test(String(a.ext.damageType || '')));
/* ----- painted hazards and fire (docs/ai-v2.md "Map features") -----
   A creature on a hazard square (the worst under its body, on the ground) takes its damage when it enters (each step, a push, a landing) or
   starts its turn there, once a round per hazard kind. */
Sim.prototype.hazardHit = function (u, start) {
  this._hzStop = false;
  if (!this.T.anyHz || !u || u.dead || !u.onBoard) return 0;
  const hz = this.hazardOn(u.x, u.y, u.n || 1, u.alt || 0), idx = this._hzIdx;
  if (hz === HAZARDS.water && u.burnOn && !(u.alt > 0)) this.putOut(u, 'deep water');      // submerged: the fire goes out (Burning)
  // Water Susceptibility (docs/ai-v2.md "The last of the SRD", 2): its dice for every 5 ft it moves in water (each step, a push or a landing, not standing)
  if (hz === HAZARDS.water && u.waterHurt && !start && !(u.alt > 0)) {
    const at = this.mark(), d = this.damage(u, u, Math.max(0, Math.floor(rollDice(u.waterHurt.dice, this.R, false))), { type: u.waterHurt.type });
    u.dmgDealt -= d; this.showRule(u, 'waterHurt');
    this.ev('digest', `${u.name} takes ${d} ${u.waterHurt.type} damage moving in the water`, { uid: u.uid, target: u.uid, dmg: d });
    this.hoist(at);
    return d;
  }
  if (!hz || hz.still || (start && hz.enter)) return 0;     // deep water does nothing; ice and traps only when entered (Phase 14)
  const key = u.uid + ':' + hz.id;
  if (!this.hzHits) this.hzHits = new Map();
  if (this.hzHits.get(key) === this.round) return 0;
  this.hzHits.set(key, this.round);
  const at = this.mark();
  // typed terrain (docs/ai-v2.md "Phase 14"): a save, then the damage (half on a save when it says so) and the condition on a failure
  let failed = true, d = 0;
  if (hz.save) {
    const s = this.saveRoll(u, hz.save.dc, null, hz.save.ab);
    failed = !s.success;
    this.ev('save', `${u.name}: ${hz.name}, DC ${hz.save.dc} ${hz.save.ab.toUpperCase()} — ${failed ? 'failed' : 'saved'}`, { uid: u.uid, target: u.uid, hit: failed, dmg: 0 });
  }
  if (hz.dice && (failed || hz.save.half)) {
    const roll = Math.max(0, Math.floor(rollDice(hz.dice, this.R, false)));
    d = this.damage(u, u, failed ? roll : Math.floor(roll / 2), { type: hz.type });
    u.dmgDealt -= d;      // the ground hurt it; it is no one's damage dealt
    this.ev('digest', `${u.name} takes ${d} ${hz.type} damage from the ${hz.name}`, { uid: u.uid, target: u.uid, dmg: d });
  }
  if (hz.cond && failed && !u.dead && u.hp > 0) {
    const C = hz.cond, b = this.addBuff(u, { uid: 'terrain', team: '' }, { id: 'hz:' + hz.id, name: hz.name, ext: {} }, { condition: C.condition, duration: C.duration }, C.ab ? { dc: hz.save ? hz.save.dc : 10, saveAbility: C.ab } : null);
    if (b && !b.immune && !b.already) { this._hzStop = true; this.ev('effect', `${u.name} is ${C.condition.toLowerCase()} (${hz.name})`, { uid: u.uid }); }
  }
  if (hz.once && idx !== undefined && this.T.hz[idx] === hz.id) {        // a trap goes off once
    this.T.hz[idx] = 0;
    this.T.anyHz = false;
    for (let i = 0; i < this.T.hz.length; i++) if (this.T.hz[i]) { this.T.anyHz = true; break; }
    this.boardChanged();
    if (this.record) this.ev('zone', `${hz.name} is sprung`, { zid: this.zoneSeq = (this.zoneSeq || 0) + 1, cells: [[idx % this.W, (idx / this.W) | 0]], zkind: 'ash' });
  }
  this.hoist(at);
  return d;
};
/* a shut door u's body stands on opens, for the rest of the fight (docs/ai-v2.md "Phase 14") */
Sim.prototype.openDoor = function (u) {
  const T = this.T, n = u.n || 1;
  let any = false;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const p = u.x + i, q = u.y + j, k = p + q * this.W; if (p < this.W && q < this.H && T.shut[k]) { T.shut[k] = 0; any = true; } }
  if (!any) return;
  T.losC = new Map(); T.solC = new Map(); T.covC = new Map(); T.fogOC = new Map(); this._sightOn = undefined; this._lm = null; T.lampDirty = true;
  this.boardChanged();
  if (this.record) this.ev('effect', `${u.name} opens a door`, { uid: u.uid });
};
/* the fire state for this fight: per square 0 not burning, n > 0 the rounds a fuel square has burnt, -1 burnt out (null: no fuel on the map) */
Sim.prototype.fireSetup = function () {
  const T = this.T;
  this.fire = null; this.hzHits = new Map();
  if (!T.anyFuel) return;
  const N = this.W * this.H, f = this.fire = new Int8Array(N);
  if (T.hz) for (let i = 0; i < N; i++) if (T.fuel[i] && T.hz[i] === HAZARDS.fire.id) f[i] = 1;
};
/* ----- burning (SRD 5.2 Burning; docs/ai-v2.md "Burning and jumps") -----
   1d4 fire at the start of each of its turns (the ongoing-damage loop in turn reads b.dot) until put out: its action, lying prone (manDo
   'extinguish'), or deep water (hazardHit). One fire at a time; none on a creature fire can't hurt or that stands in deep water. */
const BURN_A = { id: 'burning', name: 'Burning', ext: { damageType: 'fire' } };
Sim.prototype.burning = function (u) { return !!(u && u.burnOn && u.buffs.some(b => b.id === 'burning')); };
Sim.prototype.setBurning = function (t, src, dice) {      // (dice: a statblock's own, "ignites … takes 5 (1d10) fire damage at the start of each of its turns")
  if (!t || t.dead || t.hp <= 0 || !t.onBoard || this.burning(t) || damageMultFor(BURN_A, t) === 0) return false;
  if (this.T.anyHz && !(t.alt > 0) && this.hazardOn(t.x, t.y, t.n || 1, 0) === HAZARDS.water) return false;
  this.addBuff(t, src || t, BURN_A, { duration: 'entire encounter' }, { dot: typeof dice === 'string' ? dice : '1d4' });
  t.burnOn = true;
  if (src && src !== t) { const side = src.team === 'party' ? 'foes' : 'party'; src.alightSeen = true; if (this.learning(side)) this.kind(side, src).alight = true; }    // kAlights
  this.ev('effect', `${t.name} starts burning`, { uid: t.uid, burn: true });
  return true;
};
Sim.prototype.putOut = function (u, why) {
  if (!this.burning(u)) return false;
  this.dropBuffs(u, b => b.id === 'burning');
  u.burnOn = false;
  this.ev('effect', `${u.name} is no longer burning (${why})`, { uid: u.uid });
  return true;
};
/* fuel squares caught by a fire area (Fireball, Burning Hands, a red dragon's breath) catch fire */
Sim.prototype.ignite = function (cells, u) {
  if (!this.fire) return 0;
  const T = this.T, W = this.W, lit = [];
  for (const c of cells) {
    const i = c[0] + c[1] * W;
    if (i < 0 || i >= this.fire.length || !T.fuel[i] || this.fire[i] !== 0 || (T.hz && T.hz[i])) continue;
    lit.push(i);
  }
  if (!lit.length) return 0;
  this.fireSet(lit, [], u ? `${u.name}'s fire sets ${lit.length} square${lit.length > 1 ? 's' : ''} alight` : '');
  return lit.length;
};
Sim.prototype.fireSet = function (lit, out, why) {
  const T = this.T, W = this.W, N = W * this.H;
  if (!T.hz) T.hz = new Uint8Array(N);
  for (const i of lit) { T.hz[i] = HAZARDS.fire.id; this.fire[i] = 1; }
  for (const i of out) { T.hz[i] = 0; this.fire[i] = -1; }
  T.anyHz = false;
  for (let i = 0; i < N; i++) if (T.hz[i]) { T.anyHz = true; break; }
  this.lightPaint();
  this.boardChanged();
  if (this.record) {
    const xy = list => list.map(i => [i % W, (i / W) | 0]);
    if (lit.length) { const zid = this.zoneSeq = (this.zoneSeq || 0) + 1; this.ev('zone', why || `the fire spreads (${lit.length} square${lit.length > 1 ? 's' : ''})`, { zid, cells: xy(lit), zkind: 'fire' }); }
    if (out.length) { const zid = this.zoneSeq = (this.zoneSeq || 0) + 1; this.ev('zone', `the fire burns out on ${out.length} square${out.length > 1 ? 's' : ''}`, { zid, cells: xy(out), zkind: 'ash' }); }
  }
};
/* the start of a round: every burning fuel square sets each fuel neighbour alight with chance FIRE.spread, and burns out after FIRE.burn rounds.
   Nothing is rolled while no fuel burns. */
Sim.prototype.fireTick = function () {
  const f = this.fire;
  if (!f) return;
  const T = this.T, W = this.W, H = this.H, lit = [], out = [], seen = new Set();
  let any = false;
  for (let i = 0; i < f.length; i++) if (f[i] > 0) { any = true; break; }
  if (!any) return;
  for (let i = 0; i < f.length; i++) {
    if (!(f[i] > 0)) continue;
    const x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = nx + ny * W;
      if (!T.fuel[n] || f[n] !== 0 || T.hz[n] || seen.has(n)) continue;
      if (this.R() < FIRE.spread) { lit.push(n); seen.add(n); }
    }
    if (++f[i] > FIRE.burn) out.push(i);
  }
  if (lit.length || out.length) this.fireSet(lit, out);
};
/* ----- summons and companions (docs/ai-v2.md "Summons and companions") ----- */
/* casting a summon (ext.summon): its creatures, made at the slot level it was cast at, appear near the caster and join the order */
/* a corpse u can raise with a (ext.summon.corpse = { types, within, fresh }: Create Specter): dead, of those types, dead no longer than fresh
   rounds, its body within reach, not raised before; the nearest */
Sim.prototype.corpseFor = function (u, a) {
  const C = a.ext.summon.corpse;
  let best = null, bd = Infinity;
  for (const t of this.units) {
    if (!t.dead || t.risen || t.fled || t.summon || t.removed || t.swallowedBy || (t.diedAt !== undefined && this.round - t.diedAt > (C.fresh || 10))) continue;
    const ty = String(t.isPC ? 'humanoid' : (t.tpl && t.tpl.type) || '').toLowerCase();
    if (C.types && C.types.length && !C.types.some(x => ty.indexOf(x) === 0)) continue;
    const d = this.gapTo(u.x, u.y, u.n, t) * 5;
    if (d <= (C.within || 5) && d < bd) { bd = d; best = t; }
  }
  return best;
};
/* room to make more (Create Specter): a corpse to raise, and fewer than its cap alive */
Sim.prototype.summonRoom = function (u, a) {
  const S = a.ext.summon;
  if (S.max && this.summonN && this.units.filter(o => o.summon && o.summon.by === u.uid && o.summon.id === a.id && !o.dead).length >= S.max) return false;
  return !S.corpse || !!this.corpseFor(u, a);
};
Sim.prototype.summonCast = function (u, a) {
  const def = a.ext.summon, base = a._spell ? a._spell.level : (+def.level || 0), L = a._spell && a._spell.level ? (u.castLevel || base) : Math.max(base, +def.at || 0);
  const k = Math.max(0, L - base), n = Math.max(1, Math.floor((+def.count || 1) + (+def.countUp || 0) * k));
  const conc = !!(concSpell(a) && u.concentrating === a.id);         // spend() took up the concentration
  // what this action made before goes (one Eldritch Cannon at a time); a concentration spell's went when spend() ended the old casting.
  // def.keep: they stay (Create Specter's specters)
  if (this.summonN && !def.keep) for (const o of this.units) if (o.summon && o.summon.by === u.uid && o.summon.id === a.id && !o.dead) this.dismiss(o, 'replaced');
  const body = def.corpse ? this.corpseFor(u, a) : null;
  if (def.corpse && !body) { this.ev('summon', `${u.name}: ${a.name} — no corpse to raise`, { uid: u.uid, made: [] }); return true; }
  if (body) body.risen = true;
  const name = String(a.name).replace(/ \(L\d\)$/, ''), made = [];
  for (let i = 0; i < n; i++) {
    const o = makeUnit(summonTemplate(def, L, base, u, a.id), u.team, i, n, false);
    this.summonSeq = (this.summonSeq || 0) + 1;
    o.uid += '#' + this.summonSeq; o.key += '#' + this.summonSeq;
    o.owner = u.uid;
    o.summon = { by: u.uid, id: a.id, conc, until: a.ext.hold ? this.round + a.ext.hold - 1 : 1e9, command: def.command === 'bonus' ? 'bonus' : 'free',
      idle: def.idle === 'none' ? 'none' : 'dodge', turn: def.turn === 'roll' ? 'roll' : 'after', name };
    if (def.real) o.summon.real = true;                                   // a creature of its own, not a spell's: it is slain, not gone
    if (def.withOwner) o.summon.withOwner = true;
    if (def.leash) o.summon.leash = +def.leash;
    // a raised corpse's spirit rises in the corpse's space or the nearest free one
    const at = body ? (this.fits(o, body.x, body.y) ? { x: body.x, y: body.y } : this.summonSpot(o, body, 30)) : this.summonSpot(o, u, +def.near || 30);
    if (!at) break;                                                       // no room for it
    o.x = at.x; o.y = at.y;
    this.addUnit(o, u);
    made.push(o);
  }
  this.ev('summon', made.length ? `${u.name}: ${name} — ${made.map(o => o.name).join(', ')} appear${made.length === 1 ? 's' : ''}` : `${u.name}: ${name} — there is no room for it`, { uid: u.uid, target: made[0] && made[0].uid, made: made.map(o => o.uid) });
  return true;
};
/* where a summon appears: a square its body fits, within near ft of its owner and in its sight, from which it can act soonest (closest to
   being in reach of a foe with its best attack), then nearest its owner */
Sim.prototype.summonSpot = function (o, u, near) {
  const R = Math.max(1, Math.round(near / 5)), foes = this.enemiesOf(u).filter(e => e.onBoard && this.alive(e));
  let reach = 5;
  for (const a of o.actions) if (a.type === 'atk' && a.actionSlot === 0) reach = Math.max(reach, a._range || 5);
  const mn = this._mn; this._mn = o.n || 1;
  let best = null;
  for (let y = u.y - R; y <= u.y + R; y++) for (let x = u.x - R; x <= u.x + R; x++) {
    if (!this.fits(o, x, y) || this.gapTo(x, y, o.n, u) * 5 > near || !this.losB(u.x, u.y, u.n, x, y, o.n)) continue;
    let gap = 0;
    if (foes.length) { gap = Infinity; for (const e of foes) gap = Math.min(gap, Math.max(0, this.distXY(x, y, e) - reach)); }
    const sc = gap * 100 + this.gapTo(x, y, o.n, u);
    if (!best || sc < best.sc) best = { x, y, sc };
  }
  this._mn = mn;
  return best;
};
/* a summon goes: its spell ends, its time runs out, the fight ends, something replaces it. Off the board for good */
Sim.prototype.dismiss = function (o, why) {
  if (o.dead) return;
  this.boardChanged(); this._flyMapVer = -1;
  if (o.removed) { o.removed = null; this.awayN = Math.max(0, (this.awayN || 0) - 1); }      // away when its spell ended: it does not come back
  o.alt = 0;
  this.endConcentration(o, 'gone');
  o.dead = true; o.fled = 'vanished'; o.onBoard = false;
  this.releaseGrappleOf(o);
  if (o.grappledBy) { o.grappledBy = null; o.grappleInfo = null; }
  for (const vid of o.inside.slice()) this.expel(o, this.byId[vid], 'freed');
  if (o.swallowedBy) { const w = this.byId[o.swallowedBy]; if (w) w.inside = w.inside.filter(x => x !== o.uid); o.swallowedBy = null; }
  this.ev('flee', `${o.name} vanishes${why ? ' (' + why + ')' : ''}`, { uid: o.uid });
};
/* the last creature a concentration summon made is gone: the spell has nothing left to hold, its caster stops concentrating on it */
Sim.prototype.summonGone = function (o) {
  const S = o.summon, ow = this.byId[S.by];
  if (!ow || ow.concentrating !== S.id) return;
  if (this.units.some(x => x !== o && x.summon && x.summon.by === S.by && x.summon.id === S.id && !x.dead)) return;
  this.endConcentration(ow, 'its summons are gone');
  if (this.record) this.ev('effect', `${ow.name}'s ${S.name} ends: nothing is left of it`, { uid: ow.uid });
};
/* round start: summons whose time is up go */
Sim.prototype.summonTick = function () {
  for (const o of this.units) if (o.summon && !o.dead && o.summon.leash && o.onBoard) {      // Animate Trees: more than 120 ft from the treant, it takes root
    const ow = this.byId[o.summon.by];
    if (ow && ow.onBoard && !ow.dead && this.dist(o, ow) > o.summon.leash) this.dismiss(o, 'too far from ' + ow.name);
  }
  for (const o of this.units) if (o.summon && !o.dead && this.round > o.summon.until) {
    const ow = this.byId[o.summon.by];
    if (o.summon.conc && ow && ow.concentrating === o.summon.id) this.endConcentration(ow, 'the spell runs out');
    else this.dismiss(o, 'the spell runs out');
  }
};
/* a 'bonus' companion acts freely when its owner is not there to command it (incapacitated, down, away, gone) */
Sim.prototype.ownerCommands = function (o) {
  const ow = this.byId[o.owner];
  return !!(ow && !ow.dead && ow.hp > 0 && ow.onBoard && !ow.removed && !this.incap(ow));
};
/* ----- removed from the fight: Banishment, Maze, Plane Shift (docs/ai-v2.md "Removed from the fight") -----
   A removed creature is off the board (onBoard false, as a swallowed one), so nothing targets, catches or meets it; t.removed says what
   holds it there: { kind, by (caster uid), id (the spell's action id: the caster's concentration), name, home, until (last round), dc } */
Sim.prototype.removeFrom = function (t, u, a) {
  const X = a.ext.remove;
  this.boardChanged();
  if (X.forGood) { this.goneForGood(t, `${u.name}'s ${a.name}`); return; }
  t.removed = { kind: X.kind, by: u.uid, id: a.id, name: String(a.name).replace(/ \(L\d\)$/, ''), home: { x: t.x, y: t.y }, until: X.conc ? u.concUntil : this.round, dc: X.dc || 0 };
  this.awayN = (this.awayN || 0) + 1;
  this.mountOff(t, 'its mount vanishes');
  t.onBoard = false; this._flyMapVer = -1;
  this.releaseGrappleOf(t);
  if (t.grappledBy) { t.grappledBy = null; t.grappleInfo = null; }
  for (const vid of t.inside.slice()) this.expel(t, this.byId[vid], 'freed');
  this.ev('effect', X.kind === 'wall' || X.kind === 'sphere' ? `${t.name} is shut away behind ${t.removed.name}` : X.kind === 'maze' ? `${t.name} vanishes into a labyrinthine demiplane (${t.removed.name})`
    : X.kind === 'object' ? `${t.name} is turned into a harmless object (${t.removed.name})` : `${t.name} is banished to a harmless demiplane (${t.removed.name})`, { uid: u.uid, target: t.uid });
  if (X.kind === 'banishment' || X.kind === 'object') this.endConcentration(t, X.kind === 'object' ? 'an object' : 'banished');     // Incapacitated there, or an object: its own concentration ends (2024)
};
/* out for the rest of the day: Banishment's full minute on an Aberration, Celestial, Elemental, Fey or Fiend; 2014 Plane Shift */
Sim.prototype.goneForGood = function (t, why) {
  this.boardChanged();
  if (t.removed) { t.removed = null; this.awayN = Math.max(0, (this.awayN || 0) - 1); }
  t.alt = 0;
  this.endConcentration(t, 'gone');
  this.mountOff(t, 'its mount vanishes');
  t.dead = true; t.fled = 'banished'; t.onBoard = false;
  this.releaseGrappleOf(t);
  if (t.grappledBy) { t.grappledBy = null; t.grappleInfo = null; }
  for (const vid of t.inside.slice()) this.expel(t, this.byId[vid], 'freed');
  this.ev('flee', `${t.name} is sent to another plane for good (${why})`, { uid: t.uid });
};
/* the spell that holds it ends: back in the space it left, or the nearest one its body fits */
Sim.prototype.comeBack = function (o, why) {
  const R = o.removed;
  if (!R) return;
  o.removed = null; this.awayN = Math.max(0, (this.awayN || 0) - 1);
  if (o.dead) return;
  let at = this.fits(o, R.home.x, R.home.y) ? R.home : null;
  for (let r = 1; !at && r < Math.max(this.W, this.H); r++) for (let dy = -r; dy <= r && !at; dy++) for (let dx = -r; dx <= r && !at; dx++)
    if (Math.max(Math.abs(dx), Math.abs(dy)) === r && this.fits(o, R.home.x + dx, R.home.y + dy)) at = { x: R.home.x + dx, y: R.home.y + dy };
  if (!at) at = R.home;
  o.x = at.x; o.y = at.y; o.onBoard = true;
  this.boardChanged(); this._flyMapVer = -1;
  this.ev('effect', `${o.name} reappears${at === R.home ? '' : ' nearby'}: ${R.name} ends (${why || 'the spell ends'})`, { uid: o.uid });
  if (o.alt > 0) this.fallCheck(o);
};
/* ---- possession (ext.possess: { imm }; docs/ai-v2.md "Fanmade statblocks, round 3") ----
   On a failed save the possessor disappears into the target (u.removed, kind 'possession') and the target fights for the possessor's side with its weapon
   attacks alone; t.poss keeps what is put aside. It ends when the body drops to 0 HP or the fight ends (possessEnd): the possessor stands beside it */
const POSS_KEEP = ['team', 'actions', 'surges', 'smites', 'smiteA', 'sneak', 'traits', 'manActs', 'v2P', 'tier', 'hasSpells', 'casterKind'];
const FIST = { id: 'poss:fist', name: 'Unarmed Strike', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', target: 'enemy with least HP', toHit: 3, dpr: 2, ext: { range: 5, damageType: 'bludgeoning' }, _range: 5 };
/* what a possessor can do with t's body: its weapon attacks that cost nothing */
Sim.prototype.possActs = function (t) {
  const L = t.actions.filter(a => a.type === 'atk' && !a.useSaves && !a._spell && a.actionSlot === 0 && !(a.ext && (a.ext.innateSpell || a.ext.resource || a.ext.itemSpell || a.ext.swallow)) && freqKind(a.freq) === 'at will');
  return L.length ? L : [FIST];
};
Sim.prototype.possessCast = function (u, a, targets) {
  for (const t of targets) {
    if (t.team === u.team || t.dead || t.hp <= 0 || !t.onBoard || t.poss || (t.possImm && t.possImm[u.tplId])) continue;
    const dc = Number(avgDice(a.saveDC)), sab = a.ext.saveAbility;
    this._saveStakes = 1; this._saveA = a; this._saveCond = 'Incapacitated';
    const s = this.saveRoll(t, dc, u, sab);
    this._saveStakes = 0; this._saveCond = null; this._saveA = null;
    (t.possImm = t.possImm || {})[u.tplId] = 1;            // saved, or possessed once: immune to it for 24 hours
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc}${sab ? ' ' + sab.toUpperCase() : ''} — ${s.success ? 'saved' : 'affected (possessed)'}`, { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: this.dist(u, t) > 5 });
    if (s.success) continue;
    this.possessInto(t, u, a);
    break;                                                 // it is inside one body now
  }
  return true;
};
Sim.prototype.possessInto = function (t, u, a) {
  if (t.shape) this.shapeBack(t, 'possessed');
  this.endConcentration(t, 'possessed');
  this.endConcentration(u, 'inside ' + t.name);
  for (const x of [t, u]) {
    this.releaseGrappleOf(x); this.mountOff(x, '');
    if (x.grappledBy) { x.grappledBy = null; x.grappleInfo = null; }
  }
  const was = {};
  POSS_KEEP.forEach(k => { was[k] = t[k]; });
  t.poss = { by: u.uid, was };
  Object.assign(t, { team: u.team, actions: this.possActs(t), surges: [], smites: [], smiteA: null, sneak: null, traits: null, manActs: null, v2P: u.v2P, tier: u.tier, hasSpells: false, focus: null });
  u.removed = { kind: 'possession', by: u.uid, id: 'poss:' + t.uid, name: a.name, home: { x: u.x, y: u.y }, until: 1e9, dc: 0 };
  this.awayN = (this.awayN || 0) + 1;
  u.onBoard = false; u.alt = 0; this._flyMapVer = -1;
  this.possN = (this.possN || 0) + 1;
  this.boardChanged();
  this.ev('effect', `${u.name} disappears into ${t.name} and controls the body`, { uid: u.uid, target: t.uid });
};
Sim.prototype.possessEnd = function (t, why) {
  const P = t.poss, u = P && this.byId[P.by];
  if (!P) return;
  t.poss = null; this.possN--;
  Object.assign(t, P.was); t.focus = null;
  this.releaseGrappleOf(t);
  this.boardChanged();
  if (u && u.removed && u.removed.kind === 'possession') { u.removed.home = { x: t.x, y: t.y }; this.comeBack(u, why); }
};
/* an Intelligence check (Maze's Study): the Int modifier from the statblock's scores, else its Int save */
Sim.prototype.intCheck = function (u) {
  const sc = u.tpl && u.tpl.ext && u.tpl.ext.scores;
  return sc && typeof sc.int === 'number' ? Math.floor((sc.int - 10) / 2) : this.saveBonusFor(u, 'int');
};
/* casting a removal (a debuff with ext.remove): Plane Shift's touch first, then the save (Maze: none), then away it goes */
Sim.prototype.removeCast = function (u, a, targets) {
  const X = a.ext.remove;
  // an innate copy (a statblock's "1/day: Banishment") has no spellbook concentration: the spell brings its own
  if (X.conc && u.concentrating !== a.id) { this.endConcentration(u, 'casts ' + a.name); u.concentrating = a.id; u.concLevel = u.castLevel || 0; u.concUntil = this.round + ((a.ext && a.ext.hold) || 10) - 1; }
  for (const t of targets) {
    if (t.team === u.team || t.dead || !t.onBoard) continue;
    if (X.attack) {
      const atk = Object.assign({}, a, { type: 'atk', toHit: X.toHit !== undefined ? X.toHit : Number(avgDice(a.saveDC)) - 8, _range: 5 });
      const r = this.attackRoll(u, t, atk);
      if (!r.hit) { this.ev('attack', `${u.name} → ${t.name}: ${a.name}, melee spell attack ${r.total} vs AC ${r.ac} — misses`, { uid: u.uid, target: t.uid, hit: false, dmg: 0 }); continue; }
    }
    const dc = Number(avgDice(a.saveDC)), sab = a.ext.saveAbility;
    let s = { success: false };
    if (dc < 99) {
      this._saveStakes = 1; this._saveA = a; this._saveCond = a.buff && a.buff.condition; this._saveDmg = X.forGood ? t.hp : 0;   // for good: as bad as dropping
      s = this.saveRoll(t, dc, u, sab);
      this._saveStakes = 0; this._saveCond = null; this._saveA = null; this._saveDmg = 0;
    }
    this.ev('save', `${u.name} → ${t.name}: ${a.name}, DC ${dc >= 99 ? '—' : dc}${sab && dc < 99 ? ' ' + sab.toUpperCase() : ''} — ${s.success ? 'saved' : 'affected (' + (X.forGood ? 'sent away' : 'removed') + ')'}`,
      { uid: u.uid, target: t.uid, hit: !s.success, dmg: 0, ranged: this.dist(u, t) > 5 });
    if (!s.success) this.removeFrom(t, u, a);
  }
  return true;
};

Object.assign(ENG, { fireArea, spellLevelOf, globeCells });
})(typeof window !== 'undefined' ? window : globalThis);
