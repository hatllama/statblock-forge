/* Creature sizes, damage types, the statblock parser (part parser). */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, Tac, Parser, fixture, check, section, part } = require('./harness.js');
const { isWall, walled } = require('./lib-rules.js');

if (part('parser')) {
section('Creature sizes');
{
  const SZ = [['Tiny', 1], ['Small', 1], ['Medium', 1], ['Large', 2], ['Huge', 3], ['Gargantuan', 4]];
  const block = (size, type) => `Test ${size}\n${size} ${type || 'Dragon'}, Unaligned\nAC 15\nHP 60 (8d8 + 24)\nSpeed 30 ft.\nCR 4 (XP 1,100; PB +2)\nActions\nBite. Melee Attack Roll: +6, reach 10 ft. Hit: 12 (2d8 + 3) Piercing damage.`;
  // parser: every size word, either case, and "Medium or Small" (the size is the first word)
  for (const [z] of SZ) {
    check(Parser.parse(block(z)).monsters[0].ext.size === z, `parser reads size ${z}`);
    check(Parser.parse(block(z.toUpperCase())).monsters[0].ext.size === z, `parser reads size ${z} in capitals`);
  }
  check(Parser.parse(block('Medium or Small', 'Humanoid')).monsters[0].ext.size === 'Medium', 'parser reads "Medium or Small" as Medium');
  // the units the engine builds: footprint side per size
  for (const [z, n] of SZ) {
    const u = Tac.expandTeam([{ id: 'z', name: z, count: 1, hp: 10, AC: 10, actions: [], ext: { size: z } }], 'foes', false)[0];
    check(u.size === z && u.n === n, `engine unit of size ${z} covers ${n}x${n} squares (n=${u.n})`);
  }
  // occupancy, distance and fitting
  const mk = (uid, team, x, y, n) => ({ uid, team, x, y, n, fly: 0, climb: 0, athletics: 0, onBoard: true, hp: 10, maxHp: 10, buffs: [], dead: false });
  const sim = new Tac.Sim({ width: 16, height: 12 });
  const dragon = mk('d', 'foes', 5, 5, 3), hero = mk('h', 'party', 1, 1, 1);
  sim.units = [dragon, hero]; sim.setTerrain({ cells: {} });
  check(sim.occupant(7, 7) === dragon && sim.occupant(8, 7) === null && sim.occupant(4, 4) === null, 'a Huge creature blocks all nine of its squares');
  check(sim.occupant(8, 8, 2) === null && sim.occupant(7, 7, 2) === dragon, 'a Large mover overlapping a corner is blocked');
  hero.x = 8; hero.y = 6;
  check(sim.dist(hero, dragon) === 5 && sim.dist(dragon, hero) === 5, 'a hero beside a Huge creature is 5 ft away');
  hero.x = 9; hero.y = 6;
  check(sim.dist(hero, dragon) === 10, 'one square of gap is 10 ft');
  hero.x = 8; hero.y = 8;
  check(sim.dist(hero, dragon) === 5, 'diagonal from the corner square is 5 ft');
  sim._mn = 1;
  check(sim.distXY(8, 5, dragon) === 5 && sim.distXY(4, 4, dragon) === 5 && sim.distXY(10, 5, dragon) === 15, 'distXY measures to the nearest square of a big creature');
  // walls and map edges: a 2x2 creature does not fit a 1-wide corridor or hang off the edge
  const big = mk('g', 'foes', 2, 2, 2);
  const cor = {}; for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) if (y !== 5) cor[x + ',' + y] = { t: 'wall' };
  sim.units = [big]; sim.setTerrain({ cells: cor });
  big.x = 10; big.y = 5;   // a 2x2 body can't stand in a corridor 1 square tall
  check(!sim.fits(big, 3, 5), 'a Large creature does not fit a 1-square corridor');
  check(sim.fits(mk('s', 'foes', 0, 0, 1), 3, 5) && sim.fits(mk('s', 'foes', 0, 0, 1), 3, 4) === false, 'a Medium creature does');
  sim.setTerrain({ cells: {} });
  check(!sim.fits(big, 15, 5) && !sim.fits(big, 4, 11) && sim.fits(big, 14, 10), 'a Large creature stays inside the map');
  const gap = { cells: {} }; for (let y = 0; y < 12; y++) if (y !== 5 && y !== 6) gap.cells['8,' + y] = { t: 'wall' };
  sim.setTerrain(gap); big.x = 3; big.y = 5;
  const rm = sim.reachMapRaw(big, 60);
  check(rm.dist[10 + 5 * 16] >= 0, 'a Large creature squeezes through a 2-wide gap');
  const narrow = { cells: {} }; for (let y = 0; y < 12; y++) if (y !== 5) narrow.cells['8,' + y] = { t: 'wall' };
  sim.setTerrain(narrow);
  // squeezing (docs/ai-v2.md "Squeezing"): a Large creature passes a 1-wide gap at an extra foot a foot (2 squares of gap: 7 steps + 2)
  check(sim.reachMapRaw(big, 60).dist[10 + 5 * 16] === 9 && sim.reachMapRaw(mk('m', 'foes', 3, 5, 1), 60).dist[10 + 5 * 16] === 7, 'a Large creature squeezes through a 1-wide gap that a Medium one walks, the two gap squares costing double');
  // areas catch a big creature by any square, and a big mover is not placed on top of anyone
  sim.units = [dragon]; sim.setTerrain({ cells: {} });
  const burst = { useSaves: true, type: 'atk', actionSlot: 0, ext: { area: { shape: 'sphere', size: 10 } } }, spec = Tac.areaSpec(burst);
  const aoe = sim.areaAt(burst, spec, dragon, 1, 5, 3, 5, [dragon], null, true);
  check(aoe !== null, 'a burst that only touches the edge of a Huge creature catches it');
  const party = Tac.expandTeam([{ id: 'p', name: 'P', count: 4, hp: 10, AC: 10, actions: [], ext: {} }], 'party', true);
  const foes = Tac.expandTeam([{ id: 'w', name: 'W', count: 3, hp: 10, AC: 10, actions: [], ext: { size: 'Gargantuan' } }, { id: 'h', name: 'H', count: 3, hp: 10, AC: 10, actions: [], ext: { size: 'Huge' } }], 'foes', false);
  const s2 = new Tac.Sim({ width: 30, height: 20 }); s2.units = party.concat(foes); s2.setTerrain({ cells: {} }); s2.place(party, foes, {});
  let overlaps = 0, off = 0;
  for (const a of s2.units) {
    if (a.x < 0 || a.y < 0 || a.x + a.n > 30 || a.y + a.n > 20) off++;
    for (const b of s2.units) if (a !== b && a.x < b.x + b.n && b.x < a.x + a.n && a.y < b.y + b.n && b.y < a.y + a.n) overlaps++;
  }
  check(overlaps === 0 && off === 0, `placement keeps big creatures apart and on the map (${overlaps} overlaps, ${off} off the map)`);
  // whole fights: no two bodies share a square, none leaves the map or stands in a wall
  const day = fixture('bandit-day.json');
  let bad = 0, steps = 0;
  for (const [z, n] of [['Large', 2], ['Huge', 3], ['Gargantuan', 4]]) for (const layout of [null, walled]) for (let i = 0; i < 4; i++) {
    const mon = { id: 'bg', name: z + ' Brute', type: 'dragon', cr: '8', count: 2, hp: 150, AC: 15, saveBonus: 3, mode: 'custom', ext: { size: z },
      actions: [{ id: 'bg1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '3d8+5', toHit: 8, target: 'enemy with least HP', ext: { range: 10 } }] };
    for (const r of Tac.runDay({ players: JSON.parse(JSON.stringify(day.players)), encounters: [{ monsters: [mon] }] }, { seed: 300 + i * 17, record: true, layouts: layout ? { 0: layout } : undefined })) {
      const sz = {}; for (const u of r.units) sz[u.uid] = u.size === 'Large' ? 2 : u.size === 'Huge' ? 3 : u.size === 'Gargantuan' ? 4 : 1;
      let st = {};
      for (const e of r.events) {
        st = Object.assign({}, st); for (const k in e.state || {}) st[k] = Object.assign({}, st[k] || {}, e.state[k]);
        if (e.kind !== 'turn' && e !== r.events[r.events.length - 1]) continue;   // between turns: a mover may pass through an ally's square mid-move
        steps++;
        const live = Object.keys(st).filter(k => st[k].onBoard !== false && st[k].hp > 0 && st[k].x !== undefined);
        for (const a of live) {
          const A = st[a], an = sz[a] || 1;
          if (A.x < 0 || A.y < 0 || A.x + an > 24 || A.y + an > 16) bad++;
          if (layout) for (let j = 0; j < an; j++) for (let q = 0; q < an; q++) if (isWall(A.x + q, A.y + j)) bad++;
          for (const b of live) if (a < b) { const B = st[b], bn = sz[b] || 1; if (A.x < B.x + bn && B.x < A.x + an && A.y < B.y + bn && B.y < A.y + an) { bad++; if (process.env.DBG) console.log("OVL", z, layout ? "walled" : "open", a, b, e.kind, e.text); } }
        }
      }
    }
  }
  check(steps > 200 && bad === 0, `big creatures never overlap anyone (Medium ones too), leave the map or stand in walls over ${steps} turns (${bad} bad)`);

  // ---- size as a real rule (docs/ai-v2.md): one check per mechanic and size ----
  const BIG = [['Large', 2], ['Huge', 3], ['Gargantuan', 4]];
  const unit = (uid, team, x, y, n, size, extra) => Object.assign({ uid, name: uid, team, x, y, n, size: size || 'Medium', fly: 0, climb: 0, hover: false, alt: 0, speed: 30, athletics: 0, onBoard: true,
    hp: 30, maxHp: 30, buffs: [], actions: [], dead: false, reaction: true, inside: [], uses: new Map(), dmgDealt: 0, dmgTaken: 0, isPC: false, _mr: 5, saves: {}, saveBonus: 0, baseAC: 12 }, extra || {});
  const board = (w, h, cellsIn, units) => { const s = new Tac.Sim({ width: w, height: h, seed: 5 }); s.setTerrain({ cells: cellsIn || {} }); s.units = units; s.byId = {}; for (const u of units) s.byId[u.uid] = u; s.boardChanged(); return s; };
  // 1. line of sight: a wall hides the top-left square of the body, the rest of the body still sees and is seen
  for (const [z, n] of BIG) {
    const wl = {}; for (let y = 0; y <= 3; y++) wl['6,' + y] = { t: 'wall' };     // a wall in column 6 down to row 3; the big body's lower squares (row 4…) look past it
    const big = unit('b', 'foes', 2, 3, n, z), hero = unit('h', 'party', 10, 4, 1);
    const s = board(16, 12, wl, [big, hero]);
    s._mn = 1;
    const tl = s.los(hero.x, hero.y, big.x, big.y);
    check(!tl && s.canSee(hero.x, hero.y, big) && s.losU(big, hero), `line of sight: a ${z} creature is seen past a wall that hides its top-left square (top-left line ${tl})`);
    const lw = {}; for (let y = 0; y <= 3; y++) lw['6,' + y] = { t: 'cover' };
    const s2 = board(16, 12, lw, [big, hero]);
    check(s2.coverBetween(hero.x, hero.y, big.x, big.y, 0, 0) === 2 && s2.coverAC(hero, big) === 0, `cover: a low wall in front of a ${z} creature's top-left square gives no cover when another square is in the open`);
    big.alt = 2; big.fly = 30; s.boardChanged();
    const fm = s.flyMap(); let marked = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (fm[(big.x + i) + (big.y + j) * s.W] === 2) marked++;
    check(marked === n * n, `flying: a ${z} flyer is up in the air over all ${n * n} of its squares on the sight map (${marked})`);
    check(s.occupant(big.x + n - 1, big.y + n - 1) === big, `flying: a ${z} flyer at height still holds its whole body on the ground (nobody stands under it)`);
  }
  // 2. areas from a big body: a breath starts on its edge and never covers its own squares; emanations from the edge of the body
  for (const [z, n] of BIG) {
    const breath = { id: 'br', name: 'Fire Breath', type: 'atk', useSaves: true, actionSlot: 0, targets: 9, dpr: '30', toHit: 13, ext: { area: { shape: 'cone', size: 30 } } };
    const dr = unit('d', 'foes', 4, 4, n, z), a1 = unit('a1', 'party', 4 + n + 1, 4 + n - 1, 1), a2 = unit('a2', 'party', 4 + n + 2, 4 + n, 1);
    const s = board(24, 18, {}, [dr, a1, a2]); s._mn = n;
    const ac = s.areaCatch(breath, a1, dr.x, dr.y, [a1, a2], dr);
    let own = 0; for (const [x, y] of (ac && ac.cells) || []) if (x >= dr.x && x < dr.x + n && y >= dr.y && y < dr.y + n) own++;
    const onEdge = ac && ac.ox >= dr.x && ac.ox < dr.x + n && ac.oy >= dr.y && ac.oy < dr.y + n && (ac.ox === dr.x || ac.oy === dr.y || ac.ox === dr.x + n - 1 || ac.oy === dr.y + n - 1);
    check(ac && own === 0 && onEdge && ac.extra.length === 1, `a ${z} creature's cone starts on its body's edge (${ac && ac.ox},${ac && ac.oy}), covers none of its own squares (${own}) and catches both foes beside its far corner (${ac ? ac.extra.length + 1 : 0})`);
    const em = { id: 'em', name: 'Spirit Spray', type: 'atk', useSaves: true, actionSlot: 0, targets: 9, dpr: '10', ext: { area: { shape: 'emanation', size: 10 } } };
    // (2 squares past the far side and 1 down: inside the round 10-ft emanation; 2 and 2, the corner, is not)
    const far = unit('f', 'party', dr.x + n + 1, dr.y + n, 1), out = unit('o', 'party', dr.x + n + 2, dr.y + n - 1, 1);
    const s2 = board(24, 18, {}, [dr, far, out]); s2._mn = n;
    const e2 = s2.areaCatch(em, far, dr.x, dr.y, [far, out], dr);
    check(e2 && e2.cells.length > 0 && e2.cells.every(([x, y]) => !(x >= dr.x && x < dr.x + n && y >= dr.y && y < dr.y + n)) && !e2.extra.includes(out), `a ${z} creature's 10-ft emanation reaches 10 ft past the far side of its body and no further`);
    // a resolved area catches a big body by any of its squares, not just the top-left one
    const burst = { useSaves: true, type: 'atk', actionSlot: 0, ext: { area: { shape: 'sphere', size: 5 } } };
    const tgt = unit('t', 'foes', 10, 10, n, z), s3 = board(24, 18, {}, [tgt]);
    const r3 = s3.areaAt(burst, Tac.areaSpec(burst), tgt, 0, 0, 10 + n, 10 + n, [tgt], null, false);
    check(r3 !== null, `a burst touching only the far corner of a ${z} creature catches it when it resolves`);
  }
  // 3. opportunity attacks: leaving the reach of any square of a big attacker's body, and a big mover's body leaving reach
  for (const [z, n] of BIG) {
    const ogre = unit('g', 'foes', 5, 5, n, z, { _mr: 10 }), hero = unit('h', 'party', 5 + n + 1, 5 + n - 1, 1);   // 10 ft from its lower-right square
    const s = board(20, 16, {}, [ogre, hero]); s._mn = 1;
    const at = x => s.adjacentEnemies(hero, x, hero.y).includes(ogre);
    check(at(hero.x) && !at(hero.x + 1), `reach: 10 ft from the far side of a ${z} creature's body is in its reach, 15 ft is not (an opportunity attack on that step)`);
    const mover = unit('m', 'party', 2, 5, n, z), guard = unit('gd', 'foes', 2 + n, 5 + n - 1, 1);   // a Medium guard beside the mover's lower-right square
    const s2 = board(20, 16, {}, [mover, guard]);
    check(s2.adjacentEnemies(mover, mover.x, mover.y).includes(guard) && !s2.adjacentEnemies(mover, mover.x - 1, mover.y).includes(guard), `reach: a ${z} mover stepping away from a guard beside its far square leaves its reach`);
  }
  // 4. moving through creatures: an ally always; a hostile creature only if it is Tiny or two sizes apart
  {
    // a corridor exactly as tall as the mover, the other creature standing across it
    const through = (mSize, mN, oSize, oN, team) => {
      const lane = {}; for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) if (y < 4 || y > 3 + mN) lane[x + ',' + y] = { t: 'wall' };
      const m = unit('m', 'party', 1, 4, mN, mSize), o = unit('o', team, 6, 4, oN, oSize);
      const s = board(16, 12, lane, [m, o]);
      return s.reachMapRaw(m, 120).dist[12 + 4 * 16] >= 0;      // room for the double cost of crossing a big space
    };
    for (const [z, n] of BIG.concat([['Small', 1], ['Tiny', 1]])) {
      const apart = Math.abs(['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'].indexOf(z) - 2) >= 2 || z === 'Tiny';
      check(through('Medium', 1, z, n, 'foes') === apart, `a Medium creature ${apart ? 'can' : 'cannot'} pass through a hostile ${z} creature`);
      check(through('Medium', 1, z, n, 'party'), `a Medium creature passes through an allied ${z} creature`);
    }
    // (a Large one in a corridor its own height squeezes past by the wall: the foe leaves a 1-square lane, see "Squeezing" below)
    check(through('Huge', 3, 'Medium', 1, 'foes') && through('Large', 2, 'Medium', 1, 'foes') && through('Gargantuan', 4, 'Small', 1, 'foes'), 'a Huge creature walks through a hostile Medium one, a Large one squeezes past it, a Gargantuan one walks through a Small one');
    // an Incapacitated foe can be passed; anyone else's space is difficult terrain (2024)
    const lane1 = {}; for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) if (y !== 4) lane1[x + ',' + y] = { t: 'wall' };
    const run1 = (team, buffs, fly) => { const m = unit('m', 'party', 1, 4, 1, 'Medium', { fly: fly || 0 }), o = unit('o', team, 3, 4, 1, 'Medium', { buffs: buffs || [] }); const s = board(16, 12, lane1, [m, o]); return s.reachMapRaw(m, 60).dist[5 + 4 * 16]; };
    check(run1('foes') < 0 && run1('foes', [{ id: 'p', data: { condition: 'Paralyzed' } }]) === 5, `a Medium creature passes a Paralyzed foe in a corridor (${run1('foes', [{ id: 'p', data: { condition: 'Paralyzed' } }])} squares of movement for 4 steps), not a standing one`);
    check(run1('party') === 5 && run1('party', null, 30) === 5, `an ally's square is difficult terrain, for a flyer too (4 steps cost ${run1('party')} and ${run1('party', null, 30)})`);
    const lone = unit('m', 'party', 1, 4, 1, 'Medium'), sl = board(16, 12, lane1, [lone]);
    check(sl.reachMapRaw(lone, 60).dist[5 + 4 * 16] === 4, 'with nobody in the way the same 4 steps cost 4');
    const held = unit('o', 'foes', 3, 4, 1, 'Medium'), mv = unit('m', 'party', 1, 4, 1, 'Medium'), sh = board(16, 12, lane1, [mv, held]);
    const before = sh.reachMap(mv, 60).dist[5 + 4 * 16];
    sh.addBuff(held, mv, { id: 'hp', name: 'Hold Person' }, { duration: 'repeat the save each round', condition: 'Paralyzed' });
    check(before < 0 && sh.reachMap(mv, 60).dist[5 + 4 * 16] === 5, 'a foe becoming Paralyzed opens the corridor at once (the movement maps are not kept stale)');
  }
  // 6. a shove goes straight away from the pusher's body
  for (const [z, n] of BIG) {
    const pusher = unit('p', 'foes', 5, 5, n, z), t = unit('t', 'party', 5 + Math.floor(n / 2), 5 - 1, 1);   // above the middle of its body
    const s = board(20, 16, {}, [pusher, t]); s.events = []; s.record = false;
    s.push(pusher, t, 10);
    check(t.x === 5 + Math.floor(n / 2) && t.y === 2, `a ${z} pusher shoves a creature above its middle straight up (to ${t.x},${t.y})`);
  }
  // 5b. squeezing (docs/ai-v2.md "Squeezing"): the body shrinks in a gap one size smaller, costs double there, rolls change
  {
    const wallAt = (xs, free) => { const c = {}; for (const x of xs) for (let y = 0; y < 12; y++) if (free.indexOf(y) < 0) c[x + ',' + y] = { t: 'wall' }; return c; };
    for (const [z, n] of BIG) {
      const free = []; for (let k = 0; k < n - 1; k++) free.push(5 + k);       // a gap one square narrower than the body
      const b = unit('b', 'foes', 2, 5, n, z), s = board(20, 12, wallAt([9], free), [b]);
      const wide = []; for (let k = 0; k < n; k++) wide.push(5 + k);
      const sw = board(20, 12, wallAt([9], wide), [unit('b2', 'foes', 2, 5, n, z)]);
      const tx = 9 + n + 2, plain = tx - 2, dw = sw.reachMapRaw(sw.units[0], 100).dist[tx + 5 * 20], dn = s.reachMapRaw(b, 100).dist[tx + 5 * 20];
      check(dw === plain && dn > dw, `a ${z} creature crosses a gap ${n - 1} wide (${dn} steps) and one its own width (${dw}) only the first costs extra`);
      const path = s.pathTo(s.reachMapRaw(b, 100), tx, 5);
      s.events = []; s.record = false;
      let small = 0; const seenN = [];
      const mv = s.moveAlongSteps; s.moveAlongSteps = function (u, p, tr) { for (const st of p) { mv.call(this, u, [st], tr); seenN.push(u.n); if (u.sqN) small++; } };
      s.moveAlong(b, path);
      check(small > 0 && seenN.indexOf(n - 1) >= 0 && b.n === n && !b.sqN && b.x === tx, `a ${z} creature is ${n - 1} across while it squeezes (${small} steps) and whole again past the gap (n ${b.n})`);
      s.moveAlongSteps = mv;
      const foe = unit('f', 'party', 9, 5, n, z), s3 = board(20, 12, wallAt([9], free), [unit('b3', 'foes', 2, 5, n, z), foe]);
      check(s3.reachMapRaw(s3.units[0], 100).dist[tx + 5 * 20] < 0, `a ${z} creature cannot squeeze through a gap a hostile creature stands in`);
    }
    // the rolls: Disadvantage on its attacks and Dex saves, Advantage on attacks against it, and none in the open
    {
      const a = unit('a', 'foes', 2, 5, 2, 'Large', { baseAC: 12 }), t = unit('t', 'party', 4, 5, 1, 'Medium', { baseAC: 12 });
      const s = board(12, 12, {}, [a, t]);
      const atk = { id: 'x', name: 'Slam', type: 'atk', actionSlot: 0, toHit: '5', dpr: '1d6', _range: 5, ext: {}, targets: 1 };
      const p0 = s.hitChance(a, t, atk);
      a.sqN = 2; a.n = 1; const pDis = s.hitChance(a, t, atk); a.sqN = 0; a.n = 2;
      t.sqN = 2; const pAdv = s.hitChance(a, t, atk); t.sqN = 0;
      check(pDis < p0 && pAdv > p0 && Math.abs(pDis - p0 * p0) < 1e-9 && Math.abs(pAdv - (1 - (1 - p0) * (1 - p0))) < 1e-9, `squeezing: Disadvantage on its attack rolls (${pDis.toFixed(2)}), Advantage against it (${pAdv.toFixed(2)}), plain ${p0.toFixed(2)}`);
      const seen = []; const d20 = s.d20; s.d20 = function (adv, dis) { seen.push([!!adv, !!dis]); return 10; };
      s.saveRoll(a, 12, t, 'dex'); a.sqN = 2; a.n = 1; s.saveRoll(a, 12, t, 'dex'); s.saveRoll(a, 12, t, 'str'); a.sqN = 0; a.n = 2; s.d20 = d20;
      check(!seen[0][1] && seen[1][1] && !seen[2][1], 'squeezing: Disadvantage on Dexterity saves only');
    }
    // a Medium creature never squeezes, and a move out of the gap by a push makes the body whole again
    const m = unit('m', 'foes', 3, 5, 1), sm = board(20, 12, wallAt([9], [5]), [m]);
    check(sm.squeezeSet(m) === false && !m.sqN && m.n === 1, 'a Medium creature has nothing to squeeze through');
    const bp = unit('bp', 'foes', 8, 5, 2, 'Large'), sp = board(20, 12, wallAt([9], [5]), [bp]);
    sp.squeezeSet(bp);
    check(bp.sqN === 2 && bp.n === 1, 'a Large creature standing in a 1-wide gap is 1 across');
    bp.x = 12; sp.squeezeSet(bp);
    check(!bp.sqN && bp.n === 2, 'carried out of the gap (a push, a teleport) it is whole again');
  }
  // 7. no size change mid-fight: Enlarge/Reduce is a damage buff, the footprint stays
  {
    const fw = JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players.find(p => /Faithwalker/.test(p.name));
    const en = fw && JSON.stringify(fw).match(/"name": ?"Enlarge\/Reduce[^"]*"/);
    check(!!en && !/"size"/.test(JSON.stringify((fw.ext.spellbook.spells || []).find(x => /Enlarge/.test(x.name)) || {})), 'Enlarge/Reduce has no size in its data: footprints do not change mid-fight (docs/ai-v2.md)');
  }
  // 9. War Table: every replay frame puts each token on the engine's own squares, for Large, Huge and Gargantuan creatures
  {
    const wt = fs.readFileSync(path.join(ROOT, 'js/war-table.js'), 'utf8'), m = /FOOT_N = (\{[^}]*\})/.exec(wt);
    const wtFoot = m ? Function('return ' + m[1])() : {};
    const proto = Tac.Sim.prototype, ev = proto.ev;
    let frames = 0, wrong = 0;
    for (const [z, n] of BIG) for (const layout of [null, walled]) {
      const live = [];
      proto.ev = function (kind, text, data) { ev.call(this, kind, text, data); if (this.record) live.push(this.units.map(u => [u.uid, u.x, u.y, u.n || 1])); };
      const mon = { id: 'bz', name: z + ' Brute', type: 'dragon', cr: '8', count: 2, hp: 120, AC: 15, saveBonus: 3, mode: 'custom', ext: { size: z },
        actions: [{ id: 'bz1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '3d8+5', toHit: 8, target: 'enemy with least HP', ext: { range: 10 } }] };
      let res;
      try { res = Tac.runDay({ players: JSON.parse(JSON.stringify(day.players)), encounters: [{ monsters: [mon] }] }, { seed: 41, record: true, layouts: layout ? { 0: layout } : undefined }); } finally { proto.ev = ev; }
      const r = res[0], foot = {}; for (const u of r.units) foot[u.uid] = wtFoot[u.size] || 1;
      let cur = {};
      r.events.forEach((e, i) => {
        cur = Object.assign({}, cur); for (const k in e.state) cur[k] = Object.assign({}, cur[k] || {}, e.state[k]);
        if (!live[i]) return;
        frames++;
        for (const [uid, x, y, un] of live[i]) { const f = cur[uid]; if (f && (f.x !== x || f.y !== y || foot[uid] !== un)) wrong++; }
      });
    }
    check(frames > 300 && wrong === 0, `War Table: tokens cover the engine's squares at every replay frame with Large, Huge and Gargantuan creatures (${frames} frames, ${wrong} wrong)`);
  }
}

section('Damage types and control spells');
{
  const mods = { dmgMods: { resist: ['fire', 'nonmagical slashing'], immune: ['poison'], vulnerable: ['radiant'] } };
  const A = (type, spell, mix) => ({ _spell: spell ? { level: 1 } : null, ext: { damageType: type, damageMix: mix } });
  check(Tac.damageMultFor(A('fire'), mods) === 0.5 && Tac.damageMultFor(A('poison'), mods) === 0 && Tac.damageMultFor(A('radiant'), mods) === 2, 'resistance halves, immunity stops, vulnerability doubles');
  check(Tac.damageMultFor(A('slashing'), mods) === 0.5 && Tac.damageMultFor(A('slashing', true), mods) === 1, 'resistance to nonmagical slashing doesn\'t cover a spell');
  check(Tac.damageMultFor(A('fire/radiant/poison'), mods) === 2, 'a chosen-type attack picks the best type');
  check(Math.abs(Tac.damageMultFor(A('slashing + fire', false, [['slashing', 10], ['fire', 10]]), mods) - 0.5) < 1e-9 && Math.abs(Tac.damageMultFor(A('cold + poison', false, [['cold', 3], ['poison', 1]]), mods) - 0.75) < 1e-9, 'mixed damage counts each part by its share');
  const day = fixture('bandit-day.json');
  // Entangle: not on the opener's bandits (fodder); on the Sand-Pit Worms it is fine, since the restrained worm is hit with advantage
  // (counted once a cast since docs/ai-v2.md "Scan findings 7, 9 and 10": it takes fewer hits that way, 53 → 47 a day over 200 days)
  let ent = 0, fights = 0, fog = 0, entLater = 0;
  for (let i = 0; i < 12; i++) Tac.runDay(JSON.parse(JSON.stringify(day)), { seed: 500 + i, record: true }).forEach((r, k) => {
    fights++;
    for (const e of r.events) { if (e.kind === 'aoe' && /Entangle/.test(e.text)) { if (k) entLater++; else ent++; } if (e.kind === 'zone' && /Fog/.test(e.text)) fog++; }
  });
  check(ent / 12 < 0.4, `Entangle is not spent on the bandit opener (${ent} casts in 12 openers; ${entLater} on the worms)`);
  check(fog === 0, `Fog Cloud isn't an opener when the party is winning (${fog} casts)`);
  // the rule itself, set up by hand (the AI rarely picks the spell): a creature under Hideous Laughter repeats the save, with advantage, each time it is hurt
  {
    const hs = new Tac.Sim({ seed: 7, record: true }), hp = Tac.expandTeam(day.players, 'party', true)[0], ho = Tac.expandTeam(day.encounters[0].monsters, 'foes', false)[0];
    hs.units = [hp, ho]; hs._last = {}; hs.byId = {}; hs.units.forEach(u => { hs.byId[u.uid] = u; });
    ho.buffs.push({ id: 'hl', name: "Tasha's Hideous Laughter", src: hp.uid, dc: 1, saveAbility: 'wis', saveOnDamage: 'adv', data: {} });
    hs.damage(hp, ho, 3, { attack: true });
    check(ho.buffs.length === 0 && hs.events.some(e => /hurt out of/.test(e.text)), `Hideous Laughter breaks when the target is hurt and passes the repeated save (${ho.buffs.length} buffs left)`);
  }
}

section('Statblock parser (no AI)');
{
  const dir = path.join(__dirname, 'statblocks');
  const parsed = {};
  {
    // text with nothing of a statblock in it is refused with a reason; a thin but real one (a name, AC and HP) still comes through with notes
    const junk = Parser.parse('this is not a statblock at all'), prose = Parser.parse('Hello\nworld, how are you today?\nThis is a paragraph about a tavern.');
    check(!junk.monsters.length && junk.skipped.length === 1 && /doesn't look like a statblock/.test(junk.skipped[0]), 'junk text is skipped with a reason, not turned into an AC 10 / 10 HP creature: ' + junk.skipped[0]);
    check(!prose.monsters.length && prose.skipped.length === 1, 'a paragraph of prose is skipped too');
    const thin = Parser.parse('Goblin\nAC 15\nHP 7');
    check(thin.monsters.length === 1 && thin.monsters[0].AC === 15 && thin.monsters[0].hp === 7 && thin.monsters[0]._notes.some(n => /No usable actions/.test(n)), 'a name with AC and HP is still read, with a note that it has no actions');
  }
  for (const f of fs.readdirSync(dir)) {
    const r = Parser.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    check(r.monsters.length === 1 && !r.skipped.length, `${f}: expected one creature, got ${r.monsters.length} (${r.skipped.join('; ')})`);
    const m = r.monsters[0];
    if (!m) continue;
    parsed[f] = m;
    check(m.hp > 0 && m.AC > 0 && (m.actions.length || (m.ext.spellbook && m.ext.spellbook.spells.length)), `${f}: missing HP, AC or actions`);
    check(['str', 'dex', 'con', 'int', 'wis', 'cha'].every(k => typeof m.ext.saves[k] === 'number'), `${f}: missing saves`);
  }
  const act = (f, re) => (parsed[f] && parsed[f].actions || []).find(a => re.test(a.name));
  const expect = (cond, msg) => check(!!cond, msg);
  expect(parsed['goblin-2014.txt'].AC === 15 && parsed['goblin-2014.txt'].hp === 7 && act('goblin-2014.txt', /Scimitar/).toHit === 4, 'goblin stats');
  expect(act('goblin-2014.txt', /Hide/) && parsed['goblin-2014.txt'].ext.bonusDisengage, 'goblin Nimble Escape');
  const breath = act('adult-red-dragon-2014.txt', /Fire Breath/);
  expect(breath && breath.toHit === 21 && breath.dpr === '18d6' && breath.halfOnSave && breath.freq.cooldownRounds === 3 && breath.ext.area.shape === 'cone', 'red dragon breath');
  expect(act('adult-red-dragon-2014.txt', /Multiattack/).targets === 3 && act('adult-red-dragon-2014.txt', /Frightful/).actionSlot === -3, 'red dragon multiattack + Frightful Presence');
  expect(act('adult-red-dragon-2014.txt', /Tail Attack/).actionSlot === 2, 'red dragon legendary tail');
  expect(act('troll-2014.txt', /Multiattack/).targets === 3 && act('troll-2014.txt', /Regeneration/).amount === '10', 'troll');
  expect(act('owlbear-2024.txt', /Multiattack/).targets === 2 && act('owlbear-2024.txt', /Multiattack/).toHit === 7, 'owlbear (2024 format)');
  expect(act('giant-frog-2014.txt', /Swallow/).ext.swallow && act('giant-frog-2014.txt', /^Bite/).ext.grapple.escapeDC === 11, 'giant frog grapple + swallow');
  expect(parsed['mage-2014.txt'].ext.spellbook.slots.join() === '4,3,3,3,1,0,0,0,0' && parsed['mage-2014.txt'].ext.spellbook.spells.some(s => s.name === 'Fireball'), 'mage spellbook');
  expect(act('dragon-legendary-2024.txt', /Lightning Breath/).ext.area.shape === 'line', 'blue dragon line breath (2024)');
  expect(parsed['homebrewery-md.txt'].AC === 14 && act('homebrewery-md.txt', /Multiattack \(2 Longsword\)/), 'Homebrewery markdown');
  expect(parsed['ogre-ddb.txt'].hp === 59 && act('ogre-ddb.txt', /Greatclub/).toHit === 6, 'D&D Beyond layout');
  expect(act('bandit-captain-2014.txt', /Parry/).buff.ac === 2, 'bandit captain parry');
  const os = parsed['osric-homebrew.txt'];
  expect(os && os.name === 'Osric Aldermarch' && os.ext.legendaryResistance === 3 && os.ext.legendaryActions === 3, 'Osric: name, legendary resistance and actions');
  expect(act('osric-homebrew.txt', /Bought Off/).type === 'debuff' && act('osric-homebrew.txt', /Bought Off/).ext.selfOnly, 'Osric: Bought Off reaction');
  expect(act('osric-homebrew.txt', /Gilded Weight/).ext.legendaryCost === 2 && act('osric-homebrew.txt', /Gilded Weight/).ext.onHit.noReactions, 'Osric: Gilded Weight');
  const dv = parsed['dorian-homebrew.txt'];
  expect(act('dorian-homebrew.txt', /2 Blowpipe/) && act('dorian-homebrew.txt', /2 Molten Gather/).ext.onHit.slow === 10, 'Dorian: "any combination" multiattack gives a melee and a ranged routine, with the slow');
  expect(act('dorian-homebrew.txt', /Grasping Want/).targets === 2 && act('dorian-homebrew.txt', /Grasping Want/).ext.loseAction && act('dorian-homebrew.txt', /Grasping Want/).ext.pairWithin === 5, 'Dorian: Grasping Want costs two creatures their action');
  expect(act('dorian-homebrew.txt', /Molten Screen/).buff.ac === 2 && act('dorian-homebrew.txt', /Careful Distance/).ext.stepAway === 10, 'Dorian: Molten Screen (+2 AC) and Careful Distance (step 10 ft) reactions');
  expect(!dv._notes.some(n => /left out|nothing the simulator/.test(n)), 'Dorian: nothing left out');
  const hb = parsed['homebrewery-md.txt'], rd = parsed['adult-red-dragon-2014.txt'];
  expect(hb.ext.resist.includes('necrotic') && hb.ext.resist.includes('nonmagical slashing') && hb.ext.immune.includes('poison') && hb.ext.condImmune.includes('Poisoned'), 'resistances, immunities and condition immunities are read as lists');
  expect(rd.ext.immune.includes('fire') && act('adult-red-dragon-2014.txt', /Fire Breath/).ext.damageType === 'fire' && /piercing \+ fire \+ slashing/.test(act('adult-red-dragon-2014.txt', /Multiattack/).ext.damageType), 'damage types on attacks, breath weapons and mixed multiattacks');
  expect(parsed['wolf-2014.txt'].ext.packTactics && !act('wolf-2014.txt', /Pack Tactics/), 'wolf Pack Tactics is a trait, not an action');
  expect(os.actions.filter(a => a.actionSlot === 3).length === 3 && act('osric-homebrew.txt', /Ruinous/).ext.zone.difficult, 'Osric: lair actions and difficult terrain');
  { // unnamed lair effects, the 2014 list (docs/ai-v2.md "Unnamed lair effects")
    const ty = parsed['long-homebrew-boss.txt'], lair = ty.actions.filter(a => a.actionSlot === 3), mg = lair[0];
    expect(lair.length === 1 && mg.name === 'Magma Erupts' && mg.useSaves && mg.toHit === 15 && mg.ext.saveAbility === 'dex' && !mg.halfOnSave && mg.ext.range === 120 && mg.ext.area.shape === 'sphere' && mg.ext.area.size === 10 && mg.dpr === '6d6'
      && !ty._notes.some(n => /Lair actions found but none/.test(n)), 'the Ember Tyrant\'s unnamed lair effect: a 10-ft sphere on a point within 120 ft, DC 15 Dex, 6d6 fire, nothing on a success');
    const base = 'Lair Test\nLarge Dragon, Unaligned\nAC 15\nHP 60 (8d8 + 24)\nSpeed 30 ft.\nCR 4 (XP 1,100; PB +2)\nActions\nBite. Melee Attack Roll: +6, reach 10 ft. Hit: 12 (2d8 + 3) Piercing damage.\nLair Actions\n' +
      'On initiative count 20 (losing initiative ties), the dragon takes a lair action to cause one of the following effects; the dragon can\'t use the same effect two rounds in a row:\n';
    const lt = Parser.parse(base + '• A tremor shakes the lair. Each creature on the ground within 60 feet of the dragon must succeed on a DC 15 Dexterity saving throw\nor be knocked prone.\n' +
      '• Volcanic gases form a cloud in a 20-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature in it must succeed on a DC 13 Constitution saving throw or be poisoned until the end of its next turn.\n').monsters[0];
    const la = lt.actions.filter(a => a.actionSlot === 3);
    expect(la.length === 2 && la[0].name === 'A Tremor Shakes' && la[1].name === 'Volcanic Gases' && la.every(a => a.ext.noRepeat) && la[1].ext.saveAbility === 'con' && /prone/i.test(JSON.stringify(la[0])),
      `bulleted unnamed lair effects, one wrapped over two lines, each its own lair action and none twice in a row (${la.map(a => a.name).join(', ')})`);
  }
  const el = parsed['elparin-homebrew.txt'];
  expect(el.name === 'Elparin, the Attendant Athacus' && el.ext.noOpportunityAttacks, 'Elparin: name casing, no opportunity attacks');
  expect(act('elparin-homebrew.txt', /^Legislative Revision/).targets === 2 && act('elparin-homebrew.txt', /^Legislative Revision/).riderEffect.buff.ac === -3, 'Elparin: a named routine of two Statutory Editing strikes, each lowering AC by 3 on a failed save');
  expect(act('elparin-homebrew.txt', /Procedural Nullification/).ext.cancelAction && act('elparin-homebrew.txt', /Cite Precedent/).ext.onHit.noReactions && act('elparin-homebrew.txt', /Cite Precedent/).ext.saveAbility === 'int', 'Elparin: cancelling reaction; an ability check read as a save');
  expect(!el.actions.some(a => /Majd|Suspension/.test(a.name)) && !el._notes.some(n => /Suspension of/.test(n)), 'Elparin: triggered traits aren\'t auras; an action\'s bulleted options stay with it');
  {
    const kn = Parser.parse('Aldric the Bold\nMedium Humanoid (Human), Neutral\nAC 18\nHP 90 (12d8 + 36)\nSpeed 30 ft.\nCR 5 (XP 1,800; PB +3)\nActions\nLongsword. Melee Attack Roll: +7, reach 5 ft. Hit: 9 (1d8 + 5) Slashing damage.\nBonus Actions\nSecond Wind (2/Day). Aldric regains 10 (1d10 + 5) Hit Points.').monsters[0];
    const sw = kn && kn.actions.find(a => /Second Wind/.test(a.name));
    expect(sw && sw.target === 'self' && sw.type === 'heal', 'healing that names the creature ("Aldric regains…") heals itself');
  }
  {
    // a battle master-style foe: a shared die pool, Indomitable, save advantage, Action Surge, timed self-buff, Riposte, Brace, spellbreaking
    const bm = Parser.parse(['Duelist Captain', 'Medium Humanoid (Human), Neutral', 'AC 18', 'HP 120 (16d8 + 48)', 'Speed 30 ft.', 'CR 8 (XP 3,900; PB +3)',
      'Traits', 'Indomitable (2/Day). If the captain fails a saving throw, it can reroll it with a +10 bonus, and it must use the new roll.',
      'Steel Will. The captain has Advantage on saving throws to avoid or end the Stunned or Paralyzed condition.',
      'Superiority Dice (5/Day). The captain can expend one of these d8s to fuel a maneuver. It regains one when it rolls Initiative with none left.',
      'Actions', 'Multiattack. The captain makes two Longsword attacks.',
      'Longsword. Melee Attack Roll: +7, reach 5 ft. Hit: 9 (1d8 + 5) Slashing damage.',
      'Trip Attack (Superiority Die). Melee Attack Roll: +7, reach 5 ft. Hit: 13 (1d8 + 5 + 1d8) Slashing damage. The target must succeed on a DC 15 Strength saving throw or have the Prone condition.',
      'Action Surge (1/Day). The captain takes one additional action on this turn, and for the next minute its weapon attacks deal an extra 3 (1d6) damage.',
      'Bonus Actions', 'Battle Fury (1/Day). For 1 minute, the captain\'s Speed increases by 10 feet and its attacks deal an extra 4 (1d8) Slashing damage.',
      'Reactions', 'Riposte (Superiority Die). Trigger: A creature misses the captain with a melee attack roll. Response: The captain makes one melee attack against it, adding 4 (1d8) to the damage on a hit.',
      'Brace. Trigger: A creature moves into the captain\'s reach. Response: The captain makes one melee attack against it.',
      'Spellguard. Trigger: A creature casts a spell within 5 feet of the captain. Response: The captain makes one weapon attack against the spell; a damaging spell deals less damage, any other spell\'s DC drops by 2.'].join('\n')).monsters[0];
    const ba = re => bm.actions.find(a => re.test(a.name));
    expect(bm.ext.resources && bm.ext.resources['Superiority Dice'].uses === 5 && bm.ext.resources['Superiority Dice'].regainOnInit === 1, 'a shared die pool, refilled by one on Initiative');
    expect(bm.ext.indomitable && bm.ext.indomitable.uses === 2 && bm.ext.indomitable.bonus === 10 && bm.ext.saveAdvVs.join() === 'Stunned,Paralyzed', 'Indomitable and Advantage against named conditions');
    expect(ba(/with Trip Attack/) && ba(/with Trip Attack/).ext.resource === 'Superiority Dice' && ba(/^Riposte/).ext.riposte.bonus === '1d8' && ba(/^Riposte/).ext.resource, 'maneuvers spend from the pool, one swing of the routine at a time');
    {
      const g = Parser.parse('Vor\nMedium Humanoid, Neutral\nAC 15\nHP 60 (8d8 + 24)\nSpeed 30 ft.\nCR 4 (XP 1,100; PB +2)\nActions\nBlood Grasp (Recharge 5–6). Strength Saving Throw: DC 14, each enemy in a 20-foot Cube originating from Vor. Failure: 13 (3d8) Necrotic damage. Success: Half damage.').monsters[0].actions.find(a => /Grasp/.test(a.name));
      expect(g && g.ext.area.shape === 'emanation' && g.ext.area.square && g.ext.area.size === 10, 'a cube originating from the creature is a square around it');
    }
    expect(ba(/Action Surge/).ext.extraAction && ba(/Battle Fury/).buff.damage === '1d8' && ba(/Battle Fury/).ext.speedBonus === 10 && ba(/^Brace/).ext.brace && ba(/Spellguard/).ext.spellbreaker, 'Action Surge, a timed self-buff, Brace and a spell-blunting reaction');
    const mon = JSON.parse(JSON.stringify(bm)); mon.id = 'bm'; mon.mode = 'custom'; mon.actions.forEach((a, i) => { a.id = 'bm' + i; });
    const seen = {};
    for (let i = 0; i < 6; i++) for (const r of Tac.runDay({ players: fixture('worms-day.json').players, encounters: [{ monsters: [mon] }] }, { seed: 70 + i, record: true }))
      for (const e of r.events) for (const [k, re] of [['surge', /uses Action Surge/], ['riposte', /ripostes/], ['trip', /with Trip Attack/], ['indom', /uses Indomitable/]]) if (re.test(e.text)) seen[k] = 1;
    check(seen.surge && seen.riposte && seen.trip, `the duelist surges, ripostes and trips on the War Table (${Object.keys(seen).join(', ')})`);
  }
  // every parsed creature can fight in both simulators
  const party = fixture('worms-day.json').players;
  let tacErr = 0;
  for (const [f, m] of Object.entries(parsed)) {
    const mon = JSON.parse(JSON.stringify(m)); mon.id = f; mon.mode = 'custom';
    (mon.actions || []).forEach((a, i) => { a.id = f + i; });
    if (mon.ext.spellbook) mon.ext.spellbook.spells.forEach((s, i) => { s.id = f + 's' + i; });
    const day = { players: party, encounters: [{ monsters: [mon] }] };
    try { for (let i = 0; i < 5; i++) Tac.runDay(JSON.parse(JSON.stringify(day)), { seed: 7 + i }); } catch (e) { tacErr++; console.log('  War Table error on', f, e.message); }
  }
  check(tacErr === 0, `${tacErr} parsed creatures broke the War Table`);
  {
    const mon = JSON.parse(JSON.stringify(el)); mon.id = 'elp'; mon.mode = 'custom'; mon.actions.forEach((a, i) => { a.id = 'elp' + i; });
    let cancels = 0, elOA = 0;
    for (let i = 0; i < 4; i++) for (const r of Tac.runDay({ players: party, encounters: [{ monsters: [mon] }] }, { seed: 40 + i, record: true }))
      for (const e of r.events) { if (/is cancelled/.test(e.text)) cancels++; if (e.kind === 'oa' && e.uid && e.uid.indexOf('elp') >= 0) elOA++; }
    check(cancels > 0 && elOA === 0, `Elparin voids attacks aimed at him (${cancels}) and never takes opportunity attacks (${elOA})`);
  }
  {
    // Malenia: a long mythic/legendary 2014-style block; the same text on one line must give the same creature
    const M = parsed['malenia.txt'], F = parsed['malenia-flat.txt'];
    expect(M.AC === 22 && M.hp === 287 && M.cr === '25' && M.type === 'humanoid' && M.name === 'Malenia, Blade of Miquella', 'Malenia: name, type, AC 22, HP 287, CR 25');
    expect(M.ext.saves.dex === 16 && M.ext.saves.con === 15 && M.ext.saves.wis === 12, 'Malenia: saves');
    expect(['necrotic', 'poison'].every(x => M.ext.resist.includes(x)) && M.ext.resist.includes('nonmagical slashing') && ['Charmed', 'Exhaustion', 'Frightened', 'Poisoned'].every(x => M.ext.condImmune.includes(x)), 'Malenia: resistances and condition immunities');
    expect(M.ext.legendaryResistance === 3 && M.ext.legendaryActions === 3, 'Malenia: Legendary Resistance 3, 3 legendary actions');
    const mm = act('malenia.txt', /^Multiattack/), ls = act('malenia.txt', /^Longsword/);
    expect(mm && mm.targets === 3 && ls && ls.toHit === 16 && ls.ext.damageMix.some(d => d[0] === 'slashing' && d[1] === 12) && ls.ext.damageMix.some(d => d[0] === 'force' && d[1] === 7), 'Malenia: Multiattack x3, Longsword +16 (12 slashing + 7 force)');
    const wd = act('malenia.txt', /Waterfowl/);
    expect(wd && wd.freq.reset === 'recharge' && wd.toHit === 24 && wd.ext.saveAbility === 'dex' && wd.targets === 6 && wd.ext.area.size === 10 && wd.ext.areaCount === 3, 'Malenia: Waterfowl Dance (recharge, DC 24 Dex, areas, 10 ft)');
    expect(act('malenia.txt', /Parry/).actionSlot === 4, 'Malenia: Parry is a reaction');
    const leg = M.actions.filter(a => a.actionSlot === 2);
    expect(leg.some(a => a.name === 'Longsword') && leg.some(a => a.name === 'Scarlet Aeonia' && a.ext.legendaryCost === 3), 'Malenia: legendary Longsword and Scarlet Aeonia (cost 3)');
    expect(M.actions.filter(a => a.name === 'Scarlet Aeonia').length === 1, 'Malenia: Scarlet Aeonia once');
    expect(JSON.stringify(F) === JSON.stringify(M) || JSON.stringify(F.actions) === JSON.stringify(M.actions) && F.AC === 22 && F.hp === 287 && F.cr === '25' && F.name === M.name, 'Malenia: the one-line paste parses like the normal one');
    expect(JSON.stringify(F.actions) === JSON.stringify(M.actions) && JSON.stringify(F.ext) === JSON.stringify(M.ext), 'Malenia: flat paste gives identical actions and ext');
    // a one-line paste with spaces between the parts reads the same
    const spaced = Parser.parse(fs.readFileSync(path.join(dir, 'malenia.txt'), 'utf8').split('\n').join(' ')).monsters[0];
    expect(spaced && spaced.AC === 22 && JSON.stringify(spaced.actions) === JSON.stringify(M.actions), 'Malenia: one line with spaces reads the same');
    // mixed mangled pastes: some breaks kept, some lost with no space (labels stuck to the word before)
    const raw = fs.readFileSync(path.join(dir, 'malenia.txt'), 'utf8').replace(/\r/g, '');
    const same = (txt, what) => {
      const r = Parser.parse(txt).monsters;
      expect(r.length === 1 && r[0].AC === 22 && r[0].hp === 287 && r[0].cr === '25' && r[0].ext.legendaryResistance === 3 && r[0].ext.legendaryActions === 3 && r[0].actions.length === M.actions.length &&
        JSON.stringify(r[0].actions) === JSON.stringify(M.actions) && JSON.stringify(r[0].ext) === JSON.stringify(M.ext) && r[0].name === M.name && r[0].type === 'humanoid', `Malenia: ${what} reads like the normal one`);
    };
    same(fs.readFileSync(path.join(dir, 'malenia-mangled.txt'), 'utf8'), 'the browser-mangled paste (labels stuck, one 2,800-character line)');
    same(raw.split('\n').join(' '), 'U+2028 line separators');
    same(raw.split('\n').join(' '), 'U+2029 paragraph separators');
    same(raw.replace(/ /g, ' '), 'non-breaking spaces');
    same(raw.replace(/\n/g, '\n\n'), 'double newlines');
    same(raw.replace(/\n/g, '\r\n'), 'CRLF line breaks');
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      let x = seed * 7919; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
      const ls = raw.split('\n'); let o = ls[0];
      for (let i = 1; i < ls.length; i++) o += (rnd() < 0.4 && !/^(?:[A-Z ]{6,})$/.test(ls[i]) && !/^(?:[A-Z ]{6,})$/.test(ls[i - 1]) ? '' : '\n') + ls[i];
      same(o, `random lines joined with no space (seed ${seed})`);
    }
    // name and "Size type, alignment" on one line; a name that holds a size word stays a name
    const t1 = Parser.parse(raw.replace('MALENIA, BLADE OF MIQUELLA\nMedium', 'MALENIA, BLADE OF MIQUELLA Medium')).monsters[0];
    expect(t1.name === 'Malenia, Blade of Miquella' && t1.type === 'humanoid' && t1.ext.size === 'Medium', `title on one line: name "${t1.name}", type ${t1.type}`);
    const t2 = Parser.parse('Tiny Dragon Hatchling\nTiny dragon, unaligned\nArmor Class 14\nHit Points 10 (3d4 + 3)\nSpeed 30 ft.\nSTR 6 (-2) DEX 12 (+1) CON 12 (+1) INT 8 (-1) WIS 10 (+0) CHA 8 (-1)\nChallenge 1/4 (50 XP)\nActions\nBite. Melee Weapon Attack: +3 to hit, reach 5 ft., one target. Hit: 4 (1d4+2) piercing damage.').monsters[0];
    expect(t2.name === 'Tiny Dragon Hatchling' && t2.type === 'dragon', `a name with a size word stays whole: "${t2.name}" (${t2.type})`);
    const t3 = Parser.parse('Tiny Dragon Hatchling Tiny dragon, unaligned\nArmor Class 14\nHit Points 10 (3d4 + 3)\nSpeed 30 ft.\nChallenge 1/4 (50 XP)\nActions\nBite. Melee Weapon Attack: +3 to hit, reach 5 ft., one target. Hit: 4 (1d4+2) piercing damage.').monsters[0];
    expect(t3.name === 'Tiny Dragon Hatchling' && t3.type === 'dragon', `size word in the name, on one line with the type: "${t3.name}" (${t3.type})`);
    const t4 = Parser.parse('Bandit\nMedium or Small Humanoid, Neutral\nAC 12 Initiative +1 (11)\nHP 11 (2d8 + 2)\nSpeed 30 ft.\nCR 1/8 (XP 25)\nActions\nScimitar. Melee Attack Roll: +3, reach 5 ft. Hit: 4 (1d6 + 1) Slashing damage.').monsters[0];
    expect(t4.name === 'Bandit' && t4.type === 'humanoid', 'a "Medium or Small" meta line is not read as a name');
  }
  console.log(`  ${Object.keys(parsed).length} statblocks parsed`);
}

section('Fanmade statblocks: loose layout and wording (docs/ai-v2.md "Fanmade statblocks")');
{
  // small made-up creatures, each written the way hand-made statblocks on wikis, forums and homebrew sites are
  const one = s => Parser.parse(s).monsters[0], act = (m, re) => m.actions.find(a => re.test(a.name)) || { ext: {} };
  const beast = (body, traits = '') => one(`Marsh Lurker\nMedium beast, unaligned\nArmor Class 13\nHit Points 45 (6d8 + 18)\nSpeed 30 ft.\nSTR 16 (+3) DEX 12 (+1) CON 16 (+3) INT 3 (-4) WIS 10 (+0) CHA 5 (-3)\nChallenge 3 (700 XP)\n${traits}\nActions\n${body}`);
  const md = one('> ## Marsh Lurker\n>*Medium beast, unaligned*\n> ___\n> - **Armor Class** 13\n> - **Hit Points** 45 (6d8 + 18)\n> - **Speed** 30 ft.\n>|STR|DEX|CON|INT|WIS|CHA|\n>|:---:|:---:|:---:|:---:|:---:|:---:|\n>|16 (+3)|12 (+1)|16 (+3)|3 (-4)|10 (+0)|5 (-3)|\n> ___\n> - **Challenge** 3 (700 XP)\n> ___\n> ### Actions\n> ***Bite.*** *Melee Weapon Attack:* +5 to hit, reach 5 ft., one target. *Hit:* 10 (2d6 + 3) piercing damage.');
  check(md.name === 'Marsh Lurker' && md.AC === 13 && md.hp === 45 && md.ext.saves.str === 3 && act(md, /^Bite$/).dpr === '2d6 + 3', `homebrew-site markdown reads like plain text (${md.name}, AC ${md.AC}, ${md.hp} hp, ${act(md, /Bite/).dpr})`);
  const bite = s => act(beast('Bite. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: ' + s), /Bite/);
  const b1 = bite('5 (1d6 + 2) piercing damage, and the target must make a DC 12 Constitution saving throw, taking 10 (3d6) poison damage on a failed save, or half as much damage on a successful one.');
  check(b1.dpr === '1d6 + 2 + 7.5', `damage behind a save on a hit is counted once, at the rate it lands (${b1.dpr})`);
  const b2 = bite('The target must succeed on a DC 14 Dexterity saving throw or take 20 (3d10 + 4) bludgeoning damage.');
  check(b2.dpr === '11', `a hit that does nothing without the save has only that damage (${b2.dpr})`);
  const b3 = bite('5 (1d6 + 2) bludgeoning and the target must make a DC 12 Wisdom saving throw, taking 10 (3d6) psychic damage on a failed save.');
  check(b3.dpr === '1d6 + 2 + 5.5', `"5 (1d6 + 2) bludgeoning and the target …" keeps the hit's own damage (${b3.dpr})`);
  const kn = beast('Dagger +2 (Magical Weapon). Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 6 (1d4 + 4) piercing damage.\n+1 Longsword. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d8 + 4) slashing damage.');
  check(act(kn, /Dagger/).toHit === 7 && act(kn, /Longsword/).toHit === 6, `weapons named with their bonus are attacks (${kn.actions.map(a => a.name).join(', ')})`);
  const sv = act(beast('Spine Volley (Recharge 5-6). Each creature in a 15 ft cone makes a DC 13 DEX save, taking 14 (4d6) piercing damage on a failed save, or half as much on a success.'), /Spine/);
  check(sv.useSaves && sv.toHit === 13 && sv.ext.saveAbility === 'dex' && sv.halfOnSave && sv.ext.area && sv.ext.area.shape === 'cone', '"makes a DC 13 DEX save" in "a 15 ft cone" is a save against an area');
}

section('Legendary moves and "X or Y" attacks (docs/ai-v2.md "Rules backlog", 4)');
{
  const { R2 } = require('./lib-builders.js');
  const leg = m => m.actions.filter(a => a.actionSlot === 2);
  const tar = leg(R2.srd('Tarrasque')).filter(a => /^Onslaught/.test(a.name));
  check(tar.length === 2 && tar.every(a => a.ext.legMove === 30 && a.type === 'atk') && /Claw/.test(tar[0].name) && /Tail/.test(tar[1].name) && tar[1].dpr === '3d8 + 10' && tar[1].ext.range === 30,
    `Tarrasque's Onslaught ("one Claw or Tail attack") is two legendary options, each with its 30-ft move (${tar.map(a => a.name + ' ' + a.dpr).join(', ')})`);
  const ml = leg(R2.srd('Mummy Lord')).filter(a => /^Necrotic Strike/.test(a.name));
  check(ml.length === 2, `Mummy Lord's Necrotic Strike ("one Rotting Fist or Channel Negative Energy attack") is read (${ml.map(a => a.name).join(', ')})`);
  const os = R2.file('osric-homebrew.txt'), w = leg(os).find(a => a.name === 'Withdraw');
  check(w && w.ext.teleport === 30 && w.ext.jump && w.ext.legWalk && !os._notes.some(n => /Withdraw" is movement only/.test(n)),
    'a legendary "moves up to 30 feet without provoking opportunity attacks" is a legendary move (the hop\'s shape), not dropped');
  const txt = name => `${name}\nMedium Undead, Lawful Evil\nAC 16\nHP 144 (17d8 + 68)\nSpeed 30 ft., Fly 60 ft.\nSTR 18 (+4) DEX 18 (+4) CON 18 (+4) INT 17 (+3) WIS 15 (+2) CHA 18 (+4)\nChallenge 13 (10,000 XP)\nActions\nClaw. Melee Weapon Attack: +9 to hit, reach 5 ft., one target. Hit: 8 (1d8 + 4) slashing damage.\nLegendary Actions\nThe ${name.toLowerCase()} can take 3 legendary actions.\nMove. The ${name.toLowerCase()} moves up to its speed without provoking opportunity attacks.\nSoar. The ${name.toLowerCase()} flies up to half its flying speed without provoking opportunity attacks.\nStride. The ${name.toLowerCase()} moves up to half its speed.`;
  const v = Parser.parse(txt('Vampire')).monsters[0], vl = leg(v);
  const mv = vl.find(a => a.name === 'Move'), so = vl.find(a => a.name === 'Soar');
  check(mv && mv.ext.teleport === 30 && so && so.ext.teleport === 30, `2014 "Move" (its speed, 30 ft) and "Soar" (half its fly speed, 30 ft) are legendary moves (${mv && mv.ext.teleport}, ${so && so.ext.teleport})`);
  const st = vl.find(a => a.name === 'Stride');
  check(st && st.ext.walk && st.ext.teleport === 15 && !st.ext.jump && !v._notes.some(n => /"Stride" is movement only/.test(n)),
    `a legendary walk that provokes ("moves up to half its speed") is read as a walk (ext.walk, ${st && st.ext.teleport} ft; docs/ai-v2.md "Rules backlog, group 2", 2)`);
}
} // part parser
