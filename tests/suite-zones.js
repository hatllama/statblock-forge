/* Lingering zones, pre-fight buffs, fog (part zones). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARSER_FILES, ROOT, Tac,Parser, fixture, check, section, part } = require('./harness.js');
const { cells } = require('./lib-rules.js');

// Lingering damage (Spirit Guardians, Moonbeam…): a concentration area keeps hurting each round
if (part('zones')) {
section('Lingering damage zones');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const only = (cls, spell, slots, hold) => {
    const c = cp(ctx.CB.find(b => b.name === cls)), sp = c.ext.spellbook.spells.find(s => s.name === spell);
    if (hold) sp.ext.hold = hold;
    c.actions = []; c.ext.spellbook.spells = [sp]; c.ext.spellbook.slots = slots; c.hp = c.maxHp = 300;
    return c;
  };
  const dummy = (dmg, save) => ({ id: 'dm', name: 'Dummy', mode: 'custom', hp: 600, AC: 8, saveBonus: save, count: 2, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: dmg, toHit: 99, target: 'enemy with least HP', ext: { range: 5 } }] });
  const fight = (party, foe, seed) => Tac.runDay({ players: party, encounters: [{ monsters: [foe] }] }, { seed, record: true, maxRounds: 6 })[0];
  const ticks = (r, spell, who) => r.events.filter(e => e.kind === 'save' && new RegExp(`^${who || 'Cleric'} → Dummy [0-9]: ${spell}`).test(e.text));
  const byRound = list => { const m = {}; for (const e of list) m[e.round] = (m[e.round] || 0) + 1; return m; };

  // a foe that starts its turn in the emanation takes the damage every round, once a round, for as long as it holds
  let steady = 0, once = 0;
  for (let s = 1; s <= 4; s++) {
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1])], dummy('0', 0), s), m = byRound(ticks(r, 'Spirit Guardians'));
    if ([2, 3, 4].every(k => m[k] === 2)) steady++;
    if (Object.values(m).every(n => n <= 2)) once++;
  }
  check(steady >= 3, `Spirit Guardians hurts both foes standing in it in rounds 2, 3 and 4, not just when cast (${steady} of 4 fights)`);
  check(once === 4, 'a foe is hit at most once a round by a zone');

  // a zone that follows its caster hurts nobody on the far side of a wall (the cells are cut by walls, as for a burst)
  let wallHits = 0, openHits = 0;
  for (let sd = 1; sd <= 4; sd++) {
    const foe = dummy('0', 0); foe.ext = { speed: 0 };
    const pos = { 'party|c5-cleric|0': { x: 10, y: 2 }, ['foes|dm|0']: { x: 9, y: 2 }, ['foes|dm|1']: { x: 12, y: 2 } };
    const r = Tac.runDay({ players: [only('Cleric', 'Spirit Guardians', [0, 0, 1])], encounters: [{ monsters: [foe] }] }, { seed: sd, record: true, maxRounds: 6, layouts: { 0: { gapFt: 30, positions: pos, terrain: { cells } } } })[0];
    const hits = n => ticks(r, 'Spirit Guardians').filter(e => e.text.includes('Dummy ' + n + ':')).length;
    openHits += hits(1) ? 1 : 0; wallHits += hits(2);
  }
  check(openHits >= 3 && wallHits === 0, `Spirit Guardians reaches the foe beside the Cleric (${openHits} of 4 fights) and never the one behind the wall (${wallHits} hits)`);

  // concentration breaks: the zone is gone and nothing ticks until it is cast again
  let ends = 0, ghosts = 0;
  for (let s = 1; s <= 10; s++) {
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1])], dummy('40', 0), s);
    let up = false;
    for (const e of r.events) {
      if (e.kind === 'zone' && /Spirit Guardians/.test(e.text) && !/follows/.test(e.text)) up = true;
      else if (e.kind === 'zoneEnd' && /Spirit Guardians fades/.test(e.text)) { up = false; ends++; }
      else if (e.kind === 'save' && /Spirit Guardians/.test(e.text) && !up) ghosts++;
    }
  }
  check(ends >= 3 && ghosts === 0, `when the Cleric loses concentration the zone ends and stops hurting (${ends} ends, ${ghosts} hits after)`);

  // the save: a saved throw takes half, a failed one the full roll (3d8 at 3rd level: 24 at most, so halves are 12 or less)
  let saved = 0, failed = 0, bigFail = 0, badHalf = 0;
  for (let s = 1; s <= 6; s++) for (const e of ticks(fight([only('Cleric', 'Spirit Guardians', [0, 0, 1])], dummy('0', 2), s), 'Spirit Guardians')) {
    const d = +(/, (\d+) damage/.exec(e.text) || [])[1];
    if (/— saved/.test(e.text)) { saved++; if (d > 12) badHalf++; } else { failed++; if (d > 12) bigFail++; }
  }
  check(saved >= 5 && failed >= 5 && badHalf === 0 && bigFail >= 1, `a save halves the damage (${saved} saved, none over 12; ${failed} failed, ${bigFail} over 12)`);

  // the creatures the Cleric spares aren't hurt, though they stand in the emanation
  let spared = 0, hurtAlly = 0, foeHits = 0;
  for (let s = 1; s <= 4; s++) {
    const fighter = cp(ctx.CB.find(b => b.name === 'Fighter')); fighter.hp = fighter.maxHp = 300;
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1]), fighter], dummy('0', 0), s);
    hurtAlly += r.events.filter(e => e.kind === 'save' && /^Cleric → Fighter/.test(e.text)).length;
    foeHits += ticks(r, 'Spirit Guardians').length;
    if (r.events.some(e => e.kind === 'aoe' && /Spirit Guardians/.test(e.text))) spared++;
  }
  check(spared === 4 && foeHits >= 12 && hurtAlly === 0, `Spirit Guardians spares the Fighter beside the Cleric (${hurtAlly} hits on it, ${foeHits} on foes)`);

  // Moonbeam: the caster's action moves it, with no new slot (one 2nd-level slot, several casts), and it keeps hurting
  let moved = 0, recasts = 0, hits = 0;
  for (let s = 1; s <= 4; s++) {
    const r = fight([only('Druid', 'Moonbeam', [0, 1])], dummy('0', 0), s);
    recasts += r.events.filter(e => e.kind === 'aoe' && /Moonbeam/.test(e.text)).length;
    moved += r.events.filter(e => e.kind === 'zoneEnd' && /Moonbeam.* moves/.test(e.text)).length;
    hits += ticks(r, 'Moonbeam', 'Druid').length;
  }
  check(recasts >= 8 && moved >= 4, `Moonbeam is moved by a free action with no new slot (${recasts} casts and ${moved} moves in 4 fights with one slot)`);
  check(hits > recasts, `…and it also hurts at the start of the foes' turns (${hits} hits)`);

  // the zone ends at its duration
  let gone = 0, late = 0;
  for (let s = 1; s <= 4; s++) {
    const r = fight([only('Cleric', 'Spirit Guardians', [0, 0, 1], 2)], dummy('0', 0), s);
    const end = r.events.find(e => e.kind === 'zoneEnd' && /Spirit Guardians fades/.test(e.text));
    if (end && end.round === 3) gone++;
    late += ticks(r, 'Spirit Guardians').filter(e => e.round >= 3).length;
  }
  check(gone === 4 && late === 0, `a 2-round zone cast in round 1 fades at the start of round 3 and stops hurting (${gone} of 4 fades, ${late} late hits)`);
}

/* the built-in Wizard as it was before it cast Mage Armor itself: AC 15, no such spell */
const noMageArmor = c => { c.AC = 15; delete c.ext.unarmored; c.ext.spellbook.spells = c.ext.spellbook.spells.filter(s => s.name !== 'Mage Armor'); };

