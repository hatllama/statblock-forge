/* Browser smoke test, without a browser: runs every script index.html ships, in its order, in one vm context with a
   small stand-in page, then drives a few real flows. No dependencies. Called from tests/run.js (`npm test`), or alone:
     node tests/smoke.js
   What it is: the elements index.html declares (id, tag, value, checked), event listeners that can be fired, timers
   that can be drained, localStorage, and a "chameleon" object that absorbs everything else (canvas contexts, SVG nodes,
   query results). What it is not: a layout or rendering engine. HTML written to innerHTML is kept as text and not
   parsed, so clicks on rendered buttons and anything that walks the rendered DOM are not covered. It catches a script
   that throws while loading (forge.js once did, for several commits), a missing global, and a crash in the start-up
   render, the importer, the day export, a War Table fight, an odds run, the settings selects and a workspace reload. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');

/* absorbs any use: callable, constructible, every property is another one; reads as '' / 0 / an empty list */
const chameleon = new Proxy(function () {}, {
  get(t, p) {
    if (p === Symbol.toPrimitive) return () => '';
    if (p === Symbol.iterator) return function* () {};
    if (p === 'then') return undefined;
    if (p === 'length') return 0;
    if (p === 'toString' || p === 'valueOf') return () => '';
    return chameleon;
  },
  set() { return true; }, apply() { return chameleon; }, construct() { return chameleon; }, has() { return true; },
});

function makePage(html, saved) {
  const errors = [];
  const els = new Map();
  const mkEl = (tag, id) => {
    const lst = {}, classes = new Set();
    const el = {
      id: id || '', tagName: String(tag || 'div').toUpperCase(), type: '', value: '', checked: false, disabled: false, hidden: false,
      innerHTML: '', textContent: '', className: '', style: {}, dataset: {}, children: [],
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, on) => { const want = on === undefined ? !classes.has(c) : !!on; if (want) classes.add(c); else classes.delete(c); return want; } },
      addEventListener(type, fn) { (lst[type] = lst[type] || []).push(fn); },
      removeEventListener(type, fn) { lst[type] = (lst[type] || []).filter(f => f !== fn); },
      /* what the test calls: run the listeners and the on<type> handler, as a browser would for an event on this element */
      fire(type, ev) {
        const e = Object.assign({ type, target: proxy, currentTarget: proxy, preventDefault() {}, stopPropagation() {} }, ev || {});
        const out = [];
        if (typeof el['on' + type] === 'function') out.push(el['on' + type](e));
        for (const fn of (lst[type] || []).slice()) out.push(fn(e));
        return Promise.all(out);
      },
      click() { return el.fire('click'); },
      querySelector() { return chameleon; }, querySelectorAll() { return []; }, closest() { return null; }, contains() { return false; },
      getAttribute() { return null; }, setAttribute() {}, removeAttribute() {}, appendChild(c) { return c; }, insertBefore(c) { return c; }, remove() {},
      focus() {}, blur() {}, select() {}, scrollIntoView() {}, getBoundingClientRect() { return { top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600 }; },
    };
    const proxy = new Proxy(el, { get(t, p) { return p in t ? t[p] : (typeof p === 'symbol' ? undefined : chameleon); }, set(t, p, v) { t[p] = v; return true; } });
    return proxy;
  };
  // the elements index.html declares
  const tagRe = /<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g; let m;
  while ((m = tagRe.exec(html))) {
    const id = /\bid="([^"]+)"/.exec(m[2]); if (!id) continue;
    const el = mkEl(m[1], id[1]);
    const type = /\btype="([^"]+)"/.exec(m[2]), val = /\bvalue="([^"]*)"/.exec(m[2]);
    if (type) el.type = type[1];
    if (val) el.value = val[1];
    if (/\bchecked\b/.test(m[2])) el.checked = true;
    if (el.tagName === 'SELECT') {
      const inner = html.slice(m.index, html.indexOf('</select>', m.index));
      const opts = [...inner.matchAll(/<option\b([^>]*)>([^<]*)/g)].map(o => ({ sel: /\bselected\b/.test(o[1]), v: (/\bvalue="([^"]*)"/.exec(o[1]) || [0, o[2].trim()])[1] }));
      const pick = opts.find(o => o.sel) || opts[0];
      if (pick) el.value = pick.v;
    }
    if (el.tagName === 'TEXTAREA') el.value = '';
    els.set(id[1], el);
  }
  const body = mkEl('body'), head = mkEl('head');
  const docLst = {}, winLst = {};
  const document = {
    body, head, documentElement: mkEl('html'), title: '', activeElement: body, cookie: '',
    getElementById(id) {
      if (els.has(id)) return els.get(id);
      // an element some script has rendered: its id is in HTML written to the page
      for (const e of els.values()) if (typeof e.innerHTML === 'string' && e.innerHTML.includes('id="' + id + '"')) { const made = mkEl('div', id); els.set(id, made); return made; }
      return null;
    },
    querySelector(sel) { const one = /^#([\w-]+)$/.exec(sel); return one ? document.getElementById(one[1]) : chameleon; },
    querySelectorAll() { return []; },
    createElement(tag) { return mkEl(tag); }, createElementNS(ns, tag) { return mkEl(tag); }, createTextNode() { return chameleon; },
    addEventListener(type, fn) { (docLst[type] = docLst[type] || []).push(fn); }, removeEventListener() {},
  };
  // timers the test drains by hand, earliest first
  let timers = [], tid = 0, clock = 0;
  const setT = (fn, ms) => { timers.push({ id: ++tid, at: clock + (+ms || 0), fn }); return tid; };
  const clearT = id => { timers = timers.filter(t => t.id !== id); };
  const store = new Map(Object.entries(saved || {}));
  const ctx = {
    document, console: { log() {}, info() {}, debug() {}, warn() {}, error(...a) { errors.push('console.error: ' + a.map(x => (x && x.stack) || String(x)).join(' ').slice(0, 600)); } },
    location: { hash: '', href: 'http://localhost:8080/', search: '', protocol: 'http:', pathname: '/' },
    history: { replaceState() {}, pushState() {} },
    navigator: { userAgent: 'smoke', clipboard: { writeText: async () => {} } },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); } },
    setTimeout: setT, clearTimeout: clearT, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: fn => setT(() => fn(clock), 16), cancelAnimationFrame: clearT,
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    confirm: () => true, alert() {}, prompt: () => null, print() {}, scrollTo() {}, scrollY: 0, innerWidth: 1280, innerHeight: 800,
    fetch: () => Promise.reject(new Error('no network in the smoke test')),
    getComputedStyle: () => chameleon, performance: { now: () => clock },
    URL: { createObjectURL: () => 'blob:smoke', revokeObjectURL() {} }, Blob: function () {}, FileReader: chameleon, Image: chameleon,
    crypto: { randomUUID: () => 'smoke-' + (++tid), getRandomValues: a => a },
    addEventListener(type, fn) { (winLst[type] = winLst[type] || []).push(fn); }, removeEventListener() {},
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  return {
    ctx, errors, els, store,
    el: id => document.getElementById(id),
    run(code, name) { return vm.runInContext(code, ctx, { filename: name || 'smoke', timeout: 60000 }); },
    fireWindow(type) { return Promise.all((winLst[type] || []).map(fn => fn({ type }))); },
    /* let promises settle and run the timers that are due, until nothing is left (animations and chunked odds runs) */
    async settle(maxTimers) {
      for (let n = 0; n < (maxTimers || 20000); n++) {
        await new Promise(r => setImmediate(r));
        if (!timers.length) { await new Promise(r => setImmediate(r)); if (!timers.length) return true; }
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const t = timers.shift(); clock = Math.max(clock, t.at);
        try { t.fn(); } catch (e) { errors.push('a timer threw: ' + ((e && e.stack) || e)); }
      }
      return false;
    },
  };
}

/* load index.html's scripts into a page; returns the page with page.loadErrors */
function loadSite(saved) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script[^>]*\bsrc="([^"?]+)/g)].map(s => s[1]).filter(f => !/^https?:/.test(f));
  const page = makePage(html, saved);
  page.scripts = scripts; page.loadErrors = [];
  for (const f of scripts) {
    try { page.run(fs.readFileSync(path.join(ROOT, f), 'utf8'), f); }
    catch (e) { page.loadErrors.push(f + ' threw while loading: ' + String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); }
  }
  return page;
}

const GLOBALS = ['PARTY_PLAYERS', 'CLASS_BUILDS', 'SRD_MONSTERS', 'MAP_PRESETS','SpellData', 'StatblockParser', 'SheetReader', 'TacEngine', 'WarTable',
  'renderParty', 'renderMonsters', 'renderPartyBar', 'renderAll', 'validateMonster', 'checkRealSchema', 'buildDayObject', 'exportCreature', 'applyWorkspace', 'loadWorkspace', 'showView'];

