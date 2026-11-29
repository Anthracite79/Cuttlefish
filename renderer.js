'use strict';
const HB = window.cuttlefish;
const $ = (s) => document.querySelector(s);

// ---------- tiny safe DOM hyperscript (never uses innerHTML) ----------
function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') n[k.toLowerCase()] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return n;
}
const uid = () => 'inst_' + Math.random().toString(36).slice(2, 10);
function iconURL(a) {
  if (a.favicon) return a.favicon;
  try { return `https://www.google.com/s2/favicons?domain=${new URL(a.url).hostname}&sz=64`; }
  catch { return null; }
}
// One consistent app chiclet everywhere: favicon on a light tile, brand-colour letter as fallback.
function tileEl(item, cls) {
  const t = h('div', { class: cls });
  const letter = (item.name || '?').trim()[0].toUpperCase();
  const fb = () => { t.classList.add('letter'); t.style.background = item.color || '#3a3a42'; t.append(letter); };
  const url = iconURL(item);
  if (url) { const img = h('img', { alt: '' }); img.src = url; img.onerror = () => { img.remove(); fb(); }; t.append(img); }
  else fb();
  return t;
}
// Inline SVG (createElementNS — h() makes HTML elements, which don't render as SVG).
const ICON = {
  moon: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  bellOff: ['M13.73 21a2 2 0 0 1-3.46 0', 'M18.63 13A17.89 17.89 0 0 1 18 8', 'M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14', 'M18 8a6 6 0 0 0-9.33-5', 'M2 2 L22 22']
};
function svg(d, size) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size || 12); s.setAttribute('height', size || 12);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2.2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  for (const path of [].concat(d)) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', path); s.appendChild(p); }
  return s;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2200);
}
function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}

// ---------- state ----------
const ACCENTS = ['#2DE2C5', '#ff6b6b', '#4dabf7', '#51cf66', '#cc5de8', '#ff922b', '#22b8cf', '#e64980'];
function defaultState() {
  return {
    version: 2,
    settings: {
      theme: 'system', accent: '#2DE2C5', sidebarPosition: 'left', showLabels: false,
      dnd: false, dndSchedule: { enabled: false, from: '22:00', to: '08:00' },
      hibernateEnabled: true, hibernateMinutes: 30, launchAtLogin: false, spellcheck: true
    },
    workspaces: [{ id: 'home', name: 'Home', color: '#2DE2C5' }],
    activeWorkspace: 'home', apps: [], activeId: null
  };
}
function appDefaults() { return { notify: true, badge: true, sound: true, muteInDnd: true, hibernate: true, zoom: 1, color: '#3a3a42', favicon: null }; }
function migrate(s) {
  const d = defaultState();
  if (!s) return d;
  if (s.version === 2) {
    s.settings = Object.assign(d.settings, s.settings || {});
    s.settings.dndSchedule = Object.assign(d.settings.dndSchedule, s.settings.dndSchedule || {});
    if (!s.workspaces || !s.workspaces.length) s.workspaces = d.workspaces;
    if (!s.activeWorkspace) s.activeWorkspace = s.workspaces[0].id;
    s.apps = (s.apps || []).map((a) => { const m = Object.assign(appDefaults(), a); m.workspaceId = a.workspaceId || s.workspaces[0].id; m.partition = a.partition || ('persist:' + a.id); return m; });
    return s;
  }
  // migrate v1 flat list
  d.apps = (s.apps || []).map((a) => { const m = Object.assign(appDefaults(), a); m.workspaceId = 'home'; m.partition = a.partition || ('persist:' + a.id); return m; });
  d.activeId = s.activeId || (d.apps[0] && d.apps[0].id) || null;
  return d;
}

let state = defaultState();
let catalog = [];
const views = new Map();      // id -> <webview>
const badges = new Map();     // id -> number
const hibernated = new Set();  // ids with no live view
const lastActive = new Map();  // id -> ts
const errors = new Map();      // id -> 'crash' | 'load'
let notifLog = [];
let unread = 0;

const save = () => HB.saveState(state);
const wsApps = (wsId = state.activeWorkspace) => state.apps.filter((a) => a.workspaceId === wsId);
const appById = (id) => state.apps.find((a) => a.id === id);

function syncPolicy() {
  const apps = {};
  for (const a of state.apps) apps[a.id] = { notify: a.notify, sound: a.sound, muteInDnd: a.muteInDnd };
  HB.syncSettings({ dnd: state.settings.dnd, dndSchedule: state.settings.dndSchedule, apps });
}

