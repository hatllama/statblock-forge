/* The boss tier and the first rules pass (part boss). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');

if (part('boss')) {
section('AI v2: the boss tier (phase 4b)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.M = SRD_MONSTERS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const pc = n => cp(ctx.CB.find(c => c.name === n));
  const prep = (m, id, count, tier) => { m.id = id; m.mode = 'custom'; m.count = count || 1; m.actions.forEach((a, i) => { a.id = id + i; }); if (m.ext.spellbook) m.ext.spellbook.spells.forEach((x, i) => { x.id = id + 's' + i; }); if (tier) m.ext.aiTier = tier; return m; };
  const srd = (name, count, tier) => { const s = ctx.M.find(m => m.name === name); return prep(cp(Parser.parse(s.text).monsters[0]), s.id, count, tier); };
  const file = (f, tier, hp) => { const m = prep(cp(Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', f), 'utf8')).monsters[0]), f, 1, tier); if (hp) m.hp = hp; return m; };
  const LAIR = '\nLair Actions\nOn initiative count 20 (losing initiative ties), the dragon takes one lair action.\n' +
    'Fire Geyser. Fire bursts from the ground in a 10-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature there must make a DC 15 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much damage on a successful one.\n' +
    'Choking Smoke. Smoke fills a 20-foot-radius sphere centered on a point the dragon can see within 120 feet of it. Each creature in it must succeed on a DC 15 Constitution saving throw or be poisoned until the end of its next turn.\n';
  const lairDragon = hp => { const s = ctx.M.find(m => m.name === 'Adult Red Dragon'), m = prep(cp(Parser.parse(s.text + LAIR).monsters[0]), s.id + '-lair'); m.hp = hp || m.hp; for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.35)); return m; };
  const T = Tac.tierOf;
  // the tier from the statblock
  check(T(srd('Lich')) === 'boss' && T(srd('Adult Red Dragon')) === 'boss', 'the SRD Lich and Adult Red Dragon (legendary actions, Legendary Resistance) are bosses');
  check(T(file('long-homebrew-boss.txt')) === 'boss' && T(file('osric-homebrew.txt')) === 'boss' && T(file('brute-legendary-homebrew.txt')) === 'boss' && T(file('dragon-legendary-2024.txt')) === 'boss', 'the Ember Tyrant, Osric (lair), Grukk (legendary, Int 7) and an Adult Blue Dragon are bosses');
  check(T(file('elparin-homebrew.txt')) === 'boss', 'a creature whose only boss trait is a reaction that acts on a foe (Elparin\'s Procedural Nullification) is a boss');
  check(T({ name: 'Lair keeper', type: 'humanoid', ext: { scores: { int: 10 } }, actions: [{ actionSlot: 3, type: 'atk', name: 'Falling Rocks' }] }) === 'boss' && T({ name: 'Warded', type: 'humanoid', ext: { scores: { int: 10 }, legendaryResistance: 1 }, actions: [] }) === 'boss', 'lair actions alone, or Legendary Resistance alone, make a boss');
  // boss tuning step 3 (docs/ai-v2.md): Legendary Resistance alone stays a boss rule; Fiorenzo (Lucky Seam, no legendary or lair actions) is the test statblock with it
  { const fio = file('fiorenzo.txt'); check(T(fio) === 'boss' && fio.ext.legendaryResistance > 0 && !fio.actions.some(a => a.actionSlot === 2 || a.actionSlot === 3) && T(file('fiorenzo.txt', 'cunning')) === 'cunning',
    'Fiorenzo (Legendary Resistance as Lucky Seam, no legendary or lair actions) is a boss by the rule; Smartness overrides it'); }
  check(['Bandit Captain', 'Knight', 'Gladiator', 'Warrior Veteran', 'Mage', 'Hill Giant', 'Owlbear', 'Young Red Dragon', 'Goblin Boss'].every(n => T(srd(n)) !== 'boss'), 'ordinary monsters are not bosses (Parry is a self buff, not a boss reaction; young dragons have no legendary actions)');
  const nonBoss = ctx.M.filter(s => T(srd(s.name)) === 'boss').map(s => s.name);
  { // whole SRD list: a boss is exactly a statblock with Legendary Resistance, legendary or lair actions, or a reaction that acts on a foe
    const legendary = s => /Legendary Resistance|Legendary Actions|Lair Actions/.test(s.text);
    const wrong = ctx.M.filter(s => legendary(s) && nonBoss.indexOf(s.name) < 0).map(s => s.name);
    const extra = nonBoss.filter(n => { const s = ctx.M.find(x => x.name === n); return !legendary(s) && !/\nReactions\n/.test(s.text); });
    check(wrong.length === 0 && extra.length === 0, `of the SRD monsters the bosses are the ones with legendary or lair actions or Legendary Resistance, or a reaction (${nonBoss.length}; missing: ${wrong.join(', ')}; extra: ${extra.join(', ')})`);
    check(['Adult Red Dragon', 'Lich', 'Tarrasque', 'Ancient Blue Dragon'].every(n => nonBoss.indexOf(n) >= 0), 'the Adult Red Dragon, the Lich, the Tarrasque and an Ancient dragon are bosses');
  }
  check(T(srd('Lich', 1, 'cunning')) === 'cunning' && T(srd('Wolf', 1, 'boss')) === 'boss', 'ext.aiTier overrides the boss rule both ways');
  check(Tac.TIER_PROFILES.boss.boss.legendary === 'weigh' && Tac.AI_BASE.boss.legendary === 'rule' && Tac.AI_BASE.boss.solo === 1 && Tac.AI_BASE.boss.recharge === 0 && ['mindless', 'animal', 'cunning'].every(k => Tac.TIER_PROFILES[k].boss.solo === 1 && Tac.TIER_PROFILES[k].boss.legRes === 'rule'),
    'the boss block is neutral in AI_BASE and every other tier (factors 1, weight 0, old pickers); only the boss profile changes it');
  // boss tuning (docs/ai-v2.md "Boss tuning", step 4): the recharge price is off, a second Legendary Resistance and a kept legendary point are cheaper
  { const Bp = Tac.TIER_PROFILES.boss.boss, S0 = new Tac.Sim({ seed: 1 });
    const breath = { id: 'b', actionSlot: 0, freq: { reset: 'recharge', cooldownRounds: 3 } };
    check(Bp.recharge === 0 && Bp.lrSpare === 0.3 && Bp.legKeep === 0.6 && Bp.solo === 0.25 && Bp.soloOa === 0.5 && S0.bossRecharge({ v2P: { boss: Bp } }, breath, {}) === 0,
      'boss profile: recharge 0 (a recharge ability is not priced), lrSpare 0.3, legKeep 0.6; self-care solo 0.25 / soloOa 0.5 unchanged'); }

  const party = () => ['Fighter', 'Barbarian', 'Cleric', 'Wizard'].map(pc);
  let err = 0;
  const run = (day, opts) => { try { return Tac.runDay(day, opts); } catch (e) { err++; console.log('  ', e.stack.split('\n').slice(0, 3).join(' ')); return []; } };
  // legendary actions (2024: "immediately after another creature's turn"): after any other creature's turn, allies' included, never after its own,
  // one per window, never more points than it has between its own turns (they come back at the start of its turn); it waits as well as spends
  const legCheck = (mk, N, opts, escort) => {
    const out = { uses: 0, holds: 0, badTiming: 0, overspent: 0, lairs: 0, lairNames: new Set(), lairOff: 0, afterAlly: 0, twice: 0, regained: 0 };
    for (let i = 0; i < N; i++) {
      const boss = mk(), cost = {}, max = boss.ext.legendaryActions || 3;
      for (const a of boss.actions) if (a.actionSlot === 2) cost[a.name] = (a.ext && a.ext.legendaryCost) || 1;
      for (const r of run({ players: party(), encounters: [{ monsters: [boss].concat(escort ? [escort()] : []) }] }, Object.assign({ seed: 70 + i * 31, record: true }, opts))) {
        const team = {}; for (const u of r.units) team[u.uid] = u.team;
        let lastTurn = null, spent = 0, prevKind = null, inWindow = 0, fightUses = 0, bossUid = null;
        for (const e of r.events) {
          if (e.kind === 'turn') { lastTurn = e.uid; inWindow = 0; if (e.uid === bossUid) spent = 0; }
          if (e.kind === 'legendary') {
            out.uses++; fightUses++; inWindow++; bossUid = e.uid;
            const nm = (/legendary action: (.*)$/.exec(e.text) || [])[1];
            spent += cost[nm] || 1;
            if (spent > max) out.overspent++;
            if (!lastTurn || lastTurn === e.uid) out.badTiming++;
            else if (team[lastTurn] === team[e.uid]) out.afterAlly++;
            if (inWindow > 1) out.twice++;
          }
          if (e.kind === 'intent' && /holds its legendary actions/.test(e.text)) out.holds++;
          if (e.kind === 'lair') { out.lairs++; out.lairNames.add((/: (.*)$/.exec(e.text) || [])[1]); if (prevKind !== 'round' && prevKind !== 'lair' && prevKind !== 'save' && prevKind !== 'aoe' && prevKind !== 'effect' && prevKind !== 'attack' && prevKind !== 'react' && prevKind !== 'down' && prevKind !== 'move' && prevKind !== 'zone' && prevKind !== 'deathsave' && prevKind !== 'intent' && prevKind !== 'legendary') { out.lairOff++; out.lairAfter = prevKind; } }     // (a turn may end on a move: strike, then step back; a downed hero's turn is its death save, the boss's window after a turn may end on "holds its legendary actions" or on a legendary action it took, and the lair goes on initiative 20)
          prevKind = e.kind;
        }
        if (fightUses > max) out.regained++;
      }
    }
    return out;
  };
  const tyr = legCheck(() => { const m = file('long-homebrew-boss.txt', null, 140); for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.4)); return m; }, 6);
  const gru = legCheck(() => file('brute-legendary-homebrew.txt', null, 260), 6);
  check(tyr.uses > 0 && gru.uses > 0 && tyr.badTiming === 0 && gru.badTiming === 0 && tyr.twice + gru.twice === 0, `legendary actions come only after another creature's turn, one per window (Tyrant ${tyr.uses} uses, Grukk ${gru.uses}; ${tyr.badTiming + gru.badTiming} after its own turn, ${tyr.twice + gru.twice} doubled)`);
  check(tyr.overspent === 0 && gru.overspent === 0 && tyr.regained + gru.regained > 0, `legendary actions never spend more points than it has between its own turns (${tyr.overspent + gru.overspent} over), and the points come back at its turn (${tyr.regained + gru.regained} fights with more uses than points)`);
  check(tyr.holds + gru.holds > 0, `a boss sometimes holds its legendary actions for a better moment (${tyr.holds + gru.holds} holds)`);
  // with an escort, the allies' turns are windows too (the rule says another creature, not an enemy); the old picker (forced cunning) as well
  for (const tier of [null, 'cunning']) {
    const esc = legCheck(() => { const m = file('osric-homebrew.txt', tier, 120); for (const a of m.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * 0.4)); return m; }, 5, null, () => srd('Bandit', 4));
    check(esc.afterAlly > 0 && esc.badTiming === 0 && esc.twice === 0 && esc.overspent === 0, `Osric with 4 Bandits (${tier || 'boss'}): legendary actions after an ally's turn too (${esc.afterAlly} of ${esc.uses}), none after its own (${esc.badTiming}), one per window (${esc.twice} doubled), never overspent (${esc.overspent})`);
  }
  // lair actions: used at the top of the round, chosen by value
  const drg = legCheck(() => lairDragon(160), 5);
  check(drg.lairs > 0 && drg.lairOff === 0, `a boss with a lair uses its lair actions at the start of a round (${drg.lairs} uses: ${[...drg.lairNames].join(', ')}${drg.lairOff ? '; ' + drg.lairOff + ' after ' + drg.lairAfter : ''})`);
  // Legendary Resistance: spent on control, not on a save for half damage (unless failing would drop it); the old rule spends on both
  const lrLog = (legRes, N, fireballs, spare) => {
    const got = { ctl: 0, half: 0, halfLate: 0, drop: 0 }, proto = Tac.Sim.prototype, sr = proto.saveRoll;
    proto.saveRoll = function (t, dc, src, ab, sopt) {
      const s = sr.call(this, t, dc, src, ab, sopt);
      if (s.legendary && t.team === 'foes') {
        const a = this._saveA, b = a && (a.type === 'debuff' ? a.buff : a.riderEffect && a.riderEffect.buff);
        if (b && b.condition && ['Paralyzed', 'Stunned', 'Incapacitated', 'Restrained'].includes(b.condition)) got.ctl++;
        else if ((this._saveDmg || 0) >= t.hp) got.drop++;
        else if (a && a.useSaves && a.halfOnSave) { if (t.hp >= t.maxHp / 2) got.half++; else got.halfLate++; }   // near its end a use kept is worth little (lrHorizon)
      }
      return s;
    };
    for (let i = 0; i < N; i++) {
      // Grukk (Wisdom +0) draws Hold Monster; Osric (Wisdom +8) draws Fireballs from the full spell lists
      const os = fireballs ? file('osric-homebrew.txt', null, 157) : file('brute-legendary-homebrew.txt', null, 260); os.ext.aiProfile = { boss: spare ? { legRes, lrSpare: spare } : { legRes } };
      for (const a of os.actions) if (a.dpr) a.dpr = String(Math.round(Tac.avgDice(a.dpr) * (fireballs ? 0.3 : 0.4)));
      // the Wizard and the Sorcerer keep Hold Monster (Hold Person for any creature) and their cantrips; the Cleric's Spirit Guardians brings the half-damage saves
      const pl = ['Fighter', 'Wizard', 'Cleric', 'Sorcerer'].map(pc);
      // the party plays without worthRiskPC (docs/ai-v2.md "AI backlog" 1): with it the casters keep further back and the 12 seeds bring no Fireball
      // save while the boss is above half HP, so the old rule has nothing to spend on; this checks the boss's price, not the party
      for (const p of pl) { p.ext = p.ext || {}; p.ext.aiProfile = { base: 'balanced', w: { worthRiskPC: 0 } }; }
      if (!fireballs) for (const p of [pl[1], pl[3]]) {
        p.ext.spellbook.spells = p.ext.spellbook.spells.filter(x => !x.level || /^(Hold Person|Shield)/.test(x.name));
        for (const x of p.ext.spellbook.spells) if (x.name === 'Hold Person') { x.name = 'Hold Monster'; if (x.ext) delete x.ext.targetTypes; }
      }
      run({ players: pl, encounters: [{ monsters: [os] }] }, { seed: 90 + i * 17, record: false });
    }
    proto.saveRoll = sr;
    return got;
  };
  // the price's mechanism at the phase 4b discount (lrSpare 0.6): a use is kept for what is worse than half a Fireball. The tuned profile (lrSpare 0.3,
  // docs/ai-v2.md "Boss tuning") makes the spare uses cheap, so it spends them on big half-damage saves too: bosses measured stronger that way
  const lw = lrLog('weigh', 12), fw = lrLog('weigh', 12, true, 0.6), fo = lrLog('rule', 12, true), ft = lrLog('weigh', 12, true);
  check(lw.ctl > 0 && lw.half === 0, `the boss spends Legendary Resistance on control (Hold Monster: ${lw.ctl}) and not on a save for half damage while above half HP (${lw.half}; ${lw.halfLate} later, ${lw.drop} when failing would drop it)`);
  check(fw.half === 0 && fo.half > 0, `against Fireballs, at lrSpare 0.6 the boss keeps it while above half HP (${fw.half}; ${fw.halfLate} near its end); the old rule spends it there at any HP (${fo.half} above half, ${fo.halfLate} below)`);
  check(ft.half > fw.half, `at the tuned lrSpare 0.3 it spends its spare uses on Fireballs too (${ft.half} above half HP, ${ft.halfLate} below)`);
  // knowledge: in blind and learn a boss reads the party through k* (a guess, not the sheet)
  const mk = {}, proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    const f = this.units.find(o => o.team === 'foes' && o.tier === 'boss'), t = this.units.find(o => o.team === 'party' && o.hp > 0);
    if (f && t) { const m = this.kModeFor(f); mk[m] = mk[m] || { n: 0, offMax: 0, offAc: 0 }; mk[m].n++; if (this.kMax(f, t) !== t.maxHp) mk[m].offMax++; if (this.kAc(f, t) !== t.ac && this.kAc(f, t) !== this.ac(t)) mk[m].offAc++; }
    return turn.call(this, u);
  };
  for (const mode of ['open', 'learn', 'blind']) run({ players: party(), encounters: [{ monsters: [lairDragon(160)] }] }, { seed: 12, know: { party: 'learn', foes: mode } });
  proto.turn = turn;
  check(mk.open && mk.learn && mk.blind && mk.open.offMax === 0 && mk.blind.offMax > 0 && mk.learn.offMax > 0, `a boss reads the party as its mode allows: open the sheet, learn and blind a guess (max HP off the sheet on ${mk.learn && mk.learn.offMax}/${mk.learn && mk.learn.n} learn and ${mk.blind && mk.blind.offMax}/${mk.blind && mk.blind.n} blind turns)`);
  // rules intact: no acts by the dead, no steps into walls, no shots through them; open, learn and blind; with walls
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  const bosses = [() => lairDragon(160), () => { const m = srd('Lich'); m.hp = 110; return m; }, () => file('brute-legendary-homebrew.txt', null, 260), () => file('long-homebrew-boss.txt', null, 140), () => file('osric-homebrew.txt', null, 120)];
  for (const mode of ['open', 'learn', 'blind']) for (let b = 0; b < bosses.length; b++) for (const lay of [null, walled]) {
    const monsters = [bosses[b]()]; if (b === 4) monsters.push(srd('Bandit', 3));
    for (const r of run({ players: party(), encounters: [{ monsters }] }, { seed: 40 + b, know: { party: 'learn', foes: mode }, record: true, layout: lay || undefined, maxRounds: 8 })) scanRules(r, lay, acc);
  }
  check(err === 0, `${err} boss days threw`);
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.badHide === 0, `bosses: ${acc.wallSteps} wall steps, ${acc.throughWalls} shots through walls, ${acc.deadActs} acts by the dead, ${acc.badHide} bad hides (${acc.events} events)`);
  // every boss we ship a statblock for (SRD and test files) parses and fights on the boss tier
  let bErr = 0, bOk = 0;
  const all = ctx.M.filter(s => T(srd(s.name)) === 'boss').map(s => () => srd(s.name)).concat(['long-homebrew-boss.txt', 'osric-homebrew.txt', 'elparin-homebrew.txt', 'brute-legendary-homebrew.txt', 'dragon-legendary-2024.txt', 'adult-red-dragon-2014.txt'].map(f => () => file(f)));
  for (const mk2 of all) {
    try {
      const res = Tac.runDay({ players: party(), encounters: [{ monsters: [mk2()] }] }, { seed: 5, know: { party: 'learn', foes: 'learn' }, maxRounds: 6, _keep: true });
      if (res.length && res._sim.units.some(u => u.team === 'foes' && u.tier === 'boss')) bOk++;
    } catch (e) { bErr++; console.log('  ', e.stack.split('\n').slice(0, 2).join(' ')); }
  }
  check(bErr === 0 && bOk === all.length, `every boss statblock (${all.length}: the SRD ones and the test files) parses and fights on the boss tier (${bOk} on v2, ${bErr} errors)`);
  // ext.aiPlan: authored hints are terms. save: Cinder Storm held until bloodied; open: Terrify (a legendary action is not its turn: Cinder Storm) taken on the first turn
  const planRun = (plan, N) => {
    const got = { early: 0, late: 0, first: 0 }, proto = Tac.Sim.prototype, ev = proto.ev;
    proto.ev = function (kind, text, d) {
      const u = d && this.byId && this.byId[d.uid];
      if (u && u.team === 'foes' && kind === 'aoe' && /Cinder Storm/.test(text || '')) { if (u.hp >= u.maxHp / 2) got.early++; else got.late++; if ((u.fightTurns || 0) <= 1) got.first++; }
      return ev.call(this, kind, text, d);
    };
    for (let i = 0; i < N; i++) {
      const m = file('long-homebrew-boss.txt', null, 140); for (const x of m.actions) if (x.dpr) x.dpr = String(Math.round(Tac.avgDice(x.dpr) * 0.4));
      if (plan) m.ext.aiPlan = plan;
      run({ players: party(), encounters: [{ monsters: [m] }] }, { seed: 300 + i, record: true });
    }
    proto.ev = ev;
    return got;
  };
  const p0 = planRun(null, 8), ps = planRun({ save: [{ action: 'Cinder Storm', until: 'bloodied' }] }, 8);
  check(ps.early < p0.early && ps.late > 0, `ext.aiPlan.save holds Cinder Storm back until bloodied (${ps.early} storms while unhurt with the hint, ${p0.early} without; ${ps.late} after)`);
  check(/scores, aiPlan, hitDice, companion, \.\.\.rest/.test(fs.readFileSync(path.join(ROOT, 'js/forge-format.js'), 'utf8')), 'the day export (exportCreature) leaves ext.aiPlan out, like ext.scores (and ext.companion, the War Table\'s companions)');
}

section('Rules pass: concentration saves use the normal save path');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const wiz = () => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Wizard')))], 'party', true)[0];
  // hold rate of a concentration spell against a hit of `dmg`, with the Wizard's Con save set to `con` and some buffs on it
  const hold = (con, dmg, buffs, n) => {
    const u = wiz(), sim = new Tac.Sim({ seed: 11 }); sim.units = [u]; sim.byId = {}; sim.byId[u.uid] = u;
    u.saves = { con }; u.saveBonus = con; u.conSave = con; u.hp = u.maxHp = 100000;
    let held = 0;
    for (let i = 0; i < n; i++) {
      u.buffs = (buffs || []).map(b => ({ id: b.name, name: b.name, src: 'x', data: Object.assign({}, b.data), expiry: 'entire encounter', concBonus: b.concBonus }));
      u.concentrating = 'spell'; u.hp = u.maxHp;
      sim.damage(u, u, dmg, {});
      if (u.concentrating) held++;
    }
    return held / n;
  };
  const N = 4000;
  const plain = hold(0, 20, null, N), bless = hold(0, 20, [{ name: 'Bless', data: { save: '1d4' } }], N), adv = hold(0, 20, [{ name: 'Edge', data: { condition: 'Saves with Advantage' } }], N);
  const dis = hold(0, 20, [{ name: 'Hex', data: { condition: 'Save with Disadvantage' } }], N);
  check(Math.abs(plain - 0.55) < 0.04, `a +0 Con save holds DC 10 about 55% of the time (${plain.toFixed(3)})`);
  check(Math.abs(bless - 0.675) < 0.04, `Bless adds its 1d4 to the concentration save (${bless.toFixed(3)} held, expect ~0.675)`);
  check(Math.abs(adv - 0.7975) < 0.04 && Math.abs(dis - 0.3025) < 0.04, `advantage and disadvantage apply (${adv.toFixed(3)} with, ${dis.toFixed(3)} with disadvantage; expect 0.80 and 0.30)`);
  check(hold(9, 20, null, 500) === 1 && hold(9, 20, null, 500) >= 0.99, 'a +9 Con save holds a DC 10 every time');
  const h40 = hold(10, 40, null, N), h60 = hold(10, 60, null, N), h400 = hold(10, 400, null, N);
  check(Math.abs(h40 - 0.55) < 0.04 && Math.abs(h60 - 0.05) < 0.03 && Math.abs(h400 - 0.05) < 0.03, `the DC is half the damage (40 → DC 20: ${h40.toFixed(2)}) and stops at 30 (60 and 400 both ${h60.toFixed(2)} / ${h400.toFixed(2)})`);
  const band = hold(0, 20, [{ name: 'Bladesong', data: {}, concBonus: 4 }], N);
  check(Math.abs(band - 0.75) < 0.04, `Bladesong's concentration bonus still counts (${band.toFixed(3)}, expect ~0.75)`);
  const u0 = wiz(), s0 = new Tac.Sim({ seed: 2 }); u0.saves = { con: 3 }; u0.conSave = 3; u0.buffs = [{ id: 'b', name: 'Bless', src: 'x', data: { save: '1d4' } }];
  check(Math.abs(s0.concMod(u0) - 5.5) < 1e-9, `concMod (what the AI estimates with) is the Con bonus plus the buffs' average (${s0.concMod(u0)})`);
  // the save context a damage call sits inside is put back
  const u1 = wiz(), s1 = new Tac.Sim({ seed: 3 }); s1.units = [u1]; s1.byId = {}; s1.byId[u1.uid] = u1; u1.concentrating = 's'; u1.hp = u1.maxHp = 1000;
  s1._saveDmg = 7; s1._saveStakes = 1; s1.damage(u1, u1, 10, {});
  check(s1._saveDmg === 7 && s1._saveStakes === 1, 'a concentration save inside another roll leaves that roll\'s save context alone');
}

section('Legendary Resistance keeps concentration (docs/ai-v2.md "Scan findings 7, 9 and 10", step 10)');
{
  const { R2, BAN } = require('./lib-builders.js');
  const B = Tac.TIER_PROFILES.boss.boss, was = B.lrConc;
  // a Mage with Legendary Resistance (a boss by its tier) holding Hold Person on the Fighter takes 60 damage: DC 30, a save it cannot make
  const hit = (k, holding) => {
    B.lrConc = k;
    try {
      const mage = R2.srd('Mage'); mage.ext.legendaryResistance = 3; mage.ext.spellbook = { slots: [0, 0, 0, 0, 0, 0, 0, 0, 0], slotReset: 'lr', spells: [] };
      BAN.give(mage, 'hold person');
      const { s, p, f } = R2.board([[R2.pc('Fighter'), 8, 5], [R2.pc('Rogue'), 7, 6]], [[mage, 9, 5]]), m = f[0], a = BAN.act(m, /^Hold Person/i);
      m.hp = m.maxHp = 1000;
      if (holding) { m.concentrating = a.id; p[0].buffs.push({ id: a.id, name: a.name, src: m.uid, data: { condition: 'Paralyzed', duration: 'repeat the save each round' }, expiry: 'entire encounter' }); }
      s.damage(p[1], m, 60, {});
      return { tier: m.v2P === Tac.TIER_PROFILES.boss || m.v2P.boss.legRes === 'weigh', kept: m.concentrating === a.id, lr: m.legResMax - m.uses.get('__legres'),
        ev: s.events.some(e => e.kind === 'react' && /Legendary Resistance \(2 left\) to keep concentration on Hold Person/.test(e.text || '')) };
    } finally { B.lrConc = was; }
  };
  const on = hit(was, true), off = hit(0, true), idle = hit(was, false);
  check(was > 0 && on.tier && on.kept && on.lr === 1 && on.ev, `a boss spends Legendary Resistance on a failed concentration save to keep its Hold Person (kept ${on.kept}, ${on.lr} used, logged ${on.ev})`);
  check(!off.kept && off.lr === 0, `boss.lrConc 0 is the old play: the spell drops, no use spent (kept ${off.kept}, ${off.lr} used)`);
  check(idle.lr === 0, `nothing held, nothing bought (${idle.lr} used)`);
}

section('Luck and Indomitable keep concentration (docs/ai-v2.md "Rules backlog", 1)');
{
  const { R2, BAN } = require('./lib-builders.js');
  const was = Tac.AI_BASE.react.concStake;
  // the party's Wizard holds Hold Person on a Gladiator and takes 60 damage (DC 30): a failed save that matters when the spell is worth keeping
  const hit = (k, holding, kit) => {
    {
      const wz = R2.pc('Wizard'); Object.assign(wz.ext, kit); BAN.give(wz, 'hold person');
      const { s, p, f } = R2.board([[wz, 8, 5]], [[R2.srd('Gladiator'), 9, 5], [R2.srd('Gladiator'), 9, 7]]), u = p[0], a = BAN.act(u, /^Hold Person/i);
      u.hp = u.maxHp = 1000; u.v2P = Object.assign({}, u.v2P, { react: Object.assign({}, u.v2P.react, { concStake: k }) });
      if (holding) { u.concentrating = a.id; f[0].buffs.push({ id: a.id, name: a.name, src: u.uid, data: { condition: 'Paralyzed', duration: 'repeat the save each round' }, expiry: 'entire encounter', dc: 15, saveAbility: 'wis' }); }
      s.damage(f[1], u, 60, {});
      return { luck: u.luckMax - u.uses.get('__luck'), indom: u.indomitable ? u.indomitable.uses - u.uses.get('__indom') : 0,
        ev: s.events.filter(e => e.kind === 'react' && /to keep concentration/.test(e.text || '')).length };
    }
  };
  const on = hit(was, true, { luck: 3 }), off = hit(0, true, { luck: 3 }), idle = hit(was, false, { luck: 3 }), dear = hit(1e6, true, { luck: 3 });
  const ind = hit(was, true, { indomitable: { uses: 1, bonus: 9 } });
  check(was > 0 && on.luck === 1 && on.ev === 1, `a held Hold Person makes the concentration save one that matters: a luck point is spent (${on.luck} spent, logged ${on.ev})`);
  check(off.luck === 0 && dear.luck === 0, `react.concStake 0 (off), or a spell worth less than the price, spends nothing (${off.luck}, ${dear.luck})`);
  check(idle.luck === 0, `nothing held (no save), nothing spent (${idle.luck})`);
  check(ind.indom === 1 && ind.ev === 1, `Indomitable rerolls a failed concentration save the same way (${ind.indom} used)`);
}

section('Reactions to damage: any damage from a foe, never an ally\'s (docs/ai-v2.md "Rules backlog", 2)');
{
  const { R2, BAN } = require('./lib-builders.js');
  // the Wizard knows Hellish Rebuke; a Gladiator 10 ft away is nearly down, so the slot is worth it
  const rebuke = (who, info) => {
    const wz = R2.pc('Wizard'); BAN.give(wz, 'hellish rebuke');
    const { s, p, f } = R2.board([[wz, 8, 5], [R2.pc('Fighter'), 8, 7]], [[R2.srd('Gladiator'), 10, 5]]), u = p[0];
    u.hp = u.maxHp = 100; f[0].hp = 6;
    s.damage(who === 'ally' ? p[1] : f[0], u, 8, info);
    return s.events.filter(e => e.kind === 'react' && /Hellish Rebuke/.test(e.text || '')).length;
  };
  check(rebuke('foe', { attack: true }) === 1, 'Hellish Rebuke answers a foe\'s attack (as before)');
  check(rebuke('foe', { type: 'radiant' }) === 1, 'it answers a foe\'s damage that is not an attack (a zone tick, damage over time, a rider)');
  check(rebuke('ally', { attack: true }) === 0, 'it never answers an ally\'s damage (caught in a friend\'s Fireball)');
}

section('Enlarge: a size bigger, Advantage on Strength saves (docs/ai-v2.md "Rules backlog", 3)');
{
  const { R2, BAN } = require('./lib-builders.js');
  const sp = BAN.mk('enlarge/reduce', BAN.SD['enlarge/reduce'], { dc: 15, atk: 7, mod: 3, lvl: 5, cantripDice: 2 }, { level: 2 });
  check(sp.ext && sp.ext.enlarge === true, 'the spell data marks Enlarge/Reduce (ext.enlarge)');
  const grow = cells => {
    const wz = R2.pc('Wizard'); BAN.give(wz, 'enlarge/reduce');
    const { s, p } = R2.board([[wz, 4, 5], [R2.pc('Fighter'), 8, 5]], [[R2.srd('Gladiator'), 20, 5]], { cells: cells || {} }), u = p[0], f = p[1], a = BAN.act(u, /^Enlarge/i);
    BAN.cast(s, u, a, f);
    const grown = { size: f.size, n: f.n, adv: f.buffs.some(b => b.strAdv) };
    let adv = 0; for (let i = 0; i < 400; i++) if (s.saveRoll(f, 30, null, 'str').roll >= 15) adv++;
    s.endConcentration(u, 'test');
    return { grown, adv: adv / 400, back: { size: f.size, n: f.n, adv: f.buffs.some(b => b.strAdv) } };
  };
  const g = grow();
  check(g.grown.size === 'Large' && g.grown.n === 2 && g.grown.adv, `a Medium Fighter grows to Large, a 2×2 body, Advantage on Strength saves (${JSON.stringify(g.grown)})`);
  check(Math.abs(g.adv - 0.51) < 0.08, `its Strength save rolls with Advantage (a d20 of 15+ ${g.adv.toFixed(2)} of the time, expect ~0.51)`);
  check(g.back.size === 'Medium' && g.back.n === 1 && !g.back.adv, `the spell's end puts it back (${JSON.stringify(g.back)})`);
  // walled in a one-square corridor: no room, the size stays (the buff and its Advantage still come)
  const wall = {}; for (let x = 0; x < 30; x++) { wall[x + ',4'] = { t: 'wall' }; wall[x + ',6'] = { t: 'wall' }; }
  const w = grow(wall);
  check(w.grown.size === 'Medium' && w.grown.n === 1 && w.grown.adv, `no room to grow: Medium still, the Advantage stays (${JSON.stringify(w.grown)})`);
}

section('Reduce on a foe (docs/ai-v2.md "Rules backlog, group 2", 1)');
{
  const { R2, BAN } = require('./lib-builders.js');
  const wz = R2.pc('Wizard'); BAN.give(wz, 'enlarge/reduce', 15);
  const ogre = R2.srd('Ogre');
  const { s, p, f: fu } = R2.board([[wz, 4, 5], [R2.pc('Fighter'), 8, 5]], [[ogre, 10, 5]]), u = p[0], f = p[1], o = fu[0], a = BAN.act(u, /^Reduce/);
  check(!!a && a.type === 'debuff' && a.ext.reduce && a.ext.saveAbility === 'con' && !a.ext.enlarge && a._spell && a._spell.conc && a.saveDC === 15 && !!BAN.act(u, /^Enlarge/),
    `a caster with Enlarge/Reduce also has Reduce: a Constitution save at its spell DC, the same concentration spell (${a && a.name}, DC ${a && a.saveDC})`);
  o.saves = Object.assign({}, o.saves, { con: -40 });
  BAN.cast(s, u, a, o);
  const red = o.buffs.find(b => b.reduce);
  check(!!red && o.size === 'Medium' && o.n === 1 && red.strDis && red.data.damage === '-1d4', `a failed save: the Large Ogre is Medium (a 1×1 body), Disadvantage on Strength, 1d4 less damage (${o.size}, ${o.n})`);
  let hi = 0; for (let i = 0; i < 400; i++) if (s.saveRoll(o, 30, null, 'str').roll >= 15) hi++;
  check(hi / 400 < 0.17, `its Strength save rolls with Disadvantage (a d20 of 15+ ${(hi / 400).toFixed(2)} of the time, expect ~0.09)`);
  const club = o.actions.find(x => x.type === 'atk' && !x.useSaves), one = Object.assign({}, club, { dpr: '1', toHit: 40, riderEffect: null, ext: Object.assign({}, club.ext, { onHit: null }) });
  let low = 99, hits = 0; for (let i = 0; i < 40; i++) { f.hp = f.maxHp; f.temp = 0; const h0 = f.hp; s.attackOnce(o, one, f, {}); if (f.hp < h0) { hits++; low = Math.min(low, h0 - f.hp); } }
  check(hits > 30 && low === 1, `a 1-damage hit under Reduce still deals 1 (not below 1; ${hits} hits, least ${low})`);
  s.endConcentration(u, 'test');
  check(o.size === 'Large' && o.n === 2 && !o.buffs.some(b => b.reduce), `the spell's end puts it back to Large (${o.size}, ${o.n})`);
  check(s.v2ReduceValue(u, o) > 0, 'v2 prices Reduce by the damage it takes off the foe\'s attacks');
}

section('A legendary walk that provokes (docs/ai-v2.md "Rules backlog, group 2", 2)');
{
  const { R2 } = require('./lib-builders.js');
  const txt = 'Stomper\nLarge Monstrosity, Chaotic Evil\nAC 15\nHP 180 (19d10 + 76)\nSpeed 40 ft.\nSTR 22 (+6) DEX 10 (+0) CON 18 (+4) INT 6 (-2) WIS 12 (+1) CHA 8 (-1)\nChallenge 11 (7,200 XP)\n' +
    'Actions\nSlam. Melee Weapon Attack: +10 to hit, reach 10 ft., one target. Hit: 19 (3d8 + 6) bludgeoning damage.\nLegendary Actions\nThe stomper can take 3 legendary actions.\nStride. The stomper moves up to half its speed.';
  const st = R2.ready(R2.cp(Parser.parse(txt).monsters[0]), 'Stomper');
  const fi = R2.pc('Fighter');
  const { s, p, f: fu } = R2.board([[fi, 6, 5]], [[st, 7, 5]]), f = p[0], u = fu[0], a = u.actions.find(x => x.name === 'Stride');
  check(!!a && a.ext.walk && a.ext.teleport === 20, `the Stomper's Stride is a 20-ft walk (${a && JSON.stringify(a.ext)})`);
  const ctx = s.v2Ctx(u, 0), h = s.bossHop(u, a, null, ctx);
  const okPath = h && h.p.path && h.p.path.length > 0 && h.p.path.length <= 4 && h.p.path[h.p.path.length - 1].x === h.p.dest.x && h.p.path[h.p.path.length - 1].y === h.p.dest.y;
  check(!h || okPath, `bossHop plans a walk on a path it can walk (≤ 20 ft) that ends on its square (${h ? JSON.stringify(h.p.dest) + ' in ' + h.p.path.length : 'no walk'})`);
  // legendary() walks the path it is handed: away from the Fighter, it takes the opportunity attack
  const away = []; for (let k = 1; k <= 4; k++) away.push({ x: 7 + k, y: 5 });
  u.legendaryLeft = 3; f.reaction = true; u.v2P.boss.legendary = 'weigh';
  s.bossLegendary = () => ({ a, p: { targets: [u], dest: away[3], path: away } });
  const n0 = s.events ? s.events.length : 0, x0 = u.x;
  s.legendary(null);
  const ev = (s.events || []).slice(n0);
  check(u.x === 11 && ev.some(e => e.kind === 'oa'), `the walk moves it ${(u.x - x0) * 5} ft along its path and the Fighter takes an opportunity attack (${ev.map(e => e.kind).join(', ')})`);
}

section('Rules pass: prone (2024)');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const fighter = () => Tac.expandTeam([JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === 'Fighter')))], 'party', true)[0];
  const mk = (seed) => { const s = new Tac.Sim({ width: 20, height: 10, seed }); const a = fighter(), t = fighter(); t.team = 'foes'; t.uid = 'foe1'; t.baseAC = 12; a.x = 2; a.y = 2; t.x = 3; t.y = 2; s.units = [a, t]; s.byId = { [a.uid]: a, [t.uid]: t }; s.boardChanged(); return { s, a, t }; };
  const prone = (s, u) => s.addBuff(u, u, { id: 'prone', name: 'Prone' }, { duration: 'until it stands up', condition: 'Prone' });
  // stand-up cost
  { const { s, a } = mk(1); a.speed = 30; s.turnSeq = 5;
    prone(s, a);
    check(s.speedOf(a) === 15, `a prone creature plans with half its speed (30 → ${s.speedOf(a)})`);
    check(s.standUp(a) === true && !s.has(a, ['Prone']) && s.speedOf(a) === 15, 'standing up ends Prone and costs half the speed this turn');
    s.turnSeq = 6;
    check(s.speedOf(a) === 30, 'the next turn it has its whole speed back');
    a.speed = 25; prone(s, a); s.turnSeq = 7; s.standUp(a);
    check(s.speedOf(a) === 10, `an odd half rounds the cost up to the next 5 ft (25 ft → ${s.speedOf(a)} left)`);
    const b = mk(2); b.a.speed = 0; prone(b.s, b.a);
    check(b.s.standUp(b.a) === false && b.s.has(b.a, ['Prone']), 'at speed 0 it cannot stand up');
    const c = mk(3); prone(c.s, c.a); c.s.addBuff(c.a, c.t, { id: 'st', name: 'Stun' }, { duration: 'entire encounter', condition: 'Stunned' });
    check(c.s.standUp(c.a) === false && c.s.has(c.a, ['Prone']), 'while incapacitated it cannot stand up');
    const d = mk(4); prone(d.s, d.a); d.a.grappledBy = 'foe1'; d.a.grappleInfo = { escapeDC: 99 };
    check(d.s.standUp(d.a) === false, 'while grappled (speed 0) it cannot stand up');
  }
  // attack rolls: 4000 swings at AC 12 with +7: 0.80 flat, 0.96 with advantage, 0.64 with disadvantage
  const rate = (setup) => { const { s, a, t } = mk(7); setup(s, a, t); s.boardChanged(); const act = a.actions.find(x => x.type === 'atk'); let h = 0; for (let i = 0; i < 4000; i++) if (s.attackRoll(a, t, act, { noReact: true }).hit) h++; return h / 4000; };
  const base = rate(() => {}), proneAtt = rate((s, a) => prone(s, a)), near = rate((s, a, t) => prone(s, t)), far = rate((s, a, t) => { prone(s, t); t.x = 8; });
  check(Math.abs(base - 0.80) < 0.03, `baseline hit rate ${base.toFixed(3)}`);
  check(Math.abs(proneAtt - 0.64) < 0.03, `a prone attacker has disadvantage (${proneAtt.toFixed(3)}, expect 0.64)`);
  check(Math.abs(near - 0.96) < 0.03, `attacks on a prone creature within 5 ft have advantage (${near.toFixed(3)}, expect 0.96)`);
  check(Math.abs(far - 0.64) < 0.03, `…and disadvantage from farther away (${far.toFixed(3)}, expect 0.64)`);
  // Boots of Speed (docs/ai-v2.md "Magic items 2"): opportunity attacks against the wearer have Disadvantage, other attacks do not
  { const oaRate = (boots, oa) => { const { s, a, t } = mk(9); if (boots) s.addBuff(t, t, { id: 'boots', name: 'Boots of Speed', ext: { speedMult: 2, oaDis: true } }, { duration: 'entire encounter' }); s.boardChanged(); const act = a.actions.find(x => x.type === 'atk'); let h = 0; for (let i = 0; i < 4000; i++) if (s.attackRoll(a, t, act, { noReact: true, oa }).hit) h++; return h / 4000; };
    const plainOA = oaRate(false, true), bootOA = oaRate(true, true), bootMain = oaRate(true, false);
    check(Math.abs(plainOA - 0.80) < 0.03 && Math.abs(bootOA - 0.64) < 0.03 && Math.abs(bootMain - 0.80) < 0.03, `Boots of Speed: opportunity attacks have Disadvantage (${plainOA.toFixed(2)} → ${bootOA.toFixed(2)}), other attacks do not (${bootMain.toFixed(2)})`); }
  // slayer weapons (docs/ai-v2.md "Magic items 2"): extra dice against the named creature type only; Giant Slayer's Strength save or Prone
  { const swing = (type, slay) => { const { s, a, t } = mk(10); t.baseAC = 1; t.isPC = false; t.tpl = { type }; for (const o of [a, t]) { o.buffs = o.buffs || []; o.uses = o.uses || new Map(); } s.boardChanged(); const act = a.actions.find(x => x.type === 'atk'); act.ext = Object.assign({}, act.ext, { slay }); let lost = 0, n = 0;
      for (let i = 0; i < 300; i++) { t.hp = t.maxHp; s.attackOnce(a, act, t, { noReact: true }); lost += t.maxHp - t.hp; n++; }
      return { avg: lost / n, prone: s.has(t, ['Prone']), exp: s.expected(a, act, t) }; };
    const sl = { types: ['dragon'], dice: '3d6', name: 'Dragon Slayer' };
    const dr = swing('Dragon', sl), ot = swing('Beast', sl), gi = swing('Giant', { types: ['giant'], dice: '1d4', name: 'Giant Slayer', prone: true, dc: 99 }), nogi = swing('Beast', { types: ['giant'], dice: '1d4', name: 'Giant Slayer', prone: true, dc: 99 });
    check(dr.avg - ot.avg > 7 && dr.avg - ot.avg < 14, `Dragon Slayer: about 10.5 more damage a hit against a Dragon, none against anything else (${(dr.avg - ot.avg).toFixed(1)})`);
    check(dr.exp - ot.exp > 5, `…and the AI's estimate counts it against a Dragon only (${ot.exp.toFixed(1)} → ${dr.exp.toFixed(1)})`);
    check(gi.prone && !nogi.prone, 'Giant Slayer: a Giant that fails the Strength save is knocked Prone, another creature is not'); }
  // the AI's own estimate agrees
  { const { s, a, t } = mk(8), act = a.actions.find(x => x.type === 'atk'), p0 = s.hitChance(a, t, act); prone(s, a); const p1 = s.hitChance(a, t, act);
    check(p1 < p0 - 0.1, `hitChance (what the AI scores with) sees the prone attacker's disadvantage (${p0.toFixed(2)} → ${p1.toFixed(2)})`); }
  // in a fight: a knocked-down creature stands at the start of its turn, once, and the log says so
  { let stood = 0, proneAtTurn = 0;
    const foe = { id: 'f', name: 'Brute', mode: 'custom', hp: 40, AC: 10, saveBonus: 0, count: 1, speed: 30, ext: { size: 'Large' }, actions: [{ id: 'f1', name: 'Club', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2', toHit: 5, target: 'enemy with least HP', ext: { range: 5 } }] };
    const proto = Tac.Sim.prototype, turn = proto.turn;
    let sim = null;
    proto.turn = function (u) { sim = this; if (u.team === 'party' && this.round === 1 && !u._knocked) { u._knocked = true; this.fallProne(u); } const before = this.has(u, ['Prone']); const r = turn.call(this, u); if (before && !this.has(u, ['Prone'])) stood++; if (this.has(u, ['Prone']) && !this.incap(u)) proneAtTurn++; return r; };
    try { Tac.runDay({ players: [fighter()], encounters: [{ monsters: [foe] }] }, { seed: 3, record: true }); } finally { proto.turn = turn; }
    check(stood === 1 && proneAtTurn === 0, `a creature knocked prone stands when its turn comes and is not prone after it (${stood} stood, ${proneAtTurn} still prone)`);
  }
}

section('Rules pass: the dead do not roll initiative');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const build = n => JSON.parse(JSON.stringify(ctx.CB.find(b => b.name === n)));
  const rat = (id) => ({ id, name: 'Rat', mode: 'custom', hp: 2, AC: 8, saveBonus: 0, count: 2, speed: 20, actions: [{ id: id + '1', name: 'Bite', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1', toHit: 2, target: 'enemy with least HP', ext: { range: 5 } }] });
  const day = names => ({ players: names.map(build), encounters: [{ monsters: [rat('r1')] }, { monsters: [rat('r2')] }, { monsters: [rat('r3')] }] });
  // the Barbarian is struck down in the first round of fight 1
  const proto = Tac.Sim.prototype, turn = proto.turn;
  proto.turn = function (u) {
    if (this.fightNo === 0 && this.round === 1 && u.team === 'foes' && !this._scripted) { this._scripted = true; const b = this.units.find(x => x.name === 'Barbarian'); if (b && !b.dead) { this.kill(b, null, 'scripted'); struck = true; } }
    return turn.call(this, u);
  };
  const inOrder = (r, uid) => r.events[0].order.includes(uid), acted = (r, uid) => r.events.some(e => e.uid === uid && e.kind === 'turn');
  let struck = false, noRez = 0, deadInOrder = 0, deadActed = 0, hasInit = 0, rez = 0, rejoined = 0, startedIn = 0;
  try {
    for (let i = 0; i < 40; i++) {
      // no one to revive them: dead for the rest of the day
      struck = false;
      const a = Tac.runDay(day(['Fighter', 'Barbarian', 'Wizard']), { seed: 50 + i * 31, record: true, prefightBuffs: false });
      if (a.length === 3 && struck) {
        noRez++;
        const bu = a[0].units.find(u => u.name === 'Barbarian').uid;
        if (inOrder(a[0], bu)) startedIn++;
        for (const r of a.slice(1)) { if (inOrder(r, bu) || /Barbarian \d/.test(r.events[0].text)) deadInOrder++; if (acted(r, bu)) deadActed++; if (r.units.find(u => u.name === 'Barbarian').init !== undefined) hasInit++; }
      }
      // a Cleric with Revivify brings them back when the fight is won: they roll again in the next one
      struck = false;
      const b = Tac.runDay(day(['Cleric', 'Fighter', 'Barbarian']), { seed: 50 + i * 31, record: true, prefightBuffs: false });
      if (b.length === 3 && struck && !b[0].party.find(p => p.name === 'Barbarian').dead) {
        rez++;
        const bu = b[1].units.find(u => u.name === 'Barbarian').uid;
        if (inOrder(b[1], bu) && /Barbarian \d/.test(b[1].events[0].text) && acted(b[1], bu)) rejoined++;
      }
    }
  } finally { proto.turn = turn; }
  check(noRez >= 8 && startedIn === noRez, `the Barbarian was alive when fight 1 began, so it is in that initiative line (${startedIn}/${noRez} days)`);
  check(deadInOrder === 0 && deadActed === 0 && hasInit === 0, `dead for the rest of the day: not in the initiative line of the next fights, no turn, no initiative (${deadInOrder} in a line, ${deadActed} turns, ${hasInit} with a roll)`);
  check(rez >= 3 && rejoined === rez, `Revivify after fight 1: the Barbarian rolls and acts in fight 2 (${rejoined} of ${rez} days)`);
}

section('Rules pass: a short rest spends Hit Dice');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS;', ctx);
  const cp = x => JSON.parse(JSON.stringify(x));
  const build = n => cp(ctx.CB.find(b => b.name === n));
  const unit = n => Tac.expandTeam([build(n)], 'party', true)[0];
  // the dice a class build carries: the die by class, one per level, the Con modifier
  const dice = n => { const u = unit(n); return u.hd ? `d${u.hd.die}x${u.hd.max}${u.hd.con >= 0 ? '+' : ''}${u.hd.con}` : 'none'; };
  check(['Barbarian', 'Fighter', 'Wizard', 'Cleric', 'Sorcerer'].map(dice).join() === 'd12x5+3,d10x5+3,d6x5+2,d8x5+2,d6x5+2', `class builds: d12 Barbarian, d10 Fighter, d6 Wizard and Sorcerer, d8 Cleric, one per level (${['Barbarian', 'Fighter', 'Wizard', 'Cleric', 'Sorcerer'].map(dice).join(' ')})`);
  // a party member with only a class and level (an older save): dice and Con modifier come from them
  const old = cp(JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players.find(p => /Kraax/.test(p.name)));
  delete old.ext.hitDice;
  const ou = Tac.expandTeam([old], 'party', true)[0];
  check(!old.ext.hitDice && ou.hd && ou.hd.die === 8 && ou.hd.max === 5 && ou.hd.con === 2, `a monk saved without hitDice gets d8 x5 +2 from its class, level and Con save (${JSON.stringify(ou.hd)})`);
  const bb = build('Barbarian'); delete bb.ext.hitDice;
  check(Tac.expandTeam([bb], 'party', true)[0].hd.con === 3, 'a class with Con save proficiency (Barbarian, +6 save, +3 proficiency) reads back its +3 Con modifier');
  const mon = { id: 'g', name: 'Goblin', mode: 'custom', hp: 7, AC: 15, saveBonus: 0, count: 1, actions: [] };
  check(Tac.expandTeam([mon], 'party', true)[0].hd === null && Tac.expandTeam([build('Fighter')], 'foes', false)[0].hd === null, 'no class, no dice (a monster as a player heals fully, as before); foes have none');
  // the rest itself
  const sim = new Tac.Sim({ seed: 9 }), simFull = new Tac.Sim({ seed: 9, rules: { rest: 'full' } });
  check(sim.rules.rest === 'hitdice' && simFull.rules.rest === 'full' && new Tac.Sim({ rules: { rest: 'x' } }).rules.rest === 'hitdice', "rules.rest defaults to 'hitdice'; 'full' is the old behaviour");
  let okStop = 0, okMin = 0, healed = 0, n = 300;
  for (let i = 0; i < n; i++) {
    const u = unit('Fighter'); u.maxHp = u.hp = 50; u.hp = 10;
    const note = Tac.shortRestHp(u, sim);
    // it stops at full HP or when out of dice, never before
    if (u.hp === u.maxHp ? u.hd.left >= 0 : u.hd.left === 0) okStop++;
    // the fewest dice: the last die is the one that took it to full (the one before it did not)
    const spent = u.hd.max - u.hd.left;
    if (spent >= 1 && spent <= 5 && (u.hp < u.maxHp || (note && new RegExp('^Fighter rests: ' + spent + ' Hit').test(note.text)))) okMin++;
    healed += u.hp - 10;
  }
  check(okStop === n && okMin === n, `the rest spends dice until full or out and no more (${okStop}/${n}, ${okMin}/${n})`);
  // 45/50: one die of d10+3 (4 to 13) is enough nearly always; at 5 HP down it is exactly one die except a 1-in-2 chance that a 4 leaves it short
  let one = 0; for (let i = 0; i < n; i++) { const u = unit('Fighter'); u.maxHp = 50; u.hp = 45; Tac.shortRestHp(u, sim); if (u.hd.left === 4 && u.hp === 50) one++; }
  check(one > n * 0.75, `five points down usually costs one die (${one}/${n})`);
  // out of dice: stays hurt
  { const u = unit('Wizard'); u.maxHp = 100; u.hp = 1; u.hd.left = 1; Tac.shortRestHp(u, sim); check(u.hp < 100 && u.hp >= 1 && u.hd.left === 0, `with one die left a badly hurt wizard stays hurt (${u.hp}/100)`); }
  // 'full' and no dice
  { const u = unit('Fighter'); u.maxHp = 50; u.hp = 3; const note = Tac.shortRestHp(u, simFull); check(u.hp === 50 && u.hd.left === 5 && note === null, "rules 'full' heals fully and spends nothing"); }
  { const u = Tac.expandTeam([cp(mon)], 'party', true)[0]; u.hp = 1; Tac.shortRestHp(u, sim); check(u.hp === u.maxHp, 'a creature with no dice is healed fully'); }
  // down at 0 HP: the dice start from 0
  { const u = unit('Fighter'); u.maxHp = 50; u.hp = -4; Tac.shortRestHp(u, sim); check(u.hp >= 4, 'a creature at 0 HP gets up on its dice'); }
  // a whole day: with a short rest the party meets the second fight less healed than with a full rest, and the log says what was spent
  const foe = (id, hp, dpr) => ({ id, name: id, mode: 'custom', hp, AC: 12, saveBonus: 0, count: 3, speed: 30, actions: [{ id: id + '1', name: 'Slam', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr, toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] });
  const day = () => ({ players: ['Fighter', 'Paladin', 'Cleric', 'Wizard'].map(build), encounters: [{ monsters: [foe('Brute', 50, '20')] }, { monsters: [foe('Thug', 20, '6')], shortRest: true }] });
  let startHd = 0, startFull = 0, lines = 0, days = 0;
  const startHp = res => { const f = res[1].events[0]; return res[0].party.reduce((t, p) => t + Math.max(0, p.dead ? 0 : p.hp), 0); };
  for (let i = 0; i < 30; i++) {
    const a = Tac.runDay(day(), { seed: 700 + i * 13, record: true, prefightBuffs: false }), b = Tac.runDay(day(), { seed: 700 + i * 13, record: true, prefightBuffs: false, rules: { rest: 'full' } });
    if (a.length < 2 || b.length < 2 || !a[0].won || !b[0].won) continue;
    days++;
    // HP on the first event that carries state of fight 2 is simpler to read from the rest lines
    if (a[1].events.some(e => /rests: \d+ Hit Di/.test(e.text || ''))) lines++;
    if (b[1].events.some(e => /rests:/.test(e.text || ''))) startFull++;
    startHd += a[1].events.filter(e => /rests: \d+ Hit Di/.test(e.text || '')).length;
  }
  check(days >= 10 && lines >= days * 0.5 && startFull === 0, `the log names the dice spent at the start of the next fight (${lines}/${days} days have a rest line; none with rules full: ${startFull})`);
  // fight 2 starts with fewer HP than a full rest gives, in the average day
  let hpHd = 0, hpFull = 0, cnt = 0;
  const proto = Tac.Sim.prototype, run = proto.runEncounter;
  let cur = null;
  proto.runEncounter = function (party, foes, enc, layout) { if (this.fightNo === 1) cur.push(party.filter(u => !u.dead).reduce((t, u) => t + u.hp / u.maxHp, 0)); return run.call(this, party, foes, enc, layout); };
  try {
    for (let i = 0; i < 30; i++) {
      cur = []; Tac.runDay(day(), { seed: 700 + i * 13, prefightBuffs: false }); const a = cur[0];
      cur = []; Tac.runDay(day(), { seed: 700 + i * 13, prefightBuffs: false, rules: { rest: 'full' } }); const b = cur[0];
      if (a === undefined || b === undefined) continue;
      cnt++; hpHd += a; hpFull += b;
    }
  } finally { proto.runEncounter = run; }
  check(cnt >= 15 && hpHd < hpFull, `fight 2 starts with less of the party's HP than after a full rest (${(hpHd / cnt).toFixed(2)} vs ${(hpFull / cnt).toFixed(2)} party members' worth, ${cnt} days)`);
  // a multiclass character (docs/ai-v2.md "Rules backlog, group 2", 3): one die per level of each class, the largest spent first, the largest back first
  {
    const mc = build('Fighter'); mc.ext.hitDice = { die: 10, count: 5, con: 2, pool: [{ die: 6, count: 2 }, { die: 10, count: 3 }] };
    const u = Tac.expandTeam([mc], 'party', true)[0];
    check(u.hd.max === 5 && u.hd.pool.length === 2 && u.hd.pool[0].die === 10 && u.hd.pool[0].max === 3 && u.hd.pool[1].die === 6, `a Fighter 3 / Wizard 2 has 3d10 + 2d6 (${JSON.stringify(u.hd.pool)})`);
    u.maxHp = 200; u.hp = 1;
    const note = Tac.shortRestHp(u, sim);
    check(u.hd.left === 0 && u.hd.pool.every(p => p.left === 0) && note && /\(3d10 \+ 2d6\)/.test(note.text), `badly hurt, it spends all five, the log names both dice (${note && note.text})`);
    const v = Tac.expandTeam([mc], 'party', true)[0]; v.maxHp = 200; v.hp = 197;
    Tac.shortRestHp(v, sim);
    check(v.hd.pool[0].left === 2 && v.hd.pool[1].left === 2, `three down, one die does it, and it is a d10 (${JSON.stringify(v.hd.pool)})`);
    const { P9 } = require('./lib-builders.js'), rd = P9.sheet('Fighter 3 / Wizard 2', [], { level: 5 });
    check(JSON.stringify(rd.ext.hitDice.pool) === '[{"die":10,"count":3},{"die":6,"count":2}]' && rd.ext.hitDice.count === 5 && rd.ext.hitDice.die === 10,
      `the sheet reader writes a multiclass sheet's pool (${JSON.stringify(rd.ext.hitDice)})`);
    u.hp = u.maxHp; Tac.longRestAll([u], [], sim);
    check(u.hd.left === 2 && u.hd.pool[0].left === 2 && u.hd.pool[1].left === 0, `a long rest gives back half (2), the d10s first (${JSON.stringify(u.hd.pool)})`);
    const one = build('Fighter');
    check(!Tac.expandTeam([one], 'party', true)[0].hd.pool, 'a single class has no pool (it plays as before)');
  }
}

section('Strike, then step back (docs/ai-v2.md "Strike, then step back")');
{
  const { R2 } = require('./lib-builders.js');
  // the reader: Flyby and Nimble Escape
  const owl = R2.srd('Giant Owl'), gob = R2.srd('Goblin Warrior');
  check(owl.ext.flyby === true && !owl._notes.some(n => /Flyby/.test(n) && /not modelled|left out/.test(n)), 'Flyby is read (ext.flyby), not left out');
  check(gob.ext.bonusDisengage === true && !gob.ext.flyby, 'Nimble Escape is a bonus Disengage, no Flyby');
  // the rule: a Flyby flight out of reach provokes nothing; without Flyby the same flight does
  const flight = flyby => {
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Giant Owl'), 11, 5]]);
    const o = f[0]; o.flyby = flyby; s.current = o; o.movedThisTurn = false; o._steps = 0;
    const n0 = s.events.length;
    s.moveAlong(o, [{ x: 12, y: 5 }, { x: 13, y: 5 }]);
    return s.events.slice(n0).filter(e => e.kind === 'oa').length;
  };
  check(flight(true) === 0 && flight(false) === 1, `a Flyby flier leaves a foe's reach without an opportunity attack (with ${flight(true)}, without ${flight(false)})`);
  // the AI and the second leg: an owl strikes and flies back out of the Fighter's move and reach
  {
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Giant Owl'), 14, 5]]);
    const o = f[0], tp = s.v2Turn(o, s.speedOf(o), false);
    check(tp && tp.mode === 'act' && tp.back && tp.back.how === 'free', 'v2: the owl plans to strike and fly back (Flyby)');
    s.current = o; const n0 = s.events.length; s.turn(o);
    const ev = s.events.slice(n0), ia = ev.findIndex(e => e.kind === 'attack');
    check(ia >= 0 && ev.slice(ia).some(e => e.kind === 'move') && !ev.some(e => e.kind === 'oa') && s.dist(o, p[0]) > 35,
      `it attacks, then flies out of the Fighter's 35 ft with no opportunity attack (ends ${s.dist(o, p[0])} ft away)`);
  }
  // a rogue beside two slow zombies: stab, bonus Disengage, step back beyond their 25 ft
  {
    const { s, p, f } = R2.board([[R2.pc('Rogue'), 10, 5]], [[R2.srd('Zombie'), 11, 5], [R2.srd('Zombie'), 11, 6]]);
    f.forEach(z => { z.hp = z.maxHp = 200; });       // none falls to the stab: both stay beside it
    const r = p[0], tp = s.v2Turn(r, s.speedOf(r), false);
    check(tp && tp.back && tp.back.how === 'dis', 'v2: the Rogue plans a bonus Disengage after its attack (Cunning Action)');
    s.current = r; const n0 = s.events.length; s.turn(r);
    const ev = s.events.slice(n0), ia = ev.findIndex(e => e.kind === 'attack'), id = ev.findIndex(e => e.kind === 'disengage');
    check(ia >= 0 && id > ia && /bonus action/.test(ev[id].text) && !ev.some(e => e.kind === 'oa') && f.every(z => s.dist(r, z) > 25),
      'the attack comes first, then the bonus Disengage and the walk out of both zombies\' 25 ft, unprovoked');
  }
  // off: w.stepBack 0 plans no second leg
  {
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Giant Owl'), 14, 5]]);
    const o = f[0]; o.v2P = JSON.parse(JSON.stringify(o.v2P)); o.v2P.w.stepBack = 0; o.v2P.w.stepWalk = 0;
    const tp = s.v2Turn(o, s.speedOf(o), false);
    check(tp && !tp.back, 'w.stepBack and w.stepWalk 0: no second leg');
  }
}

} // part boss
