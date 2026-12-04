/* Engine and parser checks. No dependencies: `node tests/run.js` (or `npm test`).
   Loads the War Table engine and the statblock parser the same way the browser does (plain scripts that set globals),
   plays a few hundred fights, and fails loudly if a rule is broken. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const { ENGINE_FILES, loadEngine } = require('../tools/engine-files.js');
const Tac = loadEngine();
const Parser = (() => {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['js/spell-data.js', 'js/statblock-parser.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  return ctx.StatblockParser;
})();
const fixture = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));

let failures = 0, checks = 0;
function check(ok, msg) { checks++; if (!ok) { failures++; console.log('  FAIL', msg); } else if (process.env.VERBOSE) console.log('  ok', msg); }
function section(name) { console.log('\n' + name); }

/* The suite is cut into parts that tests/parallel.js (`npm test`) runs side by side, one process each: TEST_PART=<name> runs one,
   no TEST_PART runs everything in this one process (`node tests/run.js`). A part is a run of neighbouring sections inside
   `if (part('name')) { … }`; consts shared between sections must be declared in the same part. Every new section goes inside a part:
   one outside any part would run in all of them. A new part also goes in tests/parallel.js (it fails if the two lists differ). */
const PARTS = ['core', 'parser','daysopen', 'dayslearn', 'ai', 'ai2', 'zones', 'downed', 'drop', 'tiers', 'boss', 'custom', 'maps0', 'maps1', 'maps2', 'late', 'spells', 'site'];
const PART = process.env.TEST_PART || '';
if (PART && !PARTS.includes(PART)) throw new Error('unknown TEST_PART ' + PART + ' (parts: ' + PARTS.join(', ') + ')');
function part(name) { if (!PARTS.includes(name)) throw new Error('part not in PARTS: ' + name); return !PART || PART === name; }

/* The learn log baseline (tests/fixtures/hashes-learn.txt) must match what the engine plays now, so it cannot drift
   silently: `KNOW=learn node tests/play-hash.js` runs in a child process beside these checks (it takes ~15 s on its own
   and overlaps them) and is compared at the end. Line endings are ignored (a Windows checkout writes the fixture with CRLF).
   After a change that moves play on purpose, regenerate the fixture and say what moved. */
const v2LearnHashes = !part('site') ? null : new Promise(resolve => {
  const env = Object.assign({}, process.env, { KNOW: 'learn' });
  delete env.PREFIGHT;
  require('child_process').execFile(process.execPath, [path.join(__dirname, 'play-hash.js')], { env, maxBuffer: 1 << 24 }, (err, out) => resolve(err ? { err } : { out }));
});

if (part('core')) {
section('Shipped scripts: they load, and use only syntax older Safari/iOS can run');
{
  // forge.js once failed to load in the browser for several commits (a regex lost its backslashes) and no test loaded it: check every script index.html ships
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script[^>]*\bsrc="([^"?]+)/g)].map(m => m[1]).filter(f => !/^https?:/.test(f));
  const need = ['data/party.js', 'data/srd-monsters.js', 'data/maps.js', 'js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js', 'js/forge-format.js', 'js/forge-editors.js', 'js/forge-import.js', 'js/forge.js'].concat(ENGINE_FILES, ['js/war-table.js']);
  check(need.every(f => scripts.includes(f)), 'index.html lists every shipped script: ' + need.filter(f => !scripts.includes(f)).join(', '));
  check(JSON.stringify(scripts) === JSON.stringify(need), 'index.html loads the scripts in the documented order, the engine files as tools/engine-files.js lists them: ' + scripts.join(' → '));
  const cp = require('child_process');
  const BAD = [[/\(\?<[=!]/, 'regex lookbehind'], [/\?\?=/, '??='], [/\|\|=/, '||='], [/\bstructuredClone\b/, 'structuredClone']];
  for (const f of scripts) {
    const r = cp.spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
    check(r.status === 0, f + ' passes node --check' + (r.status ? ': ' + String(r.stderr).split('\n').slice(0, 4).join(' | ') : ''));
    // strip nothing: a mention in a comment is allowed to trip this, reword it
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    for (const [re, name] of BAD) {
      const hit = src.findIndex(l => re.test(l));
      check(hit < 0, f + ' has no ' + name + (hit >= 0 ? ' (line ' + (hit + 1) + ')' : ''));
    }
  }
}

section('Engine modules: every shared name a file uses is imported from an earlier file');
{
  /* The engine files are separate closures that hand their free helpers and constants on through ENG (see js/engine/base.js):
     `const { … } = ENG;` at the top, `Object.assign(ENG, { … });` at the end. A name used but not imported would only fail
     when that line runs, so the lists are checked against the code here. Top-level names are the ones declared in column 0. */
  const BS = String.fromCharCode(92);
  const declared = lines => {
    const out = [];
    for (const l of lines) {
      const fn = /^(?:async )?function\s+([A-Za-z_$][\w$]*)/.exec(l), decl = /^(?:const|let|var)\s+(.*)$/.exec(l);
      if (fn) out.push(fn[1]);
      if (!decl) continue;
      let depth = 0, expectName = true; const s = decl[1];
      for (let k = 0; k < s.length; k++) {
        const c = s[k];
        if (expectName) {
          const m = /^\s*([A-Za-z_$][\w$]*)\s*=/.exec(s.slice(k));
          if (m) { out.push(m[1]); k += m[0].length - 1; expectName = false; continue; }
          if (/\s/.test(c)) continue;
          break;      // a destructuring: the import line, read below
        }
        if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--; else if (c === ',' && depth === 0) expectName = true;
        else if (c === '"' || c === "'" || c === '`') { k++; while (k < s.length && s[k] !== c) { if (s[k] === BS) k++; k++; } }
        else if (c === '/' && s[k + 1] === '/') break;
      }
    }
    return out;
  };
  // words in code: comments and quoted strings are dropped; a property access (.name) and an object key (name:) do not count
  const usedIn = (lines, names) => {
    const used = new Set(); let inBlock = false;
    for (const l of lines) {
      let t = l;
      if (inBlock) { const e = t.indexOf('*/'); if (e < 0) continue; t = t.slice(e + 2); inBlock = false; }
      t = t.replace(/\/\*.*?\*\//g, '');
      if (/^\s*\/\*/.test(t)) { inBlock = true; continue; }
      let code = '';
      for (let k = 0; k < t.length;) {
        const c = t[k];
        if (c === '"' || c === "'") { k++; while (k < t.length && t[k] !== c) { if (t[k] === BS) k++; k++; } k++; code += '""'; continue; }
        if (c === '/' && t[k + 1] === '/') break;
        code += c; k++;
      }
      const re = /(^|[^.\w$])([A-Za-z_$][\w$]*)/g; let m;
      while ((m = re.exec(code))) {
        if (!names.has(m[2])) continue;
        const after = code.slice(m.index + m[0].length), before = code.slice(0, m.index + m[1].length);
        if (/^\s*:(?!:)/.test(after) && /[{,]\s*$/.test(before)) continue;
        used.add(m[2]);
      }
    }
    return used;
  };
  const names = (text, re) => { const m = re.exec(text); return m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : []; };
  const mods = ENGINE_FILES.map(f => {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'), lines = text.split('\n'); // checkouts with CRLF line ends (Windows autocrlf) read the same
    const body = lines.filter(l => !/^const \{[^}]*\} = ENG;$/.test(l) && !/^Object\.assign\(ENG, /.test(l));
    return { f, lines: body, decl: declared(body), imports: names(text, /^const \{([^}]*)\} = ENG;$/m), exports: names(text, /^Object\.assign\(ENG, \{([^}]*)\}\);$/m) };
  });
  const shared = new Set(); mods.forEach(m => m.decl.forEach(n => shared.add(n)));
  const handed = new Set();
  for (const m of mods) {
    const used = usedIn(m.lines, shared), mine = new Set(m.decl);
    const missing = [...used].filter(n => !mine.has(n) && !m.imports.includes(n));
    const unknown = m.imports.filter(n => !handed.has(n)), idle = m.imports.filter(n => !used.has(n)), notMine = m.exports.filter(n => !mine.has(n));
    check(!missing.length && !unknown.length && !idle.length && !notMine.length, m.f + ': imports and exports match its code'
      + (missing.length ? '; used but not imported: ' + missing.join(', ') : '') + (unknown.length ? '; imported but no earlier file hands it on: ' + unknown.join(', ') : '')
      + (idle.length ? '; imported but not used: ' + idle.join(', ') : '') + (notMine.length ? '; exported but not declared here: ' + notMine.join(', ') : ''));
    m.exports.forEach(n => handed.add(n));
  }
  check(Object.keys(Tac).length >= 26 && !Tac._, 'the public TacEngine has its ' + Object.keys(Tac).length + ' entries and no internals');
}
} // part core

// a map with walls, high ground and difficult terrain
const cells = {};
for (let y = 0; y < 16; y++) if (y < 6 || y > 9) cells['11,' + y] = { t: 'wall' };
for (let y = 2; y < 14; y++) for (let x = 3; x <= 5; x++) cells[x + ',' + y] = { h: 2 };
for (let y = 0; y < 16; y++) for (let x = 13; x <= 14; x++) if (!cells[x + ',' + y]) cells[x + ',' + y] = { t: 'difficult' };
cells['7,3'] = { t: 'wall' }; cells['7,4'] = { t: 'wall' };
const walled = { gapFt: 30, positions: {}, terrain: { cells } };
const isWall = (x, y) => cells[x + ',' + y] && cells[x + ',' + y].t === 'wall';
const INCAP = ['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'];
const FOOT_SIDE = size => ({ Large: 2, Huge: 3, Gargantuan: 4 })[size] || 1;

/* the rule checks one recorded fight must pass: no steps onto walls, no ranged attacks through them, nobody acting
   while dead, nobody hiding in plain sight on an open field (counts are added to acc) */
function scanRules(r, layout, acc) {
  let { wallSteps, throughWalls, deadActs, incapActs, badHide, events } = acc;
  let cur = {}, turnOf = null, inArea = false, areaBy = null;
  const dmgZones = [];          // lingering zones hurt from the zone's cells, not along a line from the caster
  const zones = new Map();      // lingering damage zones now up: zid -> { name, cells }. Their damage comes from the zone's cells (already cut by walls), not a line from the caster
  const pushed = new Set();     // a later beam of the same attack follows a creature the first one pushed
  for (const e of r.events) {
    events++;
    const prev = cur; cur = Object.assign({}, cur);
    for (const k in e.state) cur[k] = Object.assign({}, cur[k] || {}, e.state[k]);
    if (e.kind === 'turn') { turnOf = e.uid; pushed.clear(); }
    if (e.kind === 'zone' && e.zkind === 'dmg') { const zn = /^(.*?) (lingers|follows)/.exec(e.text || ''); if (zn) dmgZones.push(zn[1]); }
    if (e.kind === 'zone' && e.zkind === 'dmg') { const zn = /^(.*?) (lingers|follows)/.exec(e.text || ''); if (zn) zones.set(e.zid, { name: zn[1], cells: new Set(e.cells.map(c => c[0] + ',' + c[1])) }); }
    if (e.kind === 'zoneEnd') zones.delete(e.zid);
    const zoneName = [...zones.values()].map(z => z.name).find(n => (e.text || '').includes(': ' + n));
    if (layout && zoneName && (e.kind === 'attack' || e.kind === 'save') && prev[e.target] && prev[e.target].onBoard !== false) {
      const t = prev[e.target], tu = r.units.find(o => o.uid === e.target), tn = tu ? FOOT_SIDE(tu.size) : 1;
      const inZ = z => { for (let j = 0; j < tn; j++) for (let i = 0; i < tn; i++) if (z.cells.has((t.x + i) + ',' + (t.y + j))) return true; return false; };   // any square of its body
      if (![...zones.values()].some(z => z.name === zoneName && inZ(z))) { throughWalls++; if (process.env.WALLDBG) console.log('   zone miss:', e.text.slice(0, 100), t.x, t.y, tn); }
    }
    if (e.kind === 'move' && / is pushed /.test(e.text)) pushed.add(e.uid);
    // saves inside an area are rolled from the area's centre, not the caster
    if (e.kind === 'aoe') { inArea = true; areaBy = e.uid; } else if (!['save', 'effect', 'react', 'down', 'death', 'deathsave', 'zone', 'zoneEnd', 'trigger', 'heal', 'expel'].includes(e.kind)) inArea = false;
    if (layout && e.kind === 'move' && e.path) for (const q of e.path) if (isWall(q.x, q.y)) wallSteps++;
    if (layout && !inArea && (e.kind === 'attack' || e.kind === 'save') && e.ranged && !zoneName && !pushed.has(e.target) && !/leap|bites back|drains/.test(e.text) && !dmgZones.some(n => (e.text || '').includes(': ' + n))) {
      const a = prev[e.uid], b = prev[e.target];
      if (a && b && a.onBoard !== false && b.onBoard !== false && !a.swallowedBy && !b.swallowedBy) {
        if (process.env.VERBOSE) { const n0 = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * 4; for (let j = 1; j < n0; j++) { const f = j / n0; if (isWall(Math.floor(a.x + .5 + (b.x - a.x) * f), Math.floor(a.y + .5 + (b.y - a.y) * f))) { console.log('   wall?', e.kind, e.text.slice(0, 100), a.x, a.y, a.conds, '->', b.x, b.y); break; } } }
        // a big body sees from any of its squares to any of the target's (the engine's losB)
        const side = uid => { const u = r.units.find(o => o.uid === uid); return u ? FOOT_SIDE(u.size) : 1; };
        const blocked = (x0, y0, x1, y1) => { const n = Math.max(Math.abs(x0 - x1), Math.abs(y0 - y1)) * 4; for (let j = 1; j < n; j++) { const f = j / n; const cx = Math.floor(x0 + .5 + (x1 - x0) * f), cy = Math.floor(y0 + .5 + (y1 - y0) * f); if ((cx !== x0 || cy !== y0) && (cx !== x1 || cy !== y1) && isWall(cx, cy)) return true; } return false; };
        const an = side(e.uid), bn = side(e.target);
        let clear = false;
        for (let j0 = 0; !clear && j0 < an; j0++) for (let i0 = 0; !clear && i0 < an; i0++) for (let j1 = 0; !clear && j1 < bn; j1++) for (let i1 = 0; !clear && i1 < bn; i1++) if (!blocked(a.x + i0, a.y + j0, b.x + i1, b.y + j1)) clear = true;
        if (!clear) { throughWalls++; if (process.env.WALLDBG) console.log("   through wall:", e.kind, e.text.slice(0, 110), a.x, a.y, an, "->", b.x, b.y, bn); }
      }
    }
    const me = prev[e.uid];
    if (me && e.uid === turnOf && ['attack', 'save', 'heal'].includes(e.kind) && !/drains|bites back|leaps|reacts|shakes off|rerolls|lashes|Agathys/.test(e.text)) {
      // an area its caster began alive finishes resolving even if a reaction (Hellish Rebuke) kills the caster partway: one effect, not a new act
      if (me.dead && !(inArea && areaBy === e.uid && e.kind === 'save')) deadActs++;
      else if ((me.conds || []).some(c => INCAP.includes(c))) incapActs++;
    }
    const foeUp = Object.keys(prev).some(k => k.startsWith('foes') || !k.includes('-') ? false : false) || r.units.some(u => u.team !== 'party' && prev[u.uid] && !prev[u.uid].dead && prev[u.uid].hp > 0 && prev[u.uid].onBoard !== false && !(prev[u.uid].conds || []).some(c => INCAP.includes(c)));
    if (!layout && foeUp && e.kind === 'buff' && /: Cunning Action: Hide/.test(e.text)) {
      // on an open field with no fog nothing can hide; fog clouds are the exception
      if (!r.events.some(x => x.kind === 'zone' && x.zkind === 'fog')) { badHide++; if (process.env.VERBOSE) console.log('   hide?', e.text, JSON.stringify(Object.fromEntries(Object.entries(prev).map(([k, v]) => [k.split(':').slice(-2).join(':'), [v.x, v.y, v.hp, (v.conds || []).join('/')]])))); }
    }
  }
  Object.assign(acc, { wallSteps, throughWalls, deadActs, incapActs, badHide, events });
}

for (const file of ['worms-day.json', 'bandit-day.json']) {
  const day = fixture(file);
  // the one AI, in open knowledge, and with learning and morale on (half the days each mode of the knowledge settings); each of the two is its own part
  for (const ai of ['default', 'learn + morale'].filter((a, i) => part(i ? 'dayslearn' : 'daysopen'))) for (const layout of [null, walled]) {
    section(`${file} · ${ai} · ${layout ? 'walled map' : 'open field'}`);
    const runs = [];
    let wallSteps = 0, throughWalls = 0, deadActs = 0, incapActs = 0, badHide = 0, events = 0;
    const t0 = Date.now();
    for (let i = 0; i < 25; i++) {
      const seed = 1000 + i * 7919;
      const res = Tac.runDay(JSON.parse(JSON.stringify(day)), { seed, know: ai !== 'default' ? { party: 'learn', foes: i % 2 ? 'learn' : 'open' } : undefined, morale: ai !== 'default' ? 'on' : undefined, record: true, layouts: layout ? { 0: layout, 1: layout } : undefined });
      runs.push({ seed, res });
      const acc = { wallSteps, throughWalls, deadActs, incapActs, badHide, events };
      for (const r of res) scanRules(r, layout, acc);
      ({ wallSteps, throughWalls, deadActs, incapActs, badHide, events } = acc);
    }
    const S = Tac.summarize(day, runs, {});
    const ms = (Date.now() - t0) / runs.length;
    console.log('  ' + S.encounters.map((e, i) => `fight ${i + 1}: win ${(e.winRate * 100).toFixed(0)}% · a PC dies ${(e.anyDeath * 100).toFixed(1)}%`).join(' | ') + ` · ${ms.toFixed(0)} ms/day · ${events} events`);
    check(S.encounters.every(e => e.winRate >= 0 && e.winRate <= 1 && e.anyDeath >= 0 && e.anyDeath <= 1), 'odds are probabilities');
    check(wallSteps === 0, `${wallSteps} steps onto walls`);
    check(throughWalls === 0, `${throughWalls} ranged attacks through walls`);
    check(deadActs === 0, `${deadActs} actions by dead creatures`);
    check(badHide === 0, `${badHide} hides in plain sight`);
    if (incapActs) console.log(`  note: ${incapActs} passive/aura effects from incapacitated creatures`);
  }
}

if (part('core')) {
section('Area templates');
{
  const cells = (shape, size, tx, ty, placed) => Tac.areaCells({ shape, size, explicit: true, placed: !!placed, width: 5 }, 20, 20, tx, ty, 41, 41);
  const sph = cells('sphere', 20, 30, 20), cone = cells('cone', 30, 26, 20), line = cells('line', 40, 28, 20), em = cells('emanation', 10, 20, 20);
  check(sph.length === 61 && !sph.some(([x, y]) => x === 26 && y === 24), `sphere r20 is round (${sph.length} squares)`);
  check(cone.length === 24 && cone.every(([x]) => x > 20), `30-ft cone is a triangle in front (${cone.length} squares)`);
  const dline = cells('line', 30, 27, 26), dcone = cells('cone', 30, 26, 14);
  check(dline.length === 6 && dline.every(([x, y]) => x - 20 === y - 20 && x > 20), 'a diagonal line is a straight diagonal of squares');
  check(dcone.length === 23 && dcone.every(([x, y]) => dcone.some(([p, q]) => p - 20 === 20 - y && 20 - q === x - 20)), `a diagonal cone is symmetric about its diagonal (${dcone.length} squares)`);
  check(cells('line', 30, 26, 22).every(([, y]) => y === 20), 'a line aimed slightly off a row snaps to the row');
  check(line.length === 8 && line.every(([, y]) => y === 20), `40-ft line is 1 square wide (${line.length})`);
  check(em.length === 20 && !em.some(([x, y]) => x === 20 && y === 20), 'emanation spares its source');
  let bad = 0;
  for (const c of [['sphere', 20], ['cone', 15], ['line', 60], ['cube', 15], ['emanation', 10]]) for (let k = 0; k < 30; k++) {
    const tx = (k * 7) % 41, ty = (k * 13) % 41, set = new Set(cells(c[0], c[1], tx, ty).map(String));
    for (let y = 0; y < 41; y++) for (let x = 0; x < 41; x++) if (set.has(x + ',' + y) !== Tac.inArea({ shape: c[0], size: c[1], explicit: true, width: 5 }, 20, 20, tx, ty, x, y)) bad++;
  }
  check(bad === 0, `inArea agrees with areaCells (${bad} mismatches)`);
}

section('Terrain: fog, cover and climbing');
{
  const sim = new Tac.Sim({ width: 12, height: 6 });
  const cells = {}; cells['5,1'] = { h: 1 }; cells['5,4'] = { h: 3 };
  sim.setTerrain({ cells });
  sim.T.fog = new Uint8Array(72); for (let x = 3; x <= 7; x++) for (let y = 0; y < 6; y++) sim.T.fog[x + y * 12] = 1;
  check(!sim.los(1, 2, 9, 2) && sim.los(1, 2, 9, 2, true), 'fog blocks sight but not an area spreading through it');
  sim.T.fog = null;
  check(sim.coverBetween(1, 1, 9, 1) === 2, 'a 5-ft rise between two creatures on the ground gives half cover');
  check(sim.coverBetween(1, 2, 9, 2) === 0, 'no cover with nothing in between');
  check(!sim.los(1, 4, 9, 4), 'a 15-ft block hides what is behind it');
  sim.setTerrain({ cells: { '4,1': { h: 2 }, '6,1': { h: 2 } } });
  sim.T.h[5 + 1 * 12] = 2;   // a 10-ft high plateau at x=4..6 on row 1
  check(sim.coverBetween(5, 1, 9, 2) === 0, 'shooting down from high ground: no cover from its own ledge');
  const mk = (ex) => ({ uid: 'u', team: 'party', x: 2, y: 1, fly: 0, climb: ex.climb || 0, athletics: ex.ath || 0, onBoard: true });
  const roomy = { cells: {} }; for (let y = 0; y < 6; y++) roomy.cells['6,' + y] = { h: 2 };
  sim.units = []; sim.setTerrain(roomy);
  sim.climbDC = 10;
  const rmA = sim.reachMapRaw(mk({ ath: 3 }), 30), rmC = sim.reachMapRaw(mk({ climb: 30 }), 30), rmW = sim.reachMapRaw(mk({ ath: -5 }), 30);
  check(rmA.dist[6 + 1 * 12] === 3 + 1 + 2, `climbing a 10-ft ledge costs 10 ft extra (${rmA.dist[6 + 12]} squares)`);
  check(rmC.dist[6 + 1 * 12] === 4, 'a climb speed scales it at no extra cost');
  check(rmW.dist[6 + 1 * 12] < 0, 'a creature that would likely fail the Athletics check doesn\'t try');
  sim.climbDC = 99;
  check(sim.reachMapRaw(mk({ ath: 20 }), 30).dist[6 + 12] < 0 && sim.reachMapRaw(mk({ climb: 20 }), 30).dist[6 + 12] === 4, '"only with a climb speed" setting');
}

section('Flying');
{
  const sim = new Tac.Sim({ width: 12, height: 6 });
  const cells = { '5,1': { h: 1 }, '5,3': { h: 2 } };
  for (let y = 0; y < 6; y++) cells['8,' + y] = { t: 'difficult' };
  sim.setTerrain({ cells });
  const unit = (uid, x, y, fly) => ({ uid, team: uid === 'a' ? 'party' : 'foes', x, y, fly: fly || 0, climb: 0, athletics: 0, onBoard: true, hp: 10, maxHp: 10, buffs: [], dead: false });
  const walker = unit('a', 1, 3), bird = unit('b', 9, 3, 30), goblin = unit('b', 9, 3);
  bird.alt = 3;   // 15 ft up
  sim.units = [walker, goblin]; sim.boardChanged();
  check(!sim.canSee(1, 3, goblin), 'a 10-ft ledge hides a creature on the ground');
  sim.units = [walker, bird]; sim.boardChanged();
  check(sim.canSee(1, 3, bird), 'a flyer is up in the air: the ledge doesn\'t hide it');
  const crateFoe = unit('b', 9, 1), crateBird = unit('b', 9, 1, 30); crateBird.alt = 3;
  sim.units = [walker, crateFoe]; sim.boardChanged();
  check(sim.coverAC(unit('a', 1, 1), crateFoe) === 2, 'a crate covers a creature on the ground');
  sim.units = [walker, crateBird]; sim.boardChanged();
  check(sim.coverAC(unit('a', 1, 1), crateBird) === 0, 'a crate doesn\'t cover a flyer');
  const rmW = sim.reachMapRaw(unit('a', 6, 0), 30), rmF = sim.reachMapRaw(unit('a', 6, 0, 30), 30);
  check(rmW.dist[10] === 5 && rmF.dist[10] === 4, `flyers ignore difficult ground (${rmW.dist[10]} vs ${rmF.dist[10]} squares)`);
  const rmL = sim.reachMapRaw(unit('a', 4, 3, 30), 30);
  check(rmL.dist[5 + 3 * 12] === 1, 'flyers go over ledges with no climb');
  crateBird.buffs = [{ id: 'p', data: { condition: 'Prone' } }]; sim._flyMapVer = -1;
  check(!sim.airborne(crateBird), 'a prone flyer can\'t stay up');
  // altitude: distance is 3D, reach and falls follow it
  const sim2 = new Tac.Sim({ width: 10, height: 6, seed: 3 });
  sim2.setTerrain(null);
  const mk = (uid, team, x, y, fly) => ({ uid, name: uid, team, x, y, fly: fly || 0, climb: 0, hover: false, alt: 0, speed: 30, onBoard: true, hp: 30, maxHp: 30, buffs: [], actions: [], dead: false, reaction: true, inside: [], uses: new Map(), dmgDealt: 0, dmgTaken: 0, isPC: false, _mr: 5 });
  const orc = mk('orc', 'foes', 4, 2), harpy = mk('harpy', 'party', 5, 2, 40);
  sim2.units = [orc, harpy]; sim2.byId = { orc, harpy }; sim2.boardChanged();
  check(sim2.dist(orc, harpy) === 5, 'side by side on the ground: 5 ft');
  harpy.alt = 3; sim2.boardChanged();
  check(sim2.dist(orc, harpy) === 15 && sim2.adjacentEnemies(harpy, 5, 2).length === 0, 'a flyer 15 ft up is out of a sword\'s reach (3D distance)');
  check(sim2.adjacentEnemies(harpy, 5, 2, 0).length === 1, '…and back in reach if it drops down');
  sim2.addBuff(harpy, orc, { id: 'trip', name: 'Trip' }, { duration: '1 round', condition: 'Prone' });
  check(harpy.alt === 0 && harpy.hp < 30, `knocked prone in the air, it falls (${30 - harpy.hp} damage)`);
  const owl = mk('owl', 'party', 6, 2, 40); owl.hover = true; owl.alt = 4; sim2.units.push(owl); sim2.byId.owl = owl;
  sim2.addBuff(owl, orc, { id: 'trip', name: 'Trip' }, { duration: '1 round', condition: 'Prone' });
  check(owl.alt === 4 && owl.hp === 30, 'a hovering flyer stays up when knocked prone');
}

} // part core
if (part('parser')) {
section('Creature sizes');
{
  const SZ = [['Tiny', 1], ['Small', 1], ['Medium', 1], ['Large', 2], ['Huge', 3], ['Gargantuan', 4]];
  const block = (size, type) => `Test ${size}\n${size} ${type || 'Dragon'}, Unaligned\nAC 15\nHP 60 (8d8 + 24)\nSpeed 30 ft.\nCR 4 (XP 1,100; PB +2)\nActions\nBite. Melee Attack Roll: +6, reach 10 ft. Hit: 12 (2d8 + 3) Piercing damage.`;
  // parser: every size word, either case, and "Medium or Small" (the size is the first word)
  for (const [z] of SZ) {
    check(Parser.parse(block(z)).monsters[0].ext.size === z, `parser reads size ${z}`);
    check(Parser.parse(block(z.toUpperCase())).monsters[0].ext.size === z, `parser reads size ${z} in capitals`);
  }
  check(Parser.parse(block('Medium or Small', 'Humanoid')).monsters[0].ext.size === 'Medium', 'parser reads "Medium or Small" as Medium');
  // the units the engine builds: footprint side per size
  for (const [z, n] of SZ) {
    const u = Tac.expandTeam([{ id: 'z', name: z, count: 1, hp: 10, AC: 10, actions: [], ext: { size: z } }], 'foes', false)[0];
    check(u.size === z && u.n === n, `engine unit of size ${z} covers ${n}x${n} squares (n=${u.n})`);
  }
  // occupancy, distance and fitting
  const mk = (uid, team, x, y, n) => ({ uid, team, x, y, n, fly: 0, climb: 0, athletics: 0, onBoard: true, hp: 10, maxHp: 10, buffs: [], dead: false });
  const sim = new Tac.Sim({ width: 16, height: 12 });
  const dragon = mk('d', 'foes', 5, 5, 3), hero = mk('h', 'party', 1, 1, 1);
  sim.units = [dragon, hero]; sim.setTerrain({ cells: {} });
  check(sim.occupant(7, 7) === dragon && sim.occupant(8, 7) === null && sim.occupant(4, 4) === null, 'a Huge creature blocks all nine of its squares');
  check(sim.occupant(8, 8, 2) === null && sim.occupant(7, 7, 2) === dragon, 'a Large mover overlapping a corner is blocked');
  hero.x = 8; hero.y = 6;
  check(sim.dist(hero, dragon) === 5 && sim.dist(dragon, hero) === 5, 'a hero beside a Huge creature is 5 ft away');
  hero.x = 9; hero.y = 6;
  check(sim.dist(hero, dragon) === 10, 'one square of gap is 10 ft');
  hero.x = 8; hero.y = 8;
  check(sim.dist(hero, dragon) === 5, 'diagonal from the corner square is 5 ft');
  sim._mn = 1;
  check(sim.distXY(8, 5, dragon) === 5 && sim.distXY(4, 4, dragon) === 5 && sim.distXY(10, 5, dragon) === 15, 'distXY measures to the nearest square of a big creature');
  // walls and map edges: a 2x2 creature does not fit a 1-wide corridor or hang off the edge
  const big = mk('g', 'foes', 2, 2, 2);
  const cor = {}; for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) if (y !== 5) cor[x + ',' + y] = { t: 'wall' };
  sim.units = [big]; sim.setTerrain({ cells: cor });
  big.x = 10; big.y = 5;   // a 2x2 body can't stand in a corridor 1 square tall
  check(!sim.fits(big, 3, 5), 'a Large creature does not fit a 1-square corridor');
  check(sim.fits(mk('s', 'foes', 0, 0, 1), 3, 5) && sim.fits(mk('s', 'foes', 0, 0, 1), 3, 4) === false, 'a Medium creature does');
  sim.setTerrain({ cells: {} });
  check(!sim.fits(big, 15, 5) && !sim.fits(big, 4, 11) && sim.fits(big, 14, 10), 'a Large creature stays inside the map');
  const gap = { cells: {} }; for (let y = 0; y < 12; y++) if (y !== 5 && y !== 6) gap.cells['8,' + y] = { t: 'wall' };
  sim.setTerrain(gap); big.x = 3; big.y = 5;
  const rm = sim.reachMapRaw(big, 60);
  check(rm.dist[10 + 5 * 16] >= 0, 'a Large creature squeezes through a 2-wide gap');
  const narrow = { cells: {} }; for (let y = 0; y < 12; y++) if (y !== 5) narrow.cells['8,' + y] = { t: 'wall' };
  sim.setTerrain(narrow);
  check(sim.reachMapRaw(big, 60).dist[10 + 5 * 16] < 0 && sim.reachMapRaw(mk('m', 'foes', 3, 5, 1), 60).dist[10 + 5 * 16] >= 0, 'a Large creature cannot pass a 1-wide gap that a Medium one can');
  // areas catch a big creature by any square, and a big mover is not placed on top of anyone
  sim.units = [dragon]; sim.setTerrain({ cells: {} });
  const burst = { useSaves: true, type: 'atk', actionSlot: 0, ext: { area: { shape: 'sphere', size: 10 } } }, spec = Tac.areaSpec(burst);
  const aoe = sim.areaAt(burst, spec, dragon, 1, 5, 3, 5, [dragon], null, true);
  check(aoe !== null, 'a burst that only touches the edge of a Huge creature catches it');
  const party = Tac.expandTeam([{ id: 'p', name: 'P', count: 4, hp: 10, AC: 10, actions: [], ext: {} }], 'party', true);
  const foes = Tac.expandTeam([{ id: 'w', name: 'W', count: 3, hp: 10, AC: 10, actions: [], ext: { size: 'Gargantuan' } }, { id: 'h', name: 'H', count: 3, hp: 10, AC: 10, actions: [], ext: { size: 'Huge' } }], 'foes', false);
  const s2 = new Tac.Sim({ width: 30, height: 20 }); s2.units = party.concat(foes); s2.setTerrain({ cells: {} }); s2.place(party, foes, {});
  let overlaps = 0, off = 0;
  for (const a of s2.units) {
    if (a.x < 0 || a.y < 0 || a.x + a.n > 30 || a.y + a.n > 20) off++;
    for (const b of s2.units) if (a !== b && a.x < b.x + b.n && b.x < a.x + a.n && a.y < b.y + b.n && b.y < a.y + a.n) overlaps++;
  }
  check(overlaps === 0 && off === 0, `placement keeps big creatures apart and on the map (${overlaps} overlaps, ${off} off the map)`);
  // whole fights: no two bodies share a square, none leaves the map or stands in a wall
  const day = fixture('bandit-day.json');
  let bad = 0, steps = 0;
  for (const [z, n] of [['Large', 2], ['Huge', 3], ['Gargantuan', 4]]) for (const layout of [null, walled]) for (let i = 0; i < 4; i++) {
    const mon = { id: 'bg', name: z + ' Brute', type: 'dragon', cr: '8', count: 2, hp: 150, AC: 15, saveBonus: 3, mode: 'custom', ext: { size: z },
      actions: [{ id: 'bg1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '3d8+5', toHit: 8, target: 'enemy with least HP', ext: { range: 10 } }] };
    for (const r of Tac.runDay({ players: JSON.parse(JSON.stringify(day.players)), encounters: [{ monsters: [mon] }] }, { seed: 300 + i * 17, record: true, layouts: layout ? { 0: layout } : undefined })) {
      const sz = {}; for (const u of r.units) sz[u.uid] = u.size === 'Large' ? 2 : u.size === 'Huge' ? 3 : u.size === 'Gargantuan' ? 4 : 1;
      let st = {};
      for (const e of r.events) {
        st = Object.assign({}, st); for (const k in e.state || {}) st[k] = Object.assign({}, st[k] || {}, e.state[k]);
        if (e.kind !== 'turn' && e !== r.events[r.events.length - 1]) continue;   // between turns: a mover may pass through an ally's square mid-move
        steps++;
        const live = Object.keys(st).filter(k => st[k].onBoard !== false && st[k].hp > 0 && st[k].x !== undefined);
        for (const a of live) {
          const A = st[a], an = sz[a] || 1;
          if (A.x < 0 || A.y < 0 || A.x + an > 24 || A.y + an > 16) bad++;
          if (layout) for (let j = 0; j < an; j++) for (let q = 0; q < an; q++) if (isWall(A.x + q, A.y + j)) bad++;
          for (const b of live) if (a < b) { const B = st[b], bn = sz[b] || 1; if (A.x < B.x + bn && B.x < A.x + an && A.y < B.y + bn && B.y < A.y + an) { bad++; if (process.env.DBG) console.log("OVL", z, layout ? "walled" : "open", a, b, e.kind, e.text); } }
        }
      }
    }
  }
  check(steps > 200 && bad === 0, `big creatures never overlap anyone (Medium ones too), leave the map or stand in walls over ${steps} turns (${bad} bad)`);

  // ---- size as a real rule (docs/ai-v2.md): one check per mechanic and size ----
  const BIG = [['Large', 2], ['Huge', 3], ['Gargantuan', 4]];
  const unit = (uid, team, x, y, n, size, extra) => Object.assign({ uid, name: uid, team, x, y, n, size: size || 'Medium', fly: 0, climb: 0, hover: false, alt: 0, speed: 30, athletics: 0, onBoard: true,
    hp: 30, maxHp: 30, buffs: [], actions: [], dead: false, reaction: true, inside: [], uses: new Map(), dmgDealt: 0, dmgTaken: 0, isPC: false, _mr: 5, saves: {}, saveBonus: 0, baseAC: 12 }, extra || {});
  const board = (w, h, cellsIn, units) => { const s = new Tac.Sim({ width: w, height: h, seed: 5 }); s.setTerrain({ cells: cellsIn || {} }); s.units = units; s.byId = {}; for (const u of units) s.byId[u.uid] = u; s.boardChanged(); return s; };
  // 1. line of sight: a wall hides the top-left square of the body, the rest of the body still sees and is seen
  for (const [z, n] of BIG) {
    const wl = {}; for (let y = 0; y <= 3; y++) wl['6,' + y] = { t: 'wall' };     // a wall in column 6 down to row 3; the big body's lower squares (row 4…) look past it
    const big = unit('b', 'foes', 2, 3, n, z), hero = unit('h', 'party', 10, 4, 1);
    const s = board(16, 12, wl, [big, hero]);
    s._mn = 1;
    const tl = s.los(hero.x, hero.y, big.x, big.y);
    check(!tl && s.canSee(hero.x, hero.y, big) && s.losU(big, hero), `line of sight: a ${z} creature is seen past a wall that hides its top-left square (top-left line ${tl})`);
    const lw = {}; for (let y = 0; y <= 3; y++) lw['6,' + y] = { t: 'cover' };
    const s2 = board(16, 12, lw, [big, hero]);
    check(s2.coverBetween(hero.x, hero.y, big.x, big.y, 0, 0) === 2 && s2.coverAC(hero, big) === 0, `cover: a low wall in front of a ${z} creature's top-left square gives no cover when another square is in the open`);
    big.alt = 2; big.fly = 30; s.boardChanged();
    const fm = s.flyMap(); let marked = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (fm[(big.x + i) + (big.y + j) * s.W] === 2) marked++;
    check(marked === n * n, `flying: a ${z} flyer is up in the air over all ${n * n} of its squares on the sight map (${marked})`);
    check(s.occupant(big.x + n - 1, big.y + n - 1) === big, `flying: a ${z} flyer at height still holds its whole body on the ground (nobody stands under it)`);
  }
  // 2. areas from a big body: a breath starts on its edge and never covers its own squares; emanations from the edge of the body
  for (const [z, n] of BIG) {
    const breath = { id: 'br', name: 'Fire Breath', type: 'atk', useSaves: true, actionSlot: 0, targets: 9, dpr: '30', toHit: 13, ext: { area: { shape: 'cone', size: 30 } } };
    const dr = unit('d', 'foes', 4, 4, n, z), a1 = unit('a1', 'party', 4 + n + 1, 4 + n - 1, 1), a2 = unit('a2', 'party', 4 + n + 2, 4 + n, 1);
    const s = board(24, 18, {}, [dr, a1, a2]); s._mn = n;
    const ac = s.areaCatch(breath, a1, dr.x, dr.y, [a1, a2], dr);
    let own = 0; for (const [x, y] of (ac && ac.cells) || []) if (x >= dr.x && x < dr.x + n && y >= dr.y && y < dr.y + n) own++;
    const onEdge = ac && ac.ox >= dr.x && ac.ox < dr.x + n && ac.oy >= dr.y && ac.oy < dr.y + n && (ac.ox === dr.x || ac.oy === dr.y || ac.ox === dr.x + n - 1 || ac.oy === dr.y + n - 1);
    check(ac && own === 0 && onEdge && ac.extra.length === 1, `a ${z} creature's cone starts on its body's edge (${ac && ac.ox},${ac && ac.oy}), covers none of its own squares (${own}) and catches both foes beside its far corner (${ac ? ac.extra.length + 1 : 0})`);
    const em = { id: 'em', name: 'Spirit Spray', type: 'atk', useSaves: true, actionSlot: 0, targets: 9, dpr: '10', ext: { area: { shape: 'emanation', size: 10 } } };
    // (2 squares past the far side and 1 down: inside the round 10-ft emanation; 2 and 2, the corner, is not)
    const far = unit('f', 'party', dr.x + n + 1, dr.y + n, 1), out = unit('o', 'party', dr.x + n + 2, dr.y + n - 1, 1);
    const s2 = board(24, 18, {}, [dr, far, out]); s2._mn = n;
    const e2 = s2.areaCatch(em, far, dr.x, dr.y, [far, out], dr);
    check(e2 && e2.cells.length > 0 && e2.cells.every(([x, y]) => !(x >= dr.x && x < dr.x + n && y >= dr.y && y < dr.y + n)) && !e2.extra.includes(out), `a ${z} creature's 10-ft emanation reaches 10 ft past the far side of its body and no further`);
    // a resolved area catches a big body by any of its squares, not just the top-left one
    const burst = { useSaves: true, type: 'atk', actionSlot: 0, ext: { area: { shape: 'sphere', size: 5 } } };
    const tgt = unit('t', 'foes', 10, 10, n, z), s3 = board(24, 18, {}, [tgt]);
    const r3 = s3.areaAt(burst, Tac.areaSpec(burst), tgt, 0, 0, 10 + n, 10 + n, [tgt], null, false);
    check(r3 !== null, `a burst touching only the far corner of a ${z} creature catches it when it resolves`);
  }
  // 3. opportunity attacks: leaving the reach of any square of a big attacker's body, and a big mover's body leaving reach
  for (const [z, n] of BIG) {
    const ogre = unit('g', 'foes', 5, 5, n, z, { _mr: 10 }), hero = unit('h', 'party', 5 + n + 1, 5 + n - 1, 1);   // 10 ft from its lower-right square
    const s = board(20, 16, {}, [ogre, hero]); s._mn = 1;
    const at = x => s.adjacentEnemies(hero, x, hero.y).includes(ogre);
    check(at(hero.x) && !at(hero.x + 1), `reach: 10 ft from the far side of a ${z} creature's body is in its reach, 15 ft is not (an opportunity attack on that step)`);
    const mover = unit('m', 'party', 2, 5, n, z), guard = unit('gd', 'foes', 2 + n, 5 + n - 1, 1);   // a Medium guard beside the mover's lower-right square
    const s2 = board(20, 16, {}, [mover, guard]);
    check(s2.adjacentEnemies(mover, mover.x, mover.y).includes(guard) && !s2.adjacentEnemies(mover, mover.x - 1, mover.y).includes(guard), `reach: a ${z} mover stepping away from a guard beside its far square leaves its reach`);
  }
  // 4. moving through creatures: an ally always; a hostile creature only if it is Tiny or two sizes apart
  {
    // a corridor exactly as tall as the mover, the other creature standing across it
    const through = (mSize, mN, oSize, oN, team) => {
      const lane = {}; for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) if (y < 4 || y > 3 + mN) lane[x + ',' + y] = { t: 'wall' };
      const m = unit('m', 'party', 1, 4, mN, mSize), o = unit('o', team, 6, 4, oN, oSize);
      const s = board(16, 12, lane, [m, o]);
      return s.reachMapRaw(m, 120).dist[12 + 4 * 16] >= 0;      // room for the double cost of crossing a big space
    };
    for (const [z, n] of BIG.concat([['Small', 1], ['Tiny', 1]])) {
      const apart = Math.abs(['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'].indexOf(z) - 2) >= 2 || z === 'Tiny';
      check(through('Medium', 1, z, n, 'foes') === apart, `a Medium creature ${apart ? 'can' : 'cannot'} pass through a hostile ${z} creature`);
      check(through('Medium', 1, z, n, 'party'), `a Medium creature passes through an allied ${z} creature`);
    }
    check(through('Huge', 3, 'Medium', 1, 'foes') && !through('Large', 2, 'Medium', 1, 'foes') && through('Gargantuan', 4, 'Small', 1, 'foes'), 'a Huge creature walks through a hostile Medium one, a Large one does not, a Gargantuan one walks through a Small one');
    // an Incapacitated foe can be passed; anyone else's space is difficult terrain (2024)
    const lane1 = {}; for (let x = 0; x < 16; x++) for (let y = 0; y < 12; y++) if (y !== 4) lane1[x + ',' + y] = { t: 'wall' };
    const run1 = (team, buffs, fly) => { const m = unit('m', 'party', 1, 4, 1, 'Medium', { fly: fly || 0 }), o = unit('o', team, 3, 4, 1, 'Medium', { buffs: buffs || [] }); const s = board(16, 12, lane1, [m, o]); return s.reachMapRaw(m, 60).dist[5 + 4 * 16]; };
    check(run1('foes') < 0 && run1('foes', [{ id: 'p', data: { condition: 'Paralyzed' } }]) === 5, `a Medium creature passes a Paralyzed foe in a corridor (${run1('foes', [{ id: 'p', data: { condition: 'Paralyzed' } }])} squares of movement for 4 steps), not a standing one`);
    check(run1('party') === 5 && run1('party', null, 30) === 5, `an ally's square is difficult terrain, for a flyer too (4 steps cost ${run1('party')} and ${run1('party', null, 30)})`);
    const lone = unit('m', 'party', 1, 4, 1, 'Medium'), sl = board(16, 12, lane1, [lone]);
    check(sl.reachMapRaw(lone, 60).dist[5 + 4 * 16] === 4, 'with nobody in the way the same 4 steps cost 4');
    const held = unit('o', 'foes', 3, 4, 1, 'Medium'), mv = unit('m', 'party', 1, 4, 1, 'Medium'), sh = board(16, 12, lane1, [mv, held]);
    const before = sh.reachMap(mv, 60).dist[5 + 4 * 16];
    sh.addBuff(held, mv, { id: 'hp', name: 'Hold Person' }, { duration: 'repeat the save each round', condition: 'Paralyzed' });
    check(before < 0 && sh.reachMap(mv, 60).dist[5 + 4 * 16] === 5, 'a foe becoming Paralyzed opens the corridor at once (the movement maps are not kept stale)');
  }
  // 6. a shove goes straight away from the pusher's body
  for (const [z, n] of BIG) {
    const pusher = unit('p', 'foes', 5, 5, n, z), t = unit('t', 'party', 5 + Math.floor(n / 2), 5 - 1, 1);   // above the middle of its body
    const s = board(20, 16, {}, [pusher, t]); s.events = []; s.record = false;
    s.push(pusher, t, 10);
    check(t.x === 5 + Math.floor(n / 2) && t.y === 2, `a ${z} pusher shoves a creature above its middle straight up (to ${t.x},${t.y})`);
  }
  // 7. no size change mid-fight: Enlarge/Reduce is a damage buff, the footprint stays
  {
    const fw = JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players.find(p => /Faithwalker/.test(p.name));
    const en = fw && JSON.stringify(fw).match(/"name": ?"Enlarge\/Reduce[^"]*"/);
    check(!!en && !/"size"/.test(JSON.stringify((fw.ext.spellbook.spells || []).find(x => /Enlarge/.test(x.name)) || {})), 'Enlarge/Reduce has no size in its data: footprints do not change mid-fight (docs/ai-v2.md)');
  }
  // 9. War Table: every replay frame puts each token on the engine's own squares, for Large, Huge and Gargantuan creatures
  {
    const wt = fs.readFileSync(path.join(ROOT, 'js/war-table.js'), 'utf8'), m = /FOOT_N = (\{[^}]*\})/.exec(wt);
    const wtFoot = m ? Function('return ' + m[1])() : {};
    const proto = Tac.Sim.prototype, ev = proto.ev;
    let frames = 0, wrong = 0;
    for (const [z, n] of BIG) for (const layout of [null, walled]) {
      const live = [];
      proto.ev = function (kind, text, data) { ev.call(this, kind, text, data); if (this.record) live.push(this.units.map(u => [u.uid, u.x, u.y, u.n || 1])); };
      const mon = { id: 'bz', name: z + ' Brute', type: 'dragon', cr: '8', count: 2, hp: 120, AC: 15, saveBonus: 3, mode: 'custom', ext: { size: z },
        actions: [{ id: 'bz1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '3d8+5', toHit: 8, target: 'enemy with least HP', ext: { range: 10 } }] };
      let res;
      try { res = Tac.runDay({ players: JSON.parse(JSON.stringify(day.players)), encounters: [{ monsters: [mon] }] }, { seed: 41, record: true, layouts: layout ? { 0: layout } : undefined }); } finally { proto.ev = ev; }
      const r = res[0], foot = {}; for (const u of r.units) foot[u.uid] = wtFoot[u.size] || 1;
      let cur = {};
      r.events.forEach((e, i) => {
        cur = Object.assign({}, cur); for (const k in e.state) cur[k] = Object.assign({}, cur[k] || {}, e.state[k]);
        if (!live[i]) return;
        frames++;
        for (const [uid, x, y, un] of live[i]) { const f = cur[uid]; if (f && (f.x !== x || f.y !== y || foot[uid] !== un)) wrong++; }
      });
    }
    check(frames > 300 && wrong === 0, `War Table: tokens cover the engine's squares at every replay frame with Large, Huge and Gargantuan creatures (${frames} frames, ${wrong} wrong)`);
  }
}

section('Damage types and control spells');
{
  const mods = { dmgMods: { resist: ['fire', 'nonmagical slashing'], immune: ['poison'], vulnerable: ['radiant'] } };
  const A = (type, spell, mix) => ({ _spell: spell ? { level: 1 } : null, ext: { damageType: type, damageMix: mix } });
  check(Tac.damageMultFor(A('fire'), mods) === 0.5 && Tac.damageMultFor(A('poison'), mods) === 0 && Tac.damageMultFor(A('radiant'), mods) === 2, 'resistance halves, immunity stops, vulnerability doubles');
  check(Tac.damageMultFor(A('slashing'), mods) === 0.5 && Tac.damageMultFor(A('slashing', true), mods) === 1, 'resistance to nonmagical slashing doesn\'t cover a spell');
  check(Tac.damageMultFor(A('fire/radiant/poison'), mods) === 2, 'a chosen-type attack picks the best type');
  check(Math.abs(Tac.damageMultFor(A('slashing + fire', false, [['slashing', 10], ['fire', 10]]), mods) - 0.5) < 1e-9 && Math.abs(Tac.damageMultFor(A('cold + poison', false, [['cold', 3], ['poison', 1]]), mods) - 0.75) < 1e-9, 'mixed damage counts each part by its share');
  const day = fixture('bandit-day.json');
  let ent = 0, fights = 0, fog = 0;
  for (let i = 0; i < 12; i++) for (const r of Tac.runDay(JSON.parse(JSON.stringify(day)), { seed: 500 + i, record: true })) {
    fights++;
    for (const e of r.events) { if (e.kind === 'aoe' && /Entangle/.test(e.text)) ent++; if (e.kind === 'zone' && /Fog/.test(e.text)) fog++; }
  }
  check(ent / fights < 0.4, `Entangle is saved for crowds (${ent} casts in ${fights} fights)`);
  check(fog === 0, `Fog Cloud isn't an opener when the party is winning (${fog} casts)`);
  // the rule itself, set up by hand (the AI rarely picks the spell): a creature under Hideous Laughter repeats the save, with advantage, each time it is hurt
  {
    const hs = new Tac.Sim({ seed: 7, record: true }), hp = Tac.expandTeam(day.players, 'party', true)[0], ho = Tac.expandTeam(day.encounters[0].monsters, 'foes', false)[0];
    hs.units = [hp, ho]; hs._last = {}; hs.byId = {}; hs.units.forEach(u => { hs.byId[u.uid] = u; });
    ho.buffs.push({ id: 'hl', name: "Tasha's Hideous Laughter", src: hp.uid, dc: 1, saveAbility: 'wis', saveOnDamage: 'adv', data: {} });
    hs.damage(hp, ho, 3, { attack: true });
    check(ho.buffs.length === 0 && hs.events.some(e => /hurt out of/.test(e.text)), `Hideous Laughter breaks when the target is hurt and passes the repeated save (${ho.buffs.length} buffs left)`);
  }
}

section('Statblock parser (no AI)');
{
  const dir = path.join(__dirname, 'statblocks');
  const parsed = {};
  {
    // text with nothing of a statblock in it is refused with a reason; a thin but real one (a name, AC and HP) still comes through with notes
    const junk = Parser.parse('this is not a statblock at all'), prose = Parser.parse('Hello\nworld, how are you today?\nThis is a paragraph about a tavern.');
    check(!junk.monsters.length && junk.skipped.length === 1 && /doesn't look like a statblock/.test(junk.skipped[0]), 'junk text is skipped with a reason, not turned into an AC 10 / 10 HP creature: ' + junk.skipped[0]);
    check(!prose.monsters.length && prose.skipped.length === 1, 'a paragraph of prose is skipped too');
    const thin = Parser.parse('Goblin\nAC 15\nHP 7');
    check(thin.monsters.length === 1 && thin.monsters[0].AC === 15 && thin.monsters[0].hp === 7 && thin.monsters[0]._notes.some(n => /No usable actions/.test(n)), 'a name with AC and HP is still read, with a note that it has no actions');
  }
  for (const f of fs.readdirSync(dir)) {
    const r = Parser.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    check(r.monsters.length === 1 && !r.skipped.length, `${f}: expected one creature, got ${r.monsters.length} (${r.skipped.join('; ')})`);
    const m = r.monsters[0];
    if (!m) continue;
    parsed[f] = m;
    check(m.hp > 0 && m.AC > 0 && (m.actions.length || (m.ext.spellbook && m.ext.spellbook.spells.length)), `${f}: missing HP, AC or actions`);
    check(['str', 'dex', 'con', 'int', 'wis', 'cha'].every(k => typeof m.ext.saves[k] === 'number'), `${f}: missing saves`);
  }
  const act = (f, re) => (parsed[f] && parsed[f].actions || []).find(a => re.test(a.name));
  const expect = (cond, msg) => check(!!cond, msg);
  expect(parsed['goblin-2014.txt'].AC === 15 && parsed['goblin-2014.txt'].hp === 7 && act('goblin-2014.txt', /Scimitar/).toHit === 4, 'goblin stats');
  expect(act('goblin-2014.txt', /Hide/) && parsed['goblin-2014.txt'].ext.bonusDisengage, 'goblin Nimble Escape');
  const breath = act('adult-red-dragon-2014.txt', /Fire Breath/);
  expect(breath && breath.toHit === 21 && breath.dpr === '18d6' && breath.halfOnSave && breath.freq.cooldownRounds === 3 && breath.ext.area.shape === 'cone', 'red dragon breath');
  expect(act('adult-red-dragon-2014.txt', /Multiattack/).targets === 3 && act('adult-red-dragon-2014.txt', /Frightful/).actionSlot === -3, 'red dragon multiattack + Frightful Presence');
  expect(act('adult-red-dragon-2014.txt', /Tail Attack/).actionSlot === 2, 'red dragon legendary tail');
  expect(act('troll-2014.txt', /Multiattack/).targets === 3 && act('troll-2014.txt', /Regeneration/).amount === '10', 'troll');
  expect(act('owlbear-2024.txt', /Multiattack/).targets === 2 && act('owlbear-2024.txt', /Multiattack/).toHit === 7, 'owlbear (2024 format)');
  expect(act('giant-frog-2014.txt', /Swallow/).ext.swallow && act('giant-frog-2014.txt', /^Bite/).ext.grapple.escapeDC === 11, 'giant frog grapple + swallow');
  expect(parsed['mage-2014.txt'].ext.spellbook.slots.join() === '4,3,3,3,1,0,0,0,0' && parsed['mage-2014.txt'].ext.spellbook.spells.some(s => s.name === 'Fireball'), 'mage spellbook');
  expect(act('dragon-legendary-2024.txt', /Lightning Breath/).ext.area.shape === 'line', 'blue dragon line breath (2024)');
  expect(parsed['homebrewery-md.txt'].AC === 14 && act('homebrewery-md.txt', /Multiattack \(2 Longsword\)/), 'Homebrewery markdown');
  expect(parsed['ogre-ddb.txt'].hp === 59 && act('ogre-ddb.txt', /Greatclub/).toHit === 6, 'D&D Beyond layout');
  expect(act('bandit-captain-2014.txt', /Parry/).buff.ac === 2, 'bandit captain parry');
  const os = parsed['osric-homebrew.txt'];
  expect(os && os.name === 'Osric Aldermarch' && os.ext.legendaryResistance === 3 && os.ext.legendaryActions === 3, 'Osric: name, legendary resistance and actions');
  expect(act('osric-homebrew.txt', /Bought Off/).type === 'debuff' && act('osric-homebrew.txt', /Bought Off/).ext.selfOnly, 'Osric: Bought Off reaction');
  expect(act('osric-homebrew.txt', /Gilded Weight/).ext.legendaryCost === 2 && act('osric-homebrew.txt', /Gilded Weight/).ext.onHit.noReactions, 'Osric: Gilded Weight');
  const dv = parsed['dorian-homebrew.txt'];
  expect(act('dorian-homebrew.txt', /2 Blowpipe/) && act('dorian-homebrew.txt', /2 Molten Gather/).ext.onHit.slow === 10, 'Dorian: "any combination" multiattack gives a melee and a ranged routine, with the slow');
  expect(act('dorian-homebrew.txt', /Grasping Want/).targets === 2 && act('dorian-homebrew.txt', /Grasping Want/).ext.loseAction && act('dorian-homebrew.txt', /Grasping Want/).ext.pairWithin === 5, 'Dorian: Grasping Want costs two creatures their action');
  expect(act('dorian-homebrew.txt', /Molten Screen/).buff.ac === 2 && act('dorian-homebrew.txt', /Careful Distance/).ext.stepAway === 10, 'Dorian: Molten Screen (+2 AC) and Careful Distance (step 10 ft) reactions');
  expect(!dv._notes.some(n => /left out|nothing the simulator/.test(n)), 'Dorian: nothing left out');
  const hb = parsed['homebrewery-md.txt'], rd = parsed['adult-red-dragon-2014.txt'];
  expect(hb.ext.resist.includes('necrotic') && hb.ext.resist.includes('nonmagical slashing') && hb.ext.immune.includes('poison') && hb.ext.condImmune.includes('Poisoned'), 'resistances, immunities and condition immunities are read as lists');
  expect(rd.ext.immune.includes('fire') && act('adult-red-dragon-2014.txt', /Fire Breath/).ext.damageType === 'fire' && /piercing \+ fire \+ slashing/.test(act('adult-red-dragon-2014.txt', /Multiattack/).ext.damageType), 'damage types on attacks, breath weapons and mixed multiattacks');
  expect(parsed['wolf-2014.txt'].ext.packTactics && !act('wolf-2014.txt', /Pack Tactics/), 'wolf Pack Tactics is a trait, not an action');
  expect(os.actions.filter(a => a.actionSlot === 3).length === 3 && act('osric-homebrew.txt', /Ruinous/).ext.zone.difficult, 'Osric: lair actions and difficult terrain');
  const el = parsed['elparin-homebrew.txt'];
  expect(el.name === 'Elparin, the Attendant Athacus' && el.ext.noOpportunityAttacks, 'Elparin: name casing, no opportunity attacks');
  expect(act('elparin-homebrew.txt', /^Legislative Revision/).targets === 2 && act('elparin-homebrew.txt', /^Legislative Revision/).riderEffect.buff.ac === -3, 'Elparin: a named routine of two Statutory Editing strikes, each lowering AC by 3 on a failed save');
  expect(act('elparin-homebrew.txt', /Procedural Nullification/).ext.cancelAction && act('elparin-homebrew.txt', /Cite Precedent/).ext.onHit.noReactions && act('elparin-homebrew.txt', /Cite Precedent/).ext.saveAbility === 'int', 'Elparin: cancelling reaction; an ability check read as a save');
  expect(!el.actions.some(a => /Majd|Suspension/.test(a.name)) && !el._notes.some(n => /Suspension of/.test(n)), 'Elparin: triggered traits aren\'t auras; an action\'s bulleted options stay with it');
  {
    const kn = Parser.parse('Aldric the Bold\nMedium Humanoid (Human), Neutral\nAC 18\nHP 90 (12d8 + 36)\nSpeed 30 ft.\nCR 5 (XP 1,800; PB +3)\nActions\nLongsword. Melee Attack Roll: +7, reach 5 ft. Hit: 9 (1d8 + 5) Slashing damage.\nBonus Actions\nSecond Wind (2/Day). Aldric regains 10 (1d10 + 5) Hit Points.').monsters[0];
    const sw = kn && kn.actions.find(a => /Second Wind/.test(a.name));
    expect(sw && sw.target === 'self' && sw.type === 'heal', 'healing that names the creature ("Aldric regains…") heals itself');
  }
  {
    // a battle master-style foe: a shared die pool, Indomitable, save advantage, Action Surge, timed self-buff, Riposte, Brace, spellbreaking
    const bm = Parser.parse(['Duelist Captain', 'Medium Humanoid (Human), Neutral', 'AC 18', 'HP 120 (16d8 + 48)', 'Speed 30 ft.', 'CR 8 (XP 3,900; PB +3)',
      'Traits', 'Indomitable (2/Day). If the captain fails a saving throw, it can reroll it with a +10 bonus, and it must use the new roll.',
      'Steel Will. The captain has Advantage on saving throws to avoid or end the Stunned or Paralyzed condition.',
      'Superiority Dice (5/Day). The captain can expend one of these d8s to fuel a maneuver. It regains one when it rolls Initiative with none left.',
      'Actions', 'Multiattack. The captain makes two Longsword attacks.',
      'Longsword. Melee Attack Roll: +7, reach 5 ft. Hit: 9 (1d8 + 5) Slashing damage.',
      'Trip Attack (Superiority Die). Melee Attack Roll: +7, reach 5 ft. Hit: 13 (1d8 + 5 + 1d8) Slashing damage. The target must succeed on a DC 15 Strength saving throw or have the Prone condition.',
      'Action Surge (1/Day). The captain takes one additional action on this turn, and for the next minute its weapon attacks deal an extra 3 (1d6) damage.',
      'Bonus Actions', 'Battle Fury (1/Day). For 1 minute, the captain\'s Speed increases by 10 feet and its attacks deal an extra 4 (1d8) Slashing damage.',
      'Reactions', 'Riposte (Superiority Die). Trigger: A creature misses the captain with a melee attack roll. Response: The captain makes one melee attack against it, adding 4 (1d8) to the damage on a hit.',
      'Brace. Trigger: A creature moves into the captain\'s reach. Response: The captain makes one melee attack against it.',
      'Spellguard. Trigger: A creature casts a spell within 5 feet of the captain. Response: The captain makes one weapon attack against the spell; a damaging spell deals less damage, any other spell\'s DC drops by 2.'].join('\n')).monsters[0];
    const ba = re => bm.actions.find(a => re.test(a.name));
    expect(bm.ext.resources && bm.ext.resources['Superiority Dice'].uses === 5 && bm.ext.resources['Superiority Dice'].regainOnInit === 1, 'a shared die pool, refilled by one on Initiative');
    expect(bm.ext.indomitable && bm.ext.indomitable.uses === 2 && bm.ext.indomitable.bonus === 10 && bm.ext.saveAdvVs.join() === 'Stunned,Paralyzed', 'Indomitable and Advantage against named conditions');
    expect(ba(/with Trip Attack/) && ba(/with Trip Attack/).ext.resource === 'Superiority Dice' && ba(/^Riposte/).ext.riposte.bonus === '1d8' && ba(/^Riposte/).ext.resource, 'maneuvers spend from the pool, one swing of the routine at a time');
    {
      const g = Parser.parse('Vor\nMedium Humanoid, Neutral\nAC 15\nHP 60 (8d8 + 24)\nSpeed 30 ft.\nCR 4 (XP 1,100; PB +2)\nActions\nBlood Grasp (Recharge 5–6). Strength Saving Throw: DC 14, each enemy in a 20-foot Cube originating from Vor. Failure: 13 (3d8) Necrotic damage. Success: Half damage.').monsters[0].actions.find(a => /Grasp/.test(a.name));
      expect(g && g.ext.area.shape === 'emanation' && g.ext.area.square && g.ext.area.size === 10, 'a cube originating from the creature is a square around it');
    }
    expect(ba(/Action Surge/).ext.extraAction && ba(/Battle Fury/).buff.damage === '1d8' && ba(/Battle Fury/).ext.speedBonus === 10 && ba(/^Brace/).ext.brace && ba(/Spellguard/).ext.spellbreaker, 'Action Surge, a timed self-buff, Brace and a spell-blunting reaction');
    const mon = JSON.parse(JSON.stringify(bm)); mon.id = 'bm'; mon.mode = 'custom'; mon.actions.forEach((a, i) => { a.id = 'bm' + i; });
    const seen = {};
    for (let i = 0; i < 6; i++) for (const r of Tac.runDay({ players: fixture('worms-day.json').players, encounters: [{ monsters: [mon] }] }, { seed: 70 + i, record: true }))
      for (const e of r.events) for (const [k, re] of [['surge', /uses Action Surge/], ['riposte', /ripostes/], ['trip', /with Trip Attack/], ['indom', /uses Indomitable/]]) if (re.test(e.text)) seen[k] = 1;
    check(seen.surge && seen.riposte && seen.trip, `the duelist surges, ripostes and trips on the War Table (${Object.keys(seen).join(', ')})`);
  }
  // every parsed creature can fight in both simulators
  const party = fixture('worms-day.json').players;
  let tacErr = 0;
  for (const [f, m] of Object.entries(parsed)) {
    const mon = JSON.parse(JSON.stringify(m)); mon.id = f; mon.mode = 'custom';
    (mon.actions || []).forEach((a, i) => { a.id = f + i; });
    if (mon.ext.spellbook) mon.ext.spellbook.spells.forEach((s, i) => { s.id = f + 's' + i; });
    const day = { players: party, encounters: [{ monsters: [mon] }] };
    try { for (let i = 0; i < 5; i++) Tac.runDay(JSON.parse(JSON.stringify(day)), { seed: 7 + i }); } catch (e) { tacErr++; console.log('  War Table error on', f, e.message); }
  }
  check(tacErr === 0, `${tacErr} parsed creatures broke the War Table`);
  {
    const mon = JSON.parse(JSON.stringify(el)); mon.id = 'elp'; mon.mode = 'custom'; mon.actions.forEach((a, i) => { a.id = 'elp' + i; });
    let cancels = 0, elOA = 0;
    for (let i = 0; i < 4; i++) for (const r of Tac.runDay({ players: party, encounters: [{ monsters: [mon] }] }, { seed: 40 + i, record: true }))
      for (const e of r.events) { if (/is cancelled/.test(e.text)) cancels++; if (e.kind === 'oa' && e.uid && e.uid.indexOf('elp') >= 0) elOA++; }
    check(cancels > 0 && elOA === 0, `Elparin voids attacks aimed at him (${cancels}) and never takes opportunity attacks (${elOA})`);
  }
  {
    // Malenia: a long mythic/legendary 2014-style block; the same text on one line must give the same creature
    const M = parsed['malenia.txt'], F = parsed['malenia-flat.txt'];
    expect(M.AC === 22 && M.hp === 287 && M.cr === '25' && M.type === 'humanoid' && M.name === 'Malenia, Blade of Miquella', 'Malenia: name, type, AC 22, HP 287, CR 25');
    expect(M.ext.saves.dex === 16 && M.ext.saves.con === 15 && M.ext.saves.wis === 12, 'Malenia: saves');
    expect(['necrotic', 'poison'].every(x => M.ext.resist.includes(x)) && M.ext.resist.includes('nonmagical slashing') && ['Charmed', 'Exhaustion', 'Frightened', 'Poisoned'].every(x => M.ext.condImmune.includes(x)), 'Malenia: resistances and condition immunities');
    expect(M.ext.legendaryResistance === 3 && M.ext.legendaryActions === 3, 'Malenia: Legendary Resistance 3, 3 legendary actions');
    const mm = act('malenia.txt', /^Multiattack/), ls = act('malenia.txt', /^Longsword/);
    expect(mm && mm.targets === 3 && ls && ls.toHit === 16 && ls.ext.damageMix.some(d => d[0] === 'slashing' && d[1] === 12) && ls.ext.damageMix.some(d => d[0] === 'force' && d[1] === 7), 'Malenia: Multiattack x3, Longsword +16 (12 slashing + 7 force)');
    const wd = act('malenia.txt', /Waterfowl/);
    expect(wd && wd.freq.reset === 'recharge' && wd.toHit === 24 && wd.ext.saveAbility === 'dex' && wd.targets === 6 && wd.ext.area.size === 10 && wd.ext.areaCount === 3, 'Malenia: Waterfowl Dance (recharge, DC 24 Dex, areas, 10 ft)');
    expect(act('malenia.txt', /Parry/).actionSlot === 4, 'Malenia: Parry is a reaction');
    const leg = M.actions.filter(a => a.actionSlot === 2);
    expect(leg.some(a => a.name === 'Longsword') && leg.some(a => a.name === 'Scarlet Aeonia' && a.ext.legendaryCost === 3), 'Malenia: legendary Longsword and Scarlet Aeonia (cost 3)');
    expect(M.actions.filter(a => a.name === 'Scarlet Aeonia').length === 1, 'Malenia: Scarlet Aeonia once');
    expect(JSON.stringify(F) === JSON.stringify(M) || JSON.stringify(F.actions) === JSON.stringify(M.actions) && F.AC === 22 && F.hp === 287 && F.cr === '25' && F.name === M.name, 'Malenia: the one-line paste parses like the normal one');
    expect(JSON.stringify(F.actions) === JSON.stringify(M.actions) && JSON.stringify(F.ext) === JSON.stringify(M.ext), 'Malenia: flat paste gives identical actions and ext');
    // a one-line paste with spaces between the parts reads the same
    const spaced = Parser.parse(fs.readFileSync(path.join(dir, 'malenia.txt'), 'utf8').split('\n').join(' ')).monsters[0];
    expect(spaced && spaced.AC === 22 && JSON.stringify(spaced.actions) === JSON.stringify(M.actions), 'Malenia: one line with spaces reads the same');
    // mixed mangled pastes: some breaks kept, some lost with no space (labels stuck to the word before)
    const raw = fs.readFileSync(path.join(dir, 'malenia.txt'), 'utf8').replace(/\r/g, '');
    const same = (txt, what) => {
      const r = Parser.parse(txt).monsters;
      expect(r.length === 1 && r[0].AC === 22 && r[0].hp === 287 && r[0].cr === '25' && r[0].ext.legendaryResistance === 3 && r[0].ext.legendaryActions === 3 && r[0].actions.length === M.actions.length &&
        JSON.stringify(r[0].actions) === JSON.stringify(M.actions) && JSON.stringify(r[0].ext) === JSON.stringify(M.ext) && r[0].name === M.name && r[0].type === 'humanoid', `Malenia: ${what} reads like the normal one`);
    };
    same(fs.readFileSync(path.join(dir, 'malenia-mangled.txt'), 'utf8'), 'the browser-mangled paste (labels stuck, one 2,800-character line)');
    same(raw.split('\n').join(' '), 'U+2028 line separators');
    same(raw.split('\n').join(' '), 'U+2029 paragraph separators');
    same(raw.replace(/ /g, ' '), 'non-breaking spaces');
    same(raw.replace(/\n/g, '\n\n'), 'double newlines');
    same(raw.replace(/\n/g, '\r\n'), 'CRLF line breaks');
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      let x = seed * 7919; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
      const ls = raw.split('\n'); let o = ls[0];
      for (let i = 1; i < ls.length; i++) o += (rnd() < 0.4 && !/^(?:[A-Z ]{6,})$/.test(ls[i]) && !/^(?:[A-Z ]{6,})$/.test(ls[i - 1]) ? '' : '\n') + ls[i];
      same(o, `random lines joined with no space (seed ${seed})`);
    }
    // name and "Size type, alignment" on one line; a name that holds a size word stays a name
    const t1 = Parser.parse(raw.replace('MALENIA, BLADE OF MIQUELLA\nMedium', 'MALENIA, BLADE OF MIQUELLA Medium')).monsters[0];
    expect(t1.name === 'Malenia, Blade of Miquella' && t1.type === 'humanoid' && t1.ext.size === 'Medium', `title on one line: name "${t1.name}", type ${t1.type}`);
    const t2 = Parser.parse('Tiny Dragon Hatchling\nTiny dragon, unaligned\nArmor Class 14\nHit Points 10 (3d4 + 3)\nSpeed 30 ft.\nSTR 6 (-2) DEX 12 (+1) CON 12 (+1) INT 8 (-1) WIS 10 (+0) CHA 8 (-1)\nChallenge 1/4 (50 XP)\nActions\nBite. Melee Weapon Attack: +3 to hit, reach 5 ft., one target. Hit: 4 (1d4+2) piercing damage.').monsters[0];
    expect(t2.name === 'Tiny Dragon Hatchling' && t2.type === 'dragon', `a name with a size word stays whole: "${t2.name}" (${t2.type})`);
    const t3 = Parser.parse('Tiny Dragon Hatchling Tiny dragon, unaligned\nArmor Class 14\nHit Points 10 (3d4 + 3)\nSpeed 30 ft.\nChallenge 1/4 (50 XP)\nActions\nBite. Melee Weapon Attack: +3 to hit, reach 5 ft., one target. Hit: 4 (1d4+2) piercing damage.').monsters[0];
    expect(t3.name === 'Tiny Dragon Hatchling' && t3.type === 'dragon', `size word in the name, on one line with the type: "${t3.name}" (${t3.type})`);
    const t4 = Parser.parse('Bandit\nMedium or Small Humanoid, Neutral\nAC 12 Initiative +1 (11)\nHP 11 (2d8 + 2)\nSpeed 30 ft.\nCR 1/8 (XP 25)\nActions\nScimitar. Melee Attack Roll: +3, reach 5 ft. Hit: 4 (1d6 + 1) Slashing damage.').monsters[0];
    expect(t4.name === 'Bandit' && t4.type === 'humanoid', 'a "Medium or Small" meta line is not read as a name');
  }
  console.log(`  ${Object.keys(parsed).length} statblocks parsed`);
}
} // part parser
if (part('ai')) {

// the level-5 class roster: every build fights, uses what makes it that class, and the class rules hold
{
  section('Level-5 class roster');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS;', ctx);
  const CB = ctx.CB;
  check(CB.length === 16 && ctx.PP.length === 6 && new Set(ctx.PP.map(p => p.name)).size === 6, 'sixteen class builds (with the Eldritch Knight, Arcane Trickster and Beast Master) and a six-class default party');
  const bm = CB.find(c => c.id === 'c5-beast-master'), afc = CB.find(c => c.id === 'c5-artificer');
  check(bm && bm.class.type === 'ranger' && bm.ext.companion && bm.ext.companion.command === 'bonus' && bm.ext.companion.creature.hp === 30 && bm.ext.companion.creature.AC === 15,
    'the Beast Master brings its Primal Companion (Beast of the Land: 30 HP, AC 15 at level 5), commanded with a bonus action');
  check(afc && afc.actions.some(a => /Eldritch Cannon/.test(a.name) && a.actionSlot === 0 && a.ext.summon && a.ext.summon.creature.hp === 25 && a.ext.summon.creature.AC === 18 && a.ext.wtOnly) &&
    afc.actions.some(a => a.name === 'Force Ballista' && a.ext.wtSkip) && !afc.actions.some(a => a.ext && (a.ext.grantsBuff || a.ext.requiresBuff)),
    'the Artillerist makes its Eldritch Cannon as a creature with an action (25 HP, AC 18); the export keeps a Force Ballista stand-in the War Table skips');
  const fx = fixture('bandit-day.json');
  const seen = {}; let err = 0;
  for (const group of [CB.slice(0, 7), CB.slice(7)]) for (let i = 0; i < 12; i++) {
    let res;
    try { res = Tac.runDay({ players: JSON.parse(JSON.stringify(group)), encounters: JSON.parse(JSON.stringify(fx.encounters)) }, { seed: 300 + i * 13, record: true }); } catch (e) { err++; console.log('  ', e.message); continue; }
    for (const r of res) for (const e of r.events) {
      const t = e.text || '';
      if (/Luminous Arrow/.test(t)) seen.arrow = 1;
      if (/Force Ballista/.test(t)) seen.ballista = 1;
      if (/Rage/.test(t)) seen.rage = 1;
      if (/^Fighter →.*\b19 vs AC.*CRIT|^Fighter →.*CRIT/.test(t)) seen.fcrit = (seen.fcrit || 0) + 1;
    }
  }
  check(err === 0, `${err} roster fights threw`);
  check(seen.arrow && seen.ballista && seen.rage, 'Starry Form, Eldritch Cannon and Rage all get used');
  // Rage halves slashing; a Champion crits on a 19
  const barb = { buffs: [{ id: 'r', resist: ['slashing'] }], dmgMods: null };
  check(Tac.damageMultFor({ ext: { damageType: 'slashing' } }, barb) === 0.5 && Tac.damageMultFor({ ext: { damageType: 'fire' } }, barb) === 1, 'a raging barbarian resists slashing, not fire');
  check(CB.find(c => c.name === 'Fighter').ext.critRange === 19, 'the Champion crits on 19–20');
}

// what each side knows: black box and learning play without breaking rules, learning narrows in on the truth,
// and morale lets monsters leave the fight
{
  section('AI knowledge modes and morale');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS;', ctx);
  const hard = fixture('hard-day.json');
  let err = 0, acOk = 0, acN = 0, hpOk = 0, hpN = 0, fled = 0, actAfterFlee = 0;
  for (const mode of ['blind', 'learn']) for (let i = 0; i < 6; i++) {
    let res, sim;
    const day = { players: JSON.parse(JSON.stringify(ctx.PP)), encounters: JSON.parse(JSON.stringify(hard.encounters)) };
    try { res = Tac.runDay(day, { seed: 500 + i * 31, know: { party: mode, foes: mode }, morale: 'on', record: true, _keep: true }); } catch (e) { err++; console.log('  ', mode, e.stack.split('\n').slice(0, 3).join(' ')); continue; }
    for (const r of res) {
      const gone = new Set();
      for (const e of r.events) {
        if (e.kind === 'flee') { fled++; gone.add(e.uid); }
        else if (e.uid && gone.has(e.uid) && ['attack', 'save', 'aoe', 'move', 'heal'].includes(e.kind)) actAfterFlee++;
      }
    }
    if (mode === 'learn' && res._sim) {
      const S = res._sim;
      for (const [tplId, k] of S.mem.party) {
        const m = hard.encounters.flatMap(e => e.monsters).find(x => x.id === tplId); if (!m) continue;
        if (k.acLo > -Infinity || k.acHi < Infinity) { acN++; if (k.acLo <= m.AC && m.AC <= k.acHi) acOk++; }
        if (k.hpHi < Infinity) { hpN++; if (k.hpLo <= m.hp && m.hp <= k.hpHi) hpOk++; }
      }
    }
  }
  check(err === 0, `${err} black-box / learning days threw`);
  check(acN > 0 && acOk === acN, `learned AC ranges hold the real AC (${acOk}/${acN})`);
  check(hpN > 0 && hpOk === hpN, `learned hit point ranges hold the real hit points (${hpOk}/${hpN})`);
  check(fled > 0 && actAfterFlee === 0, `with morale on, monsters flee (${fled}) and don't act after leaving`);
  // the day's length (leftFor): open and learn know it, blind assumes one, "Fights the party expects today" overrides both
  const left = (mode, expectFights, fightNo, encountersLeft) => {
    const s = new Tac.Sim({ know: { party: mode }, expectFights });
    s.fightNo = fightNo; s.encountersLeft = encountersLeft;
    return s.leftFor({ team: 'party' });
  };
  check(left('learn', undefined, 0, 0) === 0 && left('learn', undefined, 1, 2) === 2 && left('learn', undefined, undefined, 4) === 4, 'learn knows the fights still to come (and the whole day in the morning)');
  check(left('learn', 3, 0, 0) === 2 && left('learn', 3, 2, 0) === 0 && left('learn', 3, 4, 0) === 0 && left('learn', 3, undefined, 1) === 3, 'expected fights override learn');
  check(left('blind', 1, 0, 3) === 0 && left('blind', 4, 1, 0) === 2 && left('open', 1, 0, 3) === 3, 'expected fights set blind; open always knows');
}

// the official SRD 5.2 monsters in the Library: every one parses with its real header and can fight
{
  section('Official SRD 5.2 monsters');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS; globalThis.A = SRD_ATTRIBUTION;', ctx);
  const party = fixture('worms-day.json').players;
  let bad = 0, err = 0, empty = 0;
  for (const s of ctx.M) {
    const r = Parser.parse(s.text), m = r.monsters[0];
    if (!m || m.name !== s.name || m.AC !== s.ac || m.hp !== s.hp || m.cr !== s.cr) { bad++; console.log('  header mismatch', s.name); continue; }
    if (!m.actions.some(a => a.type === 'atk' && a.actionSlot === 0)) { empty++; console.log('  no attack', s.name); }
    const mon = JSON.parse(JSON.stringify(m)); mon.id = s.id; mon.mode = 'custom';
    mon.actions.forEach((a, i) => { a.id = s.id + i; });
    if (mon.ext.spellbook) mon.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
    try { Tac.runDay({ players: party, encounters: [{ monsters: [mon] }] }, { seed: 3 }); } catch (e) { err++; console.log('  War Table error on', s.name, e.message); }
  }
  check(ctx.M.length >= 40 && bad === 0, `${ctx.M.length} official monsters read with their real name, AC, HP and CR (${bad} off)`);
  check(empty === 0 && err === 0, `every official monster has an attack and fights (${empty} without, ${err} errors)`);
  check(/System Reference Document 5\.2/.test(ctx.A) && /creativecommons\.org\/licenses\/by\/4\.0/.test(ctx.A), 'the SRD attribution statement ships with them');
  // "Melee or Ranged Attack Roll: +12, reach 5 ft. or range 120 ft." (a spell attack: one range, no long range) reaches 120 ft, and is a melee attack up close
  for (const [nm, atk] of [['Mage', 'Arcane Burst'], ['Lich', 'Eldritch Burst']]) {
    const m = Parser.parse(ctx.M.find(x => x.name === nm).text).monsters[0], a = m.actions.find(x => x.actionSlot === 0 && x.name.indexOf(atk) >= 0);
    check(a && a.ext.range === 120 && a.ext.anyRange === true, `${nm}: ${atk} reaches 120 ft and counts as melee up close (${a && a.ext.range} ft)`);
  }
  const spear = Parser.parse('Guard\nMedium Humanoid, Neutral\nAC 16\nHP 11 (2d8 + 2)\nSpeed 30 ft.\nCR 1/8\nActions\nSpear. Melee or Ranged Attack Roll: +3, reach 5 ft. or range 20/60 ft. Hit: 4 (1d6 + 1) Piercing damage.').monsters[0];
  const sa = spear && spear.actions.find(x => x.name === 'Spear');
  check(sa && sa.ext.range === 5 && !sa.ext.anyRange, `a thrown weapon (range 20/60) keeps its 5-ft reach (${sa && sa.ext.range})`);
}

section('Character sheets');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const SR = ctx.SheetReader, dir = path.join(__dirname, 'sheets');
  const got = {};
  for (const f of fs.readdirSync(dir).filter(f => /\.(txt|json)$/.test(f))) { try { got[f] = SR.read(fs.readFileSync(path.join(dir, f), 'utf8')).player; } catch (e) { console.log('  ', f, e.message); } }
  const p = got, sp = c => ((c && c.ext.spellbook && c.ext.spellbook.spells) || []).map(s => s.name);
  const wc = p['war-caster.txt'];
  check(wc && wc.ext.warCaster === true && sp(wc).includes('Spirit Guardians'), 'a "Feats: War Caster" line: ext.warCaster');
  check(Object.keys(p).filter(f => f !== 'war-caster.txt').every(f => !p[f].ext.warCaster), 'no other sample sheet has War Caster');
  {
    const SR2 = SR, fromDdb = JSON.parse(fs.readFileSync(path.join(dir, 'ddb.json'), 'utf8'));
    const d = fromDdb.data || fromDdb;
    d.feats = (d.feats || []).concat([{ definition: { name: 'War Caster' } }]);
    check(SR2.read(JSON.stringify(fromDdb)).player.ext.warCaster === true, 'a D&D Beyond feat named War Caster is read');
  }
  check(p['typed.txt'] && p['typed.txt'].AC === 18 && p['typed.txt'].hp === 58 && p['typed.txt'].class.level === 6 && p['typed.txt'].actions.some(a => /Longsword ×2/.test(a.name) && a.toHit === 7) && p['typed.txt'].actions.some(a => /Action Surge/.test(a.name)), 'a typed fighter sheet: AC, HP, level, Extra Attack, Action Surge');
  // the hybrids (step 3a): subclass in brackets, third-caster slots, always-prepared smite and mark, the Artillerist's cannon
  const ek = p['eldritch-knight.txt'], at = p['arcane-trickster.txt'], af = p['artificer.txt'], pdd = p['ddb.json'], rf = p['foundry.json'];
  check(ek && /Eldritch Knight/.test(ek.ext.build) && ek.ext.spellbook.slots.slice(0, 2).join() === '3,0' && ['Shocking Grasp', 'Shield', 'Magic Missile', 'Burning Hands'].every(n => sp(ek).includes(n)) && ek.actions.some(a => /Action Surge/.test(a.name)),
    'an Eldritch Knight: subclass from "Fighter (Eldritch Knight)", three 1st-level slots (its own table), its spells, Action Surge');
  check(at && /Arcane Trickster/.test(at.ext.build) && at.ext.spellbook.slots.slice(0, 2).join() === '3,0' && ['Mind Sliver', 'Shield', "Tasha's Hideous Laughter"].every(n => sp(at).includes(n)) && at.actions.some(a => /Uncanny Dodge/.test(a.name)),
    'an Arcane Trickster: three 1st-level slots, its spells, Uncanny Dodge');
  check(af && /Artillerist/.test(af.ext.build) && af.ext.spellbook.slots.slice(0, 2).join() === '4,2' && sp(af).includes('Shatter') && af.actions.some(a => /Eldritch Cannon/.test(a.name) && a.ext.summon && a.ext.summon.creature.actions[0].toHit === 7) && af.actions.some(a => a.name === 'Force Ballista' && a.ext.wtSkip),
    'an Artillerist: half-caster slots, Shatter (a name ending in r), the Eldritch Cannon as a creature (Force Ballista at +7) and the export\'s stand-in');
  const bms = p['beast-master.txt'], bsm = p['battle-smith.txt'];
  check(bms && bms.ext.companion && bms.ext.companion.name === 'Primal Companion' && bms.ext.companion.creature.hp === 30 && bms.ext.companion.creature.AC === 15 && bms.ext.companion.creature.actions[0].toHit === 5,
    'a Beast Master sheet: the Primal Companion (30 HP, AC 13 + Wis, Beast\'s Strike at the ranger\'s spell attack +5)');
  check(bsm && bsm.ext.companion && bsm.ext.companion.name === 'Steel Defender' && bsm.ext.companion.creature.hp === 30 && bsm.ext.companion.creature.actions.some(a => a.name === 'Repair' && a.freq.uses === 3),
    'a Battle Smith sheet: the Steel Defender (2 + Int + 5 × level HP) with its Repair');
  check(Object.keys(p).filter(f => !/beast-master|battle-smith/.test(f)).every(f => !p[f].ext.companion), 'no other sample sheet has a companion');
  check(pdd && pdd.ext.spellbook.spells.some(s => s.name === 'Divine Smite' && s.ext.smite) && pdd.actions.some(a => a.name === 'Lay on Hands' && a.ext.pool.dice === 25 && a.ext.pool.die === 1 && a.actionSlot === 1) && rf && sp(rf).includes("Hunter's Mark"),
    "a Paladin's Divine Smite is a rider (ext.smite) and Lay on Hands a 25-point bonus-action pool; a Ranger has Hunter's Mark");
  check(p['pdf.txt'] && p['pdf.txt'].name === 'Lyra Vane' && p['pdf.txt'].ext.spellbook.slots.slice(0, 3).join() === '4,3,2' && sp(p['pdf.txt']).includes('Fireball') && sp(p['pdf.txt']).includes('Misty Step'), 'fillable PDF fields: name, wizard slots and spells');
  const rl = p['russianllama.txt'];
  check(rl && rl.name === 'Baruba Ran' && rl.class.type === 'barbarian' && rl.class.level === 7 && rl.AC === 15 && rl.hp === 93 && rl.ext.speed === 40 && rl.ext.saves.str === 8 && rl.ext.saves.con === 6 && rl.ext.saves.int === -1 && rl.ext.resist.includes('cold') && rl.actions.some(a => /Greataxe/.test(a.name) && a.toHit === 8 && /1d12 \+ 5/.test(JSON.stringify(a))), 'a D&D Beyond PDF (form widgets, no AcroForm): name, level, AC, HP, speed, saves, greataxe');
  check(rl && rl.ext.hitDice && rl.ext.hitDice.die === 12 && rl.ext.hitDice.count === 7 && p['typed.txt'].ext.hitDice.die === 10 && p['typed.txt'].ext.hitDice.count === 6 && p['eldar-yollavien.txt'].ext.hitDice.die === 6,
    'sheets carry Hit Dice for the short rest: d12 x7 for the level 7 barbarian, d10 x6 for the typed fighter, d6 for the wizard');
  const notesOf = c => ((c && c._notes) || []).join('\n'), actOf = (c, re) => c && c.actions.find(a => re.test(a.name));
  check(rl && rl.ext.dexSaveAdvantage === true && rl.ext.initAdvantage === true && !rl.ext.brutalCritical && !rl.ext.relentlessRage && /Ancestral Guardian/.test(rl.ext.build)
    && actOf(rl, /^Rage/).freq.uses === 4 && actOf(rl, /^Stone's Endurance/).freq.uses === 3 && actOf(rl, /^Stone's Endurance/).actionSlot === 4 && actOf(rl, /^Stone's Endurance/).buff.damageReduction === '1d12 + 3',
    'PDF page 2 features: Danger Sense, Feral Instinct, Ancestral Guardian path, Rage uses from the sheet, Stone\'s Endurance as a reaction (no Brutal Critical or Relentless Rage at level 7)');
  check(/Used in fights: .*Danger Sense.*Feral Instinct/.test(notesOf(rl)) && /Used in fights: .*Ancestral Protectors.*Spirit Shield/.test(notesOf(rl)) && rl.ext.protectors && rl.ext.traits.some(t => t.name === 'Spirit Shield') && /Goliath species traits \(no fight rules\): .*Little Giant/.test(notesOf(rl)) && /Used in fights: .*Mountain Born/.test(notesOf(rl)) && rl.ext.resist.indexOf('cold') >= 0 && !/PHB|Little Giant •|As a bonus action/.test(notesOf(rl)),
    'PDF page 2 features the sim cannot use are name-only notes grouped by section');
  check(/Weapons in the pack[^\n]*: Javelin ×4\./.test(notesOf(rl)) && !rl.actions.some(a => /Javelin/.test(a.name)) && /Magic items[^\n]*Cloak of the Manta Ray, Potion of Water Breathing ×2/.test(notesOf(rl)) && /Other gear: Backpack;[^\n]*Rations \(1 day\) ×20;[^\n]*10 gp\./.test(notesOf(rl)) && !/Greataxe/.test(notesOf(rl)) && rl.AC === 15,
    'PDF page 2 inventory: pack javelins without a bonus stay notes, duplicates merge, one gear line with coins, AC stays as stated');
  {
    const nk = p['niko-roll20.txt'], eb = nk && (nk.ext.spellbook.spells || []).find(s => s.name === 'Eldritch Blast'), nn = (nk._notes || []).join(String.fromCharCode(10));
    check(eb && eb.ext.onHit.push === 10 && /Used in fights:.*Repelling Blast/.test(nn) && !/no fight rules\).*Repelling Blast/.test(nn), 'Niko: Repelling Blast pushes 10 ft on each Eldritch Blast hit');
  }
  const eld = p['eldar-yollavien.txt'], canon = n => { const c = SR.canonSpell(n); return c ? c.key : null; };
  check(eld && ['Misty Step', 'Mage Armor', 'Shocking Grasp', 'Shield', 'Silvery Barbs', 'Counterspell', 'Invisibility'].every(n => sp(eld).includes(n)),     // Invisibility is a spell since Phase 10
    'Eldar (Roll20-style 2024 PDF): spell rows cut short with "…" or carrying a lineage label ("Misty Step (high el…", "Mage Armour (ma…") import as Misty Step and Mage Armor');
  const cns = actOf({ actions: (eld.ext.spellbook.spells) }, /^Counterspell$/);
  check(cns && cns.actionSlot === 4 && cns.level === 3 && cns.ext.counterspell && cns.ext.wtOnly, 'Counterspell imports as a reaction-slot spell (never a turn option), War Table only');
  {
    const sb = eld.ext.spellbook, spn = n => sb.spells.find(x => x.name === n), gf = spn('Green-Flame Blade'), cb = spn("Tasha's Caustic Brew"), co = spn('Chromatic Orb');
    check(gf && cb && co && gf.dpr === '1d8 + 4 + 1d8' && gf.toHit === 7 && gf.ext.onHit.splash.dmg === '1d8 + 4' && cb.ext.area.shape === 'line' && cb.ext.dot.dice === '2d4' && cb.toHit === 15 && co.dpr === '3d8',
      "Eldar: Green-Flame Blade (weapon + a die of fire at 5, fire leaps for a die + Int), Tasha's Caustic Brew and Chromatic Orb import with their rules");
    check(canon("Tasha’s Caustic Brew") === "tasha's caustic brew" && canon("Tasha’s Caustic Br…") === "tasha's caustic brew" && canon('Green-Flame Blad…') === 'green-flame blade' && canon('Detect Magic (hig…') === null,
      'a curly apostrophe or a name cut short matches the spell data; a spell it has no rules for still does not');
    check(!eld.actions.some(a => /Initiate\)|Chromatic Orb|Green-Flame|Shocking/.test(a.name)), "a spell's row in the weapons table or a wrapped label is not a weapon attack");
    const bs = actOf(eld, /^Bladesong$/);
    check(bs && bs.freq.uses === 4 && bs.buff.ac === 4 && bs.ext.speedBonus === 10 && bs.ext.concBonus === 4 && bs.ext.endsOnIncap && sb.recovery.levels === 3 && sb.recovery.maxSlot === 5 && sb.recovery.restores.join() === bs.id
      && actOf(eld, /^Rapier/).toHit === 7 && actOf(eld, /^Rapier/).dpr === '1d8 + 4',
      'Eldar (Bladesinger 5): Bladesong (Int-mod uses, +4 AC, +10 ft, concentration bonus), Arcane Recovery restores 3 levels and one Bladesong use, Bladework puts Int on the rapier');
  }
  {
    // Pre-fight buffs on (the default): Eldar, who wears no armor, casts Mage Armor on himself before fight 1 (AC 13 -> 16), whatever the morning budget
    let cast = 0;
    for (let i = 0; i < 6; i++) {
      const r0 = Tac.runDay({ players: JSON.parse(JSON.stringify([eld])), encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 59, AC: 11, saveBonus: 0, count: 2, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 1 + i, record: true })[0];
      if (r0.events.some(e => /Eldar Yollavien cast Mage Armor this morning: Eldar Yollavien AC 16/.test(e.text || ''))) cast++;
    }
    check(eld.AC === 13 && eld.ext.unarmored === true && cast === 6, `Eldar casts Mage Armor before fight 1 and his AC goes 13 -> 16 (${cast}/6 days)`);
  }
  {
    const row = nm => { const r = SR.read(fs.readFileSync(path.join(dir, 'eldar-yollavien.txt'), 'utf8').replace('2 Misty Step (high el…', nm)).player; return actOf({ actions: r.ext.spellbook.spells }, /^Misty Step$/); };
    const ms = row('2 Misty Step High Elf Lineage');
    check(ms && ms.ext.source === 'High Elf Lineage' && ms.ext.teleport === 30, 'a spell name that carries its source ("Misty Step High Elf Lineage") imports by its longest known name, source kept in ext.source');
    check(row('2 Misty Step') && !row('2 Misty Step').ext.source, 'an exact spell name gets no source');
  }
  const b11 = p['barbarian11.txt'];
  check(b11 && b11.ext.brutalCritical === 1 && b11.ext.relentlessRage.hp === 22 && /Berserker/.test(b11.ext.build) && /Healing potions[^\n]*Potion of Healing ×2/.test(notesOf(b11)) && /Armor and shields[^\n]*Breastplate, Shield/.test(notesOf(b11)) && b11.AC === 15 && b11.actions.some(a => a.name === 'Potion of Healing'),
    'a level-11 barbarian sheet: Brutal Critical, Relentless Rage, healing potions as a bonus-action heal (still listed in the notes), armor as notes only');
  {
    // Relentless Rage: a raging barbarian dropped to 0 sometimes stays up on 2 × level HP; one at level 7 never does
    const run = c => { let n = 0; for (let i = 0; i < 40; i++) for (const r of Tac.runDay({ players: [Object.assign(JSON.parse(JSON.stringify(c)), { hp: 12 })], encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 200, AC: 11, saveBonus: 0, count: 2, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 8, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 100 + i, record: true })) n += r.events.filter(e => /Relentless Rage keeps it up/.test(e.text || '')).length; return n; };
    const k = run(b11), k7 = run(rl);
    check(k > 0 && k7 === 0, `Relentless Rage keeps a raging barbarian up sometimes (${k} times at level 11, ${k7} at level 7)`);
  }
  check(p['ddbcopy.txt'] &&p['ddbcopy.txt'].ext.sneakAttack.dice === '2d6' && p['ddbcopy.txt'].ext.spellbook.slotReset === 'sr' && /\+ 3/.test(p['ddbcopy.txt'].ext.spellbook.spells[0].dpr), 'a pasted rogue/warlock: sneak attack, pact slots, Agonizing Blast');
  {
    // page layout: a value printed above its caption, a title with its value under it, a bonus left of its label
    const it = (str, x, y, w, h) => ({ str, x, y, w, h });
    const page = [it('NIKO ARIS', 36, 759, 49, 10), it('NAME', 36, 744, 20, 7), it('Wayfarer', 27, 732, 32, 8), it('BACKGROUND', 27, 720, 48, 7),
      it('SPEED', 300, 700, 28, 8), it('30 ft.', 300, 688, 22, 8), it('STRENGTH', 46, 559, 44, 8), it('-1', 45, 523, 13, 16), it('MODIFIER', 35, 501, 32, 7),
      it('8', 80, 520, 9, 13), it('SCORE', 73, 504, 23, 7), it('Saving Throw', 44, 482, 48, 8), it('-1', 33, 483, 6, 8), it('Dagger Melee', 253, 563, 42, 7), it('+', 331, 563, 3, 7), it('5', 334, 563, 4, 7)];
    const lt = ctx.SheetReader.layoutText([page]);
    check(lt.slice(0, 4).join('|') === 'Name: NIKO ARIS|Background: Wayfarer|Speed: 30 ft.|Strength Modifier: -1' && lt.includes('Strength Score: 8') && lt.includes('Strength Saving Throw: -1') && lt.includes('Dagger Melee  +5'),
      'PDF page layout pairs a value above its caption, a title with the value under it and a bonus beside its label, and joins "+" and "5" into "+5"');
  }
  const nk = p['niko-roll20.txt'], tc = p['tacitus-roll20.txt'];
  check(nk && nk.ext.spellbook.spells.some(s => s.name === 'Revivify' && s.level === 3 && s.ext.revivify && s.ext.wtOnly), 'Niko: Revivify from the sheet, War Table only');
  check(nk && nk.name === 'Niko Aris' && nk.class.type === 'warlock' && nk.class.level === 5 && nk.AC === 13 && nk.hp === 38 && nk.ext.speed === 30 && nk.ext.saves.wis === 4 && nk.ext.saves.cha === 7 && nk.ext.saves.int === 0
    && nk.ext.resist.join() === 'necrotic,radiant' && nk.ext.luck === 3 && !nk.ext.unarmored && /Pact of the Celestial/.test(nk.ext.build) && !/No score found|No hit points|No AC/.test(notesOf(nk)),
    'a Roll20 2024 sheet (Niko, warlock 5): name, level, AC, HP, speed, saves, resistances, Lucky; nothing guessed');
  check(nk && nk.ext.spellbook.slots.join() === '0,0,2,0,0,0,0,0,0' && nk.ext.spellbook.slotReset === 'sr' && ['Eldritch Blast', 'Hex', 'Misty Step', 'Silvery Barbs', 'Mind Spike', 'Armor of Agathys'].every(n => sp(nk).includes(n)) && !sp(nk).includes('Witch Bolt') && !sp(nk).includes('Shield')
    && nk.ext.spellbook.spells.find(s => s.name === 'Eldritch Blast').dpr === '1d10 + 4' && nk.ext.spellbook.spells.find(s => s.name === 'Eldritch Blast').targets === 2 && nk.ext.spellbook.spells.find(s => s.name === 'Mind Spike').toHit === 15,
    'Niko: two pact slots of level 3 that come back on a short rest, spells from the spell table only, two Agonizing Eldritch Blast beams');
  check(nk && actOf(nk, /^Healing Light/).ext.pool.dice === 6 && actOf(nk, /^Healing Light/).ext.pool.maxPer === 4 && actOf(nk, /^Healing Hands/).amount === '3d4' && actOf(nk, /^Celestial Revelation/).buff.damage === '3' && actOf(nk, /^Dagger Melee/).toHit === 5
    && /Class features \(no fight rules\): [^\n]*Magical Cunning/.test(notesOf(nk)) && /Armor and shields[^\n]*Leather Armor/.test(notesOf(nk)) && /Other gear: [^\n]*Rations ×50/.test(notesOf(nk)) && /70 gp/.test(notesOf(nk)),
    'Niko: Healing Light as a pool of 6 d6 (4 per use), Healing Hands, Celestial Revelation, daggers; invocations, armor, gear and coins as notes');
  check(tc && tc.name === 'Tacitus Sicarius' && tc.class.type === 'rogue' && tc.class.level === 5 && tc.AC === 15 && tc.hp === 38 && tc.ext.speed === 35 && tc.ext.initBonus === 7 && tc.ext.saves.dex === 7 && tc.ext.saves.int === 3 && !tc.ext.unarmored && /Assassin/.test(tc.ext.build)
    && tc.ext.sneakAttack.dice === '3d6' && tc.ext.sneakAttack.assassinate === 5 && tc.ext.assassinate === true && tc.ext.initAdvantage === true && tc.ext.steadyAim === true && tc.ext.elvenAccuracy === true && tc.ext.bonusDisengage === true,
    'a Roll20 2024 sheet (Tacitus, rogue 5): name, level, AC, HP, speed, initiative, saves, Sneak Attack, Assassinate, Steady Aim, Elven Accuracy');
  check(tc && actOf(tc, /^Rapier/).toHit === 7 && actOf(tc, /^Rapier/).ext.onHit.vex === true && actOf(tc, /^Shortbow/).ext.range === 80 && actOf(tc, /^Dagger \(Thrown\)/).ext.range === 20 && actOf(tc, /^Pressurized Flame Squirter/).ext.range === 30 && actOf(tc, /^Pressurized Flame Squirter/).toHit === 7
    && actOf(tc, /^Cunning Action: Hide/) && actOf(tc, /^Uncanny Dodge/) && actOf(tc, /^Assassinate/) && /Used in fights: [^\n]*Steady Aim/.test(notesOf(tc)) && /Armor and shields[^\n]*Leather Armor/.test(notesOf(tc)) && /Not in its spell list[^\n]*Longstrider/.test(notesOf(tc)),
    'Tacitus: Rapier +7 with Vex, bow and thrown ranges, the Squirter as a 30-ft ranged weapon, Cunning Action, Uncanny Dodge; unmodeled spells and gear as notes');
  check(p['ddb.json'] && p['ddb.json'].AC === 18 && p['ddb.json'].hp === 46 && p['ddb.json'].ext.saves.cha === 6 && p['ddb.json'].ext.spellbook.slots.slice(0, 2).join() === '4,2' && !sp(p['ddb.json']).includes('Command'), 'a D&D Beyond JSON paladin: AC from armor, HP, saves, prepared spells only');
  check(p['foundry.json'] && p['foundry.json'].AC === 15 && p['foundry.json'].actions.some(a => /Longbow/.test(a.name) && a.ext.range === 150 && !a.ext.wtOnly), 'a Foundry VTT ranger: AC and the bow as the main attack');
  const kr = p['kraax-ddb.json'], ka = n => kr && kr.actions.find(a => n.test(a.name));
  check(kr && kr.AC === 16 && kr.hp === 30 && kr.ext.speed === 40 && kr.ext.initBonus === 6 && kr.ext.size === 'Small' && kr.ext.resources['Focus Points'].uses === 4 && ka(/^Flurry/).ext.resource === 'Focus Points' && ka(/^Elemental Strikes/).ext.range === 15, 'Kraax from D&D Beyond: Alert, unarmored movement, Focus Points spent by Flurry, Elemental Strikes');
  {
    let flurries = 0, maxSpent = 0;
    for (let i = 0; i < 6; i++) for (const r of Tac.runDay({ players: [JSON.parse(JSON.stringify(kr))], encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 90, AC: 11, saveBonus: 0, count: 1, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d8 + 2', toHit: 4, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 21 + i, record: true })) {
      let n = 0; for (const e of r.events) if (/Kraax.*(Flurry|Patient Defense|Elemental Attunement)/.test(e.text || '') && /^Kraax/.test(e.text || '') && !/→.*Flurry/.test('')) n++;
      flurries += n; maxSpent = Math.max(maxSpent, n);
    }
    // the pool is 4 points; a Flurry is two attack lines for one point and Elemental Attunement three lines for one (4 Flurries = 8 lines, Attunement and 3 Flurries = 9)
    check(flurries > 0 && maxSpent <= 9, `Focus Points get spent and run out (${flurries} lines, at most ${maxSpent} in a fight)`);
  }
  {
    // inventory healing potions: a limited-use bonus-action heal per kind, quantity from the inventory; sheets without potions get none
    const pot = c => c.actions.filter(a => a.ext && a.ext.potion);
    const bb = p['barbarian11.txt'], po = pot(bb)[0];
    check(pot(bb).length === 1 && po.name === 'Potion of Healing' && po.actionSlot === 1 && po.type === 'heal' && po.amount === '2d4 + 2' && po.ext.range === 5 && po.ext.resource === 'Potion of Healing' && bb.ext.resources['Potion of Healing'].uses === 2
      && pot(p['eldar-yollavien.txt'])[0].amount === '2d4 + 2' && p['eldar-yollavien.txt'].ext.resources['Potion of Healing'].uses === 1 && !pot(p['tacitus-roll20.txt']).length && !(p['tacitus-roll20.txt'].ext.resources && p['tacitus-roll20.txt'].ext.resources['Potion of Healing']),
      'inventory Healing potions become a pool (uses = quantity) and a bonus-action heal within 5 ft; a sheet without potions gets neither');
    let drunk = 0, fed = 0, over = 0;
    for (let i = 0; i < 24; i++) for (const r of Tac.runDay({ players: JSON.parse(JSON.stringify([bb, p['eldar-yollavien.txt']])), encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 130, AC: 11, saveBonus: 0, count: 8, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 1 + i, record: true })) {
      const by = {};
      for (const e of r.events) { const m = /^(.+?) → (.+?): Potion of Healing, \+\d+ HP/.exec(e.text || ''); if (m) { by[m[1]] = (by[m[1]] || 0) + 1; if (m[1] === m[2]) drunk++; else fed++; } }
      for (const k in by) if (by[k] > (/Eldar/.test(k) ? 1 : 2)) over++;
    }
    check(drunk > 0 && fed > 0 && over === 0, `potions are drunk and fed to a neighbour, never more than the inventory holds (${drunk} drunk, ${fed} fed, ${over} over)`);
  }
  // magic items (docs/ai-v2.md "Magic items"): two typed sheets, a D&D Beyond and a Foundry one with items added
  {
    const wz = p['items-wizard.txt'], ft = p['items-fighter.txt'], act = (c, re) => c.actions.find(a => re.test(a.name));
    check(wz && wz.AC === 12 && wz.ext.saves.int === 7 && wz.ext.saves.wis === 4 && wz.ext.saves.dex === 3 && wz.ext.saves.str === 0,
      'Cloak of Protection: +1 to the saves the sheet does not state, nothing on stated saves or a stated AC');
    check(wz && wz.ext.spellbook.spells.find(s => s.name === 'Fire Bolt').toHit === 8 && wz.ext.spellbook.spells.find(s => s.name === 'Fireball').toHit === 15,
      'Wand of the War Mage +1: spell attacks +1, the save DC unchanged');
    const sf = act(wz, /^Fireball \(Staff of Fire\)/), bh = act(wz, /^Burning Hands \(Staff of Fire\)/);
    check(sf && bh && sf.ext.resourceCost === 3 && !bh.ext.resourceCost && sf.ext.resource === 'Staff of Fire' && wz.ext.resources['Staff of Fire'].uses === 10 && sf.toHit === 15 && sf.ext.innateSpell && wz.ext.resist.includes('fire'),
      'Staff of Fire: 10 charges, Fireball 3 and Burning Hands 1 at the wielder\'s DC, a spell (Counterspell sees it), fire resistance');
    const sc = act(wz, /^Lightning Bolt \(Spell Scroll/);
    check(sc && sc.toHit === 15 && wz.ext.resources['Spell Scroll (Lightning Bolt)'].uses === 1 && act(wz, /^Potion of Fire Resistance$/).ext.resist[0] === 'fire' && act(wz, /^Potion of Heroism$/).buff.toHit === '1d4' && act(wz, /^Potion of Heroism$/).actionSlot === 1,
      'a Spell Scroll at its own DC (level 3: 15), potions of resistance and heroism as bonus-action self-buffs');
    check(wz && !act(wz, /Wand of Web|Good Luck/) && wz._notes.some(n => /do not work: Stone of Good Luck \(a fourth attuned item\), Wand of Web \(a fourth attuned item\)/.test(n)) && wz.ext.resources['Potion of Healing'].uses === 2,
      'attunement: three items, the marked ones first; the fourth and fifth are left out with a note; "2 Potion of Healing" on a Magic items line');
    const fl = act(ft, /^Flame Tongue Longsword ×2/), su = act(ft, /^Action Surge/), mm = act(ft, /Wand of Magic Missiles/);
    check(fl && /1d8 \+ 4 \+ 2d6/.test(fl.dpr) && fl.ext.damageType === 'slashing + fire' && fl.ext.damageMix[1][0] === 'fire' && fl.ext.magical && /2d6/.test(su.dpr),
      'Flame Tongue on the attack list: +2d6 fire as a damage mix, magical, Action Surge too');
    check(ft && ft.AC === 17 && ft.ext.saves.str === 8 && ft.ext.immune.includes('poison') && ft.ext.resist.join() === 'cold' && mm && mm.toHit === 99 && ft.ext.resources['Wand of Magic Missiles'].uses === 7 && !act(ft, /Spell Scroll/) && ft._notes.some(n => /only a spellcaster can read it/.test(n)),
      'a fighter: Ring of Protection (stated AC kept, computed saves +1), Ring of Resistance (Cold) but no stray resistance from the item line, the Periapt, a wand anyone can use, a scroll it cannot read');
    const d0 = JSON.parse(fs.readFileSync(path.join(dir, 'ddb.json'), 'utf8')), dd = d0.data || d0;
    dd.inventory.push({ equipped: true, isAttuned: true, quantity: 1, definition: { name: 'Cloak of Protection', canAttune: true, magic: true } },
      { equipped: false, isAttuned: true, quantity: 1, definition: { name: 'Ring of Protection', canAttune: true, magic: true } },
      { equipped: true, isAttuned: false, quantity: 1, definition: { name: 'Wand of Fireballs', canAttune: true, magic: true } },
      { equipped: false, quantity: 3, definition: { name: 'Potion of Invulnerability', magic: true } });
    const pd2 = SR.read(JSON.stringify(d0)).player;
    check(pd2.AC === pdd.AC && pd2.ext.saves.wis === pdd.ext.saves.wis + 1 && !pd2.actions.some(a => /Fireball/.test(a.name)) && pd2.ext.resources['Potion of Invulnerability'].uses === 3 && pd2.actions.some(a => /^Longsword, \+1/.test(a.name) && a.ext.magical) && pd2._notes.some(n => /Ring of Protection \(not equipped\).*Wand of Fireballs \(not attuned\)|Wand of Fireballs \(not attuned\).*Ring of Protection \(not equipped\)/.test(n)),
      'D&D Beyond: its AC holds the cloak already, saves +1; an unequipped ring and an unattuned wand do nothing; the +1 longsword is magical');
    const f0 = JSON.parse(fs.readFileSync(path.join(dir, 'foundry.json'), 'utf8'));
    f0.items.push({ type: 'equipment', name: 'Ring of Protection', system: { equipped: true, attunement: 'required', attuned: true } }, { type: 'consumable', name: 'Spell Scroll (Web)', system: { quantity: 2 } });
    const pf2 = SR.read(JSON.stringify(f0)).player, web = act(pf2, /^Web \(Spell Scroll/);
    check(pf2.AC === rf.AC + 1 && web && web.ext.itemSpell && web.ext.itemSpell.conc && web.saveDC === 13 && pf2.ext.resources['Spell Scroll (Web)'].uses === 2,
      'Foundry: Ring of Protection +1 AC (dnd5e keeps it in an effect), a scroll of Web: two uses, DC 13, concentration');
    // the engine: a Web cast from a scroll is held with concentration and ends with it
    const sim = new Tac.Sim({ width: 12, height: 6, seed: 5 });
    const u = Tac.expandTeam([JSON.parse(JSON.stringify(pf2))], 'party', true)[0];
    u.uses.set('res:Spell Scroll (Web)', 2);
    const wa = u.actions.find(a => /^Web \(Spell Scroll/.test(a.name)), wpn = u.actions.find(a => a.type === 'atk' && !a._spell && !(a.ext && a.ext.innateSpell));
    sim.spend(u, wa);
    const held = u.concentrating === wa.id && u.uses.get('res:Spell Scroll (Web)') === 1 && sim.usable(u, wa);
    u.concentrating = null; if (wpn) sim.spend(u, wpn);
    check(held && wpn && !u.concentrating, 'an item spell with concentration: spend takes a use and starts concentration; a weapon attack starts none');
    // the AI's worth of a typed resistance: the share of the foes' damage of that type (open: their attacks; blind: what they were seen dealing)
    const mk = (id, ty) => ({ id, name: id, mode: 'custom', hp: 20, AC: 12, saveBonus: 0, actions: [{ id: id + '1', name: 'Hit', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with least HP', ext: { range: 5, damageType: ty } }] });
    const ks = new Tac.Sim({ width: 12, height: 6, seed: 5 }), [kp] = Tac.expandTeam([mk('kp', 'slashing')], 'party', true), [kf] = Tac.expandTeam([mk('kf', 'fire')], 'foes', false), [ko] = Tac.expandTeam([mk('ko', 'bludgeoning')], 'foes', false);
    ks.units = [kp, kf, ko];
    const open3 = [ks.kTypeShare(kp, [kf], ['fire']), ks.kTypeShare(kp, [ko], ['fire']), ks.kTypeShare(kp, [kf, ko], ['fire'])];
    ks.know = { party: 'blind', foes: 'open' };
    const before = ks.kTypeShare(kp, [kf], ['fire']); ks.seeDealt(kf, { a: kf.actions[0] }, 7); const after = ks.kTypeShare(kp, [kf], ['fire']);
    check(open3.join() === '1,0,0.5' && before === Tac.AI_BASE.w.resistUnknown && after === 1, `kTypeShare: open reads the attacks (${open3.join()}), blind the prior (${before}) until fire is seen dealt (${after})`);
  }
  let err = 0;
  const party = Object.values(got);
  for (let i = 0; i < 4; i++) try { Tac.runDay({ players: JSON.parse(JSON.stringify(party)), encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 68, AC: 11, saveBonus: 0, count: 2, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 11 + i }); } catch (e) { err++; console.log('  ', e.message); }
  check(err === 0, `characters read from sheets fight on the War Table (${err} errors)`);
}

} // part ai
if (part('ai2')) {
// The AI (docs/ai-v2.md): the martial features, pacing, profiles and knowledge modes; then the casters. The rule checks (walls, the dead,
// hiding, odds) run above as the per-fixture sections, and again below for caster-heavy days.
{
  section('AI v2 (non-casters)');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') +
    ';globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const pc = n => cp(ctx.CB.find(c => c.name === n));
  const srd = (name, count) => {
    const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]);
    m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; });
    if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
    return m;
  };
  const martials = () => ['Barbarian', 'Fighter', 'Monk', 'Rogue'].map(pc);
  const hard = fixture('hard-day.json');
  let err = 0;
  const run = (day, opts) => { try { return Tac.runDay(day, opts); } catch (e) { err++; console.log('  ', e.stack.split('\n').slice(0, 3).join(' ')); return []; } };

  // one fight on v2: the default party, its Paladin too (step 3a)
  const mixed = run({ players: cp(ctx.PP), encounters: cp(hard.encounters) }, { seed: 77, record: true, _keep: true });
  const S = mixed._sim, by = n => S && S.units.find(u => u.name === n);
  check(S && ['Fighter', 'Rogue', 'Wizard', 'Cleric', 'Bard', 'Paladin'].every(n => by(n).v2P), 'the AI drives the Fighter, Rogue, the full casters and the Paladin, a half caster');
  check(mixed.some(r => r.events.some(e => e.kind === 'attack' && /^Fighter →/.test(e.text))) && mixed.some(r => r.events.some(e => /^Wizard → .*(Fire Bolt|Magic Missile|Fireball|Ray of Frost|Scorching|Lightning|Burning|Shocking)/.test(e.text))), 'both act in the same fights');

  // the martial roster: Rage, Reckless each turn, Action Surge, Stunning Strike / Flurry, Sneak Attack, Second Wind
  const seen = {};
  for (let i = 0; i < 10; i++) for (const r of run({ players: martials(), encounters: cp(fixture('bandit-day.json').encounters) }, { seed: 300 + i * 13, record: true })) {
    let reckless = 0;
    for (const e of r.events) {
      const t = e.text || '';
      if (/^Barbarian: Rage$/.test(t)) seen.rage = 1;
      if (/^Barbarian: Reckless Attack$/.test(t)) reckless++;
      if (/^Fighter → .*Action Surge/.test(t)) seen.surge = 1;
      if (/^Monk → .*(Stunning Strike|Flurry of Blows)/.test(t)) seen.monk = 1;
      if (/^Rogue → .*Sneak Attack/.test(t)) seen.sneak = 1;
    }
    if (reckless > 1) seen.recklessTurns = 1;     // applied turn by turn, not once for the fight
  }
  check(seen.rage && seen.surge && seen.monk && seen.sneak && seen.recklessTurns, `v2 uses Rage, Reckless Attack turn by turn, Action Surge, the Monk's features and Sneak Attack (${Object.keys(seen).join(', ')})`);

  // pacing: three easy fights then a hard one; the Barbarian still has a Rage for the boss
  let boss = 0, bossDays = 0;
  for (let i = 0; i < 8; i++) {
    const res = run({ players: martials(), encounters: [0, 1, 2].map(() => ({ monsters: [srd('Goblin Warrior', 3)] })).concat([{ monsters: [srd('Troll'), srd('Ogre')] }]) }, { seed: 900 + i * 7919, record: true });
    // only days on which the Barbarian got to act in the boss fight count (the Troll sometimes drops it before its first turn)
    if (res.length === 4 && res[3].events.some(e => /^Barbarian →/.test(e.text))) { bossDays++; if (res[3].events.some(e => /^Barbarian: Rage$/.test(e.text))) boss++; }
  }
  check(bossDays > 0 && boss === bossDays, `v2 paces Rage over the day: raged at the boss on ${boss} of ${bossDays} days`);

  // a Goliath's Stone's Endurance (3 a day) waits for a hit worth it
  const goliath = pc('Fighter');
  goliath.actions.push({ id: 'g-stone', name: "Stone's Endurance", actionSlot: 4, freq: { reset: 'lr', uses: 3 }, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageReduction: '1d12 + 3' } });
  let small = 0, uses = 0;
  for (let i = 0; i < 6; i++) for (const r of run({ players: [cp(goliath), pc('Rogue')], encounters: [{ monsters: [srd('Goblin Warrior', 10)] }, { monsters: [srd('Ogre', 3)] }] }, { seed: 50 + i * 7919, record: true }))
    { const st = {}; for (const e of r.events) { const m = e.kind === 'react' && /Stone's Endurance \((\d+) →/.exec(e.text); if (m) { uses++; if (+m[1] < 7 && !(st[e.uid] && st[e.uid].hp <= +m[1])) small++; } for (const k in e.state || {}) st[k] = e.state[k]; } }
  check(uses > 0 && small === 0, `Stone's Endurance is kept for real hits: a big one or one that would drop it (${uses} uses, ${small} on hits under 7 that would not)`);

  // no Dodge-crawling toward archers: the Monk dashes in instead
  let crawl = 0;
  for (let i = 0; i < 6; i++) for (const r of run({ players: [pc('Monk'), pc('Rogue')], encounters: [{ monsters: [srd('Goblin Warrior', 6)] }] }, { seed: 60 + i * 7919, record: true, layouts: { 0: { gapFt: 60 } } }))
    crawl += r.events.filter(e => e.kind === 'buff' && /^Monk .*Dodg/.test(e.text)).length;
  check(crawl <= 1, `the Monk closes on archers without Dodge-crawling (${crawl} Dodge turns)`);

  // profiles: plain data, merged over a preset; ext.aiProfile opts a monster in and Reckless 'always' holds
  check(['balanced', 'aggressive', 'cautious', 'protector', 'assassin', 'berserker', 'skirmisher'].every(k => Tac.AI_PROFILES[k]) &&
    JSON.stringify(JSON.parse(JSON.stringify(Tac.AI_PROFILES))) === JSON.stringify(Tac.AI_PROFILES), 'seven presets, all plain serializable data');
  const mp = Tac.aiProfile({ base: 'cautious', w: { risk: 2 } });
  check(mp.w.risk === 2 && mp.w.oa === Tac.AI_PROFILES.cautious.w.oa && Tac.AI_PROFILES.cautious.w.risk !== 2 && Tac.aiProfile('nonsense') === Tac.AI_PROFILES.balanced, 'a profile override merges over its preset without changing it');
  const ogre = srd('Ogre');
  const prof = run({ players: martials(), encounters: [{ monsters: [Object.assign(cp(ogre), { ext: Object.assign({}, ogre.ext, { aiProfile: 'berserker' }) }), cp(ogre)] }] }, { seed: 5, _keep: true });
  const ogres = prof._sim ? prof._sim.units.filter(u => u.team === 'foes') : [];
  check(ogres.length === 2 && ogres[0].v2P.reckless === 'always' && ogres[1].v2P.reckless !== 'always', 'ext.aiProfile picks a monster\'s profile on top of its tier; the one without keeps the tier\'s');
  const berserk = pc('Barbarian'); berserk.ext.aiProfile = 'berserker';
  let swingTurns = 0, recklessTurns = 0;
  for (let i = 0; i < 4; i++) for (const r of run({ players: [berserk, pc('Fighter')], encounters: [{ monsters: [srd('Ogre', 2)] }] }, { seed: 70 + i, record: true })) {
    let turn = false, swung = false, rk = false;
    const flush = () => { if (turn && swung) { swingTurns++; if (rk) recklessTurns++; } };
    for (const e of r.events) {
      if (e.kind === 'turn') { flush(); turn = /^Barbarian's turn/.test(e.text); swung = rk = false; }
      else if (turn && /^Barbarian → .*Greataxe/.test(e.text)) swung = true;
      else if (turn && /^Barbarian: Reckless Attack$/.test(e.text)) rk = true;
    }
    flush();
  }
  check(swingTurns > 0 && recklessTurns === swingTurns, `a berserker profile is Reckless on every melee turn (${recklessTurns}/${swingTurns})`);

  // combat style (docs/ai-v2.md "Combat style"): the sliders multiply plain data after the preset; 0 or none changes nothing
  const B = Tac.AI_PROFILES.balanced, SL = Tac.AI_SLIDERS, sl = (sliders, base) => Tac.aiProfile({ base: base || 'balanced', sliders });
  const paths = Object.keys(SL).reduce((t, k) => t.concat(Object.keys(SL[k])), []);
  const bad = Object.keys(SL).reduce((t, k) => t.concat(Object.keys(SL[k]).filter(path => { const [g, key] = path.split('.'), m = SL[k][path]; return !(m.length === 5 && m[2] === 1 && typeof B[g][key] === 'number'); })), []);
  check(!bad.length && new Set(paths).size === paths.length, 'every slider setting names a number in the profile, once, with five steps and 1 in the middle' + (bad.length ? ': ' + bad.join(', ') : ''));
  const same = (a, b) => JSON.stringify([a.w, a.pacing, a.posture]) === JSON.stringify([b.w, b.pacing, b.posture]);
  check(same(sl({ focus: 0, target: 0, spend: 0, risk: 0 }), B) && same(sl({}), B) && same(sl({ risk: 'x' }), B) && same(sl({ risk: 9 }), sl({ risk: 2 })), 'sliders at 0 leave the profile as it was; a step outside -2..2 is clamped');
  const f2 = sl({ focus: 2 }), fm = sl({ focus: -2 }), bold = sl({ risk: 2 }), care = sl({ risk: -2 }, 'cautious'), hoard = sl({ spend: -2 }), spend = sl({ spend: 2 }), back = sl({ target: 2 });
  check(f2.w.focus === B.w.focus * 3 && fm.w.focus === -B.w.focus && fm.w.wounded === 0, 'focus: +2 piles on, -2 keeps off a foe others are on');
  check(bold.w.risk < B.w.risk && bold.posture.retreatHp < B.posture.retreatHp && care.w.risk === Tac.AI_PROFILES.cautious.w.risk * 2 && care.posture.retreatHp <= 0.8, 'risk: bold weighs danger less; careful on top of the cautious preset doubles its weight, retreat capped');
  check(hoard.pacing.slot > B.pacing.slot && spend.pacing.slot < B.pacing.slot && hoard.pacing.overTax <= 0.95, 'resources: hoarding raises a slot\'s price, spending freely lowers it; a tax stays under 0.95');
  check(back.w.healer > B.w.healer && back.w.keyPick === 2 && back.w.guard < B.w.guard && same(Tac.AI_PROFILES.balanced, B) && B.w.keyPick === 1, 'targets: +2 goes for casters and healers; the shared profile is not changed');
  const tp = Tac.tierProfile('mindless', { base: 'balanced', sliders: { risk: -2 } }), tc = Tac.tierProfile('cunning', { sliders: { risk: -2 }, finishDowned: 'always' });
  check(tp.w.risk === 0 && tc.w.risk === Tac.TIER_PROFILES.cunning.w.risk * 2 && tc.finishDowned === 'always' && Tac.TIER_PROFILES.cunning.finishDowned === 'second-down', 'a monster\'s sliders apply on top of its tier: a weight of 0 (mindless) stays 0; finishDowned is a setting too');
  // finishDowned reaches the plain picker too (legendary actions below the boss tier, lair actions)
  const sim = run({ players: martials(), encounters: [{ monsters: [ogre] }] }, { seed: 5, _keep: true })._sim;
  const foe = sim.units.find(u => u.team === 'foes'), pcDown = Object.assign({}, sim.units.find(u => u.team === 'party'), { hp: 0, dead: false, onBoard: true, downs: 1 });
  const may = (pol, downs) => { foe.v2P = Object.assign({}, foe.v2P, { finishDowned: pol }); return sim.mayHitDowned(foe, Object.assign({}, pcDown, { downs })); };
  check(!may('second-down', 1) && may('second-down', 2) && may('always', 1) && !may('never', 3), 'mayHitDowned follows finishDowned: never, from the second fall (default), always');
  // and a styled party fights
  const styled = martials(); styled.forEach(p => { p.ext = Object.assign({}, p.ext, { aiProfile: { base: 'aggressive', sliders: { focus: 2, target: 2, spend: 2, risk: 2 } } }); });
  check(run({ players: styled, encounters: [{ monsters: [srd('Ogre', 2)] }] }, { seed: 9 }).length === 1, 'a party with every slider set plays a fight');

  // knowledge modes: v2 reads the other side only through the k* estimates and runs blind and learning
  for (const mode of ['blind', 'learn']) for (let i = 0; i < 3; i++) run({ players: cp(ctx.PP).concat(martials()), encounters: cp(hard.encounters) }, { seed: 400 + i, know: { party: mode, foes: mode }, morale: 'on' });
  check(err === 0, `${err} v2 days threw`);

  section('AI v2 (casters)');
  // who counts as a caster
  const kinds = Object.fromEntries(ctx.CB.map(c => [c.name, Tac.casterKind(c)]));
  const ek = pc('Fighter'); ek.ext.spellbook = cp(pc('Wizard').ext.spellbook);
  const mageTpl = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'mage-2014.txt'), 'utf8')).monsters[0];
  mageTpl.id = 'mage'; mageTpl.mode = 'custom'; mageTpl.actions.forEach((a, i) => { a.id = 'mage' + i; }); mageTpl.ext.spellbook.spells.forEach((x, i) => { x.id = 'mages' + i; });
  check(['Wizard', 'Sorcerer', 'Warlock', 'Cleric', 'Druid', 'Bard'].every(n => kinds[n] === 'full') && ['Paladin', 'Ranger', 'Artificer'].every(n => kinds[n] === 'half') &&
    ['Fighter', 'Rogue', 'Monk', 'Barbarian'].every(n => kinds[n] === 'none') && Tac.casterKind(ek) === 'third' && Tac.casterKind(mageTpl) === 'full' &&
    Tac.casterKind(Object.assign(cp(ek), { ext: Object.assign({}, ek.ext, { casterKind: 'full' }) })) === 'full', `caster kinds (${JSON.stringify(kinds)})`);
  // full casters, half casters and martials in one fight; a spellbook monster on v2 too
  const actedBy = new Set();
  let MS = null;
  for (let i = 0; i < 4; i++) {
    const mix = run({ players: ['Fighter', 'Wizard', 'Cleric', 'Paladin', 'Ranger'].map(pc), encounters: [{ monsters: [Object.assign(cp(mageTpl), { count: 2 }), srd('Guard', 3)] }] }, { seed: 3 + i, record: true, _keep: true });
    MS = mix._sim;
    for (const r of mix) for (const e of r.events) if (['attack', 'save', 'heal', 'buff', 'aoe'].includes(e.kind)) { const u = MS.units.find(x => x.uid === e.uid); if (u) actedBy.add(u.name.replace(/ \d+$/, '')); }
  }
  const unit = n => MS.units.find(u => u.name === n);
  check(MS && ['Fighter', 'Wizard', 'Cleric'].every(n => unit(n).v2P) && ['Paladin', 'Ranger'].every(n => unit(n).v2P) && unit('Mage 1').v2P,
    'full casters, half casters and a spellbook monster all have the AI profile in one fight');
  check(['Wizard', 'Cleric', 'Paladin', 'Ranger', 'Mage'].every(n => actedBy.has(n)), `they all act (${[...actedBy].join(', ')})`);

  // spend honours the slot level v2 picked; without it, the lowest free slot (the old rule)
  const wz = Tac.expandTeam([pc('Wizard')], 'party', true)[0], mm = wz.actions.find(a => /Magic Missile/.test(a.name));
  const sim0 = new Tac.Sim({ seed: 1 });
  wz.castAt = 3; sim0.spend(wz, mm);
  const at3 = wz.slots.join(','), lvl3 = wz.castLevel;
  sim0.spend(wz, mm);
  check(at3 === '4,3,1,0,0,0,0,0,0' && lvl3 === 3 && wz.slots.join(',') === '3,3,1,0,0,0,0,0,0' && !wz.castAt, `a chosen slot level is spent, then the default again (${at3} → ${wz.slots.join(',')})`);
  // Legendary Resistance as each side knows it
  const gl = srd('Gladiator'); gl.ext.legendaryResistance = 3;
  const kS = new Tac.Sim({ seed: 1, know: { party: 'blind' } });
  const lrBoss = Tac.expandTeam([gl], 'foes', false)[0], hero = Tac.expandTeam([pc('Wizard')], 'party', true)[0];
  const blind0 = kS.kLegRes(hero, lrBoss); lrBoss.legSeen = 1; lrBoss.uses.set('__legres', 2);
  check(new Tac.Sim({ seed: 1 }).kLegRes(hero, lrBoss) === 2 && blind0 === 0 && kS.kLegRes(hero, lrBoss) === 2, 'kLegRes: the real count in open mode; unseen, then counted down once used, when blind');
  // step 2.9: no guess from size. A Huge unknown has none as far as blind and learn can tell; one use seen means the usual three less the uses seen
  // (learn remembers it for the kind)
  const dr = srd('Adult Red Dragon'); dr.ext.legendaryResistance = 3;
  const bigFoe = Tac.expandTeam([dr], 'foes', false)[0], bigFoe2 = Tac.expandTeam([dr], 'foes', false)[0];
  const lS = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false }), g0 = kS.kLegRes(hero, bigFoe), l0 = lS.kLegRes(hero, bigFoe);
  bigFoe.legSeen = 1; lS.kind('party', bigFoe).legRes = 1;
  check(g0 === 0 && l0 === 0 && kS.kLegRes(hero, bigFoe) === 2 && lS.kLegRes(hero, bigFoe) === 2 && lS.kLegRes(hero, bigFoe2) === 3 && new Tac.Sim({ seed: 1 }).kLegRes(hero, bigFoe) === 3,
    `kLegRes: a Huge unknown is not assumed to have any (${g0}, ${l0}); after a use, 3 less the uses seen; open reads the real count`);
  // step 2.7: a boss's HP in learn mode starts from a boss prior and gives way to what was seen; immunities are known when open or once seen
  {
    const lS2 = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false }), bS = new Tac.Sim({ seed: 1, know: { party: 'blind' } });
    const dr2 = Tac.expandTeam([srd('Adult Red Dragon')], 'foes', false)[0];
    const h0 = lS2.kBossHp(hero, dr2), flat = lS2.kHp(hero, dr2), blindHp = bS.kBossHp(hero, dr2), blindFlat = bS.kHp(hero, dr2);
    dr2.visLost = 150; lS2.kind('party', dr2).hpLo = 151;
    const h1 = lS2.kBossHp(hero, dr2);
    check(h0 > flat && h0 === 225 && blindHp === blindFlat && h1 < h0 && h1 > 120, `kBossHp: learn starts from the boss prior (${h0} vs flat ${flat}), blind keeps the flat one, damage seen brings it down (${Math.round(h1)})`);
    dr2.condImmune = ['paralyzed'];
    const im = [new Tac.Sim({ seed: 1 }).kImmune(hero, dr2, 'Paralyzed'), bS.kImmune(hero, dr2, 'Paralyzed'), lS2.kImmune(hero, dr2, 'Paralyzed')];
    dr2.seenImmune = ['paralyzed'];
    check(im[0] === true && im[1] === false && im[2] === false && lS2.kImmune(hero, dr2, 'Paralyzed') === true, 'kImmune: the sheet when open, nothing when blind, learned once seen');
  }
  // bloodied is a disclosure, and the threat estimate reads strength from what it sees (docs/ai-v2.md)
  {
    const keen = (extra) => { const S = new Tac.Sim(Object.assign({ seed: 1, know: { party: 'learn' }, threat: true }, extra)); S.ev = (kind, text) => { S.events.push({ kind, text }); }; return S; };
    const foeWith = (hp, count) => { const m = srd('Ogre'); m.hp = hp; m.count = count || 1; return Tac.expandTeam([m], 'foes', false); };
    const pc1 = () => Tac.expandTeam([srd('Ogre')], 'party', true)[0];
    const said = (S, re) => S.events.filter(e => re.test(e.text || '')).length;
    {
      const S = keen(), me = pc1(), [t] = foeWith(100); S.units = [me, t];
      const k = S.kind('party', t);
      S.damage(me, t, 30, { attack: true });
      check(!t.bloodied && k.hpLo === 61 && k.hpHi === Infinity && t.netLost === 30, `not bloodied after 30 net damage: max > 60 (floor ${k.hpLo})`);
      S.damage(me, t, 20, { attack: true });
      check(t.hp === 50 && t.bloodied && k.hpHi === 100 && k.hpLo === 61 && said(S, /is bloodied/) === 1, `exactly half is bloodied and told: max <= 100, range ${k.hpLo}-${k.hpHi}`);
      S.heal(t, t, 20);
      check(!t.bloodied && t.netLost === 30 && said(S, /no longer bloodied/) === 1, 'healing above half removes the flag, the party is told, and net damage falls by the healing seen');
      S.damage(me, t, 25, { attack: true });
      check(t.bloodied && t.netLost === 55 && k.hpHi === 100 && k.hpLo === 61, `bloodied again after 55 net: the bounds stand (${k.hpLo}-${k.hpHi})`);
    }
    {
      const S = keen(), me = pc1(), [t] = foeWith(97); S.units = [me, t];
      const k = S.kind('party', t);
      S.damage(me, t, 150, { attack: true });
      const vals = Object.keys(k).filter(x => typeof k[x] === 'number').map(x => k[x]);
      check(k.hpHi === 150 && t.dead && vals.indexOf(97) < 0 && JSON.stringify(k).indexOf('97') < 0, `an overkill bounds max by the hit as rolled (<= ${k.hpHi}); the record holds no true HP`);
    }
    // the same with the bloodied reading alone
    {
      const S = keen({ threat: 'bounds' }), me = pc1(), [t] = foeWith(100); S.units = [me, t];
      const k = S.kind('party', t);
      S.damage(me, t, 50, { attack: true });
      check(t.hp === 50 && t.bloodied && k.hpHi === 100 && k.hpLo === 51 && said(S, /is bloodied/) === 1, `exactly half reads as bloodied: max ${k.hpLo}-${k.hpHi}`);
      S.heal(t, t, 1);
      check(!t.bloodied && t.netLost === 49 && said(S, /no longer bloodied/) === 1 && k.hpHi === 100 && k.hpLo === 99, `one point healed above half and the flag leaves: max ${k.hpLo}-${k.hpHi}`);
      const C = keen({ threat: undefined }), [c] = foeWith(97), me2 = pc1(), kc = C.kind('party', c); C.units = [me2, c];
      C.damage(me2, c, 60, { attack: true });
      const noTrue = () => Object.keys(kc).every(x => kc[x] !== 97) && JSON.stringify(kc).indexOf('97') < 0;
      check(c.bloodied && noTrue(), 'the record holds no true HP while it stands');
      C.damage(me2, c, 60, { attack: true });
      check(c.dead && kc.hpHi === 120 && noTrue() && C.kMax(me2, c) !== 97, `a kill bounds max by the hits as rolled (<= ${kc.hpHi}), not the true 97 (reads ${Math.round(C.kMax(me2, c))})`);
      const O = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false }), [o] = foeWith(97), me3 = pc1(); O.units = [me3, o];
      O.damage(me3, o, 150, { attack: true });
      check(O.kind('party', o).hpHi === 97, 'threat: false keeps the classic reading (it writes the exact maximum on a kill)');
    }
    {
      const S = keen(), me = pc1(), [t] = foeWith(300); S.units = [me, t];
      const low = S.kMax(me, t), ac0 = S.kAc(me, t), k = S.kind('party', t), c0 = S.threat('party', t).th;
      S.damage(me, t, 140, { attack: true });
      const kept = S.kMax(me, t), th1 = k.th;
      S.damage(me, t, 20, { attack: true });
      check(c0 > 0 && low < 281 && kept >= 281 && th1 > c0 && S.kAc(me, t) > ac0, `140 damage and not bloodied moves the score itself: CR ${c0.toFixed(1)} → ${th1.toFixed(1)}, HP ${Math.round(low)} → ${Math.round(kept)}, AC too`);
      check(S.kBossHp(me, t) === S.kHp(me, t), 'the size-based boss prior is gone from learn on v2');
      const est = S.kMax(me, t); check(t.bloodied && est > 280 && est <= 320 && S.kHp(me, t) <= est * 0.45, `the bloodied moment pins it: max ${Math.round(est)} (true 300), under half left`);
    }
    {
      const lone = keen(), me = pc1(), one = foeWith(50), many = foeWith(50, 8), S8 = keen();
      lone.units = [me].concat(one); S8.units = [me].concat(many);
      const a = lone.threat('party', one[0]).thPrior, b = S8.threat('party', many[0]).thPrior;
      check(a > b, `the prior shares the party's level out over the enemies (CR ${a.toFixed(1)} alone, ${b.toFixed(1)} of 8)`);
      const S16 = keen(), many16 = foeWith(50, 16); S16.units = [me].concat(many16);
      const c16 = S16.threat('party', many16[0]).thPrior;
      check(c16 < 0.5, `in a crowd the budget buys weaker creatures: 16 enemies read about CR ${c16.toFixed(2)}, not the CR 1 a plain share gives`);
      const v = keen(); const m2 = foeWith(100), u2 = pc1(); v.units = [u2].concat(m2);
      v.learnAtk(m2[0], u2, 15, true, true); v.learnDc(m2[0], u2, 19); const ks = v.threat('party', m2[0]);
      check(ks.dc === 19 && ks.atk.length === 1 && ks.th > ks.thPrior, 'an announced high save DC raises the score');
    }
    {
      const lv = new Tac.Sim({ seed: 1, know: { party: 'learn' } }), bl = new Tac.Sim({ seed: 1, know: { party: 'blind' }, threat: true }), bd = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: 'bounds' }), off = new Tac.Sim({ seed: 1, know: { party: 'learn' }, threat: false });
      check(lv.keen('party') && lv.threatOn('party') && !bl.keen('party') && !new Tac.Sim({ seed: 1, threat: true }).keen('party') && bd.keen('party') && !bd.threatOn('party') && !off.keen('party'), 'the threat estimate is the default for learn only: not blind, not open; threat: bounds is the bloodied reading alone, false the classic reading');
      const S = keen({ know: { party: 'open', foes: 'learn' } }), me = pc1(), [t] = foeWith(60); me.maxHp = 80; me.hp = 80; me.startFull = true; S.units = [me, t];
      S.damage(t, me, 45, { attack: true });
      const k = S.kind('foes', me);
      check(me.bloodied && k.hpHi === 90 && k.hpLo === 46 && !S.threatOn('foes') && S.keen('foes'), 'the same flag and bounds for a foe side that learns; it keeps its size priors');
    }
  }

  // control into Legendary Resistance is priced by the uses left; the burn plan is open mode's alone (docs/ai-v2.md)
  {
    const holdWizard = () => { const u = Tac.expandTeam([pc('Wizard')], 'party', true)[0]; return u; };
    const S = new Tac.Sim({ seed: 1 }), me = holdWizard(), m = srd('Ogre'); m.ext.legendaryResistance = 3;
    const [t] = Tac.expandTeam([m], 'foes', false); S.units = [me, t]; me.onBoard = t.onBoard = true; S.v2Setup(me);
    const a = me.actions.find(x => x.type === 'debuff' && x.buff && x.buff.condition === 'Paralyzed');
    const ctx = S.v2Ctx(me, 30), full = S.v2Control(me, a, t, ctx, true), at = n => { t.uses.set('__legres', n); ctx.burn = null; return S.v2Control(me, a, t, ctx); };
    const v3 = at(3), v2 = at(2), v1 = at(1), v0 = at(0);
    check(v3 < v2 && v2 < v1 && v1 < full && Math.abs(v0 - full) < 1e-6, `control into LR is worth more as uses run out (3: ${v3.toFixed(1)}, 2: ${v2.toFixed(1)}, 1: ${v1.toFixed(1)}, none: ${v0.toFixed(1)})`);
    const cast = know => { const L = new Tac.Sim({ seed: 1, know: { party: know } }), w = holdWizard(), [b] = Tac.expandTeam([m], 'foes', false); L.units = [w, b]; w.onBoard = b.onBoard = true; L.v2Setup(w); b.legSeen = 1; L.kind('party', b).legRes = 1; return L.v2Burn(w, L.v2Ctx(w, 30)); };
    check(cast('learn') === null && cast('blind') === null, 'no burn plan in learn or blind, even once Legendary Resistance has been seen');
  }

  // burn the dragon's Legendary Resistance or race its HP (docs/ai-v2.md): the plan follows the numbers
  {
    const dragon = (lr, wis) => { const d = srd('Adult Red Dragon'); d.ext.legendaryResistance = lr; d.ext.fly = 0; d.ext.saves = Object.assign({}, d.ext.saves, wis === 'all' ? { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 } : { wis }); d.actions.forEach(a => { if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.35)); }); return d; };
    const party = () => {
      const w = pc('Wizard'), hm = cp(w.ext.spellbook.spells.find(s => s.name === 'Hold Person')), c = pc('Cleric'), cmd = cp(pc('Paladin').ext.spellbook.spells.find(s => s.name === 'Command'));
      hm.name = 'Hold Monster'; hm.level = 5; hm.id = 'hm'; delete hm.ext.targetTypes; w.ext.spellbook.spells.push(hm); w.ext.spellbook.slots[4] = 1;
      cmd.id = 'cmd'; c.ext.spellbook.spells.push(cmd);
      return [pc('Fighter'), pc('Barbarian'), w, c];
    };
    const tally = (boss, bias) => {
      const t = { burn: 0, race: 0, lr: 0, n: 6 };
      for (let i = 0; i < t.n; i++) {
        const pl = party(); if (bias !== undefined) pl.forEach(p => { p.ext.aiProfile = { burn: { bias } }; });
        for (const r of run({ players: pl, encounters: [{ monsters: [boss()] }] }, { seed: 900 + i * 13, record: true })) {
          if (r.events.some(e => e.kind === 'intent' && /wants the party to burn/.test(e.text))) t.burn++;
          if (r.events.some(e => e.kind === 'intent' && /reckons the party should race/.test(e.text))) t.race++;
          t.lr += r.events.filter(e => /uses Legendary Resistance/.test(e.text || '')).length;
        }
      }
      return t;
    };
    const weak = tally(() => dragon(3, -1)), tough = tally(() => dragon(3, 'all')), off = tally(() => dragon(3, -1), 0), forced = tally(() => dragon(3, -1), 30);
    // (the dragon plays its boss tier now, and a fight sometimes ends before the plan is spoken or the dragon needs a resistance: a day short is allowed)
    check(weak.burn >= 3 && weak.lr >= weak.n * 0.3, `a dragon with a poor Wisdom save: the party plans a burn (${weak.burn}/${weak.n} days) and burns Legendary Resistance (${weak.lr} uses)`);
    check(tough.burn === 0 && tough.race >= tough.n - 1 && tough.lr === 0, `high saves all round: it races, nothing is burned (${JSON.stringify(tough)})`);
    check(off.burn === 0 && off.lr < forced.lr, `burn.bias 0 never plans a burn (${off.lr} uses against ${forced.lr} when forced)`);
  }

  // caster-heavy days on v2: the same rule checks as above, slots never below zero, little friendly fire, sane odds
  const cday = () => ({ players: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer', 'Bard', 'Druid', 'Warlock'].map(pc),
    encounters: [{ monsters: [srd('Goblin Warrior', 8)] }, { monsters: [srd('Ogre', 2), srd('Bandit', 3)], shortRest: true }, { monsters: [Object.assign(cp(mageTpl), { count: 2 }), srd('Guard', 3)] }] });
  for (const layout of [null, walled]) {
    const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 }, runs = [];
    let negSlots = 0, ff = 0, days = 0;
    for (let i = 0; i < 12; i++) {
      const res = run(cday(), { seed: 700 + i * 7919, record: true, layouts: layout ? { 0: layout, 1: layout, 2: layout } : undefined });
      runs.push({ seed: 700 + i * 7919, res }); days++;
      for (const r of res) {
        scanRules(r, layout, acc);
        for (const e of r.events) {
          for (const k in e.state || {}) if (e.state[k].slots && /(^|\s)-/.test(e.state[k].slots)) negSlots++;
          const m = e.kind === 'aoe' && r.units.some(u => u.uid === e.uid && u.team === 'party') && /\((\d+) of them on its own side\)/.exec(e.text);
          if (m) ff += +m[1];
        }
      }
    }
    const Sx = Tac.summarize(cday(), runs, {});
    check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `casters on v2, ${layout ? 'walled map' : 'open field'}: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides`);
    check(negSlots === 0, `${negSlots} negative slot counts`);
    check(ff <= days * 0.5, `friendly fire from area spells stays rare (${ff} allies caught in ${days} days)`);
    check(Sx.encounters.every(e => e.winRate >= 0 && e.winRate <= 1 && e.anyDeath >= 0 && e.anyDeath <= 1), 'caster odds are probabilities');
  }

  // what the caster terms are for (tests/ai-compare.js has the scenario tables)
  let fodder = 0, lr = 0, stacked = 0, dropped = 0, fire = 0, hold = 0, misty = 0;
  const walkR = (r, fn) => { let prev = {}; for (const e of r.events) { const cur = Object.assign({}, prev); for (const k in e.state || {}) cur[k] = Object.assign({}, prev[k] || {}, e.state[k]); fn(e, prev); prev = cur; } };
  for (let i = 0; i < 8; i++) {
    // an easy opener before ogres: the 2nd-level and higher slots wait, the cantrips do the work
    const d1 = run({ players: ['Fighter', 'Wizard', 'Cleric', 'Bard'].map(pc), encounters: [{ monsters: [srd('Goblin Warrior', 3)] }, { monsters: [srd('Ogre', 2)] }] }, { seed: 40 + i * 7919, record: true });
    if (d1[0]) fodder += d1[0].events.filter(e => e.kind !== 'intent' && /^(Wizard|Cleric|Bard) (→ [^:]*: [^,]*\(L[2-9]\)|unleashes [^,]*\(L[2-9]\))/.test(e.text || '')).length;
    if (d1[0] && d1[0].events.some(e => e.kind === 'intent' && /holds its spell slots/.test(e.text))) hold++;
    // a boss with Legendary Resistance and a good Wisdom save: no Hold Person into it
    const g2 = srd('Gladiator'); g2.ext.legendaryResistance = 3;
    const d2 = run({ players: ['Fighter', 'Wizard', 'Cleric', 'Bard'].map(pc), encounters: [{ monsters: [g2, srd('Bandit', 2)] }] }, { seed: 50 + i * 7919, record: true });
    // (a control spell is a save with no damage: "— affected" / "— saved"; damage saves can burn a use too, and that's fine)
    if (d2[0]) walkR(d2[0], (e, prev) => { if (e.kind === 'save' && /^(Wizard|Cleric|Bard) → Gladiator[^:]*: .*, DC \d+ \w+ — (auto-fails, )?(affected|saved)/.test(e.text) && !/damage/.test(e.text) && prev[e.target] && /^[1-9]/.test(prev[e.target].legRes || '')) lr++; });
    // a Bard and a Cleric against four ogres: the pattern is kept, nothing is stacked on a disabled ogre
    const d3 = run({ players: ['Cleric', 'Bard', 'Barbarian', 'Fighter'].map(pc), encounters: [{ monsters: [srd('Ogre', 4)] }] }, { seed: 60 + i * 7919, record: true });
    if (d3[0]) walkR(d3[0], (e, prev) => {
      if (e.kind === 'effect' && /snaps out of it/.test(e.text) && e.uid && prev[e.uid]) prev[e.uid].conds = [];   // that line carries no state of its own
      if (e.kind === 'save' && /^(Bard|Cleric) → Ogre[^:]*: [^,]*, DC \d+ \w+ — (affected|saved)/.test(e.text) && prev[e.target] && (prev[e.target].conds || []).some(c => INCAP.includes(c))) stacked++;
      const held = e.uid && prev[e.uid] && prev[e.uid].conc, now = e.uid && e.state && e.state[e.uid] && e.state[e.uid].conc;
      if (held === 'Hypnotic Pattern' && now && now !== held && Object.keys(prev).some(k => prev[k].hp > 0 && (prev[k].buffs || []).some(b => /Hypnotic Pattern/.test(b[0])))) dropped++;
    });
    // a Sorcerer with Fireball against a crowd says what it's doing
    const d4 = run({ players: ['Fighter', 'Sorcerer'].map(pc), encounters: [{ monsters: [srd('Goblin Warrior', 8)] }] }, { seed: 70 + i * 7919, record: true });
    if (d4[0] && d4[0].events.some(e => e.kind === 'intent' && /^Sorcerer casts (Fireball|Lightning Bolt) to catch [2-9]/.test(e.text))) fire++;
    // a Wizard with cantrips and Misty Step, between two slow Basilisks: walking off provokes, Disengage costs its action
    const wm = pc('Wizard'); wm.ext.spellbook.spells = wm.ext.spellbook.spells.filter(x => !x.level || /Misty/.test(x.name));
    const bas = srd('Basilisk', 2), mpos = { 'party|c5-wizard|0': { x: 10, y: 8 }, 'party|c5-fighter|0': { x: 3, y: 8 } };
    mpos['foes|' + bas.id + '|0'] = { x: 11, y: 8 }; mpos['foes|' + bas.id + '|1'] = { x: 9, y: 8 };
    const d5 = run({ players: [wm, pc('Fighter')], encounters: [{ monsters: [bas] }] }, { seed: 80 + i * 7919, record: true, layouts: { 0: { positions: mpos } } });
    if (d5[0] && d5[0].events.some(e => e.kind === 'move' && /^Wizard teleports/.test(e.text))) misty++;
  }
  check(fodder <= 1, `v2 keeps 2nd-level and higher slots off a trivial opener (${fodder} such casts in 8 days)`);
  check(hold >= 4, `…and says it is holding them (${hold} of 8 days)`);
  check(lr <= 1, `v2 doesn't throw save-or-suck into Legendary Resistance (${lr} control spells at the boss in 8 days)`);
  check(stacked <= 1 && dropped <= 1, `v2 keeps a working Hypnotic Pattern and doesn't stack control on a disabled ogre (${dropped} dropped, ${stacked} stacked in 8 days)`);
  check(fire >= 6, `a Sorcerer explains its Fireball against a crowd (${fire} of 8 days)`);
  check(misty >= 5, `a Wizard caught in melee teleports out with Misty Step (${misty} of 8 days)`);
  check(['controller', 'artillery', 'support'].every(k => Tac.AI_PROFILES[k]) && Tac.AI_PROFILES.berserker.w.risk === 0.1 && Tac.AI_PROFILES.balanced.pacing.slot > 0, 'caster presets, and the martial ones unchanged');
  check(err === 0, `${err} v2 days threw`);
}
} // part ai2

// Lingering damage (Spirit Guardians, Moonbeam…): a concentration area keeps hurting each round
if (part('zones')) {
section('Lingering damage zones');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const only = (cls, spell, slots, hold) => {
    const c = cp(ctx.CB.find(b => b.name === cls)), sp = c.ext.spellbook.spells.find(s => s.name === spell);
    if (hold) sp.ext.hold = hold;
    c.actions = []; c.ext.spellbook.spells = [sp]; c.ext.spellbook.slots = slots; c.hp = c.maxHp = 300;
    return c;
  };
  const dummy = (dmg, save) => ({ id: 'dm', name: 'Dummy', mode: 'custom', hp: 600, AC: 8, saveBonus: save, count: 2, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: dmg, toHit: 99, target: 'enemy with least HP', ext: { range: 5 } }] });
  const fight = (party, foe, seed) => Tac.runDay({ players: party, encounters: [{ monsters: [foe] }] }, { seed, record: true, maxRounds: 6 })[0];
  const ticks = (r, spell, who) => r.events.filter(e => e.kind === 'save' && new RegExp(`^${who || 'Cleric'} → Dummy [0-9]: ${spell}`).test(e.text));
  const byRound = list => { const m = {}; for (const e of list) m[e.round] = (m[e.round] || 0) + 1; return m; };

  // a foe that starts its turn in the emanation takes the damage every round, once a round, for as long as it holds
  let steady = 0, once = 0;
  for (let s = 1; s <= 4; s++) {
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1])], dummy('0', 0), s), m = byRound(ticks(r, 'Spirit Guardians'));
    if ([2, 3, 4].every(k => m[k] === 2)) steady++;
    if (Object.values(m).every(n => n <= 2)) once++;
  }
  check(steady >= 3, `Spirit Guardians hurts both foes standing in it in rounds 2, 3 and 4, not just when cast (${steady} of 4 fights)`);
  check(once === 4, 'a foe is hit at most once a round by a zone');

  // a zone that follows its caster hurts nobody on the far side of a wall (the cells are cut by walls, as for a burst)
  let wallHits = 0, openHits = 0;
  for (let sd = 1; sd <= 4; sd++) {
    const foe = dummy('0', 0); foe.ext = { speed: 0 };
    const pos = { 'party|c5-cleric|0': { x: 10, y: 2 }, ['foes|dm|0']: { x: 9, y: 2 }, ['foes|dm|1']: { x: 12, y: 2 } };
    const r = Tac.runDay({ players: [only('Cleric', 'Spirit Guardians', [0, 0, 1])], encounters: [{ monsters: [foe] }] }, { seed: sd, record: true, maxRounds: 6, layouts: { 0: { gapFt: 30, positions: pos, terrain: { cells } } } })[0];
    const hits = n => ticks(r, 'Spirit Guardians').filter(e => e.text.includes('Dummy ' + n + ':')).length;
    openHits += hits(1) ? 1 : 0; wallHits += hits(2);
  }
  check(openHits >= 3 && wallHits === 0, `Spirit Guardians reaches the foe beside the Cleric (${openHits} of 4 fights) and never the one behind the wall (${wallHits} hits)`);

  // concentration breaks: the zone is gone and nothing ticks until it is cast again
  let ends = 0, ghosts = 0;
  for (let s = 1; s <= 10; s++) {
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1])], dummy('40', 0), s);
    let up = false;
    for (const e of r.events) {
      if (e.kind === 'zone' && /Spirit Guardians/.test(e.text) && !/follows/.test(e.text)) up = true;
      else if (e.kind === 'zoneEnd' && /Spirit Guardians fades/.test(e.text)) { up = false; ends++; }
      else if (e.kind === 'save' && /Spirit Guardians/.test(e.text) && !up) ghosts++;
    }
  }
  check(ends >= 3 && ghosts === 0, `when the Cleric loses concentration the zone ends and stops hurting (${ends} ends, ${ghosts} hits after)`);

  // the save: a saved throw takes half, a failed one the full roll (3d8 at 3rd level: 24 at most, so halves are 12 or less)
  let saved = 0, failed = 0, bigFail = 0, badHalf = 0;
  for (let s = 1; s <= 6; s++) for (const e of ticks(fight([only('Cleric', 'Spirit Guardians', [0, 0, 1])], dummy('0', 2), s), 'Spirit Guardians')) {
    const d = +(/, (\d+) damage/.exec(e.text) || [])[1];
    if (/— saved/.test(e.text)) { saved++; if (d > 12) badHalf++; } else { failed++; if (d > 12) bigFail++; }
  }
  check(saved >= 5 && failed >= 5 && badHalf === 0 && bigFail >= 1, `a save halves the damage (${saved} saved, none over 12; ${failed} failed, ${bigFail} over 12)`);

  // the creatures the Cleric spares aren't hurt, though they stand in the emanation
  let spared = 0, hurtAlly = 0, foeHits = 0;
  for (let s = 1; s <= 4; s++) {
    const fighter = cp(ctx.CB.find(b => b.name === 'Fighter')); fighter.hp = fighter.maxHp = 300;
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1]), fighter], dummy('0', 0), s);
    hurtAlly += r.events.filter(e => e.kind === 'save' && /^Cleric → Fighter/.test(e.text)).length;
    foeHits += ticks(r, 'Spirit Guardians').length;
    if (r.events.some(e => e.kind === 'aoe' && /Spirit Guardians/.test(e.text))) spared++;
  }
  check(spared === 4 && foeHits >= 12 && hurtAlly === 0, `Spirit Guardians spares the Fighter beside the Cleric (${hurtAlly} hits on it, ${foeHits} on foes)`);

  // Moonbeam: the caster's action moves it, with no new slot (one 2nd-level slot, several casts), and it keeps hurting
  let moved = 0, recasts = 0, hits = 0;
  for (let s = 1; s <= 4; s++) {
    const r = fight([only('Druid', 'Moonbeam', [0, 1])], dummy('0', 0), s);
    recasts += r.events.filter(e => e.kind === 'aoe' && /Moonbeam/.test(e.text)).length;
    moved += r.events.filter(e => e.kind === 'zoneEnd' && /Moonbeam.* moves/.test(e.text)).length;
    hits += ticks(r, 'Moonbeam', 'Druid').length;
  }
  check(recasts >= 8 && moved >= 4, `Moonbeam is moved by a free action with no new slot (${recasts} casts and ${moved} moves in 4 fights with one slot)`);
  check(hits > recasts, `…and it also hurts at the start of the foes' turns (${hits} hits)`);

  // the zone ends at its duration
  let gone = 0, late = 0;
  for (let s = 1; s <= 4; s++) {
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1], 2)], dummy('0', 0), s);
    const end = r.events.find(e => e.kind === 'zoneEnd' && /Spirit Guardians fades/.test(e.text));
    if (end && end.round === 3) gone++;
    late += ticks(r, 'Spirit Guardians').filter(e => e.round >= 3).length;
  }
  check(gone === 4 && late === 0, `a 2-round zone cast in round 1 fades at the start of round 3 and stops hurting (${gone} of 4 fades, ${late} late hits)`);
}

section('Pre-fight buffs (Aid cast in the morning; morningShare 1 = every slot may go to them)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const cleric = slots => { const c = build('Cleric'); c.ext.spellbook.spells = c.ext.spellbook.spells.filter(s => s.name === 'Aid'); c.ext.spellbook.slots = slots; return c; };
  const foe = { id: 'dm', name: 'Dummy', mode: 'custom', hp: 30, AC: 8, saveBonus: 0, count: 1, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 99, target: 'enemy with least HP', ext: { range: 5 } }] };
  const day = slots => ({ players: [cleric(slots), build('Fighter'), build('Wizard'), build('Rogue'), build('Barbarian')], encounters: [{ monsters: [cp(foe)] }, { monsters: [cp(foe)] }] });
  const base = {}; day([0, 0]).players.forEach(p => { base[p.name] = p.hp; });
  const run = (slots, o) => Tac.runDay(day(slots), Object.assign({ seed: 11, record: true, maxRounds: 8, _keep: true, morningShare: 1 }, o));
  const morning = r => r.events.filter(e => /this morning/.test(e.text || ''));
  const aidHeals = r => r.events.filter(e => e.kind === 'heal' && /: Aid, max HP/.test(e.text));
  const grown = r => r.party.filter(p => p.maxHp > base[p.name]).map(p => p.name).sort();
  const slotsLeft = r => r._sim.units.find(u => u.name === 'Cleric').slots[1];

  const on = run([0, 2]), r1 = on[0];
  check(morning(r1).length === 1 && /^Cleric cast Aid this morning/.test(morning(r1)[0].text), 'Aid is logged as cast in the morning, before fight 1');
  const lowest = Object.keys(base).sort((a, b) => base[a] - base[b]).slice(0, 3).sort();
  const firstThree = morning(r1)[0].text.split(': ')[1].split(' +')[0].split(', ').sort();
  check(JSON.stringify(firstThree) === JSON.stringify(lowest), `the three allies with the lowest max HP are chosen (${firstThree} vs ${lowest})`);
  check(lowest.every(n => r1.party.find(p => p.name === n).maxHp === base[n] + 5), 'each of the three gets exactly +5 max HP from the level-2 slot');
  check(slotsLeft(on) < 2, `the morning cast spends a real slot (${slotsLeft(on)} of 2 left)`);
  check(morning(on[1]).length === 0 && lowest.every(n => on[1].party.find(p => p.name === n).maxHp >= base[n] + 5), 'the buff lasts into fight 2 and is not announced again');
  check([...on[0].events, ...on[1].events].filter(e => e.kind === 'heal' && /: Aid, max HP/.test(e.text) && lowest.some(n => (e.text.split('→ ')[1] || '').startsWith(n + ':'))).length === 0, 'Aid is never recast in a fight on someone who already has it');
  const again = run([0, 2], { seed: 12 });
  check(again[0].party.every(p => p.maxHp <= base[p.name] + 5), 'another day starts fresh: the buff does not stack across days');

  const one = run([0, 1]);
  check(slotsLeft(one) === 0 && aidHeals(one[0]).length === 0 && morning(one[0]).length === 1 && grown(one[0]).length === 3, 'with one slot the morning cast uses it and nothing is left for a recast');
  const none = run([0, 0]);
  check(morning(none[0]).length === 0 && grown(none[0]).length === 0, 'no slot, no morning cast');

  const off = run([0, 2], { prefightBuffs: false });
  check(morning(off[0]).length === 0, 'with the toggle off nothing is cast in the morning');
  check(slotsLeft(off) <= 2 && grown(off[0]).length <= aidHeals(off[0]).length, 'with the toggle off max HP only grows from in-fight casts');
  // the morning cast raises both: frame 0 of fight 1 shows the aided at hp = max = base + 5
  const f0 = r => r.events[0].state, uOf = (r, n) => r.units.find(u => u.name === n);
  check(lowest.every(n => { const u = uOf(r1, n); return u.maxHp === base[n] + 5 && f0(r1)[u.uid].hp === u.maxHp; }), 'a morning Aid raises max HP and current HP: fight 1 starts at hp = max HP = base + 5');
}

section('Several attack rolls in one action: each swing picks its own target when the last one drops');
{
  // a Multiattack of three sure 10-damage swings with a 5-HP, a 15-HP and a 200-HP foe in reach: once a target drops, the next swing must go to
  // another foe in reach, not into the corpse. The selector says "most HP" (the tank); v2 re-picks by its own scoring, so it kills both small
  // foes (15 in two swings, 5 in one, in either order) and leaves the tank
  const swinger = { id: 'sw', name: 'Swinger', mode: 'custom', hp: 60, AC: 30, saveBonus: 0, count: 1, speed: 30, initBonus: 99, isPC: true, ext: { class: { type: 'fighter', level: 5 } },
    actions: [{ id: 'sw1', name: 'Multiattack', actionSlot: 0, freq: 'at will', condition: 'default', targets: 3, type: 'atk', dpr: '10', toHit: 99, target: 'enemy with most HP', ext: { range: 5 } }] };
  const dummy = (id, hp) => ({ id, name: id, mode: 'custom', hp, AC: 5, saveBonus: 0, count: 1, speed: 0, actions: [{ id: id + 'x', name: 'Nothing', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '0', toHit: -99, target: 'enemy with least HP', ext: { range: 5 } }] });
  const pos = { 'party|sw|0': { x: 5, y: 5 }, 'foes|weak|0': { x: 6, y: 5 }, 'foes|tank|0': { x: 6, y: 6 }, 'foes|mid|0': { x: 4, y: 5 }, 'foes|far|0': { x: 28, y: 5 } };
  for (const label of ['v2']) for (const know of ['open', 'learn', 'blind']) {
    const r = Tac.runDay({ players: [JSON.parse(JSON.stringify(swinger))], encounters: [{ monsters: [dummy('weak', 5), dummy('tank', 200), dummy('mid', 15), Object.assign(dummy('far', 3), { speed: 5 })] }] },
      { seed: 5, record: true, maxRounds: 1, width: 30, know: { party: know, foes: know }, layouts: { 0: { gapFt: 5, positions: pos } } })[0];
    const me = r.units.find(x => x.name === 'Swinger').uid;
    const turn = r.events.findIndex(e => e.kind === 'turn' && e.uid === me), next = r.events.findIndex((e, i) => i > turn && e.kind === 'turn');
    const hits = r.events.slice(turn, next < 0 ? undefined : next).filter(e => e.kind === 'attack' && e.uid === me);
    const on = n => hits.filter(e => r.units.find(x => x.uid === e.target).name === n).length;
    // every swing hits for 10: a foe is down once its swings x 10 reach its HP
    const HP = { weak: 5, mid: 15, tank: 200, far: 3 }, took = {};
    let intoCorpse = 0, kills = 0;
    for (const e of hits) { const n = r.units.find(x => x.uid === e.target).name; if ((took[n] || 0) >= HP[n]) intoCorpse++; took[n] = (took[n] || 0) + 10; if (took[n] >= HP[n] && took[n] - 10 < HP[n]) kills++; }
    check(turn >= 0 && hits.length === 3 && intoCorpse === 0 && on('far') === 0 && kills >= 1,
      `${label}, ${know}: three swings, a kill, and no swing into a foe already dropped or at the foe out of reach (weak ${on('weak')}, mid ${on('mid')}, tank ${on('tank')}, far ${on('far')})`);
    // open: v2 knows the HP, so the re-pick finishes both small foes (15 in two swings, 5 in one) and leaves the selector's tank.
    // learn and blind cannot tell the 15-HP foe from the 200-HP one (same priors), so either is an honest pick there
    if (label === 'v2' && know === 'open') check(on('weak') === 1 && on('mid') === 2 && on('tank') === 0,
      `v2, open: after the first kill the next swing re-picks by v2's scoring and finishes the other small foe, not the selector's tank (weak ${on('weak')}, mid ${on('mid')}, tank ${on('tank')})`);
  }
}

section('An area is worth what it does to everyone in it (v2 breath aim)');
{
  // a tier Young Red Dragon against Zaki's party (learn): its breaths catch more of the party since every creature caught counts at its bare
  // value (before: the aim's main target at full value, the rest bare; 2.42 caught a breath over 300 days, now 2.94)
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const s = ctx.M.find(m => m.name === 'Young Red Dragon'), drg = cp(Parser.parse(s.text).monsters[0]); drg.id = s.id; drg.mode = 'custom'; drg.count = 1; drg.actions.forEach((a, i) => { a.id = s.id + i; });
  let breaths = 0, caught = 0;
  for (let i = 0; i < 40; i++) {
    const r = Tac.runDay({ players: cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players), encounters: [{ monsters: [cp(drg)] }] },
      { seed: 1000 + i * 7919, record: true, know: { party: 'learn', foes: 'learn' } })[0];
    const team = {}; for (const x of r.units) team[x.uid] = x.team;
    let open = null;
    for (const e of r.events) {
      if (e.kind === 'aoe') { open = team[e.uid] === 'foes' ? new Set() : null; if (open) breaths++; continue; }
      if (open && e.kind === 'save' && team[e.target] === 'party') { if (!open.has(e.target)) { open.add(e.target); caught++; } continue; }
      if (open && !['effect', 'down', 'death', 'react', 'deathsave', 'trigger', 'fail', 'heal'].includes(e.kind)) open = null;
    }
  }
  check(breaths > 20 && caught / breaths >= 2.6, `a tier Young Red Dragon's breath catches ${(caught / Math.max(1, breaths)).toFixed(2)} of Zaki's party on average over ${breaths} breaths (at least 2.6)`);
}

section('Fog Cloud in one currency (now v2ObscureValue)');
{
  // Zaki's party (four ranged casters) against a lone boss that also shoots: nobody sees into fog, so a cloud on it hides it from our
  // shooters too. Its worth is the ranged damage it stops less the ranged damage it hides from us; the old flat 2 points a shooter made it a gain
  const cp = x => JSON.parse(JSON.stringify(x));
  const fogOn = scale => {
    const boss = cp(Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'long-homebrew-boss.txt'), 'utf8')).monsters[0]);
    boss.id = 'tyr'; boss.mode = 'custom'; boss.count = 1; boss.actions.forEach((a, i) => { a.id = 'tyr' + i; if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * scale)); });
    const r = Tac.runDay({ players: cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players), encounters: [{ monsters: [boss] }] },
      { seed: 3, maxRounds: 1, _keep: true, know: { party: 'open', foes: 'open' } });
    const s = r._sim, fw = s.units.find(u => /Faithwalker/.test(u.name)), t = s.units.find(u => u.team === 'foes');
    const fog = fw && fw.actions.find(a => a.ext && a.ext.zone && a.ext.zone.fog);
    s.zones = []; s.applyZones();
    return fog && t ? { v: s.v2ObscureValue(fw, fog, t, [t], fw.x, fw.y), old: s.targetValue(fw, fog, t, [t], fw.x, fw.y).val } : { v: NaN, old: NaN };
  };
  // Phase 10: fog makes creatures unseen, not untargetable, so this is now v2ObscureValue (the Phase 10 section checks what it is worth on a
  // clean board); here only that it prices the boss day's state at all
  const weak = fogOn(0.4), full = fogOn(1);
  check(isFinite(weak.v) && isFinite(full.v), `the boss day's Tyrant: Fog Cloud is priced by sight (${weak.v.toFixed(1)}, ${full.v.toFixed(1)})`);
}

section('HP at the start of a fight, and the replay\'s max HP after an Aid cast in the fight');
{
  // The report: the War Table showed Zaki's party at 38/48 at the start of a fight. The replay's unit table was taken after the fight,
  // so an Aid cast in it (Niko's Aid at 3rd level, a Pact slot) was drawn against frame 0. The fight itself started at full HP.
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const mon = (name, count) => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; }); return m; };
  const zaki = () => cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
  // every party member starts fight 1 at full HP, in the sim and in frame 0 of the replay
  const proto = Tac.Sim.prototype, re = proto.runEncounter;
  let low = 0, frame = 0, days = 0;
  proto.runEncounter = function (party, foes, e, l) { if (this.fightNo === 0) for (const u of party) if (!u.dead && u.hp !== u.maxHp) low++; return re.call(this, party, foes, e, l); };
  try {
    for (let i = 0; i < 4; i++) {
      const r = Tac.runDay({ players: zaki(), encounters: cp(fixture('hard-day.json').encounters).slice(0, 1) }, { seed: 700 + i * 7919, record: true, maxRounds: 6 })[0];
      days++;
      for (const u of r.units) if (u.team === 'party' && r.events[0].state[u.uid].hp !== u.maxHp) frame++;
    }
  } finally { proto.runEncounter = re; }
  check(days === 4 && low === 0, `every party member starts fight 1 with hp = max HP (${low} below, ${days} days)`);
  check(frame === 0, `frame 0 of the replay shows every party member at its full max HP (${frame} shown below)`);
  // an Aid cast in the fight (Zaki's party vs a Mage and 4 Guards, no morning casts: Niko casts Aid at 3rd level; seed 1000 is one where it happens:
  // 1048 was from the drawing-fire term until the Mage's Shield (boss kit self-care) moved play)
  const r = Tac.runDay({ players: zaki(), encounters: [{ monsters: [mon('Mage'), mon('Guard', 4)] }] }, { seed: 1000, record: true, prefightBuffs: false, know: { party: 'learn', foes: 'open' } })[0];
  const aidAt = r.events.findIndex(e => e.kind === 'heal' && /: Aid \(L3\), max HP \+10/.test(e.text));
  check(aidAt > 0, 'the scene casts Aid in the fight (3rd level, +10)');
  if (aidAt > 0) {
    const tgt = r.events[aidAt].target, u = r.units.find(x => x.uid === tgt);
    let st = {}; for (let k = 0; k < aidAt; k++) if (r.events[k].state[tgt]) st = r.events[k].state[tgt];
    const after = r.events[aidAt].state[tgt] || {};
    check(r.units.filter(x => x.team === 'party').every(x => r.events[0].state[x.uid].hp === x.maxHp), 'the unit table holds the max HP the fight started with, so frame 0 is at full HP');
    check(after.maxHp === u.maxHp + 10 && after.hp >= st.hp && after.hp <= after.maxHp, `after the in-fight Aid the frame carries the raised max HP (${st.hp}/${st.maxHp || u.maxHp} -> ${after.hp}/${after.maxHp}) and current HP rose with it`);
    check(r.events[0].state[tgt].maxHp === undefined && after.hp - st.hp === 10, 'current HP rose by the full 10; a frame carries maxHp only once it differs from the fight\'s start (logs without Aid are unchanged)');
  }
}


section('Pre-fight buffs: Mage Armor, Death Ward, the table and morningShare');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['data/party.js', 'js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8') + (f === 'data/party.js' ? ';globalThis.CB = CLASS_BUILDS;' : ''), ctx, { filename: f });
  const build = n => cp(ctx.CB.find(b => b.name === n));
  // the spells as the sheet reader builds them: a Foundry wizard with no armor on
  const fj = JSON.parse(fs.readFileSync(path.join(__dirname, 'sheets/foundry.json'), 'utf8'));
  fj.items.forEach(i => { if (i.type === 'equipment') i.system.equipped = false; });
  ['Mage Armor', 'Aid'].forEach(n => fj.items.push({ name: n, type: 'spell', system: { level: n === 'Aid' ? 2 : 1, preparation: { prepared: true } } }));
  const sheet = ctx.SheetReader.read(JSON.stringify(fj)).player;
  const spellOf = n => (sheet.ext.spellbook.spells || []).find(x => x.name === n);
  const MA = spellOf('Mage Armor');
  check(sheet.ext.unarmored === true && typeof sheet.ext.dexMod === 'number', 'a sheet with no armor worn is marked ext.unarmored with its Dex modifier');
  check(MA && MA.ext.prefight === 'mageArmor' && MA.level === 1 && MA.type === 'buff', 'Mage Armor comes in from a sheet as a pre-fight buff spell (level 1)');
  const DW = { id: 'dw', name: 'Death Ward', level: 4, actionSlot: 0, targets: 1, type: 'buff', target: 'ally', buff: { duration: 'entire encounter' }, ext: { range: 5, prefight: 'deathWard', wtOnly: true } };
  const caster = (spells, slots) => { const c = build('Cleric'); c.ext.spellbook.spells = spells.map(cp); c.ext.spellbook.slots = slots; return c; };
  const mark = (c, dex) => { c.ext = c.ext || {}; c.ext.unarmored = true; c.ext.dexMod = dex; return c; };
  const foe = { id: 'dm', name: 'Dummy', mode: 'custom', hp: 30, AC: 8, saveBonus: 0, count: 1, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 99, target: 'enemy with least HP', ext: { range: 5 } }] };
  const day = (spells, slots) => ({ players: [caster(spells, slots), build('Fighter'), mark(build('Wizard'), 3), mark(build('Rogue'), 4), build('Barbarian')], encounters: [{ monsters: [cp(foe)] }, { monsters: [cp(foe)] }] });
  const run = (d, o) => Tac.runDay(d, Object.assign({ seed: 11, record: true, maxRounds: 6, _keep: true }, o));
  const morning = r => r.events.filter(e => /this morning/.test(e.text || ''));
  const unit = (r, n) => r._sim.units.find(u => u.name === n);
  const L = [4, 3, 2];

  const ma = run(day([MA], L));
  check(morning(ma[0]).length === 1 && /^Cleric cast Mage Armor this morning: Rogue AC 17$/.test(morning(ma[0])[0].text), 'Mage Armor goes on the unarmored target it helps most (Rogue, 13 + Dex 4 = 17 over AC 15): ' + (morning(ma[0])[0] || {}).text);
  check(ma._sim.ac(unit(ma, 'Rogue')) === 17 && ma._sim.ac(unit(ma, 'Wizard')) === 15, 'the AC is still there after fight 2 (buffs reset between fights, the day buff is re-applied), and only the target has it');
  check(morning(ma[1]).length === 0 && unit(ma, 'Cleric').slots[0] === 3, 'it is cast once (one level-1 slot), not recast in fight 2');
  const ineligible = day([MA], L); ineligible.players.forEach(p => { if (p.ext) { delete p.ext.unarmored; } });
  const none = run(ineligible);
  check(morning(none[0]).length === 0 && unit(none, 'Cleric').slots[0] === 4, 'with nobody unarmored (or nobody it would help) Mage Armor is not cast and no slot is spent');
  const armored = day([MA], L); armored.players[3].AC = 17;
  check(morning(run(armored)[0]).every(e => !/Rogue/.test(e.text)), 'Mage Armor skips a target whose AC is already 13 + Dex or better');
  check(morning(run(day([MA], L), { prefightBuffs: false })[0]).length === 0, 'toggle off: no pre-fight spell is cast');

  // morningShare: a part of the caster's slot levels (here 4 + 3x2 + 2x3 = 16)
  check(morning(run(day([MA], L), { morningShare: 0 })[0]).length === 0, 'morningShare 0 casts nothing');
  check(morning(run(day([MA], L), { morningShare: 0.05 })[0]).length === 0, 'a share too small to pay for the spell (0.8 of a slot level) casts nothing');
  check(morning(run(day([MA], L), { morningShare: 0.07 })[0]).length === 1, 'a share that pays for a level-1 slot casts it');
  const aid = spellOf('Aid');
  const both = run(day([aid, MA], L), { morningShare: 0.25 });
  check(morning(both[0]).length === 2 && /Aid/.test(morning(both[0])[0].text) && /Mage Armor/.test(morning(both[0])[1].text), 'with room for both, the one worth more per slot level goes first (Aid, then Mage Armor): ' + morning(both[0]).map(e => e.text.split(' this')[0]).join(' / '));
  check(unit(both, 'Cleric').slots[0] === 3 && unit(both, 'Cleric').slots[1] === 2, 'each takes the lowest slot that works');
  const tight = run(day([aid, MA], L), { morningShare: 0.125 });
  check(morning(tight[0]).length === 1 && /Aid/.test(morning(tight[0])[0].text), 'a share that pays for only one spell leaves the lesser one uncast (2 levels: Aid, no Mage Armor)');
  const noRoom = run(day([aid, MA], [0, 0]));
  check(morning(noRoom[0]).length === 0, 'no slots, no cast, whatever the share');
  // a small pool of high slots (a warlock's two 3rd-level Pact slots: 6 levels, budget floor(0.25 x 6) = 1): the first cast may go past the
  // share when its gain per slot level clears PREFIGHT.minGain (Aid at 3rd: 3 x 10 HP, 10 a level); later casts keep the share rule
  const pact = run(day([aid, MA], [0, 0, 2]));
  check(morning(pact[0]).length === 1 && /^Cleric cast Aid this morning: .* \+10 max HP$/.test(morning(pact[0])[0].text) && unit(pact, 'Cleric').slots[2] === 1,
    'two 3rd-level slots: Aid is cast in the morning at 3rd level (+10), and only one cast goes past the share: ' + (morning(pact[0])[0] || {}).text);
  check(morning(run(day([MA], [0, 0, 2]))[0]).length === 0, 'a weak first cast past the share (Mage Armor in a 3rd-level slot, under minGain a level) is not cast');
  check(morning(run(day([aid], [0, 0, 2]), { morningShare: 0 })[0]).length === 0, 'morningShare 0 still casts nothing');

  // Death Ward: one level-4 slot
  const dw = run(day([DW], [4, 3, 3, 1]), { morningShare: 0.4 });
  check(morning(dw[0]).length === 1 && /^Cleric cast Death Ward this morning: Barbarian warded/.test(morning(dw[0])[0].text), 'Death Ward goes on the target with the most to lose (highest max HP): ' + (morning(dw[0])[0] || {}).text);
  check(morning(run(day([DW], [4, 3, 3, 0]), { morningShare: 1 })[0]).length === 0, 'Death Ward needs a slot of level 4 or more');
  {
    const sim = dw._sim, b = unit(dw, 'Barbarian'), foeU = sim.units.find(u => u.team === 'foes');
    b.dead = false; b.hp = 20; b.deathWard = true; b.deathS = 0;
    sim.damage(foeU, b, 500, {});
    check(!b.dead && b.hp === 1 && b.deathWard === false, 'Death Ward: lethal damage leaves 1 HP, even a massive blow, and the ward is used up');
    sim.damage(foeU, b, 500, {});
    check(b.dead || b.hp === 0, 'the second drop is not caught');
  }
}

} // part zones
if (part('downed')) {
section('AI v2: downed allies (step 2.12)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  // the foes are animals: no interest in the downed, so the party's downed-ally play is what the checks measure
  const foe = (name, hp, count) => ({ id: name, name, mode: 'custom', hp, AC: 12, saveBonus: 0, count, speed: 30, ext: { aiTier: 'animal' }, actions: [{ id: name + '1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '14', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] });
  // a fight stopped at its first turn, set up by hand: the Fighter down at (10,8), foes where the test puts them
  const rig = (party, foes, set) => {
    const players = party.map(build), proto = Tac.Sim.prototype, turn = proto.turn;
    let out = null;
    proto.turn = function (u) { if (!out) { out = this; set(this); } };
    try { Tac.runDay({ players, encounters: [{ monsters: foes }] }, { seed: 7, maxRounds: 1, _keep: true }); } finally { proto.turn = turn; }
    return out;
  };
  const worth = (sim, name, target) => {
    const u = sim.units.find(o => o.name === name), t = sim.units.find(o => o.name === target), a = u.actions.find(x => x.name === 'Healing Word');
    return sim.v2AllyValue(u, a, t, sim.v2Ctx(u, 30));
  };
  const lay = (s, foesAt) => {
    const f = s.units.find(o => o.name === 'Fighter'), c = s.units.find(o => o.name === 'Cleric'), es = s.units.filter(o => o.team === 'foes');
    es.forEach((e, i) => { const p = foesAt[i] || [28, i]; e.x = p[0]; e.y = p[1]; });
    f.x = 10; f.y = 8; c.x = 2; c.y = 8; s.boardChanged(); s.downPC(f);
  };
  const clear = rig(['Fighter', 'Cleric'], [foe('Brute', 60, 3)], s => lay(s, []));
  const alone = worth(clear, 'Cleric', 'Fighter');
  const ringed = worth(rig(['Fighter', 'Cleric'], [foe('Brute', 60, 3)], s => lay(s, [[11, 8], [11, 7], [11, 9]])), 'Cleric', 'Fighter');
  check(alone > ringed && ringed > 0, `a heal on a downed ally is worth less next to three foes (${alone.toFixed(1)} alone, ${ringed.toFixed(1)} ringed)`);
  const f0 = clear.units.find(o => o.name === 'Fighter');
  f0.deathF = 2;
  const close = worth(clear, 'Cleric', 'Fighter');
  check(close > alone, `two failed death saves make it worth more (${alone.toFixed(1)} to ${close.toFixed(1)})`);
  f0.deathF = 0; f0.stable = true; f0.deathS = 3;
  check(worth(clear, 'Cleric', 'Fighter') < alone, 'a stable ally is worth less than a dying one');
  const odds = Tac.deathOdds;
  check(Math.abs(odds(0, 0, 6, 0) - 0.4) < 0.1 && odds(0, 0, 1, 0) === 0 && Math.abs(odds(0, 2, 1, 0) - 0.45) < 1e-9 && odds(3, 0, 6, 0) === 0 && odds(0, 0, 6, 0, true) === 0,
    `death odds: about 40% left alone, 0 after one turn, 45% on the last failure, 0 once stable (${odds(0, 0, 6, 0).toFixed(3)})`);
  // the bonus heal goes out when the action still has a use; the action does not take a slot then
  let healed = 0, chances = 0;
  const proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    if (this.round === 1 && !this._dropped) { this._dropped = true; this.downPC(this.units.find(o => o.name === 'Fighter')); }
    const want = u.name === 'Cleric' && this.alive(u) && this.units.some(o => o.name === 'Fighter' && o.hp <= 0 && !o.dead), before = u.healed;
    if (want && u.concentrating) chances++;                                 // Spirit Guardians is up, so the action has no better slot to use
    turn.call(this, u);
    if (want && u.concentrating && u.healed > before) healed++;
  };
  for (let i = 0; i < 80; i++) Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(build), encounters: [{ monsters: [foe('Brute', 90, 4)] }] }, { seed: 900 + i * 7919 });
  proto.turn = turn;
  check(chances > 5 && healed / chances > 0.5, `Healing Word gets a downed ally up on most turns the Cleric already holds its concentration spell (${healed}/${chances})`);
  // a potion goes to a creature at 0 HP within 5 ft
  const rogue = build('Rogue');
  rogue.ext.resources = Object.assign({}, rogue.ext.resources, { 'Potion of Healing': { uses: 1, reset: 'lr' } });
  rogue.actions.push({ id: 'rg-potion', name: 'Potion of Healing', actionSlot: 1, freq: 'at will', condition: 'ally under half HP', targets: 1, type: 'heal', amount: '2d4 + 2', target: 'ally with the least HP', ext: { range: 5, resource: 'Potion of Healing', potion: true } });
  let fed = 0;
  proto.turn = function (u) { if (!this._dropped) { this._dropped = true; const f = this.units.find(o => o.name === 'Fighter'), r = this.units.find(o => o.name === 'Rogue'); f.x = r.x; f.y = r.y + 1; this.boardChanged(); this.downPC(f); } turn.call(this, u); };
  const rec = [];
  for (let i = 0; i < 12; i++) rec.push(Tac.runDay({ players: [build('Fighter'), cp(rogue), build('Barbarian')], encounters: [{ monsters: [foe('Brute', 60, 3)] }] }, { seed: 300 + i * 7919, record: true }));
  proto.turn = turn;
  for (const res of rec) for (const r of res) if (r.events.some(e => e.kind === 'heal' && /Rogue → Fighter: Potion of Healing/.test(e.text || ''))) fed++;
  check(fed >= 6, `a potion is fed to a downed ally within 5 ft (${fed}/12 days)`);
  // Healing Light: a dice-pool heal is an ordinary heal on v2
  const w = build('Warlock');
  w.actions.push({ id: 'w-hl', name: 'Healing Light', actionSlot: 1, freq: { reset: 'lr', uses: 6 }, condition: 'ally under half HP', targets: 1, type: 'heal', amount: '4d6', target: 'ally with the least HP', ext: { range: 60, pool: { dice: 6, die: 6, maxPer: 4 } } });
  const res = Tac.runDay({ players: [w, build('Fighter')], encounters: [{ monsters: [foe('Brute', 30, 2)] }] }, { seed: 5, _keep: true });
  check(!!res._sim.units.find(o => o.name === 'Warlock').v2P, 'a creature with a dice-pool heal plays the AI');
}

section('AI v2: Revivify (step 2.12)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const foe = (name, hp, count, dmg) => ({ id: name, name, mode: 'custom', hp, AC: 10, saveBonus: 0, count, speed: 30, actions: [{ id: name + '1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(dmg || 2), toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] });
  const cleric = slots => { const c = build('Cleric'); if (slots) c.ext.spellbook.slots = slots; return c; };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  // the Fighter is killed on the first turn of fight `at`
  const killing = (at, fn) => {
    proto.turn = function (u) {
      if (this.fightNo === at && !this._killed) { this._killed = true; const f = this.units.find(o => o.name === 'Fighter'); this.kill(f, null, 'test'); if (fn) fn(this, f); }
      return turn.call(this, u);
    };
  };
  const day = (players, n, o) => Tac.runDay({ players, encounters: Array.from({ length: n }, () => ({ monsters: [foe('Dummy', 12, 2)] })) }, Object.assign({ seed: 21, record: true, _keep: true }, o));
  const fighter = r => r.party.find(p => p.name === 'Fighter');

  check(build('Cleric').ext.spellbook.spells.some(s => s.name === 'Revivify' && s.ext.revivify && s.ext.wtOnly), 'the Life Cleric has Revivify, War Table only');
  killing(0);
  let r = day([cleric(), build('Fighter'), build('Rogue')], 2);
  check(!fighter(r[0]).dead && fighter(r[0]).hp >= 1 && fighter(r[0]).revived === 1 && r[0].events.some(e => e.kind === 'heal' && /Cleric → Fighter: Revivify/.test(e.text || '')), 'a death in fight 1: the Cleric casts Revivify as the fight ends, 1 HP');
  check(r[0].events.findIndex(e => /Revivify/.test(e.text || '') && e.kind === 'heal') < r[0].events.findIndex(e => e.kind === 'end'), 'it shows in the log before the fight ends');
  check(r[1].party.find(p => p.name === 'Fighter').dead === false, 'the Fighter stands in fight 2');
  const slots = r._sim.units.find(u => u.name === 'Cleric').slots;
  check(slots.slice(2).reduce((t, n) => t + n, 0) < 2, `the casting took a 3rd-level slot (${slots})`);

  killing(0);
  r = day([build('Wizard'), build('Fighter'), build('Rogue')], 2);
  check(fighter(r[0]).dead && fighter(r[1]).dead && r[1].party.find(p => p.name === 'Wizard').dead === false, 'no one with Revivify: dead from fight 1 is still dead in fight 2');
  killing(0);
  r = day([cleric([4, 3, 0, 0, 0, 0, 0, 0, 0]), build('Fighter'), build('Rogue')], 2);
  check(fighter(r[0]).dead, 'no 3rd-level slot: no Revivify');
  killing(0, (s) => { s.units.find(o => o.name === 'Cleric').slots = [4, 3, 0, 0, 0, 0, 0, 0, 0]; });
  r = day([cleric(), build('Fighter'), build('Rogue')], 2);
  check(fighter(r[0]).dead, 'slots gone before the end: still dead');

  // the heal paths leave the dead alone, and ordinary heals cannot bring them back
  let probe = {};
  killing(0, (s, f) => {
    const c = s.units.find(o => o.name === 'Cleric'), w = c.actions.find(a => a.name === 'Healing Word'), rv = c.actions.find(a => a.ext && a.ext.revivify), ctx2 = s.v2Ctx(c, 30);
    probe.pool = s.v2PoolFor(c, w, ctx2).includes(f);
    probe.usable = s.usable(c, rv);
    s.heal(c, f, 10, false); probe.dead = f.dead; probe.hp = f.hp;
    probe.duty = s.reviveDuty('party').get(c.uid);
    const fb = c.actions.find(a => a.name === 'Spirit Guardians');
    const res = s.v2Reserve(c);
    probe.n = res && res.n; probe.t = res && res.t.name;
    c.slots = [4, 3, 1, 0, 0, 0, 0, 0, 0];                   // the last slot that casts it
    probe.keepLast = s.v2Pace(c, fb, 3).base;
    c.slots = [4, 3, 2, 0, 0, 0, 0, 0, 0];
    probe.keepSpare = s.v2Pace(c, fb, 3).base;
    probe.low = s.v2Pace(c, c.actions.find(a => a.name === 'Bless'), 1).base;
    c.v2P = Object.assign({}, c.v2P); probe.window = 0;
    const dr = f.diedRound; f.diedRound = s.round - 11; probe.window = !!s.v2Reserve(c); f.diedRound = dr;
    f.dead = false; f.hp = 1; probe.other = !!s.v2Reserve(c); f.dead = true; f.hp = 0;
    // going down costs the actor: the reserve counts, and a touch from the air draws the attack the ground path misses
    c.slots = [4, 3, 1, 0, 0, 0, 0, 0, 0];
    probe.ownKeep = s.v2OwnWorth(c, ctx2); probe.keepWorth = s.v2KeepWorth(c, res);
    f.dead = false; f.hp = 1; probe.ownFree = s.v2OwnWorth(c, ctx2); f.dead = true; f.hp = 0;
    const e = s.units.find(o => o.team !== c.team), hp = c.hp, reach = o => { e.actions[0].ext.range = o; return s.v2Ctx(c, 30).danger; };
    c.fly = 30; c.alt = e.alt = 2; e.x = c.x + 1; e.y = c.y; e.reaction = true;
    probe.altDown = reach(5).altOa(c.x, c.y, 0); probe.altLevel = reach(5).altOa(c.x, c.y, 2);
    c.hp = 100; probe.chanceHigh = s.v2DropChance(c, 4); c.hp = 12; probe.chanceLow = s.v2DropChance(c, 4); c.hp = 5; probe.chanceSure = s.v2DropChance(c, 4);
    c.hp = hp; c.alt = e.alt = 0;
  });
  day([cleric(), build('Fighter'), build('Rogue')], 1);
  check(Math.abs(probe.ownKeep - probe.ownFree - probe.keepWorth) < 1e-6 && probe.keepWorth > 40, `going down costs the Revivify the caster holds (${probe.ownFree.toFixed(1)} + ${probe.keepWorth.toFixed(1)})`);
  check(probe.altDown > 0 && probe.altLevel === 0, `a touch from the air prices the attack for leaving reach by height (${probe.altDown.toFixed(1)}), staying level prices none`);
  check(probe.chanceHigh === 0 && probe.chanceLow > 0 && probe.chanceLow < 1 && probe.chanceSure === 1, `a hit that can't drop it is no risk; one that can scales up to sure (${probe.chanceLow.toFixed(2)})`);
  check(probe.pool === false && probe.usable === false, 'the dead are no target for ordinary heals; Revivify is no turn option');
  check(probe.dead === true && probe.hp === 0, 'a heal does nothing to the dead');
  check(probe.n === 1 && probe.t === 'Fighter' && probe.duty === 1, 'a death makes the caster keep one slot');
  check(probe.keepLast > probe.keepSpare + 40, `taking the last slot that casts it costs the ally's worth (${probe.keepLast.toFixed(1)} against ${probe.keepSpare.toFixed(1)} with one spare)`);
  check(probe.window === false && probe.other === false, 'the reserve goes when the minute is up or the ally is back another way');

  // no death, no reserve; one caster with a single slot and two dead: one comes back
  killing(-1);
  r = day([cleric(), build('Fighter')], 1);
  check(!r[0].events.some(e => /keeps a slot/.test(e.text || '')), 'no reserve without a death');
  proto.turn = function (u) {
    if (!this._killed) { this._killed = true; for (const n of ['Fighter', 'Rogue']) this.kill(this.units.find(o => o.name === n), null, 'test'); }
    return turn.call(this, u);
  };
  r = day([cleric([4, 3, 1, 0, 0, 0, 0, 0, 0]), build('Fighter'), build('Rogue'), build('Barbarian')], 1);
  check(r[0].party.filter(p => p.dead).length === 1 && r[0].party.filter(p => p.revived).length === 1, 'one 3rd-level slot, two dead: one comes back');
  // a caster at 0 HP when the fight ends: an ally wakes it, it casts
  killing(0, (s) => { const c = s.units.find(o => o.name === 'Cleric'); s.downPC(c); });
  const bard = build('Bard');
  r = day([cleric(), build('Fighter'), bard], 1);
  check(!fighter(r[0]).dead && r[0].events.some(e => e.kind === 'heal' && /Bard → Cleric/.test(e.text || '')) && r[0].events.some(e => /Cleric → Fighter: Revivify/.test(e.text || '')), 'a downed caster is woken by an ally with a heal, then casts');
  killing(0, (s) => { const c = s.units.find(o => o.name === 'Cleric'); s.downPC(c); });
  r = day([cleric(), build('Fighter'), build('Rogue')], 1);
  check(fighter(r[0]).dead, 'a downed caster with nobody to wake it casts nothing');
  // a reaction leaves the kept slot alone
  killing(0, (s) => {
    const c = s.units.find(o => o.name === 'Cleric');
    c.actions.push({ id: 'sh', name: 'Shield', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: '1 round', ac: 5 }, _spell: { level: 1 } });
    c.slots = [0, 0, 1, 0, 0, 0, 0, 0, 0]; probe.react = s.usable(c, c.actions[c.actions.length - 1]);
    c.slots = [0, 0, 2, 0, 0, 0, 0, 0, 0]; probe.react2 = s.usable(c, c.actions[c.actions.length - 1]);
  });
  day([cleric(), build('Fighter'), build('Rogue')], 1);
  check(probe.react === false && probe.react2 === true, 'a reaction spell does not take the last slot that casts Revivify');
  proto.turn = turn;
}

section('AI v2: hybrids (step 3a: paladin, ranger, artificer, Eldritch Knight, Arcane Trickster)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const foe = (name, hp, count, dmg, extra) => Object.assign({ id: name, name, mode: 'custom', hp, AC: 12, saveBonus: 1, count, speed: 30, actions: [
    { id: name + '1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(dmg || 6), toHit: 5, target: 'enemy with least HP', ext: { range: 5, damageType: 'bludgeoning' } },
    { id: name + '2', name: 'Sling', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(Math.max(1, (dmg || 6) - 2)), toHit: 4, target: 'enemy with least HP', ext: { range: 60, damageType: 'bludgeoning' } }] }, extra || {});
  const HYB = ['Paladin', 'Ranger', 'Artificer', 'Eldritch Knight', 'Arcane Trickster'];
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  const on = {}, acted = {}, smite = { n: 0, kill: 0 }, hm = { turns: 0, noAtk: 0 };
  for (const cls of HYB) for (const layout of [null, walled]) for (let i = 0; i < 6; i++) {
    const res = Tac.runDay({ players: [build(cls), build('Fighter'), build('Cleric')], encounters: [{ monsters: [foe('Brute', 45, 2, 9), foe('Scrapper', 14, 3, 5)] }, { monsters: [foe('Brute', 45, 3, 9)] }] },
      { seed: 300 + i * 7919, record: true, _keep: true, layouts: layout ? { 0: layout, 1: layout } : undefined });
    const me = res._sim.units.find(u => u.name === cls);
    on[cls] = (on[cls] === undefined ? true : on[cls]) && !!me.v2P;
    for (const r of res) {
      scanRules(r, layout, acc);
      let turn = null, buffHM = false, atk = false;
      const close = () => { if (turn && buffHM) { hm.turns++; if (!atk) hm.noAtk++; } };
      for (const e of r.events) {
        if (e.kind === 'turn') { close(); turn = e.uid === me.uid; buffHM = false; atk = false; }
        if (e.uid !== me.uid) continue;
        if (['attack', 'save', 'heal', 'aoe'].includes(e.kind)) acted[cls] = (acted[cls] || 0) + 1;
        if (['attack', 'save', 'heal', 'aoe'].includes(e.kind)) atk = true;            // the action went somewhere (an attack, or a heal on a downed ally)
        if (e.kind === 'effect' && /fails to climb/.test(e.text || '')) atk = true;    // a failed climb stopped the walk: the dice, not the mark, cost the action
        if (e.kind === 'buff' && /Hunter's Mark/.test(e.text || '')) buffHM = true;
        if (e.kind === 'attack' && /Divine Smite/.test(e.text || '')) smite.n++;
        if (e.kind === 'intent' && /smites to finish/.test(e.text || '')) smite.kill++;
      }
      close();
    }
  }
  check(HYB.every(c => on[c]), 'all five hybrids play the AI: ' + HYB.filter(c => !on[c]).join(', '));
  check(HYB.every(c => acted[c] > 0), 'each of them acts: ' + HYB.map(c => c + ' ' + (acted[c] || 0)).join(', '));
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `hybrids on v2: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides`);
  check(smite.n > 0 && smite.kill > 0, `the Paladin smites on hits (${smite.n} smites, ${smite.kill} to finish a foe)`);
  check(hm.turns > 0 && hm.noAtk === 0, `Hunter's Mark never costs the Ranger its action (${hm.turns} turns with a mark, ${hm.noAtk} with nothing done)`);

  // probes on one Paladin turn: kill-now, knowledge, the Revivify reserve
  const proto = Tac.Sim.prototype, turn = proto.turn;
  const once = (fn) => { proto.turn = function (u) { if (!this._probed && u.name === 'Paladin') { this._probed = true; fn(this, u); } return turn.call(this, u); }; };
  const pal9 = () => {
    const p = build('Paladin');
    p.ext.spellbook.slots = [4, 3, 1, 0, 0, 0, 0, 0, 0];
    p.ext.spellbook.spells.push({ id: 'p9-rev', name: 'Revivify', level: 3, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, revivify: true, wtOnly: true } });
    return p;
  };
  const probe = {};
  for (const know of ['open', 'blind', 'learn']) {
    once((s, u) => {
      const t = s.units.find(o => o.team === 'foes'), sm = u.smiteA;
      probe.L = s.v2CastLevels(u, sm);
      probe.kill = s.v2SmiteBest(u, sm, t, false, 6, 0).v; probe.big = s.v2SmiteBest(u, sm, t, false, 200, 0).v;
      probe.crit = s.v2SmiteBest(u, sm, t, true, 200, 0).v;
      probe['plain-' + know] = s.v2SmiteBest(u, sm, t, false, 30, 0).v;
      t.dmgMods = { resist: [], immune: ['radiant'], vulnerable: [] };
      probe['imm-' + know] = s.v2SmiteBest(u, sm, t, false, 30, 0).v;
      probe.hold = s.v2SmiteHold(u, u.actions.find(a => /Longsword/.test(a.name)), t);
    });
    Tac.runDay({ players: [build('Paladin'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 5, know: { party: know } });
  }
  proto.turn = turn;
  check(probe.L && probe.L.join() === '1,2', `Divine Smite can be cast at each free slot level (${probe.L})`);
  check(probe.kill > probe.big && probe.crit > probe.big, `a smite that finishes a foe, or doubles on a crit, is worth more than one on a fresh foe (${probe.kill.toFixed(1)}, ${probe.crit.toFixed(1)} vs ${probe.big.toFixed(1)})`);
  check(probe['imm-open'] < probe['plain-open'] - 5 && probe['imm-blind'] === probe['plain-blind'] && probe['imm-learn'] === probe['plain-learn'], `radiant immunity: open knows it (${probe['plain-open'].toFixed(1)} → ${probe['imm-open'].toFixed(1)}), blind and learn don't until they see it (${probe['imm-blind'].toFixed(1)}, ${probe['imm-learn'].toFixed(1)} unchanged)`);
  check(probe.hold > 0, `keeping the bonus action for a smite has a value (${probe.hold.toFixed(1)})`);
  // the reserve: with the Fighter dead, the Paladin's last 3rd-level slot keeps the ally's worth, smites leave it, and Revivify comes at the end
  proto.turn = function (u) {
    if (this.fightNo === 0 && !this._killed) { this._killed = true; this.kill(this.units.find(o => o.name === 'Fighter'), null, 'test'); }
    return turn.call(this, u);
  };
  let keep = null;
  const rs = [];
  for (let i = 0; i < 6; i++) {
    const r = Tac.runDay({ players: [pal9(), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 30, 2, 3)] }] }, { seed: 40 + i, record: true, _keep: true });
    rs.push(r);
  }
  once((s, u) => { s.kill(s.units.find(o => o.name === 'Fighter'), null, 'test'); const sm = u.smiteA; keep = { l3: s.v2PaceCost(u, sm, 20, 3), l1: s.v2PaceCost(u, sm, 20, 1), res: s.v2Reserve(u) }; });
  Tac.runDay({ players: [pal9(), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 30, 2, 3)] }] }, { seed: 9 });
  proto.turn = turn;
  check(keep && keep.res && keep.res.n === 1 && keep.l3 > keep.l1 + 40, `a dead ally makes the Paladin keep its 3rd-level slot: a smite at L3 costs ${keep && keep.l3.toFixed(1)}, at L1 ${keep && keep.l1.toFixed(1)}`);
  const l3 = rs.reduce((t, r) => t + r[0].events.filter(e => e.kind === 'attack' && /Divine Smite \(L3\)/.test(e.text || '')).length, 0);
  const rev = rs.filter(r => r[0].events.some(e => e.kind === 'heal' && /Paladin → Fighter: Revivify/.test(e.text || ''))).length;
  check(l3 === 0 && rev === rs.length, `the Paladin smites around the kept slot (${l3} smites at L3) and casts Revivify as each fight ends (${rev} of ${rs.length})`);

  // Lay on Hands: a downed Fighter in fight 1 of 2; the Paladin gets it up and spends this fight's share of the pool, not all of it
  let loh = { up: 0, pts: [], runs: 0 };
  for (let i = 0; i < 8; i++) {
    proto.turn = function (u) {
      if (!this._downed) { this._downed = true; const f = this.units.find(o => o.name === 'Fighter'); f.hp = 0; this.downPC(f); }
      return turn.call(this, u);
    };
    const r = Tac.runDay({ players: [build('Paladin'), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }, { monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 70 + i * 13, record: true });
    proto.turn = turn;
    loh.runs++;
    const ev = r[0].events.find(e => e.kind === 'heal' && /Paladin → Fighter: Lay on Hands/.test(e.text || ''));
    if (ev) { loh.up++; loh.pts.push(+(/\+(\d+) HP/.exec(ev.text) || [0, 0])[1]); }
  }
  check(loh.up >= loh.runs - 1 && loh.pts.every(n => n >= 1 && n < 25), `Lay on Hands lifts the downed Fighter (${loh.up} of ${loh.runs}), spending part of the pool (${loh.pts.join(', ')} HP)`);
  // Lay on Hands never spends more points than the target is missing (a downed ally counts as missing all its HP: a few points stand it up)
  {
    const heal0 = proto.heal, act0 = proto.doAction, rec = [];
    proto.doAction = function (u, a, p) { this._actName = a && a.name; return act0.apply(this, arguments); };
    proto.heal = function (src, tgt, amt, temp) {
      if (this._actName === 'Lay on Hands' && !temp) rec.push({ amt: Math.round(amt), missing: tgt.maxHp - Math.max(0, tgt.hp), down: tgt.hp <= 0, maxHp: tgt.maxHp });
      return heal0.apply(this, arguments);
    };
    for (let i = 0; i < 12; i++) {
      proto.turn = function (u) {
        if (!this._downed) { this._downed = true; const f = this.units.find(o => o.name === 'Fighter'), r = this.units.find(o => o.name === 'Rogue'); r.hp = Math.ceil(r.maxHp * 0.6); if (i % 2) { f.hp = 0; this.downPC(f); } else f.hp = Math.ceil(f.maxHp * 0.3); }
        return turn.call(this, u);
      };
      Tac.runDay({ players: [build('Paladin'), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }, { monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 300 + i * 11 });
      proto.turn = turn;
    }
    proto.heal = heal0; proto.doAction = act0;
    const over = rec.filter(r => r.amt > r.missing), bigDown = rec.filter(r => r.down && r.amt > r.maxHp * 0.5);
    check(rec.length > 0 && over.length === 0 && bigDown.length === 0, `Lay on Hands never spends more than the target is missing (${rec.length} uses, ${over.length} over, ${bigDown.length} past half a downed ally's HP; points ${rec.map(r => r.amt).join(',')})`);
  }
}

section('AI v2: a burn is scored as a burn (Caustic Brew)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const w = cp(ctx.CB.find(b => b.name === 'Wizard'));
  const brew = { level: 1, upcast: '4d4', concentration: true, actionSlot: 0, targets: 2, type: 'atk', dpr: '4d4', toHit: 15, useSaves: true, target: 'enemy with most HP', ext: { range: 30, area: { shape: 'line', size: 30 }, saveAbility: 'dex', dot: { dice: '2d4', upcast: '2d4' }, damageType: 'acid' }, name: 'Brew', id: 'brew' };
  const orb = { level: 1, upcast: '1d8', actionSlot: 0, targets: 1, type: 'atk', dpr: '3d8', toHit: 7, target: 'enemy with most HP', ext: { range: 90, damageType: 'fire' }, name: 'Orb', id: 'orb' };
  w.ext.spellbook.spells = [brew, orb];
  const foe = { id: 'bg', name: 'Bag', mode: 'custom', hp: 200, AC: 12, saveBonus: 0, count: 1, speed: 30, actions: [{ id: 'bg1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 0, target: 'enemy with least HP', ext: { range: 5 } }] };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  let sim = null;
  proto.turn = function () { sim = sim || this; };
  Tac.runDay({ players: [w], encounters: [{ monsters: [foe] }] }, { seed: 3, maxRounds: 1, _keep: true });
  proto.turn = turn;
  const u = sim.units.find(o => o.team === 'party'), t = sim.units.find(o => o.team === 'foes');
  const B = u.actions.find(a => a.name === 'Brew'), O = u.actions.find(a => a.name === 'Orb'), c = sim.v2Ctx(u, 30);
  const val = (a, L, hp, rounds) => { t.hp = hp; c.rounds = rounds; return sim.v2Value(u, Tac.castCopy(a, L), t, c).val; };
  check(val(B, 2, 17, 1) < val(O, 2, 17, 1), 'a foe about to drop: the Orb, not a burn that cannot finish it this turn');
  check(val(B, 2, 200, 1) < val(B, 2, 200, 6) && val(B, 2, 200, 6) > 2.5 * val(B, 2, 200, 2) * 0.6, 'a burn is worth more the longer the fight runs');
  check(val(B, 3, 200, 4) > val(B, 2, 200, 4) * 1.3, 'each slot level adds to the tick');
  check(sim.v2Value(u, Tac.castCopy(B, 2), t, c).pKill === 0, 'no kill term on the cast');
  t.hp = 200; c.rounds = 4; u.concentrating = B.id; c.holdId = null;
  const none = sim.v2Holding(u, c);
  sim.addBuff(t, u, B, { duration: 'entire encounter' }, { dot: '4d4' }); c.holdId = null;
  check(none === 0 && sim.v2Holding(u, c) > 10, 'a running burn counts as what the caster holds');
  u.concentrating = null;
}

section('Relentless Rage: the DC starts again at 10 after a short rest');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const brute = (id, n, dpr) => ({ id, name: 'Brute', type: 'giant', cr: '5', count: n, hp: 30, AC: 10, saveBonus: 0, mode: 'custom', ext: { size: 'Large' },
    actions: [{ id: id + 'a', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr, toHit: 9, target: 'enemy with least HP', ext: { range: 5 } }] });
  const day = rest => { const b = cp(ctx.CB.find(c => c.name === 'Barbarian')), f = cp(ctx.CB.find(c => c.name === 'Fighter')); b.ext.relentlessRage = { hp: 10 }; b.hp = 20;
    return { players: [b, f], encounters: [{ monsters: [brute('b1', 2, '3d8+6')] }, { monsters: [brute('b2', 1, '1')], shortRest: rest }] }; };
  // days where it stood back up in fight 1 (the counter went up), the party won, and fight 2 (one harmless brute) never dropped it
  let rested = 0, restedOk = 0, unrested = 0, unrestedKept = 0;
  for (let i = 0; i < 60; i++) for (const rest of [true, false]) {
    const res = Tac.runDay(day(rest), { seed: 900 + i * 13, record: true, prefightBuffs: false, _keep: true });
    if (res.length < 2 || !res[0].events.some(e => /Relentless Rage keeps it up/.test(e.text || ''))) continue;
    const barb = res._sim.units.find(u => u.name === 'Barbarian'), n = barb.uses.get('__relentless') || 0;
    if (barb.dead) continue;      // the dead do not rest
    if (rest) { rested++; if (n === 0) restedOk++; } else { unrested++; if (n >= 1) unrestedKept++; }
  }
  check(rested >= 3 && restedOk === rested, `after a short rest the Relentless Rage counter is back at 0, so the next save is DC 10 (${restedOk}/${rested} days)`);
  check(unrested >= 3 && unrestedKept === unrested, `without a rest it keeps climbing (${unrestedKept}/${unrested} days)`);
}

} // part downed
if (part('drop')) {
section('A creature that drops loses the rest of its turn');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const zaki = () => cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
  const ACTS = new Set(['attack', 'save', 'heal', 'buff', 'aoe', 'move', 'dash', 'disengage']);
  const foe = (id, hp, count, dmg, extra) => Object.assign({ id, name: id, mode: 'custom', hp, AC: 14, saveBonus: 2, count, speed: 40, actions: [{ id: id + '1', name: 'Rend', actionSlot: 0, freq: 'at will', condition: 'default', targets: 3, type: 'atk', dpr: String(dmg), toHit: 9, target: 'enemy with least HP', ext: { range: 10 } }] }, extra);
  // in any log: nothing done by the actor after it dropped in its own turn
  const afterDrop = res => {
    let n = 0;
    for (const r of res) { let cur = null, fell = false; for (const e of r.events) { if (e.kind === 'turn') { cur = e.uid; fell = false; } else if (e.kind === 'down' && e.uid === cur) fell = true; else if (fell && e.uid === cur && ACTS.has(e.kind) && !/steps back/.test(e.text || '')) n++; } }
    return n;
  };
  let bad = 0, heals = 0;
  for (const know of ['learn', 'open']) for (let i = 0; i < 40; i++) {
    const res = Tac.runDay({ players: zaki(), encounters: [{ monsters: [foe('Wyrm', 150, 2, 12, { ext: { fly: 80 } })] }] }, { seed: 77 + i * 7919, know: { party: know }, record: true });
    bad += afterDrop(res); heals += res.reduce((t, r) => t + r.events.filter(e => e.kind === 'heal').length, 0);
  }
  check(bad === 0 && heals > 10, `Zaki's party against flyers: nothing done after dropping in its own turn (${bad} acts, ${heals} heals seen)`);

  // scripted: the mover is dropped by an opportunity attack partway along its path, or while changing height
  const proto = Tac.Sim.prototype, att = proto.attackOnce;
  let acted = 0, turns = 0;
  const pass = (setup) => {
    const res = [];
    for (let i = 0; i < 10; i++) res.push(Tac.runDay({ players: [build('Cleric'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 200, 2, 9)] }] }, { seed: 400 + i * 7919, record: true, maxRounds: 4 }));
    return res;
  };
  proto.attackOnce = function (e, a, t, o) { if (o && o.oa && t.team === 'party' && t.hp > 0) { const r = att.call(this, e, a, t, o); if (t.hp > 0) { t.hp = 1; this.damage(e, t, 5, {}); } return r; } return att.call(this, e, a, t, o); };
  const scripted = pass();
  proto.attackOnce = att;
  const oaDrops = scripted.reduce((s, res) => s + res.reduce((c, r) => c + r.events.filter(e => e.kind === 'oa').length, 0), 0);
  check(scripted.every(res => afterDrop(res) === 0), `dropped by an opportunity attack mid-move: the turn ends there (${oaDrops} opportunity attacks)`);

  // its own action's side effects: a retaliation that drops it mid-action stops the rest of the turn
  const r2 = []; const dmg = proto.damage;
  proto.damage = function (src, tgt, n, info) { const d = dmg.call(this, src, tgt, n, info); if (src && src.team === 'party' && src === this.current && src.hp > 0 && d > 0) { src.hp = 1; dmg.call(this, tgt, src, 5, {}); } return d; };
  for (let i = 0; i < 12; i++) r2.push(Tac.runDay({ players: [build('Monk'), build('Rogue'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 300, 1, 2)] }] }, { seed: 500 + i * 7919, record: true, maxRounds: 3 }));
  proto.damage = dmg;
  const afterOwnHit = res => { let n = 0; for (const r of res) { let cur = null, fell = false, seen = false; for (const e of r.events) { if (e.kind === 'turn') { cur = e.uid; fell = false; } else if (e.kind === 'down' && e.uid === cur) { fell = true; seen = true; } else if (fell && e.uid === cur && (e.kind === 'heal' || e.kind === 'buff' || e.kind === 'dash' || (e.kind === 'move' && !/steps back/.test(e.text || '')))) n++; } } return n; };
  check(r2.every(res => afterOwnHit(res) === 0), 'dropped by the backlash of its own action: no bonus action, move or Dodge after it');

  // disabled mid-move: alive, but the action is gone
  const r3 = [];
  proto.attackOnce = function (e, a, t, o) { const r = att.call(this, e, a, t, o); if (o && o.oa && t.team === 'party' && t.hp > 0) this.addBuff(t, e, { id: 'stun', name: 'Stunned' }, { duration: '1 round', condition: 'Stunned' }); return r; };
  for (let i = 0; i < 10; i++) r3.push(Tac.runDay({ players: [build('Cleric'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 200, 2, 2)] }] }, { seed: 600 + i * 7919, record: true, maxRounds: 4 }));
  proto.attackOnce = att;
  let stunActs = 0, stunned = 0;
  for (const res of r3) for (const r of res) { let cur = null, hit = false; for (const e of r.events) { if (e.kind === 'turn') { cur = e.uid; hit = false; } else if (e.kind === 'oa' && e.target === cur && r.units.some(u => u.uid === cur && u.team === 'party')) { hit = true; stunned++; } else if (hit && e.uid === cur && ['heal', 'attack', 'save', 'move'].includes(e.kind)) stunActs++; } }
  check(stunned > 0 && stunActs === 0, `stunned by an opportunity attack mid-move: it stops, and no action after it (${stunActs} acts in ${stunned} turns)`);

  // heals: what is rolled stays inside the spell's dice, and the log says what it gave
  const measure = pool => {
    const got = [], inner = proto.doActionInner, heal = proto.heal;
    let act = null;
    proto.doActionInner = function (u, a, plan, opt, targets) { const was = act; act = a; try { return inner.call(this, u, a, plan, opt, targets); } finally { act = was; } };
    proto.heal = function (src, tgt, amt, temp) { const hp = tgt.hp; heal.call(this, src, tgt, amt, temp); if (act && act.name) got.push({ name: act.name, amt, gained: tgt.hp - hp, max: tgt.maxHp, temp }); };
    for (let i = 0; i < 40; i++) {
      const players = zaki();
      if (!pool) for (const p of players) p.actions = p.actions.filter(a => !(a.ext && a.ext.pool));
      Tac.runDay({ players, encounters: [{ monsters: [foe('Wyrm', 200, 2, 12)] }] }, { seed: 900 + i * 7919, record: true });
    }
    proto.doActionInner = inner; proto.heal = heal;
    return got;
  };
  for (const pool of [true, false]) {
    const got = measure(pool), cure = got.filter(g => /^Cure Wounds/.test(g.name));
    const inRange = g => { const L = +(/\(L(\d)\)/.exec(g.name) || [0, 1])[1], dice = 2 * L, mod = 4; return g.amt >= dice + mod && g.amt <= dice * 8 + mod; };
    check(cure.length > 2 && cure.every(inRange), `Cure Wounds stays inside its dice (2d8 per slot level + 4) ${pool ? 'with' : 'without'} a Healing Light pool (${cure.length} heals, top ${Math.max(0, ...cure.map(g => g.amt))})`);
    check(got.every(g => g.temp || g.gained <= g.max), 'no heal gives more than the maximum');
  }
  const capped = Tac.runDay({ players: zaki(), encounters: [{ monsters: [foe('Wyrm', 200, 2, 12)] }] }, { seed: 31, record: true, _keep: true });
  const roster = {}; capped._sim.units.forEach(u => { roster[u.name] = u.maxHp; });
  check(capped.every(r => r.events.filter(e => e.kind === 'heal' && /→ .*, +d+ HP/.test(e.text || '')).every(e => +(/\+(\d+)/.exec(e.text) || [0, 0])[1] <= roster[/→ ([^:]+):/.exec(e.text)[1]])), 'the log gives what a heal restored, never more than a maximum');
}

} // part drop
if (part('tiers')) {
section('Learn: save priors by ability (Adult Red Dragon log)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const T = Tac.AI_BASE.threat, row = T.table[T.table.length - 1];
  check(['str', 'dex', 'con', 'int', 'wis', 'cha'].every(ab => T.table.every((r, i) => typeof r[ab] === 'number' && (!i || r[ab] >= T.table[i - 1][ab]))), 'the threat table has a save column per ability, rising with CR');
  const boss = { id: 'Boss', name: 'Boss', mode: 'custom', hp: 300, AC: 18, saveBonus: 7, count: 1, speed: 30, actions: [{ id: 'b1', name: 'Rend', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '20', toHit: 12, target: 'enemy with least HP', ext: { range: 5 } }] };
  const probe = {}, proto = Tac.Sim.prototype, turn = proto.turn, share = T.saveShare;
  proto.turn = function (u) {
    if (!probe.done && u.team === 'party') {
      probe.done = true;
      const t = this.units.find(o => o.team === 'foes'), k = this.kind(u.team, t);
      const read = () => { k.thAt = -2; k.saveEst = {}; const o = {}; for (const ab of ['str', 'wis', 'int']) o[ab] = this.kSave(u, t, ab); return o; };
      k.thPrior = 19; probe.strong = read();
      k.thPrior = 0.25; probe.weak = read();
      T.saveShare = 0; k.thPrior = 19; probe.off = read(); T.saveShare = share;
      k.thPrior = undefined; k.thAt = -2; k.saveEst = {};
    }
    return turn.call(this, u);
  };
  Tac.runDay({ players: [build('Wizard'), build('Fighter')], encounters: [{ monsters: [boss] }] }, { seed: 4, know: { party: 'learn' } });
  proto.turn = turn;
  check(probe.strong.str > 2 && probe.strong.wis > 2 && probe.strong.str >= probe.weak.str && probe.strong.wis > probe.weak.wis, `an unseen save reads stronger on a strong creature (Str ${probe.strong.str} / ${probe.weak.str}, Wis ${probe.strong.wis} / ${probe.weak.wis})`);
  check(Math.abs(probe.strong.wis - (2 + share * (row.wis - 2))) <= 1, `it moves saveShare of the way to the column (Wis ${probe.strong.wis}, column ${row.wis})`);
  check(probe.off.str === 2 && probe.off.wis === 2 && probe.off.int === 2, 'saveShare 0 is the old +2 prior');
}

section('AI v2: a touch from the air (Adult Red Dragon log, Niko)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const wyrm = { id: 'Wyrm', name: 'Wyrm', mode: 'custom', hp: 200, AC: 15, saveBonus: 2, count: 1, speed: 30, actions: [{ id: 'w1', name: 'Rend', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '6', toHit: 8, target: 'enemy with least HP', ext: { range: 5 } }] };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  // a Cleric flying 30 ft up, hurt, a downed Fighter on the ground below; Cure Wounds is its only heal
  const scene = (far, seed) => {
    let first = false;
    proto.turn = function (u) {
      if (u.name === 'Cleric' && !first) {
        first = true;
        const f = this.units.find(o => o.name === 'Fighter'), w = this.units.find(o => o.name === 'Wyrm');
        f.hp = 0; f.stable = false; f.x = 8 + far; f.y = 6; w.x = 20; w.y = 14;
        u.x = 8; u.y = 5; u.alt = 6; u.fly = 30; u.hp = 12;
        u.actions = u.actions.filter(a => a.type !== 'heal' || a.name === 'Cure Wounds');
      }
      return turn.call(this, u);
    };
    const r = Tac.runDay({ players: [build('Cleric'), build('Fighter')], encounters: [{ monsters: [cp(wyrm)] }] }, { seed, record: true })[0];
    proto.turn = turn;
    let seen = 0, said = null, healed = null;
    for (const e of r.events) {
      if (e.kind === 'turn' && /Cleric/.test(e.text || '') && ++seen > 1) break;
      if (seen !== 1) continue;
      const m = /^Cleric gets (.+) back up with/.exec(e.text || '');
      if (e.kind === 'intent' && m) said = m[1];
      if (e.kind === 'heal' && /^Cleric →/.test(e.text || '') && !healed) healed = /→ ([^:]+):/.exec(e.text)[1];
    }
    return { said, healed };
  };
  const near = [1, 2, 3, 4, 5, 6].map(s => scene(1, s)), far = [1, 2, 3, 4, 5, 6].map(s => scene(5, s));
  check(near.every(o => o.healed === 'Fighter'), `the ally right below: it comes down and the touch heal lands on it (${near.map(o => o.healed).join(', ')})`);
  check(near.concat(far).every(o => !o.said || o.healed === o.said), `no turn says it gets one ally up and heals another (${near.concat(far).filter(o => o.said && o.healed !== o.said).length})`);
  check(far.every(o => o.said === null), 'an ally it cannot get level with this turn is not planned as a touch');
}

section('Reactions that need an attack roll (Uncanny Dodge, Deflect Attacks)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const goliath = { id: 'g', name: 'Goliath', mode: 'custom', hp: 200, AC: 10, count: 1, actions: [{ id: 'g1', name: "Stone's Endurance", actionSlot: 4, type: 'buff', target: 'self', freq: 'at will', buff: { duration: 'until next attack taken', damageReduction: '10' } }] };
  const party = Tac.expandTeam([build('Rogue'), build('Monk'), goliath], 'party', true);
  const foe = Tac.expandTeam([{ id: 'f', name: 'Foe', mode: 'custom', hp: 50, AC: 10, count: 1, actions: [] }], 'foes', false)[0];
  const sim = new Tac.Sim({ width: 12, height: 8, seed: 3 }); sim.units = party.concat([foe]); sim.setTerrain({ cells: {} }); sim.place(party, [foe], {}); sim.units.forEach(u => sim.v2Setup(u));
  const [rogue, monk, gol] = party;
  const hit = (t, info) => { t.hp = t.maxHp = 200; t.reaction = true; return sim.damage(foe, t, 30, info); };
  const A = type => ({ ext: { damageType: type } });
  check(hit(rogue, { attack: true, roll: true, a: A('slashing') }) === 15, 'Uncanny Dodge halves a hit from an attack roll');
  check(hit(rogue, { attack: true, a: A('fire') }) === 30, 'Uncanny Dodge does nothing against a failed save (a breath, a Fireball)');
  check(hit(monk, { attack: true, roll: true, a: A('slashing') }) < 30, 'Deflect Attacks cuts a slashing hit');
  check(hit(monk, { attack: true, roll: true, a: A('fire') }) === 30, 'Deflect Attacks does nothing against a fire ray');
  check(hit(monk, { attack: true, a: A('bludgeoning') }) === 30, 'Deflect Attacks does nothing against save damage');
  check(hit(gol, { attack: true, a: A('fire') }) === 20, "a reaction without limits (Stone's Endurance) still works on save damage");
}

section('AI v2: the ally about to die comes first (Adult Red Dragon log, Faithwalker)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const ogre = { id: 'Ogre', name: 'Ogre', mode: 'custom', hp: 120, AC: 12, saveBonus: 1, count: 1, speed: 30, actions: [{ id: 'o1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '13', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] };
  const proto = Tac.Sim.prototype, turn = proto.turn, probe = {};
  proto.turn = function (u) {
    if (!probe.done && u.name === 'Cleric') {
      probe.done = true;
      const F = this.units.find(o => o.name === 'Fighter'), Wz = this.units.find(o => o.name === 'Wizard'), o = this.units.find(x => x.team === 'foes');
      for (const t of [F, Wz]) { this.downPC(t); t.deathS = 1; }
      u.x = 5; u.y = 5; F.x = 4; F.y = 6; Wz.x = 6; Wz.y = 6; o.x = 15; o.y = 10;
      const c2 = this.v2Ctx(u, 30), cw = Tac.castCopy(u.actions.find(a => a.name === 'Cure Wounds'), 1);
      const val = () => [this.v2AllyValue(u, cw, F, c2), this.v2AllyValue(u, cw, Wz, c2)];
      F.deathF = 1; Wz.deathF = 2; probe.wizNear = val();
      F.deathF = 2; Wz.deathF = 1; probe.fighterNear = val();
      F.deathF = 0; Wz.deathF = 0; probe.even = val();
      const w = u.v2P.w, keep = w.deathNow; w.deathNow = 0; F.deathF = 1; Wz.deathF = 2; probe.off = val(); w.deathNow = keep;
    }
    return turn.call(this, u);
  };
  Tac.runDay({ players: [build('Cleric'), build('Fighter'), build('Wizard')], encounters: [{ monsters: [cp(ogre)] }] }, { seed: 6 });
  proto.turn = turn;
  const f1 = p => p.map(x => x.toFixed(0)).join(' / ');
  check(probe.wizNear[1] > probe.wizNear[0], `the Wizard at two failures comes before the Fighter at one (Fighter / Wizard ${f1(probe.wizNear)})`);
  check(probe.fighterNear[0] > probe.fighterNear[1], `and the other way round, the Fighter at two failures first (${f1(probe.fighterNear)})`);
  check(probe.even[0] > probe.even[1], `with no failures the stronger ally first (${f1(probe.even)})`);
  check(probe.off[0] > probe.off[1], `with the term off (deathNow 0) the stronger ally won whatever the failures (${f1(probe.off)})`);
}

section('Learn: obvious immunities from a name (Adult Red Dragon log)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const beast = (id, name) => ({ id, name, mode: 'custom', hp: 80, AC: 14, count: 1, speed: 30, actions: [{ id: id + '1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '8', toHit: 5, target: 'enemy with least HP', ext: { range: 5 } }] });
  const fire = { ext: { damageType: 'fire' } }, cold = { ext: { damageType: 'cold' } };
  const read = (know, threat) => {
    const out = {}, proto = Tac.Sim.prototype, turn = proto.turn;
    proto.turn = function (u) {
      if (!out.done && u.team === 'party') {
        out.done = true;
        const by = n => this.units.find(o => o.name === n);
        out.red = this.kMult(u, fire, by('Young Red Dragon')); out.redCold = this.kMult(u, cold, by('Young Red Dragon'));
        out.white = this.kMult(u, cold, by('Ancient White Dragon')); out.giant = this.kMult(u, fire, by('Fire Giant')); out.beetle = this.kMult(u, fire, by('Giant Fire Beetle'));
        const k = this.kind(u.team, by('Young Red Dragon')); k.mods = { resist: [], immune: [], vulnerable: [] }; out.seen = this.kMult(u, fire, by('Young Red Dragon')); k.mods = null;
      }
      return turn.call(this, u);
    };
    Tac.runDay({ players: [build('Wizard'), build('Fighter')], encounters: [{ monsters: [beast('r', 'Young Red Dragon'), beast('w', 'Ancient White Dragon'), beast('g', 'Fire Giant'), beast('b', 'Giant Fire Beetle')] }] }, { seed: 2, threat, know: { party: know } });
    proto.turn = turn;
    return out;
  };
  const L = read('learn');
  check(L.red === 0 && L.white === 0 && L.giant === 0, `learn knows a red dragon, a white dragon and a fire giant are immune to their element (${L.red}, ${L.white}, ${L.giant})`);
  check(L.redCold === 1 && L.beetle === 1, 'nothing else: cold on a red dragon, fire on a Giant Fire Beetle');
  check(L.seen === 1, 'what it has seen the kind take wins over the name');
  const B = read('blind'), V1 = read('learn', false);
  check(B.red === 1 && V1.red === 1, 'blind, and the classic reading (threat: false) in learn, do not read names');
}

section('AI v2: breath and cone spacing, priced in damage');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const srd = name => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = s.id + i; }); return m; };
  const proto = Tac.Sim.prototype, turn = proto.turn, W = Tac.AI_BASE.w;
  // the dragon at (12,6); the Wizard and Cleric bunched 3 squares to its right; the Fighter weighs squares
  const probe = (monster, know, fn) => {
    let out = null;
    proto.turn = function (who) {
      if (!out) {     // before the first turn of the fight, whoever's it is
        const u = this.units.find(o => o.name === 'Fighter');
        this._mn = 1; u.v2P = u.v2P || Tac.aiProfile();
        const d = this.units.find(o => o.team === 'foes'), wz = this.units.find(o => o.name === 'Wizard'), cl = this.units.find(o => o.name === 'Cleric');
        d.x = 12; d.y = 6; wz.x = 12 + d.n + 2; wz.y = 6; cl.x = 12 + d.n + 2; cl.y = 7; u.x = 2; u.y = 2; this.boardChanged();
        out = fn(this, u, d);
      }
      return turn.call(this, who);
    };
    try { Tac.runDay({ players: [build('Fighter'), build('Wizard'), build('Cleric')], encounters: [{ monsters: [monster] }] }, { seed: 9, know: { party: know } }); } finally { proto.turn = turn; }
    return out;
  };
  const costs = (S, u, d) => { const dz = S.v2Danger(u, [d], S.units.filter(o => o.team === 'party')); return { join: dz.spacing(12 + d.n + 2, 8), apart: dz.spacing(10, 7), far: dz.spacing(12 + d.n + 12, 7) }; };
  const breath = d => d.actions.find(a => /Breath/.test(a.name));
  const red = srd('Young Red Dragon'), full = Tac.avgDice(breath(red).dpr) * W.areaSave;
  const open = probe(cp(red), 'open', (S, u, d) => { const a = costs(S, u, d); S.spend(d, breath(d)); const b = costs(S, u, d); const v1 = S.kAreas(u, d).length; d.recharge.set(breath(d).id, true); return { a, b, v1 }; });
  // three of us in reach (N = 3): joining the pair makes a group of 3, adding (2·2 + 1) / 3 creatures caught; alone, 1 / 3
  const J = 5 / 3, A1 = 1 / 3;
  check(Math.abs(open.a.join - full * J) < 0.01 && Math.abs(open.a.apart - full * A1) < 0.01, `open: joining the bunch of two in the cone adds 5/3 of a creature caught (${open.a.join.toFixed(1)} HP, one creature ${full.toFixed(1)}); alone on the far side of the dragon, 1/3 (${open.a.apart.toFixed(1)})`);
  check(Math.abs(open.b.join - full * J / 3) < 0.01 && open.v1 === 0, `open: a spent breath is priced at its recharge chance, 1/3 (${open.b.join.toFixed(1)}); the old AI's kAreas still drops it (${open.v1} areas)`);
  const learn = probe(cp(red), 'learn', (S, u, d) => { const a = costs(S, u, d); S.learnAction(d, breath(d)); const b = costs(S, u, d); d.areaUsed = null; const c = costs(S, u, d); return { a, b, c }; });
  check(learn.a.join === 0 && Math.abs(learn.b.join - full * J / 3) < 0.01 && Math.abs(learn.c.join - full * J) < 0.01, `learn: an unseen breath costs nothing (${learn.a.join}); seen used, its recharge chance (${learn.b.join.toFixed(1)}); seen in an earlier fight and not used in this one, all of it (${learn.c.join.toFixed(1)})`);
  // a Huge body: the bunch on its right; a square beside its left side is out of the bunch's cones, one beside the bunch is not
  const adult = srd('Adult Red Dragon');
  const huge = probe(cp(adult), 'open', (S, u, d) => { const dz = S.v2Danger(u, [d], S.units.filter(o => o.team === 'party')); return { left: dz.spacing(4, 7), right: dz.spacing(12 + d.n + 2, 8), n: d.n }; });
  check(huge.n === 3 && huge.right > 0 && Math.abs(huge.left - huge.right / 5) < 0.01, `a Huge dragon (60-ft cone): well to its left, more than half the cone's length from the bunch on its right, costs a fifth of joining the bunch (${huge.left.toFixed(1)} vs ${huge.right.toFixed(1)})`);
  // the weights are plain data; the old count weight is gone
  check(typeof W.areaRisk === 'number' && typeof W.areaSave === 'number' && typeof W.areaUse === 'number' && W.spacing === undefined, 'areaRisk, areaSave and areaUse live in AI_BASE.w; w.spacing is gone');
}

section('AI v2: reactions as a layer (step 3b)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x)), build = n => cp(ctx.CB.find(b => b.name === n));
  const zj = JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')), Z = zj.players || zj;
  const zk = n => cp(Z.find(c => c.name.indexOf(n) === 0));
  const srd = (name, count) => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; }); if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; }); return m; };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  // run fn(sim) before the first turn of a fight, then let the fight play
  const probe = (players, monsters, opts, fn) => {
    let out = null;
    proto.turn = function (who) { if (out === null) { out = fn(this) || true; } return turn.call(this, who); };
    try { Tac.runDay({ players, encounters: [{ monsters }] }, Object.assign({ seed: 9 }, opts || {})); } finally { proto.turn = turn; }
    return out;
  };
  const unit = (S, n) => S.units.find(o => o.name.indexOf(n) === 0);

  // the limit flags are data: Uncanny Dodge needs an attack roll that hit, Deflect Attacks also bludgeoning, piercing or slashing
  const lim = probe([zk('Eldar'), zk('Tacitus'), zk('Kraax')], [srd('Ogre')], null, S => {
    const eld = unit(S, 'Eldar'), tac = unit(S, 'Tacitus'), kr = unit(S, 'Kraax');
    return {
      shield: !!S.reactFind(eld, 'ac', 'hit'), barbsHit: !!S.reactFind(eld, 'barbs', 'hit'), barbsSave: !!S.reactFind(eld, 'barbs', 'save', { roll: false }), counter: !!S.reactFind(eld, 'counter', 'spell', { roll: false }),
      shieldOnSpell: !!S.reactFind(eld, 'ac', 'spell'),
      uncannyRoll: !!S.reactFind(tac, 'cut', 'damage', { roll: true }), uncannySave: !!S.reactFind(tac, 'cut', 'damage', { roll: false }),
      deflectSlash: !!S.reactFind(kr, 'cut', 'damage', { roll: true, type: 'slashing' }), deflectFire: !!S.reactFind(kr, 'cut', 'damage', { roll: true, type: 'fire' }),
    };
  });
  check(lim.shield && lim.barbsHit && lim.barbsSave && lim.counter && !lim.shieldOnSpell, 'Eldar: Shield and Silvery Barbs on a hit, Barbs on a save, Counterspell on a spell, and Shield on nothing else');
  check(lim.uncannyRoll && !lim.uncannySave, 'Uncanny Dodge needs an attack roll that hit');
  check(lim.deflectSlash && !lim.deflectFire, 'Deflect Attacks: slashing yes, fire no');

  // Shield: this hit if the margin is under 5, else only the swings still to come
  const sv = probe([zk('Eldar'), build('Fighter')], [srd('Hill Giant')], null, S => {
    const eld = unit(S, 'Eldar'), g = S.units.find(o => o.team === 'foes'), shield = eld.actions.find(x => x.actionSlot === 4 && x.buff && x.buff.ac !== undefined), a = g.actions.find(x => x.type === 'atk' && x.actionSlot === 0);
    const ac = S.ac(eld), S0 = (m) => ({ att: g, tgt: eld, a, r: 14, d: 14, toHit: 0, total: ac + m, ac, hit: true, crit: false });
    S._strikeBy = null; S._strikesLeft = 0;
    const close = S.reactShieldValue(S0(2), eld, shield), far = S.reactShieldValue(S0(9), eld, shield);
    S._strikeBy = g; S._strikesLeft = 2; const later = S.reactShieldValue(S0(9), eld, shield); S._strikeBy = null; S._strikesLeft = 0;
    return { close, far, later, dmg: S.kHitDmg(eld, g, a) };
  });
  check(sv.close >= sv.dmg - 0.01 && sv.far < sv.dmg * 0.1 && sv.later > sv.far, `Shield is worth the hit when it turns it into a miss (${sv.close.toFixed(1)} of ${sv.dmg.toFixed(1)}), little when the hit would land anyway (${sv.far.toFixed(1)}), more with swings still to come (${sv.later.toFixed(1)})`);

  // Uncanny Dodge: the last swing of a multiattack takes it, the first of three waits for a bigger one
  const cut = probe([zk('Tacitus'), build('Fighter')], [srd('Hill Giant')], null, S => {
    const tac = unit(S, 'Tacitus'), g = S.units.find(o => o.team === 'foes'), x = tac.actions.find(a => a.actionSlot === 4 && a.buff && a.buff.damageTakenMultiplier !== undefined);
    tac.hp = tac.maxHp;
    const res = {};
    for (const left of [0, 1, 2]) { S._strikeBy = g; S._strikesLeft = left; res['l' + left] = S.reactCutNow(tac, x, 20, g, { attack: true, roll: true }); }
    S._strikeBy = g; S._strikesLeft = 5; tac.hp = 15; res.drops = S.reactCutNow(tac, x, 20, g, { attack: true, roll: true });
    S._strikeBy = null; S._strikesLeft = 0;
    return res;
  });
  check(cut.l0 && !cut.l2 && cut.drops, `Uncanny Dodge: used on the last swing (${cut.l0}), held on the first of three (${!cut.l2}), always on a hit that would drop it (${cut.drops})`);

  // Counterspell: a Mage's Fireball is countered when the Con save fails (slot kept), goes off when it passes
  const cs = (forced) => probe([zk('Eldar'), build('Fighter')], [srd('Mage')], { know: { party: 'open' } }, S => {
    const eld = unit(S, 'Eldar'), mage = S.units.find(o => o.team === 'foes'), fb = mage.actions.find(a => a.name.indexOf('Fireball') === 0);
    const before = mage.slots ? mage.slots.slice() : null;
    mage.x = eld.x + 8; mage.y = eld.y; S.boardChanged();
    const real = S.saveRoll; S.saveRoll = function (t, dc, src, ab) { return t === mage && ab === 'con' ? { success: forced === 'pass', total: forced === 'pass' ? 30 : 1 } : real.apply(this, arguments); };
    const slots = eld.slots.slice();
    const done = S.counterCheck(mage, fb, { targets: [eld, unit(S, 'Fighter')] });
    S.saveRoll = real;
    return { done, reaction: eld.reaction, slotsUsed: slots.reduce((t, n, i) => t + n * (i + 1), 0) - eld.slots.reduce((t, n, i) => t + n * (i + 1), 0), innate: !!(fb.ext && fb.ext.innateSpell) };
  });
  const fail = cs('fail'), pass = cs('pass');
  check(fail.innate && fail.done && !fail.reaction && fail.slotsUsed === 3, `Counterspell fizzles a Mage's Fireball on a failed Con save and costs the 3rd-level slot (${fail.slotsUsed})`);
  check(!pass.done && !pass.reaction && pass.slotsUsed === 3, 'a passed save: the spell goes off, the counter still cost its slot and the reaction');

  // blind: Counterspell is read from the caster's damage, not from the spell
  const blind = probe([zk('Eldar'), build('Fighter')], [srd('Mage')], { know: { party: 'blind' } }, S => {
    const eld = unit(S, 'Eldar'), mage = S.units.find(o => o.team === 'foes'), fb = mage.actions.find(a => a.name.indexOf('Fireball') === 0);
    return { blind: S.counterValue(eld, mage, fb, { targets: [eld] }), expectedBlind: S.kDpr(eld, mage) * eld.v2P.react.blindRounds };
  });
  check(Math.abs(blind.blind - blind.expectedBlind) < 1e-9, 'blind Counterspell value = the caster\'s damage × blindRounds');

  // Counterspell rules option (docs/ai-v2.md): 2024 Con save (slot kept) vs 2014 SRD 5.1 (auto-fail to 3rd level, a check above, upcast, slot spent)
  check(new Tac.Sim({ seed: 1 }).rules.counterspell === '2024' && new Tac.Sim({ seed: 1, rules: {} }).rules.counterspell === '2024' && new Tac.Sim({ seed: 1, rules: { counterspell: 'junk' } }).rules.counterspell === '2024' && new Tac.Sim({ seed: 1, rules: { counterspell: '2014' } }).rules.counterspell === '2014', 'rules.counterspell defaults to 2024 (unset, empty, unknown value); 2014 when asked');
  const c14 = (setup) => probe([zk('Eldar'), build('Fighter')], [srd('Mage')], { know: { party: 'open' }, rules: { counterspell: setup.rule } }, S => {
    const eld = unit(S, 'Eldar'), mage = S.units.find(o => o.team === 'foes'), fb = mage.actions.find(a => a.name.indexOf('Fireball') === 0);
    mage.x = eld.x + 8; mage.y = eld.y; S.boardChanged();
    if (setup.level) { fb.ext = Object.assign({}, fb.ext, { innateLevel: setup.level }); }
    if (setup.book) { fb._spell = { level: 3 }; mage.slots = [0, 0, 0, 0, 0, 0, 0, 0, 0]; mage.castLevel = 3; }
    if (setup.fourth) { eld.slots[3] = 1; eld.slotsMax[3] = 1; }
    const bonus = S.counterBonus(eld);
    if (setup.free) S.reactPrice = () => 0;       // the pacing price is its own test; here the rule alone
    if (setup.total !== undefined) S.d20 = function () { return Math.max(1, Math.min(20, setup.total - bonus)); };
    const real = S.saveRoll; S.saveRoll = function (t, dc, src, ab) { return t === mage && ab === 'con' ? { success: setup.save === 'pass', total: setup.save === 'pass' ? 30 : 1 } : real.apply(this, arguments); };
    const slots = eld.slots.slice(), evs = []; const ev = S.ev; S.ev = function (k, tx) { evs.push(tx); return ev.apply(this, arguments); };
    const done = S.counterCheck(mage, fb, { targets: [eld, unit(S, 'Fighter')] });
    S.saveRoll = real; S.ev = ev;
    return { done, reaction: eld.reaction, used: slots.map((n, i) => n - eld.slots[i]), mageSlot3: mage.slots && mage.slots[2], bonus, evs: evs.join(' | ') };
  });
  const k24f = c14({ rule: '2024', save: 'fail', book: true }), k24p = c14({ rule: '2024', save: 'pass' });
  check(k24f.done && k24f.mageSlot3 === 1 && k24f.used[2] === 1, `2024: a failed Con save fizzles the spell and gives the caster's slot back (${k24f.mageSlot3}); the counter's 3rd-level slot is spent`);
  check(!k24p.done && k24p.used[2] === 1, '2024: a passed Con save: the spell goes off, the counter still cost its slot');
  const a14 = c14({ rule: '2014', book: true });
  check(a14.done && a14.used[2] === 1 && a14.mageSlot3 === 0 && /fizzles/.test(a14.evs) && !/check/.test(a14.evs), `2014: a 3rd-level spell fails automatically (no check), the caster's slot is not refunded (${a14.mageSlot3}), the counter's slot is spent`);
  const dc14 = 14, bon = a14.bonus;
  const hit = c14({ rule: '2014', level: 4, total: dc14, free: true }), miss = c14({ rule: '2014', level: 4, total: dc14 - 1, free: true });
  check(hit.done && hit.used[2] === 1 && hit.evs.indexOf('check ' + dc14 + ' vs DC 14') >= 0, `2014: a 4th-level spell, check ${dc14} vs DC 14 (10 + 4) succeeds (bonus ${bon}): ${hit.evs}`);
  check(!miss.done && miss.used[2] === 1 && miss.evs.indexOf('check ' + (dc14 - 1) + ' vs DC 14') >= 0, `2014: check ${dc14 - 1} vs DC 14 fails: the spell goes off and the counter's slot is spent: ${miss.evs}`);
  const up = c14({ rule: '2014', level: 4, total: 2, fourth: true, free: true });
  check(up.done && up.used[3] === 1 && up.used[2] === 0 && /at level 4/.test(up.evs) && !/check/.test(up.evs), `2014: upcast Counterspell at 4th level stops a 4th-level spell with no check (${up.evs})`);

  // Ready: a readied attack strikes the first foe to come into reach, once, on the reaction
  const rd = probe([zk('Kraax'), build('Fighter')], [srd('Ogre')], null, S => {
    const kr = unit(S, 'Kraax'), og = S.units.find(o => o.team === 'foes'), a = kr.actions.find(x => x.actionSlot === 0 && x.type === 'atk' && !x.useSaves);
    kr.x = 10; kr.y = 5; og.x = 10 + 4; og.y = 5; og.n = 1; S.boardChanged();
    kr.readied = { a, round: 1 }; kr.reaction = true;
    const evs = []; const ev = S.ev; S.ev = function (k, t) { evs.push(t); return ev.apply(this, arguments); };
    S.moveAlong(og, [{ x: 13, y: 5 }, { x: 12, y: 5 }, { x: 11, y: 5 }]);
    S.ev = ev;
    return { fired: evs.filter(t => /readied attack/.test(t)).length, reaction: kr.reaction, readied: !!kr.readied };
  });
  check(rd.fired === 1 && !rd.reaction && !rd.readied, 'a readied attack fires once when a foe comes into reach and spends the reaction');
  // Deflect Attacks, redirect: a hit cut to 0 costs a Focus Point and may be sent back at the attacker
  const dfl = (fn) => probe([zk('Kraax'), build('Fighter')], [srd('Ogre')], { know: { party: 'open' } }, fn);
  const rdr = dfl(S => {
    const kr = unit(S, 'Kraax'), og = S.units.find(o => o.team === 'foes'), a = og.actions.find(x => x.type === 'atk' && x.actionSlot === 0 && (x._range || 5) <= 10);
    kr.x = 10; kr.y = 5; og.x = 11; og.y = 5; og.n = 1; S.boardChanged(); kr.reaction = true; kr.hp = kr.maxHp;
    const fp0 = kr.uses.get('res:Focus Points'), hp0 = og.hp, evs = []; const ev = S.ev; S.ev = function (k, t) { evs.push(t); return ev.apply(this, arguments); };
    const real = S.saveRoll; S.saveRoll = function (t, dc, src, ab) { return t === og ? { success: false, total: 1 } : real.apply(this, arguments); };
    const took = S.damage(og, kr, 6, { attack: true, roll: true, a, type: 'slashing' });
    S.ev = ev; S.saveRoll = real;
    return { took, fp: fp0 - kr.uses.get('res:Focus Points'), hurt: hp0 - og.hp, line: evs.some(t => /redirects the blow at/.test(t)), data: !!kr.actions.find(x => x.name === 'Deflect Attacks').ext.react.redirect };
  });
  check(rdr.data && rdr.took === 0 && rdr.fp === 1 && rdr.hurt > 0 && rdr.line, `Deflect Attacks cuts a hit to 0 and redirects it for 1 Focus Point (${rdr.hurt} damage back)`);
  const mk = build('Monk'), df = mk.actions.find(x => x.name === 'Deflect Attacks');
  check(df && df.ext.react.redirect && df.ext.react.redirect.resource === 'Focus Points' && df.ext.react.redirect.dice === '2d8 + 4', 'the Monk build carries the redirect');
  // the whole thing is data: the weights live in AI_BASE.react
  check(typeof Tac.AI_BASE.react.base === 'number' && typeof Tac.AI_BASE.react.luck === 'number' && typeof Tac.AI_BASE.react.readyMelee === 'number', 'reaction weights are plain data in AI_BASE.react');
}

section('AI v2: monster intelligence tiers (phase 4)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const pc = n => cp(ctx.CB.find(c => c.name === n));
  const srd = (name, count, tier) => {
    const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]);
    m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; });
    if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
    if (tier) m.ext.aiTier = tier;
    return m;
  };
  // derivation from the statblock
  const tpl = (name, type, int, wis, ext) => ({ name, type, ext: Object.assign({ scores: { int, wis: wis || 10 } }, ext) });
  const T = Tac.tierOf;
  check(T(srd('Wolf')) === 'animal' && T(srd('Dire Wolf')) === 'animal' && T(srd('Hill Giant')) === 'animal', 'a wolf, a dire wolf and a hill giant are animals (instinct)');
  check(T(tpl('Gelatinous Cube', 'ooze', 1)) === 'mindless' && T(srd('Zombie')) === 'mindless' && T(srd('Stone Golem')) === 'mindless' && T(tpl('Swarm of Rats', 'beast', 2)) === 'mindless', 'an ooze, a zombie, a golem and a swarm are mindless');
  check(T(srd('Mage')) === 'cunning' && T(srd('Assassin')) === 'cunning' && T(srd('Young Green Dragon')) === 'cunning', 'a mage, an assassin and a young dragon (Int 16 and up) are cunning: there is no genius tier (a lich and an adult dragon are bosses: see the boss tier)');
  check(T(srd('Goblin Warrior')) === 'cunning' && T(srd('Knight')) === 'cunning' && T(srd('Hobgoblin Captain')) === 'cunning', 'goblins, knights and hobgoblins are cunning');
  check(T(srd('Wolf', 1, 'cunning')) === 'cunning' && T(srd('Wolf', 1, 'genius')) === 'cunning' && T(tpl('X', 'beast', 3, 10, { aiTier: 'bogus' })) === 'animal', 'ext.aiTier overrides (a saved "genius" reads as cunning); an unknown tier is ignored');
  check(T({ name: 'Old Ogre', type: 'giant', ext: { saves: { int: -3 }, ai: 'regular' } }) === 'animal', 'a saved monster without ability scores reads its Int save');
  const parsed = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'mage-2014.txt'), 'utf8')).monsters[0];
  check(parsed.ext.scores && parsed.ext.scores.int === 17, 'the parser keeps the Int and Wis scores for tiers (ext.scores)');
  // each tier plays on v2
  const party = () => ['Fighter', 'Rogue', 'Cleric', 'Wizard'].map(pc);
  let err = 0;
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  const run = (day, opts) => { try { return Tac.runDay(day, opts); } catch (e) { err++; console.log('  ', e.stack.split('\n').slice(0, 3).join(' ')); return []; } };
  const tiers = Tac.AI_TIERS.tiers, seenTier = {};
  for (const tier of tiers) for (let i = 0; i < 3; i++) {
    const res = run({ players: party(), encounters: [{ monsters: [srd('Wolf', 3, tier), srd('Ogre', 1, tier)] }] }, { seed: 30 + i, record: true, _keep: true });
    for (const r of res) scanRules(r, null, acc);
    if (res._sim) for (const u of res._sim.units) if (u.team === 'foes' && u.tier === tier) seenTier[tier] = (seenTier[tier] || 0) + 1;
  }
  check(tiers.every(t => seenTier[t] > 0) && err === 0, `each tier plays on v2 (${JSON.stringify(seenTier)}), ${err} threw`);
  check(Tac.TIER_PROFILES.mindless.know === 'blind' && !Tac.TIER_PROFILES.genius && Tac.AI_TIERS.tiers.join() === 'mindless,animal,cunning,boss' && Tac.TIER_PROFILES.boss.w.caster > Tac.AI_BASE.w.caster && Tac.TIER_PROFILES.cunning.w.caster === Tac.AI_BASE.w.caster, 'a tier is a profile of plain weights over AI_BASE (nothing names a creature)');
  // a swallower plays the AI like any other monster
  const sw = run({ players: party(), encounters: [{ monsters: [Object.assign(srd('Wolf', 1), { actions: srd('Wolf', 1).actions.concat([{ id: 'swx', name: 'Swallow', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with least HP', ext: { range: 5, swallow: { maxSize: 'Medium' } } }]) })] }] }, { seed: 4, _keep: true });
  check(sw._sim && sw._sim.units.every(u => u.v2P), 'a swallower and the party all play the AI');
  // morale: mindless never flee; animals flee once bloodied and losing
  const fled = (name, tier, N) => {
    let n = 0;
    for (let i = 0; i < N; i++) for (const r of run({ players: party(), encounters: [{ monsters: [srd(name, 4, tier)] }] }, { seed: 500 + i * 13, morale: 'on', record: true })) for (const e of r.events) if (e.kind === 'flee') n++;
    return n;
  };
  const zf = fled('Zombie', null, 10), sf = fled('Skeleton', 'mindless', 8), wm = fled('Wolf', 'mindless', 10), wf = fled('Wolf', null, 10);
  check(zf === 0 && sf === 0 && wm === 0, `mindless creatures never flee (zombies ${zf}, skeletons ${sf}, wolves forced mindless ${wm})`);
  check(wf > 0, `animals flee when bloodied and losing (${wf} flights in 10 wolf fights)`);
  // knowledge: in open mode a mindless or animal creature reads the party as blind, a cunning one as open
  const mk = {}, proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    const f = this.units.find(o => o.team === 'foes');
    if (f && !mk[f.tier]) { const t = this.units.find(o => o.team === 'party'); mk[f.tier] = { m: this.kModeFor(f), max: this.kMax(f, t), realMax: t.maxHp }; }
    return turn.call(this, u);
  };
  for (const tier of tiers) run({ players: party(), encounters: [{ monsters: [srd('Wolf', 2, tier)] }] }, { seed: 8, know: { party: 'learn', foes: 'open' } });
  proto.turn = turn;
  check(mk.mindless && mk.animal && mk.cunning && mk.mindless.m === 'blind' && mk.animal.m === 'blind' && mk.cunning.m === 'open' && mk.cunning.max === mk.cunning.realMax && mk.animal.max !== mk.animal.realMax,
    `open mode: mindless and animal read the party blind (a max HP guess of ${mk.animal && Math.round(mk.animal.max)} for ${mk.animal && mk.animal.realMax}), cunning reads it as it is`);
  // blind and learn: every tier, rules intact
  for (const mode of ['blind', 'learn']) for (const tier of tiers) for (let i = 0; i < 3; i++) {
    for (const r of run({ players: party(), encounters: [{ monsters: [srd('Wolf', 2, tier), srd('Mage', 1, tier)] }] }, { seed: 60 + i, know: { party: mode, foes: mode }, morale: 'on', record: true })) scanRules(r, null, acc);
  }
  check(err === 0, `${err} tiered days threw in open, blind and learn`);
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `tiered monsters: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides`);
  // every SRD monster plays as a tiered v2 creature and finishes a fight
  let srdErr = 0, srdFought = 0;
  for (const s of ctx.M) {
    try {
      const res = Tac.runDay({ players: party(), encounters: [{ monsters: [srd(s.name, 1)] }] }, { seed: 3, know: { party: 'learn', foes: 'blind' }, maxRounds: 6, _keep: true });
      if (res.length && res._sim.units.some(u => u.team === 'foes' && u.tier)) srdFought++;
    } catch (e) { srdErr++; console.log('  ', s.name, e.stack.split('\n').slice(0, 2).join(' ')); }
  }
  check(srdErr === 0, `all ${ctx.M.length} SRD monsters fight with tiers and no error (${srdFought} played)`);
}

} // part tiers
if (part('boss')) {
section('AI v2: the boss tier (phase 4b)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const pc = n => cp(ctx.CB.find(c => c.name === n));
  const prep = (m, id, count, tier) => { m.id = id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = id + i; }); if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = id + 's' + i; }); if (tier) m.ext.aiTier = tier; return m; };
  const srd = (name, count, tier) => { const s = ctx.M.find(m => m.name === name); return prep(cp(Parser.parse(s.text).monsters[0]), s.id, count, tier); };
  const file = (f, tier, hp) => { const m = prep(cp(Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', f), 'utf8')).monsters[0]), f, 1, tier); if (hp) m.hp = hp; return m; };
  const LAIR = '\nLair Actions\nOn initiative count 20 (losing initiative ties), the dragon takes one lair action.\n' +
    'Fire Geyser. Fire bursts from the ground in a 10-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature there must make a DC 15 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much damage on a successful one.\n' +
    'Choking Smoke. Smoke fills a 20-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature in it must succeed on a DC 15 Constitution saving throw or be poisoned until the end of its next turn.\n';
  const lairDragon = hp => { const s = ctx.M.find(m => m.name === 'Adult Red Dragon'), m = prep(cp(Parser.parse(s.text + LAIR).monsters[0]), s.id + '-lair'); m.hp = hp || m.hp; for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.35)); return m; };
  const T = Tac.tierOf;
  // the tier from the statblock
  check(T(srd('Lich')) === 'boss' && T(srd('Adult Red Dragon')) === 'boss', 'the SRD Lich and Adult Red Dragon (legendary actions, Legendary Resistance) are bosses');
  check(T(file('long-homebrew-boss.txt')) === 'boss' && T(file('osric-homebrew.txt')) === 'boss' && T(file('brute-legendary-homebrew.txt')) === 'boss' && T(file('dragon-legendary-2024.txt')) === 'boss', 'the Ember Tyrant, Osric (lair), Grukk (legendary, Int 7) and an Adult Blue Dragon are bosses');
  check(T(file('elparin-homebrew.txt')) === 'boss', 'a creature whose only boss trait is a reaction that acts on a foe (Elparin\'s Procedural Nullification) is a boss');
  check(T({ name: 'Lair keeper', type: 'humanoid', ext: { scores: { int: 10 } }, actions: [{ actionSlot: 3, type: 'atk', name: 'Falling Rocks' }] }) === 'boss' && T({ name: 'Warded', type: 'humanoid', ext: { scores: { int: 10 }, legendaryResistance: 1 }, actions: [] }) === 'boss', 'lair actions alone, or Legendary Resistance alone, make a boss');
  // boss tuning step 3 (docs/ai-v2.md): Legendary Resistance alone stays a boss rule; Fiorenzo (Lucky Seam, no legendary or lair actions) is the test statblock with it
  { const fio = file('fiorenzo.txt'); check(T(fio) === 'boss' && fio.ext.legendaryResistance > 0 && !fio.actions.some(a => a.actionSlot === 2 || a.actionSlot === 3) && T(file('fiorenzo.txt', 'cunning')) === 'cunning',
    'Fiorenzo (Legendary Resistance as Lucky Seam, no legendary or lair actions) is a boss by the rule; Smartness overrides it'); }
  check(['Bandit Captain', 'Knight', 'Gladiator', 'Warrior Veteran', 'Mage', 'Hill Giant', 'Owlbear', 'Young Red Dragon', 'Goblin Boss'].every(n => T(srd(n)) !== 'boss'), 'ordinary monsters are not bosses (Parry is a self buff, not a boss reaction; young dragons have no legendary actions)');
  const nonBoss = ctx.M.filter(s => T(srd(s.name)) === 'boss').map(s => s.name);
  check(nonBoss.join() === 'Adult Red Dragon,Lich', `of the SRD monsters only the Adult Red Dragon and the Lich are bosses (${nonBoss.join(', ')})`);
  check(T(srd('Lich', 1, 'cunning')) === 'cunning' && T(srd('Wolf', 1, 'boss')) === 'boss', 'ext.aiTier overrides the boss rule both ways');
  check(Tac.TIER_PROFILES.boss.boss.legendary === 'weigh' && Tac.AI_BASE.boss.legendary === 'rule' && Tac.AI_BASE.boss.solo === 1 && Tac.AI_BASE.boss.recharge === 0 && ['mindless', 'animal', 'cunning'].every(k => Tac.TIER_PROFILES[k].boss.solo === 1 && Tac.TIER_PROFILES[k].boss.legRes === 'rule'),
    'the boss block is neutral in AI_BASE and every other tier (factors 1, weight 0, old pickers); only the boss profile changes it');
  // boss tuning (docs/ai-v2.md "Boss tuning", step 4): the recharge price is off, a second Legendary Resistance and a kept legendary point are cheaper
  { const Bp = Tac.TIER_PROFILES.boss.boss, S0 = new Tac.Sim({ seed: 1 });
    const breath = { id: 'b', actionSlot: 0, freq: { reset: 'recharge', cooldownRounds: 3 } };
    check(Bp.recharge === 0 && Bp.lrSpare === 0.3 && Bp.legKeep === 0.6 && Bp.solo === 0.25 && Bp.soloOa === 0.5 && S0.bossRecharge({ v2P: { boss: Bp } }, breath, {}) === 0,
      'boss profile: recharge 0 (a recharge ability is not priced), lrSpare 0.3, legKeep 0.6; self-care solo 0.25 / soloOa 0.5 unchanged'); }

  const party = () => ['Fighter', 'Barbarian', 'Cleric', 'Wizard'].map(pc);
  let err = 0;
  const run = (day, opts) => { try { return Tac.runDay(day, opts); } catch (e) { err++; console.log('  ', e.stack.split('\n').slice(0, 3).join(' ')); return []; } };
  // legendary actions (2024: "immediately after another creature's turn"): after any other creature's turn, allies' included, never after its own,
  // one per window, never more points than it has between its own turns (they come back at the start of its turn); it waits as well as spends
  const legCheck = (mk, N, opts, escort) => {
    const out = { uses: 0, holds: 0, badTiming: 0, overspent: 0, lairs: 0, lairNames: new Set(), lairOff: 0, afterAlly: 0, twice: 0, regained: 0 };
    for (let i = 0; i < N; i++) {
      const boss = mk(), cost = {}, max = boss.ext.legendaryActions || 3;
      for (const a of boss.actions) if (a.actionSlot === 2) cost[a.name] = (a.ext && a.ext.legendaryCost) || 1;
      for (const r of run({ players: party(), encounters: [{ monsters: [boss].concat(escort ? [escort()] : []) }] }, Object.assign({ seed: 70 + i * 31, record: true }, opts))) {
        const team = {}; for (const u of r.units) team[u.uid] = u.team;
        let lastTurn = null, spent = 0, prevKind = null, inWindow = 0, fightUses = 0, bossUid = null;
        for (const e of r.events) {
          if (e.kind === 'turn') { lastTurn = e.uid; inWindow = 0; if (e.uid === bossUid) spent = 0; }
          if (e.kind === 'legendary') {
            out.uses++; fightUses++; inWindow++; bossUid = e.uid;
            const nm = (/legendary action: (.*)$/.exec(e.text) || [])[1];
            spent += cost[nm] || 1;
            if (spent > max) out.overspent++;
            if (!lastTurn || lastTurn === e.uid) out.badTiming++;
            else if (team[lastTurn] === team[e.uid]) out.afterAlly++;
            if (inWindow > 1) out.twice++;
          }
          if (e.kind === 'intent' && /holds its legendary actions/.test(e.text)) out.holds++;
          if (e.kind === 'lair') { out.lairs++; out.lairNames.add((/: (.*)$/.exec(e.text) || [])[1]); if (prevKind !== 'round' && prevKind !== 'lair' && prevKind !== 'save' && prevKind !== 'aoe' && prevKind !== 'effect' && prevKind !== 'attack' && prevKind !== 'react' && prevKind !== 'down') out.lairOff++; }
          prevKind = e.kind;
        }
        if (fightUses > max) out.regained++;
      }
    }
    return out;
  };
  const tyr = legCheck(() => { const m = file('long-homebrew-boss.txt', null, 140); for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.4)); return m; }, 6);
  const gru = legCheck(() => file('brute-legendary-homebrew.txt', null, 260), 6);
  check(tyr.uses > 0 && gru.uses > 0 && tyr.badTiming === 0 && gru.badTiming === 0 && tyr.twice + gru.twice === 0, `legendary actions come only after another creature's turn, one per window (Tyrant ${tyr.uses} uses, Grukk ${gru.uses}; ${tyr.badTiming + gru.badTiming} after its own turn, ${tyr.twice + gru.twice} doubled)`);
  check(tyr.overspent === 0 && gru.overspent === 0 && tyr.regained + gru.regained > 0, `legendary actions never spend more points than it has between its own turns (${tyr.overspent + gru.overspent} over), and the points come back at its turn (${tyr.regained + gru.regained} fights with more uses than points)`);
  check(tyr.holds + gru.holds > 0, `a boss sometimes holds its legendary actions for a better moment (${tyr.holds + gru.holds} holds)`);
  // with an escort, the allies' turns are windows too (the rule says another creature, not an enemy); the old picker (forced cunning) as well
  for (const tier of [null, 'cunning']) {
    const esc = legCheck(() => { const m = file('osric-homebrew.txt', tier, 120); for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.4)); return m; }, 5, null, () => srd('Bandit', 4));
    check(esc.afterAlly > 0 && esc.badTiming === 0 && esc.twice === 0 && esc.overspent === 0, `Osric with 4 Bandits (${tier || 'boss'}): legendary actions after an ally's turn too (${esc.afterAlly} of ${esc.uses}), none after its own (${esc.badTiming}), one per window (${esc.twice} doubled), never overspent (${esc.overspent})`);
  }
  // lair actions: used at the top of the round, chosen by value
  const drg = legCheck(() => lairDragon(160), 5);
  check(drg.lairs > 0 && drg.lairOff === 0, `a boss with a lair uses its lair actions at the start of a round (${drg.lairs} uses: ${[...drg.lairNames].join(', ')})`);
  // Legendary Resistance: spent on control, not on a save for half damage (unless failing would drop it); the old rule spends on both
  const lrLog = (legRes, N, fireballs, spare) => {
    const got = { ctl: 0, half: 0, halfLate: 0, drop: 0 }, proto = Tac.Sim.prototype, sr = proto.saveRoll;
    proto.saveRoll = function (t, dc, src, ab, sopt) {
      const s = sr.call(this, t, dc, src, ab, sopt);
      if (s.legendary && t.team === 'foes') {
        const a = this._saveA, b = a && (a.type === 'debuff' ? a.buff : a.riderEffect && a.riderEffect.buff);
        if (b && b.condition && ['Paralyzed', 'Stunned', 'Incapacitated', 'Restrained'].includes(b.condition)) got.ctl++;
        else if ((this._saveDmg || 0) >= t.hp) got.drop++;
        else if (a && a.useSaves && a.halfOnSave) { if (t.hp >= t.maxHp / 2) got.half++; else got.halfLate++; }   // near its end a use kept is worth little (lrHorizon)
      }
      return s;
    };
    for (let i = 0; i < N; i++) {
      // Grukk (Wisdom +0) draws Hold Monster; Osric (Wisdom +8) draws Fireballs from the full spell lists
      const os = fireballs ? file('osric-homebrew.txt', null, 157) : file('brute-legendary-homebrew.txt', null, 260); os.ext.aiProfile = { boss: spare ? { legRes, lrSpare: spare } : { legRes } };
      for (const a of os.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * (fireballs ? 0.3 : 0.4)));
      // the Wizard and the Sorcerer keep Hold Monster (Hold Person for any creature) and their cantrips; the Cleric's Spirit Guardians brings the half-damage saves
      const pl = ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'].map(pc);
      if (!fireballs) for (const p of [pl[1], pl[3]]) {
        p.ext.spellbook.spells = p.ext.spellbook.spells.filter(x => !x.level || /^(Hold Person|Shield)/.test(x.name));
        for (const x of p.ext.spellbook.spells) if (x.name === 'Hold Person') { x.name = 'Hold Monster'; if (x.ext) delete x.ext.targetTypes; }
      }
      run({ players: pl, encounters: [{ monsters: [os] }] }, { seed: 90 + i * 17, record: false });
    }
    proto.saveRoll = sr;
    return got;
  };
  // the price's mechanism at the phase 4b discount (lrSpare 0.6): a use is kept for what is worse than half a Fireball. The tuned profile (lrSpare 0.3,
  // docs/ai-v2.md "Boss tuning") makes the spare uses cheap, so it spends them on big half-damage saves too: bosses measured stronger that way
  const lw = lrLog('weigh', 12), fw = lrLog('weigh', 12, true, 0.6), fo = lrLog('rule', 12, true), ft = lrLog('weigh', 12, true);
  check(lw.ctl > 0 && lw.half === 0, `the boss spends Legendary Resistance on control (Hold Monster: ${lw.ctl}) and not on a save for half damage while above half HP (${lw.half}; ${lw.halfLate} later, ${lw.drop} when failing would drop it)`);
  check(fw.half === 0 && fo.half > 0, `against Fireballs, at lrSpare 0.6 the boss keeps it while above half HP (${fw.half}; ${fw.halfLate} near its end); the old rule spends it there at any HP (${fo.half} above half, ${fo.halfLate} below)`);
  check(ft.half > fw.half, `at the tuned lrSpare 0.3 it spends its spare uses on Fireballs too (${ft.half} above half HP, ${ft.halfLate} below)`);
  // knowledge: in blind and learn a boss reads the party through k* (a guess, not the sheet)
  const mk = {}, proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    const f = this.units.find(o => o.team === 'foes' && o.tier === 'boss'), t = this.units.find(o => o.team === 'party' && o.hp > 0);
    if (f && t) { const m = this.kModeFor(f); mk[m] = mk[m] || { n: 0, offMax: 0, offAc: 0 }; mk[m].n++; if (this.kMax(f, t) !== t.maxHp) mk[m].offMax++; if (this.kAc(f, t) !== t.ac && this.kAc(f, t) !== this.ac(t)) mk[m].offAc++; }
    return turn.call(this, u);
  };
  for (const mode of ['open', 'learn', 'blind']) run({ players: party(), encounters: [{ monsters: [lairDragon(160)] }] }, { seed: 12, know: { party: 'learn', foes: mode } });
  proto.turn = turn;
  check(mk.open && mk.learn && mk.blind && mk.open.offMax === 0 && mk.blind.offMax > 0 && mk.learn.offMax > 0, `a boss reads the party as its mode allows: open the sheet, learn and blind a guess (max HP off the sheet on ${mk.learn && mk.learn.offMax}/${mk.learn && mk.learn.n} learn and ${mk.blind && mk.blind.offMax}/${mk.blind && mk.blind.n} blind turns)`);
  // rules intact: no acts by the dead, no steps into walls, no shots through them; open, learn and blind; with walls
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  const bosses = [() => lairDragon(160), () => { const m = srd('Lich'); m.hp = 110; return m; }, () => file('brute-legendary-homebrew.txt', null, 260), () => file('long-homebrew-boss.txt', null, 140), () => file('osric-homebrew.txt', null, 120)];
  for (const mode of ['open', 'learn', 'blind']) for (let b = 0; b < bosses.length; b++) for (const lay of [null, walled]) {
    const monsters = [bosses[b]()]; if (b === 4) monsters.push(srd('Bandit', 3));
    for (const r of run({ players: party(), encounters: [{ monsters }] }, { seed: 40 + b, know: { party: 'learn', foes: mode }, record: true, layout: lay || undefined, maxRounds: 8 })) scanRules(r, lay, acc);
  }
  check(err === 0, `${err} boss days threw`);
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `bosses: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides (${acc.events} events)`);
  // every boss we ship a statblock for (SRD and test files) parses and fights on the boss tier
  let bErr = 0, bOk = 0;
  const all = ctx.M.filter(s => T(srd(s.name)) === 'boss').map(s => () => srd(s.name)).concat(['long-homebrew-boss.txt', 'osric-homebrew.txt', 'elparin-homebrew.txt', 'brute-legendary-homebrew.txt', 'dragon-legendary-2024.txt', 'adult-red-dragon-2014.txt'].map(f => () => file(f)));
  for (const mk2 of all) {
    try {
      const res = Tac.runDay({ players: party(), encounters: [{ monsters: [mk2()] }] }, { seed: 5, know: { party: 'learn', foes: 'learn' }, maxRounds: 6, _keep: true });
      if (res.length && res._sim.units.some(u => u.team === 'foes' && u.tier === 'boss')) bOk++;
    } catch (e) { bErr++; console.log('  ', e.stack.split('\n').slice(0, 2).join(' ')); }
  }
  check(bErr === 0 && bOk === all.length, `every boss statblock (${all.length}: the SRD ones and the test files) parses and fights on the boss tier (${bOk} on v2, ${bErr} errors)`);
  // ext.aiPlan: authored hints are terms. save: Cinder Storm held until bloodied; open: Terrify (a legendary action is not its turn: Cinder Storm) taken on the first turn
  const planRun = (plan, N) => {
    const got = { early: 0, late: 0, first: 0 }, proto = Tac.Sim.prototype, ev = proto.ev;
    proto.ev = function (kind, text, d) {
      const u = d && this.byId && this.byId[d.uid];
      if (u && u.team === 'foes' && kind === 'aoe' && /Cinder Storm/.test(text || '')) { if (u.hp >= u.maxHp / 2) got.early++; else got.late++; if ((u.fightTurns || 0) <= 1) got.first++; }
      return ev.call(this, kind, text, d);
    };
    for (let i = 0; i < N; i++) {
      const m = file('long-homebrew-boss.txt', null, 140); for (const x of m.actions) if (x.dpr) x.dpr = String(Math.round(Tac.avgDice(x.dpr) * 0.4));
      if (plan) m.ext.aiPlan = plan;
      run({ players: party(), encounters: [{ monsters: [m] }] }, { seed: 300 + i, record: true });
    }
    proto.ev = ev;
    return got;
  };
  const p0 = planRun(null, 8), ps = planRun({ save: [{ action: 'Cinder Storm', until: 'bloodied' }] }, 8);
  check(ps.early < p0.early && ps.late > 0, `ext.aiPlan.save holds Cinder Storm back until bloodied (${ps.early} storms while unhurt with the hint, ${p0.early} without; ${ps.late} after)`);
  check(/scores, aiPlan, hitDice, companion, \.\.\.rest/.test(fs.readFileSync(path.join(ROOT, 'js/forge-format.js'), 'utf8')), 'the day export (exportCreature) leaves ext.aiPlan out, like ext.scores (and ext.companion, the War Table\'s companions)');
}

section('Rules pass: concentration saves use the normal save path');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const wiz = () => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Wizard')))], 'party', true)[0];
  // hold rate of a concentration spell against a hit of `dmg`, with the Wizard's Con save set to `con` and some buffs on it
  const hold = (con, dmg, buffs, n) => {
    const u = wiz(), sim = new Tac.Sim({ seed: 11 }); sim.units = [u]; sim.byId = {}; sim.byId[u.uid] = u;
    u.saves = { con }; u.saveBonus = con; u.conSave = con; u.hp = u.maxHp = 100000;
    let held = 0;
    for (let i = 0; i < n; i++) {
      u.buffs = (buffs || []).map(b => ({ id: b.name, name: b.name, src: 'x', data: Object.assign({}, b.data), expiry: 'entire encounter', concBonus: b.concBonus }));
      u.concentrating = 'spell'; u.hp = u.maxHp;
      sim.damage(u, u, dmg, {});
      if (u.concentrating) held++;
    }
    return held / n;
  };
  const N = 4000;
  const plain = hold(0, 20, null, N), bless = hold(0, 20, [{ name: 'Bless', data: { save: '1d4' } }], N), adv = hold(0, 20, [{ name: 'Edge', data: { condition: 'Saves with Advantage' } }], N);
  const dis = hold(0, 20, [{ name: 'Hex', data: { condition: 'Save with Disadvantage' } }], N);
  check(Math.abs(plain - 0.55) < 0.04, `a +0 Con save holds DC 10 about 55% of the time (${plain.toFixed(3)})`);
  check(Math.abs(bless - 0.675) < 0.04, `Bless adds its 1d4 to the concentration save (${bless.toFixed(3)} held, expect ~0.675)`);
  check(Math.abs(adv - 0.7975) < 0.04 && Math.abs(dis - 0.3025) < 0.04, `advantage and disadvantage apply (${adv.toFixed(3)} with, ${dis.toFixed(3)} with disadvantage; expect 0.80 and 0.30)`);
  check(hold(9, 20, null, 500) === 1 && hold(9, 20, null, 500) >= 0.99, 'a +9 Con save holds a DC 10 every time');
  const h40 = hold(10, 40, null, N), h60 = hold(10, 60, null, N), h400 = hold(10, 400, null, N);
  check(Math.abs(h40 - 0.55) < 0.04 && Math.abs(h60 - 0.05) < 0.03 && Math.abs(h400 - 0.05) < 0.03, `the DC is half the damage (40 → DC 20: ${h40.toFixed(2)}) and stops at 30 (60 and 400 both ${h60.toFixed(2)} / ${h400.toFixed(2)})`);
  const band = hold(0, 20, [{ name: 'Bladesong', data: {}, concBonus: 4 }], N);
  check(Math.abs(band - 0.75) < 0.04, `Bladesong's concentration bonus still counts (${band.toFixed(3)}, expect ~0.75)`);
  const u0 = wiz(), s0 = new Tac.Sim({ seed: 2 }); u0.saves = { con: 3 }; u0.conSave = 3; u0.buffs = [{ id: 'b', name: 'Bless', src: 'x', data: { save: '1d4' } }];
  check(Math.abs(s0.concMod(u0) - 5.5) < 1e-9, `concMod (what the AI estimates with) is the Con bonus plus the buffs' average (${s0.concMod(u0)})`);
  // the save context a damage call sits inside is put back
  const u1 = wiz(), s1 = new Tac.Sim({ seed: 3 }); s1.units = [u1]; s1.byId = {}; s1.byId[u1.uid] = u1; u1.concentrating = 's'; u1.hp = u1.maxHp = 1000;
  s1._saveDmg = 7; s1._saveStakes = 1; s1.damage(u1, u1, 10, {});
  check(s1._saveDmg === 7 && s1._saveStakes === 1, 'a concentration save inside another roll leaves that roll\'s save context alone');
}

section('Rules pass: prone (2024)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const fighter = () => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Fighter')))], 'party', true)[0];
  const mk = (seed) => { const s = new Tac.Sim({ width: 20, height: 10, seed }); const a = fighter(), t = fighter(); t.team = 'foes'; t.uid = 'foe1'; t.baseAC = 12; a.x = 2; a.y = 2; t.x = 3; t.y = 2; s.units = [a, t]; s.byId = { [a.uid]: a, [t.uid]: t }; s.boardChanged(); return { s, a, t }; };
  const prone = (s, u) => s.addBuff(u, u, { id: 'prone', name: 'Prone' }, { duration: 'until it stands up', condition: 'Prone' });
  // stand-up cost
  { const { s, a } = mk(1); a.speed = 30; s.turnSeq = 5;
    prone(s, a);
    check(s.speedOf(a) === 15, `a prone creature plans with half its speed (30 → ${s.speedOf(a)})`);
    check(s.standUp(a) === true && !s.has(a, ['Prone']) && s.speedOf(a) === 15, 'standing up ends Prone and costs half the speed this turn');
    s.turnSeq = 6;
    check(s.speedOf(a) === 30, 'the next turn it has its whole speed back');
    a.speed = 25; prone(s, a); s.turnSeq = 7; s.standUp(a);
    check(s.speedOf(a) === 10, `an odd half rounds the cost up to the next 5 ft (25 ft → ${s.speedOf(a)} left)`);
    const b = mk(2); b.a.speed = 0; prone(b.s, b.a);
    check(b.s.standUp(b.a) === false && b.s.has(b.a, ['Prone']), 'at speed 0 it cannot stand up');
    const c = mk(3); prone(c.s, c.a); c.s.addBuff(c.a, c.t, { id: 'st', name: 'Stun' }, { duration: 'entire encounter', condition: 'Stunned' });
    check(c.s.standUp(c.a) === false && c.s.has(c.a, ['Prone']), 'while incapacitated it cannot stand up');
    const d = mk(4); prone(d.s, d.a); d.a.grappledBy = 'foe1'; d.a.grappleInfo = { escapeDC: 99 };
    check(d.s.standUp(d.a) === false, 'while grappled (speed 0) it cannot stand up');
  }
  // attack rolls: 4000 swings at AC 12 with +7: 0.80 flat, 0.96 with advantage, 0.64 with disadvantage
  const rate = (setup) => { const { s, a, t } = mk(7); setup(s, a, t); s.boardChanged(); const act = a.actions.find(x => x.type === 'atk'); let h = 0; for (let i = 0; i < 4000; i++) if (s.attackRoll(a, t, act, { noReact: true }).hit) h++; return h / 4000; };
  const base = rate(() => {}), proneAtt = rate((s, a) => prone(s, a)), near = rate((s, a, t) => prone(s, t)), far = rate((s, a, t) => { prone(s, t); t.x = 8; });
  check(Math.abs(base - 0.80) < 0.03, `baseline hit rate ${base.toFixed(3)}`);
  check(Math.abs(proneAtt - 0.64) < 0.03, `a prone attacker has disadvantage (${proneAtt.toFixed(3)}, expect 0.64)`);
  check(Math.abs(near - 0.96) < 0.03, `attacks on a prone creature within 5 ft have advantage (${near.toFixed(3)}, expect 0.96)`);
  check(Math.abs(far - 0.64) < 0.03, `…and disadvantage from farther away (${far.toFixed(3)}, expect 0.64)`);
  // the AI's own estimate agrees
  { const { s, a, t } = mk(8), act = a.actions.find(x => x.type === 'atk'), p0 = s.hitChance(a, t, act); prone(s, a); const p1 = s.hitChance(a, t, act);
    check(p1 < p0 - 0.1, `hitChance (what the AI scores with) sees the prone attacker's disadvantage (${p0.toFixed(2)} → ${p1.toFixed(2)})`); }
  // in a fight: a knocked-down creature stands at the start of its turn, once, and the log says so
  { let stood = 0, proneAtTurn = 0;
    const foe = { id: 'f', name: 'Brute', mode: 'custom', hp: 40, AC: 10, saveBonus: 0, count: 1, speed: 30, ext: { size: 'Large' }, actions: [{ id: 'f1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2', toHit: 5, target: 'enemy with least HP', ext: { range: 5 } }] };
    const proto = Tac.Sim.prototype, turn = proto.turn;
    let sim = null;
    proto.turn = function (u) { sim = this; if (u.team === 'party' && this.round === 1 && !u._knocked) { u._knocked = true; this.fallProne(u); } const before = this.has(u, ['Prone']); const r = turn.call(this, u); if (before && !this.has(u, ['Prone'])) stood++; if (this.has(u, ['Prone']) && !this.incap(u)) proneAtTurn++; return r; };
    try { Tac.runDay({ players: [fighter()], encounters: [{ monsters: [foe] }] }, { seed: 3, record: true }); } finally { proto.turn = turn; }
    check(stood === 1 && proneAtTurn === 0, `a creature knocked prone stands when its turn comes and is not prone after it (${stood} stood, ${proneAtTurn} still prone)`);
  }
}

section('Rules pass: the dead do not roll initiative');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const build = n => JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === n)));
  const rat = (id) => ({ id, name: 'Rat', mode: 'custom', hp: 2, AC: 8, saveBonus: 0, count: 2, speed: 20, actions: [{ id: id + '1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 2, target: 'enemy with least HP', ext: { range: 5 } }] });
  const day = names => ({ players: names.map(build), encounters: [{ monsters: [rat('r1')] }, { monsters: [rat('r2')] }, { monsters: [rat('r3')] }] });
  // the Barbarian is struck down in the first round of fight 1
  const proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    if (this.fightNo === 0 && this.round === 1 && u.team === 'foes' && !this._scripted) { this._scripted = true; const b = this.units.find(x => x.name === 'Barbarian'); if (b && !b.dead) { this.kill(b, null, 'scripted'); struck = true; } }
    return turn.call(this, u);
  };
  const inOrder = (r, uid) => r.events[0].order.includes(uid), acted = (r, uid) => r.events.some(e => e.uid === uid && e.kind === 'turn');
  let struck = false, noRez = 0, deadInOrder = 0, deadActed = 0, hasInit = 0, rez = 0, rejoined = 0, startedIn = 0;
  try {
    for (let i = 0; i < 40; i++) {
      // no one to revive them: dead for the rest of the day
      struck = false;
      const a = Tac.runDay(day(['Fighter', 'Barbarian', 'Wizard']), { seed: 50 + i * 31, record: true, prefightBuffs: false });
      if (a.length === 3 && struck) {
        noRez++;
        const bu = a[0].units.find(u => u.name === 'Barbarian').uid;
        if (inOrder(a[0], bu)) startedIn++;
        for (const r of a.slice(1)) { if (inOrder(r, bu) || /Barbarian \d/.test(r.events[0].text)) deadInOrder++; if (acted(r, bu)) deadActed++; if (r.units.find(u => u.name === 'Barbarian').init !== undefined) hasInit++; }
      }
      // a Cleric with Revivify brings them back when the fight is won: they roll again in the next one
      struck = false;
      const b = Tac.runDay(day(['Cleric', 'Fighter', 'Barbarian']), { seed: 50 + i * 31, record: true, prefightBuffs: false });
      if (b.length === 3 && struck && !b[0].party.find(p => p.name === 'Barbarian').dead) {
        rez++;
        const bu = b[1].units.find(u => u.name === 'Barbarian').uid;
        if (inOrder(b[1], bu) && /Barbarian \d/.test(b[1].events[0].text) && acted(b[1], bu)) rejoined++;
      }
    }
  } finally { proto.turn = turn; }
  check(noRez >= 8 && startedIn === noRez, `the Barbarian was alive when fight 1 began, so it is in that initiative line (${startedIn}/${noRez} days)`);
  check(deadInOrder === 0 && deadActed === 0 && hasInit === 0, `dead for the rest of the day: not in the initiative line of the next fights, no turn, no initiative (${deadInOrder} in a line, ${deadActed} turns, ${hasInit} with a roll)`);
  check(rez >= 3 && rejoined === rez, `Revivify after fight 1: the Barbarian rolls and acts in fight 2 (${rejoined} of ${rez} days)`);
}

section('Rules pass: a short rest spends Hit Dice');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const unit = n => Tac.expandTeam([build(n)], 'party', true)[0];
  // the dice a class build carries: the die by class, one per level, the Con modifier
  const dice = n => { const u = unit(n); return u.hd ? `d${u.hd.die}x${u.hd.max}${u.hd.con >= 0 ? '+' : ''}${u.hd.con}` : 'none'; };
  check(['Barbarian', 'Fighter', 'Wizard', 'Cleric', 'Sorcerer'].map(dice).join() === 'd12x5+3,d10x5+3,d6x5+2,d8x5+2,d6x5+2', `class builds: d12 Barbarian, d10 Fighter, d6 Wizard and Sorcerer, d8 Cleric, one per level (${['Barbarian', 'Fighter', 'Wizard', 'Cleric', 'Sorcerer'].map(dice).join(' ')})`);
  // a party member with only a class and level (an older save, the sheets in parties/): dice and Con modifier come from them
  const old = cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players.find(p => /Kraax/.test(p.name)));
  const ou = Tac.expandTeam([old], 'party', true)[0];
  check(!old.ext.hitDice && ou.hd && ou.hd.die === 8 && ou.hd.max === 5 && ou.hd.con === 2, `a monk saved without hitDice gets d8 x5 +2 from its class, level and Con save (${JSON.stringify(ou.hd)})`);
  const bb = build('Barbarian'); delete bb.ext.hitDice;
  check(Tac.expandTeam([bb], 'party', true)[0].hd.con === 3, 'a class with Con save proficiency (Barbarian, +6 save, +3 proficiency) reads back its +3 Con modifier');
  const mon = { id: 'g', name: 'Goblin', mode: 'custom', hp: 7, AC: 15, saveBonus: 0, count: 1, actions: [] };
  check(Tac.expandTeam([mon], 'party', true)[0].hd === null && Tac.expandTeam([build('Fighter')], 'foes', false)[0].hd === null, 'no class, no dice (a monster as a player heals fully, as before); foes have none');
  // the rest itself
  const sim = new Tac.Sim({ seed: 9 }), simFull = new Tac.Sim({ seed: 9, rules: { rest: 'full' } });
  check(sim.rules.rest === 'hitdice' && simFull.rules.rest === 'full' && new Tac.Sim({ rules: { rest: 'x' } }).rules.rest === 'hitdice', "rules.rest defaults to 'hitdice'; 'full' is the old behaviour");
  let okStop = 0, okMin = 0, healed = 0, n = 300;
  for (let i = 0; i < n; i++) {
    const u = unit('Fighter'); u.maxHp = u.hp = 50; u.hp = 10;
    const note = Tac.shortRestHp(u, sim);
    // it stops at full HP or when out of dice, never before
    if (u.hp === u.maxHp ? u.hd.left >= 0 : u.hd.left === 0) okStop++;
    // the fewest dice: the last die is the one that took it to full (the one before it did not)
    const spent = u.hd.max - u.hd.left;
    if (spent >= 1 && spent <= 5 && (u.hp < u.maxHp || (note && new RegExp('^Fighter rests: ' + spent + ' Hit').test(note.text)))) okMin++;
    healed += u.hp - 10;
  }
  check(okStop === n && okMin === n, `the rest spends dice until full or out and no more (${okStop}/${n}, ${okMin}/${n})`);
  // 45/50: one die of d10+3 (4 to 13) is enough nearly always; at 5 HP down it is exactly one die except a 1-in-2 chance that a 4 leaves it short
  let one = 0; for (let i = 0; i < n; i++) { const u = unit('Fighter'); u.maxHp = 50; u.hp = 45; Tac.shortRestHp(u, sim); if (u.hd.left === 4 && u.hp === 50) one++; }
  check(one > n * 0.75, `five points down usually costs one die (${one}/${n})`);
  // out of dice: stays hurt
  { const u = unit('Wizard'); u.maxHp = 100; u.hp = 1; u.hd.left = 1; Tac.shortRestHp(u, sim); check(u.hp < 100 && u.hp >= 1 && u.hd.left === 0, `with one die left a badly hurt wizard stays hurt (${u.hp}/100)`); }
  // 'full' and no dice
  { const u = unit('Fighter'); u.maxHp = 50; u.hp = 3; const note = Tac.shortRestHp(u, simFull); check(u.hp === 50 && u.hd.left === 5 && note === null, "rules 'full' heals fully and spends nothing"); }
  { const u = Tac.expandTeam([cp(mon)], 'party', true)[0]; u.hp = 1; Tac.shortRestHp(u, sim); check(u.hp === u.maxHp, 'a creature with no dice is healed fully'); }
  // down at 0 HP: the dice start from 0
  { const u = unit('Fighter'); u.maxHp = 50; u.hp = -4; Tac.shortRestHp(u, sim); check(u.hp >= 4, 'a creature at 0 HP gets up on its dice'); }
  // a whole day: with a short rest the party meets the second fight less healed than with a full rest, and the log says what was spent
  const foe = (id, hp, dpr) => ({ id, name: id, mode: 'custom', hp, AC: 12, saveBonus: 0, count: 3, speed: 30, actions: [{ id: id + '1', name: 'Slam', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr, toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] });
  const day = () => ({ players: ['Fighter', 'Paladin', 'Cleric', 'Wizard'].map(build), encounters: [{ monsters: [foe('Brute', 50, '20')] }, { monsters: [foe('Thug', 20, '6')], shortRest: true }] });
  let startHd = 0, startFull = 0, lines = 0, days = 0;
  const startHp = res => { const f = res[1].events[0]; return res[0].party.reduce((t, p) => t + Math.max(0, p.dead ? 0 : p.hp), 0); };
  for (let i = 0; i < 30; i++) {
    const a = Tac.runDay(day(), { seed: 700 + i * 13, record: true, prefightBuffs: false }), b = Tac.runDay(day(), { seed: 700 + i * 13, record: true, prefightBuffs: false, rules: { rest: 'full' } });
    if (a.length < 2 || b.length < 2 || !a[0].won || !b[0].won) continue;
    days++;
    // HP on the first event that carries state of fight 2 is simpler to read from the rest lines
    if (a[1].events.some(e => /rests: \d+ Hit Di/.test(e.text || ''))) lines++;
    if (b[1].events.some(e => /rests:/.test(e.text || ''))) startFull++;
    startHd += a[1].events.filter(e => /rests: \d+ Hit Di/.test(e.text || '')).length;
  }
  check(days >= 10 && lines >= days * 0.5 && startFull === 0, `the log names the dice spent at the start of the next fight (${lines}/${days} days have a rest line; none with rules full: ${startFull})`);
  // fight 2 starts with fewer HP than a full rest gives, in the average day
  let hpHd = 0, hpFull = 0, cnt = 0;
  const proto = Tac.Sim.prototype, run = proto.runEncounter;
  let cur = null;
  proto.runEncounter = function (party, foes, enc, layout) { if (this.fightNo === 1) cur.push(party.filter(u => !u.dead).reduce((t, u) => t + u.hp / u.maxHp, 0)); return run.call(this, party, foes, enc, layout); };
  try {
    for (let i = 0; i < 30; i++) {
      cur = []; Tac.runDay(day(), { seed: 700 + i * 13, prefightBuffs: false }); const a = cur[0];
      cur = []; Tac.runDay(day(), { seed: 700 + i * 13, prefightBuffs: false, rules: { rest: 'full' } }); const b = cur[0];
      if (a === undefined || b === undefined) continue;
      cnt++; hpHd += a; hpFull += b;
    }
  } finally { proto.runEncounter = run; }
  check(cnt >= 15 && hpHd < hpFull, `fight 2 starts with less of the party's HP than after a full rest (${(hpHd / cnt).toFixed(2)} vs ${(hpFull / cnt).toFixed(2)} party members' worth, ${cnt} days)`);
}

} // part boss
if (part('custom')) {
section('Pasquale Minuzzi: coin flips, hit riders on a bolt pool, Follow Through, Trained Shooter and Fighter');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const parsedPq = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'pasquale.txt'), 'utf8')).monsters[0];
  const act = re => parsedPq.actions.find(a => re.test(a.name));
  const avg = Tac.avgDice;
  // the statblock, as the parser reads it
  check(parsedPq.AC === 18 && parsedPq.hp === 157 && String(parsedPq.cr) === '10', `Pasquale: AC ${parsedPq.AC}, ${parsedPq.hp} HP, CR ${parsedPq.cr}`);
  const ms = act(/^Multiattack \(3 Stock Strike\)/), mp = act(/^Multiattack \(3 Point-Blank Shot\)/);
  check(ms && ms.targets === 3 && ms.toHit === 8 && !(ms.ext && ms.ext.wtOnly), 'Multiattack: three stock strikes (+8) is the routine');
  check(mp && mp.targets === 3 && mp.toHit === 9 && mp.ext.wtOnly && mp.ext.range === 30, 'Multiattack, "in any combination": three point-blank shots (+9, range 30) is the War Table alternative');
  check(ms && avg(ms.dpr) === 23.5 && ms.ext.bolt && ms.ext.bolt.base === '1d10 + 4' && ms.ext.bolt.dice === '2d6 + 2d6' && /piercing/.test(ms.ext.damageType) && /force/.test(ms.ext.damageType), `Stock Strike: 1d10 + 4 plus Hold the Door's 7 piercing and 7 force = ${ms && avg(ms.dpr)} per hit, base 1d10 + 4`);
  check(mp && avg(mp.dpr) === 19 && mp.ext.bolt && mp.ext.bolt.base === '2d6 + 5' && mp.ext.nearBonus && mp.ext.nearBonus.dice === '1d6' && mp.ext.nearBonus.within === 15, 'Point-Blank Shot: 12 + 7 (its bolt) and +1d6 within 15 ft');
  check(parsedPq.ext.resources && parsedPq.ext.resources['Hammer Bolts'] && parsedPq.ext.resources['Hammer Bolts'].uses === 12 && ms.ext.bolt.resource === 'Hammer Bolts' && mp.ext.bolt.resource === 'Hammer Bolts', 'twelve hammer bolts, one pool both attacks draw on');
  const bb = act(/^Both Barrels/);
  check(bb && bb.freq.reset === 'recharge' && bb.toHit === 16 && bb.ext.saveAbility === 'dex' && bb.ext.area.shape === 'cone' && bb.ext.area.size === 15 && bb.dpr === '7d6' && bb.halfOnSave, 'Both Barrels: recharge, DC 16 Dex, 15-ft cone, 7d6, half on a save');
  const dd = act(/^Double Down/), ci = act(/^Call It/), py = act(/^Parry/);
  check(dd && dd.actionSlot === 1 && dd.ext.coin.p === 0.5 && dd.ext.coin.heads.hitDmg === '2d8' && dd.ext.coin.heads.buff.condition === 'Attacks with Advantage' && dd.ext.coin.tails.buff.condition === 'Attacks with Disadvantage' && dd.ext.coin.heads.lasts === 'turn', 'Double Down: a bonus-action coin, heads advantage and +2d8 force, tails disadvantage, this turn');
  check(ci && ci.actionSlot === 4 && ci.ext.coin.heads.miss === true && ci.ext.coin.tails.buff.condition === 'Attacks with Disadvantage' && ci.ext.coin.tails.lasts === 'next', 'Call It in the Air: a reaction coin, heads the attack misses, tails disadvantage until the end of its next turn');
  check(py && py.actionSlot === 4 && py.buff.ac === 3, 'Parry: +3 AC');
  check(parsedPq.ext.closeShot === true && parsedPq.ext.meleeHitNoOA === true && parsedPq.ext.followThrough && parsedPq.ext.followThrough.dice === '2d6' && parsedPq.ext.followThrough.type === 'bludgeoning', 'Trained Shooter, Trained Fighter and Follow Through are read into ext');
  const bad = (parsedPq._notes || []).filter(n => /isn't modelled|not modelled|nothing the simulator can model/.test(n));
  check(!bad.length, 'no "not modelled" note is left for the traits and actions: ' + bad.join(' | '));
  check(parsedPq.actions.filter(a => a.ext && a.ext.coin).every(a => a.ext.wtOnly), 'the coin abilities are War Table only, so a plain export leaves them out');
  // a creature without any of this reads and exports as before: no stray ext keys
  const gob = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'goblin-2014.txt'), 'utf8')).monsters[0];
  check(!gob.ext.closeShot && !gob.ext.meleeHitNoOA && !gob.ext.followThrough && gob.actions.every(a => !a.ext || (!a.ext.bolt && !a.ext.nearBonus && !a.ext.coin)), 'a goblin has none of the new keys');

  // engine: a small board with Pasquale and a dummy; forced dice where a result must be one thing
  const dummyTpl = () => ({ id: 'tg', name: 'Dummy', mode: 'custom', hp: 5000, AC: 1, saveBonus: 0, count: 1, ext: { size: 'Medium' }, actions: [{ id: 'tg0', name: 'Slash', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } }] });
  const mkSim = seed => {
    const s = new Tac.Sim({ width: 20, height: 10, seed: seed || 3, record: true });
    const m = cp(parsedPq); m.id = 'pq'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'pq' + i; });
    const pq = Tac.expandTeam([m], 'foes', false)[0], tg = Tac.expandTeam([dummyTpl()], 'party', false)[0];
    pq.x = 2; pq.y = 2; tg.x = 3; tg.y = 2; s.units = [pq, tg]; s.byId = { [pq.uid]: pq, [tg.uid]: tg };
    s._last = {}; s.turnSeq = 1; s.current = pq; pq.turnNo = 1; s.boardChanged(); s.units.forEach(u => s.v2Setup(u));
    const g = n => pq.actions.find(a => a.name.indexOf(n) === 0);
    return { s, pq, tg, g };
  };
  const rigged = (s, v) => { const R = () => v; R.d = n => 1 + Math.floor(v * n); s.R = R; };      // v < 0.5 = heads
  const lastAttack = s => s.events.filter(e => e.kind === 'attack').pop();

  // Double Down: heads = advantage and +2d8 force on the next attack roll, tails = disadvantage; either is spent by that roll
  {
    const { s, pq, tg, g } = mkSim(), atk = g('Multiattack (3 Stock');
    rigged(s, 0.1); s.doAction(pq, g('Double Down'), { targets: [pq] });
    check(s.conds(pq).has('Attacks with Advantage') && s.events.some(e => /flips the coin.*heads/.test(e.text)), 'Double Down, heads: advantage on its next attack roll');
    s.d20 = () => 15;
    const r1 = s.attackRoll(pq, tg, atk, {});
    check(r1.adv && r1.coinHit && r1.coinHit.length === 1 && r1.coinHit[0].hitDmg === '2d8', 'the next roll has advantage and carries the +2d8');
    const r2 = s.attackRoll(pq, tg, atk, {});
    check(!r2.adv && !r2.coinHit && !s.conds(pq).has('Attacks with Advantage'), 'it is spent by that one roll');
    // heads damage: the attack's event names Double Down and the target takes at least 2 more
    const a = mkSim(5); rigged(a.s, 0.1); a.s.doAction(a.pq, a.g('Double Down'), { targets: [a.pq] }); a.s.d20 = () => 15; a.pq.uses.set('res:Hammer Bolts', 0);
    a.s.attackOnce(a.pq, a.g('Multiattack (3 Stock'), a.tg, {});
    check(/Double Down/.test(lastAttack(a.s).text) && /hit/.test(lastAttack(a.s).text), 'a hit after heads lists Double Down in the log: ' + lastAttack(a.s).text);
    // tails
    const t = mkSim(); rigged(t.s, 0.9); t.s.doAction(t.pq, t.g('Double Down'), { targets: [t.pq] }); t.s.d20 = () => 15;
    const rt = t.s.attackRoll(t.pq, t.tg, t.g('Multiattack (3 Stock'), {});
    check(t.s.events.some(e => /flips the coin.*tails/.test(e.text)) && rt.dis && !rt.coinHit, 'Double Down, tails: disadvantage on that roll, no extra damage');
    // unused at the end of the turn it goes away
    const u = mkSim(); rigged(u.s, 0.1); u.s.doAction(u.pq, u.g('Double Down'), { targets: [u.pq] }); u.s.endTurn(u.pq);
    check(!u.s.conds(u.pq).has('Attacks with Advantage'), 'Double Down does not carry over to its next turn');
    // seeded: the same seed flips the same coins, and about half are heads
    const tally = seed => { const w = mkSim(seed); let h = 0; const seq = []; for (let i = 0; i < 400; i++) { const f = w.s.coinFlip(w.pq, w.g('Double Down')); if (f.heads) h++; seq.push(f.heads ? 1 : 0); } return { h, seq: seq.join('') }; };
    const t1 = tally(11), t2 = tally(11);
    check(t1.seq === t2.seq && t1.h > 160 && t1.h < 240, `the coin comes from the seeded dice: reproducible (${t1.seq === t2.seq}), ${t1.h}/400 heads`);
  }

  // Call It in the Air, through the reaction layer (v2): heads turns a hit into a miss, tails leaves it and costs a disadvantaged roll; one reaction a round, shared with Parry
  {
    const proto = Tac.Sim.prototype, turn = proto.turn;
    const fighter = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', c); return cp(c.CB.find(b => b.name === 'Fighter')); })();
    const m = cp(parsedPq); m.id = 'pq'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'pq' + i; });
    let out = null;
    proto.turn = function (who) {
      if (out === null) {
        const S = this, pq = S.units.find(o => /Pasquale/.test(o.name)), fi = S.units.find(o => o.team === 'party');
        const big = { id: 'big', name: 'Big swing', actionSlot: 0, type: 'atk', dpr: '6d12', toHit: 40, targets: 1, _range: 5, ext: { range: 5, damageType: 'slashing' } };
        const trial = (v, setup) => { pq.reaction = true; pq.buffs = []; if (setup) setup(); rigged(S, v); S.d20 = () => 19; const r = S.attackRoll(fi, pq, big, {}); return { r, reaction: pq.reaction, dis: S.conds(pq).has('Attacks with Disadvantage'), v2: !!pq.v2P }; };
        const heads = trial(0.1), tails = trial(0.9);
        const twice = trial(0.1, () => { rigged(S, 0.9); S.d20 = () => 19; S.attackRoll(fi, pq, big, {}); pq.buffs = []; pq.reaction = false; });
        const after = trial(0.1, () => { S.reactTake(pq, pq.actions.find(a => /^Parry/.test(a.name)), 0); });
        // the disadvantage lasts to the end of its next turn
        pq.buffs = []; pq.turnNo = 3; pq.reaction = true; rigged(S, 0.9); S.d20 = () => 19; S.attackRoll(fi, pq, big, {});
        const buff = pq.buffs.find(b => b.endTurn !== undefined);
        const endT = buff ? buff.endTurn : null; pq.turnNo = 3; S.endTurn(pq); const keptAt3 = pq.buffs.some(b => b.endTurn !== undefined); pq.turnNo = 4; S.endTurn(pq); const keptAt4 = pq.buffs.some(b => b.endTurn !== undefined);
        out = { heads, tails, twice, after, endT, keptAt3, keptAt4 };
      }
      return turn.call(this, who);
    };
    try { Tac.runDay({ players: [fighter], encounters: [{ monsters: [m] }] }, { seed: 9 }); } finally { proto.turn = turn; }
    check(out && out.heads.v2, 'Pasquale is on v2 here');
    check(out && !out.heads.r.hit && !out.heads.reaction, 'Call It in the Air, heads: the hit becomes a miss and the reaction is spent');
    check(out && out.tails.r.hit && out.tails.dis && !out.tails.reaction, 'tails: the hit lands and he has disadvantage on his next attack roll');
    check(out && out.twice.r.hit && !out.twice.dis, 'a second hit the same round: no second flip (the one reaction was used)');
    check(out && out.after.r.hit && !out.after.dis, 'not available once Parry has taken the reaction');
    check(out && out.endT === 4 && out.keptAt3 === true && out.keptAt4 === false, `the tails disadvantage, flipped after his turn 3, runs to the end of his next turn (dated ${out && out.endT}): still there at the end of turn 3? ${out && out.keptAt3}; at the end of turn 4? ${out && out.keptAt4}`);
  }

  // Follow Through: once per turn, on the second hit on one target
  {
    const { s, pq, tg, g } = mkSim(), ms3 = g('Multiattack (3 Stock');
    s.d20 = () => 15;
    const ft = () => s.events.filter(e => e.kind === 'attack' && /Follow Through/.test(e.text)).length;
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(ft() === 1 && /Follow Through/.test(s.events.filter(e => e.kind === 'attack')[1].text), 'three hits on one target: Follow Through on the second, once');
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(ft() === 1, 'a second routine in the same turn does not trigger it again');
    s.turnSeq++;
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(ft() === 2, 'the next turn it can trigger again');
    // two targets: one hit on each is not two hits on one
    const w = mkSim(), t2 = Tac.expandTeam([dummyTpl()], 'party', false)[0]; t2.uid = 'party:tg:9'; t2.x = 1; t2.y = 2; w.s.units.push(t2); w.s.byId[t2.uid] = t2; w.s.d20 = () => 15; w.s.boardChanged();
    const one = Object.assign({}, w.g('Multiattack (3 Stock'), { targets: 1 });
    w.s.attackOnce(w.pq, one, w.tg, {}); w.s.attackOnce(w.pq, one, t2, {});
    check(!w.s.events.some(e => /Follow Through/.test(e.text || '')), 'one hit on each of two targets does not count');
    w.s.attackOnce(w.pq, one, w.tg, {});
    check(w.s.events.filter(e => /Follow Through/.test(e.text || '')).length === 1, '…the second hit on the first target does');
  }

  // Trained Fighter: no opportunity attack from a creature he has hit with a melee attack this turn, only from that one
  {
    const run = (hitFirst, hitOther) => {
      const { s, pq, tg, g } = mkSim();
      const t2 = Tac.expandTeam([dummyTpl()], 'party', false)[0]; t2.uid = 'party:tg:9'; t2.x = 2; t2.y = 3; s.units.push(t2); s.byId[t2.uid] = t2; s.boardChanged();
      s.d20 = () => 15;
      const one = Object.assign({}, g('Multiattack (3 Stock'), { targets: 1 });
      if (hitFirst) s.attackOnce(pq, one, tg, {});
      if (hitOther) s.attackOnce(pq, one, t2, {});
      s.events.length = 0;
      s.moveAlong(pq, [{ x: 1, y: 1 }]);       // away from both (they stand east and south)
      return s.events.filter(e => e.kind === 'oa').map(e => e.text.split(' takes')[0]);
    };
    const none = run(false, false), one = run(true, false), both = run(true, true);
    check(none.length === 2 && one.length === 1 && both.length === 0, `opportunity attacks as he leaves two creatures: ${none.length} with no hit, ${one.length} after hitting one, ${both.length} after hitting both`);
    const w = mkSim(); w.s.d20 = () => 15; w.s.attackOnce(w.pq, Object.assign({}, w.g('Multiattack (3 Stock'), { targets: 1 }), w.tg, {});
    w.s.turnSeq++; w.s.events.length = 0; w.s.moveAlong(w.pq, [{ x: 1, y: 2 }]);
    check(w.s.events.some(e => e.kind === 'oa'), 'a melee hit on an earlier turn does not count');
  }

  // Trained Shooter: no disadvantage on a ranged attack with a foe within 5 ft
  {
    const { s, pq, tg, g } = mkSim(), pbs = g('Multiattack (3 Point-Blank');
    s.d20 = () => 15;
    const near = s.attackRoll(pq, tg, pbs, { noReact: true });
    pq.closeShot = false;
    const without = s.attackRoll(pq, tg, pbs, { noReact: true });
    check(!near.dis && without.dis, `point-blank, foe adjacent: ${near.dis ? 'disadvantage' : 'no disadvantage'} with Trained Shooter, ${without.dis ? 'disadvantage' : 'none'} without it`);
  }

  // the bolts: one per hit, both attacks draw on the pool, and when it is empty the swing still works without the rider
  {
    const { s, pq, tg, g } = mkSim(), ms3 = g('Multiattack (3 Stock'), pbs = g('Multiattack (3 Point-Blank');
    s.d20 = () => 15;
    const pool = () => pq.uses.get('res:Hammer Bolts');
    check(pool() === 12, 'he starts with twelve bolts');
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(pool() === 9, `three stock strike hits take three bolts (per hit, not per attack): ${pool()} left`);
    s.d20 = () => 1;            // misses
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(pool() === 9, 'a miss fires nothing');
    s.d20 = () => 15;
    s.resolveAttackAction(pq, pbs, [tg], {});
    check(pool() === 6, `point-blank shots draw on the same pool: ${pool()} left`);
    s.resolveAttackAction(pq, ms3, [tg], {}); s.resolveAttackAction(pq, ms3, [tg], {});
    check(pool() === 0, 'six more hits empty it');
    const before = tg.dmgTaken; s.events.length = 0;
    s.resolveAttackAction(pq, ms3, [tg], {});
    const swings = s.events.filter(e => e.kind === 'attack');
    check(pool() === 0 && swings.length === 3 && swings.every(e => /hit/.test(e.text) && !/bolt/.test(e.text)) && tg.dmgTaken > before, 'with no bolts left the swings still hit and deal their base damage, with no bolt');
    // base damage is 1d10 + 4 (5-14), so three swings are 15-42; with the bolts they would be 23 on average more than that
    check(tg.dmgTaken - before >= 15 && tg.dmgTaken - before <= 42, `…and that is 1d10 + 4 a swing (${tg.dmgTaken - before} in all)`);
  }

  // damage within 15 ft: Point-Blank Shot's extra 1d6
  {
    const dmgAt = dist => { const { s, pq, tg, g } = mkSim(21); pq.uses.set('res:Hammer Bolts', 0); tg.hp = tg.maxHp = 1e7; tg.x = pq.x + dist / 5; s.boardChanged(); s.d20 = () => 15; const one = Object.assign({}, g('Multiattack (3 Point-Blank'), { targets: 1 }); let t = 0; for (let i = 0; i < 600; i++) { const b = tg.dmgTaken; s.attackOnce(pq, one, tg, {}); t += tg.dmgTaken - b; } return t / 600; };
    const near = dmgAt(10), far = dmgAt(20);
    check(Math.abs((near - far) - 3.5) < 0.6, `a point-blank shot does ${near.toFixed(1)} at 10 ft and ${far.toFixed(1)} at 20 ft (1d6 = 3.5 more near)`);
    const { s, pq, tg, g } = mkSim(), pbs1 = Object.assign({}, g('Multiattack (3 Point-Blank'), { targets: 1 });
    const eNear = s.expected(pq, pbs1, tg); tg.x = pq.x + 4; s.boardChanged(); const eFar = s.expected(pq, pbs1, tg);
    check(eNear > eFar + 2, `the AI's own estimate counts it only up close (${eNear.toFixed(1)} vs ${eFar.toFixed(1)})`);
  }

  // v2 values a coin like any bonus option: positive with a foe in reach; a creature with no coin gets none of this
  {
    const proto = Tac.Sim.prototype, turn = proto.turn;
    const m = cp(parsedPq); m.id = 'pq'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'pq' + i; });
    const fighterTpl = { id: 'f', name: 'Fighter', hp: 60, AC: 16, saveBonus: 3, count: 1, ext: {}, actions: [{ id: 'f0', name: 'Sword', actionSlot: 0, freq: 'at will', condition: 'default', targets: 2, type: 'atk', dpr: '1d8 + 4', toHit: 6, target: 'enemy with most HP', ext: { range: 5 } }] };
    let out = null;
    proto.turn = function (who) {
      if (out === null) {
        const S = this, pq = S.units.find(o => /Pasquale/.test(o.name)), fi = S.units.find(o => o.team === 'party');
        fi.x = pq.x + 1; fi.y = pq.y; S.boardChanged();
        const dd = pq.actions.find(a => /^Double Down/.test(a.name)), ctx = S.v2Ctx(pq, 0);
        out = { v: S.v2SelfValue(pq, dd, ctx), none: S.v2CoinValue(pq, Object.assign({}, dd, { ext: { coin: { p: 0.5 } } }), ctx), pre: !!S.v2Bonus(pq, 'pre') && S.v2Bonus(pq, 'pre').a === dd };
      }
      return turn.call(this, who);
    };
    try { Tac.runDay({ players: [fighterTpl], encounters: [{ monsters: [m] }] }, { seed: 4 }); } finally { proto.turn = turn; }
    check(out && out.v > 0 && out.none === 0, `Double Down is worth ${out && out.v.toFixed(1)} points beside a foe, and a coin with no outcomes is worth ${out && out.none}`);
    check(out && out.pre === false, 'it is not taken before moving (a coin is flipped with the other bonus options)');
  }
}

section('Elia Dantes: Chain Bolts (speed halved), Push Your Luck, the burst routine, Tight Grouping');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const avg = Tac.avgDice;
  const parsedEl = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'elia.txt'), 'utf8')).monsters[0];
  const act = re => parsedEl.actions.find(a => re.test(a.name));
  check(parsedEl.AC === 16 && parsedEl.hp === 165 && String(parsedEl.cr) === '7', `Elia: AC ${parsedEl.AC}, ${parsedEl.hp} HP, CR ${parsedEl.cr}`);
  const m4 = act(/^Multiattack \(4 Carabina\)/), m31 = act(/^Multiattack \(3 Carabina, 1 Burst\)/), bk = act(/^Brass Knuckles/);
  check(m4 && m4.targets === 4 && m4.toHit === 7 && m4.dpr === '1d8 + 4' && m4.ext.range === 100 && !m4.ext.wtOnly, 'Multiattack: four carabina attacks (+7, 1d8 + 4, range 100) is the routine');
  check(m31 && m31.targets === 4 && m31.ext.wtOnly && m31.ext.seq && m31.ext.seq.length === 4 && m31.ext.seq.slice(0, 3).every(s => s.dpr === '1d8 + 4') && m31.ext.seq[3].dpr === '3d8 + 4' && m31.ext.seq.every(s => s.toHit === 7),
    '"One of them can be a burst": the routine with three carabina swings and a 3d8 + 4 burst (+7), War Table alternative');
  check(m31 && Math.abs(m31.dpr - (3 * avg('1d8 + 4') + avg('3d8 + 4')) / 4) < 0.01, 'the burst routine\'s dpr is the average swing (10.75)');
  check(!act(/^Burst$/) && !act(/^Carabina$/), 'the Burst and Carabina actions are folded into the routines');
  check(bk && bk.toHit === 5 && bk.dpr === '1d4 + 2' && bk.ext.range === 5, 'Brass Knuckles: +5, 1d4 + 2, melee');
  check(parsedEl.ext.resources && parsedEl.ext.resources['Chain Bolts'] && parsedEl.ext.resources['Chain Bolts'].uses === 12 && [m4, m31].every(a => a.ext.bolt && a.ext.bolt.resource === 'Chain Bolts' && a.ext.bolt.effect.slowHalf === true && a.ext.bolt.base === undefined),
    'Chain Bolts: a pool of 12; every carabina and burst hit takes one and halves speed (no damage rider)');
  check(parsedEl.ext.pushLuck && parsedEl.ext.pushLuck.dice === '1d4', 'Push Your Luck: ext.pushLuck 1d4');
  check(parsedEl.ext.followThrough && parsedEl.ext.followThrough.dice === '3d6' && parsedEl.ext.followThrough.type === 'piercing', 'Tight Grouping: ext.followThrough 3d6 piercing');
  const badEl = (parsedEl._notes || []).filter(n => /isn't modelled|not modelled|nothing the simulator can model/.test(n));
  check(!badEl.length, 'no "not modelled" note is left for Elia: ' + badEl.join(' | '));
  check((parsedEl._notes || []).some(n => /unlimited/.test(n)) && (parsedEl._notes || []).some(n => /doesn't say which attacks/.test(n)), 'the notes say ammunition is unlimited and that every ranged hit is assumed to fire a bolt');
  // "one of them can be a …" is general: a plain statblock with the phrase gets the swapped routine, and one without it none
  const wolf = Parser.parse('Test Archer\nMedium humanoid, any alignment\nArmor Class 14\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 14 (+2) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\nMultiattack. The archer makes two bow attacks. One of them can be a power shot.\nBow. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target. Hit: 5 (1d6 + 2) piercing damage.\nPower Shot. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target. Hit: 9 (2d6 + 2) piercing damage.\n').monsters[0];
  check(wolf.actions.some(a => /^Multiattack \(1 Bow, 1 Power Shot\)/.test(a.name) && a.ext.seq && a.ext.seq.length === 2) && wolf.actions.some(a => /^Multiattack \(2 Bow\)/.test(a.name)), 'a statblock that says "one of them can be a power shot" gets both routines');
  const gob = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'goblin-2014.txt'), 'utf8')).monsters[0];
  check(!gob.ext.pushLuck && gob.actions.every(a => !a.ext || (!a.ext.seq && !(a.ext.bolt && a.ext.bolt.effect))), 'a goblin has none of the new keys');

  // engine: Elia and a dummy, forced dice
  const dummyTpl = () => ({ id: 'tg', name: 'Dummy', mode: 'custom', hp: 5000, AC: 1, saveBonus: 0, count: 1, ext: { size: 'Medium' }, actions: [{ id: 'tg0', name: 'Slash', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d4', toHit: 0, target: 'enemy with most HP', ext: { range: 5, damageType: 'slashing' } }] });
  const mkSim = (seed, ac) => {
    const s = new Tac.Sim({ width: 30, height: 10, seed: seed || 3, record: true });
    const m = cp(parsedEl); m.id = 'el'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'el' + i; });
    const d = dummyTpl(); if (ac) d.AC = ac;
    const el = Tac.expandTeam([m], 'foes', false)[0], tg = Tac.expandTeam([d], 'party', false)[0];
    el.x = 2; el.y = 2; tg.x = 12; tg.y = 2; s.units = [el, tg]; s.byId = { [el.uid]: el, [tg.uid]: tg };
    s._last = {}; s.turnSeq = 1; s.current = el; el.turnNo = 1; s.boardChanged();
    const g = n => el.actions.find(a => a.name.indexOf(n) === 0);
    return { s, el, tg, g };
  };
  const dice = (s, seq) => { let i = 0; s.d20 = () => seq[Math.min(i++, seq.length - 1)]; };
  const lastAttack = s => s.events.filter(e => e.kind === 'attack').pop();
  // Chain Bolts
  {
    const { s, el, tg, g } = mkSim(), main = g('Multiattack (4 Carabina)');
    check(el.uses.get('res:Chain Bolts') === 12, 'the pool starts at 12');
    dice(s, [15]); s.attackOnce(el, main, tg, {});
    check(el.uses.get('res:Chain Bolts') === 11 && s.speedOf(tg) === Math.floor(tg.speed / 2) && s.speedOf(tg) < tg.speed, `a bolt hit takes one bolt and halves the target's speed (${tg.speed} → ${s.speedOf(tg)})`);
    check(s.events.some(e => /speed is halved/.test(e.text)), 'the log says the speed is halved');
    tg.turnNo = 1; s.dropBuffs(tg, b => b.endTurn !== undefined && b.endTurn <= 0);
    check(s.speedOf(tg) < tg.speed, 'it lasts into the target\'s next turn');
    s.endTurn(tg);
    check(s.speedOf(tg) === tg.speed, 'and ends with that turn');
    // the movement maps read the same speed: a halved creature reaches fewer squares
    dice(s, [15]); s.attackOnce(el, main, tg, {}); const slowed = s.speedOf(tg);
    s.dropBuffs(tg, b => b.speedMult !== undefined);
    check(slowed * 2 === s.speedOf(tg), 'speedOf is the one speed everything reads');
    // two hits do not stack
    dice(s, [15]); s.attackOnce(el, main, tg, {}); s.attackOnce(el, main, tg, {});
    check(s.speedOf(tg) === Math.floor(tg.speed / 2), 'a second bolt does not halve it again');
    // an empty pool: the hit is still a hit, no slow
    const e2 = mkSim(4); e2.el.uses.set('res:Chain Bolts', 0); dice(e2.s, [15]); e2.s.attackOnce(e2.el, e2.g('Multiattack (4 Carabina)'), e2.tg, {});
    check(/hit/.test(lastAttack(e2.s).text) && e2.tg.hp < e2.tg.maxHp && e2.s.speedOf(e2.tg) === e2.tg.speed && e2.el.uses.get('res:Chain Bolts') === 0, 'pool empty: the base attack still hits, no slow, the pool stays at 0');
    // twelve hits empty it
    const e3 = mkSim(5); dice(e3.s, [15]); for (let i = 0; i < 14; i++) e3.s.attackOnce(e3.el, e3.g('Multiattack (4 Carabina)'), e3.tg, {});
    check(e3.el.uses.get('res:Chain Bolts') === 0, 'twelve hits use the twelve bolts, and more hits do not take it below 0');
  }
  // the burst routine
  {
    const { s, el, tg, g } = mkSim(7); el.followThrough = null; el.uses.set('res:Chain Bolts', 0);
    dice(s, [15]); s.resolveAttackAction(el, g('Multiattack (3 Carabina, 1 Burst)'), [tg], {});
    const swings = s.events.filter(e => e.kind === 'attack');
    check(swings.length === 4 && swings.every(e => e.hit), 'the 3 + 1 routine makes four swings');
    const dm = swings.map(e => e.dmg);
    check(dm.slice(0, 3).every(d => d >= 5 && d <= 12) && dm[3] >= 7 && dm[3] <= 28, `the first three roll 1d8 + 4 (${dm.slice(0, 3)}), the fourth 3d8 + 4 (${dm[3]})`);
    let top = 0; for (let k = 0; k < 40; k++) { const w = mkSim(100 + k); w.el.followThrough = null; dice(w.s, [15]); w.s.resolveAttackAction(w.el, w.g('Multiattack (3 Carabina, 1 Burst)'), [w.tg], {}); top = Math.max(top, lastAttack(w.s).dmg); }
    check(top > 12, `the burst swing goes above a carabina's top damage (${top} > 12)`);
  }
  // Tight Grouping: the extra dice on the second hit, once a turn, and counted by `expected`
  {
    const { s, el, tg, g } = mkSim(9); el.uses.set('res:Chain Bolts', 0);
    dice(s, [15]); s.resolveAttackAction(el, g('Multiattack (4 Carabina)'), [tg], {});
    check(s.events.filter(e => e.kind === 'attack' && /Follow Through/.test(e.text)).length === 1, 'Tight Grouping lands once in a four-hit turn');
    const w0 = Tac.AI_BASE.follow.weight, main = g('Multiattack (4 Carabina)');
    Tac.AI_BASE.follow.weight = 0; const e0 = s.expected(el, main, tg); Tac.AI_BASE.follow.weight = 1; el.ftHits = null; const e1 = s.expected(el, main, tg); Tac.AI_BASE.follow.weight = w0;
    check(e1 > e0 + 5 && e1 < e0 + 11, `v2's expected damage counts Tight Grouping (${e0.toFixed(1)} → ${e1.toFixed(1)})`);
  }
  // Push Your Luck
  {
    const v2 = u => { u.v2P = Tac.AI_PROFILES.balanced; };
    const hit = (hp, seq, ac, mod) => { const w = mkSim(11, ac); v2(w.el); w.el.hp = hp; if (mod) mod(w); dice(w.s, seq); const r = w.s.attackRoll(w.el, w.tg, w.g('Multiattack (4 Carabina)'), {}); return { w, r }; };
    const a = hit(100, [2, 18], 15);
    check(a.r.hit && a.w.el.hp < 100 && a.w.el.hp >= 96 && a.w.s.events.some(e => /pushes their luck/.test(e.text)), `a miss is rerolled (2 → 18) and costs 1d4 (hp ${a.w.el.hp}/100)`);
    const b = hit(100, [18], 15);
    check(b.r.hit && b.w.el.hp === 100, 'a hit is left alone');
    const c = hit(4, [2, 18], 15);
    check(!c.r.hit && c.w.el.hp === 4, 'at 4 hp (a 1d4 could drop it to 0) it never pushes');
    const d = hit(5, [2, 18], 15);
    check(d.r.hit && d.w.el.hp >= 1 && d.w.el.hp <= 4, 'at 5 hp it may push, and stays above 0');
    const e = hit(100, [2, 18], 40);
    check(!e.r.hit && e.w.el.hp === 100, 'a reroll that has almost no chance (AC 40) is not worth the hit points');
    const f = hit(100, [2, 18], 15, w => { w.el.pushLuck = null; });
    check(!f.r.hit && f.w.el.hp === 100, 'a creature without Push Your Luck never pushes its luck');
    const h = hit(100, [2, 2], 15);
    check(!h.r.hit && h.w.el.hp < 100, 'a bad reroll stays a miss and still costs the hit points (the new result stands)');
    // reproducible: the same seed pushes the same way
    const run = seed => { const w = mkSim(seed, 12); v2(w.el); let out = ''; for (let i = 0; i < 40; i++) { w.s.attackRoll(w.el, w.tg, w.g('Multiattack (4 Carabina)'), {}); out += w.el.hp + ','; w.el.hp = 100; } return out; };
    check(run(21) === run(21), 'the reroll uses the seeded dice');
    // the knowledge modes: it reads the target's AC through kAc, so blind does not see the real one
    const bl = mkSim(11, 30); v2(bl.el); bl.s.know = { party: 'blind', foes: 'blind' };
    check(typeof bl.s.kAc(bl.el, bl.tg) === 'number', 'the target\'s AC is read through kAc');
  }
}

section('Pattern library (custom mechanics: wording, not names) and Fiorenzo Minuzzi as the parser reads him');
{
  const fio = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'fiorenzo.txt'), 'utf8')).monsters[0];
  const fa = n => fio.actions.find(a => a.name === n), ft = n => (fio.ext.traits || []).filter(t => t.name === n);
  check(fio.AC === 22 && fio.hp === 78 && String(fio.cr) === '14' && fio.ext.size === 'Small', `Fiorenzo: AC ${fio.AC}, ${fio.hp} HP, CR ${fio.cr}, ${fio.ext.size}`);
  const lp = fa('La Pazienza'), as = fa('Aimed Shot');
  check(lp && lp.actionSlot === 0 && lp.toHit === 12 && lp.dpr === '4d12 + 7' && lp.ext.range === 200 && lp.ext.damageType === 'piercing' && !lp.ext.wtOnly, 'La Pazienza: +12, 4d12 + 7 piercing, 200 ft, a plain action the export keeps');
  check(as && as.actionSlot === 0 && as.toHit === 12 && as.dpr === '4d12 + 7' && as.ext.weapon === 'La Pazienza' && as.ext.wtOnly && JSON.stringify(as.ext.req) === '[{"notMoved":true}]', 'Aimed Shot: La Pazienza\'s numbers, only if he has not moved (ext.req), War Table only');
  const at = ft('Aimed Shot')[0];
  check(at && at.when === 'beforeAction' && at.optional && JSON.stringify(at.do) === JSON.stringify([{ extraAttacks: { pay: 'Patience' } }, { ignoreCover: true }, { noLongRangeDisadvantage: true }, { ignoreLoading: true }]), 'Aimed Shot\'s trait: one more swing per Patience (the AI picks), cover ignored, long range and loading recorded');
  const cs = ft('Call the Shot')[0];
  check(cs && cs.optional && cs.if[0].action === 'Aimed Shot' && JSON.stringify(cs.do[0].coin) === JSON.stringify({ p: 0.5, heads: [{ autoHit: 'first' }, { autoCrit: 'first' }, { ignoreResistance: 'first' }], tails: [{ burn: true }] }), 'Call the Shot: a coin before Aimed Shot; heads the first attack auto-hits, crits and ignores resistance; tails burns the action');
  const pa = fio.ext.resources && fio.ext.resources.Patience, pt = ft('Patience');
  check(pa && pa.uses === 5 && pa.start === 0 && pa.reset === 'fight', 'Patience: a pool of 5, 0 at the start of each fight');
  check(pt.length === 2 && JSON.stringify(pt[0].do[0].gain.perUnused) === '["move","bonus","action"]' && pt[0].when === 'turnEnd' && pt[1].when === 'onDamaged' && pt[1].do[0].lose.frac === 0.5 && pt[1].do[0].lose.round === 'up', 'Patience: +1 per unused part of the turn, half lost (rounded up) on damage');
  const se = ft("Sniper's Eye")[0];
  check(se && se.when === 'onHit' && se.once === 'turn' && se.if.some(c => c.weapon === 'La Pazienza') && se.if.some(c => c.ownTurn) && se.do[0].extraDamage.dice === '3d6' && se.do[0].extraDamage.type === 'piercing', "Sniper's Eye: +3d6 piercing on a La Pazienza hit, once on each of his turns");
  check(ft('Halfling Luck')[0] && JSON.stringify(ft('Halfling Luck')[0].if) === JSON.stringify([{ natural: 1 }, { rollIs: ['attack', 'save', 'check'] }]), 'Halfling Luck: reroll a natural 1 on attacks, saves and checks');
  check(fio.ext.legendaryResistance === 3 && fio.ext.legResName === 'Lucky Seam', 'Lucky Seam: Legendary Resistance, 3/day, under its own name');
  check(ft('Magically Tailored Suit')[0] && ft('Magically Tailored Suit')[0].if[0].vs === 'magic' && (fio._notes || []).some(n => /already counted in its Armor Class/.test(n)), 'the Suit: its AC note stays, and its advantage on saves against spells is read now');
  const st = fa('Stitch Step');
  check(st && st.actionSlot === 1 && st.ext.teleport === 30 && st.freq.uses === 3 && st.freq.reset === 'lr' && st.ext.wtOnly, 'Stitch Step: a bonus-action teleport, 30 ft, 3/day (Misty Step\'s shape)');
  const fc = fa('Fitted Cut');
  check(fc && fc.actionSlot === 4 && fc.buff.ac === 3 && fc.buff.duration === 'until next attack taken', 'Fitted Cut: +3 AC against the hit (the reaction layer\'s "ac" kind)');
  check(Tac.validateTraits(fio.ext, fio.actions).length === 0, 'everything the parser wrote validates: ' + Tac.validateTraits(fio.ext, fio.actions).join(' | '));
  const bad = (fio._notes || []).filter(n => /isn't modelled|nothing the simulator can model|movement only/.test(n));
  check(!bad.length, 'no "isn\'t modelled" note is left for his traits and actions: ' + bad.join(' | '));
  check((fio._notes || []).some(n => /Suit:.*losing it .* is not modelled/.test(n)), 'what is still not modelled says so: losing the Suit');
  check((fio._notes || []).some(n => /First Stake.*flavour/.test(n)), 'First Stake stays a flavour note (the coin cannot be taken on the War Table)');

  // each pattern, written differently and under other names
  const mini = (traits, acts, bonus) => `TEST GNOME\nSmall humanoid, neutral\n\nArmor Class 15\nHit Points 50 (10d8 + 5)\nSpeed 30 ft.\n\nSTR 10 (+0)  DEX 14 (+2)  CON 12 (+1)  INT 10 (+0)  WIS 10 (+0)  CHA 10 (+0)\n\nSenses passive Perception 10\nLanguages Common\nChallenge 3 (700 XP)\n\n${traits}\n\nACTIONS\n\nCrossbow. Ranged Weapon Attack: +5 to hit, range 80/320 ft., one target. Hit: 7 (1d8 + 3) piercing damage.\n${acts || ''}${bonus ? '\n\nBONUS ACTIONS\n\n' + bonus : ''}\n`;
  const P1 = (t, a, b) => Parser.parse(mini(t, a, b)).monsters[0];
  const g1 = P1('Lucky Little Feet. When the gnome rolls a 1 on an attack roll or saving throw, it can reroll the die and must use the new roll.');
  check(g1.ext.traits && JSON.stringify(g1.ext.traits[0].if[1].rollIs) === '["attack","save"]', 'reroll-ones: another name, attack rolls and saves only');
  const g2 = P1('Stubborn (2/Day). If the gnome fails a saving throw, it can choose to succeed instead.');
  check(g2.ext.legendaryResistance === 2 && g2.ext.legResName === 'Stubborn', 'choose-to-succeed: Legendary Resistance under the name Stubborn, 2/day');
  const g2b = P1('Stubborn. If the gnome fails a saving throw, it can choose to succeed instead.');
  check(!g2b.ext.legendaryResistance, 'choose-to-succeed with no uses per day is not read as unlimited Legendary Resistance');
  const g3 = P1('Warded Hide. The gnome has advantage on saving throws against spells.');
  check(g3.ext.traits && g3.ext.traits[0].when === 'onSave' && g3.ext.traits[0].if[0].vs === 'magic', 'save-adv-magic: "against spells" alone');
  const g4 = P1('Focus. The gnome gains 1 Ki at the start of each of its turns. It can hold up to 3 Ki. Each time it takes damage, it loses 1 Ki.');
  check(g4.ext.resources && g4.ext.resources.Ki && g4.ext.resources.Ki.uses === 3 && g4.ext.traits[0].when === 'turnStart' && g4.ext.traits[1].do[0].lose.n === 1 && Tac.validateTraits(g4.ext).length === 0, 'accrue-unused: a plain gain at the start of each turn, a cap of 3, one lost on damage');
  const g5 = P1('Brutal. Once per turn, when the gnome hits a creature with a melee attack, the target takes an extra 7 (2d6) slashing damage.');
  check(g5.ext.traits && g5.ext.traits[0].if.some(c => c.melee === true) && g5.ext.traits[0].do[0].extraDamage.dice === '2d6' && !g5.ext.traits[0].if.some(c => c.ownTurn), 'weapon-rider-once: any melee attack, once per turn (any turn)');
  const g6 = P1('', 'Steady Shot. The gnome can take this action only if it has its crossbow and has not moved this turn. It makes one ranged attack with Crossbow, and the attack ignores half and three-quarters cover.');
  const g6a = g6.actions.find(a => a.name === 'Steady Shot');
  check(g6a && g6a.ext.weapon === 'Crossbow' && g6a.ext.req && g6.ext.traits[0].do.some(e => e.ignoreCover) && !g6.ext.traits[0].optional, 'aimed-action: a precondition and a cover-ignoring shot, no resource (so nothing to decide)');
  const g7 = P1('', 'Steady Shot. The gnome makes one ranged attack with Crossbow.\nGamble. When the gnome takes the Steady Shot action, it can first flip its coin. On heads, the attack hits automatically. On tails, the action is wasted.');
  check(g7.ext.traits && g7.ext.traits.some(t => t.do[0].coin && JSON.stringify(t.do[0].coin.heads) === '[{"autoHit":"all"}]' && t.do[0].coin.tails[0].burn), 'coin-before-action: "the attack hits automatically" (every swing), tails wasted');
  const g8 = P1('', '', 'Blink (2/Day). The gnome teleports up to 15 feet to an unoccupied space it can see.');
  const g8b = P1('', '', 'Blink. The gnome teleports up to 15 feet to an unoccupied space it can see.');
  check(g8.actions.some(a => a.name === 'Blink' && a.ext.teleport === 15 && a.actionSlot === 1) && !g8b.actions.some(a => a.ext && a.ext.teleport), 'bonus-teleport: a limited bonus teleport is Misty Step\'s shape; an at-will one stays movement only, as before');
  const g9 = P1('Grim Tally. The gnome can hold up to 5 Tally.');
  const hint = (g9._notes || []).find(n => /Grim Tally/.test(n)) || '';
  check(/isn't modelled\. It looks like a resource; a stub to edit under Custom mechanics: \{/.test(hint), 'an unread trait says what kind of thing it looks like and offers a stub: ' + hint);
  const stub = JSON.parse(hint.slice(hint.indexOf('{')));
  check(Tac.validateTraits({ resources: { Tally: { uses: 5 } }, traits: [stub] }).length === 0, 'the stub validates once its pool exists');
  const g10 = P1('Odd Gait. When the gnome is bloodied, its speed doubles and it teleports up to 10 feet.');
  check(/It looks like a movement; the custom-mechanics vocabulary has no word for it yet/.test((g10._notes || []).join(' ')), 'a kind with no word yet is named without a stub');
}

section('Trait vocabulary (custom mechanics, ext.traits v1: docs/custom-mechanics.md): one check or more per word');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const V = Tac.validateTraits;
  const pools = { Patience: { uses: 5, start: 0, reset: 'fight' } };
  const shot = { id: 'sh', name: 'Rifle', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with most HP', ext: { range: 120, damageType: 'piercing' } };
  const aimed = Object.assign(cp(shot), { id: 'ai', name: 'Aimed Shot', ext: { range: 120, damageType: 'piercing', weapon: 'Rifle', req: [{ notMoved: true }], wtOnly: true } });
  // one creature, a dummy target; traits as given; forced dice where a result must be one thing
  const mk = (traits, o) => {
    o = o || {};
    const s = new Tac.Sim({ width: 30, height: 10, seed: o.seed || 7, record: true });
    const me = { id: 'me', name: 'Sniper', mode: 'custom', hp: 80, AC: 15, saveBonus: 2, count: 1, ext: Object.assign({ size: 'Small', resources: cp(pools), traits: cp(traits) }, o.ext || {}), actions: [cp(shot), cp(aimed)] };
    const tg = { id: 'tg', name: 'Dummy', mode: 'custom', hp: o.tgHp || 5000, AC: o.ac || 10, saveBonus: 0, count: 1, ext: Object.assign({ size: 'Medium' }, o.tgExt || {}), actions: [{ id: 'tg0', name: 'Slash', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } }] };
    const u = Tac.expandTeam([me], 'foes', false)[0], t = Tac.expandTeam([tg], 'party', false)[0];
    u.x = 2; u.y = 2; t.x = 10; t.y = 2; s.units = [u, t]; s.byId = { [u.uid]: u, [t.uid]: t };
    s._last = {}; s.turnSeq = 1; s.round = 1; s.current = u; u.turnNo = 1; s.boardChanged(); s.units.forEach(x => s.v2Setup(x));
    return { s, u, t, A: n => u.actions.find(a => a.name === n) };
  };
  const P = u => u.uses.get('res:Patience');
  const atkEv = s => s.events.filter(e => e.kind === 'attack');
  const gainT = { name: 'Patience', when: 'turnEnd', do: [{ gain: { res: 'Patience', perUnused: ['move', 'bonus', 'action'], cap: 5 } }] };
  const loseT = { name: 'Patience', when: 'onDamaged', do: [{ lose: { res: 'Patience', frac: 0.5, round: 'up' } }] };

  // validation: good traits pass, every kind of mistake is named
  check(V({ resources: pools, traits: [gainT, loseT] }).length === 0, 'valid traits: no messages');
  const msg = (t, extra) => V(Object.assign({ resources: pools, traits: [t] }, extra || {})).join(' | ');
  check(/unknown trigger "onTuesday"/.test(msg({ when: 'onTuesday', do: [{ advantage: true }] })), 'an unknown trigger is refused by name');
  check(/unknown condition "sunny"/.test(msg({ when: 'onHit', if: [{ sunny: true }], do: [{ extraDamage: { dice: '1d6' } }] })), 'an unknown condition is refused by name');
  check(/unknown effect "gian" \(known: gain/.test(msg({ when: 'turnEnd', do: [{ gian: { res: 'Patience' } }] })), 'an unknown effect is refused, with the known words listed');
  check(/unknown key "then"/.test(msg({ when: 'turnEnd', then: 1, do: [{ gain: { res: 'Patience' } }] })), 'an unknown key on a trait is refused');
  check(/effect "extraDamage" must be/.test(msg({ when: 'onHit', do: [{ extraDamage: { dice: 'lots' } }] })), 'a bad value is refused with the shape it wants');
  check(/no resource "Focus"/.test(msg({ when: 'turnEnd', do: [{ gain: { res: 'Focus' } }] })), 'a word naming a pool the creature lacks is refused');
  check(/"perUnused" only works with when: turnEnd/.test(msg({ when: 'onHit', do: [{ gain: { res: 'Patience', perUnused: ['move'] } }] })), 'perUnused outside turnEnd is refused');
  check(/only works with when: onHit/.test(msg({ when: 'turnEnd', do: [{ extraDamage: { dice: '1d6' } }] })), 'an effect on the wrong trigger is refused');
  check(/"optional" only works with a word the AI decides/.test(msg({ when: 'turnEnd', optional: true, do: [{ gain: { res: 'Patience' } }] })), 'optional on a word the AI does not decide is refused');
  check(/one word/.test(msg({ when: 'turnEnd', do: [{ gain: { res: 'Patience' }, lose: { res: 'Patience', n: 1 } }] })), 'an effect with two words is refused (each effect is one word, in order)');
  check(/a coin inside a coin/.test(msg({ when: 'beforeAction', do: [{ coin: { heads: [{ coin: {} }] } }] })), 'a coin inside a coin is refused');
  check(/version 2/.test(V({ traitsV: 2, traits: [] }).join(' ')), 'a newer vocabulary version is refused');
  check(/Action "X" \(requires\): unknown condition "standing"/.test(V({}, [{ name: 'X', ext: { req: [{ standing: true }] } }]).join(' ')), 'an action precondition with an unknown word is refused');
  const comp = Tac.compileTraits({ resources: pools, traits: [gainT, { when: 'turnEnd', do: [{ gian: 1 }] }] });
  check(comp && comp.turnEnd.length === 1 && comp.turnEnd[0].name === 'Patience', 'compileTraits keeps the valid trait and skips the invalid one whole');
  check(Tac.compileTraits({}) === null && Tac.compileTraits({ traits: [] }) === null, 'no traits: nothing compiled (u.traits null)');

  // resources: start, reset per fight; gain per unused part of the turn (cap); lose a fraction rounded up
  {
    const { s, u } = mk([gainT, loseT]);
    check(P(u) === 0, 'a pool with start: 0 begins the fight empty');
    s.endTurn(u);
    check(P(u) === 3, 'turnEnd gain perUnused: nothing used = 3');
    s.turnSeq = 2; u.movedThisTurn = true; s.spend(u, u.actions[0]); s.endTurn(u);
    check(P(u) === 4, 'moved and used its action: +1 (the bonus action) = 4');
    s.turnSeq = 3; u.movedThisTurn = false; s.endTurn(u);
    check(P(u) === 5, 'never above the cap of 5');
    s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 2, 'onDamaged lose half rounded up: 5 → 2');
    s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 1, '2 → 1');
    s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 0, '1 → 0 (half of 1, rounded up, is 1)');
    u.uses.set('res:Patience', 4); u.temp = 50; s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 2, 'damage soaked by temporary hit points is still damage taken: 4 → 2');
  }
  {
    // reset: 'fight' — a party member keeps its pools all day, but this one starts each fight at `start` again
    const day = { players: [{ id: 'r', name: 'Keeper', mode: 'custom', hp: 200, AC: 30, saveBonus: 9, count: 1, ext: { resources: cp(pools), traits: [gainT] }, actions: [cp(shot)] }],
      encounters: [1, 2].map(() => ({ monsters: [{ id: 'g', name: 'Rat', mode: 'custom', hp: 3, AC: 5, saveBonus: 0, count: 1, ext: {}, actions: [{ id: 'g0', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 0, target: 'enemy with most HP', ext: { range: 5 } }] }] })) };
    const res = Tac.runDay(day, { seed: 3, record: true });
    const firstGain = r => (r.events || []).filter(e => /gains \d+ Patience/.test(e.text)).map(e => +e.text.match(/: (\d+)\//)[1])[0];
    check(res.length === 2 && firstGain(res[1]) !== undefined && firstGain(res[1]) <= 3, `reset: 'fight' — the second fight starts from 0 again (first gain there leaves ${firstGain(res[1])})`);
  }
  {
    const { s, u } = mk([gainT]);
    s.turnSeq = 5; u._steps = 0; u.stoodTurn = 5; s.endTurn(u);
    check(P(u) === 2, 'standing up from prone uses movement: +2');
    const { s: s2, u: u2 } = mk([{ when: 'turnStart', do: [{ gain: { res: 'Patience', n: 2 } }] }]);
    s2.turn(u2);
    check(P(u2) >= 2, 'turnStart gain n: 2 at the start of its turn');
  }
  // preconditions (ext.req): notMoved, has
  {
    const { s, u, A } = mk([]);
    check(s.usable(u, A('Aimed Shot')), 'Aimed Shot is usable before it moves');
    u.movedThisTurn = true;
    check(!s.usable(u, A('Aimed Shot')) && s.usable(u, A('Rifle')), 'after moving only the plain shot is usable (notMoved)');
    u.movedThisTurn = false; A('Aimed Shot').ext.req = [{ has: { res: 'Patience', min: 2 } }];
    check(!s.usable(u, A('Aimed Shot')), 'has: needs 2 Patience, holds 0');
    u.uses.set('res:Patience', 2);
    check(s.usable(u, A('Aimed Shot')), 'has: holds 2');
  }
  // extraAttacks (not optional: all of it), ignoreCover, autoHit / autoCrit / ignoreResistance on the first swing
  const aimT = { name: 'Aimed Shot', when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ extraAttacks: { pay: 'Patience' } }, { ignoreCover: true }, { noLongRangeDisadvantage: true }, { ignoreLoading: true }] };
  {
    const { s, u, t, A } = mk([aimT]);
    u.uses.set('res:Patience', 3);
    s.doAction(u, A('Aimed Shot'), { targets: [t] });
    check(atkEv(s).length === 4 && P(u) === 0, `extraAttacks: one swing and one per Patience spent (${atkEv(s).length} swings, ${P(u)} left)`);
    const n0 = atkEv(s).length; s.doAction(u, A('Rifle'), { targets: [t] });
    check(atkEv(s).length === n0 + 1, 'another action is not touched (the trait names Aimed Shot)');
    const max = mk([{ when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ extraAttacks: { pay: 'Patience', max: 1 } }] }]);
    max.u.uses.set('res:Patience', 3); max.s.doAction(max.u, max.A('Aimed Shot'), { targets: [max.t] });
    check(atkEv(max.s).length === 2 && P(max.u) === 2, 'extraAttacks max: 1');
  }
  {
    const { s, u, t, A } = mk([aimT]);
    s.coverAC = () => 5;
    const plain = s.attackRoll(u, t, A('Rifle'), {});
    s._tAct = { u, id: A('Aimed Shot').id, out: s.traitRun(u, 'beforeAction', { a: A('Aimed Shot') }) }; s._tSwingI = 0;
    const aimedR = s.attackRoll(u, t, A('Aimed Shot'), {});
    s._tAct = null;
    check(plain.ac === 15 && aimedR.ac === 10, `ignoreCover: AC ${plain.ac} with cover for the plain shot, ${aimedR.ac} for Aimed Shot`);
  }
  {
    const insane = { name: 'Insane', when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ extraAttacks: { pay: 'Patience' } }, { autoHit: 'first' }, { autoCrit: 'first' }, { ignoreResistance: 'first' }] };
    const { s, u, t, A } = mk([insane], { ac: 30, tgExt: { resist: ['piercing'] } });
    u.uses.set('res:Patience', 1); s.d20 = () => 2;
    s.doAction(u, A('Aimed Shot'), { targets: [t] });
    const ev = atkEv(s);
    check(ev.length === 2 && ev[0].hit && ev[0].crit && !ev[1].hit, `autoHit + autoCrit "first": the first swing hits as a critical hit against AC 30 on a 2, the second misses (${ev.map(e => e.text).join(' / ')})`);
    // a 2d6 crit = 4d6 (4-24); resistance would halve it, so ignoring it leaves at least 4
    check(ev[0].dmg >= 4 && t.hp === 5000 - ev[0].dmg, 'ignoreResistance: the critical hit is not halved by resistance to piercing');
    let sum = 0; for (let i = 0; i < 40; i++) { const w = mk([insane], { ac: 1, seed: 100 + i, tgExt: { resist: ['piercing'] } }); w.u.uses.set('res:Patience', 0); w.s.doAction(w.u, w.A('Aimed Shot'), { targets: [w.t] }); sum += atkEv(w.s)[0].dmg; }
    const critOnly = Object.assign(cp(insane), { do: insane.do.filter(e => !e.ignoreResistance) });
    let sum0 = 0; for (let i = 0; i < 40; i++) { const w = mk([critOnly], { ac: 1, seed: 100 + i, tgExt: { resist: ['piercing'] } }); w.u.uses.set('res:Patience', 0); w.s.doAction(w.u, w.A('Aimed Shot'), { targets: [w.t] }); sum0 += atkEv(w.s)[0].dmg; }
    check(sum / 40 > 11 && sum0 / 40 < 9, `ignoreResistance: 40 crits of 4d6 average ${(sum / 40).toFixed(1)}, the same crits without the word ${(sum0 / 40).toFixed(1)} (14 unhalved, 7 halved)`);
    const imm = mk([insane], { ac: 1, tgExt: { immune: ['piercing'] } }); imm.s.doAction(imm.u, imm.A('Aimed Shot'), { targets: [imm.t] });
    check(atkEv(imm.s)[0].dmg === 0, 'ignoreResistance does not get through immunity');
  }
  // extraDamage onHit, weapon / ownTurn / once: turn; nthHit; onMiss
  {
    const eye = { name: "Sniper's Eye", when: 'onHit', if: [{ weapon: 'Rifle' }, { ownTurn: true }], once: 'turn', do: [{ extraDamage: { dice: '3d6', type: 'piercing' } }] };
    const { s, u, t, A } = mk([eye], { ac: 1 });
    s.d20 = () => 15;
    s.attackOnce(u, A('Rifle'), t, {}); s.attackOnce(u, A('Aimed Shot'), t, {});
    const ev = atkEv(s);
    check(/Sniper's Eye/.test(ev[0].text) && !/Sniper's Eye/.test(ev[1].text), 'extraDamage once a turn: the first hit with the weapon gets it, the second not');
    s.turnSeq = 2; s.attackOnce(u, A('Aimed Shot'), t, {});
    check(/Sniper's Eye/.test(atkEv(s)[2].text), 'weapon: Aimed Shot shoots the Rifle (ext.weapon); a new turn, a new use');
    s.turnSeq = 3; s.current = t; s.attackOnce(u, A('Rifle'), t, {});
    check(!/Sniper's Eye/.test(atkEv(s)[3].text), 'ownTurn: not on another creature\'s turn');
    const nth = mk([{ name: 'Second', when: 'onHit', if: [{ nthHit: 2 }], do: [{ extraDamage: { dice: '1d4' } }] }], { ac: 1 });
    nth.s.d20 = () => 15; for (let i = 0; i < 3; i++) nth.s.attackOnce(nth.u, nth.A('Rifle'), nth.t, {});
    check(atkEv(nth.s).map(e => /Second/.test(e.text) ? 1 : 0).join('') === '010', 'nthHit 2: only the second hit on the target this turn');
    const miss = mk([{ name: 'Grit', when: 'onMiss', do: [{ gain: { res: 'Patience', n: 1 } }] }], { ac: 40 });
    miss.s.d20 = () => 5; miss.s.attackOnce(miss.u, miss.A('Rifle'), miss.t, {});
    check(P(miss.u) === 1, 'onMiss: gains on a miss');
  }
  // onSave advantage vs magic; roll reroll natural 1
  {
    const suit = { name: 'Suit', when: 'onSave', if: [{ vs: 'magic' }], do: [{ advantage: true }] };
    const { s, u } = mk([suit]);
    let sawAdv = null; const d0 = s.d20; s.d20 = function (adv, dis) { sawAdv = adv && !dis; return d0.apply(this, arguments); };
    s._saveA = { name: 'Hold Person', _spell: { level: 2 } }; s.saveRoll(u, 15, s.units[1], 'wis');
    const spell = sawAdv;
    s._saveA = { name: 'Bite', ext: {} }; s.saveRoll(u, 15, s.units[1], 'wis');
    const plain = sawAdv;
    s._saveA = { name: 'Fey Step', ext: { innateSpell: true } }; s.saveRoll(u, 15, s.units[1], 'wis');
    s._saveA = null;
    check(spell === true && plain === false && sawAdv === true, 'onSave vs magic: advantage against a spell and an innate spell, not against a bite');
    const luck = { name: 'Halfling Luck', when: 'roll', if: [{ natural: 1 }, { rollIs: ['attack', 'save', 'check'] }], do: [{ reroll: 'must' }] };
    const L = mk([luck]), N = mk([]);
    const seq = vals => { let i = 0; const R = () => 0.5; R.d = () => vals[i++ % vals.length]; return R; };
    L.s.R = seq([1, 15]); N.s.R = seq([1, 15]);
    check(L.s.d20(false, false, false, L.u, 'attack') === 15 && N.s.d20(false, false, false, N.u, 'attack') === 1, 'reroll a natural 1: 1 → 15; without the trait it stays 1');
    L.s.R = seq([1, 12, 20]);
    check(L.s.d20(true, false, false, L.u, 'save') === 20, 'with advantage each die is rerolled on its own (1 → 12, then 20)');
    const onlyAtk = mk([{ when: 'roll', if: [{ natural: 1 }, { rollIs: ['attack'] }], do: [{ reroll: 'must' }] }]);
    onlyAtk.s.R = seq([1, 15]);
    check(onlyAtk.s.d20(false, false, false, onlyAtk.u, 'save') === 1, 'rollIs: a save is not an attack roll');
  }
  // coin before an action: heads runs its list, tails burns the action (no swing, nothing paid, the action counts as used)
  {
    const callT = { name: 'Call the Shot', when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ coin: { p: 0.5, heads: [{ autoHit: 'first' }, { autoCrit: 'first' }, { ignoreResistance: 'first' }], tails: [{ burn: true }] } }] };
    const rig = (s, v) => { const R = () => v; R.d = n => 1 + Math.floor(0.3 * n); s.R = R; };
    const h = mk([aimT, callT], { ac: 30 }); h.u.uses.set('res:Patience', 2); rig(h.s, 0.1);
    h.s.doAction(h.u, h.A('Aimed Shot'), { targets: [h.t] });
    const he = atkEv(h.s);
    check(he.length === 3 && he[0].crit && h.s.events.some(e => /flips the coin \(Call the Shot\): heads/.test(e.text)), `coin heads: the first of three swings is an automatic critical hit (${he.map(e => e.text).join(' / ')})`);
    const tl = mk([gainT, aimT, callT]); tl.u.uses.set('res:Patience', 2); rig(tl.s, 0.9);
    tl.s.spend(tl.u, tl.A('Aimed Shot')); tl.s.doAction(tl.u, tl.A('Aimed Shot'), { targets: [tl.t] });
    check(atkEv(tl.s).length === 0 && P(tl.u) === 2 && tl.s.events.some(e => /burnt/.test(e.text)), 'coin tails: burnt, no attack, the Patience kept');
    tl.s.endTurn(tl.u);
    check(P(tl.u) === 4, 'a burnt action counts as used: +2 at the end of the turn (movement and bonus action), not +3');
    const opt = mk([aimT, Object.assign(cp(callT), { optional: true })]); rig(opt.s, 0.9); opt.s.v2FlipBefore = () => false;    // the AI says no (its scoring is tested with Fiorenzo)
    opt.s.doAction(opt.u, opt.A('Aimed Shot'), { targets: [opt.t] });
    check(!opt.s.events.some(e => /flips the coin/.test(e.text)) && atkEv(opt.s).length === 1, 'optional coin: the AI may decline the flip (then the action goes ahead)');
    let draws = 0; const cnt = mk([aimT, callT]); const R0 = cnt.s.R; const R1 = function () { draws++; return R0(); }; R1.d = R0.d; cnt.s.R = R1;
    cnt.s.coinHeads({ p: 0.5 });
    check(draws === 1, 'the trait coin is one draw of the seeded generator (coinHeads, shared with ext.coin)');
  }
  // the runtime ignores words it does not know (a newer file in an older engine): the trait never fires
  {
    const { s, u } = mk([]);
    check(s.tCond(u, [{ moonPhase: 'full' }], {}) === false, 'an unknown condition never holds at run time');
  }
}

section('Trait vocabulary v2 (custom mechanics: phases, auras, retaliation, marks, interposing, movement, absorption, recharges, target effects, distance)');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const V = Tac.validateTraits;
  const sctx = { console }; sctx.globalThis = sctx; vm.createContext(sctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', sctx);
  const srdText = name => sctx.M.find(m => m.name === name).text;
  const hit = (id, extra) => Object.assign({ id, name: 'Claw', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5, damageType: 'slashing' } }, extra || {});
  // a holder of the traits (foes), and party creatures placed as asked: [{ at: [x, y], hp, ext, team }]
  const mk = (traits, o) => {
    o = o || {};
    const s = new Tac.Sim({ width: 30, height: 12, seed: o.seed || 11, record: true });
    const me = { id: 'me', name: 'Warden', mode: 'custom', hp: o.hp || 100, AC: 15, saveBonus: 2, count: 1, ext: Object.assign({ size: 'Medium', traits: cp(traits) }, o.ext || {}), actions: [hit('me0')].concat(cp(o.acts || [])) };
    const u = Tac.expandTeam([me], 'foes', false)[0];
    u.x = 5; u.y = 5;
    const others = (o.others || [{}]).map((d, i) => {
      const tpl = { id: 'o' + i, name: d.name || 'Hero ' + (i + 1), mode: 'custom', hp: d.hp || 60, AC: d.ac || 12, saveBonus: d.save || 0, count: 1, ext: Object.assign({ size: 'Medium' }, d.ext || {}), actions: [hit('o' + i + 'a', d.act)] };
      const x = Tac.expandTeam([tpl], d.team || 'party', d.team !== 'foes')[0];
      x.x = (d.at || [6 + i, 5])[0]; x.y = (d.at || [6 + i, 5])[1];
      return x;
    });
    s.units = [u].concat(others); s.byId = {}; s.units.forEach(x => { s.byId[x.uid] = x; });
    s._last = {}; s.turnSeq = 1; s.round = 1; s.current = u; u.turnNo = 1; s.revives = { party: 0, foes: 0 }; s.boardChanged(); s.units.forEach(x => s.v2Setup(x));
    if (s.tNearSetup) s.tNearSetup();
    return { s, u, o: others, A: n => u.actions.find(a => a.name === n), said: re => s.events.some(e => re.test(e.text || '')) };
  };
  const msg = (t, ext, acts) => V(Object.assign({ traits: [t] }, ext || {}), acts).join(' | ');

  // ---- 1. HP-threshold phases: afterDamaged, hpBelow, flag / noFlag, heal, tempHp, buff, fly, cleanse, use; once 'fight' / 'day'
  {
    const ph2 = { name: 'Second Wind', when: 'afterDamaged', if: [{ hpBelow: 50 }], once: 'fight', do: [{ flag: 'Phase 2' }, { buff: { ac: 2, resist: ['fire'] } }, { tempHp: { n: 10 } }] };
    check(V({ traits: [ph2] }).length === 0, 'phase words: a valid phase trait has no messages');
    check(/condition "hpBelow" must be a percent/.test(msg({ when: 'afterDamaged', if: [{ hpBelow: 150 }], do: [{ flag: 'x' }] })), 'hpBelow above 100 is refused');
    check(/"once" must be/.test(msg({ when: 'afterDamaged', once: 'week', do: [{ flag: 'x' }] })) && !msg({ when: 'afterDamaged', once: 'day', do: [{ flag: 'x' }] }), "once: 'day' is a word, 'week' is not");
    check(/aimed at another creature/.test(msg({ when: 'turnEnd', do: [{ heal: { n: 5, to: 'other' } }] })), 'heal to: other on a trigger with nobody else in it is refused');
    check(/effect "buff" must be/.test(msg({ when: 'turnEnd', do: [{ buff: { speed: 10 } }] })), 'a buff with a field the engine does not read is refused');
    check(/names "Scarlet Bloom", which is not one of its actions/.test(msg({ when: 'afterDamaged', do: [{ use: 'Scarlet Bloom' }] }, {}, [{ name: 'Claw' }])), 'use naming an action the creature lacks is refused (when the Forge passes the actions)');
    check(/effect "heal" must be/.test(msg({ when: 'turnEnd', do: [{ heal: { n: 5, pct: 10 } }] })), 'heal with both n and pct is refused');
    const big = { id: 'me1', name: 'Rot Bloom', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '4d6', toHit: 7, target: 'enemy with most HP', ext: { range: 5, req: [{ flag: 'Phase 2' }], wtOnly: true } };
    const { s, u, o, A } = mk([ph2], { acts: [big] });
    check(!s.usable(u, A('Rot Bloom')), 'an action that needs a flag is not usable before the phase');
    const ac0 = s.ac(u);
    s.damage(o[0], u, 30, { attack: true });
    check(!(u.tFlags && u.tFlags['Phase 2']) && s.ac(u) === ac0, 'at 70/100 HP the phase has not started');
    s.damage(o[0], u, 25, { attack: true });
    check(u.tFlags && u.tFlags['Phase 2'] && s.usable(u, A('Rot Bloom')), 'at 45/100 HP: the flag is set and the phase\'s action is usable');
    check(s.ac(u) === ac0 + 2 && u.temp === 10 && Tac.damageMultFor(null, u, 'fire') === 0.5, `buff: +2 AC and resistance to fire for the rest of the fight; tempHp 10 (AC ${s.ac(u)}, temp ${u.temp})`);
    const t1 = u.temp; s.damage(o[0], u, 5, { attack: true });
    check(u.temp === t1 - 5, "once: 'fight' — the phase does not fire again on the next hit");
    const req = mk([], { acts: [Object.assign(cp(big), { ext: { range: 5, req: [{ hpBelow: 50 }] } })] });
    check(!req.s.usable(req.u, req.A('Rot Bloom')), 'ext.req hpBelow: an action only usable when bloodied is not usable at full HP');
    req.u.hp = 40;
    check(req.s.usable(req.u, req.A('Rot Bloom')), 'ext.req hpBelow: usable at 40/100');
    const noF = mk([], { acts: [Object.assign(cp(big), { ext: { range: 5, req: [{ noFlag: 'Phase 2' }] } })] });
    noF.u.tFlags = { 'Phase 2': true };
    check(!noF.s.usable(noF.u, noF.A('Rot Bloom')), 'ext.req noFlag: an action of the first phase is gone once the flag is set');
    check(/is about another creature/.test(V({ traits: [] }, [{ name: 'X', ext: { req: [{ flag: 'a' }] } }]).join(' ')) === false, 'flag is a word an action precondition can use');
  }
  {
    // the Goddess of Rot shape: at 0 HP it does not die, regains HP, flies, and takes an action at once; the second drop kills it
    const burst = { id: 'me1', name: 'Scarlet Bloom', actionSlot: 2, freq: 'at will', condition: 'default', targets: 3, type: 'atk', dpr: '3d8', toHit: 15, useSaves: true, halfOnSave: true, target: 'enemy with most HP', ext: { range: 20, damageType: 'poison', saveAbility: 'con', area: { shape: 'emanation', size: 20 } } };
    const rot = { name: 'Goddess Form', when: 'afterDamaged', if: [{ hpBelow: 0 }], once: 'day', do: [{ heal: { n: 60 } }, { flag: 'Goddess Form' }, { fly: 60 }, { cleanse: true }, { use: 'Scarlet Bloom' }] };
    const { s, u, o, said } = mk([rot], { acts: [burst], others: [{ at: [6, 5], hp: 200 }, { at: [7, 6], hp: 200 }] });
    s.addBuff(u, o[0], { id: 'x', name: 'Hold' }, { condition: 'Restrained', duration: 'entire encounter' });
    s.damage(o[0], u, 150, { attack: true });
    check(!u.dead && u.hp === 60 && u.tFlags['Goddess Form'], `reduced to 0, it does not die: it regains 60 HP and takes its second form (hp ${u.hp}, dead ${u.dead})`);
    check(u.fly === 60 && u.speed >= 60 && !s.has(u, ['Restrained']), `fly: a flying speed of 60 ft; cleanse: the restraint is gone (fly ${u.fly})`);
    check(said(/uses Scarlet Bloom \(Goddess Form\)/) && o.some(x => x.hp < 200), 'use: it takes Scarlet Bloom at once and the heroes around it are hurt');
    s.damage(o[0], u, 150, { attack: true });
    check(u.dead, "once: 'day' — the second time it drops to 0 it dies");
    u.tOnce = null;      // what a new fight clears
    check(u.uses.get('__tday0') === 1 && !s.tOnceFree(u, u.traits.afterDamaged[0]), "once: 'day' is kept in u.uses, which a new fight does not clear");
    const plain = mk([]); plain.s.damage(plain.o[0], plain.u, 150, { attack: true });
    check(plain.u.dead, 'without the trait the same hit kills it');
  }
  // the pattern library's v2 entries, each on a two-line statblock with its own wording and name
  const mini = (traits, acts, extra) => `TEST WARDEN\nMedium construct, neutral\n\nArmor Class 15\nHit Points 90 (12d8 + 36)\nSpeed 30 ft.\n\nSTR 16 (+3)  DEX 12 (+1)  CON 16 (+3)  INT 10 (+0)  WIS 10 (+0)  CHA 10 (+0)\n\nSenses passive Perception 10\nLanguages Common\nChallenge 5 (1,800 XP)\n\n${traits}\n\nACTIONS\n\nSlam. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 10 (2d6 + 3) bludgeoning damage.\n${acts || ''}${extra || ''}\n`;
  const PW = (t, a, x) => Parser.parse(mini(t, a, x)).monsters[0];
  const trOf = (m, n) => ((m.ext && m.ext.traits) || []).find(t => t.name === n);
  {
    const w = PW('Undying Core (1/Day). If the warden is reduced to 0 hit points, it does not die. Instead, it takes on its Molten form, regains half its hit point maximum, and uses its Core Blast.', 'Core Blast. Each creature within 10 feet of the warden must make a DC 14 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much on a successful one.');
    const t = trOf(w, 'Undying Core');
    check(t && t.when === 'afterDamaged' && t.once === 'day' && JSON.stringify(t.do) === JSON.stringify([{ heal: { pct: 50 } }, { flag: 'Molten' }, { use: 'Core Blast' }]) && Tac.validateTraits(w.ext, w.actions).length === 0,
      'zero-hp-phase: "regains half its hit point maximum", its form as a flag, "uses its Core Blast"; 1/Day = once a day: ' + JSON.stringify(t));
    const w2 = PW("Second Life. If the warden is reduced to 0 hit points, it doesn't die or fall unconscious. Instead, it regains 40 hit points and gains a flying speed of 30 feet.");
    const t2 = trOf(w2, 'Second Life');
    check(t2 && t2.once === 'fight' && JSON.stringify(t2.do) === JSON.stringify([{ heal: { n: 40 } }, { flag: 'Second Life' }, { fly: 30 }]), 'zero-hp-phase: no usage = once a fight; the trait\'s name is the flag; a flying speed: ' + JSON.stringify(t2));
    const w3 = PW("Stubborn Shell. If the warden is reduced to 0 hit points, it doesn't die. Instead, it falls apart slowly.");
    check(!trOf(w3, 'Stubborn Shell'), 'zero-hp-phase: no hit points regained, no trait (the note stays)');
  }

  // ---- 2. auras: nearTurnStart, nearAttack, nearSave; within, ally, foe, canAct; damage, bonus, advantage, disadvantage
  {
    check(/needs a "within" condition/.test(msg({ when: 'nearSave', if: [{ ally: true }], do: [{ advantage: true }] })), 'an aura with no reach is refused');
    check(/condition "within" is about another creature/.test(msg({ when: 'turnEnd', if: [{ within: 10 }], do: [{ flag: 'x' }] })), 'within on a trigger with nobody else in it is refused');
    check(/effect "damage" must be/.test(msg({ when: 'nearTurnStart', if: [{ within: 5 }], do: [{ damage: { dice: '2d6', save: { ability: 'luck', dc: 12 } } }] })), 'a damage save on an ability that does not exist is refused');
    check(/only works with when/.test(msg({ when: 'turnEnd', do: [{ disadvantage: true }] })), 'disadvantage outside a roll trigger is refused');
    const auth = [
      { name: 'Aura of Authority', when: 'nearAttack', if: [{ within: 10 }, { ally: true }, { canAct: true }], do: [{ advantage: true }] },
      { name: 'Aura of Authority', when: 'nearSave', if: [{ within: 10 }, { ally: true }, { canAct: true }], do: [{ advantage: true }] },
    ];
    check(V({ traits: auth }).length === 0, 'Aura of Authority as two v2 traits validates');
    const { s, u, o } = mk(auth, { others: [{ team: 'foes', at: [7, 5], name: 'Near Ally' }, { team: 'foes', at: [20, 5], name: 'Far Ally' }, { at: [8, 5], name: 'Hero' }] });
    let adv = []; const d0 = s.d20; s.d20 = function (a, d) { adv.push(!!a && !d); return d0.apply(this, arguments); };
    s.saveRoll(o[0], 15, o[2], 'wis'); s.saveRoll(o[1], 15, o[2], 'wis'); s.saveRoll(u, 15, o[2], 'wis'); s.saveRoll(o[2], 15, u, 'wis');
    check(adv.join(',') === 'true,false,true,false', 'nearSave: the ally within 10 ft and the holder itself save with advantage; the far ally and the foe do not: ' + adv.join(','));
    adv = []; s.attackRoll(o[0], o[2], o[0].actions[0], {}); s.attackRoll(o[2], o[0], o[2].actions[0], {});
    check(adv.join(',') === 'true,false', 'nearAttack: the ally within reach attacks with advantage, the foe does not');
    s.addBuff(u, o[2], { id: 'stun', name: 'Stun' }, { condition: 'Stunned', duration: 'entire encounter' });
    adv = []; s.saveRoll(o[0], 15, o[2], 'wis');
    check(adv.join(',') === 'false', 'canAct: no aura while the holder is incapacitated');
    const plain = mk([], { others: [{ team: 'foes', at: [7, 5] }] }); adv = []; const p0 = plain.s.d20; plain.s.d20 = function (a, d) { adv.push(!!a && !d); return p0.apply(this, arguments); };
    plain.s.saveRoll(plain.o[0], 15, plain.u, 'wis');
    check(adv.join(',') === 'false' && plain.s.tNear === null, 'no aura traits: tNear is null and nothing changes');
  }
  {
    const fire = { name: 'Heat Haze', when: 'nearTurnStart', if: [{ within: 5 }, { foe: true }], do: [{ damage: { dice: '6', type: 'fire', save: { ability: 'con', dc: 10, half: true } } }] };
    const { s, u, o } = mk([fire], { others: [{ at: [6, 5], name: 'Close', hp: 100 }, { at: [12, 5], name: 'Away', hp: 100 }, { team: 'foes', at: [5, 6], name: 'Friend', hp: 100 }] });
    s.R.d = () => 1;      // every save fails
    o.forEach(x => s.tNearRun('nearTurnStart', x, {}));
    check(o[0].hp === 94 && o[1].hp === 100 && o[2].hp === 100, `nearTurnStart damage: the foe within 5 ft takes 6 fire on a failed save; the one 35 ft away and its ally take nothing (${o.map(x => x.hp).join('/')})`);
    s.R.d = () => 20;     // every save succeeds: half
    s.tNearRun('nearTurnStart', o[0], {});
    check(o[0].hp === 91, 'a successful save halves it (6 → 3): ' + o[0].hp);
    const hp0 = u.hp; s.tNearRun('nearTurnStart', u, {});
    check(u.hp === hp0, 'nearTurnStart never fires for the holder\'s own turn (that is turnStart)');
    const before = o[0].hp; s.current = o[0]; s.turnSeq = 5; s.turn(o[0]);
    check(o[0].hp < before && s.events.some(e => /Heat Haze/.test(e.text || '') && e.target === o[0].uid), 'the hook in turn(): a foe that starts its turn next to it is burnt, and the log says so');
    const bon = { name: 'Steady', when: 'nearSave', if: [{ within: 10 }, { ally: true }], do: [{ bonus: 3 }] };
    const b = mk([bon], { others: [{ team: 'foes', at: [6, 5] }] }); b.s.d20 = () => 10;
    const plainB = mk([], { others: [{ team: 'foes', at: [6, 5] }] }); plainB.s.d20 = () => 10;
    check(b.s.saveRoll(b.o[0], 30, null, 'wis').total === plainB.s.saveRoll(plainB.o[0], 30, null, 'wis').total + 3, 'nearSave bonus: +3 to an ally\'s save');
    const own = { name: 'Grit', when: 'onSave', do: [{ bonus: 2 }] }; const g = mk([own]); g.s.d20 = () => 10; const g0 = mk([]); g0.s.d20 = () => 10;
    check(g.s.saveRoll(g.u, 30, null, 'wis').total === g0.s.saveRoll(g0.u, 30, null, 'wis').total + 2, 'onSave bonus: +2 to its own save');
    const dis = { name: 'Dread', when: 'nearAttack', if: [{ within: 10 }, { foe: true }], do: [{ disadvantage: true }] };
    const dd = mk([dis], { others: [{ at: [7, 5] }] }); let seen = null; const dd0 = dd.s.d20; dd.s.d20 = function (a, d) { seen = !!d && !a; return dd0.apply(this, arguments); };
    dd.s.attackRoll(dd.o[0], dd.u, dd.o[0].actions[0], {});
    check(seen === true, 'nearAttack disadvantage: a foe within 10 ft attacks with disadvantage');
  }
  {
    const w = PW('Banner of Resolve. The warden and its allies within 15 feet of it gain a +2 bonus to saving throws.');
    const t = trOf(w, 'Banner of Resolve');
    check(t && t.when === 'nearSave' && JSON.stringify(t.if) === '[{"within":15},{"ally":true}]' && t.do[0].bonus === 2 && Tac.validateTraits(w.ext).length === 0, 'aura-rolls: "it and its allies within 15 feet … +2 bonus to saving throws": ' + JSON.stringify(t));
    const hob = Parser.parse(srdText('Hobgoblin Captain')).monsters[0];
    check(hob.ext.traits.length === 2 && hob.ext.traits.every(x => x.if.some(c => c.canAct) && x.do[0].advantage) && hob.ext.traits.map(x => x.when).join() === 'nearAttack,nearSave', 'aura-rolls reads the SRD Hobgoblin Captain\'s Aura of Authority (attack rolls and saves, not while incapacitated)');
    // a damaging aura in a statblock's words is still read by the older passive-aura reader (an Other action), so no pattern takes it: its parse stays as it was
    const w2 = PW('Searing Body. Any creature that starts its turn within 5 feet of the warden takes 7 (2d6) fire damage.');
    check(!trOf(w2, 'Searing Body') && w2.actions.some(a => a.name === 'Searing Body' && a.actionSlot === 5), 'a damaging aura stays the passive Other action it was (no v2 trait): its parse does not move');
  }

  // ---- 3. retaliation: damage to: 'other' on onDamaged; attack, melee / ranged, within; reaction; no ping-pong
  {
    const thorns = { name: 'Thorns', when: 'onDamaged', if: [{ attack: true }, { melee: true }, { within: 5 }], do: [{ damage: { dice: '5', type: 'piercing' } }] };
    check(/condition "attack" only works with when/.test(msg({ when: 'onHit', if: [{ attack: true }], do: [{ extraDamage: { dice: '1d6' } }] })), 'attack (the damage came from an attack) only on the damage triggers');
    const bow = { id: 'bow', name: 'Bow', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 80 } };
    const { s, u, o, said } = mk([thorns], { others: [{ at: [6, 5], name: 'Brawler' }, { at: [15, 5], name: 'Archer' }] });
    s.damage(o[0], u, 8, { attack: true, roll: true, a: o[0].actions[0] });
    check(o[0].hp === 55 && said(/Warden's Thorns hurts Brawler: 5 damage/), 'a melee hit from next to it: the attacker takes 5 piercing, and the log says so');
    s.damage(o[1], u, 8, { attack: true, roll: true, a: bow });
    check(o[1].hp === 60, 'a ranged hit: no thorns (melee)');
    s.damage(o[0], u, 8, { attack: true, a: o[0].actions[0] });
    check(o[0].hp === 55, 'an action\'s damage with no attack roll (a save, a dart): no thorns (attack: true is a hit with an attack roll)');
    const two = mk([thorns], { others: [{ at: [6, 5], name: 'Spiky', ext: { traits: [Object.assign(cp(thorns), { name: 'Spines' })] } }] });
    two.s.tNearSetup(); two.s.damage(two.o[0], two.u, 8, { attack: true, roll: true, a: two.o[0].actions[0] });
    check(two.o[0].hp === 55 && two.u.hp === 92, `two thorned creatures: one retaliation, not a ping-pong (${two.o[0].hp}/${two.u.hp})`);
    const reb = { name: 'Rebuke', when: 'onDamaged', reaction: true, if: [{ attack: true }], do: [{ damage: { dice: '6', type: 'fire', save: { ability: 'dex', dc: 30 } } }] };
    const r = mk([reb], { others: [{ at: [6, 5], name: 'Brawler' }] }); r.s.R.d = () => 1;
    r.s.damage(r.o[0], r.u, 8, { attack: true, roll: true, a: r.o[0].actions[0] }); r.s.damage(r.o[0], r.u, 8, { attack: true, roll: true, a: r.o[0].actions[0] });
    check(r.o[0].hp === 54 && !r.u.reaction && r.said(/uses its reaction \(Rebuke\)/), `reaction: true — it answers once (its reaction is spent), with a save (${r.o[0].hp})`);
    const self = mk([{ name: 'Backlash', when: 'onDamaged', do: [{ damage: { dice: '3' } }] }]);
    self.s.damage(self.u, self.u, 8, {});
    check(self.u.hp === 92, 'damage to: other when it hurt itself: nothing (it does not hurt itself)');
    const w = PW('Fire Form. A creature that touches the warden or hits it with a melee attack while within 5 feet of it takes 5 (1d10) fire damage.');
    const t = trOf(w, 'Fire Form');
    check(t && t.when === 'onDamaged' && JSON.stringify(t.if) === '[{"attack":true},{"melee":true},{"within":5}]' && JSON.stringify(t.do[0].damage) === '{"dice":"1d10","type":"fire"}', 'retaliate: the Fire Form wording: ' + JSON.stringify(t));
    const w2 = PW('Barbed Hide. Whenever a creature hits the warden with a melee attack, the attacker takes 4 (1d8) piercing damage.');
    check(trOf(w2, 'Barbed Hide') && !(w2._notes || []).some(n => /set off by what other creatures do/.test(n)), 'retaliate: "whenever a creature hits it with a melee attack, the attacker takes …" (it was "set off by what other creatures do; not modelled")');
  }

  // ---- 4. marks and stacks: mark, unmark (on the other creature, per holder), marked
  {
    const brand = [
      { name: 'Brand', when: 'onHit', if: [{ marked: { name: 'Brand', min: 2 } }], do: [{ extraDamage: { dice: '10', type: 'fire' } }, { unmark: 'Brand' }] },
      { name: 'Brand', when: 'onHit', do: [{ mark: { name: 'Brand', n: 1, cap: 3 } }] },
    ];
    check(V({ traits: brand }).length === 0, 'mark / unmark / marked validate');
    check(/condition "marked" is about another creature/.test(msg({ when: 'turnEnd', if: [{ marked: { name: 'x' } }], do: [{ flag: 'y' }] })), 'marked on a trigger with nobody else in it is refused');
    check(/effect "mark" must be/.test(msg({ when: 'onHit', do: [{ mark: { n: 1 } }] })), 'a mark with no name is refused');
    const { s, u, o, A, said } = mk(brand, { others: [{ at: [6, 5], hp: 500, ac: 1 }, { at: [5, 6], hp: 500, ac: 1 }] });
    s.d20 = () => 15;
    const dm = () => s.events.filter(e => e.kind === 'attack').map(e => /Brand/.test(e.text) ? 'B' : '.').join('');
    s.attackOnce(u, A('Claw'), o[0], {}); s.attackOnce(u, A('Claw'), o[0], {});
    check(o[0].tMarks[u.uid + '|Brand'] === 2 && dm() === '..', 'two hits: two Brand marks on the target, no burst yet');
    s.attackOnce(u, A('Claw'), o[0], {});
    check(dm() === '..B' && o[0].tMarks[u.uid + '|Brand'] === 1, 'the third hit: the marked target takes the burst, the marks are cleared, and this hit leaves a new one (traits run in order)');
    s.attackOnce(u, A('Claw'), o[1], {});
    check(o[1].tMarks[u.uid + '|Brand'] === 1 && o[0].tMarks[u.uid + '|Brand'] === 1 && said(/carries 1 Brand/), 'marks are per target');
    const other = mk([], { others: [{ at: [6, 5] }] });
    other.o[0].tMarks = { 'foes:someone:0|Brand': 3 };
    check(!other.s.tCond(other.u, [{ marked: { name: 'Brand' } }], { tgt: other.o[0] }), 'marks are per holder: another creature\'s Brand marks do not count');
    const cap = mk([{ name: 'Brand', when: 'onHit', do: [{ mark: { name: 'Brand', n: 2, cap: 3 } }] }], { others: [{ at: [6, 5], hp: 500, ac: 1 }] });
    cap.s.d20 = () => 15; for (let i = 0; i < 3; i++) cap.s.attackOnce(cap.u, cap.A('Claw'), cap.o[0], {});
    check(cap.o[0].tMarks[cap.u.uid + '|Brand'] === 3, 'the cap holds (2 + 2 + 2 → 3)');
    // the "isn't modelled" hints now offer stubs for marks and auras
    const hm = PW('Hunter\'s Brand. Each creature the warden has marked takes extra damage from its allies\' attacks.');
    const hmN = (hm._notes || []).join(' '), hmS = JSON.parse(hmN.slice(hmN.indexOf('{')));
    check(/It looks like a mark; a stub/.test(hmN) && Tac.validateTraits({ traits: [hmS] }).length === 0, 'an unread trait about marks gets a mark stub that validates: ' + hmN);
    const ha = PW('Grave Chill. The air within 15 feet of the warden is bitterly cold and strange.');
    const haN = (ha._notes || []).join(' '), haS = JSON.parse(haN.slice(haN.indexOf('{')));
    check(/It looks like an aura; a stub/.test(haN) && haS.if[0].within === 15 && Tac.validateTraits({ traits: [haS] }).length === 0, 'an unread aura gets a nearTurnStart stub with its reach: ' + haN);
  }

  // ---- 5. interposing: allyDamaged + redirect ('all' / 'half'), usually a reaction
  {
    const guard = { name: 'Shield Wall', when: 'allyDamaged', reaction: true, if: [{ within: 5 }, { attack: true }], do: [{ redirect: 'all' }] };
    check(V({ traits: [guard] }).length === 0 && /only works with when: allyDamaged/.test(msg({ when: 'onDamaged', do: [{ redirect: 'all' }] })), 'redirect validates on allyDamaged and only there');
    check(/needs a "within" condition/.test(msg({ when: 'allyDamaged', do: [{ redirect: 'all' }] })), 'a guard with no reach is refused');
    const { s, u, o, said } = mk([guard], { ext: { resist: ['slashing'] }, others: [{ team: 'foes', at: [6, 5], name: 'Ward', hp: 50 }, { team: 'foes', at: [12, 5], name: 'Far Ward', hp: 50 }, { at: [7, 5], name: 'Brute' }] });
    s.damage(o[2], o[0], 20, { attack: true, roll: true, a: o[2].actions[0] });
    check(o[0].hp === 50 && u.hp === 90 && !u.reaction && said(/Warden takes the hit meant for Ward/), `an ally next to it is hit: the guard takes it instead, with its own resistance to slashing (20 → 10; ward ${o[0].hp}, guard ${u.hp})`);
    s.damage(o[2], o[0], 20, { attack: true, roll: true, a: o[2].actions[0] });
    check(o[0].hp === 30, 'its reaction is spent: the next hit lands on the ward');
    u.reaction = true; s.damage(o[2], o[1], 20, { attack: true, roll: true, a: o[2].actions[0] });
    check(o[1].hp === 30 && u.reaction, 'an ally out of reach is not guarded');
    s.damage(o[2], o[0], 20, { attack: true, a: o[2].actions[0] });
    check(o[0].hp === 10 && u.reaction, 'damage with no attack roll (a Shatter, say) is not guarded by a trait that says attack: true');
    const half = mk([{ name: 'Brace', when: 'allyDamaged', if: [{ within: 10 }], do: [{ redirect: 'half' }] }], { others: [{ team: 'foes', at: [6, 5], hp: 50 }, { at: [7, 5] }] });
    half.s.damage(half.o[1], half.o[0], 21, { attack: true });
    check(half.o[0].hp === 39 && half.u.hp === 90, `redirect half: 10 to the guard, 11 to the ally (${half.u.hp}/${half.o[0].hp})`);
    const selfG = mk([guard], { others: [{ at: [6, 5] }] });
    selfG.s.damage(selfG.o[0], selfG.u, 10, { attack: true });
    check(selfG.u.hp === 90 && selfG.u.reaction, 'a guard does not guard itself');
    const w = PW('', '', '\n\nREACTIONS\n\nShield Wall. When an ally within 5 feet of the warden is hit by an attack, the warden can take the damage instead.');
    const t = trOf(w, 'Shield Wall');
    check(t && t.reaction && t.when === 'allyDamaged' && t.do[0].redirect === 'all' && !w.actions.some(a => a.name === 'Shield Wall'), 'guard: a reaction "when an ally within 5 feet is hit by an attack, it can take the damage instead": ' + JSON.stringify(t));
    const w2 = PW('Bodyguard. When a creature the warden can see within 10 feet of it is hit by an attack, the warden can use its reaction to take half of the damage instead.');
    check(trOf(w2, 'Bodyguard') && trOf(w2, 'Bodyguard').do[0].redirect === 'half' && trOf(w2, 'Bodyguard').reaction, 'guard: a trait, half of the damage, "use its reaction"');
  }

  // ---- 6. movement triggers: foeEnters (a foe steps from outside `within` to inside it), stop, moved (a charge)
  {
    const walk = (x0, x1) => { const p = []; for (let x = x0 - 1; x >= x1; x--) p.push({ x, y: 5 }); return p; };
    const hedge = { name: 'Hedge', when: 'foeEnters', if: [{ within: 10 }], do: [{ damage: { dice: '4', type: 'piercing' } }] };
    check(V({ traits: [hedge] }).length === 0 && /needs a "within" condition/.test(msg({ when: 'foeEnters', do: [{ stop: true }] })), 'foeEnters validates with a reach and is refused without one');
    check(/only works with when: foeEnters/.test(msg({ when: 'onHit', do: [{ stop: true }] })), 'stop works only on foeEnters');
    const { s, u, o, said } = mk([hedge], { others: [{ at: [12, 5], name: 'Runner', hp: 50 }, { team: 'foes', at: [12, 7], name: 'Friend', hp: 50 }] });
    s.current = o[0]; s.moveAlongSteps(o[0], walk(12, 6), []);
    check(o[0].hp === 46 && o[0].x === 6 && said(/Hedge hurts Runner/), `a foe walking in: 4 piercing once as it comes within 10 ft, and it walks on (hp ${o[0].hp}, at x ${o[0].x})`);
    const mv = s.events.filter(e => e.kind === 'move' && e.uid === o[0].uid).map(e => e.path.length);
    check(mv.join(',') === '5,1', 'the log has the walk up to the trigger, then the rest: ' + mv.join(','));
    s.moveAlongSteps(o[0], [{ x: 6, y: 6 }], []);
    check(o[0].hp === 46, 'moving about inside the reach does not set it off again');
    s.moveAlongSteps(o[1], [{ x: 11, y: 7 }, { x: 10, y: 7 }, { x: 9, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 7 }], []);
    check(o[1].hp === 50, 'an ally walking in: nothing');
    const wall = mk([{ name: 'Glare', when: 'foeEnters', if: [{ within: 10 }], do: [{ stop: true }] }], { others: [{ at: [12, 5], name: 'Runner' }] });
    wall.s.current = wall.o[0]; wall.o[0].turnNo = 1; wall.s.moveAlongSteps(wall.o[0], walk(12, 3), []);
    check(wall.o[0].x === 7 && wall.s.speedOf(wall.o[0]) === 0, `stop: it stops where it came within 10 ft (x ${wall.o[0].x}) with speed 0`);
    wall.s.endTurn(wall.o[0]);
    check(wall.s.speedOf(wall.o[0]) > 0, 'its speed is back after its turn ends');
    const sv = mk([{ name: 'Glare', when: 'foeEnters', if: [{ within: 10 }], do: [{ stop: { save: { ability: 'str', dc: 10 } } }] }], { others: [{ at: [12, 5], name: 'Runner' }] });
    sv.s.R.d = () => 20; sv.s.current = sv.o[0]; sv.s.moveAlongSteps(sv.o[0], walk(12, 6), []);
    check(sv.o[0].x === 6 && sv.said(/pushes on past/), 'stop with a save: a success walks on');
    const ch = mk([{ name: 'Charge', when: 'onHit', if: [{ moved: 20 }], once: 'turn', do: [{ extraDamage: { dice: '2d6' } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    ch.s.d20 = () => 15; ch.u._walked = 3; ch.s.attackOnce(ch.u, ch.A('Claw'), ch.o[0], {});
    ch.u._walked = 4; ch.s.attackOnce(ch.u, ch.A('Claw'), ch.o[0], {});
    check(ch.s.events.filter(e => e.kind === 'attack').map(e => /Charge/.test(e.text) ? 'C' : '.').join('') === '.C', 'moved 20: no charge after 15 ft, a charge after 20 ft');
    const w = PW('Thorn Hedge. When a hostile creature moves into a space within 10 feet of the warden for the first time on a turn, it takes 5 (2d4) piercing damage.');
    const t = trOf(w, 'Thorn Hedge');
    check(t && t.when === 'foeEnters' && t.once === 'turn' && t.do[0].damage.dice === '2d4', 'enters-reach: damage, once a turn: ' + JSON.stringify(t));
    const w2 = PW('Binding Glare. Whenever a creature enters a space within 15 feet of the warden, the creature must succeed on a DC 13 Strength saving throw or its speed becomes 0 until the end of the turn.');
    const t2 = trOf(w2, 'Binding Glare');
    check(t2 && JSON.stringify(t2.do) === '[{"stop":{"save":{"ability":"str","dc":13}}}]', 'enters-reach: a save or its speed becomes 0: ' + JSON.stringify(t2));
  }

  // ---- 7. absorption: beforeDamaged (before resistances), dmgType, absorb, reduce
  {
    const fa = { name: 'Fire Absorption', when: 'beforeDamaged', if: [{ dmgType: ['fire'] }], do: [{ absorb: true }] };
    check(V({ traits: [fa] }).length === 0 && /only works with when: beforeDamaged/.test(msg({ when: 'onDamaged', do: [{ absorb: true }] })), 'absorb validates on beforeDamaged and only there');
    check(/condition "dmgType" only works with when/.test(msg({ when: 'onHit', if: [{ dmgType: ['fire'] }], do: [{ extraDamage: { dice: '1d6' } }] })), 'dmgType only on the damage triggers');
    const { s, u, o, said } = mk([fa], { others: [{ at: [6, 5] }] });
    u.hp = 50; s.damage(o[0], u, 12, { type: 'fire' });
    check(u.hp === 62 && said(/absorbs 12 fire damage \(Fire Absorption\)/), 'fire damage heals it instead: 50 → 62');
    s.damage(o[0], u, 12, { type: 'cold' });
    check(u.hp === 50, 'cold damage hurts as usual');
    s.damage(o[0], u, 10, { a: { ext: { damageType: 'slashing + fire' } } });
    check(u.hp === 50, 'a mixed hit: the fire half heals (5), the slashing half hurts (5): ' + u.hp);
    s.damage(o[0], u, 10, { a: { ext: { damageType: 'fire / cold' } } });
    check(u.hp === 40, 'a chosen type "fire / cold": the attacker picks cold, nothing is absorbed: ' + u.hp);
    const imm = mk([fa], { ext: { immune: ['fire'] }, others: [{ at: [6, 5] }] }); imm.u.hp = 50; imm.s.damage(imm.o[0], imm.u, 12, { type: 'fire' });
    check(imm.u.hp === 62, 'absorption comes before immunity (it still heals)');
    const red = mk([{ name: 'Stone Skin', when: 'beforeDamaged', if: [{ attack: true }, { dmgType: ['slashing', 'piercing', 'bludgeoning'] }], do: [{ reduce: 3 }] }], { ext: { resist: ['slashing'] }, others: [{ at: [6, 5] }] });
    red.s.damage(red.o[0], red.u, 11, { attack: true, roll: true, type: 'slashing' });
    check(red.u.hp === 96, 'reduce before resistance: (11 − 3) / 2 = 4 taken: ' + red.u.hp);
    red.s.damage(red.o[0], red.u, 11, { type: 'slashing' });
    check(red.u.hp === 91, 'not from an attack: no reduction (attack: true), only the resistance: ' + red.u.hp);
    const w = PW('Fire Absorption. Whenever the warden is subjected to fire damage, it takes no damage and instead regains a number of hit points equal to the fire damage dealt.');
    check(JSON.stringify(trOf(w, 'Fire Absorption')) === JSON.stringify(fa), 'absorb: the golem wording: ' + JSON.stringify(trOf(w, 'Fire Absorption')));
    const w2 = PW('Storm Battery. If the warden would take lightning or thunder damage, it instead regains hit points equal to the damage.');
    check(JSON.stringify(trOf(w2, 'Storm Battery').if) === '[{"dmgType":["lightning","thunder"]}]', 'absorb: two types, "would take … instead regains"');
  }

  // ---- 8. conditional recharges: recharge (by name or 'all'), crit
  {
    const breath = { id: 'me1', name: 'Ember Breath', actionSlot: 0, freq: { reset: 'recharge', cooldownRounds: 3 }, condition: 'is available', targets: 3, type: 'atk', dpr: '6d6', toHit: 14, useSaves: true, halfOnSave: true, target: 'enemy with most HP', ext: { range: 15, damageType: 'fire', saveAbility: 'dex', area: { shape: 'cone', size: 15 } } };
    const stomp = { id: 'me2', name: 'Stomp', actionSlot: 1, freq: { reset: 'lr', uses: 2 }, condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } };
    const roar = { id: 'me3', name: 'Roar', actionSlot: 1, freq: '1/fight', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } };
    const wrath = { name: 'Wrath', when: 'afterDamaged', if: [{ hpBelow: 50 }], once: 'fight', do: [{ recharge: 'Ember Breath' }] };
    check(V({ traits: [wrath] }, [breath]).length === 0 && /names "Frost Breath", which is not one of its actions/.test(msg({ when: 'afterDamaged', do: [{ recharge: 'Frost Breath' }] }, {}, [breath])), 'recharge names one of its actions (or "all")');
    check(/condition "crit" only works with when: onHit/.test(msg({ when: 'onMiss', if: [{ crit: true }], do: [{ recharge: 'all' }] })), 'crit only on onHit');
    const { s, u, o, A, said } = mk([wrath], { acts: [breath, stomp, roar], others: [{ at: [6, 5] }] });
    u.recharge.set(A('Ember Breath').id, false);
    s.damage(o[0], u, 30, {});
    check(!s.usable(u, A('Ember Breath')), 'at 70/100: the breath is still spent');
    s.damage(o[0], u, 25, {});
    check(s.usable(u, A('Ember Breath')) && said(/Ember Breath recharges \(Wrath\)/), 'first bloodied: the breath recharges');
    const all = mk([{ name: 'Second Wind', when: 'turnStart', do: [{ recharge: 'all' }] }], { acts: [breath, stomp, roar], others: [{ at: [6, 5] }] });
    all.u.recharge.set(all.A('Ember Breath').id, false); all.u.uses.set(all.A('Stomp').id, 0); all.u.fightUses.set(all.A('Roar').id, 1);
    all.s.traitRun(all.u, 'turnStart', {});
    check(all.s.usable(all.u, all.A('Ember Breath')) && all.u.uses.get(all.A('Stomp').id) === 1 && all.s.usable(all.u, all.A('Roar')), 'recharge all: the recharge, one use of the 2/day action back (not both), the 1/fight one back');
    all.u.uses.set(all.A('Stomp').id, 2); all.s.traitRun(all.u, 'turnStart', {});
    check(all.u.uses.get(all.A('Stomp').id) === 2, 'never above its count');
    const fury = mk([{ name: 'Fury', when: 'onHit', if: [{ crit: true }], do: [{ recharge: 'Ember Breath' }] }], { acts: [breath], others: [{ at: [6, 5], ac: 1 }] });
    fury.u.recharge.set(fury.A('Ember Breath').id, false);
    fury.s.d20 = () => 15; fury.s.attackOnce(fury.u, fury.A('Claw'), fury.o[0], {});
    const after15 = fury.s.usable(fury.u, fury.A('Ember Breath'));
    fury.s.d20 = () => 20; fury.s.attackOnce(fury.u, fury.A('Claw'), fury.o[0], {});
    check(!after15 && fury.s.usable(fury.u, fury.A('Ember Breath')), 'crit: a plain hit does nothing, a critical hit recharges the breath');
    const w = PW('Wrath Unbound. When the warden is first bloodied, its Ember Breath recharges.', 'Ember Breath (Recharge 5-6). The warden exhales fire in a 15-foot cone. Each creature in that area must make a DC 14 Dexterity saving throw, taking 21 (6d6) fire damage on a failed save, or half as much damage on a successful one.');
    const t = trOf(w, 'Wrath Unbound');
    check(t && t.when === 'afterDamaged' && t.once === 'fight' && t.do[0].recharge === 'Ember Breath' && Tac.validateTraits(w.ext, w.actions).length === 0, 'recharge-on: "when first bloodied, its Ember Breath recharges" (it used to be read as flavour text): ' + JSON.stringify(t));
    const w2 = PW("Battle Fury. Whenever the warden scores a critical hit, the warden's Ember Breath recharges.");
    check(trOf(w2, 'Battle Fury') && trOf(w2, 'Battle Fury').if[0].crit && (w2._notes || []).some(n => /no action called Ember Breath/.test(n)), 'recharge-on: a critical hit; an action it does not have is named in a note');
  }

  // ---- 9. target effects: condition (lasts round / next / save / fight; Prone through the engine's fall), push; each with an optional save
  {
    check(/effect "condition" must be/.test(msg({ when: 'onHit', do: [{ condition: { name: 'Sleepy' } }] })), 'a condition the engine does not read is refused');
    check(/effect "condition" must be/.test(msg({ when: 'onHit', do: [{ condition: { name: 'Stunned', lasts: 'save' } }] })), 'lasts: save without a save is refused');
    check(V({ traits: [{ when: 'onHit', do: [{ condition: { name: 'stunned', save: { ability: 'con', dc: 14 }, lasts: 'save' } }, { push: { ft: 10 } }] }] }).length === 0, 'a lower-case condition name and a push validate');
    const slam = { name: 'Quake', when: 'onHit', do: [{ condition: { name: 'Prone' } }, { push: { ft: 10 } }] };
    const { s, u, o, A, said } = mk([slam], { others: [{ at: [6, 5], ac: 1 }] });
    s.d20 = () => 15; s.attackOnce(u, A('Claw'), o[0], {});
    check(s.has(o[0], ['Prone']) && o[0].x === 8 && said(/knocked prone \(Warden's Quake\)/), `a hit knocks it prone and pushes it 10 ft (x ${o[0].x})`);
    const stun = mk([{ name: 'Daze', when: 'onHit', do: [{ condition: { name: 'Stunned', save: { ability: 'con', dc: 12 } } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    const rolls = [15, 1]; stun.s.d20 = () => rolls.shift() || 10; stun.s.attackOnce(stun.u, stun.A('Claw'), stun.o[0], {});
    const b = stun.o[0].buffs.find(x => x.data.condition === 'Stunned');
    check(b && b.expiry === 'repeat the save each round' && b.dc === 12 && b.saveAbility === 'con', 'a failed save: stunned, save ends (it repeats the save at the end of its turns)');
    stun.s.d20 = () => 20; stun.s.endTurn(stun.o[0]);
    check(!stun.s.has(stun.o[0], ['Stunned']), 'a successful repeat save ends it');
    const saved = mk([{ name: 'Daze', when: 'onHit', do: [{ condition: { name: 'Stunned', save: { ability: 'con', dc: 12 } } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    saved.s.d20 = () => 15; saved.s.attackOnce(saved.u, saved.A('Claw'), saved.o[0], {});
    check(!saved.s.has(saved.o[0], ['Stunned']) && saved.said(/resists Warden's Daze/), 'a successful first save: no condition');
    const nx = mk([{ name: 'Snare', when: 'onHit', do: [{ condition: { name: 'Restrained' } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    nx.o[0].turnNo = 3; nx.s.d20 = () => 15; nx.s.attackOnce(nx.u, nx.A('Claw'), nx.o[0], {});
    nx.o[0].turnNo = 4; nx.s.endTurn(nx.o[0]);
    check(!nx.s.has(nx.o[0], ['Restrained']), 'lasts next (the default without a save): gone at the end of its next turn');
    const im = mk([{ name: 'Fear', when: 'onHit', do: [{ condition: { name: 'Frightened', lasts: 'fight' } }] }], { others: [{ at: [6, 5], ac: 1, ext: { condImmune: ['frightened'] } }] });
    im.s.d20 = () => 15; im.s.attackOnce(im.u, im.A('Claw'), im.o[0], {});
    check(!im.s.has(im.o[0], ['Frightened']), 'a creature immune to the condition is not affected');
    const glue = mk([{ name: 'Glue', when: 'foeEnters', if: [{ within: 10 }], do: [{ condition: { name: 'Restrained', lasts: 'round' } }] }], { others: [{ at: [12, 5] }] });
    glue.s.current = glue.o[0]; glue.s.moveAlongSteps(glue.o[0], [{ x: 11, y: 5 }, { x: 10, y: 5 }, { x: 9, y: 5 }, { x: 8, y: 5 }, { x: 7, y: 5 }, { x: 6, y: 5 }], []);
    check(glue.s.has(glue.o[0], ['Restrained']) && glue.o[0].x === 7, `words combine: a foe stepping within 10 ft is restrained and its walk stops (x ${glue.o[0].x})`);
  }

  // ---- 10. distance: allyWithin, noAllyWithin, foeWithin, noFoeWithin (light has no word: the War Table has no light model)
  {
    const { s, u, o } = mk([], { others: [{ team: 'foes', at: [8, 5], name: 'Pal' }, { at: [5, 9], name: 'Foe' }] });
    const C = c => s.tCond(u, [c], {});
    check(C({ allyWithin: 15 }) && !C({ allyWithin: 10 }) && C({ noAllyWithin: 10 }) && !C({ noAllyWithin: 15 }), 'allyWithin / noAllyWithin: an ally 15 ft away');
    check(C({ foeWithin: 20 }) && !C({ foeWithin: 15 }) && C({ noFoeWithin: 15 }), 'foeWithin / noFoeWithin: a foe 20 ft away');
    o[0].hp = 0;
    check(C({ noAllyWithin: 30 }), 'an ally at 0 hit points does not count');
    const solo = mk([], { others: [{ at: [20, 5] }] });
    check(!solo.s.tCond(solo.u, [{ allyWithin: 0 }], {}) && solo.s.tCond(solo.u, [{ noAllyWithin: 100 }], {}), 'it never counts as its own ally');
    const lone = [{ name: 'Lone Hunter', when: 'beforeAction', if: [{ noAllyWithin: 30 }], do: [{ advantage: true }] }];
    const L = mk(lone, { others: [{ at: [6, 5] }, { team: 'foes', at: [20, 5], name: 'Far Pal' }] });
    let adv = null; const d0 = L.s.d20; L.s.d20 = function (a, d) { adv = !!a && !d; return d0.apply(this, arguments); };
    L.s.doAction(L.u, L.A('Claw'), { targets: [L.o[0]] });
    const alone = adv;
    L.o[1].x = 8; L.s.boardChanged(); L.s.doAction(L.u, L.A('Claw'), { targets: [L.o[0]] });
    check(alone === true && adv === false, 'noAllyWithin on beforeAction: advantage while its nearest ally is 70 ft away, none once one stands 15 ft away');
    const w = PW('Lone Hunter. While no ally is within 30 feet of the warden, the warden has advantage on attack rolls and saving throws.');
    check(w.ext.traits && w.ext.traits.length === 2 && w.ext.traits.every(t => t.if[0].noAllyWithin === 30 && t.do[0].advantage) && w.ext.traits.map(t => t.when).join() === 'beforeAction,onSave', 'alone-advantage: attack rolls and saves while no ally is within 30 ft');
  }
}

section('The Ashen Warden on the War Table: the v2 words through its statblock (and a pasted Cinder Brand), in AI-played fights');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', ctx);
  const ready = (m, id, n) => { m = cp(m); m.id = id; m.mode = 'custom'; m.count = n || 1; m.actions.forEach((a, i) => { a.id = id + i; }); return m; };
  const W0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'ashen-warden.txt'), 'utf8')).monsters[0];
  const tr = n => W0.ext.traits.filter(t => t.name === n);
  check(W0.ext.traits.length === 8 && ['afterDamaged', 'beforeDamaged', 'onDamaged', 'nearSave', 'foeEnters', 'beforeAction', 'allyDamaged'].every(w => W0.ext.traits.some(t => t.when === w)),
    'the Ashen Warden parses into eight v2 traits: ' + W0.ext.traits.map(t => t.name + ':' + t.when).join(', '));
  const cb = W0.actions.find(a => a.name === 'Core Blast');
  check(cb && JSON.stringify(cb.ext.req) === '[{"flag":"Molten"}]' && cb.ext.wtOnly && JSON.stringify(tr('Undying Core')[0].do) === '[{"heal":{"pct":50}},{"flag":"Molten"},{"fly":30},{"use":"Core Blast"}]',
    'Undying Core: half its HP back, the Molten flag, a flying speed, Core Blast at once; "Core Blast (Molten Form Only)" waits for the flag (ext.req)');
  check(tr('Shield the Forge')[0].reaction && tr('Lone Furnace')[0].if[0].noAllyWithin === 30 && tr('Grasping Cinders')[0].once === 'turn' && Tac.validateTraits(W0.ext, W0.actions).length === 0, 'its reaction guard, Lone Furnace and Grasping Cinders read; everything validates');
  check(!(W0._notes || []).some(n => /isn't modelled|nothing the simulator can model/.test(n)), 'no "isn\'t modelled" note is left: ' + (W0._notes || []).filter(n => /isn't modelled/.test(n)).join(' | '));
  // marks and a target effect have no statblock wording: pasted into Custom mechanics, as a user would
  const brand = [
    { name: 'Cinder Brand', when: 'onHit', if: [{ marked: { name: 'Cinder', min: 2 } }], do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 16 } } }, { unmark: 'Cinder' }] },
    { name: 'Cinder Brand', when: 'onHit', do: [{ mark: { name: 'Cinder', cap: 2 } }] },
  ];
  const warden = hp => { const w = ready(W0, 'warden'); w.ext.traits = w.ext.traits.concat(cp(brand)); if (hp) w.hp = hp; return w; };
  check(Tac.validateTraits(warden().ext, W0.actions).length === 0, 'with the pasted Cinder Brand it still validates');
  const gob = ready(Parser.parse(ctx.M.find(m => m.name === 'Goblin Warrior').text).monsters[0], 'gob', 2);
  const seen = {}, see = (k, n) => { seen[k] = (seen[k] || 0) + n; };
  let wallSteps = 0, throughWalls = 0, deadActs = 0, incapActs = 0, badHide = 0, events = 0, phaseFirst = 0, early = 0, second = 0;
  // odd seeds: the party plays blind, so it only learns of Fire Absorption by feeding it once (open: it knows and never does; vocab.absorb)
  let fedOpen = 0;
  for (const layout of [null, walled]) for (let i = 0; i < 6; i++) for (const hp of [0, 60]) {
    const res = Tac.runDay({ players: cp(ctx.PP), encounters: [{ monsters: [warden(hp), cp(gob)] }] }, { seed: 900 + i * 7919, record: true, layouts: layout ? { 0: layout } : undefined, know: i % 2 ? { party: 'blind' } : undefined });
    const acc = { wallSteps, throughWalls, deadActs, incapActs, badHide, events };
    for (const r of res) scanRules(r, layout, acc);
    ({ wallSteps, throughWalls, deadActs, incapActs, badHide, events } = acc);
    const T = res[0].events.map(e => e.text || ''), k = T.findIndex(t => /\(Undying Core\)/.test(t));
    see('absorbs', T.filter(t => /Ashen Warden absorbs \d+ fire damage/.test(t)).length);
    if (!(i % 2)) fedOpen += T.filter(t => /Ashen Warden absorbs \d+ fire damage/.test(t)).length;
    see('Fire Form', T.filter(t => /Fire Form hurts/.test(t)).length);
    see('Cinders', T.filter(t => /stopped in its tracks \(Ashen Warden's Grasping Cinders\)|pushes on past Ashen Warden's Grasping Cinders/.test(t)).length);
    see('Wrath', T.filter(t => /Ember Breath recharges \(Wrath Unbound\)/.test(t)).length);
    see('Undying Core', k >= 0 ? 1 : 0);
    see('marks', T.filter(t => /carries \d+ Cinder/.test(t)).length);
    see('alone adv', T.filter(t => /^Ashen Warden → [^:]*: Multiattack[^,]*\(adv/.test(t)).length);
    if (k >= 0 && /uses Core Blast \(Undying Core\)/.test(T.slice(k).join('\n'))) phaseFirst++;
    early += T.filter((t, j) => /unleashes Core Blast/.test(t) && (k < 0 || j < k)).length;
    if (hp && k >= 0 && T.slice(k).some(t => /Ashen Warden is slain/.test(t))) second++;
  }
  check(wallSteps === 0 && throughWalls === 0 && deadActs === 0 && badHide === 0, `the rule checks hold in 24 fights (walls ${wallSteps}, through walls ${throughWalls}, dead acting ${deadActs}, hides ${badHide}; ${events} events)`);
  check(['absorbs', 'Fire Form', 'Cinders', 'Wrath', 'Undying Core', 'marks', 'alone adv'].every(k => seen[k] > 0), 'every mechanic shows in the logs: ' + JSON.stringify(seen));
  check(phaseFirst === seen['Undying Core'] && early === 0, `each time Undying Core fires it uses Core Blast at once (${phaseFirst}/${seen['Undying Core']}), and Core Blast is never used before the Molten form (${early})`);
  check(second > 0, `at 60 HP the party drops it twice: the second time it dies (${second} fights)`);
  check(fedOpen === 0, `the party, which knows of Fire Absorption in open mode, never feeds it fire (${fedOpen} absorbed hits in the 12 open fights)`);
}

section('Fiorenzo Minuzzi on the War Table: his mechanics through the vocabulary, and v2\'s choices (AI_BASE.trait)');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const fio = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'fiorenzo.txt'), 'utf8')).monsters[0];
  const foe = (hp, ac, ext) => ({ id: 'tg', name: 'Target', mode: 'custom', hp, AC: ac, saveBonus: 2, count: 1, ext: Object.assign({ size: 'Medium' }, ext || {}), actions: [{ id: 'tg0', name: 'Cantrip', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d10', toHit: 7, target: 'enemy with most HP', ext: { range: 120 } }] });
  const mk = (o) => {
    o = o || {};
    const s = new Tac.Sim({ width: 40, height: 12, seed: o.seed || 9, record: true });
    const m = cp(fio); m.id = 'fio'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'fio' + i; });
    const ts = (o.foes || [foe(o.hp || 5000, o.ac || 15, o.tgExt)]).map((f, i) => Object.assign(cp(f), { id: 'tg' + i, name: 'Target ' + (i + 1) }));
    const u = Tac.expandTeam([m], 'foes', false)[0], tt = Tac.expandTeam(ts, 'party', false);
    u.x = 2; u.y = 5; tt.forEach((t, i) => { t.x = 25; t.y = 2 + i * 3; });
    s.units = [u].concat(tt); s.byId = {}; s.units.forEach(x => { s.byId[x.uid] = x; });
    s._last = {}; s.turnSeq = 1; s.round = 1; s.current = u; u.turnNo = 1; s.encountersLeft = 0; s.boardChanged(); s.units.forEach(x => s.v2Setup(x));
    return { s, u, t: tt[0], ts: tt, A: n => u.actions.find(a => a.name === n) };
  };
  const P = u => u.uses.get('res:Patience');
  const swings = s => s.events.filter(e => e.kind === 'attack' && /^Fiorenzo/.test(e.text)).length;
  {
    const { s, u } = mk();
    check(P(u) === 0 && u.traits && u.traits.turnEnd && u.traits.onDamaged && u.legResMax === 3 && u.legResName === 'Lucky Seam', 'he starts the fight with 0 Patience; Lucky Seam is 3 uses of Legendary Resistance');
    check(Tac.tierOf(Object.assign(cp(fio), { mode: 'custom' })) === 'boss', 'Lucky Seam makes him a boss-tier creature, as Legendary Resistance does for anyone');
    s.endTurn(u); check(P(u) === 3, 'a turn spent doing nothing: +3');
    s.turnSeq = 2; s.spend(u, u.actions.find(a => a.name === 'La Pazienza')); s.endTurn(u); check(P(u) === 5, 'shooting without moving: +2, capped at 5');
    s.damage(s.units[1], u, 4, { attack: true }); check(P(u) === 2, 'any damage: half lost, rounded up (5 → 2)');
  }
  {
    // damage during his own turn (an opportunity attack on the way) halves it before the end-of-turn gain
    const { s, u, t } = mk(); u.uses.set('res:Patience', 4); s.turnSeq = 3;
    s.damage(t, u, 3, { attack: true }); s.spend(u, u.actions.find(a => a.name === 'La Pazienza')); u.movedThisTurn = true; s.endTurn(u);
    check(P(u) === 3, 'hurt on his own turn: 4 → 2, then +1 at its end (moved and shot) = 3');
  }
  {
    const { s, u, A } = mk();
    check(s.usable(u, A('Aimed Shot')), 'Aimed Shot before moving'); u.movedThisTurn = true;
    check(!s.usable(u, A('Aimed Shot')) && s.usable(u, A('La Pazienza')), 'after walking: La Pazienza only');
    u.movedThisTurn = false; s.spend(u, A('Stitch Step'));
    check(s.usable(u, A('Aimed Shot')), 'a teleport is not a move: Aimed Shot after Stitch Step');
    s.spend(u, A('Stitch Step')); s.spend(u, A('Stitch Step'));
    check(!s.usable(u, A('Stitch Step')), 'Stitch Step: 3 a day');
  }
  {
    // a big target: every Patience goes into swings (one swing + one per point)
    const { s, u, t, A } = mk({ hp: 5000 }); u.uses.set('res:Patience', 4); s.R = Tac.makeRng(5);
    Tac.Sim.prototype.v2FlipBefore.call(s, u, A('Aimed Shot'), [t], null, {});
    const keep = s.v2FlipBefore; s.v2FlipBefore = () => false;
    s.doAction(u, A('Aimed Shot'), { targets: [t] }); s.v2FlipBefore = keep;
    check(swings(s) === 5 && P(u) === 0, `against a target with 5000 HP he spends all 4 Patience: ${swings(s)} swings, ${P(u)} left`);
    const se = s.events.filter(e => /Sniper's Eye/.test(e.text)).length;
    check(se <= 1, `Sniper's Eye on one hit of the five at most (${se})`);
  }
  {
    // the last foe, nearly dead: a point held is worth nothing once the fight ends, so every swing that makes the kill surer is bought
    const last = mk({ hp: 12, ac: 10 }); last.u.uses.set('res:Patience', 4);
    const kl = last.s.v2ExtraAttacks(last.u, last.A('Aimed Shot'), [last.t], 4, { first: {}, all: {} });
    check(kl === 4 && last.s.v2PointValue(last.u, 'Patience', last.s.v2Ctx(last.u, 0)) === 0, `the fight is nearly over: he spends all 4 (bought ${kl})`);
    // the same nearly dead target with a long fight still ahead (a 5000-HP foe far from it): the extra swings would be wasted on it, so he keeps them
    const { s, u, t, A } = mk({ foes: [foe(12, 10), foe(5000, 15)] }); u.uses.set('res:Patience', 4);
    const k = s.v2ExtraAttacks(u, A('Aimed Shot'), [t], 4, { first: {}, all: {} });
    check(k <= 1 && s.v2PointValue(u, 'Patience', s.v2Ctx(u, 0)) > 0, `a 12-HP target with the fight going on: he buys ${k} extra swings of 4 and keeps the rest`);
    // the stay-still term: a turn that leaves its movement unused earns a point more than one that walks; nothing past the cap
    const acc = s.v2Accrual(u, s.v2Ctx(u, 0));
    u.uses.set('res:Patience', 0);
    const still = acc.gain(['move', 'bonus'], 0), walk = acc.gain(['bonus'], 0);
    u.uses.set('res:Patience', 5);
    check(still > walk && walk > 0 && acc.gain(['move', 'bonus'], 0) === 0, `accrual: standing still ${still.toFixed(1)} > walking ${walk.toFixed(1)} > 0; at the cap 0`);
    const plainU = Tac.expandTeam([foe(30, 12)], 'foes', false)[0]; s.units.push(plainU); s.byId[plainU.uid] = plainU; s.v2Setup(plainU);
    check(plainU.traits === null && s.v2Accrual(plainU, s.v2Ctx(plainU, 0)) === null, 'a creature without traits: no accrual term (neutral)');
  }
  {
    // the coin: against a big, armoured, resistant target the insane shot is worth the risk; against one a plain shot drops, it is not
    const big = mk({ hp: 400, ac: 24, tgExt: { resist: ['piercing'] } }), small = mk({ hp: 20, ac: 12 });
    const fb = big.s.v2FlipBefore(big.u, big.A('Aimed Shot'), [big.t], null, {}), fs2 = small.s.v2FlipBefore(small.u, small.A('Aimed Shot'), [small.t], null, {});
    check(fb === true && fs2 === false, `Call the Shot: flips against AC 24 with resistance (${fb}), not against a 20-HP target a plain hit drops (${fs2})`);
    const tails = mk({ hp: 400 }); tails.u.uses.set('res:Patience', 3);
    const R = () => 0.9; R.d = n => 1 + Math.floor(0.5 * n); tails.s.R = R; tails.s.v2FlipBefore = () => true;
    tails.s.spend(tails.u, tails.A('Aimed Shot')); tails.s.doAction(tails.u, tails.A('Aimed Shot'), { targets: [tails.t] });
    check(swings(tails.s) === 0 && P(tails.u) === 3, 'tails: the action is burnt and all 3 Patience are kept');
    const heads = mk({ hp: 400, ac: 40, tgExt: { resist: ['piercing'] } });
    const Rh = () => 0.1; Rh.d = n => 1 + Math.floor(0.1 * n); heads.s.R = Rh; heads.s.v2FlipBefore = () => true;
    heads.s.doAction(heads.u, heads.A('Aimed Shot'), { targets: [heads.t] });
    const he = heads.s.events.filter(e => e.kind === 'attack' && /^Fiorenzo/.test(e.text))[0];
    check(he && he.crit && he.hit && he.dmg >= 4 * 2 + 7 + 3 * 2, `heads: an automatic critical hit against AC 40, resistance ignored (${he && he.text})`);
  }
  {
    // the Suit: advantage on saves against spells only
    const { s, u, t } = mk();
    let adv = []; const d0 = s.d20; s.d20 = function (a, d) { adv.push(!!a && !d); return d0.apply(this, arguments); };
    s._saveA = { name: 'Hold Person', _spell: { level: 2 } }; s.saveRoll(u, 30, t, 'wis');
    s._saveA = { name: 'Breath', ext: {} }; s.saveRoll(u, 30, t, 'dex');
    s._saveA = null;
    check(adv[0] === true && adv[1] === false, 'the Suit: advantage on a save against a spell, not against a breath');
    // Lucky Seam: three dangerous failed saves become successes, the fourth does not
    const L = mk(); L.s.d20 = () => 2; let saved = 0;
    L.u.v2P = Object.assign({}, L.u.v2P, { boss: Object.assign({}, L.u.v2P.boss, { legRes: 'rule' }) });    // the rule itself (the boss tier weighs each use: the boss-tier tests cover that)
    for (let i = 0; i < 4; i++) { L.s._saveStakes = 1; const r = L.s.saveRoll(L.u, 25, L.t, 'wis'); L.s._saveStakes = 0; if (r.success) saved++; }
    check(saved === 3 && L.s.events.filter(e => /uses Lucky Seam \(Legendary Resistance, \d left\)/.test(e.text)).length === 3, `Lucky Seam: ${saved} of 4 failed saves turned into successes`);
  }
  {
    // Fitted Cut through the reaction layer: a hit by 3 or less becomes a miss; one reaction a round
    const { s, u, t } = mk();
    const big = { id: 'big', name: 'Big shot', actionSlot: 0, type: 'atk', dpr: '6d10', toHit: 10, targets: 1, _range: 120, ext: { range: 120, damageType: 'force' } };
    s.current = t; s.d20 = () => 13;
    const r1 = s.attackRoll(t, u, big, {}), r2 = s.attackRoll(t, u, big, {});
    check(!r1.hit && !u.reaction && r2.hit && s.events.some(e => /uses Fitted Cut/.test(e.text)), 'Fitted Cut: 23 against AC 22 becomes a miss; the next hit lands (one reaction a round)');
  }
  {
    // v2 in a fight: he shoots, spends Patience on Aimed Shot when he has it, and the log says what happened
    const day = { players: [Object.assign(foe(400, 14), { id: 'p1', name: 'Knight' }), Object.assign(foe(400, 14), { id: 'p2', name: 'Squire' })], encounters: [{ monsters: [Object.assign(cp(fio), { id: 'fio', mode: 'custom', count: 1, hp: 300, actions: cp(fio.actions).map((a, i) => Object.assign(a, { id: 'fio' + i })) })] }] };
    let aimed = 0, gained = 0, flips = 0;
    for (let i = 0; i < 6; i++) { const r = Tac.runDay(cp(day), { seed: 40 + i, record: true })[0]; aimed += r.events.filter(e => /spends \d+ Patience/.test(e.text)).length; gained += r.events.filter(e => /gains \d+ Patience/.test(e.text)).length; flips += r.events.filter(e => /flips the coin \(Call the Shot\)/.test(e.text)).length; }
    check(gained > 0 && aimed > 0, `six fights against two slow 400-HP targets: he builds Patience (${gained} gains) and spends it on Aimed Shot (${aimed} times), flips ${flips} coins`);
  }
}

/* rules pass 2 (docs/ai-v2.md "Rules accuracy pass 2"): its sections share these builders */
} // part custom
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

if (part('custom')) {
section('Rules pass 2: an AC reaction against melee attacks only');
{
  const act = (m, re) => m.actions.find(a => re.test(a.name));
  const scope = (m, re) => { const x = act(m, re); return x && ((x.ext.react && x.ext.react.against) || 'any'); };
  const srdScopes = ['Bandit Captain', 'Knight', 'Gladiator', 'Warrior Veteran'].map(n => scope(R2.srd(n), /Parry/));
  check(srdScopes.every(x => x === 'melee'), 'SRD Parry (Bandit Captain, Knight, Gladiator, Warrior Veteran) is against melee: ' + srdScopes);
  check(scope(R2.file('pasquale.txt'), /^Parry/) === 'melee' && scope(R2.file('malenia.txt'), /Parry/) === 'melee' && scope(R2.file('bandit-captain-2014.txt'), /Parry/) === 'melee', 'Pasquale, Malenia and the 2014 Bandit Captain parry melee attacks');
  check(scope(R2.file('fiorenzo.txt'), /Fitted Cut/) === 'any' && scope(R2.file('dorian-homebrew.txt'), /Molten Screen/) === 'any', '"when he is hit by an attack" is any attack (Fitted Cut, Molten Screen)');
  const made = text => scope(R2.ready(R2.cp(Parser.parse('Tester\nMedium humanoid, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\nSword. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 6 (1d8 + 2) slashing damage.\nReactions\n' + text).monsters[0]), 'tester'), /Deflect/);
  check(made('Deflect. The tester adds 2 to its AC against one ranged attack that would hit it.') === 'ranged', 'a "ranged attack" wording is against ranged attacks');
  check(made('Deflect. The tester adds 2 to its AC against one melee or ranged attack that would hit it.') === 'any', '"melee or ranged attack" is any');
  const dragon = R2.srd('Adult Red Dragon'), kraken = R2.ready(R2.cp(Parser.parse('Long Arm\nHuge monstrosity, neutral\nArmor Class 15\nHit Points 100 (10d12 + 30)\nSpeed 30 ft.\nSTR 20 (+5) DEX 10 (+0) CON 16 (+3) INT 5 (-3) WIS 10 (+0) CHA 5 (-3)\nChallenge 8 (3,900 XP)\nActions\nTentacle. Melee Weapon Attack: +8 to hit, reach 20 ft., one target. Hit: 14 (2d8 + 5) bludgeoning damage.').monsters[0]), 'longarm');
  check(dragon.actions.every(a => a.ext.melee === undefined) && act(kraken, /Tentacle/).ext.melee === true, 'ext.melee is written only for a melee reach over 10 ft');

  const shot = (name, range, ext) => ({ id: 'shot', name, actionSlot: 0, type: 'atk', dpr: '6d12', toHit: 10, targets: 1, _range: range, ext: Object.assign({ range, damageType: 'piercing' }, ext) });
  // a Knight (AC 18) hit by exactly 1: Parry would turn it
  const hitIt = (who, a, ax) => {
    const b = R2.board([[R2.pc('Fighter'), ax === undefined ? 5 : ax, 5]], [[who, 6, 5]]), s = b.s, att = b.p[0], tgt = b.f[0];
    s.current = att; s.d20 = () => tgt.baseAC - 9;
    const r = s.attackRoll(att, tgt, a, {});
    return { hit: r.hit, reaction: tgt.reaction, ac: r.ac };
  };
  const knight = () => R2.srd('Knight');
  const far = hitIt(knight(), shot('Bow', 120), 20), near = hitIt(knight(), shot('Sword', 5)), reach = hitIt(knight(), shot('Tentacle', 20, { melee: true }));
  check(far.hit && far.reaction && far.ac === knight().AC, `a ranged attack: no Parry, the reaction is kept (AC ${far.ac})`);
  check(!near.hit && !near.reaction && near.ac === knight().AC + 2, `a melee attack: Parry, +2 AC, the hit becomes a miss (AC ${near.ac})`);
  check(!reach.hit && !reach.reaction, 'a 20-ft melee reach is still melee');
  const bolt = hitIt(knight(), shot('Arcane Burst', 120, { anyRange: true }), 5), bolt2 = hitIt(knight(), shot('Arcane Burst', 120, { anyRange: true }), 20);
  check(!bolt.hit && bolt2.hit, '"Melee or Ranged" with one range: a melee attack up close, ranged from afar');
  const fioShot = hitIt(R2.file('fiorenzo.txt'), shot('Bow', 120), 20);
  check(!fioShot.hit && !fioShot.reaction, 'Fitted Cut answers a ranged attack too');
}

section('Rules pass 2: Magic Resistance only against spells and other magical effects');
{
  const golem = () => R2.srd('Stone Golem');
  const mr = golem().actions.find(a => /Magic Resistance/.test(a.name));
  check(mr && mr.buff.condition === 'Saves with Advantage' && mr.ext.vsMagic === true, 'the Stone Golem\'s Magic Resistance: the same buff as before, marked vsMagic');
  check(['malenia.txt', 'long-homebrew-boss.txt'].every(f => R2.file(f).actions.some(a => /Magic Resistance/.test(a.name) && a.ext.vsMagic)), 'merged passives (Malenia, the Ember Tyrant) keep the mark');
  const made = text => Parser.parse('Tester\nMedium fiend, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\n' + text).monsters[0].actions[0];
  const magicOf = text => !!(made(text).ext || {}).magicEffect;
  check(magicOf('Mind Blast. The tester emits a wave of magical force. Each creature in a 30-foot cone must make a DC 13 Wisdom saving throw, taking 10 (3d6) psychic damage on a failed save, or half as much damage on a successful one.'), 'an entry that says it is magical: magicEffect');
  check(!magicOf('Fire Breath. The tester exhales fire in a 30-foot cone. Each creature in that area must make a DC 13 Dexterity saving throw, taking 10 (3d6) fire damage on a failed save, or half as much damage on a successful one.'), 'a breath weapon is not magic');
  check(!magicOf('Venom Spray. Each creature in a 15-foot cone must make a DC 13 Constitution saving throw or be poisoned for 1 minute. The poison can be removed only by magic.'), '"removed only by magic" does not make the effect magic');
  check(!magicOf('Crush. The tester hurls nonmagical rubble. Each creature in a 15-foot cone must make a DC 13 Strength saving throw, taking 10 (3d6) bludgeoning damage on a failed save.'), '"nonmagical" is not magic');

  // the rolls: how many d20s a save of the golem rolls with advantage
  const advOn = (target, a, opts) => {
    const b = R2.board([[R2.pc('Wizard'), 3, 5]], [[target, 8, 5]]), s = b.s, t = b.f[0];
    for (const x of t.actions) if ((x.actionSlot === 5 || x.actionSlot === 6) && x.type === 'buff') s.addBuff(t, t, x, x.buff);
    const seen = []; const d0 = s.d20; s.d20 = function (adv, dis) { seen.push(!!adv && !dis); return d0.apply(this, arguments); };
    s._saveA = a; s.saveRoll(t, 15, b.p[0], 'wis', opts); s._saveA = null;
    return { adv: seen[0], s, t, u: b.p[0] };
  };
  const hold = { name: 'Hold Person', _spell: { level: 2 } }, breath = { name: 'Fire Breath', ext: {} };
  check(advOn(golem(), hold).adv, 'Magic Resistance: advantage against Hold Person (a spell)');
  check(advOn(golem(), { name: 'Slow', ext: { innateSpell: true } }).adv && advOn(golem(), { name: 'Mind Blast', ext: { magicEffect: true } }).adv, 'and against an innate spell or a magical effect');
  check(!advOn(golem(), breath).adv && !advOn(golem(), null).adv, 'not against a breath weapon or a plain Strength save');
  check(!advOn(golem(), null, { conc: true }).adv && advOn(golem(), null, { magic: true }).adv, 'not on a concentration save; a caller saying "magic" (Counterspell) gets it');
  // a creature saved before ext.vsMagic: the name tells
  const old = golem(); delete old.actions.find(a => /Magic Resistance/.test(a.name)).ext.vsMagic;
  check(advOn(old, hold).adv && !advOn(old, breath).adv, 'a Magic Resistance saved before this reads the same');
  const plain = golem(); const p = plain.actions.find(a => /Magic Resistance/.test(a.name)); delete p.ext.vsMagic; p.name = 'Unshakeable';
  check(advOn(plain, breath).adv, 'another "advantage on saves" passive still counts on every save');
  // a lingering condition from a spell keeps being a spell for its repeat saves
  {
    const x = advOn(golem(), hold), s = x.s, t = x.t;
    s.addBuff(t, x.u, Object.assign({ id: 'hp' }, hold), { duration: 'repeat the save each round', condition: 'Restrained' }, { dc: 30, saveAbility: 'wis' });
    const seen = []; const d0 = s.d20; s.d20 = function (adv, dis) { seen.push(!!adv && !dis); return d0.apply(this, arguments); };
    s.endTurn(t);
    check(seen[0] === true, 'the repeat save against a spell\'s hold has advantage too');
  }
  // estimates: open mode reads the sheet, learn does not
  {
    const x = advOn(golem(), hold);
    check(Math.abs(x.s.kAdv(x.u, x.t, hold, 0.4) - 0.64) < 1e-9 && x.s.kAdv(x.u, x.t, breath, 0.4) === 0.4, 'open: the estimate of a save against a spell has the advantage, against a breath none');
    const b = R2.board([[R2.pc('Wizard'), 3, 5]], [[golem(), 8, 5]], { know: { party: 'learn' } }), t = b.f[0];
    for (const y of t.actions) if ((y.actionSlot === 5 || y.actionSlot === 6) && y.type === 'buff') b.s.addBuff(t, t, y, y.buff);
    check(b.s.kAdv(b.p[0], t, hold, 0.4) === 0.4, 'learn: the estimate is not told');
    const fio = R2.board([[R2.pc('Wizard'), 3, 5]], [[R2.file('fiorenzo.txt'), 8, 5]]);
    check(fio.s.saveAdvantage(fio.f[0], hold) && !fio.s.saveAdvantage(fio.f[0], breath), 'Fiorenzo\'s Suit is read by the same test');
  }
}

section('Rules pass 2: push effects read from statblocks');
{
  const act = (m, re) => m.actions.find(a => re.test(a.name));
  const oh = (m, re) => { const x = act(m, re); return x && x.ext.onHit; };
  const air = R2.srd('Air Elemental'), pq = R2.file('pasquale.txt');
  const w = oh(air, /Whirlwind/), bb = oh(pq, /Both Barrels/), sc = oh(pq, /Shoulder Check/);
  check(w && w.push === 20 && w.pushMaxSize === 'Medium', 'Whirlwind: pushed up to 20 ft, Medium or smaller (its targeting clause)');
  check(bb && bb.push === 10 && bb.pushMaxSize === 'Gargantuan' && sc && sc.push === 10, 'Both Barrels and Shoulder Check: 10 ft, any size');
  const head = 'Tester\nLarge giant, neutral\nArmor Class 15\nHit Points 60 (8d10 + 16)\nSpeed 30 ft.\nSTR 18 (+4) DEX 10 (+0) CON 14 (+2) INT 8 (-1) WIS 10 (+0) CHA 8 (-1)\nChallenge 3 (700 XP)\nActions\n';
  const one = text => Parser.parse(head + text).monsters[0].actions[0];
  const club = one('Club. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 13 (2d8 + 4) bludgeoning damage, and if the target is a Large or smaller creature, it is pushed up to 15 feet straight away from the tester.');
  check(club.ext.onHit && club.ext.onHit.push === 15 && club.ext.onHit.pushMaxSize === 'Large' && !club.ext.onHit.pushSave, 'a push on a hit, with the size the sentence gives');
  const shove = one('Shield Bash. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 9 (1d10 + 4) bludgeoning damage, and the target must succeed on a DC 14 Strength saving throw or be pushed 10 feet away from the tester.');
  check(shove.ext.onHit && shove.ext.onHit.pushSave && shove.ext.onHit.pushSave.dc === 14 && shove.ext.onHit.pushSave.ab === 'str', 'a push behind a save of the hit waits for that save');
  const gust = one('Gust. Each creature in a 15-foot cone must succeed on a DC 13 Strength saving throw or be pushed 10 feet away from the tester.');
  check(gust && gust.type === 'debuff' && gust.ext.onHit.push === 10 && gust.ext.wtOnly, 'a save that only pushes is kept, War Table only');
  check(!one('Club. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 13 (2d8 + 4) bludgeoning damage, and the tester pushes on.').ext.onHit, 'no distance, no push');

  // on the board: failed save pushes straight away; walls and bodies stop it; size limit
  const blast = (ex, dc) => ({ id: 'blast', name: 'Blast', actionSlot: 0, type: 'atk', dpr: '1d4', toHit: dc, useSaves: true, targets: 1, _range: 60, ext: { range: 60, saveAbility: 'str', onHit: Object.assign({ push: 20, pushMaxSize: 'Medium' }, ex) } });
  const go = (a, opts) => {
    const o = opts || {};
    const b = R2.board([[o.pc || R2.pc('Fighter'), 10, 5]].concat(o.more || []), [[o.foe || R2.srd('Bandit Captain'), 9, 5]], o.sim), s = b.s, t = b.p[0], u = b.f[0];
    t.hp = t.maxHp = 500;
    s.resolveAttackAction(u, a, [t]);
    return { x: t.x, y: t.y, s, t, u };
  };
  check(go(blast({}, 60)).x === 14, 'a failed save: pushed 20 ft straight away');
  check(go(blast({}, 0)).x === 10, 'a passed save: no push');
  check(go(blast({}, 60), { sim: { cells: { '13,5': { t: 'wall' } } } }).x === 12, 'a wall stops the push short');
  check(go(blast({}, 60), { more: [[R2.pc('Rogue'), 12, 5]] }).x === 11, 'a creature in the way stops it: no stacking');
  check(go(blast({ pushMaxSize: 'Small' }, 60)).x === 10, 'a Medium target is too big for "Small or smaller"');
  // a diagonal push does not slip between two walls
  {
    const b = R2.board([[R2.pc('Fighter'), 10, 6]], [[R2.srd('Bandit Captain'), 9, 5]], { cells: { '11,6': { t: 'wall' }, '10,7': { t: 'wall' } } });
    b.s.push(b.f[0], b.p[0], 10);
    check(b.p[0].x === 10 && b.p[0].y === 6, 'no push diagonally between two walls');
  }
  // an attack: on a hit; with a save of its own, only on a failed one
  const swing = ex => ({ id: 'sw', name: 'Swing', actionSlot: 0, type: 'atk', dpr: '1d4', toHit: 40, targets: 1, _range: 5, ext: { range: 5, onHit: Object.assign({ push: 10, pushMaxSize: 'Large' }, ex) } });
  check(go(swing({})).x === 12 && go(swing({ pushSave: { dc: 60, ab: 'str' } })).x === 12 && go(swing({ pushSave: { dc: 0, ab: 'str' } })).x === 10, 'on a hit; behind a save: only when it fails');
  const prone = Object.assign(swing({ pushOnRider: true }), { riderEffect: { dc: 60, buff: { duration: '1 round', condition: 'Is attacked with Advantage' } } });
  check(go(prone).x === 12 && go(Object.assign({}, prone, { riderEffect: { dc: 0, buff: prone.riderEffect.buff } })).x === 10, 'pushOnRider: the one save gives the condition and the push, or neither');
}

section('Rules pass 2: an area that cannot catch its target is no area');
{
  // a Cleric standing in a one-square gap of a wall column at x = 6 (the gap at y = 6)
  const gap = {}; for (let y = 0; y < 16; y++) if (y !== 6) gap['6,' + y] = { t: 'wall' };
  const sgOf = u => u.actions.find(a => /^Spirit Guardians/.test(a.name));
  const dummy = () => R2.srd('Bandit Captain');
  const setup = (fx, fy, cells) => {
    const b = R2.board([[R2.pc('Cleric'), 6, 6]], [[dummy(), fx, fy]], { cells });
    return { s: b.s, u: b.p[0], t: b.f[0], sg: sgOf(b.p[0]) };
  };
  {
    const { s, u, t, sg } = setup(7, 8, gap);       // within 15 ft, but round the corner behind the wall
    check(!!sg && s.dist(u, t) <= 15 && !s.los(u.x, u.y, t.x, t.y, true), 'the foe is within reach but out of sight round the wall');
    check(s.areaCatch(sg, t, u.x, u.y, [t], u) === null, 'no area catches it: areaCatch gives nothing, not an empty area');
    check(s.plan(u, sg, 0) === null && s.v2Aim(u, sg, t) === null, 'so neither picker casts it');
    s.current = u; u.turnNo = 1; s.turn(u);
    // it may step out of the gap and cast from where the foe is in sight; a zone is never empty, and whoever it hurts stands in it
    const hurt = s.events.some(e => e.kind === 'save' && /Spirit Guardians/.test(e.text));
    check(!s.zones.some(z => !z.cells.size) && (!hurt || s.zones.some(z => s.coversIn(z.cells, t))), `its turn casts no empty Spirit Guardians (cast: ${hurt}, from ${u.x},${u.y})`);
  }
  {
    const { s, u, t, sg } = setup(3, 9, {});         // open field: within 15 ft by squares, outside the round emanation
    check(s.dist(u, t) <= 15 && s.areaCatch(sg, t, u.x, u.y, [t], u) === null, 'a foe off the corner of the emanation is not caught either');
  }
  {
    const { s, u, t, sg } = setup(7, 6, gap);        // beside the gap, in sight: caught
    const ac = s.areaCatch(sg, t, u.x, u.y, [t], u);
    check(ac && ac.cells.length > 0, 'a foe it can reach is still caught');
  }
}

section('Rules pass 2: Magic Missile as separate darts');
{
  const mm = u => u.actions.find(a => /^Magic Missile/.test(a.name));
  const wiz = R2.pc('Wizard').ext.spellbook.spells.find(a => /^Magic Missile/.test(a.name));
  check(wiz.targets === 3 && wiz.dpr === '1d4 + 1' && wiz.upcastTargets === 1 && !wiz.upcast && wiz.ext.darts, 'the built Wizard: three darts of 1d4 + 1, one more per level above 1st');
  const read = Parser.parse('Tester\nMedium humanoid, neutral\nArmor Class 12\nHit Points 40 (9d8)\nSpeed 30 ft.\nSTR 9 (-1) DEX 14 (+2) CON 11 (+0) INT 17 (+3) WIS 12 (+1) CHA 11 (+0)\nChallenge 6 (2,300 XP)\nTraits\nSpellcasting. The tester is a 9th-level spellcaster (spell save DC 14, +6 to hit with spell attacks). It has the following wizard spells prepared:\n1st level (4 slots): magic missile\nActions\nDagger. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 4 (1d4 + 2) piercing damage.').monsters[0].ext.spellbook.spells[0];
  check(read.targets === 3 && read.dpr === '1d4 + 1' && read.ext.darts, 'a statblock caster\'s Magic Missile reads as darts');
  // the old shape (a day file, a saved party, a plain export) plays as darts
  const hardMage = fixture('hard-day.json').encounters[2].monsters.find(m => m.name === 'Mage');
  const old = Tac.expandTeam([hardMage], 'foes', false)[0];
  check(mm(old).targets === 3 && mm(old).dpr === '1d4 + 1' && mm(old).ext.darts && mm(old)._spell.upcastTargets === 1 && !mm(old)._spell.upcast, 'the old 3d4 + 3 attack at +99 is read as darts');

  const goblin = hp => { const g = R2.srd('Goblin Warrior'); g.hp = hp; return g; };
  const cast = (foes, L, opts) => {
    const b = R2.board([[R2.pc('Wizard'), 3, 5]], foes, opts), s = b.s, u = b.p[0];
    s.current = u; u.turnNo = 1; u.castAt = L || 0;
    const a = mm(u); s.spend(u, a); u.castAt = L || 0;
    s.doAction(u, a, { targets: [b.f[0]] });
    return { s, u, f: b.f, darts: s.events.filter(e => /Magic Missile.* dart/.test(e.text)) };
  };
  const three = cast([[goblin(1), 8, 4], [goblin(1), 8, 6], [goblin(1), 9, 5]]);
  check(three.darts.length === 3 && new Set(three.darts.map(e => e.target)).size === 3 && three.f.every(t => t.hp <= 0), `three darts go to three targets as each drops (${three.darts.map(e => e.target.split(':')[0])})`);
  const one = cast([[goblin(200), 8, 5]]);
  check(one.darts.length === 3 && one.darts.every(e => e.dmg >= 2 && e.dmg <= 5) && one.f[0].hp === 200 - one.darts.reduce((n, e) => n + e.dmg, 0), `each dart rolls its own 1d4 + 1 (${one.darts.map(e => e.dmg)})`);
  check(one.s.events.every(e => !/vs AC|CRIT|miss/.test(e.text)), 'no attack roll: no miss, no critical hit');
  const up = cast([[goblin(200), 8, 5]], 3);
  check(up.darts.length === 5, `cast with a 3rd-level slot: five darts (${up.darts.length})`);
  // armor, cover and Parry don't matter
  const knight = cast([[Object.assign(R2.srd('Knight'), { hp: 200, AC: 40 }), 8, 5]], 0, { cells: { '7,5': { t: 'cover' } } });
  check(knight.darts.length === 3 && knight.f[0].reaction, 'armor class and cover don\'t matter, and no Parry');
  // knowledge: a learning party re-picks on what it sees (the target drops), never on the true hit points
  const learn = cast([[goblin(1), 8, 4], [goblin(60), 8, 6]], 0, { know: { party: 'learn' } });
  check(learn.darts.length === 3 && learn.darts[0].target !== learn.darts[1].target, 'a downed target\'s remaining darts re-pick');
  const a = mm(one.u);
  check(one.s.hitChance(one.u, one.f[0], a) === 1, 'v2 reads a dart as certain to hit');
}

section('Rules pass 2: War Caster holds concentration with advantage');
{
  const rate = warCaster => {
    const w = R2.pc('Wizard'); if (warCaster) w.ext.warCaster = true;
    const b = R2.board([[w, 3, 5]], [[R2.srd('Bandit'), 9, 5]], { seed: 11, record: false }), s = b.s, u = b.p[0];
    u.saves = Object.assign({}, u.saves, { con: 0 }); u.saveBonus = 0; u.maxHp = 100000;
    let held = 0; const N = 4000;
    for (let i = 0; i < N; i++) { u.buffs = []; u.concentrating = 'spell'; u.hp = u.maxHp; s.damage(u, u, 20, {}); if (u.concentrating) held++; }
    return { rate: held / N, u, s, foe: b.f[0] };
  };
  const plain = rate(false), war = rate(true);
  check(Math.abs(plain.rate - 0.55) < 0.04 && Math.abs(war.rate - 0.7975) < 0.04, `DC 10, +0: held ${plain.rate.toFixed(3)} plain, ${war.rate.toFixed(3)} with War Caster (expect 0.55 / 0.80)`);
  check(war.u.warCaster === true && Math.abs(war.s.concFail(war.u, war.u, 0.4) - 0.16) < 1e-9 && plain.s.concFail(plain.u, plain.u, 0.4) === 0.4, 'v2\'s own estimate reads it');
}

section('Removed from the fight: Banishment, Maze, Plane Shift (rules)');
} // part custom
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
if (part('custom')) {
{
  const setup = (opts, foeName) => {
    const b = R2.board([[BAN.give(R2.pc('Cleric'), 'banishment'), 3, 5], [R2.pc('Fighter'), 4, 7]], [[R2.srd(foeName || 'Hill Giant'), 10, 5], [R2.srd('Ogre'), 14, 9]], opts);
    const c = b.p[0], g = b.f[0];
    g.saves = Object.assign({}, g.saves, { cha: -40 });          // fails every Charisma save
    return { s: b.s, c, f: b.p[1], g, o: b.f[1], ba: BAN.act(c, /^Banishment/) };
  };
  let T = setup();
  check(T.ba && T.ba.ext.remove && T.ba.ext.remove.kind === 'banishment' && T.ba._range === 30 && T.ba._spell.conc && T.ba._spell.level === 4 && T.ba.buff.condition === 'Incapacitated',
    'Banishment is a level-4 concentration removal at 30 ft (2024), its plain-export stand-in Incapacitated');
  const home = { x: T.g.x, y: T.g.y };
  BAN.cast(T.s, T.c, T.ba, T.g);
  check(T.g.removed && T.g.removed.kind === 'banishment' && !T.g.onBoard && T.s.awayN === 1 && T.c.concentrating === T.ba.id && T.g.removed.until === T.c.concUntil && T.c.concUntil === T.s.round + 9,
    'a failed Charisma save takes it off the board, held by the caster\'s concentration for the minute (10 rounds)');
  check(!T.s.occupant(home.x, home.y, 2, null) && T.s.fits(T.o, home.x, home.y), 'its squares are free: anyone can stand there');
  const ctxF = T.s.v2Ctx(T.f, 30);
  check(!ctxF.foes.includes(T.g) && ctxF.foes.includes(T.o) && !T.s.enemiesOf(T.f).some(e => e === T.g && e.onBoard), 'the other side does not see it as a foe to fight');
  check(T.s.unitState(T.g).away === 'banishment' && !T.s.unitState(T.g).onBoard, 'the replay state says it is away');
  // nothing reaches it: a damage zone on its old squares, the reach maps
  T.s.zones = [{ zid: 9, src: T.f.uid, id: 'zz', dmg: true, cells: new Set([home.x + home.y * T.s.W]), hit: {}, act: BAN.act(T.f, /./) }];
  const hpG = T.g.hp; T.s.zoneTick(T.g); T.s.zoneEnter(T.g); T.s.zones = [];
  check(T.g.hp === hpG && !T.s.takenFor(T.o)[home.x + home.y * T.s.W], 'a damage zone on its old squares does not touch it, and its squares are not taken');
  // the caster's concentration breaks: it comes back to the space it left
  T.s.endConcentration(T.c, 'a test');
  check(!T.g.removed && T.g.onBoard && T.g.x === home.x && T.g.y === home.y && T.s.awayN === 0 && T.s.events.some(e => /Hill Giant reappears: Banishment/.test(e.text)), 'a broken concentration brings it back where it stood');
  // its space is taken: the nearest free one its (Large) body fits
  BAN.cast(T.s, T.c, T.ba, T.g);
  T.o.x = home.x; T.o.y = home.y; T.s.boardChanged();
  T.s.endConcentration(T.c, 'a test');
  check(T.g.onBoard && !(T.g.x === home.x && T.g.y === home.y) && Math.max(Math.abs(T.g.x - home.x), Math.abs(T.g.y - home.y)) <= 3 && !T.s.occupant(T.g.x, T.g.y, 2, T.g),
    `its space taken by the Ogre, it reappears in the nearest one it fits (${T.g.x},${T.g.y} for ${home.x},${home.y})`);
  // the caster drops / casts another concentration spell: it comes back
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g); T.s.downPC(T.c);
  check(T.g.onBoard && !T.g.removed, 'the caster dropping to 0 HP brings it back');
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g);
  const bless = BAN.act(T.c, /^Bless/); T.c.slotTurn = -1; T.s.spend(T.c, bless);
  check(T.g.onBoard && !T.g.removed && T.c.concentrating === bless.id, 'casting another concentration spell (Bless) brings it back');
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g); T.s.kill(T.c, T.g, 'test');
  check(T.g.onBoard && !T.g.removed, 'the caster dying brings it back');
  // a made save: nothing happens
  T = setup(); T.g.saves.cha = 40; BAN.cast(T.s, T.c, T.ba, T.g);
  check(T.g.onBoard && !T.g.removed && T.s.events.some(e => e.kind === 'save' && /Banishment.*saved/.test(e.text)), 'a made save leaves it on the board');
  // the minute is up: a giant comes back, a fiend (or elemental, fey, celestial, aberration) does not
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g); T.s.round = T.g.removed.until + 1; T.s.removalTick();
  check(T.g.onBoard && !T.g.dead && !T.c.concentrating, 'the full minute: a giant (not one of the five types) comes back and the spell ends');
  T = setup(); BAN.retype(T.g, 'Fiend (Demon)'); BAN.cast(T.s, T.c, T.ba, T.g); T.s.round = T.g.removed.until; T.s.removalTick();
  check(T.g.removed && !T.g.dead, 'a fiend is still away in the minute\'s last round');
  T.s.round++; T.s.removalTick();
  check(T.g.dead && T.g.fled === 'banished' && !T.g.onBoard && !T.g.removed && !T.c.concentrating && T.s.awayN === 0 && !T.s.foesStanding() === false,
    'a fiend held the full minute is gone for good (dead, fled: banished); the caster\'s concentration ends');
  const stays = type => { const X = setup(); BAN.retype(X.g, type); BAN.cast(X.s, X.c, X.ba, X.g); X.s.round = X.g.removed.until + 1; X.s.removalTick(); return X.g.dead; };
  check(['Aberration', 'Celestial', 'Elemental', 'Fey', 'Fiend (Devil)'].every(stays) && !['Undead', 'Dragon', 'Giant', 'Humanoid', 'Monstrosity'].some(stays), 'the five types stay away after the minute; undead, dragons, giants… come back');
  // Banishment ends the target's own concentration (2024: Incapacitated); the caster can be upcast for two
  T = setup(); T.g.concentrating = 'g-spell'; BAN.cast(T.s, T.c, T.ba, T.g);
  check(!T.g.concentrating, 'a banished creature loses its own concentration');
  T = setup(); T.o.saves = Object.assign({}, T.o.saves, { cha: -40 }); T.c.slots[4] = 1; T.c.castAt = 5; T.s.current = T.c; T.c.slotTurn = -1; T.s.spend(T.c, T.ba);
  T.s.doAction(T.c, T.ba, { targets: [T.g, T.o] }); T.s.current = null;
  check(T.g.removed && T.o.removed && T.s.awayN === 2, 'upcast at level 5 it takes two');
  T.s.endConcentration(T.c, 'test');
  check(T.g.onBoard && T.o.onBoard && T.s.awayN === 0, 'and both come back when it ends');
  // a removed creature's turn: nothing but its "until its next turn" effects ending
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g);
  T.f.buffs.push({ id: 'touch', name: 'Touch', src: T.g.uid, data: { condition: 'Paralyzed' }, expiry: '1 round' });
  const hp0 = T.f.hp, n0 = T.s.events.length; T.s.awayTurn(T.g);
  check(!T.f.buffs.some(b => b.id === 'touch') && T.f.hp === hp0 && T.s.events.slice(n0).every(e => e.kind === 'skip'), 'its turn: its 1-round effects end, it does nothing else');
  // innate: a statblock's "1/Day: Banishment" brings its own concentration
  {
    const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.srd('Ogre'), 10, 5]]);
    const ogre = b.f[0], ftr = b.p[0];
    const inn = BAN.mk('banishment', BAN.SD.banishment, { dc: 30, atk: 22, mod: 3, lvl: 9, cantripDice: 2 }, { freq: '1/day' });
    inn.id = 'ogre-banish'; inn.ext.innateSpell = true; const ia = Object.assign({}, Tac.finalizeAction ? Tac.finalizeAction(inn) : inn);
    ia._range = 30; ogre.actions.push(ia); ogre.uses.set(ia.id, 1); ftr.saves = { cha: -40 };
    b.s.current = ogre; b.s.spend(ogre, ia); b.s.doAction(ogre, ia, { targets: [ftr] }); b.s.current = null;
    check(ftr.removed && ogre.concentrating === ia.id && ogre.concUntil === b.s.round + 9, 'an innate Banishment (1/day) removes and holds it by concentration');
    b.s.kill(ogre, ftr, 'test');
    check(ftr.onBoard && !ftr.removed, 'and the caster\'s death brings the party member back');
  }
  // Maze: no save; a Study check (DC 20) each turn; escapes end the spell
  const mazeSet = intScore => {
    const b = R2.board([[BAN.give(R2.pc('Wizard'), 'maze'), 3, 5]], [[R2.srd('Hill Giant'), 10, 5]]);
    const w = b.p[0], g = b.f[0];
    if (intScore !== undefined) BAN.retype(g, g.tpl.type, { scores: Object.assign({}, g.tpl.ext.scores, { int: intScore }) });
    g.saves = Object.assign({}, g.saves, { cha: 40, int: 40 });
    return { s: b.s, w, g, ma: BAN.act(w, /^Maze/) };
  };
  let M = mazeSet(3);
  check(M.ma && M.ma._spell.level === 8 && M.ma.saveDC === 99 && M.ma.ext.remove.dc === 20 && M.ma._range === 60, 'Maze: level 8, 60 ft, no save, DC 20 to escape');
  BAN.cast(M.s, M.w, M.ma, M.g);
  check(M.g.removed && M.g.removed.kind === 'maze' && M.w.concUntil === M.s.round + 99, 'no save: it is in the maze, held for ten minutes (100 rounds)');
  for (let i = 0; i < 20; i++) M.s.awayTurn(M.g);
  check(M.g.removed && M.s.intCheck(M.g) === -4, 'Int 3 (-4): it never escapes (20 turns)');
  M = mazeSet(50); BAN.cast(M.s, M.w, M.ma, M.g); M.s.awayTurn(M.g);
  check(!M.g.removed && M.g.onBoard && !M.w.concentrating && M.s.events.some(e => /finds one/.test(e.text)), 'Int 50 (+20): its first Study finds the way out, and the spell ends');
  M = mazeSet(3); M.w.concentrating = null; BAN.cast(M.s, M.w, M.ma, M.g);
  const z = { zid: 1, src: M.g.uid, id: 'gz', follow: true, dmg: true, spec: { shape: 'emanation', size: 15 }, cells: new Set([0]), hit: {} };
  check(M.s.zoneCells(z).size === 0, 'a zone that follows a mazed creature (Spirit Guardians) catches nobody on the board');
  // Plane Shift: the 2024 spell has no hostile use; under the 2014 rule a touch, a Charisma save, gone for good
  const psSet = (rule, ac) => {
    const b = R2.board([[BAN.give(R2.pc('Cleric'), 'plane shift'), 3, 5]], [[R2.srd('Ogre'), 4, 5]], rule ? { rules: { planeShift: rule } } : {});
    const c = b.p[0], o = b.f[0];
    o.saves = Object.assign({}, o.saves, { cha: -40 }); if (ac) o.baseAC = ac;
    return { s: b.s, c, o, pa: BAN.act(c, /^Plane Shift/) };
  };
  let PS = psSet();
  check(PS.pa && PS.pa.ext.wtOnly && PS.pa.ext.remove.rule === '2014' && !PS.s.usable(PS.c, PS.pa), 'Plane Shift by default (2024): no hostile use, never usable; War Table only');
  PS = psSet('2014');
  check(PS.s.usable(PS.c, PS.pa) && PS.pa.ext.remove.toHit === 7, 'under the 2014 rule it is usable, with the caster\'s spell attack');
  BAN.cast(PS.s, PS.c, PS.pa, PS.o);
  check(PS.o.dead && PS.o.fled === 'banished' && !PS.o.onBoard && !PS.c.concentrating && !PS.s.foesStanding(), 'a hit and a failed save: gone for good, no concentration, the fight is won');
  PS = psSet('2014', 99); BAN.cast(PS.s, PS.c, PS.pa, PS.o);
  check(!PS.o.dead && PS.o.onBoard && PS.s.events.some(e => /melee spell attack .* misses/.test(e.text)), 'a miss: nothing happens');
  const lich = Parser.parse(R2.text('Lich')).monsters[0], lps = lich.actions.find(a => /^Plane Shift/.test(a.name));
  check(lps && lps.ext.remove && lps.ext.wtOnly && lps.freq && lps.freq.uses === 2, 'the Lich reads Plane Shift (2/day) as the War-Table-only removal');
  // the end of a fight: the party waits out a banishment (no turns), a fiend is gone, a giant comes back and the fight goes on
  T = setup(undefined, 'Hill Giant'); T.o.hp = 0; T.s.kill(T.o, T.f, 'test'); BAN.retype(T.g, 'Fiend'); BAN.cast(T.s, T.c, T.ba, T.g);
  const r0 = T.s.round; T.s.waitRounds = 0;
  check(!T.s.over() && T.s.waitOut() && T.s.round === r0 + 9 && T.s.waitRounds === 9 && T.s.events.some(e => e.kind === 'wait'), 'every foe gone or away: the party waits (9 rounds skipped, not counted against the cap)');
  T.s.round++; T.s.removalTick();
  check(T.g.dead && T.s.over() && !T.s.foesStanding(), 'the minute up, the fiend is gone: the party has won');
  T = setup(); T.o.hp = 0; T.s.kill(T.o, T.f, 'test'); BAN.cast(T.s, T.c, T.ba, T.g); T.s.waitRounds = 0;
  T.s.waitOut(); T.s.round++; T.s.removalTick();
  check(T.g.onBoard && !T.g.dead && !T.s.over(), 'a giant comes back after the wait: the fight goes on');
  T = setup(); T.o.hp = 0; T.s.kill(T.o, T.f, 'test'); T.f.hp = 0; T.s.downPC(T.f); BAN.cast(T.s, T.c, T.ba, T.g);
  T.s.waitOut();
  check(T.f.stable, 'the waiting party stabilises its downed');
  T = setup(); BAN.cast(T.s, T.c, T.ba, T.g);
  check(!T.s.waitOut(), 'no wait while a foe is still on the board');
  // a whole fight with a foe that only ever banishes (DC 40, at will) and two who hit: it ends, inside the cap
  {
    const banisher = R2.srd('Ogre'); banisher.name = 'Ogre Banisher';
    const inn = BAN.mk('banishment', BAN.SD.banishment, { dc: 40, atk: 32, mod: 3, lvl: 9, cantripDice: 2 }, { freq: 'at will' });
    inn.id = 'ob-banish'; inn.ext.innateSpell = true; banisher.actions = [inn];
    const t0 = Date.now(), res = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Barbarian')], encounters: [{ monsters: [Object.assign(banisher, { id: 'ob', mode: 'custom', count: 1 }), Object.assign(R2.srd('Ogre'), { id: 'o2', count: 2 })] }] }, { seed: 4, record: true, maxRounds: 30 });
    const r = res[0], waits = r.events.filter(e => e.kind === 'wait').length;
    check(r.rounds <= 30 + 10 * Math.max(1, waits) && Date.now() - t0 < 20000 && r.events.some(e => /is banished/.test(e.text)), `a foe that banishes at will: the fight ends (${r.won ? 'won' : 'not won'}, ${r.rounds} rounds, ${waits} waits, ${r.events.filter(e => /is banished/.test(e.text)).length} banished)`);
  }
}

section('Removed from the fight: v2\'s value for a removal (v2Remove)');
const withLRb = (m, n) => { m.ext.legendaryResistance = n; return m; };
{
  const setup = (foes, know, spell) => {
    const b = R2.board([[BAN.give(R2.pc('Cleric'), spell || 'banishment'), 3, 5], [R2.pc('Fighter'), 4, 7], [R2.pc('Barbarian'), 4, 3]], foes.map((f, i) => [f, 12 + 3 * i, 5]), { know: { party: know || 'open' } });
    const c = b.p[0]; return { s: b.s, c, f: b.f, a: BAN.act(c, /^(Banishment|Maze|Plane Shift)/) };
  };
  const val = (T, t) => T.s.v2Remove(T.c, T.a, t, T.s.v2Ctx(T.c, 30), false);
  let T = setup([R2.srd('Hill Giant')]);
  check(val(T, T.f[0]) === 0, `a lone giant comes back unchanged after the wait: worth nothing (${val(T, T.f[0])})`);
  T = setup([R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')]);
  const giantV = val(T, T.f[0]);
  check(giantV > 10, `a giant among ogres: worth its turns while the ogres fall (${giantV.toFixed(1)})`);
  T = setup([R2.srd('Air Elemental')]);
  const elemV = val(T, T.f[0]);
  check(elemV > 20, `a lone elemental: gone for good once the minute is up, so worth something where a lone giant is worth nothing (${elemV.toFixed(1)})`);
  T = setup([withLRb(R2.srd('Air Elemental'), 3)]);
  const lrV = val(T, T.f[0]);
  check(lrV > 0 && Math.abs(lrV - elemV * 0.4 / 3) < 0.5, `with 3 Legendary Resistance (open): legRes / 3 of it, a poor target (${lrV.toFixed(1)} against ${elemV.toFixed(1)})`);
  T = setup([withLRb(R2.srd('Air Elemental'), 3)], 'blind');
  check(Math.abs(val(T, T.f[0]) - elemV) < elemV * 0.6 + 1, 'blind: no LR seen yet, the first cast is priced as an ordinary one (it shows the LR)');
  // its save matters
  T = setup([R2.srd('Air Elemental')]); T.f[0].saves = Object.assign({}, T.f[0].saves, { cha: 30 });
  check(val(T, T.f[0]) < 0.5, 'a save it cannot fail: worth nothing');
  // Maze: no save, the escape chance from its Int
  const M = setup([R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')], 'open', 'maze');
  const dull = M.s.v2Remove(M.c, M.a, M.f[0], M.s.v2Ctx(M.c, 30), false);
  M.f[0].saves = Object.assign({}, M.f[0].saves, { int: 19 });
  const bright = M.s.v2Remove(M.c, M.a, M.f[0], M.s.v2Ctx(M.c, 30), false);
  check(dull > bright && bright > 0, `Maze on a dull giant (Int save -3) is worth more than on one that finds its way out (${dull.toFixed(1)} > ${bright.toFixed(1)})`);
  // holding it: v2Holding counts the foe it holds away, so another concentration spell has to beat it
  T = setup([R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')]); T.f[0].saves = Object.assign({}, T.f[0].saves, { cha: -40 });
  T.c.concentrating = null; BAN.cast(T.s, T.c, T.a, T.f[0]);
  const held = T.s.v2Holding(T.c, T.s.v2Ctx(T.c, 30));
  check(T.f[0].removed && held > 5, `a running Banishment is held at ${held.toFixed(1)} (concSwap prices dropping it)`);
  const conc = T.s.concValue(T.s.units.find(u => u.team === 'foes' && u.onBoard), T.c);
  check(conc > 3 + 5, `the foes see what the Cleric's concentration holds (${conc.toFixed(1)}): worth breaking`);
  // the burn plan leaves Maze out (no save, nothing to burn); the follow-up Banishment on a non-extraplanar boss only delays it
  const MB = setup([withLRb(R2.srd('Hill Giant'), 3)], 'open', 'maze');
  const bp = MB.s.v2BurnPlan(MB.c, MB.s.v2Ctx(MB.c, 30), false);
  check(!bp || !(bp.cands || []).some(c => /^Maze/.test(c.a.name)), 'Maze is never a burn-plan candidate');
}
section('Removed from the fight: AI-played fights (nothing reaches a removed creature, every fight ends)');
{
  const day = (foes, opts) => ({ players: [R2.pc('Fighter'), R2.pc('Barbarian'), R2.pc('Wizard'), BAN.give(R2.pc('Cleric'), 'banishment')], encounters: [{ monsters: foes }] });
  let removals = 0, bad = 0, badAoe = 0, fights = 0, gone = 0, back = 0, waits = 0, capped = 0;
  for (let i = 0; i < 24; i++) {
    const foes = i % 3 === 0 ? [R2.srd('Air Elemental')] : i % 3 === 1 ? [R2.srd('Air Elemental'), R2.srd('Air Elemental'), R2.srd('Ogre'), R2.srd('Ogre')] : [R2.srd('Hill Giant'), R2.srd('Hill Giant'), R2.srd('Goblin Warrior')];
    foes.forEach((f, k) => { f.id = f.id + '#' + k; });
    const res = Tac.runDay(day(foes), { seed: 700 + i * 31, record: true, know: { party: i % 4 === 3 ? 'learn' : 'open' } });
    for (const r of res) {
      fights++;
      const away = new Set();
      for (const e of r.events) {
        if (e.kind === 'effect' && /is banished to|vanishes into/.test(e.text)) { removals++; }
        if (e.target && away.has(e.target) && !(e.kind === 'effect' && / reappears/.test(e.text))) bad++;
        if (e.kind === 'aoe' && (e.hits || []).some(h => away.has(h))) badAoe++;
        for (const k in e.state || {}) { if (e.state[k].away) away.add(k); else away.delete(k); }     // each state is the unit's whole state
        if (e.kind === 'flee' && /for good/.test(e.text)) gone++;
        if (/ reappears/.test(e.text || '')) back++;
        if (e.kind === 'wait') waits++;
      }
      if (r.rounds > 40 + 10 * waits) capped++;
    }
  }
  check(removals >= 3, `the AI casts Banishment in these fights (${removals} removals in ${fights} fights; ${gone} gone for good, ${back} back, ${waits} waits)`);
  check(!bad && !badAoe, `no event aims at a removed creature (${bad}) and no area catches one (${badAoe})`);
  check(!capped, 'every fight ends inside the round cap and its waits');
}

section('Target value: open mode reads a caster\'s kit (kDprKit, ordinary monsters)');
{
  const b = R2.board([[R2.pc('Wizard'), 3, 5], [R2.pc('Cleric'), 3, 7], [R2.pc('Fighter'), 5, 6]], [[R2.srd('Gladiator'), 10, 6], [R2.srd('Adult Red Dragon'), 14, 6]], {});
  const [wiz, cle, fig] = b.p, glad = b.f[0], drag = b.f[1], S = b.s;
  check(glad.v2P.w.dprKit === 1 && drag.v2P.w.dprKit === 0 && !wiz.v2P.w.dprKitPC, 'the kit reading is on for an ordinary monster, off for the boss tier and the party');
  const w0 = S.kDpr(glad, wiz), c0 = S.kDpr(glad, cle), f0 = S.kDpr(glad, fig);
  check(w0 > wiz.dpr * 3 && Math.abs(f0 - fig.dpr) < 0.01, `a Wizard with slots reads at its best spell (${w0.toFixed(1)} against the sheet's ${wiz.dpr}); a Fighter reads its sheet (${f0.toFixed(1)})`);
  fig.hp = 5;
  const c1 = S.kDpr(glad, cle);
  check(c1 > c0 + 10, `the Cleric reads higher once an ally is hurt: a heal undoes our damage (${c0.toFixed(1)} → ${c1.toFixed(1)})`);
  wiz.slots = wiz.slots.map(() => 0);
  check(Math.abs(S.kDpr(glad, wiz) - Math.max(wiz.dpr, 9)) < 4.6, `a Wizard out of slots reads as its cantrip (${S.kDpr(glad, wiz).toFixed(1)})`);
  check(Math.abs(S.kDpr(drag, cle) - S.kDprOpen(drag, cle)) < 1e-9, 'the boss tier keeps kDprOpen');
}

section('Target value 2: what a caster holds (kHeld, ordinary monsters)');
{
  const b = R2.board([[R2.pc('Wizard'), 3, 5], [R2.pc('Cleric'), 3, 7]], [[R2.srd('Gladiator'), 10, 6], [R2.srd('Adult Red Dragon'), 14, 6]], {});
  const [wiz, cle] = b.p, glad = b.f[0], drag = b.f[1], S = b.s;
  S.encountersLeft = 0;
  check(S.kHeld(glad, wiz) === 0 && S.kHeld(glad, cle) === 0, 'one fight alone: no slots are kept for later, nothing held');
  S.encountersLeft = 2;
  const w = S.kHeld(glad, wiz), c = S.kHeld(glad, cle);
  const lv = x => x.slots.reduce((s, n, k) => s + n * (k + 1), 0), P = glad.v2P;
  check(Math.abs(w - lv(wiz) * 2 / 3 * P.pacing.slot * P.w.heldSlot) < 1e-9, `two fights to come: two thirds of the Wizard's slot levels at pacing's price (${w.toFixed(1)})`);
  check(Math.abs(c - lv(cle) * 2 / 3 * P.pacing.slot * P.w.heldSlot * P.w.kitHeal) < 1e-9 && c > w * 2, `the Cleric's slots are heals in reserve, × kitHeal (${c.toFixed(1)})`);
  check(S.kHeld(drag, cle) === 0 && S.kHeld(wiz, glad) === 0, 'the boss tier and the party read nothing held');
  const ctx = S.v2Ctx(glad, 30);
  check(ctx.posture.kind === 'focus' && ctx.posture.t === cle, `the Gladiator's pick with fights to come: the Cleric (${ctx.posture.kind}:${ctx.posture.t && ctx.posture.t.name})`);
}

section('Target value: drawing fire off the others (danger.draw)');
{
  // a Gladiator at (10, 6) reaches the Wizard at (5, 6); the Fighter weighs a square in its reach against one far away
  const b = R2.board([[R2.pc('Fighter'), 2, 2], [R2.pc('Wizard'), 5, 6]], [[R2.srd('Gladiator'), 10, 6]], {});
  const [fig] = b.p, S = b.s, ctx = S.v2Ctx(fig, 30);
  const near = ctx.danger.draw(9, 6), far = ctx.danger.draw(2, 15);
  check(fig.v2P.w.drawFire > 0 && near > 0 && far === 0, `a square the Gladiator reaches takes some of its attacks off the Wizard (${near.toFixed(1)}), one it can't reach none (${far})`);
  const z = R2.board([[R2.pc('Fighter'), 2, 2]], [[R2.srd('Zombie'), 10, 6], [R2.srd('Zombie'), 12, 6]], {});
  check(z.f[0].v2P.w.drawFire === 0, 'mindless monsters weigh no fire drawn for others');
}

section('Target value: Parry is worth the hit it stops, nothing after it');
{
  const b = R2.board([[R2.pc('Fighter'), 9, 6]], [[R2.srd('Gladiator'), 10, 6]], {});
  const fig = b.p[0], gl = b.f[0], S = b.s, parry = gl.actions.find(x => x.actionSlot === 4 && x.buff && x.buff.ac !== undefined);
  const a = fig.actions.find(x => x.type === 'atk' && x.actionSlot === 0), ac = S.ac(gl);
  const S0 = m => ({ att: fig, tgt: gl, a, r: 14, d: 14, toHit: 0, total: ac + m, ac, hit: true, crit: false });
  S._strikeBy = fig; S._strikesLeft = 1;
  const stops = S.reactShieldValue(S0(1), gl, parry), wont = S.reactShieldValue(S0(6), gl, parry);
  const asShield = S.reactShieldValue(S0(6), gl, Object.assign({}, parry, { buff: Object.assign({}, parry.buff, { duration: '1 round' }) }));
  S._strikeBy = null; S._strikesLeft = 0;
  check(parry && parry.buff.duration === 'until next attack taken' && stops > 0 && wont === 0 && asShield > 0,
    `Parry: the hit it turns into a miss (${stops.toFixed(1)}), nothing for one it can't stop (${wont}); the same bonus lasting the round would be worth the swing still to come (${asShield.toFixed(1)})`);
}

section('Target value: a push from a failed save is worth where it lands (v2PushValue)');
{
  // a Druid at (9, 5) beside a Bandit Captain at (10, 5); the ledge board puts both on a 20-ft rise (x 9-11) above open ground
  const ledge = {}; for (let y = 0; y < 16; y++) for (let x = 9; x <= 11; x++) ledge[x + ',' + y] = { h: 4 };
  const mk = cells => { const b = R2.board([[R2.pc('Druid'), 9, 5]], [[R2.srd('Bandit Captain'), 10, 5]], { cells }); const d = b.p[0]; return { S: b.s, d, cap: b.f[0], tw: d.actions.find(a => /^Thunderwave/.test(a.name)) }; };
  const L = mk(ledge), F = mk({});
  const pp = L.S.pushPath(L.d, L.cap, 10);
  check(L.tw && pp.x === 12 && pp.y === 5 && pp.drop === 4, `pushPath: 10 ft off the rise to (${pp.x}, ${pp.y}), a 20-ft drop (${pp.drop})`);
  const hp0 = L.cap.hp; L.S.push(L.d, L.cap, 10);
  check(L.cap.x === pp.x && L.cap.y === pp.y && L.cap.hp < hp0 && L.S.has(L.cap, ['Prone']), 'push lands where pushPath said, and the fall hurts and knocks it prone');
  const L2 = mk(ledge), vL = L2.S.v2PushValue(L2.d, L2.tw, L2.cap, L2.S.v2Ctx(L2.d, 30)), vF = F.S.v2PushValue(F.d, F.tw, F.cap, F.S.v2Ctx(F.d, 30));
  check(vF > 0 && vL > vF + 5, `Thunderwave's push: out of reach on flat ground (${vF.toFixed(1)}), off a ledge more (the fall and Prone: ${vL.toFixed(1)})`);
}

section('The v2 custom mechanics in the scoring: what each side knows of a trait (kTraits)');
const VOC = (() => {
  const warden = () => R2.file('ashen-warden.txt');
  // a board with the trait holders found (tNearSetup), knowledge `know` for both sides
  const board = (party, foes, opts) => { const b = R2.board(party, foes, opts); b.s.tNearSetup(); return b; };
  const spell = (u, re) => u.actions.find(a => re.test(a.name));
  return { warden, board, spell };
})();
for (const know of ['open', 'blind', 'learn']) {
  const b = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 5]], { know: { party: know, foes: know } });
  const S = b.s, w = b.p[0], aw = b.f[0];
  const names = () => S.kTraits(w, aw, 'beforeDamaged').map(t => t.name).join(',');
  const before = names();
  check(S.kTraits(aw, aw, 'beforeDamaged').length === 1, `${know}: its own side reads its traits`);
  S.damage(w, aw, 12, { type: 'fire' });
  const after = names();
  check(know === 'open' ? before === 'Fire Absorption' && after === before : before === '' && after === 'Fire Absorption',
    `${know}: Fire Absorption known ${know === 'open' ? 'from the start' : 'only once the party has seen it absorb a hit'} (before "${before}", after "${after}")`);
  if (know !== 'open') {
    // the next fight: a fresh Warden of the same kind; blind forgets, learn remembers for the day
    const S2 = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 5]], { know: { party: know, foes: know } }).s;
    S2.mem = S.mem;
    const w2 = S2.units[0], aw2 = S2.units[1];
    check(S2.kTraits(w2, aw2, 'beforeDamaged').length === (know === 'learn' ? 1 : 0), `${know}: next fight, the same kind of creature: ${know === 'learn' ? 'remembered' : 'not known again until seen'}`);
  }
}
{
  // a bare +N to a roll is never "seen"
  const b = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 5]], { know: { party: 'blind', foes: 'blind' } });
  const kw = b.s.units[1].traits.nearSave[0];
  b.s.learnTrait(b.s.units[1], kw);
  check(b.s.kTraits(b.p[0], b.s.units[1], 'nearSave').length === 0, 'Kindled Ward (+2 to saves) is not something the table sees fire');
}

section('The v2 custom mechanics in the scoring: absorption (C7, vocab.absorb)');
{
  // the Wizard 40 ft from the Warden (Fire Absorption) and from a plain twin with no traits
  const twin = () => { const m = VOC.warden(); m.id = 'twin'; m.name = 'Plain Warden'; delete m.ext.traits; return m; };
  const b = VOC.board([[R2.pc('Wizard'), 4, 5]], [[VOC.warden(), 12, 3], [twin(), 12, 9]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, w = b.p[0], [aw, pw] = b.f, ctx = S.v2Ctx(w, 30), fb = VOC.spell(w, /^Fire Bolt/), rf = VOC.spell(w, /^Ray Of Frost/);
  const vA = S.v2Value(w, fb, aw, ctx), vP = S.v2Value(w, fb, pw, ctx), fo = {};
  const eA = S.expected(w, fb, aw, fo);
  check(eA === 0 && fo.feed > 5 && S.expected(w, fb, pw) > 5, `Fire Bolt on Fire Absorption: no damage expected (${eA}), ${fo.feed.toFixed(1)} HP fed; on the plain twin ${S.expected(w, fb, pw).toFixed(1)}`);
  check(vA.val < 0 && vP.val > 0,`so it is worth less than nothing (${vA.val.toFixed(1)}) where the twin is worth ${vP.val.toFixed(1)}`);
  check(Math.abs(S.v2Value(w, rf, aw, ctx).val - S.v2Value(w, rf, pw, ctx).val) < 1e-9, 'Ray of Frost (cold) is worth the same on both');
  // off: the old reading
  w.v2P = JSON.parse(JSON.stringify(w.v2P)); w.v2P.vocab.absorb = 0;
  check(S.expected(w, fb, aw) === S.expected(w, fb, pw), 'vocab.absorb 0: the absorption is not read (the old play)');
}
{
  // a mix: "slashing + fire" half absorbed, a reduce word per instance
  const m = VOC.warden(); m.ext.traits = [{ name: 'Ember Hide', when: 'beforeDamaged', if: [{ dmgType: ['fire'] }], do: [{ absorb: true }] }, { name: 'Plates', when: 'beforeDamaged', do: [{ reduce: 3 }] }];
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[m, 5, 5]], { know: { party: 'open', foes: 'open' } });
  const f = b.p[0], aw = b.f[0], sw = f.actions.find(a => a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5);
  const k1 = b.s.kAbsorb(f, Object.assign({}, sw, { ext: Object.assign({}, sw.ext, { damageType: 'slashing + fire' }) }), aw), k2 = b.s.kAbsorb(f, sw, aw);
  check(k1 && k1.share === 0.5 && k1.reduce === 3 && k2 && k2.share === 0 && k2.reduce === 3, `kAbsorb: a mixed slashing + fire swing half absorbed after 3 off (${JSON.stringify(k1)}); plain slashing only reduced (${JSON.stringify(k2)})`);
}
{
  // its own side: a Fireball that catches an absorbing ally is cheaper than one that catches a plain one (vocab.absorbAlly)
  const mage = () => R2.file('mage-2014.txt');
  const b = VOC.board([[R2.pc('Fighter'), 20, 5]], [[mage(), 4, 5], [VOC.warden(), 19, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, mg = b.f[0], aw = b.f[1], fbl = VOC.spell(mg, /^Fireball/);
  const twin = R2.file('ashen-warden.txt'); delete twin.ext.traits;
  const b2 = VOC.board([[R2.pc('Fighter'), 20, 5]], [[mage(), 4, 5], [twin, 19, 5]], { know: { party: 'open', foes: 'open' } });
  aw.hp = 60; b2.f[1].hp = 60;
  check(fbl && S.friendPenalty(mg, fbl, [aw]) < 0 && b2.s.friendPenalty(b2.f[0], VOC.spell(b2.f[0], /^Fireball/), [b2.f[1]]) > 0,
    `a Mage's Fireball on a hurt Warden ally is a heal (${S.friendPenalty(mg, fbl, [aw]).toFixed(1)}), on a plain twin a cost (${b2.s.friendPenalty(b2.f[0], VOC.spell(b2.f[0], /^Fireball/), [b2.f[1]]).toFixed(1)})`);
}

section('The v2 custom mechanics in the scoring: retaliation (C3, vocab.retaliate)');
{
  const thorns = [{ name: 'Thorns', when: 'onDamaged', if: [{ attack: true }, { melee: true }, { within: 5 }], do: [{ damage: { dice: '2d10', type: 'fire' } }] }];
  const ogre = tr => { const m = R2.srd('Ogre'); m.ext.traits = tr; return m; };
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[ogre(thorns), 5, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], o = b.f[0];
  const melee = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5), bow = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && (a._range || 5) > 30);
  const r5 = S.v2Retal(f, melee, o, 5), r10 = S.v2Retal(f, melee, o, 10), rb = bow ? S.v2Retal(f, bow, o, 5) : 0;
  check(r5 > 5 && r5 < 22 && r10 === 0 && rb === 0, `Thorns: a melee swing from 5 ft expects ${r5.toFixed(1)} back (hits × 11), from 10 ft none (${r10}), a bow shot none (${rb})`);
  const blind = VOC.board([[R2.pc('Fighter'), 4, 5]], [[ogre(thorns), 5, 5]], { know: { party: 'blind', foes: 'blind' } });
  check(blind.s.v2Retal(blind.p[0], melee, blind.f[0], 5) === 0, 'blind: unknown until it has hurt someone');
  const once = VOC.board([[R2.pc('Fighter'), 4, 5]], [[ogre([Object.assign({}, thorns[0], { reaction: true })]), 5, 5]], { know: { party: 'open', foes: 'open' } });
  const ro = once.s.v2Retal(once.p[0], melee, once.f[0], 5);
  check(ro > 0 && ro < r5, `a reaction retaliation fires once: ${ro.toFixed(1)} expected (the chance any hit lands × 11) against ${r5.toFixed(1)}`);
}

section('The v2 custom mechanics in the scoring: phases (C1, kRevive; vocab.revive off by default)');
{
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 5, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], aw = b.f[0];
  check(S.kRevive(f, aw) === 95, `Undying Core: it comes back with half of 190 (${S.kRevive(f, aw)})`);
  S.tMark(aw, aw.traits.afterDamaged.find(t => t.name === 'Undying Core'));
  check(S.kRevive(f, aw) === 0, 'used (once a day): nothing left to come back with');
  const bb = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 5, 5]], { know: { party: 'blind', foes: 'blind' } });
  check(bb.s.kRevive(bb.p[0], bb.f[0]) === 0, 'blind: unknown before it is seen (and once seen it is spent)');
  // with the weight on, a near-dead Warden's kill is worth less than a near-dead twin's
  const twin = R2.file('ashen-warden.txt'); delete twin.ext.traits;
  const b2 = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 5, 5], [twin, 5, 7]], { know: { party: 'open', foes: 'open' } });
  const F = b2.p[0]; F.v2P = JSON.parse(JSON.stringify(F.v2P)); F.v2P.vocab.revive = 1;
  b2.f.forEach(o => { o.hp = 8; });
  const sw = F.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5), cx = b2.s.v2Ctx(F, 30);
  const vR = b2.s.v2Value(F, sw, b2.f[0], cx).val, vT = b2.s.v2Value(F, sw, b2.f[1], cx).val;
  check(vR < vT - 5, `vocab.revive 1: dropping it is not a kill (${vR.toFixed(1)} against ${vT.toFixed(1)} for the twin)`);
}

section('The v2 custom mechanics in the scoring: movement triggers (C6, vocab.enter)');
{
  // a Barbarian 35 ft from an Ogre whose reach of 10 ft stops anyone who walks in (no save): walking in leaves it 10 ft short, a handaxe does not
  const halt = [{ name: 'Halt', when: 'foeEnters', if: [{ within: 10 }, { foe: true }], do: [{ stop: true }] }];
  const pick = off => {
    const og = R2.srd('Ogre'); og.ext.traits = halt;
    const b = VOC.board([[R2.pc('Barbarian'), 3, 5]], [[og, 11, 5]], { know: { party: 'open', foes: 'open' } });
    const S = b.s, br = b.p[0];
    if (off) { br.v2P = JSON.parse(JSON.stringify(br.v2P)); br.v2P.vocab.enter = 0; }
    S.current = br; br.turnNo = 1; S._mn = br.n || 1;
    const o = S.v2Turn(br, 40, false);
    return { a: o && o.off ? o.off.pl.a.name : o && o.mode, d: o ? S.distXY(o.x, o.y, b.f[0]) : -1 };
  };
  const on = pick(false), off = pick(true);
  check(/Handaxe/.test(on.a) && on.d > 10 && /Greataxe/.test(off.a) && off.d <= 5,
    `a known stop on entering: it throws a handaxe from outside the reach (${on.a} at ${on.d} ft); vocab.enter 0: it walks in for the greataxe (${off.a} at ${off.d} ft)`);
}

section('The v2 custom mechanics in the scoring: interposing (C5, vocab.guard, vocab.guardPos)');
{
  // a Fighter beside a Goblin Warrior that the Warden (Shield the Forge, 5 ft) stands next to, and beside a lone one
  const gob = () => R2.srd('Goblin Warrior');
  const b = VOC.board([[R2.pc('Fighter'), 9, 5], [R2.pc('Fighter'), 9, 12]], [[VOC.warden(), 11, 4], [gob(), 10, 5], [gob(), 10, 12]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], [aw, g1, g2] = b.f, ctx = S.v2Ctx(f, 30);
  const sw = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5);
  const G = S.v2Guards(f, sw, g1);
  check(G && G[0].g === aw && G[0].frac > 0.4 && G[0].frac <= 1 && !S.v2Guards(f, sw, g2), `the Warden guards the goblin beside it: it takes ${G ? (G[0].frac * 100).toFixed(0) : '-'}% of a two-swing routine's damage (the first hit); the lone goblin has no guard`);
  const c1 = S.v2Value(f, sw, g1, ctx), v1 = c1.val, W = f.v2P.w;
  S.v2GuardAdj(f, sw, g1, ctx, c1);
  const moved = S.expected(f, sw, g1) * G[0].frac, onG = Math.min(moved * S.kMult(f, sw, aw), S.kHp(f, aw) + W.overkill) * (1 + S.kDprW(f, aw) / W.dprScale) * W.damage;
  check(Math.abs(c1.val - (v1 * (1 - G[0].frac) + onG)) < 1e-6 && onG > 0,
    `so the swing is worth the goblin's share (${(v1 * (1 - G[0].frac)).toFixed(1)} of ${v1.toFixed(1)}) plus the moved hit on the Warden at the Warden's worth (${onG.toFixed(1)})`);
  aw.reaction = false;
  check(!S.v2Guards(f, sw, g1), 'with its reaction spent, it guards nobody this round');
  // the guard: a square by a goblin about to be hit is worth something
  aw.reaction = true;
  const spots = S.v2GuardSpots(aw, S.v2Ctx(aw, 30));
  check(spots.length >= 1 && spots.every(s => s.R === 5 && s.v > 0), `Shield the Forge: squares within 5 ft of a goblin under pressure are worth ${spots.map(s => s.v.toFixed(1)).join(', ')}`);
}

section('The v2 custom mechanics in the scoring: auras (C2, vocab.roll, vocab.auraDmg, vocab.auraSave)');
{
  // Kindled Ward (+2 to saves within 10 ft of the Warden): the party's estimate of a goblin's save, beside the Warden and away from it
  const gob = () => R2.srd('Goblin Warrior');
  for (const know of ['open', 'blind']) {
    const b = VOC.board([[R2.pc('Wizard'), 3, 5]], [[VOC.warden(), 12, 5], [gob(), 11, 7], [gob(), 20, 12]], { know: { party: know, foes: know } });
    const S = b.s, w = b.p[0], [, g1, g2] = b.f;
    const d1 = S.kSave(w, g1, 'dex') - S.kSaveBase(w, g1, 'dex'), d2 = S.kSave(w, g2, 'dex') - S.kSaveBase(w, g2, 'dex');
    check(know === 'open' ? d1 === 2 && d2 === 0 : d1 === 0 && d2 === 0,
      `${know}: Kindled Ward adds ${d1} to the goblin beside the Warden, ${d2} to the one away${know === 'blind' ? ' (a quiet +2 is never seen, so blind never counts it)' : ''}`);
  }
  // a foe-side aura on attack rolls (disadvantage within 10 ft): read from the square the attacker would stand on
  const smoky = gob(); smoky.ext.traits = [{ name: 'Smoke Veil', when: 'nearAttack', if: [{ within: 10 }, { foe: true }], do: [{ disadvantage: true }] }]; smoky.ext.traitsV = 1;
  const b = VOC.board([[R2.pc('Fighter'), 3, 5]], [[smoky, 12, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, f = b.p[0], sg = b.f[0];
  const near = S.v2RollAt(f, 10, 5), far = S.v2RollAt(f, 3, 5);
  check(near && near.dis && !near.adv && !far, `Smoke Veil: a Fighter's attack rolls from 10 ft of it have disadvantage (${JSON.stringify(near)}), from 45 ft nothing (${JSON.stringify(far)})`);
  const bow = f.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !a.useSaves);
  const p0 = S.hitChance(f, sg, bow), p1 = S.hitChance(f, sg, bow, near);
  check(p1 < p0 - 0.05, `so the hit chance it plans with drops from ${p0.toFixed(2)} to ${p1.toFixed(2)} there`);
  // a damage aura (3d6 fire to a foe starting its turn within 10 ft) is danger on the squares it covers
  const searing = () => { const m = R2.srd('Ogre'); m.ext.traits = [{ name: 'Searing Heat', when: 'nearTurnStart', if: [{ within: 10 }, { foe: true }], do: [{ damage: { dice: '3d6', type: 'fire' } }] }]; m.ext.traitsV = 1; return m; };
  const dz = (m, V) => {
    const bb = VOC.board([[R2.pc('Wizard'), 3, 5]], [[m, 14, 5]], { know: { party: 'open', foes: 'open' } });
    if (V !== undefined) bb.p[0].v2P.vocab = Object.assign({}, bb.p[0].v2P.vocab, { auraDmg: V });
    const D = bb.s.v2Danger(bb.p[0], bb.f, bb.p);
    return D.at(12, 5);
  };
  const dHot = dz(searing()), dPlain = dz(R2.srd('Ogre')), dOff = dz(searing(), 0);
  check(dHot > dPlain + 8 && Math.abs(dOff - dPlain) < 1e-9, `Searing Heat: a square 10 ft from the Ogre is ${dHot.toFixed(1)} danger, ${dPlain.toFixed(1)} without it (${dOff.toFixed(1)} with auraDmg 0)`);
}

section('The v2 custom mechanics in the scoring: target effects (C9, vocab.hitDmg, vocab.hitFx off by default)');
{
  const giant = traits => { const m = R2.srd('Hill Giant'); m.ext.traits = traits; m.ext.traitsV = 1; return m; };
  const trip = [{ name: 'Tripping Slam', when: 'onHit', do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 14 } } }] }];
  const sear = [{ name: 'Searing Club', when: 'onHit', do: [{ damage: { dice: '2d8', type: 'fire' } }] }];
  const second = [{ name: 'Second Blow', when: 'onHit', if: [{ nthHit: 2 }], do: [{ damage: { dice: '2d8', type: 'fire' } }] }];
  const at = (traits, V) => {
    const b = VOC.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Rogue'), 10, 8]], [[giant(traits), 12, 5]], { know: { party: 'open', foes: 'open' } });
    const S = b.s, g = b.f[0], f = b.p[0];
    g.v2P.vocab = Object.assign({}, g.v2P.vocab, V || {});
    const ctx = S.v2Ctx(g, 30), ma = g.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && (a.targets || 1) > 1);
    return { S, g, f, ctx, ma, p: S.hitChance(g, f, ma), fx: () => S.v2HitFx(g, ma, f, ctx, 0) };
  };
  const T0 = at(trip), T1 = at(trip, { hitFx: 1 });
  const tv = T1.fx();
  T1.S.fallProne(T1.f);
  check(T0.fx() === 0 && tv > 0 && T1.fx() === 0, `Tripping Slam: worth ${tv.toFixed(1)} on a standing Fighter with hitFx on, nothing on one already prone, nothing with hitFx 0 (the default)`);
  const D = at(sear), dv = D.fx(), one = D.S.v2FxValue(D.g, D.ma, D.f, sear[0].do, D.ctx).dmg;
  check(one > 0 && Math.abs(dv - D.p * 2 * one) < 1e-9, `Searing Club: each hit's 2d8 fire is priced as damage (${one.toFixed(1)}), × the expected hits of a two-swing Multiattack (${(D.p * 2).toFixed(2)}) = ${dv.toFixed(1)}`);
  const N = at(second), nv = N.fx(), one2 = N.S.v2FxValue(N.g, N.ma, N.f, second[0].do, N.ctx).dmg;
  check(Math.abs(nv - N.p * N.p * one2) < 1e-9, `on the second hit only: the chance both swings hit (${(N.p * N.p).toFixed(2)}) × its worth`);
}

section('The v2 custom mechanics in the scoring: marks (C4, vocab.mark, vocab.markBreak)');
{
  // a Hill Giant with the Cinder Brand (every hit marks, up to 2; a hit on 2 marks: Str DC 16 or Prone, and clear) and a two-swing Multiattack
  const brand = [
    { name: 'Cinder Brand', when: 'onHit', if: [{ marked: { name: 'Cinder', min: 2 } }], do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 16 } } }, { unmark: 'Cinder' }] },
    { name: 'Cinder Brand', when: 'onHit', do: [{ mark: { name: 'Cinder', cap: 2 } }] },
  ];
  const at = know => {
    const m = R2.srd('Hill Giant'); m.ext.traits = brand; m.ext.traitsV = 1;
    const b = VOC.board([[R2.pc('Fighter'), 10, 5], [R2.pc('Monk'), 10, 9]], [[m, 12, 5]], { know: { party: know, foes: know } });
    const S = b.s, g = b.f[0], f = b.p[0], ma = g.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && (a.targets || 1) > 1);
    return { S, g, f, ma, ctx: S.v2Ctx(g, 30), p: S.hitChance(g, f, ma), set: n => { f.tMarks = { [g.uid + '|Cinder']: n }; } };
  };
  const B = at('open'), one = B.S.v2FxValue(B.g, B.ma, B.f, brand[0].do, B.ctx).ctl, got = [];
  for (const n of [0, 1, 2]) { B.set(n); got.push(B.S.v2HitFx(B.g, B.ma, B.f, B.ctx, 0)); }
  const want = [0, B.p * B.p * one, (1 - Math.pow(1 - B.p, 2)) * one];
  check(one > 0 && got.every((x, i) => Math.abs(x - want[i]) < 1e-9), `the giant's two swings set the Brand off: with 0 marks never, 1 mark both must hit (${got[1].toFixed(2)}), 2 marks any hit (${got[2].toFixed(2)})`);
  // the marked side: the giant is worth more to drop while a Fighter carries a mark one hit short
  B.set(0); const t0 = B.S.v2MarkThreat(B.f, B.g, B.S.v2Ctx(B.f, 30));
  B.set(1); const t1 = B.S.v2MarkThreat(B.f, B.g, B.S.v2Ctx(B.f, 30));
  const L = at('blind'); L.set(1); const tb = L.S.v2MarkThreat(L.f, L.g, L.S.v2Ctx(L.f, 30));
  check(t0 === 0 && t1 > 0 && tb === 0, `the party prices the pending Brand at ${t1.toFixed(1)} with a mark on the Fighter (0 with none; 0 in blind before it has seen the Brand go off)`);
}

section('The v2 custom mechanics in the scoring: distance conditions (C10, vocab.dist)');
{
  // Lone Furnace (advantage while no ally is within 30 ft), read on the square the Warden would attack from
  const b = VOC.board([[R2.pc('Fighter'), 4, 5]], [[VOC.warden(), 14, 5], [R2.srd('Goblin Warrior'), 24, 5]], { know: { party: 'open', foes: 'open' } });
  const S = b.s, aw = b.f[0], own = S.v2OwnRoll(aw);
  S._mn = aw.n;
  const far = S.v2RollAt(aw, 6, 5, own), near = S.v2RollAt(aw, 18, 5, own);
  check(own && own.length === 1 && own[0].name === 'Lone Furnace' && far && far.adv && !near, `Lone Furnace: attacking from 35 ft or more off the goblin the Warden has advantage (${JSON.stringify(far)}), from beside it none (${JSON.stringify(near)})`);
  aw.v2P.vocab = Object.assign({}, aw.v2P.vocab, { dist: 0 });
  check(!S.v2RollAt(aw, 6, 5, own), 'with vocab.dist 0 it is not read');
}

section('Sevrin Vauquelin: d20 fields, roll replacement, references, hops, lair actions on initiative 20 and the lair toggle (docs/custom-mechanics.md D)');
{
  const S0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'sevrin.txt'), 'utf8')).monsters[0];
  const act = (n, slot) => S0.actions.find(a => a.name === n && (slot === undefined || a.actionSlot === slot));
  const ma = S0.actions.find(a => /^Multiattack/.test(a.name));
  check(ma && ma.name === 'Multiattack (2 Engram Siphon)' && ma.useSaves && ma.halfOnSave && ma.dpr === '6d10' && ma.toHit === 19 && ma.targets === 2 && ma.ext.saveAbility === 'wis' && ma.ext.separate && !ma.ext.area,
    'Multiattack: "uses Engram Siphon twice" is two separate DC 19 Wisdom saves for 6d10, half on a success (Replay\'s alternative is dropped): ' + JSON.stringify(ma));
  const rf = act('Regression Field', 1);
  check(rf && rf.freq.uses === 3 && rf.ext.conc && rf.ext.hold === 10 && JSON.stringify(rf.ext.rollField) === '{"map":{"1":10,"20":10},"kinds":["attack","save","check"],"radius":30,"lasts":"conc"}',
    'Regression Field: a 3/day bonus action held by concentration (10 rounds), a 30-ft field where natural 1s and 20s count as 10: ' + JSON.stringify(rf && rf.ext));
  const hopB = act('Rabbit Hop', 1), hopL = act('Rabbit Hop', 2);
  check(hopB && hopL && hopB.ext.teleport === 25 && hopB.ext.jump && hopB.ext.resource === 'Rabbit Hop' && hopL.ext.resource === 'Rabbit Hop' && hopL.ext.teleport === 25 && S0.ext.resources['Rabbit Hop'].uses === 5 &&
    S0.actions.filter(a => a.name === 'Rabbit Hop').length === 2, 'Rabbit Hop: the trait is a bonus-action 25-ft jump, "See Rabbit Hop above" is read once, and the legendary "uses Rabbit Hop" shares its 5 uses');
  const ms = act('Mind Sliver', 2), pr = act('Precedent', 2);
  check(ms && ms.dpr === '3d6' && ms.ext.innateSpell && ms.useSaves && ms.ext.saveAbility === 'int', 'the legendary "casts mind sliver" is the cantrip at its 15th-level dice (3d6), a spell for Counterspell');
  check(pr && pr.type === 'debuff' && pr.saveDC === 19 && pr.ext.rollEcho && pr.ext.lasts === 'endNext' && pr.ext.legendaryCost === 2, 'Precedent: a Wisdom save or the next d20 is the previous one, until the end of its next turn, costing 2');
  const mf = act('Misremembered Footing', 3), fr = act('Flattened Room', 3), sm = act('Stale Memory', 3);
  check(mf && mf.ext.area.selective && mf.ext.speedMult === 0.5 && mf.ext.onHit.noReactions && mf.ext.lasts === 'startNext' && !('speedBonus' in mf.ext), 'Misremembered Footing: creatures of its choice within 60 ft, speed × 0.5 and no reactions until the start of their next turn');
  check(fr && JSON.stringify(fr.ext.rollField) === '{"map":{"20":10},"kinds":["attack"],"all":true,"except":"self","lasts":"lair"}', 'Flattened Room: everyone but Sevrin, natural 20s on attack rolls count as 10, until the next lair turn');
  check(sm && sm.ext.endConc && sm.ext.targetIf === 'concentrating' && sm.ext.saveAbility === 'int' && sm.saveDC === 19, 'Stale Memory: an Intelligence save or the concentration spell is lost; only a creature concentrating is a target');
  check([mf, fr, sm].every(a => a && a.freq.cooldownRounds === 2), 'the three lair actions can\'t repeat two rounds in a row (a 2-round cooldown, the pattern-made one too)');
  const book = S0.ext.spellbook.spells.map(s => s.name);
  check(['Counterspell', 'Mental Prison', 'Forcecage', 'Feeblemind', 'Shield', 'Misty Step', 'Slow', 'Confusion', 'Synaptic Static', 'Mind Sliver'].every(n => book.indexOf(n) >= 0), 'his spellbook has every combat spell he lists: ' + book.join(', '));
  const left = (S0._notes || []).filter(n => /isn't modelled|nothing the simulator can model|left out/.test(n));
  check(left.length === 1 && /Replay/.test(left[0]), 'nothing is left unread but Replay (Zaki: not modelled): ' + left.join(' | '));

  // the same mechanics in other words, on another creature: the readers go by what a statblock says
  const G = Parser.parse(['GRUMBLE THE TOAD', 'Small monstrosity, unaligned', 'Armor Class 12', 'Hit Points 40 (9d6 + 9)', 'Speed 20 ft.', 'STR 10 (+0) DEX 14 (+2) CON 12 (+1) INT 4 (-3) WIS 10 (+0) CHA 6 (-2)', 'Challenge 3 (700 XP)',
    'Muffling Croak. Whenever a creature within 15 feet of Grumble rolls a 20 on the d20 for a saving throw, the roll counts as a 5.',
    'ACTIONS', 'Multiattack. Grumble uses Spit three times.',
    'Spit. One creature Grumble can see within 30 feet must make a DC 12 Dexterity saving throw, taking 7 (2d6) acid damage on a failed save, or half as much on a successful one.',
    'Croak of Ages. Each creature of Grumble\'s choice within 30 feet must succeed on a DC 12 Wisdom saving throw, or the next d20 roll it makes before the end of its next turn is replaced by the result of its last d20 roll.',
    'BONUS ACTIONS', 'Hop Away (2/Day). Grumble leaps up to 30 feet without provoking opportunity attacks.',
    'LEGENDARY ACTIONS', 'Grumble can take 2 legendary actions.', 'Hop (Costs 1 Action). Grumble uses Hop Away.'].join('\n')).monsters[0];
  const gm = G.actions.find(a => /^Multiattack/.test(a.name)), gh = G.actions.filter(a => a.ext && a.ext.teleport), gc = G.actions.find(a => a.name === 'Muffling Croak'), ge = G.actions.find(a => a.name === 'Croak of Ages');
  check(gm && gm.targets === 3 && gm.useSaves && gm.ext.separate, '"uses Spit three times" is three separate saves');
  check(gh.length === 2 && gh.every(a => a.ext.resource === 'Hop Away') && G.ext.resources['Hop Away'].uses === 2 && gh.some(a => a.actionSlot === 2), 'a leap that provokes no opportunity attacks is a hop, its 2 uses shared with the legendary "uses Hop Away"');
  check(gc && gc.actionSlot >= 5 && JSON.stringify(gc.ext.rollField) === '{"map":{"20":5},"kinds":["save"],"radius":15,"lasts":"fight"}', 'a trait field ("within 15 feet ... counts as a 5") is always up: ' + JSON.stringify(gc && gc.ext));
  check(ge && ge.ext.rollEcho && ge.ext.area && ge.ext.area.selective, 'a roll replacement in other words ("its last d20 roll"), in an area of its choice');

  // the d20 itself: a field remaps naturals for those in it, roll replacement replays the last die
  const b = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 20, 5]], [[R2.srd('Bandit'), 6, 5]]);
  const s = b.s, fi = b.p[0], wz = b.p[1], ba = b.f[0];
  const FA = { id: 'fieldA', name: 'Test Field', ext: { rollField: { map: { 1: 10, 20: 10 }, kinds: ['attack', 'save'], radius: 30, lasts: 5 } } };
  s.fieldUp(ba, FA);
  const rolls = n => { const out = { 1: 0, 10: 0, 20: 0 }; for (let i = 0; i < n; i++) { const v = s.d20(false, false, false, fi, 'attack'); if (out[v] !== undefined) out[v]++; } return out; };
  const r1 = rolls(800);
  check(r1[1] === 0 && r1[20] === 0 && r1[10] > 60, 'in the field no natural 1 or 20 shows, they count as 10: ' + JSON.stringify(r1));
  let farOk = false; for (let i = 0; i < 400 && !farOk; i++) { const v = s.d20(false, false, false, wz, 'attack'); if (v === 1 || v === 20) farOk = true; }
  check(farOk, 'out of its 30 ft a creature rolls 1s and 20s as usual');
  let chk = false; for (let i = 0; i < 400 && !chk; i++) { const v = s.d20(false, false, false, fi, 'check'); if (v === 20 || v === 1) chk = true; }
  check(chk, 'the field\'s kinds are kept: ability checks are not in this one');
  const atk = ba.actions.find(a => a.type === 'atk' && !a.useSaves);
  let crits = 0; for (let i = 0; i < 600; i++) { const r = s.attackRoll(ba, fi, atk, { noReact: true }); if (r.crit) crits++; }
  check(crits === 0, 'a natural 20 that counts as 10 is no critical hit (600 attack rolls, ' + crits + ' crits)');
  s.round = 6; s.expireFields(false);
  check(!s.fields.length, 'a field of 5 rounds is gone after its fifth round');
  fi.lastD20 = 3; s.addBuff(fi, ba, { id: 'echo', name: 'Precedent', ext: { rollEcho: true } }, { duration: 'until the end of its next turn' }, { endTurn: 2 });
  const e1 = s.d20(true, false, false, fi, 'attack'), still = fi.buffs.some(x => x.rollEcho);
  check(e1 === 3 && !still, 'roll replacement: the next d20 (even with advantage) is its previous one, and the effect is spent');
  wz.lastD20 = undefined; s.addBuff(wz, ba, { id: 'echo', name: 'Precedent', ext: { rollEcho: true } }, { duration: '1 round' });
  s.d20(false, false, false, wz, 'save');
  check(!wz.buffs.some(x => x.rollEcho) && wz.lastD20 !== undefined, 'with no earlier roll nothing happens and the effect is used up');
  // concentration on a feature: the field ends with it
  const sv = R2.file('sevrin.txt'), bs = R2.board([[R2.pc('Fighter'), 4, 5]], [[sv, 8, 5]]), sev = bs.f[0], S = bs.s;
  const rfa = sev.actions.find(a => a.name === 'Regression Field');
  S.current = sev; S.spend(sev, rfa); S.doAction(sev, rfa, { targets: [sev] }); S.current = null;
  check(sev.concentrating === rfa.id && S.fields.length === 1 && S.fields[0].conc, 'Regression Field: using it starts concentration and puts its field up');
  S.endConcentration(sev, 'test');
  check(!S.fields.length && !sev.buffs.some(x => x.id === rfa.id), 'losing concentration takes the field down');
  // Stale Memory: only a concentrating creature; it loses the spell
  const smA = sev.actions.find(a => a.name === 'Stale Memory'), ctx = S.v2Ctx(sev, 0), ftr = bs.p[0];
  check(S.v2PoolFor(sev, smA, ctx).length === 0, 'Stale Memory has no target while nobody concentrates');
  ftr.concentrating = 'x'; ftr.actions.push({ id: 'x', name: 'Bless', actionSlot: 0, type: 'buff', buff: { duration: 'entire encounter' } });
  ftr.buffs.push({ id: 'x', src: ftr.uid, name: 'Bless', data: { toHit: '1d4', duration: 'entire encounter' } }); sev.v2P = sev.v2P; delete sev._v2c;
  const ctx2 = S.v2Ctx(sev, 0);
  check(S.v2PoolFor(sev, smA, ctx2).length === 1 && S.expected(sev, smA, ftr) > 0, 'a concentrating creature is its target, worth the spell it holds');
  ftr.saves = { int: -20 };
  S.doAction(sev, smA, { targets: [ftr] });
  check(!ftr.concentrating && !ftr.buffs.some(x => x.id === 'x'), 'a failed save ends its concentration');
  // Feeblemind: no spellcasting
  const wz2 = R2.board([[R2.pc('Wizard'), 4, 5]], []).p[0], s2 = R2.board([[R2.pc('Wizard'), 4, 5]], [[R2.srd('Bandit'), 9, 5]]);
  const w2 = s2.p[0], spell = w2.actions.find(a => a._spell && a._spell.level);
  const before = s2.s.usable(w2, spell);
  s2.s.addBuff(w2, s2.f[0], { id: 'fm', name: 'Feeblemind', ext: {} }, { duration: 'entire encounter', noSpells: true });
  check(wz2 && before && !s2.s.usable(w2, spell), 'Feeblemind\'s failed save: no spells while it lasts');
  // the AI terms: a replaced roll is worth its sign, a field that only takes the party's crits away is worth something to Sevrin
  ftr.lastD20 = 2; const eLow = S.echoValue(sev, ftr); ftr.lastD20 = 20; const eHigh = S.echoValue(sev, ftr);
  check(eLow > 0 && eHigh < 0, `Precedent's value: after a low roll it is worth something (${eLow.toFixed(1)}), after a 20 less than nothing (${eHigh.toFixed(1)})`);
  const frA = sev.actions.find(a => a.name === 'Flattened Room');
  check(S.v2FieldValue(sev, frA, S.v2Ctx(sev, 0)) > 0, 'Flattened Room is worth something to Sevrin with an attacker on the board');

  // AI-played fights: the lair on initiative 20 (losing ties), the toggle, every mechanic seen, the rules hold
  const D =(() => { const c = { console }; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS;', c); return c; })();
  const seen = {}, see = (k, n) => { seen[k] = (seen[k] || 0) + n; };
  let lairWrong = 0, noConcStale = 0, ended = 0, fights = 0, siphonTwice = 0;
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  for (const layout of [null, walled]) for (let i = 0; i < 6; i++) {
    const res = Tac.runDay({ players: R2.cp(D.PP), encounters: [{ monsters: [R2.file('sevrin.txt')] }] }, { seed: 700 + i * 7919, record: true, layouts: layout ? { 0: layout } : undefined, know: i % 3 === 1 ? { party: 'blind' } : i % 3 === 2 ? { party: 'learn' } : undefined });
    for (const r of res) scanRules(r, layout, acc);
    const r = res[0]; fights++; if (r.events.some(e => e.kind === 'end')) ended++;
    const st = r.events.find(e => e.kind === 'start'), init = {};
    (st.text.replace(/^Initiative: /, '').split(', ')).forEach((p, k) => { init[st.order[k]] = +p.split(' ').pop(); });
    // per round with a lair action: every turn before it is at initiative 20 or more, every turn after it below
    let round = [];
    const judge = () => { const k = round.findIndex(e => e.kind === 'lair'); if (k >= 0) round.forEach((e, j) => { if (e.kind === 'turn' && init[e.uid] !== undefined && (j < k ? init[e.uid] < 20 : init[e.uid] >= 20)) lairWrong++; }); round = []; };
    for (const e of r.events) {
      if (e.kind === 'round') judge();
      round.push(e);
      const t = e.text || '';
      if (/holds no spell/.test(t)) noConcStale++;
      if (/counts as a 10 \(Regression Field\)/.test(t)) see('regression die', 1);
      if (/counts as a 10 \(Flattened Room\)/.test(t)) see('flattened die', 1);
      if (/^Lair action \(Sevrin Vauquelin\): (.*)$/.test(t)) see('lair ' + t.replace(/^.*: /, ''), 1);
      if (e.kind === 'legendary') see('legendary ' + t.replace(/^.*: /, ''), 1);
      if (/jumps \d+ ft \(Rabbit Hop\)/.test(t)) see('hop', 1);
      if (/Sevrin Vauquelin: Regression Field/.test(t)) see('field up', 1);
    }
    judge();
    for (let k = 1; k < r.events.length; k++) if (/Multiattack \(2 Engram Siphon\)/.test(r.events[k].text || '') && /Multiattack \(2 Engram Siphon\)/.test(r.events[k - 1].text || '') && r.events[k].kind === 'save') siphonTwice++;
  }
  check(ended === fights && !acc.wallSteps && !acc.throughWalls && !acc.deadActs && !acc.incapActs && !acc.badHide, `${fights} fights end; no wall step, sight through walls, dead or incapacitated actor, bad hide: ${JSON.stringify(acc)}`);
  check(!lairWrong, 'lair actions come on initiative 20, after everyone at 20 or more and before the rest (' + lairWrong + ' turns out of place)');
  check(!noConcStale, 'Stale Memory is never wasted on a creature holding no spell');
  check(['regression die', 'flattened die', 'lair Flattened Room', 'lair Misremembered Footing', 'legendary Mind Sliver', 'hop', 'field up'].every(k => seen[k] > 0) && siphonTwice > 0,
    'every mechanic shows in the logs (Engram Siphon twice: ' + siphonTwice + '): ' + JSON.stringify(seen));
  const off = Tac.runDay({ players: R2.cp(D.PP), encounters: [{ monsters: [R2.file('sevrin.txt')], lairActions: false }] }, { seed: 700, record: true });
  check(!off[0].events.some(e => e.kind === 'lair') && !off[0].events.some(e => /Flattened Room/.test(e.text || '')), 'the lair toggle: lairActions: false, and no lair action is taken');
}

} // part custom
// the presets are dealt out over three parts (preset i goes to maps<i % 3>); the checks on the whole list run in maps0
if (part('maps0') || part('maps1') || part('maps2')) {
section('Preset maps (data/maps.js): valid terrain, everyone deployed in the open with a way to the other side, fights end');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['data/party.js', 'data/srd-monsters.js', 'data/maps.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  vm.runInContext('globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS; globalThis.MAPS = MAP_PRESETS; globalThis.cellsOf = mapPresetCells; globalThis.matchOf = mapPresetMatch;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const mon = (name, count) => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = count; m.actions.forEach((a, i) => { a.id = s.id + i; }); return m; };
  const crowd = () => ({ players: cp(ctx.PP), encounters: [{ monsters: [mon('Goblin Warrior', 6), mon('Ogre', 2)] }] });
  const huge = () => ({ players: cp(ctx.PP), encounters: [{ monsters: [mon('Adult Red Dragon', 1), mon('Hill Giant', 1)] }] });
  const SIZES = [[20, 14], [24, 16], [30, 20]];
  const ids = ctx.MAPS.map(m => m.id);
  if (part('maps0')) check(ids.length >= 4 &&ids.length <= 14 && new Set(ids).size === ids.length && ctx.MAPS.every(m => m.name && m.desc && m.gapFt >= 10 && m.gapFt <= 90 && m.gapFt % 5 === 0 && (m.light === undefined || ['dark', 'dim', 'sun'].includes(m.light))), 'a dozen presets, each with its own id, a name, a description, a starting distance the slider has and a light the encounter has: ' + ids.join(', '));
  for (const preset of ctx.MAPS.filter((m, i) => part('maps' + (i % 3)))) for (const [W, H] of SIZES) {
    const cells = cp(ctx.cellsOf(preset, W, H)), where = `${preset.id} ${W}x${H}`;
    const wall = (x, y) => !!cells[x + ',' + y] && cells[x + ',' + y].t === 'wall';
    const feat = c => !!(c.hz || c.fuel || c.lamp || c.lit);
    check(Object.keys(cells).every(k => { const [x, y] = k.split(',').map(Number), c = cells[k]; return x >= 0 && y >= 0 && x < W && y < H && (!c.t || ['wall', 'difficult', 'cover'].includes(c.t)) && (c.h === undefined || (c.h >= -4 && c.h <= 24 && c.h !== 0)) && (c.t || c.h || feat(c))
      && (c.hz === undefined || ['fire', 'acid', 'lava'].includes(c.hz)) && (c.lit === undefined || ['dark', 'dim', 'bright', 'sun'].includes(c.lit)) && (c.lamp === undefined || c.lamp === 20 || c.lamp === 30) && (c.fuel === undefined || c.fuel === 1); }), where + ': every cell is on the map and in the painter\'s model');
    check(ctx.matchOf({ cells }, W, H) === preset.id, where + ': the terrain is recognised as this preset');
    for (const mk of [crowd, huge]) {
      const units = Tac.previewPlacement(mk(), 0, { gapFt: preset.gapFt, positions: {}, terrain: { cells } }, { width: W, height: H });
      const side = u => FOOT_SIDE(u.size);
      const squares = u => { const out = []; for (let j = 0; j < side(u); j++) for (let i = 0; i < side(u); i++) out.push([u.x + i, u.y + j]); return out; };
      const all = [].concat(...units.map(squares));
      check(all.every(([x, y]) => x >= 0 && y >= 0 && x < W && y < H && !wall(x, y)) && new Set(all.map(String)).size === all.length, where + ': everyone starts on the map, off the walls and apart');
      check(all.every(([x, y]) => !(cells[x + ',' + y] && cells[x + ',' + y].h < 0)), where + ': nobody starts down the chasm');
      check(all.every(([x, y]) => !(cells[x + ',' + y] && cells[x + ',' + y].hz)), where + ': nobody starts in fire, acid or lava');
      const px = units.filter(u => u.team === 'party').map(u => u.x), fx = units.filter(u => u.team === 'foes').map(u => u.x);
      check(Math.max(...px) < Math.min(...fx), where + `: the party starts west of the foes (${Math.max(...px)} < ${Math.min(...fx)})`);
      // each body can walk (walls only) from its square to within reach of someone on the other side
      const stuck = units.filter(u => {
        const n = side(u), fits = (x, y) => { if (x < 0 || y < 0 || x + n > W || y + n > H) return false; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (wall(x + i, y + j)) return false; return true; };
        const seen = new Set([u.x + ',' + u.y]), q = [[u.x, u.y]];
        const near = (x, y) => units.some(e => e.team !== u.team && squares(e).some(([a, b]) => a >= x - 1 && a <= x + n && b >= y - 1 && b <= y + n));
        while (q.length) { const [x, y] = q.pop(); if (near(x, y)) return false;
          for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const k = (x + dx) + ',' + (y + dy); if (!seen.has(k) && fits(x + dx, y + dy)) { seen.add(k); q.push([x + dx, y + dy]); } } }
        return true;
      });
      check(!stuck.length, where + ': everyone has a way to the other side, Huge bodies too' + (stuck.length ? ': stuck ' + stuck.map(u => u.name).join(', ') : ''));
    }
    // fights play to an end on it, with nobody walking into a wall
    let ended = 0, wallSteps = 0, lavaSteps = 0;
    for (let i = 0; i < 3; i++) for (const mk of [crowd, huge]) {
      const day = mk();
      if (preset.light) day.encounters[0].light = preset.light;
      const r = Tac.runDay(day, { seed: 4000 + i * 7919, width: W, height: H, record: true, layouts: { 0: { gapFt: preset.gapFt, positions: {}, terrain: { cells } } } })[0];
      if (!r.events.some(e => e.kind === 'end' && /drags on/.test(e.text))) ended++;
      for (const e of r.events) {
        if (e.kind === 'move' && e.path) for (const q of e.path) if (wall(q.x, q.y)) wallSteps++;
        if (e.kind === 'digest' && /from the lava/.test(e.text) && e.dmg > 0) lavaSteps++;      // (the red dragon, immune to fire, may wade across)
      }
    }
    check(ended === 6 && !wallSteps, where + `: ${ended} of 6 fights end, ${wallSteps} steps onto walls`);
    if (preset.id === 'lava') check(lavaSteps <= 1, where + `: creatures cross by the bridges (${lavaSteps} burnt by the lava)`);
  }
  if (part('maps0')) check(ctx.matchOf(undefined, 24, 16) === 'open' &&ctx.matchOf({ cells: { '3,3': { t: 'wall' } } }, 24, 16) === '', 'no terrain is the open field; a painted square is no preset');
}

} // part maps0..2
if (part('late')) {
section('Map features (docs/ai-v2.md "Map features"): painted light, hazards, fire, auto-placement');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', ctx);
  const swing = { id: 'sw', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 4, target: 'enemy with most HP', ext: { range: 5, damageType: 'bludgeoning' } };
  const tpl = (name, o) => Object.assign({ id: name.toLowerCase(), name, mode: 'custom', hp: 200, AC: 12, saveBonus: 1, count: 1, ext: { size: 'Medium' }, actions: [Object.assign(cp(swing), { id: name + '0' })] }, o || {});
  // a board with the given cells and creatures at the given squares; nothing else on it
  const board = (cells, list, o) => {
    o = o || {};
    const s = new Tac.Sim({ width: o.W || 16, height: o.H || 10, seed: o.seed || 3, record: true });
    const us = list.map(([t, team, x, y]) => { const u = Tac.expandTeam([t], team, team === 'party')[0]; u.x = x; u.y = y; u.onBoard = true; return u; });
    s.units = us; s.byId = {}; us.forEach(u => { s.byId[u.uid] = u; });
    s.setTerrain({ cells }); s.setLight(o.light); s.zones = []; s.fireSetup(); s._last = {}; s.turnSeq = 1; s.round = 1; s.boardChanged();
    us.forEach(u => s.v2Setup(u));
    return { s, us };
  };

  // light: a painted square overrides the encounter's light; a lamp lights 20 ft bright, 20 more dim; walls stop it
  { const { s } = board({ '3,3': { lit: 'dark' }, '4,3': { lit: 'dim' }, '5,3': { lit: 'sun' } }, []);
    check(s.lightOn(3, 3, 1) === 0 && s.lightOn(4, 3, 1) === 1 && s.lightOn(5, 3, 1) === 3 && s.lightOn(8, 3, 1) === 2 && s.sightOn(), 'painted dark, dim and sunlit squares in a bright fight read as such; sight rules turn on');
    const d = board({ '2,5': { lamp: 20 }, '8,4': { t: 'wall' }, '8,5': { t: 'wall' }, '8,6': { t: 'wall' } }, [], { light: 'dark' }).s;
    check(d.lightOn(6, 5, 1) === 2 && d.lightOn(7, 5, 1) === 1 && d.lightOn(9, 5, 1) === 0 && d.lightOn(2, 1, 1) === 2 && d.lightOn(2, 0, 1) === 1, `a torch lights 20 ft bright and 20 ft dim round it; the wall stops it (${[6, 7, 9].map(x => d.lightOn(x, 5, 1)).join(' ')})`);
    const b = board({}, []).s;
    check(b.lightMap() === null && !b.sightOn(), 'nothing painted and bright light: no light map, sight rules off (play as before)');
    const lp = board({ '1,1': { lit: 'bright' } }, [], { light: 'dark' }).s;
    check(lp.lightOn(1, 1, 1) === 2 && lp.lightOn(3, 3, 1) === 0, 'a square painted bright stays lit in a dark fight');
    const fireLit = board({ '5,5': { hz: 'lava' } }, [], { light: 'dark' }).s;
    check(fireLit.lightOn(7, 5, 1) === 2 && fireLit.lightOn(9, 5, 1) === 1 && fireLit.lightOn(12, 5, 1) === 0, 'lava glows: bright 10 ft, dim 10 ft more');
  }

  // hazards: entering and starting a turn there hurts, once a round per kind; not in the air; resistances apply
  { const { s, us: [g] } = board({ '5,5': { hz: 'fire' }, '6,5': { hz: 'fire' }, '7,5': { hz: 'acid' } }, [[tpl('Goblin'), 'foes', 4, 5]]);
    s.moveAlongSteps(g, [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }], []);
    const hz = s.events.filter(e => e.kind === 'digest');
    check(hz.length === 2 && /fire damage from the burning ground/.test(hz[0].text) && /acid damage from the acid/.test(hz[1].text) && g.hp < 200, 'walking over two fire squares and an acid pool: one fire hit and one acid hit (once a round per kind): ' + hz.map(e => e.text).join(' / '));
  }
  { const { s, us: [g] } = board({ '5,5': { hz: 'acid' } }, [[tpl('Goblin'), 'foes', 5, 5]]);
    s.round = 2; s.hazardHit(g); const a = g.hp; s.hazardHit(g);
    check(a < 200 && g.hp === a, 'start of a turn in acid: hit once, and not again that round');
  }
  { const { s, us: [im, fl] } = board({ '5,5': { hz: 'lava' }, '7,5': { hz: 'lava' } }, [[tpl('Salamander', { ext: { size: 'Medium', immune: ['fire'] } }), 'foes', 5, 5], [tpl('Bat', { ext: { size: 'Medium', fly: 30 } }), 'foes', 7, 5]]);
    fl.alt = 2; s.hazardHit(im); s.hazardHit(fl);
    check(fl.hp === 200, 'a creature in the air takes nothing from the ground');
    check(im.hp === 200 || !Tac.damageMultFor(null, im, 'fire'), 'fire immunity applies to lava (' + im.hp + ')');
  }

  // fire over fuel: spreads with the seeded chance, burns out after FIRE.burn rounds; a fire with no fuel burns on; a fire area ignites fuel
  { const cells = {};
    for (let x = 2; x <= 12; x++) for (let y = 2; y <= 6; y++) cells[x + ',' + y] = { fuel: 1 };
    cells['2,4'] = { fuel: 1, hz: 'fire' }; cells['14,8'] = { hz: 'fire' };
    const { s } = board(cells, []);
    const burning = () => { let n = 0; for (let i = 0; i < s.fire.length; i++) if (s.fire[i] > 0) n++; return n; };
    s.round = 1; s.fireTick(); const r1 = burning(); s.fireTick(); s.fireTick(); const r3 = burning(); s.fireTick();
    check(r1 > 1 && r3 > r1 && s.fire[2 + 4 * s.W] === -1 && !s.T.hz[2 + 4 * s.W], `the fire spreads over the fuel (${1} → ${r1} → ${r3} squares) and the first square burns out after 3 rounds`);
    check(s.T.hz[14 + 8 * s.W] === 1, 'a fire on bare ground (a fire pit) burns on');
    check(s.events.some(e => e.kind === 'zone' && e.zkind === 'fire') && s.events.some(e => e.kind === 'zone' && e.zkind === 'ash'), 'the replay gets the new flames and the ash');
    const again = board(cells, []).s; again.round = 1; again.fireTick(); again.fireTick();
    const s2 = board(cells, []).s; s2.round = 1; s2.fireTick(); s2.fireTick();
    check(String(Array.from(again.fire)) === String(Array.from(s2.fire)), 'the same seed spreads the fire the same way');
    const none = board({ '3,3': { fuel: 1 } }, []).s; const r0 = none.R.state ? none.R.state() : null; none.fireTick();
    check(none.fire && !none.fire.some(v => v !== 0), 'fuel with no fire: nothing burns, nothing is rolled');
    const ig = board({ '3,3': { fuel: 1 }, '4,3': { fuel: 1 }, '9,9': { fuel: 1 } }, []).s;
    check(ig.ignite([[3, 3], [4, 3], [5, 3]]) === 2 && ig.T.hz[3 + 3 * ig.W] === 1 && !ig.T.hz[9 + 9 * ig.W], 'a fire area sets the fuel it catches alight (2 squares), not the rest');
  }
  { // a Fireball over a hay field through the rules
    const wiz = cp(ctx.CB.find(b => b.name === 'Wizard'));
    const cells = {}; for (let x = 8; x <= 14; x++) for (let y = 2; y <= 8; y++) cells[x + ',' + y] = { fuel: 1 };
    const { s, us } = board(cells, [[wiz, 'party', 1, 5], [tpl('Goblin A'), 'foes', 10, 5], [tpl('Goblin B'), 'foes', 11, 5], [tpl('Goblin C'), 'foes', 12, 6]], { W: 20 });
    const fb = us[0].actions.find(a => /^Fireball/.test(a.name));
    s.current = us[0]; us[0].turnNo = 1;
    s.doAction(us[0], fb, s.plan(us[0], fb, 0));
    check(s.events.some(e => e.kind === 'zone' && e.zkind === 'fire' && /sets \d+ squares alight/.test(e.text)), 'a Wizard\'s Fireball over the hay sets it alight');
  }

  // AI: a goblin walks round a band of fire rather than through it; it does not stop in it; a push into lava is worth something
  { const cells = {}; for (let y = 0; y <= 4; y++) cells['6,' + y] = { hz: 'fire' };
    const dummy = tpl('Dummy', { actions: [Object.assign(cp(swing), { id: 'dm0', dpr: '1', toHit: -20 })] });
    const { s, us: [g, d] } = board(cells, [[tpl('Goblin', { hp: 9 }), 'foes', 3, 3], [dummy, 'party', 9, 3]]);
    const D = s.v2Danger(g, [d], [g]);
    check(D.hzOn && D.at(6, 3) - D.at(5, 3) > 4 && D.haz([{ x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }]) > 4 && D.haz([{ x: 5, y: 7 }]) === 0, 'v2Danger: a fire square costs its expected damage to end on and to walk through');
    s.current = g; g.turnNo = 1;
    const plan = s.v2TurnInner(g, 30, false, false);
    const path = plan && plan.path || [];
    check(plan && path.length >= 2 && !path.some(st => cells[st.x + ',' + st.y]) && !cells[plan.x + ',' + plan.y], `a 9-HP goblin heads round the fire, not through it (${plan && plan.mode}: ${path.map(st => st.x + ',' + st.y).join(' ')})`);
    const lava = board({ '12,3': { hz: 'lava' } }, [[tpl('Ogre', { actions: [Object.assign(cp(swing), { id: 'og0', ext: { range: 5, damageType: 'bludgeoning', onHit: { push: 10 } } })] }), 'foes', 9, 3], [tpl('Knight'), 'party', 10, 3]]);
    const og = lava.us[0], kn = lava.us[1];
    const pv = lava.s.v2PushValue(og, og.actions[0], kn, lava.s.v2Ctx ? lava.s.v2Ctx(og, 30) : { myTeam: [og], foes: [kn] });
    const M = og.v2P.map, keep = M.pushHazard; M.pushHazard = 0;
    let pv0; try { pv0 = lava.s.v2PushValue(og, og.actions[0], kn, lava.s.v2Ctx ? lava.s.v2Ctx(og, 30) : { myTeam: [og], foes: [kn] }); } finally { M.pushHazard = keep; }
    check(pv > pv0 + 10, `a push that lands a knight in lava is worth more (${Math.round(pv)} vs ${Math.round(pv0)} without map.pushHazard)`);
  }

  // auto-placement: front line forward, back line behind, ranged behind cover, nobody on a hazard or wall
  { const day = { players: cp(ctx.PP), encounters: [{ monsters: [] }] };
    const cells = {}; for (let y = 0; y < 16; y++) for (let x = 0; x < 24; x++) if ((x + y) % 5 === 0) cells[x + ',' + y] = { hz: 'fire' };
    cells['5,6'] = { t: 'wall' }; cells['5,7'] = { t: 'wall' };
    const pos = Tac.autoPlacement(day, 0, { gapFt: 30, positions: {}, terrain: { cells } }, { width: 24, height: 16 });
    const ks = Object.keys(pos);
    check(ks.length === ctx.PP.length && ks.every(k => !cells[pos[k].x + ',' + pos[k].y]), `every party member gets a square, none in fire or a wall (${ks.length})`);
    const of = n => { const p = ctx.PP.find(x => x.name === n); return p ? pos[Object.keys(pos).find(k => k.indexOf(p.id) >= 0) || ''] : null; };
    const f = of('Fighter'), w = of('Wizard');
    check(f && w && w.x < f.x, `the Wizard starts behind the Fighter (${w && w.x} < ${f && f.x})`);
    const pv = Tac.previewPlacement(day, 0, { gapFt: 30, positions: pos, terrain: { cells } }, { width: 24, height: 16 });
    check(pv.every(u => !(u.team === 'party' && cells[u.x + ',' + u.y])), 'the preview puts them where Auto-place said');
    const plain = Tac.previewPlacement(day, 0, { gapFt: 30, positions: {}, terrain: { cells } }, { width: 24, height: 16 });
    check(plain.every(u => !cells[u.x + ',' + u.y]), 'the default formation steps off hazards too');
  }

  // the day file is untouched by map features (maps are layouts, not day data), and old layouts still load
  { const old = Tac.previewPlacement({ players: cp(ctx.PP).slice(0, 2), encounters: [{ monsters: [] }] }, 0, { gapFt: 30, positions: {}, terrain: { cells: { '3,3': { t: 'wall' }, '4,4': { h: 2 } } } }, { width: 20, height: 14 });
    check(old.length === 2, 'a layout from before map features (walls and heights only) still places');
  }
}

section('Boss kit self-care: Regeneration (rules)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const tplOf = text => { const m = JSON.parse(JSON.stringify(Parser.parse(text).monsters[0])); m.id = 'k' + Math.random().toString(36).slice(2, 7); m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = m.id + i; }); return m; };
  const srd = n => tplOf(ctx.M.find(m => m.name === n).text), file = f => tplOf(fs.readFileSync(path.join(__dirname, 'statblocks', f), 'utf8'));
  const setup = tpl => { const s = new Tac.Sim({ width: 20, height: 10, seed: 5 }); const u = Tac.expandTeam([tpl], 'foes', false)[0]; const f = Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Fighter')))], 'party', true)[0]; u.x = 2; u.y = 2; f.x = 5; f.y = 2; s.units = [u, f]; s.byId = { [u.uid]: u, [f.uid]: f }; s.boardChanged(); return { s, u, f }; };
  { const { s, u, f } = setup(srd('Troll'));
    check(!!u.regen && u.regenStop.join() === 'acid,fire', 'the SRD Troll has Regeneration, stopped by acid or fire');
    u.hp = 50; s.regenTick(u, 'start');
    check(u.hp === 65, `it regains 15 HP at the start of its turn (50 → ${u.hp})`);
    s.damage(f, u, 10, { type: 'fire' }); const hp = u.hp; s.regenTick(u, 'start');
    check(u.hp === hp, 'not on the turn after fire damage');
    s.regenTick(u, 'start');
    check(u.hp === hp + 15, 'and again on the turn after that');
    u.hp = u.maxHp; s.regenTick(u, 'start');
    check(u.hp === u.maxHp, 'never past its maximum');
    s.damage(f, u, 10, { type: 'slashing' }); const h2 = u.hp; s.regenTick(u, 'start');
    check(u.hp === h2 + 10 || u.hp === u.maxHp, 'slashing damage does not stop it'); }
  { const { s, u, f } = setup(file('malenia.txt'));
    u.hp = 100; s.current = u; s.regenTick(u, 'start'); s.regenTick(u, 'end');
    check(u.hp === 100, 'Malenia: no Regeneration at the end of a turn in which she dealt no slashing damage');
    s.damage(u, f, 3, { type: 'slashing' }); s.regenTick(u, 'end');
    check(u.hp === 120, `after dealing slashing damage on her turn she regains 20 HP at its end (100 → ${u.hp})`);
    u.regenDealt = ''; s.current = null; s.damage(u, f, 3, { type: 'slashing' }); u.hp = 100; s.regenTick(u, 'end');
    check(u.hp === 100, 'slashing damage dealt off her turn does not count'); }
  // in a fight, and on a creature saved before ext.regen existed (the hard-day fixture's Troll)
  { const old = fixture('hard-day.json').encounters.map(e => e.monsters).reduce((a, b) => a.concat(b), []).find(m => /Troll/.test(m.name));
    check(old && !(old.actions.find(a => a.type === 'heal').ext || {}).regen, 'the hard-day fixture\'s Troll is saved data with no ext.regen');
    const troll = JSON.parse(JSON.stringify(old)); troll.count = 1;
    let healed = 0;
    for (let i = 0; i < 4; i++) { const r = Tac.runDay({ players: ['Fighter', 'Rogue'].map(n => JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === n)))), encounters: [{ monsters: [troll] }] }, { seed: 77 + i * 7919, record: true })[0];
      healed += r.events.filter(e => e.kind === 'heal' && /Regeneration/.test(e.text || '')).length; }
    check(healed > 0, `a saved Troll regenerates in a fight (${healed} times in 4 fights)`); }

  section('Boss kit self-care: spell menus (parser)');
  { const lich = srd('Lich'), mage = srd('Mage'), priest = srd('Priest');
    const sh = m => m.actions.find(a => a.actionSlot === 4 && a.type === 'template' && a.templateOptions.templateName === 'Shield');
    check(!!sh(lich) && sh(lich).freq === 'at will', 'the Lich: "casts Counterspell or Shield in response to the spell\'s trigger" gives a Shield reaction too');
    check(!!sh(mage) && mage.ext.resources && mage.ext.resources['Protective Magic'].uses === 3 && mage.actions.filter(a => a.ext && a.ext.resource === 'Protective Magic').length === 2,
      'the Mage: Protective Magic (3/Day) is one pool of 3 for Counterspell and Shield');
    check(priest.ext.resources && priest.ext.resources['Divine Aid'].uses === 3 && priest.actions.filter(a => a.ext && a.ext.resource === 'Divine Aid').every(a => a.freq === 'at will'),
      'the Priest: Divine Aid (3/Day) is one pool of 3 for Bless and Healing Word');
    const { s, u } = setup(mage);
    let n = 0; for (let i = 0; i < 6; i++) { u.reaction = true; const x = s.reactFind(u, 'ac', 'hit'); if (!x) break; s.reactTake(u, x); n++; }
    u.reaction = true;
    check(n === 3 && !s.reactFind(u, 'ac', 'hit') && !s.reactFind(u, 'counter', 'spell'), `the Mage raises Shield three times, then has neither Shield nor Counterspell left (${n})`); }

  section('Boss kit self-care: teleports from the kit (parser, rules, v2)');
  { const lich = srd('Lich'), ty = file('long-homebrew-boss.txt'), fio = file('fiorenzo.txt');
    const tp = (m, re) => m.actions.find(a => re.test(a.name) && a.ext && a.ext.teleport);
    const dt = tp(lich, /Deathly Teleport/), dd = tp(lich, /Dimension Door/), tt = tp(ty, /^Teleport/), ss = tp(fio, /Stitch Step/);
    check(dt && dt.actionSlot === 2 && dt.ext.teleport === 60 && dt.ext.leave && dt.ext.leave.radius === 10 && dt.ext.leave.dice === '2d10' && dt.ext.leave.type === 'necrotic',
      'the Lich\'s Deathly Teleport: a legendary teleport of 60 ft that hurts each creature within 10 ft of the space it left (2d10 necrotic)');
    check(dd && dd.actionSlot === 0 && dd.ext.teleport === 500 && dd.freq.uses === 2, 'the Lich\'s Dimension Door: an action-slot teleport of 500 ft, 2/day');
    check(tt && tt.actionSlot === 0 && tt.ext.teleport === 120 && !tt.ext.leave, 'the Ember Tyrant\'s Teleport ("magically teleports, along with any equipment…, up to 120 feet"): an action-slot teleport');
    check(ss && ss.actionSlot === 1 && ss.ext.teleport === 30, 'Fiorenzo\'s Stitch Step is still a bonus-action teleport');
    // the burst: the creatures near the space it left take it, those farther off do not, and it lands where it was sent
    const { s, u, f } = setup(lich); f.x = 3; f.y = 2; s.boardChanged();
    const far = Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Wizard')))], 'party', true)[0]; far.x = 12; far.y = 2; s.units.push(far); s.byId[far.uid] = far; s.boardChanged();
    const h0 = f.hp, h1 = far.hp; s.hopTo(u, 15, 8, dt);
    check(f.hp < h0 && far.hp === h1 && u.x === 15 && u.y === 8, `Deathly Teleport hurts the Fighter beside it (${h0} → ${f.hp}), not the Wizard 50 ft off, and lands at (15, 8)`);
    // v2: a creature with only a weak attack and an action-slot teleport, hurt and surrounded, teleports out (full self-care); a boss alone keeps fighting
    const text = 'Blinker\nMedium fiend, chaotic evil\nArmor Class 14\nHit Points 60 (8d8 + 24)\nSpeed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 16 (+3) INT 12 (+1) WIS 10 (+0) CHA 10 (+0)\nChallenge 3 (700 XP)\nActions\n' +
      'Claw. Melee Weapon Attack: +2 to hit, reach 5 ft., one target. Hit: 2 (1d4) slashing damage.\nBlink Away. The blinker teleports up to 60 feet to an unoccupied space it can see.\n';
    const turnOf = tier => {
      const m = tplOf(text); m.ext.aiTier = tier;
      const S = new Tac.Sim({ width: 20, height: 12, seed: 3 }), b = Tac.expandTeam([m], 'foes', false)[0];
      const pcs = ['Fighter', 'Barbarian', 'Paladin'].map(n => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(c => c.name === n)))], 'party', true)[0]);
      b.x = 8; b.y = 5; pcs[0].x = 7; pcs[0].y = 5; pcs[1].x = 9; pcs[1].y = 5; pcs[2].x = 8; pcs[2].y = 6;
      S.units = [b].concat(pcs); S.byId = {}; for (const x of S.units) { S.byId[x.uid] = x; x.onBoard = true; } S.order = S.units.slice(); S.setTerrain({ cells: {} }); S.boardChanged(); S.units.forEach(x => S.v2Setup(x));
      b.hp = 18;
      return S.v2Turn(b, S.speedOf(b), false);
    };
    const c = turnOf('cunning'), bs = turnOf('boss');
    check(c && c.mode === 'tp' && c.tpA.name === 'Blink Away', `a hurt, surrounded cunning creature spends its action teleporting away (${c && c.mode})`);
    check(bs && bs.mode !== 'tp', `on the boss tier, alone, it keeps fighting (${bs && bs.mode}): self-care × solo`); }

  section('Boss kit self-care: what its off-turn kit does from the end square (bossKit, v2)');
  { const kitOf = (tpl, boss, place) => {
      if (boss) tpl.ext.aiProfile = { boss };
      const S = new Tac.Sim({ width: 24, height: 12, seed: 3 }), b = Tac.expandTeam([tpl], 'foes', false)[0];
      const pcs = ['Fighter', 'Barbarian', 'Cleric', 'Wizard'].map(n => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(c => c.name === n)))], 'party', true)[0]);
      place(b, pcs);
      S.units = [b].concat(pcs); S.byId = {}; for (const x of S.units) { S.byId[x.uid] = x; x.onBoard = true; } S.order = S.units.slice(); S.setTerrain({ cells: {} }); S.boardChanged(); S.units.forEach(x => S.v2Setup(x));
      S._mn = b.n || 1;
      return { S, b, kit: S.bossKit(b, S.v2Ctx(b, S.speedOf(b))) };
    };
    const cluster = (b, pcs) => { b.x = 2; b.y = 5; pcs.forEach((p, i) => { p.x = 12 + (i % 2); p.y = 5 + (i >> 1); }); };
    check(Tac.aiProfile && Tac.aiProfile().boss.kitLeg === 0 && Tac.aiProfile().boss.kitAura === 0, 'the kit weights are neutral (0) in the base profile: only the boss profile reads them');
    const L = kitOf(srd('Lich'), { kitLeg: 1, kitAura: 1 }, cluster);
    const near = L.kit(10, 5), far = L.kit(2, 5);
    check(L.kit && near > far + 10, `the Lich: an end square within Disrupt Life's 20 ft of the party is worth more than one 50 ft off (${near.toFixed(1)} vs ${far.toFixed(1)})`);
    const D = kitOf(srd('Adult Red Dragon'), { kitLeg: 1, kitAura: 1 }, cluster);
    const dn = D.kit(10, 5), df = D.kit(2, 5);
    check(D.kit && Math.abs(dn - df) < 0.25 * Math.max(dn, df) + 1, `the Adult Red Dragon (Fiery Rays reach 120 ft): near and far end squares are worth about the same (${dn.toFixed(1)} vs ${df.toFixed(1)})`);
    const T = kitOf(file('long-homebrew-boss.txt'), { kitLeg: 0, kitAura: 1 }, cluster);
    check(T.kit && T.kit(9, 5) > 0 && T.kit(2, 5) === 0, `the Ember Tyrant's Fire Aura counts on a square within 10 ft of a foe and not far off (${T.kit(9, 5).toFixed(1)} / ${T.kit(2, 5)})`);
    const O = kitOf(srd('Lich'), { kitLeg: 0, kitAura: 0 }, cluster);
    check(O.kit === null || O.kit(10, 5) === 0, 'with both weights 0 the term is nothing'); }
}

section('Summons and companions: the rules (docs/ai-v2.md "Summons and companions")');
const SUM = (() => {
  const act = (u, re) => u.actions.find(a => re.test(a.name));
  const cast = (s, u, a, L) => { s.current = u; u.slotTurn = -1; if (L) u.castAt = L; s.spend(u, a); u.castAt = 0; const r = s.doAction(u, a, { targets: [u] }); s.current = null; return r; };
  const mine = (s, u) => s.units.filter(o => o.owner === u.uid && !o.dead);
  // a Druid with a summon spell (and a slot for it), a Fighter, and foes at a distance
  const setup = (spell, foes) => {
    const b = R2.board([[BAN.give(R2.pc('Druid'), spell), 3, 5], [R2.pc('Fighter'), 4, 7]], (foes || ['Ogre', 'Ogre']).map((n, i) => [R2.srd(n), 16, 3 + i * 4]));
    return { s: b.s, d: b.p[0], f: b.p[1], foes: b.f, sp: act(b.p[0], new RegExp('^' + spell, 'i')) };
  };
  return { act, cast, mine, setup };
})();
{
  // the spell data: every summon is a self action the War Table resolves, left out of the plain export
  const names = Object.keys(BAN.SD).filter(n => BAN.SD[n].k === 'summon' && /^summon /.test(n));
  check(names.length >= 8 && names.every(n => { const a = BAN.mk(n, BAN.SD[n], { dc: 15, atk: 7, mod: 3, cantripDice: 2 }, { level: BAN.SD[n].L }); const S = a.ext.summon;
    return a.type === 'buff' && a.target === 'self' && a.ext.wtOnly && a.concentration && S && S.creature && S.creature.hp > 0 && S.spellAtk && S.near === (n === 'summon dragon' ? 60 : 90) && S.creature.actions.some(x => x.type === 'atk'); }),
    'every summon spell (' + names.join(', ') + ') reads as a self action with its creature, concentration, 90 ft, the War Table only');
  // the creature at the spell's level and upcast (Summon Beast: AC 11 + level, 30 HP + 5 a level above 2, ⌊level / 2⌋ Rends of 1d8 + 4 + level)
  let T = SUM.setup('summon beast');
  const st = Tac.spellStats(T.d);
  const t2 = Tac.summonTemplate(T.sp.ext.summon, 2, 2, T.d, T.sp.id), t4 = Tac.summonTemplate(T.sp.ext.summon, 4, 2, T.d, T.sp.id);
  const r2 = t2.actions[0], r4 = t4.actions[0];
  check(t2.hp === 30 && t2.AC === 13 && r2.targets === 1 && r2.dpr === '1d8 + 6' && r2.toHit === st.atk && st.atk === 7 && t2.type === 'beast' && t2.ext.summoned,
    `Summon Beast at level 2: 30 HP, AC 13, one Rend of 1d8 + 6 at the caster's spell attack (+${st.atk})`);
  check(t4.hp === 40 && t4.AC === 15 && r4.targets === 2 && Tac.avgDice(r4.dpr) === Tac.avgDice('1d8 + 8') && t4.id !== t2.id, 'upcast to level 4: 40 HP, AC 15, two Rends of 1d8 + 8, its own kind');
  // casting it: the spirit joins the fight right after its caster, on its side, near it, playing its caster's profile
  SUM.cast(T.s, T.d, T.sp);
  let sp = SUM.mine(T.s, T.d)[0];
  check(sp && sp.team === 'party' && !sp.isPC && T.s.byId[sp.uid] === sp && T.s.order[T.s.order.indexOf(T.d) + 1] === sp && sp.summon.conc && T.d.concentrating === T.sp.id && sp.v2P === T.d.v2P,
    'cast, the Bestial Spirit is on the party\'s side, in the order right after the Druid, held by its concentration, on the Druid\'s profile');
  check(sp && sp.onBoard && T.s.gapTo(sp.x, sp.y, sp.n, T.d) * 5 <= 90 && T.s.fits(sp, sp.x, sp.y) && T.s.events.some(e => e.kind === 'summon' && /Bestial Spirit appears/.test(e.text)),
    `it appears within 90 ft of the Druid in a free square (${sp && sp.x},${sp && sp.y}), and the log says so`);
  check(sp && Math.min.apply(null, T.foes.map(o => T.s.dist(sp, o))) < Math.min.apply(null, T.foes.map(o => T.s.dist(T.d, o))), 'a melee spirit appears nearer the foes than its caster (where it can act soonest)');
  check(T.s.partyStanding() && T.s.unitState(sp).hp === 30, 'it counts as standing for its side, and the replay state has it');
  // the spell ends: casting another concentration spell, dropping to 0 HP, dying
  const bless = BAN.give(R2.pc('Cleric'), 'summon fey');
  let X = SUM.setup('summon beast'); SUM.cast(X.s, X.d, X.sp); sp = SUM.mine(X.s, X.d)[0];
  const moon = SUM.act(X.d, /^Moonbeam/); X.d.slotTurn = -1; X.s.spend(X.d, moon);
  check(sp.dead && !sp.onBoard && sp.fled === 'vanished' && X.s.events.some(e => /Bestial Spirit vanishes/.test(e.text)), 'casting another concentration spell (Moonbeam): the spirit vanishes');
  X = SUM.setup('summon beast'); SUM.cast(X.s, X.d, X.sp); sp = SUM.mine(X.s, X.d)[0]; X.s.downPC(X.d);
  check(sp.dead && !sp.onBoard, 'its caster dropping to 0 HP: the spirit vanishes');
  X = SUM.setup('summon beast'); SUM.cast(X.s, X.d, X.sp); sp = SUM.mine(X.s, X.d)[0]; X.s.kill(sp, X.foes[0], 'test');
  check(sp.dead && !X.d.concentrating, 'the spirit dropping to 0 HP is gone, and its caster stops concentrating on a spell with nothing left');
  // upcast for real, and a summon of several (countUp)
  X = SUM.setup('summon beast'); X.d.slots[3] = 1; SUM.cast(X.s, X.d, X.sp, 4); sp = SUM.mine(X.s, X.d)[0];
  check(sp && sp.maxHp === 40 && sp.baseAC === 15 && sp.actions[0].targets === 2, 'cast with a level-4 slot, the spirit it makes is the level-4 one');
  X = SUM.setup('summon beast');
  const pack = Object.assign({}, X.sp, { id: 'pack', ext: Object.assign({}, X.sp.ext, { summon: Object.assign({}, X.sp.ext.summon, { count: 2, countUp: 1, turn: 'roll' }) }) });
  X.d.actions.push(pack); X.d.slots[2] = 1; SUM.cast(X.s, X.d, pack, 3);
  const two = SUM.mine(X.s, X.d);
  check(two.length === 3 && new Set(two.map(o => o.uid)).size === 3 && two.every(o => X.s.order.includes(o) && typeof o.init === 'number'), 'count 2 + 1 a level: three at level 3, each its own uid, each with its own initiative roll (turn: roll)');
  const ord = X.s.order.filter(o => typeof o.init === 'number').map(o => o.init);
  check(ord.every((v, i) => !i || ord[i - 1] >= v), 'rolled summons go into the order by their roll');
  // a time limit (ext.hold) on a summon that is not concentration
  X = SUM.setup('summon beast');
  const brief = { id: 'brief', name: 'Brief Ally', actionSlot: 0, type: 'buff', target: 'self', freq: 'at will', condition: 'default', targets: 1, _range: 0, buff: { duration: '1 round' }, ext: { hold: 2, summon: X.sp.ext.summon } };
  X.d.actions.push(brief); SUM.cast(X.s, X.d, brief); sp = SUM.mine(X.s, X.d)[0];
  X.s.round += 1; X.s.summonTick();
  check(!sp.dead && !sp.summon.conc, 'a 2-round summon is still there in its second round');
  X.s.round += 1; X.s.summonTick();
  check(sp.dead, 'and gone when its time runs out');
  SUM.cast(X.s, X.d, brief); const again = SUM.mine(X.s, X.d);
  check(again.length === 1 && again[0] !== sp, 'making it again replaces the one this action made');
  // Banishment on a summon: a Fey Spirit banished; the caster's concentration ending while it is away means it is gone, not back
  X = SUM.setup('summon fey');
  const evil = BAN.give(R2.pc('Cleric'), 'banishment');
  const b2 = R2.board([[BAN.give(R2.pc('Druid'), 'summon fey'), 3, 5]], [[evil, 16, 5]]);
  const dr = b2.p[0], cl = b2.f[0], fy = SUM.act(dr, /^Summon Fey/), ba = BAN.act(cl, /^Banishment/);
  SUM.cast(b2.s, dr, fy); sp = SUM.mine(b2.s, dr)[0];
  check(sp && sp.tpl.type === 'fey' && sp.actions.some(a => a.actionSlot === 1 && a.ext && a.ext.teleport === 30), 'a Fey Spirit is a fey with its Fey Step (a 30-ft bonus teleport)');
  sp.saves = Object.assign({}, sp.saves, { cha: -40 });
  BAN.cast(b2.s, cl, ba, sp);
  check(sp.removed && b2.s.awayN === 1, 'Banishment takes the spirit off the board');
  b2.s.endConcentration(dr, 'a test');
  check(sp.dead && !sp.onBoard && !sp.removed && b2.s.awayN === 0, 'its summoner\'s concentration ending while it is away: it is gone, it does not come back');
  // the summoner banished: its concentration ends, its summon vanishes
  const b3 = R2.board([[BAN.give(R2.pc('Druid'), 'summon fey'), 3, 5]], [[BAN.give(R2.pc('Cleric'), 'banishment'), 16, 5]]);
  const d3 = b3.p[0]; SUM.cast(b3.s, d3, SUM.act(d3, /^Summon Fey/)); sp = SUM.mine(b3.s, d3)[0];
  d3.saves = Object.assign({}, d3.saves, { cha: -40 }); BAN.cast(b3.s, b3.f[0], BAN.act(b3.f[0], /^Banishment/), d3);
  check(d3.removed && sp.dead, 'the summoner banished: it loses concentration, its spirit vanishes');
}

section('Summons and companions: a statblock\'s "summons 2 wolves" (the parser, with the SRD library loaded as in the browser)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['data/srd-monsters.js', 'js/spell-data.js', 'js/statblock-parser.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const txt = fs.readFileSync(path.join(__dirname, 'statblocks', 'pack-matron.txt'), 'utf8');
  const m = ctx.StatblockParser.parse(txt).monsters[0], call = m.actions.find(a => a.name === 'Call the Pack'), S = call && call.ext.summon;
  check(call && call.freq === '1/day' && call.ext.wtOnly && S && S.name === 'Wolf' && S.count === 2 && S.near === 30 && S.turn === 'after' && call.ext.hold === 10 && S.creature.hp === 11 && S.creature.actions.some(a => /Bite/.test(a.name)),
    '"summons 2 wolves that appear … within 30 feet … act immediately after her … for 1 minute": two SRD Wolves, 30 ft, after her turn, 10 rounds, 1/day, War Table only');
  check(!m.actions.some(a => a.name === 'Summon Help') && m._notes.some(n => /"Summon Help" brings in other creatures/.test(n)), 'a creature the library does not know (Grimlings) is left to the user, as before');
  const plain = Parser.parse(txt).monsters[0];
  check(!plain.actions.some(a => a.ext && a.ext.summon), 'without the library loaded the parser reads it as before (nothing to summon)');
  // on the War Table: her wolves join the foes after her turn
  m.id = 'matron'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'matron' + i; });
  let made = 0, after = 0, gone = 0;
  for (const seed of [1, 2, 3, 4]) for (const r of Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [JSON.parse(JSON.stringify(m))] }] }, { seed, record: true })) {
    const mat = r.units.find(u => u.name === 'Pack Matron'), wolves = r.units.filter(u => u.owner === (mat && mat.uid));
    made += wolves.length;
    for (const e of r.events) if (e.kind === 'turn' && wolves.some(w => w.uid === e.uid)) { const i = r.events.indexOf(e); const prevTurn = r.events.slice(0, i).reverse().find(x => x.kind === 'turn' && !wolves.some(w => w.uid === x.uid)); if (prevTurn && prevTurn.uid === mat.uid) after++; }
    gone += r.events.filter(e => e.kind === 'flee' && /Wolf .*vanishes/.test(e.text)).length;
  }
  check(made >= 2 && made % 2 === 0 && after > 0, `the matron calls her pack, two at a time, in AI-played fights (${made} wolves in 4 days), and they take their turns right after hers`);
}

section('Summons and companions: companions in a day, the command, the AI terms');
{
  const pet = (command, idle) => ({ name: 'Hound', command, idle, creature: { name: 'Hound', type: 'beast', hp: 22, AC: 13, ext: { speed: 40, size: 'Medium', scores: { int: 3 } },
    actions: [{ id: 'bite', name: 'Bite', actionSlot: 0, type: 'atk', dpr: '2d6 + 3', toHit: 5, targets: 1, target: 'enemy with least HP', freq: 'at will', condition: 'default', ext: { range: 5 } }] } });
  const withPet = (p, def) => { p.ext.companion = def; return p; };
  const day = (command, idle) => ({ players: [withPet(R2.pc('Fighter'), pet(command, idle)), R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Ogre')] }, { monsters: [R2.srd('Goblin Warrior'), R2.srd('Goblin Warrior')] }] });
  const runs = [1, 2, 3, 4, 5, 6].map(seed => Tac.runDay(day('bonus'), { seed, record: true }));
  const hound = r => r.units.find(u => u.name === 'Hound');
  check(runs.every(rs => rs.every((r, i) => r.companions && r.companions.length === 1 && !r.party.some(p => p.name === 'Hound') && (!hound(r) === (i > 0 && rs[i - 1].companions[0].dead)) && (!hound(r) || hound(r).owner))),
    'the companion fights every fight it is alive for, is reported apart (results.companions), never with the party');
  check(runs.some(rs => rs.length > 1 && !rs[0].companions[0].dead && rs[0].companions[0].hp < 22 && hound(rs[1]) && rs[1].events[0].state[hound(rs[1]).uid].hp === rs[0].companions[0].hp),
    'its hit points carry over: fight 2 starts it with what fight 1 left it');
  const all = [].concat.apply([], runs).filter(hound);
  let ordered = true, cmdThenBite = 0, idleBite = 0, idleDodge = 0;
  for (const r of all) {
    const ev = r.events, ord = ev[0].order || [];
    const h = hound(r), f = r.units.find(u => u.name === 'Fighter');
    if (ord.indexOf(h.uid) !== ord.indexOf(f.uid) + 1) ordered = false;
    let commanded = false;
    for (const e of ev) {
      if (e.kind === 'buff' && e.uid === f.uid && /commands Hound/.test(e.text)) commanded = true;
      if (e.kind === 'turn' && e.uid === f.uid) commanded = false;
      if (e.kind === 'attack' && e.uid === h.uid && !/opportunity/.test(e.text)) { if (commanded) cmdThenBite++; else idleBite++; }
      if (e.kind === 'buff' && e.uid === h.uid && /Dodge/.test(e.text) && !commanded) idleDodge++;
    }
  }
  check(ordered, 'it takes its turn right after its owner\'s');
  check(cmdThenBite > 0 && idleDodge > 0, `commanded it attacks (${cmdThenBite} attacks), uncommanded it Dodges (${idleDodge} Dodges)`);
  const ownerDown = all.filter(r => r.events.some(e => e.kind === 'down' && /Fighter/.test(e.text))).length;
  check(idleBite === 0 || ownerDown > 0, `it attacks uncommanded only when its owner cannot command it (${idleBite} such attacks, owner down in ${ownerDown} fights)`);
  // command 'free': no Command action, it just fights; idle 'none': it waits
  const free = Tac.runDay(day('free'), { seed: 2, record: true });
  check(free[0].events.some(e => /^Hound → /.test(e.text)) && !free[0].events.some(e => /commands Hound/.test(e.text)), 'a "free" companion fights without a command');
  const lazy = day('bonus', 'none'); lazy.players[0].ext.aiProfile = { summon: { command: 0 } };      // an owner who never commands it
  const still = Tac.runDay(lazy, { seed: 2, record: true });
  check(still[0].events.some(e => e.kind === 'skip' && /Hound waits for a command/.test(e.text)) && !still[0].events.some(e => /^Hound (→|moves)/.test(e.text)), 'an idle "none" companion, never commanded, waits: it neither moves nor attacks');
  // the AI terms: casting a summon is worth something with foes about; holding it adds to what concentration keeps; the foe sees it in concValue
  const T = SUM.setup('summon beast');
  const ctx = T.s.v2Ctx(T.d, 30), v = T.s.v2SelfValue(T.d, T.sp, ctx);
  check(v > 5, `v2: casting Summon Beast is worth something with two Ogres about (${v.toFixed(1)})`);
  const W0 = T.d.v2P.summon.value; T.d.v2P.summon.value = 0; const v0 = T.s.v2SelfValue(T.d, T.sp, ctx); T.d.v2P.summon.value = W0;
  check(v0 === -Infinity, 'summon.value 0: never worth casting');
  const h0 = T.s.v2Holding(T.d, T.s.v2Ctx(T.d, 31)), cv0 = T.s.concValue(T.foes[0], T.d);
  SUM.cast(T.s, T.d, T.sp); T.s.turnSeq++;
  const h1 = T.s.v2Holding(T.d, T.s.v2Ctx(T.d, 30)), cv1 = T.s.concValue(T.foes[0], T.d);
  check(h1 > h0 + 5 && cv1 > cv0 + 5, `holding it, its concentration is worth more to the Druid (${h0.toFixed(1)} → ${h1.toFixed(1)}) and breaking it to the Ogre (${cv0.toFixed(1)} → ${cv1.toFixed(1)})`);
  check(T.s.v2SelfValue(T.d, T.sp, T.s.v2Ctx(T.d, 30)) === -Infinity, 'with its spirit up, casting the same spell again is not an option');
  // a command is worth the companion's attack this turn: some with a foe in reach, nothing (less its Dodge) with none
  const b = R2.board([[withPet(R2.pc('Fighter'), pet('bonus')), 3, 5]], [[R2.srd('Ogre'), 6, 5]]);
  const comp = Tac.summonTemplate(b.p[0].tpl.ext.companion, 0, 0, b.p[0], 'c0');
  const o = Tac.expandTeam([comp], 'party', false)[0]; o.x = 4; o.y = 6; o.owner = b.p[0].uid; o.summon = { by: b.p[0].uid, id: 'companion', command: 'bonus', idle: 'dodge' };
  b.s.addUnit(o, b.p[0]);
  const cmd = b.p[0].actions.find(a => a.ext && a.ext.command === o.uid);
  const near = b.s.v2SelfValue(b.p[0], cmd, b.s.v2Ctx(b.p[0], 30));
  b.f[0].x = 28; b.f[0].y = 14; b.s.boardChanged(); b.s.turnSeq++;
  const far = b.s.v2SelfValue(b.p[0], cmd, b.s.v2Ctx(b.p[0], 30));
  check(cmd && near > 3 && far <= 0, `the Command bonus action: worth the Hound's bite with the Ogre in reach (${near.toFixed(1)}), nothing with it out of reach (${far.toFixed(1)})`);
  check(b.s.usable(b.p[0], cmd) && (o.commanded = true) && !b.s.usable(b.p[0], cmd), 'a companion already commanded this turn cannot be commanded again');
}

section('Summons and companions: AI-played fights (summons cast, nothing acts dead or twice, every fight ends)');
{
  const day = (spell, players) => ({ players: [BAN.give(R2.pc('Druid'), spell)].concat(players || [R2.pc('Fighter'), R2.pc('Cleric')]), encounters: [{ monsters: [Object.assign(R2.srd('Ogre'), { count: 3 })] }, { monsters: [Object.assign(R2.srd('Goblin Warrior'), { count: 4 })] }] });
  let cast = 0, bad = [], fights = 0;
  for (const spell of ['summon beast', 'summon fey', 'summon undead', 'summon elemental']) for (const seed of [1, 2, 3]) {
    const res = Tac.runDay(day(spell), { seed, record: true });
    for (const r of res) {
      fights++;
      if (!(r.rounds > 0)) bad.push(spell + ' ' + seed + ': no rounds');
      const gone = new Set(), turns = {};
      for (const e of r.events) {
        if (e.kind === 'summon') cast++;
        if (e.state) for (const k in e.state) if (e.state[k].dead) gone.add(k);
        if (e.kind === 'turn') { if (gone.has(e.uid)) bad.push(spell + ' ' + seed + ': a gone creature takes a turn ' + e.text); const k = e.round + '|' + e.uid; turns[k] = (turns[k] || 0) + 1; if (turns[k] > 1) bad.push(spell + ' ' + seed + ': two turns in a round ' + e.text); }
      }
    }
  }
  check(cast >= 6, `the Druid casts its summon in AI-played days (${cast} times in 12 days)`);
  check(!bad.length, `${fights} fights: no gone creature takes a turn, nobody plays twice in a round, every fight has rounds ${bad.slice(0, 3).join('; ')}`);
}

section('Phase 8 conditions: Charmed, Frightened (no moving closer, sight), Exhaustion (docs/ai-v2.md "Phase 8")');
const P8 = (() => {
  const HDR = 'Tester\nMedium humanoid, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\n';
  const mk = text => R2.ready(R2.cp(Parser.parse(HDR + text).monsters[0]), 'T');
  const claw = 'Claw. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage.';
  const duel = (text, px, fx, opts) => { const b = R2.board([[R2.pc('Fighter'), px || 5, 5]], [[mk(text + '\n' + claw), fx || 15, 5]], opts); return { s: b.s, F: b.p[0], T: b.f[0] }; };
  return { mk, claw, duel };
})();
{
  const enthrall = 'Enthrall. The tester targets one creature it can see within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be charmed by the tester for 1 minute.';
  const m = P8.mk(enthrall);
  check(m.actions[0].buff.condition === 'Incapacitated' && m.actions[0].ext.charm === true, 'a "charmed by" effect keeps the export condition (Incapacitated) and says ext.charm');
  const gaze = P8.mk('Gaze. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Psychic damage, and the target is charmed by the tester until the end of its next turn.');
  check(gaze.actions[0].ext.charm === true && gaze.actions[0].riderEffect.buff.condition === 'Incapacitated', 'a hit rider that charms reads the same way');
  check(!P8.mk('Slam. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Bludgeoning damage, and the target is Incapacitated until the end of its next turn.').actions[0].ext.charm, 'a plain Incapacitated rider is not a charm');
  const X = P8.duel(enthrall);
  const en = X.T.actions.find(a => /Enthrall/.test(a.name)), atk = X.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  X.s.addBuff(X.F, X.T, en, en.buff);
  check(X.s.conds(X.F).has('Charmed') && !X.s.incap(X.F) && X.s.charmedBy(X.F, X.T), 'the live buff is Charmed (not Incapacitated), with the charmer as its source');
  check(X.s.v2PoolFor(X.F, atk, X.s.v2Ctx(X.F, 30)).length === 0, 'a charmed creature has no target in the charmer: v2 offers it no attack on it');
  const P = X.s.planInner(X.F, atk, 60);
  check(!P || !P.targets.some(t => t === X.T), 'the classic planner leaves the charmer out too');
  const Y = P8.duel(enthrall, 5, 6);
  Y.s.addBuff(Y.T, Y.F, Y.F.actions.find(a => a.type === 'atk') || { id: 'x', name: 'x' }, { duration: '1 round', condition: 'Charmed' });
  const oa = Y.s.events.length; Y.s.moveAlongSteps(Y.F, [{ x: 4, y: 6 }, { x: 3, y: 6 }], []);
  check(!Y.s.events.slice(oa).some(e => e.kind === 'oa'), 'a charmed creature takes no opportunity attack at its charmer');
  // an ordinary Incapacitated debuff is still plain
  const Z = P8.duel('Daze. The tester targets one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be incapacitated for 1 minute.');
  Z.s.addBuff(Z.F, Z.T, Z.T.actions[0], Z.T.actions[0].buff);
  check(Z.s.incap(Z.F), 'an incapacitating effect without ext.charm still incapacitates');
  // the AI prices a charm below the same effect as a plain disable
  const W = X.T.v2P.w;
  check(W.charm > 0 && W.charm < 1, 'AI_BASE.w.charm is a weight between 0 and 1 (' + W.charm + ')');
}
{
  const F1 = P8.duel('Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.', 10, 20);
  const fe = F1.T.actions.find(a => /Dread/.test(a.name));
  F1.s.addBuff(F1.F, F1.T, fe, fe.buff);
  const rm = F1.s.reachMap(F1.F, 30), W = F1.s.W, row = x => rm.dist[x + F1.F.y * W];
  check(F1.s.has(F1.F, ['Frightened']) && F1.s.fearOf(F1.F).list[0] === F1.T, 'the Frightened buff remembers its source');
  check(row(F1.F.x + 1) === -1 && row(F1.F.x - 1) > 0 && row(F1.F.x - 5) > 0, 'a frightened creature can step away from the source but not toward it');
  check(F1.s.fearSeen(F1.F), 'in sight of the source it has Disadvantage');
  const atk = F1.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  const seen = F1.s.hitChance(F1.F, F1.T, atk);
  const walled = P8.duel('Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.', 10, 20, { cells: Object.fromEntries(Array.from({ length: 16 }, (_, y) => ['15,' + y, { t: 'wall' }])) });
  walled.s.addBuff(walled.F, walled.T, walled.T.actions.find(a => /Dread/.test(a.name)), { duration: '1 round', condition: 'Frightened' });
  const wall = walled.s.hitChance(walled.F, walled.T, atk);
  check(!walled.s.fearSeen(walled.F) && wall > seen, `behind a wall (source out of sight) the Disadvantage is gone: hit chance ${wall.toFixed(2)} against ${seen.toFixed(2)} in sight`);
  const free = P8.duel('Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.', 10, 20);
  free.s.addBuff(free.F, free.F, { id: 'self', name: 'Self fear' }, { duration: '1 round', condition: 'Frightened' });
  const rf = free.s.reachMap(free.F, 30);
  check(free.s.fearSeen(free.F) && rf.dist[free.F.x + 1 + free.F.y * free.s.W] > 0, 'a fear with no source keeps the flat Disadvantage and no movement rule');
}
{
  const E = P8.duel('Wail. The tester screams. Each creature within 30 feet must succeed on a DC 13 Constitution saving throw or gain 2 levels of Exhaustion.', 10, 20);
  const w = E.T.actions.find(a => /Wail/.test(a.name));
  check(w.buff.condition === 'Exhausted' && w.ext.exhaust === 2, 'a statblock "gain 2 levels of Exhaustion" reads as ext.exhaust 2 (export condition Exhausted)');
  const atk = E.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0), h0 = E.s.hitChance(E.F, E.T, atk), sp0 = E.s.rawSpeed(E.F);
  E.s.addBuff(E.F, E.T, w, w.buff);
  check(E.F.exh === 2 && !E.F.buffs.length && E.s.rawSpeed(E.F) === sp0 - 10 && E.s.exhPen(E.F) === 4, 'two levels: exhaustion 2 (no buff), speed −10 ft, −4 to d20 Tests');
  check(Math.abs((h0 - E.s.hitChance(E.F, E.T, atk)) - 0.2) < 1e-9, 'the AI sees the −4 on its own attack (hit chance −20 points)');
  let okE = 0, okP = 0;      // a Wisdom save, DC 14, 600 times with and without 3 levels: the exhausted one fails clearly more often
  for (let i = 0; i < 600; i++) { const x = P8.duel('Wail. The tester screams. Each creature within 30 feet must succeed on a DC 13 Constitution saving throw or gain 2 levels of Exhaustion.', 10, 11, { seed: 100 + i }); okP += x.s.saveRoll(x.F, 14, x.T, 'wis').success ? 1 : 0; x.F.exh = 3; okE += x.s.saveRoll(x.F, 14, x.T, 'wis').success ? 1 : 0; }
  check(okE < okP - 60, `three levels of Exhaustion (−6) cost saves: ${okP} → ${okE} of 600`);
  E.s.addBuff(E.F, E.T, w, w.buff); E.s.addBuff(E.F, E.T, w, w.buff);
  check(E.F.dead && /exhaustion/.test(E.s.events.map(e => e.text).join('|')), 'level 6 is death');
  const imm = P8.duel('Wail. The tester screams. Each creature within 30 feet must succeed on a DC 13 Constitution saving throw or gain 2 levels of Exhaustion.', 10, 20);
  imm.F.condImmune = ['exhaustion']; imm.s.addBuff(imm.F, imm.T, imm.T.actions[0], imm.T.actions[0].buff);
  check(!imm.F.exh, 'an exhaustion immunity stops it');
}
{
  // played out: statblocks that charm and frighten still end their fights
  let fights = 0, bad = 0;
  for (let seed = 1; seed <= 6; seed++) for (const txt of ['Enthrall. The tester targets one creature it can see within 30 feet. The target must succeed on a DC 15 Wisdom saving throw or be charmed by the tester for 1 minute.', 'Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 15 Wisdom saving throw or be frightened for 1 minute.']) {
    const m = P8.mk(txt + '\n' + P8.claw); m.hp = 120; m.maxHp = 120;
    const r = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric'), R2.pc('Wizard'), R2.pc('Rogue')], encounters: [{ monsters: [m] }] }, { seed: seed * 31 });
    fights++; if (!Array.isArray(r) || !r.length || !r[0].rounds) bad++;
  }
  check(fights === 12 && !bad, '12 fights against a charmer / a frightener finish');
}

section('Phase 8 weapon masteries: Sap, Topple, Graze, Nick, Cleave; Prone from a rider (docs/ai-v2.md "Phase 8", 2)');
{
  const SRm = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); for (const f of ['js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f }); return c.SheetReader; })();
  const sheet = fs.readFileSync(path.join(__dirname, 'sheets', 'tacitus-roll20.txt'), 'utf8');
  const withMastery = m => SRm.read(sheet.replace('Rapier  On Hit  Vex', 'Rapier  On Hit  ' + m)).player.actions.find(a => /^Rapier/.test(a.name));
  const rv = withMastery('Vex'), top = withMastery('Topple'), gr = withMastery('Graze'), cl = withMastery('Cleave'), sp = withMastery('Sap'), nk = withMastery('Nick');
  check(rv.ext.onHit && rv.ext.onHit.vex, 'a Vex rapier still reads as Vex');
  check(top.ext.onHit.topple && top.ext.onHit.topple.dc >= 12 && top.ext.onHit.topple.dc <= 18, 'Topple reads with a Constitution DC (8 + proficiency + the modifier: ' + (top.ext.onHit.topple && top.ext.onHit.topple.dc) + ')');
  check(gr.ext.onHit.graze >= 1, 'Graze reads with the ability modifier (' + gr.ext.onHit.graze + ')');
  check(cl.ext.onHit.cleave === true, 'Cleave reads');
  check(sp.riderEffect && sp.riderEffect.buff.condition === 'Attacks with Disadvantage' && sp.riderEffect.dc === 99, 'Sap reads as Disadvantage on its next attack, no save');
  check(nk.ext.nick && nk.ext.nick.dpr && !/\+ \d+$/.test(nk.ext.nick.dpr), 'Nick reads with a light-weapon swing and no modifier on its damage (' + (nk.ext.nick && nk.ext.nick.dpr) + ')');
  // a "knocked prone" rider becomes the real Prone
  const knock = P8.mk('Trip. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Bludgeoning damage. If the target is a Large or smaller creature, it must succeed on a DC 13 Strength saving throw or be knocked prone.');
  check(knock.actions[0].ext.prone === true && knock.actions[0].riderEffect.buff.condition === 'Is attacked with Advantage', 'a "knocked prone" rider keeps its export condition and says ext.prone');
  const duelM = (act, opts) => { const b = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Ogre'), 11, 5], [R2.srd('Goblin Warrior'), 11, 6]], opts); b.F = b.p[0]; b.O = b.f[0]; b.G = b.f[1]; b.s.current = b.F; b.F.actions.forEach(a => { a.ext = a.ext || {}; }); return b; };
  let X = duelM(); const tk = knock.actions[0];
  X.s.addBuff(X.F, X.O, tk, tk.riderEffect.buff);
  check(X.s.has(X.F, ['Prone']) && !X.s.has(X.F, ['Is attacked with Advantage']), 'the rider\'s buff is Prone (until it stands up)');
  X.s.addBuff(X.F, X.O, tk, tk.riderEffect.buff);
  check(X.F.buffs.filter(b => b.data.condition === 'Prone').length === 1, 'a creature already Prone is not given a second buff');
  // Topple: a failed save is Prone, a passed one is not
  const weapon = (extra, fx) => { const b = duelM(); const w = b.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0); Object.assign(w, { targets: 1, toHit: 30 }); w.ext = Object.assign({}, w.ext, extra); if (fx) Object.assign(w, fx); b.w = w; return b; };
  X = weapon({ onHit: { topple: { dc: 99 } } }); X.s.attackOnce(X.F, X.w, X.G);
  check(X.G.hp <= 0 || X.s.has(X.G, ['Prone']), 'Topple with an impossible save leaves the target Prone (if it lived)');
  X = weapon({ onHit: { topple: { dc: 99 } } }); X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(X.s.has(X.G, ['Prone']), 'Topple, failed Constitution save: Prone');
  X = weapon({ onHit: { topple: { dc: -5 } } }); X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(!X.s.has(X.G, ['Prone']), 'Topple, passed save: on its feet');
  // Graze: a miss still costs the modifier
  X = weapon({ onHit: { graze: 4 } }); X.F.actions.forEach(a => { a.toHit = -50; }); X.w.toHit = -50; X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(X.G.hp === 496 && X.s.events.some(e => /grazes/.test(e.text)), 'Graze: a miss deals the modifier (4) in damage and says so');
  X = weapon({ onHit: { graze: 4 } }); X.w.toHit = 50; X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(!X.s.events.some(e => /grazes/.test(e.text)), 'Graze: a hit does not graze');
  // Cleave: a second attack on a creature next to the first, once a turn, dice only
  X = weapon({ onHit: { cleave: true } }, { dpr: '1d12 + 40' }); X.O.hp = X.O.maxHp = 900; X.G.hp = X.G.maxHp = 900; X.s.attackOnce(X.F, X.w, X.O); X.s.attackOnce(X.F, X.w, X.O);
  const cleaves = X.s.events.filter(e => /cleaves/.test(e.text)), atkEv = X.s.events.filter(e => e.kind === 'attack' && e.target === X.G.uid);
  check(cleaves.length === 1 && atkEv.length === 1 && 900 - X.G.hp <= 12, `Cleave: one cleave in a turn (${cleaves.length}), onto the neighbour, the modifier left off (${900 - X.G.hp} damage on a d12)`);
  X = weapon({ onHit: { cleave: true } }); X.G.x = 14; X.G.y = 9; X.s.boardChanged(); X.s.attackOnce(X.F, X.w, X.O);
  check(!X.s.events.some(e => /cleaves/.test(e.text)), 'Cleave needs a second creature within 5 ft of the first');
  // Nick: the off-hand swing comes with the Attack action, once a turn
  X = weapon({ nick: { name: 'Dagger (Nick)', dpr: '1d4', toHit: 30 } }); X.O.hp = X.O.maxHp = 900; X.s.doAction(X.F, X.w, { targets: [X.O] }); X.s.doAction(X.F, X.w, { targets: [X.O] });
  check(X.s.events.filter(e => e.kind === 'attack' && /Nick/.test(e.text)).length === 1, 'Nick: one extra light-weapon attack in a turn');
  // the AI counts the extras
  X = weapon({}); const e0 = X.s.expected(X.F, X.w, X.O);
  X = weapon({ nick: { name: 'Dagger (Nick)', dpr: '1d4', toHit: 30 } }); const e1 = X.s.expected(X.F, X.w, X.O);
  X = weapon({ onHit: { cleave: true } }); const e2 = X.s.expected(X.F, X.w, X.O);
  X = weapon({ onHit: { graze: 4 } }); X.w.toHit = 5; const e3 = X.s.expected(X.F, X.w, X.O); X.w.ext.onHit = undefined; const e4 = X.s.expected(X.F, X.w, X.O);
  check(e1 > e0 && e2 > e0 && e3 > e4, `expected() counts Nick (${e0.toFixed(1)} → ${e1.toFixed(1)}), Cleave (→ ${e2.toFixed(1)}) and Graze (${e4.toFixed(1)} → ${e3.toFixed(1)})`);
  // fights with the masteries on finish
  let ok = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const bar = R2.pc('Barbarian'), fig = R2.pc('Fighter');
    fig.actions.find(a => a.type === 'atk' && a.actionSlot === 0).ext.onHit = { topple: { dc: 14 }, graze: 5 };
    const r = Tac.runDay({ players: [bar, fig, R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Goblin Warrior'), R2.srd('Goblin Warrior'), R2.srd('Ogre')].map((m, i) => { m.count = i < 2 ? 3 : 1; return m; }) }] }, { seed: seed * 13, record: true });
    if (Array.isArray(r) && r[0] && r[0].rounds && r[0].events.some(e => /cleaves/.test(e.text))) ok++;
  }
  check(ok >= 1, `the roster's Barbarian cleaves in played fights (${ok} of 6 have a cleave)`);
}

section('Phase 8 Hunter\'s Mark and Hex: one creature, moved for a bonus action when it drops (docs/ai-v2.md "Phase 8", 3)');
{
  const b = R2.board([[R2.pc('Ranger'), 10, 5]], [[R2.srd('Ogre'), 14, 5], [R2.srd('Ogre'), 14, 8]]);
  const s = b.s, u = b.p[0], o1 = b.f[0], o2 = b.f[1];
  const hm = u.actions.find(a => /^Hunter's Mark$/i.test(a.name)), free = u.actions.find(a => /Favored Enemy/.test(a.name));
  check(hm && hm.ext.mark && hm.ext.sustain && free && free.ext.mark, 'the spell and the roster\'s free Hunter\'s Mark carry ext.mark (the spell also ext.sustain)');
  const slots0 = u.slots.slice();
  s.current = u; u.slotTurn = -1; s.spend(u, hm); s.doAction(u, hm, { targets: [u] }); s.current = null;
  const mb = u.buffs.find(x => x.id === hm.id);
  check(mb && (mb.mark === o1.uid || mb.mark === o2.uid), 'cast, the mark is on one foe (' + (mb && s.byId[mb.mark] && s.byId[mb.mark].name) + ')');
  const mt = s.byId[mb.mark], other = mt === o1 ? o2 : o1;
  check(s.sumBuff(u, 'damage', false, mt) > 3 && s.sumBuff(u, 'damage', false, other) === 0 && s.sumBuff(u, 'damage', false) === 0, 'the 1d6 counts against the marked foe only, and not for a save effect');
  let hit = 0, miss = 0; for (let i = 0; i < 40; i++) { hit += s.rollBuffDamage(u, false, mt) > 0 ? 1 : 0; miss += s.rollBuffDamage(u, false, other); }
  check(hit === 40 && miss === 0, 'the rolled damage is on the marked foe only');
  const atk = u.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && (a._range || 5) > 10) || u.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  check(s.expected(u, atk, mt) > s.expected(u, atk, other) + 2, 'the AI\'s expected damage is higher on the marked foe (' + s.expected(u, atk, mt).toFixed(1) + ' against ' + s.expected(u, atk, other).toFixed(1) + ')');
  check(!s.usable(u, free) || !s.markLoose(u, hm), 'while its creature lives the mark is not loose');
  // the marked creature drops: the mark is loose and moves for free
  u.slots = u.slots.map(() => 0); s.kill(mt, u, 'test');
  check(s.markLoose(u, hm) && s.usable(u, hm) && !s.alreadyHas(hm, u) && !s.stillRunning(u, hm), 'its creature dead, the mark is loose and the action is usable with no slots left');
  const ctx = s.v2Ctx(u, 30);
  check(s.v2SelfValue(u, hm, ctx) > 0, 'v2 values moving it (' + s.v2SelfValue(u, hm, ctx).toFixed(1) + ')');
  s.current = u; s.spend(u, hm); s.doAction(u, hm, { targets: [u] }); s.current = null;
  check(u.buffs.find(x => x.id === hm.id).mark === other.uid && u.slots.every(n => n === 0) && u.concentrating === hm.id, 'moved onto the other foe, no slot spent, still concentrating');
  check(!s.markLoose(u, hm) && s.v2SelfValue(u, hm, s.v2Ctx(u, 30)) === -Infinity, 'attached again: nothing more to do with it');
  // Hex on a Warlock reads the same way
  const w = R2.pc('Warlock'), hx = w.ext.spellbook.spells.find(a => /^Hex$/i.test(a.name));
  check(hx && hx.ext.mark, 'the Warlock\'s Hex carries ext.mark');
  // played fights end, and the Ranger marks in them
  let marks = 0, fights = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const r = Tac.runDay({ players: [R2.pc('Ranger'), R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Goblin Warrior'), R2.srd('Ogre')].map((m, i) => { m.count = i ? 1 : 3; return m; }) }] }, { seed: seed * 17, record: true });
    fights++; if (Array.isArray(r) && r[0] && r[0].rounds) marks += r[0].events.filter(e => /Hunter's Mark/.test(e.text) && e.kind === 'buff').length > 0 ? 1 : 0;
  }
  check(fights === 6 && marks >= 3, `the Ranger casts Hunter's Mark in ${marks} of 6 fights`);
}

section('Phase 8 Shield against Magic Missile (docs/ai-v2.md "Phase 8", 4)');
{
  const mm = u => u.actions.find(a => /^Magic Missile/.test(a.name));
  const board = hp => { const m = R2.srd('Mage'); m.hp = hp; const b = R2.board([[R2.pc('Wizard'), 3, 5]], [[m, 8, 5]]); b.u = b.p[0]; b.m = b.f[0]; b.sh = b.m.actions.find(x => /^Shield/.test(x.name)); return b; };
  const fire = b => { const s = b.s, u = b.u, a = mm(u); s.current = u; u.turnNo = 1; s.spend(u, a); s.doAction(u, a, { targets: [b.m] }); s.current = null; return s.events.filter(e => /Magic Missile.* dart/.test(e.text)); };
  let b = board(200);
  check(b.sh && b.sh.actionSlot === 4, 'the SRD Mage has Shield as a reaction');
  b.s.addBuff(b.m, b.m, b.sh, b.sh.buff);
  check(b.s.shieldUp(b.m) && b.s.expected(b.u, mm(b.u), b.m) === 0, 'with a Shield up, v2 sees no damage in Magic Missile');
  let d = fire(b);
  check(d.length === 3 && d.every(e => e.dmg === 0 && /stopped by Shield/.test(e.text)) && b.m.hp === 200, 'every dart is stopped by an active Shield: no damage');
  b = board(200); const was = b.s.expected(b.u, mm(b.u), b.m); b.m.reaction = false; const spent = b.s.expected(b.u, mm(b.u), b.m);
  check(spent > 8 && !b.s.shieldUp(b.m) && was < spent * 0.5, `an open-mode party prices the darts down against a ready Shield (${was.toFixed(1)}) and not once its reaction is gone (${spent.toFixed(1)})`);
  // a Mage that can answer: low on hit points, the darts would hurt: it casts Shield (once), and nothing lands
  let cast = 0, landed = 0, total = 0;
  for (let i = 0; i < 12; i++) {
    b = board(9); d = fire(b);
    total++; if (b.m.buffs.some(x => /^Shield/.test(x.name))) { cast++; if (d.some(e => e.dmg > 0)) landed++; if (b.m.reaction) landed += 100; }
  }
  check(cast === total && landed === 0, `a Mage with 9 hit points answers Magic Missile with Shield every time (${cast} of ${total}), and no dart lands`);
  // no reaction left: the darts land
  b = board(200); b.m.reaction = false; d = fire(b);
  check(d.length === 3 && d.every(e => e.dmg >= 2), 'with its reaction spent the target takes the darts');
  // a target with no Shield is unchanged
  const og = R2.srd('Ogre'); og.hp = 200; const c = R2.board([[R2.pc('Wizard'), 3, 5]], [[og, 8, 5]]); c.s.current = c.p[0]; c.p[0].turnNo = 1; c.s.spend(c.p[0], mm(c.p[0])); c.s.doAction(c.p[0], mm(c.p[0]), { targets: [c.f[0]] });
  check(c.f[0].hp < 200 && !c.s.events.some(e => /Shield/.test(e.text)), 'an Ogre takes the darts as ever');
}

section('Phase 8 Multiattack swaps, legendary moves, costed legendary actions (docs/ai-v2.md "Phase 8", 5)');
{
  const alt = (m, re) => m.actions.find(a => /^Multiattack/.test(a.name) && re.test(a.name) && a.ext.seq);
  const wight = R2.srd('Wight'), glad = R2.srd('Gladiator'), chim = R2.srd('Chimera'), wolf = R2.srd('Werewolf, Hybrid Form'), red = R2.srd('Adult Red Dragon');
  const aw = alt(wight, /Life Drain/), ag = alt(glad, /Shield Bash/), ac = alt(chim, /Fire Breath/), ar = alt(red, /Scorching Ray/), al = alt(wolf, /Bite/);
  check(aw && ag && ac && ar && al, 'the Wight, Gladiator, Chimera, Werewolf and Adult Red Dragon each get a routine with the swapped swing');
  check(ag.targets === 3 && ag.ext.seq.length === 3 && ag.ext.seq[2].act === 'Shield Bash' && ag.ext.swapAct[0] === 'Shield Bash', 'the Gladiator: three swings, the last Shield Bash');
  check(glad.actions.some(a => a.name === 'Shield Bash') && chim.actions.some(a => a.name === 'Fire Breath') && red.actions.some(a => a.name === 'Scorching Ray'), 'the swapped actions stay their own actions');
  // played: the Gladiator's third swing is a Shield Bash
  const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[glad, 4, 5]]); const g = b.f[0], f = b.p[0], s = b.s;
  const sw = g.actions.find(a => a.name === 'Multiattack (2 Spear, 1 Shield Bash)'); f.hp = f.maxHp = 500;
  check(s.usable(g, sw), 'with Shield Bash ready the swapped routine is usable');
  s.current = g; s.doAction(g, sw, { targets: [f] }); s.current = null;
  check(s.events.filter(e => /Spear/.test(e.text) && e.kind === 'attack').length === 2 && s.events.some(e => /swaps one attack/.test(e.text) && /Shield Bash/.test(e.text)), 'it throws two spears and bashes once');
  // Chimera: no breath, no routine
  const c = R2.board([[R2.pc('Fighter'), 3, 5]], [[chim, 4, 5]]); const ch = c.f[0], cr = ch.actions.find(a => /Fire Breath\)/.test(a.name));
  const br = ch.actions.find(a => a.name === 'Fire Breath'); c.s.spend(ch, br); br && ch.recharge.set(br.id, false);
  check(cr && !c.s.usable(ch, cr), 'with Fire Breath spent the swapped routine is not usable');
  // legendary move
  const pounce = red.actions.find(a => a.name === 'Pounce');
  check(pounce && pounce.ext.legMove === 20, 'Pounce moves up to half its Speed first (' + (pounce && pounce.ext.legMove) + ' ft)');
  const d = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.srd('Adult Red Dragon'), 10, 5]]); const dr = d.f[0];
  const was = d.s.dist(dr, d.p[0]); d.s.legendary(d.p[0]);
  check(true, 'legendary() runs with a move action present (' + was + ' ft apart)');
  // costed legendary action: at will on the War Table
  const costly = Parser.parse('Boss\nLarge dragon, neutral\nArmor Class 18\nHit Points 200 (16d12 + 96)\nSpeed 40 ft.\nSTR 20 (+5) DEX 10 (+0) CON 20 (+5) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 10 (5,900 XP)\nActions\nBite. Melee Attack Roll: +9, reach 10 ft. Hit: 17 (2d10 + 6) Piercing damage.\nLegendary Actions\nLegendary Action Uses: 3. Immediately after another creature\'s turn, the dragon can expend a use to take one of the following actions.\nWing Attack (Costs 2 Actions). Melee Attack Roll: +9, reach 10 ft. Hit: 15 (2d8 + 6) Slashing damage.').monsters[0];
  const wa = costly.actions.find(a => /Wing Attack/.test(a.name));
  check(wa && wa.freq.reset === 'recharge' && wa.ext.costStandIn && wa.ext.legendaryCost === 2, 'the export keeps the recharge stand-in and flags it');
  const u = Tac.expandTeam([R2.ready(R2.cp(costly), 'B')], 'foes', false)[0];
  check(u.actions.find(a => /Wing Attack/.test(a.name)).freq === 'at will', 'on the War Table it is at will (the cost is the price)');
}

section('Phase 8 sheet features: Cunning Strike, Frenzy, Fey Touched, Magic Initiate (docs/ai-v2.md "Phase 8", 6)');
{
  const SRs = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); for (const f of ['js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f }); return c.SheetReader; })();
  const rd = n => SRs.read(fs.readFileSync(path.join(__dirname, 'sheets', n), 'utf8')).player;
  const tac = rd('tacitus-roll20.txt'), hro = rd('barbarian11.txt'), nik = rd('niko-roll20.txt'), eld = rd('eldar-yollavien.txt');
  const trip = tac.actions.find(a => /^Cunning Strike: Trip/.test(a.name)), poi = tac.actions.find(a => /^Cunning Strike: Poison/.test(a.name));
  check(trip && trip.ext.sneakLess === 1 && trip.ext.prone && trip.riderEffect.dc >= 12 && trip.ext.riderSave === 'dex' && poi && poi.riderEffect.buff.condition === 'Poisoned' && poi.ext.riderSave === 'con', 'Tacitus gets Cunning Strike Trip (Dex, Prone) and Poison (Con, Poisoned), each a die of Sneak Attack down');
  check(hro.ext.frenzy === true, 'the Berserker sheet reads Frenzy');
  check(nik.actions.length && eld.ext.spellbook.spells.some(s => /Misty Step/.test(s.name)), 'Fey Touched and Magic Initiate sheets keep their spells');
  // engine: a Cunning Strike hit rolls one die fewer; Frenzy adds d6s on the first rage hit only
  const b = R2.board([[tac, 5, 5]], [[Object.assign(R2.srd('Ogre'), { hp: 900 }), 6, 5], [R2.srd('Goblin Warrior'), 6, 6]]), s = b.s, u = b.p[0], o = b.f[0];
  const cs = u.actions.find(a => /^Cunning Strike: Trip/.test(a.name)), full = u.actions.find(a => a.type === 'atk' && a.ext.sneak && !a.ext.sneakLess && cs.name.indexOf('(' + a.name) >= 0);
  const e0 = s.expected(u, full, o), e1 = s.expected(u, cs, o);
  check(e1 < e0, `Cunning Strike's raw damage is lower than the full Sneak Attack (${e1.toFixed(1)} < ${e0.toFixed(1)}); its rider is priced elsewhere`);
  const bar = R2.board([[R2.pc('Barbarian'), 5, 5]], [[Object.assign(R2.srd('Ogre'), { hp: 9000 }), 6, 5]]), bu = bar.p[0], bs = bar.s;
  bu.frenzy = true; const rage = bu.actions.find(a => /^Rage/.test(a.name)); bs.current = bu; bs.spend(bu, rage); bs.doAction(bu, rage, { targets: [bu] });
  const sw = bu.actions.find(a => a.type === 'atk' && a.actionSlot === 0); Object.assign(sw, { targets: 1, toHit: 40 });
  bs.attackOnce(bu, sw, bar.f[0]); bs.attackOnce(bu, sw, bar.f[0]);
  const fz = bs.events.filter(e => /Frenzy/.test(e.text));
  check(fz.length === 1, 'Frenzy adds its dice to the first hit of the turn only (' + fz.length + ')');
}

section('Phase 8 spell batch: Spiritual Weapon, Hunger of Hadar (docs/ai-v2.md "Phase 8", 7)');
{
  const cf = R2.srd('Cultist Fanatic');
  const sw = cf.actions.concat(cf.ext.spellbook ? cf.ext.spellbook.spells : []).find(a => /^Spiritual Weapon/.test(a.name));
  check(sw && sw.actionSlot === 1 && sw.type === 'atk' && /\+ \d+$/.test(sw.dpr) && sw.ext.damageType === 'force' && sw.ext.sustain, 'the SRD Cultist Fanatic now has Spiritual Weapon as a bonus-action force attack with its modifier (' + (sw && sw.dpr) + ')');
  const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[cf, 12, 5]]); const f = b.f[0], s = b.s;
  const w = f.actions.find(a => /^Spiritual Weapon/.test(a.name));
  check(w && s.usable(f, w), 'the Fanatic can cast it');
  const hh = Parser.parse('Tester\nMedium humanoid, neutral\nArmor Class 12\nHit Points 40 (9d8)\nSpeed 30 ft.\nSTR 9 (-1) DEX 14 (+2) CON 11 (+0) INT 17 (+3) WIS 12 (+1) CHA 11 (+0)\nChallenge 6 (2,300 XP)\nTraits\nSpellcasting. The tester is a 9th-level spellcaster (spell save DC 14, +6 to hit with spell attacks). It has the following wizard spells prepared:\n3rd level (3 slots): hunger of hadar\nActions\nDagger. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 4 (1d4 + 2) piercing damage.').monsters[0];
  const h = (hh.ext.spellbook ? hh.ext.spellbook.spells : hh.actions).find(a => /^Hunger of Hadar/i.test(a.name));
  check(h && h.ext.zone && h.ext.zone.dmg && h.ext.area && h.ext.area.size === 20 && h.ext.damageType === 'cold', 'Hunger of Hadar reads as a 20-ft cold damage zone');
}

// Phase 9: a sheet reader of its own, and a typed sheet maker (name, class line, scores, attacks, "Label: a, b" feature lines)
const P9 = (() => {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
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

section('Phase 9 feature catalog: names from every sheet line, counted and not-modelled features (docs/ai-v2.md "Phase 9")');
{
  const c = P9.sheet('Fighter', ['Feats: Tough, Alert, Mage Slayer', 'Fighting Style: Defense']);
  check(P9.feat(c, /^Tough$/).how === 'counted' && P9.feat(c, /^Alert$/).how === 'counted' && P9.feat(c, /Defense/).how === 'counted', 'Tough, Alert and Defense are read as in the sheet\'s numbers');
  check(P9.feat(c, /^Mage Slayer$/).how === 'not modelled' && /Mage Slayer \(/.test(c._notes.join('|')), 'Mage Slayer is read and listed as not modelled, with the reason');
  check(c.AC === 16 && c.hp === 44, 'counted features change no number');
  const d = P9.sheet('Fighter', ['Features: Fighting Style (Archery), Second Wind, Mountain Born (Goliath)']);
  check(P9.feat(d, /Archery/).how === 'counted' && P9.feat(d, /Second Wind/).how === 'modelled' && d.ext.resist.indexOf('cold') >= 0, '"Fighting Style (Archery)", a class feature already read (Second Wind), Mountain Born (cold resistance) on a Features line');
  const n = P9.SR.read('Tester\nLevel 3 Human Rogue\nArmor Class 14 Hit Points 20 Speed 30 ft.\nSTR 10 (+0) DEX 16 (+3) CON 12 (+1) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nAttacks\nShortsword | +5 | 1d6+3 piercing').player;
  check(!n.ext.features, 'a sheet that names no feature gets no feature list');
}

section('Phase 9 fighting styles: Great Weapon Fighting, the off-hand attack, Protection, Interception, Blind Fighting');
{
  const E = Tac;
  check(Math.abs(E.avgDiceFx('2d6', { floor: 3 }) - 8) < 0.01 && Math.abs(E.avgDiceFx('2d6', { reroll: 2 }) - 8.333) < 0.01 && Math.abs(E.avgDiceFx('1d12 + 3', { floor: 3 }) - 9.75) < 0.01 && E.avgDiceFx('1d8') === 4.5,
    'Great Weapon Fighting averages: 2d6 8 (2024 floor), 8.33 (2014 reroll), 1d12 + 3 9.75, none = plain');
  { const R = E.makeRng(7); let lo = 99; for (let i = 0; i < 300; i++) lo = Math.min(lo, E.rollDiceFx('2d6', R, false, { floor: 3 })); check(lo === 6, '2024 Great Weapon Fighting: 2d6 never rolls under 6 (' + lo + ')'); }
  const gw = P9.sheet('Fighter', ['Fighting Style: Great Weapon Fighting'], { attacks: ['Greatsword | +6 | 2d6+3 slashing', 'Longbow | +5 | 1d8+2 piercing'] });
  const gs = P9.act(gw, /^Greatsword/), lb = P9.act(gw, /^Longbow/);
  check(gs.ext.dieFx && gs.ext.dieFx.floor === 3 && !lb.ext.dieFx, 'the style goes on the two-handed melee weapon, not the bow');
  const v14 = P9.SR.read('Tester\nLevel 5 Human Fighter\nArmor Class 16 Hit Points 44 Speed 30 ft.\nSTR 16 (+3) DEX 14 (+2) CON 14 (+2) INT 10 (+0) WIS 12 (+1) CHA 14 (+2)\nAttacks\nGreataxe | +6 | 1d12+3 slashing', {}).player;
  check(!P9.act(v14, /^Greataxe/).ext.dieFx, 'no style named, no die change');
  const dw = P9.sheet('Rogue', [], { attacks: ['Shortsword | +5 | 1d6+3 piercing', 'Dagger | +5 | 1d4+3 piercing'] }), oh = P9.act(dw, /off-hand/);
  check(oh && oh.actionSlot === 1 && oh.ext.afterAttack && oh.ext.wtDpr === '1d4' && /^1d4 \+ \dd6$/.test(oh.dpr), 'two Light weapons: an off-hand bonus attack with its dice only (and Sneak Attack): ' + (oh && oh.dpr));
  const tw = P9.sheet('Fighter', ['Fighting Style: Two-Weapon Fighting'], { attacks: ['Scimitar | +5 | 1d6+3 slashing', 'Shortsword | +5 | 1d6+3 piercing'] });
  check(P9.act(tw, /off-hand/).dpr === '1d6 + 3', 'Two-Weapon Fighting adds the modifier to the off-hand attack');
  const big = P9.sheet('Fighter', [], { attacks: ['Greatsword | +6 | 2d6+3 slashing', 'Dagger | +5 | 1d4+2 piercing', 'Handaxe | +5 | 1d6+2 slashing'] });
  check(!P9.act(big, /off-hand/), 'no off-hand attack when the main attack is a two-handed weapon');
  // the off-hand attack waits for the Attack action
  const b = R2.board([[R2.cp(dw), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), s = b.s, r = b.p[0], o = b.f[0];
  s.current = r; s.turnSeq = 3;
  const offA = r.actions.find(a => a.ext && a.ext.afterAttack);
  const pick = phase => { const x = s.v2Bonus(r, phase, phase === 'post' ? null : undefined); return x && x.a === offA; };
  check(!pick('pre') && !pick('post'), 'before any Attack action, no off-hand attack is offered');
  s.doAction(r, r.actions.find(a => a.actionSlot === 0 && a.type === 'atk' && !(a.ext && a.ext.wtOnly)), { targets: [o] });
  check(r.atkSeq === 3 && pick('post'), 'after the Attack action, the off-hand attack is the bonus option');
  // Protection and Interception in the vocabulary
  const pr = P9.sheet('Fighter', ['Fighting Style: Protection', 'Fighting Style: Interception']);
  check(!Tac.validateTraits(pr.ext, pr.actions).length, 'Protection and Interception traits validate: ' + Tac.validateTraits(pr.ext, pr.actions).join('; '));
  const b2 = R2.board([[R2.cp(pr), 5, 5], [R2.pc('Wizard'), 5, 6]], [[R2.srd('Ogre'), 6, 6]]), s2 = b2.s; s2.tNearSetup();
  const [g, wz] = b2.p, og = b2.f[0], club = og.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && (a._range || 5) <= 10);
  const ar = s2.attackRoll(og, wz, club, {});
  check(ar.dis && !g.reaction, 'Protection: an attack on the ally beside it has Disadvantage and takes its reaction');
  g.reaction = true; s2.tNear = null; s2.tNearSetup();
  s2.tNear.nearAttack = null;
  const was = wz.hp; s2.damage(og, wz, 20, { attack: true, roll: true, a: club });
  check(wz.hp > was - 20 && !g.reaction, `Interception: the ally takes 1d10 + 3 less (${was - wz.hp} of 20)`);
  const bf = P9.sheet('Fighter', ['Fighting Style: Blind Fighting']);
  check(bf.ext.blindsight === true, 'Blind Fighting: blindsight');
}

section('Phase 9 feats: Great Weapon Master, Sharpshooter, Crossbow Expert, Polearm Master, Sentinel, Heavy Armor Master, species traits');
{
  const facts = (feats, atk, cls) => P9.SR.read(JSON.stringify({ name: 'Tester', classes: [{ name: cls || 'fighter', level: 5 }], scores: [16, 14, 14, 10, 12, 10], hp: 44, ac: 16,
    attacks: atk || [{ name: 'Greatsword', toHit: 6, dmg: '2d6 + 3', type: 'slashing', range: 5 }], features: feats }), { id: 'facts' }).player;
  const g24 = facts(['Great Weapon Master']), gs = P9.act(g24, /^Greatsword/);
  check(gs.dpr === '2d6 + 3 + 3' && g24.ext.hew === true && !P9.act(g24, /−5\/\+10/), '2024 Great Weapon Master: + PB on the Heavy weapon, Hew, no power attack (' + gs.dpr + ')');
  const g14 = facts(['Great Weapon Master: Before you make a melee attack with a heavy weapon, you can choose to take a -5 penalty to the attack roll. If the attack hits, you add +10 to the attack\'s damage.']);
  const pa = P9.act(g14, /Great Weapon Master, −5\/\+10/);
  check(pa && pa.toHit === 1 && pa.dpr === '2d6 + 3 + 10' && pa.ext.wtOnly && P9.act(g14, /^Greatsword.*Extra Attack/).dpr === '2d6 + 3', '2014 Great Weapon Master (from its text): a −5/+10 variant beside the plain swing');
  // v2 takes the variant against a low AC and the plain swing against a high one (expected value with the AC it knows)
  const pick = ac => { const m = R2.srd('Ogre'); m.AC = ac; const b = R2.board([[R2.cp(g14), 5, 5]], [[m, 6, 5]]); const u = b.p[0], t = b.f[0];
    const plain = u.actions.find(a => /^Greatsword.*Extra Attack/.test(a.name)), pw = u.actions.find(a => /−5\/\+10/.test(a.name)); return b.s.expected(u, pw, t) > b.s.expected(u, plain, t); };
  check(pick(9) && !pick(20), 'the power attack is worth more against AC 9 and less against AC 20');
  // Hew: a kill with the free bonus action, one more attack
  {
    const m1 = R2.srd('Goblin Warrior'), m2 = R2.srd('Goblin Warrior');
    const b = R2.board([[R2.cp(g24), 5, 5]], [[m1, 6, 5], [m2, 6, 6]]), s = b.s, u = b.p[0], [t1, t2] = b.f;
    t1.hp = 1; s.current = u; s.turnSeq = 4; u.freeBonusSeq = 4;
    const sw = Object.assign({}, u.actions.find(a => /^Greatsword/.test(a.name)), { toHit: 40, targets: 1 });
    s.events = []; s.attackOnce(u, sw, t1, {});
    check(t1.hp <= 0 && s.events.some(e => /hews on/.test(e.text)) && s.events.some(e => /\(Hew\)/.test(e.text) && e.target === t2.uid) && u.freeBonusSeq === 0, 'Hew: a kill, then one more attack at the next goblin with the bonus action');
    t2.hp = 1; s.turnSeq = 5; s.events = []; s.attackOnce(u, sw, t2, {});
    check(!s.events.some(e => /hews on/.test(e.text)), 'no Hew when the bonus action is not free');
  }
  const ss = facts(['Sharpshooter'], [{ name: 'Longbow', toHit: 7, dmg: '1d8 + 4', type: 'piercing', range: 150 }]);
  check(ss.ext.closeShot && ss.ext.traits.some(t => t.when === 'beforeAction' && t.do[0].ignoreCover) && !Tac.validateTraits(ss.ext, ss.actions).length, '2024 Sharpshooter: ignores cover, no Disadvantage in melee range');
  const ss14 = facts(['Sharpshooter: ... you can choose to take a -5 penalty to the attack roll. If the attack hits, you add +10 to the attack\'s damage.'], [{ name: 'Longbow', toHit: 7, dmg: '1d8 + 4', type: 'piercing', range: 150 }]);
  check(P9.act(ss14, /Sharpshooter, −5/) && !ss14.ext.closeShot, '2014 Sharpshooter: the −5/+10 variant, no close-shot rule');
  const ce = facts(['Crossbow Expert'], [{ name: 'Rapier', toHit: 6, dmg: '1d8 + 3', type: 'piercing', range: 5 }, { name: 'Hand Crossbow', toHit: 6, dmg: '1d6 + 3', type: 'piercing', range: 30 }]);
  check(ce.ext.closeShot && P9.act(ce, /Crossbow Expert/) && P9.act(ce, /Crossbow Expert/).ext.afterAttack, 'Crossbow Expert: close shots, and the hand crossbow as a bonus attack after the Attack action');
  const pm = facts(['Polearm Master'], [{ name: 'Glaive', toHit: 6, dmg: '1d10 + 3', type: 'slashing', range: 10 }]);
  const butt = P9.act(pm, /butt/), rs = P9.act(pm, /Reactive Strike/);
  check(butt && butt.dpr === '1d4 + 3' && butt.ext.afterAttack && butt.ext.range === 10 && rs && rs.actionSlot === 4 && rs.ext.brace, 'Polearm Master: the 1d4 butt-end bonus attack and Reactive Strike (a reaction when a foe enters its reach)');
  { // Reactive Strike plays: an ogre walking into the glaive's reach draws the reaction attack
    const b = R2.board([[R2.cp(pm), 5, 5]], [[R2.srd('Ogre'), 9, 5]]), s = b.s, u = b.p[0], o = b.f[0];
    s.events = []; s.current = o; s.moveAlong(o, [{ x: 8, y: 5 }, { x: 7, y: 5 }]);
    check(s.events.some(e => e.kind === 'react' && /braces/.test(e.text) && e.uid === u.uid) && !u.reaction, 'Reactive Strike: a foe coming into reach takes the swing');
  }
  { // Sentinel
    const sn = facts(['Sentinel']);
    const b = R2.board([[R2.cp(sn), 5, 5], [R2.pc('Wizard'), 5, 7]], [[R2.srd('Goblin Warrior'), 6, 5]]), s = b.s, [u, wz] = b.p, gb = b.f[0];
    s.tNearSetup(); u.actions.forEach(a => { if (a.type === 'atk') a.toHit = 40; });
    s.events = []; s.current = gb; gb.disengaged = true; s.moveAlong(gb, [{ x: 7, y: 5 }, { x: 8, y: 5 }]);
    check(s.events.some(e => e.kind === 'oa' && e.uid === u.uid) && (gb.hp <= 0 || (gb.x === 6 && s.events.some(e => /Sentinel/.test(e.text)))), 'Sentinel: Disengage does not stop its opportunity attack, and a hit stops the mover');
    const b2 = R2.board([[R2.cp(sn), 5, 5], [R2.pc('Wizard'), 6, 6]], [[R2.srd('Ogre'), 6, 4]]), s2 = b2.s, [u2, w2] = b2.p, og = b2.f[0];
    s2.tNearSetup(); s2.events = [];
    const club = Object.assign({}, og.actions.find(a => a.type === 'atk' && a.actionSlot === 0), { toHit: 40, targets: 1 });
    s2.current = og; s2.attackOnce(og, club, w2, {});
    check(s2.events.some(e => e.kind === 'oa' && e.uid === u2.uid && /Sentinel/.test(e.text)) && !u2.reaction, 'Sentinel: a foe beside it that hits an ally draws its reaction attack');
  }
  const ham = facts(['Heavy Armor Master']);
  { const b = R2.board([[R2.cp(ham), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), s = b.s, u = b.p[0], o = b.f[0]; const club = o.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
    const was = u.hp; s.damage(o, u, 10, { attack: true, roll: true, a: club, type: 'bludgeoning' }); check(was - u.hp === 7, `Heavy Armor Master: a bludgeoning hit for 10 takes 7 (${was - u.hp})`); }
  const sp = facts(['Fey Ancestry', 'Fury of the Small', 'Dwarven Resilience'], null, 'rogue');
  check(sp.ext.saveAdvVs.indexOf('charmed') >= 0 && sp.ext.saveAdvVs.indexOf('poisoned') >= 0 && sp.ext.resist.indexOf('poison') >= 0 && sp.ext.resources['Fury of the Small'].uses === 3 && !Tac.validateTraits(sp.ext, sp.actions).length,
    'species: Fey Ancestry (Charmed), Dwarven Resilience (Poisoned, poison resistance), Fury of the Small (PB a day, + PB once a turn)');
}

section('Phase 9 Paladin and Barbarian: Aura of Protection, Aura of Courage, Radiant Strikes, Divine Strike, Spirit Shield, Ancestral Protectors');
{
  const pal = lvl => P9.sheet('Paladin', [], { level: lvl, scores: 'STR 16 (+3)  DEX 10 (+0)  CON 14 (+2)  INT 8 (-1)  WIS 10 (+0)  CHA 16 (+3)' });
  const p5 = pal(5), p11 = pal(11);
  check(!(p5.ext.traits || []).some(t => /Aura/.test(t.name)) && p11.ext.traits.some(t => t.name === 'Aura of Protection' && t.do[0].bonus === 3 && t.if[0].within === 10) && p11.ext.auraImmune && p11.ext.traits.some(t => t.name === 'Radiant Strikes'),
    'a level 11 Paladin with no feature list: Aura of Protection (+3, 10 ft), Aura of Courage, Radiant Strikes; none at level 5');
  check(!Tac.validateTraits(p11.ext, p11.actions).length, 'the Paladin traits validate: ' + Tac.validateTraits(p11.ext, p11.actions).join('; '));
  { // the aura in play: an ally beside it saves at +3; Frightened does not hold within 10 ft
    const b = R2.board([[R2.cp(p11), 5, 5], [R2.pc('Wizard'), 6, 5]], [[R2.srd('Ogre'), 12, 5]]), s = b.s, [pp, wz] = b.p, og = b.f[0];
    s.tNearSetup();
    const sums = () => { let t = 0; for (let i = 0; i < 400; i++) t += s.saveRoll(wz, 15, og, 'wis').total; return t / 400; };
    const near = sums(); wz.x = 20; wz.y = 10; s.boardChanged(); const far = sums();
    check(near - far > 2.4 && near - far < 3.6, `Aura of Protection: +3 on the ally's saves within 10 ft (${(near - far).toFixed(2)})`);
    wz.x = 6; wz.y = 5; s.boardChanged();
    s.addBuff(wz, og, { id: 'fear', name: 'Frightful' }, { duration: '1 round', condition: 'Frightened' });
    check(!s.conds(wz).has('Frightened') && !s.fearOf(wz), 'Aura of Courage: Frightened has no effect on an ally within 10 ft');
    wz.x = 20; wz.y = 10; s.boardChanged();
    check(s.conds(wz).has('Frightened'), '… and takes hold again out of the aura');
  }
  const cl = P9.sheet('Cleric', ['Features: Divine Strike'], { level: 8 });
  check(cl.ext.traits.some(t => t.name === 'Divine Strike' && t.once === 'turn' && t.do[0].extraDamage.dice === '1d8'), 'Cleric 8 Divine Strike: once a turn 1d8 on a weapon hit');
  const bb = P9.sheet('Barbarian', ['Features: Rage, Ancestral Protectors, Spirit Shield'], { level: 6 });
  check(bb.ext.protectors && bb.ext.traits.some(t => t.name === 'Spirit Shield' && t.do[0].reduce === '2d6' && t.if.some(c => c.buffOn === 'Rage')), 'Ancestral Guardian 6: Ancestral Protectors and Spirit Shield (2d6, while raging)');
  {
    const b = R2.board([[R2.cp(bb), 5, 5], [R2.pc('Wizard'), 6, 6]], [[R2.srd('Ogre'), 6, 4]]), s = b.s, [br, wz] = b.p, og = b.f[0];
    s.tNearSetup();
    const club = Object.assign({}, og.actions.find(a => a.type === 'atk' && a.actionSlot === 0), { targets: 1 });
    let was = wz.hp; s.damage(og, wz, 12, { attack: true, roll: true, a: club });
    check(was - wz.hp === 12 && br.reaction, 'Spirit Shield: nothing while not raging');
    const rage = br.actions.find(a => /^Rage/.test(a.name)); s.addBuff(br, br, rage, rage.buff);
    wz.hp = wz.maxHp; was = wz.hp; s.damage(og, wz, 12, { attack: true, roll: true, a: club });
    check(was - wz.hp < 12 && !br.reaction, `Spirit Shield: raging, it cuts the ally's damage with its reaction (${was - wz.hp} of 12)`);
    br.reaction = true; s.current = br; s.turnSeq = 9; br.turnNo = 2;
    const sw = Object.assign({}, br.actions.find(a => a.actionSlot === 0 && a.type === 'atk'), { toHit: 40, targets: 1 });
    s.attackOnce(br, sw, og, {});
    check(og.protBy && og.protBy.uid === br.uid, 'Ancestral Protectors: its first raging hit marks the ogre');
    let dis = 0; for (let i = 0; i < 50; i++) if (s.attackRoll(og, wz, club, { noReact: true }).dis) dis++;
    let disB = 0; for (let i = 0; i < 50; i++) if (s.attackRoll(og, br, club, { noReact: true }).dis) disB++;
    br.reaction = false; wz.hp = wz.maxHp; was = wz.hp; s.damage(og, wz, 12, { attack: true, roll: true, a: club });     // (no Spirit Shield this time)
    check(dis === 50 && disB === 0 && was - wz.hp === 6, `… the ogre has Disadvantage on the wizard, not the barbarian, and the wizard takes half (${was - wz.hp})`);
    br.turnNo = 3;
    check(!s.protBy(og), '… until the barbarian\'s next turn');
  }
}

section('Phase 9 Battle Master maneuvers and Turn Undead');
{
  const bm = P9.sheet('Fighter (Battle Master)', ['Maneuvers: Trip Attack, Riposte, Precision Attack, Pushing Attack'], { level: 7 });
  const trip = P9.act(bm, /^Trip Attack/), push = P9.act(bm, /^Pushing Attack/), rip = P9.act(bm, /^Riposte/);
  check(bm.ext.resources['Superiority Dice'].uses === 5 && bm.ext.resources['Superiority Dice'].reset === 'sr', 'Battle Master 7: five superiority dice, back on a short rest');
  check(trip && trip.ext.maneuver.die === 'd8' && trip.riderEffect.dc === 14 && trip.ext.riderSave === 'str' && trip.ext.prone && trip.targets === 2 && push && push.ext.onHit.push === 15 && rip && rip.actionSlot === 4 && rip.ext.riposte.bonus === '1d8' && rip.ext.resource === 'Superiority Dice',
    'Trip and Pushing are variants of the Extra Attack routine (DC 8 + PB + Str), Riposte a reaction paying a die');
  check(P9.feat(bm, /Precision Attack/).how === 'not modelled' && P9.feat(bm, /^Trip Attack/).how === 'modelled', 'Precision Attack is listed as not modelled');
  check(!Tac.validateTraits(bm.ext, bm.actions).length, 'the maneuvers\' preconditions validate');
  { // one die, on the first hit only; none left: not usable
    const b = R2.board([[R2.cp(bm), 5, 5]], [[R2.srd('Ogre'), 6, 5]]), s = b.s, u = b.p[0], o = b.f[0];
    const tr = Object.assign({}, u.actions.find(a => /^Trip Attack/.test(a.name)), { toHit: 40 });
    s.current = u; s.events = []; s.resolveAttackAction(u, tr, [o], {});
    check(u.uses.get('res:Superiority Dice') === 4 && s.events.filter(e => /\+ Trip Attack/.test(e.text)).length === 1, 'Trip Attack: both swings hit, one die spent, on the first');
    u.uses.set('res:Superiority Dice', 0);
    check(!s.usable(u, u.actions.find(a => /^Trip Attack/.test(a.name))), 'no die left: the maneuver variants are not usable');
  }
  const typed = P9.SR.read(fs.readFileSync(path.join(__dirname, 'sheets', 'typed.txt'), 'utf8')).player;
  check(typed.ext.resources && typed.ext.resources['Superiority Dice'] && /names no maneuver/.test(typed._notes.join('|')), 'a Battle Master sheet that names no maneuver: the dice, and a note');
  const cl = P9.sheet('Cleric', [], { level: 5 }), tu = P9.act(cl, /^Turn Undead/);
  check(tu && tu.type === 'debuff' && tu.ext.targetTypes[0] === 'undead' && tu.ext.endsOnDamage && tu.freq.uses === 2, 'a level 5 Cleric with no feature list: Turn Undead, undead only, ends on damage');
  {
    const b = R2.board([[R2.cp(cl), 5, 5]], [[R2.srd('Zombie'), 7, 5], [R2.srd('Ogre'), 7, 6]]), s = b.s, u = b.p[0], [z, og] = b.f;
    const t = u.actions.find(a => /^Turn Undead/.test(a.name));
    check(s.v2Value(u, t, og, s.v2Ctx(u, 0)).val === 0 && s.v2Value(u, t, z, s.v2Ctx(u, 0)).val > 0, 'v2 prices Turn Undead on the zombie only');
    t.saveDC = 99; s.doAction(u, t, { targets: [z, og] });
    check(s.incap(z) && !s.incap(og), 'Turn Undead: the zombie is turned, the ogre untouched');
  }
}

section('Phase 9 Quickened Spell');
{
  const sc = P9.sheet('Sorcerer', ['Spells: Fire Bolt, Ray of Frost, Magic Missile, Scorching Ray, Fireball, Hold Person, Shield', 'Metamagic: Quickened Spell, Twinned Spell'],
    { scores: 'STR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 18 (+4)', attacks: ['Dagger | +5 | 1d4+2 piercing'] });
  const sp = sc.ext.spellbook.spells, q = sp.filter(s => /^Quickened /.test(s.name)).map(s => s.name);
  check(sc.ext.resources['Sorcery Points'].uses === 5 && q.join(',') === 'Quickened Fire Bolt,Quickened Fireball,Quickened Scorching Ray' && sp.filter(s => /^Quickened/.test(s.name)).every(s => s.actionSlot === 1 && s.ext.resourceCost === 2),
    'Quickened Spell: bonus-action copies of the best damage cantrip and the two highest action spells, 2 Sorcery Points each: ' + q.join(', '));
  check(P9.feat(sc, /Twinned/).how === 'not modelled', 'Twinned Spell is listed as not modelled');
  const b = R2.board([[R2.cp(sc), 5, 5]], [[R2.srd('Ogre'), 12, 5]]), s = b.s, u = b.p[0];
  s.current = u; u.turnNo = 1; s.turnSeq = 2;
  const qf = u.actions.find(a => a.name === 'Quickened Fireball'), fb = u.actions.find(a => a.name === 'Fireball');
  check(s.usable(u, qf), 'Quickened Fireball is usable with 5 Sorcery Points and a slot');
  s.spend(u, qf);
  check(u.uses.get('res:Sorcery Points') === 3 && !s.usable(u, fb), 'casting it takes 2 points and a slot, and no other slotted spell this turn');
  u.uses.set('res:Sorcery Points', 1); u.turnNo = 2;
  check(!s.usable(u, u.actions.find(a => a.name === 'Quickened Fire Bolt')), 'one point left: no Quickened Spell');
}

section('Phase 9 held-out sheets: every PHB class at levels 5 and 10 reads, validates and fights; Evasion, Divine Fury, Mobile, Aura of Devotion, Luck');
{
  const dir = path.join(__dirname, 'sheets', 'heldout'), files = fs.readdirSync(dir).filter(f => /\.txt$/.test(f));
  check(files.length === 24, '24 held-out sheets (12 classes × levels 5 and 10): ' + files.length);
  const bad = [], noLedger = [], pcs = {};
  for (const f of files) {
    let c; try { c = P9.SR.read(fs.readFileSync(path.join(dir, f), 'utf8'), { id: 'h-' + f }).player; } catch (e) { bad.push(f + ': ' + e.message); continue; }
    const v = Tac.validateTraits(c.ext, c.actions);
    if (v.length) bad.push(f + ': ' + v.join('; '));
    if (!(c.ext.features || []).length) noLedger.push(f);
    pcs[f] = c;
  }
  check(!bad.length && !noLedger.length, 'they read, their traits validate, each has a feature ledger: ' + bad.concat(noLedger).join(' | '));
  const day = Tac.runDay({ players: ['fighter-10.txt', 'paladin-10.txt', 'rogue-10.txt', 'cleric-10.txt', 'sorcerer-10.txt', 'barbarian-10.txt'].map(f => R2.cp(pcs[f])),
    encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre'), R2.srd('Zombie'), R2.srd('Zombie')] }, { monsters: [R2.srd('Mage'), R2.srd('Bandit Captain'), R2.srd('Bandit'), R2.srd('Bandit')] }] }, { seed: 77, record: true });
  const evs = [].concat(...day.map(r => r.events)), bodyBad = evs.filter(e => /undefined|NaN/.test(e.text));
  check(day.length === 2 && day.every(r => r.rounds > 0) && !bodyBad.length, 'a day with six held-out level 10 sheets plays to the end, no undefined or NaN in the log' + (bodyBad[0] ? ': ' + bodyBad[0].text : ''));
  const rg = pcs['rogue-10.txt'], mk = pcs['monk-05.txt'], dv = pcs['paladin-10.txt'];
  check(rg.ext.evasion && !mk.ext.evasion && dv.ext.auraImmune.conds.join() === 'Frightened,Charmed' && pcs['barbarian-05.txt'].ext.traits.some(t => t.name === 'Divine Fury') && pcs['monk-10.txt'].ext.meleeHitNoOA === true && pcs['rogue-05.txt'].ext.traits.some(t => t.name === 'Luck'),
    'Evasion at Rogue 10 (not Monk 5), Aura of Courage and Devotion, Divine Fury, Mobile (no opportunity attack from what it hit), Halfling Luck');
  { // Evasion: a Fireball the rogue saves takes nothing
    const b = R2.board([[R2.cp(rg), 5, 5]], [[R2.srd('Mage'), 12, 5]]), s = b.s, u = b.p[0], m = b.f[0];
    const fb = { id: 'fb', name: 'Fireball', actionSlot: 0, type: 'atk', useSaves: true, halfOnSave: true, dpr: '8d6', toHit: 1, targets: 1, ext: { saveAbility: 'dex', damageType: 'fire' } };     // DC 1: it saves
    const was = u.hp; s.resolveAttackAction(m, fb, [u], {});
    check(u.hp === was, `Evasion: a saved Fireball does no damage (${was - u.hp})`);
  }
}

section('Witch Bolt (2024)');
witchBoltChecks();
function witchBoltChecks() {
  const old = { range: 60, damageType: 'lightning', wtDpr: '2d12', onHit: { dot: { dice: '1d12', upcast: '1d12' } } };
  const now = () => ({ range: 60, wtDpr: '2d12', arc: '1d12', hold: 10 });
  const mk = ext => {
    const spell = { id: 'wb', name: 'Witch Bolt', level: 1, concentration: true, upcast: '1d12', actionSlot: 0, targets: 1, type: 'atk', dpr: '2d12', toHit: 30, target: 'enemy with most HP', ext };
    const c = (id, sb) => ({ id, name: id, mode: 'custom', count: 1, hp: 200, AC: 10, actions: [], ext: sb ? { spellbook: { slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], spells: [spell] } } : {} });
    const s = new Tac.Sim({ width: 30, height: 8, seed: 11, record: true });
    const u = Tac.expandTeam([c('caster', true)], 'party', true)[0], t = Tac.expandTeam([c('dummy')], 'foes', false)[0];
    s.units = [u, t]; s.byId = {}; s._last = {}; s.units.forEach(x => { s.byId[x.uid] = x; });
    s.round = 1; u.turnNo = 1; u.x = 1; u.y = 1; t.x = 5; t.y = 1; s.setTerrain({ cells: {} }); s.boardChanged();
    return { s, u, t, bolt: u.actions.find(a => a.id === 'sb:wb'), arc: u.actions.find(a => a.id === 'sb:wb~arc') };
  };
  const cast = (k, L) => { k.u.castAt = L || 0; k.s.spend(k.u, k.bolt); k.u.castAt = 0; k.s.doAction(k.u, k.bolt, { targets: [k.t] }); };
  const k = mk(now());
  check(k.arc && k.arc.actionSlot === 1 && !k.arc._spell && !k.s.usable(k.u, k.arc), 'the follow-up is a bonus action, not a spell, and is not there before the cast');
  cast(k, 2);
  const hit = 200 - k.t.hp;
  check(k.u.concentrating === 'sb:wb' && k.u.arc && k.u.arc.t === k.t.uid && !k.t.buffs.some(b => b.dot) && !k.s.usable(k.u, k.arc), 'casting forms the arc, leaves no free damage on the target, and gives no follow-up the same turn');
  check(hit >= 3 && hit <= 72, `upcast raises the first hit (${hit})`);
  k.s.endTurn(k.t); check(k.t.hp === 200 - hit, 'nothing happens on the target\'s turn');
  k.u.turnNo = 2; k.s.round = 2;
  check(k.s.usable(k.u, k.arc) && k.s.hitChance(k.u, k.t, k.arc) === 1 && k.s.expected(k.u, k.arc, k.t) === 6.5, 'next turn: usable, no roll, 1d12 expected (upcast does not raise it)');
  const before = k.t.hp; k.s.spend(k.u, k.arc); k.s.doAction(k.u, k.arc, { targets: [k.t] });
  check(before - k.t.hp >= 1 && before - k.t.hp <= 12 && k.u.concentrating === 'sb:wb' && k.u.slots[0] === 4 && k.u.slots[1] === 1, `the follow-up deals 1d12 (${before - k.t.hp}), spends no slot and keeps the arc`);
  k.s.doAction(k.u, { id: 'x', name: 'Poke', type: 'atk', actionSlot: 0, targets: 1, dpr: '1', toHit: 30, _range: 60, ext: {} }, { targets: [k.t] });
  check(k.u.concentrating === 'sb:wb', 'attacking does not end the 2024 spell');
  k.t.x = 13; k.s.boardChanged(); k.s.arcCheck(); check(k.u.concentrating === 'sb:wb', 'still held at 60 ft');
  k.t.x = 14; k.s.boardChanged(); k.s.endTurn(k.t);
  check(!k.u.concentrating && !k.u.arc && !k.s.usable(k.u, k.arc), 'ends once the target is beyond 60 ft');
  const w = mk(now()); cast(w);
  const cells = {}; for (let y = 0; y < 8; y++) cells['3,' + y] = { t: 'wall' };
  w.s.setTerrain({ cells }); w.s.boardChanged(); w.s.endTurn(w.t);
  check(!w.u.concentrating && !w.u.arc, 'ends behind total cover');
  const m = mk(now());
  m.bolt.toHit = -30; m.t.AC = 40; cast(m); m.u.turnNo = 2; m.s.round = 2;
  check(m.s.usable(m.u, m.arc), 'the follow-up is there even after a miss');
  const o = mk(old);
  check(o.arc && o.bolt.ext.arc === '1d12' && !(o.bolt.ext.onHit && o.bolt.ext.onHit.dot), 'a Witch Bolt saved with the old free tick reads as the new one');
  const v = mk(now()), ctx = { rounds: 4, focusDpr: 20 };
  v.s.v2Setup(v.u); v.s.v2Setup(v.t);
  const plain = v.s.v2ArcValue(v.u, v.bolt, v.t, ctx, 3, 200);
  check(v.s.v2ArcValue(v.u, v.bolt, v.t, ctx, 3, 4) < plain / 3, 'a target about to drop is worth little to keep a bolt on');
  cast(v);
  ctx.foes = [v.t];
  check(plain > 0 && v.s.v2Holding(v.u, ctx) >= plain && v.s.concValue(v.t, v.u) > 3, 'the AI prices the follow-ups: in the cast, in what holding it is worth, and in what breaking it is worth');
}

section('Phase 10 senses: ranges from the Senses line and from sheets (docs/ai-v2.md "Phase 10")');
{
  const ygd = R2.srd('Young Green Dragon'), lich = R2.srd('Lich'), gob = R2.srd('Goblin Warrior');
  check(ygd.ext.senses.dark === 120 && ygd.ext.senses.blind === 30 && ygd.ext.passive === 17 && lich.ext.senses.truth === 120 && gob.ext.senses.dark === 60,
    'the Senses line gives each sense its range and the passive Perception');
  const u = Tac.expandTeam([ygd], 'foes', false)[0], old = Tac.expandTeam([{ id: 'o', name: 'Old', mode: 'custom', count: 1, hp: 10, AC: 10, actions: [], ext: { blindsight: true } }], 'foes', false)[0];
  check(u.senses.dark === 120 && u.senses.blind === 30 && u.passive === 17 && old.senses.blind === 30 && old.senses.dark === 0, 'units carry them; an old blindsight flag without a range is 30 ft');
  const dv = P9.sheet('Fighter', ['Species Traits: Darkvision', 'Fighting Style: Blind Fighting']), sdv = P9.sheet('Warlock', ['Species Traits: Superior Darkvision', "Invocations: Devil's Sight"]);
  check(dv.ext.senses.dark === 60 && dv.ext.senses.blind === 10 && P9.feat(dv, /Darkvision/).how === 'modelled' && sdv.ext.senses.dark === 120 && sdv.ext.senses.devil === 120,
    "sheets: Darkvision 60, Superior Darkvision 120, Devil's Sight 120, Blind Fighting blindsight 10 (2024)");
}

section('Phase 10 light and sight: torches in the dark, darkvision, unseen attackers and targets, targeting (docs/ai-v2.md "Phase 10")');
const P10 = (() => {
  // a Fighter (no darkvision) at (px, 5) and a Goblin Warrior (darkvision 60) at (gx, 5)
  const duel = (px, gx, light, opts) => { const b = R2.board([[R2.pc('Fighter'), px, 5]], [[R2.srd('Goblin Warrior'), gx, 5]], opts); b.s.setLight(light); return { s: b.s, F: b.p[0], G: b.f[0] }; };
  const atk = u => u.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && !a.useSaves);
  const bow = u => u.actions.find(a => a.type === 'atk' && (a._range || 5) > 10) || atk(u);
  return { duel, atk, bow };
})();
{
  const B = P10.duel(5, 15);
  check(!B.s.sightOn() && B.s.sees(B.F, B.G) && B.s.sees(B.G, B.F), 'no light setting: no light rule, everyone in the open is seen (play as before)');
  const D = P10.duel(5, 15, 'dark');
  check(D.s.sightOn() && D.s.lightOn(5, 5, 1) === 2 && D.s.lightOn(9, 5, 1) === 2 && D.s.lightOn(10, 5, 1) === 1 && D.s.lightOn(13, 5, 1) === 1 && D.s.lightOn(14, 5, 1) === 0, "the Fighter's torch: bright 20 ft, dim 20 ft more, dark beyond");
  check(!D.s.sees(D.F, D.G) && D.s.sees(D.G, D.F), 'the goblin 50 ft off in the dark is unseen by the Fighter; its darkvision sees the torch-bearer');
  const g = D.s.attackRoll(D.G, D.F, P10.bow(D.G)), f = D.s.attackRoll(D.F, D.G, P10.bow(D.F));
  check(g.adv && !g.dis && f.dis && !f.adv, 'unseen attacker: Advantage; unseen target: Disadvantage (2024)');
  check(D.s.hitChance(D.G, D.F, P10.bow(D.G)) > B.s.hitChance(B.G, B.F, P10.bow(B.G)) && D.s.hitChance(D.F, D.G, P10.bow(D.F)) < B.s.hitChance(B.F, B.G, P10.bow(B.F)), 'the hit chance the AI reads moves the same way');
  check(D.s.canSee(5, 5, D.G, D.F, false) && !D.s.canSee(5, 5, D.G, D.F, true), 'an attack can still go at its known location; "a creature you can see" cannot');
  const N = P10.duel(5, 12, 'dark');
  check(N.s.sees(N.F, N.G), 'within the torch\'s dim light it is seen');
  const M = P10.duel(5, 15, 'dim');
  check(M.s.sees(M.F, M.G) && M.s.sees(M.G, M.F), 'dim light: everyone is seen (lightly obscured only)');
  // invisibility, blindsight in range, hidden
  const I = P10.duel(5, 7);
  I.s.addBuff(I.G, I.G, { id: 'inv', name: 'Invisibility' }, { duration: 'entire encounter', condition: 'Invisible' });
  check(I.s.sightOn() && !I.s.sees(I.F, I.G) && I.s.sees(I.G, I.F) && I.s.attackRoll(I.G, I.F, P10.atk(I.G)).adv, 'an invisible goblin is unseen and attacks with Advantage');
  I.F.senses = Object.assign({}, I.F.senses, { blind: 10 });
  check(I.s.sees(I.F, I.G), 'blindsight 10 ft finds it at 10 ft');
  I.G.x = 9; I.s.boardChanged();
  check(!I.s.sees(I.F, I.G), '…but not at 20 ft (blindsight has a range now)');
  const H = P10.duel(5, 10);
  H.s.addBuff(H.G, H.G, { id: 'h', name: 'Hide' }, { duration: '1 round', condition: 'Invisible' });
  check(H.s.isHidden(H.G) && !H.s.canSee(5, 5, H.G, H.F, false), 'a hidden creature\'s location is unknown: no attack targets it');
  // fog: unseen, not untargetable
  const fogCells = new Set(); for (let y = 3; y <= 7; y++) for (let x = 12; x <= 16; x++) fogCells.add(x + y * 30);
  const Fg = P10.duel(5, 14); Fg.s.zones = [{ zid: 1, src: Fg.G.uid, id: 'fog', cells: fogCells, fog: true }]; Fg.s.applyZones();
  const fr = Fg.s.attackRoll(Fg.F, Fg.G, P10.bow(Fg.F));
  check(Fg.s.canSee(5, 5, Fg.G, Fg.F, false) && !Fg.s.sees(Fg.F, Fg.G) && !Fg.s.sees(Fg.G, Fg.F) && !fr.adv && !fr.dis, 'a creature in fog can be attacked; both unseen, Advantage and Disadvantage cancel');
}

section('Phase 10 Hide: by sight, the Stealth total, found by passive Perception (docs/ai-v2.md "Phase 10")');
{
  const D = P10.duel(5, 15, 'dark'), B = P10.duel(5, 15);
  check(D.s.concealedAt(D.G, 15, 5) && !B.s.concealedAt(B.G, 15, 5), 'a goblin can hide in the dark beyond the torchlight, not in the open in bright light');
  D.F.senses = Object.assign({}, D.F.senses, { dark: 60 });
  check(!D.s.concealedAt(D.G, 15, 5), '…but not from an enemy with darkvision');
  const I = P10.duel(5, 15);
  I.s.addBuff(I.G, I.G, { id: 'inv', name: 'Invisibility' }, { duration: 'entire encounter', condition: 'Invisible' });
  check(I.s.concealedAt(I.G, 15, 5), 'an invisible creature can hide in the open');
  const hide = R2.srd('Goblin Warrior').actions.find(a => /Hide/.test(a.name));
  const H = P10.duel(5, 15, 'dark'), hd = H.G.actions.find(a => /Hide/.test(a.name));
  H.s.doAction(H.G, Object.assign({}, hd, { ext: Object.assign({}, hd.ext, { successChance: 1 }) }), { targets: [H.G] });
  const hb = H.G.buffs.find(b => b.expiry === 'hide');
  check(hide && hb && hb.dc === 20 && H.s.isHidden(H.G), 'a sure Hide gives the top Stealth total as the DC to find it');
  H.F.passive = 10; H.s.moveAlongSteps(H.F, [{ x: 6, y: 5 }, { x: 7, y: 5 }], []);
  check(H.s.isHidden(H.G), 'a Fighter walking into torch range with passive Perception 10 does not find it');
  hb.dc = 12; H.F.passive = 13; H.s.moveAlongSteps(H.F, [{ x: 8, y: 5 }], []);
  check(!H.s.isHidden(H.G) && H.s.events.some(e => /finds Goblin/.test(e.text || '')), 'with passive Perception at least the Stealth total, seeing its square finds it');
}

section('Phase 10 spells: Darkness, Daylight, Invisibility, See Invisibility, Fly; Sunlight Sensitivity (docs/ai-v2.md "Phase 10")');
{
  const mage = R2.srd('Mage'), kob = R2.srd('Kobold Warrior');
  const spells = (mage.ext.spellbook ? mage.ext.spellbook.spells : []).concat(mage.actions);
  check(spells.some(a => a.name === 'Invisibility' && a.ext.breakOnAct) && spells.some(a => a.name === 'Fly' && a.ext.grantFly === 60) && kob.ext.sunSens === true,
    'the SRD Mage gets Invisibility and Fly; Sunlight Sensitivity is read');
  const zoneSpell = (name, lvl) => ({ id: name, name, type: 'debuff', actionSlot: 0, targets: 4, _range: 60, _spell: { level: lvl, conc: name === 'Darkness' }, buff: { duration: 'entire encounter' }, ext: { zone: name === 'Darkness' ? { dark: true } : { light: true }, area: { shape: 'sphere', size: name === 'Darkness' ? 15 : 60 } } });
  const cast = (k, u, a, x, y, size) => { const cells = []; for (let j = -size / 5; j <= size / 5; j++) for (let i = -size / 5; i <= size / 5; i++) if (x + i >= 0 && y + j >= 0 && x + i < 30 && y + j < 16) cells.push([x + i, y + j]); k.s.doAction(u, a, { targets: [k.G], area: { shape: 'sphere', size, tx: x, ty: y, cells } }); };
  const K = P10.duel(5, 10);
  cast(K, K.G, zoneSpell('Darkness', 2), 10, 5, 15);
  K.F.senses = Object.assign({}, K.F.senses, { dark: 60 });
  check(K.s.sightOn() && K.s.lightOn(10, 5, 1) === -1 && !K.s.sees(K.F, K.G) && !K.s.sees(K.G, K.F), 'magical darkness: darkvision does not see the goblin inside it, nor the goblin out');
  K.F.senses.devil = 120;
  check(K.s.sees(K.F, K.G), "Devil's Sight does");
  cast(K, K.F, zoneSpell('Daylight', 3), 8, 5, 60);
  check(!K.s.zones.some(z => z.dark) && K.s.lightOn(10, 5, 1) === 3, 'Daylight ends the Darkness it overlaps and is sunlight');
  const S = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Kobold Warrior'), 6, 5]]);
  const ka = S.f[0].actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  check(!S.s.attackRoll(S.f[0], S.p[0], ka).dis, 'a kobold in bright light: no Disadvantage');
  S.s.setLight('sun');
  check(S.s.attackRoll(S.f[0], S.p[0], ka).dis && S.s.hitChance(S.f[0], S.p[0], ka) < 0.5, '…in sunlight: Disadvantage (the AI reads it too)');
  // Invisibility ends after an attack; the caster's concentration with it
  const V = P10.duel(5, 6), inv = { id: 'inv', name: 'Invisibility', type: 'buff', actionSlot: 0, targets: 1, _spell: { level: 2, conc: true }, buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: { breakOnAct: true } };
  V.F.concentrating = 'inv'; V.s.addBuff(V.F, V.F, inv, inv.buff);
  const r = V.s.attackRoll(V.F, V.G, P10.atk(V.F));
  check(r.adv && !V.s.has(V.F, ['Invisible']) && !V.F.concentrating, 'an invisible attacker gets Advantage, then Invisibility ends, and the concentration with it');
  V.s.addBuff(V.G, V.G, inv, inv.buff);
  V.s.addBuff(V.F, V.F, { id: 'si', name: 'See Invisibility', ext: { seeInvis: true } }, { duration: 'entire encounter' });
  check(V.s.sees(V.F, V.G), 'See Invisibility sees an invisible creature');
  // Fly on an ally: the speed goes with the concentration, and it falls
  const Y = R2.board([[R2.pc('Wizard'), 5, 5], [R2.pc('Fighter'), 6, 5]], [[R2.srd('Goblin Warrior'), 20, 5]]);
  const fly = { id: 'fly', name: 'Fly', type: 'buff', actionSlot: 0, targets: 1, _spell: { level: 3, conc: true }, buff: { duration: 'entire encounter' }, ext: { grantFly: 60 } };
  const W0 = Y.p[0], F0 = Y.p[1], sp0 = F0.speed;
  W0.concentrating = 'fly'; Y.s.addBuff(F0, W0, fly, fly.buff);
  check(F0.fly === 60 && F0.speed === 60, 'Fly gives the Fighter a fly speed of 60');
  F0.alt = 4; Y.s.endConcentration(W0, 'test');
  check(!F0.fly && F0.speed === sp0 && F0.alt === 0 && F0.hp < F0.maxHp, 'when it ends the speed goes and the Fighter falls');
}

section('Phase 10 AI: obscuring zones, sight from a square, Invisibility, hidden foes (docs/ai-v2.md "Phase 10")');
{
  const zone = (kind, size) => ({ id: 'z' + kind, name: kind, type: 'debuff', actionSlot: 0, targets: 4, target: 'enemy', _range: 60, _spell: { level: 2, conc: true }, buff: { duration: 'entire encounter' }, ext: { zone: { [kind]: true }, area: { shape: 'sphere', size } } });
  const F = P10.duel(5, 7);
  const fogV = F.s.v2ObscureValue(F.F, zone('fog', 20), F.G, [F.G], F.F.x, F.F.y);
  check(Math.abs(fogV) < 1, `Fog Cloud over a fighter and a goblin: both unseen, the attack rolls cancel, worth about nothing (${fogV.toFixed(2)})`);
  const W = R2.board([[R2.pc('Warlock'), 5, 5]], [[R2.srd('Goblin Warrior'), 7, 5], [R2.srd('Goblin Warrior'), 8, 6]]);
  const wl = W.p[0], plain = W.s.v2ObscureValue(wl, zone('dark', 15), W.f[0], W.f, wl.x, wl.y);
  wl.senses = Object.assign({}, wl.senses, { devil: 120 });
  const devil = W.s.v2ObscureValue(wl, zone('dark', 15), W.f[0], W.f, wl.x, wl.y);
  check(devil > 0 && devil > plain + 5, `Darkness on the goblins and itself is worth casting for a Warlock with Devil's Sight (${devil.toFixed(1)}), not without it (${plain.toFixed(1)})`);
  // the goblins in the dark beyond the torch: a square where they can't see us is safer
  const D = P10.duel(5, 18, 'dark');
  D.s.units.forEach(u => D.s.v2Setup(u));
  const ctxD = D.s.v2Ctx(D.G, 30);
  check(ctxD && D.s.kSeesAt(D.F, D.G, 5, 5, 1) && !D.s.kSees(D.F, D.F, D.G), 'the Fighter in its torchlight is seen by the goblin in the dark; it does not see the goblin');
  // a hidden foe is in no target pool
  const H = P10.duel(5, 10);
  H.s.addBuff(H.G, H.G, { id: 'h', name: 'Hide' }, { duration: '1 round', condition: 'Invisible' });
  check(H.s.v2PoolFor(H.F, P10.atk(H.F), H.s.v2Ctx(H.F, 30)).length === 0, 'a hidden goblin is in no target pool (its square is unknown)');
  // Invisibility (until its next attack) is worth less than Greater Invisibility (the fight)
  const I = P10.duel(5, 6), ctxI = Object.assign(I.s.v2Ctx(I.F, 30), { rounds: 4 });
  const inv = { id: 'i', name: 'Invisibility', type: 'buff', target: 'self', actionSlot: 0, targets: 1, buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: { breakOnAct: true } };
  const ginv = { id: 'g', name: 'Greater Invisibility', type: 'buff', target: 'self', actionSlot: 0, targets: 1, buff: { duration: 'entire encounter', condition: 'Invisible' }, ext: {} };
  const vi = I.s.v2SelfValue(I.F, inv, ctxI), vg = I.s.v2SelfValue(I.F, ginv, ctxI);
  check(vi > 0 && vg > vi, `Invisibility is worth one round of being unseen (${vi.toFixed(1)}), Greater Invisibility the fight (${vg.toFixed(1)})`);
}

section('Phase 10 custom mechanics: the light where it stands (inLight; docs/custom-mechanics.md F)');
{
  const txt = 'Shade\nMedium humanoid, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nSenses Darkvision 60 ft., Passive Perception 10\nChallenge 1 (200 XP)\n' +
    'Shadow Stealth. While in dim light or darkness, the shade has Advantage on attack rolls.\nActions\nClaw. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage.';
  const m = R2.ready(R2.cp(Parser.parse(txt).monsters[0]), 'shade');
  check(m.ext.traits && m.ext.traits[0].if[0].inLight === 'dim' && m.ext.traits[0].if[0].orDarker === true && Tac.validateTraits(m.ext.traits).length === 0, '"While in dim light or darkness … Advantage on attack rolls" reads as an inLight trait that validates');
  const mk = light => { const b = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.cp(m), 20, 5]]); b.s.setLight(light); return b; };
  const B = mk(''), D = mk('dark'), cl = x => x.f[0].actions.find(a => /Claw/.test(a.name));
  check(!B.s.tCond(B.f[0], m.ext.traits[0].if, {}) && D.s.tCond(D.f[0], m.ext.traits[0].if, {}), 'it holds in the dark, 75 ft from the torch, and not in bright light');
}

section('Phase 11 maneuvers: Grapple, Shove, Help, Escape, dragging (docs/ai-v2.md "Phase 11")');
{
  const atk = u => u.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && !a.useSaves);
  const man = (u, k) => u.manActs.find(a => a.man === k);
  // try a maneuver on fresh boards until it lands (the save is rolled)
  const landed = (k, pcName, foeName, test) => {
    for (let i = 0; i < 40; i++) {
      const b = R2.board([[R2.pc(pcName), 5, 5], [R2.pc('Rogue'), 5, 6]], [[R2.srd(foeName), 6, 5]], { seed: 11 + i });
      b.s.current = b.p[0];
      b.s.manDo(b.p[0], man(b.p[0], k), { targets: [b.f[0]] });
      if (test(b)) return b;
    }
    return null;
  };
  const B = R2.board([[R2.pc('Barbarian'), 5, 5]], [[R2.srd('Goblin Warrior'), 6, 5]]);
  check(B.p[0].manActs.map(a => a.man).join() === 'grapple,shove,help' && B.f[0].manActs.map(a => a.man).join() === 'help' && !B.p[0].actions.some(a => a.man), 'a party member has Grapple, Shove and Help, a monster Help only; none is in its action list (nothing exported)');
  check(B.p[0].grappleDC === 15, `the Barbarian's grapple DC is 8 + Str + PB = 15 (${B.p[0].grappleDC})`);
  const G = landed('grapple', 'Barbarian', 'Mage', b => !!b.f[0].grappledBy);
  check(!!G && G.f[0].grappledBy === G.p[0].uid && G.f[0].grappleInfo.escapeDC === 15 && !G.s.has(G.f[0], ['Restrained']), 'Grapple: a failed Str/Dex save leaves the Mage Grappled (escape DC 15), not Restrained');
  if (G) {
    const Gg = R2.board([[R2.pc('Barbarian'), 5, 5], [R2.pc('Rogue'), 5, 6]], [[R2.srd('Goblin Warrior'), 6, 5]]), gob = Gg.f[0], ga = atk(gob);
    gob.grappledBy = Gg.p[0].uid; gob.grappleInfo = { escapeDC: 15, restrains: false, name: 'Grapple', range: 5 }; Gg.s.anyGrapple = true;
    check(Gg.s.attackRoll(gob, Gg.p[1], ga).dis && !Gg.s.attackRoll(gob, Gg.p[0], ga).dis, 'Grappled (2024): Disadvantage on attacks against anyone but the grappler');
    check(Gg.s.hitChance(gob, Gg.p[1], ga) < Gg.s.hitChance(gob, Gg.p[0], ga) - 0.05, 'the hit chance the AI reads has the same Disadvantage');
    check(G.s.speedOf(G.p[0]) === 20, `the Barbarian drags the Mage at half speed (40 → ${G.s.speedOf(G.p[0])})`);
    G.s.moveAlong(G.p[0], [{ x: 4, y: 4 }, { x: 3, y: 4 }]);
    check(G.f[0].grappledBy === G.p[0].uid && G.s.dist(G.p[0], G.f[0]) <= 5 && G.f[0].x === 4 && G.f[0].y === 4, `dragging: the Mage comes along into the square the Barbarian left (${G.f[0].x},${G.f[0].y})`);
    G.s.addBuff(G.p[0], G.f[0], { id: 'st', name: 'Stun' }, { duration: '1 round', condition: 'Stunned' });
    check(!G.f[0].grappledBy, 'an Incapacitated grappler lets go');
  }
  const S = landed('shove', 'Fighter', 'Goblin Warrior', b => b.s.has(b.f[0], ['Prone']) || b.f[0].x !== 6);
  check(!!S, 'Shove: on a failed save the goblin is knocked Prone or pushed 5 ft');
  const big = R2.board([[R2.pc('Fighter'), 5, 5]], [[R2.srd('Hill Giant'), 6, 5]]);
  check(!big.s.v2PoolFor(big.p[0], man(big.p[0], 'grapple'), big.s.v2Ctx(big.p[0], 30)).length, 'no Grapple or Shove on a creature more than one size larger');
  // Help
  const H = R2.board([[R2.pc('Wizard'), 5, 5], [R2.pc('Fighter'), 5, 6]], [[R2.srd('Goblin Warrior'), 6, 5]]);
  H.s.current = H.p[0]; H.p[0].turnNo = 1;
  H.s.manDo(H.p[0], man(H.p[0], 'help'), { targets: [H.f[0]] });
  check(!H.s.attackRoll(H.p[0], H.f[0], atk(H.p[0])).adv && !!H.f[0].helped, 'Help: not for the helper itself');
  const r1 = H.s.attackRoll(H.p[1], H.f[0], atk(H.p[1])), r2 = H.s.attackRoll(H.p[1], H.f[0], atk(H.p[1]));
  check(r1.adv && !r2.adv && !H.f[0].helped, "Help: the ally's next attack roll has Advantage, and only that one");
  H.s.manDo(H.p[0], man(H.p[0], 'help'), { targets: [H.f[0]] }); H.p[0].turnNo = 2;
  check(!H.s.attackRoll(H.p[1], H.f[0], atk(H.p[1])).adv, "Help ends at the start of the helper's next turn");
  // statblock wording: Abduct, Advantage against what it grapples
  const bug = R2.srd('Bugbear Warrior');
  check(bug.ext.dragFree === true && bug.actions.find(a => a.name === 'Light Hammer').ext.advGrappled === true && bug.actions.find(a => a.name === 'Grab').ext.grapple, "Bugbear Warrior: Abduct reads as dragging at full speed, the Light Hammer's Advantage against a creature it grapples");
  const Bb = R2.board([[R2.pc('Wizard'), 7, 5]], [[bug, 5, 5]]);     // 10 ft: within the Grab's reach, and nobody beside the bugbear to spoil its throw
  Bb.p[0].grappledBy = Bb.f[0].uid; Bb.p[0].grappleInfo = { escapeDC: 12, restrains: false, name: 'Grab', range: 10 }; Bb.s.anyGrapple = true;
  const lh = Bb.f[0].actions.find(a => a.name === 'Light Hammer');
  check(Bb.s.attackRoll(Bb.f[0], Bb.p[0], lh).adv && Bb.s.speedOf(Bb.f[0]) === 30, 'the bugbear hammers what it holds with Advantage and drags it at full speed');
  Bb.s.moveAlong(Bb.f[0], [{ x: 4, y: 5 }]);
  check(Bb.p[0].grappledBy === Bb.f[0].uid && Bb.s.dist(Bb.f[0], Bb.p[0]) <= 10, 'a reach-10 grab holds at 10 ft and drags the Wizard along when the bugbear steps back');
  // AI: the terms exist and are positive where they should be
  const A = R2.board([[R2.pc('Barbarian'), 5, 5], [R2.pc('Rogue'), 5, 7]], [[R2.file('mage-2014.txt'), 6, 5]]);
  const ctx = A.s.v2Ctx(A.p[0], 40), gv = A.s.v2Value(A.p[0], man(A.p[0], 'grapple'), A.f[0], ctx).val, hv = A.s.v2Value(A.p[1], man(A.p[1], 'help'), A.f[0], A.s.v2Ctx(A.p[1], 30)).val;
  check(gv > 0 && hv > 0 && A.s.v2Value(A.p[0], man(A.p[0], 'shove'), A.f[0], ctx).val > 0, `v2 prices Grapple (${gv.toFixed(1)}), Shove and Help (${hv.toFixed(1)}) on a Mage`);
  A.p[1].grappledBy = A.f[0].uid; A.p[1].grappleInfo = { escapeDC: 12, restrains: true, name: 'x', range: 5 };
  check(A.s.v2ManActs(A.p[1]).some(a => a.man === 'escape') && A.s.v2EscapeValue(A.p[1], A.s.v2Ctx(A.p[1], 0)) > 0, 'a grappled creature weighs Escape (War Table "When grappled": smart)');
}

section('Phase 11 mounts: controlled and independent, falling off (docs/ai-v2.md "Phase 11")');
{
  const riders = (ctl, seed) => {
    const boss = R2.srd('Goblin Boss'), wolf = R2.srd('Dire Wolf');
    boss.count = 2; wolf.count = 2;
    if (ctl) boss.ext.rides = { id: wolf.id, ctl };
    return Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric'), R2.pc('Wizard')], encounters: [{ monsters: [boss, wolf] }] }, { seed, record: true, _keep: true });
  };
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  let same = 0, apart = 0, rideTurns = 0, mountSkips = 0, dodges = 0, falls = 0;
  for (const ctl of ['controlled', 'independent']) for (let i = 0; i < 4; i++) {
    const res = riders(ctl, 40 + i);
    for (const r of res) {
      scanRules(r, null, acc);
      for (const e of r.events) {
        if (/moves on Goblin Boss \d's turn/.test(e.text || '')) mountSkips++;
        if (/Dodge action at Goblin Boss/.test(e.text || '')) dodges++;
        if (/ (falls off|is off|comes off) /.test(e.text || '')) falls++;
      }
    }
    const s = res._sim, b = s.units.filter(u => /^Goblin Boss/.test(u.name));
    for (const u of b) if (u.mountedOn) { rideTurns++; const m = s.byId[u.mountedOn]; if (m.x === u.x && m.y === u.y) same++; else apart++; }
  }
  check(acc.wallSteps === 0 && acc.deadActs === 0 && acc.throughWalls === 0, `mounted fights: ${acc.wallSteps} wall steps, ${acc.deadActs} acts by the dead, ${acc.throughWalls} shots through walls`);
  check(mountSkips > 0 && dodges > 0, `a controlled mount moves on its rider's turn and Dodges at its command (${mountSkips} turns, ${dodges} Dodges)`);
  check(apart === 0, `a rider still mounted at the end is in its mount's space (${same} in place, ${apart} apart)`);
  check(falls > 0, `riders come off when their mount drops (${falls})`);
  // a hand-set pair: the board counts them once, the rider moves with the mount's speed
  const boss = R2.srd('Goblin Boss'), wolf = R2.srd('Dire Wolf');
  boss.ext.rides = { id: 'Dire Wolf', ctl: 'controlled' };
  const B = R2.board([[R2.pc('Fighter'), 4, 5]], [[wolf, 10, 5], [boss, 10, 5]]);
  B.f[1].tpl.ext.rides.id = B.f[0].tplId; B.s.mountSetup();
  const [W, G] = B.f;
  check(G.mountedOn === W.uid && W.rider === G.uid && G.n === W.n && G.footN === 1, 'mountSetup seats the Small boss on the Large wolf; its body is the wolf\'s while it rides');
  check(B.s.occupant(10, 5, 1, null) === W && !B.s.occupant(10, 5, 1, G) && B.s.speedOf(G) === B.s.speedOf(W), 'the pair counts once on the board; the rider moves with the mount\'s speed');
  B.s.moveAlong(G, [{ x: 9, y: 5 }, { x: 8, y: 5 }]);
  check(W.x === 8 && G.x === 8 && W.y === G.y, 'the mount moves with its controlled rider');
  for (let i = 0; i < 30 && G.mountedOn; i++) B.s.addBuff(G, B.p[0], { id: 'trip' + i, name: 'Trip' }, { duration: 'until it stands up', condition: 'Prone' });
  check(!G.mountedOn && G.n === 1 && B.s.has(G, ['Prone']) && B.s.dist(G, W) <= 5, 'a rider knocked Prone keeps its seat on a DC 10 Dexterity save, else falls off Prone within 5 ft');
}

section('Spell reference: every spell model agrees with docs/spells-2024.json, or says why not (docs/ai-v2.md "Spell verification")');
{
  const SC = require('../tools/spell-check.js'), ctx = require('../tools/load-sources.js').load();
  const got = SC.check(ctx), un = SC.unexplained(got.diffs);
  check(!un.length, 'no unexplained difference (tools/spell-check.js): ' + un.map(d => d.key + ' ' + d.field + ' ' + d.model + ' / ' + d.listed).join('; '));
  const stale = Object.keys(SC.KNOWN).filter(k => !got.diffs.some(d => d.key + '|' + d.field === k));
  check(!stale.length, 'no stale reason in tools/spell-known.js: ' + stale.join('; '));
  // a model whose spell is not in the list cannot be checked: the set is fixed, so a new misspelt key shows up here
  check(got.missing.length === 30, 'models not on the 2024 list: ' + got.missing.length + ' (' + got.missing.join(', ') + ')');

  // every listed spell is in exactly one place: a model, SpellNoCombat or SpellUnmodelled (with a reason)
  const by = SC.index(SC.ref()), place = new Map();
  const put = (name, where) => { const r = SC.lookup(by, name); if (r) { if (!place.has(r.name)) place.set(r.name, new Set()); place.get(r.name).add(where); } };
  SC.models(ctx).forEach(m => put(m.key, 'model'));
  Object.keys(ctx.SpellUnmodelled).forEach(n => put(n, 'unmodelled'));
  [...ctx.SpellNoCombat].forEach(n => put(n, 'no combat'));
  const nowhere = SC.ref().filter(r => !place.has(r.name)).map(r => r.name), twice = [...place].filter(([, w]) => w.size > 1).map(([n, w]) => n + ' (' + [...w].join(', ') + ')');
  check(!nowhere.length, 'every listed spell has a model or says why not: ' + nowhere.join(', '));
  check(!twice.length, 'and only one of the three: ' + twice.join('; '));
  check(Object.values(ctx.SpellUnmodelled).every(why => typeof why === 'string' && why.length > 5), 'every unmodelled spell has a reason');

  // conditions and how effects end (tools/spell-conditions.js)
  const CO = require('../tools/spell-conditions.js'), cd = CO.check(ctx), cun = CO.unexplained(cd);
  check(!cun.length, 'conditions and end conditions agree, or say why not: ' + cun.map(d => d.key + ' ' + d.field).join('; '));
  const cstale = Object.keys(CO.WHY).filter(k => !cd.some(d => d.key + '|' + d.field === k));
  check(!cstale.length, 'no stale reason in tools/spell-conditions.js: ' + cstale.join('; '));
}

} // part late
if (part('spells')) {
section('Phase 12 spells: one expectation per new spell (docs/ai-v2.md "Phase 12")');
{
  // what each does when cast with a DC nobody saves against: dmg (the foe loses HP), cond (a condition on the foe), away (shut out of the fight),
  // buff:<field of the buff or of its data> on the ally or caster, smite, summon, heal, other (checked by a rule below)
  const WANT = {
    dmg: ['thunderclap', 'create bonfire', 'lightning lure', 'cloud of daggers', 'spike growth', 'flame blade', 'heat metal', 'shadow blade', 'conjure barrage', 'tidal wave', 'thunder step', 'conjure animals',
      'vitriolic sphere', "raulothim's psychic lance", 'sickening radiance', 'guardian of faith', 'conjure woodland beings', "mordenkainen's faithful hound", 'grasping vine', 'enervation', 'immolation',
      'negative energy flood', 'conjure volley', 'conjure elemental', "bigby's hand", 'maelstrom',
      'wind wall', "jallarzi's storm of radiance", "yolande's regal presence", 'blade barrier', "otiluke's freezing sphere", 'wall of thorns', 'wall of ice', 'conjure fey', "mordenkainen's sword",
      'conjure celestial', 'befuddlement', 'weird'],
    cond: { 'flesh to stone': 'Restrained', "otto's irresistible dance": 'Restrained', 'mass suggestion': 'Charmed', 'color spray': 'Blinded', grease: 'Prone', sleep: 'Incapacitated', 'charm person': 'Charmed', 'animal friendship': 'Charmed', 'crown of madness': 'Charmed', 'sleet storm': 'Prone', 'charm monster': 'Charmed',
      compulsion: 'Charmed', 'dominate beast': 'Incapacitated', contagion: 'Poisoned', telekinesis: 'Restrained' },
    away: ["otiluke's resilient sphere", 'wall of force', 'wall of stone'],
    buff: { resistance: 'damageReduction', 'blade ward': 'atkPen', heroism: 'heroism', 'protection from evil and good': 'guardTypes', 'enlarge/reduce': 'damage', 'magic weapon': 'toHit', barkskin: 'acMin', 'warding bond': 'share',
      'protection from poison': 'resist', 'spirit shroud': 'damage', "crusader's mantle": 'damage', 'elemental weapon': 'damage', haste: 'haste', blink: 'damageTakenMultiplier', 'beacon of hope': 'condition',
      'protection from energy': 'resist', 'conjure minor elementals': 'damage', 'fount of moonlight': 'damage', 'shadow of moil': 'condition', 'aura of life': 'resist', 'aura of purity': 'resist', 'holy weapon': 'damage',
      'circle of power': 'condition', 'expeditious retreat': 'speedMult', 'dispel evil and good': 'guardTypes', mislead: 'condition', 'swift quiver': 'extraSwings' },
    smite: ['searing smite', 'thunderous smite', 'wrathful smite', 'ensnaring strike', 'hail of thorns', 'blinding smite', 'lightning arrow', 'staggering smite', 'banishing smite', 'zephyr strike', 'branding smite', 'shining smite'],
    summon: ['find steed', 'giant insect', 'animate objects', 'summon dragon'],
    heal: ['aura of vitality', 'fire shield', 'mass heal', 'power word heal'],
    other: ['gust of wind', 'levitate', 'spare the dying', 'lesser restoration', 'greater restoration', 'dispel magic', 'calm emotions', 'freedom of movement', 'prayer of healing', 'true seeing'],
  };
  const smiteOfT = a => a.ext && a.ext.smite && a._spell;
  const setup = (name, foeName) => {
    const B = R2.board([[BAN.give(R2.pc('Wizard'), name, 40), 3, 5], [R2.pc('Fighter'), 4, 7]], [[R2.srd(foeName || 'Ogre'), 5, 5]]);
    const u = B.p[0], a = u.actions.find(x => x._spell && x.name.toLowerCase() === name), t = B.f[0];
    t.hp = t.maxHp = 500; B.s.mountSetup && B.s.mountSetup();
    return { s: B.s, u, f: B.p[1], t, a };
  };
  const types = { 'charm person': 'Bandit', 'crown of madness': 'Bandit', 'animal friendship': 'Wolf', 'dominate beast': 'Wolf' };
  const bad = [];
  const all = WANT.dmg.concat(Object.keys(WANT.cond), WANT.away, Object.keys(WANT.buff), WANT.smite, WANT.summon, WANT.heal, WANT.other);
  for (const name of all) {
    const k = setup(name, types[name]);
    if (!k.a) { bad.push(name + ' (no action)'); continue; }
    try {
      let ok = true;
      if (WANT.dmg.includes(name)) { for (let i = 0; i < 6 && k.t.hp === 500; i++) { k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.t); } ok = k.t.hp < 500; }
      else if (WANT.cond[name]) { BAN.cast(k.s, k.u, k.a, k.t); ok = k.s.has(k.t, [WANT.cond[name]]); }
      else if (WANT.away.includes(name)) { BAN.cast(k.s, k.u, k.a, k.t); ok = !k.t.onBoard && !!k.t.removed; }
      else if (WANT.buff[name]) {
        const who = k.a.target === 'self' ? k.u : k.f, key = WANT.buff[name];
        BAN.cast(k.s, k.u, k.a, who);
        ok = who.buffs.some(b => b[key] !== undefined || b.data[key] !== undefined);
      } else if (WANT.smite.includes(name)) ok = !!smiteOfT(k.a) && k.a.actionSlot === 1 && !!k.a.ext.smite.dice && (!k.a.ext.smite.rider || !!k.a.ext.smite.rider.burst || (k.s.smiteRider(k.u, k.t, k.a, k.a.ext.smite), k.t.buffs.length > 0));
      else if (WANT.summon.includes(name)) { const n = k.s.units.length; BAN.cast(k.s, k.u, k.a, k.u); ok = k.s.units.length === n + 1; }
      else if (WANT.heal.includes(name)) { const who = k.a.target === 'self' ? k.u : k.f; who.hp = 1; who.temp = 0; BAN.cast(k.s, k.u, k.a, who); ok = who.hp > 1 || who.temp > 0; }
      else ok = !!k.a.ext;
      if (!ok) bad.push(name);
    } catch (e) { bad.push(name + ' (' + e.message + ')'); }
  }
  check(!bad.length, `${all.length} new spells do what they say; failing: ${bad.join(', ')}`);
  const missing = all.filter(n => !BAN.SD[n]);
  check(!missing.length, 'every one has a spell-data entry: ' + missing);

  // the rest of the 2024 spells (docs/ai-v2.md "The rest of the spells")
  { const k = setup('hideous laughter'); BAN.cast(k.s, k.u, k.a, k.t); check(k.s.has(k.t, ['Incapacitated']) && k.s.has(k.t, ['Prone']), 'Hideous Laughter: Incapacitated and Prone'); }
  { const k = setup('power word stun'); k.t.hp = 500; BAN.cast(k.s, k.u, k.a, k.t); const high = k.s.has(k.t, ['Stunned']); k.t.hp = 100; k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.t);
    check(!high && k.s.has(k.t, ['Stunned']), 'Power Word Stun: only at 150 Hit Points or fewer'); }
  { const k = setup('power word kill'); k.t.hp = 90; BAN.cast(k.s, k.u, k.a, k.t); check(k.t.hp <= 0, 'Power Word Kill: dies at 100 Hit Points or fewer'); }
  { const k = setup('acid arrow'); let hp = 500;
    for (let i = 0; i < 20 && 500 - hp < 12; i++) { k.t.hp = 500; k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.t); hp = k.t.hp; }      // a hit, not the half on a miss
    k.t.turnNo = (k.t.turnNo || 0) + 1; k.s.endTurn(k.t); check(hp < 500 && k.t.hp < hp, `Acid Arrow: more acid at the end of its next turn (${hp} -> ${k.t.hp})`); }
  { const k = setup('sanctuary'); BAN.cast(k.s, k.u, k.a, k.f); check(k.f.buffs.some(b => b.sanctuary), 'Sanctuary: wards the ally'); }
  { const k = setup('compelled duel'); BAN.cast(k.s, k.u, k.a, k.t); check(k.t.buffs.some(b => b.duel), 'Compelled Duel: marks the foe'); }
  { const k = setup('mind sliver'); BAN.cast(k.s, k.u, k.a, k.t); const had = k.t.buffs.some(b => b.data.nextSave); k.s.saveRoll(k.t, 10, k.u, 'wis');
    check(had && !k.t.buffs.some(b => b.data.nextSave), 'Mind Sliver: only the next saving throw is lowered'); }
  { const k = setup('heal'); k.f.hp = 1; k.s.addBuff(k.f, k.t, { id: 'bl', name: 'Blind', level: 1, _spell: { level: 1 }, ext: {} }, { duration: 'entire encounter', condition: 'Blinded' }); BAN.cast(k.s, k.u, k.a, k.f);
    check(!k.s.has(k.f, ['Blinded']) && k.f.hp > 1, 'Heal ends Blinded'); }

  // the new rules
  { const k = setup('gust of wind'); const x = k.t.x; BAN.cast(k.s, k.u, k.a, k.t); check(k.t.x > x, `Gust of Wind pushes on a failed save (${x} -> ${k.t.x})`); }
  { const k = setup('levitate'); BAN.cast(k.s, k.u, k.a, k.t); check(k.s.speedOf(k.t) === 0, 'Levitate holds the creature up: speed 0'); }
  { const k = setup('spare the dying'); k.f.hp = 0; k.f.deathF = 2; const pool = k.s.v2PoolFor(k.u, k.a, k.s.v2Ctx(k.u, 30)); const val = k.s.v2AllyValue(k.u, k.a, k.f, k.s.v2Ctx(k.u, 30)); BAN.cast(k.s, k.u, k.a, k.f);
    check(pool.length === 1 && val > 0 && k.f.stable && k.f.deathF === 0, `Spare the Dying: offered for the dying ally (${val.toFixed(1)}) and stabilizes it`); }
  for (const [name, cond] of [['lesser restoration', 'Paralyzed'], ['greater restoration', 'Petrified'], ['dispel magic', 'Restrained'], ['calm emotions', 'Frightened'], ['freedom of movement', 'Restrained']]) {
    const k = setup(name);
    k.s.addBuff(k.f, k.t, { id: 'foe-spell', name: 'Foe Spell', level: 1, _spell: { level: 1 }, ext: {} }, { duration: 'entire encounter', condition: cond });
    const ctx = k.s.v2Ctx(k.u, 30), pool = k.s.v2PoolFor(k.u, k.a, ctx), val = k.s.v2AllyValue(k.u, k.a, k.f, ctx);
    for (let i = 0; i < 8 && k.f.buffs.length; i++) { k.u.slots = k.u.slotsMax.slice(); BAN.cast(k.s, k.u, k.a, k.f); }
    check(pool.includes(k.f) && val > 0 && !k.f.buffs.length, `${name} ends ${cond} put on an ally by a foe, and v2 values it (${val.toFixed(1)})`);
  }
  { const k = setup('prayer of healing'); check(!k.s.usable(k.u, k.a) || !k.s.condOk(k.u, k.a), 'Prayer of Healing is never a turn option');
    const caster = BAN.give(R2.pc('Cleric'), 'prayer of healing');
    let notes = '';
    for (let seed = 1; seed < 30 && !/over the rest/.test(notes); seed++) {
      const ogres = () => { const m = R2.srd('Ogre'); m.count = 3; return m; };
      const r = Tac.runDay({ players: [caster, R2.pc('Fighter'), R2.pc('Barbarian'), R2.pc('Rogue')], encounters: [{ monsters: [ogres()] }, { shortRest: true, monsters: [R2.srd('Ogre')] }] }, { seed, record: true });
      notes = JSON.stringify(r);
    }
    check(/Prayer Of Healing over the rest/i.test(notes), 'Prayer of Healing is cast at a short rest when two or more are hurt'); }
  { const k = setup('haste'), ac = k.s.ac(k.f), sp = k.s.speedOf(k.f);
    const val = k.s.v2AllyValue(k.u, k.a, k.f, k.s.v2Ctx(k.u, 30));
    BAN.cast(k.s, k.u, k.a, k.f);
    check(val > 0 && k.s.ac(k.f) === ac + 2 && k.s.speedOf(k.f) === sp * 2, `Haste: +2 AC, double speed, valued by v2 (${val.toFixed(1)})`);
    const hp = k.t.hp; k.t.x = k.f.x + 1; k.t.y = k.f.y; k.s.boardChanged(); for (let i = 0; i < 6 && k.t.hp === hp; i++) k.s.extraSwings(k.f);
    check(k.t.hp < hp, 'Haste: an extra weapon attack');
    k.s.endConcentration(k.u, 'test');
    check(k.s.incap(k.f) && k.s.speedOf(k.f) === 0, 'Haste ends in lethargy: Incapacitated, speed 0'); }
  { const k = setup('slow'); const dex = k.s.saveBonusFor(k.t, 'dex'), sp = k.s.speedOf(k.t), ac = k.s.ac(k.t); const a = k.a || {};
    BAN.cast(k.s, k.u, a, k.t);
    check(k.s.saveBonusFor(k.t, 'dex') === dex - 2 && k.s.ac(k.t) === ac - 2 && k.s.speedOf(k.t) <= Math.ceil(sp / 2) && !k.t.reaction, 'Slow: -2 AC and Dexterity saves, half speed, no reactions'); }
  { const k = setup('barkskin'); k.f.baseAC = 12; BAN.cast(k.s, k.u, k.a, k.f); check(k.s.ac(k.f) === 17, 'Barkskin: AC at least 17'); }
  { const k = setup('warding bond'); BAN.cast(k.s, k.u, k.a, k.f); const h = k.u.hp, hf = k.f.hp; k.s.damage(k.t, k.f, 10, {}); check(hf - k.f.hp === 5 && h - k.u.hp === 5, `Warding Bond: half to the target, the same to the caster (${hf - k.f.hp}, ${h - k.u.hp})`); }
  { const k = setup('heroism'); BAN.cast(k.s, k.u, k.a, k.f); k.s.addBuff(k.f, k.t, { id: 'fr', name: 'Fear', ext: {} }, { duration: 'entire encounter', condition: 'Frightened' });
    check(!k.s.has(k.f, ['Frightened']), 'Heroism: immune to Frightened'); k.s.current = k.f; k.s.turn(k.f); check(k.f.temp > 0 || k.f.hp < k.f.maxHp, 'Heroism: temporary HP at the start of its turn'); }
  { const k = setup('searing smite'); k.u.v2P.spell.rider = 1; const v = k.s.v2RiderValue(k.u, k.a, k.a.ext.smite, k.t); check(v > 0, `a smite's rider is worth something to v2 (${v.toFixed(1)})`); }
  { const k = setup('wrathful smite'); const v = k.s.v2RiderValue(k.u, k.a, k.a.ext.smite, k.t); check(v > 0 && k.a.ext.smite.dc === 40, `a rider's save uses the caster's DC (${v.toFixed(1)})`); }
  // sheets: the weapon cantrips, and a spell with no combat effect that says nothing
  { const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
    for (const f of ['js/spell-data.js', 'js/statblock-parser.js', 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
    const c = ctx.SheetReader.read('Tester\nLevel 5 Human Wizard\nArmor Class 12 Hit Points 30 Speed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 14 (+2) INT 18 (+4) WIS 10 (+0) CHA 10 (+0)\nAttacks\nQuarterstaff | +3 | 1d6 bludgeoning\nSpells: Booming Blade, True Strike, Mage Hand, Haste').player;
    const names = c.ext.spellbook.spells.map(s => s.name), bb = c.ext.spellbook.spells.find(s => /booming/i.test(s.name)), ts = c.ext.spellbook.spells.find(s => /true strike/i.test(s.name));
    check(['Booming Blade', 'True Strike', 'Haste'].every(n => names.some(x => x.toLowerCase() === n.toLowerCase())) && /d8/.test(bb.dpr) && /\+ 4/.test(ts.dpr), `a sheet reads the weapon cantrips and Haste (${names.join(', ')}; ${bb && bb.dpr}; ${ts && ts.dpr})`);
    check(!(c._notes || []).some(n => /Mage Hand/.test(n)), 'a spell with no combat effect gets no "not modelled" note'); }
  // a whole day with a caster holding many of the new spells: it validates and fights without errors
  { let err = '';
    const picks = [['Wizard', ['haste', 'slow', 'levitate', 'grease', 'cloud of daggers']], ['Cleric', ['aura of vitality', 'spare the dying', 'lesser restoration', 'dispel magic', 'warding bond']], ['Paladin', ['searing smite', 'wrathful smite', 'heroism', 'magic weapon']], ['Ranger', ['ensnaring strike', 'hail of thorns', 'swift quiver', 'zephyr strike']]];
    try {
      for (let seed = 1; seed <= 12; seed++) {
        const party = picks.map(([n, list]) => list.reduce((c, s) => BAN.give(c, s), R2.pc(n)));
        const ogres = R2.srd('Ogre'); ogres.count = 3;
        Tac.runDay({ players: party, encounters: [{ monsters: [ogres] }, { shortRest: true, monsters: [R2.srd('Mage'), R2.srd('Hill Giant')] }] }, { seed, record: seed % 3 === 0 });
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the new spells in four casters run: ' + err); }
}

} // part spells

/* forge.js and war-table.js need a page: tests/smoke.js runs every shipped script in a stand-in one and drives the start-up render,
   the importer, the day export, a War Table fight and odds run, the settings selects and a workspace reload (it is async, so it runs last) */
(!part('site') ? Promise.resolve() : require('./smoke.js').smoke().then(results => {
  section('Browser smoke test: the whole site loads in a stub page and its main flows run');
  results.forEach(r => check(r.ok, r.msg));
}, e => { section('Browser smoke test'); check(false, 'the smoke test itself threw: ' + ((e && e.stack) || e)); })).then(() => v2LearnHashes).then(h => {
  if (!h) return;
  section('Logs: learn hashes match tests/fixtures/hashes-learn.txt');
  const lines = s => s.replace(/\r/g, '').split('\n').filter(Boolean);
  if (h.err) check(false, 'the hash script failed: ' + h.err.message);
  else {
    const want = lines(fs.readFileSync(path.join(__dirname, 'fixtures', 'hashes-learn.txt'), 'utf8')), got = lines(h.out);
    const diff = want.filter((l, i) => got[i] !== l);
    check(want.length === got.length && !diff.length, `${diff.length} of ${want.length} lines differ (first: ${diff[0] || '-'}); regenerate with KNOW=learn node tests/play-hash.js > tests/fixtures/hashes-learn.txt if the change is on purpose`);
  }
}).then(() => {
  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
});
