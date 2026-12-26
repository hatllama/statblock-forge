/* The scenario tables for the AI (docs/ai-v2.md). Not part of `npm test`:
     node tests/ai-compare.js [runs per scenario, default 200] [scenario name filter]
   Every scenario plays the same seeds with the party on the AI and the monsters on their tiers; arms inside a family
   (burn plan on and off, forced tiers, the boss tier...) change one thing. The old AI is gone (phase 6 step 2): its rows are frozen
   in docs/ai-v2.md ("Phase 6 step 2") and the tag old-ai-final has the engine, with the old two-arm version of this file.
   Scenario names that still say "the Paladin stays v1" or "casters on v1" are kept so their rows compare across commits.
   The "dumb behavior" scenarios each count one thing that looks wrong at the table; the A scenarios
   show how a caster chooses between an area spell and a single-target one. win ± its standard error. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
function load(files) {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  return ctx;
}
// ENGINE=path: play another copy of the engine (a "before" from an older commit: a checkout folder, or one engine file from before the split), same scenarios and seeds
const Tac = require('../tools/engine-files.js').loadEngine(process.env.ENGINE);
const { PARSER_FILES } = require('../tools/parser-files.js');
const Parser = load(['js/spell-data.js', ...PARSER_FILES]).StatblockParser;
const D = load(['data/party.js', 'data/srd-monsters.js']);
vm.runInContext('globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', D);
const clone = x => JSON.parse(JSON.stringify(x));
const fixture = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));

const pc = name => { const c = D.CB.find(x => x.name === name); if (!c) throw new Error('no class build ' + name); return clone(c); };
function mon(name, count) {
  const s = D.M.find(m => m.name === name);
  if (!s) throw new Error('no SRD monster ' + name);
  const m = clone(Parser.parse(s.text).monsters[0]);
  m.id = s.id; m.mode = 'custom'; m.count = count || 1;
  m.actions.forEach((a, i) => { a.id = s.id + i; });
  if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
  return m;
}
// "Ogre*2,Hill Giant / Troll": fights separated by '/', monsters by ','
const fights = spec => spec.split('/').map(g => ({ monsters: g.split(',').map(s => { const [n, c] = s.trim().split('*'); return mon(n, +c || 1); }) }));
const MARTIALS = ['Barbarian', 'Fighter', 'Monk', 'Rogue'];
// a Goliath fighter: Stone's Endurance as the sheet reader builds it
const goliath = () => {
  const f = pc('Fighter');
  f.name = 'Goliath Fighter';
  f.actions.push({ id: 'c5-fighter-stone', name: "Stone's Endurance", actionSlot: 4, freq: { reset: 'lr', uses: 3 }, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageReduction: '1d12 + 3' } });
  return f;
};

/* ---- reading a replay ---- */
// walk the events with the state as it was just before each one
function walk(r, fn) {
  let cur = {};
  for (const e of r.events) {
    const prev = cur;
    cur = Object.assign({}, cur);
    for (const k in e.state) cur[k] = Object.assign({}, cur[k] || {}, e.state[k]);
    fn(e, prev);
  }
}
const nameOf = (r, uid) => { const u = r.units.find(x => x.uid === uid); return u ? u.name : ''; };
const uidOf = (r, name) => { const u = r.units.find(x => x.name === name); return u ? u.uid : ''; };

/* ---- casters (step 2) ---- */
const CASTER_RE = /^(Wizard|Cleric|Sorcerer|Warlock|Druid|Bard)\b/;
const isPartyCaster = (r, uid) => { const u = r.units.find(x => x.uid === uid); return !!(u && u.team === 'party' && CASTER_RE.test(u.name)); };
const teamOf = (r, uid) => { const u = r.units.find(x => x.uid === uid); return u ? u.team : ''; };
const maxHpOf = (r, uid) => { const u = r.units.find(x => x.uid === uid); return u ? u.maxHp : 1; };
const DISABLED = ['Incapacitated', 'Paralyzed', 'Stunned', 'Unconscious', 'Petrified'];
// an Evoker without Sculpt Spells, so its Fireball can hurt its friends
const evoker = () => { const w = pc('Wizard'); w.ext.spellbook.spells.forEach(s => { if (s.ext && s.ext.area) delete s.ext.area.selective; if (/sculpted/.test(s.name)) s.name = 'Fireball'; }); return w; };
const withHp = (m, hp) => { m.hp = hp; m.id += '-hurt'; m.name = 'Hurt ' + m.name; m.actions.forEach(a => { a.id += '-h'; }); return m; };
const scaled = (m, by) => { for (const a of m.actions) { if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * by)); if (a.ext && a.ext.leave) a.ext.leave.dice = String(Math.round(Tac.avgDice(a.ext.leave.dice) * by)); } return m; };
const withLR = (m, n) => { m.ext.legendaryResistance = n; m.name = m.name + ' (LR ' + n + ')'; return m; };
const statblock = (file, count) => {
  const m = clone(Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', file), 'utf8')).monsters[0]);
  m.id = file; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = file + i; });
  if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = file + 's' + i; });
  return m;
};
// positions: a 3×2 block of goblins (clustered) or six far apart (spread); optionally the Fighter in among them
const goblinsAt = (cells, fighter) => (encs) => {
  const g = encs[0].monsters.find(m => /Goblin/.test(m.name)), pos = {};
  cells.forEach(([x, y], i) => { pos['foes|' + g.id + '|' + i] = { x, y }; });
  if (fighter) pos['party|' + fighter + '|0'] = { x: 14, y: 7 };
  return { 0: { gapFt: 30, positions: pos } };
};
const CLUSTER = [[15, 6], [15, 7], [15, 8], [16, 6], [16, 7], [16, 8]];
const SPREAD = [[14, 1], [14, 8], [14, 15], [21, 1], [21, 8], [21, 15]];

