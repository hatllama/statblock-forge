/* The Help panel (how to try the site, what it does not do) and the release number it and the feedback form show.
   The words are in index.html (#helpPanel); this only opens and closes it. */

/* the newest ?v= on the page's scripts: which release this visitor is running */
function siteVersion() {
  var best = '';
  Array.prototype.forEach.call(document.querySelectorAll('script[src]'), function (s) {
    var m = /[?&]v=([\w.-]+)/.exec(s.getAttribute('src') || '');
    if (m && m[1] > best) best = m[1];
  });
  return best || 'unknown';
}

(function () {
  'use strict';
  var byId = function (id) { return document.getElementById(id); };
  function show(on) {
    byId('helpPanel').hidden = !on;
    if (on) { byId('helpVersion').textContent = siteVersion(); byId('helpClose').focus(); } else byId('helpBtn').focus();
  }
  byId('helpBtn').addEventListener('click', function () { show(byId('helpPanel').hidden); });
  byId('helpClose').addEventListener('click', function () { show(false); });
  byId('helpPanel').addEventListener('click', function (e) { if (e.target === byId('helpPanel')) show(false); });
  byId('helpPanel').addEventListener('keydown', function (e) { if (e.key === 'Escape') show(false); });
  // other places that say "Help" (the first-visit card on the Forge) carry data-help
  document.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('[data-help]')) show(true); });
})();
