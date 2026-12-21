/* Violana Minuzzi (part custom): held attacks, a bolt chosen per attack, swapped swings, free moves, coins called after the action
   (docs/ai-v2.md "Violana Minuzzi: held attacks, per-attack choices, free moves", docs/custom-mechanics.md K). Thornwick Ashbough says the same
   things in other words and numbers: the readers go by what a statblock says. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, Tac, Parser, check, section, part } = require('./harness.js');
const { walled, scanRules } = require('./lib-rules.js');
const { R2 } = require('./lib-builders.js');

if (part('custom')) {
section('Violana Minuzzi: held attacks, bolts, Pistol Whip, Pull Back, Give, Testa o Croce (docs/custom-mechanics.md K)');
{
  // ---- the reading ----
  const V0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'violana.txt'), 'utf8')).monsters[0], notes = V0._notes || [];
  const act = re => V0.actions.find(a => re.test(a.name)), tr = n => (V0.ext.traits || []).find(t => t.name === n);
  const ma = act(/^Multiattack/), pw = act(/^Pistol Whip$/), testa = act(/\(Testa\)$/), croce = act(/\(Croce\)$/), give = act(/^Give$/);
  check(ma && ma.name === 'Multiattack (4 Le Gemelle)' && ma.targets === 4 && ma.dpr === '1d6 + 7' && ma.toHit === 11 && ma.ext.range === 30 && ma.ext.longRange === 120 && ma.ext.weapon === 'Le Gemelle',
    'Multiattack: four Le Gemelle shots, +11, 1d6 + 7, range 30/120, the weapon named for its words: ' + JSON.stringify(ma && ma.ext));
  check(ma && JSON.stringify(ma.ext.pick) === '[{"name":"Hobble","onHit":{"slow":10,"slowCap":20,"slowLasts":"endNext"}},{"name":"Vein","critOn":19}]',
    'a bolt for each attack: Hobble (speed −10 ft to the end of its next turn, stacking to 20) or Vein (crits on 19-20): ' + JSON.stringify(ma && ma.ext.pick));
  const H = ma && ma.ext.heldShot;
  check(H && H.weapon === 'Le Gemelle' && H.within === 30 && JSON.stringify(H.on) === '["move","attack","spell","object"]' && H.sees && H.adv && H.react === false && H.noDodge &&
    H.lasts === 'startNext' && H.max === 4 && JSON.stringify(H.far) === '{"ft":15,"dice":"2d6","type":"piercing"}' && H.dpr === '1d6 + 7' && H.toHit === 11 && !('hold' in ma.ext),
    'Held Shot: any of the four, a creature she can see within 30 ft that moves, attacks, casts or uses an object, with Advantage, +2d6 at 15 ft or more, no reaction, not on a Dodger (ext.heldShot): ' + JSON.stringify(H));
  check(ma && JSON.stringify(ma.ext.swingAlt) === '["Pistol Whip"]' && pw && pw.dpr === '1d4 + 7' && pw.toHit === 11 && pw.ext.onHit.noOAvs && pw.ext.wtOnly,
    'any swing can be Pistol Whip, whose hit bars the target\'s opportunity attacks against her: ' + JSON.stringify(pw && pw.ext));
  check(testa && testa.actionSlot === 1 && JSON.stringify(testa.ext.coin) === '{"p":0.5,"call":"heads","heads":{"attack":{"weapon":"Le Gemelle","adv":true}},"tails":{"buff":{"condition":"Attacks with Disadvantage"},"all":true,"lasts":"turn"},"after":true}',
    'Testa: heads, one Le Gemelle attack now with Advantage; tails, Disadvantage on attack rolls to the end of the turn; a bonus action after the action: ' + JSON.stringify(testa && testa.ext.coin));
  check(croce && croce.actionSlot === 1 && JSON.stringify(croce.ext.coin) === '{"p":0.5,"call":"tails","heads":{"held":{"dis":true},"lasts":"startNext"},"tails":{"held":{"dice":"2d6","type":"piercing"},"lasts":"startNext"},"after":true}',
    'Croce: tails, +2d6 on each held attack that hits; heads, held attacks have Disadvantage instead of Advantage: ' + JSON.stringify(croce && croce.ext.coin));
  check(give && give.actionSlot === 4 && JSON.stringify(give.freq) === '{"reset":"lr","uses":3}' && give.buff.damageTakenMultiplier === 0.5 && JSON.stringify(give.ext.react) === '{"roll":true,"sees":true,"shift":10}',
    'Give (3/Day): a hit from a creature she can see is halved, then she moves 10 ft without provoking: ' + JSON.stringify(give));
  const ss = tr('Sweet Spot'), pb = tr('Pull Back'), hl = tr('Halfling Luck');
  check(ss && ss.when === 'onHit' && JSON.stringify(ss.if) === '[{"weapon":"Le Gemelle"},{"beyond":15},{"within":30}]' && ss.once === 'turn' && JSON.stringify(ss.do) === '[{"extraDamage":{"dice":"3d6","type":"piercing"}}]',
    'Sweet Spot: once a turn, a Le Gemelle hit 15-30 ft away adds 3d6 (trait words beyond and within): ' + JSON.stringify(ss));
  check(pb && pb.when === 'moveEnds' && JSON.stringify(pb.if) === '[{"within":15}]' && pb.once === 'round' && JSON.stringify(pb.do) === '[{"shift":{"ft":15}}]',
    'Pull Back: once a round, a creature ending its move within 15 ft lets her move 15 ft without provoking: ' + JSON.stringify(pb));
  check(hl && JSON.stringify(hl.do) === '[{"reroll":"must"}]' && V0.ext.nimble && JSON.stringify(V0.ext.saveAdvVs) === '["Frightened"]' && V0.ext.bonusMove === 'speed' && V0.ext.bonusDisengage,
    'Halfling Luck, Halfling Nimbleness, Brave and Strafe (a bonus Dash or Disengage) are read');
  const unread = notes.filter(n => /isn't modelled|not modelled|left out|never fires|no effect the War Table reads/.test(n));
  check(unread.length === 0 && notes.some(n => /"First Stake" is flavour/.test(n)), 'nothing is left unread (First Stake is flavour: the coin is always on her): ' + unread.join(' | '));
  check(Tac.validateTraits(V0.ext, V0.actions).length === 0, 'every trait the parser wrote validates: ' + Tac.validateTraits(V0.ext, V0.actions).join(' | '));

  // the same words, other numbers and names (tests/statblocks/thornwick.txt)
  const T0 = Parser.parse(fs.readFileSync(path.join(__dirname, 'statblocks', 'thornwick.txt'), 'utf8')).monsters[0], tn = T0._notes || [];
  const tma = T0.actions.find(a => /^Multiattack/.test(a.name)), tH = tma && tma.ext.heldShot, tt = n => (T0.ext.traits || []).find(t => t.name === n);
  check(tma && tma.targets === 3 && tma.ext.weapon === 'Longbow' && JSON.stringify(tma.ext.pick) === '[{"name":"Pin","onHit":{"slow":5,"slowCap":15,"slowLasts":"endNext"}},{"name":"Bodkin","critOn":18}]',
    'Thornwick: an arrow per attack, a 5-ft slow stacking to 15 and "a roll of 18, 19 or 20": ' + JSON.stringify(tma && tma.ext.pick));
  check(tH && tH.max === 2 && tH.within === 60 && JSON.stringify(tH.on) === '["move","attack","spell"]' && JSON.stringify(tH.far) === '{"ft":30,"dice":"1d8","type":"piercing"}',
    '"hold up to two of its Longbow attacks", within 60 ft, no "uses an object": ' + JSON.stringify(tH));
  check(JSON.stringify(tt('Long Eye') && tt('Long Eye').if) === '[{"weapon":"Longbow"},{"beyond":20},{"within":60}]' && JSON.stringify(tt('Fade Back') && tt('Fade Back').do) === '[{"shift":{"ft":20}}]',
    '"his Longbow" is the Longbow; Fade Back moves 20 ft');
  const sa = T0.actions.find(a => a.name === 'Slip Away');
  check(sa && JSON.stringify(sa.freq) === '{"reset":"lr","uses":2}' && sa.ext.react.shift === 15 && T0.actions.find(a => a.name === 'Shortsword').ext.onHit.noOAvs && JSON.stringify(tma.ext.swingAlt) === '["Shortsword"]',
    'Slip Away (2/Day) moves 15 ft; the Shortsword swap bars opportunity attacks');
  check(!tn.some(n => /never fires|no effect the War Table reads|isn't modelled/.test(n)) && tn.some(n => /an arrow chosen/.test(n)), 'Thornwick reads in full: ' + tn.filter(n => /never|no effect|isn't/.test(n)).join(' | '));

  // ---- the rules on a hand-set board ----
  const vio = () => R2.file('violana.txt');
  const keep0 = v => { v.v2P = Object.assign({}, v.v2P, { held: Object.assign({}, v.v2P.held, { keep: 0 }) }); };
  const evs = (s, re, from) => s.events.slice(from || 0).filter(e => re.test(e.text || ''));
  {
    // Hobble stacks to 20 ft, one buff per source
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 14, 5]], [[vio(), 10, 5]]);
    const fi = p[0], v = f[0], sp0 = s.speedOf(fi);
    const hob = { name: 'Le Gemelle (Hobble)', ext: { onHit: { slow: 10, slowCap: 20, slowLasts: 'endNext' } } };
    s.onHitEffects(v, fi, hob, 5);
    const a1 = sp0 - s.speedOf(fi);
    s.onHitEffects(v, fi, hob, 5); s.onHitEffects(v, fi, hob, 5);
    const a3 = sp0 - s.speedOf(fi), bs = fi.buffs.filter(b => b.id === 'slowcap:' + v.uid);
    check(a1 === 10 && a3 === 20 && bs.length === 1 && bs[0].slowFt === 20, 'Hobble: −10 ft, then −20, and no further (one buff): ' + [a1, a3, bs.length].join(', '));
    // Vein: a crit on 19 or 20
    const vein = Object.assign({}, v.actions.find(a => /^Multiattack/.test(a.name)), { targets: 1, ext: { critOn: 19 } }), plain = Object.assign({}, vein, { ext: {} });
    let cv = 0, cp = 0;
    for (let i = 0; i < 3000; i++) { if (s.attackRoll(v, fi, vein, { noReact: true }).crit) cv++; if (s.attackRoll(v, fi, plain, { noReact: true }).crit) cp++; }
    check(cv > 220 && cv < 400 && cp > 90 && cp < 220, 'Vein crits about 1 in 10 (' + cv + '/3000), a plain shot 1 in 20 (' + cp + '/3000)');
    // Sweet Spot's band
    const band = t => s.tCond(v, [{ beyond: 15 }, { within: 30 }], { tgt: t });
    const at = x => { fi.x = x; s.boardChanged(); return band(fi); };
    check(at(14) && !at(12) && !at(17) && at(13), 'Sweet Spot\'s band: 20 ft and 15 ft yes, 10 ft and 35 ft no');
  }
  {
    // Pistol Whip: the creature it hit makes no opportunity attack against her as she walks away; another creature still does
    const run = barred => {
      const { s, p, f } = R2.board([[R2.pc('Fighter'), 11, 5]], [[vio(), 10, 5]], { seed: 11 });
      const fi = p[0], v = f[0];
      if (barred) s.onHitEffects(v, fi, { name: 'Pistol Whip', ext: { onHit: { noOAvs: true } } }, 5);
      const from = s.events.length;
      s.current = v; s.moveAlong(v, [{ x: 9, y: 5 }, { x: 8, y: 5 }, { x: 7, y: 5 }]); s.current = null;
      return { oa: s.events.slice(from).filter(e => e.kind === 'attack' && e.oa).length, s, fi, v };
    };
    const yes = run(false), no = run(true);
    check(yes.oa === 1 && no.oa === 0 && no.s.oaBarred(no.fi, no.v), 'walking away provokes the Fighter (' + yes.oa + '), but not after a Pistol Whip hit (' + no.oa + ')');
  }
  {
    // held attacks: one per trigger, with Advantage and the far dice; not on a Dodger, not beyond 30 ft, not on an ally; lost at the start of her turn
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 15, 5], [R2.pc('Wizard'), 24, 9]], [[vio(), 10, 5]], { seed: 21 });
    const fi = p[0], wz = p[1], v = f[0], ma2 = v.actions.find(a => /^Multiattack/.test(a.name));
    s.tNearSetup(); keep0(v); v.turnNo = 1;
    check(s.heldN && s.moveN, 'a creature with held attacks turns on the watch (heldN, moveN)');
    s.heldSet(v, ma2, 2);
    let from = s.events.length;
    s.current = fi; s.moveAlong(fi, [{ x: 16, y: 5 }]);
    const fired = evs(s, /looses a held attack at Fighter/, from), shot = s.events.slice(from).find(e => e.kind === 'attack' && /Violana/.test(e.text));
    check(fired.length === 1 && v.held.n === 1 && shot && /\(adv/.test(shot.text), 'the Fighter ends a move 30 ft off: one held attack with Advantage, one left: ' + (shot && shot.text));
    check(shot && (!shot.hit || /held at range/.test(shot.text)), 'a hit from 30 ft adds the far dice');
    from = s.events.length;
    s.addBuff(fi, fi, { id: 'dodge', name: 'Dodge' }, { condition: 'Dodging', duration: '1 round' });
    s.moveAlong(fi, [{ x: 15, y: 5 }]);
    check(evs(s, /looses a held attack/, from).length === 0 && v.held.n === 1, 'a creature that took the Dodge action triggers nothing');
    from = s.events.length;
    s.current = wz; s.moveAlong(wz, [{ x: 23, y: 9 }]);
    check(evs(s, /looses a held attack/, from).length === 0, 'the Wizard 65 ft off triggers nothing');
    s.current = null;
    s.heldLost(v);
    check(v.held === null && v.heldShown, 'the rest is lost at the start of her turn; she has been seen holding (learn)');
  }
  {
    // Pull Back: a creature ending its move within 15 ft lets her move off, once a round; not with a speed of 0
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 18, 5]], [[vio(), 10, 5]], { seed: 31 });
    const fi = p[0], v = f[0];
    s.tNearSetup();
    const x0 = v.x, y0 = v.y;
    let from = s.events.length;
    s.current = fi; s.moveAlong(fi, [{ x: 17, y: 5 }, { x: 16, y: 5 }, { x: 15, y: 5 }, { x: 14, y: 5 }, { x: 13, y: 5 }, { x: 12, y: 5 }, { x: 11, y: 5 }]);
    const moved = evs(s, /without provoking \(Pull Back\)/, from).length;
    check(moved === 1 && (v.x !== x0 || v.y !== y0) && s.dist(v, fi) > 5 && !s.events.slice(from).some(e => e.kind === 'attack' && e.oa),
      'Pull Back: the Fighter stops next to her, she moves off without provoking (now ' + s.dist(v, fi) + ' ft)');
    from = s.events.length;
    const near = s.reachMapRaw(fi, 30), cells = [];
    for (let c = 0; c < near.dist.length; c++) if (near.dist[c] > 0 && !s.occupant(c % s.W, (c / s.W) | 0, 1, fi) && s.distXY(c % s.W, (c / s.W) | 0, v) <= 5) cells.push(c);
    if (cells.length) s.moveAlong(fi, s.pathTo(near, cells[0] % s.W, (cells[0] / s.W) | 0));
    check(cells.length > 0 && s.dist(v, fi) <= 15 && evs(s, /Pull Back/, from).length === 0, 'once a round: the Fighter catches up and she stays (' + s.dist(v, fi) + ' ft)');
    s.current = null;
    const { s: s2, p: p2, f: f2 } = R2.board([[R2.pc('Fighter'), 18, 5]], [[vio(), 10, 5]], { seed: 31 });
    s2.tNearSetup();
    s2.addBuff(f2[0], p2[0], { id: 'stuck', name: 'Stuck', ext: { speedMult: 0 } }, { duration: '1 round' });
    from = s2.events.length;
    s2.current = p2[0]; s2.moveAlong(p2[0], [{ x: 17, y: 5 }, { x: 16, y: 5 }, { x: 15, y: 5 }, { x: 14, y: 5 }, { x: 13, y: 5 }]); s2.current = null;
    check(evs(s2, /Pull Back/, from).length === 0, 'not with a speed of 0');
  }
  {
    // Give: a hit from a creature she can see is halved, then she moves 10 ft without provoking
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 11, 5]], [[vio(), 10, 5]], { seed: 41 });
    const fi = p[0], v = f[0], sword = fi.actions.find(a => a.type === 'atk' && !a.useSaves && (a._range || 5) <= 5);
    v.v2P = Object.assign({}, v.v2P, { react: Object.assign({}, v.v2P.react, { cut: 0 }) });
    const hp0 = v.hp, dealt = s.damage(fi, v, 30, { attack: true, roll: true, a: sword, type: 'slashing' });
    check(dealt === 15 && hp0 - v.hp === 15 && !v.reaction && v.shiftAfter && v.shiftAfter.ft === 10, 'Give: 30 → 15, her reaction spent, a 10-ft move to follow: ' + dealt);
    s.current = fi; const moved = s.freeShift(v, 10, { why: 'Give' }); s.current = null;
    check(typeof moved === 'boolean' && s.events.filter(e => e.kind === 'attack' && e.oa).length === 0, 'the move provokes nothing');
    const { s: s3, p: p3, f: f3 } = R2.board([[R2.pc('Fighter'), 11, 5]], [[vio(), 10, 5]], { seed: 41 });
    s3.addBuff(p3[0], p3[0], { id: 'inv', name: 'Invisible' }, { condition: 'Invisible', duration: '1 round' });
    const d3 = s3.damage(p3[0], f3[0], 30, { attack: true, roll: true, a: sword, type: 'slashing' });
    check(d3 === 30 && f3[0].reaction, 'not against an attacker she cannot see: ' + d3);
  }
  {
    // Testa o Croce
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 14, 5]], [[vio(), 10, 5]], { seed: 51 });
    const v = f[0], testa2 = v.actions.find(a => /\(Testa\)$/.test(a.name)), croce2 = v.actions.find(a => /\(Croce\)$/.test(a.name));
    const sure = (a, p) => Object.assign({}, a, { ext: Object.assign({}, a.ext, { coin: Object.assign({}, a.ext.coin, { p }) }) });
    v.turnNo = 2; s.current = v;
    let from = s.events.length;
    const r1 = s.coinFlip(v, sure(testa2, 1));
    s.coinAttack(v, r1.out.attack);
    const at1 = s.events.slice(from).find(e => e.kind === 'attack');
    check(r1.heads && at1 && /Fighter/.test(at1.text) && /\(adv/.test(at1.text), 'Testa, heads: one Le Gemelle attack at once with Advantage: ' + (at1 && at1.text));
    s.coinFlip(v, sure(testa2, 0));
    const dis = v.buffs.find(b => b.data && b.data.condition === 'Attacks with Disadvantage');
    check(dis && dis.endTurn === 2, 'Testa, tails: Disadvantage on her attack rolls to the end of this turn');
    s.coinFlip(v, sure(croce2, 0));
    check(v.heldFx && v.heldFx.dice === '2d6', 'Croce, tails: +2d6 on her held attacks');
    s.heldLost(v);
    s.coinFlip(v, sure(croce2, 1));
    check(v.heldFx && v.heldFx.dis, 'Croce, heads: her held attacks have Disadvantage instead');
    s.current = null;
  }
  {
    // the AI: Pistol Whip on a foe next to her (a shot would have Disadvantage), a bolt for each foe, holding only with someone to shoot
    const { s, p, f } = R2.board([[R2.pc('Fighter'), 11, 5], [R2.pc('Wizard'), 16, 5]], [[vio(), 10, 5]], { seed: 61, know: { party: 'blind', foes: 'blind' } });
    const fi = p[0], wz = p[1], v = f[0], ma3 = v.actions.find(a => /^Multiattack/.test(a.name));
    s.current = v;
    const c1 = s.swingChoice(v, ma3, fi, 4, false);
    check(c1 && c1.alt && c1.a.name === 'Pistol Whip' && c1.t === fi, 'next to the Fighter she swaps a shot for Pistol Whip: ' + (c1 && c1.a.name));
    fi.x = 4; s.boardChanged();
    const c2 = s.swingChoice(v, ma3, wz, 4, false);
    check(c2 && !c2.alt && /^Le Gemelle \((Hobble|Vein)\)$/.test(c2.a.name), 'with nobody next to her, a bolt at the Wizard: ' + (c2 && c2.a.name));
    const k1 = s.v2HoldCount(v, ma3, wz, 4);
    wz.x = 29; fi.x = 29; fi.y = 14; s.boardChanged();
    const k0 = s.v2HoldCount(v, ma3, null, 4);
    check(k0 === 0 && k1 >= 0 && k1 <= 4, 'nobody within reach of the hold: nothing held (' + k0 + '); with the Wizard 30 ft off: ' + k1);
    s.current = null;
  }

  // ---- AI-played fights: every piece seen, the rules hold ----
  const D = (() => { const c = { console }; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS;', c); return c; })();
  const seen = {}, see = k => { seen[k] = (seen[k] || 0) + 1; };
  const acc = { wallSteps: 0, throughWalls: 0, deadActs: 0, incapActs: 0, badHide: 0, events: 0 };
  for (const layout of [null, walled]) for (let i = 0; i < 8; i++) {
    const foes = i % 2 ? [vio(), Object.assign(R2.srd('Tough'), { count: 2 })] : [vio()];
    const know = i % 3 === 1 ? { party: 'blind', foes: 'blind' } : i % 3 === 2 ? { party: 'learn', foes: 'learn' } : undefined;
    const res = Tac.runDay({ players: R2.cp(D.PP), encounters: [{ monsters: foes }] }, { seed: 1300 + i * 7919, record: true, layouts: layout ? { 0: layout } : undefined, know });
    for (const r of res) scanRules(r, layout, acc);
    for (const e of res[0].events) {
      const t = e.text || '';
      if (/^Violana Minuzzi holds \d/.test(t)) see('hold');
      if (/^Violana Minuzzi looses a held attack/.test(t)) see('held shot');
      if (/Le Gemelle \(Hobble\)/.test(t)) see('hobble');
      if (/Le Gemelle \(Vein\)/.test(t)) see('vein');
      if (/\+ Sweet Spot/.test(t)) see('sweet spot');
      if (/\(Pull Back\)/.test(t)) see('pull back');
      if (/uses Give/.test(t)) see('give');
      if (/flips the coin/.test(t)) see('coin');
      if (/swaps one Le Gemelle attack for Pistol Whip/.test(t)) see('pistol whip');
    }
  }
  check(['hold', 'held shot', 'hobble', 'vein', 'sweet spot', 'pull back', 'give', 'coin'].every(k => seen[k] > 0), 'in 16 AI-played fights every piece shows: ' + JSON.stringify(seen));
  check(acc.wallSteps === 0 && acc.throughWalls === 0 && acc.deadActs === 0 && acc.incapActs === 0, 'the rules hold in them: ' + JSON.stringify(acc));
}
}
