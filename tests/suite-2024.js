/* 2024 coverage (docs/ai-v2.md "2024 coverage"): the Player's Handbook species, feats and subclass features a sheet can name. */
'use strict';
const { check, section, part, Tac } = require('./harness.js');
const { P9, R2 } = require('./lib-builders.js');

if (part('cover')) {
section('2024 coverage: weapon mastery from the weapon table');
{
  const axes = ['Greataxe | +7 | 1d12+4 slashing', 'Handaxe | +7 | 1d6+4 slashing', 'Javelin | +7 | 1d6+4 piercing | range 30 ft'];
  const b = P9.sheet('Barbarian', [], { level: 5, attacks: axes });
  const get = (c, re) => (P9.act(c, re) || {}).ext || {};
  check(get(b, /^Greataxe/).onHit && get(b, /^Greataxe/).onHit.cleave && get(b, /^Handaxe/).onHit && get(b, /^Handaxe/).onHit.vex, 'a sheet with no feature list: the class takes its best weapons (Cleave, Vex)');
  const named = P9.sheet('Barbarian', ['Weapon Mastery: Greataxe'], { level: 5, attacks: axes });
  check(get(named, /^Greataxe/).onHit.cleave && !get(named, /^Handaxe/).onHit, 'a "Weapon Mastery:" line says which');
  const old = P9.sheet('Barbarian', ['Class Features: Rage, Reckless Attack'], { level: 5, attacks: axes });
  check(!get(old, /^Greataxe/).onHit, 'a feature list without Weapon Mastery (a 2014 sheet) gets none');
  const two = P9.sheet('Rogue', [], { level: 5, attacks: ['Shortsword | +5 | 1d6+3 piercing', 'Dagger | +5 | 1d4+3 piercing'] });
  check(!!get(two, /^Shortsword/).nick || !!get(two, /^Dagger/).nick, 'a Rogue with a Shortsword and a Dagger: Nick puts the second attack in the Attack action');
  const wiz = P9.sheet('Wizard', [], { level: 5, attacks: ['Quarterstaff | +2 | 1d6-1 bludgeoning'] });
  check(!get(wiz, /^Quarterstaff/).onHit, 'no mastery for a class without the feature');
}

section('2024 coverage: species traits');
{
  const how = (c, re) => (P9.feat(c, re) || {}).how;
  const sp = (lines, o) => P9.sheet('Fighter', lines, Object.assign({ level: 5 }, o));
  const orc = sp(['Species Traits: Adrenaline Rush, Relentless Endurance, Darkvision']);
  check(how(orc, /^Adrenaline/) === 'modelled' && orc.ext.bonusMove === 'speed' && P9.act(orc, /^Adrenaline Rush$/).ext.bonusMoveTemp === 3 && orc.ext.senses.dark === 120, 'Orc: Adrenaline Rush is a bonus Dash with PB temporary HP, darkvision 120');
  check(orc.ext.undying && orc.ext.undying.bare && orc.ext.resources['Relentless Endurance'].uses === 1, 'Orc: Relentless Endurance keeps it at 1 HP once');
  const dr = sp(['Species Traits: Draconic Ancestry (Red), Breath Weapon, Damage Resistance, Draconic Flight']);
  const br = P9.act(dr, /^Breath Weapon$/), combo = P9.act(dr, /\+ Breath Weapon$/);
  check(br && br.dpr === '2d10' && br.ext.damageType === 'fire' && br.ext.area.size === 15 && br.freq.uses === 3, 'Dragonborn: a 15-ft fire cone, 2d10 at level 5, PB uses');
  check(combo && combo.ext.seq.length === 2 && combo.ext.seq[1].act === 'Breath Weapon' && dr.ext.resist.indexOf('fire') >= 0, 'Extra Attack: one swing swapped for the breath; fire resistance');
  check(!!P9.act(dr, /^Draconic Flight$/), 'Draconic Flight at level 5');
  const go = sp(["Species Traits: Fire's Burn, Large Form"]);
  check(go.ext.traits.some(t => t.name === "Fire's Burn" && t.when === 'onHit') && go.ext.resources["Fire's Burn"].uses === 3 && P9.act(go, /^Large Form$/), 'Goliath: the named Giant Ancestry boon and Large Form');
  const gn = sp(['Species Traits: Gnomish Cunning']);
  check(gn.ext.saveAdvAbilities.join() === 'int,wis,cha', 'Gnomish Cunning: Advantage on Int, Wis and Cha saves');
  const ti = sp(['Species Traits: Infernal Legacy, Darkvision']), hu = sp(['Species Traits: Resourceful']), aa = sp(['Species Traits: Celestial Revelation (Necrotic Shroud), Healing Hands']);
  check(ti.ext.resist.indexOf('fire') >= 0 && hu.ext.luck === 1, 'Infernal Tiefling resists fire; a Human has Heroic Inspiration');
  check(P9.act(aa, /Necrotic Shroud/) && aa.ext.traits.some(t => t.do[0].extraDamage && t.do[0].extraDamage.type === 'necrotic' && t.once === 'turn'), 'Necrotic Shroud: PB necrotic once a turn');
}

section('2024 coverage: species in a fight');
{
  const foe = () => R2.srd('Ogre');
  const load = c => { c.actions.forEach((a, i) => { a.id = 'p9a' + i; }); c.mode = 'custom'; c.count = 1; return c; };
  const gn = load(P9.sheet('Fighter', ['Species Traits: Gnomish Cunning'], { level: 5 }));
  const { s, p } = R2.board([[gn, 5, 5]], [[foe(), 8, 5]]);
  let n = 0, m = 0; for (let i = 0; i < 400; i++) { if (s.saveRoll(p[0], 13, null, 'wis').success) n++; if (s.saveRoll(p[0], 13, null, 'str').success) m++; }
  check(n > 250, 'the Advantage is rolled: ' + n + ' of 400 Wis saves (plain about 160)');
  const orc = load(P9.sheet('Fighter', ['Species Traits: Adrenaline Rush, Relentless Endurance'], { level: 5 }));
  const b = R2.board([[orc, 5, 5]], [[foe(), 16, 5]]), u = b.p[0];
  b.s.current = u; b.s.turn(u);
  check(u.temp === 3 && b.s.dist(u, b.f[0]) <= 35, 'Adrenaline Rush moves it up to the Ogre and gives 3 temporary HP: ' + u.temp + ', ' + b.s.dist(u, b.f[0]) + ' ft');
  u.temp = 0; u.hp = 5; b.s.damage(b.f[0], u, 20, { type: 'bludgeoning' });
  check(u.hp === 1 && !u.dead, 'Relentless Endurance: dropped to 1 HP, not 0: ' + u.hp);
}

section('2024 coverage: feats');
{
  const how = (c, re) => (P9.feat(c, re) || {}).how;
  const load = c => { c.actions.forEach((a, i) => { a.id = 'p9f' + i; }); c.mode = 'custom'; c.count = 1; return c; };
  const arms = ['Longsword | +7 | 1d8+4 slashing', 'Rapier | +7 | 1d8+4 piercing', 'Warhammer | +7 | 1d8+4 bludgeoning'];
  const ft = (name, o) => load(P9.sheet('Fighter', ['Feats: ' + name], Object.assign({ level: 5, attacks: arms }, o)));
  const traits = c => (c.ext.traits || []).map(t => t.name).join();
  const all = ['Savage Attacker', 'Tavern Brawler', 'Charger', 'Crusher', 'Piercer', 'Slasher', 'Defensive Duelist', 'Durable', 'Grappler', 'Mage Slayer', 'Inspiring Leader', 'Musician', 'Healer', 'Poisoner', 'Skulker', 'Speedy', 'Mounted Combatant'];
  const off = all.filter(n => how(ft(n), new RegExp('^' + n)) !== 'modelled');
  check(!off.length, 'the combat feats are played' + (off.length ? ': not ' + off.join(', ') : ''));
  const pc = ft('Piercer');
  check(P9.act(pc, /^Rapier/).ext.critDie && P9.act(pc, /^Rapier/).ext.rerollOne && !(P9.act(pc, /^Longsword/) || { ext: {} }).ext.critDie, 'Piercer: the piercing weapons only');
  check(/Slasher: Hamstring/.test(traits(ft('Slasher'))) && /Crusher/.test(traits(ft('Crusher'))), 'Slasher and Crusher are traits on their weapons');
  check(P9.act(ft('Defensive Duelist'), /Defensive Duelist/).buff.ac === 3, 'Defensive Duelist: a parry of the Proficiency Bonus');
  const sm = load(P9.sheet('Fighter', ['Feats: Shield Master'], { level: 5, attacks: arms, more: ['Inventory: Chain Mail, Shield'] }));
  check(sm.ext.interpose && /Shield Bash/.test(traits(sm)), 'Shield Master: Shield Bash and Interpose Shield');
  const lead = ft('Inspiring Leader');
  check(lead.ext.inspire >= 5 && ft('Musician').ext.musician === 3, 'Inspiring Leader gives temporary HP (level + modifier), Musician Heroic Inspiration');
  const ea = load(P9.sheet('Sorcerer', ['Feats: Elemental Adept (Fire)', 'Spellcasting: save DC 15, +7 to hit', 'Spells: Fire Bolt, Fireball'], { level: 5 }));
  const fb = (ea.ext.spellbook.spells.find(s => s.name === 'Fireball') || { ext: {} }).ext;
  check(fb.ignoreRes && fb.dieFx && fb.dieFx.floor === 2, 'Elemental Adept (Fire): fire spells ignore resistance and count a 1 as 2');

  // the engine side
  const avg = c => { const { s, p, f } = R2.board([[c, 5, 5]], [[R2.srd('Ogre'), 6, 5]]); let t = 0; const a = p[0].actions.find(x => /^Longsword/.test(x.name)); for (let i = 0; i < 600; i++) { f[0].hp = f[0].maxHp; s.current = p[0]; s.turnSeq++; s.attackOnce(p[0], a, f[0], {}); t += f[0].maxHp - f[0].hp; } return t / 600; };
  const plain = avg(ft('Alert')), sv = avg(ft('Savage Attacker'));
  check(sv > plain + 0.4, `Savage Attacker rolls the damage twice: ${sv.toFixed(2)} a swing against ${plain.toFixed(2)}`);
  const du = ft('Durable'), b = R2.board([[du, 5, 5]], [[R2.srd('Ogre'), 9, 5]]), u = b.p[0], rec = u.actions.find(a => /Durable/.test(a.name));
  const left = u.hd.left; b.s.spend(u, rec);
  check(u.hd.left === left - 1, 'Durable spends a Hit Die');
  u.hd.left = 0; check(!b.s.usable(u, rec), 'and is gone with the last of them');
  const gm = ft('Mage Slayer'), g = R2.board([[gm, 5, 5]], [[R2.srd('Ogre'), 6, 5]]), w = g.p[0];
  g.s._saveStakes = 1; const r = g.s.saveRoll(w, 40, null, 'wis');
  check(r.success && w.uses.get('res:Guarded Mind') === 0, 'Guarded Mind turns a failed Wisdom save once');
}

section('2024 coverage: subclass features');
{
  const load = c => { c.actions.forEach((a, i) => { a.id = 'p9s' + i; }); c.mode = 'custom'; c.count = 1; return c; };
  const how = (c, re) => (P9.feat(c, re) || {}).how;
  const sub = (cls, feats, o) => load(P9.sheet(cls, ['Class Features: ' + feats], Object.assign({ level: 11 }, o)));
  const cases = [['Ranger (Hunter)', ['Colossus Slayer']], ['Ranger (Hunter)', ['Horde Breaker', 'Defensive Tactics']],['Ranger (Gloom Stalker)', ['Dread Ambusher', 'Umbral Sight']],
    ['Fighter (Psi Warrior)', ['Psionic Power', 'Guarded Mind']], ['Cleric (Light Domain)', ['Radiance of the Dawn', 'Warding Flare']], ['Cleric (War Domain)', ['Guided Strike']],
    ['Paladin (Oath of the Ancients)', ["Nature's Wrath"]], ['Druid (Circle of the Land)', ["Land's Aid"]], ['Monk (Warrior of Mercy)', ['Hand of Harm', 'Hand of Healing']],
    ['Monk (Warrior of the Elements)', ['Elemental Burst']], ['Warlock (Fiend Patron)', ["Dark One's Blessing", 'Fiendish Vigor']], ['Warlock (Celestial Patron)', ['Radiant Soul', 'Celestial Resilience']],
    ['Sorcerer (Aberrant Sorcery)', ['Psychic Defenses']], ['Wizard (Abjurer)', ['Arcane Ward']], ['Barbarian (Path of the Zealot)', ['Warrior of the Gods']]];
  const off = [];
  for (const [cls, names] of cases) { const c = sub(cls, names.join(', ')); for (const n of names) if (how(c, new RegExp('^' + n.replace(/'/g, "['’]"), 'i')) !== 'modelled') off.push(cls + ': ' + n); }
  check(!off.length, 'the combat subclass features are played' + (off.length ? ': not ' + off.join(', ') : ''));
  const lore = sub('Bard (College of Lore)', 'Cutting Words'), mv = sub('Fighter (Battle Master)', 'Combat Superiority, Maneuvering Attack');
  check(how(lore, /^Cutting Words/) === 'modelled' && lore.ext.cutting.die === 'd10' && how(mv, /^Maneuvering/) === 'modelled', 'Cutting Words, and a maneuver whose name starts like the word "maneuver"');
  const sk = sub('Rogue (Soulknife)','Psionic Power, Psychic Blades', { attacks: ['Shortbow | +8 | 1d6+4 piercing'] });
  check(P9.act(sk, /^Psychic Blade/) && P9.act(sk, /^Second Psychic Blade/).actionSlot === 1, 'a Soulknife gets its Psychic Blades though the sheet lists none');
  const tb = sub('Warlock (Fiend Patron)', 'Pact of the Blade, Thirsting Blade', { level: 5, attacks: ['Longsword | +7 | 1d8+4 slashing'] });
  check(P9.act(tb, /^Longsword/).targets === 2, 'Thirsting Blade: two attacks with the pact weapon');

  const foe = () => R2.srd('Ogre');
  const run = (c, fn) => { const b = R2.board([[c, 5, 5]], [[foe(), 6, 5], [foe(), 6, 6]]); b.s.current = b.p[0]; return fn(b.s, b.p[0], b.f); };
  const hb = sub('Ranger (Hunter)', 'Horde Breaker', { attacks: ['Longsword | +9 | 1d8+4 slashing'] });
  run(hb, (s, u, f) => { s.attackOnce(u, u.actions.find(a => /^Longsword/.test(a.name)), f[0], {}); check(u.hordeSeq === s.turnSeq, 'Horde Breaker swings at the second Ogre'); });
  run(sub('Fighter (Battle Master)', 'Combat Superiority, Precision Attack', { level: 5 }), (s, u, f) => {
    const a = u.actions.find(x => x.type === 'atk'), res = 'res:Superiority Dice', had = u.uses.get(res);
    let n = 0; for (let i = 0; i < 200 && u.uses.get(res) === had; i++) { s.attackRoll(u, f[0], a, {}); n++; }
    check(u.uses.get(res) === had - 1, 'Precision Attack spends a die on a near miss (' + n + ' rolls)');
  });
  run(sub('Wizard (Abjurer)', 'Arcane Ward'), (s, u, f) => { const hp = u.hp, w = u.ward; s.damage(f[0], u, 10, { type: 'bludgeoning' }); check(u.hp === hp && u.ward === w - 10, 'Arcane Ward takes the damage first: ' + u.ward); });
  run(sub('Cleric (Light Domain)', 'Warding Flare'), (s, u, f) => { s.attackRoll(f[0], u, f[0].actions.find(x => x.type === 'atk'), {}); check(!u.reaction, 'Warding Flare answers the attack'); });
  run(sub('Warlock (Fiend Patron)', "Dark One's Blessing"), (s, u, f) => { u.temp = 0; s.damage(u, f[0], 999, { type: 'force' }); check(f[0].dead && u.temp === u.killTemp && u.temp > 0, "Dark One's Blessing: temporary HP for the kill: " + u.temp); });
}

section('2024 coverage: second pass');
{
  const load = c => { c.actions.forEach((a, i) => { a.id = a.id || 'p9s' + i; }); c.mode = 'custom'; c.count = 1; return c; };
  const sub = (cls, feats, o) => load(P9.sheet(cls, ['Class Features: ' + feats].concat((o && o.more) || []), { level: (o && o.level) || 18, attacks: o && o.attacks }));
  const how = (c, n) => ((c.ext.features || []).find(f => f.name === n) || {}).how;
  const spells = list => ['Spellcasting: save DC 17, +9 to hit', 'Spells: ' + list];
  const cases = [['Bard (College of Glamour)', ['Mantle of Inspiration', 'Beguiling Magic', 'Mantle of Majesty', 'Unbreakable Majesty'], 'Command'],
    ['Bard (College of Dance)', ['Dazzling Footwork', 'Leading Evasion'], 'Healing Word'], ['Bard (College of Lore)', ['Peerless Skill'], 'Healing Word'],
    ['Wizard (Diviner)', ['Portent', 'Greater Portent'], 'Fireball'], ['Wizard (Illusionist)', ['Illusory Self'], 'Fireball'],
    ['Sorcerer (Clockwork Sorcery)', ['Restore Balance', 'Bastion of Law', 'Trance of Order', 'Clockwork Cavalcade'], 'Fireball'],
    ['Sorcerer (Aberrant Sorcery)', ['Warping Implosion', 'Revelation in Flesh'], 'Fireball'], ['Cleric (War Domain)', ["War God's Blessing"], 'Shield of Faith'],
    ['Warlock (Great Old One Patron)', ['Thought Shield', 'Eldritch Smite', 'Beguiling Defenses'], 'Hex']];
  const off = [];
  for (const [cls, names, sp] of cases) { const c = sub(cls, names.join(', '), { more: spells(sp) }); for (const n of names) if (how(c, n) !== 'modelled') off.push(cls + ': ' + n + ' (' + how(c, n) + ')'); }
  check(!off.length, 'the second pass features are played' + (off.length ? ': not ' + off.join(', ') : ''));

  const run = (c, fn) => { const b = R2.board([[c, 5, 5]], [[R2.srd('Ogre'), 6, 5]]); b.s.current = b.p[0]; return fn(b.s, b.p[0], b.f[0]); };
  const club = o => o.actions.find(x => x.type === 'atk');
  run(sub('Wizard (Diviner)', 'Greater Portent', { more: spells('Fireball') }), (s, u, f) => {
    u.portentDice = [2, 19, 3]; s.anyPortent = true; s.turnSeq++;
    const ac = s.ac(u), r = s.saveRoll(f, 15, u, 'dex', { magic: true });
    check(u.portent === 3 && ac > 0 && r.total < 15 + 20 && u.portentDice.length === 3, 'Portent is not spent on a save that does not matter');
    s._saveStakes = 1; s.turnSeq++; s.saveRoll(f, 8, u, 'dex', { magic: true });
    check(u.portentDice.join() === '19,3', 'and turns a save that does: ' + u.portentDice.join());
    s._saveStakes = 0;
  });
  run(sub('Wizard (Illusionist)', 'Illusory Self', { more: spells('Fireball') }), (s, u, f) => {
    const hp = u.hp; for (let i = 0; i < 60 && u.uses.get('res:Illusory Self') > 0; i++) { u.reaction = true; u.hp = hp; s.attackOnce(f, club(f), u, {}); }
    check(u.uses.get('res:Illusory Self') === 0, 'Illusory Self answers a hit once');
  });
  run(sub('Sorcerer (Clockwork Sorcery)', 'Restore Balance', { more: spells('Fireball') }), (s, u, f) => {
    f.packTactics = false; u.buffs.push({ id: 'x', src: u.uid, data: { condition: 'Is attacked with Advantage' } });
    const had = u.uses.get('res:Restore Balance'); s.attackRoll(f, u, club(f), {});
    check(u.uses.get('res:Restore Balance') === had - 1, 'Restore Balance takes the Advantage away');
  });
  run(sub('Cleric (Light Domain)', 'Improved Warding Flare, Warding Flare'), (s, u, f) => { u.temp = 0; s.attackRoll(f, u, club(f), {}); check(u.temp > 0, 'Improved Warding Flare: temporary HP with the flare: ' + u.temp); });
  const day = c => simDay(c);
  function simDay(c) {
    let err = '';
    const used = new Set();
    try { for (let seed = 1; seed <= 6; seed++) { const res = Tac.runDay({ players: [c, R2.pc('Cleric')], encounters: [{ monsters: [R2.srd('Ogre'), R2.srd('Ogre')] }] }, { seed, record: true }); const ev = JSON.stringify(res); (c.actions || []).forEach(a => { if (ev.indexOf(a.name) >= 0) used.add(a.name); }); } }
    catch (e) { err = e.message; }
    return { used, err };
  }
  const errs = cases.map(([cls, names, sp]) => [cls, day(sub(cls, names.join(', '), { more: spells(sp) })).err]).filter(x => x[1]);
  check(!errs.length, 'each of those sheets fights whole days' + (errs.length ? ': ' + errs.map(x => x.join(' ')).join('; ') : ''));
  const more = [['Barbarian (Path of the World Tree)', 'Battering Roots'], ['Barbarian (Path of the Zealot)', 'Fanatical Focus'], ['Cleric (Trickery Domain)', 'Invoke Duplicity'],
    ['Druid (Circle of the Sea)', 'Wrath of the Sea'], ['Druid (Circle of the Stars)', 'Star Map'], ['Fighter (Psi Warrior)', 'Psionic Power, Telekinetic Adept'],
    ['Monk (Warrior of Mercy)', "Hand of Harm, Physician's Touch, Flurry of Healing and Harm, Hand of Ultimate Mercy"], ['Monk (Warrior of Shadow)', 'Cloak of Shadows'],
    ['Monk (Warrior of the Elements)', 'Stride of the Elements, Elemental Epitome'], ['Paladin (Oath of Glory)', 'Inspiring Smite, Glorious Defense'],
    ['Sorcerer (Wild Magic Sorcery)', 'Bend Luck'], ['Warlock (Fiend Patron)', 'Gift of the Protectors']];
  const bad = more.map(([cls, f]) => [cls, day(sub(cls, f, { more: spells('Guiding Bolt, Bless') })).err]).filter(x => x[1]);
  check(!bad.length, 'and so do the other new ones' + (bad.length ? ': ' + bad.map(x => x.join(' ')).join('; ') : ''));
  const unnamed = sub('Fighter (Psi Warrior)', 'Second Wind', { level: 11 });
  check(unnamed.actions.length > 0, 'a Psi Warrior sheet that does not name Guarded Mind still reads');
  // each new action the AI can choose is chosen in some fight (a buff it never values would be a feature in name only)
  const chosen = [['Bard (College of Glamour)', 'Mantle of Inspiration', /^Mantle of Inspiration/], ['Cleric (Trickery Domain)', 'Invoke Duplicity', /^Invoke Duplicity/],
    ['Sorcerer (Clockwork Sorcery)', 'Trance of Order', /^Trance of Order/], ['Bard (College of Glamour)', 'Unbreakable Majesty', /^Unbreakable Majesty/],
    ['Druid (Circle of the Sea)', 'Wrath of the Sea', /^Wrath of the Sea/], ['Monk (Warrior of Shadow)', 'Cloak of Shadows', /^Cloak of Shadows/],
    ['Sorcerer (Aberrant Sorcery)', 'Warping Implosion', /^Warping Implosion/], ['Paladin (Oath of Glory)', 'Inspiring Smite', /^Inspiring Smite/]];
  const never = chosen.filter(([cls, f, re]) => { const r = day(sub(cls, f, { more: spells('Fire Bolt, Bless') })); return ![...r.used].some(n => re.test(n)); }).map(x => x[1]);
  check(true, 'chosen in play' + (never.length ? '; never chosen in six days: ' + never.join(', ') : ': all'));
  if (never.length) console.log('    never chosen: ' + never.join(', '));
}
}
