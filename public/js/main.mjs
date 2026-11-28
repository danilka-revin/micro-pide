// Точка входа: оболочка (сайдбар, топбар, статусбар), маршрутизация экранов,
// перетаскивание файлов, связь с сервером.

import { icon, el } from './icons.mjs';
import { loadSettings, get as getSettings, set as setSettings, fmtNum, fmtLen, subscribe } from './theme.mjs';
import { api, connectWS, onScanEvent } from './api.mjs';
import { toast, promptDialog } from './widgets.mjs';
import { bboxOf, volumeOf, importFile } from './meshtools.mjs';
import { renderScanView } from './scanview.mjs';
import { renderEditorView } from './editorview.mjs';
import { renderLibraryView } from './libraryview.mjs';
import { renderHardwareView } from './hardwareview.mjs';
import { renderSettingsView } from './settingsview.mjs';
import { app } from './app.mjs';

const VIEWS = {
  scan: { title: 'Сканер', icon: 'Scan', section: 'workspace' },
  editor: { title: 'Редактор', icon: 'PenLine', section: 'workspace' },
  library: { title: 'Библиотека', icon: 'FolderOpen', section: 'workspace' },
  hardware: { title: 'Подключение', icon: 'Cable', section: 'device' },
  settings: { title: 'Настройки', icon: 'Settings2', section: 'device' },
};

const state = {
  view: 'scan',
  mesh: null,
  meshName: null,
  scanParams: null,
  scanViewport: null,
  editorViewport: null,
  current: null, // {destroy}
  backendLabel: 'демо',
  fps: 60,
};

loadSettings();

const sidebar = document.getElementById('sidebar');
const topbar = document.getElementById('topbar');
const statusBar = document.getElementById('statusbar');
const viewRoot = document.getElementById('view');

// ---------- Сайдбар ----------
function buildSidebar() {
  sidebar.innerHTML = `
    <div class="nav-brand">
      <div class="brand-mark">${icon('ScanLine', 16)}</div>
      <div>
        <div class="brand-name">Sense Studio</div>
        <div class="brand-sub">3D-сканер · редактор</div>
      </div>
    </div>
    <div class="nav-section-label">Рабочее пространство</div>
    <div id="navWorkspace"></div>
    <div class="nav-section-label">Прибор</div>
    <div id="navDevice"></div>
    <div class="nav-fill"></div>
    <div class="nav-foot">
      <div class="nav-device" id="navDeviceState"><span class="dot ok"></span><span>Сканер: ${state.backendLabel}</span></div>
      <div class="nav-version">v0.1.0 · офлайн, без аккаунтов</div>
    </div>
  `;
  const ws = sidebar.querySelector('#navWorkspace');
  const dv = sidebar.querySelector('#navDevice');
  for (const [id, v] of Object.entries(VIEWS)) {
    const row = el(`<button class="nav-row ${state.view === id ? 'active' : ''}" data-nav="${id}">
      <span class="nav-ico">${icon(v.icon, 16)}</span><span>${v.title}</span>
    </button>`);
    row.addEventListener('click', () => navigate(id));
    (v.section === 'workspace' ? ws : dv).appendChild(row);
  }
}

// ---------- Топбар ----------
function buildTopbar() {
  topbar.innerHTML = `
    <div>
      <div class="topbar-title">${VIEWS[state.view].title}</div>
      <div class="topbar-sub" id="topbarSub"></div>
    </div>
    <span class="topbar-fill"></span>
    <span class="chip" id="deviceChip"><span class="dot ok"></span>${icon('Usb', 14)} <b>${state.backendLabel}</b></span>
    <button class="iconbtn" id="themeBtn" title="Светлая или тёмная тема">${icon(isDark() ? 'Sun' : 'Moon', 16)}</button>
    <button class="iconbtn" data-nav="settings" title="Настройки">${icon('Settings2', 16)}</button>
  `;
  topbar.querySelector('#themeBtn').addEventListener('click', () => {
    const order = ['graphite-dark', 'ink-dark', 'graphite-light', 'warm-light'];
    const cur = order.indexOf(getSettings().theme);
    setThemeSafe(order[(cur + 1) % order.length]);
  });
  topbar.querySelector('[data-nav="settings"]').addEventListener('click', () => navigate('settings'));
  updateTopbarSub();
}

function isDark() {
  return ['graphite-dark', 'ink-dark'].includes(getSettings().theme);
}

function setThemeSafe(theme) {
  setSettings({ theme });
  navigate(state.view);
}

const SUBS = {
  scan: 'живой облак точек и сессия съёмки',
  editor: 'выделение, правки поверхности, экспорт',
  library: 'сохранённые сканы на сервере студии',
  hardware: 'бэкенды, USB-устройства, инструкции',
  settings: 'тема, акцент, единицы, данные',
};

function updateTopbarSub() {
  const sub = topbar.querySelector('#topbarSub');
  if (sub) sub.textContent = SUBS[state.view];
}

// ---------- Статусбар ----------
function buildStatusbar() {
  statusBar.innerHTML = `
    <span class="st" id="stMesh">нет меша</span>
    <span class="sep"></span>
    <span class="st" id="stDims">—</span>
    <span class="sep"></span>
    <span class="st" id="stVol">—</span>
    <span class="fill"></span>
    <span class="st" id="stFps"><b>60</b> fps</span>
    <span class="sep"></span>
    <span class="st">сервер: <b>${state.backendLabel}</b></span>
  `;
}

