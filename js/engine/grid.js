/* TACTICAL ENGINE: the grid (file list and how the parts share names: js/engine/base.js).
   Areas of effect (areaSpec, areaCells, inArea), terrain, line of sight and cover, hiding, who is where,
   area aiming (areaAt, aimStraight, areaCatch), distances between bodies, occupancy and the movement maps. */
(function (root) {
'use strict';
const ENG = root.TacEngine._;
const { rollDice, avgDice, sizeIdx, Sim, HAZARDS, HAZARD_BY_ID, liveBuffs } = ENG;

/* ---------------- areas of effect ----------------
   ext.area = { shape: 'sphere' | 'cone' | 'line' | 'cube', size: ft } sets the exact area, and then
   everyone inside it is caught. Without it the shape is guessed from the name (cone for breaths and
   cones, cube for Thunderwave, otherwise a 10-ft-radius burst) and at most "targets" creatures are hit. */
const AREA_SHAPES = ['sphere', 'cone', 'line', 'cube', 'emanation'];
function areaSpec(a) {
  if (!a || !(a.useSaves || a.type === 'debuff')) return null;
  if (a.actionSlot === 5 || a.actionSlot === 6) return null;                 // auras are drawn around the creature instead
  const ar = a.ext && a.ext.area;
  if (ar && AREA_SHAPES.includes(ar.shape)) {
    const def = { sphere: 20, cone: 15, line: 60, cube: 15, emanation: 10 }[ar.shape];
    const size = Math.max(5, Number(ar.size) || def);
    // a cube or square set down at a point (Shattering Display, Faerie Fire) is centred there; a cube with range = size starts at the caster (Thunderwave)
    const placed = ar.shape === 'cube' && (a._range || 0) > size + 5;
    return { shape: ar.shape, size, explicit: true, placed, width: Number(ar.width) || 5, square: !!ar.square };
  }
  if ((a.targets || 1) < 2 || (a.ext && a.ext.separate)) return null;       // separate: n single-target uses ("uses Engram Siphon twice"), no template
  const n = (a.name || '').toLowerCase();
  if (/thunderwave|\bcube\b/.test(n)) return { shape: 'cube', size: 15, explicit: false };
  if (/lightning bolt|\bline\b/.test(n)) return { shape: 'line', size: Math.max(30, a._range || 60), explicit: false };
  if (/cone|breath|burning hands|spray|cold/.test(n)) return { shape: 'cone', size: Math.max(15, a._range || 15), explicit: false };
  return { shape: 'sphere', size: 10, explicit: false };
}
/* the grid squares an area covers, cast from (ox,oy) and aimed at (tx,ty) */
function areaCells(spec, ox, oy, tx, ty, W, H) {
  /* Grid templates, measured from square centres (1 square = 5 ft):
       sphere     every square whose centre is within the radius of the point (a round blob, not a box)
       emanation  the same, measured from the creature, which isn't caught by its own emanation
       cone       from the creature, as long as its size and as wide at any distance as that distance (5e rule)
       line       from the creature, its size long and 5 ft (or ext.area.width) wide
       cube       next to the creature in the aimed direction, or centred on a point when set down at range */
  const out = [];
  const add = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) out.push([x, y]); };
  const n = Math.round(spec.size / 5);
  const R2 = (n + 0.45) * (n + 0.45);
  if (spec.shape === 'emanation' && (spec.bn || 1) > 1) {
    // from a big creature: measured from the edge of its body (spec.bn squares across, top-left on ox,oy), which it doesn't catch
    const x1 = ox + spec.bn - 1, y1 = oy + spec.bn - 1;
    for (let y = oy - n; y <= y1 + n; y++) for (let x = ox - n; x <= x1 + n; x++) {
      const dx = x < ox ? ox - x : x > x1 ? x - x1 : 0, dy = y < oy ? oy - y : y > y1 ? y - y1 : 0;
      if (!dx && !dy) continue;
      if (spec.square || dx * dx + dy * dy <= R2) add(x, y);
    }
    return out;
  }
  if (spec.shape === 'emanation' || spec.shape === 'sphere') {
    const cx = spec.shape === 'emanation' ? ox : tx, cy = spec.shape === 'emanation' ? oy : ty;
    for (let y = cy - n; y <= cy + n; y++) for (let x = cx - n; x <= cx + n; x++) {
      if (spec.shape === 'emanation' && x === ox && y === oy) continue;
      const dx = x - cx, dy = y - cy;
      if (spec.square || dx * dx + dy * dy <= R2) add(x, y);
    }
    return out;
  }
  if (spec.shape === 'cube') {
    if (spec.placed) {
      const x0 = tx - Math.floor((n - 1) / 2), y0 = ty - Math.floor((n - 1) / 2);
      for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) add(x, y);
      return out;
    }
    let x0, y0;
    const dx = tx - ox, dy = ty - oy;
    if (Math.abs(dx) >= Math.abs(dy)) {
      x0 = dx >= 0 ? ox + 1 : ox - n;
      y0 = oy - Math.floor((n - 1) / 2); if (ty < y0) y0 = ty; if (ty > y0 + n - 1) y0 = ty - n + 1;
    } else {
      y0 = dy >= 0 ? oy + 1 : oy - n;
      x0 = ox - Math.floor((n - 1) / 2); if (tx < x0) x0 = tx; if (tx > x0 + n - 1) x0 = tx - n + 1;
    }
    for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) add(x, y);
    return out;
  }
  // cones and lines: one of the 8 grid directions (the same squares inArea accepts, walked out directly)
  const sd = dir8(tx - ox, ty - oy), sx = sd[0], sy = sd[1];
  const w = Math.max(1, Math.round((spec.width || 5) / 5));
  if (!sx || !sy) {
    for (let along = 1; along <= n; along++) {
      const lo = spec.shape === 'cone' ? -Math.floor(along / 2) : -Math.floor((w - 1) / 2), hi = spec.shape === 'cone' ? Math.floor(along / 2) : Math.ceil((w - 1) / 2);
      for (let side = lo; side <= hi; side++) add(sx ? ox + along * sx : ox + side, sx ? oy + side : oy + along * sy);
    }
    return out;
  }
  const lim = Math.round(1.75 * n), band = Math.floor(w * 0.7072 + 0.01);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const d = Math.max(i, j);
    if (d < 1) continue;
    const ok = spec.shape === 'cone' ? Math.min(i, j) >= Math.ceil(d / 2) && i + j <= lim : Math.abs(i - j) <= band && (w > 1 || Math.min(i, j) >= 1);
    if (ok) add(ox + i * sx, oy + j * sy);
  }
  return out;
}
/* the grid direction (8 ways) nearest to the aim, as a step [sx, sy] */
const TAN225 = Math.SQRT2 - 1;          // tan 22.5°: the edge between a straight and a diagonal direction
function dir8(vx, vy) {
  if (!vx && !vy) return [1, 0];
  const ax = Math.abs(vx), ay = Math.abs(vy);
  if (ay <= ax * TAN225) return [Math.sign(vx), 0];
  if (ax <= ay * TAN225) return [0, Math.sign(vy)];
  return [Math.sign(vx), Math.sign(vy)];
}

/* whether square (x,y) is inside the area — the same templates as areaCells, for one square */
const inArea = (spec, ox, oy, tx, ty, x, y) => areaTest(spec, ox, oy, tx, ty)(x, y);
/* that question for one aim and many squares: (x, y) → is it inside. What depends only on the aim is worked out once */
function areaTest(spec, ox, oy, tx, ty) {
  const n = Math.round(spec.size / 5);
  if (spec.shape === 'emanation' || spec.shape === 'sphere') {
    const em = spec.shape === 'emanation', bn = em ? spec.bn || 1 : 1, R2 = (n + 0.45) * (n + 0.45), square = spec.square;
    const x0 = em ? ox : tx, y0 = em ? oy : ty, x1 = x0 + bn - 1, y1 = y0 + bn - 1;
    return (x, y) => {
      const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0, dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
      if (em && !dx && !dy) return false;
      return square ? dx <= n && dy <= n : dx * dx + dy * dy <= R2;
    };
  }
  if (spec.shape === 'cube') {
    let x0, y0;
    if (spec.placed) { x0 = tx - Math.floor((n - 1) / 2); y0 = ty - Math.floor((n - 1) / 2); }
    else {
      const dx = tx - ox, dy = ty - oy;
      if (Math.abs(dx) >= Math.abs(dy)) {
        x0 = dx >= 0 ? ox + 1 : ox - n;
        y0 = oy - Math.floor((n - 1) / 2); if (ty < y0) y0 = ty; if (ty > y0 + n - 1) y0 = ty - n + 1;
      } else {
        y0 = dy >= 0 ? oy + 1 : oy - n;
        x0 = ox - Math.floor((n - 1) / 2); if (tx < x0) x0 = tx; if (tx > x0 + n - 1) x0 = tx - n + 1;
      }
    }
    return (x, y) => x >= x0 && x < x0 + n && y >= y0 && y < y0 + n;
  }
  /* Cones and lines run straight along one of the 8 grid directions, so they never come out jagged.
       line      a row of squares (or a diagonal of squares), its size long and ext.area.width wide
       cone      d squares out it covers the d-th row to floor(d/2) squares either side of centre (widths 1, 3, 3,
                 5, 5, 7…: as wide as it is far); on a diagonal, a triangle of about the same number of squares */
  const sd = dir8(tx - ox, ty - oy), sx = sd[0], sy = sd[1], cone = spec.shape === 'cone';
  const w = Math.max(1, Math.round((spec.width || 5) / 5));
  if (!sx || !sy) {
    const lo = -Math.floor((w - 1) / 2), hi = Math.ceil((w - 1) / 2);
    return (x, y) => {
      const along = sx ? (x - ox) * sx : (y - oy) * sy, side = sx ? y - oy : x - ox;
      if (along < 1 || along > n) return false;
      return cone ? Math.abs(side) <= Math.floor(along / 2) : side >= lo && side <= hi;
    };
  }
  const lim = Math.round(1.75 * n), band = Math.floor(w * 0.7072 + 0.01);
  return (x, y) => {
    const i = (x - ox) * sx, j = (y - oy) * sy, d = Math.max(i, j);
    if (i < 0 || j < 0 || d < 1 || d > n) return false;
    // a diagonal cone: the wedge between the 1:2 and 2:1 slopes, cut square across the diagonal so it ends in a flat edge
    return cone ? Math.min(i, j) >= Math.ceil(d / 2) && i + j <= lim : Math.abs(i - j) <= band && (w > 1 || Math.min(i, j) >= 1);
  };
}

/* ---------------- terrain ----------------
   layout.terrain = { cells: { "x,y": { t?: 'wall' | 'difficult' | 'cover', h?: levels } } }
     wall      — can't be entered, blocks line of sight and areas
     difficult — costs double movement
     cover     — low wall / rubble: difficult to cross, and half cover (+2 AC) against ranged attacks across it
     h         — height in 5-ft steps. Climbing costs an extra 5 ft per step up, distance counts height
                 (5-ft reach can't hit someone 10 ft above), and higher ground blocks sight past its edge.
   Map features (docs/ai-v2.md "Map features"), each optional:
     lit  — 'dark' | 'dim' | 'bright' | 'sun': the light on the square in place of the encounter's (T.lit, -9 = none)
     lamp — feet of bright light from a source on the square, dim as far again (T.lamps)
     hz   — 'fire' | 'acid' | 'lava': a hazard (HAZARDS; T.hz holds its id; anyHz)
     fuel — the square burns (T.fuel); fire spreads over fuel (core.js fireTick) */
