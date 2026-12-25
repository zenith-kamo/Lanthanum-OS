'use strict';
/* Dock（拡大つき・ドラッグで並べ替え） */
const DOCK_DRAG_THRESHOLD = 6;
let dockDrag = null;
let suppressDockClick = false;
let dockHiddenByGesture = false;
let dockReady = false;
let dockGesture = null;
let dockHideTimer;

function updateDockVisibility() {
  const dock = $('dock');
  if (!dock) return;
  const hasWindow = [...wins.values()].some(w => !w.min);
  dock.classList.toggle('dock-hidden', hasWindow || dockHiddenByGesture);
}
function revealDock() {
  clearTimeout(dockHideTimer);
  dockHideTimer = null;
  $('dock').classList.remove('dock-hidden');
}
function hideDock() {
  dockHiddenByGesture = true;
  $('dock').classList.add('dock-hidden');
}
function setupDockVisibility() {
  if (dockReady) return;
  dockReady = true;
  const dock = $('dock');
  const edge = el('div', 'dock-edge');
  document.body.append(edge);
  const nearEdge = (x, y) => Math.abs(x - innerWidth / 2) < Math.min(160, innerWidth / 3) && y >= innerHeight - 18;
  document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    if (nearEdge(e.clientX, e.clientY) || dock.contains(e.target)) revealDock();
    else if (!dockDrag && !dockHideTimer) {
      dockHideTimer = setTimeout(() => { dockHideTimer = null; updateDockVisibility(); }, 500);
    }
  });
  edge.onpointerdown = e => {
    edge.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse') revealDock();
  };
  edge.onpointermove = e => {
    if (edge.hasPointerCapture(e.pointerId) && e.clientY < innerHeight - 24) revealDock();
  };
  edge.onpointerup = e => { if (e.pointerType !== 'mouse') revealDock(); };
  dock.addEventListener('pointerenter', e => {
    if (e.pointerType === 'mouse') revealDock();
  });
  dock.addEventListener('pointerleave', e => {
    if (e.pointerType === 'mouse' && !dockDrag) {
      clearTimeout(dockHideTimer);
      dockHideTimer = setTimeout(() => { dockHideTimer = null; updateDockVisibility(); }, 500);
    }
  });
  dock.addEventListener('pointerdown', e => {
    dockGesture = { id: e.pointerId, y: e.clientY, x: e.clientX };
    if (e.target === dock) dock.setPointerCapture(e.pointerId);
  }, true);
  const finishGesture = e => {
    if (!dockGesture || dockGesture.id !== e.pointerId) return;
    const dy = e.clientY - dockGesture.y;
    const dx = e.clientX - dockGesture.x;
    dockGesture = null;
    if (e.type === 'pointerup' && dy > 35 && dy > Math.abs(dx)) {
      suppressDockClick = true;
      hideDock();
      setTimeout(() => { suppressDockClick = false; }, 400);
    }
  };
  dock.addEventListener('pointerup', finishGesture, true);
  dock.addEventListener('pointercancel', finishGesture, true);
}

function renderDock() {
  setupDockVisibility();
  updateDockVisibility();
  const d = $('dock');
  if (dockDrag) cancelDockDrag();
  d.innerHTML = '';
  dockApps().forEach((a) => {
    const i = el(
      'div',
      'di' + ([...wins.values()].some((w) => w.app === a.id) ? ' run' : ''),
      appIcon(a),
    );
    i.dataset.id = a.id;
    i.dataset.n = a.name;
    i.onclick = () => {
      if (!suppressDockClick) openApp(a.id);
    };
    bindDockDrag(d, i);
    d.append(i);
  });
  const sz = S.ds;
  d.onpointermove = (e) => {
    if (dockDrag && dockDrag.active) return;
    const its = [...d.querySelectorAll('.di')],
      sc = its.map((i) => {
        const cx = d.getBoundingClientRect().left + i.offsetLeft + sz / 2;
        return 1 + (S.mag - 1) * Math.pow(Math.max(0, 1 - Math.abs(e.clientX - cx) / (sz * 3)), 2);
      });
    const ex = sc.map((s) => (s - 1) * sz),
      tot = ex.reduce((a, b) => a + b, 0);
    let acc = 0;
    its.forEach((i, k) => {
      i.style.transform = `translateX(${acc + ex[k] / 2 - tot / 2}px) scale(${sc[k]})`;
      acc += ex[k];
    });
  };
  d.onpointerleave = () => {
    if (dockDrag && dockDrag.active) return;
    d.querySelectorAll('.di').forEach((i) => (i.style.transform = ''));
  };
}