// ---------- theme ----------
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = state.settings.theme;
  document.body.dataset.theme = t === 'system' ? (mq.matches ? 'dark' : 'light') : t;
  document.documentElement.style.setProperty('--accent', state.settings.accent);
  document.body.classList.toggle('show-labels', !!state.settings.showLabels);
  document.body.classList.toggle('sidebar-right', state.settings.sidebarPosition === 'right');
  $('#dnd-btn').classList.toggle('on', !!state.settings.dnd);
}
mq.addEventListener('change', () => { if (state.settings.theme === 'system') applyTheme(); });

// ---------- webviews + hibernation ----------
function ensureView(a) {
  if (views.has(a.id)) return views.get(a.id);
  hibernated.delete(a.id);
  const wv = document.createElement('webview');
  wv.setAttribute('partition', a.partition);
  wv.setAttribute('src', a.url);
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('preload', HB.guestPreload);
  wv.setAttribute('webpreferences', `contextIsolation=no, nodeIntegration=no, sandbox=no, spellcheck=${state.settings.spellcheck ? 'yes' : 'no'}`);
  wv.dataset.id = a.id;
  wv.addEventListener('dom-ready', () => {
    try { HB.registerView(wv.getWebContentsId(), a.id); } catch (_) {}
    wv.setZoomFactor(a.zoom || 1);
    clearError(a.id);
  });
  wv.addEventListener('did-finish-load', () => clearError(a.id));
  wv.addEventListener('did-fail-load', (e) => { if (e.isMainFrame && e.errorCode !== -3) setError(a.id, 'load'); });
  wv.addEventListener('crashed', () => setError(a.id, 'crash'));
  wv.addEventListener('render-process-gone', () => setError(a.id, 'crash'));
  wv.addEventListener('found-in-page', (e) => {
    if (a.id !== state.activeId) return;
    const r = e.result;
    $('#find-count').textContent = r.matches ? `${r.activeMatchOrdinal}/${r.matches}` : 'No results';
  });
  wv.addEventListener('page-title-updated', (e) => {
    badges.set(a.id, a.badge ? parseBadge(e.title) : 0);
    renderSidebar(); recomputeDock();
  });
  wv.addEventListener('page-favicon-updated', (e) => {
    if (e.favicons && e.favicons[0] && a.favicon !== e.favicons[0]) { a.favicon = e.favicons[0]; save(); renderSidebar(); }
  });
  $('#webviews').appendChild(wv);
  views.set(a.id, wv);
  lastActive.set(a.id, Date.now());
  return wv;
}
function hibernate(id) {
  const wv = views.get(id);
  if (wv) wv.remove();
  views.delete(id); hibernated.add(id);
  renderSidebar();
}
setInterval(() => {
  if (!state.settings.hibernateEnabled) return;
  const cutoff = Date.now() - state.settings.hibernateMinutes * 60000;
  for (const a of state.apps) {
    if (a.id === state.activeId || a.hibernate === false) continue;
    if (views.has(a.id) && (lastActive.get(a.id) || 0) < cutoff) hibernate(a.id);
  }
}, 60000);

function recomputeDock() {
  let total = 0;
  for (const a of state.apps) if (a.badge) total += badges.get(a.id) || 0;
  HB.setBadge(total);
}

// ---------- active app / workspace ----------
function setActive(id) {
  if (id && hibernated.has(id)) ensureView(appById(id));
  state.activeId = id || null;
  if (id) lastActive.set(id, Date.now());
  for (const [vid, wv] of views) wv.classList.toggle('active', vid === id);
  $('#empty').classList.toggle('hidden', wsApps().length > 0);
  if (errors.has(id)) renderError(); else hideError();
  closeFind();
  renderSidebar(); save();
}