const LIT_OF = { sun: 3, bright: 2, dim: 1, dark: 0 };
Sim.prototype.setTerrain = function (t) {
  const W = this.W, H = this.H, N = W * H;
  const T = { wall: new Uint8Array(N), rough: new Uint8Array(N), cover: new Uint8Array(N), h: new Int8Array(N), any: false, anyH: false, losC: new Map(), solC: new Map(), covC: new Map(), fogOC: new Map(), fog: null, fogOnly: null, mdark: null, sunZ: null,
    lit: null, lamps: null, hz: null, fuel: null, shut: null, anyHz: false, anyFuel: false, lampMap: null, darkAny: false, sunAny: false };
  const cells = (t && t.cells) || {};
  for (const k in cells) {
    const [x, y] = k.split(',').map(Number);
    if (!(x >= 0 && y >= 0 && x < W && y < H)) continue;
    const c = cells[k] || {}, i = x + y * W;
    if (c.t === 'wall') T.wall[i] = 1; else if (c.t === 'difficult') T.rough[i] = 1; else if (c.t === 'cover') T.cover[i] = 1;
    const h = Math.max(-6, Math.min(24, parseInt(c.h, 10) || 0));
    if (h) { T.h[i] = h; T.anyH = true; }
    if (c.t || h) T.any = true;
    if (c.lit !== undefined && LIT_OF[c.lit] !== undefined) { if (!T.lit) T.lit = new Int8Array(N).fill(-9); T.lit[i] = LIT_OF[c.lit]; }
    const lr = parseInt(c.lamp, 10);
    if (lr > 0) (T.lamps = T.lamps || []).push({ x, y, r: Math.min(120, lr) });
    const hz = HAZARDS[c.hz];
    if (hz) { if (!T.hz) T.hz = new Uint8Array(N); T.hz[i] = hz.id; T.anyHz = true; if (hz.rough) { T.rough[i] = 1; T.any = true; } }    // webs, ice, water: difficult (Phase 14)
    if (c.t === 'door') { if (!T.shut) T.shut = new Uint8Array(N); T.shut[i] = 1; T.any = true; }    // a shut door: blocks sight until someone walks through (Phase 14)
    if (c.fuel) { if (!T.fuel) T.fuel = new Uint8Array(N); T.fuel[i] = 1; T.anyFuel = true; }
  }
  this.T = T;
  this.fire = null;
  this.lightPaint();
};
/* the painted part of the light (lit, lamps, burning squares): T.lampMap (-9 = nothing here) and the flags sightOn and the torch rule read.
   Called when the terrain is set and when the fire changes. */
Sim.prototype.lightPaint = function () {
  const T = this.T, N = this.W * this.H;
  T.darkAny = false; T.sunAny = false; T.lampMap = null; T.lampDirty = true;      // the lamps' light is worked out when lightMap first needs it
  if (T.lit) for (let i = 0; i < N; i++) { if (T.lit[i] >= 0 && T.lit[i] < 2) T.darkAny = true; if (T.lit[i] === 3) T.sunAny = true; }
  this._sightOn = undefined; this._lm = null;
};
Sim.prototype.lampLight = function () {
  const T = this.T, W = this.W, H = this.H, N = W * H;
  T.lampDirty = false; T.lampMap = null;
  const src = (T.lamps || []).slice();
  if (T.hz) for (let i = 0; i < N; i++) { const hz = HAZARD_BY_ID[T.hz[i]]; if (hz && hz.light) src.push({ x: i % W, y: (i / W) | 0, r: hz.light }); }
  if (src.length) {
    const m = T.lampMap = new Int8Array(N).fill(-9);
    for (const s of src) {
      const R = Math.ceil(2 * s.r / 5);
      for (let y = Math.max(0, s.y - R); y <= Math.min(H - 1, s.y + R); y++) for (let x = Math.max(0, s.x - R); x <= Math.min(W - 1, s.x + R); x++) {
        const i = x + y * W, d = Math.max(Math.abs(x - s.x), Math.abs(y - s.y)) * 5, lv = d <= s.r ? 2 : 1;
        if (lv <= m[i] || T.wall[i] || !this.los(s.x, s.y, x, y, true, 0, 0)) continue;
        m[i] = lv;
      }
    }
  }
};
/* which of two hazards under one body counts: the bigger damage, then one with a condition, deep water last */
const hzRank = hz => (hz.dice ? avgDice(hz.dice) : 0) + (hz.cond ? 3 : 0) - (hz.still ? 1 : 0);
/* the hazard on a body's squares (the worst of them), null for none or for a creature in the air */
Sim.prototype.hazardOn = function (x, y, n, alt) {
  const T = this.T;
  if (!T.anyHz || alt > 0) return null;
  let best = null;
  for (let j = 0; j < (n || 1); j++) for (let i = 0; i < (n || 1); i++) {
    const p = x + i, q = y + j;
    if (p >= this.W || q >= this.H) continue;
    const hz = HAZARD_BY_ID[T.hz[p + q * this.W]];
    if (hz && (!best || hzRank(hz) > hzRank(best))) { best = hz; this._hzIdx = p + q * this.W; }     // _hzIdx: the square, for a trap that goes off once
  }
  return best;
};
/* speed before standing up costs anything */
Sim.prototype.rawSpeed = function (u) {
  let s = u.speed;
  const free = u.freeMove;             // Freedom of Movement: magic can't lower it
  for (const b of liveBuffs(u)) if (b.speedBonus && !(free && b.magic && b.speedBonus < 0)) s += b.speedBonus;
  for (const b of liveBuffs(u)) if (b.speedMult !== undefined && !(free && b.magic && b.speedMult < 1)) s = Math.floor(s * b.speedMult);     // halved (Chain Bolts)
  if (u.exh) s -= 5 * u.exh;                                                                    // Exhaustion (2024): −5 ft a level
  return Math.max(0, s);
};
/* Prone (2024): standing up costs half the creature's speed, and is not possible at speed 0 or while incapacitated (or held).
   Crawling covers the same distance as standing and then walking (half), but leaves it prone, so a creature always stands. */
Sim.prototype.canStand = function (u) {
  return !u.grappledBy && !this.incap(u) && !this.has(u, ['Restrained']) && this.rawSpeed(u) > 0;
};
Sim.prototype.standCost = function (u) { return Math.ceil(this.rawSpeed(u) / 10) * 5; };
const isProne = u => { for (const b of u.buffs) if (b.data.condition === 'Prone') return true; return false; };
/* what it can move this turn: a creature that stood up this turn has paid for it (u.stoodFt), one that is still prone
   (it has not had its turn yet) moves as if it already had, so reach estimates and the AI see the same cost the turn will */
Sim.prototype.speedOf = function (u) {
  // a rider (Phase 11): on a controlled mount it moves with the mount's speed (twice it when the mount Dashed this turn), on an independent one not at all
  if (u.mountedOn && this.anyMount) { const m = this.byId[u.mountedOn]; return u.mountCtl === 'controlled' && m && !this.incap(m) ? this.speedOf(m) * (u.mountDash === this.turnSeq ? 2 : 1) : 0; }
  if (u.attachedTo && this.anyAttach) return 0;          // attached (the Darkmantle's Crush): it moves with its target, not on its own
  let s = this.rawSpeed(u);
  if (this.anyHalve && this.halved(u)) s = Math.floor(s / 10) * 5;          // Spirit Guardians (zone.halve)
  if (u.stoodFt && u.stoodTurn === this.turnSeq) s -= u.stoodFt;
  else if (isProne(u) && this.canStand(u)) s -= this.standCost(u);
  if (this.anyGrapple && this.dragHalves(u)) s = Math.floor(s / 10) * 5;      // dragging what it grapples: every foot costs one more (Phase 11)
  return Math.max(0, s);
};
/* its burrow speed this turn: its walking speed's slows and costs (prone, Spirit Guardians, a buff…) in the same proportion (docs/ai-v2.md "Burrowing");
   0 while Grappled or Restrained (2024: its Speed is 0, every speed it has) */
Sim.prototype.digSpeed = function (u) {
  if (!u.burrow || (u.mountedOn && this.anyMount) || u.grappledBy || this.has(u, ['Restrained'])) return 0;
  return u.speed > 0 ? Math.floor(u.burrow * this.speedOf(u) / u.speed / 5) * 5 : u.burrow;
};
/* is u, starting where it stands, in an enemy's zone that halves speed? */
Sim.prototype.halved = function (u) {
  for (const z of this.zones || []) {
    if (!z.halve) continue;
    const s = this.byId[z.src];
    if (s && s.team !== u.team && u.onBoard && this.coversIn(this.zoneCells(z), u)) return true;
  }
  return false;
};
/* start of its turn: a prone creature that can stands up, paying half its speed */
Sim.prototype.standUp = function (u) {
  if (!isProne(u) || !this.canStand(u)) return false;
  const c = this.standCost(u);
  this.dropBuffs(u, b => b.data.condition === 'Prone');
  u.stoodFt = c; u.stoodTurn = this.turnSeq;
  this.ev('effect', `${u.name} stands up (${c} ft of its movement)`, { uid: u.uid });
  return true;
};
/* knocked down by a fall or a spit: prone until it stands up on its own turn */
Sim.prototype.fallProne = function (u) {
  if (this.immuneTo(u, 'prone')) return;      // an elemental immune to Prone (addBuff skips the check on what a creature does to itself)
  this.addBuff(u, u, { id: 'prone', name: 'Prone' }, { duration: 'until it stands up', condition: 'Prone' });
};
Sim.prototype.hAt = function (x, y) { return this.T.anyH ? this.T.h[x + y * this.W] : 0; };
Sim.prototype.isWall = function (x, y) { return this.T.any && this.T.wall[x + y * this.W] === 1; };
/* who is up in the air right now: a fly speed, conscious, and not knocked prone, grappled or restrained */
const FLY_LIFT = 3;    // how high a flyer planning to shoot expects to be (15 ft)
const MAX_ALT = 24;    // 120 ft
/* able to stay in the air: a fly speed, conscious, free to move, and not knocked prone */
Sim.prototype.airborne = function (u) {
  return !!(u && u.fly && u.onBoard && !u.dead && u.hp > 0 && !u.grappledBy && this.speedOf(u) > 0 &&
    !this.has(u, ['Prone', 'Restrained', 'Paralyzed', 'Stunned', 'Unconscious', 'Petrified', 'Incapacitated']));
};
Sim.prototype.flyMap = function () {
  if (this._flyMapVer === this.posVer && this._flyMap && this._flyMap.length === this.W * this.H) return this._flyMap;
  const m = new Uint8Array(this.W * this.H);
  for (const u of this.units || []) if (u.alt > 0 && u.onBoard && !u.dead) {
    const n = u.n || 1;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = u.x + i, y = u.y + j; if (x < this.W && y < this.H) m[x + y * this.W] = Math.max(m[x + y * this.W], u.alt); }
  }
  this._flyMap = m; this._flyMapVer = this.posVer;
  return m;
};
/* a creature in the air that can't stay up falls: 1d6 per 10 ft, lands prone (hovering creatures stay up
   unless they're knocked out) */
Sim.prototype.fallCheck = function (u) {
  if (!u || !(u.alt > 0) || this._falling === u) return;
  if (u.mountedOn && this.anyMount) { const m = this.byId[u.mountedOn]; if (m && m.onBoard && !m.dead) { u.alt = m.alt || 0; return; } }    // a rider is as high as its mount (Phase 11)
  const conscious = !u.dead && u.hp > 0 && !this.has(u, ['Unconscious', 'Paralyzed', 'Stunned', 'Petrified']);
  if (u.dead) { u.alt = 0; this.boardChanged(); return; }
  if (this.airborne(u) || (u.hover && conscious && u.fly)) return;
  const h = u.alt;
  this._falling = u;
  try {
    u.alt = 0; this.boardChanged();
    if (u.rider && this.anyMount) this.mountSync(u);
    const dice = Math.floor(h / 2);
    let d = 0;
    if (dice > 0) { d = this.damage(u, u, Math.floor(rollDice(dice + 'd6', this.R, false)), { type: 'bludgeoning' }); u.dmgDealt -= d; }
    if (!u.dead && !this.has(u, ['Prone'])) this.fallProne(u);
    this.ev('effect', `${u.name} falls ${h * 5} ft${d ? ` (${d} damage)` : ''}${u.dead ? '' : ' and lands prone'}`, { uid: u.uid, dmg: d });
  } finally { this._falling = null; }
};
/* can something at (x0,y0) see / reach a straight line to (x1,y1)?
   solid = only what physically stops things (walls, higher ground): an area of effect spreads through fog
   and past creatures, it just can't go through a wall or over a cliff. */
