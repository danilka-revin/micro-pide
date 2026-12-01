// REST + WebSocket клиент и формат SMESH (обмен мешами с сервером).
//
// SMESH: 'SMES' u32 | ver u16 | flags u16 (bit0 — цвета) | nv u32 | nf u32 |
//        positions f32×3nv | [colors f32×3nv] | indices u32×3nf

const wshandlers = new Set();
let ws = null;
let wsWanted = false;

export function connectWS() {
  wsWanted = true;
  openWS();
}

function openWS() {
  if (!wsWanted) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  try {
    ws = new WebSocket(`${proto}//${location.host}/ws`);
  } catch {
    setTimeout(openWS, 3000);
    return;
  }
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => emit({ type: 'ws-open' });
  ws.onclose = () => {
    emit({ type: 'ws-close' });
    ws = null;
    if (wsWanted) setTimeout(openWS, 2500);
  };
  ws.onerror = () => { try { ws?.close(); } catch { /* уже закрыт */ } };
  ws.onmessage = (ev) => {
    if (typeof ev.data === 'string') {
      try { emit(JSON.parse(ev.data)); } catch { /* мусор игнорируем */ }
      return;
    }
    parseBinary(new DataView(ev.data));
  };
}

function emit(msg) {
  for (const cb of wshandlers) cb(msg);
}

export function onScanEvent(cb) {
  wshandlers.add(cb);
  return () => wshandlers.delete(cb);
}

function parseBinary(dv) {
  const kind = dv.getUint8(0);
  if (kind === 0) {
    try { emit(JSON.parse(new TextDecoder().decode(new Uint8Array(dv.buffer, 1)))); } catch { /* игнор */ }
  } else if (kind === 1) {
    const count = dv.getUint32(1, true);
    const hasColors = dv.getUint32(5, true);
    const posBytes = count * 12;
    const body = new Uint8Array(dv.buffer, dv.byteOffset + 9);
    const positions = new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + posBytes));
    let colors = null;
    if (hasColors) {
      colors = new Float32Array(body.buffer.slice(body.byteOffset + posBytes, body.byteOffset + posBytes * 2));
    }
    emit({ type: 'scan-points', positions, colors, count });
  } else if (kind === 2) {
    const nv = dv.getUint32(1, true);
    const nf = dv.getUint32(5, true);
    const hasColors = dv.getUint8(9) === 1;
    const posBytes = nv * 12;
    const colBytes = hasColors ? nv * 12 : 0;
    const body = new Uint8Array(dv.buffer, dv.byteOffset + 10);
    const positions = new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + posBytes));
    const colors = hasColors ? new Float32Array(body.buffer.slice(body.byteOffset + posBytes, body.byteOffset + posBytes + colBytes)) : null;
    const idxRaw = new Uint8Array(body.buffer, body.byteOffset + posBytes + colBytes, nf * 12);
    const indices = new Uint32Array(idxRaw.buffer.slice(idxRaw.byteOffset, idxRaw.byteOffset + nf * 12));
    emit({ type: 'scan-mesh', positions, colors, indices });
  }
}

export function sendWS(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

// ---------- REST ----------
async function req(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    let msg = 'Ошибка ' + res.status;
    try { msg = (await res.json()).error || msg; } catch { /* нет тела */ }
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  health: () => req('/api/health'),
  devices: () => req('/api/devices'),
  captureDiag: () => req('/api/capture/diag'),
  quitApp: () => req('/api/app/quit', { method: 'POST' }),
  objects: () => req('/api/objects'),
  scans: () => req('/api/scans'),
  deleteScan: (id) => req(`/api/scans/${id}`, { method: 'DELETE' }),
  renameScan: (id, name) => req(`/api/scans/${id}/rename`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }),
  updateCheck: () => req('/api/update/check'),
  updateRun: () => req('/api/update/run', { method: 'POST' }),
  updateStatus: () => req('/api/update/status'),

  saveScan: async ({ name, params, stats, thumbnail, mesh }) => {
    const meshB64 = encodeMesh(mesh);
    return req('/api/scans/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, params, stats, thumbnail, meshB64 }),
    });
  },

  loadMesh: async (id) => {
    const res = await fetch(`/api/scans/${id}/mesh`);
    if (!res.ok) throw new Error('Не удалось загрузить меш');
    const buf = await res.arrayBuffer();
    return decodeMesh(buf);
  },
};

// ---------- SMESH ----------
export function encodeMesh({ positions, colors, indices }) {
  const nv = positions.length / 3;
  const nf = indices.length / 3;
  const hasColors = !!colors;
  const buf = new ArrayBuffer(12 + nv * 12 + (hasColors ? nv * 12 : 0) + nf * 12);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x534d4553, false); // 'SMES'
  dv.setUint16(4, 1, true);
  dv.setUint16(6, hasColors ? 1 : 0, true);
  dv.setUint32(8, nv, true);
  dv.setUint32(12, nf, true);
  let off = 16;
  new Uint8Array(buf, off, positions.byteLength).set(new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength));
  off += positions.byteLength;
  if (hasColors) {
    new Uint8Array(buf, off, colors.byteLength).set(new Uint8Array(colors.buffer, colors.byteOffset, colors.byteLength));
    off += colors.byteLength;
  }
  const idx32 = indices instanceof Uint32Array ? indices : Uint32Array.from(indices);
  new Uint8Array(buf, off, idx32.byteLength).set(new Uint8Array(idx32.buffer, idx32.byteOffset, idx32.byteLength));
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

export function decodeMesh(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, false) !== 0x534d4553) throw new Error('Некорректный SMESH');
  const hasColors = dv.getUint16(6, true) & 1;
  const nv = dv.getUint32(8, true);
  const nf = dv.getUint32(12, true);
  let off = 16;
  const positions = new Float32Array(buf.slice(off, off + nv * 12)); off += nv * 12;
  const colors = hasColors ? new Float32Array(buf.slice(off, off + nv * 12)) : null;
  if (hasColors) off += nv * 12;
  const indices = new Uint32Array(buf.slice(off, off + nf * 12));
  return { positions, colors, indices };
}

export function downloadJSON(name, text) {
  const blob = new Blob([text], { type: 'application/json' });
  triggerDownload(name, blob);
}

export function triggerDownload(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
}
