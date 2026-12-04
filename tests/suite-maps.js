/* Preset maps (parts maps0, maps1, maps2). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { cells, FOOT_SIDE } = require('./lib-rules.js');

// the presets are dealt out over three parts (preset i goes to maps<i % 3>); the checks on the whole list run in maps0
if (part('maps0') ||part('maps1') || part('maps2')) {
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