Sim.prototype.los = function (x0, y0, x1, y1, solid, air0, air1) {
  const T = this.T;
  if (!T.any) return true;
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  if (n <= 1 && !T.anyH) return true;
  const W = this.W;
  const fog = solid === 2 ? T.fogOnly : solid ? null : T.fog;     // 2: fog only (magical darkness seen through: truesight, Devil's Sight)
  if (fog && n > 1 && (fog[x0 + y0 * W] || fog[x1 + y1 * W])) return false;   // heavily obscured: nobody sees in or out
  // a flying creature is up in the air (FLY_LIFT above the ground under it), so ledges and crates don't hide it
  // or hide things from it; walls still do. Only matters on maps with height.
  let l0 = 0, l1 = 0;
  if (T.anyH) {
    const fa = this.flyMap();
    l0 = Math.min(15, Math.max(0, (air0 !== undefined ? +air0 : fa[x0 + y0 * W]) || 0));
    l1 = Math.min(15, Math.max(0, (air1 !== undefined ? +air1 : fa[x1 + y1 * W]) || 0));
  }
  const key = ((x0 + y0 * W) * 4096 + (x1 + y1 * W)) * 256 + l0 * 16 + l1, cache = solid === 2 ? T.fogOC : solid ? T.solC : T.losC;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let ok = true;
  const h0 = T.h[x0 + y0 * W] + 1 + l0, h1 = T.h[x1 + y1 * W] + 1 + l1;    // eye level: a creature stands 5 ft tall
  const steps = n * 4;
  // the hottest loop of a fight: the points are never negative, so `| 0` is Math.floor, and much cheaper here
  const ax = x0 + 0.5, ay = y0 + 0.5, dx = x1 - x0, dy = y1 - y0, shut = T.shut;      // shut: closed doors (Phase 14)
  for (let i = 1; i < steps && ok; i++) {
    const f = i / steps;
    const cx = (ax + dx * f) | 0, cy = (ay + dy * f) | 0;
    if ((cx === x0 && cy === y0) || (cx === x1 && cy === y1)) continue;
    const c = cx + cy * W;
    if (T.wall[c] || (fog && fog[c]) || (shut && shut[c])) ok = false;
    else if (T.anyH && T.h[c] > h0 + (h1 - h0) * f + 1e-9) ok = false;
  }
  cache.set(key, ok);
  return ok;
};
/* line of sight between two bodies (side n0 with its top-left on x0,y0; side n1 on x1,y1): clear from any square of one to any
   square of the other. The top-left pair goes first, so a Medium creature's test is the plain one */
Sim.prototype.losB = function (x0, y0, n0, x1, y1, n1, solid, air0, air1) {
  if (this.los(x0, y0, x1, y1, solid, air0, air1)) return true;
  const a = n0 || 1, b = n1 || 1;
  if (a + b === 2) return false;
  const W = this.W, H = this.H;
  // the answer for a big body is kept until anyone moves (who is up in the air changes the sight lines)
  if (this._lbVer !== this.posVer || !this._lbC) { this._lbC = new Map(); this._lbVer = this.posVer; }
  const ak = (air0 === undefined ? 0 : Math.min(127, +air0 || 0) + 1) * 130 + (air1 === undefined ? 0 : Math.min(127, +air1 || 0) + 1);
  const key = ((((x0 + y0 * W) * 4096 + (x1 + y1 * W)) * 25 + a * 5 + b) * 3 + (solid === 2 ? 2 : solid ? 1 : 0)) * 17000 + ak;
  const hit = this._lbC.get(key);
  if (hit !== undefined) return hit;
  let ok = false;
  for (let j0 = 0; !ok && j0 < a; j0++) for (let i0 = 0; !ok && i0 < a; i0++) {
    const p = x0 + i0, q = y0 + j0;
    if (p >= W || q >= H) continue;
    for (let j1 = 0; !ok && j1 < b; j1++) for (let i1 = 0; i1 < b; i1++) {
      const r = x1 + i1, s = y1 + j1;
      if ((!i0 && !j0 && !i1 && !j1) || r >= W || s >= H) continue;
      if (this.los(p, q, r, s, solid, air0, air1)) { ok = true; break; }
    }
  }
  this._lbC.set(key, ok);
  return ok;
};
Sim.prototype.losU = function (a, b, solid) { return this.losB(a.x, a.y, a.n, b.x, b.y, b.n, solid); };
/* half cover (+2 AC, +2 Dex saves) when something waist-high lies between: a low wall, or ground raised
   at least 5 ft above the line along the floor (a 5-ft ledge or crate). Higher ground that blocks the eye
   line is total cover instead (los). Shooting down from above clears it. */
Sim.prototype.coverAC = function (a, t, act, blockers) {
  if (!(this.T.any || this.crowdOn) || this.dist(a, t) <= 5) return 0;
  let v = 0;
  if (this.T.any) {
    v = this.coverBetween(a.x, a.y, t.x, t.y, a.alt || 0, t.alt || 0);
    const an = a.n || 1, tn = t.n || 1;
    // a big body: the least cover over its squares and the target's (the attacker picks its corner)
    for (let j0 = 0; v && j0 < an; j0++) for (let i0 = 0; v && i0 < an; i0++) for (let j1 = 0; v && j1 < tn; j1++) for (let i1 = 0; v && i1 < tn; i1++) {
      const p = a.x + i0, q = a.y + j0, r = t.x + i1, s = t.y + j1;
      if (p < this.W && q < this.H && r < this.W && s < this.H) v = Math.min(v, this.coverBetween(p, q, r, s, a.alt || 0, t.alt || 0));
    }
  }
  // a creature in the way gives Half Cover too, but cover does not add up (docs/ai-v2.md "Cover from creatures")
  // (an estimate for an action `act` that reaches 5 ft is made where the attacker will stand when it swings: next to the target, no cover)
  if (v < 2 && this.crowdOn && !(act && (act._range || 5) <= 5)) v = Math.max(v, this.crowdCover(a.x, a.y, a.n || 1, a.alt || 0, a, t, t.x, t.y, blockers));
  return v;
};
/* Half Cover from creatures (2024: "a creature, whether that creature is an enemy or an ally"): 2 when, from every square of the origin body
   (ox, oy, side on, up at oalt; skip is the attacker, or null for an area's point) to every square of t's body standing on (tx, ty), the straight
   line crosses a creature that is neither of them, is up, at the same height, and blocks at least half of t's body (its width at least half t's:
   Tiny 0.5 square, Small and Medium 1, Large 2, Huge 3, Gargantuan 4). Only the creatures inside the box around the two bodies are looked at. */
const BODY_W = [0.5, 1, 1, 2, 3, 4];
/* the creatures that could give t that cover against skip, wherever the line runs (a turn that weighs many squares makes the list once per pair) */
Sim.prototype.crowdBlockers = function (skip, t) {
  const talt = t.alt || 0, need = BODY_W[sizeIdx(t.size, 2)] / 2, out = [];
  for (const o of this.units) {
    if (o === skip || o === t || !o.onBoard || o.dead || o.hp <= 0 || (o.alt || 0) !== talt) continue;
    if (BODY_W[sizeIdx(o.size, 2)] < need) continue;
    if (this.anyMount && (o.mountedOn === t.uid || t.mountedOn === o.uid || (skip && (o.mountedOn === skip.uid || skip.mountedOn === o.uid)))) continue;
    out.push(o);
  }
  return out;
};
Sim.prototype.crowdCover = function (ox, oy, on, oalt, skip, t, tx, ty, blockers) {
  const tn = t.n || 1, talt = t.alt || 0;
  if (oalt !== talt) return 0;
  const bx0 = Math.min(ox, tx), by0 = Math.min(oy, ty), bx1 = Math.max(ox + on, tx + tn) - 1, by1 = Math.max(oy + on, ty + tn) - 1;
  let cand = null;
  for (const o of blockers || this.crowdBlockers(skip, t)) {
    const m = o.n || 1;
    if (o.x > bx1 || o.y > by1 || o.x + m <= bx0 || o.y + m <= by0) continue;
    (cand || (cand = [])).push(o);
  }
  if (!cand) return 0;
  const W = this.W, H = this.H;
  for (let j0 = 0; j0 < on; j0++) for (let i0 = 0; i0 < on; i0++) for (let j1 = 0; j1 < tn; j1++) for (let i1 = 0; i1 < tn; i1++) {
    const x0 = ox + i0, y0 = oy + j0, x1 = tx + i1, y1 = ty + j1;
    if (x0 >= W || y0 >= H || x1 >= W || y1 >= H) continue;
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)), steps = n * 4, ax = x0 + 0.5, ay = y0 + 0.5, dx = x1 - x0, dy = y1 - y0;
    let hit = false;
    for (let i = 1; i < steps && !hit; i++) {
      const f = i / steps, cx = (ax + dx * f) | 0, cy = (ay + dy * f) | 0;
      if (cx >= ox && cx < ox + on && cy >= oy && cy < oy + on) continue;          // still inside the origin body or the target's
      if (cx >= tx && cx < tx + tn && cy >= ty && cy < ty + tn) continue;
      for (const o of cand) { const m = o.n || 1; if (cx >= o.x && cx < o.x + m && cy >= o.y && cy < o.y + m) { hit = true; break; } }
    }
    if (!hit) return 0;
  }
  return 2;
};
Sim.prototype.coverBetween = function (x0, y0, x1, y1, air0, air1) {
  const T = this.T;
  if (!T.any) return 0;
  const a0 = Math.min(15, +air0 || 0), a1 = Math.min(15, +air1 || 0);
  const W = this.W, key = ((x0 + y0 * W) * 4096 + (x1 + y1 * W)) * 256 + a0 * 16 + a1;
  let v = T.covC.get(key);
  if (v !== undefined) return v;
  v = 0;
  // the line runs between the two creatures' feet, so from up in the air a crate rarely gets in the way
  const g0 = T.h[x0 + y0 * W] + a0, g1 = T.h[x1 + y1 * W] + a1;
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)), steps = n * 4;
  const ax = x0 + 0.5, ay = y0 + 0.5, dx = x1 - x0, dy = y1 - y0;     // as in los
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const cx = (ax + dx * f) | 0, cy = (ay + dy * f) | 0;
    if ((cx === x0 && cy === y0) || (cx === x1 && cy === y1)) continue;
    const c = cx + cy * W;
    if (T.cover[c] >= 5) { v = 5; break; }                     // three-quarters cover (Blade Barrier)
    if (T.cover[c] || (T.anyH && T.h[c] >= g0 + (g1 - g0) * f + 1 - 1e-9)) { v = 2; if (!T.baseCover) break; }
  }
  T.covC.set(key, v);
  return v;
};
/* can u, standing on (x, y), target t? (docs/ai-v2.md "Phase 10", targeting) With a light rule in the fight (sightOn) and the acting creature
   given: an attack needs t's location (a line clear of walls and high ground, t not hidden); sight (needSight: an effect that does not roll
   to hit, "a creature you can see") needs sightXY and t visible to u. Without a light rule: the line of sight, which fog blocks (as before). */
Sim.prototype.canSee = function (x, y, t, u, needSight) {
  // a flyer planning its turn can go up to look over things
  const n = this._mn || 1, tn = t.n || 1;
  // outside planning, a creature in the air looks from the height it is at: over a rise that would hide the target from the ground
  const up = this.T.anyH && u ? u.alt || 0 : 0;
  if (u && this.sightOn()) {
    if (needSight ? this.invisibleTo(u, t) : this.isHidden(t)) return false;
    const look = a => needSight ? this.sightXY(u, x, y, n, a, t.x, t.y, tn, t.alt || 0) : this.losB(x, y, n, t.x, t.y, tn, true, a, t.alt || 0);
    if (this._flyer) return look(this._flyer.alt || 0) || look(Math.max(FLY_LIFT, this._flyer.alt || 0));
    return look(up);
  }
  if (this._flyer) return this.losB(x, y, n, t.x, t.y, tn, false, this._flyer.alt || 0, t.alt || 0) || this.losB(x, y, n, t.x, t.y, tn, false, Math.max(FLY_LIFT, this._flyer.alt || 0), t.alt || 0);
  return this.losB(x, y, n, t.x, t.y, tn, false, up, t.alt || 0);
};

