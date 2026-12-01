// Определение 3D-сканеров и бэкендов на машине, где запущена студия.
// Sense 1 (2013) — камера PrimeSense (VID 1d27), работает через OpenNI2.
// Sense 2 (2016) — камера Intel RealSense SR300/R200 (VID 8086), через librealsense2.
// Детект: Linux — /sys/bus/usb/devices напрямую + lsusb как запаска;
//         Windows — PowerShell (Win32_PnPEntity); macOS — system_profiler.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Известные камеры: vid → { pid → описание }; pid null = весь VID
const KNOWN_DEVICES = [
  { vid: '1d27', pid: null, name: 'PrimeSense', backend: 'openni2', hint: 'Sense 1 · PrimeSense', note: 'камера 3D Systems Sense 1-го поколения (Carmine / Capri)' },
  { vid: '8086', pid: '0b48', name: 'Intel RealSense SR300', backend: 'librealsense', hint: 'Sense 2 · SR300', note: 'камера 3D Systems Sense 2-го поколения' },
  { vid: '8086', pid: '0b80', name: 'Intel RealSense R200', backend: 'librealsense', hint: 'Sense 2 · R200', note: 'камера 3D Systems Sense 2 / Intel R200' },
  { vid: '8086', pid: '0b64', name: 'Intel RealSense F200', backend: 'librealsense', hint: 'RealSense F200', note: 'совместима через librealsense2 (legacy)' },
  { vid: '8086', pid: '0ad1', name: 'Intel RealSense D415', backend: 'librealsense', hint: 'RealSense D415', note: 'совместима через librealsense2' },
  { vid: '8086', pid: '0ad3', name: 'Intel RealSense D435', backend: 'librealsense', hint: 'RealSense D435', note: 'совместима через librealsense2' },
  { vid: '8086', pid: '0b07', name: 'Intel RealSense D405', backend: 'librealsense', hint: 'RealSense D405', note: 'совместима через librealsense2' },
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

function hex4(s) {
  return String(s || '').toLowerCase().replace(/^0x/, '').replace(/[^0-9a-f]/g, '').padStart(4, '0').slice(-4);
}

async function listUsbLinux() {
  const out = [];
  // Прямое чтение /sys — работает без lsusb и без прав
  const base = '/sys/bus/usb/devices';
  let entries = [];
  try { entries = fs.readdirSync(base); } catch { /* нет sysfs */ }
  for (const e of entries) {
    if (/^usb\d+$/.test(e) || e.includes(':')) continue; // хабы и интерфейсы не нужны
    const dir = path.join(base, e);
    let vid, pid, product, manufacturer, syspath = dir;
    try {
      vid = hex4(fs.readFileSync(path.join(dir, 'idVendor'), 'utf8'));
      pid = hex4(fs.readFileSync(path.join(dir, 'idProduct'), 'utf8'));
      try { product = fs.readFileSync(path.join(dir, 'product'), 'utf8').trim(); } catch { product = ''; }
      try { manufacturer = fs.readFileSync(path.join(dir, 'manufacturer'), 'utf8').trim(); } catch { manufacturer = ''; }
    } catch { continue; }
    if (!/^[0-9a-f]{4}$/.test(vid) || !/^[0-9a-f]{4}$/.test(pid)) continue;
    out.push({ vid, pid, product: [manufacturer, product].filter(Boolean).join(' ') || 'USB device', syspath });
  }
  if (out.length) return out;
  // Запаска: lsusb
  const r = await run('lsusb', []);
  if (r.ok) {
    for (const line of r.stdout.split('\n')) {
      const m = line.match(/ID\s+([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\s+(.*)$/);
      if (m) out.push({ vid: hex4(m[1]), pid: hex4(m[2]), product: m[3].trim() });
    }
  }
  return out;
}

async function listUsbWindows() {
  const out = [];
  const r = await run('powershell.exe', [
    '-NoProfile', '-Command',
    "Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { $_.DeviceID -match 'VID_[0-9A-F]{4}&PID_[0-9A-F]{4}' } | ForEach-Object { $_.DeviceID + '|' + $_.Name }",
  ], 9000);
  if (r.ok) {
    for (const line of r.stdout.split('\n')) {
      const m = line.match(/VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})(.*)\|(.*)$/);
      if (m) out.push({ vid: hex4(m[1]), pid: hex4(m[2]), product: (m[4] || '').trim() || 'USB device' });
    }
  }
  if (!out.length) {
    const p = await run('pnputil.exe', ['/enum-devices', '/connected'], 8000);
    if (p.ok) {
      for (const line of p.stdout.split('\n')) {
        const m = line.match(/VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})/);
        if (m) out.push({ vid: hex4(m[1]), pid: hex4(m[2]), product: 'USB device' });
      }
    }
  }
  return out;
}

