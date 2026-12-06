/* Phase 15 (docs/ai-v2.md "Phase 15"): character levels 11-20, read from the level-20 sheets in tests/sheets/high. */
'use strict';
const fs = require('fs');
const path = require('path');
const { Tac, check, section, part } = require('./harness.js');
const { P9, R2 } = require('./lib-builders.js');

if (part('phase15')) {
const HIGH = path.join(__dirname, 'sheets', 'high');
const sheet = name => P9.SR.read(fs.readFileSync(path.join(HIGH, name + '.txt'), 'utf8')).player;
const readText = text => P9.SR.read(text).player;
const feat = (c, n) => (c.ext.features || []).find(x => x.name.toLowerCase() === n.toLowerCase());
const how = (c, n) => (feat(c, n) || {}).how;
const act = (c, re) => c.actions.find(a => re.test(a.name));
const spell = (c, re) => ((c.ext.spellbook || { spells: [] }).spells).find(s => re.test(s.name));
const S = {};
fs.readdirSync(HIGH).filter(f => /\.txt$/.test(f)).forEach(f => { S[f.replace(/-20\.txt$/, '')] = sheet(f.replace(/\.txt$/, '')); });

section('Phase 15 step 1: features that already played, Indomitable, a feature line is a feature list');
{
  check(Object.keys(S).length === 12, 'a level-20 sheet for each of the 12 classes: ' + Object.keys(S).join(', '));
  const fi = S.fighter, bb = S.barbarian;
  check(fi.ext.indomitable && fi.ext.indomitable.uses === 3 && fi.ext.indomitable.bonus === 20, 'Fighter 20: Indomitable 3 uses, + Fighter level: ' + JSON.stringify(fi.ext.indomitable));
  check(how(fi, 'Indomitable') === 'modelled' && how(fi, 'Two Extra Attacks') === 'modelled' && how(fi, 'Three Extra Attacks') === 'modelled', 'Indomitable, Two and Three Extra Attacks are listed as played');
  check(how(fi, 'Ultimate Combat Superiority') === 'modelled' && how(fi, 'Improved Combat Superiority') === 'modelled', 'the Battle Master die sizes are listed as played');
  check(act(fi, /^Longsword ×4 \(Extra Attack\)$/) && act(fi, /^Longsword ×4 \(Extra Attack\)$/).targets === 4, 'four attacks at Fighter 20');
  const f13 = readText('Ana\nLevel 13 Human Fighter (Champion)\nArmor Class 18   Hit Points 120   Speed 30 ft.\nSTR 18 (+4)  DEX 12 (+1)  CON 16 (+3)  INT 10 (+0)  WIS 10 (+0)  CHA 10 (+0)\nAttacks\nLongsword | +9 | 1d8+4 slashing\n');
  check(f13.ext.indomitable && f13.ext.indomitable.uses === 2 && f13.ext.indomitable.bonus === 13, 'Fighter 13 with no feature list: Indomitable 2 uses by level');
  check(!bb.ext.brutalCritical, 'a 2024 Barbarian whose feature line has no Brutal Critical does not get it: ' + bb.ext.brutalCritical);
  check(how(S.monk, 'Heightened Focus') === 'modelled' && act(S.monk, /^Flurry of Blows/).targets === 3, 'Heightened Focus: three Flurry strikes, listed as played');
  check(how(S.paladin, 'Aura Expansion') === 'modelled', 'Aura Expansion (the 30-ft aura) is listed as played');
  check(how(S.druid, 'Wild Shape') === 'modelled' && act(S.druid, /^Wild Shape$/), 'Wild Shape is listed as played');
  check(!!spell(S.bard, /^Otto's Irresistible Dance$/), "a spell starting with o is read (Otto's Irresistible Dance; the leading o was taken for a bullet)");
  // the engine's Indomitable on a sheet-built fighter: a failed save is rolled again with + level
  const sim = new Tac.Sim({ seed: 3 });
  const u = Tac.expandTeam([fi], 'party', true)[0];
  check(u.indomitable && sim.usable && (u.uses.get('__indom') === 3), 'the unit carries 3 Indomitable uses');
}

section('Phase 15 step 2: Mystic Arcanum');
{
  const wl = S.warlock, sb = wl.ext.spellbook;
  const arc = sb.spells.filter(s => s.ext && s.ext.freeCast);
  check(arc.map(s => s.level).join() === '6,7,8,9', 'Warlock 20: one arcanum spell for each of levels 6-9: ' + arc.map(s => s.name + ' ' + s.level).join(', '));
  check(sb.slots.join() === '0,0,0,0,4,0,0,0,0' && arc.every(s => wl.ext.resources[s.ext.freeCast] && wl.ext.resources[s.ext.freeCast].uses === 1), 'four 5th-level Pact slots, and one long-rest use per arcanum');
  check(how(wl, 'Mystic Arcanum') === 'modelled', 'listed as played');
  const w13 = readText('Ivo\nLevel 13 Human Warlock (Fiend Patron)\nArmor Class 14   Hit Points 90   Speed 30 ft.\nSTR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 12 (+1)  CHA 18 (+4)\nSpell Save DC 17   Spell Attack +9\nSpells: Eldritch Blast, Circle of Death, Harm, Finger of Death, Power Word Kill\n');
  const a13 = w13.ext.spellbook.spells.filter(s => s.ext && s.ext.freeCast).map(s => s.name);
  check(a13.join() === 'Circle of Death,Finger of Death', 'Warlock 13: arcanum 6 and 7 only, the first listed of each level: ' + a13.join());
  check((w13._notes || []).some(n => /Harm \(its level's Mystic Arcanum is another spell\)/.test(n) && /Power Word Kill \(no slot that high\)/.test(n)), 'the rest are notes: ' + (w13._notes || []).join(' | '));
  // the engine: cast with no slot of that level, at its own level, once; the AI offers it as level 0
  const { s, p, f } = R2.board([[R2.cp(wl), 3, 5]], [[R2.srd('Hill Giant'), 8, 5]]);
  const u = p[0], fod = u.actions.find(a => /^Finger of Death$/.test(a.name));
  check(!!fod && s.usable(u, fod) && s.v2CastLevels(u, fod).join() === '0', 'Finger of Death is usable with no 7th-level slot; v2 offers the free cast only: ' + (fod && s.v2CastLevels(u, fod)));
  const pace = s.v2Pace(u, fod, 0);
  check(pace.base > 0, 'the free cast has a price (a 7th-level slot\'s, against its own pool): ' + JSON.stringify(pace));
  s.current = u; s.spend(u, fod); s.current = null;
  check(u.castLevel === 7 && u.slots[4] === 4 && !s.usable(u, fod), `cast at 7th level, no Pact slot spent, not again (level ${u.castLevel}, slots ${u.slots.join()})`);
  // in fights: a day of two hard fights, the arcana get cast
  let err = '', cast = 0;
  try {
    for (let seed = 1; seed <= 6; seed++) {
      const res = Tac.runDay({ players: [R2.cp(wl), R2.cp(S.fighter)], encounters: [{ monsters: [R2.srd('Stone Golem'), R2.srd('Young Red Dragon')] }, { monsters: [R2.srd('Adult Red Dragon')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) if (/Circle of Death|Finger of Death|Dominate Monster|Power Word Kill/.test(e.text || '')) cast++;
    }
  } catch (e) { err = e.stack; }
  check(!err, 'level-20 days run: ' + err);
  check(cast > 0, `the AI casts its arcana (${cast} events in 6 days)`);
}

section('Phase 15 step 3: Rogue (Devious Strikes, Elusive, Stroke of Luck, Death Strike)');
{
  const ro = S.rogue;
  const ko = act(ro, /^Cunning Strike: Knock Out/), ob = act(ro, /^Cunning Strike: Obscure/);
  check(ko && ko.ext.sneakLess === 6 && ko.riderEffect.buff.condition === 'Unconscious' && ko.ext.endsOnDamage && ko.ext.riderSave === 'con', 'Knock Out: 6 dice less, Con save or Unconscious until damaged');
  check(ob && ob.ext.sneakLess === 3 && ob.riderEffect.buff.condition === 'Blinded' && ob.ext.riderSave === 'dex', 'Obscure: 3 dice less, Dex save or Blinded');
  check(ro.ext.elusive && ro.ext.strokeLuck === 'Stroke of Luck' && ro.ext.resources['Stroke of Luck'].reset === 'sr' && ro.ext.deathStrike === 19, 'Elusive, Stroke of Luck (short rest), Death Strike DC 19');
  check(['Devious Strikes', 'Elusive', 'Stroke of Luck', 'Death Strike'].every(n => how(ro, n) === 'modelled') && how(ro, 'Slippery Mind') === 'counted' && how(ro, 'Improved Cunning Strike') === 'not modelled', 'the ledger: ' + ['Devious Strikes', 'Elusive', 'Stroke of Luck', 'Death Strike', 'Slippery Mind', 'Improved Cunning Strike'].map(n => n + ' ' + how(ro, n)).join(', '));
  // Elusive: an attacker with Advantage rolls one die
  const { s, p, f } = R2.board([[R2.cp(ro), 3, 5]], [[R2.srd('Ogre'), 4, 5]]);
  const u = p[0], og = f[0], club = og.actions.find(a => a.type === 'atk');
  s.addBuff(u, og, { id: 'pr', name: 'Prone', ext: {} }, { duration: 'entire encounter', condition: 'Prone' });
  const r1 = s.attackRoll(og, u, club, { noReact: true });
  check(!r1.adv, 'Elusive: no Advantage against the rogue even when it is Prone');
  // Stroke of Luck: its miss becomes a hit (a big single swing), once until a short rest
  let turned = 0;
  const rap = u.actions.find(a => /^Rapier$/.test(a.name));
  og.baseAC = 40; og.AC = 40;
  for (let i = 0; i < 6; i++) { const r = s.attackRoll(u, og, rap, {}); if (r.hit && r.roll < 20) turned++; }
  check(turned === 1 && u.uses.get('res:Stroke of Luck') === 0, `Stroke of Luck turns one miss into a hit (${turned}), then it is spent`);
  // Death Strike: round 1, a target that has not acted
  let doubled = 0, err = '';
  try {
    for (let seed = 1; seed <= 8; seed++) {
      const res = Tac.runDay({ players: [R2.cp(ro)], encounters: [{ monsters: [R2.srd('Hill Giant')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) if (/Death Strike/.test(e.text || '')) doubled++;
    }
  } catch (e) { err = e.stack; }
  check(!err && doubled > 0, `Death Strike doubles a round-1 hit in some fights (${doubled} in 8): ${err}`);
}

section('Phase 15 step 4: Ranger (Favored Enemy, Relentless Hunter, Precise Hunter, Foe Slayer, Nature\'s Veil, Feral Senses)');
{
  const rg = S.ranger, hm = spell(rg, /^Hunter's Mark$/);
  check(hm.ext.freeCast === 'Favored Enemy' && rg.ext.resources['Favored Enemy'].uses === 6, 'Favored Enemy: 6 free Hunter\'s Marks at Ranger 20');
  check(hm.ext.concSafe && hm.ext.markAdv && hm.buff.damage === '1d10', 'Relentless Hunter, Precise Hunter, Foe Slayer change the spell: ' + JSON.stringify(hm.ext) + ' ' + hm.buff.damage);
  check(rg.ext.senses.blind === 30 && rg.ext.blindsight && act(rg, /^Nature's Veil$/).freq.uses === 3, 'Feral Senses (Blindsight 30 ft), Nature\'s Veil (Wis uses)');
  const r5 = readText("Rae\nLevel 5 Human Ranger (Hunter)\nArmor Class 15   Hit Points 44   Speed 30 ft.\nSTR 12 (+1)  DEX 16 (+3)  CON 14 (+2)  INT 10 (+0)  WIS 14 (+2)  CHA 8 (-1)\nAttacks\nLongbow | +6 | 1d8+3 piercing\nSpells: Hunter's Mark, Cure Wounds\n");
  const h5 = spell(r5, /^Hunter's Mark$/);
  check(r5.ext.resources['Favored Enemy'].uses === 3 && !h5.ext.concSafe && !h5.ext.markAdv && h5.buff.damage === '1d6', 'Ranger 5: 3 free casts, none of the high-level changes');
  // the engine: a free cast, Advantage against the marked creature, damage does not break the concentration
  const { s, p, f } = R2.board([[R2.cp(rg), 3, 5]], [[R2.srd('Ogre'), 9, 5]]);
  const u = p[0], og = f[0], m = u.actions.find(a => /^Hunter's Mark$/.test(a.name));
  check(s.v2CastLevels(u, m)[0] === 0, 'v2 offers the free cast first: ' + s.v2CastLevels(u, m));
  s.current = u; s.spend(u, m); s.doAction(u, m, { targets: [u] }); s.current = null;
  const bow = u.actions.find(a => /^Longbow/.test(a.name));
  check(u.uses.get('res:Favored Enemy') === 5 && u.slots[0] === 4, 'the free cast spends a Favored Enemy use, not a slot');
  check(s.featureAdv(u, og) === 'mark' && s.attackRoll(u, og, bow, { noReact: true }).adv, 'Precise Hunter: Advantage against the marked Ogre');
  s.damage(og, u, 40, { type: 'bludgeoning' });
  check(u.concentrating === m.id, 'Relentless Hunter: 40 damage does not end the concentration');
}

section('Phase 15 step 5: Monk (Deflect Energy, Disciplined Survivor, Perfect Focus, Superior Defense, Quivering Palm)');
{
  const mo = S.monk, da = act(mo, /^Deflect Attacks$/), sd = act(mo, /^Superior Defense/), qp = act(mo, /^Quivering Palm/);
  check(da && !da.ext.react.types, 'Deflect Energy: Deflect Attacks against any damage type');
  check(mo.ext.indomitable && mo.ext.indomitable.res === 'Focus Points' && mo.ext.resources['Focus Points'].topUpOnInit === 4, 'Disciplined Survivor (a Focus Point reroll), Perfect Focus (up to 4 on Initiative)');
  check(sd && sd.actionSlot === 5 && sd.ext.resourceCost === 3 && sd.ext.resist.length === 12 && sd.ext.resist.indexOf('force') < 0, 'Superior Defense: a passive, 3 points, every type but Force');
  check(qp && qp.dpr === '10d12' && qp.ext.resourceCost === 4 && qp.toHit === 19, 'Quivering Palm: 10d12 Force, Con save DC 19, 4 points');
  check(['Deflect Energy', 'Disciplined Survivor', 'Perfect Focus', 'Superior Defense', 'Quivering Palm'].every(n => how(mo, n) === 'modelled') && how(mo, 'Body and Mind') === 'counted', 'the ledger');
  const { s, p, f } = R2.board([[R2.cp(mo), 3, 5]], [[R2.srd('Ogre'), 4, 5]]);
  const u = p[0];
  u.uses.set('res:Focus Points', 2); Tac.resetFightStateFor ? Tac.resetFightStateFor(u) : null;
  const fresh = R2.board([[R2.cp(mo), 3, 5]], [[R2.srd('Ogre'), 4, 5]]).p[0];
  check(fresh.uses.get('res:Focus Points') === 20, 'a fresh monk starts with 20 points');
  // the reroll on a failed save that matters: paid with a Focus Point
  s.current = null; s._saveStakes = 1;
  let rerolled = 0;
  for (let i = 0; i < 30 && !rerolled; i++) { const before = u.uses.get('res:Focus Points'); s.saveRoll(u, 40, f[0], 'wis'); if (u.uses.get('res:Focus Points') === before - 1) rerolled++; }
  s._saveStakes = 0;
  check(rerolled === 1, 'Disciplined Survivor: a failed save that matters costs a Focus Point for the reroll');
  // Superior Defense comes up at the start of its turn and halves an Ogre's club
  let err = '', up = 0;
  try {
    for (let seed = 1; seed <= 3; seed++) {
      const res = Tac.runDay({ players: [R2.cp(mo)], encounters: [{ monsters: [R2.srd('Hill Giant')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) if (/Superior Defense/.test(e.text || '')) up++;
    }
  } catch (e) { err = e.stack; }
  check(!err && up > 0, `Superior Defense is used in fights (${up}): ${err}`);
}

section('Phase 15 step 6: Cleric and Druid (Blessed Strikes, Divine Intervention, Life Domain, Elemental Fury, Moon, Archdruid)');
{
  const cl = S.cleric, dr = S.druid;
  check(spell(cl, /^Sacred Flame$/).dpr === '4d8 + 5', 'Potent Spellcasting (named on the sheet): Sacred Flame + Wis: ' + spell(cl, /^Sacred Flame$/).dpr);
  check(!(cl._notes || []).some(n => /Blessed Strikes: the sheet does not say/.test(n)), 'the option on its own line is read as the choice');
  check(cl.ext.resources['Divine Intervention'].uses === 1 && spell(cl, /^Mass Cure Wounds$/).ext.freeCast === 'Divine Intervention' && !spell(cl, /^Healing Word$/).ext.freeCast && !spell(cl, /^Heal$/).ext.freeCast,
    'Divine Intervention: action spells of levels 1-5 share one free cast (no bonus-action spell, no 6th level)');
  check(act(cl, /^Turn Undead/).ext.failDmg.dice === '5d8', 'Sear Undead: Wis d8 on Turn Undead');
  check(cl.ext.disciple && cl.ext.blessedHealer && cl.ext.healMax, 'Disciple of Life, Blessed Healer, Supreme Healing');
  check(['Blessed Strikes', 'Potent Spellcasting', 'Divine Intervention', 'Sear Undead', 'Disciple of Life', 'Blessed Healer', 'Supreme Healing'].every(n => how(cl, n) === 'modelled'), 'the cleric ledger');
  const c9 = readText('Bo\nLevel 9 Human Cleric (War Domain)\nArmor Class 18   Hit Points 70   Speed 30 ft.\nSTR 16 (+3)  DEX 10 (+0)  CON 14 (+2)  INT 10 (+0)  WIS 16 (+3)  CHA 10 (+0)\nClass Features: Blessed Strikes\nAttacks\nWarhammer | +7 | 1d8+3 bludgeoning\nSpells: Bless, Cure Wounds\n');
  check((c9.ext.traits || []).some(t => t.name === 'Divine Strike') && (c9._notes || []).some(n => /Divine Strike \(no damage cantrip\)/.test(n)), 'Blessed Strikes alone with no damage cantrip: Divine Strike, said in the notes');
  // the druid
  const ws = act(dr, /^Wild Shape$/).ext.shape, ms = act(dr, /^Moonlight Step$/);
  check(ws.beastSpells && ws.evergreen, 'Beast Spells and Evergreen Wild Shape on the Wild Shape');
  check(ms && ms.actionSlot === 1 && ms.ext.teleport === 30 && ms.ext.advOnce && ms.freq.uses === 5, 'Moonlight Step: bonus action, 30 ft, Wis uses');
  check((dr.ext.traits || []).some(t => t.name === 'Lunar Form' && t.if.some(x => x.shaped)) && (dr.ext.traits || []).some(t => t.name === 'Primal Strike' && t.do[0].extraDamage.dice === '2d8'), 'Lunar Form and Primal Strike (2d8 at 15) traits');
  check(['Elemental Fury', 'Primal Strike', 'Improved Elemental Fury', 'Beast Spells', 'Archdruid', 'Moonlight Step', 'Lunar Form'].every(n => how(dr, n) === 'modelled') && how(dr, 'Primal Order') === 'counted', 'the druid ledger');
  check(Tac.validateTraits ? Tac.validateTraits(dr.ext.traits).length === 0 : true, 'the traits pass the vocabulary check');
  // the engine: Supreme Healing, Disciple of Life and Blessed Healer on a slot-1 Cure Wounds
  const { s, p, f } = R2.board([[R2.cp(cl), 3, 5], [R2.cp(S.fighter), 4, 5]], [[R2.srd('Ogre'), 9, 5]]);
  const u = p[0], ally = p[1], cw = u.actions.find(a => /^Cure Wounds$/.test(a.name));
  ally.hp = 20; u.hp = u.maxHp - 10;
  s.current = u; u.castAt = 1; s.spend(u, cw); s.doAction(u, cw, { targets: [ally] }); s.current = null;      // a slot asked for (else the free Divine Intervention, no slot: no Disciple)
  check(ally.hp === 20 + 16 + 5 + 3, 'Cure Wounds at level 1: 2d8 at their maximum + 5, + 3 Disciple of Life: ' + (ally.hp - 20));
  check(u.hp === u.maxHp - 7, 'Blessed Healer: the caster regains 3: ' + (u.maxHp - u.hp));
  const bl = u.actions.find(a => /^Bless$/.test(a.name));
  check(s.v2Pool(u, bl, 0).free === 5, 'v2 prices a Divine Intervention use as the pool\'s highest spell (5): ' + JSON.stringify(s.v2Pool(u, bl, 0)));
  const fc = u.actions.find(a => /^Mystic|^Hunter's Mark$/.test(a.name));
  check(!fc, 'no other free-cast pool on the cleric');
  // Moonlight Step's Advantage is spent on the next attack roll; Evergreen gives a Wild Shape use back on Initiative
  const b2 = R2.board([[R2.cp(dr), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), d = b2.p[0], og = b2.f[0], step = d.actions.find(a => /^Moonlight Step$/.test(a.name));
  b2.s.addBuff(d, d, step, { duration: '1 round' });
  const sc = d.actions.find(a => /^Scimitar/.test(a.name));
  check(b2.s.featureAdv(d, og) === 'once' && b2.s.attackRoll(d, og, sc, { noReact: true }).adv && !d.buffs.some(b => b.advOnce), 'Moonlight Step: Advantage on the next attack roll, then gone');
  // a druid out of Wild Shape uses rolls Initiative: one back with Evergreen, none without
  const spent = ever => { const t = R2.cp(dr), w = t.actions.find(a => /^Wild Shape$/.test(a.name)); w.ext.shape = Object.assign({}, w.ext.shape, { evergreen: ever });
    const x = R2.board([[t, 3, 5]], [[R2.srd('Ogre'), 9, 5]]).p[0], id = x.actions.find(a => /^Wild Shape$/.test(a.name)).id;
    x.uses.set(id, 0); Tac.resetFightState(x); return x.uses.get(id) || 0; };
  check(spent(true) === 1 && spent(false) === 0, 'Evergreen Wild Shape: one use back on rolling Initiative: ' + spent(true) + ' / ' + spent(false));
  // in a day: Lunar Form and Primal Strike hit, Sear Undead burns the turned
  let err = '', lunar = 0, sear = 0;
  try {
    for (let seed = 1; seed <= 3; seed++) {
      const beast = R2.cp(dr); delete beast.ext.spellbook;           // no spells to prefer: it takes a beast form and bites
      const res = Tac.runDay({ players: [beast], encounters: [{ monsters: [R2.srd('Hill Giant')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) if (/Lunar Form/.test(e.text || '')) lunar++;
      const r2 = Tac.runDay({ players: [R2.cp(cl)], encounters: [{ monsters: [R2.srd('Zombie'), R2.srd('Zombie'), R2.srd('Zombie')] }] }, { seed, record: true });
      for (const r of r2) for (const e of r.events) if (/Turn Undead.*takes \d+ radiant/.test(e.text || '')) sear++;
    }
  } catch (e) { err = e.stack; }
  check(!err && lunar > 0, `Lunar Form fires from a beast form (${lunar}): ${err}`);
  check(!err && sear > 0, `Sear Undead burns turned zombies (${sear}): ${err}`);
}

section('Phase 15 step 7: Wizard, Sorcerer and Bard (Spell Mastery, Signature Spells, Evoker, Arcane Apotheosis, Dragon Wings, Valor, Spell Recall)');
{
  const wz = S.wizard, so = S.sorcerer, bd = S.bard;
  const mm = spell(wz, /^Magic Missile$/), sr = spell(wz, /^Scorching Ray$/), fb = spell(wz, /^Fireball$/), lb = spell(wz, /^Lightning Bolt$/);
  check(wz.ext.resources['Spell Mastery (Magic Missile)'].atWill && sr.ext.freeCast === 'Spell Mastery (Scorching Ray)', 'Spell Mastery: a 1st- and a 2nd-level action spell at will');
  check(fb.ext.freeCast === 'Signature Spell (Fireball)' && lb.ext.freeCast && wz.ext.resources['Signature Spell (Fireball)'].reset === 'sr', 'Signature Spells: Fireball and Lightning Bolt once a short rest');
  check(spell(wz, /^Fire Bolt$/).ext.missHalf && fb.ext.careful && fb.dpr === '8d6 + 5' && sr.dpr === '2d6', 'Potent Cantrip, Sculpt Spells, Empowered Evocation (one roll: Fireball, not each Scorching Ray)');
  check(wz.ext.resources.Overchannel && spell(wz, /^Cone of Cold$/).ext.overchannel && !spell(wz, /^Chain Lightning$/).ext.overchannel, 'Overchannel: damage spells of levels 1-5');
  check(['Spell Mastery', 'Signature Spells', 'Potent Cantrip', 'Sculpt Spells', 'Empowered Evocation', 'Overchannel', 'Boon of Spell Recall'].every(n => how(wz, n) === 'modelled'), 'the wizard ledger');
  check(so.ext.apotheosis && act(so, /^Dragon Wings$/).ext.grantFly === 60 && spell(so, /^Quickened Fire Bolt$/).ext.meta === 'Quickened', 'Arcane Apotheosis, Dragon Wings, metamagic copies say their option');
  check(how(so, 'Elemental Affinity') === 'not modelled' && /names? the damage type/.test(feat(so, 'Elemental Affinity').why), 'Elemental Affinity with no type named: not modelled, said why');
  const so2 = readText('Vy\nLevel 18 Human Sorcerer (Draconic Sorcery, Red)\nArmor Class 15   Hit Points 120   Speed 30 ft.\nSTR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 10 (+0)  WIS 10 (+0)  CHA 20 (+5)\nClass Features: Elemental Affinity, Dragon Companion\nSpells: Fire Bolt, Fireball, Summon Dragon, Lightning Bolt\n');
  check(spell(so2, /^Fireball$/).dpr === '8d6 + 5' && spell(so2, /^Lightning Bolt$/).dpr === '8d6' && (so2.ext.resist || []).indexOf('fire') >= 0, 'Elemental Affinity (red: fire): resistance and + Cha on fire spells only');
  check(spell(so2, /^Summon Dragon$/).ext.freeCast === 'Dragon Companion', 'Dragon Companion: a free Summon Dragon');
  const bi = act(bd, /^Bardic Inspiration$/);
  check(bi.ext.topUp === 2 && bi.buff.damage === '1d12' && act(bd, /\(Battle Magic\)$/).ext.afterSpell, 'Superior Inspiration, Combat Inspiration\'s damage, Battle Magic');
  check(how(bd, 'Countercharm') === 'not modelled' && feat(bd, 'Countercharm').why && feat(bd, 'Words of Creation').why, 'a group of unmodelled features gives each its reason');
  // the engine: an at-will Spell Mastery cast spends nothing and v2 prices it at nothing; Overchannel maximises once; Spell Recall keeps some slots
  const { s, p, f } = R2.board([[R2.cp(wz), 3, 5]], [[R2.srd('Ogre'), 9, 5]]);
  const u = p[0], sru = u.actions.find(a => /^Scorching Ray$/.test(a.name)), cone = u.actions.find(a => /^Cone of Cold$/.test(a.name));
  check(s.v2Pool(u, sru, 0) === null && s.v2CastLevels(u, sru)[0] === 0, 'v2: the at-will cast is offered and costs nothing');
  s.current = u; s.spend(u, sru); s.current = null;
  check(u.slots[1] === 3, 'the Spell Mastery cast spends no slot');
  s.record = true; s.current = u; u.castAt = 5; s.spend(u, cone); s.doAction(u, cone, { targets: [f[0]] }); s.current = null;
  check(u.uses.get('res:Overchannel') === 0 && s.events.some(e => /overchannels Cone of Cold \(L5\): 69 damage/.test(e.text || '')), 'Overchannel: Cone of Cold at its maximum (8d8 → 64, + 5 Empowered Evocation), the use spent');
  let kept = 0;
  { const b = R2.board([[R2.cp(wz), 3, 5]], [[R2.srd('Ogre'), 9, 5]]), w = b.p[0], ss = w.actions.find(a => /^Fireball$/.test(a.name)); b.s.current = w;
    for (let i = 0; i < 40; i++) { w.slots[2] = 3; w.castAt = 3; b.s.spend(w, ss); if (w.slots[2] === 3) kept++; } }
  check(kept > 2 && kept < 25, `Boon of Spell Recall: a level-3 slot kept about one time in four (${kept}/40)`);
  // Arcane Apotheosis: one free Metamagic a turn with Innate Sorcery up
  const b3 = R2.board([[R2.cp(so), 3, 5]], [[R2.srd('Ogre'), 9, 5]]), su = b3.p[0], qf = su.actions.find(a => /^Quickened Fire Bolt$/.test(a.name)), inn = su.actions.find(a => /^Innate Sorcery$/.test(a.name));
  b3.s.addBuff(su, su, inn, inn.buff);
  b3.s.current = su; b3.s.turnSeq = 7; const sp0 = su.uses.get('res:Sorcery Points'); b3.s.spend(su, qf); const sp1 = su.uses.get('res:Sorcery Points'); b3.s.spend(su, qf); const sp2 = su.uses.get('res:Sorcery Points'); b3.s.current = null;
  check(sp1 === sp0 && sp2 === sp0 - 2, `Arcane Apotheosis: the first Quickened spell of the turn is free, the second costs 2 (${sp0} → ${sp1} → ${sp2})`);
}

section('Phase 15 step 8: Barbarian (Brutal Strike, Persistent Rage, Indomitable Might, Mindless Rage, Retaliation, Intimidating Presence)');
{
  const bb = S.barbarian, rage = act(bb, /^Rage$/);
  check(bb.ext.brutal && bb.ext.brutal.dice === '2d10' && bb.ext.might === 24, 'Brutal Strike 2d10 at 17, Indomitable Might at Str 24');
  check(rage.ext.condImm.join() === 'charmed,frightened' && rage.ext.persistent === 'Persistent Rage' && bb.ext.resources['Persistent Rage'].uses === 1, 'Mindless Rage, Persistent Rage');
  check(act(bb, /^Retaliation$/).ext.retaliate && act(bb, /^Intimidating Presence$/).saveDC === 8 + 7 + 6, 'Retaliation, Intimidating Presence (DC 8 + Str 7 + PB 6)');
  check(['Brutal Strike', 'Improved Brutal Strike', 'Persistent Rage', 'Indomitable Might', 'Mindless Rage', 'Retaliation', 'Intimidating Presence', 'Boon of Irresistible Offense'].every(n => how(bb, n) === 'modelled') && how(bb, 'Primal Champion') === 'counted', 'the barbarian ledger');
  const { s, p, f } = R2.board([[R2.cp(bb), 3, 5]], [[R2.srd('Ogre'), 4, 5]]);
  const u = p[0], og = f[0], ax = u.actions.find(a => /^Greataxe/.test(a.name)), rk = u.actions.find(a => /^Reckless Attack$/.test(a.name));
  // Indomitable Might: a Strength save never totals less than 24
  let low = 99;
  for (let i = 0; i < 20; i++) low = Math.min(low, s.saveRoll(u, 30, og, 'str').total);
  check(low >= 24, 'Indomitable Might: the lowest Strength save total is 24: ' + low);
  // Brutal Strike: with Reckless Attack up on its own turn, an easy hit gives up the Advantage for the dice, once a turn
  s.addBuff(u, u, rk, rk.buff); s.current = u; s.turnSeq = 3;
  const r1 = s.attackRoll(u, og, ax, { noReact: true }), r2 = s.attackRoll(u, og, ax, { noReact: true });
  s.current = null;
  check(r1.brutal && !r1.adv && !r2.brutal && r2.adv, 'Brutal Strike: the first swing trades its Advantage, the second keeps it');
  // Persistent Rage: no use left on rolling Initiative, all six back, once
  u.uses.set(rage.id, 0); Tac.resetFightState(u);
  const back = u.uses.get(rage.id); u.uses.set(rage.id, 0); Tac.resetFightState(u);
  check(back === 6 && u.uses.get(rage.id) === 0, 'Persistent Rage: all six uses back once a long rest: ' + back + ' then ' + u.uses.get(rage.id));
  // Retaliation: hit by the Ogre beside it, a melee attack back on the reaction
  s.record = true; u.reaction = true;
  s.damage(og, u, 10, { type: 'bludgeoning', attack: true });
  check(!u.reaction && s.events.some(e => /retaliates against Ogre/.test(e.text || '')), 'Retaliation: struck by the Ogre, it hits back');
  // in a day: Brutal Strike is used
  let err = '', br = 0;
  try {
    for (let seed = 1; seed <= 3; seed++) {
      const res = Tac.runDay({ players: [R2.cp(bb)], encounters: [{ monsters: [R2.srd('Hill Giant'), R2.srd('Ogre')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) if (/Brutal Strike/.test(e.text || '')) br++;
    }
  } catch (e) { err = e.stack; }
  check(!err && br > 0, `Brutal Strike lands in fights (${br}): ${err}`);
}

section('Phase 15 step 9: Paladin and Fighter (Abjure Foes, Restoring Touch, the capstones, Soul of Vengeance, Undying Sentinel, Studied Attacks, Champion, Relentless, Eldritch Strike, Combat Prowess)');
{
  const pa = S.paladin, fi = S.fighter;
  const pal = (sub, feats) => readText(`Pia\nLevel 20 Human Paladin (Oath of ${sub})\nArmor Class 20   Hit Points 200   Speed 30 ft.\nSTR 20 (+5)  DEX 10 (+0)  CON 16 (+3)  INT 8 (-1)  WIS 12 (+1)  CHA 20 (+5)\nSpell Save DC 19   Spell Attack +11\nAttacks\nLongsword | +11 | 1d8+5 slashing\nClass Features: Lay On Hands, Aura of Protection, ${feats}\n`);
  const ftr = (sub, feats) => readText(`Fen\nLevel 20 Human Fighter (${sub})\nArmor Class 20   Hit Points 200   Speed 30 ft.\nSTR 20 (+5)  DEX 14 (+2)  CON 18 (+4)  INT 14 (+2)  WIS 12 (+1)  CHA 10 (+0)\nAttacks\nLongsword | +11 | 1d8+5 slashing\nClass Features: Extra Attack, ${feats}\n`);
  const ab = act(pa, /^Abjure Foes/), aa = act(pa, /^Avenging Angel$/), rt = act(pa, /^Restoring Touch/), loh = act(pa, /^Lay on Hands$/);
  check(ab && ab.saveDC === 19 && ab.targets === 5 && ab.ext.endsOnDamage && ab.ext.resource === 'Channel Divinity', 'Abjure Foes: DC 19, five targets, until damaged, a Channel Divinity use');
  check(aa && aa.ext.grantFly === 60 && aa.freq.uses === 1 && pa.ext.traits.some(t => t.name === 'Frightful Aura' && t.do[0].condition.lasts === 'damage'), 'Avenging Angel: Fly 60, once a long rest, the Frightful Aura');
  check(rt && rt.ext.poolFrom === loh.id && rt.ext.poolCost === 5 && pa.ext.oaStop && act(pa, /^Soul of Vengeance$/).ext.vengeance, 'Restoring Touch on Lay on Hands\' pool, Relentless Avenger, Soul of Vengeance');
  check(['Abjure Foes', 'Restoring Touch', 'Relentless Avenger', 'Soul of Vengeance', 'Avenging Angel'].every(n => how(pa, n) === 'modelled') && how(pa, 'Aura Expansion') === 'modelled' && feat(pa, 'Faithful Steed').why, 'the Vengeance paladin ledger');
  const dv = pal('Devotion', 'Holy Nimbus, Smite of Protection'), gl = pal('Glory', 'Living Legend, Glorious Defense'), an = pal('the Ancients', 'Undying Sentinel, Elder Champion');
  check(act(dv, /^Holy Nimbus$/).ext.capstone.auraDmg === '11' && dv.ext.traits.some(t => t.name === 'Holy Nimbus' && t.do[0].damage.dice === '11') && feat(dv, 'Smite of Protection').why, 'Holy Nimbus: Cha 5 + PB 6 Radiant in the aura');
  check(act(gl, /^Living Legend$/).ext.missToHit && act(gl, /^Living Legend$/).ext.saveReroll && feat(gl, 'Glorious Defense').why, 'Living Legend: a sure hit a turn and save rerolls; Glorious Defense gives its reason');
  check(an.ext.undying.hp === 60 && an.ext.resources['Undying Sentinel'].uses === 1 && act(an, /^Elder Champion$/).ext.capstone.regen === 10, 'Undying Sentinel 60 HP once a long rest, Elder Champion');
  // the engine: the Frightful Aura frightens a foe that starts its turn in it, until it is hurt
  { const { s, p, f } = R2.board([[R2.cp(pa), 3, 5]], [[R2.srd('Guard'), 4, 5]]); s.tNearSetup();
    const u = p[0], aau = u.actions.find(a => /^Avenging Angel$/.test(a.name));
    s.addBuff(u, u, aau, aau.buff);
    s.tNearRun('nearTurnStart', f[0], {});
    const fr = f[0].buffs.find(b => b.data.condition === 'Frightened');
    check(u.fly === 60 && fr && fr.endsOnDamage, 'Avenging Angel: flying, and the Guard starting its turn in the aura is frightened until damaged');
    s.damage(u, f[0], 1, { type: 'slashing' });
    check(!f[0].buffs.some(b => b.data.condition === 'Frightened'), 'the fright ends when it takes damage');
    // Soul of Vengeance: the vowed foe's attack roll draws the reaction
    const vow = u.actions.find(a => /^Vow of Enmity/.test(a.name));
    f[0].hp = f[0].maxHp; s.addBuff(u, u, vow, vow.buff); u.buffs.find(b => b.vow).mark = f[0].uid; u.reaction = true;
    s.attackOnce(f[0], f[0].actions.find(a => a.type === 'atk'), u, {});
    check(!u.reaction && s.events.some(e => /Soul of Vengeance/.test(e.text || '')), 'Soul of Vengeance: the vowed Guard attacks, the paladin strikes back');
    // Restoring Touch: ends a Paralyzed for 5 of the pool
    u.uses.set(loh.id, 20);
    const rtu = u.actions.find(a => /^Restoring Touch/.test(a.name));
    check(s.usable(u, rtu), 'Restoring Touch is usable with 20 points');
    s.spend(u, rtu);
    check(u.uses.get(loh.id) === 15, 'Restoring Touch spends 5 of Lay on Hands: ' + u.uses.get(loh.id)); }
  // Undying Sentinel: 1 + 60 HP once
  { const { s, p, f } = R2.board([[R2.cp(an), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), u = p[0];
    s.damage(f[0], u, u.hp + 5, { type: 'slashing' });
    const first = u.hp; s.damage(f[0], u, u.hp + 5, { type: 'slashing' });
    check(first === 61 && u.hp === 0, `Undying Sentinel: up at 61 HP once, then down (${first}, ${u.hp})`); }
  // Living Legend: the first miss of a turn hits; Holy Nimbus hurts a foe starting its turn in the aura
  { const { s, p, f } = R2.board([[R2.cp(gl), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), u = p[0], ll = u.actions.find(a => /^Living Legend$/.test(a.name)), sw = u.actions.find(a => /^Longsword/.test(a.name));
    s.addBuff(u, u, ll, ll.buff); s.current = u; s.turnSeq = 9;
    const rs = []; for (let i = 0; i < 6; i++) rs.push(s.attackRoll(u, f[0], Object.assign({}, sw, { toHit: -30 }), { noReact: true }).hit);
    s.current = null;
    check(rs[0] && rs.slice(1).every(h => !h), 'Living Legend: at +-30 the first swing of the turn hits, the rest miss: ' + rs.join()); }
  { const { s, p, f } = R2.board([[R2.cp(dv), 3, 5]], [[R2.srd('Ogre'), 5, 5]]); s.tNearSetup();
    const u = p[0], hn = u.actions.find(a => /^Holy Nimbus$/.test(a.name)), hp0 = f[0].hp;
    s.tNearRun('nearTurnStart', f[0], {});
    const hp1 = f[0].hp; s.addBuff(u, u, hn, hn.buff); s.tNearRun('nearTurnStart', f[0], {});
    check(hp1 === hp0 && f[0].hp === hp0 - 11, `Holy Nimbus: nothing before, 11 Radiant with it up (${hp0} → ${hp1} → ${f[0].hp})`); }
  // Fighter: Studied Attacks, Relentless, Combat Prowess; Champion and Eldritch Knight
  check(fi.ext.studied && fi.ext.relentlessMan && fi.ext.prowess && ['Studied Attacks', 'Relentless', 'Boon of Combat Prowess'].every(n => how(fi, n) === 'modelled'), 'Studied Attacks, Relentless, Combat Prowess');
  check(['Tactical Mind', 'Tactical Shift', 'Tactical Master', 'Know Your Enemy'].every(n => how(fi, n) === 'not modelled' && feat(fi, n).why), 'the Tactical features and Know Your Enemy give their reasons');
  const ch = ftr('Champion', 'Heroic Warrior, Survivor'), ek = ftr('Eldritch Knight', 'Eldritch Strike, Arcane Charge');
  check(ch.ext.heroicWarrior && ch.ext.defyDeath && ch.ext.traits.some(t => t.name === 'Heroic Rally' && t.do[0].heal.n === '9'), 'Heroic Warrior, Survivor (5 + Con 4)');
  check(ek.ext.eldritchStrike && feat(ek, 'Arcane Charge').why, 'Eldritch Strike; Arcane Charge gives its reason');
  { const { s, p, f } = R2.board([[R2.cp(fi), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), u = p[0], sw = u.actions.find(a => /^Longsword/.test(a.name));
    u.prowess = false;
    s.current = u; u.turnNo = 2; s.turnSeq = 4;
    s.attackOnce(u, Object.assign({}, sw, { toHit: -30, targets: 1 }), f[0], {});
    check(u.studyOn && u.studyOn.uid === f[0].uid && s.featureAdv(u, f[0]) === 'study', 'Studied Attacks: a miss gives Advantage on the next attack roll at it');
    const r = s.attackRoll(u, f[0], sw, { noReact: true });
    check(r.adv && !u.studyOn, 'the Advantage is spent on that roll');
    s.current = null; }
  { const { s, p } = R2.board([[R2.cp(ch), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), u = p[0];
    u.hp = 50; s.traitRun(u, 'turnStart', {});
    const up = u.hp; u.hp = 0; s.traitRun(u, 'turnStart', {});
    check(up === 59 && u.hp === 0, `Heroic Rally: 9 HP while Bloodied, none at 0 HP (${up}, ${u.hp})`); }
  { const { s, p, f } = R2.board([[R2.cp(ek), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), u = p[0];
    f[0].eStrike = { by: u.uid, until: 5 };
    s._saveMagic = true; s.saveRoll(f[0], 15, u, 'wis'); s._saveMagic = false;
    check(!f[0].eStrike, 'Eldritch Strike: spent on the next save against its magic'); }
  // in a day: the capstones and the fighter features fire
  let err = '', seen = {};
  try {
    for (let seed = 1; seed <= 3; seed++) {
      const res = Tac.runDay({ players: [R2.cp(pa), R2.cp(fi), R2.cp(dv)], encounters: [{ monsters: [R2.srd('Hill Giant'), R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true });
      for (const r of res) for (const e of r.events) for (const k of ['Avenging Angel', 'Holy Nimbus', 'Combat Prowess', 'Relentless)']) if ((e.text || '').indexOf(k) >= 0) seen[k] = (seen[k] || 0) + 1;
    }
  } catch (e) { err = e.stack; }
  check(!err && seen['Avenging Angel'] && seen['Holy Nimbus'] && seen['Combat Prowess'], `the capstones and Combat Prowess are used in fights (${JSON.stringify(seen)}): ${err}`);
}

section('Phase 15 step 10: Meteor Swarm\'s four spheres, the Epic Boons, Wholeness of Body, every level-20 feature accounted for');
{
  const wz = readText('Ola\nLevel 17 Human Wizard (Evoker)\nArmor Class 15   Hit Points 100   Speed 30 ft.\nSTR 8 (-1)  DEX 14 (+2)  CON 14 (+2)  INT 20 (+5)  WIS 12 (+1)  CHA 10 (+0)\nSpell Save DC 19   Spell Attack +11\nSpells: Fire Bolt, Meteor Swarm\n');
  // Meteor Swarm: four Ogres in four corners far apart; one sphere catches one, the four catch all
  const ms = act(wz, /^Meteor Swarm$/) || ((wz.ext.spellbook || { spells: [] }).spells.find(x => /^Meteor Swarm$/.test(x.name)));
  check(ms && ms.ext && ms.ext.areaCount === 4, 'Meteor Swarm carries four spheres');
  if (ms && ms.ext) {
    const { s, p, f } = R2.board([[R2.cp(wz), 28, 18]], [[R2.srd('Ogre'), 1, 1], [R2.srd('Ogre'), 55, 1], [R2.srd('Ogre'), 1, 35], [R2.srd('Ogre'), 55, 35]], { width: 60, height: 40 });
    const u = p[0], a = u.actions.find(x => /^Meteor Swarm$/.test(x.name));
    const one = s.areaCatch(Object.assign({}, a, { ext: Object.assign({}, a.ext, { areaCount: 1 }) }), f[0], u.x, u.y, f.slice(), u);
    const four = s.areaCatch(a, f[0], u.x, u.y, f.slice(), u);
    check(one && one.extra.length === 0 && four && four.extra.length === 3 && new Set(four.extra).size === 3, `one sphere catches the target alone, four catch every Ogre once (${one && one.extra.length}, ${four && four.extra.length})`);
    check(!four.friends.length, 'the wizard in the middle is outside every sphere');
  }
  // the Epic Boons and Wholeness of Body
  const rd = S.rogue, mo = S.monk;
  const boon = readText('Bo\nLevel 20 Human Fighter (Champion)\nArmor Class 20   Hit Points 200   Speed 30 ft.\nSTR 20 (+5)  DEX 14 (+2)  CON 18 (+4)  INT 10 (+0)  WIS 12 (+1)  CHA 10 (+0)\nAttacks\nLongsword | +11 | 1d8+5 slashing\nFeats: Boon of Recovery, Boon of Truesight, Boon of Fortitude, Boon of Fate, Boon of Skill\n');
  check(boon.ext.undying && boon.ext.undying.half && act(boon, /^Recover Vitality$/).ext.pool.dice === 10 && boon.ext.senses.truth === 60, 'Boon of Recovery (Last Stand, ten d10s), Boon of Truesight');
  check(how(boon, 'Boon of Fortitude') === 'counted' && feat(boon, 'Boon of Fate').why && how(boon, 'Boon of Skill') === 'no fight rule', 'Fortitude counted, Fate gives its reason, Skill has no fight rule');
  const wb = act(mo, /^Wholeness of Body$/);
  check(wb && wb.actionSlot === 1 && /^1d12 \+ \d$/.test(wb.amount), 'Wholeness of Body: a bonus-action Martial Arts die + Wis: ' + (wb && wb.amount));
  { const { s, p, f } = R2.board([[R2.cp(boon), 3, 5]], [[R2.srd('Ogre'), 4, 5]]), u = p[0];
    s.damage(f[0], u, u.hp + 3, { type: 'slashing' });
    check(u.hp === 1 + Math.floor(u.maxHp / 2), 'Last Stand: up at 1 + half the maximum: ' + u.hp); }
  // every feature the twelve sheets name has a rule, is in the numbers, or says why not
  const blank = [];
  for (const k of Object.keys(S)) for (const x of (S[k].ext.features || [])) if (x.how === 'not modelled' && !x.why) blank.push(k + ': ' + x.name);
  check(!blank.length, 'no level-20 feature is left without a rule or a reason: ' + blank.join(', '));
  void rd;
}
}