/* 各 Dock アイコンにドラッグでの並べ替えを割り当てる */
function bindDockDrag(dock, item) {
  item.onpointerdown = (e) => {
    if (e.button !== 0 || dock.querySelectorAll('.di').length < 2) return;
    item.setPointerCapture(e.pointerId);
    dockDrag = {
      dock,
      item,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
    item.onpointermove = (m) => onDockPointerMove(m);
    item.onpointerup = () => finishDockDrag(true);
    item.onpointercancel = () => finishDockDrag(false);
  };
}

function onDockPointerMove(e) {
  const s = dockDrag;
  if (!s) return;
  if (!s.active) {
    if (e.clientY - s.startY > 20 && e.clientY - s.startY > Math.abs(e.clientX - s.startX)) return;
    if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < DOCK_DRAG_THRESHOLD) return;
    startDockDrag();
  }
  updateDockDrag(e.clientX);
}

function startDockDrag() {
  const s = dockDrag;
  const els = [...s.dock.querySelectorAll('.di')];
  s.dock.classList.add('dragging');
  els.forEach((i) => {
    i.style.transform = '';
  });
  const items = els.map((i) => ({
    el: i,
    id: i.dataset.id,
    left: i.offsetLeft,
    width: i.offsetWidth,
  }));
  const from = items.findIndex((it) => it.el === s.item);
  const dockLeft = s.dock.getBoundingClientRect().left;
  const baseCenter = items[from].left + items[from].width / 2;
  s.active = true;
  s.items = items;
  s.from = from;
  s.to = from;
  s.step = items.length > 1 ? items[1].left - items[0].left : items[from].width;
  s.dockLeft = dockLeft;
  s.grabOffset = s.startX - (dockLeft + baseCenter);
  s.item.classList.add('drag');
}

function updateDockDrag(clientX) {
  const s = dockDrag;
  if (!s || !s.active) return;
  const center = clientX - s.dockLeft - s.grabOffset;
  let to = 0;
  let best = Infinity;
  s.items.forEach((it, k) => {
    const dist = Math.abs(center - (it.left + it.width / 2));
    if (dist < best) {
      best = dist;
      to = k;
    }
  });
  s.to = to;
  s.items.forEach((it, k) => {
    if (k === s.from) {
      const dx = center - (it.left + it.width / 2);
      it.el.style.transform = `translateX(${dx}px) scale(1.08)`;
      return;
    }
    let shift = 0;
    if (s.from < to && k > s.from && k <= to) shift = -s.step;
    else if (to < s.from && k >= to && k < s.from) shift = s.step;
    it.el.style.transform = shift ? `translateX(${shift}px)` : '';
  });
}

function finishDockDrag(commit) {
  const s = dockDrag;
  if (!s) return;
  dockDrag = null;
  const { dock, item, pointerId } = s;
  if (item.hasPointerCapture(pointerId)) item.releasePointerCapture(pointerId);
  item.onpointermove = item.onpointerup = item.onpointercancel = null;
  if (!s.active) return;
  dock.classList.remove('dragging');
  item.classList.remove('drag');
  if (!commit) {
    renderDock();
    return;
  }
  // ドラッグ直後の click でアプリが起動しないようにする
  suppressDockClick = true;
  setTimeout(() => {
    suppressDockClick = false;
  }, 0);
  const ids = s.items.map((it) => it.id);
  if (s.from !== s.to) {
    const [moved] = ids.splice(s.from, 1);
    ids.splice(s.to, 0, moved);
    setDockOrder(ids);
  } else {
    renderDock();
  }
}

/* 描画の外部更新などでドラッグ中に再構築された場合は、並び替えを破棄して後始末する */
function cancelDockDrag() {
  const s = dockDrag;
  if (!s) return;
  dockDrag = null;
  s.dock.classList.remove('dragging');
  s.item.classList.remove('drag');
  if (s.item.hasPointerCapture(s.pointerId)) s.item.releasePointerCapture(s.pointerId);
  s.item.onpointermove = s.item.onpointerup = s.item.onpointercancel = null;
}
