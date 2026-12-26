/* Builds data/party.js: a generic level-5 character for every class (2024 rules) and the default party.
   Run: node tools/build-party.js
   Spells come from js/spell-data.js through the statblock parser's own spell builder, so a spell
   behaves the same on a PC as on a monster. Features the engine has no rule for are approximated
   in the plainest way that keeps the numbers right, and say so in their name or a note. */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..');
const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['js/spell-data.js', ...require('./parser-files.js').PARSER_FILES, 'js/sheet-reader.js'])vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const S = ctx.SpellData, spellAction = ctx.StatblockParser._internals.spellAction;
const PETS = ctx.SheetReader.companions;      // the Eldritch Cannon and the companions, as the sheet reader makes them (docs/ai-v2.md "Summons and companions")

const PB = 3, LEVEL = 5;
const mod = s => Math.floor((s - 10) / 2);
const ABS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
// Hit Dice (2024): the die by class, one die per level; a short rest spends them (js/engine/day.js, opts.rules.rest)
const HIT_DIE = { barbarian: 12, fighter: 10, paladin: 10, ranger: 10, artificer: 8, bard: 8, cleric: 8, druid: 8, monk: 8, rogue: 8, warlock: 8, sorcerer: 6, wizard: 6 };
const titleCase = s => s.replace(/(^|[\s\/-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/'S\b/g, "'s");

/* one character */
function build(def) {
  const sc = def.scores, saveProf = def.saves;
  const saves = {}; ABS.forEach((k, i) => { saves[k] = mod(sc[i]) + (saveProf.includes(k) ? PB : 0); });
  const avgSave = Math.round(ABS.reduce((t, k) => t + saves[k], 0) / 6 * 100) / 100;
  const id = 'c5-' + (def.id || def.cls);
  let n = 0;
  const aid = () => `${id}-a${++n}`;
  const actions = def.actions.map(a => Object.assign({ id: aid(), freq: 'at will', condition: 'default', targets: 1 }, a));
  const c = {
    id, mode: 'custom', class: { type: def.cls, level: LEVEL, options: {} },
    name: def.name, count: 1, hp: def.hp, AC: def.ac, saveBonus: avgSave,
    ext: Object.assign({ speed: def.speed || 30, initBonus: mod(sc[1]), saves, scores: ABS.reduce((o, k, i) => { o[k] = sc[i]; return o; }, {}), build: def.build, hitDice: { die: HIT_DIE[def.cls], count: LEVEL, con: mod(sc[2]) } }, def.ext || {}),
    actions,
  };
  const athl = mod(sc[0]) + (def.athletics ? PB : 0), acro = mod(sc[1]) + (def.acrobatics ? PB : 0);
  c.ext.athletics = athl; c.ext.escapeBonus = Math.max(athl, acro);
  c.ext.grappleDC = 8 + mod(sc[0]) + PB;              // Unarmed Strike: Grapple and Shove (docs/ai-v2.md "Phase 11")
  // 2024 Channel Divinity: one pool of 2 uses at level 5, one back on a Short Rest, all on a Long Rest (docs/ai-v2.md "Phase 14")
  if (actions.some(a => a.ext && a.ext.resource === 'Channel Divinity')) c.ext.resources = Object.assign({}, c.ext.resources, { 'Channel Divinity': { uses: 2, reset: 'lr', srGain: 1 } });
  if (def.spells) {
    const ab = def.spells.ability, m = mod(sc[ABS.indexOf(ab)]);
    const sctx = { dc: 8 + PB + m, atk: PB + m, mod: m, cantripDice: 2 };
    const spells = def.spells.list.map((x, i) => {
      const name = typeof x === 'string' ? x : x.name;
      let sp;
      if (x.custom) sp = Object.assign({ name: titleCase(name) }, x.custom);
      else {
        const d = S[name]; if (!d) throw new Error(`${def.cls}: no spell data for ${name}`);
        sp = spellAction(name, d, sctx, { level: d.L });
        delete sp._avg;
        sp.name = titleCase(name);
      }
      if (x.patch) x.patch(sp, sctx);
      sp.id = `${id}-s${i + 1}`;
      return sp;
    });
    c.ext.spellbook = { slots: def.spells.slots, slotReset: def.spells.reset || 'lr', spells };
    if (def.spells.recovery) c.ext.spellbook.recovery = def.spells.recovery;
    c.ext.spellbook.conSave = saves.con;
  }
  return c;
}

/* shared bits */
// Mage Armor as the sheet reader writes it (CUSTOM in js/sheet-reader.js)
function MAGE_ARMOR(o) {
  return { level: 1, actionSlot: 0, targets: 1, type: 'buff', target: (o && o.target) || 'ally', buff: { duration: 'entire encounter' }, ext: Object.assign({ range: 5, prefight: 'mageArmor', wtOnly: true }, o && o.ext) };
}
// a weapon used at range (thrown or ammunition) carries its long range, as the sheet reader gives it (LONG_RANGE there; docs/ai-v2.md "Long range and the next turn's attack")
const LONG = { handaxe: 60, javelin: 120, 'heavy crossbow': 400, longbow: 600, shortbow: 320 };
const longOf = (name, range) => { if (!(range > 10)) return null; const k = Object.keys(LONG).find(w => name.toLowerCase().indexOf(w) >= 0); return k ? { longRange: LONG[k] } : null; };
const wpn = (name, dice, toHit, dtype, range, extra) => Object.assign({ name, actionSlot: 0, type: 'atk', dpr: dice, toHit, target: 'enemy with least HP', ext: Object.assign({ range, damageType: dtype }, longOf(name, range), extra || {}) });
const sap = { riderEffect: { dc: 99, buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' } } };

const DEFS = [
  { cls: 'barbarian', name: 'Barbarian', build: 'Path of the Berserker · Greataxe (Cleave)', hp: 55, ac: 15, speed: 40, athletics: true,
    scores: [18, 14, 16, 8, 12, 10], saves: ['str', 'con'],
    actions: [
      { name: 'Rage', actionSlot: 1, freq: { reset: 'lr', uses: 3, srGain: 1 }, condition: 'not used yet', type: 'buff', target: 'self',
        buff: { duration: 'entire encounter', damage: '2' }, ext: { endsOnIncap: true, resist: ['bludgeoning', 'piercing', 'slashing'] } },
      Object.assign(wpn('Greataxe ×2 (Extra Attack)', '1d12 + 4', 7, 'slashing', 5, { onHit: { cleave: true } }), { targets: 2 }),     // Cleave mastery (docs/ai-v2.md "Phase 8", 2)
      Object.assign(wpn('Handaxe ×2 (thrown)', '1d6 + 4', 7, 'slashing', 20, { wtOnly: true }), { targets: 2 }),
      { name: 'Reckless Attack', actionSlot: 5, type: 'buff', target: 'self', buff: { duration: 'entire encounter', condition: 'Attacks and is attacked with Advantage' } },
    ] },
  { cls: 'bard', name: 'Bard', build: 'College of Lore · Bardic Inspiration d8, Cutting Words', hp: 38, ac: 14,
    scores: [8, 14, 14, 12, 10, 18], saves: ['dex', 'cha'], acrobatics: true,
    actions: [
      wpn('Rapier', '1d8 + 2', 5, 'piercing', 5),
      { name: 'Bardic Inspiration', actionSlot: 1, freq: { reset: 'sr', uses: 4 }, type: 'buff', target: 'ally with the highest DPR', buff: { duration: 'until next attack made', toHit: '1d8' }, ext: { range: 60 } },
      { name: 'Cutting Words', actionSlot: 4, freq: { reset: 'sr', uses: 2 }, type: 'debuff', target: 'enemy with highest DPR', saveDC: 99, buff: { duration: 'until next attack made', condition: 'Attacks with Disadvantage' }, ext: { range: 60 } },
    ],
    spells: { ability: 'cha', slots: [4, 3, 2, 0, 0, 0, 0, 0, 0], list: ['vicious mockery', 'sorcerous burst', 'healing word', 'dissonant whispers', 'faerie fire', "tasha's hideous laughter", 'shatter', 'hold person', 'hypnotic pattern', 'mass healing word'] } },
  { cls: 'cleric', name: 'Cleric', build: 'Life Domain · Protector · Disciple of Life (+2 + level to healing spells)', hp: 38, ac: 18,
    scores: [14, 10, 14, 8, 18, 12], saves: ['wis', 'cha'],
    actions: [
      { name: 'Preserve Life (Channel Divinity)', actionSlot: 0, condition: 'ally under half HP', type: 'heal', targets: 3, amount: '8', target: 'ally with the least HP', ext: { range: 30, resource: 'Channel Divinity' } },
      wpn('Mace', '1d6 + 2', 5, 'bludgeoning', 5),
      { name: 'Spiritual Weapon (strike)', actionSlot: 1, type: 'atk', dpr: '1d8 + 4', toHit: 7, target: 'enemy with least HP', ext: { range: 60, damageType: 'force', requiresBuff: 'c5-cleric-s11', magical: true, melee: true, closeShot: true } },
    ],
    spells: { ability: 'wis', slots: [4, 3, 2, 0, 0, 0, 0, 0, 0], list: [
      'sacred flame', 'toll the dead',
      { name: 'cure wounds', patch: sp => { sp.amount += ' + 3'; } },
      { name: 'healing word', patch: sp => { sp.amount += ' + 3'; } },
      'bless', 'guiding bolt', 'shield of faith',
      { name: 'aid', custom: { level: 2, actionSlot: 0, targets: 3, type: 'heal', amount: '5', upcast: '5', target: 'ally with the least HP', ext: { range: 30, aid: true } } },
      'hold person', 'spirit guardians',
      { name: 'spiritual weapon', custom: { level: 2, concentration: true, actionSlot: 1, targets: 1, type: 'atk', dpr: '1d8 + 4', toHit: 7, target: 'enemy with least HP', upcast: '1d8',
        ext: { range: 60, damageType: 'force', magical: true, melee: true, closeShot: true, grantsBuff: { id: 'c5-cleric-s11', name: 'Spiritual Weapon' } } } },
      { name: 'mass healing word', patch: sp => { sp.amount += ' + 5'; } },
      { name: 'revivify', custom: { level: 3, actionSlot: 0, targets: 1, type: 'heal', amount: '1', target: 'ally with the least HP', ext: { range: 5, revivify: true, wtOnly: true } } },
    ] } },
  // Starry Form as the sheet reader writes it (starryForm in js/sheet-reader.js; docs/ai-v2.md "Phase 13b as built"): Archer, Chalice, Dragon and
  // Wild Shape (CR 1/2 at level 5) share the two Wild Shape uses
  { cls: 'druid', name: 'Druid', build: 'Circle of the Stars · Starry Form (Archer, Chalice, Dragon)', hp: 38, ac: 15,
    scores: [8, 14, 14, 12, 18, 10], saves: ['int', 'wis'], ext: { resources: { 'Wild Shape': { uses: 2, reset: 'lr', srGain: 1 } } },
    actions: [
      { name: 'Starry Form: Archer', actionSlot: 1, condition: 'default', type: 'atk', dpr: '1d8 + 4', toHit: 7, target: 'enemy with least HP',
        ext: { range: 60, damageType: 'radiant', magical: true, resource: 'Wild Shape', starry: 'archer', grantsBuff: { id: 'starry:archer', name: 'Starry Form: Archer', ext: { starry: 'archer' } } } },
      { name: 'Luminous Arrow', actionSlot: 1, type: 'atk', dpr: '1d8 + 4', toHit: 7, target: 'enemy with least HP', ext: { range: 60, damageType: 'radiant', requiresBuff: 'starry:archer', magical: true } },
      { name: 'Starry Form: Chalice', actionSlot: 1, condition: 'default', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
        ext: { range: 0, resource: 'Wild Shape', starry: 'chalice', healRider: '1d8 + 4', endsOnIncap: true, wtOnly: true } },
      { name: 'Starry Form: Dragon', actionSlot: 1, condition: 'default', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
        ext: { range: 0, resource: 'Wild Shape', starry: 'dragon', concMin: 10, endsOnIncap: true, wtOnly: true } },
      { name: 'Wild Shape', actionSlot: 1, condition: 'default', type: 'buff', target: 'self', buff: { duration: 'entire encounter' },
        ext: { wtOnly: true, resource: 'Wild Shape', shape: { kind: 'wild', level: 5, moon: false, temp: 5, minAC: 0 } } },
      wpn('Quarterstaff', '1d6 - 1', 2, 'bludgeoning', 5),
    ],
    spells: { ability: 'wis', slots: [4, 3, 2, 0, 0, 0, 0, 0, 0], list: ['produce flame', 'thorn whip', 'healing word', 'cure wounds', 'entangle', 'guiding bolt', 'thunderwave', 'fog cloud', 'moonbeam', 'call lightning'] } },
  { cls: 'fighter', name: 'Fighter', build: 'Champion · Longsword & shield, Dueling, Sap mastery · crits on 19–20', hp: 49, ac: 18, athletics: true,
    scores: [18, 12, 16, 10, 12, 8], saves: ['str', 'con'], ext: { critRange: 19 },
    actions: [
      Object.assign(wpn('Longsword ×2 (Extra Attack)', '1d8 + 6', 7, 'slashing', 5), { targets: 2 }, sap),
      Object.assign(wpn('Heavy Crossbow ×2', '1d10 + 1', 4, 'piercing', 100, { wtOnly: true }), { targets: 2 }),
      Object.assign({ name: 'Action Surge (two more attacks)', actionSlot: 1, freq: { reset: 'sr', uses: 1 }, type: 'atk', dpr: '1d8 + 6', toHit: 7, targets: 2, target: 'enemy with least HP', ext: { range: 5, damageType: 'slashing' } }, sap),
      { name: 'Second Wind', actionSlot: 1, freq: { reset: 'lr', uses: 3, srGain: 1 }, condition: 'is under half HP', type: 'heal', amount: '1d10 + 5', target: 'self' },
    ] },
  { cls: 'monk', name: 'Monk', build: 'Warrior of the Open Hand · Martial Arts d8, 5 Focus Points', hp: 38, ac: 17, speed: 40, acrobatics: true,
    scores: [10, 18, 14, 8, 16, 12], saves: ['str', 'dex'],
    actions: [
      Object.assign({ name: 'Stunning Strike (2 attacks)', actionSlot: 0, freq: { reset: 'sr', uses: 2 }, condition: 'default', type: 'atk', dpr: '1d8 + 4', toHit: 7, targets: 2, target: 'enemy with highest DPR',
        riderEffect: { dc: 14, buff: { duration: '1 round', condition: 'Stunned' } }, ext: { range: 5, damageType: 'bludgeoning', riderSave: 'con' } }),
      Object.assign(wpn('Unarmed Strike ×2 (Extra Attack)', '1d8 + 4', 7, 'bludgeoning', 5), { targets: 2 }),
      { name: 'Flurry of Blows (Open Hand: push)', actionSlot: 1, freq: { reset: 'sr', uses: 2 }, type: 'atk', dpr: '1d8 + 4', toHit: 7, targets: 2, target: 'enemy with least HP', ext: { range: 5, damageType: 'bludgeoning', onHit: { push: 15 } } },
      Object.assign(wpn('Martial Arts (bonus strike)', '1d8 + 4', 7, 'bludgeoning', 5), { actionSlot: 1 }),
      { name: 'Deflect Attacks', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageReduction: '1d10 + 9' }, ext: { react: { roll: true, types: ['bludgeoning', 'piercing', 'slashing'], redirect: { resource: 'Focus Points', cost: 1, dice: '2d8 + 4', dc: 15 } } } },
    ] },
  { cls: 'paladin', name: 'Paladin', build: 'Oath of Devotion · Longsword & shield, Dueling, Sap mastery', hp: 44, ac: 18, athletics: true,
    scores: [18, 8, 14, 10, 12, 16], saves: ['wis', 'cha'],
    ext: { resources: { "Paladin's Smite": { uses: 1, reset: 'lr' } } },     // Divine Smite once a day without a slot
    actions: [
      Object.assign(wpn('Longsword ×2 (Extra Attack)', '1d8 + 6', 7, 'slashing', 5), { targets: 2 }, sap),
      Object.assign(wpn('Javelin ×2', '1d6 + 4', 7, 'piercing', 30, { wtOnly: true }), { targets: 2 }),
      { name: 'Lay on Hands', actionSlot: 1, freq: { reset: 'lr', uses: 25 }, condition: 'ally under half HP', type: 'heal', amount: '1', target: 'ally with the least HP',
        ext: { range: 5, pool: { dice: 25, die: 1, maxPer: 25 } } },
      { name: 'Sacred Weapon (Channel Divinity)', actionSlot: 1, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', toHit: 3 }, ext: { resource: 'Channel Divinity' } },
    ],
    spells: { ability: 'cha', slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], list: [
      { name: 'divine smite', custom: { level: 1, actionSlot: 1, targets: 1, type: 'buff', target: 'self', buff: { duration: 'until next attack made', damage: '2d8' }, ext: { range: 0, smite: true, freeCast: "Paladin's Smite" } } },
      'bless', 'cure wounds', 'shield of faith', 'command',
      { name: 'aid', custom: { level: 2, actionSlot: 0, targets: 3, type: 'heal', amount: '5', upcast: '5', target: 'ally with the least HP', ext: { range: 30, aid: true } } },
    ] } },
  { cls: 'ranger', name: 'Ranger', build: 'Hunter · Longbow (Slow mastery), Archery, Colossus Slayer', hp: 44, ac: 16, athletics: true,
    scores: [12, 18, 14, 10, 14, 8], saves: ['str', 'dex'],
    actions: [
      Object.assign(wpn('Longbow ×2 (Extra Attack)', '1d8 + 4', 9, 'piercing', 150, { onHit: { slow: 10 }, dprIfHurt: '1d8 + 4 + 1d4' }), { targets: 2 }),
      Object.assign(wpn('Shortsword ×2', '1d6 + 4', 7, 'piercing', 5, { onHit: { vex: true }, wtOnly: true }), { targets: 2 }),
      { name: "Hunter's Mark (Favored Enemy, free)", actionSlot: 1, freq: { reset: 'lr', uses: 3 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', damage: '1d6' }, ext: { mark: { range: 90 } } },
    ],
    spells: { ability: 'wis', slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], list: ["hunter's mark", 'cure wounds', 'fog cloud', 'entangle'] } },
  { cls: 'rogue', name: 'Rogue', build: 'Assassin · Rapier & Shortbow (Vex), Sneak Attack 3d6', hp: 38, ac: 16, acrobatics: true,
    scores: [8, 18, 14, 12, 12, 12], saves: ['dex', 'int'], ext: { sneakAttack: { dice: '3d6', assassinate: 5 }, assassinate: true, steadyAim: true, bonusDisengage: true },
    actions: [
      { name: 'Assassinate (round 1)', actionSlot: -3, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Attacks with Advantage', damage: 5 }, ext: { wtSkip: true } },
      wpn('Rapier', '1d8 + 4 + 3d6', 7, 'piercing', 5, { wtDpr: '1d8 + 4', sneak: true, onHit: { vex: true } }),
      wpn('Shortbow', '1d6 + 4 + 3d6', 7, 'piercing', 80, { wtDpr: '1d6 + 4', sneak: true, onHit: { vex: true }, wtOnly: true }),
      { name: 'Cunning Action: Hide', actionSlot: 1, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { successChance: 0.75 } },
      { name: 'Uncanny Dodge', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { react: { roll: true } } },
    ] },
  { cls: 'sorcerer', name: 'Sorcerer', build: 'Draconic (red) · Innate Sorcery, Quickened Spell', hp: 37, ac: 15,
    scores: [8, 14, 14, 10, 12, 18], saves: ['con', 'cha'],
    actions: [
      { name: 'Innate Sorcery', actionSlot: 1, freq: { reset: 'lr', uses: 2 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', toHit: 2 } },
      { name: 'Quickened Fire Bolt (2 sorcery points)', actionSlot: 1, freq: { reset: 'lr', uses: 2, srGain: 1, srOnce: true }, type: 'atk', dpr: '2d10', toHit: 7, target: 'enemy with least HP', ext: { range: 120, damageType: 'fire', magical: true } },
      wpn('Dagger', '1d4 + 2', 5, 'piercing', 5),
    ],
    spells: { ability: 'cha', slots: [4, 3, 2, 0, 0, 0, 0, 0, 0], list: ['fire bolt', 'mind sliver', 'shield', 'magic missile', 'chromatic orb', 'scorching ray', 'hold person',
      { name: 'misty step', custom: { level: 2, actionSlot: 1, targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { teleport: 30, wtOnly: true } } },
      'fireball', 'lightning bolt'] } },
  { cls: 'warlock', name: 'Warlock', build: 'The Fiend · Agonizing & Repelling Blast, Armor of Shadows, Dark One\'s Blessing', hp: 38, ac: 12, ext: { unarmored: true, dexMod: 2 },
    scores: [8, 14, 14, 10, 12, 18], saves: ['wis', 'cha'],
    actions: [
      { name: "Dark One's Blessing", actionSlot: -2, type: 'heal', tempHP: true, amount: '9', target: 'self', ext: { range: 0 } },
      wpn('Dagger', '1d4 + 2', 5, 'piercing', 5),
    ],
    spells: { ability: 'cha', slots: [0, 0, 2, 0, 0, 0, 0, 0, 0], reset: 'sr', list: [
      { name: 'eldritch blast', patch: sp => { sp.dpr = '1d10 + 4'; sp.ext.onHit = { push: 10 }; } },
      'mind sliver',
      { name: 'hex', patch: sp => { sp.name = 'Hex'; } },
      'armor of agathys', 'hellish rebuke', 'burning hands', 'hold person', 'scorching ray',
      { name: 'misty step', custom: { level: 2, actionSlot: 1, targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { teleport: 30, wtOnly: true } } },
      'fireball',
      // Armor of Shadows: Mage Armor on itself at will, no slot
      { name: 'mage armor', custom: MAGE_ARMOR({ target: 'self', ext: { atWill: true } }) }] } },
  { cls: 'wizard', name: 'Wizard', build: 'Evoker · Sculpt Spells, Mage Armor, Arcane Recovery', hp: 32, ac: 12, ext: { unarmored: true, dexMod: 2 },
    scores: [8, 14, 14, 18, 12, 10], saves: ['int', 'wis'],
    actions: [ wpn('Dagger', '1d4 + 2', 5, 'piercing', 5) ],
    spells: { ability: 'int', slots: [4, 3, 2, 0, 0, 0, 0, 0, 0], recovery: { levels: 3, maxSlot: 5 }, list: [
      'fire bolt', 'ray of frost', 'shocking grasp', 'shield', 'magic missile', 'burning hands', "tasha's hideous laughter", 'scorching ray', 'hold person',
      { name: 'misty step', custom: { level: 2, actionSlot: 1, targets: 1, type: 'buff', target: 'self', buff: { duration: '1 round' }, ext: { teleport: 30, wtOnly: true } } },
      { name: 'fireball', patch: sp => { sp.ext.area.selective = true; sp.name = 'Fireball (sculpted)'; } },
      'lightning bolt',
      // cast by the pre-fight switch (day.js morningCasts), so turning it off leaves the Wizard at AC 12
      { name: 'mage armor', custom: MAGE_ARMOR() }] } },
  { cls: 'artificer', name: 'Artificer', build: 'Artillerist · Eldritch Cannon (Force Ballista), Arcane Firearm', hp: 38, ac: 18,
    scores: [10, 14, 14, 18, 12, 8], saves: ['con', 'int'],
    actions: [
      // the cannon is a creature (an action makes it, a bonus action fires it); the plain export keeps the old Force Ballista bonus attack (wtSkip)
      { name: 'Eldritch Cannon (create)', actionSlot: 0, freq: { reset: 'lr', uses: 1 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: '1 round' },
        ext: { range: 0, wtOnly: true, magical: true, summon: PETS.eldritchCannon(25, 7, '2d8') } },
      { name: 'Force Ballista', actionSlot: 1, type: 'atk', dpr: '2d8', toHit: 7, target: 'enemy with least HP', ext: { range: 120, damageType: 'force', onHit: { push: 5 }, magical: true, wtSkip: true } },
      wpn('Light Crossbow', '1d8 + 2', 5, 'piercing', 80),
    ],
    spells: { ability: 'int', slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], list: [
      { name: 'fire bolt', patch: sp => { sp.dpr = '2d10 + 1d8'; sp.name = 'Fire Bolt (Arcane Firearm)'; } },
      'cure wounds', 'faerie fire', 'shield', 'thunderwave', 'scorching ray', 'shatter'] } },
  // third casters (subclasses, so their own ids): a small, honest spell list, cast through the same spell path as everyone else
  { cls: 'fighter', id: 'eldritch-knight', name: 'Eldritch Knight', build: 'Fighter (Eldritch Knight) · Longsword & shield, Dueling, Sap mastery · 3 first-level slots', hp: 49, ac: 18, athletics: true,
    scores: [16, 12, 16, 14, 12, 8], saves: ['str', 'con'],
    actions: [
      Object.assign(wpn('Longsword ×2 (Extra Attack)', '1d8 + 5', 6, 'slashing', 5), { targets: 2 }, sap),
      Object.assign(wpn('Heavy Crossbow ×2', '1d10 + 1', 4, 'piercing', 100, { wtOnly: true }), { targets: 2 }),
      Object.assign({ name: 'Action Surge (two more attacks)', actionSlot: 1, freq: { reset: 'sr', uses: 1 }, type: 'atk', dpr: '1d8 + 5', toHit: 6, targets: 2, target: 'enemy with least HP', ext: { range: 5, damageType: 'slashing' } }, sap),
      { name: 'Second Wind', actionSlot: 1, freq: { reset: 'lr', uses: 3, srGain: 1 }, condition: 'is under half HP', type: 'heal', amount: '1d10 + 5', target: 'self' },
    ],
    spells: { ability: 'int', slots: [3, 0, 0, 0, 0, 0, 0, 0, 0], list: ['shocking grasp', 'shield', 'magic missile', 'burning hands'] } },
  { cls: 'rogue', id: 'arcane-trickster', name: 'Arcane Trickster', build: 'Rogue (Arcane Trickster) · Rapier & Shortbow (Vex), Sneak Attack 3d6 · 3 first-level slots', hp: 38, ac: 15, acrobatics: true,
    scores: [8, 18, 14, 14, 12, 10], saves: ['dex', 'int'], ext: { sneakAttack: { dice: '3d6' }, steadyAim: true, bonusDisengage: true },
    actions: [
      wpn('Rapier', '1d8 + 4 + 3d6', 7, 'piercing', 5, { wtDpr: '1d8 + 4', sneak: true, onHit: { vex: true } }),
      wpn('Shortbow', '1d6 + 4 + 3d6', 7, 'piercing', 80, { wtDpr: '1d6 + 4', sneak: true, onHit: { vex: true }, wtOnly: true }),
      { name: 'Cunning Action: Hide', actionSlot: 1, type: 'buff', target: 'self', buff: { duration: '1 round', condition: 'Invisible' }, ext: { successChance: 0.75 } },
      { name: 'Uncanny Dodge', actionSlot: 4, type: 'buff', target: 'self', buff: { duration: 'until next attack taken', damageTakenMultiplier: 0.5 }, ext: { react: { roll: true } } },
    ],
    spells: { ability: 'int', slots: [3, 0, 0, 0, 0, 0, 0, 0, 0], list: ['mind sliver', 'shield', "tasha's hideous laughter"] } },
  // a second ranger (its own id, not in the default party): the Beast Master and its Primal Companion (Beast of the Land), commanded with a bonus action
  { cls: 'ranger', id: 'beast-master', name: 'Beast Master', build: 'Beast Master · Longbow (Slow mastery), Archery, Primal Companion (Beast of the Land)', hp: 44, ac: 16, athletics: true,
    scores: [12, 18, 14, 10, 14, 8], saves: ['str', 'dex'], ext: { companion: PETS.primalCompanion(LEVEL, PB, 2) },
    actions: [
      Object.assign(wpn('Longbow ×2 (Extra Attack)', '1d8 + 4', 9, 'piercing', 150, { onHit: { slow: 10 } }), { targets: 2 }),
      Object.assign(wpn('Shortsword ×2', '1d6 + 4', 7, 'piercing', 5, { onHit: { vex: true }, wtOnly: true }), { targets: 2 }),
      { name: "Hunter's Mark (Favored Enemy, free)", actionSlot: 1, freq: { reset: 'lr', uses: 3 }, condition: 'not used yet', type: 'buff', target: 'self', buff: { duration: 'entire encounter', damage: '1d6' }, ext: { mark: { range: 90 } } },
    ],
    spells: { ability: 'wis', slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], list: ["hunter's mark", 'cure wounds', 'fog cloud', 'entangle'] } },
];

const builds = DEFS.map(build);
const party = ['fighter', 'paladin', 'cleric', 'wizard', 'rogue', 'bard'].map(k => builds.find(b => b.class.type === k));

const header = `/* ---------------------------------------------------------
   Built-in characters. Generated by tools/build-party.js — edit that file and re-run it.
   CLASS_BUILDS: a generic level-5 character for every class (2024 rules, proficiency +3).
   PARTY_PLAYERS: the default party (Fighter, Paladin, Cleric, Wizard, Rogue, Bard).
--------------------------------------------------------- */
`;
fs.writeFileSync(path.join(ROOT, 'data/party.js'),
  header + 'const CLASS_BUILDS = ' + JSON.stringify(builds) + ';\n' +
  'const PARTY_PLAYERS = JSON.parse(JSON.stringify(CLASS_BUILDS.filter(c => ' + JSON.stringify(party.map(p => p.id)) + '.includes(c.id))))\n' +
  '  .sort((a, b) => ' + JSON.stringify(party.map(p => p.id)) + '.indexOf(a.id) - ' + JSON.stringify(party.map(p => p.id)) + '.indexOf(b.id));\n');
console.log('wrote', builds.length, 'builds; party:', party.map(p => p.name).join(', '));
builds.forEach(b => console.log(` ${b.name.padEnd(10)} HP ${b.hp} AC ${b.AC} saves ${JSON.stringify(b.ext.saves)} actions ${b.actions.length} spells ${b.ext.spellbook ? b.ext.spellbook.spells.length : 0}`));
