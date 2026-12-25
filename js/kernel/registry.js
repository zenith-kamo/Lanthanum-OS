'use strict';
/* アプリ登録（拡張API） */
let booted = false; // 起動完了フラグ（registerApp が参照）

const apps = {};
function registerApp(a) {
  apps[a.id] = a;
  if (booted) {
    renderDock();
    renderIcons();
  }
}

/* Dock の表示順を正規化する。
   保存済みの順序を優先し、表示対象外・重複・未知のIDは除外する。
   順序に含まれないアプリ（後から registerApp されたアプリなど）は登録順で末尾に追加する。 */
function normalizeDockOrder(ids) {
  const visible = Object.values(apps).filter((a) => !a.hidden);
  const available = new Set(visible.map((a) => a.id));
  const ordered = [];
  const seen = new Set();
  (Array.isArray(ids) ? ids : []).forEach((id) => {
    if (available.has(id) && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  });
  visible.forEach((a) => {
    if (!seen.has(a.id)) ordered.push(a.id);
  });
  return ordered;
}

/* Dock に表示するアプリを表示順で返す */
function dockApps() {
  const byId = new Map(Object.values(apps).map((a) => [a.id, a]));
  return normalizeDockOrder(S.dockOrder).map((id) => byId.get(id));
}

/* Dock の並び順を保存し、起動中なら表示にも即時反映する
   （次回起動時も維持され、新規アプリは末尾に入る） */
function setDockOrder(ids) {
  S.dockOrder = normalizeDockOrder(ids);
  save();
  if (booted) renderDock();
}

const grad = (c) => `linear-gradient(145deg,${c[0]},${c[1]})`;