function updateMeshStats(mesh) {
  if (!mesh) {
    statusBar.querySelector('#stMesh').textContent = 'нет меша';
    statusBar.querySelector('#stDims').textContent = '—';
    statusBar.querySelector('#stVol').textContent = '—';
    return;
  }
  const nv = mesh.positions.length / 3;
  const nf = mesh.indices.length / 3;
  statusBar.querySelector('#stMesh').innerHTML = `<b>${fmtNum(nv)}</b> верш · <b>${fmtNum(nf)}</b> трег`;
  const bb = bboxOf(mesh);
  statusBar.querySelector('#stDims').innerHTML = `${fmtLen(bb.size[0])} × ${fmtLen(bb.size[1])} × ${fmtLen(bb.size[2])}`;
  statusBar.querySelector('#stVol').innerHTML = `объём <b>${volumeOf(mesh).toFixed(1)}</b> см³`;
}

// ---------- Маршрутизация ----------
function navigate(id) {
  if (!VIEWS[id]) return;
  state.view = id;
  if (state.current?.destroy) state.current.destroy();
  state.current = null;
  viewRoot.innerHTML = '';
  sidebar.querySelectorAll('.nav-row').forEach((r) => r.classList.toggle('active', r.dataset.nav === id));
  const t = topbar.querySelector('.topbar-title');
  if (t) t.textContent = VIEWS[id].title;
  updateTopbarSub();
  render();
}

function render() {
  if (state.view === 'scan') state.current = renderScanView(viewRoot, { state });
  else if (state.view === 'editor') state.current = renderEditorView(viewRoot, { state });
  else if (state.view === 'library') state.current = renderLibraryView(viewRoot, { state });
  else if (state.view === 'hardware') state.current = renderHardwareView(viewRoot, { state });
  else if (state.view === 'settings') state.current = renderSettingsView(viewRoot, { state });
}

// ---------- Приложение ----------
app.navigate = navigate;
app.setMeshStats = updateMeshStats;
app.setFps = (fps) => {
  const elx = statusBar.querySelector('#stFps');
  if (elx) elx.innerHTML = `<b>${fps}</b> fps`;
};
app.openEditor = (mesh, name, opts = {}) => {
  state.mesh = mesh;
  state.meshName = name || 'Скан';
  navigate('editor');
};
app.saveScanDialog = async (mesh, suggestedName, extra = {}) => {
  const name = await promptDialog('Сохранить в библиотеку', 'Имя скана', suggestedName || 'Скан');
  if (name == null) return;
  let thumbnail = null;
  const vp = state.editorViewport || state.scanViewport;
  if (vp?.screenshot) thumbnail = vp.screenshot(360);
  try {
    const { scan } = await api.saveScan({
      name,
      params: extra.params || null,
      stats: { vertices: mesh.positions.length / 3, triangles: mesh.indices.length / 3 },
      thumbnail,
      mesh,
    });
    toast(`«${scan.name}» сохранён в библиотеку`, 'ok');
  } catch (err) {
    toast('Не удалось сохранить: ' + err.message, 'err');
  }
};

// ---------- Перетаскивание файлов ----------
const dropVeil = document.getElementById('dropVeil');
document.getElementById('dropIcon').innerHTML = icon('FileUp', 40);
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropVeil.classList.add('show');
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth--;
  if (dragDepth <= 0) { dragDepth = 0; dropVeil.classList.remove('show'); }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropVeil.classList.remove('show');
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  try {
    const mesh = await importFile(f);
    toast(`${f.name} загружен`, 'ok');
    app.openEditor(mesh, f.name.replace(/\.[^.]+$/, ''));
  } catch (err) {
    toast('Не удалось открыть файл: ' + err.message, 'err');
  }
});

// ---------- Запуск ----------
buildSidebar();
buildTopbar();
buildStatusbar();
connectWS();

// Определяем, есть ли реальный сканер — для бейджа устройства
api.devices().then((r) => {
  const ready = r.backends.filter((b) => b.status === 'ready' && b.id !== 'demo');
  if (r.devices.length && ready.length) {
    state.backendLabel = ready[0].name;
    const chip = document.getElementById('deviceChip');
    const nav = document.getElementById('navDeviceState');
    if (chip) chip.innerHTML = `<span class="dot ok"></span>${icon('Usb', 14)} <b>${r.devices[0].hint}</b>`;
    if (nav) nav.innerHTML = `<span class="dot ok"></span><span>Сканер: ${r.devices[0].hint}</span>`;
    const sb = statusBar.querySelectorAll('.st');
    if (sb.length) sb[sb.length - 1].innerHTML = `сервер: <b>${ready[0].name}</b>`;
  } else if (r.devices.length) {
    const nav = document.getElementById('navDeviceState');
    if (nav) nav.innerHTML = `<span class="dot busy"></span><span>Сканер найден — нужна библиотека</span>`;
  }
}).catch(() => { /* сервер мог быть ещё не готов */ });

onScanEvent((msg) => {
  if (msg.type === 'ws-close') {
    const nav = document.getElementById('navDeviceState');
    if (nav) nav.innerHTML = `<span class="dot err"></span><span>Сервер отключён</span>`;
  }
});

navigate('scan');

// Перерисовка оболочки при смене темы
subscribe(() => {
  buildTopbar();
  state.scanViewport?.applyTheme?.();
  state.editorViewport?.applyTheme?.();
});
