'use strict';
/* iOS 風コントロール（トグル / スライダー）。操作中はつまみが Liquid Glass になる */
function Toggle(on, cb) {
  const t = el('div', 'tg' + (on ? ' on' : ''), '<i></i>'),
    k = t.firstChild;
  t.setAttribute('role', 'switch');
  t.setAttribute('aria-checked', String(on));
  t.tabIndex = 0;
  let moved = false;
  glass(k, { r: 14, b: 10 });
  const set = (v) => {
    if (t.classList.contains('on') === v) return;
    t.classList.toggle('on', v);
    t.setAttribute('aria-checked', String(v));
    cb && cb(v);
  };
  t.onkeydown = (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      set(!t.classList.contains('on'));
    }
  };
  const rel = () => {
    t.classList.remove('dn');
    k.classList.remove('glass');
  };
  t.onpointerdown = (e) => {
    t.setPointerCapture(e.pointerId);
    t.classList.add('dn');
    k.classList.add('glass');
    moved = false;
  };
  t.onpointermove = (e) => {
    if (!t.classList.contains('dn')) return;
    const r = t.getBoundingClientRect();
    const v = e.clientX > r.left + r.width / 2;
    if (v !== t.classList.contains('on')) {
      moved = true;
      set(v);
    }
  };
  t.onpointerup = () => {
    if (!moved) set(!t.classList.contains('on'));
    rel();
  };
  t.onpointercancel = rel;
  return t;
}
function Slider(min, max, val, cb) {
  const s = el('div', 'sl', '<div class="tr"><b></b></div><i></i>'),
    k = s.querySelector('i');
  glass(k, { r: 13, b: 9 });
  s.style.setProperty('--p', clamp((val - min) / (max - min), 0, 1));
  const at = (e) => {
    const r = s.getBoundingClientRect(),
      p = clamp((e.clientX - r.left - 19) / (r.width - 38), 0, 1);
    s.style.setProperty('--p', p);
    cb && cb(min + p * (max - min));
  };
  const rel = () => {
    s.classList.remove('dn');
    k.classList.remove('glass');
  };
  s.onpointerdown = (e) => {
    s.setPointerCapture(e.pointerId);
    s.classList.add('dn');
    k.classList.add('glass');
    at(e);
  };
  s.onpointermove = (e) => {
    if (s.classList.contains('dn')) at(e);
  };
  s.onpointerup = s.onpointercancel = rel;
  return s;
}
/* iOS 風セグメントコントロール（Liquid Glass）。
   items は [[値, ラベル], ...]、value は選択中の値。
   cb(value) は選択が変わったときに呼ばれ、false を返すと選択を元に戻す。
   押している間はインジケーターがポインターに追従してガラスになり、離すと確定する。 */
function SegmentedControl(items, value, cb) {
  const s = el('div', 'seg'),
    pill = el('i', 'seg-pill'),
    n = items.length;
  pill.setAttribute('aria-hidden', 'true');
  glass(pill, { r: 999, b: 10 });
  s.append(pill);
  s.setAttribute('role', 'radiogroup');
  s.style.setProperty('--s', 1 / n);
  let index = Math.max(0, items.findIndex(([v]) => v === value));
  let committed = index;
  let drag = null;
  let ignoreClick = false;
  const paint = () => {
    s.style.setProperty('--k', index / n);
    buttons.forEach((b, i) => {
      b.classList.toggle('on', i === index);
      b.setAttribute('aria-checked', String(i === index));
      b.tabIndex = i === index ? 0 : -1;
    });
  };
  const commit = (next) => {
    index = next;
    paint();
    if (next === committed) return;
    const prev = committed;
    committed = next;
    if (cb && cb(items[next][0]) === false) {
      committed = prev;
      index = prev;
      paint();
    }
  };
  const at = (x) => {
    const r = s.getBoundingClientRect();
    return clamp(Math.floor(((x - r.left - 3) / (r.width - 6)) * n), 0, n - 1);
  };
  const move = (e) => {
    index = at(e.clientX);
    paint();
    const r = pill.getBoundingClientRect();
    pill.style.setProperty('--lx', ((e.clientX - r.left) / r.width) * 100 + '%');
    pill.style.setProperty('--ly', ((e.clientY - r.top) / r.height) * 100 + '%');
  };
  const release = () => {
    if (!drag) return;
    drag = null;
    s.classList.remove('dn');
    pill.classList.remove('glass');
    /* pointerup の直後に続く click は確定済みなので無視する。 */
    ignoreClick = true;
    setTimeout(() => {
      ignoreClick = false;
    }, 0);
  };
  const buttons = items.map(([, label], i) => {
    const b = el('button', 'seg-item');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.textContent = label;
    b.onclick = () => {
      if (ignoreClick) {
        ignoreClick = false;
        return;
      }
      if (i !== index) {
        index = i;
        paint();
      }
      commit(i);
    };
    b.onkeydown = (e) => {
      let next = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % n;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index + n - 1) % n;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = n - 1;
      else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        commit(index);
        return;
      }
      if (next < 0) return;
      e.preventDefault();
      if (next !== index) {
        index = next;
        paint();
      }
      buttons[next].focus();
      commit(next);
    };
    s.append(b);
    return b;
  });
  s.onpointerdown = (e) => {
    if (e.button !== 0) return;
    s.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId };
    s.classList.add('dn');
    pill.classList.add('glass');
    move(e);
  };
  s.onpointermove = (e) => {
    if (drag && drag.id === e.pointerId) move(e);
  };
  s.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const next = at(e.clientX);
    release();
    commit(next);
  };
  s.onpointercancel = () => {
    release();
    index = committed;
    paint();
  };
  s.onlostpointercapture = () => {
    if (drag) {
      release();
      index = committed;
      paint();
    }
  };
  paint();
  return s;
}
