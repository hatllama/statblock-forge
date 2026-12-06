/* The feedback form. The site has no server, so nothing is stored or sent from here: the form builds a prefilled
   "new issue" link for the project's GitHub page, which the person submits there (or copies as text instead).
   Only the page, the version and the browser are added: nothing from the party or the encounters. */
(function () {
  'use strict';
  var ISSUE_URL = 'https://github.com/hatllama/statblock-forge/issues/new';
  var MAX_URL = 7000;   // GitHub refuses very long links
  var TYPES = { bug: 'Bug', idea: 'Idea', other: 'Other' };
  var byId = function (id) { return document.getElementById(id); };

  /* the newest ?v= on the page's scripts: which release this visitor is running */
  function version() {
    var best = '';
    Array.prototype.forEach.call(document.querySelectorAll('script[src]'), function (s) {
      var m = /[?&]v=([\w.-]+)/.exec(s.getAttribute('src') || '');
      if (m && m[1] > best) best = m[1];
    });
    return best || 'unknown';
  }
  function pageName() {
    if (currentView === 'war') return 'War Table';
    return 'Forge (' + ((sel && sel.kind) || 'start') + ')';
  }
  function context() {
    return [
      'Version: ' + version(),
      'Page: ' + pageName(),
      'Window: ' + window.innerWidth + ' x ' + window.innerHeight,
      'Browser: ' + navigator.userAgent
    ].join('\n');
  }
  function read() {
    return { type: TYPES[byId('fbType').value] ? byId('fbType').value : 'other', text: byId('fbText').value.trim(), steps: byId('fbSteps').value.trim() };
  }
  function title(f) {
    var first = Array.from(f.text.split('\n')[0]);
    return '[' + TYPES[f.type] + '] ' + (first.length > 70 ? first.slice(0, 70).join('') + '…' : first.join(''));
  }
  function body(f) {
    return f.text + (f.steps ? '\n\n### Steps\n' + f.steps : '') + '\n\n### Context\n' + context();
  }
  function issueUrl(f) {
    var make = function (b) { return ISSUE_URL + '?title=' + encodeURIComponent(title(f)) + '&body=' + encodeURIComponent(b); };
    var full = body(f), url = make(full);
    if (url.length <= MAX_URL) return { url: url, cut: false };
    var chars = Array.from(full), note = '\n\n(Cut short: paste the full text from "Copy text".)';
    while (url.length > MAX_URL) { chars.length = Math.floor(chars.length * 0.9); url = make(chars.join('') + note); }
    return { url: url, cut: true };
  }

  /* keep the link current, so opening it is a plain link click (no pop-up blocker in the way) */
  function update() {
    var f = read(), link = byId('fbOpen');
    var made = f.text ? issueUrl(f) : null;
    link.href = made ? made.url : ISSUE_URL;
    byId('fbStatus').textContent = made && made.cut ? 'Too long for a link: use "Copy text" and paste it into the issue.' : '';
    byId('fbContext').textContent = context();
  }
  function needText() {
    byId('fbStatus').textContent = 'Write a short description first.';
    byId('fbText').focus();
  }
  function show(on) {
    byId('fbPanel').hidden = !on;
    if (on) { update(); byId('fbText').focus(); } else byId('fbBtn').focus();
  }
  function copy() {
    var f = read();
    if (!f.text) return needText();
    var all = title(f) + '\n\n' + body(f);
    var done = function () { byId('fbStatus').textContent = 'Copied.'; };
    var fail = function () {
      var out = byId('fbCopyOut');
      out.value = all; out.hidden = false; out.focus(); out.select();
      byId('fbStatus').textContent = 'Copying was blocked: the text is selected below, copy it by hand.';
    };
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(all).then(done, fail);
    fail();
  }

  byId('fbBtn').addEventListener('click', function () { show(byId('fbPanel').hidden); });
  byId('fbClose').addEventListener('click', function () { show(false); });
  byId('fbPanel').addEventListener('click', function (e) { if (e.target === byId('fbPanel')) show(false); });
  byId('fbPanel').addEventListener('keydown', function (e) { if (e.key === 'Escape') show(false); });
  ['fbType', 'fbText', 'fbSteps'].forEach(function (id) {
    byId(id).addEventListener('input', update);
    byId(id).addEventListener('change', update);
  });
  byId('fbOpen').addEventListener('click', function (e) {
    update();
    if (!read().text) { e.preventDefault(); needText(); }
  });
  byId('fbCopy').addEventListener('click', copy);
})();