/* ---------------- light and sight (docs/ai-v2.md "Phase 10") ----------------
   this.ambient (the encounter's `light`): 2 bright (no setting, as before), 3 sunlight ('sun'), 1 dim, 0 dark. In dim or dark light a creature
   without darkvision carries a torch: bright light 20 ft from its body, dim 20 ft more (walls stop it). Zones (applyZones): T.fog is every
   square that blocks sight (fog and magical darkness), T.fogOnly the fog alone (what truesight and Devil's Sight still can't see through),
   T.mdark magical darkness, T.sunZ sunlight from a spell (3, and 1 for its dim ring). */
const LIGHT_OF = { sun: 3, bright: 2, dim: 1, dark: 0 };
/* a zone that changes sight: fog, magical darkness, sunlight (v2ObscureValue prices it) */
const obscures = a => !!(a && a.ext && a.ext.zone && (a.ext.zone.fog || a.ext.zone.dark || a.ext.zone.light || a.ext.zone.silence || a.ext.zone.overgrow));     // and Silence, Plant Growth: priced as a whole too
/* an effect aimed at a creature that does not roll to hit ("a creature you can see"): a spell or a debuff, not an attack roll, not an area, not
   self, not a touch (Cure Wounds: "a creature you touch") */
const needsSight = a => !!a && a.target !== 'self' && !(a.type === 'atk' && !a.useSaves) && !areaSpec(a) && (a._range || 5) > 5 && !!(a._spell || (a.ext && a.ext.innateSpell) || a.type === 'debuff');
const NO_SENSES = { dark: 0, blind: 0, tremor: 0, truth: 0, devil: 0 };
Sim.prototype.setLight = function (v) { const k = LIGHT_OF[v]; this.ambient = k === undefined ? 2 : k; this._sightOn = undefined; this._lm = null; };
/* does anything in the fight make sight more than the plain line of sight? (dim or dark light, a fog, darkness or daylight zone, a creature
   that is invisible (Hide gives it) or blinded). Without it every rule plays as before Phase 10. */
Sim.prototype.sightOn = function () {
  if (this._sightOn !== undefined && this._sightVer === this.posVer) return this._sightOn;
  const T = this.T;
  let on = (this.ambient !== undefined && this.ambient < 2) || !!(T && (T.fog || T.sunZ || T.darkAny || T.sunAny));
  if (!on) for (const u of this.units || []) {
    if (u.invis && !u.dead) { on = true; break; }     // always Invisible
    for (const b of u.buffs) { const c = b.data.condition; if (c === 'Invisible' || c === 'Blinded') { on = true; break; } }
    if (on) break;
  }
  this._sightOn = on; this._sightVer = this.posVer;
  return on;
};
/* light level per square: -1 magical darkness, 0 dark, 1 dim, 2 bright, 3 sunlight; null when every square is bright */
Sim.prototype.lightMap = function () {
  const amb = this.ambient === undefined ? 2 : this.ambient, T = this.T;
  // painted light (docs/ai-v2.md "Map features"): a square's own light in place of the encounter's, then lamps and burning squares
  const painted = T.darkAny || T.sunAny, dimAny = amb < 2 || T.darkAny;
  if (amb >= 2 && !T.mdark && !T.sunZ && !painted) return null;
  if (this._lm && this._lmVer === this.posVer) return this._lm;
  const W = this.W, H = this.H, N = W * H, m = new Int8Array(N).fill(amb);
  if (T.lit) for (let i = 0; i < N; i++) if (T.lit[i] >= 0) m[i] = T.lit[i];
  if (T.sunZ) for (let i = 0; i < N; i++) if (T.sunZ[i] > m[i]) m[i] = T.sunZ[i];
  if (T.lampDirty) this.lampLight();
  if (T.lampMap) for (let i = 0; i < N; i++) if (T.lampMap[i] > m[i]) m[i] = T.lampMap[i];
  if (dimAny) for (const u of this.units) {
    // a torch: only those who need one carry it; a creature that sheds its own light (u.glow: Illumination) sheds that instead
    const g = u.glow;
    if (!u.onBoard || !this.alive(u) || (!g && u.senses && u.senses.dark)) continue;
    if (g && u.buffs.length && u.buffs.some(b => b.hideGlow)) continue;       // its light is invisible with it (Vanish)
    if (!g && u.glowSwitch) continue;                                          // its own light, put out (Ignited Illumination): it carries no torch
    const n = u.n || 1, br = g ? g.bright : 20, dm = g ? g.bright + g.dim : 40, r = Math.ceil(dm / 5);
    for (let y = Math.max(0, u.y - r); y < Math.min(H, u.y + n + r); y++) for (let x = Math.max(0, u.x - r); x < Math.min(W, u.x + n + r); x++) {
      const i = x + y * W, d = Math.max(gapAxis(x, 1, u.x, n), gapAxis(y, 1, u.y, n)) * 5, lv = d <= br ? 2 : d <= dm ? 1 : 0;
      if (lv <= m[i] || this.T.wall[i] || !this.losB(u.x, u.y, n, x, y, 1, true)) continue;
      m[i] = lv;
    }
  }
  if (T.mdark) for (let i = 0; i < N; i++) if (T.mdark[i]) m[i] = -1;
  this._lm = m; this._lmVer = this.posVer;
  return m;
};
/* the best light on a body (any of its squares) */
Sim.prototype.lightOn = function (x, y, n) {
  const m = this.lightMap();
  if (!m) return this.ambient === 3 ? 3 : 2;
  let best = -2;
  for (let j = 0; j < (n || 1); j++) for (let i = 0; i < (n || 1); i++) { const p = x + i, q = y + j; if (p < this.W && q < this.H && m[p + q * this.W] > best) best = m[p + q * this.W]; }
  return best;
};
/* can o, standing on (ox, oy) (side on, alt oa), see a body of side n on (x, y) (alt ta)? Walls and high ground; blindsight and tremorsense
   (both on the ground) within range see regardless; then a Blinded o sees nothing; fog on the line hides, magical darkness too unless
   truesight or Devil's Sight reach; a dark square needs darkvision (or those) in range. The target's own invisibility is not here (sees). */
Sim.prototype.sightXY = function (o, ox, oy, on, oa, x, y, n, ta) {
  if (!this.losB(ox, oy, on, x, y, n, true, oa, ta)) return false;
  const S = o.senses || NO_SENSES;
  const d = S.blind || S.tremor || S.truth || S.dark || S.devil ? this.dist({ x: ox, y: oy, n: on, alt: oa }, { x, y, n, alt: ta }) : 0;
  if ((S.blind && d <= S.blind) || (S.tremor && d <= S.tremor && !oa && !ta)) return true;
  if (this.has(o, ['Blinded'])) return false;
  const pierce = (S.truth && d <= S.truth) || (S.devil && d <= S.devil);
  if (this.T.fog && !this.losB(ox, oy, on, x, y, n, pierce ? 2 : false, oa, ta)) return false;
  const lv = this.lightOn(x, y, n);
  if (lv < 0) return !!pierce;
  if (lv === 0) return !!(pierce || (S.dark && d <= S.dark));
  return true;
};
Sim.prototype.seesAt = function (o, x, y, n, alt) { return this.sightXY(o, o.x, o.y, o.n || 1, o.alt || 0, x, y, n || 1, alt || 0); };
/* is t's own invisibility (the Invisible condition, which Hide gives) in o's way? Blindsight in range, truesight in range, See Invisibility */
Sim.prototype.invisibleTo = function (o, t) {
  if (!this.has(t, ['Invisible'])) return false;
  if (o.seeInvis) return false;                    // See Invisibility: every invisible creature in its line of sight
  const S = o.senses || NO_SENSES;
  if (!S.blind && !S.truth) return true;
  const d = this.dist(o, t);
  return !((S.blind && d <= S.blind) || (S.truth && d <= S.truth));
};
/* can o see t right now (the 2024 unseen attacker and target rule reads this) */
Sim.prototype.sees = function (o, t) {
  if (!this.sightOn()) return true;
  return t.onBoard !== false && !this.invisibleTo(o, t) && this.seesAt(o, t.x, t.y, t.n, t.alt);
};
/* Hiding (2024; docs/ai-v2.md "Phase 10"): no enemy can see the square (sightXY: walls, high ground, fog, magical darkness, darkness for one
   without darkvision; blindsight and tremorsense in range still perceive you). An invisible creature (not just hidden) can always try: only
   blindsight or truesight in range, or See Invisibility, give it away. */
const isHideAction = a => !!(a && a.type === 'buff' && a.target === 'self' && a.buff && a.buff.condition === 'Invisible' && a.buff.duration === '1 round');
const invisibleNotHidden = u => u.buffs.some(b => b.data.condition === 'Invisible' && b.expiry !== 'hide');
Sim.prototype.concealedAt = function (u, x, y) {
  if (!this.units.some(e => e.team !== u.team && e.onBoard && this.alive(e))) return false;    // nobody left to hide from
  const inv = invisibleNotHidden(u), n = u.n || 1;
  for (const e of this.units) {
    if (e.team === u.team || !e.onBoard || !this.alive(e) || this.incap(e)) continue;
    if (!this.sightXY(e, e.x, e.y, e.n || 1, e.alt || 0, x, y, n, 0)) continue;
    if (inv && !this.seesInvisibleAt(e, x, y, n, 0)) continue;
    return false;
  }
  return true;
};
/* does o's sense see through invisibility at that body (blindsight, truesight in range; See Invisibility) */
Sim.prototype.seesInvisibleAt = function (o, x, y, n, alt) {
  if (o.seeInvis) return true;
  const S = o.senses || NO_SENSES;
  if (!S.blind && !S.truth) return false;
  const d = this.dist(o, { x, y, n, alt });
  return !!((S.blind && d <= S.blind) || (S.truth && d <= S.truth));
};
Sim.prototype.isHidden = function (u) { return u.buffs.some(b => b.expiry === 'hide'); };
/* after a creature moves: an enemy finds a hidden creature by stepping within 5 ft of it (the mover), or by seeing its square (ignoring the
   hiding) with a passive Perception at least the Stealth total (b.dc) */
Sim.prototype.spotHidden = function (mover) {
  let any = false;
  for (const o of this.units) if (o.onBoard && this.isHidden(o)) { any = true; break; }
  if (!any) return;
  for (const o of this.units) {
    if (!o.onBoard || !this.isHidden(o)) continue;
    const hb = o.buffs.find(b => b.expiry === 'hide'), inv = invisibleNotHidden(o);
    for (const e of [mover].concat(this.units.filter(x => x !== mover))) {
      if (e.team === o.team || !e.onBoard || !this.alive(e) || this.incap(e)) continue;
      const near = e === mover && this.dist(e, o) <= 5;
      if (!near && !(e.passive >= ((hb && hb.dc) || 15) && this.seesAt(e, o.x, o.y, o.n, o.alt) && (!inv || this.seesInvisibleAt(e, o.x, o.y, o.n || 1, o.alt || 0)))) continue;
      this.dropBuffs(o, b => b.expiry === 'hide');
      this.ev('effect', `${e.name} finds ${o.name}`, { uid: e.uid, target: o.uid });
      break;
    }
  }
};
/* Pass without Trace (docs/ai-v2.md "The last spells"): the best Stealth bonus an aura of its own side gives it here (a 30-ft emanation from the caster) */
Sim.prototype.stealthOf = function (u, x, y) {
  let v = 0;
  const at = x === undefined ? u : { x, y, n: u.n };
  for (const o of this.units) {
    if (o.team !== u.team || o.dead || !o.onBoard || o.hp <= 0) continue;
    for (const b of o.buffs) if (b.stealth > v && b.src === o.uid && this.dist(o, at) <= 30) v = b.stealth;
  }
  return v;
};
/* after acting: walk what's left of its movement to a spot nobody can see, then Hide */
Sim.prototype.slipAndHide = function (u, stepsLeft) {
  const h = u.actions.find(a => isHideAction(a) && a.actionSlot === 1 && this.usable(u, a) && this.condOk(u, a));
  if (!h || u.dead || u.hp <= 0 || this.incap(u)) return false;
  if (!this.concealedAt(u, u.x, u.y)) {
    if (stepsLeft <= 0 || this.has(u, ['Restrained']) || u.grappledBy) return false;
    const engaged = !u.disengaged && this.adjacentEnemies(u, u.x, u.y).some(e => e.reaction && !this.incap(e));
    if (engaged) return false;                                   // not worth an opportunity attack
    const rm = this.reachMap(u, stepsLeft * 5);
    let best = null, bs = Infinity;
    for (let i = 0; i < rm.dist.length; i++) {
      if (rm.dist[i] <= 0) continue;
      const x = i % this.W, y = (i / this.W) | 0;
      if (this.occupant(x, y, u.n, u)) continue;
      if (this.adjacentEnemies(u, x, y).length || !this.concealedAt(u, x, y)) continue;
      const sc = rm.dist[i];
      if (sc < bs) { bs = sc; best = { x, y }; }
    }
    if (!best) return false;
    if (this.record) this.ev('intent', `${u.name} ducks out of sight to hide`, { uid: u.uid });
    this.moveAlong(u, this.pathTo(rm, best.x, best.y));
    if (u.dead || u.hp <= 0 || !this.concealedAt(u, u.x, u.y)) return false;
  }
  const p = this.plan(u, h, 0);
  if (!p) return false;
  this.spend(u, h); this.doAction(u, h, p);
  return true;
};