// ---------- crash / failed-load recovery ----------
function setError(id, type) { errors.set(id, type); if (id === state.activeId) renderError(); }
function clearError(id) { if (errors.delete(id) && id === state.activeId) hideError(); }
function hideError() { $('#view-error').classList.add('hidden'); }
function recoverApp(id) {
  errors.delete(id); hideError();
  const wv = views.get(id); if (wv) wv.remove(); views.delete(id);
  ensureView(appById(id)); setActive(id);
}
function renderError() {
  const id = state.activeId, type = errors.get(id), a = appById(id);
  const box = $('#view-error');
  if (!type || !a) { box.classList.add('hidden'); return; }
  box.replaceChildren(h('div', { class: 'err-card' },
    tileEl(a, 'big-ic'),
    h('h2', {}, type === 'crash' ? `${a.name} stopped responding` : `Couldn’t load ${a.name}`),
    h('p', {}, type === 'crash' ? 'The app crashed. Reload to bring it back.' : 'Check your connection or the address, then try again.'),
    h('div', { class: 'err-actions' },
      h('button', { class: 'primary', onClick: () => recoverApp(id) }, 'Reload'),
      h('button', { class: 'text-btn', onClick: () => openAppSettings(id) }, 'App settings'))));
  box.classList.remove('hidden');
}
function switchWorkspace(wsId) {
  state.activeWorkspace = wsId;
  const list = wsApps();
  const next = list.some((a) => a.id === state.activeId) ? state.activeId : (list[0] ? list[0].id : null);
  renderWorkspaces();
  setActive(next);
}
function cycle(dir) {
  const list = wsApps(); if (!list.length) return;
  let i = list.findIndex((a) => a.id === state.activeId);
  i = (i + dir + list.length) % list.length;
  setActive(list[i].id);
}

// ---------- sidebar ----------
function renderWorkspaces() {
  const wrap = $('#workspaces');
  if (state.workspaces.length <= 1) { wrap.classList.add('hidden'); wrap.replaceChildren(); return; }
  wrap.classList.remove('hidden');
  wrap.replaceChildren(
    ...state.workspaces.map((w) => h('div', {
      class: 'ws-pill' + (w.id === state.activeWorkspace ? ' active' : ''),
      style: `background:${w.color}`, title: w.name, onClick: () => switchWorkspace(w.id)
    }, (w.name || '?').trim()[0].toUpperCase())),
    h('div', { class: 'ws-pill ws-add', title: 'New workspace', onClick: addWorkspace }, '+')
  );
}
function buildIcon(a) {
  const sleeping = hibernated.has(a.id);
  const row = h('div', { class: 'app-row' + (a.id === state.activeId ? ' active' : '') });
  row.draggable = true;
  const icon = h('div', { class: 'app-icon' + (sleeping ? ' sleeping' : ''), title: a.name });
  icon.dataset.id = a.id;

  // favicon on a light tile; brand-colour letter tile only as fallback
  const letter = (a.name || '?').trim()[0].toUpperCase();
  const url = iconURL(a);
  const fallback = () => { icon.classList.add('letter'); icon.style.background = a.color; icon.append(letter); };
  if (url) { const img = h('img', { alt: '' }); img.src = url; img.onerror = () => { img.remove(); fallback(); }; icon.append(img); }
  else fallback();

  const n = a.badge ? (badges.get(a.id) || 0) : 0;
  if (n > 0) icon.append(h('span', { class: 'badge' + (a.notify ? '' : ' muted') }, n > 99 ? '99+' : String(n)));
  if (sleeping) icon.append(h('div', { class: 'ind sleep' }, svg(ICON.moon, 11)));
  else if (!a.notify) icon.append(h('div', { class: 'ind mute' }, svg(ICON.bellOff, 11)));

  icon.onclick = () => setActive(a.id);
  icon.oncontextmenu = (e) => { e.preventDefault(); openCtx(e, a.id); };
  row.addEventListener('dragstart', () => row.classList.add('dragging'));
  row.addEventListener('dragend', () => { row.classList.remove('dragging'); persistOrder(); });
  row.addEventListener('dragover', (e) => {
    e.preventDefault();
    const d = $('#apps').querySelector('.dragging'); if (!d || d === row) return;
    const after = e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
    $('#apps').insertBefore(d, after ? row.nextSibling : row);
  });
  row.append(icon, h('div', { class: 'app-label' }, a.name));
  return row;
}
function renderSidebar() {
  $('#apps').replaceChildren(...wsApps().map(buildIcon));
  $('#notif-dot').classList.toggle('hidden', unread === 0);
}
function persistOrder() {
  const order = [...$('#apps').children].map((c) => c.querySelector('.app-icon').dataset.id);
  const inWs = wsApps();
  const others = state.apps.filter((a) => a.workspaceId !== state.activeWorkspace);
  inWs.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  state.apps = [...others, ...inWs];
  save();
}

