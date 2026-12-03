#!/usr/bin/env node
/* Spell coverage: which 2024 PHB spells the engine models and which it does not, by level and school, with the repo's statblocks and
   sheets that reference each one (Phase 0, runs/phase0/REPORT.md).
     node tools/spell-coverage.js            markdown report on stdout
     node tools/spell-coverage.js --json     the same numbers as JSON
   "Modelled" = js/spell-data.js has an entry or sheet-reader.js CUSTOM has one (what SheetReader.canonSpell says). The PHB list is
   tools/phb-spells.js (hand-compiled; names reliable, class lists and tags approximate). "Referenced" = a spell a built-in monster
   (SRD 5.2 statblocks, tests/statblocks), a sample sheet (tests/sheets) or a built-in party member (data/party.js, parties/*.json) lists.
   Read-only and DOM-free; changes no engine behaviour. */
'use strict';
const L = require('./load-sources.js');
const PHB = require('./phb-spells.js');

const ctx = L.load();
const modelled = name => { const c = ctx.SheetReader.canonSpell(name); return !!c && c.key === name; };
// names the engine files under a shorter or older spelling
const ALIAS = { 'mage armour': 'mage armor', "melf's acid arrow": 'acid arrow', "tasha's caustic brew": 'caustic brew' };
// a name as a source writes it ("Mage Armour (Magic Initiate)", "fire bolt (arcane firearm)", "Misty Step High Elf Lineage", a name cut short with an ellipsis):
// the spell the sheet reader would read it as
const norm = n => {
  n = L.clean(n).replace(/\s*\(.*$/, '');
  if (ALIAS[n]) return ALIAS[n];
  const c = ctx.SheetReader.canonSpell(n);
  return c ? (ALIAS[c.key] || c.key) : n;
};

/* ---------- who references which spell ---------- */
const refs = {};                                   // spell -> { sources: Set('srd:Mage', …), kinds: { srd, fixture, sheet, party } }
function ref(name, kind, who) {
  name = norm(name); if (!name) return;
  const r = refs[name] || (refs[name] = { sources: new Set(), kinds: { srd: new Set(), fixture: new Set(), sheet: new Set(), party: new Set() } });
  r.sources.add(kind + ':' + who); r.kinds[kind].add(who);
}
L.statblocks(ctx).forEach(s => L.textSpells(s.text).forEach(n => ref(n, s.src, s.name)));
L.sheets().forEach(s => { let f = null; try { f = L.sheetFacts(ctx, s.text); } catch (e) { /* unreadable sample */ } if (f) (f.spells || []).forEach(n => ref(typeof n === 'string' ? n : n && n.name, 'sheet', s.file)); });
L.party(ctx).forEach(p => {
  const sb = p.c.ext && p.c.ext.spellbook;
  if (sb) sb.spells.forEach(x => ref(x.name, 'party', p.id));
  (p.c.actions || []).forEach(a => { if (a.ext && a.ext.innateSpell) ref(a.name, 'party', p.id); });
});
const nRefs = name => (refs[norm(name)] ? refs[norm(name)].sources.size : 0);
const whoRefs = name => { const r = refs[norm(name)]; return r ? Array.from(r.sources).sort() : []; };

/* ---------- the table ---------- */
// a spell only the built-in party / class builds carry (Spiritual Weapon): played in those builds, but not in the spell data, so a sheet or statblock that lists it still drops it
const inBuilds = n => !!(refs[n] && refs[n].kinds.party.size);
const rows = PHB.map(s => { const key = norm(s.name), data = modelled(key); return Object.assign({}, s, { key, ok: data || inBuilds(key), builds: !data && inBuilds(key), refs: nRefs(s.name), none: (ctx.SpellNoCombat || []).indexOf(key) >= 0 }); });
// Phase 12's measure: spells of level 0-5 (a level 1-10 caster) with a combat model or an explicit "no combat effect" mark
const low = rows.filter(r => !r.other && r.level <= 5), lowOk = low.filter(r => r.ok || r.none);
const byLevel = {}, byTag = {}, byClass = {};
rows.filter(r => !r.other).forEach(r => {
  const lv = byLevel[r.level] || (byLevel[r.level] = { n: 0, ok: 0, combat: 0, combatOk: 0 });
  const tg = byTag[r.tag] || (byTag[r.tag] = { n: 0, ok: 0 });
  lv.n++; tg.n++; if (r.ok) { lv.ok++; tg.ok++; }
  if (r.tag !== 'u') { lv.combat++; if (r.ok) lv.combatOk++; }
  r.classes.forEach(c => {
    const k = byClass[c] || (byClass[c] = {});
    const x = k[r.level] || (k[r.level] = { combat: 0, combatOk: 0, all: 0 });
    x.all++; if (r.tag !== 'u') { x.combat++; if (r.ok) x.combatOk++; }
  });
});
const phbKeys = new Set(rows.map(r => r.key));
const extra = Object.keys(ctx.SpellData).filter(k => !phbKeys.has(k)).concat(['divine smite', 'mage armor', 'death ward', 'silvery barbs', 'counterspell', 'caustic brew', 'green-flame blade', 'mind spike', 'aid', 'revivify'].filter(k => !phbKeys.has(k) && modelled(k) && !ctx.SpellData[k]));
const unknownRefs = Object.keys(refs).filter(n => !phbKeys.has(n)).sort((a, b) => refs[b].sources.size - refs[a].sources.size);

const core = rows.filter(r => !r.other), nOther = rows.length - core.length, otherOk = rows.filter(r => r.other && r.ok).length;
const total = core.length, totalOk = core.filter(r => r.ok).length;
const combat = core.filter(r => r.tag !== 'u'), combatOk = combat.filter(r => r.ok);
const result = { total, modelled: totalOk, combat: combat.length, combatModelled: combatOk.length, byLevel, byTag, byClass,
  spells: rows.map(r => ({ name: r.name, level: r.level, school: r.school, tag: r.tag, classes: r.classes, modelled: r.ok, referencedBy: whoRefs(r.name) })),
  modelledNotOnPhbList: extra.filter(k => !phbKeys.has(k)).sort(), referencedNotOnPhbList: unknownRefs.map(n => ({ name: n, modelled: modelled(n), by: whoRefs(n) })) };
if (process.argv.includes('--json')) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }

