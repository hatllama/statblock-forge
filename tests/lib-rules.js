/* The walled test map and the rule checks one recorded fight must pass (shared by several suite files). */
'use strict';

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

module.exports = { cells, isWall, walled, INCAP, FOOT_SIDE, scanRules };