section('Short pre-fight buffs: cast before every fight, or again after a rest (docs/ai-v2.md "Short buffs")');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const image = { id: 'mi', name: 'Mirror Image', level: 2, actionSlot: 0, targets: 1, type: 'buff', target: 'self', buff: { duration: 'entire encounter' }, ext: { mirror: 3 } };
  const agathys = { id: 'ag', name: 'Armor of Agathys', level: 1, actionSlot: 1, targets: 1, type: 'heal', tempHP: true, amount: '15', target: 'self', ext: { range: 0, retaliate: { dmg: 5, perLevel: true } } };
  const caster = (spell, slots) => { const c = build('Wizard'); noMageArmor(c); c.ext.spellbook.spells = [cp(spell)]; c.ext.spellbook.slots = slots; delete c.ext.spellbook.recovery; return c; };
  const foe = { id: 'dm', name: 'Dummy', mode: 'custom', hp: 4, AC: 8, saveBonus: 0, count: 1, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: -20, target: 'enemy with least HP', ext: { range: 5 } }] };
  const fights = rest => [1, 2, 3].map(i => Object.assign({ monsters: [cp(foe)] }, rest === i ? { shortRest: true } : {}));
  const run = (spell, slots, o, rest) => Tac.runDay({ players: [caster(spell, slots), build('Fighter')], encounters: fights(rest) }, Object.assign({ seed: 11, record: true, maxRounds: 8, _keep: true }, o));
  const casts = r => r.map(f => f.events.filter(e => /before the fight/.test(e.text || '')).length).join('');
  const left = (r, i) => r._sim.units.find(u => u.name === 'Wizard').slots[i];

  const mi = run(image, [4, 3, 0]);
  check(casts(mi) === '111' && left(mi, 1) === 0, `a 1-minute buff is cast again before every fight and spends a slot each time (${casts(mi)})`);
  const two = run(image, [4, 2, 0]);
  check(casts(two) === '110', `with no slot left there is no buff (${casts(two)})`);
  check(casts(run(image, [4, 3, 0], { prefightBuffs: false })) === '000', 'toggle off: no short buff is cast');
  const ag = run(agathys, [4, 0, 0]);
  check(casts(ag) === '100', `an hour-long buff is cast once and runs on into the next fights (${casts(ag)})`);
  const rested = run(agathys, [4, 0, 0], {}, 2);
  check(casts(rested) === '110',`a short rest ends it and it is cast again (${casts(rested)})`);
}

