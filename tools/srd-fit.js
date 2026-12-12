/* How much of an official monster the statblock reader models: "full" or "partial" (data/srd-monsters.js carries it as `fit`, with the
   names of what is left out as `lost`). Shared by tools/build-srd.js (writes it) and tests/suite-roster.js (checks it has not gone stale
   after a parser change: rebuild with `node tools/build-srd.js <5e-database clone>` when it fails).

   Partial = the reader's own notes say a trait, action, bonus action, reaction or legendary action is left out or not modelled, a
   Multiattack option is not modelled, or no action could be made. Not counted: spells skipped (utility or buff spells with no fight
   effect, listed in the notes), flavour and movement-only text, resistances (modelled hit by hit), and "requiring no spell components"
   boilerplate of a spell menu. Plain Node, DOM-free. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

// loads the statblock reader the way the tests do (no data files needed)
function loadParser() {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  ['js/spell-data.js', ...require('./parser-files.js').PARSER_FILES].forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f }));
  return ctx.StatblockParser;
}

// [pattern, what to call it when the note has no quoted name]
const LOST = [
  [/^(?:Action|Bonus Action|Reaction|Legendary Action|Lair Action) "(.+)" has nothing the simulator can model; left out\.$/, null],
  [/^Trait "(.+)" has no combat number; left out\.$/, null],
  [/^Trait "(.+?)" (?:isn't modelled|is set off by what other creatures do; not modelled)/, null],
  [/^Multiattack can swap an attack/, 'Multiattack swap'],
  [/^Multiattack: /, 'Multiattack'],
  [/^Lair actions found but none/, 'Lair actions'],
  [/^No usable actions found/, 'No actions'],
  [/^([A-Z][A-Za-z' -]+): (?!requiring no).*(?:not modelled|isn't modelled)/, null],
];

function lostOf(notes) {
  const out = [];
  (notes || []).forEach(n => {
    for (const [re, name] of LOST) {
      const m = re.exec(n);
      if (m) { const nm = name || m[1]; if (out.indexOf(nm) < 0) out.push(nm); return; }
    }
  });
  return out;
}

// { fit: 'full' | 'partial', lost: [names] } for one statblock text
function fitOf(parser, text) {
  const r = parser.parse(text), m = r.monsters && r.monsters[0];
  if (!m) return { fit: 'partial', lost: ['Not read'] };
  let lost = lostOf(m._notes);
  // no actions, and nothing else left out: every entry was read or named as having no fight effect (Shrieker Fungus, the Seahorse's Bubble Dash, a
  // creature trait); an entry the reader could not read has a note of its own above
  if (lost.length === 1 && lost[0] === 'No actions') lost = [];
  return { fit: lost.length ? 'partial' : 'full', lost };
}

module.exports = { loadParser, lostOf, fitOf };
