/* Lowered ability scores, a bonus on the next attack roll, uses regained (docs/ai-v2.md "Lowered scores, a next attack's bonus, uses regained"): made-up
   creatures, read from their wording, on hand-set boards. */
'use strict';
const { Tac, Parser, check, section, part } = require('./harness.js');
const { R2, BAN, P9 } = require('./lib-builders.js');

if (part('gaps')) {
const HOOK = 'Hook. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 8 (1d10 + 3) slashing damage';
const block = (traits, actions, more) => `Mire Porter
Medium monstrosity, any alignment
Armor Class 13
Hit Points 90 (12d8 + 36)
Speed 30 ft.
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 16 (+3) 12 (+1) 12 (+1) 14 (+2)
Senses passive Perception 11
Languages Common
Challenge 6 (2,300 XP)
${(traits || []).join('\n')}
Actions
${actions.join('\n')}
${more || ''}`;
const read = (traits, actions, more) => Parser.parse(block(traits, actions || [HOOK + '.'], more)).monsters[0];
const act = (m, re) => m.actions.find(a => re.test(a.name));
const J = JSON.stringify;
const said = (m, re) => (m._notes || []).some(n => re.test(n));
const setup = (party, m, opts) => { const B = R2.board(party, [[R2.ready(R2.cp(m), 'Mire Porter'), 5, 5]], opts); B.s.tNearSetup(); return B; };
const seen = (B, re) => B.s.events.some(e => re.test(e.text || ''));
const drain = (a) => a && a.ext.onHit && a.ext.onHit.scoreDrain;

section('Lowered scores: reading the wording');
{
  const of = tail => drain(act(read([], [HOOK + tail]), /^Hook/));
  check(J(of(", and the target's Strength score is reduced by 1d4.")) === J({ ab: ['str'], dice: '1d4', lasts: 'lr' }), 'a plain loss: ' + J(of(", and the target's Strength score is reduced by 1d4.")));
  let d = of(", and the target's Strength score is reduced by 1d4. The target dies if this reduces its Strength to 0. Otherwise, the reduction lasts until the target finishes a short or long rest.");
  check(d && d.zero === 'dies' && d.lasts === 'rest', 'the 2014 wording: dies at 0, until a rest: ' + J(d));
  d = of(". The target's Wisdom score is reduced by 5 (2d4) for 1 hour. If this reduces a target's Wisdom to 0, the target becomes stunned for 1 hour.");
  check(d && d.ab[0] === 'wis' && d.dice === '2d4' && d.zero === 'Stunned' && d.lasts === 'fight', 'an hour, stunned at 0: ' + J(d));
  d = of('. The target must succeed on a DC 15 Constitution saving throw or have its Strength and Dexterity scores reduced by 1.');
  check(d && J(d.ab) === J(['str', 'dex']) && d.dice === '1' && d.save && d.save.dc === 15 && d.save.ab === 'con', 'two scores, behind a save: ' + J(d));
  const z = act(read([], [HOOK + ", and the target's Intelligence score is reduced by 1d6. The target is stunned if this reduces its Intelligence to 0."]), /^Hook/);
  check(!z.riderEffect && drain(z).zero === 'Stunned', 'what a 0 does is not what a hit does: ' + J(z.riderEffect || null));
  check(z.dpr === '1d10 + 3', 'the points lost are not damage: ' + z.dpr);
  check(!of(', and while poisoned in this way, its Strength score is reduced by 1d2 at the start of each of its turns.'), 'a loss each turn is not read as one at once');
  check(!of(", and the target's speed is reduced by 10 feet."), 'a speed is no score');
  const s = act(read([], [HOOK + '.', 'Wail (Recharge 6). Each creature in a 20-foot cone must make a DC 14 Constitution saving throw, having their Constitution score reduced by 1d8 on a failed save. This reduction lasts until the affected creature takes a long rest.']), /^Wail/);
  check(s && s.type === 'debuff' && s.saveDC === 14 && J(drain(s).ab) === J(['con']) && drain(s).lasts === 'lr', 'a save whose only effect is the loss: ' + J(s));
  const sh = R2.srd('Shadow'), sd = drain(act(sh, /Draining Swipe/));
  check(sd && sd.zero === 'dies' && sd.dice === '1d4' && sd.ab[0] === 'str', 'the official Shadow: ' + J(sd));
}

section('Lowered scores: what they do');
{
  const m = read([], [HOOK + ", and the target's Strength score is reduced by 1d4. The target dies if this reduces its Strength to 0. The reduction lasts until the target finishes a short or long rest."]);
  const B = setup([[R2.pc('Fighter'), 6, 5], [R2.pc('Wizard'), 12, 5]], m), s = B.s, u = B.f[0], [t, w] = B.p;
  const sw = t.actions.find(a => a.type === 'atk' && !a.useSaves && (a._range || 5) <= 10), bow = Object.assign({}, sw, { _range: 80, ext: {} });
  const st = s.scoreOf(t, 'str'), sv = s.saveBonusFor(t, 'str'), dex = s.saveBonusFor(t, 'dex'), p = s.hitChance(t, u, sw);
  check(st >= 14 && st <= 20 && st % 2 === 0, 'a fighter\'s Strength is worked out of its sheet: ' + st);
  check(t.drained === null || t.drained === undefined, 'nobody starts with a loss');
  s.drainScore(u, t, { ab: ['str'], dice: '4', zero: 'dies', lasts: 'rest' }, 'Hook');
  check(s.scoreOf(t, 'str') === st - 4 && s.drainMod(t, 'str') === 2, 'four points are two of the modifier');
  check(s.saveBonusFor(t, 'str') === sv - 2 && s.saveBonusFor(t, 'dex') === dex, 'its Strength save drops, its Dexterity save does not');
  check(s.drainAtk(t, sw) === 2 && s.drainAtk(t, bow) === 0, 'its sword drops, a bow does not');
  check(s.hitChance(t, u, sw) < p, 'the AI knows its sword hits less');
  check(seen(B, /Strength score drops by 4/), 'the log says so');
  Tac.shortRestAll([t], [], s);
  check(!t.drained && s.saveBonusFor(t, 'str') === sv, 'a short rest brings it back');
  s.drainScore(u, t, { ab: ['str'], dice: '2', lasts: 'lr' }, 'Hook');
  Tac.shortRestAll([t], [], s); check(t.drained, 'one that lasts until a long rest stays over a short one');
  Tac.longRestAll([t], [], s); check(!t.drained, 'and goes with the long one');
  const hp = w.maxHp, hd = w.hd.max;
  s.drainScore(u, w, { ab: ['con'], dice: '2', lasts: 'lr' }, 'Hook');
  check(w.maxHp === hp - hd && w.hp <= w.maxHp, 'Constitution: a hit point a Hit Die for a point of the modifier: ' + [hp, w.maxHp, hd]);
  Tac.longRestAll([w], [], s); check(w.maxHp === hp, 'given back');
  const ac = s.ac(w), dm = Math.floor((s.scoreOf(w, 'dex') - 10) / 2);
  s.drainScore(u, w, { ab: ['dex'], dice: '40', lasts: 'lr' }, 'Hook');
  check(s.ac(w) === ac - Math.max(0, dm) && s.scoreOf(w, 'dex') === 0 && !w.dead, 'Dexterity: the AC it gave, and with no rule for 0 nothing more');
  s.drainScore(u, w, { ab: ['wis'], dice: '40', zero: 'Stunned', lasts: 'fight' }, 'Hook');
  check(s.conds(w).has('Stunned'), 'a score of 0 stuns when the text says so');
  s.drainScore(u, t, { ab: ['str'], dice: '40', zero: 'dies', lasts: 'rest' }, 'Hook');
  check(t.dead, 'and kills when it says that');
}
{
  // on a hit, and behind its save only when that fails
  const hit = (tail, d) => {
    const B = setup([[R2.pc('Fighter'), 6, 5]], read([], [HOOK + tail])), a = B.f[0].actions.find(x => /^Hook/.test(x.name));
    B.s.d20 = (x, y, z, who, kind) => (kind === 'save' ? d : 19);
    B.s.current = B.f[0]; B.s.doAction(B.f[0], a, { targets: [B.p[0]] }); B.s.current = null;
    return !!B.p[0].drained;
  };
  check(hit(", and the target's Strength score is reduced by 1d4.", 20), 'a hit lowers it');
  const g = '. The target must succeed on a DC 15 Constitution saving throw or have its Strength score reduced by 1d4.';
  check(hit(g, 1) && !hit(g, 20), 'behind a save: only when it fails');
}
{
  // Greater Restoration
  const B = setup([[BAN.give(R2.pc('Cleric'), 'greater restoration'), 6, 5], [R2.pc('Fighter'), 7, 5]], read([], null)), s = B.s, [c, t] = B.p;
  s.drainScore(B.f[0], t, { ab: ['int'], dice: '40', zero: 'Stunned', lasts: 'lr' }, 'Hook');
  const gr = c.actions.find(a => /greater restoration/i.test(a.name));
  check(gr && s.curable(gr, t).length === 1, 'the stun of a score at 0 is something Greater Restoration ends');
  s.cureCast(c, gr, t);
  check(!t.drained && !s.conds(t).has('Stunned'), 'and it brings the score back');
}

section('Ability scores: the printed ones, kept on import');
{
  // proficient in Strength saves (+6 on a +3): the save alone would make it a 22
  const m = Parser.parse(block([], [HOOK + '.']).replace('Senses', 'Saving Throws Str +6, Con +6\nSenses').replace('16 (+3) 12', '17 (+3) 12')).monsters[0];
  check(J(m.ext.scores) === J({ str: 17, dex: 12, con: 16, int: 12, wis: 12, cha: 14 }) && m.ext.saves.str === 6, 'all six are kept: ' + J(m.ext.scores));
  const of = (c, ab) => { const B = setup([[R2.pc('Fighter'), 6, 5]], c); return B.s.scoreOf(B.f[0], ab); };
  check(of(m, 'str') === 17 && of(m, 'con') === 16, 'a fight uses the printed number, odd ones too: ' + of(m, 'str'));
  const old = R2.cp(m); old.ext.scores = { int: 12, wis: 12 };
  check(of(old, 'str') === 16 && of(old, 'dex') === 12, 'one saved before that is estimated, its Strength no higher than its Athletics says: ' + of(old, 'str'));
  delete old.ext.scores; check(of(old, 'str') === 16, 'or with no scores at all');
  const B = setup([[R2.pc('Fighter'), 6, 5]], m), u = B.f[0], hits = [];
  while (!u.dead && hits.length < 20) { hits.push(1); B.s.drainScore(B.p[0], u, { ab: ['str'], dice: '4', zero: 'dies', lasts: 'rest' }, 'Hook'); }
  check(u.dead && hits.length === 5, 'four points at a time, a Strength of 17 is gone in five: ' + hits.length);
  check(R2.srd('Shadow').ext.scores.str === 6 && Object.keys(R2.srd('Ancient Red Dragon').ext.scores).length === 6, 'the official monsters too');
}
{
  const f = R2.pc('Fighter'), sc = f.ext.scores;
  check(J(sc) === J({ str: 18, dex: 12, con: 16, int: 10, wis: 12, cha: 8 }), 'the built-in party has them: ' + J(sc));
  const t = (scores, o) => P9.SR.read(JSON.stringify(Object.assign({ name: 'Tess', classes: [{ name: 'fighter', level: 5 }], scores, hp: 44, ac: 16 }, o))).player.ext.scores;
  check(J(t([17, 14, 15, 10, 13, 8])) === J({ str: 17, dex: 14, con: 15, int: 10, wis: 13, cha: 8 }), 'a character sheet keeps its scores');
  const some = P9.SR.read('Tess\nLevel 5 Human Fighter\nArmor Class 16   Hit Points 44   Speed 30 ft.\nSTR 17 (+3)  DEX 14 (+2)  CON 15 (+2)\nAttacks\nLongsword | +6 | 1d8+3 slashing').player.ext.scores;
  check(some && some.str === 17 && some.cha === undefined, 'a score the sheet does not give is left out, not a 10: ' + J(some));
  const B = setup([[f, 6, 5], [R2.pc('Wizard'), 9, 5]], read([]));
  check(B.p[0].passive === 11, 'a character\'s passive Perception is as it was');
  check(B.s.intCheck(B.p[1]) === Math.floor((R2.pc('Wizard').ext.scores.int - 10) / 2), 'an Intelligence check uses the score, not the save');
}

section('A bonus on the next attack roll');
{
  const of = x => { const t = (read(['Glass Oath. ' + x]).ext.traits || [])[0]; return t && t.do[0].nextAttack ? [t.when, t.if, t.do[0].nextAttack] : null; };
  check(J(of('Each time it is hit, the attacker gains a +2 bonus to its next attack roll against a mirror.')) === J(['onDamaged', [{ attack: true }], { n: 2 }]), 'read; the mirror is left out: ' + J(of('Each time it is hit, the attacker gains a +2 bonus to its next attack roll against a mirror.')));
  check(said(read(['Glass Oath. Each time it is hit, the attacker gains a +2 bonus to its next attack roll against a mirror.']), /against a mirror/), 'and the note says so');
  check(J(of('Whenever the porter is hit by a melee attack, the attacker adds 1d4 to its next attack roll against the porter.')) === J(['onDamaged', [{ attack: true }, { melee: true }], { n: '1d4', vs: 'holder' }]), 'dice, melee only, at the porter only');
  const B = setup([[R2.pc('Fighter'), 6, 5], [R2.pc('Rogue'), 5, 6]], read(['Glass Oath. Each time it is hit, the attacker gains a +2 bonus to its next attack roll.'])), s = B.s, u = B.f[0], [t, o] = B.p;
  const sw = t.actions.find(a => a.type === 'atk' && !a.useSaves && (a._range || 5) <= 10), one = Object.assign({}, sw, { targets: 1 });
  const p = s.hitChance(t, u, one), po = s.hitChance(o, u, one);
  s.d20 = () => 15; s.current = t;
  s.attackOnce(t, one, u, {});
  check(t.nextHit && t.nextHit.length === 1 && !o.nextHit, 'the attacker has it, nobody else');
  check(Math.abs(s.hitChance(t, u, one) - Math.min(0.95, p + 0.1)) < 1e-9 && s.hitChance(o, u, one) === po, 'and the AI counts it: two points, 10%');
  const need = s.ac(u) - Tac.avgDice(sw.toHit);
  s.d20 = () => need - 2;
  const r = s.attackRoll(t, u, one, {});
  check(r.hit && !t.nextHit, 'it turns a roll two short into a hit, once');
  check(!s.attackRoll(t, u, one, {}).hit, 'the roll after it has nothing');
  s.nextHitAdd(t, 2, 'Oath', u, true); s.nextHitAdd(t, 2, 'Oath', u, true);
  check(t.nextHit.length === 1 && s.nextHitAvg(t, u) === 2 && s.nextHitAvg(t, o) === 0, 'one source does not add to itself; "against it" counts only there');
  check(s.nextHitRoll(t, o) === 0 && t.nextHit, 'and waits for a roll at it');
}

section('Uses regained as part of an action');
{
  const SONG = 'Rust Song (Recharge 5-6). Each creature within 10 feet must make a DC 14 Dexterity saving throw, taking 21 (6d6) fire damage on a failed save.';
  const LOW = 'Drowning Song (2/Day). Each creature within 10 feet must make a DC 14 Constitution saving throw, taking 14 (4d6) cold damage on a failed save.';
  const BEL = 'Bellow. Each creature within 20 feet must make a DC 14 Constitution saving throw, taking 10 (3d6) thunder damage on a failed save. The porter then regains any expended uses of its songs and heals 5 hit points.';
  const m = read([], [HOOK + '.', SONG, LOW, BEL]), b = act(m, /^Bellow/);
  check(b && J(b.ext.refresh) === J({ what: ['Rust Song', 'Drowning Song'] }) && b.ext.selfHeal === '5' && b.dpr === '3d6', '"its songs" are the songs it has: ' + J(b && b.ext));
  const B = setup([[R2.pc('Fighter'), 6, 5]], m), s = B.s, u = B.f[0], f = re => u.actions.find(a => re.test(a.name));
  u.hp = 40; s.spend(u, f(/^Rust/)); s.spend(u, f(/^Drowning/)); s.spend(u, f(/^Drowning/));
  check(!s.usable(u, f(/^Rust/)) && !s.usable(u, f(/^Drowning/)), 'its songs are spent');
  const ctx = s.v2Ctx(u, 0), v = s.v2RefreshValue(u, f(/^Bellow/), ctx);
  check(v > 0, 'worth something to the AI: ' + v);
  check(!s.usable(u, f(/^Rust/)), 'asking what it is worth gives nothing back');
  s.current = u; s.doAction(u, f(/^Bellow/), { targets: [B.p[0]] }); s.current = null;
  check(s.usable(u, f(/^Rust/)) && u.uses.get(f(/^Drowning/).id) === 2 && u.hp === 45, 'all of them are back, and 5 hit points');
  check(s.v2RefreshValue(u, f(/^Bellow/), ctx) === 0, 'nothing spent, nothing gained');
  const none = read([], [HOOK + '.', BEL]);
  check(!act(none, /^Bellow/).ext.refresh && said(none, /"songs".*nothing of that name/), 'a porter with no songs: the note says there is nothing to regain');
  const only = read(['Legendary Resistance (3/Day). If the porter fails a saving throw, it can choose to succeed instead.'], [HOOK + '.', 'Bide. The porter regains one expended use of its Legendary Resistance.']), o = act(only, /^Bide/);
  check(o && o.type === 'buff' && J(o.ext.refresh) === J({ what: ['Legendary Resistance'], n: 1 }), 'an action that only does that: ' + J(o));
  const C = setup([[R2.pc('Fighter'), 6, 5]], only), y = C.f[0];
  y.uses.set('__legres', 1); C.s.current = y; C.s.doAction(y, y.actions.find(a => a.ext.refresh), { targets: [y] }); C.s.current = null;
  check(y.uses.get('__legres') === 2, 'one use of Legendary Resistance back');
  const word = (what, res) => Tac.validateTraits({ resources: res || {}, traits: [{ name: 'Tide', when: 'turnStart', do: [{ recharge: what }] }] }, only.actions).length;
  check(!word('Legendary Resistance') && !word('Ki', { Ki: { uses: 3 } }) && word('Ki') === 1, 'the trait word recharge takes Legendary Resistance and a pool the creature has, no other name');
  check(!read([], [HOOK + '.', 'Nap. The porter regains all expended uses of its songs when it finishes a long rest.']).actions.some(a => a.ext && a.ext.refresh), 'what a rest gives back is no action');
}

section('The Mire Porter leaves nothing unread');
{
  const m = read(['Glass Oath. Each time it is hit, the attacker gains a +2 bonus to its next attack roll against a mirror.'], [HOOK + ", and the target's Strength score is reduced by 1d4.",
    'Bellow. Each creature within 20 feet must make a DC 14 Constitution saving throw, taking 10 (3d6) thunder damage on a failed save. The porter then regains any expended uses of its songs and heals 5 hit points.']);
  check(!Parser.unread(m).length, 'the import list is empty: ' + J(Parser.unread(m).map(x => x.name)));
}
}
