// Библиотека сканов: превью, поиск, открытие, экспорт, удаление.

import { icon, el } from './icons.mjs';
import { api } from './api.mjs';
import { toast, confirmDialog, promptDialog, selectField } from './widgets.mjs';
import { fmtNum } from './theme.mjs';
import { app } from './app.mjs';

export function renderLibraryView(root, { state }) {
  const page = el(`<div class="page fade-rise"><div class="page-inner">
    <h1 class="page-title">Библиотека сканов</h1>
    <p class="page-sub">Сессии сохраняются на сервере студии, рядом с ней же лежат мешы. Открывайте, экспортируйте, удаляйте.</p>
    <div class="lib-toolbar">
      <input class="text-input" id="searchInput" placeholder="Поиск по имени" style="max-width:260px">
      <div id="sortSlot" style="width:200px"></div>
      <span style="flex:1"></span>
      <button class="btn" id="importBtn">${icon('FileUp')}Импорт файла</button>
    </div>
    <div id="libGrid" class="lib-grid"></div>
    <div id="libEmpty"></div>
    <input type="file" id="fileInput" accept=".stl,.obj,.ply,.smesh" style="display:none">
  </div></div>`);
  root.appendChild(page);

  let scans = [];
  let sort = 'new';

  page.querySelector('#sortSlot').appendChild(selectField({
    options: [
      { value: 'new', label: 'Сначала новые' },
      { value: 'old', label: 'Сначала старые' },
      { value: 'name', label: 'По имени' },
    ],
    value: sort,
    onChange: (v) => { sort = v; draw(); },
  }));

  const fileInput = page.querySelector('#fileInput');
  page.querySelector('#importBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    if (!f) return;
    try {
      const { importFile } = await import('./meshtools.mjs');
      const mesh = await importFile(f);
      toast(`${f.name} загружен`, 'ok');
      app.openEditor(mesh, f.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      toast('Не удалось открыть файл: ' + err.message, 'err');
    }
    fileInput.value = '';
  });

  async function load() {
    try {
      scans = (await api.scans()).scans;
    } catch (err) {
      toast('Не удалось загрузить библиотеку: ' + err.message, 'err');
      scans = [];
    }
    draw();
  }

  function draw() {
    const q = page.querySelector('#searchInput').value.trim().toLowerCase();
    let list = scans.filter((s) => !q || (s.name || '').toLowerCase().includes(q));
    if (sort === 'name') list = [...list].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ru'));
    else if (sort === 'old') list = [...list].sort((a, b) => (a.created || '').localeCompare(b.created || ''));
    else list = [...list].sort((a, b) => (b.created || '').localeCompare(a.created || ''));

    const grid = page.querySelector('#libGrid');
    const emptyBox = page.querySelector('#libEmpty');
    grid.innerHTML = '';
    emptyBox.innerHTML = '';

    if (!list.length) {
      emptyBox.innerHTML = `<div class="empty">
        <span class="ico">${scans.length ? icon('Search') : icon('Package')}</span>
        <div class="empty-title">${scans.length ? 'Ничего не найдено' : 'Здесь пока пусто'}</div>
        <div class="empty-sub">${scans.length ? 'Попробуйте другой запрос' : 'Отсканируйте объект или импортируйте готовый меш — сканы с превью появятся здесь'}</div>
        ${scans.length ? '' : `<button class="btn btn-primary" id="emptyScanBtn">${icon('Scan')}К сканеру</button>`}
      </div>`;
      emptyBox.querySelector('#emptyScanBtn')?.addEventListener('click', () => app.navigate('scan'));
      return;
    }

    for (const s of list) {
      const date = s.created ? new Date(s.created).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      const card = el(`<div class="lib-card">
        <div class="lib-thumb">${s.thumbnail ? `<img src="${s.thumbnail}" alt="">` : icon('Box', 28)}</div>
        <div class="lib-body">
          <div class="lib-name" title="${s.name}">${s.name}</div>
          <div class="lib-meta">${fmtNum(s.stats?.vertices || 0)} верш · ${fmtNum(s.stats?.triangles || 0)} трег · ${date}</div>
          <div class="lib-actions">
            <button class="btn btn-sm btn-primary" data-open>${icon('PenLine')}Открыть</button>
            <button class="iconbtn" data-export title="Скачать STL">${icon('FileDown')}</button>
            <button class="iconbtn" data-rename title="Переименовать">${icon('PenLine')}</button>
            <button class="iconbtn" data-delete title="Удалить" style="color:var(--err)">${icon('Trash2')}</button>
          </div>
        </div>
      </div>`);
      card.querySelector('[data-open]').addEventListener('click', async () => {
        try {
          const mesh = await api.loadMesh(s.id);
          app.openEditor(mesh, s.name);
        } catch (err) { toast(err.message, 'err'); }
      });
      card.querySelector('[data-export]').addEventListener('click', async () => {
        try {
          const mesh = await api.loadMesh(s.id);
          const { exportMesh } = await import('./meshtools.mjs');
          exportMesh(mesh, 'stl', s.name);
        } catch (err) { toast(err.message, 'err'); }
      });
      card.querySelector('[data-rename]').addEventListener('click', async () => {
        const name = await promptDialog('Переименовать скан', 'Новое имя', s.name);
        if (name == null) return;
        try {
          await api.renameScan(s.id, name);
          s.name = name;
          draw();
          toast('Имя обновлено', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
      card.querySelector('[data-delete]').addEventListener('click', async () => {
        const ok = await confirmDialog('Удалить скан?', `«${s.name}» будет удалён вместе с мешем. Действие необратимо.`, { danger: true });
        if (!ok) return;
        try {
          await api.deleteScan(s.id);
          scans = scans.filter((x) => x.id !== s.id);
          draw();
          toast('Скан удалён', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
      grid.appendChild(card);
    }
  }

  page.querySelector('#searchInput').addEventListener('input', draw);
  load();

  return { destroy() {} };
}
