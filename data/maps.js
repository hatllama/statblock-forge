/* Preset battle maps, offered on the War Table (Map tab) and the Forge's encounter page. DOM-free: tests/run.js loads it under Node.
   A preset is a starting distance and a list of shapes over the terrain model the War Table already paints
   (layout.terrain = { cells: { "x,y": { t?: 'wall' | 'difficult' | 'cover', h?: levels } } }; see js/engine/grid.js "terrain").
   Shape: [kind, x0, y0, x1, y1] (x1, y1 left out = one square), inclusive, counted from the map's centre (cx = floor(W / 2),
   cy = floor(H / 2)) and cut at the map's edge (-99 / 99 = to the edge). Shapes are drawn for MAP_BASE (24 x 16); on a bigger map
   they are stretched with it, each way on its own, so the preset fills the map (a lamp stays one square). Smaller maps are cut.
   kind: 'wall' | 'difficult' | 'cover' | 'open' (clear again) | a number (height in 5-ft steps, e.g. -4 = a 20-ft drop).
   Later shapes paint over earlier ones.
   Map features (docs/ai-v2.md "Map features") add to what a square already has instead of replacing it: 'fire' | 'acid' | 'lava' (a hazard),
   'fuel' (it burns), 'lamp' (a torch or brazier, 20 ft of bright light) | 'lamp30' (a lantern), 'lit-dark' | 'lit-dim' | 'lit-bright' | 'lit-sun'
   (the square's own light). A preset's `light` is the encounter Light it is meant for; picking it sets that too. */
const MAP_OVERLAY = {
  fire: { hz: 'fire' }, acid: { hz: 'acid' }, lava: { hz: 'lava' }, fuel: { fuel: 1 }, lamp: { lamp: 20 }, lamp30: { lamp: 30 },
  'lit-dark': { lit: 'dark' }, 'lit-dim': { lit: 'dim' }, 'lit-bright': { lit: 'bright' }, 'lit-sun': { lit: 'sun' },
};
/*
   Deployment (Sim.prototype.place) puts the party at x <= cx-4 and the foes at x >= cx+2 with a 30-ft start, rows about cy-4 … cy+3,
   so keep those squares mostly clear. Gaps creatures must pass are 4 squares wide (a Gargantuan body). */
