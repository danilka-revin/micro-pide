// Демонстрационный сканер: синтезирует облако точек и меш выбранного объекта,
// имитируя поэтапное сканирование ручным сканером (проходы, шум, пропуски).
// Тот же поток событий, что выдаёт реальный бэкенд, поэтому клиент не различает режимы.

import crypto from 'node:crypto';
import { bridge } from './capture.mjs';

// ---------- Профили объектов (тела вращения, размеры в мм) ----------

function profileInterp(points, t) {
  // points: [t, r][] — кусочно-косинусная интерполяция
  t = Math.min(1, Math.max(0, t));
  for (let i = 0; i < points.length - 1; i++) {
    const [t0, r0] = points[i];
    const [t1, r1] = points[i + 1];
    if (t <= t1 || i === points.length - 2) {
      const u = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      const s = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
      return r0 + (r1 - r0) * s;
    }
  }
  return points[points.length - 1][1];
}

const OBJECTS = {
  vase: {
    id: 'vase',
    name: 'Ваза «Астра»',
    material: 'керамика, полуглянец',
    height: 182,
    profile(t) {
      // ножка → живот → горло → венчик
      return profileInterp([[0, 30], [0.04, 36], [0.10, 44], [0.30, 55], [0.44, 57], [0.58, 47], [0.68, 33], [0.78, 24], [0.88, 23], [0.96, 27], [1, 29]], t);
    },
    color(t, ang, rnd) {
      // терракота с затемнением у ножки и внутри горла, лёгкая полосчатость
      const bands = 0.5 + 0.5 * Math.sin(ang * 6 + Math.sin(t * 9) * 2);
      const shade = 0.72 + 0.16 * t + 0.10 * bands + 0.04 * rnd;
      return [0.66 * shade, 0.38 * shade, 0.30 * shade];
    },
  },
  hub: {
    id: 'hub',
    name: 'Ступица «Шестерня-М»',
    material: 'алюмний, анодирован',
    height: 96,
    profile(t) {
      // фланец → вал с проточками → купол
      let r = profileInterp([[0, 52], [0.10, 52], [0.16, 38], [0.24, 38], [0.30, 40], [0.42, 40], [0.48, 34], [0.52, 40], [0.62, 40], [0.70, 44], [0.78, 48], [0.86, 50], [0.93, 46], [1, 34]], t);
      const groove = Math.abs(Math.sin(t * 34));
      if (t > 0.30 && t < 0.46) r -= groove * 2.2;
      return r;
    },
    color(t, ang, rnd) {
      const g = 0.62 + 0.10 * t + 0.06 * rnd - 0.10 * Math.abs(Math.sin(t * 34)) * (t > 0.3 && t < 0.46 ? 1 : 0);
      const spoke = 0.5 + 0.5 * Math.cos(ang * 8);
      const shade = g + 0.05 * spoke;
      return [0.62 * shade, 0.64 * shade, 0.66 * shade];
    },
  },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const QUALITY = {
  draft:    { radial: 72,  height: 96,  noise: 0.85, holes: 0.11, density: 0.7 },
  standard: { radial: 104, height: 148, noise: 0.42, holes: 0.05, density: 1.0 },
  high:     { radial: 136, height: 204, noise: 0.20, holes: 0.02, density: 1.45 },
};

// Сглаженное поле пропусков: дыры получаются связными «пятнами», как в реальном скане
function holeField(i, j, s1, s2) {
  return 0.5 + 0.5 * Math.sin(i * 0.41 + s1) * Math.sin(j * 0.57 + s2) + 0.25 * Math.sin(i * 1.7 + j * 1.3 + s2);
}

function buildObject(objectId, params, seed) {
  const obj = OBJECTS[objectId] || OBJECTS.vase;
  const q = QUALITY[params.quality] || QUALITY.standard;
  const rnd = mulberry32(seed);

  const radial = Math.max(24, Math.round(q.radial * (params.density || 1)));
  const height = Math.max(24, Math.round(q.height * (params.density || 1)));
  const noiseSigma = Math.max(0, params.noise != null ? params.noise : q.noise);
  const holeP = Math.max(0, params.holes != null ? params.holes : q.holes);
  const textured = params.texture !== false;

  const N = radial;              // сегментов по кругу
  const M = height;              // сегментов по высоте
  const H = obj.height;

  // Сетка тела вращения
  const pos = new Float32Array((N + 1) * (M + 1) * 3);
  const col = textured ? new Float32Array((N + 1) * (M + 1) * 3) : null;
  let vi = 0;
  for (let j = 0; j <= M; j++) {
    const t = j / M;
    const y = t * H;
    const baseR = obj.profile(t);
    for (let i = 0; i <= N; i++) {
      const ang = (i / N) * Math.PI * 2;
      const jr = (rnd() - 0.5) * 2 * noiseSigma;
      const jy = (rnd() - 0.5) * 2 * noiseSigma * 0.7;
      const r = Math.max(1.5, baseR + jr);
      pos[vi * 3] = Math.cos(ang) * r;
      pos[vi * 3 + 1] = y + jy;
      pos[vi * 3 + 2] = Math.sin(ang) * r;
      if (col) {
        const c = obj.color(t, ang, rnd());
        col[vi * 3] = c[0]; col[vi * 3 + 1] = c[1]; col[vi * 3 + 2] = c[2];
      }
      vi++;
    }
  }
  const ring = N + 1;

  // Дно (веер от центра)
  const bottomCenterIdx = vi++;
  pos[bottomCenterIdx * 3] = 0; pos[bottomCenterIdx * 3 + 1] = 0; pos[bottomCenterIdx * 3 + 2] = 0;
  if (col) { col[bottomCenterIdx * 3] = 0.42; col[bottomCenterIdx * 3 + 1] = 0.30; col[bottomCenterIdx * 3 + 2] = 0.26; }

  const idx = [];
  const s1 = rnd() * Math.PI * 2, s2 = rnd() * Math.PI * 2;
  const pushQuad = (a, b, c, d) => {
    // два треугольника, с проверкой поля пропусков
    const hole = holeField(a % ring, Math.floor(a / ring), s1, s2);
    const threshold = holeP * 1.35;
    if (hole < threshold && holeP > 0) return;
    idx.push(a, b, d, b, c, d);
  };
  for (let j = 0; j < M; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * ring + i, b = j * ring + i + 1, c = (j + 1) * ring + i + 1, d = (j + 1) * ring + i;
      pushQuad(a, b, c, d);
    }
  }
  for (let i = 0; i < N; i++) {
    const hole = holeField(i, M, s1, s2);
    if (!(hole < holeP * 1.35 && holeP > 0)) idx.push(bottomCenterIdx, i, i + 1);
  }

  return {
    obj,
    positions: pos,
    colors: col,
    indices: Uint32Array.from(idx),
  };
}

