#!/usr/bin/env node
/* Builds data/srd-monsters.js: every monster of the System Reference Document 5.2 (341; Wizards of the Coast,
   CC-BY-4.0), written out as 2024-style statblock text that the site's own statblock reader turns into War Table
   creatures. Each also carries `fit` ('full' | 'partial') and, when partial, `lost` (what the reader leaves out):
   tools/srd-fit.js, from the reader's own notes. Rerun this after a parser change (the roster test fails when it is stale).

   The structured SRD 5.2 data comes from the 5e-database project (https://github.com/5e-bits/5e-database):
     git clone --depth 1 https://github.com/5e-bits/5e-database.git /tmp/5e-database
     node tools/build-srd.js /tmp/5e-database

   To leave one out: put the names you want in PICK below (null = all). */
'use strict';
const fs = require('fs');
const path = require('path');

/* node tools/build-srd.js --refit: after a parser change, recompute only `fit` and `lost` from the statblock text already in
   data/srd-monsters.js (no 5e-database clone needed; the text, ids and order stay as they are) */
if (process.argv[2] === '--refit') {
  const vm = require('vm'), FILE = path.join(__dirname, '..', 'data', 'srd-monsters.js'), src = fs.readFileSync(FILE, 'utf8');
  const ctx = {}; vm.createContext(ctx); vm.runInContext(src + ';globalThis.M = SRD_MONSTERS;', ctx);
  const FIT = require('./srd-fit.js'), PARSER = FIT.loadParser();
  let moved = 0;
  const out = ctx.M.map(m => {
    const f = FIT.fitOf(PARSER, m.text), e = { id: m.id, name: m.name, cr: m.cr, size: m.size, type: m.type, ac: m.ac, hp: m.hp, fit: f.fit };
    if (f.lost.length) e.lost = f.lost;
    e.text = m.text;
    if (f.fit !== m.fit || JSON.stringify(f.lost) !== JSON.stringify(m.lost || [])) moved++;
    return e;
  });
  const at = src.indexOf('const SRD_MONSTERS = ');
  fs.writeFileSync(FILE, src.slice(0, at) + 'const SRD_MONSTERS = ' + JSON.stringify(out, null, 1) + ';\n');
  console.log(`refit ${out.length} SRD monsters (${moved} changed; ${out.filter(e => e.fit === 'full').length} full)`);
  process.exit(0);
}

const DB = process.argv[2] || '/tmp/5e-database';
const MON = JSON.parse(fs.readFileSync(path.join(DB, 'src/2024/en/5e-SRD-Monsters.json'), 'utf8'));
const SPELLS = JSON.parse(fs.readFileSync(path.join(DB, 'src/2024/en/5e-SRD-Spells.json'), 'utf8'));
const baseLevel = {};
SPELLS.forEach(s => { baseLevel[s.index] = s.level; });

// Every monster in the SRD 5.2 data (341). It used to be a hand-picked 47 (PICK); those are all still in, with the same
// ids and text. The creatures that are not a creature on their own (the pieces of a shape-shifter's other forms,
// a lich's/vampire's helper) stay in too: the statblock reader copes with them like any other block.
const PICK = null;