/* ----- queries: who is alive, which side, which cells ----- */
Sim.prototype.alive = function (u) { return !u.dead && u.hp > 0; };
Sim.prototype.living = function (u) { return !u.dead; };
Sim.prototype.enemiesOf = function (u) { return this.units.filter(x => x.team !== u.team); };
Sim.prototype.alliesOf = function (u) { return this.units.filter(x => x.team === u.team); };
/* the squares an area covers on this map (walls stop it: a sphere or a set-down cube spreads from its point,
   everything else from the creature). Walls don't move, so each template is worked out once per map. */
Sim.prototype.cellsFor = function (spec, ox, oy, ax, ay, cx, cy) {
  const fromPoint = spec.shape === 'sphere' || (spec.shape === 'cube' && spec.placed);
  let key;
  if (fromPoint) key = spec.shape + spec.size + 'p' + ax + ',' + ay;
  else if (spec.shape === 'emanation') key = (spec.square ? 'q' : 'e') + spec.size + ',' + ox + ',' + oy + ((spec.bn || 1) > 1 ? 'b' + spec.bn : '');
  else if (spec.shape === 'cube') key = 'c' + spec.size + ',' + ox + ',' + oy + ',' + ax + ',' + ay;
  else { const d = dir8(ax - ox, ay - oy); key = spec.shape + spec.size + 'w' + (spec.width || 5) + ',' + ox + ',' + oy + ',' + d[0] + ',' + d[1]; }
  const C = this.T.cellC || (this.T.cellC = new Map());
  let cells = C.get(key);
  if (!cells) {
    cells = areaCells(spec, ox, oy, ax, ay, this.W, this.H);
    const bn = !fromPoint && spec.shape === 'emanation' ? spec.bn || 1 : 1;    // a big creature's emanation: from any square of its body
    if (this.T.any) cells = cells.filter(([x, y]) => !this.T.wall[x + y * this.W] && this.losB(cx, cy, bn, x, y, 1, true));
    if (C.size > 40000) C.clear();
    C.set(key, cells);
  }
  return cells;
};
/* who an area aimed at t from (ox,oy) would catch, besides t; spec/cells are returned for drawing */
Sim.prototype.areaAt = function (a, spec, t, ox, oy, ax, ay, pool, caster, fast) {
  // fast: only work out who is caught (no list of squares) — used while searching for the best aim
  const fromPoint = spec.shape === 'sphere' || (spec.shape === 'cube' && spec.placed);
  const cx = fromPoint ? ax : ox, cy = fromPoint ? ay : oy;
  let isIn, cells = null;
  if (fast) {
    const W = this.W, H = this.H, T = this.T, bn = !fromPoint && spec.shape === 'emanation' ? spec.bn || 1 : 1;
    const inside = areaTest(spec, ox, oy, ax, ay);
    isIn = o => {
      const on = o.n || 1;
      for (let j = 0; j < on; j++) for (let i = 0; i < on; i++) {
        const px = o.x + i, py = o.y + j;
        if (inside(px, py) && px >= 0 && py >= 0 && px < W && py < H && (!T.any || (!T.wall[px + py * W] && this.losB(cx, cy, bn, px, py, 1, true)))) return true;
      }
      return false;
    };
  } else {
    cells = this.cellsFor(spec, ox, oy, ax, ay, cx, cy);
    const N = this.W * this.H;
    if (!this._mark || this._mark.length !== N) { this._mark = new Int32Array(N); this._stamp = 0; }
    const st = ++this._stamp, mark = this._mark, W = this.W, H = this.H;
    for (const c of cells) mark[c[0] + c[1] * W] = st;
    // any square of a body counts (a big creature caught by its corner is caught)
    isIn = o => {
      if (mark[o.x + o.y * W] === st) return true;
      const on = o.n || 1;
      for (let j = 0; j < on; j++) for (let i = 0; i < on; i++) if ((i || j) && o.x + i < W && o.y + j < H && mark[(o.x + i) + (o.y + j) * W] === st) return true;
      return false;
    };
  }
  // height: a burst is set off at its target's height and reaches as far up and down as out; cones and lines
  // tilt from the creature towards their target and are as thick as they are wide there
  if (this.T.anyH || this.units.some(o => o.alt > 0)) {
    const n = Math.max(1, Math.round(spec.size / 5));
    const zO = (this.T.anyH ? this.T.h[ox + oy * this.W] : 0) + (caster && ((caster.x === ox && caster.y === oy) || spec.atSelf) ? (caster.alt || 0) : (caster && this._flyer === caster ? (caster.alt || 0) : 0));
    let vert;
    if (fromPoint || spec.shape === 'emanation' || spec.shape === 'cube') {
      const zC = fromPoint ? this.zOf(t) : zO;
      vert = o => Math.abs(this.zOf(o) - zC) <= n;
    } else {
      const dT = Math.max(1, Math.abs(t.x - ox), Math.abs(t.y - oy)), slope = (this.zOf(t) - zO) / dT;
      const tol = spec.shape === 'cone' ? (d => Math.floor(d / 2) + 0.5) : (() => 0.5 + (Math.max(1, Math.round((spec.width || 5) / 5)) - 1) / 2);
      vert = o => { const d = Math.max(Math.abs(o.x - ox), Math.abs(o.y - oy)); return Math.abs(this.zOf(o) - (zO + slope * d)) <= tol(d); };
    }
    const flat = isIn;
    isIn = o => flat(o) && vert(o);
  }
  if (!isIn(t)) return null;
  let extra = pool.filter(o => o !== t && o.onBoard && isIn(o));
  if (!spec.explicit) extra = this.orderBySelector(extra, a.target).sort((p, q) => this.dist(p, t) - this.dist(q, t)).slice(0, Math.max(0, (a.targets || 1) - 1));
  // an area hurts everyone in it, the caster's own side included (cones, lines, cubes and emanations start at the caster and spare it)
  let friends = [];
  if (caster && !(a.ext && a.ext.area && a.ext.area.selective) && !(a.ext && a.ext.zone && (a.ext.zone.fog || a.ext.zone.dark || a.ext.zone.light))) {
    friends = this.alliesOf(caster).filter(o => o.onBoard && !o.dead && !o.swallowedBy && isIn(o) && (o !== caster || spec.shape === 'sphere'));
  }
  // a hidden enemy is in no target pool (nobody knows its square), but the area hits it all the same: kept apart from `extra`, so nothing
  // aims at it or counts it (docs/ai-v2.md "Phase 10"). A stated template only; an instant area that picks its creatures can't pick it
  let unseen = null;
  if (caster && !fast && spec.explicit && !(a.ext && a.ext.area && a.ext.area.selective && !(a.ext.zone && a.ext.zone.dmg))) {
    for (const o of this.enemiesOf(caster)) {
      if (o === t || !o.onBoard || !this.alive(o) || !this.isHidden(o) || extra.indexOf(o) >= 0 || !isIn(o) || this.charmedBy(caster, o)) continue;
      (unseen = unseen || []).push(o);
    }
  }
  return { spec, cells, extra, friends, unseen, ax, ay, ox, oy };
};
/* Cones and lines: try each of the 8 grid directions that reaches t and keep the one that catches the most
   enemies and the fewest allies (ties go to the direction closest to t's bearing). If none reaches t from
   here, a caster gets null (it should line up from another square). */
/* how good an aim is: for a tactical caster, the damage (or effect) it lands on enemies minus what it costs our
   own side (a downed ally takes a failed death save); otherwise simply more enemies, fewer allies */
Sim.prototype.aimScore = function (a, caster, extra, friends, memo) {
  if (!caster) return extra.length * 10 - friends.reduce((q, f) => q + (f.hp <= 0 ? 60 : 16), 0);
  let v = 0;
  for (const o of extra) {
    let e = memo && memo.get(o);
    if (e === undefined) { e = Math.max(1, Math.min(this.expected(caster, a, o), this.kHp(caster, o) + 4)); if (memo) memo.set(o, e); }
    v += e;
  }
  if (friends.length) v -= this.friendPenalty(caster, a, friends);
  return v;
};
/* the 8 grid directions, in the order aimStraight has always tried them */
const DIR8 = [0, 1, 2, 3, 4, 5, 6, 7].map(k => [Math.round(Math.cos(k * Math.PI / 4)), Math.round(Math.sin(k * Math.PI / 4))]);
/* the squares a big creature (side bn, top-left on ox,oy) can start a cone, line or cube from: the edge of its body */
const bodyEdge = (ox, oy, bn) => {
  const out = [];
  for (let j = 0; j < bn; j++) for (let i = 0; i < bn; i++) if (!i || !j || i === bn - 1 || j === bn - 1) out.push([ox + i, oy + j]);
  return out;
};
/* a cone or a 5-ft line from an edge square (px,py) of a body, one step (sx,sy) at a time: it stays off the body exactly when its first
   square is off it (every square of it is at least that far out along the same axis); a wider line or a cube needs areaOnBody */
