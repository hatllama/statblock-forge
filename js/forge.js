/* =====================================================================
   FORGE — the workshop view: party and encounters, creature sheets, library, character sheets, autosave.
   Load order: the last Forge file (js/forge-format.js → js/forge-editors.js → js/forge-import.js → this), before the
   engine files (js/engine/). Uses the DOM; the Node tests only load it in a stub page (tests/smoke.js). The Forge files
   share globals: js/forge-format.js is the save format (validation, export, checkRealSchema, escapeHtml),
   js/forge-editors.js the editors on a creature's sheet (actions, spellbook, audit, saves, combat style),
   js/forge-import.js the statblock import (the parse button and the built-in reader). This file runs the start-up
   render at its end.
   Contents (grep the banner text, in file order):
     - State, THE WORKSHOP (sidebar, main panel, party bar, creature sheet, read-only statblock, encounter,
       quick odds, library, class roster, resources, character sheets, statblock import, events)
     - View switching, Load a day file, Init, Persistence (autosave)
   ===================================================================== */

/* (the editors on a creature's sheet — actions, spellbook, audit, saves, combat style — are js/forge-editors.js) */

/* ---------------------------------------------------------
   State
--------------------------------------------------------- */
let encounters = [ freshEncounter() ];
let activeIdx = 0;

function freshEncounter(){
  return { monsters: [], playersSurprised:false, monstersSurprised:false, shortRest:false };
}
/* The example day a first-time visitor starts with (and "Reset to defaults" brings back): SRD monsters against the built-in
   level-5 party, rising from an easy fight to a dragon, so there is something to run straight away. */
const STARTER_DAY = [
  { name: 'Goblin ambush', map: 'forest', monsters: [['Goblin Boss', 1], ['Goblin Warrior', 10]] },
  { name: 'Giants at the ford', monsters: [['Hill Giant', 2], ['Ogre', 2]] },
  { name: 'The red dragon', shortRest: true, monsters: [['Young Red Dragon', 1]] },
];
function starterEncounters(){
  try{
    return STARTER_DAY.map(s=>{
      const monsters = s.monsters.map(([name, count])=>{
        const src = SRD_MONSTERS.find(x=>x.name === name);
        const m = StatblockParser.parse(src.text).monsters[0];
        m.count = count;
        finishParsed([m]);
        m.src = 'SRD 5.2';
        return m;
      });
      return Object.assign(freshEncounter(), { name: s.name, monsters, shortRest: !!s.shortRest });
    });
  }catch(e){ console.error(e); return [ freshEncounter() ]; }
}
/* the example day's maps live with the War Table; only an untouched (open field) map is replaced */
function starterMaps(){
  if(!window.WarTable || !WarTable.setMapPreset) return;
  STARTER_DAY.forEach((s, i)=>{ if(s.map && WarTable.mapPreset(i) === 'open') WarTable.setMapPreset(i, s.map); });
}
/* encounters were moved, copied, deleted or added: the War Table keeps maps by encounter number, so tell it which old number each one had
   (-1: a new one, which starts on an open field) */
function reorderMaps(order){
  try{ if(window.WarTable && WarTable.reorderMaps) WarTable.reorderMaps(order); }catch(e){ console.error(e); }
}
function addEncounter(){
  encounters.push(freshEncounter());
  reorderMaps(encounters.map((x, i)=>i < encounters.length - 1 ? i : -1));
  return encounters.length - 1;
}
/* the encounter's light (docs/ai-v2.md "Phase 10"): absent = bright, as before; the War Table and the engine read the same field */
const LIGHTS = { sun: 'Sunlight', dim: 'Dim light', dark: 'Darkness (torches)' };
function lightSelectHtml(e, attrs){
  return `<select ${attrs} title="The fight's light. In dim light or darkness, creatures without darkvision carry a torch (bright 20 ft, dim 20 ft more). Sunlight: Sunlight Sensitivity applies."><option value="">Bright light</option>${Object.keys(LIGHTS).map(k=>`<option value="${k}" ${e.light === k ? 'selected' : ''}>${LIGHTS[k]}</option>`).join('')}</select>`;
}
/* does a monster of this encounter have lair actions (the "Lair actions" toggle shows then; lairActions: false turns them off) */
function encHasLair(e){
  return !!(e && (e.monsters || []).some(m => (m.actions || []).some(a => a.actionSlot === 3)));
}
function uid(){
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c=>{
    const r = Math.random()*16|0, v = c==='x'?r:(r&0x3|0x8);
    return v.toString(16);
  });
}

/* =========================================================
   THE WORKSHOP — a sidebar (party, encounters, library, import, file) and one main panel.
   The main panel shows whatever is selected: a creature's sheet, an encounter, the library,
   the statblock importer or save & load.
   Creature keys stay as before: 'p3' = party member 3, '2' = monster 2 of encounters[activeIdx].
   ========================================================= */
let sel = { kind: 'enc', e: 0 };
const statView = new Set();          // creature ids shown as a read-only statblock
const CLASS_LIST = ['artificer','barbarian','bard','cleric','druid','fighter','monk','paladin','ranger','rogue','sorcerer','warlock','wizard'];
const SIZES = ['Tiny','Small','Medium','Large','Huge','Gargantuan'];
const encName = (e, i) => (e && e.name && String(e.name).trim()) || `Encounter ${i + 1}`;
const keyOfSel = () => sel.kind === 'pc' ? 'p' + sel.i : sel.kind === 'mon' ? String(sel.i) : null;

function select(next){
  sel = next; capNoteText = '';
  if(sel.kind === 'mon' || sel.kind === 'enc' || sel.kind === 'import') activeIdx = Math.max(0, Math.min(encounters.length - 1, sel.e | 0));
  renderForge();
  // bring the panel into view: above it after scrolling down, or below the stacked sidebar on a phone
  const main = document.querySelector('.forge-main');
  const stacked = window.matchMedia && window.matchMedia('(max-width:860px)').matches;
  if(main && (main.getBoundingClientRect().top < 0 || (stacked && currentView === 'forge'))) main.scrollIntoView({ block: 'start', behavior: stacked ? 'smooth' : 'auto' });
  scheduleSave();
}
/* keep the selection pointing at something that exists */
function fixSel(){
  if(sel.kind === 'pc' && !PARTY_PLAYERS[sel.i]) sel = PARTY_PLAYERS.length ? { kind: 'pc', i: PARTY_PLAYERS.length - 1 } : { kind: 'enc', e: 0 };
  if((sel.kind === 'enc' || sel.kind === 'mon' || sel.kind === 'import') && !encounters[sel.e]) sel = { kind: 'enc', e: Math.max(0, encounters.length - 1) };
  if(sel.kind === 'mon' && !encounters[sel.e].monsters[sel.i]) sel = { kind: 'enc', e: sel.e };
  if(sel.kind === 'mon' || sel.kind === 'enc' || sel.kind === 'import') activeIdx = sel.e;
}

/* ---------------- sidebar ---------------- */
/* the tier a monster plays on when its Smartness is Auto (from its Intelligence and type) */
function tierOfSafe(c){
  try{ if(window.TacEngine && TacEngine.tierOf){ const t = TacEngine.tierOf(Object.assign({}, c, { ext: Object.assign({}, c.ext, { aiTier: undefined }) })); return t.charAt(0).toUpperCase() + t.slice(1); } }catch(e){}
  return '?';
}
function crText(c){ return c.cr !== undefined && c.cr !== '' && c.cr !== '—' ? 'CR ' + c.cr : ''; }
function renderSide(){
  const side = document.getElementById('forgeSide'); if(!side) return;
  const on = (k, extra) => sel.kind === k && (!extra || extra());
  const dot = c => (c._warnings && c._warnings.length) ? '<span class="ae-dot" title="Has possible issues"></span>' : '';
  const libN = libraryItems().length;
  let h = `<div class="side-tools">
      <button class="side-tool main ${on('import')?'on':''}" data-go="import" title="Paste a statblock">＋ Statblock</button>
      <button class="side-tool ${on('library')?'on':''}" data-go="library" title="Saved creatures and official monsters">Library${libN ? ` <b>${libN}</b>` : ''}</button>
      <button class="side-tool ${on('file')?'on':''}" data-go="file" title="Download, load, day name">Save &amp; load</button>
    </div>`;
  h += `<div class="side-group"><div class="side-h"><span>Party</span><button class="side-plus ${on('roster')?'on':''}" data-add-pc title="Add a party member from a character sheet or a ready-made build">＋ Add</button></div>`;
  h += PARTY_PLAYERS.map((p, i)=>`<button class="side-row ${on('pc', ()=>sel.i===i)?'on':''}" data-sel-pc="${i}">
      <span class="sr-name">${faceOf(p) ? `<img class="face-sm" src="${faceOf(p)}" alt="">` : ''}${escapeHtml(p.name || 'Unnamed')}${dot(p)}</span>
      <span class="sr-meta">${p.class ? escapeHtml(`${p.class.type} ${p.class.level}`) + ' · ' : ''}AC ${p.AC} · ${p.hp} HP</span></button>`).join('') || '<div class="side-empty">No party members yet.</div>';
  h += `</div><div class="side-label">Encounters</div>`;
  encounters.forEach((e, ei)=>{
    const od = oddsFor(ei), fresh = od && od.sig === oddsSig(ei);
    const badge = fresh && od.E ? `<span class="odds-badge ${od.E.winRate < .7 ? 'bad' : od.E.winRate < .95 ? 'mid' : 'good'}" title="Party wins ${Math.round(od.E.winRate*100)}% (quick odds)">${Math.round(od.E.winRate*100)}%</span>` : '';
    h += `<div class="side-group"><button class="side-h enc ${on('enc', ()=>sel.e===ei)?'on':''}" data-sel-enc="${ei}"><span>${escapeHtml(encName(e, ei))}</span>${badge}</button>`;
    h += e.monsters.map((m, mi)=>`<button class="side-row sub ${on('mon', ()=>sel.e===ei && sel.i===mi)?'on':''}" data-sel-mon="${ei}:${mi}">
        <span class="sr-name">${(m.count||1) > 1 ? `<i>${m.count}×</i> ` : ''}${escapeHtml(m.name || 'Unnamed')}${dot(m)}</span>
        <span class="sr-meta">${escapeHtml([crText(m), 'AC ' + m.AC, m.hp + ' HP', ((m.ext && m.ext.aiTier && m.ext.aiTier !== 'auto') ? m.ext.aiTier.charAt(0).toUpperCase() + m.ext.aiTier.slice(1) : tierOfSafe(m)) + ' AI'].filter(Boolean).join(' · '))}</span></button>`).join('');
    h += `<button class="side-add" data-import-to="${ei}">＋ add creatures</button></div>`;
  });
  h += `<button class="side-new" data-new-enc>＋ New encounter</button>`;
  // on a narrow screen the list folds behind this button (the CSS hides it on wide ones)
  const here = sel.kind === 'pc' ? (PARTY_PLAYERS[sel.i] || {}).name : sel.kind === 'mon' ? ((encounters[sel.e] || { monsters: [] }).monsters[sel.i] || {}).name : sel.kind === 'enc' ? encName(encounters[sel.e], sel.e) : { roster: 'Add a party member', library: 'Library', file: 'Save & load', import: 'Paste a statblock' }[sel.kind];
  side.innerHTML = `<button class="side-toggle" data-side-toggle aria-expanded="${sideOpen}"><span>Party &amp; encounters <small>${escapeHtml(here || '')}</small></span><span>${sideOpen ? '▴' : '▾'}</span></button><div class="side-body ${sideOpen ? 'open' : ''}">${h}</div>`;
}
let sideOpen = false;
document.getElementById('forgeSide').addEventListener('click', ev=>{
  const b = ev.target.closest('button'); if(!b) return;
  if(b.dataset.sideToggle !== undefined){ sideOpen = !sideOpen; renderSide(); return; }
  sideOpen = false;
  if(b.dataset.go) return select({ kind: b.dataset.go, e: activeIdx });
  if(b.dataset.selPc !== undefined) return select({ kind: 'pc', i: +b.dataset.selPc });
  if(b.dataset.selEnc !== undefined) return select({ kind: 'enc', e: +b.dataset.selEnc });
  if(b.dataset.selMon){ const [e, i] = b.dataset.selMon.split(':').map(Number); return select({ kind: 'mon', e, i }); }
  if(b.dataset.importTo !== undefined) return select({ kind: 'import', e: +b.dataset.importTo });
  if(b.dataset.addPc !== undefined) return select({ kind: 'roster' });
  if(b.dataset.newEnc !== undefined){ const e = addEncounter(); refreshPreview(); return select({ kind: 'enc', e }); }
});

/* ---------------- swapping sides (the moves themselves are in forge-swap.js); also the War Table's ---------------- */
function swapDone(r){ if(r){ renderPartyBar(); refreshPreview(); } return r; }
function swapPartyMember(pi, ei){ return swapDone(swapToFoes(PARTY_PLAYERS, encounters, pi, ei, uid)); }
function swapMonster(ei, mi){ return swapDone(swapToParty(PARTY_PLAYERS, encounters, ei, mi, uid)); }

/* ---------------- the main panel ---------------- */
function renderMain(){
  const dyn = document.getElementById('forgeDynamic');
  document.getElementById('panelImport').style.display = sel.kind === 'import' ? '' : 'none';
  document.getElementById('panelFile').style.display = sel.kind === 'file' ? '' : 'none';
  if(sel.kind === 'import'){ dyn.innerHTML = ''; fillImportTargets(); return; }
  if(sel.kind === 'file'){ dyn.innerHTML = ''; return; }
  if(sel.kind === 'library'){ dyn.innerHTML = libraryHtml(); return; }
  if(sel.kind === 'roster'){ dyn.innerHTML = rosterHtml(); return; }
  if(sel.kind === 'enc'){ dyn.innerHTML = introHtml() + encounterHtml(sel.e); return; }
  const key = keyOfSel(), c = key !== null ? creatureByKey(key) : null;
  if(!c){ sel = { kind: 'enc', e: activeIdx }; dyn.innerHTML = encounterHtml(activeIdx); return; }
  c._warnings = validateMonster(c);
  dyn.innerHTML = statView.has(c.id) ? statblockPage(key, c) : sheetHtml(key, c);
}
function renderForge(){ fixSel(); renderSide(); renderMain(); }
/* the names the rest of the site (and the War Table's stats panel) calls */
function renderParty(){ renderForge(); }
function renderMonsters(){ renderForge(); }
function renderAll(){ renderForge(); refreshPreview(); }

/* ---------------- party bar (above the War Table) ---------------- */
function renderPartyBar(){
  const bar = document.getElementById('partyBar');
  bar.innerHTML = PARTY_PLAYERS.map((p,i) =>
    `<div class="chip chip-link" data-chip="${i}" title="${escapeAttr(`${p.name}: ${p.class?.type || ''} ${p.class?.level ?? ''}, AC ${p.AC}, ${p.hp} HP. Click to edit in the Forge`)}">${faceOf(p) ? `<img class="face-sm" src="${faceOf(p)}" alt="">` : ''}<b>${escapeHtml(p.name)}</b> · ${p.hp} HP</div>`
  ).join('');
}
document.getElementById('partyBar').addEventListener('click', ev=>{
  const chip = ev.target.closest('[data-chip]'); if(!chip) return;
  if(currentView !== 'forge') showView('forge');
  select({ kind: 'pc', i: +chip.dataset.chip });
});

