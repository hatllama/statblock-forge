# UI cleanup: audit and plan (2026-12-05)

Looked at every screen at 1280×800 and 375×812. Colours and fonts stay as they are. No engine, parser or format changes.

## Worst problems

1. A creature sheet is one very long page (11 sections; a Wizard with one action open is about 4,700 px).
2. An open action shows about 30 "special mechanics" fields, nearly all of them rare.
3. The Forge sidebar has an uneven block of four buttons, two of which duplicate the Party "＋". On a phone the sidebar fills the first screen and more.
4. The encounter page puts six settings above the creatures and the odds.
5. War Table: about 360 px of header before the map; seed controls take room in the run bar; the encounter tabs show a stray vertical scrollbar.
6. War Table setup panel: 19 paint tools at once; "Rules" and "AI" are mixed (four rules selects sit under AI) and long help paragraphs are always open.
7. War Table results: the "Watch a fight" buttons sit under the charts.
8. Long hints on the import, character and library pages push the controls apart.

## New layout

- Masthead: one compact row.
- Forge sidebar: Party (with "＋ Add"), Encounters (with "＋ New encounter"), then "Add creatures" (Statblock, Library) and Save & load. The "＋ Character" tool is dropped (same as Party "＋ Add"). Narrow screens: the sidebar folds behind one button.
- Creature sheet tabs: Core (toughness, saves, actions) · Spells & resources · Movement & defences · Tactics · Advanced (custom mechanics, export details). Warnings stay above the tabs.
- Action editor: "Special mechanics" folds, showing how many are set.
- Encounter page: creatures, then quick odds, then fight settings (map and light shown; surprise, rest, exhaustion, lair folded, with a summary of what is set).
- Character, import and save pages: long hints fold; Save & load is split into Save and Load.
- War Table: smaller header, seed under "Seed" fold, tabs fixed.
- Setup panel tabs: Map · Fight (surprise, grapple, climbing, party down, pre-fight buffs, morale) · Rules (editions) · AI (knowledge). Common paint tools shown, the rest under "More terrain".
- Results: watch buttons directly under the headline numbers.
