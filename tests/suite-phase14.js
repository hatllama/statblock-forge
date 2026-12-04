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
}
