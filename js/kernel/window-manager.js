'use strict';
/* ウィンドウマネージャー */
const wins = new Map();
let wid = 0,
  zTop = 10,
  active = null;
/* 信号機ボタン用のタップ処理。iPad Safari では click が発火しないことがあるので、
   タッチのときは pointerup でも実行し、直後に届く click の二重実行は抑止する。 */
function bindTap(el, fn) {
  let lastPointer = 0;
  el.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') return;
    lastPointer = performance.now();
    fn(e);
  });
  el.onclick = (e) => {
    if (performance.now() - lastPointer < 700) return;
    fn(e);
  };
}
/* タイトルバーの高さ (css/style.css の .tb) */
const WIN_TB_H = 38;
/* aspect 付きのアプリはコンテンツ領域 (タイトルバーを除く) の縦横比を固定する */
function aspectFitSize(aspect, maxW, maxH, tbH, minW) {
  let ww = maxW;
  let hh = ww / aspect + tbH;
  if (hh > maxH) {
    hh = maxH;
    ww = Math.max(minW || 1, (hh - tbH) * aspect);
    hh = ww / aspect + tbH;
  }
  return { w: ww, h: hh };
}
function aspectFitRect(aspect, rect, tbH, minW) {
  const fit = aspectFitSize(aspect, rect.width, rect.height, tbH, minW);
  return {
    left: rect.left + (rect.width - fit.w) / 2,
    top: rect.top + (rect.height - fit.h) / 2,
    width: fit.w,
    height: fit.h,
  };
}
function openApp(id, opt) {
  const a = apps[id];
  if (!a || (a.external && a.hidden)) {
    if (id === 'notes') alert('メモは削除されているか無効です。「設定」→「アプリ」から戻せます。');
    return;
  }
  const ex = [...wins.values()].filter((w) => w.app === id);
  if (ex.length && !a.multi) {
    const w = ex[ex.length - 1];
    restore(w);
    if (opt && typeof w.openWith === 'function') {
      try {
        w.openWith(opt);
      } catch (err) {
        console.error(err);
      }
    }
    return;
  }
  const n = wins.size,
    w = {
      id: ++wid,
      app: id,
      max: false,
      min: false,
      aspect: a.aspect || 0,
      el: el('div', 'win opening'),
    };
  if (id === 'finder') w.el.classList.add('finder-window');
  w.el.innerHTML =
    `<div class="tb"><div class="tl"><i class="r"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></i><i class="y"><svg viewBox="0 0 12 12"><path d="M2.5 6h7"/></svg></i><i class="g"><svg viewBox="0 0 12 12"><path d="M6 2.5v7M2.5 6h7"/></svg></i></div><span class="tt">${a.name}</span></div><div class="body"></div>` +
    ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
      .map((d) => `<div class="rz" data-d="${d}"></div>`)
      .join('');
  let W = Math.min(a.w || 640, Math.max(1, innerWidth - 8)),
    H = Math.min(a.h || 440, Math.max(1, innerHeight - 36));
  if (w.aspect) {
    const fit = aspectFitSize(w.aspect, W, H, WIN_TB_H, 1);
    W = fit.w;
    H = fit.h;
  }
  Object.assign(w.el.style, {
    width: W + 'px',
    height: H + 'px',
    left: clamp(140 + n * 30, 0, innerWidth - W) + 'px',
    top: clamp(70 + n * 30, 28, innerHeight - H) + 'px',
  });
  $('wins').append(w.el);
  if (id === 'finder') {
    setWindowAnimationOrigin(w);
    // 開いた直後の状態を描画してから遷移を開始する。
    w.el.getBoundingClientRect();
  }
  wins.set(w.id, w);
  const tb = w.el.querySelector('.tb');
  bindTap(w.el.querySelector('.r'), () => close(w));
  bindTap(w.el.querySelector('.y'), () => minimize(w));
  bindTap(w.el.querySelector('.g'), () => toggleMax(w));
  let lastTitleTap = 0, lastTouchToggle = 0;
  tb.ondblclick = (e) => {
    if (lastTouchToggle && performance.now() - lastTouchToggle < 600) return;
    if (!e.target.closest('.tl')) toggleMax(w);
  };
  w.el.addEventListener('pointerdown', () => focus(w), true);
  tb.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('.tl') || e.isPrimary === false) return;
    const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (w.max && !touch) return;
    /* iOS Safari では setPointerCapture が効かないことがあるため、
       window の capture フェーズでも pointermove / pointerup を受け取る */
    const pointerId = e.pointerId;
    capturePointer(tb, pointerId);
    const startX = e.clientX, startY = e.clientY;
    const ox = e.clientX - w.el.offsetLeft,
      oy = e.clientY - w.el.offsetTop;
    let moved = false, snapPreview = null;
    const onMove = (m) => {
      if (m.pointerId !== pointerId) return;
      if (!moved && Math.hypot(m.clientX - startX, m.clientY - startY) < (touch ? 10 : 3)) return;
      moved = true;
      if (m.cancelable) m.preventDefault();
      lastTitleTap = 0;
      if (w.max) return;
      w.el.style.left = m.clientX - ox + 'px';
      w.el.style.top = clamp(m.clientY - oy, 28, innerHeight - 40) + 'px';
      snapPreview = windowSnapRect(m.clientX, m.clientY);
      if (snapPreview && w.aspect) {
        snapPreview = aspectFitRect(w.aspect, snapPreview, WIN_TB_H, 1);
      }
      showSnapPreview(snapPreview);
    };
    const finishDrag = (m, commit) => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      tb.onlostpointercapture = null;
      clearSnapPreview();
      if (commit && touch && !moved) {
        const now = performance.now();
        if (lastTitleTap && now - lastTitleTap < 350) {
          lastTitleTap = 0;
          lastTouchToggle = now;
          toggleMax(w);
        } else lastTitleTap = now;
      }
      if (commit && moved && snapPreview) snapWindow(w, snapPreview);
    };
    const onUp = (m) => {
      if (m.pointerId !== pointerId) return;
      finishDrag(m, true);
    };
    const onCancel = (m) => {
      if (m.pointerId !== pointerId) return;
      finishDrag(m, false);
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    tb.onlostpointercapture = (m) => {
      if (m.pointerId === pointerId) finishDrag(m, false);
    };
  };
  w.el.querySelectorAll('.rz').forEach(
    (h) =>
      (h.onpointerdown = (e) => {
        if (e.button !== 0 || w.max || e.isPrimary === false) return;
        e.stopPropagation();
        const pointerId = e.pointerId;
        capturePointer(h, pointerId);
        const d = h.dataset.d,
          r = {
            x: e.clientX,
            y: e.clientY,
            l: w.el.offsetLeft,
            t: w.el.offsetTop,
            w: w.el.offsetWidth,
            h: w.el.offsetHeight,
          };
        const tbH = Math.round(tb.getBoundingClientRect().height) || WIN_TB_H;
        const onMove = (m) => {
          if (m.pointerId !== pointerId) return;
          let { l, t, w: ww, h: hh } = r;
          const dx = m.clientX - r.x,
            dy = m.clientY - r.y;
          if (w.aspect) {
            /* コンテンツ領域の比率を固定: 幅か高さのどちらか一方から他方を導く */
            const aspect = w.aspect;
            const right = r.l + r.w,
              bottom = r.t + r.h;
            const horiz = d.includes('e') || d.includes('w');
            const vert = d.includes('n') || d.includes('s');
            let newW;
            if (horiz && vert) {
              const wFromDx = d.includes('e') ? r.w + dx : r.w - dx;
              const wFromDy =
                (d.includes('n') ? r.h - dy : r.h + dy - tbH) * aspect;
              newW = Math.abs(wFromDx - r.w) >= Math.abs(wFromDy - r.w)
                ? wFromDx
                : wFromDy;
            } else if (horiz) {
              newW = d.includes('e') ? r.w + dx : r.w - dx;
            } else {
              const newH = d.includes('n') ? r.h - dy : r.h + dy;
              newW = (newH - tbH) * aspect;
            }
            newW = Math.max(320, newW);
            let newH = newW / aspect + tbH;
            if (d.includes('w')) l = right - newW;
            if (d.includes('n')) {
              t = bottom - newH;
              if (t < 28) {
                t = 28;
                newH = bottom - t;
                newW = Math.max(320, (newH - tbH) * aspect);
                newH = newW / aspect + tbH;
                t = bottom - newH;
                if (d.includes('w')) l = right - newW;
              }
            }
            Object.assign(w.el.style, {
              left: l + 'px',
              top: t + 'px',
              width: newW + 'px',
              height: newH + 'px',
            });
            return;
          }
          if (d.includes('e')) ww = Math.max(320, r.w + dx);
          if (d.includes('s')) hh = Math.max(200, r.h + dy);
          if (d.includes('w')) {
            ww = Math.max(320, r.w - dx);
            l = r.l + r.w - ww;
          }
          if (d.includes('n')) {
            hh = Math.max(200, r.h - dy);
            t = Math.max(28, r.t + r.h - hh);
            hh = r.t + r.h - t;
          }
          Object.assign(w.el.style, {
            left: l + 'px',
            top: t + 'px',
            width: ww + 'px',
            height: hh + 'px',
          });
        };
        const finishResize = (m) => {
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onUp, true);
          window.removeEventListener('pointercancel', onCancel, true);
          h.onlostpointercapture = null;
        };
        const onUp = (m) => {
          if (m.pointerId === pointerId) finishResize(m);
        };
        const onCancel = (m) => {
          if (m.pointerId === pointerId) finishResize(m);
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        h.onlostpointercapture = (m) => {
          if (m.pointerId === pointerId) finishResize(m);
        };
      }),
  );
  /* render() が後始末用の関数を返した場合はウィンドウを閉じるときに呼ぶ。
     opt は openApp(id, opt) の第2引数（ファイルIDなどアプリ固有の起動オプション）。 */
  w.cleanup = a.render(w.el.querySelector('.body'), { win: w, S, save, opt }) || null;
  requestAnimationFrame(() => w.el.classList.remove('opening'));
  focus(w);
  renderDock(id);
  setTimeout(() => {
    const d = document.querySelector(`.di[data-id="${id}"]`);
    d && d.classList.add('bounce');
    setTimeout(() => d && d.classList.remove('bounce'), 1300);
  }, 0);
}
function setWindowAnimationOrigin(w) {
  const dock = document.querySelector('.di[data-id="' + w.app + '"]');
  if (!dock) return;
  const target = dock.getBoundingClientRect();
  w.el.style.setProperty('--window-origin',
    (target.left + target.width / 2 - w.el.offsetLeft) + 'px ' +
    (target.top + target.height / 2 - w.el.offsetTop) + 'px');
}
function focus(w) {
  w.el.style.zIndex = ++zTop;
  wins.forEach((x) => x.el.classList.toggle('focus', x === w));
  active = w;
  dockHiddenByGesture = false;
  updateDockVisibility();
  renderBar();
}
function slide(w, f) {
  w.el.classList.add('anim');
  f();
  setTimeout(() => w.el.classList.remove('anim'), 350);
}
function toggleMax(w) {
  slide(w, () => {
    if (w.max) {
      Object.assign(w.el.style, w.rect);
      w.max = false;
    } else {
      const s = w.el.style;
      w.rect = { left: s.left, top: s.top, width: s.width, height: s.height };
      let rect = { left: 0, top: 28, width: innerWidth, height: innerHeight - 28 };
      if (w.aspect) rect = aspectFitRect(w.aspect, rect, WIN_TB_H, 1);
      Object.assign(s, {
        left: rect.left + 'px',
        top: rect.top + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px',
      });
      w.max = true;
    }
  });
}
let snapOverlay;
function windowSnapRect(x, y) {
  const edge = 28;
  const threshold = 120;
  const right = innerWidth - threshold;
  const bottom = innerHeight - threshold;
  let rect = null;
  if (x <= threshold && y <= threshold) {
    rect = { left: 0, top: 28, width: innerWidth / 2, height: (innerHeight - 28) / 2 };
  } else if (x >= right && y <= threshold) {
    rect = { left: innerWidth / 2, top: 28, width: innerWidth / 2, height: (innerHeight - 28) / 2 };
  } else if (x <= threshold && y >= bottom) {
    rect = { left: 0, top: 28 + (innerHeight - 28) / 2, width: innerWidth / 2, height: (innerHeight - 28) / 2 };
  } else if (x >= right && y >= bottom) {
    rect = { left: innerWidth / 2, top: 28 + (innerHeight - 28) / 2, width: innerWidth / 2, height: (innerHeight - 28) / 2 };
  } else if (x <= threshold) {
    rect = { left: 0, top: 28, width: innerWidth / 2, height: innerHeight - 28 };
  } else if (x >= right) {
    rect = { left: innerWidth / 2, top: 28, width: innerWidth / 2, height: innerHeight - 28 };
  }
  return rect;
}
function showSnapPreview(rect) {
  if (!rect) { clearSnapPreview(); return; }
  if (!snapOverlay) {
    snapOverlay = el('div', 'window-snap-preview');
    $('wins').append(snapOverlay);
  }
  Object.assign(snapOverlay.style, Object.fromEntries(Object.entries(rect).map(([k, v]) => [k, v + 'px'])));
}
function clearSnapPreview() {
  snapOverlay?.remove();
  snapOverlay = null;
}
function snapWindow(w, rect) {
  w.rect = { left: w.el.style.left, top: w.el.style.top, width: w.el.style.width, height: w.el.style.height };
  w.max = false;
  slide(w, () => Object.assign(w.el.style, Object.fromEntries(Object.entries(rect).map(([k, v]) => [k, v + 'px']))));
}
function minimize(w) {
  const d = document.querySelector(`.di[data-id="${w.app}"]`),
    r = d
      ? d.getBoundingClientRect()
      : { left: innerWidth / 2, top: innerHeight, width: 0, height: 0 };
  const dx = r.left + r.width / 2 - (w.el.offsetLeft + w.el.offsetWidth / 2),
    dy = r.top + r.height / 2 - (w.el.offsetTop + w.el.offsetHeight / 2);
  w.min = true;
  w.el.classList.add('min');
  w.el.style.transform = `translate(${dx}px,${dy}px) scale(.08)`;
  refocus();
}
function restore(w) {
  if (w.min) {
    w.min = false;
    w.el.classList.remove('min');
    w.el.style.transform = '';
  }
  focus(w);
}
async function close(w) {
  if (!wins.has(w.id) || w._closing) return;
  /* beforeClose が false を返した場合は閉じるのを中止する（未保存の確認など） */
  if (typeof w.beforeClose === 'function') {
    w._closing = true;
    let ok = false;
    try {
      ok = await w.beforeClose();
    } catch (err) {
      console.error(err);
    }
    w._closing = false;
    if (!ok || !wins.has(w.id)) return;
    w.beforeClose = null;
  }
  if (typeof w.cleanup === 'function') {
    try {
      w.cleanup();
    } catch (err) {
      console.error(err);
    }
    w.cleanup = null;
  }
  if (w.app === 'finder') setWindowAnimationOrigin(w);
  w.el.classList.add('opening');
  wins.delete(w.id);
  setTimeout(() => w.el.remove(), w.app === 'finder' ? 340 : 220);
  refocus();
  renderDock();
}
function refocus() {
  const v = [...wins.values()]
    .filter((x) => !x.min)
    .sort((a, b) => a.el.style.zIndex - b.el.style.zIndex)
    .pop();
  if (v) focus(v);
  else {
    active = null;
    dockHiddenByGesture = false;
    updateDockVisibility();
    wins.forEach((x) => x.el.classList.remove('focus'));
    renderBar();
  }
}

