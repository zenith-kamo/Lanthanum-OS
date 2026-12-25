'use strict';
/* アプリ管理: manifest検証・インストール・データ領域・権限・サンドボックス実行
   外部アプリは opaque origin の iframe で動き、OSへは MessagePort 経由でのみ到達できる。 */
const AppManager = (() => {
  const OS_VERSION = '0.2.0', QUOTA = 1024 * 1024, REG = 'lanthanum:apps';
  const PERMS = {
    'filesystem.read': 'アプリ専用ファイルの読み取り',
    'filesystem.write': 'アプリ専用ファイルの作成・削除',
    'filesystem.external.read': 'Finderのファイルを開く',
    'filesystem.external.write': 'Finderへのファイルの保存・上書き',
    'network.fetch': 'ネットワーク通信',
    'system.notifications': '通知の表示',
    'system.clipboard.read': 'クリップボードの読み取り',
    'system.clipboard.write': 'クリップボードへの書き込み',
    'system.settings.read': 'OS設定の読み取り',
    'system.settings.write': 'OS設定の変更',
  };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  const reg = read(REG, {}); // id -> {manifest, html, enabled, grants}
  const crashed = new Map();
  const pendingPermissionPrompts = new Map();
  const persist = () => localStorage.setItem(REG, JSON.stringify(reg)); // 失敗は呼び出し元へ
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  const semver = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const compare = (a, b) => { const x = semver(a), y = semver(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

  function validate(m) {
    const fail = (s) => { throw new Error('manifest: ' + s); };
    if (!m || typeof m !== 'object') fail('形式が不正です');
    if (!/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(m.id)) fail('id は com.example.app 形式にしてください');
    for (const k of ['name', 'version', 'main']) if (typeof m[k] !== 'string' || !m[k]) fail(k + ' は必須です');
    for (const k of ['name', 'author', 'description'])
      if (m[k] != null && (typeof m[k] !== 'string' || /[<>&"']/.test(m[k]))) fail(k + ' に使えない文字があります');
    if (!semver(m.version)) fail('version は 1.0.0 形式にしてください');
    if (m.minOSVersion && (!semver(m.minOSVersion) || compare(m.minOSVersion, OS_VERSION) > 0)) fail('このOSに対応していません');
    const p = m.permissions ?? [];
    if (!Array.isArray(p) || p.some((x) => !own(PERMS, x))) fail('不明な権限があります');
    return { ...m, permissions: [...new Set(p)] };
  }

  const dataKey = (id) => 'lanthanum:data:' + id;
  const data = (id) => Object.assign({ config: {}, storage: {}, cache: {}, files: {} }, read(dataKey(id), {}));
  function writeData(id, d) {
    const s = JSON.stringify(d);
    if (s.length > QUOTA) throw new Error('データ容量の上限を超えています');
    localStorage.setItem(dataKey(id), s);
  }
  const usage = (id) => (localStorage.getItem(dataKey(id)) || '').length;

  const running = (id) => [...wins.values()].filter((w) => w.app === id);
  async function quit(id) { // 未保存の確認を尊重して終了する
    for (const w of running(id)) { await close(w); if (wins.has(w.id)) throw new Error('アプリを終了できなかったため中止しました'); }
  }
  function stop(id) { running(id).forEach((w) => { w.beforeClose = null; close(w); }); }
  const status = (id) => (running(id).length ? '実行中' : crashed.has(id) ? '異常終了' : '停止中');

  function register(id) {
    const { manifest: m, enabled } = reg[id];
    registerApp({ id, name: m.name, icon: 'logo', color: ['#30b0c7', '#1d6fa5'], w: m.window?.width, h: m.window?.height,
      hidden: !enabled, external: true, render: (body, ctx) => run(id, body, ctx.win) });
  }
  function refresh() { if (booted) { renderDock(); renderIcons(); } }

  function install(manifest, html) {
    const m = validate(manifest), old = reg[m.id];
    if (apps[m.id] && !old) throw new Error('システムアプリと同じIDは使えません');
    if (old && compare(m.version, old.manifest.version) < 0) throw new Error('古いバージョンには更新できません');
    // 権限は引き継ぐが、新バージョンで宣言されなくなったものは破棄する
    const grants = Object.fromEntries(Object.entries(old?.grants || {}).filter(([p]) => m.permissions.includes(p)));
    stop(m.id);
    reg[m.id] = { manifest: m, html, enabled: old ? old.enabled : true, grants };
    try { persist(); } catch (e) { old ? (reg[m.id] = old) : delete reg[m.id]; throw e; }
    register(m.id);
  }
  // 同梱アプリ: 削除・再インストールできるが、コードはOSに含まれる。Finderと設定はここに入れない
  const BUNDLED = {
    notes: { id: 'notes', name: 'メモ', version: '1.0.0', author: 'Lanthanum OS', description: 'テキストを作成・編集します',
      permissions: ['filesystem.external.read', 'filesystem.external.write'] },
  };
  const defs = {};
  async function uninstall(id, removeData) {
    if (!reg[id]) throw new Error('システムアプリは削除できません');
    if (reg[id].bundled) {
      await quit(id);
      reg[id] = { ...reg[id], removed: true, grants: {} };
      if (removeData) { S.notes = ''; save(); }
    } else { stop(id); delete reg[id]; if (removeData) localStorage.removeItem(dataKey(id)); }
    delete apps[id]; crashed.delete(id); persist(); refresh();
  }
  function reinstall(id) {
    reg[id] = { manifest: BUNDLED[id], bundled: true, enabled: true, grants: {} };
    persist(); apps[id] = Object.assign(defs[id], { hidden: false }); refresh();
  }
  async function setEnabled(id, v) {
    if (!v) { if (reg[id].bundled) await quit(id); else stop(id); }
    reg[id].enabled = v; apps[id].hidden = !v; persist(); refresh();
  }
  const removed = () => Object.keys(BUNDLED).filter((id) => reg[id]?.removed).map((id) => BUNDLED[id]);
  /* 同梱アプリ向けのファイルAPI。呼び出しのたびに権限を確認する */
  function gatedFS(id) {
    const gate = (p, name) => async (...args) => { await check(id, 'filesystem.external.' + p); return FS[name](...args); };
    return Object.freeze({ IDS: FS.IDS, get: gate('read', 'get'), readText: gate('read', 'readText'), list: gate('read', 'list'),
      writeFile: gate('write', 'writeFile'), createFile: gate('write', 'createFile') });
  }
  function setPermission(id, p, v) { // v: true | false | undefined(未設定)
    if (!reg[id]?.manifest.permissions.includes(p)) return;
    if (v === undefined) delete reg[id].grants[p]; else reg[id].grants[p] = v;
    persist();
  }

  function permissionPrompt(id, p) {
    const key = JSON.stringify([id, p]);
    if (pendingPermissionPrompts.has(key)) return pendingPermissionPrompts.get(key);
    const app = reg[id];
    const returnFocus = document.activeElement;
    const prompt = new Promise((resolve) => {
      const overlay = el('div', 'permission-overlay');
      const panel = el('section', 'notes-sheet');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-label', '権限のリクエスト');
      const heading = el('h2', 'notes-sheet-title', '権限のリクエスト');
      const content = el('div', 'notes-sheet-content',
        `${app.manifest.name} が「${PERMS[p]}」の利用を求めています。`);
      const actions = el('div', 'notes-sheet-actions');
      const deny = el('button', 'notes-btn', '拒否');
      const allow = el('button', 'notes-btn', '許可');
      let settled = false;
      const finish = (allowed) => {
        if (settled) return;
        settled = true;
        overlay.remove();
        if (returnFocus?.isConnected && typeof returnFocus.focus === 'function') returnFocus.focus();
        resolve(allowed);
      };
      deny.onclick = () => finish(false);
      allow.onclick = () => finish(true);
      overlay.onkeydown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        } else if (e.key === 'Tab') {
          if (e.shiftKey && document.activeElement === deny) {
            e.preventDefault();
            allow.focus();
          } else if (!e.shiftKey && document.activeElement === allow) {
            e.preventDefault();
            deny.focus();
          }
        }
      };
      actions.append(deny, allow);
      panel.append(heading, content, actions);
      overlay.append(panel);
      document.body.append(overlay);
      deny.focus();
    });
    pendingPermissionPrompts.set(key, prompt);
    return prompt.finally(() => {
      if (pendingPermissionPrompts.get(key) === prompt) pendingPermissionPrompts.delete(key);
    });
  }

  /* 唯一の権限チェック。APIを呼ぶたびに現在の状態を参照する */
  async function check(id, p) {
    let a = reg[id];
    if (!a?.enabled || !a.manifest.permissions.includes(p)) throw new Error('権限がありません: ' + p);
    if (a.grants[p] === undefined) {
      const allowed = await permissionPrompt(id, p);
      a = reg[id];
      if (!a?.enabled || !a.manifest.permissions.includes(p)) throw new Error('権限がありません: ' + p);
      if (a.grants[p] === undefined) setPermission(id, p, allowed);
    }
    if (reg[id]?.grants[p] !== true) throw new Error('権限が拒否されています: ' + p);
  }

  const path = (s) => { if (typeof s !== 'string' || !s || s.length > 200 || s.includes('..') || s === '__proto__') throw new Error('不正なパスです'); return s; };
  const kv = (area) => ({
    get: (id, [k]) => { const d = data(id)[area]; return own(d, k) ? d[k] : null; },
    set: (id, [k, v]) => { const d = data(id); d[area][path(k)] = v; writeData(id, d); },
  });
  // [必要な権限, 処理]。null は自アプリのデータ領域のみを扱うため権限不要
  const API = {
    'filesystem.read': ['filesystem.read', (id, [p]) => { const f = data(id).files; return own(f, path(p)) ? f[p] : null; }],
    'filesystem.list': ['filesystem.read', (id) => Object.keys(data(id).files)],
    'filesystem.write': ['filesystem.write', (id, [p, c]) => { const d = data(id); d.files[path(p)] = String(c); writeData(id, d); }],
    'filesystem.delete': ['filesystem.write', (id, [p]) => { const d = data(id); delete d.files[path(p)]; writeData(id, d); }],
    ...Object.fromEntries(['config', 'storage', 'cache'].flatMap((a) => [[a + '.get', [null, kv(a).get]], [a + '.set', [null, kv(a).set]]])),
    'notifications.create': ['system.notifications', (id, [o]) => {
      const n = el('div', 'os-note glass');
      n.textContent = `${reg[id].manifest.name}: ${String(o?.title || '').slice(0, 80)} ${String(o?.body || '').slice(0, 200)}`;
      document.body.append(n); setTimeout(() => n.remove(), 4000);
    }],
    'clipboard.readText': ['system.clipboard.read', () => navigator.clipboard.readText()],
    'clipboard.writeText': ['system.clipboard.write', (id, [t]) => navigator.clipboard.writeText(String(t))],
    'network.fetch': ['network.fetch', async (id, [url]) => {
      const u = new URL(url);
      if (u.protocol !== 'https:' || u.origin === location.origin) throw new Error('このURLには接続できません');
      const r = await fetch(u, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      const text = await r.text();
      await check(id, 'network.fetch'); // 通信中に取り消された場合は結果を渡さない
      return { status: r.status, text };
    }],
    'settings.read': ['system.settings.read', () => ({ theme: S.theme })],
    'settings.write': ['system.settings.write', (id, [o]) => { if (['light', 'dark', 'auto'].includes(o?.theme)) { S.theme = o.theme; apply(); } }],
  };

  // iframe 内で動くクライアント
  const BRIDGE = `(()=>{let port,n=0;const wait=new Map,queue=[];
const call=(m,...a)=>new Promise((ok,ng)=>{const i=++n;wait.set(i,[ok,ng]);port?port.postMessage({i,m,a}):queue.push({i,m,a})});
addEventListener('message',e=>{if(port||e.source!==parent||!e.ports[0])return;port=e.ports[0];port.onmessage=({data:d})=>{const[ok,ng]=wait.get(d.i);wait.delete(d.i);d.error?ng(new Error(d.error)):ok(d.value)};queue.splice(0).forEach(q=>port.postMessage(q))});
const crash=x=>call('crash',String(x));addEventListener('error',e=>crash(e.message));addEventListener('unhandledrejection',e=>crash(e.reason));
const ns=s=>new Proxy({},{get:(_,k)=>(...a)=>call(s+'.'+k,...a)});
window.Lanthanum=Object.fromEntries(['filesystem','config','storage','cache','notifications','clipboard','network','settings'].map(s=>[s,ns(s)]))})()`;
  const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:">`;

  function run(id, body, win) {
    crashed.delete(id);
    const f = el('iframe', 'app-frame');
    f.sandbox = 'allow-scripts';
    let port, loaded = false;
    const crash = (msg) => {
      crashed.set(id, String(msg).slice(0, 200));
      port?.close(); f.remove();
      body.textContent = 'このアプリは異常終了しました。ウィンドウを閉じて開き直してください。';
    };
    f.onload = () => {
      if (loaded) return crash('ページ移動を検出しました');
      loaded = true;
      const ch = new MessageChannel();
      port = ch.port1;
      port.onmessage = async ({ data: q }) => {
        if (q.m === 'crash') return crash(q.a[0]);
        try {
          if (!reg[id]?.enabled || !wins.has(win.id)) throw new Error('アプリは停止しています');
          if (!own(API, q.m)) throw new Error('不明なAPIです');
          const [perm, fn] = API[q.m];
          if (perm) await check(id, perm);
          if (!reg[id]?.enabled || !wins.has(win.id)) throw new Error('アプリは停止しています');
          port.postMessage({ i: q.i, value: await fn(id, q.a) });
        } catch (e) { port.postMessage({ i: q.i, error: e.message }); }
      };
      f.contentWindow.postMessage('lanthanum', '*', [ch.port2]);
    };
    f.srcdoc = `<!doctype html>${CSP}<script>${BRIDGE}<\/script>${reg[id].html}`;
    body.append(f);
    return () => port?.close();
  }

  Object.entries(BUNDLED).forEach(([id, manifest]) => {
    defs[id] = apps[id];
    reg[id] = { enabled: true, grants: {}, ...reg[id], manifest, bundled: true };
    if (reg[id].removed) delete apps[id];
    else Object.assign(apps[id], { external: true, hidden: !reg[id].enabled });
  });
  Object.keys(reg).filter((id) => !reg[id].bundled).forEach((id) => { try { reg[id].manifest = validate(reg[id].manifest); register(id); } catch (e) { console.error(id, e); delete reg[id]; } });

  return { PERMS, check, gatedFS, quit, reinstall, removed, install, uninstall, setEnabled, setPermission, status, stop, usage, data, writeData, compare,
    info: (id) => reg[id] && structuredClone({ ...reg[id], html: undefined }), lastError: (id) => crashed.get(id) };
})();