const MAP_PRESETS = [
  { id: 'open', name: 'Open field', gapFt: 30, desc: 'Flat open ground, nothing to hide behind.', shapes: [] },
  { id: 'corridor', name: 'Corridor', gapFt: 30, desc: 'A hall 30 ft wide between solid walls, with two stacks of crates for cover.', shapes: [
    ['wall', -99, -99, 99, -4], ['wall', -99, 3, 99, 99],
    ['cover', -2, -3, -2, -2], ['cover', 0, 1, 0, 2],
  ] },
  { id: 'pillars', name: 'Pillared hall', gapFt: 30, desc: 'Stone pillars that block movement and sight, down the middle and along the flanks, with a 5-ft dais at the east end.', shapes: [
    ['wall', -2, -7, -1, -6], ['wall', -2, -1, -1, 0], ['wall', -2, 5, -1, 6],
    ['wall', -6, -7, -5, -6], ['wall', 3, -7, 4, -6], ['wall', -6, 5, -5, 6], ['wall', 3, 5, 4, 6],
    [1, 7, -3, 10, 2], [1, 6, -1, 6, 0],
  ] },
  { id: 'forest', name: 'Forest', gapFt: 30, desc: 'Tree trunks (walls), undergrowth (difficult ground) and fallen logs (cover), with a low ridge to the north and a gully to the south.', shapes: [
    [1, 1, -8, 6, -7], [1, 2, -6, 5, -5], [1, 3, -4, 4, -4], [-1, -7, 5, -4, 6], [-1, -5, 4, -3, 4], [-1, -3, 6, -1, 7],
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
  { id: 'dungeon', name: 'Dungeon rooms', gapFt: 30, desc: 'Two stone chambers joined by a 20-ft doorway, with overturned tables for cover, a 5-ft dais in the east chamber and a 10-ft pit in the west one.', shapes: [
    [1, 5, -2, 8, 1], [-2, -9, -7, -7, -5],
    ['wall', -99, -99, 99, -7], ['wall', -99, 6, 99, 99], ['wall', -99, -99, -11, 99], ['wall', 10, -99, 99, 99],
    ['wall', -1, -6, -1, 5], ['open', -1, -2, -1, 1],
    ['cover', -4, -5, -3, -5], ['cover', -4, 4, -3, 4], ['cover', 1, -5, 2, -5], ['cover', 1, 4, 2, 4],
    ['difficult', 6, -6, 9, -5], ['difficult', -10, 4, -7, 5],
  ] },
  { id: 'village', name: 'Burning village', gapFt: 30, desc: 'Cottages (walls) round a square of hay and thatch (fuel) with a burning cart in it: the fire spreads over the hay, and a fire spell sets it alight.', shapes: [
    ['wall', -8, -7, -5, -5], ['wall', 4, -7, 7, -5], ['wall', -3, 5, 0, 7], ['wall', 5, 5, 8, 7],
    ['fuel', -2, -6, 3, -2], ['fuel', -1, 2, 4, 4], ['fuel', -12, 3, -8, 5], ['fuel', 6, -2, 9, 0],
    ['fire', 0, -4, 1, -4], ['cover', 3, -1, 3, 0], ['difficult', -2, 0, -1, 1],
  ] },
  { id: 'crypt', name: 'Torchlit crypt', gapFt: 30, light: 'dark', desc: 'A dark crypt lit by four braziers and a lantern on the altar, which stands on a 5-ft dais over a sunken burial floor; stone pillars and sarcophagi (cover). Picking it sets the light to Dark.', shapes: [
    [1, -3, -6, 3, -5], [1, -2, -4, 2, -4], [-1, -5, 3, 1, 5],
    ['wall', -99, -99, 99, -7], ['wall', -99, 6, 99, 99],
    ['wall', -2, -5, -1, -4], ['wall', -2, 3, -1, 4], ['wall', 4, -5, 5, -4], ['wall', 4, 3, 5, 4],
    ['cover', 1, -1, 1, 0], ['cover', -6, -5, -5, -5], ['cover', 7, 4, 8, 4],
    ['lamp', -6, -2], ['lamp', -6, 1], ['lamp', 6, -2], ['lamp', 6, 1], ['lamp30', 0, -6],
  ] },
  { id: 'lava', name: 'Lava cavern', gapFt: 30, light: 'dark', desc: 'A river of lava (10d10 fire to whoever steps in, and it glows) across a dark cave, crossed by two rock bridges 15 ft wide, with a rock ledge 5 ft up on each side. Picking it sets the light to Dark.', shapes: [
    ['wall', -99, -99, 99, -8], ['wall', -99, 7, 99, 99], ['wall', -6, -7, -4, -7], ['wall', 5, 6, 8, 6],
    [1, -12, -7, -8, -5], [1, -12, -4, -10, -4], [1, 8, 3, 11, 5], [1, 10, 2, 11, 2],
    [-1, -1, -99, 0, 99], ['lava', -1, -99, 0, 99],['open', -1, -5, 0, -3], ['open', -1, 2, 0, 4],
    ['cover', -3, -4, -3, -4], ['cover', 2, 3, 2, 3], ['difficult', 3, -7, 6, -6],
  ] },
  { id: 'hill', name: 'Hilltop', gapFt: 40, desc: 'A hill between the two sides: a 5-ft slope up to a 10-ft crest, with boulders (cover) on top. Whoever holds it sees and shoots down.', shapes: [
    [1, -3, -4, 3, 3], [1, -2, -5, 1, -5], [1, -4, -2, -4, 1], [1, 4, -1, 4, 2], [1, -1, 4, 2, 4],
    [2, -1, -2, 1, 1], [2, 2, -1, 2, 0], [2, 0, 2, 1, 2], ['cover', -1, -2, -1, -1], ['cover', 1, 0, 1, 1],
    ['difficult', -6, -7, -4, -5], ['difficult', 5, 4, 7, 6], ['cover', -8, 4, -8, 5],
  ] },
  { id: 'marsh', name: 'Acid marsh', gapFt: 30, desc: 'Sucking mud (difficult ground) with sunken pools of acid (4d10 acid to whoever steps in), reed banks (cover) and two dry hummocks 5 ft up.', shapes: [
    [1, -6, 3, -5, 5], [1, -4, 4, -4, 4], [1, 5, -4, 7, -2], [1, 6, -1, 6, -1],
    [-1, -1, -4, 0, -3], [-1, 1, 2, 2, 3], [-1, -3, 5, -2, 6], [-1, 3, -7, 4, -6],
    ['difficult', -3, -7, 4, 6],['difficult', -9, -7, -7, -5], ['difficult', 8, 4, 10, 6],
    ['acid', -1, -4, 0, -3], ['acid', 1, 2, 2, 3], ['acid', -3, 5, -2, 6], ['acid', 3, -7, 4, -6],
    ['cover', -2, -1, -2, 0], ['cover', 3, -2, 3, -1],
  ] },
  { id: 'camp', name: 'Night camp', gapFt: 30, light: 'dark', desc: 'The party\'s camp in a dark wood: a campfire that burns all night (fire, and light round it), trees (walls), and the foes coming out of the dark, with a rise behind the camp, a ridge to the north-east and a dell to the south. Picking it sets the light to Dark.', shapes: [
    [1, -12, -8, -9, -5], [1, -8, -8, -8, -7], [1, 5, -8, 11, -7], [1, 7, -6, 10, -6], [-1, -3, 3, -1, 5], [-1, 0, 4, 0, 4],
    ['fire', -9, -1, -9, -1], ['cover', -11, 2, -10, 2],
    ['wall', -2, -3], ['wall', -1, 2], ['wall', 1, -6], ['wall', 0, 5], ['wall', -5, -6], ['wall', -5, 5],
    ['wall', 3, -4], ['wall', 4, 4], ['wall', 7, -2], ['wall', 8, 2], ['wall', 10, -5], ['wall', -12, -5],
    ['difficult', 2, -1, 3, 0], ['difficult', 5, 5, 7, 6], ['difficult', -3, 0, -3, 1],
  ] },
  { id: 'ruins', name: 'Ruined keep', gapFt: 30, desc: 'A broken courtyard: wall stubs with wide gaps, a fallen column (cover) and rubble (difficult) in the middle, the remains of a rampart walk 5 and 10 ft up and an open cellar.', shapes: [
    [1, -8, -6, -4, -5], [2, -8, -6, -7, -6], [1, 3, 4, 7, 5], [2, 6, 5, 7, 5], [-2, 4, -5, 6, -4],
    ['wall', -9, -7, -3, -7], ['wall', 2, -7, 8, -7], ['wall', -9, 6, -5, 6], ['wall', 0, 6, 8, 6],
    ['wall', -9, -6, -9, -5], ['wall', -9, 4, -9, 5], ['wall', 8, -6, 8, -5], ['wall', 8, 4, 8, 5],
    ['difficult', -2, -1, 1, 1], ['cover', -5, -3, -5, -2], ['cover', 4, 1, 4, 2], ['cover', -6, 4, -5, 4], ['wall', -1, -5], ['wall', 2, 4],
  ] },
  { id: 'ford', name: 'River ford', gapFt: 30, desc: 'A river of slow shallows (difficult ground), 5 ft below its banks, across the middle with stepping stones (open) and boulders (cover) on both banks.', shapes: [
    [-1, -2, -99, 1, 99], ['difficult', -2, -99, 1, 99],['open', -2, -5, 1, -3], ['open', -2, 1, 1, 3],
    ['cover', -5, -3, -5, -2], ['cover', 4, 2, 4, 3], ['cover', -7, 3, -6, 3], ['cover', 6, -4, 7, -4], ['wall', -4, -7], ['wall', 3, 6],
  ] },
  { id: 'canyon', name: 'Narrow canyon', gapFt: 30, desc: 'Sheer rock walls 40 ft apart with a pinch point 20 ft wide in the middle, and rockfall (cover) on both sides of it, and rock shelves 5 and 10 ft up along the walls.', shapes: [
    ['wall', -99, -99, 99, -6], ['wall', -99, 5, 99, 99],
    [1, -10, -5, -3, -4], [2, -7, -5, -3, -5], [1, 2, 3, 9, 4], [2, 2, 4, 6, 4],
    ['wall', -2, -5, 1, -4], ['wall', -2, 3, 1, 4], ['cover', -6, -3, -6, -2], ['cover', 5, 1, 5, 2], ['difficult', -9, 2, -7, 4], ['difficult', 7, -4, 9, -2],
  ] },
  { id: 'terraces', name: 'Terraced slopes', gapFt: 30, desc: 'A low valley between two stepped banks, 5 ft then 10 ft high on each side, with boulders (cover) on the steps and scree (difficult) in the valley.', shapes: [
    [1, -99, -99, -7, 99], [2, -99, -99, -11, 99], [1, 6, -99, 99, 99], [2, 10, -99, 99, 99],
    ['cover', -9, -3, -9, -2], ['cover', 8, 2, 8, 3], ['difficult', -1, -7, 1, -5], ['difficult', -1, 4, 1, 6],
  ] },
  { id: 'ship', name: 'Ship\'s deck', gapFt: 30, desc: 'A wooden deck between the rails, with two masts (walls), crate stacks (cover) and a hatch (difficult) amidships, between raised fore and aft decks 5 ft up.', shapes: [
    [1, -12, -7, -9, 5], [1, 9, -7, 11, 5],
    ['wall', -99, -99, 99, -7], ['wall', -99, 6, 99, 99], ['wall', -99, -99, -13, 99], ['wall', 12, -99, 99, 99],
    ['wall', -7, -1, -6, 0], ['wall', 6, -1, 7, 0], ['cover', -3, -5, -2, -5], ['cover', 1, 4, 2, 4], ['cover', -10, 3, -9, 3], ['cover', 9, -5, 10, -5], ['difficult', 0, -1, 1, 0],
  ] },
];

/* The map sizes the War Table offers (squares), smallest first, and the size the preset shapes are drawn for. */
const MAP_SIZES = ['20x14', '24x16', '30x20', '36x24', '44x30'];
const MAP_BASE = [24, 16];
const MAP_SIDE = { Large: 2, Huge: 3, Gargantuan: 4 };      // the squares a body is on a side (FOOT in js/engine/base.js)
const MAP_ROOM = 14;       // squares of map per square of body, both sides together
const MAP_ROWS = 6;        // rows of map per square of the biggest body's side: it needs room to stand and to turn

/* The smallest offered map size that fits an encounter: both sides' bodies at MAP_ROOM squares of map each, and MAP_ROWS rows per
   square of the biggest body's side. `day` is a day object ({ players, encounters }); `enc` an index, or left out for the biggest need
   of the day (the map size is one setting for the whole day). Counts a party member or monster `count` times, an unknown size as Medium. */
function mapSizeFor(day, enc){
  const bodies = list => { let area = 0, side = 1; (list || []).forEach(c => { const n = Math.max(1, Math.floor(+c.count) || 1), s = MAP_SIDE[c.size] || 1; area += n * s * s; side = Math.max(side, s); }); return { area, side }; };
  const need = (i) => {
    const p = bodies(day && day.players), f = bodies(day && day.encounters && day.encounters[i] && day.encounters[i].monsters);
    return { area: (p.area + f.area) * MAP_ROOM, rows: Math.max(p.side, f.side) * MAP_ROWS };
  };
  const idx = enc === undefined ? ((day && day.encounters) || []).map((e, i) => i) : [enc];
  let area = 0, rows = 0;
  (idx.length ? idx : [0]).forEach(i => { const n = need(i); area = Math.max(area, n.area); rows = Math.max(rows, n.rows); });
  for(const s of MAP_SIZES){ const [w, h] = s.split('x').map(Number); if(w * h >= area && h >= rows) return s; }
  return MAP_SIZES[MAP_SIZES.length - 1];
}

/* the terrain cells a preset paints on a W x H map */
function mapPresetCells(preset, W, H){
  const cx = Math.floor(W / 2), cy = Math.floor(H / 2), cells = {};
  // a bigger map stretches the shapes: square edge e (from the centre) moves to round(e * f), so shapes that touch still touch,
  // none overlap that did not, and gaps only get wider
  const fx = Math.max(1, W / MAP_BASE[0]), fy = Math.max(1, H / MAP_BASE[1]);
  const span = (a, b, f, one) => { let lo = Math.round(a * f), hi = Math.round((b + 1) * f) - 1; if(one) lo = hi = Math.floor((lo + hi) / 2); return [lo, hi]; };
  for(const s of preset.shapes){
    const kind = s[0], lamp = kind === 'lamp' || kind === 'lamp30';
    const [x0, x1] = span(s[1], s.length > 3 ? s[3] : s[1], fx, lamp), [y0, y1] = span(s[2], s.length > 4 ? s[4] : s[2], fy, lamp);
    for(let y = Math.max(0, cy + y0); y <= Math.min(H - 1, cy + y1); y++){
      for(let x = Math.max(0, cx + x0); x <= Math.min(W - 1, cx + x1); x++){
        const k = x + ',' + y;
        if(kind === 'open') delete cells[k];
        else if(MAP_OVERLAY[kind]) cells[k] = Object.assign({}, cells[k] || {}, MAP_OVERLAY[kind]);
        // a height keeps what stands there, and a wall, rubble or cover keeps the ground's height ('open' clears both)
        else cells[k] = Object.assign({}, cells[k] || {}, typeof kind === 'number' ? { h: kind } : { t: kind });
      }
    }
  }
  return cells;
}

/* the id of the preset a terrain is exactly, on a W x H map; '' when it is none of them (painted by hand) */
function mapPresetMatch(terrain, W, H){
  const cells = (terrain && terrain.cells) || {};
  const sig = c => Object.keys(c).sort().map(k => k + ':' + (c[k].t || '') + ':' + (c[k].h || 0) + ':' + (c[k].hz || '') + ':' + (c[k].fuel ? 1 : '') + ':' + (c[k].lamp || '') + ':' + (c[k].lit || '')).join(';');
  const mine = sig(cells);
  const hit = MAP_PRESETS.find(p => sig(mapPresetCells(p, W, H)) === mine);
  return hit ? hit.id : '';
}
