'use strict';
/* 起動 */
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', apply);
glass($('bar'), { r: 0, b: 8 });
glass($('dock'), { r: 26, b: 18 });
apply();
renderDock();
renderIcons();
renderBar();
booted = true;
setInterval(tick, 10000);
window.Lanthanum = {
  registerApp,
  openApp,
  state: S,
  save,
  glass,
  wins,
  dockApps,
  setDockOrder,
  fs: FS,
  filePicker: FilePicker,
};
