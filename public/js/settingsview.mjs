// Настройки: тема, акцент, интерфейс, единицы, экспорт/импорт.

import { icon, el } from './icons.mjs';
import { card, sliderField, toggleRow, segmented, toast, dialog } from './widgets.mjs';
import { THEMES, ACCENTS, get, set, exportSettings, importSettings, DEFAULTS } from './theme.mjs';
import { downloadJSON, api } from './api.mjs';
import { app } from './app.mjs';

export function renderSettingsView(root, { state }) {
  const page = el(`<div class="page fade-rise"><div class="page-inner">
    <h1 class="page-title">Настройки</h1>
    <p class="page-sub">Оформление и поведение студии. Всё хранится локально в браузере и переносится файлом.</p>
    <div id="themeCard"></div>
    <div id="accentCard"></div>
    <div id="uiCard"></div>
    <div id="dataCard"></div>
    <div id="appCard"></div>
  </div></div>`);
  root.appendChild(page);

  function draw() {
    const s = get();

    // Тема
    const tc = card('Тема', { ico: 'Palette' });
    const list = el(`<div class="theme-list"></div>`);
    for (const t of THEMES) {
      const item = el(`<button class="theme-item ${s.theme === t.id ? 'active' : ''}" data-theme-id="${t.id}">
        <div class="theme-preview" style="background:${t.swatch[0]}">
          <span style="position:absolute;left:10px;top:10px;width:34%;height:36px;border-radius:6px;background:${t.swatch[1]};border:1px solid rgba(128,128,128,.35)"></span>
          <span style="position:absolute;left:50%;top:16px;width:10px;height:10px;border-radius:50%;background:${s.accent}"></span>
          <span style="position:absolute;right:10px;bottom:8px;width:26%;height:4px;border-radius:2px;background:${t.swatch[2]};opacity:.7"></span>
        </div>
        <span class="theme-item-name">${t.name} · ${t.dark ? 'тёмная' : 'светлая'}</span>
      </button>`);
      item.addEventListener('click', () => { set({ theme: t.id }); draw(); refreshViewport(); });
      list.appendChild(item);
    }
    tc.appendChild(list);
    page.querySelector('#themeCard').innerHTML = '';
    page.querySelector('#themeCard').appendChild(tc);

    // Акцент
    const ac = card('Акцент — линия лазера', { ico: 'PenLine' });
    const sw = el(`<div class="swatches"></div>`);
    for (const a of ACCENTS) {
      const b = el(`<button class="swatch ${s.accent.toLowerCase() === a.id ? 'active' : ''}" title="${a.name}" style="background:${a.id}"></button>`);
      b.addEventListener('click', () => { set({ accent: a.id }); draw(); refreshViewport(); });
      sw.appendChild(b);
    }
    const custom = el(`<label class="swatch swatch-custom"><input type="text" id="accentHex" value="${s.accent}" maxlength="7"></label>`);
    sw.appendChild(custom);
    ac.appendChild(sw);
    ac.appendChild(el(`<p style="font-size:12px;color:var(--tx3);margin-top:10px">Цвет выделения, прогресса и лазерной линии сканера. Контраст текста на акценте подбирается автоматически.</p>`));
    page.querySelector('#accentCard').innerHTML = '';
    page.querySelector('#accentCard').appendChild(ac);

    // Интерфейс
    const uc = card('Интерфейс и порт', { ico: 'SlidersHorizontal' });
    const dens = el(`<div class="field"><div class="field-head"><span class="label">Плотность</span></div><div id="densSlot"></div></div>`);
    uc.appendChild(dens);
    dens.querySelector('#densSlot').appendChild(segmented({
      options: [{ value: 'cozy', label: 'Обычная' }, { value: 'compact', label: 'Компактная' }],
      value: s.density,
      onChange: (v) => { set({ density: v }); },
    }));
    uc.appendChild(sliderField({
      label: 'Размер точек облака', min: 1, max: 5, step: 0.2, value: s.pointSize,
      format: (v) => v.toFixed(1),
      onChange: (v) => { set({ pointSize: v }); refreshViewport(); },
    }));
    uc.appendChild(toggleRow({
      label: 'Сетка рабочего стола', value: s.grid,
      hint: 'линии на полу viewport и измерительная шкала',
      onChange: (v) => { set({ grid: v }); refreshViewport(); },
    }));
    const unitsField = el(`<div class="field"><div class="field-head"><span class="label">Единицы измерения</span></div><div id="unitsSlot"></div></div>`);
    uc.appendChild(unitsField);
    unitsField.querySelector('#unitsSlot').appendChild(segmented({
      options: [{ value: 'mm', label: 'Миллиметры' }, { value: 'cm', label: 'Сантиметры' }],
      value: s.units,
      onChange: (v) => { set({ units: v }); refreshViewport(); },
    }));
    page.querySelector('#uiCard').innerHTML = '';
    page.querySelector('#uiCard').appendChild(uc);

    // Данные
    const dc = card('Данные настроек', { ico: 'HardDrive' });
    const row = el(`<div class="row">
      <button class="btn" id="exportBtn">${icon('FileDown')}Экспорт файла</button>
      <button class="btn" id="importBtn">${icon('FileUp')}Импорт файла</button>
      <button class="btn btn-danger" id="resetBtn">${icon('RotateCcw')}Сбросить</button>
    </div>`);
    dc.appendChild(row);
    dc.appendChild(el(`<p style="font-size:12px;color:var(--tx3);margin-top:10px">Тема, акцент и параметры портативно переносятся между машинами одним файлом sense-studio-settings.json</p>`));
    page.querySelector('#dataCard').innerHTML = '';
    page.querySelector('#dataCard').appendChild(dc);

    row.querySelector('#exportBtn').addEventListener('click', () => {
      downloadJSON('sense-studio-settings.json', exportSettings());
    });
    row.querySelector('#importBtn').addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json';
      inp.addEventListener('change', async () => {
        try {
          importSettings(await inp.files[0].text());
          draw();
          refreshViewport();
          toast('Настройки применены', 'ok');
        } catch (err) {
          toast('Файл не похож на настройки студии', 'err');
        }
      });
      inp.click();
    });
    row.querySelector('#resetBtn').addEventListener('click', () => {
      set({ ...DEFAULTS });
      draw();
      refreshViewport();
      toast('Настройки сброшены', 'ok');
    });

    // Приложение: версия, сборка, остановка
    const apc = card('Приложение', { ico: 'Power' });
    const meta = el(`<p class="mono" style="font-size:12px;color:var(--tx3);margin:0 0 12px">загружаю…</p>`);
    apc.appendChild(meta);
    api.health().then((h) => {
      meta.textContent = `v${h.version} · сборка ${h.build?.shaShort || '—'} (${h.build?.source || '—'}) · Node ${h.node}`;
    }).catch(() => { meta.textContent = 'сервер недоступен'; });
    const stopRow = el(`<div class="row">
      <button class="btn btn-danger" id="quitBtn">${icon('Power')}Завершить работу студии</button>
    </div>`);
    apc.appendChild(stopRow);
    apc.appendChild(el(`<p style="font-size:12px;color:var(--tx3);margin-top:10px">Останавливает сервер студии: окно приложения на Windows закроется, в Linux процесс завершится. Библиотека сканов хранится на диске и не теряется.</p>`));
    page.querySelector('#appCard').innerHTML = '';
    page.querySelector('#appCard').appendChild(apc);
    stopRow.querySelector('#quitBtn').addEventListener('click', async () => {
      const ok = await dialog({
        title: 'Остановить студию?',
        text: 'Сервер завершит работу: активная съёмка остановится, окно приложения закроется. Сканы и настройки сохранены — они на диске.',
        actions: [
          { label: 'Отмена', value: false },
          { label: 'Остановить', value: true, kind: 'btn-danger', primary: true },
        ],
      });
      if (!ok) return;
      try { await api.quitApp(); } catch { /* сервер уже ушёл */ }
      document.body.appendChild(el(`<div class="dialog-veil"><div class="dialog" style="width:440px">
        <div class="dialog-title">Sense Studio остановлена</div>
        <div class="dialog-text">Сервер выключен. Эту вкладку можно закрыть; запустить студию заново можно ярлыком или установочным скриптом.</div>
        <div class="dialog-actions"><button class="btn" id="quitClose">Понятно</button></div>
      </div></div>`));
      const nav = document.getElementById('navDeviceState');
      if (nav) nav.innerHTML = `<span class="dot err"></span><span>Сервер остановлен</span>`;
      document.body.querySelector('#quitClose')?.addEventListener('click', () => window.close(), { once: true });
      window.close();
    });

    const hexInput = page.querySelector('#accentHex');
    hexInput.addEventListener('change', () => {
      const v = hexInput.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(v)) { set({ accent: v }); draw(); refreshViewport(); }
      else toast('Нужен цвет вида #rrggbb', 'err');
    });
  }

  function refreshViewport() {
    state.scanViewport?.applyTheme();
    state.editorViewport?.applyTheme();
  }

  draw();
  return { destroy() {} };
}
