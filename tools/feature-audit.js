/* The 2024 coverage matrix (docs/ai-v2.md "2024 coverage"): every name in tools/phb-features.js is put on a made-up character sheet, the sheet is
   read by the real sheet reader, and the reader's own ledger (ext.features) says how the War Table plays it:
     modelled       a rule or an action plays it            (tested: a test or sample sheet names it)
     counted        it is in the sheet's printed numbers
     no fight rule  has no effect in a fight
     off            read, not played, with the reason
     MISSING        the reader does not know the name
   node tools/feature-audit.js [--gaps] [out.md] */
'use strict';
const fs = require('fs'), path = require('path');
const { load, ROOT } = require('./load-sources.js');
const P = require('./phb-features.js');
const SR = load().SheetReader;

const STATS = {
  Barbarian: 'STR 20 (+5)  DEX 14 (+2)  CON 18 (+4)  INT 8 (-1)  WIS 12 (+1)  CHA 10 (+0)',
  Fighter: 'STR 20 (+5)  DEX 14 (+2)  CON 18 (+4)  INT 14 (+2)  WIS 12 (+1)  CHA 10 (+0)',
  Paladin: 'STR 20 (+5)  DEX 10 (+0)  CON 16 (+3)  INT 8 (-1)  WIS 12 (+1)  CHA 18 (+4)',
  Ranger: 'STR 12 (+1)  DEX 20 (+5)  CON 14 (+2)  INT 10 (+0)  WIS 18 (+4)  CHA 8 (-1)',
  Rogue: 'STR 8 (-1)  DEX 20 (+5)  CON 14 (+2)  INT 16 (+3)  WIS 12 (+1)  CHA 10 (+0)',
  Monk: 'STR 10 (+0)  DEX 20 (+5)  CON 16 (+3)  INT 10 (+0)  WIS 18 (+4)  CHA 8 (-1)',
  Bard: 'STR 8 (-1)  DEX 16 (+3)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 20 (+5)',
  Cleric: 'STR 14 (+2)  DEX 10 (+0)  CON 16 (+3)  INT 10 (+0)  WIS 20 (+5)  CHA 12 (+1)',
  Druid: 'STR 8 (-1)  DEX 14 (+2)  CON 16 (+3)  INT 12 (+1)  WIS 20 (+5)  CHA 10 (+0)',
  Sorcerer: 'STR 8 (-1)  DEX 14 (+2)  CON 16 (+3)  INT 10 (+0)  WIS 12 (+1)  CHA 20 (+5)',
  Warlock: 'STR 8 (-1)  DEX 14 (+2)  CON 16 (+3)  INT 10 (+0)  WIS 12 (+1)  CHA 20 (+5)',
  Wizard: 'STR 8 (-1)  DEX 14 (+2)  CON 16 (+3)  INT 20 (+5)  WIS 12 (+1)  CHA 10 (+0)',
};
/* a sheet with weapons of every shape, so a feature that needs one finds it */
const WEAPONS = ['Greatsword | +11 | 2d6+5 slashing', 'Shortsword | +11 | 1d6+5 piercing', 'Scimitar | +11 | 1d6+5 slashing', 'Glaive | +11 | 1d10+5 slashing', 'Longbow | +8 | 1d8+2 piercing', 'Hand Crossbow | +8 | 1d6+2 piercing'];
const SPELLS = {
  Bard: 'Vicious Mockery, Healing Word, Hypnotic Pattern, Heroism, Command', Cleric: 'Sacred Flame, Guidance, Healing Word, Bless, Spirit Guardians, Cure Wounds',
  Druid: 'Produce Flame, Starry Wisp, Healing Word, Call Lightning, Moonbeam, Entangle', Sorcerer: 'Fire Bolt, Shield, Fireball, Scorching Ray, Hold Person, Summon Dragon',
  Warlock: 'Eldritch Blast, Hex, Hold Person, Hypnotic Pattern, Misty Step', Wizard: 'Fire Bolt, Shield, Fireball, Scorching Ray, Hold Person, Misty Step',
  Paladin: "Divine Smite, Bless, Hunter's Mark", Ranger: "Hunter's Mark, Cure Wounds, Entangle", Fighter: 'Fire Bolt, Shield, Scorching Ray', Rogue: 'Fire Bolt, Shield, Hold Person',
};
const casts = (cls, sub) => ['Bard', 'Cleric', 'Druid', 'Sorcerer', 'Warlock', 'Wizard', 'Paladin', 'Ranger'].includes(cls) || /Eldritch Knight|Arcane Trickster/.test(sub || '');
function sheet(cls, sub, lines, level) {
  const L = level || 20;
  return [`Audit Sheet`, `Level ${L} Human ${cls}${sub ? ` (${sub})` : ''}`, 'Armor Class 18   Hit Points 150   Speed 30 ft.', STATS[cls], 'Saving Throws: Str +6, Dex +6',
    'Attacks', ...WEAPONS, ...(casts(cls, sub) ? ['Spellcasting: save DC 19, +11 to hit', `Spells: ${SPELLS[cls]}`] : []), 'Inventory: Plate Armor, Shield', ...lines].join('\n');
}
const norm = n => SR.featNorm ? SR.featNorm(n) : String(n).toLowerCase().replace(/[’‘]/g, "'");
/* how the reader took one name, and why */
function verdict(text, name) {
  let c;
  try { c = SR.read(text).player; } catch (e) { return { how: 'MISSING', why: 'sheet not read: ' + e.message }; }
  const n = norm(name), x = (c.ext.features || []).find(f => norm(f.name) === n);
  if (!x) return { how: 'MISSING', why: 'the name is not on the reader\'s list' };
  if (x.how === 'not modelled') return x.why ? { how: 'off', why: x.why } : { how: 'MISSING', why: '' };
  return { how: x.how, why: x.why || '' };
}

