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
      frame.src = target.replace(/\/+$/, '') + '/container.html?lanthanum=1';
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
    window.addEventListener('lanthanum-browser-instance-change', onInstanceChange);
    connectCurrent();
    return () => window.removeEventListener('lanthanum-browser-instance-change', onInstanceChange);
  },
});
