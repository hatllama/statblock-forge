#!/usr/bin/env node
/* SRD monster audit: what each SRD 5.2 statblock in the Library says, against what the statblock reader turned it into.
     node tools/srd-audit.js              markdown report on stdout (counts, gaps grouped by type, per-monster list)
     node tools/srd-audit.js --json       the same as JSON
     node tools/srd-audit.js --monster X  one monster's entries and gaps in detail
   For every monster it splits the text into its entries (traits, actions, bonus actions, reactions, legendary actions) and checks:
     entry     each named entry is played (an action or a read trait), named as left out in the reader's notes (lost), named as
               flavour / movement only (no fight effect), or appears nowhere in what the reader made (silent);
     clause    words inside an entry the reader made into an action: the conditions it gives, its damage types, Recharge or X/Day,
               healing, pushes, teleports, which the made action(s) should carry;
     header    condition immunities, damage resistances/immunities/vulnerabilities, speeds, senses, Legendary Resistance.
   A gap is "known" when the reader's notes already say so (the `lost` list in data/srd-monsters.js); "silent" gaps are the ones the
   reader drops without a word. Read-only and DOM-free; changes nothing. */
'use strict';
const L = require('./load-sources.js');

const SECTIONS = { 'Traits': 'trait', 'Actions': 'action', 'Bonus Actions': 'bonus', 'Reactions': 'reaction', 'Legendary Actions': 'legendary', 'Lair Actions': 'lair' };
const CONDS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled', 'incapacitated', 'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];
const DTYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
const lc = s => String(s || '').toLowerCase().replace(/[’‘]/g, "'");

/* the statblock's entries: [{ section, name, text }] (SRD 5.2 layout: a section header line, then "Name. text" lines) */
function entriesOf(text) {
  const out = []; let sec = null;
  text.split('\n').forEach(line => {
    const t = line.trim();
    if (SECTIONS[t]) { sec = SECTIONS[t]; return; }
    if (!sec) return;
    const m = /^([A-Z][^.]{0,80}?)(?: \(([^)]*)\))?\. (.*)$/.exec(t);
    if (m && !/^Legendary Action Uses/.test(t)) out.push({ section: sec, name: m[1].trim(), usage: m[2] || '', text: m[3] });
    else if (out.length && out[out.length - 1].section === sec) out[out.length - 1].text += ' ' + t;   // a wrapped line or a menu line
  });
  return out;
}