// ---------- add / edit / remove ----------
function addApp(o) {
  let url = o.url.trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const a = Object.assign(appDefaults(), { id: uid(), name: o.name.trim() || url, url, color: o.color || '#3a3a42', workspaceId: state.activeWorkspace });
  a.partition = 'persist:' + a.id;
  state.apps.push(a);
  ensureView(a); setActive(a.id); syncPolicy(); close('modal');
  toast('Added ' + a.name);
}
function removeApp(id) {
  const a = appById(id); if (!a) return;
  state.apps = state.apps.filter((x) => x.id !== id);
  const wv = views.get(id); if (wv) wv.remove();
  views.delete(id); badges.delete(id); hibernated.delete(id);
  if (state.activeId === id) { const list = wsApps(); setActive(list[0] ? list[0].id : null); }
  else renderSidebar();
  recomputeDock(); syncPolicy(); close('app-settings');
}
function addWorkspace() {
  const id = 'ws_' + Math.random().toString(36).slice(2, 8);
  state.workspaces.push({ id, name: 'Workspace ' + state.workspaces.length, color: ACCENTS[state.workspaces.length % ACCENTS.length] });
  save(); switchWorkspace(id);
  toast('Workspace created — rename it in Settings');
}

// ---------- context menu ----------
function openCtx(e, id) {
  const a = appById(id);
  const ctx = $('#ctx');
  const item = (label, fn, cls) => h('button', { class: cls || '', onClick: () => { close('ctx'); fn(); } }, label);
  ctx.replaceChildren(
    item('Open', () => setActive(id)),
    item('Reload', () => views.get(id)?.reload()),
    item(hibernated.has(id) ? 'Wake' : 'Sleep now', () => hibernated.has(id) ? setActive(id) : hibernate(id)),
    h('div', { class: 'sep' }),
    item(a.notify ? 'Mute notifications' : 'Unmute notifications', () => { a.notify = !a.notify; save(); syncPolicy(); renderSidebar(); }),
    item('App settings…', () => openAppSettings(id)),
    h('div', { class: 'sep' }),
    item('Remove', () => removeApp(id), 'danger')
  );
  ctx.style.left = Math.min(e.clientX, innerWidth - 184) + 'px';
  ctx.style.top = Math.min(e.clientY, innerHeight - 240) + 'px';
  ctx.classList.remove('hidden');
}

// ---------- overlays ----------
function close(id) { $('#' + id).classList.add('hidden'); }
function closeAll() { ['palette', 'modal', 'settings', 'app-settings', 'notif-center', 'ctx'].forEach(close); }
function openModal() { closeAll(); renderCatalog(''); $('#catalog-search').value = ''; $('#modal').classList.remove('hidden'); $('#catalog-search').focus(); }
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => close(b.dataset.close)));
['modal', 'palette', 'settings', 'app-settings', 'notif-center'].forEach((id) =>
  $('#' + id).addEventListener('mousedown', (e) => { if (e.target.id === id) close(id); }));
window.addEventListener('click', (e) => { if (!$('#ctx').contains(e.target)) $('#ctx').classList.add('hidden'); });

$('#add-btn').onclick = openModal;
$('#empty-add').onclick = openModal;
$('#settings-btn').onclick = openSettings;
$('#notif-btn').onclick = openNotifCenter;
$('#dnd-btn').onclick = toggleDnd;
$('#notif-clear').onclick = () => { notifLog = []; renderNotifCenter(); };

// ---------- add modal: catalog ----------
function renderCatalog(q) {
  const grid = $('#catalog'); grid.replaceChildren();
  const items = catalog.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  const byCat = {};
  for (const c of items) (byCat[c.cat || 'Apps'] = byCat[c.cat || 'Apps'] || []).push(c);
  for (const [cat, list] of Object.entries(byCat)) {
    grid.append(h('div', { class: 'cat-group-label' }, cat));
    grid.append(h('div', { class: 'catalog-grid' }, list.map((c) =>
      h('div', { class: 'cat-item', onClick: () => addApp(c) }, tileEl(c, 'cat-dot'), h('span', {}, c.name)))));
  }
}
// First-run: a few one-click popular apps right in the empty state.
function renderQuickAdd() {
  const wrap = $('#quick-add'); if (!wrap) return;
  const want = ['Gmail', 'Slack', 'WhatsApp', 'Notion', 'ChatGPT', 'Discord', 'Linear', 'Spotify'];
  const picks = want.map((n) => catalog.find((c) => c.name === n)).filter(Boolean);
  wrap.replaceChildren(...picks.map((c) =>
    h('button', { class: 'quick-chip', title: 'Add ' + c.name, onClick: () => addApp(c) }, tileEl(c, 'quick-ic'), h('span', {}, c.name))));
}
$('#catalog-search').addEventListener('input', (e) => renderCatalog(e.target.value));
$('#custom-form').addEventListener('submit', (e) => {
  e.preventDefault();
  addApp({ name: $('#custom-name').value, url: $('#custom-url').value });
  $('#custom-form').reset();
});

