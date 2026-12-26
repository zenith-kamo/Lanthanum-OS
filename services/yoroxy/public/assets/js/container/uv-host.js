/*
 * The Ultraviolet service worker and transport host, in
 * internal/uv-host.html.
 *
 * Ultraviolet needs two things set up before a proxied page can load:
 * its service worker registered under /browser/uv/, and the shared
 * bare-mux worker given the bare-client transport that talks to the
 * server's HTTP Bare endpoint (/browser/bare/). The registration needs a
 * real document (the shell may run in an about:blank window, which has no
 * service-worker client), and the transport connection must stay in a
 * same-origin window client so the Ultraviolet worker can ask it for the
 * bare-mux port when it proxies a request. This hidden document is both.
 *
 * The shell calls window.__yoroxyUVHost same-origin:
 *   ensure(budgetMs): Promise<void>   register the worker (once per page
 *                                     load, waiting for activation) and
 *                                     configure the transport, within the
 *                                     caller's budget
 *
 * A failed or timed-out start poisons this document: the partial
 * registration / transport state is not retried in place. The shell
 * discards the host iframe and retries on a fresh host within its own
 * deadline (container-ultraviolet.js). Nothing here is retried in place.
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

  /*
   * The budget ensure() runs under when the shell passes none (a direct
   * call). The shell owns the budget in normal use and passes what
   * remains of it, so the two sides share one deadline.
   */
  var DEFAULT_ENSURE_BUDGET_MS = 14000;

  var connection = null; // the configured BareMuxConnection
  var ensuring = null;
  var poisoned = null; // Error once this document can no longer serve

  function poison(err) {
    if (!poisoned) {
      poisoned = err instanceof Error ? err : new Error(String(err || 'Ultraviolet host failed'));
    }
    return poisoned;
  }

  function withTimeout(promise, ms, message) {
    if (!(ms > 0)) return Promise.reject(new Error(message));
    var timer = null;
    return Promise.race([
      Promise.resolve(promise),
      new Promise(function (_resolve, reject) {
        timer = setTimeout(function () { reject(new Error(message)); }, ms);
      })
    ]).then(function (value) {
      clearTimeout(timer);
      return value;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  /*
   * Resolves once the registration has an activated worker. A worker that
   * becomes redundant is replaced by whichever worker the registration
   * offers next (including one that appears through updatefound); only
   * when none is left does the wait fail.
   */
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
          settle(reject, new Error('The Ultraviolet service worker became redundant'));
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
        settle(reject, new Error('The Ultraviolet service worker did not activate in time'));
      }, SW_TIMEOUT_MS);
      registration.addEventListener('updatefound', onUpdateFound);
      watch(candidate());
    });
  }

  function registerWorker() {
    if (!global.navigator || !global.navigator.serviceWorker ||
        typeof global.navigator.serviceWorker.register !== 'function') {
      return Promise.reject(new Error('Service workers are not available in this document'));
    }
    var registration;
    try {
      registration = global.navigator.serviceWorker.register(
        new URL(SW_SCRIPT, global.location.href).pathname,
        { scope: new URL(SW_SCOPE, global.location.href).pathname });
    } catch (err) {
      return Promise.reject(err);
    }
    return withTimeout(Promise.resolve(registration).then(whenActivated),
      SW_TIMEOUT_MS + 500, 'The Ultraviolet service worker did not activate in time');
  }

  function configureTransport() {
    if (!global.BareMux || typeof global.BareMux.BareMuxConnection !== 'function') {
      return Promise.reject(new Error('The Bare transport helper did not load'));
    }
    if (typeof global.SharedWorker !== 'function') {
      return Promise.reject(new Error('Shared workers are not available in this browser'));
    }
    var next = new global.BareMux.BareMuxConnection(WORKER_SCRIPT);
    var endpoint = new URL(BARE_ENDPOINT, global.location.href).href;
    return withTimeout(next.setTransport(TRANSPORT_SCRIPT, [endpoint]),
      TRANSPORT_TIMEOUT_MS, 'The server connection did not start in time').then(function () {
      return next;
    });
  }

  function ensure(budgetMs) {
    if (poisoned) return Promise.reject(poisoned);
    if (connection) return Promise.resolve();
    if (ensuring) return ensuring;
    var budget = budgetMs > 0 ? budgetMs : DEFAULT_ENSURE_BUDGET_MS;
    var created = null;
    var work = Promise.resolve().then(function () {
      if (poisoned) throw poisoned;
      return registerWorker();
    }).then(function () {
      if (poisoned) throw poisoned;
      return configureTransport();
    }).then(function (configured) {
      created = configured;
    });
    var timer = null;
    ensuring = Promise.race([
      work,
      new Promise(function (_resolve, reject) {
        timer = setTimeout(function () {
          reject(new Error('Ultraviolet start timed out'));
        }, budget);
      })
    ]).then(function () {
      clearTimeout(timer);
      if (poisoned) throw poisoned;
      connection = created;
      ensuring = null;
    }, function (err) {
      clearTimeout(timer);
      /* No in-place retry: partial registration / transport state cannot
       * be torn down reliably, so the document is poisoned and the shell
       * replaces the host iframe wholesale. Work still running behind a
       * timeout finds the document poisoned and hands nothing out. */
      ensuring = null;
      throw poison(err);
    });
    return ensuring;
  }

  Object.defineProperty(global, '__yoroxyUVHost', {
    value: Object.freeze({ ensure: ensure }),
    writable: false,
    configurable: false,
    enumerable: false
  });
})(window);
