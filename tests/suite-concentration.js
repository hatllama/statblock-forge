/* Phase 16: concentration (docs/ai-v2.md "Phase 16"): innate spells hold it, the Incapacitated condition ends it, the same effect from two casters does not stack. */
'use strict';
const { check, section, part } = require('./harness.js');
const { R2 } = require('./lib-builders.js');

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
}
