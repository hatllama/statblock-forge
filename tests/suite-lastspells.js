/* The last spells (docs/ai-v2.md "The last spells"): the spells that were "not playable" and now have a model. */
'use strict';
const { Tac, check, section, part } = require('./harness.js');
const { R2, BAN, P9 } = require('./lib-builders.js');

if (part('lastspells')) {
section('The last spells 1: cast before the day (Foresight, Heroes\' Feast, Mind Blank) and at a rest (Regenerate)');
{
  // a caster with the spell and every slot, who may spend all of them in the morning
  const morning = (spell, others) => {
    const wiz = BAN.give(R2.pc('Wizard'), spell);
    const sim = new Tac.Sim({ seed: 4 });
    sim.encountersLeft = 2;
    const party = Tac.expandTeam([wiz].concat(others || [R2.pc('Fighter'), R2.pc('Cleric')]), 'party', true);
    const notes = Tac.morningCasts(party, sim, { morningShare: 1 });
    return { sim, party, notes };
  };
  {
    const { sim, party, notes } = morning('foresight');
    const held = party.filter(u => u.buffs.some(b => /foresight/i.test(b.name)));
    const u = held[0];
    check(held.length === 1 && notes.some(n => /Foresight/.test(n.text)), 'Foresight is cast in the morning on one creature: ' + notes.map(n => n.text).join(' | '));
    check(!!u && sim.has(u, ['Attacks with Advantage']) && sim.has(u, ['Is attacked with Disadvantage']) && sim.saveBuffAdv(u, false), 'Foresight: Advantage on attacks and saves, Disadvantage against it');
    const a = party[0].actions.find(x => /foresight/i.test(x.name));
    check(!sim.usable(party[0], a), 'Foresight is never a turn option (a 1-minute cast)');
    Tac.longRestAll(party, [], sim);
    check(!(u.dayBuffs || []).some(d => d.kind === 'foresight'), 'a long rest ends it (it is not put back for the next fight)');
  }
  {
    const { sim, party, notes } = morning("heroes' feast");
    const fed = party.filter(u => u.feast > 0);
    const f = party[1], mx = f.maxHp - (f.aided || 0), gain = f.feast;     // the wizard's Aid comes off at the rest too
    check(fed.length === 3 && notes.some(n => /Heroes' Feast/i.test(n.text)), `Heroes' Feast feeds the whole party (${fed.length}): ` + notes.map(n => n.text).join(' | '));
    check(gain >= 2 && gain <= 20, `+2d10 max HP (${gain})`);
    sim.addBuff(f, party[0], { id: 'fear', name: 'Fear', ext: {} }, { duration: 'entire encounter', condition: 'Frightened' });
    sim.addBuff(f, party[0], { id: 'poi', name: 'Poison', ext: {} }, { duration: 'entire encounter', condition: 'Poisoned' });
    check(!sim.has(f, ['Frightened']) && !sim.has(f, ['Poisoned']), 'immune to Frightened and Poisoned');
    check(Tac.damageMultFor({ ext: { damageType: 'poison' } }, f) === 0.5, 'resistance to poison');
    Tac.longRestAll(party, [], sim);
    check(f.maxHp === mx - gain && !f.feast, 'a long rest takes the extra HP back');
  }
  {
    const { sim, party } = morning('mind blank');
    const u = party.find(o => o.buffs.some(b => /mind blank/i.test(b.name)));
    check(!!u, 'Mind Blank is cast in the morning');
    if (u) {
      check(Tac.damageMultFor({ ext: { damageType: 'psychic' } }, u) === 0, 'immune to psychic damage');
      sim.addBuff(u, party[0], { id: 'ch', name: 'Charm', ext: { charm: true } }, { duration: 'entire encounter', condition: 'Incapacitated' });
      check(!sim.has(u, ['Charmed']) && !sim.has(u, ['Incapacitated']), 'immune to Charmed');
    }
  }
  {
    const cleric = BAN.give(R2.pc('Cleric'), 'regenerate');
    const sim = new Tac.Sim({ seed: 2 });
    const party = Tac.expandTeam([cleric, R2.pc('Fighter')], 'party', true), f = party[1];
    f.hp = 5;
    const notes = Tac.restHeals(party, sim);
    check(notes.some(n => /Regenerate/i.test(n.text)) && f.hp >= 5 + 19, `Regenerate at a short rest on the one creature hurt (${f.hp})`);
  }
  { let err = '';
    try {
      for (let seed = 1; seed <= 6; seed++) {
        const wiz = ['foresight', "heroes' feast", 'mind blank'].reduce((c, s) => BAN.give(c, s), R2.pc('Wizard'));
        Tac.runDay({ players: [wiz, BAN.give(R2.pc('Cleric'), 'regenerate'), R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Ogre')] }, { shortRest: true, monsters: [R2.srd('Mage')] }, { longRest: true, monsters: [R2.srd('Ogre')] }] }, { seed, record: seed === 3, morningShare: 1 });
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the morning spells run: ' + err);
  }
}

section('The last spells 2: shape-change (Shapechange, Animal Shapes, True Polymorph, Alter Self)');
{
  const forms = new Tac.Sim({}).shapeForms({ ext: { shape: { kind: 'polymorph' } } });       // no target: every form
  check(['Polar Bear', 'Giant Scorpion', 'Hippopotamus', 'Giant Ape', 'Tyrannosaurus Rex'].every(n => forms.some(f => f.name === n)), 'the bigger forms are in SHAPE_FORMS');
  const animal = new Tac.Sim({}).shapeForms({ ext: { shape: { kind: 'animal' } } });
  check(animal.some(f => f.name === 'Hippopotamus') && !animal.some(f => f.name === 'Giant Ape' || f.cr > 4), 'Animal Shapes: Large or smaller, CR 4 or lower');
  {
    const wiz = BAN.give(R2.pc('Wizard'), 'shapechange', 30);
    const { s, p } = R2.board([[wiz, 5, 5]], [[R2.srd('Ogre'), 9, 5]]), u = p[0], a = BAN.act(u, /^Shapechange$/), hp = u.hp, int = s.saveBonusFor(u, 'int');
    check(s.usable(u, a), 'Shapechange can be cast');
    BAN.cast(s, u, a, u);
    const f = u.shape && forms.find(x => x.name === u.shape.form);
    check(!!f && u.shape.kind === 'change' && u.temp === f.hp && u.hp === hp && u.concentrating === a.id, `Shapechange: a ${u.shape && u.shape.form} (CR ${f && f.cr}) with ${u.temp} temporary HP, its own HP kept, concentration held`);
    check(!!f && f.cr <= 5, 'the form is no higher than the caster\'s level');
    check(u.hasSpells && u.actions.some(x => x._spell && x.type === 'atk') && s.saveBonusFor(u, 'int') === int, 'it keeps its spells and its Intelligence save');
    check(!u.actions.some(x => /^Leave/.test(x.name)) && !s.usable(u, a), 'no bonus action out, no second Shapechange');
    s.endConcentration(u, 'test');
    check(!u.shape && u.temp === 0 && u.n === 1, 'losing concentration ends it; the temporary HP left vanish');
  }
  {
    const cl = BAN.give(R2.pc('Cleric'), 'animal shapes', 30);
    const { s, p } = R2.board([[cl, 5, 5], [R2.pc('Fighter'), 5, 7], [R2.pc('Wizard'), 3, 5]], [[R2.srd('Ogre'), 12, 5]]), u = p[0], a = BAN.act(u, /^Animal Shapes$/);
    s.current = u; u.slotTurn = -1; s.spend(u, a); s.doAction(u, a, { targets: [p[1], p[2]] }); s.current = null;
    const fm = o => o.shape && forms.find(x => x.name === o.shape.form);
    check(p[1].shape && p[2].shape && !u.shape && !u.concentrating, `Animal Shapes: the two targets change (${fm(p[1]) && fm(p[1]).name}, ${fm(p[2]) && fm(p[2]).name}), no concentration`);
    check([p[1], p[2]].every(o => fm(o) && fm(o).cr <= 4 && o.n <= 2 && o.temp === fm(o).hp), 'each a Large or smaller beast of CR 4 or lower, temporary HP = its HP');
    check(!p[2].hasSpells && p[2].actions.every(x => !x._spell) && p[2].actions.some(x => x.name === 'Leave Animal Shapes'), 'no spells in the form; a bonus action ends it');
    s.current = p[2]; s.doAction(p[2], BAN.act(p[2], /^Leave Animal Shapes$/), { targets: [p[2]] }); s.current = null;
    check(!p[2].shape && p[2].temp === 0 && p[2].hasSpells, 'leaving it: its own body and spells back, the temporary HP gone');
    check(s.v2AnimalValue(u, a, p[2]) > 0 && s.v2AnimalValue(u, a, s.units.find(o => o.team !== u.team)) === 0, 'the AI prices it on a friend, never on a foe');
  }
  {
    const wiz = BAN.give(R2.pc('Wizard'), 'true polymorph', 30);
    const { s, p, f } = R2.board([[wiz, 5, 5]], [[R2.srd('Ogre'), 9, 5]]), u = p[0], t = f[0], a = BAN.act(u, /^True Polymorph$/);
    BAN.cast(s, u, a, t);
    check(t.removed && t.removed.kind === 'object' && !t.onBoard && u.concentrating === a.id, 'True Polymorph: the Ogre is an object, off the fight while it is held');
    s.endConcentration(u, 'test');
    check(!t.removed && t.onBoard && !t.dead, 'losing concentration gives it back');
  }
  {
    const wiz = BAN.give(R2.pc('Wizard'), 'alter self');
    const { s, p, f } = R2.board([[wiz, 5, 5]], [[R2.srd('Ogre'), 6, 5]]), u = p[0], a = BAN.act(u, /^Alter Self$/);
    check(a && a.type === 'atk' && /1d6/.test(String(a.dpr)) && a._spell.conc && a.ext.damageType === 'slashing', `Alter Self: a 1d6 slashing strike held by concentration (${a && a.dpr})`);
    BAN.cast(s, u, a, f[0]);
    const slots = u.slots.slice();
    check(u.concentrating === a.id && s.sustaining(u, a) && s.usable(u, a), 'it strikes again on later turns without a slot');
    s.current = u; u.slotTurn = -1; s.spend(u, a); s.current = null;
    check(u.slots.join() === slots.join(), 'no slot spent on the later strikes');
  }
  {
    const wiz = ['shapechange', 'true polymorph'].reduce((c, sp) => BAN.give(c, sp, 30), R2.pc('Wizard'));
    const { s, p, f } = R2.board([[wiz, 5, 5], [R2.pc('Fighter'), 6, 6]], [[R2.srd('Hill Giant'), 12, 5], [R2.srd('Ogre'), 12, 8]]), u = p[0];     // a removal is worth the fight the others go on with
    s.current = u;
    const ctx = s.v2Ctx(u, 30);
    check(s.v2SelfValue(u, BAN.act(u, /^Shapechange$/), ctx) > 0 && s.v2Value(u, BAN.act(u, /^True Polymorph$/), f[0], ctx).val > 0, 'the AI prices Shapechange on itself and True Polymorph on a foe');
    s.current = null;
  }
  // the AI's slot pacing keeps a lone 8th or 9th-level slot on a level-5 build for a fight worth it: one hard fight a day
  { let err = '', changes = 0;
    try {
      // 24 days: only the Druid's Animal Shapes is ever cast here, 19 changes in 48 days before long range and 9 after (the giants and ogres
      // throw some rocks and javelins from long range now), so 12 days could hold none
      for (let seed = 1; seed <= 24; seed++) {
        const wiz = ['shapechange', 'true polymorph', 'alter self'].reduce((c, sp) => BAN.give(c, sp), R2.pc('Wizard'));
        const res = Tac.runDay({ players: [wiz, BAN.give(R2.pc('Druid'), 'animal shapes'), R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Hill Giant'), R2.srd('Ogre')] }] }, { seed, record: true });
        for (const r of res) for (const e of r.events) if (/becomes a|turned into a harmless object/.test(e.text || '')) changes++;
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the shape spells run: ' + err);
    check(changes > 0, `the AI uses them (${changes} changes in 24 days)`);
  }
}

section('The last spells 3: companions cast before the day (Find Familiar, Animate Dead, Create Undead, Simulacrum)');
{
  const morning = (spells, cls) => {
    const c = [].concat(spells).reduce((x, s) => BAN.give(x, s), R2.pc(cls || 'Wizard'));
    if (c.ext.spellbook) c.ext.spellbook.spells = c.ext.spellbook.spells.filter(s => s.name !== 'Mage Armor');          // its own morning cast would share the slots counted here
    const sim = new Tac.Sim({ seed: 4 });
    sim.encountersLeft = 2;
    const party = Tac.expandTeam([c, R2.pc('Fighter')], 'party', true), u = party[0], slots = u.slots.slice();
    const notes = Tac.morningCasts(party, sim, { morningShare: 1 });
    return { sim, party, u, notes, slots, pets: sim.dayPets || [] };
  };
  {
    const { u, pets, notes, slots } = morning('find familiar');
    const owl = pets[0];
    check(pets.length === 1 && owl.name === 'Familiar (Owl)' && owl.maxHp === 1 && owl.fly === 60 && owl.owner === u.uid, 'Find Familiar: an Owl familiar this morning: ' + notes.map(n => n.text).join(' | '));
    check(u.slots[0] === slots[0] - (notes.some(n => /Find Familiar/.test(n.text)) ? 0 : 1) && owl.summon.turn === 'roll' && owl.summon.command === 'free', 'cast as a ritual (no slot); it rolls its own initiative and needs no command');
  }
  {
    const { u, pets, slots } = morning('animate dead');
    const cmd = u.actions.find(a => a.ext && a.ext.group);
    const L = slots.findIndex((n, i) => n !== u.slots[i]) + 1;
    check(pets.length >= 1 && pets.every(o => o.name === 'Skeleton' && o.maxHp === 13 && o.summon.command === 'bonus'), `Animate Dead: ${pets.length} Skeletons (a level ${L} slot)`);
    check(pets.length === 1 + 2 * (L - 3), 'one Skeleton, two more per slot level above 3rd');
    check(!!cmd && cmd.actionSlot === 1 && cmd.ext.group.length === pets.length, 'one bonus action commands them all');
  }
  {
    const { pets } = morning('create undead');
    check(pets.length >= 3 && pets.every(o => o.name === 'Ghoul' && o.actions.some(a => a.riderEffect)), `Create Undead: ${pets.length} Ghouls (three at 6th, one more per level)`);
  }
  {
    const { u, pets, slots } = morning('simulacrum');
    const c = pets[0];
    check(pets.length === 1 && c.maxHp === Math.floor(u.tpl.hp / 2) && c.tpl.type === 'construct' && c.slots && c.actions.some(a => a._spell), `Simulacrum: a copy at half HP (${c && c.maxHp}), a construct, with the caster's spells`);
    check(u.slots.join() === slots.join() && u.simMade, 'no slot today (made before the run), once');
  }
  // whole days: the undead fight and are commanded, go at the long rest and come back the next morning; the Simulacrum is made once
  { let err = '', cmds = 0, undead = 0, copies = 0;
    try {
      for (let seed = 1; seed <= 6; seed++) {
        const wiz = ['animate dead', 'find familiar', 'simulacrum'].reduce((c, sp) => BAN.give(c, sp), R2.pc('Wizard'));
        const res = Tac.runDay({ players: [wiz, R2.pc('Fighter'), R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre')] }, { longRest: true, monsters: [R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true });
        for (const r of res) for (const e of r.events) if (/commands Skeleton/.test(e.text || '')) cmds++;
        res.forEach(r => { undead += (r.companions || []).filter(o => /Skeleton/.test(o.name)).length; copies += (r.companions || []).filter(o => /simulacrum/.test(o.name)).length; });
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the morning summons run: ' + err);
    check(cmds > 0 && undead > 0, `the Skeletons fight, commanded (${cmds} commands, ${undead} Skeleton-fights)`);
    check(copies > 0 && copies <= 12, `one Simulacrum a run, kept over the long rest (${copies} in 12 fights)`);
  }
  {
    const wiz = BAN.give(R2.pc('Wizard'), 'animate dead');
    const sim = new Tac.Sim({ seed: 1 });
    sim.encountersLeft = 1;
    const party = Tac.expandTeam([wiz], 'party', true), u = party[0];
    Tac.morningCasts(party, sim, { morningShare: 1 });
    const pets = sim.dayPets;
    Tac.longRestAll(party, pets, sim);
    check(pets.length === 0 && !u.actions.some(a => a.ext && a.ext.group), 'a long rest ends the day\'s undead and their command');
  }
}

section('The last spells 4: zones (Silence, Globe of Invulnerability, Plant Growth, Blade Barrier\'s cover)');
{
  // an area spell cast at t from where u stands
  const zcast = (s, u, a, t) => { s.current = u; u.slotTurn = -1; s.spend(u, a); const ac = s.areaCatch(a, t, u.x, u.y, [t], u); const r = s.doAction(u, a, { targets: [t], area: ac }); s.current = null; return { r, ac }; };
  const spellOf = o => o.actions.find(a => a._spell || (a.ext && a.ext.innateSpell));
  {
    const cl = BAN.give(R2.pc('Cleric'), 'silence');
    const { s, p, f } = R2.board([[cl, 5, 5]], [[R2.srd('Mage'), 12, 5], [R2.srd('Mage'), 22, 5]]), u = p[0], m = f[0], far = f[1], a = BAN.act(u, /^Silence$/);
    const sp = spellOf(m);
    check(!!sp && s.usable(m, sp), `the Mage can cast (${sp && sp.name})`);
    zcast(s, u, a, m);
    check(s.zones.some(z => z.silence) && s.silentAt(m) && !s.silentAt(far) && u.concentrating === a.id, 'Silence: a zone around the Mage, held by concentration');
    check(!s.usable(m, sp) && s.usable(far, spellOf(far)), 'no spell with a Verbal component inside; outside as before');
    const noV = Object.assign({}, sp, { ext: Object.assign({}, sp.ext, { noV: true }) });
    check(BAN.SD.counterspell.e.noV && BAN.SD['ice knife'].e.noV && !(BAN.SD.fireball.e && BAN.SD.fireball.e.noV) && s.usable(m, noV), 'a spell with no Verbal component (Counterspell, Ice Knife…) can still be cast');
    const hp = m.hp;
    s.damage(u, m, 10, { type: 'thunder' });
    check(m.hp === hp, 'no Thunder damage inside');
    s.damage(u, m, 10, { type: 'fire' });
    check(m.hp === hp - 10, 'other damage as before');
    s.endConcentration(u, 'test');
    check(!s.anySilence && s.usable(m, sp), 'it ends with concentration');
  }
  {
    const cl = BAN.give(R2.pc('Cleric'), 'globe of invulnerability');
    const { s, p, f } = R2.board([[cl, 5, 5], [R2.pc('Fighter'), 6, 5]], [[R2.srd('Mage'), 12, 5]]), u = p[0], ally = p[1], m = f[0], a = BAN.act(u, /^Globe of Invulnerability$/i);
    BAN.cast(s, u, a, u);
    const z = s.zones.find(o => o.globe);
    check(!!z && z.globe === 5 && s.coversIn(z.cells, ally) && !s.coversIn(z.cells, m) && u.concentrating === a.id, 'Globe of Invulnerability: around the caster, against level 5 and lower');
    const sp = spellOf(m);
    check(s.globeStops(m, sp, ally) && !s.globeStops(u, sp, ally) && !s.globeStops(m, sp, m), 'a spell from outside does not reach inside; from inside it does');
    check(!s.globeStops(m, sp, ally, 6), 'a 6th-level spell gets through');
    s.current = m;
    const v = s.v2Value(m, Object.assign({}, sp, { type: 'atk' }), ally, s.v2Ctx(m, 30)).val;
    s.current = null;
    check(v === 0, 'the AI reads a spell on a creature behind it as worth nothing');
    const hp = ally.hp;
    s.current = m; s.doAction(m, sp, { targets: [ally] }); s.current = null;
    check(ally.hp === hp, 'cast anyway, it does nothing to the creature inside');
  }
  {
    const dr = BAN.give(R2.pc('Druid'), 'plant growth');
    const { s, p, f } = R2.board([[dr, 3, 5]], [[R2.srd('Ogre'), 14, 5]]), u = p[0], o = f[0], a = BAN.act(u, /^Plant Growth$/i);
    zcast(s, u, a, o);
    const W = s.W, T = s.T;
    check(T.rough[o.x + o.y * W] === 3 && T.rough[u.x + 1 + u.y * W] === 0, 'Plant Growth: the ground by the foe costs 4 ft a foot; the caster\'s side is left out');
    const z = s.zones.find(q => q.rough === 3);
    check(!!z && !u.concentrating, 'instantaneous: no concentration');
    const before = o.x; o._steps = 0;
    const path = [{ x: o.x - 1, y: o.y }];
    s.moveAlongSteps(o, path, []);
    check(o._steps === 4 && o.x === before - 1, `one square of overgrowth costs four (${o._steps})`);
  }
  {
    const cl = BAN.give(R2.pc('Cleric'), 'blade barrier');
    const { s, p, f } = R2.board([[cl, 3, 5]], [[R2.srd('Ogre'), 14, 5]]), u = p[0], o = f[0], a = BAN.act(u, /^Blade Barrier$/i);
    zcast(s, u, a, o);
    const z = s.zones.find(q => q.cover === 5), cells = z ? [...z.cells] : [];
    const W = s.W, c = cells.find(i => i % W > u.x + 1 && i % W < o.x - 1);
    check(!!z && cells.length > 0, 'Blade Barrier leaves a wall zone with cover');
    if (c !== undefined) {
      const cx = c % W, cy = (c / W) | 0;
      check(s.coverBetween(cx - 2, cy, cx + 2, cy, 0, 0) === 5, 'three-quarters cover (+5) through it');
    }
  }
  { let err = '', seen = { silence: 0, globe: 0, growth: 0 };
    try {
      for (let seed = 1; seed <= 10; seed++) {
        // half casters with nothing bigger to cast (a Wizard's Fireball rightly beats both); open: the party knows the Mages cast.
        // The Ranger leaves Entangle home: since scan step 7 (w.areaExpose) it opens with it and spends the slots Globe needs
        // and holds concentration on it (200 days: Globe 55 → 17, win 57.0% → 54.5% ± 3.5, damage taken the same), a fair pick, not what this checks
        const ranger = BAN.give(R2.pc('Ranger'), 'globe of invulnerability');
        ranger.ext.spellbook.spells = ranger.ext.spellbook.spells.filter(a => a.name !== 'Entangle');
        const res = Tac.runDay({ players: [BAN.give(R2.pc('Paladin'), 'silence'), ranger, BAN.give(R2.pc('Druid'), 'plant growth'), R2.pc('Fighter')],
          encounters: [{ monsters: seed % 2 ? [R2.srd('Mage'), R2.srd('Mage')] : [R2.srd('Ogre'), R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true, know: { party: 'open', foes: 'open' } });
        for (const r of res) for (const e of r.events) {
          if (/^Silence.*no sound/.test(e.text || '')) seen.silence++;
          if (/Globe of Invulnerability.*: no spell/i.test(e.text || '')) seen.globe++;
          if (/Plant Growth.*difficult/.test(e.text || '')) seen.growth++;
        }
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the zone spells run: ' + err);
    check(seen.silence > 0 && seen.globe > 0 && seen.growth > 0, `the AI casts each (${JSON.stringify(seen)} in 10 fights)`);
  }
}

section('The last spells 5: Jump, Spider Climb, Pass without Trace, Time Stop, Vow of Enmity');
{
  const SD = BAN.SD;
  check(SD['jump'].e.speedBonus === 20 && SD['jump'].bonus && SD['spider climb'].c && SD['pass without trace'].e.stealth === 10 && SD['time stop'].e.timeStop === '1d4 + 1',
    'the spell data: Jump +20 ft (a bonus action), Spider Climb (concentration), Pass without Trace +10, Time Stop 1d4 + 1 turns');
  check(!Tac.SpellUnmodelled || ['jump', 'spider climb', 'pass without trace', 'time stop'].every(n => !(n in Tac.SpellUnmodelled)), 'none of them is listed as unplayable');
  {
    const dr = BAN.give(R2.pc('Druid'), 'jump');
    const { s, p } = R2.board([[dr, 3, 5], [R2.pc('Fighter'), 4, 5]], [[R2.srd('Ogre'), 14, 5]]), u = p[0], f = p[1], a = BAN.act(u, /^Jump$/i);
    const sp = s.speedOf(f);
    BAN.cast(s, u, a, f);
    check(s.speedOf(f) === sp + 20 && a.actionSlot === 1, `Jump: +20 ft of movement (${sp} → ${s.speedOf(f)}), a bonus action`);
  }
  {
    const cells = {}; for (let y = 0; y < 16; y++) cells['8,' + y] = { h: 4 };
    const wz = BAN.give(R2.pc('Wizard'), 'spider climb');
    const { s, p } = R2.board([[wz, 3, 5], [R2.pc('Fighter'), 7, 5]], [[R2.srd('Ogre'), 14, 5]], { cells }), u = p[0], f = p[1], a = BAN.act(u, /^Spider Climb$/i);
    check(!f.climb && s.climbChance(f) < 1, 'without it a wall of 20 ft is a climb check');
    BAN.cast(s, u, a, f);
    check(f.climb === f.speed && s.climbChance(f) === 1 && u.concentrating === a.id, `Spider Climb: a Climb Speed equal to its Speed (${f.climb})`);
    f._steps = 0; s.moveAlongSteps(f, [{ x: 8, y: 5 }], []);
    check(f.x === 8 && f._steps === 1, `climbing up costs no extra (${f._steps})`);
    const ctx = s.v2Ctx(u, 30);
    check(s.v2AllyValue(u, a, R2.board([[R2.pc('Fighter'), 7, 5]], [[R2.srd('Ogre'), 14, 5]], { cells }).p[0], ctx) >= 0, 'the AI values it where there are heights');
    s.endConcentration(u, 'test');
    check(!f.climb, 'it goes with the concentration');
  }
  {
    const rg = BAN.give(R2.pc('Ranger'), 'pass without trace');
    const rog = R2.pc('Rogue');
    const { s, p } = R2.board([[rg, 3, 5], [rog, 5, 5], [R2.pc('Fighter'), 20, 5]], [[R2.srd('Ogre'), 14, 12]], { cells: { '10,5': { t: 'wall' } } }), u = p[0], r = p[1], far = p[2], a = BAN.act(u, /^Pass without Trace$/i);
    check(s.stealthOf(r) === 0, 'no bonus before it');
    BAN.cast(s, u, a, u);
    check(s.stealthOf(r) === 10 && s.stealthOf(u) === 10 && s.stealthOf(far) === 0, 'Pass without Trace: +10 for its side within 30 ft, not beyond');
    const h = r.actions.find(x => x.type === 'buff' && x.target === 'self' && x.buff && x.buff.condition === 'Invisible' && x.buff.duration === '1 round');
    if (h) {
      let ok = 0, n = 40;
      for (let i = 0; i < n; i++) { r.buffs = r.buffs.filter(b => b.expiry !== 'hide'); s.doAction(r, h, { targets: [r] }); if (r.buffs.some(b => b.expiry === 'hide')) ok++; }
      check(ok === n, `a Rogue's Hide (${Math.round(((h.ext && h.ext.successChance) || 1) * 100)}%) never fails with +10 (${ok}/${n})`);
      const dc = r.buffs.find(b => b.expiry === 'hide').dc;
      check(dc >= 20, `its Stealth total is higher (${dc})`);
    } else check(false, 'the Rogue has a Hide');
    const ctx = s.v2Ctx(u, 30);
    check(s.v2SelfValue(u, a, ctx) === -Infinity, 'not cast again while it holds');
  }
  {
    const wz = BAN.give(R2.pc('Wizard'), 'time stop');
    const { s, p, f } = R2.board([[wz, 3, 5], [R2.pc('Fighter'), 4, 6]], [[R2.srd('Ogre'), 6, 5]]), u = p[0], o = f[0], a = BAN.act(u, /^Time Stop$/i);
    BAN.cast(s, u, a, u);
    check(u.timeStop >= 2 && u.timeStop <= 5 && !u.concentrating, `Time Stop: 1d4 + 1 turns (${u.timeStop})`);
    o.reaction = true;
    let turns = 0, reacted = null;
    const turn0 = s.turn;
    s.turn = function (x) { if (x === u) { turns++; reacted = reacted || o.reaction; } return turn0.call(this, x); };
    const n = u.timeStop;
    s.current = u; s.stoppedTime(u); s.current = null;
    s.turn = turn0;
    check(turns >= 1 && turns <= n && reacted === false && o.reaction === true, `its turns in a row, no reactions meanwhile, given back after (${turns} of ${n})`);
    u.timeStop = 3;
    s.doAction(u, BAN.act(u, /^Fire Bolt/i) || u.actions.find(x => x.type === 'atk'), { targets: [o] });
    check(u.timeStop === 0 && s.events.some(e => /Time Stop ends/.test(e.text || '')), 'it ends when an action reaches another creature');
    const v = s.v2SelfValue(u, a, s.v2Ctx(u, 30));
    check(v > 0, `the AI values it (${v.toFixed(1)})`);
  }
  {
    const pa = P9.sheet('Paladin', ['Features: Vow of Enmity'], { scores: 'STR 18 (+4)  DEX 10 (+0)  CON 14 (+2)  INT 8 (-1)  WIS 12 (+1)  CHA 16 (+3)' });
    const vw = P9.act(pa, /Vow of Enmity/);
    check(vw && vw.actionSlot === 5 && vw.ext.vow && vw.ext.resource === 'Channel Divinity' && pa.ext.resources['Channel Divinity'].uses === 2, 'Vow of Enmity: a passive on the Paladin\'s Channel Divinity');
    check(!P9.act(P9.sheet('Paladin', [], { level: 5 }), /Vow of Enmity/), 'not without the subclass or the name');
    const { s, p, f } = R2.board([[pa, 5, 5]], [[R2.srd('Ogre'), 7, 5], [R2.srd('Ogre'), 7, 8], [R2.srd('Ogre'), 25, 5]]), u = p[0];
    const a = u.actions.find(x => x.ext && x.ext.vow);
    s.vowUp(u, a, false);
    const b = u.buffs.find(x => x.vow), t = b && s.byId[b.mark];
    check(!!t && t.team === 'foes' && s.dist(u, t) <= 30 && u.uses.get('res:Channel Divinity') === 1, `the vow goes on a foe within 30 ft (${t && t.name}), one use spent`);
    const other = f.find(x => x !== t);
    check(s.featureAdv(u, t) === 'vow' && s.featureAdv(u, other) === '', 'Advantage against it only');
    s.vowUp(u, a, true);
    check(u.uses.get('res:Channel Divinity') === 1, 'not spent again while it holds');
    t.hp = 0; t.dead = true;
    s.vowUp(u, a, true);
    const b2 = u.buffs.find(x => x.vow);
    check(b2 && b2.mark !== t.uid && s.dist(u, s.byId[b2.mark]) <= 30 && u.uses.get('res:Channel Divinity') === 1, 'when it drops the vow moves, free');
  }
  { let err = '', seen = { tstop: 0, pwt: 0, vow: 0 };
    const walls = {}; for (let y = 3; y <= 12; y += 3) for (let x = 8; x <= 20; x += 4) walls[x + ',' + y] = { t: 'wall' };     // pillars to hide behind
    const clumsy = id => { const r = R2.pc('Rogue'); r.id = id; r.actions.forEach(x => { if (/Hide/.test(x.name) && x.ext) x.ext.successChance = 0.45; }); return r; };      // Hide 45%
    {
      // Pass without Trace: worth more than its slot to three clumsy Rogues among pillars, nothing on an open field
      const { s, p } = R2.board([[BAN.give(R2.pc('Druid'), 'pass without trace'), 3, 5], [clumsy('a'), 4, 6], [clumsy('b'), 4, 4], [clumsy('c'), 2, 6]], [[R2.srd('Ogre'), 14, 5]], { cells: walls });
      const u = p[0], a = BAN.act(u, /^Pass without Trace$/i), v = s.v2SelfValue(u, a, s.v2Ctx(u, 30));
      const open = R2.board([[BAN.give(R2.pc('Druid'), 'pass without trace'), 3, 5], [clumsy('a'), 4, 6]], [[R2.srd('Ogre'), 14, 5]]);
      const v0 = open.s.v2SelfValue(open.p[0], BAN.act(open.p[0], /^Pass without Trace$/i), open.s.v2Ctx(open.p[0], 30));
      check(v > s.v2PaceCost(u, a, v, 2) && v0 === 0, `the AI's Pass without Trace: ${v.toFixed(1)} among pillars (above its slot's price), ${v0} in the open`);
    }
    try {
      for (let seed = 1; seed <= 6; seed++) {
        const pa = P9.sheet('Paladin', ['Features: Vow of Enmity'], { scores: 'STR 18 (+4)  DEX 10 (+0)  CON 14 (+2)  INT 8 (-1)  WIS 12 (+1)  CHA 16 (+3)' });
        const res = Tac.runDay({ players: [BAN.give(R2.pc('Wizard'), 'time stop'), BAN.give(R2.pc('Ranger'), 'pass without trace'), clumsy('rogA'), clumsy('rogB'), pa],
          encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true, layout: { terrain: { cells: walls } } });
        for (const r of res) for (const e of r.events) {
          if (/Time Stop, \d turns/.test(e.text || '')) seen.tstop++;
          if (/: Pass without Trace/i.test(e.text || '')) seen.pwt++;
          if (/: Vow of Enmity/i.test(e.text || '')) seen.vow++;
        }
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with them run: ' + err);
    // not expected here: Time Stop (a level-5 Wizard's one 9th-level slot is priced far above a few free turns of its cantrips) and Pass without
    // Trace (the Ranger's attack is worth more than an action on it); both are checked by value above
    check(seen.vow > 0, `the Vow is used (${JSON.stringify(seen)} in 6 fights)`);
  }
}
} // part lastspells
