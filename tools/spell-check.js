#!/usr/bin/env node
/* Checks the spell models (js/spell-data.js and sheet-reader.js CUSTOM) against the reference list docs/spells-2024.json.
     node tools/spell-check.js           the differences, one line each
   tests/run.js ("Spell reference") fails on any difference that is not in KNOWN below with its reason.
   Fields compared: level, concentration, casting time (action / bonus / reaction), save ability, spell attack, range, area,
   base damage or healing dice, dice per slot level above, damage type. Effects (conditions, end conditions) are not
   machine-checked: they are listed in runs/spell-verify/AUDIT.md. */
'use strict';
const fs = require('fs');
const path = require('path');

const ref = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'spells-2024.json'), 'utf8')).spells;
const SHORT = /^(tasha's|tenser's|otiluke's|mordenkainen's|melf's|bigby's|evard's|nystul's|rary's|leomund's|drawmij's|otto's|jallarzi's|yolande's|raulothim's) /;
// engine names that are another name for a listed spell
const ALIAS = { "melf's acid arrow": 'acid arrow', 'hideous laughter': 'hideous laughter', 'black tentacles': 'black tentacles', "bigby's hand": "bigby's hand",
  "mordenkainen's faithful hound": 'faithful hound', "otiluke's resilient sphere": 'resilient sphere', "evard's black tentacles": 'black tentacles' };
function index(list) {
  const by = {};
  list.forEach(r => { const n = r.name.toLowerCase().replace(/’/g, "'"); by[n] = r; const s = n.replace(SHORT, ''); if (!by[s]) by[s] = r; });
  return by;
}
const lookup = (by, name) => by[name] || by[ALIAS[name]] || by[name.replace(SHORT, '')] || null;

const dice = s => String(s || '').replace(/\s+/g, '');
// the reference's dice at base level: every typed amount of the text ('8d6 fire'); a model may carry one or the sum of two
const listed = r => r.damage.map(d => dice(d.replace(/ [a-z]+$/, '')));
const rangeFeet = r => { const m = r.range.match(/^([\d,]+) (feet|ft)/); if (m) return +m[1].replace(',', ''); if (/^1 mile/.test(r.range)) return 5280; return null; };
const upDice = r => { const m = r.upcast && r.upcast.match(/(?:increases?|increase) by (\d+d\d+|\d+)/); return m ? m[1] : null; };

/* one model against its reference entry -> [{ field, model, listed }] */
function compare(key, m, r) {
  const out = [];
  const bad = (field, model, want) => out.push({ field, model, listed: want });
  const lv = m.L !== undefined ? m.L : m.level;
  if (lv !== r.level) bad('level', lv, r.level);
  const custom = m.level !== undefined;
  const conc = !!(custom ? m.concentration : m.c);
  const noEffect = !custom && m.k === 'summon' && !r.concentration;
  if (conc !== r.concentration && !noEffect) bad('concentration', conc, r.concentration);
  const bonus = custom ? m.actionSlot === 1 : !!m.bonus, react = custom ? m.actionSlot === 4 : !!(m.react || m.k === 'shield');
  const time = react ? 'Reaction' : bonus ? 'Bonus Action' : 'Action';
  const want = /^Reaction/.test(r.time) ? 'Reaction' : /^Bonus/.test(r.time) ? 'Bonus Action' : 'Action';
  if (time !== want && !(custom && m.ext && m.ext.smite)) bad('casting time', time, want);
  const sv = custom ? m.ext && m.ext.saveAbility : m.sv;
  if (sv && r.save.length && r.save.indexOf(sv) < 0) bad('save', sv, r.save.join('/'));
  if (sv && !r.save.length) bad('save', sv, 'none');
  if (!custom && m.k === 'atk' && !m.auto && !r.attack) bad('attack', 'spell attack', 'none');
  const range = custom ? m.ext && m.ext.range : m.r, feet = rangeFeet(r);
  if (range !== undefined && range !== null) {
    if (feet !== null) { if (range !== feet) bad('range', range, feet); }
    else if (r.range === 'Touch') { if (range > 5) bad('range', range, 'Touch'); }
    else if (r.range === 'Self' && !r.area && range > 5) bad('range', range, 'Self');
  }
  const a = custom ? m.ext && m.ext.area && [m.ext.area.shape, m.ext.area.size] : m.a;
  if (a && r.area) {
    const shape = r.area.split(' ')[0] === 'cylinder' ? 'sphere' : r.area.split(' ')[0], size = +r.area.split(' ')[1];
    if (a[0] !== shape || a[1] !== size) bad('area', a.join(' '), r.area);
  } else if (a && !r.area) bad('area', a.join(' '), 'none');
  else if (!a && r.area && !custom && m.k === 'save') bad('area', 'none', r.area);
  const d = custom ? m.dpr || m.amount : m.d;
  const have = listed(r);
  if (d && d !== '0' && have.length) {
    const sum = have.slice(0, 2).join('+');
    // two parts of one die size may be written as one amount ('5d6 fire' and '5d6 radiant' as 10d6)
    const two = have.slice(0, 2).map(x => x.match(/^(\d+)d(\d+)$/));
    const merged = two.length === 2 && two[0] && two[1] && two[0][2] === two[1][2] ? (+two[0][1] + +two[1][1]) + 'd' + two[0][2] : null;
    if (have.indexOf(dice(d)) < 0 && dice(d) !== sum && dice(d) !== merged && dice(d) !== have.join('+')) bad('dice', d, r.damage.join(', '));
  }
  const u = custom ? m.upcast : m.u, ru = upDice(r);
  if (r.level > 0) {
    if (u && ru && dice(u) !== ru) bad('upcast', u, ru);
    if (u && !r.upcast) bad('upcast', u, 'none');
    if (!u && ru && d && d !== '0') bad('upcast', 'none', ru);
  }
  const dt = custom ? m.ext && m.ext.damageType : m.dt;
  const types = [...new Set(r.damage.map(x => x.split(' ').pop()))];
  if (dt && types.length) String(dt).split(/\/| \+ /).forEach(t => { if (types.indexOf(t) < 0 && !(r.summary || '').toLowerCase().includes(t)) bad('damage type', t, types.join('/')); });
  return out;
}

/* every model the engine has, as { key, model } */
function models(ctx) {
  const out = Object.keys(ctx.SpellData).map(k => ({ key: k, model: ctx.SpellData[k] }));
  const custom = ctx.SheetReader.CUSTOM || {};
  Object.keys(custom).forEach(k => { if (!ctx.SpellData[k]) out.push({ key: k, model: custom[k] }); });
  return out;
}

function check(ctx) {
  const by = index(ref()), diffs = [], missing = [];
  models(ctx).forEach(({ key, model }) => {
    const r = lookup(by, key);
    if (!r) { missing.push(key); return; }
    if (!r.verified) return;
    compare(key, model, r).forEach(d => diffs.push(Object.assign({ key }, d)));
  });
  return { diffs, missing };
}

/* differences kept on purpose: 'spell|field' -> why */
const KNOWN = require('./spell-known.js');
const unexplained = diffs => diffs.filter(d => !KNOWN[d.key + '|' + d.field]);

module.exports = { ref, index, lookup, compare, models, check, unexplained, KNOWN };

if (require.main === module) {
  const L = require('./load-sources.js');
  const { diffs, missing } = check(L.load());
  diffs.forEach(d => console.log(`${KNOWN[d.key + '|' + d.field] ? 'known ' : 'DIFF  '}${d.key} | ${d.field} | model ${d.model} | listed ${d.listed}`));
  console.log(`${diffs.length} differences (${unexplained(diffs).length} unexplained). Not on the 2024 list: ${missing.join(', ')}`);
}
