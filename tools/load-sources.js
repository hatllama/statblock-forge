/* Shared loader for the Phase 0 measuring scripts (tools/spell-coverage.js, tools/parser-notes.js; runs/phase0/REPORT.md).
   Loads the DOM-free scripts into a vm context the way tests/parse-dump.js does and gathers every statblock and sheet the repo ships:
     srd       data/srd-monsters.js (SRD 5.2 monsters, as statblock text)
     fixture   tests/statblocks/*.txt
     sheet     tests/sheets/* (text, D&D Beyond and Foundry JSON)
     party     data/party.js (CLASS_BUILDS, PARTY_PLAYERS) and parties/*.json: already built creatures, no text
   Read-only; touches no engine file. Plain Node (>=18). */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');

function load() {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  ['data/srd-monsters.js', 'data/party.js', 'js/spell-data.js', ...require('./parser-files.js').PARSER_FILES, 'js/sheet-reader.js'].forEach(f => {
    const tail = f === 'data/srd-monsters.js' ? '\n;globalThis.SRD_MONSTERS = SRD_MONSTERS;' : f === 'data/party.js' ? '\n;globalThis.CLASS_BUILDS = CLASS_BUILDS; globalThis.PARTY_PLAYERS = PARTY_PLAYERS;' : '';
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8') + tail, ctx, { filename: f });
  });
  return ctx;
}

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const clean = n => String(n || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

/* every statblock text the repo ships: [{ src, id, name, text }] */
function statblocks(ctx) {
  const out = ctx.SRD_MONSTERS.map(m => ({ src: 'srd', id: m.id, name: m.name, text: m.text }));
  fs.readdirSync(path.join(ROOT, 'tests/statblocks')).filter(f => /\.txt$/.test(f)).forEach(f => out.push({ src: 'fixture', id: f, name: f.replace(/\.txt$/, ''), text: read('tests/statblocks/' + f) }));
  return out;
}

/* every sample sheet: [{ id, file, text }] */
function sheets() {
  return fs.readdirSync(path.join(ROOT, 'tests/sheets')).filter(f => /\.(txt|json)$/.test(f)).map(f => ({ id: f, file: f, text: read('tests/sheets/' + f) }));
}

/* the spell names a sheet lists (before the simulator drops the ones it has no rules for), via the sheet reader's own facts readers */
function sheetFacts(ctx, text) {
  const SR = ctx.SheetReader, s = text.trim();
  if (/^[{[]/.test(s)) {
    let obj = JSON.parse(s);
    if (obj && obj.data && (obj.data.stats || obj.data.classes)) obj = obj.data;
    if (obj && obj.stats && obj.classes) return SR.fromDDB(obj);
    if (obj && (obj.system || obj.data) && Array.isArray(obj.items)) return SR.fromFoundry(obj);
    return null;
  }
  return SR.fromText(s);
}

/* the built creatures that are already played from data: [{ id, name, src, c }] */
function party(ctx) {
  const out = [];
  const add = (src, list) => (list || []).forEach(c => out.push({ src, id: src + ':' + c.name, name: c.name, c }));
  add('class-build', JSON.parse(JSON.stringify(ctx.CLASS_BUILDS)));
  add('default-party', JSON.parse(JSON.stringify(ctx.PARTY_PLAYERS)));
  const dir = path.join(ROOT, 'parties');
  if (fs.existsSync(dir)) fs.readdirSync(dir).filter(f => /\.json$/.test(f)).forEach(f => { try { add(f.replace(/\.json$/, ''), JSON.parse(read('parties/' + f)).players); } catch (e) { /* not a party file */ } });
  return out;
}

/* the spell names a statblock text lists on its spellcasting lines ("At Will: A, B", "2/Day Each: C (level 4 version)", "Cantrips (at will): d, e",
   "1st level (4 slots): f"), lower-cased, with parentheses and stars removed */
const SPELL_LINE = /^(?:at[ -]will|cantrips?\b[^:]*|\d+(?:st|nd|rd|th)[ -]level\b[^:]*|\d+ ?\/ ?day(?: each)?|\d+ ?\/ ?rest(?: each)?)\s*:\s*(.+)$/i;
function textSpells(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach(line => {
    const m = SPELL_LINE.exec(line.trim().replace(/^[*_\s]+/, ''));
    if (!m) return;
    let depth = 0, cur = '';
    const push = () => { const n = clean(cur.replace(/\([^)]*\)/g, '').replace(/[*_]/g, '').replace(/\.$/, '')); if (n) out.push(n); cur = ''; };
    for (const ch of m[1]) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth <= 0) push(); else cur += ch; }
    push();
  });
  return out;
}

module.exports = { ROOT, load, statblocks, sheets, sheetFacts, party, textSpells, clean };