/* one logical spell cast per caster, turn and spell: { caster, spell, L, targets: [{ uid, prev }], foes, friends, aoe } */
function casts(r) {
  const out = [];
  let turn = 0, cur = null, key = '';
  walk(r, (e, prev) => {
    if (e.kind === 'turn') { turn++; cur = null; key = ''; return; }
    if (!isPartyCaster(r, e.uid) || !['attack', 'save', 'heal', 'buff', 'aoe'].includes(e.kind)) return;
    const m = /(?:→ [^:]+: |unleashes |: )([A-Z][^,(]*?)(?: \(L(\d)\))?(?:,| \(|$| →)/.exec(e.text || '');
    if (!m) return;
    const spell = m[1].trim(), k = turn + '|' + e.uid + '|' + spell;
    if (k !== key) { key = k; cur = { caster: nameOf(r, e.uid), uid: e.uid, spell, L: +m[2] || 0, targets: [], aoe: false, ff: 0 }; out.push(cur); }
    if (e.kind === 'aoe') { cur.aoe = true; const f = /\((\d+) of them on its own side\)/.exec(e.text); cur.ff = f ? +f[1] : 0; }
    if (e.target && e.kind !== 'aoe' && !cur.targets.some(t => t.uid === e.target)) cur.targets.push({ uid: e.target, prev: prev[e.target] || {}, dmg: +((/(\d+) damage/.exec(e.text) || [])[1] || 0), text: e.text });
  });
  for (const c of out) { c.foes = c.targets.filter(t => teamOf(r, t.uid) === 'foes'); c.control = c.foes.some(t => /— (auto-fails, )?(affected|saved)/.test(t.text) && !/damage/.test(t.text)); }
  return out;
}
// slot levels the party's casters spent this fight
function slotsSpent(r) {
  const first = {}, last = {};
  for (const e of r.events) for (const uid in e.state || {}) { const s = e.state[uid].slots; if (s === undefined || !isPartyCaster(r, uid)) continue; if (!(uid in first)) first[uid] = s; last[uid] = s; }
  let n = 0;
  for (const uid in first) {
    const a = first[uid].split(' ').map(x => +x.split('/')[0]), b = last[uid].split(' ').map(x => +x.split('/')[0]);
    a.forEach((v, i) => { n += Math.max(0, v - b[i]) * (i + 1); });
  }
  return n;
}
const CASTER_METRICS = {
  'slot lvls': r => slotsSpent(r),
  'ally hits': r => casts(r).reduce((t, c) => t + c.ff, 0),
  '_areas': r => casts(r).filter(c => c.aoe && c.foes.length).length,
  '_caught': r => casts(r).filter(c => c.aoe && c.foes.length).reduce((t, c) => t + c.foes.length, 0),
  'caught/area': null,
  'overkill': r => casts(r).reduce((t, c) => t + c.foes.reduce((s, x) => s + (x.prev.hp > 0 ? Math.max(0, x.dmg - x.prev.hp) : 0), 0), 0),
};
// hybrids (step 3a): Divine Smites (a v2 rider on a hit, or the old AI's bonus-action buff), the ones v2 took to finish a foe, Lay on Hands uses and points, Hunter's Marks
const evText = (r, kind, re) => r.events.filter(e => e.kind === kind && re.test(e.text || ''));
const HYB_METRICS = {
  'smites': r => evText(r, 'attack', /\+ Divine Smite/).length + evText(r, 'buff', /: Divine Smite/).length,
  'smite kills': r => evText(r, 'intent', /smites to finish/).length,
  'LoH': r => evText(r, 'heal', /: Lay on Hands/).length,
  'LoH pts': r => evText(r, 'heal', /: Lay on Hands/).reduce((t, e) => t + +((/\+(\d+) HP/.exec(e.text) || [0, 0])[1]), 0),
  'marks': r => evText(r, 'buff', /: Hunter's Mark/).length,
};
const SPELLS = r => casts(r).map(c => c.spell + (c.L ? ' L' + c.L : '') + (c.aoe ? ' ×' + c.foes.length : ''));
// dumb behaviors seen with the old AI
const DUMB_C = {
  // a slot spent where every foe it hit had no more HP than a cantrip deals (11), before the day's last fight
  'slot on fodder': (r, i, n) => i < n - 1 ? casts(r).filter(c => c.L >= 1 && c.foes.length && c.foes.every(t => t.prev.hp > 0 && t.prev.hp <= 11)).length : 0,
  // a Wizard ends its turn next to a foe that can still act (a Cleric with Spirit Guardians belongs there)
  'Wizard turns in melee': r => {
    let n = 0, who = null;
    walk(r, (e, prev) => {
      if (e.kind !== 'turn' && e.kind !== 'round' && e.kind !== 'end') return;
      if (who && /^Wizard/.test(nameOf(r, who))) {
        const me = prev[who];
        if (me && me.hp > 0 && !me.dead && r.units.some(u => u.team === 'foes' && prev[u.uid] && prev[u.uid].hp > 0 && !prev[u.uid].dead && prev[u.uid].onBoard !== false &&
          !(prev[u.uid].conds || []).some(c => DISABLED.includes(c)) && Math.max(Math.abs(prev[u.uid].x - me.x), Math.abs(prev[u.uid].y - me.y)) <= 1)) n++;
      }
      who = e.kind === 'turn' ? e.uid : null;
    });
    return n;
  },
  // a new concentration spell while the one it holds is still doing something
  'conc dropped': r => {
    let n = 0;
    const concNames = new Set();
    walk(r, (e, prev) => {
      if (!isPartyCaster(r, e.uid) || !['save', 'buff', 'aoe', 'attack'].includes(e.kind)) return;
      const held = prev[e.uid] && prev[e.uid].conc, now = e.state && e.state[e.uid] && e.state[e.uid].conc;
      if (held && now && now !== held && !concNames.has(e.uid + now + e.round)) {
        concNames.add(e.uid + now + e.round);
        const me = nameOf(r, e.uid);
        if (Object.keys(prev).some(k => prev[k].hp > 0 && !prev[k].dead && (prev[k].buffs || []).some(b => b[0].replace(/ \(L\d\)$/, '') === held && b[3] === me))) n++;
      }
    });
    return n;
  },
  // damage on a foe our own Hypnotic Pattern (or any spell that damage ends) is holding, while others are free
  'pattern woken': r => {
    let n = 0;
    walk(r, (e, prev) => {
      if (!['attack', 'save'].includes(e.kind) || teamOf(r, e.uid) !== 'party' || !/(\d+) damage/.test(e.text || '')) return;
      const t = prev[e.target];
      const held = u => prev[u.uid] && (prev[u.uid].buffs || []).some(b => /Hypnotic Pattern/.test(b[0]) && b[1] === 'Incapacitated');
      if (t && t.hp > 0 && held({ uid: e.target }) && r.units.some(u => u.team === 'foes' && prev[u.uid] && prev[u.uid].hp > 0 && !prev[u.uid].dead && !held(u))) n++;
    });
    return n;
  },
  // control spells (save-or-suck) at a foe that's already disabled, or one with Legendary Resistance left
  'control on disabled': r => casts(r).filter(c => c.control && c.foes.length && c.foes.every(t => (t.prev.conds || []).some(x => DISABLED.includes(x)))).length,
  'control into LR': r => casts(r).filter(c => c.control && c.foes.some(t => t.prev.legRes && +t.prev.legRes.split('/')[0] > 0)).length,
  // heals on allies over half HP; caster turns with an ally down, a heal in hand, and no heal for the downed
  'heals over half': r => casts(r).filter(c => c.targets.some(t => teamOf(r, t.uid) === 'party' && /HP$/.test(t.text) && !/temp|max HP/.test(t.text) && t.prev.hp >= maxHpOf(r, t.uid) / 2)).length,
  'downed left': r => {
    let n = 0, who = null, down = false, healed = false;
    const flush = () => { if (who && down && !healed) n++; };
    walk(r, (e, prev) => {
      if (e.kind === 'turn') {
        flush();
        who = isPartyCaster(r, e.uid) && /Cleric|Bard|Druid/.test(nameOf(r, e.uid)) && prev[e.uid] && prev[e.uid].hp > 0 ? e.uid : null;
        down = !!who && r.units.some(u => u.team === 'party' && u.uid !== who && prev[u.uid] && prev[u.uid].down && !prev[u.uid].dead) && /[1-9]\//.test(prev[who].slots || '');
        healed = false;
      } else if (who && e.kind === 'heal' && e.uid === who && prev[e.target] && prev[e.target].down) healed = true;
    });
    flush();
    return n;
  },
};

/* ---- the scenarios ---- */
const SCENARIOS = [
  { name: 'Brute: 2 Hill Giants + 2 Ogres', party: MARTIALS, day: 'Hill Giant*2,Ogre*2' },
  { name: 'Ranged strikers: 5 Manticores', party: MARTIALS, day: 'Manticore*5' },
  { name: 'Swarm: 16 Gnoll Warriors', party: MARTIALS, day: 'Gnoll Warrior*16' },
  { name: 'Caster: 2 Mages + 6 Guards', party: MARTIALS, day: 'Mage*2,Guard*6' },
  { name: 'Duelists: 3 Gladiators', party: MARTIALS, day: 'Gladiator*3' },
  { name: 'Flyer: Young Green Dragon', party: MARTIALS, day: 'Young Green Dragon' },
  { name: 'Three-fight day: goblins / ogres + bugbears / gladiators', party: MARTIALS, day: 'Goblin Warrior*6/Ogre*2,Bugbear Warrior*2/Gladiator*2' },
  { name: 'Mixed party (Fighter, Paladin, Cleric, Wizard, Rogue, Bard; casters stay v1) vs hard-day.json', players: () => clone(D.PP), encounters: () => clone(fixture('hard-day.json').encounters) },
  { name: "Zaki's party (Kraax and Tacitus on v2, the casters on v1) vs hard-day.json", players: () => clone(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players), encounters: () => clone(fixture('hard-day.json').encounters) },

  // ---- dumb behaviors ----
  { name: 'DUMB 1: the Monk spends Stunning Strike / Flurry on a foe its free strikes would drop (Guards, then Ogres)',
    party: ['Monk', 'Fighter'], day: 'Guard*4/Ogre*2', record: true,
    metrics: {
      // one count per use (its first attack line in a turn) whose target was already low enough for the free option:
      // a Martial Arts strike averages 8.5, the plain two-strike action about 11 against these ACs
      'wasted uses/day': r => { let n = 0, used = new Set(); walk(r, (e, prev) => {
        if (e.kind === 'turn') { used = new Set(); return; }
        const m = e.kind === 'attack' && /^Monk → [^:]+: (Stunning Strike|Flurry of Blows)/.exec(e.text || '');
        if (!m || used.has(m[1])) return;
        used.add(m[1]);
        const t = prev[e.target];
        if (t && t.hp > 0 && t.hp <= (m[1] === 'Flurry of Blows' ? 8 : 11)) n++;
      }); return n; },
      'Stunning Strikes on the Ogres': (r, i) => i === 1 ? r.events.filter(e => e.kind === 'attack' && /^Monk → Ogre[^:]*: Stunning Strike/.test(e.text)).length / 2 : 0,
    } },
  { name: 'DUMB 2: per-rest features burned in trivial openers (3× 3 goblins, then Troll + Ogre)',
    party: MARTIALS, day: 'Goblin Warrior*3/Goblin Warrior*3/Goblin Warrior*3/Troll,Ogre', record: true,
    metrics: {
      'uses in openers': (r, i) => i < 3 ? r.events.filter(e => /^Barbarian: Rage$/.test(e.text) || (e.kind === 'attack' && /Action Surge|Stunning Strike|Flurry of Blows/.test(e.text))).length : 0,
      'Rage left for the boss': (r, i, sim) => i === 3 ? (r.events.some(e => /^Barbarian: Rage$/.test(e.text)) ? 1 : 0) : 0,
    } },
  { name: 'DUMB 3: the Monk Dodge-crawls toward archers instead of dashing (6 goblins with bows, 60 ft away)',
    party: ['Monk', 'Rogue'], day: 'Goblin Warrior*6', layout: { gapFt: 60 }, record: true,
    metrics: {
      'Dodge turns while closing': r => r.events.filter(e => e.kind === 'buff' && /^Monk (takes the Dodge action|closes in carefully)/.test(e.text) && /Dodge/.test(e.text)).length,
      'round of first Monk hit': r => { let rd = 0, at = 0; for (const e of r.events) { if (e.kind === 'round') rd++; if (!at && e.kind === 'attack' && /^Monk →/.test(e.text)) at = rd; } return at || rd; },
    } },
  { name: 'DUMB 4: Reckless Attack kept on while badly hurt among heavy hitters (Barbarian + Fighter vs 4 Ogres)',
    party: ['Barbarian', 'Fighter'], day: 'Ogre*4', record: true,
    metrics: {
      'attacks at adv on a hurt Barbarian': r => { let n = 0; const b = uidOf(r, 'Barbarian'); walk(r, (e, prev) => {
        if (e.kind !== 'attack' || e.target !== b || !/\(adv/.test(e.text)) return;
        const s = prev[b]; if (s && s.hp > 0 && s.hp < 28) n++; }); return n; },
      'Barbarian downed': r => r.party.find(p => p.name === 'Barbarian').everDowned ? 1 : 0,
    } },
  { name: "DUMB 5: Stone's Endurance (3/day) spent on scratches (Goliath Fighter + Rogue: 10 goblins, then 3 Ogres)",
    players: () => [goliath(), pc('Rogue')], encounters: () => fights('Goblin Warrior*10/Ogre*3'), record: true,
    metrics: {
      'uses on hits under 7': r => r.events.filter(e => { const m = e.kind === 'react' && /Stone's Endurance \((\d+) →/.exec(e.text); return m && +m[1] < 7; }).length,
      'damage prevented/use': null,     // filled in from the two counters below
      '_prevented': r => r.events.reduce((t, e) => { const m = e.kind === 'react' && /Stone's Endurance \((\d+) → (\d+)\)/.exec(e.text); return t + (m ? m[1] - m[2] : 0); }, 0),
      '_uses': r => r.events.filter(e => e.kind === 'react' && /Stone's Endurance/.test(e.text)).length,
      'uses vs the Ogres': (r, i) => i === 1 ? r.events.filter(e => e.kind === 'react' && /Stone's Endurance/.test(e.text)).length : 0,
    } },
  // ---- casters (step 2): full casters move to v2; Paladins and Rangers (half casters) stay on the old AI ----
  { name: 'C-Brute: Fighter, Barbarian, Wizard, Cleric vs Hill Giant + 2 Ogres', party: ['Fighter', 'Barbarian', 'Wizard', 'Cleric'], day: 'Hill Giant,Ogre*2', record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'C-Swarm: Fighter, Wizard, Cleric, Sorcerer vs 14 Goblin Warriors', party: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'], day: 'Goblin Warrior*14', record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'C-Boss with Legendary Resistance: Fighter, Wizard, Cleric, Bard vs Gladiator (LR 3) + 2 Bandits', party: ['Fighter', 'Wizard', 'Cleric', 'Bard'],
    encounters: () => [{ monsters: [withLR(mon('Gladiator'), 3), mon('Bandit', 2)] }], record: true, spells: true, metrics: Object.assign({ 'control into LR': DUMB_C['control into LR'] }, CASTER_METRICS) },
  { name: 'C-Caster monster: Fighter, Wizard, Cleric, Bard vs 2 Mages (2014 statblock with slots) + 4 Guards', party: ['Fighter', 'Wizard', 'Cleric', 'Bard'],
    encounters: () => [{ monsters: [statblock('mage-2014.txt', 2), mon('Guard', 4)] }], record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'C-Caster monster on v2 (monster side: the Mages and Priests on v1 vs v2; party on v1 both times; lower win = better monsters)', side: 'foes', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'],
    encounters: () => [{ monsters: [statblock('mage-2014.txt', 2), mon('Guard', 3)] }, { monsters: [mon('Priest', 2), mon('Bandit', 4)] }] },
  { name: 'C-Day, slot pacing: Fighter, Wizard, Cleric, Bard: 3 goblins / 2 ogres / Bandit Captain + 5 bandits (short rest before it)', party: ['Fighter', 'Wizard', 'Cleric', 'Bard'],
    encounters: () => [{ monsters: [mon('Goblin Warrior', 3)] }, { monsters: [mon('Ogre', 2)] }, { monsters: [mon('Bandit Captain'), mon('Bandit', 5)], shortRest: true }], record: true, spells: true,
    metrics: Object.assign({ 'slot on fodder': DUMB_C['slot on fodder'] }, CASTER_METRICS) },
  { name: 'C-Long day: Fighter, Warlock (short-rest slots), Wizard (Arcane Recovery), Cleric: gnolls / ogres / rest / gnolls / Hill Giant + ogre', party: ['Fighter', 'Warlock', 'Wizard', 'Cleric'],
    encounters: () => [{ monsters: [mon('Gnoll Warrior', 6)] }, { monsters: [mon('Ogre', 2)] }, { monsters: [mon('Gnoll Warrior', 6)], shortRest: true }, { monsters: [mon('Hill Giant'), mon('Ogre')] }], record: true, metrics: CASTER_METRICS },
  { name: 'C-Cleric (lingering damage): Fighter, Rogue, Cleric, Wizard vs Hill Giant + 2 Ogres', party: ['Fighter', 'Rogue', 'Cleric', 'Wizard'], day: 'Hill Giant,Ogre*2', record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'C-Druid (lingering damage): Fighter, Rogue, Druid, Wizard vs Hill Giant + 2 Ogres', party: ['Fighter', 'Rogue', 'Druid', 'Wizard'], day: 'Hill Giant,Ogre*2', record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'C-Default party (Fighter, Paladin, Cleric, Wizard, Rogue, Bard; the Paladin stays v1) vs hard-day.json', players: () => clone(D.PP), encounters: () => clone(fixture('hard-day.json').encounters), record: true, metrics: CASTER_METRICS },
  { name: "C-Zaki's party (druid, two warlocks, wizard, monk, rogue: all on v2) vs hard-day.json", players: () => clone(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players), encounters: () => clone(fixture('hard-day.json').encounters) },

  // ---- step 2.5 check: lingering zones in long fights ----
  { name: 'L-Long boss (400 HP Troll): Fighter, Rogue, Cleric, Druid', party: ['Fighter', 'Rogue', 'Cleric', 'Druid'], encounters: () => [{ monsters: [withHp(mon('Troll'), 400)] }], record: true, spells: true,
    metrics: { 'SpiritG casts': r => casts(r).filter(c => c.spell === 'Spirit Guardians').length, 'Moonbeam casts': r => casts(r).filter(c => c.spell === 'Moonbeam').length } },

  // ---- caster dumb behaviors (seen with the old AI) ----
  { name: 'DUMB C1: slots spent on foes a cantrip drops, before the last fight (same day as C-Day)', party: ['Fighter', 'Wizard', 'Cleric', 'Bard'],
    encounters: () => [{ monsters: [mon('Goblin Warrior', 3)] }, { monsters: [mon('Ogre', 2)] }, { monsters: [mon('Bandit Captain'), mon('Bandit', 5)] }], record: true,
    metrics: { 'slot on fodder': DUMB_C['slot on fodder'], 'slot lvls': CASTER_METRICS['slot lvls'], 'overkill': CASTER_METRICS.overkill } },
  { name: 'DUMB C2: casters ending turns in melee (Fighter, Wizard, Cleric vs 4 Goblin Warriors + 2 Bugbear Warriors, 20 ft apart)', party: ['Fighter', 'Wizard', 'Cleric'], day: 'Goblin Warrior*4,Bugbear Warrior*2', layout: { gapFt: 20 }, record: true,
    metrics: { 'Wizard turns in melee': DUMB_C['Wizard turns in melee'] } },
  { name: 'DUMB C3: dropping a working concentration spell; stacking control on a disabled foe (Bard, Wizard, Cleric, Fighter: captain + bandits / 2 ogres)', party: ['Fighter', 'Wizard', 'Cleric', 'Bard'],
    day: 'Bandit Captain,Bandit*4/Ogre*2', record: true, metrics: { 'conc dropped': DUMB_C['conc dropped'], 'control on disabled': DUMB_C['control on disabled'] } },
  { name: 'DUMB C4: area spells catching allies (Sorcerer, Barbarian, Fighter, Monk vs 10 Goblin Warriors)', party: ['Sorcerer', 'Barbarian', 'Fighter', 'Monk'], day: 'Goblin Warrior*10', record: true,
    metrics: { 'ally hits': CASTER_METRICS['ally hits'], '_areas': CASTER_METRICS._areas, '_caught': CASTER_METRICS._caught, 'caught/area': null } },
  { name: 'DUMB C5: a Bard with Hypnotic Pattern and a Cleric (Barbarian, Fighter) vs 4 Ogres: dropping the pattern, waking it, catching allies; healing',
    party: ['Cleric', 'Bard', 'Barbarian', 'Fighter'], day: 'Ogre*4', record: true,
    metrics: { 'conc dropped': DUMB_C['conc dropped'], 'pattern woken': DUMB_C['pattern woken'], 'ally hits': CASTER_METRICS['ally hits'], 'heals over half': DUMB_C['heals over half'], 'downed left': DUMB_C['downed left'] } },
  { name: 'DUMB C6: save-or-suck into Legendary Resistance (Bard, Wizard, Cleric, Fighter vs Gladiator (LR 3) + 2 Bandits)', party: ['Fighter', 'Wizard', 'Cleric', 'Bard'],
    encounters: () => [{ monsters: [withLR(mon('Gladiator'), 3), mon('Bandit', 2)] }], record: true, metrics: { 'control into LR': DUMB_C['control into LR'], 'control on disabled': DUMB_C['control on disabled'] } },

  // ---- area vs single target (an Evoker without Sculpt Spells, a Fighter in front; 1 fight to come after this one) ----
  { name: 'A1: Evoker + Fighter vs 1 Ogre', players: () => [evoker(), pc('Fighter')], encounters: () => fights('Ogre/Ogre'), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'A2: Evoker + Fighter vs 6 Goblin Warriors, spread out', players: () => [evoker(), pc('Fighter')], encounters: () => fights('Goblin Warrior*6/Ogre'), layoutFn: goblinsAt(SPREAD), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'A3: Evoker + Fighter vs 6 Goblin Warriors, clustered', players: () => [evoker(), pc('Fighter')], encounters: () => fights('Goblin Warrior*6/Ogre'), layoutFn: goblinsAt(CLUSTER), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'A4: Evoker + Fighter vs 6 clustered Goblin Warriors, the Fighter in among them', players: () => [evoker(), pc('Fighter')], encounters: () => fights('Goblin Warrior*6/Ogre'), layoutFn: goblinsAt(CLUSTER, 'c5-fighter'), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'A5: Evoker + Fighter vs 2 nearly dead goblins (3 HP) + 1 healthy Ogre', players: () => [evoker(), pc('Fighter')], encounters: () => [{ monsters: [withHp(mon('Goblin Warrior', 2), 3), mon('Ogre')] }, { monsters: [mon('Ogre')] }], only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'A6: boss and minions: Evoker + Fighter vs Gladiator + 2 Goblin Warriors', players: () => [evoker(), pc('Fighter')], encounters: () => fights('Gladiator,Goblin Warrior*2/Ogre'), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  { name: 'A7: zone vs burst: Druid (Moonbeam, Call Lightning, Entangle, Thunderwave) + Fighter vs Ogre + 4 Goblin Warriors', players: () => [pc('Druid'), pc('Fighter')], encounters: () => fights('Ogre,Goblin Warrior*4/Ogre'), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
  // ---- hybrids (step 3a): each with a Fighter and a Cleric, a mixed party, all five, undead, a downed ally ----
  ...['Paladin', 'Ranger', 'Artificer', 'Eldritch Knight', 'Arcane Trickster'].map((c, i) => ({ name: `H${i + 1} ${c}, Fighter, Cleric vs 8 Goblin Warriors + Bandit Captain / 3 Ogres / Troll + 2 Ogres`, party: [c, 'Fighter', 'Cleric'], day: 'Goblin Warrior*8,Bandit Captain/Ogre*3/Troll,Ogre*2', record: true, metrics: HYB_METRICS })),
  { name: 'H6 mixed: Paladin, Ranger (hybrids), Wizard, Cleric (full casters), Fighter (martial) vs hard-day.json', party: ['Paladin', 'Ranger', 'Wizard', 'Cleric', 'Fighter'], encounters: () => clone(fixture('hard-day.json').encounters), record: true, metrics: HYB_METRICS },
  { name: 'H7 all five hybrids vs Bandit Captain + 6 Bandits / Hill Giant + 2 Ogres', party: ['Paladin', 'Ranger', 'Artificer', 'Eldritch Knight', 'Arcane Trickster'], day: 'Bandit Captain,Bandit*6/Hill Giant,Ogre*2', record: true, metrics: HYB_METRICS },
  { name: 'H8 Paladin, Fighter, Cleric vs undead: 4 Ghouls + Wight / Mummy + 4 Zombies', party: ['Paladin', 'Fighter', 'Cleric'], day: 'Ghoul*4,Wight/Mummy,Zombie*4', record: true, metrics: HYB_METRICS },
  { name: 'H9 Paladin, Ranger, Rogue (no other healer), the Rogue down as fight 1 starts, vs 2 Ogres + 3 Goblin Warriors / 2 Ogres', party: ['Paladin', 'Ranger', 'Rogue'], day: 'Ogre*2,Goblin Warrior*3/Ogre*2', down: ['Rogue'], record: true, metrics: HYB_METRICS },
  { name: 'A8: area control vs one big target: Bard + Fighter vs Bandit Captain + 4 Bandits', players: () => [pc('Bard'), pc('Fighter')], encounters: () => fights('Bandit Captain,Bandit*4/Ogre'), only0: true, record: true, spells: true, metrics: CASTER_METRICS },
];

/* ---- step 2.6: burn the boss's Legendary Resistance, or race its HP (docs/ai-v2.md) ----
   Arms on the same seeds: without the burn plan (burn.bias 0 = the step 2.5 behavior), with it, and forced (always burns). */
const lrBurned = r => r.events.filter(e => /uses Legendary Resistance/.test(e.text || '')).length;
const saidIn = re => r => r.events.some(e => e.kind === 'intent' && re.test(e.text || '')) ? 1 : 0;
const BURN_METRICS = {
  'LR burned': lrBurned,
  'burn plan': saidIn(/wants the party to burn/),
  'race plan': saidIn(/reckons the party should race/),
  'probes': r => r.events.filter(e => e.kind === 'intent' && / probes .* save with /.test(e.text || '')).length,
  'id rd': r => { let rd = 0; for (const e of r.events) { if (e.kind === 'round') rd = +(/[0-9]+/.exec(e.text) || [0])[0]; if (e.kind === 'intent' && /wants the party to burn/.test(e.text || '')) return rd; } return 0; },
  'slot lvls': r => slotsSpent(r),
  'boss down': r => r.units.filter(u => u.team === 'foes').every(u => { let last; for (const e of r.events) if (e.state && e.state[u.uid]) last = e.state[u.uid]; return last && (last.dead || last.hp <= 0); }) ? 1 : 0,
};
// an adult dragon: LR uses, and the save bonuses (one number for all of them, or wis alone). A level-5 party can't
// survive the real CR 17 dragon (its breath alone is 60 damage on four targets), so its damage is scaled down to DRAGON_DMG
const DRAGON_DMG = 0.35;
const dragon = (lr, saves, hp, dmg) => {
  const m = mon('Adult Red Dragon');
  for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(avgOf(a.dpr) * (dmg || DRAGON_DMG)));
  m.ext.legendaryResistance = lr;
  m.ext.fly = 0; m.ext.hover = false;      // fights on the ground (a flyer out of the martials' reach is a different test)
  m.ext.saves = Object.assign({}, m.ext.saves, saves);
  if (hp) m.hp = hp;
  m.name = 'Adult Red Dragon';
  return m;
};
const avgOf = expr => Tac.avgDice(expr);
const immune = m => { m.ext.condImmune = ['paralyzed', 'incapacitated', 'stunned', 'unconscious', 'charmed', 'frightened', 'restrained', 'blinded', 'prone']; return m; };
const ALL = v => ({ str: v, dex: v, con: v, int: v, wis: v, cha: v });
// the Cleric also has Command (1st level, Wisdom, a cheap effect to burn with); the Wizard has Hideous Laughter and Hold Person
// the Wizard also has a scroll's worth of Hold Monster (a 5th-level slot): Hold Person for any creature, the strong follow-up
const holdMonster = w => {
  const hp = w.ext.spellbook.spells.find(s => s.name === 'Hold Person'), hm = clone(hp);
  hm.name = 'Hold Monster'; hm.level = 5; hm.id = 'c5-wizard-holdmonster'; hm.ext.range = 90; delete hm.ext.targetTypes; delete hm.upcastTargets;
  w.ext.spellbook.spells.push(hm); w.ext.spellbook.slots[4] = 1;
  return w;
};
const clericCmd = () => { const c = pc('Cleric'), cmd = clone(D.CB.find(x => x.name === 'Paladin').ext.spellbook.spells.find(x => x.name === 'Command')); cmd.id = 'c5-cleric-command'; c.ext.spellbook.spells.push(cmd); return c; };
const burnParty = () => [pc('Fighter'), pc('Barbarian'), holdMonster(pc('Wizard')), clericCmd()];
const bigHitters = () => { const a = pc('Fighter'), b = pc('Barbarian'); for (const x of [a, b]) x.actions.forEach(k => { if (k.dpr) k.dpr = k.dpr + ' + 12'; }); return [a, b, holdMonster(pc('Wizard')), clericCmd()]; };
const BURN_SCENARIOS = [
  { name: 'B1: adult dragon, 3 LR, Wisdom -1 (the rest +7); Fighter, Barbarian, Wizard, Cleric', players: burnParty, encounters: () => [{ monsters: [dragon(3, { wis: -1 })] }] },
  { name: 'B2: the same dragon with +14 saves across the board', players: burnParty, encounters: () => [{ monsters: [dragon(3, ALL(14))] }] },
  { name: 'B3: the dragon with 1 LR (Wisdom -1)', players: burnParty, encounters: () => [{ monsters: [dragon(1, { wis: -1 })] }] },
  { name: 'B4: 3 LR, Wisdom -1, but a damage-heavy party (+12 per attack) drops it in about two rounds', players: bigHitters, encounters: () => [{ monsters: [dragon(3, { wis: -1 })] }] },
  { name: 'B5 open: as B1 with the dragon hitting at 0.25 (so a blind party has a fight); the party reads the truth', players: burnParty, know: { party: 'open' }, encounters: () => [{ monsters: [dragon(3, { wis: -1 }, 0, 0.25)] }] },
  { name: 'B5 blind: the same; it can only guess three LR and +2 saves', players: burnParty, know: { party: 'blind' }, encounters: () => [{ monsters: [dragon(3, { wis: -1 }, 0, 0.25)] }] },
  { name: 'B5 learn: the same; it probes the save, counts LR as they go', players: burnParty, know: { party: 'learn' }, encounters: () => [{ monsters: [dragon(3, { wis: -1 }, 0, 0.25)] }] },
  { name: 'B7: the dragon is immune to every condition the party inflicts (Wisdom -1, 3 LR): control is worth nothing, damage is all there is', players: burnParty, encounters: () => [{ monsters: [immune(dragon(3, { wis: -1 }))] }] },
  { name: 'B2 learn: +14 saves, the party learns: it should probe a little, then race', players: burnParty, know: { party: 'learn' }, encounters: () => [{ monsters: [dragon(3, ALL(14))] }] },
  { name: 'B4 learn: damage-heavy party, Wisdom -1: race', players: bigHitters, know: { party: 'learn' }, encounters: () => [{ monsters: [dragon(3, { wis: -1 })] }] },
  { name: 'B8 learn: weak Charisma (-1), the rest +14, but the party burns with Wisdom: race, few slots wasted', players: burnParty, know: { party: 'learn' }, encounters: () => [{ monsters: [dragon(3, Object.assign(ALL(14), { cha: -1 }))] }] },
  { name: 'B9 learn: a day, goblins / ogres / the dragon last (Wisdom -1)', players: burnParty, know: { party: 'learn' }, encounters: () => [{ monsters: [mon('Goblin Warrior', 4)] }, { monsters: [mon('Ogre', 2)] }, { monsters: [dragon(3, { wis: -1 })] }] },
  { name: 'B6: a day, the dragon last (goblins / ogres / dragon, Wisdom -1)', players: burnParty, encounters: () => [{ monsters: [mon('Goblin Warrior', 4)] }, { monsters: [mon('Ogre', 2)] }, { monsters: [dragon(3, { wis: -1 })] }] },
];
function playBurn(sc, N) {
  const noBurn = pl => pl.forEach(p => { p.ext = p.ext || {}; p.ext.aiProfile = { burn: { bias: 0 } }; });
  const forced = pl => pl.forEach(p => { p.ext = p.ext || {}; p.ext.aiProfile = { burn: { bias: 30 } }; });   // always burns when it can: shows what burning costs or wins
  const noProbe = pl => pl.forEach(p => { p.ext = p.ext || {}; p.ext.aiProfile = { burn: { probeBias: 0 } }; });   // learn mode as step 2.6 played it: a doubt in the plan, no probes
  const learn = sc.know && sc.know.party === 'learn';
  const arms = V2ONLY ? [['v2+', null]] : [['v2-', noBurn]].concat(learn ? [['v2o', noProbe]] : [], [['v2+', null], ['v2!', forced]]);
  const cs = Object.assign({ record: true, metrics: BURN_METRICS }, sc);
  console.log('\n' + sc.name);
  console.log('  ' + [pad('AI', 4), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(BURN_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const [label, tw] of arms) console.log(row(label, play(cs, N, tw)));
}

/* ---- step 2.9: does the party cast its strong control when the save looks winnable? (docs/ai-v2.md, Legendary Resistance) ----
   The same fight in open / learn / blind mode, v2 party; run with a filter: node tests/ai-compare.js 200 "^K[0-9]".
   'ctl casts' = Hold Monster / Hold Person / Command / Hideous Laughter / Hypnotic Pattern aimed at a foe, 'first rd' = round of the first
   (0 = never), 'stuns' = the Monk's Stunning Strike attacks. */
const CTL_RE = /: (Hold Monster|Hold Person|Command|Tasha's Hideous Laughter|Hypnotic Pattern)(?: \(L\d\))?,/;
const isCtl = (r, e) => e.kind === 'save' && CTL_RE.test(e.text || '') && teamOf(r, e.uid) === 'party';
const CTL_METRICS = {
  'ctl casts': r => r.events.filter(e => isCtl(r, e)).length,
  'first rd': r => { let rd = 0; for (const e of r.events) { if (e.kind === 'round') rd = +(/[0-9]+/.exec(e.text) || [0])[0]; if (isCtl(r, e)) return rd; } return 0; },
  'LR burned': lrBurned,
  'stuns': r => r.events.filter(e => e.kind === 'attack' && /^Monk → [^:]+: Stunning Strike/.test(e.text || '')).length,
};
const martialParty = () => ['Monk', 'Fighter', 'Rogue', 'Barbarian'].map(pc);
const bardParty = () => [pc('Fighter'), pc('Barbarian'), holdMonster(pc('Wizard')), pc('Bard')];
const CTL_SCENARIOS = [
  { name: 'K1: 2 Hill Giants (Huge, no LR, Wisdom -1); Fighter, Barbarian, Wizard (Hold Monster), Cleric (Command)', players: burnParty, encounters: () => [{ monsters: [mon('Hill Giant', 2)] }] },
  { name: 'K2: dragon with no LR, Wisdom -1 (hits at 0.25)', players: burnParty, encounters: () => [{ monsters: [dragon(0, { wis: -1 }, 0, 0.25)] }] },
  { name: 'K3: dragon with 3 LR, Wisdom -1', players: burnParty, encounters: () => [{ monsters: [dragon(3, { wis: -1 }, 0, 0.25)] }] },
  { name: 'K4: dragon with 3 LR and +14 saves everywhere (hopeless)', players: burnParty, encounters: () => [{ monsters: [dragon(3, ALL(14), 0, 0.25)] }] },
  { name: 'K5: dragon immune to every condition (Wisdom -1, 3 LR)', players: burnParty, encounters: () => [{ monsters: [immune(dragon(3, { wis: -1 }, 0, 0.25))] }] },
  { name: 'K6 martials: Monk, Fighter, Rogue, Barbarian vs 2 Hill Giants (Stunning Strike against Constitution +4)', players: martialParty, encounters: () => [{ monsters: [mon('Hill Giant', 2)] }] },
  { name: 'K7 martials: the same party vs a dragon with 3 LR, Constitution -1', players: martialParty, encounters: () => [{ monsters: [dragon(3, { con: -1 }, 0, 0.25)] }] },
  { name: 'K8: the K2 dragon (no LR, Wisdom -1) with a Bard (Hypnotic Pattern, Hideous Laughter) instead of the Cleric', players: bardParty, encounters: () => [{ monsters: [dragon(0, { wis: -1 }, 0, 0.25)] }] },
  // the threat estimate: where reading strength from what a creature does should work, and where it can't
  { name: 'T1 weak hitter, big HP: the dragon at a quarter damage, no LR', players: burnParty, encounters: () => [{ monsters: [dragon(0, { wis: -1 }, 0, 0.25)] }] },
  { name: 'T2 glass cannon: 2 Gladiators at 1.5 damage, 30 HP', players: burnParty, encounters: () => [{ monsters: [withHp(scaled(mon('Gladiator', 2), 1.5), 30)] }] },
  { name: 'T3 Medium brute: a Gladiator with 250 HP', players: burnParty, encounters: () => [{ monsters: [withHp(mon('Gladiator'), 250)] }] },
  { name: 'T4 swarm: 16 Goblin Warriors', players: burnParty, encounters: () => [{ monsters: [mon('Goblin Warrior', 16)] }] },
  { name: 'T5 boss with minions: a Hill Giant and 6 Goblin Warriors', players: burnParty, encounters: () => [{ monsters: [mon('Hill Giant'), mon('Goblin Warrior', 6)] }] },
];
function playCtl(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('mode', 6), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(CTL_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) console.log(row(mode, play(Object.assign({}, sc, { record: true, metrics: CTL_METRICS, know: { party: mode } }), N)));
}


/* ---- reactions as a layer (step 3b, docs/ai-v2.md): the same fight in open / learn / blind, v2 party; node tests/ai-compare.js 200 "^RC".
   Zaki's own sheets (Eldar: Shield, Counterspell, Silvery Barbs; Tacitus: Uncanny Dodge; Kraax: Deflect Attacks). Run with ENGINE=<an older engine> for the "before". */
const ZAKI = (() => { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'parties', 'zaki-party-level-5.json'), 'utf8')); return j.players || j; })();
const zk = name => { const c = ZAKI.find(x => x.name.indexOf(name) === 0); if (!c) throw new Error('no Zaki sheet ' + name); return clone(c); };
const reactCount = re => r => r.events.filter(e => e.kind === 'react' && re.test(e.text || '')).length;
const REACT_METRICS = {
  'shield': reactCount(/ (casts|uses) Shield/),
  'barbs': reactCount(/Silvery Barbs/),
  'counter': reactCount(/Counterspell/),
  'cut': reactCount(/uses (Uncanny Dodge|Deflect Attacks)/),
  'ready': reactCount(/readied attack/),
  'readies': r => r.events.filter(e => /readies /.test(e.text || '')).length,
  'dodges': r => r.events.filter(e => /Dodg/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
};
const REACT_SCENARIOS = [
  { name: 'RC1 Counterspell: Eldar, Fighter vs 2 Mages', players: () => [zk('Eldar'), pc('Fighter')], encounters: () => fights('Mage*2') },
  { name: 'RC2 Shield: Eldar, Fighter vs 2 Hill Giants + Ogre', players: () => [zk('Eldar'), pc('Fighter')], encounters: () => fights('Hill Giant*2,Ogre') },
  { name: 'RC3 Uncanny Dodge: Tacitus, Fighter, Cleric vs 2 Gladiators', players: () => [zk('Tacitus'), pc('Fighter'), pc('Cleric')], encounters: () => fights('Gladiator*2') },
  { name: 'RC4 Deflect Attacks: Kraax, Fighter vs 4 Manticores (spikes)', players: () => [zk('Kraax'), pc('Fighter')], encounters: () => fights('Manticore*4') },
  { name: 'RC5 Ready: Kraax, Tacitus, Fighter vs Young Green Dragon, 30 ft apart', players: () => [zk('Kraax'), zk('Tacitus'), pc('Fighter')], encounters: () => fights('Young Green Dragon'), layout: { gapFt: 30 } },
  { name: 'RC5b Ready: Kraax, Fighter vs 2 Wyverns, 30 ft apart', players: () => [zk('Kraax'), pc('Fighter')], encounters: () => fights('Wyvern*2'), layout: { gapFt: 30 } },
  { name: "RC6 Zaki's party on hard-day.json", players: () => ZAKI.map(clone), encounters: () => clone(fixture('hard-day.json').encounters) },
  { name: "RC7 Zaki's party: goblins / ogres + mage / Young Green Dragon", players: () => ZAKI.map(clone), encounters: () => fights('Goblin Warrior*6/Ogre*2,Mage/Young Green Dragon') },
];
function playReact(sc, N) {
  console.log(String.fromCharCode(10) + sc.name);
  console.log('  ' + [pad('mode', 6), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(REACT_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) console.log(row(mode, play(Object.assign({}, sc, { record: true, metrics: REACT_METRICS, know: { party: mode } }), N)));
}

/* ---- removed from the fight (docs/ai-v2.md "Removed from the fight"): Banishment, Maze, 2014 Plane Shift; node tests/ai-compare.js 200 "^BAN".
   Arms on the same seeds: the caster without the spell (its slot kept: 'none') and with it ('with'); Plane Shift also under the default 2024
   rule ('2024': in the book, never usable). Run with ENGINE=<an older engine> for the "before" (Banishment as an Incapacitated debuff). */
const SD_ = load(['js/spell-data.js']).SpellData;
const giveSpell = (c, name) => {
  const sb = c.ext.spellbook, dc = Number((sb.spells.find(s => s.type === 'debuff' && s.saveDC) || sb.spells.find(s => s.useSaves) || {}).saveDC || (sb.spells.find(s => s.useSaves) || {}).toHit || 13);
  const a = Parser._internals.spellAction(name, SD_[name], { dc, atk: dc - 8, mod: 3, lvl: 9, cantripDice: 2 }, { level: SD_[name].L });
  a.id = c.id + '-' + name.replace(/\W/g, ''); sb.spells.push(a); sb.slots[SD_[name].L - 1] = (sb.slots[SD_[name].L - 1] || 0) + 1;
  return c;
};
const slotOnly = (c, L) => { c.ext.spellbook.slots[L - 1] = (c.ext.spellbook.slots[L - 1] || 0) + 1; return c; };   // the same slot, no removal spell
const awayEv = (r, re) => r.events.filter(e => e.kind === 'effect' && re.test(e.text || '')).length;
const BAN_METRICS = {
  'casts': r => r.events.filter(e => e.kind === 'save' && /: (Banishment|Maze|Plane Shift)( \(L\d\))?, /.test(e.text || '') && teamOf(r, e.uid) === 'party').length + r.events.filter(e => e.kind === 'attack' && /: Plane Shift, melee spell attack/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'removed': r => awayEv(r, /is banished to a harmless demiplane|vanishes into a labyrinthine demiplane/),
  'gone': r => r.events.filter(e => e.kind === 'flee' && /for good/.test(e.text || '')).length,
  'back': r => awayEv(r, / reappears/),
  'waits': r => r.events.filter(e => e.kind === 'wait').length,
  'LR burned': lrBurned,
  'pc away': r => r.events.filter(e => e.kind === 'effect' && /is banished to|vanishes into a labyrinthine/.test(e.text || '') && teamOf(r, e.target) === 'party').length,
};
const banCleric = spell => () => [pc('Fighter'), pc('Barbarian'), pc('Wizard'), spell ? giveSpell(pc('Cleric'), spell) : slotOnly(pc('Cleric'), 4)];
const mazeWizard = maze => () => [pc('Fighter'), pc('Barbarian'), maze ? giveSpell(pc('Wizard'), 'maze') : slotOnly(pc('Wizard'), 8), pc('Cleric')];
const psCleric = ps => () => [pc('Fighter'), pc('Barbarian'), pc('Wizard'), ps ? giveSpell(pc('Cleric'), 'plane shift') : slotOnly(pc('Cleric'), 7)];
// a 2014-style Mage that acts early and lasts (150 HP, initiative +10), with one Banishment (a 4th-level slot)
const banisherMage = () => { const m = statblock('mage-2014.txt'); m.name = 'Banisher Mage'; m.id = 'banisher-mage'; m.hp = 150; m.ext.initBonus = 10; giveSpell(m, 'banishment'); m.ext.spellbook.spells.forEach((x, i) => { x.id = 'bm-s' + i; }); return m; };
const BAN_SCENARIOS = [
  { name: 'BAN1 Banishment: 2 Hill Giants + 4 Goblin Warriors (a big hitter away while the rest fall)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => fights('Hill Giant*2,Goblin Warrior*4') },
  { name: 'BAN2 Banishment: 2 Air Elementals + 2 Ogres (an elemental: gone for good once the rest are down)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => fights('Air Elemental*2,Ogre*2') },
  { name: 'BAN3 Banishment: a lone Air Elemental, no LR (the party waits the minute out)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => fights('Air Elemental') },
  { name: 'BAN4 Banishment: the lone Air Elemental with 3 LR (a poor target)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => [{ monsters: [withLR(mon('Air Elemental'), 3)] }] },
  { name: 'BAN5 Banishment: a lone Hill Giant (it comes back unchanged: not worth a slot)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => fights('Hill Giant') },
  { name: 'BAN6 Banishment: 3 Hill Giants (one away while the others fall)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => fights('Hill Giant*3') },
  { name: 'BAN7 Maze: the Wizard (an 8th-level slot) vs 3 Hill Giants (Int 5: no way out)', arms: [['none', mazeWizard()], ['with', mazeWizard(true)]], encounters: () => fights('Hill Giant*3') },
  { name: 'BAN8 Plane Shift (2014 rule): the Cleric (a 7th-level slot) vs 3 Hill Giants', arms: [['none', psCleric()], ['2024', psCleric(true)], ['2014', psCleric(true), { planeShift: '2014' }]], encounters: () => fights('Hill Giant*3') },
  { name: 'BAN9 foes banish: a 2014 Mage with Banishment + 2 Ogres vs the default party', arms: [['with', () => clone(D.PP)]], encounters: () => [{ monsters: [banisherMage(), mon('Ogre', 2)] }] },
  { name: 'BAN10 a day: goblins / ogres / Air Elemental + Hill Giant (Banishment kept for the last fight?)', arms: [['none', banCleric()], ['with', banCleric('banishment')]], encounters: () => fights('Goblin Warrior*6/Ogre*2/Air Elemental,Hill Giant') },
];
// harder twins (HARDER): BAN3-5 won every day at 100 percent
twin(BAN_SCENARIOS, 'BAN3', { foes: 3 }, '3 times the foes');
twin(BAN_SCENARIOS, 'BAN4', { foes: 3 }, '3 times the foes');
twin(BAN_SCENARIOS, 'BAN5', { foes: 4 }, '4 times the foes');
function playBan(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 11), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(BAN_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    for (const [label, players, rules] of sc.arms) console.log(row(pad(mode + ' ' + label, 11), play(Object.assign({}, sc, { players, rules, record: true, metrics: BAN_METRICS, know: { party: mode } }), N)));
}

/* ---- summons and companions (docs/ai-v2.md "Summons and companions"): node tests/ai-compare.js 200 '^SUM'. Arms on the same seeds: the caster
   with the slot but not the spell ('none') and with it ('with'); the Artillerist with the cannon as a creature ('creature') or the old
   at-will strike behind a buff ('strike'); a Hunter against a Beast Master; Banishment on a summoning foe. AI_SUMMON='{"value":1.5}' sweeps the weights. */
const SUM_METRICS = {
  'casts': r => r.events.filter(e => e.kind === 'summon' && teamOf(r, e.uid) === 'party').length,
  'foe casts': r => r.events.filter(e => e.kind === 'summon' && teamOf(r, e.uid) === 'foes').length,
  'sum dealt': r => { const own = new Set(r.units.filter(u => u.owner && u.team === 'party').map(u => u.uid)); return r.events.reduce((t, e) => t + (e.kind === 'attack' && own.has(e.uid) ? +e.dmg || 0 : 0), 0); },
  'sum lost': r => r.events.filter(e => (e.kind === 'flee' && /vanishes \(.*(loses concentration|knocked out|slain)/.test(e.text || '')) || (e.kind === 'death' && /drops to 0 HP and disappears/.test(e.text || ''))).filter(e => teamOf(r, e.uid) === 'party').length,
  'cmds': r => r.events.filter(e => e.kind === 'buff' && / commands /.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'banished': r => r.events.filter(e => e.kind === 'effect' && /is banished to a harmless demiplane/.test(e.text || '')).length,
};
const sumParty = (caster, spell, L) => () => [pc('Fighter'), pc('Rogue'), spell ? giveSpell(pc(caster), spell) : slotOnly(pc(caster), L)];
// the Artillerist as it was before phase 7: create + one Force Ballista as a bonus action (1/long rest), then an at-will Force Ballista behind the buff
const strikeArtificer = () => {
  const c = pc('Artificer');
  c.actions = c.actions.filter(a => !(a.ext && a.ext.summon)).map(a => a.name === 'Force Ballista' ? Object.assign({}, a, { ext: Object.assign({}, a.ext, { wtSkip: false, requiresBuff: 'c5-artificer-cannon' }) }) : a);
  c.actions.unshift({ id: 'c5-artificer-old', name: 'Eldritch Cannon (create) + Force Ballista', actionSlot: 1, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', targets: 1, type: 'atk', dpr: '2d8', toHit: 7, target: 'enemy with least HP',
    ext: { range: 120, damageType: 'force', magical: true, onHit: { push: 5 }, grantsBuff: { id: 'c5-artificer-cannon', name: 'Eldritch Cannon' } } });
  return c;
};
// a foe that summons: a 2014 Mage with Summon Undead (a 3rd-level slot) or without it (the slot kept)
const summonerMage = spell => () => { const m = statblock('mage-2014.txt'); m.name = 'Summoner Mage'; m.id = 'summoner-mage' + (spell ? '' : '-none'); if (spell) giveSpell(m, spell); else slotOnly(m, 3); m.ext.spellbook.spells.forEach((x, i) => { x.id = m.id + '-s' + i; }); return m; };
const SUM_SCENARIOS = [
  { name: 'SUM1 Summon Beast: the Druid, Fighter, Rogue vs 3 Ogres / Hill Giant + Ogre', arms: [['none', sumParty('Druid', null, 2)], ['with', sumParty('Druid', 'summon beast')]], encounters: () => fights('Ogre*3/Hill Giant,Ogre') },
  { name: 'SUM2 Summon Undead (ranged spirit): the Wizard, Fighter, Rogue vs 2 Hill Giants / 3 Ogres', arms: [['none', sumParty('Wizard', null, 3)], ['with', sumParty('Wizard', 'summon undead')]], encounters: () => fights('Hill Giant*2/Ogre*3') },
  { name: 'SUM3 Summon Fey: the Druid, Fighter, Rogue vs Bandit Captain + 6 Bandits / 3 Ogres', arms: [['none', sumParty('Druid', null, 3)], ['with', sumParty('Druid', 'summon fey')]], encounters: () => fights('Bandit Captain,Bandit*6/Ogre*3') },
  { name: 'SUM4 Summon Elemental (a 4th-level slot): the Wizard, Fighter, Rogue vs 10 Gnoll Warriors / Troll + Ogre', arms: [['none', sumParty('Wizard', null, 4)], ['with', sumParty('Wizard', 'summon elemental')]], encounters: () => fights('Gnoll Warrior*10/Troll,Ogre') },
  { name: 'SUM5 the Artillerist\'s cannon: Artificer, Fighter, Cleric vs 8 Goblin Warriors + Bandit Captain / 3 Ogres / Troll + 2 Ogres', arms: [['strike', () => [strikeArtificer(), pc('Fighter'), pc('Cleric')]], ['creature', () => [pc('Artificer'), pc('Fighter'), pc('Cleric')]]], encounters: () => fights('Goblin Warrior*8,Bandit Captain/Ogre*3/Troll,Ogre*2') },
  { name: 'SUM6 a Hunter or a Beast Master, Fighter, Cleric vs 8 Goblin Warriors + Bandit Captain / 3 Ogres / Troll + 2 Ogres', arms: [['hunter', () => [pc('Ranger'), pc('Fighter'), pc('Cleric')]], ['beast', () => [pc('Beast Master'), pc('Fighter'), pc('Cleric')]]], encounters: () => fights('Goblin Warrior*8,Bandit Captain/Ogre*3/Troll,Ogre*2') },
  { name: 'SUM7 foes summon: a 2014 Mage with Summon Undead + 2 Ogres vs the default party', arms: [['none', () => clone(D.PP), null, summonerMage(null)], ['with', () => clone(D.PP), null, summonerMage('summon undead')]] },
  { name: 'SUM8 Banishment against a summoner: a 2014 Mage with Summon Fey + 2 Ogres vs Fighter, Barbarian, Wizard, Cleric (with or without Banishment)', arms: [['none', banCleric(), null, summonerMage('summon fey')], ['with', banCleric('banishment'), null, summonerMage('summon fey')]] },
];
function playSum(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 13), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(SUM_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    for (const [label, players, rules, foe] of sc.arms) {
      const encounters = foe ? () => [{ monsters: [foe(), mon('Ogre', 2)] }] : sc.encounters;
      console.log(row(pad(mode + ' ' + label, 13), play(Object.assign({}, sc, { players, rules, encounters, record: true, metrics: SUM_METRICS, know: { party: mode } }), N)));
    }
}

/* ---- magic items (docs/ai-v2.md "Magic items"): node tests/ai-compare.js 200 '^ITEM'. The same party on the same seeds without items
   ('none') and with them ('items', given by the sheet reader's applyItems); 'flat' also reads a resistance potion the old way (w.resistTyped 0). */
const SR = load(['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']).SheetReader;
const withItems = (c, names) => {
  const sp = (c.ext.spellbook && c.ext.spellbook.spells) || [], save = sp.find(s => s.useSaves) || sp.find(s => s.type === 'debuff' && s.saveDC < 99), atk = sp.find(s => s.type === 'atk' && !s.useSaves && s.toHit < 50);
  const dc = save ? (save.useSaves ? save.toHit : save.saveDC) : 13, spell = { dc, atk: atk ? atk.toHit : dc - 8, mod: dc - 11, cantripDice: 2 };
  const its = SR.itemsOf(names, [c.class.type]);
  SR.applyItems(c, its.active, { classes: [c.class.type], spell, counted: {}, riders: true, unarmored: !!c.ext.unarmored, shield: false });
  return c;
};
const flameTongue = c => { c.actions.forEach(a => { if (/^Longsword/.test(a.name) || /^Action Surge/.test(a.name)) a.name = a.name.replace(/^Longsword/, 'Flame Tongue Longsword').replace(/^Action Surge/, 'Flame Tongue Action Surge'); }); return c; };
const ITEM_PARTY = items => () => {
  const p = ['Fighter', 'Barbarian', 'Wizard', 'Cleric'].map(pc);
  if (!items) return p;
  withItems(flameTongue(p[0]), ['Flame Tongue Longsword', 'Cloak of Protection', 'Potion of Heroism']);
  withItems(p[1], ['Ring of Protection', 'Potion of Fire Resistance', 'Potion of Invulnerability']);
  withItems(p[2], ['Wand of Fireballs', 'Wand of Web', 'Cloak of Protection', 'Spell Scroll (Lightning Bolt)', 'Potion of Fire Resistance']);
  withItems(p[3], ['Staff of Healing', 'Amulet of the Devout +1', 'Stone of Good Luck', 'Potion of Fire Resistance']);
  return p;
};
const ITEM_METRICS = {
  'wand': r => r.events.filter(e => /\(Wand of /.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'staff': r => r.events.filter(e => /\(Staff of /.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'scroll': r => r.events.filter(e => /\(Spell Scroll/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'resist': r => r.events.filter(e => e.kind === 'buff' && /Potion of Fire Resistance/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'potion': r => r.events.filter(e => e.kind === 'buff' && /Potion of (Heroism|Invulnerability)/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
};   // wand / staff / scroll: log lines naming the item (a Fireball's save lines each count); resist / potion: drinks
const ITEM_SCENARIOS = [
  { name: 'ITEM1 a day: goblins / ogres / Young Green Dragon', encounters: () => fights('Goblin Warrior*8/Ogre*3/Young Green Dragon') },
  { name: 'ITEM2 a fire foe: a Chimera and 2 Ogres (resistance potions are worth drinking)', encounters: () => fights('Chimera,Ogre*2') },
  { name: 'ITEM3 no fire: 4 Ogres (resistance potions are not)', encounters: () => fights('Ogre*4') },
  { name: 'ITEM4 the hard day (hard-day.json)', encounters: () => clone(fixture('hard-day.json').encounters) },
];
/* ---- magic items 2 (docs/ai-v2.md "Magic items 2"): node tests/ai-compare.js 200 '^ITEM[5-9]'. Items given by hand (SheetReader.giveItem) to the same party on the
   same seeds. ITEM5: the wizard's wands with and without the extra-charge actions ('single'), the fighter's Necklace of Fireballs; ITEM6: Potion and Boots of Speed;
   ITEM7/ITEM8: Dragon Slayer against a dragon, Giant Slayer against giants (and the slayer sword against what it does not slay: ITEM9). */
const give = (c, names) => { names.forEach(n => { const r = SR.giveItem(c, n); if (!r.ok) throw new Error(n + ': ' + r.note); }); return c; };
const ITEM2_METRICS = {
  'upcast': r => r.events.filter(e => e.kind !== 'turn' && /, [2-5] (charges|beads)\)/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'speed': r => r.events.filter(e => e.kind === 'buff' && /(Potion|Boots) of Speed/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'slay': r => r.events.filter(e => /\+ (Dragon|Giant) Slayer/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
};
const party4 = () => ['Fighter', 'Barbarian', 'Wizard', 'Cleric'].map(pc);
const upParty = single => () => { const p = party4(); give(p[2], ['Wand of Fireballs', 'Wand of Magic Missiles']); give(p[0], ['Necklace of Fireballs (7 beads)']);
  if (single) p.forEach(c => { c.actions = c.actions.filter(a => !/, [2-5] (charges|beads)\)/.test(a.name)); }); return p; };
const speedParty = on => () => { const p = party4(); if (on) { give(p[0], ['Potion of Speed']); give(p[1], ['Boots of Speed']); give(p[3], ['Potion of Speed']); } return p; };
const slayParty = (on, item) => () => { const p = party4(); if (on) give(p[0], [item]); return p; };
const ITEM2_SCENARIOS = [
  { name: 'ITEM5 wands and a necklace: Ogres and a Young Green Dragon (single = one charge, one bead at a time)', encounters: () => fights('Ogre*4/Young Green Dragon'), arms: [['single', upParty(true)], ['upcast', upParty(false)]] },
  { name: 'ITEM5b the same on the hard day', encounters: () => clone(fixture('hard-day.json').encounters), arms: [['single', upParty(true)], ['upcast', upParty(false)]] },
  { name: 'ITEM6 speed: goblins / ogres / Young Green Dragon', encounters: () => fights('Goblin Warrior*8/Ogre*3/Young Green Dragon'), arms: [['none', speedParty(false)], ['speed', speedParty(true)]] },
  { name: 'ITEM6b speed on the hard day', encounters: () => clone(fixture('hard-day.json').encounters), arms: [['none', speedParty(false)], ['speed', speedParty(true)]] },
  { name: 'ITEM7 a Young Green Dragon (Dragon Slayer)', encounters: () => fights('Young Green Dragon'), arms: [['none', slayParty(false)], ['slayer', slayParty(true, 'Dragon Slayer')]] },
  { name: 'ITEM8 two Hill Giants (Giant Slayer)', encounters: () => fights('Hill Giant*2'), arms: [['none', slayParty(false)], ['slayer', slayParty(true, 'Giant Slayer')]] },
  { name: 'ITEM9 4 Ogres (a Dragon Slayer slays nothing here)', encounters: () => fights('Ogre*4'), arms: [['none', slayParty(false)], ['slayer', slayParty(true, 'Dragon Slayer')]] },
];
// harder twins (HARDER): ITEM2 and 3 won every day at 100 percent; the items row now shows against the plain one
twin(ITEM_SCENARIOS, 'ITEM2', { foes: 2.5 }, '2.5 times the foes');
twin(ITEM_SCENARIOS, 'ITEM3', { foes: 3 }, '3 times the foes');
function playItem(sc, N) {
  console.log('\n' + sc.name);
  const M = sc.arms ? ITEM2_METRICS : ITEM_METRICS;
  console.log('  ' + [pad('arm', 11), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(M).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  const flat = mk => () => mk().map(p => { const s = p.ext.aiProfile, b = typeof s === 'string' ? { base: s } : Object.assign({ base: 'balanced' }, s); b.w = Object.assign({}, b.w, { resistTyped: 0 }); p.ext.aiProfile = b; return p; });
  const arms = sc.arms || [['none', ITEM_PARTY(false)], ['items', ITEM_PARTY(true)], ['flat', flat(ITEM_PARTY(true))]];
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    for (const [label, players] of arms) console.log(row(pad(mode + ' ' + label, 11), play(Object.assign({}, sc, { players, record: true, metrics: M, know: { party: mode } }), N)));
}

/* ---- Phase 9 features (docs/ai-v2.md "Phase 9"): node tests/ai-compare.js 200 '^FEAT'. Five sheets read by the sheet reader, the same seeds,
   'plain' (the feature lines replaced by a list naming only Extra Attack, so nothing in the catalog applies) against 'features' (feats, styles, auras, maneuvers…) */
const FEAT_SHEETS = [
  ['Garran', 'Level 5 Human Fighter (Battle Master)', 'Armor Class 18   Hit Points 49   Speed 30 ft.', 'STR 18 (+4)  DEX 12 (+1)  CON 16 (+3)  INT 10 (+0)  WIS 12 (+1)  CHA 8 (-1)', 'Saving Throws: Str +7, Con +6', 'Attacks', 'Greatsword | +7 | 2d6+4 slashing', 'Heavy Crossbow | +4 | 1d10+1 piercing',
    ['Fighting Style: Great Weapon Fighting', 'Features: Second Wind, Action Surge, Extra Attack, Combat Superiority', 'Maneuvers: Trip Attack, Menacing Attack, Riposte', 'Feats: Great Weapon Master']],
  ['Aldric', 'Level 6 Human Paladin (Oath of Devotion)', 'Armor Class 18   Hit Points 58   Speed 30 ft.', 'STR 18 (+4)  DEX 10 (+0)  CON 16 (+3)  INT 8 (-1)  WIS 10 (+0)  CHA 16 (+3)', 'Saving Throws: Wis +3, Cha +6', 'Spell Save DC 14   Spell Attack +6', 'Attacks', 'Glaive | +7 | 1d10+4 slashing', 'Spells: Bless, Shield of Faith, Aid, Cure Wounds',
    ['Fighting Style: Great Weapon Fighting', 'Features: Lay on Hands, Divine Smite, Extra Attack, Aura of Protection', 'Feats: Polearm Master']],
  ['Hrothgar', 'Level 6 Dwarf Barbarian (Path of the Ancestral Guardian)', 'Armor Class 16   Hit Points 67   Speed 40 ft.', 'STR 18 (+4)  DEX 14 (+2)  CON 16 (+3)  INT 8 (-1)  WIS 12 (+1)  CHA 10 (+0)', 'Saving Throws: Str +7, Con +6', 'Attacks', 'Greataxe | +7 | 1d12+4 slashing',
    ['Features: Rage, Reckless Attack, Danger Sense, Extra Attack, Ancestral Protectors, Spirit Shield', 'Feats: Sentinel']],
  ['Maelis', 'Level 5 Human Cleric (Life Domain)', 'Armor Class 18   Hit Points 38   Speed 30 ft.', 'STR 14 (+2)  DEX 10 (+0)  CON 14 (+2)  INT 10 (+0)  WIS 18 (+4)  CHA 12 (+1)', 'Saving Throws: Wis +7, Cha +4', 'Spell Save DC 15   Spell Attack +7', 'Attacks', 'Mace | +5 | 1d6+2 bludgeoning', 'Spells: Sacred Flame, Bless, Cure Wounds, Healing Word, Guiding Bolt, Spiritual Weapon, Spirit Guardians',
    ['Features: Turn Undead, Channel Divinity', 'Feats: Heavy Armor Master']],
  ['Vex', 'Level 5 Halfling Rogue (Thief)', 'Armor Class 15   Hit Points 33   Speed 30 ft.', 'STR 8 (-1)  DEX 18 (+4)  CON 12 (+1)  INT 12 (+1)  WIS 12 (+1)  CHA 14 (+2)', 'Saving Throws: Dex +7, Int +4', 'Attacks', 'Shortsword | +7 | 1d6+4 piercing', 'Dagger | +7 | 1d4+4 piercing',
    ['Features: Sneak Attack, Cunning Action, Uncanny Dodge', 'Species Traits: Brave, Luck']],
];
const FEAT_PARTY = on => () => FEAT_SHEETS.map((s, i) => {
  const lines = s.slice(0, -1).concat(on ? s[s.length - 1] : ['Features: Extra Attack']);
  const c = SR.read(lines.join('\n'), { id: 'feat' + i }).player;
  c.id = 'feat' + i; return c;
});
const FEAT_METRICS = {
  'hew': r => r.events.filter(e => /hews on/.test(e.text || '')).length,
  'manv': r => r.events.filter(e => /\+ (Trip Attack|Menacing Attack)|ripostes/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'sentnl': r => r.events.filter(e => /Sentinel/.test(e.text || '')).length,
  'shield': r => r.events.filter(e => /Spirit Shield|Interception/.test(e.text || '')).length,
  'turned': r => r.events.filter(e => /Turn Undead/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  'offhd': r => r.events.filter(e => /off-hand|butt \(Polearm/.test(e.text || '')).length,
};
const FEAT_SCENARIOS = [
  { name: 'FEAT1 brutes: 4 Ogres and a Hill Giant', encounters: () => fights('Ogre*4,Hill Giant') },
  { name: 'FEAT2 undead: 6 Zombies, 2 Ghouls and a Wight', encounters: () => fights('Zombie*6,Ghoul*2,Wight') },
  { name: 'FEAT3 casters: 2 Mages and 4 Bandits', encounters: () => fights('Mage*2,Bandit*4') },
  { name: 'FEAT4 the hard day (hard-day.json)', encounters: () => clone(fixture('hard-day.json').encounters) },
];
// harder twins (HARDER): FEAT1 and 2 won every day at 100 percent
twin(FEAT_SCENARIOS, 'FEAT1', { foes: 2 }, 'twice the foes');
twin(FEAT_SCENARIOS, 'FEAT2', { foes: 4 }, '4 times the foes');
function playFeat(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 15), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(FEAT_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    for (const [label, players] of [['plain', FEAT_PARTY(false)], ['features', FEAT_PARTY(true)]]) console.log(row(pad(mode + ' ' + label, 15), play(Object.assign({}, sc, { players, record: true, metrics: FEAT_METRICS, know: { party: mode } }), N)));
}

/* ---- Phase 15 (docs/ai-v2.md "Phase 15", step 10): node tests/ai-compare.js 200 '^L20'. The twelve level-20 sheets of tests/sheets/high in
   three parties of four against the SRD's top monsters; one row per knowledge mode, with how often the high-level features fire */
const HIGH_SHEET = n => { const c = SR.read(fs.readFileSync(path.join(__dirname, 'sheets', 'high', n + '-20.txt'), 'utf8'), { id: 'l20' + n }).player; c.id = 'l20' + n; return c; };
const L20_METRICS = {
  'capst': r => r.events.filter(e => /Avenging Angel|Holy Nimbus|Living Legend|Elder Champion|Arcane Apotheosis|Archdruid|Primal Champion/.test(e.text || '')).length,
  'sure': r => r.events.filter(e => /miss becomes a hit/.test(e.text || '')).length,
  'brutal': r => r.events.filter(e => /Brutal Strike/.test(e.text || '')).length,
  'over': r => r.events.filter(e => /overchannels/.test(e.text || '')).length,
};
const L20_SCENARIOS = [
  { name: 'L20A fighter, paladin, cleric, wizard: a Lich and an Adult Red Dragon', party: ['fighter', 'paladin', 'cleric', 'wizard'], encounters: () => fights('Lich,Adult Red Dragon') },
  { name: 'L20B barbarian, rogue, druid, sorcerer: a Lich and an Adult Red Dragon', party: ['barbarian', 'rogue', 'druid', 'sorcerer'], encounters: () => fights('Lich,Adult Red Dragon') },
  { name: 'L20C monk, ranger, bard, warlock: a Lich and an Adult Red Dragon', party: ['monk', 'ranger', 'bard', 'warlock'], encounters: () => fights('Lich,Adult Red Dragon') },
];
function playL20(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 11), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(L20_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    console.log(row(pad(mode, 11), play(Object.assign({}, sc, { players: () => sc.party.map(HIGH_SHEET), record: true, metrics: L20_METRICS, know: { party: mode } }), N)));
}

/* ---- downed allies (step 2.12) ---- */
// a limited-use healing potion as the sheet reader builds it
const withPotions = (p, n) => {
  p.ext = Object.assign({}, p.ext, { resources: Object.assign({}, p.ext && p.ext.resources, { 'Potion of Healing': { uses: n, reset: 'lr' } }) });
  p.actions.push({ id: p.id + '-potion', name: 'Potion of Healing', actionSlot: 1, freq: 'at will', condition: 'ally under half HP', targets: 1, type: 'heal', amount: '2d4 + 2', target: 'ally with the least HP', ext: { range: 5, resource: 'Potion of Healing', potion: true } });
  return p;
};
const zaki = () => clone(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
// DOWN_NOW: the names knocked to 0 HP as the day's first fight starts ('Wizard:2' also gives it two death-save failures)
let DOWN_NOW = null, KILL_NOW = null;     // KILL_NOW: the same, dead
const realTurn = Tac.Sim.prototype.turn;
Tac.Sim.prototype.turn = function (u) {
  if (DOWN_NOW && this.fightNo === 0 && !this._downDone) {
    this._downDone = true;
    for (const o of this.units) for (const n of DOWN_NOW) { const [nm, f] = n.split(':'); if (o.team === 'party' && o.name.indexOf(nm) === 0) { this.downPC(o); o.deathF = +f || 0; } }
  }
  if (KILL_NOW && this.fightNo === 0 && !this._killDone) {
    this._killDone = true;
    for (const o of this.units) if (o.team === 'party' && KILL_NOW.some(n => o.name.indexOf(n) === 0)) this.kill(o, null, 'scenario');
  }
  return realTurn.call(this, u);
};
// the party's front line at (14,7), n foes of one kind round it
const around = (name, n, who) => encs => {
  const m = encs[0].monsters.find(x => x.name === name), pos = {}, ring = [[15, 7], [15, 6], [15, 8], [13, 6], [13, 8], [14, 6], [14, 8]];
  for (let i = 0; i < n; i++) pos['foes|' + m.id + '|' + i] = { x: ring[i][0], y: ring[i][1] };
  pos['party|' + who + '|0'] = { x: 14, y: 7 };
  return { 0: { gapFt: 30, positions: pos } };
};
const potionRogue = () => withPotions(pc('Rogue'), 2);
const DOWN_SCENARIOS = [
  { name: 'D1 healer, downed Fighter: Cleric, Wizard, Rogue (Fighter down) vs Hill Giant + 3 Ogres', party: ['Fighter', 'Cleric', 'Wizard', 'Rogue'], day: 'Hill Giant,Ogre*3', down: ['Fighter'] },
  { name: 'D2 downed Fighter beside 3 Gnoll Warriors: Cleric, Wizard, Rogue vs 20 Gnoll Warriors', party: ['Fighter', 'Cleric', 'Wizard', 'Rogue'], day: 'Gnoll Warrior*20', down: ['Fighter'], layoutFn: around('Gnoll Warrior', 3, 'c5-fighter') },
  { name: 'D3 downed healer: Cleric down; Bard, Fighter, Rogue (2 potions) vs 2 Hill Giants + 2 Ogres', players: () => [pc('Cleric'), pc('Bard'), pc('Fighter'), potionRogue()], encounters: () => fights('Hill Giant*2,Ogre*2'), down: ['Cleric'] },
  { name: 'D4 two downed: Fighter and Barbarian down; Cleric, Bard, Wizard vs 2 Hill Giants + 3 Ogres', party: ['Fighter', 'Barbarian', 'Cleric', 'Bard', 'Wizard'], day: 'Hill Giant*2,Ogre*3', down: ['Fighter', 'Barbarian'] },
  { name: 'D5 potions only: Fighter down; Rogue (2 potions), Monk, Barbarian vs 2 Hill Giants + 3 Ogres', players: () => [pc('Fighter'), potionRogue(), pc('Monk'), pc('Barbarian')], encounters: () => fights('Hill Giant*2,Ogre*3'), down: ['Fighter'] },
  { name: 'D6 a day: downed Fighter in fight 1; Cleric, Bard, Rogue vs 10 goblins / Hill Giant + 3 Ogres / 2 Bandit Captains + 10 Bandits', party: ['Fighter', 'Cleric', 'Bard', 'Rogue'], day: 'Goblin Warrior*10/Hill Giant,Ogre*3/Bandit Captain*2,Bandit*10', down: ['Fighter'] },
  { name: "D7 Zaki's party, Kraax down, vs 2 Hill Giants + 4 Ogres + 6 Gnoll Warriors", players: zaki, encounters: () => fights('Hill Giant*2,Ogre*4,Gnoll Warrior*6'), down: ['Kraax'] },
  { name: "D8 Zaki's party, Faithwalker down, vs 2 Hill Giants + 4 Ogres + 6 Gnoll Warriors", players: zaki, encounters: () => fights('Hill Giant*2,Ogre*4,Gnoll Warrior*6'), down: ['Faithwalker'] },
  { name: "D9 Zaki's party vs hard-day.json", players: zaki, encounters: () => clone(fixture('hard-day.json').encounters) },
  { name: 'D10 two downed, the Wizard at two failures, the Fighter at none; Cleric, Bard, Rogue vs 2 Hill Giants + 3 Ogres', party: ['Fighter', 'Wizard', 'Cleric', 'Bard', 'Rogue'], day: 'Hill Giant*2,Ogre*3', down: ['Fighter', 'Wizard:2'] },
  { name: 'D11 the same, the Fighter at two failures, the Wizard at none', party: ['Fighter', 'Wizard', 'Cleric', 'Bard', 'Rogue'], day: 'Hill Giant*2,Ogre*3', down: ['Fighter:2', 'Wizard'] },
];
/* DOWNED=1: per downed ally, did a creature that could have healed it do so? A chance = a turn of a standing creature with a
   heal in reach of it (move + range, line of sight not checked); an event = one time at 0 HP with at least one chance */
function downedRate(sc, N, know) {
  const c = { ev: 0, evHealed: 0, bTurns: 0, bUsed: 0, aTurns: 0, aUsed: 0 };
  const proto = Tac.Sim.prototype, wrapped = proto.turn;
  const seen = new Map();
  const note = key => { let e = seen.get(key); if (!e) { e = { healed: 0 }; seen.set(key, e); } return e; };
  proto.turn = function (u) {
    const down = u.team === 'party' && this.alive(u) && !this.incap(u) ? this.alliesOf(u).filter(o => o.onBoard && !o.dead && o.hp <= 0) : [];
    if (!down.length) return wrapped.call(this, u);
    const reach = (a, t) => a.type === 'heal' && this.usable(u, a) && this.condOk(u, a) && a.target !== 'self' && a._range !== 0 && !(a.ext && a.ext.aid) && !a.tempHP && !(a.ext && a.ext.revivify) && this.dist(u, t) <= this.speedOf(u) + Math.max(5, a._range || 5);
    const bon = down.filter(t => u.actions.some(a => a.actionSlot === 1 && reach(a, t))), act = down.filter(t => u.actions.some(a => a.actionSlot === 0 && reach(a, t)));
    const could = down.filter(t => bon.includes(t) || act.includes(t));
    if (!could.length) return wrapped.call(this, u);
    for (const t of could) note(this.fightNo + '|' + t.uid + '|' + t.downs);
    const before = u.healed;
    wrapped.call(this, u);
    const up = could.filter(t => t.hp > 0 && u.healed > before);
    for (const t of up) note(this.fightNo + '|' + t.uid + '|' + t.downs).healed = 1;
    if (bon.length) { c.bTurns++; if (up.length) c.bUsed++; } else { c.aTurns++; if (up.length) c.aUsed++; }
  };
  for (let i = 0; i < N; i++) {
    const encounters = sc.encounters ? sc.encounters() : fights(sc.day), players = sc.players ? sc.players() : sc.party.map(pc);
    const layouts = sc.layoutFn ? sc.layoutFn(encounters) : sc.layout ? Object.fromEntries(encounters.map((e, k) => [k, sc.layout])) : undefined;
    seen.clear(); DOWN_NOW = sc.down || null;
    Tac.runDay({ players, encounters }, { seed: (1000 + i * 7919) >>> 0, layouts, know: sc.know || { party: know } });
    for (const e of seen.values()) { c.ev++; c.evHealed += e.healed; }
  }
  proto.turn = wrapped; DOWN_NOW = null;
  const rate = (a, b) => b ? lpad((a / b * 100).toFixed(0) + '%', 5) : lpad('-', 5);
  console.log(['  ' + pad(sc.name.slice(0, 74), 74), lpad(c.ev, 6), rate(c.evHealed, c.ev), lpad(c.bTurns, 6), rate(c.bUsed, c.bTurns), lpad(c.aTurns, 6), rate(c.aUsed, c.aTurns)].join(' '));
  return c;
}
function playDown(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('mode', 6), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(AREA_COLS.map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) { DOWN_NOW = sc.down || null; console.log(row(mode, play(Object.assign({ record: true }, sc, { know: { party: mode }, metrics: Object.assign({}, sc.metrics, AREA_METRICS) }), N))); DOWN_NOW = null; }
}
/* the enemy's area attacks (breaths, cones, Fireballs) against the party: party creatures caught per use, the day's first use of each and the later ones */
const foeAreas = r => r.events.filter(e => e.kind === 'aoe' && e.shape !== 'aura' && teamOf(r, e.uid) === 'foes');
const caughtIn = (r, e) => (e.hits || []).filter(h => teamOf(r, h) === 'party').length;
const firstOf = r => { const seen = new Set(); return foeAreas(r).map(e => { const k = e.uid + '|' + (/unleashes (.*?) \(/.exec(e.text || '') || [])[1]; const f = !seen.has(k); seen.add(k); return { e, first: f }; }); };
const AREA_METRICS = {
  _breaths: r => foeAreas(r).length,
  _b1: r => firstOf(r).filter(x => x.first).length,
  _c1: r => firstOf(r).filter(x => x.first).reduce((s, x) => s + caughtIn(r, x.e), 0),
  _b2: r => firstOf(r).filter(x => !x.first).length,
  _c2: r => firstOf(r).filter(x => !x.first).reduce((s, x) => s + caughtIn(r, x.e), 0),
};
const AREA_COLS = ['breaths', 'caught/1st', 'caught/2nd+', 'caught/breath'];

/* ---- Caustic Brew: a burn scored as a burn (step 2.12) ---- */
const BREW_SCENARIOS = [
  { name: "E1 Zaki's party vs Young Red Dragon (one target)", players: zaki, encounters: () => fights('Young Red Dragon') },
  { name: "E2 Zaki's party vs Young Red Dragon + 2 Ogres", players: zaki, encounters: () => fights('Young Red Dragon,Ogre*2') },
  { name: "E3 Zaki's party vs 2 Stone Golems (long fight, few targets)", players: zaki, encounters: () => fights('Stone Golem*2') },
  { name: "E4 Zaki's party vs 7 Ogres (a line to catch)", players: zaki, encounters: () => fights('Ogre*7') },
  { name: "E5 Zaki's party vs 24 Gnoll Warriors", players: zaki, encounters: () => fights('Gnoll Warrior*24') },
  { name: "E6 Zaki's party, a day: 2 Ogres + 5 Gnoll Warriors / Troll + 2 Ogres / Young Red Dragon", players: zaki, encounters: () => fights('Ogre*2,Gnoll Warrior*5/Troll,Ogre*2/Young Red Dragon') },
];

/* ---- Revivify (step 2.12) ---- */
const noRevivify = players => { for (const p of players) if (p.ext && p.ext.spellbook) p.ext.spellbook.spells = p.ext.spellbook.spells.filter(s => !(s.ext && s.ext.revivify)); };
// results carry the day's running count per creature: this fight's is what it added
let revivedSoFar = 0;
const REVIVE_METRICS = { 'revived/day': (r, k) => { const all = r.party.reduce((t, p) => t + (p.revived || 0), 0), got = all - (k ? revivedSoFar : 0); revivedSoFar = all; return got; } };
const lastSlots = (n, id) => players => { const p = players.find(x => x.id === id || x.name === id); p.ext.spellbook.slots[2] = n; return players; };
/* ---- breath and cone spacing (docs/ai-v2.md): node tests/ai-compare.js 200 '^S[0-9]' ---- */
const ZAKI_IDS = () => zaki().map(p => p.id);
// the party's six starting squares (spread: 4 squares apart; clustered: a 2 x 3 block), the foe(s) at x 17
const SPREAD6 = [[3, 1], [3, 5], [3, 9], [3, 13], [6, 3], [6, 11]], CLUSTER6 = [[4, 6], [4, 7], [4, 8], [5, 6], [5, 7], [5, 8]];
const startAt = (cells, ids) => encs => {
  const pos = {}, pl = ids();
  pl.forEach((id, i) => { if (cells[i]) pos['party|' + id + '|0'] = { x: cells[i][0], y: cells[i][1] }; });
  encs[0].monsters.forEach((m, k) => { for (let i = 0; i < (m.count || 1); i++) pos['foes|' + m.id + '|' + i] = { x: 17, y: 3 + (k * 2 + i) * 4 }; });
  return { 0: { gapFt: 30, positions: pos } };
};
const groundDragon = name => { const m = mon(name); m.ext.fly = 0; m.ext.hover = false; return m; };
// a Huge giant with a cone: the Hill Giant plus a 20-ft stomp first in its list (the old AI takes the first usable action) (Recharge 5-6, 6d10 bludgeoning, Dexterity save for half)
const stompGiant = () => { const m = mon('Hill Giant'); m.actions.unshift({ id: m.id + 'st', name: 'Stomp', actionSlot: 0, freq: { reset: 'recharge', cooldownRounds: 3 }, recharge: true, condition: 'is available', targets: 6, type: 'atk', useSaves: true, halfOnSave: true, toHit: 14, dpr: '6d10', target: 'enemy with most HP', ext: { range: 20, area: { shape: 'cone', size: 20 }, saveAbility: 'dex', damageType: 'bludgeoning' } }); return m; };
const meleeParty = () => ['Fighter', 'Barbarian', 'Monk', 'Paladin', 'Rogue'].map(pc);
const SPACE_SCENARIOS = [
  { name: "S1 Zaki's party vs Young Red Dragon on the ground, spread start", players: zaki, encounters: () => [{ monsters: [groundDragon('Young Red Dragon')] }], layoutFn: startAt(SPREAD6, ZAKI_IDS) },
  { name: "S2 the same, clustered start", players: zaki, encounters: () => [{ monsters: [groundDragon('Young Red Dragon')] }], layoutFn: startAt(CLUSTER6, ZAKI_IDS) },
  { name: "S3 Zaki's party vs the harness Adult Red Dragon (Huge, 60-ft cone, 0.35 damage): breath after breath", players: zaki, encounters: () => [{ monsters: [dragon(0, {})] }] },
  { name: 'S4 melee-heavy: Fighter, Barbarian, Monk, Paladin, Rogue vs Young Red Dragon on the ground', players: meleeParty, encounters: () => [{ monsters: [groundDragon('Young Red Dragon')] }] },
  { name: 'S5 Huge giants: Fighter, Barbarian, Wizard, Cleric vs 2 Hill Giants with a 20-ft stomp (Recharge 5-6, 6d10)', party: ['Fighter', 'Barbarian', 'Wizard', 'Cleric'], encounters: () => [{ monsters: [stompGiant(), stompGiant()] }] },
  { name: "S6 Zaki's party vs Young Red Dragon (flying), clustered start", players: zaki, encounters: () => [{ monsters: [mon('Young Red Dragon')] }], layoutFn: startAt(CLUSTER6, ZAKI_IDS) },
];
const FLYER_SCENARIOS = [
  { name: "F1 Zaki's party vs 2 Young Green Dragons", players: zaki, encounters: () => fights('Young Green Dragon*2') },
  { name: "F2 Zaki's party vs hard-day.json, then 2 Young Green Dragons", players: zaki, encounters: () => clone(fixture('hard-day.json').encounters).concat(fights('Young Green Dragon*2')) },
];
const REVIVE_SCENARIOS = [
  { name: "R1 Zaki's party vs a hard day: 2 Ogres + 5 Gnoll Warriors / 3 Ogres / Hill Giant + 2 Ogres / 2 Bandit Captains + 6 Bandits", players: zaki, encounters: () => fights('Ogre*2,Gnoll Warrior*5/Ogre*3/Hill Giant,Ogre*2/Bandit Captain*2,Bandit*6') },
  { name: "R2 Zaki's party vs hard-day.json", players: zaki, encounters: () => clone(fixture('hard-day.json').encounters) },
  { name: 'R3 a Cleric with exactly one 3rd-level slot: Fighter, Cleric, Rogue, Wizard vs 2 Ogres + 3 Bugbear Warriors / Hill Giant + 2 Ogres / 2 Bandit Captains + 6 Bandits', players: () => lastSlots(1, 'Cleric')(['Fighter', 'Cleric', 'Rogue', 'Wizard'].map(pc)), encounters: () => fights('Ogre*2,Bugbear Warrior*3/Hill Giant,Ogre*2/Bandit Captain*2,Bandit*6') },
  { name: 'R4 the same with the usual two 3rd-level slots', party: ['Fighter', 'Cleric', 'Rogue', 'Wizard'], encounters: () => fights('Ogre*2,Bugbear Warrior*3/Hill Giant,Ogre*2/Bandit Captain*2,Bandit*6') },
  // natural deaths almost never leave the caster standing with a slot (docs/ai-v2.md), so these start the day with one
  { name: 'R5 one 3rd-level slot, the Fighter dead as fight 1 starts: R3 day', kill: ['Fighter'], players: () => lastSlots(1, 'Cleric')(['Fighter', 'Cleric', 'Rogue', 'Wizard'].map(pc)), encounters: () => fights('Ogre*2,Bugbear Warrior*3/Hill Giant,Ogre*2/Bandit Captain*2,Bandit*6') },
  { name: 'R6 two 3rd-level slots, the Fighter dead as fight 1 starts: R3 day', kill: ['Fighter'], party: ['Fighter', 'Cleric', 'Rogue', 'Wizard'], encounters: () => fights('Ogre*2,Bugbear Warrior*3/Hill Giant,Ogre*2/Bandit Captain*2,Bandit*6') },
  { name: "R7 Zaki's party, Kraax dead as fight 1 starts: 2 Ogres + 5 Gnoll Warriors / 3 Ogres / Hill Giant + 2 Ogres", kill: ['Kraax'], players: zaki, encounters: () => fights('Ogre*2,Gnoll Warrior*5/Ogre*3/Hill Giant,Ogre*2') },
];
// the arm with Revivify but no reserve: the slot is priced like any other, though the pool still leaves out what is kept
const noKeep = players => { for (const p of players) p.ext = Object.assign({}, p.ext, { aiProfile: { pacing: { reviveLife: 0, reviveDay: 0 } } }); };
function playRevive(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('mode', 12), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('revived/day', 13)].join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) for (const [tag, tw] of [['', noRevivify], ['+nokeep', noKeep], ['+revive', null]]) {
    KILL_NOW = sc.kill || null;
    console.log(row(mode + tag, play(Object.assign({}, sc, { know: { party: mode }, metrics: REVIVE_METRICS }), N, tw)).replace(/^ {2}(\S+)\s/, (m, l) => '  ' + pad(l, 12) + ' '));
    KILL_NOW = null;
  }
}


/* ---- monster tiers (docs/ai-v2.md "Monster intelligence tiers"): the same fight with the monsters on their own tiers and with one tier forced on all of them ----
   node tests/ai-compare.js 200 '^TIER'   (MORALE=on lets the tiers' nerve show). The party is on v2 and learns in every arm; the monsters' knowledge is the row's mode.
   Lower party win = stronger monsters. */
let TIER_FORCE = null;
const swarmOf = (name, hp, count) => { const m = mon('Giant Rat', count); m.name = name; m.id = 'swarm-' + name; m.hp = hp; m.actions.forEach((a, i) => { a.id = m.id + i; }); return m; };
const TIER_PARTY = ['Fighter', 'Rogue', 'Cleric', 'Wizard'];
const TIER_SCENARIOS = [
  { name: 'TIER beasts: 5 Owlbears + 8 Dire Wolves', party: TIER_PARTY, day: 'Owlbear*5,Dire Wolf*8' },
  { name: 'TIER brutes: 2 Hill Giants + 3 Ogres', party: TIER_PARTY, day: 'Hill Giant*2,Ogre*3' },
  { name: 'TIER undead: 5 Mummies + 3 Wights + 8 Zombies', party: TIER_PARTY, day: 'Mummy*5,Wight*3,Zombie*8' },
  { name: 'TIER swarm: 10 Swarms of Rats (45 HP, triple damage)', party: TIER_PARTY, encounters: () => [{ monsters: [scaled(swarmOf('Swarm of Rats', 45, 10), 3)] }] },
  { name: 'TIER cunning pack: 16 Goblins + 6 Bugbears + 2 Goblin Bosses', party: TIER_PARTY, day: 'Goblin Warrior*16,Bugbear Warrior*6,Goblin Boss*2' },
  { name: 'TIER casters: a Mage + a Priest + 4 Guards', party: TIER_PARTY, day: 'Mage,Priest,Guard*4' },
  { name: 'TIER lich-style caster: a Lich with 110 HP and half damage', party: ['Fighter', 'Barbarian', 'Cleric', 'Wizard'], encounters: () => { const m = mon('Lich'); m.hp = 110; for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(avgOf(a.dpr) * 0.5)); if (m.ext.spellbook) for (const x of m.ext.spellbook.spells) if (x.dpr) x.dpr = String(Math.round(avgOf(x.dpr) * 0.5)); return [{ monsters: [m] }]; } },
  { name: 'TIER legendary with a lair: the Ember Tyrant (140 HP, 0.4 damage)', party: ['Fighter', 'Barbarian', 'Cleric', 'Wizard'], encounters: () => [{ monsters: [scaled(withHp(statblock('long-homebrew-boss.txt'), 140), 0.4)] }] },
  { name: 'TIER day: goblins / wolves + ogres / Mage + Guards', party: TIER_PARTY, day: 'Goblin Warrior*6/Wolf*4,Ogre/Mage,Guard*3' },
];
const TIER_ARMS = ['auto', 'mindless', 'animal', 'cunning'];       // auto: each monster on its own tier; the others force one tier on every monster
function playTier(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  const mkEnc = () => { const base = sc.encounters ? sc.encounters() : fights(sc.day); if (TIER_FORCE) for (const e of base) for (const m of e.monsters) m.ext.aiTier = TIER_FORCE; return base; };
  const mine = Object.assign({}, sc, { encounters: mkEnc });
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const label of TIER_ARMS) {
    TIER_FORCE = label === 'auto' ? null : label;
    const r = play(Object.assign({}, mine, { know: { party: 'learn', foes: know } }), N);
    console.log(row(pad(know + ' ' + label, 14), r).replace(/^ {2}(\S+)\s/, (m) => m));
  }
  TIER_FORCE = null;
}
/* ---- the boss tier (docs/ai-v2.md "Boss tier"): the same fight with the boss forced to cunning and on the boss tier ----
   node tests/ai-compare.js 200 '^BOSS'   (TIER_MODES=open picks the modes). Only the boss is forced; an escort keeps its own tier.
   The party is on v2 and learns; the monsters' knowledge is the row's mode. Lower party win = a stronger boss. */
const DRAGON_LAIR = '\nLair Actions\nOn initiative count 20 (losing initiative ties), the dragon takes one lair action.\n' +
  'Fire Geyser. Fire bursts from the ground in a 10-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature there must make a DC 15 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much damage on a successful one.\n' +
  'Choking Smoke. Smoke fills a 20-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature in it must succeed on a DC 15 Constitution saving throw or be poisoned until the end of its next turn.\n';
const lairDragon = () => { const s = D.M.find(m => m.name === 'Adult Red Dragon'), m = clone(Parser.parse(s.text + DRAGON_LAIR).monsters[0]); m.id = s.id + '-lair'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = m.id + i; }); return m; };
const halfLich = () => { const m = mon('Lich'); m.hp = 110; return scaled(m, 0.5); };     // (scaled: Deathly Teleport's departure burst too)
const BOSS_PARTY = ['Fighter', 'Barbarian', 'Cleric', 'Wizard'];
const BOSS_SCENARIOS = [
  { name: 'BOSS dragon: Adult Red Dragon with a lair (160 HP, 0.35 damage)', party: BOSS_PARTY, encounters: () => [{ monsters: [scaled(withHp(lairDragon(), 160), 0.35)] }] },
  { name: 'BOSS lich: a Lich with 110 HP and half damage', party: BOSS_PARTY, encounters: () => [{ monsters: [halfLich()] }] },
  { name: 'BOSS brute: Grukk, legendary actions and no spells (260 HP, full damage)', party: BOSS_PARTY, encounters: () => [{ monsters: [withHp(statblock('brute-legendary-homebrew.txt'), 260)] }] },
  { name: 'BOSS tyrant: the Ember Tyrant (140 HP, 0.4 damage)', party: BOSS_PARTY, encounters: () => [{ monsters: [scaled(withHp(statblock('long-homebrew-boss.txt'), 140), 0.4)] }] },
  { name: 'BOSS escort: Osric with a lair and 4 Bandits (120 HP, 0.4 damage)', party: BOSS_PARTY, encounters: () => [{ monsters: [scaled(withHp(statblock('osric-homebrew.txt'), 120), 0.4), mon('Bandit', 4)] }] },
  // as written, Malenia (287 HP, AC 22) wins every fight against Zaki's level-5 party and Fiorenzo (78 HP) loses every one: scaled so the tier can show
  { name: "BOSS malenia: Malenia against Zaki's party (150 HP, 0.35 damage)", players: zaki, encounters: () => [{ monsters: [scaled(withHp(statblock('malenia.txt'), 150), 0.35)] }] },
  { name: "BOSS fiorenzo: Fiorenzo Minuzzi against Zaki's party (234 HP, 3x)", players: zaki, encounters: () => [{ monsters: [withHp(statblock('fiorenzo.txt'), 234)] }] },
];
const BOSS_METRICS = {
  'leg/fight': r => r.events.filter(e => e.kind === 'legendary').length,
  'lair/fight': r => r.events.filter(e => e.kind === 'lair').length,
  'LR used': r => r.events.filter(e => e.kind === 'react' && /Legendary Resistance/.test(e.text || '')).length,
};
let BOSS_FORCE = null;
function playBoss(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(BOSS_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  const mkEnc = () => { const base = sc.encounters(); for (const e of base) for (const m of e.monsters) if (BOSS_FORCE && Tac.tierOf(m) === 'boss') m.ext.aiTier = BOSS_FORCE; return base; };
  const mine = Object.assign({}, sc, { encounters: mkEnc, metrics: BOSS_METRICS, record: true });
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of ['cunning', 'boss']) {
    BOSS_FORCE = arm === 'cunning' ? 'cunning' : null;
    const r = play(Object.assign({}, mine, { know: { party: 'learn', foes: know } }), N);
    console.log(row(pad(know + ' ' + arm, 14), r));
  }
  BOSS_FORCE = null;
}
/* ---- Pasquale Minuzzi (docs/ai-v2.md "Pasquale Minuzzi"): the coin features against Zaki's party ----
   node tests/ai-compare.js 200 '^PASQ'   (TIER_MODES=open picks the modes). Monsters and party on v2; both sides' knowledge is the row's mode.
   Two arms: as written, and with his coin abilities (Double Down, Call It in the Air) taken away. Lower party win = a stronger Pasquale. */
const PASQ_METRICS = {
  'DoubleDown': r => r.events.filter(e => e.kind === 'buff' && /flips the coin/.test(e.text || '')).length,
  'CallIt': r => r.events.filter(e => e.kind === 'react' && /uses Call It in the Air/.test(e.text || '')).length,
  'CallIt heads': r => r.events.filter(e => e.kind === 'react' && /uses Call It in the Air: heads/.test(e.text || '')).length,
  'bolts/fight': r => r.events.filter(e => e.kind === 'attack' && /hammer bolt/.test(e.text || '')).length,
  'Pasquale dmg': r => r.foes.reduce((t, f) => t + (f.dealt || 0), 0),
};
const pasquale = (noCoin, hp, cheap) => { const m = statblock('pasquale.txt'); if (noCoin) m.actions = m.actions.filter(a => !(a.ext && a.ext.coin)); if (hp) m.hp = hp; if (cheap) m.ext.aiProfile = { base: 'balanced', react: { base: 3 } }; return m; };   // cheap: a reaction costs 3 points instead of 8, so Call It in the Air is offered on smaller hits
function playPasq(N) {
  // the second block gives him three times the hit points (471): the party kills the one as written in two rounds, which is too short for a pool of bolts or a coin to show
  // the twins (HARDER): the first three, or for the long fight four, of Zaki's six
  for (const [title, hp, hard] of [["PASQ Pasquale Minuzzi (CR 10, 157 HP) alone against Zaki's party, as written and without his coin abilities", 0], ['PASQ long: the same with 471 HP (3x), a longer fight for the coin and the bolts', 471],
    ["PASQH Pasquale Minuzzi (157 HP) against the first three of Zaki's party", 0, { party: 3 }], ["PASQH long: 471 HP against the first four of Zaki's party", 471, { party: 4 }]]) {
    if (only && !only.test(title)) continue;
    console.log('\n' + title);
    console.log('  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(PASQ_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const [label, noCoin, cheap] of [['coin', false], ['no coin', true], ['coin, cheap react', false, true]]) {
      const sc = { name: 'PASQ', players: zaki, encounters: () => [{ monsters: [pasquale(noCoin, hp, cheap)] }], metrics: PASQ_METRICS, record: true, know: { party: know, foes: know }, hard };
      console.log(row(pad(know + ' ' + label, 20), play(sc, N)));
    }
  }
}
/* ---- Elia Dantes (docs/ai-v2.md "Elia Dantes"): Chain Bolts, Push Your Luck, the burst routine and Tight Grouping against Zaki's party ----
   node tests/ai-compare.js 200 '^ELIA'   (TIER_MODES=open picks the modes). Monsters and party on v2; both sides' knowledge is the row's mode.
   Arms: as written, then each feature taken away in turn, then all of them. Lower party win = a stronger Elia. */
const ELIA_METRICS = {
  'pushes': r => r.events.filter(e => e.kind === 'react' && /pushes their luck/.test(e.text || '')).length,
  'pushHit': r => r.events.filter(e => e.kind === 'react' && /pushes their luck.*a hit/.test(e.text || '')).length,
  'slowed': r => r.events.filter(e => e.kind === 'effect' && /speed is halved/.test(e.text || '')).length,
  'grouping': r => r.events.filter(e => e.kind === 'attack' && /Follow Through/.test(e.text || '')).length,
  'Elia dmg': r => r.foes.reduce((t, f) => t + (f.dealt || 0), 0),
};
const elia = (arm, hp) => {
  const m = statblock('elia.txt');
  if (hp) m.hp = hp;
  if (arm === 'no push' || arm === 'plain') delete m.ext.pushLuck;
  if (arm === 'no bolts' || arm === 'plain') m.actions.forEach(a => { if (a.ext && a.ext.bolt) delete a.ext.bolt; });
  if (arm === 'no burst' || arm === 'plain') m.actions = m.actions.filter(a => !(a.ext && a.ext.seq));
  if (arm === 'no grouping' || arm === 'plain') delete m.ext.followThrough;
  return m;
};
function playElia(N) {
  // the twins (HARDER): the same fights against the first two (the short one) or three (the long one) of Zaki's six, where the win rate is not 100
  for (const [title, hp, hard] of [["ELIA Elia Dantes (CR 7, 165 HP) alone against Zaki's party, as written and with each feature taken away", 0], ['ELIA long: the same with 495 HP (3x), a longer fight for the pool of bolts and the luck', 495],
    ["ELIAH Elia Dantes (165 HP) against the first two of Zaki's party", 0, { party: 2 }], ['ELIAH long: 495 HP against the first three of Zaki\'s party', 495, { party: 3 }]]) {
    if (only && !only.test(title)) continue;
    console.log('\n' + title);
    console.log('  ' + [pad('arm', 22), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(ELIA_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of ['as written', 'no push', 'no bolts', 'no burst', 'no grouping', 'plain']) {
      const sc = { name: 'ELIA', players: zaki, encounters: () => [{ monsters: [elia(arm, hp)] }], metrics: ELIA_METRICS, record: true, know: { party: know, foes: know }, hard };
      console.log(row(pad(know + ' ' + arm, 22), play(sc, N)));
    }
  }
}
/* ---- Fiorenzo Minuzzi (docs/custom-mechanics.md): Patience, Aimed Shot, Call the Shot and the rest, against Zaki's party ----
   node tests/ai-compare.js 200 '^FIO'   (TIER_MODES=open picks the modes). Monsters and party on v2; both sides' knowledge is the row's mode.
   Arms: as written; without his custom mechanics (no ext.traits, no Aimed Shot, Stitch Step or Lucky Seam: La Pazienza and Fitted Cut alone);
   without the coin; without Patience (so Aimed Shot is one shot). Lower party win = a stronger Fiorenzo. */
const FIO_METRICS = {
  'aimed/fight': r => r.events.filter(e => e.kind === 'attack' && /Aimed Shot/.test(e.text || '')).length,
  'aimed acts': r => r.events.filter(e => e.kind === 'effect' && /spends \d+ Patience/.test(e.text || '')).length,
  'P spent': r => r.events.filter(e => e.kind === 'effect' && /spends \d+ Patience/.test(e.text || '')).reduce((t, e) => t + +e.text.match(/spends (\d+) Patience/)[1], 0),
  'P gained': r => r.events.filter(e => /gains \d+ Patience/.test(e.text || '')).reduce((t, e) => t + +e.text.match(/gains (\d+) Patience/)[1], 0),
  'P lost': r => r.events.filter(e => /loses \d+ Patience/.test(e.text || '')).reduce((t, e) => t + +e.text.match(/loses (\d+) Patience/)[1], 0),
  'flips': r => r.events.filter(e => /flips the coin \(Call the Shot\)/.test(e.text || '')).length,
  'heads': r => r.events.filter(e => /flips the coin \(Call the Shot\): heads/.test(e.text || '')).length,
  'steps': r => r.events.filter(e => e.kind === 'move' && /Stitch Step/.test(e.text || '')).length,
  'seam': r => r.events.filter(e => /uses Lucky Seam/.test(e.text || '')).length,
  'Fio dmg': r => r.foes.reduce((t, f) => t + (f.dealt || 0), 0),
};
const fiorenzo = (arm, hp) => {
  const m = statblock('fiorenzo.txt');
  if (hp) m.hp = hp;
  if (arm === 'plain') { delete m.ext.traits; delete m.ext.traitsV; delete m.ext.resources; delete m.ext.legendaryResistance; delete m.ext.legResName; m.actions = m.actions.filter(a => a.name !== 'Aimed Shot' && a.name !== 'Stitch Step'); }
  if (arm === 'no coin') m.ext.traits = m.ext.traits.filter(t => t.name !== 'Call the Shot');
  if (arm === 'no patience') m.ext.traits = m.ext.traits.filter(t => t.name !== 'Patience');
  return m;
};
function playFio(N) {
  // he has 78 HP against six level-5 characters: the second block gives him three times that (234) for a fight long enough to build and spend Patience
  // the twins (HARDER): the first three, or for the long fight four, of Zaki's six
  for (const [title, hp, hard] of [["FIO Fiorenzo Minuzzi (CR 14, 78 HP) alone against Zaki's party, as written and without his custom mechanics", 0], ['FIO long: the same with 234 HP (3x), a longer fight for Patience and the coin', 234],
    ["FIOH Fiorenzo Minuzzi (78 HP) against the first three of Zaki's party", 0, { party: 3 }], ["FIOH long: 234 HP against the first four of Zaki's party", 234, { party: 4 }]]) {
    if (only && !only.test(title)) continue;
    console.log('\n' + title);
    console.log('  ' + [pad('arm', 22), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(FIO_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of (process.env.FIO_ARMS || 'as written,plain,no coin,no patience').split(',')) {
      const sc = { name: 'FIO', players: zaki, encounters: () => [{ monsters: [fiorenzo(arm, hp)] }], metrics: FIO_METRICS, record: true, know: { party: know, foes: know }, layout: FIO_LAYOUT, hard };
      console.log(row(pad(know + ' ' + arm, 22), play(sc, N)));
    }
  }
}
/* ---- Ruggero Minuzzi (docs/ai-v2.md "Ruggero Minuzzi"; docs/custom-mechanics.md G): Orders, Formation, the repeat hit, The Copper ----
   node tests/ai-compare.js 200 '^RUG'   (TIER_MODES picks the modes; RUG_ARMS the arms). Ruggero with two Toughs (the SRD 5.2 Thug) against Zaki's party.
   Arms: as written; no orders (the Orders action taken away); no formation (its passive AC trait taken away); plain (none of the new pieces:
   no Orders, Formation, repeat-hit rider, The Copper or Not in the Book). Lower party win = a stronger Ruggero. */
const RUG_METRICS = {
  'orders': r => r.events.filter(e => e.kind === 'order').length,
  'advance': r => r.events.filter(e => e.kind === 'order' && /: Advance \(/.test(e.text || '')).length,
  'fire': r => r.events.filter(e => e.kind === 'order' && /: Fire \(/.test(e.text || '') && /reaction/.test(e.text || '')).length,
  'hold': r => r.events.filter(e => e.kind === 'order' && /: Hold \(/.test(e.text || '')).length,
  'repeat': r => r.events.filter(e => e.kind === 'attack' && /repeat hit/.test(e.text || '')).length,
  'copper': r => r.events.filter(e => e.kind === 'react' && /uses The Copper/.test(e.text || '')).length,
  'Rug dmg': r => r.foes.filter(f => /Ruggero/.test(f.name || '')).reduce((t, f) => t + (f.dealt || 0), 0),
};
const ruggero = arm => {
  const m = statblock('ruggero.txt');
  const drop = (mm, n) => { mm.ext.traits = (mm.ext.traits || []).filter(x => !n.test(x.name)); };
  if (arm === 'no orders' || arm === 'plain') m.actions = m.actions.filter(a => !(a.ext && a.ext.order));
  if (arm === 'no formation' || arm === 'plain') drop(m, /^Formation$/);
  if (arm === 'plain') {
    drop(m, /repeat hit|Not in the Book/); delete m.ext.nimble;
    m.actions = m.actions.filter(a => !(a.ext && a.ext.coin));
    m.actions.forEach(a => { if (a.ext) delete a.ext.req; });
  }
  return m;
};
function playRug(N) {
  for (const [title, hard] of [["RUG Ruggero Minuzzi (CR 12) and two Toughs against Zaki's party, as written and with each new piece taken away"], ["RUGH Ruggero Minuzzi and two Toughs against the first three of Zaki's party (a harder twin: RUG won every day)", { party: 3 }]]) {
    if (only && !only.test(title)) continue;
    console.log('\n' + title);
    console.log('  ' + [pad('arm', 22), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(RUG_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of (process.env.RUG_ARMS || 'as written,no orders,no formation,plain').split(',')) {
      const sc = { name: 'RUG', players: zaki, encounters: () => [{ monsters: [ruggero(arm), mon('Tough', 2)] }], metrics: RUG_METRICS, record: true, know: { party: know, foes: know }, hard };
      console.log(row(pad(know + ' ' + arm, 22), play(sc, N)));
    }
  }
}
/* ---- Violana Minuzzi (docs/ai-v2.md "Violana Minuzzi: held attacks, per-attack choices, free moves"; docs/custom-mechanics.md K) ----
   node tests/ai-compare.js 200 '^VIO'   (TIER_MODES picks the modes; VIO_ARMS the arms). Violana with two Toughs against Zaki's party.
   Arms: as written (cunning, her tier by Int 12); terms off (her AI_BASE.held terms at 0: nothing held, bolts and swaps picked by damage alone,
   no range band in her squares); plain (none of the new pieces: no held attacks, bolts, Pistol Whip swap, coins, Give, Pull Back or Sweet Spot);
   mindless, animal (the kit as written, played by those tiers). Lower party win = a stronger Violana. */
const VIO_METRICS = {
  'holds': r => r.events.filter(e => /^Violana Minuzzi holds \d/.test(e.text || '')).length,
  'held': r => r.events.filter(e => /^Violana Minuzzi looses a held attack/.test(e.text || '')).length,
  'hobble': r => r.events.filter(e => e.kind === 'attack' && /Le Gemelle \(Hobble\)/.test(e.text || '')).length,
  'vein': r => r.events.filter(e => e.kind === 'attack' && /Le Gemelle \(Vein\)/.test(e.text || '')).length,
  'whip': r => r.events.filter(e => /swaps one Le Gemelle attack for Pistol Whip/.test(e.text || '')).length,
  'pull': r => r.events.filter(e => /\(Pull Back\)$/.test(e.text || '')).length,
  'give': r => r.events.filter(e => e.kind === 'react' && /uses Give/.test(e.text || '')).length,
  'coin': r => r.events.filter(e => /^Violana Minuzzi flips the coin/.test(e.text || '')).length,
  'Vio dmg': r => r.foes.filter(f => /Violana/.test(f.name || '')).reduce((t, f) => t + (f.dealt || 0), 0),
};
const violana = arm => {
  const m = statblock('violana.txt');
  if (arm === 'terms off') m.ext.aiProfile = { held: { hold: 0, slow: 0, crit: 0, noOA: 0, band: 0 } };
  if (arm === 'mindless' || arm === 'animal') m.ext.aiTier = arm;
  if (arm === 'plain') {
    m.actions = m.actions.filter(a => !(a.ext && a.ext.coin) && a.name !== 'Give' && a.name !== 'Pistol Whip');
    m.actions.forEach(a => { if (a.ext) { delete a.ext.heldShot; delete a.ext.pick; delete a.ext.swingAlt; } });
    m.ext.traits = (m.ext.traits || []).filter(x => !/^(Pull Back|Sweet Spot)$/.test(x.name));
  }
  return m;
};
function playVio(N) {
  for (const [title, hard] of [["VIO Violana Minuzzi (CR 11) and two Toughs against Zaki's party, as written, with her terms or pieces taken away, and at the lower tiers"], ["VIOH Violana Minuzzi and two Toughs against the first three of Zaki's party", { party: 3 }]]) {
    if (only && !only.test(title)) continue;
    console.log('\n' + title);
    console.log('  ' + [pad('arm', 22), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(VIO_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of (process.env.VIO_ARMS || 'as written,terms off,plain,mindless,animal').split(',')) {
      const sc = { name: 'VIO', players: zaki, encounters: () => [{ monsters: [violana(arm), mon('Tough', 2)] }], metrics: VIO_METRICS, record: true, know: { party: know, foes: know }, hard };
      console.log(row(pad(know + ' ' + arm, 22), play(sc, N)));
    }
  }
}
/* ---- Sevrin Vauquelin (docs/ai-v2.md "Sevrin Vauquelin"; docs/custom-mechanics.md D): d20 fields, Precedent, hops, lair actions on initiative 20 ----
   node tests/ai-compare.js 200 '^SEV'   (TIER_MODES picks the modes; SEV_ARMS the arms). Both sides' knowledge is the row's mode.
   Arms: as written; no lair (the encounter's lairActions: false); terms off (every AI_BASE.rolls weight 0 on Sevrin: the new options priced at
   nothing beyond the old terms); plain (no Regression Field, hops, Precedent or lair actions). Lower party win = a stronger Sevrin. */
const SEV_METRICS = {
  'field ups': r => r.events.filter(e => e.kind === 'buff' && /: Regression Field$/.test(e.text || '')).length,
  'field dice': r => r.events.filter(e => /counts as a \d+ \((Regression Field|Flattened Room)\)/.test(e.text || '')).length,
  'precedent': r => r.events.filter(e => e.kind === 'legendary' && /Precedent/.test(e.text || '')).length,
  'echoes': r => r.events.filter(e => /replaced by its previous roll/.test(e.text || '')).length,
  'hops': r => r.events.filter(e => e.kind === 'move' && /jumps \d+ ft \(Rabbit Hop\)/.test(e.text || '')).length,
  'leg hops': r => r.events.filter(e => e.kind === 'legendary' && /Rabbit Hop/.test(e.text || '')).length,
  'slivers': r => r.events.filter(e => e.kind === 'legendary' && /Mind Sliver/.test(e.text || '')).length,
  'lair': r => r.events.filter(e => e.kind === 'lair').length,
  'stale': r => r.events.filter(e => /Stale Memory/.test(e.text || '') && /loses concentration/.test(e.text || '')).length,
  'counters': r => r.events.filter(e => e.kind === 'react' && /Counterspell/.test(e.text || '')).length,
  'Sev dmg': r => r.foes.reduce((t, f) => t + (f.dealt || 0), 0),
};
const sevrin = arm => {
  const m = statblock('sevrin.txt');
  if (arm === 'terms off') { const z = {}; for (const k in Tac.AI_BASE.rolls) z[k] = /^(crit|foeHit|echoShare|casterAtk|saveStake)$/.test(k) ? Tac.AI_BASE.rolls[k] : 0; m.ext.aiProfile = { rolls: z }; }
  if (arm === 'plain') { m.actions = m.actions.filter(a => !(a.ext && (a.ext.rollField || a.ext.rollEcho || a.ext.teleport)) && a.actionSlot !== 3); delete m.ext.resources; }
  return m;
};
function playSev(N) {
  console.log("\nSEV Sevrin Vauquelin (CR 15, 187 HP) alone against Zaki's party (level 5)");
  console.log('  ' + [pad('arm', 22), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(SEV_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of (process.env.SEV_ARMS || 'as written,no lair,terms off,plain').split(',')) {
    const sc = { name: 'SEV', players: zaki, encounters: () => [Object.assign({ monsters: [sevrin(arm)] }, arm === 'no lair' ? { lairActions: false } : {})], metrics: SEV_METRICS, record: true, know: { party: know, foes: know } };
    console.log(row(pad(know + ' ' + arm, 22), play(sc, N)));
  }
}
/* ---- Legendary Resistance to keep concentration (docs/ai-v2.md "Scan findings 7, 9 and 10", step 10) ----
   node tests/ai-compare.js 200 '^LRC'   (TIER_MODES picks the modes). No SRD monster holds concentration with Legendary Resistance, so a Mage is
   given Legendary Resistance (3/Day) and a spellbook with Hold Person and Hypnotic Pattern (save DC 15, a slot each) for its Fireball and Cone
   of Cold: a boss by its tier. With two
   Ogres in front, against Fighter, Rogue, Cleric and Wizard. Arms: keep (boss.lrConc as the boss tier sets it), off (0: a concentration save is
   never bought, the old play). Lower party win = the boss played better. */
const LRC_METRICS = {
  'LR': r => r.events.filter(e => e.kind === 'react' && /Legendary Resistance/.test(e.text || '')).length,
  'LR conc': r => r.events.filter(e => e.kind === 'react' && /to keep concentration/.test(e.text || '')).length,
  'held': r => r.events.filter(e => /^Mage/.test(e.text || '') && /(casts|unleashes) (Hold Person|Hypnotic Pattern)/.test(e.text || '')).length,
  'dropped': r => r.events.filter(e => /^Mage/.test(e.text || '') && /loses concentration|stops concentrating/.test(e.text || '')).length,
};
const lrMage = () => {
  const m = mon('Mage');
  m.actions = m.actions.filter(a => !/^(Fireball|Cone Of Cold)/i.test(a.name));       // else its damage spells win every turn and it never holds one
  m.ext.legendaryResistance = 3;
  m.ext.spellbook = { slots: [0, 0, 0, 0, 0, 0, 0, 0, 0], slotReset: 'lr', spells: [] };
  for (const s of ['hold person', 'hypnotic pattern']) {
    const a = Parser._internals.spellAction(s, SD_[s], { dc: 15, atk: 7, mod: 4, lvl: 9, cantripDice: 2 }, { level: SD_[s].L });
    a.id = m.id + '-' + s.replace(/\W/g, ''); m.ext.spellbook.spells.push(a); m.ext.spellbook.slots[SD_[s].L - 1] += 1;
  }
  return m;
};
function playLrc(N) {
  console.log('\nLRC a Mage with Legendary Resistance holding Hold Person / Hypnotic Pattern, 2 Ogres, vs Fighter, Rogue, Cleric, Wizard');
  console.log('  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(LRC_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  const B = Tac.TIER_PROFILES.boss.boss, was = B.lrConc;
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of ['keep', 'off']) {
    B.lrConc = arm === 'off' ? 0 : was;
    const sc = { name: 'LRC', party: ['Fighter', 'Rogue', 'Cleric', 'Wizard'], encounters: () => [{ monsters: [lrMage(), mon('Ogre', 2)] }], metrics: LRC_METRICS, record: true, know: { party: know, foes: know } };
    try { console.log(row(pad(know + ' ' + arm, 14), play(sc, N))); } finally { B.lrConc = was; }
  }
}
/* ---- Luck and Indomitable to keep concentration (docs/ai-v2.md "Rules backlog", 1) ----
   node tests/ai-compare.js 200 '^LUC'   (TIER_MODES picks the modes). The party's Wizard has the Lucky feat (3 points) and Hold Person and Hypnotic
   Pattern (a slot each, DC 15); the Cleric has Indomitable (1 use, +5) and Hold Person. Against a Mage and two Ogres. Arms: on (react.concStake
   as AI_BASE sets it), off (0: the old play), cheap (0.25), dear (4). Higher party win = the party played better. */
const LUC_METRICS = {
  'kept': r => r.events.filter(e => e.kind === 'react' && /to keep concentration/.test(e.text || '')).length,
  'luck': r => r.events.filter(e => e.kind === 'react' && /luck point/.test(e.text || '')).length,
  'dropped': r => r.events.filter(e => /^(Wizard|Cleric)/.test(e.text || '') && /loses concentration/.test(e.text || '')).length,
};
const lucParty = () => {
  const out = ['Fighter', 'Rogue', 'Cleric', 'Wizard'].map(pc);
  for (const c of out) {
    if (c.name === 'Wizard') c.ext.luck = 3;
    if (c.name === 'Cleric') c.ext.indomitable = { uses: 1, bonus: 5 };
    if (!c.ext.spellbook) continue;
    for (const s of c.name === 'Wizard' ? ['hold person', 'hypnotic pattern'] : ['hold person']) {
      if (c.ext.spellbook.spells.some(x => x.name.toLowerCase().indexOf(s) === 0)) continue;
      const a = Parser._internals.spellAction(s, SD_[s], { dc: 15, atk: 7, mod: 4, lvl: 5, cantripDice: 2 }, { level: SD_[s].L });
      a.id = c.id + '-' + s.replace(/\W/g, ''); c.ext.spellbook.spells.push(a); c.ext.spellbook.slots[SD_[s].L - 1] += 1;
    }
  }
  return out;
};
function playLuc(N) {
  console.log('\nLUC Wizard (Lucky) and Cleric (Indomitable) holding Hold Person / Hypnotic Pattern with Fighter and Rogue, vs a Mage and 2 Ogres');
  console.log('  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(LUC_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  const R = Tac.AI_BASE.react, was = R.concStake;
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const [arm, k] of [['on', was], ['off', 0], ['cheap', 0.25], ['dear', 4]]) {
    const players = () => lucParty().map(c => { c.ext = Object.assign({}, c.ext, { aiProfile: { base: 'balanced', react: { concStake: k } } }); return c; });
    const sc = { name: 'LUC', players, encounters: () => [{ monsters: [mon('Mage'), mon('Ogre', 2)] }], metrics: LUC_METRICS, record: true, know: { party: know, foes: know } };
    console.log(row(pad(know + ' ' + arm, 14), play(sc, N)));
  }
}
/* ---- Leadership and Limited Magic Immunity (docs/ai-v2.md "Limited Magic Immunity, Turn Resistance, Leadership") ----
   node tests/ai-compare.js 200 '^LEAD': a made-up marshal with followers; arms: never uses it, lead.value at half, as it is and double, always (a huge
   value). Lower party win = the monsters played better. LEAD_ARMS picks arms, LEAD_SC the rows (A-E). '^WARD': casters against a creature low spells do nothing to; arms: the party
   reads kSpellWard, or not. TIER_MODES picks the modes. */
const MARSHAL = `Reed Marshal\nMedium humanoid, any alignment\nArmor Class 17\nHit Points 90 (12d8 + 36)\nSpeed 30 ft.\nSTR DEX CON INT WIS CHA\n16 (+3) 12 (+1) 16 (+3) 12 (+1) 12 (+1) 14 (+2)\nSenses passive Perception 11\nLanguages Common\nChallenge 5 (1,800 XP)
Actions\nMultiattack. The marshal makes two halberd attacks.\nHalberd. Melee Weapon Attack: +6 to hit, reach 10 ft., one target. Hit: 8 (1d10 + 3) slashing damage.
Leadership (Recharges after a Short or Long Rest). For 1 minute, the marshal can utter a special command or warning whenever a nonhostile creature that it can see within 30 feet of it makes an attack roll or a saving throw. The creature can add a d4 to its roll provided it can hear and understand the marshal. A creature can benefit from only one Leadership die at a time. This effect ends if the marshal is incapacitated.`;
const ORACLE = `Glass Oracle\nLarge aberration, any alignment\nArmor Class 16\nHit Points 170 (20d10 + 60)\nSpeed 30 ft.\nSTR DEX CON INT WIS CHA\n18 (+4) 12 (+1) 16 (+3) 16 (+3) 14 (+2) 14 (+2)\nSenses passive Perception 12\nLanguages Common\nChallenge 9 (5,000 XP)
Limited Magic Immunity. The oracle can't be affected or detected by spells of 2nd level or lower unless it wishes to be. It has advantage on saving throws against all other spells and magical effects.
Actions\nMultiattack. The oracle makes three lash attacks.\nLash. Melee Weapon Attack: +8 to hit, reach 10 ft., one target. Hit: 13 (2d8 + 4) slashing damage.`;
const homemade = (text, id, count) => { const m = clone(Parser.parse(text).monsters[0]); m.id = id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = id + i; }); return m; };
const FOUR = ['Fighter', 'Wizard', 'Cleric', 'Rogue'];
const LEAD_ROWS = { A: ['Ogre', 7, FOUR], B: ['Guard', 40, FOUR], C: ['Ogre', 2, ['Fighter', 'Rogue']], D: ['Hill Giant', 3, FOUR], E: ['Hobgoblin Warrior', 18, FOUR] };
const LEAD_VALUES = { never: 0, half: 0.5, on: 1, double: 2, always: 1000 };
function playLead(N) {
  const M = { 'used': r => r.events.some(e => /Reed Marshal[^.]*Leadership/.test(e.text || '')) ? 1 : 0 };
  for (const k of (process.env.LEAD_SC || 'A,B,C,D,E').split(',')) {
    const [who, n, party] = LEAD_ROWS[k];
    console.log(`\nLEAD ${k}: a Reed Marshal with ${n} ${who} vs ${party.join(', ')}\n  ` + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('used', 8)].join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of (process.env.LEAD_ARMS || 'never,half,on,double,always').split(',')) {
      const encounters = () => { const m = homemade(MARSHAL, 'marshal'); m.ext.aiProfile = { lead: { value: Tac.AI_BASE.lead.value * LEAD_VALUES[arm] } }; return [{ monsters: [m, mon(who, n)] }]; };
      console.log(row(pad(know + ' ' + arm, 14), play({ name: 'LEAD', party, encounters, metrics: M, record: true, know: { party: know, foes: know } }, N)));
    }
  }
}
function playWard(N) {
  const M = { 'shrugged': r => r.events.filter(e => /Glass Oracle is unaffected by/.test(e.text || '')).length };
  console.log('\nWARD: a Glass Oracle (spells of level 2 or lower do nothing) vs Wizard, Sorcerer, Cleric, Fighter\n  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('shrugged', 10)].join(' '));
  const P = Tac.Sim.prototype, real = P.kSpellWard;
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of ['on', 'off']) {
    P.kSpellWard = arm === 'on' ? real : () => -1;
    try { console.log(row(pad(know + ' ' + arm, 14), play({ name: 'WARD', party: ['Wizard', 'Sorcerer', 'Cleric', 'Fighter'], encounters: () => [{ monsters: [homemade(ORACLE, 'oracle')] }], metrics: M, record: true, know: { party: know, foes: know } }, N))); } finally { P.kSpellWard = real; }
  }
}
/* ---- round 2 of the fanmade statblocks (docs/ai-v2.md "Fanmade statblocks, round 2") ----
   node tests/ai-compare.js 200 '^RND': made-up monsters with one mechanic each; arms: the round2 weight that prices it at 0, as it is, double. Lower party win
   = the monsters played better, except in 'back' (the party decides whether to cast at a creature that turns spells back). RND_SC picks rows, TIER_MODES modes. */
const reed = (traits, actions) => `Reed Lurker\nLarge monstrosity, any alignment\nArmor Class 16\nHit Points 136 (16d10 + 48)\nSpeed 40 ft.\nSTR DEX CON INT WIS CHA\n18 (+4) 14 (+2) 16 (+3) 12 (+1) 14 (+2) 14 (+2)\nSenses passive Perception 12\nLanguages Common\nChallenge 8 (3,900 XP)\n${traits}\nActions
Multiattack. The lurker makes two rake attacks.\nRake. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 13 (2d8 + 4) slashing damage.\n${actions}`;
const RND_ROWS = {
  confuse: ['confuse', '', 'Babble (Recharge 5-6). Each creature in a 20-foot cone must succeed on a DC 15 Wisdom saving throw or be confused for 1 minute. A creature can repeat the saving throw at the end of each of its turns, ending the effect on itself on a success.'],
  heal: ['noHeal', '', 'Rot Rake. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 22 (4d8 + 4) necrotic damage, and the target can\'t regain hit points until the start of the lurker\'s next turn.'],
  back: ['turnBack', 'Mirror Hide. If the lurker succeeds on a saving throw against a spell or a spell attack misses it, the spell is reflected back at the caster.', ''],
  dot: ['dot', '', 'Rot Cloud (Recharge 5-6). Each creature in a 20-foot cone must succeed on a DC 15 Constitution saving throw or be poisoned for 1 minute. While poisoned in this way, it takes 10 (3d6) poison damage at the start of each of its turns. A creature can repeat the saving throw at the end of each of its turns, ending the effect on itself on a success.'],
};
function playRound2(N) {
  const M = { 'confused': r => r.events.filter(e => /confused/i.test(e.text || '')).length, 'back': r => r.events.filter(e => /turned back|turns back|reflect/i.test(e.text || '')).length };
  for (const k of (process.env.RND_SC || 'confuse,heal,back,dot').split(',')) {
    const [w, traits, actions] = RND_ROWS[k];
    console.log(`\nRND ${k}: three Reed Lurkers vs Fighter, Wizard, Cleric, Rogue (round2.${w})\n  ` + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('confused', 10), lpad('back', 8)].join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const [arm, x] of [['zero', 0], ['on', 1], ['double', 2]]) {
      const set = { round2: { [w]: Tac.AI_BASE.round2[w] * x } };
      const encounters = () => { const m = homemade(reed(traits, actions), 'reed', 3); m.ext.aiProfile = clone(set); return [{ monsters: [m] }]; };
      const players = () => FOUR.map(pc).map(c => { if (k === 'back') c.ext = Object.assign({}, c.ext, { aiProfile: Object.assign({ base: 'balanced' }, clone(set)) }); return c; });
      console.log(row(pad(know + ' ' + arm, 14), play({ name: 'RND', players, encounters, metrics: M, record: true, know: { party: know, foes: know } }, N)));
    }
  }
}
/* ---- round 3 of the fanmade statblocks (docs/ai-v2.md "Fanmade statblocks, round 3") ----
   node tests/ai-compare.js 200 '^FAN': the same Reed Lurkers without the mechanic, with it, and for possession also with round3.possess at 0 and double.
   Lower party win = the monsters played better. FAN_SC picks rows, TIER_MODES modes. */
const FAN_BOOK = 'Spellcasting. The lurker is a 7th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). The lurker has the following wizard spells prepared:\nCantrips (at will): fire bolt\n1st level (4 slots): magic missile\n2nd level (3 slots): hold person\n3rd level (3 slots): fireball\n';
const FAN_LEG = 'Legendary Actions\nThe lurker can take 3 legendary actions.\nRake. The lurker makes one rake attack.\n';
const FAN_ROWS = {
  possess: [3, '', '', 'Body Theft (Recharge 6). One humanoid within 5 feet of the lurker must succeed on a DC 15 Charisma saving throw or be possessed by the lurker; the lurker then disappears, and the target is incapacitated and loses control of its body.', /controls the body/, 'possess'],
  castany: [1, FAN_BOOK, FAN_LEG, 'Quick Word (Costs 2 Actions). The lurker casts any spell it knows, expending a spell slot as normal.', /Quick Word/],
  rage: [3, '', 'Bonus Actions\n', 'Bog Fury (1/Day). The lurker enters a rage for 1 minute. While raging, it has advantage on melee attack rolls, deals an extra 3 damage with melee attacks, and has resistance to bludgeoning, piercing, and slashing damage.', /Bog Fury/],
};
function playRound3(N) {
  for (const k of (process.env.FAN_SC || 'possess,castany,rage').split(',')) {
    const [n, traits, more, line, said, w] = FAN_ROWS[k];
    const M = { used: r => r.events.filter(e => said.test(e.text || '')).length };
    console.log(`\nFAN ${k}: ${n} Reed Lurker(s) vs Fighter, Wizard, Cleric, Rogue\n  ` + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('used', 8)].join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const [arm, x] of [['without', -1]].concat(w ? [['zero', 0], ['on', 1], ['double', 2]] : [['on', 1]])) {
      const encounters = () => {
        const m = homemade(reed(traits, more + (x < 0 ? '' : line)), 'reed', n);
        if (n === 1) m.hp = Math.round(m.hp * 2.2);
        if (w) m.ext.aiProfile = { round3: { [w]: Tac.AI_BASE.round3[w] * Math.max(0, x) } };
        return [{ monsters: [m] }];
      };
      console.log(row(pad(know + ' ' + arm, 14), play({ name: 'FAN', party: FOUR, encounters, metrics: M, record: true, know: { party: know, foes: know } }, N)));
    }
  }
}
/* ---- lowered scores, a next attack's bonus, uses regained (docs/ai-v2.md, the section of that name) ----
   node tests/ai-compare.js 200 '^PORT': Reed Lurkers without the mechanic, with it, and with its weight at 0 and double (oath: the party's weight, the other
   rows the monsters'). shadow: ten official Shadows. Lower party win = the monsters played better. PORT_SC picks rows, TIER_MODES modes. */
const PORT_ROWS = {
  drain: [3, '', "Sap Rake. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 22 (4d8 + 4) necrotic damage, and the target's Strength score is reduced by 1d4. The target dies if this reduces its Strength to 0.", 'drain', ['zero', 'mod'], /score drops/],
  wail: [3, '', "Wail (Recharge 5-6). Each creature in a 20-foot cone must succeed on a DC 15 Constitution saving throw or have its Strength score reduced by 2d4. The target dies if this reduces its Strength to 0.", 'drain', ['zero', 'mod'], /score drops/],
  shadow: [10, null, '', 'drain', ['zero', 'mod'], /score drops/],
  bellow: [3, '', "Mud Song (Recharge 6). Each creature in a 20-foot cone must make a DC 15 Dexterity saving throw, taking 35 (10d6) poison damage on a failed save.\nBellow. Each creature within 10 feet must make a DC 15 Constitution saving throw, taking 10 (3d6) thunder damage on a failed save. The lurker then regains any expended uses of its songs.", 'drain', ['refresh'], /regains the use/],
  oath: [3, 'Glass Oath. Each time it is hit, the attacker gains a +4 bonus to its next attack roll.', '', 'vocab', ['nextHit'], /to its attack roll/],
};
function playPorter(N) {
  for (const k of (process.env.PORT_SC || Object.keys(PORT_ROWS).join(',')).split(',')) {
    const [n, traits, line, group, words, said] = PORT_ROWS[k];
    const M = { used: r => r.events.filter(e => said.test(e.text || '')).length };
    console.log(`\nPORT ${k}: ${n} vs Fighter, Wizard, Cleric, Rogue (${group}.${words.join(', ')})\n  ` + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('used', 8)].join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const [arm, x] of [['without', -1], ['zero', 0], ['on', 1], ['double', 2]]) {
      const w = {}; for (const q of words) w[q] = Tac.AI_BASE[group][q] * Math.max(0, x);
      const encounters = () => {
        const m = traits === null ? homemade(D.M.find(x => x.name === 'Shadow').text, 'reed', n) : homemade(reed(x < 0 ? '' : traits, x < 0 ? (k === 'bellow' ? line.split('\n')[0] : line.replace(/, and the target's Strength[^]*$/, '.')) : line), 'reed', n);
        if (traits === null && x < 0) for (const a of m.actions) if (a.ext.onHit) delete a.ext.onHit.scoreDrain;
        if (k !== 'oath') m.ext.aiProfile = clone({ [group]: w });
        return [{ monsters: [m] }];
      };
      const players = () => FOUR.map(pc).map(c => { if (k === 'oath') c.ext = Object.assign({}, c.ext, { aiProfile: Object.assign({ base: 'balanced' }, clone({ [group]: w })) }); return c; });
      console.log(row(pad(know + ' ' + arm, 14), play({ name: 'PORT', players, encounters, metrics: M, record: true, know: { party: know, foes: know } }, N)));
    }
  }
}
/* ---- statblocks with items (docs/ai-v2.md "Statblocks with items") ----
   node tests/ai-compare.js 200 '^GEAR': three Toll Wardens as they are, and with items given by hand. 'mixed' is a blade's fire inside a routine of two weapons, with ext.swings
   and with it taken off (the fire never lands). Lower party win = the monsters played better. GEAR_SC picks rows, TIER_MODES modes. */
const GEAR_ITEMS = {
  blade: 'Ember Edge\nWeapon (longsword), rare (requires attunement)\nYou gain a +1 bonus to attack and damage rolls made with this magic weapon. When you hit a creature with it, the target takes an extra 1d6 fire damage.',
  wand: 'Rod of Cinders\nRod, rare (requires attunement)\nThis rod has 3 charges. While holding it, you can use an action to expend 1 charge to cast fireball (save DC 15).',
  cloak: 'Cloak of Reeds\nWondrous item, rare (requires attunement)\nWhile wearing this cloak, you gain a +1 bonus to AC and saving throws. You have resistance to fire damage.',
  jar: 'Jar of Mist Wine\nWondrous item, rare\nWhen opened, a cloud of gas fills a 20-foot-radius sphere. Each creature in the cloud must succeed on a DC 15 Wisdom saving throw or be incapacitated for 1 minute. At the end of each of its turns, the target can repeat the saving throw, ending the effect on a success.',
};
const GEAR_ROWS = { blade: ['blade'], wand: ['wand'], cloak: ['cloak'], jar: ['jar'], all: ['blade', 'wand', 'cloak', 'jar'], mixed: ['blade'] };
const tollWarden = mixed => homemade(`Toll Warden\nMedium humanoid, any alignment\nArmor Class 17 (plate)\nHit Points 120 (16d8 + 48)\nSpeed 30 ft.\nSTR DEX CON INT WIS CHA\n18 (+4) 12 (+1) 16 (+3) 10 (+0) 12 (+1) 14 (+2)\nSenses passive Perception 11\nLanguages Common\nChallenge 6 (2,300 XP)\nActions
Multiattack. The warden makes ${mixed ? 'two longsword attacks and one dagger attack' : 'three longsword attacks'}.\nLongsword. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 8 (1d8 + 4) slashing damage.\nDagger. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 6 (1d4 + 4) piercing damage.`, 'toll', mixed ? 4 : 3);
function playGear(N) {
  for (const k of (process.env.GEAR_SC || Object.keys(GEAR_ROWS).join(',')).split(',')) {
    const M = { used: r => r.events.filter(e => /Ember Edge|Rod of Cinders|Jar of Mist Wine/.test(e.text || '')).length };
    console.log(`\nGEAR ${k}: ${k === 'mixed' ? 4 : 3} Toll Wardens vs Fighter, Wizard, Cleric, Rogue\n  ` + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('used', 8)].join(' '));
    for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of ['without'].concat(k === 'mixed' ? ['no swings'] : [], ['with'])) {
      const encounters = () => {
        const m = tollWarden(k === 'mixed');
        if (arm !== 'without') GEAR_ROWS[k].forEach(x => Parser.giveWriteUp(m, GEAR_ITEMS[x], { weapon: 'Longsword' }));
        if (arm === 'no swings') m.actions.forEach(a => { if (a.ext) delete a.ext.swings; });
        m.actions.forEach((a, i) => { a.id = 'toll' + i; });
        return [{ monsters: [m] }];
      };
      console.log(row(pad(know + ' ' + arm, 14), play({ name: 'GEAR', party: FOUR, encounters, metrics: M, record: true, know: { party: know, foes: know } }, N)));
    }
  }
}
/* ---- the v2 custom mechanics in the scoring (docs/ai-v2.md "The v2 custom mechanics in the scoring") ----
   node tests/ai-compare.js 200 '^VOC'   (TIER_MODES=open picks the modes; VOC_ARMS='on,off' the arms). Both sides' knowledge is the row's mode.
   Arms: on (AI_BASE.vocab as it is), off (every vocab weight 0: the play before these terms), party (only the party reads them), foes (only the
   monsters do). The Ashen Warden (tests/statblocks/ashen-warden.txt, with the Cinder Brand that tests/run.js pastes in), then one small
   scenario per word on SRD monsters given that word. Lower party win = the monsters played better. */
const VOC_ZERO = () => { const z = {}; for (const k in Tac.AI_BASE.vocab) z[k] = 0; return z; };
const vocOff = spec => { const b = typeof spec === 'string' ? { base: spec } : Object.assign({}, spec); b.vocab = VOC_ZERO(); return b; };
const CINDER_BRAND = [
  { name: 'Cinder Brand', when: 'onHit', if: [{ marked: { name: 'Cinder', min: 2 } }], do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 16 } } }, { unmark: 'Cinder' }] },
  { name: 'Cinder Brand', when: 'onHit', do: [{ mark: { name: 'Cinder', cap: 2 } }] },
];
const warden = hp => { const m = statblock('ashen-warden.txt'); m.ext.traits = m.ext.traits.concat(clone(CINDER_BRAND)); if (hp) m.hp = hp; return m; };
const wardenTrait = n => clone(statblock('ashen-warden.txt').ext.traits.filter(t => t.name === n));
// an SRD monster given some traits (its own id and name, so the party's memory of the plain one is not shared)
const withTraits = (name, count, tag, traits) => { const m = mon(name, count); m.id += '-' + tag; m.name = tag + ' ' + m.name; m.actions.forEach(a => { a.id += '-' + tag; }); m.ext.traits = traits; return m; };
const VOC_METRICS = {
  'absorbed': r => r.events.filter(e => e.kind === 'heal' && /absorbs \d+/.test(e.text || '')).reduce((t, e) => t + +e.text.match(/absorbs (\d+)/)[1], 0),
  'retal dmg': r => r.events.filter(e => e.kind === 'attack' && / hurts /.test(e.text || '') && teamOf(r, e.target) === 'party' && /Fire Form|Thorns/.test(e.text || '')).reduce((t, e) => t + (e.dmg || 0), 0),
  'stops': r => r.events.filter(e => /stopped in its tracks/.test(e.text || '')).length,
  'redirects': r => r.events.filter(e => e.kind === 'react' && /the hit meant for/.test(e.text || '')).length,
  'brand prone': r => r.events.filter(e => /knocked prone \(.*Cinder Brand\)/.test(e.text || '')).length,
  'trips': r => r.events.filter(e => /knocked prone \(.*Tripping Slam\)/.test(e.text || '')).length,  'foe adv atk': r => r.events.filter(e => e.kind === 'attack' && teamOf(r, e.uid) === 'foes' && /\(adv/.test(e.text || '')).length,
};
const VOC_SCENARIOS = [
  { name: 'VOC warden: the Ashen Warden (190 HP, Cinder Brand) + 2 Goblin Warriors vs the default party', players: () => clone(D.PP), encounters: () => [{ monsters: [warden(), mon('Goblin Warrior', 2)] }] },
  { name: 'VOC absorb: 3 Ogres with Fire Absorption + 4 Goblin Warriors vs Wizard, Sorcerer, Fighter, Cleric', party: ['Wizard', 'Sorcerer', 'Fighter', 'Cleric'],
    encounters: () => [{ monsters: [withTraits('Ogre', 3, 'Fire-eater', wardenTrait('Fire Absorption')), mon('Goblin Warrior', 4)] }] },
  { name: 'VOC retaliate: 6 Ogres with Thorns (2d10 fire to a melee hitter within 5 ft) vs Fighter, Barbarian, Paladin, Ranger', party: ['Fighter', 'Barbarian', 'Paladin', 'Ranger'],
    encounters: () => [{ monsters: [withTraits('Ogre', 6, 'Thorned', [{ name: 'Thorns', when: 'onDamaged', if: [{ attack: true }, { melee: true }, { within: 5 }], do: [{ damage: { dice: '2d10', type: 'fire' } }] }])] }] },
  { name: 'VOC guard: 3 Hill Giants with Shield the Forge + 6 Goblin Warriors vs Fighter, Wizard, Cleric, Rogue', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'],
    encounters: () => [{ monsters: [withTraits('Hill Giant', 3, 'Shield', wardenTrait('Shield the Forge')), mon('Goblin Warrior', 6)] }] },
  { name: 'VOC enter: 3 Hill Giants with Grasping Cinders vs Fighter, Barbarian, Monk, Rogue, 30 ft apart', party: MARTIALS, layout: { gapFt: 30 },
    encounters: () => [{ monsters: [withTraits('Hill Giant', 3, 'Cinder', wardenTrait('Grasping Cinders'))] }] },
  { name: 'VOC aura: 4 Hobgoblin Captains (Aura of Authority) + 4 Guards vs Fighter, Wizard, Cleric, Rogue', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'],
    encounters: () => [{ monsters: [mon('Hobgoblin Captain', 4), mon('Guard', 4)] }] },
  { name: 'VOC hot: 6 Ogres with Searing Heat (3d6 fire to a foe starting its turn within 10 ft) vs Fighter, Wizard, Cleric, Rogue', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'],
    encounters: () => [{ monsters: [withTraits('Ogre', 6, 'Searing', [{ name: 'Searing Heat', when: 'nearTurnStart', if: [{ within: 10 }, { foe: true }], do: [{ damage: { dice: '3d6', type: 'fire' } }] }])] }] },
  { name: 'VOC mark: 3 Hill Giants with the Cinder Brand vs Fighter, Barbarian, Monk, Rogue', party: MARTIALS,
    encounters: () => [{ monsters: [withTraits('Hill Giant', 3, 'Brand', clone(CINDER_BRAND))] }] },
  { name: 'VOC phase: 3 Hill Giants with Undying Core (half HP back at 0, once) + 3 Goblin Warriors vs Fighter, Wizard, Cleric, Rogue', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'],
    encounters: () => [{ monsters: [withTraits('Hill Giant', 3, 'Undying', [{ name: 'Undying Core', when: 'afterDamaged', if: [{ hpBelow: 0 }], once: 'fight', do: [{ heal: { pct: 50 } }] }]), mon('Goblin Warrior', 3)] }] },
  { name: 'VOC lone: 2 Hill Giants with Lone Furnace (advantage with no ally within 30 ft) + 2 Goblin Warriors vs Fighter, Barbarian, Monk, Rogue', party: MARTIALS,
    encounters: () => [{ monsters: [withTraits('Hill Giant', 2, 'Lone', wardenTrait('Lone Furnace')), mon('Goblin Warrior', 2)] }] },
  { name: 'VOC sear: 3 Hill Giants with Searing Club (a hit also deals 2d8 fire, DC 14 Constitution for half) vs Fighter, Barbarian, Monk, Rogue', party: MARTIALS,
    encounters: () => [{ monsters: [withTraits('Hill Giant', 3, 'Searing', [{ name: 'Searing Club', when: 'onHit', do: [{ damage: { dice: '2d8', type: 'fire', save: { ability: 'con', dc: 14, half: true } } }] }])] }] },
  { name: 'VOC trip: 3 Hill Giants with Tripping Slam (a hit knocks prone, DC 14 Strength) vs Fighter, Barbarian, Monk, Rogue', party: MARTIALS,
    encounters: () => [{ monsters: [withTraits('Hill Giant', 3, 'Tripping', [{ name: 'Tripping Slam', when: 'onHit', do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 14 } } }] }])] }] },
];
function playVoc(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(VOC_METRICS).map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  for (const know of (process.env.TIER_MODES || 'open,learn,blind').split(',')) for (const arm of (process.env.VOC_ARMS || 'on,off,party,foes').split(',')) {
    const offP = arm === 'off' || arm === 'foes', offF = arm === 'off' || arm === 'party';
    const encounters = () => { const es = sc.encounters(); if (offF) for (const e of es) for (const m of e.monsters) m.ext.aiProfile = vocOff(m.ext.aiProfile || {}); return es; };
    const players = () => { const ps = sc.players ? sc.players() : sc.party.map(pc); if (offP) for (const p of ps) p.ext = Object.assign({}, p.ext, { aiProfile: vocOff((p.ext && p.ext.aiProfile) || 'balanced') }); return ps; };
    const r = play(Object.assign({}, sc, { players, encounters, metrics: VOC_METRICS, record: true, know: { party: know, foes: know } }), N);
    console.log(row(pad(know + ' ' + arm, 14), r));
  }
}
// a sniper wants room: the default 24 × 16 field, with the party placed as usual (FIO_LAYOUT=walled puts the play-hash wall map down instead)
const FIO_LAYOUT = process.env.FIO_LAYOUT === 'walled' ? (() => { const cells = {}; for (let y = 0; y < 16; y++) if (y < 6 || y > 9) cells['11,' + y] = { t: 'wall' }; for (let y = 2; y < 14; y++) for (let x = 3; x <= 5; x++) cells[x + ',' + y] = { h: 2 }; return { gapFt: 30, terrain: { cells } }; })() : undefined;
/* ---- combat style (docs/ai-v2.md "Combat style"): the presets and sliders on one side, the same seeds for every arm ----
   node tests/ai-compare.js 200 '^STYLE'. Every preset and each slider's two ends, set on the whole party or on every monster; the CONTROL rows give the
   Controller and Artillery presets (their control multipliers) to the K fights' casters. */
const styleParty = () => ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(pc);
const STYLE_SCENARIOS = [
  { name: 'STYLE A: Fighter, Cleric, Wizard, Rogue vs 2 Hill Giants', encounters: () => [{ monsters: [mon('Hill Giant', 2)] }] },
  { name: 'STYLE B: the same party, a day: 6 Gnoll Warriors / 3 Ogres / Mage + 4 Guards', encounters: () => [{ monsters: [mon('Gnoll Warrior', 6)] }, { monsters: [mon('Ogre', 3)], shortRest: true }, { monsters: [mon('Mage'), mon('Guard', 4)] }] },
];
const STYLE_ARMS = ['balanced'].concat(['aggressive', 'cautious', 'protector', 'assassin', 'berserker', 'skirmisher', 'controller', 'artillery', 'support'].map(base => ({ label: base, spec: base })),
  ['focus', 'target', 'spend', 'risk'].reduce((t, k) => t.concat([-2, 2].map(v => ({ label: k + (v > 0 ? ' +2' : ' -2'), spec: { sliders: { [k]: v } } }))), []));
/* what a style should visibly change, for the side it is set on: distinct enemies attacked per round, averaged over the day's fights (focus); the share
   of attack rolls aimed at their casters (targets: the party's in the one fight with a Mage, the monsters' averaged over the fights); the party's spells a day (resources) */
const styleMetrics = team => ({
  'foes/rd': (r, k, nf) => {
    const rounds = []; let seen = null;
    for (const e of r.events) {
      if (e.kind === 'round') { if (seen && seen.size) rounds.push(seen.size); seen = new Set(); }
      else if (seen && e.kind === 'attack' && e.target && teamOf(r, e.uid) === team) seen.add(e.target);
    }
    if (seen && seen.size) rounds.push(seen.size);
    return rounds.length ? rounds.reduce((t, n) => t + n, 0) / rounds.length / nf : 0;
  },
  'on casters': (r, k, nf) => {
    const casterName = team === 'party' ? /^(Mage)\b/ : /^(Cleric|Wizard)\b/;
    const hits = r.events.filter(e => e.kind === 'attack' && e.target && teamOf(r, e.uid) === team);
    const on = hits.filter(e => { const t = r.units.find(x => x.uid === e.target); return t && casterName.test(t.name); }).length;
    return hits.length ? on / hits.length / (team === 'party' ? 1 : nf) : 0;
  },
  'slot levels': r => casts(r).filter(c => teamOf(r, c.uid) === team).reduce((t, c) => t + (c.L || 0), 0),     // counted for party casters only: 0 on the monsters' rows
});
function playStyle(N, filter) {
  const styled = (list, spec) => list.forEach(c => { c.ext = Object.assign({}, c.ext, { aiProfile: clone(spec) }); });
  const head = () => console.log('  ' + [pad('', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('foes/rd', 9), lpad('on casters', 12), lpad('slot levels', 13)].join(' '));
  const line = (label, o) => console.log('  ' + pad(label, 14) + row('', o).slice(6));
  for (const sc of STYLE_SCENARIOS) for (const side of ['party', 'monsters']) {
    if (!filter.test(sc.name)) continue;
    console.log(`\n${sc.name}: the style on the ${side} (the last three columns are for that side)`);
    head();
    const only = process.env.STYLE_ARMS ? process.env.STYLE_ARMS.split(',') : null;     // STYLE_ARMS='balanced,spend -2' runs just those
    for (const arm of STYLE_ARMS.filter(a => !only || only.includes(a.label || a))) {
      const spec = typeof arm === 'string' ? null : arm.spec;
      const run = { players: styleParty, encounters: !spec || side === 'party' ? sc.encounters : () => { const es = sc.encounters(); es.forEach(e => styled(e.monsters, spec)); return es; } };
      line(typeof arm === 'string' ? arm : arm.label, play(Object.assign(run, { record: true, metrics: styleMetrics(side === 'party' ? 'party' : 'foes') }), N, spec && side === 'party' ? pl => styled(pl, spec) : null));
    }
  }
  for (const sc of CTL_SCENARIOS.filter(s => /^K[128]:/.test(s.name))) {
    if (!filter.test('STYLE CONTROL')) continue;
    console.log('\nSTYLE CONTROL ' + sc.name);
    console.log('  ' + [pad('', 14), lpad('party win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6), lpad('ctl casts', 11)].join(' '));
    for (const base of ['balanced', 'controller', 'artillery']) line(base, play(Object.assign({ record: true, metrics: { 'ctl casts': CTL_METRICS['ctl casts'] } }, sc), N, base === 'balanced' ? null : pl => pl.filter(p => p.ext && p.ext.spellbook).forEach(p => styled([p], base))));
  }
}
/* ---- running ---- */
// sweeps: AI_W='{"control":1.5}' (and AI_PACING, AI_BURN) merge into every party member's profile, on top of a scenario's own tweak
const AI_OVER = ['w', 'pacing', 'burn', 'react', 'summon', 'shape'].reduce((o, k) => { const v = process.env['AI_' + k.toUpperCase()]; if (v) (o = o || {})[k] = JSON.parse(v); return o; }, null);
const aiOver = spec => {
  const base = typeof spec === 'string' ? { base: spec } : Object.assign({}, spec);
  for (const k in AI_OVER) base[k] = Object.assign({}, base[k], AI_OVER[k]);
  return base;
};
if (process.env.AI_THREAT) Object.assign(Tac.AI_BASE.threat, JSON.parse(process.env.AI_THREAT));
// sweeps of the custom-mechanics weights (AI_BASE.trait; docs/custom-mechanics.md): AI_TRAIT='{"accrue":0}' patches every built profile, monsters' tiers included
if (process.env.AI_MAN) { const mw = JSON.parse(process.env.AI_MAN); [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES), Object.values(Tac.TIER_PROFILES || {})).forEach(p => { if (p && p.man) Object.assign(p.man, mw); }); }     // AI_MAN='{"hold":0.1}' (Phase 11)
if (process.env.AI_TRAIT) { const tw = JSON.parse(process.env.AI_TRAIT); [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES), Object.values(Tac.TIER_PROFILES || {})).forEach(p => { if (p && p.trait) Object.assign(p.trait, tw); }); }     // sweeps: AI_THREAT='{"useSave":0}'
// sweeps of the v2 custom-mechanics weights (AI_BASE.vocab; docs/ai-v2.md "The v2 custom mechanics in the scoring"): AI_VOCAB='{"revive":0.5}' patches every built profile
if (process.env.AI_VOCAB) { const vw = JSON.parse(process.env.AI_VOCAB); [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES), Object.values(Tac.TIER_PROFILES || {})).forEach(p => { if (p && p.vocab) Object.assign(p.vocab, vw); }); }
// any group: AI_SET='{"w":{"worthHp":0},"boss":{"lrConc":0}}' patches those groups of every built profile (docs/ai-v2.md "Scan findings 7, 9 and 10")
if (process.env.AI_SET) { const sw = JSON.parse(process.env.AI_SET); [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES), Object.values(Tac.TIER_PROFILES || {})).forEach(p => { for (const g in sw) if (p && p[g]) Object.assign(p[g], sw[g]); }); }
// one side only: AI_SET_PARTY patches the party's profiles (AI_BASE and the presets), AI_SET_FOES the monster tiers'
if (process.env.AI_SET_PARTY) { const sw = JSON.parse(process.env.AI_SET_PARTY); [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES)).forEach(p => { for (const g in sw) if (p && p[g]) Object.assign(p[g], sw[g]); }); }
if (process.env.AI_SET_FOES) { const sw = JSON.parse(process.env.AI_SET_FOES); Object.values(Tac.TIER_PROFILES || {}).forEach(p => { for (const g in sw) if (p && p[g]) Object.assign(p[g], sw[g]); }); }
// KNOW=learn: the party's knowledge in every scenario that doesn't name its own. V2ONLY=1: skip the old-AI and no-burn arms. THREAT=bounds: learn with the bloodied reading alone, THREAT=off: the classic reading.
const KNOW = process.env.KNOW ? { party: process.env.KNOW } : undefined, V2ONLY = process.env.V2ONLY === '1';
/* ---- light, sight, invisibility and hiding (Phase 10; docs/ai-v2.md "Phase 10") ----
   Each row: the fight in bright light (as before Phase 10), then in its light with the AI's sight terms off (light.sight, sightDanger,
   obscureRounds 0: the rules still apply) and on. Metrics: hides (party / foes), unseen (attack rolls made by or against an unseen creature),
   zone casts (Darkness, Fog Cloud, Daylight), invisible (Invisibility / Greater Invisibility cast) */
const LIGHT_METRICS = {
  'hideP': r => r.events.filter(e => /: (Cunning Action: )?Hide\b|Hide \(/.test(e.text || '') && e.kind !== 'fail' && teamOf(r, e.uid) === 'party').length,
  'hideF': r => r.events.filter(e => /: (Cunning Action: )?Hide\b|Hide \(/.test(e.text || '') && e.kind !== 'fail' && teamOf(r, e.uid) === 'foes').length,
  'zones': r => r.events.filter(e => e.kind === 'zone' && /fog|dark|light/.test(e.zkind || '')).length,
  'invis': r => r.events.filter(e => /: (Greater )?Invisibility/.test(e.text || '')).length,
};
const warlockDark = () => {
  const w = pc('Warlock');
  w.ext = Object.assign({}, w.ext, { senses: { devil: 120 } });
  w.actions.push({ id: 'wl-darkness', name: 'Darkness', actionSlot: 0, freq: { reset: 'sr', uses: 2 }, condition: 'default', targets: 4, type: 'debuff', target: 'enemy with most HP', saveDC: 0,
    buff: { duration: 'entire encounter', condition: 'Attacks with Disadvantage' }, ext: { range: 60, zone: { dark: true }, area: { shape: 'sphere', size: 15 }, wtOnly: true } });
  return w;
};
const lit = (encs, light) => encs.map(e => Object.assign(e, light ? { light } : {}));
const LIGHT_SCENARIOS = [
  { name: 'LIGHT1 a torch-lit party (no darkvision) vs goblins, then bugbears and a hobgoblin captain, in the dark', players: () => clone(D.PP), light: 'dark', day: 'Goblin Warrior*8,Goblin Boss*2/Bugbear Warrior*4,Hobgoblin Captain' },
  { name: 'LIGHT2 the same party vs gnolls and ghouls, then 3 Ogres, in dim light (should match bright)', players: () => clone(D.PP), light: 'dim', day: 'Gnoll Warrior*6,Ghoul*2/Ogre*3' },
  // (the saved day files predate senses: their monsters would carry torches, so this day is read fresh from the SRD)
  { name: "LIGHT3 Zaki's party (two with darkvision) vs ogres and goblins, a troll and dire wolves, two owlbears, in the dark", players: zaki, light: 'dark', day: 'Ogre*2,Goblin Warrior*6/Troll,Dire Wolf*3/Owlbear*2' },
  { name: 'LIGHT4 a Devil\'s Sight Warlock with Darkness, Fighter, Rogue vs bandits, then a Gladiator, in the dark', players: () => [warlockDark(), pc('Fighter'), pc('Rogue')], light: 'dark', day: 'Bandit Captain,Bandit*6/Gladiator,Bandit*2' },
  { name: 'LIGHT5 casters vs 2 Mages (Invisibility, Fly) and 4 Guards', players: () => ['Wizard', 'Cleric', 'Sorcerer', 'Warlock', 'Druid', 'Bard', 'Paladin', 'Ranger', 'Fighter'].map(pc), light: '', day: 'Mage*2,Guard*4' },
  { name: 'LIGHT6 the default party vs kobolds, then a Wight and zombies (Sunlight Sensitivity) in sunlight', players: () => clone(D.PP), light: 'sun', day: 'Kobold Warrior*14/Wight,Zombie*4' },
];
// harder twins (HARDER above): LIGHT1-3 and 6 won every day at 100 percent
LIGHT_SCENARIOS.push(
  harder(LIGHT_SCENARIOS[0], { foes: 2 }, 'twice the foes'),
  harder(LIGHT_SCENARIOS[1], { foes: 3.5 }, '3.5 times the foes'),
  harder(LIGHT_SCENARIOS[2], { foes: 2.5 }, '2.5 times the foes'),
  harder(LIGHT_SCENARIOS[5], { foes: 3, party: 3 }, '3 times the foes, three of the party'));
function playLight(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 18), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(LIGHT_METRICS).map(k => lpad(k, 8))).join(' '));
  // the profiles are merged once at load: the arm switches the light weights in every preset and tier profile (both sides)
  const Ls = [Tac.AI_BASE.light].concat(Object.keys(Tac.AI_PROFILES).map(k => Tac.AI_PROFILES[k].light), Object.keys(Tac.TIER_PROFILES).map(k => Tac.TIER_PROFILES[k].light));
  const keep = Ls.map(L => Object.assign({}, L));
  const enc = light => () => lit(sc.encounters ? sc.encounters() : fights(sc.day), light);
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) {
    const base = { players: sc.players, record: true, metrics: LIGHT_METRICS, know: { party: mode, foes: mode }, hard: sc.hard };
    if (sc.light) console.log(row(pad(mode + ' bright', 18), play(Object.assign({}, base, { encounters: enc('') }), N)));
    Ls.forEach(L => Object.assign(L, { sight: 0, sightDanger: 0, obscureRounds: 0 }));
    try { console.log(row(pad(mode + ' terms off', 18), play(Object.assign({}, base, { encounters: enc(sc.light) }), N))); } finally { Ls.forEach((L, i) => Object.assign(L, keep[i])); }
    console.log(row(pad(mode + ' terms on', 18), play(Object.assign({}, base, { encounters: enc(sc.light) }), N)));
  }
}
/* ---- map features (docs/ai-v2.md "Map features") ----
   Each row: the fight on the open field, then on the preset with the AI's map terms off (AI_BASE.map weights 0: the rules still apply) and on.
   Metrics: hzP / hzF (hazard damage the party / the foes took a day), lit (fuel squares set alight by fire spells), spread (fire spread events) */
const MAPS = load(['data/maps.js']);
vm.runInContext('globalThis.MP = MAP_PRESETS; globalThis.mapCells = mapPresetCells;', MAPS);
const MAP_METRICS = {
  'hzP': r => r.events.filter(e => e.kind === 'digest' && / damage from the (burning ground|acid|lava)$/.test(e.text || '') && teamOf(r, e.uid) === 'party').reduce((s, e) => s + (e.dmg || 0), 0),
  'hzF': r => r.events.filter(e => e.kind === 'digest' && / damage from the (burning ground|acid|lava)$/.test(e.text || '') && teamOf(r, e.uid) === 'foes').reduce((s, e) => s + (e.dmg || 0), 0),
  'lit': r => r.events.filter(e => e.kind === 'zone' && e.zkind === 'fire' && /sets \d+ squares? alight/.test(e.text || '')).reduce((s, e) => s + e.cells.length, 0),
  'spread': r => r.events.filter(e => e.kind === 'zone' && e.zkind === 'fire' && /spreads/.test(e.text || '')).length,
};
const MAP_SCENARIOS = [
  { name: 'MAP1 the default party vs goblins and bugbears, then an ogre band, in a burning village (fuel, a burning cart)', map: 'village', players: () => clone(D.PP), day: 'Goblin Warrior*8,Bugbear Warrior*2/Ogre*3,Goblin Warrior*4' },
  { name: 'MAP2 the default party vs bugbears and ogres, then a hill giant, in a lava cavern (dark, two bridges)', map: 'lava', players: () => clone(D.PP), day: 'Bugbear Warrior*3,Ogre*2/Hill Giant,Ogre' },
  { name: 'MAP3 the default party vs gnolls and ghouls, then 3 ogres, in an acid marsh', map: 'marsh', players: () => clone(D.PP), day: 'Gnoll Warrior*6,Ghoul*2/Ogre*3' },
  { name: "MAP4 Zaki's party at a night camp (dark, campfire) vs dire wolves and goblins, then two owlbears", map: 'camp', players: zaki, day: 'Dire Wolf*3,Goblin Warrior*6/Owlbear*2' },
  { name: 'MAP5 the default party vs bandits and a captain, then a gladiator, on a hilltop', map: 'hill', players: () => clone(D.PP), day: 'Bandit Captain,Bandit*6/Gladiator,Bandit*3' },
];
// harder twins (HARDER above): the five maps won every day at 100 percent, so the terrain terms had nothing to move
MAP_SCENARIOS.push(
  harder(MAP_SCENARIOS[0], { foes: 2.5 }, '2.5 times the foes'),
  harder(MAP_SCENARIOS[1], { foes: 3 }, '3 times the foes'),
  harder(MAP_SCENARIOS[2], { foes: 3.5 }, '3.5 times the foes'),
  harder(MAP_SCENARIOS[3], { foes: 3.5 }, '3.5 times the foes'),
  harder(MAP_SCENARIOS[4], { foes: 3 }, '3 times the foes'));
function playMap(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 18), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(MAP_METRICS).map(k => lpad(k, 8))).join(' '));
  const preset = MAPS.MP.find(p => p.id === sc.map), W = 24, H = 16;
  const layout = { gapFt: preset.gapFt, positions: {}, terrain: { cells: clone(MAPS.mapCells(preset, W, H)) } };
  const Ms = [Tac.AI_BASE.map].concat(Object.keys(Tac.AI_PROFILES).map(k => Tac.AI_PROFILES[k].map), Object.keys(Tac.TIER_PROFILES).map(k => Tac.TIER_PROFILES[k].map));
  const keep = Ms.map(M => Object.assign({}, M));
  const enc = () => lit(fights(sc.day), preset.light);
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) {
    const base = { players: sc.players, record: true, metrics: MAP_METRICS, know: { party: mode, foes: mode }, encounters: enc, hard: sc.hard };
    console.log(row(pad(mode + ' open field', 18), play(Object.assign({}, base, { layout: { gapFt: preset.gapFt, positions: {} } }), N)));
    Ms.forEach(M => Object.assign(M, { hazardStay: 0, hazardPath: 0, fireNext: 0, pushHazard: 0, ignite: 0, walkDrop: 0 }));
    try { console.log(row(pad(mode + ' terms off', 18), play(Object.assign({}, base, { layout }), N))); } finally { Ms.forEach((M, i) => Object.assign(M, keep[i])); }
    console.log(row(pad(mode + ' terms on', 18), play(Object.assign({}, base, { layout }), N)));
  }
}
/* ---- movement (docs/ai-v2.md "Movement review"): where v2 moves to attack from. Rows: the party's and the monsters' mode (open / learn / blind).
   Compare with the engine before the change: ENGINE=<old copy> node tests/ai-compare.js 200 '^MOVE'.
   Metrics a day: foe attacks on a prone party member (pr), with Advantage (prAdv); party attacks made with Disadvantage (disP) */
const MOVE_METRICS = {
  pr: r => { let n = 0; walk(r, (e, prev) => { if (e.kind === 'attack' && teamOf(r, e.target) === 'party' && teamOf(r, e.uid) === 'foes' && prev[e.target] && prev[e.target].conds && /Prone/.test(prev[e.target].conds)) n++; }); return n; },
  advF: r => r.events.filter(e => e.kind === 'attack' && teamOf(r, e.uid) === 'foes' && /\(adv/.test(e.text || '')).length,
  disF: r => r.events.filter(e => e.kind === 'attack' && teamOf(r, e.uid) === 'foes' && /\(dis/.test(e.text || '')).length,
  disP: r => r.events.filter(e => e.kind === 'attack' && teamOf(r, e.uid) === 'party' && /\(dis/.test(e.text || '')).length,
};
const moveMap = id => { const preset = MAPS.MP.find(p => p.id === id); return { gapFt: preset.gapFt, positions: {}, terrain: { cells: clone(MAPS.mapCells(preset, 24, 16)) } }; };
const MOVE_SCENARIOS = [
  { name: 'MOVE1 the default party vs dire wolves (they knock prone) / dire wolves and wolves', players: () => clone(D.PP), day: 'Dire Wolf*12/Dire Wolf*8,Wolf*10' },
  { name: 'MOVE2 Barbarian, Fighter, Monk, Rogue vs two dire wolf packs', party: MARTIALS, day: 'Dire Wolf*8/Dire Wolf*10' },
  { name: 'MOVE3 the default party vs gnoll archers and scouts in a forest (logs for cover)', players: () => clone(D.PP), day: 'Gnoll Warrior*12,Scout*6/Hobgoblin Warrior*10,Hobgoblin Captain*2', layout: moveMap('forest') },
  { name: 'MOVE4 Fighter, Wizard, Cleric, Ranger vs hobgoblin archers in the dungeon rooms (tables for cover)', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], day: 'Hobgoblin Warrior*10,Hobgoblin Captain/Gnoll Warrior*12', layout: moveMap('dungeon') },
  { name: 'MOVE5 Fighter, Wizard, Cleric, Ranger vs bugbears (10-ft reach) and goblin archers', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], day: 'Bugbear Warrior*6,Goblin Warrior*8/Bugbear Warrior*8' },
  { name: 'MOVE6 the default party vs bandits and captains in the corridor (crates for cover)', players: () => clone(D.PP), day: 'Bandit Captain*4,Bandit*12/Scout*10,Tough Boss*3', layout: moveMap('corridor') },
];
function playMove(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('mode', 6), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(MOVE_METRICS).map(k => lpad(k, 8))).join(' '));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    console.log(row(pad(mode, 6), play(Object.assign({}, sc, { record: true, metrics: MOVE_METRICS, know: { party: mode, foes: mode } }), N)));
}
/* ---- strike, then step back (docs/ai-v2.md "Strike, then step back"): the rest of the move after the action. Rows: the mode of both sides
   × the arm (STEP_ARMS, default 'on,back,off': both weights as shipped; w.stepWalk 0; both 0). Compare with the engine before the change:
   ENGINE=<old copy> STEP_ARMS=on node tests/ai-compare.js 200 '^STEP'.
   Metrics a day: steps back after the action by the party (bP) and the foes (bF), of them with a bonus Disengage (disP, disF) */
const stepBy = (r, side, dis) => { let n = 0; r.events.forEach((e, i) => { if (e.kind === 'intent' && /steps back after/.test(e.text || '') && teamOf(r, e.uid) === side && (!dis || /striking/.test(e.text))) n++; }); return n; };
const STEP_METRICS = { bP: r => stepBy(r, 'party'), bF: r => stepBy(r, 'foes'), disP: r => stepBy(r, 'party', true), disF: r => stepBy(r, 'foes', true) };
const STEP_SCENARIOS = [
  { name: 'STEP1 Fighter, Wizard, Cleric, Rogue vs goblins and goblin bosses (Nimble Escape)', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Goblin Warrior*16,Goblin Boss*3/Goblin Warrior*14,Goblin Boss*2,Worg*5' },
  { name: 'STEP2 Barbarian, Fighter, Monk, Rogue vs zombies and ogre zombies (slow foes)', party: MARTIALS, day: 'Zombie*10,Ogre Zombie*4/Ogre Zombie*6,Zombie*6' },
  { name: 'STEP3 the default party vs giant wasps, pteranodons and gargoyles (Flyby)', players: () => clone(D.PP), day: 'Giant Wasp*12,Pteranodon*10/Gargoyle*8,Giant Wasp*6' },
  { name: 'STEP4 Fighter, Wizard, Cleric, Rogue vs goblins and worgs in the dungeon rooms', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Goblin Warrior*16,Goblin Boss*3/Goblin Warrior*14,Worg*6', layout: moveMap('dungeon') },
  { name: 'STEP5 Fighter, Wizard, Cleric, Rogue vs panthers and tigers (Nimble Escape)', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Panther*12,Tiger*2/Tiger*6,Panther*6' },
  { name: 'STEP6 Fighter, Wizard, Cleric, Ranger vs scouts and bandits (archers walk back)', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], day: 'Scout*8,Bandit*6/Bandit Captain*2,Scout*6,Bandit*4' },
];
function playStep(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('mode', 12), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(STEP_METRICS).map(k => lpad(k, 8))).join(' '));
  const Pp = [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES)).filter(p => p && p.w), Pt = Object.values(Tac.TIER_PROFILES || {}).filter(p => p && p.w), Ps = Pp.concat(Pt);
  // party / foes: on for that side only (the other side's profiles at 0)
  const ARMS = { on: null, back: { stepWalk: 0 }, off: { stepBack: 0, stepWalk: 0 }, party: { stepBack: 0, stepWalk: 0, only: Pt }, foes: { stepBack: 0, stepWalk: 0, only: Pp } };
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) for (const arm of (process.env.STEP_ARMS || 'on,back,off').split(',')) {
    const keep = Ps.map(p => ({ stepBack: p.w.stepBack, stepWalk: p.w.stepWalk }));
    if (ARMS[arm]) (ARMS[arm].only || Ps).forEach(p => { for (const k in ARMS[arm]) if (k !== 'only' && k in p.w) p.w[k] = ARMS[arm][k]; });
    try { console.log(row(pad(mode + ' ' + arm, 12), play(Object.assign({}, sc, { record: true, metrics: STEP_METRICS, know: { party: mode, foes: mode } }), N))); }
    finally { Ps.forEach((p, i) => { for (const k in keep[i]) if (keep[i][k] === undefined) delete p.w[k]; else p.w[k] = keep[i][k]; }); }
  }
}
/* ---- the SRD audit's gaps (docs/ai-v2.md "Burrowing" and after): rows are the mode of both sides × an arm that patches weight groups of
   every profile (GAP_ARMS picks arms by name). Compare with main: ENGINE=<old copy> GAP_ARMS=on node tests/ai-compare.js 200 '^BUR'. */
const evCount = (r, re, side) => r.events.filter(e => re.test(e.text || '') && (!side || teamOf(r, e.uid) === side)).length;
function playArms(sc, N, metrics, arms) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('mode', 14), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(metrics).map(k => lpad(k, 8))).join(' '));
  const Ps = [Tac.AI_BASE].concat(Object.values(Tac.AI_PROFILES), Object.values(Tac.TIER_PROFILES || {})).filter(p => p && p.w);
  const pick = (process.env.GAP_ARMS || Object.keys(arms).join(',')).split(',');
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) for (const arm of pick) {
    const set = arms[arm] || {}, keep = Ps.map(p => { const k = {}; for (const g in set) k[g] = Object.assign({}, p[g]); return k; });
    Ps.forEach(p => { for (const g in set) if (p[g]) Object.assign(p[g], set[g]); });
    try { console.log(row(pad(mode + ' ' + arm, 14), play(Object.assign({}, sc, { record: true, metrics, know: { party: mode, foes: mode } }), N))); }
    finally { Ps.forEach((p, i) => { for (const g in keep[i]) if (p[g]) { for (const k in p[g]) if (!(k in keep[i][g])) delete p[g][k]; Object.assign(p[g], keep[i][g]); } }); }
  }
}
// burrowing: dives (back under after acting), times it came up, readied swings that met it
// (grab: a burrower grappled, by a readied grab or on a turn; docs/ai-v2.md "Answers to a burrower")
const BUR_METRICS = { dive: r => evCount(r, /goes back under/), up: r => evCount(r, /comes up/), ready: r => evCount(r, /readied attack: .* comes into reach/),
  grab: r => evCount(r, /: Grapple, DC \d+ save -?\d+ — grappled/, 'party') };
const BUR_ARMS = { on: null, off: { w: { dig: 0, stepDig: 0 } }, noready: { react: { readyUnder: 0 } }, nograb: { react: { readyGrab: 0 }, man: { pinDive: 0 } } };
const BUR_SCENARIOS = [
  { name: 'BUR1 Fighter, Wizard, Cleric, Rogue vs a bulette / two bulettes', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Bulette/Bulette*2' },
  { name: 'BUR2 the default party vs ankhegs / ankhegs and giant badgers', players: () => clone(D.PP), day: 'Ankheg*4/Ankheg*3,Giant Badger*3' },
  { name: 'BUR3 Barbarian, Fighter, Monk, Rogue vs a young blue dragon', party: MARTIALS, day: 'Young Blue Dragon' },
  { name: 'BUR4 the default party vs a purple worm', players: () => clone(D.PP), day: 'Purple Worm' },
  { name: 'BUR5 Fighter, Wizard, Cleric, Ranger vs xorns and an earth elemental in the dungeon rooms', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], day: 'Xorn*2,Earth Elemental', layout: moveMap('dungeon') },
  { name: 'BUR6 the default party vs bulettes in the dungeon rooms', players: () => clone(D.PP), day: 'Bulette*2', layout: moveMap('dungeon') },
];
// squeezing (docs/ai-v2.md "Squeezing"): a big creature through a gap one size smaller. Arms: on, and the AI's squeeze danger off (the rule stays: the reach map still
// charges the extra foot and the rolls still change). Before the rule: ENGINE=<old copy> GAP_ARMS=on node tests/ai-compare.js 200 '^SQZ'. Metric: squeezes made
const SQZ_METRICS = { sqz: r => evCount(r, /squeezes through/) };
const SQZ_ARMS = { on: null, off: { map: { squeeze: 0 } } };
/* long range (docs/ai-v2.md "Long range and the next turn's attack"): made-up throwers and archers (tests/statblocks/longrange-*-homebrew.txt) and the
   ogres that showed it. Arms: the setup term as shipped (on), off (w.setup 0), at 1 (hi). Metrics a day: the foes' attacks past the normal range (farF),
   all their ranged attacks (shotF), their melee attacks (melF), the party's attacks past the normal range (farP) */
const LR_TEXT = ['hurler', 'archer', 'raider', 'stalker'].map(k => fs.readFileSync(path.join(__dirname, 'statblocks', 'longrange-' + k + '-homebrew.txt'), 'utf8')).join('\n\n');
const lrMon = (name, count) => {
  const m = clone(Parser.parse(LR_TEXT).monsters.find(x => x.name === name)), id = 'lr-' + name.toLowerCase().replace(/\W+/g, '-');
  m.id = id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = id + i; });
  return m;
};
const lrFights = spec => spec.split('/').map(g => ({ monsters: g.split(',').map(s => { const [n, c] = s.trim().split('*'); return D.M.some(x => x.name === n) ? mon(n, +c || 1) : lrMon(n, +c || 1); }) }));
const atkBy = (r, side, f) => r.events.filter(e => e.kind === 'attack' && e.uid && teamOf(r, e.uid) === side && f(e)).length;
const LR_METRICS = { farF: r => atkBy(r, 'foes', e => e.far), shotF: r => atkBy(r, 'foes', e => e.ranged), melF: r => atkBy(r, 'foes', e => !e.ranged), farP: r => atkBy(r, 'party', e => e.far) };
const LR_ARMS = { on: null, off: { w: { setup: 0 } }, hi: { w: { setup: 1 } } };
const LR_SCENARIOS = [
  { name: 'LONG1 Fighter, Wizard, Cleric, Rogue vs crag hurlers (club, or a stone at 30/120) / hurlers and archers', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], encounters: () => lrFights('Crag Hurler*4/Crag Hurler*3,Fenwatch Archer*3') },
  { name: 'LONG2 the default party vs fenwatch archers (shortbow 80/320) / archers and spear raiders', players: () => clone(D.PP), encounters: () => lrFights('Fenwatch Archer*8/Fenwatch Archer*5,Spear Raider*4') },
  { name: 'LONG3 Barbarian, Fighter, Monk, Rogue vs spear raiders (javelins, thrown 30/120) / raiders and hurlers', party: MARTIALS, encounters: () => lrFights('Spear Raider*8/Crag Hurler*3,Spear Raider*4') },
  { name: 'LONG4 Fighter, Wizard, Cleric, Ranger vs deadeye stalkers (Sharpshooter: no need to close) / stalkers and hurlers', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], encounters: () => lrFights('Deadeye Stalker*5/Deadeye Stalker*3,Crag Hurler*3') },
  { name: 'LONG5 the default party vs ogres (javelin 30/120) / ogres and an ogre zombie', players: () => clone(D.PP), day: 'Ogre*5/Ogre*4,Ogre Zombie*2' },
  { name: 'LONG6 Fighter, Wizard, Cleric, Ranger vs crag hurlers and archers in the forest (logs for cover)', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], encounters: () => lrFights('Crag Hurler*4,Fenwatch Archer*4'), layout: moveMap('forest') },
];
const SQZ_SCENARIOS = [
  { name: 'SQZ1 the default party vs ogres in the forest', players: () => clone(D.PP), day: 'Ogre*3', layout: moveMap('forest') },
  { name: 'SQZ2 the default party vs owlbears in the pillared hall', players: () => clone(D.PP), day: 'Owlbear*2', layout: moveMap('pillars') },
  { name: 'SQZ3 Barbarian, Fighter, Monk, Rogue vs a troll in the forest', party: MARTIALS, day: 'Troll', layout: moveMap('forest') },
  { name: 'SQZ4 Fighter, Wizard, Cleric, Ranger vs ogres in the dungeon rooms', party: ['Fighter', 'Wizard', 'Cleric', 'Ranger'], day: 'Ogre*2', layout: moveMap('dungeon') },
];
// Magic Missile darts split (docs/ai-v2.md "Splitting Magic Missile darts"): each dart picks its target again (on) or the cast keeps its first pick until it drops
// (off: spell.dartSplit huge). Metrics: darts thrown, darts a Shield stopped
const DART_METRICS = { darts: r => evCount(r, / dart, /, 'party'), shield: r => evCount(r, /dart, stopped by Shield/) };
const DART_ARMS = { on: null, off: { spell: { dartSplit: 1e9 } } };
const DART_SCENARIOS = [
  { name: 'DART1 Fighter, Wizard, Cleric, Sorcerer vs goblins', party: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'], day: 'Goblin Warrior*8', spells: true },
  { name: 'DART2 Fighter, Wizard, Cleric, Sorcerer vs two mages and guards (Shield)', party: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'], day: 'Mage*2,Guard*4', spells: true },
  { name: 'DART3 Fighter, Wizard, Cleric, Sorcerer vs a bandit captain and bandits', party: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'], day: 'Bandit Captain,Bandit*5', spells: true },
  { name: 'DART4 Fighter, Wizard, Cleric, Sorcerer vs a mage, a cult fanatic and cultists', party: ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'], day: 'Mage,Cultist Fanatic,Cultist*4', spells: true },
];
// burning and jumps (docs/ai-v2.md "Burning and jumps"). ALIGHT: the alight weights on, and off (the rule stays: a hit still sets alight; the AI neither
// prices it nor puts it out). Metrics: lit = creatures set alight, put = fires put out by the action, ticks = burn damage events
const ALIGHT_METRICS = { lit: r => evCount(r, /starts burning/), put: r => evCount(r, /no longer burning \(it rolls/), ticks: r => evCount(r, /damage from Burning/) };
const ALIGHT_ARMS = { on: null, off: { alight: { on: 0, put: 0, aura: 0 } } };
const ALIGHT_SCENARIOS = [
  { name: 'ALIGHT1 the default party vs a fire elemental / two fire elementals', players: () => clone(D.PP), day: 'Fire Elemental/Fire Elemental*2' },
  { name: 'ALIGHT2 Fighter, Wizard, Cleric, Rogue vs magmins', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Magmin*6/Magmin*8' },
  { name: 'ALIGHT3 the default party vs fire elementals in the burning village', players: () => clone(D.PP), day: 'Fire Elemental*2', layout: moveMap('village') },
];
// LEAP: the bonus-action Leap weighed (w.bonusMove on) and not (off; the Leap monsters have no other bonus move). Standing and Running Leap are
// part of every move (no arm). Metric: jumps made by the monsters
const LEAP_METRICS = { jumps: r => evCount(r, /jumps \d+ ft \(/, 'foes') };
const LEAP_ARMS = { on: null, off: { w: { bonusMove: 0 } } };
const LEAP_SCENARIOS = [
  { name: 'LEAP1 the default party vs two lamias', players: () => clone(D.PP), day: 'Lamia*2' },
  { name: 'LEAP2 Fighter, Wizard, Cleric, Rogue vs hezrous on the hilltop', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Hezrou*2', layout: moveMap('hill') },
  { name: 'LEAP3 the default party vs half-dragons at the chasm', players: () => clone(D.PP), day: 'Half-Dragon*2', layout: moveMap('chasm') },
  { name: 'LEAP4 Barbarian, Fighter, Monk, Rogue vs a giant ape in the forest', party: MARTIALS, day: 'Giant Ape', layout: moveMap('forest') },
  { name: 'LEAP5 the default party vs lions and giant toads in the marsh', players: () => clone(D.PP), day: 'Lion*4,Giant Toad*3', layout: moveMap('marsh') },
];
// sharing and passing through spaces: rules, not weights (one arm); compare with main through ENGINE=<old copy>. Metric: Fire Form burns
const SHARE_METRICS = { burn: r => evCount(r, /moves into its space/) };
// the last of the SRD (docs/ai-v2.md "The last of the SRD", 5-7): the srd weights on, and off (the rules stay: only the AI's terms go)
const SRDL_ARMS = { on: null, off: { srd: { swallow: 0, step: 0, gear: 0, gearHit: 0, attach: 0, curse: 0 } } };
const SRDL_METRICS = { steps: r => evCount(r, /, then /, 'foes'), swal: r => evCount(r, /swallow/i, 'foes') };
const SRDL_SCENARIOS = [
  { name: 'SRDL1 Fighter, Wizard, Cleric, Rogue vs 3 mummies', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Mummy*3' },
  { name: 'SRDL2 the default party vs lions / darkmantles', players: () => clone(D.PP), day: 'Lion*4/Darkmantle*5' },
  { name: 'SRDL3 the default party vs a young brass dragon', players: () => clone(D.PP), day: 'Young Brass Dragon' },
  { name: 'SRDL4 the default party vs a rust monster and harpies / a flesh golem', players: () => clone(D.PP), day: 'Rust Monster,Harpy*2/Flesh Golem' },
  { name: 'SRDL5 the default party vs a behir', players: () => clone(D.PP), day: 'Behir' },
];
/* ---- long reach (docs/ai-v2.md "Long reach makes opportunity attacks"): node tests/ai-compare.js 200 '^REACH'; "before" through ENGINE=<old copy> ---- */
const REACH_METRICS = { oa: r => evCount(r, /takes an opportunity attack/, 'foes') };
const REACH_SCENARIOS = [
  { name: 'REACH1 the default party vs four stone giants', players: () => clone(D.PP), day: 'Stone Giant*4' },
  { name: 'REACH2 the default party vs three aboleths', players: () => clone(D.PP), day: 'Aboleth*3' },
  { name: 'REACH3 level 20 fighter, paladin, cleric, wizard vs an ancient white dragon', players: () => ['fighter', 'paladin', 'cleric', 'wizard'].map(HIGH_SHEET), day: 'Ancient White Dragon' },
];
const SHARE_SCENARIOS = [
  { name: 'SHARE1 the default party vs rat swarms / insect swarms', players: () => clone(D.PP), day: 'Swarm of Rats*4/Swarm of Insects*4' },
  { name: 'SHARE2 Fighter, Wizard, Cleric, Rogue vs swarms of rats in the dungeon rooms', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Swarm of Rats*5', layout: moveMap('dungeon') },
  { name: 'SHARE3 the default party vs a fire elemental / a water elemental / an air elemental', players: () => clone(D.PP), day: 'Fire Elemental/Water Elemental/Air Elemental' },
  { name: 'SHARE4 Barbarian, Fighter, Monk, Rogue vs ghosts and a wraith in the dungeon rooms', party: MARTIALS, day: 'Ghost*2,Wraith', layout: moveMap('dungeon') },
  // monster Shapechange (gap 3) rides on the same table: forms taken by the monsters
  { name: 'SHARE5 the default party vs a deva / two couatls', players: () => clone(D.PP), day: 'Deva/Couatl*2', metrics: { forms: r => evCount(r, /becomes a /, 'foes') } },
  { name: 'SHARE6 the default party vs an adult brass dragon', players: () => clone(D.PP), day: 'Adult Brass Dragon', metrics: { forms: r => evCount(r, /becomes a /, 'foes') } },
  // creatures made mid-fight (gap 4): splits, trees, specters raised
  { name: 'SHARE7 the default party vs a black pudding / ochre jellies / a treant', players: () => clone(D.PP), day: 'Black Pudding/Ochre Jelly*3/Treant',
    metrics: { split: r => evCount(r, /splits in two/), trees: r => evCount(r, /Animate Trees/) } },
  { name: 'SHARE8 Fighter, Wizard, Cleric, Rogue vs wraiths and specters', party: ['Fighter', 'Wizard', 'Cleric', 'Rogue'], day: 'Wraith*2,Specter*2',
    metrics: { raised: r => evCount(r, /Create Specter — Specter/) } },
];
/* ---- monsters that do weirder things (docs/ai-v2.md "Monsters that do weirder things"): node tests/ai-compare.js 200 '^WEIRD';
   "before": the same rows played from a copy of main (ac-table --code) ---- */
const WEIRD_METRICS = {
  hasten: r => evCount(r, /uses Hasten \(bonus action\)/, 'foes'),
  slam3: r => evCount(r, /: Multiattack \(3 Slam\)/, 'foes') / 3,
};
const WEIRD2_METRICS = {
  cry: r => evCount(r, /: War Cry, \+/, 'foes'), shield: r => evCount(r, /: Shimmering Shield, \+/, 'foes'),
  drain: r => evCount(r, /regains \d+ HP \(Psychic Drain\)/, 'foes'), consume: r => evCount(r, /: Consume Memories/, 'foes'),
};
const WEIRD3_METRICS = {
  gaze: r => evCount(r, /reacts with Unnerving Gaze/, 'foes'), scared: r => evCount(r, /: Unnerving Gaze, DC .* affected/, 'foes'),
};
const WEIRD4_METRICS = {
  caught: r => evCount(r, / → .*: Repulsion Breath, DC/, 'foes'), pushed: r => evCount(r, /is pushed \d+ ft/, 'party'),
};
const WEIRD_SCENARIOS = [
  { name: 'WEIRD1 the default party vs a clay golem / two clay golems', players: () => clone(D.PP), day: 'Clay Golem/Clay Golem*2' },
  { name: 'WEIRD2 the default party vs frost giants / unicorns / an aboleth', players: () => clone(D.PP), day: 'Frost Giant*2/Unicorn*2/Aboleth', metrics: WEIRD2_METRICS },
  { name: 'WEIRD3 the default party vs a chain devil / two chain devils', players: () => clone(D.PP), day: 'Chain Devil/Chain Devil*2', metrics: WEIRD3_METRICS },
  { name: 'WEIRD4 the default party vs three bronze wyrmlings / a young bronze dragon', players: () => clone(D.PP), day: 'Bronze Dragon Wyrmling*3/Young Bronze Dragon', metrics: WEIRD4_METRICS },
  { name: 'WEIRD5 Fighter, Barbarian, Cleric, Wizard vs a Lich with 110 HP and half damage', party: BOSS_PARTY, encounters: () => [{ monsters: [halfLich()] }],
    metrics: { pwk: r => evCount(r, /Power Word Kill[^:]*: .* dies/, 'foes'), pwkDmg: r => evCount(r, / → .*: Power Word Kill[^,]*, \d+ damage/, 'foes') } },
];
twin(WEIRD_SCENARIOS, 'WEIRD1', { foes: 2 }, 'twice the foes');
/* ---- maneuvers (docs/ai-v2.md "Phase 11"): grapple, shove, Help, escape ----
   Each row: the AI's maneuver weights at 0 (AI_BASE.man: never offered, a statblock grab not priced; the rules still apply), then on.
   Metrics a day: grapples / shoves landed by the party (gP, sP), grabs by the foes (gF), Help taken (help), escapes tried (esc), drag steps */
const MAN_METRICS = {
  gP: r => r.events.filter(e => e.kind === 'save' && /: Grapple, DC .* — grappled$/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  sP: r => r.events.filter(e => e.kind === 'save' && /: Shove, DC .* — (knocked prone|pushed)$/.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  gF: r => r.events.filter(e => e.kind === 'effect' && / is grappled by /.test(e.text || '') && teamOf(r, e.uid) === 'party').length,
  help: r => r.events.filter(e => e.kind === 'effect' && /takes the Help action/.test(e.text || '')).length,
  esc: r => r.events.filter(e => e.kind === 'escape').length,
  drag: r => r.events.filter(e => e.kind === 'move' && / drags /.test(e.text || '')).length,
};
const MAN_SCENARIOS = [
  { name: 'MAN1 a Barbarian, Fighter, Rogue and Cleric vs two 2014 Mages and guards (pin the casters)', players: () => ['Barbarian', 'Fighter', 'Rogue', 'Cleric'].map(pc), encounters: () => [{ monsters: [statblock('mage-2014.txt', 2), mon('Guard', 3)] }] },
  { name: 'MAN2 a Rogue, Wizard and Fighter vs ogres, then gnolls (Help for the Rogue)', players: () => ['Rogue', 'Wizard', 'Fighter'].map(pc), day: 'Ogre*2/Gnoll Warrior*4' },
  { name: 'MAN3 the default party vs four Bugbear Warriors (grab and drag the Wizard)', players: () => clone(D.PP), day: 'Bugbear Warrior*4' },
  { name: 'MAN4 the default party vs bandits and cultists, wolves and goblins, gnolls, ghouls and a mage (medium day)', players: () => clone(D.PP), day: 'Bandit*4,Cultist*2/Wolf*3,Goblin Warrior*4/Gnoll Warrior*3,Ghoul*2,Mage' },
  { name: 'MAN6 a Barbarian, Fighter, Cleric and Wizard vs two SRD Mages (Arcane Burst: attack rolls a grapple puts at Disadvantage)', players: () => ['Barbarian', 'Fighter', 'Cleric', 'Wizard'].map(pc), day: 'Mage*2' },
  { name: 'MAN5 martials (Barbarian, Fighter, Monk, Paladin) vs ogres, then a hill giant and goblins', players: () => ['Barbarian', 'Fighter', 'Monk', 'Paladin'].map(pc), day: 'Ogre*3/Hill Giant,Goblin Warrior*4' },
];
// harder twins (HARDER): MAN2, 3 and 5 won every day at 100 percent
twin(MAN_SCENARIOS, 'MAN2', { foes: 2 }, 'twice the foes');
twin(MAN_SCENARIOS, 'MAN3', { foes: 2, party: 3 }, 'twice the foes, three of the party');
twin(MAN_SCENARIOS, 'MAN5', { foes: 2 }, 'twice the foes');
function playMan(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 18), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(MAN_METRICS).map(k => lpad(k, 8))).join(' '));
  const Ms = [Tac.AI_BASE.man].concat(Object.keys(Tac.AI_PROFILES).map(k => Tac.AI_PROFILES[k].man), Object.keys(Tac.TIER_PROFILES).map(k => Tac.TIER_PROFILES[k].man));
  const keep = Ms.map(M => Object.assign({}, M));
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind']) {
    const base = { players: sc.players, encounters: sc.encounters, day: sc.day, record: true, metrics: MAN_METRICS, know: { party: mode, foes: mode }, hard: sc.hard };
    Ms.forEach(M => Object.assign(M, { grapple: 0, shove: 0, help: 0, escape: 0, letGo: 0 }));
    try { console.log(row(pad(mode + ' terms off', 18), play(base, N))); } finally { Ms.forEach((M, i) => Object.assign(M, keep[i])); }
    console.log(row(pad(mode + ' terms on', 18), play(base, N)));
  }
}
/* ---- mounts (docs/ai-v2.md "Phase 11"): the same fight with the riders on foot, on controlled mounts, on independent ones.
   Metrics a day: Dodges a controlled mount takes, Dashes, riders coming off */
const MOUNT_METRICS = {
  dodge: r => r.events.filter(e => /takes the Dodge action at /.test(e.text || '')).length,
  dash: r => r.events.filter(e => / dashes at .*'s command/.test(e.text || '')).length,
  off: r => r.events.filter(e => / (falls off|is off) /.test(e.text || '')).length,
};
const MOUNT_SCENARIOS = [
  { name: 'MOUNT1 the default party vs two goblin bosses on dire wolves and 4 goblins', rider: 'Goblin Boss', mount: 'Dire Wolf', n: 2, rest: 'Goblin Warrior*4' },
  { name: 'MOUNT2 the default party vs two knights on dire wolves', rider: 'Knight', mount: 'Dire Wolf', n: 2, rest: '' },
  { name: 'MOUNT3 the default party vs a hobgoblin captain on a dire wolf and 4 goblins', rider: 'Hobgoblin Captain', mount: 'Dire Wolf', n: 1, rest: 'Goblin Warrior*4' },
  // harder twins (HARDER below): more riders, so a mounted charge can be the difference
  { name: 'MOUNT1H the default party vs eight goblin bosses on dire wolves and 20 goblins', rider: 'Goblin Boss', mount: 'Dire Wolf', n: 8, rest: 'Goblin Warrior*20' },
  { name: 'MOUNT2H the default party vs nine knights on dire wolves', rider: 'Knight', mount: 'Dire Wolf', n: 9, rest: '' },
  { name: 'MOUNT3H the default party vs six hobgoblin captains on dire wolves and 16 goblins', rider: 'Hobgoblin Captain', mount: 'Dire Wolf', n: 6, rest: 'Goblin Warrior*16' },
];
function playMount(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 18), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(Object.keys(MOUNT_METRICS).map(k => lpad(k, 8))).join(' '));
  const enc = ctl => () => { const r = mon(sc.rider, sc.n), m = mon(sc.mount, sc.n); if (ctl) r.ext.rides = { id: m.id, ctl }; return [{ monsters: [r, m].concat(sc.rest ? fights(sc.rest)[0].monsters : []) }]; };
  for (const mode of KNOW ? [KNOW.party] : ['open', 'learn', 'blind'])
    for (const ctl of ['', 'controlled', 'independent'])
      console.log(row(pad(mode + ' ' + (ctl || 'on foot'), 18), play({ players: () => clone(D.PP), encounters: enc(ctl), record: true, metrics: MOUNT_METRICS, know: { party: mode, foes: mode }, hard: sc.hard }, N)));
}
/* ---- Phase 12 spells (docs/ai-v2.md "Phase 12"): the same party and slots, without and with the new spells known ---- */
const SPELL_SCENARIOS = [
  { name: 'SPELL1 Wizard learns Haste', who: 'Wizard', spells: ['haste'] },
  { name: 'SPELL2 Wizard learns Slow', who: 'Wizard', spells: ['slow'] },
  { name: 'SPELL3 Wizard learns Cloud of Daggers, Grease and Levitate', who: 'Wizard', spells: ['cloud of daggers', 'grease', 'levitate'] },
  { name: 'SPELL4 Paladin learns Searing, Wrathful and Thunderous Smite', who: 'Paladin', spells: ['searing smite', 'wrathful smite', 'thunderous smite'] },
  { name: 'SPELL5 Cleric learns Warding Bond, Heroism, Aura of Vitality, Spare the Dying and Lesser Restoration', who: 'Cleric', spells: ['warding bond', 'heroism', 'aura of vitality', 'spare the dying', 'lesser restoration'] },
  { name: 'SPELL6 Cleric learns Dispel Magic and Prayer of Healing', who: 'Cleric', spells: ['dispel magic', 'prayer of healing'] },
  // docs/ai-v2.md "Scan findings 7, 9 and 10", step 7
  { name: 'SPELL7 Wizard learns Fear and Web', who: 'Wizard', spells: ['fear', 'web'] },
];
const SPELL_DAYS = { 'ogres, hill giant': 'Ogre*4/Hill Giant*2', 'mages, ghouls': 'Mage*2,Guard*2/Ghoul*4/Priest*2,Ogre*2' };
// the SPELL rows only (step 7): a fight a single big foe with three swings ends; "casts" = the new spells cast a day
const SPELL_DAYS_MORE = { dragon: 'Bandit Captain,Bandit*8/Young Green Dragon' };
function playSpell(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 36), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  const party = on => () => ['Fighter', 'Paladin', 'Wizard', 'Cleric'].map(n => {
    const c = pc(n);
    if (n !== sc.who) return c;
    for (const s of sc.spells) {
      const L = SD_[s].L;
      if (L) c.ext.spellbook.slots[L - 1] += 1;          // the same extra slot in both arms
      if (on) { const a = Parser._internals.spellAction(s, SD_[s], { dc: 14, atk: 6, mod: 3, lvl: 5, cantripDice: 2 }, { level: L }); delete a._avg; a.id = c.id + '-' + s.replace(/\W/g, ''); c.ext.spellbook.spells.push(a); }
    }
    return c;
  });
  for (const label in SPELL_DAYS) for (const on of [false, true]) {
    const spec = SPELL_DAYS[label].split('/');
    console.log(row(pad(label + (on ? ' new spells' : ' without'), 36), play({ players: party(on), encounters: () => fights(spec.join('/')).map((e, i) => Object.assign(e, i ? { shortRest: true } : {})), know: KNOW }, N)));
  }
  // the new spells' casts a day (a log line of the caster's that names one), and a day against a dragon
  const names = sc.spells.map(s => Parser._internals.spellAction(s, SD_[s], { dc: 14, atk: 6, mod: 3, lvl: 5, cantripDice: 2 }, { level: SD_[s].L }).name.replace(/ \(.*/, '').toLowerCase());
  const casts = { casts: r => r.events.filter(e => { const u = r.units.find(x => x.uid === e.uid); const tx = (e.text || '').toLowerCase(); return u && u.name === sc.who && ['attack', 'save', 'heal', 'buff', 'aoe', 'effect'].includes(e.kind) && names.some(n => tx.includes(': ' + n) || tx.includes('unleashes ' + n)); }).length };
  for (const label in SPELL_DAYS_MORE) for (const on of [false, true]) {
    const spec = SPELL_DAYS_MORE[label].split('/');
    console.log(row(pad(label + (on ? ' new spells' : ' without'), 36), play({ players: party(on), encounters: () => fights(spec.join('/')).map((e, i) => Object.assign(e, i ? { shortRest: true } : {})), know: KNOW, record: true, metrics: casts }, N)));
  }
  for (const label in SPELL_DAYS) {
    const spec = SPELL_DAYS[label].split('/');
    console.log(row(pad(label + ' new spells, casts', 36), play({ players: party(true), encounters: () => fights(spec.join('/')).map((e, i) => Object.assign(e, i ? { shortRest: true } : {})), know: KNOW, record: true, metrics: casts }, N)));
  }
}
/* ---- Phase 13 shape-change (docs/ai-v2.md "Phase 13"): the same days without and with the feature ---- */
const SHAPE_ROWS = [
  { name: 'SHAPE1 Druid in the Cleric\'s place: Moon Wild Shape', who: 'Druid', wild: true },
  { name: 'SHAPE2 Wizard learns Polymorph', who: 'Wizard', poly: true },
];
function playShape(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 36), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  const party = on => () => ['Fighter', 'Paladin', 'Wizard', sc.who === 'Druid' ? 'Druid' : 'Cleric'].map(n => {
    const c = pc(n);
    if (sc.wild) c.actions = c.actions.filter(a => !/Starry Form|^Luminous Arrow$|^Wild Shape$/.test(a.name));
    if (n !== sc.who) return c;
    if (sc.poly) {
      c.ext.spellbook.slots[3] += 1;
      if (on) { const a = Parser._internals.spellAction('polymorph', SD_.polymorph, { dc: 14, atk: 6, mod: 3, lvl: 7, cantripDice: 2 }, { level: 4 }); delete a._avg; a.id = c.id + '-poly'; c.ext.spellbook.spells.push(a); }
    }
    if (sc.wild && on) c.actions.push({ id: c.id + '-ws', name: 'Wild Shape', actionSlot: 1, freq: { reset: 'lr', uses: 2 }, condition: 'default', targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
      ext: { wtOnly: true, shape: { kind: 'wild', level: 5, moon: true, temp: 15, minAC: 16 } } });
    return c;
  });
  // Wild Shape (docs/ai-v2.md "Phase 14"): with the 2014 rule (a second HP pool) and the 2024 one (temporary HP, the default)
  for (const label in SPELL_DAYS) for (const arm of sc.wild ? [[false], [true, '2014'], [true, '2024']] : [[false], [true]]) {
    const spec = SPELL_DAYS[label].split('/'), on = arm[0];
    console.log(row(pad(label + (on ? ' with' + (arm[1] ? ' ' + arm[1] : '') : ' without'), 36), play({ players: party(on), encounters: () => fights(spec.join('/')).map((e, i) => Object.assign(e, i ? { shortRest: true } : {})), know: KNOW, rules: arm[1] ? { wildShape: arm[1] } : undefined }, N)));
  }
}
/* ---- Phase 13b Starry Form (docs/ai-v2.md "Phase 13b as built"): the built-in Druid with one constellation forced, with none, and with the
   AI's pick of the three (the pick must be no worse than the best forced one beyond 2 SE) ---- */
const STAR_ROWS = [{ name: 'STAR1 Druid in the Cleric\'s place: Starry Form forced vs picked' }];
function playStar(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 36), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  const party = keep => () => ['Fighter', 'Paladin', 'Wizard', 'Druid'].map(n => {
    const c = pc(n);
    if (n === 'Druid' && keep) c.actions = c.actions.filter(a => !(a.ext && a.ext.starry) || a.ext.starry === keep);
    return c;
  });
  const days = Object.assign({}, SPELL_DAYS, SPELL_DAYS_MORE);
  for (const label in days) for (const keep of ['none', 'archer', 'chalice', 'dragon', null]) {
    const spec = days[label].split('/');
    console.log(row(pad(label + ' ' + (keep || 'AI pick'), 36), play({ players: party(keep), encounters: () => fights(spec.join('/')).map((e, i) => Object.assign(e, i ? { shortRest: true } : {})), know: KNOW }, N)));
  }
}
/* ---- Phase 13b monsters' own forms (docs/ai-v2.md "Phase 13b as built", gap 3): lycanthropes starting in human form, with and without
   Shape-Shift (its forms pasted with it, as the Library gives them in the Forge) ---- */
const SELF_ROWS = [{ name: 'SELF1 Lycanthropes: Shape-Shift off vs on', packs: [['Werewolf', 3], ['Werewolf', 5], ['Wereboar', 3], ['Werebear', 3], ['Weretiger', 3]] }];
function playSelf(sc, N) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 36), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  const formMon = (base, count, on) => {
    const texts = D.M.filter(m => m.name.indexOf(base + ', ') === 0).sort((p, q) => /Human Form$/.test(q.name) - /Human Form$/.test(p.name));
    const m = clone(Parser.parse(texts.map(x => x.text).join('\n\n')).monsters[0]);
    m.id = base.toLowerCase() + '-human'; m.mode = 'custom'; m.count = count;
    if (!on) m.actions = m.actions.filter(a => !(a.ext && a.ext.shape));
    m.actions.forEach((a, i) => { a.id = m.id + i; });
    return m;
  };
  for (const [base, count] of sc.packs) for (const on of [false, true]) {
    console.log(row(pad(base + ' ×' + count + (on ? ' forms' : ' human only'), 36), play({ party: ['Fighter', 'Paladin', 'Wizard', 'Cleric'], encounters: () => [{ monsters: [formMon(base, count, on)] }], know: KNOW }, N)));
  }
}
/* Rows that cannot show a change (a win rate of 0 or 100 percent, 33 percent of the table in Dec 2026: `node tools/ac-table.js flat <dir>`) get
   a harder twin: the same scenario with `hard: { foes: k, party: n }` (play(): every monster count × k, only the first n party members), tuned
   so the party wins about half the days. A twin's name is the original's first word + 'H' (MAP1H); the original stays so old rows compare. */
const HARD_ENV = process.env.HARD ? Object.fromEntries(process.env.HARD.split(',').map(kv => { const [k, v] = kv.split('='); return [k, +v]; })) : null;
function twin(list, token, hard, note) { list.push(harder(list.find(s => s.name.split(' ')[0] === token), hard, note)); }
function harder(sc, hard, note) { return Object.assign({}, sc, { hard, name: sc.name.replace(/^(\S+)/, '$1H') + (note ? ' (' + note + ')' : '') }); }
function play(sc, n, tweak) {
  const out = { n, won: 0, rounds: 0, deaths: 0, dealt: 0, taken: 0, ms: 0, m: {}, spells: new Map() };
  const t0 = Date.now(), downWas = DOWN_NOW;
  if (sc.down) DOWN_NOW = sc.down;              // a plain scenario can start with someone down too (H9); playDown sets it itself
  for (let i = 0; i < n; i++) {
    const seed = (1000 + i * 7919) >>> 0;
    const encounters = sc.encounters ? sc.encounters() : fights(sc.day);
    const players = sc.players ? sc.players() : sc.party.map(pc);
    if (tweak) tweak(players);
    // a harder day (see HARDER): every monster count × foes, only the first `party` members; HARD='foes=3,party=4' tries one on any scenario
    const hard = sc.hard || HARD_ENV;
    if (hard) {
      if (hard.foes && hard.foes !== 1) encounters.forEach(e => (e.monsters || []).forEach(m => { m.count = Math.max(1, Math.round((m.count || 1) * hard.foes)); }));
      if (hard.party) players.splice(hard.party);
    }
    if (AI_OVER) for (const p of players) p.ext = Object.assign({}, p.ext, { aiProfile: aiOver(p.ext && p.ext.aiProfile) });
    const layouts = sc.layoutFn ? sc.layoutFn(encounters) : sc.layout ? Object.fromEntries(encounters.map((e, k) => [k, sc.layout])) : undefined;
    // FOES=learn|blind|open sets the monsters' knowledge mode on every scenario (docs/ai-v2.md "AI backlog" 2)
    const know = process.env.FOES ? Object.assign({}, sc.know || KNOW, { foes: process.env.FOES }) : sc.know || KNOW;
    let res = Tac.runDay({ players, encounters }, { seed, record: !!sc.record, layouts, know, rules: sc.rules || (process.env.CS ? { counterspell: process.env.CS } : undefined), prefightBuffs: process.env.PREFIGHT === '0' ? false : undefined, mageArmor: process.env.PREFIGHT === '0' ? false : undefined, morale: process.env.MORALE === 'on' ? 'on' : undefined, threat: process.env.THREAT === 'off' ? false : process.env.THREAT });
    // A scenarios: a fight still to come today (for pacing), but only the first one is scored
    const nf = sc.only0 ? 1 : encounters.length;
    if (sc.only0) res = res.slice(0, 1);
    const last = res[res.length - 1];
    if (res.length === nf && res.every(r => r.won)) out.won++;
    out.deaths += last ? last.party.filter(p => p.dead).length : 0;
    res.forEach((r, k) => {
      out.rounds += r.rounds;
      for (const p of r.party) { out.dealt += p.dealt; out.taken += p.taken; }
      if (sc.metrics) for (const key in sc.metrics) if (sc.metrics[key]) out.m[key] = (out.m[key] || 0) + sc.metrics[key](r, k, nf);
      if (sc.spells) for (const x of SPELLS(r)) out.spells.set(x, (out.spells.get(x) || 0) + 1);
    });
  }
  out.ms = (Date.now() - t0) / n;
  DOWN_NOW = downWas;
  if (sc.metrics && '_uses' in sc.metrics) out.m['damage prevented/use'] = out.m._uses ? out.m._prevented / out.m._uses * n : 0;
  if (sc.metrics && '_areas' in sc.metrics) out.m['caught/area'] = out.m._areas ? out.m._caught / out.m._areas * n : 0;
  if (sc.metrics && '_breaths' in sc.metrics) {
    out.m['breaths'] = out.m._breaths;
    out.m['caught/1st'] = out.m._b1 ? out.m._c1 / out.m._b1 * n : 0;
    out.m['caught/2nd+'] = out.m._b2 ? out.m._c2 / out.m._b2 * n : 0;
    out.m['caught/breath'] = out.m._breaths ? (out.m._c1 + out.m._c2) / out.m._breaths * n : 0;
  }
  return out;
}
const pad = (s, k) => String(s).padEnd(k);
const lpad = (s, k) => String(s).padStart(k);
/* ACCURACY=1: a learning v2 party's estimate of each enemy's maximum HP over its true value (1 = right), the bloodied reading vs
   threat estimate: median [10th-90th percentile] at the start of rounds 1, 3 and 5, and just before and after the
   enemy's first bloodied moment. Filter picks the scenarios, as usual. */
function accuracy(sc, N) {
  const proto = Tac.Sim.prototype, ev = proto.ev, learnHp = proto.learnHp;
  const arm = threat => {
    const got = { r1: [], r3: [], r5: [], pre: [], post: [] };
    const obs = s => s.units.find(o => o.team === 'party' && !o.dead && o.hp > 0) || s.units.find(o => o.team === 'party');
    proto.ev = function (kind, text, data) {
      if (kind === 'round' && [1, 3, 5].includes(this.round)) {
        const seen = new Set(), who = obs(this);
        for (const t of this.units) if (t.team === 'foes' && t.hp > 0 && !seen.has(t.tplId)) { seen.add(t.tplId); got['r' + this.round].push(this.kMax(who, t) / t.maxHp); }
      }
      return ev.call(this, kind, text, data);
    };
    proto.learnHp = function (t) {
      if (t.team !== 'foes') return learnHp.call(this, t);
      const was = t.bloodied, who = obs(this), a = this.kMax(who, t);
      learnHp.call(this, t);
      const key = '_blood' + t.tplId;
      if (!was && t.bloodied && !this[key]) { this[key] = true; got.pre.push(a / t.maxHp); got.post.push(this.kMax(who, t) / t.maxHp); }
    };
    for (let i = 0; i < N; i++) {
      const encounters = sc.encounters ? sc.encounters() : fights(sc.day), players = sc.players ? sc.players() : sc.party.map(pc);
      const layouts = sc.layoutFn ? sc.layoutFn(encounters) : sc.layout ? Object.fromEntries(encounters.map((e, k) => [k, sc.layout])) : undefined;
      Tac.runDay({ players, encounters }, { seed: (1000 + i * 7919) >>> 0, layouts, know: { party: 'learn' }, threat });
    }
    proto.ev = ev; proto.learnHp = learnHp;
    return got;
  };
  const cell = l => { if (!l.length) return lpad('-', 18); const s = l.slice().sort((p, q) => p - q), q = f => s[Math.floor(f * (s.length - 1))].toFixed(2); return lpad(`${q(0.5)} [${q(0.1)}-${q(0.9)}]`, 18); };
  console.log('\n' + sc.name);
  console.log('  ' + [pad('', 7), lpad('round 1', 18), lpad('round 3', 18), lpad('round 5', 18), lpad('before bloodied', 18), lpad('after bloodied', 18)].join(' '));
  for (const [label, th] of [['bounds', 'bounds'], ['threat', undefined]]) { const g = arm(th); console.log('  ' + [pad(label, 7), cell(g.r1), cell(g.r3), cell(g.r5), cell(g.pre), cell(g.post)].join(' ')); }
}
function row(label, o) {
  const f = (x, d) => (x / o.n).toFixed(d === undefined ? 1 : d);
  const p = o.won / o.n, se = Math.sqrt(p * (1 - p) / o.n);
  const cells = [pad(label, 4), lpad((p * 100).toFixed(1) + '±' + (se * 100).toFixed(1) + '%', 12), lpad(f(o.rounds), 7), lpad(f(o.deaths, 2), 7), lpad(f(o.dealt, 0), 7), lpad(f(o.taken, 0), 7), lpad(o.ms.toFixed(0), 6)];
  for (const k in o.m) if (k[0] !== '_') cells.push(lpad(f(o.m[k], 2), Math.max(8, k.length + 2)));
  return '  ' + cells.join(' ');
}

const N = Math.max(1, parseInt(process.argv[2], 10) || 200);
const only = process.argv[3] ? new RegExp(process.argv[3], 'i') : null;
console.log(`The AI (party on v2, monsters on tiers), ${N} seeded runs per scenario. Per day: win = won every fight; rounds, PC deaths, damage dealt and taken by the party; ms per day.`);
const spellLine = o => Array.from(o.spells).sort((p, q) => q[1] - p[1]).slice(0, 6).map(([k, v]) => `${k} ${(v / o.n).toFixed(2)}`).join(', ');
if (process.env.DOWNED === '1') {
  const all = BURN_SCENARIOS.concat(CTL_SCENARIOS, SCENARIOS, DOWN_SCENARIOS).filter(sc => sc.side !== 'foes' && (!only || only.test(sc.name)));
  for (const know of KNOW ? [KNOW.party] : ['learn', 'open', 'blind']) {
    console.log('\n' + pad(know, 76) + ' events healed | turns with a bonus heal, used | with only an action heal, used');
    const sum = { ev: 0, evHealed: 0, bTurns: 0, bUsed: 0, aTurns: 0, aUsed: 0 };
    for (const sc of all) { const c = downedRate(sc, N, know); for (const k in sum) sum[k] += c[k]; }
    console.log(`  TOTAL events ${sum.ev}, healed ${(sum.evHealed / sum.ev * 100).toFixed(1)}%; bonus-heal turns ${sum.bTurns}, used ${(sum.bUsed / sum.bTurns * 100).toFixed(1)}%; action-heal turns ${sum.aTurns}, used ${(sum.aUsed / sum.aTurns * 100).toFixed(1)}%`);
  }
  process.exit(0);
}
if (process.env.ACCURACY === '1') {
  for (const sc of BURN_SCENARIOS.concat(CTL_SCENARIOS, SCENARIOS)) if (!only || only.test(sc.name)) accuracy(sc, N);
  process.exit(0);
}
for (const sc of TIER_SCENARIOS) if (only && only.test(sc.name)) playTier(sc, N);
for (const sc of BOSS_SCENARIOS) if (only && only.test(sc.name)) playBoss(sc, N);
if (only && (only.test('PASQ') || only.test('PASQH'))) playPasq(N);
if (only && (only.test('ELIA') || only.test('ELIAH'))) playElia(N);
if (only && (only.test('FIO') || only.test('FIOH'))) playFio(N);
if (only && (only.test('RUG') || only.test('RUGH'))) playRug(N);
if (only && only.test('SEV')) playSev(N);
if (only && (only.test('VIO') || only.test('VIOH'))) playVio(N);
if (only && only.test('LRC')) playLrc(N);
if (only && only.test('LUC')) playLuc(N);
if (only && only.test('LEAD')) playLead(N);
if (only && only.test('WARD')) playWard(N);
if (only && only.test('RND')) playRound2(N);
if (only && only.test('FAN')) playRound3(N);
if (only && only.test('PORT')) playPorter(N);
if (only && only.test('GEAR')) playGear(N);
for (const sc of VOC_SCENARIOS) if (only && only.test(sc.name)) playVoc(sc, N);
if (only && /STYLE/i.test(only.source)) playStyle(N, only);
for (const sc of BURN_SCENARIOS) if (!only || only.test(sc.name)) playBurn(sc, N);
for (const sc of CTL_SCENARIOS) if (only && only.test(sc.name)) playCtl(sc, N);
for (const sc of BAN_SCENARIOS) if (only && only.test(sc.name)) playBan(sc, N);
for (const sc of SUM_SCENARIOS) if (only && only.test(sc.name)) playSum(sc, N);
for (const sc of ITEM_SCENARIOS.concat(ITEM2_SCENARIOS)) if (only && only.test(sc.name)) playItem(sc, N);
for (const sc of FEAT_SCENARIOS) if (only && only.test(sc.name)) playFeat(sc, N);
for (const sc of L20_SCENARIOS) if (only && only.test(sc.name)) playL20(sc, N);
for (const sc of LIGHT_SCENARIOS) if (only && only.test(sc.name)) playLight(sc, N);
for (const sc of MAP_SCENARIOS) if (only && only.test(sc.name)) playMap(sc, N);
for (const sc of MAN_SCENARIOS) if (only && only.test(sc.name)) playMan(sc, N);
for (const sc of MOVE_SCENARIOS) if (only && only.test(sc.name)) playMove(sc, N);
for (const sc of STEP_SCENARIOS) if (only && only.test(sc.name)) playStep(sc, N);
for (const sc of BUR_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, BUR_METRICS, BUR_ARMS);
for (const sc of DART_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, DART_METRICS, DART_ARMS);
for (const sc of SQZ_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, SQZ_METRICS, SQZ_ARMS);
for (const sc of LR_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, LR_METRICS, LR_ARMS);
for (const sc of REACH_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, REACH_METRICS, { on: null });
for (const sc of SHARE_SCENARIOS) if(only && only.test(sc.name)) playArms(sc, N, sc.metrics || SHARE_METRICS, { on: null });
for (const sc of WEIRD_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, sc.metrics || WEIRD_METRICS, { on: null });
for (const sc of SRDL_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, SRDL_METRICS, SRDL_ARMS);
for (const sc of ALIGHT_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, ALIGHT_METRICS, ALIGHT_ARMS);
for (const sc of LEAP_SCENARIOS) if (only && only.test(sc.name)) playArms(sc, N, LEAP_METRICS, LEAP_ARMS);
for (const sc of MOUNT_SCENARIOS) if (only && only.test(sc.name)) playMount(sc, N);
for (const sc of SPELL_SCENARIOS) if (only && only.test(sc.name)) playSpell(sc, N);
for (const sc of SHAPE_ROWS) if (only && only.test(sc.name)) playShape(sc, N);
for (const sc of STAR_ROWS) if (only && only.test(sc.name)) playStar(sc, N);
for (const sc of SELF_ROWS) if (only && only.test(sc.name)) playSelf(sc, N);
/* Phase 14 (docs/ai-v2.md "Phase 14"): runs of two days. Each day is two fights with a short rest between, a long rest between the days.
   Arms: a death counts for the later days (pacing.laterDays 1, the base) or only for today (0, what the AI did before) */
const DAYS_ROWS = [
  { name: 'DAYS1 two days: ogres, hill giant / ghouls, a mage', spec: ['Ogre*3/Hill Giant*1', 'Ghoul*4/Mage*1,Guard*2'] },
  { name: 'DAYS2 two days: ghouls, ogres / ogres, hill giants', spec: ['Ghoul*4/Ogre*3', 'Ogre*4/Hill Giant*2'] },
];
for (const sc of DAYS_ROWS) if (only && only.test(sc.name)) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 36), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  for (const later of [1, 0]) {
    const players = () => ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(n => { const c = pc(n); c.ext = Object.assign({}, c.ext, { aiProfile: { pacing: { laterDays: later } } }); return c; });
    const encounters = () => sc.spec.map((d, k) => fights(d).map((e, i) => Object.assign(e, i ? { shortRest: true } : k ? { longRest: true } : {}))).reduce((a, b) => a.concat(b), []);
    console.log(row(pad('laterDays ' + later, 36), play({ players, encounters, know: KNOW }, N)));
  }
}
// Phase 14 class resources (docs/ai-v2.md "Phase 14"): the 2024 Channel Divinity pool against the old one use per short rest each; Metamagic
const CLASS_ROWS = [
  { name: 'CD1 Channel Divinity: ogres / ghouls, a short rest, ogres', spec: 'Ogre*3/Ghoul*4/Ogre*2,Hill Giant*1', kind: 'cd' },
  { name: 'META1 Metamagic: a Sorcerer against ogres and a mage', spec: 'Ogre*3/Mage*1,Guard*3/Hill Giant*2', kind: 'meta' },
];
const SORC = (mm) => () => {
  const c = SR.read(['Ilsa', 'Level 5 Human Sorcerer (Draconic)', 'Armor Class 15   Hit Points 32   Speed 30 ft.', 'STR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 18 (+4)',
    'Saving Throws: Con +5, Cha +7', 'Spell Save DC 15   Spell Attack +7', 'Attacks', 'Dagger | +5 | 1d4+2 piercing', 'Spells: Fire Bolt, Ray of Frost, Magic Missile, Scorching Ray, Fireball, Hold Person, Shield, Counterspell',
    'Metamagic: ' + mm].join('\n'), { id: 'sorc' }).player;
  c.id = 'sorc'; return c;
};
for (const sc of CLASS_ROWS) if (only && only.test(sc.name)) {
  console.log('\n' + sc.name);
  console.log('  ' + [pad('arm', 36), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].join(' '));
  const encounters = () => fights(sc.spec).map((e, i) => Object.assign(e, i === 2 ? { shortRest: true } : {}));
  if (sc.kind === 'cd') {
    const old = c => { c.actions.forEach(a => { if (a.ext && a.ext.resource === 'Channel Divinity') { delete a.ext.resource; a.freq = { reset: 'sr', uses: 1 }; } }); if (c.ext.resources) delete c.ext.resources['Channel Divinity']; return c; };
    for (const arm of ['pool', 'old']) console.log(row(pad(arm === 'pool' ? 'one pool (2, +1 a short rest)' : 'old: 1 each a short rest', 36),
      play({ players: () => ['Fighter', 'Cleric', 'Paladin', 'Wizard'].map(n => arm === 'pool' ? pc(n) : old(pc(n))), encounters, know: KNOW }, N)));
  } else {
    for (const arm of ['all', 'quick']) console.log(row(pad(arm === 'all' ? 'Quickened + the five others' : 'Quickened only', 36),
      play({ players: () => [pc('Fighter'), pc('Cleric'), SORC(arm === 'all' ? 'Quickened Spell, Twinned Spell, Heightened Spell, Careful Spell, Empowered Spell, Subtle Spell' : 'Quickened Spell')(), pc('Rogue')], encounters, know: KNOW }, N)));
  }
}
for (const sc of DOWN_SCENARIOS) if (only && only.test(sc.name)) playDown(sc, N);
for (const sc of REACT_SCENARIOS) if (only && only.test(sc.name)) playReact(sc, N);
for (const sc of REVIVE_SCENARIOS) if (only && only.test(sc.name)) playRevive(sc, N);
for (const sc of BREW_SCENARIOS) if (only && only.test(sc.name)) playDown(sc, N);
for (const sc of FLYER_SCENARIOS) if (only && only.test(sc.name)) playDown(sc, N);
for (const sc of SPACE_SCENARIOS) if (only && only.test(sc.name)) playDown(sc, N);
for (const sc of SCENARIOS) {
  if (only && !only.test(sc.name)) continue;
  const b = play(sc, N);
  const extra = Object.keys(b.m).filter(k => k[0] !== '_');
  console.log('\n' + sc.name);
  console.log('  ' + [pad('AI', 4), lpad('win', 12), lpad('rounds', 7), lpad('deaths', 7), lpad('dealt', 7), lpad('taken', 7), lpad('ms', 6)].concat(extra.map(k => lpad(k, Math.max(8, k.length + 2)))).join(' '));
  console.log(row('v2', b));
  if (sc.spells) console.log('    casts/day: ' + spellLine(b));
}
// what a day costs to simulate with no replay recorded (as the odds runs play it)
if (!only || only.test('timing')) {
  const T = Math.max(20, Math.round(N / 2));
  const time = (players, encounters) => { const t0 = Date.now(); for (let i = 0; i < T; i++) Tac.runDay({ players: players(), encounters: encounters() }, { seed: 5000 + i * 7919 }); return (Date.now() - t0) / T; };
  console.log(`\nTiming, ${T} days each, no replay (ms per day):`);
  for (const [label, pl, en] of [
    ['default party vs hard-day', () => clone(D.PP), () => clone(fixture('hard-day.json').encounters)],
    ['Wizard, Cleric, Sorcerer, Bard vs goblins / ogres', () => ['Wizard', 'Cleric', 'Sorcerer', 'Bard'].map(pc), () => fights('Goblin Warrior*10/Ogre*3')],
  ]) console.log(`  ${pad(label, 52)} ${lpad(time(pl, en).toFixed(1), 7)}`);
}
