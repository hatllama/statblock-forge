/* Area templates, terrain, flying (part core). */
'use strict';
const { Tac, check, section, part } = require('./harness.js');
const { cells } = require('./lib-rules.js');

if (part('core')) {
section('Area templates');
{
  const cells = (shape, size, tx, ty, placed) => Tac.areaCells({ shape, size, explicit: true, placed: !!placed, width: 5 }, 20, 20, tx, ty, 41, 41);
  const sph = cells('sphere', 20, 30, 20), cone = cells('cone', 30, 26, 20), line = cells('line', 40, 28, 20), em = cells('emanation', 10, 20, 20);
  check(sph.length === 61 && !sph.some(([x, y]) => x === 26 && y === 24), `sphere r20 is round (${sph.length} squares)`);
  check(cone.length === 24 && cone.every(([x]) => x > 20), `30-ft cone is a triangle in front (${cone.length} squares)`);
  const dline = cells('line', 30, 27, 26), dcone = cells('cone', 30, 26, 14);
  check(dline.length === 6 && dline.every(([x, y]) => x - 20 === y - 20 && x > 20), 'a diagonal line is a straight diagonal of squares');
  check(dcone.length === 23 && dcone.every(([x, y]) => dcone.some(([p, q]) => p - 20 === 20 - y && 20 - q === x - 20)), `a diagonal cone is symmetric about its diagonal (${dcone.length} squares)`);
  check(cells('line', 30, 26, 22).every(([, y]) => y === 20), 'a line aimed slightly off a row snaps to the row');
  check(line.length === 8 && line.every(([, y]) => y === 20), `40-ft line is 1 square wide (${line.length})`);
  check(em.length === 20 && !em.some(([x, y]) => x === 20 && y === 20), 'emanation spares its source');
  let bad = 0;
  for (const c of [['sphere', 20], ['cone', 15], ['line', 60], ['cube', 15], ['emanation', 10]]) for (let k = 0; k < 30; k++) {
    const tx = (k * 7) % 41, ty = (k * 13) % 41, set = new Set(cells(c[0], c[1], tx, ty).map(String));
    for (let y = 0; y < 41; y++) for (let x = 0; x < 41; x++) if (set.has(x + ',' + y) !== Tac.inArea({ shape: c[0], size: c[1], explicit: true, width: 5 }, 20, 20, tx, ty, x, y)) bad++;
  }
  check(bad === 0, `inArea agrees with areaCells (${bad} mismatches)`);
}

section('Terrain: fog, cover and climbing');
{
  const sim = new Tac.Sim({ width: 12, height: 6 });
  const cells = {}; cells['5,1'] = { h: 1 }; cells['5,4'] = { h: 3 };
  sim.setTerrain({ cells });
  sim.T.fog = new Uint8Array(72); for (let x = 3; x <= 7; x++) for (let y = 0; y < 6; y++) sim.T.fog[x + y * 12] = 1;
  check(!sim.los(1, 2, 9, 2) && sim.los(1, 2, 9, 2, true), 'fog blocks sight but not an area spreading through it');
  sim.T.fog = null;
  check(sim.coverBetween(1, 1, 9, 1) === 2, 'a 5-ft rise between two creatures on the ground gives half cover');
  check(sim.coverBetween(1, 2, 9, 2) === 0, 'no cover with nothing in between');
  check(!sim.los(1, 4, 9, 4), 'a 15-ft block hides what is behind it');
  sim.setTerrain({ cells: { '4,1': { h: 2 }, '6,1': { h: 2 } } });
  sim.T.h[5 + 1 * 12] = 2;   // a 10-ft high plateau at x=4..6 on row 1
  check(sim.coverBetween(5, 1, 9, 2) === 0, 'shooting down from high ground: no cover from its own ledge');
  const mk = (ex) => ({ uid: 'u', team: 'party', x: 2, y: 1, fly: 0, climb: ex.climb || 0, athletics: ex.ath || 0, onBoard: true });
  const roomy = { cells: {} }; for (let y = 0; y < 6; y++) roomy.cells['6,' + y] = { h: 2 };
  sim.units = []; sim.setTerrain(roomy);
  sim.climbDC = 10;
  const rmA = sim.reachMapRaw(mk({ ath: 3 }), 30), rmC = sim.reachMapRaw(mk({ climb: 30 }), 30), rmW = sim.reachMapRaw(mk({ ath: -5 }), 30);
  check(rmA.dist[6 + 1 * 12] === 3 + 1 + 2, `climbing a 10-ft ledge costs 10 ft extra (${rmA.dist[6 + 12]} squares)`);
  check(rmC.dist[6 + 1 * 12] === 4, 'a climb speed scales it at no extra cost');
  check(rmW.dist[6 + 1 * 12] < 0, 'a creature that would likely fail the Athletics check doesn\'t try');
  sim.climbDC = 99;
  check(sim.reachMapRaw(mk({ ath: 20 }), 30).dist[6 + 12] < 0 && sim.reachMapRaw(mk({ climb: 20 }), 30).dist[6 + 12] === 4, '"only with a climb speed" setting');
}

section('Flying');
{
  const sim = new Tac.Sim({ width: 12, height: 6 });
  const cells = { '5,1': { h: 1 }, '5,3': { h: 2 } };
  for (let y = 0; y < 6; y++) cells['8,' + y] = { t: 'difficult' };
  sim.setTerrain({ cells });
  const unit = (uid, x, y, fly) => ({ uid, team: uid === 'a' ? 'party' : 'foes', x, y, fly: fly || 0, climb: 0, athletics: 0, onBoard: true, hp: 10, maxHp: 10, buffs: [], dead: false });
  const walker = unit('a', 1, 3), bird = unit('b', 9, 3, 30), goblin = unit('b', 9, 3);
  bird.alt = 3;   // 15 ft up
  sim.units = [walker, goblin]; sim.boardChanged();
  check(!sim.canSee(1, 3, goblin), 'a 10-ft ledge hides a creature on the ground');
  sim.units = [walker, bird]; sim.boardChanged();
  check(sim.canSee(1, 3, bird), 'a flyer is up in the air: the ledge doesn\'t hide it');
  const crateFoe = unit('b', 9, 1), crateBird = unit('b', 9, 1, 30); crateBird.alt = 3;
  sim.units = [walker, crateFoe]; sim.boardChanged();
  check(sim.coverAC(unit('a', 1, 1), crateFoe) === 2, 'a crate covers a creature on the ground');
  sim.units = [walker, crateBird]; sim.boardChanged();
  check(sim.coverAC(unit('a', 1, 1), crateBird) === 0, 'a crate doesn\'t cover a flyer');
  const rmW = sim.reachMapRaw(unit('a', 6, 0), 30), rmF = sim.reachMapRaw(unit('a', 6, 0, 30), 30);
  check(rmW.dist[10] === 5 && rmF.dist[10] === 4, `flyers ignore difficult ground (${rmW.dist[10]} vs ${rmF.dist[10]} squares)`);
  const rmL = sim.reachMapRaw(unit('a', 4, 3, 30), 30);
  check(rmL.dist[5 + 3 * 12] === 1, 'flyers go over ledges with no climb');
  crateBird.buffs = [{ id: 'p', data: { condition: 'Prone' } }]; sim._flyMapVer = -1;
  check(!sim.airborne(crateBird), 'a prone flyer can\'t stay up');
  // altitude: distance is 3D, reach and falls follow it
  const sim2 = new Tac.Sim({ width: 10, height: 6, seed: 3 });
  sim2.setTerrain(null);
  const mk = (uid, team, x, y, fly) => ({ uid, name: uid, team, x, y, fly: fly || 0, climb: 0, hover: false, alt: 0, speed: 30, onBoard: true, hp: 30, maxHp: 30, buffs: [], actions: [], dead: false, reaction: true, inside: [], uses: new Map(), dmgDealt: 0, dmgTaken: 0, isPC: false, _mr: 5 });
  const orc = mk('orc', 'foes', 4, 2), harpy = mk('harpy', 'party', 5, 2, 40);
  sim2.units = [orc, harpy]; sim2.byId = { orc, harpy }; sim2.boardChanged();
  check(sim2.dist(orc, harpy) === 5, 'side by side on the ground: 5 ft');
  harpy.alt = 3; sim2.boardChanged();
  check(sim2.dist(orc, harpy) === 15 && sim2.adjacentEnemies(harpy, 5, 2).length === 0, 'a flyer 15 ft up is out of a sword\'s reach (3D distance)');
  check(sim2.adjacentEnemies(harpy, 5, 2, 0).length === 1, '…and back in reach if it drops down');
  sim2.addBuff(harpy, orc, { id: 'trip', name: 'Trip' }, { duration: '1 round', condition: 'Prone' });
  check(harpy.alt === 0 && harpy.hp < 30, `knocked prone in the air, it falls (${30 - harpy.hp} damage)`);
  const owl = mk('owl', 'party', 6, 2, 40); owl.hover = true; owl.alt = 4; sim2.units.push(owl); sim2.byId.owl = owl;
  sim2.addBuff(owl, orc, { id: 'trip', name: 'Trip' }, { duration: '1 round', condition: 'Prone' });
  check(owl.alt === 4 && owl.hp === 30, 'a hovering flyer stays up when knocked prone');
}

section('Cover from creatures');
{
  const mk = (opts) => new Tac.Sim(Object.assign({ width: 14, height: 8 }, opts || {}));
  const U = (uid, team, x, y, size, n) => ({ uid, team, x, y, n: n || 1, size: size || 'Medium', fly: 0, climb: 0, athletics: 0, onBoard: true, hp: 10, maxHp: 10, buffs: [], dead: false });
  const sim = mk(), arc = U('a', 'party', 1, 2), foe = U('f', 'foes', 9, 2);
  sim.units = [arc, foe]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 0, 'no creature between: no cover (open ground)');
  const mid = U('m', 'party', 5, 2); sim.units = [arc, foe, mid]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 2, 'an ally on the line gives the target Half Cover');
  const mid2 = U('m', 'foes', 5, 2); sim.units = [arc, foe, mid2]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 2 && sim.coverAC(foe, arc) === 2, 'an enemy on the line gives Half Cover as well, from either side');
  const off = U('m', 'party', 5, 5); sim.units = [arc, foe, off]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 0, 'a creature off the line gives none');
  const near = U('n', 'foes', 2, 2); sim.units = [arc, near, mid]; sim.boardChanged();
  check(sim.coverAC(arc, near) === 0, 'a target within 5 ft has no cover');
  const dead = U('m', 'party', 5, 2); dead.dead = true; sim.units = [arc, foe, dead]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 0, 'a dead creature is no obstacle');
  const down = U('m', 'party', 5, 2); down.hp = 0; sim.units = [arc, foe, down]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 0, 'a creature at 0 HP is no obstacle');
  const air = U('m', 'party', 5, 2); air.alt = 3; sim.units = [arc, foe, air]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 0, 'a flyer high above the line is no obstacle');
  const tiny = U('m', 'party', 5, 2, 'Tiny'), large = U('l', 'foes', 9, 2, 'Large', 2);
  sim.units = [arc, foe, tiny]; sim.boardChanged();
  check(sim.coverAC(arc, foe) === 2, 'a Tiny creature covers a Medium one (half its width)');
  sim.units = [arc, large, tiny]; sim.boardChanged();
  check(sim.coverAC(arc, large) === 0, 'a Tiny creature does not cover a Large one');
  const med = U('m', 'party', 5, 2), huge = U('h', 'foes', 8, 1, 'Huge', 3);
  sim.units = [arc, huge, med]; sim.boardChanged();
  check(sim.coverAC(arc, huge) === 0, 'a Medium creature does not cover a Huge one');
  sim.units = [arc, large, med]; sim.boardChanged();
  check(sim.coverAC(arc, large) === 2, 'a Medium creature covers a Large one (half its width)');
  // a big target is covered only when the attacker has no clear line to any of its squares
  const bigFoe = U('b', 'foes', 9, 2, 'Large', 2), big1 = U('m', 'party', 5, 2, 'Medium');
  sim.units = [arc, bigFoe, big1]; sim.boardChanged();
  check(sim.coverAC(arc, bigFoe) === 2, 'one blocker on the line to every square of a Large target is cover');
  const arc2 = U('a', 'party', 1, 2); arc2.n = 2; arc2.size = 'Large';
  sim.units = [arc2, foe, big1]; sim.boardChanged();
  check(sim.coverAC(arc2, foe) === 0, 'a Large attacker picks the corner whose line is clear');
  const off2 = mk({ rules: { creatureCover: false } }); off2.units = [arc, foe, mid]; off2.boardChanged();
  check(off2.coverAC(arc, foe) === 0, 'rules.creatureCover false: creatures give no cover');
  // terrain and creature cover do not add up
  const sim3 = mk(); sim3.setTerrain({ cells: { '5,2': { t: 'cover' } } }); sim3.units = [arc, foe, U('m', 'party', 3, 2)]; sim3.boardChanged();
  check(sim3.coverAC(arc, foe) === 2, 'a low wall and a creature on the same line still make Half Cover (+2)');
}

} // part core