const proof = fs.readdirSync(path.join(ROOT, 'tests')).filter(f => /^suite-.*\.js$/.test(f) || f === 'run.js').map(f => ({ f: 'tests/' + f, t: fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8').toLowerCase().replace(/\\'/g, "'").replace(/[’‘]/g, "'") }));
const provenBy = name => { const n = name.toLowerCase().replace(/[’‘]/g, "'"); return proof.filter(p => p.t.includes(n)).map(p => p.f)[0] || ''; };

const rows = [];
const add = (group, owner, level, name, v) => rows.push({ group, owner, level, name, how: v.how, why: v.why, test: v.how === 'modelled' || v.how === 'counted' ? provenBy(name) : '' });

for (const cls in P.CLASSES) {
  const C = P.CLASSES[cls], base = P.feats(C.base);
  const run = (sub, list, group, owner) => {
    const all = sub ? base.concat(P.feats(C.subs[sub])) : base;
    const text = sheet(cls, sub, ['Class Features: ' + all.map(f => f.name).join(', ')]);
    for (const f of list) add(group, owner, f.level, f.name, verdict(text, f.name));
  };
  run('', base, 'Class', cls);
  for (const sub in C.subs) run(sub, P.feats(C.subs[sub]), 'Subclass', `${cls}: ${sub}`);
}
for (const [cls, label, names] of P.OPTIONS) {
  const sub = cls === 'Fighter' ? 'Battle Master' : '';
  for (const name of P.list(names)) add('Class option', `${cls} ${label}`, 0, name, verdict(sheet(cls, sub, [`Class Features: ${cls === 'Fighter' ? 'Combat Superiority' : 'Spellcasting'}`, `${label}: ${name}`]), name));
}
for (const sp in P.SPECIES) {
  const names = P.list(P.SPECIES[sp]);
  for (const name of names) add('Species', sp, 0, name, verdict(sheet('Fighter', '', [`Species Traits: ${names.join(', ')}`]).replace('Human', sp), name));
}
for (const kind in P.FEATS) for (const name of P.list(P.FEATS[kind])) {
  const style = kind === 'Fighting Style';
  add('Feat', kind, 0, name, verdict(sheet('Fighter', '', [style ? `Fighting Style: ${name}` : `Feats: ${name}`]), name));
}

const HOWS = ['modelled', 'counted', 'no fight rule', 'off', 'MISSING'];
const args = process.argv.slice(2), gaps = args.includes('--gaps'), out = args.find(a => a !== '--gaps');
const tally = list => HOWS.map(h => `${h} ${list.filter(r => r.how === h).length}`).join(', ');
const lines = ['# 2024 coverage matrix', '', 'Generated by `node tools/feature-audit.js`. The names are from `tools/phb-features.js` (written from memory, not checked against the book).',
  '"Tested" means a test file names the feature; it is a pointer to read, not a proof of every clause of the rule.', '', `**Totals:** ${rows.length} rows: ${tally(rows)}.`, ''];
let head = '';
for (const r of rows) {
  if (gaps && r.how !== 'MISSING' && r.how !== 'off') continue;
  const h = `${r.group}: ${r.owner}`;
  if (h !== head) { head = h; lines.push('', `## ${h}`, '', `${tally(rows.filter(x => x.group === r.group && x.owner === r.owner))}`, '', '| Level | Name | How | Proof or reason |', '|---|---|---|---|'); }
  lines.push(`| ${r.level || ''} | ${r.name} | ${r.how} | ${r.test || r.why || (r.how === 'modelled' ? 'no test names it' : '')} |`);
}
if (out) { fs.writeFileSync(out, lines.join('\n') + '\n'); console.log(tally(rows), '→', out); }
else console.log(lines.join('\n'));
