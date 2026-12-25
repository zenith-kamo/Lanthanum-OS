'use strict';
/* デスクトップアイコン（右端から縦に並ぶグリッド。ドラッグで移動、ダブルクリックで起動） */
const CW = 96,
  CH = 104,
  PAD = 14,
  TOP = 40;
const gridSize = () => ({
  cols: Math.max(1, Math.floor((innerWidth - PAD) / CW)),
  rows: Math.max(1, Math.floor((innerHeight - TOP - 120) / CH)),
});
const cellXY = (c, r) => ({ x: innerWidth - PAD - (c + 1) * CW, y: TOP + r * CH });
const cellAt = (x, y) => {
  const g = gridSize();
  return {
    c: clamp(Math.round((innerWidth - PAD - CW - x) / CW), 0, g.cols - 1),
    r: clamp(Math.round((y - TOP) / CH), 0, g.rows - 1),
  };
};
const deskApps = () => Object.values(apps).filter((a) => a.desk && !a.hidden);
function nearestFree(want, skip) {
  const g = gridSize(),
    used = new Set();
  deskApps().forEach((a) => {
    const p = S.pos[a.id];
    if (a.id !== skip && p && p.c !== undefined) used.add(p.c + ',' + p.r);
  });
  let best = null,
    bd = 1e9;
  for (let c = 0; c < g.cols; c++)
    for (let r = 0; r < g.rows; r++) {
      if (used.has(c + ',' + r)) continue;
      const d = (c - want.c) ** 2 + (r - want.r) ** 2;
      if (d < bd) {
        bd = d;
        best = { c, r };
      }
    }
  return best || want;
}
function layoutIcons() {
  const g = gridSize();
  deskApps().forEach((a, k) => {
    let p = S.pos[a.id];
    if (!p || p.c === undefined) p = S.pos[a.id] = nearestFree({ c: 0, r: k }, a.id);
    else if (p.c >= g.cols || p.r >= g.rows)
      p = S.pos[a.id] = nearestFree(
        { c: Math.min(p.c, g.cols - 1), r: Math.min(p.r, g.rows - 1) },
        a.id,
      );
    const e = document.querySelector(`.dicon[data-id=${a.id}]`);
    if (e && !e.classList.contains('drag')) {
      const q = cellXY(p.c, p.r);
      e.style.left = q.x + 'px';
      e.style.top = q.y + 'px';
    }
  });
  save();
}
const clearSel = () =>
  document.querySelectorAll('.dicon.sel').forEach((x) => x.classList.remove('sel'));
function renderIcons() {
  const c = $('icons');
  c.innerHTML = '';
  deskApps().forEach((a) => {
    const i = el('div', 'dicon', appIcon(a) + `<span>${a.name}</span>`);
    i.dataset.id = a.id;
    i.onpointerdown = (e) => {
      if (e.button) return;
      clearSel();
      i.classList.add('sel');
      i.setPointerCapture(e.pointerId);
      const sx = e.clientX,
        sy = e.clientY,
        ox = i.offsetLeft,
        oy = i.offsetTop;
      let drag = false;
      i.onpointermove = (m) => {
        const dx = m.clientX - sx,
          dy = m.clientY - sy;
        if (!drag && Math.hypot(dx, dy) < 5) return;
        drag = true;
        i.classList.add('drag');
        i.style.left = ox + dx + 'px';
        i.style.top = oy + dy + 'px';
      };
      i.onpointerup = () => {
        i.onpointermove = i.onpointerup = null;
        i.onpointercancel = i.onlostpointercapture = null;
        if (drag) {
          i.classList.remove('drag');
          S.pos[a.id] = nearestFree(cellAt(i.offsetLeft, i.offsetTop), a.id);
          layoutIcons();
        } else if (e.pointerType === 'touch' || e.pointerType === 'pen') {
          openApp(a.id);
        } else {
          const n = Date.now();
          if (n - (i._t || 0) < 450) {
            i._t = 0;
            openApp(a.id);
          } else i._t = n;
        }
      };
      i.onpointercancel = i.onlostpointercapture = () => {
        i.onpointermove = i.onpointerup = i.onpointercancel = i.onlostpointercapture = null;
        i.classList.remove('drag');
        layoutIcons();
      };
    };
    c.append(i);
  });
  layoutIcons();
}
addEventListener('resize', layoutIcons);
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.dicon')) clearSel();
});
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.win,#dock,#bar,.menu')) return;
  e.preventDefault();
  menu(e.clientX, e.clientY, [
    ['壁紙を変更…', () => openApp('settings')],
    [
      S.icons ? 'アイコンを隠す' : 'アイコンを表示',
      () => {
        S.icons = !S.icons;
        apply();
      },
    ],
    '-',
    ['外観を切り替え', toggleTheme],
  ]);
});
