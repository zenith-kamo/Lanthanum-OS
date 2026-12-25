'use strict';
/* メニュー / メニューバー */
let openMenuOwner = null;

/* owner を渡すと「同じ項目の再クリックで閉じる」判定に使える（メニューバー以外のメニューは省略可） */
function menu(x, y, items, owner = null) {
  closeMenu();
  const m = el('div', 'menu');
  m.id = 'menu';
  items.forEach((i) => {
    if (i === '-') {
      m.append(el('div', 'hr'));
      return;
    }
    const d = el('div', 'mi', i[0]);
    if (i[2]) {
      const shortcut = el('span', 'menu-shortcut');
      shortcut.textContent = i[2];
      d.append(shortcut);
    }
    d.onclick = (e) => {
      e.stopPropagation();
      closeMenu();
      if (typeof i[1] === 'function') i[1]();
    };
    m.append(d);
  });
  document.body.append(m);
  m.style.left = clamp(x, 4, innerWidth - m.offsetWidth - 4) + 'px';
  m.style.top = clamp(y, 4, Math.max(4, innerHeight - m.offsetHeight - 4)) + 'px';
  openMenuOwner = owner;
}

/* メニューバーの項目用: 同じ項目なら閉じ、別の項目なら切り替える */
function toggleMenu(owner, anchor, items) {
  if (openMenuOwner === owner && $('menu')) {
    closeMenu();
    return;
  }
  const r = anchor.getBoundingClientRect();
  menu(r.left, r.bottom, items, owner);
}

const closeMenu = () => {
  const m = $('menu');
  m && m.remove();
  openMenuOwner = null;
};

/* メニュー外のクリックで閉じる（メニュー本体と [data-menu-trigger] は各ハンドラ側で処理） */
document.addEventListener('click', (e) => {
  const m = $('menu');
  if (!m || m.contains(e.target) || e.target.closest('[data-menu-trigger]')) return;
  closeMenu();
});

function renderBar() {
  const a = active && apps[active.app];
  $('bar').innerHTML =
    `<span class="it" id="lg" data-menu-trigger>${glyph('logo')}</span><span class="it" id="app-menu" data-menu-trigger><b>${a ? a.name : 'Lanthanum'}</b></span><span id="app-menus"></span><span class="it" id="wm" data-menu-trigger>ウインドウ</span><span class="sp"></span><span class="it" id="th" title="外観を切り替え">${glyph('appearance')}</span><span class="it" id="ck"></span>`;
  const lg = $('lg'),
    wm = $('wm');
  if (active && active.appMenus) {
    const holder = $('app-menus');
    holder.className = 'app-menus';
    active.appMenus.forEach(([label, items]) => {
      const trigger = el('span', 'it');
      trigger.textContent = label;
      trigger.setAttribute('data-menu-trigger', '');
      trigger.onclick = () => toggleMenu(label, trigger, items());
      holder.append(trigger);
    });
  }
  lg.onclick = () =>
    toggleMenu('lg', lg, [
      ['Lanthanum OS について', () => openApp('about')],
      '-',
      ['システム設定…', () => openApp('settings')],
      ['外観を切り替え', toggleTheme],
    ]);
  wm.onclick = () =>
    toggleMenu('wm', wm, [
      ['最小化', () => active && minimize(active)],
      ['拡大/縮小', () => active && toggleMax(active)],
      ['ウインドウを閉じる', () => active && close(active)],
      '-',
      ['すべて閉じる', () => [...wins.values()].forEach(close)],
    ]);
  $('th').onclick = toggleTheme;
  tick();
}
function toggleTheme() {
  S.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  apply();
}
function tick() {
  const c = $('ck');
  if (c)
    c.textContent = new Date().toLocaleString('ja-JP', {
      weekday: 'short',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
}
