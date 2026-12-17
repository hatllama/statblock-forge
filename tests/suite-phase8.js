/* Phase 8: conditions, masteries, marks, reactions, sheet features, spells (part late). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARSER_FILES, ROOT, Tac,Parser, check, section, part } = require('./harness.js');
const { walled } = require('./lib-rules.js');
const { R2 } = require('./lib-builders.js');

if (part('late')) {
section('Phase 8 conditions: Charmed, Frightened (no moving closer, sight), Exhaustion (docs/ai-v2.md "Phase 8")');
const P8 = (() => {
  const HDR = 'Tester\nMedium humanoid, neutral\nArmor Class 15\nHit Points 30 (4d8 + 12)\nSpeed 30 ft.\nSTR 14 (+2) DEX 14 (+2) CON 16 (+3) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 1 (200 XP)\nActions\n';
  const mk = text => R2.ready(R2.cp(Parser.parse(HDR + text).monsters[0]), 'T');
  const claw = 'Claw. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Slashing damage.';
  const duel = (text, px, fx, opts) => { const b = R2.board([[R2.pc('Fighter'), px || 5, 5]], [[mk(text + '\n' + claw), fx || 15, 5]], opts); return { s: b.s, F: b.p[0], T: b.f[0] }; };
  return { mk, claw, duel };
})();
{
  const enthrall = 'Enthrall. The tester targets one creature it can see within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be charmed by the tester for 1 minute.';
  const m = P8.mk(enthrall);
  check(m.actions[0].buff.condition === 'Incapacitated' && m.actions[0].ext.charm === true, 'a "charmed by" effect keeps the export condition (Incapacitated) and says ext.charm');
  const gaze = P8.mk('Gaze. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Psychic damage, and the target is charmed by the tester until the end of its next turn.');
  check(gaze.actions[0].ext.charm === true && gaze.actions[0].riderEffect.buff.condition === 'Incapacitated', 'a hit rider that charms reads the same way');
  check(!P8.mk('Slam. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Bludgeoning damage, and the target is Incapacitated until the end of its next turn.').actions[0].ext.charm, 'a plain Incapacitated rider is not a charm');
  const X = P8.duel(enthrall);
  const en = X.T.actions.find(a => /Enthrall/.test(a.name)), atk = X.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  X.s.addBuff(X.F, X.T, en, en.buff);
  check(X.s.conds(X.F).has('Charmed') && !X.s.incap(X.F) && X.s.charmedBy(X.F, X.T), 'the live buff is Charmed (not Incapacitated), with the charmer as its source');
  check(X.s.v2PoolFor(X.F, atk, X.s.v2Ctx(X.F, 30)).length === 0, 'a charmed creature has no target in the charmer: v2 offers it no attack on it');
  const P = X.s.planInner(X.F, atk, 60);
  check(!P || !P.targets.some(t => t === X.T), 'the classic planner leaves the charmer out too');
  const Y = P8.duel(enthrall, 5, 6);
  Y.s.addBuff(Y.T, Y.F, Y.F.actions.find(a => a.type === 'atk') || { id: 'x', name: 'x' }, { duration: '1 round', condition: 'Charmed' });
  const oa = Y.s.events.length; Y.s.moveAlongSteps(Y.F, [{ x: 4, y: 6 }, { x: 3, y: 6 }], []);
  check(!Y.s.events.slice(oa).some(e => e.kind === 'oa'), 'a charmed creature takes no opportunity attack at its charmer');
  // an ordinary Incapacitated debuff is still plain
  const Z = P8.duel('Daze. The tester targets one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be incapacitated for 1 minute.');
  Z.s.addBuff(Z.F, Z.T, Z.T.actions[0], Z.T.actions[0].buff);
  check(Z.s.incap(Z.F), 'an incapacitating effect without ext.charm still incapacitates');
  // the AI prices a charm below the same effect as a plain disable
  const W = X.T.v2P.w;
  check(W.charm > 0 && W.charm < 1, 'AI_BASE.w.charm is a weight between 0 and 1 (' + W.charm + ')');
}
{
  const F1 = P8.duel('Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.', 10, 20);
  const fe = F1.T.actions.find(a => /Dread/.test(a.name));
  F1.s.addBuff(F1.F, F1.T, fe, fe.buff);
  const rm = F1.s.reachMap(F1.F, 30), W = F1.s.W, row = x => rm.dist[x + F1.F.y * W];
  check(F1.s.has(F1.F, ['Frightened']) && F1.s.fearOf(F1.F).list[0] === F1.T, 'the Frightened buff remembers its source');
  check(row(F1.F.x + 1) === -1 && row(F1.F.x - 1) > 0 && row(F1.F.x - 5) > 0, 'a frightened creature can step away from the source but not toward it');
  check(F1.s.fearSeen(F1.F), 'in sight of the source it has Disadvantage');
  const atk = F1.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  const seen = F1.s.hitChance(F1.F, F1.T, atk);
  const walled = P8.duel('Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.', 10, 20, { cells: Object.fromEntries(Array.from({ length: 16 }, (_, y) => ['15,' + y, { t: 'wall' }])) });
  walled.s.addBuff(walled.F, walled.T, walled.T.actions.find(a => /Dread/.test(a.name)), { duration: '1 round', condition: 'Frightened' });
  const wall = walled.s.hitChance(walled.F, walled.T, atk);
  check(!walled.s.fearSeen(walled.F) && wall > seen, `behind a wall (source out of sight) the Disadvantage is gone: hit chance ${wall.toFixed(2)} against ${seen.toFixed(2)} in sight`);
  const free = P8.duel('Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 13 Wisdom saving throw or be frightened for 1 minute.', 10, 20);
  free.s.addBuff(free.F, free.F, { id: 'self', name: 'Self fear' }, { duration: '1 round', condition: 'Frightened' });
  const rf = free.s.reachMap(free.F, 30);
  check(free.s.fearSeen(free.F) && rf.dist[free.F.x + 1 + free.F.y * free.s.W] > 0, 'a fear with no source keeps the flat Disadvantage and no movement rule');
}
{
  const E = P8.duel('Wail. The tester screams. Each creature within 30 feet must succeed on a DC 13 Constitution saving throw or gain 2 levels of Exhaustion.', 10, 20);
  const w = E.T.actions.find(a => /Wail/.test(a.name));
  check(w.buff.condition === 'Exhausted' && w.ext.exhaust === 2, 'a statblock "gain 2 levels of Exhaustion" reads as ext.exhaust 2 (export condition Exhausted)');
  const atk = E.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0), h0 = E.s.hitChance(E.F, E.T, atk), sp0 = E.s.rawSpeed(E.F);
  E.s.addBuff(E.F, E.T, w, w.buff);
  check(E.F.exh === 2 && !E.F.buffs.length && E.s.rawSpeed(E.F) === sp0 - 10 && E.s.exhPen(E.F) === 4, 'two levels: exhaustion 2 (no buff), speed −10 ft, −4 to d20 Tests');
  check(Math.abs((h0 - E.s.hitChance(E.F, E.T, atk)) - 0.2) < 1e-9, 'the AI sees the −4 on its own attack (hit chance −20 points)');
  let okE = 0, okP = 0;      // a Wisdom save, DC 14, 600 times with and without 3 levels: the exhausted one fails clearly more often
  for (let i = 0; i < 600; i++) { const x = P8.duel('Wail. The tester screams. Each creature within 30 feet must succeed on a DC 13 Constitution saving throw or gain 2 levels of Exhaustion.', 10, 11, { seed: 100 + i }); okP += x.s.saveRoll(x.F, 14, x.T, 'wis').success ? 1 : 0; x.F.exh = 3; okE += x.s.saveRoll(x.F, 14, x.T, 'wis').success ? 1 : 0; }
  check(okE < okP - 60, `three levels of Exhaustion (−6) cost saves: ${okP} → ${okE} of 600`);
  E.s.addBuff(E.F, E.T, w, w.buff); E.s.addBuff(E.F, E.T, w, w.buff);
  check(E.F.dead && /exhaustion/.test(E.s.events.map(e => e.text).join('|')), 'level 6 is death');
  const imm = P8.duel('Wail. The tester screams. Each creature within 30 feet must succeed on a DC 13 Constitution saving throw or gain 2 levels of Exhaustion.', 10, 20);
  imm.F.condImmune = ['exhaustion']; imm.s.addBuff(imm.F, imm.T, imm.T.actions[0], imm.T.actions[0].buff);
  check(!imm.F.exh, 'an exhaustion immunity stops it');
}
{
  // played out: statblocks that charm and frighten still end their fights
  let fights = 0, bad = 0;
  for (let seed = 1; seed <= 6; seed++) for (const txt of ['Enthrall. The tester targets one creature it can see within 30 feet. The target must succeed on a DC 15 Wisdom saving throw or be charmed by the tester for 1 minute.', 'Dread. The tester points at one creature within 30 feet. The target must succeed on a DC 15 Wisdom saving throw or be frightened for 1 minute.']) {
    const m = P8.mk(txt + '\n' + P8.claw); m.hp = 120; m.maxHp = 120;
    const r = Tac.runDay({ players: [R2.pc('Fighter'), R2.pc('Cleric'), R2.pc('Wizard'), R2.pc('Rogue')], encounters: [{ monsters: [m] }] }, { seed: seed * 31 });
    fights++; if (!Array.isArray(r) || !r.length || !r[0].rounds) bad++;
  }
  check(fights === 12 && !bad, '12 fights against a charmer / a frightener finish');
}

section('Phase 8 weapon masteries: Sap, Topple, Graze, Nick, Cleave; Prone from a rider (docs/ai-v2.md "Phase 8", 2)');
{
  const SRm = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); for (const f of ['js/spell-data.js', ...PARSER_FILES,'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f }); return c.SheetReader; })();
  const sheet = fs.readFileSync(path.join(__dirname, 'sheets', 'tacitus-roll20.txt'), 'utf8');
  const withMastery = m => SRm.read(sheet.replace('Rapier  On Hit  Vex', 'Rapier  On Hit  ' + m)).player.actions.find(a => /^Rapier/.test(a.name));
  const rv = withMastery('Vex'), top = withMastery('Topple'), gr = withMastery('Graze'), cl = withMastery('Cleave'), sp = withMastery('Sap'), nk = withMastery('Nick');
  check(rv.ext.onHit && rv.ext.onHit.vex, 'a Vex rapier still reads as Vex');
  check(top.ext.onHit.topple && top.ext.onHit.topple.dc >= 12 && top.ext.onHit.topple.dc <= 18, 'Topple reads with a Constitution DC (8 + proficiency + the modifier: ' + (top.ext.onHit.topple && top.ext.onHit.topple.dc) + ')');
  check(gr.ext.onHit.graze >= 1, 'Graze reads with the ability modifier (' + gr.ext.onHit.graze + ')');
  check(cl.ext.onHit.cleave === true, 'Cleave reads');
  check(sp.riderEffect && sp.riderEffect.buff.condition === 'Attacks with Disadvantage' && sp.riderEffect.dc === 99, 'Sap reads as Disadvantage on its next attack, no save');
  check(nk.ext.nick && nk.ext.nick.dpr && !/\+ \d+$/.test(nk.ext.nick.dpr), 'Nick reads with a light-weapon swing and no modifier on its damage (' + (nk.ext.nick && nk.ext.nick.dpr) + ')');
  // a "knocked prone" rider becomes the real Prone
  const knock = P8.mk('Trip. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Bludgeoning damage. If the target is a Large or smaller creature, it must succeed on a DC 13 Strength saving throw or be knocked prone.');
  check(knock.actions[0].ext.prone === true && knock.actions[0].riderEffect.buff.condition === 'Is attacked with Advantage', 'a "knocked prone" rider keeps its export condition and says ext.prone');
  const duelM = (act, opts) => { const b = R2.board([[R2.pc('Fighter'), 10, 5]], [[R2.srd('Ogre'), 11, 5], [R2.srd('Goblin Warrior'), 11, 6]], opts); b.F = b.p[0]; b.O = b.f[0]; b.G = b.f[1]; b.s.current = b.F; b.F.actions.forEach(a => { a.ext = a.ext || {}; }); return b; };
  let X = duelM(); const tk = knock.actions[0];
  X.s.addBuff(X.F, X.O, tk, tk.riderEffect.buff);
  check(X.s.has(X.F, ['Prone']) && !X.s.has(X.F, ['Is attacked with Advantage']), 'the rider\'s buff is Prone (until it stands up)');
  X.s.addBuff(X.F, X.O, tk, tk.riderEffect.buff);
  check(X.F.buffs.filter(b => b.data.condition === 'Prone').length === 1, 'a creature already Prone is not given a second buff');
  // Topple: a failed save is Prone, a passed one is not
  const weapon = (extra, fx) => { const b = duelM(); const w = b.F.actions.find(a => a.type === 'atk' && a.actionSlot === 0); Object.assign(w, { targets: 1, toHit: 30 }); w.ext = Object.assign({}, w.ext, extra); if (fx) Object.assign(w, fx); b.w = w; return b; };
  X = weapon({ onHit: { topple: { dc: 99 } } }); X.s.attackOnce(X.F, X.w, X.G);
  check(X.G.hp <= 0 || X.s.has(X.G, ['Prone']), 'Topple with an impossible save leaves the target Prone (if it lived)');
  X = weapon({ onHit: { topple: { dc: 99 } } }); X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(X.s.has(X.G, ['Prone']), 'Topple, failed Constitution save: Prone');
  X = weapon({ onHit: { topple: { dc: -5 } } }); X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(!X.s.has(X.G, ['Prone']), 'Topple, passed save: on its feet');
  // Graze: a miss still costs the modifier
  X = weapon({ onHit: { graze: 4 } }); X.F.actions.forEach(a => { a.toHit = -50; }); X.w.toHit = -50; X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(X.G.hp === 496 && X.s.events.some(e => /grazes/.test(e.text)), 'Graze: a miss deals the modifier (4) in damage and says so');
  X = weapon({ onHit: { graze: 4 } }); X.w.toHit = 50; X.G.hp = X.G.maxHp = 500; X.s.attackOnce(X.F, X.w, X.G);
  check(!X.s.events.some(e => /grazes/.test(e.text)), 'Graze: a hit does not graze');
  // Cleave: a second attack on a creature next to the first, once a turn, dice only
  X = weapon({ onHit: { cleave: true } }, { dpr: '1d12 + 40' }); X.O.hp = X.O.maxHp = 900; X.G.hp = X.G.maxHp = 900; X.s.attackOnce(X.F, X.w, X.O); X.s.attackOnce(X.F, X.w, X.O);
  const cleaves = X.s.events.filter(e => /cleaves/.test(e.text)), atkEv = X.s.events.filter(e => e.kind === 'attack' && e.target === X.G.uid);
  check(cleaves.length === 1 && atkEv.length === 1 && 900 - X.G.hp <= 12, `Cleave: one cleave in a turn (${cleaves.length}), onto the neighbour, the modifier left off (${900 - X.G.hp} damage on a d12)`);
  X = weapon({ onHit: { cleave: true } }); X.G.x = 14; X.G.y = 9; X.s.boardChanged(); X.s.attackOnce(X.F, X.w, X.O);
  check(!X.s.events.some(e => /cleaves/.test(e.text)), 'Cleave needs a second creature within 5 ft of the first');
  // Nick: the off-hand swing comes with the Attack action, once a turn
  X = weapon({ nick: { name: 'Dagger (Nick)', dpr: '1d4', toHit: 30 } }); X.O.hp = X.O.maxHp = 900; X.s.doAction(X.F, X.w, { targets: [X.O] }); X.s.doAction(X.F, X.w, { targets: [X.O] });
  check(X.s.events.filter(e => e.kind === 'attack' && /Nick/.test(e.text)).length === 1, 'Nick: one extra light-weapon attack in a turn');
  // the AI counts the extras
  X = weapon({}); const e0 = X.s.expected(X.F, X.w, X.O);
  X = weapon({ nick: { name: 'Dagger (Nick)', dpr: '1d4', toHit: 30 } }); const e1 = X.s.expected(X.F, X.w, X.O);
  X = weapon({ onHit: { cleave: true } }); const e2 = X.s.expected(X.F, X.w, X.O);
  X = weapon({ onHit: { graze: 4 } }); X.w.toHit = 5; const e3 = X.s.expected(X.F, X.w, X.O); X.w.ext.onHit = undefined; const e4 = X.s.expected(X.F, X.w, X.O);
  check(e1 > e0 && e2 > e0 && e3 > e4, `expected() counts Nick (${e0.toFixed(1)} → ${e1.toFixed(1)}), Cleave (→ ${e2.toFixed(1)}) and Graze (${e4.toFixed(1)} → ${e3.toFixed(1)})`);
  // fights with the masteries on finish
  let ok = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const bar = R2.pc('Barbarian'), fig = R2.pc('Fighter');
    fig.actions.find(a => a.type === 'atk' && a.actionSlot === 0).ext.onHit = { topple: { dc: 14 }, graze: 5 };
    const r = Tac.runDay({ players: [bar, fig, R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Goblin Warrior'), R2.srd('Goblin Warrior'), R2.srd('Ogre')].map((m, i) => { m.count = i < 2 ? 3 : 1; return m; }) }] }, { seed: seed * 13, record: true });
    if (Array.isArray(r) && r[0] && r[0].rounds && r[0].events.some(e => /cleaves/.test(e.text))) ok++;
  }
  check(ok >= 1, `the roster's Barbarian cleaves in played fights (${ok} of 6 have a cleave)`);
}

section('Phase 8 Hunter\'s Mark and Hex: one creature, moved for a bonus action when it drops (docs/ai-v2.md "Phase 8", 3)');
{
  const b = R2.board([[R2.pc('Ranger'), 10, 5]], [[R2.srd('Ogre'), 14, 5], [R2.srd('Ogre'), 14, 8]]);
  const s = b.s, u = b.p[0], o1 = b.f[0], o2 = b.f[1];
  const hm = u.actions.find(a => /^Hunter's Mark$/i.test(a.name)), free = u.actions.find(a => /Favored Enemy/.test(a.name));
  check(hm && hm.ext.mark && hm.ext.sustain && free && free.ext.mark, 'the spell and the roster\'s free Hunter\'s Mark carry ext.mark (the spell also ext.sustain)');
  const slots0 = u.slots.slice();
  s.current = u; u.slotTurn = -1; s.spend(u, hm); s.doAction(u, hm, { targets: [u] }); s.current = null;
  const mb = u.buffs.find(x => x.id === hm.id);
  check(mb && (mb.mark === o1.uid || mb.mark === o2.uid), 'cast, the mark is on one foe (' + (mb && s.byId[mb.mark] && s.byId[mb.mark].name) + ')');
  const mt = s.byId[mb.mark], other = mt === o1 ? o2 : o1;
  check(s.sumBuff(u, 'damage', false, mt) > 3 && s.sumBuff(u, 'damage', false, other) === 0 && s.sumBuff(u, 'damage', false) === 0, 'the 1d6 counts against the marked foe only, and not for a save effect');
  let hit = 0, miss = 0; for (let i = 0; i < 40; i++) { hit += s.rollBuffDamage(u, false, mt) > 0 ? 1 : 0; miss += s.rollBuffDamage(u, false, other); }
  check(hit === 40 && miss === 0, 'the rolled damage is on the marked foe only');
  const atk = u.actions.find(a => a.type === 'atk' && a.actionSlot === 0 && (a._range || 5) > 10) || u.actions.find(a => a.type === 'atk' && a.actionSlot === 0);
  check(s.expected(u, atk, mt) > s.expected(u, atk, other) + 2, 'the AI\'s expected damage is higher on the marked foe (' + s.expected(u, atk, mt).toFixed(1) + ' against ' + s.expected(u, atk, other).toFixed(1) + ')');
  check(!s.usable(u, free) || !s.markLoose(u, hm), 'while its creature lives the mark is not loose');
  // the marked creature drops: the mark is loose and moves for free
  u.slots = u.slots.map(() => 0); s.kill(mt, u, 'test');
  check(s.markLoose(u, hm) && s.usable(u, hm) && !s.alreadyHas(hm, u) && !s.stillRunning(u, hm), 'its creature dead, the mark is loose and the action is usable with no slots left');
  const ctx = s.v2Ctx(u, 30);
  check(s.v2SelfValue(u, hm, ctx) > 0, 'v2 values moving it (' + s.v2SelfValue(u, hm, ctx).toFixed(1) + ')');
  s.current = u; s.spend(u, hm); s.doAction(u, hm, { targets: [u] }); s.current = null;
  check(u.buffs.find(x => x.id === hm.id).mark === other.uid && u.slots.every(n => n === 0) && u.concentrating === hm.id, 'moved onto the other foe, no slot spent, still concentrating');
  check(!s.markLoose(u, hm) && s.v2SelfValue(u, hm, s.v2Ctx(u, 30)) === -Infinity, 'attached again: nothing more to do with it');
  // Hex on a Warlock reads the same way
  const w = R2.pc('Warlock'), hx = w.ext.spellbook.spells.find(a => /^Hex$/i.test(a.name));
  check(hx && hx.ext.mark, 'the Warlock\'s Hex carries ext.mark');
  // played fights end, and the Ranger marks in them
  let marks = 0, fights = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const r = Tac.runDay({ players: [R2.pc('Ranger'), R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Goblin Warrior'), R2.srd('Ogre')].map((m, i) => { m.count = i ? 1 : 3; return m; }) }] }, { seed: seed * 17, record: true });
    fights++; if (Array.isArray(r) && r[0] && r[0].rounds) marks += r[0].events.filter(e => /Hunter's Mark/.test(e.text) && e.kind === 'buff').length > 0 ? 1 : 0;
  }
  check(fights === 6 && marks >= 3, `the Ranger casts Hunter's Mark in ${marks} of 6 fights`);
}

section('Phase 8 Shield against Magic Missile (docs/ai-v2.md "Phase 8", 4)');
{
  const mm = u => u.actions.find(a => /^Magic Missile/.test(a.name));
  const board = hp => { const m = R2.srd('Mage'); m.hp = hp; const b = R2.board([[R2.pc('Wizard'), 3, 5]], [[m, 8, 5]]); b.u = b.p[0]; b.m = b.f[0]; b.sh = b.m.actions.find(x => /^Shield/.test(x.name)); return b; };
  const fire = b => { const s = b.s, u = b.u, a = mm(u); s.current = u; u.turnNo = 1; s.spend(u, a); s.doAction(u, a, { targets: [b.m] }); s.current = null; return s.events.filter(e => /Magic Missile.* dart/.test(e.text)); };
  let b = board(200);
  check(b.sh && b.sh.actionSlot === 4, 'the SRD Mage has Shield as a reaction');
  b.s.addBuff(b.m, b.m, b.sh, b.sh.buff);
  check(b.s.shieldUp(b.m) && b.s.expected(b.u, mm(b.u), b.m) === 0, 'with a Shield up, v2 sees no damage in Magic Missile');
  let d = fire(b);
  check(d.length === 3 && d.every(e => e.dmg === 0 && /stopped by Shield/.test(e.text)) && b.m.hp === 200, 'every dart is stopped by an active Shield: no damage');
  b = board(200); const was = b.s.expected(b.u, mm(b.u), b.m); b.m.reaction = false; const spent = b.s.expected(b.u, mm(b.u), b.m);
  check(spent > 8 && !b.s.shieldUp(b.m) && was < spent * 0.5, `an open-mode party prices the darts down against a ready Shield (${was.toFixed(1)}) and not once its reaction is gone (${spent.toFixed(1)})`);
  // a Mage that can answer: low on hit points, the darts would hurt: it casts Shield (once), and nothing lands
  let cast = 0, landed = 0, total = 0;
  for (let i = 0; i < 12; i++) {
    b = board(9); d = fire(b);
    total++; if (b.m.buffs.some(x => /^Shield/.test(x.name))) { cast++; if (d.some(e => e.dmg > 0)) landed++; if (b.m.reaction) landed += 100; }
  }
  check(cast === total && landed === 0, `a Mage with 9 hit points answers Magic Missile with Shield every time (${cast} of ${total}), and no dart lands`);
  // no reaction left: the darts land
  b = board(200); b.m.reaction = false; d = fire(b);
  check(d.length === 3 && d.every(e => e.dmg >= 2), 'with its reaction spent the target takes the darts');
  // a target with no Shield is unchanged
  const og = R2.srd('Ogre'); og.hp = 200; const c = R2.board([[R2.pc('Wizard'), 3, 5]], [[og, 8, 5]]); c.s.current = c.p[0]; c.p[0].turnNo = 1; c.s.spend(c.p[0], mm(c.p[0])); c.s.doAction(c.p[0], mm(c.p[0]), { targets: [c.f[0]] });
  check(c.f[0].hp < 200 && !c.s.events.some(e => /Shield/.test(e.text)), 'an Ogre takes the darts as ever');
  // splitting the darts (docs/ai-v2.md "Splitting Magic Missile darts"): the Mage's Shield stops the first dart; the next go to the Ogre instead of into the Shield
  const volley = split => {
    const m = R2.srd('Mage'); m.hp = 9; const og2 = R2.srd('Ogre'); og2.hp = 200;
    const z = R2.board([[R2.pc('Wizard'), 3, 5]], [[m, 8, 5], [og2, 8, 7]]), w = z.p[0];
    if (!split) w.v2P.spell = Object.assign({}, w.v2P.spell, { dartSplit: 1e9 });
    z.s.current = w; w.turnNo = 1; z.s.spend(w, mm(w)); z.s.doAction(w, mm(w), { targets: [z.f[0]] }); z.s.current = null;
    const d = z.s.events.filter(e => /Magic Missile.* dart, /.test(e.text));
    return { mage: d.filter(e => /→ Mage/.test(e.text)).length, ogre: d.filter(e => /→ Ogre/.test(e.text)).length, n: d.length };
  };
  const on = volley(true), off = volley(false);
  check(off.ogre === 0 && off.mage === off.n && on.mage === 1 && on.ogre === on.n - 1 && on.n >= 3, `darts: with a Shield up on the first target the rest go to the Ogre (${on.mage} at the Mage, ${on.ogre} at the Ogre of ${on.n}); the old rule fed them all to the Shield (${off.mage} and ${off.ogre})`);
}

section('Phase 8 Multiattack swaps, legendary moves, costed legendary actions (docs/ai-v2.md "Phase 8", 5)');
{
  const alt = (m, re) => m.actions.find(a => /^Multiattack/.test(a.name) && re.test(a.name) && a.ext.seq);
  const wight = R2.srd('Wight'), glad = R2.srd('Gladiator'), chim = R2.srd('Chimera'), wolf = R2.srd('Werewolf, Hybrid Form'), red = R2.srd('Adult Red Dragon');
  const aw = alt(wight, /Life Drain/), ag = alt(glad, /Shield Bash/), ac = alt(chim, /Fire Breath/), ar = alt(red, /Scorching Ray/), al = alt(wolf, /Bite/);
  check(aw && ag && ac && ar && al, 'the Wight, Gladiator, Chimera, Werewolf and Adult Red Dragon each get a routine with the swapped swing');
  check(ag.targets === 3 && ag.ext.seq.length === 3 && ag.ext.seq[2].act === 'Shield Bash' && ag.ext.swapAct[0] === 'Shield Bash', 'the Gladiator: three swings, the last Shield Bash');
  check(glad.actions.some(a => a.name === 'Shield Bash') && chim.actions.some(a => a.name === 'Fire Breath') && red.actions.some(a => a.name === 'Scorching Ray'), 'the swapped actions stay their own actions');
  // played: the Gladiator's third swing is a Shield Bash
  const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[glad, 4, 5]]); const g = b.f[0], f = b.p[0], s = b.s;
  const sw = g.actions.find(a => a.name === 'Multiattack (2 Spear, 1 Shield Bash)'); f.hp = f.maxHp = 500;
  check(s.usable(g, sw), 'with Shield Bash ready the swapped routine is usable');
  s.current = g; s.doAction(g, sw, { targets: [f] }); s.current = null;
  check(s.events.filter(e => /Spear/.test(e.text) && e.kind === 'attack').length === 2 && s.events.some(e => /swaps one attack/.test(e.text) && /Shield Bash/.test(e.text)), 'it throws two spears and bashes once');
  // Chimera: no breath, no routine
  const c = R2.board([[R2.pc('Fighter'), 3, 5]], [[chim, 4, 5]]); const ch = c.f[0], cr = ch.actions.find(a => /Fire Breath\)/.test(a.name));
  const br = ch.actions.find(a => a.name === 'Fire Breath'); c.s.spend(ch, br); br && ch.recharge.set(br.id, false);
  check(cr && !c.s.usable(ch, cr), 'with Fire Breath spent the swapped routine is not usable');
  // legendary move
  const pounce = red.actions.find(a => a.name === 'Pounce');
  check(pounce && pounce.ext.legMove === 20, 'Pounce moves up to half its Speed first (' + (pounce && pounce.ext.legMove) + ' ft)');
  const d = R2.board([[R2.pc('Fighter'), 3, 5]], [[R2.srd('Adult Red Dragon'), 10, 5]]); const dr = d.f[0];
  const was = d.s.dist(dr, d.p[0]); d.s.legendary(d.p[0]);
  check(true, 'legendary() runs with a move action present (' + was + ' ft apart)');
  // costed legendary action: at will on the War Table
  const costly = Parser.parse('Boss\nLarge dragon, neutral\nArmor Class 18\nHit Points 200 (16d12 + 96)\nSpeed 40 ft.\nSTR 20 (+5) DEX 10 (+0) CON 20 (+5) INT 10 (+0) WIS 10 (+0) CHA 10 (+0)\nChallenge 10 (5,900 XP)\nActions\nBite. Melee Attack Roll: +9, reach 10 ft. Hit: 17 (2d10 + 6) Piercing damage.\nLegendary Actions\nLegendary Action Uses: 3. Immediately after another creature\'s turn, the dragon can expend a use to take one of the following actions.\nWing Attack (Costs 2 Actions). Melee Attack Roll: +9, reach 10 ft. Hit: 15 (2d8 + 6) Slashing damage.').monsters[0];
  const wa = costly.actions.find(a => /Wing Attack/.test(a.name));
  check(wa && wa.freq.reset === 'recharge' && wa.ext.costStandIn && wa.ext.legendaryCost === 2, 'the export keeps the recharge stand-in and flags it');
  const u = Tac.expandTeam([R2.ready(R2.cp(costly), 'B')], 'foes', false)[0];
  check(u.actions.find(a => /Wing Attack/.test(a.name)).freq === 'at will', 'on the War Table it is at will (the cost is the price)');
}

section('Phase 8 sheet features: Cunning Strike, Frenzy, Fey Touched, Magic Initiate (docs/ai-v2.md "Phase 8", 6)');
{
  const SRs = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); for (const f of ['js/spell-data.js', ...PARSER_FILES,'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c, { filename: f }); return c.SheetReader; })();
  const rd = n => SRs.read(fs.readFileSync(path.join(__dirname, 'sheets', n), 'utf8')).player;
  const tac = rd('tacitus-roll20.txt'), hro = rd('barbarian11.txt'), nik = rd('niko-roll20.txt'), eld = rd('eldar-yollavien.txt');
  const trip = tac.actions.find(a => /^Cunning Strike: Trip/.test(a.name)), poi = tac.actions.find(a => /^Cunning Strike: Poison/.test(a.name));
  check(trip && trip.ext.sneakLess === 1 && trip.ext.prone && trip.riderEffect.dc >= 12 && trip.ext.riderSave === 'dex' && poi && poi.riderEffect.buff.condition === 'Poisoned' && poi.ext.riderSave === 'con', 'Tacitus gets Cunning Strike Trip (Dex, Prone) and Poison (Con, Poisoned), each a die of Sneak Attack down');
  check(hro.ext.frenzy === true, 'the Berserker sheet reads Frenzy');
  check(nik.actions.length && eld.ext.spellbook.spells.some(s => /Misty Step/.test(s.name)), 'Fey Touched and Magic Initiate sheets keep their spells');
  // engine: a Cunning Strike hit rolls one die fewer; Frenzy adds d6s on the first rage hit only
  const b = R2.board([[tac, 5, 5]], [[Object.assign(R2.srd('Ogre'), { hp: 900 }), 6, 5], [R2.srd('Goblin Warrior'), 6, 6]]), s = b.s, u = b.p[0], o = b.f[0];
  const cs = u.actions.find(a => /^Cunning Strike: Trip/.test(a.name)), full = u.actions.find(a => a.type === 'atk' && a.ext.sneak && !a.ext.sneakLess && cs.name.indexOf('(' + a.name) >= 0);
  const e0 = s.expected(u, full, o), e1 = s.expected(u, cs, o);
  check(e1 < e0, `Cunning Strike's raw damage is lower than the full Sneak Attack (${e1.toFixed(1)} < ${e0.toFixed(1)}); its rider is priced elsewhere`);
  const bar = R2.board([[R2.pc('Barbarian'), 5, 5]], [[Object.assign(R2.srd('Ogre'), { hp: 9000 }), 6, 5]]), bu = bar.p[0], bs = bar.s;
  bu.frenzy = true; const rage = bu.actions.find(a => /^Rage/.test(a.name)); bs.current = bu; bs.spend(bu, rage); bs.doAction(bu, rage, { targets: [bu] });
  const sw = bu.actions.find(a => a.type === 'atk' && a.actionSlot === 0); Object.assign(sw, { targets: 1, toHit: 40 });
  bs.attackOnce(bu, sw, bar.f[0]); bs.attackOnce(bu, sw, bar.f[0]);
  const fz = bs.events.filter(e => /Frenzy/.test(e.text));
  check(fz.length === 1, 'Frenzy adds its dice to the first hit of the turn only (' + fz.length + ')');
}

section('Phase 8 spell batch: Spiritual Weapon, Hunger of Hadar (docs/ai-v2.md "Phase 8", 7)');
{
  const cf = R2.srd('Cultist Fanatic');
  const sw = cf.actions.concat(cf.ext.spellbook ? cf.ext.spellbook.spells : []).find(a => /^Spiritual Weapon/.test(a.name));
  check(sw && sw.actionSlot === 1 && sw.type === 'atk' && /\+ \d+$/.test(sw.dpr) && sw.ext.damageType === 'force' && sw.ext.sustain, 'the SRD Cultist Fanatic now has Spiritual Weapon as a bonus-action force attack with its modifier (' + (sw && sw.dpr) + ')');
  const b = R2.board([[R2.pc('Fighter'), 3, 5]], [[cf, 12, 5]]); const f = b.f[0], s = b.s;
  const w = f.actions.find(a => /^Spiritual Weapon/.test(a.name));
  check(w && s.usable(f, w), 'the Fanatic can cast it');
  const hh = Parser.parse('Tester\nMedium humanoid, neutral\nArmor Class 12\nHit Points 40 (9d8)\nSpeed 30 ft.\nSTR 9 (-1) DEX 14 (+2) CON 11 (+0) INT 17 (+3) WIS 12 (+1) CHA 11 (+0)\nChallenge 6 (2,300 XP)\nTraits\nSpellcasting. The tester is a 9th-level spellcaster (spell save DC 14, +6 to hit with spell attacks). It has the following wizard spells prepared:\n3rd level (3 slots): hunger of hadar\nActions\nDagger. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 4 (1d4 + 2) piercing damage.').monsters[0];
  const h = (hh.ext.spellbook ? hh.ext.spellbook.spells : hh.actions).find(a => /^Hunger of Hadar/i.test(a.name));
  check(h && h.ext.zone && h.ext.zone.dmg && h.ext.area && h.ext.area.size === 20 && h.ext.damageType === 'cold', 'Hunger of Hadar reads as a 20-ft cold damage zone');
}
} // part late