// ---------- reusable controls ----------
function toggleCtl(checked, onchange) {
  const input = h('input', { type: 'checkbox' }); input.checked = !!checked;
  input.onchange = () => onchange(input.checked);
  return h('label', { class: 'switch' }, input, h('span', { class: 'track' }));
}
function row(lbl, desc, control) {
  return h('div', { class: 'row' },
    h('div', { class: 'row-text' }, h('div', { class: 'lbl' }, lbl), desc ? h('div', { class: 'desc' }, desc) : null),
    h('div', { class: 'row-control' }, control));
}
function swatches(current, onpick) {
  return h('div', { class: 'swatches' }, ACCENTS.map((c) =>
    h('div', { class: 'swatch' + (c.toLowerCase() === (current || '').toLowerCase() ? ' sel' : ''), style: `background:${c}`, onClick: () => onpick(c) })));
}

// ---------- settings ----------
function openSettings() { closeAll(); renderSettings(); $('#settings').classList.remove('hidden'); $('#settings .close').focus(); }
function renderSettings() {
  const s = state.settings;
  const set = (k, v) => { s[k] = v; save(); applyTheme(); syncPolicy(); };
  const body = $('#settings-body'); body.replaceChildren();

  body.append(h('div', { class: 'section-title' }, 'Appearance'));
  const themeSel = h('select', { class: 'field' }, ['system', 'dark', 'light'].map((t) => { const o = h('option', { value: t }, t[0].toUpperCase() + t.slice(1)); if (s.theme === t) o.selected = true; return o; }));
  themeSel.onchange = () => set('theme', themeSel.value);
  body.append(row('Theme', 'Follow the system, or force light/dark.', themeSel));
  const color = h('input', { type: 'color', value: s.accent }); color.oninput = () => set('accent', color.value);
  body.append(h('div', { class: 'stack-row' }, h('div', { class: 'lbl' }, 'Accent colour'),
    h('div', { class: 'accent-picker' }, swatches(s.accent, (c) => { set('accent', c); renderSettings(); }), color)));
  const posSel = h('select', { class: 'field' }, ['left', 'right'].map((p) => { const o = h('option', { value: p }, p[0].toUpperCase() + p.slice(1)); if (s.sidebarPosition === p) o.selected = true; return o; }));
  posSel.onchange = () => set('sidebarPosition', posSel.value);
  body.append(row('Sidebar side', null, posSel));
  body.append(row('Show app labels', 'Display names under each icon.', toggleCtl(s.showLabels, (v) => set('showLabels', v))));

  body.append(h('div', { class: 'section-title' }, 'Notifications'));
  body.append(row('Do Not Disturb', 'Silence everything except apps you exempt.', toggleCtl(s.dnd, (v) => { s.dnd = v; save(); applyTheme(); syncPolicy(); })));
  body.append(row('Scheduled quiet hours', 'Auto-enable DND during a nightly window.', toggleCtl(s.dndSchedule.enabled, (v) => { s.dndSchedule.enabled = v; save(); syncPolicy(); renderSettings(); })));
  if (s.dndSchedule.enabled) {
    const from = h('input', { type: 'time', class: 'field', value: s.dndSchedule.from });
    const to = h('input', { type: 'time', class: 'field', value: s.dndSchedule.to });
    from.onchange = () => { s.dndSchedule.from = from.value; save(); syncPolicy(); };
    to.onchange = () => { s.dndSchedule.to = to.value; save(); syncPolicy(); };
    body.append(row('Quiet hours', null, h('div', { style: 'display:flex;gap:6px;align-items:center' }, from, h('span', { style: 'color:var(--muted)' }, '→'), to)));
  }

  body.append(h('div', { class: 'section-title' }, 'Performance'));
  body.append(row('Sleep inactive apps', 'Free memory by unloading apps you aren’t using. Per-app overrides below.', toggleCtl(s.hibernateEnabled, (v) => { s.hibernateEnabled = v; save(); })));
  const mins = h('input', { type: 'number', min: '1', max: '240', class: 'field', value: s.hibernateMinutes });
  mins.onchange = () => { s.hibernateMinutes = Math.max(1, +mins.value || 30); save(); };
  body.append(row('Sleep after', 'Minutes of inactivity before an app sleeps.', mins));

  body.append(h('div', { class: 'section-title' }, 'Workspaces'));
  state.workspaces.forEach((w) => {
    const name = h('input', { class: 'field', value: w.name, style: 'max-width:150px' });
    name.onchange = () => { w.name = name.value.trim() || w.name; save(); renderWorkspaces(); };
    const del = state.workspaces.length > 1 ? h('button', { class: 'icon-btn', title: 'Delete', onClick: () => deleteWorkspace(w.id) }, '🗑') : null;
    body.append(row(h('span', { style: `color:${w.color};font-weight:700` }, '●'), null, h('div', { style: 'display:flex;gap:6px;align-items:center' }, name, del)));
  });
  body.append(h('button', { class: 'text-btn', style: 'margin-top:8px', onClick: addWorkspace }, '+ New workspace'));

  body.append(h('div', { class: 'section-title' }, 'General'));
  body.append(row('Launch at login', null, toggleCtl(s.launchAtLogin, (v) => { s.launchAtLogin = v; HB.setLoginItem(v); save(); })));
  body.append(row('Spellcheck', 'Applies to apps the next time they load.', toggleCtl(s.spellcheck, (v) => { s.spellcheck = v; save(); })));
  body.append(h('div', { style: 'margin-top:22px' }, h('button', { class: 'danger-btn', onClick: resetAll }, 'Reset Cuttlefish…')));
}
function deleteWorkspace(id) {
  if (state.workspaces.length <= 1) return;
  const apps = wsApps(id);
  if (apps.length && !confirm(`Delete this workspace and its ${apps.length} app(s)?`)) return;
  apps.forEach((a) => removeApp(a.id));
  state.workspaces = state.workspaces.filter((w) => w.id !== id);
  if (state.activeWorkspace === id) state.activeWorkspace = state.workspaces[0].id;
  save(); renderWorkspaces(); switchWorkspace(state.activeWorkspace); renderSettings();
}
function resetAll() {
  if (!confirm('Reset everything? This removes all apps and settings.')) return;
  state = defaultState(); views.forEach((wv) => wv.remove()); views.clear(); badges.clear(); hibernated.clear();
  save(); applyTheme(); renderWorkspaces(); renderSidebar(); setActive(null); close('settings'); syncPolicy();
}