async function listUsbMac() {
  const out = [];
  const r = await run('system_profiler', ['SPUSBDataType', '-json'], 8000);
  if (r.ok) {
    const walk = (items) => {
      for (const it of items || []) {
        const pid = it.product_id != null ? hex4(String(it.product_id)) : null;
        const vid = it.vendor_id != null ? hex4(String(it.vendor_id)) : null;
        if (pid && vid) out.push({ vid, pid, product: it._name || 'USB device' });
        if (it._items) walk(it._items);
      }
    };
    try { walk(JSON.parse(r.stdout).SPUSBDataType || []); } catch { /* пусто */ }
  }
  return out;
}

async function listVideoNodes() {
  if (os.platform() !== 'linux') return [];
  const nodes = [];
  try {
    for (const f of fs.readdirSync('/dev')) {
      if (/^video\d+$/.test(f)) nodes.push('/dev/' + f);
    }
  } catch { /* нет /dev доступа */ }
  return nodes.sort();
}

export async function listUsb() {
  const platform = os.platform();
  try {
    if (platform === 'linux') return await listUsbLinux();
    if (platform === 'win32') return await listUsbWindows();
    if (platform === 'darwin') return await listUsbMac();
  } catch { /* упали — вернём пусто */ }
  return [];
}

function findLibUnix({ ldconfigPattern, cmd, paths }) {
  return (async () => {
    const ld = await run('sh', ['-c', `ldconfig -p 2>/dev/null | grep -iE '${ldconfigPattern}' | head -2`]);
    if (ld.ok && ld.stdout.trim()) return ld.stdout.trim().split('\n')[0].trim();
    const which = await run('sh', ['-c', `command -v ${cmd} 2>/dev/null`]);
    if (which.ok && which.stdout.trim()) return which.stdout.trim();
    for (const p of paths) {
      try { if (fs.existsSync(p)) return p; } catch { /* пропускаем */ }
    }
    return null;
  })();
}

function findLibWindows(paths) {
  for (const p of paths) {
    try { if (fs.existsSync(p)) return p; } catch { /* пропускаем */ }
  }
  return null;
}

async function checkPyrealsense() {
  const candidates = os.platform() === 'win32' ? [['python'], ['py']] : [['python3'], ['python']];
  for (const [py] of candidates) {
    const v = await run(py, ['--version'], 4000);
    if (!v.ok) continue;
    const mod = await run(py, ['-c', 'import pyrealsense2'], 6000);
    return { found: mod.ok, python: py, detail: mod.ok ? `pyrealsense2 доступен (${py})` : `модуль pyrealsense2 не найден (${py}) — pip install pyrealsense2` };
  }
  return { found: false, python: null, detail: 'python не найден — для съёмки нужен Python + pip install pyrealsense2' };
}

