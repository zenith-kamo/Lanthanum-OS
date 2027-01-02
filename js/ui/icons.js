'use strict';
/* アイコン（SVGグリフ） */
const GLYPH = {
  settings:
    '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  notes:
    '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4"/>',
  logo: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M10 8.5v6.5h4.5"/>',
  appearance:
    '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  wallpaper:
    '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
  dock: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><rect x="7" y="14.5" width="10" height="2.4" rx="1.2" fill="currentColor"/>',
  desktop: '<rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
  finder:
    '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17"/><path d="M8.5 9.2v1.7M15.5 9.2v1.7"/><path d="M8 13.6c1 2 2.3 3 4 3s3-1 4-3"/>',
  browser:
    '<circle cx="12" cy="12" r="8.5"/><path d="M3.8 9h16.4M3.8 15h16.4M12 3.5c2.2 2.3 3.3 5.2 3.3 8.5s-1.1 6.2-3.3 8.5c-2.2-2.3-3.3-5.2-3.3-8.5S9.8 5.8 12 3.5z"/>',
  terminal: '<path d="M4.5 7.5L10 12l-5.5 4.5"/><path d="M12.5 17h7"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 5h3"/><circle cx="12" cy="18.2" r=".9" fill="currentColor" stroke="none"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  folder:
    '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  file: '<path d="M7 3.5h6.5l4 4V20.5H7z"/><path d="M13.5 3.5v4h4"/>',
  text: '<path d="M7 3.5h6.5l4 4V20.5H7z"/><path d="M13.5 3.5v4h4M9.5 11.5h5M9.5 14.5h5M9.5 17.5h3"/>',
  image:
    '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19.5h14"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M5 19.5h14"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/><path d="M10 11v5.5M14 11v5.5"/>',
  chevronLeft: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  chevronRight: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  list: '<path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11"/><circle cx="5" cy="6.5" r="1" fill="currentColor"/><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="5" cy="17.5" r="1" fill="currentColor"/>',
};
const glyph = (n) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${GLYPH[n]}</svg>`;
// アプリアイコンはツールバー用の線画と分けて描画する。
let iconSequence = 0;
function appArtwork(name) {
  const id = 'art' + ++iconSequence;
  if (APP_ARTWORK[name]) {
    return APP_ARTWORK[name].replace(/id="([^"]+)"/g, (_, layer) => `id="${id}-${layer}"`);
  }
  const art = {
    finder: `
      <rect x="10" y="10" width="44" height="44" rx="12" fill="#165bb0" opacity=".24" transform="translate(0 2)"/>
      <g clip-path="url(#${id}face)">
        <rect x="10" y="10" width="44" height="44" fill="url(#${id}light)"/>
        <path d="M10 10h27c-1 11-8 20-7 29 0 6 2 11 4 15H10z" fill="url(#${id}blue)"/>
        <path d="M37 10c-1 11-8 20-7 29 0 6 2 11 4 15" fill="none" stroke="#2567b2"/>
      </g>
      <path d="M20 23v5m22-5v5M19 37q13 13 27-1" fill="none" stroke="#164b83" stroke-width="2.3" stroke-linecap="round"/>`,
    notes: `
      <rect x="13" y="13" width="38" height="43" rx="7" fill="#9c7624" opacity=".25"/>
      <rect x="12" y="9" width="40" height="44" rx="7" fill="url(#${id}light)"/>
      <g clip-path="url(#${id}paper)">
        <path d="M12 9h40v13H12z" fill="url(#${id}gold)"/>
        <path d="M18 30h28M18 37h28M18 44h19" stroke="#a4acb7" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M12 10h40" stroke="#fff" opacity=".7"/>
      </g>`,
    settings: `
      <circle cx="32" cy="32" r="22" fill="#454b55" stroke="#dce0e5" stroke-width="1.5"/>
      <g transform="translate(32 32)" fill="url(#${id}metal)" stroke="#626974" stroke-width=".8">
        ${Array.from({length: 12}, (_, i) => `<rect x="-3.4" y="-22" width="6.8" height="9" rx="1.5" transform="rotate(${i * 30})"/>`).join('')}
        <circle r="17.5"/>
        <circle r="11" fill="#555c67"/>
        <circle r="6.5" fill="url(#${id}metal)"/>
      </g>`,
    logo: `
      <g transform="translate(32 32) scale(.9) translate(-32 -34)">
      <path d="M32 10 52.8 22v24L32 58 11.2 46V22z" fill="#fff" fill-opacity=".12"
        stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="M26.7 25.3v17.4h12" fill="none" stroke="#fff" stroke-width="3.5"
        stroke-linecap="round" stroke-linejoin="round"/>
      </g>`,
  };
  if (!art[name]) return null;
  const base = {
    finder: ['#b6eaff', '#5898e3'], notes: ['#fff3bc', '#eab746'],
    settings: ['#d4d9e0', '#7a8492'], logo: ['#a69be8', '#514297'],
  }[name];
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id="${id}base" x2="0" y2="1"><stop stop-color="${base[0]}"/><stop offset="1" stop-color="${base[1]}"/></linearGradient>
      <linearGradient id="${id}blue" x2="0" y2="1"><stop stop-color="#56b9ff"/><stop offset="1" stop-color="#1479df"/></linearGradient>
      <linearGradient id="${id}gold" x2="0" y2="1"><stop stop-color="#ffe57b"/><stop offset="1" stop-color="#f5c542"/></linearGradient>
      <linearGradient id="${id}metal" x2="0" y2="1"><stop stop-color="#f4f6f8"/><stop offset="1" stop-color="#a0a6b0"/></linearGradient>
      <linearGradient id="${id}light" x2="0" y2="1"><stop stop-color="#ffffff"/><stop offset="1" stop-color="#dce8f5"/></linearGradient>
      <linearGradient id="${id}rim" x2=".8" y2="1"><stop stop-color="#fff" stop-opacity=".85"/><stop offset=".48" stop-color="#fff" stop-opacity=".12"/><stop offset=".8" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#fff" stop-opacity=".55"/></linearGradient>
      <clipPath id="${id}clip"><rect width="64" height="64" rx="14"/></clipPath>
      <clipPath id="${id}face"><rect x="10" y="10" width="44" height="44" rx="12"/></clipPath>
      <clipPath id="${id}paper"><rect x="12" y="9" width="40" height="44" rx="7"/></clipPath>
    </defs>
    <g clip-path="url(#${id}clip)"><rect width="64" height="64" fill="url(#${id}base)"/>${art[name]}</g>
    <rect x=".7" y=".7" width="62.6" height="62.6" rx="13.3" fill="none" stroke="url(#${id}rim)"/>
  </svg>`;
}
const appIcon = (a) => {
  if (APP_ARTWORK[a.icon + '-light'] && APP_ARTWORK[a.icon + '-dark']) {
    const variant = (theme) => {
      const prefix = 'icon' + ++iconSequence + '-';
      const svg = APP_ARTWORK[a.icon + '-' + theme]
        .replace(/id="([^"]+)"/g, (_, id) => `id="${prefix}${id}"`)
        .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`);
      return `<span class="icon-variant icon-${theme}">${svg}</span>`;
    };
    return `<div class="ic illustrated">${variant('light')}${variant('dark')}</div>`;
  }
  const artwork = appArtwork(a.icon);
  return artwork ? `<div class="ic illustrated">${artwork}</div>` :
    `<div class="ic" style="background:${grad(a.color)}">${glyph(a.icon)}</div>`;
};
