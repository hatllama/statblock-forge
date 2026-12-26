/* Swapping sides: a party member becomes an enemy of one encounter, or an enemy joins the party. No DOM here.
   The engine already tells the sides apart by which list a creature is in (death saves, the AI, short rests,
   Grapple/Shove), so a swap moves the creature and changes only what the other list needs. Every change is written
   down in ext.swap, and moving back undoes it (unless the field was edited since).
     ext.swap = { from: 'party'|'foes', enc, at, id, ch: { field: [was, set] }, hadExt }   (null = the field was absent) */
const SWAP_HIT_DIE = { Tiny: 4, Small: 6, Medium: 8, Large: 10, Huge: 12, Gargantuan: 20 };
const swapCopy = x => x === undefined ? null : JSON.parse(JSON.stringify(x));
/* JSON with sorted keys, to compare two creatures whatever order their fields were written in */
function swapStable(x){
  if(Array.isArray(x)) return '[' + x.map(swapStable).join(',') + ']';
  if(x && typeof x === 'object') return '{' + Object.keys(x).filter(k=>x[k] !== undefined).sort().map(k=>JSON.stringify(k) + ':' + swapStable(x[k])).join(',') + '}';
  return JSON.stringify(x);
}
function swapGet(c, f){ return f.indexOf('ext.') === 0 ? (c.ext || {})[f.slice(4)] : c[f]; }
function swapPut(c, f, v){
  const ext = f.indexOf('ext.') === 0, k = ext ? f.slice(4) : f;
  if(ext){ if(v !== null) c.ext = c.ext || {}; else if(!c.ext) return; }
  const o = ext ? c.ext : c;
  if(v === null) delete o[k]; else o[k] = swapCopy(v);
}
/* the Hit Dice a monster's hit points suggest: its size's die, so that count × (average + Con save) is about its HP.
   Without them the War Table's short rest would heal it to full. */
function swapHitDice(c){
  const die = SWAP_HIT_DIE[(c.ext && c.ext.size) || 'Medium'] || 8;
  const sv = c.ext && c.ext.saves, con = sv && typeof sv.con === 'number' ? Math.max(0, Math.round(sv.con)) : 0;
  return { die, count: Math.max(1, Math.round((+c.hp || 1) / ((die + 1) / 2 + con))), con };
}
/* what the other side needs changed on creature c: { field: new value, or null to take it off } */
function swapChanges(c, to, taken){
  const ch = {};
  if(to === 'foes'){
    if(c.mode === 'player') ch.mode = 'custom';
    if(!c.type) ch.type = 'humanoid';
    if(typeof c.count !== 'number') ch.count = 1;
  } else {
    if(c.mode !== 'player') ch.mode = 'player';
    if(c.count !== 1) ch.count = 1;
    if(c.ext && c.ext.rides) ch['ext.rides'] = null;     // its mount stays in the encounter
    if(!c.class && !(c.ext && c.ext.hitDice)) ch['ext.hitDice'] = swapHitDice(c);
    const name = c.name || 'Creature';
    if(taken.indexOf(name) >= 0){ let n = 2; while(taken.indexOf(name + ' ' + n) >= 0) n++; ch.name = name + ' ' + n; }
  }
  return ch;
}
/* c (a copy the caller owns) turned into a creature of side `to`. A creature going back where it came from gets its
   recorded changes undone; any other gets the new side's changes, written down. Returns { c, back: the record undone, or null }. */
