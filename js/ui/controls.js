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
