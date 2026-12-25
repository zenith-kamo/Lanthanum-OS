'use strict';
/* State（localStorage 永続化）・壁紙・テーマ適用 */
const KEY = 'lanthanum:v1';
const S = Object.assign(
  {
    fx: true,
    theme: 'auto',
    wall: 0,
    custom: null,
    ds: 54,
    mag: 1.7,
    blur: 14,
    icons: true,
    pos: {},
    dockOrder: [],
  },
  (() => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch (e) {
      return {};
    }
  })(),
);
let st = 0;
const save = () => {
  clearTimeout(st);
  st = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) {}
  }, 200);
};
function wall(base, bl) {
  const g = bl
    .map(
      ([x, y, rx, ry, c, o = 1]) =>
        `<ellipse cx='${x}' cy='${y}' rx='${rx}' ry='${ry}' fill='${c}' opacity='${o}'/>`,
    )
    .join('');
  const s = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1600 1000' preserveAspectRatio='xMidYMid slice'><defs><filter id='b' x='-30%' y='-30%' width='160%' height='160%'><feGaussianBlur stdDeviation='90'/></filter></defs><rect width='1600' height='1000' fill='${base}'/><g filter='url(#b)'>${g}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(s)}") center/cover`;
}
const WALLS = [
  wall('#1b1340', [
    [300, 250, 520, 380, '#7c5cff'],
    [1250, 200, 480, 340, '#ff6fae'],
    [900, 820, 620, 330, '#2db8ff'],
    [200, 850, 420, 280, '#ff9a5a', 0.8],
  ]),
  wall('#2a0f2e', [
    [400, 800, 700, 320, '#ff6a3d'],
    [1300, 300, 520, 360, '#ffb347'],
    [300, 200, 460, 300, '#c2185b'],
    [1000, 900, 500, 260, '#ffd166', 0.7],
  ]),
  wall('#041425', [
    [300, 300, 520, 360, '#0a6ebd'],
    [1300, 700, 600, 360, '#12c2a9'],
    [900, 150, 420, 260, '#4b3bd1'],
  ]),
  wall('#0e0f12', [
    [800, 500, 700, 380, '#2b3040'],
    [200, 900, 500, 250, '#3a2f4a'],
    [1400, 100, 500, 260, '#1f3a4d'],
  ]),
  wall('#eef1f7', [
    [300, 250, 520, 360, '#ffc6d9'],
    [1300, 300, 520, 340, '#b9d4ff'],
    [800, 850, 640, 300, '#d9c8ff'],
  ]),
  wall('#dff5ec', [
    [400, 300, 520, 340, '#7fe0c0'],
    [1300, 700, 560, 340, '#9ad0ff'],
    [900, 200, 400, 260, '#fff0a8'],
  ]),
];
const WALLPAPER_GALLERY = [
  ['baram1', 'Baram 1'], ['baram5', 'Baram 5'],
  ['chips2', 'Chips 2'], ['chips4', 'Chips 4'], ['dongmu1', 'Dongmu 1'],
  ['samag1', 'Samag 1'], ['samag3', 'Samag 3'], ['simplicity', '単純さ'],
  ['whiteplate', '白平板'], ['jinun', 'ジヌン'], ['dark-reflection', '暗い反射'],
].map(([id, name]) => ({
  id, name,
  light: 'assets/wallpapers/' + id + (id === 'dark-reflection' ? '-dark' : '-light') + '.webp',
  dark: 'assets/wallpapers/' + id + '-dark.webp',
}));
function galleryBackground(entry, dark) {
  return 'url("' + (dark ? entry.dark : entry.light) + '") center / cover';
}
function apply() {
  const R = document.documentElement;
  const dark =
    S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme:dark)').matches);
  const previousTheme = R.dataset.theme;
  R.dataset.theme = dark ? 'dark' : 'light';
  R.classList.toggle('refract', refract && S.fx);
  R.classList.toggle('plain', !(refract && S.fx));
  R.style.setProperty('--ds', S.ds + 'px');
  R.style.setProperty('--blur', S.blur);
  const gallery = WALLPAPER_GALLERY.find((entry) => S.wall === 'gallery:' + entry.id);
  $('desk').style.background = gallery ? galleryBackground(gallery, dark) :
    S.custom && S.wall < 0 ? `url(${S.custom}) center/cover` : WALLS[S.wall] || WALLS[0];
  $('icons').style.display = S.icons ? '' : 'none';
  if (previousTheme !== R.dataset.theme) dispatchEvent(new Event('lanthanum-theme-change'));
  save();
}
const $ = (id) => document.getElementById(id);
const el = (t, c, h) => {
  const e = document.createElement(t);
  if (c) e.className = c;
  if (h != null) e.innerHTML = h;
  return e;
};
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
