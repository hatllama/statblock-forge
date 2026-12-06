// node featdiff.js <code folder>: the FEAT 'plain' and 'features' parties of tests/ai-compare.js as that folder's sheet reader reads them (names of actions, ext keys)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.resolve(process.argv[2]);
const { PARSER_FILES } = require(path.join(root, 'tools/parser-files.js'));
const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
const src = fs.readFileSync(path.join(root, 'tests/ai-compare.js'), 'utf8');
const m = src.match(/const FEAT_SHEETS = (\[[\s\S]*?\n\]);/);
const SHEETS = eval(m[1]);
for (const on of [false, true]) SHEETS.forEach((s, i) => {
  const lines = s.slice(0, -1).concat(on ? s[s.length - 1] : ['Features: Extra Attack']);
  const c = ctx.SheetReader.read(lines.join('\n'), { id: 'feat' + i }).player;
  console.log((on ? 'F ' : 'P ') + s[0] + ': ' + c.actions.map(a => a.name + (a.freq && a.freq.uses ? '/' + a.freq.uses : '')).join(', ') + ' | ext ' + Object.keys(c.ext).sort().join(','));
});
