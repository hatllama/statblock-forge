/* Odds runner: plays many seeded days without freezing the page, and lets the caller cancel.
   OddsRunner.start({ day, opts, seeds, onProgress(done, total) }) returns { done, cancel }:
   `done` resolves to [{ seed, res }] in seed order (the same list the old loop built, so TacEngine.summarize gives the same
   numbers), or to null when cancelled. It rejects only when the engine itself throws.
   How: a pool of Web Workers (js/odds-worker.js), each loading the engine files this page loaded (read from its script tags).
   When workers are not available (file://, a browser without them, a worker that fails to start) the same runs are played on
   the page's thread in slices of about 40 ms with a pause between them, so the page stays usable and Cancel still works.
   Plain globals, no build step; the engine is only touched through TacEngine (fallback) or the worker. Safari-safe syntax. */
(function (root) {
'use strict';
// workers: up to 10 on a desktop with 12 or more hardware threads (about a quarter faster than 6 there), up to 6 on anything smaller (phones, laptops)
const SLICE_MS = 40, MAX_WORKERS = 6, MANY_CORES = 12, MAX_WORKERS_MANY = 10;

/* the worker's address and the engine files' addresses, from the script tags (keeps their ?v= versions); null when this page has none */
function sources() {
  if (typeof document === 'undefined' || !document.getElementsByTagName) return null;
  const tags = Array.prototype.slice.call(document.getElementsByTagName('script'));
  const me = tags.filter(t => t.src && /\/odds-runner\.js(\?|$)/.test(t.src))[0];
  const eng = tags.filter(t => t.src && /\/js\/engine\/[^/?]+\.js(\?|$)/.test(t.src)).map(t => t.src);
  if (!me || !eng.length) return null;
  return { worker: me.src.replace(/odds-runner\.js/, 'odds-worker.js'), scripts: eng };
}
function poolSize(total) {
  const hc = (root.navigator && root.navigator.hardwareConcurrency) || 2;
  return Math.max(1, Math.min(hc >= MANY_CORES ? MAX_WORKERS_MANY : MAX_WORKERS, hc - 1, total));
}

function start(job) {
  const seeds = job.seeds, total = seeds.length, runs = new Array(total);
  let finished = 0, cancelled = false, workers = [], ended = false, resolveDone, rejectDone;
  const done = new Promise((res, rej) => { resolveDone = res; rejectDone = rej; });
  const progress = () => { if (job.onProgress) job.onProgress(finished, total); };
  const stopWorkers = () => { workers.forEach(w => { try { w.terminate(); } catch (e) {} }); workers = []; };
  const end = (fn, v) => { if (ended) return; ended = true; stopWorkers(); fn(v); };
  const result = () => seeds.map((seed, i) => runs[i]);

  /* the page's own thread, in short slices */
  function inline() {
    stopWorkers();
    let next = 0;
    const step = () => {
      if (ended) return;
      if (cancelled) { end(resolveDone, null); return; }
      const t0 = Date.now();
      try {
        while (next < total && Date.now() - t0 < SLICE_MS) {
          if (!runs[next]) { runs[next] = { seed: seeds[next], res: root.TacEngine.runDay(job.day, Object.assign({}, job.opts, { seed: seeds[next] })) }; finished++; }
          next++;
        }
      } catch (err) { end(rejectDone, err); return; }
      progress();
      if (next >= total) end(resolveDone, result());
      else setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }

  function pooled(src) {
    let queue = 0, failed = false;
    const fallBack = () => { if (failed || ended) return; failed = true; inline(); };
    try {
      const n = poolSize(total);
      for (let k = 0; k < n; k++) {
        const w = new root.Worker(src.worker);
        workers.push(w);
        const pull = () => { if (queue < total && !cancelled) { const i = queue++; w.postMessage({ type: 'run', i, seed: seeds[i] }); } };
        w.onmessage = ev => {
          const m = ev.data || {};
          if (ended || failed) return;
          if (m.type === 'ready') pull();
          else if (m.type === 'done') {
            runs[m.i] = { seed: m.seed, res: m.res }; finished++; progress();
            if (finished >= total) end(resolveDone, result()); else pull();
          } else if (m.type === 'fail') fallBack();
        };
        w.onerror = fallBack;
        w.postMessage({ type: 'init', scripts: src.scripts, day: job.day, opts: job.opts });
      }
    } catch (err) { fallBack(); }
  }

  progress();
  const src = (typeof root.Worker === 'function') ? sources() : null;
  if (!total) end(resolveDone, []);
  else if (src) pooled(src); else inline();
  return { done, cancel: () => { cancelled = true; if (workers.length) end(resolveDone, null); } };
}

root.OddsRunner = { start, sources };
})(typeof window !== 'undefined' ? window : globalThis);
