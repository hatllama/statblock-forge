/* `npm test`: the parts of tests/run.js, each in its own process, as many at once as the machine has cores.
   `node tests/parallel.js --fast` (`npm run test:fast`) runs only the quick parts. `node tests/run.js` still runs everything in one
   process. A part's output is printed only when it fails (VERBOSE=1: always). */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { execFile } = require('child_process');

// slowest first, so they start first when there are fewer cores than parts
const FULL = ['ai2', 'tiers', 'boss', 'daysopen', 'dayslearn', 'downed', 'zones', 'drop', 'core', 'parser', 'site', 'maps0', 'maps1', 'maps2', 'custom', 'ai', 'late', 'spells', 'phase14', 'lastspells', 'phase15', 'gaps', 'cover', 'shape13b'];
// shipped scripts, engine modules, areas, terrain, sizes, parser; summons and the phase 8-11 rules; the browser smoke test and learn hashes
const FAST = ['core', 'parser', 'late', 'site'];

const fast = process.argv.includes('--fast'), parts = fast ? FAST : FULL, t0 = Date.now();
const secs = from => ((Date.now() - from) / 1000).toFixed(1) + ' s';

function run(name) {
  const start = Date.now();
  return new Promise(resolve => {
    const env = Object.assign({}, process.env, { TEST_PART: name });
    execFile(process.execPath, [path.join(__dirname, 'run.js')], { env, maxBuffer: 1 << 26 }, (err, out, errOut) => {
      const m = /\n(\d+)\/(\d+) checks passed\s*$/.exec(out);
      const ok = !err && !!m && m[1] === m[2];
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(7)} ${m ? m[1] + '/' + m[2] : 'did not finish'}  (${secs(start)})`);
      if (!ok || process.env.VERBOSE) console.log(out + errOut);
      resolve({ name, ok, passed: m ? +m[1] : 0, total: m ? +m[2] : 0 });
    });
  });
}

// a part harness.js knows and this list does not would silently never run
const known = /^const PARTS = \[([^\]]*)\]/m.exec(fs.readFileSync(path.join(__dirname, 'harness.js'), 'utf8'))[1].match(/\w+/g);
if (known.slice().sort().join() !== FULL.slice().sort().join()) { console.error('FAIL: the part lists in tests/harness.js and tests/parallel.js differ'); process.exit(1); }
// and so would a suite file run.js does not require
const runner = fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8');
const orphans = fs.readdirSync(__dirname).filter(f => /^suite-.*\.js$/.test(f) && !runner.includes(`require('./${f}')`));
if (orphans.length) { console.error('FAIL: tests/run.js does not require ' + orphans.join(', ')); process.exit(1); }

const queue = parts.slice(), results = [];
const worker = () => queue.length ? run(queue.shift()).then(r => { results.push(r); return worker(); }) : Promise.resolve();
Promise.all(Array.from({ length: Math.max(1, Math.min(parts.length, os.cpus().length - 2)) }, worker)).then(() => {
  const sum = k => results.reduce((s, r) => s + r[k], 0), bad = results.filter(r => !r.ok).map(r => r.name);
  console.log(`\n${sum('passed')}/${sum('total')} checks passed in ${secs(t0)}${fast ? ' (fast subset: run `npm test` before merging)' : ''}`);
  if (bad.length) console.log('failed parts: ' + bad.join(', ') + ' (rerun one with TEST_PART=<name> node tests/run.js)');
  process.exit(bad.length ? 1 : 0);
});
