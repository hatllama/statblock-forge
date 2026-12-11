/* The SRD audit's four engine gaps (docs/ai-v2.md "Burrowing" and the sections after it): burrowing, sharing and passing through
   creatures' spaces (swarms, incorporeal and elemental forms), Shapechange for monsters, monsters that make creatures mid-fight. */
'use strict';
const { Tac, check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');

if (part('gaps')) {
section('SRD gaps 1: burrowing (dig under the board, come up to act, go back under; a readied swing waits for it)');
{
  const bul = R2.srd('Bulette');
  check(bul.ext.burrow === 40 && bul.ext.speed === 40, 'the Speed line gives the Bulette its Burrow 40 ft.: ' + JSON.stringify([bul.ext.speed, bul.ext.burrow]));
  check(R2.srd('Ankheg').ext.burrow === 10 && !R2.srd('Ogre').ext.burrow, 'Ankheg burrow 10, an Ogre none');
  // the dig map: under a wall, but it can't come up on one
  const cells = {}; for (let y = 0; y < 16; y++) cells['10,' + y] = { t: 'wall' };
  const { s, p, f } = R2.board([[R2.pc('Fighter'), 14, 5]], [[R2.srd('Bulette'), 6, 5]], { cells });
  const b = f[0];
  const wm = s.reachMap(b, 40);
  check(wm.dist[12 + 5 * s.W] < 0, 'walking, the wall at x 10 stops it (no path to x 12 in 40 ft)');
  b._dig = true; const dm = s.reachMap(b, 40); b._dig = false;
  check(dm.dist[12 + 5 * s.W] < 0 && dm.dist[8 + 5 * s.W] === 2, 'digging, the Bulette goes round the map\'s rock too (no Tunneler): ' + [dm.dist[12 + 5 * s.W], dm.noEnd[12 + 5 * s.W]]);
  const anh = R2.srd('Ankheg'), xorn = R2.srd('Xorn');
  check(anh.ext.digRock === 2 && xorn.ext.digRock === 1, 'Tunneler digs rock at half speed (a wall square costs 2), Earth Glide at full (1): ' + [anh.ext.digRock, xorn.ext.digRock]);
  {
    const B = R2.board([[R2.pc('Fighter'), 14, 5]], [[anh, 8, 5], [xorn, 8, 9]], { cells });
    const [a1, x1] = B.f;
    a1._dig = true; x1._dig = true; const am = B.s.reachMap(a1, 60), xm = B.s.reachMap(x1, 60); a1._dig = false; x1._dig = false;
    check(am.dist[11 + 5 * B.s.W] === 5 && xm.dist[11 + 9 * B.s.W] === 3 && am.noEnd[10 + 5 * B.s.W] === 1, 'through the wall at x 10: the Large Ankheg\'s 3 squares cost 5 (two with rock in its body), the Medium Xorn\'s 3;nobody comes up inside the rock: ' + [am.dist[11 + 5 * B.s.W], xm.dist[11 + 9 * B.s.W]]);
  }
  // under the board: off it, untargetable, and its foes' turns know it is there
  s.current = b; b._steps = 0; s.digTo(b, 6, 5, 1, true); s.current = null;
  check(b.under && !b.onBoard && s.v2Ctx(p[0], 30).foes.length === 0 && s.v2Ctx(p[0], 30).under[0] === b, 'gone under: off the board, no foe to target, listed as under for its foes');
  const tp = s.v2Turn(p[0], 30, false);
  check(!!tp && tp.mode === 'ready', 'the Fighter, with only a foe under the ground, readies a swing: ' + (tp && tp.mode));
  // coming up beside a readied Fighter draws the swing
  p[0].readied = { a: p[0].actions.find(a => a.type === 'atk'), round: 1 }; p[0].reaction = true;
  const hp = b.hp; s.current = b; s.digTo(b, 12, 5, 6, false); s.current = null;      // (digTo carries out a move the map allows; this one is set by hand)
  check(!b.under && b.onBoard && b.x === 12 &&!p[0].readied && s.events.some(e => /readied attack: Bulette comes into reach/.test(e.text)), 'it comes up beside the Fighter, whose readied swing goes off (HP ' + hp + ' → ' + b.hp + ')');
  // burrowing left after the move: 2024, a switch of speed subtracts the distance moved
  b._steps = 7; check(s.digLeft(b) === 1, 'after 35 ft, 5 ft of its 40-ft burrow is left: ' + s.digLeft(b));
  b._steps = 8; check(s.digLeft(b) === 0, 'after 40 ft, none');
}
{
  // a whole fight: it goes under and comes back up, and the fight ends
  const run = (w, seed) => {
    const keep = Object.assign({}, Tac.AI_BASE.w);
    const ps = [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES), Object.values(Tac.TIER_PROFILES || {})).filter(x => x && x.w), was = ps.map(x => Object.assign({}, x.w));
    if (w) ps.forEach(x => Object.assign(x.w, w));
    try { return Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(R2.pc), encounters: [{ monsters: [R2.srd('Bulette')] }] }, { seed, record: true })[0]; }
    finally { ps.forEach((x, i) => { for (const k in x.w) if (!(k in was[i])) delete x.w[k]; Object.assign(x.w, was[i]); }); Object.assign(Tac.AI_BASE.w, keep); }
  };
  let dives = 0, ups = 0, readied = 0, ends = 0;
  for (const seed of [1, 2, 3, 4]) {
    const r = run(null, seed);
    for (const e of r.events) { if (/goes back under/.test(e.text)) dives++; if (/comes up/.test(e.text)) ups++; if (/readied attack: Bulette/.test(e.text)) readied++; }
    if (r.rounds < 20) ends++;
  }
  check(dives > 0 && ups > 0 && readied > 0 && ends === 4, `four Bulette fights: it dives (${dives}), comes up (${ups}), meets readied swings (${readied}); every fight ends (${ends}/4)`);
  const off = run({ dig: 0, stepDig: 0 }, 1);
  check(!off.events.some(e => /burrows/.test(e.text)), 'w.dig and w.stepDig at 0: it walks like anyone');
}
}
