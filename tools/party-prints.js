/* Prints PARTY_PRINTS for js/party-update.js: a fingerprint of every version of each default party member in the git
   history of data/party.js since it became the level-5 group. Run once when saves began recording partyBase; the list
   is frozen, so there is no need to run it again. `node tools/party-prints.js <last commit to include>` */
'use strict';
const path = require('path'), fs = require('fs'), vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/party-update.js'), 'utf8') + ';globalThis.print = partyPrint;', ctx);
const out = {};
for (const h of git(['log', '--format=%h', process.argv[2] || 'HEAD', '--', 'data/party.js']).split('\n').filter(Boolean)) {
  const d = {};
  vm.createContext(d);
  vm.runInContext(git(['show', h + ':data/party.js']) + ';globalThis.PP = typeof CLASS_BUILDS !== "undefined" && typeof PARTY_PLAYERS !== "undefined" ? JSON.stringify(PARTY_PLAYERS) : null;', d);
  if (!d.PP) continue;
  for (const p of JSON.parse(d.PP)) if (/^c5-/.test(p.id)) { const list = out[p.id] || (out[p.id] = []), pr = ctx.print(p); if (!list.includes(pr)) list.push(pr); }
}
console.log('const PARTY_PRINTS = {');
for (const id of Object.keys(out)) console.log(`  '${id}': [${out[id].map(x => `'${x}'`).join(', ')}],`);
console.log('};');