const offBody = (spec, px, py, sx, sy, bx, by, bn) => {
  const x = px + sx, y = py + sy, out = x < bx || y < by || x >= bx + bn || y >= by + bn;
  return spec.shape === 'cone' || (spec.shape === 'line' && Math.max(1, Math.round((spec.width || 5) / 5)) === 1) ? out : null;
};
/* does an area from (px,py) aimed at (ax,ay) cover any square of a body (side bn, top-left on bx,by)? */
const areaOnBody = (spec, px, py, ax, ay, bx, by, bn) => {
  const inside = areaTest(spec, px, py, ax, ay);
  for (let j = 0; j < bn; j++) for (let i = 0; i < bn; i++) if (inside(bx + i, by + j)) return true;
  return false;
};
Sim.prototype.aimStraight = function (a, spec, t, ox, oy, pool, caster, plan) {
  const n =Math.max(1, Math.round(spec.size / 5)), bn = caster ? caster.n || 1 : 1, tn = t.n || 1;
  // a big creature's breath starts from any square on the edge of its body, pointing out of it (it never covers its own squares)
  const origins = bn > 1 ? bodyEdge(ox, oy, bn) : [[ox, oy]];
  const sp = bn > 1 ? Object.assign({}, spec, { atSelf: caster.x === ox && caster.y === oy }) : spec;
  let best = null, bs = -Infinity;
  const memo = plan ? plan.memo : new Map();
  const narrow =sp.shape === 'cone' || (sp.shape === 'line' && Math.max(1, Math.round((sp.width || 5) / 5)) === 1);
  // who an aim catches is the same for every square of a big body that shares this edge square: kept until anyone moves. Only for an
  // explicit area (a guessed one orders its extra targets with a dice roll, which must not be skipped)
  let fc = null, fk = '';
  if (bn > 1 && sp.explicit) {
    if (this._afVer !== this.posVer || !this._afC) { this._afC = new Map(); this._afVer = this.posVer; }
    fc = this._afC;
    fk = a.id + '|' + sp.shape + sp.size + 'w' + (sp.width || 5) + '|' + t.uid + '|' + caster.uid + ':' + (sp.atSelf ? 1 : 0) + ':' + (caster.alt || 0) + ':' + (this._flyer === caster ? 1 : 0) + '|' + pool.map(o => o.uid).join(',') + '|';
  }
  for (const [px, py] of origins) {
    const bear = Math.atan2(t.y - py, t.x - px);
    for (let k = 0; k < 8; k++) {
      const sx = DIR8[k][0], sy = DIR8[k][1];
      // a cone or 5-ft line only reaches squares 1..n steps out along each axis it moves on: t's body must have one there (cheap, before inArea)
      if (narrow && ((sx && ((sx > 0 ? t.x + tn - 1 - px : px - t.x) < 1 || (sx > 0 ? t.x - px : px - (t.x + tn - 1)) > n)) || (sy && ((sy > 0 ? t.y + tn - 1 - py : py - t.y) < 1 || (sy > 0 ? t.y - py : py - (t.y + tn - 1)) > n)))) continue;
      const ax = px + sx * n, ay = py + sy * n;
      if (bn > 1) { const off = offBody(sp, px, py, sx, sy, ox, oy, bn); if (off === false || (off === null && areaOnBody(sp, px, py, ax, ay, ox, oy, bn))) continue; }
      // does it reach t's body at all: geometry only, so a big body's other candidate squares that share this edge square reuse it
      let hit;
      if (fc) { const hk = 'h' + sp.shape + sp.size + 'w' + (sp.width || 5) + '|' + px + ',' + py + ',' + k + '|' + t.x + ',' + t.y + ',' + tn; hit = fc.get(hk); if (hit === undefined) { hit = tn > 1 ? areaOnBody(sp, px, py, ax, ay, t.x, t.y, tn) : inArea(sp, px, py, ax, ay, t.x, t.y); fc.set(hk, hit); } }
      else hit = tn > 1 ? areaOnBody(sp, px, py, ax, ay, t.x, t.y, tn) : inArea(sp, px, py, ax, ay, t.x, t.y);
      if (!hit) continue;
      let r;
      if (fc) { const key = fk + px + ',' + py + ',' + k; r = fc.get(key); if (r === undefined) { r = this.areaAt(a, sp, t, px, py, ax, ay, pool, caster, true); fc.set(key, r); } }
      else r = this.areaAt(a, sp, t, px, py, ax, ay, pool, caster, true);
      if (!r) continue;
      let off = Math.abs(k * Math.PI / 4 - bear) % (2 * Math.PI); if (off > Math.PI) off = 2 * Math.PI - off;
      const sc = this.aimScore(a, caster, r.extra, r.friends, memo) - off * 0.01;
      if (sc > bs) { best = r; bs = sc; }
    }
  }
  if (best && plan && sp.explicit) return best;       // who it catches is known; the squares it covers are only for casting it
  if (best) return this.areaAt(a, sp, t, best.ox, best.oy, best.ax, best.ay, pool, caster) || best;
  if (caster) return null;
  return { spec, cells: [], extra: [], friends: [], ax: t.x, ay: t.y, ox, oy };
};
/* a cube that starts next to a big creature (Thunderwave from a Large caster): any square on its body's edge, the cube clear of the body */
Sim.prototype.aimCubeFrom = function (a, spec, t, ox, oy, pool, caster) {
  const bn = caster.n, sp = Object.assign({}, spec, { atSelf: caster.x === ox && caster.y === oy }), memo = new Map();
  let best = null, bs = -Infinity;
  for (const [px, py] of bodyEdge(ox, oy, bn)) {
    if (areaOnBody(sp, px, py, t.x, t.y, ox, oy, bn)) continue;
    const r = this.areaAt(a, sp, t, px, py, t.x, t.y, pool, caster, true);
    if (!r) continue;
    const sc = this.aimScore(a, caster, r.extra, r.friends, memo) - (Math.abs(px - t.x) + Math.abs(py - t.y)) * 0.01;
    if (sc > bs) { best = r; bs = sc; }
  }
  return best ? this.areaAt(a, sp, t, best.ox, best.oy, t.x, t.y, pool, caster) || best : null;
};
/* Who an area aimed at t catches, besides t. With a caster given, it also looks for a better aim that still
   catches t: a sphere's point can sit anywhere within range that keeps t inside, a cone or line can swing
   a little either side. Better = more enemies, fewer allies (a downed ally counts heavily).
   plan (optional, { memo, aims } of Maps): given when one action is weighed from many squares with nothing on the board changing in
   between (offAt, ai-v2-turn.js) and always the same pool: what each creature is worth to it, and where a burst can be set down, are
   worked out once for all the squares. The answer then says who is caught; `cells` is only there for a sphere. */
Sim.prototype.areaCatch = function (a, t, ox, oy, pool, caster, plan) {
  if (a.ext && a.ext.areaCount > 1 && !this._multiArea) return this.areaMulti(a, t, ox, oy, pool, caster);
  const spec = areaSpec(a);
  if (!spec) return null;
  if (spec.shape === 'cone' || spec.shape === 'line') return this.aimStraight(a, spec, t, ox, oy, pool, caster, plan);
  if (caster && spec.explicit && (spec.shape === 'sphere' || (spec.shape === 'cube' && spec.placed))) return this.burstCatch(a, spec, t, ox, oy, pool, caster, plan);
  const bn = caster ? caster.n || 1 : 1;
  if (bn > 1 && spec.shape === 'emanation') spec.bn = bn;                       // from the edge of a big creature's body
  if (bn > 1 && spec.shape === 'cube' && !spec.placed) { const c = this.aimCubeFrom(a, spec, t, ox, oy, pool, caster); if (c) return c; }
  return this.areaAt(a, spec, t, ox, oy, t.x, t.y, pool, caster);       // null: t isn't in it from here (a wall, or outside the template), so nothing to cast at it
};
/* a stated burst set down at a point within range: who the best spot that keeps t inside catches. Which spots there are, who each would catch
   and what that is worth don't depend on where the caster stands (only range and line of sight do), so with a plan they are kept on it */
Sim.prototype.burstCatch = function (a, spec, t, ox, oy, pool, caster, plan) {
  const range = Math.max(5, a._range || spec.size) / 5, far = am => Math.max(Math.abs(am.x - ox), Math.abs(am.y - oy)) > range;
  const fast = !!plan && spec.shape !== 'sphere';
  let B = plan && plan.aims.get(t);
  if (!B) {
    const best = this.areaAt(a, spec, t, ox, oy, t.x, t.y, pool, caster, fast);
    B = { best, scored: best ? this.burstAims(a, spec, t, ox, oy, pool, caster, best, plan ? plan.memo : new Map(), plan ? null : far) : [] };
    if (plan) plan.aims.set(t, B);
  }
  for (const c of B.scored) {
    if (far(c.am) || (this.T.any && !this.los(ox, oy, c.am.x, c.am.y, true))) continue;
    return c.got || (c.got = this.areaAt(a, spec, t, ox, oy, c.am.x, c.am.y, pool, caster, fast) || B.best);
  }
  return B.best;
};
/* the spots that beat setting it down on t itself (`best`), the best first: [{ am: { x, y, caught }, sc }]; skip (optional) leaves spots out */
Sim.prototype.burstAims = function (a, spec, t, ox, oy, pool, caster, best, memo, skip) {
  const n = Math.round(spec.size / 5), scored = [];
  const close = o => o !== t && o.onBoard && Math.max(Math.abs(o.x - t.x), Math.abs(o.y - t.y)) <= n * 2;
  if (!pool.some(close) && !this.alliesOf(caster).some(o => close(o) && !o.dead)) return scored;
  // who each spot would catch: worked out once per board position, then scored per caster
  if (this._aimVer !== this.posVer || !this._aimC) { this._aimC = new Map(); this._aimVer = this.posVer; }
  const key = spec.shape + spec.size + (spec.placed ? 'p' : '') + '|' + t.uid;
  let aims = this._aimC.get(key);
  if (!aims) {
    aims = [];
    const everyone = this.units.filter(o => o.onBoard && !o.dead && !o.swallowedBy);
    for (let y = t.y - n; y <= t.y + n; y++) for (let x = t.x - n; x <= t.x + n; x++) {
      if ((x === t.x && y === t.y) || x < 0 || y < 0 || x >= this.W || y >= this.H || this.isWall(x, y)) continue;
      if (!inArea(spec, ox, oy, x, y, t.x, t.y)) continue;
      const r = this.areaAt(a, spec, t, ox, oy, x, y, everyone, null, true);
      if (r) aims.push({ x, y, caught: r.extra });
    }
    this._aimC.set(key, aims);
  }
  const inPool = new Set(pool), mine = new Set(this.alliesOf(caster));
  const selective = !!(a.ext && a.ext.area && a.ext.area.selective);
  const bs = this.aimScore(a, caster, best.extra, best.friends, memo);
  for (const am of aims) {
    if (skip && skip(am)) continue;
    const ex = [], fr = [];
    for (const o of am.caught) {
      if (inPool.has(o)) ex.push(o);
      else if (!selective && mine.has(o) && (o !== caster || spec.shape === 'sphere')) fr.push(o);
    }
    const sc = this.aimScore(a, caster, ex, fr, memo) - (Math.abs(am.x - t.x) + Math.abs(am.y - t.y)) * 0.01;
    if (sc > bs) scored.push({ am, sc });
  }
  return scored.sort((p, q) => q.sc - p.sc);
};
/* an area set down at several points (ext.areaCount: Meteor Swarm's four spheres; docs/ai-v2.md "Phase 15", step 10): the first aimed at t as
   any area is, each next one at the creature of the pool not yet caught that it is worth most against, kept when what it adds (aimScore) is
   worth more than nothing. A creature in more than one is caught once. Returns areaCatch's shape, the squares of all of them. */
Sim.prototype.areaMulti = function (a, t, ox, oy, pool, caster) {
  this._multiArea = true;
  try {
    const first = this.areaCatch(a, t, ox, oy, pool, caster);
    if (!first) return null;
    let extra = first.extra.slice(), friends = first.friends.slice(), cells = first.cells ? first.cells.slice() : null, unseen = (first.unseen || []).slice();
    const memo = new Map();
    for (let k = 1; k < a.ext.areaCount; k++) {
      const caught = new Set([t].concat(extra));
      const rest = pool.filter(o => !caught.has(o) && o.onBoard && o.hp > 0);
      if (!rest.length) break;
      const worth = o => caster ? this.expected(caster, a, o) : 1;
      const o = rest.slice().sort((p, q) => worth(q) - worth(p))[0];
      const nx = this.areaCatch(a, o, ox, oy, rest, caster);
      if (!nx) continue;
      const add = [o].concat(nx.extra.filter(x => !caught.has(x))), fr = nx.friends.filter(x => friends.indexOf(x) < 0);
      if (this.aimScore(a, caster, add, fr, memo) <= 0) continue;
      extra = extra.concat(add); friends = friends.concat(fr);
      if (cells && nx.cells) cells = cells.concat(nx.cells);
      for (const x of nx.unseen || []) if (unseen.indexOf(x) < 0) unseen.push(x);
    }
    return Object.assign({}, first, { extra, friends, cells, unseen });
  } finally { this._multiArea = false; }
};
/* height counts toward distance, unless one side flies (it simply rises or dips to meet the other) */
/* height: the ground under a creature plus how high it's flying, in 5-ft steps. Distances are 3D (5e grid:
   the bigger of across and up). */
Sim.prototype.zOf = function (u) { return (this.T.anyH ? this.T.h[u.x + u.y * this.W] : 0) + (u.alt || 0); };
/* squares between two footprints along one axis (0 = touching or overlapping) */
const gapAxis = (p, np, q, nq) => { const g = p > q ? p - (q + nq - 1) : q - (p + np - 1); return g > 0 ? g : 0; };
Sim.prototype.dist = function (a, b) {
  const an = a.n || 1, bn = b.n || 1;
  const gx = an + bn > 2 ? gapAxis(a.x, an, b.x, bn) : Math.abs(a.x - b.x), gy = an + bn > 2 ? gapAxis(a.y, an, b.y, bn) : Math.abs(a.y - b.y);
  const d = gx > gy ? gx : gy;
  if (!this.T.anyH && !a.alt && !b.alt) return d * 5;                    // flat ground, nobody up in the air
  return Math.max(d, Math.abs(this.zOf(a) - this.zOf(b))) * 5;
};
/* distance from a square to b, for whoever is planning a move there: a flyer planning its own turn can rise or
   drop to b's height (but not below the ground); anyone else stands on the ground */
