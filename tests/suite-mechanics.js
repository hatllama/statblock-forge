/* Pasquale, Elia, the pattern library, the trait vocabulary, Fiorenzo (part custom). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');

if (part('custom')) {
section('Pasquale Minuzzi: coin flips, hit riders on a bolt pool, Follow Through, Trained Shooter and Fighter');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const parsedPq = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'pasquale.txt'), 'utf8')).monsters[0];
  const act = re => parsedPq.actions.find(a => re.test(a.name));
  const avg = Tac.avgDice;
  // the statblock, as the parser reads it
  check(parsedPq.AC === 18 && parsedPq.hp === 157 && String(parsedPq.cr) === '10', `Pasquale: AC ${parsedPq.AC}, ${parsedPq.hp} HP, CR ${parsedPq.cr}`);
  const ms = act(/^Multiattack \(3 Stock Strike\)/), mp = act(/^Multiattack \(3 Point-Blank Shot\)/);
  check(ms && ms.targets === 3 && ms.toHit === 8 && !(ms.ext && ms.ext.wtOnly), 'Multiattack: three stock strikes (+8) is the routine');
  check(mp && mp.targets === 3 && mp.toHit === 9 && mp.ext.wtOnly && mp.ext.range === 30, 'Multiattack, "in any combination": three point-blank shots (+9, range 30) is the War Table alternative');
  check(ms && avg(ms.dpr) === 23.5 && ms.ext.bolt && ms.ext.bolt.base === '1d10 + 4' && ms.ext.bolt.dice === '2d6 + 2d6' && /piercing/.test(ms.ext.damageType) && /force/.test(ms.ext.damageType), `Stock Strike: 1d10 + 4 plus Hold the Door's 7 piercing and 7 force = ${ms && avg(ms.dpr)} per hit, base 1d10 + 4`);
  check(mp && avg(mp.dpr) === 19 && mp.ext.bolt && mp.ext.bolt.base === '2d6 + 5' && mp.ext.nearBonus && mp.ext.nearBonus.dice === '1d6' && mp.ext.nearBonus.within === 15, 'Point-Blank Shot: 12 + 7 (its bolt) and +1d6 within 15 ft');
  check(parsedPq.ext.resources && parsedPq.ext.resources['Hammer Bolts'] && parsedPq.ext.resources['Hammer Bolts'].uses === 12 && ms.ext.bolt.resource === 'Hammer Bolts' && mp.ext.bolt.resource === 'Hammer Bolts', 'twelve hammer bolts, one pool both attacks draw on');
  const bb = act(/^Both Barrels/);
  check(bb && bb.freq.reset === 'recharge' && bb.toHit === 16 && bb.ext.saveAbility === 'dex' && bb.ext.area.shape === 'cone' && bb.ext.area.size === 15 && bb.dpr === '7d6' && bb.halfOnSave, 'Both Barrels: recharge, DC 16 Dex, 15-ft cone, 7d6, half on a save');
  const dd = act(/^Double Down/), ci = act(/^Call It/), py = act(/^Parry/);
  check(dd && dd.actionSlot === 1 && dd.ext.coin.p === 0.5 && dd.ext.coin.heads.hitDmg === '2d8' && dd.ext.coin.heads.buff.condition === 'Attacks with Advantage' && dd.ext.coin.tails.buff.condition === 'Attacks with Disadvantage' && dd.ext.coin.heads.lasts === 'turn', 'Double Down: a bonus-action coin, heads advantage and +2d8 force, tails disadvantage, this turn');
  check(ci && ci.actionSlot === 4 && ci.ext.coin.heads.miss === true && ci.ext.coin.tails.buff.condition === 'Attacks with Disadvantage' && ci.ext.coin.tails.lasts === 'next', 'Call It in the Air: a reaction coin, heads the attack misses, tails disadvantage until the end of its next turn');
  check(py && py.actionSlot === 4 && py.buff.ac === 3, 'Parry: +3 AC');
  check(parsedPq.ext.closeShot === true && parsedPq.ext.meleeHitNoOA === true && parsedPq.ext.followThrough && parsedPq.ext.followThrough.dice === '2d6' && parsedPq.ext.followThrough.type === 'bludgeoning', 'Trained Shooter, Trained Fighter and Follow Through are read into ext');
  const bad = (parsedPq._notes || []).filter(n => /isn't modelled|not modelled|nothing the simulator can model/.test(n));
  check(!bad.length, 'no "not modelled" note is left for the traits and actions: ' + bad.join(' | '));
  check(parsedPq.actions.filter(a => a.ext && a.ext.coin).every(a => a.ext.wtOnly), 'the coin abilities are War Table only, so a plain export leaves them out');
  // a creature without any of this reads and exports as before: no stray ext keys
  const gob = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'goblin-2014.txt'), 'utf8')).monsters[0];
  check(!gob.ext.closeShot && !gob.ext.meleeHitNoOA && !gob.ext.followThrough && gob.actions.every(a => !a.ext || (!a.ext.bolt && !a.ext.nearBonus && !a.ext.coin)), 'a goblin has none of the new keys');

  // engine: a small board with Pasquale and a dummy; forced dice where a result must be one thing
  const dummyTpl = () => ({ id: 'tg', name: 'Dummy', mode: 'custom', hp: 5000, AC: 1, saveBonus: 0, count: 1, ext: { size: 'Medium' }, actions: [{ id: 'tg0', name: 'Slash', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } }] });
  const mkSim = seed => {
    const s = new Tac.Sim({ width: 20, height: 10, seed: seed || 3, record: true });
    const m = cp(parsedPq); m.id = 'pq'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'pq' + i; });
    const pq = Tac.expandTeam([m], 'foes', false)[0], tg = Tac.expandTeam([dummyTpl()], 'party', false)[0];
    pq.x = 2; pq.y = 2; tg.x = 3; tg.y = 2; s.units = [pq, tg]; s.byId = { [pq.uid]: pq, [tg.uid]: tg };
    s._last = {}; s.turnSeq = 1; s.current = pq; pq.turnNo = 1; s.boardChanged(); s.units.forEach(u => s.v2Setup(u));
    const g = n => pq.actions.find(a => a.name.indexOf(n) === 0);
    return { s, pq, tg, g };
  };
  const rigged = (s, v) => { const R = () => v; R.d = n => 1 + Math.floor(v * n); s.R = R; };      // v < 0.5 = heads
  const lastAttack = s => s.events.filter(e => e.kind === 'attack').pop();

  // Double Down: heads = advantage and +2d8 force on the next attack roll, tails = disadvantage; either is spent by that roll
  {
    const { s, pq, tg, g } = mkSim(), atk = g('Multiattack (3 Stock');
    rigged(s, 0.1); s.doAction(pq, g('Double Down'), { targets: [pq] });
    check(s.conds(pq).has('Attacks with Advantage') && s.events.some(e => /flips the coin.*heads/.test(e.text)), 'Double Down, heads: advantage on its next attack roll');
    s.d20 = () => 15;
    const r1 = s.attackRoll(pq, tg, atk, {});
    check(r1.adv && r1.coinHit && r1.coinHit.length === 1 && r1.coinHit[0].hitDmg === '2d8', 'the next roll has advantage and carries the +2d8');
    const r2 = s.attackRoll(pq, tg, atk, {});
    check(!r2.adv && !r2.coinHit && !s.conds(pq).has('Attacks with Advantage'), 'it is spent by that one roll');
    // heads damage: the attack's event names Double Down and the target takes at least 2 more
    const a = mkSim(5); rigged(a.s, 0.1); a.s.doAction(a.pq, a.g('Double Down'), { targets: [a.pq] }); a.s.d20 = () => 15; a.pq.uses.set('res:Hammer Bolts', 0);
    a.s.attackOnce(a.pq, a.g('Multiattack (3 Stock'), a.tg, {});
    check(/Double Down/.test(lastAttack(a.s).text) && /hit/.test(lastAttack(a.s).text), 'a hit after heads lists Double Down in the log: ' + lastAttack(a.s).text);
    // tails
    const t = mkSim(); rigged(t.s, 0.9); t.s.doAction(t.pq, t.g('Double Down'), { targets: [t.pq] }); t.s.d20 = () => 15;
    const rt = t.s.attackRoll(t.pq, t.tg, t.g('Multiattack (3 Stock'), {});
    check(t.s.events.some(e => /flips the coin.*tails/.test(e.text)) && rt.dis && !rt.coinHit, 'Double Down, tails: disadvantage on that roll, no extra damage');
    // unused at the end of the turn it goes away
    const u = mkSim(); rigged(u.s, 0.1); u.s.doAction(u.pq, u.g('Double Down'), { targets: [u.pq] }); u.s.endTurn(u.pq);
    check(!u.s.conds(u.pq).has('Attacks with Advantage'), 'Double Down does not carry over to its next turn');
    // seeded: the same seed flips the same coins, and about half are heads
    const tally = seed => { const w = mkSim(seed); let h = 0; const seq = []; for (let i = 0; i < 400; i++) { const f = w.s.coinFlip(w.pq, w.g('Double Down')); if (f.heads) h++; seq.push(f.heads ? 1 : 0); } return { h, seq: seq.join('') }; };
    const t1 = tally(11), t2 = tally(11);
    check(t1.seq === t2.seq && t1.h > 160 && t1.h < 240, `the coin comes from the seeded dice: reproducible (${t1.seq === t2.seq}), ${t1.h}/400 heads`);
  }

  // Call It in the Air, through the reaction layer (v2): heads turns a hit into a miss, tails leaves it and costs a disadvantaged roll; one reaction a round, shared with Parry
  {
    const proto = Tac.Sim.prototype, turn = proto.turn;
    const fighter = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', c); return cp(c.CB.find(b => b.name === 'Fighter')); })();
    const m = cp(parsedPq); m.id = 'pq'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'pq' + i; });
    let out = null;
    proto.turn = function (who) {
      if (out === null) {
        const S = this, pq = S.units.find(o => /Pasquale/.test(o.name)), fi = S.units.find(o => o.team === 'party');
        const big = { id: 'big', name: 'Big swing', actionSlot: 0, type: 'atk', dpr: '6d12', toHit: 40, targets: 1, _range: 5, ext: { range: 5, damageType: 'slashing' } };
        const trial = (v, setup) => { pq.reaction = true; pq.buffs = []; if (setup) setup(); rigged(S, v); S.d20 = () => 19; const r = S.attackRoll(fi, pq, big, {}); return { r, reaction: pq.reaction, dis: S.conds(pq).has('Attacks with Disadvantage'), v2: !!pq.v2P }; };
        const heads = trial(0.1), tails = trial(0.9);
        const twice = trial(0.1, () => { rigged(S, 0.9); S.d20 = () => 19; S.attackRoll(fi, pq, big, {}); pq.buffs = []; pq.reaction = false; });
        const after = trial(0.1, () => { S.reactTake(pq, pq.actions.find(a => /^Parry/.test(a.name)), 0); });
        // the disadvantage lasts to the end of its next turn
        pq.buffs = []; pq.turnNo = 3; pq.reaction = true; rigged(S, 0.9); S.d20 = () => 19; S.attackRoll(fi, pq, big, {});
        const buff = pq.buffs.find(b => b.endTurn !== undefined);
        const endT = buff ? buff.endTurn : null; pq.turnNo = 3; S.endTurn(pq); const keptAt3 = pq.buffs.some(b => b.endTurn !== undefined); pq.turnNo = 4; S.endTurn(pq); const keptAt4 = pq.buffs.some(b => b.endTurn !== undefined);
        out = { heads, tails, twice, after, endT, keptAt3, keptAt4 };
      }
      return turn.call(this, who);
    };
    try { Tac.runDay({ players: [fighter], encounters: [{ monsters: [m] }] }, { seed: 9 }); } finally { proto.turn = turn; }
    check(out && out.heads.v2, 'Pasquale is on v2 here');
    check(out && !out.heads.r.hit && !out.heads.reaction, 'Call It in the Air, heads: the hit becomes a miss and the reaction is spent');
    check(out && out.tails.r.hit && out.tails.dis && !out.tails.reaction, 'tails: the hit lands and he has disadvantage on his next attack roll');
    check(out && out.twice.r.hit && !out.twice.dis, 'a second hit the same round: no second flip (the one reaction was used)');
    check(out && out.after.r.hit && !out.after.dis, 'not available once Parry has taken the reaction');
    check(out && out.endT === 4 && out.keptAt3 === true && out.keptAt4 === false, `the tails disadvantage, flipped after his turn 3, runs to the end of his next turn (dated ${out && out.endT}): still there at the end of turn 3? ${out && out.keptAt3}; at the end of turn 4? ${out && out.keptAt4}`);
  }

  // Follow Through: once per turn, on the second hit on one target
  {
    const { s, pq, tg, g } = mkSim(), ms3 = g('Multiattack (3 Stock');
    s.d20 = () => 15;
    const ft = () => s.events.filter(e => e.kind === 'attack' && /Follow Through/.test(e.text)).length;
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(ft() === 1 && /Follow Through/.test(s.events.filter(e => e.kind === 'attack')[1].text), 'three hits on one target: Follow Through on the second, once');
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(ft() === 1, 'a second routine in the same turn does not trigger it again');
    s.turnSeq++;
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(ft() === 2, 'the next turn it can trigger again');
    // two targets: one hit on each is not two hits on one
    const w = mkSim(), t2 = Tac.expandTeam([dummyTpl()], 'party', false)[0]; t2.uid = 'party:tg:9'; t2.x = 1; t2.y = 2; w.s.units.push(t2); w.s.byId[t2.uid] = t2; w.s.d20 = () => 15; w.s.boardChanged();
    const one = Object.assign({}, w.g('Multiattack (3 Stock'), { targets: 1 });
    w.s.attackOnce(w.pq, one, w.tg, {}); w.s.attackOnce(w.pq, one, t2, {});
    check(!w.s.events.some(e => /Follow Through/.test(e.text || '')), 'one hit on each of two targets does not count');
    w.s.attackOnce(w.pq, one, w.tg, {});
    check(w.s.events.filter(e => /Follow Through/.test(e.text || '')).length === 1, '…the second hit on the first target does');
  }

  // Trained Fighter: no opportunity attack from a creature he has hit with a melee attack this turn, only from that one
  {
    const run = (hitFirst, hitOther) => {
      const { s, pq, tg, g } = mkSim();
      const t2 = Tac.expandTeam([dummyTpl()], 'party', false)[0]; t2.uid = 'party:tg:9'; t2.x = 2; t2.y = 3; s.units.push(t2); s.byId[t2.uid] = t2; s.boardChanged();
      s.d20 = () => 15;
      const one = Object.assign({}, g('Multiattack (3 Stock'), { targets: 1 });
      if (hitFirst) s.attackOnce(pq, one, tg, {});
      if (hitOther) s.attackOnce(pq, one, t2, {});
      s.events.length = 0;
      s.moveAlong(pq, [{ x: 1, y: 1 }]);       // away from both (they stand east and south)
      return s.events.filter(e => e.kind === 'oa').map(e => e.text.split(' takes')[0]);
    };
    const none = run(false, false), one = run(true, false), both = run(true, true);
    check(none.length === 2 && one.length === 1 && both.length === 0, `opportunity attacks as he leaves two creatures: ${none.length} with no hit, ${one.length} after hitting one, ${both.length} after hitting both`);
    const w = mkSim(); w.s.d20 = () => 15; w.s.attackOnce(w.pq, Object.assign({}, w.g('Multiattack (3 Stock'), { targets: 1 }), w.tg, {});
    w.s.turnSeq++; w.s.events.length = 0; w.s.moveAlong(w.pq, [{ x: 1, y: 2 }]);
    check(w.s.events.some(e => e.kind === 'oa'), 'a melee hit on an earlier turn does not count');
  }

  // Trained Shooter: no disadvantage on a ranged attack with a foe within 5 ft
  {
    const { s, pq, tg, g } = mkSim(), pbs = g('Multiattack (3 Point-Blank');
    s.d20 = () => 15;
    const near = s.attackRoll(pq, tg, pbs, { noReact: true });
    pq.closeShot = false;
    const without = s.attackRoll(pq, tg, pbs, { noReact: true });
    check(!near.dis && without.dis, `point-blank, foe adjacent: ${near.dis ? 'disadvantage' : 'no disadvantage'} with Trained Shooter, ${without.dis ? 'disadvantage' : 'none'} without it`);
  }

  // the bolts: one per hit, both attacks draw on the pool, and when it is empty the swing still works without the rider
  {
    const { s, pq, tg, g } = mkSim(), ms3 = g('Multiattack (3 Stock'), pbs = g('Multiattack (3 Point-Blank');
    s.d20 = () => 15;
    const pool = () => pq.uses.get('res:Hammer Bolts');
    check(pool() === 12, 'he starts with twelve bolts');
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(pool() === 9, `three stock strike hits take three bolts (per hit, not per attack): ${pool()} left`);
    s.d20 = () => 1;            // misses
    s.resolveAttackAction(pq, ms3, [tg], {});
    check(pool() === 9, 'a miss fires nothing');
    s.d20 = () => 15;
    s.resolveAttackAction(pq, pbs, [tg], {});
    check(pool() === 6, `point-blank shots draw on the same pool: ${pool()} left`);
    s.resolveAttackAction(pq, ms3, [tg], {}); s.resolveAttackAction(pq, ms3, [tg], {});
    check(pool() === 0, 'six more hits empty it');
    const before = tg.dmgTaken; s.events.length = 0;
    s.resolveAttackAction(pq, ms3, [tg], {});
    const swings = s.events.filter(e => e.kind === 'attack');
    check(pool() === 0 && swings.length === 3 && swings.every(e => /hit/.test(e.text) && !/bolt/.test(e.text)) && tg.dmgTaken > before, 'with no bolts left the swings still hit and deal their base damage, with no bolt');
    // base damage is 1d10 + 4 (5-14), so three swings are 15-42; with the bolts they would be 23 on average more than that
    check(tg.dmgTaken - before >= 15 && tg.dmgTaken - before <= 42, `…and that is 1d10 + 4 a swing (${tg.dmgTaken - before} in all)`);
  }

  // damage within 15 ft: Point-Blank Shot's extra 1d6
  {
    const dmgAt = dist => { const { s, pq, tg, g } = mkSim(21); pq.uses.set('res:Hammer Bolts', 0); tg.hp = tg.maxHp = 1e7; tg.x = pq.x + dist / 5; s.boardChanged(); s.d20 = () => 15; const one = Object.assign({}, g('Multiattack (3 Point-Blank'), { targets: 1 }); let t = 0; for (let i = 0; i < 600; i++) { const b = tg.dmgTaken; s.attackOnce(pq, one, tg, {}); t += tg.dmgTaken - b; } return t / 600; };
    const near = dmgAt(10), far = dmgAt(20);
    check(Math.abs((near - far) - 3.5) < 0.6, `a point-blank shot does ${near.toFixed(1)} at 10 ft and ${far.toFixed(1)} at 20 ft (1d6 = 3.5 more near)`);
    const { s, pq, tg, g } = mkSim(), pbs1 = Object.assign({}, g('Multiattack (3 Point-Blank'), { targets: 1 });
    const eNear = s.expected(pq, pbs1, tg); tg.x = pq.x + 4; s.boardChanged(); const eFar = s.expected(pq, pbs1, tg);
    check(eNear > eFar + 2, `the AI's own estimate counts it only up close (${eNear.toFixed(1)} vs ${eFar.toFixed(1)})`);
  }

  // v2 values a coin like any bonus option: positive with a foe in reach; a creature with no coin gets none of this
  {
    const proto = Tac.Sim.prototype, turn = proto.turn;
    const m = cp(parsedPq); m.id = 'pq'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'pq' + i; });
    const fighterTpl = { id: 'f', name: 'Fighter', hp: 60, AC: 16, saveBonus: 3, count: 1, ext: {}, actions: [{ id: 'f0', name: 'Sword', actionSlot: 0, freq: 'at will', condition: 'default', targets: 2, type: 'atk', dpr: '1d8 + 4', toHit: 6, target: 'enemy with most HP', ext: { range: 5 } }] };
    let out = null;
    proto.turn = function (who) {
      if (out === null) {
        const S = this, pq = S.units.find(o => /Pasquale/.test(o.name)), fi = S.units.find(o => o.team === 'party');
        fi.x = pq.x + 1; fi.y = pq.y; S.boardChanged();
        const dd = pq.actions.find(a => /^Double Down/.test(a.name)), ctx = S.v2Ctx(pq, 0);
        out = { v: S.v2SelfValue(pq, dd, ctx), none: S.v2CoinValue(pq, Object.assign({}, dd, { ext: { coin: { p: 0.5 } } }), ctx), pre: !!S.v2Bonus(pq, 'pre') && S.v2Bonus(pq, 'pre').a === dd };
      }
      return turn.call(this, who);
    };
    try { Tac.runDay({ players: [fighterTpl], encounters: [{ monsters: [m] }] }, { seed: 4 }); } finally { proto.turn = turn; }
    check(out && out.v > 0 && out.none === 0, `Double Down is worth ${out && out.v.toFixed(1)} points beside a foe, and a coin with no outcomes is worth ${out && out.none}`);
    check(out && out.pre === false, 'it is not taken before moving (a coin is flipped with the other bonus options)');
  }
}

section('Elia Dantes: Chain Bolts (speed halved), Push Your Luck, the burst routine, Tight Grouping');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const avg = Tac.avgDice;
  const parsedEl = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'elia.txt'), 'utf8')).monsters[0];
  const act = re => parsedEl.actions.find(a => re.test(a.name));
  check(parsedEl.AC === 16 && parsedEl.hp === 165 && String(parsedEl.cr) === '7', `Elia: AC ${parsedEl.AC}, ${parsedEl.hp} HP, CR ${parsedEl.cr}`);
  const m4 = act(/^Multiattack \(4 Carabina\)/), m31 = act(/^Multiattack \(3 Carabina, 1 Burst\)/), bk = act(/^Brass Knuckles/);
  check(m4 && m4.targets === 4 && m4.toHit === 7 && m4.dpr === '1d8 + 4' && m4.ext.range === 100 && !m4.ext.wtOnly, 'Multiattack: four carabina attacks (+7, 1d8 + 4, range 100) is the routine');
  check(m31 && m31.targets === 4 && m31.ext.wtOnly && m31.ext.seq && m31.ext.seq.length === 4 && m31.ext.seq.slice(0, 3).every(s => s.dpr === '1d8 + 4') && m31.ext.seq[3].dpr === '3d8 + 4' && m31.ext.seq.every(s => s.toHit === 7),
    '"One of them can be a burst": the routine with three carabina swings and a 3d8 + 4 burst (+7), War Table alternative');
  check(m31 && Math.abs(m31.dpr - (3 * avg('1d8 + 4') + avg('3d8 + 4')) / 4) < 0.01, 'the burst routine\'s dpr is the average swing (10.75)');
  check(!act(/^Burst$/) && !act(/^Carabina$/), 'the Burst and Carabina actions are folded into the routines');
  check(bk && bk.toHit === 5 && bk.dpr === '1d4 + 2' && bk.ext.range === 5, 'Brass Knuckles: +5, 1d4 + 2, melee');
  check(parsedEl.ext.resources && parsedEl.ext.resources['Chain Bolts'] && parsedEl.ext.resources['Chain Bolts'].uses === 12 && [m4, m31].every(a => a.ext.bolt && a.ext.bolt.resource === 'Chain Bolts' && a.ext.bolt.effect.slowHalf === true && a.ext.bolt.base === undefined),
    'Chain Bolts: a pool of 12; every carabina and burst hit takes one and halves speed (no damage rider)');
  check(parsedEl.ext.pushLuck && parsedEl.ext.pushLuck.dice === '1d4', 'Push Your Luck: ext.pushLuck 1d4');
  check(parsedEl.ext.followThrough && parsedEl.ext.followThrough.dice === '3d6' && parsedEl.ext.followThrough.type === 'piercing', 'Tight Grouping: ext.followThrough 3d6 piercing');
  const badEl = (parsedEl._notes || []).filter(n => /isn't modelled|not modelled|nothing the simulator can model/.test(n));
  check(!badEl.length, 'no "not modelled" note is left for Elia: ' + badEl.join(' | '));
  check((parsedEl._notes || []).some(n => /unlimited/.test(n)) && (parsedEl._notes || []).some(n => /doesn't say which attacks/.test(n)), 'the notes say ammunition is unlimited and that every ranged hit is assumed to fire a bolt');
  // "one of them can be a …" is general: a plain statblock with the phrase gets the swapped routine, and one without it none
  const wolf = Parser.parse('Test Archer\nMedium humanoid, any alignment\nArmor Class 14\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 14 (+2) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\nMultiattack. The archer makes two bow attacks. One of them can be a power shot.\nBow. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target. Hit: 5 (1d6 + 2) piercing damage.\nPower Shot. Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target. Hit: 9 (2d6 + 2) piercing damage.\n').monsters[0];
  check(wolf.actions.some(a => /^Multiattack \(1 Bow, 1 Power Shot\)/.test(a.name) && a.ext.seq && a.ext.seq.length === 2) && wolf.actions.some(a => /^Multiattack \(2 Bow\)/.test(a.name)), 'a statblock that says "one of them can be a power shot" gets both routines');
  const gob = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'goblin-2014.txt'), 'utf8')).monsters[0];
  check(!gob.ext.pushLuck && gob.actions.every(a => !a.ext || (!a.ext.seq && !(a.ext.bolt && a.ext.bolt.effect))), 'a goblin has none of the new keys');

  // engine: Elia and a dummy, forced dice
  const dummyTpl = () => ({ id: 'tg', name: 'Dummy', mode: 'custom', hp: 5000, AC: 1, saveBonus: 0, count: 1, ext: { size: 'Medium' }, actions: [{ id: 'tg0', name: 'Slash', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d4', toHit: 0, target: 'enemy with most HP', ext: { range: 5, damageType: 'slashing' } }] });
  const mkSim = (seed, ac) => {
    const s = new Tac.Sim({ width: 30, height: 10, seed: seed || 3, record: true });
    const m = cp(parsedEl); m.id = 'el'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'el' + i; });
    const d = dummyTpl(); if (ac) d.AC = ac;
    const el = Tac.expandTeam([m], 'foes', false)[0], tg = Tac.expandTeam([d], 'party', false)[0];
    el.x = 2; el.y = 2; tg.x = 12; tg.y = 2; s.units = [el, tg]; s.byId = { [el.uid]: el, [tg.uid]: tg };
    s._last = {}; s.turnSeq = 1; s.current = el; el.turnNo = 1; s.boardChanged();
    const g = n => el.actions.find(a => a.name.indexOf(n) === 0);
    return { s, el, tg, g };
  };
  const dice = (s, seq) => { let i = 0; s.d20 = () => seq[Math.min(i++, seq.length - 1)]; };
  const lastAttack = s => s.events.filter(e => e.kind === 'attack').pop();
  // Chain Bolts
  {
    const { s, el, tg, g } = mkSim(), main = g('Multiattack (4 Carabina)');
    check(el.uses.get('res:Chain Bolts') === 12, 'the pool starts at 12');
    dice(s, [15]); s.attackOnce(el, main, tg, {});
    check(el.uses.get('res:Chain Bolts') === 11 && s.speedOf(tg) === Math.floor(tg.speed / 2) && s.speedOf(tg) < tg.speed, `a bolt hit takes one bolt and halves the target's speed (${tg.speed} → ${s.speedOf(tg)})`);
    check(s.events.some(e => /speed is halved/.test(e.text)), 'the log says the speed is halved');
    tg.turnNo = 1; s.dropBuffs(tg, b => b.endTurn !== undefined && b.endTurn <= 0);
    check(s.speedOf(tg) < tg.speed, 'it lasts into the target\'s next turn');
    s.endTurn(tg);
    check(s.speedOf(tg) === tg.speed, 'and ends with that turn');
    // the movement maps read the same speed: a halved creature reaches fewer squares
    dice(s, [15]); s.attackOnce(el, main, tg, {}); const slowed = s.speedOf(tg);
    s.dropBuffs(tg, b => b.speedMult !== undefined);
    check(slowed * 2 === s.speedOf(tg), 'speedOf is the one speed everything reads');
    // two hits do not stack
    dice(s, [15]); s.attackOnce(el, main, tg, {}); s.attackOnce(el, main, tg, {});
    check(s.speedOf(tg) === Math.floor(tg.speed / 2), 'a second bolt does not halve it again');
    // an empty pool: the hit is still a hit, no slow
    const e2 = mkSim(4); e2.el.uses.set('res:Chain Bolts', 0); dice(e2.s, [15]); e2.s.attackOnce(e2.el, e2.g('Multiattack (4 Carabina)'), e2.tg, {});
    check(/hit/.test(lastAttack(e2.s).text) && e2.tg.hp < e2.tg.maxHp && e2.s.speedOf(e2.tg) === e2.tg.speed && e2.el.uses.get('res:Chain Bolts') === 0, 'pool empty: the base attack still hits, no slow, the pool stays at 0');
    // twelve hits empty it
    const e3 = mkSim(5); dice(e3.s, [15]); for (let i = 0; i < 14; i++) e3.s.attackOnce(e3.el, e3.g('Multiattack (4 Carabina)'), e3.tg, {});
    check(e3.el.uses.get('res:Chain Bolts') === 0, 'twelve hits use the twelve bolts, and more hits do not take it below 0');
  }
  // the burst routine
  {
    const { s, el, tg, g } = mkSim(7); el.followThrough = null; el.uses.set('res:Chain Bolts', 0);
    dice(s, [15]); s.resolveAttackAction(el, g('Multiattack (3 Carabina, 1 Burst)'), [tg], {});
    const swings = s.events.filter(e => e.kind === 'attack');
    check(swings.length === 4 && swings.every(e => e.hit), 'the 3 + 1 routine makes four swings');
    const dm = swings.map(e => e.dmg);
    check(dm.slice(0, 3).every(d => d >= 5 && d <= 12) && dm[3] >= 7 && dm[3] <= 28, `the first three roll 1d8 + 4 (${dm.slice(0, 3)}), the fourth 3d8 + 4 (${dm[3]})`);
    let top = 0; for (let k = 0; k < 40; k++) { const w = mkSim(100 + k); w.el.followThrough = null; dice(w.s, [15]); w.s.resolveAttackAction(w.el, w.g('Multiattack (3 Carabina, 1 Burst)'), [w.tg], {}); top = Math.max(top, lastAttack(w.s).dmg); }
    check(top > 12, `the burst swing goes above a carabina's top damage (${top} > 12)`);
  }
  // Tight Grouping: the extra dice on the second hit, once a turn, and counted by `expected`
  {
    const { s, el, tg, g } = mkSim(9); el.uses.set('res:Chain Bolts', 0);
    dice(s, [15]); s.resolveAttackAction(el, g('Multiattack (4 Carabina)'), [tg], {});
    check(s.events.filter(e => e.kind === 'attack' && /Follow Through/.test(e.text)).length === 1, 'Tight Grouping lands once in a four-hit turn');
    const w0 = Tac.AI_BASE.follow.weight, main = g('Multiattack (4 Carabina)');
    Tac.AI_BASE.follow.weight = 0; const e0 = s.expected(el, main, tg); Tac.AI_BASE.follow.weight = 1; el.ftHits = null; const e1 = s.expected(el, main, tg); Tac.AI_BASE.follow.weight = w0;
    check(e1 > e0 + 5 && e1 < e0 + 11, `v2's expected damage counts Tight Grouping (${e0.toFixed(1)} → ${e1.toFixed(1)})`);
  }
  // Push Your Luck
  {
    const v2 = u => { u.v2P = Tac.AI_PROFILES.balanced; };
    const hit = (hp, seq, ac, mod) => { const w = mkSim(11, ac); v2(w.el); w.el.hp = hp; if (mod) mod(w); dice(w.s, seq); const r = w.s.attackRoll(w.el, w.tg, w.g('Multiattack (4 Carabina)'), {}); return { w, r }; };
    const a = hit(100, [2, 18], 15);
    check(a.r.hit && a.w.el.hp < 100 && a.w.el.hp >= 96 && a.w.s.events.some(e => /pushes their luck/.test(e.text)), `a miss is rerolled (2 → 18) and costs 1d4 (hp ${a.w.el.hp}/100)`);
    const b = hit(100, [18], 15);
    check(b.r.hit && b.w.el.hp === 100, 'a hit is left alone');
    const c = hit(4, [2, 18], 15);
    check(!c.r.hit && c.w.el.hp === 4, 'at 4 hp (a 1d4 could drop it to 0) it never pushes');
    const d = hit(5, [2, 18], 15);
    check(d.r.hit && d.w.el.hp >= 1 && d.w.el.hp <= 4, 'at 5 hp it may push, and stays above 0');
    const e = hit(100, [2, 18], 40);
    check(!e.r.hit && e.w.el.hp === 100, 'a reroll that has almost no chance (AC 40) is not worth the hit points');
    const f = hit(100, [2, 18], 15, w => { w.el.pushLuck = null; });
    check(!f.r.hit && f.w.el.hp === 100, 'a creature without Push Your Luck never pushes its luck');
    const h = hit(100, [2, 2], 15);
    check(!h.r.hit && h.w.el.hp < 100, 'a bad reroll stays a miss and still costs the hit points (the new result stands)');
    // reproducible: the same seed pushes the same way
    const run = seed => { const w = mkSim(seed, 12); v2(w.el); let out = ''; for (let i = 0; i < 40; i++) { w.s.attackRoll(w.el, w.tg, w.g('Multiattack (4 Carabina)'), {}); out += w.el.hp + ','; w.el.hp = 100; } return out; };
    check(run(21) === run(21), 'the reroll uses the seeded dice');
    // the knowledge modes: it reads the target's AC through kAc, so blind does not see the real one
    const bl = mkSim(11, 30); v2(bl.el); bl.s.know = { party: 'blind', foes: 'blind' };
    check(typeof bl.s.kAc(bl.el, bl.tg) === 'number', 'the target\'s AC is read through kAc');
  }
}

section('Pattern library (custom mechanics: wording, not names) and Fiorenzo Minuzzi as the parser reads him');
{
  const fio = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'fiorenzo.txt'), 'utf8')).monsters[0];
  const fa = n => fio.actions.find(a => a.name === n), ft = n => (fio.ext.traits || []).filter(t => t.name === n);
  check(fio.AC === 22 && fio.hp === 78 && String(fio.cr) === '14' && fio.ext.size === 'Small', `Fiorenzo: AC ${fio.AC}, ${fio.hp} HP, CR ${fio.cr}, ${fio.ext.size}`);
  const lp = fa('La Pazienza'), as = fa('Aimed Shot');
  check(lp && lp.actionSlot === 0 && lp.toHit === 12 && lp.dpr === '4d12 + 7' && lp.ext.range === 200 && lp.ext.damageType === 'piercing' && !lp.ext.wtOnly, 'La Pazienza: +12, 4d12 + 7 piercing, 200 ft, a plain action the export keeps');
  check(as && as.actionSlot === 0 && as.toHit === 12 && as.dpr === '4d12 + 7' && as.ext.weapon === 'La Pazienza' && as.ext.wtOnly && JSON.stringify(as.ext.req) === '[{"notMoved":true}]', 'Aimed Shot: La Pazienza\'s numbers, only if he has not moved (ext.req), War Table only');
  const at = ft('Aimed Shot')[0];
  check(at && at.when === 'beforeAction' && at.optional && JSON.stringify(at.do) === JSON.stringify([{ extraAttacks: { pay: 'Patience' } }, { ignoreCover: true }, { noLongRangeDisadvantage: true }, { ignoreLoading: true }]), 'Aimed Shot\'s trait: one more swing per Patience (the AI picks), cover ignored, long range and loading recorded');
  const cs = ft('Call the Shot')[0];
  check(cs && cs.optional && cs.if[0].action === 'Aimed Shot' && JSON.stringify(cs.do[0].coin) === JSON.stringify({ p: 0.5, heads: [{ autoHit: 'first' }, { autoCrit: 'first' }, { ignoreResistance: 'first' }], tails: [{ burn: true }] }), 'Call the Shot: a coin before Aimed Shot; heads the first attack auto-hits, crits and ignores resistance; tails burns the action');
  const pa = fio.ext.resources && fio.ext.resources.Patience, pt = ft('Patience');
  check(pa && pa.uses === 5 && pa.start === 0 && pa.reset === 'fight', 'Patience: a pool of 5, 0 at the start of each fight');
  check(pt.length === 2 && JSON.stringify(pt[0].do[0].gain.perUnused) === '["move","bonus","action"]' && pt[0].when === 'turnEnd' && pt[1].when === 'onDamaged' && pt[1].do[0].lose.frac === 0.5 && pt[1].do[0].lose.round === 'up', 'Patience: +1 per unused part of the turn, half lost (rounded up) on damage');
  const se = ft("Sniper's Eye")[0];
  check(se && se.when === 'onHit' && se.once === 'turn' && se.if.some(c => c.weapon === 'La Pazienza') && se.if.some(c => c.ownTurn) && se.do[0].extraDamage.dice === '3d6' && se.do[0].extraDamage.type === 'piercing', "Sniper's Eye: +3d6 piercing on a La Pazienza hit, once on each of his turns");
  check(ft('Halfling Luck')[0] && JSON.stringify(ft('Halfling Luck')[0].if) === JSON.stringify([{ natural: 1 }, { rollIs: ['attack', 'save', 'check'] }]), 'Halfling Luck: reroll a natural 1 on attacks, saves and checks');
  check(fio.ext.legendaryResistance === 3 && fio.ext.legResName === 'Lucky Seam', 'Lucky Seam: Legendary Resistance, 3/day, under its own name');
  check(ft('Magically Tailored Suit')[0] && ft('Magically Tailored Suit')[0].if[0].vs === 'magic' && (fio._notes || []).some(n => /already counted in its Armor Class/.test(n)), 'the Suit: its AC note stays, and its advantage on saves against spells is read now');
  const st = fa('Stitch Step');
  check(st && st.actionSlot === 1 && st.ext.teleport === 30 && st.freq.uses === 3 && st.freq.reset === 'lr' && st.ext.wtOnly, 'Stitch Step: a bonus-action teleport, 30 ft, 3/day (Misty Step\'s shape)');
  const fc = fa('Fitted Cut');
  check(fc && fc.actionSlot === 4 && fc.buff.ac === 3 && fc.buff.duration === 'until next attack taken', 'Fitted Cut: +3 AC against the hit (the reaction layer\'s "ac" kind)');
  check(Tac.validateTraits(fio.ext, fio.actions).length === 0, 'everything the parser wrote validates: ' + Tac.validateTraits(fio.ext, fio.actions).join(' | '));
  const bad = (fio._notes || []).filter(n => /isn't modelled|nothing the simulator can model|movement only/.test(n));
  check(!bad.length, 'no "isn\'t modelled" note is left for his traits and actions: ' + bad.join(' | '));
  check((fio._notes || []).some(n => /Suit:.*losing it .* is not modelled/.test(n)), 'what is still not modelled says so: losing the Suit');
  check((fio._notes || []).some(n => /First Stake.*flavour/.test(n)), 'First Stake stays a flavour note (the coin cannot be taken on the War Table)');

  // each pattern, written differently and under other names
  const mini = (traits, acts, bonus) => `TEST GNOME\nSmall humanoid, neutral\n\nArmor Class 15\nHit Points 50 (10d8 + 5)\nSpeed 30 ft.\n\nSTR 10 (+0)  DEX 14 (+2)  CON 12 (+1)  INT 10 (+0)  WIS 10 (+0)  CHA 10 (+0)\n\nSenses passive Perception 10\nLanguages Common\nChallenge 3 (700 XP)\n\n${traits}\n\nACTIONS\n\nCrossbow. Ranged Weapon Attack: +5 to hit, range 80/320 ft., one target. Hit: 7 (1d8 + 3) piercing damage.\n${acts || ''}${bonus ? '\n\nBONUS ACTIONS\n\n' + bonus : ''}\n`;
  const P1 = (t, a, b) => Parser.parse(mini(t, a, b)).monsters[0];
  const g1 = P1('Lucky Little Feet. When the gnome rolls a 1 on an attack roll or saving throw, it can reroll the die and must use the new roll.');
  check(g1.ext.traits && JSON.stringify(g1.ext.traits[0].if[1].rollIs) === '["attack","save"]', 'reroll-ones: another name, attack rolls and saves only');
  const g2 = P1('Stubborn (2/Day). If the gnome fails a saving throw, it can choose to succeed instead.');
  check(g2.ext.legendaryResistance === 2 && g2.ext.legResName === 'Stubborn', 'choose-to-succeed: Legendary Resistance under the name Stubborn, 2/day');
  const g2b = P1('Stubborn. If the gnome fails a saving throw, it can choose to succeed instead.');
  check(!g2b.ext.legendaryResistance, 'choose-to-succeed with no uses per day is not read as unlimited Legendary Resistance');
  const g3 = P1('Warded Hide. The gnome has advantage on saving throws against spells.');
  check(g3.ext.traits && g3.ext.traits[0].when === 'onSave' && g3.ext.traits[0].if[0].vs === 'magic', 'save-adv-magic: "against spells" alone');
  const g4 = P1('Focus. The gnome gains 1 Ki at the start of each of its turns. It can hold up to 3 Ki. Each time it takes damage, it loses 1 Ki.');
  check(g4.ext.resources && g4.ext.resources.Ki && g4.ext.resources.Ki.uses === 3 && g4.ext.traits[0].when === 'turnStart' && g4.ext.traits[1].do[0].lose.n === 1 && Tac.validateTraits(g4.ext).length === 0, 'accrue-unused: a plain gain at the start of each turn, a cap of 3, one lost on damage');
  const g5 = P1('Brutal. Once per turn, when the gnome hits a creature with a melee attack, the target takes an extra 7 (2d6) slashing damage.');
  check(g5.ext.traits && g5.ext.traits[0].if.some(c => c.melee === true) && g5.ext.traits[0].do[0].extraDamage.dice === '2d6' && !g5.ext.traits[0].if.some(c => c.ownTurn), 'weapon-rider-once: any melee attack, once per turn (any turn)');
  const g6 = P1('', 'Steady Shot. The gnome can take this action only if it has its crossbow and has not moved this turn. It makes one ranged attack with Crossbow, and the attack ignores half and three-quarters cover.');
  const g6a = g6.actions.find(a => a.name === 'Steady Shot');
  check(g6a && g6a.ext.weapon === 'Crossbow' && g6a.ext.req && g6.ext.traits[0].do.some(e => e.ignoreCover) && !g6.ext.traits[0].optional, 'aimed-action: a precondition and a cover-ignoring shot, no resource (so nothing to decide)');
  const g7 = P1('', 'Steady Shot. The gnome makes one ranged attack with Crossbow.\nGamble. When the gnome takes the Steady Shot action, it can first flip its coin. On heads, the attack hits automatically. On tails, the action is wasted.');
  check(g7.ext.traits && g7.ext.traits.some(t => t.do[0].coin && JSON.stringify(t.do[0].coin.heads) === '[{"autoHit":"all"}]' && t.do[0].coin.tails[0].burn), 'coin-before-action: "the attack hits automatically" (every swing), tails wasted');
  const g8 = P1('', '', 'Blink (2/Day). The gnome teleports up to 15 feet to an unoccupied space it can see.');
  const g8b = P1('', '', 'Blink. The gnome teleports up to 15 feet to an unoccupied space it can see.');
  check(g8.actions.some(a => a.name === 'Blink' && a.ext.teleport === 15 && a.actionSlot === 1) && !g8b.actions.some(a => a.ext && a.ext.teleport), 'bonus-teleport: a limited bonus teleport is Misty Step\'s shape; an at-will one stays movement only, as before');
  const g9 = P1('Grim Tally. The gnome can hold up to 5 Tally.');
  const hint = (g9._notes || []).find(n => /Grim Tally/.test(n)) || '';
  check(/isn't modelled\. It looks like a resource; a stub to edit under Custom mechanics: \{/.test(hint), 'an unread trait says what kind of thing it looks like and offers a stub: ' + hint);
  const stub = JSON.parse(hint.slice(hint.indexOf('{')));
  check(Tac.validateTraits({ resources: { Tally: { uses: 5 } }, traits: [stub] }).length === 0, 'the stub validates once its pool exists');
  const g10 = P1('Odd Gait. When the gnome is bloodied, its speed doubles and it teleports up to 10 feet.');
  check(/It looks like a movement; the custom-mechanics vocabulary has no word for it yet/.test((g10._notes || []).join(' ')), 'a kind with no word yet is named without a stub');
}

section('Trait vocabulary (custom mechanics, ext.traits v1: docs/custom-mechanics.md): one check or more per word');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const V = Tac.validateTraits;
  const pools = { Patience: { uses: 5, start: 0, reset: 'fight' } };
  const shot = { id: 'sh', name: 'Rifle', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with most HP', ext: { range: 120, damageType: 'piercing' } };
  const aimed = Object.assign(cp(shot), { id: 'ai', name: 'Aimed Shot', ext: { range: 120, damageType: 'piercing', weapon: 'Rifle', req: [{ notMoved: true }], wtOnly: true } });
  // one creature, a dummy target; traits as given; forced dice where a result must be one thing
  const mk = (traits, o) => {
    o = o || {};
    const s = new Tac.Sim({ width: 30, height: 10, seed: o.seed || 7, record: true });
    const me = { id: 'me', name: 'Sniper', mode: 'custom', hp: 80, AC: 15, saveBonus: 2, count: 1, ext: Object.assign({ size: 'Small', resources: cp(pools), traits: cp(traits) }, o.ext || {}), actions: [cp(shot), cp(aimed)] };
    const tg = { id: 'tg', name: 'Dummy', mode: 'custom', hp: o.tgHp || 5000, AC: o.ac || 10, saveBonus: 0, count: 1, ext: Object.assign({ size: 'Medium' }, o.tgExt || {}), actions: [{ id: 'tg0', name: 'Slash', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } }] };
    const u = Tac.expandTeam([me], 'foes', false)[0], t = Tac.expandTeam([tg], 'party', false)[0];
    u.x = 2; u.y = 2; t.x = 10; t.y = 2; s.units = [u, t]; s.byId = { [u.uid]: u, [t.uid]: t };
    s._last = {}; s.turnSeq = 1; s.round = 1; s.current = u; u.turnNo = 1; s.boardChanged(); s.units.forEach(x => s.v2Setup(x));
    return { s, u, t, A: n => u.actions.find(a => a.name === n) };
  };
  const P = u => u.uses.get('res:Patience');
  const atkEv = s => s.events.filter(e => e.kind === 'attack');
  const gainT = { name: 'Patience', when: 'turnEnd', do: [{ gain: { res: 'Patience', perUnused: ['move', 'bonus', 'action'], cap: 5 } }] };
  const loseT = { name: 'Patience', when: 'onDamaged', do: [{ lose: { res: 'Patience', frac: 0.5, round: 'up' } }] };

  // validation: good traits pass, every kind of mistake is named
  check(V({ resources: pools, traits: [gainT, loseT] }).length === 0, 'valid traits: no messages');
  {
    // `used`: it took that action this turn (spend records the turn; "three Slam attacks if it used Hasten this turn")
    const { s, u, A } = mk([]);
    const ai = A('Aimed Shot'); ai.ext.req = [{ used: 'Rifle' }]; u.usesUsed = true; u.usedAt = {};
    const before = s.usable(u, ai); s.spend(u, A('Rifle')); const now = s.usable(u, ai); s.turnSeq = 2; const next = s.usable(u, ai);
    check(V({ traits: [{ when: 'beforeAction', if: [{ used: 'Rifle' }], do: [{ advantage: true }] }] }).length === 0 && !before && now && !next, 'used: true only in the turn it took that action');
  }
  const msg = (t, extra) => V(Object.assign({ resources: pools, traits: [t] }, extra || {})).join(' | ');
  check(/unknown trigger "onTuesday"/.test(msg({ when: 'onTuesday', do: [{ advantage: true }] })), 'an unknown trigger is refused by name');
  check(/unknown condition "sunny"/.test(msg({ when: 'onHit', if: [{ sunny: true }], do: [{ extraDamage: { dice: '1d6' } }] })), 'an unknown condition is refused by name');
  check(/unknown effect "gian" \(known: gain/.test(msg({ when: 'turnEnd', do: [{ gian: { res: 'Patience' } }] })), 'an unknown effect is refused, with the known words listed');
  check(/unknown key "then"/.test(msg({ when: 'turnEnd', then: 1, do: [{ gain: { res: 'Patience' } }] })), 'an unknown key on a trait is refused');
  check(/effect "extraDamage" must be/.test(msg({ when: 'onHit', do: [{ extraDamage: { dice: 'lots' } }] })), 'a bad value is refused with the shape it wants');
  check(/no resource "Focus"/.test(msg({ when: 'turnEnd', do: [{ gain: { res: 'Focus' } }] })), 'a word naming a pool the creature lacks is refused');
  check(/"perUnused" only works with when: turnEnd/.test(msg({ when: 'onHit', do: [{ gain: { res: 'Patience', perUnused: ['move'] } }] })), 'perUnused outside turnEnd is refused');
  check(/only works with when: onHit/.test(msg({ when: 'turnEnd', do: [{ extraDamage: { dice: '1d6' } }] })), 'an effect on the wrong trigger is refused');
  check(/"optional" only works with a word the AI decides/.test(msg({ when: 'turnEnd', optional: true, do: [{ gain: { res: 'Patience' } }] })), 'optional on a word the AI does not decide is refused');
  check(/one word/.test(msg({ when: 'turnEnd', do: [{ gain: { res: 'Patience' }, lose: { res: 'Patience', n: 1 } }] })), 'an effect with two words is refused (each effect is one word, in order)');
  check(/a coin inside a coin/.test(msg({ when: 'beforeAction', do: [{ coin: { heads: [{ coin: {} }] } }] })), 'a coin inside a coin is refused');
  check(/version 2/.test(V({ traitsV: 2, traits: [] }).join(' ')), 'a newer vocabulary version is refused');
  check(/Action "X" \(requires\): unknown condition "kneeling"/.test(V({}, [{ name: 'X', ext: { req: [{ kneeling: true }] } }]).join(' ')), 'an action precondition with an unknown word is refused');   // "standing" is a word since Phase 15
  const comp = Tac.compileTraits({ resources: pools, traits: [gainT, { when: 'turnEnd', do: [{ gian: 1 }] }] });
  check(comp && comp.turnEnd.length === 1 && comp.turnEnd[0].name === 'Patience', 'compileTraits keeps the valid trait and skips the invalid one whole');
  check(Tac.compileTraits({}) === null && Tac.compileTraits({ traits: [] }) === null, 'no traits: nothing compiled (u.traits null)');

  // resources: start, reset per fight; gain per unused part of the turn (cap); lose a fraction rounded up
  {
    const { s, u } = mk([gainT, loseT]);
    check(P(u) === 0, 'a pool with start: 0 begins the fight empty');
    s.endTurn(u);
    check(P(u) === 3, 'turnEnd gain perUnused: nothing used = 3');
    s.turnSeq = 2; u.movedThisTurn = true; s.spend(u, u.actions[0]); s.endTurn(u);
    check(P(u) === 4, 'moved and used its action: +1 (the bonus action) = 4');
    s.turnSeq = 3; u.movedThisTurn = false; s.endTurn(u);
    check(P(u) === 5, 'never above the cap of 5');
    s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 2, 'onDamaged lose half rounded up: 5 → 2');
    s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 1, '2 → 1');
    s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 0, '1 → 0 (half of 1, rounded up, is 1)');
    u.uses.set('res:Patience', 4); u.temp = 50; s.damage(s.units[1], u, 3, { attack: true });
    check(P(u) === 2, 'damage soaked by temporary hit points is still damage taken: 4 → 2');
  }
  {
    // reset: 'fight' — a party member keeps its pools all day, but this one starts each fight at `start` again
    const day = { players: [{ id: 'r', name: 'Keeper', mode: 'custom', hp: 200, AC: 30, saveBonus: 9, count: 1, ext: { resources: cp(pools), traits: [gainT] }, actions: [cp(shot)] }],
      encounters: [1, 2].map(() => ({ monsters: [{ id: 'g', name: 'Rat', mode: 'custom', hp: 3, AC: 5, saveBonus: 0, count: 1, ext: {}, actions: [{ id: 'g0', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 0, target: 'enemy with most HP', ext: { range: 5 } }] }] })) };
    const res = Tac.runDay(day, { seed: 3, record: true });
    const firstGain = r => (r.events || []).filter(e => /gains \d+ Patience/.test(e.text)).map(e => +e.text.match(/: (\d+)\//)[1])[0];
    check(res.length === 2 && firstGain(res[1]) !== undefined && firstGain(res[1]) <= 3, `reset: 'fight' — the second fight starts from 0 again (first gain there leaves ${firstGain(res[1])})`);
  }
  {
    const { s, u } = mk([gainT]);
    s.turnSeq = 5; u._steps = 0; u.stoodTurn = 5; s.endTurn(u);
    check(P(u) === 2, 'standing up from prone uses movement: +2');
    const { s: s2, u: u2 } = mk([{ when: 'turnStart', do: [{ gain: { res: 'Patience', n: 2 } }] }]);
    s2.turn(u2);
    check(P(u2) >= 2, 'turnStart gain n: 2 at the start of its turn');
  }
  // preconditions (ext.req): notMoved, has
  {
    const { s, u, A } = mk([]);
    check(s.usable(u, A('Aimed Shot')), 'Aimed Shot is usable before it moves');
    u.movedThisTurn = true;
    check(!s.usable(u, A('Aimed Shot')) && s.usable(u, A('Rifle')), 'after moving only the plain shot is usable (notMoved)');
    u.movedThisTurn = false; A('Aimed Shot').ext.req = [{ has: { res: 'Patience', min: 2 } }];
    check(!s.usable(u, A('Aimed Shot')), 'has: needs 2 Patience, holds 0');
    u.uses.set('res:Patience', 2);
    check(s.usable(u, A('Aimed Shot')), 'has: holds 2');
  }
  // extraAttacks (not optional: all of it), ignoreCover, autoHit / autoCrit / ignoreResistance on the first swing
  const aimT = { name: 'Aimed Shot', when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ extraAttacks: { pay: 'Patience' } }, { ignoreCover: true }, { noLongRangeDisadvantage: true }, { ignoreLoading: true }] };
  {
    const { s, u, t, A } = mk([aimT]);
    u.uses.set('res:Patience', 3);
    s.doAction(u, A('Aimed Shot'), { targets: [t] });
    check(atkEv(s).length === 4 && P(u) === 0, `extraAttacks: one swing and one per Patience spent (${atkEv(s).length} swings, ${P(u)} left)`);
    const n0 = atkEv(s).length; s.doAction(u, A('Rifle'), { targets: [t] });
    check(atkEv(s).length === n0 + 1, 'another action is not touched (the trait names Aimed Shot)');
    const max = mk([{ when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ extraAttacks: { pay: 'Patience', max: 1 } }] }]);
    max.u.uses.set('res:Patience', 3); max.s.doAction(max.u, max.A('Aimed Shot'), { targets: [max.t] });
    check(atkEv(max.s).length === 2 && P(max.u) === 2, 'extraAttacks max: 1');
  }
  {
    const { s, u, t, A } = mk([aimT]);
    s.coverAC = () => 5;
    const plain = s.attackRoll(u, t, A('Rifle'), {});
    s._tAct = { u, id: A('Aimed Shot').id, out: s.traitRun(u, 'beforeAction', { a: A('Aimed Shot') }) }; s._tSwingI = 0;
    const aimedR = s.attackRoll(u, t, A('Aimed Shot'), {});
    s._tAct = null;
    check(plain.ac === 15 && aimedR.ac === 10, `ignoreCover: AC ${plain.ac} with cover for the plain shot, ${aimedR.ac} for Aimed Shot`);
  }
  {
    const insane = { name: 'Insane', when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ extraAttacks: { pay: 'Patience' } }, { autoHit: 'first' }, { autoCrit: 'first' }, { ignoreResistance: 'first' }] };
    const { s, u, t, A } = mk([insane], { ac: 30, tgExt: { resist: ['piercing'] } });
    u.uses.set('res:Patience', 1); s.d20 = () => 2;
    s.doAction(u, A('Aimed Shot'), { targets: [t] });
    const ev = atkEv(s);
    check(ev.length === 2 && ev[0].hit && ev[0].crit && !ev[1].hit, `autoHit + autoCrit "first": the first swing hits as a critical hit against AC 30 on a 2, the second misses (${ev.map(e => e.text).join(' / ')})`);
    // a 2d6 crit = 4d6 (4-24); resistance would halve it, so ignoring it leaves at least 4
    check(ev[0].dmg >= 4 && t.hp === 5000 - ev[0].dmg, 'ignoreResistance: the critical hit is not halved by resistance to piercing');
    let sum = 0; for (let i = 0; i < 40; i++) { const w = mk([insane], { ac: 1, seed: 100 + i, tgExt: { resist: ['piercing'] } }); w.u.uses.set('res:Patience', 0); w.s.doAction(w.u, w.A('Aimed Shot'), { targets: [w.t] }); sum += atkEv(w.s)[0].dmg; }
    const critOnly = Object.assign(cp(insane), { do: insane.do.filter(e => !e.ignoreResistance) });
    let sum0 = 0; for (let i = 0; i < 40; i++) { const w = mk([critOnly], { ac: 1, seed: 100 + i, tgExt: { resist: ['piercing'] } }); w.u.uses.set('res:Patience', 0); w.s.doAction(w.u, w.A('Aimed Shot'), { targets: [w.t] }); sum0 += atkEv(w.s)[0].dmg; }
    check(sum / 40 > 11 && sum0 / 40 < 9, `ignoreResistance: 40 crits of 4d6 average ${(sum / 40).toFixed(1)}, the same crits without the word ${(sum0 / 40).toFixed(1)} (14 unhalved, 7 halved)`);
    const imm = mk([insane], { ac: 1, tgExt: { immune: ['piercing'] } }); imm.s.doAction(imm.u, imm.A('Aimed Shot'), { targets: [imm.t] });
    check(atkEv(imm.s)[0].dmg === 0, 'ignoreResistance does not get through immunity');
  }
  // extraDamage onHit, weapon / ownTurn / once: turn; nthHit; onMiss
  {
    const eye = { name: "Sniper's Eye", when: 'onHit', if: [{ weapon: 'Rifle' }, { ownTurn: true }], once: 'turn', do: [{ extraDamage: { dice: '3d6', type: 'piercing' } }] };
    const { s, u, t, A } = mk([eye], { ac: 1 });
    s.d20 = () => 15;
    s.attackOnce(u, A('Rifle'), t, {}); s.attackOnce(u, A('Aimed Shot'), t, {});
    const ev = atkEv(s);
    check(/Sniper's Eye/.test(ev[0].text) && !/Sniper's Eye/.test(ev[1].text), 'extraDamage once a turn: the first hit with the weapon gets it, the second not');
    s.turnSeq = 2; s.attackOnce(u, A('Aimed Shot'), t, {});
    check(/Sniper's Eye/.test(atkEv(s)[2].text), 'weapon: Aimed Shot shoots the Rifle (ext.weapon); a new turn, a new use');
    s.turnSeq = 3; s.current = t; s.attackOnce(u, A('Rifle'), t, {});
    check(!/Sniper's Eye/.test(atkEv(s)[3].text), 'ownTurn: not on another creature\'s turn');
    const nth = mk([{ name: 'Second', when: 'onHit', if: [{ nthHit: 2 }], do: [{ extraDamage: { dice: '1d4' } }] }], { ac: 1 });
    nth.s.d20 = () => 15; for (let i = 0; i < 3; i++) nth.s.attackOnce(nth.u, nth.A('Rifle'), nth.t, {});
    check(atkEv(nth.s).map(e => /Second/.test(e.text) ? 1 : 0).join('') === '010', 'nthHit 2: only the second hit on the target this turn');
    const miss = mk([{ name: 'Grit', when: 'onMiss', do: [{ gain: { res: 'Patience', n: 1 } }] }], { ac: 40 });
    miss.s.d20 = () => 5; miss.s.attackOnce(miss.u, miss.A('Rifle'), miss.t, {});
    check(P(miss.u) === 1, 'onMiss: gains on a miss');
  }
  // onSave advantage vs magic; roll reroll natural 1
  {
    const suit = { name: 'Suit', when: 'onSave', if: [{ vs: 'magic' }], do: [{ advantage: true }] };
    const { s, u } = mk([suit]);
    let sawAdv = null; const d0 = s.d20; s.d20 = function (adv, dis) { sawAdv = adv && !dis; return d0.apply(this, arguments); };
    s._saveA = { name: 'Hold Person', _spell: { level: 2 } }; s.saveRoll(u, 15, s.units[1], 'wis');
    const spell = sawAdv;
    s._saveA = { name: 'Bite', ext: {} }; s.saveRoll(u, 15, s.units[1], 'wis');
    const plain = sawAdv;
    s._saveA = { name: 'Fey Step', ext: { innateSpell: true } }; s.saveRoll(u, 15, s.units[1], 'wis');
    s._saveA = null;
    check(spell === true && plain === false && sawAdv === true, 'onSave vs magic: advantage against a spell and an innate spell, not against a bite');
    const luck = { name: 'Halfling Luck', when: 'roll', if: [{ natural: 1 }, { rollIs: ['attack', 'save', 'check'] }], do: [{ reroll: 'must' }] };
    const L = mk([luck]), N = mk([]);
    const seq = vals => { let i = 0; const R = () => 0.5; R.d = () => vals[i++ % vals.length]; return R; };
    L.s.R = seq([1, 15]); N.s.R = seq([1, 15]);
    check(L.s.d20(false, false, false, L.u, 'attack') === 15 && N.s.d20(false, false, false, N.u, 'attack') === 1, 'reroll a natural 1: 1 → 15; without the trait it stays 1');
    L.s.R = seq([1, 12, 20]);
    check(L.s.d20(true, false, false, L.u, 'save') === 20, 'with advantage each die is rerolled on its own (1 → 12, then 20)');
    const onlyAtk = mk([{ when: 'roll', if: [{ natural: 1 }, { rollIs: ['attack'] }], do: [{ reroll: 'must' }] }]);
    onlyAtk.s.R = seq([1, 15]);
    check(onlyAtk.s.d20(false, false, false, onlyAtk.u, 'save') === 1, 'rollIs: a save is not an attack roll');
  }
  // coin before an action: heads runs its list, tails burns the action (no swing, nothing paid, the action counts as used)
  {
    const callT = { name: 'Call the Shot', when: 'beforeAction', if: [{ action: 'Aimed Shot' }], do: [{ coin: { p: 0.5, heads: [{ autoHit: 'first' }, { autoCrit: 'first' }, { ignoreResistance: 'first' }], tails: [{ burn: true }] } }] };
    const rig = (s, v) => { const R = () => v; R.d = n => 1 + Math.floor(0.3 * n); s.R = R; };
    const h = mk([aimT, callT], { ac: 30 }); h.u.uses.set('res:Patience', 2); rig(h.s, 0.1);
    h.s.doAction(h.u, h.A('Aimed Shot'), { targets: [h.t] });
    const he = atkEv(h.s);
    check(he.length === 3 && he[0].crit && h.s.events.some(e => /flips the coin \(Call the Shot\): heads/.test(e.text)), `coin heads: the first of three swings is an automatic critical hit (${he.map(e => e.text).join(' / ')})`);
    const tl = mk([gainT, aimT, callT]); tl.u.uses.set('res:Patience', 2); rig(tl.s, 0.9);
    tl.s.spend(tl.u, tl.A('Aimed Shot')); tl.s.doAction(tl.u, tl.A('Aimed Shot'), { targets: [tl.t] });
    check(atkEv(tl.s).length === 0 && P(tl.u) === 2 && tl.s.events.some(e => /burnt/.test(e.text)), 'coin tails: burnt, no attack, the Patience kept');
    tl.s.endTurn(tl.u);
    check(P(tl.u) === 4, 'a burnt action counts as used: +2 at the end of the turn (movement and bonus action), not +3');
    const opt = mk([aimT, Object.assign(cp(callT), { optional: true })]); rig(opt.s, 0.9); opt.s.v2FlipBefore = () => false;    // the AI says no (its scoring is tested with Fiorenzo)
    opt.s.doAction(opt.u, opt.A('Aimed Shot'), { targets: [opt.t] });
    check(!opt.s.events.some(e => /flips the coin/.test(e.text)) && atkEv(opt.s).length === 1, 'optional coin: the AI may decline the flip (then the action goes ahead)');
    let draws = 0; const cnt = mk([aimT, callT]); const R0 = cnt.s.R; const R1 = function () { draws++; return R0(); }; R1.d = R0.d; cnt.s.R = R1;
    cnt.s.coinHeads({ p: 0.5 });
    check(draws === 1, 'the trait coin is one draw of the seeded generator (coinHeads, shared with ext.coin)');
  }
  // the runtime ignores words it does not know (a newer file in an older engine): the trait never fires
  {
    const { s, u } = mk([]);
    check(s.tCond(u, [{ moonPhase: 'full' }], {}) === false, 'an unknown condition never holds at run time');
  }
}

section('Trait vocabulary v2 (custom mechanics: phases, auras, retaliation, marks, interposing, movement, absorption, recharges, target effects, distance)');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const V = Tac.validateTraits;
  const sctx = { console }; sctx.globalThis = sctx; vm.createContext(sctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', sctx);
  const srdText = name => sctx.M.find(m => m.name === name).text;
  const hit = (id, extra) => Object.assign({ id, name: 'Claw', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5, damageType: 'slashing' } }, extra || {});
  // a holder of the traits (foes), and party creatures placed as asked: [{ at: [x, y], hp, ext, team }]
  const mk = (traits, o) => {
    o = o || {};
    const s = new Tac.Sim({ width: 30, height: 12, seed: o.seed || 11, record: true });
    const me = { id: 'me', name: 'Warden', mode: 'custom', hp: o.hp || 100, AC: 15, saveBonus: 2, count: 1, ext: Object.assign({ size: 'Medium', traits: cp(traits) }, o.ext || {}), actions: [hit('me0')].concat(cp(o.acts || [])) };
    const u = Tac.expandTeam([me], 'foes', false)[0];
    u.x = 5; u.y = 5;
    const others = (o.others || [{}]).map((d, i) => {
      const tpl = { id: 'o' + i, name: d.name || 'Hero ' + (i + 1), mode: 'custom', hp: d.hp || 60, AC: d.ac || 12, saveBonus: d.save || 0, count: 1, ext: Object.assign({ size: 'Medium' }, d.ext || {}), actions: [hit('o' + i + 'a', d.act)] };
      const x = Tac.expandTeam([tpl], d.team || 'party', d.team !== 'foes')[0];
      x.x = (d.at || [6 + i, 5])[0]; x.y = (d.at || [6 + i, 5])[1];
      return x;
    });
    s.units = [u].concat(others); s.byId = {}; s.units.forEach(x => { s.byId[x.uid] = x; });
    s._last = {}; s.turnSeq = 1; s.round = 1; s.current = u; u.turnNo = 1; s.revives = { party: 0, foes: 0 }; s.boardChanged(); s.units.forEach(x => s.v2Setup(x));
    if (s.tNearSetup) s.tNearSetup();
    return { s, u, o: others, A: n => u.actions.find(a => a.name === n), said: re => s.events.some(e => re.test(e.text || '')) };
  };
  const msg = (t, ext, acts) => V(Object.assign({ traits: [t] }, ext || {}), acts).join(' | ');

  // ---- 1. HP-threshold phases: afterDamaged, hpBelow, flag / noFlag, heal, tempHp, buff, fly, cleanse, use; once 'fight' / 'day'
  {
    const ph2 = { name: 'Second Wind', when: 'afterDamaged', if: [{ hpBelow: 50 }], once: 'fight', do: [{ flag: 'Phase 2' }, { buff: { ac: 2, resist: ['fire'] } }, { tempHp: { n: 10 } }] };
    check(V({ traits: [ph2] }).length === 0, 'phase words: a valid phase trait has no messages');
    check(/condition "hpBelow" must be a percent/.test(msg({ when: 'afterDamaged', if: [{ hpBelow: 150 }], do: [{ flag: 'x' }] })), 'hpBelow above 100 is refused');
    check(/"once" must be/.test(msg({ when: 'afterDamaged', once: 'week', do: [{ flag: 'x' }] })) && !msg({ when: 'afterDamaged', once: 'day', do: [{ flag: 'x' }] }), "once: 'day' is a word, 'week' is not");
    check(/aimed at another creature/.test(msg({ when: 'turnEnd', do: [{ heal: { n: 5, to: 'other' } }] })), 'heal to: other on a trigger with nobody else in it is refused');
    check(/effect "buff" must be/.test(msg({ when: 'turnEnd', do: [{ buff: { speed: 10 } }] })), 'a buff with a field the engine does not read is refused');
    check(/names "Scarlet Bloom", which is not one of its actions/.test(msg({ when: 'afterDamaged', do: [{ use: 'Scarlet Bloom' }] }, {}, [{ name: 'Claw' }])), 'use naming an action the creature lacks is refused (when the Forge passes the actions)');
    check(/effect "heal" must be/.test(msg({ when: 'turnEnd', do: [{ heal: { n: 5, pct: 10 } }] })), 'heal with both n and pct is refused');
    const big = { id: 'me1', name: 'Rot Bloom', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '4d6', toHit: 7, target: 'enemy with most HP', ext: { range: 5, req: [{ flag: 'Phase 2' }], wtOnly: true } };
    const { s, u, o, A } = mk([ph2], { acts: [big] });
    check(!s.usable(u, A('Rot Bloom')), 'an action that needs a flag is not usable before the phase');
    const ac0 = s.ac(u);
    s.damage(o[0], u, 30, { attack: true });
    check(!(u.tFlags && u.tFlags['Phase 2']) && s.ac(u) === ac0, 'at 70/100 HP the phase has not started');
    s.damage(o[0], u, 25, { attack: true });
    check(u.tFlags && u.tFlags['Phase 2'] && s.usable(u, A('Rot Bloom')), 'at 45/100 HP: the flag is set and the phase\'s action is usable');
    check(s.ac(u) === ac0 + 2 && u.temp === 10 && Tac.damageMultFor(null, u, 'fire') === 0.5, `buff: +2 AC and resistance to fire for the rest of the fight; tempHp 10 (AC ${s.ac(u)}, temp ${u.temp})`);
    const t1 = u.temp; s.damage(o[0], u, 5, { attack: true });
    check(u.temp === t1 - 5, "once: 'fight' — the phase does not fire again on the next hit");
    const req = mk([], { acts: [Object.assign(cp(big), { ext: { range: 5, req: [{ hpBelow: 50 }] } })] });
    check(!req.s.usable(req.u, req.A('Rot Bloom')), 'ext.req hpBelow: an action only usable when bloodied is not usable at full HP');
    req.u.hp = 40;
    check(req.s.usable(req.u, req.A('Rot Bloom')), 'ext.req hpBelow: usable at 40/100');
    const noF = mk([], { acts: [Object.assign(cp(big), { ext: { range: 5, req: [{ noFlag: 'Phase 2' }] } })] });
    noF.u.tFlags = { 'Phase 2': true };
    check(!noF.s.usable(noF.u, noF.A('Rot Bloom')), 'ext.req noFlag: an action of the first phase is gone once the flag is set');
    check(/is about another creature/.test(V({ traits: [] }, [{ name: 'X', ext: { req: [{ flag: 'a' }] } }]).join(' ')) === false, 'flag is a word an action precondition can use');
  }
  {
    // the Goddess of Rot shape: at 0 HP it does not die, regains HP, flies, and takes an action at once; the second drop kills it
    const burst = { id: 'me1', name: 'Scarlet Bloom', actionSlot: 2, freq: 'at will', condition: 'default', targets: 3, type: 'atk', dpr: '3d8', toHit: 15, useSaves: true, halfOnSave: true, target: 'enemy with most HP', ext: { range: 20, damageType: 'poison', saveAbility: 'con', area: { shape: 'emanation', size: 20 } } };
    const rot = { name: 'Goddess Form', when: 'afterDamaged', if: [{ hpBelow: 0 }], once: 'day', do: [{ heal: { n: 60 } }, { flag: 'Goddess Form' }, { fly: 60 }, { cleanse: true }, { use: 'Scarlet Bloom' }] };
    const { s, u, o, said } = mk([rot], { acts: [burst], others: [{ at: [6, 5], hp: 200 }, { at: [7, 6], hp: 200 }] });
    s.addBuff(u, o[0], { id: 'x', name: 'Hold' }, { condition: 'Restrained', duration: 'entire encounter' });
    s.damage(o[0], u, 150, { attack: true });
    check(!u.dead && u.hp === 60 && u.tFlags['Goddess Form'], `reduced to 0, it does not die: it regains 60 HP and takes its second form (hp ${u.hp}, dead ${u.dead})`);
    check(u.fly === 60 && u.speed >= 60 && !s.has(u, ['Restrained']), `fly: a flying speed of 60 ft; cleanse: the restraint is gone (fly ${u.fly})`);
    check(said(/uses Scarlet Bloom \(Goddess Form\)/) && o.some(x => x.hp < 200), 'use: it takes Scarlet Bloom at once and the heroes around it are hurt');
    s.damage(o[0], u, 150, { attack: true });
    check(u.dead, "once: 'day' — the second time it drops to 0 it dies");
    u.tOnce = null;      // what a new fight clears
    check(u.uses.get('__tday0') === 1 && !s.tOnceFree(u, u.traits.afterDamaged[0]), "once: 'day' is kept in u.uses, which a new fight does not clear");
    const plain = mk([]); plain.s.damage(plain.o[0], plain.u, 150, { attack: true });
    check(plain.u.dead, 'without the trait the same hit kills it');
  }
  // the pattern library's v2 entries, each on a two-line statblock with its own wording and name
  const mini = (traits, acts, extra) => `TEST WARDEN\nMedium construct, neutral\n\nArmor Class 15\nHit Points 90 (12d8 + 36)\nSpeed 30 ft.\n\nSTR 16 (+3)  DEX 12 (+1)  CON 16 (+3)  INT 10 (+0)  WIS 10 (+0)  CHA 10 (+0)\n\nSenses passive Perception 10\nLanguages Common\nChallenge 5 (1,800 XP)\n\n${traits}\n\nACTIONS\n\nSlam. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 10 (2d6 + 3) bludgeoning damage.\n${acts || ''}${extra || ''}\n`;
  const PW = (t, a, x) => Parser.parse(mini(t, a, x)).monsters[0];
  const trOf = (m, n) => ((m.ext && m.ext.traits) || []).find(t => t.name === n);
  {
    const w = PW('Undying Core (1/Day). If the warden is reduced to 0 hit points, it does not die. Instead, it takes on its Molten form, regains half its hit point maximum, and uses its Core Blast.', 'Core Blast. Each creature within 10 feet of the warden must make a DC 14 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much on a successful one.');
    const t = trOf(w, 'Undying Core');
    check(t && t.when === 'afterDamaged' && t.once === 'day' && JSON.stringify(t.do) === JSON.stringify([{ heal: { pct: 50 } }, { flag: 'Molten' }, { use: 'Core Blast' }]) && Tac.validateTraits(w.ext, w.actions).length === 0,
      'zero-hp-phase: "regains half its hit point maximum", its form as a flag, "uses its Core Blast"; 1/Day = once a day: ' + JSON.stringify(t));
    const w2 = PW("Second Life. If the warden is reduced to 0 hit points, it doesn't die or fall unconscious. Instead, it regains 40 hit points and gains a flying speed of 30 feet.");
    const t2 = trOf(w2, 'Second Life');
    check(t2 && t2.once === 'fight' && JSON.stringify(t2.do) === JSON.stringify([{ heal: { n: 40 } }, { flag: 'Second Life' }, { fly: 30 }]), 'zero-hp-phase: no usage = once a fight; the trait\'s name is the flag; a flying speed: ' + JSON.stringify(t2));
    const w3 = PW("Stubborn Shell. If the warden is reduced to 0 hit points, it doesn't die. Instead, it falls apart slowly.");
    check(!trOf(w3, 'Stubborn Shell'), 'zero-hp-phase: no hit points regained, no trait (the note stays)');
  }

  // ---- 2. auras: nearTurnStart, nearAttack, nearSave; within, ally, foe, canAct; damage, bonus, advantage, disadvantage
  {
    check(/needs a "within" condition/.test(msg({ when: 'nearSave', if: [{ ally: true }], do: [{ advantage: true }] })), 'an aura with no reach is refused');
    check(/condition "within" is about another creature/.test(msg({ when: 'turnEnd', if: [{ within: 10 }], do: [{ flag: 'x' }] })), 'within on a trigger with nobody else in it is refused');
    check(/effect "damage" must be/.test(msg({ when: 'nearTurnStart', if: [{ within: 5 }], do: [{ damage: { dice: '2d6', save: { ability: 'luck', dc: 12 } } }] })), 'a damage save on an ability that does not exist is refused');
    check(/only works with when/.test(msg({ when: 'turnEnd', do: [{ disadvantage: true }] })), 'disadvantage outside a roll trigger is refused');
    const auth = [
      { name: 'Aura of Authority', when: 'nearAttack', if: [{ within: 10 }, { ally: true }, { canAct: true }], do: [{ advantage: true }] },
      { name: 'Aura of Authority', when: 'nearSave', if: [{ within: 10 }, { ally: true }, { canAct: true }], do: [{ advantage: true }] },
    ];
    check(V({ traits: auth }).length === 0, 'Aura of Authority as two v2 traits validates');
    const { s, u, o } = mk(auth, { others: [{ team: 'foes', at: [7, 5], name: 'Near Ally' }, { team: 'foes', at: [20, 5], name: 'Far Ally' }, { at: [8, 5], name: 'Hero' }] });
    let adv = []; const d0 = s.d20; s.d20 = function (a, d) { adv.push(!!a && !d); return d0.apply(this, arguments); };
    s.saveRoll(o[0], 15, o[2], 'wis'); s.saveRoll(o[1], 15, o[2], 'wis'); s.saveRoll(u, 15, o[2], 'wis'); s.saveRoll(o[2], 15, u, 'wis');
    check(adv.join(',') === 'true,false,true,false', 'nearSave: the ally within 10 ft and the holder itself save with advantage; the far ally and the foe do not: ' + adv.join(','));
    adv = []; s.attackRoll(o[0], o[2], o[0].actions[0], {}); s.attackRoll(o[2], o[0], o[2].actions[0], {});
    check(adv.join(',') === 'true,false', 'nearAttack: the ally within reach attacks with advantage, the foe does not');
    s.addBuff(u, o[2], { id: 'stun', name: 'Stun' }, { condition: 'Stunned', duration: 'entire encounter' });
    adv = []; s.saveRoll(o[0], 15, o[2], 'wis');
    check(adv.join(',') === 'false', 'canAct: no aura while the holder is incapacitated');
    const plain = mk([], { others: [{ team: 'foes', at: [7, 5] }] }); adv = []; const p0 = plain.s.d20; plain.s.d20 = function (a, d) { adv.push(!!a && !d); return p0.apply(this, arguments); };
    plain.s.saveRoll(plain.o[0], 15, plain.u, 'wis');
    check(adv.join(',') === 'false' && plain.s.tNear === null, 'no aura traits: tNear is null and nothing changes');
  }
  {
    const fire = { name: 'Heat Haze', when: 'nearTurnStart', if: [{ within: 5 }, { foe: true }], do: [{ damage: { dice: '6', type: 'fire', save: { ability: 'con', dc: 10, half: true } } }] };
    const { s, u, o } = mk([fire], { others: [{ at: [6, 5], name: 'Close', hp: 100 }, { at: [12, 5], name: 'Away', hp: 100 }, { team: 'foes', at: [5, 6], name: 'Friend', hp: 100 }] });
    s.R.d = () => 1;      // every save fails
    o.forEach(x => s.tNearRun('nearTurnStart', x, {}));
    check(o[0].hp === 94 && o[1].hp === 100 && o[2].hp === 100, `nearTurnStart damage: the foe within 5 ft takes 6 fire on a failed save; the one 35 ft away and its ally take nothing (${o.map(x => x.hp).join('/')})`);
    s.R.d = () => 20;     // every save succeeds: half
    s.tNearRun('nearTurnStart', o[0], {});
    check(o[0].hp === 91, 'a successful save halves it (6 → 3): ' + o[0].hp);
    const hp0 = u.hp; s.tNearRun('nearTurnStart', u, {});
    check(u.hp === hp0, 'nearTurnStart never fires for the holder\'s own turn (that is turnStart)');
    const before = o[0].hp; s.current = o[0]; s.turnSeq = 5; s.turn(o[0]);
    check(o[0].hp < before && s.events.some(e => /Heat Haze/.test(e.text || '') && e.target === o[0].uid), 'the hook in turn(): a foe that starts its turn next to it is burnt, and the log says so');
    const bon = { name: 'Steady', when: 'nearSave', if: [{ within: 10 }, { ally: true }], do: [{ bonus: 3 }] };
    const b = mk([bon], { others: [{ team: 'foes', at: [6, 5] }] }); b.s.d20 = () => 10;
    const plainB = mk([], { others: [{ team: 'foes', at: [6, 5] }] }); plainB.s.d20 = () => 10;
    check(b.s.saveRoll(b.o[0], 30, null, 'wis').total === plainB.s.saveRoll(plainB.o[0], 30, null, 'wis').total + 3, 'nearSave bonus: +3 to an ally\'s save');
    const own = { name: 'Grit', when: 'onSave', do: [{ bonus: 2 }] }; const g = mk([own]); g.s.d20 = () => 10; const g0 = mk([]); g0.s.d20 = () => 10;
    check(g.s.saveRoll(g.u, 30, null, 'wis').total === g0.s.saveRoll(g0.u, 30, null, 'wis').total + 2, 'onSave bonus: +2 to its own save');
    const dis = { name: 'Dread', when: 'nearAttack', if: [{ within: 10 }, { foe: true }], do: [{ disadvantage: true }] };
    const dd = mk([dis], { others: [{ at: [7, 5] }] }); let seen = null; const dd0 = dd.s.d20; dd.s.d20 = function (a, d) { seen = !!d && !a; return dd0.apply(this, arguments); };
    dd.s.attackRoll(dd.o[0], dd.u, dd.o[0].actions[0], {});
    check(seen === true, 'nearAttack disadvantage: a foe within 10 ft attacks with disadvantage');
  }
  {
    const w = PW('Banner of Resolve. The warden and its allies within 15 feet of it gain a +2 bonus to saving throws.');
    const t = trOf(w, 'Banner of Resolve');
    check(t && t.when === 'nearSave' && JSON.stringify(t.if) === '[{"within":15},{"ally":true}]' && t.do[0].bonus === 2 && Tac.validateTraits(w.ext).length === 0, 'aura-rolls: "it and its allies within 15 feet … +2 bonus to saving throws": ' + JSON.stringify(t));
    const hob = Parser.parse(srdText('Hobgoblin Captain')).monsters[0];
    check(hob.ext.traits.length === 2 && hob.ext.traits.every(x => x.if.some(c => c.canAct) && x.do[0].advantage) && hob.ext.traits.map(x => x.when).join() === 'nearAttack,nearSave', 'aura-rolls reads the SRD Hobgoblin Captain\'s Aura of Authority (attack rolls and saves, not while incapacitated)');
    // a damaging aura in a statblock's words is still read by the older passive-aura reader (an Other action), so no pattern takes it: its parse stays as it was
    const w2 = PW('Searing Body. Any creature that starts its turn within 5 feet of the warden takes 7 (2d6) fire damage.');
    check(!trOf(w2, 'Searing Body') && w2.actions.some(a => a.name === 'Searing Body' && a.actionSlot === 5), 'a damaging aura stays the passive Other action it was (no v2 trait): its parse does not move');
  }

  // ---- 3. retaliation: damage to: 'other' on onDamaged; attack, melee / ranged, within; reaction; no ping-pong
  {
    const thorns = { name: 'Thorns', when: 'onDamaged', if: [{ attack: true }, { melee: true }, { within: 5 }], do: [{ damage: { dice: '5', type: 'piercing' } }] };
    check(/condition "attack" only works with when/.test(msg({ when: 'onHit', if: [{ attack: true }], do: [{ extraDamage: { dice: '1d6' } }] })), 'attack (the damage came from an attack) only on the damage triggers');
    const bow = { id: 'bow', name: 'Bow', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 80 } };
    const { s, u, o, said } = mk([thorns], { others: [{ at: [6, 5], name: 'Brawler' }, { at: [15, 5], name: 'Archer' }] });
    s.damage(o[0], u, 8, { attack: true, roll: true, a: o[0].actions[0] });
    check(o[0].hp === 55 && said(/Warden's Thorns hurts Brawler: 5 damage/), 'a melee hit from next to it: the attacker takes 5 piercing, and the log says so');
    s.damage(o[1], u, 8, { attack: true, roll: true, a: bow });
    check(o[1].hp === 60, 'a ranged hit: no thorns (melee)');
    s.damage(o[0], u, 8, { attack: true, a: o[0].actions[0] });
    check(o[0].hp === 55, 'an action\'s damage with no attack roll (a save, a dart): no thorns (attack: true is a hit with an attack roll)');
    const two = mk([thorns], { others: [{ at: [6, 5], name: 'Spiky', ext: { traits: [Object.assign(cp(thorns), { name: 'Spines' })] } }] });
    two.s.tNearSetup(); two.s.damage(two.o[0], two.u, 8, { attack: true, roll: true, a: two.o[0].actions[0] });
    check(two.o[0].hp === 55 && two.u.hp === 92, `two thorned creatures: one retaliation, not a ping-pong (${two.o[0].hp}/${two.u.hp})`);
    const reb = { name: 'Rebuke', when: 'onDamaged', reaction: true, if: [{ attack: true }], do: [{ damage: { dice: '6', type: 'fire', save: { ability: 'dex', dc: 30 } } }] };
    const r = mk([reb], { others: [{ at: [6, 5], name: 'Brawler' }] }); r.s.R.d = () => 1;
    r.s.damage(r.o[0], r.u, 8, { attack: true, roll: true, a: r.o[0].actions[0] }); r.s.damage(r.o[0], r.u, 8, { attack: true, roll: true, a: r.o[0].actions[0] });
    check(r.o[0].hp === 54 && !r.u.reaction && r.said(/uses its reaction \(Rebuke\)/), `reaction: true — it answers once (its reaction is spent), with a save (${r.o[0].hp})`);
    const self = mk([{ name: 'Backlash', when: 'onDamaged', do: [{ damage: { dice: '3' } }] }]);
    self.s.damage(self.u, self.u, 8, {});
    check(self.u.hp === 92, 'damage to: other when it hurt itself: nothing (it does not hurt itself)');
    const w = PW('Fire Form. A creature that touches the warden or hits it with a melee attack while within 5 feet of it takes 5 (1d10) fire damage.');
    const t = trOf(w, 'Fire Form');
    check(t && t.when === 'onDamaged' && JSON.stringify(t.if) === '[{"attack":true},{"melee":true},{"within":5}]' && JSON.stringify(t.do[0].damage) === '{"dice":"1d10","type":"fire"}', 'retaliate: the Fire Form wording: ' + JSON.stringify(t));
    const w2 = PW('Barbed Hide. Whenever a creature hits the warden with a melee attack, the attacker takes 4 (1d8) piercing damage.');
    check(trOf(w2, 'Barbed Hide') && !(w2._notes || []).some(n => /set off by what other creatures do/.test(n)), 'retaliate: "whenever a creature hits it with a melee attack, the attacker takes …" (it was "set off by what other creatures do; not modelled")');
  }

  // ---- 4. marks and stacks: mark, unmark (on the other creature, per holder), marked
  {
    const brand = [
      { name: 'Brand', when: 'onHit', if: [{ marked: { name: 'Brand', min: 2 } }], do: [{ extraDamage: { dice: '10', type: 'fire' } }, { unmark: 'Brand' }] },
      { name: 'Brand', when: 'onHit', do: [{ mark: { name: 'Brand', n: 1, cap: 3 } }] },
    ];
    check(V({ traits: brand }).length === 0, 'mark / unmark / marked validate');
    check(/condition "marked" is about another creature/.test(msg({ when: 'turnEnd', if: [{ marked: { name: 'x' } }], do: [{ flag: 'y' }] })), 'marked on a trigger with nobody else in it is refused');
    check(/effect "mark" must be/.test(msg({ when: 'onHit', do: [{ mark: { n: 1 } }] })), 'a mark with no name is refused');
    const { s, u, o, A, said } = mk(brand, { others: [{ at: [6, 5], hp: 500, ac: 1 }, { at: [5, 6], hp: 500, ac: 1 }] });
    s.d20 = () => 15;
    const dm = () => s.events.filter(e => e.kind === 'attack').map(e => /Brand/.test(e.text) ? 'B' : '.').join('');
    s.attackOnce(u, A('Claw'), o[0], {}); s.attackOnce(u, A('Claw'), o[0], {});
    check(o[0].tMarks[u.uid + '|Brand'] === 2 && dm() === '..', 'two hits: two Brand marks on the target, no burst yet');
    s.attackOnce(u, A('Claw'), o[0], {});
    check(dm() === '..B' && o[0].tMarks[u.uid + '|Brand'] === 1, 'the third hit: the marked target takes the burst, the marks are cleared, and this hit leaves a new one (traits run in order)');
    s.attackOnce(u, A('Claw'), o[1], {});
    check(o[1].tMarks[u.uid + '|Brand'] === 1 && o[0].tMarks[u.uid + '|Brand'] === 1 && said(/carries 1 Brand/), 'marks are per target');
    const other = mk([], { others: [{ at: [6, 5] }] });
    other.o[0].tMarks = { 'foes:someone:0|Brand': 3 };
    check(!other.s.tCond(other.u, [{ marked: { name: 'Brand' } }], { tgt: other.o[0] }), 'marks are per holder: another creature\'s Brand marks do not count');
    const cap = mk([{ name: 'Brand', when: 'onHit', do: [{ mark: { name: 'Brand', n: 2, cap: 3 } }] }], { others: [{ at: [6, 5], hp: 500, ac: 1 }] });
    cap.s.d20 = () => 15; for (let i = 0; i < 3; i++) cap.s.attackOnce(cap.u, cap.A('Claw'), cap.o[0], {});
    check(cap.o[0].tMarks[cap.u.uid + '|Brand'] === 3, 'the cap holds (2 + 2 + 2 → 3)');
    // the "isn't modelled" hints now offer stubs for marks and auras
    const hm = PW('Hunter\'s Brand. Each creature the warden has marked takes extra damage from its allies\' attacks.');
    const hmN = (hm._notes || []).join(' '), hmS = JSON.parse(hmN.slice(hmN.indexOf('{')));
    check(/It looks like a mark; a stub/.test(hmN) && Tac.validateTraits({ traits: [hmS] }).length === 0, 'an unread trait about marks gets a mark stub that validates: ' + hmN);
    const ha = PW('Grave Chill. The air within 15 feet of the warden is bitterly cold and strange.');
    const haN = (ha._notes || []).join(' '), haS = JSON.parse(haN.slice(haN.indexOf('{')));
    check(/It looks like an aura; a stub/.test(haN) && haS.if[0].within === 15 && Tac.validateTraits({ traits: [haS] }).length === 0, 'an unread aura gets a nearTurnStart stub with its reach: ' + haN);
  }

  // ---- 5. interposing: allyDamaged + redirect ('all' / 'half'), usually a reaction
  {
    const guard = { name: 'Shield Wall', when: 'allyDamaged', reaction: true, if: [{ within: 5 }, { attack: true }], do: [{ redirect: 'all' }] };
    check(V({ traits: [guard] }).length === 0 && /only works with when: allyDamaged/.test(msg({ when: 'onDamaged', do: [{ redirect: 'all' }] })), 'redirect validates on allyDamaged and only there');
    check(/needs a "within" condition/.test(msg({ when: 'allyDamaged', do: [{ redirect: 'all' }] })), 'a guard with no reach is refused');
    const { s, u, o, said } = mk([guard], { ext: { resist: ['slashing'] }, others: [{ team: 'foes', at: [6, 5], name: 'Ward', hp: 50 }, { team: 'foes', at: [12, 5], name: 'Far Ward', hp: 50 }, { at: [7, 5], name: 'Brute' }] });
    s.damage(o[2], o[0], 20, { attack: true, roll: true, a: o[2].actions[0] });
    check(o[0].hp === 50 && u.hp === 90 && !u.reaction && said(/Warden takes the hit meant for Ward/), `an ally next to it is hit: the guard takes it instead, with its own resistance to slashing (20 → 10; ward ${o[0].hp}, guard ${u.hp})`);
    s.damage(o[2], o[0], 20, { attack: true, roll: true, a: o[2].actions[0] });
    check(o[0].hp === 30, 'its reaction is spent: the next hit lands on the ward');
    u.reaction = true; s.damage(o[2], o[1], 20, { attack: true, roll: true, a: o[2].actions[0] });
    check(o[1].hp === 30 && u.reaction, 'an ally out of reach is not guarded');
    s.damage(o[2], o[0], 20, { attack: true, a: o[2].actions[0] });
    check(o[0].hp === 10 && u.reaction, 'damage with no attack roll (a Shatter, say) is not guarded by a trait that says attack: true');
    const half = mk([{ name: 'Brace', when: 'allyDamaged', if: [{ within: 10 }], do: [{ redirect: 'half' }] }], { others: [{ team: 'foes', at: [6, 5], hp: 50 }, { at: [7, 5] }] });
    half.s.damage(half.o[1], half.o[0], 21, { attack: true });
    check(half.o[0].hp === 39 && half.u.hp === 90, `redirect half: 10 to the guard, 11 to the ally (${half.u.hp}/${half.o[0].hp})`);
    const selfG = mk([guard], { others: [{ at: [6, 5] }] });
    selfG.s.damage(selfG.o[0], selfG.u, 10, { attack: true });
    check(selfG.u.hp === 90 && selfG.u.reaction, 'a guard does not guard itself');
    const w = PW('', '', '\n\nREACTIONS\n\nShield Wall. When an ally within 5 feet of the warden is hit by an attack, the warden can take the damage instead.');
    const t = trOf(w, 'Shield Wall');
    check(t && t.reaction && t.when === 'allyDamaged' && t.do[0].redirect === 'all' && !w.actions.some(a => a.name === 'Shield Wall'), 'guard: a reaction "when an ally within 5 feet is hit by an attack, it can take the damage instead": ' + JSON.stringify(t));
    const w2 = PW('Bodyguard. When a creature the warden can see within 10 feet of it is hit by an attack, the warden can use its reaction to take half of the damage instead.');
    check(trOf(w2, 'Bodyguard') && trOf(w2, 'Bodyguard').do[0].redirect === 'half' && trOf(w2, 'Bodyguard').reaction, 'guard: a trait, half of the damage, "use its reaction"');
  }

  // ---- 6. movement triggers: foeEnters (a foe steps from outside `within` to inside it), stop, moved (a charge)
  {
    const walk = (x0, x1) => { const p = []; for (let x = x0 - 1; x >= x1; x--) p.push({ x, y: 5 }); return p; };
    const hedge = { name: 'Hedge', when: 'foeEnters', if: [{ within: 10 }], do: [{ damage: { dice: '4', type: 'piercing' } }] };
    check(V({ traits: [hedge] }).length === 0 && /needs a "within" condition/.test(msg({ when: 'foeEnters', do: [{ stop: true }] })), 'foeEnters validates with a reach and is refused without one');
    check(/only works with when: foeEnters/.test(msg({ when: 'onHit', do: [{ stop: true }] })), 'stop works only on foeEnters');
    const { s, u, o, said } = mk([hedge], { others: [{ at: [12, 5], name: 'Runner', hp: 50 }, { team: 'foes', at: [12, 7], name: 'Friend', hp: 50 }] });
    s.current = o[0]; s.moveAlongSteps(o[0], walk(12, 6), []);
    check(o[0].hp === 46 && o[0].x === 6 && said(/Hedge hurts Runner/), `a foe walking in: 4 piercing once as it comes within 10 ft, and it walks on (hp ${o[0].hp}, at x ${o[0].x})`);
    const mv = s.events.filter(e => e.kind === 'move' && e.uid === o[0].uid).map(e => e.path.length);
    check(mv.join(',') === '5,1', 'the log has the walk up to the trigger, then the rest: ' + mv.join(','));
    s.moveAlongSteps(o[0], [{ x: 6, y: 6 }], []);
    check(o[0].hp === 46, 'moving about inside the reach does not set it off again');
    s.moveAlongSteps(o[1], [{ x: 11, y: 7 }, { x: 10, y: 7 }, { x: 9, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 7 }], []);
    check(o[1].hp === 50, 'an ally walking in: nothing');
    const wall = mk([{ name: 'Glare', when: 'foeEnters', if: [{ within: 10 }], do: [{ stop: true }] }], { others: [{ at: [12, 5], name: 'Runner' }] });
    wall.s.current = wall.o[0]; wall.o[0].turnNo = 1; wall.s.moveAlongSteps(wall.o[0], walk(12, 3), []);
    check(wall.o[0].x === 7 && wall.s.speedOf(wall.o[0]) === 0, `stop: it stops where it came within 10 ft (x ${wall.o[0].x}) with speed 0`);
    wall.s.endTurn(wall.o[0]);
    check(wall.s.speedOf(wall.o[0]) > 0, 'its speed is back after its turn ends');
    const sv = mk([{ name: 'Glare', when: 'foeEnters', if: [{ within: 10 }], do: [{ stop: { save: { ability: 'str', dc: 10 } } }] }], { others: [{ at: [12, 5], name: 'Runner' }] });
    sv.s.R.d = () => 20; sv.s.current = sv.o[0]; sv.s.moveAlongSteps(sv.o[0], walk(12, 6), []);
    check(sv.o[0].x === 6 && sv.said(/pushes on past/), 'stop with a save: a success walks on');
    const ch = mk([{ name: 'Charge', when: 'onHit', if: [{ moved: 20 }], once: 'turn', do: [{ extraDamage: { dice: '2d6' } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    ch.s.d20 = () => 15; ch.u._walked = 3; ch.s.attackOnce(ch.u, ch.A('Claw'), ch.o[0], {});
    ch.u._walked = 4; ch.s.attackOnce(ch.u, ch.A('Claw'), ch.o[0], {});
    check(ch.s.events.filter(e => e.kind === 'attack').map(e => /Charge/.test(e.text) ? 'C' : '.').join('') === '.C', 'moved 20: no charge after 15 ft, a charge after 20 ft');
    const w = PW('Thorn Hedge. When a hostile creature moves into a space within 10 feet of the warden for the first time on a turn, it takes 5 (2d4) piercing damage.');
    const t = trOf(w, 'Thorn Hedge');
    check(t && t.when === 'foeEnters' && t.once === 'turn' && t.do[0].damage.dice === '2d4', 'enters-reach: damage, once a turn: ' + JSON.stringify(t));
    const w2 = PW('Binding Glare. Whenever a creature enters a space within 15 feet of the warden, the creature must succeed on a DC 13 Strength saving throw or its speed becomes 0 until the end of the turn.');
    const t2 = trOf(w2, 'Binding Glare');
    check(t2 && JSON.stringify(t2.do) === '[{"stop":{"save":{"ability":"str","dc":13}}}]', 'enters-reach: a save or its speed becomes 0: ' + JSON.stringify(t2));
  }

  // ---- 7. absorption: beforeDamaged (before resistances), dmgType, absorb, reduce
  {
    const fa = { name: 'Fire Absorption', when: 'beforeDamaged', if: [{ dmgType: ['fire'] }], do: [{ absorb: true }] };
    check(V({ traits: [fa] }).length === 0 && /only works with when: beforeDamaged/.test(msg({ when: 'onDamaged', do: [{ absorb: true }] })), 'absorb validates on beforeDamaged and only there');
    check(/condition "dmgType" only works with when/.test(msg({ when: 'onHit', if: [{ dmgType: ['fire'] }], do: [{ extraDamage: { dice: '1d6' } }] })), 'dmgType only on the damage triggers');
    const { s, u, o, said } = mk([fa], { others: [{ at: [6, 5] }] });
    u.hp = 50; s.damage(o[0], u, 12, { type: 'fire' });
    check(u.hp === 62 && said(/absorbs 12 fire damage \(Fire Absorption\)/), 'fire damage heals it instead: 50 → 62');
    s.damage(o[0], u, 12, { type: 'cold' });
    check(u.hp === 50, 'cold damage hurts as usual');
    s.damage(o[0], u, 10, { a: { ext: { damageType: 'slashing + fire' } } });
    check(u.hp === 50, 'a mixed hit: the fire half heals (5), the slashing half hurts (5): ' + u.hp);
    s.damage(o[0], u, 10, { a: { ext: { damageType: 'fire / cold' } } });
    check(u.hp === 40, 'a chosen type "fire / cold": the attacker picks cold, nothing is absorbed: ' + u.hp);
    const imm = mk([fa], { ext: { immune: ['fire'] }, others: [{ at: [6, 5] }] }); imm.u.hp = 50; imm.s.damage(imm.o[0], imm.u, 12, { type: 'fire' });
    check(imm.u.hp === 62, 'absorption comes before immunity (it still heals)');
    const red = mk([{ name: 'Stone Skin', when: 'beforeDamaged', if: [{ attack: true }, { dmgType: ['slashing', 'piercing', 'bludgeoning'] }], do: [{ reduce: 3 }] }], { ext: { resist: ['slashing'] }, others: [{ at: [6, 5] }] });
    red.s.damage(red.o[0], red.u, 11, { attack: true, roll: true, type: 'slashing' });
    check(red.u.hp === 96, 'reduce before resistance: (11 − 3) / 2 = 4 taken: ' + red.u.hp);
    red.s.damage(red.o[0], red.u, 11, { type: 'slashing' });
    check(red.u.hp === 91, 'not from an attack: no reduction (attack: true), only the resistance: ' + red.u.hp);
    const w = PW('Fire Absorption. Whenever the warden is subjected to fire damage, it takes no damage and instead regains a number of hit points equal to the fire damage dealt.');
    check(JSON.stringify(trOf(w, 'Fire Absorption')) === JSON.stringify(fa), 'absorb: the golem wording: ' + JSON.stringify(trOf(w, 'Fire Absorption')));
    const w2 = PW('Storm Battery. If the warden would take lightning or thunder damage, it instead regains hit points equal to the damage.');
    check(JSON.stringify(trOf(w2, 'Storm Battery').if) === '[{"dmgType":["lightning","thunder"]}]', 'absorb: two types, "would take … instead regains"');
  }

  // ---- 8. conditional recharges: recharge (by name or 'all'), crit
  {
    const breath = { id: 'me1', name: 'Ember Breath', actionSlot: 0, freq: { reset: 'recharge', cooldownRounds: 3 }, condition: 'is available', targets: 3, type: 'atk', dpr: '6d6', toHit: 14, useSaves: true, halfOnSave: true, target: 'enemy with most HP', ext: { range: 15, damageType: 'fire', saveAbility: 'dex', area: { shape: 'cone', size: 15 } } };
    const stomp = { id: 'me2', name: 'Stomp', actionSlot: 1, freq: { reset: 'lr', uses: 2 }, condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } };
    const roar = { id: 'me3', name: 'Roar', actionSlot: 1, freq: '1/fight', condition: 'default', targets: 1, type: 'atk', dpr: '1d6', toHit: 5, target: 'enemy with most HP', ext: { range: 5 } };
    const wrath = { name: 'Wrath', when: 'afterDamaged', if: [{ hpBelow: 50 }], once: 'fight', do: [{ recharge: 'Ember Breath' }] };
    check(V({ traits: [wrath] }, [breath]).length === 0 && /names "Frost Breath", which is not one of its actions/.test(msg({ when: 'afterDamaged', do: [{ recharge: 'Frost Breath' }] }, {}, [breath])), 'recharge names one of its actions (or "all")');
    check(/condition "crit" only works with when: onHit/.test(msg({ when: 'onMiss', if: [{ crit: true }], do: [{ recharge: 'all' }] })), 'crit only on onHit');
    const { s, u, o, A, said } = mk([wrath], { acts: [breath, stomp, roar], others: [{ at: [6, 5] }] });
    u.recharge.set(A('Ember Breath').id, false);
    s.damage(o[0], u, 30, {});
    check(!s.usable(u, A('Ember Breath')), 'at 70/100: the breath is still spent');
    s.damage(o[0], u, 25, {});
    check(s.usable(u, A('Ember Breath')) && said(/Ember Breath recharges \(Wrath\)/), 'first bloodied: the breath recharges');
    const all = mk([{ name: 'Second Wind', when: 'turnStart', do: [{ recharge: 'all' }] }], { acts: [breath, stomp, roar], others: [{ at: [6, 5] }] });
    all.u.recharge.set(all.A('Ember Breath').id, false); all.u.uses.set(all.A('Stomp').id, 0); all.u.fightUses.set(all.A('Roar').id, 1);
    all.s.traitRun(all.u, 'turnStart', {});
    check(all.s.usable(all.u, all.A('Ember Breath')) && all.u.uses.get(all.A('Stomp').id) === 1 && all.s.usable(all.u, all.A('Roar')), 'recharge all: the recharge, one use of the 2/day action back (not both), the 1/fight one back');
    all.u.uses.set(all.A('Stomp').id, 2); all.s.traitRun(all.u, 'turnStart', {});
    check(all.u.uses.get(all.A('Stomp').id) === 2, 'never above its count');
    const fury = mk([{ name: 'Fury', when: 'onHit', if: [{ crit: true }], do: [{ recharge: 'Ember Breath' }] }], { acts: [breath], others: [{ at: [6, 5], ac: 1 }] });
    fury.u.recharge.set(fury.A('Ember Breath').id, false);
    fury.s.d20 = () => 15; fury.s.attackOnce(fury.u, fury.A('Claw'), fury.o[0], {});
    const after15 = fury.s.usable(fury.u, fury.A('Ember Breath'));
    fury.s.d20 = () => 20; fury.s.attackOnce(fury.u, fury.A('Claw'), fury.o[0], {});
    check(!after15 && fury.s.usable(fury.u, fury.A('Ember Breath')), 'crit: a plain hit does nothing, a critical hit recharges the breath');
    const w = PW('Wrath Unbound. When the warden is first bloodied, its Ember Breath recharges.', 'Ember Breath (Recharge 5-6). The warden exhales fire in a 15-foot cone. Each creature in that area must make a DC 14 Dexterity saving throw, taking 21 (6d6) fire damage on a failed save, or half as much damage on a successful one.');
    const t = trOf(w, 'Wrath Unbound');
    check(t && t.when === 'afterDamaged' && t.once === 'fight' && t.do[0].recharge === 'Ember Breath' && Tac.validateTraits(w.ext, w.actions).length === 0, 'recharge-on: "when first bloodied, its Ember Breath recharges" (it used to be read as flavour text): ' + JSON.stringify(t));
    const w2 = PW("Battle Fury. Whenever the warden scores a critical hit, the warden's Ember Breath recharges.");
    check(trOf(w2, 'Battle Fury') && trOf(w2, 'Battle Fury').if[0].crit && (w2._notes || []).some(n => /no action called Ember Breath/.test(n)), 'recharge-on: a critical hit; an action it does not have is named in a note');
  }

  // ---- 9. target effects: condition (lasts round / next / save / fight; Prone through the engine's fall), push; each with an optional save
  {
    check(/effect "condition" must be/.test(msg({ when: 'onHit', do: [{ condition: { name: 'Sleepy' } }] })), 'a condition the engine does not read is refused');
    check(/effect "condition" must be/.test(msg({ when: 'onHit', do: [{ condition: { name: 'Stunned', lasts: 'save' } }] })), 'lasts: save without a save is refused');
    check(V({ traits: [{ when: 'onHit', do: [{ condition: { name: 'stunned', save: { ability: 'con', dc: 14 }, lasts: 'save' } }, { push: { ft: 10 } }] }] }).length === 0, 'a lower-case condition name and a push validate');
    const slam = { name: 'Quake', when: 'onHit', do: [{ condition: { name: 'Prone' } }, { push: { ft: 10 } }] };
    const { s, u, o, A, said } = mk([slam], { others: [{ at: [6, 5], ac: 1 }] });
    s.d20 = () => 15; s.attackOnce(u, A('Claw'), o[0], {});
    check(s.has(o[0], ['Prone']) && o[0].x === 8 && said(/knocked prone \(Warden's Quake\)/), `a hit knocks it prone and pushes it 10 ft (x ${o[0].x})`);
    const stun = mk([{ name: 'Daze', when: 'onHit', do: [{ condition: { name: 'Stunned', save: { ability: 'con', dc: 12 } } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    const rolls = [15, 1]; stun.s.d20 = () => rolls.shift() || 10; stun.s.attackOnce(stun.u, stun.A('Claw'), stun.o[0], {});
    const b = stun.o[0].buffs.find(x => x.data.condition === 'Stunned');
    check(b && b.expiry === 'repeat the save each round' && b.dc === 12 && b.saveAbility === 'con', 'a failed save: stunned, save ends (it repeats the save at the end of its turns)');
    stun.s.d20 = () => 20; stun.s.endTurn(stun.o[0]);
    check(!stun.s.has(stun.o[0], ['Stunned']), 'a successful repeat save ends it');
    const saved = mk([{ name: 'Daze', when: 'onHit', do: [{ condition: { name: 'Stunned', save: { ability: 'con', dc: 12 } } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    saved.s.d20 = () => 15; saved.s.attackOnce(saved.u, saved.A('Claw'), saved.o[0], {});
    check(!saved.s.has(saved.o[0], ['Stunned']) && saved.said(/resists Warden's Daze/), 'a successful first save: no condition');
    const nx = mk([{ name: 'Snare', when: 'onHit', do: [{ condition: { name: 'Restrained' } }] }], { others: [{ at: [6, 5], ac: 1 }] });
    nx.o[0].turnNo = 3; nx.s.d20 = () => 15; nx.s.attackOnce(nx.u, nx.A('Claw'), nx.o[0], {});
    nx.o[0].turnNo = 4; nx.s.endTurn(nx.o[0]);
    check(!nx.s.has(nx.o[0], ['Restrained']), 'lasts next (the default without a save): gone at the end of its next turn');
    const im = mk([{ name: 'Fear', when: 'onHit', do: [{ condition: { name: 'Frightened', lasts: 'fight' } }] }], { others: [{ at: [6, 5], ac: 1, ext: { condImmune: ['frightened'] } }] });
    im.s.d20 = () => 15; im.s.attackOnce(im.u, im.A('Claw'), im.o[0], {});
    check(!im.s.has(im.o[0], ['Frightened']), 'a creature immune to the condition is not affected');
    const glue = mk([{ name: 'Glue', when: 'foeEnters', if: [{ within: 10 }], do: [{ condition: { name: 'Restrained', lasts: 'round' } }] }], { others: [{ at: [12, 5] }] });
    glue.s.current = glue.o[0]; glue.s.moveAlongSteps(glue.o[0], [{ x: 11, y: 5 }, { x: 10, y: 5 }, { x: 9, y: 5 }, { x: 8, y: 5 }, { x: 7, y: 5 }, { x: 6, y: 5 }], []);
    check(glue.s.has(glue.o[0], ['Restrained']) && glue.o[0].x === 7, `words combine: a foe stepping within 10 ft is restrained and its walk stops (x ${glue.o[0].x})`);
  }

  // ---- 10. distance: allyWithin, noAllyWithin, foeWithin, noFoeWithin (light has no word: the War Table has no light model)
  {
    const { s, u, o } = mk([], { others: [{ team: 'foes', at: [8, 5], name: 'Pal' }, { at: [5, 9], name: 'Foe' }] });
    const C = c => s.tCond(u, [c], {});
    check(C({ allyWithin: 15 }) && !C({ allyWithin: 10 }) && C({ noAllyWithin: 10 }) && !C({ noAllyWithin: 15 }), 'allyWithin / noAllyWithin: an ally 15 ft away');
    check(C({ foeWithin: 20 }) && !C({ foeWithin: 15 }) && C({ noFoeWithin: 15 }), 'foeWithin / noFoeWithin: a foe 20 ft away');
    o[0].hp = 0;
    check(C({ noAllyWithin: 30 }), 'an ally at 0 hit points does not count');
    const solo = mk([], { others: [{ at: [20, 5] }] });
    check(!solo.s.tCond(solo.u, [{ allyWithin: 0 }], {}) && solo.s.tCond(solo.u, [{ noAllyWithin: 100 }], {}), 'it never counts as its own ally');
    const lone = [{ name: 'Lone Hunter', when: 'beforeAction', if: [{ noAllyWithin: 30 }], do: [{ advantage: true }] }];
    const L = mk(lone, { others: [{ at: [6, 5] }, { team: 'foes', at: [20, 5], name: 'Far Pal' }] });
    let adv = null; const d0 = L.s.d20; L.s.d20 = function (a, d) { adv = !!a && !d; return d0.apply(this, arguments); };
    L.s.doAction(L.u, L.A('Claw'), { targets: [L.o[0]] });
    const alone = adv;
    L.o[1].x = 8; L.s.boardChanged(); L.s.doAction(L.u, L.A('Claw'), { targets: [L.o[0]] });
    check(alone === true && adv === false, 'noAllyWithin on beforeAction: advantage while its nearest ally is 70 ft away, none once one stands 15 ft away');
    const w = PW('Lone Hunter. While no ally is within 30 feet of the warden, the warden has advantage on attack rolls and saving throws.');
    check(w.ext.traits && w.ext.traits.length === 2 && w.ext.traits.every(t => t.if[0].noAllyWithin === 30 && t.do[0].advantage) && w.ext.traits.map(t => t.when).join() === 'beforeAction,onSave', 'alone-advantage: attack rolls and saves while no ally is within 30 ft');
  }
}

section('The Ashen Warden on the War Table: the v2 words through its statblock (and a pasted Cinder Brand), in AI-played fights');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS; globalThis.M = SRD_MONSTERS;', ctx);
  const ready = (m, id, n) => { m = cp(m); m.id = id; m.mode = 'custom'; m.count = n || 1; m.actions.forEach((a, i) => { a.id = id + i; }); return m; };
  const W0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'ashen-warden.txt'), 'utf8')).monsters[0];
  const tr = n => W0.ext.traits.filter(t => t.name === n);
  check(W0.ext.traits.length === 8 && ['afterDamaged', 'beforeDamaged', 'onDamaged', 'nearSave', 'foeEnters', 'beforeAction', 'allyDamaged'].every(w => W0.ext.traits.some(t => t.when === w)),
    'the Ashen Warden parses into eight v2 traits: ' + W0.ext.traits.map(t => t.name + ':' + t.when).join(', '));
  const cb = W0.actions.find(a => a.name === 'Core Blast');
  check(cb && JSON.stringify(cb.ext.req) === '[{"flag":"Molten"}]' && cb.ext.wtOnly && JSON.stringify(tr('Undying Core')[0].do) === '[{"heal":{"pct":50}},{"flag":"Molten"},{"fly":30},{"use":"Core Blast"}]',
    'Undying Core: half its HP back, the Molten flag, a flying speed, Core Blast at once; "Core Blast (Molten Form Only)" waits for the flag (ext.req)');
  check(tr('Shield the Forge')[0].reaction && tr('Lone Furnace')[0].if[0].noAllyWithin === 30 && tr('Grasping Cinders')[0].once === 'turn' && Tac.validateTraits(W0.ext, W0.actions).length === 0, 'its reaction guard, Lone Furnace and Grasping Cinders read; everything validates');
  check(!(W0._notes || []).some(n => /isn't modelled|nothing the simulator can model/.test(n)), 'no "isn\'t modelled" note is left: ' + (W0._notes || []).filter(n => /isn't modelled/.test(n)).join(' | '));
  // marks and a target effect have no statblock wording: pasted into Custom mechanics, as a user would
  const brand = [
    { name: 'Cinder Brand', when: 'onHit', if: [{ marked: { name: 'Cinder', min: 2 } }], do: [{ condition: { name: 'Prone', save: { ability: 'str', dc: 16 } } }, { unmark: 'Cinder' }] },
    { name: 'Cinder Brand', when: 'onHit', do: [{ mark: { name: 'Cinder', cap: 2 } }] },
  ];
  const warden = hp => { const w = ready(W0, 'warden'); w.ext.traits = w.ext.traits.concat(cp(brand)); if (hp) w.hp = hp; return w; };
  check(Tac.validateTraits(warden().ext, W0.actions).length === 0, 'with the pasted Cinder Brand it still validates');
  const gob = ready(Parser.parse(ctx.M.find(m => m.name === 'Goblin Warrior').text).monsters[0], 'gob', 2);
  const seen = {}, see = (k, n) => { seen[k] = (seen[k] || 0) + n; };
  let wallSteps = 0, throughWalls = 0, deadActs = 0, incapActs = 0, badHide = 0, events = 0, phaseFirst = 0, early = 0, second = 0;
  // odd seeds: the party plays blind, so it only learns of Fire Absorption by feeding it once (open: it knows and never does; vocab.absorb)
  let fedOpen = 0;
  for (const layout of [null, walled]) for (let i = 0; i < 6; i++) for (const hp of [0, 60]) {
    const res = Tac.runDay({ players: cp(ctx.PP), encounters: [{ monsters: [warden(hp), cp(gob)] }] }, { seed: 900 + i * 7919, record: true, layouts: layout ? { 0: layout } : undefined, know: i % 2 ? { party: 'blind' } : undefined });
    const acc = { wallSteps, throughWalls, deadActs, incapActs, badHide, events };
    for (const r of res) scanRules(r, layout, acc);
    ({ wallSteps, throughWalls, deadActs, incapActs, badHide, events } = acc);
    const T = res[0].events.map(e => e.text || ''), k = T.findIndex(t => /\(Undying Core\)/.test(t));
    see('absorbs', T.filter(t => /Ashen Warden absorbs \d+ fire damage/.test(t)).length);
    if (!(i % 2)) fedOpen += T.filter(t => /Ashen Warden absorbs \d+ fire damage/.test(t)).length;
    see('Fire Form', T.filter(t => /Fire Form hurts/.test(t)).length);
    see('Cinders', T.filter(t => /stopped in its tracks \(Ashen Warden's Grasping Cinders\)|pushes on past Ashen Warden's Grasping Cinders/.test(t)).length);
    see('Wrath', T.filter(t => /Ember Breath recharges \(Wrath Unbound\)/.test(t)).length);
    see('Undying Core', k >= 0 ? 1 : 0);
    see('marks', T.filter(t => /carries \d+ Cinder/.test(t)).length);
    see('alone adv', T.filter(t => /^Ashen Warden → [^:]*: Multiattack[^,]*\(adv/.test(t)).length);
    if (k >= 0 && /uses Core Blast \(Undying Core\)/.test(T.slice(k).join('\n'))) phaseFirst++;
    early += T.filter((t, j) => /unleashes Core Blast/.test(t) && (k < 0 || j < k)).length;
    if (hp && k >= 0 && T.slice(k).some(t => /Ashen Warden is slain/.test(t))) second++;
  }
  check(wallSteps === 0 && throughWalls === 0 && deadActs === 0 && badHide === 0, `the rule checks hold in 24 fights (walls ${wallSteps}, through walls ${throughWalls}, dead acting ${deadActs}, hides ${badHide}; ${events} events)`);
  check(['absorbs', 'Fire Form', 'Cinders', 'Wrath', 'Undying Core', 'marks', 'alone adv'].every(k => seen[k] > 0), 'every mechanic shows in the logs: ' + JSON.stringify(seen));
  check(phaseFirst === seen['Undying Core'] && early === 0, `each time Undying Core fires it uses Core Blast at once (${phaseFirst}/${seen['Undying Core']}), and Core Blast is never used before the Molten form (${early})`);
  check(second > 0, `at 60 HP the party drops it twice: the second time it dies (${second} fights)`);
  check(fedOpen === 0, `the party, which knows of Fire Absorption in open mode, never feeds it fire (${fedOpen} absorbed hits in the 12 open fights)`);
}

section('Fiorenzo Minuzzi on the War Table: his mechanics through the vocabulary, and v2\'s choices (AI_BASE.trait)');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const fio = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'fiorenzo.txt'), 'utf8')).monsters[0];
  const foe = (hp, ac, ext) => ({ id: 'tg', name: 'Target', mode: 'custom', hp, AC: ac, saveBonus: 2, count: 1, ext: Object.assign({ size: 'Medium' }, ext || {}), actions: [{ id: 'tg0', name: 'Cantrip', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d10', toHit: 7, target: 'enemy with most HP', ext: { range: 120 } }] });
  const mk = (o) => {
    o = o || {};
    const s = new Tac.Sim({ width: 40, height: 12, seed: o.seed || 9, record: true });
    const m = cp(fio); m.id = 'fio'; m.mode = 'custom'; m.count = 1; m.actions.forEach((a, i) => { a.id = 'fio' + i; });
    const ts = (o.foes || [foe(o.hp || 5000, o.ac || 15, o.tgExt)]).map((f, i) => Object.assign(cp(f), { id: 'tg' + i, name: 'Target ' + (i + 1) }));
    const u = Tac.expandTeam([m], 'foes', false)[0], tt = Tac.expandTeam(ts, 'party', false);
    u.x = 2; u.y = 5; tt.forEach((t, i) => { t.x = 25; t.y = 2 + i * 3; });
    s.units = [u].concat(tt); s.byId = {}; s.units.forEach(x => { s.byId[x.uid] = x; });
    s._last = {}; s.turnSeq = 1; s.round = 1; s.current = u; u.turnNo = 1; s.encountersLeft = 0; s.boardChanged(); s.units.forEach(x => s.v2Setup(x));
    return { s, u, t: tt[0], ts: tt, A: n => u.actions.find(a => a.name === n) };
  };
  const P = u => u.uses.get('res:Patience');
  const swings = s => s.events.filter(e => e.kind === 'attack' && /^Fiorenzo/.test(e.text)).length;
  {
    const { s, u } = mk();
    check(P(u) === 0 && u.traits && u.traits.turnEnd && u.traits.onDamaged && u.legResMax === 3 && u.legResName === 'Lucky Seam', 'he starts the fight with 0 Patience; Lucky Seam is 3 uses of Legendary Resistance');
    check(Tac.tierOf(Object.assign(cp(fio), { mode: 'custom' })) === 'boss', 'Lucky Seam makes him a boss-tier creature, as Legendary Resistance does for anyone');
    s.endTurn(u); check(P(u) === 3, 'a turn spent doing nothing: +3');
    s.turnSeq = 2; s.spend(u, u.actions.find(a => a.name === 'La Pazienza')); s.endTurn(u); check(P(u) === 5, 'shooting without moving: +2, capped at 5');
    s.damage(s.units[1], u, 4, { attack: true }); check(P(u) === 2, 'any damage: half lost, rounded up (5 → 2)');
  }
  {
    // damage during his own turn (an opportunity attack on the way) halves it before the end-of-turn gain
    const { s, u, t } = mk(); u.uses.set('res:Patience', 4); s.turnSeq = 3;
    s.damage(t, u, 3, { attack: true }); s.spend(u, u.actions.find(a => a.name === 'La Pazienza')); u.movedThisTurn = true; s.endTurn(u);
    check(P(u) === 3, 'hurt on his own turn: 4 → 2, then +1 at its end (moved and shot) = 3');
  }
  {
    const { s, u, A } = mk();
    check(s.usable(u, A('Aimed Shot')), 'Aimed Shot before moving'); u.movedThisTurn = true;
    check(!s.usable(u, A('Aimed Shot')) && s.usable(u, A('La Pazienza')), 'after walking: La Pazienza only');
    u.movedThisTurn = false; s.spend(u, A('Stitch Step'));
    check(s.usable(u, A('Aimed Shot')), 'a teleport is not a move: Aimed Shot after Stitch Step');
    s.spend(u, A('Stitch Step')); s.spend(u, A('Stitch Step'));
    check(!s.usable(u, A('Stitch Step')), 'Stitch Step: 3 a day');
  }
  {
    // a big target: every Patience goes into swings (one swing + one per point)
    const { s, u, t, A } = mk({ hp: 5000 }); u.uses.set('res:Patience', 4); s.R = Tac.makeRng(5);
    Tac.Sim.prototype.v2FlipBefore.call(s, u, A('Aimed Shot'), [t], null, {});
    const keep = s.v2FlipBefore; s.v2FlipBefore = () => false;
    s.doAction(u, A('Aimed Shot'), { targets: [t] }); s.v2FlipBefore = keep;
    check(swings(s) === 5 && P(u) === 0, `against a target with 5000 HP he spends all 4 Patience: ${swings(s)} swings, ${P(u)} left`);
    const se = s.events.filter(e => /Sniper's Eye/.test(e.text)).length;
    check(se <= 1, `Sniper's Eye on one hit of the five at most (${se})`);
  }
  {
    // the last foe, nearly dead: a point held is worth nothing once the fight ends, so every swing that makes the kill surer is bought
    const last = mk({ hp: 12, ac: 10 }); last.u.uses.set('res:Patience', 4);
    const kl = last.s.v2ExtraAttacks(last.u, last.A('Aimed Shot'), [last.t], 4, { first: {}, all: {} });
    check(kl === 4 && last.s.v2PointValue(last.u, 'Patience', last.s.v2Ctx(last.u, 0)) === 0, `the fight is nearly over: he spends all 4 (bought ${kl})`);
    // the same nearly dead target with a long fight still ahead (a 5000-HP foe far from it): the extra swings would be wasted on it, so he keeps them
    const { s, u, t, A } = mk({ foes: [foe(12, 10), foe(5000, 15)] }); u.uses.set('res:Patience', 4);
    const k = s.v2ExtraAttacks(u, A('Aimed Shot'), [t], 4, { first: {}, all: {} });
    check(k <= 1 && s.v2PointValue(u, 'Patience', s.v2Ctx(u, 0)) > 0, `a 12-HP target with the fight going on: he buys ${k} extra swings of 4 and keeps the rest`);
    // the stay-still term: a turn that leaves its movement unused earns a point more than one that walks; nothing past the cap
    const acc = s.v2Accrual(u, s.v2Ctx(u, 0));
    u.uses.set('res:Patience', 0);
    const still = acc.gain(['move', 'bonus'], 0), walk = acc.gain(['bonus'], 0);
    u.uses.set('res:Patience', 5);
    check(still > walk && walk > 0 && acc.gain(['move', 'bonus'], 0) === 0, `accrual: standing still ${still.toFixed(1)} > walking ${walk.toFixed(1)} > 0; at the cap 0`);
    const plainU = Tac.expandTeam([foe(30, 12)], 'foes', false)[0]; s.units.push(plainU); s.byId[plainU.uid] = plainU; s.v2Setup(plainU);
    check(plainU.traits === null && s.v2Accrual(plainU, s.v2Ctx(plainU, 0)) === null, 'a creature without traits: no accrual term (neutral)');
  }
  {
    // the coin: against a big, armoured, resistant target the insane shot is worth the risk; against one a plain shot drops, it is not
    const big = mk({ hp: 400, ac: 24, tgExt: { resist: ['piercing'] } }), small = mk({ hp: 20, ac: 12 });
    const fb = big.s.v2FlipBefore(big.u, big.A('Aimed Shot'), [big.t], null, {}), fs2 = small.s.v2FlipBefore(small.u, small.A('Aimed Shot'), [small.t], null, {});
    check(fb === true && fs2 === false, `Call the Shot: flips against AC 24 with resistance (${fb}), not against a 20-HP target a plain hit drops (${fs2})`);
    const tails = mk({ hp: 400 }); tails.u.uses.set('res:Patience', 3);
    const R = () => 0.9; R.d = n => 1 + Math.floor(0.5 * n); tails.s.R = R; tails.s.v2FlipBefore = () => true;
    tails.s.spend(tails.u, tails.A('Aimed Shot')); tails.s.doAction(tails.u, tails.A('Aimed Shot'), { targets: [tails.t] });
    check(swings(tails.s) === 0 && P(tails.u) === 3, 'tails: the action is burnt and all 3 Patience are kept');
    const heads = mk({ hp: 400, ac: 40, tgExt: { resist: ['piercing'] } });
    const Rh = () => 0.1; Rh.d = n => 1 + Math.floor(0.1 * n); heads.s.R = Rh; heads.s.v2FlipBefore = () => true;
    heads.s.doAction(heads.u, heads.A('Aimed Shot'), { targets: [heads.t] });
    const he = heads.s.events.filter(e => e.kind === 'attack' && /^Fiorenzo/.test(e.text))[0];
    check(he && he.crit && he.hit && he.dmg >= 4 * 2 + 7 + 3 * 2, `heads: an automatic critical hit against AC 40, resistance ignored (${he && he.text})`);
  }
  {
    // the Suit: advantage on saves against spells only
    const { s, u, t } = mk();
    let adv = []; const d0 = s.d20; s.d20 = function (a, d) { adv.push(!!a && !d); return d0.apply(this, arguments); };
    s._saveA = { name: 'Hold Person', _spell: { level: 2 } }; s.saveRoll(u, 30, t, 'wis');
    s._saveA = { name: 'Breath', ext: {} }; s.saveRoll(u, 30, t, 'dex');
    s._saveA = null;
    check(adv[0] === true && adv[1] === false, 'the Suit: advantage on a save against a spell, not against a breath');
    // Lucky Seam: three dangerous failed saves become successes, the fourth does not
    const L = mk(); L.s.d20 = () => 2; let saved = 0;
    L.u.v2P = Object.assign({}, L.u.v2P, { boss: Object.assign({}, L.u.v2P.boss, { legRes: 'rule' }) });    // the rule itself (the boss tier weighs each use: the boss-tier tests cover that)
    for (let i = 0; i < 4; i++) { L.s._saveStakes = 1; const r = L.s.saveRoll(L.u, 25, L.t, 'wis'); L.s._saveStakes = 0; if (r.success) saved++; }
    check(saved === 3 && L.s.events.filter(e => /uses Lucky Seam \(Legendary Resistance, \d left\)/.test(e.text)).length === 3, `Lucky Seam: ${saved} of 4 failed saves turned into successes`);
  }
  {
    // Fitted Cut through the reaction layer: a hit by 3 or less becomes a miss; one reaction a round
    const { s, u, t } = mk();
    const big = { id: 'big', name: 'Big shot', actionSlot: 0, type: 'atk', dpr: '6d10', toHit: 10, targets: 1, _range: 120, ext: { range: 120, damageType: 'force' } };
    s.current = t; s.d20 = () => 13;
    const r1 = s.attackRoll(t, u, big, {}), r2 = s.attackRoll(t, u, big, {});
    check(!r1.hit && !u.reaction && r2.hit && s.events.some(e => /uses Fitted Cut/.test(e.text)), 'Fitted Cut: 23 against AC 22 becomes a miss; the next hit lands (one reaction a round)');
  }
  {
    // v2 in a fight: he shoots, spends Patience on Aimed Shot when he has it, and the log says what happened
    const day = { players: [Object.assign(foe(400, 14), { id: 'p1', name: 'Knight' }), Object.assign(foe(400, 14), { id: 'p2', name: 'Squire' })], encounters: [{ monsters: [Object.assign(cp(fio), { id: 'fio', mode: 'custom', count: 1, hp: 300, actions: cp(fio.actions).map((a, i) => Object.assign(a, { id: 'fio' + i })) })] }] };
    let aimed = 0, gained = 0, flips = 0;
    for (let i = 0; i < 6; i++) { const r = Tac.runDay(cp(day), { seed: 40 + i, record: true })[0]; aimed += r.events.filter(e => /spends \d+ Patience/.test(e.text)).length; gained += r.events.filter(e => /gains \d+ Patience/.test(e.text)).length; flips += r.events.filter(e => /flips the coin \(Call the Shot\)/.test(e.text)).length; }
    check(gained > 0 && aimed > 0, `six fights against two slow 400-HP targets: he builds Patience (${gained} gains) and spends it on Aimed Shot (${aimed} times), flips ${flips} coins`);
  }
}

section('Common monster traits (docs/custom-mechanics.md I): read from their wording, played by the engine');
{
  const cp = x => JSON.parse(JSON.stringify(x));
  const dctx = { console }; dctx.globalThis = dctx; vm.createContext(dctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8'), dctx);
  const srdText = n => vm.runInContext('SRD_MONSTERS', dctx).find(m => m.name === n).text;
  const blk = (trait, hp) => Parser.parse(`Test Beast\nMedium Beast, Unaligned\nAC 12 Initiative +1 (11)\nHP ${hp || 20} (4d8 + 4)\nSpeed 30 ft.\nSTR 13 DEX 12 CON 12 INT 3 WIS 10 CHA 5\nCR 1 (XP 200; PB +2)\n\nTraits\n${trait}\n\nActions\nBite. Melee Attack Roll: +3, reach 5 ft. Hit: 5 (1d8 + 1) Piercing damage.\n`).monsters[0];
  const trait = (h, when) => (h.ext.traits || []).filter(t => t.when === when);
  const valid = h => Tac.validateTraits ? Tac.validateTraits(h.ext, h.actions).length === 0 : true;
  // Martial Advantage
  const ma = blk("Martial Advantage. Once per turn, the hobgoblin can deal an extra 7 (2d6) damage to a creature it hits with a weapon attack if that creature is within 5 feet of an ally of the hobgoblin that isn't incapacitated.");
  check(trait(ma, 'onHit').length === 1 && JSON.stringify(trait(ma, 'onHit')[0].if) === '[{"targetNearAlly":5}]' && trait(ma, 'onHit')[0].once === 'turn' && trait(ma, 'onHit')[0].do[0].extraDamage.dice === '2d6', 'Martial Advantage: +2d6 once a turn when the target is within 5 ft of a standing ally');
  // monster Sneak Attack
  const sn = blk("Sneak Attack. Once per turn, the thug deals an extra 14 (4d6) damage when it hits a target with a weapon attack and has advantage on the attack roll, or when the target is within 5 feet of an ally of the thug that isn't incapacitated and the thug doesn't have disadvantage on the attack roll.");
  check(trait(sn, 'onHit').length === 1 && JSON.stringify(trait(sn, 'onHit')[0].if) === '[{"sneak":true}]' && trait(sn, 'onHit')[0].do[0].extraDamage.dice === '4d6', 'monster Sneak Attack: +4d6 once a turn with Advantage or near an ally');
  // Blood Frenzy
  const bf = blk("Blood Frenzy. The shark has advantage on melee attack rolls against any creature that doesn't have all its hit points.");
  check(trait(bf, 'beforeAction').length === 1 && JSON.stringify(trait(bf, 'beforeAction')[0].if) === '[{"melee":true},{"targetHurt":true}]', 'Blood Frenzy: advantage on melee attacks against a creature missing hit points');
  // Wounded Fury (10 hit points or fewer of 20 = 50 percent)
  const wf = blk("Wounded Fury. While it has 10 hit points or fewer, the brute has advantage on attack rolls. In addition, it deals an extra 7 (2d6) damage to any target it hits with a melee attack.", 20);
  check(trait(wf, 'beforeAction').length === 1 && trait(wf, 'beforeAction')[0].if[0].hpBelow === 50 && trait(wf, 'onHit').length === 1 && trait(wf, 'onHit')[0].do[0].extraDamage.dice === '2d6', 'Wounded Fury: advantage and +2d6 melee at 10 of 20 hit points');
  // Dive Attack
  const dv = blk("Dive Attack. If the griffon is flying and dives at least 30 feet straight toward a target and then hits it with a melee weapon attack, the attack deals an extra 9 (2d8) damage to the target.");
  check(trait(dv, 'onHit').length === 1 && trait(dv, 'onHit')[0].if.some(c => c.charge === 30) && trait(dv, 'onHit')[0].do[0].extraDamage.dice === '2d8', 'Dive Attack: +2d8 after 30 ft toward the target');
  check([ma, sn, bf, wf, dv].every(valid), 'every trait the new patterns write passes validateTraits');
  // an aura that names its creature with "the": "At the start of each of the balor's turns, each creature within 5 feet of the balor takes …"
  const bal = Parser.parse("Balor\nHuge Fiend, Chaotic Evil\nAC 19 Initiative +14 (24)\nHP 262 (21d12 + 126)\nSpeed 40 ft., Fly 80 ft.\nSTR 26 DEX 15 CON 22 INT 20 WIS 16 CHA 22\nCR 19 (XP 22,000; PB +6)\n\nTraits\nFire Aura. At the start of each of the balor's turns, each creature within 5 feet of the balor takes 10 (3d6) Fire damage.\n\nActions\nLongsword. Melee Attack Roll: +14, reach 10 ft. Hit: 21 (3d8 + 8) Slashing damage.\n").monsters[0];
  check(bal.actions.some(a => a.name === 'Fire Aura' && a.actionSlot === 5), 'an aura written "each of the balor\'s turns" is read');
  // Undead Fortitude on the SRD Zombie, Relentless from wording
  const zb = Parser.parse(srdText('Zombie')).monsters[0];
  check(zb.ext.undeadFortitude && zb.ext.undeadFortitude.radiant && zb.ext.undeadFortitude.crit, 'the SRD Zombie reads Undead Fortitude (not Radiant, not a critical hit)');
  const rl = blk("Relentless (Recharges after a Short or Long Rest). If the boar takes 7 damage or less that would reduce it to 0 hit points, it is reduced to 1 hit point instead.");
  check(rl.ext.relentless && rl.ext.relentless.max === 7, 'Relentless: damage of 7 or less');
  // the engine: Undead Fortitude and Relentless at 0 HP
  const foe = (m, extra) => { const c = cp(m); c.id = 'x'; c.mode = 'custom'; c.count = 1; c.actions.forEach((a, i) => { a.id = 'x' + i; }); Object.assign(c.ext, extra || {}); return Tac.expandTeam([c], 'foes', false)[0]; };
  const hit = (seed, mk, raw, info) => { const S = new Tac.Sim({ seed }); S.ev = () => {}; const me = foe(zb), t = mk(); S.units = [me, t]; t.hp = Math.min(t.hp, raw); S.damage(me, t, raw, info || { attack: true }); return t.hp; };
  let up = 0, upCrit = 0, upRad = 0;
  for (let s = 1; s <= 200; s++) { up += hit(s, () => foe(zb), 5) === 1 ? 1 : 0; upCrit += hit(s, () => foe(zb), 5, { attack: true, crit: true }) === 1 ? 1 : 0; upRad += hit(s, () => foe(zb), 5, { type: 'radiant' }) === 1 ? 1 : 0; }
  check(up > 100 && up < 200 && upCrit === 0 && upRad === 0, `Undead Fortitude: a Con save (DC 10 for 5 damage) keeps it up ${up} of 200 times; never on a critical hit (${upCrit}) or Radiant damage (${upRad})`);
  {
    const S = new Tac.Sim({ seed: 3 }); S.ev = () => {}; const me = foe(zb), t = foe(rl); S.units = [me, t];
    t.hp = 5; S.damage(me, t, 5, { attack: true });
    const first = t.hp; t.hp = 5; S.damage(me, t, 5, { attack: true });
    const u2 = foe(rl), S2 = new Tac.Sim({ seed: 3 }); S2.ev = () => {}; S2.units = [me, u2]; u2.hp = 9; S2.damage(me, u2, 9, { attack: true });
    check(first === 1 && t.hp === 0 && u2.hp === 0, `Relentless: 5 damage leaves it at ${first} HP once; the second time (${t.hp}) and a blow over the limit (${u2.hp}) drop it`);
  }
  // the conditions: a standing ally near the target, a hurt target, Sneak Attack's Advantage / near-ally rule
  {
    const S = new Tac.Sim({ seed: 1 }); S.ev = () => {};
    const a = foe(ma), b = foe(ma), t = foe(zb); t.team = 'party';
    [a, b, t].forEach(u => { u.onBoard = true; u.hp = u.maxHp; });
    a.x = 0; a.y = 0; b.x = 1; b.y = 0; t.x = 2; t.y = 0;
    const far = foe(zb); far.team = 'party'; far.x = 10; far.y = 10; far.onBoard = true;
    S.units = [a, b, t, far];
    check(S.tCond(a, [{ targetNearAlly: 5 }], { tgt: t }) && !S.tCond(a, [{ targetNearAlly: 5 }], { tgt: far }),'targetNearAlly: true next to a standing ally, false with nobody there');
    b.hp = 0;
    check(!S.tCond(a, [{ targetNearAlly: 5 }], { tgt: t }), 'targetNearAlly: a downed ally does not count');
    b.hp = b.maxHp;
    check(S.tCond(a, [{ sneak: true }], { tgt: t, dis: false }) && !S.tCond(a, [{ sneak: true }], { tgt: t, dis: true }) && S.tCond(a, [{ sneak: true }], { tgt: t, adv: true, dis: true }), 'sneak: near an ally without Disadvantage, or with Advantage');
    check(!S.tCond(a, [{ targetHurt: true }], { tgt: t }) && (t.hp = t.maxHp - 1, S.tCond(a, [{ targetHurt: true }], { tgt: t })), 'targetHurt: only once the target has lost hit points');
  }
}
/* rules pass 2 (docs/ai-v2.md "Rules accuracy pass 2"): its sections share these builders */
section('Redirect Attack, hydra heads, troll limbs (docs/custom-mechanics.md J): read from their wording, played by the engine');
{
  const { R2 } = require('./lib-builders.js');
  // Redirect Attack: the SRD Goblin Boss (2024) and the 2014 wording
  const gb = R2.srd('Goblin Boss');
  const ra = gb.ext.redirectAttack;
  check(ra && ra.within === 5 && JSON.stringify(ra.sizes) === '["Small","Medium"]' && ra.kind === '' && ra.sees === true && !gb._notes.some(n => /Redirect Attack" has nothing/.test(n)),
    'the SRD Goblin Boss reads Redirect Attack: a Small or Medium ally within 5 ft, a foe it can see');
  const g14 = Parser.parse("Goblin Boss\nSmall humanoid (goblinoid), neutral evil\nArmor Class 17 (chain shirt, shield)\nHit Points 21 (6d6)\nSpeed 30 ft.\nSTR 10 (+0) DEX 14 (+2) CON 10 (+0) INT 10 (+0) WIS 8 (-1) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\nScimitar. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage.\nReactions\nRedirect Attack. When a creature the goblin can see targets it with an attack, the goblin chooses another goblin within 5 feet of it. The two goblins swap places, and the chosen goblin becomes the target instead.\n").monsters[0];
  check(g14.ext.redirectAttack && g14.ext.redirectAttack.kind === 'goblin' && g14.ext.redirectAttack.sizes.length === 0, 'the 2014 wording: another goblin within 5 ft');
  // the engine: a boss at 3 HP next to a bugbear (Medium, 33 HP), the cleric's mace swinging at it; the AI redirects, the bugbear takes the roll in the boss's square
  {
    const B = R2.board([[R2.pc('Cleric'), 5, 6]], [[R2.srd('Goblin Boss'), 5, 5], [R2.srd('Bugbear Warrior'), 6, 5]]);
    const f = B.p[0], boss = B.f[0], gob = B.f[1];
    boss.hp = 3;
    const sw = f.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
    B.s.attackOnce(f, Object.assign({}, sw, { targets: 1 }), boss, {});
    check(!boss.reaction && boss.x === 6 && boss.y === 5 && gob.x === 5 && gob.y === 5 && boss.hp === 3 && B.s.events.some(e => /Redirect Attack/.test(e.text || '')),
      `a boss at 3 HP swaps with the bugbear beside it, which takes the swing (boss at ${boss.x},${boss.y} with ${boss.hp} HP, bugbear at ${gob.x},${gob.y})`);
    // the reaction is spent: the next swing is its own
    const hp0 = gob.hp; boss.hp = 3;
    B.s.attackOnce(f, Object.assign({}, sw, { targets: 1 }), boss, {});
    check(boss.x === 6 && gob.x === 5 && gob.hp <= hp0, 'with its reaction spent the next swing stays on the boss');
  }
  {
    // at full HP the hit on itself is worth less than the hit on the goblin (AC 15, 10 HP: the swing would drop it): it keeps its reaction
    const B = R2.board([[R2.pc('Fighter'), 5, 6]], [[R2.srd('Goblin Boss'), 5, 5], [R2.srd('Goblin Warrior'), 6, 5]]);
    const f = B.p[0], boss = B.f[0];
    const sw = f.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
    B.s.attackOnce(f, Object.assign({}, sw, { targets: 1 }), boss, {});
    check(boss.reaction && boss.x === 5, 'at full HP the boss keeps its reaction');
    // no ally of the sizes named within 5 ft: nothing to swap with
    const B2 = R2.board([[R2.pc('Fighter'), 5, 6]], [[R2.srd('Goblin Boss'), 5, 5], [R2.srd('Goblin Warrior'), 8, 5]]);
    B2.f[0].hp = 3;
    B2.s.attackOnce(B2.p[0], Object.assign({}, sw, { targets: 1 }), B2.f[0], {});
    check(B2.f[0].reaction && B2.f[0].x === 5, 'no ally within 5 ft: no Redirect');
  }
  // Multiple Heads, Reactive Heads: the SRD Hydra
  const hy = R2.srd('Hydra'), H = hy.ext.heads, bite = hy.actions.find(a => /^Multiattack/.test(a.name));
  check(H && H.n === 5 && H.dmg === 25 && H.grow === 2 && JSON.stringify(H.stopBy) === '["fire"]' && H.heal === 20 && H.healPer === 'grow' && H.oa === true && bite && bite.ext.perHead && bite.targets === 5,
    'the SRD Hydra reads five heads, 25 damage a turn kills one, two grow back unless Fire, 20 HP, extra opportunity attacks, a bite per head');
  const hy14 = Parser.parse("Hydra\nHuge monstrosity, unaligned\nArmor Class 15 (natural armor)\nHit Points 172 (15d12 + 75)\nSpeed 30 ft., swim 30 ft.\nSTR 20 (+5) DEX 12 (+1) CON 20 (+5) INT 2 (-4) WIS 10 (+0) CHA 7 (-2)\nChallenge 8 (3,900 XP)\nMultiple Heads. The hydra has five heads. While it has more than one head, the hydra has advantage on saving throws against being blinded, charmed, deafened, frightened, stunned, and knocked unconscious. Whenever the hydra takes 25 or more damage in a single turn, one of its heads dies. If all its heads die, the hydra dies. At the end of its turn, it grows two heads for each of its heads that died since its last turn, unless it has taken fire damage since its last turn. The hydra regains 10 hit points for each head regrown in this way.\nActions\nMultiattack. The hydra makes as many bite attacks as it has heads.\nBite. Melee Weapon Attack: +8 to hit, reach 10 ft., one target. Hit: 10 (1d10 + 5) piercing damage.\n").monsters[0];
  check(hy14.ext.heads && hy14.ext.heads.n === 5 && hy14.ext.heads.heal === 10 && hy14.ext.heads.healPer === 'head' && !hy14.ext.heads.oa, 'the 2014 wording: 10 HP for each head regrown, no extra reactions');
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 9], [R2.pc('Rogue'), 6, 9]], [[R2.srd('Hydra'), 5, 5]]);
    const s = B.s, h = B.f[0], f = B.p[0];
    s.damage(f, h, 20, { attack: true }); const a1 = h.headsN;
    s.damage(f, h, 10, { attack: true }); const a2 = h.headsN;
    s.damage(f, h, 30, { attack: true }); const a3 = h.headsN;          // the same turn: one head a turn
    s.turnSeq++; s.damage(f, h, 25, { attack: true }); const a4 = h.headsN;
    check(a1 === 5 && a2 === 4 && a3 === 4 && a4 === 3, `25 damage in one turn kills a head, once a turn (heads ${a1}, ${a2}, ${a3}, ${a4})`);
    const hp0 = h.hp; s.endTurn(h);
    check(h.headsN === 7 && h.hp === Math.min(h.maxHp, hp0 + 20), `at the end of its turn the two lost heads grow back as four, +20 HP (${h.headsN} heads, ${h.hp - hp0} HP)`);
    s.turnSeq++; s.damage(f, h, 30, { attack: true, type: 'fire' }); s.endTurn(h);
    check(h.headsN === 6, `fire since its last turn: no regrowth (${h.headsN} heads)`);
    // the routine swings once a head
    let swings = 0; const was = s.attackOnce; s.attackOnce = function () { swings++; }; s.resolveAttackAction(h, h.actions.find(a => a.ext && a.ext.perHead), [f], {}); s.attackOnce = was;
    check(swings === 6, `the Multiattack makes one bite per head (${swings})`);
    // Reactive Heads: heads − 1 extra reactions for opportunity attacks
    h.reaction = true; h.oaHeads = 5;
    let n = 0; while (s.oaReady(h) && n < 20) { s.oaSpend(h); n++; }
    check(n === 6 && !h.reaction, `six heads: six opportunity attacks before its reaction is gone (${n})`);
    // the last head
    h.headsN = 1; s.turnSeq++; s.damage(f, h, 25, { attack: true });
    check(h.dead, 'the last head dies: the hydra dies');
  }
  // Regeneration that holds at 0 HP, Loathsome Limbs: the SRD Troll and Troll Limb
  const tr = R2.srd('Troll'), rg = tr.actions.find(a => a.name === 'Regeneration');
  check(rg && rg.ext.regen.hold === true && !tr._notes.some(n => /is not modelled/.test(n)) && R2.srd('Troll Limb').actions.find(a => a.name === 'Regeneration').ext.regen.hold === true,
    'the SRD Troll and Troll Limb read "dies only if it starts its turn with 0 Hit Points and doesn\'t regenerate"');
  const pasted = Parser.parse(R2.text('Troll') + '\n\n' + R2.text('Troll Limb')).monsters[0];
  check(tr.ext.sever && tr.ext.sever.n === 4 && tr.ext.sever.slash === 15 && tr.ext.sever.into === 'Troll Limb' && !tr.ext.sever.creature && tr._notes.some(n => /no "Troll Limb" statblock/.test(n)) &&
    pasted.ext.sever.creature && pasted.ext.sever.creature.hp === 14 && pasted.ext.sever.creature.name === 'Troll Limb',
    'Loathsome Limbs: 4 a day, 15 Slashing; the Troll Limb statblock from the same paste (alone and with no Library: no limb, and a note)');
  {
    const lctx = { console }; lctx.globalThis = lctx; vm.createContext(lctx);
    for (const f of ['data/srd-monsters.js', 'js/spell-data.js', ...require('../tools/parser-files.js').PARSER_FILES]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), lctx, { filename: f });
    const lt = lctx.StatblockParser.parse(R2.text('Troll')).monsters[0];
    check(lt.ext.sever.creature && lt.ext.sever.creature.hp === 14 && !lt.ext.sever.creature.ext.sever, 'with the Library loaded (as on the page) the Troll Limb is found there');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 9], [R2.pc('Wizard'), 9, 9]], [[R2.srd('Troll'), 5, 5], [R2.srd('Ogre'), 12, 5]]);
    const s = B.s, t = B.f[0], f = B.p[0], w = B.p[1];
    s.damage(f, t, t.hp, { attack: true, type: 'slashing' });
    check(t.regenDown && !t.dead && !s.alive(t) && t.onBoard && s.has(t, ['Prone']), 'dropped to 0 HP by a sword, the troll falls Prone and is not dead (nor standing)');
    // the AI: Fire Bolt on it is worth its kill value, a dagger nothing; a blind party that has not seen it regenerate does not look at it
    const ctx = s.v2Ctx(w, 30), fb = w.actions.find(a => a.name === 'Fire Bolt'), dg = w.actions.find(a => a.type === 'atk' && !/fire|acid/i.test((a.ext && a.ext.damageType) || ''));
    check(ctx.pool.indexOf(t) >= 0 && fb && s.v2Value(w, fb, t, ctx).val > 5 && (!dg || s.v2Value(w, dg, t, ctx).val === 0), `open: the downed troll is in the pool; Fire Bolt on it is worth ${fb && s.v2Value(w, fb, t, ctx).val.toFixed(1)}, a weapon nothing`);
    s.know = { party: 'blind', foes: 'open' }; w._v2c = null;
    check(s.v2Ctx(w, 30).pool.indexOf(t) < 0, 'blind, before it has been seen not to regenerate: not a target');
    s.know = null; w._v2c = null; s.revives = { party: 0, foes: 0 };
    s.regenTick(t, 'start');
    check(!t.regenDown && t.hp === 15 && s.alive(t), `at the start of its turn it regenerates and is back up (${t.hp} HP)`);
    // the AI: a party that knows it gets back up (it has seen it fall) prices a sword on it lower (w.regenHurt, w.regenUp); Fire Bolt keeps its full value
    {
      f._v2c = null; w._v2c = null;
      const sw = f.actions.find(a => a.type === 'atk'), W = f.v2P.w, Ww = w.v2P.w, keep = [W.regenUp, W.regenHurt, Ww.regenUp, Ww.regenHurt];
      const vs = () => s.v2Value(f, sw, t, s.v2Ctx(f, 30)).val, vf = () => s.v2Value(w, fb, t, s.v2Ctx(w, 30)).val;
      const on = vs(), fOn = vf();
      W.regenUp = W.regenHurt = Ww.regenUp = Ww.regenHurt = 0; f._v2c = null; w._v2c = null;
      const off = vs(), fOff = vf();
      [W.regenUp, W.regenHurt, Ww.regenUp, Ww.regenHurt] = keep; f._v2c = null; w._v2c = null;
      check(s.kRegenHold(f, t) && on < off * 0.6 && Math.abs(fOn - fOff) < 1e-9, `a sword on the standing troll: ${on.toFixed(1)} (without the hold terms ${off.toFixed(1)}); Fire Bolt ${fOn.toFixed(1)} either way`);
      const B3 = R2.board([[R2.pc('Fighter'), 5, 9]], [[R2.srd('Troll'), 5, 5]]);
      B3.s.know = { party: 'blind', foes: 'open' };
      check(!B3.s.kRegenHold(B3.p[0], B3.f[0]) && s.kRegenHold(B3.f[0], B3.f[0]), 'blind, before it has been seen to fall: the party does not know it holds');
    }
    s.damage(f, t, 15, { attack: true, type: 'slashing' });
    s.damage(w, t, 3, { attack: true, type: 'fire' });
    check(t.dead, 'fire on the downed troll: it cannot regenerate, it dies');
  }
  {
    const B = R2.board([[R2.pc('Fighter'), 5, 9]], [[R2.srd('Troll'), 5, 5], [R2.srd('Ogre'), 12, 5]]);
    const s = B.s, t = B.f[0], f = B.p[0];
    s.damage(f, t, 10, { attack: true, type: 'fire' }); s.damage(f, t, t.hp, { attack: true, type: 'slashing' });
    check(t.dead, 'burned since its last turn and then dropped: it dies at once');
    const B2 = R2.board([[R2.pc('Fighter'), 5, 9]], [[R2.srd('Troll'), 5, 5], [R2.srd('Ogre'), 12, 5]]);
    const t2 = B2.f[0];
    B2.s.damage(B2.p[0], t2, t2.hp, { attack: true, type: 'slashing' }); t2.regenOff = true; B2.s.regenTick(t2, 'start');
    check(t2.dead, 'down and burned before its turn: it dies at the start of its turn');
  }
  {
    // Loathsome Limbs: Bloodied and 15+ Slashing in the turn → a Troll Limb by it, Exhaustion 1; regaining hit points grows it back
    const B = R2.board([[R2.pc('Fighter'), 5, 9]], [[R2.ready(R2.cp(pasted), 'Troll'), 5, 5], [R2.srd('Ogre'), 12, 5]]);
    const s = B.s, t = B.f[0], f = B.p[0];
    s.revives = { party: 0, foes: 0 };
    s.damage(f, t, 40, { attack: true, type: 'fire' }); s.severCheck();
    const n0 = s.units.length;
    s.turnSeq++; s.damage(f, t, 10, { attack: true, type: 'slashing' }); s.severCheck();
    check(s.units.length === n0 && !t.limbsOff, 'Bloodied but only 10 Slashing this turn: no limb');
    s.turnSeq++; s.damage(f, t, 16, { attack: true, type: 'slashing' }); s.severCheck();
    const limb = s.units.find(o => /Troll Limb/.test(o.name));
    check(limb && limb.hp === 14 && limb.team === 'foes' && t.limbsOff === 1 && t.exh === 1 && s.order.indexOf(limb) === s.order.indexOf(t) + 1, `Bloodied and 16 Slashing this turn: a Troll Limb (${limb && limb.hp} HP) acting right after it; Exhaustion ${t.exh}`);
    s.heal(t, t, 15);
    check(t.exh === 0 && !t.limbsOff, 'regaining hit points grows the limb back: no Exhaustion');
    for (let k = 0; k < 6; k++) { s.turnSeq++; t.hp = 20; s.damage(f, t, 16, { attack: true, type: 'slashing' }); s.severCheck(); }
    check(t.uses.get('__sever') === 4, `four limbs a day at most (${t.uses.get('__sever')})`);
  }
}
} // part custom
