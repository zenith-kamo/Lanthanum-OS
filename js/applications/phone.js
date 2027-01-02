'use strict';
/* アプリ: 仮想スマホ
 * Yoroxy（Lanthanum Browser の container）を埋め込み、goto で
 * Appetize.io の仮想端末ページを読み込む。プロキシエンジンと接続先は
 * ブラウザーと同じ設定（LanthanumBrowserSettings）を使う。 */
const PHONE_APP_URL =
  'https://appetize.io/embed/xc1w6f1krd589zhp22a0mgftyw?autoplay=true&debutrue&device=pixel9pro';

registerApp({
  id: 'phone',
  name: '仮想スマホ',
  icon: 'phone',
  color: ['#64d2ff', '#0a84ff'],
  /* Appetize renders the pixel9pro at 349x740 CSS px: the window is that
   * content size plus the 38px title bar. */
  w: 349,
  h: 778,
  /* コンテンツ領域の比率を固定し、リサイズでも余白ができないようにする */
  aspect: 349 / 740,
  desk: true,
  render(body) {
    const root = el('section', 'browser-app phone-app');
    const viewport = el('div', 'phone-viewport');
    const frame = el('iframe', 'browser-frame phone-frame');
    frame.title = '仮想スマホ';
    frame.allow = [
      'autoplay *', 'bluetooth *', 'camera *', 'clipboard-read *', 'clipboard-write *',
      'display-capture *', 'encrypted-media *', 'fullscreen *', 'gamepad *',
      'geolocation *', 'hid *', 'identity-credentials-get *', 'idle-detection *',
      'local-fonts *', 'microphone *', 'midi *', 'otp-credentials *', 'payment *',
      'picture-in-picture *', 'publickey-credentials-create *', 'publickey-credentials-get *',
      'screen-wake-lock *', 'serial *', 'speaker-selection *', 'storage-access *',
      'usb *', 'web-share *', 'window-management *', 'xr-spatial-tracking *',
    ].join('; ');
    frame.referrerPolicy = 'no-referrer';
    viewport.append(frame);
    root.append(viewport);
    body.append(root);

    /* Appetize は端末を 349x740 CSS px で描画し、iframe のサイズには追従しない。
     * iframe は論理サイズのまま置き、ウインドウに合わせて transform で拡大縮小する。 */
    const PHONE_W = 349,
      PHONE_H = 740;
    const applyScale = (entries) => {
      /* ウインドウの開閉アニメーションは祖先の transform なので、
       * getBoundingClientRect ではなく未変形のレイアウトサイズを使う。 */
      const entry = entries && entries[entries.length - 1];
      const w = entry && entry.contentRect ? entry.contentRect.width : viewport.clientWidth;
      const h = entry && entry.contentRect ? entry.contentRect.height : viewport.clientHeight;
      if (!w || !h) return;
      const scale = Math.max(w / PHONE_W, h / PHONE_H);
      frame.style.transform = `scale(${scale})`;
    };
    let resizeObserver = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(applyScale);
      resizeObserver.observe(viewport);
    }
    window.addEventListener('resize', applyScale);
    requestAnimationFrame(applyScale);

    const PROBE_TIMEOUT_MS = 4000;
    let connectSeq = 0;
    const reachable = async (instance, signal) => {
      try {
        const res = await fetch(instance + '/container.html?lanthanum=1', {
          method: 'GET',
          cache: 'no-store',
          signal,
        });
        return res.ok;
      } catch {
        return false;
      }
    };
    const containerUrl = (instance) => {
      let engine = '';
      try {
        engine = LanthanumBrowserSettings.getEngineParam();
      } catch (error) {
        engine = '';
      }
      /* bare=1 hides the browser interface so only the phone shows. */
      return instance.replace(/\/+$/, '') + '/container.html?lanthanum=1&goto=' +
        encodeURIComponent(PHONE_APP_URL) + '&bare=1' +
        (engine ? '&engine=' + engine : '');
    };
    const connect = async (candidates) => {
      const seq = ++connectSeq;
      const list = (Array.isArray(candidates) ? candidates : [candidates])
        .map((value) => { try { return LanthanumBrowserSettings.normalize(value); } catch { return null; } })
        .filter(Boolean);
      if (!list.length) return;
      let target = list[0];
      /* 自動では現在のドメインを先に試し、届かなければ次の候補へ切り替える */
      if (list.length > 1) {
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => ctl.abort(), PROBE_TIMEOUT_MS) : null;
        const ok = await reachable(list[0], ctl?.signal);
        if (timer) clearTimeout(timer);
        if (seq !== connectSeq) return;
        if (!ok) target = list[1];
      }
      frame.src = containerUrl(target);
    };
    const connectCurrent = () => {
      let candidates = [];
      try {
        candidates = LanthanumBrowserSettings.getCandidates();
      } catch (error) {
        console.error(error);
      }
      connect(candidates);
    };
    const onSettingsChange = () => connectCurrent();
    window.addEventListener('lanthanum-browser-instance-change', onSettingsChange);
    window.addEventListener('lanthanum-browser-engine-change', onSettingsChange);
    connectCurrent();
    return () => {
      window.removeEventListener('lanthanum-browser-instance-change', onSettingsChange);
      window.removeEventListener('lanthanum-browser-engine-change', onSettingsChange);
      window.removeEventListener('resize', applyScale);
      if (resizeObserver) resizeObserver.disconnect();
    };
  },
});
