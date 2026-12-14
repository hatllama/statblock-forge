/* The names of the 2024 Player's Handbook's character options, for tools/feature-audit.js (docs/ai-v2.md "2024 coverage"). Names only, no rules
   text. Written from memory of the book and not checked against a copy of it (the repo has none): a wrong or missing name here shows as a gap in
   the audit, so correct this file first. Spell lists and spell-like entries ("Life Domain Spells") are left in so nothing is silently skipped.
   A string lists a class's or subclass's features as "level:Name, Name; level:Name". */
'use strict';

const CLASSES = {
  Barbarian: {
    base: '1:Rage, Unarmored Defense, Weapon Mastery; 2:Danger Sense, Reckless Attack; 3:Primal Knowledge; 5:Extra Attack, Fast Movement; 7:Feral Instinct, Instinctive Pounce; 9:Brutal Strike; 11:Relentless Rage; 13:Improved Brutal Strike; 15:Persistent Rage; 18:Indomitable Might; 20:Primal Champion',
    subs: {
      'Path of the Berserker': '3:Frenzy; 6:Mindless Rage; 10:Retaliation; 14:Intimidating Presence',
      'Path of the Wild Heart': '3:Animal Speaker, Rage of the Wilds; 6:Aspect of the Wilds; 10:Nature Speaker; 14:Power of the Wilds',
      'Path of the World Tree': '3:Vitality of the Tree; 6:Branches of the Tree; 10:Battering Roots; 14:Travel Along the Tree',
      'Path of the Zealot': '3:Divine Fury, Warrior of the Gods; 6:Fanatical Focus; 10:Zealous Presence; 14:Rage of the Gods',
    },
  },
  Bard: {
    base: '1:Bardic Inspiration, Spellcasting; 2:Expertise, Jack of All Trades; 5:Font of Inspiration; 7:Countercharm; 10:Magical Secrets; 18:Superior Inspiration; 20:Words of Creation',
    subs: {
      'College of Dance': '3:Dazzling Footwork; 6:Inspiring Movement, Tandem Footwork; 14:Leading Evasion',
      'College of Glamour': '3:Beguiling Magic, Mantle of Inspiration; 6:Mantle of Majesty; 14:Unbreakable Majesty',
      'College of Lore': '3:Bonus Proficiencies, Cutting Words; 6:Magical Discoveries; 14:Peerless Skill',
      'College of Valor': '3:Combat Inspiration, Martial Training; 6:Extra Attack; 14:Battle Magic',
    },
  },
  Cleric: {
    base: '1:Divine Order, Spellcasting; 2:Channel Divinity, Divine Spark, Turn Undead; 5:Sear Undead; 7:Blessed Strikes; 10:Divine Intervention; 14:Improved Blessed Strikes; 20:Greater Divine Intervention',
    subs: {
      'Life Domain': '3:Disciple of Life, Life Domain Spells, Preserve Life; 6:Blessed Healer; 17:Supreme Healing',
      'Light Domain': '3:Light Domain Spells, Radiance of the Dawn, Warding Flare; 6:Improved Warding Flare; 17:Corona of Light',
      'Trickery Domain': '3:Blessing of the Trickster, Invoke Duplicity, Trickery Domain Spells; 6:Trickster\'s Transposition; 17:Improved Duplicity',
      'War Domain': '3:Guided Strike, War Domain Spells, War Priest; 6:War God\'s Blessing; 17:Avatar of Battle',
    },
  },
  Druid: {
    base: '1:Druidic, Primal Order, Spellcasting; 2:Wild Shape, Wild Companion; 5:Wild Resurgence; 7:Elemental Fury; 15:Improved Elemental Fury; 18:Beast Spells; 20:Archdruid',
    subs: {
      'Circle of the Land': '3:Circle of the Land Spells, Land\'s Aid; 6:Natural Recovery; 10:Nature\'s Ward; 14:Nature\'s Sanctuary',
      'Circle of the Moon': '3:Circle Forms, Circle of the Moon Spells; 6:Improved Circle Forms; 10:Moonlight Step; 14:Lunar Form',
      'Circle of the Sea': '3:Circle of the Sea Spells, Wrath of the Sea; 6:Aquatic Affinity; 10:Stormborn; 14:Oceanic Gift',
      'Circle of the Stars': '3:Star Map, Starry Form; 6:Cosmic Omen; 10:Twinkling Constellations; 14:Full of Stars',
    },
  },
  Fighter: {
    base: '1:Fighting Style, Second Wind, Weapon Mastery; 2:Action Surge, Tactical Mind; 5:Extra Attack, Tactical Shift; 9:Indomitable, Tactical Master; 11:Two Extra Attacks; 13:Studied Attacks; 20:Three Extra Attacks',
    subs: {
      'Battle Master': '3:Combat Superiority, Student of War; 7:Know Your Enemy; 10:Improved Combat Superiority; 15:Relentless; 18:Ultimate Combat Superiority',
      'Champion': '3:Improved Critical, Remarkable Athlete; 7:Additional Fighting Style; 10:Heroic Warrior; 15:Superior Critical; 18:Survivor',
      'Eldritch Knight': '3:Spellcasting, War Bond; 7:War Magic; 10:Eldritch Strike; 15:Arcane Charge; 18:Improved War Magic',
      'Psi Warrior': '3:Psionic Power; 7:Telekinetic Adept; 10:Guarded Mind; 15:Bulwark of Force; 18:Telekinetic Master',
    },
  },
  Monk: {
    base: '1:Martial Arts, Unarmored Defense; 2:Monk\'s Focus, Flurry of Blows, Patient Defense, Step of the Wind, Unarmored Movement, Uncanny Metabolism; 3:Deflect Attacks; 4:Slow Fall; 5:Extra Attack, Stunning Strike; 6:Empowered Strikes; 7:Evasion; 9:Acrobatic Movement; 10:Heightened Focus, Self-Restoration; 13:Deflect Energy; 14:Disciplined Survivor; 15:Perfect Focus; 18:Superior Defense; 20:Body and Mind',
    subs: {
      'Warrior of Mercy': '3:Hand of Harm, Hand of Healing, Implements of Mercy; 6:Physician\'s Touch; 11:Flurry of Healing and Harm; 17:Hand of Ultimate Mercy',
      'Warrior of Shadow': '3:Shadow Arts; 6:Shadow Step; 11:Improved Shadow Step; 17:Cloak of Shadows',
      'Warrior of the Elements': '3:Elemental Attunement, Manipulate Elements; 6:Elemental Burst; 11:Stride of the Elements; 17:Elemental Epitome',
      'Warrior of the Open Hand': '3:Open Hand Technique; 6:Wholeness of Body; 11:Fleet Step; 17:Quivering Palm',
    },
  },
  Paladin: {
    base: '1:Lay on Hands, Spellcasting, Weapon Mastery; 2:Fighting Style, Paladin\'s Smite; 3:Channel Divinity, Divine Sense; 5:Extra Attack, Faithful Steed; 6:Aura of Protection; 9:Abjure Foes; 10:Aura of Courage; 11:Radiant Strikes; 14:Restoring Touch; 18:Aura Expansion',
    subs: {
      'Oath of Devotion': '3:Oath of Devotion Spells, Sacred Weapon; 7:Aura of Devotion; 15:Smite of Protection; 20:Holy Nimbus',
      'Oath of Glory': '3:Inspiring Smite, Peerless Athlete, Oath of Glory Spells; 7:Aura of Alacrity; 15:Glorious Defense; 20:Living Legend',
      'Oath of the Ancients': '3:Nature\'s Wrath, Oath of the Ancients Spells; 7:Aura of Warding; 15:Undying Sentinel; 20:Elder Champion',
      'Oath of Vengeance': '3:Vow of Enmity, Oath of Vengeance Spells; 7:Relentless Avenger; 15:Soul of Vengeance; 20:Avenging Angel',
    },
  },
  Ranger: {
    base: '1:Favored Enemy, Spellcasting, Weapon Mastery; 2:Deft Explorer, Fighting Style; 5:Extra Attack; 6:Roving; 9:Expertise; 10:Tireless; 13:Relentless Hunter; 14:Nature\'s Veil; 17:Precise Hunter; 18:Feral Senses; 20:Foe Slayer',
    subs: {
      'Beast Master': '3:Primal Companion; 7:Exceptional Training; 11:Bestial Fury; 15:Share Spells',
      'Fey Wanderer': '3:Dreadful Strikes, Fey Wanderer Spells, Otherworldly Glamour; 7:Beguiling Twist; 11:Fey Reinforcements; 15:Misty Wanderer',
      'Gloom Stalker': '3:Dread Ambusher, Gloom Stalker Spells, Umbral Sight; 7:Iron Mind; 11:Stalker\'s Flurry; 15:Shadowy Dodge',
      'Hunter': '3:Hunter\'s Lore, Hunter\'s Prey, Colossus Slayer, Horde Breaker; 7:Defensive Tactics, Escape the Horde, Multiattack Defense; 11:Superior Hunter\'s Prey; 15:Superior Hunter\'s Defense',
    },
  },
  Rogue: {
    base: '1:Expertise, Sneak Attack, Thieves\' Cant, Weapon Mastery; 2:Cunning Action; 3:Steady Aim; 5:Cunning Strike, Uncanny Dodge; 7:Evasion, Reliable Talent; 11:Improved Cunning Strike; 14:Devious Strikes; 15:Slippery Mind; 18:Elusive; 20:Stroke of Luck',
    subs: {
      'Arcane Trickster': '3:Spellcasting, Mage Hand Legerdemain; 9:Magical Ambush; 13:Versatile Trickster; 17:Spell Thief',
      'Assassin': '3:Assassinate, Assassin\'s Tools; 9:Infiltration Expertise; 13:Envenom Weapons; 17:Death Strike',
      'Soulknife': '3:Psionic Power, Psychic Blades; 9:Soul Blades; 13:Psychic Veil; 17:Rend Mind',
      'Thief': '3:Fast Hands, Second-Story Work; 9:Supreme Sneak; 13:Use Magic Device; 17:Thief\'s Reflexes',
    },
  },
  Sorcerer: {
    base: '1:Innate Sorcery, Spellcasting; 2:Font of Magic, Metamagic; 5:Sorcerous Restoration; 7:Sorcery Incarnate; 20:Arcane Apotheosis',
    subs: {
      'Aberrant Sorcery': '3:Psionic Spells, Telepathic Speech; 6:Psionic Sorcery, Psychic Defenses; 14:Revelation in Flesh; 18:Warping Implosion',
      'Clockwork Sorcery': '3:Clockwork Spells, Restore Balance; 6:Bastion of Law; 14:Trance of Order; 18:Clockwork Cavalcade',
      'Draconic Sorcery': '3:Draconic Resilience, Draconic Spells; 6:Elemental Affinity; 14:Dragon Wings; 18:Dragon Companion',
      'Wild Magic Sorcery': '3:Wild Magic Surge, Tides of Chaos; 6:Bend Luck; 14:Controlled Chaos; 18:Tamed Surge',
    },
  },
  Warlock: {
    base: '1:Eldritch Invocations, Pact Magic; 2:Magical Cunning; 9:Contact Patron; 11:Mystic Arcanum; 20:Eldritch Master',
    subs: {
      'Archfey Patron': '3:Archfey Spells, Steps of the Fey; 6:Misty Escape; 10:Beguiling Defenses; 14:Bewitching Magic',
      'Celestial Patron': '3:Healing Light, Celestial Spells; 6:Radiant Soul; 10:Celestial Resilience; 14:Searing Vengeance',
      'Fiend Patron': '3:Dark One\'s Blessing, Fiend Spells; 6:Dark One\'s Own Luck; 10:Fiendish Resilience; 14:Hurl Through Hell',
      'Great Old One Patron': '3:Awakened Mind, Psychic Spells, Great Old One Spells; 6:Clairvoyant Combatant; 10:Eldritch Hex, Thought Shield; 14:Create Thrall',
    },
  },
  Wizard: {
    base: '1:Arcane Recovery, Ritual Adept, Spellcasting; 2:Scholar; 5:Memorize Spell; 18:Spell Mastery; 20:Signature Spells',
    subs: {
      'Abjurer': '3:Abjuration Savant, Arcane Ward; 6:Projected Ward; 10:Spell Breaker; 14:Spell Resistance',
      'Diviner': '3:Divination Savant, Portent; 6:Expert Divination; 10:The Third Eye; 14:Greater Portent',
      'Evoker': '3:Evocation Savant, Potent Cantrip; 6:Sculpt Spells; 10:Empowered Evocation; 14:Overchannel',
      'Illusionist': '3:Illusion Savant, Improved Illusions; 6:Phantasmal Creatures; 10:Illusory Self; 14:Illusory Reality',
    },
  },
};

