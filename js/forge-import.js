/* =====================================================================
   FORGE — statblock import: the "Forge Statblock" button, which reads the pasted text with the built-in
   reader (StatblockParser). Part of the Forge view, split out of js/forge.js.
   Load order: after js/forge-editors.js, before js/forge.js. Plain globals like the rest of the Forge; everything here
   runs on a click.
   Contents: finishParsed, the parse button.
   ===================================================================== */

function finishParsed(monsters){
  monsters.forEach(m=>{
    m.id = uid();
    m.mode = 'custom';
    if(!m.count) m.count = 1;
    sanitizeMonster(m);
    (m.actions||[]).forEach(a=>{ a.id = uid(); });
    if(m.ext && m.ext.spellbook) (m.ext.spellbook.spells||[]).forEach(sp=>{ sp.id = uid(); });
    m._warnings = validateMonster(m);
  });
  return monsters;
}
document.getElementById('parseBtn').addEventListener('click', ()=>{
  const input = document.getElementById('statblockInput');
  const text = input.value.trim();
  if(!text){
    setStatus('parseStatus', 'Paste a statblock first.', 'err');
    return;
  }
  if(/^https?:\/\/\S+$/i.test(text)){      // a page can't read another site's monster for them
    setStatus('parseStatus', "That's a link, and links can't be read. Open the page and paste the statblock's text here.", 'err');
    return;
  }
  const btn = document.getElementById('parseBtn');
  let monsters = [], failed = [];
  btn.disabled = true;
  // built-in parser: instant, offline, free
  if(typeof StatblockParser === 'undefined'){
    setStatus('parseStatus', "The statblock reader didn't load in this browser. Refresh the page (Ctrl+Shift+R, or Cmd+Shift+R on a Mac); if it still fails, update the browser.", 'err');
    btn.disabled = false;
    return;
  }
  try{
    const r = StatblockParser.parse(text);
    monsters = r.monsters;
    failed = r.skipped.map(msg=>({ err: new Error(msg), b: '' }));
  }catch(err){
    console.error(err);
    failed = [{ err, b: text }];
  }
  finishParsed(monsters);
  const tgtSel = document.getElementById('importTarget');
  let tgt = tgtSel && tgtSel.value !== '' ? tgtSel.value : String(activeIdx);
  if(monsters.length && tgt === 'new'){ encounters.push(freshEncounter()); tgt = String(encounters.length - 1); }
  const ti = Math.max(0, Math.min(encounters.length - 1, parseInt(tgt, 10) || 0));
  const firstNew = encounters[ti].monsters.length;
  if(monsters.length){ encounters[ti].monsters.push(...monsters); activeIdx = ti; }
  // the box is cleared once something was added; otherwise the text stays so it can be fixed
  input.value = monsters.length ? '' : input.value;

  const totalWarnings = monsters.reduce((sum,m)=>sum+m._warnings.length,0);
  const totalNotes = monsters.reduce((sum,m)=>sum+((m._notes||[]).length),0);
  const parts = [];
  if(monsters.length) parts.push(`Added ${monsters.length} creature${monsters.length===1?'':'s'} to ${escapeHtml(encName(encounters[ti], ti))}: ${monsters.map(m=>escapeHtml(m.name || '?')).join(', ')}.` + (totalWarnings ? ` ${totalWarnings} possible issue${totalWarnings===1?'':'s'} flagged.` : '') + (totalNotes ? ` Check the parser notes${monsters.length===1?'':' on each'}.` : ''));
  if(failed.length) parts.push(`${failed.length} statblock${failed.length===1?'':'s'} couldn't be converted: ${escapeHtml(failed[0].err.message || String(failed[0].err))}`);
  if(!monsters.length && !failed.length) parts.push("Couldn't find a statblock in that text.");
  setStatus('parseStatus', parts.join(' '), failed.length || totalWarnings || !monsters.length ? 'err' : 'ok');
  if(monsters.length){
    refreshPreview();
    // open the first new creature; the status line stays visible on its sheet
    select({ kind: 'mon', e: ti, i: firstNew });
    const st = document.getElementById('parseStatus');
    const note = document.createElement('div'); note.className = 'forged-note ' + st.className; note.innerHTML = st.innerHTML;
    const sheet = document.querySelector('#forgeDynamic .sheet'); if(sheet) sheet.insertBefore(note, sheet.children[1] || null);
  }
  btn.disabled = false;
});
