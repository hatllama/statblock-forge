/* Odds worker: plays one day per message, off the page's thread (js/odds-runner.js starts it).
   It loads the engine files the page lists (the engine is DOM-free and seeded per run, so a run gives the same
   result here as on the page) and answers { type: 'run', i, seed } with the day's results.
   Messages in:  { type: 'init', scripts: [urls], day, opts }   then   { type: 'run', i, seed }
   Messages out: { type: 'ready' } | { type: 'done', i, seed, res } | { type: 'fail', error } */
'use strict';
let DAY = null, OPTS = null;
self.onmessage = function (e) {
  const m = e.data || {};
  try {
    if (m.type === 'init') {
      importScripts.apply(self, m.scripts);
      if (!self.TacEngine || !self.TacEngine.runDay) throw new Error('the engine files did not define TacEngine');
      DAY = m.day; OPTS = m.opts || {};
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'run') {
      const res = self.TacEngine.runDay(DAY, Object.assign({}, OPTS, { seed: m.seed }));
      self.postMessage({ type: 'done', i: m.i, seed: m.seed, res });
    }
  } catch (err) {
    self.postMessage({ type: 'fail', error: String((err && err.message) || err) });
  }
};
