/* What every test file shares: the engine and the parser loaded as the browser loads them, check() and section(), and the parts. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const { ENGINE_FILES, loadEngine } = require('../tools/engine-files.js');
const { PARSER_FILES } = require('../tools/parser-files.js');
const Tac = loadEngine();
const Parser = (() => {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['data/srd-items.js', 'js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  return ctx.StatblockParser;
})();
const fixture = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));

let failures = 0, checks = 0;
function check(ok, msg) { checks++; if (!ok) { failures++; console.log('  FAIL', msg); } else if (process.env.VERBOSE) console.log('  ok', msg); }
function section(name) { console.log('\n' + name); }

/* The suite is cut into parts that tests/parallel.js (`npm test`) runs side by side, one process each: TEST_PART=<name> runs one,
   no TEST_PART runs everything in this one process (`node tests/run.js`). A part is a run of sections inside
   `if (part('name')) { … }`; one part may span several tests/suite-*.js files, each with its own `if`. Consts shared between
   sections must be in the same block, or exported by tests/lib-*.js. Every new section goes inside a part:
   one outside any part would run in all of them. A new suite file is required by tests/run.js (nothing else finds it).
   A new part also goes in tests/parallel.js (it fails if the two lists differ). */
const PARTS = ['core', 'parser','daysopen', 'dayslearn', 'ai', 'ai2', 'zones', 'downed', 'drop', 'tiers', 'boss', 'custom', 'maps0', 'maps1', 'maps2', 'late', 'spells', 'phase14', 'lastspells', 'phase15', 'gaps', 'cover', 'shape13b', 'site'];
const PART = process.env.TEST_PART || '';
if (PART && !PARTS.includes(PART)) throw new Error('unknown TEST_PART ' + PART + ' (parts: ' + PARTS.join(', ') + ')');
function part(name) { if (!PARTS.includes(name)) throw new Error('part not in PARTS: ' + name); return !PART || PART === name; }

const counts = () => ({ checks, failures });

module.exports = { ENGINE_FILES, loadEngine, PARSER_FILES,ROOT, Tac, Parser, fixture, check, section, PARTS, PART, part, counts };
