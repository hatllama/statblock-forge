/* Engine and parser checks. No dependencies: `node tests/run.js` (or `npm test`).
   Loads the War Table engine and the statblock parser the same way the browser does (plain scripts that set globals),
   plays a few hundred fights, and fails loudly if a rule is broken. The checks are in tests/suite-*.js (harness.js says how
   they are cut into parts); this file runs them in order, then the browser smoke test and the learn hashes. */
'use strict';
const fs = require('fs');
const path = require('path');
const { check, section, part, counts } = require('./harness.js');

/* The learn log baseline (tests/fixtures/hashes-learn.txt) must match what the engine plays now, so it cannot drift
   silently: `KNOW=learn node tests/play-hash.js` runs in a child process beside these checks (it takes ~15 s on its own
   and overlaps them) and is compared at the end. Line endings are ignored (a Windows checkout writes the fixture with CRLF).
   After a change that moves play on purpose, regenerate the fixture and say what moved. */
const v2LearnHashes = !part('site') ? null : new Promise(resolve => {
  const env = Object.assign({}, process.env, { KNOW: 'learn' });
  delete env.PREFIGHT;
  require('child_process').execFile(process.execPath, [path.join(__dirname, 'play-hash.js')], { env, maxBuffer: 1 << 24 }, (err, out) => resolve(err ? { err } : { out }));
});

require('./suite-shipped.js');
require('./suite-days.js');
require('./suite-board.js');
require('./suite-parser.js');
require('./suite-roster.js');
require('./suite-ai.js');
require('./suite-zones.js');
require('./suite-downed.js');
require('./suite-tiers.js');
require('./suite-boss.js');
require('./suite-mechanics.js');
require('./suite-rules2.js');
require('./suite-vocab.js');
require('./suite-sevrin.js');
require('./suite-ruggero.js');
require('./suite-violana.js');
require('./suite-charge.js');
require('./suite-maps.js');
require('./suite-summons.js');
require('./suite-phase8.js');
require('./suite-concentration.js');
require('./suite-phase9.js');
require('./suite-phase10.js');
require('./suite-phase14.js');
require('./suite-lastspells.js');
require('./suite-phase15.js');
require('./suite-gaps.js');
require('./suite-wards.js');
require('./suite-round2.js');
require('./suite-round3.js');
require('./suite-items.js');
require('./suite-accuracy.js');
require('./suite-unread.js');
require('./suite-porter.js');
require('./suite-sheet-check.js');
require('./suite-longrange.js');
require('./suite-sheet-features.js');
require('./suite-2024.js');
require('./suite-shape13b.js');

/* forge.js and war-table.js need a page: tests/smoke.js runs every shipped script in a stand-in one and drives the start-up render,
   the importer, the day export, a War Table fight and odds run, the settings selects and a workspace reload (it is async, so it runs last) */
(!part('site') ? Promise.resolve() : require('./smoke.js').smoke().then(results => {
  section('Browser smoke test: the whole site loads in a stub page and its main flows run');
  results.forEach(r => check(r.ok, r.msg));
}, e => { section('Browser smoke test'); check(false, 'the smoke test itself threw: ' + ((e && e.stack) || e)); })).then(() => v2LearnHashes).then(h => {
  if (!h) return;
  section('Logs: learn hashes match tests/fixtures/hashes-learn.txt');
  const lines = s => s.replace(/\r/g, '').split('\n').filter(Boolean);
  if (h.err) check(false, 'the hash script failed: ' + h.err.message);
  else {
    const want = lines(fs.readFileSync(path.join(__dirname, 'fixtures', 'hashes-learn.txt'), 'utf8')), got = lines(h.out);
    const diff = want.filter((l, i) => got[i] !== l);
    check(want.length === got.length && !diff.length, `${diff.length} of ${want.length} lines differ (first: ${diff[0] || '-'}); regenerate with KNOW=learn node tests/play-hash.js > tests/fixtures/hashes-learn.txt if the change is on purpose`);
  }
}).then(() => {
  const { checks, failures } = counts();
  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
});
