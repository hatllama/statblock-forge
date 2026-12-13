/* Phase 16, part 2 (docs/ai-v2.md): the sheet features that were still off on the party's sheets. */
'use strict';
const fs = require('fs');
const path = require('path');
const { Tac, ROOT, check, section, part } = require('./harness.js');
const { P9, R2 } = require('./lib-builders.js');

if (part('gaps')) {
const sheet = n => P9.SR.read(fs.readFileSync(path.join(ROOT, 'tests/sheets', n), 'utf8')).player;
const party = JSON.parse(fs.readFileSync(path.join(ROOT, 'parties/zaki-party-level-5.json'), 'utf8')).players;
const pc = n => R2.cp(party.find(p => p.name === n));
const how = (c, n) => ((c.ext.features || []).find(x => x.name.toLowerCase() === n.toLowerCase()) || {}).how;
const act = (c, re) => c.actions.find(a => re.test(a.name));
const spell = (c, re) => ((c.ext.spellbook || { spells: [] }).spells).find(s => re.test(s.name));

section('Phase 16 part 2: the sheets read the features');
{
  const kr = sheet('kraax-ddb.json'), ta = sheet('tacitus-roll20.txt'), ni = sheet('niko-roll20.txt');
  for (const n of ['Nimble Escape: Disengage', 'Nimble Escape: Hide', 'Step of the Wind', 'Uncanny Metabolism']) check(how(kr, n) === 'modelled', 'Kraax sheet: ' + n + ' is played: ' + how(kr, n));
  check(kr.ext.bonusMove === 'speed' && kr.ext.stepDis && kr.ext.metabolism.die === 'd6' && kr.ext.bonusDisengage && act(kr, /^Nimble Escape: Hide$/), 'Step of the Wind, Nimble Escape and Uncanny Metabolism are on the creature');
  check(how(ta, 'Cunning Strike Withdraw') === 'modelled' && act(ta, /^Cunning Strike: Withdraw/).ext.withdraw && act(ta, /^Cunning Strike: Withdraw/).ext.sneakLess === 1, 'Tacitus sheet: Cunning Strike Withdraw is an attack a die short');
  for (const n of ['Pact of the Chain', 'Magical Cunning', 'Fey Touched']) check(how(ni, n) === 'modelled', 'Niko sheet: ' + n + ' is played: ' + how(ni, n));
  check(ni.ext.companion.length === 1 && ni.ext.companion[0].creature.ext.flyby && ni.ext.magicalCunning, 'the Owl familiar and Magical Cunning');
  check(spell(ni, /^Misty Step$/).ext.freeCast && spell(ni, /^Silvery Barbs$/).ext.freeCast && !spell(ni, /^Hex$/).ext.freeCast, 'Fey Touched: Misty Step and Silvery Barbs each once without a slot (not Hex)');
  const k2 = pc('Kraax'), n2 = pc('Niko Aris'), t2 = pc('Tacitus Sicarius');
  check(k2.ext.stepDis && k2.ext.metabolism && act(k2, /^Nimble Escape: Hide$/) && act(t2, /^Cunning Strike: Withdraw/) && n2.ext.companion && n2.ext.magicalCunning && spell(n2, /^Misty Step$/).ext.freeCast, "the party file carries the same");
}

section('Phase 16 part 2: the fight');
{
  const ogre = () => R2.srd('Ogre');
  {
    const { s, p } = R2.board([[pc('Kraax'), 5, 5]], [[ogre(), 6, 5]]);
    const k = p[0];
    k.uses.set('res:Focus Points', 1); k.hp = 10;
    s.metabolize(k);
    check(k.uses.get('res:Focus Points') === 5 && k.hp > 10 + 5 && k.uses.get('res:Uncanny Metabolism') === 0, 'Uncanny Metabolism: Focus Points back and Monk level + a die healed: ' + k.hp);
    k.uses.set('res:Focus Points', 0); s.metabolize(k);
    check(k.uses.get('res:Focus Points') === 0, 'once a long rest');
    check(s.freeDisengage(k) && s.disengagePrice(k) === 0, "a goblin monk's Disengage is free (Nimble Escape)");
    k.tpl = Object.assign({}, k.tpl, { ext: Object.assign({}, k.tpl.ext, { bonusDisengage: false }) });
    k.uses.set('res:Focus Points', 2);
    check(s.canBonusDisengage(k) && !s.freeDisengage(k), 'without one, Step of the Wind disengages for a Focus Point');
    s.payDisengage(k);
    check(k.uses.get('res:Focus Points') === 1, 'which it pays: ' + k.uses.get('res:Focus Points'));
    k.uses.set('res:Focus Points', 0);
    check(!s.canBonusDisengage(k), 'none left: no Disengage');
  }
  {
    const { s, p, f } = R2.board([[pc('Tacitus Sicarius'), 5, 5], [pc('Kraax'), 7, 5]], [[ogre(), 6, 5]]);
    const t = p[0], x = t.x;
    s.current = t; t._steps = 6; t.withdrew = s.turnSeq;
    const hp = t.hp;
    s.stepBack(t, { how: 'withdraw', x: x - 3, y: 5 }, true);
    check(t.x === x - 3 && t.hp === hp && f[0].reaction, 'Withdraw: with its move spent it still walks 15 ft away and draws no opportunity attack: x ' + t.x);
  }
  {
    // the AI weighs it: beside a slow foe, with the step away priced high enough, the turn is the attack a die short, then away
    const { s, p } = R2.board([[pc('Tacitus Sicarius'), 5, 5], [pc('Kraax'), 8, 5]], [[R2.srd('Gelatinous Cube'), 6, 5]]);
    const t = p[0]; s.current = t; t._steps = 0;
    const plain = s.v2Turn(t, 30, true);
    t.v2P = Object.assign({}, t.v2P, { w: Object.assign({}, t.v2P.w, { stepBack: 8 }) });
    const tp = s.v2Turn(t, 30, true);
    check(tp && tp.back && tp.back.how === 'withdraw' && tp.off.pl.a.ext.withdraw && !(plain.back), 'Withdraw is weighed beside the plain attack: ' + [plain.off.pl.a.name, tp && tp.off && tp.off.pl.a.name, tp && tp.back && tp.back.how]);
  }
  {
    const { s, p } = R2.board([[pc('Niko Aris'), 5, 5]], [[ogre(), 12, 5]]);
    const n = p[0], ms = n.actions.find(a => a.name === 'Misty Step') || (n.tpl.ext.spellbook && null);
    check(!!ms && s.freeCast(n, ms), 'Misty Step has its free cast');
    n.slots = n.slots.map(() => 0);
    check(s.usable(n, ms), 'usable with no slot left');
    s.spend(n, ms);
    check(!s.freeCast(n, ms) && !s.usable(n, ms), 'once a long rest');
  }
  {
    // a whole day: the familiar is there, Magical Cunning gives slots back before the last fight, the fights end
    const players = party.map(R2.cp);
    let owl = 0, cunning = 0, help = 0, withdrew = 0, meta = 0, wind = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const res = Tac.runDay({ players: R2.cp(players), encounters: [{ monsters: [ogre()] }, { monsters: [R2.srd('Owlbear')] }, { monsters: [ogre()] }] }, { seed, record: true });
      for (const r of res) {
        if (r.companions && r.companions.some(c => /Owl/.test(c.name))) owl++;
        for (const e of r.events) { if (/Magical Cunning/.test(e.text)) cunning++; if (/^Owl .*(Help|helps)/i.test(e.text)) help++; if (/withdraws after the hit/.test(e.text)) withdrew++; if (/Uncanny Metabolism/.test(e.text)) meta++; if (/Step of the Wind/.test(e.text)) wind++; }
      }
    }
    check(owl >= 6 && help > 0, `the Owl joins the fights (${owl}) and Helps (${help})`);
    check(cunning > 0 && meta > 0, `Magical Cunning (${cunning}) and Uncanny Metabolism (${meta}) are used over six days`);
    console.log(`  (Withdraw ${withdrew}, Step of the Wind ${wind})`);
  }
}
}
