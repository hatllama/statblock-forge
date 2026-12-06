// compare two ai-compare table folders: node cmp.js <base dir> <new dir>; prints rows whose win rate moved more than 2 SE (combined)
const fs = require('fs'), path = require('path');
const [A, B] = process.argv.slice(2);
const read = dir => {
  const out = new Map();
  for (const f of fs.readdirSync(dir).filter(f => /\.txt$/.test(f) && f !== 'time.txt')) {
    let sc = '';
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^  (\S.*?)\s+(\d+(?:\.\d+)?)±(\d+(?:\.\d+)?)%/);
      if (m) out.set(sc + ' | ' + m[1].trim(), { w: +m[2], se: +m[3] });
      else if (line.trim() && !/^\s/.test(line)) sc = line.trim();
    }
  }
  return out;
};
const a = read(A), b = read(B);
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
