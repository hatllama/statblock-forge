/* The whole tests/ai-compare.js table as a work queue, and the tools to read it (docs/ai-v2.md "The AI table").
   A full table is about 340 scenarios; played one process after another it takes hours, so each scenario is its own job
   on a pool of processes (the slowest ones start first-come, so the wall time is near the longest single scenario).

     node tools/ac-table.js run  <out dir> [runs=200] [procs=cpus-1] [filter regex] [--code <dir>]
         plays every scenario as `ai-compare <runs> '^TOKEN( |$)'` and writes one q-NNNN-TOKEN.txt per scenario into <out dir>
         (--code: the repository folder whose tests to play, default this one: a "before" is a copy of an older commit,
         made with `git archive <commit> | tar -x -C <dir>`; the folder must not change while the table runs)
     node tools/ac-table.js cmp  <base dir> <new dir>
         the rows whose win rate moved by more than 2 standard errors (combined), and how many rows are new, gone or identical
     node tools/ac-table.js flat <dir> [--list]
         the rows that cannot show a change: a win rate of 0 to 0.5 or 99.5 to 100 percent (--list names them),
         counted per scenario family (the letters before the first digit of the scenario's name)

   Not part of `npm test`. Node only, no dependencies. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, execFileSync } = require('child_process');

// one table row: "  <arm label>   31.5±3.3%  ..." under a scenario's title line (a line that starts with a non-space)
const ROW = /^  (\S.*?)\s+(\d+(?:\.\d+)?)±(\d+(?:\.\d+)?)%/;
function readTable(dir) {
  const rows = new Map();
  for (const f of fs.readdirSync(dir).filter(f => /\.txt$/.test(f) && !/^time\.txt$/.test(f)).sort()) {
    let sc = '';
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
      const m = line.match(ROW);
      if (m) rows.set(sc + ' | ' + m[1].trim(), { w: +m[2], se: +m[3] });
      else if (line.trim() && !/^\s/.test(line)) sc = line.trim();
    }
  }
  return rows;
}
const family = key => { const t = key.split(' ')[0]; const m = t.match(/^[A-Za-z]+/); return m ? m[0].toUpperCase() : t; };

function run(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--code') flags.code = argv[++i]; else pos.push(argv[i]);
  const [outArg, runsArg, procsArg, filt] = pos;
  if (!outArg) throw new Error('usage: node tools/ac-table.js run <out dir> [runs] [procs] [filter] [--code <dir>]');
  const code = path.resolve(flags.code || path.join(__dirname, '..'));
  const out = path.resolve(outArg), N = +runsArg || 200, P = +procsArg || Math.max(1, os.cpus().length - 1);
  fs.mkdirSync(out, { recursive: true });
  // the scenario list comes from a 1-run pass (kept in <out>/list.txt): the first word of each title line
  const listFile = path.join(out, 'list.txt');
  let tokens;
  if (fs.existsSync(listFile)) tokens = fs.readFileSync(listFile, 'utf8').split(/\r?\n/).filter(Boolean);
  else {
    const txt = execFileSync('node', ['tests/ai-compare.js', '1', '.'], { cwd: code, maxBuffer: 1 << 28 }).toString();
    tokens = [];
    for (const line of txt.split(/\r?\n/)) if (line.trim() && !/^\s/.test(line) && !/^The AI/.test(line)) { const t = line.split(' ')[0]; if (!tokens.includes(t)) tokens.push(t); }
    fs.writeFileSync(listFile, tokens.join('\n') + '\n');
  }
  const all = tokens;
  if (filt) tokens = tokens.filter(t => new RegExp(filt).test(t));
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let next = 0, running = 0; const t0 = Date.now(), times = [];
  const finish = () => {
    fs.writeFileSync(path.join(out, 'time.log'), times.join('\n') + `\nTOTAL ${Math.round((Date.now() - t0) / 1000)}s\n`);
    fs.writeFileSync(path.join(out, 'done'), '');
    console.log('done', tokens.length, 'jobs', Math.round((Date.now() - t0) / 1000) + 's');
  };
  const go = () => {
    while (running < P && next < tokens.length) {
      const t = tokens[next++], s = Date.now(); running++;
      const f = fs.openSync(path.join(out, 'q-' + String(all.indexOf(t)).padStart(4, '0') + '-' + t.replace(/\W/g, '_') + '.txt'), 'w');
      const ch = spawn('node', ['tests/ai-compare.js', String(N), '^' + esc(t) + '( |$)'], { cwd: code, stdio: ['ignore', f, f] });
      ch.on('exit', c => { fs.closeSync(f); running--; times.push(`${t} ${c} ${Math.round((Date.now() - s) / 1000)}s`); go(); if (!running && next >= tokens.length) finish(); });
    }
  };
  console.log(tokens.length, 'jobs on', P, 'procs, code', code);
  if (!tokens.length) finish(); else go();
}

function cmp(argv) {
  const [A, B] = argv;
  if (!A || !B) throw new Error('usage: node tools/ac-table.js cmp <base dir> <new dir>');
  const a = readTable(A), b = readTable(B);
  let same = 0, moved = 0, worse = 0, better = 0, only = 0;
  for (const [k, y] of b) {
    const x = a.get(k);
    if (!x) { only++; continue; }
    if (x.w === y.w) { same++; continue; }
    moved++;
    const se = Math.sqrt(x.se * x.se + y.se * y.se), d = y.w - x.w;
    if (d < -2 * se) { worse++; console.log('WORSE ', k, x.w, '->', y.w, '(2SE ' + (2 * se).toFixed(1) + ')'); }
    else if (d > 2 * se) { better++; console.log('BETTER', k, x.w, '->', y.w); }
  }
  console.log(`rows: ${b.size}; identical ${same}; moved ${moved} (worse beyond 2 SE ${worse}, better ${better}); new rows ${only}; base rows missing ${[...a.keys()].filter(k => !b.has(k)).length}`);
}

function flat(argv) {
  const dir = argv.find(x => x[0] !== '-'), list = argv.includes('--list');
  if (!dir) throw new Error('usage: node tools/ac-table.js flat <dir> [--list]');
  const rows = readTable(dir), by = {};
  let n = 0;
  for (const [k, v] of rows) {
    n++;
    const f = family(k), g = by[f] || (by[f] = { rows: 0, flat: 0, names: [] });
    g.rows++;
    if (v.w <= 0.5 || v.w >= 99.5) { g.flat++; g.names.push(k + '  ' + v.w + '%'); }
  }
  const total = Object.values(by).reduce((s, g) => s + g.flat, 0);
  console.log(`rows ${n}; flat (0-0.5 or 99.5-100 percent win) ${total} (${(total / n * 100).toFixed(1)} percent)`);
  for (const f of Object.keys(by).sort((p, q) => by[q].flat - by[p].flat)) if (by[f].flat) {
    console.log(`  ${f.padEnd(8)} ${String(by[f].flat).padStart(4)} of ${String(by[f].rows).padStart(4)}`);
    if (list) by[f].names.forEach(x => console.log('      ' + x));
  }
}

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  const fn = { run, cmp, flat }[cmd];
  if (!fn) { console.error('usage: node tools/ac-table.js run|cmp|flat ... (see the top of the file)'); process.exit(2); }
  fn(rest);
}
module.exports = { readTable, family };
