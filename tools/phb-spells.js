/* The 2024 Player's Handbook spell list, as a plain table for tools/spell-coverage.js (names only; no rules text).
   Hand-compiled from memory in Phase 0 (runs/phase0/REPORT.md): the names, levels and schools are reliable, the class lists and
   the combat tags are approximate. Check them before using the class columns for anything but a ranking.

   One line per spell:  Name | school | classes | tag
   school: Abj Con Div Enc Evo Ill Nec Tra
   classes: Ba Cl Dr Pa Ra So Wl Wz
   tag (what the spell does in a fight; the simulator's question is "can it be played at all?"):
     d damage · c control / debuff / condition · b buff / defence · h heal / revive / cure · s summon / conjure · m movement / teleport / form
     u utility, social, scouting, ritual (no combat effect: a "no combat effect" mark is a fine answer for it)
   DOM-free; plain Node (`require('./phb-spells.js')` gives [{ name, level, school, classes, tag }]). */
'use strict';
const RAW = {
  0: `
Acid Splash|Con|So Wz|d
Blade Ward|Abj|Ba So Wl Wz|b
Booming Blade|Evo|So Wl Wz|d
Chill Touch|Nec|So Wl Wz|d
Create Bonfire|Con|Dr So Wl Wz|d
Dancing Lights|Evo|Ba So Wz|u
Druidcraft|Tra|Dr|u
Eldritch Blast|Evo|Wl|d
Elementalism|Tra|Dr So Wz|u
Fire Bolt|Evo|So Wz|d
Friends|Enc|Ba So Wl Wz|u
Frostbite|Evo|Dr So Wl Wz|d
Green-Flame Blade|Evo|So Wl Wz|d
Guidance|Div|Cl Dr|b
Infestation|Con|Dr So Wl Wz|d
Light|Evo|Ba Cl So Wz|u
Lightning Lure|Evo|So Wl Wz|d
Mage Hand|Con|Ba So Wl Wz|u
Magic Stone|Tra|Dr Wl|d
Mending|Tra|Ba Cl Dr So Wz|u
Message|Tra|Ba So Wz|u
Mind Sliver|Enc|So Wl Wz|d
Minor Illusion|Ill|Ba So Wl Wz|u
Poison Spray|Nec|Dr So Wl Wz|d
Prestidigitation|Tra|Ba So Wl Wz|u
Primal Savagery|Tra|Dr|d
Produce Flame|Con|Dr|d
Ray of Frost|Evo|So Wz|d
Resistance|Abj|Cl Dr|b
Sacred Flame|Evo|Cl|d
Shillelagh|Tra|Dr|b
Shocking Grasp|Evo|So Wz|d
Sorcerous Burst|Evo|So|d
Spare the Dying|Nec|Cl|h
Starry Wisp|Evo|Ba Dr|d
Sword Burst|Con|So Wl Wz|d
Thaumaturgy|Tra|Cl|u
Thorn Whip|Tra|Dr|d
Thunderclap|Evo|Ba Dr So Wl Wz|d
Toll the Dead|Nec|Cl Wl Wz|d
True Strike|Div|Ba So Wl Wz|b
Vicious Mockery|Enc|Ba|d
Word of Radiance|Evo|Cl|d`,
  1: `
Alarm|Abj|Ra Wz|u
Animal Friendship|Enc|Ba Dr Ra|c
Armor of Agathys|Abj|Wl|b
Arms of Hadar|Con|Wl|d
Bane|Enc|Ba Cl|c
Bless|Enc|Cl Pa|b
Burning Hands|Evo|So Wz|d
Charm Person|Enc|Ba Dr So Wl Wz|c
Chromatic Orb|Evo|So Wz|d
Color Spray|Ill|So Wz|c
Command|Enc|Cl Pa|c
Compelled Duel|Enc|Pa|c
Comprehend Languages|Div|Ba So Wl Wz|u
Create or Destroy Water|Tra|Cl Dr|u
Cure Wounds|Abj|Ba Cl Dr Pa Ra|h
Detect Evil and Good|Div|Cl Pa|u
Detect Magic|Div|Ba Cl Dr Pa Ra So Wz|u
Detect Poison and Disease|Div|Cl Dr Pa Ra|u
Disguise Self|Ill|Ba So Wz|u
Dissonant Whispers|Enc|Ba|d
Divine Favor|Tra|Pa|b
Divine Smite|Evo|Pa|d
Ensnaring Strike|Con|Ra|c
Entangle|Con|Dr Ra|c
Expeditious Retreat|Tra|So Wl Wz|m
Faerie Fire|Evo|Ba Dr|c
False Life|Nec|So Wz|b
Feather Fall|Tra|Ba So Wz|m
Find Familiar|Con|Wz|s
Fog Cloud|Con|Dr Ra So Wz|c
Goodberry|Tra|Dr Ra|h
Grease|Con|Wz|c
Guiding Bolt|Evo|Cl|d
Hail of Thorns|Con|Ra|d
Healing Word|Evo|Ba Cl Dr|h
Hellish Rebuke|Evo|Wl|d
Heroism|Enc|Ba Pa|b
Hex|Enc|Wl|d
Hunter's Mark|Div|Ra|d
Ice Knife|Con|Dr So Wz|d
Identify|Div|Ba Wz|u
Illusory Script|Ill|Ba Wl Wz|u
Inflict Wounds|Nec|Cl|d
Jump|Tra|Dr Ra So Wz|m
Longstrider|Tra|Ba Dr Ra Wz|m
Mage Armor|Abj|So Wz|b
Magic Missile|Evo|So Wz|d
Protection from Evil and Good|Abj|Cl Dr Pa Wl Wz|b
Purify Food and Drink|Tra|Cl Dr Pa|u
Ray of Sickness|Nec|So Wz|d
Sanctuary|Abj|Cl|b
Searing Smite|Evo|Pa|d
Shield|Abj|So Wz|b
Shield of Faith|Abj|Cl Pa|b
Silent Image|Ill|Ba So Wz|u
Sleep|Enc|Ba So Wz|c
Speak with Animals|Div|Ba Dr Ra|u
Tasha's Hideous Laughter|Enc|Ba Wz|c
Tenser's Floating Disk|Con|Wz|u
Thunderous Smite|Evo|Pa|d
Thunderwave|Evo|Ba Dr So Wz|d
Unseen Servant|Con|Ba Wl Wz|u
Witch Bolt|Evo|So Wl Wz|d
Wrathful Smite|Nec|Pa|c
Zephyr Strike|Tra|Ra|b
Absorb Elements|Abj|Dr Ra So Wz|b
Ceremony|Abj|Cl Pa|u
Snare|Abj|Ra Wz|c
Tasha's Caustic Brew|Con|So Wz|d`,
  2: `
Aid|Abj|Cl Pa Ra|b
Alter Self|Tra|So Wz|m
Animal Messenger|Enc|Ba Dr Ra|u
Arcane Lock|Abj|Wz|u
Augury|Div|Cl|u
Barkskin|Tra|Dr Ra|b
Beast Sense|Div|Dr Ra|u
Blindness/Deafness|Nec|Ba Cl So Wz|c
Blur|Ill|So Wz|b
Branding Smite|Evo|Pa|d
Calm Emotions|Enc|Ba Cl|c
Cloud of Daggers|Con|Ba So Wl Wz|d
Continual Flame|Evo|Cl Wz|u
Cordon of Arrows|Tra|Ra|d
Crown of Madness|Enc|Ba So Wl Wz|c
Darkness|Evo|So Wl Wz|c
Darkvision|Tra|Dr Ra So Wz|b
Detect Thoughts|Div|Ba So Wl Wz|u
Dragon's Breath|Tra|So Wz|d
Earthbind|Tra|Dr So Wl Wz|c
Enhance Ability|Tra|Ba Cl Dr Ra So|b
Enlarge/Reduce|Tra|Ba Dr So Wz|b
Enthrall|Enc|Ba Wl|c
Find Steed|Con|Pa|s
Find Traps|Div|Cl Dr Ra|u
Flame Blade|Evo|Dr|d
Flaming Sphere|Con|Dr So Wz|d
Gentle Repose|Nec|Cl Wz|u
Gust of Wind|Evo|Dr So Wz|c
Healing Spirit|Con|Dr Ra|h
Heat Metal|Tra|Ba Dr|d
Hold Person|Enc|Ba Cl Dr So Wl Wz|c
Invisibility|Ill|Ba So Wl Wz|m
Knock|Tra|Ba So Wz|u
Lesser Restoration|Abj|Ba Cl Dr Pa Ra|h
Levitate|Tra|So Wz|m
Locate Animals or Plants|Div|Ba Dr Ra|u
Locate Object|Div|Ba Cl Dr Pa Ra Wz|u
Magic Mouth|Ill|Ba Wz|u
Magic Weapon|Tra|Pa Ra So Wz|b
Maximilian's Earthen Grasp|Tra|So Wz|c
Melf's Acid Arrow|Evo|Wz|d
Mind Spike|Div|So Wl Wz|d
Mirror Image|Ill|So Wl Wz|b
Misty Step|Con|So Wl Wz|m
Moonbeam|Evo|Dr|d
Nystul's Magic Aura|Ill|Wz|u
Pass without Trace|Abj|Dr Ra|b
Phantasmal Force|Ill|Ba So Wz|d
Prayer of Healing|Abj|Cl|h
Protection from Poison|Abj|Cl Dr Pa Ra|b
Ray of Enfeeblement|Nec|Wl Wz|c
Rope Trick|Tra|Wz|u
Scorching Ray|Evo|So Wz|d
See Invisibility|Div|Ba So Wz|u
Shadow Blade|Ill|So Wl Wz|d
Shatter|Evo|Ba So Wl Wz|d
Silence|Ill|Ba Cl Ra|c
Spider Climb|Tra|So Wl Wz|m
Spike Growth|Tra|Dr Ra|c
Spiritual Weapon|Evo|Cl|d
Suggestion|Enc|Ba So Wl Wz|c
Summon Beast|Con|Dr Ra|s
Vortex Warp|Con|So Wz|m
Warding Bond|Abj|Cl Pa|b
Warding Wind|Evo|Dr So Wz|c
Web|Con|So Wz|c
Wither and Bloom|Nec|Dr So Wz|d
Zone of Truth|Enc|Ba Cl Pa|u
Aganazzar's Scorcher|Evo|So Wz|d
Snilloc's Snowball Swarm|Evo|So Wz|d`,
  3: `
Animate Dead|Nec|Cl Wz|s
Aura of Vitality|Abj|Dr Pa|h
Beacon of Hope|Abj|Cl|b
Bestow Curse|Nec|Ba Cl Wz|c
Blinding Smite|Evo|Pa|c
Blink|Tra|So Wz|m
Call Lightning|Con|Dr|d
Catnap|Enc|Ba So Wz|u
Clairvoyance|Div|Ba Cl So Wz|u
Conjure Animals|Con|Dr Ra|s
Conjure Barrage|Con|Ra|d
Counterspell|Abj|So Wl Wz|b
Create Food and Water|Con|Cl Pa|u
Crusader's Mantle|Evo|Pa|b
Daylight|Evo|Cl Dr Pa Ra So|c
Dispel Magic|Abj|Ba Cl Dr Pa So Wl Wz|c
Elemental Weapon|Tra|Pa|b
Enemies Abound|Enc|Ba So Wl Wz|c
Erupting Earth|Tra|Dr So Wz|d
Fear|Ill|Ba Wl Wz|c
Feign Death|Nec|Ba Cl Dr Wz|u
Fireball|Evo|So Wz|d
Fly|Tra|So Wl Wz|m
Gaseous Form|Tra|So Wl Wz|m
Glyph of Warding|Abj|Ba Cl Wz|d
Haste|Tra|So Wz|b
Hunger of Hadar|Con|Wl|c
Hypnotic Pattern|Ill|Ba So Wl Wz|c
Intellect Fortress|Abj|Ba So Wl Wz|b
Leomund's Tiny Hut|Evo|Ba Wz|u
Life Transference|Nec|Cl Wz|h
Lightning Arrow|Tra|Ra|d
Lightning Bolt|Evo|So Wz|d
Magic Circle|Abj|Cl Pa Wl Wz|c
Major Image|Ill|Ba So Wl Wz|u
Mass Healing Word|Evo|Cl|h
Meld into Stone|Tra|Cl Dr|u
Melf's Minute Meteors|Evo|So Wz|d
Nondetection|Abj|Ba Ra Wz|u
Phantom Steed|Ill|Wz|m
Plant Growth|Tra|Ba Dr Ra|c
Protection from Energy|Abj|Cl Dr Ra So Wz|b
Pulse Wave|Evo|Wz|d
Remove Curse|Abj|Cl Pa Wl Wz|h
Revivify|Nec|Cl Dr Pa Ra|h
Sending|Div|Ba Cl Wz|u
Sleet Storm|Con|Dr So Wz|c
Slow|Tra|So Wz|c
Speak with Dead|Nec|Ba Cl|u
Speak with Plants|Tra|Ba Dr Ra|u
Spirit Guardians|Con|Cl|d
Spirit Shroud|Nec|Cl Pa Wl Wz|d
Stinking Cloud|Con|Ba So Wl Wz|c
Summon Fey|Con|Dr Ra Wl Wz|s
Summon Undead|Nec|Wl Wz|s
Thunder Step|Con|So Wl Wz|m
Tidal Wave|Con|Dr So Wz|d
Tongues|Div|Ba Cl So Wl Wz|u
Vampiric Touch|Nec|Wl Wz|d
Wall of Sand|Evo|Wz|c
Wall of Water|Evo|Dr So Wz|c
Water Breathing|Tra|Dr Ra So Wz|u
Water Walk|Tra|Cl Dr Ra So|u`,
  4: `
Arcane Eye|Div|Wz|u
Aura of Life|Abj|Pa|b
Aura of Purity|Abj|Pa|b
Banishment|Abj|Cl Pa So Wl Wz|c
Blight|Nec|Dr So Wl Wz|d
Charm Monster|Enc|Ba Dr So Wl Wz|c
Compulsion|Enc|Ba|c
Confusion|Enc|Ba Dr So Wl Wz|c
Conjure Minor Elementals|Con|Dr Wz|s
Conjure Woodland Beings|Con|Dr Ra|s
Control Water|Tra|Cl Dr Wz|c
Death Ward|Abj|Cl Pa|b
Dimension Door|Con|Ba So Wl Wz|m
Divination|Div|Cl Dr Wz|u
Dominate Beast|Enc|Dr So|c
Evard's Black Tentacles|Con|Wz|c
Fabricate|Tra|Wz|u
Fire Shield|Evo|Wz|b
Fount of Moonlight|Evo|Ba Dr|b
Freedom of Movement|Abj|Ba Cl Dr Ra|b
Giant Insect|Tra|Dr|s
Grasping Vine|Con|Dr Ra|c
Greater Invisibility|Ill|Ba So Wz|m
Guardian of Faith|Con|Cl|d
Hallucinatory Terrain|Ill|Ba Dr Wl Wz|u
Ice Storm|Evo|Dr So Wz|d
Leomund's Secret Chest|Con|Wz|u
Locate Creature|Div|Ba Cl Dr Pa Ra Wz|u
Mordenkainen's Faithful Hound|Con|Wz|s
Mordenkainen's Private Sanctum|Abj|Wz|u
Otiluke's Resilient Sphere|Evo|Wz|c
Phantasmal Killer|Ill|Wz|d
Polymorph|Tra|Ba Dr So Wz|c
Raulothim's Psychic Lance|Enc|Ba So Wl Wz|d
Shadow of Moil|Nec|Wl|d
Sickening Radiance|Evo|Wl So Wz|d
Staggering Smite|Evo|Pa|c
Stone Shape|Tra|Cl Dr Wz|u
Stoneskin|Tra|Dr Ra So Wz|b
Summon Aberration|Con|Wl Wz|s
Summon Construct|Con|Wz|s
Summon Elemental|Con|Dr Wz|s
Vitriolic Sphere|Evo|So Wz|d
Wall of Fire|Evo|Dr So Wz|d`,
  5: `
Animate Objects|Tra|Ba So Wz|s
Antilife Shell|Abj|Dr|b
Awaken|Tra|Ba Dr|u
Banishing Smite|Abj|Pa|d
Bigby's Hand|Evo|So Wz|c
Circle of Power|Abj|Pa|b
Cloudkill|Con|So Wz|d
Commune|Div|Cl|u
Commune with Nature|Div|Dr Ra|u
Cone of Cold|Evo|So Wz|d
Conjure Elemental|Con|Dr Wz|s
Conjure Volley|Con|Ra|d
Contact Other Plane|Div|Wl Wz|u
Contagion|Nec|Cl Dr|c
Control Winds|Tra|Dr So Wz|c
Creation|Ill|So Wz|u
Danse Macabre|Nec|Wl Wz|s
Destructive Wave|Evo|Pa|d
Dispel Evil and Good|Abj|Cl Pa|b
Dominate Person|Enc|Ba So Wl Wz|c
Dream|Ill|Ba Wl Wz|u
Enervation|Nec|So Wl Wz|d
Flame Strike|Evo|Cl|d
Geas|Enc|Ba Cl Dr Pa Wz|c
Greater Restoration|Abj|Ba Cl Dr Ra|h
Hallow|Abj|Cl|u
Hold Monster|Enc|Ba So Wl Wz|c
Holy Weapon|Evo|Cl Pa|d
Immolation|Evo|So Wz|d
Insect Plague|Con|Cl Dr So|d
Legend Lore|Div|Ba Cl Wz|u
Maelstrom|Evo|Dr|c
Mass Cure Wounds|Abj|Ba Cl Dr|h
Mislead|Ill|Ba Wl Wz|m
Modify Memory|Enc|Ba Wz|u
Negative Energy Flood|Nec|Wl Wz|d
Passwall|Tra|Wz|u
Planar Binding|Abj|Ba Cl Dr Wl Wz|c
Raise Dead|Nec|Ba Cl Pa|h
Rary's Telepathic Bond|Div|Ba Wz|u
Reincarnate|Tra|Dr|h
Scrying|Div|Ba Cl Dr Wl Wz|u
Seeming|Ill|Ba So Wz|u
Skill Empowerment|Div|Ba So Wz|b
Steel Wind Strike|Con|Ra Wz|d
Summon Celestial|Con|Cl Pa|s
Swift Quiver|Tra|Ra|b
Synaptic Static|Enc|Ba So Wl Wz|d
Telekinesis|Tra|So Wz|c
Teleportation Circle|Con|Ba So Wz|m
Transmute Rock|Tra|Dr Wz|c
Tree Stride|Con|Dr Ra|m
Wall of Force|Evo|Wz|c
Wall of Stone|Evo|Dr So Wz|c
Wrath of Nature|Evo|Dr Ra|d`,
  6: `
Arcane Gate|Con|So Wl Wz|m
Blade Barrier|Evo|Cl|d
Bones of the Earth|Tra|Dr|c
Chain Lightning|Evo|So Wz|d
Circle of Death|Nec|So Wl Wz|d
Conjure Fey|Con|Dr Wl|s
Contingency|Abj|Wz|b
Create Undead|Nec|Cl Wl Wz|s
Disintegrate|Tra|So Wz|d
Drawmij's Instant Summons|Con|Wz|u
Eyebite|Nec|Ba Wl So Wz|c
Find the Path|Div|Ba Cl Dr|u
Flesh to Stone|Tra|Wl Wz|c
Forbiddance|Abj|Cl|u
Globe of Invulnerability|Abj|So Wz|b
Guards and Wards|Abj|Ba Wz|u
Harm|Nec|Cl|d
Heal|Evo|Cl Dr|h
Heroes' Feast|Con|Cl Dr|b
Magic Jar|Nec|Wz|c
Mass Suggestion|Enc|Ba So Wl Wz|c
Mental Prison|Ill|So Wl Wz|d
Move Earth|Tra|Dr So Wz|u
Otiluke's Freezing Sphere|Evo|So Wz|d
Otto's Irresistible Dance|Enc|Ba Wz|c
Planar Ally|Con|Cl|s
Programmed Illusion|Ill|Ba Wz|u
Scatter|Con|So Wl Wz|m
Summon Fiend|Con|Wl Wz|s
Sunbeam|Evo|Dr So Wz|d
Tenser's Transformation|Tra|Wz|b
Transport via Plants|Con|Dr|m
True Seeing|Div|Ba Cl Wl So Wz|u
Wall of Ice|Evo|Wz|c
Wall of Thorns|Con|Dr|c
Wind Walk|Tra|Cl Dr|m
Word of Recall|Con|Cl|m`,
  7: `
Conjure Celestial|Con|Cl|s
Crown of Stars|Evo|So Wl Wz|d
Delayed Blast Fireball|Evo|So Wz|d
Divine Word|Evo|Cl|c
Draconic Transformation|Tra|Dr So Wz|b
Etherealness|Con|Ba Cl So Wl Wz|m
Finger of Death|Nec|Wl So Wz|d
Fire Storm|Evo|Cl Dr So|d
Forcecage|Evo|Ba Wl Wz|c
Mirage Arcane|Ill|Ba Dr Wz|u
Mordenkainen's Magnificent Mansion|Con|Ba Wz|u
Mordenkainen's Sword|Evo|Ba Wz|d
Plane Shift|Con|Cl Dr So Wl Wz|c
Power Word Pain|Enc|Wl So Wz|c
Prismatic Spray|Evo|Ba So Wz|d
Project Image|Ill|Ba Wz|u
Regenerate|Tra|Ba Cl Dr|h
Resurrection|Nec|Ba Cl|h
Reverse Gravity|Tra|Dr So Wz|c
Sequester|Tra|Wz|u
Simulacrum|Ill|Wz|s
Symbol|Abj|Ba Cl Dr Wz|d
Teleport|Con|Ba So Wz|m
Whirlwind|Evo|Dr So Wz|d`,
  8: `
Abi-Dalzim's Horrid Wilting|Nec|So Wz|d
Animal Shapes|Tra|Dr|m
Antimagic Field|Abj|Cl Wz|c
Antipathy/Sympathy|Enc|Ba Dr Wz|u
Clone|Nec|Wz|h
Control Weather|Tra|Cl Dr Wz|u
Demiplane|Con|Wl Wz|u
Dominate Monster|Enc|Ba So Wl Wz|c
Earthquake|Evo|Cl Dr So|d
Feeblemind|Enc|Ba Dr Wl Wz|d
Glibness|Tra|Ba Wl|u
Holy Aura|Abj|Cl|b
Illusory Dragon|Ill|Wz|d
Incendiary Cloud|Con|Dr So Wz|d
Maze|Con|Wz|c
Mind Blank|Abj|Ba Wz|b
Power Word Stun|Enc|Ba Wl So Wz|c
Sunburst|Evo|Dr So Wz|d
Telepathy|Div|Wz|u
Tsunami|Con|Dr|d`,
  9: `
Astral Projection|Nec|Cl Wl Wz|m
Blade of Disaster|Con|Wl So Wz|d
Foresight|Div|Ba Dr Wl Wz|b
Gate|Con|Cl So Wz|s
Imprisonment|Abj|Wl Wz|c
Invulnerability|Abj|Wz|b
Mass Heal|Evo|Cl|h
Mass Polymorph|Tra|Ba So Wz|c
Meteor Swarm|Evo|So Wz|d
Power Word Heal|Enc|Ba Cl|h
Power Word Kill|Enc|Ba Wl So Wz|d
Prismatic Wall|Abj|Wz|c
Psychic Scream|Enc|Ba So Wl Wz|d
Shapechange|Tra|Dr Wz|m
Storm of Vengeance|Con|Dr|d
Time Stop|Tra|So Wz|b
True Polymorph|Tra|Ba Wz|c
True Resurrection|Nec|Cl Dr|h
Weird|Ill|Wz|d
Wish|Con|So Wz|u`,
};
const SCHOOLS = { Abj: 'Abjuration', Con: 'Conjuration', Div: 'Divination', Enc: 'Enchantment', Evo: 'Evocation', Ill: 'Illusion', Nec: 'Necromancy', Tra: 'Transmutation' };
const TAGS = { d: 'damage', c: 'control', b: 'buff', h: 'heal', s: 'summon', m: 'movement', u: 'utility' };
/* spells on the table above that come from other books (Xanathar's, Tasha's, Strixhaven…) and that I am not sure the 2024 PHB reprints.
   The coverage script reports the headline numbers without them (`core`) and lists them marked `other`. */