section('Pre-fight buffs (Aid cast in the morning; morningShare 1 = every slot may go to them)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  // the built-in Wizard casts its own Mage Armor; these checks are about the Cleric's casts, so it goes in armored
  const build = n => { const c = cp(ctx.CB.find(b => b.name === n)); if (n === 'Wizard') noMageArmor(c); return c; };
  const cleric = slots =>{ const c = build('Cleric'); c.ext.spellbook.spells = c.ext.spellbook.spells.filter(s => s.name === 'Aid'); c.ext.spellbook.slots = slots; return c; };
  const foe = { id: 'dm', name: 'Dummy', mode: 'custom', hp: 30, AC: 8, saveBonus: 0, count: 1, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 99, target: 'enemy with least HP', ext: { range: 5 } }] };
  const day = slots => ({ players: [cleric(slots), build('Fighter'), build('Wizard'), build('Rogue'), build('Barbarian')], encounters: [{ monsters: [cp(foe)] }, { monsters: [cp(foe)] }] });
  const base = {}; day([0, 0]).players.forEach(p => { base[p.name] = p.hp; });
  const run = (slots, o) => Tac.runDay(day(slots), Object.assign({ seed: 11, record: true, maxRounds: 8, _keep: true, morningShare: 1 }, o));
  const morning = r => r.events.filter(e => /this morning/.test(e.text || ''));
  const aidHeals = r => r.events.filter(e => e.kind === 'heal' && /: Aid, max HP/.test(e.text));
  const grown = r => r.party.filter(p => p.maxHp > base[p.name]).map(p => p.name).sort();
  const slotsLeft = r => r._sim.units.find(u => u.name === 'Cleric').slots[1];

  const on = run([0, 2]), r1 = on[0];
  check(morning(r1).length === 1 && /^Cleric cast Aid this morning/.test(morning(r1)[0].text), 'Aid is logged as cast in the morning, before fight 1');
  const lowest = Object.keys(base).sort((a, b) => base[a] - base[b]).slice(0, 3).sort();
  const firstThree = morning(r1)[0].text.split(': ')[1].split(' +')[0].split(', ').sort();
  check(JSON.stringify(firstThree) === JSON.stringify(lowest), `the three allies with the lowest max HP are chosen (${firstThree} vs ${lowest})`);
  check(lowest.every(n => r1.party.find(p => p.name === n).maxHp === base[n] + 5), 'each of the three gets exactly +5 max HP from the level-2 slot');
  check(slotsLeft(on) < 2, `the morning cast spends a real slot (${slotsLeft(on)} of 2 left)`);
  check(morning(on[1]).length === 0 && lowest.every(n => on[1].party.find(p => p.name === n).maxHp >= base[n] + 5), 'the buff lasts into fight 2 and is not announced again');
  check([...on[0].events, ...on[1].events].filter(e => e.kind === 'heal' && /: Aid, max HP/.test(e.text) && lowest.some(n => (e.text.split('→ ')[1] || '').startsWith(n + ':'))).length === 0, 'Aid is never recast in a fight on someone who already has it');
  const again = run([0, 2], { seed: 12 });
  check(again[0].party.every(p => p.maxHp <= base[p.name] + 5), 'another day starts fresh: the buff does not stack across days');

  const one = run([0, 1]);
  check(slotsLeft(one) === 0 && aidHeals(one[0]).length === 0 && morning(one[0]).length === 1 && grown(one[0]).length === 3, 'with one slot the morning cast uses it and nothing is left for a recast');
  const none = run([0, 0]);
  check(morning(none[0]).length === 0 && grown(none[0]).length === 0, 'no slot, no morning cast');

  const off = run([0, 2], { prefightBuffs: false });
  check(morning(off[0]).length === 0, 'with the toggle off nothing is cast in the morning');
  check(slotsLeft(off) <= 2 && grown(off[0]).length <= aidHeals(off[0]).length, 'with the toggle off max HP only grows from in-fight casts');
  // the morning cast raises both: frame 0 of fight 1 shows the aided at hp = max = base + 5
  const f0 = r => r.events[0].state, uOf = (r, n) => r.units.find(u => u.name === n);
  check(lowest.every(n => { const u = uOf(r1, n); return u.maxHp === base[n] + 5 && f0(r1)[u.uid].hp === u.maxHp; }), 'a morning Aid raises max HP and current HP: fight 1 starts at hp = max HP = base + 5');
}

