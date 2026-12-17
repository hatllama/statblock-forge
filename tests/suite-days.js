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

/* A day is one party played through every fight: what a fight costs is still gone at the next one (hit points, slots, uses) until a rest
   gives it back. Guards the whole path the War Table plays (runDay, with the page's own options, the replay's recorded frames). */
if (part('daysopen')) {
  section('A day carries hit points and resources from fight to fight (no rest in between)');
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const D = { console }; D.globalThis = D; vm.createContext(D);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'data', 'party.js'), 'utf8'), D, { filename: 'data/party.js' });
  const players = JSON.parse(vm.runInContext('JSON.stringify(PARTY_PLAYERS)', D));
  const encounters = fixture('hard-day.json').encounters;
  let linked = 0, broken = 0, hurtStart = 0, starts = 0;
  for (let i = 0; i < 12; i++) {
    const res = Tac.runDay({ name: 'carry', players: JSON.parse(JSON.stringify(players)), encounters: JSON.parse(JSON.stringify(encounters)) }, { seed: 77 + i * 7919, record: true, width: 24, height: 16 });
    for (let k = 1; k < res.length; k++) {
      const first = res[k].events.find(e => e.state), prev = res[k - 1];
      starts++;
      let hurt = false;
      for (const p of prev.party) {
        const s = first.state[p.uid];
        if (!s || p.dead) continue;
        if (s.hp === Math.max(1, p.hp)) linked++; else broken++;     // a downed member gets up at 1 HP
        if (s.hp < p.maxHp) hurt = true;
      }
      if (hurt) hurtStart++;
    }
  }
  console.log(`  ${starts} later fights: ${linked} members start where the last fight left them, ${broken} do not; ${hurtStart} fights start with someone hurt`);
  check(starts > 0 && broken === 0, `${broken} party members start a fight at different hit points than the last fight ended`);
  check(hurtStart > 0, 'later fights start with the party hurt (none did in 12 days: hit points are being refilled)');

  section('One side of a fight holds at most MAX_SIDE creatures (a typo in a count must not freeze the page)');
  const gob = Object.assign(JSON.parse(JSON.stringify(players[0])), { id: 'cap-g', count: 5000 }), gob2 = Object.assign(JSON.parse(JSON.stringify(players[0])), { id: 'cap-h', count: 3 });
  check(Tac.MAX_SIDE === 60, 'MAX_SIDE is on TacEngine and is 60 (' + Tac.MAX_SIDE + ')');
  check(Tac.expandTeam([gob], 'foes', false).length === Tac.MAX_SIDE, 'a count of 5000 is cut to MAX_SIDE');
  check(Tac.expandTeam([Object.assign({}, gob, { count: 58 }), gob2], 'foes', false).length === Tac.MAX_SIDE, 'the later entries lose what does not fit');
  check(Tac.expandTeam([Object.assign({}, gob, { count: 20 }), gob2], 'foes', false).length === 23, 'a normal list is untouched');
  check(Tac.expandTeam([Object.assign({}, gob, { count: 0 })], 'foes', false).length === 1, 'a count of 0 is still one creature, as before');
}
