/*
 * Fallback from Scramjet to Ultraviolet when Wisp cannot be reached.
 *
 * Scramjet carries every proxied request through one Wisp WebSocket. When
 * that WebSocket cannot open at all (the situation the fallback exists
 * for), trying to start the controller before the navigation would only
 * stall for the whole controller budget. A short WebSocket preflight tells
 * the two cases apart: an open socket means Wisp is reachable and Scramjet
 * should be used as usual; an error, close or timeout means this
 * navigation uses Ultraviolet instead (container-ultraviolet.js loads it
 * in the tab iframe of this same shell, so the browser UI is unchanged).
 *
 * The preflight result is cached briefly so one broken Wisp does not make
 * every navigation wait for the timeout again. ?engine=uv on the container
 * URL skips the probe and uses Ultraviolet directly; ?engine=scramjet turns
 * the fallback off so only Scramjet is used (the engine chosen in Settings).
 *
 * open(url) and ultravioletPage(url) are the earlier hand-off to the
 * separate /browser/uv.html page: open() asks the parent frame to replace
 * itself (a postMessage acknowledged by the Lanthanum Browser application)
 * and otherwise replaces the top-level document with ultravioletPage().
 * The shell no longer calls them for its own tabs; they stay for callers
 * that still want that page. canFallback() says whether Ultraviolet may be
 * used at all for this container URL (Scramjet was not forced).
 */
(function (global) {
  'use strict';

  var Y = (global.Yoroxy = global.Yoroxy || {});
  var C = Y.config;

  var PROBE_TIMEOUT_MS = 3000;
  var PROBE_CACHE_MS = 30000;
  var ACK_TIMEOUT_MS = 400;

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

  function create() {
    var probeCache = null; // { at, ok } - ok means Wisp opened
    var probing = null;
    var ackSeq = 0;

    /* 'uv' or 'scramjet' when the container URL forces one engine, else ''. */
    function forcedEngine() {
      function read(value) {
        try {
          var engine = new URL(value).searchParams.get('engine');
          return engine === 'uv' || engine === 'scramjet' ? engine : '';
        } catch (err) {
          return '';
        }
      }
      var fromBase = read(global.document.baseURI);
      if (fromBase) return fromBase;
      try {
        var page = new URL(global.location.href);
        if (page.protocol === 'http:' || page.protocol === 'https:') {
          var fromPage = page.searchParams.get('engine');
          if (fromPage === 'uv' || fromPage === 'scramjet') return fromPage;
        }
      } catch (err) { /* about:blank or another opaque location */ }
      return '';
    }

    function wispUrl() {
      var base = new URL('/', global.document.baseURI);
      base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
      base.pathname = C.WISP_PATH;
      return base.href;
    }

    function probeWisp() {
      if (typeof global.WebSocket !== 'function') return Promise.resolve(false);
      return new Promise(function (resolve) {
        var settled = false;
        var socket = null;
        var timer = null;
        function finish(ok) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { if (socket) socket.close(); } catch (err) { /* already closed */ }
          resolve(ok);
        }
        timer = setTimeout(function () { finish(false); }, PROBE_TIMEOUT_MS);
        try {
          socket = new global.WebSocket(wispUrl());
        } catch (err) {
          finish(false);
          return;
        }
        socket.addEventListener('open', function () { finish(true); });
        socket.addEventListener('error', function () { finish(false); });
        socket.addEventListener('close', function () { finish(false); });
      });
    }

    /* True when this navigation must use Ultraviolet instead of Scramjet. */
    function shouldFallback() {
      var forced = forcedEngine();
      if (forced === 'uv') return Promise.resolve(true);
      if (forced === 'scramjet') return Promise.resolve(false);
      var now = Date.now();
      if (probeCache && now - probeCache.at < PROBE_CACHE_MS) {
        return Promise.resolve(!probeCache.ok);
      }
      if (!probing) {
        probing = probeWisp().then(function (ok) {
          probeCache = { at: Date.now(), ok: ok };
          probing = null;
          return ok;
        }, function () {
          probeCache = { at: Date.now(), ok: false };
          probing = null;
          return false;
        });
      }
      return probing.then(function (ok) { return !ok; });
    }

    /* True when Ultraviolet may be used for this container URL: the engine
     * was not forced to Scramjet (?engine=scramjet). */
    function canFallback() {
      return forcedEngine() !== 'scramjet';
    }

    function ultravioletPage(url) {
      return Y.url.abs('/browser/uv.html?lanthanum=1&goto=' + encodeURIComponent(url));
    }

    /* Resolves to 'parent' when the parent accepted the request and will
     * replace this frame, 'self' when the caller should load the
     * Ultraviolet page into the tab iframe, or 'top' after a top-level
     * shell has replaced its own document. */
    function open(url) {
      var target = parseHttpUrl(url);
      if (!target) return Promise.resolve('none');
      /* Scramjet was chosen explicitly: a failed navigation stays an error. */
      if (forcedEngine() === 'scramjet') return Promise.resolve('none');
      var parent = null;
      try { parent = global.parent; } catch (err) { parent = null; }
      if (!parent || parent === global) {
        try { global.location.replace(ultravioletPage(target)); } catch (err) { /* nothing else to do */ }
        return Promise.resolve('top');
      }
      var id = 'fallback-' + (++ackSeq).toString(36) + '-' + Date.now().toString(36);
      return new Promise(function (resolve) {
        var settled = false;
        var timer = null;
        function finish(where) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          global.removeEventListener('message', onMessage);
          resolve(where);
        }
        function onMessage(event) {
          if (event.source !== parent) return;
          var data = event.data;
          if (!data || typeof data !== 'object') return;
          if (data.source !== 'lanthanum-browser' || data.type !== 'proxy-fallback-ack' ||
              data.id !== id) return;
          finish('parent');
        }
        global.addEventListener('message', onMessage);
        timer = setTimeout(function () { finish('self'); }, ACK_TIMEOUT_MS);
        try {
          parent.postMessage({
            source: 'lanthanum-browser',
            type: 'proxy-fallback',
            id: id,
            url: target
          }, '*');
        } catch (err) {
          finish('self');
        }
      });
    }

    return { shouldFallback: shouldFallback, canFallback: canFallback, open: open };
  }

  Y.containerFallback = { create: create };
})(window);
