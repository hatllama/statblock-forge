/* The feedback form. The site has no server, so "Send" posts the text to Web3Forms (https://web3forms.com), which
   emails it to the address the access key was made for. The visitor needs no account. The key is meant to be public:
   it only lets someone send to that inbox, and it does not show the address.
   Only the page, the version and the browser are added: nothing from the party or the encounters. */
(function () {
  'use strict';
  var SEND_URL = 'https://api.web3forms.com/submit';
  var ACCESS_KEY = '419ed44e-88e0-47d5-996d-822ef87e01a0';   // from web3forms.com, for the inbox that gets the feedback
  var TYPES = { bug: 'Bug', idea: 'Idea', other: 'Other' };
  var byId = function (id) { return document.getElementById(id); };
  var sending = false;

  function pageName() {
    if (currentView === 'war') return 'War Table';
    return 'Forge (' + ((sel && sel.kind) || 'start') + ')';
  }
  function context() {
    return [
      'Version: ' + siteVersion(),     // js/help.js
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
  function status(text) { byId('fbStatus').textContent = text; }
  function needText() {
    status('Write a short description first.');
    byId('fbText').focus();
  }
  function show(on) {
    byId('fbPanel').hidden = !on;
    if (on) { status(''); byId('fbContext').textContent = context(); byId('fbText').focus(); } else byId('fbBtn').focus();
  }

  /* what was typed stays in the form until the service says it took it */
  function send() {
    var f = read();
    if (sending) return;
    if (!f.text) return needText();
    var button = byId('fbSend');
    var finish = function (ok) {
      sending = false; button.disabled = false;
      if (ok) { byId('fbText').value = ''; byId('fbSteps').value = ''; status('Sent. Thank you.'); }
      else status('It could not be sent. Try again later, or use "Copy text" and send it another way.');
    };
    sending = true; button.disabled = true; status('Sending…');
    return fetch(SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ access_key: ACCESS_KEY, subject: 'Statblock Forge ' + title(f), from_name: 'Statblock Forge', message: body(f) })
    }).then(function (res) { return res.json(); })
      .then(function (data) { finish(!!(data && data.success)); }, function () { finish(false); });
  }
  function copy() {
    var f = read();
    if (!f.text) return needText();
    var all = title(f) + '\n\n' + body(f);
    var done = function () { status('Copied.'); };
    var fail = function () {
      var out = byId('fbCopyOut');
      out.value = all; out.hidden = false; out.focus(); out.select();
      status('Copying was blocked: the text is selected below, copy it by hand.');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(all).then(done, fail);
    fail();
  }

  byId('fbBtn').addEventListener('click', function () { show(byId('fbPanel').hidden); });
  byId('fbClose').addEventListener('click', function () { show(false); });
  byId('fbPanel').addEventListener('click', function (e) { if (e.target === byId('fbPanel')) show(false); });
  byId('fbPanel').addEventListener('keydown', function (e) { if (e.key === 'Escape') show(false); });
  byId('fbSend').addEventListener('click', send);
  byId('fbCopy').addEventListener('click', copy);
})();