/* ---------------- a party member's face (ext.face, a small data URL; docs/ai-v2.md "Faces") ---------------- */
function facePicker(key, c){
  const f = faceOf(c);
  return `<div class="face-pick">
    <label class="face-img" title="${f ? 'Change the face' : 'Add a face: a small picture'}">${f ? `<img src="${f}" alt="${escapeAttr(c.name || 'Face')}">` : '<span>＋ face</span>'}<input type="file" accept="image/*" data-face-file="${key}" hidden></label>
    ${f ? `<button class="mini-btn" data-face-clear="${key}" title="Remove the face">Remove</button>` : ''}
  </div>`;
}
function setFace(c, url){
  if(!c) return;
  if(url && faceOk(url)) c.ext = Object.assign({}, c.ext, { face: url });
  else if(c.ext && 'face' in c.ext){ const { face, ...rest } = c.ext; if(Object.keys(rest).length) c.ext = rest; else delete c.ext; }
  renderPartyBar(); refreshPreview(); renderForge();
}
/* shrink a picture to a FACE_PX square (centre crop) as a JPEG: a few KB, so a party file stays small */
function shrinkFace(file){
  return new Promise((resolve, reject)=>{
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Couldn\'t read that file.'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That isn\'t a picture this browser can read.'));
      img.onload = () => {
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, s = Math.min(w, h);
        if(!s){ reject(new Error('That picture is empty.')); return; }
        const cv = document.createElement('canvas'); cv.width = cv.height = FACE_PX;
        const g = cv.getContext('2d');
        g.fillStyle = '#1a140e'; g.fillRect(0, 0, FACE_PX, FACE_PX);
        g.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, FACE_PX, FACE_PX);
        let url = cv.toDataURL('image/jpeg', 0.82);
        if(!faceOk(url)) url = cv.toDataURL('image/jpeg', 0.5);
        faceOk(url) ? resolve(url) : reject(new Error('That picture is too detailed to shrink small enough.'));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

/* ---------------- a creature's sheet ---------------- */
const num = v => (v === undefined || v === null) ? '' : v;
function xv(c, k){ return c.ext && c.ext[k] !== undefined ? c.ext[k] : undefined; }
function cfInput(key, f, label, val, attrs, tip){
  return `<label class="sf"><span>${label}</span><input data-cf="${f}" data-owner="${key}" value="${escapeAttr(String(num(val)))}" ${attrs || ''} ${tip ? `title="${escapeAttr(tip)}"` : ''}></label>`;
}
function exInput(key, k, label, val, attrs, tip){
  return `<label class="sf"><span>${label}</span><input data-ext="${k}" data-owner="${key}" value="${escapeAttr(String(num(val)))}" ${attrs || ''} ${tip ? `title="${escapeAttr(tip)}"` : ''}></label>`;
}
function exCheck(key, k, label, checked, tip){
  return `<label class="sc" ${tip ? `title="${escapeAttr(tip)}"` : ''}><input type="checkbox" data-ext="${k}" data-owner="${key}" ${checked ? 'checked' : ''}> ${label}</label>`;
}
function listVal(c, k){ return ((c.ext && c.ext[k]) || []).join(', '); }
function bonusDisengageOn(c){
  return (c.ext && c.ext.bonusDisengage === true) || (!(c.ext && c.ext.bonusDisengage === false) && (c.actions||[]).some(a=>a.actionSlot===1&&/cunning action|nimble escape|disengage/i.test(a.name||'')));
}
/* the sheet's tabs: every pane is in the page, the others are hidden; the choice stays while moving between creatures */
const SHEET_TABS = [['core', 'Core'], ['spells', 'Spells &amp; resources'], ['move', 'Movement &amp; defences'], ['tactics', 'Tactics'], ['adv', 'Advanced']];
let sheetTab = 'core';
const paneOpen = id => `<div class="sheet-pane" data-sheet-pane="${id}" ${sheetTab === id ? '' : 'hidden'}>`;
function sheetTabCount(c, id){
  const sb = c.ext && c.ext.spellbook;
  const n = id === 'core' ? (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook)).length : id === 'spells' ? ((sb && sb.spells) || []).length : 0;
  return n ? ` <small>${n}</small>` : '';
}
function showSheetTab(id){
  sheetTab = id;
  document.querySelectorAll('#forgeDynamic [data-sheet-tab]').forEach(b=>{ b.classList.toggle('on', b.dataset.sheetTab === id); b.setAttribute('aria-selected', b.dataset.sheetTab === id ? 'true' : 'false'); });
  document.querySelectorAll('#forgeDynamic [data-sheet-pane]').forEach(p=>{ p.hidden = p.dataset.sheetPane !== id; });
}
function sheetHtml(key, c){
  const pc = key[0] === 'p';
  const sv = (c.ext && c.ext.saves) || {};
  const sizeSel = `<select data-ext="size" data-owner="${key}" aria-label="Size">${SIZES.map(z=>`<option ${((c.ext&&c.ext.size)||'Medium')===z?'selected':''}>${z}</option>`).join('')}</select>`;
  const ident = pc
    ? `${sizeSel}<select data-cf="class.type" data-owner="${key}" aria-label="Class">${c.class ? '' : '<option value="" selected disabled>no class</option>'}${CLASS_LIST.map(x=>`<option ${c.class?.type===x?'selected':''}>${x}</option>`).join('')}</select>
       <label class="inl">level <input data-cf="class.level" data-owner="${key}" type="number" min="1" max="20" value="${c.class ? c.class.level ?? 1 : ''}"></label>`
    : `${sizeSel}<input class="inl-type" data-cf="type" data-owner="${key}" value="${escapeAttr(c.type || '')}" placeholder="type" aria-label="Creature type">
       <label class="inl">CR <input data-cf="cr" data-owner="${key}" value="${escapeAttr(c.cr || '')}" style="width:52px"></label>
       <label class="inl">× <input data-cf="count" data-owner="${key}" type="number" min="1" max="${sideCap()}" value="${c.count ?? 1}" style="width:52px" title="How many of this creature (at most ${sideCap()} in one encounter)"></label>`;
  return `<article class="sheet" data-key="${key}">
    <div class="sheet-top">
      ${pc ? facePicker(key, c) : ''}
      <div class="sheet-id">
        <input class="sheet-name" data-cf="name" data-owner="${key}" value="${escapeAttr(c.name || '')}" aria-label="Name" placeholder="Name">
        <div class="sheet-sub">${ident}</div>
      </div>
      <div class="sheet-tools">
        <div class="seg"><button class="on">Edit</button><button data-statview="${key}">Statblock</button></div>
        ${pc ? '' : `<button class="mini-btn" data-lib-save="${key}" title="Keep a copy in the library to reuse in other encounters">Save to library</button>`}
        ${pc ? `<button class="mini-btn" data-swap="${key}" title="Move out of the party and into this encounter as an enemy">⇄ Enemy in ${escapeHtml(encName(encounters[swapTarget(c, encounters, activeIdx)], swapTarget(c, encounters, activeIdx)))}</button>`
             : `<button class="mini-btn" data-swap="${key}" title="${(c.count || 1) > 1 ? 'Move one of them' : 'Move it'} into the party">⇄ Join the party</button>`}
        <button class="mini-btn" data-dup="${key}" title="Duplicate">Duplicate</button>
        <button class="mini-btn danger" data-del="${key}">${pc ? 'Remove' : 'Delete'}</button>
      </div>
    </div>
    <div id="warn-${key}">${warningsHtml(c, key)}</div>
    ${swapNote(c, pc) ? `<p class="swap-note">${escapeHtml(swapNote(c, pc))}</p>` : ''}

    <div class="sheet-tabs" role="tablist" aria-label="Parts of the sheet">${SHEET_TABS.map(([id, label])=>`<button role="tab" data-sheet-tab="${id}" class="${sheetTab === id ? 'on' : ''}" aria-selected="${sheetTab === id}">${label}${sheetTabCount(c, id)}</button>`).join('')}</div>

    ${paneOpen('core')}
    <section class="sh">
      <h3>Toughness</h3>
      <div class="sh-grid">
        ${cfInput(key, 'AC', 'Armor class', c.AC, 'type="number"')}
        ${cfInput(key, 'hp', 'Hit points', c.hp, 'type="number"')}
        ${exInput(key, 'initBonus', 'Initiative', xv(c,'initBonus'), 'type="number" placeholder="+0"')}
        ${exInput(key, 'legendaryResistance', 'Legendary resistance', xv(c,'legendaryResistance'), 'type="number" min="0" placeholder="—"', 'Uses per day. The War Table spends them to turn failed saves that matter (disabling conditions, big damage) into successes.')}
        ${exInput(key, 'luck', 'Luck points', xv(c,'luck'), 'type="number" min="0" placeholder="—"', 'Lucky feat: points per long rest. Spent to reroll a hit against it or a failed save that matters.')}
      </div>
      <div class="sh-checks">${exCheck(key, 'initAdvantage', 'Initiative with advantage', !!xv(c,'initAdvantage'))}</div>
    </section>

    <section class="sh">
      <h3>Saving throws <small>blank = the average save</small></h3>
      <div class="saves6">${SAVE_ABS.map(([k,l])=>`<label>${l}<input type="number" data-save="${k}" data-owner="${key}" value="${typeof sv[k] === 'number' ? sv[k] : ''}" placeholder="${c.saveBonus ?? 0}"></label>`).join('')}</div>
    </section>

    <section class="sh">
      <h3>Actions</h3>
      ${actionEditor(key, c)}
    </section>
    </div>

    ${paneOpen('spells')}
    <section class="sh">
      <h3>Spellcasting</h3>
      ${spellbookPanel(key, c)}
    </section>

    <section class="sh">
      <h3>Resources</h3>
      ${resourcesPanel(key, c)}
    </section>

    <section class="sh">
      <h3>Magic items</h3>
      ${itemsPanel(key, c)}
    </section>
    </div>

    ${paneOpen('move')}
    <section class="sh">
      <h3>Movement</h3>
      <div class="sh-grid">
        ${exInput(key, 'speed', 'Walk (ft)', xv(c,'speed'), 'type="number" step="5" min="0" placeholder="30"')}
        ${exInput(key, 'fly', 'Fly (ft)', xv(c,'fly'), 'type="number" step="5" min="0" placeholder="—"', 'Flyers ignore difficult ground and ledges, rise out of melee reach to shoot or cast and drop level with a target to fight. Knocked prone, grappled, restrained or out cold, they fall (1d6 per 10 ft) unless they can hover.')}
        ${exInput(key, 'climb', 'Climb (ft)', xv(c,'climb'), 'type="number" step="5" min="0" placeholder="—"', 'Scales ledges of 10 ft or more with no Athletics check and no extra movement.')}
        ${exInput(key, 'athletics', 'Athletics', xv(c,'athletics'), 'type="number" placeholder="= escape"', 'For climbing ledges of 10 ft or more without a climb speed. Blank = the escape bonus.')}
        ${exInput(key, 'escapeBonus', 'Escape grapples', xv(c,'escapeBonus'), 'type="number" placeholder="= save"', 'Athletics or Acrobatics, whichever is better. Blank = the average save.')}
      </div>
      <div class="sh-checks">
        ${exCheck(key, 'hover', 'Can hover', !!xv(c,'hover'), 'Stays in the air when knocked prone, grappled or slowed to 0; only falls if knocked out.')}
        <label class="sc" title="Disengage as a bonus action (Cunning Action, Nimble Escape). Detected from a bonus action with one of those names."><input type="checkbox" data-ext="bonusDisengage" data-owner="${key}" ${bonusDisengageOn(c)?'checked':''}> Disengage as a bonus action</label>
      </div>
    </section>

    <section class="sh">
      <h3>Damage &amp; conditions</h3>
      <div class="sh-grid wide2">
        ${exInput(key, 'resist', 'Resistances', listVal(c,'resist'), 'placeholder="fire, nonmagical slashing…"', 'Takes half damage of these types.')}
        ${exInput(key, 'immune', 'Immunities', listVal(c,'immune'), 'placeholder="poison…"', 'Takes no damage of these types.')}
        ${exInput(key, 'vulnerable', 'Vulnerabilities', listVal(c,'vulnerable'), 'placeholder="—"', 'Takes double damage of these types.')}
        ${exInput(key, 'condImmune', 'Condition immunities', listVal(c,'condImmune'), 'placeholder="Frightened, Poisoned…"', 'Conditions it can\'t be given.')}
      </div>
    </section>
    </div>

    ${paneOpen('tactics')}
    <section class="sh">
      <h3>Traits &amp; tactics</h3>
      <div class="sh-checks">
        ${exCheck(key, 'blindsight', 'Blindsight', !!xv(c,'blindsight'), 'Sees hidden and invisible creatures within 30 ft.')}
        ${exCheck(key, 'packTactics', 'Pack Tactics', !!xv(c,'packTactics'), 'Advantage on attacks against a creature that has one of its allies (not incapacitated) within 5 ft.')}
        ${exCheck(key, 'elvenAccuracy', 'Elven Accuracy', !!xv(c,'elvenAccuracy'), 'Advantage rolls three d20s instead of two.')}
        ${exCheck(key, 'assassinate', 'Assassinate', !!xv(c,'assassinate'), 'Advantage against creatures that haven\'t acted yet, and +rogue level damage on a round-1 Sneak Attack.')}
        ${exCheck(key, 'steadyAim', 'Steady Aim', !!xv(c,'steadyAim'), 'Bonus action: advantage on the next attack this turn if it hasn\'t moved.')}
      </div>
      <div class="sh-grid">
        ${exInput(key, 'sneakDice', 'Sneak Attack', xv(c,'sneakAttack') && c.ext.sneakAttack.dice, 'placeholder="e.g. 2d6"', 'Once per turn, on a hit with a finesse or ranged weapon, with advantage or an ally next to the target.')}
        ${exInput(key, 'legendaryActions', 'Legendary actions / round', xv(c,'legendaryActions'), 'type="number" min="0" placeholder="3"', 'Only matters if it has legendary actions.')}
        ${pc ? '' : `<label class="sf" title="Who it targets, whether it flees, how much it knows of the party. Auto reads the Intelligence score and creature type (mindless, animal instinct, or cunning for everything else); legendary or lair actions, Legendary Resistance (even alone) or a reaction that acts on a foe make it a Boss."><span>Smartness</span><select data-ext="aiTier" data-owner="${key}">${[['auto', 'Auto: ' + tierOfSafe(c)],['mindless','Mindless'],['animal','Animal instinct'],['cunning','Cunning'],['boss','Boss']].map(([v,l])=>`<option value="${v}" ${(((c.ext&&c.ext.aiTier)==='genius'?'cunning':(c.ext&&c.ext.aiTier))||'auto')===v?'selected':''}>${l}</option>`).join('')}</select></label>`}
      </div>
    </section>

    ${stylePanel(key, c)}
    </div>

    ${paneOpen('adv')}
    ${customMechanicsPanel(key, c)}

    <details class="sh sh-export" ${openJson.has(c.id) ? 'open' : ''} data-export-details="${c.id}">
      <summary>Export details <small>the classic day-file fields, kept in step automatically</small></summary>
      <div class="sh-grid">
        ${cfInput(key, 'saveBonus', 'Average save', c.saveBonus, 'type="number" step="0.01"', 'The day file has a single save bonus. It follows the six saves above whenever all six are filled in.')}
        ${pc ? '' : cfInput(key, 'src', 'Source', c.src || '', '', 'Where it comes from (optional)')}
      </div>
      <div class="help" style="margin:8px 0 4px;">Actions as stored (edit with care):</div>
      <div class="actions-json"><textarea data-json-actions="${key}" spellcheck="false">${escapeHtml(JSON.stringify(c.actions||[], null, 2))}</textarea>
      <div class="row-btns"><button class="mini-btn" data-json-apply="${key}">Apply</button></div></div>
    </details>
    </div>
  </article>`;
}

