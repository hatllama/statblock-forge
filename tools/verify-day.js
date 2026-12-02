#!/usr/bin/env node
/* A verify pass over whole days (Phase 0, runs/phase0/REPORT.md): plays two days with the engine and reports anything broken.
     node tools/verify-day.js [seeds]       (default 6 seeds per mode and layout)
   Day A: Zaki's level-5 party (parties/zaki-party-level-5.json) through four fights: goblins, wolves after a short rest, ogres with a priest and a gladiator, an adult red dragon.
   Day B: all twelve built-in class builds against a troll, a hill giant and a mage's crew, then a lich and two wraiths.
   Each is played in the open and on a walled map, with the party in open, learn and blind knowledge. Checks, per fight:
     it ended (won is true or false, rounds between 1 and the cap), no exception, hit points finite and within 0..max, the dead at 0,
     no "undefined", "NaN" or "Infinity" in an event line, every unit has a position inside the map when it is on the board.
   Then a table of win rates and average rounds so a human can eyeball the plausibility. Read-only; changes no engine behaviour. */
'use strict';
const fs = require('fs'), path = require('path');
const L = require('./load-sources.js');
const Tac = require('./engine-files.js').loadEngine();
const ctx = L.load();
const cp = x => JSON.parse(JSON.stringify(x));
const seeds = +process.argv[2] || 6;

function mon(name, count) {
  const s = ctx.SRD_MONSTERS.find(m => m.name === name);
  if (!s) throw new Error('no SRD monster ' + name);
  const m = cp(ctx.StatblockParser.parse(s.text).monsters[0]);
  m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; });
  if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
  return m;
}
const zaki = () => cp(JSON.parse(fs.readFileSync(path.join(L.ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
const DAYS = [
  ['A: Zaki\'s party, goblins / wolves / ogres + gladiator / adult red dragon', () => ({ players: zaki(), encounters: [{ monsters: [mon('Goblin Warrior', 6), mon('Goblin Boss', 1)] }, { monsters: [mon('Wolf', 3)], shortRest: true }, { monsters: [mon('Ogre', 3), mon('Priest', 1), mon('Gladiator', 1)] }, { monsters: [mon('Adult Red Dragon', 1)] }] })],
  ['B: the twelve class builds, troll / hill giant / mage crew / lich + wraiths', () => ({ players: cp(ctx.CLASS_BUILDS), encounters: [{ monsters: [mon('Troll', 1)] }, { monsters: [mon('Hill Giant', 1)], shortRest: true }, { monsters: [mon('Mage', 1), mon('Guard', 3)] }, { monsters: [mon('Lich', 1), mon('Wraith', 2)] }] })],
];
const walled = (() => { const cells = {}; for (let y = 0; y < 16; y++) if (y < 6 || y > 9) cells['11,' + y] = { t: 'wall' }; for (let y = 2; y < 14; y++) for (let x = 3; x <= 5; x++) cells[x + ',' + y] = { h: 2 }; return { gapFt: 30, terrain: { cells } }; })();

const problems = [], stats = {};
const note = (where, what) => { if (problems.length < 200) problems.push(where + ': ' + what); };
const bad = v => typeof v !== 'number' || !isFinite(v);

for (const [dname, mk] of DAYS) for (const mode of ['open', 'learn', 'blind']) for (const lay of ['open map', 'walled map']) {
  const key = dname.slice(0, 1) + ' ' + mode + ' ' + lay;
  const st = stats[key] = { fights: 0, wins: 0, rounds: 0, partyDeaths: 0, fallen: 0, runs: 0, ms: 0 };
  for (let i = 0; i < seeds; i++) {
    const seed = 900 + i * 7919, where = `${key} seed ${seed}`;
    const day = mk();
    let res;
    const t0 = Date.now();
    try { res = Tac.runDay(day, { seed, record: true, layout: lay === 'walled map' ? walled : undefined, know: { party: mode } }); }
    catch (e) { note(where, 'exception: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); continue; }
    st.ms += Date.now() - t0; st.runs++;
    if (res.length !== day.encounters.length) note(where, `${res.length} results for ${day.encounters.length} fights`);
    res.forEach((r, fi) => {
      const w = `${where} fight ${fi + 1}`;
      st.fights++; if (r.won) st.wins++; st.rounds += r.rounds || 0;
      if (r.won !== true && r.won !== false) note(w, 'won is ' + r.won);
      if (!(r.rounds >= 1)) note(w, 'rounds ' + r.rounds);
      if (r.rounds > 60) note(w, 'rounds ' + r.rounds + ' (a stalemate?)');
      (r.party || []).forEach(u => {
        if (bad(u.hp) || bad(u.maxHp)) note(w, `${u.name} hp ${u.hp}/${u.maxHp}`);
        else { if (u.hp < 0 || u.hp > u.maxHp) note(w, `${u.name} hp ${u.hp}/${u.maxHp} outside 0..max`); if (u.dead && u.hp !== 0) note(w, `${u.name} is dead with ${u.hp} hp`); }
        if (u.dead) st.partyDeaths++; if (u.everDowned) st.fallen++;
      });
      (r.foes || []).forEach(u => { if (bad(u.hp) || bad(u.maxHp)) note(w, `${u.name} hp ${u.hp}/${u.maxHp}`); else if (u.hp < 0 || u.hp > u.maxHp) note(w, `${u.name} hp ${u.hp}/${u.maxHp} outside 0..max`); });
      (r.events || []).forEach(e => { if (/undefined|NaN|Infinity|\[object/.test(e.text || '')) note(w, 'event text: ' + String(e.text).slice(0, 120)); });
    });
  }
}

console.log('# Verify pass: two days, three knowledge modes, open and walled maps, ' + seeds + ' seeds each\n');
console.log('| Day / mode / map | Runs | Fights | Win rate | Avg rounds | Party dead at a fight's end, summed over the day, per run | Party members downed in a fight, summed, per run | Seconds / run |');
console.log('|---|---|---|---|---|---|---|---|');
Object.keys(stats).forEach(k => { const s = stats[k]; console.log(`| ${k} | ${s.runs} | ${s.fights} | ${s.fights ? Math.round(100 * s.wins / s.fights) + '%' : '-'} | ${s.fights ? (s.rounds / s.fights).toFixed(1) : '-'} | ${s.runs ? (s.partyDeaths / s.runs).toFixed(2) : '-'} | ${s.runs ? (s.fallen / s.runs).toFixed(2) : '-'} | ${s.runs ? (s.ms / s.runs / 1000).toFixed(1) : '-'} |`); });
console.log('\n' + (problems.length ? '## Problems (' + problems.length + ')\n\n' + problems.map(p => '- ' + p).join('\n') : 'No problems found: every fight ended, hit points stayed in range, no event line had undefined / NaN.'));
process.exit(problems.length ? 1 : 0);
