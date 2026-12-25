'use strict';
/* 設定 > アプリ */
function appSettingsPane(state, redraw) {
  const report = (host, error) => {
    if (!host?.isConnected) return;
    const message = el('div', 'settings-app-message');
    message.setAttribute('role', 'status');
    message.textContent = error.message;
    host.querySelector('.settings-app-message')?.remove();
    host.prepend(message);
  };
  const btn = (label, fn) => { const b = el('button', 'b', label); b.onclick = async () => { const host = b.closest('main'); try { await fn(b); redraw(); } catch (e) { report(host, e); } }; return b; };
  const ask = (button, title, description, accept) => new Promise((resolve) => {
    const host = button.closest('main');
    if (!host) { resolve(false); return; }
    const overlay = el('div', 'notes-overlay settings-app-overlay');
    const panel = el('section', 'notes-sheet');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', title);
    const heading = el('h2', 'notes-sheet-title');
    heading.textContent = title;
    const content = el('div', 'notes-sheet-content');
    content.textContent = description;
    const actions = el('div', 'notes-sheet-actions');
    const finish = (value) => {
      overlay.classList.add('closing');
      setTimeout(() => { overlay.remove(); button.focus(); resolve(value); }, 160);
    };
    const cancel = el('button', 'notes-btn', 'キャンセル');
    const ok = el('button', 'notes-btn', accept);
    cancel.onclick = () => finish(false);
    ok.onclick = () => finish(true);
    overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
    actions.append(cancel, ok);
    panel.append(heading, content, actions);
    overlay.append(panel);
    host.append(overlay);
    cancel.focus();
  });
  const line = (label, ...c) => { const r = el('div', 'row'), t = el('div'), x = el('div', 'row-actions'); t.textContent = label; x.append(...c); r.append(t, x); return r; };
  const group = (...c) => { const g = el('div', 'grp'); g.append(...c); return g; };
  const picker = (multiple, fn) => { const i = el('input'); i.type = 'file'; i.multiple = multiple; i.hidden = true; i.onchange = async () => { const host = i.closest('main'); try { await fn([...i.files]); redraw(); } catch (e) { report(host, e); i.value = ''; } }; return i; };
  const a = apps[state.app];
  const chevron = (back = false) => `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="${back ? 'M12.5 4.5 7 10l5.5 5.5' : 'M7.5 4.5 13 10l-5.5 5.5'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const appRow = (app) => {
    const r = el('button', 'settings-app-row');
    r.type = 'button';
    const icon = el('span', 'settings-app-icon', appIcon(app));
    const name = el('span', 'settings-app-name');
    name.textContent = app.name;
    const arrow = el('span', 'settings-chevron', chevron());
    r.append(icon, name, arrow);
    r.onclick = () => { state.app = app.id; state.motion = 'forward'; redraw(); };
    return r;
  };

  if (!a) {
    const motion = state.motion || '';
    state.motion = '';
    const add = picker(true, async (files) => {
      const mf = files.find((f) => f.name === 'manifest.json');
      if (!mf) throw new Error('manifest.json を選んでください');
      const m = JSON.parse(await mf.text()), main = files.find((f) => f.name === m.main);
      if (!main) throw new Error('main に指定したファイルも選んでください');
      AppManager.install(m, await main.text());
    });
    return [
      Object.assign(group(...Object.values(apps).map(appRow)), { className: 'grp settings-app-view ' + motion }),
      el('div', 'sp'), ...(AppManager.removed().length ? [group(...AppManager.removed().map((x) => line(x.name + '（未インストール）', btn('インストール', () => AppManager.reinstall(x.id))))), el('div', 'sp')] : []),
      group(line('アプリを追加・更新', btn('ファイルを選択…', () => add.click()))), add,
    ];
  }

  const id = a.id, info = AppManager.info(id);
  const back = el('button', 'settings-app-back', chevron(true));
  back.type = 'button';
  back.setAttribute('aria-label', 'アプリ一覧に戻る');
  back.onclick = () => { state.app = null; state.motion = 'backward'; redraw(); };
  const heading = el('div', 'settings-app-heading');
  heading.append(el('span', 'settings-app-icon', appIcon(a)));
  const title = el('h3');
  title.textContent = a.name;
  heading.append(title);
  const head = el('div', 'settings-app-header settings-app-view ' + (state.motion || ''));
  state.motion = '';
  head.append(back, heading);
  const section = (title, content) => {
    const s = el('section', 'settings-app-section');
    const h = el('h3');
    h.textContent = title;
    s.append(h, content);
    return s;
  };
  if (!info) {
    if (id === 'browser') {
      const input = el('input', 'browser-server-url');
      input.type = 'text';
      input.inputMode = 'url';
      input.autocomplete = 'url';
      input.placeholder = 'http://localhost:5500/browser';
      input.setAttribute('aria-label', 'プロキシのURL');
      const feedback = el('p', 'browser-settings-feedback');
      feedback.setAttribute('role', 'status');
      const saveBtn = el('button', 'b', '保存');
      saveBtn.type = 'button';
      try {
        input.value = LanthanumBrowserSettings.getInstance();
      } catch (error) {
        feedback.textContent = error.message;
      }
      const saveAddress = () => {
        try {
          input.value = LanthanumBrowserSettings.saveInstance(input.value);
          feedback.textContent = 'プロキシのURLを保存しました。開いているブラウザーにも反映されます。';
        } catch (error) {
          feedback.textContent = error.message;
        }
      };
      saveBtn.onclick = saveAddress;
      input.onkeydown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          saveAddress();
        }
      };
      const proxyRow = (label, hint, ...controls) => {
        const r = el('div', 'row'), t = el('div'), x = el('div', 'row-actions');
        t.append(label);
        if (hint) t.append(el('div', 'hint', hint));
        x.append(...controls);
        r.append(t, x);
        return r;
      };
      const urlRow = proxyRow(
        'プロキシのURL',
        'http(s) のURLを指定します。例: http://localhost:5500/browser',
        input,
      );
      urlRow.classList.add('browser-proxy-row');
      const saveRow = proxyRow('接続先を保存', null, saveBtn);
      saveRow.classList.add('browser-proxy-row');
      return [head,
        section('プロキシ', group(urlRow, saveRow)),
        feedback,
        el('div', 'sp'), group(line('システムアプリ'))];
    }
    return [head, el('div', 'sp'), group(line('システムアプリ'))];
  }
  const m = info.manifest;
  const restore = picker(false, async ([f]) => {
    const d = JSON.parse(await f.text());
    if (d.id !== id) throw new Error('このアプリのバックアップではありません');
    AppManager.stop(id); AppManager.writeData(id, d.data);
  });
  const perms = m.permissions.map((p) => {
    const toggle = Toggle(info.grants[p] === true, (value) => {
      try {
        AppManager.setPermission(id, p, value);
      } catch (e) {
        report(toggle.closest('main'), e);
      }
    });
    toggle.setAttribute('aria-label', AppManager.PERMS[p]);
    return line(AppManager.PERMS[p], toggle);
  });
  const value = (label, text) => {
    const r = el('div', 'row settings-app-value');
    const l = el('span'), v = el('span');
    l.textContent = label;
    v.textContent = text;
    r.append(l, v);
    return r;
  };
  return [head,
    section('概要', group(value('バージョン', m.version), value('開発者', m.author || '不明'),
      ...(!info.bundled && m.description ? [line(m.description)] : []),
      ...(AppManager.lastError(id) ? [line('直近のエラー: ' + AppManager.lastError(id))] : []),
      line(info.enabled ? '有効' : '無効', btn(info.enabled ? '無効にする' : '有効にする', () => AppManager.setEnabled(id, !info.enabled))))),
    section('権限', group(...(perms.length ? perms : [line('要求する権限はありません')]))),
    el('div', 'sp'), group(
      ...(info.bundled ? [] : [line('データ使用量 ' + (AppManager.usage(id) / 1024).toFixed(1) + ' KB',
        btn('キャッシュ削除', () => { const d = AppManager.data(id); d.cache = {}; AppManager.writeData(id, d); }),
        btn('全データ削除', async (button) => { if (await ask(button, 'データを削除しますか？', '保存されたデータを削除します。', '削除')) { AppManager.stop(id); AppManager.writeData(id, {}); } })),
      line('バックアップ', btn('書き出す', () => {
        const l = el('a'); l.href = URL.createObjectURL(new Blob([JSON.stringify({ id, data: AppManager.data(id) })]));
        l.download = id + '-backup.json'; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 1000);
      }), btn('復元', () => restore.click()))]),
      line('アンインストール', Object.assign(btn('アンインストール…', async (button) => {
        if (!await ask(button, a.name + ' を削除しますか？', 'アプリをアンインストールします。', 'アンインストール')) return;
        const removeData = await ask(button, '保存データも削除しますか？', 'キャンセルするとデータは残ります。', 'データを削除');
        await AppManager.uninstall(id, removeData);
        state.app = null;
      }), { className: 'b d' }))),
    restore];
}