const OTHER = ['Absorb Elements', 'Snare', "Tasha's Caustic Brew", "Aganazzar's Scorcher", "Snilloc's Snowball Swarm", "Maximilian's Earthen Grasp", 'Vortex Warp', 'Warding Wind',
  'Wither and Bloom', "Dragon's Breath", 'Earthbind', "Melf's Minute Meteors", 'Pulse Wave', 'Catnap', 'Enemies Abound', 'Intellect Fortress', 'Life Transference', 'Danse Macabre',
  'Enervation', 'Negative Energy Flood', 'Skill Empowerment', 'Immolation', 'Maelstrom', 'Wrath of Nature', 'Mental Prison', 'Scatter', "Tenser's Transformation", 'Crown of Stars',
  'Draconic Transformation', 'Power Word Pain', "Abi-Dalzim's Horrid Wilting", 'Illusory Dragon', 'Shadow of Moil', 'Sickening Radiance', "Raulothim's Psychic Lance", 'Vitriolic Sphere',
  'Healing Spirit', 'Mind Spike', 'Shadow Blade', 'Fount of Moonlight', 'Ice Knife', 'Thunder Step', 'Tidal Wave', 'Erupting Earth', 'Elemental Bane'];
const list = [];
Object.keys(RAW).forEach(lv => RAW[lv].split('\n').map(s => s.trim()).filter(Boolean).forEach(line => {
  const p = line.split('|');
  list.push({ name: p[0], level: +lv, school: p[1], classes: p[2].split(' '), tag: p[3], other: OTHER.indexOf(p[0]) >= 0 });
}));
module.exports = list;
module.exports.SCHOOLS = SCHOOLS;
module.exports.TAGS = TAGS;
module.exports.CLASS_NAMES = { Ba: 'Bard', Cl: 'Cleric', Dr: 'Druid', Pa: 'Paladin', Ra: 'Ranger', So: 'Sorcerer', Wl: 'Warlock', Wz: 'Wizard' };
