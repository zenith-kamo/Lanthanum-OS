(function (global) {
  'use strict';

  var Y = global.Yoroxy;
  var root = document.documentElement;
  var $ = function (id) { return document.getElementById(id); };
  var dom = {
    app: $('app'),
    chrome: document.querySelector('.chrome'),
    viewport: $('viewport'),
    newTabPage: $('newtab'),
    newTabSearch: $('nt-search'),
    newTabInput: $('nt-input'),
    newTabShortcuts: $('nt-shortcuts'),
    newTabRecent: $('nt-recent'),
    bookmarksBar: $('bookmarks-bar'),
    pageError: $('page-error'),
    errorTitle: $('error-title'),
    errorMessage: $('error-message'),
    errorDetail: $('error-detail'),
    errorRetry: $('error-retry'),
    errorHome: $('error-home'),
    tabs: $('tabs'),
    newTab: $('new-tab'),
    back: $('back'),
    forward: $('forward'),
    reload: $('reload'),
    home: $('home'),
    addressForm: $('address-form'),
    address: $('address'),
    addressClear: $('address-clear'),
    siteIcon: $('site-icon'),
    proxyBadge: $('proxy-badge'),
    suggestions: $('suggestions'),
    bookmark: $('bookmark-toggle'),
    menuToggle: $('menu-toggle'),
    loadTrack: $('load-track'),
    findBar: $('find-bar'),
    findInput: $('find-input'),
    findStatus: $('find-status'),
    findPrev: $('find-prev'),
    findNext: $('find-next'),
    findClose: $('find-close'),
    menu: $('menu'),
    tabMenu: $('tab-menu'),
    scrim: $('scrim'),
    panel: $('panel'),
    panelTitle: $('panel-title'),
    panelSubtitle: $('panel-subtitle'),
    panelPrimary: $('panel-primary'),
    panelClose: $('panel-close'),
    panelFilter: $('panel-filter'),
    panelClear: $('panel-clear'),
    panelList: $('panel-list'),
    panelEmpty: $('panel-empty'),
    settingsDialog: $('settings-dialog'),
    exportDialog: $('export-dialog'),
    shortcutsDialog: $('shortcuts-dialog'),
    licensesDialog: $('licenses-dialog'),
    shortcutsBody: $('shortcuts-body'),
    proxyStatus: $('proxy-status-text'),
    toasts: $('toasts')
  };
  var tabs = [];
  var activeId = null;
  var toastTimers = Object.create(null);
  var permissionDialogs = Object.create(null);
  var libraryData = { page: '', bookmarks: [], recent: [], history: [] };
  var panelPage = null;
  var horizonSettings = null;
  var resizeQueued = false;
  var themeMedia = global.matchMedia('(prefers-color-scheme: light)');
  var currentTheme = 'dark';

  function icon(id, className) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', className || 'icon');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + id);
    svg.appendChild(use);
    return svg;
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function send(type, fields) {
    var message = fields || {};
    message.type = type;
    channel.send(message);
  }

  function activeTab() {
    return tabs.find(function (tab) { return tab.id === activeId; }) || null;
  }

  function isWebAddress(value) {
    try {
      var protocol = new URL(value).protocol;
      return protocol === 'http:' || protocol === 'https:';
    } catch (err) {
      return false;
    }
  }

  function reportGeometry() {
    var bounds = dom.chrome.getBoundingClientRect();
    dom.viewport.style.setProperty('--horizon-viewport-top', Math.max(0, bounds.bottom) + 'px');
    var modal = dom.app.classList.contains('home-tab') ||
      dom.app.classList.contains('error-tab') ||
      dom.panel.classList.contains('open') ||
      !dom.menu.hidden || !dom.tabMenu.hidden ||
      !dom.suggestions.hidden || !dom.findBar.hidden ||
      dom.settingsDialog.open || dom.shortcutsDialog.open || dom.licensesDialog.open ||
      dom.exportDialog.open ||
      Object.keys(permissionDialogs).length > 0;
    send('ui:geometry', {
      content: {
        x: 0,
        y: Math.max(0, bounds.bottom),
        w: global.innerWidth,
        h: Math.max(0, global.innerHeight - bounds.bottom)
      },
      modal: modal
    });
  }

  function scheduleGeometry() {
    if (resizeQueued) return;
    resizeQueued = true;
    global.requestAnimationFrame(function () {
      resizeQueued = false;
      reportGeometry();
    });
  }

  function closeSuggestions() {
    dom.suggestions.hidden = true;
    dom.address.setAttribute('aria-expanded', 'false');
    scheduleGeometry();
  }

  function renderSuggestions(items, text) {
    dom.suggestions.replaceChildren();
    if (text !== dom.address.value || !items.length || document.activeElement !== dom.address) {
      closeSuggestions();
      return;
    }
    items.forEach(function (item) {
      var option = element('button', 'suggestion');
      option.type = 'button';
      option.setAttribute('role', 'option');
      var title = element('span', 'suggestion-title', item.title || item.url);
      var source = element('span', 'suggestion-url', item.source || item.url);
      option.append(title, source);
      option.addEventListener('mousedown', function (event) { event.preventDefault(); });
      option.addEventListener('click', function () {
        dom.address.value = item.url;
        submitAddress(false);
      });
      dom.suggestions.appendChild(option);
    });
    dom.suggestions.hidden = false;
    dom.address.setAttribute('aria-expanded', 'true');
    scheduleGeometry();
  }

  function renderTab(tab, index) {
    var item = element('div', 'tab');
    item.setAttribute('role', 'tab');
    item.setAttribute('tabindex', '0');
    item.setAttribute('aria-selected', String(tab.id === activeId));
    item.draggable = !tab.pinned;
    if (tab.id === activeId) item.classList.add('active');
    item.title = tab.title || 'New Tab';

    var favicon = element('span', 'tab-favicon');
    if (tab.favicon) {
      var image = document.createElement('img');
      image.alt = '';
      image.src = tab.favicon;
      favicon.appendChild(image);
    } else {
      favicon.classList.add('letter');
      favicon.textContent = (tab.title || tab.address || '?').trim().charAt(0).toUpperCase() || '?';
    }
    var title = element('span', 'tab-title', tab.title || 'New Tab');
    item.append(favicon, title);
    if (tab.loading) item.appendChild(element('span', 'tab-spinner'));

    if (!tab.pinned) {
      var close = element('button', 'tab-close');
      close.type = 'button';
      close.title = 'Close tab';
      close.setAttribute('aria-label', 'Close ' + (tab.title || 'tab'));
      close.appendChild(icon('i-x'));
      close.addEventListener('click', function (event) {
        event.stopPropagation();
        send('ui:close', { id: tab.id });
      });
      item.appendChild(close);
    }

    item.addEventListener('click', function () {
      send('ui:activate', { id: tab.id });
    });
    item.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        send('ui:activate', { id: tab.id });
      }
    });
    item.addEventListener('auxclick', function (event) {
      if (event.button === 1 && !tab.pinned) {
        event.preventDefault();
        send('ui:close', { id: tab.id });
      }
    });
    item.addEventListener('contextmenu', function (event) {
      event.preventDefault();
      openTabMenu(event, tab);
    });
    item.addEventListener('dragstart', function (event) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', tab.id);
    });
    item.addEventListener('dragover', function (event) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    });
    item.addEventListener('drop', function (event) {
      event.preventDefault();
      var id = event.dataTransfer.getData('text/plain');
      if (id && id !== tab.id) send('ui:move', { id: id, index: index });
    });
    return item;
  }

  function renderTabs() {
    dom.tabs.replaceChildren();
    tabs.forEach(function (tab, index) {
      dom.tabs.appendChild(renderTab(tab, index));
    });
    var current = dom.tabs.querySelector('.tab.active');
    if (current) current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    updateToolbar();
    updatePageMode();
  }

  function updateToolbar() {
    var tab = activeTab();
    var address = tab && isWebAddress(tab.address) ? tab.address : '';
    if (document.activeElement !== dom.address) dom.address.value = address;
    dom.addressClear.hidden = !dom.address.value;
    dom.back.disabled = !tab || !tab.canGoBack;
    dom.forward.disabled = !tab || !tab.canGoForward;
    dom.reload.classList.toggle('loading', Boolean(tab && tab.loading));
    dom.reload.setAttribute('aria-label', tab && tab.loading ? 'Stop loading' : 'Reload');
    dom.reload.title = tab && tab.loading ? 'Stop loading' : 'Reload (Ctrl + R)';
    dom.bookmark.disabled = !tab || !address;
    dom.bookmark.setAttribute('aria-pressed', String(Boolean(tab && tab.bookmarked)));
    dom.siteIcon.replaceChildren(icon(address && address.indexOf('https:') === 0 ? 'i-lock' : 'i-globe'));
    dom.proxyBadge.classList.toggle('error', !global.navigator.onLine);
    var badgeText = dom.proxyBadge.querySelector('.proxy-badge-text');
    if (badgeText) badgeText.textContent = global.navigator.onLine ? 'Proxy' : 'Offline';
    dom.proxyStatus.textContent = global.navigator.onLine
      ? 'Traffic is routed through the configured proxy service.'
      : 'Offline. Reconnect to continue browsing.';
    dom.loadTrack.classList.toggle('loading', Boolean(tab && tab.loading));
    document.title = tab && tab.title ? tab.title + ' — Lanthanum Browser' : 'Lanthanum Browser';
  }

  function updatePageMode() {
    var tab = activeTab();
    var showNewTab = Boolean(tab && !tab.address);
    var showError = Boolean(tab && tab.loadState === 'failed');
    dom.app.classList.toggle('home-tab', showNewTab);
    dom.app.classList.toggle('error-tab', !showNewTab && showError);
    dom.newTabPage.hidden = !showNewTab;
    dom.pageError.hidden = !showError || showNewTab;
    if (showError) {
      dom.errorTitle.textContent = "This page couldn't be loaded";
      dom.errorMessage.textContent = 'The connection to ' +
        (tab.address || tab.url || 'this page') + ' was interrupted.';
      dom.errorDetail.hidden = true;
      dom.errorDetail.textContent = '';
    }
    if (showNewTab) send('ui:libraryRequest', { page: 'home' });
    scheduleGeometry();
  }

  function faviconTile(url) {
    var tile = element('span', 'favicon-tile');
    var host = '';
    try { host = new URL(url).hostname.replace(/^www\./i, ''); } catch (err) { /* text fallback */ }
    tile.textContent = host.charAt(0).toUpperCase() || '?';
    return tile;
  }

  function submitLibraryItem(item, event) {
    if (item.id) {
      send('ui:historyOpen', { id: item.id, delta: item.delta });
      if (panelPage) closePanel();
      return;
    }
    send('ui:submit', {
      text: item.url,
      newTab: Boolean(event && (event.ctrlKey || event.metaKey || event.shiftKey))
    });
    if (panelPage) closePanel();
  }

  function renderHomeLists() {
    dom.newTabShortcuts.replaceChildren();
    libraryData.bookmarks.slice(0, 12).forEach(function (item) {
      var button = element('button', 'shortcut');
      button.type = 'button';
      button.title = item.title + '\n' + item.url;
      button.append(faviconTile(item.url), element('span', 'shortcut-title', item.title));
      button.addEventListener('click', function (event) { submitLibraryItem(item, event); });
      dom.newTabShortcuts.appendChild(button);
    });

    dom.newTabRecent.replaceChildren();
    libraryData.recent.forEach(function (item) {
      var row = document.createElement('li');
      var button = element('button', 'recent-item');
      button.type = 'button';
      button.appendChild(faviconTile(item.url));
      var copy = element('span', 'recent-copy');
      copy.append(
        element('span', 'recent-title', item.title || item.url),
        element('span', 'recent-host', item.url)
      );
      button.appendChild(copy);
      button.addEventListener('click', function (event) { submitLibraryItem(item, event); });
      row.appendChild(button);
      dom.newTabRecent.appendChild(row);
    });

    dom.bookmarksBar.replaceChildren();
    libraryData.bookmarks.slice(0, 20).forEach(function (item) {
      var button = element('button', 'bookmark-chip', item.title);
      button.type = 'button';
      button.title = item.url;
      button.addEventListener('click', function (event) { submitLibraryItem(item, event); });
      dom.bookmarksBar.appendChild(button);
    });
    dom.bookmarksBar.hidden = !horizonSettings || !horizonSettings.bookmarksBar ||
      !libraryData.bookmarks.length;
  }

  function openPanel(page) {
    if (['bookmarks', 'history'].indexOf(page) === -1) return;
    closeMenu();
    closeTabMenu();
    closeSuggestions();
    panelPage = page;
    dom.panelTitle.textContent = page === 'bookmarks' ? 'Bookmarks' : 'History';
    dom.panelSubtitle.textContent = page === 'bookmarks'
      ? 'Saved on this device'
      : 'Pages visited in open tabs';
    dom.panelFilter.value = '';
    dom.panelClear.hidden = false;
    dom.panelClear.textContent = page === 'bookmarks' ? 'Clear all' : 'Clear history';
    var tab = activeTab();
    dom.panelPrimary.hidden = page !== 'bookmarks' || !tab || !isWebAddress(tab.address);
    dom.panelPrimary.title = 'Bookmark this page';
    dom.panelPrimary.setAttribute('aria-label', 'Bookmark this page');
    dom.panelPrimary.replaceChildren(icon('i-star'));
    dom.panel.classList.add('open');
    dom.panel.hidden = false;
    dom.panel.setAttribute('aria-hidden', 'false');
    send('ui:libraryRequest', { page: page });
    scheduleGeometry();
  }

  function closePanel() {
    panelPage = null;
    dom.panel.classList.remove('open');
    dom.panel.hidden = true;
    dom.panel.setAttribute('aria-hidden', 'true');
    scheduleGeometry();
  }

  function visiblePanelItems() {
    var filter = dom.panelFilter.value.trim().toLowerCase();
    var items = panelPage === 'bookmarks' ? libraryData.bookmarks : libraryData.history;
    return items.filter(function (item) {
      return !filter || (item.title + '\n' + item.url + '\n' +
        (item.tabTitle || '')).toLowerCase().indexOf(filter) !== -1;
    });
  }

  function renderPanel() {
    if (!panelPage) return;
    var items = visiblePanelItems();
    dom.panelList.replaceChildren();
    items.forEach(function (item) {
      var row = element('div', 'panel-item');
      var main = element('button', 'panel-item-main');
      main.type = 'button';
      main.appendChild(faviconTile(item.url));
      var copy = element('span', 'panel-item-copy');
      copy.append(
        element('span', 'panel-item-title', item.title || item.url),
        element('span', 'panel-item-url', item.url)
      );
      main.appendChild(copy);
      main.addEventListener('click', function (event) { submitLibraryItem(item, event); });
      row.appendChild(main);
      if (panelPage === 'bookmarks') {
        var remove = element('button', 'panel-item-action');
        remove.type = 'button';
        remove.title = 'Remove bookmark';
        remove.setAttribute('aria-label', 'Remove bookmark ' + (item.title || item.url));
        remove.appendChild(icon('i-x'));
        remove.addEventListener('click', function () {
          send('ui:bookmarkRemove', { url: item.url });
        });
        row.appendChild(remove);
      }
      dom.panelList.appendChild(row);
    });
    dom.panelEmpty.hidden = items.length > 0;
    dom.panelEmpty.textContent = panelPage === 'bookmarks'
      ? 'No bookmarks match this filter.'
      : 'No history entries match this filter.';
    dom.panelClear.disabled = items.length === 0 && !dom.panelFilter.value;
  }

  function receiveLibraryData(message) {
    libraryData = message;
    renderHomeLists();
    if (panelPage) renderPanel();
  }

  function updateSettingsView(settings) {
    horizonSettings = settings;
    var form = $('settings-form');
    form.querySelectorAll('input[name="theme"]').forEach(function (input) {
      input.checked = input.value === settings.theme;
    });
    $('setting-bookmarks-bar').checked = settings.bookmarksBar;
    $('setting-bookmarks-enabled').checked = settings.bookmarksEnabled;
    $('setting-homepage').value = settings.homepage;
    $('setting-homepage-url').value = settings.homepageUrl;
    $('homepage-row').hidden = settings.homepage !== 'custom';
    $('setting-restore').checked = settings.restoreTabs;
    var zoomSelect = $('setting-zoom');
    zoomSelect.replaceChildren();
    Y.config.ZOOM_LEVELS.forEach(function (zoom) {
      var option = document.createElement('option');
      option.value = String(zoom);
      option.textContent = zoom + '%';
      zoomSelect.appendChild(option);
    });
    zoomSelect.value = String(settings.defaultZoom);
    $('history-count').textContent = settings.historyCount
      ? settings.historyCount + ' entries in open tabs.'
      : 'No visits recorded.';
    $('bookmark-count').textContent = settings.bookmarkCount
      ? settings.bookmarkCount + ' bookmarks saved.'
      : 'No bookmarks saved.';

    var engineSelect = $('setting-search-engine');
    var selected = settings.engines.find(function (engine) {
      return engine.id === settings.searchEngineId;
    });
    engineSelect.replaceChildren();
    settings.engines.forEach(function (engine) {
      var option = document.createElement('option');
      option.value = engine.id;
      option.textContent = engine.name;
      engineSelect.appendChild(option);
    });
    var addCustom = document.createElement('option');
    addCustom.value = '__add_custom__';
    addCustom.textContent = 'Add custom search engine…';
    engineSelect.appendChild(addCustom);
    engineSelect.value = settings.searchEngineId;
    $('custom-engine-row').hidden = !selected || selected.builtin;
    $('setting-custom-engine').value = selected && !selected.builtin
      ? selected.template : '';
    $('custom-engine-error').hidden = true;
    dom.panelPrimary.disabled = Boolean(
      activeTab() && activeTab().bookmarked
    );
    renderHomeLists();
    renderPanel();
  }

  function settingsSaveMessage() {
    if (!horizonSettings) return;
    var engineSelect = $('setting-search-engine');
    var customRow = $('custom-engine-row');
    var customTemplate = customRow.hidden ? '' : $('setting-custom-engine').value.trim();
    var homepage = $('setting-homepage').value;
    var homepageUrl = $('setting-homepage-url').value.trim();
    if (engineSelect.value === '__add_custom__' && !customTemplate) return;
    if (homepage === 'custom' && !homepageUrl) return;
    send('ui:settingsSave', {
      theme: document.querySelector('input[name="theme"]:checked').value,
      bookmarksBar: $('setting-bookmarks-bar').checked,
      bookmarksEnabled: $('setting-bookmarks-enabled').checked,
      searchEngineId: engineSelect.value,
      customEngineTemplate: customTemplate,
      homepage: homepage,
      homepageUrl: homepageUrl,
      restoreTabs: $('setting-restore').checked,
      defaultZoom: Number($('setting-zoom').value)
    });
  }

  function showSettings() {
    closeMenu();
    closeTabMenu();
    closePanel();
    dom.settingsDialog.showModal();
    send('ui:settingsRequest');
    scheduleGeometry();
  }

  function confirmHorizonAction(title, message, buttonLabel, action) {
    var dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    var form = element('div', 'dialog-form');
    var header = element('header', 'dialog-head');
    header.appendChild(element('h2', '', title));
    var body = element('div', 'dialog-body');
    body.appendChild(element('p', '', message));
    var footer = element('footer', 'dialog-foot');
    var cancel = element('button', 'secondary-btn', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', function () {
      dialog.close();
      dialog.remove();
      scheduleGeometry();
    });
    var confirm = element('button', 'danger-btn', buttonLabel);
    confirm.type = 'button';
    confirm.addEventListener('click', function () {
      dialog.close();
      dialog.remove();
      if (action === 'history') {
        send('ui:settingsCommand', { action: 'clearHistory' });
      } else if (action === 'bookmarks') {
        send('ui:settingsCommand', { action: 'clearBookmarks' });
      } else if (action === 'reset') {
        send('ui:settingsCommand', { action: 'reset' });
      }
    });
    footer.append(cancel, confirm);
    form.append(header, body, footer);
    dialog.appendChild(form);
    dialog.addEventListener('close', scheduleGeometry);
    document.body.appendChild(dialog);
    dialog.showModal();
    scheduleGeometry();
  }

  function showSettingsExport(message) {
    var exportText = $('export-data-text');
    exportText.value = message.data;
    dom.exportDialog.showModal();
    exportText.focus();
    exportText.select();
    scheduleGeometry();
  }

  function setTabs(message) {
    tabs = message.tabs;
    activeId = message.activeId;
    renderTabs();
  }

  function updateTab(message) {
    var index = tabs.findIndex(function (tab) { return tab.id === message.tab.id; });
    if (index === -1) tabs.push(message.tab);
    else tabs[index] = message.tab;
    activeId = message.activeId;
    renderTabs();
  }

  function focusAddress() {
    closeMenu();
    closeTabMenu();
    dom.address.focus();
    dom.address.select();
  }

  function submitAddress(newTab) {
    var text = dom.address.value.trim();
    closeSuggestions();
    if (!text) return;
    send('ui:submit', {
      text: text.slice(0, Y.config.MAX_BRIDGE_URL),
      newTab: Boolean(newTab)
    });
    dom.address.blur();
  }

  function closeMenu() {
    dom.menu.hidden = true;
    dom.scrim.hidden = true;
    dom.menuToggle.setAttribute('aria-expanded', 'false');
    scheduleGeometry();
  }

  function openMenu() {
    closeSuggestions();
    closeTabMenu();
    dom.menu.hidden = false;
    dom.scrim.hidden = false;
    dom.menuToggle.setAttribute('aria-expanded', 'true');
    scheduleGeometry();
  }

  function closeTabMenu() {
    dom.tabMenu.hidden = true;
    scheduleGeometry();
  }

  function openTabMenu(event, tab) {
    closeMenu();
    dom.tabMenu.replaceChildren();
    var actions = [
      [tab.loading ? 'Stop loading' : 'Reload', tab.loading ? 'stop' : 'reload'],
      ['Duplicate', 'duplicate'],
      [tab.pinned ? 'Unpin tab' : 'Pin tab', tab.pinned ? 'unpin' : 'pin'],
      [tab.muted ? 'Unmute tab' : 'Mute tab', tab.muted ? 'unmute' : 'mute'],
      ['Close tab', 'close'],
      ['Close other tabs', 'closeOthers'],
      ['Close tabs to the right', 'closeAfter']
    ];
    actions.forEach(function (entry) {
      var button = element('button', 'tab-menu-item', entry[0]);
      button.type = 'button';
      button.addEventListener('click', function () {
        send('ui:context', { id: tab.id, action: entry[1] });
        closeTabMenu();
      });
      dom.tabMenu.appendChild(button);
    });
    dom.tabMenu.style.left = Math.max(8, Math.min(event.clientX, global.innerWidth - 250)) + 'px';
    dom.tabMenu.style.top = Math.max(8, Math.min(event.clientY, global.innerHeight - 250)) + 'px';
    dom.tabMenu.hidden = false;
    scheduleGeometry();
  }

  function openFind() {
    closeMenu();
    closeTabMenu();
    dom.findBar.hidden = false;
    send('ui:find', { action: 'open', query: dom.findInput.value, preserve: false });
    dom.findInput.focus();
    dom.findInput.select();
    scheduleGeometry();
  }

  function closeFind() {
    if (dom.findBar.hidden) return;
    dom.findBar.hidden = true;
    dom.findInput.value = '';
    dom.findStatus.textContent = '';
    send('ui:find', { action: 'close', query: '', preserve: false });
    scheduleGeometry();
  }

  function runMenuAction(action) {
    closeMenu();
    if (action === 'new-tab') send('ui:new');
    else if (action === 'home') send('ui:home');
    else if (action === 'bookmark') {
      var tab = activeTab();
      if (tab) send('ui:action', { id: tab.id, action: 'bookmark' });
    } else if (action === 'find') openFind();
    else if (action === 'zoom-in') send('ui:zoom', { action: 'in' });
    else if (action === 'zoom-out') send('ui:zoom', { action: 'out' });
    else if (action === 'zoom-reset') send('ui:zoom', { action: 'reset' });
    else if (action === 'shortcuts') showShortcuts();
    else if (action === 'settings') showSettings();
    else if (action === 'licenses') showLicenses();
  }

  function showShortcuts() {
    var entries = [
      ['Focus address bar', 'Ctrl + L'],
      ['New tab / close tab', 'Ctrl + T / Ctrl + W'],
      ['Reopen closed tab', 'Ctrl + Shift + T'],
      ['Back / forward', 'Alt + Left / Alt + Right'],
      ['Reload page', 'Ctrl + R or F5'],
      ['Bookmark page / find', 'Ctrl + D / Ctrl + F'],
      ['History', 'Ctrl + H']
    ];
    dom.shortcutsBody.replaceChildren();
    entries.forEach(function (entry) {
      var row = element('div', 'shortcut-row');
      row.append(element('span', '', entry[0]), element('kbd', '', entry[1]));
      dom.shortcutsBody.appendChild(row);
    });
    closeMenu();
    dom.shortcutsDialog.showModal();
    scheduleGeometry();
  }

  function showLicenses() {
    closeMenu();
    dom.licensesDialog.showModal();
    scheduleGeometry();
  }

  function onShortcut(message) {
    var commands = {
      newTab: function () { send('ui:new'); },
      closeActive: function () {
        var tab = activeTab();
        if (tab && !tab.pinned) send('ui:close', { id: tab.id });
      },
      focusAddress: focusAddress,
      back: function () { send('ui:back'); },
      forward: function () { send('ui:forward'); },
      reload: function () { send('ui:reload'); },
      home: function () { send('ui:home'); },
      openHistory: function () { openPanel('history'); },
      openBookmarks: function () { openPanel('bookmarks'); },
      openSettings: showSettings,
      bookmarkPage: function () {
        var tab = activeTab();
        if (tab) send('ui:action', { id: tab.id, action: 'bookmark' });
      },
      reopenClosed: function () { send('ui:reopenClosed'); },
      zoomIn: function () { send('ui:zoom', { action: 'in' }); },
      zoomOut: function () { send('ui:zoom', { action: 'out' }); },
      zoomReset: function () { send('ui:zoom', { action: 'reset' }); },
      find: openFind,
      findNext: function () {
        send('ui:find', { action: 'next', query: dom.findInput.value, preserve: false });
      },
      findPrev: function () {
        send('ui:find', { action: 'prev', query: dom.findInput.value, preserve: false });
      }
    };
    if (commands[message.action]) {
      commands[message.action]();
    } else if (message.action === 'nextTab' || message.action === 'prevTab') {
      if (tabs.length < 2) return;
      var current = tabs.findIndex(function (tab) { return tab.id === activeId; });
      var delta = message.action === 'nextTab' ? 1 : -1;
      send('ui:activate', { id: tabs[(current + delta + tabs.length) % tabs.length].id });
    } else if (message.action === 'activateAt') {
      var target = message.index === 9 ? tabs[tabs.length - 1] : tabs[message.index - 1];
      if (target) send('ui:activate', { id: target.id });
    }
  }

  function showToast(message) {
    var toast = element('div', 'toast ' + message.kind);
    var text = element('span', 'toast-message', message.message);
    toast.appendChild(text);
    if (message.actionLabel) {
      var action = element('button', 'toast-action', message.actionLabel);
      action.type = 'button';
      action.addEventListener('click', function () {
        send('ui:toastAction', { id: message.id });
        dismissToast(message.id, false);
      });
      toast.appendChild(action);
    }
    toast.dataset.id = message.id;
    dom.toasts.appendChild(toast);
    toastTimers[message.id] = global.setTimeout(function () {
      dismissToast(message.id);
    }, message.timeout || 4000);
  }

  function dismissToast(id, notify) {
    var timer = toastTimers[id];
    if (timer) global.clearTimeout(timer);
    delete toastTimers[id];
    var toast = dom.toasts.querySelector('.toast[data-id="' + id + '"]');
    if (toast) toast.remove();
    if (notify !== false) send('ui:toastDismiss', { id: id });
  }

  function permissionDialog(request) {
    var dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    var form = element('div', 'dialog-form');
    var header = element('header', 'dialog-head');
    var heading = document.createElement('div');
    heading.append(element('h2', '', 'サイトの権限'));
    heading.append(element('p', '', request.origin + ' が次の権限を要求しています'));
    header.appendChild(heading);
    var body = element('div', 'dialog-body');
    var list = document.createElement('ul');
    request.features.forEach(function (feature) {
      list.appendChild(element('li', '', feature));
    });
    body.appendChild(list);
    var footer = element('footer', 'dialog-foot');
    [
      ['今回だけ許可', 'allow', 'secondary-btn'],
      ['常に許可', 'always', 'primary-btn'],
      ['拒否', 'block', 'danger-btn']
    ].forEach(function (entry) {
      var button = element('button', entry[2] + ' small', entry[0]);
      button.type = 'button';
      button.addEventListener('click', function () {
        send('ui:permissionDecision', { id: request.id, decision: entry[1] });
        closePermission(request.id, false);
      });
      footer.appendChild(button);
    });
    form.append(header, body, footer);
    dialog.appendChild(form);
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      send('ui:permissionDecision', { id: request.id, decision: 'dismiss' });
      closePermission(request.id, false);
    });
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) {
        send('ui:permissionDecision', { id: request.id, decision: 'dismiss' });
        closePermission(request.id, false);
      }
    });
    document.body.appendChild(dialog);
    permissionDialogs[request.id] = dialog;
    dialog.showModal();
    scheduleGeometry();
  }

  function closePermission(id, sendDismissal) {
    var dialog = permissionDialogs[id];
    if (!dialog) return;
    delete permissionDialogs[id];
    if (sendDismissal) {
      send('ui:permissionDecision', { id: id, decision: 'dismiss' });
    }
    dialog.close();
    dialog.remove();
    scheduleGeometry();
  }

  function applyTheme(theme) {
    currentTheme = theme;
    root.dataset.theme = theme === 'system'
      ? (themeMedia.matches ? 'light' : 'dark')
      : theme;
  }

  function handleKeydown(event) {
    var key = event.key.toLowerCase();
    var command = event.ctrlKey || event.metaKey;
    var handled = true;
    if (event.altKey && event.key === 'ArrowLeft') send('ui:back');
    else if (event.altKey && event.key === 'ArrowRight') send('ui:forward');
    else if (event.altKey && event.key === 'Home') send('ui:home');
    else if (event.altKey && event.key === 'Enter' && document.activeElement === dom.address) submitAddress(true);
    else if (command && key === 'l') focusAddress();
    else if (command && event.shiftKey && key === 't') send('ui:reopenClosed');
    else if (command && key === 't') send('ui:new');
    else if (command && key === 'w') {
      var tab = activeTab();
      if (tab && !tab.pinned) send('ui:close', { id: tab.id });
    } else if ((command && key === 'r') || event.key === 'F5') send('ui:reload');
    else if (command && key === 'd') {
      var current = activeTab();
      if (current) send('ui:action', { id: current.id, action: 'bookmark' });
    } else if (command && key === 'f') openFind();
    else if (command && key === 'h') openPanel('history');
    else if (command && (key === '+' || key === '=')) send('ui:zoom', { action: 'in' });
    else if (command && key === '-') send('ui:zoom', { action: 'out' });
    else if (command && key === '0') send('ui:zoom', { action: 'reset' });
    else if (event.key === 'Escape') {
      if (!dom.findBar.hidden) closeFind();
      else if (!dom.menu.hidden) closeMenu();
      else if (!dom.tabMenu.hidden) closeTabMenu();
      else if (!dom.suggestions.hidden) closeSuggestions();
      else if (!dom.panel.hidden) closePanel();
      else if (dom.settingsDialog.open) dom.settingsDialog.close();
      else handled = false;
    } else handled = false;
    if (handled) event.preventDefault();
  }

  var channel = Y.uiChannel.createUiEnd({
    handlers: {
      'ui:layout': function (message) { applyTheme(message.theme || 'dark'); },
      'ui:tabs': setTabs,
      'ui:active': setTabs,
      'ui:update': updateTab,
      'ui:libraryData': receiveLibraryData,
      'ui:settingsState': updateSettingsView,
      'ui:settingsExportData': showSettingsExport,
      'ui:toast': showToast,
      'ui:focusAddress': focusAddress,
      'ui:suggestions': function (message) { renderSuggestions(message.items, message.text); },
      'ui:findResult': function (message) {
        if (message.query !== dom.findInput.value) return;
        dom.findStatus.textContent = message.total
          ? message.current + ' of ' + message.total + (message.capped ? '+' : '')
          : 'No matches';
      },
      'ui:shortcut': onShortcut,
      'ui:permissionRequest': permissionDialog,
      'ui:permissionCancel': function (message) { closePermission(message.id, false); }
    }
  });

  function init() {
    dom.newTab.addEventListener('click', function () { send('ui:new'); });
    dom.app.addEventListener('click', function (event) {
      var link = event.target.closest('a[target="_blank"]');
      if (!link || !isWebAddress(link.href)) return;
      event.preventDefault();
      send('ui:submit', {
        text: link.href.slice(0, Y.config.MAX_BRIDGE_URL),
        newTab: true
      });
    });
    dom.back.addEventListener('click', function () { send('ui:back'); });
    dom.forward.addEventListener('click', function () { send('ui:forward'); });
    dom.reload.addEventListener('click', function () {
      send(activeTab() && activeTab().loading ? 'ui:stop' : 'ui:reload');
    });
    dom.home.addEventListener('click', function () { send('ui:home'); });
    dom.bookmark.addEventListener('click', function () {
      var tab = activeTab();
      if (tab) send('ui:action', { id: tab.id, action: 'bookmark' });
    });
    dom.menuToggle.addEventListener('click', function () {
      if (dom.menu.hidden) openMenu();
      else closeMenu();
    });
    dom.scrim.addEventListener('click', closeMenu);
    document.addEventListener('pointerdown', function (event) {
      if (!dom.tabMenu.hidden && !dom.tabMenu.contains(event.target) &&
          !event.target.closest('.tab')) closeTabMenu();
    });
    dom.menu.addEventListener('click', function (event) {
      var target = event.target.closest('[data-action], [data-panel]');
      if (!target) return;
      if (target.dataset.panel) {
        closeMenu();
        openPanel(target.dataset.panel);
      } else runMenuAction(target.dataset.action);
    });
    dom.newTabPage.addEventListener('click', function (event) {
      var target = event.target.closest('[data-open-panel]');
      if (target) openPanel(target.dataset.openPanel);
    });
    /* The interface runs in a sandboxed frame without allow-forms: the
     * browser aborts a native form submission before firing `submit`
     * (logging "Blocked form submission to ''"), so the form's own submit
     * handler never runs. Take over Enter (and Alt+Enter) here instead of
     * relying on the form's implicit submission. */
    dom.address.addEventListener('keydown', function (event) {
      if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      submitAddress(event.altKey);
    });
    /* Fallback for environments where form submission is allowed. */
    dom.addressForm.addEventListener('submit', function (event) {
      event.preventDefault();
      submitAddress(false);
    });
    dom.address.addEventListener('input', function () {
      dom.addressClear.hidden = !dom.address.value;
      send('ui:addressInput', { text: dom.address.value.slice(0, 512) });
    });
    dom.address.addEventListener('focus', function () {
      if (dom.address.value) send('ui:addressInput', { text: dom.address.value.slice(0, 512) });
    });
    dom.addressClear.addEventListener('click', function () {
      dom.address.value = '';
      dom.address.focus();
      send('ui:addressInput', { text: '' });
    });
    dom.findInput.addEventListener('input', function () {
      send('ui:find', { action: 'search', query: dom.findInput.value, preserve: false });
    });
    dom.findInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        send('ui:find', {
          action: event.shiftKey ? 'prev' : 'next',
          query: dom.findInput.value,
          preserve: false
        });
      }
    });
    dom.findPrev.addEventListener('click', function () {
      send('ui:find', { action: 'prev', query: dom.findInput.value, preserve: false });
    });
    dom.findNext.addEventListener('click', function () {
      send('ui:find', { action: 'next', query: dom.findInput.value, preserve: false });
    });
    dom.findClose.addEventListener('click', closeFind);
    function submitNewTabSearch() {
      var query = dom.newTabInput.value.trim();
      if (!query) return;
      send('ui:submit', {
        text: query.slice(0, Y.config.MAX_BRIDGE_URL),
        newTab: false
      });
    }
    /* Same sandbox limitation as the address bar: Enter and the Go button
     * must not go through native form submission. */
    dom.newTabSearch.querySelector('.nt-search-button').addEventListener('click', function (event) {
      event.preventDefault();
      submitNewTabSearch();
    });
    dom.newTabInput.addEventListener('keydown', function (event) {
      if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      submitNewTabSearch();
    });
    dom.newTabSearch.addEventListener('submit', function (event) {
      event.preventDefault();
      submitNewTabSearch();
    });
    $('nt-settings').addEventListener('click', showSettings);
    $('nt-shortcuts-help').addEventListener('click', showShortcuts);
    $('settings-licenses').addEventListener('click', showLicenses);
    $('proxy-retry').addEventListener('click', function () { send('ui:reload'); });
    dom.errorRetry.addEventListener('click', function () { send('ui:reload'); });
    dom.errorHome.addEventListener('click', function () { send('ui:home'); });
    dom.panelClose.addEventListener('click', closePanel);
    dom.panelFilter.addEventListener('input', function () {
      renderPanel();
    });
    dom.panelPrimary.addEventListener('click', function () {
      var tab = activeTab();
      if (tab) send('ui:action', { id: tab.id, action: 'bookmark' });
    });
    dom.panelClear.addEventListener('click', function () {
      if (panelPage === 'bookmarks') {
        confirmHorizonAction('Clear bookmarks', 'Remove all saved bookmarks?', 'Clear bookmarks', 'bookmarks');
      } else if (panelPage === 'history') {
        confirmHorizonAction('Clear history', 'Remove all browsing history?', 'Clear history', 'history');
      }
    });
    document.querySelectorAll('[data-dialog-close]').forEach(function (button) {
      button.addEventListener('click', function () {
        var dialog = button.closest('dialog');
        if (dialog) dialog.close();
        scheduleGeometry();
      });
    });
    $('setting-search-engine').addEventListener('change', function (event) {
      var select = event.currentTarget;
      var customRow = $('custom-engine-row');
      var customTemplate = $('setting-custom-engine');
      if (select.value === '__add_custom__') {
        customRow.hidden = false;
        customTemplate.value = '';
        customTemplate.focus();
        return;
      }
      var selected = horizonSettings && horizonSettings.engines.find(function (engine) {
        return engine.id === select.value;
      });
      customRow.hidden = !selected || selected.builtin;
      customTemplate.value = selected && !selected.builtin ? selected.template : '';
      settingsSaveMessage();
    });
    document.querySelectorAll('input[name="theme"]').forEach(function (control) {
      control.addEventListener('change', settingsSaveMessage);
    });
    [
      'setting-bookmarks-bar',
      'setting-bookmarks-enabled',
      'setting-homepage-url',
      'setting-restore',
      'setting-zoom',
      'setting-custom-engine'
    ].forEach(function (id) {
      $(id).addEventListener('change', settingsSaveMessage);
    });
    $('setting-homepage').addEventListener('change', function () {
      $('homepage-row').hidden = $('setting-homepage').value !== 'custom';
      settingsSaveMessage();
    });
    $('clear-history').addEventListener('click', function () {
      confirmHorizonAction('Clear history', 'Remove all browsing history?', 'Clear history', 'history');
    });
    $('clear-bookmarks').addEventListener('click', function () {
      confirmHorizonAction('Clear bookmarks', 'Remove all saved bookmarks?', 'Clear bookmarks', 'bookmarks');
    });
    $('reset-data').addEventListener('click', function () {
      confirmHorizonAction(
        'Reset browser data',
        'Remove all history, bookmarks and Lanthanum Browser preferences?',
        'Reset data',
        'reset'
      );
    });
    $('export-data').addEventListener('click', function () {
      send('ui:settingsExportRequest');
    });
    $('import-data').addEventListener('click', function () {
      $('import-file').click();
    });
    $('import-file').addEventListener('change', function (event) {
      var input = event.currentTarget;
      var file = input.files && input.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        input.value = '';
        showToast({
          id: 'settings-import-too-large-' + Date.now(),
          kind: 'error',
          message: 'The selected file is too large to import.'
        });
        return;
      }
      file.text().then(function (data) {
        if (data.length > 2 * 1024 * 1024) {
          showToast({
            id: 'settings-import-too-large-' + Date.now(),
            kind: 'error',
            message: 'The selected file is too large to import.'
          });
          input.value = '';
          return;
        }
        send('ui:settingsImport', { data: data });
        input.value = '';
      }, function () {
        input.value = '';
        showToast({
          id: 'settings-import-error-' + Date.now(),
          kind: 'error',
          message: 'Unable to read the selected file.'
        });
      });
    });
    dom.settingsDialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      dom.settingsDialog.close();
      scheduleGeometry();
    });
    dom.shortcutsDialog.addEventListener('close', scheduleGeometry);
    dom.licensesDialog.addEventListener('close', scheduleGeometry);
    dom.settingsDialog.addEventListener('close', scheduleGeometry);
    dom.exportDialog.addEventListener('close', scheduleGeometry);
    global.addEventListener('keydown', handleKeydown);
    global.addEventListener('resize', scheduleGeometry);
    themeMedia.addEventListener('change', function () {
      if (currentTheme === 'system') applyTheme('system');
    });
    if (global.ResizeObserver) {
      new ResizeObserver(scheduleGeometry).observe(dom.chrome);
    }
    global.addEventListener('online', updateToolbar);
    global.addEventListener('offline', updateToolbar);
    send('ui:ready', { token: global.location.search.slice(1).split('&')[0] });
    scheduleGeometry();
  }

  init();
})(window);
