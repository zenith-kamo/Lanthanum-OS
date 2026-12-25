'use strict';
/* アプリ: settings */
registerApp({
  id: 'settings',
  name: '設定',
  icon: 'settings',
  color: ['#a1a1a8', '#58585e'],
  w: 780,
  h: 540,
  desk: true,
  render(b) {
    const TABS = [
      ['appearance', '外観', '#5e5ce6'],
      ['wallpaper', '壁紙', '#32ade6'],
      ['dock', 'Dock', '#636366'],
      ['desktop', 'デスクトップ', '#34c759'],
      ['apps', 'アプリ', '#0a84ff'],
    ];
    let tab = 'appearance';
    b.innerHTML = '<div class="st"><nav></nav><main></main></div>';
    const nav = b.querySelector('nav'),
      main = b.querySelector('main');
    const row = (l, c, h) => {
      const r = el(
        'div',
        'row',
        '<div><div>' + l + '</div>' + (h ? '<div class="hint">' + h + '</div>' : '') + '</div>',
      );
      r.append(c);
      return r;
    };
    const grp = (...r) => {
      const g = el('div', 'grp');
      g.append(...r);
      return g;
    };
    const appState = {};
    const panes = {
      apps: () => appSettingsPane(appState, () => show()),
      appearance() {
        const o = el('div', 'opts');
        const fxToggle = Toggle(S.fx, (v) => {
          S.fx = v;
          apply();
        });
        fxToggle.setAttribute('aria-label', 'ガラスの屈折');
        [
          ['light', 'ライト', 'l'],
          ['dark', 'ダーク', 'd'],
          ['auto', '自動', 'a'],
        ].forEach(([k, n, c]) => {
          const x = el(
            'div',
            'opt' + (S.theme === k ? ' on' : ''),
            `<div class="pv ${c}"></div>${n}`,
          );
          x.onclick = () => {
            S.theme = k;
            apply();
            show();
          };
          o.append(x);
        });
        return [
          o,
          el('div', 'sp'),
          grp(
            row(
              'ガラスの屈折',
              fxToggle,
            ),
            row(
              'ガラスのぼかし',
              Slider(2, 40, S.blur, (v) => {
                S.blur = Math.round(v);
                apply();
              }),
            ),
          ),
        ];
      },
      wallpaper() {
        const g = el('div', 'wall'),
          add = (bg, i) => {
            const d = el('div', S.wall === i ? 'on' : '');
            d.style.background = bg;
            d.onclick = () => {
              S.wall = i;
              apply();
              show();
            };
            g.append(d);
          };
        WALLS.forEach(add);
        if (S.custom) add(`url(${S.custom}) center/cover`, -1);
        const fi = el('input');
        fi.type = 'file';
        fi.accept = 'image/*';
        fi.hidden = true;
        fi.onchange = () => {
          const f = fi.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = () => {
            S.custom = r.result;
            S.wall = -1;
            apply();
            show();
          };
          r.readAsDataURL(f);
        };
        const bt = el('button', 'b', '選択…');
        bt.onclick = () => fi.click();
        const gallery = el('div', 'wall-gallery');
        const dark = document.documentElement.dataset.theme === 'dark';
        WALLPAPER_GALLERY.forEach((entry) => {
          const item = el('button', 'wall-entry' + (S.wall === 'gallery:' + entry.id ? ' on' : ''));
          item.type = 'button';
          const preview = el('div', 'wall-entry-preview');
          preview.style.background = galleryBackground(entry, dark);
          const label = el('span');
          label.textContent = entry.name;
          item.append(preview, label);
          item.onclick = () => { S.wall = 'gallery:' + entry.id; apply(); show(); };
          gallery.append(item);
        });
        const credit = el('div', 'wall-credit-label');
        credit.append('壁紙 · Sentaro · ');
        const link = el('a');
        link.href = 'https://search3958.github.io/';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'search3958.github.io';
        credit.append(link);
        return [g, el('div', 'sp'), gallery, credit, el('div', 'sp'), grp(row('画像を読み込む', bt)), fi];
      },
      dock() {
        return [
          grp(
            row(
              'サイズ',
              Slider(36, 80, S.ds, (v) => {
                S.ds = Math.round(v);
                apply();
              }),
            ),
            row(
              '拡大',
              Slider(1, 2.2, S.mag, (v) => {
                S.mag = v;
                save();
              }),
            ),
          ),
        ];
      },
      desktop() {
        const rs = el('button', 'b d', '初期化');
        const iconsToggle = Toggle(S.icons, (v) => {
          S.icons = v;
          apply();
        });
        iconsToggle.setAttribute('aria-label', 'デスクトップにアイコンを表示');
        rs.onclick = () => {
          try {
            localStorage.removeItem(KEY);
          } catch (e) {}
          location.reload();
        };
        return [
          grp(
            row(
              'デスクトップにアイコンを表示',
              iconsToggle,
            ),
            row('すべての設定を初期状態に戻す', rs),
          ),
        ];
      },
    };
    const show = () => {
      nav.innerHTML = '';
      TABS.forEach(([k, n, c]) => {
        const i = el(
          'div',
          'ni' + (k === tab ? ' on' : ''),
          `<span class="gi" aria-hidden="true" style="background:${c}">${glyph(k === 'apps' ? 'grid' : k)}</span><span class="settings-nav-label">${n}</span>`,
        );
        i.onclick = () => {
          tab = k;
          show();
        };
        nav.append(i);
      });
      main.innerHTML = '<h2>' + TABS.find((t) => t[0] === tab)[1] + '</h2>';
      main.append(...panes[tab]());
    };
    show();
    const onThemeChange = () => { if (tab === 'wallpaper') show(); };
    addEventListener('lanthanum-theme-change', onThemeChange);
    return () => removeEventListener('lanthanum-theme-change', onThemeChange);
  },
});