/* ---------- markdown ---------- */
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '-';
const out = [];
const P = s => out.push(s === undefined ? '' : s);
P('# Spell coverage: 2024 PHB vs the engine');
P();
P(`Generated by \`node tools/spell-coverage.js\`. PHB list: tools/phb-spells.js (${total} core spells; hand-compiled, class lists approximate). "Modelled" means js/spell-data.js or the sheet reader's CUSTOM table has an entry.`);
P(`The table also holds ${nOther} spells from other books that the 2024 PHB may not reprint (marked \`other\`; ${otherOk} modelled). They are left out of every count below except the "referenced" tables and the full list.`);
P();
P(`**${totalOk} of ${total} modelled (${pct(totalOk, total)}).** Counting only spells that do something in a fight (everything but tag \`u\`, utility): **${combatOk.length} of ${combat.length} (${pct(combatOk.length, combat.length)})**.`);
P();
P(`**Levels 0-5 (a level 1-10 caster): ${lowOk.length} of ${low.length} (${pct(lowOk.length, low.length)}) have a combat model or a "no combat effect" mark** (${low.filter(r => r.ok).length} modelled, ${low.filter(r => !r.ok && r.none).length} marked).`);
P();
P('Still open at levels 0-5: ' + low.filter(r => !r.ok && !r.none).map(r => `${r.name} (${r.level})`).join(', ') + '.');
P();
P('## By spell level');
P();
P('| Level | PHB spells | Modelled | Combat-relevant | Modelled of those |');
P('|---|---|---|---|---|');
Object.keys(byLevel).forEach(lv => { const x = byLevel[lv]; P(`| ${lv === '0' ? 'Cantrip' : lv} | ${x.n} | ${x.ok} (${pct(x.ok, x.n)}) | ${x.combat} | ${x.combatOk} (${pct(x.combatOk, x.combat)}) |`); });
P();
P('## By what the spell does');
P();
P('| Tag | PHB spells | Modelled |');
P('|---|---|---|');
Object.keys(byTag).forEach(t => P(`| ${t} ${PHB.TAGS[t]} | ${byTag[t].n} | ${byTag[t].ok} (${pct(byTag[t].ok, byTag[t].n)}) |`));
P();
P('## By class: combat-relevant spells modelled, spell levels 0-5 (a level 1-10 caster)');
P();
P('| Class | ' + [0, 1, 2, 3, 4, 5].map(l => l === 0 ? 'Cantrip' : 'L' + l).join(' | ') + ' | All 0-5 |');
P('|---|' + '---|'.repeat(7));
Object.keys(PHB.CLASS_NAMES).forEach(c => {
  let a = 0, b = 0;
  const cells = [0, 1, 2, 3, 4, 5].map(l => { const x = (byClass[c] || {})[l] || { combat: 0, combatOk: 0 }; a += x.combatOk; b += x.combat; return `${x.combatOk}/${x.combat}`; });
  P(`| ${PHB.CLASS_NAMES[c]} | ${cells.join(' | ')} | ${a}/${b} (${pct(a, b)}) |`);
});
P();
P('## Referenced by the repo but not modelled (ranked by how many sources list them)');
P();
P('Sources: SRD 5.2 monsters, tests/statblocks, tests/sheets, built-in party (a built-in party member only lists spells that are modelled).');
P();
const missingRef = rows.filter(r => !r.ok && r.refs).sort((a, b) => b.refs - a.refs || a.level - b.level);
P('| Spell | Level | Tag | Sources | Who |');
P('|---|---|---|---|---|');
missingRef.forEach(r => { const w = whoRefs(r.name); P(`| ${r.name} | ${r.level} | ${r.tag} | ${r.refs} | ${w.slice(0, 6).join(', ')}${w.length > 6 ? ', …' : ''} |`); });
if (!missingRef.length) P('| (none) | | | | |');
P();
P('## Referenced names that are not on the PHB list');
P();
P('Homebrew, other books, or a name the list spells differently. `modelled` says whether the engine knows the name.');
P();
P('| Name | Modelled | Sources |');
P('|---|---|---|');
unknownRefs.forEach(n => { const w = whoRefs(n); P(`| ${n} | ${modelled(n) ? 'yes' : 'no'} | ${w.slice(0, 5).join(', ')}${w.length > 5 ? ', …' : ''} |`); });
if (!unknownRefs.length) P('| (none) | | |');
P();
P('## Modelled by the engine but not on the PHB list');
P();
P(result.modelledNotOnPhbList.length ? result.modelledNotOnPhbList.join(', ') : '(none)');
P();
P('## Every PHB spell, by level and school');
P();
P('`+` modelled, `~` only in the built-in party builds (not in the spell data), `-` not. Tag in brackets (d damage, c control, b buff, h heal, s summon, m movement, u utility). A number after it is how many repo sources list the spell.');
Object.keys(byLevel).forEach(lv => {
  P();
  P(`### ${lv === '0' ? 'Cantrips' : 'Level ' + lv}`);
  P();
  Object.keys(PHB.SCHOOLS).forEach(sc => {
    const list = rows.filter(r => String(r.level) === lv && r.school === sc);
    if (!list.length) return;
    P(`- **${PHB.SCHOOLS[sc]}**: ` + list.map(r => `${r.builds ? '~' : r.ok ? '+' : '-'}${r.name} [${r.tag}${r.other ? ' other' : ''}]${r.refs ? ' ' + r.refs : ''}`).join(', '));
  });
});
console.log(out.join('\n'));