const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const titleWords = s => String(s).split(/(\s+|-)/).map(w => /^(of|and|the|in|or)$/i.test(w) ? w.toLowerCase() : cap(w)).join('');
const signed = n => (n >= 0 ? '+' : '−') + Math.abs(n);
const mod = v => Math.floor((v - 10) / 2);
const crText = cr => cr === 0.125 ? '1/8' : cr === 0.25 ? '1/4' : cr === 0.5 ? '1/2' : String(cr);
const listOf = arr => (arr || []).map(x => typeof x === 'string' ? x : x.name).filter(Boolean);
const usage = u => {
  if (!u) return '';
  if (u.type === 'recharge on roll') return ` (Recharge ${u.min_value === 6 ? '6' : u.min_value + '–6'})`;
  if (u.type === 'per day') return ` (${u.times}/Day${u.times_in_lair ? `, or ${u.times_in_lair}/Day in Lair` : ''})`;
  if (u.type === 'recharge after rest') return ' (Recharges after a Short or Long Rest)';
  return '';
};
// "The mage casts one of the following spells…:" plus its list, the way the books print it
function spellList(sc) {
  const groups = new Map();
  for (const sp of sc.spells || []) {
    const u = sp.usage || { type: 'at will' };
    const key = u.type === 'per day' ? `${u.times}/Day Each` : 'At Will';
    const up = baseLevel[sp.index] !== undefined && sp.level > baseLevel[sp.index] && baseLevel[sp.index] > 0 ? ` (level ${sp.level} version)` : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sp.name + up + (sp.notes ? ` (${sp.notes})` : ''));
  }
  const order = [...groups.keys()].sort((a, b) => (a === 'At Will' ? -1 : b === 'At Will' ? 1 : parseInt(b) - parseInt(a)));
  return order.map(k => `${k}: ${groups.get(k).join(', ')}`).join('\n');
}
function entry(a) {
  let s = `${a.name}${usage(a.usage)}. ${a.desc.trim()}`;
  if (a.spellcasting && /following spells/i.test(a.desc) && /:\s*$/.test(a.desc.trim())) s += '\n' + spellList(a.spellcasting);
  return s;
}

/* a source entry split in two (5e-database, the Ancient Copper Dragon: "Mind Jolt … cast Mind Spike (level 4 version). The dragon can't take this
   action again…" then an entry named "Spike (level 5 version)" holding only that last sentence): the stray name is the end of a spell the entry before
   names, so its version goes there and the stray is dropped. Any other list is returned as it is */
function joinSplit(list) {
  const out = [];
  (list || []).forEach(a => {
    const m = a.name.match(/^(\w+) \((level \d+ version)\)$/), prev = out[out.length - 1];
    const re = m && prev ? new RegExp('(\\b\\w+ ' + m[1] + ') \\(level \\d+ version\\)') : null;
    if (re && re.test(prev.desc) && a.desc.trim().split(/\.\s+/).length === 1 && prev.desc.indexOf(a.desc.trim()) >= 0) {
      out[out.length - 1] = Object.assign({}, prev, { desc: prev.desc.replace(re, '$1 (' + m[2] + ')') });
      return;
    }
    out.push(a);
  });
  return out;
}

