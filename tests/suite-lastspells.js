/* The last spells (docs/ai-v2.md "The last spells"): the spells that were "not playable" and now have a model. */
'use strict';
const { Tac, check, section, part } = require('./harness.js');
const { R2, BAN } = require('./lib-builders.js');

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
      for (let seed = 1; seed <= 12; seed++) {
        const wiz = ['shapechange', 'true polymorph', 'alter self'].reduce((c, sp) => BAN.give(c, sp), R2.pc('Wizard'));
        const res = Tac.runDay({ players: [wiz, BAN.give(R2.pc('Druid'), 'animal shapes'), R2.pc('Fighter')], encounters: [{ monsters: [R2.srd('Hill Giant'), R2.srd('Ogre')] }] }, { seed, record: true });
        for (const r of res) for (const e of r.events) if (/becomes a|turned into a harmless object/.test(e.text || '')) changes++;
      }
    } catch (e) { err = e.stack; }
    check(!err, 'days with the shape spells run: ' + err);
    check(changes > 0, `the AI uses them (${changes} changes in 12 days)`);
  }
}

section('The last spells 3: companions cast before the day (Find Familiar, Animate Dead, Create Undead, Simulacrum)');
{
  const morning = (spells, cls) => {
    const c = [].concat(spells).reduce((x, s) => BAN.give(x, s), R2.pc(cls || 'Wizard'));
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
} // part lastspells
