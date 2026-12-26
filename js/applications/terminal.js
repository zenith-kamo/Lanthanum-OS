'use strict';
/* ターミナル（Linux風シェル）
   仮想 FS を操作するコマンド群と、Yoroxy 経由で通信する curl を提供する。 */
const TERM_HISTORY_KEY = 'lanthanum:terminal:history';
const TERM_HISTORY_MAX = 100;
const TERM_OUTPUT_MAX = 100000;
const TERM_PALETTE = ['#242428', '#ff5555', '#50c878', '#e5bd55', '#619aff', '#c77dff', '#56d4dc', '#d8d8dc',
  '#777780', '#ff8585', '#8bea9a', '#ffe18a', '#91b8ff', '#e4a5ff', '#91edf0', '#ffffff'];
function termAnsiColor(index) {
  if (index < 16) return TERM_PALETTE[index];
  if (index < 232) {
    const n = index - 16, levels = [0, 95, 135, 175, 215, 255];
    return 'rgb(' + [levels[Math.floor(n / 36)], levels[Math.floor(n / 6) % 6], levels[n % 6]].join(',') + ')';
  }
  const v = 8 + (index - 232) * 10;
  return 'rgb(' + [v, v, v].join(',') + ')';
}
function termRenderAnsi(host, text) {
  const pattern = /\x1b\[([0-9;]*)m/g;
  let last = 0, style = {};
  function append(value) {
    if (!value) return;
    const span = document.createElement('span');
    Object.assign(span.style, style);
    span.textContent = value;
    host.append(span);
  }
  for (const match of text.matchAll(pattern)) {
    append(text.slice(last, match.index));
    last = match.index + match[0].length;
    const codes = (match[1] || '0').split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) style = {};
      else if (c === 1) style.fontWeight = 'bold';
      else if (c === 22) delete style.fontWeight;
      else if (c === 39) delete style.color;
      else if (c === 49) delete style.backgroundColor;
      else if (c >= 30 && c <= 37) style.color = TERM_PALETTE[c - 30];
      else if (c >= 90 && c <= 97) style.color = TERM_PALETTE[c - 90 + 8];
      else if (c >= 40 && c <= 47) style.backgroundColor = TERM_PALETTE[c - 40];
      else if (c >= 100 && c <= 107) style.backgroundColor = TERM_PALETTE[c - 100 + 8];
      else if (c === 38 || c === 48) {
        const key = c === 38 ? 'color' : 'backgroundColor';
        if (codes[i + 1] === 5 && codes[i + 2] >= 0 && codes[i + 2] <= 255) {
          style[key] = termAnsiColor(codes[i + 2]); i += 2;
        } else if (codes[i + 1] === 2 && codes.slice(i + 2, i + 5).length === 3) {
          style[key] = 'rgb(' + codes.slice(i + 2, i + 5).map(v => Math.min(255, v)).join(',') + ')'; i += 4;
        }
      }
    }
  }
  append(text.slice(last));
}
const TERM_MAX_RESPONSE = 2 * 1024 * 1024;
const TERM_ROOT_ALIASES = {
  desktop: 'デスクトップ',
  documents: '書類',
  docs: '書類',
  pictures: 'ピクチャ',
  pics: 'ピクチャ',
  downloads: 'ダウンロード',
  trash: 'ゴミ箱',
};
const TERM_TEXTUAL_TYPE =
  /^(?:text\/|application\/(?:json|xml|javascript|ecmascript|x-www-form-urlencoded|yaml|toml|graphql|ld\+json)|image\/svg\+xml)|(?:\+json|\+xml)(?:;|$)/i;
const TERM_DIRECT_BLOCKED = new Set([
  'accept-encoding',
  'connection',
  'content-length',
  'cookie',
  'host',
  'origin',
  'referer',
  'user-agent',
]);

function termLoadHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(TERM_HISTORY_KEY) || '[]');
    return Array.isArray(value)
      ? value.filter((x) => typeof x === 'string').slice(-TERM_HISTORY_MAX)
      : [];
  } catch {
    return [];
  }
}
function termSaveHistory(history) {
  try {
    localStorage.setItem(TERM_HISTORY_KEY, JSON.stringify(history.slice(-TERM_HISTORY_MAX)));
  } catch {
    // 保存できない環境でも履歴はウィンドウ内では使える
  }
}
function termCommonPrefix(list) {
  if (!list.length) return '';
  let prefix = list[0];
  for (const item of list.slice(1)) {
    while (!item.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}
function termIsTextNode(node) {
  return (
    /^text\//i.test(node.mime || '') ||
    /\.(txt|md|markdown|json|csv|log|xml|html?|css|js)$/i.test(node.name || '')
  );
}
function termTokenize(line) {
  const tokens = [];
  let cur = '';
  let has = false;
  let quote = null;
  const flush = () => {
    if (has) {
      tokens.push(cur);
      cur = '';
      has = false;
    }
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
        continue;
      }
      if (ch === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) {
        cur += line[++i];
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
      continue;
    }
    if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i];
      has = true;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      flush();
      continue;
    }
    if (ch === '|' || ch === '>' || ch === '<') {
      flush();
      if ((ch === '>' || ch === '<') && line[i + 1] === ch) {
        tokens.push({ op: ch + ch });
        i++;
      } else {
        tokens.push({ op: ch });
      }
      continue;
    }
    cur += ch;
    has = true;
  }
  if (quote) throw new Error('引用符が閉じられていません');
  flush();
  return tokens;
}
function termSplitPipeline(tokens) {
  const stages = [[]];
  for (const token of tokens) {
    if (typeof token === 'object' && token.op === '|') {
      if (!stages[stages.length - 1].length) throw new Error('パイプの構文エラーです');
      stages.push([]);
    } else {
      stages[stages.length - 1].push(token);
    }
  }
  if (!stages[stages.length - 1].length) throw new Error('パイプの構文エラーです');
  return stages;
}
function termExtractRedirections(stage) {
  const args = [];
  let stdout = null;
  let append = false;
  let stdin = null;
  for (let i = 0; i < stage.length; i++) {
    const token = stage[i];
    if (typeof token === 'string') {
      args.push(token);
      continue;
    }
    const next = stage[i + 1];
    if (typeof next !== 'string') {
      throw new Error(`リダイレクト ${token.op} の後にファイル名が必要です`);
    }
    if (token.op === '>') {
      stdout = next;
      append = false;
    } else if (token.op === '>>') {
      stdout = next;
      append = true;
    } else if (token.op === '<') {
      stdin = next;
    } else {
      throw new Error(`未対応の演算子です: ${token.op}`);
    }
    i++;
  }
  return { args, stdout, append, stdin };
}
const termRelabel = (prefix, err) => {
  const message = err?.message || String(err);
  return new Error(message.startsWith(prefix + ':') ? message : `${prefix}: ${message}`);
};
function termBase64ToBytes(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function termAbortError() {
  const err = new Error('中断しました');
  err.name = 'AbortError';
  err.aborted = true;
  return err;
}

registerApp({
  id: 'terminal',
  name: 'ターミナル',
  icon: 'terminal',
  color: ['#4a4a4f', '#1c1c1e'],
  w: 720,
  h: 460,
  desk: true,
  multi: true,
  render(body, ctx) {
    const root = el('div', 'term');
    const screen = el('div', 'term-screen');
    const output = el('div', 'term-output');
    output.setAttribute('role', 'log');
    output.setAttribute('aria-live', 'polite');
    const inputLine = el('div', 'term-inputline');
    const promptEl = el('span', 'term-prompt');
    const input = el('input', 'term-input');
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('aria-label', 'ターミナル入力');
    inputLine.append(promptEl, input);
    screen.append(output, inputLine);
    root.append(screen);
    body.classList.add('term-host');
    body.append(root);

    const ROOT_ID = FS.ROOT_ID;
    const SYSTEM_IDS = new Set(Object.values(FS.IDS));
    const isSystemNode = (node) => !!(node && (node.system || SYSTEM_IDS.has(node.id)));
    const history = termLoadHistory();
    let cwdId = ROOT_ID;
    let prevCwdId = null;
    let promptTextStr = 'lanthanum ~ % ';
    let busy = false;
    let abortCtl = null;
    let disposed = false;
    let histIndex = history.length;
    let histDraft = '';

    /* ---------- 表示 ---------- */
    function clearScreen() {
      output.replaceChildren();
    }
    function print(text, cls = '') {
      if (disposed || text === '' || text == null) return;
      let value = String(text);
      if (value.length > TERM_OUTPUT_MAX) {
        value = value.slice(0, TERM_OUTPUT_MAX) + '\n… (出力が長いため省略しました)';
      }
      const line = el('div', 'term-line' + (cls ? ' ' + cls : ''));
      if (value.includes('\x1b[')) termRenderAnsi(line, value);
      else line.textContent = value;
      output.append(line);
      while (output.childElementCount > 800) output.firstElementChild.remove();
      screen.scrollTop = screen.scrollHeight;
    }
    function printFastfetch(data) {
      if (disposed) return;
      const block = el('div', 'term-fastfetch');
      if (data.noColor) block.classList.add('term-fastfetch-plain');
      const logo = el('div', 'term-fastfetch-logo');
      logo.textContent = data.logo.join('\n');
      const details = el('div', 'term-fastfetch-details');
      for (const item of data.info) {
        const row = el('div', 'term-fastfetch-row');
        if (typeof item === 'object') {
          const label = el('span', 'term-fastfetch-label');
          const value = el('span');
          label.textContent = item.label;
          value.textContent = item.value;
          row.append(label, value);
        } else if (item.includes('\x1b[')) termRenderAnsi(row, item);
        else row.textContent = item || '\u00a0';
        details.append(row);
      }
      block.append(logo, details);
      output.append(block);
      screen.scrollTop = screen.scrollHeight;
    }
    function setInput(value) {
      input.value = value;
      const end = value.length;
      try {
        input.setSelectionRange(end, end);
      } catch {
        // フォーカス外では選択範囲を設定できない
      }
    }

    /* ---------- パス ---------- */
    async function pathSegmentsOf(id) {
      const names = [];
      let cur = await FS.get(id);
      let guard = 0;
      while (cur && cur.parentId && guard++ < 128) {
        names.unshift(cur.name);
        cur = await FS.get(cur.parentId);
      }
      return names;
    }
    async function absolutePath(id = cwdId) {
      const names = await pathSegmentsOf(id);
      return '/' + names.join('/');
    }
    async function refreshPrompt() {
      let text = '~';
      try {
        const names = await pathSegmentsOf(cwdId);
        text = names.length ? '~/' + names.join('/') : '~';
      } catch {
        // 現在地が消えていた場合はルート表示のまま
      }
      promptTextStr = `lanthanum ${text} % `;
      promptEl.textContent = promptTextStr;
    }
    function startPath(raw, baseId) {
      let p = String(raw ?? '');
      let curId = baseId;
      if (p === '~' || p.startsWith('~/')) {
        curId = ROOT_ID;
        p = p.slice(1);
      } else if (p.startsWith('/')) {
        curId = ROOT_ID;
      }
      const segments = p.split('/').filter((s) => s !== '' && s !== '.');
      return { curId, segments };
    }
    async function findChild(dirId, name) {
      const rows = await FS.list(dirId);
      let hit = rows.find((n) => n.name === name);
      if (hit) return hit;
      if (dirId === ROOT_ID) {
        const alias = TERM_ROOT_ALIASES[name.toLowerCase()];
        if (alias) hit = rows.find((n) => n.name === alias);
      }
      return hit || null;
    }
    async function resolveFrom(raw, baseId, allowMissing = false) {
      const { curId, segments } = startPath(raw, baseId);
      let id = curId;
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (seg === '..') {
          const node = await FS.get(id);
          id = node && node.parentId ? node.parentId : ROOT_ID;
          continue;
        }
        const hit = await findChild(id, seg);
        if (!hit) {
          if (allowMissing && i === segments.length - 1) {
            return { id: null, parentId: id, name: seg };
          }
          throw new Error(`'${raw}': そのようなファイルやディレクトリはありません`);
        }
        if (i < segments.length - 1 && hit.type !== 'folder') {
          throw new Error(`'${raw}': ディレクトリではありません`);
        }
        id = hit.id;
      }
      return { id, parentId: null, name: null };
    }
    async function resolveNode(raw, baseId = cwdId) {
      const r = await resolveFrom(raw, baseId, false);
      const node = await FS.get(r.id);
      if (!node) throw new Error(`'${raw}': そのようなファイルやディレクトリはありません`);
      return node;
    }
    async function resolveFolder(raw, baseId = cwdId) {
      const node = await resolveNode(raw, baseId);
      if (node.type !== 'folder') throw new Error(`'${raw}': ディレクトリではありません`);
      return node;
    }
    async function makeDir(raw, parents) {
      const { curId, segments } = startPath(raw, cwdId);
      if (!segments.length) {
        if (parents) return;
        throw new Error(`'${raw}': ファイルが存在します`);
      }
      let id = curId;
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (seg === '..') {
          const node = await FS.get(id);
          id = node && node.parentId ? node.parentId : ROOT_ID;
          continue;
        }
        const last = i === segments.length - 1;
        const hit = await findChild(id, seg);
        if (hit) {
          if (last) {
            if (parents && hit.type === 'folder') return;
            throw new Error(`'${raw}': ファイルが存在します`);
          }
          if (hit.type !== 'folder') throw new Error(`'${raw}': ディレクトリではありません`);
          id = hit.id;
          continue;
        }
        if (!last && !parents) {
          throw new Error(`'${raw}': そのようなファイルやディレクトリはありません`);
        }
        const created = await FS.createFolder(id, seg);
        id = created.id;
      }
    }
    async function writeOutput(raw, text, append) {
      const r = await resolveFrom(raw, cwdId, true);
      if (r.id) {
        const node = await FS.get(r.id);
        if (!node || node.type !== 'file') throw new Error(`'${raw}': ディレクトリです`);
        if (isSystemNode(node)) throw new Error(`'${raw}': 書き込めません`);
        const data = append ? (await FS.readText(node.id)) + text : text;
        await FS.writeFile(node.id, data);
        return;
      }
      if (!r.name || r.name === '.' || r.name === '..') {
        throw new Error(`'${raw}': 不正な名前です`);
      }
      if (append) throw new Error(`'${raw}': そのようなファイルやディレクトリはありません`);
      await FS.createFile(r.parentId, r.name, text, 'text/plain');
    }

    /* ---------- curl ---------- */
    const CURL_HELP = [
      '使い方: curl [オプション] <URL>',
      '  -X, --request <METHOD>   HTTP メソッドを指定',
      '  -H, --header <HEADER>    リクエストヘッダーを追加',
      '  -d, --data <DATA>        リクエストボディ（指定時は POST。@ファイル名 で読み込み）',
      '  -o, --output <FILE>      レスポンス本文を仮想 FS のファイルへ保存',
      '  -O, --remote-name        URL のファイル名で現在地へ保存',
      '  -I, --head               ヘッダーのみ表示',
      '  -i, --include            レスポンスヘッダーも表示',
      '  -f, --fail               HTTP エラー時に本文を表示しない',
      '  -u, --user <USER:PASS>   Basic 認証',
      '  -A, --user-agent <NAME>  User-Agent を指定',
      '  -e, --referer <URL>      Referer を指定',
      '  -m, --max-time <SEC>     タイムアウト秒',
      '  -v, --verbose            リクエストとレスポンスのヘッダーを表示',
      '  -s, --silent             保存メッセージなどを抑制',
      '  -L, --location           リダイレクトを追跡',
      'URL にスキームを省略した場合は http:// または https:// を補います。',
      '通信は「設定 > ネットワーク」の接続先（既定は自動）の Yoroxy 経由で行われます。',
    ].join('\n');

    function curlParse(args) {
      const opts = {
        method: null,
        headers: {},
        data: null,
        hasData: false,
        output: null,
        remoteName: false,
        include: false,
        head: false,
        fail: false,
        silent: false,
        verbose: false,
        maxTime: 30,
        user: null,
        userAgent: 'LanthanumTerminal/1.0',
        url: null,
      };
      const positional = [];
      const setHeader = (raw) => {
        const idx = raw.indexOf(':');
        if (idx <= 0) throw new Error(`curl: ヘッダーの形式が不正です: ${raw}`);
        const name = raw.slice(0, idx).trim();
        const value = raw.slice(idx + 1).trim();
        if (!name) throw new Error(`curl: ヘッダーの形式が不正です: ${raw}`);
        for (const key of Object.keys(opts.headers)) {
          if (key.toLowerCase() === name.toLowerCase()) delete opts.headers[key];
        }
        opts.headers[name] = value;
      };
      const setMaxTime = (value) => {
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0) {
          throw new Error('curl: --max-time は正の数値で指定してください');
        }
        opts.maxTime = n;
      };
      const addData = (value) => {
        opts.data = opts.hasData ? opts.data + '&' + value : value;
        opts.hasData = true;
      };
      const applyValue = (ch, value) => {
        if (ch === 'X') opts.method = value.toUpperCase();
        else if (ch === 'H') setHeader(value);
        else if (ch === 'd') addData(value);
        else if (ch === 'o') opts.output = value;
        else if (ch === 'u') opts.user = value;
        else if (ch === 'A') opts.userAgent = value;
        else if (ch === 'e') setHeader('Referer: ' + value);
        else if (ch === 'm') setMaxTime(value);
      };
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--') {
          positional.push(...args.slice(i + 1));
          break;
        }
        if (arg === '-' || !arg.startsWith('-')) {
          positional.push(arg);
          continue;
        }
        if (arg === '--help') return { help: true };
        if (arg.startsWith('--')) {
          const eq = arg.indexOf('=');
          const name = eq >= 0 ? arg.slice(0, eq) : arg;
          let value = eq >= 0 ? arg.slice(eq + 1) : undefined;
          const need = () => {
            if (value === undefined) {
              if (i + 1 >= args.length) throw new Error(`curl: ${name} には引数が必要です`);
              value = args[++i];
            }
            return value;
          };
          if (name === '--request') opts.method = need().toUpperCase();
          else if (name === '--header') setHeader(need());
          else if (
            name === '--data' ||
            name === '--data-raw' ||
            name === '--data-binary' ||
            name === '--data-ascii'
          )
            addData(need());
          else if (name === '--output') opts.output = need();
          else if (name === '--remote-name') opts.remoteName = true;
          else if (name === '--include') opts.include = true;
          else if (name === '--head') opts.head = true;
          else if (name === '--fail') opts.fail = true;
          else if (name === '--silent') opts.silent = true;
          else if (name === '--show-error') continue;
          else if (name === '--verbose') opts.verbose = true;
          else if (name === '--location' || name === '--no-location' || name === '--compressed')
            continue;
          else if (name === '--insecure') continue;
          else if (name === '--user') opts.user = need();
          else if (name === '--user-agent') opts.userAgent = need();
          else if (name === '--referer') setHeader('Referer: ' + need());
          else if (name === '--max-time') setMaxTime(need());
          else throw new Error(`curl: 不明なオプション: ${arg}`);
          continue;
        }
        const short = arg.slice(1);
        for (let j = 0; j < short.length; j++) {
          const ch = short[j];
          if (ch === 's') opts.silent = true;
          else if (ch === 'S' || ch === 'k' || ch === 'L') continue;
          else if (ch === 'i') opts.include = true;
          else if (ch === 'I') opts.head = true;
          else if (ch === 'f') opts.fail = true;
          else if (ch === 'v') opts.verbose = true;
          else if (ch === 'O') opts.remoteName = true;
          else if ('XHdouAem'.includes(ch)) {
            let value = short.slice(j + 1);
            if (!value) {
              if (i + 1 >= args.length) throw new Error(`curl: -${ch} には引数が必要です`);
              value = args[++i];
            }
            applyValue(ch, value);
            break;
          } else throw new Error(`curl: 不明なオプション: -${ch}`);
        }
      }
      if (!positional.length) throw new Error('curl: URL を指定してください（curl --help で使い方）');
      if (positional.length > 1) throw new Error('curl: URL は1つだけ指定してください');
      opts.url = positional[0];
      return opts;
    }

    function remoteNameFromUrl(url) {
      try {
        const u = new URL(url);
        const segs = u.pathname.split('/').filter(Boolean);
        if (!segs.length) return 'index.html';
        return decodeURIComponent(segs[segs.length - 1]).replace(/[\\/]/g, '_') || 'index.html';
      } catch {
        return 'download';
      }
    }

    async function curlFetchJson(instance, payload, signal) {
      const res = await fetch(instance + '/api/terminal-fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });
      const raw = await res.text();
      let data = null;
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
      if (res.ok && data && typeof data === 'object' && typeof data.status === 'number') {
        return { data };
      }
      const message = data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
      return { error: message, status: res.status };
    }

    async function directFetch(payload, signal) {
      const headers = {};
      for (const [key, value] of Object.entries(payload.headers || {})) {
        if (!TERM_DIRECT_BLOCKED.has(key.toLowerCase())) headers[key] = value;
      }
      const res = await fetch(payload.url, {
        method: payload.method,
        headers,
        body: ['GET', 'HEAD'].includes(payload.method) ? undefined : payload.body,
        redirect: 'follow',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      });
      const full = new Uint8Array(await res.arrayBuffer());
      const truncated = full.length > TERM_MAX_RESPONSE;
      const bytes = truncated ? full.subarray(0, TERM_MAX_RESPONSE) : full;
      const type = res.headers.get('content-type') || '';
      const textual = TERM_TEXTUAL_TYPE.test(type);
      let body = '';
      if (textual) body = new TextDecoder().decode(bytes);
      else {
        for (let i = 0; i < bytes.length; i += 0x8000) {
          body += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        body = btoa(body);
      }
      return {
        url: res.url || payload.url,
        status: res.status,
        statusText: res.statusText,
        headers: [...res.headers.entries()].map(([k, v]) => [k, v]),
        body,
        encoding: textual ? 'utf8' : 'base64',
        size: bytes.length,
        truncated,
      };
    }

    async function curlRequest(payload) {
      const signal = abortCtl?.signal;
      let candidates = [];
      let yoroxyNote = '';
      try {
        candidates = LanthanumBrowserSettings.getCandidates();
      } catch (err) {
        yoroxyNote = err.message;
      }
      for (const instance of candidates) {
        try {
          const r = await curlFetchJson(instance, payload, signal);
          if (r.data) return r.data;
          if (r.status === 404 || r.status === 405 || r.status === 501) {
            yoroxyNote = 'Yoroxy サーバーが curl に対応していません（再起動してください）';
            continue;
          }
          throw new Error(r.error || 'Yoroxy サーバーでエラーが発生しました');
        } catch (err) {
          if (err?.aborted || err?.name === 'AbortError' || signal?.aborted) {
            throw termAbortError();
          }
          if (err instanceof TypeError) {
            yoroxyNote = `Yoroxy (${instance}) に接続できません`;
            continue;
          }
          throw err;
        }
      }
      try {
        return await directFetch(payload, signal);
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw termAbortError();
        throw new Error(
          `取得できませんでした（Yoroxy: ${yoroxyNote || '利用不可'} / 直接接続: ${err.message || err}）`,
        );
      }
    }

    async function curlCommand(args) {
      const opts = curlParse(args);
      if (opts.help) return CURL_HELP;
      if (opts.hasData && opts.data.startsWith('@')) {
        const file = opts.data.slice(1);
        const node = await resolveNode(file);
        if (node.type !== 'file') throw new Error(`curl: '${file}': ディレクトリです`);
        opts.data = await FS.readText(node.id);
      }
      let rawUrl = opts.url;
      if (!/^[a-z][a-z\d+.-]*:\/\//i.test(rawUrl)) {
        const local = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i.test(rawUrl);
        rawUrl = (local ? 'http://' : 'https://') + rawUrl;
      }
      let url;
      try {
        url = new URL(rawUrl);
      } catch {
        throw new Error(`curl: URL が不正です: ${opts.url}`);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(`curl: 対応していないプロトコルです: ${url.protocol}`);
      }
      const method = opts.method || (opts.head ? 'HEAD' : opts.hasData ? 'POST' : 'GET');
      const headers = { ...opts.headers };
      const hasHeader = (name) =>
        Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
      if (opts.user && !hasHeader('authorization')) {
        const token = [...new TextEncoder().encode(opts.user)]
          .map((b) => String.fromCharCode(b))
          .join('');
        headers.Authorization = 'Basic ' + btoa(token);
      }
      if (opts.userAgent && !hasHeader('user-agent')) headers['User-Agent'] = opts.userAgent;
      if (opts.hasData && !hasHeader('content-type')) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }
      const body = opts.hasData && method !== 'GET' && method !== 'HEAD' ? opts.data : undefined;
      const payload = {
        url: url.href,
        method,
        headers,
        body,
        timeoutMs: Math.round(opts.maxTime * 1000),
      };
      const res = await curlRequest(payload);
      const headersList = Array.isArray(res.headers) ? res.headers : [];
      const headerText =
        `HTTP/1.1 ${res.status} ${res.statusText || ''}`.trimEnd() +
        '\n' +
        headersList.map(([k, v]) => `${k}: ${v}`).join('\n');
      const contentType =
        (headersList.find(([k]) => k.toLowerCase() === 'content-type') || ['', ''])[1] || '';
      const isText = res.encoding !== 'base64';
      const bytes = isText
        ? new TextEncoder().encode(res.body || '')
        : termBase64ToBytes(res.body || '');
      if (opts.fail && res.status >= 400) {
        throw new Error(`curl: (22) HTTP ${res.status} ${res.statusText || ''}`.trim());
      }
      const parts = [];
      if (opts.verbose) {
        const verboseLines = [`* URL: ${res.url || payload.url}`];
        verboseLines.push(`> ${method} ${url.pathname || '/'} HTTP/1.1`);
        for (const [k, v] of Object.entries(headers)) verboseLines.push(`> ${k}: ${v}`);
        verboseLines.push(`< HTTP/1.1 ${res.status} ${res.statusText || ''}`);
        for (const [k, v] of headersList) verboseLines.push(`< ${k}: ${v}`);
        parts.push(verboseLines.join('\n'));
      }
      if (opts.include || opts.head) parts.push(headerText);
      const saveName =
        opts.output || (opts.remoteName ? remoteNameFromUrl(res.url || payload.url) : null);
      const saved = saveName !== null && !opts.head;
      if (saved) {
        const r = await resolveFrom(saveName, cwdId, true);
        const mime = contentType.split(';')[0].trim() || 'application/octet-stream';
        const blob = new Blob([bytes], { type: mime });
        if (r.id) {
          const node = await FS.get(r.id);
          if (!node || node.type !== 'file') throw new Error(`curl: '${saveName}': ディレクトリです`);
          if (isSystemNode(node)) throw new Error(`curl: '${saveName}': 書き込めません`);
          await FS.writeFile(node.id, blob);
        } else {
          if (!r.name || r.name === '.' || r.name === '..') {
            throw new Error(`curl: '${saveName}': 不正な名前です`);
          }
          await FS.createFile(r.parentId, r.name, blob, mime);
        }
        if (!opts.silent) {
          const suffix = res.truncated ? '、上限超過のため切り詰め' : '';
          parts.push(`保存しました: ${saveName} (${bytes.length} バイト${suffix})`);
        }
      } else if (!opts.head) {
        if (isText) {
          const text = (res.body || '').replace(/\n$/, '');
          if (text) parts.push(text);
          if (res.truncated && !opts.silent) parts.push('… (上限 2 MiB で切り詰めました)');
        } else {
          parts.push(
            `[バイナリデータ: ${bytes.length} バイト。保存するには -o <ファイル> を使用してください]`,
          );
        }
      }
      return parts.join('\n');
    }

    /* ---------- コマンド ---------- */
    const commandSummary = (description) => description.replace(/（[^）]*）/g, '').trim();
    const commandOptions = {
      fastfetch: ['--no-color  色を付けずに表示'],
      cd: ['引数なし  ルートへ移動', '-  直前のディレクトリへ移動'],
      ls: ['-l  詳細を表示', '-a  隠し項目も表示', '-1  1行に1項目を表示'],
      cat: ['-n, --number  行番号を表示'],
      echo: ['-n  末尾の改行を省略'],
      mkdir: ['-p  親ディレクトリも作成'],
      touch: ['既存ファイルの更新日時を更新'],
      rm: ['-f, --force  完全削除', '-r, -R  ディレクトリも対象にする'],
      rmdir: ['-f, --force  空のディレクトリを完全削除', '通常はゴミ箱へ移動'],
      mv: ['-f, --force  互換用オプション'],
      cp: ['-r  ディレクトリを再帰的にコピー'],
      head: ['-n N, --lines N  先頭から表示する行数。既定は10'],
      tail: ['-n N, --lines N  末尾から表示する行数。既定は10'],
      grep: ['-i, --ignore-case  大文字と小文字を区別しない', '-n, --line-number  行番号を表示', '-v, --invert-match  一致しない行を表示', 'パターンには正規表現を使用'],
      wc: ['-l, --lines  行数', '-w, --words  単語数', '-c, --bytes  バイト数'],
      tree: ['-a  隠し項目も表示'],
      history: ['-c  履歴を消去', 'n  直近のn件を表示'],
      uname: ['-a  OS情報をまとめて表示', '-r  バージョンを表示', '-n  ホスト名を表示'],
      theme: ['auto  システムに合わせる', 'light  ライト表示', 'dark  ダーク表示'],
      printf: ['%s  文字列', '%d  整数', '%b  エスケープを展開', '\\n  改行', '\\e  ANSI制御文字'],
    };
    function commandHelp(name) {
      const cmd = COMMANDS[name];
      const options = [...(commandOptions[name] || []), '--help  この説明を表示'];
      return ['使い方: ' + cmd.usage, '', cmd.desc, ...(cmd.note ? [cmd.note] : []),
        '', 'オプションと補足', ...options.map(item => '  ' + item)].join('\n');
    }
    const COMMANDS = {
      fastfetch: {
        usage: 'fastfetch [--no-color] [--help]',
        desc: 'Lanthanum OS と画面の情報を表示',
        run: async ({ args }) => {
          if (args.includes('--help') || args.includes('-h')) return '使い方: fastfetch [--no-color]';
          if (args.some(a => a !== '--no-color')) throw new Error('fastfetch: 不明なオプション');
          const color = (code, text) => args.includes('--no-color') ? text : '\x1b[' + code + 'm' + text + '\x1b[0m';
                    const logo = [
            '⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣠⣴⣾⣷⣦⣄⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
            '⠀⠀⠀⠀⠀⠀⠀⣀⣤⣶⣿⡿⠟⠋⠙⠻⢿⣿⣶⣤⣀⠀⠀⠀⠀⠀⠀⠀',
            '⠀⠀⠀⢀⣠⣴⣾⣿⠿⠛⠁⠀⠀⠀⠀⠀⠀⠈⠛⠿⣿⣷⣦⣄⡀⠀⠀⠀',
            '⢀⣤⣶⣿⡿⠟⠋⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠙⠻⢿⣿⣶⣤⡀',
            '⣿⣿⠛⠉⠀⠀⠀⠀⠀⠀⣀⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⠛⣿⣿',
            '⣿⣿⠀⠀⠀⠀⠀⠀⠀⢸⣿⣷⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⠀⠀⣿⣿',
            '⣿⣿⠀⠀⠀⠀⠀⠀⠀⢸⣿⣿⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⠀⠀⣿⣿',
            '⣿⣿⠀⠀⠀⠀⠀⠀⠀⢸⣿⣿⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⠀⣿⣿',
            '⣿⣿⠀⠀⠀⠀⠀⠀⠀⢸⣿⣿⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⠀⣿⣿',
            '⣿⣿⠀⠀⠀⠀⠀⠀⠀⢸⣿⣿⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⣿⣿',
            '⣿⣿⠀⠀⠀⠀⠀⠀⠀⢸⣿⣿⣶⣶⣶⣶⣶⣶⣶⠀⠀ ⠀⠀ ⠀⣿⣿',
            '⣿⣿⣤⣀⠀⠀⠀⠀⠀⠀⠉⠉⠉⠉⠉⠉⠉⠉⠉⠀⠀⠀⠀⣀⣤⣿⣿',
            '⠈⠛⠿⣿⣷⣦⣄⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣠⣴⣾⣿⠿⠛⠁',
            '⠀⠀⠀⠈⠙⠻⢿⣿⣶⣤⡀⠀⠀⠀⠀⠀⠀⢀⣤⣶⣿⡿⠟⠋⠁⠀⠀⠀',
            '⠀⠀⠀⠀⠀⠀⠀⠉⠛⠿⣿⣷⣦⣄⣠⣴⣾⣿⠿⠛⠉⠀⠀⠀⠀⠀⠀⠀',
            '⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠙⠻⢿⡿⠟⠋⠁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
          ];
          const nav = navigator;
          const browser = /Edg\//.test(nav.userAgent) ? 'Edge' :
            /Firefox\//.test(nav.userAgent) ? 'Firefox' :
            /Chrome\//.test(nav.userAgent) ? 'Chrome' :
            /Safari\//.test(nav.userAgent) ? 'Safari' : 'Unknown';
          const field = (label, value) => ({ label, value });
          const info = [
            color('1;96', 'Lanthanum OS'),
            color('95', '────────────────────────────'),
            field('OS', 'Lanthanum OS'),
            field('Kernel', 'Lanthanum'),
            field('Shell', 'Lanthanum Terminal'),
            field('Browser', browser),
            field('Platform', nav.userAgentData?.platform || nav.platform || 'Unknown'),
            field('Display', window.screen.width + ' × ' + window.screen.height),
            field('Viewport', innerWidth + ' × ' + innerHeight),
            field('Pixel ratio', String(devicePixelRatio)),
            field('CPU threads', String(nav.hardwareConcurrency || 'Unknown')),
            field('Memory', nav.deviceMemory ? nav.deviceMemory + ' GB (approx.)' : 'Unknown'),
            field('Language', nav.language || 'Unknown'),
            field('Time zone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown'),
            field('Theme', document.documentElement.dataset.theme || 'auto'),
            field('Windows', wins.size),
            '',
            Array.from({length: 8}, (_, i) => color(String(40 + i), '  ')).join(''),
            Array.from({length: 8}, (_, i) => color(String(100 + i), '  ')).join(''),
          ];
          const text = info.map(item => typeof item === 'object'
            ? color('96', item.label.padEnd(12)) + ' ' + item.value : item).join('\n');
          return { type: 'fastfetch', logo, info, text, noColor: args.includes('--no-color') };
        },
      },
      printf: {
        usage: 'printf format [args...]',
        desc: '書式付きテキストと ANSI 色を出力',
        run: async ({ args }) => {
          if (!args.length) return '';
          const decode = s => s.replace(/\\(x[0-9a-fA-F]{2}|[nrt\\e])/g, (_, e) =>
            e[0] === 'x' ? String.fromCharCode(parseInt(e.slice(1), 16)) :
              ({ n: '\n', r: '\r', t: '\t', '\\': '\\', e: '\x1b' })[e]);
          let pos = 1;
          return decode(args[0]).replace(/%[%sdb]/g, token => {
            if (token === '%%') return '%';
            const value = args[pos++] ?? '';
            if (token === '%d') return String(Number.parseInt(value, 10) || 0);
            return token === '%b' ? decode(value) : value;
          });
        },
      },
      help: {
        usage: 'help [command]',
        desc: 'コマンド一覧または個別の使い方を表示',
        run: async ({ args }) => {
          if (args[0]) {
            const cmd = COMMANDS[args[0]];
            if (!cmd) throw new Error(`help: '${args[0]}': そのようなコマンドはありません`);
            return commandHelp(args[0]);
          }
          const names = Object.keys(COMMANDS).sort();
          const width = Math.max(...names.map((n) => n.length)) + 2;
          return (
            '使用可能なコマンド:\n' +
            names.map((n) => '  ' + n.padEnd(width) + commandSummary(COMMANDS[n].desc)).join('\n')
          );
        },
      },
      clear: {
        usage: 'clear',
        desc: '画面をクリア',
        run: async () => {
          clearScreen();
          return '';
        },
      },
      pwd: {
        usage: 'pwd',
        desc: '現在のディレクトリを表示',
        run: async () => (await absolutePath()) + '\n',
      },
      cd: {
        usage: 'cd [path]',
        desc: 'ディレクトリを移動（引数なしで ~、- で前のディレクトリ）',
        note: '~ はルート（Lanthanum）を表します。documents / downloads などの英語名も使えます。',
        run: async ({ args }) => {
          const target = args[0];
          if (!target || target === '~') {
            if (cwdId !== ROOT_ID) prevCwdId = cwdId;
            cwdId = ROOT_ID;
            await refreshPrompt();
            return '';
          }
          if (target === '-') {
            if (!prevCwdId) throw new Error('cd: OLDPWD が設定されていません');
            const old = cwdId;
            cwdId = prevCwdId;
            prevCwdId = old;
            await refreshPrompt();
            return (await absolutePath()) + '\n';
          }
          const node = await resolveFolder(target);
          if (node.id !== cwdId) {
            prevCwdId = cwdId;
            cwdId = node.id;
          }
          await refreshPrompt();
          return '';
        },
      },
      ls: {
        usage: 'ls [-l] [-a] [-1] [path...]',
        desc: 'ファイル・ディレクトリを一覧表示',
        run: async ({ args }) => {
          let long = false;
          let all = false;
          let one = false;
          const paths = [];
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg === '--') {
              paths.push(...args.slice(i + 1));
              break;
            }
            if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
              for (const f of arg.slice(1)) {
                if (f === 'l') long = true;
                else if (f === 'a') all = true;
                else if (f === '1') one = true;
                else throw new Error(`ls: 不正なオプション: -${f}`);
              }
            } else paths.push(arg);
          }
          if (!paths.length) paths.push('.');
          const fmtLong = (node, name) => {
            const dir = node.type === 'folder';
            const mode = dir ? (isSystemNode(node) ? 'dr-xr-xr-x' : 'drwxr-xr-x') : '-rw-r--r--';
            const size = String(dir ? '-' : (node.size ?? 0)).padStart(8);
            const d = new Date(node.modifiedAt || node.createdAt || Date.now());
            const pad = (n) => String(n).padStart(2, '0');
            const stamp =
              `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
              `${pad(d.getHours())}:${pad(d.getMinutes())}`;
            return `${mode} ${size} ${stamp} ${name}`;
          };
          const blocks = [];
          for (const raw of paths) {
            const node = await resolveNode(raw);
            if (node.type === 'file') {
              blocks.push({
                header: null,
                lines: [long ? fmtLong(node, node.name) : node.name],
              });
              continue;
            }
            const rows = await FS.list(node.id);
            rows.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
            const items = all
              ? [{ ...node, name: '.' }, { ...node, name: '..' }, ...rows]
              : rows;
            const lines = [];
            if (long) items.forEach((n) => lines.push(fmtLong(n, n.name)));
            else if (one) items.forEach((n) => lines.push(n.name));
            else if (items.length) lines.push(items.map((n) => n.name).join('  '));
            blocks.push({ header: paths.length > 1 ? `${raw}:` : null, lines });
          }
          const out = [];
          blocks.forEach((block, index) => {
            if (index) out.push('');
            if (block.header) out.push(block.header);
            out.push(...block.lines);
          });
          return out.join('\n');
        },
      },
      cat: {
        usage: 'cat [-n] [file...]',
        desc: 'ファイル内容を表示',
        run: async ({ args, stdin }) => {
          let number = false;
          const files = [];
          for (const arg of args) {
            if (arg === '-n' || arg === '--number') number = true;
            else if (arg === '--') continue;
            else if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
              throw new Error(`cat: 不正なオプション: ${arg}`);
            } else files.push(arg);
          }
          const parts = [];
          if (!files.length) parts.push(stdin);
          else {
            for (const raw of files) {
              const node = await resolveNode(raw);
              if (node.type !== 'file') throw new Error(`cat: '${raw}': ディレクトリです`);
              parts.push(await FS.readText(node.id));
            }
          }
          let text = parts.join('');
          if (number && text) {
            const lines = text.split('\n');
            if (lines[lines.length - 1] === '') lines.pop();
            text = lines.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n') + '\n';
          }
          return text;
        },
      },
      echo: {
        usage: 'echo [-n] [text...]',
        desc: 'テキストを出力（> でファイルへ、>> で追記）',
        run: ({ args }) => {
          let noNewline = false;
          let rest = args;
          if (args[0] === '-n') {
            noNewline = true;
            rest = args.slice(1);
          }
          return rest.join(' ') + (noNewline ? '' : '\n');
        },
      },
      mkdir: {
        usage: 'mkdir [-p] dir...',
        desc: 'ディレクトリを作成（-p で中間ディレクトリも作成）',
        run: async ({ args }) => {
          let parents = false;
          const dirs = [];
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg === '-p' || arg === '--parents') parents = true;
            else if (arg === '--') {
              dirs.push(...args.slice(i + 1));
              break;
            } else if (arg.startsWith('-') && arg.length > 1) {
              throw new Error(`mkdir: 不正なオプション: ${arg}`);
            } else dirs.push(arg);
          }
          if (!dirs.length) throw new Error('mkdir: 作成するディレクトリ名を指定してください');
          for (const raw of dirs) {
            try {
              await makeDir(raw, parents);
            } catch (err) {
              throw termRelabel('mkdir', err);
            }
          }
          return '';
        },
      },
      touch: {
        usage: 'touch file...',
        desc: '空のファイルを作成（既存ファイルの更新日時を更新）',
        run: async ({ args }) => {
          const files = [];
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg === '--') {
              files.push(...args.slice(i + 1));
              break;
            }
            if (arg.startsWith('-') && arg.length > 1) {
              throw new Error(`touch: 不正なオプション: ${arg}`);
            }
            files.push(arg);
          }
          if (!files.length) throw new Error('touch: ファイル名を指定してください');
          for (const raw of files) {
            try {
              const r = await resolveFrom(raw, cwdId, true);
              if (r.id) {
                const node = await FS.get(r.id);
                if (!node) throw new Error(`'${raw}': そのようなファイルやディレクトリはありません`);
                if (node.type !== 'file') throw new Error(`'${raw}': ディレクトリです`);
                const blob = await FS.readBlob(node.id);
                await FS.writeFile(node.id, blob);
              } else {
                if (!r.name || r.name === '.' || r.name === '..') {
                  throw new Error(`'${raw}': 不正な名前です`);
                }
                await FS.createFile(r.parentId, r.name, '', 'text/plain');
              }
            } catch (err) {
              throw termRelabel('touch', err);
            }
          }
          return '';
        },
      },
      rm: {
        usage: 'rm [-f] [-r] file...',
        desc: 'ファイルを削除（通常はゴミ箱へ。-f で完全削除、-r でディレクトリ対象）',
        note: '-f / --force を付けるとゴミ箱を使わずに完全削除します。ディレクトリは -r が必要です。',
        run: async ({ args }) => {
          try {
            return await removeItems(args, false);
          } catch (err) {
            throw termRelabel('rm', err);
          }
        },
      },
      rmdir: {
        usage: 'rmdir [-f] dir...',
        desc: '空のディレクトリを削除（通常はゴミ箱へ、-f で完全削除）',
        run: async ({ args }) => {
          try {
            return await removeItems(args, true);
          } catch (err) {
            throw termRelabel('rmdir', err);
          }
        },
      },
      mv: {
        usage: 'mv source... destination',
        desc: 'ファイル・ディレクトリを移動、または名前を変更',
        run: async ({ args }) => {
          try {
            const cleaned = [];
            for (let i = 0; i < args.length; i++) {
              const arg = args[i];
              if (arg === '--force') continue;
              if (arg === '--') {
                cleaned.push(...args.slice(i + 1));
                break;
              }
              if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
                if (arg === '-f') continue;
                throw new Error(`不正なオプション: ${arg}`);
              }
              cleaned.push(arg);
            }
            if (cleaned.length < 2) throw new Error('移動元と移動先を指定してください');
            const sources = cleaned.slice(0, -1);
            const destRaw = cleaned[cleaned.length - 1];
            const destInfo = await resolveFrom(destRaw, cwdId, true);
            const destNode = destInfo.id ? await FS.get(destInfo.id) : null;
            if (sources.length > 1 && (!destNode || destNode.type !== 'folder')) {
              throw new Error(`'${destRaw}': ディレクトリではありません`);
            }
            for (const raw of sources) {
              const node = await resolveNode(raw);
              if (isSystemNode(node) || node.id === ROOT_ID) {
                throw new Error(`'${raw}': システムフォルダは移動できません`);
              }
              let targetParentId;
              let targetName;
              if (destNode && destNode.type === 'folder') {
                targetParentId = destNode.id;
                targetName = node.name;
              } else if (destNode) {
                throw new Error(`'${destRaw}': ファイルが存在します`);
              } else {
                targetParentId = destInfo.parentId;
                targetName = destInfo.name;
              }
              if (node.parentId === targetParentId) {
                if (node.name !== targetName) await FS.rename(node.id, targetName);
                continue;
              }
              const siblings = await FS.list(targetParentId);
              if (siblings.some((n) => n.name === targetName)) {
                throw new Error(`'${destRaw}': ファイルが存在します`);
              }
              await FS.move(node.id, targetParentId);
              if (targetName !== node.name) await FS.rename(node.id, targetName);
            }
            return '';
          } catch (err) {
            throw termRelabel('mv', err);
          }
        },
      },
      cp: {
        usage: 'cp [-r] source... destination',
        desc: 'ファイル・ディレクトリをコピー（ディレクトリは -r）',
        run: async ({ args }) => {
          let recursive = false;
          const items = [];
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg === '--') {
              items.push(...args.slice(i + 1));
              break;
            }
            if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
              if (arg === '--recursive' || arg === '--archive') recursive = true;
              else if (arg === '--force') continue;
              else if (arg.startsWith('--')) throw new Error(`不正なオプション: ${arg}`);
              else {
                for (const f of arg.slice(1)) {
                  if (f === 'r' || f === 'R' || f === 'a') recursive = true;
                  else if (f === 'f') continue;
                  else throw new Error(`不正なオプション: -${f}`);
                }
              }
            } else items.push(arg);
          }
          if (items.length < 2) throw new Error('コピー元とコピー先を指定してください');
          try {
            const sources = items.slice(0, -1);
            const destRaw = items[items.length - 1];
            const destInfo = await resolveFrom(destRaw, cwdId, true);
            const destNode = destInfo.id ? await FS.get(destInfo.id) : null;
            if (destNode && destNode.type !== 'folder') {
              if (sources.length > 1) throw new Error(`'${destRaw}': ディレクトリではありません`);
              if (isSystemNode(destNode)) {
                throw new Error(`'${destRaw}': システムフォルダにはコピーできません`);
              }
            }
            if (!destNode && sources.length > 1) {
              throw new Error(`'${destRaw}': そのようなファイルやディレクトリはありません`);
            }
            const isDescendant = async (maybeChildId, ancestorId) => {
              let cur = maybeChildId;
              let guard = 0;
              while (cur && guard++ < 128) {
                if (cur === ancestorId) return true;
                const n = await FS.get(cur);
                cur = n ? n.parentId : null;
              }
              return false;
            };
            const copyInto = async (src, parentId, name, depth = 0) => {
              if (depth > 32) throw new Error('階層が深すぎます');
              const rows = await FS.list(parentId);
              const existing = rows.find((n) => n.name === name);
              if (src.type === 'file') {
                const blob = await FS.readBlob(src.id);
                if (existing) {
                  if (existing.type !== 'file') throw new Error(`'${name}': ディレクトリです`);
                  if (isSystemNode(existing)) {
                    throw new Error(`'${name}': システムフォルダにはコピーできません`);
                  }
                  await FS.writeFile(existing.id, blob);
                } else {
                  await FS.createFile(parentId, name, blob, src.mime || 'text/plain');
                }
                return;
              }
              if (!recursive) {
                throw new Error(`-r を指定してください: '${src.name}' はディレクトリです`);
              }
              if (await isDescendant(parentId, src.id)) {
                throw new Error(`'${src.name}' を自分自身の中にはコピーできません`);
              }
              let targetId;
              if (existing) {
                if (existing.type !== 'folder') throw new Error(`'${name}': ディレクトリではありません`);
                targetId = existing.id;
              } else {
                targetId = (await FS.createFolder(parentId, name)).id;
              }
              const kids = await FS.list(src.id);
              for (const k of kids) await copyInto(k, targetId, k.name, depth + 1);
            };
            for (const raw of sources) {
              const src = await resolveNode(raw);
              if (destNode && destNode.type === 'folder') {
                await copyInto(src, destNode.id, src.name);
              } else {
                await copyInto(src, destInfo.parentId, destInfo.name);
              }
            }
            return '';
          } catch (err) {
            throw termRelabel('cp', err);
          }
        },
      },
      head: {
        usage: 'head [-n N] [file...]',
        desc: '先頭 N 行を表示（既定 10 行）',
        run: async ({ args, stdin }) => headTail(args, stdin, false),
      },
      tail: {
        usage: 'tail [-n N] [file...]',
        desc: '末尾 N 行を表示（既定 10 行）',
        run: async ({ args, stdin }) => headTail(args, stdin, true),
      },
      grep: {
        usage: 'grep [-i] [-n] [-v] pattern [file...]',
        desc: 'パターンに一致する行を表示（正規表現）',
        run: async ({ args, stdin }) => {
          let ignoreCase = false;
          let showNum = false;
          let invert = false;
          const rest = [];
          for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg === '--') {
              rest.push(...args.slice(i + 1));
              break;
            }
            if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
              if (arg.startsWith('--')) {
                if (arg === '--ignore-case') ignoreCase = true;
                else if (arg === '--line-number') showNum = true;
                else if (arg === '--invert-match') invert = true;
                else throw new Error(`grep: 不正なオプション: ${arg}`);
              } else {
                for (const f of arg.slice(1)) {
                  if (f === 'i') ignoreCase = true;
                  else if (f === 'n') showNum = true;
                  else if (f === 'v') invert = true;
                  else throw new Error(`grep: 不正なオプション: -${f}`);
                }
              }
            } else rest.push(arg);
          }
          const pattern = rest.shift();
          if (pattern === undefined) throw new Error('grep: 検索パターンを指定してください');
          let re;
          try {
            re = new RegExp(pattern, ignoreCase ? 'i' : '');
          } catch (err) {
            throw new Error(`grep: 正規表現が不正です: ${err.message}`);
          }
          const sources = [];
          if (!rest.length) sources.push({ name: null, text: stdin });
          else {
            for (const raw of rest) {
              const node = await resolveNode(raw);
              if (node.type !== 'file') throw new Error(`grep: '${raw}': ディレクトリです`);
              sources.push({ name: raw, text: await FS.readText(node.id) });
            }
          }
          const multiple = sources.length > 1;
          const out = [];
          for (const src of sources) {
            const lines = src.text.split('\n');
            if (lines.length && lines[lines.length - 1] === '') lines.pop();
            lines.forEach((line, idx) => {
              const match = re.test(line);
              if (invert ? match : !match) return;
              let prefix = '';
              if (multiple && src.name !== null) prefix += src.name + ':';
              if (showNum) prefix += idx + 1 + ':';
              out.push(prefix + line);
            });
          }
          return out.join('\n');
        },
      },
      wc: {
        usage: 'wc [-l] [-w] [-c] [file...]',
        desc: '行数・単語数・バイト数を表示',
        run: async ({ args, stdin }) => {
          let showL = false;
          let showW = false;
          let showC = false;
          const files = [];
          for (const arg of args) {
            if (arg === '--lines') showL = true;
            else if (arg === '--words') showW = true;
            else if (arg === '--bytes') showC = true;
            else if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
              if (arg.startsWith('--')) throw new Error(`wc: 不正なオプション: ${arg}`);
              for (const f of arg.slice(1)) {
                if (f === 'l') showL = true;
                else if (f === 'w') showW = true;
                else if (f === 'c') showC = true;
                else throw new Error(`wc: 不正なオプション: -${f}`);
              }
            } else files.push(arg);
          }
          const all = !showL && !showW && !showC;
          const sources = [];
          if (!files.length) sources.push({ name: null, text: stdin });
          else {
            for (const raw of files) {
              const node = await resolveNode(raw);
              if (node.type !== 'file') throw new Error(`wc: '${raw}': ディレクトリです`);
              sources.push({ name: raw, text: await FS.readText(node.id) });
            }
          }
          const encoder = new TextEncoder();
          const out = [];
          for (const src of sources) {
            const lines = (src.text.match(/\n/g) || []).length;
            const words = (src.text.trim().match(/\S+/g) || []).length;
            const bytes = encoder.encode(src.text).length;
            const cols = [];
            if (all || showL) cols.push(String(lines).padStart(6));
            if (all || showW) cols.push(String(words).padStart(6));
            if (all || showC) cols.push(String(bytes).padStart(7));
            out.push(cols.join(' ') + (src.name !== null ? ' ' + src.name : ''));
          }
          return out.join('\n');
        },
      },
      tree: {
        usage: 'tree [-a] [path]',
        desc: 'ディレクトリ構造をツリー表示',
        run: async ({ args }) => {
          let showAll = false;
          const rest = [];
          for (const arg of args) {
            if (arg === '-a') showAll = true;
            else if (arg.startsWith('-') && arg.length > 1) {
              throw new Error(`tree: 不正なオプション: ${arg}`);
            } else rest.push(arg);
          }
          const start = rest[0] ? await resolveNode(rest[0]) : await resolveNode('.');
          if (start.type !== 'folder') return start.name;
          const lines = [rest[0] || '.'];
          let dirs = 0;
          let filesCount = 0;
          let shown = 0;
          let cut = false;
          const walk = async (id, prefix, depth) => {
            if (depth > 10) return;
            const rows = await FS.list(id);
            rows.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
            const list = showAll ? rows : rows.filter((n) => !n.name.startsWith('.'));
            for (let i = 0; i < list.length; i++) {
              if (shown >= 1000) {
                cut = true;
                return;
              }
              const n = list[i];
              const last = i === list.length - 1;
              lines.push(prefix + (last ? '└── ' : '├── ') + n.name);
              shown++;
              if (n.type === 'folder') {
                dirs++;
                await walk(n.id, prefix + (last ? '    ' : '│   '), depth + 1);
              } else filesCount++;
            }
          };
          await walk(start.id, '', 0);
          if (cut) lines.push('… (1000 項目で省略)');
          lines.push('');
          lines.push(`${dirs} directories, ${filesCount} files`);
          return lines.join('\n');
        },
      },
      open: {
        usage: 'open <path|app>',
        desc: 'ファイルをメモで開く、またはアプリを起動',
        run: async ({ args }) => {
          if (!args[0]) throw new Error('open: ファイルまたはアプリ名を指定してください');
          const target = args[0];
          const app = apps[target] || Object.values(apps).find((a) => a.name === target);
          if (app) {
            openApp(app.id);
            return '';
          }
          const node = await resolveNode(target);
          if (node.type === 'folder') {
            openApp('finder');
            return '';
          }
          if (!termIsTextNode(node)) {
            throw new Error(`open: '${target}': テキストファイルではありません`);
          }
          if (!apps.notes || apps.notes.hidden) throw new Error('open: メモアプリが利用できません');
          openApp('notes', { fileId: node.id });
          return '';
        },
      },
      curl: {
        usage: 'curl [options] <url>',
        desc: 'URL からデータを取得（Yoroxy 経由）',
        note: '詳細は curl --help を実行してください。',
        run: async ({ args }) => curlCommand(args),
      },
      history: {
        usage: 'history [-c] [n]',
        desc: 'コマンド履歴を表示（-c で消去）',
        run: ({ args }) => {
          if (args[0] === '-c') {
            history.length = 0;
            histIndex = 0;
            histDraft = '';
            termSaveHistory(history);
            return '';
          }
          let n = history.length;
          if (args[0]) {
            if (!/^\d+$/.test(args[0])) throw new Error('history: 数値を指定してください');
            n = Number(args[0]);
          }
          const start = Math.max(0, history.length - n);
          return history
            .slice(start)
            .map((cmd, i) => `${String(start + i + 1).padStart(4)}  ${cmd}`)
            .join('\n');
        },
      },
      date: {
        usage: 'date',
        desc: '現在の日時を表示',
        run: () => new Date().toString(),
      },
      whoami: {
        usage: 'whoami',
        desc: 'ユーザー名を表示',
        run: () => 'lanthanum',
      },
      hostname: {
        usage: 'hostname',
        desc: 'ホスト名を表示',
        run: () => 'lanthanum',
      },
      uname: {
        usage: 'uname [-a] [-r] [-n]',
        desc: 'OS 情報を表示',
        run: ({ args }) => {
          if (args.includes('-a')) return `Lanthanum lanthanum 0.2.0 ${navigator.userAgent}`;
          if (args.includes('-r')) return '0.2.0';
          if (args.includes('-n')) return 'lanthanum';
          return 'Lanthanum';
        },
      },
      theme: {
        usage: 'theme [auto|light|dark]',
        desc: 'OS の外観テーマを表示・変更',
        run: ({ args }) => {
          if (!args[0]) return (S.theme || 'auto') + '\n';
          const value = args[0].toLowerCase();
          if (!['auto', 'light', 'dark'].includes(value)) {
            throw new Error('theme: auto / light / dark のいずれかを指定してください');
          }
          S.theme = value;
          apply();
          save();
          return '';
        },
      },
      exit: {
        usage: 'exit',
        desc: 'ターミナルを閉じる',
        run: () => {
          close(ctx.win);
          return '';
        },
      },
    };

    async function removeItems(args, emptyOnly) {
      let force = false;
      let recursive = false;
      const targets = [];
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--') {
          targets.push(...args.slice(i + 1));
          break;
        }
        if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
          if (arg.startsWith('--')) {
            if (arg === '--force') force = true;
            else if (arg === '--recursive') recursive = true;
            else throw new Error(`不正なオプション: ${arg}`);
            continue;
          }
          for (const f of arg.slice(1)) {
            if (f === 'f') force = true;
            else if (f === 'r' || f === 'R') recursive = true;
            else throw new Error(`不正なオプション: -${f}`);
          }
        } else targets.push(arg);
      }
      if (!targets.length) throw new Error('削除するファイルを指定してください');
      for (const raw of targets) {
        let node;
        try {
          node = await resolveNode(raw);
        } catch (err) {
          if (force) continue;
          throw err;
        }
        if (isSystemNode(node) || node.id === ROOT_ID) {
          throw new Error(`'${raw}': システムフォルダは削除できません`);
        }
        if (node.type === 'folder') {
          if (!recursive && !emptyOnly) {
            throw new Error(`'${raw}': ディレクトリです（-r を指定してください）`);
          }
          if (emptyOnly) {
            const kids = await FS.list(node.id);
            if (kids.length) throw new Error(`'${raw}': ディレクトリは空ではありません`);
          }
        } else if (emptyOnly) {
          throw new Error(`'${raw}': ディレクトリではありません`);
        }
        if (force) await FS.remove(node.id);
        else await FS.trash(node.id);
      }
      return '';
    }

    async function headTail(args, stdin, fromEnd) {
      const cmdName = fromEnd ? 'tail' : 'head';
      let count = 10;
      const files = [];
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '-n' || arg === '--lines') {
          const value = args[++i];
          if (value === undefined || !/^\d+$/.test(value)) {
            throw new Error(`${cmdName}: 行数の指定が不正です`);
          }
          count = Number(value);
        } else if (arg.startsWith('-n') && arg.length > 2) {
          const value = arg.slice(2);
          if (!/^\d+$/.test(value)) throw new Error(`${cmdName}: 行数の指定が不正です`);
          count = Number(value);
        } else if (arg.startsWith('-') && arg.length > 1 && arg !== '-') {
          throw new Error(`${cmdName}: 不正なオプション: ${arg}`);
        } else files.push(arg);
      }
      const sources = [];
      if (!files.length) sources.push({ name: null, text: stdin });
      else {
        for (const raw of files) {
          const node = await resolveNode(raw);
          if (node.type !== 'file') throw new Error(`${cmdName}: '${raw}': ディレクトリです`);
          sources.push({ name: raw, text: await FS.readText(node.id) });
        }
      }
      const blocks = [];
      for (const src of sources) {
        const lines = src.text.split('\n');
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        const selected = fromEnd ? (count ? lines.slice(-count) : []) : lines.slice(0, count);
        const body = selected.length ? selected.join('\n') + '\n' : '';
        blocks.push({
          header: files.length > 1 ? `==> ${src.name} <==` : null,
          body,
        });
      }
      return blocks
        .map((block) => (block.header ? block.header + '\n' + block.body : block.body))
        .join(files.length > 1 ? '\n' : '')
        .replace(/\n$/, '');
    }

    function pushHistory(line) {
      if (!line.trim()) return;
      if (history[history.length - 1] !== line) {
        history.push(line);
        if (history.length > TERM_HISTORY_MAX) history.shift();
        termSaveHistory(history);
      }
      histIndex = history.length;
      histDraft = '';
    }
    function historyStep(step) {
      if (!history.length) return;
      if (histIndex === history.length) histDraft = input.value;
      const next = clamp(histIndex + step, 0, history.length);
      histIndex = next;
      setInput(next === history.length ? histDraft : history[next]);
    }
    function handleInterrupt() {
      if (busy) {
        abortCtl?.abort();
        return;
      }
      print(promptTextStr + input.value + '^C', 'term-cmd');
      setInput('');
    }

    async function runCommand(args, stdin) {
      const name = args[0];
      const cmd = COMMANDS[name];
      if (!cmd) throw new Error(`${name}: コマンドが見つかりません（help で一覧を表示）`);
      if (name !== 'curl' && args.slice(1).includes('--help')) {
        return commandHelp(name);
      }
      const result = await cmd.run({ args: args.slice(1), stdin });
      return result == null ? '' : result?.type === 'fastfetch' ? result : String(result);
    }
    async function executeLine(line) {
      const tokens = termTokenize(line);
      if (!tokens.length) return;
      const stages = termSplitPipeline(tokens);
      let stdin = '';
      for (let i = 0; i < stages.length; i++) {
        const redir = termExtractRedirections(stages[i]);
        if (!redir.args.length) throw new Error('コマンドがありません');
        if (redir.stdin !== null) {
          const node = await resolveNode(redir.stdin);
          if (node.type !== 'file') throw new Error(`'${redir.stdin}': ディレクトリです`);
          stdin = await FS.readText(node.id);
        }
        const result = await runCommand(redir.args, stdin);
        if (result?.type === 'fastfetch' && redir.stdout === null && i === stages.length - 1) {
          printFastfetch(result);
          continue;
        }
        const out = result?.type === 'fastfetch' ? result.text : result;
        if (redir.stdout !== null) {
          await writeOutput(redir.stdout, out, redir.append);
          stdin = '';
        } else if (i < stages.length - 1) {
          stdin = out;
        } else if (out) {
          print(out.endsWith('\n') ? out.slice(0, -1) : out);
        }
      }
    }
    async function submit(raw) {
      if (disposed) return;
      print(promptTextStr + raw, 'term-cmd');
      const trimmed = raw.trim();
      if (!trimmed) return;
      pushHistory(raw);
      busy = true;
      abortCtl = new AbortController();
      try {
        await executeLine(trimmed);
      } catch (err) {
        if (err?.aborted || err?.name === 'AbortError') print('^C', 'term-err');
        else print(String(err?.message || err), 'term-err');
      } finally {
        busy = false;
        abortCtl = null;
        if (!disposed) input.focus();
      }
    }

    async function completeInput() {
      const value = input.value;
      const cursor = input.selectionStart ?? value.length;
      if (cursor !== value.length || !value.trim()) return;
      const match = value.match(/^(.*\s)?(\S*)$/);
      const head = match[1] || '';
      const token = match[2] || '';
      const isFirst = !head.trim();
      if (isFirst && !token.includes('/')) {
        const names = Object.keys(COMMANDS)
          .filter((n) => n.startsWith(token))
          .sort();
        if (!names.length) return;
        if (names.length === 1) {
          setInput(head + names[0] + ' ');
          return;
        }
        const common = termCommonPrefix(names);
        if (common.length > token.length) setInput(head + common);
        print(names.join('  '), 'term-meta');
        return;
      }
      const slash = token.lastIndexOf('/');
      const dirPart = slash >= 0 ? token.slice(0, slash + 1) : '';
      const basePart = slash >= 0 ? token.slice(slash + 1) : token;
      let rows;
      try {
        const dir = await resolveFolder(dirPart || '.');
        rows = await FS.list(dir.id);
      } catch {
        return;
      }
      const names = rows
        .map((n) => n.name)
        .filter((n) => n.startsWith(basePart))
        .sort((a, b) => a.localeCompare(b, 'ja'));
      if (!names.length) return;
      const quoteName = (s) =>
        /[\s'"\\|<>]/.test(s) ? '"' + s.replace(/["\\]/g, '\\$&') + '"' : s;
      if (names.length === 1) {
        setInput(head + dirPart + quoteName(names[0]) + ' ');
        return;
      }
      const common = termCommonPrefix(names);
      if (common.length > basePart.length) setInput(head + dirPart + quoteName(common));
      print(names.join('  '), 'term-meta');
    }

    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (busy) return;
        const raw = input.value;
        input.value = '';
        void submit(raw);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        historyStep(-1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        historyStep(1);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (!busy) void completeInput();
      } else if (mod && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        handleInterrupt();
      } else if (mod && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        clearScreen();
      } else if (mod && (e.key === 'u' || e.key === 'U')) {
        e.preventDefault();
        setInput('');
      }
    });
    screen.addEventListener('click', () => {
      const selection = window.getSelection && window.getSelection().toString();
      if (!selection && active === ctx.win) input.focus();
    });
    ctx.win.el.addEventListener('pointerdown', () => {
      if (active === ctx.win && !window.getSelection().toString()) input.focus();
    });

    ctx.win.appMenus = [
      [
        'シェル',
        () => [
          ['新しいウインドウ', () => openApp('terminal')],
          ['画面をクリア', clearScreen, 'Ctrl+L'],
          '-',
          ['閉じる', () => close(ctx.win)],
        ],
      ],
    ];
    void refreshPrompt();
    print('Lanthanum Terminal', 'term-meta');
    input.focus();

    return () => {
      disposed = true;
      abortCtl?.abort();
      body.classList.remove('term-host');
    };
  },
});
