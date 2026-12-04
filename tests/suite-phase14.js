/* Phase 14 (docs/ai-v2.md "Phase 14"): long rests and runs of several days, raising the dead, typed terrain, conjured walls, class resources. */
'use strict';
const { Tac, check, section, part } = require('./harness.js');
const { R2, BAN, P9 } = require('./lib-builders.js');

if (part('phase14')) {
section('Phase 14 long rest: HP, half the Hit Dice, slots and uses, Exhaustion, the day\'s spells (docs/ai-v2.md "Phase 14")');
{
  const sim = new Tac.Sim({ seed: 3 });
  const [f, w] = Tac.expandTeam([R2.pc('Fighter'), R2.pc('Wizard')], 'party', true);
  const hdMax = f.hd.max;
  f.hp = 3; f.hd.left = 0; f.exh = 2; f.raisePen = 4; f.temp = 5;
  const sw = f.actions.find(a => a.freq && (a.freq.reset === 'sr' || a.freq.reset === 'lr'));
  if (sw) f.uses.set(sw.id, 0);
  w.slots = w.slots.map(() => 0); w.aided = 5; w.maxHp += 5; const mx = w.maxHp - 5;
  Tac.longRestAll([f, w], [], sim);
  check(f.hp === f.maxHp && f.hd.left === Math.max(1, Math.floor(hdMax / 2)) && f.exh === 1 && f.raisePen === 3 && !f.temp, `a long rest: all HP, ${f.hd.left}/${hdMax} Hit Dice, Exhaustion 2 -> ${f.exh}, the raise penalty 4 -> ${f.raisePen}, no temporary HP`);
  check(!sw || f.uses.get(sw.id) === (sw.freq.uses || 1), `limited uses come back (${sw && sw.name})`);
  check(w.slots.join() === w.slotsMax.join() && w.maxHp === mx && !w.aided, 'slots come back; Aid has ended');
}

section('Phase 14 raising the dead at a rest (Raise Dead, Resurrection)');
{
  const raiser = (lvl, name, raise) => {
    const c = R2.pc('Cleric');
    c.ext.spellbook.spells.push({ id: c.id + '-' + lvl, name, level: lvl, type: 'heal', amount: '1', targets: 1, target: 'ally with the least HP', ext: { range: 5, raise, wtOnly: true } });
    c.ext.spellbook.slots[lvl - 1] += 1;
    return c;
  };
  const sim = new Tac.Sim({ seed: 3 });
  const [c, f] = Tac.expandTeam([raiser(5, 'Raise Dead', { hp: 'one', pen: 4 }), R2.pc('Fighter')], 'party', true);
  f.dead = true; f.hp = 0;
  const notes = Tac.restRaises([c, f], sim, false);
  check(!f.dead && f.hp === 1 && f.raisePen === 4 && c.slots[4] === c.slotsMax[4] - 1 && notes.length === 1, `Raise Dead at a rest: back with 1 HP and −4 (${notes[0] && notes[0].text})`);
  Tac.longRestAll([c, f], [], sim);
  check(f.hp === f.maxHp && f.raisePen === 3 && sim.exhPen(f) === 3, 'a long rest after it: all HP, the penalty one less, read as a D20 Test penalty');
  const [c2, f2] = Tac.expandTeam([raiser(7, 'Resurrection', { hp: 'all', pen: 4 }), R2.pc('Fighter')], 'party', true);
  f2.dead = true;
  Tac.restRaises([c2, f2], sim, false);
  check(!f2.dead && f2.hp === f2.maxHp, 'Resurrection: all its HP');
  const [c3, f3] = Tac.expandTeam([R2.pc('Cleric'), R2.pc('Fighter')], 'party', true);
  f3.dead = true;
  check(!Tac.restRaises([c3, f3], sim, false).length && f3.dead, 'no spell, no raising');
  const u = Tac.expandTeam([raiser(5, 'Raise Dead', { hp: 'one', pen: 4 })], 'party', true)[0], rd = u.actions.find(a => a.name === 'Raise Dead');
  check(!!rd && !sim.usable(u, rd), 'Raise Dead is never a turn option');
}

section('Phase 14 runs of several days: the day counter, pacing to the next long rest, exhaustion before a fight');
{
  const seen = [], run = Tac.Sim.prototype.runEncounter;
  Tac.Sim.prototype.runEncounter = function (p, f, e, l) { seen.push({ left: this.encountersLeft, run: this.runLeft, no: this.fightNo, seq: this.fightSeq, before: this.fightsBeforeRest, day: this.dayNo }); return run.call(this, p, f, e, l); };
  let res, err = '';
  try {
    const gob = () => { const g = R2.srd('Goblin Warrior'); g.count = 2; return g; };
    res = Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(R2.pc), encounters: [{ monsters: [gob()] }, { shortRest: true, monsters: [gob()] }, { longRest: true, exhaustion: 1, monsters: [gob()] }, { monsters: [gob()] }] }, { seed: 7, record: true, _keep: true });
  } catch (e) { err = e.stack; }
  Tac.Sim.prototype.runEncounter = run;
  check(!err, 'a two-day run plays: ' + err);
  if (!err) {
    check(res.map(r => r.day).join() === '1,1,2,2', `results say the day (${res.map(r => r.day).join()})`);
    check(seen.map(s => s.left).join() === '1,0,1,0' && seen.map(s => s.run).join() === '3,2,1,0' && seen.map(s => s.no).join() === '0,1,0,1' && seen.map(s => s.seq).join() === '0,1,2,3',
      `pacing sees the fights to the next long rest (${seen.map(s => s.left).join()}), the run (${seen.map(s => s.run).join()}), today's number (${seen.map(s => s.no).join()})`);
    const ev = res[2].events.map(e => e.text || '').join('\n');
    check(/A long rest: day 2 begins/.test(ev) && /gain.? 1 level of exhaustion before the fight/.test(ev), 'the third fight starts with the long rest and the march');
    check(res._sim.units.filter(u => u.isPC && !u.dead).every(u => u.exh === 1), 'everyone carries the Exhaustion into day 2');
  }
  // a map saved in the day file is the fight's layout when the caller gives none
  {
    const got = [], run2 = Tac.Sim.prototype.runEncounter;
    Tac.Sim.prototype.runEncounter = function (p, f, e, l) { got.push(l); return run2.call(this, p, f, e, l); };
    try { Tac.runDay({ players: [R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Goblin Warrior')], map: { w: 24, h: 16, gapFt: 20, cells: { '3,4': { t: 'wall' } } } }] }, { seed: 1 }); } finally { Tac.Sim.prototype.runEncounter = run2; }
    check(got[0] && got[0].gapFt === 20 && got[0].terrain.cells['3,4'].t === 'wall', 'a day file\'s map is played');
  }
  // a one-day file paces as before
  const sim = new Tac.Sim({ know: { party: 'open' } }), u = Tac.expandTeam([R2.pc('Fighter')], 'party', true)[0];
  u.v2P = { pacing: { laterDays: 1, raiseCut: 0.7 } }; sim.units = [u]; sim.encountersLeft = 2;
  check(sim.deathAhead(u) === 2, 'one day: a death costs the fights left today');
  sim.runLeft = 5;
  check(sim.deathAhead(u) === 5, 'later days count too (laterDays 1)');
}

section('Phase 14 typed terrain: webs, ice, deep water, hidden traps, doors (docs/ai-v2.md "Phase 14")');
{
  const cellsAt = o => { const c = {}; for (const k in o) c[k] = o[k]; return c; };
  const mk = cells => {
    const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.srd('Ogre'), 15, 5]], { cells: cellsAt(cells) });
    const u = b.p[0]; u.saves = Object.assign({}, u.saves || {}, { dex: -30, str: -30 }); u.saveBonus = -30;      // fails every save
    return Object.assign(b, { u });
  };
  {
    const { s, u } = mk({ '5,5': { hz: 'web' } });
    check(s.T.rough[5 + 5 * s.W] === 1, 'webs are difficult ground');
    s.current = u; s.moveAlongSteps(u, [{ x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }], []); s.current = null;
    check(u.x === 5 && s.has(u, ['Restrained']), `walking into webs: a failed Dex save, Restrained, the walk stops there (at ${u.x})`);
  }
  {
    const { s, u } = mk({ '3,5': { hz: 'ice' }, '4,5': { hz: 'ice' } });
    s.hazardHit(u, true);
    check(!s.has(u, ['Prone']), 'ice does nothing at the start of a turn');
    s.current = u; s.moveAlongSteps(u, [{ x: 4, y: 5 }, { x: 5, y: 5 }], []); s.current = null;
    check(u.x === 4 && s.has(u, ['Prone']), 'walking onto ice: a failed save, Prone, the walk stops');
  }
  {
    const { s, u } = mk({ '4,5': { hz: 'water' } }), hp = u.hp;
    s.current = u; s.moveAlongSteps(u, [{ x: 4, y: 5 }, { x: 5, y: 5 }], []); s.current = null;
    check(u.x === 5 && u.hp === hp && s.T.rough[4 + 5 * s.W] === 1, 'deep water: difficult, nothing else');
  }
  {
    const { s, u, f } = mk({ '4,5': { hz: 'pit' } }), hp = u.hp;
    s.current = u; s.moveAlongSteps(u, [{ x: 4, y: 5 }, { x: 5, y: 5 }], []); s.current = null;
    check(u.hp < hp && s.has(u, ['Prone']) && u.x === 4 && !s.T.hz[4 + 5 * s.W], `a hidden pit: 2d6 (${hp - u.hp}), Prone, and it is spent`);
    const pit = { id: 7, dice: '2d6', type: 'bludgeoning', hidden: 'party', save: { ab: 'dex', dc: 13 }, cond: { condition: 'Prone' } };
    check(s.hzCost(u, u, pit) === 0 && s.hzCost(f[0], f[0], pit) > 0, 'the party\'s AI does not see a hidden trap; the monsters do');
  }
  {
    const { s, u } = mk({ '6,5': { t: 'door' } });
    check(!s.los(3, 5, 9, 5) && s.los(3, 4, 9, 4), 'a shut door blocks sight');
    s.current = u; s.moveAlongSteps(u, [{ x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }], []); s.current = null;
    check(u.x === 7 && s.los(3, 5, 9, 5), 'walking through it opens it');
  }
  {
    let err = '';
    try {
      const cells = {};
      for (let y = 2; y < 12; y++) { cells['10,' + y] = { hz: 'web' }; cells['12,' + y] = { hz: 'pit' }; cells['8,' + y] = { hz: 'ice' }; }
      cells['11,6'] = { t: 'door' };
      for (let seed = 1; seed <= 6; seed++) Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(R2.pc), encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true, layout: { terrain: { cells } } });
    } catch (e) { err = e.stack; }
    check(!err, 'fights on a map of webs, ice, pits and a door play: ' + err);
  }
}

