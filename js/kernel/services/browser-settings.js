'use strict';

(function (global) {
  const KEY = 'lanthanum:browser:instance';
  const ENGINE_KEY = 'lanthanum:browser:engine';
  /* 自動のフォールバック先（現在のドメインの /browser に接続できないとき） */
  const FALLBACK_INSTANCE = 'https://lanthanum-os.hospitaldelninodif.gob.mx/browser';
  const ENGINES = ['auto', 'scramjet', 'ultraviolet'];

  function normalize(value) {
    let address = String(value || '').trim();
    if (!address) throw new Error('Yoroxy サーバーのアドレスを入力してください');
    if (!/^[a-z][a-z\d+.-]*:/i.test(address)) address = 'http://' + address;

    let url;
    try {
      url = new URL(address);
    } catch {
      throw new Error('サーバーのアドレスを確認してください');
    }
    const path = url.pathname.replace(/\/+$/, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        path !== '/browser' || url.search || url.hash) {
      throw new Error('http(s) のサーバーURL（例: http://localhost:5500/browser）を入力してください');
    }
    return url.origin + '/browser';
  }

  /* 現在のドメインの /browser。http(s) で開いていないときは null。 */
  function currentOriginInstance() {
    try {
      const loc = global.location;
      if (!loc || !/^https?:$/.test(loc.protocol) || !loc.origin || loc.origin === 'null') return null;
      return normalize(loc.origin + '/browser');
    } catch {
      return null;
    }
  }

  function storedInstance() {
    let raw = null;
    try {
      raw = global.localStorage.getItem(KEY);
    } catch {
      raw = null;
    }
    if (!raw || !String(raw).trim()) return null;
    try {
      return normalize(raw);
    } catch {
      return null;
    }
  }

  function getMode() {
    return storedInstance() ? 'manual' : 'auto';
  }

  function getCustom() {
    return storedInstance() || '';
  }

  /* 接続を試す順番。手動なら1つ、自動なら現在のドメイン → 固定のフォールバック先。 */
  function getCandidates() {
    const manual = storedInstance();
    if (manual) return [manual];
    const list = [];
    const local = currentOriginInstance();
    if (local) list.push(local);
    if (!list.includes(FALLBACK_INSTANCE)) list.push(FALLBACK_INSTANCE);
    return list;
  }

  function readEngine() {
    let raw = null;
    try {
      raw = global.localStorage.getItem(ENGINE_KEY);
    } catch {
      raw = null;
    }
    return ENGINES.includes(raw) ? raw : 'auto';
  }

  /* The container URL parameter (container-fallback.js): '' means auto. */
  function getEngineParam() {
    const engine = readEngine();
    return engine === 'ultraviolet' ? 'uv' : engine === 'scramjet' ? 'scramjet' : '';
  }

  function announce() {
    let instance = '';
    try {
      instance = getCandidates()[0] || '';
    } catch {
      instance = '';
    }
    global.dispatchEvent(new CustomEvent('lanthanum-browser-instance-change', {
      detail: instance,
    }));
  }

  function announceEngine() {
    global.dispatchEvent(new CustomEvent('lanthanum-browser-engine-change', {
      detail: readEngine(),
    }));
  }

  global.LanthanumBrowserSettings = Object.freeze({
    normalize,
    FALLBACK_INSTANCE,
    ENGINES,
    getMode,
    getCustom,
    getEngine() {
      return readEngine();
    },
    getEngineParam,
    saveEngine(value) {
      if (!ENGINES.includes(value)) throw new Error('未対応のプロキシエンジンです');
      try {
        if (value === 'auto') global.localStorage.removeItem(ENGINE_KEY);
        else global.localStorage.setItem(ENGINE_KEY, value);
      } catch {
        throw new Error('設定を保存できませんでした');
      }
      announceEngine();
      return value;
    },
    getCandidates,
    getInstance() {
      return getCandidates()[0];
    },
    saveInstance(value) {
      const instance = normalize(value);
      global.localStorage.setItem(KEY, instance);
      announce();
      return instance;
    },
    saveAuto() {
      try {
        global.localStorage.removeItem(KEY);
      } catch {
        /* 保存できない環境では自動のまま */
      }
      announce();
      return getCandidates()[0] || '';
    },
  });
})(window);