/* ---------------- read-only statblock ---------------- */
const ABIL_NAME = { str:'Str', dex:'Dex', con:'Con', int:'Int', wis:'Wis', cha:'Cha' };
const sgn = n => (n >= 0 ? '+' : '') + n;
function dmgWords(a){ const t = a.ext && a.ext.damageType; return t ? ' ' + String(t).replace(/\//g, ' or ').replace(/\s*\+\s*/g, ' and ') : ''; }
function statblockLine(a){
  const ex = a.ext || {};
  const range = typeof ex.range === 'number' ? ex.range : null;
  let s = '';
  if(a.type === 'template') return `Built-in: ${a.templateOptions?.templateName || '?'}.`;
  if(a.type === 'atk' && !a.useSaves){
    const melee = range === null || range <= 10;
    s = `${melee ? 'Melee' : 'Ranged'} attack: ${sgn(Number(a.toHit) || 0)} to hit, ${melee ? 'reach ' + (range || 5) : 'range ' + range} ft.${a.targets > 1 ? ` ${a.targets} attacks.` : ''} Hit: ${ex.wtDpr || a.dpr}${dmgWords(a)} damage${a.targets > 1 ? ' each' : ''}.`;
    if(a.riderEffect) s += ` ${a.riderEffect.dc < 99 ? `DC ${a.riderEffect.dc} save or ` : ''}${describeBuff(a.riderEffect.buff)}.`;
  } else if(a.type === 'atk'){
    const ar = ex.area;
    s = `${ar ? `${ar.size}-ft ${ar.shape === 'sphere' ? 'radius' : ar.shape}${ar.shape === 'emanation' ? ' around it' : ''}${range && ar.shape === 'sphere' ? ` within ${range} ft` : ''}` : (range ? `One creature within ${range} ft` : 'Target')}: DC ${a.toHit} ${(ex.saveAbility || 'save').toUpperCase()} save, ${ex.dot ? ex.dot.dice + ' each turn' : a.dpr}${dmgWords(a)} damage on a failure${a.halfOnSave ? ', half on a success' : ''}.`;
    if(a.riderEffect) s += ` Failure also: ${describeBuff(a.riderEffect.buff)}.`;
  } else if(a.type === 'debuff'){
    const ar = ex.area;
    s = `${ar ? `${ar.size}-ft ${ar.shape === 'sphere' ? 'radius' : ar.shape}` : (a.targets > 1 ? `Up to ${a.targets} creatures` : 'One creature')}${range ? ` within ${range} ft` : ''}: ${a.saveDC < 99 ? `DC ${a.saveDC} ${(ex.saveAbility || '').toUpperCase()} save or ` : ''}${describeBuff(a.buff)}.`;
  } else if(a.type === 'buff'){
    const d = describeBuff(a.buff);
    s = /^no effect/.test(d) ? '' : `${a.target === 'self' ? 'Itself' : a.target}: ${d}.`;
  } else if(a.type === 'heal'){
    s = `${a.target === 'self' ? 'Itself' : (a.targets > 1 ? `Up to ${a.targets} allies` : 'An ally')}${range ? ` within ${range} ft` : ''}: regains ${a.amount}${a.tempHP ? ' temporary' : ''} HP.`;
  }
  const extra = extBits(a).filter(b=>!/^(melee|\d+ ft)$/.test(b) && b !== (ex.damageType || '') && b !== 'War Table only' && b !== 'export only');
  if(extra.length) s += (s ? ' ' : '') + extra.map(b=>b.charAt(0).toUpperCase() + b.slice(1)).join('. ') + '.';
  return s;
}
function freqTag(a){
  const f = a.freq;
  if(!f || f === 'at will') return '';
  if(f === '1/fight' || f === '1/day') return ` (${f === '1/day' ? '1/Day' : '1/Fight'})`;
  if(f.reset === 'recharge') return f.cooldownRounds >= 6 ? ' (Recharge 6)' : f.cooldownRounds >= 3 ? ' (Recharge 5–6)' : ' (Recharge 4–6)';
  if(f.reset === 'sr' || f.reset === 'lr') return ` (${f.uses}/${f.reset === 'sr' ? 'Short' : 'Long'} Rest)`;
  return '';
}
function statblockHtml(c, pc){
  const ex = c.ext || {};
  const sv = ex.saves || {};
  const speed = [`${ex.speed ?? 30} ft.`].concat(ex.fly ? [`fly ${ex.fly} ft.${ex.hover ? ' (hover)' : ''}`] : [], ex.climb ? [`climb ${ex.climb} ft.`] : []).join(', ');
  const line = (k, v) => v ? `<div class="sb-line"><b>${k}</b> ${v}</div>` : '';
  const acts = (c.actions || []).filter(a=>!(a.ext && a.ext.fromSpellbook));
  const group = (title, slots, intro) => {
    const list = acts.filter(a=>slots.includes(a.actionSlot));
    if(!list.length) return '';
    return `<h4>${title}</h4>${intro ? `<p class="sb-intro">${intro}</p>` : ''}${list.map(a=>`<p><b><i>${escapeHtml(a.name || 'Unnamed')}${escapeHtml(freqTag(a))}.</i></b> ${escapeHtml(statblockLine(a))}</p>`).join('')}`;
  };
  const traits = [];
  if(ex.legendaryResistance) traits.push([(ex.legResName || 'Legendary Resistance') + ' (' + ex.legendaryResistance + '/Day)', 'If it fails a saving throw, it can choose to succeed instead.' + (ex.legResName ? ' (Legendary Resistance.)' : '')]);
  ((Array.isArray(ex.traits) && ex.traits) || []).forEach(t=>traits.push([(t && t.name) || 'Custom mechanic', traitLine(t || {}).replace(/^[^—]*— /, '')]));
  if(ex.packTactics) traits.push(['Pack Tactics', 'Advantage on an attack roll against a creature if at least one of its allies is within 5 ft of it and isn\'t incapacitated.']);
  if(ex.sneakAttack && ex.sneakAttack.dice) traits.push(['Sneak Attack (1/Turn)', `Extra ${ex.sneakAttack.dice} damage on a hit with advantage, or with an ally next to the target.`]);
  if(ex.elvenAccuracy) traits.push(['Elven Accuracy', 'Rolls three d20s when it has advantage.']);
  if(ex.assassinate) traits.push(['Assassinate', 'Advantage against creatures that haven\'t taken a turn yet.']);
  if(ex.luck) traits.push(['Lucky (' + ex.luck + '/Day)', 'Rerolls a hit against it or a failed save that matters.']);
  if(bonusDisengageOn(c)) traits.push(['Nimble', 'Can Disengage as a bonus action.']);
  acts.filter(a=>a.actionSlot === 5 || a.actionSlot === 6).forEach(a=>traits.push([a.name + freqTag(a), statblockLine(a)]));
  const sb = ex.spellbook;
  let spells = '';
  if(sb && (sb.spells || []).length){
    const byL = {};
    sb.spells.forEach(sp=>{ const L = parseInt(sp.level, 10) || 0; (byL[L] = byL[L] || []).push(sp.name || sp.templateOptions?.templateName || '?'); });
    const slots = (sb.slots || []).map((n, i)=>n ? `${['1st','2nd','3rd','4th','5th','6th','7th','8th','9th'][i]} ${n}` : '').filter(Boolean).join(', ');
    spells = `<p><b><i>Spellcasting.</i></b> Slots${sb.slotReset === 'sr' ? ' (back on a short rest)' : ''}: ${escapeHtml(slots || 'none')}.</p>` +
      Object.keys(byL).sort((a,b)=>a-b).map(L=>`<p class="sb-spells">${+L ? ['1st','2nd','3rd','4th','5th','6th','7th','8th','9th'][L-1] + ' level' : 'Cantrips'}: <i>${escapeHtml(byL[L].join(', ').toLowerCase())}</i></p>`).join('');
  }
  const kind = pc ? `${ex.size || 'Medium'} ${c.class ? c.class.type + ' ' + c.class.level : 'adventurer'}` : `${ex.size || 'Medium'} ${c.type || 'creature'}`;
  const legN = ex.legendaryActions ?? 3;
  return `<div class="statblock">
    <h2>${escapeHtml(c.name || 'Unnamed')}${!pc && (c.count||1) > 1 ? ` <small>×${c.count}</small>` : ''}</h2>
    <div class="sb-kind">${escapeHtml(kind)}</div>
    <hr>
    ${line('Armor Class', escapeHtml(String(c.AC)))}
    ${line('Hit Points', escapeHtml(String(c.hp)))}
    ${line('Speed', escapeHtml(speed))}
    ${line('Initiative', ex.initBonus !== undefined ? escapeHtml(sgn(ex.initBonus) + (ex.initAdvantage ? ' (advantage)' : '')) : '')}
    <hr>
    <div class="sb-saves">${SAVE_ABS.map(([k])=>`<div><b>${ABIL_NAME[k]}</b><span>${typeof sv[k] === 'number' ? sgn(sv[k]) : sgn(Math.round(c.saveBonus || 0))}</span></div>`).join('')}</div>
    <div class="sb-saves-note">saving throws</div>
    <hr>
    ${line('Damage Resistances', escapeHtml((ex.resist || []).join(', ')))}
    ${line('Damage Immunities', escapeHtml((ex.immune || []).join(', ')))}
    ${line('Damage Vulnerabilities', escapeHtml((ex.vulnerable || []).join(', ')))}
    ${line('Condition Immunities', escapeHtml((ex.condImmune || []).join(', ')))}
    ${line('Senses', ex.blindsight ? 'blindsight 30 ft.' : '')}
    ${!pc && c.cr ? line('Challenge', escapeHtml(String(c.cr))) : ''}
    ${traits.length || spells ? '<hr>' : ''}
    ${traits.map(([n, t])=>`<p><b><i>${escapeHtml(n)}.</i></b> ${escapeHtml(t)}</p>`).join('')}
    ${spells}
    ${group('Actions', [0])}
    ${group('Bonus Actions', [1])}
    ${group('Reactions', [4])}
    ${group('Legendary Actions', [2], `It can take ${legN} legendary action${legN === 1 ? '' : 's'}, one at a time at the end of another creature's turn.`)}
    ${group('Lair Actions', [3], 'On initiative count 20, it takes one lair action.')}
    ${group('Before the Fight', [-3])}
    ${group('When Reduced to 0 HP', [-1])}
    ${group('When It Drops a Foe', [-2])}
  </div>`;
}
function statblockPage(key, c){
  return `<article class="sheet" data-key="${key}">
    <div class="sheet-top">
      <div class="sheet-id"><div class="sheet-title">${escapeHtml(c.name || 'Unnamed')}</div></div>
      <div class="sheet-tools">
        <div class="seg"><button data-editview="${key}">Edit</button><button class="on">Statblock</button></div>
        <button class="mini-btn" data-print>Print</button>
        ${key[0] === 'p' ? '' : `<button class="mini-btn" data-lib-save="${key}">Save to library</button>`}
      </div>
    </div>
    ${statblockHtml(c, key[0] === 'p')}
  </article>`;
}

/* the creature cap's message (forge-format.js `sideCap`): shown under the creature list, in the polite live region, until the next count change */
let capNoteText = '';
function setCapNote(t){
  capNoteText = t || '';
  const el = document.getElementById('capNote');
  if(el){ el.textContent = capNoteText; el.hidden = !capNoteText; }
}

/* the − and + beside a creature in an encounter: one more or fewer, kept to the cap (with the note when it stopped there) */
function stepCount(ei, mi, dlt){
  const list = encounters[ei].monsters, fit = fitCount(list, mi, (list[mi].count || 1) + dlt);
  list[mi].count = fit.n; setCapNote(fit.cut ? capNote(fit.cap) : '');
}

/* ---------------- an encounter ---------------- */
/* the encounter's War Table map: the presets of data/maps.js ('' = painted by hand on the War Table). The map is kept with the War Table, not in the day file */
function mapPickHtml(ei){
  let cur = 'open';
  try{ if(window.WarTable && WarTable.mapPreset) cur = WarTable.mapPreset(ei); }catch(e){}
  return `<label class="inl" title="The map this fight is played on, on the War Table. Choosing one puts everyone back on their starting squares">Map <select data-enc-map="${ei}">${cur ? '' : '<option value="" selected>Painted by hand</option>'}${MAP_PRESETS.map(p=>`<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select></label>`;
}
/* folded parts of rendered pages that stay open across re-renders */
const openFolds = new Set();
/* what is set in an encounter's folded settings, for its summary line */
function encExtras(e){
  const x = [];
  if(e.playersSurprised) x.push('party surprised');
  if(e.monstersSurprised) x.push('monsters surprised');
  if(e.longRest) x.push('long rest'); else if(e.shortRest) x.push('short rest');
  if(+e.exhaustion > 0) x.push('exhaustion ' + e.exhaustion);
  if(encHasLair(e) && e.lairActions === false) x.push('no lair actions');
  return x.length ? 'set: ' + x.join(', ') : 'none set';
}
function encounterHtml(ei){
  const e = encounters[ei]; if(!e) return '';
  const od = oddsFor(ei), sig = oddsSig(ei), fresh = od && od.sig === sig;
  const E = od && od.E;
  const pct = x => Math.round(x * 100) + '%';
  const oddsBody = !e.monsters.length ? `<div class="empty-note" style="padding:6px 0;">Add creatures to see the odds.</div>`
    : oddsRunning === ei ? `<div class="odds-run"><span class="spinner"></span>Fighting… <span id="oddsProg">0</span> / ${QUICK_N}<button class="mini-btn" data-odds-cancel="${ei}">Cancel</button></div>`
    : E ? `<div class="tiles">
        <div class="tile ${E.winRate < .9 ? 'warn' : ''}"><div class="k">Party wins</div><div class="v">${pct(E.winRate)}</div></div>
        <div class="tile ${E.anyDeath > .05 ? 'warn' : ''}"><div class="k">A PC dies</div><div class="v">${pct(E.anyDeath)}</div></div>
        <div class="tile"><div class="k">Someone goes down</div><div class="v">${pct(E.anyDown)}</div></div>
        <div class="tile"><div class="k">Typical length</div><div class="v">${E.roundsMedian}<small> rds</small></div></div>
        <div class="tile"><div class="k">Party HP left</div><div class="v">${pct(E.hpMedian)}</div></div>
      </div>
      <div class="odds-note">${fresh ? '' : '<b>Out of date:</b> the party or this encounter changed since. '}${od.carry ? `${od.n} days played up to this fight, so it starts with what the earlier fights cost (rests between fights count); the party got here in ${pct(od.reached)} of them and the numbers are for those. Maps and settings as on the War Table (seed ${od.seed}).` : `${od.n} fights against a fresh, fully rested party, on this encounter's War Table map and settings (seed ${od.seed}).`}</div>`
    : `<div class="odds-note">Runs this fight ${QUICK_N} times on the War Table ${quickCarry ? 'after the earlier fights of the day' : 'against a fresh party'}. Takes a few seconds.</div>`;
  const carryBox = ei > 0 && e.monsters.length ? `<label class="sc odds-carry" title="Off: this fight alone, against a fresh, fully rested party. On: play the day's earlier fights first (with the rests set between them), so this one starts with the hit points, slots and uses they spent."><input type="checkbox" data-carry-odds ${quickCarry ? 'checked' : ''} ${oddsRunning !== null ? 'disabled' : ''}> Carry the day: play the earlier fights first</label>` : '';
  return `<article class="sheet enc-page">
    <div class="sheet-top">
      <div class="sheet-id">
        <input class="sheet-name" data-enc-name="${ei}" value="${escapeAttr(e.name || '')}" placeholder="${escapeAttr('Encounter ' + (ei + 1))}" aria-label="Encounter name">
      </div>
      <div class="sheet-tools">
        <button class="mini-btn" data-enc-move="-1" data-e="${ei}" ${ei === 0 ? 'disabled' : ''} title="Earlier in the day">↑</button>
        <button class="mini-btn" data-enc-move="1" data-e="${ei}" ${ei === encounters.length - 1 ? 'disabled' : ''} title="Later in the day">↓</button>
        <button class="mini-btn" data-enc-dup="${ei}">Duplicate</button>
        <button class="mini-btn danger" data-enc-del="${ei}">Delete</button>
      </div>
    </div>

    <section class="sh">
      <h3>Creatures</h3>
      ${e.monsters.length ? `<div class="crit-list">${e.monsters.map((m, mi)=>`
        <div class="crit">
          <button class="crit-main" data-sel-mon="${ei}:${mi}">
            <span class="sr-name">${escapeHtml(m.name || 'Unnamed')}${m._warnings && m._warnings.length ? '<span class="ae-dot"></span>' : ''}</span>
            <span class="sr-meta">${escapeHtml([((m.ext && m.ext.size) || 'Medium') + ' ' + (m.type || ''), crText(m), 'AC ' + m.AC, m.hp + ' HP', (m.actions || []).length + ' actions'].filter(Boolean).join(' · '))}</span>
          </button>
          <div class="crit-count" title="How many">
            <button data-count="${ei}:${mi}:-1" aria-label="One fewer">−</button><span>${m.count || 1}</span><button data-count="${ei}:${mi}:1" aria-label="One more">+</button>
          </div>
          <button class="mini-btn" data-swap-mon="${ei}:${mi}" title="Move one into the party">⇄ Party</button>
          <button class="mini-btn danger" data-crit-del="${ei}:${mi}" title="Remove from the encounter">✕</button>
        </div>`).join('')}</div>` : `<div class="empty-note">No creatures yet.</div>`}
      <div class="empty-note" id="capNote" role="status" aria-live="polite" ${capNoteText ? '' : 'hidden'}>${escapeHtml(capNoteText)}</div>
      <div class="ae-add">
        <button class="mini-btn" data-import-to="${ei}">＋ Paste a statblock</button>
        <button class="mini-btn" data-go-lib="${ei}">＋ From the library</button>
        <button class="mini-btn" data-blank="${ei}">＋ Blank creature</button>
      </div>
    </section>

    <section class="sh odds-card">
      <h3>Quick odds <span class="sh-actions">${e.monsters.length ? `<button class="mini-btn" data-odds="${ei}" ${oddsRunning !== null ? 'disabled' : ''}>${E ? 'Run again' : `Run ${QUICK_N} fights`}</button><button class="mini-btn" data-to-war="${ei}">Open on the War Table →</button>` : ''}</span></h3>
      ${carryBox}
      ${oddsBody}
    </section>

    <section class="sh">
      <h3>The fight</h3>
      <div class="sheet-sub enc-opts">
        ${mapPickHtml(ei)}
        <label class="sc">Light ${lightSelectHtml(e, `data-enc-light="${ei}"`)}</label>
      </div>
      <details class="fold" data-fold="encmore" ${openFolds.has('encmore') ? 'open' : ''}>
        <summary>Surprise, rest before it, exhaustion${encHasLair(e) ? ', lair actions' : ''} <small>${escapeHtml(encExtras(e))}</small></summary>
        <div class="sheet-sub enc-opts">
          <label class="sc"><input type="checkbox" data-enc-opt="playersSurprised" data-e="${ei}" ${e.playersSurprised?'checked':''}> Party surprised</label>
          <label class="sc"><input type="checkbox" data-enc-opt="monstersSurprised" data-e="${ei}" ${e.monstersSurprised?'checked':''}> Monsters surprised</label>
          <label class="sc" title="A long rest starts a new day: all HP, half the Hit Dice, every slot and use back, one level of Exhaustion less">Rest before it <select data-enc-rest="${ei}"><option value="">none</option><option value="short" ${e.shortRest && !e.longRest ? 'selected' : ''}>short</option><option value="long" ${e.longRest ? 'selected' : ''}>long (a new day)</option></select></label>
          <label class="sc" title="Levels of Exhaustion each party member gains before this fight: a forced march, a night without sleep">Exhaustion before it <select data-enc-exh="${ei}">${[0,1,2,3].map(n=>`<option value="${n}" ${(+e.exhaustion||0) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          ${encHasLair(e) ? `<label class="sc" title="Off: the fight is not in their lair, so no lair actions on initiative count 20"><input type="checkbox" data-enc-opt="lairActions" data-e="${ei}" ${e.lairActions !== false ? 'checked' : ''}> Lair actions</label>` : ''}
        </div>
      </details>
    </section>
  </article>`;
}

/* ---------------- the first-visit card, above the encounter until it is closed ---------------- */
const INTRO_KEY = 'forge-intro-hidden';
let introHidden = null;
function introHtml(){
  if(introHidden === null){ try{ introHidden = !!localStorage.getItem(INTRO_KEY); }catch(e){ introHidden = false; } }
  if(introHidden) return '';
  return `<aside class="intro">
    <p><b>New here?</b> This is an example: a level-5 party and a day of three fights.
    Press <b>Run 60 fights</b> for the odds, or <b>Open on the War Table</b> and <b>Play one fight</b> to watch it.
    Then make it yours: <b>＋ Statblock</b> and <b>Library</b> add monsters, <b>＋ Add</b> under Party changes the party.</p>
    <div class="intro-actions"><button class="mini-btn" data-intro-hide>Got it</button><button class="link-btn fb-open-btn" data-help>Help and known limits</button></div>
  </aside>`;
}

/* ---------------- quick odds ---------------- */
const QUICK_N = 60;
let oddsRunning = null, oddsJob = null;
const oddsStore = new Map();          // encounter object -> { sig, E, n }
function oddsFor(ei){ return encounters[ei] ? oddsStore.get(encounters[ei]) : null; }
function warOpts(ei){
  try{ if(window.WarTable && WarTable.simOpts) return WarTable.simOpts(ei); }catch(e){}
  return {};
}
/* the War Table's seed, shared with quick odds (a fixed seed repeats; "new each run" picks a fresh one per run) */
function warSeed(){
  try{ if(window.WarTable && WarTable.seed) return WarTable.seed(); }catch(e){}
  return { seed: 1, random: false };
}
function oddsSig(ei){
  const e = encounters[ei]; if(!e) return '';
  const s = warSeed();
  const sig = [PARTY_PLAYERS.map(exportCreature), e.monsters.map(exportCreature), !!e.playersSurprised, !!e.monstersSurprised, warOpts(ei), s.random ? 'random' : s.seed].concat(e.lairActions === false ? ['no lair'] : [], LIGHTS[e.light] ? ['light ' + e.light] : []);
  // carrying the day: the earlier fights and their rests are part of what was run (the default signature is unchanged)
  if(quickCarry) sig.push('carry', encounters.slice(0, ei + 1).map(x => [x.monsters.map(exportCreature), !!x.playersSurprised, !!x.monstersSurprised, !!x.shortRest, x.lairActions === false, x.light || '', encDayFields(x)]), carryLayouts(ei));
  return JSON.stringify(sig);
}
/* quick odds can play the day up to this fight (docs/ai-v2.md "Quick odds that carry the day"): off = a fresh, rested party and this fight alone */
let quickCarry = false;
function carryLayouts(ei){
  const out = {};
  for(let i = 0; i <= ei; i++){ const l = warOpts(i).layouts; if(l && l[i]) out[i] = l[i]; }
  return out;
}
async function runQuickOdds(ei){
  const e = encounters[ei];
  if(oddsRunning !== null || !e || !e.monsters.length) return;
  oddsRunning = ei; renderForge();
  const carry = quickCarry;
  const day = { name: 'quick', players: PARTY_PLAYERS.map(exportCreatureForSim), encounters: carry
    ? encounters.slice(0, ei + 1).map(x => Object.assign({ monsters: x.monsters.map(exportCreatureForSim), playersSurprised: !!x.playersSurprised, monstersSurprised: !!x.monstersSurprised, shortRest: !!x.shortRest }, x.lairActions === false ? { lairActions: false } : {}, LIGHTS[x.light] ? { light: x.light } : {}, encDayFields(x)))
    : encounters.map((x, i)=>i === ei ? Object.assign({ monsters: x.monsters.map(exportCreatureForSim), playersSurprised: !!x.playersSurprised, monstersSurprised: !!x.monstersSurprised }, x.lairActions === false ? { lairActions: false } : {}, LIGHTS[x.light] ? { light: x.light } : {}) : { monsters: [] }) };
  const opts = carry ? Object.assign({}, warOpts(ei), { layouts: carryLayouts(ei) }) : Object.assign({}, warOpts(ei), { only: ei });
  const base = (window.WarTable && WarTable.nextSeed) ? WarTable.nextSeed() : 1, sig = oddsSig(ei);
  const seeds = []; for(let j = 0; j < QUICK_N; j++) seeds.push((base + j * 7919) >>> 0);
  try{
    // off the page's thread (js/odds-runner.js); same seeds, same numbers
    oddsJob = OddsRunner.start({ day, opts, seeds, onProgress: n => { const p = document.getElementById('oddsProg'); if(p) p.textContent = n; } });
    const runs = await oddsJob.done;
    if(runs){
      const sum = TacEngine.summarize(day, runs, opts);
      const E = sum.encounters.find(x=>x.index === ei);
      oddsStore.set(e, { sig, E, n: QUICK_N, seed: base, carry, reached: E ? E.fought / QUICK_N : 0 });
    }
  }catch(err){
    console.error(err);
    oddsStore.set(e, { sig, E: null, n: 0 });
    setStatus('parseStatus', 'Quick odds failed: ' + escapeHtml(err.message || String(err)), 'err');
  }
  oddsRunning = null; oddsJob = null;
  renderForge();
}
/* the War Table reads the creatures as they are (spell list and all), not the compiled export */
function exportCreatureForSim(m){ return JSON.parse(JSON.stringify(stripInternal(m))); }

/* ---------------- the library ---------------- */
const LIB_KEY = 'forge-library-v1';
let libCache = null, libQuery = '';
function libraryItems(){
  if(libCache) return libCache;
  try{ libCache = JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); }catch(e){ libCache = []; }
  if(!Array.isArray(libCache)) libCache = [];
  return libCache;
}
function librarySave(list){
  libCache = list;
  try{ localStorage.setItem(LIB_KEY, JSON.stringify(list)); return true; }catch(e){ return false; }
}
function addToLibrary(c){
  const list = libraryItems().slice();
  const copy = JSON.parse(JSON.stringify(stripInternal(c)));
  copy.count = 1;
  const i = list.findIndex(x=>x.libId && x.libId === c.libId);
  copy.libId = c.libId || uid(); c.libId = copy.libId;
  copy.savedAt = Date.now();
  if(i >= 0) list[i] = copy; else list.unshift(copy);
  return librarySave(list) ? (i >= 0 ? 'updated' : 'added') : 'failed';
}
function cloneCreature(src){
  const c = JSON.parse(JSON.stringify(stripInternal(src)));
  c.id = uid(); delete c.savedAt;
  const ren = {};
  (c.actions || []).forEach(a=>{ const n = uid(); ren[a.id] = n; a.id = n; });
  const spells = (c.ext && c.ext.spellbook && c.ext.spellbook.spells) || [];
  spells.forEach(sp=>{ const n = uid(); ren[sp.id] = n; sp.id = n; });
  // a summon tied to its own spell (Spiritual Weapon) keeps pointing at that spell under its new id
  c.actions.concat(spells).forEach(a=>{
    const ex = a && a.ext; if(!ex) return;
    if(ex.grantsBuff && ren[ex.grantsBuff.id]) ex.grantsBuff.id = ren[ex.grantsBuff.id];
    if(ex.requiresBuff && ren[ex.requiresBuff]) ex.requiresBuff = ren[ex.requiresBuff];
  });
  c._warnings = validateMonster(c);
  return c;
}

/* ---------------- the class roster: ready-made level-5 characters ---------------- */
/* ---------------- resources: shared pools (Focus Points, Superiority Dice, Sorcery Points…) ---------------- */
function resourcesPanel(key, c){
  const R = (c.ext && c.ext.resources) || {}, names = Object.keys(R);
  const users = n => (c.actions || []).filter(a=>a.ext && (a.ext.resource === n || (a.ext.bolt && a.ext.bolt.resource === n))).map(a=>a.name + (a.ext.bolt && a.ext.bolt.resource === n ? ' (a hit rider, one per hit)' : ''))
    .concat(((c.ext && c.ext.traits) || []).filter(t=>JSON.stringify((t && t.do) || []).indexOf('"' + n + '"') >= 0).map(t=>(t.name || 'a trait') + ' (custom mechanics)')).filter((x, i, arr)=>arr.indexOf(x) === i);
  return `<div class="res-list">${names.map((n, i)=>{ const r = R[n] || {}, u = users(n); return `<div class="res-row">
      <label class="sf"><span>Name</span><input data-res="${i}" data-rf="name" data-owner="${key}" value="${escapeAttr(n)}"></label>
      <label class="sf"><span>Amount</span><input data-res="${i}" data-rf="uses" data-owner="${key}" type="number" min="0" value="${+r.uses || 0}"></label>
      <label class="sf"><span>Comes back on</span><select data-res="${i}" data-rf="reset" data-owner="${key}">${[['sr','a short rest'],['lr','a long rest'],['fight','each fight (from its start)']].map(([v,l])=>`<option value="${v}" ${(r.reset||'lr')===v?'selected':''}>${l}</option>`).join('')}</select></label>
      <label class="sf" title="What it holds when a fight starts. Blank = full (the amount). Patience-style pools that build up start at 0; the amount is then the most it can hold."><span>Starts at</span><input data-res="${i}" data-rf="start" data-owner="${key}" type="number" min="0" value="${typeof r.start === 'number' ? r.start : ''}" placeholder="full"></label>
      <label class="sf" title="Regains this many when it rolls initiative with none left (Superiority Dice, Uncanny Metabolism and the like). Blank = none."><span>Back on initiative if out</span><input data-res="${i}" data-rf="regainOnInit" data-owner="${key}" type="number" min="0" value="${r.regainOnInit || ''}" placeholder="—"></label>
      <button class="mini-btn" data-res-del="${i}" data-owner="${key}" title="Remove this resource">✕</button>
      <div class="res-users">${u.length ? 'Used by: ' + escapeHtml(u.join(', ')) : 'No action spends it yet: pick it under an action\'s "Spends from".'}</div>
    </div>`; }).join('')}</div>
    <button class="mini-btn" data-res-add data-owner="${key}">＋ Add a resource</button>
    <p class="hint">Points or dice several actions share, like Ki or Focus Points, Superiority Dice or Sorcery Points. Give an action a cost from one under its frequency.</p>`;
}
/* ---------------- magic items by hand (SheetReader.giveItem; docs/ai-v2.md "Magic items 2") ---------------- */
const itemMsgs = new Map();      // creature id → what the last try said
function itemsPanel(key, c){
  const have = (c.ext && c.ext.items) || [], msg = itemMsgs.get(c.id);
  const weapons = StatblockParser.weaponsOf(c);
  const names = ((typeof SheetReader !== 'undefined' && SheetReader.ITEM_NAMES) || []).concat(typeof SRD_ITEMS !== 'undefined' ? SRD_ITEMS.map(x=>x.name) : []).filter((n, i, all)=>all.indexOf(n) === i);
  return `<p class="hint">${have.length ? 'Items working in a fight: ' + escapeHtml(have.join(', ')) + '.' : 'No magic items yet.'}</p>
    <div class="sh-grid">
      <label class="sf"><span>Item</span><input id="item-name-${key}" list="item-names" placeholder="Flame Tongue, Wand of Fireballs…" autocomplete="off"></label>
      ${weapons.length ? `<label class="sf" title="A weapon item (Flame Tongue, a slayer sword) goes on this attack and its copies."><span>On the attack</span><select id="item-weapon-${key}">${weapons.map(n=>`<option value="${escapeAttr(n)}">${escapeHtml(n)}</option>`).join('')}</select></label>` : ''}
    </div>
    <label class="sf"><span>Or paste an item's write-up (its name on the first line)</span><textarea id="item-text-${key}" rows="4" placeholder="Ember Edge&#10;Weapon (longsword), rare (requires attunement)&#10;You gain a +1 bonus to attack and damage rolls made with this magic weapon…"></textarea></label>
    <datalist id="item-names">${names.map(n=>`<option value="${escapeAttr(n)}">`).join('')}</datalist>
    <div><button class="mini-btn" data-item-give="${key}">＋ Give the item</button></div>
    <div id="item-msg-${key}" class="hint">${msg ? escapeHtml(msg) : ''}</div>
    <p class="hint">What the War Table plays of an item, as a character sheet's items are read (its bonuses go on top of the numbers above; a character attunes to three items at most). What an item says and the War Table can't play is listed when you give it. To take an item away, read the ${key.charAt(0) === 'p' ? 'sheet' : 'statblock'} again.</p>`;
}
/* by the item catalog (js/sheet-reader.js) when it knows the name, else by its write-up: the pasted one, or the free rules' (data/srd-items.js) */
function giveItemTo(c, name, text, weapon){
  const L = typeof SRD_ITEMS !== 'undefined' ? SRD_ITEMS : [], low = name.trim().toLowerCase().replace(/’/g, "'"), def = SheetReader.itemDef(name);
  const srd = text.trim() ? null : L.find(x=>x.name.toLowerCase().replace(/’/g, "'") === low);
  // (a weapon for a monster goes by its write-up, which knows the swings of a routine with several weapons)
  if(!text.trim() && ((def && !(srd && !c.class && (def.rider || def.slay))) || !srd)){
    const had = c.actions.slice(), r = SheetReader.giveItem(c, name, { weapon });
    // a new limited action goes above the at-will one of its slot, or an exported day never reaches it
    c.actions.filter(a=>had.indexOf(a) < 0 && (a.freq !== 'at will' || (a.ext && a.ext.resource)) && !(a.ext && a.ext.wtOnly) && a.actionSlot <= 4).forEach(a=>{
      const at = c.actions.findIndex(b=>b.actionSlot === a.actionSlot && b.freq === 'at will' && b.condition === 'default' && !(b.ext && b.ext.resource)), from = c.actions.indexOf(a);
      if(at >= 0 && at < from){ c.actions.splice(from, 1); c.actions.splice(at, 0, a); }
    });
    return r;
  }
  const r = StatblockParser.giveWriteUp(c, srd || text, { weapon });
  return { ok: r.ok, name: r.name, note: r.notes.join(' ') };
}
function onGiveItem(key){
  const c = creatureByKey(key); if(!c || typeof SheetReader === 'undefined' || !SheetReader.giveItem) return;
  const nm = document.getElementById('item-name-' + key), wp = document.getElementById('item-weapon-' + key);
  const tx = document.getElementById('item-text-' + key);
  const r = giveItemTo(c, nm ? nm.value : '', tx && tx.value ? tx.value : '', wp ? wp.value : '');
  if(r.ok) c.actions.forEach(a=>{ if(!a.id) a.id = uid(); });
  itemMsgs.set(c.id, r.ok ? ((r.name || (nm ? nm.value.trim() : '')) + ' added.' + (r.note ? ' ' + r.note : '')) : r.note);
  if(r.ok){ c._warnings = validateMonster(c); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave(); }
  rerenderFor(key);
}
/* ---------------- custom mechanics (advanced): ext.traits as JSON (docs/custom-mechanics.md) ---------------- */
const cmDrafts = new Map();      // creature id → { text, messages } while what was typed is not valid yet
function traitLine(t){
  const W = typeof TacEngine !== 'undefined' && TacEngine.traitAiWords ? TacEngine.traitAiWords(t) : { scored: [], only: [], inert: [] };
  const words = (t.do || []).map(e=>e && typeof e === 'object' ? Object.keys(e)[0] : '?').join(', ');
  const ai = W.only.length ? `simulated on the War Table; the AI does not plan for ${W.only.join(', ')}` : 'simulated, and the AI plans for it';
  return `${t.name || 'Unnamed'} — when ${t.when}${t.if && t.if.length ? ' (' + t.if.map(c=>Object.keys(c).join('+')).join(', ') + ')' : ''}${t.once ? ', once a ' + t.once : ''}${t.reaction ? ', its reaction' : ''}: ${words}. ${ai}${W.inert.length ? '; ' + W.inert.join('; ') : ''}.`;
}
function customMechanicsPanel(key, c){
  const traits = (c.ext && c.ext.traits) || [], dr = cmDrafts.get(c.id);
  const text = dr ? dr.text : (traits.length ? JSON.stringify(traits, null, 2) : '');
  const msgs = dr ? dr.messages : [];
  return `<details class="sh sh-cm" ${traits.length || dr ? 'open' : ''} data-cm-details="${c.id}">
    <summary>Custom mechanics (advanced) <small>${traits.length ? traits.length + ' trait' + (traits.length > 1 ? 's' : '') : 'none'}</small></summary>
    <p class="hint">Rules the War Table runs from a small fixed vocabulary: <code>[{ "name", "when", "if": [...], "once", "optional", "do": [...] }]</code>. Triggers: turnStart, turnEnd, beforeAction, onHit, onMiss, onDamaged, onSave, roll; and (v2) afterDamaged, beforeDamaged, nearTurnStart, nearAttack, nearSave, allyDamaged, foeEnters. The importer's "isn't modelled" notes offer stubs to paste here. Words are listed in docs/custom-mechanics.md; anything else is refused. A pool a trait names must exist under Resources.</p>
    <textarea class="cm-box" id="cm-${key}" data-cm-text="${key}" rows="${Math.min(18, Math.max(4, text.split('\n').length + 1))}" spellcheck="false" placeholder='[{ "name": "Patience", "when": "turnEnd", "do": [{ "gain": { "res": "Patience", "perUnused": ["move", "bonus", "action"], "cap": 5 } }] }]'>${escapeHtml(text)}</textarea>
    <div><button class="mini-btn" data-cm-apply="${key}">Apply</button>${traits.length ? ` <button class="mini-btn" data-cm-clear="${key}">Remove all</button>` : ''}</div>
    <div id="cm-msg-${key}">${msgs.length ? `<ul class="schema-errors cm-errors">${msgs.map(m=>`<li>${escapeHtml(m)}</li>`).join('')}</ul>` : ''}</div>
    ${traits.length ? `<ul class="cm-list">${traits.map(t=>`<li>${escapeHtml(traitLine(t))}</li>`).join('')}</ul>` : ''}
  </details>`;
}
/* parse and check what was typed; on success the traits go on the creature. Returns { ok, messages } (the smoke test drives it) */
function applyCustomMechanics(c, text){
  const t = String(text || '').trim();
  let list;
  if(!t) list = [];
  else {
    try{ list = JSON.parse(t); }catch(e){ return { ok: false, messages: ['Not valid JSON: ' + (e && e.message || e)] }; }
    if(list && !Array.isArray(list) && typeof list === 'object') list = [list];       // one trait on its own is fine
  }
  if(!Array.isArray(list)) return { ok: false, messages: ['Custom mechanics must be a list of traits: [ { … }, … ]'] };
  const ext = Object.assign({}, c.ext || {}, { traits: list, traitsV: 1 });
  const messages = typeof TacEngine !== 'undefined' && TacEngine.validateTraits ? TacEngine.validateTraits(ext, c.actions || []) : [];
  if(messages.length) return { ok: false, messages };
  c.ext = c.ext || {};
  if(list.length){ c.ext.traits = list; c.ext.traitsV = 1; } else { delete c.ext.traits; delete c.ext.traitsV; }
  c._warnings = validateMonster(c);
  return { ok: true, messages: [] };
}
function onCustomMechanics(key, clear){
  const c = creatureByKey(key); if(!c) return;
  const box = document.getElementById('cm-' + key);
  const res = applyCustomMechanics(c, clear ? '' : (box ? box.value : ''));
  if(res.ok){ cmDrafts.delete(c.id); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave(); }
  else cmDrafts.set(c.id, { text: box ? box.value : '', messages: res.messages });
  rerenderFor(key);
}
function onResourceField(el){
  const c = creatureByKey(el.dataset.owner); if(!c || !c.ext || !c.ext.resources) return;
  const names = Object.keys(c.ext.resources), old = names[+el.dataset.res]; if(old === undefined) return;
  const r = c.ext.resources[old], f = el.dataset.rf;
  if(f === 'name'){
    const nn = el.value.trim(); if(!nn || nn === old || c.ext.resources[nn]) return;
    const out = {}; names.forEach(n=>{ out[n === old ? nn : n] = c.ext.resources[n]; }); c.ext.resources = out;
    (c.actions || []).concat((c.ext.spellbook && c.ext.spellbook.spells) || []).forEach(a=>{ if(a.ext && a.ext.resource === old) a.ext.resource = nn; if(a.ext && a.ext.bolt && a.ext.bolt.resource === old) a.ext.bolt.resource = nn; });
  }
  else if(f === 'uses') r.uses = Math.max(0, parseInt(el.value, 10) || 0);
  else if(f === 'reset') r.reset = el.value;
  else if(f === 'regainOnInit'){ const n = parseInt(el.value, 10); if(n > 0) r.regainOnInit = n; else delete r.regainOnInit; }
  else if(f === 'start'){ const n = parseInt(el.value, 10); if(n >= 0) r.start = n; else delete r.start; }
  c._warnings = validateMonster(c); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave();
}

/* ---------------- character sheets → party members ---------------- */
let sheetDraft = '', sheetFile = null;      // sheetFile: { name, text } (a PDF)
function sheetFileInfo(){ return sheetFile ? `Loaded ${escapeHtml(sheetFile.name)}${sheetFile.text ? '' : ' (no text in it)'}.` : ''; }
function addSheetPlayer(res, how){
  const p = res.player;
  p.id = uid(); (p.actions || []).forEach(a=>{ a.id = uid(); });
  ((p.ext && p.ext.spellbook && p.ext.spellbook.spells) || []).forEach(sp=>{ sp.id = uid(); });
  if(PARTY_PLAYERS.some(x=>x.name === p.name)){ let n = 2; while(PARTY_PLAYERS.some(x=>x.name === p.name + ' ' + n)) n++; p.name += ' ' + n; }
  PARTY_PLAYERS.push(p); sheetDraft = ''; sheetFile = null;
  renderPartyBar(); refreshPreview(); if(typeof scheduleSave === 'function') scheduleSave();
  select({ kind: 'pc', i: PARTY_PLAYERS.length - 1 });
}
let pdfjsReady = null;
function loadPdfJs(){
  if(pdfjsReady) return pdfjsReady;
  pdfjsReady = new Promise((ok, no)=>{
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    s.onload = ()=>{ const lib = window.pdfjsLib; if(!lib) return no(new Error('pdf.js did not load')); lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; ok(lib); };
    s.onerror = ()=>{ pdfjsReady = null; no(new Error("Couldn't load the PDF reader (are you offline?).")); };
    document.head.appendChild(s);
  });
  return pdfjsReady;
}
/* a PDF sheet as text: its form fields as "Field: value" lines, then the text on its pages */
async function pdfText(buf){
  const lib = await loadPdfJs();
  const doc = await lib.getDocument({ data: buf }).promise;
  const out = [];
  try{
    const fields = await doc.getFieldObjects();
    if(fields) for(const k in fields){ const v = (fields[k] || []).map(f=>f.value).find(v=>v !== undefined && v !== null && v !== '' && v !== 'Off'); if(v !== undefined && typeof v !== 'boolean') out.push(`${k}: ${String(v).replace(/\r?\n/g, ', ')}`); }
  }catch(e){}
  if(!out.length){
    // some exports (e.g. D&D Beyond's) have filled form widgets but no AcroForm, so getFieldObjects finds nothing; read the widgets themselves
    for(let i = 1; i <= Math.min(doc.numPages, 12); i++){
      try{
        const an = await (await doc.getPage(i)).getAnnotations();
        an.forEach(a=>{ const v = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue; if(a.subtype === 'Widget' && a.fieldName && typeof v === 'string' && v.trim() && v !== 'Off') out.push(`${a.fieldName.trim()}: ${v.replace(/\r?\n/g, ', ')}`); });
      }catch(e){}
    }
  }
  // the page text: "Label: value" lines for the captions and values it can pair by position, then the rows (SheetReader.layoutText)
  const pages = [];
  for(let i = 1; i <= Math.min(doc.numPages, 12); i++){
    const pg = await doc.getPage(i), tc = await pg.getTextContent();
    pages.push(tc.items.map(it=>({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height })));
  }
  SheetReader.layoutText(pages).forEach(l=>out.push(l));
  return out.filter(Boolean).join('\n');
}
async function onSheetFile(file){
  if(!file) return;
  setStatus('sheetStatus', 'Reading ' + escapeHtml(file.name) + '…');
  const buf = await file.arrayBuffer();
  const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
  if(/^image\//.test(file.type)){ sheetFile = null; setStatus('sheetStatus', 'A picture has no text to read. Upload the PDF or a JSON export, or paste the sheet.', 'err'); return; }
  try{
    if(isPdf){
      sheetFile = { name: file.name, text: '' };
      try{ sheetFile.text = await pdfText(buf); }catch(e){ setStatus('sheetStatus', escapeHtml(e.message), 'err'); return; }
      if(sheetFile.text.replace(/\s/g, '').length < 40) sheetFile.text = '';
    } else {
      sheetFile = null; sheetDraft = new TextDecoder().decode(buf);
      const ta = document.getElementById('sheetInput'); if(ta) ta.value = sheetDraft;
    }
    setStatus('sheetStatus', sheetFile ? sheetFileInfo() : 'Loaded ' + escapeHtml(file.name) + '.', 'ok');
  }catch(e){ setStatus('sheetStatus', 'Couldn\'t read that file: ' + escapeHtml(e.message), 'err'); }
}
async function readSheet(){
  const ta = document.getElementById('sheetInput'); sheetDraft = ta ? ta.value : sheetDraft;
  let text = sheetDraft.trim();
  const link = text.match(/^https?:\/\/(?:www\.)?dndbeyond\.com\/(?:profile\/[^\/]+\/)?characters\/(\d+)/i);
  if(link){
    // a browser won't let this page fetch D&D Beyond (it blocks other sites), so the character data goes through a tab and the clipboard
    const api = 'https://character-service.dndbeyond.com/character/v5/character/' + link[1];
    setStatus('sheetStatus', `D&amp;D Beyond doesn't let other sites fetch a character, so: <a href="${api}" target="_blank" rel="noopener">open the character data ↗</a> (it must be a public character), press Ctrl+A then Ctrl+C on that page, come back and <button class="mini-btn" data-sheet-clip>paste from clipboard</button>`, 'err');
    return;
  }
  if(!text && sheetFile && sheetFile.text) text = sheetFile.text;
  if(!text){ setStatus('sheetStatus', sheetFile ? 'This PDF has no text in it (it was printed or exported as a picture), so it can\'t be read here. Paste the sheet from D&amp;D Beyond (the character link or its JSON).' : 'Paste a sheet or upload a file first.', 'err'); return; }
  try{ addSheetPlayer(SheetReader.read(text), 'text'); }
  catch(e){ setStatus('sheetStatus', escapeHtml(e.message), 'err'); }
}
function rosterHtml(){
  const builds = typeof CLASS_BUILDS !== 'undefined' ? CLASS_BUILDS : [];
  const defNames = DEFAULT_PARTY.map(p=>p.name).join(', ');
  return `<article class="sheet lib-page">
    <div class="sheet-top">
      <div class="sheet-id"><div class="sheet-title">Add a party member</div><div class="sheet-sub">Read one from a character sheet, or start from a ready-made level-5 character (2024 rules) and edit it like any other sheet.</div></div>
    </div>
    <div class="parse-box sheet-import">
      <div class="sheet-h">From a character sheet</div>
      <textarea id="sheetInput" placeholder="Paste a character sheet here: text copied from D&amp;D Beyond, Roll20 or a doc, a D&amp;D Beyond, Foundry VTT or Roll20 JSON export, or a D&amp;D Beyond character link…">${escapeHtml(sheetDraft)}</textarea>
      <div class="parse-row">
        <label class="ghost-btn file-btn" title="A fillable PDF sheet (D&amp;D Beyond, the official sheet), a JSON export, or a text file">Upload a file<input type="file" id="sheetFile" accept=".json,.txt,.md,.pdf,application/json,application/pdf"></label>
        <span class="status" id="sheetStatus">${sheetFileInfo()}</span>
        <button class="primary-btn" data-sheet-read>Read sheet</button>
      </div>
      <details class="fold" data-fold="sheethelp" ${openFolds.has('sheethelp') ? 'open' : ''}><summary>What gets read</summary>
      <div class="hint">Read right here in your browser: name, class and level, AC, HP, speed, scores, saves, weapon attacks, spells and spell slots, plus the class features the War Table has rules for (Extra Attack, Action Surge, Second Wind, Rage, Sneak Attack, Lay on Hands, Bardic Inspiration…). Anything it had to guess is listed as a note on the new character. A scanned or printed PDF, or a photo, has no text to read: paste the sheet or use a JSON export instead.</div>
      </details>
    </div>
    <div class="team-label">Or add a ready-made character</div>
    <div class="crit-list two">${builds.map(c=>{
      const sb = c.ext && c.ext.spellbook;
      const meta = [c.ext && c.ext.build, 'AC ' + c.AC, c.hp + ' HP', sb ? sb.spells.length + ' spells' : (c.actions || []).length + ' actions'].filter(Boolean).join(' · ');
      return `<div class="crit">
        <div class="crit-main static"><span class="sr-name">${escapeHtml(c.name)}</span><span class="sr-meta">${escapeHtml(meta)}</span></div>
        <button class="mini-btn" data-roster-add="${escapeAttr(c.id)}">＋ Add</button>
      </div>`; }).join('')}
      <div class="crit">
        <div class="crit-main static"><span class="sr-name">Blank adventurer</span><span class="sr-meta">One weapon attack, fill in the rest yourself</span></div>
        <button class="mini-btn" data-roster-blank>＋ Add</button>
      </div>
    </div>
    <div class="empty-note">Want the starting party back? <button class="mini-btn" data-roster-party>Use the default party</button>
      <span class="sr-meta">${escapeHtml(defNames)}. Replaces the current party; download it first from Save &amp; load if you want to keep it.</span></div>
  </article>`;
}
function libraryHtml(){
  const q = libQuery.trim().toLowerCase();
  const all = libraryItems();
  const hit = c => !q || [c.name, c.type, c.cr, 'cr ' + c.cr].join(' ').toLowerCase().includes(q);
  const list = all.filter(hit);
  const srd = (typeof SRD_MONSTERS !== 'undefined' ? SRD_MONSTERS : []).filter(hit);
  const encOpts = encounters.map((e, i)=>`<option value="${i}" ${i === activeIdx ? 'selected' : ''}>${escapeHtml(encName(e, i))}</option>`).join('');
  return `<article class="sheet lib-page">
    <div class="sheet-top">
      <div class="sheet-id"><div class="sheet-title">Library</div><div class="sheet-sub">Creatures ready to drop into any encounter: the ones you've saved, and official monsters from the fifth edition System Reference Document.</div></div>
      <div class="sheet-tools"><label class="inl">Add to <select id="libTarget">${encOpts}</select></label></div>
    </div>
    <input class="lib-search" id="libSearch" placeholder="Search by name, type or CR…" value="${escapeAttr(libQuery)}">
    <section class="sh"><h3>Your creatures <small>kept in this browser</small></h3>
    ${!all.length ? `<div class="empty-note">Nothing saved yet. Open a creature and press <b>Save to library</b>.</div>`
      : !list.length ? `<div class="empty-note">None of yours match.</div>`
      : `<div class="crit-list">${list.map(c=>`<div class="crit">
          <div class="crit-main static"><span class="sr-name">${escapeHtml(c.name || 'Unnamed')}</span>
            <span class="sr-meta">${escapeHtml([((c.ext && c.ext.size) || 'Medium') + ' ' + (c.type || ''), crText(c), 'AC ' + c.AC, c.hp + ' HP', (c.actions || []).length + ' actions'].filter(Boolean).join(' · '))}</span></div>
          <button class="mini-btn" data-lib-add="${escapeAttr(c.libId)}">＋ Add</button>
          <button class="mini-btn danger" data-lib-del="${escapeAttr(c.libId)}" title="Remove from the library">✕</button>
        </div>`).join('')}</div>`}
    </section>
    <section class="sh"><h3>Official monsters <small>System Reference Document 5.2, 2024 rules</small></h3>
    ${!srd.length ? `<div class="empty-note">No official monster matches.</div>` : `<div class="crit-list">${srd.map(c=>`<div class="crit">
          <div class="crit-main static"><span class="sr-name">${escapeHtml(c.name)}</span>
            <span class="sr-meta"${c.fit === 'partial' ? ` title="${escapeAttr('Partly modelled. Left out: ' + (c.lost || []).join(', '))}"` : ''}>${escapeHtml([c.size + ' ' + c.type, 'CR ' + c.cr, 'AC ' + c.ac, c.hp + ' HP'].concat(c.fit === 'partial' ? ['partly modelled: ' + (c.lost || []).slice(0, 3).join(', ') + ((c.lost || []).length > 3 ? '…' : '')] : []).join(' · '))}</span></div>
          <button class="mini-btn" data-srd-add="${escapeAttr(c.id)}">＋ Add</button>
        </div>`).join('')}</div>`}
    <p class="srd-credit">${escapeHtml(typeof SRD_ATTRIBUTION !== 'undefined' ? SRD_ATTRIBUTION : '')} The statblocks are read into War Table creatures by this site's own reader; anything it couldn't model is listed in the parser notes on each creature. Statblock Forge is unofficial fan content and is not affiliated with or endorsed by Wizards of the Coast.</p>
    </section>
  </article>`;
}

/* ---------------- statblock import target ---------------- */
function fillImportTargets(){
  const s = document.getElementById('importTarget'); if(!s) return;
  s.innerHTML = encounters.map((e, i)=>`<option value="${i}" ${i === activeIdx ? 'selected' : ''}>${escapeHtml(encName(e, i))}</option>`).join('') + `<option value="new">A new encounter</option>`;
}

/* ---------------- events in the main panel ---------------- */
const dyn = document.getElementById('forgeDynamic');
dyn.addEventListener('click', ev=>{
  const b = ev.target.closest('button,[data-print]'); if(!b) return;
  const d = b.dataset;
  if(d.introHide !== undefined){ introHidden = true; try{ localStorage.setItem(INTRO_KEY, '1'); }catch(e){} renderMain(); return; }
  if(d.sheetTab){ showSheetTab(d.sheetTab); return; }
  if(d.statview){ const c = creatureByKey(d.statview); if(c){ statView.add(c.id); renderMain(); } return; }
  if(d.editview){ const c = creatureByKey(d.editview); if(c){ statView.delete(c.id); renderMain(); } return; }
  if(d.print !== undefined){ window.print(); return; }
  if(d.resAdd !== undefined || d.resDel !== undefined){
    const c = creatureByKey(d.owner); if(!c) return;
    c.ext = c.ext || {};
    const R = c.ext.resources || {};
    if(d.resAdd !== undefined){ let n = 'Points', i = 2; while(R[n]) n = 'Points ' + i++; R[n] = { uses: 2, reset: 'sr' }; c.ext.resources = R; }
    else { const nm = Object.keys(R)[+d.resDel]; delete R[nm]; (c.actions || []).forEach(a=>{ if(a.ext && a.ext.resource === nm){ delete a.ext.resource; delete a.ext.resourceCost; } if(a.ext && a.ext.bolt && a.ext.bolt.resource === nm){ a.dpr = a.ext.bolt.base; delete a.ext.bolt; } }); if(!Object.keys(R).length) delete c.ext.resources; }
    return rerenderFor(d.owner);
  }
  if(d.itemGive !== undefined){ onGiveItem(d.itemGive); return; }
  if(d.cmApply !== undefined){ onCustomMechanics(d.cmApply, false); return; }
  if(d.cmClear !== undefined){ onCustomMechanics(d.cmClear, true); return; }
  if(d.sheetRead !== undefined){ readSheet(); return; }
  if(d.sheetClip !== undefined){
    if(!navigator.clipboard || !navigator.clipboard.readText){ setStatus('sheetStatus', 'This browser won\'t let the page read the clipboard: paste into the box above instead.', 'err'); return; }
    navigator.clipboard.readText().then(t=>{ const ta = document.getElementById('sheetInput'); if(ta) ta.value = t; sheetDraft = t; readSheet(); }).catch(()=>setStatus('sheetStatus', 'The clipboard was blocked: paste into the box above instead.', 'err'));
    return;
  }
  if(d.rosterAdd || d.rosterBlank !== undefined){
    let p;
    if(d.rosterAdd){ const src = (typeof CLASS_BUILDS !== 'undefined' ? CLASS_BUILDS : []).find(x=>x.id === d.rosterAdd); if(!src) return; p = cloneCreature(src); }
    else p = { id: uid(), mode:'custom', class:{ type:'fighter', level:5, options:{} }, name:'New Adventurer', count:1, hp:40, AC:16, saveBonus:2,
      actions:[ { ...newAction('atk'), name:'Weapon Attack', dpr:'1d8 + 3', toHit:6, target:'enemy with least HP', ext: { range: 5 } } ] };
    if(PARTY_PLAYERS.some(x=>x.name === p.name)){ let n = 2; while(PARTY_PLAYERS.some(x=>x.name === p.name + ' ' + n)) n++; p.name += ' ' + n; }
    PARTY_PLAYERS.push(p); renderPartyBar(); refreshPreview();
    return select({ kind: 'pc', i: PARTY_PLAYERS.length - 1 });
  }
  if(d.rosterParty !== undefined){
    if(!confirm('Replace the current party with the default level-5 party? Your encounters stay.')) return;
    PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...JSON.parse(JSON.stringify(DEFAULT_PARTY)));
    renderPartyBar(); refreshPreview();
    return select({ kind: 'pc', i: 0 });
  }
  if(d.libSave){
    const c = creatureByKey(d.libSave); if(!c) return;
    const r = addToLibrary(c);
    b.textContent = r === 'failed' ? 'Couldn\'t save' : r === 'updated' ? '✓ Updated' : '✓ Saved';
    setTimeout(()=>{ renderSide(); }, 0); scheduleSave(); return;
  }
  if(d.swap){
    const key = d.swap, c = creatureByKey(key); if(!c) return;
    if(key[0] === 'p'){
      const ei = swapTarget(c, encounters, activeIdx), r = swapPartyMember(+key.slice(1), ei);
      return r && select({ kind: 'mon', e: ei, i: r.i });
    }
    const r = swapMonster(activeIdx, +key);
    return r && select({ kind: 'pc', i: r.i });
  }
  if(d.swapMon){
    const [e, i] = d.swapMon.split(':').map(Number);
    if(swapMonster(e, i)) renderForge();
    return;
  }
  if(d.faceClear){ return setFace(creatureByKey(d.faceClear), ''); }
  if(d.dup){
    const key = d.dup, c = creatureByKey(key); if(!c) return;
    const copy = cloneCreature(c); copy.name = (c.name || 'Creature') + ' (copy)'; delete copy.libId;
    if(key[0] === 'p'){ PARTY_PLAYERS.splice(+key.slice(1) + 1, 0, copy); renderPartyBar(); refreshPreview(); return select({ kind: 'pc', i: +key.slice(1) + 1 }); }
    encounters[activeIdx].monsters.splice(+key + 1, 0, copy); refreshPreview();
    return select({ kind: 'mon', e: activeIdx, i: +key + 1 });
  }
  if(d.del){
    const key = d.del, c = creatureByKey(key); if(!c) return;
    if(!confirm(`${key[0] === 'p' ? 'Remove' : 'Delete'} ${c.name || 'this creature'}?`)) return;
    if(key[0] === 'p'){ PARTY_PLAYERS.splice(+key.slice(1), 1); renderPartyBar(); refreshPreview(); return select({ kind: 'pc', i: Math.max(0, +key.slice(1) - 1) }); }
    encounters[activeIdx].monsters.splice(+key, 1); refreshPreview();
    return select({ kind: 'enc', e: activeIdx });
  }
  if(d.jsonApply){
    const key = d.jsonApply, c = creatureByKey(key);
    const ta = dyn.querySelector(`textarea[data-json-actions="${key}"]`);
    try{ const parsed = JSON.parse(ta.value); if(!Array.isArray(parsed)) throw new Error('not a list'); parsed.forEach(a=>{ if(!a.id) a.id = uid(); }); c.actions = parsed; c._warnings = validateMonster(c); refreshPreview(); renderForge(); }
    catch(e){ alert('That actions JSON is invalid — fix it and try again.'); }
    return;
  }
  if(d.selMon){ const [e, i] = d.selMon.split(':').map(Number); return select({ kind: 'mon', e, i }); }
  if(d.importTo !== undefined) return select({ kind: 'import', e: +d.importTo });
  if(d.goLib !== undefined){ activeIdx = +d.goLib; return select({ kind: 'library' }); }
  if(d.blank !== undefined){
    const ei = +d.blank;
    const m = { id: uid(), mode: 'custom', name: 'New creature', type: 'humanoid', cr: '1', count: 1, hp: 20, AC: 13, saveBonus: 1,
      actions: [ { ...newAction('atk'), name: 'Strike', dpr: '1d8 + 2', toHit: 4, ext: { range: 5 } } ] };
    m._warnings = validateMonster(m);
    encounters[ei].monsters.push(m); refreshPreview();
    return select({ kind: 'mon', e: ei, i: encounters[ei].monsters.length - 1 });
  }
  if(d.count){
    const [e, i, dlt] = d.count.split(':').map(Number);
    stepCount(e, i, dlt); refreshPreview(); renderForge(); return;
  }
  if(d.critDel){
    const [e, i] = d.critDel.split(':').map(Number), m = encounters[e].monsters[i];
    if(!confirm(`Remove ${m.name || 'this creature'} from the encounter?`)) return;
    encounters[e].monsters.splice(i, 1); refreshPreview(); renderForge(); return;
  }
  if(d.oddsCancel !== undefined){ if(oddsJob) oddsJob.cancel(); return; }
  if(d.odds !== undefined){ runQuickOdds(+d.odds); return; }
  if(d.toWar !== undefined){ showView('war'); try{ if(window.WarTable && WarTable.openEncounter) WarTable.openEncounter(+d.toWar); }catch(e){} return; }
  if(d.encMove){
    const ei = +d.e, j = ei + (+d.encMove);
    if(j < 0 || j >= encounters.length) return;
    [encounters[ei], encounters[j]] = [encounters[j], encounters[ei]];
    reorderMaps(encounters.map((x, i)=>i === ei ? j : i === j ? ei : i));
    refreshPreview(); return select({ kind: 'enc', e: j });
  }
  if(d.encDup !== undefined){
    const src = encounters[+d.encDup];
    const copy = Object.assign({ monsters: src.monsters.map(cloneCreature), playersSurprised: !!src.playersSurprised, monstersSurprised: !!src.monstersSurprised, shortRest: !!src.shortRest }, src.lairActions === false ? { lairActions: false } : {}, LIGHTS[src.light] ? { light: src.light } : {}, encDayFields(src));
    if(src.name) copy.name = src.name + ' (copy)';
    encounters.splice(+d.encDup + 1, 0, copy);
    reorderMaps(encounters.map((x, i)=>i > +d.encDup ? i - 1 : i)); refreshPreview();
    return select({ kind: 'enc', e: +d.encDup + 1 });
  }
  if(d.encDel !== undefined){
    const ei = +d.encDel;
    if(encounters[ei].monsters.length && !confirm(`Delete ${encName(encounters[ei], ei)} and its ${encounters[ei].monsters.length} creature${encounters[ei].monsters.length === 1 ? '' : 's'}?`)) return;
    encounters.splice(ei, 1);
    const order = encounters.map((x, i)=>i < ei ? i : i + 1);
    if(!encounters.length){ encounters.push(freshEncounter()); order.push(-1); }
    reorderMaps(order);
    refreshPreview(); return select({ kind: 'enc', e: Math.max(0, ei - 1) });
  }
  if(d.libAdd){
    const src = libraryItems().find(x=>x.libId === d.libAdd); if(!src) return;
    const t = document.getElementById('libTarget'), ei = t ? +t.value : activeIdx;
    const c = cloneCreature(src); c.libId = src.libId; c.count = 1;
    encounters[ei].monsters.push(c); refreshPreview();
    return select({ kind: 'mon', e: ei, i: encounters[ei].monsters.length - 1 });
  }
  if(d.srdAdd){
    const src = (typeof SRD_MONSTERS !== 'undefined' ? SRD_MONSTERS : []).find(x=>x.id === d.srdAdd); if(!src) return;
    const t = document.getElementById('libTarget'), ei = t ? +t.value : activeIdx;
    let m;
    try{ m = StatblockParser.parse(src.text).monsters[0]; }catch(e){ console.error(e); }
    if(!m) return;
    finishParsed([m]);
    m.src = 'SRD 5.2';
    encounters[ei].monsters.push(m); refreshPreview();
    return select({ kind: 'mon', e: ei, i: encounters[ei].monsters.length - 1 });
  }
  if(d.libDel){
    const src = libraryItems().find(x=>x.libId === d.libDel); if(!src) return;
    if(!confirm(`Remove ${src.name || 'this creature'} from the library? Creatures already in encounters stay.`)) return;
    librarySave(libraryItems().filter(x=>x.libId !== d.libDel)); renderForge(); return;
  }
});
dyn.addEventListener('input', ev=>{
  const el = ev.target;
  if(el.id === 'libSearch'){
    libQuery = el.value;
    const pos = el.selectionStart; renderMain();
    const s = document.getElementById('libSearch'); if(s){ s.focus(); try{ s.setSelectionRange(pos, pos); }catch(e){} }
    return;
  }
  if(el.dataset.encName !== undefined){
    const e = encounters[+el.dataset.encName]; if(!e) return;
    const v = el.value.trim(); if(v) e.name = el.value; else delete e.name;
    renderSide(); refreshPreview(); return;
  }
  if(el.dataset.cf !== undefined && el.tagName === 'INPUT') onCoreField(el);
  if(el.dataset.rf && el.dataset.rf !== 'name' && el.tagName === 'INPUT') onResourceField(el);
});
dyn.addEventListener('change', ev=>{
  const el = ev.target;
  if(el.id === 'sheetFile'){ onSheetFile(el.files && el.files[0]); el.value = ''; return; }
  if(el.dataset.faceFile !== undefined){
    const file = el.files && el.files[0], c = creatureByKey(el.dataset.faceFile); el.value = '';
    if(file && c) shrinkFace(file).then(url => setFace(c, url), e => alert(e.message));
    return;
  }
  if(el.dataset.rf){ onResourceField(el); if(el.dataset.rf === 'name') renderForge(); return; }
  if(el.dataset.encLight !== undefined){ const e = encounters[+el.dataset.encLight]; if(!e) return; if(LIGHTS[el.value]) e.light = el.value; else delete e.light; refreshPreview(); renderSide(); return; }
  if(el.dataset.encMap !== undefined){ try{ WarTable.setMapPreset(+el.dataset.encMap, el.value); }catch(e){ console.error(e); } renderForge(); return; }
  if(el.dataset.encRest !== undefined){ const e = encounters[+el.dataset.encRest]; if(!e) return; e.shortRest = el.value === 'short'; if(el.value === 'long') e.longRest = true; else delete e.longRest; refreshPreview(); renderForge(); return; }   // docs/ai-v2.md "Phase 14"
  if(el.dataset.carryOdds !== undefined){ quickCarry = !!el.checked; renderForge(); return; }
  if(el.dataset.encExh !== undefined){ const e = encounters[+el.dataset.encExh]; if(!e) return; if(+el.value > 0) e.exhaustion = +el.value; else delete e.exhaustion; refreshPreview(); renderForge(); return; }
  if(el.dataset.encOpt){const e = encounters[+el.dataset.e]; e[el.dataset.encOpt] = el.checked; refreshPreview(); renderForge(); return; }
  if(el.dataset.cf !== undefined && el.tagName === 'SELECT'){ onCoreField(el); renderForge(); }
});
dyn.addEventListener('toggle', ev=>{
  const d = ev.target; if(!d.dataset) return;
  if(d.dataset.fold !== undefined){ if(d.open) openFolds.add(d.dataset.fold); else openFolds.delete(d.dataset.fold); return; }
  if(d.dataset.exportDetails === undefined) return;
  if(d.open) openJson.add(d.dataset.exportDetails); else openJson.delete(d.dataset.exportDetails);
}, true);

/* name, HP, AC, count, CR, type, source, class, level, average save */
function onCoreField(el){
  const key = el.dataset.owner, c = creatureByKey(key); if(!c) return;
  const f = el.dataset.cf;
  if(f === 'class.type'){ c.class = c.class || { level: 1, options: {} }; c.class.type = el.value; c.class.options = c.class.options || {}; }
  else if(f === 'class.level'){ c.class = c.class || { type: 'fighter', options: {} }; c.class.level = Math.max(1, Math.min(20, parseInt(el.value, 10) || 1)); }
  else if(f === 'count'){
    const list = String(key)[0] === 'p' ? PARTY_PLAYERS : encounters[activeIdx].monsters, fit = fitCount(list, list.indexOf(c), parseInt(el.value, 10));
    c.count = fit.n; if(fit.cut) el.value = fit.n;
    el.title = fit.cut ? capNote(fit.cap) : 'How many of this creature';
    if(fit.cut && el.setCustomValidity){ el.setCustomValidity(capNote(fit.cap)); if(el.reportValidity) el.reportValidity(); el.setCustomValidity(''); }
  }
  else if(['hp','AC','saveBonus'].includes(f)) c[f] = el.value === '' ? 0 : parseFloat(el.value);
  else c[f] = el.value;
  c._warnings = validateMonster(c);
  const w = document.getElementById('warn-' + key); if(w) w.innerHTML = warningsHtml(c, key);
  if(key[0] === 'p') renderPartyBar();
  renderSide();
  refreshPreview();
}

/* (the statblock import — the parse button and the built-in reader — is js/forge-import.js) */
function setStatus(id, html, cls){
  const el = document.getElementById(id);
  el.className = 'status' + (cls ? ' '+cls : '');
  el.innerHTML = html;
}

/* (Export, Utils and the Real schema check are in js/forge-format.js) */

/* ---------------------------------------------------------
   View switching
--------------------------------------------------------- */
let currentView = 'forge';
const PAGES = {
  forge: { title: 'Statblock <span>Forge</span>', sub: 'Paste a statblock and the Forge reads it into a creature the War Table can fight with. Build the party and the day\'s encounters here, then play them out.' },
  war:   { title: 'War <span>Table</span>', sub: 'Fights played out with real dice, real initiative and real positions. Run a fight hundreds of times for the odds, then watch any one of them unfold.' },
};
function showView(view, fromHash){
  if(!PAGES[view]) view = 'forge';
  currentView = view;
  document.querySelectorAll('.view-btn').forEach(b=>b.classList.toggle('active', b.dataset.view === view));
  document.getElementById('viewForge').style.display = view==='forge' ? '' : 'none';
  document.getElementById('viewWar').style.display = view==='war' ? '' : 'none';
  document.getElementById('siteTitle').innerHTML = PAGES[view].title;
  document.getElementById('siteSub').textContent = PAGES[view].sub;
  document.title = view === 'war' ? 'War Table' : 'Statblock Forge';
  document.body.classList.add('wide');
  document.body.classList.toggle('view-forge', view === 'forge');
  document.body.classList.toggle('view-war', view === 'war');
  if(!fromHash){ try{ history.replaceState(null, '', '#' + view); }catch(e){} }
  if(view === 'war' && window.WarTable) window.WarTable.show();
}
document.querySelectorAll('.view-btn').forEach(btn=>btn.addEventListener('click', ()=>showView(btn.dataset.view)));
window.addEventListener('hashchange', ()=>showView(location.hash.slice(1), true));
// the starting view (after every script has loaded, so the War Table can draw itself)
window.addEventListener('DOMContentLoaded', ()=>{
  if(showingStarter) starterMaps();
  renderForge();       // the first draw ran before the engine loaded: the sidebar's AI tiers need it
  showView(location.hash.slice(1) || 'forge', true);
});

/* ---------------------------------------------------------
   Load a day file (works for both views)
--------------------------------------------------------- */
document.getElementById('loadDayInput').addEventListener('change', async (ev)=>{
  const file = ev.target.files[0];
  ev.target.value = '';
  if(!file) return;
  let day;
  try{ day = JSON.parse(await file.text()); }
  catch(e){ setStatus('loadStatus', "That file isn't valid JSON.", 'err'); return; }
  const check = checkRealSchema(day);
  if(!check.ok){
    const el = document.getElementById('loadStatus');
    el.className = 'status err';
    el.innerHTML = `"${escapeHtml(file.name)}" doesn't look like a day save file (${check.errors.length} issue${check.errors.length===1?'':'s'}):<ul class="schema-errors">${check.errors.slice(0,12).map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
    return;
  }
  PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...day.players);
  encounters = day.encounters.length ? day.encounters.map(e=>({
    ...(e.name ? { name: String(e.name) } : {}),
    monsters: e.monsters.map(m=>{ const c = JSON.parse(JSON.stringify(m)); migrateConc(c); c._warnings = validateMonster(c); return c; }),
    playersSurprised: !!e.playersSurprised,
    monstersSurprised: !!e.monstersSurprised,
    shortRest: !!e.shortRest,
    ...(e.lairActions === false ? { lairActions: false } : {}),
    ...(LIGHTS[e.light] ? { light: e.light } : {}),
    ...encDayFields(e),
  })) : [ freshEncounter() ];
  if(window.WarTable && WarTable.setMaps) WarTable.setMaps(day.encounters.map(e=>e && e.map));   // saved maps (docs/ai-v2.md "Phase 14"); an encounter without one is an open field, not the map of the day before it
  activeIdx = 0; sel = { kind: 'file' };
  if(day.name) document.getElementById('dayNameInput').value = day.name;
  renderPartyBar();
  renderAll();
  setStatus('loadStatus', `Loaded "${escapeHtml(file.name)}": ${PARTY_PLAYERS.length} party member${PARTY_PLAYERS.length===1?'':'s'}, ${encounters.length} encounter${encounters.length===1?'':'s'}.`, 'ok');
  if(typeof scheduleSave === 'function') scheduleSave();
});

/* just the party: take the players out of a day file (or a party file), keep the encounters */
document.getElementById('loadPartyInput').addEventListener('change', async (ev)=>{
  const file = ev.target.files[0];
  ev.target.value = '';
  if(!file) return;
  let day;
  try{ day = JSON.parse(await file.text()); }
  catch(e){ setStatus('loadStatus', "That file isn't valid JSON.", 'err'); return; }
  const players = Array.isArray(day) ? day : day && day.players;
  if(!Array.isArray(players) || !players.length){ setStatus('loadStatus', `"${escapeHtml(file.name)}" has no party in it.`, 'err'); return; }
  const check = checkRealSchema({ players, encounters: [] });
  if(!check.ok){
    const el = document.getElementById('loadStatus'); el.className = 'status err';
    el.innerHTML = `The party in "${escapeHtml(file.name)}" has ${check.errors.length} issue${check.errors.length===1?'':'s'}:<ul class="schema-errors">${check.errors.slice(0,12).map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
    return;
  }
  PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...JSON.parse(JSON.stringify(players)));
  renderPartyBar(); renderAll();
  setStatus('loadStatus', `Loaded the party from "${escapeHtml(file.name)}": ${PARTY_PLAYERS.map(p=>escapeHtml(p.name)).join(', ')}. Encounters kept.`, 'ok');
  scheduleSave();
});
document.getElementById('downloadPartyBtn').addEventListener('click', ()=>{
  const obj = { updated: Date.now(), name: (document.getElementById('dayNameInput').value || 'Party') + ' (party)', players: PARTY_PLAYERS.map(stripInternal), encounters: [ { monsters: [], playersSurprised: false, monstersSurprised: false } ] };
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = 'party.json'; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
});

/* ---------------------------------------------------------
   Init
--------------------------------------------------------- */

/* ---------------------------------------------------------
   Persistence — autosaves the whole workspace.
   Inside Claude, uses the artifact storage API (window.storage).
   Opened as a plain file in a browser, falls back to localStorage.
--------------------------------------------------------- */
const SAVE_KEY = 'forge-workspace-v1';
// Bump PARTY_VERSION when a built-in party member is rebuilt; list which player ids changed in that version.
// Saved workspaces from older versions get exactly those players updated, nothing else touched. A member the user
// edited is merged, not replaced (js/party-update.js), so their edits stay.
const PARTY_VERSION = 31;          // v31: the six ability scores (PARTY_EXT_UPDATES, no member is swapped); v30: the Wizard and Warlock cast Mage Armor (AC 12 without it) instead of having it in their AC; v29:bows, crossbows and thrown weapons have their long range (Disadvantage past the normal one); v28: rests audit: Rage and Second Wind get one use back on a short rest, the Ranger's Hunter's Mark has 3 uses, Sorcerous Restoration; v27: the Druid's real Starry Form (Archer, Chalice, Dragon) and Wild Shape on one pool; v26: the Cleric's Spiritual Weapon is a melee spell attack; v25: the Paladin's free Divine Smite (Paladin's Smite); v24:one Channel Divinity pool (2 uses, one back on a short rest) for the Cleric and the Paladin; v23: the rest of the 2024 spell effects (Spirit Guardians halves speed, Hideous Laughter knocks Prone…); v22: spell numbers checked against the 2024 rules (docs/spells-2024.json)
// v10: the built-in party is now a generic level-5 one (data/party.js, made by tools/build-party.js). A saved party is left
// as it is, it's the user's work; the old sheets are in parties/zaki-party-level-5.json.
// v5: real saving throws for Eldar and Tacitus (from their sheets) and the save each of Eldar's spells calls for; only fills what's missing
// v13: Uncanny Dodge and Deflect Attacks only work on an attack roll that hits (Deflect: bludgeoning, piercing or slashing); any party member, by name
const REACT_LIMITS = { 'Uncanny Dodge': { roll: true }, 'Deflect Attacks': { roll: true, types: ['bludgeoning', 'piercing', 'slashing'] } };
// v14: Deflect Attacks can redirect a hit cut to 0 (1 Focus Point; two Martial Arts dice + Dex, Dex save against 8 + Dex + proficiency); any monk with the reaction, by name
const PARTY_FN_UPDATES = { 14: p => {
  let changed = false;
  const ma = (p.actions || []).find(a=>/^Martial Arts/.test(a.name) && a.dpr);
  (p.actions || []).forEach(a=>{ if(a.actionSlot === 4 && a.name === 'Deflect Attacks' && ma && !(a.ext && a.ext.react && a.ext.react.redirect)){
    const m = /^1(d\d+)\s*\+\s*(-?\d+)/.exec(String(ma.dpr)); if(!m) return;
    const react = Object.assign({}, a.ext && a.ext.react || {}, { redirect: { resource: 'Focus Points', cost: 1, dice: `2${m[1]} + ${m[2]}`, dc: 8 + Number(ma.toHit) } });
    a.ext = Object.assign({}, a.ext || {}, { react }); changed = true; } });
  return changed;
}, 13: p => {
  let changed = false;
  (p.actions || []).forEach(a=>{ if(a.actionSlot === 4 && REACT_LIMITS[a.name] && !(a.ext && a.ext.react)){ a.ext = Object.assign({}, a.ext || {}, { react: REACT_LIMITS[a.name] }); changed = true; } });
  return changed;
}, 5: p => {
  const fresh = DEFAULT_PARTY.find(x=>x.id === p.id); if(!fresh || !fresh.ext) return false;
  let changed = false;
  if(fresh.ext.saves && !(p.ext && p.ext.saves)){ p.ext = p.ext || {}; p.ext.saves = Object.assign({}, fresh.ext.saves); p.saveBonus = Math.round(Object.values(p.ext.saves).reduce((t,n)=>t+n,0) / 6 * 100) / 100; changed = true; }
  const fs = fresh.ext.spellbook, ps = p.ext && p.ext.spellbook;
  if(fs && ps) (ps.spells || []).forEach(sp=>{ const f = fs.spells.find(x=>x.id === sp.id); if(f && f.ext && f.ext.saveAbility && !(sp.ext && sp.ext.saveAbility)){ sp.ext = Object.assign({}, sp.ext || {}, { saveAbility: f.ext.saveAbility }); changed = true; } });
  return changed;
} };
const PARTY_UPDATES = { 30: ['c5-wizard', 'c5-warlock'], 29:['c5-barbarian', 'c5-fighter', 'c5-paladin', 'c5-ranger', 'c5-rogue', 'c5-eldritch-knight', 'c5-arcane-trickster', 'c5-beast-master'], 28: ['c5-barbarian', 'c5-fighter', 'c5-ranger', 'c5-sorcerer', 'c5-eldritch-knight', 'c5-beast-master'], 27: ['c5-druid'], 26: ['c5-cleric'], 25: ['c5-paladin'],24:['c5-cleric', 'c5-paladin'], 23: ['c5-bard', 'c5-cleric', 'c5-druid', 'c5-sorcerer', 'c5-warlock', 'c5-wizard', 'c5-arcane-trickster'], 22: ['c5-bard', 'c5-cleric', 'c5-druid', 'c5-ranger', 'c5-warlock', 'c5-beast-master'], 21: ['c5-barbarian', 'c5-bard', 'c5-cleric', 'c5-druid', 'c5-fighter', 'c5-monk', 'c5-paladin', 'c5-ranger', 'c5-rogue', 'c5-sorcerer', 'c5-warlock', 'c5-wizard', 'c5-artificer', 'c5-eldritch-knight', 'c5-arcane-trickster', 'c5-beast-master'], 20: ['c5-ranger', 'c5-warlock', 'c5-beast-master'], 19: ['c5-barbarian'], 18: ['c5-artificer'], 17: ['c5-sorcerer', 'c5-wizard', 'c5-eldritch-knight'], 15: ['c5-paladin'], 14: ['c5-monk'], 13: ['c5-rogue', 'c5-monk'], 12: ['c5-cleric'], 11: ['c5-cleric'], 9: ['0c42f4e7-3115-43c2-88bf-8c83c199fa07', '7ba165da-a21c-4d81-9553-c8acf97f9294', 'f4d574da-e9e2-48be-9857-8cefd726544a', '7157d787-a405-41be-afb8-88bde61ef76f', '269adf29-1d78-49ba-be98-1e71db9f5504', '427e06c2-caa6-474a-9b95-c4aa5c49301f'], 2: ['427e06c2-caa6-474a-9b95-c4aa5c49301f'], 4: ['427e06c2-caa6-474a-9b95-c4aa5c49301f'], 6: ['427e06c2-caa6-474a-9b95-c4aa5c49301f', 'f4d574da-e9e2-48be-9857-8cefd726544a'], 7: ['269adf29-1d78-49ba-be98-1e71db9f5504', '0c42f4e7-3115-43c2-88bf-8c83c199fa07'], 8: ['269adf29-1d78-49ba-be98-1e71db9f5504', '0c42f4e7-3115-43c2-88bf-8c83c199fa07', '7157d787-a405-41be-afb8-88bde61ef76f'] };   // v15: Divine Smite is a rider on a hit (ext.smite)   // v13: Uncanny Dodge and Deflect Attacks need an attack roll   // v12: the Life Cleric has Revivify   // v11: Spirit Guardians and the other lingering spells keep hurting   // v9: damage types on every attack; Entangle needs a crowd, Fog Cloud is for getting out, Hideous Laughter breaks on damage   // v8: Niko rebuilt from his sheet; Juniper and Faithwalker get pushes, zones, teleports   // v7: Juniper (D&D Beyond) and Faithwalker (Notion sheet)   // v6: Eldar and Tacitus rebuilt from their sheets   // v4: Eldar gets a spell list + slots   // v2: Eldar rebuilt from his character sheet
// v3: initiative from the character sheets; only filled in where the saved creature has none
// v16: Hit Dice for the short rest (ext.hitDice, tools/build-party.js); added where missing, no member is swapped (so a saved edit stays). A party member
// without it gets its dice from class and level in the engine (hitDiceOf in js/engine/base.js), so older saves and the sheets in parties/ work as they are.
const PARTY_EXT_UPDATES = { 16: { 'c5-barbarian': { hitDice: { die: 12, count: 5, con: 3 } }, 'c5-bard': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-cleric': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-druid': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-fighter': { hitDice: { die: 10, count: 5, con: 3 } }, 'c5-monk': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-paladin': { hitDice: { die: 10, count: 5, con: 2 } }, 'c5-ranger': { hitDice: { die: 10, count: 5, con: 2 } }, 'c5-rogue': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-sorcerer': { hitDice: { die: 6, count: 5, con: 2 } }, 'c5-warlock': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-wizard': { hitDice: { die: 6, count: 5, con: 2 } }, 'c5-artificer': { hitDice: { die: 8, count: 5, con: 2 } }, 'c5-eldritch-knight': { hitDice: { die: 10, count: 5, con: 3 } }, 'c5-arcane-trickster': { hitDice: { die: 8, count: 5, con: 2 } } }, 3: { '427e06c2-caa6-474a-9b95-c4aa5c49301f': { initBonus: 3 }, 'f4d574da-e9e2-48be-9857-8cefd726544a': { initBonus: 6, initAdvantage: true } } };
// v31: the ability scores of every built-in member (ext.scores, docs/ai-v2.md "Lowered scores, …")
PARTY_EXT_UPDATES[31] = {};
CLASS_BUILDS.forEach(c=>{ PARTY_EXT_UPDATES[31][c.id] = { scores: Object.assign({}, c.ext.scores) }; });
const DEFAULT_PARTY = JSON.parse(JSON.stringify(PARTY_PLAYERS));
const DEFAULT_DAY_NAME = document.getElementById('dayNameInput').value;
let saveReady = false, saveTimer = null, saveNote = '';
let showingStarter = false;          // nothing was saved: the example day is up

const store = {
  kind: (typeof window.storage !== 'undefined' && window.storage && typeof window.storage.get === 'function') ? 'claude'
      : (()=>{ try{ localStorage.setItem('__t','1'); localStorage.removeItem('__t'); return 'local'; }catch(e){ return 'none'; } })(),
  async get(){
    if(this.kind === 'claude'){
      try{ const r = await window.storage.get(SAVE_KEY, false); return r ? r.value : null; }catch(e){ return null; }  // missing key throws
    }
    if(this.kind === 'local'){ try{ return localStorage.getItem(SAVE_KEY); }catch(e){ return null; } }
    return null;
  },
  async set(v){
    if(this.kind === 'claude'){ const r = await window.storage.set(SAVE_KEY, v, false); if(!r) throw new Error('storage refused the save'); return; }
    if(this.kind === 'local'){ localStorage.setItem(SAVE_KEY, v); return; }
    throw new Error('no storage available');
  },
  async del(){
    if(this.kind === 'claude'){ try{ await window.storage.delete(SAVE_KEY, false); }catch(e){} return; }
    if(this.kind === 'local'){ try{ localStorage.removeItem(SAVE_KEY); }catch(e){} }
  },
  // saved text that could not be read is put aside before autosave writes over it
  async keepUnreadable(v){
    try{
      if(this.kind === 'claude') await window.storage.set(SAVE_KEY + '-unreadable', v, false);
      else if(this.kind === 'local') localStorage.setItem(SAVE_KEY + '-unreadable', v);
      else return false;
      return true;
    }catch(e){ return false; }
  },
};

function setSaveStatus(text, cls){
  const el = document.getElementById('saveStatus');
  el.className = cls || '';
  el.textContent = text;
}

function snapshot(){
  return JSON.stringify({
    v: 1,
    partyVersion: PARTY_VERSION,
    savedAt: Date.now(),
    dayName: document.getElementById('dayNameInput').value,
    activeIdx,
    sel,
    players: PARTY_PLAYERS.map(stripInternal),
    partyBase: partyBases(PARTY_PLAYERS.map(stripInternal), DEFAULT_PARTY, PARTY_PRINTS),     // what an edited built-in member started from
    encounters: encounters.map(e=>({ ...e, monsters: e.monsters.map(stripInternal) })),
  });
}

function scheduleSave(){
  if(!saveReady) return;               // never overwrite saved work before it has been loaded
  if(store.kind === 'none'){ setSaveStatus('Saving unavailable here — export a JSON to keep your work', 'unsaved'); return; }
  setSaveStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
async function saveNow(){
  clearTimeout(saveTimer); saveTimer = null;
  try{
    await store.set(snapshot());
    const t = new Date();
    setSaveStatus(`✓ Saved ${t.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}${saveNote}`, 'saved');
  }catch(e){
    console.error(e);
    setSaveStatus('✕ Save failed — export a JSON to be safe', 'unsaved');
  }
}
/* the tab closed or put away less than 600 ms after an edit: save what is still waiting */
window.addEventListener('pagehide', ()=>{ if(saveTimer) saveNow(); });
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden' && saveTimer) saveNow(); });

/* the built-in members a release rebuilt since this workspace was saved. Edits stay (js/party-update.js): an untouched
   member is replaced, an edited one merged, and an old save's edited member kept whole, which the status line says */
function updateStockMembers(ws, notes){
  const due = new Set();
  for(let v = (ws.partyVersion || 1) + 1; v <= PARTY_VERSION; v++) (PARTY_UPDATES[v] || []).forEach(id=>due.add(id));
  due.forEach(id=>{
    const i = PARTY_PLAYERS.findIndex(x=>x.id === id), fresh = DEFAULT_PARTY.find(x=>x.id === id);
    if(i < 0 || !fresh) return;
    const was = PARTY_PLAYERS[i], name = was.name || fresh.name, bases = ws.partyBase;
    const r = partyUpdateMember(was, bases && bases[id], fresh, !!bases, PARTY_PRINTS[id]);
    PARTY_PLAYERS[i] = r.player;
    if(r.how === 'replaced'){ if(partyPrint(was) !== partyPrint(r.player)) notes.updated.push(name); }
    else if(r.how === 'merged') notes.merged.push({ name, clash: r.clash });
    else notes.kept.push(name);
  });
}
/* what the status line says about them; '' when nothing changed */
function partyNotesText(n){
  const out = [];
  if(n.updated.length) out.push(`updated ${n.updated.join(', ')} to the latest sheet build`);
  n.merged.forEach(m=>out.push(m.clash.length
    ? `updated ${m.name} and kept your edits; you and the update both changed ${m.clash.join(', ')}, so yours stayed`
    : `updated ${m.name} and kept your edits`));
  if(n.kept.length) out.push(`kept your edited ${n.kept.join(', ')} as it was, without the newer build (to get that, add the class again with ＋ next to Party)`);
  return out.join(' · ');
}

function applyWorkspace(ws){
  const notes = { updated: [], merged: [], kept: [] };
  const updated = notes.updated;
  if(Array.isArray(ws.players)){
    PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...ws.players);
    updateStockMembers(ws, notes);
    for(let v = (ws.partyVersion || 1) + 1; v <= PARTY_VERSION; v++){
      if(PARTY_FN_UPDATES[v]) PARTY_PLAYERS.forEach(p=>{ if(PARTY_FN_UPDATES[v](p) && !updated.includes(p.name)) updated.push(p.name); });
      Object.entries((PARTY_EXT_UPDATES[v] || {})).forEach(([id, add])=>{
        const p = PARTY_PLAYERS.find(x=>x.id === id); if(!p) return;
        p.ext = p.ext || {};
        Object.entries(add).forEach(([k, val])=>{ if(p.ext[k] === undefined) p.ext[k] = val; });
      });
    }
  }
  PARTY_PLAYERS.forEach(migrateStyle);
  PARTY_PLAYERS.forEach(migrateConc);
  if(Array.isArray(ws.encounters) && ws.encounters.length){
    encounters = ws.encounters.map(e=>({
      ...(e.name ? { name: String(e.name) } : {}),
      monsters: (e.monsters||[]).filter(m=>m && typeof m === 'object').map(m=>{ migrateStyle(m); migrateConc(m); m._warnings = validateMonster(m); return m; }),
      playersSurprised: !!e.playersSurprised,
      monstersSurprised: !!e.monstersSurprised,
      shortRest: !!e.shortRest,
      ...(e.lairActions === false ? { lairActions: false } : {}),
      ...(LIGHTS[e.light] ? { light: e.light } : {}),
      ...encDayFields(e),
    }));
  }
  activeIdx = Math.min(Math.max(0, ws.activeIdx|0), encounters.length - 1);
  if(ws.sel && typeof ws.sel === 'object' && typeof ws.sel.kind === 'string') sel = ws.sel; else sel = { kind: 'enc', e: activeIdx };
  if(typeof ws.dayName === 'string') document.getElementById('dayNameInput').value = ws.dayName;
  return notes;
}

async function loadWorkspace(){
  let raw = null;
  try{
    raw = await store.get();
    if(raw){
      const said = partyNotesText(applyWorkspace(JSON.parse(raw)));
      renderPartyBar(); renderAll();
      const ws = JSON.parse(raw);
      setSaveStatus(`✓ Restored work from ${new Date(ws.savedAt).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'})}${said ? ` · ${said}` : ''}`, 'saved');
      if(said) saveNote = ` · ${said}`;
      if((ws.partyVersion || 1) < 10) setSaveStatus('✓ Restored your work · the built-in party is now a level-5 group: press ＋ next to Party to add a class or swap it in', 'saved');
      if(said || (ws.partyVersion || 1) < PARTY_VERSION){ saveReady = true; scheduleSave(); }
    } else {
      encounters = starterEncounters(); showingStarter = true;
      renderAll();
      setSaveStatus(store.kind === 'none' ?'Saving unavailable here — export a JSON to keep your work' : 'Autosave on', store.kind === 'none' ? 'unsaved' : '');
    }
  }catch(e){
    console.error(e);
    // the next autosave writes over the saved text: put it aside first, so it can still be recovered by hand
    const kept = raw ? await store.keepUnreadable(raw) : false;
    setSaveStatus("✕ Couldn't read saved work — starting fresh" + (kept ? ` (the unreadable copy is kept in this browser as "${SAVE_KEY}-unreadable")` : ''), 'unsaved');
  }
  saveReady = true;
}

document.getElementById('resetSavedBtn').addEventListener('click', async ()=>{
  if(!confirm('Reset the party, encounters and settings to the defaults? Your saved work will be deleted (export a JSON first if you want to keep it).')) return;
  await store.del();
  PARTY_PLAYERS.splice(0, PARTY_PLAYERS.length, ...JSON.parse(JSON.stringify(DEFAULT_PARTY)));
  encounters = starterEncounters();
  activeIdx = 0; sel = { kind: 'enc', e: 0 };
  document.getElementById('dayNameInput').value = DEFAULT_DAY_NAME;
  openActions.clear(); openJson.clear(); statView.clear();
  if(window.WarTable && WarTable.setMaps) WarTable.setMaps([]);       // the old encounters' maps go with them
  starterMaps();
  renderPartyBar(); renderAll();
  setSaveStatus('Reset to defaults', '');
});

renderPartyBar();
renderAll();
loadWorkspace();
