/* Builders several suite files share: R2 (rules pass 2: creatures and hand-set boards), BAN (casting a spell by hand), P9 (typed character sheets). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARSER_FILES, ROOT, Tac, Parser } =require('./harness.js');

// R2 and BAN are helpers for several parts, so they are declared outside all of them
const R2 = (() => {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const ready = (m, id) => {
    m.id = id; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = id + i; });
    if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = id + 's' + i; });
    return m;
  };
  const text = name => ctx.M.find(m => m.name === name).text;
  const srd = name => ready(cp(Parser.parse(text(name)).monsters[0]), name);
  const file = name => ready(cp(Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', name), 'utf8')).monsters[0]), name);
  const pc = name => cp(ctx.CB.find(c => c.name === name));
  // a hand-set board: party members and foes at given squares, v2 set up, nobody's turn run
  const board = (party, foes, opts) => {
    const s = new Tac.Sim(Object.assign({ width: 30, height: 16, seed: 5, record: true }, opts));
    const pu = Tac.expandTeam(party.map(p => p[0]), 'party', true), fu = Tac.expandTeam(foes.map((f, i) => Object.assign(f[0], { id: f[0].id + '#' + i })), 'foes', false);     // two of one monster need their own ids
    pu.forEach((u, i) => { u.x = party[i][1]; u.y = party[i][2]; });
    fu.forEach((u, i) => { u.x = foes[i][1]; u.y = foes[i][2]; });
    s.setTerrain({ cells: (opts && opts.cells) || {} });
    s.units = pu.concat(fu); s.byId = {}; s.units.forEach(u => { s.byId[u.uid] = u; });
    s._last = {}; s.turnSeq = 1; s.round = 1; s.encountersLeft = 0; s.order = s.units.slice(); s.zones = s.zones || []; s.boardChanged(); s.units.forEach(u => s.v2Setup(u));
    return { s, p: pu, f: fu };
  };
  return { cp, ready, text, srd, file, pc, board };
})();

const BAN = (() => {
  const sctx = { console }; sctx.globalThis = sctx; vm.createContext(sctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/spell-data.js'), 'utf8'), sctx);
  const SD = sctx.SpellData, mk = Parser._internals.spellAction;
  // a caster's spellbook gets the spell and one slot of its level (a level-5 build holds a scroll's worth, as the harness does)
  const give = (c, name, dc) => {
    const sp = mk(name, SD[name], { dc: dc || 15, atk: (dc || 15) - 8, mod: 3, lvl: 9, cantripDice: 2 }, { level: SD[name].L });
    sp.id = c.id + '-' + name.replace(/\W/g, ''); c.ext.spellbook.spells.push(sp); c.ext.spellbook.slots[SD[name].L - 1] += 1;
    return c;
  };
  const act = (u, re) => u.actions.find(a => re.test(a.name));
  const cast = (s, u, a, t) => { s.current = u; u.slotTurn = -1; s.spend(u, a); const r = s.doAction(u, a, { targets: [t] }); s.current = null; return r; };
  const retype = (u, type, ext) => { u.tpl = Object.assign({}, u.tpl, { type, ext: Object.assign({}, u.tpl.ext, ext || {}) }); return u; };
  return { SD, mk, give, act, cast, retype };
})();

// Phase 9: a sheet reader of its own, and a typed sheet maker (name, class line, scores, attacks, "Label: a, b" feature lines)
const P9 = (() => {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const SR = ctx.SheetReader;
  const sheet = (cls, lines, o) => {
    o = o || {};
    const t = [o.name || 'Tester', `Level ${o.level || 5} Human ${cls}`, `Armor Class ${o.ac || 16}   Hit Points ${o.hp || 44}   Speed 30 ft.`,
      o.scores || 'STR 16 (+3)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 14 (+2)', 'Attacks'].concat(o.attacks || ['Longsword | +6 | 1d8+3 slashing']).concat(lines || []).join('\n');
    const c = SR.read(t, { id: o.id || 'p9' }).player;
    c.id = o.id || 'p9';
    return c;
  };
  const feat = (c, re) => (c.ext.features || []).find(x => re.test(x.name));
  const act = (c, re) => c.actions.find(a => re.test(a.name));
  return { SR, sheet, feat, act };
})();

module.exports = { R2, BAN, P9 };
