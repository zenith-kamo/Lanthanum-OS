'use strict';
/* メモ */
registerApp({
  id: 'notes',
  name: 'メモ',
  icon: 'notes',
  color: ['#ffd84a', '#ff9f0a'],
  w: 720,
  h: 500,
  desk: true,
  render(body, ctx) {
    const FS = AppManager.gatedFS('notes'); // ファイル操作はすべて権限を確認する
    const root = el('div', 'notes-app');
    const tabs = el('div', 'notes-tabs');
    tabs.setAttribute('role', 'tablist');
    const editor = el('textarea', 'notes-editor');
    editor.setAttribute('aria-label', 'メモ本文');
    editor.spellcheck = false;
    const status = el('div', 'notes-status');
    root.append(tabs, editor, status);
    body.append(root);
    const docs = [];
    let current = null;
    let sheet = null;
    let disposed = false;

    function button(label, fn, cls = 'notes-btn') {
      const b = el('button', cls);
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      return b;
    }
    function refresh() {
      tabs.replaceChildren();
      docs.forEach((doc) => {
        const tab = el('div', 'notes-tab' + (doc === current ? ' selected' : ''));
        const pick = button(doc.name + (doc.dirty ? ' •' : ''), () => activate(doc), 'notes-tab-select');
        pick.setAttribute('role', 'tab');
        pick.setAttribute('aria-selected', String(doc === current));
        pick.title = doc.name;
        const close = button('×', () => closeDoc(doc), 'notes-tab-close');
        close.setAttribute('aria-label', doc.name + ' を閉じる');
        tab.append(pick, close);
        tabs.append(tab);
      });
      editor.disabled = !current;
      status.textContent = current
        ? (current.dirty ? '未保存' : current.id ? '保存済み' : '新規') + '  ·  ' + current.text.length + ' 文字'
        : 'ファイルメニューから開くか、新規タブを作成してください';
    }
    function activate(doc) {
      if (current) {
        current.start = editor.selectionStart;
        current.end = editor.selectionEnd;
        current.scroll = editor.scrollTop;
      }
      current = doc;
      editor.value = doc ? doc.text : '';
      if (doc) {
        editor.setSelectionRange(doc.start || 0, doc.end || 0);
        editor.scrollTop = doc.scroll || 0;
      }
      refresh();
      if (doc) editor.focus();
    }
    function newDoc(name = '無題.txt', text = '', id = null, dirty = false) {
      const doc = { name, text, id, dirty };
      docs.push(doc);
      activate(doc);
      return doc;
    }
    editor.oninput = () => {
      if (!current) return;
      current.text = editor.value;
      current.dirty = true;
      refresh();
    };

    // シートはウインドウ内に表示し、操作結果を呼び出し元へ返す。
    function showSheet(title, build) {
      if (sheet || disposed) return Promise.resolve(null);
      return new Promise((resolve) => {
        const overlay = el('div', 'notes-overlay');
        const panel = el('section', 'notes-sheet');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', title);
        const heading = el('h2', 'notes-sheet-title');
        heading.textContent = title;
        const content = el('div', 'notes-sheet-content');
        const actions = el('div', 'notes-sheet-actions');
        panel.append(heading, content, actions);
        overlay.append(panel);
        const finish = (value = null) => {
          if (sheet !== overlay) return;
          sheet = null;
          overlay.remove();
          editor.focus();
          resolve(value);
        };
        overlay.cancelSheet = () => finish();
        overlay.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            finish();
          }
        });
        sheet = overlay;
        root.append(overlay);
        build(content, actions, finish);
        const first = panel.querySelector('input, button');
        if (first) first.focus();
      });
    }
    let pickerLifetime = new AbortController();
    const isTextFile = (n) => /^text\//i.test(n.mime || n.type || '') ||
      /\.(txt|md|markdown|json|csv|log|xml|html?|css|js)$/i.test(n.name);
    async function chooseFile(mode, doc) {
      try { await AppManager.check('notes', 'filesystem.external.' + (mode === 'open' ? 'read' : 'write')); }
      catch (err) { status.textContent = err.message; return null; }
      if (disposed) return null;
      const result = await FilePicker.open({ host: root, mode,
        name: doc ? doc.name : '', accept: isTextFile, multiple: mode === 'open',
        signal: pickerLifetime.signal });
      editor.focus();
      if (!result) return null;
      if (mode === 'open') return result.files;
      try {
        return await FS.createFile(result.folderId, result.name, doc.text, 'text/plain');
      } catch (err) {
        status.textContent = '保存できませんでした: ' + (err.message || err);
        return null;
      }
    }
    async function openVirtual(id) {
      if (!id) return;
      const existing = docs.find((d) => d.id === id);
      if (existing) { activate(existing); return; }
      try {
        const node = await FS.get(id);
        if (!node || node.type !== 'file') throw new Error('ファイルがありません');
        const text = await FS.readText(id);
        if (disposed) return;
        const duplicate = docs.find((d) => d.id === id);
        if (duplicate) activate(duplicate);
        else newDoc(node.name, text, id);
      } catch (err) {
        status.textContent = '読み込めませんでした: ' + (err.message || err);
      }
    }
    async function openDialog() {
      const files = await chooseFile('open');
      if (files) await openFiles(files.map((file) => file.id));
    }
    async function openFiles(ids) {
      for (const id of new Set(ids)) {
        if (disposed) return;
        try {
          const node = await FS.get(id);
          if (node && node.type === 'file' && isTextFile(node)) await openVirtual(id);
        } catch (err) { status.textContent = '開けませんでした: ' + err.message; return; }
      }
    }
    async function saveDoc(doc, saveAs = false) {
      if (!doc) return false;
      try {
        if (!doc.id || saveAs) {
          const file = await chooseFile('save', doc);
          if (!file) return false;
          doc.id = file.id;
          doc.name = file.name;
          if (doc.legacy) {
            S.notes = '';
            doc.legacy = false;
            save();
          }
        } else {
          const value = doc.text;
          await FS.writeFile(doc.id, value);
          if (value !== doc.text) { refresh(); return false; }
        }
        doc.dirty = false;
        refresh();
        return true;
      } catch (err) {
        status.textContent = '保存できませんでした: ' + (err.message || err);
        return false;
      }
    }
    function exportDoc() {
      if (!current) return;
      const url = URL.createObjectURL(new Blob([current.text], { type: 'text/plain;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = current.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    async function mayClose(doc) {
      if (!doc.dirty) return true;
      const choice = await showSheet('変更を保存しますか？', (content, actions, finish) => {
        content.textContent = '「' + doc.name + '」には未保存の変更があります。';
        actions.append(button('変更を破棄', () => finish('discard')),
          button('キャンセル', () => finish()), button('保存', () => finish('save')));
      });
      if (choice === 'discard') return true;
      if (choice === 'save') return saveDoc(doc);
      return false;
    }
    async function closeDoc(doc) {
      if (!(await mayClose(doc))) return;
      const i = docs.indexOf(doc);
      if (i < 0) return;
      docs.splice(i, 1);
      if (doc === current) {
        current = null;
        activate(docs[Math.min(i, docs.length - 1)] || null);
      } else refresh();
    }
    function switchTab(step) {
      if (!docs.length) return;
      activate(docs[(docs.indexOf(current) + step + docs.length) % docs.length]);
    }
    const fileMenu = () => [
      ['新規タブ', () => newDoc(), 'Ctrl+N'], ['開く…', openDialog, 'Ctrl+O'], '-',
      ['保存', () => saveDoc(current), 'Ctrl+S'], ['名前を付けて保存…', () => saveDoc(current, true)],
      ['書き出す', exportDoc], '-', ['タブを閉じる', () => current && closeDoc(current)],
    ];
    const editMenu = () => [
      ['取り消す', () => edit('undo')], ['やり直す', () => edit('redo')], '-',
      ['切り取り', () => edit('cut')], ['コピー', () => edit('copy')],
      ['貼り付け', () => edit('paste')], ['すべて選択', () => edit('selectAll')],
    ];
    function edit(command) {
      if (!current) return;
      editor.focus();
      if (command === 'selectAll') editor.select();
      else if (!document.execCommand(command)) status.textContent = 'キーボードショートカットをご利用ください';
    }
    ctx.win.appMenus = [['ファイル', fileMenu], ['編集', editMenu],
      ['タブ', () => [['次のタブ', () => switchTab(1)], ['前のタブ', () => switchTab(-1)]]]];
    ctx.win.openWith = (opt) => {
      if (opt) openFiles(opt.fileIds || (opt.fileId ? [opt.fileId] : []));
    };
    ctx.win.beforeClose = async () => {
      if (root.querySelector('.file-picker-overlay')) {
        pickerLifetime.abort();
        pickerLifetime = new AbortController();
        return false;
      }
      for (const doc of [...docs]) if (!(await mayClose(doc))) return false;
      return true;
    };
    function handleShortcut(e) {
      if (active !== ctx.win || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey && key !== 'tab') return;
      const actions = { n: () => newDoc(), o: openDialog, s: () => saveDoc(current),
        w: () => current && closeDoc(current), tab: () => switchTab(e.shiftKey ? -1 : 1) };
      if (!actions[key]) return;
      e.preventDefault();
      e.stopPropagation();
      if (sheet || root.querySelector('.file-picker-overlay')) return;
      actions[key]();
    }
    document.addEventListener('keydown', handleShortcut, true);
    const dropTarget = ctx.win.el;
    const canDrop = (e) => {
      const types = e.dataTransfer && Array.from(e.dataTransfer.types);
      return types && (types.includes('Files') || types.includes(FinderTransfer.type));
    };
    dropTarget.addEventListener('dragover', (e) => {
      if (!canDrop(e) || sheet || root.querySelector('.file-picker-overlay')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      root.classList.add('notes-drop');
    });
    dropTarget.addEventListener('dragleave', (e) => {
      if (!dropTarget.contains(e.relatedTarget)) root.classList.remove('notes-drop');
    });
    async function handleDrop(e) {
      root.classList.remove('notes-drop');
      if (!canDrop(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (sheet || root.querySelector('.file-picker-overlay')) return;
      focus(ctx.win);
      // Drop 時点で取得する。DataTransfer は非同期処理の間に無効になる。
      const files = Array.from(e.dataTransfer.files);
      const ids = FinderTransfer.read(e.dataTransfer);
      try {
        if (files.length) {
          const entries = await FS.list(FS.IDS.documents);
          const names = new Set(entries.map((n) => n.name));
          for (const file of files) {
            if (!isTextFile(file)) continue;
            const dot = file.name.lastIndexOf('.');
            const base = dot > 0 ? file.name.slice(0, dot) : file.name;
            const ext = dot > 0 ? file.name.slice(dot) : '';
            let name = file.name;
            for (let i = 2; names.has(name); i++) name = base + ' ' + i + ext;
            const node = await FS.createFile(FS.IDS.documents, name, file, file.type || 'text/plain');
            names.add(node.name);
            ids.push(node.id);
          }
        }
        await openFiles(ids);
      } catch (err) { status.textContent = '開けませんでした: ' + (err.message || err); }
    }
    dropTarget.addEventListener('drop', handleDrop);
    if (ctx.opt && (ctx.opt.fileId || ctx.opt.fileIds)) {
      refresh();
      ctx.win.openWith(ctx.opt);
    }
    else {
      const initial = newDoc('メモ.txt', S.notes || '');
      initial.legacy = true;
    }
    return () => {
      disposed = true;
      document.removeEventListener('keydown', handleShortcut, true);
      dropTarget.removeEventListener('drop', handleDrop);
      pickerLifetime.abort();
      if (sheet) sheet.cancelSheet();
    };
  },
});
