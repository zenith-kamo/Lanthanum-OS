'use strict';

registerApp({
  id: 'browser',
  name: 'Lanthanum Browser',
  icon: 'browser',
  color: ['#62b6f5', '#176fd1'],
  w: 900,
  h: 640,
  desk: true,
  render(body) {
    const root = el('section', 'browser-app');
    const frame = el('iframe', 'browser-frame');
    frame.title = 'Lanthanum Browser';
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
    root.append(frame);
    body.append(root);

    const PROBE_TIMEOUT_MS = 4000;
    let connectSeq = 0;
    let target = '';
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
      return instance.replace(/\/+$/, '') + '/container.html?lanthanum=1' +
        (engine ? '&engine=' + engine : '');
    };
    const connect = async (candidates) => {
      const seq = ++connectSeq;
      const list = (Array.isArray(candidates) ? candidates : [candidates])
        .map((value) => { try { return LanthanumBrowserSettings.normalize(value); } catch { return null; } })
        .filter(Boolean);
      if (!list.length) return;
      target = list[0];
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
    const onInstanceChange = () => connectCurrent();
    const webUrl = (value) => {
      if (typeof value !== 'string' || !value || value.length > 8192) return null;
      try {
        const url = new URL(value);
        if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return null;
        return url.href;
      } catch {
        return null;
      }
    };
    /* The browser page falls back to Ultraviolet when Scramjet cannot
     * reach Wisp. Its container asks its parent frame to replace it with
     * /browser/uv.html; only a message from this app's own frame counts. */
    const onFallbackMessage = (event) => {
      if (!event.source || event.source !== frame.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object' ||
          data.source !== 'lanthanum-browser' || data.type !== 'proxy-fallback') return;
      if (typeof data.id !== 'string' || !data.id || data.id.length > 128) return;
      let engine = 'auto';
      try {
        engine = LanthanumBrowserSettings.getEngine();
      } catch (error) {
        engine = 'auto';
      }
      /* When Scramjet is chosen explicitly, never switch to Ultraviolet. */
      if (engine === 'scramjet') return;
      const url = webUrl(data.url);
      if (!url || !target) return;
      try {
        event.source.postMessage({
          source: 'lanthanum-browser',
          type: 'proxy-fallback-ack',
          id: data.id,
        }, '*');
      } catch {
        return;
      }
      frame.src = target.replace(/\/+$/, '') +
        '/uv.html?lanthanum=1&goto=' + encodeURIComponent(url) +
        (engine === 'ultraviolet' ? '&engine=uv' : '');
    };
    const onEngineChange = () => connectCurrent();
    window.addEventListener('lanthanum-browser-instance-change', onInstanceChange);
    window.addEventListener('lanthanum-browser-engine-change', onEngineChange);
    window.addEventListener('message', onFallbackMessage);
    connectCurrent();
    return () => {
      window.removeEventListener('lanthanum-browser-instance-change', onInstanceChange);
      window.removeEventListener('lanthanum-browser-engine-change', onEngineChange);
      window.removeEventListener('message', onFallbackMessage);
    };
  },
});