Sim.prototype.distXY = function (x, y, b) {
  const mn = this._mn || 1, bn = b.n || 1, big = mn + bn > 2;
  const dx = big ? gapAxis(x, mn, b.x, bn) : (x > b.x ? x - b.x : b.x - x), dy = big ? gapAxis(y, mn, b.y, bn) : (y > b.y ? y - b.y : b.y - y), d = dx > dy ? dx : dy;
  if (!this.T.anyH && !b.alt) return d * 5;
  const g = this.T.anyH ? this.T.h[x + y * this.W] : 0, zb = this.zOf(b);
  const dz = this._flyer ? Math.max(0, g - zb) : Math.abs(zb - g);
  return Math.max(d, dz) * 5;
};

/* ----- grid & movement ----- */
/* who stands on (x,y); with n, who overlaps the n x n block whose top-left is (x,y) (a big creature's footprint) */
/* share: skip is the mover, and spaces it may end in (shareOk: a swarm's, an elemental form in an enemy's) don't count */
Sim.prototype.shareOk = function (m, o) {
  return o.hostsOthers || m.stopIn === 'any' || (m.stopIn === 'enemy' && o.team !== m.team);
};
Sim.prototype.sharing = function (u) { return !!(u && (u.stopIn || this.anyHost)); };
Sim.prototype.occupant = function (x, y, n, skip, share) {
  const m = n || 1;
  // a rider is in its mount's space: the pair counts once (the mount), and a rider never meets its own mount (Phase 11)
  for (const u of this.units) if (u.onBoard && !u.dead && u !== skip && !(this.anyMount && (u.mountedOn || (skip && skip.mountedOn === u.uid))) && !(share && this.shareOk(skip, u))) {
    const un = u.n || 1;
    if (un + m === 2 ? (u.x === x && u.y === y) : (u.x < x + m && x < u.x + un && u.y < y + m && y < u.y + un)) return u;
  }
  return null;
};
/* can u stand with its footprint's top-left on (x,y)? (map edge, walls, and anyone else's squares) */
Sim.prototype.fits = function (u, x, y) {
  const n = u.n || 1;
  if (x < 0 || y < 0 || x + n > this.W || y + n > this.H) return false;
  if (this.T.any) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (this.T.wall[(x + i) + (y + j) * this.W]) return false;
  return !this.occupant(x, y, n, u, this.sharing(u));
};
/* is any square of u's footprint in this set of cell indexes? */
Sim.prototype.coversIn = function (set, u) {
  const n = u.n || 1;
  if (n === 1) return set.has(u.x + u.y * this.W);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (set.has((u.x + i) + (u.y + j) * this.W)) return true;
  return false;
};
/* reach maps are reused until anyone moves, drops or dies (spellcasters ask for many per turn) */
Sim.prototype.boardChanged = function () { this.posVer = (this.posVer || 0) + 1; this._rmCache = null; };
Sim.prototype.reachMap = function (u, budgetFt) {
  const key = u.uid + '|' + budgetFt + '|' + u.x + ',' + u.y + '|' + (u.fly ? 1 : 0) + (u._dig ? 'd' : '') + (u.jump ? (u._jump ? 'j' : '') + (u.jump.run ? ':' + (u._steps || 0) : '') : '');
  if (!this._rmCache) this._rmCache = new Map();
  const hit = this._rmCache.get(key);
  if (hit) return hit;
  const rm = u._dig ? this.digMap(u, budgetFt) : this.reachMapRaw(u, budgetFt);
  this._rmCache.set(key, rm);
  return rm;
};
/* a burrower's move under the board (docs/ai-v2.md "Burrowing"): 5 ft a square in any direction, under creatures, rough ground and hazards alike.
   The map's walls are rock: it goes round them, or through at u.digRock a square (Tunneler 2, Earth Glide 1). noEnd marks squares its body can't
   come up on (a wall under it, the map's edge). digTo carries the move out as one step, so the path is only read for its length */
Sim.prototype.digMap = function (u, budgetFt) {
  const steps = Math.floor(budgetFt / 5), W = this.W, H = this.H, un = u.n || 1, T = this.T, rock = u.digRock || 0;
  const dist = new Int16Array(W * H).fill(-1), prev = new Int32Array(W * H).fill(-1), noEnd = new Uint8Array(W * H);
  const wallIn = (x, y) => { if (!T.any) return false; for (let j = 0; j < un; j++) for (let q = 0; q < un; q++) if (x + q < W && y + j < H && T.wall[(x + q) + (y + j) * W]) return true; return false; };
  const start = u.x + u.y * W, q = [start], inq = new Uint8Array(W * H);
  dist[start] = 0; inq[start] = 1;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi]; inq[c] = 0;
    const cx = c % W, cy = (c / W) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx + un > W || ny + un > H) continue;
      const n = nx + ny * W, wall = wallIn(nx, ny);
      if (wall && !rock) continue;
      const nd = dist[c] + (wall ? rock : 1);
      if (nd > steps || (dist[n] >= 0 && dist[n] <= nd)) continue;
      dist[n] = nd; prev[n] = c;
      if (!inq[n]) { inq[n] = 1; q.push(n); }
    }
  }
  for (let i = 0; i < dist.length; i++) if (dist[i] >= 0 && wallIn(i % W, (i / W) | 0)) noEnd[i] = 1;
  return { dist, prev, W, noEnd, dig: true };
};
/* top-left squares where u's footprint would overlap someone else (a big mover is blocked by anyone's footprint near its corner) */
Sim.prototype.takenFor = function (u) {
  const W = this.W, H = this.H, un = u.n || 1, taken = new Uint8Array(W * H), share = this.sharing(u);
  for (const o of this.units) if (o !== u && o.onBoard && !o.dead && !(this.anyMount && (o.mountedOn || u.mountedOn === o.uid)) && !(share && this.shareOk(u, o))) {
    const on = o.n || 1;
    for (let y = Math.max(0, o.y - un + 1); y < Math.min(H, o.y + on); y++) for (let x = Math.max(0, o.x - un + 1); x < Math.min(W, o.x + on); x++) taken[x + y * W] = 1;
  }
  return taken;
};
/* ---- squeezing (docs/ai-v2.md "Squeezing"; 2024 Rules Glossary): a body of side n passes a space for a body one size smaller, at an extra foot a foot,
   Disadvantage on its attack rolls and Dex saves and Advantage against it. u.sqN is its full side while squeezed (u.n is then n - 1), else 0 ---- */
Sim.prototype.canSqueeze = function (u) {
  return (u.sqN || u.n || 1) > 1 && !!this.T.any && !(this.anyMount && (u.mountedOn || u.rider || u.footN));
};
/* is (x, y) a squeeze square for u: its full footprint has a wall in it (inside the map) but the footprint a size smaller is clear of walls and creatures */
Sim.prototype.squeezeAt = function (u, x, y) {
  const un = u.sqN || u.n || 1, W = this.W, wall = this.T.wall;
  if (un < 2 || !this.T.any || x < 0 || y < 0 || x + un > W || y + un > this.H) return false;
  let walled = false;
  for (let j = 0; j < un && !walled; j++) for (let i = 0; i < un; i++) if (wall[(x + i) + (y + j) * W]) { walled = true; break; }
  if (!walled) return false;
  const k = un - 1;
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) if (wall[(x + i) + (y + j) * W]) return false;
  return !this.occupant(x, y, k, u, this.sharing(u));
};
/* put the body u has on the square it stands on: the squeezed one in a gap, the full one anywhere else. Returns true when it has just started to squeeze */
Sim.prototype.squeezeSet = function (u) {
  if (!this.canSqueeze(u)) return false;
  const full = u.sqN || u.n || 1, sq = this.squeezeAt(u, u.x, u.y), want = sq ? full - 1 : full;
  if (u.n === want) return false;
  const started = sq && !u.sqN;
  u.n = want; u.sqN = sq ? full : 0;
  this.boardChanged();
  return started;
};
Sim.prototype.reachMapRaw = function (u, budgetFt) {
  const steps = Math.floor(budgetFt / 5);
  const W = this.W, H = this.H;
  const dist = new Int16Array(W * H).fill(-1), prev = new Int32Array(W * H).fill(-1);
  const block = new Uint8Array(W * H);   // 1 = standing enemy (can't pass)
  let sq = null;                         // 1 = a gap one size smaller than u's body: it squeezes through (docs/ai-v2.md "Squeezing")
  // a hostile creature's space can be passed if it is Tiny, two sizes apart or Incapacitated (2024 rule); an ally's always.
  // Anyone else's space is difficult terrain (crowd: top-left squares where u's body would overlap someone)
  const us = sizeIdx(u.size, 2), un = u.sqN || u.n || 1, crowd = new Uint8Array(W * H);
  for (const o of this.units) if (o !== u && o.onBoard && !o.dead && !(this.anyMount && (o.mountedOn || u.mountedOn === o.uid))) {
    const on = o.n || 1;
    for (let y = Math.max(0, o.y - un + 1); y < Math.min(H, o.y + on); y++) for (let x = Math.max(0, o.x - un + 1); x < Math.min(W, o.x + on); x++) crowd[x + y * W] = 1;
    if (o.team === u.team || !this.alive(o) || o.size === 'Tiny' || Math.abs(sizeIdx(o.size, 2) - us) >= 2 || this.incap(o)) continue;
    if (u.passFoes || o.hostsOthers) continue;              // a swarm, an incorporeal creature, an elemental form; anyone through a swarm's space
    if (u.nimble && sizeIdx(o.size, 2) > us) continue;      // Halfling Nimbleness: through any larger creature's space (docs/custom-mechanics.md G)
    for (let j = 0; j < on; j++) for (let i = 0; i < on; i++) if (o.x + i < W && o.y + j < H) block[(o.x + i) + (o.y + j) * W] = 1;
  }
  if (un > 1) {   // a big creature needs its whole footprint clear: mark every square it can't stand on as blocked
    const bad = new Uint8Array(W * H);
    const sqOn = this.canSqueeze(u);
    if (sqOn) sq = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let ok = x + un <= W && y + un <= H;
      for (let j = 0; ok && j < un; j++) for (let i = 0; i < un; i++) if (block[(x + i) + (y + j) * W] || (this.T.any && this.T.wall[(x + i) + (y + j) * W])) { ok = false; break; }
      if (ok) continue;
      // a gap one size smaller is a squeeze (squeezeAt reads the walls, this the hostile bodies that can't be passed): through at an extra foot a foot
      if (sqOn && x + un <= W && y + un <= H && this.squeezeAt(u, x, y)) {
        let clear = true;
        for (let j = 0; clear && j < un - 1; j++) for (let i = 0; i < un - 1; i++) if (block[(x + i) + (y + j) * W]) { clear = false; break; }
        if (clear) { sq[x + y * W] = 1; continue; }
      }
      bad[x + y * W] = 1;
    }
    bad[u.x + u.y * W] = 0;
    for (let c = 0; c < bad.length; c++) block[c] = bad[c];
  }
  crowd[u.x + u.y * W] = 0;
  const rm = this.reachMapT(u, steps, dist, prev, block, crowd, null, sq);    // another's space costs double, so even an open field is a weighted search
  return this.jumpsOn(u) ? this.jumpReach(u, steps, rm, block, crowd, sq) : rm;
};
/* ---- jumps (docs/ai-v2.md "Burning and jumps") ----
   Does u's move this turn include its jump: its own (Standing Leap, Running Leap) always, the bonus-action Leap while the turn weighs it (u._jump);
   never a flyer's, a burrower's under the board, a mount's or rider's, or while it drags what it grapples */
