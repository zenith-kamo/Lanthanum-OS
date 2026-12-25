'use strict';
/* Liquid Glass（屈折エフェクト） */
const NS = 'http://www.w3.org/2000/svg',
  svg = (t) => document.createElementNS(NS, t);
const refract = !!(
  navigator.userAgentData &&
  navigator.userAgentData.brands.some((b) => b.brand.includes('Chromium'))
);
document.documentElement.classList.add(refract ? 'refract' : 'plain');
let defs,
  fid = 0;
function dispMap(w, h, r, b) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d'),
    d = x.createImageData(w, h),
    p = d.data;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const px = i + 0.5 - w / 2,
        py = j + 0.5 - h / 2,
        qx = Math.abs(px) - (w / 2 - r),
        qy = Math.abs(py) - (h / 2 - r);
      const dist = -(
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
        Math.min(Math.max(qx, qy), 0) -
        r
      );
      let nx = 0,
        ny = 0;
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy) || 1;
        nx = (Math.sign(px) * qx) / l;
        ny = (Math.sign(py) * qy) / l;
      } else if (qx > qy) nx = Math.sign(px);
      else ny = Math.sign(py);
      let s = 0;
      if (dist >= 0 && dist < b) {
        const t = 1 - dist / b;
        s = t * t * (3 - 2 * t) * t;
      }
      const k = (j * w + i) * 4;
      p[k] = 128 - nx * s * 127;
      p[k + 1] = 128 - ny * s * 127;
      p[k + 2] = 128;
      p[k + 3] = 255;
    }
  x.putImageData(d, 0, 0);
  return c.toDataURL();
}
function glass(el, o = {}) {
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--lx', ((e.clientX - r.left) / r.width) * 100 + '%');
    el.style.setProperty('--ly', ((e.clientY - r.top) / r.height) * 100 + '%');
  });
  if (!refract) return;
  if (!defs) {
    const s = svg('svg');
    s.setAttribute('width', 0);
    s.setAttribute('height', 0);
    s.style.position = 'absolute';
    defs = svg('defs');
    s.append(defs);
    document.body.append(s);
  }
  const f = svg('filter'),
    im = svg('feImage'),
    dm = svg('feDisplacementMap');
  f.id = 'lg' + ++fid;
  f.setAttribute('color-interpolation-filters', 'sRGB');
  f.setAttribute('filterUnits', 'userSpaceOnUse');
  f.setAttribute('x', 0);
  f.setAttribute('y', 0);
  im.setAttribute('result', 'm');
  im.setAttribute('preserveAspectRatio', 'none');
  dm.setAttribute('in', 'SourceGraphic');
  dm.setAttribute('in2', 'm');
  dm.setAttribute('xChannelSelector', 'R');
  dm.setAttribute('yChannelSelector', 'G');
  f.append(im, dm);
  defs.append(f);
  el.style.setProperty('--f', 'url(#' + f.id + ')');
  const upd = () => {
    const w = el.offsetWidth,
      h = el.offsetHeight;
    if (!w || !h) return;
    const r = Math.min(
        o.r ?? (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0),
        w / 2,
        h / 2,
      ),
      b = o.b ?? Math.min(Math.min(w, h) / 2, o.max || 22);
    f.setAttribute('width', w);
    f.setAttribute('height', h);
    im.setAttribute('width', w);
    im.setAttribute('height', h);
    im.setAttribute('href', dispMap(w, h, r, b));
    dm.setAttribute('scale', b * 2.2);
  };
  let q = 0;
  new ResizeObserver(() => {
    if (q) return;
    q = requestAnimationFrame(() => {
      q = 0;
      upd();
    });
  }).observe(el);
}