section('Several attack rolls in one action: each swing picks its own target when the last one drops');
{
  // a Multiattack of three sure 10-damage swings with a 5-HP, a 15-HP and a 200-HP foe in reach: once a target drops, the next swing must go to
  // another foe in reach, not into the corpse. The selector says "most HP" (the tank); v2 re-picks by its own scoring, so it kills both small
  // foes (15 in two swings, 5 in one, in either order) and leaves the tank
  const swinger = { id: 'sw', name: 'Swinger', mode: 'custom', hp: 60, AC: 30, saveBonus: 0, count: 1, speed: 30, initBonus: 99, isPC: true, ext: { class: { type: 'fighter', level: 5 } },
    actions: [{ id: 'sw1', name: 'Multiattack', actionSlot: 0, freq: 'at will', condition: 'default', targets: 3, type: 'atk', dpr: '10', toHit: 99, target: 'enemy with most HP', ext: { range: 5 } }] };
  const dummy = (id, hp) => ({ id, name: id, mode: 'custom', hp, AC: 5, saveBonus: 0, count: 1, speed: 0, actions: [{ id: id + 'x', name: 'Nothing', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '0', toHit: -99, target: 'enemy with least HP', ext: { range: 5 } }] });
  const pos = { 'party|sw|0': { x: 5, y: 5 }, 'foes|weak|0': { x: 6, y: 5 }, 'foes|tank|0': { x: 6, y: 6 }, 'foes|mid|0': { x: 4, y: 5 }, 'foes|far|0': { x: 28, y: 5 } };
  for (const label of ['v2']) for (const know of ['open', 'learn', 'blind']) {
    const r = Tac.runDay({ players: [JSON.parse(JSON.stringify(swinger))], encounters: [{ monsters: [dummy('weak', 5), dummy('tank', 200), dummy('mid', 15), Object.assign(dummy('far', 3), { speed: 5 })] }] },
      { seed: 5, record: true, maxRounds: 1, width: 30, know: { party: know, foes: know }, layouts: { 0: { gapFt: 5, positions: pos } } })[0];
    const me = r.units.find(x => x.name === 'Swinger').uid;
    const turn = r.events.findIndex(e => e.kind === 'turn' && e.uid === me), next = r.events.findIndex((e, i) => i > turn && e.kind === 'turn');
    const hits = r.events.slice(turn, next < 0 ? undefined : next).filter(e => e.kind === 'attack' && e.uid === me);
    const on = n => hits.filter(e => r.units.find(x => x.uid === e.target).name === n).length;
    // every swing hits for 10: a foe is down once its swings x 10 reach its HP
    const HP = { weak: 5, mid: 15, tank: 200, far: 3 }, took = {};
    let intoCorpse = 0, kills = 0;
    for (const e of hits) { const n = r.units.find(x => x.uid === e.target).name; if ((took[n] || 0) >= HP[n]) intoCorpse++; took[n] = (took[n] || 0) + 10; if (took[n] >= HP[n] && took[n] - 10 < HP[n]) kills++; }
    check(turn >= 0 && hits.length === 3 && intoCorpse === 0 && on('far') === 0 && kills >= 1,
      `${label}, ${know}: three swings, a kill, and no swing into a foe already dropped or at the foe out of reach (weak ${on('weak')}, mid ${on('mid')}, tank ${on('tank')}, far ${on('far')})`);
    // open: v2 knows the HP, so the re-pick finishes both small foes (15 in two swings, 5 in one) and leaves the selector's tank.
    // learn and blind cannot tell the 15-HP foe from the 200-HP one (same priors), so either is an honest pick there
    if (label === 'v2' && know === 'open') check(on('weak') === 1 && on('mid') === 2 && on('tank') === 0,
      `v2, open: after the first kill the next swing re-picks by v2's scoring and finishes the other small foe, not the selector's tank (weak ${on('weak')}, mid ${on('mid')}, tank ${on('tank')})`);
  }
}

