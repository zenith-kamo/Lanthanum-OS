'use strict';
/* アプリ: finder（仮想ファイルシステムブラウザ） */
registerApp({
  id: 'finder',
  name: 'Finder',
  icon: 'finder',
  color: ['#4facfe', '#1d6df2'],
  w: 860,
  h: 560,
  desk: true,
  render(body, ctx = {}) {
    const picker = ctx.picker || null;
    const ROOT = FS.IDS.root;
    const TRASH = FS.IDS.trash;
    const PLACES = [
      {
        group: 'お気に入り',
        items: [
          [ROOT, 'ホーム', 'home'],
          [FS.IDS.desktop, 'デスクトップ', 'desktop'],
          [FS.IDS.documents, '書類', 'folder'],
          [FS.IDS.pictures, 'ピクチャ', 'image'],
          [FS.IDS.downloads, 'ダウンロード', 'download'],
        ],
      },
      { group: '場所', items: [[TRASH, 'ゴミ箱', 'trash']] },
    ];
    const PLACE_IDS = new Set(PLACES.flatMap((g) => g.items.map((it) => it[0])));
    const MIME_BY_EXT = {
      txt: 'text/plain',
      md: 'text/markdown',
      markdown: 'text/markdown',
      json: 'application/json',
      js: 'text/javascript',
      mjs: 'text/javascript',
      css: 'text/css',
      html: 'text/html',
      htm: 'text/html',
      xml: 'application/xml',
      csv: 'text/csv',
      log: 'text/plain',
      svg: 'image/svg+xml',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      bmp: 'image/bmp',
      ico: 'image/x-icon',
      pdf: 'application/pdf',
    };
    const guessMime = (name) => {
      const i = name.lastIndexOf('.');
      const ext = i > 0 ? name.slice(i + 1).toLowerCase() : '';
      return MIME_BY_EXT[ext] || 'application/octet-stream';
    };
    const isImage = (n) => n.type === 'file' && /^image\//i.test(n.mime || '');
    const isText = (n) =>
      n.type === 'file' &&
      (/^text\//i.test(n.mime || '') ||
        /^(application\/(json|xml|javascript|x-javascript))$/i.test(n.mime || '') ||
        /\.(txt|md|markdown|json|js|mjs|css|html?|xml|csv|log)$/i.test(n.name));
    const kindOf = (n) => {
      if (n.type === 'folder') return 'フォルダ';
      if (isImage(n)) return '画像';
      if (isText(n)) return 'テキスト';
      return 'ファイル';
    };
    const formatSize = (bytes) => {
      if (bytes == null) return '—';
      if (bytes < 1024) return bytes + ' B';
      const units = ['KB', 'MB', 'GB'];
      let v = bytes / 1024;
      let i = 0;
      while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
      }
      return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + units[i];
    };
    const formatDate = (ts) => {
      if (!ts) return '—';
      return new Date(ts).toLocaleString('ja-JP', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    };
    const splitExt = (name) => {
      const i = name.lastIndexOf('.');
      return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ''];
    };
    const uniqueName = (name, names, isFile) => {
      if (!names.has(name)) return name;
      const [base, ext] = isFile ? splitExt(name) : [name, ''];
      let i = 2;
      while (names.has(base + ' ' + i + ext)) i++;
      return base + ' ' + i + ext;
    };

    let cur = picker && picker.folderId ? picker.folderId : ROOT;
    let navStack = [cur];
    let navIdx = 0;
    let items = [];
    let selected = new Set();
    let lastIndex = -1;
    let view = 'grid';
    let sortKey = 'name';
    let sortDir = 'asc';
    let statusMsg = '';
    let statusErr = false;
    let statusTimer = 0;
    let refreshSeq = 0;
    let modal = null;
    const thumbUrls = new Set();
    const INTERNAL_MIME = FinderTransfer.type;
    let dragIds = null; // Finder 内でドラッグ中の項目ID
    let dropTarget = null; // 現在のドロップ先 { kind, id, el }

    body.innerHTML = '';
    const root = el('div', 'fd' + (picker ? ' fd-picker' : ''));
    if (picker) {
      root.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
      }, true);
    }
    root.tabIndex = 0;
    const side = el('aside', 'fd-side');
    PLACES.forEach((g) => {
      side.append(el('div', 'fd-side-title', g.group));
      g.items.forEach(([id, label, icon]) => {
        if (picker && id === TRASH) return;
        const p = el('div', 'fd-place', glyph(icon) + '<span>' + label + '</span>');
        p.dataset.place = id;
        side.append(p);
      });
    });
    const main = el('section', 'fd-main');
    const toolbar = el('div', 'fd-toolbar');
    toolbar.innerHTML =
      `<div class="fd-nav">` +
      `<button class="fd-btn fd-ibtn" type="button" data-act="back" title="戻る">${glyph('chevronLeft')}</button>` +
      `<button class="fd-btn fd-ibtn" type="button" data-act="forward" title="進む">${glyph('chevronRight')}</button>` +
      `</div><div class="fd-crumbs"></div><div class="fd-actions">` +
      `<button class="fd-btn" type="button" data-act="new-folder" title="新規フォルダ">${glyph('plus')}<span>フォルダ</span></button>` +
      `<button class="fd-btn" type="button" data-act="new-text" title="新規テキスト">${glyph('plus')}<span>テキスト</span></button>` +
      `<button class="fd-btn" type="button" data-act="import" title="ファイルを読み込む">${glyph('upload')}<span>読み込む</span></button>` +
      `<button class="fd-btn danger" type="button" data-act="empty-trash" title="ゴミ箱を空にする" hidden>ゴミ箱を空にする</button>` +
      `<span class="fd-vsep"></span>` +
      `<button class="fd-btn fd-ibtn" type="button" data-act="view-grid" title="アイコン表示">${glyph('grid')}</button>` +
      `<button class="fd-btn fd-ibtn" type="button" data-act="view-list" title="リスト表示">${glyph('list')}</button>` +
      `</div>`;
    const crumbs = toolbar.querySelector('.fd-crumbs');
    const content = el('div', 'fd-content');
    const statusEl = el('div', 'fd-status');
    statusEl.textContent = '読み込み中…';
    const fileInput = el('input', 'fd-file-input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.hidden = true;
    main.append(toolbar, content, statusEl);
    root.append(side, main, fileInput);
    body.append(root);

    function revokeThumbs() {
      thumbUrls.forEach((u) => URL.revokeObjectURL(u));
      thumbUrls.clear();
    }

    function updateStatus() {
      if (statusMsg) {
        statusEl.textContent = statusMsg;
        statusEl.classList.toggle('err', statusErr);
        return;
      }
      statusEl.classList.remove('err');
      if (selected.size === 1) {
        const n = items.find((x) => x.id === [...selected][0]);
        statusEl.textContent = n
          ? n.name + (n.type === 'file' ? ' — ' + formatSize(n.size) : '')
          : '1項目を選択';
      } else if (selected.size > 1) {
        statusEl.textContent = selected.size + '項目を選択';
      } else {
        statusEl.textContent = items.length + '項目';
      }
    }

    function flashStatus(msg, isError = false) {
      statusMsg = msg;
      statusErr = !!isError;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => {
        statusMsg = '';
        statusErr = false;
        updateStatus();
      }, 3500);
      updateStatus();
    }

    function updateSelectionUI() {
      content.querySelectorAll('.fd-item[data-id]').forEach((elm) => {
        elm.classList.toggle('sel', selected.has(elm.dataset.id));
      });
      updateStatus();
      if (picker && picker.onChange) {
        picker.onChange({ folderId: cur, selected: items.filter((n) => selected.has(n.id)) });
      }
    }

    function clearDropHighlight() {
      if (dropTarget && dropTarget.el) dropTarget.el.classList.remove('fd-drop');
      root.querySelectorAll('.fd-drop').forEach((e) => e.classList.remove('fd-drop'));
      dropTarget = null;
    }

    function clearInternalDrag() {
      dragIds = null;
      clearDropHighlight();
      root.querySelectorAll('.fd-dragging').forEach((e) => e.classList.remove('fd-dragging'));
    }

    /* ドラッグ中のポインタ位置から、移動先フォルダ / ゴミ箱 / 対象外を判定する */
    function resolveDropTarget(target) {
      if (!dragIds || !target || !target.closest) return null;
      const placeEl = target.closest('[data-place]');
      if (placeEl) {
        const id = placeEl.dataset.place;
        if (id === cur) return null;
        if (id === TRASH) return { kind: 'trash', id, el: placeEl };
        return { kind: 'folder', id, el: placeEl };
      }
      const crumbEl = target.closest('[data-crumb]');
      if (crumbEl) {
        const id = crumbEl.dataset.crumb;
        if (id === cur) return null;
        return { kind: 'folder', id, el: crumbEl };
      }
      const itemEl = target.closest('.fd-item');
      if (itemEl) {
        const id = itemEl.dataset.id;
        if (dragIds.has(id)) return null;
        const node = items.find((x) => x.id === id);
        if (!node || node.type !== 'folder') return null;
        return { kind: 'folder', id, el: itemEl };
      }
      return null;
    }

    function sortItems(list) {
      const dir = sortDir === 'asc' ? 1 : -1;
      return [...list].sort((a, b) => {
        const fa = a.type === 'folder' ? 0 : 1;
        const fb = b.type === 'folder' ? 0 : 1;
        if (fa !== fb) return fa - fb;
        let v;
        if (sortKey === 'modifiedAt') v = (a.modifiedAt || 0) - (b.modifiedAt || 0);
        else if (sortKey === 'size') v = (a.size || 0) - (b.size || 0);
        else v = a.name.localeCompare(b.name, 'ja', { numeric: true, sensitivity: 'base' });
        if (v === 0 && sortKey !== 'name') {
          v = a.name.localeCompare(b.name, 'ja', { numeric: true, sensitivity: 'base' });
        }
        return v * dir;
      });
    }

    async function getPath(id) {
      const path = [];
      const seen = new Set();
      let n = await FS.get(id);
      while (n && !seen.has(n.id)) {
        seen.add(n.id);
        path.unshift(n);
        if (!n.parentId) break;
        n = await FS.get(n.parentId);
      }
      return path;
    }

    async function loadThumb(id, img) {
      try {
        const blob = await FS.readBlob(id);
        if (!img.isConnected) return;
        const url = URL.createObjectURL(blob);
        thumbUrls.add(url);
        img.src = url;
      } catch (err) {}
    }

    function makeIcon(n) {
      const w = el('div', 'fd-thumb');
      if (n.type === 'folder') {
        w.classList.add('folder');
        w.innerHTML = glyph('folder');
      } else if (isImage(n)) {
        const img = el('img', 'fd-img');
        img.alt = '';
        img.draggable = false;
        w.append(img);
        loadThumb(n.id, img);
      } else if (isText(n)) {
        w.classList.add('text');
        w.innerHTML = glyph('text');
      } else {
        w.classList.add('file');
        w.innerHTML = glyph('file');
      }
      return w;
    }

    function makeItem(n, idx, listMode) {
      const it = el(
        'div',
        'fd-item' + (listMode ? ' fd-row' : '') + (selected.has(n.id) ? ' sel' : ''),
      );
      it.dataset.id = n.id;
      it.draggable = !picker && cur !== TRASH && !n.system;
      const icon = makeIcon(n);
      const nm = el('div', 'fd-name');
      nm.textContent = n.name;
      if (listMode) {
        const nc = el('div', 'fd-cell fd-cell-name');
        nc.append(icon, nm);
        const mod = el('div', 'fd-meta');
        mod.textContent = formatDate(n.modifiedAt);
        const sz = el('div', 'fd-meta');
        sz.textContent = n.type === 'folder' ? '—' : formatSize(n.size);
        const kd = el('div', 'fd-meta fd-kind');
        kd.textContent = kindOf(n);
        it.append(nc, mod, sz, kd);
      } else {
        it.append(icon, nm);
      }
      let touchTap = 0;
      let touchPointer = false;
      it.addEventListener('pointerdown', (e) => {
        touchPointer = e.pointerType === 'touch' || e.pointerType === 'pen';
      });
      it.onclick = (e) => {
        e.stopPropagation();
        root.focus({ preventScroll: true });
        if (picker && !picker.multiple) {
          selected = new Set([n.id]);
          lastIndex = idx;
        } else if (e.ctrlKey || e.metaKey) {
          if (selected.has(n.id)) selected.delete(n.id);
          else selected.add(n.id);
          lastIndex = idx;
        } else if (e.shiftKey && lastIndex >= 0) {
          selected.clear();
          const a = Math.min(lastIndex, idx);
          const b = Math.max(lastIndex, idx);
          for (let i = a; i <= b; i++) selected.add(items[i].id);
        } else {
          selected = new Set([n.id]);
          lastIndex = idx;
        }
        updateSelectionUI();
        if (touchPointer) {
          const now = performance.now();
          if (touchTap && now - touchTap < 450) {
            touchTap = 0;
            touchPointer = false;
            openNode(n);
          } else touchTap = now;
        }
      };
      it.ondblclick = (e) => {
        e.stopPropagation();
        if (touchPointer) return;
        selected = new Set([n.id]);
        updateSelectionUI();
        openNode(n);
      };
      it.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (picker) return;
        if (!selected.has(n.id)) {
          selected = new Set([n.id]);
          lastIndex = idx;
          updateSelectionUI();
        }
        showItemMenu(e, n);
      };
      return it;
    }

    function renderContent() {
      if (dragIds) clearInternalDrag();
      revokeThumbs();
      content.innerHTML = '';
      content.classList.remove('drop');
      if (!items.length) {
        const empty = el(
          'div',
          'fd-empty',
          glyph(cur === TRASH ? 'trash' : 'folder') +
            '<span>' +
            (cur === TRASH ? 'ゴミ箱は空です' : 'このフォルダは空です') +
            '</span>',
        );
        content.append(empty);
        return;
      }
      if (view === 'grid') {
        const grid = el('div', 'fd-grid');
        items.forEach((n, idx) => grid.append(makeItem(n, idx, false)));
        content.append(grid);
      } else {
        const wrap = el('div', 'fd-list');
        const head = el('div', 'fd-head');
        const cols = [
          ['name', '名前', true],
          ['modifiedAt', '変更日時', true],
          ['size', 'サイズ', true],
          ['kind', '種類', false],
        ];
        cols.forEach(([k, label, sortable]) => {
          let b;
          if (sortable) {
            b = document.createElement('button');
            b.type = 'button';
            b.className = 'fd-sort' + (sortKey === k ? ' on' : '');
            b.dataset.sort = k;
          } else {
            b = el('span', 'fd-sort fd-static');
          }
          b.textContent = label + (sortKey === k ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');
          head.append(b);
        });
        wrap.append(head);
        items.forEach((n, idx) => wrap.append(makeItem(n, idx, true)));
        content.append(wrap);
      }
    }

    function closeModal() {
      if (!modal) return;
      const m = modal;
      modal = null;
      if (m.url) URL.revokeObjectURL(m.url);
      if (m.el) m.el.remove();
      root.focus({ preventScroll: true });
    }

    async function refresh() {
      const seq = ++refreshSeq;
      let folder = null;
      let list = [];
      let path = [];
      try {
        folder = await FS.get(cur);
        if (!folder || folder.type !== 'folder') {
          if (seq !== refreshSeq) return;
          cur = ROOT;
          navStack = [ROOT];
          navIdx = 0;
          folder = await FS.get(cur);
        }
        list = await FS.list(cur);
        path = await getPath(cur);
      } catch (err) {
        if (seq === refreshSeq)
          flashStatus('読み込みに失敗しました: ' + (err.message || err), true);
        return;
      }
      if (seq !== refreshSeq || !root.isConnected) return;
      if (picker) {
        list = list.filter((n) => n.id !== TRASH &&
          (n.type === 'folder' || !picker.accept || picker.accept(n)));
      }
      items = sortItems(list);
      const ids = new Set(items.map((n) => n.id));
      selected = new Set([...selected].filter((id) => ids.has(id)));
      if (!selected.size) lastIndex = -1;
      const pathIds = path.map((n) => n.id);
      let activePlace = null;
      for (let i = pathIds.length - 1; i >= 0; i--) {
        if (PLACE_IDS.has(pathIds[i])) {
          activePlace = pathIds[i];
          break;
        }
      }
      side.querySelectorAll('.fd-place').forEach((p) => {
        p.classList.toggle('on', p.dataset.place === activePlace);
      });
      crumbs.innerHTML = '';
      path.forEach((n, i) => {
        if (i > 0) crumbs.append(el('span', 'fd-sep', '›'));
        const c = document.createElement('button');
        c.type = 'button';
        c.className = 'fd-crumb' + (i === path.length - 1 ? ' last' : '');
        c.dataset.crumb = n.id;
        c.textContent = n.name;
        c.title = n.name;
        crumbs.append(c);
      });
      const inTrash = cur === TRASH;
      toolbar.querySelector('[data-act="back"]').disabled = navIdx <= 0;
      toolbar.querySelector('[data-act="forward"]').disabled = navIdx >= navStack.length - 1;
      toolbar
        .querySelectorAll('[data-act="new-folder"], [data-act="new-text"], [data-act="import"]')
        .forEach((b) => {
          b.hidden = inTrash;
        });
      toolbar.querySelector('[data-act="empty-trash"]').hidden = !inTrash;
      toolbar.querySelector('[data-act="view-grid"]').classList.toggle('on', view === 'grid');
      toolbar.querySelector('[data-act="view-list"]').classList.toggle('on', view === 'list');
      renderContent();
      updateSelectionUI();
    }

    async function navigate(id) {
      if (id === cur) return;
      const n = await FS.get(id);
      if (!n || n.type !== 'folder') return;
      cur = id;
      navStack = navStack.slice(0, navIdx + 1);
      navStack.push(id);
      navIdx = navStack.length - 1;
      selected.clear();
      lastIndex = -1;
      statusMsg = '';
      statusErr = false;
      await refresh();
    }

    async function goHistory(delta) {
      const next = navIdx + delta;
      if (next < 0 || next >= navStack.length) return;
      navIdx = next;
      cur = navStack[navIdx];
      selected.clear();
      lastIndex = -1;
      statusMsg = '';
      statusErr = false;
      await refresh();
    }

    async function newFolder() {
      if (cur === TRASH) return;
      try {
        const names = new Set((await FS.list(cur)).map((n) => n.name));
        const name = uniqueName('新規フォルダ', names, false);
        const node = await FS.createFolder(cur, name);
        selected = new Set([node.id]);
        lastIndex = -1;
        await refresh();
        flashStatus('「' + node.name + '」を作成しました');
      } catch (err) {
        flashStatus('作成に失敗しました: ' + (err.message || err), true);
      }
    }

    async function newText() {
      if (cur === TRASH) return;
      try {
        const names = new Set((await FS.list(cur)).map((n) => n.name));
        const name = uniqueName('新規テキスト.txt', names, true);
        const node = await FS.createFile(cur, name, '', 'text/plain');
        selected = new Set([node.id]);
        lastIndex = -1;
        await refresh();
        flashStatus('「' + node.name + '」を作成しました');
        await openFile(node);
      } catch (err) {
        flashStatus('作成に失敗しました: ' + (err.message || err), true);
      }
    }

    async function importFiles(fileList) {
      const files = [...fileList].filter(Boolean);
      if (!files.length) return;
      if (cur === TRASH) {
        flashStatus('ゴミ箱には読み込めません', true);
        return;
      }
      try {
        const names = new Set((await FS.list(cur)).map((n) => n.name));
        const created = [];
        for (const f of files) {
          const base = (f.name || 'ファイル').replace(/[\\/]/g, '_');
          const name = uniqueName(base, names, true);
          names.add(name);
          const node = await FS.createFile(cur, name, f, f.type || guessMime(name));
          created.push(node);
        }
        selected = new Set(created.map((n) => n.id));
        lastIndex = -1;
        await refresh();
        flashStatus(created.length + '件を読み込みました');
      } catch (err) {
        flashStatus('読み込みに失敗しました: ' + (err.message || err), true);
      }
    }

    async function trashNodes(nodes) {
      if (!nodes.length) return;
      let done = 0;
      let firstErr = null;
      for (const n of nodes) {
        try {
          await FS.trash(n.id);
          done++;
        } catch (err) {
          if (!firstErr) firstErr = err;
        }
      }
      if (!done) {
        flashStatus(
          '移動に失敗しました: ' +
            (firstErr ? firstErr.message || firstErr : '削除できない項目です'),
          true,
        );
        return;
      }
      selected.clear();
      lastIndex = -1;
      await refresh();
      if (firstErr) {
        flashStatus(
          done + '項目をゴミ箱へ移動しました（' + (nodes.length - done) + '件失敗）',
          true,
        );
      } else if (nodes.length === 1) {
        flashStatus('「' + nodes[0].name + '」をゴミ箱へ移動しました');
      } else {
        flashStatus(done + '項目をゴミ箱へ移動しました');
      }
    }

    async function trashSelected() {
      if (!selected.size) return;
      if (cur === TRASH) {
        flashStatus('ゴミ箱内の項目は右クリックから完全に削除できます', true);
        return;
      }
      const targets = items.filter((n) => selected.has(n.id));
      const removable = targets.filter((n) => !n.system);
      if (!removable.length) {
        flashStatus('システムフォルダは削除できません', true);
        return;
      }
      await trashNodes(removable);
    }

    /* 指定した項目をフォルダ / ゴミ箱へ移動する（ドラッグ＆ドロップと「移動…」で共用） */
    async function moveNodesTo(ids, target) {
      const nodes = ids.map((id) => items.find((n) => n.id === id)).filter((n) => n && !n.system);
      if (!nodes.length) {
        flashStatus('移動できる項目がありません', true);
        return;
      }
      if (target.kind === 'trash') {
        await trashNodes(nodes);
        return;
      }
      let dest = null;
      try {
        dest = await FS.get(target.id);
      } catch (err) {}
      if (!dest || dest.type !== 'folder') {
        flashStatus('移動先のフォルダが見つかりません', true);
        return;
      }
      let moved = 0;
      let skipped = 0;
      let firstErr = null;
      for (const n of nodes) {
        if (n.parentId === dest.id) {
          skipped++;
          continue;
        }
        try {
          await FS.move(n.id, dest.id);
          moved++;
        } catch (err) {
          if (!firstErr) firstErr = err;
        }
      }
      if (!moved) {
        if (firstErr) flashStatus('移動できませんでした: ' + (firstErr.message || firstErr), true);
        else flashStatus('すでに「' + dest.name + '」にあります');
        return;
      }
      selected.clear();
      lastIndex = -1;
      await refresh();
      const failed = nodes.length - moved - skipped;
      if (firstErr) {
        flashStatus(
          moved +
            '項目を「' +
            dest.name +
            '」へ移動しました（' +
            failed +
            '件失敗: ' +
            (firstErr.message || firstErr) +
            '）',
          true,
        );
      } else if (moved === 1 && nodes.length === 1) {
        flashStatus('「' + nodes[0].name + '」を「' + dest.name + '」へ移動しました');
      } else {
        flashStatus(moved + '項目を「' + dest.name + '」へ移動しました');
      }
    }

    /* 移動先ダイアログ用: ゴミ箱と移動対象のサブツリーを除いた全フォルダを幅優先で集める */
    async function collectMoveDestinations(exclude) {
      const out = [];
      const queue = [{ id: ROOT, depth: 0 }];
      const seen = new Set();
      while (queue.length) {
        const { id, depth } = queue.shift();
        if (seen.has(id) || exclude.has(id) || id === TRASH) continue;
        seen.add(id);
        const node = await FS.get(id);
        if (!node || node.type !== 'folder') continue;
        out.push({ id, name: node.name, depth });
        const children = await FS.list(id);
        children
          .filter((n) => n.type === 'folder')
          .sort((a, b) =>
            a.name.localeCompare(b.name, 'ja', { numeric: true, sensitivity: 'base' }),
          )
          .forEach((n) => queue.push({ id: n.id, depth: depth + 1 }));
      }
      return out;
    }

    async function openMoveDialog() {
      if (cur === TRASH) return;
      const ids = [...selected].filter((id) => {
        const n = items.find((x) => x.id === id);
        return n && !n.system;
      });
      if (!ids.length) {
        flashStatus('移動できる項目がありません', true);
        return;
      }
      /* 移動するフォルダ自身とその配下は移動先から除外する */
      const exclude = new Set();
      for (const id of ids) {
        const n = items.find((x) => x.id === id);
        if (!n || n.type !== 'folder') continue;
        const queue = [id];
        while (queue.length) {
          const cid = queue.shift();
          if (exclude.has(cid)) continue;
          exclude.add(cid);
          try {
            const kids = await FS.list(cid);
            kids.forEach((k) => {
              if (k.type === 'folder') queue.push(k.id);
            });
          } catch (err) {}
        }
      }
      let dests = [];
      try {
        dests = await collectMoveDestinations(exclude);
      } catch (err) {
        flashStatus('移動先を読み込めませんでした: ' + (err.message || err), true);
        return;
      }
      if (!root.isConnected) return;
      if (modal) closeModal();
      const overlay = el('div', 'fd-modal');
      const dialog = el('div', 'fd-dialog fd-move-dialog');
      const head = el('div', 'fd-dialog-head');
      const title = el('div', 'fd-dialog-title');
      const targets = ids.map((id) => items.find((x) => x.id === id)).filter(Boolean);
      title.textContent =
        targets.length === 1
          ? '「' + targets[0].name + '」の移動先'
          : targets.length + '項目の移動先';
      title.title = title.textContent;
      const closeBtn = el('button', 'fd-btn', '閉じる');
      closeBtn.type = 'button';
      head.append(title, closeBtn);
      const mbody = el('div', 'fd-dialog-body fd-move-body');
      dests.forEach((d) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fd-dest';
        btn.style.paddingLeft = 10 + d.depth * 18 + 'px';
        btn.dataset.dest = d.id;
        const current = d.id === cur;
        btn.disabled = current;
        btn.innerHTML = glyph(d.id === ROOT ? 'home' : 'folder');
        const name = el('span', '', '');
        name.textContent = d.name;
        btn.append(name);
        if (current) btn.append(el('span', 'fd-dest-hint', '現在の場所'));
        btn.onclick = () => {
          closeModal();
          moveNodesTo(ids, { kind: 'folder', id: d.id });
        };
        mbody.append(btn);
      });
      dialog.append(head, mbody);
      overlay.append(dialog);
      const m = { el: overlay, url: null, close: closeModal, save: null };
      modal = m;
      root.append(overlay);
      overlay.onclick = (e) => {
        if (e.target === overlay) closeModal();
      };
      closeBtn.onclick = closeModal;
      const first = mbody.querySelector('.fd-dest:not(:disabled)');
      if (first) first.focus({ preventScroll: true });
    }

    async function restoreSelected() {
      const targets = items.filter((n) => selected.has(n.id));
      if (!targets.length) return;
      try {
        for (const n of targets) await FS.restore(n.id);
        selected.clear();
        lastIndex = -1;
        await refresh();
        flashStatus(
          targets.length === 1
            ? '「' + targets[0].name + '」を元に戻しました'
            : targets.length + '項目を元に戻しました',
        );
      } catch (err) {
        flashStatus('復元に失敗しました: ' + (err.message || err), true);
      }
    }

    async function deletePermanentlySelected() {
      const targets = items.filter((n) => selected.has(n.id));
      if (!targets.length) return;
      const msg =
        targets.length === 1
          ? '「' + targets[0].name + '」を完全に削除しますか？'
          : targets.length + '項目を完全に削除しますか？';
      if (!confirm(msg + '\nこの操作は取り消せません。')) return;
      try {
        for (const n of targets) await FS.remove(n.id);
        selected.clear();
        lastIndex = -1;
        await refresh();
        flashStatus('完全に削除しました');
      } catch (err) {
        flashStatus('削除に失敗しました: ' + (err.message || err), true);
      }
    }

    async function emptyTrash() {
      if (!confirm('ゴミ箱を空にしますか？\nこの操作は取り消せません。')) return;
      try {
        await FS.emptyTrash();
        selected.clear();
        lastIndex = -1;
        await refresh();
        flashStatus('ゴミ箱を空にしました');
      } catch (err) {
        flashStatus('ゴミ箱を空にできませんでした: ' + (err.message || err), true);
      }
    }

    function beginRename(id) {
      const node = items.find((n) => n.id === id);
      if (!node) return;
      if (node.system) {
        flashStatus('システムフォルダの名前は変更できません', true);
        return;
      }
      const itemEl = [...content.querySelectorAll('.fd-item')].find((e) => e.dataset.id === id);
      const nameEl = itemEl && itemEl.querySelector('.fd-name');
      if (!nameEl) return;
      const input = el('input', 'fd-rename');
      input.type = 'text';
      input.value = node.name;
      const dot = node.type === 'file' ? node.name.lastIndexOf('.') : -1;
      nameEl.textContent = '';
      nameEl.append(input);
      input.focus({ preventScroll: true });
      input.setSelectionRange(0, dot > 0 ? dot : node.name.length);
      let finished = false;
      const commit = async () => {
        if (finished) return;
        const val = input.value.trim();
        if (val === node.name) {
          finished = true;
          nameEl.textContent = node.name;
          return;
        }
        finished = true;
        try {
          await FS.rename(id, val);
          flashStatus('名前を変更しました');
        } catch (err) {
          nameEl.textContent = node.name;
          flashStatus('名前を変更できませんでした: ' + (err.message || err), true);
        }
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          input.blur();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finished = true;
          nameEl.textContent = node.name;
          input.blur();
        }
      });
      input.addEventListener('blur', () => {
        if (!finished) commit();
      });
      input.addEventListener('click', (e) => e.stopPropagation());
      input.addEventListener('dblclick', (e) => e.stopPropagation());
    }

    async function downloadNode(n) {
      try {
        const blob = await FS.readBlob(n.id);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = n.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        flashStatus('「' + n.name + '」を書き出しました');
      } catch (err) {
        flashStatus('書き出しに失敗しました: ' + (err.message || err), true);
      }
    }

    async function openFile(n) {
      if (!n || n.type !== 'file') return;
      if (modal) closeModal();
      try {
        const overlay = el('div', 'fd-modal');
        const dialog = el('div', 'fd-dialog');
        const head = el('div', 'fd-dialog-head');
        const title = el('div', 'fd-dialog-title');
        title.textContent = n.name;
        title.title = n.name;
        const dl = el('button', 'fd-btn', '書き出す');
        dl.type = 'button';
        dl.title = 'このファイルをダウンロード';
        const closeBtn = el('button', 'fd-btn', '閉じる');
        closeBtn.type = 'button';
        head.append(title, dl, closeBtn);
        const mbody = el('div', 'fd-dialog-body');
        dialog.append(head, mbody);
        overlay.append(dialog);
        const m = { el: overlay, url: null, close: closeModal, save: null };
        modal = m;
        root.append(overlay);
        overlay.onclick = (e) => {
          if (e.target === overlay) (modal && modal.close ? modal.close : closeModal)();
        };
        closeBtn.onclick = () => closeModal();
        dl.onclick = () => downloadNode(n);
        if (isImage(n) || isText(n)) {
          const blob = await FS.readBlob(n.id);
          if (modal !== m) return;
          if (isImage(n)) {
            const url = URL.createObjectURL(blob);
            m.url = url;
            const img = el('img', 'fd-preview-img');
            img.src = url;
            img.alt = n.name;
            mbody.append(img);
          } else {
            const ta = el('textarea', 'fd-editor');
            ta.spellcheck = false;
            ta.value = await blob.text();
            if (modal !== m) return;
            mbody.append(ta);
            let dirty = false;
            let saveTimer = 0;
            const saveNow = async () => {
              clearTimeout(saveTimer);
              if (!dirty) return true;
              const value = ta.value;
              dirty = false;
              try {
                await FS.writeFile(n.id, value);
                if (ta.value !== value) {
                  dirty = true;
                  saveTimer = setTimeout(saveNow, 500);
                }
                return true;
              } catch (err) {
                dirty = true;
                flashStatus('保存に失敗しました: ' + (err.message || err), true);
                return false;
              }
            };
            const requestClose = async () => {
              clearTimeout(saveTimer);
              if (dirty && !(await saveNow())) return;
              if (modal === m) {
                closeModal();
                await refresh();
              }
            };
            m.close = requestClose;
            m.save = saveNow;
            closeBtn.onclick = requestClose;
            ta.addEventListener('input', () => {
              dirty = true;
              clearTimeout(saveTimer);
              saveTimer = setTimeout(saveNow, 500);
            });
            ta.addEventListener('keydown', (e) => {
              e.stopPropagation();
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                saveNow().then((ok) => ok && flashStatus('保存しました'));
              } else if (e.key === 'Escape') {
                e.preventDefault();
                requestClose();
              }
            });
            ta.focus();
          }
        } else {
          const wrap = el('div', 'fd-nopreview');
          wrap.append(el('div', 'fd-noicon', glyph('file')));
          const nm = el('div', 'fd-noname');
          nm.textContent = n.name;
          const hint = el('div', 'hint');
          hint.textContent =
            'この種類のファイルはプレビューできません（' + (n.mime || '不明な形式') + '）';
          wrap.append(nm, hint);
          mbody.append(wrap);
        }
      } catch (err) {
        if (modal) closeModal();
        flashStatus('ファイルを開けませんでした: ' + (err.message || err), true);
      }
    }

    function openNode(n) {
      if (!n) return;
      if (n.type === 'folder') navigate(n.id);
      else if (picker) {
        if (picker.onOpen) picker.onOpen(n);
      }
      else openFile(n);
    }

    function showItemMenu(e, n) {
      const inTrash = cur === TRASH;
      const entries = [];
      const selectedText = items.filter((item) => selected.has(item.id) && isText(item));
      if (inTrash) {
        entries.push(['元に戻す', () => restoreSelected()]);
        entries.push(['書き出す', () => downloadNode(n)]);
        entries.push('-');
        entries.push(['完全に削除…', () => deletePermanentlySelected()]);
      } else {
        entries.push(['開く', () => openNode(n)]);
        if (isText(n)) {
          const ids = selectedText.length > 1 ? selectedText.map((item) => item.id) : [n.id];
          entries.push([ids.length > 1 ? '選択したファイルをメモで開く' : 'メモで開く',
            () => openApp('notes', { fileIds: ids })]);
        }
        if (n.type === 'file') entries.push(['書き出す', () => downloadNode(n)]);
        if (!n.system) {
          entries.push('-');
          entries.push(['名前を変更', () => beginRename(n.id)]);
          entries.push(['移動…', () => openMoveDialog()]);
          entries.push(['ゴミ箱へ移動', () => trashSelected()]);
        }
      }
      menu(e.clientX, e.clientY, entries);
    }

    function showBackgroundMenu(e) {
      const entries = [];
      if (cur === TRASH) {
        entries.push(['ゴミ箱を空にする…', () => emptyTrash()]);
      } else {
        entries.push(['新規フォルダ', () => newFolder()]);
        entries.push(['新規テキスト', () => newText()]);
        entries.push(['読み込む…', () => fileInput.click()]);
      }
      entries.push('-');
      entries.push([
        view === 'grid' ? 'リスト表示に切り替え' : 'アイコン表示に切り替え',
        () => {
          view = view === 'grid' ? 'list' : 'grid';
          refresh();
        },
      ]);
      menu(e.clientX, e.clientY, entries);
    }

    function handleAction(act) {
      switch (act) {
        case 'back':
          goHistory(-1);
          break;
        case 'forward':
          goHistory(1);
          break;
        case 'new-folder':
          newFolder();
          break;
        case 'new-text':
          newText();
          break;
        case 'import':
          if (cur !== TRASH) fileInput.click();
          break;
        case 'empty-trash':
          emptyTrash();
          break;
        case 'view-grid':
          view = 'grid';
          refresh();
          break;
        case 'view-list':
          view = 'list';
          refresh();
          break;
      }
    }

    root.addEventListener('click', (e) => {
      const place = e.target.closest('[data-place]');
      if (place) {
        navigate(place.dataset.place);
        return;
      }
      const crumb = e.target.closest('[data-crumb]');
      if (crumb) {
        navigate(crumb.dataset.crumb);
        return;
      }
      const sorter = e.target.closest('[data-sort]');
      if (sorter) {
        const k = sorter.dataset.sort;
        if (sortKey === k) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else {
          sortKey = k;
          sortDir = 'asc';
        }
        refresh();
        return;
      }
      const btn = e.target.closest('[data-act]');
      if (btn && !btn.disabled) handleAction(btn.dataset.act);
    });

    root.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('input, textarea')) root.focus({ preventScroll: true });
    });

    root.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea')) return;
      if (picker && ['F2', 'Delete', 'Backspace'].includes(e.key)) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' && e.target.closest('button')) return;
      if (e.key === 'F2') {
        e.preventDefault();
        if (selected.size === 1) beginRename([...selected][0]);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (cur !== TRASH) trashSelected();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (picker && selected.size > 1) {
          const files = items.filter((n) => selected.has(n.id) && n.type === 'file');
          if (files.length && picker.onOpenMultiple) picker.onOpenMultiple(files);
          return;
        }
        if (!picker && selected.size > 1 && cur !== TRASH) {
          const files = items.filter((n) => selected.has(n.id) && isText(n));
          if (files.length) openApp('notes', { fileIds: files.map((n) => n.id) });
          return;
        }
        if (selected.size === 1) {
          const n = items.find((x) => x.id === [...selected][0]);
          if (n) openNode(n);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (picker && !picker.multiple) return;
        selected = new Set(items.map((n) => n.id));
        lastIndex = 0;
        updateSelectionUI();
        return;
      }
      if (e.key === 'Escape') {
        if (modal) (modal.close || closeModal)();
        else if (selected.size) {
          selected.clear();
          lastIndex = -1;
          updateSelectionUI();
        }
        return;
      }
    });

    content.addEventListener('click', (e) => {
      if (e.target.closest('.fd-item, .fd-sort, .fd-head')) return;
      if (selected.size) {
        selected.clear();
        lastIndex = -1;
        updateSelectionUI();
      }
      root.focus({ preventScroll: true });
    });

    content.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.fd-item, .fd-sort, .fd-head')) return;
      e.preventDefault();
      selected.clear();
      lastIndex = -1;
      updateSelectionUI();
      showBackgroundMenu(e);
    });

    /* 内部ドラッグ＆ドロップ: フォルダ項目 / サイドバー / パンくずへ移動 */
    root.addEventListener('dragstart', (e) => {
      if (picker) { e.preventDefault(); return; }
      if (!e.target.closest) return;
      if (e.target.closest('input, textarea')) {
        e.preventDefault();
        return;
      }
      const itemEl = e.target.closest('.fd-item');
      if (!itemEl || !e.dataTransfer) return;
      const n = items.find((x) => x.id === itemEl.dataset.id);
      if (!n || n.system || cur === TRASH) {
        e.preventDefault();
        return;
      }
      if (!selected.has(n.id)) {
        selected = new Set([n.id]);
        lastIndex = items.findIndex((x) => x.id === n.id);
        updateSelectionUI();
      }
      const ids = [...selected].filter((id) => {
        const x = items.find((y) => y.id === id);
        return x && !x.system;
      });
      if (!ids.length) {
        e.preventDefault();
        return;
      }
      clearInternalDrag();
      dragIds = new Set(ids);
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData(INTERNAL_MIME, JSON.stringify(ids));
      content.querySelectorAll('.fd-item').forEach((elm) => {
        if (dragIds.has(elm.dataset.id)) elm.classList.add('fd-dragging');
      });
    });

    root.addEventListener('dragover', (e) => {
      if (!dragIds) return;
      const target = resolveDropTarget(e.target);
      if (!target) {
        clearDropHighlight();
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (!dropTarget || dropTarget.el !== target.el) {
        clearDropHighlight();
        dropTarget = target;
        target.el.classList.add('fd-drop');
      } else {
        dropTarget = target;
      }
    });

    root.addEventListener('dragleave', (e) => {
      if (!dragIds) return;
      if (!e.relatedTarget || !root.contains(e.relatedTarget)) clearDropHighlight();
    });

    root.addEventListener('drop', (e) => {
      if (!dragIds) return;
      const target = resolveDropTarget(e.target);
      const ids = [...dragIds];
      clearInternalDrag();
      if (!target) return;
      e.preventDefault();
      moveNodesTo(ids, target);
    });

    root.addEventListener('dragend', () => {
      if (dragIds) clearInternalDrag();
    });

    content.addEventListener('dragover', (e) => {
      if (picker) return;
      if (dragIds) return;
      if (cur === TRASH) return;
      if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        content.classList.add('drop');
      }
    });
    content.addEventListener('dragleave', (e) => {
      if (dragIds) return;
      if (!content.contains(e.relatedTarget)) content.classList.remove('drop');
    });
    content.addEventListener('drop', (e) => {
      if (picker) { e.preventDefault(); return; }
      if (dragIds) return;
      if (cur === TRASH) return;
      e.preventDefault();
      content.classList.remove('drop');
      if (e.dataTransfer && e.dataTransfer.files.length) importFiles(e.dataTransfer.files);
    });

    fileInput.addEventListener('change', async () => {
      const files = [...fileInput.files];
      fileInput.value = '';
      await importFiles(files);
    });

    const unsubscribe = FS.subscribe(() => {
      if (!body.isConnected) {
        unsubscribe();
        return;
      }
      if (modal) return;
      refresh();
    });

    (async () => {
      try {
        await FS.ready();
        if (picker) {
          const initial = await FS.get(cur);
          if (!initial || initial.type !== 'folder' || cur === TRASH) {
            cur = ROOT;
            navStack = [ROOT];
          }
        }
        await refresh();
        if (!picker && root.isConnected) root.focus({ preventScroll: true });
      } catch (err) {
        statusMsg = 'ファイルシステムを初期化できませんでした: ' + (err.message || err);
        statusErr = true;
        updateStatus();
      }
    })();

    /* ウィンドウを閉じたときの後始末（未保存の編集を書き出し、監視を解除する） */
    return () => {
      clearTimeout(statusTimer);
      unsubscribe();
      clearInternalDrag();
      if (modal && typeof modal.save === 'function') {
        try {
          modal.save();
        } catch (err) {}
      }
      closeModal();
      revokeThumbs();
    };
  },
});
