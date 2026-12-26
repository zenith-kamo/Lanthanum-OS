/*
 * The shell's side of the Ultraviolet proxy. Ultraviolet needs its
 * service worker and bare-mux transport configured from a real document,
 * which lives in a hidden iframe (internal/uv-host.html) inside the shell,
 * because the shell may run in an about:blank window with no
 * service-worker client of its own. Once that host is ready, a web page
 * loads by navigating the tab's own iframe straight to the Ultraviolet
 * proxied URL (/browser/uv/service/...): the Ultraviolet worker answers
 * that navigation and the container's tab and toolbar UI is kept as is.
 *
 *   Y.containerUltraviolet.create({ onHostLost? }) -> {
 *     ensure(): Promise<void>          host loaded and Ultraviolet ready
 *     navigate(tab, url, isValid): Promise
 *                                      load a real URL into the tab,
 *                                      unless isValid() has gone false
 *                                      by the time the load would start
 *     proxiedUrl(url): string          the Ultraviolet URL for a real URL
 *     connectionState(): string        'ready' when a host has started,
 *                                      'none' otherwise
 *   }
 *
 * One budget governs a start, wherever it is spent: loading the host
 * document and registering the worker / configuring the transport all
 * draw on ULTRAVIOLET_TIMEOUT_MS, and the host is handed what remains of
 * it. A host that fails - its document did not load, or the start inside
 * it failed or timed out and poisoned it - is discarded wholesale and,
 * while attempts and budget remain, the same call starts over on a fresh
 * host within the same deadline. onHostLost, when given, is called when a
 * host that had started is discarded: pages already loaded through it
 * stay on a dead registration.
 */