section('An area is worth what it does to everyone in it (v2 breath aim)');
{
  // a tier Young Red Dragon against Zaki's party (learn): its breaths catch more of the party since every creature caught counts at its bare
  // value (before: the aim's main target at full value, the rest bare; 2.42 caught a breath over 300 days, now 2.94)
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const s = ctx.M.find(m => m.name === 'Young Red Dragon'), drg = cp(Parser.parse(s.text).monsters[0]); drg.id = s.id; drg.mode = 'custom'; drg.count = 1; drg.actions.forEach((a, i) => { a.id = s.id + i; });
  // the party plays without w.areaExpose (scan step 7): with it, Faithwalker Entangles the dragon most fights, and a Restrained dragon cannot move
  // to line up its breath (2.33 caught). That is the party's choice paying off (200 fights: win 93.0% vs 92.5%, damage taken 166 vs 183),
  // not the dragon's aim, which is what this checks
  const players = cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
  for (const p of players) { p.ext = p.ext || {}; p.ext.aiProfile = { base: 'balanced', w: { areaExpose: 0 } }; }
  let breaths = 0, caught = 0;
  for (let i = 0; i < 40; i++) {
    const r = Tac.runDay({ players: cp(players), encounters: [{ monsters: [cp(drg)] }] },
      { seed: 1000 + i * 7919, record: true, know: { party: 'learn', foes: 'learn' } })[0];
    const team = {}; for (const x of r.units) team[x.uid] = x.team;
    let open = null;
    for (const e of r.events) {
      if (e.kind === 'aoe') { open = team[e.uid] === 'foes' ? new Set() : null; if (open) breaths++; continue; }
      if (open && e.kind === 'save' && team[e.target] === 'party') { if (!open.has(e.target)) { open.add(e.target); caught++; } continue; }
      if (open && !['effect', 'down', 'death', 'react', 'deathsave', 'trigger', 'fail', 'heal'].includes(e.kind)) open = null;
    }
  }
  check(breaths > 20 && caught / breaths >= 2.6, `a tier Young Red Dragon's breath catches ${(caught / Math.max(1, breaths)).toFixed(2)} of Zaki's party on average over ${breaths} breaths (at least 2.6)`);
}

section('Fog Cloud in one currency (now v2ObscureValue)');
{
  // Zaki's party (four ranged casters) against a lone boss that also shoots: nobody sees into fog, so a cloud on it hides it from our
  // shooters too. Its worth is the ranged damage it stops less the ranged damage it hides from us; the old flat 2 points a shooter made it a gain
  const cp = x => JSON.parse(JSON.stringify(x));
  const fogOn = scale => {
    const boss = cp(Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'long-homebrew-boss.txt'), 'utf8')).monsters[0]);
    boss.id = 'tyr'; boss.mode = 'custom'; boss.count = 1; boss.actions.forEach((a, i) => { a.id = 'tyr' + i; if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * scale)); });
    const r = Tac.runDay({ players: cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players), encounters: [{ monsters: [boss] }] },
      { seed: 3, maxRounds: 1, _keep: true, know: { party: 'open', foes: 'open' } });
    const s = r._sim, fw = s.units.find(u => /Faithwalker/.test(u.name)), t = s.units.find(u => u.team === 'foes');
    const fog = fw && fw.actions.find(a => a.ext && a.ext.zone && a.ext.zone.fog);
    s.zones = []; s.applyZones();
    return fog && t ? { v: s.v2ObscureValue(fw, fog, t, [t], fw.x, fw.y), old: s.targetValue(fw, fog, t, [t], fw.x, fw.y).val } : { v: NaN, old: NaN };
  };
  // Phase 10: fog makes creatures unseen, not untargetable, so this is now v2ObscureValue (the Phase 10 section checks what it is worth on a
  // clean board); here only that it prices the boss day's state at all
  const weak = fogOn(0.4), full = fogOn(1);
  check(isFinite(weak.v) && isFinite(full.v), `the boss day's Tyrant: Fog Cloud is priced by sight (${weak.v.toFixed(1)}, ${full.v.toFixed(1)})`);
}

