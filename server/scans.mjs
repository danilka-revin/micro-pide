// Библиотека сканов: data/scans/<id>/ — meta.json (описание, превью) + mesh.bin (формат SMESH).
// SMESH: 'SMES' | ver u16 | flags u16 (bit0 — есть цвета) | nv u32 | nf u32 |
//        positions f32×3nv | [colors f32×3nv] | indices u32×3nf

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.join(process.cwd(), 'data', 'scans');

function ensureDir() {
  fs.mkdirSync(ROOT, { recursive: true });
}

export function saveScan({ name, params, stats, thumbnail, meshB64 }) {
  ensureDir();
  const id = crypto.randomUUID().slice(0, 8);
  const dir = path.join(ROOT, id);
  fs.mkdirSync(dir, { recursive: true });

  const buf = Buffer.from(meshB64, 'base64');
  if (buf.length < 16 || buf.readUInt32BE(0) !== 0x534d4553) {
    throw new Error('Некорректный формат SMESH');
  }
  fs.writeFileSync(path.join(dir, 'mesh.bin'), buf);

  const meta = {
    id,
    name: String(name || 'Без имени').slice(0, 120),
    created: new Date().toISOString(),
    params: params || null,
    stats: stats || {},
    thumbnail: thumbnail || null,
  };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
  return meta;
}

export function listScans() {
  ensureDir();
  const out = [];
  for (const id of fs.readdirSync(ROOT)) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(ROOT, id, 'meta.json'), 'utf8'));
      out.push(meta);
    } catch { /* пропускаем повреждённые записи */ }
  }
  out.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  return out;
}

export function readMesh(id) {
  const file = path.join(ROOT, id, 'mesh.bin');
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file);
}

export function deleteScan(id) {
  const dir = path.join(ROOT, id);
  if (!dir.startsWith(ROOT) || !fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

export function renameScan(id, name) {
  const file = path.join(ROOT, id, 'meta.json');
  if (!fs.existsSync(file)) return null;
  const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
  meta.name = String(name || meta.name).slice(0, 120);
  fs.writeFileSync(file, JSON.stringify(meta));
  return meta;
}
