/* Phase 16: concentration (docs/ai-v2.md "Phase 16"): innate spells hold it, the Incapacitated condition ends it, the same effect from two casters does not stack. */
'use strict';
const { check, section, part } = require('./harness.js');
const { R2, P9 } = require('./lib-builders.js');

if (part('gaps')) {
  const act = (u, re) => u.actions.find(a => re.test(a.name));
  const cast = (s, u, a, ts) => { s.current = u; u.slotTurn = -1; u.turnNo = (u.turnNo || 0) + 1; s.spend(u, a); s.doAction(u, a, { targets: ts }); s.current = null; };
  const setup = (monster, seed) => {
    const B = R2.board([[R2.pc('Fighter'), 8, 8], [R2.pc('Cleric'), 8, 10]], [[R2.srd(monster), 14, 8]], { seed: seed || 3 });
    return { s: B.s, f: B.p[0], c: B.p[1], m: B.f[0] };
  };

  section('Concentration: a monster\'s innate spells (Phase 16)');
  {
    const conc = (m, re) => !!(act(m, re).ext || {}).conc;
    let B = setup('Cultist Fanatic');
    check(conc(B.m, /^Hold Person/) && conc(B.m, /^Spiritual Weapon/) && !conc(B.m, /^Command/), 'Cultist Fanatic: Hold Person and Spiritual Weapon hold concentration, Command does not');
    check(conc(R2.srd('Priest'), /^Spirit Guardians/), 'Priest: Spirit Guardians holds concentration');
    check(!(act(R2.srd('Adult Brass Dragon'), /^Shapechange/).ext || {}).conc, 'a Shapechange that needs no Concentration holds none');
    const hold = act(B.m, /^Hold Person/);
    hold.saveDC = 40; cast(B.s, B.m, hold, [B.f]);
    check(B.m.concentrating === hold.id && B.f.buffs.some(b => b.src === B.m.uid && b.data.condition === 'Paralyzed'), 'Hold Person lands and is held by concentration');
    for (let i = 0; i < 40 && B.m.concentrating; i++) { B.m.hp = B.m.maxHp; B.s.damage(B.f, B.m, 30, {}); }
    check(!B.m.concentrating && !B.f.buffs.some(b => b.src === B.m.uid), 'a failed Constitution save ends it and frees the target');
    B = setup('Cultist Fanatic');
    const h2 = act(B.m, /^Hold Person/); h2.saveDC = 40; cast(B.s, B.m, h2, [B.f]);
    B.s.damage(B.f, B.m, 999, {});
    check(B.m.dead && !B.f.buffs.some(b => b.src === B.m.uid), 'killing the Cultist Fanatic ends its Hold Person');
    B = setup('Cultist Fanatic');
    const h3 = act(B.m, /^Hold Person/), sw = act(B.m, /^Spiritual Weapon/); h3.saveDC = 40; cast(B.s, B.m, h3, [B.f]); cast(B.s, B.m, sw, [B.f]);
    check(B.m.concentrating === sw.id && !B.f.buffs.some(b => b.id === h3.id), 'a second concentration spell replaces the first');
    const uses = B.m.uses.get(sw.id);
    check(B.s.usable(B.m, sw), 'its Spiritual Weapon can be used again while it holds it');
    cast(B.s, B.m, sw, [B.f]);
    check(B.m.uses.get(sw.id) === uses && B.m.concentrating === sw.id, 'and using it again spends no use');
    const P = R2.board([[R2.pc('Fighter'), 12, 8], [R2.pc('Cleric'), 12, 9]], [[R2.srd('Priest'), 14, 8]], { seed: 3 });
    B = { s: P.s, m: P.f[0], f: P.p[0] };
    const sg = act(B.m, /^Spirit Guardians/);
    B.s.current = B.m; const sgPlan = B.s.plan(B.m, sg, 0); B.s.spend(B.m, sg); B.s.doAction(B.m, sg, sgPlan); B.s.current = null;
    check(B.m.concentrating === sg.id, 'the Priest holds its Spirit Guardians');
    B.s.endConcentration(B.m, 'a test');
    check(!(B.s.zones || []).some(z => z.src === B.m.uid), 'losing concentration ends the guardians');
  }

  section('Concentration: the Incapacitated condition ends it (Phase 16)');
  {
    const give = (cond, also) => {
      const B = setup('Cultist Fanatic');
      const bless = act(B.c, /^Bless/);
      cast(B.s, B.c, bless, [B.f]);
      B.s.addBuff(B.c, B.m, { id: 'x', name: 'x', ext: also ? { also } : {} }, { duration: '1 round', condition: cond });
      return { B, bless };
    };
    for (const c of ['Paralyzed', 'Stunned', 'Incapacitated', 'Unconscious', 'Petrified']) {
      const { B, bless } = give(c);
      check(!B.c.concentrating && !B.f.buffs.some(b => b.id === bless.id), c + ' ends the Cleric\'s Bless');
    }
    check(!give('Restrained', ['Incapacitated']).B.c.concentrating, 'a spell\'s further Incapacitated condition ends it too');
    for (const c of ['Restrained', 'Poisoned', 'Prone']) {
      const { B, bless } = give(c);
      check(B.c.concentrating === bless.id, c + ' does not end concentration');
    }
    const B = setup('Cultist Fanatic');
    const hold = act(B.m, /^Hold Person/); hold.saveDC = 40;
    const bless = act(B.c, /^Bless/);
    cast(B.s, B.c, bless, [B.f]);
    cast(B.s, B.m, hold, [B.c]);
    check(!B.c.concentrating && !B.f.buffs.some(b => b.id === bless.id), 'the Fanatic\'s Hold Person on the Cleric ends its Bless');
    check(B.m.concentrating === hold.id, 'and the Fanatic holds its own');
  }

  section('Concentration: the same effect from two casters does not stack (Phase 16)');
  {
    const B = setup('Cultist Fanatic');
    const s = B.s;
    const bless = act(B.c, /^Bless/);
    const two = () => { const o = Object.assign({}, bless, { id: 'other-bless' }); return o; };
    s.addBuff(B.f, B.c, bless, bless.buff);
    s.addBuff(B.f, B.m, two(), { duration: 'entire encounter', toHit: '1d4', save: '1d4' });
    check(B.f.buffs.length === 2 && s.sumBuff(B.f, 'toHit') === 2.5 && s.sumBuff(B.f, 'save') === 2.5, 'two Blesses count once (' + s.sumBuff(B.f, 'toHit') + ')');
    s.dropBuffs(B.f, b => b.src === B.c.uid);
    check(s.sumBuff(B.f, 'toHit') === 2.5, 'when one ends, the other still applies');
    s.addBuff(B.f, B.c, { id: 'w', name: 'Weak', ext: {} }, { duration: '1 round', damage: '1' });
    s.addBuff(B.f, B.m, { id: 'w2', name: 'Weak (L3)', ext: {} }, { duration: '1 round', damage: '4' });
    s.addBuff(B.f, B.m, { id: 'w3', name: 'Weak', ext: {} }, { duration: '1 round', damage: '2' });
    check(s.sumBuff(B.f, 'damage') === 4, 'the most potent of a name counts (' + s.sumBuff(B.f, 'damage') + ')');
    s.addBuff(B.f, B.c, { id: 'h1', name: 'Slow', ext: { speedBonus: -10 } }, { duration: '1 round' });
    s.addBuff(B.f, B.m, { id: 'h2', name: 'Slow', ext: { speedBonus: -10 } }, { duration: '1 round' });
    check(s.rawSpeed(B.f) === B.f.speed - 10, 'two equal speed cuts of a name: one');
    const fresh = setup('Cultist Fanatic');
    const b2 = act(fresh.c, /^Bless/);
    cast(fresh.s, fresh.c, b2, [fresh.f]);
    check(fresh.s.alreadyHas(Object.assign({}, b2, { id: 'another' }), fresh.f), 'the AI treats a same-named buff from elsewhere as had');
  }

  section('Spiritual Weapon as the 2024 spell: the built-in Cleric\'s granted strike');
  {
    let B = setup('Ogre');
    const sw = act(B.c, /^Spiritual Weapon$/), strike = act(B.c, /^Spiritual Weapon \(strike\)/), sg = act(B.c, /^Spirit Guardians/);
    const can = a => B.s.usable(B.c, a) && B.s.condOk(B.c, a);        // what the AI offers: a use left, and its precondition
    check(sw._spell.conc && !can(strike), 'it takes Concentration, and there is no strike before the cast');
    cast(B.s, B.c, sw, [B.m]);
    check(B.c.concentrating === sw.id && can(strike), 'the cast holds concentration (hit or miss) and gives the strike');
    check(B.s.v2Holding(B.c, B.s.v2Ctx(B.c, B.s.speedOf(B.c))) > 0, 'the AI counts the strikes to come as what it holds');
    B.s.spend(B.c, sg); B.s.current = B.c; B.s.doAction(B.c, sg, B.s.plan(B.c, sg, 0)); B.s.current = null;
    check(B.c.concentrating === sg.id && !can(strike) && can(sw), 'Spirit Guardians replaces it: the strike is gone and the spell can be cast again');
    for (const why of ['incapacitated', 'knocked out']) {
      B = setup('Ogre'); cast(B.s, B.c, sw, [B.m]);
      B.s.endConcentration(B.c, why);
      check(!can(strike), 'the strike ends with the concentration (' + why + ')');
    }
    B = setup('Ogre'); cast(B.s, B.c, sw, [B.m]);
    for (let i = 0; i < 40 && B.c.concentrating; i++) { B.c.hp = B.c.maxHp; B.s.damage(B.m, B.c, 30, {}); }
    check(!B.c.concentrating && !can(strike), 'a failed Constitution save takes the weapon away');

    // the strike's damage as the engine gets it
    const dealt = (s, u, a, t) => { let dpr = null; const real = s.resolveAttackAction; s.resolveAttackAction = function (x, q, ts, o) { dpr = q.dpr; return real.call(this, x, q, ts, o); }; cast(s, u, a, [t]); delete s.resolveAttackAction; return dpr; };
    B = setup('Ogre'); B.c.castAt = 3; cast(B.s, B.c, sw, [B.m]);
    check(dealt(B.s, B.c, strike, B.m) === '1d8 + 4 + 1d8', 'cast with a level-3 slot, the later strikes deal the extra die too');
    B = setup('Ogre'); B.c.castAt = 2; cast(B.s, B.c, sw, [B.m]);
    check(dealt(B.s, B.c, strike, B.m) === '1d8 + 4', 'with a level-2 slot they do not');

    // a melee spell attack: a foe next to the caster gives no Disadvantage
    B = setup('Ogre'); B.m.x = 9; B.m.y = 10; cast(B.s, B.c, sw, [B.m]);
    const disOf = a => { let dis = null; const real = B.s.d20; B.s.d20 = function (adv, d) { dis = d; return real.apply(this, arguments); }; B.s.attackRoll(B.c, B.m, a); delete B.s.d20; return dis; };
    check(B.s.dist(B.c, B.m) <= 5 && disOf(strike) === false && B.s.meleeSwing(B.c, B.m, strike), 'the strike next to a foe is a melee attack with no Disadvantage');
    check(disOf(act(B.c, /^Guiding Bolt/)) === true, 'a ranged spell attack there has Disadvantage');
  }

  section('War God\'s Blessing: Spiritual Weapon without Concentration');
  {
    const c = P9.sheet('Cleric (War Domain)', ['Class Features: War God\'s Blessing', 'Spellcasting: save DC 15, +7 to hit', 'Spells: Spiritual Weapon, Spirit Guardians'], { level: 6 });
    c.actions.forEach((a, i) => { a.id = a.id || 'wg' + i; }); c.mode = 'custom'; c.count = 1;
    const b = R2.board([[c, 8, 8]], [[R2.srd('Ogre'), 14, 8]], { seed: 3 }), s = b.s, u = b.p[0], m = b.f[0];
    const wg = act(u, /^War God's Blessing: Spiritual Weapon$/), strike = act(u, /^War God's Blessing: Spiritual Weapon \(strike\)/), sg = act(u, /^Spirit Guardians/);
    check(wg && strike && !wg._spell.conc, 'the sheet\'s Channel Divinity copy takes no Concentration');
    const can = a => s.usable(u, a) && s.condOk(u, a);
    check(!can(strike), 'no strike before the cast');
    cast(s, u, wg, [m]);
    check(!u.concentrating && can(strike), 'the weapon is up with nothing held');
    s.spend(u, sg); s.current = u; s.doAction(u, sg, s.plan(u, sg, 0)); s.current = null;
    check(u.concentrating === sg.id && can(strike), 'and it keeps striking while Spirit Guardians is held');
  }
}