async function smoke() {
  const out = [];
  const check = (ok, msg) => { out.push({ ok: !!ok, msg }); if (process.env.SMOKE_TRACE) console.log((ok ? '  ok   ' : '  FAIL ') + msg); };
  const errs = (page, from) => page.errors.slice(from || 0).join(' || ').slice(0, 700);

  // 1. every script loads, the globals exist, the start-up render ran
  const page = loadSite();
  check(!page.loadErrors.length, 'every script index.html ships runs to the end in a page' + (page.loadErrors.length ? ': ' + page.loadErrors.join(' || ') : ' (' + page.scripts.length + ' scripts)'));
  const missing = GLOBALS.filter(g => page.run('typeof ' + g) === 'undefined');
  check(!missing.length, 'the globals the app needs exist' + (missing.length ? '; missing: ' + missing.join(', ') : ''));
  if (page.loadErrors.length || missing.length) return out;
  check(page.run('typeof TacEngine.runDay === "function" && typeof WarTable.show === "function" && Object.keys(TacEngine).length') >= 26, 'TacEngine and WarTable are whole');
  await page.settle();     // a browser runs what the scripts left pending (the saved-work load) before DOMContentLoaded
  await page.fireWindow('DOMContentLoaded'); await page.settle();
  const first =page.run('PARTY_PLAYERS[0].name');
  check(page.el('forgeSide').innerHTML.includes(first) && page.el('forgeDynamic').innerHTML.length > 200, 'the Forge drew its sidebar (with ' + first + ') and its main panel');
  check(/Autosave on/.test(page.el('saveStatus').textContent), 'with nothing saved the status reads "Autosave on": ' + page.el('saveStatus').textContent);
  check(!page.errors.length, 'no error logged while starting up' + (page.errors.length ? ': ' + errs(page) : ''));

  // 1b. a first visit starts on the example day: three fights of SRD monsters, ready to run, with the card that says what to press
  const demo = page.run('JSON.stringify([encounters.map(e => [e.name, e.monsters.reduce((n, m) => n + m.count, 0), e.monsters.some(m => m._warnings.length)]), buildDayObject().name, checkRealSchema(buildDayObject()).ok, WarTable.mapPreset(0)])');
  check(demo === JSON.stringify([[['Goblin ambush', 11, false], ['Giants at the ford', 4, false], ['The red dragon', 1, false]], 'Example day', true, 'forest']), 'a first visit shows the example day, with no issues and the goblins in the forest: ' + demo);
  check(/New here\?/.test(page.el('forgeDynamic').innerHTML), 'with the first-visit card above it');
  page.el('helpPanel').hidden = true;     // the stub page does not read the attribute
  await page.el('helpBtn').fire('click');
  check(page.el('helpPanel').hidden === false, 'Help opens');
  await page.el('helpClose').fire('click');
  // the rest of the flows start from one empty encounter
  page.run('encounters = [freshEncounter()]; activeIdx = 0; sel = { kind: "enc", e: 0 }; WarTable.setMapPreset(0, "open"); renderForge()');

  // 2. a statblock goes in through the importer (built-in reader)
  let at = page.errors.length;
  page.el('statblockInput').value = 'https://www.dndbeyond.com/monsters/16907-goblin';
  await page.el('parseBtn').fire('click');
  check(/That's a link/.test(page.el('parseStatus').innerHTML) && page.run('encounters[0].monsters.length') === 0, 'a pasted link gets a message saying to paste the text');
  let refused = page.run('(() => { try { SheetReader.read("hello there"); return ""; } catch (e) { return e.message; } })()');
  check(/doesn't look like a character sheet/.test(refused), 'text that is no character sheet adds nobody: ' + refused);
  const ogre = page.run('SRD_MONSTERS.find(m => m.name === "Ogre").text');
  page.el('statblockInput').value = ogre;
  await page.el('parseBtn').fire('click'); await page.settle();
  check(page.run('encounters[activeIdx].monsters.some(m => m.name === "Ogre")') && /Added 1 creature/.test(page.el('parseStatus').innerHTML), 'pasting the Ogre statblock adds it to the encounter: ' + String(page.el('parseStatus').innerHTML).replace(/<[^>]+>/g, '').slice(0, 90));
  check(page.el('forgeDynamic').innerHTML.includes('Ogre'), 'the new creature\'s sheet is shown');
  page.run('encounters[activeIdx].monsters[0]._unread = [{ sec: "Trait", name: "Odd <Oath>", text: "It gains 5 hit points & a hat.", parts: ["5 hit points"], note: "" }]; undefined');
  check(/<mark>5 hit points<\/mark> &amp; a hat/.test(page.run('warningsHtml(encounters[activeIdx].monsters[0], "0")')) && /Odd &lt;Oath&gt;/.test(page.run('warningsHtml(encounters[activeIdx].monsters[0], "0")')), 'unread rules are listed with the missed words marked');
  check(!/_unread/.test(page.run('JSON.stringify(stripInternal(encounters[activeIdx].monsters[0]))')), 'the unread list is not exported');
  page.run('delete encounters[activeIdx].monsters[0]._unread; undefined');
  const n0 = page.run('encounters[activeIdx].monsters.length');
  page.el('statblockInput').value = ogre.replace(/\nActions\n/, '\nTraits\nGlass Oath. Each time the ogre is hit, a mirror within 10 feet of it gains a +2 bonus to its Armor Class.\nActions\n');
  await page.el('parseBtn').fire('click'); await page.settle();
  check(page.run(`JSON.stringify((encounters[activeIdx].monsters[${n0}] || {})._unread || [])`).includes('Glass Oath'), 'an import lists the rule it made nothing of');
  page.run(`encounters[activeIdx].monsters.splice(${n0}, 1); undefined`);
  await page.el('parseBtn').fire('click');
  check(/Paste a statblock first/.test(page.el('parseStatus').innerHTML), 'an empty box gives a message, not a crash');
  page.el('statblockInput').value = 'this is not a statblock at all';
  await page.el('parseBtn').fire('click'); await page.settle();
  check(/couldn't be converted/.test(page.el('parseStatus').innerHTML) && page.run('encounters[activeIdx].monsters.length') === 1, 'text that is no statblock adds nothing and gives a message: ' + String(page.el('parseStatus').innerHTML).replace(/<[^>]+>/g, '').slice(0, 80));
  check(page.errors.length === at, 'no error logged by the importer' + (page.errors.length > at ? ': ' + errs(page, at) : ''));

  // 3. the day export passes the format check
  at = page.errors.length;
  const exp = page.run('(() => { const d = buildDayObject(); const r = checkRealSchema(d); return { fights: d.encounters.length, players: d.players.length, ok: r.ok, problems: r.errors }; })()');
  check(exp.players > 0 && exp.fights > 0 && exp.ok === true && !exp.problems.length, 'the day export passes checkRealSchema (' + exp.players + ' players, ' + exp.fights + ' encounter): ' + JSON.stringify(exp.problems).slice(0, 200));
  // the creature cap: the + button and a typed count stop at the cap and say so, and a file over it is named by the day check
  const cap = page.run('JSON.stringify((() => { const e = encounters[activeIdx], m = e.monsters[0], was = m.count, cap = sideCap(); const r = {};' +
    'm.count = cap - 1; stepCount(activeIdx, 0, 1); r.atCap = sideTotal(e.monsters); stepCount(activeIdx, 0, 1); r.pastCap = sideTotal(e.monsters); r.note = capNoteText;' +
    'r.low =fitCount(e.monsters, 0, -4).n; m.count = cap + 5; r.bad = checkRealSchema(buildDayObject()).errors.filter(x => /over the limit/.test(x)).length; m.count = was; capNoteText = ""; return r; })())');
  check(/"atCap":60,"pastCap":60/.test(cap) && /At most 60/.test(cap) && /"low":1/.test(cap) && /"bad":1/.test(cap), 'the count button stops at the cap with a note, 1 is the floor, a day over the cap fails the check: ' + cap.slice(0, 220));
  // the party file in parties/ (with the sheet reader's Wild Shape action: a buff whose effect is ext.shape) loads without warnings
  const zk = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'parties/zaki-party-level-5.json'), 'utf8'));
  const zr = page.run('checkRealSchema(' + JSON.stringify(zk) + ')');
  check(zk.players.some(p => p.actions.some(a => a.ext && a.ext.shape)) && zr.ok, 'parties/zaki-party-level-5.json passes checkRealSchema: ' + JSON.stringify(zr.errors).slice(0, 200));

  check(page.run('PARTY_PLAYERS.every(p => p.ext && p.ext.hitDice) && buildDayObject().players.every(p => !(p.ext && p.ext.hitDice))'), 'the built-in party carries Hit Dice, and the day export leaves ext.hitDice out (the save-file format is unchanged)');
  check(page.run('PARTY_PLAYERS.every(p => Object.keys(p.ext.scores || {}).length === 6) && !/"scores"/.test(JSON.stringify(buildDayObject()))'), 'the built-in party carries its six ability scores, and the day export leaves them out');

  // 4. the Forge's Smartness select writes ext.aiTier, and "auto" clears it
  const key = page.run('String(encounters[activeIdx].monsters.findIndex(m => m.name === "Ogre"))');
  const pick = v => page.el('forgeDynamic').fire('change', { target: { tagName: 'SELECT', type: 'select-one', value: v, checked: false, dataset: { ext: 'aiTier', owner: key } } });
  await pick('boss');
  const tier1 = page.run('(encounters[activeIdx].monsters[' + key + '].ext || {}).aiTier');
  await pick('auto');
  const tier2 = page.run('(encounters[activeIdx].monsters[' + key + '].ext || {}).aiTier');
  check(tier1 === 'boss' && tier2 === undefined, 'the Smartness select sets ext.aiTier and "auto" clears it (' + tier1 + ', ' + tier2 + ')');

  // 5. the War Table opens, plays one fight, runs the odds; its selects reach the sim options
  page.run('showView("war")'); await page.settle();
  check(page.el('viewWar').style.display === '' && page.el('viewForge').style.display === 'none', 'the War Table view opens');
  const set = (id, v) => { const e = page.el(id); e.value = v; return e.fire('change', { target: e }); };
  const buffOpts = () => page.run('[WarTable.simOpts(0).prefightBuffs, WarTable.simOpts(0).mageArmor].join()');
  check(buffOpts() === 'true,true', 'pre-fight buffs and Mage Armor both start on: ' + buffOpts());
  page.el('wt-magearmor').checked = false; await page.el('wt-magearmor').onchange({ target: page.el('wt-magearmor') });
  check(buffOpts() === 'true,false', 'the Mage Armor box turns off Mage Armor alone: ' + buffOpts());
  page.el('wt-magearmor').checked = true; await page.el('wt-magearmor').onchange({ target: page.el('wt-magearmor') });
  await set('wt-rulesCounter', '2014');
  const so = page.run('JSON.parse(JSON.stringify(WarTable.simOpts(0)))');
  check(so.rules && so.rules.counterspell === '2014' && so.ai === undefined && so.partyAI === undefined && !page.el('wt-aiFoes') && !page.el('wt-aiParty') && !page.el('wt-partyAI'), 'the Counterspell select reaches the sim options, and no select picks the AI any more: ' + JSON.stringify({ rules: so.rules, ai: so.ai }));
  await set('wt-rulesCounter', '2024');
  check(page.run('WarTable.simOpts(0).rules.counterspell') === '2024', 'and back to 2024');
  check(page.run('WarTable.simOpts(0).rules.rest') === 'hitdice' && page.el('wt-rulesRest').value === 'hitdice', 'the short rest rule starts as Hit Dice (a workspace saved before it existed has no setting and reads the same)');
  await set('wt-rulesRest', 'full');
  check(page.run('WarTable.simOpts(0).rules.rest') === 'full', 'the Short rest select reaches the sim options (full)');
  await set('wt-rulesRest', 'hitdice');
  check(page.run('WarTable.simOpts(0).rules.rest') === 'hitdice', 'and back to Hit Dice');
  check(page.run('WarTable.simOpts(0).rules.planeShift') === '2024' && page.el('wt-rulesPlaneShift').value === '2024', 'the Plane Shift rule starts as 2024 (no hostile use)');
  await set('wt-rulesPlaneShift', '2014');
  check(page.run('WarTable.simOpts(0).rules.planeShift') === '2014', 'the Plane Shift select reaches the sim options (2014)');
  await set('wt-rulesPlaneShift', '2024');
  check(page.run('WarTable.simOpts(0).rules.planeShift') === '2024', 'and back to 2024');
  check(page.run('WarTable.simOpts(0).rules.wildShape') === '2024' && page.el('wt-rulesWildShape').value === '2024', 'the Wild Shape rule starts as 2024 (temporary HP)');
  await set('wt-rulesWildShape', '2014');
  check(page.run('WarTable.simOpts(0).rules.wildShape') === '2014', 'the Wild Shape select reaches the sim options (2014)');
  await set('wt-rulesWildShape', '2024');
  // handlers that wait on timers (animation, chunked odds) are started, then the timers are drained
  const go = async (el, type, max) => { let ended = false; el.fire(type || 'click').then(() => { ended = true; }, e => { ended = true; page.errors.push('a handler threw: ' + ((e && e.stack) || e)); }); await page.settle(max); await page.settle(max); return ended; };
  await go(page.el('wt-btnOne'));
  const log = String(page.el('wt-log').innerHTML);
  check(log.length > 500 && /Ogre/.test(log), 'one fight plays: the replay log has ' + (log.match(/class="l/g) || []).length + ' lines');
  check(await go(page.el('wt-btnPlay'), 'click', 400000) && page.el('wt-btnPlay').textContent === '▶', 'the replay animates to its end');
  // the log's model (js/fight-log.js) reads the engine's sentences: if one changes, its pattern there has to
  const fl = JSON.parse(page.run(`(function(){
    const day = { players: PARTY_PLAYERS, encounters }, seen = { attacks: 0, saves: 0, unread: [], hp: 0, turns: 0, late: 0, hidden: false };
    for(let seed = 1; seed <= 12; seed++){
      const r = TacEngine.runDay(day, { seed, record: true })[0], units = {}; r.units.forEach(u=>units[u.uid] = u);
      const frames = FightLog.framesOf(r.events);
      FightLog.build(r.events, frames, units).forEach(R=>R.turns.forEach(T=>{ if(T.team) seen.turns++; T.rows.forEach(x=>{
        if(x.kind !== 'attack' && x.kind !== 'save') return;
        if(x.kind === 'attack') seen.attacks++; else seen.saves++;
        if(!x.result && / (vs AC|DC) \\d/.test(x.full)) seen.unread.push(x.full);
        if(x.hp) seen.hp++;
      }); }));
      r.events.forEach(e=>{ if(e.late){ seen.late++; if(JSON.stringify(e).indexOf('"late"') >= 0) seen.hidden = true; } });
    }
    const c = FightLog.entry([{ kind: 'react', text: "Mage casts Counterspell: Wizard's Fireball (L3) fizzles (Con save 4 vs DC 13, slot kept)", state: {} }], [{}], {}, 0, null);
    seen.counter = [c.key, c.what];
    return JSON.stringify(seen);
  })()`));
  check(fl.turns > 20 && fl.attacks > 20 && fl.hp > 10 && !fl.unread.length, `the fight log reads ${fl.attacks} attacks and ${fl.saves} saves over ${fl.turns} turns (unread: ${fl.unread.slice(0, 2).join(' | ')})`);
  check(fl.counter[0] === 'counter' && fl.counter[1] === 'counters Wizard casting Fireball (L3)', 'a countered spell is picked out as a new cast being countered: ' + fl.counter[1]);
  check(!fl.hidden, `a state change moved past its line stays out of the recorded log (${fl.late} of them)`);
  await go(page.el('wt-btnSetup'));
  await set('wt-runs', '100');
  check(await go(page.el('wt-btnRun')) && /\d%/.test(String(page.el('wt-odds').innerHTML)), 'an odds run finishes and shows a percentage: ' + String(page.el('wt-runStatus').textContent).slice(0, 60));
  // the whole-day result (cleared, a fight lost, a PC dead, HP at the end, a chip per fight) is shown above the fight's tiles
  check(/id="wt-dayStrip"/.test(String(page.el('wt-odds').innerHTML)) && /clears the day/.test(String(page.el('wt-odds').innerHTML)) && /Win rate per fight/.test(String(page.el('wt-odds').innerHTML)), 'the odds show the whole-day strip');
  // js/odds-runner.js (no Worker in this page: the sliced fallback): same runs as a plain loop, Cancel stops it, the button is back afterwards
  const orunP = page.run(`(async () => {
    const day = { name: 'q', players: PARTY_PLAYERS.map(exportCreatureForSim), encounters: [{ monsters: encounters[0].monsters.map(exportCreatureForSim) }] };
    const opts = Object.assign({}, WarTable.simOpts(0), { only: 0 }), seeds = [11, 22, 33];
    let prog = 0; const j = OddsRunner.start({ day, opts, seeds, onProgress: n => { prog = n; } });
    const got = await j.done;
    const same = got.length === 3 && got.every((r, i) => r.seed === seeds[i] && JSON.stringify(r.res) === JSON.stringify(TacEngine.runDay(day, Object.assign({}, opts, { seed: seeds[i] }))));
    const k = OddsRunner.start({ day, opts, seeds: Array.from({ length: 50 }, (_, i) => i + 1) });
    k.cancel();
    return JSON.stringify({ same, prog, cancelled: (await k.done) === null });
  })()`);
  await page.settle(); await page.settle();     // the page's timers are the test's to run
  const orun = await orunP, ob = JSON.parse(orun);
  check(ob.same && ob.prog === 3 && ob.cancelled, 'OddsRunner (sliced fallback) plays the same runs as a plain loop, reports progress and Cancel resolves null: ' + orun);
  check(page.el('wt-btnCancel').hidden === true && !page.el('wt-btnRun').disabled, 'after a run the Cancel button is hidden and Run is back');
  // seeded odds (docs/ai-v2.md "Seeded odds runs"): the same encounter gives the same numbers, a new seed other dice
  const odds1 = String(page.el('wt-odds').innerHTML);
  await go(page.el('wt-btnRun'));
  const odds2 = String(page.el('wt-odds').innerHTML);
  check(odds1 === odds2 && /from seed 1:/.test(odds1) && /\(seed 1\)/.test(page.el('wt-runStatus').textContent), 'running the odds twice on the same encounter gives the same numbers, with the seed shown');
  await set('wt-seed', '999');
  check(page.run('WarTable.seed().seed') === 999 && !/\d%/.test(String(page.el('wt-odds').innerHTML)), 'changing the seed drops the old odds');
  await go(page.el('wt-btnRun'));
  check(/from seed 999:/.test(String(page.el('wt-odds').innerHTML)), 'and the next run uses the new seed');
  await set('wt-seed', 'abc');
  check(page.run('WarTable.seed().seed') === 1 && page.el('wt-seed').value === '1', 'a seed that is not a whole number from 1 reads as 1');
  const box = page.el('wt-randomSeed'); box.checked = true; await box.fire('change', { target: box });
  await go(page.el('wt-btnRun'));
  const rnd = page.run('WarTable.seed()');
  check(rnd.random === true && rnd.seed > 1 && String(page.el('wt-odds').innerHTML).includes('from seed ' + rnd.seed + ':') && page.el('wt-seed').value === String(rnd.seed), '"new each run" picks a seed, writes it in the box and shows it');
  box.checked = false; await box.fire('change', { target: box });
  await set('wt-seed', '1');
  await go(page.el('wt-btnRun'));
  check(String(page.el('wt-odds').innerHTML) === odds1, 'back on seed 1 the first numbers return');
  // the Forge's quick odds use the same seed
  const quick = () => page.run('(async () => { await runQuickOdds(activeIdx); const o = oddsFor(activeIdx); return JSON.stringify([o.seed, o.E]); })()');
  const run2 = async () => { let out; const p = quick(); p.then(v => { out = v; }, e => page.errors.push('quick odds threw: ' + e)); await page.settle(); await p.catch(() => {}); return out; };
  const q1 = await run2(), q2 = await run2();
  check(q1 && q1 === q2 && JSON.parse(q1)[0] === 1, 'quick odds in the Forge repeat on the same seed');
  // "Carry the day": off it plays this fight alone, on it plays the earlier fights first and starts this one with what they cost
  const quickAt = async (i, carry) => { page.run(`quickCarry = ${carry}`); let out; const p = page.run(`(async () => { await runQuickOdds(${i}); const o = oddsFor(${i}); return JSON.stringify({ carry: o.carry, reached: o.reached, hp: o.E && o.E.hpMedian, fought: o.E && o.E.fought }); })()`); p.then(v => { out = v; }, e => page.errors.push('quick odds threw: ' + e)); await page.settle(); await p.catch(() => {}); return out && JSON.parse(out); };
  const keepIdx = page.run('activeIdx'), had = page.run('encounters.length');
  if(had < 2) page.run('encounters.push(JSON.parse(JSON.stringify(encounters[0])))');      // a second fight to carry into
  const lastEnc = page.run('encounters.length - 1');
  {
    const fresh = await quickAt(lastEnc, false), carried = await quickAt(lastEnc, true);
    check(fresh && !fresh.carry && carried && carried.carry === true && carried.reached > 0 && carried.fought > 0, 'quick odds with "Carry the day" play the earlier fights, and say so');
    check(page.run(`oddsSig(${lastEnc})`) !== (page.run(`quickCarry = false; oddsSig(${lastEnc})`)), 'the carry switch changes the odds signature (stale numbers are flagged)');
  }
  if(had < 2) page.run('encounters.pop()');
  page.run(`quickCarry = false; activeIdx = ${keepIdx}`);
  check(page.errors.length === at, 'no error logged on the War Table' + (page.errors.length > at ? ': ' + errs(page, at) : ''));

  // 5b. preset maps: the War Table's picker and the encounter page's both put the terrain on this encounter, and a painted map is replaced only after a yes
  at = page.errors.length;
  const mapOf = () => page.run('(() => { const o = WarTable.simOpts(activeIdx).layouts[activeIdx] || {}; return [WarTable.mapPreset(activeIdx), Object.keys((o.terrain || {}).cells || {}).length]; })()').join(' ');
  await go(page.el('wt-btnSetup'));
  const m0 = mapOf();
  await set('wt-preset', 'pillars'); const m1 = mapOf();
  await go(page.el('wt-btnRun'));
  const onPillars = /\d%/.test(String(page.el('wt-odds').innerHTML));
  await set('wt-preset', 'open'); const m2 = mapOf();
  await page.el('forgeDynamic').fire('change', { target: { tagName: 'SELECT', type: 'select-one', value: 'chasm', dataset: { encMap: String(page.run('activeIdx')) } } });
  const m3 = mapOf();
  check(m0 === 'open 0' && /^pillars \d{2}$/.test(m1) && onPillars && m2 === 'open 0' && /^chasm \d{2,}$/.test(m3), 'a preset map goes onto the encounter from either picker, and the odds run on it: ' + [m0, m1, m2, m3].join(' / '));
  // map features (docs/ai-v2.md "Map features"): a map made for the dark sets the encounter's light; Auto-place writes everyone's square
  const light0 = page.run('encounters[activeIdx].light || ""');
  await set('wt-preset', 'crypt');
  const lit = page.run('encounters[activeIdx].light || ""'), lamps = page.run('(() => { const c = (WarTable.simOpts(activeIdx).layouts[activeIdx].terrain || {}).cells || {}; return Object.keys(c).filter(k => c[k].lamp).length; })()');
  await go(page.el('wt-btnAuto'));
  const placed = page.run('(() => { const L = WarTable.simOpts(activeIdx).layouts[activeIdx]; return Object.keys(L.positions || {}).length; })()');
  const everyone = page.run('encounters[activeIdx].monsters.reduce((n, m) => n + (m.count || 1), 0) + PARTY_PLAYERS.length');
  check(light0 === '' && lit === 'dark' && lamps >= 4 && placed > 0 && placed <= everyone, `the Torchlit crypt sets the light to Dark (${light0 || 'bright'} → ${lit}) with its ${lamps} torches, and Auto-place gives ${placed} of ${everyone} creatures a square`);
  page.run('delete encounters[activeIdx].light');
  await set('wt-preset', 'chasm');
  const encPage = String(page.run('encounterHtml(activeIdx)'));
  check(/data-enc-map=/.test(encPage) && /<option value="chasm" selected>/.test(encPage), 'the encounter page shows which map the fight is on');
  check(!/layouts|terrain/.test(page.run('JSON.stringify(buildDayObject())')), 'the day file format is unchanged: no map in it');
  page.run('globalThis.__asked = 0; globalThis.confirm = () => { __asked++; return false; };');
  page.run('(() => { const i = activeIdx; WarTable.setMapPreset(i, "open"); const l = WarTable.simOpts(i).layouts[i]; l.terrain = { cells: { "1,1": { t: "wall" } } }; })()');
  const kept = page.run('[WarTable.setMapPreset(activeIdx, "forest"), WarTable.mapPreset(activeIdx), __asked]');
  page.run('globalThis.confirm = () => true;');
  const swapped = page.run('[WarTable.setMapPreset(activeIdx, "open"), WarTable.mapPreset(activeIdx)]');
  check(kept[0] === false && kept[1] === '' && kept[2] === 1 && swapped[0] === true && swapped[1] === 'open', 'a painted map is kept on "no" and replaced on "yes": ' + JSON.stringify([kept, swapped]));
  check(page.errors.length === at, 'no error logged by the preset maps' + (page.errors.length > at ? ': ' + errs(page, at) : ''));

  // 6. an empty encounter: a message, not a crash
  at = page.errors.length;
  page.run('showView("forge"); encounters.push(freshEncounter()); activeIdx = encounters.length - 1; select({ kind: "enc", e: activeIdx }); showView("war"); WarTable.openEncounter(activeIdx);');
  await page.settle();
  await go(page.el('wt-btnOne'));
  await go(page.el('wt-btnRun'));
  check(page.errors.length === at, 'an encounter with no monsters does not crash a fight or an odds run' + (page.errors.length > at ? ': ' + errs(page, at) : ''));

  // 6b. loading a day file: not JSON, JSON of the wrong shape, and a real day (tests/fixtures/hard-day.json)
  at = page.errors.length;
  page.run('showView("forge")');
  const snap = JSON.parse(page.run('snapshot()'));      // the session's work, for step 7 (hard-day.json has no party)
  const loadDay = async (name, text) => { await page.el('loadDayInput').fire('change', { target: { value: '', files: [{ name, text: async () => text }] } }); await page.settle(); return String(page.el('loadStatus').innerHTML).replace(/<[^>]+>/g, ' '); };
  const shape = () => page.run('JSON.stringify([encounters.length, encounters.map(e => e.monsters.length), PARTY_PLAYERS.length])');
  const before = shape();
  const s1 = await loadDay('broken.json', '{"players": [');
  const s2 = await loadDay('other.json', '{"hello": "world"}');
  const untouched = shape() === before;
  const s3 = await loadDay('hard-day.json', fs.readFileSync(path.join(__dirname, 'fixtures', 'hard-day.json'), 'utf8'));
  check(/isn't valid JSON/.test(s1) && /doesn't look like a day save file/.test(s2) && untouched, 'a day file that is not JSON, or not a day, gives a message and changes nothing: ' + s1.slice(0, 40) + ' / ' + s2.slice(0, 50));
  check(/Loaded "hard-day.json"/.test(s3) && page.run('encounters.length') === 4 && page.errors.length === at, 'a real day file loads (hard-day.json, 4 encounters): ' + s3.slice(0, 70) + (page.errors.length > at ? ' || ' + errs(page, at) : ''));

  // 7. saved work comes back: this session's, and one saved by an older version (party version 9, no selection, bare encounters)
  const old =JSON.parse(JSON.stringify(snap));
  old.partyVersion = 9; delete old.sel; delete old.activeIdx; old.dayName = 'An old day';
  old.players.forEach(p => (p.actions || []).forEach(a => { if (a.ext && a.ext.react) delete a.ext.react; }));
  old.encounters = old.encounters.filter(e => e.monsters.length).map(e => ({ monsters: e.monsters }));
  for (const [label, ws] of [['this version', snap], ['an older version', old]]) {
    const again = loadSite({ 'forge-workspace-v1': JSON.stringify(ws) });
    await again.fireWindow('DOMContentLoaded'); await again.settle();
    const got = again.run('({ mons: encounters.reduce((n, e) => n + e.monsters.length, 0), players: PARTY_PLAYERS.length, day: document.getElementById("dayNameInput").value })');
    const status = String(again.el('saveStatus').textContent);
    check(!again.loadErrors.length && !again.errors.length && /Restored|✓ Saved/.test(status) && got.players === ws.players.length && got.mons === ws.encounters.reduce((n, e) => n + e.monsters.length, 0) && got.day === ws.dayName,
      'a workspace saved by ' + label + ' is restored (' + got.players + ' players, ' + got.mons + ' monsters): ' + status.slice(0, 70) + (again.errors.length ? ' || ' + errs(again) : ''));
  }
  // saved text that is not a workspace: a message, the page still works
  const broken = loadSite({ 'forge-workspace-v1': '{"v":1,"players":[{"name":"half a creature"' });
  await broken.fireWindow('DOMContentLoaded'); await broken.settle();
  const bad = '{"v":1,"players":[{"name":"half a creature"';
  check(!broken.loadErrors.length && /Couldn't read saved work/.test(String(broken.el('saveStatus').textContent)) && broken.el('forgeSide').innerHTML.length > 100, 'saved work that cannot be read gives a message and the default workspace');
  check(broken.store.get('forge-workspace-v1-unreadable') === bad, 'and the unreadable text is put aside before autosave can write over it');
  // a saved encounter with a hole in its monster list still loads (the hole is dropped)
  const holed = JSON.parse(JSON.stringify(snap)); holed.encounters[0].monsters.push(null);
  const patched = loadSite({ 'forge-workspace-v1': JSON.stringify(holed) });
  await patched.fireWindow('DOMContentLoaded'); await patched.settle();
  check(!patched.errors.length && /Restored|✓ Saved/.test(String(patched.el('saveStatus').textContent)) && patched.run('encounters[0].monsters.length') === snap.encounters[0].monsters.length, 'a saved encounter with an empty slot in its monster list still loads');
  // a workspace and War Table state saved while the old AI choices existed (Party AI / Enemy AI / The party plays, "Fights like" per creature,
  // the old Smartness values) load silently, the dead settings are dropped, and a fight plays with the one AI
  const legacy = JSON.parse(JSON.stringify(snap));
  for (const e of legacy.encounters) for (const m of e.monsters) { m.ext = Object.assign({}, m.ext, { ai: 'regular', aiTier: 'genius' }); }
  legacy.players.forEach((p, i) => { p.ext = Object.assign({}, p.ext, { ai: i % 2 ? 'regular' : 'beast' }); });
  const wtOld = JSON.stringify({ settings: { surprise: '2024', escape: 'smart', runs: 100, map: '24x16', partyAI: 'regular', aiParty: 'v1', aiFoes: 'v1', knowParty: 'blind', knowFoes: 'open', morale: 'off', settingsVer: 2 }, layouts: {}, enc: 0 });
  const leg = loadSite({ 'forge-workspace-v1': JSON.stringify(legacy), 'war-table-v1': wtOld });
  await leg.fireWindow('DOMContentLoaded'); await leg.settle();
  leg.run('showView("war")'); await leg.settle();
  const lso = leg.run('JSON.parse(JSON.stringify(WarTable.simOpts(0)))');
  await leg.el('wt-btnOne').fire('click', {}); await leg.settle();
  check(!leg.loadErrors.length && !leg.errors.length && lso.ai === undefined && lso.partyAI === undefined && lso.know.party === 'blind', 'a workspace and War Table state saved with the old AI settings load, ignore them, keep the knowledge setting, and play a fight: ' + JSON.stringify([leg.loadErrors, lso.ai, lso.partyAI, lso.know]) + (leg.errors.length ? ' || ' + errs(leg) : ''));
  // a saved Smartness of "genius" (the tier is gone) reads as cunning in the Forge's select, which no longer offers Genius
  const sheet = String(leg.run('sheetHtml("0", [].concat(...encounters.map(e => e.monsters)).find(m => m.ext && m.ext.aiTier === "genius"))'));
  check(/<option value="cunning" selected>/.test(sheet) && !/genius/i.test(sheet.replace(/title="[^"]*"/g, '')) && !/Fights like/.test(sheet), 'the Smartness select shows a saved "genius" as Cunning, has no Genius option, and the Fights like select is gone');

  // 7b. combat style (docs/ai-v2.md "Combat style"): the panel writes ext.aiProfile, old saves keep theirs, a rebuilt party member keeps it
  const st = loadSite({ 'forge-workspace-v1': JSON.stringify(snap) });
  await st.fireWindow('DOMContentLoaded'); await st.settle();
  const mk = st.run('String(encounters[0].monsters.findIndex(m => m))'), mpath = 'encounters[0].monsters[' + mk + ']';
  st.run('activeIdx = 0');
  const styleSet = (ai, v, owner) => st.el('forgeDynamic').fire(ai === 'base' || ai === 'finishDowned' ? 'change' : 'input', { target: { tagName: ai === 'base' || ai === 'finishDowned' ? 'SELECT' : 'INPUT', type: ai === 'base' || ai === 'finishDowned' ? 'select-one' : 'range', value: v, checked: false, dataset: { ai, owner } } });
  const saved = () => st.run('JSON.stringify((' + mpath + '.ext || {}).aiProfile || null)');
  const seen = [];
  await styleSet('base', 'cautious', mk); seen.push(saved());
  await styleSet('risk', '2', mk); await styleSet('finishDowned', 'always', mk); seen.push(saved());
  await styleSet('risk', '0', mk); await styleSet('finishDowned', 'second-down', mk); seen.push(saved());
  await styleSet('base', 'balanced', mk); seen.push(saved());
  check(seen.join(' ') === '"cautious" {"base":"cautious","sliders":{"risk":2},"finishDowned":"always"} "cautious" null',
    'the Combat style panel writes the shortest ext.aiProfile and clears it at the default: ' + seen.join(' '));
  await styleSet('focus', '-2', 'p0');
  check(st.run('JSON.stringify(PARTY_PLAYERS[0].ext.aiProfile)') === '{"sliders":{"focus":-2}}', 'a party member\'s slider is stored');
  const pcSheet = String(st.run('sheetHtml("p0", PARTY_PLAYERS[0])')), monSheet = String(st.run('sheetHtml("' + mk + '", ' + mpath + ')'));
  check(/Combat style/.test(pcSheet) && (pcSheet.match(/type="range"/g) || []).length === 4 && /value="-2"[^>]*data-ai="focus"/.test(pcSheet) && !/data-ai="finishDowned"/.test(pcSheet) && /data-ai="finishDowned"/.test(monSheet), 'the sheet shows the preset and four sliders; only a monster has the downed-party choice');
  const names = st.run('JSON.stringify(STYLE_PRESETS.map(p => p[0]).sort())'), engineNames = st.run('JSON.stringify(Object.keys(TacEngine.AI_PROFILES).sort())');
  check(names === engineNames && st.run('JSON.stringify(STYLE_SLIDERS.map(s => s[0]))') === st.run('JSON.stringify(Object.keys(TacEngine.AI_SLIDERS))'), 'the panel offers exactly the engine\'s presets and sliders');
  check(st.run('buildDayObject().players[0].ext.aiProfile.sliders.focus') === -2 && st.run('checkRealSchema(buildDayObject()).ok'), 'the day file carries the style and passes checkRealSchema');
  // an older workspace: preset names, hand-written overrides, sliders out of range, and a built-in member about to be rebuilt
  const styled = JSON.parse(JSON.stringify(snap));
  styled.partyVersion = 14;
  const pal = styled.players.find(p => p.id === 'c5-paladin') || styled.players[0];
  pal.ext = Object.assign({}, pal.ext, { aiProfile: 'protector' });
  const other = styled.players.find(p => p !== pal);
  other.ext = Object.assign({}, other.ext, { aiProfile: { base: 'cautious', burn: { bias: 0 }, sliders: { risk: 7, focus: 0 } } });
  styled.encounters[0].monsters[0].ext = Object.assign({}, styled.encounters[0].monsters[0].ext, { aiProfile: 'berserker', aiTier: 'cunning' });
  const sm = loadSite({ 'forge-workspace-v1': JSON.stringify(styled), 'war-table-v1': JSON.stringify({ settings: { runs: 100, settingsVer: 2 }, layouts: {}, enc: 0 }) });
  await sm.fireWindow('DOMContentLoaded'); await sm.settle();
  const got = sm.run('JSON.stringify([PARTY_PLAYERS.find(p => p.id === ' + JSON.stringify(pal.id) + ').ext.aiProfile, PARTY_PLAYERS.find(p => p.id === ' + JSON.stringify(other.id) + ').ext.aiProfile, encounters[0].monsters[0].ext.aiProfile])');
  check(!sm.errors.length && got === JSON.stringify(['protector', { base: 'cautious', burn: { bias: 0 }, sliders: { risk: 2 } }, 'berserker']), 'an older workspace keeps its combat styles (a rebuilt party member too) and tidies a slider out of range: ' + got);
  const wts = sm.run('JSON.stringify(WarTable.seed())');
  check(wts === '{"seed":1,"random":false}', 'a War Table state saved before seeds reads seed 1, fixed: ' + wts);
  // a saved state without a Wild Shape choice plays 2024; a stored choice of 2014 is kept
  check(sm.run('WarTable.simOpts(0).rules.wildShape') === '2024', 'a War Table state saved without a Wild Shape rule reads 2024');
  const ws14 = loadSite({ 'war-table-v1': JSON.stringify({ settings: { settingsVer: 2, rulesWildShape: '2014' }, layouts: {}, enc: 0 }) });
  await ws14.fireWindow('DOMContentLoaded'); await ws14.settle();
  check(ws14.run('WarTable.simOpts(0).rules.wildShape') === '2014', 'a stored 2014 Wild Shape choice is kept');

  // 7c. a release that rebuilds a built-in member keeps the user's edits (js/party-update.js). tests/fixtures/party-v25.js is data/party.js as
  // PARTY_VERSION 25 shipped it; version 26 rebuilt the Cleric
  const v25ctx = {}; vm.createContext(v25ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'fixtures', 'party-v25.js'), 'utf8') + ';globalThis.PP = JSON.stringify(PARTY_PLAYERS);', v25ctx);
  const v25 = () => JSON.parse(v25ctx.PP), cl = list => list.find(p => p.id === 'c5-cleric'), strikeOf = c => c.actions.find(a => /^Spiritual Weapon/.test(a.name));
  const restore = async (players, extra) => {
    const ws = Object.assign({}, snap, { partyVersion: 25, players }, extra);
    delete ws.partyBase; if (extra && extra.partyBase) ws.partyBase = extra.partyBase;
    const pg = loadSite({ 'forge-workspace-v1': JSON.stringify(ws) });
    await pg.fireWindow('DOMContentLoaded'); await pg.settle();
    return { pg, cleric: cl(JSON.parse(pg.run('JSON.stringify(PARTY_PLAYERS)'))), said: String(pg.el('saveStatus').textContent), saved: () => JSON.parse(pg.run('snapshot()')) };
  };
  check(!strikeOf(cl(v25())).ext.melee, 'the version 25 Cleric is the old build');
  let r = await restore(v25());
  check(!r.pg.errors.length && strikeOf(r.cleric).ext.melee === true && /updated Cleric(, Fighter)?(, Paladin, Rogue)?(, Wizard)? to the latest/.test(r.said) && !/kept/.test(r.said) && JSON.stringify(r.saved().partyBase) === '{}',
    'an untouched built-in member from an old save takes the new build: ' + r.said);
  check(JSON.parse(r.pg.run('JSON.stringify(PARTY_PLAYERS)')).every(p => Object.keys(p.ext.scores || {}).length === 6), 'and every built-in member of an old save gets its ability scores');
  const styledOld = v25();cl(styledOld).ext.aiProfile = 'cautious';
  r = await restore(styledOld);
  check(strikeOf(r.cleric).ext.melee === true && r.cleric.ext.aiProfile === 'cautious', 'a combat style alone is no edit: rebuilt, and the style stays');
  const edited = v25(); cl(edited).AC = 21; cl(edited).actions.push({ id: 'mine1', name: 'Holy Water', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with least HP' });
  r = await restore(edited);
  check(r.cleric.AC === 21 && r.cleric.actions.some(a => a.name === 'Holy Water') && !strikeOf(r.cleric).ext.melee && /kept your edited Cleric as it was/.test(r.said),
    'an edited member from an old save (no record of what it started from) is kept exactly, and the status line says the build was not applied: ' + r.said);
  const rec = r.saved().partyBase['c5-cleric'];
  check(!!rec && rec.AC === 18 && Object.keys(r.saved().partyBase).length === 1, 'the next save records what the edited member is measured against');
  // a save that recorded its base: the version bump merges, field by field
  const mine = v25(), m = cl(mine);
  m.AC = 21; m.hp = 45; m.name = 'Sister Mira';
  m.actions.find(a => a.name === 'Mace').dpr = '1d6 + 3';
  m.actions.push({ id: 'mine1', name: 'Holy Water', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with least HP' });
  m.ext.spellbook.spells = m.ext.spellbook.spells.filter(s => s.name.toLowerCase() !== 'bless');
  r = await restore(mine, { partyBase: { 'c5-cleric': cl(v25()) } });
  const got7c = r.cleric, spells7c = got7c.ext.spellbook.spells.map(s => s.name.toLowerCase());
  check(!r.pg.errors.length && got7c.AC === 21 && got7c.hp === 45 && got7c.name === 'Sister Mira' && got7c.actions.find(a => a.name === 'Mace').dpr === '1d6 + 3' && got7c.actions.some(a => a.name === 'Holy Water') && !spells7c.includes('bless') && spells7c.includes('spirit guardians'),
    'after a version bump the edits stay (AC, HP, name, a changed attack, an added one, a removed spell)');
  check(strikeOf(got7c).ext.melee === true && /updated Sister Mira and kept your edits/.test(r.said), 'and the rest takes the new build: ' + r.said);
  const again7c = await restore(r.saved().players, { partyVersion: 26, partyBase: r.saved().partyBase });
  check(JSON.stringify(again7c.cleric) === JSON.stringify(got7c), 'a reload after the update changes nothing');
  // the merge itself: both sides changed one thing, and an action the new version dropped
  const merge = (b, mn, f) => JSON.parse(st.run('(() => { const clash = []; const out = partyMerge(' + [b, mn, f].map(x => JSON.stringify(x)).join(', ') + ', "", clash); return JSON.stringify({ out, clash }); })()'));
  const stock = { AC: 10, hp: 20, actions: [{ id: 'a1', name: 'Bite', dpr: '1d6' }, { id: 'a2', name: 'Claw', dpr: '1d4' }, { id: 'a3', name: 'Tail', dpr: '1d8' }] };
  const usr = { AC: 12, hp: 20, actions: [{ id: 'a1', name: 'Big Bite', dpr: '1d6' }, { id: 'a2', name: 'Claw', dpr: '1d4' }, { id: 'a3', name: 'Tail', dpr: '2d8' }] };
  const next = { AC: 14, hp: 30, actions: [{ id: 'a1', name: 'Sting', dpr: '1d10' }, { id: 'a2', name: 'Bite', dpr: '1d12' }] };
  const mg = merge(stock, usr, next);
  check(mg.out.AC === 12 && mg.out.hp === 30 && mg.clash.includes('AC') && mg.out.actions.map(a => a.name).join() === 'Sting,Big Bite,Tail' && mg.out.actions[1].dpr === '1d12' &&
    new Set(mg.out.actions.map(a => a.id)).size === 3 && mg.clash.some(c => /^Tail/.test(c)),
    'partyMerge: the user\'s value wins a clash and is named, a renumbered stock action is matched by name, an edited action the update dropped is kept: ' + JSON.stringify(mg));

  // 8. custom mechanics (docs/custom-mechanics.md): Fiorenzo through the importer, his sheet's panel, the panel's checks, the export, a reload, a fight
  at = page.errors.length;
  page.run('showView("forge")');
  page.el('statblockInput').value = fs.readFileSync(path.join(__dirname, 'statblocks', 'fiorenzo.txt'), 'utf8');
  await page.el('parseBtn').fire('click'); await page.settle();
  const fk = page.run('String(encounters[activeIdx].monsters.findIndex(m => /Fiorenzo/.test(m.name)))');
  const fpath = 'encounters[activeIdx].monsters[' + fk + ']';
  check(+fk >= 0 && page.run(fpath + '.ext.traits.length') === 7 && page.run('validateMonster(' + fpath + ').length') === 0, 'Fiorenzo imports with 7 traits and no warnings: ' + page.run('JSON.stringify(validateMonster(' + fpath + '))'));
  const fsheet = String(page.run('sheetHtml("' + fk + '", ' + fpath + ')'));
  check(/Custom mechanics \(advanced\)/.test(fsheet) && /data-cm-apply/.test(fsheet) && /Sniper&#39;s Eye — when onHit/.test(fsheet) && /the AI plans for it/.test(fsheet), 'his sheet has the Custom mechanics panel, one line per trait and what the AI does with it');
  check(/simulated on the War Table; the AI does not plan for reroll/.test(fsheet), 'a word the AI does not score says so (Halfling Luck: simulated, not planned for)');
  const cm = text => page.run('(() => { const c = JSON.parse(JSON.stringify(' + fpath + ')); const r = applyCustomMechanics(c, ' + JSON.stringify(text) + '); return { ok: r.ok, m: r.messages, n: (c.ext.traits || []).length }; })()');
  const good = cm('[{"name":"Grit","when":"onMiss","do":[{"gain":{"res":"Patience","n":1}}]}]');
  const notJson = cm('[{"name": "Grit", when: onMiss}]');
  const unknown = cm('[{"name":"Grit","when":"onMiss","do":[{"gian":{"res":"Patience"}}]}]');
  check(good.ok && good.n === 1 && !good.m.length, 'Custom mechanics: valid JSON is applied (' + JSON.stringify(good) + ')');
  check(!notJson.ok && /Not valid JSON/.test(notJson.m[0]) && notJson.n === 7, 'invalid JSON is refused with a message and nothing changes: ' + notJson.m[0]);
  check(!unknown.ok && /unknown effect "gian"/.test(unknown.m.join(' ')) && unknown.n === 7, 'an unknown word is refused with a message and nothing changes: ' + unknown.m.join(' | ').slice(0, 90));
  // vocabulary v2 words go through the same check (docs/custom-mechanics.md "Vocabulary v2")
  const v2ok = [
    ['phase', '[{"name":"Last Stand","when":"afterDamaged","if":[{"hpBelow":50}],"once":"fight","do":[{"flag":"Phase 2"},{"buff":{"ac":2}},{"use":"La Pazienza"}]}]'],
    ['retaliation', '[{"name":"Thorns","when":"onDamaged","reaction":true,"if":[{"attack":true},{"melee":true},{"within":5}],"do":[{"damage":{"dice":"1d8","type":"piercing"}}]}]'],
    ['marks', '[{"name":"Brand","when":"onHit","if":[{"marked":{"name":"Brand","min":3}}],"do":[{"extraDamage":{"dice":"2d6"}},{"unmark":"Brand"}]},{"name":"Brand","when":"onHit","do":[{"mark":{"name":"Brand","cap":3}}]}]'],
    ['interpose', '[{"name":"Shield Wall","when":"allyDamaged","reaction":true,"if":[{"within":5},{"attack":true}],"do":[{"redirect":"half"}]}]'],
    ['movement', '[{"name":"Hedge","when":"foeEnters","if":[{"within":10}],"once":"turn","do":[{"damage":{"dice":"2d4","type":"piercing"}},{"stop":{"save":{"ability":"str","dc":13}}}]},{"name":"Charge","when":"onHit","if":[{"moved":20}],"once":"turn","do":[{"extraDamage":{"dice":"2d6"}}]}]'],
    ['absorption', '[{"name":"Fire Absorption","when":"beforeDamaged","if":[{"dmgType":["fire"]}],"do":[{"absorb":true}]},{"name":"Stone Skin","when":"beforeDamaged","if":[{"attack":true}],"do":[{"reduce":3}]}]'],
    ['recharge', '[{"name":"Fury","when":"onHit","if":[{"crit":true}],"do":[{"recharge":"Fitted Cut"}]},{"name":"Wrath","when":"afterDamaged","if":[{"hpBelow":50}],"once":"fight","do":[{"recharge":"all"}]}]'],
    ['target effects', '[{"name":"Quake","when":"onHit","once":"turn","do":[{"condition":{"name":"Prone","save":{"ability":"str","dc":15}}},{"push":{"ft":10,"save":{"ability":"str","dc":15}}}]}]'],
    ['distance', '[{"name":"Lone Hunter","when":"beforeAction","if":[{"noAllyWithin":30},{"foeWithin":60}],"do":[{"advantage":true}]}]'],
    ['aura', '[{"name":"Banner","when":"nearSave","if":[{"within":10},{"ally":true},{"canAct":true}],"do":[{"bonus":2}]},{"name":"Haze","when":"nearTurnStart","if":[{"within":5},{"foe":true}],"do":[{"damage":{"dice":"2d6","type":"fire","save":{"ability":"con","dc":13,"half":true}}}]}]'],
  ];
  const v2bad = [
    ['phase', '[{"when":"afterDamaged","if":[{"hpBelow":"half"}],"do":[{"flag":"x"}]}]', /condition "hpBelow" must be/],
    ['phase', '[{"when":"afterDamaged","do":[{"use":"Fireball"}]}]', /names "Fireball", which is not one of its actions/],
    ['aura', '[{"when":"nearSave","if":[{"ally":true}],"do":[{"advantage":true}]}]', /needs a "within" condition/],
    ['interpose', '[{"when":"allyDamaged","if":[{"within":5}],"do":[{"redirect":"most"}]}]', /effect "redirect" must be "all" or "half"/],
    ['movement', '[{"when":"foeEnters","if":[{"within":10}],"do":[{"stop":"yes"}]}]', /effect "stop" must be/],
    ['absorption', '[{"when":"beforeDamaged","if":[{"dmgType":"fire"}],"do":[{"absorb":true}]}]', /condition "dmgType" must be a list/],
    ['recharge', '[{"when":"onHit","do":[{"recharge":"Breath Weapon"}]}]', /names "Breath Weapon", which is not one of its actions/],
    ['target effects', '[{"when":"onHit","do":[{"condition":{"name":"Sleepy"}}]}]', /effect "condition" must be/],
    ['distance', '[{"when":"beforeAction","if":[{"noAllyWithin":"far"}],"do":[{"advantage":true}]}]', /condition "noAllyWithin" must be a distance/],
    ['marks', '[{"when":"turnStart","do":[{"mark":{"name":"Brand"}}]}]', /aimed at another creature/],
    ['retaliation', '[{"when":"onDamaged","reaction":"yes","do":[{"damage":{"dice":"1d8"}}]}]', /"reaction" must be true or false/],
  ];
  v2ok.forEach(([k, txt]) => { const r = cm(txt); check(r.ok && !r.m.length, `Custom mechanics v2 (${k}): a valid trait is applied: ` + r.m.join(' | ')); });
  v2bad.forEach(([k, txt, re]) => { const r = cm(txt); check(!r.ok && re.test(r.m.join(' ')) && r.n === 7, `Custom mechanics v2 (${k}): a bad value is refused by name: ` + r.m.join(' | ').slice(0, 100)); });
  // through the panel's Apply button: a refused text is kept with its messages; the creature is untouched
  page.el('forgeDynamic').innerHTML += '<textarea id="cm-' + fk + '"></textarea>';
  page.el('cm-' + fk).value = '[{"when":"onTuesday","do":[{"advantage":true}]}]';
  page.run('onCustomMechanics("' + fk + '", false)'); await page.settle();        // what the Apply button calls (rendered buttons are not clickable here)
  check(page.run(fpath + '.ext.traits.length') === 7 && /unknown trigger/.test(String(page.run('sheetHtml("' + fk + '", ' + fpath + ')'))), 'the Apply button keeps a refused draft on the sheet with its message, and the traits stay as they were');
  page.run('cmDrafts.clear()');
  // magic items by hand (docs/ai-v2.md "Magic items 2"): the panel is on a party member's sheet, the button's handler gives the item and the sheet says so
  {
    const ipath = 'creatureByKey("p0")';
    page.run('PARTY_PLAYERS.length || PARTY_PLAYERS.push(JSON.parse(JSON.stringify(DEFAULT_PARTY[0])))');
    check(/data-item-give="p0"/.test(String(page.run('sheetHtml("p0", ' + ipath + ')'))), 'a party member\'s sheet has the Magic items panel');
    check(/data-item-give/.test(String(page.run('sheetHtml("' + fk + '", ' + fpath + ')'))), '…and so has a monster\'s');
    // a pasted write-up, and an item of the free rules by its name (docs/ai-v2.md "Statblocks with items")
    const gi = page.run('(() => { const m = StatblockParser.parse(SRD_MONSTERS.find(x => x.name === "Bandit Captain").text).monsters[0], ac = m.AC;' +
      ' const a = giveItemTo(m, "", "Reed Cloak\\nWondrous item, rare\\nWhile wearing this cloak, you gain a +1 bonus to AC and saving throws.", ""), b = giveItemTo(m, "Mace of Disruption", "", StatblockParser.weaponsOf(m)[0]), c = giveItemTo(m, "Banana", "", "");' +
      ' return { up: m.AC - ac, a: a.ok, b: b.ok, bn: b.note, c: c.ok, items: m.ext.items.join() }; })()');
    check(gi.up === 1 && gi.a && gi.b && !gi.c && gi.items === 'Reed Cloak,Mace of Disruption', 'a monster takes a pasted write-up and an official item by name: ' + JSON.stringify(gi));
    const gw = page.run('(() => { const m = StatblockParser.parse(SRD_MONSTERS.find(x => x.name === "Bandit Captain").text).monsters[0]; giveItemTo(m, "Wand of Fireballs", "", "");' +
      ' const n = m.actions.map(a => a.name); return { fb: n.findIndex(x => /^Fireball/.test(x)), ma: m.actions.findIndex(a => a.actionSlot === 0 && a.freq === "at will" && !(a.ext && a.ext.resource)), bad: validateMonster(m).filter(w => /sits above/.test(w)) }; })()');
    check(gw.fb >= 0 && gw.fb < gw.ma && !gw.bad.length, 'a given wand\'s spells go above the at-will attack: ' + JSON.stringify(gw));
    page.el('forgeDynamic').innerHTML += '<input id="item-name-p0"><select id="item-weapon-p0"></select>';
    page.el('item-name-p0').value = 'Potion of Speed'; page.el('item-weapon-p0').value = '';
    page.run('onGiveItem("p0")'); await page.settle();
    check(page.run(ipath + '.actions.some(a => a.name === "Potion of Speed")') === true && page.run(ipath + '.ext.resources["Potion of Speed"].uses') === 1 && /Potion of Speed added/.test(String(page.run('sheetHtml("p0", ' + ipath + ')'))),
      'the Give button adds a Potion of Speed to the member (its action and pool) and the sheet says it was added');
    page.run('itemMsgs.clear()');
  }
  // the export: valid, his War Table-only actions left out, the plain actions kept
  const fexp = page.run('(() => { const d = buildDayObject(); const r = checkRealSchema(d); const f = d.encounters[activeIdx].monsters.find(m => /Fiorenzo/.test(m.name)); return { ok: r.ok, errs: r.errors, acts: f.actions.map(a => a.name), traits: !!(f.ext && f.ext.traits) }; })()');
  check(fexp.ok && fexp.acts.indexOf('La Pazienza') >= 0 && fexp.acts.indexOf('Aimed Shot') < 0 && fexp.acts.indexOf('Stitch Step') < 0, 'the day export with Fiorenzo passes checkRealSchema; Aimed Shot and Stitch Step (War Table only) are left out: ' + JSON.stringify(fexp).slice(0, 160));
  // removals (Banishment, Maze, Plane Shift): the export keeps Banishment and Maze as plain debuffs, leaves the Lich's Plane Shift out, and passes the schema
  const banText = fs.readFileSync(path.join(__dirname, 'statblocks', 'mage-2014.txt'), 'utf8').replace('greater invisibility, ice storm', 'banishment, ice storm').replace('5th level (1 slot): cone of cold', '5th level (1 slot): cone of cold\n8th level (1 slot): maze');
  const bx = page.run('(() => { const ready = (m, id) => { m.id = id; m.mode = "custom"; m.count = 1; m.actions.forEach((a, i) => { a.id = id + i; }); if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = id + "s" + i; }); return m; };' +
    ' const B = ready(StatblockParser.parse(' + JSON.stringify(banText) + ').monsters[0], "banisher"), L = ready(StatblockParser.parse(SRD_MONSTERS.find(m => m.name === "Lich").text).monsters[0], "lich");' +
    ' const eb = exportCreature(B), el = exportCreature(L), r = checkRealSchema({ players: [], encounters: [{ monsters: [eb, el] }] });' +
    ' const ban = eb.actions.find(a => /^Banishment/.test(a.name)), mz = eb.actions.find(a => /^Maze/.test(a.name));' +
    ' return { ok: r.ok, errs: r.errors, ban: ban && ban.type + " " + ban.buff.condition + " " + ban.buff.duration, maze: mz && mz.type + " " + mz.saveDC, lichPS: el.actions.some(a => /Plane Shift/.test(a.name)), inBook: L.actions.some(a => /Plane Shift/.test(a.name)) }; })()');
  check(bx.ok && bx.ban === 'debuff Incapacitated entire encounter' && bx.maze === 'debuff 99' && !bx.lichPS && bx.inBook, 'the export keeps Banishment and Maze as plain debuffs (Incapacitated, whole fight), leaves the Lich\'s War-Table-only Plane Shift out, and passes checkRealSchema: ' + JSON.stringify(bx).slice(0, 220));
  // a workspace with ext.traits comes back with them
  const snap2 = page.run('snapshot()');
  const again2 = loadSite({ 'forge-workspace-v1': snap2 });
  await again2.fireWindow('DOMContentLoaded'); await again2.settle();
  const back = again2.run('(() => { const f = [].concat(...encounters.map(e => e.monsters)).find(m => /Fiorenzo/.test(m.name)); return f ? { n: f.ext.traits.length, pool: f.ext.resources.Patience.start, w: validateMonster(f).length } : null; })()');
  check(!again2.errors.length && back && back.n === 7 && back.pool === 0 && back.w === 0, 'a workspace with ext.traits is restored with them (' + JSON.stringify(back) + ')' + (again2.errors.length ? ' || ' + errs(again2) : ''));
  // and a fight with him plays on the War Table
  if (!page.run('PARTY_PLAYERS.length')) page.run('PARTY_PLAYERS.splice(0, 0, ...' + JSON.stringify(snap.players) + ')');      // hard-day.json (step 6b) has no party
  page.run('(() => { const f = JSON.parse(JSON.stringify(' + fpath + ')); f.id = uid(); encounters.unshift(freshEncounter()); activeIdx = 0; encounters[0].monsters.push(f); select({ kind: "enc", e: activeIdx }); showView("war"); WarTable.openEncounter(activeIdx); })()'); await page.settle();
  await go(page.el('wt-btnOne'));
  const flog = String(page.el('wt-log').innerHTML);
  check(/Fiorenzo/.test(flog) && /La Pazienza|Aimed Shot/.test(flog) && page.errors.length === at, 'a War Table fight with Fiorenzo plays and logs his shots' + (page.errors.length > at ? ': ' + errs(page, at) : ': ' + String(page.el('wt-runStatus').textContent) + ' ' + flog.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)));
  // Sevrin Vauquelin (docs/custom-mechanics.md D): he validates, the lair toggle shows on his encounter page and goes into the day file, a bad value is refused
  const sevText = fs.readFileSync(path.join(__dirname, 'statblocks', 'sevrin.txt'), 'utf8');
  const sx = page.run('(() => { const m = StatblockParser.parse(' + JSON.stringify(sevText) + ').monsters[0]; m.id = uid(); m.mode = "custom"; m.count = 1; m.actions.forEach(a => { a.id = uid(); }); m.ext.spellbook.spells.forEach(x => { x.id = uid(); });' +
    ' encounters.unshift(freshEncounter()); activeIdx = 0; encounters[0].monsters.push(m); const w = validateMonster(m);' +
    ' encounters[0].lairActions = false; const d = buildDayObject(), r = checkRealSchema(d); const bad = checkRealSchema({ players: [], encounters: [{ monsters: [], lairActions: "no" }] });' +
    ' return { warn: w, off: d.encounters[0].lairActions, ok: r.ok, errs: r.errors.slice(0, 3), bad: bad.errors }; })()');
  check(sx && !sx.warn.length && sx.off === false && sx.ok && sx.bad.some(e => /lairActions must be true or false/.test(e)), 'Sevrin validates, the lair toggle off is saved in the day file and passes checkRealSchema, a bad value is refused: ' + JSON.stringify(sx).slice(0, 240));
  // Violana Minuzzi and Thornwick Ashbough (docs/custom-mechanics.md K): held attacks, bolts, swaps, free moves and coins validate and go into the day file
  for (const f of ['violana.txt', 'thornwick.txt']) {
    const vt = fs.readFileSync(path.join(__dirname, 'statblocks', f), 'utf8');
    const vx = page.run('(() => { const m = StatblockParser.parse(' + JSON.stringify(vt) + ').monsters[0]; m.id = uid(); m.mode = "custom"; m.count = 1; m.actions.forEach(a => { a.id = uid(); });' +
      ' encounters[0].monsters.push(m); const w = validateMonster(m), d = buildDayObject(), r = checkRealSchema(d); const x = d.encounters[0].monsters.find(y => y.name === m.name);' +
      ' encounters[0].monsters.pop(); return { warn: w, ok: r.ok, errs: r.errors.slice(0, 3), held: !!(x && x.actions.some(a => a.ext && a.ext.heldShot)) }; })()');
    check(vx && !vx.warn.length && vx.ok && vx.held, f + ' validates with no issues and its held attacks go into the day file: ' + JSON.stringify(vx).slice(0, 240));
  }
  // Phase 14: a long rest and exhaustion before an encounter go into the day file and pass the schema; bad values are refused
  const lr = page.run('(() => { encounters[0].longRest = true; encounters[0].exhaustion = 2; const d = buildDayObject(), r = checkRealSchema(d);' +
    ' const bad = checkRealSchema({ players: [], encounters: [{ monsters: [], longRest: 1, exhaustion: 9 }] }); delete encounters[0].longRest; delete encounters[0].exhaustion;' +
    ' return { lr: d.encounters[0].longRest, ex: d.encounters[0].exhaustion, ok: r.ok, bad: bad.errors }; })()');
  // Phase 14: an encounter's War Table map goes into the day file, passes the schema, and comes back from it
  const mp = page.run('(() => { WarTable.setMaps([{ w: 24, h: 16, gapFt: 20, cells: { "3,4": { t: "wall" }, "5,5": { hz: "web" } } }]); const d = buildDayObject(), r = checkRealSchema(d);' +
    ' const m = d.encounters[0].map; WarTable.setMaps([]); const gone = WarTable.mapOf(0); WarTable.setMaps([m]); const back = WarTable.mapOf(0);' +
    ' const bad = checkRealSchema({ players: [], encounters: [{ monsters: [], map: { cells: { "a": 1 } } }] }); WarTable.setMaps([]);' +
    ' return { m, ok: r.ok, errs: r.errors.slice(0, 2), gone, back, bad: bad.errors }; })()');
  check(mp && mp.ok && mp.m && mp.m.gapFt === 20 && mp.m.cells['3,4'].t === 'wall' && mp.gone === null && mp.back && mp.back.cells['5,5'].hz === 'web' && mp.bad.length === 1,
    'a painted map is saved in the day file, checked, and loaded back: ' + JSON.stringify(mp).slice(0, 300));
  check(lr && lr.lr === true && lr.ex === 2 && lr.ok && lr.bad.length === 2, 'a long rest and exhaustion before a fight are saved in the day file and checked: ' + JSON.stringify(lr).slice(0, 240));
  // the feedback form: Send posts to the form service, refuses an empty one, keeps the text when it fails
  at = page.errors.length;
  page.run('var fbSent = []; fetch = (url, o) => { fbSent.push({ url: url, body: JSON.parse(o.body) }); return Promise.resolve({ json: () => Promise.resolve({ success: fbSent.length > 1 }) }); }');
  await page.el('fbBtn').fire('click');
  await page.el('fbSend').fire('click'); await page.settle();
  check(page.run('fbSent.length') === 0 && /description/.test(page.el('fbStatus').textContent), 'feedback with no description sends nothing and says why');
  page.el('fbType').value = 'idea'; page.el('fbText').value = 'Add dice & a <b>log</b> #1';
  await page.el('fbSend').fire('click'); await page.settle();
  check(/could not be sent/.test(page.el('fbStatus').textContent) && page.el('fbText').value !== '', 'feedback the service refuses is kept in the form');
  await page.el('fbCopy').fire('click'); await page.settle();
  check(page.el('fbStatus').textContent === 'Copied.' && page.errors.length === at, 'feedback copies to the clipboard' + (page.errors.length > at ? ': ' + errs(page, at) : ''));
  await page.el('fbSend').fire('click'); await page.settle();
  const fb = page.run('fbSent[fbSent.length - 1]');
  check(fb.url === 'https://api.web3forms.com/submit' && fb.body.subject === 'Statblock Forge [Idea] Add dice & a <b>log</b> #1' && /Version: /.test(fb.body.message) && /Browser: smoke/.test(fb.body.message)
    && /Sent/.test(page.el('fbStatus').textContent) && page.el('fbText').value === '', 'feedback is sent with the type, text and page context, then cleared: ' + JSON.stringify(fb.body).slice(0, 200));

  // swapping sides (js/forge-swap.js): on a fresh page with the default party and a group of 3 Ogres, a Lich and an Adult Red Dragon
  const sw = loadSite();
  await sw.fireWindow('DOMContentLoaded'); await sw.settle();
  sw.run('encounters = [freshEncounter()]; activeIdx = 0; sel = { kind: "enc", e: 0 }; renderForge()');     // not the example day
  sw.run('(() => { const add = (n, count) => { const m = StatblockParser.parse(SRD_MONSTERS.find(x => x.name === n).text).monsters[0]; m.id = uid(); m.mode = "custom"; m.count = count; m.actions.forEach(a => { a.id = uid(); }); if (m.ext && m.ext.spellbook) m.ext.spellbook.spells.forEach(x => { x.id = uid(); }); encounters[0].monsters.push(m); }; add("Ogre", 3); add("Lich", 1); add("Adult Red Dragon", 1); activeIdx = 0; })()');
  const state = () => sw.run('swapStable([PARTY_PLAYERS.map(swapClean), encounters.map(e => e.monsters.map(swapClean))])');
  const start = state(), size = sw.run('PARTY_PLAYERS.length');
  const valid = () => sw.run('(() => { const r = checkRealSchema(buildDayObject()); return r.ok ? "ok" : r.errors.slice(0, 3).join(" | "); })()');
  const fight = () => sw.run('(() => { const d = { name: "swap", players: PARTY_PLAYERS, encounters }; for (let s = 1; s <= 12; s++) TacEngine.runDay(d, { seed: s, maxRounds: 30, know: { party: s % 2 ? "open" : "learn", foes: "open" } }); return "ran"; })()');
  const click = data => sw.el('forgeDynamic').fire('click', { target: { closest: q => q.indexOf('button') === 0 ? { dataset: data } : null } });   // only the sheet's button handler matches
  // a party member to the enemies and back
  await click({ swap: 'p0' });
  const foe = sw.run('(() => { const m = encounters[0].monsters[3]; return [PARTY_PLAYERS.length, m.name, m.mode, m.type, m.count, m.ext.swap.from, TacEngine.tierOf(m), sel.kind, swapNote(m, false)]; })()');
  check(foe[0] === size - 1 && foe[2] === 'custom' && foe[3] === 'humanoid' && foe[4] === 1 && foe[5] === 'party' && foe[7] === 'mon' && /dies at 0 HP/.test(foe[8]), 'a party member moves to the enemies: ' + JSON.stringify(foe.slice(0, 8)));
  check(valid() === 'ok' && fight() === 'ran', 'with a character among the enemies the day file passes and 12 days play: ' + valid());
  await click({ swap: '3' });
  check(state() === start, 'moving it back restores the party and the encounter exactly');
  // one of a group joins the party, with Hit Dice from its size and HP; a second gets its own name
  await click({ swapMon: '0:0' }); await click({ swapMon: '0:0' });
  const ally = sw.run('(() => { const a = PARTY_PLAYERS.slice(-2); return [encounters[0].monsters[0].count, a.map(p => p.name), a[0].mode, a[0].count, a[0].ext.hitDice, a[0].id !== a[1].id]; })()');
  check(ally[0] === 1 && ally[1].join() === 'Ogre,Ogre 2' && ally[2] === 'player' && ally[3] === 1 && ally[4].die === 10 && ally[4].count > 3 && ally[5], 'two of three Ogres join the party: ' + JSON.stringify(ally));
  await click({ swapMon: '0:1' }); await click({ swapMon: '0:1' });          // the Lich, then the dragon
  check(valid() === 'ok' && fight() === 'ran', 'with monsters in the party (legendary actions, spells) the day file passes and 12 days play: ' + valid());
  // saved work and a day file keep the record, so it can be undone after a reload
  const again3 = loadSite({ 'forge-workspace-v1': sw.run('snapshot()') });
  await again3.fireWindow('DOMContentLoaded'); await again3.settle();
  check(!again3.errors.length && again3.run('PARTY_PLAYERS.filter(p => p.ext && p.ext.swap).length') === 4, 'a reload keeps the swapped creatures and their records');
  for (let n = 3; n >= 0; n--) { sw.run('activeIdx = 0'); await click({ swap: 'p' + (size + n) }); }      // last moved, first back: list order too
  check(state() === start, 'all four moved back: the group is whole again and nothing else changed');
  // the War Table moves by token key; the whole party gone does not crash a fight
  sw.run('showView("war")'); await sw.settle();
  const ids = sw.run('PARTY_PLAYERS.map(p => "party|" + p.id + "|0")');
  const moved = ids.every(k => sw.run('WarTable.swapSides(' + JSON.stringify(k) + ')'));
  await sw.el('wt-btnOne').fire('click', {}); await sw.settle();
  check(moved && sw.run('PARTY_PLAYERS.length') === 0 && !sw.errors.length, 'the War Table moves everyone to the enemies without a crash' + (sw.errors.length ? ': ' + errs(sw) : ''));
  const back2 = sw.run('encounters[0].monsters.filter(m => m.ext && m.ext.swap).map(m => "foes|" + m.id + "|0")').reverse().every(k => sw.run('WarTable.swapSides(' + JSON.stringify(k) + ')'));
  check(back2 && state() === start && !sw.errors.length, 'and moves them back, as they were' + (sw.errors.length ? ': ' + errs(sw) : ''));
  // party faces (ext.face): a small picture per member, kept by the day file, the party file and a reload; older files have none
  const face = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
  const fp = await loadSite({}); await fp.fireWindow('DOMContentLoaded'); await fp.settle();
  check(fp.run('PARTY_PLAYERS.every(p => !(p.ext && p.ext.face)) && PARTY_PLAYERS.every(p => validateMonster(p).length === 0 || !validateMonster(p).some(w => /Face/.test(w)))'), 'a party with no faces (every older file) has none and no face issue');
  fp.run('setFace(PARTY_PLAYERS[0], ' + JSON.stringify(face) + ')');
  const dayF = fp.run('buildDayObject()');
  check(dayF.players[0].ext.face === face && !dayF.players[1].ext.face && fp.run('checkRealSchema(buildDayObject()).ok'), 'a face is in the day export (its party file) and passes the schema check');
  check(fp.run('document.getElementById("partyBar").innerHTML').includes('face-sm') && fp.run('sheetHtml("p0", PARTY_PLAYERS[0])').includes('data-face-clear="p0"'), 'the party bar and the sheet show it');
  fp.run('showView("forge"); select({ kind: "pc", i: 0 })'); await fp.settle();
  const again4 = loadSite({ 'forge-workspace-v1': fp.run('snapshot()') }); await again4.fireWindow('DOMContentLoaded'); await again4.settle();
  check(!again4.errors.length && again4.run('PARTY_PLAYERS[0].ext.face') === face, 'a reload keeps the face');
  const loadedF = again4.run('(() => { const day = ' + JSON.stringify(dayF) + '; return checkRealSchema(day).ok && day.players[0].ext.face; })()');
  check(loadedF === face, 'a saved party file with a face passes the check that loading it uses');
  const badF = fp.run('(() => { const d = buildDayObject(); d.players[0].ext.face = "javascript:alert(1)"; const a = checkRealSchema(d); d.players[0].ext.face = "data:image/svg+xml;base64,AAAA"; return [a.ok, checkRealSchema(d).ok]; })()');
  check(badF[0] === false && badF[1] === false, 'a face that is not a small raster picture data URL is refused');
  fp.run('showView("war")'); await fp.settle();
  await fp.el('wt-btnOne').fire('click', {}); await fp.settle();
  check(!fp.errors.length && fp.run('document.getElementById("wt-board") ? true : true'), 'a War Table fight with a face on a token draws without an error' + (fp.errors.length ? ': ' + errs(fp) : ''));
  // maps follow their encounters: moved, copied, deleted, added (the War Table keeps them by number)
  const mv = loadSite(); await mv.settle(); await mv.fireWindow('DOMContentLoaded'); await mv.settle();
  const press = async data => { const b = { dataset: data }; await mv.el('forgeDynamic').fire('click', { target: { dataset: data, closest: s => s === 'button,[data-print]' ? b : null } }); };     // the page's own button handler (forge.js)
  const where = () => mv.run('encounters.map((e, i) => (e.name || "new").split(" ")[0] + ":" + WarTable.mapPreset(i)).join(" ")');
  const steps = [where()];
  await press({ encMove: '1', e: '0' }); steps.push(where());
  await press({ encDup: '1' }); steps.push(where());
  await press({ encDel: '0' }); steps.push(where());
  await press({ encDel: '1' }); await press({ encDel: '0' }); steps.push(where());
  mv.run('addEncounter()'); steps.push(where());
  check(steps.join(' | ') === ['Goblin:forest Giants:open The:open', 'Giants:open Goblin:forest The:open', 'Giants:open Goblin:forest Goblin:forest The:open', 'Goblin:forest Goblin:forest The:open',
    'The:open', 'The:open new:open'].join(' | ') && !mv.errors.length, 'a map goes along with its encounter: ' + steps.join(' | ') + (mv.errors.length ? ': ' + errs(mv) : ''));
  // an edit just before the tab closes is saved
  await mv.settle();
  mv.run('encounters[0].name = "Typed last"; WarTable.setMapPreset(0, "forest"); scheduleSave()');
  await mv.fireWindow('pagehide');
  check(/Typed last/.test(mv.store.get('forge-workspace-v1')) && /terrain/.test(mv.store.get('war-table-v1')), 'closing the tab right after an edit saves it, in the Forge and on the War Table');
  // "Watch one where a PC dies" reads the runs' own notes, and a replay plays only up to its fight
  const died = mv.run('(() => { const d = { players: PARTY_PLAYERS.map(exportCreatureForSim), encounters: starterEncounters() }, runs = []; for(let s = 1; s <= 6; s++) runs.push({ seed: s, res: TacEngine.runDay(d, { seed: s }) });' +
    ' const S = TacEngine.summarize(d, runs, {}); let same = true; for(let s = 1; s <= 2; s++) for(const k of [0, 1]){ const a = TacEngine.runDay(d, { seed: s, record: true }), b = TacEngine.runDay(d, { seed: s, record: true, until: k });' +
    ' same = same && b.every(r => r.index <= k) && JSON.stringify(b) === JSON.stringify(a.slice(0, b.length)) && b.length === Math.min(a.length, k + 1); }' +
    ' return { same, ok: S.encounters.every(E => S.runs.filter(r => r.encDied[E.index]).length === Math.round(E.anyDeath * E.fought)) }; })()');
  check(died.same && died.ok, 'a replay stopped after its fight is the same fight, and the runs say in which a party member died: ' + JSON.stringify(died));
  fp.run('setFace(PARTY_PLAYERS[0], "")');
  check(fp.run('!(PARTY_PLAYERS[0].ext && "face" in PARTY_PLAYERS[0].ext)') && !fp.errors.length, 'Remove takes the face away' + (fp.errors.length ? ': ' + errs(fp) : ''));
  return out;
}

module.exports = { smoke, loadSite, makePage };
if (require.main === module) smoke().then(out => { let bad = 0; for (const r of out) { if (!r.ok) bad++; console.log((r.ok ? '  ok   ' : '  FAIL ') + r.msg); } console.log(bad ? bad + ' failed' : 'smoke test passed (' + out.length + ' checks)'); process.exit(bad ? 1 : 0); }, e => { console.error(e); process.exit(1); });
