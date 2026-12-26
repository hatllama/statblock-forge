/* The class roster, SRD monsters, character sheets (part ai). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARSER_FILES, ROOT, Tac,Parser, fixture, check, section, part } = require('./harness.js');

if (part('ai')) {

// the level-5 class roster: every build fights, uses what makes it that class, and the class rules hold
{
  section('Level-5 class roster');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.CB = CLASS_BUILDS; globalThis.PP = PARTY_PLAYERS;', ctx);
  const CB = ctx.CB;
  check(CB.length === 16 && ctx.PP.length === 6 && new Set(ctx.PP.map(p => p.name)).size === 6, 'sixteen class builds (with the Eldritch Knight, Arcane Trickster and Beast Master) and a six-class default party');
  const bm = CB.find(c => c.id === 'c5-beast-master'), afc = CB.find(c => c.id === 'c5-artificer');
  check(bm && bm.class.type === 'ranger' && bm.ext.companion && bm.ext.companion.command === 'bonus' && bm.ext.companion.creature.hp === 30 && bm.ext.companion.creature.AC === 15,
    'the Beast Master brings its Primal Companion (Beast of the Land: 30 HP, AC 15 at level 5), commanded with a bonus action');
  check(afc && afc.actions.some(a => /Eldritch Cannon/.test(a.name) && a.actionSlot === 0 && a.ext.summon && a.ext.summon.creature.hp === 25 && a.ext.summon.creature.AC === 18 && a.ext.wtOnly) &&
    afc.actions.some(a => a.name === 'Force Ballista' && a.ext.wtSkip) && !afc.actions.some(a => a.ext && (a.ext.grantsBuff || a.ext.requiresBuff)),
    'the Artillerist makes its Eldritch Cannon as a creature with an action (25 HP, AC 18); the export keeps a Force Ballista stand-in the War Table skips');
  const fx = fixture('bandit-day.json');
  const seen = {}; let err = 0;
  for (const group of [CB.slice(0, 7), CB.slice(7)]) for (let i = 0; i < 12; i++) {
    let res;
    try { res = Tac.runDay({ players: JSON.parse(JSON.stringify(group)), encounters: JSON.parse(JSON.stringify(fx.encounters)) }, { seed: 300 + i * 13, record: true }); } catch (e) { err++; console.log('  ', e.message); continue; }
    for (const r of res) for (const e of r.events) {
      const t = e.text || '';
      if (/Luminous Arrow/.test(t)) seen.arrow = 1;
      if (/Force Ballista/.test(t)) seen.ballista = 1;
      if (/Rage/.test(t)) seen.rage = 1;
      if (/^Fighter →.*\b19 vs AC.*CRIT|^Fighter →.*CRIT/.test(t)) seen.fcrit = (seen.fcrit || 0) + 1;
    }
  }
  check(err === 0, `${err} roster fights threw`);
  check(seen.arrow && seen.ballista && seen.rage, 'Starry Form, Eldritch Cannon and Rage all get used');
  // Rage halves slashing; a Champion crits on a 19
  const barb = { buffs: [{ id: 'r', resist: ['slashing'] }], dmgMods: null };
  check(Tac.damageMultFor({ ext: { damageType: 'slashing' } }, barb) === 0.5 && Tac.damageMultFor({ ext: { damageType: 'fire' } }, barb) === 1, 'a raging barbarian resists slashing, not fire');
  check(CB.find(c => c.name === 'Fighter').ext.critRange === 19, 'the Champion crits on 19–20');
}

// what each side knows: black box and learning play without breaking rules, learning narrows in on the truth,
// and morale lets monsters leave the fight
{
  section('AI knowledge modes and morale');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/party.js'), 'utf8') + ';globalThis.PP = PARTY_PLAYERS;', ctx);
  const hard = fixture('hard-day.json');
  let err = 0, acOk = 0, acN = 0, hpOk = 0, hpN = 0, fled = 0, actAfterFlee = 0;
  for (const mode of ['blind', 'learn']) for (let i = 0; i < 6; i++) {
    let res, sim;
    const day = { players: JSON.parse(JSON.stringify(ctx.PP)), encounters: JSON.parse(JSON.stringify(hard.encounters)) };
    try { res = Tac.runDay(day, { seed: 500 + i * 31, know: { party: mode, foes: mode }, morale: 'on', record: true, _keep: true }); } catch (e) { err++; console.log('  ', mode, e.stack.split('\n').slice(0, 3).join(' ')); continue; }
    for (const r of res) {
      const gone = new Set();
      for (const e of r.events) {
        if (e.kind === 'flee') { fled++; gone.add(e.uid); }
        else if (e.uid && gone.has(e.uid) && ['attack', 'save', 'aoe', 'move', 'heal'].includes(e.kind)) actAfterFlee++;
      }
    }
    if (mode === 'learn' && res._sim) {
      const S = res._sim;
      for (const [tplId, k] of S.mem.party) {
        const m = hard.encounters.flatMap(e => e.monsters).find(x => x.id === tplId); if (!m) continue;
        if (k.acLo > -Infinity || k.acHi < Infinity) { acN++; if (k.acLo <= m.AC && m.AC <= k.acHi) acOk++; }
        if (k.hpHi < Infinity) { hpN++; if (k.hpLo <= m.hp && m.hp <= k.hpHi) hpOk++; }
      }
    }
  }
  check(err === 0, `${err} black-box / learning days threw`);
  check(acN > 0 && acOk === acN, `learned AC ranges hold the real AC (${acOk}/${acN})`);
  check(hpN > 0 && hpOk === hpN, `learned hit point ranges hold the real hit points (${hpOk}/${hpN})`);
  check(fled > 0 && actAfterFlee === 0, `with morale on, monsters flee (${fled}) and don't act after leaving`);
  // the day's length (leftFor): open and learn know it, blind assumes one, "Fights the party expects today" overrides both
  const left = (mode, expectFights, fightNo, encountersLeft) => {
    const s = new Tac.Sim({ know: { party: mode }, expectFights });
    s.fightNo = fightNo; s.encountersLeft = encountersLeft;
    return s.leftFor({ team: 'party' });
  };
  check(left('learn', undefined, 0, 0) === 0 && left('learn', undefined, 1, 2) === 2 && left('learn', undefined, undefined, 4) === 4, 'learn knows the fights still to come (and the whole day in the morning)');
  check(left('learn', 3, 0, 0) === 2 && left('learn', 3, 2, 0) === 0 && left('learn', 3, 4, 0) === 0 && left('learn', 3, undefined, 1) === 3, 'expected fights override learn');
  check(left('blind', 1, 0, 3) === 0 && left('blind', 4, 1, 0) === 2 && left('open', 1, 0, 3) === 3, 'expected fights set blind; open always knows');
}

// the official SRD 5.2 monsters in the Library: every one parses with its real header and can fight
{
  section('Official SRD 5.2 monsters');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS; globalThis.A = SRD_ATTRIBUTION;', ctx);
  const party = fixture('worms-day.json').players;
  let bad = 0, err = 0, empty = 0;
  // The SRD's own statblocks that have no attack roll or save on their turn: a seahorse that only dashes, a fungus that only
  // shrieks (a reaction), the mist form of a vampire (it cannot attack). They still have to read and fight (the day runs).
  const NO_ATTACK = ['Seahorse', 'Shrieker Fungus', 'Vampire, Mist Form'];
  const seen = {};
  for (const s of ctx.M) {
    const r = Parser.parse(s.text), m = r.monsters[0];
    if (!m || m.name !== s.name || m.AC !== s.ac || m.hp !== s.hp || m.cr !== s.cr) { bad++; console.log('  header mismatch', s.name); continue; }
    if (seen[s.id]) { bad++; console.log('  repeated id', s.id); }
    seen[s.id] = 1;
    if (!/^srd-[a-z0-9-]+$/.test(s.id)) { bad++; console.log('  odd id', s.id); }
    const hasAtk = m.actions.some(a => a.type === 'atk' && a.actionSlot === 0);
    if (!hasAtk && NO_ATTACK.indexOf(s.name) < 0) { empty++; console.log('  no attack', s.name); }
    if (hasAtk && NO_ATTACK.indexOf(s.name) >= 0) { empty++; console.log('  attacks now, take it off NO_ATTACK:', s.name); }
    const mon = JSON.parse(JSON.stringify(m)); mon.id = s.id; mon.mode = 'custom';
    mon.actions.forEach((a, i) => { a.id = s.id + i; });
    if (mon.ext.spellbook) mon.ext.spellbook.spells.forEach((x, i) => { x.id = s.id + 's' + i; });
    try { Tac.runDay({ players: party, encounters: [{ monsters: [mon] }] }, { seed: 3 }); } catch (e) { err++; console.log('  War Table error on', s.name, e.message); }
  }
  check(ctx.M.length === 341 && bad === 0, `${ctx.M.length} official monsters (the whole SRD 5.2 list) read with their real name, AC, HP and CR (${bad} off)`);
  { // the first 47 hand-picked ones keep their ids; swarms keep their own name (the size line "Large Swarm of Tiny Beasts" is not a title)
    const ids = ctx.M.map(x => x.id);
    check(['srd-goblin-warrior', 'srd-lich', 'srd-adult-red-dragon', 'srd-werewolf-hybrid'].every(i => ids.indexOf(i) >= 0), 'the monsters that were in the Library before are still there under the same ids');
    const sw = ctx.M.filter(x => /^Swarm of /.test(x.name)).map(x => Parser.parse(x.text).monsters[0]);
    // fit / lost (tools/srd-fit.js) are written by the build; they must still say what the reader does today
    const FIT = require('../tools/srd-fit.js'), P2 = FIT.loadParser();
    const stale = ctx.M.filter(x => { const f = FIT.fitOf(P2, x.text); return f.fit !== x.fit || JSON.stringify(f.lost) !== JSON.stringify(x.lost || []); }).map(x => x.name);
    check(stale.length === 0, `every official monster's fit/lost matches what the reader does now (stale: ${stale.slice(0, 8).join(', ')}${stale.length > 8 ? '…' : ''}; rebuild with tools/build-srd.js)`);
    const nFull = ctx.M.filter(x => x.fit === 'full').length;
    check(nFull > 100 && nFull <= ctx.M.length && ctx.M.every(x => (x.fit === 'full') === !(x.lost && x.lost.length)) && ['Ogre', 'Mage', 'Goblin Warrior', 'Troll', 'Goblin Boss', 'Lamia', 'Bulette'].every(n => ctx.M.find(x => x.name === n).fit === 'full') && ctx.M.find(x => x.name === 'Tarrasque').fit === 'full' && ctx.M.find(x => x.name === 'Swarm of Bats').fit === 'full' && ctx.M.find(x => x.name === 'Hydra').fit === 'full',`${nFull} of ${ctx.M.length} are fully modelled, the rest list what is left out`);
    check(sw.length === 7 && sw.every(m => /^Swarm of /.test(m.name) && m.type !== 'monstrosity'), 'the seven SRD swarms keep their name and type');
  }
  check(empty === 0 && err === 0, `every official monster has an attack and fights (${empty} without, ${err} errors)`);
  check(/System Reference Document 5\.2/.test(ctx.A) && /creativecommons\.org\/licenses\/by\/4\.0/.test(ctx.A), 'the SRD attribution statement ships with them');
  // "Melee or Ranged Attack Roll: +12, reach 5 ft. or range 120 ft." (a spell attack: one range, no long range) reaches 120 ft, and is a melee attack up close
  for (const [nm, atk] of [['Mage', 'Arcane Burst'], ['Lich', 'Eldritch Burst']]) {
    const m = Parser.parse(ctx.M.find(x => x.name === nm).text).monsters[0], a = m.actions.find(x => x.actionSlot === 0 && x.name.indexOf(atk) >= 0);
    check(a && a.ext.range === 120 && a.ext.anyRange === true, `${nm}: ${atk} reaches 120 ft and counts as melee up close (${a && a.ext.range} ft)`);
  }
  const spear = Parser.parse('Guard\nMedium Humanoid, Neutral\nAC 16\nHP 11 (2d8 + 2)\nSpeed 30 ft.\nCR 1/8\nActions\nSpear. Melee or Ranged Attack Roll: +3, reach 5 ft. or range 20/60 ft. Hit: 4 (1d6 + 1) Piercing damage.').monsters[0];
  const sa = spear && spear.actions.find(x => x.name === 'Spear');
  check(sa && sa.ext.range === 5, `a thrown weapon (range 20/60) keeps its 5-ft reach (${sa && sa.ext.range})`);
  // docs/ai-v2.md "Rules backlog 3": the thrown copy is the weapon's own melee attack beside a foe, so no ranged-in-melee Disadvantage
  check(sa && sa.ext.anyRange === true && spear.actions.filter(x => x.name === 'Spear').every(x => x.ext.anyRange), 'a thrown weapon is not a ranged attack within 5 ft of a foe (ext.anyRange on every copy)');
}

// the SRD monster audit (tools/srd-audit.js, runs/srd-audit/REPORT.md): what it found missing, now read and played
{
  section('SRD monster audit');
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'data/srd-monsters.js'), 'utf8') + ';globalThis.M = SRD_MONSTERS;', ctx);
  const srd = n => { const s = ctx.M.find(x => x.name === n), m = JSON.parse(JSON.stringify(Parser.parse(s.text).monsters[0])); m.id = s.id; m.mode = 'custom'; m.actions.forEach((a, i) => { a.id = s.id + i; }); return m; };
  const unit = (m, team) => Tac.expandTeam([m], team || 'foes', team === 'party')[0];
  // 1. the 2024 layout's one Immunities line: "Immunities Poison; Charmed, Exhaustion, Poisoned"
  const gh = srd('Ghoul');
  check(JSON.stringify(gh.ext.condImmune) === '["Charmed","Exhaustion","Poisoned"]' && JSON.stringify(gh.ext.immune) === '["poison"]', `Ghoul: condition immunities after the ";" are read (${gh.ext.condImmune})`);
  const fe = srd('Fire Elemental'), wo = srd('Wolf');
  check(['Grappled', 'Prone', 'Restrained'].every(c => fe.ext.condImmune.indexOf(c) >= 0) && !wo.ext.condImmune, 'Fire Elemental: immune to Grappled, Prone, Restrained; a Wolf to nothing');
  { // a statblock grab, a party Grapple and a Prone rider don't take on a creature immune to them
    const S = new Tac.Sim({ seed: 1 }), el = unit(fe), snake = unit(srd('Giant Constrictor Snake'));
    S.units = [el, snake]; S.byId = { [el.uid]: el, [snake.uid]: snake };
    const bite = snake.actions.find(a => a.ext && a.ext.grapple) || { name: 'Grab', ext: { grapple: { escapeDC: 14, maxSize: 'Huge' } } };
    S.afterHitExt(snake, el, Object.assign({}, bite, { ext: { grapple: { escapeDC: 14, maxSize: 'Huge' } } }), true);
    S.fallProne(el);
    check(!el.grappledBy && !S.has(el, ['Prone']) && (el.seenImmune || []).indexOf('grappled') >= 0, 'an elemental immune to Grappled and Prone is neither grabbed nor knocked prone (and its foes see it)');
    const L = new Tac.Sim({ seed: 1, know: { party: 'learn' } }), hero = unit(srd('Gladiator'), 'party'), el2 = unit(fe);
    check(new Tac.Sim({ seed: 1 }).kImmune(hero, el2, 'grappled') && !L.kImmune(hero, el2, 'grappled'), 'kImmune: open mode reads the grapple immunity, learn waits until it is seen');
  }
  // 2. a spell an action casts ("casts the Sleep spell, requiring no spell components…", "uses Spellcasting to cast Guiding Bolt (level 2 version).")
  const slot = (m, re) => m.actions.find(a => re.test(a.name));
  const dm = srd('Dust Mephit'), sg = srd('Stone Golem'), sp = srd('Sprite'), bz = srd('Adult Bronze Dragon'), dp = srd('Doppelganger');
  check(slot(dm, /^Sleep/) && slot(sg, /^Slow/) && slot(sg, /^Slow/).actionSlot === 1 && slot(sp, /^Invisibility/) && slot(bz, /Guiding Bolt \(Guiding Light\)/) && slot(bz, /Guiding Bolt \(Guiding Light\)/).actionSlot === 2,
    'single spells cast by an action, a bonus action or a legendary action are played (Sleep, Slow, Invisibility, Guiding Bolt)');
  check(dp._notes.some(n => /^Spells with no combat effect: detect thoughts/.test(n)) && !dp._notes.some(n => /Read Thoughts|detect thoughts.*not modelled/i.test(n)),'Doppelganger: Read Thoughts casts a spell with no fight effect, named as such');
  // 4. what has no effect in a fight is named so (by wording), not counted as left out; Illumination sheds its own light
  const nofx = (n, t) => srd(n)._notes.some(x => x.indexOf('"' + t + '" has no effect in a fight') === 0);
  check([['Barbed Devil', 'Diabolical Restoration'], ['Crocodile', 'Hold Breath'], ['Werewolf, Human Form', 'Shape-Shift'], ['Earth Elemental', 'Siege Monster'], ['Xorn', 'Treasure Sense'], ['Gray Ooze', 'Amorphous'], ['Vampire, Vampire Form', 'Misty Escape']].every(([n, t]) => nofx(n, t)) &&
    !nofx('Air Elemental', 'Air Form') && !nofx('Fire Elemental', 'Fire Form'),
    'restorations, breathing, Shape-Shift with the same statistics, Siege Monster, senses for things, 1-inch gaps: "no effect in a fight"; entering a creature\'s space is not');
  const gfb = srd('Giant Fire Beetle');
  check(gfb.ext.glow && gfb.ext.glow.bright === 10 && gfb.ext.glow.dim === 10, 'Giant Fire Beetle: Illumination is ext.glow (bright 10 ft, dim 10 ft more)');
  {
    const S = new Tac.Sim({ seed: 1 }), b = unit(gfb);
    S.W = 20; S.H = 20; S.T = { wall: new Uint8Array(400) }; S.units = [b]; b.x = 10; b.y = 10; b.onBoard = true; S.setLight('dark');
    const m = S.lightMap();
    check(m && m[10 + 12 * 20] === 2 && m[10 + 14 * 20] === 1 && m[10 + 16 * 20] === 0, 'in the dark it lights 10 ft bright and 10 ft dim around itself (not a 20/40-ft torch)');
  }
  // 6. a 2024 aura: "each creature in a 10-foot Emanation originating from the elemental takes 5 (1d10) Fire damage" at the end of its turns
  {
    const au = srd('Fire Elemental').actions.find(a => a.name === 'Fire Aura'), rz = srd('Remorhaz').actions.find(a => a.name === 'Heat Aura');
    check(au && au.actionSlot === 5 && au.ext.range === 10 && au.ext.damageType === 'fire' && rz && rz.ext.range === 5 && rz.dpr === '3d10',
      'Fire Elemental Fire Aura (10 ft) and Remorhaz Heat Aura (5 ft, 3d10) are fire auras');
    check(!srd('Aboleth').actions.some(a => a.name === 'Mucus Cloud') && srd('Fire Elemental').ext.glow.bright === 30, 'the Aboleth\'s Mucus Cloud (under water, every 10 minutes) is no aura; "30foot radius" (the SRD\'s missing hyphen) still glows');
  }
  // 7. a grab on a failed save ("Failure: … the target has the Grappled condition (escape DC 14), and it has the Restrained condition until the grapple ends")
  {
    const act = (n, an) => srd(n).actions.find(a => a.name === an);
    const be = act('Behir', 'Constrict'), qg = act('Bugbear Stalker', 'Quick Grapple'), cs = act('Constrictor Snake', 'Constrict');
    check(be.useSaves && be.ext.grapple && be.ext.grapple.escapeDC === 16 && be.ext.grapple.maxSize === 'Large' && be.ext.grapple.restrains && !be.riderEffect &&
      cs.ext.grapple && !cs.ext.grapple.restrains && qg.type === 'debuff' && qg.ext.grapple && qg.ext.grapple.escapeDC === 13,
      'Behir Constrict (save, grab, restrained while held), Constrictor Snake Constrict (grab only), Bugbear Quick Grapple (a save that only grabs)');
    let held = 0, heldQ = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const S = new Tac.Sim({ seed }), sn = unit(srd('Constrictor Snake')), hero = unit(srd('Commoner'), 'party'), bb = unit(srd('Bugbear Stalker')), h2 = unit(srd('Commoner'), 'party');
      S.units = [sn, hero, bb, h2]; S.byId = {}; S.units.forEach(x => { S.byId[x.uid] = x; });
      S.resolveAttackAction(sn, sn.actions.find(a => a.name === 'Constrict'), [hero], {});
      if (hero.grappledBy === sn.uid) held++;
      S.doAction(bb, bb.actions.find(a => a.name === 'Quick Grapple'), { targets: [h2] });
      if (h2.grappledBy === bb.uid) heldQ++;
    }
    check(held > 5 && heldQ > 5, `a failed save grabs: Constrict held a Commoner ${held}/20, Quick Grapple ${heldQ}/20`);
  }
  // 8. a two-stage save ("First Failure: … Restrained … Second Failure: … Petrified condition instead of the Restrained condition"): ext.thenOn
  {
    const act = (n, an) => srd(n).actions.find(a => a.name.indexOf(an) === 0);
    const pg = act('Basilisk', 'Petrifying Gaze'), pb = act('Adult Silver Dragon', 'Paralyzing Breath'), sb = act('Adult Brass Dragon', 'Sleep Breath'), cb = act('Cockatrice', 'Petrifying Bite');
    check(pg.buff.condition === 'Restrained' && pg.buff.duration === 'repeat the save each round' && pg.ext.thenOn === 'Petrified' && !pg.ext.thenRepeat &&
      pb.buff.condition === 'Incapacitated' && pb.ext.thenOn === 'Paralyzed' && pb.ext.thenRepeat && sb.ext.thenOn === 'Unconscious' && sb.ext.endsOnDamage &&
      cb.riderEffect.buff.condition === 'Restrained' && cb.ext.thenOn === 'Petrified',
      'Petrifying Gaze: Restrained, then Petrified; Paralyzing Breath: Incapacitated, then Paralyzed with its own repeats; Sleep Breath wakes on damage; Petrifying Bite too');
    let up = 0, free = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const S = new Tac.Sim({ seed }), d = unit(srd('Silver Dragon Wyrmling')), h = unit(srd('Commoner'), 'party');
      S.units = [d, h]; S.byId = { [d.uid]: d, [h.uid]: h };
      const a = d.actions.find(x => x.name.indexOf('Paralyzing Breath') === 0);
      S.addBuff(h, d, a, a.buff, { dc: 13, saveAbility: 'con' });
      for (let k = 0; k < 6; k++) { h.turnNo = (h.turnNo || 0) + 1; S.endTurn(h); if (k === 0 && S.has(h, ['Paralyzed'])) up++; }
      if (!h.buffs.some(b => b.name === a.name)) free++;
    }
    check(up > 5 && free > 5, `a second failure paralyzes (${up}/30), and the paralysis repeats its own save until it ends (${free}/30 free after 6 turns)`);
  }
  // 10. "While in sunlight, the shadow has Disadvantage on D20 Tests" (its attack rolls); running water is not on the War Table
  check(srd('Shadow').ext.sunSens && nofx('Vampire Spawn', 'Running Water'), 'Shadow: Sunlight Weakness (D20 Tests) is sunlight sensitivity; Running Water has no effect in a fight');
  // 9. "the target's Hit Point maximum decreases by an amount equal to the Necrotic damage taken, and the vampire regains Hit Points equal to that amount"
  {
    const vs = srd('Vampire Spawn'), bite = vs.actions.find(a => a.name === 'Bite'), ld = srd('Wraith').actions.find(a => a.name === 'Life Drain');
    check(bite.ext.onHit && bite.ext.onHit.maxDrain === 0.67 && bite.ext.onHit.drain === 0.67 && ld.ext.onHit && ld.ext.onHit.maxDrain === 1 && !ld.ext.onHit.drain,
      'Vampire Spawn Bite: max HP drain and healing by its Necrotic share (0.67); Wraith Life Drain: the whole damage, no healing');
    const S = new Tac.Sim({ seed: 3 }), v = unit(vs), h = unit(srd('Gladiator'), 'party');
    S.units = [v, h]; S.byId = { [v.uid]: v, [h.uid]: h }; v.hp = 10;
    S.onHitEffects(v, h, bite, 15);
    check(h.maxHp === unit(srd('Gladiator'), 'party').maxHp - 10 && v.hp === 20, `15 damage: the target's maximum drops by 10 (${h.maxHp}), the spawn regains 10 (${v.hp})`);
  }
  // 5. a Swim Speed: deep water (the painted hazard) is not difficult terrain for it; Plant Growth over the water still is
  {
    const cr = srd('Crocodile');
    check(cr.ext.swim === 30 && !srd('Wolf').ext.swim, `Crocodile: Swim 30 ft is ext.swim (${cr.ext.swim}); a Wolf has none`);
    const S = new Tac.Sim({ seed: 1 }), c = unit(cr), w = unit(srd('Wolf'));
    S.T = { rough: new Uint8Array([1, 1, 3]), hz: new Uint8Array([6, 0, 6]) };
    check(S.roughAt(c, 0) === 0 && S.roughAt(w, 0) === 1 && S.roughAt(c, 1) === 1 && S.roughAt(c, 2) === 3, 'roughAt: a swimmer crosses deep water at no extra cost; other rough ground and Plant Growth still cost it; a walker pays');
  }
  // 3. "The dragon can't take this action again until the start of its next turn" (ext.legOnce): once between two of its turns
  const rd = srd('Adult Red Dragon'), ml = srd('Mummy Lord');
  check(['Command (Commanding Presence)', 'Scorching Ray (Fiery Rays)'].every(n => rd.actions.find(a => a.name === n).ext.legOnce) && !rd.actions.find(a => a.name === 'Pounce').ext.legOnce && slot(ml, /^Glare$/) && slot(ml, /^Glare$/).ext.legOnce === 'Glare',
    'Adult Red Dragon: Commanding Presence and Fiery Rays are once between its turns, Pounce is not; the Mummy Lord\'s Glare is read (and once)');
  {
    let twice = 0, uses = 0;
    const party = fixture('worms-day.json').players;
    for (let i = 0; i < 4; i++) {
      const d = srd('Adult Red Dragon'); d.hp = 120;
      for (const r of Tac.runDay({ players: party, encounters: [{ monsters: [d] }] }, { seed: 11 + i * 7, record: true })) {
        let seen = {}, boss = null;
        for (const e of r.events) {
          if (e.kind === 'turn' && e.uid === boss) seen = {};
          if (e.kind !== 'legendary') continue;
          boss = e.uid; uses++;
          const nm = (/legendary action: (.*)$/.exec(e.text) || [])[1] || '';
          if (/Fiery Rays|Commanding Presence/.test(nm)) { if (seen[nm]) twice++; seen[nm] = 1; }
        }
      }
    }
    check(uses > 0 && twice === 0, `in play, no once-a-round legendary option is taken twice between the dragon's turns (${uses} legendary actions, ${twice} repeats)`);
  }
}

section('Character sheets');
{
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  for (const f of ['js/spell-data.js', ...PARSER_FILES, 'js/sheet-reader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const SR = ctx.SheetReader, dir = path.join(__dirname, 'sheets');
  const got = {};
  for (const f of fs.readdirSync(dir).filter(f => /\.(txt|json)$/.test(f))) { try { got[f] = SR.read(fs.readFileSync(path.join(dir, f), 'utf8')).player; } catch (e) { console.log('  ', f, e.message); } }
  const p = got, sp = c => ((c && c.ext.spellbook && c.ext.spellbook.spells) || []).map(s => s.name);
  // made-up sheets in the layouts people post (docs/ai-v2.md "Fanmade character sheets")
  {
    const sv = c => ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k => c.ext.saves[k]).join(), at = (c, re) => c.actions.find(a => re.test(a.name)) || { ext: {} };
    const ff = p['fan-forum.txt'], fw = p['fan-wiki.txt'], fr = p['fan-roll20.json'];
    check(ff && ff.name === 'Tamsin Reed' && ff.class.level === 5 && ff.AC === 15 && ff.hp === 38 && sv(ff) === '3,4,5,0,1,-1',
      `a forum post: its name, "Fighter/3 Rogue/2" and the saving throw column of a table (${ff && ff.name}, level ${ff && ff.class.level}, saves ${ff && sv(ff)})`);
    check(ff && at(ff, /^Shortsword/).toHit === 7 && at(ff, /^Light Crossbow/).toHit === 7 && !ff.actions.some(a => /Nature|Superiority/.test(a.name)), 'its typed attacks are read, a skill line is not one, and it gets no feature of a subclass it does not name');
    check(fw && fw.name === 'Orla Fenwick' && fw.class.type === 'wizard' && fw.class.level === 4 && fw.AC === 12 && fw.hp === 26 && sv(fw) === '-1,2,2,6,3,0' && ['Fire Bolt', 'Mage Armor', 'Shield', 'Misty Step'].every(n => sp(fw).includes(n)) && !sp(fw).includes('Darkvision'),
      `a wiki page in markdown: front matter, score table, spell lines; Darkvision under Senses is no spell (${fw && sp(fw).join(', ')})`);
    check(fw && at(fw, /^Dagger/).toHit === 4 && at(fw, /^Quarterstaff/).toHit === 1 && fw._notes.some(n => /prints no attack bonus/.test(n)), 'weapons listed with no attack bonus are worked out from the scores, and the sheet says so');
    check(fr && fr.name === 'Bram Holloway' && fr.class.level === 3 && fr.AC === 18 && fr.hp === 24 && sv(fr) === '2,0,2,-1,5,3' && at(fr, /^Mace/).toHit === 4 && ['Sacred Flame', 'Bless', 'Cure Wounds'].every(n => sp(fr).includes(n)), 'a Roll20 character export');
    let msg = ''; try { SR.read('{"foo": 1, "bar": []}'); } catch (e) { msg = e.message; }
    check(/isn't a character sheet it knows/.test(msg), 'JSON that is no sheet is refused with a plain reason');
  }
  const wc = p['war-caster.txt'];
  check(wc && wc.ext.warCaster === true && sp(wc).includes('Spirit Guardians'), 'a "Feats: War Caster" line: ext.warCaster');
  check(Object.keys(p).filter(f => f !== 'war-caster.txt').every(f => !p[f].ext.warCaster), 'no other sample sheet has War Caster');
  {
    const SR2 = SR, fromDdb = JSON.parse(fs.readFileSync(path.join(dir, 'ddb.json'), 'utf8'));
    const d = fromDdb.data || fromDdb;
    d.feats = (d.feats || []).concat([{ definition: { name: 'War Caster' } }]);
    check(SR2.read(JSON.stringify(fromDdb)).player.ext.warCaster === true, 'a D&D Beyond feat named War Caster is read');
  }
  check(p['typed.txt'] && p['typed.txt'].AC === 18 && p['typed.txt'].hp === 58 && p['typed.txt'].class.level === 6 && p['typed.txt'].actions.some(a => /Longsword ×2/.test(a.name) && a.toHit === 7) && p['typed.txt'].actions.some(a => /Action Surge/.test(a.name)), 'a typed fighter sheet: AC, HP, level, Extra Attack, Action Surge');
  // the hybrids (step 3a): subclass in brackets, third-caster slots, always-prepared smite and mark, the Artillerist's cannon
  const ek = p['eldritch-knight.txt'], at = p['arcane-trickster.txt'], af = p['artificer.txt'], pdd = p['ddb.json'], rf = p['foundry.json'];
  check(ek && /Eldritch Knight/.test(ek.ext.build) && ek.ext.spellbook.slots.slice(0, 2).join() === '3,0' && ['Shocking Grasp', 'Shield', 'Magic Missile', 'Burning Hands'].every(n => sp(ek).includes(n)) && ek.actions.some(a => /Action Surge/.test(a.name)),
    'an Eldritch Knight: subclass from "Fighter (Eldritch Knight)", three 1st-level slots (its own table), its spells, Action Surge');
  check(at && /Arcane Trickster/.test(at.ext.build) && at.ext.spellbook.slots.slice(0, 2).join() === '3,0' && ['Mind Sliver', 'Shield', "Tasha's Hideous Laughter"].every(n => sp(at).includes(n)) && at.actions.some(a => /Uncanny Dodge/.test(a.name)),
    'an Arcane Trickster: three 1st-level slots, its spells, Uncanny Dodge');
  check(af && /Artillerist/.test(af.ext.build) && af.ext.spellbook.slots.slice(0, 2).join() === '4,2' && sp(af).includes('Shatter') && af.actions.some(a => /Eldritch Cannon/.test(a.name) && a.ext.summon && a.ext.summon.creature.actions[0].toHit === 7) && af.actions.some(a => a.name === 'Force Ballista' && a.ext.wtSkip),
    'an Artillerist: half-caster slots, Shatter (a name ending in r), the Eldritch Cannon as a creature (Force Ballista at +7) and the export\'s stand-in');
  const bms = p['beast-master.txt'], bsm = p['battle-smith.txt'];
  check(bms && bms.ext.companion && bms.ext.companion.name === 'Primal Companion' && bms.ext.companion.creature.hp === 30 && bms.ext.companion.creature.AC === 15 && bms.ext.companion.creature.actions[0].toHit === 5,
    'a Beast Master sheet: the Primal Companion (30 HP, AC 13 + Wis, Beast\'s Strike at the ranger\'s spell attack +5)');
  check(bsm && bsm.ext.companion && bsm.ext.companion.name === 'Steel Defender' && bsm.ext.companion.creature.hp === 30 && bsm.ext.companion.creature.actions.some(a => a.name === 'Repair' && a.freq.uses === 3),
    'a Battle Smith sheet: the Steel Defender (2 + Int + 5 × level HP) with its Repair');
  check(Object.keys(p).filter(f => !/beast-master|battle-smith|niko/.test(f)).every(f => !p[f].ext.companion), 'no other sample sheet has a companion');
  check(pdd && pdd.ext.spellbook.spells.some(s => s.name === 'Divine Smite' && s.ext.smite) && pdd.actions.some(a => a.name === 'Lay on Hands' && a.ext.pool.dice === 25 && a.ext.pool.die === 1 && a.actionSlot === 1) && rf && sp(rf).includes("Hunter's Mark"),
    "a Paladin's Divine Smite is a rider (ext.smite) and Lay on Hands a 25-point bonus-action pool; a Ranger has Hunter's Mark");
  check(p['pdf.txt'] && p['pdf.txt'].name === 'Lyra Vane' && p['pdf.txt'].ext.spellbook.slots.slice(0, 3).join() === '4,3,2' && sp(p['pdf.txt']).includes('Fireball') && sp(p['pdf.txt']).includes('Misty Step'), 'fillable PDF fields: name, wizard slots and spells');
  const rl = p['russianllama.txt'];
  check(rl && rl.name === 'Baruba Ran' && rl.class.type === 'barbarian' && rl.class.level === 7 && rl.AC === 15 && rl.hp === 93 && rl.ext.speed === 40 && rl.ext.saves.str === 8 && rl.ext.saves.con === 6 && rl.ext.saves.int === -1 && rl.ext.resist.includes('cold') && rl.actions.some(a => /Greataxe/.test(a.name) && a.toHit === 8 && /1d12 \+ 5/.test(JSON.stringify(a))), 'a D&D Beyond PDF (form widgets, no AcroForm): name, level, AC, HP, speed, saves, greataxe');
  check(rl && rl.ext.hitDice && rl.ext.hitDice.die === 12 && rl.ext.hitDice.count === 7 && p['typed.txt'].ext.hitDice.die === 10 && p['typed.txt'].ext.hitDice.count === 6 && p['eldar-yollavien.txt'].ext.hitDice.die === 6,
    'sheets carry Hit Dice for the short rest: d12 x7 for the level 7 barbarian, d10 x6 for the typed fighter, d6 for the wizard');
  const notesOf = c => ((c && c._notes) || []).join('\n'), actOf = (c, re) => c && c.actions.find(a => re.test(a.name));
  check(rl && rl.ext.dexSaveAdvantage === true && rl.ext.initAdvantage === true && !rl.ext.brutalCritical && !rl.ext.relentlessRage && /Ancestral Guardian/.test(rl.ext.build)
    && actOf(rl, /^Rage/).freq.uses === 4 && actOf(rl, /^Stone's Endurance/).freq.uses === 3 && actOf(rl, /^Stone's Endurance/).actionSlot === 4 && actOf(rl, /^Stone's Endurance/).buff.damageReduction === '1d12 + 3',
    'PDF page 2 features: Danger Sense, Feral Instinct, Ancestral Guardian path, Rage uses from the sheet, Stone\'s Endurance as a reaction (no Brutal Critical or Relentless Rage at level 7)');
  check(/Used in fights: .*Danger Sense.*Feral Instinct/.test(notesOf(rl)) && /Used in fights: .*Ancestral Protectors.*Spirit Shield/.test(notesOf(rl)) && rl.ext.protectors && rl.ext.traits.some(t => t.name === 'Spirit Shield') && /Goliath species traits \(no fight rules\): .*Little Giant/.test(notesOf(rl)) && /Used in fights: .*Mountain Born/.test(notesOf(rl)) && rl.ext.resist.indexOf('cold') >= 0 && !/PHB|Little Giant •|As a bonus action/.test(notesOf(rl)),
    'PDF page 2 features the sim cannot use are name-only notes grouped by section');
  check(/Weapons in the pack[^\n]*: Javelin ×4\./.test(notesOf(rl)) && !rl.actions.some(a => /Javelin/.test(a.name)) && /Magic items[^\n]*Cloak of the Manta Ray, Potion of Water Breathing ×2/.test(notesOf(rl)) && /Other gear: Backpack;[^\n]*Rations \(1 day\) ×20;[^\n]*10 gp\./.test(notesOf(rl)) && !/Greataxe/.test(notesOf(rl)) && rl.AC === 15,
    'PDF page 2 inventory: pack javelins without a bonus stay notes, duplicates merge, one gear line with coins, AC stays as stated');
  {
    const nk = p['niko-roll20.txt'], eb = nk && (nk.ext.spellbook.spells || []).find(s => s.name === 'Eldritch Blast'), nn = (nk._notes || []).join(String.fromCharCode(10));
    check(eb && eb.ext.onHit.push === 10 && /Used in fights:.*Repelling Blast/.test(nn) && !/no fight rules\).*Repelling Blast/.test(nn), 'Niko: Repelling Blast pushes 10 ft on each Eldritch Blast hit');
  }
  const eld = p['eldar-yollavien.txt'], canon = n => { const c = SR.canonSpell(n); return c ? c.key : null; };
  check(eld && ['Misty Step', 'Mage Armor', 'Shocking Grasp', 'Shield', 'Silvery Barbs', 'Counterspell', 'Invisibility'].every(n => sp(eld).includes(n)),     // Invisibility is a spell since Phase 10
    'Eldar (Roll20-style 2024 PDF): spell rows cut short with "…" or carrying a lineage label ("Misty Step (high el…", "Mage Armour (ma…") import as Misty Step and Mage Armor');
  const cns = actOf({ actions: (eld.ext.spellbook.spells) }, /^Counterspell$/);
  check(cns && cns.actionSlot === 4 && cns.level === 3 && cns.ext.counterspell && cns.ext.wtOnly, 'Counterspell imports as a reaction-slot spell (never a turn option), War Table only');
  {
    const sb = eld.ext.spellbook, spn = n => sb.spells.find(x => x.name === n), gf = spn('Green-Flame Blade'), cb = spn("Tasha's Caustic Brew"), co = spn('Chromatic Orb');
    check(gf && cb && co && gf.dpr === '1d8 + 4 + 1d8' && gf.toHit === 7 && gf.ext.onHit.splash.dmg === '1d8 + 4' && cb.ext.area.shape === 'line' && cb.ext.dot.dice === '2d4' && cb.toHit === 15 && co.dpr === '3d8',
      "Eldar: Green-Flame Blade (weapon + a die of fire at 5, fire leaps for a die + Int), Tasha's Caustic Brew and Chromatic Orb import with their rules");
    check(canon("Tasha’s Caustic Brew") === "tasha's caustic brew" && canon("Tasha’s Caustic Br…") === "tasha's caustic brew" && canon('Green-Flame Blad…') === 'green-flame blade' && canon('Detect Magic (hig…') === 'detect magic' && !sp(eld).includes('Detect Magic'),
      'a curly apostrophe or a name cut short matches the spell data; a spell with no fight rules is known by name and left out of the spellbook');
    check(!eld.actions.some(a => /Initiate\)|Chromatic Orb|Green-Flame|Shocking/.test(a.name)), "a spell's row in the weapons table or a wrapped label is not a weapon attack");
    const bs = actOf(eld, /^Bladesong$/);
    check(bs && bs.freq.uses === 4 && bs.buff.ac === 4 && bs.ext.speedBonus === 10 && bs.ext.concBonus === 4 && bs.ext.endsOnIncap && sb.recovery.levels === 3 && sb.recovery.maxSlot === 5 && sb.recovery.restores.join() === bs.id
      && actOf(eld, /^Rapier/).toHit === 7 && actOf(eld, /^Rapier/).dpr === '1d8 + 4',
      'Eldar (Bladesinger 5): Bladesong (Int-mod uses, +4 AC, +10 ft, concentration bonus), Arcane Recovery restores 3 levels and one Bladesong use, Bladework puts Int on the rapier');
  }
  {
    // Pre-fight buffs on (the default): Eldar, who wears no armor, casts Mage Armor on himself before fight 1 (AC 13 -> 16), whatever the morning budget
    let cast = 0;
    for (let i = 0; i < 6; i++) {
      const r0 = Tac.runDay({ players: JSON.parse(JSON.stringify([eld])), encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 59, AC: 11, saveBonus: 0, count: 2, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 1 + i, record: true })[0];
      if (r0.events.some(e => /Eldar Yollavien cast Mage Armor this morning: Eldar Yollavien AC 16/.test(e.text || ''))) cast++;
    }
    check(eld.AC === 13 && eld.ext.unarmored === true && cast === 6, `Eldar casts Mage Armor before fight 1 and his AC goes 13 -> 16 (${cast}/6 days)`);
  }
  {
    const row = nm => { const r = SR.read(fs.readFileSync(path.join(dir, 'eldar-yollavien.txt'), 'utf8').replace('2 Misty Step (high el…', nm)).player; return actOf({ actions: r.ext.spellbook.spells }, /^Misty Step$/); };
    const ms = row('2 Misty Step High Elf Lineage');
    check(ms && ms.ext.source === 'High Elf Lineage' && ms.ext.teleport === 30, 'a spell name that carries its source ("Misty Step High Elf Lineage") imports by its longest known name, source kept in ext.source');
    check(row('2 Misty Step') && !row('2 Misty Step').ext.source, 'an exact spell name gets no source');
  }
  const b11 = p['barbarian11.txt'];
  check(b11 && b11.ext.brutalCritical === 1 && b11.ext.relentlessRage.hp === 22 && /Berserker/.test(b11.ext.build) && /Healing potions[^\n]*Potion of Healing ×2/.test(notesOf(b11)) && /Armor and shields[^\n]*Breastplate, Shield/.test(notesOf(b11)) && b11.AC === 15 && b11.actions.some(a => a.name === 'Potion of Healing'),
    'a level-11 barbarian sheet: Brutal Critical, Relentless Rage, healing potions as a bonus-action heal (still listed in the notes), armor as notes only');
  {
    // Relentless Rage: a raging barbarian dropped to 0 sometimes stays up on 2 × level HP; one at level 7 never does
    const run = c => { let n = 0; for (let i = 0; i < 40; i++) for (const r of Tac.runDay({ players: [Object.assign(JSON.parse(JSON.stringify(c)), { hp: 12 })], encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 200, AC: 11, saveBonus: 0, count: 2, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 8, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 100 + i, record: true })) n += r.events.filter(e => /Relentless Rage keeps it up/.test(e.text || '')).length; return n; };
    const k = run(b11), k7 = run(rl);
    check(k > 0 && k7 === 0, `Relentless Rage keeps a raging barbarian up sometimes (${k} times at level 11, ${k7} at level 7)`);
  }
  check(p['ddbcopy.txt'] &&p['ddbcopy.txt'].ext.sneakAttack.dice === '2d6' && p['ddbcopy.txt'].ext.spellbook.slotReset === 'sr' && /\+ 3/.test(p['ddbcopy.txt'].ext.spellbook.spells[0].dpr), 'a pasted rogue/warlock: sneak attack, pact slots, Agonizing Blast');
  {
    // page layout: a value printed above its caption, a title with its value under it, a bonus left of its label
    const it = (str, x, y, w, h) => ({ str, x, y, w, h });
    const page = [it('NIKO ARIS', 36, 759, 49, 10), it('NAME', 36, 744, 20, 7), it('Wayfarer', 27, 732, 32, 8), it('BACKGROUND', 27, 720, 48, 7),
      it('SPEED', 300, 700, 28, 8), it('30 ft.', 300, 688, 22, 8), it('STRENGTH', 46, 559, 44, 8), it('-1', 45, 523, 13, 16), it('MODIFIER', 35, 501, 32, 7),
      it('8', 80, 520, 9, 13), it('SCORE', 73, 504, 23, 7), it('Saving Throw', 44, 482, 48, 8), it('-1', 33, 483, 6, 8), it('Dagger Melee', 253, 563, 42, 7), it('+', 331, 563, 3, 7), it('5', 334, 563, 4, 7)];
    const lt = ctx.SheetReader.layoutText([page]);
    check(lt.slice(0, 4).join('|') === 'Name: NIKO ARIS|Background: Wayfarer|Speed: 30 ft.|Strength Modifier: -1' && lt.includes('Strength Score: 8') && lt.includes('Strength Saving Throw: -1') && lt.includes('Dagger Melee  +5'),
      'PDF page layout pairs a value above its caption, a title with the value under it and a bonus beside its label, and joins "+" and "5" into "+5"');
  }
  const nk = p['niko-roll20.txt'], tc = p['tacitus-roll20.txt'];
  check(nk && nk.ext.spellbook.spells.some(s => s.name === 'Revivify' && s.level === 3 && s.ext.revivify && s.ext.wtOnly), 'Niko: Revivify from the sheet, War Table only');
  check(nk && nk.name === 'Niko Aris' && nk.class.type === 'warlock' && nk.class.level === 5 && nk.AC === 13 && nk.hp === 38 && nk.ext.speed === 30 && nk.ext.saves.wis === 4 && nk.ext.saves.cha === 7 && nk.ext.saves.int === 0
    && nk.ext.resist.join() === 'necrotic,radiant' && nk.ext.luck === 3 && !nk.ext.unarmored && /Pact of the Celestial/.test(nk.ext.build) && !/No score found|No hit points|No AC/.test(notesOf(nk)),
    'a Roll20 2024 sheet (Niko, warlock 5): name, level, AC, HP, speed, saves, resistances, Lucky; nothing guessed');
  check(nk && nk.ext.spellbook.slots.join() === '0,0,2,0,0,0,0,0,0' && nk.ext.spellbook.slotReset === 'sr' && ['Eldritch Blast', 'Hex', 'Misty Step', 'Silvery Barbs', 'Mind Spike', 'Armor of Agathys'].every(n => sp(nk).includes(n)) && !sp(nk).includes('Witch Bolt') && !sp(nk).includes('Shield')
    && nk.ext.spellbook.spells.find(s => s.name === 'Eldritch Blast').dpr === '1d10 + 4' && nk.ext.spellbook.spells.find(s => s.name === 'Eldritch Blast').targets === 2 && nk.ext.spellbook.spells.find(s => s.name === 'Mind Spike').toHit === 15,
    'Niko: two pact slots of level 3 that come back on a short rest, spells from the spell table only, two Agonizing Eldritch Blast beams');
  check(nk && actOf(nk, /^Healing Light/).ext.pool.dice === 6 && actOf(nk, /^Healing Light/).ext.pool.maxPer === 4 && actOf(nk, /^Healing Hands/).amount === '3d4' && nk.ext.traits.some(t => t.name === 'Celestial Revelation damage' && t.once === 'turn' && t.do[0].extraDamage.dice === '3') &&actOf(nk, /^Dagger Melee/).toHit === 5
    && nk.ext.magicalCunning && nk.ext.companion && nk.ext.companion.length === 1 && nk.ext.companion[0].name === 'Owl (familiar)' && /Armor and shields[^\n]*Leather Armor/.test(notesOf(nk)) && /Other gear: [^\n]*Rations ×50/.test(notesOf(nk)) && /70 gp/.test(notesOf(nk)),
    'Niko: Healing Light as a pool of 6 d6 (4 per use), Healing Hands, Celestial Revelation, daggers; invocations, armor, gear and coins as notes');
  check(tc && tc.name === 'Tacitus Sicarius' && tc.class.type === 'rogue' && tc.class.level === 5 && tc.AC === 15 && tc.hp === 38 && tc.ext.speed === 35 && tc.ext.initBonus === 7 && tc.ext.saves.dex === 7 && tc.ext.saves.int === 3 && !tc.ext.unarmored && /Assassin/.test(tc.ext.build)
    && tc.ext.sneakAttack.dice === '3d6' && tc.ext.sneakAttack.assassinate === 5 && tc.ext.assassinate === true && tc.ext.initAdvantage === true && tc.ext.steadyAim === true && tc.ext.elvenAccuracy === true && tc.ext.bonusDisengage === true,
    'a Roll20 2024 sheet (Tacitus, rogue 5): name, level, AC, HP, speed, initiative, saves, Sneak Attack, Assassinate, Steady Aim, Elven Accuracy');
  check(tc && actOf(tc, /^Rapier/).toHit === 7 && actOf(tc, /^Rapier/).ext.onHit.vex === true && actOf(tc, /^Shortbow/).ext.range === 80 && actOf(tc, /^Dagger \(Thrown\)/).ext.range === 20 && actOf(tc, /^Pressurized Flame Squirter/).ext.range === 30 && actOf(tc, /^Pressurized Flame Squirter/).toHit === 7
    && actOf(tc, /^Cunning Action: Hide/) && actOf(tc, /^Uncanny Dodge/) && actOf(tc, /^Assassinate/) && /Used in fights: [^\n]*Steady Aim/.test(notesOf(tc)) && /Armor and shields[^\n]*Leather Armor/.test(notesOf(tc)) && /Not in its spell list[^\n]*Longstrider/.test(notesOf(tc)),
    'Tacitus: Rapier +7 with Vex, bow and thrown ranges, the Squirter as a 30-ft ranged weapon, Cunning Action, Uncanny Dodge; unmodeled spells and gear as notes');
  const jav = ((p['ddb.json'] || {}).actions || []).filter(a => /^Javelin/.test(a.name));
  check(jav.length === 2 && jav.some(a => a.ext.range === 5 && !/Thrown/.test(a.name)) && jav.some(a => a.ext.range === 30 && /\(Thrown\)/.test(a.name)),
    `a thrown weapon on a sheet is a 5-ft swing and a throw (${jav.map(a => a.name + ' ' + a.ext.range).join(', ')})`);
  check(p['ddb.json'] && p['ddb.json'].AC === 18 && p['ddb.json'].hp === 46 && p['ddb.json'].ext.saves.cha === 6 && p['ddb.json'].ext.spellbook.slots.slice(0, 2).join() === '4,2' && !sp(p['ddb.json']).includes('Command'), 'a D&D Beyond JSON paladin: AC from armor, HP, saves, prepared spells only');
  check(p['foundry.json'] && p['foundry.json'].AC === 15 && p['foundry.json'].actions.some(a => /Longbow/.test(a.name) && a.ext.range === 150 && !a.ext.wtOnly), 'a Foundry VTT ranger: AC and the bow as the main attack');
  const kr = p['kraax-ddb.json'], ka = n => kr && kr.actions.find(a => n.test(a.name));
  check(kr && kr.AC === 16 && kr.hp === 30 && kr.ext.speed === 40 && kr.ext.initBonus === 6 && kr.ext.size === 'Small' && kr.ext.resources['Focus Points'].uses === 4 && ka(/^Flurry/).ext.resource === 'Focus Points' && ka(/^Elemental Strikes/).ext.range === 15, 'Kraax from D&D Beyond: Alert, unarmored movement, Focus Points spent by Flurry, Elemental Strikes');
  {
    let flurries = 0, maxSpent = 0;
    for (let i = 0; i < 6; i++) for (const r of Tac.runDay({ players: [JSON.parse(JSON.stringify(kr))], encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 90, AC: 11, saveBonus: 0, count: 1, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '1d8 + 2', toHit: 4, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 21 + i, record: true })) {
      let n = 0; for (const e of r.events) if (/Kraax.*(Flurry|Patient Defense|Elemental Attunement)/.test(e.text || '') && /^Kraax/.test(e.text || '') && !/→.*Flurry/.test('')) n++;
      flurries += n; maxSpent = Math.max(maxSpent, n);
    }
    // the pool is 4 points; a Flurry is two attack lines for one point and Elemental Attunement three lines for one (4 Flurries = 8 lines, Attunement and 3 Flurries = 9)
    check(flurries > 0 && maxSpent <= 9, `Focus Points get spent and run out (${flurries} lines, at most ${maxSpent} in a fight)`);
  }
  {
    // inventory healing potions: a limited-use bonus-action heal per kind, quantity from the inventory; sheets without potions get none
    const pot = c => c.actions.filter(a => a.ext && a.ext.potion);
    const bb = p['barbarian11.txt'], po = pot(bb)[0];
    check(pot(bb).length === 1 && po.name === 'Potion of Healing' && po.actionSlot === 1 && po.type === 'heal' && po.amount === '2d4 + 2' && po.ext.range === 5 && po.ext.resource === 'Potion of Healing' && bb.ext.resources['Potion of Healing'].uses === 2
      && pot(p['eldar-yollavien.txt'])[0].amount === '2d4 + 2' && p['eldar-yollavien.txt'].ext.resources['Potion of Healing'].uses === 1 && !pot(p['tacitus-roll20.txt']).length && !(p['tacitus-roll20.txt'].ext.resources && p['tacitus-roll20.txt'].ext.resources['Potion of Healing']),
      'inventory Healing potions become a pool (uses = quantity) and a bonus-action heal within 5 ft; a sheet without potions gets neither');
    let drunk = 0, fed = 0, over = 0;
    for (let i = 0; i < 24; i++) for (const r of Tac.runDay({ players: JSON.parse(JSON.stringify([bb, p['eldar-yollavien.txt']])), encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 130, AC: 11, saveBonus: 0, count: 8, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 1 + i, record: true })) {
      const by = {};
      for (const e of r.events) { const m = /^(.+?) → (.+?): Potion of Healing, \+\d+ HP/.exec(e.text || ''); if (m) { by[m[1]] = (by[m[1]] || 0) + 1; if (m[1] === m[2]) drunk++; else fed++; } }
      for (const k in by) if (by[k] > (/Eldar/.test(k) ? 1 : 2)) over++;
    }
    check(drunk > 0 && fed > 0 && over === 0, `potions are drunk and fed to a neighbour, never more than the inventory holds (${drunk} drunk, ${fed} fed, ${over} over)`);
  }
  // magic items (docs/ai-v2.md "Magic items"): two typed sheets, a D&D Beyond and a Foundry one with items added
  {
    const wz = p['items-wizard.txt'], ft = p['items-fighter.txt'], act = (c, re) => c.actions.find(a => re.test(a.name));
    check(wz && wz.AC === 12 && wz.ext.saves.int === 7 && wz.ext.saves.wis === 4 && wz.ext.saves.dex === 3 && wz.ext.saves.str === 0,
      'Cloak of Protection: +1 to the saves the sheet does not state, nothing on stated saves or a stated AC');
    check(wz && wz.ext.spellbook.spells.find(s => s.name === 'Fire Bolt').toHit === 8 && wz.ext.spellbook.spells.find(s => s.name === 'Fireball').toHit === 15,
      'Wand of the War Mage +1: spell attacks +1, the save DC unchanged');
    const sf = act(wz, /^Fireball \(Staff of Fire\)/), bh = act(wz, /^Burning Hands \(Staff of Fire\)/);
    check(sf && bh && sf.ext.resourceCost === 3 && !bh.ext.resourceCost && sf.ext.resource === 'Staff of Fire' && wz.ext.resources['Staff of Fire'].uses === 10 && sf.toHit === 15 && sf.ext.innateSpell && wz.ext.resist.includes('fire'),
      'Staff of Fire: 10 charges, Fireball 3 and Burning Hands 1 at the wielder\'s DC, a spell (Counterspell sees it), fire resistance');
    const wf = act(wz, /^Wall of Fire \(Staff of Fire\)/);
    check(wf && wf.ext.resourceCost === 4 && wf.ext.itemSpell && wf.ext.itemSpell.conc && wf.ext.innateLevel === 4 && wf.toHit === 15,
      'Staff of Fire: Wall of Fire at 4 charges, concentration, the wielder\'s DC (SRD 5.2 item text)');
    {
      const wd = p['items-wands.txt'], f2 = act(wd, /^Fireball \(Wand of Fireballs, 2 charges\)/), f3 = act(wd, /^Fireball \(Wand of Fireballs, 3 charges\)/), f1 = act(wd, /^Fireball \(Wand of Fireballs\)/);
      const m1 = act(wd, /^Magic Missile \(Wand of Magic Missiles\)/), m3 = act(wd, /^Magic Missile \(Wand of Magic Missiles, 3 charges\)/);
      check(f1 && f2 && f3 && f1.dpr === '8d6' && f2.dpr === '8d6 + 1d6' && f3.dpr === '8d6 + 1d6 + 1d6' && f2.ext.resourceCost === 2 && f3.ext.resourceCost === 3 && f3.ext.innateLevel === 5 && !f1.ext.resourceCost,
        'Wand of Fireballs: 1 charge is level 3, each extra charge (up to 3) +1 level and +1d6, Counterspell sees the higher level (SRD 5.2)');
      check(m1 && m3 && m1.targets === 3 && m3.targets === 5 && m3.ext.resourceCost === 3 && m3.ext.innateLevel === 3 && wd.ext.resources['Wand of Magic Missiles'].uses === 7 && !act(wd, /Wand of Magic Missiles, 4 charges/),
        'Wand of Magic Missiles: 3 darts for 1 charge, one more dart per extra charge, 3 charges at most');
    }
    {
      const nk = p['items-necklace.txt'], b1 = act(nk, /^Fireball \(Necklace of Fireballs \(5 beads\)\)/), b5 = act(nk, /, 5 beads\)/);
      check(b1 && b5 && b1.dpr === '8d6' && b5.dpr === '8d6 + 1d6 + 1d6 + 1d6 + 1d6' && b5.ext.resourceCost === 5 && b5.ext.innateLevel === 3 && b1.toHit === 15 && nk.ext.resources['Necklace of Fireballs (5 beads)'].uses === 5 && !act(nk, /, 6 beads\)/) && !nk.ext.items.some(n => /^$/.test(n)),
        'Necklace of Fireballs (5 beads): a pool of beads, DC 15 for a fighter, each bead after the first +1d6 up to 12d6, still a level 3 spell');
    }
    {
      const ps = act(p['items-speed.txt'], /^Potion of Speed$/);
      check(ps && ps.actionSlot === 1 && ps.type === 'buff' && ps.target === 'self' && ps.ext.haste === true && ps.ext.speedMult === 2 && ps.buff.ac === 2 && !ps.ext.conc && !ps.ext.itemSpell && p['items-speed.txt'].ext.resources['Potion of Speed'].uses === 1,
        'Potion of Speed: a bonus-action self-buff with Haste\'s effect (extra swing, double speed, +2 AC), no concentration, one use');
    }
    {
      const bt = act(p['items-speed.txt'], /^Boots of Speed$/);
      check(bt && bt.actionSlot === 1 && bt.ext.speedMult === 2 && bt.ext.oaDis === true && !bt.ext.haste && p['items-speed.txt'].ext.resources['Boots of Speed'].uses === 10 && !bt.ext.conc,
        'Boots of Speed (attuned): a bonus-action self-buff, double Speed and Disadvantage on opportunity attacks against it, ten uses a day (10 minutes in all)');
    }
    {
      const sg = p['items-slayer.txt'], gs = act(sg, /^Giant Slayer Greatsword/), ds = act(sg, /^Dragon Slayer Longbow/), su2 = act(sg, /^Action Surge/);
      check(gs && ds && gs.ext.slay.types[0] === 'giant' && gs.ext.slay.dice === '2d6' && gs.ext.slay.prone && gs.ext.slay.dc === 15 && ds.ext.slay.types[0] === 'dragon' && ds.ext.slay.dice === '3d6' && !ds.ext.slay.prone && gs.ext.magical && su2.ext.slay && !/slayer/i.test(gs.dpr),
        'Giant Slayer and Dragon Slayer: the extra dice and the type they work against ride on the weapon\'s own attack (Action Surge too), the sheet\'s damage unchanged');
    }
    {
      // an item given by hand (the Forge panel: SheetReader.giveItem)
      const fresh = () => SR.read(fs.readFileSync(path.join(dir, 'items-necklace.txt'), 'utf8')).player, fm = fresh(), ac0 = fm.AC;
      const r1 = SR.giveItem(fm, 'Flame Tongue'), r2 = SR.giveItem(fm, 'Ring of Protection'), r3 = SR.giveItem(fm, 'Cloak of Protection'), r4 = SR.giveItem(fm, 'Boots of Speed'), r5 = SR.giveItem(fm, 'Dragon Slayer'), r6 = SR.giveItem(fm, 'Wand of Fireballs'), r7 = SR.giveItem(fm, 'Ring of Protection');
      const ls = fm.actions.find(a => /^Longsword ×2/.test(a.name));
      check(r1.ok && /2d6/.test(ls.dpr) && ls.ext.magical && ls.ext.damageMix[1][0] === 'fire' && r2.ok && r3.ok && fm.AC === ac0 + 2 && !r4.ok && /three items/.test(r4.note) && r5.ok && ls.ext.slay.types[0] === 'dragon' && fm.actions.find(a => /^Action Surge/.test(a.name)).ext.slay && !r6.ok && /spellcaster/.test(r6.note) && !r7.ok && /already/.test(r7.note) && fm.ext.items.slice(1).join() === 'Flame Tongue,Ring of Protection,Cloak of Protection,Dragon Slayer',
        'giveItem: an item added by hand lands on the weapon and its copies, raises AC, refuses a fourth attuned item, a class the attunement rules out, and one it already has');
      check(SR.ITEM_NAMES.length > 20 && SR.ITEM_NAMES.every(n => SR.itemDef(n)), 'every name the Forge\'s item box suggests is one the catalog reads' + SR.ITEM_NAMES.filter(n => !SR.itemDef(n)).join(', '));
      const sw = fresh(), r8 = SR.giveItem(sw, 'Potion of Speed'), r9 = SR.giveItem(sw, 'Banana');
      check(r8.ok && sw.ext.resources['Potion of Speed'].uses === 1 && sw.actions.some(a => a.name === 'Potion of Speed') && !r9.ok && /no rules/.test(r9.note) && sw.ext.resources['Necklace of Fireballs (5 beads)'].uses === 5,
        'giveItem: a potion adds its action and its pool next to the pools it has; an unknown item says so');
    }
    const sc = act(wz, /^Lightning Bolt \(Spell Scroll/);
    check(sc && sc.toHit === 15 && wz.ext.resources['Spell Scroll (Lightning Bolt)'].uses === 1 && act(wz, /^Potion of Fire Resistance$/).ext.resist[0] === 'fire' && act(wz, /^Potion of Heroism$/).buff.toHit === '1d4' && act(wz, /^Potion of Heroism$/).actionSlot === 1,
      'a Spell Scroll at its own DC (level 3: 15), potions of resistance and heroism as bonus-action self-buffs');
    check(wz && !act(wz, /Wand of Web|Good Luck/) && wz._notes.some(n => /do not work: Stone of Good Luck \(a fourth attuned item\), Wand of Web \(a fourth attuned item\)/.test(n)) && wz.ext.resources['Potion of Healing'].uses === 2,
      'attunement: three items, the marked ones first; the fourth and fifth are left out with a note; "2 Potion of Healing" on a Magic items line');
    const fl = act(ft, /^Flame Tongue Longsword ×2/), su = act(ft, /^Action Surge/), mm = act(ft, /Wand of Magic Missiles/);
    check(fl && /1d8 \+ 4 \+ 2d6/.test(fl.dpr) && fl.ext.damageType === 'slashing + fire' && fl.ext.damageMix[1][0] === 'fire' && fl.ext.magical && /2d6/.test(su.dpr),
      'Flame Tongue on the attack list: +2d6 fire as a damage mix, magical, Action Surge too');
    check(ft && ft.AC === 17 && ft.ext.saves.str === 8 && ft.ext.immune.includes('poison') && ft.ext.resist.join() === 'cold' && mm && mm.toHit === 99 && ft.ext.resources['Wand of Magic Missiles'].uses === 7 && !act(ft, /Spell Scroll/) && ft._notes.some(n => /only a spellcaster can read it/.test(n)),
      'a fighter: Ring of Protection (stated AC kept, computed saves +1), Ring of Resistance (Cold) but no stray resistance from the item line, the Periapt, a wand anyone can use, a scroll it cannot read');
    const d0 = JSON.parse(fs.readFileSync(path.join(dir, 'ddb.json'), 'utf8')), dd = d0.data || d0;
    dd.inventory.push({ equipped: true, isAttuned: true, quantity: 1, definition: { name: 'Cloak of Protection', canAttune: true, magic: true } },
      { equipped: false, isAttuned: true, quantity: 1, definition: { name: 'Ring of Protection', canAttune: true, magic: true } },
      { equipped: true, isAttuned: false, quantity: 1, definition: { name: 'Wand of Fireballs', canAttune: true, magic: true } },
      { equipped: false, quantity: 3, definition: { name: 'Potion of Invulnerability', magic: true } });
    const pd2 = SR.read(JSON.stringify(d0)).player;
    check(pd2.AC === pdd.AC && pd2.ext.saves.wis === pdd.ext.saves.wis + 1 && !pd2.actions.some(a => /Fireball/.test(a.name)) && pd2.ext.resources['Potion of Invulnerability'].uses === 3 && pd2.actions.some(a => /^Longsword, \+1/.test(a.name) && a.ext.magical) && pd2._notes.some(n => /Ring of Protection \(not equipped\).*Wand of Fireballs \(not attuned\)|Wand of Fireballs \(not attuned\).*Ring of Protection \(not equipped\)/.test(n)),
      'D&D Beyond: its AC holds the cloak already, saves +1; an unequipped ring and an unattuned wand do nothing; the +1 longsword is magical');
    const f0 = JSON.parse(fs.readFileSync(path.join(dir, 'foundry.json'), 'utf8'));
    f0.items.push({ type: 'equipment', name: 'Ring of Protection', system: { equipped: true, attunement: 'required', attuned: true } }, { type: 'consumable', name: 'Spell Scroll (Web)', system: { quantity: 2 } });
    const pf2 = SR.read(JSON.stringify(f0)).player, web = act(pf2, /^Web \(Spell Scroll/);
    check(pf2.AC === rf.AC + 1 && web && web.ext.itemSpell && web.ext.itemSpell.conc && web.saveDC === 13 && pf2.ext.resources['Spell Scroll (Web)'].uses === 2,
      'Foundry: Ring of Protection +1 AC (dnd5e keeps it in an effect), a scroll of Web: two uses, DC 13, concentration');
    // the engine: a Web cast from a scroll is held with concentration and ends with it
    const sim = new Tac.Sim({ width: 12, height: 6, seed: 5 });
    const u = Tac.expandTeam([JSON.parse(JSON.stringify(pf2))], 'party', true)[0];
    u.uses.set('res:Spell Scroll (Web)', 2);
    const wa = u.actions.find(a => /^Web \(Spell Scroll/.test(a.name)), wpn = u.actions.find(a => a.type === 'atk' && !a._spell && !(a.ext && a.ext.innateSpell));
    sim.spend(u, wa);
    const held = u.concentrating === wa.id && u.uses.get('res:Spell Scroll (Web)') === 1 && sim.usable(u, wa);
    u.concentrating = null; if (wpn) sim.spend(u, wpn);
    check(held && wpn && !u.concentrating, 'an item spell with concentration: spend takes a use and starts concentration; a weapon attack starts none');
    // the AI's worth of a typed resistance: the share of the foes' damage of that type (open: their attacks; blind: what they were seen dealing)
    const mk = (id, ty) => ({ id, name: id, mode: 'custom', hp: 20, AC: 12, saveBonus: 0, actions: [{ id: id + '1', name: 'Hit', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d6', toHit: 5, target: 'enemy with least HP', ext: { range: 5, damageType: ty } }] });
    const ks = new Tac.Sim({ width: 12, height: 6, seed: 5 }), [kp] = Tac.expandTeam([mk('kp', 'slashing')], 'party', true), [kf] = Tac.expandTeam([mk('kf', 'fire')], 'foes', false), [ko] = Tac.expandTeam([mk('ko', 'bludgeoning')], 'foes', false);
    ks.units = [kp, kf, ko];
    const open3 = [ks.kTypeShare(kp, [kf], ['fire']), ks.kTypeShare(kp, [ko], ['fire']), ks.kTypeShare(kp, [kf, ko], ['fire'])];
    ks.know = { party: 'blind', foes: 'open' };
    const before = ks.kTypeShare(kp, [kf], ['fire']); ks.seeDealt(kf, { a: kf.actions[0] }, 7); const after = ks.kTypeShare(kp, [kf], ['fire']);
    check(open3.join() === '1,0,0.5' && before === Tac.AI_BASE.w.resistUnknown && after === 1, `kTypeShare: open reads the attacks (${open3.join()}), blind the prior (${before}) until fire is seen dealt (${after})`);
  }
  let err = 0;
  const party = Object.values(got);
  for (let i = 0; i < 4; i++) try { Tac.runDay({ players: JSON.parse(JSON.stringify(party)), encounters: [{ monsters: [{ id: 'og', name: 'Ogre', mode: 'custom', hp: 68, AC: 11, saveBonus: 0, count: 2, actions: [{ id: 'og1', name: 'Greatclub', actionSlot: 0, freq: 'at will', condition: 'default', targets: 1, type: 'atk', dpr: '2d8 + 4', toHit: 6, target: 'enemy with least HP', ext: { range: 5 } }] }] }] }, { seed: 11 + i }); } catch (e) { err++; console.log('  ', e.message); }
  check(err === 0, `characters read from sheets fight on the War Table (${err} errors)`);
}

} // part ai
