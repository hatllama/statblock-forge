/* Long range (docs/ai-v2.md "Long range and the next turn's attack"): a ranged or thrown weapon attack past its normal range has Disadvantage; a
   statblock's "range 30/120 ft." gives ext.longRange, the sheet reader and the built-in party take it from the weapon, Sharpshooter's Long Shots
   (the trait word noLongRangeDisadvantage) takes the Disadvantage away. The AI plans at the normal range: it walks into it when it can, and its
   estimates see the Disadvantage of a shot from where it ends. Made-up monsters: tests/statblocks/longrange-*-homebrew.txt. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2, P9 } = require('./lib-builders.js');
const fs = require('fs'), path = require('path');

if (part('gaps')) {
section('Long range: the reader, the rule, the AI');
{
  const LR = ['hurler', 'archer', 'raider', 'stalker'].map(k => Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'longrange-' + k + '-homebrew.txt'), 'utf8')).monsters[0]);
  const lr = n => R2.ready(R2.cp(LR.find(m => m.name === n)), n);
  const act = (c, re) => c.actions.find(a => re.test(a.name));
  // the reader
  const hu = lr('Crag Hurler'), ar = lr('Fenwatch Archer'), ra = lr('Spear Raider'), st = lr('Deadeye Stalker');
  const stone = act(hu, /Hurled Stone/), club = act(hu, /Greatclub/);
  check(stone.ext.range === 30 && stone.ext.longRange === 120 && !('longRange' in club.ext), '"range 30/120 ft." reads as range 30, long range 120; the club has none: ' + JSON.stringify([stone.ext, club.ext]));
  const bows = act(ar, /Shortbow/);
  check(bows.ext.range === 80 && bows.ext.longRange === 320, 'a Multiattack of two Shortbow shots keeps the bow\'s long range (320): ' + JSON.stringify(bows.ext));
  const thrown = act(ra, /thrown/), stab = ra.actions.find(a => /Javelin/.test(a.name) && !/thrown/.test(a.name));
  check(thrown && thrown.ext.range === 30 && thrown.ext.longRange === 120 && stab && !stab.ext.longRange, '"Melee or Ranged … reach 5 ft. or range 30/120 ft.": the thrown copy has the long range, the melee one none');
  const ogreJav = act(R2.srd('Ogre'), /Javelin/);
  check(ogreJav.ext.range === 30 && ogreJav.ext.longRange === 120, 'the SRD Ogre\'s Javelin: 30/120');
  check(st.ext.traits && st.ext.traits.some(t => t.when === 'beforeAction' && t.do.some(d => d.noLongRangeDisadvantage)) && !Tac.validateTraits(st.ext, st.actions).length,
    'a statblock trait "attacks don\'t have Disadvantage at long range" becomes the trait word noLongRangeDisadvantage (pattern long-shots)');
  // the rule
  const B = R2.board([[R2.pc('Fighter'), 50, 8]], [[lr('Crag Hurler'), 35, 8], [lr('Deadeye Stalker'), 5, 2]], { width: 60 });
  const [h, s2] = B.f, fi = B.p[0], uStone = act(h, /Hurled Stone/), uBow = act(s2, /Longbow/);
  check(uStone._near === 30 && uStone._range === 120 && !act(h, /Greatclub/)._near, 'makeUnit: the stone reaches 120 ft (_range) and is normal to 30 (_near)');
  check(!h.farShot && s2.farShot, 'u.farShot: the stalker has it, the hurler not');
  const far = B.s.attackRoll(h, fi, uStone, {});
  check(B.s.dist(h, fi) > 30 && far.far && far.dis, `a throw from ${B.s.dist(h, fi)} ft: past the normal range, Disadvantage`);
  B.s._tAct = { u: s2, id: uBow.id, out: B.s.traitRun(s2, 'beforeAction', { a: uBow }) }; B.s._tSwingI = 0;     // as doAction sets it for the swings
  const sF = B.s.attackRoll(s2, fi, uBow, {});
  B.s._tAct = null;
  check(B.s.dist(s2, fi) > 150 && sF.far && !sF.dis, `the stalker\'s shot from ${B.s.dist(s2, fi)} ft: long range, no Disadvantage (Sharpshooter)`);
  const hcFar = B.s.hitChance(h, fi, uStone);
  h.x = 45; B.s.boardChanged();
  const near = B.s.attackRoll(h, fi, uStone, {}), hcNear = B.s.hitChance(h, fi, uStone);
  check(B.s.dist(h, fi) <= 30 && !near.far && !near.dis, `within the normal range (${B.s.dist(h, fi)} ft): no Disadvantage`);
  check(hcNear > hcFar + 0.1, `hitChance sees it: ${hcFar.toFixed(2)} at long range, ${hcNear.toFixed(2)} within`);
  // the AI: one turn of each on a wide board against a lone Fighter
  const turn1 = (name, gap) => {
    const T = R2.board([[R2.pc('Fighter'), 5 + gap, 8]], [[lr(name), 5, 8]], { width: 60 });
    const f = T.f[0]; T.s.turn(f);
    const at = T.s.events.filter(e => e.kind === 'attack' && e.uid === f.uid);
    return { d: T.s.dist(f, T.p[0]), n: at.length, far: at.filter(e => e.far).length };
  };
  const h50 = turn1('Crag Hurler', 10);
  check(h50.d <= 30 && h50.n && !h50.far, `a hurler 50 ft away walks into the stone's normal range and throws without Disadvantage: ends ${h50.d} ft away, ${h50.n} throws, ${h50.far} far`);
  const a125 = turn1('Fenwatch Archer', 25);
  check(a125.d <= 100, `an archer 125 ft away walks toward its 80-ft range (the next turn's shot) before it shoots: ends ${a125.d} ft away`);
  const s200 = turn1('Deadeye Stalker', 40);
  check(s200.n === 2 && s200.far === 2, `the stalker shoots from long range (no Disadvantage to walk off): ${s200.n} shots, ${s200.far} past 150 ft`);
  // the setup term counts only attacks with a long range: a Fighter with a crossbow and a sword, 10 ft from an Aboleth, plans the same square with
  // w.setup 0 and 0.5 (counting the sword too pulled it toward melee a second time, after progress; the default party vs three aboleths lost 23 → 10 percent)
  {
    const planAt = w => {
      const T = R2.board([[R2.pc('Fighter'), 5, 8]], [[R2.srd('Aboleth'), 15, 8]], { width: 60 });
      const u = T.p[0]; u.v2P = JSON.parse(JSON.stringify(u.v2P)); u.v2P.w.setup = w;
      const p = T.s.v2TurnInner(u, T.s.speedOf(u));
      return p && p.dest ? p.dest.x + ',' + p.dest.y : '-';
    };
    const p0 = planAt(0), p5 = planAt(0.5);
    check(p0 === p5, `setup counts the crossbow's band only: the same square with w.setup 0 and 0.5 (${p0} / ${p5})`);
  }
  // the danger of a square: a foe that throws reads less from past its normal range
  {
    const D = R2.board([[R2.pc('Fighter'), 30, 8]], [[lr('Crag Hurler'), 5, 8]], { width: 60, know: { party: 'open', foes: 'open' } });
    const pf = D.p[0], dg = D.s.v2Danger(pf, D.f, D.p), info = dg.info.find(x => x.e === D.f[0]);
    check(info && info.far && info.far.mul < 1 && info.far.r === 70, 'v2Danger (open): past move + normal range (70 ft) the hurler\'s throw is priced at its Disadvantage: ' + JSON.stringify(info && info.far));
    // learn: what it was seen to throw (kReach 120, kNear 30) gives the same band, the blind hit chance as the share
    const L = R2.board([[R2.pc('Fighter'), 30, 8]], [[lr('Crag Hurler'), 5, 8]], { width: 60, know: { party: 'learn', foes: 'learn' } });
    const lh = L.f[0], lpf = L.p[0];
    const before = L.s.v2Danger(lpf, L.f, L.p).info.find(x => x.e === lh);
    L.s.learnAction(lh, act(lh, /Hurled Stone/));
    const after = L.s.v2Danger(lpf, L.f, L.p).info.find(x => x.e === lh);
    check(!before.far && L.s.kReach(lpf, lh) === 120 && L.s.kNear(lpf, lh) === 30 && after.far && after.far.r === 70 && after.far.mul < 1,
      'v2Danger (learn): once the stone is seen, kReach 120 and kNear 30 give the long band: ' + JSON.stringify([before.far, after.far]));
  }
  // the sheet reader and the built-in party
  const sh = P9.sheet('Ranger', [], { attacks: ['Shortsword | +5 | 1d6+3 piercing', 'Shortbow | +6 | 1d6+3 piercing | 80/320 ft', 'Longbow | +6 | 1d8+3 piercing'] });
  check(P9.act(sh, /^Shortbow/).ext.longRange === 320 && P9.act(sh, /^Longbow/).ext.longRange === 600 && !P9.act(sh, /^Shortsword/).ext.longRange,
    'sheets: a printed "80/320 ft" gives 320; a Longbow with no range printed takes the 2024 table\'s 600; a sword none');
  const ss = P9.sheet('Fighter', ['Feats: Sharpshooter'], { attacks: ['Longbow | +7 | 1d8+3 piercing'] });
  check(ss.ext.traits.some(t => t.name === 'Sharpshooter' && t.do.some(d => d.noLongRangeDisadvantage)), 'the Sharpshooter feat carries the word noLongRangeDisadvantage');
  const ranger = R2.pc('Ranger');
  check(ranger.actions.some(a => /Longbow/.test(a.name) && a.ext && a.ext.longRange === 600), 'the built-in Ranger\'s Longbow: long range 600');
}
}
