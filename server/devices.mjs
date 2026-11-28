// Определение 3D-сканеров и бэкендов на машине, где запущена студия.
// Sense 1 (2013) — камера PrimeSense (VID 1d27), работает через OpenNI2.
// Sense 2 (2016) — камера Intel RealSense SR300/R200 (VID 8086), работает через librealsense2.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const KNOWN_DEVICES = [
  { vid: '1d27', pid: null, name: 'PrimeSense / 3D Systems Sense (Carmine, Capri)', backend: 'openni2', hint: 'Sense 1' },
  { vid: '8086', pid: '0b48', name: 'Intel RealSense SR300', backend: 'librealsense', hint: 'основа Sense 2' },
  { vid: '8086', pid: '0b80', name: 'Intel RealSense R200', backend: 'librealsense', hint: 'Sense 2 / R200' },
  { vid: '8086', pid: '0ad3', name: 'Intel RealSense D4xx', backend: 'librealsense', hint: 'совместим через librealsense2' },
];

function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout }, (err, stdout, stderr) => {
        resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    } catch {
      resolve({ ok: false, stdout: '', stderr: 'spawn failed' });
    }
  });
}

function hex2(s) { return s.toLowerCase().replace(/^0x/, '').padStart(4, '0'); }

export async function listUsb() {
  const platform = os.platform();
  const out = [];
  if (platform === 'linux') {
    const r = await run('lsusb', []);
    if (r.ok) {
      for (const line of r.stdout.split('\n')) {
        const m = line.match(/ID\s+([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\s+(.*)$/);
        if (m) out.push({ vid: hex2(m[1]), pid: hex2(m[2]), product: m[3].trim() });
      }
    }
  } else if (platform === 'darwin') {
    const r = await run('system_profiler', ['SPUSBDataType', '-json'], 6000);
    if (r.ok) {
      const walk = (items) => {
        for (const it of items || []) {
          const vid = it.product_id != null ? hex2(it.product_id.replace('0x', '')) : null;
          const pidRaw = it.vendor_id != null ? it.vendor_id.replace('0x', '') : null;
          if (vid && pidRaw) out.push({ vid: hex2(pidRaw), pid: vid, product: it._name || 'USB device' });
          if (it._items) walk(it._items);
        }
      };
      try { walk(JSON.parse(r.stdout).SPUSBDataType || []); } catch { /* пусто */ }
    }
  }
  return out;
}

async function findLib(patterns) {
  // Ищем библиотеку в ldconfig, PATH и типовых каталогах
  if (os.platform() === 'linux') {
    const ld = await run('sh', ['-c', "ldconfig -p 2>/dev/null | grep -iE '" + patterns.ldconfig + "' | head -2"]);
    if (ld.ok && ld.stdout.trim()) return { found: true, detail: ld.stdout.trim().split('\n')[0].trim() };
    const which = await run('sh', ['-c', 'command -v ' + patterns.cmd]);
    if (which.ok && which.stdout.trim()) return { found: true, detail: which.stdout.trim() };
    for (const p of patterns.paths) {
      if (fs.existsSync(p)) return { found: true, detail: p };
    }
  } else if (os.platform() === 'win32') {
    for (const p of patterns.winPaths) {
      if (fs.existsSync(p)) return { found: true, detail: p };
    }
    const which = await run('sh', ['-c', 'command -v ' + patterns.cmd]);
    if (which.ok && which.stdout.trim()) return { found: true, detail: which.stdout.trim() };
  }
  return { found: false, detail: null };
}

export async function getDeviceReport() {
  const usb = await listUsb();
  const devices = [];
  for (const d of usb) {
    const known = KNOWN_DEVICES.find((k) => k.vid === d.vid && (k.pid == null || k.pid === d.pid));
    if (known) devices.push({ ...d, ...known, matched: true });
  }

  const openni = await findLib({
    cmd: 'NiViewer',
    ldconfig: 'libOpenNI\\.so|libOpenNI2\\.so',
    paths: ['/usr/lib/libOpenNI2.so', '/usr/local/lib/libOpenNI2.so', '/usr/lib/OpenNI2', '/opt/OpenNI2'],
    winPaths: ['C:\\Program Files\\OpenNI2'],
  });
  const librealsense = await findLib({
    cmd: 'rs-enumerate-devices',
    ldconfig: 'librealsense2\\.so',
    paths: ['/usr/lib/x86_64-linux-gnu/librealsense2.so', '/usr/local/lib/librealsense2.so'],
    winPaths: ['C:\\Program Files (x86)\\Intel RealSense SDK 2.0'],
  });

  const backends = [
    {
      id: 'demo',
      name: 'Демонстрационный сканер',
      device: 'Синтез облака точек',
      status: 'ready',
      detail: 'Всегда доступен. Генерирует скан заданного объекта — для знакомства с интерфейсом и проверки редактора',
    },
    {
      id: 'openni2',
      name: 'OpenNI2',
      device: '3D Systems Sense (1-е поколение) · PrimeSense',
      status: openni.found ? 'ready' : 'not-found',
      detail: openni.found ? openni.detail : 'Библиотека libOpenNI2 не найдена. Установите OpenNI2 + udev-правило для VID 1d27',
    },
    {
      id: 'librealsense',
      name: 'librealsense2',
      device: '3D Systems Sense 2 · Intel RealSense SR300/R200',
      status: librealsense.found ? 'ready' : 'not-found',
      detail: librealsense.found ? librealsense.detail : 'Библиотека librealsense2 не найдена. Установите SDK Intel RealSense 2.0',
    },
  ];

  return {
    platform: os.platform(),
    release: os.release(),
    usbCount: usb.length,
    usb,
    devices,
    backends,
    serverTime: new Date().toISOString(),
  };
}
