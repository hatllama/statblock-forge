/* The statblock parser's files, in load order: the one place the list lives.
   index.html has the same files in the same order as script tags (`npm test` checks it), and every Node script that
   parses statblocks loads them from here, after js/spell-data.js. Each file is its own closure; free helpers and
   constants reach later files through one object, ParserKit: `const { … } = KIT;` at the top,
   `Object.assign(KIT, { … });` at the end. A helper can only come from an earlier file. */
'use strict';
const PARSER_FILES = [
  'js/parser/text.js',
  'js/parser/header.js',
  'js/parser/entries.js',
  'js/parser/traits.js',
  'js/parser/patterns.js',
  'js/parser/patterns-homebrew.js',
  'js/parser/items.js',
  'js/parser/multiattack.js',
  'js/statblock-parser.js',
  'js/statblock-unread.js',
];

module.exports = { PARSER_FILES };