function samplePointCloud(built, targetPoints, rnd) {
  // Точки облака: случайные точки на треугольниках, взвешенно по площади,
  // с шумом датчика и цветом из текстуры объекта.
  const { positions, indices, colors, obj } = built;
  const triCount = indices.length / 3;

  // площади треугольников
  const areas = new Float32Array(triCount);
  let totalArea = 0;
  for (let f = 0; f < triCount; f++) {
    const a = indices[f * 3], b = indices[f * 3 + 1], c = indices[f * 3 + 2];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area = Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
    areas[f] = area; totalArea += area;
  }

  const n = Math.max(2000, Math.round(targetPoints));
  const outPos = new Float32Array(n * 3);
  const outCol = colors ? new Float32Array(n * 3) : null;

  // кумулятивные площади → бинарный выбор треугольника
  const cum = new Float32Array(triCount);
  let acc = 0;
  for (let f = 0; f < triCount; f++) { acc += areas[f]; cum[f] = acc; }

  for (let p = 0; p < n; p++) {
    const pick = rnd() * totalArea;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < pick) lo = mid + 1; else hi = mid; }
    const f = lo;
    const a = indices[f * 3], b = indices[f * 3 + 1], c = indices[f * 3 + 2];
    let u = rnd(), v = rnd();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    const px = positions[a * 3] * w + positions[b * 3] * u + positions[c * 3] * v;
    const py = positions[a * 3 + 1] * w + positions[b * 3 + 1] * u + positions[c * 3 + 1] * v;
    const pz = positions[a * 3 + 2] * w + positions[b * 3 + 2] * u + positions[c * 3 + 2] * v;
    outPos[p * 3] = px; outPos[p * 3 + 1] = py; outPos[p * 3 + 2] = pz;
    if (outCol) {
      outCol[p * 3] = colors[a * 3] * w + colors[b * 3] * u + colors[c * 3] * v;
      outCol[p * 3 + 1] = colors[a * 3 + 1] * w + colors[b * 3 + 1] * u + colors[c * 3 + 1] * v;
      outCol[p * 3 + 2] = colors[a * 3 + 2] * w + colors[b * 3 + 2] * u + colors[c * 3 + 2] * v;
    }
  }
  // сортировка по высоте — чтобы «проходы» сканера шли снизу вверх
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((x, y) => outPos[x * 3 + 1] - outPos[y * 3 + 1]);
  const sPos = new Float32Array(n * 3);
  const sCol = outCol ? new Float32Array(n * 3) : null;
  for (let i = 0; i < n; i++) {
    sPos[i * 3] = outPos[order[i] * 3];
    sPos[i * 3 + 1] = outPos[order[i] * 3 + 1];
    sPos[i * 3 + 2] = outPos[order[i] * 3 + 2];
    if (sCol) {
      sCol[i * 3] = outCol[order[i] * 3];
      sCol[i * 3 + 1] = outCol[order[i] * 3 + 1];
      sCol[i * 3 + 2] = outCol[order[i] * 3 + 2];
    }
  }
  return { positions: sPos, colors: sCol, silhouette: obj.height };
}