addEventListener('resize', () =>
  wins.forEach((w) => {
    const s = w.el.style;
    if (w.max) {
      let rect = { left: 0, top: 28, width: innerWidth, height: innerHeight - 28 };
      if (w.aspect) rect = aspectFitRect(w.aspect, rect, WIN_TB_H, 1);
      Object.assign(s, {
        left: rect.left + 'px',
        top: rect.top + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px',
      });
    } else if (w.aspect) {
      const maxH = Math.max(WIN_TB_H + 1, innerHeight - 28);
      let ww = Math.min(w.el.offsetWidth, Math.max(1, innerWidth));
      let hh = ww / w.aspect + WIN_TB_H;
      if (hh > maxH) {
        hh = maxH;
        ww = Math.max(1, (hh - WIN_TB_H) * w.aspect);
        hh = ww / w.aspect + WIN_TB_H;
      }
      s.width = ww + 'px';
      s.height = hh + 'px';
      s.left = clamp(w.el.offsetLeft, 80 - ww, innerWidth - 80) + 'px';
      s.top = clamp(w.el.offsetTop, 28, innerHeight - 40) + 'px';
    } else {
      s.width = Math.min(w.el.offsetWidth, Math.max(1, innerWidth)) + 'px';
      s.height = Math.min(w.el.offsetHeight, Math.max(1, innerHeight - 28)) + 'px';
      s.left = clamp(w.el.offsetLeft, 80 - w.el.offsetWidth, innerWidth - 80) + 'px';
      s.top = clamp(w.el.offsetTop, 28, innerHeight - 40) + 'px';
    }
  }),
);
