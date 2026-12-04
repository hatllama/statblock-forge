/* The two fixture days, open field and walled (parts daysopen, dayslearn). */
'use strict';
const { Tac, fixture, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');

for (const file of ['worms-day.json', 'bandit-day.json']) {
  const day = fixture(file);
  // the one AI, in open knowledge, and with learning and morale on (half the days each mode of the knowledge settings); each of the two is its own part
  for (const ai of ['default', 'learn + morale'].filter((a, i) => part(i ? 'dayslearn' : 'daysopen'))) for (const layout of [null, walled]) {
    section(`${file} · ${ai} · ${layout ? 'walled map' : 'open field'}`);
    const runs = [];
    let wallSteps = 0, throughWalls = 0, deadActs = 0, incapActs = 0, badHide = 0, events = 0;
    const t0 = Date.now();
    for (let i = 0; i < 25; i++) {
      const seed = 1000 + i * 7919;
      const res = Tac.runDay(JSON.parse(JSON.stringify(day)), { seed, know: ai !== 'default' ? { party: 'learn', foes: i % 2 ? 'learn' : 'open' } : undefined, morale: ai !== 'default' ? 'on' : undefined, record: true, layouts: layout ? { 0: layout, 1: layout } : undefined });
      runs.push({ seed, res });
      const acc = { wallSteps, throughWalls, deadActs, incapActs, badHide, events };
      for (const r of res) scanRules(r, layout, acc);
      ({ wallSteps, throughWalls, deadActs, incapActs, badHide, events } = acc);
    }
    const S = Tac.summarize(day, runs, {});
    const ms = (Date.now() - t0) / runs.length;
    console.log('  ' + S.encounters.map((e, i) => `fight ${i + 1}: win ${(e.winRate * 100).toFixed(0)}% · a PC dies ${(e.anyDeath * 100).toFixed(1)}%`).join(' | ') + ` · ${ms.toFixed(0)} ms/day · ${events} events`);
    check(S.encounters.every(e => e.winRate >= 0 && e.winRate <= 1 && e.anyDeath >= 0 && e.anyDeath <= 1), 'odds are probabilities');
    check(wallSteps === 0, `${wallSteps} steps onto walls`);
    check(throughWalls === 0, `${throughWalls} ranged attacks through walls`);
    check(deadActs === 0, `${deadActs} actions by dead creatures`);
    check(badHide === 0, `${badHide} hides in plain sight`);
    if (incapActs) console.log(`  note: ${incapActs} passive/aura effects from incapacitated creatures`);
  }
}