// ---------- Профиль силуэта для «камеры глубины» ----------
function silhouetteProfile(objectId) {
  const obj = OBJECTS[objectId] || OBJECTS.vase;
  const steps = 64;
  const out = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    out.push(obj.profile(t) * 2);
  }
  return { height: obj.height, radii: out };
}

// ---------- Сессия сканирования ----------

const sessions = new Map();

function sendJson(ws, payload) {
  const header = Buffer.alloc(1);
  header.writeUInt8(0);
  ws.send(Buffer.concat([header, Buffer.from(JSON.stringify(payload), 'utf8')]));
}

function sendPoints(ws, positions, colors, from, to) {
  const count = to - from;
  const header = Buffer.alloc(9);
  header.writeUInt8(1, 0);
  header.writeUInt32LE(count, 1);
  header.writeUInt32LE(colors ? 1 : 0, 5);
  const body = Buffer.alloc(count * 6 * 4);
  const pv = new Float32Array(body.buffer, 0, count * 3);
  pv.set(positions.subarray(from * 3, to * 3));
  if (colors) {
    const cv = new Float32Array(body.buffer, count * 3 * 4, count * 3);
    cv.set(colors.subarray(from * 3, to * 3));
  }
  ws.send(Buffer.concat([header, body]));
}

function sendMesh(ws, mesh, hasColors) {
  const nv = mesh.positions.length / 3;
  const nf = mesh.indices.length / 3;
  const posBytes = nv * 12;
  const colBytes = hasColors && mesh.colors ? nv * 12 : 0;
  const idxBytes = nf * 12;
  const header = Buffer.alloc(10);
  header.writeUInt8(2, 0);
  header.writeUInt32LE(nv, 1);
  header.writeUInt32LE(nf, 5);
  header.writeUInt8(colBytes ? 1 : 0, 9);
  const body = Buffer.alloc(posBytes + colBytes + idxBytes);
  let off = 0;
  Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, posBytes).copy(body, off); off += posBytes;
  if (colBytes) { Buffer.from(mesh.colors.buffer, mesh.colors.byteOffset, colBytes).copy(body, off); off += colBytes; }
  Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, idxBytes).copy(body, off);
  ws.send(Buffer.concat([header, body]));
}

// Реальная съёмка (Sense 2 через pyrealsense2-мост). Параметры качества →
// длительность вспышки и шаг прореживания сетки глубины.
const QUALITY_REAL = {
  draft:    { frames: 30,  decimate: 4, preview_stride: 6 },
  standard: { frames: 60,  decimate: 2, preview_stride: 6 },
  high:     { frames: 105, decimate: 2, preview_stride: 6 },
};

const MAX_LIVE_POINTS = 350000; // потолок живого облака на клиента

