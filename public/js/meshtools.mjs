// Алгоритмы меша: статистика, правки, выделение, экспорт/импорт.
// Формат меша везде один: { positions: Float32Array, indices: Uint32Array, colors: Float32Array|null }

import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { triggerDownload } from './api.mjs';

export function cloneMesh(m) {
  return {
    positions: m.positions.slice(),
    indices: m.indices.slice(),
    colors: m.colors ? m.colors.slice() : null,
  };
}

export function computeNormals(positions, indices) {
  const nv = positions.length / 3;
  const normals = new Float32Array(nv * 3);
  for (let f = 0; f < indices.length; f += 3) {
    const a = indices[f] * 3, b = indices[f + 1] * 3, c = indices[f + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const ux = positions[b] - ax, uy = positions[b + 1] - ay, uz = positions[b + 2] - az;
    const vx = positions[c] - ax, vy = positions[c + 1] - ay, vz = positions[c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l;
  }
  return normals;
}

// Список рёбер, встречающихся один раз (границы дыр)
export function boundaryEdges(indices) {
  const map = new Map(); // key → [a, b]
  const key = (a, b) => (a < b ? a * 0x10000000 + b : b * 0x10000000 + a);
  for (let f = 0; f < indices.length; f += 3) {
    const t = [indices[f], indices[f + 1], indices[f + 2]];
    for (let e = 0; e < 3; e++) {
      const a = t[e], b = t[(e + 1) % 3];
      const k = key(a, b);
      if (map.has(k)) map.get(k).count++;
      else map.set(k, { a, b, count: 1 });
    }
  }
  const out = [];
  for (const { a, b, count } of map.values()) if (count === 1) out.push([a, b]);
  return out;
}

// Связные граничные петли
export function boundaryLoops(indices) {
  const edges = boundaryEdges(indices);
  const next = new Map(); // вершина → следующая по петле
  for (const [a, b] of edges) {
    if (!next.has(a)) next.set(a, b);
    else if (!next.has(b)) next.set(b, a);
  }
  const used = new Set();
  const loops = [];
  for (const [a] of edges) {
    if (used.has(a)) continue;
    const loop = [a];
    used.add(a);
    let cur = next.get(a);
    let guard = 0;
    while (cur != null && cur !== a && !used.has(cur) && guard++ < 100000) {
      loop.push(cur);
      used.add(cur);
      cur = next.get(cur);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

export function fillHoles(mesh) {
  const loops = boundaryLoops(mesh.indices);
  if (!loops.length) return { filled: 0, mesh };
  const positions = Array.from(mesh.positions);
  const colors = mesh.colors ? Array.from(mesh.colors) : null;
  const indices = Array.from(mesh.indices);
  let nv = positions.length / 3;
  let filled = 0;
  for (const loop of loops) {
    filled++;
    if (loop.length === 3) {
      indices.push(loop[0], loop[1], loop[2]);
      continue;
    }
    // центр петли + веер
    const cIdx = nv++;
    let cx = 0, cy = 0, cz = 0;
    for (const v of loop) { cx += positions[v * 3]; cy += positions[v * 3 + 1]; cz += positions[v * 3 + 2]; }
    positions[cIdx * 3] = cx / loop.length;
    positions[cIdx * 3 + 1] = cy / loop.length;
    positions[cIdx * 3 + 2] = cz / loop.length;
    if (colors) {
      let r = 0, g = 0, b = 0;
      for (const v of loop) { r += colors[v * 3]; g += colors[v * 3 + 1]; b += colors[v * 3 + 2]; }
      colors[cIdx * 3] = r / loop.length; colors[cIdx * 3 + 1] = g / loop.length; colors[cIdx * 3 + 2] = b / loop.length;
    }
    for (let i = 0; i < loop.length; i++) {
      indices.push(loop[i], loop[(i + 1) % loop.length], cIdx);
    }
  }
  return {
    filled,
    mesh: { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), colors: colors ? Float32Array.from(colors) : null },
  };
}

// CSR-список соседей вершин
export function adjacency(positions, indices) {
  const nv = positions.length / 3;
  const sets = new Array(nv);
  for (let f = 0; f < indices.length; f += 3) {
    const t = [indices[f], indices[f + 1], indices[f + 2]];
    for (let e = 0; e < 3; e++) {
      const a = t[e], b = t[(e + 1) % 3];
      if (!sets[a]) sets[a] = new Set();
      if (!sets[b]) sets[b] = new Set();
      sets[a].add(b); sets[b].add(a);
    }
  }
  const offsets = new Uint32Array(nv + 1);
  const list = [];
  for (let i = 0; i < nv; i++) {
    if (sets[i]) for (const n of sets[i]) list.push(n);
    offsets[i + 1] = list.length;
  }
  return { offsets, list: Uint32Array.from(list) };
}

function neighborsOf(adj, v) {
  return adj.list.subarray(adj.offsets[v], adj.offsets[v + 1]);
}

export function laplacianSmooth(mesh, iterations = 2, lambda = 0.5) {
  const { positions, indices, colors } = mesh;
  const nv = positions.length / 3;
  const adj = adjacency(positions, indices);
  const bEdges = boundaryEdges(indices);
  const fixed = new Uint8Array(nv);
  for (const [a, b] of bEdges) { fixed[a] = 1; fixed[b] = 1; }
  let src = positions.slice();
  let dst = new Float32Array(positions.length);
  for (let it = 0; it < iterations; it++) {
    for (let v = 0; v < nv; v++) {
      if (fixed[v]) { dst.set(src.subarray(v * 3, v * 3 + 3), v * 3); continue; }
      const ns = neighborsOf(adj, v);
      if (!ns.length) { dst.set(src.subarray(v * 3, v * 3 + 3), v * 3); continue; }
      let sx = 0, sy = 0, sz = 0;
      for (const n of ns) { sx += src[n * 3]; sy += src[n * 3 + 1]; sz += src[n * 3 + 2]; }
      sx /= ns.length; sy /= ns.length; sz /= ns.length;
      dst[v * 3] = src[v * 3] + lambda * (sx - src[v * 3]);
      dst[v * 3 + 1] = src[v * 3 + 1] + lambda * (sy - src[v * 3 + 1]);
      dst[v * 3 + 2] = src[v * 3 + 2] + lambda * (sz - src[v * 3 + 2]);
    }
    const t = src; src = dst; dst = t;
  }
  let out = src;
  if (out === dst) { /* чётное число итераций — результат в src */ }
  return { ...mesh, positions: out, colors };
}

// Упрощение: кластеризация вершин по сетке. Размер ячейки подбираем по площади
// силуэта (поверхность, а не объём), чтобы выйти примерно на целевую долю вершин.
export function decimate(mesh, targetRatio = 0.5) {
  const { positions, indices, colors } = mesh;
  const bb = bboxOf(mesh);
  const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) || 1;
  const area = 2 * (bb.size[0] * bb.size[1] + bb.size[1] * bb.size[2] + bb.size[0] * bb.size[2]) || diag * diag;
  const nv = positions.length / 3;
  const targetVerts = Math.max(24, nv * Math.min(0.95, Math.max(0.02, targetRatio)));
  const cell = Math.max(Math.sqrt(area / targetVerts), diag * 0.004, 0.4);
  const map = new Map();
  const reps = [];
  const remap = new Int32Array(positions.length / 3).fill(-1);
  for (let v = 0; v < positions.length / 3; v++) {
    const kx = Math.floor(positions[v * 3] / cell), ky = Math.floor(positions[v * 3 + 1] / cell), kz = Math.floor(positions[v * 3 + 2] / cell);
    const k = `${kx},${ky},${kz}`;
    let r = map.get(k);
    if (r == null) {
      r = reps.length;
      map.set(k, r);
      reps.push({ x: positions[v * 3], y: positions[v * 3 + 1], z: positions[v * 3 + 2], r: colors ? colors[v * 3] : 0, g: colors ? colors[v * 3 + 1] : 0, b: colors ? colors[v * 3 + 2] : 0, n: 1 });
    }
    remap[v] = r;
  }
  const outPos = new Float32Array(reps.length * 3);
  const outCol = colors ? new Float32Array(reps.length * 3) : null;
  reps.forEach((r, i) => {
    outPos[i * 3] = r.x / r.n; outPos[i * 3 + 1] = r.y / r.n; outPos[i * 3 + 2] = r.z / r.n;
    if (outCol) { outCol[i * 3] = r.r / r.n; outCol[i * 3 + 1] = r.g / r.n; outCol[i * 3 + 2] = r.b / r.n; }
  });
  const outIdx = [];
  for (let f = 0; f < indices.length; f += 3) {
    const a = remap[indices[f]], b = remap[indices[f + 1]], c = remap[indices[f + 2]];
    if (a === b || b === c || a === c) continue;
    outIdx.push(a, b, c);
  }
  return { positions: outPos, indices: Uint32Array.from(outIdx), colors: outCol };
}

// Компоненты связности по граням
export function faceComponents(positions, indices) {
  const nf = indices.length / 3;
  const edgeFace = new Map();
  const key = (a, b) => (a < b ? a * 0x10000000 + b : b * 0x10000000 + a);
  for (let f = 0; f < nf; f++) {
    for (let e = 0; e < 3; e++) {
      const a = indices[f * 3 + e], b = indices[f * 3 + (e + 1) % 3];
      const k = key(a, b);
      if (!edgeFace.has(k)) edgeFace.set(k, []);
      edgeFace.get(k).push(f);
    }
  }
  const parent = new Uint32Array(nf);
  for (let i = 0; i < nf; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  for (const faces of edgeFace.values()) {
    for (let i = 1; i < faces.length; i++) union(faces[0], faces[i]);
  }
  const comps = new Map(); // root → faces[]
  for (let f = 0; f < nf; f++) {
    const r = find(f);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r).push(f);
  }
  return Array.from(comps.values());
}

export function componentCount(mesh) {
  return mesh.indices.length ? faceComponents(mesh.positions, mesh.indices).length : 0;
}

// Убрать мелкие «крошки» вокруг основного объекта
export function removeSmallParts(mesh, minFaces) {
  const comps = faceComponents(mesh.positions, mesh.indices);
  if (comps.length <= 1) return { removed: 0, removedFaces: 0, mesh };
  comps.sort((a, b) => b.length - a.length);
  const drop = new Set();
  let removedFaces = 0;
  for (let i = 1; i < comps.length; i++) {
    if (comps[i].length < minFaces) {
      for (const f of comps[i]) drop.add(f);
      removedFaces += comps[i].length;
    }
  }
  if (!drop.size) return { removed: 0, removedFaces: 0, mesh };
  const outIdx = [];
  for (let f = 0; f < mesh.indices.length / 3; f++) {
    if (!drop.has(f)) outIdx.push(mesh.indices[f * 3], mesh.indices[f * 3 + 1], mesh.indices[f * 3 + 2]);
  }
  return {
    removed: drop.size ? comps.length - 1 : 0,
    removedFaces,
    mesh: compactMesh({ ...mesh, indices: Uint32Array.from(outIdx) }),
  };
}

// Сварить совпадающие вершины
export function weldVertices(mesh, eps = 0.05) {
  const { positions, indices, colors } = mesh;
  const nv = positions.length / 3;
  const map = new Map();
  const remap = new Int32Array(nv).fill(-1);
  const outPos = [];
  const outCol = colors ? [] : null;
  for (let v = 0; v < nv; v++) {
    const kx = Math.round(positions[v * 3] / eps), ky = Math.round(positions[v * 3 + 1] / eps), kz = Math.round(positions[v * 3 + 2] / eps);
    const k = `${kx},${ky},${kz}`;
    let r = map.get(k);
    if (r == null) {
      r = outPos.length / 3;
      map.set(k, r);
      outPos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      if (outCol) outCol.push(colors[v * 3], colors[v * 3 + 1], colors[v * 3 + 2]);
    }
    remap[v] = r;
  }
  const outIdx = [];
  for (let f = 0; f < indices.length; f += 3) {
    const a = remap[indices[f]], b = remap[indices[f + 1]], c = remap[indices[f + 2]];
    if (a === b || b === c || a === c) continue;
    outIdx.push(a, b, c);
  }
  return {
    positions: Float32Array.from(outPos),
    indices: Uint32Array.from(outIdx),
    colors: outCol ? Float32Array.from(outCol) : null,
  };
}

// Сжать меш — выбросить осиротевшие вершины
export function compactMesh(mesh) {
  const used = new Uint8Array(mesh.positions.length / 3);
  for (const i of mesh.indices) used[i] = 1;
  const remap = new Int32Array(used.length).fill(-1);
  const outPos = [];
  const outCol = mesh.colors ? [] : null;
  for (let v = 0; v < used.length; v++) {
    if (!used[v]) continue;
    remap[v] = outPos.length / 3;
    outPos.push(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]);
    if (outCol) outCol.push(mesh.colors[v * 3], mesh.colors[v * 3 + 1], mesh.colors[v * 3 + 2]);
  }
  const outIdx = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < mesh.indices.length; i++) outIdx[i] = remap[mesh.indices[i]];
  return { positions: Float32Array.from(outPos), indices: outIdx, colors: outCol ? Float32Array.from(outCol) : null };
}

// Удалить вершины по маске (вместе с гранями)
export function deleteVertices(mesh, mask) {
  const keep = [];
  const remap = new Int32Array(mask.length).fill(-1);
  for (let v = 0; v < mask.length; v++) if (!mask[v]) keep.push(v);
  const outPos = new Float32Array(keep.length * 3);
  const outCol = mesh.colors ? new Float32Array(keep.length * 3) : null;
  keep.forEach((v, i) => {
    remap[v] = i;
    outPos[i * 3] = mesh.positions[v * 3];
    outPos[i * 3 + 1] = mesh.positions[v * 3 + 1];
    outPos[i * 3 + 2] = mesh.positions[v * 3 + 2];
    if (outCol) { outCol[i * 3] = mesh.colors[v * 3]; outCol[i * 3 + 1] = mesh.colors[v * 3 + 1]; outCol[i * 3 + 2] = mesh.colors[v * 3 + 2]; }
  });
  const outIdx = [];
  for (let f = 0; f < mesh.indices.length; f += 3) {
    const a = remap[mesh.indices[f]], b = remap[mesh.indices[f + 1]], c = remap[mesh.indices[f + 2]];
    if (a < 0 || b < 0 || c < 0) continue;
    outIdx.push(a, b, c);
  }
  return { positions: outPos, indices: Uint32Array.from(outIdx), colors: outCol };
}

// ---------- Геометрия ----------
export function bboxOf(mesh, mask = null) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    if (mask && !mask[v]) continue;
    for (let d = 0; d < 3; d++) {
      const val = mesh.positions[v * 3 + d];
      if (val < min[d]) min[d] = val;
      if (val > max[d]) max[d] = val;
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0, 0, 0] };
  return {
    min, max,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

export function volumeOf(mesh) {
  let vol = 0;
  for (let f = 0; f < mesh.indices.length; f += 3) {
    const a = mesh.indices[f] * 3, b = mesh.indices[f + 1] * 3, c = mesh.indices[f + 2] * 3;
    const ax = mesh.positions[a], ay = mesh.positions[a + 1], az = mesh.positions[a + 2];
    const bx = mesh.positions[b], by = mesh.positions[b + 1], bz = mesh.positions[b + 2];
    const cx = mesh.positions[c], cy = mesh.positions[c + 1], cz = mesh.positions[c + 2];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(vol) / 1000; // мм³ → см³
}

export function transformRegion(mesh, mask, { translate = [0, 0, 0], rotateDeg = [0, 0, 0], scale = 1, pivot = null }) {
  const p = pivot || bboxOf(mesh, mask).center;
  const [rx, ry, rz] = rotateDeg.map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    if (mask && !mask[v]) continue;
    let x = (mesh.positions[v * 3] - p[0]) * scale;
    let y = (mesh.positions[v * 3 + 1] - p[1]) * scale;
    let z = (mesh.positions[v * 3 + 2] - p[2]) * scale;
    // YXZ
    let x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    let y1 = y * cx - z1 * sx, z2 = y * sx + z1 * cx;
    let x2 = x1 * cz - y1 * sz, y2 = x1 * sz + y1 * cz;
    mesh.positions[v * 3] = x2 + p[0] + translate[0];
    mesh.positions[v * 3 + 1] = y2 + p[1] + translate[1];
    mesh.positions[v * 3 + 2] = z2 + p[2] + translate[2];
  }
  return mesh;
}

export function moveVertices(mesh, mask, delta) {
  for (let v = 0; v < mask.length; v++) {
    if (!mask[v]) continue;
    mesh.positions[v * 3] += delta[0];
    mesh.positions[v * 3 + 1] += delta[1];
    mesh.positions[v * 3 + 2] += delta[2];
  }
  return mesh;
}

export function centerMesh(mesh) {
  const bb = bboxOf(mesh);
  transformRegion(mesh, null, { translate: [-bb.center[0], -bb.min[1], -bb.center[2]] });
  return mesh;
}

export function dropToFloor(mesh) {
  const bb = bboxOf(mesh);
  transformRegion(mesh, null, { translate: [0, -bb.min[1], 0] });
  return mesh;
}

// ---------- Выделение ----------
export function growSelection(mask, adj) {
  const out = new Uint8Array(mask);
  for (let v = 0; v < mask.length; v++) {
    if (mask[v]) continue;
    const ns = neighborsOf(adj, v);
    for (const n of ns) if (mask[n]) { out[v] = 1; break; }
  }
  return out;
}

export function shrinkSelection(mask, adj) {
  const out = new Uint8Array(mask.length);
  for (let v = 0; v < mask.length; v++) {
    if (!mask[v]) continue;
    const ns = neighborsOf(adj, v);
    let all = ns.length > 0;
    for (const n of ns) if (!mask[n]) { all = false; break; }
    out[v] = all ? 1 : 0;
  }
  return out;
}

export function invertSelection(mask) {
  const out = new Uint8Array(mask.length);
  for (let v = 0; v < mask.length; v++) out[v] = mask[v] ? 0 : 1;
  return out;
}

export function selectionCount(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

// ---------- Экспорт ----------
export function toSTL(mesh) {
  const normals = computeNormals(mesh.positions, mesh.indices);
  const nf = mesh.indices.length / 3;
  const buf = new ArrayBuffer(84 + nf * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, nf, true);
  let off = 84;
  for (let f = 0; f < nf; f++) {
    const a = mesh.indices[f * 3], b = mesh.indices[f * 3 + 1], c = mesh.indices[f * 3 + 2];
    const nx = (normals[a * 3] + normals[b * 3] + normals[c * 3]) / 3;
    const ny = (normals[a * 3 + 1] + normals[b * 3 + 1] + normals[c * 3 + 1]) / 3;
    const nz = (normals[a * 3 + 2] + normals[b * 3 + 2] + normals[c * 3 + 2]) / 3;
    dv.setFloat32(off, nx, true); dv.setFloat32(off + 4, ny, true); dv.setFloat32(off + 8, nz, true);
    off += 12;
    for (const v of [a, b, c]) {
      dv.setFloat32(off, mesh.positions[v * 3], true);
      dv.setFloat32(off + 4, mesh.positions[v * 3 + 1], true);
      dv.setFloat32(off + 8, mesh.positions[v * 3 + 2], true);
      off += 12;
    }
    dv.setUint16(off, 0, true); off += 2;
  }
  return new Blob([buf], { type: 'model/stl' });
}

export function toOBJ(mesh, name = 'sense_scan') {
  const lines = ['# Sense Studio — экспорт OBJ', `o ${name}`];
  const hasCol = !!mesh.colors;
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    if (hasCol) {
      lines.push(`v ${mesh.positions[v * 3].toFixed(4)} ${mesh.positions[v * 3 + 1].toFixed(4)} ${mesh.positions[v * 3 + 2].toFixed(4)} ${mesh.colors[v * 3].toFixed(4)} ${mesh.colors[v * 3 + 1].toFixed(4)} ${mesh.colors[v * 3 + 2].toFixed(4)}`);
    } else {
      lines.push(`v ${mesh.positions[v * 3].toFixed(4)} ${mesh.positions[v * 3 + 1].toFixed(4)} ${mesh.positions[v * 3 + 2].toFixed(4)}`);
    }
  }
  for (let f = 0; f < mesh.indices.length; f += 3) {
    lines.push(`f ${mesh.indices[f] + 1} ${mesh.indices[f + 1] + 1} ${mesh.indices[f + 2] + 1}`);
  }
  return new Blob([lines.join('\n')], { type: 'model/obj' });
}

export function toPLY(mesh) {
  const nv = mesh.positions.length / 3;
  const nf = mesh.indices.length / 3;
  const hasCol = !!mesh.colors;
  const header =
    'ply\nformat binary_little_endian 1.0\ncomment Sense Studio export\n' +
    `element vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\n` +
    (hasCol ? 'property uchar red\nproperty uchar green\nproperty uchar blue\n' : '') +
    `element face ${nf}\nproperty list uchar int vertex_indices\nend_header\n`;
  const hBytes = new TextEncoder().encode(header);
  const vLen = nv * (12 + (hasCol ? 3 : 0));
  const fLen = nf * 13;
  const buf = new Uint8Array(hBytes.length + vLen + fLen);
  buf.set(hBytes, 0);
  const dv = new DataView(buf.buffer);
  let off = hBytes.length;
  for (let v = 0; v < nv; v++) {
    dv.setFloat32(off, mesh.positions[v * 3], true);
    dv.setFloat32(off + 4, mesh.positions[v * 3 + 1], true);
    dv.setFloat32(off + 8, mesh.positions[v * 3 + 2], true);
    off += 12;
    if (hasCol) {
      dv.setUint8(off, Math.min(255, mesh.colors[v * 3] * 255));
      dv.setUint8(off + 1, Math.min(255, mesh.colors[v * 3 + 1] * 255));
      dv.setUint8(off + 2, Math.min(255, mesh.colors[v * 3 + 2] * 255));
      off += 3;
    }
  }
  for (let f = 0; f < nf; f++) {
    dv.setUint8(off, 3); off += 1;
    dv.setInt32(off, mesh.indices[f * 3], true);
    dv.setInt32(off + 4, mesh.indices[f * 3 + 1], true);
    dv.setInt32(off + 8, mesh.indices[f * 3 + 2], true);
    off += 12;
  }
  return new Blob([buf], { type: 'application/octet-stream' });
}

export function exportMesh(mesh, format, baseName = 'scan') {
  const name = baseName.replace(/[^\wа-яёА-ЯЁ -]/g, '').trim() || 'scan';
  if (format === 'stl') triggerDownload(`${name}.stl`, toSTL(mesh));
  else if (format === 'obj') triggerDownload(`${name}.obj`, toOBJ(mesh, name));
  else triggerDownload(`${name}.ply`, toPLY(mesh));
}

// ---------- Импорт ----------
export function geometryToMesh(geometry) {
  let g = geometry.index ? geometry.toNonIndexed() : geometry;
  const posAttr = g.attributes.position;
  if (!posAttr) throw new Error('В файле нет позиций вершин');
  const nv = posAttr.count;
  const positions = new Float32Array(nv * 3);
  positions.set(posAttr.array.subarray(0, nv * 3));
  const indices = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) indices[i] = i;
  const colAttr = g.attributes.color;
  let colors = null;
  if (colAttr) {
    colors = new Float32Array(nv * 3);
    colors.set(colAttr.array.subarray(0, nv * 3));
  }
  // единицы файлов могут быть в метрах — Sense работает в мм
  const bb = bboxOf({ positions, indices, colors });
  const diag = Math.hypot(bb.size[0], bb.size[1], bb.size[2]);
  if (diag > 0 && diag < 50) {
    for (let i = 0; i < positions.length; i++) positions[i] *= 1000; // м → мм
  }
  return weldVertices({ positions, indices, colors }, 0.02);
}

export async function importFile(file) {
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext === 'stl') {
    const g = new STLLoader().parse(await file.arrayBuffer());
    return geometryToMesh(g);
  }
  if (ext === 'ply') {
    const g = new PLYLoader().parse(await file.arrayBuffer());
    return geometryToMesh(g);
  }
  if (ext === 'obj') {
    const text = await file.text();
    const group = new OBJLoader().parse(text);
    const geoms = [];
    group.traverse((o) => { if (o.isMesh && o.geometry) geoms.push(o.geometry); });
    if (!geoms.length) throw new Error('В OBJ нет мешей');
    const merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
    return geometryToMesh(merged);
  }
  if (ext === 'smesh') {
    const { decodeMesh } = await import('./api.mjs');
    return decodeMesh(await file.arrayBuffer());
  }
  throw new Error('Формат не поддерживается: ' + ext);
}
