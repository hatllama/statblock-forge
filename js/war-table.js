/* =====================================================================
   WAR TABLE UI — the tactical grid view: board, terrain painting, token inspector, odds runs, replay.
   Load order: last, after the engine files (js/engine/); uses the Forge's renderParty/renderMonsters/renderPartyBar
   and the TacEngine global. Uses the DOM; the Node tests only load it in a stub page (tests/run.js, "Browser smoke test").
   Contents (grep the banner text, in file order):
     - persistence (Claude storage, or the browser), state, encounter tabs
     - board, token inspector, setup mode, terrain
     - running the odds, replay, tactical stats, wiring
   ===================================================================== */
(function(){
'use strict';

const CELL = 36;
const SETUP_LABEL = '<b>Setup</b>: drag tokens to place them, click one to inspect it';
const SLOT_NAMES = {0:'action',1:'bonus',2:'legendary',3:'lair',4:'reaction',5:'other',6:'other','-1':'on 0 HP','-2':'on kill','-3':'pre-fight'};

/* ---------------- persistence (Claude storage, or the browser) ---------------- */
const SAVE_KEY = 'war-table-v1';
const store = {
  kind: (typeof window.storage !== 'undefined' && window.storage && typeof window.storage.get === 'function') ? 'claude'
      : (()=>{ try{ localStorage.setItem('__t','1'); localStorage.removeItem('__t'); return 'local'; }catch(e){ return 'none'; } })(),
  async get(){ if(this.kind==='claude'){ try{ const r = await window.storage.get(SAVE_KEY,false); return r ? r.value : null; }catch(e){ return null; } }
               if(this.kind==='local'){ try{ return localStorage.getItem(SAVE_KEY); }catch(e){ return null; } } return null; },
  async set(v){ if(this.kind==='claude'){ const r = await window.storage.set(SAVE_KEY,v,false); if(!r) throw new Error('refused'); return; }
                if(this.kind==='local'){ localStorage.setItem(SAVE_KEY,v); return; } throw new Error('none'); },
};
let saveTimer = null, ready = false;
function scheduleSave(){
  if(!ready) return;
  const el = document.getElementById('wt-saveStatus');
  if(store.kind === 'none'){ el.textContent = 'Not saving here'; return; }
  el.className = 'save'; el.textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 500);
}
async function saveNow(){
  const el = document.getElementById('wt-saveStatus');
  clearTimeout(saveTimer); saveTimer = null;
  try{ await store.set(JSON.stringify({ layouts: S.layouts, settings: S.settings, enc: S.enc }));
       el.className = 'save ok'; el.textContent = '✓ Saved'; }
  catch(e){ el.textContent = 'Save failed'; }
}
// the tab closed or put away before the timer ran: save what is still waiting (as in forge.js)
window.addEventListener('pagehide', ()=>{ if(saveTimer) saveNow(); });
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden' && saveTimer) saveNow(); });

/* ---------------- state ---------------- */
const S = {
  // the day is the Forge's own party and encounters, live
  get day(){ return { name: (document.getElementById('dayNameInput') || {}).value || 'Adventuring Day', players: PARTY_PLAYERS, encounters: encounters }; },
  enc: 0,
  layouts: {},                       // encIndex -> { gapFt, positions: {key:{x,y}} }
  settings: { surprise: '2024', escape: 'smart', runs: 500, map: '24x16', tpkKills: false, climbDC: 10, knowParty: 'learn', knowFoes: 'open', morale: 'off', seed: 1, randomSeed: false, settingsVer: 2 },
  mode: 'setup',
  odds: {},                          // encIndex -> summary
  replay: null,                      // { events, frames, units, idx }
};
const W = () => +S.settings.map.split('x')[0];
const H = () => +S.settings.map.split('x')[1];
const realEncounters = () => (S.day.encounters || []).map((e,i)=>({e,i})).filter(x=>x.e.monsters && x.e.monsters.length);
const layoutFor = i => (S.layouts[i] = S.layouts[i] || { gapFt: 30, positions: {} });
const simOpts = () => ({ width: W(), height: H(), surpriseRules: S.settings.surprise, escapePolicy: S.settings.escape, tpkKills: !!S.settings.tpkKills, prefightBuffs: S.settings.prefightBuffs !== false, mageArmor: S.settings.mageArmor !== false,
  know: { party: S.settings.knowParty || 'learn', foes: S.settings.knowFoes || 'open' }, expectFights: +S.settings.expectFights > 0 ? +S.settings.expectFights : undefined, morale: S.settings.morale || 'off', rules: { counterspell: S.settings.rulesCounter === '2014' ? '2014' : '2024', rest: S.settings.rulesRest === 'full' ? 'full' : 'hitdice', planeShift: S.settings.rulesPlaneShift === '2014' ? '2014' : '2024', wildShape: S.settings.rulesWildShape === '2014' ? '2014' : '2024' }, climbDC: S.settings.climbDC === undefined ? 10 : +S.settings.climbDC,
  layouts: Object.fromEntries(Object.entries(S.layouts).map(([k,v])=>[k, v])) });
/* the seed of an odds run (docs/ai-v2.md "Seeded odds runs"): run i uses (seed + i * 7919) >>> 0 */
const SEED_MAX = 2147483647;
const cleanSeed = v => { const n = Math.floor(+v); return n >= 1 && n <= SEED_MAX ? n : 1; };
const newSeed = () => (Date.now() & 0xffffff) + 1;
const oddsSeed = () => cleanSeed(S.settings.seed);
/* the seed for the next odds run: a fresh one when "new each run" is on, written into the settings and the box */
function nextSeed(){
  if(!S.settings.randomSeed) return oddsSeed();
  S.settings.seed = newSeed();
  const box = document.getElementById('wt-seed'); if(box) box.value = String(S.settings.seed);
  scheduleSave();
  return S.settings.seed;
}
const esc = s => String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------------- encounter tabs ---------------- */
function renderTabs(){
  const el = document.getElementById('wt-encTabs');
  const list = realEncounters();
  if(!list.some(x=>x.i === S.enc) && list.length) S.enc = list[0].i;
  el.innerHTML = list.map((x,k)=>{
    const names = [...new Set(x.e.monsters.map(m=>`${m.name}${(m.count||1)>1?' ×'+m.count:''}`))].join(', ');
    return `<button class="tab ${x.i===S.enc?'active':''}" data-enc="${x.i}">${esc((x.e.name && String(x.e.name).trim()) || 'Encounter ' + (x.i+1))}<small>${esc(names)}</small></button>`;
  }).join('') || '<div class="empty">No monsters yet. Forge an encounter on the Forge page, or load a day file there, and it will appear here.</div>';
  el.querySelectorAll('[data-enc]').forEach(b=>b.onclick = ()=>{ stopPlay(); S.enc = +b.dataset.enc; S.replay = null; setMode('setup'); renderAll(); scheduleSave(); });
}

/* ---------------- board ---------------- */
const svg = document.getElementById('wt-board');
const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs, parent){ const e = document.createElementNS(NS, tag); for(const k in attrs) e.setAttribute(k, attrs[k]); if(parent) parent.appendChild(e); return e; }
function initials(name){
  const num = (name.match(/\s(\d+)$/)||[])[1] || '';
  const words = name.replace(/\s\d+$/,'').replace(/\(.*?\)/g,'').split(/[\s-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length-1][0] : (words[0]||'?').slice(0,2);
  return (letters.toUpperCase() + num).slice(0,4);
}
let tokenEls = {}, layers = {}, tokenSeq = 0;
function buildBoard(units){
  svg.setAttribute('viewBox', `0 0 ${W()*CELL} ${H()*CELL}`);
  svg.innerHTML = '';
  tokenEls = {};
  const defs = el('defs', {}, svg);
  const pat = el('pattern', { id: 'wt-rough', width: 8, height: 8, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
  el('rect', { width: 8, height: 8, fill: 'rgba(110,150,90,.10)' }, pat);
  el('line', { x1: 0, y1: 0, x2: 0, y2: 8, stroke: 'rgba(140,170,100,.6)', 'stroke-width': 2 }, pat);
  texDefs = defs; texMade = {};
  layers.terrain = el('g', {}, svg);
  const g = el('g', {}, svg);
  for(let x=0;x<=W();x++) el('line',{x1:x*CELL,y1:0,x2:x*CELL,y2:H()*CELL,class:'gridline'},g);
  for(let y=0;y<=H();y++) el('line',{x1:0,y1:y*CELL,x2:W()*CELL,y2:y*CELL,class:'gridline'},g);
  layers.terrainTop = el('g', { 'pointer-events': 'none' }, svg);
  layers.light = el('g', { 'pointer-events': 'none' }, svg);
  layers.auras = el('g', {}, svg);
  layers.areas = el('g', {}, svg);
  layers.links = el('g', {}, svg);
  layers.tokens = el('g', {}, svg);
  layers.fx = el('g', {}, svg);
  for(const u of units){
    const t = el('g', { class: 'tok', 'data-uid': u.uid }, layers.tokens);
    const n = footN(u.size);          // squares across: Large 2, Huge 3, Gargantuan 4
    const r = n * CELL / 2 - 4;
    const fill = u.team === 'party' ? 'var(--party)' : 'var(--foe)';
    const ink = u.team === 'party' ? 'var(--party-ink)' : 'var(--foe-ink)';
    el('circle', { r: r+7, class: 'halo', fill: 'rgba(207,219,138,.10)', stroke: '#cfdb8a', 'stroke-width': 2.5 }, t);
    el('circle', { r: r+2.5, fill: 'none', stroke: '#040201', 'stroke-width': 3.5 }, t);
    const ring = el('circle', { r: r+2.5, fill: 'none', stroke: '#6fc28f', 'stroke-width': 3, transform: 'rotate(-90)', 'stroke-linecap': 'round' }, t);
    const body = el('circle', { r, fill, stroke: '#040201', 'stroke-width': 1.5 }, t);
    const txt = el('text', { class: 'ini', 'text-anchor': 'middle', dy: '3.5', fill: ink }, t); txt.textContent = initials(u.name);
    // a party member with a face (ext.face, Forge sheet) wears it on the token; down or dead it goes back to the plain disc
    const faceUrl = u.team === 'party' && !u.owner && typeof faceOf === 'function' ? faceOf(u.tpl) : '';
    let faceEl = null;
    if(faceUrl){
      const cp = el('clipPath', { id: 'wt-face-' + tokenSeq }, t); el('circle', { r }, cp);
      faceEl = el('image', { x: -r, y: -r, width: 2*r, height: 2*r, 'clip-path': `url(#wt-face-${tokenSeq++})`, preserveAspectRatio: 'xMidYMid slice' }, t);
      faceEl.setAttribute('href', faceUrl);
      txt.textContent = '';
    }
    const badge = el('text', { class: 'ini', 'text-anchor': 'middle', y: -r-7, fill: '#d98a5f', 'font-size': 11 }, t);
    // replay only: a hit-point bar under the token (paintToken shows it)
    const hpBack = el('rect', { x: -r, y: r+4, width: 2*r, height: 5, rx: 2, fill: '#040201', style: 'display:none' }, t);
    const hpBar = el('rect', { x: -r+1, y: r+5, width: 2*r-2, height: 3, rx: 1, fill: '#6fc28f', style: 'display:none' }, t);
    const shadow = el('ellipse', { cx: 0, cy: r+4, rx: r*.8, ry: 3.5, fill: 'rgba(0,0,0,.45)', style: 'display:none' }, t);
    const altTxt = el('text', { class: 'ini', 'text-anchor': 'middle', y: r+15, fill: '#9cc3e6', 'font-size': 10 }, t);
    const title = el('title', {}, t); title.textContent = u.name;
    const circ = 2 * Math.PI * (r+2.5);
    // passive auras: a dashed square (5e grid distances) round the creature's whole body, that follows it
    const auras = (u.auras || []).map(a=>{
      const an = Math.round(a.r / 5), side = (2*an + n) * CELL;
      const rect = el('rect', { width: side, height: side, rx: 6, fill: 'rgba(217,87,63,.06)', stroke: 'rgba(217,87,63,.7)', 'stroke-width': 1.5, 'stroke-dasharray': '6 5', 'pointer-events': 'none' }, layers.auras);
      const tt = el('title', {}, rect); tt.textContent = `${u.name}: ${a.name} (${a.r} ft aura)`;
      return { rect, n: an };
    });
    tokenEls[u.uid] = { g: t, faceEl, ring, body, txt, badge, title, r, circ, unit: u, fill, auras, altTxt, shadow, hpBack, hpBar };
    ring.setAttribute('stroke-dasharray', `${circ} ${circ}`);
  }
}
/* a creature's x,y is the top-left square of its footprint: tokens and auras are centred on the whole block */
const FOOT_N = { Large: 2, Huge: 3, Gargantuan: 4 };
const footN = size => FOOT_N[size] || 1;
const cen = st => ({ x: (st.x + (st.n || 1) / 2) * CELL, y: (st.y + (st.n || 1) / 2) * CELL });
function placeToken(uid, x, y){
  const t = tokenEls[uid]; if(!t) return;
  const n = footN(t.unit.size);
  t.g.setAttribute('transform', `translate(${(x+n/2)*CELL},${(y+n/2)*CELL})`);
  for(const a of t.auras){ a.rect.setAttribute('x', (x - a.n) * CELL); a.rect.setAttribute('y', (y - a.n) * CELL); }
}
/* areas of effect: the squares an area covers, coloured by what it does, with the caster's origin marked */
function drawArea(e, strong){
  const g = el('g', { 'pointer-events': 'none' }, layers.areas);
  const col = e.harm === 'cond' ? '155,120,214' : '217,87,63';
  const cells = e.cells || [];
  const set = new Set(cells.map(c=>c[0]+','+c[1]));
  for(const [x,y] of cells) el('rect', { x: x*CELL + 1, y: y*CELL + 1, width: CELL - 2, height: CELL - 2, rx: 3, fill: `rgba(${col},${strong ? .34 : .2})` }, g);
  // outline only the outside edges of the shape
  let d = '';
  for(const [x,y] of cells){
    const X = x*CELL, Y = y*CELL;
    if(!set.has(x+','+(y-1))) d += `M${X},${Y}h${CELL}`;
    if(!set.has(x+','+(y+1))) d += `M${X},${Y+CELL}h${CELL}`;
    if(!set.has((x-1)+','+y)) d += `M${X},${Y}v${CELL}`;
    if(!set.has((x+1)+','+y)) d += `M${X+CELL},${Y}v${CELL}`;
  }
  if(d) el('path', { d, fill: 'none', stroke: `rgba(${col},.95)`, 'stroke-width': 2, 'stroke-linecap': 'square' }, g);
  if(e.shape === 'cone' || e.shape === 'line' || e.shape === 'cube'){
    // point from the caster towards where it was aimed
    const ox = (e.ox+.5)*CELL, oy = (e.oy+.5)*CELL, tx = (e.tx+.5)*CELL, ty = (e.ty+.5)*CELL;
    el('line', { x1: ox, y1: oy, x2: tx, y2: ty, stroke: `rgba(${col},.8)`, 'stroke-width': 1.5, 'stroke-dasharray': '3 4' }, g);
  } else if(e.shape === 'sphere'){
    el('circle', { cx: (e.tx+.5)*CELL, cy: (e.ty+.5)*CELL, r: 4, fill: `rgba(${col},.95)` }, g);
  }
  return g;
}
function drawZone(z){
  const g = el('g', { 'pointer-events': 'none' }, layers.areas);
  for(const [x,y] of z.cells || []){
    if(z.zkind === 'fog') el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(205,210,214,.55)' }, g);
    else if(z.zkind === 'dmg') el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(230,150,60,.26)' }, g);
    else if(z.zkind === 'dark') el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(12,10,24,.72)' }, g);          // magical darkness (Phase 10)
    else if(z.zkind === 'light') el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(255,226,120,.16)' }, g);     // Daylight's sunlight
    else if(z.zkind === 'fire') drawFlame(x, y, g);                                                                                       // fire spreading over fuel (Map features)
    else if(z.zkind === 'wall') el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(170,215,240,.85)' }, g);     // a conjured wall (Phase 14)
    else if(z.zkind === 'ash')el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(48,44,40,.92)' }, g);          // burnt out
    else if(z.zkind === 'ward') el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(150,130,230,.22)' }, g);     // Silence, Globe of Invulnerability ("The last spells")
    else { el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'rgba(110,160,80,.22)' }, g); el('rect', { x: x*CELL, y: y*CELL, width: CELL, height: CELL, fill: 'url(#wt-rough)' }, g); }
  }
  return g;
}
function paintToken(uid, st, maxHp, name){
  const t = tokenEls[uid]; if(!t) return;
  const frac = Math.max(0, Math.min(1, st.hp / maxHp));
  t.ring.setAttribute('stroke-dashoffset', String(t.circ * (1 - frac)));
  t.ring.setAttribute('stroke', frac > .5 ? '#6fc28f' : frac > .25 ? '#d9a24f' : '#d9573f');
  const gone = st.dead && (t.unit.team === 'foes' || t.unit.owner);     // a summon that is gone leaves no body
  const under = st.away === 'under' && !st.dead;     // a burrower under the ground: drawn faint where it is
  t.g.style.display = (!st.onBoard && !st.dead && !under) || gone ? 'none' : '';
  for(const a of t.auras) a.rect.style.display = st.dead || st.hp <= 0 || !st.onBoard ? 'none' : '';
  t.g.style.opacity = st.dead || under ? .35 : 1;
  t.body.setAttribute('fill', st.down || st.dead ? '#36352e' : t.fill);
  const bare = st.dead || st.down || !t.faceEl;
  if(t.faceEl) t.faceEl.style.display = bare ? 'none' : '';
  t.txt.textContent = st.dead ? '✕' : st.down ? (st.stable ? '✚' : `${st.ds}/${st.df}`) : t.faceEl ? '' : initials(name);
  t.txt.setAttribute('fill', st.down || st.dead ? '#e4e1d2' : (t.unit.team === 'party' ? '#03130a' : '#fff1ea'));
  if(t.hpBar){
    const bar = S.mode === 'replay' && !st.dead;
    t.hpBack.style.display = t.hpBar.style.display = bar ? '' : 'none';
    t.hpBar.setAttribute('width', String(Math.max(0, (2 * t.r - 2) * frac)));
    t.hpBar.setAttribute('fill', frac > .5 ? '#6fc28f' : frac > .25 ? '#d9a24f' : '#d9573f');
    t.altTxt.setAttribute('y', String(t.r + (bar ? 20 : 15)));
  }
  // flying height: a shadow under the token and the height in feet
  if(t.altTxt){ t.altTxt.textContent = st.alt && !st.dead ? `↑${st.alt} ft` : ''; t.shadow.style.display = st.alt && !st.dead ? '' : 'none'; }
  const flags = [];
  if(st.alt && !st.dead) flags.push(`flying ${st.alt} ft up`);
  if(st.conds && st.conds.length) flags.push(...st.conds);
  t.title.textContent = `${name} — ${Math.max(0,Math.round(st.hp))}/${maxHp} HP${st.temp?` (+${st.temp} temp)`:''}${st.down?(st.stable?' · stable':` · death saves ${st.ds}✓ ${st.df}✗`):''}${st.dead?' · dead':''}${flags.length?' · '+flags.join(', '):''}`;
}

/* ---------------- token inspector: click a token to see what it has ---------------- */
let inspectUid = null;
function inspect(uid){ inspectUid = inspectUid === uid ? null : uid; renderInspect(); }
const cap1 = x => String(x).charAt(0).toUpperCase() + String(x).slice(1);
const signed = n => (n >= 0 ? '+' : '') + n;
function renderInspect(){
  const box = document.getElementById('wt-inspect'); if(!box) return;
  for(const k in tokenEls) tokenEls[k].g.classList.toggle('picked', k === inspectUid);
  let u = null, st = null;
  if(inspectUid && S.mode === 'replay' && S.replay){ u = S.replay.units[inspectUid]; st = S.replay.frames[S.replay.idx][inspectUid]; }
  else if(inspectUid && S.mode === 'setup'){ u = preview.find(p=>p.uid === inspectUid); st = u && u.state; }
  if(!u || !st){ inspectUid = null; box.hidden = true; box.innerHTML = ''; return; }
  const sh = u.sheet || {};
  const maxHp = st.maxHp || u.maxHp;      // a frame carries maxHp once it rose in the fight (Aid)
  const hp = Math.max(0, Math.round(st.hp)), frac = Math.max(0, Math.min(1, st.hp / maxHp));
  const col = frac > .5 ? '#6fc28f' : frac > .25 ? '#d9a24f' : '#d9573f';
  const sub = [sh.tier ? cap1(sh.tier) + ' AI' : '', u.size, sh.type, sh.cr !== undefined && sh.cr !== '' && u.team === 'foes' ? 'CR ' + sh.cr : '', sh.build].filter(Boolean).join(' · ');
  // height: the ground it stands on plus how high it flies
  const ground = st.ground || 0, alt = st.alt || 0;
  const height = alt ? `flying ${alt} ft up${ground ? ` (${ground + alt} ft above the floor)` : ''}` : ground > 0 ? `on ${ground} ft high ground` : ground < 0 ? `in a ${-ground} ft dip` : 'ground level';
  const acNow = st.ac !== undefined ? st.ac : sh.ac;
  const stats = [
    `<span><b>HP</b>${hp}/${maxHp}${st.temp ? ` +${st.temp} temp` : ''}</span>`,
    `<span><b>AC</b>${acNow}${sh.ac !== undefined && acNow !== sh.ac ? ` (base ${sh.ac})` : ''}</span>`,
    `<span><b>Height</b>${height}</span>`,
    `<span><b>Speed</b>${sh.speed || 30} ft${sh.fly ? ` · fly ${sh.fly}` : ''}${sh.climb ? ` · climb ${sh.climb}` : ''}</span>`,
  ];
  const chips = [];
  if(st.fled) chips.push(`<span class="chip">${st.fled === 'surrendered' ? 'surrendered' : 'fled the fight'}</span>`);
  else if(st.dead) chips.push('<span class="chip bad">dead</span>');
  else if(st.down) chips.push(`<span class="chip bad">${st.stable ? 'down, stable' : `down · death saves ${st.ds}✓ ${st.df}✗`}</span>`);
  else if(st.hp < maxHp / 2) chips.push('<span class="chip bad">bloodied</span>');
  if(!st.onBoard && !st.dead) chips.push(`<span class="chip bad">${st.swallowedBy ? 'swallowed' : st.away === 'maze' ? 'in a maze' : st.away === 'under' ? 'underground' : st.away ? 'banished' : 'off the field'}</span>`);
  if(st.grappledBy) chips.push(`<span class="chip bad">grappled${S.replay && S.replay.units[st.grappledBy] ? ' by ' + esc(S.replay.units[st.grappledBy].name) : ''}</span>`);
  (st.conds || []).forEach(c=>chips.push(`<span class="chip ${/Advantage/.test(c) && !/is attacked/i.test(c) ? 'good' : 'bad'}">${esc(c)}</span>`));
  if(st.conc) chips.push(`<span class="chip cool">◈ concentrating: ${esc(st.conc)}</span>`);
  if(st.react === false) chips.push('<span class="chip">reaction used</span>');
  const effects = (st.buffs || []).map(b=>`<span class="ief">• <span style="color:var(--parchment)">${esc(b[0])}</span>${b[1] ? ` — ${esc(b[1])}` : ''} <i>(${esc(b[2])}${b[3] ? ', from ' + esc(b[3]) : ''})</i></span>`).join('');
  const res = [];
  if(st.slots) res.push(`<span class="chip cool">slots ${esc(st.slots)}</span>`);
  else if(sh.slots && S.mode === 'setup') res.push(`<span class="chip cool">slots ${esc(sh.slots)}</span>`);
  if(st.leg) res.push(`<span class="chip">legendary actions ${esc(st.leg)}</span>`);
  if(st.legRes) res.push(`<span class="chip">legendary resistance ${esc(st.legRes)}</span>`);
  if(st.luck) res.push(`<span class="chip">luck ${esc(st.luck)}</span>`);
  (st.uses || []).forEach(x=>res.push(`<span class="chip">${esc(x)}</span>`));
  const def = [];
  const m = sh.mods;
  if(m && m.immune && m.immune.length) def.push('immune: ' + m.immune.join(', '));
  if(m && m.resist && m.resist.length) def.push('resists: ' + m.resist.join(', '));
  if(m && m.vulnerable && m.vulnerable.length) def.push('vulnerable: ' + m.vulnerable.join(', '));
  if(sh.condImmune) def.push("can't be " + sh.condImmune.join(', '));
  const saves = sh.saves ? ['str','dex','con','int','wis','cha'].map(k=>`${k.toUpperCase()} ${signed(+sh.saves[k] || 0)}`).join(' · ') : (sh.saveBonus !== undefined ? `all ${signed(Math.round(sh.saveBonus))}` : '');
  // swapping sides is a setup choice: not offered during a replay
  const swap = S.mode === 'setup' && swapPlace(u.key) ? `<div class="irow"><button class="mini-btn" data-swap-uid="${esc(u.key)}">⇄ ${u.team === 'party' ? 'Make an enemy in this encounter' : 'Move to the party'}</button></div>` : '';
  box.className = 'inspect ' + u.team;
  box.innerHTML = `<div class="ih"><span class="in">${esc(u.name)}</span><span class="isub">${esc(sub)}</span><button class="mini-btn ix" data-close-inspect title="Close">✕</button></div>
    <div class="istats">${stats.join('')}</div>
    <div class="ihp"><div style="width:${frac*100}%;background:${col}"></div></div>
    ${swap}
    <div class="irow"><b>Status</b>${chips.length ? chips.join('') : '<span class="chip good">fine</span>'}</div>
    ${effects ? `<div class="irow"><b>Effects</b>${effects}</div>` : ''}
    ${res.length ? `<div class="irow"><b>Resources</b>${res.join('')}</div>` : ''}
    ${def.length ? `<div class="irow"><b>Defences</b>${esc(def.join(' · '))}</div>` : ''}
    ${saves ? `<div class="irow"><b>Saves</b><span class="mono">${esc(saves)}</span></div>` : ''}`;
  box.hidden = false;
}
document.getElementById('wt-inspect').addEventListener('click', ev=>{
  if(ev.target.closest('[data-close-inspect]')){ inspectUid = null; renderInspect(); return; }
  const b = ev.target.closest('[data-swap-uid]'); if(b) swapSides(b.dataset.swapUid);
});
/* a token's key ('team|creature id|number') as its place in the party or in this encounter; null for a summon */
function swapPlace(key){
  const [team, id] = String(key || '').split('|');
  const list = team === 'party' ? PARTY_PLAYERS : (encounters[S.enc] || { monsters: [] }).monsters;
  const i = list.findIndex(c=>String(c.id) === id);
  return i < 0 ? null : { team, i };
}
function swapSides(key){
  const at = swapPlace(key); if(!at) return false;
  if(!(at.team === 'party' ? swapPartyMember(at.i, S.enc) : swapMonster(S.enc, at.i))) return false;
  inspectUid = null; S.replay = null;
  changed(); renderAll();
  return true;
}
svg.addEventListener('click', ev=>{
  if(S.mode !== 'replay') return;
  const g = ev.target.closest('.tok'); if(g) inspect(g.dataset.uid);
});

/* ---------------- setup mode ---------------- */
let preview = [];
/* ---------------- terrain ---------------- */
let tool = 'move';
/* The pictures (art/CREDITS.md says who made them). A preset's theme is its ground, what its walls, rough ground and cover look like;
   the layout remembers the preset it started from, so painting over a map keeps its ground. Looks only: the rules read the cells. */
const ART = 'art/maps/';
const MAP_THEMES = {          // preset id: [ground, wall, rough, cover]
  open: ['grass', 'stonewall', 'undergrowth', 'crate'],        corridor: ['flagstone', 'stonewall', 'gravel', 'crate'],
  pillars: ['flagstone', 'stonewall', 'gravel', 'crate'],      forest: ['forest', 'tree', 'undergrowth', 'log'],
  chasm: ['dirt', 'rockwall', 'gravel', 'rock'],               dungeon: ['flagstone', 'stonewall', 'gravel', 'crate'],
  village: ['dirt', 'deck', 'gravel', 'crate'],                crypt: ['flagstone', 'stonewall', 'gravel', 'rock'],
  lava: ['cave', 'rockwall', 'gravel', 'rock'],                hill: ['grass', 'rockwall', 'gravel', 'rock'],
  marsh: ['mud', 'rockwall', 'undergrowth', 'log'],            camp: ['forest', 'tree', 'undergrowth', 'log'],
  ruins: ['gravel', 'stonewall', 'flagstone', 'rock'],         ford: ['grass', 'rockwall', 'water', 'rock'],
  canyon: ['dirt', 'rockwall', 'gravel', 'rock'],              terraces: ['grass', 'rockwall', 'gravel', 'rock'],
  ship: ['deck', 'crate', 'crate', 'crate'],
};
let texDefs = null, texMade = {};
/* a picture as a repeating fill, `squares` map squares across; made (and so fetched) only when a map uses it */
function tex(name, squares = 4){
  const id = 'wt-tex-' + name + '-' + squares;
  if(!texMade[id]){
    const size = squares * CELL, p = el('pattern', { id, width: size, height: size, patternUnits: 'userSpaceOnUse' }, texDefs);
    el('image', { href: ART + name + '.jpg', width: size, height: size, preserveAspectRatio: 'none' }, p);
    texMade[id] = true;
  }
  return `url(#${id})`;
}
const themeFor = terrain => { const lay = S.layouts[S.enc]; return MAP_THEMES[(lay && lay.theme) || mapPresetMatch(terrain, W(), H())] || MAP_THEMES.open; };
/* a wall square: the material, lit on its open top and left edges and shaded on the others; a tree is a round crown */
function drawWall(x, y, kind, solid, g){
  const X = x*CELL, Y = y*CELL;
  if(kind === 'tree'){
    // five overlapping clumps make a ragged edge
    const clumps = [[.5,.24,.3], [.76,.44,.29], [.65,.73,.3], [.32,.71,.29], [.25,.42,.3], [.5,.5,.34]];
    clumps.forEach(([cx,cy,r])=> el('circle', { cx: X+CELL*(cx+.12), cy: Y+CELL*(cy+.16), r: CELL*r, fill: 'rgba(0,0,0,.34)' }, g));
    clumps.forEach(([cx,cy,r])=> el('circle', { cx: X+CELL*cx, cy: Y+CELL*cy, r: CELL*r+1.5, fill: '#0c1606' }, g));
    clumps.forEach(([cx,cy,r])=>{
      el('circle', { cx: X+CELL*cx, cy: Y+CELL*cy, r: CELL*r, fill: tex('undergrowth', 2) }, g);
      el('circle', { cx: X+CELL*cx, cy: Y+CELL*cy, r: CELL*r, fill: 'rgba(14,62,12,.55)' }, g);
    });
    el('circle', { cx: X+CELL*.42, cy: Y+CELL*.38, r: CELL*.2, fill: 'rgba(190,235,120,.2)' }, g);
    return;
  }
  el('rect', { x: X, y: Y, width: CELL, height: CELL, fill: tex(kind, 3) }, g);
  if(kind === 'deck') el('rect', { x: X, y: Y, width: CELL, height: CELL, fill: 'rgba(20,8,0,.3)' }, g);
  if(kind === 'crate') el('rect', { x: X, y: Y, width: CELL, height: CELL, fill: 'rgba(130,78,28,.5)' }, g);       // ship's rails and masts
  const edge = (open, d, stroke) => { if(open) el('path', { d, stroke, 'stroke-width': 2.5, fill: 'none' }, g); };
  edge(!solid(x, y-1), `M${X},${Y+1}h${CELL}`, 'rgba(255,240,210,.45)');
  edge(!solid(x-1, y), `M${X+1},${Y}v${CELL}`, 'rgba(255,240,210,.3)');
  edge(!solid(x, y+1), `M${X},${Y+CELL-1}h${CELL}`, 'rgba(0,0,0,.75)');
  edge(!solid(x+1, y), `M${X+CELL-1},${Y}v${CELL}`, 'rgba(0,0,0,.6)');
}
/* low cover: a crate, a fallen log or a boulder */
function drawCover(x, y, kind, g){
  const X = x*CELL, Y = y*CELL;
  if(kind === 'rock'){
    const stone = (dx, dy) => [[.14,.56],[.24,.3],[.5,.18],[.78,.3],[.88,.56],[.66,.78],[.32,.77]].map(([px,py])=>(X+CELL*px+dx)+','+(Y+CELL*py+dy)).join(' ');
    el('polygon', { points: stone(2.5, 3.5), fill: 'rgba(0,0,0,.45)' }, g);
    el('polygon', { points: stone(0, 0), fill: tex('rockwall', 2), stroke: '#c9bfa8', 'stroke-width': 1.3, 'stroke-linejoin': 'round' }, g);
  } else if(kind === 'log'){
    el('rect', { x: X+3, y: Y+CELL*.36, width: CELL-4, height: CELL*.36, rx: 6, fill: 'rgba(0,0,0,.45)' }, g);
    el('rect', { x: X+2, y: Y+CELL*.3, width: CELL-4, height: CELL*.36, rx: 6, fill: tex('crate', 2) }, g);
    el('rect', { x: X+2, y: Y+CELL*.3, width: CELL-4, height: CELL*.36, rx: 6, fill: 'rgba(120,70,20,.4)', stroke: '#c9a877', 'stroke-width': 1.2 }, g);
    el('ellipse', { cx: X+CELL-6, cy: Y+CELL*.48, rx: 3, ry: CELL*.14, fill: '#c9a877' }, g);
  } else {
    el('rect', { x: X+7, y: Y+8, width: CELL-11, height: CELL-11, fill: 'rgba(0,0,0,.45)' }, g);
    el('rect', { x: X+5, y: Y+5, width: CELL-11, height: CELL-11, fill: tex('crate', 2) }, g);
    el('rect', { x: X+5, y: Y+5, width: CELL-11, height: CELL-11, fill: 'rgba(150,90,25,.4)', stroke: '#d0ab74', 'stroke-width': 1.5 }, g);
    el('path', { d: `M${X+6},${Y+6}L${X+CELL-7},${Y+CELL-7}M${X+CELL-7},${Y+6}L${X+6},${Y+CELL-7}`, stroke: 'rgba(40,20,5,.75)', 'stroke-width': 2, fill: 'none' }, g);
  }
}
/* a soft shadow that fades away from a ledge: 'n' | 's' | 'e' | 'w' is the way it fades */
function ledgeShade(to){
  const id = 'wt-shade-' + to;
  if(!texMade[id]){
    const [x1, y1, x2, y2] = { s: [0,0,0,1], n: [0,1,0,0], e: [0,0,1,0], w: [1,0,0,0] }[to];
    const g = el('linearGradient', { id, x1, y1, x2, y2 }, texDefs);
    el('stop', { offset: 0, 'stop-color': '#000', 'stop-opacity': .6 }, g);
    el('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0 }, g);
    texMade[id] = true;
  }
  return `url(#${id})`;
}
/* The ledges between squares of different height, drawn in the lower square. The board is seen a little from the south, so a drop
   that faces down the map shows its rock face; the other sides show a thinner one or only the shadow. A lit lip marks the higher side. */
function drawLedges(cells, solid, g){
  const hAt = (x,y)=>{ const c = cells[x+','+y]; return c && c.h ? c.h : 0; };
  const low = new Set();
  for(const k in cells){
    if(!cells[k].h) continue;
    const [x,y] = k.split(',').map(Number);
    [[0,0],[1,0],[-1,0],[0,1],[0,-1]].forEach(([dx,dy])=>low.add((x+dx)+','+(y+dy)));
  }
  low.forEach(k=>{
    const [x,y] = k.split(',').map(Number);
    if(x < 0 || y < 0 || x >= W() || y >= H() || solid(x, y)) return;
    const X = x*CELL, Y = y*CELL, here = hAt(x, y);
    // [the way to the higher square, the way the shadow falls, face depth per level, face darkness]
    [[0,-1,'s',1,.22], [-1,0,'e',.6,.45], [1,0,'w',.4,.55], [0,1,'n',0,0]].forEach(([dx,dy,to,depth,dark])=>{
      if(x+dx < 0 || y+dy < 0 || x+dx >= W() || y+dy >= H() || solid(x+dx, y+dy)) return;
      const rise = hAt(x+dx, y+dy) - here; if(rise <= 0) return;
      const face = depth ? Math.round(Math.min(18, 7 + 3.5 * rise) * depth) : 0, reach = Math.min(20, 7 + 3 * rise) * (depth ? 1 : .6);
      // a strip `size` deep, `off` in from the edge the higher square is on
      const strip = (off, size, fill) => el('rect', Object.assign({ fill },
        dy < 0 ? { x: X, y: Y+off, width: CELL, height: size } : dy > 0 ? { x: X, y: Y+CELL-off-size, width: CELL, height: size }
          : dx < 0 ? { x: X+off, y: Y, width: size, height: CELL } : { x: X+CELL-off-size, y: Y, width: size, height: CELL }), g);
      strip(face, reach, ledgeShade(to));
      if(face){
        strip(0, face, tex('rockwall', 2));
        strip(0, face, `rgba(12,8,4,${dark})`);
        strip(face - 1, 1, 'rgba(0,0,0,.6)');
      } else strip(0, 1.5, 'rgba(0,0,0,.6)');
      strip(0, 1.5, 'rgba(255,238,200,.5)');
    });
  });
}
/* one small "+10 ft" for each stretch of ground at one height, in its bottom left square */
function drawHeights(cells, g){
  const seen = new Set();
  for(const k in cells){
    const h = cells[k].h; if(!h || seen.has(k)) continue;
    let best = null; const todo = [k]; seen.add(k);
    while(todo.length){
      const [x,y] = todo.pop().split(',').map(Number);
      if(x >= W() || y >= H()) continue;
      const t = cells[x+','+y].t;
      if(t !== 'wall' && t !== 'cover' && (!best || y > best[1] || (y === best[1] && x < best[0]))) best = [x, y];
      [[1,0],[-1,0],[0,1],[0,-1]].forEach(([dx,dy])=>{
        const n = (x+dx)+','+(y+dy);
        if(!seen.has(n) && cells[n] && cells[n].h === h){ seen.add(n); todo.push(n); }
      });
    }
    if(!best) continue;
    const t = el('text', { x: best[0]*CELL+4, y: best[1]*CELL+CELL-5, class: 'height-mark', fill: h > 0 ? '#f0e2b8' : '#b9d0ee' }, g);
    t.textContent = (h > 0 ? '+' : '−') + Math.abs(h*5) + ' ft';
  }
}
function drawTerrain(terrain){
  if(!layers.terrain) return;
  layers.terrain.innerHTML = ''; layers.terrainTop.innerHTML = '';
  const cells = (terrain && terrain.cells) || {};
  let any = false;
  const [ground, wallKind, roughKind, coverKind] = themeFor(terrain), all = { x: 0, y: 0, width: W()*CELL, height: H()*CELL };
  el('rect', Object.assign({ fill: tex(ground, 6) }, all), layers.terrain);
  el('rect', Object.assign({ fill: 'rgba(6,4,2,.34)' }, all), layers.terrain);       // held back, so tokens and overlays read
  const solid = (x, y) => x < 0 || y < 0 || x >= W() || y >= H() || !!(cells[x+','+y] && cells[x+','+y].t === 'wall');
  // the ground first (with its height), then the ledges over it, then what stands on it
  const rough = el('g', {}, layers.terrain), ledges = el('g', {}, layers.terrain), stands = el('g', {}, layers.terrain);
  for(const k in cells){
    const [x,y] = k.split(',').map(Number); const c = cells[k];
    if(x >= W() || y >= H()) continue;
    any = true;
    const X = x*CELL, Y = y*CELL, sq = { x: X, y: Y, width: CELL, height: CELL };
    const fill = f => el('rect', Object.assign({ fill: f }, sq), rough);
    if(c.t === 'difficult'){
      fill(tex(roughKind === 'water' ? 'gravel' : roughKind, 4));
      fill(roughKind === 'water' ? 'rgba(50,120,190,.5)' : 'rgba(0,0,0,.12)');
      fill('url(#wt-rough)');
    }
    // map features (docs/ai-v2.md "Map features"): fuel, hazards, torches
    if(c.fuel) el('rect', Object.assign({ fill: tex('straw', 3), opacity: .62 }, sq), rough);
    if(c.hz === 'fire') drawFlame(x, y, stands);
    else if(c.hz === 'acid'){ fill(tex('mud', 2)); fill('rgba(120,220,50,.55)'); }
    else if(c.hz === 'lava') fill(tex('lava', 4));
    // typed terrain (docs/ai-v2.md "Phase 14")
    else if(c.hz === 'water'){ fill(tex('gravel', 4)); fill('rgba(25,75,160,.66)'); }
    else if(c.hz === 'ice'){ fill(tex('snow', 3)); fill('rgba(120,185,240,.34)'); }
    else if(c.hz === 'web') el('path', { d: `M${X},${Y}L${X+CELL},${Y+CELL}M${X+CELL},${Y}L${X},${Y+CELL}M${X+CELL/2},${Y}V${Y+CELL}M${X},${Y+CELL/2}H${X+CELL}`, stroke: 'rgba(235,235,235,.7)', 'stroke-width': 1, fill: 'none' }, rough);
    else if(c.hz === 'pit' || c.hz === 'darts') el('rect', { x: X+5, y: Y+5, width: CELL-10, height: CELL-10, rx: 2, fill: 'none', stroke: 'rgba(200,60,60,.75)', 'stroke-width': 1.5, 'stroke-dasharray': '3 2' }, rough);
    // higher ground catches more light, lower ground less; it lies over whatever texture the ground has there
    if(c.h && c.t !== 'wall') fill(c.h > 0 ? `rgba(255,226,165,${Math.min(.22, .06 * c.h)})` : `rgba(2,5,12,${Math.min(.64, .2 + .11 * -c.h)})`);
    if(c.t === 'cover') drawCover(x, y, coverKind, stands);
    if(c.t === 'wall') drawWall(x, y, wallKind, solid, stands);
    if(c.t === 'door') el('rect', { x: X+3, y: Y+CELL*.2, width: CELL-6, height: CELL*.6, rx: 2, fill: tex('deck', 2), stroke: '#d0ab74', 'stroke-width': 1.5 }, stands);
    if(c.lamp){
      el('circle', { cx: X+CELL/2, cy: Y+CELL/2, r: c.lamp > 20 ? 7 : 5.5, fill: '#f2d36b', stroke: '#8a6a20', 'stroke-width': 1.5 }, layers.terrainTop);
    }
  }
  drawLedges(cells, solid, ledges);
  drawHeights(cells, layers.terrainTop);
  const lg = document.getElementById('wt-terrainLegend'); if(lg) lg.style.display = any ? '' : 'none';
}
/* a burning square */
function drawFlame(x, y, g){
  const X = x*CELL, Y = y*CELL;
  el('rect', { x: X, y: Y, width: CELL, height: CELL, fill: 'rgba(215,80,20,.6)' }, g);
  el('image', { href: ART + 'flame.svg', x: X+4, y: Y+3, width: CELL-8, height: CELL-7 }, g);
}
/* the light as the fight starts (TacEngine.lightPreview): dim squares shaded, dark ones more, magical darkness most; bright and sunlit clear.
   Only when some square is not bright. In a replay it stays as the fight started (torches that move are not followed). */
function drawLight(m){
  if(!layers.light) return;
  layers.light.innerHTML = '';
  if(!m) return;
  // the board is dark already: darkness hides the grid, and lit squares glow warm so the pools of light read
  const w = W(), shade = { '-1': 'rgba(8,8,18,.78)', 0: 'rgba(8,8,18,.6)', 1: 'rgba(8,8,18,.3)', 2: 'rgba(255,214,130,.09)', 3: 'rgba(255,236,160,.16)' };
  for(let i = 0; i < m.length; i++){
    const f = shade[m[i]]; if(!f) continue;
    el('rect', { x: (i % w)*CELL, y: Math.floor(i / w)*CELL, width: CELL, height: CELL, fill: f }, layers.light);
  }
}
const lightFor = i => typeof TacEngine.lightPreview === 'function' ? TacEngine.lightPreview(S.day, i, layoutFor(i), { width: W(), height: H() }) : null;
let painting = null;
function cellAt(ev){ const p = svgPoint(ev); return { x: Math.floor(p.x / CELL), y: Math.floor(p.y / CELL) }; }
function paintCell(x, y){
  if(x < 0 || y < 0 || x >= W() || y >= H()) return;
  const k = x + ',' + y;
  if(painting.done.has(k)) return;
  painting.done.add(k);
  const lay = layoutFor(S.enc);
  lay.terrain = lay.terrain || { cells: {} };
  const cells = lay.terrain.cells;
  const c = Object.assign({}, cells[k] || {});
  if(tool === 'erase'){ delete cells[k]; return; }
  if(tool === 'up') c.h = Math.min(24, (c.h || 0) + 1);
  else if(tool === 'down') c.h = Math.max(-4, (c.h || 0) - 1);
  else if(tool === 'fire' || tool === 'acid' || tool === 'lava' || tool === 'web' || tool === 'ice' || tool === 'water' || tool === 'pit' || tool === 'darts') c.hz = tool;          // map features (docs/ai-v2.md "Map features", "Phase 14")
  else if(tool === 'fuel') c.fuel = 1;
  else if(tool === 'lamp'){ if(c.lamp) delete c.lamp; else c.lamp = 20; }
  else if(tool === 'light') c.lit = document.getElementById('wt-lightLvl').value;
  else c.t = tool;
  if(!c.h) delete c.h;
  if(c.t || c.h || c.hz || c.fuel || c.lamp || c.lit) cells[k] = c; else delete cells[k];
}
const TOOL_HELP = {
  move: 'Pick a terrain tool to paint the map.',
  up: 'Each click or stroke changes the height by 5 ft. Going up costs 5 ft of movement per 5 ft of height. A 5-ft rise gives half cover to whoever is behind it; a ledge of 10 ft or more needs a climb speed or an Athletics check (up or down). Reach and sight follow the height. Flyers skip all of this: no climbing, no difficult ground, and they see over raised ground.',
  erase: 'Drag across squares to clear them (everything on them).',
  fire: 'Burning ground: 1d10 fire to whoever walks in or starts a turn there (once a round; not in the air). On fuel it spreads to the fuel beside it (half the time, each round) and burns out after 3 rounds; without fuel it burns all fight. It lights 10 ft round it.',
  fuel: 'Fuel (hay, brush, a wooden floor): fire spreads over it, and a fire spell or breath sets the fuel it catches alight.',
  acid: 'A pool of acid: 4d10 acid to whoever walks in or starts a turn there (once a round).',
  lava: 'Lava: 10d10 fire to whoever walks in or starts a turn there (once a round). It glows: bright light 10 ft round it.',
  web: 'Webs: difficult ground. Whoever walks in or starts a turn there makes a DC 12 Dexterity save or is Restrained (a Strength save each round to break free). Their walk stops there.',
  ice: 'Ice: difficult ground. Whoever walks onto it makes a DC 10 Dexterity save or falls Prone, and the walk stops there.',
  water: 'Deep water: difficult ground to cross. Fire does not burn on it.',
  pit: 'A hidden pit: the first creature to walk onto it makes a DC 13 Dexterity save or takes 2d6 bludgeoning and lands Prone. It goes off once. The monsters know where it is (it is their lair); the party does not.',
  darts: 'A hidden dart trap: the first creature to walk onto it makes a DC 13 Dexterity save, 4d4 piercing, half on a success. It goes off once. The monsters know where it is; the party does not.',
  door: 'A door: it blocks sight while shut. Anyone can walk through it, which opens it for the rest of the fight.',
  lamp: 'A torch or brazier: bright light 20 ft, dim 20 ft more; walls stop it. Click a torch again to take it away. It only matters when the encounter or the square is not bright.',
  light: 'The light on the squares you paint, in place of the encounter\'s light: a lit room in a dark dungeon, a dark alcove in a bright hall, a sunlit clearing. Creatures without darkvision carry a torch where it is dim or dark.',
};
document.getElementById('wt-mapTools').addEventListener('click', ev=>{
  const b = ev.target.closest('[data-tool]'); if(!b) return;
  tool = b.dataset.tool;
  document.querySelectorAll('#wt-mapTools [data-tool]').forEach(x=>x.classList.toggle('on', x === b));
  svg.classList.toggle('painting', tool !== 'move');
  document.getElementById('wt-modeLabel').innerHTML = tool === 'move' ? SETUP_LABEL : `<b>Setup</b>: painting ${esc(b.textContent.trim().toLowerCase())}`;
  document.getElementById('wt-toolHelp').textContent = TOOL_HELP[tool] || 'Click or drag across squares to paint.';
});
document.getElementById('wt-btnClearTerrain').onclick = ()=>{
  const lay = layoutFor(S.enc);
  if(!lay.terrain || !Object.keys(lay.terrain.cells || {}).length) return;
  if(!confirm('Clear all terrain on this encounter\'s map?')) return;
  delete lay.terrain; S.odds[S.enc] = null; renderOdds(); renderSetup(); scheduleSave();
};
/* ---------------- preset maps (data/maps.js) ---------------- */
/* the preset an encounter's map is on the current map size; '' = painted by hand */
const mapPresetFor = i => mapPresetMatch(S.layouts[i] && S.layouts[i].terrain, W(), H());
/* put a preset on one encounter's map. Positions start over, since the old ones may now be inside a wall.
   A hand-painted map is only replaced after a yes. Returns whether the map changed. */
function setMapPreset(i, id){
  const preset = MAP_PRESETS.find(p => p.id === id);
  if(!preset) return false;
  if(mapPresetFor(i) === '' && !confirm('Replace the map you painted with "' + preset.name + '"?')) return false;
  const lay = layoutFor(i), cells = mapPresetCells(preset, W(), H());
  if(Object.keys(cells).length) lay.terrain = { cells }; else delete lay.terrain;
  lay.gapFt = preset.gapFt; lay.positions = {}; lay.theme = id;
  // a map made for the dark (Torchlit crypt) sets the encounter's light too; the others leave it as it is
  const enc = S.day && S.day.encounters && S.day.encounters[i];
  if(enc && preset.light) enc.light = preset.light;
  S.odds[i] = null;
  if(i === S.enc && S.mode === 'replay'){ stopPlay(); S.replay = null; setMode('setup'); }
  scheduleSave();
  return true;
}
function renderPresetPicker(){
  const sel = document.getElementById('wt-preset');
  const cur = mapPresetFor(S.enc);
  sel.innerHTML = (cur ? '' : '<option value="" selected>Painted by hand</option>') +
    MAP_PRESETS.map(p => `<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  sel.value = cur;
  const hit = MAP_PRESETS.find(p => p.id === cur);
  const stretched = hit && / ft\b|-ft\b/.test(hit.desc) && (W() > MAP_BASE[0] || H() > MAP_BASE[1]) ? ' Widths are for a 24 × 16 map; this one stretches them.' : '';
  document.getElementById('wt-presetHelp').textContent = hit ? hit.desc + stretched : 'Pick a preset to replace what you painted.';
}
document.getElementById('wt-preset').onchange = ev=>{
  if(setMapPreset(S.enc, ev.target.value)){ renderOdds(); renderSetup(); }
  else renderPresetPicker();
};
function renderSetup(){
  const lay = layoutFor(S.enc);
  renderPresetPicker();
  preview = TacEngine.previewPlacement(S.day, S.enc, lay, { width: W(), height: H() });
  buildBoard(preview);
  drawTerrain(lay.terrain);
  drawLight(lightFor(S.enc));
  preview.forEach(u=>{ placeToken(u.uid, u.x, u.y); paintToken(u.uid, { hp: u.maxHp, onBoard: true, conds: [] }, u.maxHp, u.name); });
  svg.classList.add('setup');
  document.getElementById('wt-gap').value = lay.gapFt; document.getElementById('wt-gapVal').textContent = lay.gapFt + ' ft';
  const enc = S.day.encounters[S.enc] || {};
  const lairLine = typeof encHasLair === 'function' && encHasLair(enc) ? ` <label class="wt-lair" title="Off: this fight is not in their lair"><input type="checkbox" id="wt-lairOn" ${enc.lairActions !== false ? 'checked' : ''}> Lair actions (initiative 20)</label>` : '';
  const lightLine = typeof lightSelectHtml === 'function' ? ` <label class="wt-lair">Light ${lightSelectHtml(enc, 'id="wt-light"')}</label>` : '';
  document.getElementById('wt-nowLine').innerHTML = (enc.playersSurprised ? '<span class="k">Ambush</span>The party is surprised in this encounter.' : enc.monstersSurprised ? '<span class="k">Ambush</span>The monsters are surprised in this encounter.' : '') + lairLine + lightLine;
  document.getElementById('wt-roundBadge').textContent = '';
  renderInspect();
}
// the encounter's lair toggle (lairActions: false = off; the same field as the Forge's encounter page)
document.getElementById('wt-nowLine').addEventListener('change', ev=>{
  if(ev.target && ev.target.id === 'wt-lairOn'){
    const enc = S.day.encounters[S.enc]; if(!enc) return;
    if(ev.target.checked) delete enc.lairActions; else enc.lairActions = false;
    S.odds[S.enc] = null; renderOdds(); scheduleSave();
  }
  // the encounter's light (docs/ai-v2.md "Phase 10"): the same field as the Forge's encounter page
  if(ev.target && ev.target.id === 'wt-light'){
    const enc = S.day.encounters[S.enc]; if(!enc) return;
    if(typeof LIGHTS === 'object' && LIGHTS[ev.target.value]) enc.light = ev.target.value; else delete enc.light;
    S.odds[S.enc] = null; renderOdds(); scheduleSave(); drawLight(lightFor(S.enc));
  }
});
// dragging
let drag = null;
function svgPoint(ev){ const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); }
svg.addEventListener('pointerdown', ev=>{
  if(S.mode !== 'setup') return;
  if(tool !== 'move'){
    painting = { done: new Set() }; svg.setPointerCapture(ev.pointerId);
    const c = cellAt(ev); paintCell(c.x, c.y); drawTerrain(layoutFor(S.enc).terrain);
    return;
  }
  const g = ev.target.closest('.tok'); if(!g) return;
  const u = preview.find(p=>p.uid === g.dataset.uid); if(!u) return;
  drag = { u, g, x0: u.x, y0: u.y }; g.classList.add('dragging'); svg.setPointerCapture(ev.pointerId);
});
svg.addEventListener('pointermove', ev=>{
  if(painting){ const c = cellAt(ev); if(!painting.done.has(c.x + ',' + c.y)){ paintCell(c.x, c.y); drawTerrain(layoutFor(S.enc).terrain); } return; }
  if(!drag) return;
  const p = svgPoint(ev);
  const n = footN(drag.u.size);
  placeToken(drag.u.uid, p.x / CELL - n / 2, p.y / CELL - n / 2);
});
svg.addEventListener('pointerup', ev=>{
  if(painting){ painting = null; S.odds[S.enc] = null; renderOdds(); renderSetup(); scheduleSave(); return; }
  if(!drag) return;
  const p = svgPoint(ev);
  const n = footN(drag.u.size);
  const x = Math.max(0, Math.min(W()-n, Math.round(p.x / CELL - n / 2))), y = Math.max(0, Math.min(H()-n, Math.round(p.y / CELL - n / 2)));
  // a click without moving it: show what it is instead
  if(x === drag.x0 && y === drag.y0){ const uid = drag.u.uid; drag.g.classList.remove('dragging'); drag = null; placeToken(uid, x, y); inspect(uid); return; }
  const lay = layoutFor(S.enc);
  // dropped on someone: same-size creatures trade places; any other overlap puts it back
  const other = preview.find(o=>{ if(o === drag.u) return false; const m = footN(o.size); return o.x < x + n && x < o.x + m && o.y < y + n && y < o.y + m; });
  if(other && (footN(other.size) !== n || other.x !== x || other.y !== y)){ const uid = drag.u.uid, u0 = drag.u; drag.g.classList.remove('dragging'); drag = null; placeToken(uid, u0.x, u0.y); return; }
  if(other){ lay.positions[other.key] = { x: drag.u.x, y: drag.u.y }; }
  lay.positions[drag.u.key] = { x, y };
  drag.g.classList.remove('dragging'); drag = null;
  S.odds[S.enc] = null; renderOdds();
  renderSetup(); scheduleSave();
});

/* ---------------- running the odds ---------------- */
let running = false, oddsJob = null;
/* the days are played by js/odds-runner.js (Web Workers, or short slices on this thread): the page stays usable and Cancel works */
async function runOdds(){
  if(running) return;
  running = true;
  const n = +S.settings.runs;
  const btn = document.getElementById('wt-btnRun'); btn.disabled = true;
  const cancel = document.getElementById('wt-btnCancel'); cancel.hidden = false; cancel.disabled = false;
  const prog = document.getElementById('wt-progress'); prog.style.display = 'block';
  const bar = prog.firstElementChild; bar.style.width = '0%';
  const status = document.getElementById('wt-runStatus');
  const base = nextSeed(), opts = simOpts(), seeds = [];
  for(let j=0;j<n;j++) seeds.push((base + j * 7919) >>> 0);
  const t0 = Date.now();
  let runs = null, failed = null;
  try{
    oddsJob = OddsRunner.start({ day: S.day, opts, seeds, onProgress: (d, t)=>{
      bar.style.width = (t ? d / t * 100 : 100) + '%';
      status.textContent = `Fighting… ${d} / ${t}`;
    } });
    runs = await oddsJob.done;
  }catch(err){ console.error(err); failed = err; }
  oddsJob = null;
  cancel.hidden = true; prog.style.display = 'none'; btn.disabled = false; running = false;
  if(failed){ status.textContent = 'The odds run failed: ' + (failed.message || failed); return; }
  if(!runs){ status.textContent = 'Cancelled. The earlier odds are still shown.'; return; }
  const summary = TacEngine.summarize(S.day, runs, opts);
  summary.seed = base;
  realEncounters().forEach(x=>S.odds[x.i] = summary);
  status.textContent = `Simulated the whole day ${n} times (seed ${base}) in ${((Date.now() - t0) / 1000).toFixed(1)} s.`;
  renderOdds();
  document.getElementById('wt-oddsBlock').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function cancelOdds(){ if(oddsJob){ document.getElementById('wt-btnCancel').disabled = true; oddsJob.cancel(); } }

function pct(x, d){ return (x*100).toFixed(d === undefined ? 0 : d) + '%'; }
/* the whole day at a glance (TacEngine.summarize already counts it): does the party clear every fight, does anyone die along the way,
   how much HP is left when the day ends, and how each fight goes; the tiles below are the selected fight only */
function dayStripHtml(sum){
  if(!sum || !sum.n || sum.cleared === undefined) return '';
  const fights = sum.encounters, hp = (sum.runs || []).map(r=>r.hpEnd).sort((a,b)=>a-b);
  const hpMed = hp.length ? hp[Math.floor((hp.length - 1) / 2)] : 0;
  const fine = (x, bad) => pct(x, x > 0 && x < .1 || x > .9 && x < 1 ? 1 : 0);
  const names = realEncounters();
  const chips = fights.map((f, k)=>{
    const x = names.find(q=>q.i === f.index), label = (x && x.e.name && String(x.e.name).trim()) || 'Fight ' + (k + 1);
    return `<span class="chip ${f.winRate < .9 ? 'warn':''}" title="Win rate when the party reaches it (${f.fought} of ${sum.n} days)">${esc(label)} <b>${fine(f.winRate)}</b></span>`;
  }).join('');
  return `<div class="daystrip" id="wt-dayStrip"><h4>The whole day <small>· ${sum.n} simulated days</small></h4>
    <div class="tiles">
      <div class="tile ${sum.cleared < .9 ? 'warn':''}"><div class="k">Party clears the day</div><div class="v">${fine(sum.cleared)}</div></div>
      <div class="tile ${sum.partyLost > .1 ? 'warn':''}"><div class="k">A fight is lost</div><div class="v">${fine(sum.partyLost)}</div></div>
      <div class="tile ${sum.anyDeath > .05 ? 'warn':''}"><div class="k">A PC dead at day's end</div><div class="v">${fine(sum.anyDeath)}</div></div>
      <div class="tile"><div class="k">Party HP at day's end</div><div class="v">${pct(hpMed)}<small> typical</small></div></div>
    </div>
    <div class="chips"><span class="k">Win rate per fight</span>${chips}</div></div>`;
}
function renderOdds(){
  const box = document.getElementById('wt-odds');
  const sum = S.odds[S.enc];
  if(!sum){ box.innerHTML = '<div class="empty">Run the odds to see how this fight tends to go.</div>'; return; }
  const E = sum.encounters.find(e=>e.index === S.enc);
  if(!E || !E.fought){ box.innerHTML = dayStripHtml(sum) + '<div class="empty">The party never reached this encounter in the simulated days (an earlier fight was lost every time).</div>'; return; }
  const k = realEncounters().findIndex(x=>x.i === S.enc);
  const reachNote = E.fought < sum.n ? ` <small>· reached in ${pct(E.fought/sum.n)} of days</small>` : '';
  box.innerHTML = `${dayStripHtml(sum)}
    <div class="tiles">
      <div class="tile ${E.winRate < .9 ? 'warn':''}"><div class="k">Party wins</div><div class="v">${pct(E.winRate, E.winRate>.99&&E.winRate<1?1:0)}${reachNote}</div></div>
      <div class="tile ${E.anyDeath > .05 ? 'warn':''}"><div class="k">A PC dies</div><div class="v">${pct(E.anyDeath, E.anyDeath<.1&&E.anyDeath>0?1:0)}</div></div>
      <div class="tile"><div class="k">Someone goes down</div><div class="v">${pct(E.anyDown)}</div></div>
      <div class="tile"><div class="k">Typical length</div><div class="v">${E.roundsMedian}<small> rounds</small></div></div>
      <div class="tile"><div class="k">Party HP left</div><div class="v">${pct(E.hpMedian)}<small> typical</small></div></div>
    </div>
    <div class="watch">
      <button class="primary-btn" data-watch="0.5">Watch a typical fight</button>
      <button class="ghost-btn" data-watch="0.1">Watch a bad one</button>
      <button class="ghost-btn" data-watch="0.9">Watch a good one</button>
      ${E.anyDeath > 0 ? '<button class="ghost-btn" data-watch="death">Watch one where a PC dies</button>' : ''}
    </div>
    <div class="odds-grid">
      <div class="panel">
        <h4>Party HP at the end of the fight</h4>
        <div class="sub">How many of the ${E.fought} fights ended with this much of the party's total HP left. Bad nights are on the left.</div>
        <div class="hist" id="wt-hist"></div>
      </div>
      <div class="panel">
        <h4>Who's in danger</h4>
        <div class="sub">Per fight, across ${E.fought} simulated fights.</div>
        <table class="pcs"><tr><th></th><th>Goes down</th><th>Dies</th><th>Dmg dealt</th><th>Dmg taken</th></tr>
          ${E.pcs.map(p=>`<tr><td>${esc(p.name)}</td><td class="${p.downed>.25?'hot':''}">${pct(p.downed)}</td><td class="${p.died>.02?'hot':''}">${pct(p.died, p.died>0&&p.died<.1?1:0)}</td><td>${p.dealt.toFixed(0)}</td><td>${p.taken.toFixed(0)}</td></tr>`).join('')}
        </table>
      </div>
    </div>
    <p class="help" style="margin-top:10px;">${sum.n} days from seed ${sum.seed}: the same day, maps and settings with this seed give these numbers again.</p>
    ${k > 0 ? `<p class="help" style="margin-top:10px;">The party arrives with whatever HP and resources they had left after the earlier encounter${k > 1 ? 's' : ''}.</p>` : ''}`;
  drawHist(E);
  box.querySelectorAll('[data-watch]').forEach(b=>b.onclick = ()=>watchFrom(sum, b.dataset.watch));
}
function drawHist(E){
  const host = document.getElementById('wt-hist');
  const bins = E.hpHist, max = Math.max(1, ...bins);
  const w = 420, h = 170, pad = { l: 8, r: 8, t: 10, b: 24 };
  const bw = (w - pad.l - pad.r) / bins.length;
  let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Histogram of party HP left">`;
  s += `<line x1="${pad.l}" y1="${h-pad.b}" x2="${w-pad.r}" y2="${h-pad.b}" stroke="#2e231b"/>`;
  bins.forEach((c,i)=>{
    const bh = c / max * (h - pad.t - pad.b);
    const x = pad.l + i*bw + 1, y = h - pad.b - bh, ww = bw - 2;
    if(c > 0) s += `<path class="bar" data-i="${i}" d="M${x},${h-pad.b} V${y+Math.min(4,bh)} Q${x},${y} ${x+Math.min(4,ww/2)},${y} H${x+ww-Math.min(4,ww/2)} Q${x+ww},${y} ${x+ww},${y+Math.min(4,bh)} V${h-pad.b} Z"/>`;
    s += `<rect data-i="${i}" x="${pad.l+i*bw}" y="${pad.t}" width="${bw}" height="${h-pad.t-pad.b}" fill="transparent"/>`;
  });
  [0, 50, 100].forEach(v=>{ const x = pad.l + (w-pad.l-pad.r)*v/100; s += `<text class="axis" x="${x}" y="${h-6}" text-anchor="${v===0?'start':v===100?'end':'middle'}">${v}%</text>`; });
  s += `</svg><div class="tip" id="wt-histTip"></div>`;
  host.innerHTML = s;
  const tip = host.querySelector('#wt-histTip');
  host.querySelectorAll('[data-i]').forEach(r=>{
    r.addEventListener('mousemove', ev=>{
      const i = +r.dataset.i, c = bins[i];
      host.querySelectorAll('.bar').forEach(b=>b.classList.toggle('hot', +b.dataset.i === i));
      tip.style.display = 'block';
      tip.innerHTML = `${i*10}–${i*10+10}% HP left · <b>${c}</b> fight${c===1?'':'s'} (${pct(c/E.fought)})`;
      const box = host.getBoundingClientRect();
      tip.style.left = Math.min(box.width - 190, ev.clientX - box.left + 12) + 'px'; tip.style.top = (ev.clientY - box.top - 34) + 'px';
    });
    r.addEventListener('mouseleave', ()=>{ tip.style.display = 'none'; host.querySelectorAll('.bar').forEach(b=>b.classList.remove('hot')); });
  });
}
function watchFrom(sum, which){
  const runs = sum.runs.filter(r=>r.encHp[S.enc] !== undefined);
  if(!runs.length) return;
  let pick;
  if(which === 'death'){
    pick = runs.find(r=>r.encDied[S.enc]);      // a run where someone died in this encounter (summarize noted it)
  } else {
    const q = +which;
    const sorted = runs.slice().sort((a,b)=>a.encHp[S.enc] - b.encHp[S.enc]);
    pick = sorted[Math.min(sorted.length-1, Math.floor(q * (sorted.length-1)))];
  }
  if(pick) startReplay(pick.seed);
}

/* ---------------- replay ---------------- */
function startReplay(seed){
  stopPlay();
  const res = TacEngine.runDay(S.day, Object.assign({}, simOpts(), { seed, record: true, until: S.enc }));      // the fights after this one are not played
  const r = res.find(x=>x.index === S.enc);
  if(!r){ document.getElementById('wt-runStatus').textContent = 'The party didn\'t survive long enough to reach this encounter in that run.'; return; }
  const frames = FightLog.framesOf(r.events);
  const units = {}; r.units.forEach(u=>units[u.uid] = u);
  frames.forEach(f=>{ for(const k in f) if(units[k] && !f[k].n) f[k].n = footN(units[k].size); });   // footprint side, for drawing
  // which area (if any) is still resolving at each step: from the 'aoe' line through the saves and effects it causes
  const AOE_TAIL = new Set(['save','effect','down','death','react','deathsave','trigger','fail','swallow','expel','heal','zone','zoneEnd']);
  const aoeAt = []; let open = -1;
  r.events.forEach((e,i)=>{ if(e.kind === 'aoe') open = i; else if(!AOE_TAIL.has(e.kind)) open = -1; aoeAt.push(open); });
  // lasting areas (Entangle's ground, Fog Cloud) that are up at each step
  const zonesAt = []; let live = [];
  r.events.forEach(e=>{ if(e.kind === 'zone') live = live.concat([e]); else if(e.kind === 'zoneEnd') live = live.filter(z=>z.zid !== e.zid); zonesAt.push(live); });
  S.replay = { events: r.events, frames, units, unitList: r.units, idx: 0, seed, won: r.won, aoeAt, zonesAt };
  setMode('replay');
  buildBoard(r.units);
  drawTerrain(layoutFor(S.enc).terrain);
  drawLight(lightFor(S.enc));
  // zoom to the part of the map the fight actually uses
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  frames.forEach(f=>{ for(const k in f){ const st = f[k]; x0 = Math.min(x0, st.x); y0 = Math.min(y0, st.y); x1 = Math.max(x1, st.x + (st.n || 1) - 1); y1 = Math.max(y1, st.y + (st.n || 1) - 1); } });
  if(isFinite(x0)){
    const pad = 2, minW = 12, minH = 8;
    let cw = Math.max(minW, x1 - x0 + 1 + pad*2), ch = Math.max(minH, y1 - y0 + 1 + pad*2);
    if(cw / ch > 1.6) ch = Math.ceil(cw / 1.6); else if(cw / ch < 1.2) cw = Math.ceil(ch * 1.2);
    cw = Math.min(cw, W()); ch = Math.min(ch, H());
    const cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2;
    const vx = Math.max(0, Math.min(W() - cw, cx - cw/2)), vy = Math.max(0, Math.min(H() - ch, cy - ch/2));
    svg.setAttribute('viewBox', `${vx*CELL} ${vy*CELL} ${cw*CELL} ${ch*CELL}`);
  }
  renderLog();
  const sc = document.getElementById('wt-scrub'); sc.max = r.events.length - 1; sc.value = 0;
  showFrame(0);
  window.scrollTo({ top: document.getElementById('wt-boardCard').getBoundingClientRect().top + window.scrollY - 12, behavior: 'smooth' });
  play();
}
function actorAt(idx){
  const ev = S.replay.events;
  for(let i=idx;i>=0;i--) if(ev[i].kind === 'turn') return ev[i].uid;
  return null;
}
function showFrame(idx){
  const R = S.replay; R.idx = idx;
  const f = R.frames[idx];
  for(const uid in f){ const st = f[uid], u = R.units[uid]; if(!u) continue; placeToken(uid, st.x, st.y); paintToken(uid, st, st.maxHp || u.maxHp, u.name); }
  for(const uid in tokenEls) if(!f[uid]) tokenEls[uid].g.style.display = 'none';      // a summon not made yet at this step
  // swallowed counts & grapple links
  layers.links.innerHTML = '';
  const inside = {};
  for(const uid in f){
    const st = f[uid];
    if(st.swallowedBy) inside[st.swallowedBy] = (inside[st.swallowedBy]||0) + 1;
    if(st.grappledBy && f[st.grappledBy]){ const g = f[st.grappledBy];
      el('line', { x1:cen(st).x, y1:cen(st).y, x2:cen(g).x, y2:cen(g).y, stroke:'#d9a24f', 'stroke-width':2, 'stroke-dasharray':'2 4', opacity:.8 }, layers.links); }
  }
  // over each token: what is on it (concentration, conditions), or what it has swallowed
  for(const uid in tokenEls){
    const st = f[uid] || {}, marks = [];
    if(inside[uid]) marks.push(`◉ ${inside[uid]} inside`);
    if(!st.dead && st.hp > 0){
      if(st.conc) marks.push('◈');
      (st.conds || []).slice(0, 2).forEach(c=>marks.push(FightLog.condShort(c)));
      if((st.conds || []).length > 2) marks.push('+' + (st.conds.length - 2));
    }
    tokenEls[uid].badge.textContent = marks.join(' ');
  }
  layers.areas.innerHTML = '';
  if(R.zonesAt) R.zonesAt[idx].forEach(drawZone);
  if(R.aoeAt && R.aoeAt[idx] >= 0) drawArea(R.events[R.aoeAt[idx]], false);
  const actor = actorAt(idx);
  const e = R.events[idx];
  const aimed = new Set(e.kind === 'aoe' ? e.hits || [] : e.target && e.target !== e.uid ? [e.target] : []);
  for(const uid in tokenEls){ tokenEls[uid].g.classList.toggle('active', uid === actor); tokenEls[uid].g.classList.toggle('aimed', aimed.has(uid)); }
  const who = actor && R.units[actor];
  document.getElementById('wt-roundBadge').innerHTML = (e.round > 0 ? `Round ${e.round}` : 'Initiative') + (who ? ` · <span class="side-${who.team}">${esc(who.name)}</span>` : '');
  showNow(idx);
  document.getElementById('wt-scrub').value = idx;
  renderInit(f, actor);
  if(inspectUid) renderInspect();
  syncLog(idx);
}
/* the line under the map: the event being shown, with its icon and key numbers */
function showNow(idx){
  const R = S.replay, x = FightLog.entry(R.events, R.frames, R.units, idx, null);
  const body = R.events[idx].kind === 'turn' || !(x.result || x.hp) ? esc(R.events[idx].text) : entryHtml(x, R.units);
  document.getElementById('wt-nowLine').innerHTML = `<span class="k t-${x.tone || 'plain'}">${x.icon} ${esc(x.kind)}</span>${body}`;
}
/* mark the current line and turn in the log and keep them in view */
function syncLog(idx){
  const logEl = document.getElementById('wt-log');
  let cur = null, head = null;
  logEl.querySelectorAll('.l').forEach(l=>{ const i = +l.dataset.i; l.classList.toggle('cur', i === idx); l.classList.toggle('future', i > idx); if(i <= idx && !l.hidden) cur = l; });
  logEl.querySelectorAll('.th').forEach(h=>{ const i = +h.dataset.i; h.classList.toggle('future', i > idx); if(i <= idx) head = h; h.classList.remove('on'); });
  if(head) head.classList.add('on');
  const at = cur && head && +head.dataset.i > +cur.dataset.i ? head : cur || head;
  if(at && at.getBoundingClientRect && logEl.clientHeight){
    const d = at.getBoundingClientRect().top - logEl.getBoundingClientRect().top;
    if(d < 60 || d > logEl.clientHeight - 40) logEl.scrollTop += d - logEl.clientHeight / 2;
  }
}
function renderInit(f, actor){
  const R = S.replay;
  const order = ((R.events[0] && R.events[0].order) || R.unitList.map(u=>u.uid)).slice();
  // summons made in the fight: after their owner (and the owner's earlier ones), from the step they appear
  R.unitList.forEach(u=>{ if(order.indexOf(u.uid) >= 0 || !f[u.uid]) return; let j = order.indexOf(u.owner); if(j < 0){ order.push(u.uid); return; } j++; while(j < order.length && R.units[order[j]] && R.units[order[j]].owner === u.owner) j++; order.splice(j, 0, u.uid); });
  document.getElementById('wt-initList').innerHTML = order.map(uid=>{
    const u = R.units[uid], st = f[uid] || {}; if(!u || (u.owner && !f[uid])) return '';
    const maxHp = st.maxHp || u.maxHp, frac = Math.max(0, Math.min(1, (st.hp||0) / maxHp));
    const gone = st.dead || (!st.onBoard && !st.swallowedBy && st.away !== 'under');
    const col = frac > .5 ? '#6fc28f' : frac > .25 ? '#d9a24f' : '#d9573f';
    const tag = st.dead ? 'dead' : st.down ? (st.stable ? 'stable' : `${st.ds}✓ ${st.df}✗`) : st.swallowedBy ? 'swallowed' : `${Math.round(st.hp)}/${maxHp}`;
    const conds = st.dead ? '' : (st.conds || []).map(c=>`<i class="cond" title="${esc(c)}">${esc(FightLog.condShort(c))}</i>`).join('');
    return `<div class="init-row ${uid===actor?'cur':''} ${gone?'gone':''}"><span class="dot" style="background:${u.team==='party'?'var(--party)':'var(--foe)'}"></span><span class="nm">${esc(u.name)}${conds}${st.slots || st.conc ? `<span class="spl">${st.slots ? 'slots ' + esc(st.slots) : ''}${st.conc ? ` · ◈ ${esc(st.conc)}` : ''}</span>` : ''}</span>
      <span><div class="mini-hp"><div style="width:${frac*100}%;background:${col}"></div></div><div class="mono" style="font-size:12px;color:var(--parchment-faint);text-align:right;">${tag}</div></span></div>`;
  }).join('');
}
/* what the log shows: side, one creature, and which groups of lines (saved with the settings) */
const logFilter = () => {
  const f = S.settings.logFilter || {};
  return { side: f.side || 'all', actor: (S.replay && S.replay.actor) || '', hidden: Object.assign({}, FightLog.DEFAULT_HIDDEN, f.hidden) };
};
function setLogFilter(change){
  S.settings.logFilter = Object.assign({}, S.settings.logFilter, change);
  scheduleSave(); renderLogFilters(); applyLogFilter(); if(S.replay) syncLog(S.replay.idx);
}
/* one entry's text: who → whom, the action, the roll, the outcome, the hit points */
function entryHtml(x, units){
  const nm = n => { const u = Object.keys(units).map(k=>units[k]).find(o=>o.name === n); return `<b class="side-${u ? u.team : 'none'}">${esc(n)}</b>`; };
  return `${x.who ? nm(x.who) + ' ' : ''}${x.to ? '→ ' + nm(x.to) + ' ' : ''}<span class="what">${esc(x.what)}</span>${x.tags.map(t=>` <i class="tag">${esc(t)}</i>`).join('')}${x.roll ? ` <span class="roll">${esc(x.roll)}</span>` : ''}${x.result ? ` <span class="res t-${x.tone}">${esc(x.result)}</span>` : ''}${x.hp ? ` <span class="hpc">${esc(x.hp)}</span>` : ''}`;
}
function renderLog(){
  const R = S.replay;
  R.model = FightLog.build(R.events, R.frames, R.units);
  const html = R.model.map(round=>`<section class="rnd"><div class="r">${esc(round.title)}</div>${round.turns.map(t=>{
    const sum = [t.dealt ? `${t.dealt} dmg` : '', t.downs ? `${t.downs} down` : ''].filter(Boolean).join(' · ');
    return `<div class="turn side-${t.team || 'none'}"><div class="th" data-i="${t.i}"><b>${esc(t.name)}</b><span class="thp">${esc(t.hp)}</span><span class="sum">${esc(sum)}</span></div>${t.rows.map(x=>{
      const parsed = x.result || x.tags.length || x.who;       // the full sentence is a click away on a shortened line
      return `<div class="l t-${x.tone || 'plain'}${x.key ? ' key key-' + x.key : ''}${x.sub ? ' sub' : ''}" data-i="${x.i}"><span class="ic">${x.icon}</span><span class="bd">${entryHtml(x, R.units)}</span>${parsed && x.what !== x.full ? `<button class="more" title="Show the full line" aria-label="Show the full line">▸</button><div class="full" hidden>${esc(x.full)}</div>` : ''}</div>`;
    }).join('')}</div>`;
  }).join('')}</section>`).join('');
  const logEl = document.getElementById('wt-log');
  logEl.innerHTML = html;
  logEl.querySelectorAll('.l, .th').forEach(l=>l.onclick = ev=>{
    const more = ev && ev.target && ev.target.closest && ev.target.closest('.more');
    if(more){ const full = l.querySelector('.full'); full.hidden = !full.hidden; more.textContent = full.hidden ? '▸' : '▾'; return; }
    stopPlay(); showFrame(+l.dataset.i);
  });
  renderLogFilters();
  applyLogFilter();
}
function renderLogFilters(){
  const box = document.getElementById('wt-logFilters'), R = S.replay;
  if(!box || !R) return;
  const f = logFilter();
  box.innerHTML = `<div class="lf-row"><span class="seg">${[['all','Everyone'],['party','Party'],['foes','Monsters']].map(([v,l])=>`<button data-side="${v}" class="${f.side === v ? 'on' : ''}">${l}</button>`).join('')}</span>
    <select id="wt-logActor" aria-label="Only lines about this creature"><option value="">any creature</option>${R.unitList.map(u=>`<option value="${esc(u.uid)}" ${f.actor === u.uid ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
    <div class="lf-row">${FightLog.CATS.map(([c,l])=>`<button class="lf-cat ${f.hidden[c] ? '' : 'on'}" data-cat="${c}" aria-pressed="${!f.hidden[c]}">${l}</button>`).join('')}</div>`;
  box.querySelectorAll('[data-side]').forEach(b=>b.onclick = ()=>setLogFilter({ side: b.dataset.side }));
  box.querySelectorAll('[data-cat]').forEach(b=>b.onclick = ()=>{ const hidden = logFilter().hidden; hidden[b.dataset.cat] = !hidden[b.dataset.cat]; setLogFilter({ hidden }); });
  const sel = box.querySelector('#wt-logActor'); if(sel) sel.onchange = ()=>{ R.actor = sel.value; applyLogFilter(); syncLog(R.idx); };
}
/* hide the lines the filter leaves out, and the turns and rounds left with none */
function applyLogFilter(){
  const R = S.replay; if(!R || !R.model) return;
  const f = logFilter(), rows = {};
  R.model.forEach(round=>round.turns.forEach(t=>t.rows.forEach(x=>rows[x.i] = x)));
  const logEl = document.getElementById('wt-log');
  logEl.querySelectorAll('.l').forEach(l=>{ const x = rows[+l.dataset.i]; l.hidden = !!x && !FightLog.visible(x, f); });
  const narrowed = f.side !== 'all' || f.actor;
  logEl.querySelectorAll('.turn').forEach(t=>{ t.hidden = !!narrowed && !t.querySelector('.l:not([hidden])'); });
  logEl.querySelectorAll('.rnd').forEach(r=>{ r.hidden = !r.querySelector('.turn:not([hidden])'); });
}
/* jump to the next or previous creature's turn */
function jumpTurn(dir){
  const R = S.replay; if(!R) return;
  stopPlay();
  let i = R.idx + dir;
  while(i > 0 && i < R.events.length - 1 && R.events[i].kind !== 'turn') i += dir;
  showFrame(Math.max(0, Math.min(R.events.length - 1, i)));
}

/* animation */
let playing = false, playToken = 0;
const speed = () => +document.getElementById('wt-speed').value;
const wait = ms => new Promise(r=>setTimeout(r, ms / speed()));
function tween(uid, from, to, ms){
  return new Promise(res=>{
    const t0 = performance.now(), dur = ms / speed();
    const step = now=>{ const k = Math.min(1, (now - t0) / dur);
      placeToken(uid, from.x + (to.x - from.x)*k, from.y + (to.y - from.y)*k);
      if(k < 1) requestAnimationFrame(step); else res(); };
    requestAnimationFrame(step);
  });
}
function floater(st, text, color){
  const c = cen(st), x = c.x, y = c.y;
  const t = el('text', { x, y: y - 18, class: 'floater', fill: color, 'text-anchor': 'middle' }, layers.fx);
  t.textContent = text;
  const t0 = performance.now(), dur = 900 / speed();
  const step = now=>{ const k = Math.min(1, (now - t0) / dur); t.setAttribute('y', y - 18 - k*18); t.setAttribute('opacity', 1 - k*k); if(k<1) requestAnimationFrame(step); else t.remove(); };
  requestAnimationFrame(step);
}
function strike(a, b, hit, ranged){
  const c1 = cen(a), c2 = cen(b), x1 = c1.x, y1 = c1.y, x2 = c2.x, y2 = c2.y;
  const line = el('line', { x1, y1, x2, y2, stroke: hit ? '#d9573f' : '#7d7866', 'stroke-width': ranged ? 2 : 3.5, 'stroke-linecap': 'round', 'stroke-dasharray': hit ? '' : '5 5', opacity: .9 }, layers.fx);
  setTimeout(()=>line.remove(), 420 / speed());
}
async function animateEvent(i){
  const R = S.replay, e = R.events[i], prev = R.frames[i-1] || R.frames[i];
  if(e.kind === 'move' && e.path && e.path.length){
    let p = e.from || prev[e.uid];
    for(const q of e.path){ await tween(e.uid, p, q, 110); p = q; }
    return;
  }
  if(e.kind === 'aoe'){
    layers.areas.innerHTML = '';
    const g = drawArea(e, true);
    const t0 = performance.now(), dur = 520 / speed();
    await new Promise(res=>{ const step = now=>{ const k = Math.min(1, (now - t0) / dur); g.setAttribute('opacity', String(k < .5 ? k*2 : 1 - (k-.5)*.6)); if(k < 1) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); });
    await wait(260); return;
  }
  const A = prev[e.uid], B = e.target ? (prev[e.target] || R.frames[i][e.target]) : null;
  const inArea = R.aoeAt && R.aoeAt[i] >= 0 && e.kind === 'save';
  if((e.kind === 'attack' || e.kind === 'save' || e.kind === 'react') && A && B && e.target){
    if(!inArea) strike(A, B, e.hit !== false, e.ranged);
    if(e.dmg) floater(B, (e.crit ? 'CRIT ' : '') + '-' + e.dmg, '#ff8a73');
    else if(e.kind === 'attack' && !e.hit) floater(B, 'miss', '#aca792');
    await wait(e.dmg ? 520 : 380); return;
  }
  if(e.kind === 'heal' && e.target && R.frames[i][e.target]){ const t = R.frames[i][e.target]; const m = e.text.match(/\+(\d+)/); floater(t, '+' + (m ? m[1] : ''), '#7fc08a'); await wait(420); return; }
  if(e.kind === 'digest' && e.dmg && R.frames[i][e.uid]){ const t = R.frames[i][e.uid]; floater(t, 'digesting', '#d98a5f'); await wait(380); return; }
  if(e.kind === 'turn' || e.kind === 'round'){ await wait(e.kind === 'round' ? 300 : 120); return; }
  await wait(['death','down','swallow','expel'].includes(e.kind) ? 520 : 260);
}
async function play(){
  if(!S.replay) return;
  if(S.replay.idx >= S.replay.events.length - 1) showFrame(0);
  playing = true; const my = ++playToken;
  document.getElementById('wt-btnPlay').textContent = '⏸';
  while(playing && my === playToken && S.replay && S.replay.idx < S.replay.events.length - 1){
    const i = S.replay.idx + 1;
    // show the line first, animate, then settle into the new state
    showNow(i);
    await animateEvent(i);
    if(my !== playToken) return;
    showFrame(i);
  }
  if(my === playToken) stopPlay();
}
function stopPlay(){ playing = false; playToken++; document.getElementById('wt-btnPlay').textContent = '▶'; }
document.getElementById('wt-btnPlay').onclick = ()=> playing ? stopPlay() : play();
document.getElementById('wt-btnStep').onclick = async ()=>{ stopPlay(); const R = S.replay; if(!R || R.idx >= R.events.length-1) return; const i = R.idx + 1; await animateEvent(i); showFrame(i); };
document.getElementById('wt-btnBack').onclick = ()=>{ stopPlay(); const R = S.replay; if(!R) return; showFrame(Math.max(0, R.idx - 1)); };
document.getElementById('wt-btnStart').onclick = ()=>{ stopPlay(); if(S.replay) showFrame(0); };
document.getElementById('wt-btnPrevTurn').onclick = ()=>jumpTurn(-1);
document.getElementById('wt-btnNextTurn').onclick = ()=>jumpTurn(1);
document.getElementById('wt-scrub').oninput =ev=>{ stopPlay(); showFrame(+ev.target.value); };
document.getElementById('wt-btnSetup').onclick = ()=>{ stopPlay(); S.replay = null; setMode('setup'); renderSetup(); };
document.addEventListener('keydown', ev=>{
  if(S.mode !== 'replay' || document.getElementById('viewWar').style.display === 'none' || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if(ev.key === ' '){ ev.preventDefault(); playing ? stopPlay() : play(); }
  if(ev.key === 'ArrowRight') document.getElementById(ev.shiftKey ? 'wt-btnNextTurn' : 'wt-btnStep').click();
  if(ev.key === 'ArrowLeft') document.getElementById(ev.shiftKey ? 'wt-btnPrevTurn' : 'wt-btnBack').click();
});

function setMode(m){
  S.mode = m;
  document.getElementById('wt-setupPanel').style.display = m === 'setup' ? '' : 'none';
  document.getElementById('wt-replayPanel').style.display = m === 'replay' ? '' : 'none';
  document.getElementById('wt-playControls').style.display = m === 'replay' ? '' : 'none';
  svg.classList.toggle('setup', m === 'setup');
  document.getElementById('wt-side').parentNode.classList.toggle('replaying', m === 'replay');     // a wider column for the log
  document.getElementById('wt-modeLabel').innerHTML = m === 'setup' ? (tool === 'move' ? SETUP_LABEL : document.getElementById('wt-modeLabel').innerHTML) :
    `<b>Replay</b> of run ${S.replay ? S.replay.seed : ''}${S.replay ? (S.replay.won ? ', the party wins' : ', the party loses') : ''}. Click a token to inspect it.`;
}
/* the setup card's tabs: Map, Fight, Rules, AI */
function showPane(name){
  if(!['map', 'fight', 'rules', 'ai'].includes(name)) name = 'map';
  S.settings.sideTab = name;
  document.querySelectorAll('#wt-setupPanel .side-tabs [data-pane]').forEach(b=>{ b.classList.toggle('on', b.dataset.pane === name); b.setAttribute('aria-selected', b.dataset.pane === name ? 'true' : 'false'); });
  document.querySelectorAll('#wt-setupPanel .pane').forEach(p=>{ p.hidden = p.dataset.pane !== name; });
}
document.querySelector('#wt-setupPanel .side-tabs').addEventListener('click', ev=>{
  const b = ev.target.closest('[data-pane]'); if(!b) return;
  showPane(b.dataset.pane); scheduleSave();
});

/* ---------------- tactical stats ---------------- */
function renderStats(){
  const enc = S.day.encounters[S.enc] || { monsters: [] };
  const groups = [...(S.day.players||[]).map(c=>({c,team:'party'})), ...(enc.monsters||[]).map(c=>({c,team:'foes'}))];
  document.getElementById('wt-statsBody').innerHTML = groups.map(({c,team}, gi)=>{
    const ex = c.ext || {};
    const acts = (c.actions||[]).filter(a=>a.type !== 'template' || TacEngine.inferRange);
    return `<div class="cr"><div class="cr-head">
      <span class="cr-name ${team}">${esc(c.name)}${(c.count||1)>1?' ×'+c.count:''}</span>
      <button class="mini-btn" data-swap-gi="${gi}" title="${team==='party' ? 'Move out of the party and into this encounter' : (c.count||1)>1 ? 'Move one of them into the party' : 'Move into the party'}">⇄ ${team==='party' ? 'Make enemy' : 'To party'}</button>
      <label class="cr-field">Speed <input type="number" step="5" min="0" data-c="${gi}" data-f="speed" value="${ex.speed ?? ''}" placeholder="30"></label>
      <label class="cr-field">Init <input type="number" data-c="${gi}" data-f="initBonus" value="${ex.initBonus ?? ''}" placeholder="+0"></label>
      <label class="cr-field"><input type="checkbox" data-c="${gi}" data-f="initAdvantage" ${ex.initAdvantage?'checked':''}> Init adv.</label>
      <label class="cr-field" title="Can Disengage as a bonus action"><input type="checkbox" data-c="${gi}" data-f="bonusDisengage" ${(ex.bonusDisengage===true || (ex.bonusDisengage!==false && (c.actions||[]).some(a=>a.actionSlot===1&&/cunning action|nimble escape|disengage/i.test(a.name||''))))?'checked':''}> Bonus Disengage</label>
      ${team==='party' ? '' : `<label class="cr-field" title="How it thinks: who it targets, whether it flees, what it knows of the party. Auto: legendary or lair actions, Legendary Resistance (even alone) or a reaction that acts on a foe make it a Boss">Smartness <select data-c="${gi}" data-f="aiTier" class="ai-sel">${[['auto', 'Auto (' + TacEngine.tierOf(Object.assign({}, c, { ext: Object.assign({}, c.ext, { aiTier: undefined }) })) + ')'],['mindless','Mindless'],['animal','Animal instinct'],['cunning','Cunning'],['boss','Boss']].map(([v,l])=>`<option value="${v}" ${(((ex.aiTier==='genius'?'cunning':ex.aiTier)||'auto')===v)?'selected':''}>${l}</option>`).join('')}</select></label>`}
      ${team==='party' ? '' : (()=>{ const mates = (enc.monsters||[]).filter(o=>o!==c && o.id); if(!mates.length) return ''; const rd = ex.rides || {};
        return `<label class="cr-field" title="Mounted combat (2024): it starts in the saddle of another creature of this encounter, which must be larger (the first rider of a group rides the first mount, and so on). Controlled: the mount moves on the rider's turn and only Dashes or Dodges; independent: the mount takes its own turns and the rider fights from the saddle">Rides <select data-c="${gi}" data-f="rides" class="ai-sel"><option value="">nothing</option>${mates.map(o=>`<option value="${esc(o.id)}" ${rd.id===o.id?'selected':''}>${esc(o.name)}</option>`).join('')}</select>${rd.id ? ` <select data-c="${gi}" data-f="ridesCtl" class="ai-sel"><option value="controlled" ${rd.ctl!=='independent'?'selected':''}>controlled</option><option value="independent" ${rd.ctl==='independent'?'selected':''}>independent</option></select>` : ''}</label>`; })()}
    </div><div class="acts">${acts.map((a,ai)=>{
      const fa = a.type === 'template' ? { ...a, name: a.templateOptions?.templateName || 'template', actionSlot: 4, target: 'self' } : a;
      const r = TacEngine.inferRange(fa);
      return `<div class="act"><span>${esc(fa.name || 'action')}<span class="slot">${SLOT_NAMES[fa.actionSlot] || ''}</span></span>
        <span><input type="number" step="5" min="0" class="${r.inferred?'auto':''}" data-c="${gi}" data-a="${ai}" value="${r.range}" title="${r.inferred?'Guessed from the name — type to set it':'Set in the day file'}"> ft</span></div>`; }).join('')}</div></div>`;
  }).join('');
  const body = document.getElementById('wt-statsBody');
  const creature = gi => groups[+gi].c;
  body.querySelectorAll('button[data-swap-gi]').forEach(b=>b.onclick = ()=>{ const g = groups[+b.dataset.swapGi]; swapSides(g.team + '|' + g.c.id); });
  body.querySelectorAll('input[data-f]').forEach(inp=>inp.onchange = ()=>{
    const c = creature(inp.dataset.c); c.ext = c.ext || {};
    const f = inp.dataset.f;
    if(f === 'initAdvantage'){ if(inp.checked) c.ext[f] = true; else delete c.ext[f]; }
    else if(f === 'bonusDisengage'){ const named = (c.actions||[]).some(a=>a.actionSlot===1&&/cunning action|nimble escape|disengage/i.test(a.name||'')); if(inp.checked === named) delete c.ext[f]; else c.ext[f] = inp.checked; }
    else if(inp.value.trim() === '') delete c.ext[f]; else c.ext[f] = +inp.value;
    if(!Object.keys(c.ext).length) delete c.ext;
    changed();
  });
  body.querySelectorAll('select[data-f="rides"],select[data-f="ridesCtl"]').forEach(sel=>sel.onchange = ()=>{
    const c = creature(sel.dataset.c); c.ext = c.ext || {};
    if(sel.dataset.f === 'rides'){ if(sel.value) c.ext.rides = { id: sel.value, ctl: (c.ext.rides && c.ext.rides.ctl) || 'controlled' }; else delete c.ext.rides; }
    else if(c.ext.rides) c.ext.rides = { id: c.ext.rides.id, ctl: sel.value };
    if(!Object.keys(c.ext).length) delete c.ext;
    changed(); renderStats();
  });
  body.querySelectorAll('select[data-f="aiTier"]').forEach(sel=>sel.onchange = ()=>{
    const c = creature(sel.dataset.c); c.ext = c.ext || {};
    if(sel.value === 'auto') delete c.ext.aiTier; else c.ext.aiTier = sel.value;
    if(!Object.keys(c.ext).length) delete c.ext;
    changed();
  });
  body.querySelectorAll('input[data-a]').forEach(inp=>inp.onchange = ()=>{
    const c = creature(inp.dataset.c), a = c.actions[+inp.dataset.a];
    a.ext = a.ext || {};
    if(inp.value.trim() === '') delete a.ext.range; else a.ext.range = Math.max(0, +inp.value);
    if(!Object.keys(a.ext).length) delete a.ext;
    inp.classList.remove('auto');
    changed();
  });
}
function changed(){
  S.odds = {}; renderOdds(); if(S.mode === 'setup') renderSetup(); scheduleSave();
  // the edit lives on the Forge's creature: refresh its cards and autosave
  try{ PARTY_PLAYERS.forEach(p=>p._warnings = validateMonster(p)); renderParty(); renderPartyBar(); renderMonsters(); refreshPreview(); }catch(e){}
}
/* ---------------- wiring ---------------- */
document.getElementById('wt-btnRun').onclick = runOdds;
document.getElementById('wt-btnCancel').onclick = cancelOdds;
document.getElementById('wt-btnOne').onclick = ()=> startReplay((Date.now() * 2654435761) >>> 0);
document.getElementById('wt-gap').oninput = ev=>{ const lay = layoutFor(S.enc); lay.gapFt = +ev.target.value; lay.positions = {}; document.getElementById('wt-gapVal').textContent = lay.gapFt + ' ft'; S.odds[S.enc] = null; renderOdds(); renderSetup(); scheduleSave(); };
// Auto-place (docs/ai-v2.md "Map features"): the engine picks everyone's starting square on this map; they can still be dragged after
document.getElementById('wt-btnAuto').onclick = ()=>{ const lay = layoutFor(S.enc); lay.positions = TacEngine.autoPlacement(S.day, S.enc, lay, { width: W(), height: H() }); S.odds[S.enc] = null; renderOdds(); renderSetup(); scheduleSave(); };
document.getElementById('wt-btnReset').onclick = ()=>{ const lay = layoutFor(S.enc); lay.positions = {}; S.odds[S.enc] = null; renderOdds(); renderSetup(); scheduleSave(); };
/* a new map size: a preset map is painted again at that size (keeping its starting distance); a hand-painted one starts over.
   Everyone goes back to their starting squares, which are absolute */
function resizeMaps(size){
  const kept = Object.keys(S.layouts).map(i => ({ i, id: mapPresetFor(i), gapFt: S.layouts[i].gapFt })).filter(k => k.id);
  S.settings.map = size; S.layouts = {}; S.odds = {};
  kept.forEach(k => {
    const cells = mapPresetCells(MAP_PRESETS.find(p => p.id === k.id), W(), H());
    S.layouts[k.i] = Object.assign({ gapFt: k.gapFt, positions: {} }, Object.keys(cells).length ? { terrain: { cells } } : {});
  });
  if(S.mode === 'replay'){ stopPlay(); S.replay = null; setMode('setup'); }
}
document.getElementById('wt-mapSize').onchange = ev=>{ resizeMaps(ev.target.value); renderOdds(); renderSetup(); scheduleSave(); };
/* "Fit map size" (data/maps.js mapSizeFor): the smallest offered size for the day's biggest fight; says so when it is already that */
document.getElementById('wt-btnFitMap').onclick = ()=>{
  const size = mapSizeFor(S.day), help = document.getElementById('wt-fitHelp');
  if(size === S.settings.map){ help.textContent = 'The map is already the right size for this day (' + size.replace('x', ' × ') + ').'; return; }
  if(Object.keys(S.layouts).length && !confirm('Changing the map size puts everyone back on their starting squares and clears maps you painted by hand. Go on?')) return;
  resizeMaps(size);
  document.getElementById('wt-mapSize').value = size;
  help.textContent = 'Map set to ' + size.replace('x', ' × ') + ' to fit this day.';
  renderOdds(); renderSetup(); scheduleSave();
};
document.getElementById('wt-surprise').onchange = ev=>{ S.settings.surprise = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-escape').onchange = ev=>{ S.settings.escape = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-climb').onchange = ev=>{ S.settings.climbDC = +ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-tpk').onchange = ev=>{ S.settings.tpkKills = ev.target.checked; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-prefight').onchange = ev=>{ S.settings.prefightBuffs = ev.target.checked; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-magearmor').onchange = ev=>{ S.settings.mageArmor = ev.target.checked; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-expectFights').onchange = ev=>{ S.settings.expectFights = ev.target.value === 'exact' ? undefined : +ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-rulesCounter').onchange = ev=>{ S.settings.rulesCounter = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-rulesRest').onchange = ev=>{ S.settings.rulesRest = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-rulesPlaneShift').onchange = ev=>{ S.settings.rulesPlaneShift = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-rulesWildShape').onchange = ev=>{ S.settings.rulesWildShape = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-morale').onchange = ev=>{ S.settings.morale = ev.target.value; S.odds = {}; renderOdds(); scheduleSave(); };
const knowNote = ()=>{ document.getElementById('wt-learnWarn').style.display = (S.settings.knowParty === 'learn' || S.settings.knowFoes === 'learn') ? '' : 'none'; };
document.getElementById('wt-knowParty').onchange = ev=>{ S.settings.knowParty = ev.target.value; knowNote(); S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-knowFoes').onchange = ev=>{ S.settings.knowFoes = ev.target.value; knowNote(); S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-runs').onchange = ev=>{ S.settings.runs = +ev.target.value; scheduleSave(); };
document.getElementById('wt-seed').onchange = ev=>{ S.settings.seed = cleanSeed(ev.target.value); ev.target.value = String(S.settings.seed); S.odds = {}; renderOdds(); scheduleSave(); };
document.getElementById('wt-randomSeed').onchange = ev=>{ S.settings.randomSeed = !!ev.target.checked; scheduleSave(); };
function renderAll(){
  document.getElementById('wt-dayName').innerHTML = `${esc(S.day.name || 'Adventuring day')}<small>${(S.day.players||[]).length} party · ${realEncounters().length} encounter${realEncounters().length===1?'':'s'}</small>`;
  document.getElementById('wt-surprise').value = S.settings.surprise;
  document.getElementById('wt-escape').value = S.settings.escape;
  document.getElementById('wt-runs').value = String(S.settings.runs);
  document.getElementById('wt-seed').value = String(oddsSeed());
  document.getElementById('wt-randomSeed').checked = !!S.settings.randomSeed;
  document.getElementById('wt-rulesRest').value = S.settings.rulesRest === 'full' ? 'full' : 'hitdice';
  document.getElementById('wt-morale').value = S.settings.morale || 'off';
  document.getElementById('wt-rulesCounter').value = S.settings.rulesCounter === '2014' ? '2014' : '2024';
  document.getElementById('wt-rulesPlaneShift').value = S.settings.rulesPlaneShift === '2014' ? '2014' : '2024';
  document.getElementById('wt-rulesWildShape').value = S.settings.rulesWildShape === '2014' ? '2014' : '2024';
  document.getElementById('wt-expectFights').value = +S.settings.expectFights > 0 ? String(S.settings.expectFights) : 'exact';
  document.getElementById('wt-knowParty').value = S.settings.knowParty || 'learn';
  document.getElementById('wt-knowFoes').value = S.settings.knowFoes || 'open';
  knowNote();
  showPane(S.settings.sideTab || 'map');
  document.getElementById('wt-tpk').checked = !!S.settings.tpkKills;
  document.getElementById('wt-prefight').checked = S.settings.prefightBuffs !== false;
  document.getElementById('wt-magearmor').checked = S.settings.mageArmor !== false;
  document.getElementById('wt-climb').value = String(S.settings.climbDC === undefined ? 10 : S.settings.climbDC);
  document.getElementById('wt-mapSize').value = S.settings.map;
  renderTabs();
  if(S.mode === 'setup') renderSetup();
  renderOdds();
  renderStats();
}

let dayHash = '';
const hashDay = () => JSON.stringify(S.day, (k, v) => k === '_warnings' ? undefined : v);
// called whenever the War Table page is opened
function show(){
  const h = hashDay();
  if(h !== dayHash){
    // the party or encounters changed in the Forge: old odds and replays no longer apply
    dayHash = h; stopPlay(); S.odds = {}; S.replay = null;
    // positions saved for creatures that no longer exist are simply ignored
    setMode('setup');
  }
  renderAll();
  if(S.mode === 'replay' && S.replay) showFrame(S.replay.idx);
}
(async function init(){
  try{
    const raw = await store.get();
    if(raw){ const w = JSON.parse(raw); if(w.layouts) S.layouts = w.layouts; if(w.settings){ const old = !w.settings.settingsVer; Object.assign(S.settings, w.settings); for(const k of ['partyAI','aiParty','aiFoes']) delete S.settings[k];     /* the old AI choices: everyone plays the one AI now, so they are dropped (they are not read anywhere) */ if(old){ S.settings.knowParty = 'learn'; S.settings.settingsVer = 2; } } if(typeof w.enc === 'number') S.enc = w.enc; }
  }catch(e){}
  ready = true;
  setMode('setup');
  // the Forge's encounter page shows each encounter's map: draw it again now the saved maps are in
  try{ renderForge(); }catch(e){}
})();
/* for the Forge: the settings and map one encounter is fought on (quick odds), and jumping straight to it */
function simOptsFor(i){
  const o = simOpts();
  o.layouts = S.layouts[i] ? { [i]: S.layouts[i] } : {};
  return o;
}
function openEncounter(i){ stopPlay(); S.enc = i; S.replay = null; setMode('setup'); renderAll(); scheduleSave(); }
/* saved maps in day files (docs/ai-v2.md "Phase 14"): an encounter's map as the day file keeps it, null when it has none */
function mapOf(i){
  const lay = S.layouts[i];
  if(!lay) return null;
  const cells = lay.terrain && lay.terrain.cells && Object.keys(lay.terrain.cells).length ? lay.terrain.cells : null;
  const pos = lay.positions && Object.keys(lay.positions).length ? lay.positions : null;
  if(!cells && !pos && (lay.gapFt === undefined || lay.gapFt === 30)) return null;
  return JSON.parse(JSON.stringify(Object.assign({ w: W(), h: H(), gapFt: lay.gapFt === undefined ? 30 : lay.gapFt }, cells ? { cells } : {}, pos ? { positions: pos } : {})));
}
/* a loaded day file's maps take the place of the saved layouts; the map size follows the first map's when it is one the War Table offers */
function setMaps(maps){
  S.layouts = {};
  (maps || []).forEach((m, i)=>{
    if(!m || typeof m !== 'object') return;
    S.layouts[i] = { gapFt: typeof m.gapFt === 'number' ? m.gapFt : 30, positions: m.positions && typeof m.positions === 'object' ? JSON.parse(JSON.stringify(m.positions)) : {} };
    if(m.cells && typeof m.cells === 'object') S.layouts[i].terrain = { cells: JSON.parse(JSON.stringify(m.cells)) };
  });
  const first = (maps || []).find(m => m && m.w && m.h), size = first ? first.w + 'x' + first.h : '';
  if(size && MAP_SIZES.includes(size)) S.settings.map = size;
  S.odds = {}; S.replay = null;
  if(ready){ if(S.mode !== 'setup') setMode('setup'); renderAll(); }
  scheduleSave();
}
/* the Forge moved, copied or deleted encounters: maps are kept by encounter number, so each goes along with its own. order[i] is the old number
   of what is encounter i now (a copy names the same one twice, and gets a map of its own) */
function reorderMaps(order){
  const old = S.layouts;
  S.layouts = {};
  order.forEach((from, i)=>{ if(old[from]) S.layouts[i] = JSON.parse(JSON.stringify(old[from])); });
  S.enc = Math.max(0, order.indexOf(S.enc));
  stopPlay(); S.odds = {}; S.replay = null;
  scheduleSave();
}
window.WarTable = { show, swapSides, simOpts: simOptsFor, openEncounter, nextSeed, mapPreset: mapPresetFor, setMapPreset, mapOf, setMaps, reorderMaps, seed: () => ({ seed: oddsSeed(), random: !!S.settings.randomSeed }) };

})();

if(location.hash) showView(location.hash.slice(1), true);