/* class options picked from a list: [class, line label on the sheet, names] */
const OPTIONS = [
  ['Fighter', 'Maneuvers', 'Ambush, Bait and Switch, Commander\'s Strike, Commanding Presence, Disarming Attack, Distracting Strike, Evasive Footwork, Feinting Attack, Goading Attack, Lunging Attack, Maneuvering Attack, Menacing Attack, Parry, Precision Attack, Pushing Attack, Rally, Riposte, Sweeping Attack, Tactical Assessment, Trip Attack'],
  ['Sorcerer', 'Metamagic', 'Careful Spell, Distant Spell, Empowered Spell, Extended Spell, Heightened Spell, Quickened Spell, Seeking Spell, Subtle Spell, Transmuted Spell, Twinned Spell'],
  ['Warlock', 'Invocations', 'Agonizing Blast, Armor of Shadows, Ascendant Step, Devil\'s Sight, Devouring Blade, Eldritch Mind, Eldritch Smite, Eldritch Spear, Fiendish Vigor, Gaze of Two Minds, Gift of the Depths, Gift of the Protectors, Investment of the Chain Master, Lessons of the First Ones, Lifedrinker, Mask of Many Faces, Master of Myriad Forms, Misty Visions, One with Shadows, Otherworldly Leap, Pact of the Blade, Pact of the Chain, Pact of the Tome, Repelling Blast, Thirsting Blade, Visions of Distant Realms, Whispers of the Grave, Witch Sight'],
];

