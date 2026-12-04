/* Sevrin Vauquelin (part custom). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');
const { R2 } = require('./lib-builders.js');

if (part('custom')) {
section('Sevrin Vauquelin: d20 fields, roll replacement, references, hops, lair actions on initiative 20 and the lair toggle (docs/custom-mechanics.md D)');
{
  const S0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'sevrin.txt'), 'utf8')).monsters[0];
  const act = (n, slot) => S0.actions.find(a => a.name === n && (slot === undefined || a.actionSlot === slot));
  const ma = S0.actions.find(a => /^Multiattack/.test(a.name));
  check(ma && ma.name === 'Multiattack (2 Engram Siphon)' && ma.useSaves && ma.halfOnSave && ma.dpr === '6d10' && ma.toHit === 19 && ma.targets === 2 && ma.ext.saveAbility === 'wis' && ma.ext.separate && !ma.ext.area,
    'Multiattack: "uses Engram Siphon twice" is two separate DC 19 Wisdom saves for 6d10, half on a success (Replay\'s alternative is dropped): ' + JSON.stringify(ma));
  const rf = act('Regression Field', 1);
  check(rf && rf.freq.uses === 3 && rf.ext.conc && rf.ext.hold === 10 && JSON.stringify(rf.ext.rollField) === '{"map":{"1":10,"20":10},"kinds":["attack","save","check"],"radius":30,"lasts":"conc"}',
    'Regression Field: a 3/day bonus action held by concentration (10 rounds), a 30-ft field where natural 1s and 20s count as 10: ' + JSON.stringify(rf && rf.ext));
  const hopB = act('Rabbit Hop', 1), hopL = act('Rabbit Hop', 2);
  check(hopB && hopL && hopB.ext.teleport === 25 && hopB.ext.jump && hopB.ext.resource === 'Rabbit Hop' && hopL.ext.resource === 'Rabbit Hop' && hopL.ext.teleport === 25 && S0.ext.resources['Rabbit Hop'].uses === 5 &&
    S0.actions.filter(a => a.name === 'Rabbit Hop').length === 2, 'Rabbit Hop: the trait is a bonus-action 25-ft jump, "See Rabbit Hop above" is read once, and the legendary "uses Rabbit Hop" shares its 5 uses');
  const ms = act('Mind Sliver', 2), pr = act('Precedent', 2);
  check(ms && ms.dpr === '3d6' && ms.ext.innateSpell && ms.useSaves && ms.ext.saveAbility === 'int', 'the legendary "casts mind sliver" is the cantrip at its 15th-level dice (3d6), a spell for Counterspell');
  check(pr && pr.type === 'debuff' && pr.saveDC === 19 && pr.ext.rollEcho && pr.ext.lasts === 'endNext' && pr.ext.legendaryCost === 2, 'Precedent: a Wisdom save or the next d20 is the previous one, until the end of its next turn, costing 2');
  const mf = act('Misremembered Footing', 3), fr = act('Flattened Room', 3), sm = act('Stale Memory', 3);
  check(mf && mf.ext.area.selective && mf.ext.speedMult === 0.5 && mf.ext.onHit.noReactions && mf.ext.lasts === 'startNext' && !('speedBonus' in mf.ext), 'Misremembered Footing: creatures of its choice within 60 ft, speed × 0.5 and no reactions until the start of their next turn');
  check(fr && JSON.stringify(fr.ext.rollField) === '{"map":{"20":10},"kinds":["attack"],"all":true,"except":"self","lasts":"lair"}', 'Flattened Room: everyone but Sevrin, natural 20s on attack rolls count as 10, until the next lair turn');
  check(sm && sm.ext.endConc && sm.ext.targetIf === 'concentrating' && sm.ext.saveAbility === 'int' && sm.saveDC === 19, 'Stale Memory: an Intelligence save or the concentration spell is lost; only a creature concentrating is a target');
  check([mf, fr, sm].every(a => a && a.freq.cooldownRounds === 2), 'the three lair actions can\'t repeat two rounds in a row (a 2-round cooldown, the pattern-made one too)');
  const book = S0.ext.spellbook.spells.map(s => s.name);
  check(['Counterspell', 'Mental Prison', 'Forcecage', 'Feeblemind', 'Shield', 'Misty Step', 'Slow', 'Confusion', 'Synaptic Static', 'Mind Sliver'].every(n => book.indexOf(n) >= 0), 'his spellbook has every combat spell he lists: ' + book.join(', '));
  const left = (S0._notes || []).filter(n => /isn't modelled|nothing the simulator can model|left out/.test(n));
  check(left.length === 1 && /Replay/.test(left[0]), 'nothing is left unread but Replay (Zaki: not modelled): ' + left.join(' | '));

  // the same mechanics in other words, on another creature: the readers go by what a statblock says
  const G = Parser.parse(['GRUMBLE THE TOAD', 'Small monstrosity, unaligned', 'Armor Class 12', 'Hit Points 40 (9d6 + 9)', 'Speed 20 ft.', 'STR 10 (+0) DEX 14 (+2) CON 12 (+1) INT 4 (-3) WIS 10 (+0) CHA 6 (-2)', 'Challenge 3 (700 XP)',
    'Muffling Croak. Whenever a creature within 15 feet of Grumble rolls a 20 on the d20 for a saving throw, the roll counts as a 5.',
    'ACTIONS', 'Multiattack. Grumble uses Spit three times.',
    'Spit. One creature Grumble can see within 30 feet must make a DC 12 Dexterity saving throw, taking 7 (2d6) acid damage on a failed save, or half as much on a successful one.',
    'Croak of Ages. Each creature of Grumble\'s choice within 30 feet must succeed on a DC 12 Wisdom saving throw, or the next d20 roll it makes before the end of its next turn is replaced by the result of its last d20 roll.',
    'BONUS ACTIONS', 'Hop Away (2/Day). Grumble leaps up to 30 feet without provoking opportunity attacks.',
    'LEGENDARY ACTIONS', 'Grumble can take 2 legendary actions.', 'Hop (Costs 1 Action). Grumble uses Hop Away.'].join('\n')).monsters[0];
  const gm = G.actions.find(a => /^Multiattack/.test(a.name)), gh = G.actions.filter(a => a.ext && a.ext.teleport), gc = G.actions.find(a => a.name === 'Muffling Croak'), ge = G.actions.find(a => a.name === 'Croak of Ages');
  check(gm && gm.targets === 3 && gm.useSaves && gm.ext.separate, '"uses Spit three times" is three separate saves');
  check(gh.length === 2 && gh.every(a => a.ext.resource === 'Hop Away') && G.ext.resources['Hop Away'].uses === 2 && gh.some(a => a.actionSlot === 2), 'a leap that provokes no opportunity attacks is a hop, its 2 uses shared with the legendary "uses Hop Away"');
  check(gc && gc.actionSlot >= 5 && JSON.stringify(gc.ext.rollField) === '{"map":{"20":5},"kinds":["save"],"radius":15,"lasts":"fight"}', 'a trait field ("within 15 feet ... counts as a 5") is always up: ' + JSON.stringify(gc && gc.ext));
  check(ge && ge.ext.rollEcho && ge.ext.area && ge.ext.area.selective, 'a roll replacement in other words ("its last d20 roll"), in an area of its choice');

  // the d20 itself: a field remaps naturals for those in it, roll replacement replays the last die
  const b = R2.board([[R2.pc('Fighter'), 4, 5], [R2.pc('Wizard'), 20, 5]], [[R2.srd('Bandit'), 6, 5]]);
  const s = b.s, fi = b.p[0], wz = b.p[1], ba = b.f[0];
  const FA = { id: 'fieldA', name: 'Test Field', ext: { rollField: { map: { 1: 10, 20: 10 }, kinds: ['attack', 'save'], radius: 30, lasts: 5 } } };
  s.fieldUp(ba, FA);
  const rolls = n => { const out = { 1: 0, 10: 0, 20: 0 }; for (let i = 0; i < n; i++) { const v = s.d20(false, false, false, fi, 'attack'); if (out[v] !== undefined) out[v]++; } return out; };
  const r1 = rolls(800);
  check(r1[1] === 0 && r1[20] === 0 && r1[10] > 60, 'in the field no natural 1 or 20 shows, they count as 10: ' + JSON.stringify(r1));
  let farOk = false; for (let i = 0; i < 400 && !farOk; i++) { const v = s.d20(false, false, false, wz, 'attack'); if (v === 1 || v === 20) farOk = true; }
  check(farOk, 'out of its 30 ft a creature rolls 1s and 20s as usual');
  let chk = false; for (let i = 0; i < 400 && !chk; i++) { const v = s.d20(false, false, false, fi, 'check'); if (v === 20 || v === 1) chk = true; }
  check(chk, 'the field\'s kinds are kept: ability checks are not in this one');
  const atk = ba.actions.find(a => a.type === 'atk' && !a.useSaves);
  let crits = 0; for (let i = 0; i < 600; i++) { const r = s.attackRoll(ba, fi, atk, { noReact: true }); if (r.crit) crits++; }
  check(crits === 0, 'a natural 20 that counts as 10 is no critical hit (600 attack rolls, ' + crits + ' crits)');
  s.round = 6; s.expireFields(false);
  check(!s.fields.length, 'a field of 5 rounds is gone after its fifth round');
  fi.lastD20 = 3; s.addBuff(fi, ba, { id: 'echo', name: 'Precedent', ext: { rollEcho: true } }, { duration: 'until the end of its next turn' }, { endTurn: 2 });
  const e1 = s.d20(true, false, false, fi, 'attack'), still = fi.buffs.some(x => x.rollEcho);
  check(e1 === 3 && !still, 'roll replacement: the next d20 (even with advantage) is its previous one, and the effect is spent');
  wz.lastD20 = undefined; s.addBuff(wz, ba, { id: 'echo', name: 'Precedent', ext: { rollEcho: true } }, { duration: '1 round' });
  s.d20(false, false, false, wz, 'save');
  check(!wz.buffs.some(x => x.rollEcho) && wz.lastD20 !== undefined, 'with no earlier roll nothing happens and the effect is used up');
  // concentration on a feature: the field ends with it
  const sv = R2.file('sevrin.txt'), bs = R2.board([[R2.pc('Fighter'), 4, 5]], [[sv, 8, 5]]), sev = bs.f[0], S = bs.s;
  const rfa = sev.actions.find(a => a.name === 'Regression Field');
  S.current = sev; S.spend(sev, rfa); S.doAction(sev, rfa, { targets: [sev] }); S.current = null;
  check(sev.concentrating === rfa.id && S.fields.length === 1 && S.fields[0].conc, 'Regression Field: using it starts concentration and puts its field up');
  S.endConcentration(sev, 'test');
  check(!S.fields.length && !sev.buffs.some(x => x.id === rfa.id), 'losing concentration takes the field down');
  // Stale Memory: only a concentrating creature; it loses the spell
  const smA = sev.actions.find(a => a.name === 'Stale Memory'), ctx = S.v2Ctx(sev, 0), ftr = bs.p[0];
  check(S.v2PoolFor(sev, smA, ctx).length === 0, 'Stale Memory has no target while nobody concentrates');
  ftr.concentrating = 'x'; ftr.actions.push({ id: 'x', name: 'Bless', actionSlot: 0, type: 'buff', buff: { duration: 'entire encounter' } });
  ftr.buffs.push({ id: 'x', src: ftr.uid, name: 'Bless', data: { toHit: '1d4', duration: 'entire encounter' } }); sev.v2P = sev.v2P; delete sev._v2c;
  const ctx2 = S.v2Ctx(sev, 0);
  check(S.v2PoolFor(sev, smA, ctx2).length === 1 && S.expected(sev, smA, ftr) > 0, 'a concentrating creature is its target, worth the spell it holds');
  ftr.saves = { int: -20 };
  S.doAction(sev, smA, { targets: [ftr] });
  check(!ftr.concentrating && !ftr.buffs.some(x => x.id === 'x'), 'a failed save ends its concentration');
  // Feeblemind: no spellcasting
  const wz2 = R2.board([[R2.pc('Wizard'), 4, 5]], []).p[0], s2 = R2.board([[R2.pc('Wizard'), 4, 5]], [[R2.srd('Bandit'), 9, 5]]);
  const w2 = s2.p[0], spell = w2.actions.find(a => a._spell && a._spell.level);
  const before = s2.s.usable(w2, spell);
  s2.s.addBuff(w2, s2.f[0], { id: 'fm', name: 'Feeblemind', ext: {} }, { duration: 'entire encounter', noSpells: true });
  check(wz2 && before && !s2.s.usable(w2, spell), 'Feeblemind\'s failed save: no spells while it lasts');
  // the AI terms: a replaced roll is worth its sign, a field that only takes the party's crits away is worth something to Sevrin
  ftr.lastD20 = 2; const eLow = S.echoValue(sev, ftr); ftr.lastD20 = 20; const eHigh = S.echoValue(sev, ftr);
  check(eLow > 0 && eHigh < 0, `Precedent's value: after a low roll it is worth something (${eLow.toFixed(1)}), after a 20 less than nothing (${eHigh.toFixed(1)})`);
  const frA = sev.actions.find(a => a.name === 'Flattened Room');
  check(S.v2FieldValue(sev, frA, S.v2Ctx(sev, 0)) > 0, 'Flattened Room is worth something to Sevrin with an attacker on the board');

  // AI-played fights: the lair on initiative 20 (losing ties), the toggle, every mechanic seen, the rules hold
  const D =(() => { const c = { console }; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS;', c); return c; })();
  const seen = {}, see = (k, n) => { seen[k] = (seen[k] || 0) + n; };
  let lairWrong = 0, noConcStale = 0, ended = 0, fights = 0, siphonTwice = 0;
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  for (const layout of [null, walled]) for (let i = 0; i < 6; i++) {
    const res = Tac.runDay({ players: R2.cp(D.PP), encounters: [{ monsters: [R2.file('sevrin.txt')] }] }, { seed: 700 + i * 7919, record: true, layouts: layout ? { 0: layout } : undefined, know: i % 3 === 1 ? { party: 'blind' } : i % 3 === 2 ? { party: 'learn' } : undefined });
    for (const r of res) scanRules(r, layout, acc);
    const r = res[0]; fights++; if (r.events.some(e => e.kind === 'end')) ended++;
    const st = r.events.find(e => e.kind === 'start'), init = {};
    (st.text.replace(/^Initiative: /, '').split(', ')).forEach((p, k) => { init[st.order[k]] = +p.split(' ').pop(); });
    // per round with a lair action: every turn before it is at initiative 20 or more, every turn after it below
    let round = [];
    const judge = () => { const k = round.findIndex(e => e.kind === 'lair'); if (k >= 0) round.forEach((e, j) => { if (e.kind === 'turn' && init[e.uid] !== undefined && (j < k ? init[e.uid] < 20 : init[e.uid] >= 20)) lairWrong++; }); round = []; };
    for (const e of r.events) {
      if (e.kind === 'round') judge();
      round.push(e);
      const t = e.text || '';
      if (/holds no spell/.test(t)) noConcStale++;
      if (/counts as a 10 \(Regression Field\)/.test(t)) see('regression die', 1);
      if (/counts as a 10 \(Flattened Room\)/.test(t)) see('flattened die', 1);
      if (/^Lair action \(Sevrin Vauquelin\): (.*)$/.test(t)) see('lair ' + t.replace(/^.*: /, ''), 1);
      if (e.kind === 'legendary') see('legendary ' + t.replace(/^.*: /, ''), 1);
      if (/jumps \d+ ft \(Rabbit Hop\)/.test(t)) see('hop', 1);
      if (/Sevrin Vauquelin: Regression Field/.test(t)) see('field up', 1);
    }
    judge();
    for (let k = 1; k < r.events.length; k++) if (/Multiattack \(2 Engram Siphon\)/.test(r.events[k].text || '') && /Multiattack \(2 Engram Siphon\)/.test(r.events[k - 1].text || '') && r.events[k].kind === 'save') siphonTwice++;
  }
  check(ended === fights && !acc.wallSteps && !acc.throughWalls && !acc.deadActs && !acc.incapActs && !acc.badHide, `${fights} fights end; no wall step, sight through walls, dead or incapacitated actor, bad hide: ${JSON.stringify(acc)}`);
  check(!lairWrong, 'lair actions come on initiative 20, after everyone at 20 or more and before the rest (' + lairWrong + ' turns out of place)');
  check(!noConcStale, 'Stale Memory is never wasted on a creature holding no spell');
  check(['regression die', 'flattened die', 'lair Flattened Room', 'lair Misremembered Footing', 'legendary Mind Sliver', 'hop', 'field up'].every(k => seen[k] > 0) && siphonTwice > 0,
    'every mechanic shows in the logs (Engram Siphon twice: ' + siphonTwice + '): ' + JSON.stringify(seen));
  const off = Tac.runDay({ players: R2.cp(D.PP), encounters: [{ monsters: [R2.file('sevrin.txt')], lairActions: false }] }, { seed: 700, record: true });
  check(!off[0].events.some(e => e.kind === 'lair') && !off[0].events.some(e => /Flattened Room/.test(e.text || '')), 'the lair toggle: lairActions: false, and no lair action is taken');
}

} // part custom
