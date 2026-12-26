/* ---------------------------------------------------------
   PARTY UPDATE — a release that rebuilds a built-in character must not lose the user's edits to it.
   A saved workspace keeps, for each edited built-in member, the stock it was edited from (partyBase). On a newer
   release an untouched member is swapped for the new one; an edited one is merged field by field: what the user
   changed stays, everything else takes the new version. Saves from before partyBase are known to be untouched only
   when they match a stock version ever shipped (PARTY_PRINTS); anything else is kept exactly as it is.
   DOM-free: tests/run.js loads it under Node.
--------------------------------------------------------- */
const PARTY_SKIP = { _warnings: true, _notes: true, _unread: true, savedAt: true };

/* the same data whatever order its keys were written in */
function partyCanon(v){
  if(Array.isArray(v)) return v.map(partyCanon);
  if(!v || typeof v !== 'object') return v;
  const out = {};
  Object.keys(v).sort().forEach(k=>{ if(!PARTY_SKIP[k] && v[k] !== undefined) out[k] = partyCanon(v[k]); });
  return out;
}
const partySame = (a, b) => JSON.stringify(partyCanon(a)) === JSON.stringify(partyCanon(b));
const partyCopy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const partyIsObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const partyIsList = v => Array.isArray(v) && v.length > 0 && v.every(x=>partyIsObj(x) && x.id !== undefined);

/* a short fingerprint of a member. The combat style is left out: it is a setting of the user's that every update carries over */
function partyPrint(c){
  const x = partyCopy(c);
  if(x && x.ext) delete x.ext.aiProfile;
  const s = JSON.stringify(partyCanon(x));
  let h = 0x811c9dc5;
  for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16) + '.' + s.length;
}

/* three-way merge: base is what the user started from, mine what they have, fresh the new version. Where both changed the
   same thing, the user's stays and `clash` gets its name */
function partyMerge(base, mine, fresh, label, clash){
  if(partySame(mine, base)) return partyCopy(fresh);
  if(partySame(fresh, base) || partySame(mine, fresh)) return partyCopy(mine);
  if(partyIsObj(mine) && partyIsObj(fresh)){
    const b = partyIsObj(base) ? base : {}, out = {};
    new Set(Object.keys(fresh).concat(Object.keys(mine))).forEach(k=>{
      const v = partyMerge(b[k], mine[k], fresh[k], label ? label + ' ' + k : k, clash);
      if(v !== undefined) out[k] = v;
    });
    return out;
  }
  if(Array.isArray(mine) && Array.isArray(fresh) && (partyIsList(mine) || partyIsList(fresh))) return partyMergeList(Array.isArray(base) ? base : [], mine, fresh, clash);
  clash.push(label);
  return partyCopy(mine);
}
/* actions and spells: matched by name between the two stock versions (a rebuild may renumber them), by id between the
   user's copy and the stock it came from (the user may rename) */
function partyMergeList(base, mine, fresh, clash){
  const from = new Map();                            // fresh item → the base item it was
  const taken = new Set();
  fresh.forEach(f=>{ const b = base.find(x=>!taken.has(x) && x.name === f.name); if(b){ from.set(f, b); taken.add(b); } });
  fresh.forEach(f=>{ if(from.has(f)) return; const b = base.find(x=>!taken.has(x) && x.id === f.id); if(b){ from.set(f, b); taken.add(b); } });
  const out = [], used = new Set();
  fresh.forEach(f=>{
    const b = from.get(f);
    if(!b){ out.push(partyCopy(f)); return; }         // new in this version
    const m = mine.find(x=>!used.has(x) && x.id === b.id);
    if(!m) return;                                   // the user removed it: it stays removed
    used.add(m);
    out.push(partyMerge(b, m, f, b.name, clash));
  });
  mine.forEach(m=>{
    if(used.has(m)) return;
    const b = base.find(x=>x.id === m.id);
    if(b && !taken.has(b)){                          // the new version dropped it
      if(partySame(m, b)) return;
      clash.push(m.name + ' (no longer in the new version)');
    }
    out.push(partyCopy(m));                          // the user's own, or one they had edited
  });
  const ids = new Set();
  out.forEach(a=>{ while(ids.has(a.id)) a.id += '-mine'; ids.add(a.id); });
  return out;
}

/* one built-in member a release rebuilt. base: the stock recorded with the save; tracked: the save records bases at all;
   known: prints of every stock version shipped before. → { player, how: 'replaced' | 'merged' | 'kept', clash } */
function partyUpdateMember(saved, base, fresh, tracked, known){
  const print = partyPrint(saved);
  const untouched = print === partyPrint(fresh) || (tracked ? !base || print === partyPrint(base) : (known || []).includes(print));
  if(untouched){
    const player = partyCopy(fresh), style = saved.ext && saved.ext.aiProfile;
    if(style !== undefined){ player.ext = player.ext || {}; player.ext.aiProfile = partyCopy(style); }
    return { player, how: 'replaced', clash: [] };
  }
  if(!base) return { player: saved, how: 'kept', clash: [] };
  const clash = [];
  return { player: partyMerge(base, saved, fresh, '', clash), how: 'merged', clash };
}

/* what a save records: for each member that is a built-in one and no longer as shipped, the stock it was edited from */
function partyBases(players, stock, known){
  const out = {};
  players.forEach(p=>{
    const s = stock.find(x=>x.id === p.id);
    if(!s) return;
    const print = partyPrint(p);
    if(print !== partyPrint(s) && !(known[p.id] || []).includes(print)) out[p.id] = s;
  });
  return out;
}

/* every stock version of the six default members shipped before saves recorded their base (tools/party-prints.js).
   Frozen: saves made from now on carry partyBase, so nothing is added here after this list */
const PARTY_PRINTS = {
  'c5-fighter': ['9e4fc6e3.1567', '82c9389d.1552', '3a963cd.1513'],
  'c5-paladin': ['4ebfebce.3002', 'd4e305c7.2931', '173043f7.2839', '2a0cf923.2824', '6b05eccc.2785', 'e919ae42.2772'],
  'c5-cleric': ['c0f7ed4e.4503', '72e3d9b1.4419', '5c2e27d3.4406', '743b5e92.4406', 'bd98c218.4391', 'e8a70e6.4353', '7a1e0aef.4166', 'd8e5878.4121'],
  'c5-wizard': ['b3aeefea.3624', 'd436211f.3607', 'b160fa00.3592', 'f0acdf66.3580', '521a31ea.3542'],
  'c5-rogue': ['3a53b484.1779', 'f2e59e09.1764', '4b6980bf.1726', 'f449df16.1696'],
  'c5-bard': ['e5567c36.4075', 'ae2664e5.4064', '4dd86278.3999', '8883e5e9.3999', '5df2e99e.3984', '7edebb20.3946'],
};
