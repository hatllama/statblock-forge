/* The SRD audit's four engine gaps (docs/ai-v2.md "Burrowing" and the sections after it): burrowing, sharing and passing through
   creatures' spaces (swarms, incorporeal and elemental forms), Shapechange for monsters, monsters that make creatures mid-fight. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');
const fs = require('fs'), path = require('path');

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

section('Answers to a burrower (grappled or restrained it can\'t dig; a readied grab; Deadly Leap needs movement)');
{
  const { s, p, f } = R2.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Rogue'), 10, 7]], [[R2.srd('Bulette'), 12, 5]]);
  const [ft] = p, b = f[0];
  check(s.digSpeed(b) === 40, 'free, the Bulette digs 40 ft');
  b.grappledBy = ft.uid; b.grappleInfo = { escapeDC: 15, restrains: false, name: 'Grapple', range: 5 }; s.anyGrapple = true;
  check(s.digSpeed(b) === 0 && s.digLeft(b) === 0, 'Grappled: its speed is 0, burrowing too');
  const leap = b.actions.find(a => a.name === 'Deadly Leap');
  check(leap && leap.ext.moveCost === 5, 'Deadly Leap "spends 5 feet of movement": ext.moveCost ' + (leap && leap.ext.moveCost));
  check(!s.usable(b, leap), 'Grappled, the Bulette can\'t pay the 5 ft: no Deadly Leap');
  const tp = s.v2Turn(b, 0, false);
  check(!tp || !tp.dig, 'a grappled Bulette\'s turn never goes under: ' + (tp && tp.mode));
  b.grappledBy = null; b.grappleInfo = null;
  check(s.usable(b, leap), 'free again, Deadly Leap is back');
  s.addBuff(b, ft, { id: 'r', name: 'Web' }, { condition: 'Restrained', duration: '1 round' });
  check(s.digSpeed(b) === 0, 'Restrained: no burrowing either');
  b.buffs = b.buffs.filter(x => x.data.condition !== 'Restrained');
  // the party reads "it goes under" from what it saw, in every mode
  check(!s.kBurrow(ft, b), 'before it has gone under, the party does not count on it diving');
  s.current = b; b._steps = 0; s.digTo(b, 12, 5, 1, true); s.current = null;
  check(s.kBurrow(ft, b) && b.digSeen, 'once seen going under, it does');
  // under the ground: the Fighter may ready a grab for when it comes up; held, it stays on the board
  const g = ft.manActs.find(a => a.man === 'grapple');
  ft.readied = { a: g, round: 1 }; ft.reaction = true; const dc = ft.grappleDC; ft.grappleDC = 99;
  s.current = b; s.digTo(b, 11, 5, 1, false); s.current = null;
  ft.grappleDC = dc;
  check(b.grappledBy === ft.uid && !ft.readied && !ft.reaction, 'it comes up beside the Fighter, whose readied grab holds it (one try, the reaction spent)');
  check(s.digLeft(b) <= 0, '…and it can\'t go back under');
  // the AI: with the Bulette under and seen diving, a grab and a swing are both weighed; the grab's worth counts our side's full turns on it
  b.grappledBy = null; b.grappleInfo = null; s.current = b; s.digTo(b, 12, 5, 1, true); s.current = null; ft.reaction = true; ft.readied = null;
  const ctx = s.v2Ctx(ft, 30);
  const pin = s.v2PinDive(ft, b, ctx), gv = s.v2GrappleValue(ft, b, ctx, { dc: ft.grappleDC, restrains: false, under: true });
  check(pin > 0 && gv > 0, `holding a diver is worth our side's turns on it: pin ${pin.toFixed(1)}, grab ${gv.toFixed(1)}`);
  const tp2 = s.v2Turn(ft, 30, false);
  check(!!tp2 && tp2.mode === 'ready', 'the Fighter readies against the foe under the ground: ' + (tp2 && tp2.mode) + ' ' + (tp2 && tp2.readyA && tp2.readyA.name));
  const keep = ft.v2P.react.readyGrab;
  let tp3;
  try { ft.v2P.react.readyGrab = 0; tp3 = s.v2Turn(ft, 30, false); } finally { ft.v2P.react.readyGrab = keep; }
  check(!tp3 || !tp3.readyA || !tp3.readyA.man, 'react.readyGrab 0: no readied grab');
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

section('SRD gaps 4: creatures made mid-fight (Split, Create Specter, Animate Trees), summon spells cast by monsters, Coven Magic');
{
  check((R2.srd('Green Hag')._notes || []).some(n => /Coven Magic" has no effect in a fight/.test(n)), 'Coven Magic casts only spells with no effect in a fight: named so, not lost');
  // Split: immune to slashing, a slashing hit still splits it; Bloodied splits it too; a Small one does not
  const B = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Black Pudding'), 12, 5]]);
  const pd = B.f[0], hp = pd.hp;
  check(pd.split && pd.split.types.join() === 'lightning,slashing' && pd.split.bloodied && pd.split.reaction, 'the reader: Split on Bloodied, Lightning or Slashing, a reaction');
  pd.reaction = true; B.s.damage(B.p[0], pd, 12, { type: 'slashing', attack: true });
  const two = B.s.units.filter(u => u.name === 'Black Pudding' && !u.dead);
  check(two.length === 2 && two.every(u => u.size === 'Medium' && u.n === 1 && u.hp === Math.floor(hp / 2) && u.team === 'foes'), `a slashing hit it is immune to splits it: two Medium puddings of ${Math.floor(hp / 2)} HP (` + two.map(u => u.size + ' ' + u.hp).join(', ') + ')');
  const b2 = two[1]; b2.reaction = true;
  B.s.damage(B.p[0], b2, Math.ceil(b2.hp / 2) + 1, { type: 'fire' });
  const three = B.s.units.filter(u => u.name === 'Black Pudding' && !u.dead);
  check(three.length === 3 && three.some(u => u.size === 'Small'), 'Bloodied by fire, a Medium one splits again into Small ones: ' + three.map(u => u.size + ' ' + u.hp).join(', '));
  const sm = three.find(u => u.size === 'Small'); sm.reaction = true;
  B.s.damage(B.p[0], sm, 1, { type: 'slashing' });
  check(B.s.units.filter(u => u.name === 'Black Pudding' && !u.dead).length === 3, 'a Small pudding does not split');
  const nr = B.s.units.find(u => u.name === 'Black Pudding' && !u.dead && u.size === 'Medium'); nr.reaction = false;
  B.s.damage(B.p[0], nr, 1, { type: 'slashing' });
  check(B.s.units.filter(u => u.name === 'Black Pudding' && !u.dead).length === 3, 'with its reaction spent it does not split');
}
{
  // Create Specter: a fresh Humanoid corpse within 10 ft rises as a Specter on the wraith's side
  const alone = R2.srd('Wraith');
  check(!alone.actions.some(a => a.name === 'Create Specter') && alone._notes.some(n => /Create Specter: no "Specter" statblock/.test(n)), 'with no Specter statblock (no Library here) the action is left out, with a note');
  const wr = R2.ready(R2.cp(Parser.parse(R2.text('Wraith') + '\n\n' + R2.text('Specter')).monsters[0]), 'Wraith'), cs = wr.actions.find(a => a.name === 'Create Specter');
  check(cs && cs.ext.summon.creature && cs.ext.summon.creature.name === 'Specter' && cs.ext.summon.max === 7 && cs.ext.summon.corpse.within === 10, 'the reader: Create Specter, its Specter from the same paste, at most 7');
  const B = R2.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Cleric'), 4, 12]], [[wr, 12, 5]]);
  const w = B.f[0], a = w.actions.find(x => x.name === 'Create Specter'), ft = B.p[0];
  check(!B.s.usable(w, a), 'no corpse: it can\'t');
  B.s.round = 2; B.s.kill(ft, w, 'test');
  check(B.s.usable(w, a), 'the Fighter dies beside it: it can');
  B.s.doAction(w, a, { targets: [w] });
  const sp = B.s.units.find(u => u.name === 'Specter');
  check(sp && sp.team === 'foes' && !sp.dead && ft.risen && !B.s.usable(w, a), 'a Specter rises on its side; the corpse is spent: ' + (sp && sp.x + ',' + sp.y));
  B.s.round = 20; const B2 = B.s; B2.kill(B.p[1], w, 'test'); B.p[1].diedAt = 2;
  check(!B2.usable(w, a), 'a corpse dead longer than a minute (and out of reach): it can\'t');
}
{
  // Animate Trees: two copies of the treant without the action, gone when the treant dies
  const tr = R2.srd('Treant'), at = tr.actions.find(a => a.name === 'Animate Trees');
  const c = at && at.ext.summon.creature;
  check(c && at.ext.summon.count === 2 && !c.actions.some(x => x.name === 'Animate Trees') && c.ext.scores.int === 1 && at.ext.summon.withOwner && at.ext.summon.leash === 120, 'the reader: two trees, the Treant\'s statblock without the action, Int 1');
  const B = R2.board([[R2.pc('Fighter'), 18, 5]], [[tr, 8, 5]]);
  const t = B.f[0], a = t.actions.find(x => x.name === 'Animate Trees');
  B.s.order = B.s.units.slice();
  B.s.doAction(t, a, { targets: [t] });
  const trees = B.s.units.filter(u => u.name === 'Animated Tree' || /^Animated Tree/.test(u.name));
  check(trees.length === 2 && trees.every(x => x.team === 'foes' && !x.actions.some(y => y.name === 'Animate Trees')), 'two trees come alive on its side: ' + trees.map(x => x.name).join(', '));
  B.s.kill(t, B.p[0], 'test');
  check(trees.every(x => x.dead && x.fled === 'vanished'), 'the treant dies: the trees take root');
}
{
  // a monster's summon spells (Summon Beast at level 3, Summon Fey): its own concentration, the level it names
  const gc = R2.file('grove-caller-homebrew.txt'), sb = gc.actions.find(a => a.name === 'Summon Beast');
  check(sb && sb.ext.summon.level === 2 && sb.ext.summon.at === 3 && sb.ext.conc && sb.ext.innateSpell, 'the reader: Summon Beast (level 3 version): an innate summon at level 3, held by concentration');
  const B = R2.board([[R2.pc('Fighter'), 14, 5]], [[gc, 8, 5]]);
  const g = B.f[0], a = g.actions.find(x => x.name === 'Summon Beast');
  B.s.order = B.s.units.slice();
  B.s.spend(g, a); B.s.doAction(g, a, { targets: [g] });
  const bs = B.s.units.find(u => u.owner === g.uid && !u.dead);
  check(bs && bs.maxHp === 35 && g.concentrating === a.id && bs.summon.conc, 'a Bestial Spirit at level 3 (35 HP), held by its concentration: ' + (bs && bs.name + ' ' + bs.maxHp));
  B.s.endConcentration(g, 'test');
  check(bs.dead, 'its concentration ends: the spirit goes');
}
{
  const fights = (spec, seeds) => seeds.map(seed => Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(R2.pc), encounters: [{ monsters: spec() }] }, { seed, record: true })[0]);
  const rs = fights(() => [R2.srd('Black Pudding'), R2.srd('Treant')], [1, 2]).concat(fights(() => [R2.file('grove-caller-homebrew.txt'), R2.srd('Wraith')], [1, 2]));
  check(rs.every(r => r.rounds < 20), 'puddings and a treant, a grove caller and a wraith: every fight ends: ' + rs.map(r => r.rounds));
  check(rs.some(r => r.events.some(e => /splits in two/.test(e.text))) && rs.some(r => r.events.some(e => /Animate Trees/.test(e.text))), 'in them the pudding splits and the treant animates trees');
}

section('The rest of the SRD (docs/ai-v2.md "The rest of the SRD"): Mind Spike, Weakening Breath, Leap and bonus Dash, Agile, Bloodied advantage, spells out of a fight');
{
  const gd = R2.srd('Adult Green Dragon'), ms = gd.actions.find(a => /^Mind Spike/.test(a.name));
  check(ms && ms.useSaves && ms.ext.saveAbility === 'wis' && ms.halfOnSave, 'Mind Spike is in the spell data: the green dragon casts it (Wis save, half on a success): ' + gd.actions.map(a => a.name).join(', '));
  const wb = R2.srd('Gold Dragon Wyrmling').actions.find(a => a.name === 'Weakening Breath');
  check(wb && wb.type === 'debuff' && wb.buff.condition === 'Attacks with Disadvantage' && wb.buff.damage === '-1d4' && wb.ext.strDis && wb.ext.area && wb.ext.area.shape === 'cone',
    'Weakening Breath: a cone, its attack rolls at Disadvantage, 1d4 off its damage, Strength saves at Disadvantage: ' + JSON.stringify(wb && wb.buff));
  {
    const B = R2.board([[R2.pc('Fighter'), 12, 5]], [[R2.srd('Gold Dragon Wyrmling'), 9, 5]]);
    B.s.addBuff(B.p[0], B.f[0], wb, wb.buff);
    check(B.p[0].buffs.some(b => b.strDis), 'on the Fighter it sets Disadvantage on Strength saves');
  }
  const lam = R2.srd('Lamia'), vs = R2.srd('Vampire Spawn');
  check(lam.ext.jump && lam.ext.jump.long === 30 && lam.ext.jump.cost === 10 && lam.ext.jump.bonus && !lam.ext.bonusMove && vs.ext.bonusMove === 'speed' && vs.ext.bonusDisengage,
    'Leap: a 30-ft jump for 10 ft of movement, the bonus action (docs/ai-v2.md "Burning and jumps"); Deathless Agility: a bonus Dash or Disengage');
  {
    // the Lamia 50 ft from the Fighter (speed 40): it leaps to reach him and attack
    const B = R2.board([[R2.pc('Fighter'), 20, 5]], [[R2.srd('Lamia'), 10, 5]]);
    const tp = B.s.v2Turn(B.f[0], B.s.speedOf(B.f[0]), false);
    check(tp && tp.leap && tp.mode === 'act' && tp.path.some(s => s.jump), 'the Lamia uses Leap to reach the Fighter and act: ' + (tp && tp.mode + ' ' + !!tp.leap));
    const keep = B.f[0].v2P.w.bonusMove; B.f[0].v2P.w.bonusMove = 0;
    try { const t2 = B.s.v2Turn(B.f[0], B.s.speedOf(B.f[0]), false); check(!t2 || !t2.leap, 'w.bonusMove 0: no leap'); } finally { B.f[0].v2P.w.bonusMove = keep; }
  }
  {
    const deer = R2.srd('Deer');
    check(deer.ext.agile, 'Agile is read');
    const B = R2.board([[R2.pc('Fighter'), 10, 5]], [[deer, 11, 5]]);
    const d = B.f[0], hp = d.hp; B.p[0].reaction = true;
    B.s.moveAlong(d, [{ x: 12, y: 5 }, { x: 13, y: 5 }]);
    check(d.x === 13 && B.p[0].reaction && d.hp === hp, 'the deer walks out of the Fighter\'s reach: no opportunity attack');
  }
  const boar = R2.srd('Boar'), bz = R2.srd('Berserker');
  check(boar.ext.traits && boar.ext.traits.some(t => t.when === 'beforeAction' && t.if.some(c => c.hpBelow === 50)) && bz.ext.traits.some(t => t.when === 'onSave'),
    'Bloodied Fury (attacks) and Bloodied Frenzy (attacks and saves): traits while at half hit points or fewer');
  const ghost = R2.srd('Ghost'), arch = R2.srd('Archmage');
  check((ghost._notes || []).some(n => /never casts in a fight: etherealness/.test(n)) && (arch._notes || []).some(n => /never casts in a fight:.*mage armor/.test(n)),
    'Etherealness (an escape) and Mage Armor (already in its AC) are named as never cast in a fight');
}
section('The rest of the SRD, batch 2: Evasion, always Invisible, Light Sensitivity, Lightning Absorption, Reactive, speed and Concentration riders, a creature it holds');
{
  check(R2.srd('Assassin').ext.evasion, 'Assassin: Evasion is read (ext.evasion, actions.js)');
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Invisible Stalker'), 12, 5]]);
    check(B.s.has(B.f[0], ['Invisible']) && B.s.invisibleTo(B.p[0], B.f[0]) && B.s.sightOn(), 'Invisible Stalker: always Invisible, unseen by a Fighter with no blindsight');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Cloaker'), 6, 5], [R2.srd('Kobold Warrior'), 7, 5]]);
    check(B.f[0].sunSens === 2 && B.f[1].sunSens === 3 && B.s.lightOn(6, 5, 1) >= B.f[0].sunSens && B.s.lightOn(7, 5, 1) < B.f[1].sunSens,
      'Light Sensitivity: Disadvantage in Bright Light (an encounter with no light set), Sunlight Sensitivity only in sunlight');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Shambling Mound'), 6, 5]]);
    const m = B.f[0]; m.hp = m.maxHp - 20;
    B.s.damage(B.p[0], m, 10, { a: { ext: { damageType: 'lightning' } } });
    check(m.hp === m.maxHp - 10, 'Shambling Mound: Lightning Absorption heals it by the lightning damage: ' + (m.maxHp - m.hp) + ' short');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 2, 2]], [[R2.srd('Marilith'), 25, 12]]);
    const m = B.f[0]; m.reaction = false; B.s.anyReactive = true;
    B.s.turn(B.p[0]);
    check(m.reactive && m.reaction, 'Marilith: Reactive gives its Reaction back on another creature\'s turn');
  }
  const os = R2.srd('Merfolk Skirmisher').actions.find(a => a.name === 'Ocean Spear'), sb = R2.srd('Steam Mephit').actions.find(a => a.name === 'Steam Breath');
  const ss = R2.srd('Adult Brass Dragon').actions.find(a => a.name === 'Scorching Sands'), ci = R2.srd('Adult Black Dragon').actions.find(a => a.name === 'Cloud of Insects');
  check(os.ext.onHit.slow === 10 && sb.ext.onHit.slow === 10 && ss.ext.onHit.slowHalf && ci.ext.onHit.concDis, '"Speed decreases by 10 feet", "Speed is halved", Disadvantage on Concentration saves are read');
  {
    const B = R2.board([[R2.pc('Wizard'), 5, 5]], [[R2.srd('Adult Brass Dragon'), 8, 5]]);
    const w = B.p[0], sp = B.s.speedOf(w);
    B.s.onHitEffects(B.f[0], w, ss, 10); B.s.onHitEffects(B.f[0], w, ci, 10);
    check(B.s.speedOf(w) === Math.floor(sp / 2) && w.buffs.some(b => b.concDis), 'on the Wizard: speed halved, Concentration saves at Disadvantage');
  }
  const ch = R2.srd('Chuul'), pt = ch.actions.find(a => a.name === 'Paralyzing Tentacles');
  check(pt && pt.ext.targetIf === 'grappled' && pt.actionSlot === 0, 'Chuul: Paralyzing Tentacles targets only a creature it holds, and is not fired before the fight');
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[ch, 6, 5]]);
    B.s.doAction(B.f[0], B.f[0].actions.find(a => a.name === 'Paralyzing Tentacles'), { targets: [B.p[0]] });
    check(!B.s.has(B.p[0], ['Paralyzed']), 'a creature it does not hold is not paralyzed');
  }
  const off = (n, e) => (R2.srd(n)._notes || []).some(x => x.indexOf('"' + e + '" has no effect in a fight') >= 0);
  check(off('Shrieker Fungus', 'Shriek') && off('Night Hag', 'Soul Bag') && off('Shield Guardian', 'Protection'), 'Shriek (an alarm), Soul Bag (an item), Protection (the amulet\'s wearer) have no effect in a fight');
}
section('The last of the SRD, 1 (docs/ai-v2.md "The last of the SRD"): further conditions, Deafened, failing by 5 or more, condition auras, a creature in its space');
{
  const act = (n, a) => R2.srd(n).actions.find(x => x.name.indexOf(a) === 0);
  const rk = act('Rakshasa', 'Baleful Command'), ch = act('Chuul', 'Paralyzing Tentacles'), br = act('Adult Bronze Dragon', 'Thunderclap'), ink = act('Kraken', 'Toxic Ink');
  check(rk.riderEffect.buff.condition === 'Incapacitated' && rk.ext.also.join() === 'Frightened', 'Rakshasa: Frightened and Incapacitated (the stronger is the condition, the other ext.also)');
  check(ch.buff.condition === 'Paralyzed' && ch.ext.also.join() === 'Poisoned', 'Chuul: "While Poisoned, the target has the Paralyzed condition": Paralyzed with Poisoned');
  check(br.riderEffect && !br.riderEffect.buff.condition && br.ext.also.join() === 'Deafened', 'Bronze Thunderclap: Deafened (War Table only, in ext.also)');
  check(ink.buff.condition === 'Blinded' && ink.ext.also.join() === 'Poisoned', 'Kraken Toxic Ink: Blinded and Poisoned');
  const st = R2.srd('Storm Giant').actions.find(a => /Thunderbolt/.test(a.name));
  check(st.riderEffect.buff.condition === 'Blinded' && st.ext.also.join() === 'Deafened', 'a routine carries its attack\'s further conditions (Storm Giant)');
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Rakshasa'), 6, 5]]);
    B.s.saveRoll = () => ({ success: false, total: 3 });
    B.s.resolveAttackAction(B.f[0], B.f[0].actions.find(a => a.name === 'Baleful Command'), [B.p[0]], {});
    check(B.s.has(B.p[0], ['Incapacitated']) && B.s.has(B.p[0], ['Frightened']), 'both conditions land on a failed save');
  }
  const hb = act('Homunculus', 'Bite'), ps = act('Pseudodragon', 'Sting');
  check(hb.riderEffect.buff.condition === 'Poisoned' && hb.ext.by5.condition === 'Unconscious' && hb.ext.by5.wake && hb.ext.by5.duration === 'entire encounter', 'Homunculus: Poisoned on a failure, Unconscious (ends on damage) by 5 or more');
  check(ps.riderEffect.buff.condition === 'Poisoned' && ps.ext.by5.condition === 'Unconscious', 'Pseudodragon: the same');
  for (const [tot, want] of [[11, 'Poisoned'], [6, 'Unconscious']]) {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Homunculus'), 6, 5]]);
    const p = B.p[0]; B.s.saveRoll = () => ({ success: false, total: tot });
    B.s.applyRider(B.f[0], p, B.f[0].actions.find(a => a.name === 'Bite'));
    check(B.s.has(p, [want]) && (want === 'Poisoned' ? !B.s.has(p, ['Unconscious']) : B.s.has(p, ['Poisoned'])), `failing DC 12 with ${tot}: ${want}`);
    if (want === 'Unconscious') { B.s.damage(B.f[0], p, 1, {}); check(!B.s.has(p, ['Unconscious']) && B.s.has(p, ['Poisoned']), 'damage wakes it, the Poisoned stays'); }
  }
  const pf = R2.srd('Pit Fiend');
  check(pf.ext.traits.some(t => t.when === 'nearTurnStart' && t.if.some(c => c.within === 20) && t.if.some(c => c.canAct) && t.do[0].condition.immune && t.do[0].condition.lasts === 'startNext') &&
    !pf.actions.some(a => a.name === 'Fear Aura'), 'Pit Fiend: Fear Aura is a 20-ft condition aura on turn start (not a passive action), off while incapacitated, immune after a success');
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5], [R2.pc('Wizard'), 15, 5]], [[pf, 8, 5]]);
    const [f, w] = B.p; let n = 0; B.s.tNearSetup();
    B.s.saveRoll = (t, dc) => { if (dc === 21) n++; return { success: t === w, total: t === w ? 25 : 3 }; };
    B.s.turn(f);
    check(n === 1 && B.s.has(f, ['Frightened']), 'a fighter starting its turn within 20 ft fails and is Frightened');
    w.x = 9; B.s.turn(w); B.s.turn(w);
    check(n === 2 && !B.s.has(w, ['Frightened']), 'a wizard who saves is not asked again: ' + n);
  }
  const cc = act('Swarm of Ravens', 'Cacophony');
  check(cc.ext.targetIf === 'inSpace' && cc.buff.condition === 'Attacks with Disadvantage' && cc.ext.also.join() === 'Deafened', 'Cacophony: in its space only; Deafened with Disadvantage on attacks');
  const ai = Tac.AI_BASE || (Tac._ && Tac._.AI_BASE);
  check(ai && ai.srd && ai.srd.by5 === 1 && ai.srd.auraCond === 1, 'AI weights srd.by5, srd.auraCond');
}
section('The last of the SRD, 2: Aversion to Fire, Freeze, Barbed Hide, Adhesive, Blurred Form, Reflective Carapace, Water Susceptibility');
{
  const ok = n => { const c = R2.srd(n); return Tac.validateTraits ? Tac.validateTraits(c.ext, c.actions).length === 0 : true; };
  check(['Flesh Golem', 'Water Elemental', 'Barbed Devil', 'Mimic'].every(ok), 'the traits the patterns write are valid vocabulary');
  {
    const B = R2.board([[R2.pc('Wizard'), 5, 5]], [[R2.srd('Flesh Golem'), 6, 5], [R2.srd('Water Elemental'), 9, 5]]);
    const [g, e] = B.f, sp = B.s.speedOf(e);
    B.s.damage(B.p[0], g, 5, { a: { ext: { damageType: 'fire' } } });
    B.s.damage(B.p[0], e, 5, { a: { ext: { damageType: 'cold' } } });
    check(B.s.has(g, ['Attacks with Disadvantage']) && B.s.speedOf(e) === sp - 20, 'fire: the golem attacks at Disadvantage; cold: the elemental is 20 ft slower: ' + [sp, B.s.speedOf(e)]);
    const fb = { id: 'fbx', name: 'Fire Bolt', type: 'atk', dpr: '2d10', toHit: 7, targets: 1, _range: 120, ext: { range: 120, damageType: 'fire' }, actionSlot: 0, freq: 'at will' };
    check(B.s.v2DmgFx(B.p[0], fb, g) > 0 && B.s.v2DmgFx(B.p[0], Object.assign({}, fb, { ext: { range: 120, damageType: 'cold' } }), g) === 0, 'v2: fire damage on the golem is worth its Aversion (cold is not)');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Barbed Devil'), 6, 5]]);
    const [p, d] = [B.p[0], B.f[0]]; d.grappledBy = p.uid; d.grappleInfo = { escapeDC: 13, restrains: false, name: 'Grapple', range: 5 }; B.s.anyGrapple = true;
    const hp = p.hp; B.s.traitRun(d, 'turnStart', {});
    check(p.hp < hp, 'Barbed Hide: the fighter holding the devil takes its piercing damage at the devil\'s turn start: ' + (hp - p.hp));
    check(B.s.v2HeldHurt(p, d, p) > 0, 'v2: a grapple on the devil is priced with the hide\'s damage');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Mimic'), 6, 5]]);
    const [p, m] = [B.p[0], B.f[0]], w = p.actions.find(a => a.type === 'atk' && (a._range || 5) <= 5) || p.actions[0];
    B.s.damage(p, m, 5, { attack: true, roll: true, a: w });
    check(p.grappledBy === m.uid && p.grappleInfo.escDis && p.grappleInfo.escapeDC === 13, 'Adhesive: a fighter hitting the mimic in melee is stuck (escape DC 13 at Disadvantage)');
    const ps = m.actions.find(a => a.name === 'Pseudopod');
    check(ps.ext.grapple.escDis, 'the Pseudopod\'s grapple: escape checks at Disadvantage');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Steam Mephit'), 6, 5]]);
    const m = B.f[0];
    const a1 = B.s.has(m, ['Is attacked with Disadvantage']);
    B.s.addBuff(m, B.p[0], { id: 'x', name: 'x', ext: {} }, { duration: '1 round', condition: 'Stunned' });
    check(a1 && !B.s.has(m, ['Is attacked with Disadvantage']), 'Blurred Form: attacks at Disadvantage, not while it is Incapacitated');
  }
  {
    const B = R2.board([[R2.pc('Wizard'), 5, 5]], [[R2.srd('Tarrasque'), 10, 5]]);
    const [w, t] = [B.p[0], B.f[0]], fb = { id: 'fb', name: 'Fire Bolt', type: 'atk', dpr: '2d10', toHit: 30, targets: 1, _spell: { level: 0 }, _range: 120, ext: { range: 120, damageType: 'fire' }, actionSlot: 0, freq: 'at will' };
    check(t.reflect && Math.abs(t.reflect.p - 1 / 6) < 0.01 && B.s.reflectable(w, fb, t), 'Reflective Carapace: a ranged spell attack can be turned (p 1/6)');
    const stub = v => { const f = () => v; f.d = n => n; return f; };   // d20s roll 20: the bounced attack hits
    const th = t.hp, wh = w.hp; B.s.R = stub(0.5); B.s.attackOnce(w, fb, t);
    check(t.hp === th && w.hp === wh, 'on a 1-5 the spell does nothing');
    B.s.R = stub(0.01); B.s.turnSeq++; B.s.attackOnce(w, fb, t);
    check(t.hp === th && w.hp < wh, 'on a 6 it is made against the caster: ' + (wh - w.hp));
    check(B.s.expected(w, fb, t) === 0, 'v2: a known carapace makes the spell worth nothing');
  }
  {
    const cells = {}; for (let x = 6; x <= 9; x++) cells[x + ',5'] = { hz: 'water' };
    const B = R2.board([[R2.pc('Fighter'), 12, 9]], [[R2.srd('Fire Elemental'), 5, 5]], { cells });
    const e = B.f[0], hp = e.hp;
    check(e.waterHurt && e.waterHurt.dice === '1d6', 'Water Susceptibility read: ' + JSON.stringify(e.waterHurt));
    B.s.moveAlong(e, [{ x: 6, y: 5 }, { x: 7, y: 5 }]);
    check(e.hp < hp, 'the fire elemental is hurt for each 5 ft in water: ' + (hp - e.hp));
    check(B.s.hzCost(e, e, B.s.hazardOn(8, 5, 1, 0)) > 0, 'v2: deep water costs it');
  }
}
section('The last of the SRD, 3: zones and light that go with a creature (Darkness Aura, Aberrant Ground, Vanish, Ignited Illumination)');
{
  const at = (s, x, y) => x + y * s.W;
  {
    const B = R2.board([[R2.pc('Fighter'), 7, 5], [R2.pc('Wizard'), 12, 5]], [[R2.srd('Darkmantle'), 6, 5]]);
    const d = B.f[0], a = d.actions.find(x => x.name === 'Darkness Aura');
    check(a && a.ext.zone.dark && a.ext.zone.follow && a.ext.conc && a.freq === '1/day', 'Darkness Aura read: a following magical darkness held by concentration, 1/day');
    check(B.s.v2ObscureValue(d, a, B.p[0], B.p, d.x, d.y) > 0, 'v2: the darkmantle (blindsight) gains from its darkness');
    const p = B.s.plan(d, a); B.s.spend(d, a); B.s.doAction(d, a, p);
    check(d.concentrating === a.id && B.s.T.mdark[at(B.s, 6, 5)] && !B.s.sees(B.p[0], d) && B.s.sees(d, B.p[0]), 'its own square is dark: the fighter cannot see it, it sees the fighter');
    B.s.moveAlong(d, [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }]);
    check(B.s.T.mdark[at(B.s, 3, 5)] && !B.s.T.mdark[at(B.s, 7, 5)], 'the darkness moves with it');
    B.s.endConcentration(d);
    check(!B.s.zones.length && !B.s.T.mdark, 'and goes when its concentration does');
  }
  {
    const M = R2.board([[R2.pc('Fighter'), 9, 5]], [[R2.srd('Gibbering Mouther'), 5, 5]]);
    M.s.auraZones();
    const mo = M.f[0], r0 = [M.s.T.rough[at(M.s, 7, 5)], M.s.T.rough[at(M.s, 9, 5)]];
    M.s.moveAlong(mo, [{ x: 6, y: 5 }, { x: 7, y: 5 }]);
    const r1 = [M.s.T.rough[at(M.s, 9, 5)], M.s.T.rough[at(M.s, 3, 5)]];
    M.s.kill(mo);
    check(r0[0] === 1 && r0[1] === 0 && r1[0] === 1 && r1[1] === 0 && M.s.T.rough[at(M.s, 9, 5)] === 0, 'Aberrant Ground: difficult ground within 10 ft, moving with the mouther, gone when it dies: ' + JSON.stringify([r0, r1]));
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 25, 5]], [[R2.srd('Magmin'), 6, 5]]); B.s.setLight('dark');
    const g = B.f[0], a = g.actions.find(x => x.name === 'Ignited Illumination');
    const dark = B.s.lightOn(g.x, g.y, 1), lightUp = B.s.v2GlowValue(g);
    B.s.doAction(g, a, { targets: [g] });
    check(dark === 0 && g.glow && B.s.lightOn(g.x, g.y, 1) === 2 && B.s.sees(B.p[0], g), 'Ignited Illumination: out at the start, lit by the bonus action (bright 10 ft)');
    check(lightUp < 0 && B.s.v2GlowValue(g) > 0, 'v2: lighting itself up for a fighter without darkvision costs it; putting it out is worth it');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 25, 5]], [[R2.srd("Will-o'-Wisp"), 3, 5]]); B.s.setLight('dark');
    const w = B.f[0], v = w.actions.find(x => x.name === 'Vanish'), lit = B.s.lightOn(5, 5, 1);
    B.s.spend(w, v); B.s.doAction(w, v, { targets: [w] });
    const hid = w.buffs.some(b => b.data.condition === 'Invisible') && B.s.lightOn(5, 5, 1) === 0;
    B.s.doAction(w, w.actions.find(x => x.name === 'Consume Life'), { targets: [B.p[0]] });
    check(lit === 2 && hid && !w.buffs.length && B.s.lightOn(5, 5, 1) === 2 && !w.concentrating, 'Vanish: the wisp and its light are invisible until it uses Consume Life (its concentration ends)');
  }
}
section('The last of the SRD, 4: moves and teleports (Arcane Prowl, Cloaked Flight, Hasten, Aquatic Charge, Reel, Deadly Leap, Whirlwind of Sand)');
{
  {
    const B = R2.board([[R2.pc('Fighter'), 9, 5], [R2.pc('Wizard'), 20, 5]], [[R2.srd('Sphinx of Lore'), 3, 5]]);
    const s = B.f[0], a = s.actions.find(x => x.name === 'Arcane Prowl');
    check(a.ext.legTeleport && a.ext.legMove === 30, 'Arcane Prowl read: a 30-ft teleport, then the Claw');
    const p = B.s.legTelePlan(s, a, B.s.v2Ctx(s, 0));
    check(p && p.dest && p.targets[0] === B.p[0] && Math.max(Math.abs(p.dest.x - 3), Math.abs(p.dest.y - 5)) <= 6, 'v2: it plans a landing within 30 ft from which the Claw reaches the fighter: ' + JSON.stringify(p && p.dest));
    s.legendaryLeft = 3; const hp = B.p[0].hp;
    B.s.bossLegendary = function (u) { const o = this.bossOptions(u, 2, u.legendaryLeft, null).find(z => z.a.name === 'Arcane Prowl'); return o ? { a: o.a, p: o.p } : null; };
    B.s.legendary(B.p[1]);
    check(s.x === p.dest.x && s.y === p.dest.y && B.s.events.some(e => /teleports 20 ft \(Arcane Prowl\)|teleports \d+ ft \(Arcane Prowl\)/.test(e.text)) && B.s.events.some(e => /Arcane Prowl, \d+ vs AC/.test(e.text)), 'played: it teleports, then claws (' + (hp - B.p[0].hp) + ' damage)');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 8, 5]], [[R2.srd('Adult Blue Dragon'), 3, 5]]), d = B.f[0];
    const cf = d.actions.find(x => x.name === 'Invisibility (Cloaked Flight)');
    check(cf && cf.target === 'self' && cf.ext.legMove === 40 && cf.ext.legAfter, 'Cloaked Flight read: Invisibility on itself, then a fly of half its Fly Speed (40 ft)');
    const o = B.s.bossOptions(d, 2, 3, null).find(z => z.a === cf);
    check(o && o.p.after && o.p.after.path && o.p.after.path.length > 0, 'v2: the boss tier prices the flight after it (away from the fighter)');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 20, 5]], [[R2.srd('Clay Golem'), 3, 5]]), g = B.f[0];
    const ok = B.s.bonusMoveOk(g); B.s.spend(g, B.s.bonusMoveAction(g));
    check(g.bonusMove === 'speed' && g.bonusMoveDis && ok && !B.s.bonusMoveOk(g), 'Hasten: a bonus Dash and Disengage at once, spent on its recharge');
  }
  {
    // "…or it makes three Slam attacks if it used Hasten this turn" (docs/ai-v2.md "Monsters that do weirder things", 1): trait word `used`
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Clay Golem'), 2, 5]]), g = B.f[0];
    const three = g.actions.find(x => x.name === 'Multiattack (3 Slam)');
    B.s.current = g; B.s.turnSeq = 7;
    const before = B.s.usable(g, three);
    const tp = B.s.v2Turn(g, B.s.speedOf(g), false);
    B.s.spend(g, B.s.bonusMoveAction(g));
    const after = B.s.usable(g, three);
    B.s.turnSeq = 8;
    check(three && JSON.stringify(three.ext.req) === '[{"used":"Hasten"}]' && !before && after && !B.s.usable(g, three), 'the three-Slam routine only in a turn it used Hasten');
    check(tp && tp.bonusMove && tp.off && tp.off.pl.a === three, 'v2: beside the fighter with Hasten ready, the golem takes Hasten for the three Slams: ' + (tp && tp.off && tp.off.pl.a.name));
  }
  {
    // temporary HP with a rider, on itself or an ally; a save action only on what it holds or charms; "it uses X and regains HP" (docs/ai-v2.md "Monsters that do weirder things", 2)
    const B = R2.board([[R2.pc('Fighter'), 6, 5]], [[R2.srd('Frost Giant'), 2, 5], [R2.srd('Aboleth'), 2, 9]]), g = B.f[0], ab = B.f[1], f = B.p[0];
    const wc = g.actions.find(x => x.name === 'War Cry'), cm = ab.actions.find(x => x.name === 'Consume Memories'), pd = ab.actions.find(x => x.name === 'Psychic Drain');
    check(wc && wc.condition === 'default' && wc.tempHP && wc.ext.withBuff && wc.ext.withBuff.condition === 'Attacks with Advantage' && wc.ext.range === 60, 'War Cry: temporary HP and Advantage for a round, on the giant or an ally');
    const pool = B.s.v2PoolFor(g, wc, B.s.v2Ctx(g, 0));
    B.s.doAction(g, wc, { targets: [g] });
    check(pool.indexOf(g) >= 0 && g.temp > 0 && g.buffs.some(b => b.data.condition === 'Attacks with Advantage'), 'the giant at full HP may take it itself, and gets both');
    check(cm && cm.ext.targetIf === 'heldOrCharmed' && !cm.riderEffect && pd && pd.ext.selfHeal === '1d10' && pd.ext.targetIf === 'heldOrCharmed', 'Consume Memories only on what it holds or charms (no Incapacitated rider); Psychic Drain is it again plus 1d10 HP');
    const ctx = B.s.v2Ctx(ab, 0), none = B.s.v2PoolFor(ab, cm, ctx).length;
    f.grappledBy = ab.uid; f.grappleInfo = { escapeDC: 14, name: 'Tentacle', range: 15 }; B.s.anyGrapple = true; ab.hp -= 30;
    const hp = ab.hp; B.s.doAction(ab, pd, { targets: [f] });
    check(none === 0 && B.s.v2PoolFor(ab, cm, B.s.v2Ctx(ab, 0)).length === 1 && ab.hp > hp, 'nothing to consume until the fighter is held; then Psychic Drain heals the aboleth');
  }
  {
    // a reaction as a foe starts its turn near it: Unnerving Gaze (docs/ai-v2.md "Monsters that do weirder things", 3)
    const B = R2.board([[R2.pc('Fighter'), 6, 5], [R2.pc('Wizard'), 20, 5]], [[R2.srd('Chain Devil'), 2, 5]]), d = B.f[0], f = B.p[0], w = B.p[1];
    const ug = d.actions.find(x => x.name === 'Unnerving Gaze');
    check(ug && ug.type === 'debuff' && ug.ext.trig && ug.ext.trig.on === 'turnStart' && ug.ext.trig.within === 30 && ug.ext.saveImmune && ug.ext.lasts === 'endTurn' && ug.buff.condition === 'Frightened',
      'Unnerving Gaze read: a Wisdom save as a foe starts its turn within 30 ft, Frightened until the end of that turn, immune after a success');
    B.s.tNearSetup(); const keep = B.s.saveRoll;
    B.s.saveRoll = () => ({ success: false, total: 1 }); B.s.current = f; f.turnNo = 3;
    B.s.trigFoes(f, 'turnStart');
    const fr = f.buffs.find(b => b.id === ug.id);
    B.s.endTurn(f);
    check(B.s.trigN && fr && fr.data.condition === 'Frightened' && !d.reaction && !f.buffs.some(b => b.id === ug.id), 'the fighter starts its turn 20 ft away: Frightened for that turn, then it ends; the devil spends its reaction');
    d.reaction = true; B.s.current = w; B.s.trigFoes(w, 'turnStart');
    check(d.reaction && !w.buffs.length, 'the wizard 90 ft away is out of its reach');
    B.s.saveRoll = () => ({ success: true, total: 30 }); B.s.current = f; B.s.trigFoes(f, 'turnStart');
    d.reaction = true; B.s.saveRoll = () => ({ success: false, total: 1 }); B.s.trigFoes(f, 'turnStart');
    B.s.saveRoll = keep;
    check(d.reaction && !f.buffs.some(b => b.id === ug.id), 'a fighter that saved once is immune to it after');
  }
  {
    // a long push and Prone: the turn the fighter cannot get back and swing is its whole DPR (docs/ai-v2.md "Monsters that do weirder things", 4)
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Young Bronze Dragon'), 2, 5]]), d = B.f[0], f = B.p[0];
    const rb = d.actions.find(x => x.name === 'Repulsion Breath'), W = d.v2P.w, ctx = B.s.v2Ctx(d, 0);
    const v1 = B.s.v2PushValue(d, rb, f, ctx), keep = W.pushTurns; W.pushTurns = 0;
    const v0 = B.s.v2PushValue(d, rb, f, ctx); W.pushTurns = keep;
    check(rb && rb.ext.onHit.push === 40 && v0 > 0 && Math.abs(v1 - 2 * v0) < 1e-6, `v2: pushed 40 ft and Prone, the fighter loses its turn (${v1.toFixed(1)}), not half of it (${v0.toFixed(1)})`);
  }
  {
    // Power Word Kill priced as a sure drop in v2Value's currency (docs/ai-v2.md "Monsters that do weirder things", 5)
    const B = R2.board([[R2.pc('Rogue'), 12, 5]], [[R2.srd('Lich'), 2, 5]]), l = B.f[0], r = B.p[0];
    const pwk = l.actions.find(x => x.name === 'Power Word Kill'), W = l.v2P.w, ctx = B.s.v2Ctx(l, 0);
    const o = B.s.v2Value(l, pwk, r, ctx), hp = B.s.kHp(l, r), kd = B.s.kDpr(l, r);
    const want = (Math.min(hp, 200) * (1 + kd / W.dprScale) * W.damage + (kd * W.killRounds + 5) * W.kill) * l.v2P.spell.gate;
    check(pwk && o.pKill === 1 && o.why === 'finish' && Math.abs(o.val - want) < 1e-6, `v2: Power Word Kill on the rogue (${Math.round(hp)} HP) is a sure drop: ${o.val.toFixed(1)}`);
  }
  {
    // the same five mechanics on made-up monsters (tests/statblocks/oddities-homebrew.txt, mindleech-homebrew.txt): read from their wording and
    // played with no code of their own (docs/ai-v2.md "Monsters that do weirder things", "How a new odd mechanic gets in")
    const one = f => Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', f), 'utf8')).monsters[0];
    const wl = one('oddities-homebrew.txt'), ml = one('mindleech-homebrew.txt');
    const act = (m, n) => m.actions.find(x => x.name === n);
    const howl = act(wl, 'Howl'), chop = act(wl, 'Ruinous Chop'), three = act(wl, 'Multiattack (3 Cleaver)');
    check(howl && howl.actionSlot === 1 && howl.target === 'self' && chop && JSON.stringify(chop.ext.req) === '[{"used":"Howl"}]' && three && JSON.stringify(three.ext.req) === '[{"used":"Howl"}]',
      'oddities: "only if it used Howl this turn" on a plain action and on a Multiattack alternative; Howl kept as a bonus action on itself');
    const drum = Parser.parse('Drum Ogre\nLarge Giant, Chaotic Evil\nAC 11\nHP 68 (8d10 + 24)\nSpeed 40 ft.\nCR 2 (XP 450; PB +2)\nActions\nGreatclub. Melee Attack Roll: +6, reach 5 ft. Hit: 13 (2d8 + 4) Bludgeoning damage.\n' +
      'Quake Slam. Melee Attack Roll: +6, reach 5 ft. Hit: 22 (4d8 + 4) Bludgeoning damage. The ogre can use this action only if it used War Drum this turn.\nBonus Actions\nWar Drum. The ogre beats its drum and the ground shakes.').monsters[0];
    const wd = drum && act(drum, 'War Drum');
    check(wd && wd.actionSlot === 1 && wd.target === 'self' && JSON.stringify(act(drum, 'Quake Slam').ext.req) === '[{"used":"War Drum"}]', 'oddities: a gate whose own effect is not read is kept, so the action that waits on it can be played');
    const rb = act(wl, 'Rallying Bellow'), we = act(wl, 'Word of Ending'), gr = act(wl, 'Gale Roar'), ds = act(wl, 'Dread Stare');
    check(rb && rb.tempHP && rb.condition === 'default' && rb.ext.range === 30 && rb.ext.withBuff.condition === 'Attacks with Advantage', 'oddities: a temporary-HP gift on itself or an ally, its rider kept');
    check(we && we.ext.hpGate && we.ext.hpGate.max === 60 && we.ext.hpGate.kill && we.ext.hpGate.dice === '6d6', 'oddities: "if the target has 60 Hit Points or fewer, it dies" is an HP line with no save');
    check(gr && gr.ext.onHit.push === 50 && gr.ext.prone && ds && ds.ext.trig.on === 'turnStart' && ds.ext.saveImmune && ds.ext.lasts === 'endTurn', 'oddities: a 50-ft push with Prone; a save reaction as a foe starts its turn');
    const mr = act(ml, 'Mind Rend'), fe = act(ml, 'Feast');
    check(mr && mr.ext.targetIf === 'grappled' && fe && fe.actionSlot === 2 && fe.ext.selfHeal === '2d6' && fe.ext.targetIf === 'grappled', 'oddities: a drain only on what it holds; a legendary "uses Mind Rend and regains HP"');
    const B = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 12, 5]], [[R2.ready(JSON.parse(JSON.stringify(wl)), 'gloomfang'), 2, 5]]), w = B.f[0], f = B.p[0];
    const o = B.s.v2Value(w, w.actions.find(x => x.name === 'Word of Ending'), f, B.s.v2Ctx(w, 0));
    check(o.pKill === 1 && f.hp <= 60, 'v2: Word of Ending on the fighter is a sure drop');
    B.s.spend(w, w.actions.find(x => x.name === 'Word of Ending'));       // its one use gone (a sure kill beats the rest)
    B.s.current = w; B.s.turnSeq = 9;
    const tp = B.s.v2Turn(w, B.s.speedOf(w), false);
    check(tp && tp.preBonus && tp.preBonus.name === 'Howl' && tp.off && tp.off.pl.a.ext.req, 'v2: beside the fighter it takes Howl first for a gated action: ' + (tp && tp.off && tp.off.pl.a.name));
    const gv = w.actions.find(x => x.name === 'Gale Roar'), W = w.v2P.w, ctx = B.s.v2Ctx(w, 0), v1 = B.s.v2PushValue(w, gv, f, ctx), keep = W.pushTurns;
    W.pushTurns = 0; const v0 = B.s.v2PushValue(w, gv, f, ctx); W.pushTurns = keep;
    check(v0 > 0 && Math.abs(v1 - 2 * v0) < 1e-6, 'v2: the 50-ft push and Prone costs the fighter its turn');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 20, 5]], [[R2.srd('Sahuagin Warrior'), 3, 5], [R2.srd('Sahuagin Warrior'), 3, 8]], { cells: { '3,5': { hz: 'water' } } });
    check(B.f[0].bonusMove === 40 && B.s.bonusMoveOk(B.f[0]) && !B.s.bonusMoveOk(B.f[1]), 'Aquatic Charge: its swim speed more as a bonus action, only from deep water');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 8, 5]], [[R2.srd('Ettercap'), 3, 5]]), e = B.f[0], f = B.p[0];
    const ws = e.actions.find(x => x.name === 'Web Strand'), r = e.actions.find(x => x.name === 'Reel');
    check(B.s.v2ReelValue(e, r, B.s.v2Ctx(e, 0)) === -Infinity, 'v2: nothing to reel in while nobody is webbed');
    B.s.addBuff(f, e, ws, { condition: 'Restrained', duration: 'entire encounter' });
    const v = B.s.v2ReelValue(e, r, B.s.v2Ctx(e, 0));
    B.s.doAction(e, r, { targets: [e] });
    check(v > 0 && B.s.dist(e, f) === 5, 'Reel: the ettercap pulls the webbed fighter 20 ft to it (worth its bite and claw: ' + Math.round(v) + ')');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 9, 5]], [[R2.srd('Roper'), 3, 5]]), ro = B.f[0], f = B.p[0];
    const m = ro.actions.find(x => /^Multiattack/.test(x.name));
    f.grappledBy = ro.uid; f.grappleInfo = { escapeDC: 14, name: 'Tentacle', range: 60 }; B.s.anyGrapple = true;
    B.s.routineStep(ro, m, m.ext.steps[0]);
    check(m.ext.steps[0].act === 'Reel' && m.ext.steps[0].at === 2 && B.s.dist(ro, f) === 5 && f.grappledBy === ro.uid, 'the roper\'s routine reels in what its tentacles hold after the two Tentacle swings');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 6, 5]], [[R2.srd('Bulette'), 3, 5]]), bu = B.f[0], f = B.p[0];
    const dl = bu.actions.find(x => x.name === 'Deadly Leap'); B.s.saveRoll = () => ({ success: true, total: 30 });
    B.s.resolveAttackAction(bu, dl, [f], {});
    check(dl.ext.savedPush && f.x === 7, 'Deadly Leap: a creature that saves is pushed 5 ft away');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 14, 5]], [[R2.srd('Mummy Lord'), 3, 5]]), mu = B.f[0];
    const w = mu.actions.find(x => x.name === 'Whirlwind of Sand');
    check(w.ext.reactHop && w.ext.reactHop.ft === 60 && w.ext.reactHop.cond.condition === 'Blinded', 'Whirlwind of Sand read: +2 AC, a 60-ft teleport, Blinded beside where it lands');
    B.s.reactShieldDo({ total: 20, ac: 18, d: 10, att: B.p[0], tgt: mu, a: B.p[0].actions[0] }, mu, w);
    const bl = B.p[1].buffs.some(b => b.data.condition === 'Blinded') && !B.p[0].buffs.length;
    check(B.s.dist(mu, B.p[1]) <= 5 && bl, 'it lands beside the wizard (the fighter is left behind) and blinds it');
    mu.turnNo = (mu.turnNo || 0) + 1; B.s.endTurn(mu);
    check(!B.p[1].buffs.length, 'the blindness ends with the mummy\'s next turn');
  }
}
section('The last of the SRD, 5: swallows, the actions a routine uses each turn, Roar in order, corroding gear');
{
  const sw = (n, nm) => R2.srd(n).actions.find(x => x.name === (nm || 'Swallow'));
  const kr = sw('Kraken'), rh = sw('Remorhaz'), be = sw('Behir'), toad = sw('Giant Toad'), frog = sw('Giant Frog');
  check(kr.useSaves && kr.ext.saveAbility === 'dex' && kr.dpr === '3d8 + 10' && kr.ext.damageType === 'piercing' && kr.ext.targetIf === 'grappled' && kr.ext.swallow.when === 'victim' && kr.ext.swallow.capacity === 4,
    'Kraken: a Dexterity save on a creature it holds, 3d8 + 10 piercing now, 7d6 acid at the start of the swallowed creature\'s turns, four at a time: ' + JSON.stringify([kr.dpr, kr.ext.swallow]));
  check(be.ext.saveAbility === 'dex' && be.toHit === 18 && be.dpr === '0', 'Behir: its Dexterity DC 18 save (not the regurgitation\'s Constitution DC 14), no damage until it digests');
  check(JSON.stringify(rh.ext.swallow.parts) === JSON.stringify([{ dice: '3d6', type: 'acid' }, { dice: '3d6', type: 'fire' }]) && !rh.ext.swallow.when, 'Remorhaz: acid and fire, at the start of its turns');
  check(toad.ext.swallow.when === 'end' && frog.ext.swallow.when === 'end' && frog.ext.swallow.once && !toad.ext.swallow.once, 'Giant Toad: at the end of its turns; Giant Frog: once, at the end of its next turn, then it disgorges');
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Remorhaz'), 2, 5]]), r = B.f[0], F = B.p[0];
    F.dmgImmune = ['fire']; F.swallowedBy = r.uid; F.swallowInfo = rh.ext.swallow; F.onBoard = false; r.inside = [F.uid];
    const hp = F.hp, at = B.s.events.length; B.s.digestOne(r, F);
    check(F.hp < hp && B.s.events.slice(at).some(e => /digests Fighter/.test(e.text)), 'the Remorhaz digests in acid and fire, each part its own damage (' + (hp - F.hp) + ')');
  }
  {
    const B = R2.board([[R2.pc('Wizard'), 4, 5]], [[R2.srd('Giant Frog'), 3, 5]]), g = B.f[0], W = B.p[0];
    W.swallowedBy = g.uid; W.swallowInfo = frog.ext.swallow; W.onBoard = false; g.inside = [W.uid]; W.hp = W.maxHp;
    g.turnNo = 1; B.s.endTurn(g);
    check(W.hp < W.maxHp && !W.swallowedBy && W.onBoard && W.buffs.some(b => b.data.condition === 'Prone'), 'the Giant Frog\'s swallow: acid at the end of its turn, then it spits the wizard out Prone');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Giant Toad'), 2, 5]]), g = B.f[0], F = B.p[0];
    const a = g.actions.find(x => x.name === 'Swallow');
    const v0 = B.s.v2Value(g, a, F, B.s.v2Ctx(g, 0)).val;
    F.grappledBy = g.uid; F.grappleInfo = { escapeDC: 13, name: 'Bite', range: 5 };
    check(B.s.v2Value(g, a, F, B.s.v2Ctx(g, 0)).val > v0, 'v2: a swallow on a creature it holds is worth its digestion too (srd.swallow)');
  }
  // the routine's other actions
  const ma = n => R2.srd(n).actions.find(x => /^Multiattack/.test(x.name) && x.ext.steps);
  const st = n => JSON.stringify(ma(n).ext.steps);
  check(st('Doppelganger') === '[{"act":"Unsettling Visage","at":2}]' && st('Mummy') === '[{"act":"Dreadful Glare","at":2}]' && st('Behir') === '[{"act":"Constrict","at":1}]',
    'routines that "use" an action play it each turn after their swings (Unsettling Visage, Dreadful Glare, Constrict), not once before the fight');
  check(JSON.stringify(ma('Kraken').ext.steps[0].acts) === '["Fling","Lightning Strike","Swallow"]' && JSON.stringify(ma('Rust Monster').ext.steps[0]) === '{"act":"Antennae","acts":["Antennae"],"n":2,"at":1}'
    && ma('Succubus').ext.steps[0].acts[0] === 'Dominate Person (Charm)' && ma('Glabrezu').ext.steps[0].acts.indexOf('Power Word Stun') >= 0,
    'one of several ("Fling, Lightning Strike, or Swallow"), twice ("Antennae twice"), by the name of the spell it casts (Charm), any spell ("Pummel or Spellcasting")');
  check(!R2.srd('Planetar').actions.some(x => x.ext && x.ext.steps) && R2.srd('Adult Red Dragon').actions.every(x => !x.ext || !x.ext.steps),
    '"…or uses Holy Burst twice" is a routine of its own, "can replace one attack with" a swap, neither a step');
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 5, 6]], [[R2.srd('Doppelganger'), 3, 5]]), d = B.f[0];
    const m = ma('Doppelganger'), mm = d.actions.find(x => x.name === m.name), uv = d.actions.find(x => x.name === 'Unsettling Visage');
    d.turnNo = 1; B.s.current = d;
    B.s.spend(d, mm); B.s.doAction(d, mm, { targets: [B.p[0]] });
    const used = B.s.events.some(e => /unleashes Unsettling Visage|Unsettling Visage, DC 12/.test(e.text));
    const at = B.s.events.length; B.s.doAction(d, mm, { targets: [B.p[0]] });
    check(used && !B.s.usable(d, uv) && !B.s.events.slice(at).some(e => /Unsettling Visage/.test(e.text)), 'the doppelganger\'s routine uses Unsettling Visage while it is recharged, then swings without it');
    check(B.s.v2StepValue(d, mm, B.p[0], B.s.v2Ctx(d, 0)) === 0, 'v2: a spent step adds nothing to the routine');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Sphinx of Valor'), 2, 5]]), s = B.f[0];
    const r = n => s.actions.find(x => x.name === n + ' Roar');
    const ok0 = [B.s.usable(s, r('First')), B.s.usable(s, r('Second')), B.s.usable(s, r('Third'))];
    B.s.spend(s, r('First'));
    const ok1 = [B.s.usable(s, r('First')), B.s.usable(s, r('Second')), B.s.usable(s, r('Third'))];
    check(JSON.stringify(ok0) === '[true,false,false]' && JSON.stringify(ok1) === '[false,true,false]' && JSON.stringify(ma('Sphinx of Valor').ext.steps[0].acts) === '["First Roar","Second Roar","Third Roar"]',
      'Roar (3/Day): First, Second, Third Roar share its uses, in that order; its routine uses the next one');
  }
  // corroding gear
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Gray Ooze'), 3, 5]]), F = B.p[0], o = B.f[0];
    const a = F.actions.find(x => /^Longsword/.test(x.name));
    const p0 = B.s.hitChance(F, o, a);
    B.s.R = (() => { const g = () => 0.99; g.d = n => n; return g; })();
    o.hp = o.maxHp = 500;
    B.s.attackOnce(F, a, o, {});
    check(F.gear && B.s.gearPen(F, a) === 1 && B.s.hitChance(F, o, a) < p0, 'Corrosive Form: the fighter\'s longsword corrodes on a hit (-1 to its attack rolls, which the AI sees)');
    F.gear.w[a.name].pen = 5;
    check(!B.s.usable(F, a) && B.s.usable(F, F.actions.find(x => /Crossbow/.test(x.name))), 'at -5 the longsword is destroyed; its crossbow still shoots');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Black Pudding'), 2, 5]]), F = B.p[0], o = B.f[0];
    const ls = F.actions.find(x => /^Longsword/.test(x.name)), a = Object.assign({}, ls, { name: 'Mace', ext: Object.assign({}, ls.ext, { damageType: 'bludgeoning' }) });   // it is immune to slashing
    B.s.R = (() => { const g = () => 0.99; g.d = n => n; return g; })();
    const hp = F.hp; B.s.attackOnce(F, a, o, {});
    check(F.hp < hp && B.s.gearPen(F, a) === 1, 'Black Pudding: a melee hit also costs the attacker 1d8 acid');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Rust Monster'), 3, 5]]), F = B.p[0], r = B.f[0];
    const an = r.actions.find(x => x.name === 'Antennae');
    B.s.saveRoll = () => ({ success: false, total: 1 });
    const ls = F.actions.find(x => /^Longsword/.test(x.name)), k = B.s.v2CorrodeKind(r, F);
    check(k && k.kind === 'weapon' && k.w === ls && B.s.v2CorrodeValue(r, an, F, B.s.v2Ctx(r, 0)) > 0, 'v2: the rust monster goes for the fighter\'s longsword (it hurts its side more than the armor) and prices it');
    B.s.corrodeDo(r, an, [F]);
    check(B.s.gearPen(F, ls) === 1, 'Antennae: a failed save corrodes it');
    const W = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Rust Monster'), 3, 5], [R2.srd('Wolf'), 5, 5]]);
    check(W.s.v2CorrodeKind(W.f[0], W.f[1]) === null, 'a wolf (a bite, natural armor) gives it nothing to corrode');
    const ra = r.actions.find(x => x.name === 'Reflexive Antennae');
    B.s.trigN = true; r.reaction = true;
    B.s.trigStrike(r, F, 'hit', { melee: true });
    check(ra.actionSlot === 4 && ra.ext.trig.on === 'hit' && B.s.gearPen(F, ls) === 2 && !r.reaction, 'Reflexive Antennae: a hit on it sets off Antennae on the attacker');
  }
}
section('The last of the SRD, 5b: attaching (Crush)');
{
  const cr = R2.srd('Darkmantle').actions.find(x => x.name === 'Crush'), A = cr.ext.attach;
  check(A && A.only && A.adv && A.dc === 13 && A.ability === 'str' && A.cond.name === 'Blinded' && A.cond.maxSize === 'Medium' && A.cond.needAdv && !cr.riderEffect,
    'Crush: attaches on a hit, attacks only the target with Advantage, a Medium or smaller one is Blinded if the hit had Advantage; DC 13 Strength to pull it off (not a save)');
  check(!R2.srd('Stirge').actions[0].ext.attach && !R2.srd('Cloaker').actions[0].ext.attach, 'the Stirge and the Cloaker keep their own reading');
  const B = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 4, 7]], [[R2.srd('Darkmantle'), 3, 5]]), F = B.p[0], W = B.p[1], d = B.f[0];
  const c = d.actions.find(x => x.name === 'Crush');
  B.s.R = (() => { const g = () => 0.99; g.d = n => n; return g; })();
  B.s.attackOnce(d, c, F, {});
  check(d.attachedTo === F.uid && B.s.speedOf(d) === 0 && !F.buffs.some(b => b.data.condition === 'Blinded'), 'a hit without Advantage: it attaches, its speed is 0, the fighter is not covered');
  check(B.s.v2PoolFor(d, c, B.s.v2Ctx(d, 0)).every(t => t === F) && B.s.attackRoll(d, F, c).adv, 'attached: only the fighter is a target, with Advantage');
  B.s.attackOnce(d, c, F, {});
  check(F.buffs.some(b => b.data.condition === 'Blinded'), 'the next hit (with Advantage) covers it: Blinded');
  B.s.moveAlong(F, [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }]);
  check(B.s.dist(d, F) <= 5 && d.reaction, 'the fighter walks off: it comes along, with no opportunity attack');
  B.s.R = (() => { const g = () => 0.99; g.d = n => n; return g; })();
  check(B.s.v2ManActs(F).some(a => a.man === 'detach') && B.s.v2DetachValue(F, d, B.s.v2Ctx(F, 0)) > 0, 'the fighter may spend its action to pull it off, and it is worth something');
  B.s.manDo(F, B.s.v2ManActs(F).find(a => a.man === 'detach'), { targets: [d] });
  check(!d.attachedTo && !F.buffs.some(b => b.data.condition === 'Blinded') && B.s.speedOf(d) > 0, 'pulled off: no longer Blinded, the darkmantle moves again');
  B.s.attackOnce(d, c, W, {});
  B.s.damage(d, W, 999, { type: 'force' });
  check(!d.attachedTo, 'its target down: it lets go');
}
section('The last of the SRD, 5b: Berserk (the golems)');
{
  const fg = R2.srd('Flesh Golem'), cg = R2.srd('Clay Golem');
  check(fg.ext.berserk && fg.ext.berserk.die === 6 && fg.ext.berserk.on === 6 && fg.ext.berserk.untilHealed && cg.ext.berserk, 'both golems read Berserk (1d6, on a 6, until no longer Bloodied)');
  const B = R2.board([[R2.pc('Fighter'), 9, 5]], [[R2.srd('Flesh Golem'), 4, 5], [R2.srd('Wolf'), 6, 5]]), F = B.p[0], g = B.f[0], w = B.f[1];
  B.s.R = (() => { const r = () => 0.99; r.d = n => n; return r; })();
  B.s.berserkTick(g);
  check(!g.berserkOn, 'not Bloodied: no roll');
  g.hp = Math.floor(g.maxHp / 2); B.s.berserkTick(g);
  check(g.berserkOn && B.s.berserkFoe(g) === w, 'Bloodied, a 6: berserk; the nearest creature is its ally the wolf');
  const ctx = B.s.v2Ctx(g, 30);
  check(ctx.foes.length === 1 && ctx.foes[0] === w && !ctx.myTeam.includes(w), 'its AI fights only the wolf');
  B.s.turn(g);
  check(B.s.events.some(e => /Flesh Golem/.test(e.text) && /Wolf/.test(e.text) && /hit|miss|attack/i.test(e.text)), 'on its turn it attacks the wolf');
  g.hp = g.maxHp; B.s.berserkTick(g);
  check(!g.berserkOn, 'healed above Bloodied: no longer berserk');
}
section('The last of the SRD, 5b: Luring Song');
{
  const ls = R2.srd('Harpy').actions.find(x => x.name === 'Luring Song');
  check(ls.buff.condition === 'Incapacitated' && ls.ext.also.join() === 'Charmed' && ls.ext.conc && ls.ext.targetTypes.join() === 'humanoid,giant' && ls.ext.lure && ls.ext.saveOnDamage === 'other',
    'Luring Song: Charmed and Incapacitated, held by concentration, Humanoids and Giants only, pulls toward the harpy, a save on damage from anyone else');
  const B = R2.board([[R2.pc('Fighter'), 12, 5]], [[R2.srd('Harpy'), 2, 5], [R2.srd('Wolf'), 2, 8]]), F = B.p[0], h = B.f[0], w = B.f[1];
  B.s.addBuff(F, h, ls, ls.buff);
  const b = F.buffs[0]; b.dc = 11;
  check(B.s.charmedBy(F, h) && B.s.incap(F), 'it is Charmed by the harpy and Incapacitated');
  const d0 = B.s.dist(F, h);
  B.s.R = (() => { const r = () => 0.01; r.d = () => 1; return r; })();      // it fails its end-of-turn save
  B.s.turn(F);
  check(B.s.dist(F, h) < d0 && B.s.events.some(e => /drawn toward Harpy/.test(e.text)) && F.buffs.includes(b), 'on its turn it walks toward the harpy');
  B.s.R = (() => { const r = () => 0.99; r.d = n => n; return r; })();
  B.s.damage(h, F, 3, { type: 'slashing' });
  check(F.buffs.includes(b), 'damage from the harpy: no new save');
  B.s.damage(w, F, 3, { type: 'piercing' });
  check(!F.buffs.includes(b), 'damage from the wolf: it saves and is free');
}
section('The last of the SRD, 5b: Rotting Fist');
{
  const rf = R2.srd('Mummy Lord').actions.find(x => /Rotting Fist/.test(x.name) && x.actionSlot === 0), cu = rf.ext.onHit && rf.ext.onHit.curse;
  check(cu && cu.noHeal && cu.noLongRest && cu.hpMaxDaily === '3d6' && cu.dust, 'the Mummy Lord\'s Rotting Fist (and its Multiattack): a curse, no healing, no long rest, 3d6 off the maximum a day, dust at 0');
  const mc = R2.srd('Mummy').actions.find(x => /Rotting Fist/.test(x.name)).ext.onHit.curse;
  check(mc && mc.noHeal && !mc.noLongRest && mc.hpMaxDaily === '3d6' && mc.dust, 'the Mummy\'s: a long rest still counts, its maximum does not come back');
  const B = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Cleric'), 4, 7]], [[R2.srd('Mummy'), 3, 5]]), F = B.p[0], C = B.p[1], m = B.f[0];
  const fist = Object.assign({}, m.actions.find(x => /Rotting Fist/.test(x.name)), { targets: 1 });
  B.s.R = (() => { const r = () => 0.99; r.d = n => n; return r; })();
  F.maxHp = F.hp = 200;
  B.s.attackOnce(m, fist, F, {});
  const hp = F.hp; B.s.heal(C, F, 10);
  check(F.curse && F.hp === hp, 'hit: cursed, a heal does nothing');
  const v0 = B.s.v2Value(m, fist, F, B.s.v2Ctx(m, 0)).val, v1 = B.s.v2Value(m, fist, C, B.s.v2Ctx(m, 0)).val;
  check(v1 > 0 && v0 > 0, 'v2 prices the curse on a creature not yet cursed');
  C.hp = 3; B.s.attackOnce(m, fist, C, {});
  check(C.dead && C.dust && !B.s.revivable('party').includes(C), 'the cleric dropped to 0 by it: dust, no death saves, no Revivify');
}
section('The last of the SRD, 6: a routine\'s swap for another action, Bubble Dash, Adhesive on a grab');
{
  const nm = (n, re) => R2.srd(n).actions.find(x => re.test(x.name));
  const li = nm('Lion', /then Roar/), yb = nm('Young Brass Dragon', /then Sleep Breath/), ag = nm('Adult Gold Dragon', /then /), on = nm('Oni', /then /);
  check(li && li.targets === 1 && li.ext.steps[0].act === 'Roar' && li.ext.steps[0].at === 1, 'Lion: one Rend, then Roar in place of the other');
  check(yb && yb.targets === 1 && yb.ext.steps[0].at === 1, 'Young Brass Dragon: "replace two attacks" leaves one Rend, then Sleep Breath');
  check(ag && ag.targets === 2 && ag.ext.steps[0].acts.join() === 'Guiding Bolt,Weakening Breath', 'Adult Gold Dragon: "(A) Spellcasting to cast Guiding Bolt (level 2 version) or (B) Weakening Breath"');
  check(on && on.ext.steps[0].acts.length >= 2, 'Oni: "a use of Spellcasting" is any of its spells');
  check(!R2.srd('Wererat, Human Form').actions.some(x => /then /.test(x.name)), 'a werecreature\'s humanoid form has no Bite to swap in: nothing added');
  const s = R2.srd('Seahorse');
  check(s.ext.dashFree && s.ext.dashFree.in === 'water', 'Seahorse: Bubble Dash, a Dash that provokes nothing underwater');
  const M = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Mimic'), 5, 5]]), F = M.p[0], mi = M.f[0];
  M.s.R = (() => { const r = () => 0.01; r.d = () => 1; return r; })();
  M.s.manDo(F, F.manActs.find(a => a.man === 'shove'), { targets: [mi], one: true });
  check(F.grappledBy === mi.uid, 'Mimic: a Shove touches it, and the fighter is stuck (Adhesive)');
}
section('The last of the SRD, 5b: Burst of Ingenuity, Confer Fire Resistance, the copper dragon\'s Mind Jolt');
{
  const ac = R2.srd('Ancient Copper Dragon');
  const mj = ac.actions.find(x => /Mind Jolt/.test(x.name));
  check(mj && !ac.actions.some(x => /^Spike/.test(x.name)) && (mj.dpr.match(/d8/g) || []).length === 4 && mj.dpr.indexOf('3d8') === 0,
    'Ancient Copper Dragon: the source\'s split "Spike (level 5 version)" is Mind Jolt\'s version (6d8), not an entry of its own');
  const nm = R2.srd('Nightmare');
  check(nm.ext.riderResist && nm.ext.riderResist.join() === 'fire', 'Nightmare: Confer Fire Resistance → riderResist fire');
  {
    const hag = R2.srd('Night Hag'); hag.ext.rides = { id: 'x', ctl: 'controlled' };
    const M = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Nightmare'), 10, 5], [hag, 10, 5]]);
    M.f[1].tpl.ext.rides.id = M.f[0].tplId; M.s.mountSetup();
    const H = M.f[1], on = H.mountedOn === M.f[0].uid, r1 = H.buffs.some(b => (b.resist || []).indexOf('fire') >= 0);
    M.s.dismount(H, 'test');
    check(on && r1 && !H.buffs.some(b => (b.resist || []).indexOf('fire') >= 0), 'a night hag on it resists fire; off it, no longer');
  }
  const bi = R2.srd('Sphinx of Wonder').actions.find(x => x.name === 'Burst of Ingenuity');
  check(bi && bi.actionSlot === 4 && bi.ext.boost.add === 2 && bi.ext.boost.within === 30 && bi.ext.boost.others, 'Burst of Ingenuity: a reaction adding 2 to a save or check within 30 ft');
  const B = R2.board([[R2.pc('Wizard'), 9, 5]], [[R2.srd('Sphinx of Wonder'), 3, 5], [R2.srd('Ogre'), 4, 5]]), s = B.f[0], o = B.f[1];
  B.s.anyBoost = true;
  const t1 = B.s.reactBoost(o, 12, 13, 'save', 20);
  check(t1 === 14 && !s.reaction, 'the ogre fails a save by 1: the sphinx adds 2 and it passes');
  s.reaction = true;
  check(B.s.reactBoost(o, 10, 13, 'save', 20) === 10 && s.reaction, 'short by 3: it keeps its reaction');
}
}
/* docs/ai-v2.md "SRD warnings": nothing the app ships raises "possible issues" (the format check's word lists fell behind the engine once) */
if (part('gaps')) {
section('SRD warnings: no shipped creature raises a format warning, and a day with every SRD monster passes the schema check');
{
  // the app's own page (tests/smoke.js): the format check, the importer's clean-up and the export are the ones a visitor runs
  const res = require('./smoke.js').loadSite().run(`(() => {
    const all = SRD_MONSTERS.map(s => { const m = StatblockParser.parse(s.text).monsters[0]; finishParsed([m]); return m; });
    const bad = all.concat(PARTY_PLAYERS, CLASS_BUILDS.map(b => b.creature || b)).map(m => [m.name, validateMonster(m)]).filter(x => x[1].length);
    const day = checkRealSchema({ updated: 1, name: 'all', players: PARTY_PLAYERS.map(exportCreature), encounters: all.map(exportCreature).reduce((l, m, i) => { if (i % 50 === 0) l.push({ monsters: [], playersSurprised: false, monstersSurprised: false }); l[l.length - 1].monsters.push(m); return l; }, []) });   // fights of 50: one side holds at most sideCap() (60)
    return { n: all.length, bad: bad.map(x => x[0] + ': ' + x[1][0]), ok: day.ok, errors: day.errors.slice(0, 5) };
  })()`);
  check(res.n === 341 && !res.bad.length, 'no SRD, built-in or class-roster creature raises a warning: ' + res.bad.slice(0, 5).join(' || '));
  check(res.ok && !res.errors.length, 'the plain export of all of them passes checkRealSchema: ' + res.errors.join(' || '));
}
section('SRD warnings: flat damage, a hit that does no damage, an at-will "casts X", notes another reader replaced, unblockable auras');
{
  const act = (m, n) => m.actions.find(a => a.name === n), noted = (m, re) => (m._notes || []).some(x => re.test(x));
  const bite = act(R2.srd('Badger'), 'Bite');
  check(bite.dpr === '1' && bite.ext.damageType === 'piercing', 'Badger: "Hit: 1 Piercing damage" is read, typed: ' + bite.dpr + ' ' + bite.ext.damageType);
  check(act(R2.srd('Spider'), 'Bite').dpr === '1 + 1d4', 'Spider: the flat piercing damage stays beside the poison dice');
  const rp = R2.srd('Roper');
  check(!noted(rp, /no damage found/) && act(rp, 'Multiattack (2 Tentacle, 2 Bite)').dpr === 8.75, 'Roper: the Tentacle does no damage (two bites of 17.5 over four swings)');
  const step = act(R2.srd('Cloud Giant'), 'Misty Step'), gaze = act(R2.srd('Lich'), 'Frightening Gaze');
  check(step && step.actionSlot === 1 && step.ext.teleport === 30, 'Cloud Giant: Misty Step is its bonus action');
  check(gaze && gaze.actionSlot === 2 && gaze.buff.condition === 'Frightened' && gaze.ext.legOnce, 'Lich: Frightening Gaze casts Fear as a legendary action');
  {
    const wisp = R2.srd('Will-o\'-Wisp'), c = act(wisp, 'Consume Life');
    check(c && c.type === 'debuff' && c.actionSlot === 1 && c.saveDC === 10 && c.ext.consume.heal === '3d6' && c.ext.targetIf === 'down', 'Will-o\'-Wisp: Consume Life finishes a downed creature, it is no free heal');
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[wisp, 5, 5]]), s = B.s, w = B.f[0], p = B.p[0], cl = w.actions.find(x => x.name === 'Consume Life');
    w.hp = 5;
    check(!s.usable(w, cl), 'not usable while everyone is up');
    s.downPC(p);
    w.v2P = w.v2P || {}; w.v2P.finishDowned = 'always';
    check(s.usable(w, cl) && s.v2PoolFor(w, cl, {}).length === 1, 'usable on the downed fighter');
    s.R = (() => { const r = () => 0.01; r.d = () => 1; return r; })();
    s.doAction(w, cl, { dest: { x: w.x, y: w.y }, path: [], targets: [p] });
    check(p.dead && w.hp > 5, 'a failed save: the fighter dies and the wisp regains hit points: ' + [p.dead, w.hp]);
  }
  {
    const fe = R2.srd('Fire Elemental'), au = act(fe, 'Fire Aura');
    check(au.ext.noSave === true && !noted(fe, /so it doesn't always hit/), 'Fire Elemental: Fire Aura has no save');
    const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[fe, 5, 5]]), s = B.s, p = B.p[0], e = B.f[0], hp = p.hp;
    s.record = true;
    s.resolveAttackAction(e, e.actions.find(x => x.name === 'Fire Aura'), [p], { aura: true });
    check(p.hp < hp, 'the aura burns the fighter with nothing rolled: ' + [hp, p.hp]);
  }
  check(!noted(R2.srd('Rust Monster'), /left out/) && !noted(R2.srd('Sprite'), /left out/), 'no "left out" note for an entry another reader took (Antennae) or one with no fight effect (Heart Sight)');
  check(['Seahorse', 'Shrieker Fungus'].every(n => noted(R2.srd(n), /nothing to attack with/) && !noted(R2.srd(n), /add them in the editor/)), 'Seahorse and Shrieker Fungus say they have nothing to attack with');
}
/* docs/ai-v2.md "Burning and jumps": Burning (1d4 fire at the start of each turn until put out: an action and Prone, or deep water) */
section('Burning: the reader, the rule, putting it out, the AI');
{
  const act = (m, re) => m.actions.find(a => re.test(a.name)), noted = (m, re) => (m._notes || []).some(x => re.test(x));
  const fe = R2.srd('Fire Elemental'), mg = R2.srd('Magmin'), bd = R2.srd('Barbed Devil');
  check(act(fe, /Burn/).ext.onHit && act(fe, /Burn/).ext.onHit.burning === true, 'Fire Elemental: a Burn hit sets a creature alight');
  check(act(fe, /^Fire Aura/).ext.burns === true && act(fe, /^Fire Aura/).ext.ignite === true, 'Fire Aura: each creature in it starts burning, and the fuel it covers');
  check(act(mg, /^Touch/).ext.onHit.burning === true && noted(mg, /starts burning/), 'Magmin: Touch sets a creature alight, and says so');
  check(!act(bd, /Hurl Flame/).ext.onHit || !act(bd, /Hurl Flame/).ext.onHit.burning, 'Barbed Devil: Hurl Flame burns only objects');
  check(noted(bd, /only objects start burning/), 'Barbed Devil: the note says only objects burn');
  const B = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 20, 5]], [[R2.srd('Fire Elemental'), 5, 5]]), s = B.s, p = B.p[0], w = B.p[1], e = B.f[0];
  s.resolveAttackAction(e, e.actions.find(x => x.name === 'Fire Aura'), [p], { aura: true });
  const b = p.buffs.find(x => x.id === 'burning');
  check(s.burning(p) && b && b.dot === '1d4' && /fire/.test(b.dtype), 'the aura sets the fighter alight: 1d4 fire a turn: ' + JSON.stringify(b && [b.dot, b.dtype]));
  check(!s.setBurning(p, e) && p.buffs.filter(x => x.id === 'burning').length === 1, 'one fire at a time');
  check(!s.setBurning(e, p), 'a creature immune to fire does not burn');
  const hp = p.hp;
  s.turn(p);
  check(p.hp < hp || !s.burning(p), 'it burns at the start of its turn (or it put the fire out): ' + [hp, p.hp]);
  s.setBurning(w, e);
  const vFar = s.v2ExtinguishValue(w, s.v2Ctx(w, 30)), vNear = s.v2ExtinguishValue(p, s.v2Ctx(p, 30));
  check(vFar > 0, 'putting out the flames is worth something with no burner in reach: ' + vFar.toFixed(2));
  check(!s.burning(p) || vNear < vFar, 'less beside the fire elemental (it lights it again; prone beside a foe): ' + [vNear.toFixed(2), vFar.toFixed(2)]);
  check(s.v2ManActs(w).some(a => a.man === 'extinguish') && !s.v2ManActs(B.p[0]).some(a => a.man === 'extinguish' && !s.burning(B.p[0])), '"Put out the flames" is offered only while burning');
  check(s.manDo(w, s.v2ManActs(w).find(a => a.man === 'extinguish'), { targets: [w] }) &&!s.burning(w) && s.has(w, ['Prone']), 'putting it out: the fire is gone, the wizard is prone');
  // deep water puts it out
  const B2 = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Magmin'), 9, 9]]), s2 = B2.s, q = B2.p[0];
  s2.setTerrain({ cells: { '5,5': { hz: 'water' } } });
  s2.setBurning(q, B2.f[0]);
  s2.moveAlong(q, [{ x: 5, y: 5 }]);
  check(!s2.burning(q), 'walking into deep water puts the fire out');
  check(!s2.setBurning(q, B2.f[0]), 'nothing burns in deep water');
  // the AI prices a hit that sets alight
  const B3 = R2.board([[R2.pc('Fighter'), 4, 5]], [[R2.srd('Magmin'), 5, 5]]), s3 = B3.s, m3 = B3.f[0], t3 = B3.p[0], touch = m3.actions.find(a => a.name === 'Touch');
  const plain = Object.assign({}, touch, { ext: Object.assign({}, touch.ext, { onHit: {} }) }), ctx3 = s3.v2Ctx(m3, 30);
  check(s3.v2Value(m3, touch, t3, ctx3).val > s3.v2Value(m3, plain, t3, ctx3).val, 'a Touch that sets the fighter alight is worth more than one that does not');
}
/* docs/ai-v2.md "Burning and jumps": a jump is one step of the move search (jumpReach): over creatures, rough ground and gaps, up ledges */
section('Jumps: Leap, Standing Leap, Running Leap');
{
  const fr = R2.srd('Giant Frog'), li = R2.srd('Lion');
  check(fr.ext.jump && fr.ext.jump.long === 20 && fr.ext.jump.high === 10 && !fr.ext.jump.run && !fr.ext.jump.bonus, 'Standing Leap: 20 ft across, 10 up, no run-up: ' + JSON.stringify(fr.ext.jump));
  check(li.ext.jump && li.ext.jump.long === 25 && li.ext.jump.run === 10, 'Running Leap: 25 ft after 10 ft of movement: ' + JSON.stringify(li.ext.jump));
  const W = 30, at = (rm, x, y) => rm.dist[x + y * W];
  const leapMap = (s, u, budget) => { u._jump = true; try { s._rmCache = null; return s.reachMap(u, budget); } finally { u._jump = false; } };
  // a Hezrou (Large, speed 30) behind a 10-ft ledge (height 2) it would have to climb: Leap takes it up
  const cells = {};
  for (let y = 0; y < 16; y++) for (let x = 12; x < 30; x++) cells[x + ',' + y] = { h: 2 };
  const B = R2.board([[R2.pc('Fighter'), 25, 12]], [[R2.srd('Hezrou'), 8, 4]]), s = B.s, h = B.f[0];
  s.setTerrain({ cells });
  const walk = s.reachMap(h, 30), leap = leapMap(s, h, 30);
  check(at(leap, 15, 4) >= 0 && (at(walk, 15, 4) < 0 || at(walk, 15, 4) > at(leap, 15, 4)), 'Leap takes the hezrou up the 10-ft ledge for less than climbing: ' + [at(walk, 15, 4), at(leap, 15, 4)]);
  const p = s.pathTo(leap, 15, 4), j = p.find(st => st.jump);
  check(j && j.cost === 2 && j.over, 'its path holds one jump step that costs 10 ft: ' + JSON.stringify(j));
  h._steps = 0;
  s.moveAlong(h, p);
  check(h.x === 15 && h.y === 4 && h._steps === at(leap, 15, 4), 'it lands there with the move spent: ' + [h.x, h.y, h._steps]);
  // walls and tall creatures stop it; Medium ones and rough ground do not
  const C = R2.board([[R2.pc('Fighter'), 12, 5], [R2.pc('Wizard'), 12, 6], [R2.pc('Cleric'), 12, 7], [R2.pc('Rogue'), 12, 8], [R2.pc('Paladin'), 12, 9]], [[R2.srd('Lamia'), 9, 6]]), s2 = C.s, la = C.f[0];
  const wallC = {}; for (let y = 0; y < 16; y++) wallC['18,' + y] = { t: 'wall' };
  for (let y = 0; y < 16; y++) for (let x = 13; x <= 16; x++) wallC[x + ',' + y] = { t: 'difficult' };
  s2.setTerrain({ cells: wallC });
  const m2 = leapMap(s2, la, 15);
  check(at(m2, 16, 6) >= 0, 'the Lamia jumps over a line of Medium foes and rough ground: ' + at(m2, 16, 6));
  check(at(m2, 19, 6) < 0, 'never through a wall: ' + at(m2, 19, 6));
  const big = R2.board([[R2.srd('Ogre'), 12, 6]], [[R2.srd('Lamia'), 9, 6]]);
  const ogreLine = {}; for (let y = 0; y < 16; y++) if (y < 6 || y > 7) ogreLine['12,' + y] = { t: 'wall' };
  big.s.setTerrain({ cells: ogreLine });
  check(at(leapMap(big.s, big.f[0], 15), 15, 6) < 0, 'not over a Large ogre in the only gap (taller than the clearance)');
  // leaving a reach in the air provokes
  const D = R2.board([[R2.pc('Fighter'), 11, 6]], [[R2.srd('Lamia'), 9, 6]]), s4 = D.s, l4 = D.f[0], f4 = D.p[0];
  f4.reaction = true;
  const hp4 = l4.hp;
  s4.moveAlong(l4, [{ x: 9, y: 9, jump: true, over: [{ x: 9, y: 7 }, { x: 9, y: 8 }], cost: 2 }]);
  check(!f4.reaction || l4.hp < hp4 || s4.events.some(e => e.kind === 'oa'), 'jumping out of the fighter\'s reach provokes: ' + [f4.reaction, hp4, l4.hp]);
  // a foot of movement a foot jumped (Standing Leap) and the Lion's run-up
  const E = R2.board([[R2.pc('Fighter'), 25, 12]], [[R2.srd('Giant Frog'), 5, 5]]), s5 = E.s, gf = E.f[0];
  const roughC = {}; for (let y = 0; y < 16; y++) for (let x = 6; x <= 8; x++) roughC[x + ',' + y] = { t: 'difficult' };
  s5.setTerrain({ cells: roughC });
  const m5 = s5.reachMap(gf, 30);
  check(at(m5, 9, 5) === 4, 'the giant frog jumps the 15 ft of rough ground for 20 ft of movement (walking: 35): ' + at(m5, 9, 5));
  const F = R2.board([[R2.pc('Fighter'), 25, 12]], [[R2.srd('Lion'), 5, 5]]), s6 = F.s, lion = F.f[0];
  s6.setTerrain({ cells: roughC });
  const m6 = s6.reachMap(lion, 30);
  check(at(m6, 9, 5) < 0 || at(m6, 9, 5) >= 6, 'the lion cannot jump the rough ground from a standstill: ' + at(m6, 9, 5));
  const m7 = s6.reachMap(lion, 50);
  check(at(m7, 12, 5) >= 0 && at(m7, 12, 5) <= 10, 'with a 10-ft run-up first it can: ' + at(m7, 12, 5));
}
}