section('Phase 14 conjured walls: Wall of Ice blocks, Wall of Fire and Wall of Thorns hide (docs/ai-v2.md "Phase 14")');
{
  const b =R2.board([[R2.pc('Wizard'), 3, 5]], [[R2.srd('Ogre'), 15, 5]]), s = b.s, u = b.p[0], W = s.W;
  const line = []; for (let y = 2; y < 10; y++) line.push([9, y]);
  const ice = { id: 'woi', name: 'Wall of Ice', type: 'atk', actionSlot: 0, targets: 3, _spell: { level: 6, conc: true }, useSaves: true, save: { ab: 'dex', dc: 15 }, damage: '10d6', ext: { zone: { wall: true }, hold: 100 } };
  u.concentrating = 'woi';
  s.zones = s.zones || [];
  const before = s.los(3, 5, 15, 5);
  let err = '';
  try { s.doAction(u, ice, { targets: [b.f[0]], area: { shape: 'line', size: 40, tx: 9, ty: 5, cells: line } }); } catch (e) { err = e.stack; }
  check(!err, 'casting a wall plays: ' + err);
  check(before && s.T.wall[9 + 5 * W] === 1 && !s.los(3, 5, 15, 5), 'Wall of Ice: its squares are walls; it blocks sight');
  s.endConcentration(u, 'test');
  check(!s.T.wall[9 + 5 * W] && s.los(3, 5, 15, 5), 'when the concentration ends the wall is gone');
  const fire = { id: 'wof', name: 'Wall of Fire', type: 'debuff', actionSlot: 0, targets: 3, _spell: { level: 4, conc: true }, buff: { duration: 'entire encounter' }, ext: { zone: { opaque: true }, hold: 10 } };
  u.concentrating = 'wof';
  s.doAction(u, fire, { targets: [b.f[0]], area: { shape: 'line', size: 40, tx: 9, ty: 5, cells: line } });
  check(!s.T.wall[9 + 5 * W] && s.T.fog && s.T.fog[9 + 5 * W] === 1, 'an opaque wall can be walked through but not seen through');
  s.endConcentration(u, 'test');
  check(!s.T.fog || !s.T.fog[9 + 5 * W], '…and it ends with the concentration');
  // the spell data carries the flags
  if (!globalThis.SpellData) require('../js/spell-data.js');
  const D = globalThis.SpellData;
  check(!!D &&D['wall of ice'].e.zone.wall && D['wall of fire'].e.zone.opaque && D['wall of thorns'].e.zone.opaque, 'Wall of Ice, Wall of Fire and Wall of Thorns carry the wall flags');
  // a creature standing where the wall rises keeps its square
  const b2 = R2.board([[R2.pc('Wizard'), 3, 5]], [[R2.srd('Goblin Warrior'), 9, 5]]);
  b2.p[0].concentrating = 'woi';
  b2.s.doAction(b2.p[0], ice, { targets: [b2.f[0]], area: { shape: 'line', size: 40, tx: 9, ty: 5, cells: line } });
  check(!b2.s.T.wall[9 + 5 * b2.s.W] && b2.s.T.wall[9 + 4 * b2.s.W] === 1, 'the goblin in the line keeps its square; the rest is wall');
}

