'use strict';
/* 仮想 FS 用の共通ファイル選択シート。表示には Finder の render を使用する。 */
const filePickerHosts = new WeakSet();
// Finder と各アプリで共有するドラッグ形式。
const FinderTransfer = {
  type: 'application/x-lanthanum-finder',
  read(dataTransfer) {
    try {
      const ids = JSON.parse(dataTransfer.getData(this.type) || '[]');
      return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
    } catch { return []; }
  },
};
const FilePicker = {
  open({ host, mode = 'open', title, folderId = FS.IDS.documents,
    name = '', accept = () => true, multiple = false, signal } = {}) {
    if (!host || !host.isConnected || filePickerHosts.has(host) || (signal && signal.aborted)) return Promise.resolve(null);
    if (mode !== 'open' && mode !== 'save') return Promise.reject(new Error('不明な選択モードです'));
    return new Promise((resolve) => {
      const overlay = el('div', 'file-picker-overlay');
      const panel = el('section', 'file-picker-panel');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      const heading = el('h2', 'file-picker-title');
      heading.textContent = title || (mode === 'open' ? 'ファイルを開く' : '保存');
      panel.setAttribute('aria-label', heading.textContent);
      const browser = el('div', 'file-picker-browser');
      const footer = el('div', 'file-picker-footer');
      const message = el('div', 'file-picker-message');
      message.setAttribute('role', 'status');
      const filename = el('input', 'file-picker-name');
      filename.type = 'text';
      filename.value = name;
      filename.setAttribute('aria-label', 'ファイル名');
      if (mode === 'save') footer.append(filename);
      const makeButton = (label, action) => {
        const b = el('button', 'file-picker-button');
        b.type = 'button';
        b.textContent = label;
        b.onclick = action;
        return b;
      };
      let state = { folderId, selected: [] };
      let cleanup = null;
      let done = false;
      let closing = false;
      let checking = false;
      const finish = (result = null) => {
        if (done || closing) return;
        closing = true;
        overlay.classList.add('closing');
        const remove = () => {
        done = true;
        filePickerHosts.delete(host);
        if (signal) signal.removeEventListener('abort', abort);
        if (cleanup) cleanup();
        overlay.remove();
        resolve(result);
        };
        setTimeout(remove, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180);
      };
      const abort = () => finish();
      const cancel = makeButton('キャンセル', abort);
      const select = makeButton(mode === 'open' ? '開く' : '保存', async () => {
        if (mode === 'open') {
          const files = state.selected.filter((n) => n.type === 'file' && accept(n));
          if (files.length) finish({ files, folderId: state.folderId });
        } else if (filename.value.trim() && !checking) {
          const name = filename.value.trim();
          if (name === '.' || name === '..' || /[\\/\x00-\x1f]/.test(name)) {
            message.textContent = '使用できないファイル名です';
            return;
          }
          checking = true;
          const folderId = state.folderId;
          try {
            const entries = await FS.list(folderId);
            if (done) return;
            if (entries.some((n) => n.name === name)) {
              message.textContent = '同じ名前の項目が存在します';
              return;
            }
            finish({ folderId, name });
          } catch (err) {
            message.textContent = err.message || String(err);
          } finally { checking = false; }
        }
      });
      select.classList.add('primary');
      const update = (next) => {
        state = next;
        select.disabled = mode === 'open'
          ? !state.selected.some((n) => n.type === 'file' && accept(n))
          : !filename.value.trim();
      };
      filename.oninput = () => { message.textContent = ''; update(state); };
      filename.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); select.click(); }
      };
      footer.append(cancel, select);
      panel.append(heading, browser, message, footer);
      overlay.append(panel);
      overlay.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); abort(); }
      });
      host.append(overlay);
      filePickerHosts.add(host);
      update(state);
      if (signal) signal.addEventListener('abort', abort, { once: true });
      try {
        cleanup = apps.finder.render(browser, { picker: {
          folderId, multiple, accept: mode === 'save' ? () => false : accept,
          onChange: update,
          onOpen: (node) => {
            if (mode === 'open' && accept(node)) finish({ files: [node], folderId: state.folderId });
          },
          onOpenMultiple: (files) => {
            if (mode === 'open') finish({ files: files.filter(accept), folderId: state.folderId });
          },
        } });
        if (mode === 'save') { filename.focus(); filename.select(); }
        else browser.querySelector('.fd')?.focus({ preventScroll: true });
      } catch (err) {
        finish();
        console.error(err);
      }
    });
  },
};