(function (global) {
  'use strict';

  var Y = (global.Yoroxy = global.Yoroxy || {});

  /* The whole Ultraviolet start, host document load included. */
  var ULTRAVIOLET_TIMEOUT_MS = 15000;
  /* The host document alone may not spend the whole budget: some of it
   * must remain for the worker / transport start behind it. */
  var HOST_LOAD_TIMEOUT_MS = 10000;
  /* The host is given the budget minus this margin, so it can fail (and
   * poison itself) before the shell's own deadline discards it. */
  var HOST_BUDGET_MARGIN_MS = 1000;
  /* How many hosts one call may go through when the host it waited on is
   * discarded under it. The deadline bounds the total either way. */
  var MAX_HOST_ATTEMPTS = 3;

  /*
   * No powerful feature for the shell's own hidden host document: every
   * Permissions-Policy feature the tab delegation names
   * (tab-manager.js TAB_ALLOW) is denied here, spelled out because the
   * injected shell document has no Permissions-Policy header for this
   * frame to inherit.
   */
  var DENY_ALLOW = [
    'accelerometer', 'ambient-light-sensor', 'attribution-reporting',
    'autoplay', 'bluetooth', 'browsing-topics', 'camera',
    'clipboard-read', 'clipboard-write', 'compute-pressure',
    'display-capture', 'encrypted-media', 'fullscreen', 'gamepad',
    'geolocation', 'gyroscope', 'hid', 'identity-credentials-get',
    'idle-detection', 'interest-cohort', 'join-ad-interest-group',
    'keyboard-map', 'local-fonts', 'magnetometer', 'microphone', 'midi',
    'otp-credentials', 'payment', 'picture-in-picture',
    'publickey-credentials-create', 'publickey-credentials-get',
    'run-ad-auction', 'screen-wake-lock', 'serial', 'shared-storage',
    'shared-storage-select-url', 'speaker-selection', 'storage-access',
    'usb', 'web-share', 'window-management', 'xr-spatial-tracking'
  ].map(function (feature) { return feature + " 'none'"; }).join('; ');

  function remaining(deadline) {
    return deadline - performance.now();
  }

  /* `promise`, rejected with `message` once `ms` passes. The timer is
   * cleared however the promise settles. */
  function withTimeout(promise, ms, message) {
    if (!(ms > 0)) return Promise.reject(new Error(message));
    var timer = null;
    return Promise.race([
      promise,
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

  function create(deps) {
    deps = deps || {};
    /* The current host: { frame, promise, settled, resolve, reject,
     * discarded, discardError, discard, timer, onLoad, onError }. */
    var hostState = null;
    var hostGeneration = 0;

    /* The host document is gone or being replaced. Only the current host
     * can be dropped: a stale frame's late failure must not take down the
     * host that replaced it. Waiters on the dropped host are rejected at
     * once instead of being left to their deadlines. */
    function dropHost(frame) {
      if (!hostState || frame !== hostState.frame) return;
      var state = hostState;
      hostState = null;
      hostGeneration++;
      clearTimeout(state.timer);
      frame.removeEventListener('load', state.onLoad);
      frame.removeEventListener('error', state.onError);
      if (frame.parentNode) frame.parentNode.removeChild(frame);
      if (!state.settled) {
        state.settled = true;
        state.reject(state.discardError);
      }
      state.discard(state.discardError);
      if (state.ready && !state.deliberateDrop && deps.onHostLost) {
        try { deps.onHostLost(); } catch (err) { /* the notice must not break the drop */ }
      }
    }

    function host(deadline) {
      if (hostState) return hostState.promise;
      var frame = document.createElement('iframe');
      var state = {
        frame: frame,
        settled: false,
        timer: null,
        discardError: new Error('Ultraviolet host was discarded')
      };
      state.promise = new Promise(function (resolve, reject) {
        state.resolve = resolve;
        state.reject = reject;
      });
      state.discarded = new Promise(function (_resolve, reject) {
        state.discard = reject;
      });
      state.discarded.catch(function () {});
      function settle(fn, arg) {
        if (state.settled) return;
        state.settled = true;
        clearTimeout(state.timer);
        frame.removeEventListener('error', state.onError);
        fn(arg);
      }
      state.onLoad = function () {
        if (state.settled) {
          /* The host document navigated or reloaded after starting: its
           * registration state is gone, so drop it and let the next
           * ensure() build a fresh host. */
          dropHost(frame);
          return;
        }
        try {
          var api = frame.contentWindow.__yoroxyUVHost;
          if (!api) throw new Error('Ultraviolet host did not start');
          settle(state.resolve, { api: api, frame: frame, state: state });
        } catch (err) {
          settle(state.reject, err);
        }
      };
      state.onError = function () {
        settle(state.reject, new Error('Ultraviolet host failed to load'));
      };
      var loadBudget = Math.min(HOST_LOAD_TIMEOUT_MS, remaining(deadline));
      state.timer = setTimeout(function () {
        settle(state.reject, new Error('Ultraviolet host load timed out'));
      }, Math.max(0, loadBudget));
      frame.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;border:0;visibility:hidden';
      frame.tabIndex = -1;
      frame.title = 'Ultraviolet proxy';
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('allow', DENY_ALLOW);
      frame.addEventListener('load', state.onLoad);
      frame.addEventListener('error', state.onError);
      frame.src = Y.url.abs('/browser/internal/uv-host.html');
      hostState = state;
      document.body.appendChild(frame);
      /* A host that failed to load is discarded so the next call builds a
       * fresh one. Only when it is still the current host. */
      state.promise.catch(function () { dropHost(frame); });
      return state.promise;
    }

    /*
     * One attempt at `work(hostRef, budget)` against the current host,
     * under the shared deadline. Every way an attempt can lose its host
     * discards the host and, while attempts remain and enough of the
     * budget is left, starts over on a fresh host within the same
     * deadline. Only when attempts or budget run out is the failure
     * reported.
     */
    function attempt(deadline, attemptsLeft, work) {
      return withTimeout(host(deadline), remaining(deadline),
        'Ultraviolet host load timed out').then(function (hostRef) {
        if (hostRef.state !== hostState) {
          if (attemptsLeft > 1) return attempt(deadline, attemptsLeft - 1, work);
          throw new Error('Ultraviolet host was replaced while starting');
        }
        var budget = remaining(deadline) - HOST_BUDGET_MARGIN_MS;
        if (budget <= 0) {
          dropHost(hostRef.frame);
          throw new Error('Ultraviolet start timed out');
        }
        return withTimeout(
          Promise.race([work(hostRef, budget), hostRef.state.discarded]),
          remaining(deadline), 'Ultraviolet start timed out'
        ).then(function (value) {
          if (hostRef.state !== hostState) {
            if (attemptsLeft > 1 && remaining(deadline) > HOST_BUDGET_MARGIN_MS) {
              return attempt(deadline, attemptsLeft - 1, work);
            }
            throw new Error('Ultraviolet host was replaced while starting');
          }
          hostRef.state.ready = true;
          return value;
        }, function (err) {
          dropHost(hostRef.frame);
          if (attemptsLeft > 1 && remaining(deadline) > HOST_BUDGET_MARGIN_MS) {
            return attempt(deadline, attemptsLeft - 1, work);
          }
          throw err;
        });
      }, function (err) {
        if (attemptsLeft > 1 && remaining(deadline) > HOST_BUDGET_MARGIN_MS) {
          return attempt(deadline, attemptsLeft - 1, work);
        }
        throw err;
      });
    }

    /* The Ultraviolet proxied URL for a real http(s) URL, absolute (the
     * shell may run in an about:blank document). */
    function proxiedUrl(url) {
      return Y.url.abs(Y.url.ultravioletPath(url));
    }

    function ensure() {
      var deadline = performance.now() + ULTRAVIOLET_TIMEOUT_MS;
      return attempt(deadline, MAX_HOST_ATTEMPTS, function (hostRef, budget) {
        return hostRef.api.ensure(budget);
      }).then(function () {});
    }

    function navigate(tab, url, isValid) {
      var deadline = performance.now() + ULTRAVIOLET_TIMEOUT_MS;
      var target;
      try {
        target = proxiedUrl(url);
      } catch (err) {
        return Promise.reject(err);
      }
      return attempt(deadline, MAX_HOST_ATTEMPTS, function (hostRef, budget) {
        var generation = hostGeneration;
        /* A navigation the caller has already superseded does not even
         * wait for the worker, let alone load. */
        if (isValid && !isValid()) return null;
        return Promise.resolve(hostRef.api.ensure(budget)).then(function () {
          if (generation !== hostGeneration) {
            throw new Error('Ultraviolet host was replaced while starting');
          }
          if ((isValid && !isValid()) || tab.closed) return;
          /* Load straight into the tab iframe: the Ultraviolet worker
           * answers the proxied URL and the shell's own tab UI stays. */
          var loaded = false;
          try {
            var win = tab.iframe.contentWindow;
            if (win && win.location.href !== 'about:blank') {
              win.location.assign(target);
              loaded = true;
            }
          } catch (err) { loaded = false; }
          if (!loaded) tab.iframe.src = target;
        });
      });
    }

    function connectionState() {
      return hostState && hostState.ready ? 'ready' : 'none';
    }

    return { ensure: ensure, navigate: navigate, proxiedUrl: proxiedUrl, connectionState: connectionState };
  }

  Y.containerUltraviolet = { create: create, ULTRAVIOLET_TIMEOUT_MS: ULTRAVIOLET_TIMEOUT_MS };
})(window);
