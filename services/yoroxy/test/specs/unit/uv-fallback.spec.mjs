/*
 * Ultraviolet fallback, without a browser: container-fallback.js decides
 * when to switch from Scramjet to Ultraviolet and how to hand a URL to the
 * Lanthanum Browser parent, and the vendored UV configuration stays under
 * its own /browser/uv/ scope with the Bare endpoint at /browser/bare/.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const PUBLIC = new URL('../../../public/', import.meta.url);
const FALLBACK_SOURCE = fs.readFileSync(new URL('assets/js/container/container-fallback.js', PUBLIC), 'utf8');

function loadFallback({
  baseURI = 'https://proxy.example/browser/container.html?lanthanum=1',
  href = baseURI,
  top = false,
  parent = null,
  onPostMessage = null,
  WebSocket: CustomWebSocket = undefined,
} = {}) {
  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.closed = false;
      sockets.push(this);
    }
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
    emit(type) {
      for (const fn of this.listeners[type] || []) fn({});
    }
    close() {
      this.closed = true;
    }
  }
  const messageListeners = new Set();
  const replaced = [];
  const posted = [];
  const parentObject = top ? null : (parent || {
    postMessage(data, origin) {
      posted.push({ data, origin });
      if (onPostMessage) onPostMessage(data);
    },
  });
  const win = {
    document: { baseURI },
    location: { href, replace: (url) => replaced.push(url) },
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'message') messageListeners.delete(fn);
    },
    setTimeout,
    clearTimeout,
    URL,
    Yoroxy: {
      config: { WISP_PATH: '/browser/wisp/' },
      url: { abs: (p) => new URL(p, baseURI).href },
    },
  };
  win.WebSocket = CustomWebSocket === undefined ? FakeWebSocket : CustomWebSocket;
  win.parent = top ? win : parentObject;
  const context = vm.createContext({
    window: win,
    URL,
    console,
    setTimeout,
    clearTimeout,
    Date,
    encodeURIComponent,
    Promise,
  });
  vm.runInContext(FALLBACK_SOURCE, context, { filename: 'container-fallback.js' });
  return {
    fallback: win.Yoroxy.containerFallback.create(),
    win,
    sockets,
    replaced,
    posted,
    parentObject,
    dispatch(event) {
      for (const fn of messageListeners) fn(event);
    },
  };
}

describe('Ultraviolet fallback', () => {
  it('?engine=uv skips the Wisp probe and goes straight to Ultraviolet', async () => {
    const h = loadFallback({ baseURI: 'https://proxy.example/browser/container.html?engine=uv' });
    assert.equal(await h.fallback.shouldFallback(), true);
    assert.equal(h.sockets.length, 0, 'no WebSocket probe was made');
  });

  it('a Wisp WebSocket that opens keeps Scramjet; the result is cached', async () => {
    const h = loadFallback();
    assert.equal(h.sockets.length, 0);
    const answer = h.fallback.shouldFallback();
    assert.equal(h.sockets.length, 1);
    assert.equal(h.sockets[0].url, 'wss://proxy.example/browser/wisp/');
    h.sockets[0].emit('open');
    assert.equal(await answer, false);
    assert.equal(await h.fallback.shouldFallback(), false, 'second navigation uses the cache');
    assert.equal(h.sockets.length, 1);
  });

  it('an error, a close before open, a timeout or no WebSocket at all falls back', async () => {
    for (const fail of ['error', 'close']) {
      const h = loadFallback();
      const answer = h.fallback.shouldFallback();
      h.sockets[0].emit(fail);
      assert.equal(await answer, true, fail);
      assert.equal(await h.fallback.shouldFallback(), true, `${fail}: cached`);
      assert.equal(h.sockets.length, 1, `${fail}: cached`);
    }

    const throwing = loadFallback({
      WebSocket: function Throwing() { throw new Error('blocked'); },
    });
    assert.equal(await throwing.fallback.shouldFallback(), true);

    const none = loadFallback({ WebSocket: null });
    assert.equal(await none.fallback.shouldFallback(), true);
  });

  it('open() ignores non-http(s) URLs', async () => {
    const h = loadFallback();
    assert.equal(await h.fallback.open('javascript:alert(1)'), 'none');
    assert.equal(await h.fallback.open('file:///etc/passwd'), 'none');
    assert.equal(h.posted.length, 0);
  });

  it('open() hands a URL to the parent and resolves parent on a matching ack', async () => {
    const h = loadFallback();
    const answer = h.fallback.open('https://example.com/page');
    assert.equal(h.posted.length, 1);
    const { data, origin } = h.posted[0];
    assert.equal(origin, '*');
    assert.equal(data.source, 'lanthanum-browser');
    assert.equal(data.type, 'proxy-fallback');
    assert.equal(data.url, 'https://example.com/page');
    assert.equal(typeof data.id, 'string');

    // Ack from another window, or with the wrong id, is ignored.
    h.dispatch({ source: {}, data: { source: 'lanthanum-browser', type: 'proxy-fallback-ack', id: data.id } });
    h.dispatch({ source: h.parentObject, data: { source: 'lanthanum-browser', type: 'proxy-fallback-ack', id: 'other' } });
    h.dispatch({
      source: h.parentObject,
      data: { source: 'lanthanum-browser', type: 'proxy-fallback-ack', id: data.id },
    });
    assert.equal(await answer, 'parent');
  });

  it('open() resolves self when the parent does not acknowledge', async () => {
    const h = loadFallback();
    const started = Date.now();
    assert.equal(await h.fallback.open('https://example.com/'), 'self');
    assert.ok(Date.now() - started >= 300, 'waited for the acknowledgement');
    assert.equal(h.replaced.length, 0, 'the caller decides where to load the page');
  });

  it('open() replaces a top-level document with the Ultraviolet page', async () => {
    const h = loadFallback({ top: true });
    assert.equal(await h.fallback.open('https://example.com/a b'), 'top');
    assert.equal(
      h.replaced[0],
      'https://proxy.example/browser/uv.html?lanthanum=1&goto=https%3A%2F%2Fexample.com%2Fa%2520b',
    );
  });

  it('the vendored Ultraviolet configuration stays under /browser/uv/ and uses /browser/bare/', () => {
    const self = {};
    const codec = { xor: { encode: (s) => s, decode: (s) => s } };
    const context = vm.createContext({ self, Ultraviolet: { codec } });
    vm.runInContext(fs.readFileSync(new URL('uv/uv.config.js', PUBLIC), 'utf8'), context, {
      filename: 'uv.config.js',
    });
    const cfg = self.__uv$config;
    assert.equal(cfg.prefix, '/browser/uv/service/');
    assert.ok(cfg.prefix.startsWith('/browser/uv/'), 'the proxy prefix is below the service worker scope');
    assert.equal(cfg.encodeUrl, codec.xor.encode);
    assert.equal(cfg.decodeUrl, codec.xor.decode);
    for (const key of ['handler', 'client', 'bundle', 'config', 'sw']) {
      assert.ok(cfg[key].startsWith('/browser/uv/'), `${key} is under /browser/uv/`);
      assert.ok(fs.existsSync(new URL(cfg[key].slice('/browser/'.length), PUBLIC)), `${cfg[key]} exists`);
    }
    assert.equal(cfg.bare, '/browser/bare/');

    // The stock worker imports the bundle, config and uv.sw.js by relative name.
    const sw = fs.readFileSync(new URL('uv/sw.js', PUBLIC), 'utf8');
    assert.match(sw, /importScripts\('uv\.bundle\.js'\)/);
    assert.match(sw, /importScripts\('uv\.config\.js'\)/);
    assert.match(sw, /importScripts\(__uv\$config\.sw \|\| 'uv\.sw\.js'\)/);

    // The page loads the same-origin vendored scripts and its own bundle.
    const html = fs.readFileSync(new URL('uv.html', PUBLIC), 'utf8');
    assert.match(html, /<script src="\/browser\/uv\/uv\.bundle\.js"><\/script>/);
    assert.match(html, /<script src="\/browser\/uv\/uv\.config\.js"><\/script>/);
    assert.match(html, /<script src="\/browser\/uv\/bare-mux\.js"><\/script>/);
    assert.match(html, /<script src="\/browser\/assets\/dist\/uv\.js\?v=[0-9a-f]{12}"><\/script>/);

    // The client registers its worker under /browser/uv/ and targets /browser/bare/.
    const app = fs.readFileSync(new URL('assets/js/uv/uv-app.js', PUBLIC), 'utf8');
    assert.match(app, /var SW_SCRIPT = '\/browser\/uv\/sw\.js';/);
    assert.match(app, /var SW_SCOPE = '\/browser\/uv\/';/);
    assert.match(app, /var BARE_ENDPOINT = '\/browser\/bare\/';/);
    for (const rel of ['uv/sw.js', 'uv/worker.js', 'uv/bare-client.mjs', 'uv/bare-mux.js']) {
      assert.ok(fs.existsSync(new URL(rel, PUBLIC)), rel);
    }
  });

  it('?engine=scramjet disables the fallback and never asks the parent for Ultraviolet', async () => {
    const h = loadFallback({
      baseURI: 'https://proxy.example/browser/container.html?lanthanum=1&engine=scramjet',
    });
    assert.equal(await h.fallback.shouldFallback(), false);
    assert.equal(h.sockets.length, 0, 'no WebSocket probe was made');
    assert.equal(await h.fallback.open('https://example.com/'), 'none');
    assert.equal(h.posted.length, 0, 'no fallback request is sent to the parent');
    assert.equal(h.replaced.length, 0);
  });

  it('an unknown engine parameter keeps the automatic behaviour', async () => {
    const h = loadFallback({ baseURI: 'https://proxy.example/browser/container.html?engine=other' });
    const answer = h.fallback.shouldFallback();
    assert.equal(h.sockets.length, 1, 'the Wisp probe still runs');
    h.sockets[0].emit('open');
    assert.equal(await answer, false);
  });
});

describe('Browser engine setting', () => {
  const SETTINGS_FILE = new URL('../../../../../js/kernel/services/browser-settings.js', import.meta.url);

  function loadBrowserSettings(initial = {}) {
    const store = new Map(Object.entries(initial));
    const events = [];
    const localStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); },
    };
    class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    }
    const global = {
      location: { protocol: 'https:', origin: 'https://os.example' },
      localStorage,
      dispatchEvent: (event) => { events.push(event); return true; },
    };
    const context = vm.createContext({ window: global, CustomEvent, URL, String });
    vm.runInContext(fs.readFileSync(SETTINGS_FILE, 'utf8'), context, {
      filename: 'browser-settings.js',
    });
    return { settings: global.LanthanumBrowserSettings, store, events };
  }

  it('defaults to automatic and maps the choice to the container engine parameter', () => {
    const { settings } = loadBrowserSettings();
    assert.equal(settings.getEngine(), 'auto');
    assert.equal(settings.getEngineParam(), '');
  });

  it('saves Scramjet, Ultraviolet and automatic, announcing each change', () => {
    const { settings, store, events } = loadBrowserSettings();

    assert.equal(settings.saveEngine('scramjet'), 'scramjet');
    assert.equal(store.get('lanthanum:browser:engine'), 'scramjet');
    assert.equal(settings.getEngineParam(), 'scramjet');
    assert.equal(events.at(-1).type, 'lanthanum-browser-engine-change');
    assert.equal(events.at(-1).detail, 'scramjet');

    settings.saveEngine('ultraviolet');
    assert.equal(settings.getEngine(), 'ultraviolet');
    assert.equal(settings.getEngineParam(), 'uv');
    assert.equal(events.at(-1).detail, 'ultraviolet');

    settings.saveEngine('auto');
    assert.equal(settings.getEngine(), 'auto');
    assert.equal(settings.getEngineParam(), '');
    assert.equal(store.has('lanthanum:browser:engine'), false, 'auto is the stored default');
    assert.equal(events.at(-1).detail, 'auto');
  });

  it('refuses an unknown engine and ignores a corrupted stored value', () => {
    const { settings, store, events } = loadBrowserSettings();
    assert.throws(() => settings.saveEngine('ie'), /未対応/);
    assert.equal(store.has('lanthanum:browser:engine'), false);
    assert.equal(events.length, 0);

    const corrupted = loadBrowserSettings({ 'lanthanum:browser:engine': 'bogus' });
    assert.equal(corrupted.settings.getEngine(), 'auto');
    assert.equal(corrupted.settings.getEngineParam(), '');
  });
});

/* The XOR codec the vendored uv.config.js selects (Ultraviolet.codec.xor),
 * written out here so the shell's codec can be compared against the
 * algorithm the worker uses. */