const SPECIES = {
  Aasimar: 'Celestial Resistance, Darkvision, Healing Hands, Light Bearer, Celestial Revelation',
  Dragonborn: 'Draconic Ancestry, Breath Weapon, Damage Resistance, Darkvision, Draconic Flight',
  Dwarf: 'Darkvision, Dwarven Resilience, Dwarven Toughness, Stonecunning',
  Elf: 'Darkvision, Elven Lineage, Fey Ancestry, Keen Senses, Trance',
  Gnome: 'Darkvision, Gnomish Cunning, Gnomish Lineage',
  Goliath: 'Giant Ancestry, Cloud\'s Jaunt, Fire\'s Burn, Frost\'s Chill, Hill\'s Tumble, Stone\'s Endurance, Storm\'s Thunder, Large Form, Powerful Build',
  Halfling: 'Brave, Halfling Nimbleness, Luck, Naturally Stealthy',
  Human: 'Resourceful, Skillful, Versatile',
  Orc: 'Adrenaline Rush, Darkvision, Relentless Endurance',
  Tiefling: 'Darkvision, Fiendish Legacy, Otherworldly Presence',
};

const FEATS = {
  Origin: 'Alert, Crafter, Healer, Lucky, Magic Initiate, Musician, Savage Attacker, Skilled, Tavern Brawler, Tough',
  General: 'Ability Score Improvement, Actor, Athlete, Charger, Chef, Crossbow Expert, Crusher, Defensive Duelist, Dual Wielder, Durable, Elemental Adept, Fey-Touched, Grappler, Great Weapon Master, Heavily Armored, Heavy Armor Master, Inspiring Leader, Keen Mind, Lightly Armored, Mage Slayer, Martial Weapon Training, Medium Armor Master, Moderately Armored, Mounted Combatant, Observant, Piercer, Poisoner, Polearm Master, Resilient, Ritual Caster, Sentinel, Shadow-Touched, Sharpshooter, Shield Master, Skill Expert, Skulker, Slasher, Speedy, Spell Sniper, Telekinetic, Telepathic, War Caster, Weapon Master',
  'Fighting Style': 'Archery, Blind Fighting, Defense, Dueling, Great Weapon Fighting, Interception, Protection, Thrown Weapon Fighting, Two-Weapon Fighting, Unarmed Fighting',
  'Epic Boon': 'Boon of Combat Prowess, Boon of Dimensional Travel, Boon of Energy Resistance, Boon of Fate, Boon of Fortitude, Boon of Irresistible Offense, Boon of Recovery, Boon of Skill, Boon of Speed, Boon of Spell Recall, Boon of the Night Spirit, Boon of Truesight',
};

const list = s => s.split(',').map(x => x.trim()).filter(Boolean);
/* "3:A, B; 6:C" → [{ level, name }] */
const feats = s => s.split(';').flatMap(g => { const [l, names] = g.trim().split(':'); return list(names).map(name => ({ level: +l, name })); });

module.exports = { CLASSES, OPTIONS, SPECIES, FEATS, list, feats };
