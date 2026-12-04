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
} // part lastspells