async function startRealScan(ws, params = {}) {
  const q = QUALITY_REAL[params.quality] || QUALITY_REAL.standard;
  const cfg = {
    width: 640, height: 480, fps: 30,
    frames: q.frames, decimate: q.decimate, preview_stride: q.preview_stride,
    max_z_mm: 3000,
  };
  const started = await bridge.request({ cmd: 'start', config: cfg }, (e) => e.event === 'started' || e.event === 'error', 10000);
  if (!started || started.event !== 'started') {
    const reason = started?.detail || started?.code || 'хелпер съёмки не ответил';
    sendJson(ws, { type: 'scan-fallback', reason });
    return startDemoScan(ws, params);
  }

  const id = crypto.randomUUID();
  const session = {
    id, ws, type: 'real',
    startedAt: Date.now(),
    pointsSent: 0,
    unsubscribe: null,
    device: bridge.devices[0]?.name || 'RealSense',
  };
  sessions.set(id, session);

  sendJson(ws, {
    type: 'scan-started',
    mode: 'real',
    id,
    device: session.device,
    silhouette: null,
    estimatedPoints: null,
  });

  const finish = () => {
    session.unsubscribe?.();
    sessions.delete(id);
  };

  session.unsubscribe = bridge.onEvent((ev) => {
    if (session.ws !== ws || !sessions.has(id)) return;
    if (ev.type === 'points') {
      if (session.pointsSent >= MAX_LIVE_POINTS) return;
      const count = ev.count;
      sendPoints(ws, ev.positions, ev.colors, 0, count);
      session.pointsSent += count;
      return;
    }
    if (ev.type === 'mesh') {
      session.lastMesh = { nv: ev.nv, nf: ev.nf };
      sendJson(ws, {
        type: 'scan-mesh-meta',
        vertices: ev.nv,
        triangles: ev.nf,
        object: session.device,
        elapsed: Date.now() - session.startedAt,
      });
      sendMesh(ws, { positions: ev.positions, colors: ev.colors, indices: ev.indices }, !!ev.colors);
      return;
    }
    switch (ev.event) {
      case 'progress':
        sendJson(ws, {
          type: 'scan-progress',
          progress: Math.min(0.95, (ev.frames || 0) / Math.max(1, ev.total || 1)),
          frames: ev.frames,
          total: ev.total,
          points: session.pointsSent,
        });
        break;
      case 'done':
        sendJson(ws, { type: 'scan-done', elapsed: ev.elapsed || Date.now() - session.startedAt, mode: 'real', framesUsed: ev.frames_used });
        finish();
        break;
      case 'error':
        sendJson(ws, { type: 'scan-error', message: (ev.detail || ev.code || 'ошибка съёмки') + (ev.code ? ' [' + ev.code + ']' : '') });
        finish();
        break;
      case 'cancelled':
        sendJson(ws, { type: 'scan-stopped', points: session.pointsSent, elapsed: Date.now() - session.startedAt });
        finish();
        break;
      default:
        break;
    }
  });

  return id;
}

export async function startScan(ws, params = {}) {
  // backend: 'auto' — реальный сканер, если доступен; 'demo' — всегда синтез
  if ((params.backend === 'auto' || params.backend == null) && (await bridge.available())) {
    return startRealScan(ws, params);
  }
  if (params.backend === 'auto' && !bridge.pyrealsense) {
    sendJson(ws, { type: 'scan-fallback', reason: bridge.lastError || 'мост съёмки не готов' });
  }
  return startDemoScan(ws, params);
}

