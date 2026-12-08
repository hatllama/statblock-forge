/* Ruggero Minuzzi (part custom): commanders, formation, luck (docs/custom-mechanics.md G, docs/ai-v2.md "Ruggero Minuzzi"). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');
const { R2 } = require('./lib-builders.js');

if (part('custom')) {
section('Ruggero Minuzzi: Orders, Formation, Not in the Book, the repeat hit, The Copper, Nimbleness (docs/custom-mechanics.md G)');
{
  // ---- the reading ----
  const P0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'ruggero.txt'), 'utf8')), G0 = P0.monsters[0], notes = (G0._notes || []).join(' | ');
  const act = re => G0.actions.find(a => re.test(a.name)), tr = n => (G0.ext.traits || []).filter(t => t.name === n);
  const ma = act(/^Multiattack/), ord = act(/^Orders$/), cop = act(/^The Copper$/);
  check(ma && ma.targets === 3 && ma.dpr === '2d10 + 4' && ma.toHit === 8 && ma.ext.weapon === 'The Standing Order' && JSON.stringify(ma.ext.req) === '[{"noFlag":"Not in the Book"}]',
    'Multiattack: three Standing Order swings of 2d10 + 4 (the repeat-hit 2d8 is no longer on every swing), the weapon\'s name for its trait words, and Not in the Book\'s gate: ' + JSON.stringify(ma));
  const rh = tr('The Standing Order (repeat hit)')[0];
  check(rh && rh.when === 'onHit' && JSON.stringify(rh.if) === '[{"weapon":"The Standing Order"},{"hitBefore":true}]' && JSON.stringify(rh.do) === '[{"extraDamage":{"dice":"2d8","type":"piercing"}}]',
    'the repeat hit: an onHit trait behind hitBefore, +2d8 piercing: ' + JSON.stringify(rh));
  check(ord && ord.actionSlot === 1 && ord.ext.wtOnly && JSON.stringify(ord.ext.order) === '{"range":60,"hear":"hear","modes":[{"kind":"move","name":"Advance","frac":0.5,"noOA":true},{"kind":"strike","name":"Fire"},{"kind":"ac","name":"Hold","n":2}]}' &&
    JSON.stringify(ord.ext.req) === '[{"noFlag":"Not in the Book"}]', 'Orders: a bonus action with three modes read from the bullets (half speed without OAs, a reaction attack, +2 AC), gated by Not in the Book: ' + JSON.stringify(ord && ord.ext));
  check(cop && cop.actionSlot === 4 && cop.freq === '1/day' && cop.ext.coin.die === 20 && cop.ext.coin.on === 'even' && cop.ext.coin.heads.miss && cop.ext.coin.tails.buff.condition === 'Attacks with Advantage' && cop.ext.coin.tails.lasts === 'next',
    'The Copper: a 1/day reaction, a d20 for even (the attack misses) or odd (advantage on its next attack roll until the end of its next turn): ' + JSON.stringify(cop && cop.ext.coin));
  const fm = tr('Formation')[0], nb = tr('Not in the Book');
  check(fm && fm.when === 'passive' && JSON.stringify(fm.if) === '[{"allyWithin":5}]' && JSON.stringify(fm.do) === '[{"ac":2}]', 'Formation: a passive +2 AC while an ally is within 5 ft: ' + JSON.stringify(fm));
  check(nb.length === 2 && nb[0].when === 'fightStart' && JSON.stringify(nb[0].if) === '[{"surprised":true}]' && nb[1].when === 'onDamaged' && JSON.stringify(nb[1].if) === '[{"any":[{"srcUnseen":true},{"newAbility":true}]}]' &&
    nb.every(t => t.once === 'fight' && JSON.stringify(t.do) === '[{"flag":{"name":"Not in the Book","lasts":"next"}}]'), 'Not in the Book: surprised at the start, or the first unseen or new damage, flags it until the end of its next turn: ' + JSON.stringify(nb));
  check(G0.ext.nimble === true && /Second Reading.*read as The Standing Order/.test(notes), 'Nimbleness is ext.nimble; "Second Reading" names nothing and is read as its weapon attack, with a note');
  check(Tac.validateTraits(G0.ext, G0.actions).length === 0, 'every trait the parser wrote validates: ' + Tac.validateTraits(G0.ext, G0.actions).join(' | '));
  check(Tac.validateTraits({ traits: [{ name: 'x', when: 'passive', do: [{ damage: { dice: '1d6' } }] }] }).length > 0 && Tac.validateTraits({ traits: [{ name: 'x', when: 'passive', if: [{ allyWithin: 5 }], do: [{ ac: 1 }] }] }).length === 0,
    'the passive trigger takes only ac; ac is a passive word');

  // ---- the rules on a hand-set board ----
  const rug = () => R2.file('ruggero.txt'), tough = () => R2.srd('Tough');
  {
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 20, 5]], [[rug(), 8, 5], [tough(), 9, 5]]);
    const g = f[0], t = f[1];
    check(s.ac(g) === 19, 'Formation: AC 17 + 2 with the Tough beside it, ' + s.ac(g));
    t.x = 14; s.boardChanged();
    check(s.ac(g) === 17, 'and 17 once the Tough stands 30 ft off, ' + s.ac(g));
    // Not in the Book: surprised at the fight's start
    s.surprised = { party: false, foes: true }; g.turnNo = 0;
    s.traitRun(g, 'fightStart', {});
    const mA = g.actions.find(a => /^Multiattack/.test(a.name)), oA = g.actions.find(a => a.ext && a.ext.order);
    check(!s.usable(g, mA) && !s.usable(g, oA), 'surprised: no Orders and no Standing Order attacks');
    g.turnNo = 1; s.tFlagsEnd(g);
    check(s.usable(g, mA) && s.usable(g, oA), 'both back at the end of its next turn');
  }
  {
    // damage from a new ability (a spell) flags it once a fight; a plain weapon swing doesn't; an attacker it cannot see does
    const { s, p, f } = R2.board([[R2.pc('Wizard'), 12, 5], [R2.pc('Fighter'), 9, 5]], [[rug(), 8, 5]]);
    const g = f[0], wiz = p[0], fig = p[1];
    s.tNearSetup(); g.turnNo = 3;
    const sword = fig.actions.find(a => a.type === 'atk' && !a.useSaves && !a._spell);
    s.damage(fig, g, 5, { attack: true, a: sword, type: 'slashing' });
    check(!(g.tFlags && g.tFlags['Not in the Book']), 'a sword it has never seen is no "ability": no flag');
    const bolt = wiz.actions.find(a => a._spell);
    s.damage(wiz, g, 5, { a: bolt, type: 'fire' });
    check(g.tFlags && g.tFlags['Not in the Book'] && g.tFlags['Not in the Book'].until === 4, 'a spell it has not seen: the flag, until the end of its next turn: ' + JSON.stringify(g.tFlags));
    g.tFlags = null;
    s.damage(wiz, g, 5, { a: bolt, type: 'fire' });
    check(!(g.tFlags && g.tFlags['Not in the Book']), 'once a fight');
    // a watcher that saw the ability: not new any more
    const { s: s2, p: p2, f: f2 } = R2.board([[R2.pc('Wizard'), 12, 5]], [[rug(), 8, 5]]);
    s2.tNearSetup(); const b2 = p2[0].actions.find(a => a._spell);
    s2.tSaw(p2[0], b2);
    s2.damage(p2[0], f2[0], 5, { a: b2, type: 'fire' });
    check(!(f2[0].tFlags && f2[0].tFlags['Not in the Book']), 'a spell it saw cast before is not new');
    // unseen: an invisible attacker
    const { s: s3, p: p3, f: f3 } = R2.board([[R2.pc('Fighter'), 9, 5]], [[rug(), 8, 5]]);
    s3.tNearSetup();
    s3.damage(p3[0], f3[0], 5, { attack: true, a: p3[0].actions.find(a => a.type === 'atk'), unseen: true, type: 'slashing' });
    check(f3[0].tFlags && f3[0].tFlags['Not in the Book'], 'damage from a creature it could not see: the flag');
  }
  {
    // the repeat hit: only the second hit on one target in a turn, and the AI counts the hits after the first
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 12, 5]], [[rug(), 8, 5]]);
    const g = f[0], fig = p[0], mA = g.actions.find(a => /^Multiattack/.test(a.name));
    const t = g.traits.onHit[0];
    check(s.tCond(g, t.if, { a: mA, tgt: fig, nth: 1 }) === false && s.tCond(g, t.if, { a: mA, tgt: fig, nth: 2 }) === true, 'hitBefore: the first hit no, the second yes (the Multiattack is the weapon)');
    const e3 = s.expected(g, mA, fig), plain = s.expected(g, Object.assign({}, mA, { ext: Object.assign({}, mA.ext, { weapon: 'none' }) }), fig);
    const pH = s.hitChance(g, fig, mA), extra = 3 * pH - (1 - Math.pow(1 - pH, 3));
    check(e3 > plain && Math.abs((e3 - plain) - extra * 9) < 1.5, `expected: the hits after the first × 2d8 (${(e3 - plain).toFixed(2)} ≈ ${(extra * 9).toFixed(2)})`);
  }
  {
    // Orders on the board: each mode, and an ally that can't hear
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 11, 5]], [[rug(), 6, 5], [tough(), 10, 5]]);
    const g = f[0], t = f[1], fig = p[0], oA = g.actions.find(a => a.ext && a.ext.order);
    s.current = g;
    const ac0 = s.ac(t);
    s.doAction(g, oA, { targets: [t], order: { kind: 'ac' } });
    check(s.ac(t) === ac0 + 2, 'Hold: +2 AC on the Tough, ' + ac0 + ' → ' + s.ac(t));
    const mace = s.orderWeapons(t).find(w => (w._range || 5) <= 5);
    const n0 = s.events.length;
    s.doAction(g, oA, { targets: [t], order: { kind: 'strike', w: mace.id, t: fig.uid } });
    check(t.reaction === false && s.events.slice(n0).some(e => e.kind === 'attack' && /Fire \(Orders\)/.test(e.text)), 'Fire: the Tough attacks with its reaction');
    const fr = fig.reaction, x0 = t.x;
    t.reaction = true;
    s.doAction(g, oA, { targets: [t], order: { kind: 'move', x: 8, y: 7 } });
    check(t.x === 8 && t.y === 7 && fig.reaction === fr && !s.events.slice(n0).some(e => e.kind === 'oa'), 'Advance: it leaves the Fighter\'s reach without an opportunity attack');
    s.addBuff(t, t, { id: 'deaf', name: 'Deaf' }, { duration: '1 minute', condition: 'Deafened' });
    check(!s.orderHears(g, t, oA), 'a Deafened ally cannot hear an order');
    check(!s.orderHears(g, fig, oA), 'a foe takes no orders');
  }
  {
    // the AI: an order is offered when it is worth something (here: a Tough beside a foe, its reaction free)
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 11, 5]], [[rug(), 4, 5], [tough(), 10, 5]]);
    const g = f[0], oA = g.actions.find(a => a.ext && a.ext.order);
    const b = s.v2OrderBest(g, oA, s.v2Ctx(g, 0));
    check(b && b.o === f[1] && b.v > 0, 'v2OrderBest: an order to the Tough is worth something: ' + JSON.stringify(b && { kind: b.pick.kind, v: b.v }));
    const bonus = s.v2Bonus(g, 'post', null);
    check(bonus && bonus.a === oA, 'v2Bonus offers Orders as its bonus action');
  }
  {
    // Nimbleness: through a larger foe's square in a corridor
    const cells = {};
    for (let x = 0; x < 30; x++) { cells[x + ',4'] = { t: 'wall' }; cells[x + ',6'] = { t: 'wall' }; }
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 8, 5]], [[rug(), 6, 5]], { cells });
    const g = f[0], at = (x, y) => s.reachMapRaw(g, 25).dist[x + y * s.W];
    check(at(10, 5) > 0, 'nimble: it moves through the Medium Fighter\'s square');
    g.nimble = false;
    check(!(at(10, 5) > 0), 'without it the Fighter blocks the corridor');
  }
  {
    // The Copper's d20: heads on an even roll, about half the time, the roll kept for the log
    const s = new Tac.Sim({ seed: 9 }), c = { die: 20, on: 'even' };
    let heads = 0, ok = 0;
    for (let i = 0; i < 2000; i++) { const h = s.coinHeads(c); if (h) heads++; if (h === (s.coinRoll % 2 === 0) && s.coinRoll >= 1 && s.coinRoll <= 20) ok++; }
    check(ok === 2000 && heads > 900 && heads < 1100, 'a d20 for even: heads matches the roll, ' + heads + '/2000');
  }

  // ---- AI-played fights: every piece seen, the rules hold ----
  const D = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS;', c); return c; })();
  const seen = {}, see = k => { seen[k] = (seen[k] || 0) + 1; };
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  let flaggedActs = 0;
  for (const layout of [null, walled]) for (let i = 0; i < 6; i++) {
    const res = Tac.runDay({ players: R2.cp(D.PP), encounters: [{ monsters: [rug(), Object.assign(tough(), { count: 2 })] }] }, { seed: 900 + i * 7919, record: true, layouts: layout ? { 0: layout } : undefined, know: i % 3 === 1 ? { party: 'blind' } : i % 3 === 2 ? { party: 'learn' } : undefined });
    for (const r of res) scanRules(r, layout, acc);
    let flagged = false;
    for (const e of res[0].events) {
      const t = e.text || '';
      if (e.kind === 'order') see('order ' + (t.match(/: (Advance|Fire|Hold) \(/) || [, '?'])[1]);
      if (/repeat hit/.test(t)) see('repeat hit');
      if (/uses The Copper: d20 rolls/.test(t)) see('copper');
      if (/vs AC 19\b/.test(t) && /→ Ruggero/.test(t)) see('formation');
      if (/Not in the Book until the end of its next turn/.test(t)) { see('shaken'); flagged = true; }
      if (/no longer Not in the Book/.test(t)) flagged = false;
      if (flagged && (e.kind === 'order' || (e.kind === 'attack' && /^Ruggero/.test(t)))) flaggedActs++;
    }
  }
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.incapActs === 0, 'twelve fights: no wall, sight, dead or incapacitated violations: ' + JSON.stringify(acc));
  check(flaggedActs === 0, 'no Orders and no Standing Order attack while Not in the Book is up');
  check(['order Fire', 'order Hold', 'repeat hit', 'copper', 'shaken'].every(k => seen[k] > 0), 'every piece shows up in play: ' + JSON.stringify(seen));
}

} // part custom