export async function getDeviceReport() {
  const platform = os.platform();
  const [usb, videoNodes] = await Promise.all([listUsb(), listVideoNodes()]);

  const devices = [];
  for (const d of usb) {
    const known = KNOWN_DEVICES.find((k) => k.vid === d.vid && (k.pid == null || k.pid === d.pid));
    if (known) devices.push({ ...d, name: known.name, backend: known.backend, hint: known.hint, note: known.note, matched: true });
  }

  let openniPath = null;
  let realsensePath = null;
  if (platform === 'win32') {
    openniPath = findLibWindows([
      'C:\\Program Files\\OpenNI2\\Redist\\OpenNI.ini',
      'C:\\Program Files (x86)\\OpenNI2\\Redist\\OpenNI.ini',
      'C:\\Program Files\\OpenNI2\\Tools\\NiViewer.exe',
    ]);
    realsensePath = findLibWindows([
      'C:\\Program Files (x86)\\Intel RealSense SDK 2.0\\bin\\x64\\realsense2.dll',
      'C:\\Program Files\\Intel RealSense SDK 2.0\\bin\\x64\\realsense2.dll',
    ]);
  } else {
    openniPath = await findLibUnix({
      ldconfigPattern: 'libOpenNI\\.so|libOpenNI2\\.so',
      cmd: 'NiViewer',
      paths: [
        '/usr/lib/libOpenNI2.so', '/usr/local/lib/libOpenNI2.so',
        '/usr/lib/OpenNI2/Redist/OpenNI.ini', '/opt/OpenNI2/Redist/OpenNI.ini',
        '/usr/lib/x86_64-linux-gnu/libOpenNI2.so',
        process.env.OPENNI2_HOME ? path.join(process.env.OPENNI2_HOME, 'Redist', 'OpenNI.ini') : null,
      ].filter(Boolean),
    });
    realsensePath = await findLibUnix({
      ldconfigPattern: 'librealsense2\\.so',
      cmd: 'rs-enumerate-devices',
      paths: ['/usr/lib/x86_64-linux-gnu/librealsense2.so', '/usr/local/lib/librealsense2.so', '/usr/lib/librealsense2.so'],
    });
  }

  const pyrealsense = await checkPyrealsense();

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
      status: openniPath ? 'ready' : 'not-found',
      detail: openniPath
        ? `Найдено: ${openniPath}`
        : 'libOpenNI2 не найдена. Linux: пакет openni2 или сборка в /opt/OpenNI2. Windows: установите OpenNI 2.2 в Program Files',
    },
    {
      id: 'librealsense',
      name: 'librealsense2',
      device: '3D Systems Sense 2 · Intel RealSense SR300/R200',
      status: realsensePath || pyrealsense.found ? 'ready' : 'not-found',
      detail: [
        realsensePath ? `Найдено: ${realsensePath}` : 'librealsense2 не найдена (SDK Intel RealSense 2.0)',
        pyrealsense.found
          ? `мост съёмки: ${pyrealsense.detail}`
          : 'мост съёмки: ' + pyrealsense.detail,
      ].join(' · '),
    },
  ];

  // Готовность реального сканера: устройство воткнуто и есть мост съёмки
  let scannerReady = false;
  let scannerHint = null;
  let scannerBlocker = null;
  if (devices.length) {
    const withBackend = devices.find((d) => backends.find((b) => b.id === d.backend && b.status === 'ready'));
    if (withBackend) {
      const needBridge = withBackend.backend === 'librealsense' && !pyrealsense.found;
      if (needBridge) {
        scannerBlocker = `Сканер виден (${withBackend.hint}), но нет моста съёмки pyrealsense2 — pip install pyrealsense2`;
      } else {
        scannerReady = true;
        scannerHint = withBackend.hint;
      }
    } else {
      const d = devices[0];
      scannerBlocker = `Сканер виден (${d.hint}), но нет библиотеки ${d.backend === 'openni2' ? 'OpenNI2' : 'librealsense2'} — установите её (см. инструкции ниже)`;
    }
  } else if (usb.length && platform === 'linux') {
    scannerBlocker = null;
  }

  return {
    platform,
    release: os.release(),
    usbCount: usb.length,
    usb,
    devices,
    backends,
    videoNodes,
    pyrealsense,
    captureReady: pyrealsense.found,
    scannerReady,
    scannerHint,
    scannerBlocker,
    serverTime: new Date().toISOString(),
  };
}
