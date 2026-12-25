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

    const connect = (instance) => {
      frame.src = instance.replace(/\/+$/, '') + '/container.html?lanthanum=1';
    };
    const onInstanceChange = (event) => {
      try {
        connect(LanthanumBrowserSettings.normalize(event.detail));
      } catch (error) {
        console.error(error);
      }
    };
    window.addEventListener('lanthanum-browser-instance-change', onInstanceChange);
    try {
      connect(LanthanumBrowserSettings.getInstance());
    } catch (error) {
      console.error(error);
    }
    return () => window.removeEventListener('lanthanum-browser-instance-change', onInstanceChange);
  },
});
