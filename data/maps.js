/* Preset battle maps, offered on the War Table (Map tab) and the Forge's encounter page. DOM-free: tests/run.js loads it under Node.
   A preset is a starting distance and a list of shapes over the terrain model the War Table already paints
   (layout.terrain = { cells: { "x,y": { t?: 'wall' | 'difficult' | 'cover', h?: levels } } }; see js/engine/grid.js "terrain").
   Shape: [kind, x0, y0, x1, y1] (x1, y1 left out = one square), inclusive, counted from the map's centre (cx = floor(W / 2),
   cy = floor(H / 2)) and cut at the map's edge, so one preset fits every map size (-99 / 99 = to the edge).
   kind: 'wall' | 'difficult' | 'cover' | 'open' (clear again) | a number (height in 5-ft steps, e.g. -4 = a 20-ft drop).
   Later shapes paint over earlier ones.
   Deployment (Sim.prototype.place) puts the party at x <= cx-4 and the foes at x >= cx+2 with a 30-ft start, rows about cy-4 … cy+3,
   so keep those squares mostly clear. Gaps creatures must pass are 4 squares wide (a Gargantuan body). */
const MAP_PRESETS = [
  { id: 'open', name: 'Open field', gapFt: 30, desc: 'Flat open ground, nothing to hide behind.', shapes: [] },
  { id: 'corridor', name: 'Corridor', gapFt: 30, desc: 'A hall 30 ft wide between solid walls, with two stacks of crates for cover.', shapes: [
    ['wall', -99, -99, 99, -4], ['wall', -99, 3, 99, 99],
    ['cover', -2, -3, -2, -2], ['cover', 0, 1, 0, 2],
  ] },
  { id: 'pillars', name: 'Pillared hall', gapFt: 30, desc: 'Stone pillars that block movement and sight, down the middle and along the flanks.', shapes: [
    ['wall', -2, -7, -1, -6], ['wall', -2, -1, -1, 0], ['wall', -2, 5, -1, 6],
    ['wall', -6, -7, -5, -6], ['wall', 3, -7, 4, -6], ['wall', -6, 5, -5, 6], ['wall', 3, 5, 4, 6],
  ] },
  { id: 'forest', name: 'Forest', gapFt: 30, desc: 'Tree trunks (walls), undergrowth (difficult ground) and fallen logs (cover).', shapes: [
    ['difficult', -3, -6, -1, -4], ['difficult', 0, 0, 1, 2], ['difficult', -2, 4, 0, 5], ['difficult', 4, -3, 5, -2],
    ['difficult', -10, 2, -9, 4], ['difficult', 8, -6, 9, -4],
    ['cover', -3, -1, -3, 0], ['cover', 0, -3, 1, -3], ['cover', 1, 4, 2, 4], ['cover', -7, -6, -6, -6], ['cover', 5, 1, 5, 2],
    ['wall', -2, -3], ['wall', -1, 1], ['wall', -3, 3], ['wall', 1, -6], ['wall', 0, 6], ['wall', -5, -5], ['wall', -5, 5],
    ['wall', 3, -5], ['wall', 4, 5], ['wall', -9, -3], ['wall', -11, 0], ['wall', 7, -2], ['wall', 8, 3], ['wall', 10, -1],
  ] },
  { id: 'chasm', name: 'Bridge over a chasm', gapFt: 30, desc: 'A 20-ft deep chasm crossed by one 20-ft wide bridge. Climbing in or out takes a climb speed or an Athletics check; flyers cross freely.', shapes: [
    [-4, -2, -99, 0, 99], ['open', -2, -2, 0, 1],
    ['cover', -3, -4, -3, -3], ['cover', 1, 2, 1, 3],
  ] },
  { id: 'dungeon', name: 'Dungeon rooms', gapFt: 30, desc: 'Two stone chambers joined by a 20-ft doorway, with overturned tables for cover.', shapes: [
    ['wall', -99, -99, 99, -7], ['wall', -99, 6, 99, 99], ['wall', -99, -99, -11, 99], ['wall', 10, -99, 99, 99],
    ['wall', -1, -6, -1, 5], ['open', -1, -2, -1, 1],
    ['cover', -4, -5, -3, -5], ['cover', -4, 4, -3, 4], ['cover', 1, -5, 2, -5], ['cover', 1, 4, 2, 4],
    ['difficult', 6, -6, 9, -5], ['difficult', -10, 4, -7, 5],
  ] },
];

/* the terrain cells a preset paints on a W x H map */
function mapPresetCells(preset, W, H){
  const cx = Math.floor(W / 2), cy = Math.floor(H / 2), cells = {};
  for(const s of preset.shapes){
    const kind = s[0], x0 = s[1], y0 = s[2], x1 = s.length > 3 ? s[3] : x0, y1 = s.length > 4 ? s[4] : y0;
    for(let y = Math.max(0, cy + y0); y <= Math.min(H - 1, cy + y1); y++){
      for(let x = Math.max(0, cx + x0); x <= Math.min(W - 1, cx + x1); x++){
        const k = x + ',' + y;
        if(kind === 'open') delete cells[k];
        else cells[k] = typeof kind === 'number' ? { h: kind } : { t: kind };
      }
    }
  }
  return cells;
}

/* the id of the preset a terrain is exactly, on a W x H map; '' when it is none of them (painted by hand) */
function mapPresetMatch(terrain, W, H){
  const cells = (terrain && terrain.cells) || {};
  const sig = c => Object.keys(c).sort().map(k => k + ':' + (c[k].t || '') + ':' + (c[k].h || 0)).join(';');
  const mine = sig(cells);
  const hit = MAP_PRESETS.find(p => sig(mapPresetCells(p, W, H)) === mine);
  return hit ? hit.id : '';
}
