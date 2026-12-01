// Экран сканирования: живой облак точек, «камера глубины», параметры и запуск.

import { icon, el } from './icons.mjs';
import { Viewport } from './viewport.mjs';
import { api, onScanEvent } from './api.mjs';
import { toast, card, sliderField, selectField, toggleRow, segmented, statCell } from './widgets.mjs';
import * as theme from './theme.mjs';
import { bboxOf, volumeOf } from './meshtools.mjs';
import { app } from './app.mjs';

export function renderScanView(root, { state }) {
  const view = el(`<div class="scan-view fade-rise">
    <div class="vp-area">
      <div class="vp-toolbar">
        <button class="vp-chip active" data-mode="points">${icon('Scan', 14)}Облако</button>
        <button class="vp-chip" data-mode="solid">${icon('Layers', 14)}Поверхность</button>
        <button class="vp-chip" data-mode="texture">${icon('Paintbrush', 14)}Текстура</button>
        <span class="sep" style="width:1px;height:16px;background:var(--line2);margin:0 2px"></span>
        <button class="vp-chip" data-grid title="Сетка рабочего стола">${icon('Grid3x3', 14)}Сетка</button>
        <button class="vp-chip" data-frame title="Показать весь объект">${icon('Maximize', 14)}В кадр</button>
      </div>
      <div class="scan-laser" style="display:none" data-label="проход 1"></div>
    </div>
    <aside class="sidepanel">
      <div class="card depth-card">
        <div class="card-title">${icon('Camera')}<span>Камера глубины</span><span class="card-title-side" id="depthState" style="font-size:11px;color:var(--tx3);font-family:var(--mono)">ожидание</span></div>
        <div class="depth-canvas-wrap">
          <canvas id="depthCanvas" width="276" height="128"></canvas>
          <div class="depth-hint" id="depthHint">нет активной сессии</div>
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('SlidersHorizontal')}<span>Съёмка</span></div>
        <div id="objectSlot"></div>
        <div class="field" id="sourceField" style="display:none">
          <div class="field-head"><span class="label">Источник данных</span></div>
          <div id="sourceSlot"></div>
        </div>
        <div class="field">
          <div class="field-head"><span class="label">Качество</span></div>
          <div id="qualitySlot"></div>
        </div>
        <div id="fineTune"></div>
        <div class="row-between" style="margin-top:4px">
          <span class="label" style="margin:0">Ракурс объекта</span>
          <button class="btn btn-sm" id="reseed">${icon('RefreshCw')}Другой</button>
        </div>
        <div class="row" style="margin-top:6px">
          <span class="label" style="margin:0">Seed</span>
          <span class="field-value" id="seedValue">—</span>
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('Play')}<span>Сессия</span></div>
        <button class="btn btn-primary btn-lg btn-block" id="scanBtn">${icon('Scan')}Начать сканирование</button>
        <button class="btn btn-danger btn-lg btn-block" id="stopBtn" style="display:none;margin-top:8px">${icon('Square')}Остановить</button>
        <div id="progressBlock" style="display:none;margin-top:12px">
          <div class="phase-row" id="phaseRow"><span class="ico">${icon('LoaderCircle')}</span><span id="phaseText">Подготовка</span></div>
          <div class="progress" style="margin-top:8px"><i id="progressFill"></i></div>
          <div class="scan-metrics" style="margin-top:10px">
            <div class="scan-metric"><div class="k">Точек получено</div><div class="v" id="mPoints">0</div></div>
            <div class="scan-metric"><div class="k">Время</div><div class="v" id="mTime">0 с</div></div>
          </div>
        </div>
        <p style="font-size:12px;color:var(--tx3);margin-top:12px" id="sessionHint">Пробел — начать или остановить. В предпросмотре работает демонстрационный сканер, на машине со сканером — реальное устройство.</p>
      </div>
      <div class="card" id="resultCard" style="display:none">
        <div class="card-title">${icon('Package')}<span>Результат</span></div>
        <div class="stat-grid" id="resultStats"></div>
        <div class="stack" style="margin-top:12px">
          <button class="btn btn-primary btn-block" id="openEditorBtn">${icon('PenLine')}Открыть в редакторе</button>
          <button class="btn btn-block" id="saveBtn">${icon('Save')}Сохранить в библиотеку</button>
        </div>
      </div>
    </aside>
  </div>`);
  root.appendChild(view);

  const vpArea = view.querySelector('.vp-area');
  const vp = new Viewport(vpArea, theme);
  vp.setGridVisible(theme.get().grid);
  vp.setMode('points');
  vp.onFps((fps) => app.setFps(fps));
  vp.onCameraMove(() => {});

  state.scanViewport = vp;

  // ---------- Параметры ----------
  const params = state.scanParams || (state.scanParams = { object: 'vase', quality: 'standard', noise: null, holes: null, density: 1, texture: true, seed: null, backend: 'auto' });

  api.objects().then(({ objects }) => {
    const slot = view.querySelector('#objectSlot');
    slot.appendChild(selectField({
      label: 'Объект съёмки',
      options: objects.map((o) => ({ value: o.id, label: `${o.name} · ${o.height} мм` })),
      value: params.object,
      onChange: (v) => { params.object = v; },
    }));
  });

  // Источник данных: реальный Sense 2 (через pyrealsense2-мост) или демо-синтез
  const sessionHint = view.querySelector('#sessionHint');
  const HINT_DEMO = 'Пробел — начать или остановить. Демо-сканер синтезирует облако и меш по профилю объекта.';
  const HINT_REAL = 'Реальная съёмка Sense 2: держите камеру неподвижно, кнопка снимает вспышку ~2 с — медианное облако и 2.5D-меш с текстурой. Один снимок — одна сторона объекта.';
  function syncHint() { sessionHint.textContent = params.backend === 'auto' && realAvailable ? HINT_REAL : HINT_DEMO; }
  let realAvailable = false;
  api.devices().then((r) => {
    realAvailable = !!(r.captureReady && (r.devices || []).some((d) => d.backend === 'librealsense'));
    const slot = view.querySelector('#sourceSlot');
    view.querySelector('#sourceField').style.display = '';
    slot.appendChild(segmented({
      options: realAvailable
        ? [{ value: 'auto', label: 'Реальный сканер' }, { value: 'demo', label: 'Демо' }]
        : [{ value: 'demo', label: 'Демо' }],
      value: realAvailable ? params.backend : 'demo',
      onChange: (v) => { params.backend = v; syncHint(); },
    }));
    if (!realAvailable) params.backend = 'demo';
    syncHint();
  }).catch(() => syncHint());

  const qualityMaps = {
    draft: { noise: 0.85, holes: 11, density: 0.7 },
    standard: { noise: 0.42, holes: 5, density: 1 },
    high: { noise: 0.2, holes: 2, density: 1.45 },
  };
  view.querySelector('#qualitySlot').appendChild(segmented({
    options: [
      { value: 'draft', label: 'Черновое' },
      { value: 'standard', label: 'Стандарт' },
      { value: 'high', label: 'Высокое' },
    ],
    value: params.quality,
    onChange: (v) => {
      params.quality = v;
      const q = qualityMaps[v];
      params.noise = q.noise;
      params.holes = q.holes / 100;
      params.density = q.density;
      syncFine();
    },
  }));

  const fine = view.querySelector('#fineTune');
  function syncFine() {
    fine.innerHTML = '';
    fine.appendChild(sliderField({
      label: 'Шум датчика', min: 0, max: 2, step: 0.05, value: params.noise ?? 0.42,
      format: (v) => v.toFixed(2) + ' мм',
      onChange: (v) => { params.noise = v; },
    }));
    fine.appendChild(sliderField({
      label: 'Пропуски', min: 0, max: 25, step: 1, value: Math.round((params.holes ?? 0.05) * 100),
      format: (v) => v + ' %',
      onChange: (v) => { params.holes = v / 100; },
    }));
    fine.appendChild(sliderField({
      label: 'Плотность точек', min: 0.5, max: 1.6, step: 0.1, value: params.density ?? 1,
      format: (v) => '×' + v.toFixed(1),
      onChange: (v) => { params.density = v; },
    }));
    fine.appendChild(toggleRow({
      label: 'Захват текстуры', value: params.texture,
      hint: 'цвета вершин из RGB-камеры',
      onChange: (v) => { params.texture = v; },
    }));
  }
  syncFine();

  const seedValue = view.querySelector('#seedValue');
  const updateSeed = (s) => { params.seed = s; seedValue.textContent = s == null ? 'случайный' : '#' + s; };
  updateSeed(null);
  view.querySelector('#reseed').addEventListener('click', () => updateSeed(Math.floor(Math.random() * 1e6)));

  // ---------- Тулбар вида ----------
  view.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      view.querySelectorAll('[data-mode]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      vp.setMode(b.dataset.mode);
    });
  });
  view.querySelector('[data-grid]').addEventListener('click', (e) => {
    e.currentTarget.classList.toggle('active');
    vp.setGridVisible(e.currentTarget.classList.contains('active'));
  });
  view.querySelector('[data-grid]').classList.toggle('active', theme.get().grid);
  view.querySelector('[data-frame]').addEventListener('click', () => vp.frame());

  // ---------- Запуск ----------
  const scanBtn = view.querySelector('#scanBtn');
  const stopBtn = view.querySelector('#stopBtn');
  const progressBlock = view.querySelector('#progressBlock');
  const phaseText = view.querySelector('#phaseText');
  const phaseRow = view.querySelector('#phaseRow');
  const progressFill = view.querySelector('#progressFill');
  const mPoints = view.querySelector('#mPoints');
  const mTime = view.querySelector('#mTime');
  const resultCard = view.querySelector('#resultCard');
  const laser = view.querySelector('.scan-laser');
  const depthState = view.querySelector('#depthState');
  const depthHint = view.querySelector('#depthHint');
  let scanning = false;
  let result = null;
  let startTime = 0;
  let timerId = null;
  let silhouette = null;
  let realMode = false;
  let unsubscribe = null;

  function setPhase(label, spin = true) {
    phaseText.textContent = label;
    let holder = phaseRow.querySelector('.ico');
    if (!holder) {
      holder = document.createElement('span');
      holder.className = 'ico';
      phaseRow.prepend(holder);
    }
    holder.innerHTML = icon(spin ? 'LoaderCircle' : 'Check', 15);
  }

  function startScan() {
    if (scanning) return;
    const ok = api.sendWS({ type: 'scan-start', params: { ...params } });
    if (!ok) {
      toast('Нет связи с сервером сканирования', 'err');
      return;
    }
    result = null;
    resultCard.style.display = 'none';
    scanning = true;
    startTime = performance.now();
    vp.clearPoints();
    vp.setMode('points');
    progressBlock.style.display = '';
    scanBtn.style.display = 'none';
    stopBtn.style.display = '';
    laser.style.display = 'none'; // появится по scan-started (только демо-режим с силуэтом)
    laser.dataset.label = 'проход 1';
    depthHint.style.display = 'none';
    depthState.textContent = 'подготовка';
    setPhase('Подготовка сканера');
    progressFill.style.width = '2%';
    timerId = setInterval(() => {
      mTime.textContent = Math.round((performance.now() - startTime) / 1000) + ' с';
      drawDepth();
    }, 500);
    mTime.textContent = '0 с';
  }

  function stopScan() {
    if (!scanning) return;
    api.sendWS({ type: 'scan-stop' });
    finishScan('Сканирование остановлено', false);
  }

  function finishScan(message, ok = true) {
    scanning = false;
    clearInterval(timerId);
    scanBtn.style.display = '';
    stopBtn.style.display = 'none';
    laser.style.display = 'none';
    depthState.textContent = ok ? 'готово' : 'остановлено';
    if (ok) { depthHint.style.display = ''; depthHint.textContent = ''; depthHint.style.opacity = 0; }
    if (!ok) {
      depthHint.style.display = '';
      depthHint.textContent = 'нет активной сессии';
      depthHint.style.opacity = '';
    }
    if (message) toast(message, ok ? 'ok' : 'info');
  }

  scanBtn.addEventListener('click', startScan);
  stopBtn.addEventListener('click', stopScan);
  view.querySelector('#openEditorBtn').addEventListener('click', () => {
    if (result) app.openEditor(result.mesh, result.name);
  });
  view.querySelector('#saveBtn').addEventListener('click', () => {
    if (!result) return;
    app.saveScanDialog(result.mesh, result.name, { params: { ...params } });
  });

  const keyHandler = (e) => {
    if (e.code === 'Space' && !e.target.closest('input, select, textarea, button')) {
      e.preventDefault();
      scanning ? stopScan() : startScan();
    }
  };
  document.addEventListener('keydown', keyHandler);

  // ---------- События сканера ----------
  const onPoints = ({ positions, colors }) => vp.appendPoints(positions, colors);

  const handler = (msg) => {
    switch (msg.type) {
      case 'scan-fallback':
        toast('Реальная съёмка недоступна: ' + (msg.reason || 'мост не готов') + ' — работает демо-сканер', 'info', 5200);
        break;
      case 'scan-started':
        silhouette = msg.silhouette;
        realMode = msg.mode === 'real';
        if (!realMode) {
          laser.style.display = '';
          laser.dataset.label = 'проход 1';
        }
        depthState.textContent = msg.mode === 'real' ? 'съёмка · ' + (msg.device || 'RealSense') : 'съёмка';
        mPoints.textContent = '0';
        drawDepth(true);
        break;
      case 'scan-phase':
        setPhase(msg.label);
        if (msg.pass) laser.dataset.label = `проход ${msg.pass}/${msg.passes}`;
        break;
      case 'scan-points':
        onPoints(msg);
        mPoints.textContent = theme.fmtNum((vp._cloudCount || 0));
        break;
      case 'scan-progress': {
        progressFill.style.width = Math.round(msg.progress * 100) + '%';
        if (msg.frames) { lastFrames = { f: msg.frames, t: msg.total }; setPhase(`Съёмка — кадр ${msg.frames} из ${msg.total}`, true); }
        else { lastFrames = null; setPhase('Обработка облака точек', true); }
        if (!realMode) {
          const h = (silhouette ? silhouette.height : 180) * msg.progress;
          const sp = vp.worldToScreen({ x: 0, y: h, z: 0 });
          if (sp) laser.style.top = Math.max(0, Math.min(vpArea.clientHeight - 2, sp.y)) + 'px';
        }
        drawDepth();
        break;
      }
      case 'scan-mesh-meta':
        setPhase('Построение меша', true);
        break;
      case 'scan-mesh': {
        result = { mesh: { positions: msg.positions, colors: msg.colors, indices: msg.indices }, name: 'Скан ' + new Date().toLocaleDateString('ru-RU') };
        vp.setMesh(result.mesh, { autoFrame: false });
        break;
      }
      case 'scan-done': {
        progressFill.style.width = '100%';
        setPhase('Готово', false);
        finishScan('Сканирование завершено', true);
        if (result) {
          const bb = bboxOf(result.mesh);
          view.querySelector('#resultStats').innerHTML =
            statCell('Вершины', theme.fmtNum(result.mesh.positions.length / 3)) +
            statCell('Треугольники', theme.fmtNum(result.mesh.indices.length / 3)) +
            statCell('Габариты', `${theme.fmtLen(bb.size[0])} × ${theme.fmtLen(bb.size[2])}`) +
            statCell('Объём', volumeOf(result.mesh).toFixed(2) + ' см³');
          resultCard.style.display = '';
          vp.setMode('solid');
          vp.frame();
          view.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('active', x.dataset.mode === 'solid'));
        }
        break;
      }
      case 'scan-stopped':
        finishScan(null, false);
        break;
      case 'scan-error':
        finishScan('Ошибка сканера: ' + (msg.message || ''), false);
        break;
    }
  };
  unsubscribe = onScanEvent(handler);

  // ---------- Камера глубины ----------
  const dc = view.querySelector('#depthCanvas');
  const dctx = dc.getContext('2d');
  let lastDrawSeed = 0;
  let lastFrames = null;
  function drawDepth(force = false) {
    const w = dc.width, h = dc.height;
    if (!scanning) return;
    if (!silhouette) { drawDepthReal(w, h); return; }
    const t = performance.now();
    if (!force && t - lastDrawSeed < 120) return;
    lastDrawSeed = t;
    const css = getComputedStyle(document.documentElement);
    const bg = css.getPropertyValue('--vp').trim() || '#101011';
    const line = css.getPropertyValue('--accent').trim() || '#3ec9b6';
    const tx3 = css.getPropertyValue('--tx3').trim() || '#85858b';
    dctx.fillStyle = bg;
    dctx.fillRect(0, 0, w, h);
    // шум датчика
    dctx.fillStyle = tx3;
    dctx.globalAlpha = 0.16;
    for (let i = 0; i < 130; i++) {
      dctx.fillRect(Math.random() * w, Math.random() * h, 1.2, 1.2);
    }
    dctx.globalAlpha = 1;
    // силуэт: профиль (радиусы) → зеркальная «тень»
    const radii = silhouette.radii;
    const H = silhouette.height;
    const maxR = Math.max(...radii) * 1.15;
    const scaleY = (h - 16) / H;
    const cx = w / 2;
    dctx.beginPath();
    for (let i = 0; i < radii.length; i++) {
      const y = h - 8 - (i / (radii.length - 1)) * H * scaleY;
      const x = cx + (radii[i] / maxR) * (w * 0.38);
      i === 0 ? dctx.moveTo(x, y) : dctx.lineTo(x, y);
    }
    for (let i = radii.length - 1; i >= 0; i--) {
      const y = h - 8 - (i / (radii.length - 1)) * H * scaleY;
      const x = cx - (radii[i] / maxR) * (w * 0.38);
      dctx.lineTo(x, y);
    }
    dctx.closePath();
    dctx.fillStyle = 'rgba(160,160,170,0.25)';
    dctx.fill();
    dctx.strokeStyle = tx3;
    dctx.globalAlpha = 0.7;
    dctx.stroke();
    dctx.globalAlpha = 1;
    // линия сканирования по текущей высоте
    const prog = parseFloat(progressFill.style.width) / 100 || 0;
    const ly = h - 8 - prog * H * scaleY;
    dctx.strokeStyle = line;
    dctx.lineWidth = 1.6;
    dctx.beginPath();
    dctx.moveTo(6, ly);
    dctx.lineTo(w - 6, ly);
    dctx.stroke();
    dctx.lineWidth = 1;
    dctx.fillStyle = line;
    dctx.font = '10px ' + css.getPropertyValue('--mono');
    dctx.fillText(Math.round(prog * H) + ' мм', 8, ly - 4);
  }

  // Карточка глубины в реальном режиме: шум датчика + линия прогресса вспышки
  function drawDepthReal(w, h) {
    const t = performance.now();
    if (!force && t - lastDrawSeed < 120) return;
    lastDrawSeed = t;
    const css = getComputedStyle(document.documentElement);
    const bg = css.getPropertyValue('--vp').trim() || '#101011';
    const line = css.getPropertyValue('--accent').trim() || '#3ec9b6';
    const tx3 = css.getPropertyValue('--tx3').trim() || '#85858b';
    dctx.fillStyle = bg;
    dctx.fillRect(0, 0, w, h);
    dctx.fillStyle = tx3;
    dctx.globalAlpha = 0.14;
    for (let i = 0; i < 150; i++) dctx.fillRect(Math.random() * w, Math.random() * h, 1.2, 1.2);
    dctx.globalAlpha = 1;
    const prog = parseFloat(progressFill.style.width) / 100 || 0;
    const ly = 10 + prog * (h - 20);
    dctx.strokeStyle = line;
    dctx.lineWidth = 1.6;
    dctx.beginPath();
    dctx.moveTo(6, ly);
    dctx.lineTo(w - 6, ly);
    dctx.stroke();
    dctx.lineWidth = 1;
    dctx.fillStyle = line;
    dctx.font = '10px ' + css.getPropertyValue('--mono');
    const label = lastFrames ? `кадр ${lastFrames.f}/${lastFrames.t}` : 'приём кадров';
    dctx.fillText(label, 8, ly - 4);
  }

  // ---------- Очистка ----------
  return {
    destroy() {
      document.removeEventListener('keydown', keyHandler);
      if (scanning) api.sendWS({ type: 'scan-stop' });
      unsubscribe?.();
      clearInterval(timerId);
      vp.dispose();
      state.scanViewport = null;
    },
  };
}
