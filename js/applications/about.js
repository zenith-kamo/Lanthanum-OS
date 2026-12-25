'use strict';
/* アプリ: about */
registerApp({
  id: 'about',
  name: 'Lanthanum OS について',
  icon: 'logo',
  color: ['#6e5cff', '#2d8cff'],
  w: 320,
  h: 280,
  hidden: true,
  render(b) {
    b.innerHTML = `<div class="ab">${appIcon(apps.about)}<h1>Lanthanum OS</h1><div class="hint">バージョン 0.2</div></div>`;
  },
});
