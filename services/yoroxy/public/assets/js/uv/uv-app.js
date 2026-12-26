/*
 * Ultraviolet fallback browser (/browser/uv.html).
 *
 * Scramjet needs a Wisp WebSocket; when that cannot be reached, this page
 * uses Ultraviolet over the server's HTTP Bare endpoint instead. It is a
 * complete, small browser of its own: its own address bar, history buttons
 * and one proxied iframe.
 *
 * The Ultraviolet service worker is registered with scope /browser/uv/ so
 * it never takes over the Scramjet worker's /browser/ scope. That worker
 * gets its transport from the shared bare-mux worker, which this page
 * configures to load bare-client.mjs and talk to /browser/bare/.
 */
(function (global) {
  'use strict';

  var SW_SCRIPT = '/browser/uv/sw.js';
  var SW_SCOPE = '/browser/uv/';
  var WORKER_SCRIPT = '/browser/uv/worker.js';
  var TRANSPORT_SCRIPT = '/browser/uv/bare-client.mjs';
  var BARE_ENDPOINT = '/browser/bare/';
  var SW_TIMEOUT_MS = 10000;
  var TRANSPORT_TIMEOUT_MS = 12000;
  var SEARCH_URL = 'https://duckduckgo.com/?q=';
  var CONTAINER_URL = '/browser/container.html?lanthanum=1';

  var doc = global.document;
  var form = doc.getElementById('uv-form');
  var input = doc.getElementById('uv-address');
  var frame = doc.getElementById('uv-frame');
  var notice = doc.getElementById('uv-notice');
  var errorBox = doc.getElementById('uv-error');
  var errorMessage = doc.getElementById('uv-error-message');
  var retry = doc.getElementById('uv-retry');
  var back = doc.getElementById('uv-back');
  var forward = doc.getElementById('uv-forward');
  var reloadButton = doc.getElementById('uv-reload');
  var currentLabel = doc.getElementById('uv-current');
  var engineButton = doc.getElementById('uv-engine');
  if (!form || !input || !frame) return;

  /* ?engine=uv marks the page as picked in Settings (not an automatic
   * fallback): keep using Ultraviolet and hide the Scramjet return button. */
  var lockedUltraviolet = false;
  try {
    lockedUltraviolet = new URL(global.location.href).searchParams.get('engine') === 'uv';
  } catch (err) {
    lockedUltraviolet = false;
  }
  if (engineButton && lockedUltraviolet) engineButton.hidden = true;

  var config = global.__uv$config || null;
  var prefix = config && typeof config.prefix === 'string'
    ? config.prefix
    : '/browser/uv/service/';
  var ready = false;
  var starting = null;
  var startSeq = 0;
  var currentUrl = null;
  var wantedUrl = null;

  function parseHttpUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      var url = new URL(value.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      if (!url.hostname) return null;
      return url.href;
    } catch (err) {
      return null;
    }
  }

  function looksLikeHost(value) {
    if (/\s/.test(value)) return false;
    var authority = value.split(/[/?#]/)[0];
    if (!authority || authority.indexOf('@') !== -1) return false;
    var host = authority.replace(/:\d{1,5}$/, '');
    if (/^localhost$/i.test(host)) return true;
    if (/^\[[0-9a-f:.]+\]$/i.test(host)) return true;
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return true;
    return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(host);
  }

  function resolveInput(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text) return { kind: 'none' };

    if (/^https?:\/\//i.test(text)) {
      var direct = parseHttpUrl(text);
      if (direct) return { kind: 'url', url: direct };
      if (!/\s/.test(text)) return { kind: 'error', message: 'That address is not valid.' };
    }
    if (!/\s/.test(text) && text.indexOf('//') === 0) {
      var schemeRelative = parseHttpUrl('https:' + text);
      if (schemeRelative) return { kind: 'url', url: schemeRelative };
    }
    if (!/\s/.test(text)) {
      var scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text);
      var hostPort = /^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\]):\d{1,5}(?:[/?#]|$)/i.test(text);
      if (scheme && !hostPort) {
        return { kind: 'error', message: 'Only http and https addresses are supported here.' };
      }
      if (looksLikeHost(text)) {
        var host = text.split(/[/?#]/)[0].replace(/:\d{1,5}$/, '');
        var local = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(host);
        var parsed = parseHttpUrl((local ? 'http://' : 'https://') + text);
        if (parsed) return { kind: 'url', url: parsed };
        return { kind: 'error', message: 'That address is not valid.' };
      }
    }
    return { kind: 'search', url: SEARCH_URL + encodeURIComponent(text) };
  }

  function withTimeout(promise, ms, message) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error(message));
      }, ms);
      Promise.resolve(promise).then(function (value) {
        clearTimeout(timer);
        resolve(value);
      }, function (err) {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  function whenActivated(registration) {
    return new Promise(function (resolve, reject) {
      var worker = null;
      var timer = null;

      function cleanup() {
        clearTimeout(timer);
        if (worker) worker.removeEventListener('statechange', onStateChange);
        registration.removeEventListener('updatefound', onUpdateFound);
      }
      function settle(fn, arg) {
        cleanup();
        fn(arg);
      }
      function candidate() {
        var next = registration.installing || registration.waiting || registration.active;
        return next && next !== worker && next.state !== 'redundant' ? next : null;
      }
      function watch(next) {
        if (worker) worker.removeEventListener('statechange', onStateChange);
        worker = next;
        if (!worker) {
          settle(reject, new Error('The Ultraviolet service worker became redundant.'));
          return;
        }
        if (worker.state === 'activated') {
          settle(resolve, registration);
          return;
        }
        worker.addEventListener('statechange', onStateChange);
      }
      function onStateChange() {
        if (worker && worker.state === 'activated') settle(resolve, registration);
        else if (worker && worker.state === 'redundant') watch(candidate());
      }
      function onUpdateFound() {
        if (!worker || worker.state === 'redundant') watch(candidate());
      }

      if (registration.active && registration.active.state === 'activated') {
        resolve(registration);
        return;
      }
      timer = setTimeout(function () {
        settle(reject, new Error('The Ultraviolet service worker did not activate in time.'));
      }, SW_TIMEOUT_MS);
      registration.addEventListener('updatefound', onUpdateFound);
      watch(candidate());
    });
  }

  function registerWorker() {
    if (!global.navigator || !global.navigator.serviceWorker ||
        typeof global.navigator.serviceWorker.register !== 'function') {
      return Promise.reject(new Error('Service workers are not available in this browser.'));
    }
    var registration;
    try {
      registration = global.navigator.serviceWorker.register(SW_SCRIPT, { scope: SW_SCOPE });
    } catch (err) {
      return Promise.reject(err);
    }
    return withTimeout(Promise.resolve(registration).then(whenActivated),
      SW_TIMEOUT_MS + 500, 'The Ultraviolet service worker did not activate in time.');
  }

  function configureTransport() {
    if (!global.BareMux || typeof global.BareMux.BareMuxConnection !== 'function') {
      return Promise.reject(new Error('The Bare transport helper did not load.'));
    }
    if (typeof global.SharedWorker !== 'function') {
      return Promise.reject(new Error('Shared workers are not available in this browser.'));
    }
    var connection = new global.BareMux.BareMuxConnection(WORKER_SCRIPT);
    var endpoint = new URL(BARE_ENDPOINT, global.location.href).href;
    return withTimeout(connection.setTransport(TRANSPORT_SCRIPT, [endpoint]),
      TRANSPORT_TIMEOUT_MS, 'The server connection did not start in time.');
  }

  function setNotice(text, isError) {
    if (!notice) return;
    notice.textContent = text;
    if (isError) notice.classList.add('is-error');
    else notice.classList.remove('is-error');
  }

  function showError(message) {
    if (errorMessage) errorMessage.textContent = message || 'Ultraviolet could not start.';
    if (errorBox) errorBox.hidden = false;
    frame.hidden = true;
    setNotice('Ultraviolet is unavailable.', true);
  }

  function updateAddress(url, force) {
    currentUrl = url;
    if (currentLabel) currentLabel.textContent = url || 'No page loaded';
    if (url && (force || doc.activeElement !== input)) input.value = url;
  }

  function frameTargetFor(url) {
    if (!config || typeof config.encodeUrl !== 'function') {
      throw new Error('The Ultraviolet configuration did not load.');
    }
    return prefix + config.encodeUrl(url);
  }

  function loadUrl(url) {
    var valid = parseHttpUrl(url);
    if (!valid) {
      setNotice('That address is not supported by Ultraviolet.', true);
      return;
    }
    wantedUrl = valid;
    if (!ready) {
      if (currentLabel) currentLabel.textContent = valid;
      if (doc.activeElement !== input) input.value = valid;
      setNotice('Starting Ultraviolet\u2026', false);
      return;
    }
    var target;
    try {
      target = frameTargetFor(valid);
    } catch (err) {
      showError(err && err.message ? err.message : 'The Ultraviolet configuration did not load.');
      return;
    }
    updateAddress(valid, false);
    if (errorBox) errorBox.hidden = true;
    frame.hidden = false;
    setNotice("Using Ultraviolet over the server's HTTP Bare endpoint.", false);
    frame.src = target;
  }

  function decodedFrameUrl() {
    if (!config || typeof config.decodeUrl !== 'function') return null;
    var href;
    try {
      href = frame.contentWindow.location.href;
    } catch (err) {
      return null;
    }
    var origin = global.location.origin;
    if (href.slice(0, origin.length) !== origin) return null;
    var path = href.slice(origin.length);
    if (path.slice(0, prefix.length) !== prefix) return null;
    var rest = path.slice(prefix.length);
    var fromHash = '';
    var hashIndex = rest.indexOf('#');
    if (hashIndex !== -1) {
      fromHash = rest.slice(hashIndex);
      rest = rest.slice(0, hashIndex);
    }
    try {
      var decoded = parseHttpUrl(config.decodeUrl(rest));
      return decoded ? decoded + fromHash : null;
    } catch (err) {
      return null;
    }
  }

  function syncFromFrame() {
    var url = decodedFrameUrl();
    if (url && url !== currentUrl) updateAddress(url, false);
  }

  function start() {
    if (starting) return starting;
    var seq = ++startSeq;
    ready = false;
    if (errorBox) errorBox.hidden = true;
    setNotice('Starting Ultraviolet\u2026', false);
    var attempt = Promise.resolve().then(function () {
      if (!global.Ultraviolet || !config || typeof config.encodeUrl !== 'function') {
        throw new Error('The Ultraviolet scripts did not load.');
      }
      return registerWorker().then(function () {
        return configureTransport();
      });
    }).then(function () {
      if (seq !== startSeq) return;
      starting = null;
      ready = true;
      if (wantedUrl) loadUrl(wantedUrl);
      else setNotice('Enter a search or address to browse with Ultraviolet.', false);
    }, function (err) {
      if (seq !== startSeq) return;
      starting = null;
      ready = false;
      showError(err && err.message ? err.message : String(err || 'Ultraviolet could not start.'));
    });
    starting = attempt;
    return attempt;
  }

  function goBack() {
    try {
      if (frame.contentWindow) frame.contentWindow.history.back();
    } catch (err) { /* no history to move through */ }
  }

  function goForward() {
    try {
      if (frame.contentWindow) frame.contentWindow.history.forward();
    } catch (err) { /* no history to move through */ }
  }

  function reloadFrame() {
    if (!ready) {
      start();
      return;
    }
    try {
      if (!frame.hidden && frame.contentWindow &&
          frame.contentWindow.location.href !== 'about:blank') {
        frame.contentWindow.location.reload();
        return;
      }
    } catch (err) { /* fall back to a fresh proxied URL */ }
    if (currentUrl) loadUrl(currentUrl);
    else if (wantedUrl) loadUrl(wantedUrl);
  }

  function returnToScramjet() {
    if (lockedUltraviolet) return;
    var parent;
    try { parent = global.parent; } catch (err) { parent = null; }
    if (parent && parent !== global) {
      var sameOrigin;
      try {
        void parent.document;
        sameOrigin = true;
      } catch (err) {
        sameOrigin = false;
      }
      if (sameOrigin) {
        var href = '';
        var path = '';
        try {
          href = parent.location.href;
          path = parent.location.pathname;
        } catch (err) { /* handled below */ }
        var shellPath = path === '/browser/container.html' || path === '/container.html' ||
          path === '/browser/' || path === '/browser' || path === '/';
        if (shellPath) {
          try {
            var clean = new URL(href);
            clean.searchParams.delete('engine');
            parent.location.replace(clean.href);
            return;
          } catch (err) { /* fall through */ }
        }
        if (href === 'about:blank') {
          try {
            parent.location.replace(CONTAINER_URL);
            return;
          } catch (err) { /* fall through */ }
        }
      }
    }
    try {
      global.location.replace(CONTAINER_URL);
    } catch (err) { /* nothing left to do */ }
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var result = resolveInput(input.value);
    if (result.kind === 'none') return;
    if (result.kind === 'error') {
      setNotice(result.message, true);
      return;
    }
    loadUrl(result.url);
  });

  if (back) back.addEventListener('click', goBack);
  if (forward) forward.addEventListener('click', goForward);
  if (reloadButton) reloadButton.addEventListener('click', reloadFrame);
  if (retry) retry.addEventListener('click', function () { start(); });
  if (engineButton) engineButton.addEventListener('click', returnToScramjet);
  frame.addEventListener('load', syncFromFrame);

  var initialGoto;
  try {
    var query = new URL(global.location.href).searchParams.get('goto');
    initialGoto = parseHttpUrl(query);
  } catch (err) { initialGoto = null; }
  if (initialGoto) {
    wantedUrl = initialGoto;
    if (currentLabel) currentLabel.textContent = initialGoto;
    if (doc.activeElement !== input) input.value = initialGoto;
  }

  start();
})(window);
