#!/usr/bin/env node
/* What the parser and the sheet reader say they could not model, counted (Phase 0, runs/phase0/REPORT.md).
     node tools/parser-notes.js            markdown report on stdout
     node tools/parser-notes.js --json     the same numbers as JSON
   Runs StatblockParser over every statblock the repo ships (SRD 5.2 monsters in data/srd-monsters.js, tests/statblocks) and SheetReader over
   every sample sheet (tests/sheets), collects each creature's `_notes`, sorts every note into a bucket by its wording, and ranks the dropped
   features by how many creatures or sheets lose them. A bucket's "kind" says what the note means:
     dropped   the feature is left out or only partly read (the simulator plays without it)
     modelled  the feature is read; the note only says the export or the AI treats it differently
     info      nothing was lost (flavour, already counted, gear, what the sheet reader used)
     assumed   the parser guessed a missing number
   Read-only and DOM-free; changes no engine behaviour. */
'use strict';
const L = require('./load-sources.js');
const PHB = require('./phb-spells.js');

const ctx = L.load();
const spellTag = {};
PHB.forEach(s => { spellTag[L.clean(s.name)] = s.tag; });

/* ---------- the buckets, first match wins: [id, kind, label, test, items(match, note) -> [names]] ---------- */
const split = s => s.split(/,\s*/).map(x => x.replace(/\s*\(.*$/, '').replace(/[….]+$/, '').trim()).filter(Boolean);
const quoted = m => [m[2] ? m[1] + ': ' + m[2] : m[1]];
const BUCKETS = [
  ['spell-skipped', 'dropped', 'Spell skipped (no rules for it, or no combat effect)', /^(?:Spells skipped[^:]*|Not in its spell list[^:]*): (.+?)\.?$/, m => split(m[1])],
  ['menu-unmodelled', 'dropped', 'Spell or feature in a menu not modelled', /^[^:]+: ([a-z][a-z' ,\/-]*) not modelled\.$/, m => split(m[1])],
  ['action-dropped', 'dropped', 'Action, reaction or legendary action with nothing the simulator can model', /^(Action|Bonus Action|Reaction|Legendary Action|Lair Action) "(.+)" has nothing the simulator can model; left out\.$/, m => [m[1] + ': ' + m[2]]],
  ['trait-no-number', 'dropped', 'Trait with no combat number, left out', /^Trait "(.+)" has no combat number; left out\.$/, m => [m[1]]],
  ['trait-not-modelled', 'dropped', 'Trait not modelled', /^Trait "(.+?)" (?:isn't modelled|is set off by what other creatures do; not modelled)\b/, m => [m[1]]],
  ['trait-oa', 'dropped', 'Trait: no opportunity attacks, the rest not modelled', /^Trait "(.+)": can't make opportunity attacks \(War Table\); the rest isn't modelled\.$/, m => [m[1]]],
  ['multiattack-swap', 'dropped', 'Multiattack option to swap an attack not modelled', /^Multiattack can swap an attack/, () => ['Multiattack swap']],
  ['multiattack-other', 'dropped', 'Multiattack not read', /^Multiattack: /, () => ['Multiattack']],
  ['lair-none', 'dropped', 'Lair actions found but none converted', /^Lair actions found but none/, () => ['Lair actions']],
  ['sheet-not-modelled', 'dropped', 'Sheet feature not modelled', /^(.+?) \((.+)\) isn't modelled\.$/, m => [m[1]]],
  ['sheet-no-rules', 'dropped', 'Sheet class feature, species trait or feat with no fight rules', /^(.+?) \(no fight rules\): (.+?)\.?$/, (m) => split(m[2]).map(n => m[1] + ': ' + n)],
  ['sheet-weapon', 'dropped', 'Weapon on the sheet with no attack bonus or damage', /^Weapons in the pack with no attack bonus or damage on the sheet: (.+?)\.?$/, m => split(m[1]).map(n => n.replace(/ ×\d+$/, ''))],
  ['sheet-item-off', 'dropped', 'Magic item that does not work (attunement) or cannot be read', /^(?:Magic items that do not work: (.+?)\.?|(.+?): only a spellcaster can read it\.)$/, m => split(m[1] || m[2])],
  ['partial', 'dropped', 'A clause of a modelled feature is not modelled', /not modelled|isn't modelled|aren't counted|never models|the rest isn't|is not counted/i, (m, n) => [n.split(':')[0].slice(0, 60)]],
  ['assumed', 'assumed', 'The parser assumed a missing number', /^(?:No |Creature type not recognised|Ability scores not found)|wasn't readable|was found, so/i, (m, n) => [n.slice(0, 70)]],
  ['resist-avg', 'modelled', 'Resistance / immunity / vulnerability (exact in the War Table, averaged in the export)', /modelled on the War Table hit by hit/, () => ['resist/immune/vulnerable']],
  ['wt-ai-blind', 'modelled', 'Modelled in the War Table but the AI does not plan for it', /the AI does not plan for it/, (m, n) => [n.split(':')[0].slice(0, 60)]],
  ['wt-only', 'modelled', 'Modelled in the War Table only (the exported day lacks it)', /War Table/, (m, n) => [n.split(':')[0].slice(0, 60)]],
  ['flavour', 'info', 'Flavour text, movement only or already counted in AC', /flavour text|is movement only|already counted in its Armor Class/, (m, n) => [(/^"([^"]+)"/.exec(n) || [0, n])[1]]],
  ['sheet-used', 'info', 'Sheet features the reader used', /^(?:Used in fights|Already in the stated speed and AC|Magic items in fights|Healing potions[^:]*): /, (m, n) => [n.split(':')[0]]],
  ['sheet-gear', 'info', 'Sheet gear', /^(?:Other gear|Armor and shields|Magic items and other consumables)\b/, (m, n) => [n.split(':')[0]]],
  ['modelled-other', 'modelled', 'Other modelled-feature notes', /./, (m, n) => [n.split(':')[0].slice(0, 60)]],
];
function bucketOf(note) {
  for (const b of BUCKETS) { const m = b[3].exec(note); if (m) return { b, items: b[4](m, note) }; }
  return null;
}
// names that are not a fight feature even though the sheet reader lists them (the sheet's own bookkeeping)
const NOISE = /ability score|^hit points|proficienc|languages|creature type|^size|^speed|^medium size|skill|tool|background|read a whole/i;

/* ---------- collect ---------- */
const subjects = [];                           // { group: 'srd'|'fixture'|'sheet', name, notes: [] }
L.statblocks(ctx).forEach(s => {
  const r = ctx.StatblockParser.parse(s.text);
  r.monsters.forEach(m => subjects.push({ group: s.src, name: m.name, notes: (m._notes || []).slice() }));
  if (!r.monsters.length) subjects.push({ group: s.src, name: s.name, notes: ['No creature found in this statblock.'], failed: true });
});
L.sheets().forEach(s => {
  try { const r = ctx.SheetReader.read(s.text); subjects.push({ group: 'sheet', name: s.file, notes: (r.player._notes || []).slice() }); }
  catch (e) { subjects.push({ group: 'sheet', name: s.file, notes: ['Could not read this sheet: ' + e.message], failed: true }); }
});

const byBucket = {}, items = {};
subjects.forEach(sub => sub.notes.forEach(note => {
  const hit = bucketOf(note);
  if (!hit) return;
  const id = hit.b[0], bk = byBucket[id] || (byBucket[id] = { id, kind: hit.b[1], label: hit.b[2], notes: 0, who: new Set(), byGroup: { srd: 0, fixture: 0, sheet: 0 } });
  bk.notes++; bk.who.add(sub.group + ':' + sub.name); bk.byGroup[sub.group]++;
  hit.items.forEach(name => {
    const key = id + '|' + L.clean(name);
    const it = items[key] || (items[key] = { bucket: id, kind: hit.b[1], name: name, who: new Set(), groups: { srd: new Set(), fixture: new Set(), sheet: new Set() } });
    it.who.add(sub.group + ':' + sub.name); it.groups[sub.group].add(sub.name);
  });
}));

const counts = { subjects: subjects.length, srd: subjects.filter(s => s.group === 'srd').length, fixture: subjects.filter(s => s.group === 'fixture').length, sheet: subjects.filter(s => s.group === 'sheet').length,
  notes: subjects.reduce((t, s) => t + s.notes.length, 0), withDropped: 0 };
// a drop that costs nothing in a fight: a utility spell (tag u) or sheet bookkeeping
const inert = i => ((i.bucket === 'spell-skipped' || i.bucket === 'menu-unmodelled') && spellTag[L.clean(i.name)] === 'u') || (i.bucket === 'sheet-no-rules' && NOISE.test(i.name.split(': ').pop()));
const droppedSubjects = new Set(), realSubjects = new Set();
Object.keys(items).forEach(k => { if (items[k].kind === 'dropped') items[k].who.forEach(w => { droppedSubjects.add(w); if (!inert(items[k])) realSubjects.add(w); }); });
counts.withDropped = droppedSubjects.size;
counts.withRealDrop = realSubjects.size;
const dropped = Object.keys(items).map(k => items[k]).filter(i => i.kind === 'dropped' && !(i.bucket === 'sheet-no-rules' && NOISE.test(i.name.split(': ').pop())))
  .sort((a, b) => b.who.size - a.who.size || a.name.localeCompare(b.name));
const noise = Object.keys(items).map(k => items[k]).filter(i => i.bucket === 'sheet-no-rules' && NOISE.test(i.name.split(': ').pop())).length;

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ counts, buckets: Object.keys(byBucket).map(k => Object.assign({}, byBucket[k], { who: byBucket[k].who.size })),
    dropped: dropped.map(i => ({ bucket: i.bucket, name: i.name, creatures: i.who.size, srd: i.groups.srd.size, fixture: i.groups.fixture.size, sheet: i.groups.sheet.size })) }, null, 1));
  process.exit(0);
}

/* ---------- markdown ---------- */
const out = [], P = s => out.push(s === undefined ? '' : s);
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '-';
P('# Parser and sheet-reader notes, counted');
P();
P('Generated by `node tools/parser-notes.js`. Every statblock the repo ships (SRD 5.2 monsters, tests/statblocks) went through `StatblockParser.parse`, every sample sheet (tests/sheets) through `SheetReader.read`; each creature\'s `_notes` were sorted into buckets by their wording.');
P();
P(`${counts.subjects} subjects (${counts.srd} SRD monsters, ${counts.fixture} fixture statblocks, ${counts.sheet} sample sheets), ${counts.notes} notes; **${counts.withDropped} subjects (${pct(counts.withDropped, counts.subjects)}) lose at least one feature; ${counts.withRealDrop} (${pct(counts.withRealDrop, counts.subjects)}) lose something other than a utility spell or sheet bookkeeping**.`);
P();
P('## Buckets');
P();
P('| Kind | Bucket | Notes | Subjects | SRD | Fixtures | Sheets |');
P('|---|---|---|---|---|---|---|');
const order = { dropped: 0, assumed: 1, modelled: 2, info: 3 };
Object.keys(byBucket).map(k => byBucket[k]).sort((a, b) => order[a.kind] - order[b.kind] || b.notes - a.notes).forEach(b => P(`| ${b.kind} | ${b.label} | ${b.notes} | ${b.who.size} | ${b.byGroup.srd} | ${b.byGroup.fixture} | ${b.byGroup.sheet} |`));
P();
P('## Dropped features, ranked by how many creatures or sheets lose them');
P();
P(`Each row is one feature, trait, action or spell name. "Subjects" counts distinct statblocks and sheets. The ${noise} sheet bookkeeping names (ability score increases, proficiencies, languages, size…) are left out. A spell tagged \`u\` is utility with no combat effect (a fine thing to skip).`);
P();
P('| # | Subjects | Dropped | Where it is lost | Seen in |');
P('|---|---|---|---|---|');
const bucketName = id => byBucket[id] ? byBucket[id].label : id;
dropped.slice(0, 80).forEach((i, n) => {
  const tag = i.bucket === 'spell-skipped' || i.bucket === 'menu-unmodelled' ? (spellTag[L.clean(i.name)] ? ` [${spellTag[L.clean(i.name)]}]` : '') : '';
  const who = Array.from(i.who).sort(); const g = ['srd', 'fixture', 'sheet'].map(k => i.groups[k].size ? `${k} ${i.groups[k].size}` : '').filter(Boolean).join(', ');
  P(`| ${n + 1} | ${i.who.size} | ${i.name}${tag} | ${bucketName(i.bucket)} | ${g}${who.length <= 3 ? ' (' + who.map(w => w.split(':')[1]).join('; ') + ')' : ''} |`);
});
if (dropped.length > 80) P(`| … | | ${dropped.length - 80} more with one source each | | |`);
P();
P('## Dropped features by kind of thing');
P();
const kindOf = {};
dropped.forEach(i => { const k = i.bucket === 'spell-skipped' || i.bucket === 'menu-unmodelled' ? 'spell' : i.bucket === 'action-dropped' ? 'action / reaction / legendary action' : i.bucket.indexOf('trait') === 0 ? 'monster trait' : i.bucket.indexOf('sheet-') === 0 ? 'sheet feature or item' : 'other'; (kindOf[k] = kindOf[k] || { names: 0, hits: 0 }); kindOf[k].names++; kindOf[k].hits += i.who.size; });
P('| Kind | Distinct names | Name x subject hits |');
P('|---|---|---|');
Object.keys(kindOf).sort((a, b) => kindOf[b].hits - kindOf[a].hits).forEach(k => P(`| ${k} | ${kindOf[k].names} | ${kindOf[k].hits} |`));
P();
/* how often the mechanics the plan lists show up in the statblock text itself (a frequency for "how many monsters need it", whether or not the parser reads it) */
const WORDS = [
  ['Frightened', /\bfrightened\b/i], ['Charmed', /\bcharmed\b/i], ['Prone', /\bprone\b/i], ['Grappled', /\bgrappled\b/i], ['Restrained', /\brestrained\b/i], ['Poisoned', /\bpoisoned\b/i],
  ['Paralyzed / Stunned', /\b(?:paralyzed|stunned)\b/i], ['Blinded', /\bblinded\b/i], ['Deafened', /\bdeafened\b/i], ['Exhaustion', /\bexhaustion\b/i], ['Invisible / Invisibility', /\binvisib/i],
  ['Darkvision', /\bdarkvision\b/i], ['Blindsight / Tremorsense / Truesight', /\b(?:blindsight|tremorsense|truesight)\b/i], ['Light or darkness in a rule (sunlight, bright light, dim light, darkness)', /\b(?:sunlight|bright light|dim light|magical darkness|darkness)\b/i],
  ['Fly speed', /\bfly \d+/i], ['Swim speed', /\bswim \d+/i], ['Burrow speed', /\bburrow \d+/i], ['Climb speed', /\bclimb \d+/i],
  ['Legendary Actions', /\blegendary actions\b/i], ['Lair Actions', /\blair actions\b/i], ['Legendary Resistance', /\blegendary resistance\b/i], ['Magic Resistance', /\bmagic resistance\b/i],
  ['Shapechanger / Shape-Shift / Polymorph', /\bshape-?shift|\bshapechanger\b|\bpolymorph\b|\bchange (?:its|their) shape\b/i], ['Regeneration', /\bregeneration\b/i], ['Pack Tactics', /\bpack tactics\b/i],
  ['Swallow / Engulf', /\b(?:swallow|engulf)/i], ['Mounted / rider / mount', /\b(?:mounted|mount\b|rider)\b/i], ['Summons / Create (a creature)', /\b(?:summons?|creates? (?:a|an|\d+))\b/i], ['Aura (an emanation of an effect)', /\baura\b/i], ['Teleport', /\bteleport/i],
  ['Opportunity attack rules', /\bopportunity attack/i], ['Advantage on an ally\'s attack (Help-like)', /\bhelp action\b|\bgrants? advantage\b/i], ['Squeeze / Tiny / Huge size', /\b(?:Tiny|Huge|Gargantuan)\b/],
];
// the Immunities / Resistances / Vulnerabilities lines name conditions (Charmed, Exhaustion, Poisoned…) without any rule using them: leave them out of the count
const allText = L.statblocks(ctx).map(s => Object.assign({}, s, { text: s.text.replace(/^[ \t]*(?:damage |condition )?(?:immunities|resistances|vulnerabilities)\b.*$/gim, '') }));
P('## Mechanics in the statblock text, by how many monsters mention them');
P();
P(`Of ${allText.filter(s => s.src === 'srd').length} SRD 5.2 monsters and ${allText.filter(s => s.src === 'fixture').length} fixture statblocks. Whether the parser reads each one is a separate question (the tables above); this is only the demand.`);
P();
P('| Mechanic | SRD monsters | Fixtures |');
P('|---|---|---|');
WORDS.map(w => ({ w, srd: allText.filter(s => s.src === 'srd' && w[1].test(s.text)).length, fx: allText.filter(s => s.src === 'fixture' && w[1].test(s.text)).length })).sort((a, b) => (b.srd + b.fx) - (a.srd + a.fx)).forEach(r => P(`| ${r.w[0]} | ${r.srd} | ${r.fx} |`));
P();
P('## Failures');
P();
const failed = subjects.filter(s => s.failed);
P(failed.length ? failed.map(f => `- ${f.group}: ${f.name}: ${f.notes[0]}`).join('\n') : 'Every statblock and sheet produced a creature.');
console.log(out.join('\n'));