Sim.prototype.jumpsOn = function (u) {
  return !!(u.jump && (u._jump || !u.jump.bonus) && !u.fly && !u._dig && !(this.anyMount && (u.mountedOn || u.rider)) && !(this.anyGrapple && this.dragging(u)));
};
/* the squares between (x0, y0) and (x1, y1) on a straight line (neither end) */
const jumpLine = (x0, y0, x1, y1) => {
  const d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)), out = [];
  for (let k = 1; k < d; k++) out.push({ x: Math.round(x0 + (x1 - x0) * k / d), y: Math.round(y0 + (y1 - y0) * k / d) });
  return out;
};
const JUMP_TALL = { Tiny: 1, Small: 1, Medium: 1, Large: 2, Huge: 3, Gargantuan: 4 };     // a creature's height in 5-ft steps, for what a jump clears
/* the reach map with one jump in it: rm0 is the walk without one (layer 0). From each square walked to (after J.run feet moved this turn), a jump lands
   within J.long across and J.high up (the grid's bigger-of-the-axes), no more than one step down, on a square its body can stand on; the squares it passes
   over hold nothing taller than the higher end plus a quarter of the long jump (walls never). It costs J.cost (or a foot a foot); the walk goes on from
   the landing (layer 1). The best of the two layers per square is the map; rm.jmp keeps both for pathTo */
Sim.prototype.jumpReach = function (u, steps, rm0, block, crowd, sq) {
  const W = this.W, H = this.H, N = W * H, T = this.T, J = u.jump, un = u.sqN || u.n || 1;
  const L = Math.floor(J.long / 5), Hh = Math.floor(J.high / 5), clr = Math.floor(J.long / 20), ran = Math.ceil(J.run / 5) - (u._steps || 0);
  // what stands on each square, as a top in steps over the ground under the mover's body there (walls: 99)
  const cellTop = new Int16Array(N);
  for (let i = 0; i < N; i++) cellTop[i] = T.wall[i] || (T.shut && T.shut[i]) ? 99 : T.h[i] + (T.cover[i] ? 1 : 0);
  for (const o of this.units) if (o !== u && o.onBoard && !o.dead) {
    const on = o.n || 1, tall = JUMP_TALL[o.size] || 1;
    for (let j = 0; j < on; j++) for (let i = 0; i < on; i++) { const p = o.x + i, q = o.y + j; if (p < W && q < H) { const k = p + q * W; cellTop[k] = Math.max(cellTop[k], T.h[k] + tall); } }
  }
  const topAt = (x, y) => {
    if (un === 1) return cellTop[x + y * W];
    let m = 0;
    for (let j = 0; j < un; j++) for (let i = 0; i < un; i++) { const p = x + i, q = y + j; if (p >= W || q >= H) return 99; if (cellTop[p + q * W] > m) m = cellTop[p + q * W]; }
    return m;
  };
  const fear = this.fearOf(u), fl = fear && fear.list.length ? fear.list : null;
  const d1 = new Int16Array(N).fill(-1), p1 = new Int32Array(N).fill(-1), from = new Int32Array(N).fill(-1), seeds = [];
  const d0 = rm0.dist, pv = rm0.prev;
  // a run-up is feet moved, not movement spent (5 ft of rough ground is 5 ft of run): the squares walked to c along the map's path
  const len0 = ran > 0 ? new Int16Array(N).fill(-1) : null;
  const lenOf = c => {
    const chain = [];
    let k = c;
    while (k >= 0 && len0[k] < 0 && d0[k] > 0) { chain.push(k); k = pv[k]; }
    let n = k >= 0 && len0[k] >= 0 ? len0[k] : 0;
    for (let i = chain.length - 1; i >= 0; i--) len0[chain[i]] = ++n;
    return len0[c] >= 0 ? len0[c] : 0;
  };
  for (let c = 0; c < N; c++) {
    if (d0[c] < 0 || (rm0.noEnd && rm0.noEnd[c]) || (ran > 0 && lenOf(c) < ran)) continue;
    const cx = c % W, cy = (c / W) | 0, h0 = T.h[c];
    for (let ny = Math.max(0, cy - L); ny <= Math.min(H - 1, cy + L); ny++) for (let nx = Math.max(0, cx - L); nx <= Math.min(W - 1, cx + L); nx++) {
      const n = nx + ny * W, d = Math.max(Math.abs(nx - cx), Math.abs(ny - cy));
      if (!d || block[n] || T.wall[n] || crowd[n] || (sq && sq[n])) continue;
      const rise = T.h[n] - h0;
      if (rise > Hh || rise < -1) continue;
      const cost = J.cost ? Math.ceil(J.cost / 5) : Math.max(d, rise);
      const nd = d0[c] + cost;
      if (nd > steps || (d1[n] >= 0 && d1[n] <= nd)) continue;
      if (fl && fl.some(s => this.gapTo(nx, ny, un, s) < this.gapTo(cx, cy, un, s))) continue;
      const top = Math.max(h0, T.h[n]) + clr;
      let ok = true;
      for (const v of jumpLine(cx, cy, nx, ny)) if (topAt(v.x, v.y) > top) { ok = false; break; }
      if (!ok) continue;
      d1[n] = nd; from[n] = c; seeds.push(n);
    }
  }
  if (!seeds.length) return rm0;
  this.reachMapT(u, steps, d1, p1, block, crowd, seeds, sq);
  const dist = new Int16Array(N).fill(-1), layer = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (d0[i] >= 0 && (d1[i] < 0 || d0[i] <= d1[i])) dist[i] = d0[i];
    else if (d1[i] >= 0) { dist[i] = d1[i]; layer[i] = 1; }
  }
  return { dist, prev: rm0.prev, W, noEnd: rm0.noEnd, jmp: { layer, d0, d1, p1, from } };
};
/* movement with terrain: difficult ground costs double, climbing costs extra, walls can't be crossed
   (or squeezed past diagonally). dist[] holds the movement spent, in 5-ft units. */
Sim.prototype.climbChance = function (u) {
  if (u.fly || u.climb) return 1;
  if (this.climbDC >= 99) return 0;
  return Math.max(0, Math.min(1, (21 + (u.athletics || 0) - this.climbDC) / 20));
};
/* the painted extra cost of square i for u (T.rough: 1, or 3 for Plant Growth): a creature with a Swim Speed pays nothing extra for deep water
   (2024: a swim speed moves through water at no extra cost; a Plant Growth zone over the water still costs it) */
Sim.prototype.roughAt = function (u, i) {
  const r = u.freeMove ? 0 : this.T.rough[i];           // Freedom of Movement: difficult ground costs it nothing extra
  return r && u.swim && r < 3 && this.T.hz && this.T.hz[i] === HAZARDS.water.id ? 0 : r;
};
Sim.prototype.reachMapT = function (u, steps, dist, prev, block, crowd, seeds, sq) {
  const W = this.W, H = this.H, T = this.T;
  const start = u.x + u.y * W;
  const fear = this.fearOf(u), fl = fear && fear.list.length ? fear.list : null, fn = u.n || 1;   // Frightened: no willing step closer to the source
  const inq = new Uint8Array(W * H);
  let q;
  if (seeds) { q = seeds.slice(); for (const s of q) inq[s] = 1; }        // a jump's landings, their dist already set (jumpReach)
  else { dist[start] = 0; q = [start]; inq[start] = 1; }
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi]; inq[c] = 0;
    const cx = c % W, cy = (c / W) | 0, dc = dist[c];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = nx + ny * W;
      if (block[n] || T.wall[n]) continue;
      if (fl && fl.some(s => this.gapTo(nx, ny, fn, s) < this.gapTo(cx, cy, fn, s))) continue;
      const rough = this.roughAt(u, n) || (T.cover[n] || (crowd && crowd[n]) ? 1 : 0);      // the extra cost of the square: 1, or 3 (Plant Growth)
      if (dx && dy && T.wall[cx + dx + cy * W] && T.wall[cx + (cy + dy) * W]) continue;   // no slipping between two walls
      // flyers skip rough ground and climbing. Going up costs 5 ft extra per 5 ft of height. A ledge of 10 ft or
      // more (up or down) has to be climbed: a climb speed does it at no extra cost, anyone else needs an
      // Athletics check (rolled when they try) and doesn't attempt one it would likely fail
      const rise = T.h[n] - T.h[c];
      let cost;
      if (u.fly) cost = crowd && crowd[n] ? 2 : 1;                 // a flyer skips rough ground, not someone's space
      else if (rise >= 2 || rise <= -2) {
        if (u.climb) cost = 1 + rough;
        else if (this.climbChance(u) < 0.35) continue;
        else cost = 1 + rough + Math.abs(rise);
      } else cost = 1 + rough + Math.max(0, rise);
      const nd = dc + cost + (sq && sq[n] ? 1 : 0);      // a squeeze: an extra foot for each foot of the gap
      if (nd > steps) continue;
      if (dist[n] >= 0 && dist[n] <= nd) continue;
      dist[n] = nd; prev[n] = c;
      if (!inq[n]) { inq[n] = 1; q.push(n); }
    }
  }
  return { dist, prev, W };
};
Sim.prototype.pathTo = function (rm, x, y) {
  const W = rm.W; const out = [];
  let c = x + y * W;
  const J = rm.jmp;
  if (J && J.layer[c]) {        // after the jump: walk back to the landing, the jump (one step: { jump, over, cost }), then the walk before it
    while (c >= 0 && J.p1[c] >= 0) { out.push({ x: c % W, y: (c / W) | 0 }); c = J.p1[c]; }
    const f = J.from[c];
    if (f < 0) return [];
    const lx = c % W, ly = (c / W) | 0, fx = f % W, fy = (f / W) | 0;
    out.push({ x: lx, y: ly, jump: true, over: jumpLine(fx, fy, lx, ly), cost: J.d1[c] - J.d0[f] });
    c = f;
  }
  while (c >= 0 && rm.dist[c] > 0) { out.push({ x: c % W, y: (c / W) | 0 }); c = rm.prev[c]; }
  return out.reverse();
};
/* the reach (ft) of a melee attack, 0 when `a` is none (docs/ai-v2.md "Long reach makes opportunity attacks"): a range of 10 ft or less, or a
   longer one marked ext.melee. A spell that strikes from afar (Spiritual Weapon: ext.melee with closeShot) is not a reach */
Sim.prototype.meleeRange = function (a) {
  const ex = a.ext || {};
  if (a._range <= 10) return a._range;
  return ex.melee === true && !ex.closeShot ? a._range : 0;
};
/* e's opportunity attack on a creature d ft away: its first melee attack that reaches that far */
Sim.prototype.oaAttack = function (e, d) {
  const need = Math.max(5, d);
  return e.actions.find(a => a.type === 'atk' && !a.useSaves && a.actionSlot === 0 && this.meleeRange(a) >= need && !(a.ext && a.ext.swallow));
};
Sim.prototype.meleeReach = function (u) {
  if (u._mr !== undefined) return u._mr;
  let r = 0;
  for (const a of u.actions) if (a.type === 'atk' && !a.useSaves && a.actionSlot === 0) r = Math.max(r, this.meleeRange(a));
  u._mr = r;
  return r;
};
/* squares between a footprint of side n with its top-left on (x,y) and b's footprint */
Sim.prototype.gapTo = function (x, y, n, b) {
  const mn = n || 1, bn = b.n || 1;
  if (mn + bn === 2) return Math.max(Math.abs(x - b.x), Math.abs(y - b.y));
  return Math.max(gapAxis(x, mn, b.x, bn), gapAxis(y, mn, b.y, bn));
};
Sim.prototype.adjacentEnemies = function (u, x, y, alt) {
  const zm = (this.T.anyH ? this.T.h[x + y * this.W] : 0) + (alt !== undefined ? alt : (u.alt || 0));
  return this.enemiesOf(u).filter(e => e.onBoard && this.alive(e) && !this.incap(e) && this.meleeReach(e) > 0 &&
    Math.max(this.gapTo(x, y, u.n, e), Math.abs(this.zOf(e) - zm)) * 5 <= this.meleeReach(e) && this.losB(e.x, e.y, e.n, x, y, u.n));   // a reach weapon can't strike round a wall corner
};

Object.assign(ENG, { areaSpec, areaCells, areaTest, inArea, MAX_ALT, isHideAction, bodyEdge, offBody, areaOnBody, gapAxis, needsSight, obscures });
})(typeof window !== 'undefined' ? window : globalThis);