function swapConvert(c, to, taken, origin){
  const rec = c.ext && c.ext.swap;
  if(rec && rec.from === to){
    delete c.ext.swap;
    Object.keys(rec.ch || {}).forEach(f=>{
      const was = rec.ch[f][0], set = rec.ch[f][1];
      if(swapStable(swapCopy(swapGet(c, f))) === swapStable(set)) swapPut(c, f, was);
    });
    if(!rec.hadExt && c.ext && !Object.keys(c.ext).length) delete c.ext;
    if(to === 'party' && taken.indexOf(c.name) >= 0){ let n = 2; while(taken.indexOf(c.name + ' ' + n) >= 0) n++; c.name += ' ' + n; }
    return { c, back: rec };
  }
  const hadExt = !!c.ext, ch = swapChanges(c, to, taken), log = {};
  Object.keys(ch).forEach(f=>{ log[f] = [swapCopy(swapGet(c, f)), swapCopy(ch[f])]; swapPut(c, f, ch[f]); });
  c.ext = c.ext || {};
  c.ext.swap = Object.assign({ ch: log, hadExt }, origin);
  return { c, back: null };
}
const swapClean = c => { const { _warnings, _notes, _unread, ...rest } = c; return swapCopy(rest); };

/* party member pi becomes an enemy in encounter ei of `encs`. Returns { i: its index there } or null.
   An enemy identical to the one coming back takes it into its count. */
function swapToFoes(party, encs, pi, ei, newId){
  const p = party[pi], enc = encs[ei];
  if(!p || !enc) return null;
  const made = swapConvert(swapClean(p), 'foes', [], { from: 'party', at: pi, id: p.id }), c = made.c, list = enc.monsters;
  party.splice(pi, 1);
  if(made.back){
    const bare = m => { const { id, count, ...rest } = swapClean(m); return swapStable(rest); };
    const twin = list.findIndex(m => bare(m) === bare(c));
    if(twin >= 0){ list[twin].count = (list[twin].count || 1) + (c.count || 1); return { i: twin }; }
    if(made.back.id && !list.some(m => m.id === made.back.id)) c.id = made.back.id;
  }
  if(list.some(m => m.id === c.id)) c.id = newId();
  const at = made.back && made.back.at >= 0 ? Math.min(made.back.at, list.length) : list.length;
  list.splice(at, 0, c);
  return { i: at };
}
/* one of monster mi of encounter ei joins the party (a group of several loses one). Returns { i: its index in the party } or null. */
function swapToParty(party, encs, ei, mi, newId){
  const enc = encs[ei], m = enc && enc.monsters[mi];
  if(!m) return null;
  const n = m.count || 1, src = swapClean(m);
  if(n > 1) src.count = 1;
  const made = swapConvert(src, 'party', party.map(p => p.name), { from: 'foes', enc: ei, at: mi, id: m.id }), c = made.c;
  if(n > 1){ m.count = n - 1; c.id = newId(); }
  else enc.monsters.splice(mi, 1);
  if(made.back && made.back.id && !party.some(p => p.id === made.back.id)) c.id = made.back.id;
  if(party.some(p => p.id === c.id)) c.id = newId();
  const at = made.back && made.back.at >= 0 ? Math.min(made.back.at, party.length) : party.length;
  party.splice(at, 0, c);
  return { i: at };
}
/* the encounter a party member's "move to enemies" goes to: the one it came from, else the current one */
function swapTarget(c, encs, current){
  const rec = c.ext && c.ext.swap;
  return rec && rec.from === 'foes' && encs[rec.enc] ? rec.enc : current;
}
/* what changes for a creature that is on the other side now, in words; '' for one that never moved */
function swapNote(c, pc){
  const rec = c.ext && c.ext.swap;
  if(!rec || rec.from !== (pc ? 'foes' : 'party')) return '';
  const out = [];
  if(pc){
    out.push('Moved from the enemies. In the party it makes death saves, plays the party\'s AI and knowledge settings, can Grapple and Shove, and keeps its wounds and spent uses between fights.');
    if(rec.ch['ext.hitDice']) out.push('Its Hit Dice for short rests are estimated from its size and HP; a day file does not keep them, so after loading one a short rest heals it fully.');
    if(!c.class) out.push('It has no class or level.');
    if(rec.ch['ext.rides']) out.push('It left its mount behind.');
  } else {
    out.push('Moved from the party. As an enemy it dies at 0 HP, thinks as its Smartness says, is fresh in its one encounter and casts no pre-fight buffs.');
    if(c.ext.companion) out.push('Its companion is not brought: only party members get one.');
  }
  out.push('Moving it back undoes the swap.');
  return out.join(' ');
}