const NOTE = {
  lost: [/^(?:Action|Bonus Action|Reaction|Legendary Action|Lair Action) "(.+)" has nothing the simulator can model; left out\./, /^Trait "(.+)" has no combat number; left out\./,
    /^Trait "(.+?)" (?:isn't modelled|is set off by what other creatures do; not modelled)/],
  flavour: [/^"(.+?)"[^"]*(?:flavour text|is movement only|already counted in its Armor Class|has no effect in a fight)/, /^([^:"]+): sheds bright light/,/^Trait "(.+?)"[^"]*(?:flavour text|is movement only|already counted)/],
};
function noteStatus(notes, name) {
  const n = lc(name);
  for (const k of ['lost', 'flavour']) for (const re of NOTE[k]) for (const note of notes) { const m = re.exec(note); if (m && lc(m[1]) === n) return { k, note }; }
  return null;
}

/* the actions the reader made from one entry: by name, "X (Entry)" for a legendary/menu use, or Multiattack */
function actionsFor(m, e) {
  const n = lc(e.name);
  return m.actions.filter(a => {
    const an = lc(a.name);
    if (an === n || an.indexOf('(' + n + ')') >= 0 || an.indexOf(n + ' (') === 0) return true;
    if (e.name === 'Multiattack' && /^multiattack/.test(an)) return true;
    return false;
  });
}

const json = o => lc(JSON.stringify(o));
const idleSpells = notes => [].concat(...notes.map(n => { const x = /^Spells with no combat effect: (.+?)\.?$/.exec(n), y = /^Spells a monster never casts in a fight: (.+?)\.?$/.exec(n); return x ? x[1].split(/,\s*/) : y ? splitSpells(y[1]) : []; }));
// "a (why, more why), b" → ['a', 'b']: commas inside brackets stay
const splitSpells = s => { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(x => x.replace(/\s*\(.*$/, '').trim()).filter(Boolean); };

/* traits readTrait (js/parser/traits.js) turns into a creature field without a note or a name in what it made; each checked by hand
   against the field it sets (the field in the comment) */
const TRAIT_READ = {
  'Pack Tactics': 'ext.packTactics (rolls.js: advantage when an ally is within 5 ft of the target)',
  'Treasure Sense': 'none: senses precious metals, no fight effect',
};
const readTraits = e => TRAIT_READ[e.name] !== undefined;

/* setting a creature alight (Burning; docs/ai-v2.md "Burning and jumps"): a sentence that names a creature and burning, and nothing the reader
   made from it burns (body: what it made, as lower-case JSON) */
const burnGap = (t, body) => lc(t).split(/\.\s+/).some(s => /\bstarts? burning\b|\bcatch(?:es)? fire\b|\bset (?:on fire|ablaze)\b|\bis burning\b/.test(s) && /\bcreatures?\b/.test(s)) &&
  !/"burning":true|"burns":true/.test(body);
/* clause checks inside one entry against the action(s) made from it */
function clauseGaps(e, acts, m) {
  // what the reader made from it: the actions, and its ext.traits entries named after it ("Gore (charge)")
  const own = ((m.ext && m.ext.traits) || []).filter(tr => lc(tr.name).indexOf(lc(e.name)) === 0);
  const gaps = [], body = json(acts) + json(own);
  if (e.name === 'Multiattack' || e.name === 'Spellcasting' || /^spellcasting/i.test(e.name)) return gaps;
  // a condition named as who may be targeted ("one creature Grappled by the chuul", "that has the Prone condition") is not one it gives;
  // the swallowed creature's conditions are the swallow rule (ext.swallow)
  let t = lc(e.text).replace(/(?:one|each|a) (?:creature|target)[^.:]*?(?:that (?:has|is)|who has|grappled by|charmed or grappled by|is willing or that has)[^.:]*?(?:condition|by the [\w-]+)/g, ' ');
  t = t.replace(/\bunless the [\w-]+ has the \w+ condition/g, ' ');      // a condition of its own that stops it, not one it gives
  t = t.replace(/\bwhile (?:it|the [\w-]+) (?:doesn't|does not) have the \w+ condition/g, ' ');
  if (/swallow/.test(body)) t = t.replace(/while swallowed[^.]*\./g, ' ').replace(/swallow[^.]*\./g, ' ');
  CONDS.forEach(c => {
    const said = new RegExp('(?:has|have|gains?) the ' + c + ' condition|\\b' + c + ' condition|is ' + c + '\\b').test(t);
    if (!said || body.indexOf(c) >= 0) return;
    if (c === 'grappled' && /grab|grapple|escape/.test(body)) return;
    if (c === 'restrained' && /grab|grapple/.test(body) && /(?:while|until)[^.]*grappl/.test(t)) return;
    if (c === 'charmed' && /"charm":true/.test(body)) return;      // Charmed is played from ext.charm (core.js: charmedBy)
    gaps.push('condition:' + c);
  });
  DTYPES.forEach(d => { if (new RegExp('\\) ' + d + ' damage').test(t) && body.indexOf(d) < 0) gaps.push('damage type:' + d); });
  if (/recharge \d/i.test(e.usage) &&!/recharge/.test(body)) gaps.push('usage:recharge');
  if (/\d\/day/i.test(e.usage) && !/\/day|perday|"day"|resource|"reset":"lr"/.test(body)) gaps.push('usage:per day');
  if (/regains? \d+ \(|regains? \d+ hit points|regains? hit points/.test(t) && !/heal|amount|regain|drain/.test(body)) gaps.push('clause:healing');
  if (/pushe[sd]? (?:the target )?(?:up to )?\d+ feet|push (?:it|the target) (?:up to )?\d+ feet|pulled? (?:up to )?\d+ feet/.test(t) && !/push|pull/.test(body)) gaps.push('clause:push/pull');
  if (/teleports?\b/.test(t) && !/teleport|hop|jump/.test(body)) gaps.push('clause:teleport');
  if (/hit point maximum (?:decreases|is reduced)|reduces? (?:the target's|its) hit point maximum/.test(t) && !/maxhp|hpmax|drain|maximum/.test(body)) gaps.push('clause:max HP drain');
  if (/swallow/.test(t) && !/swallow/.test(body)) gaps.push('clause:swallow');
  if (burnGap(t, body)) gaps.push('clause:burning');
  if (/\bspeed (?:is|becomes) 0|speed decreases|speed is halved|speed of 0/.test(t) && !/speed|slow|restrain|grapple|grab|"attach"/.test(body)) gaps.push('clause:speed');      // attach: its own speed 0 while attached (attachOn)
  if (/disadvantage on (?:attack rolls|saving throws|ability checks)|advantage on attack rolls against/.test(t) && !/dis|adv/.test(body)) gaps.push('clause:advantage/disadvantage');
  return gaps;
}

/* header lines: condition immunities, damage types, speeds, senses, Legendary Resistance */
function headerGaps(text, m) {
  const gaps = [], x = m.ext || {};
  const imm = (/^Immunities (.*)$/m.exec(text) || [])[1] || '', res = (/^Resistances (.*)$/m.exec(text) || [])[1] || '', vul = (/^Vulnerabilities (.*)$/m.exec(text) || [])[1] || '';
  const cimm = lc(imm).match(new RegExp('\\b(' + CONDS.join('|') + ')\\b', 'g')) || [];
  const had = (x.condImmune || []).map(lc);
  cimm.forEach(c => { if (had.indexOf(c) < 0) gaps.push('header:condition immunity ' + c); });
  const dimm = lc(imm.split(';')[0]).match(new RegExp('\\b(' + DTYPES.join('|') + ')\\b', 'g')) || [];
  if (!/;/.test(imm) && cimm.length && !dimm.some(d => d)) dimm.length = 0;
  dimm.forEach(d => { if (!(x.immune || []).some(i => lc(i).indexOf(d) >= 0)) gaps.push('header:damage immunity ' + d); });
  (lc(res).match(new RegExp('\\b(' + DTYPES.join('|') + ')\\b', 'g')) || []).forEach(d => { if (!(x.resist || []).some(i => lc(i).indexOf(d) >= 0)) gaps.push('header:resistance ' + d); });
  // (the Rakshasa's depends on who deals the damage, which its notes say)
  if (!(m._notes || []).some(n => /depends on who deals it/.test(n))) (lc(vul).match(new RegExp('\\b(' + DTYPES.join('|') + ')\\b', 'g')) || []).forEach(d => { if (!(x.vulnerable || []).some(i => lc(i).indexOf(d) >= 0)) gaps.push('header:vulnerability ' + d); });
  const sp = (/^Speed (.*)$/m.exec(text) || [])[1] || '';
  [['Fly', 'fly'], ['Swim', 'swim'], ['Climb', 'climb'], ['Burrow', 'burrow']].forEach(([w, k]) => { if (new RegExp(w + ' \\d+').test(sp) && !x[k]) gaps.push('header:speed ' + k); });
  if (/\(hover\)/i.test(sp) && !x.hover) gaps.push('header:hover');
  const se = (/^Senses (.*)$/m.exec(text) || [])[1] || '', s = x.senses || {};
  [['Darkvision', 'dark'], ['Blindsight', 'blind'], ['Tremorsense', 'tremor'], ['Truesight', 'truth']].forEach(([w, k]) => { if (new RegExp(w + ' \\d+').test(se) && !s[k]) gaps.push('header:sense ' + k); });
  const lr = /Legendary Resistance \((\d+)\/Day/.exec(text);
  if (lr && !(x.legendaryResistance > 0)) gaps.push('header:legendary resistance');
  return gaps;
}

function audit(ctx) {
  return ctx.SRD_MONSTERS.map(s => {
    const r = ctx.StatblockParser.parse(s.text), m = r.monsters && r.monsters[0];
    const row = { id: s.id, name: s.name, cr: s.cr, fit: s.fit, entries: [], gaps: [] };
    if (!m) { row.gaps.push({ kind: 'not read', what: 'Not read' }); return row; }
    const notes = m._notes || [], whole = json({ ext: m.ext, actions: m.actions, notes });
    row.notes = notes;
    entriesOf(s.text).forEach(e => {
      const acts = actionsFor(m, e), ns = noteStatus(notes, e.name);
      let status;
      if (ns && ns.k === 'lost') status = 'lost';
      else if (acts.length) status = 'action';
      else if (ns) status = 'flavour';
      else if (whole.indexOf(lc(e.name)) >= 0) status = 'read';
      else if (/^spellcasting/i.test(e.name) && (m.actions.some(a => a.ext && a.ext.innateSpell) || m.ext.spellbook)) status = 'action';
      else if (/^spellcasting/i.test(e.name) && notes.some(n => /^Spells (?:with no combat effect|a monster never casts in a fight)/.test(n))) status = 'flavour';
      else if (idleSpells(notes).some(sp => lc(e.text).indexOf(sp) >= 0)) status = 'flavour';      // "casts Detect Thoughts": a spell with no fight effect
      else if (e.section === 'trait' && readTraits(e)) status = /^none/.test(TRAIT_READ[e.name]) ? 'flavour' : 'read';     // readTrait took it without a note: checked by name in TRAIT_READ
      else status = 'silent';
      const ent = { section: e.section, name: e.name, status, acts: acts.map(a => a.name) };
      row.entries.push(ent);
      if (status === 'lost') row.gaps.push({ kind: 'entry lost (noted)', what: e.section + ': ' + e.name });
      if (status === 'silent') row.gaps.push({ kind: 'entry silent', what: e.section + ': ' + e.name, text: e.text.slice(0, 160) });
      if (status === 'action') clauseGaps(e, acts, m).forEach(g => row.gaps.push({ kind: g.split(':')[0], what: g + ' (' + e.name + ')', text: e.text.slice(0, 160) }));
      else if ((status === 'read' || status === 'flavour') && burnGap(e.text, whole)) row.gaps.push({ kind: 'clause', what: 'clause:burning (' + e.name + ')', text: e.text.slice(0, 160) });
    });
    headerGaps(s.text, m).forEach(g => row.gaps.push({ kind: g.replace(/ \w+$/, ''), what: g }));
    // spells and menu items the reader names as not played
    notes.forEach(n => {
      let x = /^Spells skipped[^:]*: (.+?)\.?$/.exec(n);
      if (x) splitSpells(x[1]).forEach(sp => row.gaps.push({ kind: 'spell not modelled', what: 'spell not modelled:' + sp }));
      x = /^([^:"]+): ([a-z].*) not modelled\.$/.exec(n);
      if (x) splitSpells(x[2]).forEach(sp => row.gaps.push({ kind: 'spell not modelled', what: 'spell not modelled:' + sp + ' (' + x[1] + ')' }));
    });
    return row;
  });
}

function report(rows) {
  const full = rows.filter(r => !r.gaps.length), partial = rows.filter(r => r.gaps.length && r.entries.some(e => e.status === 'action')), none = rows.filter(r => r.gaps.length && !r.entries.some(e => e.status === 'action'));
  const out = [];
  out.push('# SRD monster audit', '', 'Generated by `node tools/srd-audit.js`. ' + rows.length + ' SRD 5.2 monsters.', '');
  out.push('| | Monsters |', '|---|---|', '| Fully modelled (no gap found) | ' + full.length + ' |', '| Partially modelled | ' + partial.length + ' |', '| Not modelled (no action made) | ' + none.length + ' |', '');
  const kinds = {};
  rows.forEach(r => r.gaps.forEach(g => { const k = kinds[g.kind] || (kinds[g.kind] = { kind: g.kind, monsters: new Set(), items: {} }); k.monsters.add(r.name); (k.items[g.what.replace(/ \(.*$/, '')] = k.items[g.what.replace(/ \(.*$/, '')] || new Set()).add(r.name); }));
  out.push('## Gaps by type', '', '| Gap type | Monsters | Most common |', '|---|---|---|');
  Object.values(kinds).sort((a, b) => b.monsters.size - a.monsters.size).forEach(k => {
    const top = Object.entries(k.items).sort((a, b) => b[1].size - a[1].size).slice(0, 6).map(([n, s]) => n + ' ' + s.size).join('; ');
    out.push('| ' + k.kind + ' | ' + k.monsters.size + ' | ' + top + ' |');
  });
  out.push('', '## Monsters with gaps', '');
  rows.filter(r => r.gaps.length).forEach(r => out.push('- **' + r.name + '** (CR ' + r.cr + '): ' + r.gaps.map(g => g.what).join('; ')));
  return out.join('\n');
}

if (require.main === module) {
  const ctx = L.load(), rows = audit(ctx), arg = process.argv[2];
  if (arg === '--json') console.log(JSON.stringify(rows, null, 1));
  else if (arg === '--monster') {
    const q = lc(process.argv.slice(3).join(' '));
    rows.filter(r => lc(r.name) === q).forEach(r => { console.log(r.name); r.entries.forEach(e => console.log('  ' + e.section + ' · ' + e.name + ' · ' + e.status + (e.acts.length ? ' → ' + e.acts.join(' | ') : ''))); r.gaps.forEach(g => console.log('  GAP ' + g.what + (g.text ? '  «' + g.text + '»' : ''))); (r.notes || []).forEach(n => console.log('  note: ' + n)); });
  } else console.log(report(rows));
}
module.exports = { audit, entriesOf, report };