function render(m) {
  const L = [];
  L.push(m.name);
  L.push(`${titleWords(m.size)} ${titleWords(m.type)}${m.subtype ? ` (${titleWords(m.subtype)})` : ''}, ${titleWords(m.alignment)}`);
  const dex = mod(m.dexterity);
  L.push(`AC ${m.armor_class[0].value}    Initiative ${signed(dex)} (${10 + dex})`);
  L.push(`HP ${m.hit_points} (${m.hit_points_roll || m.hit_dice})`);
  const sp = m.speed || {};
  const speeds = [sp.walk || '0 ft.'].concat(Object.keys(sp).filter(k => k !== 'walk' && k !== 'hover').map(k => `${cap(k)} ${sp[k]}${k === 'fly' && sp.hover ? ' (hover)' : ''}`));
  L.push(`Speed ${speeds.join(', ')}`);
  const saves = {};
  (m.proficiencies || []).forEach(p => { const k = p.proficiency.index.match(/^saving-throw-(\w+)/); if (k) saves[k[1]] = p.value; });
  L.push('MOD SAVE');
  [['str', 'Str', m.strength], ['dex', 'Dex', m.dexterity], ['con', 'Con', m.constitution], ['int', 'Int', m.intelligence], ['wis', 'Wis', m.wisdom], ['cha', 'Cha', m.charisma]]
    .forEach(([k, n, v]) => L.push(`${n} ${v} ${signed(mod(v))} ${signed(saves[k] !== undefined ? saves[k] : mod(v))}`));
  const skills = (m.proficiencies || []).filter(p => /^skill-/.test(p.proficiency.index)).map(p => `${p.proficiency.name.replace(/^Skill:\s*/, '')} ${signed(p.value)}`);
  if (skills.length) L.push(`Skills ${skills.join(', ')}`);
  if ((m.damage_vulnerabilities || []).length) L.push(`Vulnerabilities ${listOf(m.damage_vulnerabilities).map(cap).join(', ')}`);
  if ((m.damage_resistances || []).length) L.push(`Resistances ${listOf(m.damage_resistances).map(cap).join(', ')}`);
  const imm = listOf(m.damage_immunities).map(cap), cimm = listOf(m.condition_immunities).map(cap);
  if (imm.length || cimm.length) L.push(`Immunities ${imm.join(', ')}${imm.length && cimm.length ? '; ' : ''}${cimm.join(', ')}`);
  if (m.gear) L.push(`Gear ${m.gear}`);
  const se = m.senses || {};
  const senses = Object.keys(se).filter(k => k !== 'passive_perception').map(k => `${cap(k)} ${se[k]}`);
  L.push(`Senses ${senses.length ? senses.join(', ') + '; ' : ''}Passive Perception ${se.passive_perception}`);
  L.push(`Languages ${m.languages || 'None'}`);
  L.push(`CR ${crText(m.challenge_rating)} (XP ${Number(m.xp).toLocaleString('en-US')}${m.xp_in_lair ? `, or ${Number(m.xp_in_lair).toLocaleString('en-US')} in lair` : ''}; PB ${signed(m.proficiency_bonus)})`);
  if ((m.special_abilities || []).length) { L.push('Traits'); m.special_abilities.forEach(a => L.push(entry(a))); }
  if ((m.actions || []).length) { L.push('Actions'); m.actions.forEach(a => L.push(entry(a))); }
  if ((m.bonus_actions || []).length) { L.push('Bonus Actions'); m.bonus_actions.forEach(a => L.push(entry(a))); }
  if ((m.reactions || []).length) { L.push('Reactions'); m.reactions.forEach(a => L.push(entry(a))); }
  if ((m.legendary_actions || []).length) {
    const lr = (m.special_abilities || []).find(a => /legendary resistance/i.test(a.name));
    L.push('Legendary Actions');
    L.push(`Legendary Action Uses: 3${lr && lr.usage && lr.usage.times_in_lair ? ' (4 in Lair)' : ''}. Immediately after another creature's turn, the ${m.name.toLowerCase().split(/[ ,]/).pop()} can expend a use to take one of the following actions. It regains all expended uses at the start of each of its turns.`);
    joinSplit(m.legendary_actions).forEach(a => L.push(entry(a)));
  }
  return L.join('\n').replace(/[’]/g, "'");
}

const FIT = require('./srd-fit.js');
const PARSER = FIT.loadParser();
const out = [];
for (const m of MON) {
  if (PICK && PICK.indexOf(m.name) < 0) continue;
  const text = render(m), f = FIT.fitOf(PARSER, text);   // fit: how much of it the statblock reader models (tools/srd-fit.js)
  const e = { id: 'srd-' + m.index, name: m.name.replace(/[’]/g, "'"), cr: crText(m.challenge_rating), size: titleWords(m.size), type: titleWords(m.type), ac: m.armor_class[0].value, hp: m.hit_points, fit: f.fit };
  if (f.lost.length) e.lost = f.lost;
  e.text = text;
  out.push(e);
}
out.sort((a, b) => eval(a.cr) - eval(b.cr) || a.name.localeCompare(b.name));

const ATTR = 'This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';
const js = `/* Official monsters from the System Reference Document 5.2. Generated by tools/build-srd.js; edit that, not this.

   ${ATTR}

   The statblocks are SRD 5.2 text as published, laid out for the site's statblock reader (structured data via the
   5e-database project, https://github.com/5e-bits/5e-database). */
const SRD_ATTRIBUTION = ${JSON.stringify(ATTR)};
const SRD_MONSTERS = ${JSON.stringify(out, null, 1)};
`;
fs.writeFileSync(path.join(__dirname, '..', 'data', 'srd-monsters.js'), js);
console.log(`wrote ${out.length} SRD monsters`);
