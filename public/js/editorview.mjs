// Редактор меша: инструменты выделения и правки, undo/redo, экспорт.

import { icon, el } from './icons.mjs';
import { Viewport } from './viewport.mjs';
import { toast, card, sliderField, selectField, keycap, statCell, confirmDialog } from './widgets.mjs';
import * as theme from './theme.mjs';
import { app } from './app.mjs';
import * as MT from './meshtools.mjs';

const TOOLS = {
  orbit: { icon: 'MousePointer2', label: 'Обзор', key: 'V' },
  brush: { icon: 'Brush', label: 'Кисть выделения', key: 'B' },
  rect: { icon: 'Crop', label: 'Рамка выделения', key: 'R' },
  move: { icon: 'Move', label: 'Перемещение выделенного', key: 'M' },
  ruler: { icon: 'Ruler', label: 'Линейка — два щелчка по поверхности', key: 'L' },
};

export function renderEditorView(root, { state }) {
  if (!state.mesh) {
    const empty = el(`<div class="page"><div class="page-inner">
      <div class="empty" style="padding-top:120px">
        <span class="ico">${icon('Box')}</span>
        <div class="empty-title">Редактор пуст</div>
        <div class="empty-sub">Отсканируйте объект, откройте скан из библиотеки или перетащите файл OBJ, STL или PLY в окно</div>
        <button class="btn btn-primary" id="goScan">${icon('Scan')}К сканеру</button>
        <button class="btn" id="goLib" style="margin-left:8px">${icon('FolderOpen')}Библиотека</button>
      </div>
    </div></div>`);
    root.appendChild(empty);
    empty.querySelector('#goScan').addEventListener('click', () => app.navigate('scan'));
    empty.querySelector('#goLib').addEventListener('click', () => app.navigate('library'));
    app.setMeshStats(null);
    return { destroy() {} };
  }

  const view = el(`<div class="editor-view fade-rise">
    <div class="tool-rail" id="toolRail"></div>
    <div class="vp-area">
      <div class="vp-toolbar">
        <button class="vp-chip" data-mode="points">${icon('Scan', 14)}Точки</button>
        <button class="vp-chip" data-mode="wire">${icon('Grid3x3', 14)}Каркас</button>
        <button class="vp-chip active" data-mode="solid">${icon('Layers', 14)}Поверхность</button>
        <button class="vp-chip" data-mode="texture">${icon('Paintbrush', 14)}Текстура</button>
        <span style="width:1px;height:16px;background:var(--line2);margin:0 2px"></span>
        <button class="vp-chip" data-wire title="Каркас поверх">${icon('Spline', 14)}Сетка поверх</button>
        <button class="vp-chip active" data-grid title="Сетка рабочего стола">${icon('Grid3x3', 14)}Стол</button>
        <button class="vp-chip" data-frame title="Показать весь объект (F)">${icon('Maximize', 14)}В кадр</button>
      </div>
    </div>
    <aside class="sidepanel">
      <div class="card">
        <div class="card-title">${icon('Box')}<span>Сцена</span>
          <span class="card-title-side"><button class="iconbtn" id="renameBtn" title="Переименовать">${icon('PenLine')}</button></span>
        </div>
        <input class="text-input" id="nameInput" value="${(state.meshName || 'Скан').replace(/"/g, '&quot;')}">
        <div class="stat-grid" id="meshStats" style="margin-top:10px"></div>
        <div class="row" style="margin-top:10px">
          <button class="iconbtn" id="undoBtn" title="Отменить (Ctrl+Z)">${icon('Undo2')}</button>
          <button class="iconbtn" id="redoBtn" title="Вернуть (Ctrl+Y)">${icon('Redo2')}</button>
          <span class="fill" style="flex:1"></span>
          <span class="field-value" id="selInfo"></span>
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('Wand2')}<span>Выделение</span></div>
        <div id="toolParams"></div>
        <div class="row" style="gap:6px;margin-top:10px">
          <button class="btn btn-sm" id="growBtn" title="Расширить">${icon('Plus')}Расширить</button>
          <button class="btn btn-sm" id="shrinkBtn" title="Сузить">${icon('Minus')}Сузить</button>
          <button class="btn btn-sm" id="invertBtn">Инверт</button>
          <button class="btn btn-sm" id="clearSelBtn">${icon('Ban')}Снять</button>
        </div>
        <button class="btn btn-danger btn-block" id="deleteBtn" style="margin-top:8px">${icon('Trash2')}Удалить выделенное</button>
      </div>
      <div class="card">
        <div class="card-title">${icon('Wrench')}<span>Правки</span></div>
        <div class="op-list">
          <div class="op-row" id="opSmoothRow"></div>
          <button class="btn" id="fillHolesBtn">${icon('CircleDot')}Заплатить дыры <span class="field-value" id="holesCount"></span></button>
          <div class="op-row" id="opCleanupRow"></div>
          <div class="op-row" id="opDecimateRow"></div>
          <button class="btn" id="weldBtn">${icon('Combine')}Сварить дубли вершин</button>
          <button class="btn" id="centerBtn">${icon('Axis3d')}Центрировать и на стол</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('FileDown')}<span>Экспорт</span></div>
        <div class="field"><div id="fmtSlot"></div></div>
        <button class="btn btn-primary btn-block" id="exportBtn">${icon('Download')}Скачать файл</button>
        <button class="btn btn-block" id="saveLibBtn" style="margin-top:8px">${icon('Save')}Сохранить в библиотеку</button>
      </div>
    </aside>
  </div>`);
  root.appendChild(view);

  const vpArea = view.querySelector('.vp-area');
  const vp = new Viewport(vpArea, theme);
  vp.setGridVisible(theme.get().grid);
  vp.onFps((fps) => app.setFps(fps));
  state.editorViewport = vp;

  let mesh = state.mesh;
  let meshName = state.meshName || 'Скан';
  let selection = new Uint8Array(mesh.positions.length / 3);
  let tool = 'orbit';
  let brushRadius = 26;
  let decimateRatio = 0.5;
  let cleanupMin = 60;
  let smoothIters = 2;
  let smoothLambda = 0.55;
  let fmt = 'stl';
  const undoStack = [];
  const redoStack = [];
  const MAX_UNDO = 12;

  // ---------- Первичный показ ----------
  vp.setMesh(mesh, { autoFrame: true });
  if (mesh.colors) {
    vp.setMode('texture');
    view.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('active', x.dataset.mode === 'texture'));
  } else vp.setMode('solid');
  app.setMeshStats(mesh);
  updateStats();
  updateSelUI();

  // ---------- Undo ----------
  function snapshot() {
    undoStack.push(MT.cloneMesh(mesh));
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack.length = 0;
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(MT.cloneMesh(mesh));
    mesh = undoStack.pop();
    state.mesh = mesh;
    commitMesh(false);
    toast('Действие отменено', 'info', 1600);
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(MT.cloneMesh(mesh));
    mesh = redoStack.pop();
    state.mesh = mesh;
    commitMesh(false);
  }
  function commitMesh(reframe = false) {
    vp.updateMeshGeometry(mesh);
    if (reframe) vp.frame();
    selection = new Uint8Array(mesh.positions.length / 3);
    vp.clearSelection();
    updateStats();
    updateSelUI();
    app.setMeshStats(mesh);
  }

  function updateStats() {
    const bb = MT.bboxOf(mesh);
    const holes = MT.boundaryLoops(mesh.indices).length;
    view.querySelector('#meshStats').innerHTML =
      statCell('Вершины', theme.fmtNum(mesh.positions.length / 3)) +
      statCell('Треугольники', theme.fmtNum(mesh.indices.length / 3)) +
      statCell('Дыры', theme.fmtNum(holes)) +
      statCell('Детали', theme.fmtNum(MT.componentCount(mesh))) +
      statCell('Высота', theme.fmtLen(bb.size[1])) +
      statCell('Объём', MT.volumeOf(mesh).toFixed(1) + ' см³');
    view.querySelector('#holesCount').textContent = holes ? holes : '0';
  }

  function updateSelUI() {
    const n = MT.selectionCount(selection);
    view.querySelector('#selInfo').textContent = n ? `выбрано ${theme.fmtNum(n)} верш.` : '';
    view.querySelector('#deleteBtn').disabled = !n;
    const hasSel = n > 0;
    for (const id of ['growBtn', 'shrinkBtn', 'invertBtn', 'clearSelBtn']) {
      view.querySelector('#' + id).disabled = !hasSel && id !== 'clearSelBtn' && id !== 'invertBtn';
    }
  }

  // ---------- Рельс инструментов ----------
  const rail = view.querySelector('#toolRail');
  function buildRail() {
    rail.innerHTML = '';
    for (const [id, t] of Object.entries(TOOLS)) {
      const b = el(`<button class="tool-btn ${tool === id ? 'active' : ''}" data-tool="${id}">
        ${icon(t.icon, 16)}
        <span class="tool-tip">${t.label} ${keycap(t.key)}</span>
      </button>`);
      b.addEventListener('click', () => setTool(id));
      rail.appendChild(b);
    }
    rail.appendChild(el(`<div class="tool-sep"></div>`));
    const del = el(`<button class="tool-btn" title="Удалить выделенное">${icon('Trash2', 16)}<span class="tool-tip">Удалить выделенное ${keycap('Del')}</span></button>`);
    del.addEventListener('click', deleteSelection);
    const inv = el(`<button class="tool-btn" title="Инвертировать выделение">${icon('Contrast', 16)}<span class="tool-tip">Инвертировать ${keycap('I')}</span></button>`);
    inv.addEventListener('click', invertSel);
    const frame = el(`<button class="tool-btn" title="Показать весь объект">${icon('Maximize', 16)}<span class="tool-tip">В кадр ${keycap('F')}</span></button>`);
    frame.addEventListener('click', () => vp.frame());
    rail.append(del, inv, frame);
  }
  function setTool(id) {
    tool = id;
    buildRail();
    renderToolParams();
    vpArea.style.cursor = id === 'orbit' ? '' : id === 'brush' ? 'none' : 'crosshair';
    if (id !== 'ruler') { vp.setRuler(null, null); }
    if (id === 'move' && !MT.selectionCount(selection)) toast('Сначала выделите вершины кистью или рамкой', 'info');
  }
  buildRail();

  function renderToolParams() {
    const slot = view.querySelector('#toolParams');
    slot.innerHTML = '';
    if (tool === 'brush') {
      slot.appendChild(sliderField({
        label: 'Радиус кисти', min: 8, max: 90, step: 2, value: brushRadius,
        format: (v) => v + ' px',
        onChange: (v) => { brushRadius = v; },
      }));
    } else if (tool === 'move') {
      slot.innerHTML = `<p style="font-size:12px;color:var(--tx3)">Тяните выделенное указателем — сдвиг в плоскости экрана. Точные значения — ниже.</p>`;
    } else if (tool === 'ruler') {
      slot.innerHTML = `<p style="font-size:12px;color:var(--tx3)">Сделайте два щелчка по поверхности. ${keycap('Esc')} — убрать линейку.</p>`;
    } else {
      slot.innerHTML = `<p style="font-size:12px;color:var(--tx3)">Выберите инструмент на панели слева: кисть, рамка, перемещение или линейка.</p>`;
    }
  }
  renderToolParams();

  // ---------- Указатель ----------
  const brushCursor = el(`<div class="brush-cursor"></div>`);
  vpArea.appendChild(brushCursor);
  const selRect = el(`<div class="sel-rect"></div>`);
  vpArea.appendChild(selRect);

  let dragging = false;
  let dragStart = null;
  let moveAnchor = null;
  let lastPt = null;
  let moveBase = null;

  vpArea.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.vp-toolbar')) return;
    const x = e.clientX, y = e.clientY;
    if (tool === 'brush') {
      dragging = true;
      vpArea.setPointerCapture(e.pointerId);
      paintBrush(x, y, e.shiftKey);
    } else if (tool === 'rect') {
      dragging = true;
      dragStart = { x, y };
      vpArea.setPointerCapture(e.pointerId);
      selRect.style.display = '';
      updateRect(x, y);
    } else if (tool === 'move') {
      if (!MT.selectionCount(selection)) return;
      const hit = vp.raycastAt(x, y);
      if (!hit) return;
      dragging = true;
      vpArea.setPointerCapture(e.pointerId);
      vp.controls.enabled = false;
      moveAnchor = hit.point.clone();
      lastPt = { x, y };
      moveBase = mesh.positions.slice();
    } else if (tool === 'ruler') {
      const hit = vp.raycastAt(x, y);
      if (!hit) return;
      if (!vp._ruler || (vp._ruler && vp._ruler.p2)) vp.setRuler(hit.point, null);
      else if (vp._ruler && !vp._ruler.p2) vp.setRuler(vp._ruler.p1, hit.point);
    }
  });

  vpArea.addEventListener('pointermove', (e) => {
    const x = e.clientX, y = e.clientY;
    if (tool === 'brush') {
      brushCursor.style.display = '';
      brushCursor.style.width = brushCursor.style.height = brushRadius * 2 + 'px';
      const r = vpArea.getBoundingClientRect();
      brushCursor.style.left = x - r.left + 'px';
      brushCursor.style.top = y - r.top + 'px';
      if (dragging) paintBrush(x, y, e.shiftKey);
    }
    if (dragging && tool === 'rect' && dragStart) updateRect(x, y);
    if (dragging && tool === 'move' && moveBase) {
      const delta = vp.screenPlaneDelta(lastPt.x, lastPt.y, x, y, moveAnchor);
      lastPt = { x, y };
      // применяем к базовым позициям
      const selList = selection;
      for (let v = 0; v < selList.length; v++) {
        if (!selList[v]) continue;
        mesh.positions[v * 3] = moveBase[v * 3] + delta.x;
        mesh.positions[v * 3 + 1] = moveBase[v * 3 + 1] + delta.y;
        mesh.positions[v * 3 + 2] = moveBase[v * 3 + 2] + delta.z;
      }
      vp.updateMeshGeometry(mesh);
      vp.setSelection(selection);
    }
  });

  vpArea.addEventListener('pointerup', (e) => {
    if (tool === 'brush' && dragging) { dragging = false; }
    if (tool === 'rect' && dragging && dragStart) {
      selRect.style.display = 'none';
      const mask = vp.verticesInRect(dragStart.x, dragStart.y, e.clientX, e.clientY);
      if (mask) {
        if (e.shiftKey) { for (let i = 0; i < mask.length; i++) if (mask[i]) selection[i] = 1; }
        else selection = mask;
        vp.setSelection(selection);
        updateSelUI();
      }
      dragStart = null;
      dragging = false;
    }
    if (tool === 'move' && dragging && moveBase) {
      dragging = false;
      vp.controls.enabled = true;
      snapshot();
      app.setMeshStats(mesh);
      moveBase = null;
    }
  });

  vpArea.addEventListener('pointerleave', () => { brushCursor.style.display = 'none'; });

  function updateRect(x, y) {
    const r = vpArea.getBoundingClientRect();
    const x0 = Math.min(dragStart.x, x) - r.left;
    const y0 = Math.min(dragStart.y, y) - r.top;
    const w = Math.abs(x - dragStart.x);
    const h = Math.abs(y - dragStart.y);
    selRect.style.left = x0 + 'px'; selRect.style.top = y0 + 'px';
    selRect.style.width = w + 'px'; selRect.style.height = h + 'px';
  }

  function paintBrush(x, y, subtract) {
    const mask = vp.verticesInCircle(x, y, brushRadius, null);
    if (!mask) return;
    if (subtract) { for (let i = 0; i < mask.length; i++) if (mask[i]) selection[i] = 0; }
    else { for (let i = 0; i < mask.length; i++) if (mask[i]) selection[i] = 1; }
    vp.setSelection(selection);
    updateSelUI();
  }

  // ---------- Действия выделения ----------
  const adj = () => MT.adjacency(mesh.positions, mesh.indices);

  function invertSel() {
    selection = MT.invertSelection(selection);
    vp.setSelection(selection);
    updateSelUI();
  }
  function deleteSelection() {
    const n = MT.selectionCount(selection);
    if (!n) return;
    snapshot();
    mesh = MT.deleteVertices(mesh, selection);
    state.mesh = mesh;
    commitMesh();
    toast(`Удалено ${theme.fmtNum(n)} вершин`, 'ok');
  }
  view.querySelector('#deleteBtn').addEventListener('click', deleteSelection);
  view.querySelector('#growBtn').addEventListener('click', () => { selection = MT.growSelection(selection, adj()); vp.setSelection(selection); updateSelUI(); });
  view.querySelector('#shrinkBtn').addEventListener('click', () => { selection = MT.shrinkSelection(selection, adj()); vp.setSelection(selection); updateSelUI(); });
  view.querySelector('#invertBtn').addEventListener('click', invertSel);
  view.querySelector('#clearSelBtn').addEventListener('click', () => { selection.fill(0); vp.clearSelection(); updateSelUI(); });

  // ---------- Правки ----------
  const opSmoothRow = view.querySelector('#opSmoothRow');
  opSmoothRow.appendChild(el(`<button class="btn" style="flex:1">${icon('Blend')}Сгладить</button>`));
  const smoothBtn = opSmoothRow.querySelector('button');
  opSmoothRow.appendChild(sliderField({
    label: '', min: 1, max: 6, step: 1, value: smoothIters, format: (v) => '×' + v,
    onChange: (v) => { smoothIters = v; },
  }));

  smoothBtn.addEventListener('click', () => {
    snapshot();
    mesh = MT.laplacianSmooth(mesh, smoothIters, smoothLambda);
    state.mesh = mesh;
    commitMesh();
    toast('Поверхность сглажена', 'ok');
  });

  view.querySelector('#fillHolesBtn').addEventListener('click', () => {
    snapshot();
    const { filled, mesh: m2 } = MT.fillHoles(mesh);
    if (!filled) { undoStack.pop(); toast('Дыр не найдено — поверхность замкнута', 'info'); return; }
    mesh = m2;
    state.mesh = mesh;
    commitMesh();
    toast(`Заполнено дыр: ${filled}`, 'ok');
  });

  const opCleanupRow = view.querySelector('#opCleanupRow');
  opCleanupRow.appendChild(el(`<button class="btn" style="flex:1">${icon('Scissors')}Убрать мелкое</button>`));
  opCleanupRow.appendChild(sliderField({
    label: '', min: 20, max: 400, step: 20, value: cleanupMin, format: (v) => v + ' тр.',
    onChange: (v) => { cleanupMin = v; },
  }));
  opCleanupRow.querySelector('button').addEventListener('click', () => {
    snapshot();
    const { removed, mesh: m2 } = MT.removeSmallParts(mesh, cleanupMin);
    if (!removed) { undoStack.pop(); toast('Мелких деталей нет', 'info'); return; }
    mesh = m2;
    state.mesh = mesh;
    commitMesh();
    toast(`Убрано деталей: ${removed}`, 'ok');
  });

  const opDecimateRow = view.querySelector('#opDecimateRow');
  opDecimateRow.appendChild(el(`<button class="btn" style="flex:1">${icon('Grid3x3')}Упростить</button>`));
  opDecimateRow.appendChild(sliderField({
    label: '', min: 10, max: 90, step: 5, value: decimateRatio * 100, format: (v) => v + ' %',
    onChange: (v) => { decimateRatio = v / 100; },
  }));
  opDecimateRow.querySelector('button').addEventListener('click', () => {
    const before = mesh.positions.length / 3;
    snapshot();
    mesh = MT.decimate(mesh, decimateRatio);
    state.mesh = mesh;
    commitMesh();
    toast(`Упрощено: ${theme.fmtNum(before)} → ${theme.fmtNum(mesh.positions.length / 3)} вершин`, 'ok');
  });

  view.querySelector('#weldBtn').addEventListener('click', () => {
    const before = mesh.positions.length / 3;
    snapshot();
    mesh = MT.weldVertices(mesh, 0.05);
    state.mesh = mesh;
    commitMesh();
    const after = mesh.positions.length / 3;
    toast(after < before ? `Сварено дублирующих вершин: ${theme.fmtNum(before - after)}` : 'Дублей не найдено', after < before ? 'ok' : 'info');
  });

  view.querySelector('#centerBtn').addEventListener('click', () => {
    snapshot();
    MT.centerMesh(mesh);
    state.mesh = mesh;
    commitMesh(true);
    toast('Меш отцентрован', 'ok');
  });

  // ---------- Экспорт ----------
  view.querySelector('#fmtSlot').appendChild(selectField({
    options: [
      { value: 'stl', label: 'STL — печать и CAD' },
      { value: 'obj', label: 'OBJ — с цветами вершин' },
      { value: 'ply', label: 'PLY — облака и меши' },
    ],
    value: fmt,
    onChange: (v) => { fmt = v; },
  }));
  view.querySelector('#exportBtn').addEventListener('click', () => {
    MT.exportMesh(mesh, fmt, meshName);
    toast(`${fmt.toUpperCase()} сохраняется в загрузки`, 'ok');
  });
  view.querySelector('#saveLibBtn').addEventListener('click', () => {
    app.saveScanDialog(mesh, meshName, {});
  });

  // ---------- Сцена: имя, undo/redo ----------
  const nameInput = view.querySelector('#nameInput');
  nameInput.addEventListener('change', () => {
    meshName = nameInput.value.trim() || 'Скан';
    state.meshName = meshName;
  });
  view.querySelector('#renameBtn').addEventListener('click', () => { nameInput.focus(); nameInput.select(); });
  view.querySelector('#undoBtn').addEventListener('click', undo);
  view.querySelector('#redoBtn').addEventListener('click', redo);

  // ---------- Тулбар вида ----------
  view.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      view.querySelectorAll('[data-mode]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      vp.setMode(b.dataset.mode);
    });
  });
  view.querySelector('[data-wire]').addEventListener('click', (e) => {
    e.currentTarget.classList.toggle('active');
    vp.setWireOverlay(e.currentTarget.classList.contains('active'));
  });
  view.querySelector('[data-grid]').addEventListener('click', (e) => {
    e.currentTarget.classList.toggle('active');
    vp.setGridVisible(e.currentTarget.classList.contains('active'));
  });
  view.querySelector('[data-frame]').addEventListener('click', () => vp.frame());

  // ---------- Клавиатура ----------
  const keyHandler = (e) => {
    if (e.target.closest('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); selection.fill(1); vp.setSelection(selection); updateSelUI(); return; }
    if (e.ctrlKey || e.metaKey) return;
    if (k === 'v' || k === 'м') setTool('orbit');
    else if (k === 'b' || k === 'и') setTool('brush');
    else if (k === 'r' || k === 'к') setTool('rect');
    else if (k === 'm' || k === 'ь') setTool('move');
    else if (k === 'l' || k === 'д') setTool('ruler');
    else if (k === 'i' || k === 'ш') invertSel();
    else if (k === 'f' || k === 'а') vp.frame();
    else if (k === 'delete' || k === 'backspace') deleteSelection();
    else if (k === 'escape') { vp.setRuler(null, null); selection.fill(0); vp.clearSelection(); updateSelUI(); }
  };
  document.addEventListener('keydown', keyHandler);

  return {
    destroy() {
      document.removeEventListener('keydown', keyHandler);
      vp.dispose();
      state.editorViewport = null;
    },
  };
}
