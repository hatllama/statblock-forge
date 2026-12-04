// Read-only: validate the party file with the Forge's own checks, list the changes against the .bak, and play fights.
// Run from the repo root: node runs/party-lvl5/check.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
const run = (f, tail) => vm.runInContext(rd(f) + (tail || ''), ctx, { filename: f });
require(path.join(ROOT, 'tools/engine-files.js'));
const { loadEngine } = require(path.join(ROOT, 'tools/engine-files.js'));
const Tac = loadEngine();
ctx.TacEngine = Tac;
ctx.document = { getElementById: () => ({ addEventListener() {} }), addEventListener() {} };   // forge-format.js wires one button at load
run('js/spell-data.js');
run('js/forge-format.js', '\n;globalThis.checkRealSchema = checkRealSchema;');
const cur = JSON.parse(rd('parties/zaki-party-level-5.json')), old = JSON.parse(rd('parties/zaki-party-level-5.json.bak'));
for (const [t, d] of [['before', old], ['after', cur]]) { const r = ctx.checkRealSchema(JSON.parse(JSON.stringify(d))); console.log('checkRealSchema', t, r.ok ? 'ok' : r.errors); }
console.log('traits warnings', cur.players.flatMap(p => p.ext.traits ? Tac.validateTraits(p.ext, p.actions) : []));

const show = v => JSON.stringify(v);
const diff = (a, b, at) => {
  if (show(a) === show(b)) return;
  const obj = x => x && typeof x === 'object';
  if (/\.(features|_notes)$/.test(at)) return console.log('  ~', at, '(rewritten)');
  if (Array.isArray(a) && Array.isArray(b) && /actions$|spells$/.test(at)) {
    const by = l => new Map(l.map(x => [x.name, x])), A = by(a), B = by(b);
    new Set([...A.keys(), ...B.keys()]).forEach(n => !A.has(n) ? console.log('  +', at, n) : !B.has(n) ? console.log('  - REMOVED', at, n) : diff(A.get(n), B.get(n), at + '[' + n + ']'));
    return;
  }
  if (obj(a) && obj(b) && !Array.isArray(a)) return new Set([...Object.keys(a), ...Object.keys(b)]).forEach(k => diff(a[k], b[k], at + '.' + k));
  console.log('  ~', at, a === undefined ? '(none)' : show(a).slice(0, 120), '->', b === undefined ? '(none)' : show(b).slice(0, 160));
};
cur.players.forEach((p, i) => { console.log('== ' + p.name); diff(old.players[i], p, ''); });
console.log('encounters unchanged', show(old.encounters) === show(cur.players && cur.encounters));

const hard = JSON.parse(rd('tests/fixtures/hard-day.json')).encounters;
for (const [t, d] of [['before', old], ['after', cur]]) {
  const day = () => ({ players: JSON.parse(show(d.players)), encounters: JSON.parse(show(hard)) });
  const m = Tac.monteCarlo(day(), {}, 600, 1000);
  const used = {};
  for (let s = 1; s <= 40; s++) {
    const text = show(Tac.runDay(day(), { seed: s, record: true }));
    ['Wild Shape', 'Cunning Strike', 'Hunger of Hadar', 'Fury of the Small', 'Invisibility', 'Expeditious Retreat', 'Dagger Thrown (off-hand)', 'Lesser Restoration', 'Daylight'].forEach(n => { used[n] = (used[n] || 0) + (text.split(n).length - 1); });
  }
  console.log(t, 'hard day, 600 runs: cleared', (100 * m.cleared).toFixed(1) + '%', 'party lost', (100 * m.partyLost).toFixed(1) + '%', 'any death', (100 * m.anyDeath).toFixed(1) + '%');
  console.log('  mentions in 40 recorded days', show(used));
}
