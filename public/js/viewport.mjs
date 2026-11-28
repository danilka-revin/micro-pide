// Viewport: three.js сцена — облако точек, меш, выделение, линейка,
// измерительная шкала (сигнатура), сетка рабочего стола.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { computeNormals, bboxOf } from './meshtools.mjs';
import { fmtLen } from './theme.mjs';

const MAX_POINTS = 420000;

export class Viewport {
  constructor(container, settings) {
    this.container = container;
    this.settings = settings;
    this.mode = 'solid';
    this.wireOverlay = false;
    this.meshData = null;       // {positions, indices, colors}
    this.selection = null;      // Uint8Array | null
    this.fpsCb = null;
    this.cameraCb = null;
    this._fpsFrames = 0;
    this._fpsTime = performance.now();
    this._ruler = null;         // {p1, p2}
    this._disposed = false;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 8000);
    this.camera.position.set(170, 150, 210);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 70, 0);
    this.controls.addEventListener('change', () => this._onCamera());
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

    this._buildLights();
    this._buildGrid();
    this._buildGroups();

    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Points = { threshold: 2.5 };

    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(container);
    this._resize();

    this.rulerCanvas = document.createElement('canvas');
    this.rulerCanvas.className = 'vp-ruler-canvas';
    container.appendChild(this.rulerCanvas);

    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x606068, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 1.05);
    key.position.set(1.2, 2, 1.4);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.3);
    fill.position.set(-1.6, 0.8, -1);
    this.scene.add(fill);
  }

  _buildGrid() {
    this.gridGroup = new THREE.Group();
    this.scene.add(this.gridGroup);
    this._styleGrid();
  }

  _styleGrid() {
    const css = getComputedStyle(document.documentElement);
    const grid = new THREE.Color(css.getPropertyValue('--vp-grid').trim() || '#222');
    const axis = new THREE.Color(css.getPropertyValue('--vp-axis').trim() || '#555');
    this.gridGroup.clear();
    const g1 = new THREE.GridHelper(400, 40, axis, grid); // 10 мм
    g1.material.transparent = true; g1.material.opacity = 0.5;
    const g2 = new THREE.GridHelper(400, 8, axis, axis);  // 50 мм
    g2.material.transparent = true; g2.material.opacity = 0.8;
    this.gridGroup.add(g1, g2);
    const bg = new THREE.Color(css.getPropertyValue('--vp').trim() || '#101011');
    this.scene.background = bg;
  }

  applyTheme() {
    this._styleGrid();
    if (this.meshObj) {
      const mat = this.meshObj.material;
      if (!this.meshData?.colors || this.mode !== 'texture') {
        mat.color.set(this._neutralColor());
        mat.vertexColors = false;
      }
    }
    this._redrawRuler();
  }

  _neutralColor() {
    const dark = document.documentElement.dataset.theme?.endsWith('dark');
    return dark ? '#c4c6cc' : '#8f9196';
  }

  _buildGroups() {
    this.cloudGroup = new THREE.Group();
    this.scene.add(this.cloudGroup);
    this.modelGroup = new THREE.Group();
    this.scene.add(this.modelGroup);

    // Облако точек: предвыделенный буфер
    const pgeo = new THREE.BufferGeometry();
    this._cloudPos = new Float32Array(MAX_POINTS * 3);
    this._cloudCol = new Float32Array(MAX_POINTS * 3);
    pgeo.setAttribute('position', new THREE.BufferAttribute(this._cloudPos, 3));
    pgeo.setAttribute('color', new THREE.BufferAttribute(this._cloudCol, 3));
    pgeo.setDrawRange(0, 0);
    this.cloudPoints = new THREE.Points(pgeo, new THREE.PointsMaterial({
      size: this._pointWorldSize(), sizeAttenuation: true, vertexColors: true,
    }));
    this.cloudPoints.frustumCulled = false;
    this.cloudPoints.visible = false;
    this.cloudGroup.add(this.cloudPoints);

    this.meshObj = null;
    this.wireObj = null;
    this.selObj = null;
    this.rulerObj = null;
  }

  _pointWorldSize() { return (this.settings.get().pointSize || 2.2) * 0.42; }

  setPointSize(v) {
    this.cloudPoints.material.size = v * 0.42;
    if (this.selObj) this.selObj.material.size = v * 0.55;
  }

  setGridVisible(v) {
    this.gridGroup.visible = v;
    if (this.rulerCanvas) this.rulerCanvas.style.display = v ? '' : 'none';
  }

  _resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const rc = this.rulerCanvas;
    if (rc) {
      const dpr = Math.min(window.devicePixelRatio, 2);
      rc.width = 44 * dpr; rc.height = h * dpr;
      rc.style.width = '44px'; rc.style.height = h + 'px';
      this._redrawRuler();
    }
  }

  // ---------- Меш ----------
  setMesh(mesh, { autoFrame = true } = {}) {
    this.meshData = mesh ? { positions: mesh.positions, indices: mesh.indices, colors: mesh.colors } : null;
    if (this.meshObj) {
      this.modelGroup.remove(this.meshObj, this.wireObj);
      this.meshObj.geometry.dispose();
      this.meshObj = null; this.wireObj = null;
    }
    this.clearSelection();
    if (!mesh) { this.modelGroup.visible = false; this._onCamera(); return; }
    this.modelGroup.visible = true;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions.slice(), 3));
    geo.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1));
    geo.computeVertexNormals();
    if (mesh.colors) geo.setAttribute('color', new THREE.BufferAttribute(mesh.colors.slice(), 3));

    const textured = this.mode === 'texture' && !!mesh.colors;
    const mat = new THREE.MeshStandardMaterial({
      color: textured ? 0xffffff : this._neutralColor(),
      vertexColors: textured,
      roughness: 0.62, metalness: 0.04,
      side: THREE.DoubleSide,
      flatShading: false,
    });
    this.meshObj = new THREE.Mesh(geo, mat);
    this.modelGroup.add(this.meshObj);

    const wmat = new THREE.MeshBasicMaterial({ color: this._wireColor(), wireframe: true, transparent: true, opacity: 0.22 });
    this.wireObj = new THREE.Mesh(geo, wmat);
    this.wireObj.visible = this.wireOverlay;
    this.modelGroup.add(this.wireObj);

    if (autoFrame) this.frame();
    this._onCamera();
  }

  _wireColor() {
    const dark = document.documentElement.dataset.theme?.endsWith('dark');
    return dark ? '#ffffff' : '#000000';
  }

  updateMeshGeometry(mesh) {
    if (!this.meshObj || !mesh) return;
    const geo = this.meshObj.geometry;
    geo.dispose();
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(mesh.positions.slice(), 3));
    g2.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1));
    g2.computeVertexNormals();
    if (mesh.colors) g2.setAttribute('color', new THREE.BufferAttribute(mesh.colors.slice(), 3));
    this.meshObj.geometry = g2;
    this.wireObj.geometry = g2;
    this.meshData = { positions: mesh.positions, indices: mesh.indices, colors: mesh.colors };
    this.clearSelection();
  }

  setMode(mode) {
    this.mode = mode;
    const hasMesh = !!this.meshObj;
    if (hasMesh) {
      const textured = mode === 'texture' && !!this.meshData?.colors;
      this.meshObj.material.vertexColors = textured;
      this.meshObj.material.color.set(textured ? 0xffffff : this._neutralColor());
      this.meshObj.material.needsUpdate = true;
      this.meshObj.visible = mode !== 'points' && mode !== 'wire';
      this.wireObj.visible = mode === 'wire' || (mode === 'solid' && this.wireOverlay) || (mode === 'texture' && this.wireOverlay);
      if (mode === 'wire') { this.meshObj.visible = false; this.wireObj.visible = true; this.wireObj.material.opacity = 0.4; }
      else this.wireObj.material.opacity = 0.18;
      this.modelGroup.visible = mode !== 'points' || !this.cloudPoints.visible;
      if (mode === 'points') { this.modelGroup.visible = false; }
    }
    this.cloudPoints.visible = mode === 'points';
    this.cloudPoints.material.size = this._pointWorldSize();
    this._onCamera();
  }

  setWireOverlay(v) {
    this.wireOverlay = v;
    if (this.wireObj) this.wireObj.visible = this.mode === 'wire' || ((this.mode === 'solid' || this.mode === 'texture') && v);
  }

  // ---------- Облако точек ----------
  clearPoints() {
    this.cloudPoints.geometry.setDrawRange(0, 0);
    this._cloudCount = 0;
    this.cloudPoints.visible = this.mode === 'points';
  }

  appendPoints(positions, colors) {
    const n = positions.length / 3;
    const start = this._cloudCount || 0;
    const total = start + n;
    if (total > MAX_POINTS) return;
    this._cloudPos.set(positions, start * 3);
    if (colors) this._cloudCol.set(colors, start * 3);
    else {
      const c = this._neutralColor();
      const col = new THREE.Color(c);
      for (let i = 0; i < n; i++) {
        this._cloudCol[(start + i) * 3] = col.r;
        this._cloudCol[(start + i) * 3 + 1] = col.g;
        this._cloudCol[(start + i) * 3 + 2] = col.b;
      }
    }
    this._cloudCount = total;
    const attr = this.cloudPoints.geometry.attributes.position;
    attr.addUpdateRange(start * 3, n * 3);
    attr.needsUpdate = true;
    const cattr = this.cloudPoints.geometry.attributes.color;
    cattr.addUpdateRange(start * 3, n * 3);
    cattr.needsUpdate = true;
    this.cloudPoints.geometry.setDrawRange(0, total);
    if (this.mode === 'points') this.cloudPoints.visible = true;
  }

  // ---------- Выделение ----------
  setSelection(mask) {
    this.selection = mask;
    if (this.selObj) {
      this.modelGroup.remove(this.selObj);
      this.selObj.geometry.dispose();
      this.selObj = null;
    }
    if (!mask || !this.meshData) return;
    let count = 0;
    for (let i = 0; i < mask.length; i++) count += mask[i];
    if (!count) return;
    const pos = new Float32Array(count * 3);
    let w = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      pos[w++] = this.meshData.positions[i * 3];
      pos[w++] = this.meshData.positions[i * 3 + 1];
      pos[w++] = this.meshData.positions[i * 3 + 2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const css = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3ec9b6';
    this.selObj = new THREE.Points(geo, new THREE.PointsMaterial({
      size: this._pointWorldSize() * 1.7, color: new THREE.Color(css), sizeAttenuation: true,
    }));
    this.selObj.frustumCulled = false;
    this.modelGroup.add(this.selObj);
  }

  clearSelection() { this.setSelection(null); }

  // ---------- Пикирование и выбор ----------
  _ndc(x, y) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  }

  raycastAt(x, y) {
    this.raycaster.setFromCamera(this._ndc(x, y), this.camera);
    if (this.meshObj && this.meshObj.visible) {
      const hit = this.raycaster.intersectObject(this.meshObj, false)[0];
      if (hit) return { point: hit.point, faceIndex: hit.faceIndex };
    }
    if (this.cloudPoints.visible) {
      this.raycaster.params.Points.threshold = Math.max(2, this.camera.position.distanceTo(this.controls.target) * 0.012);
      const hit = this.raycaster.intersectObject(this.cloudPoints, false)[0];
      if (hit) return { point: hit.point, faceIndex: -1 };
    }
    return null;
  }

  // Вершины в круге на экране (радиус в px)
  verticesInCircle(x, y, radiusPx, mask = null) {
    if (!this.meshData) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const proj = this._projCache || (this._projCache = { matrix: null, key: '' });
    const key = this.camera.matrixWorldInverse.elements.join(',') + this.camera.projectionMatrix.elements.join(',');
    if (proj.key !== key) {
      proj.matrix = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
      proj.key = key;
    }
    const m = proj.matrix;
    const w = r.width, h = r.height;
    const out = new Uint8Array(mask ? mask.length : this.meshData.positions.length / 3);
    const p = this.meshData.positions;
    const nv = p.length / 3;
    for (let v = 0; v < nv; v++) {
      if (mask && !mask[v]) continue;
      const px = p[v * 3], py = p[v * 3 + 1], pz = p[v * 3 + 2];
      const cw = m.elements[3] * px + m.elements[7] * py + m.elements[11] * pz + m.elements[15];
      if (cw <= 0) continue;
      const cx = (m.elements[0] * px + m.elements[4] * py + m.elements[8] * pz + m.elements[12]) / cw;
      const cy = (m.elements[1] * px + m.elements[5] * py + m.elements[9] * pz + m.elements[13]) / cw;
      const sx = (cx * 0.5 + 0.5) * w + r.left;
      const sy = (-cy * 0.5 + 0.5) * h + r.top;
      const dx = sx - x, dy = sy - y;
      if (dx * dx + dy * dy <= radiusPx * radiusPx) out[v] = 1;
    }
    return out;
  }

  verticesInRect(x0, y0, x1, y1) {
    if (!this.meshData) return null;
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const r = this.renderer.domElement.getBoundingClientRect();
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const p = this.meshData.positions;
    const out = new Uint8Array(p.length / 3);
    for (let v = 0; v < p.length / 3; v++) {
      const px = p[v * 3], py = p[v * 3 + 1], pz = p[v * 3 + 2];
      const cw = m.elements[3] * px + m.elements[7] * py + m.elements[11] * pz + m.elements[15];
      if (cw <= 0) continue;
      const cx = (m.elements[0] * px + m.elements[4] * py + m.elements[8] * pz + m.elements[12]) / cw;
      const cy = (m.elements[1] * px + m.elements[5] * py + m.elements[9] * pz + m.elements[13]) / cw;
      const sx = (cx * 0.5 + 0.5) * r.width + r.left;
      const sy = (-cy * 0.5 + 0.5) * r.height + r.top;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) out[v] = 1;
    }
    return out;
  }

  // Сдвиг по плоскости, параллельной экрану
  screenPlaneDelta(prevX, prevY, x, y, anchorPoint) {
    const plane = new THREE.Plane();
    plane.setFromNormalAndCoplanarPoint(
      this.camera.getWorldDirection(new THREE.Vector3()).negate(), anchorPoint,
    );
    this.raycaster.setFromCamera(this._ndc(prevX, prevY), this.camera);
    const p1 = new THREE.Vector3();
    const hit1 = this.raycaster.ray.intersectPlane(plane, p1);
    this.raycaster.setFromCamera(this._ndc(x, y), this.camera);
    const p2 = new THREE.Vector3();
    const hit2 = this.raycaster.ray.intersectPlane(plane, p2);
    if (!hit1 || !hit2) return new THREE.Vector3();
    return p2.clone().sub(p1);
  }

  // ---------- Линейка ----------
  setRuler(p1, p2) {
    this._ruler = p1 && p2 ? { p1: p1.clone(), p2: p2.clone() } : null;
    if (this.rulerObj) {
      this.scene.remove(this.rulerObj);
      this.rulerObj.geometry.dispose();
      this.rulerObj = null;
    }
    this._hideRulerLabel();
    if (!this._ruler) return;
    const geo = new THREE.BufferGeometry().setFromPoints([this._ruler.p1, this._ruler.p2]);
    const css = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3ec9b6';
    this.rulerObj = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: new THREE.Color(css), dashSize: 3, gapSize: 2.5 }));
    this.rulerObj.computeLineDistances();
    const dotGeo = new THREE.SphereGeometry(1.4, 12, 8);
    const dotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(css) });
    const g = new THREE.Group();
    g.add(this.rulerObj);
    for (const p of [this._ruler.p1, this._ruler.p2]) {
      const s = new THREE.Mesh(dotGeo, dotMat);
      s.position.copy(p);
      g.add(s);
    }
    this.rulerObj = g;
    this.scene.add(g);
    this._updateRulerLabel();
  }

  _rulerLabelEl() {
    if (!this._rulerLabel) {
      this._rulerLabel = document.createElement('div');
      this._rulerLabel.className = 'ruler-label';
      this.container.appendChild(this._rulerLabel);
    }
    return this._rulerLabel;
  }

  _updateRulerLabel() {
    if (!this._ruler) return;
    const d = this._ruler.p1.distanceTo(this._ruler.p2);
    const el = this._rulerLabelEl();
    el.textContent = fmtLen(d);
    const mid = this._ruler.p1.clone().add(this._ruler.p2).multiplyScalar(0.5);
    const sp = this._worldToScreen(mid);
    if (sp) {
      el.style.display = '';
      el.style.left = sp.x + 'px';
      el.style.top = sp.y + 'px';
    } else el.style.display = 'none';
  }

  _hideRulerLabel() {
    if (this._rulerLabel) this._rulerLabel.style.display = 'none';
  }

  _worldToScreen(v) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = v.clone().project(this.camera);
    if (p.z > 1) return null;
    return { x: (p.x * 0.5 + 0.5) * r.width, y: (-p.y * 0.5 + 0.5) * r.height };
  }

  worldToScreen(v) {
    return this._worldToScreen(new THREE.Vector3(v.x, v.y, v.z));
  }

  // ---------- Кадрирование ----------
  frame(bbox = null) {
    if (!bbox && this.meshData) bbox = bboxOf(this.meshData);
    if (!bbox) { this.camera.position.set(170, 150, 210); this.controls.target.set(0, 70, 0); this.controls.update(); return; }
    const size = new THREE.Vector3(bbox.size[0], bbox.size[1], bbox.size[2]);
    const center = new THREE.Vector3(bbox.center[0], bbox.center[1], bbox.center[2]);
    const radius = Math.max(size.length() / 2, 20);
    const dist = radius / Math.tan((this.camera.fov * Math.PI) / 360) * 1.35;
    const dir = new THREE.Vector3(1, 0.75, 1.15).normalize();
    this.camera.position.copy(center).add(dir.multiplyScalar(dist));
    this.controls.target.copy(center);
    this.controls.update();
    this._onCamera();
  }

  screenshot(width = 360) {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const scale = width / src.width;
    const c = document.createElement('canvas');
    c.width = width;
    c.height = Math.round(src.height * scale);
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  }

  // ---------- Шкала (сигнатура) ----------
  _onCamera() {
    this._redrawRuler();
    this._updateRulerLabel();
    this.cameraCb?.();
  }

  _redrawRuler() {
    const rc = this.rulerCanvas;
    if (!rc || !rc.width) return;
    const ctx = rc.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio, 2);
    const W = 44, H = rc.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const css = getComputedStyle(document.documentElement);
    const tx3 = css.getPropertyValue('--tx3').trim() || '#85858b';
    const line2 = css.getPropertyValue('--line2').trim() || 'rgba(255,255,255,0.16)';
    const accent = css.getPropertyValue('--accent').trim() || '#3ec9b6';

    const dist = this.camera.position.distanceTo(this.controls.target);
    const worldPerPx = (2 * dist * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.container.clientHeight);
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    let step = steps[steps.length - 1];
    for (const s of steps) { if (s / worldPerPx >= 32) { step = s; break; } }
    const minor = step / 5;
    const pxPerUnit = 1 / worldPerPx;

    // ноль шкалы — уровень стола (y=0) на экране
    const originScreen = this._worldToScreen(new THREE.Vector3(this.controls.target.x, 0, this.controls.target.z));
    const originY = originScreen ? originScreen.y : H / 2;

    ctx.font = '9px ' + getComputedStyle(document.body).getPropertyValue('--mono');
    ctx.textBaseline = 'middle';

    ctx.strokeStyle = line2;
    ctx.fillStyle = tx3;
    ctx.lineWidth = 1;

    const from = Math.floor((0 - originY) / (step * pxPerUnit)) - 1;
    const to = Math.ceil((H - originY) / (step * pxPerUnit)) + 1;
    for (let k = from; k <= to; k++) {
      const y = originY + k * step * pxPerUnit;
      if (y < -4 || y > H + 4) continue;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(W - 10, Math.round(y) + 0.5);
      ctx.lineTo(W - 2, Math.round(y) + 0.5);
      ctx.stroke();
      const label = fmtLen(Math.abs(k * step));
      ctx.fillText(label, 3, y - 6);
    }
    // мелкие деления
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    for (let u = Math.floor((0 - originY) / (minor * pxPerUnit)); u * minor * pxPerUnit + originY < H + 10; u++) {
      const y = originY + u * minor * pxPerUnit;
      if (y < 0) continue;
      if (Math.abs(((y - originY) / (step * pxPerUnit)) - Math.round((y - originY) / (step * pxPerUnit))) < 0.01) continue;
      ctx.moveTo(W - 6, Math.round(y) + 0.5);
      ctx.lineTo(W - 2, Math.round(y) + 0.5);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    // отметка уровня стола
    if (originY > 0 && originY < H) {
      ctx.strokeStyle = accent;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(originY) + 0.5);
      ctx.lineTo(W - 2, Math.round(originY) + 0.5);
      ctx.stroke();
    }
  }

  // ---------- Цикл ----------
  _loop(t) {
    if (this._disposed) return;
    requestAnimationFrame(this._loop);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._fpsFrames++;
    if (t - this._fpsTime >= 500) {
      const fps = Math.round((this._fpsFrames * 1000) / (t - this._fpsTime));
      this._fpsFrames = 0;
      this._fpsTime = t;
      this.fpsCb?.(fps);
    }
  }

  onFps(cb) { this.fpsCb = cb; }
  onCameraMove(cb) { this.cameraCb = cb; }

  dispose() {
    this._disposed = true;
    this._ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.rulerCanvas?.remove();
    this._rulerLabel?.remove();
  }
}