section('HP at the start of a fight, and the replay\'s max HP after an Aid cast in the fight');
{
  // The report: the War Table showed Zaki's party at 38/48 at the start of a fight. The replay's unit table was taken after the fight,
  // so an Aid cast in it (Niko's Aid at 3rd level, a Pact slot) was drawn against frame 0. The fight itself started at full HP.
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const mon = (name, count) => { const s = ctx.M.find(m => m.name === name), m = cp(Parser.parse(s.text).monsters[0]); m.id = s.id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = s.id + i; }); return m; };
  const zaki = () => cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
  // every party member starts fight 1 at full HP, in the sim and in frame 0 of the replay
  const proto = Tac.Sim.prototype, re = proto.runEncounter;
  let low = 0, frame = 0, days = 0;
  proto.runEncounter = function (party, foes, e, l) { if (this.fightNo === 0) for (const u of party) if (!u.dead && u.hp !== u.maxHp) low++; return re.call(this, party, foes, e, l); };
  try {
    for (let i = 0; i < 4; i++) {
      const r = Tac.runDay({ players: zaki(), encounters: cp(fixture('hard-day.json').encounters).slice(0, 1) }, { seed: 700 + i * 7919, record: true, maxRounds: 6 })[0];
      days++;
      for (const u of r.units) if (u.team === 'party' && r.events[0].state[u.uid].hp !== u.maxHp) frame++;
    }
  } finally { proto.runEncounter = re; }
  check(days === 4 && low === 0, `every party member starts fight 1 with hp = max HP (${low} below, ${days} days)`);
  check(frame === 0, `frame 0 of the replay shows every party member at its full max HP (${frame} shown below)`);
  // an Aid cast in the fight (Zaki's party vs a Mage and 4 Guards, no morning casts: Niko casts Aid at 3rd level; seed 1006 is one where it happens (1001 until the Guards could throw their spears, AI pass Dec 2026; 1002 until Phase 16's sheet features moved play):
  // 1048 was from the drawing-fire term until the Mage's Shield (boss kit self-care) moved play; 1000 until the worth per hit point, scan step 9)
  const r = Tac.runDay({ players: zaki(), encounters: [{ monsters: [mon('Mage'), mon('Guard', 4)] }] }, { seed: 1006, record: true, prefightBuffs: false, know: { party: 'learn', foes: 'open' } })[0];
  const aidAt = r.events.findIndex(e => e.kind === 'heal' && /: Aid \(L3\), max HP \+10/.test(e.text));
  check(aidAt > 0, 'the scene casts Aid in the fight (3rd level, +10)');
  if (aidAt > 0) {
    const tgt = r.events[aidAt].target, u = r.units.find(x => x.uid === tgt);
    let st = {}; for (let k = 0; k < aidAt; k++) if (r.events[k].state[tgt]) st = r.events[k].state[tgt];
    const after = r.events[aidAt].state[tgt] || {};
    check(r.units.filter(x => x.team === 'party').every(x => r.events[0].state[x.uid].hp === x.maxHp), 'the unit table holds the max HP the fight started with, so frame 0 is at full HP');
    check(after.maxHp === u.maxHp + 10 && after.hp >= st.hp && after.hp <= after.maxHp, `after the in-fight Aid the frame carries the raised max HP (${st.hp}/${st.maxHp || u.maxHp} -> ${after.hp}/${after.maxHp}) and current HP rose with it`);
    check(r.events[0].state[tgt].maxHp === undefined && after.hp - st.hp === 10, 'current HP rose by the full 10; a frame carries maxHp only once it differs from the fight\'s start (logs without Aid are unchanged)');
  }
}