section('Phase 14 class resources: one Channel Divinity pool, Song of Rest (docs/ai-v2.md "Phase 14")');
{
  const cl = P9.sheet('Cleric', ['Features: Divine Spark, Turn Undead, Preserve Life'], { scores: 'STR 14 (+2)  DEX 10 (+0)  CON 14 (+2)  INT 10 (+0)  WIS 18 (+4)  CHA 10 (+0)' });
  const cd = cl.ext.resources && cl.ext.resources['Channel Divinity'];
  const onPool = cl.actions.filter(a => a.ext && a.ext.resource === 'Channel Divinity').map(a => a.name);
  check(cd && cd.uses === 2 && cd.reset === 'lr' && cd.srGain === 1 && onPool.length === 4, `a level-5 Cleric: Channel Divinity 2 uses, one back on a short rest, shared by ${onPool.join(', ')}`);
  const spark = P9.act(cl, /Divine Spark \(harm\)/);
  check(spark && spark.dpr === '1d8 + 4' && spark.toHit === 15 && spark.useSaves && spark.halfOnSave, `Divine Spark: 1d8 + Wis, a Con save against the spell DC (${spark && spark.dpr}, DC ${spark && spark.toHit})`);
  check(P9.sheet('Cleric', [], { level: 6 }).ext.resources['Channel Divinity'].uses === 3, 'a level-6 Cleric has 3 uses');
  check(!P9.act(P9.sheet('Cleric', [], { level: 5 }), /Preserve Life/) && !P9.act(P9.sheet('Paladin', [], { level: 5 }), /Sacred Weapon/), 'no Preserve Life or Sacred Weapon without the subclass or the name');
  const pa = P9.sheet('Paladin', ['Features: Sacred Weapon'], { scores: 'STR 18 (+4)  DEX 10 (+0)  CON 14 (+2)  INT 8 (-1)  WIS 12 (+1)  CHA 16 (+3)' });
  const sw = P9.act(pa, /Sacred Weapon/);
  check(sw && sw.buff.toHit === 3 && sw.ext.resource === 'Channel Divinity' && pa.ext.resources['Channel Divinity'].uses === 2, 'Sacred Weapon: + Cha to attack rolls, from the Paladin\'s Channel Divinity');
  // the built-in Life Cleric and Devotion Paladin
  const bc = R2.pc('Cleric'), bp = R2.pc('Paladin');
  check(bc.ext.resources['Channel Divinity'].uses === 2 && bc.actions.some(a => /Preserve Life/.test(a.name) && a.ext.resource === 'Channel Divinity') && bp.actions.some(a => /Sacred Weapon/.test(a.name) && a.ext.resource === 'Channel Divinity'),
    'the built-in Cleric and Paladin spend one pool');
  // a short rest gives one use back, a long rest all of them
  const sim = new Tac.Sim({ seed: 2 }), [u] = Tac.expandTeam([bc], 'party', true);
  u.uses.set('res:Channel Divinity', 0);
  let res, err = '';
  try { res = Tac.runDay({ players: [bc, R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Goblin Warrior')] }, { shortRest: true, monsters: [R2.srd('Goblin Warrior')] }] }, { seed: 5, _keep: true }); } catch (e) { err = e.stack; }
  check(!err && res.length === 2, 'a day with a Channel Divinity pool and a short rest plays: ' + err);
  Tac.longRestAll([u], [], sim);
  check(u.uses.get('res:Channel Divinity') === 2, 'a long rest refills it');
  // Song of Rest: one extra die for each creature that spends Hit Dice
  const bard = P9.sheet('Bard', ['Features: Song of Rest']);
  check(bard.ext.songOfRest === 6, 'Song of Rest at level 5: a d6');
  const [f1] = Tac.expandTeam([R2.pc('Fighter')], 'party', true), [f2] = Tac.expandTeam([R2.pc('Fighter')], 'party', true);
  f1.hp = 1; f2.hp = 1;
  const s1 = new Tac.Sim({ seed: 9 }), s2 = new Tac.Sim({ seed: 9 });
  Tac.shortRestHp(f1, s1, 0); const n2 = Tac.shortRestHp(f2, s2, 6);
  check(f2.hp > f1.hp || f2.hd.left > f1.hd.left || f2.hp === f2.maxHp, `with the song: more HP or fewer dice spent (${f1.hp}/${f1.hd.left} → ${f2.hp}/${f2.hd.left}; ${n2 && n2.text})`);
}

section('Phase 14 Metamagic: Twinned, Heightened, Careful, Empowered, Subtle (docs/ai-v2.md "Phase 14")');
{
  const sc = P9.sheet('Sorcerer', ['Spells: Fire Bolt, Ray of Frost, Magic Missile, Scorching Ray, Fireball, Hold Person, Shield', 'Metamagic: Twinned Spell, Heightened Spell, Careful Spell, Empowered Spell, Subtle Spell, Distant Spell'],
    { scores: 'STR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 18 (+4)', attacks: ['Dagger | +5 | 1d4+2 piercing'] });
  const sp = sc.ext.spellbook.spells, nm = re => sp.filter(s => re.test(s.name)).map(s => s.name).join(', ');
  check(nm(/^Twinned/) === 'Twinned Hold Person' && sp.find(s => s.name === 'Twinned Hold Person').targets === 2, `Twinned: a spell that adds a target when upcast gets one more (${nm(/^Twinned/)}; Magic Missile adds a dart, not a target)`);
  check(nm(/^Heightened/) === 'Heightened Hold Person' && nm(/^Careful/) === 'Careful Fireball', `Heightened on a one-target save spell, Careful on an area (${nm(/^Heightened|^Careful/)})`);
  check(/Empowered Fire Bolt/.test(nm(/^Empowered/)) && sp.find(s => s.name === 'Empowered Fireball').ext.dieFx.empower === 4, `Empowered: the damage spells and the best cantrip, Cha 4 dice (${nm(/^Empowered/)})`);
  check(sp.filter(s => /^(Twinned|Careful|Empowered|Subtle)/.test(s.name)).every(s => s.ext.resourceCost === 1) && sp.filter(s => /^Heightened/.test(s.name)).every(s => s.ext.resourceCost === 2), 'the costs: 1 point, Heightened 2');
  check(P9.feat(sc, /Distant/).how === 'not modelled', 'Distant Spell is still listed as not modelled');
  // Empowered: rerolled dice below the average, the estimate a little higher
  const R = Tac.makeRng(4), R2b = Tac.makeRng(4);
  let plain = 0, emp = 0;
  for (let i = 0; i < 2000; i++) { plain += Tac.rollDice('8d6', R, false); }
  for (let i = 0; i < 2000; i++) emp += Tac.rollDiceFx('8d6', R2b, false, { empower: 4 });
  const avE = Tac.avgDiceFx('8d6', { empower: 4 });
  check(emp / 2000 > plain / 2000 + 2 && Math.abs(avE - emp / 2000) < 0.6, `Empowered Fireball: ${(plain / 2000).toFixed(1)} → ${(emp / 2000).toFixed(1)} a roll (estimate ${avE.toFixed(1)})`);
  // Heightened: Disadvantage on the target's save, and the estimate knows it
  const b = R2.board([[R2.cp(sc), 5, 5]], [[R2.srd('Ogre'), 8, 5]]), s = b.s, u = b.p[0], o = b.f[0];
  const hp = sp.find(x => x.name === 'Hold Person'), hh = sp.find(x => x.name === 'Heightened Hold Person');
  const ua = u.actions.find(a => a.name === 'Hold Person'), uh = u.actions.find(a => a.name === 'Heightened Hold Person');
  let pass = [0, 0];
  [ua, uh].forEach((a, k) => { for (let i = 0; i < 1000; i++) { s._saveA = a; if (s.saveRoll(o, 14, u, 'wis').success) pass[k]++; s._saveA = null; } });
  check(!!hp && !!hh && pass[1] < pass[0] - 100, `Heightened: the Ogre passes the Wis save less often (${pass[0]} → ${pass[1]} of 1000)`);
  check(s.kAdv(u, o, uh, 0.5) === 0.25 && s.kAdv(u, o, ua, 0.5) === 0.5, 'the caster\'s estimate counts the Disadvantage');
  // Careful: our own in the area are not caught, and v2 sees no friendly fire
  const c2 = R2.board([[R2.cp(sc), 3, 5], [R2.pc('Fighter'), 9, 5]], [[R2.srd('Ogre'), 10, 5]]), cu = c2.p[0], fr = c2.p[1];
  const ca = cu.actions.find(a => a.name === 'Careful Fireball'), fa = cu.actions.find(a => a.name === 'Fireball');
  const fhp = fr.hp;
  c2.s.current = cu; c2.s.doAction(cu, ca, { targets: [c2.f[0]], friends: [fr] }); c2.s.current = null;
  check(fr.hp === fhp && c2.f[0].hp < c2.f[0].maxHp, 'Careful Fireball spares the Fighter in it');
  check(c2.s.v2FF(cu, ca, [fr]) === 0 && c2.s.v2FF(cu, fa, [fr]) > 0, 'v2 prices no friendly fire for it');
  // Subtle: no Counterspell, and the counter risk it avoids
  const wz = P9.sheet('Wizard', ['Spells: Fire Bolt, Counterspell, Fireball'], { id: 'wz' });
  const d = R2.board([[R2.cp(sc), 5, 5]], [[R2.cp(wz), 9, 5]]), du = d.p[0], dw = d.f[0];
  d.s.know = { party: 'open', foes: 'open' };
  const su = du.actions.find(a => a.name === 'Subtle Fireball');
  check(!!su && d.s.counterCheck(du, su, { targets: [dw] }) === false, 'a Subtle spell cannot be Counterspelled');
  const risk = d.s.v2CounterRisk(du, du.x, du.y);
  check(risk > 0 && d.s.v2CounterRisk(du, 30, 15) === 0, `the risk it avoids: a counterspeller within 60 ft (${risk.toFixed(2)}), none far away`);
}
}