const UV_XOR = {
  encode(value) {
    let out = '';
    for (let i = 0; i < value.length; i++) {
      out += i % 2 ? String.fromCharCode(value.charCodeAt(i) ^ 2) : value[i];
    }
    return encodeURIComponent(out);
  },
};

function loadUrlUtils() {
  const win = { document: { baseURI: 'https://proxy.example/browser/container.html' } };
  const context = vm.createContext({
    window: win, document: win.document, URL, URLSearchParams,
    encodeURIComponent, decodeURIComponent,
  });
  for (const rel of ['assets/js/common/config.js', 'assets/js/common/url-utils.js']) {
    vm.runInContext(fs.readFileSync(new URL(rel, PUBLIC), 'utf8'), context, { filename: rel });
  }
  return win.Yoroxy;
}

describe('Ultraviolet proxied URLs in the shell', () => {
  it('ultravioletPath() uses the UV prefix and the XOR codec on the whole URL', () => {
    const Y = loadUrlUtils();
    assert.equal(Y.config.UV_PROXY_PREFIX, '/browser/uv/service/');
    const real = 'https://example.com/a b?x=1&y=a%20b#frag';
    assert.equal(
      Y.url.ultravioletPath(real),
      '/browser/uv/service/' + UV_XOR.encode(new URL(real).href),
    );
    assert.equal(
      Y.url.ultravioletPath('https://example.com/'),
      '/browser/uv/service/' + UV_XOR.encode('https://example.com/'),
    );
  });

  it('decodeProxyPath() and fromLocation() recover the real URL', () => {
    const Y = loadUrlUtils();
    for (const real of [
      'https://example.com/',
      'https://example.com/a%20b/c?x=1&y=2#section',
      'http://sub.example.org:8080/path?q=a+b#top',
      'https://example.com/%E6%97%A5%E6%9C%AC%E8%AA%9E?q=a%20b',
    ]) {
      const u = new URL(Y.url.ultravioletPath(real), 'https://proxy.example');
      assert.equal(Y.url.decodeProxyPath(u.pathname, u.search, u.hash), new URL(real).href, real);
      assert.deepEqual(
        JSON.parse(JSON.stringify(Y.url.fromLocation(u.href))),
        { kind: 'web', url: new URL(real).href },
        real,
      );
    }
  });

  it('a raw query or fragment the browser appended stays in its place', () => {
    const Y = loadUrlUtils();
    const encoded = UV_XOR.encode('https://example.com/form');
    const path = '/browser/uv/service/' + encoded;
    assert.equal(
      Y.url.decodeProxyPath(path, '?q=hello&page=2', ''),
      'https://example.com/form?q=hello&page=2',
    );
    assert.equal(
      Y.url.decodeProxyPath(path, '', '#bottom'),
      'https://example.com/form#bottom',
    );
  });

  it('a malformed, empty or non-http proxied path is undecodable, not a web URL', () => {
    const Y = loadUrlUtils();
    const bad = [
      '/browser/uv/service/%E0%A4%A',
      '/browser/uv/service/',
      '/browser/uv/service/not-a-url',
      '/browser/uv/service/' + UV_XOR.encode('javascript:alert(1)'),
      '/browser/uv/service/' + UV_XOR.encode('data:text/html,hi'),
    ];
    for (const pathname of bad) {
      const href = 'https://proxy.example' + pathname;
      assert.equal(Y.url.decodeProxyPath(pathname, '', ''), null, pathname);
      assert.deepEqual(
        JSON.parse(JSON.stringify(Y.url.fromLocation(href))),
        { kind: 'web', url: href, undecodable: true },
        pathname,
      );
    }
    // Files under /browser/uv/ that are not proxied paths stay ordinary URLs.
    const asset = 'https://proxy.example/browser/uv/uv.bundle.js';
    assert.equal(Y.url.decodeProxyPath('/browser/uv/uv.bundle.js', '', ''), null);
    assert.deepEqual(
      JSON.parse(JSON.stringify(Y.url.fromLocation(asset))),
      { kind: 'web', url: asset },
    );
  });

  it('canFallback() follows the forced engine parameter', () => {
    const auto = loadFallback();
    assert.equal(auto.fallback.canFallback(), true);
    const uv = loadFallback({ baseURI: 'https://proxy.example/browser/container.html?engine=uv' });
    assert.equal(uv.fallback.canFallback(), true);
    const scramjet = loadFallback({
      baseURI: 'https://proxy.example/browser/container.html?engine=scramjet',
    });
    assert.equal(scramjet.fallback.canFallback(), false);
  });
});