section('Pre-fight buffs: Mage Armor, Death Ward, the table and morningShare');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['data/party.js', 'js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8') + (f === 'data/party.js' ? ';globalThis.CB = CLASS_BUILDS;' : ''), ctx, { filename: f });
  const build = n => { const c = cp(ctx.CB.find(b => b.name === n)); if (n === 'Wizard') noMageArmor(c); return c; };
  // the spells as the sheet reader builds them: a Foundry wizard with no armor on
  const fj = JSON.parse(fs.readFileSync(path.join(__dirname, 'sheets/foundry.json'), 'utf8'));
  fj.items.forEach(i => { if (i.type === 'equipment') i.system.equipped = false; });
  ['Mage Armor', 'Aid'].forEach(n => fj.items.push({ name: n, type: 'spell', system: { level: n === 'Aid' ? 2 : 1, preparation: { prepared: true } } }));
  const sheet = ctx.SheetReader.read(JSON.stringify(fj)).player;
  const spellOf = n => (sheet.ext.spellbook.spells || []).find(x => x.name === n);
  const MA = spellOf('Mage Armor');
  check(sheet.ext.unarmored === true && typeof sheet.ext.dexMod === 'number', 'a sheet with no armor worn is marked ext.unarmored with its Dex modifier');
  check(MA && MA.ext.prefight === 'mageArmor' && MA.level === 1 && MA.type === 'buff', 'Mage Armor comes in from a sheet as a pre-fight buff spell (level 1)');
  const DW = { id: 'dw', name: 'Death Ward', level: 4, actionSlot: 0, targets: 1, type: 'buff', target: 'ally', buff: { duration: 'entire encounter' }, ext: { range: 5, prefight: 'deathWard', wtOnly: true } };
  const caster = (spells, slots) => { const c = build('Cleric'); c.ext.spellbook.spells = spells.map(cp); c.ext.spellbook.slots = slots; return c; };
  const mark = (c, dex) => { c.ext = c.ext || {}; c.ext.unarmored = true; c.ext.dexMod = dex; return c; };
  const foe = { id: 'dm', name: 'Dummy', mode: 'custom', hp: 30, AC: 8, saveBonus: 0, count: 1, speed: 30,
    actions: [{ id: 'dm1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 99, target: 'enemy with least HP', ext: { range: 5 } }] };
  const day = (spells, slots) => ({ players: [caster(spells, slots), build('Fighter'), mark(build('Wizard'), 3), mark(build('Rogue'), 4), build('Barbarian')], encounters: [{ monsters: [cp(foe)] }, { monsters: [cp(foe)] }] });
  const run = (d, o) => Tac.runDay(d, Object.assign({ seed: 11, record: true, maxRounds: 6, _keep: true }, o));
  const morning = r => r.events.filter(e => /this morning/.test(e.text || ''));
  const unit = (r, n) => r._sim.units.find(u => u.name === n);
  const L = [4, 3, 2];

  const ma = run(day([MA], L));
  check(morning(ma[0]).length === 1 && /^Cleric cast Mage Armor this morning: Rogue AC 17$/.test(morning(ma[0])[0].text), 'Mage Armor goes on the unarmored target it helps most (Rogue, 13 + Dex 4 = 17 over AC 15): ' + (morning(ma[0])[0] || {}).text);
  check(ma._sim.ac(unit(ma, 'Rogue')) === 17 && ma._sim.ac(unit(ma, 'Wizard')) === 15, 'the AC is still there after fight 2 (buffs reset between fights, the day buff is re-applied), and only the target has it');
  check(morning(ma[1]).length === 0 && unit(ma, 'Cleric').slots[0] === 3, 'it is cast once (one level-1 slot), not recast in fight 2');
  const ineligible = day([MA], L); ineligible.players.forEach(p => { if (p.ext) { delete p.ext.unarmored; } });
  const none = run(ineligible);
  check(morning(none[0]).length === 0 && unit(none, 'Cleric').slots[0] === 4, 'with nobody unarmored (or nobody it would help) Mage Armor is not cast and no slot is spent');
  const armored = day([MA], L); armored.players[3].AC = 17;
  check(morning(run(armored)[0]).every(e => !/Rogue/.test(e.text)), 'Mage Armor skips a target whose AC is already 13 + Dex or better');
  const casts = o => morning(run(day([spellOf('Aid'), MA], L), o)[0]).map(e => (/Mage Armor/.test(e.text) ? 'M' : 'A')).sort().join('');
  check(casts({}) === 'AM' && casts({ prefightBuffs: false }) === 'M' && casts({ mageArmor: false }) === 'A' && casts({ prefightBuffs: false, mageArmor: false }) === '',
    'the two switches are independent: pre-fight buffs off still casts Mage Armor, Mage Armor off still casts Aid, both off casts nothing');

  // morningShare: a part of the caster's slot levels (here 4 + 3x2 + 2x3 = 16)
  check(morning(run(day([MA], L), { morningShare: 0 })[0]).length === 0, 'morningShare 0 casts nothing');
  check(morning(run(day([MA], L), { morningShare: 0.05 })[0]).length === 0, 'a share too small to pay for the spell (0.8 of a slot level) casts nothing');
  check(morning(run(day([MA], L), { morningShare: 0.07 })[0]).length === 1, 'a share that pays for a level-1 slot casts it');
  const aid = spellOf('Aid');
  const both = run(day([aid, MA], L), { morningShare: 0.25 });
  check(morning(both[0]).length === 2 && /Aid/.test(morning(both[0])[0].text) && /Mage Armor/.test(morning(both[0])[1].text), 'with room for both, the one worth more per slot level goes first (Aid, then Mage Armor): ' + morning(both[0]).map(e => e.text.split(' this')[0]).join(' / '));
  check(unit(both, 'Cleric').slots[0] === 3 && unit(both, 'Cleric').slots[1] === 2, 'each takes the lowest slot that works');
  const tight = run(day([aid, MA], L), { morningShare: 0.125 });
  check(morning(tight[0]).length === 1 && /Aid/.test(morning(tight[0])[0].text), 'a share that pays for only one spell leaves the lesser one uncast (2 levels: Aid, no Mage Armor)');
  const noRoom = run(day([aid, MA], [0, 0]));
  check(morning(noRoom[0]).length === 0, 'no slots, no cast, whatever the share');
  // a small pool of high slots (a warlock's two 3rd-level Pact slots: 6 levels, budget floor(0.25 x 6) = 1): the first cast may go past the
  // share when its gain per slot level clears PREFIGHT.minGain (Aid at 3rd: 3 x 10 HP, 10 a level); later casts keep the share rule
  const pact = run(day([aid, MA], [0, 0, 2]));
  check(morning(pact[0]).length === 1 && /^Cleric cast Aid this morning: .* \+10 max HP$/.test(morning(pact[0])[0].text) && unit(pact, 'Cleric').slots[2] === 1,
    'two 3rd-level slots: Aid is cast in the morning at 3rd level (+10), and only one cast goes past the share: ' + (morning(pact[0])[0] || {}).text);
  check(morning(run(day([MA], [0, 0, 2]))[0]).length === 0, 'a weak first cast past the share (Mage Armor in a 3rd-level slot, under minGain a level) is not cast');
  check(morning(run(day([aid], [0, 0, 2]), { morningShare: 0 })[0]).length === 0, 'morningShare 0 still casts nothing');

  // Death Ward: one level-4 slot
  const dw = run(day([DW], [4, 3, 3, 1]), { morningShare: 0.4 });
  check(morning(dw[0]).length === 1 && /^Cleric cast Death Ward this morning: Barbarian warded/.test(morning(dw[0])[0].text), 'Death Ward goes on the target with the most to lose (highest max HP): ' + (morning(dw[0])[0] || {}).text);
  check(morning(run(day([DW], [4, 3, 3, 0]), { morningShare: 1 })[0]).length === 0, 'Death Ward needs a slot of level 4 or more');
  {
    const sim = dw._sim, b = unit(dw, 'Barbarian'), foeU = sim.units.find(u => u.team === 'foes');
    b.dead = false; b.hp = 20; b.deathWard = true; b.deathS = 0;
    sim.damage(foeU, b, 500, {});
    check(!b.dead && b.hp === 1 && b.deathWard === false, 'Death Ward: lethal damage leaves 1 HP, even a massive blow, and the ward is used up');
    sim.damage(foeU, b, 500, {});
    check(b.dead || b.hp === 0, 'the second drop is not caught');
  }
}

} // part zones
