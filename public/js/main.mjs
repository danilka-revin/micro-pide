// Точка входа: оболочка (сайдбар, топбар, статусбар), маршрутизация экранов,
// перетаскивание файлов, обновление с GitHub, связь с сервером.

import { icon, el } from './icons.mjs';
import { loadSettings, get as getSettings, set as setSettings, fmtNum, fmtLen, subscribe } from './theme.mjs';
import { api, connectWS, onScanEvent } from './api.mjs';
import { toast, promptDialog, dialog } from './widgets.mjs';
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
  updateAvailable: null, // результат /api/update/check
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
      <div class="brand-mark" title="Sense Studio">${icon('ScanLine', 16)}</div>
      <div class="brand-text">
        <div class="brand-name">Sense Studio</div>
        <div class="brand-sub">3D-сканер · редактор</div>
      </div>
    </div>
    <div class="nav-section-label">Рабочее пространство</div>
    <div id="navWorkspace"></div>
    <div class="nav-section-label">Прибор</div>
    <div id="navDevice"></div>
    <div class="nav-fill"></div>
    <button class="nav-row nav-update" id="navUpdateBtn" title="Обновление с GitHub (ветка main)">
      <span class="nav-ico">${icon('RefreshCw', 16)}</span>
      <span class="nav-update-label">Проверить обновления</span>
    </button>
    <div class="nav-foot">
      <div class="nav-device" id="navDeviceState" title="Статус сканера"><span class="dot"></span><span>Сканер: проверяю…</span></div>
      <div class="nav-version" id="navVersion">v0.2.0</div>
    </div>
  `;
  const ws = sidebar.querySelector('#navWorkspace');
  const dv = sidebar.querySelector('#navDevice');
  for (const [id, v] of Object.entries(VIEWS)) {
    const row = el(`<button class="nav-row ${state.view === id ? 'active' : ''}" data-nav="${id}" title="${v.title}">
      <span class="nav-ico">${icon(v.icon, 16)}</span><span>${v.title}</span>
    </button>`);
    row.addEventListener('click', () => navigate(id));
    (v.section === 'workspace' ? ws : dv).appendChild(row);
  }
  sidebar.querySelector('#navUpdateBtn').addEventListener('click', () => openUpdateDialog());
  paintUpdateBtn();
}

// ---------- Обновление с GitHub ----------
function paintUpdateBtn() {
  const btn = sidebar.querySelector('#navUpdateBtn');
  if (!btn) return;
  const label = btn.querySelector('.nav-update-label');
  const r = state.updateAvailable;
  btn.classList.toggle('attention', !!(r?.ok && r.updateAvailable));
  btn.classList.toggle('busy', !!(r && !r.ok));
  if (!r) label.textContent = 'Проверить обновления';
  else if (!r.ok) label.textContent = 'Обновление: сервер GitHub недоступен';
  else if (r.gitCheckout) label.textContent = 'Обновления: git-клон (git pull)';
  else if (r.updateAvailable) label.textContent = `Обновление готово · ${r.latest.shaShort}`;
  else label.textContent = `Актуальная версия · ${r.current.shaShort || '—'}`;
}

async function checkForUpdates({ silent = true } = {}) {
  try {
    const r = await api.updateCheck();
    const was = state.updateAvailable?.updateAvailable;
    state.updateAvailable = r;
    paintUpdateBtn();
    if (!silent && !r.ok) toast('GitHub недоступен: ' + r.error, 'err');
    if (!silent && r.ok && !r.updateAvailable) toast('У вас последняя версия · ' + (r.current.shaShort || ''), 'ok');
    if (r.ok && r.updateAvailable && !was && silent) {
      toast(`Новая версия на main: ${r.latest.shaShort} — «Обновить» в меню слева`, 'info', 5200);
    }
    return r;
  } catch (err) {
    state.updateAvailable = { ok: false, error: String(err.message || err), updateAvailable: false };
    paintUpdateBtn();
    return state.updateAvailable;
  }
}

async function openUpdateDialog() {
  const r = state.updateAvailable?.ok ? state.updateAvailable : await checkForUpdates({ silent: false });
  if (!r.ok) return;

  if (r.gitCheckout) {
    dialog({
      title: 'Это git-клон',
      text: 'Приложение запущено из git-каталога, кнопка установки отключена, чтобы не смешивать версии. Обновляйтесь через git pull — кнопка подхватит новый SHA автоматически.',
      actions: [{ label: 'Понятно', value: true, kind: 'btn-primary', primary: true }],
    });
    return;
  }

  const d = dialog({
    title: r.updateAvailable ? 'Доступно обновление' : 'Версия актуальна',
    text: r.updateAvailable
      ? `Установлен коммит ${r.current.shaShort || 'неизвестно'}, на main — ${r.latest.shaShort}. «Новой версией» считается любой новый коммит в main.`
      : `На main нет ничего новее установленной версии${r.current.shaShort ? ` (${r.current.shaShort})` : ''}.`,
    bodyHtml: `
      <div class="upd-meta">
        <div class="upd-row"><span>Установлено</span><b class="mono">${r.current.shaShort || '—'}</b><span class="muted">${r.current.source || ''}</span></div>
        <div class="upd-row"><span>На ветке main</span><b class="mono">${r.latest?.shaShort || '—'}</b><span class="muted">${r.latest?.committedAt ? new Date(r.latest.committedAt).toLocaleString('ru-RU') : ''}</span></div>
        ${r.latest?.message ? `<div class="upd-commit mono">${r.latest.message.replace(/</g, '&lt;')}</div>` : ''}
      </div>`,
    actions: r.updateAvailable
      ? [
          { label: 'Позже', value: false },
          { label: 'Скачать и установить', value: 'run', kind: 'btn-primary', primary: true },
        ]
      : [
          { label: 'Закрыть', value: false },
          { label: 'Проверить снова', value: 'recheck', primary: true },
        ],
  });
  const choice = await d;
  if (choice === 'recheck') { checkForUpdates({ silent: false }); return; }
  if (choice === 'run') runUpdateFlow(r);
}

async function runUpdateFlow(checkResult) {
  const start = await api.updateRun();
  if (!start.ok) { toast(start.error, 'err'); return; }
  const targetSha = checkResult.latest.sha;
  // Метка ожидания: страница перезагружается сама, как только сервер
  // поднимется на новой сборке — даже если оверлей закрыли раньше времени.
  try { localStorage.setItem('ss-pending-sha', targetSha); } catch { /* приватный режим */ }

  // Прогресс в отдельном оверлее
  const veil = el(`<div class="dialog-veil"><div class="dialog" style="width:520px">
    <div class="dialog-title">Обновление Sense Studio</div>
    <div class="dialog-text" id="updStage">Подготовка…</div>
    <div class="progress" style="margin-bottom:12px"><i id="updBar" style="width:8%"></i></div>
    <pre class="code upd-log mono" id="updLog"></pre>
    <div class="dialog-actions"><button class="btn" id="updClose" disabled>Ждите…</button></div>
  </div></div>`);
  document.body.appendChild(veil);
  const stageEl = veil.querySelector('#updStage');
  const barEl = veil.querySelector('#updBar');
  const logEl = veil.querySelector('#updLog');
  const closeBtn = veil.querySelector('#updClose');

  const STAGE_PCT = { 'проверка': 12, 'скачивание': 32, 'распаковка': 55, 'установка файлов': 72, 'зависимости': 90, 'перезапуск': 97 };
  const timer = setInterval(async () => {
    let st;
    try { st = await api.updateStatus(); } catch { return; }
    stageEl.textContent = 'Этап: ' + (st.stage || '…');
    barEl.style.width = (STAGE_PCT[st.stage] || 10) + '%';
    logEl.textContent = (st.log || []).join('\n');
    logEl.scrollTop = logEl.scrollHeight;
    if (!st.running) {
      clearInterval(timer);
      if (st.state === 'error') {
        try { localStorage.removeItem('ss-pending-sha'); } catch { /* нет */ }
        stageEl.textContent = 'Ошибка: ' + (st.error || '');
        closeBtn.disabled = false;
        closeBtn.textContent = 'Закрыть';
        closeBtn.addEventListener('click', () => veil.remove(), { once: true });
        return;
      }
      barEl.style.width = '100%';
      // Сервер перезапускается — ждём новую сборку и перезагружаемся сразу
      stageEl.textContent = st.targetShaShort
        ? `Сервер перезапускается — жду сборку ${st.targetShaShort}…`
        : 'Сервер перезапускается…';
      closeBtn.disabled = false;
      closeBtn.textContent = 'Скрыть';
      closeBtn.addEventListener('click', () => veil.remove(), { once: true });
      const waitTimer = setInterval(async () => {
        try {
          const h = await api.health();
          if (h.build?.sha === targetSha) {
            clearInterval(waitTimer);
            try { localStorage.removeItem('ss-pending-sha'); } catch { /* нет */ }
            stageEl.textContent = 'Готово — новая версия работает. Перезагружаю страницу…';
            setTimeout(() => location.reload(), 350);
          }
        } catch { /* сервер ещё поднимается */ }
      }, 700);
    }
  }, 900);
}

// Догоняющая перезагрузка: если оверлей обновления закрыли или страница
// осталась со старого сервера — перезагружаемся, как только сборка совпала.
(function pendingShaWatch() {
  let sha = null;
  try { sha = localStorage.getItem('ss-pending-sha'); } catch { /* нет */ }
  if (!sha) return;
  let stale = 0;
  const t = setInterval(async () => {
    let h;
    try { h = await api.health(); } catch { return; }
    if (h.build?.sha === sha) {
      clearInterval(t);
      try { localStorage.removeItem('ss-pending-sha'); } catch { /* нет */ }
      location.reload();
    } else if (++stale >= 4 && h.build?.sha) {
      // сервер поднялся на другой сборке — метка устарела
      clearInterval(t);
      try { localStorage.removeItem('ss-pending-sha'); } catch { /* нет */ }
    }
  }, 2000);
})();

// ---------- Топбар ----------
function buildTopbar() {
  topbar.innerHTML = `
    <div>
      <div class="topbar-title">${VIEWS[state.view].title}</div>
      <div class="topbar-sub" id="topbarSub"></div>
    </div>
    <span class="topbar-fill"></span>
    <span class="chip" id="deviceChip"><span class="dot"></span>${icon('Usb', 14)} <b>…</b></span>
    <button class="iconbtn" id="sidebarBtn" title="${getSettings().sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель до иконок'}">${icon('PanelLeft', 16)}</button>
    <button class="iconbtn" id="themeBtn" title="Светлая или тёмная тема">${icon(isDark() ? 'Sun' : 'Moon', 16)}</button>
    <button class="iconbtn" data-nav="settings" title="Настройки">${icon('Settings2', 16)}</button>
  `;
  topbar.querySelector('#sidebarBtn').addEventListener('click', () => {
    setSettings({ sidebarCollapsed: !getSettings().sidebarCollapsed });
  });
  topbar.querySelector('#themeBtn').addEventListener('click', () => {
    const order = ['graphite-dark', 'ink-dark', 'graphite-light', 'warm-light'];
    const cur = order.indexOf(getSettings().theme);
    setSettings({ theme: order[(cur + 1) % order.length] });
  });
  topbar.querySelector('[data-nav="settings"]').addEventListener('click', () => navigate('settings'));
  updateTopbarSub();
}

function isDark() {
  return ['graphite-dark', 'ink-dark'].includes(getSettings().theme);
}

const SUBS = {
  scan: 'живой облак точек и сессия съёмки',
  editor: 'выделение, правки поверхности, экспорт',
  library: 'сохранённые сканы на сервере студии',
  hardware: 'бэкенды, USB-устройства, установщики',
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
    <span class="st" id="stBuild">сборка: —</span>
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

// ---------- Индикатор сканера ----------
async function refreshDeviceBadge() {
  let r;
  try { r = await api.devices(); } catch { return; }
  const nav = document.getElementById('navDeviceState');
  const chip = document.getElementById('deviceChip');
  let dot = 'ok', label = 'демо-сканер';
  if (r.scannerReady) {
    label = r.scannerHint;
  } else if (r.scannerBlocker) {
    dot = 'busy';
    label = 'сканер есть — нужна библиотека';
  } else {
    dot = '';
    label = 'демо-сканер';
  }
  if (nav) nav.innerHTML = `<span class="dot ${dot}"></span><span>Сканер: ${label}</span>`;
  if (chip) chip.innerHTML = `<span class="dot ${dot}"></span>${icon('Usb', 14)} <b>${label}</b>`;
}

// ---------- Маршрутизация ----------
function navigate(id) {
  if (!VIEWS[id]) return;
  state.view = id;
  if (state.current?.destroy) state.current.destroy();
  state.current = null;
  viewRoot.innerHTML = '';
  sidebar.querySelectorAll('[data-nav]').forEach((r) => r.classList.toggle('active', r.dataset.nav === id));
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
app.refreshDeviceBadge = refreshDeviceBadge;
app.openEditor = (mesh, name) => {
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

// Версия и сборка в сайдбаре и статусбаре
api.health().then((h) => {
  const v = sidebar.querySelector('#navVersion');
  if (v) v.textContent = `v${h.version} · ${h.build?.shaShort || 'сборка —'} · офлайн`;
  const sb = statusBar.querySelector('#stBuild');
  if (sb) sb.innerHTML = `сборка: <b>${h.build?.shaShort || '—'}</b> (${h.build?.source || '—'})`;
}).catch(() => { /* сервер мог быть ещё не готов */ });

refreshDeviceBadge();
setInterval(refreshDeviceBadge, 12000);

checkForUpdates({ silent: true });
setInterval(() => checkForUpdates({ silent: true }), 5 * 60 * 1000);

onScanEvent((msg) => {
  if (msg.type === 'ws-close') {
    const nav = document.getElementById('navDeviceState');
    if (nav) nav.innerHTML = `<span class="dot err"></span><span>Сервер отключён — перезапустите студию</span>`;
  }
});

navigate('scan');

// Перерисовка оболочки при смене темы
subscribe(() => {
  buildTopbar();
  state.scanViewport?.applyTheme?.();
  state.editorViewport?.applyTheme?.();
});
