'use strict';
/* 仮想ファイルシステム（IndexedDB 永続化）
   Finder などの UI はこの API だけに依存する。
   将来 LocalFolder などのプロバイダを追加する場合も同じインターフェースを実装して差し替えられるようにする。 */
const FS = (() => {
  const DB_NAME = 'lanthanum:fs';
  const DB_VERSION = 1;
  const ROOT_ID = 'root';
  const IDS = {
    root: ROOT_ID,
    desktop: 'desktop',
    documents: 'documents',
    pictures: 'pictures',
    downloads: 'downloads',
    trash: 'trash',
  };
  const SYSTEM_IDS = new Set(Object.values(IDS));
  const TRASH_ID = IDS.trash;
  const listeners = new Set();
  let dbPromise = null;
  let readyPromise = null;
  let idSeq = 0;

  const WELCOME_TEXT = [
    'Lanthanum OS へようこそ！',
    '',
    'これは Finder の仮想ファイルシステムです。',
    '作成したフォルダやファイルは、このブラウザ内（IndexedDB）に保存されます。',
    '',
    '・「＋ フォルダ」「＋ テキスト」で新規作成',
    '・「読み込む」またはドラッグ＆ドロップで実ファイルを取り込み',
    '・右クリックで名前変更・削除・書き出し',
    '・Delete キーでゴミ箱へ移動、F2 で名前変更、Enter で開く',
  ].join('\n');

  const SAMPLE_SVG =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#6e5cff"/><stop offset=".5" stop-color="#2d8cff"/><stop offset="1" stop-color="#4fe0c0"/>` +
    `</linearGradient></defs>` +
    `<rect width="640" height="400" fill="url(#g)"/>` +
    `<circle cx="480" cy="110" r="150" fill="#fff" opacity=".12"/>` +
    `<circle cx="150" cy="320" r="190" fill="#fff" opacity=".1"/>` +
    `<path d="M320 90l120 70v140l-120 70-120-70V160z" fill="none" stroke="#fff" stroke-width="14" stroke-linejoin="round"/>` +
    `<path d="M300 170v90h70" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`;

  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('データベース操作に失敗しました'));
    });
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('保存に失敗しました'));
      tx.onabort = () => reject(tx.error || new Error('保存が中断されました'));
    });
  }

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('このブラウザでは IndexedDB を利用できません'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('nodes')) {
          const store = db.createObjectStore('nodes', { keyPath: 'id' });
          store.createIndex('byParent', 'parentId');
        }
        if (!db.objectStoreNames.contains('contents')) {
          db.createObjectStore('contents', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB を開けませんでした'));
    });
    return dbPromise;
  }

  async function seedIfNeeded(db) {
    const tx = db.transaction(['nodes', 'contents'], 'readwrite');
    const finished = done(tx);
    const nodes = tx.objectStore('nodes');
    const contents = tx.objectStore('contents');
    const root = await reqP(nodes.get(ROOT_ID));
    if (root) {
      await finished;
      return;
    }
    const now = Date.now();
    const folder = (id, name, system = false) => {
      nodes.put({
        id,
        parentId: ROOT_ID,
        name,
        type: 'folder',
        system,
        size: 0,
        createdAt: now,
        modifiedAt: now,
      });
    };
    nodes.put({
      id: ROOT_ID,
      parentId: null,
      name: 'Lanthanum',
      type: 'folder',
      system: true,
      size: 0,
      createdAt: now,
      modifiedAt: now,
    });
    folder(IDS.desktop, 'デスクトップ', true);
    folder(IDS.documents, '書類', true);
    folder(IDS.pictures, 'ピクチャ', true);
    folder(IDS.downloads, 'ダウンロード', true);
    folder(IDS.trash, 'ゴミ箱', true);

    const file = (id, parentId, name, mime, data) => {
      const size = typeof data === 'string' ? new Blob([data]).size : data.size;
      nodes.put({
        id,
        parentId,
        name,
        type: 'file',
        system: false,
        mime,
        size,
        createdAt: now,
        modifiedAt: now,
      });
      contents.put({ id, data });
    };
    file('seed-welcome', IDS.documents, 'ようこそ.txt', 'text/plain', WELCOME_TEXT);
    file('seed-sample', IDS.pictures, 'サンプル.svg', 'image/svg+xml', SAMPLE_SVG);
    await finished;
  }

  function ready() {
    if (!readyPromise) {
      readyPromise = (async () => {
        const db = await openDB();
        await seedIfNeeded(db);
        return db;
      })();
    }
    return readyPromise;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function notify(evt) {
    listeners.forEach((fn) => {
      try {
        fn(evt);
      } catch (err) {
        console.error(err);
      }
    });
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return (
      'n-' + Date.now().toString(36) + '-' + ++idSeq + '-' + Math.random().toString(36).slice(2, 8)
    );
  }

  function validateName(name) {
    const clean = String(name ?? '').trim();
    if (!clean) throw new Error('名前を入力してください');
    if (clean === '.' || clean === '..') throw new Error('その名前は使用できません');
    if (/[\\/]/.test(clean)) throw new Error('名前に「/」や「\\」は使えません');
    if (/[\x00-\x1f]/.test(clean)) throw new Error('名前に使用できない文字が含まれています');
    return clean;
  }

  function splitExt(name) {
    const i = name.lastIndexOf('.');
    return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ''];
  }

  function uniqueName(name, names, isFile) {
    if (!names.has(name)) return name;
    const [base, ext] = isFile ? splitExt(name) : [name, ''];
    let i = 2;
    while (names.has(base + ' ' + i + ext)) i++;
    return base + ' ' + i + ext;
  }

  function toSize(data) {
    return typeof data === 'string'
      ? new Blob([data]).size
      : data && typeof data.size === 'number'
        ? data.size
        : new Blob([data]).size;
  }

  function isSystem(node) {
    return !!(node && (node.system || SYSTEM_IDS.has(node.id)));
  }

  async function get(id) {
    const db = await ready();
    const tx = db.transaction('nodes', 'readonly');
    return (await reqP(tx.objectStore('nodes').get(id))) || null;
  }

  async function list(parentId = ROOT_ID) {
    const db = await ready();
    const tx = db.transaction('nodes', 'readonly');
    const rows = await reqP(tx.objectStore('nodes').index('byParent').getAll(parentId));
    return rows;
  }

  async function readBlob(id) {
    const db = await ready();
    const tx = db.transaction(['nodes', 'contents'], 'readonly');
    const node = await reqP(tx.objectStore('nodes').get(id));
    if (!node || node.type !== 'file') throw new Error('ファイルが見つかりません');
    const row = await reqP(tx.objectStore('contents').get(id));
    const data = row ? row.data : '';
    if (data instanceof Blob) {
      if (!data.type && node.mime) return new Blob([data], { type: node.mime });
      return data;
    }
    return new Blob([data], { type: node.mime || 'application/octet-stream' });
  }

  async function readText(id) {
    const blob = await readBlob(id);
    return blob.text();
  }

  async function createFolder(parentId, name) {
    const clean = validateName(name);
    const db = await ready();
    const tx = db.transaction('nodes', 'readwrite');
    const finished = done(tx);
    const store = tx.objectStore('nodes');
    const parent = await reqP(store.get(parentId));
    if (!parent || parent.type !== 'folder') throw new Error('保存先のフォルダが見つかりません');
    const siblings = await reqP(store.index('byParent').getAll(parentId));
    if (siblings.some((n) => n.name === clean)) throw new Error('同じ名前の項目が既に存在します');
    const now = Date.now();
    const node = {
      id: newId(),
      parentId,
      name: clean,
      type: 'folder',
      system: false,
      size: 0,
      createdAt: now,
      modifiedAt: now,
    };
    store.put(node);
    parent.modifiedAt = now;
    store.put(parent);
    await finished;
    notify({ type: 'create', id: node.id, parentId });
    return node;
  }

  async function createFile(parentId, name, content = '', mime = '') {
    const clean = validateName(name);
    const data = content == null ? '' : content;
    const db = await ready();
    const tx = db.transaction(['nodes', 'contents'], 'readwrite');
    const finished = done(tx);
    const nodes = tx.objectStore('nodes');
    const contents = tx.objectStore('contents');
    const parent = await reqP(nodes.get(parentId));
    if (!parent || parent.type !== 'folder') throw new Error('保存先のフォルダが見つかりません');
    const siblings = await reqP(nodes.index('byParent').getAll(parentId));
    if (siblings.some((n) => n.name === clean)) throw new Error('同じ名前の項目が既に存在します');
    const now = Date.now();
    const mimeType = mime || (data instanceof Blob ? data.type : '') || 'application/octet-stream';
    const node = {
      id: newId(),
      parentId,
      name: clean,
      type: 'file',
      system: false,
      mime: mimeType,
      size: toSize(data),
      createdAt: now,
      modifiedAt: now,
    };
    nodes.put(node);
    contents.put({ id: node.id, data });
    parent.modifiedAt = now;
    nodes.put(parent);
    await finished;
    notify({ type: 'create', id: node.id, parentId });
    return node;
  }

  async function writeFile(id, content) {
    const data = content == null ? '' : content;
    const db = await ready();
    const tx = db.transaction(['nodes', 'contents'], 'readwrite');
    const finished = done(tx);
    const nodes = tx.objectStore('nodes');
    const contents = tx.objectStore('contents');
    const node = await reqP(nodes.get(id));
    if (!node) throw new Error('ファイルが見つかりません');
    if (node.type !== 'file') throw new Error('フォルダには書き込めません');
    if (isSystem(node)) throw new Error('システムフォルダには書き込めません');
    const now = Date.now();
    node.size = toSize(data);
    if (data instanceof Blob && data.type) node.mime = data.type;
    node.modifiedAt = now;
    nodes.put(node);
    contents.put({ id, data });
    const parent = await reqP(nodes.get(node.parentId));
    if (parent) {
      parent.modifiedAt = now;
      nodes.put(parent);
    }
    await finished;
    notify({ type: 'write', id });
    return node;
  }

  async function rename(id, name) {
    const clean = validateName(name);
    const db = await ready();
    const tx = db.transaction('nodes', 'readwrite');
    const finished = done(tx);
    const store = tx.objectStore('nodes');
    const node = await reqP(store.get(id));
    if (!node) throw new Error('項目が見つかりません');
    if (!node.parentId || isSystem(node)) throw new Error('この項目の名前は変更できません');
    if (node.name === clean) {
      await finished;
      return node;
    }
    const siblings = await reqP(store.index('byParent').getAll(node.parentId));
    if (siblings.some((n) => n.id !== id && n.name === clean))
      throw new Error('同じ名前の項目が既に存在します');
    const now = Date.now();
    node.name = clean;
    node.modifiedAt = now;
    store.put(node);
    const parent = await reqP(store.get(node.parentId));
    if (parent) {
      parent.modifiedAt = now;
      store.put(parent);
    }
    await finished;
    notify({ type: 'rename', id });
    return node;
  }

  async function move(id, newParentId) {
    if (!id || id === ROOT_ID || id === newParentId) throw new Error('移動できません');
    const db = await ready();
    const tx = db.transaction('nodes', 'readwrite');
    const finished = done(tx);
    const store = tx.objectStore('nodes');
    const node = await reqP(store.get(id));
    if (!node) throw new Error('項目が見つかりません');
    if (isSystem(node)) throw new Error('システムフォルダは移動できません');
    const newParent = await reqP(store.get(newParentId));
    if (!newParent || newParent.type !== 'folder')
      throw new Error('移動先のフォルダが見つかりません');
    if (node.parentId === newParentId) {
      await finished;
      return node;
    }
    let p = newParent;
    const seen = new Set();
    while (p && !seen.has(p.id)) {
      if (p.id === id) throw new Error('フォルダを自分の中へ移動できません');
      seen.add(p.id);
      if (!p.parentId) break;
      p = await reqP(store.get(p.parentId));
    }
    const siblings = await reqP(store.index('byParent').getAll(newParentId));
    if (siblings.some((n) => n.name === node.name))
      throw new Error('移動先に同じ名前の項目が既に存在します');
    const oldParentId = node.parentId;
    const now = Date.now();
    node.parentId = newParentId;
    node.modifiedAt = now;
    delete node.trashedFrom;
    store.put(node);
    const oldParent = await reqP(store.get(oldParentId));
    if (oldParent) {
      oldParent.modifiedAt = now;
      store.put(oldParent);
    }
    newParent.modifiedAt = now;
    store.put(newParent);
    await finished;
    notify({ type: 'move', id });
    return node;
  }

  async function trash(id) {
    if (id === ROOT_ID || id === TRASH_ID || SYSTEM_IDS.has(id))
      throw new Error('この項目は削除できません');
    const db = await ready();
    const tx = db.transaction('nodes', 'readwrite');
    const finished = done(tx);
    const store = tx.objectStore('nodes');
    const node = await reqP(store.get(id));
    if (!node) throw new Error('項目が見つかりません');
    if (isSystem(node)) throw new Error('この項目は削除できません');
    if (node.parentId === TRASH_ID) {
      await finished;
      return node;
    }
    const trashFolder = await reqP(store.get(TRASH_ID));
    if (!trashFolder) throw new Error('ゴミ箱が見つかりません');
    const siblings = await reqP(store.index('byParent').getAll(TRASH_ID));
    const names = new Set(siblings.map((n) => n.name));
    const oldParentId = node.parentId;
    node.trashedFrom = oldParentId;
    node.parentId = TRASH_ID;
    node.name = uniqueName(node.name, names, node.type === 'file');
    const now = Date.now();
    node.modifiedAt = now;
    store.put(node);
    const oldParent = await reqP(store.get(oldParentId));
    if (oldParent) {
      oldParent.modifiedAt = now;
      store.put(oldParent);
    }
    trashFolder.modifiedAt = now;
    store.put(trashFolder);
    await finished;
    notify({ type: 'trash', id });
    return node;
  }

  async function restore(id) {
    const db = await ready();
    const tx = db.transaction('nodes', 'readwrite');
    const finished = done(tx);
    const store = tx.objectStore('nodes');
    const node = await reqP(store.get(id));
    if (!node) throw new Error('項目が見つかりません');
    if (node.parentId !== TRASH_ID) throw new Error('ゴミ箱の項目ではありません');
    let target = null;
    if (node.trashedFrom) {
      const candidate = await reqP(store.get(node.trashedFrom));
      if (candidate && candidate.type === 'folder') {
        let p = candidate;
        let inTrash = false;
        const seen = new Set();
        while (p && !seen.has(p.id)) {
          if (p.id === TRASH_ID) {
            inTrash = true;
            break;
          }
          seen.add(p.id);
          if (!p.parentId) break;
          p = await reqP(store.get(p.parentId));
        }
        if (!inTrash) target = candidate;
      }
    }
    if (!target) target = await reqP(store.get(ROOT_ID));
    if (!target) throw new Error('復元先が見つかりません');
    const siblings = await reqP(store.index('byParent').getAll(target.id));
    const names = new Set(siblings.map((n) => n.name));
    node.parentId = target.id;
    node.name = uniqueName(node.name, names, node.type === 'file');
    delete node.trashedFrom;
    const now = Date.now();
    node.modifiedAt = now;
    store.put(node);
    target.modifiedAt = now;
    store.put(target);
    await finished;
    notify({ type: 'restore', id });
    return node;
  }

  async function remove(id) {
    if (id === ROOT_ID || SYSTEM_IDS.has(id)) throw new Error('この項目は削除できません');
    const db = await ready();
    const tx = db.transaction(['nodes', 'contents'], 'readwrite');
    const finished = done(tx);
    const nodes = tx.objectStore('nodes');
    const contents = tx.objectStore('contents');
    const node = await reqP(nodes.get(id));
    if (!node) {
      await finished;
      return 0;
    }
    if (isSystem(node)) throw new Error('この項目は削除できません');
    const parent = node.parentId ? await reqP(nodes.get(node.parentId)) : null;
    const queue = [id];
    const all = [];
    while (queue.length) {
      const cid = queue.shift();
      const curNode = await reqP(nodes.get(cid));
      if (!curNode) continue;
      all.push(curNode);
      if (curNode.type === 'folder') {
        const children = await reqP(nodes.index('byParent').getAll(cid));
        children.forEach((c) => queue.push(c.id));
      }
    }
    all.forEach((n) => {
      nodes.delete(n.id);
      contents.delete(n.id);
    });
    if (parent) {
      parent.modifiedAt = Date.now();
      nodes.put(parent);
    }
    await finished;
    notify({ type: 'remove', id });
    return all.length;
  }

  async function emptyTrash() {
    const rows = await list(TRASH_ID);
    for (const n of rows) await remove(n.id);
  }

  return {
    IDS,
    ROOT_ID,
    TRASH_ID,
    ready,
    subscribe,
    get,
    list,
    readBlob,
    readText,
    writeFile,
    createFolder,
    createFile,
    rename,
    move,
    trash,
    restore,
    remove,
    emptyTrash,
  };
})();
