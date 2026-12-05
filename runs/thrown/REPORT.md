# Thrown weapons on imported sheets

A handaxe, javelin, spear, dagger, light hammer or trident listed at its throwing range (D&D Beyond and Foundry imports) was read as a
ranged attack only: no Divine Smite, no opportunity attack, no melee features, even at 5 ft.

Fix: `splitThrown` (`js/sheet-reader.js`) makes it two attacks, the swing at 5 ft and "(Thrown)" at the throwing range. A sheet that
already lists both is left with one of each; darts and other ranged weapons are unchanged.

`npm test` 2529/2529 (new check on the D&D Beyond paladin's Javelin). No engine change. Not checked by hand in the browser.
Characters already imported need re-importing.
