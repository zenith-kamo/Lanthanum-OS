'use strict';

(function (global) {
  const KEY = 'lanthanum:browser:instance';
  const DEFAULT_INSTANCE = 'http://localhost:5500/browser';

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

  global.LanthanumBrowserSettings = Object.freeze({
    normalize,
    getInstance() {
      return normalize(localStorage.getItem(KEY) || DEFAULT_INSTANCE);
    },
    saveInstance(value) {
      const instance = normalize(value);
      localStorage.setItem(KEY, instance);
      global.dispatchEvent(new CustomEvent('lanthanum-browser-instance-change', {
        detail: instance,
      }));
      return instance;
    },
  });
})(window);