// ---------- per-app settings ----------
function openAppSettings(id) { closeAll(); renderAppSettings(id); $('#app-settings').classList.remove('hidden'); $('#app-settings .close').focus(); }
function renderAppSettings(id) {
  const a = appById(id); if (!a) return;
  const body = $('#app-settings-body'); body.replaceChildren();
  const persist = () => { save(); syncPolicy(); renderSidebar(); };

  body.append(h('div', { class: 'app-head' }, tileEl(a, 'big-ic'), h('div', {}, h('div', { class: 'lbl', style: 'font-size:17px;font-weight:600' }, a.name), h('div', { class: 'desc' }, a.url))));

  const name = h('input', { class: 'field', value: a.name }); name.onchange = () => { a.name = name.value.trim() || a.name; persist(); renderAppSettings(id); };
  body.append(row('Name', null, name));
  const url = h('input', { class: 'field', value: a.url }); url.onchange = () => { let u = url.value.trim(); if (!/^https?:\/\//i.test(u)) u = 'https://' + u; a.url = u; save(); views.get(id) && (views.get(id).src = u); };
  body.append(row('Address', null, url));
  if (state.workspaces.length > 1) {
    const ws = h('select', { class: 'field' }, state.workspaces.map((w) => { const o = h('option', { value: w.id }, w.name); if (w.id === a.workspaceId) o.selected = true; return o; }));
    ws.onchange = () => { a.workspaceId = ws.value; save(); switchWorkspace(a.workspaceId); openAppSettings(id); };
    body.append(row('Workspace', null, ws));
  }
  body.append(row('Colour', null, swatches(a.color, (c) => { a.color = c; persist(); renderAppSettings(id); })));

  body.append(h('div', { class: 'section-title' }, 'Notifications'));
  body.append(row('Show notifications', null, toggleCtl(a.notify, (v) => { a.notify = v; persist(); })));
  body.append(row('Play sound', null, toggleCtl(a.sound, (v) => { a.sound = v; persist(); })));
  body.append(row('Silence during Do Not Disturb', null, toggleCtl(a.muteInDnd, (v) => { a.muteInDnd = v; persist(); })));
  body.append(row('Show unread badge', null, toggleCtl(a.badge, (v) => { a.badge = v; if (!v) badges.set(id, 0); persist(); recomputeDock(); })));

  body.append(h('div', { class: 'section-title' }, 'Behaviour'));
  body.append(row('Allow sleeping', 'Turn off to keep this app always live (e.g. for chat).', toggleCtl(a.hibernate, (v) => { a.hibernate = v; if (!v && !views.has(id)) ensureView(a); save(); renderSidebar(); })));
  const zoom = h('input', { type: 'range', min: '0.7', max: '1.5', step: '0.05', value: a.zoom });
  const zlabel = h('span', { class: 'desc', style: 'min-width:38px;text-align:right' }, Math.round(a.zoom * 100) + '%');
  zoom.oninput = () => { a.zoom = +zoom.value; zlabel.textContent = Math.round(a.zoom * 100) + '%'; views.get(id)?.setZoomFactor(a.zoom); };
  zoom.onchange = save;
  body.append(row('Zoom', null, h('div', { style: 'display:flex;gap:8px;align-items:center' }, zoom, zlabel)));

  body.append(h('div', { style: 'margin-top:20px;display:flex;gap:8px' },
    h('button', { class: 'primary', style: 'background:var(--panel-2);color:var(--text)', onClick: () => views.get(id)?.reload() }, 'Reload'),
    h('button', { class: 'danger-btn', onClick: () => removeApp(id) }, 'Remove app')));
}

// ---------- notifications ----------
function openNotifCenter() { closeAll(); unread = 0; renderSidebar(); renderNotifCenter(); $('#notif-center').classList.remove('hidden'); $('#notif-center .close').focus(); }
function renderNotifCenter() {
  const list = $('#notif-list'); list.replaceChildren();
  if (!notifLog.length) { list.append(h('div', { class: 'empty-note' }, 'No notifications yet.')); return; }
  for (const n of notifLog) {
    const a = appById(n.appId);
    const ic = a ? tileEl(a, 'notif-ic') : h('div', { class: 'notif-ic letter', style: 'background:#3a3a42' }, '•');
    list.append(h('div', { class: 'notif-item' + (n.shown ? '' : ' muted'), onClick: () => { if (a) { closeAll(); switchWorkspace(a.workspaceId); setActive(a.id); } } },
      ic, h('div', { class: 'notif-body' },
        h('div', { class: 'notif-title' }, n.title || '(no title)'),
        n.body ? h('div', { class: 'notif-text' }, n.body) : null,
        h('div', { class: 'notif-meta' }, (a ? a.name + ' · ' : '') + timeAgo(n.time) + (n.shown ? '' : ' · muted')))));
  }
}
function toggleDnd() { state.settings.dnd = !state.settings.dnd; save(); applyTheme(); syncPolicy(); toast(state.settings.dnd ? 'Do Not Disturb on' : 'Do Not Disturb off'); }
HB.onNotifLog((entry) => {
  notifLog.unshift(entry); if (notifLog.length > 100) notifLog.pop();
  if ($('#notif-center').classList.contains('hidden')) { unread++; renderSidebar(); }
  else renderNotifCenter();
});
HB.onNotifActivate((appId) => { const a = appById(appId); if (a) { switchWorkspace(a.workspaceId); setActive(appId); } });

// ---------- command palette ----------
let palItems = [], palSel = 0;
function openPalette() {
  closeAll();
  $('#palette').classList.remove('hidden');
  const inp = $('#palette-input'); inp.value = ''; inp.focus();
  renderPalette('');
}
function paletteCommands() {
  return [
    { main: 'Add app', sub: 'Catalog or any URL', color: 'var(--accent)', run: openModal },
    { main: 'Settings', sub: 'Appearance, notifications, performance', color: '#8c8c98', run: openSettings },
    { main: 'Notifications', sub: 'Recent activity', color: '#8c8c98', run: openNotifCenter },
    { main: (state.settings.dnd ? 'Turn off' : 'Turn on') + ' Do Not Disturb', sub: 'Toggle DND', color: '#8c8c98', run: toggleDnd },
    { main: 'New workspace', sub: 'Group apps', color: '#8c8c98', run: addWorkspace }
  ];
}
function fuzzy(q, s) { q = q.toLowerCase(); s = s.toLowerCase(); let i = 0; for (const ch of s) if (ch === q[i]) i++; return i === q.length; }
function renderPalette(q) {
  const apps = state.apps.map((a) => ({ app: a, main: a.name, sub: (state.workspaces.find((w) => w.id === a.workspaceId) || {}).name || '', color: a.color, run: () => { switchWorkspace(a.workspaceId); setActive(a.id); } }));
  palItems = [...apps, ...paletteCommands()].filter((it) => !q || fuzzy(q, it.main + ' ' + it.sub));
  palSel = 0;
  const res = $('#palette-results'); res.replaceChildren();
  palItems.forEach((it, i) => {
    const ic = it.app ? tileEl(it.app, 'pal-ic') : h('div', { class: 'pal-ic letter', style: `background:${it.color}` }, it.main[0]);
    res.append(h('div', { class: 'pal-item' + (i === 0 ? ' sel' : ''), onMousemove: () => selPal(i), onClick: () => runPal(i) },
      ic, h('div', {}, h('div', { class: 'pal-main' }, it.main), h('div', { class: 'pal-sub' }, it.sub))));
  });
}
function selPal(i) { palSel = i; [...$('#palette-results').children].forEach((c, j) => c.classList.toggle('sel', j === i)); }
function runPal(i) { const it = palItems[i]; if (it) { close('palette'); it.run(); } }
$('#palette-input').addEventListener('input', (e) => renderPalette(e.target.value));
$('#palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); selPal(Math.min(palSel + 1, palItems.length - 1)); $('#palette-results').children[palSel]?.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); selPal(Math.max(palSel - 1, 0)); $('#palette-results').children[palSel]?.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'Enter') { e.preventDefault(); runPal(palSel); }
});

// ---------- find in page ----------
function openFind() {
  if (!views.get(state.activeId)) return;
  $('#findbar').classList.remove('hidden');
  const i = $('#find-input'); i.focus(); i.select();
  if (i.value) doFind(true, false);
}
function closeFind() {
  $('#findbar').classList.add('hidden'); $('#find-count').textContent = '';
  views.get(state.activeId)?.stopFindInPage('clearSelection');
}
function doFind(forward, findNext) {
  const wv = views.get(state.activeId); if (!wv) return;
  const q = $('#find-input').value;
  if (!q) { wv.stopFindInPage('clearSelection'); $('#find-count').textContent = ''; return; }
  wv.findInPage(q, { forward, findNext: !!findNext });
}
$('#find-input').addEventListener('input', () => doFind(true, false));
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); doFind(!e.shiftKey, true); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
});
$('#find-prev').onclick = () => doFind(false, true);
$('#find-next').onclick = () => doFind(true, true);
$('#find-close').onclick = closeFind;

