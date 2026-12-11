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

section('SRD gaps 2: swarms, incorporeal movement, elemental forms (sharing and passing through spaces)');
{
  const rats = R2.srd('Swarm of Rats'), ghost = R2.srd('Ghost'), fire = R2.srd('Fire Elemental'), water = R2.srd('Water Elemental');
  check(rats.ext.swarm && rats.ext.noHeal && ghost.ext.incorporeal && fire.ext.enterSpace === 'any' && fire.ext.enterHit.dice === '1d10' && water.ext.enterSpace === 'enemy',
    'the reader: Swarm (and no healing), Incorporeal Movement, Fire Form (any space, 1d10 on entering), Water Form (an enemy\'s space)');
  const bite = rats.actions.find(a => a.name === 'Bites');
  check(bite && bite.ext.bloodied && bite.ext.bloodied.dpr === '1d4', 'the Bites\' Bloodied dice: ' + JSON.stringify(bite && bite.ext.bloodied));
  // sharing: the swarm stands in the Fighter's square and anyone may stand in the swarm's; a Water Elemental in a foe's, not an ally's
  const B = R2.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Cleric'), 12, 5]], [[rats, 8, 5], [water, 20, 5], [R2.srd('Water Elemental'), 24, 5]]);
  B.s.mountSetup();
  const [ft, cl] = B.p, [sw, we, we2] = B.f;
  check(B.s.fits(sw, 10, 5) && B.s.fits(cl, 8, 5) && !B.s.fits(cl, 10, 5), 'the swarm may end in the Fighter\'s square, the Cleric in the swarm\'s, not in the Fighter\'s');
  check(B.s.fits(we, 10, 5) && !B.s.fits(we, 24, 5), 'the Water Elemental may end on the party (its body over the Fighter), not on the other elemental');
  check(B.s.takenFor(sw)[10 + 5 * B.s.W] === 0 && B.s.takenFor(cl)[8 + 5 * B.s.W] === 0 && B.s.takenFor(cl)[10 + 5 * B.s.W] === 1, 'the AI\'s end squares agree (takenFor)');
  // no healing; the smaller bite while Bloodied
  sw.hp = 10; B.s.heal(sw, sw, 8); check(sw.hp === 10, 'a swarm regains no hit points: ' + sw.hp);
  const full = B.s.expected(sw, bite, ft); sw.hp = 5; const low = B.s.expected(sw, bite, ft);
  check(low < full * 0.6, `Bloodied, the swarm expects its 1d4 bite (${low.toFixed(2)} vs ${full.toFixed(2)})`);
}
{
  // passing through: a corridor one square wide with a Fighter in it
  const cells = {}; for (let x = 0; x < 30; x++) { cells[x + ',4'] = { t: 'wall' }; cells[x + ',6'] = { t: 'wall' }; }
  const B = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Ghost'), 6, 5], [R2.srd('Bugbear Warrior'), 4, 5]], { cells });
  const [gh, bb] = B.f;
  check(B.s.reachMap(gh, 60).dist[14 + 5 * B.s.W] > 0 && !(B.s.reachMap(bb, 60).dist[14 + 5 * B.s.W] > 0), 'the Ghost goes through the Fighter in the corridor, the Bugbear can\'t');
  check(B.s.reachMap(gh, 60).dist[14 + 5 * B.s.W] === 9, 'the Fighter\'s square costs it double (difficult terrain): 8 squares for 9');
  check(B.s.takenFor(gh)[10 + 5 * B.s.W] === 1, 'it can\'t stop there');
  // Fire Form: the first entry on a turn burns
  const F = R2.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Wizard'), 12, 5]], [[R2.srd('Fire Elemental'), 6, 5]]);
  const fe = F.f[0], hp = F.p[0].hp;
  F.s.moveAlong(fe, [{ x: 7, y: 5 }, { x: 8, y: 5 }, { x: 9, y: 5 }, { x: 10, y: 5 }]);
  const burns = F.s.events.filter(e => /moves into its space/.test(e.text));
  check(F.p[0].hp < hp && burns.length === 1 && fe.x === 10, 'the Fire Elemental moves into the Fighter\'s space and stops there; the Fighter burns once: ' + burns.map(e => e.text).join(' | '));
}
{
  const fights = (mon, n, seeds) => seeds.map(seed => Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(R2.pc), encounters: [{ monsters: Array.from({ length: n }, () => R2.srd(mon)) }] }, { seed, record: true })[0]);
  const fr = fights('Fire Elemental', 1, [1, 2, 3]), sr = fights('Swarm of Rats', 3, [1, 2, 3]);
  check(fr.every(r => r.rounds < 20) && sr.every(r => r.rounds < 20), 'Fire Elemental and three rat swarms: every fight ends: ' + fr.concat(sr).map(r => r.rounds));
}

section('SRD gaps 3: Shapechange for monsters (the metallic dragons, Couatl, Deva: Beast or Humanoid, no temporary HP, no concentration)');
{
  const names = ['Couatl', 'Deva', 'Adult Brass Dragon', 'Adult Copper Dragon', 'Adult Bronze Dragon', 'Adult Silver Dragon', 'Adult Gold Dragon', 'Ancient Brass Dragon', 'Ancient Copper Dragon', 'Ancient Bronze Dragon', 'Ancient Silver Dragon', 'Ancient Gold Dragon'];
  const sc = names.map(n => ({ n, a: R2.srd(n).actions.find(a => a.name === 'Shapechange') }));
  check(sc.every(x => x.a && x.a.ext.shape.kind === 'change' && x.a.ext.shape.noTemp && x.a.ext.shape.noConc && x.a.ext.shape.types.join() === 'beast,humanoid' && x.a.ext.innateSpell),
    'all twelve read Shapechange with its terms: ' + sc.filter(x => !x.a).map(x => x.n).join(', '));
  // the spells after it on the line are read too (the parentheses' commas no longer split the list)
  const gold = R2.srd('Adult Gold Dragon');
  check(gold.actions.some(a => /Guiding Bolt/.test(a.name)), 'the gold dragon\'s other spells: ' + gold.actions.map(a => a.name).join(', '));
  const B = R2.board([[R2.pc('Fighter'), 12, 5]], [[R2.srd('Deva'), 9, 5]]);
  const dv = B.f[0], a = dv.actions.find(x => x.name === 'Shapechange'), hp = dv.hp;
  const forms = B.s.shapeForms(a, dv);
  check(forms.length && forms.every(f => f.cr <= 10), 'the Deva\'s forms: CR 10 or lower: ' + forms.map(f => f.name).join(', '));
  B.s.shapeCast(dv, a, [dv]);
  check(dv.shape && dv.shape.kind === 'change' && (dv.temp || 0) === 0 && dv.hp === hp && !dv.concentrating, 'it changes with no temporary HP and no concentration, its own HP kept: ' + (dv.shape && dv.shape.form));
  const G = R2.board([[R2.pc('Fighter'), 14, 5]], [[R2.srd('Adult Gold Dragon'), 6, 5]]), gd = G.f[0];
  G.s.shapeCast(gd, gd.actions.find(x => x.name === 'Shapechange'), [gd]);
  check(gd.shape && gd.actions.some(x => /Guiding Bolt/.test(x.name)) && !gd.actions.some(x => x.name === 'Shapechange'), 'in a form the gold dragon keeps its innate spells (Guiding Bolt), not Shapechange: ' + gd.actions.map(x => x.name).join(', '));
}
}