function startDemoScan(ws, params = {}) {
  const id = crypto.randomUUID();
  const objectId = params.object || 'vase';
  const seed = params.seed != null ? Number(params.seed) : (Math.floor(Math.random() * 1e9));
  const rnd = mulberry32(seed ^ 0x9e3779b9);

  const built = buildObject(objectId, params, seed);
  const hasColors = !!built.colors;
  const targetPoints = Math.round(42000 * (params.density || 1) * ((QUALITY[params.quality] || QUALITY.standard).density));
  const cloud = samplePointCloud(built, targetPoints, rnd);

  const session = {
    id, ws, objectId, seed, built, hasColors,
    cloud, cloudSent: 0,
    timer: null, phase: 'init', stopped: false,
    startedAt: Date.now(),
  };
  sessions.set(id, session);

  sendJson(ws, {
    type: 'scan-started',
    id,
    object: { id: objectId, name: OBJECTS[objectId] ? OBJECTS[objectId].name : 'Объект', material: OBJECTS[objectId]?.material },
    silhouette: silhouetteProfile(objectId),
    seed,
    estimatedPoints: cloud.positions.length / 3,
  });

  const passes = 6;
  let pass = 0;
  const tickEvery = 110; // мс

  const initPause = 900;
  session.timer = setTimeout(() => {
    if (session.stopped) return;
    session.phase = 'calibration';
    sendJson(ws, { type: 'scan-phase', phase: 'calibration', label: 'Калибровка камеры и ИК-проектора' });
    session.timer = setTimeout(runPasses, 800);
  }, initPause);

  function runPasses() {
    if (session.stopped) return;
    const total = session.cloud.positions.length / 3;
    const perPass = Math.floor(total / passes);
    session.phase = 'scanning';
    const runPass = () => {
      if (session.stopped) return;
      if (pass >= passes) return finish();
      const passStart = pass * perPass;
      const passEnd = pass === passes - 1 ? total : (pass + 1) * perPass;
      sendJson(ws, { type: 'scan-phase', phase: 'scanning', pass: pass + 1, passes, label: `Сканирование — проход ${pass + 1} из ${passes}` });
      let cursor = passStart;
      const bandTicks = 7;
      let tick = 0;
      session.timer = setInterval(() => {
        if (session.stopped) { clearInterval(session.timer); return; }
        tick++;
        const target = passStart + Math.round(((passEnd - passStart) * tick) / bandTicks);
        const to = Math.min(passEnd, target);
        if (to > cursor) {
          sendPoints(ws, session.cloud.positions, session.cloud.colors, cursor, to);
          cursor = to;
          session.cloudSent = to;
        }
        const progress = (pass + (to - passStart) / (passEnd - passStart)) / passes;
        sendJson(ws, { type: 'scan-progress', progress: Math.min(0.99, progress), points: to, total });
        if (tick >= bandTicks) {
          clearInterval(session.timer);
          pass++;
          session.timer = setTimeout(runPass, 140);
        }
      }, tickEvery);
    };
    runPass();
  }

  function finish() {
    if (session.stopped) return;
    session.phase = 'fusion';
    sendJson(ws, { type: 'scan-phase', phase: 'fusion', label: 'Слияние облака точек, построение меша' });
    session.timer = setTimeout(() => {
      if (session.stopped) return;
      const nv = session.built.positions.length / 3;
      sendJson(ws, {
        type: 'scan-mesh-meta',
        vertices: nv,
        triangles: session.built.indices.length / 3,
        object: OBJECTS[session.objectId]?.name,
        elapsed: Date.now() - session.startedAt,
      });
      sendMesh(ws, session.built, session.hasColors);
      sendJson(ws, { type: 'scan-done', elapsed: Date.now() - session.startedAt });
      sessions.delete(id);
    }, 1000);
  }

  return id;
}

export function stopScan(ws) {
  for (const [id, s] of sessions) {
    if (s.ws === ws) {
      if (s.type === 'real') {
        bridge.stopSession(); // хелпер пришлёт 'cancelled' — сессию закроет обработчик
        continue;
      }
      s.stopped = true;
      if (s.timer) clearTimeout(s.timer);
      if (s.timer && s.timer.unref) s.timer.unref?.();
      try { clearInterval(s.timer); } catch {}
      sessions.delete(id);
      sendJson(ws, { type: 'scan-stopped', points: s.cloudSent, elapsed: Date.now() - s.startedAt });
    }
  }
}

export function cleanup(ws) {
  for (const [id, s] of sessions) {
    if (s.ws === ws) {
      if (s.type === 'real') bridge.stopSession();
      s.stopped = true;
      try { clearTimeout(s.timer); clearInterval(s.timer); } catch {}
      s.unsubscribe?.();
      sessions.delete(id);
    }
  }
}

export const OBJECT_LIST = Object.values(OBJECTS).map((o) => ({ id: o.id, name: o.name, material: o.material, height: o.height }));