// ---------- shortcuts ----------
HB.onShortcut((name, arg) => {
  if (name === 'add') openModal();
  else if (name === 'settings') openSettings();
  else if (name === 'palette') openPalette();
  else if (name === 'find') openFind();
  else if (name === 'reload') views.get(state.activeId)?.reload();
  else if (name === 'notif-center') openNotifCenter();
  else if (name === 'toggle-dnd') toggleDnd();
  else if (name === 'toggle-labels') { state.settings.showLabels = !state.settings.showLabels; save(); applyTheme(); }
  else if (name === 'next') cycle(1);
  else if (name === 'prev') cycle(-1);
  else if (name === 'switch') { const list = wsApps(); if (list[arg]) setActive(list[arg].id); }
  else if (name === 'close-app') { if (![...document.querySelectorAll('.overlay,.slideover')].some((o) => !o.classList.contains('hidden'))) return; closeAll(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

// ---------- boot ----------
async function init() {
  catalog = await HB.getCatalog();
  state = migrate(await HB.getState());
  applyTheme();
  renderQuickAdd();
  renderWorkspaces();
  const list = wsApps();
  if (state.activeId && !list.some((a) => a.id === state.activeId)) state.activeId = list[0] ? list[0].id : null;
  for (const a of state.apps) {
    const live = a.id === state.activeId || !state.settings.hibernateEnabled || a.hibernate === false;
    if (live) ensureView(a); else hibernated.add(a.id);
  }
  renderSidebar();
  $('#empty').classList.toggle('hidden', list.length > 0);
  setActive(state.activeId || (list[0] ? list[0].id : null));
  recomputeDock();
  syncPolicy();
}
init();
