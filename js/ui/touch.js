'use strict';
/* タッチ端末向けの入力補助。
 * 1) タップの click 補完: iOS Safari では onclick を持つだけの div/span で
 *    click が発火しないことがあるため、タップなら click を合成する。
 *    すでに click が届くブラウザーでは、先に届いた click を優先して
 *    合成をやめ、後から届く二重の click を抑止する。
 * 2) pointer capture が使えない環境でもドラッグを続けられるよう、
 *    setPointerCapture を安全に呼ぶ。 */
function capturePointer(target, pointerId) {
  try {
    if (target && typeof target.setPointerCapture === 'function') {
      target.setPointerCapture(pointerId);
    }
    return true;
  } catch (err) {
    return false;
  }
}

(() => {
  const TAP_SLOP = 10;
  const TAP_MAX_MS = 1500;
  const SUPPRESS_MS = 800;
  const NATIVE_SELECTOR =
    'button, a[href], input, select, textarea, label, summary, option, [contenteditable]';
  let start = null;
  let pending = null;
  let suppress = null;

  const isNativeControl = (target) =>
    !!(target && target.closest && target.closest(NATIVE_SELECTOR));

  const cancelPending = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending = null;
  };

  const sameTarget = (a, b) =>
    !!(a && b && (a === b || a.contains(b) || b.contains(a)));

  document.addEventListener('pointerdown', (e) => {
    cancelPending();
    if (e.pointerType === 'mouse' || e.isPrimary === false) {
      start = null;
      return;
    }
    if (isNativeControl(e.target)) {
      start = null;
      return;
    }
    start = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      target: e.target,
      time: performance.now(),
    };
  }, true);

  document.addEventListener('pointercancel', (e) => {
    if (start && start.id === e.pointerId) start = null;
    if (pending && pending.id === e.pointerId) cancelPending();
  }, true);

  /* 要素の pointerup ハンドラーがすべて終わってからタップを確定させる */
  window.addEventListener('pointerup', (e) => {
    const s = start;
    if (!s || s.id !== e.pointerId) return;
    start = null;
    if (performance.now() - s.time > TAP_MAX_MS) return;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_SLOP) return;
    const target = s.target;
    if (!(target instanceof Element) || !target.isConnected) return;
    cancelPending();
    const id = e.pointerId;
    pending = {
      id,
      target,
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        if (!pending || pending.id !== id) return;
        const p = pending;
        pending = null;
        if (!(p.target instanceof Element) || !p.target.isConnected) return;
        /* 合成 click で画面が再描画されると要素が差し替わるため、
           抑止は要素ではなく座標と時刻で照合する */
        suppress = { x: p.x, y: p.y, until: performance.now() + SUPPRESS_MS };
        const click = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: p.x,
          clientY: p.y,
          button: 0,
          buttons: 0,
        });
        click.__lanthanumSyntheticTap = true;
        p.target.dispatchEvent(click);
      }, 0),
    };
  });

  document.addEventListener('click', (e) => {
    if (e.__lanthanumSyntheticTap) return;
    if (pending && sameTarget(pending.target, e.target)) {
      /* ネイティブの click が届いたので合成は不要 */
      cancelPending();
      return;
    }
    if (suppress) {
      const near =
        Math.hypot(e.clientX - suppress.x, e.clientY - suppress.y) <= 24;
      if (performance.now() <= suppress.until && near) {
        suppress = null;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (performance.now() > suppress.until) suppress = null;
    }
  }, true);
})();
