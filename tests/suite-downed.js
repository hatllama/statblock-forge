/* Downed allies, Revivify, hybrids, drops (parts downed, drop). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');

if (part('downed')) {
section('AI v2: downed allies (step 2.12)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  // the foes are animals: no interest in the downed, so the party's downed-ally play is what the checks measure
  const foe = (name, hp, count) => ({ id: name, name, mode: 'custom', hp, AC: 12, saveBonus: 0, count, speed: 30, ext: { aiTier: 'animal' }, actions: [{ id: name + '1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '14', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] });
  // a fight stopped at its first turn, set up by hand: the Fighter down at (10,8), foes where the test puts them
  const rig = (party, foes, set) => {
    const players = party.map(build), proto = Tac.Sim.prototype, turn = proto.turn;
    let out = null;
    proto.turn = function (u) { if (!out) { out = this; set(this); } };
    try { Tac.runDay({ players, encounters: [{ monsters: foes }] }, { seed: 7, maxRounds: 1, _keep: true }); } finally { proto.turn = turn; }
    return out;
  };
  const worth = (sim, name, target) => {
    const u = sim.units.find(o => o.name === name), t = sim.units.find(o => o.name === target), a = u.actions.find(x => x.name === 'Healing Word');
    return sim.v2AllyValue(u, a, t, sim.v2Ctx(u, 30));
  };
  const lay = (s, foesAt) => {
    const f = s.units.find(o => o.name === 'Fighter'), c = s.units.find(o => o.name === 'Cleric'), es = s.units.filter(o => o.team === 'foes');
    es.forEach((e, i) => { const p = foesAt[i] || [28, i]; e.x = p[0]; e.y = p[1]; });
    f.x = 10; f.y = 8; c.x = 2; c.y = 8; s.boardChanged(); s.downPC(f);
  };
  const clear = rig(['Fighter', 'Cleric'], [foe('Brute', 60, 3)], s => lay(s, []));
  const alone = worth(clear, 'Cleric', 'Fighter');
  const ringed = worth(rig(['Fighter', 'Cleric'], [foe('Brute', 60, 3)], s => lay(s, [[11, 8], [11, 7], [11, 9]])), 'Cleric', 'Fighter');
  check(alone > ringed && ringed > 0, `a heal on a downed ally is worth less next to three foes (${alone.toFixed(1)} alone, ${ringed.toFixed(1)} ringed)`);
  const f0 = clear.units.find(o => o.name === 'Fighter');
  f0.deathF = 2;
  const close = worth(clear, 'Cleric', 'Fighter');
  check(close > alone, `two failed death saves make it worth more (${alone.toFixed(1)} to ${close.toFixed(1)})`);
  f0.deathF = 0; f0.stable = true; f0.deathS = 3;
  check(worth(clear, 'Cleric', 'Fighter') < alone, 'a stable ally is worth less than a dying one');
  const odds = Tac.deathOdds;
  check(Math.abs(odds(0, 0, 6, 0) - 0.4) < 0.1 && odds(0, 0, 1, 0) === 0 && Math.abs(odds(0, 2, 1, 0) - 0.45) < 1e-9 && odds(3, 0, 6, 0) === 0 && odds(0, 0, 6, 0, true) === 0,
    `death odds: about 40% left alone, 0 after one turn, 45% on the last failure, 0 once stable (${odds(0, 0, 6, 0).toFixed(3)})`);
  // the bonus heal goes out when the action still has a use; the action does not take a slot then
  let healed = 0, chances = 0;
  const proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    if (this.round === 1 && !this._dropped) { this._dropped = true; this.downPC(this.units.find(o => o.name === 'Fighter')); }
    const want = u.name === 'Cleric' && this.alive(u) && this.units.some(o => o.name === 'Fighter' && o.hp <= 0 && !o.dead), before = u.healed;
    if (want && u.concentrating) chances++;                                 // Spirit Guardians is up, so the action has no better slot to use
    turn.call(this, u);
    if (want && u.concentrating && u.healed > before) healed++;
  };
  for (let i = 0; i < 80; i++) Tac.runDay({ players: ['Fighter', 'Cleric', 'Wizard', 'Rogue'].map(build), encounters: [{ monsters: [foe('Brute', 90, 4)] }] }, { seed: 900 + i * 7919 });
  proto.turn = turn;
  check(chances > 5 && healed / chances > 0.5, `Healing Word gets a downed ally up on most turns the Cleric already holds its concentration spell (${healed}/${chances})`);
  // a potion goes to a creature at 0 HP within 5 ft
  const rogue = build('Rogue');
  rogue.ext.resources = Object.assign({}, rogue.ext.resources, { 'Potion of Healing': { uses: 1, reset: 'lr' } });
  rogue.actions.push({ id: 'rg-potion', name: 'Potion of Healing', actionSlot: 1, freq: 'at will', condition: 'ally under half HP', targets: 1, type: 'heal', amount: '2d4 + 2', target: 'ally with the least HP', ext: { range: 5, resource: 'Potion of Healing', potion: true } });
  let fed = 0;
  proto.turn = function (u) { if (!this._dropped) { this._dropped = true; const f = this.units.find(o => o.name === 'Fighter'), r = this.units.find(o => o.name === 'Rogue'); f.x = r.x; f.y = r.y + 1; this.boardChanged(); this.downPC(f); } turn.call(this, u); };
  const rec = [];
  for (let i = 0; i < 12; i++) rec.push(Tac.runDay({ players: [build('Fighter'), cp(rogue), build('Barbarian')], encounters: [{ monsters: [foe('Brute', 60, 3)] }] }, { seed: 300 + i * 7919, record: true }));
  proto.turn = turn;
  for (const res of rec) for (const r of res) if (r.events.some(e => e.kind === 'heal' && /Rogue → Fighter: Potion of Healing/.test(e.text || ''))) fed++;
  check(fed >= 6, `a potion is fed to a downed ally within 5 ft (${fed}/12 days)`);
  // Healing Light: a dice-pool heal is an ordinary heal on v2
  const w = build('Warlock');
  w.actions.push({ id: 'w-hl', name: 'Healing Light', actionSlot: 1, freq: { reset: 'lr', uses: 6 }, condition: 'ally under half HP', targets: 1, type: 'heal', amount: '4d6', target: 'ally with the least HP', ext: { range: 60, pool: { dice: 6, die: 6, maxPer: 4 } } });
  const res = Tac.runDay({ players: [w, build('Fighter')], encounters: [{ monsters: [foe('Brute', 30, 2)] }] }, { seed: 5, _keep: true });
  check(!!res._sim.units.find(o => o.name === 'Warlock').v2P, 'a creature with a dice-pool heal plays the AI');
}

section('AI v2: Revivify (step 2.12)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const foe = (name, hp, count, dmg) => ({ id: name, name, mode: 'custom', hp, AC: 10, saveBonus: 0, count, speed: 30, actions: [{ id: name + '1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(dmg || 2), toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] });
  const cleric = slots => { const c = build('Cleric'); if (slots) c.ext.spellbook.slots = slots; return c; };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  // the Fighter is killed on the first turn of fight `at`
  const killing = (at, fn) => {
    proto.turn = function (u) {
      if (this.fightNo === at && !this._killed) { this._killed = true; const f = this.units.find(o => o.name === 'Fighter'); this.kill(f, null, 'test'); if (fn) fn(this, f); }
      return turn.call(this, u);
    };
  };
  const day = (players, n, o) => Tac.runDay({ players, encounters: Array.from({ length: n }, () => ({ monsters: [foe('Dummy', 12, 2)] })) }, Object.assign({ seed: 21, record: true, _keep: true }, o));
  const fighter = r => r.party.find(p => p.name === 'Fighter');

  check(build('Cleric').ext.spellbook.spells.some(s => s.name === 'Revivify' && s.ext.revivify && s.ext.wtOnly), 'the Life Cleric has Revivify, War Table only');
  killing(0);
  let r = day([cleric(), build('Fighter'), build('Rogue')], 2);
  check(!fighter(r[0]).dead && fighter(r[0]).hp >= 1 && fighter(r[0]).revived === 1 && r[0].events.some(e => e.kind === 'heal' && /Cleric → Fighter: Revivify/.test(e.text || '')), 'a death in fight 1: the Cleric casts Revivify as the fight ends, 1 HP');
  check(r[0].events.findIndex(e => /Revivify/.test(e.text || '') && e.kind === 'heal') < r[0].events.findIndex(e => e.kind === 'end'), 'it shows in the log before the fight ends');
  check(r[1].party.find(p => p.name === 'Fighter').dead === false, 'the Fighter stands in fight 2');
  const slots = r._sim.units.find(u => u.name === 'Cleric').slots;
  check(slots.slice(2).reduce((t, n) => t + n, 0) < 2, `the casting took a 3rd-level slot (${slots})`);

  killing(0);
  r = day([build('Wizard'), build('Fighter'), build('Rogue')], 2);
  check(fighter(r[0]).dead && fighter(r[1]).dead && r[1].party.find(p => p.name === 'Wizard').dead === false, 'no one with Revivify: dead from fight 1 is still dead in fight 2');
  killing(0);
  r = day([cleric([4, 3, 0, 0, 0, 0, 0, 0, 0]), build('Fighter'), build('Rogue')], 2);
  check(fighter(r[0]).dead, 'no 3rd-level slot: no Revivify');
  killing(0, (s) => { s.units.find(o => o.name === 'Cleric').slots = [4, 3, 0, 0, 0, 0, 0, 0, 0]; });
  r = day([cleric(), build('Fighter'), build('Rogue')], 2);
  check(fighter(r[0]).dead, 'slots gone before the end: still dead');

  // the heal paths leave the dead alone, and ordinary heals cannot bring them back
  let probe = {};
  killing(0, (s, f) => {
    const c = s.units.find(o => o.name === 'Cleric'), w = c.actions.find(a => a.name === 'Healing Word'), rv = c.actions.find(a => a.ext && a.ext.revivify), ctx2 = s.v2Ctx(c, 30);
    probe.pool = s.v2PoolFor(c, w, ctx2).includes(f);
    probe.usable = s.usable(c, rv);
    s.heal(c, f, 10, false); probe.dead = f.dead; probe.hp = f.hp;
    probe.duty = s.reviveDuty('party').get(c.uid);
    const fb = c.actions.find(a => a.name === 'Spirit Guardians');
    const res = s.v2Reserve(c);
    probe.n = res && res.n; probe.t = res && res.t.name;
    c.slots = [4, 3, 1, 0, 0, 0, 0, 0, 0];                   // the last slot that casts it
    probe.keepLast = s.v2Pace(c, fb, 3).base;
    c.slots = [4, 3, 2, 0, 0, 0, 0, 0, 0];
    probe.keepSpare = s.v2Pace(c, fb, 3).base;
    probe.low = s.v2Pace(c, c.actions.find(a => a.name === 'Bless'), 1).base;
    c.v2P = Object.assign({}, c.v2P); probe.window = 0;
    const dr = f.diedRound; f.diedRound = s.round - 11; probe.window = !!s.v2Reserve(c); f.diedRound = dr;
    f.dead = false; f.hp = 1; probe.other = !!s.v2Reserve(c); f.dead = true; f.hp = 0;
    // going down costs the actor: the reserve counts, and a touch from the air draws the attack the ground path misses
    c.slots = [4, 3, 1, 0, 0, 0, 0, 0, 0];
    probe.ownKeep = s.v2OwnWorth(c, ctx2); probe.keepWorth = s.v2KeepWorth(c, res);
    f.dead = false; f.hp = 1; probe.ownFree = s.v2OwnWorth(c, ctx2); f.dead = true; f.hp = 0;
    const e = s.units.find(o => o.team !== c.team), hp = c.hp, reach = o => { e.actions[0].ext.range = o; return s.v2Ctx(c, 30).danger; };
    c.fly = 30; c.alt = e.alt = 2; e.x = c.x + 1; e.y = c.y; e.reaction = true;
    probe.altDown = reach(5).altOa(c.x, c.y, 0); probe.altLevel = reach(5).altOa(c.x, c.y, 2);
    c.hp = 100; probe.chanceHigh = s.v2DropChance(c, 4); c.hp = 12; probe.chanceLow = s.v2DropChance(c, 4); c.hp = 5; probe.chanceSure = s.v2DropChance(c, 4);
    c.hp = hp; c.alt = e.alt = 0;
  });
  day([cleric(), build('Fighter'), build('Rogue')], 1);
  check(Math.abs(probe.ownKeep - probe.ownFree - probe.keepWorth) < 1e-6 && probe.keepWorth > 40, `going down costs the Revivify the caster holds (${probe.ownFree.toFixed(1)} + ${probe.keepWorth.toFixed(1)})`);
  check(probe.altDown > 0 && probe.altLevel === 0, `a touch from the air prices the attack for leaving reach by height (${probe.altDown.toFixed(1)}), staying level prices none`);
  check(probe.chanceHigh === 0 && probe.chanceLow > 0 && probe.chanceLow < 1 && probe.chanceSure === 1, `a hit that can't drop it is no risk; one that can scales up to sure (${probe.chanceLow.toFixed(2)})`);
  check(probe.pool === false && probe.usable === false, 'the dead are no target for ordinary heals; Revivify is no turn option');
  check(probe.dead === true && probe.hp === 0, 'a heal does nothing to the dead');
  check(probe.n === 1 && probe.t === 'Fighter' && probe.duty === 1, 'a death makes the caster keep one slot');
  check(probe.keepLast > probe.keepSpare + 40, `taking the last slot that casts it costs the ally's worth (${probe.keepLast.toFixed(1)} against ${probe.keepSpare.toFixed(1)} with one spare)`);
  check(probe.window === false && probe.other === false, 'the reserve goes when the minute is up or the ally is back another way');

  // no death, no reserve; one caster with a single slot and two dead: one comes back
  killing(-1);
  r = day([cleric(), build('Fighter')], 1);
  check(!r[0].events.some(e => /keeps a slot/.test(e.text || '')), 'no reserve without a death');
  proto.turn = function (u) {
    if (!this._killed) { this._killed = true; for (const n of ['Fighter', 'Rogue']) this.kill(this.units.find(o => o.name === n), null, 'test'); }
    return turn.call(this, u);
  };
  r = day([cleric([4, 3, 1, 0, 0, 0, 0, 0, 0]), build('Fighter'), build('Rogue'), build('Barbarian')], 1);
  check(r[0].party.filter(p => p.dead).length === 1 && r[0].party.filter(p => p.revived).length === 1, 'one 3rd-level slot, two dead: one comes back');
  // a caster at 0 HP when the fight ends: an ally wakes it, it casts
  killing(0, (s) => { const c = s.units.find(o => o.name === 'Cleric'); s.downPC(c); });
  const bard = build('Bard');
  r = day([cleric(), build('Fighter'), bard], 1);
  check(!fighter(r[0]).dead && r[0].events.some(e => e.kind === 'heal' && /Bard → Cleric/.test(e.text || '')) && r[0].events.some(e => /Cleric → Fighter: Revivify/.test(e.text || '')), 'a downed caster is woken by an ally with a heal, then casts');
  killing(0, (s) => { const c = s.units.find(o => o.name === 'Cleric'); s.downPC(c); });
  r = day([cleric(), build('Fighter'), build('Rogue')], 1);
  check(fighter(r[0]).dead, 'a downed caster with nobody to wake it casts nothing');
  // a reaction leaves the kept slot alone
  killing(0, (s) => {
    const c = s.units.find(o => o.name === 'Cleric');
    c.actions.push({ id: 'sh', name: 'Shield', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: '1 round', ac: 5 }, _spell: { level: 1 } });
    c.slots = [0, 0, 1, 0, 0, 0, 0, 0, 0]; probe.react = s.usable(c, c.actions[c.actions.length - 1]);
    c.slots = [0, 0, 2, 0, 0, 0, 0, 0, 0]; probe.react2 = s.usable(c, c.actions[c.actions.length - 1]);
  });
  day([cleric(), build('Fighter'), build('Rogue')], 1);
  check(probe.react === false && probe.react2 === true, 'a reaction spell does not take the last slot that casts Revivify');
  proto.turn = turn;
}

section('AI v2: hybrids (step 3a: paladin, ranger, artificer, Eldritch Knight, Arcane Trickster)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const foe = (name, hp, count, dmg, extra) => Object.assign({ id: name, name, mode: 'custom', hp, AC: 12, saveBonus: 1, count, speed: 30, actions: [
    { id: name + '1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(dmg || 6), toHit: 5, target: 'enemy with least HP', ext: { range: 5, damageType: 'bludgeoning' } },
    { id: name + '2', name: 'Sling', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: String(Math.max(1, (dmg || 6) - 2)), toHit: 4, target: 'enemy with least HP', ext: { range: 60, damageType: 'bludgeoning' } }] }, extra || {});
  const HYB = ['Paladin', 'Ranger', 'Artificer', 'Eldritch Knight', 'Arcane Trickster'];
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  const on = {}, acted = {}, smite = { n: 0, kill: 0 }, hm = { turns: 0, noAtk: 0 };
  for (const cls of HYB) for (const layout of [null, walled]) for (let i = 0; i < 6; i++) {
    const res = Tac.runDay({ players: [build(cls), build('Fighter'), build('Cleric')], encounters: [{ monsters: [foe('Brute', 45, 2, 9), foe('Scrapper', 14, 3, 5)] }, { monsters: [foe('Brute', 45, 3, 9)] }] },
      { seed: 300 + i * 7919, record: true, _keep: true, layouts: layout ? { 0: layout, 1: layout } : undefined });
    const me = res._sim.units.find(u => u.name === cls);
    on[cls] = (on[cls] === undefined ? true : on[cls]) && !!me.v2P;
    for (const r of res) {
      scanRules(r, layout, acc);
      let turn = null, buffHM = false, atk = false;
      const close = () => { if (turn && buffHM) { hm.turns++; if (!atk) hm.noAtk++; } };
      for (const e of r.events) {
        if (e.kind === 'turn') { close(); turn = e.uid === me.uid; buffHM = false; atk = false; }
        if (e.uid !== me.uid) continue;
        if (['attack', 'save', 'heal', 'aoe'].includes(e.kind)) acted[cls] = (acted[cls] || 0) + 1;
        if (['attack', 'save', 'heal', 'aoe'].includes(e.kind)) atk = true;            // the action went somewhere (an attack, or a heal on a downed ally)
        if (e.kind === 'effect' && /fails to climb/.test(e.text || '')) atk = true;    // a failed climb stopped the walk: the dice, not the mark, cost the action
        if (e.kind === 'buff' && /Hunter's Mark/.test(e.text || '')) buffHM = true;
        if (e.kind === 'attack' && /Divine Smite/.test(e.text || '')) smite.n++;
        if (e.kind === 'intent' && /smites to finish/.test(e.text || '')) smite.kill++;
      }
      close();
    }
  }
  check(HYB.every(c => on[c]), 'all five hybrids play the AI: ' + HYB.filter(c => !on[c]).join(', '));
  check(HYB.every(c => acted[c] > 0), 'each of them acts: ' + HYB.map(c => c + ' ' + (acted[c] || 0)).join(', '));
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `hybrids on v2: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides`);
  check(smite.n > 0 && smite.kill > 0, `the Paladin smites on hits (${smite.n} smites, ${smite.kill} to finish a foe)`);
  check(hm.turns > 0 && hm.noAtk === 0, `Hunter's Mark never costs the Ranger its action (${hm.turns} turns with a mark, ${hm.noAtk} with nothing done)`);

  // probes on one Paladin turn: kill-now, knowledge, the Revivify reserve
  const proto = Tac.Sim.prototype, turn = proto.turn;
  const once = (fn) => { proto.turn = function (u) { if (!this._probed && u.name === 'Paladin') { this._probed = true; fn(this, u); } return turn.call(this, u); }; };
  const pal9 = () => {
    const p = build('Paladin');
    p.ext.spellbook.slots = [4, 3, 1, 0, 0, 0, 0, 0, 0];
    p.ext.spellbook.spells.push({ id: 'p9-rev', name: 'Revivify', level: 3, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, revivify: true, wtOnly: true } });
    return p;
  };
  const probe = {};
  for (const know of ['open', 'blind', 'learn']) {
    once((s, u) => {
      const t = s.units.find(o => o.team === 'foes'), sm = u.smiteA;
      probe.L = s.v2CastLevels(u, sm);
      probe.kill = s.v2SmiteBest(u, sm, t, false, 6, 0).v; probe.big = s.v2SmiteBest(u, sm, t, false, 200, 0).v;
      probe.crit = s.v2SmiteBest(u, sm, t, true, 200, 0).v;
      probe['plain-' + know] = s.v2SmiteBest(u, sm, t, false, 30, 0).v;
      t.dmgMods = { resist: [], immune: ['radiant'], vulnerable: [] };
      probe['imm-' + know] = s.v2SmiteBest(u, sm, t, false, 30, 0).v;
      probe.hold = s.v2SmiteHold(u, u.actions.find(a => /Longsword/.test(a.name)), t);
    });
    Tac.runDay({ players: [build('Paladin'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 5, know: { party: know } });
  }
  proto.turn = turn;
  check(probe.L && probe.L.join() === '1,2', `Divine Smite can be cast at each free slot level (${probe.L})`);
  check(probe.kill > probe.big && probe.crit > probe.big, `a smite that finishes a foe, or doubles on a crit, is worth more than one on a fresh foe (${probe.kill.toFixed(1)}, ${probe.crit.toFixed(1)} vs ${probe.big.toFixed(1)})`);
  check(probe['imm-open'] < probe['plain-open'] - 5 && probe['imm-blind'] === probe['plain-blind'] && probe['imm-learn'] === probe['plain-learn'], `radiant immunity: open knows it (${probe['plain-open'].toFixed(1)} → ${probe['imm-open'].toFixed(1)}), blind and learn don't until they see it (${probe['imm-blind'].toFixed(1)}, ${probe['imm-learn'].toFixed(1)} unchanged)`);
  check(probe.hold > 0, `keeping the bonus action for a smite has a value (${probe.hold.toFixed(1)})`);
  // the smite itself (smite audit): the free cast, one slot a turn, a miss and a ranged hit, the dice, a Regeneration radiant stops
  {
    const sm = {};
    once((s, u) => {
      const t = s.units.find(o => o.team === 'foes'), sword = u.actions.find(a => /Longsword/.test(a.name)), bow = u.actions.find(a => /Javelin/.test(a.name));
      const a = u.smiteA, pool = () => u.uses.get("res:Paladin's Smite"), slots = () => u.slots.join();
      const ready = () => { s.current = u; u.smiteSeq = s.turnSeq; };
      u.turnNo = 1; t.hp = t.maxHp = 500;
      ready(); sm.ranged = s.v2SmiteReady(u, bow);
      const s0 = slots(), r1 = s.v2SmiteHit(u, sword, t, false, 5);
      sm.free = !!r1 && /\(free\)/.test(r1.tag) && pool() === 0 && slots() === s0 && u.slotTurn !== u.turnNo;
      sm.twice = (ready(), u.smiteSeq = 0, s.v2SmiteHit(u, sword, t, false, 5));
      u.turnNo = 2; ready(); t.hp = 8;
      const r2 = s.v2SmiteHit(u, sword, t, false, 5);
      sm.slot = !!r2 && !/free/.test(r2.tag) && slots() !== s0 && u.slotTurn === 2;
      ready(); sm.oneSlot = s.usable(u, a);
      u.uses.set("res:Paladin's Smite", 1); sm.freeAfterSlot = s.usable(u, a);
      const E = s.units.find(o => o.team === 'foes'), dice = (L, type) => s.v2SmiteBest(u, a, Object.assign(Object.create(E), { tpl: { type } }), false, 500, 0);
      sm.kind = dice(1, 'undead').v > dice(1, 'humanoid').v;
      u.turnNo = 3; ready(); t.hp = 500; t.regenStop = ['radiant']; t.regenOff = false; t.baseAC = 1;
      for (let i = 0; i < 20 && !t.regenOff; i++) { u.turnNo++; u.uses.set("res:Paladin's Smite", 1); ready(); s.attackOnce(u, sword, t, {}); }
      sm.regen = t.regenOff;
      sm.top = 0; s.v2PaceCost = () => 0;           // a 5th-level slot, whatever its price: 6d8 (no 5d8 cap in 2024)
      for (let i = 0; i < 300; i++) { u.turnNo++; u.slots = [0, 0, 0, 0, 1]; u.uses.set("res:Paladin's Smite", 0); t.hp = 500; t.regenStop = null; ready(); const r = s.v2SmiteHit(u, sword, t, false, 5); if (r) sm.top = Math.max(sm.top, r.raw); }
    });
    Tac.runDay({ players: [build('Paladin'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 5 });
    proto.turn = turn;
    check(sm.free && !sm.twice, "Paladin's Smite: the first smite takes the free use, no slot, and is not the turn's slot; one smite a turn");
    check(sm.slot && sm.oneSlot === false && sm.freeAfterSlot === true, 'after it a smite spends a slot, one slot a turn; a free use can still follow a slot spell');
    check(sm.ranged === null && sm.kind, 'no smite on a ranged weapon; more against the undead');
    check(sm.regen, 'a smite stops a Regeneration that radiant damage stops');
    check(sm.top > 40 && sm.top <= 48, `a 5th-level slot rolls 6d8 (highest of 300: ${sm.top})`);
    const rd = { console }; rd.globalThis = rd; vm.createContext(rd);
    for (const f of ['js/spell-data.js', ...require('../tools/parser-files.js').PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), rd, { filename: f });
    const imported = rd.SheetReader.read(fs.readFileSync(path.join(__dirname, 'sheets', 'ddb.json'), 'utf8')).player;
    const has = p => p.ext.spellbook.spells.find(x => x.name === 'Divine Smite').ext.freeCast === "Paladin's Smite" && p.ext.resources["Paladin's Smite"].uses === 1;
    check(has(build('Paladin')) && has(imported), 'the built-in and an imported Paladin have the free cast');
  }
  // the reserve: with the Fighter dead, the Paladin's last 3rd-level slot keeps the ally's worth, smites leave it, and Revivify comes at the end
  proto.turn = function (u) {
    if (this.fightNo === 0 && !this._killed) { this._killed = true; this.kill(this.units.find(o => o.name === 'Fighter'), null, 'test'); }
    return turn.call(this, u);
  };
  let keep = null;
  const rs = [];
  for (let i = 0; i < 6; i++) {
    const r = Tac.runDay({ players: [pal9(), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 30, 2, 3)] }] }, { seed: 40 + i, record: true, _keep: true });
    rs.push(r);
  }
  once((s, u) => { s.kill(s.units.find(o => o.name === 'Fighter'), null, 'test'); const sm = u.smiteA; keep = { l3: s.v2PaceCost(u, sm, 20, 3), l1: s.v2PaceCost(u, sm, 20, 1), res: s.v2Reserve(u) }; });
  Tac.runDay({ players: [pal9(), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 30, 2, 3)] }] }, { seed: 9 });
  proto.turn = turn;
  check(keep && keep.res && keep.res.n === 1 && keep.l3 > keep.l1 + 40, `a dead ally makes the Paladin keep its 3rd-level slot: a smite at L3 costs ${keep && keep.l3.toFixed(1)}, at L1 ${keep && keep.l1.toFixed(1)}`);
  const l3 = rs.reduce((t, r) => t + r[0].events.filter(e => e.kind === 'attack' && /Divine Smite \(L3\)/.test(e.text || '')).length, 0);
  const rev = rs.filter(r => r[0].events.some(e => e.kind === 'heal' && /Paladin → Fighter: Revivify/.test(e.text || ''))).length;
  check(l3 === 0 && rev === rs.length, `the Paladin smites around the kept slot (${l3} smites at L3) and casts Revivify as each fight ends (${rev} of ${rs.length})`);

  // Lay on Hands: a downed Fighter in fight 1 of 2; the Paladin gets it up and spends this fight's share of the pool, not all of it
  let loh = { up: 0, pts: [], runs: 0 };
  for (let i = 0; i < 8; i++) {
    proto.turn = function (u) {
      if (!this._downed) { this._downed = true; const f = this.units.find(o => o.name === 'Fighter'); f.hp = 0; this.downPC(f); }
      return turn.call(this, u);
    };
    const r = Tac.runDay({ players: [build('Paladin'), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }, { monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 70 + i * 13, record: true });
    proto.turn = turn;
    loh.runs++;
    const ev = r[0].events.find(e => e.kind === 'heal' && /Paladin → Fighter: Lay on Hands/.test(e.text || ''));
    if (ev) { loh.up++; loh.pts.push(+(/\+(\d+) HP/.exec(ev.text) || [0, 0])[1]); }
  }
  check(loh.up >= loh.runs - 1 && loh.pts.every(n => n >= 1 && n < 25), `Lay on Hands lifts the downed Fighter (${loh.up} of ${loh.runs}), spending part of the pool (${loh.pts.join(', ')} HP)`);
  // Lay on Hands never spends more points than the target is missing (a downed ally counts as missing all its HP: a few points stand it up)
  {
    const heal0 = proto.heal, act0 = proto.doAction, rec = [];
    proto.doAction = function (u, a, p) { this._actName = a && a.name; return act0.apply(this, arguments); };
    proto.heal = function (src, tgt, amt, temp) {
      if (this._actName === 'Lay on Hands' && !temp) rec.push({ amt: Math.round(amt), missing: tgt.maxHp - Math.max(0, tgt.hp), down: tgt.hp <= 0, maxHp: tgt.maxHp });
      return heal0.apply(this, arguments);
    };
    for (let i = 0; i < 12; i++) {
      proto.turn = function (u) {
        if (!this._downed) { this._downed = true; const f = this.units.find(o => o.name === 'Fighter'), r = this.units.find(o => o.name === 'Rogue'); r.hp = Math.ceil(r.maxHp * 0.6); if (i % 2) { f.hp = 0; this.downPC(f); } else f.hp = Math.ceil(f.maxHp * 0.3); }
        return turn.call(this, u);
      };
      Tac.runDay({ players: [build('Paladin'), build('Fighter'), build('Rogue')], encounters: [{ monsters: [foe('Brute', 45, 2, 9)] }, { monsters: [foe('Brute', 45, 2, 9)] }] }, { seed: 300 + i * 11 });
      proto.turn = turn;
    }
    proto.heal = heal0; proto.doAction = act0;
    const over = rec.filter(r => r.amt > r.missing), bigDown = rec.filter(r => r.down && r.amt > r.maxHp * 0.5);
    check(rec.length > 0 && over.length === 0 && bigDown.length === 0, `Lay on Hands never spends more than the target is missing (${rec.length} uses, ${over.length} over, ${bigDown.length} past half a downed ally's HP; points ${rec.map(r => r.amt).join(',')})`);
  }
}

section('AI v2: a burn is scored as a burn (Caustic Brew)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const w = cp(ctx.CB.find(b => b.name === 'Wizard'));
  const brew = { level: 1, upcast: '4d4', concentration: true, actionSlot: 0, targets: 2, type: 'atk', dpr: '4d4', toHit: 15, useSaves: true, target: 'enemy with most HP', ext: { range: 30, area: { shape: 'line', size: 30 }, saveAbility: 'dex', dot: { dice: '2d4', upcast: '2d4' }, damageType: 'acid' }, name: 'Brew', id: 'brew' };
  const orb = { level: 1, upcast: '1d8', actionSlot: 0, targets: 1, type: 'atk', dpr: '3d8', toHit: 7, target: 'enemy with most HP', ext: { range: 90, damageType: 'fire' }, name: 'Orb', id: 'orb' };
  w.ext.spellbook.spells = [brew, orb];
  const foe = { id: 'bg', name: 'Bag', mode: 'custom', hp: 200, AC: 12, saveBonus: 0, count: 1, speed: 30, actions: [{ id: 'bg1', name: 'Slap', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 0, target: 'enemy with least HP', ext: { range: 5 } }] };
  const proto = Tac.Sim.prototype, turn = proto.turn;
  let sim = null;
  proto.turn = function () { sim = sim || this; };
  Tac.runDay({ players: [w], encounters: [{ monsters: [foe] }] }, { seed: 3, maxRounds: 1, _keep: true });
  proto.turn = turn;
  const u = sim.units.find(o => o.team === 'party'), t = sim.units.find(o => o.team === 'foes');
  const B = u.actions.find(a => a.name === 'Brew'), O = u.actions.find(a => a.name === 'Orb'), c = sim.v2Ctx(u, 30);
  const val = (a, L, hp, rounds) => { t.hp = hp; c.rounds = rounds; return sim.v2Value(u, Tac.castCopy(a, L), t, c).val; };
  check(val(B, 2, 17, 1) < val(O, 2, 17, 1), 'a foe about to drop: the Orb, not a burn that cannot finish it this turn');
  check(val(B, 2, 200, 1) < val(B, 2, 200, 6) && val(B, 2, 200, 6) > 2.5 * val(B, 2, 200, 2) * 0.6, 'a burn is worth more the longer the fight runs');
  check(val(B, 3, 200, 4) > val(B, 2, 200, 4) * 1.3, 'each slot level adds to the tick');
  check(sim.v2Value(u, Tac.castCopy(B, 2), t, c).pKill === 0, 'no kill term on the cast');
  t.hp = 200; c.rounds = 4; u.concentrating = B.id; c.holdId = null;
  const none = sim.v2Holding(u, c);
  sim.addBuff(t, u, B, { duration: 'entire encounter' }, { dot: '4d4' }); c.holdId = null;
  check(none === 0 && sim.v2Holding(u, c) > 10, 'a running burn counts as what the caster holds');
  u.concentrating = null;
}

section('Relentless Rage: the DC starts again at 10 after a short rest');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const brute = (id, n, dpr) => ({ id, name: 'Brute', type: 'giant', cr: '5', count: n, hp: 30, AC: 10, saveBonus: 0, mode: 'custom', ext: { size: 'Large' },
    actions: [{ id: id + 'a', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr, toHit: 9, target: 'enemy with least HP', ext: { range: 5 } }] });
  const day = rest => { const b = cp(ctx.CB.find(c => c.name === 'Barbarian')), f = cp(ctx.CB.find(c => c.name === 'Fighter')); b.ext.relentlessRage = { hp: 10 }; b.hp = 20;
    return { players: [b, f], encounters: [{ monsters: [brute('b1', 2, '3d8+6')] }, { monsters: [brute('b2', 1, '1')], shortRest: rest }] }; };
  // days where it stood back up in fight 1 (the counter went up), the party won, and fight 2 (one harmless brute) never dropped it
  let rested = 0, restedOk = 0, unrested = 0, unrestedKept = 0;
  for (let i = 0; i < 60; i++) for (const rest of [true, false]) {
    const res = Tac.runDay(day(rest), { seed: 900 + i * 13, record: true, prefightBuffs: false, _keep: true });
    if (res.length < 2 || !res[0].events.some(e => /Relentless Rage keeps it up/.test(e.text || ''))) continue;
    const barb = res._sim.units.find(u => u.name === 'Barbarian'), n = barb.uses.get('__relentless') || 0;
    if (barb.dead) continue;      // the dead do not rest
    if (rest) { rested++; if (n === 0) restedOk++; } else { unrested++; if (n >= 1) unrestedKept++; }
  }
  check(rested >= 3 && restedOk === rested, `after a short rest the Relentless Rage counter is back at 0, so the next save is DC 10 (${restedOk}/${rested} days)`);
  check(unrested >= 3 && unrestedKept === unrested, `without a rest it keeps climbing (${unrestedKept}/${unrested} days)`);
}

} // part downed
if (part('drop')) {
section('A creature that drops loses the rest of its turn');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const zaki = () => cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players);
  const ACTS = new Set(['attack', 'save', 'heal', 'buff', 'aoe', 'move', 'dash', 'disengage']);
  const foe = (id, hp, count, dmg, extra) => Object.assign({ id, name: id, mode: 'custom', hp, AC: 14, saveBonus: 2, count, speed: 40, actions: [{ id: id + '1', name: 'Rend', actionSlot: 0, freq: 'at will', condition: 'default', targets: 3, type: 'atk', dpr: String(dmg), toHit: 9, target: 'enemy with least HP', ext: { range: 10 } }] }, extra);
  // in any log: nothing done by the actor after it dropped in its own turn
  const afterDrop = res => {
    let n = 0;
    for (const r of res) { let cur = null, fell = false; for (const e of r.events) { if (e.kind === 'turn') { cur = e.uid; fell = false; } else if (e.kind === 'down' && e.uid === cur) fell = true; else if (fell && e.uid === cur && ACTS.has(e.kind) && !/steps back/.test(e.text || '')) n++; } }
    return n;
  };
  let bad = 0, heals = 0;
  for (const know of ['learn', 'open']) for (let i = 0; i < 40; i++) {
    const res = Tac.runDay({ players: zaki(), encounters: [{ monsters: [foe('Wyrm', 150, 2, 12, { ext: { fly: 80 } })] }] }, { seed: 77 + i * 7919, know: { party: know }, record: true });
    bad += afterDrop(res); heals += res.reduce((t, r) => t + r.events.filter(e => e.kind === 'heal').length, 0);
  }
  check(bad === 0 && heals > 10, `Zaki's party against flyers: nothing done after dropping in its own turn (${bad} acts, ${heals} heals seen)`);

  // scripted: the mover is dropped by an opportunity attack partway along its path, or while changing height
  const proto = Tac.Sim.prototype, att = proto.attackOnce;
  let acted = 0, turns = 0;
  const pass = (setup) => {
    const res = [];
    for (let i = 0; i < 10; i++) res.push(Tac.runDay({ players: [build('Cleric'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 200, 2, 9)] }] }, { seed: 400 + i * 7919, record: true, maxRounds: 4 }));
    return res;
  };
  proto.attackOnce = function (e, a, t, o) { if (o && o.oa && t.team === 'party' && t.hp > 0) { const r = att.call(this, e, a, t, o); if (t.hp > 0) { t.hp = 1; this.damage(e, t, 5, {}); } return r; } return att.call(this, e, a, t, o); };
  const scripted = pass();
  proto.attackOnce = att;
  const oaDrops = scripted.reduce((s, res) => s + res.reduce((c, r) => c + r.events.filter(e => e.kind === 'oa').length, 0), 0);
  check(scripted.every(res => afterDrop(res) === 0), `dropped by an opportunity attack mid-move: the turn ends there (${oaDrops} opportunity attacks)`);

  // its own action's side effects: a retaliation that drops it mid-action stops the rest of the turn
  const r2 = []; const dmg = proto.damage;
  proto.damage = function (src, tgt, n, info) { const d = dmg.call(this, src, tgt, n, info); if (src && src.team === 'party' && src === this.current && src.hp > 0 && d > 0) { src.hp = 1; dmg.call(this, tgt, src, 5, {}); } return d; };
  for (let i = 0; i < 12; i++) r2.push(Tac.runDay({ players: [build('Monk'), build('Rogue'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 300, 1, 2)] }] }, { seed: 500 + i * 7919, record: true, maxRounds: 3 }));
  proto.damage = dmg;
  const afterOwnHit = res => { let n = 0; for (const r of res) { let cur = null, fell = false, seen = false; for (const e of r.events) { if (e.kind === 'turn') { cur = e.uid; fell = false; } else if (e.kind === 'down' && e.uid === cur) { fell = true; seen = true; } else if (fell && e.uid === cur && (e.kind === 'heal' || e.kind === 'buff' || e.kind === 'dash' || (e.kind === 'move' && !/steps back/.test(e.text || '')))) n++; } } return n; };
  check(r2.every(res => afterOwnHit(res) === 0), 'dropped by the backlash of its own action: no bonus action, move or Dodge after it');

  // disabled mid-move: alive, but the action is gone
  const r3 = [];
  proto.attackOnce = function (e, a, t, o) { const r = att.call(this, e, a, t, o); if (o && o.oa && t.team === 'party' && t.hp > 0) this.addBuff(t, e, { id: 'stun', name: 'Stunned' }, { duration: '1 round', condition: 'Stunned' }); return r; };
  for (let i = 0; i < 10; i++) r3.push(Tac.runDay({ players: [build('Cleric'), build('Fighter')], encounters: [{ monsters: [foe('Brute', 200, 2, 2)] }] }, { seed: 600 + i * 7919, record: true, maxRounds: 4 }));
  proto.attackOnce = att;
  let stunActs = 0, stunned = 0;
  for (const res of r3) for (const r of res) { let cur = null, hit = false; for (const e of r.events) { if (e.kind === 'turn') { cur = e.uid; hit = false; } else if (e.kind === 'oa' && e.target === cur && r.units.some(u => u.uid === cur && u.team === 'party')) { hit = true; stunned++; } else if (hit && e.uid === cur && ['heal', 'attack', 'save', 'move'].includes(e.kind)) stunActs++; } }
  check(stunned > 0 && stunActs === 0, `stunned by an opportunity attack mid-move: it stops, and no action after it (${stunActs} acts in ${stunned} turns)`);

  // heals: what is rolled stays inside the spell's dice, and the log says what it gave
  const measure = pool => {
    const got = [], inner = proto.doActionInner, heal = proto.heal;
    let act = null;
    proto.doActionInner = function (u, a, plan, opt, targets) { const was = act; act = a; try { return inner.call(this, u, a, plan, opt, targets); } finally { act = was; } };
    proto.heal = function (src, tgt, amt, temp) { const hp = tgt.hp; heal.call(this, src, tgt, amt, temp); if (act && act.name) got.push({ name: act.name, amt, gained: tgt.hp - hp, max: tgt.maxHp, temp }); };
    // 40 days, more (up to 80) while fewer than three Cure Wounds have been cast to check (how often the Cleric cures moves with positioning)
    for (let i = 0; i < 40 || (i < 80 && got.filter(g => /^Cure Wounds/.test(g.name)).length < 3); i++) {
      const players = zaki();
      if (!pool) for (const p of players) p.actions = p.actions.filter(a => !(a.ext && a.ext.pool));
      Tac.runDay({ players, encounters: [{ monsters: [foe('Wyrm', 200, 2, 12)] }] }, { seed: 900 + i * 7919, record: true });
    }
    proto.doActionInner = inner; proto.heal = heal;
    return got;
  };
  for (const pool of [true, false]) {
    const got = measure(pool), cure = got.filter(g => /^Cure Wounds/.test(g.name));
    const inRange = g => { const L = +(/\(L(\d)\)/.exec(g.name) || [0, 1])[1], dice = 2 * L, mod = 4; return g.amt >= dice + mod && g.amt <= dice * 8 + mod; };
    check(cure.length > 2 && cure.every(inRange), `Cure Wounds stays inside its dice (2d8 per slot level + 4) ${pool ? 'with' : 'without'} a Healing Light pool (${cure.length} heals, top ${Math.max(0, ...cure.map(g => g.amt))})`);
    check(got.every(g => g.temp || g.gained <= g.max), 'no heal gives more than the maximum');
  }
  const capped = Tac.runDay({ players: zaki(), encounters: [{ monsters: [foe('Wyrm', 200, 2, 12)] }] }, { seed: 31, record: true, _keep: true });
  const roster = {}; capped._sim.units.forEach(u => { roster[u.name] = u.maxHp; });
  check(capped.every(r => r.events.filter(e => e.kind === 'heal' && /→ .*, +d+ HP/.test(e.text || '')).every(e => +(/\+(\d+)/.exec(e.text) || [0, 0])[1] <= roster[/→ ([^:]+):/.exec(e.text)[1]])), 'the log gives what a heal restored, never more than a maximum');
}

} // part drop
