// Мост между Sense Studio и хелпером съёмки (server/capture/realsense_capture.py).
// Хелпер пишется на Python поверх pyrealsense2: SDK Intel RealSense доступен
// из pip на Windows и Linux, а свой нативный аддон к Node требовал бы сборки
// компилятором на каждой машине. Хелпер общается бинарным протоколом по stdout.
//
// События моста (для подписчиков через onEvent):
//   {event:'hello'|'devices'|'started'|'progress'|'done'|'error'|'cancelled'|'bye'|'stopping', ...}
//   {type:'points', positions:Float32Array, colors:Float32Array, count}
//   {type:'mesh', positions, colors, indices}

import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPER = process.env.SENSE_CAPTURE_HELPER || path.join(__dirname, 'capture', 'realsense_capture.py');

function run(cmd, args, timeout = 6000) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout }, (err, stdout) => {
        resolve({ ok: !err, stdout: String(stdout || '') });
      });
    } catch {
      resolve({ ok: false, stdout: '' });
    }
  });
}

export class CaptureBridge {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.buf = Buffer.alloc(0);
    this.handlers = new Set();
    this.pending = [];
    this.devices = [];
    this.devicesAt = 0;
    this.lastError = null;
    this.pythonCmd = null;
    this.pyrealsense = false;
    this.probes = [];
    this._detectPromise = null;
  }

  onEvent(cb) {
    this.handlers.add(cb);
    return () => this.handlers.delete(cb);
  }

  _emit(ev) {
    for (const cb of this.handlers) {
      try { cb(ev); } catch { /* подписчик упал — не роняем мост */ }
    }
    for (const p of [...this.pending]) {
      if (p.match(ev)) {
        this.pending.splice(this.pending.indexOf(p), 1);
        clearTimeout(p.timer);
        p.resolve(ev);
      }
    }
  }

  /**
   * Кандидаты python: env → имена из PATH → известные каталоги установки.
   * Каталоги нужны, когда студия была запущена раньше установки Python:
   * её процесс держит старый PATH, а явные пути находят нового python.
   */
  _candidates() {
    const out = [];
    const push = (c) => { if (c && !out.includes(c)) out.push(c); };
    push(process.env.SENSE_PYTHON);
    if (process.platform === 'win32') {
      push('python');
      push('py');
      const bases = [];
      if (process.env.LOCALAPPDATA) bases.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'));
      bases.push('C:\\Program Files\\Python', 'C:\\Program Files (x86)\\Python', 'C:\\Python');
      for (const b of bases) {
        let entries = [];
        try { entries = fs.readdirSync(b); } catch { /* нет каталога — пропускаем */ }
        for (const e of entries) {
          if (/^Python3\d{2}$/.test(e)) push(path.join(b, e, 'python.exe'));
        }
      }
      if (process.env.LOCALAPPDATA) push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python', 'Launcher', 'py.exe'));
      push('C:\\Windows\\py.exe');
    } else {
      push('python3');
      push('python');
      push('/usr/local/bin/python3');
      push('/usr/bin/python3');
    }
    return out;
  }

  /** Проверка одного кандидата: живой? какая версия? есть ли pyrealsense2? */
  async _probe(cmd) {
    const v = await run(cmd, ['--version'], 5000);
    if (!v.ok) {
      const why = (v.stderr || v.stdout || '').split('\n')[0].slice(0, 140) || 'не запускается';
      return { cmd, ok: false, version: null, importOk: false, detail: why };
    }
    const version = (v.stderr || v.stdout || '').trim().split('\n')[0].replace(/^Python\s*/i, '') || null;
    const mod = await run(cmd, ['-c', 'import pyrealsense2'], 8000);
    const err = mod.ok ? null : ((mod.stderr || '').split('\n')[0].slice(0, 160) || 'модуль не найден');
    return { cmd, ok: true, version, importOk: mod.ok, detail: mod.ok ? 'pyrealsense2 доступен' : 'нет pyrealsense2: ' + err };
  }

  async detect() {
    if (this._detectPromise) return this._detectPromise;
    this._detectPromise = (async () => {
      if (this.pyrealsense && this.pythonCmd) return this.pythonCmd; // рабочая связка уже найдена
      let withModule = null;
      let anyPython = null;
      const probed = [];
      for (const cmd of this._candidates()) {
        const p = await this._probe(cmd);
        probed.push(p);
        if (p.ok && !anyPython) anyPython = p;
        if (p.ok && p.importOk) { withModule = p; break; }
      }
      this.probes = probed;
      const sel = withModule || anyPython;
      if (!sel) {
        this.pythonCmd = null;
        this.pyrealsense = false;
        this.lastError = 'python не найден (проверял: ' + probed.map((p) => p.cmd).join(', ') + ')';
        return null;
      }
      this.pythonCmd = sel.cmd;
      this.pyrealsense = !!withModule;
      this.lastError = withModule ? null : (sel.detail || 'модуль pyrealsense2 не найден в ' + sel.cmd);
      return this.pythonCmd;
    })();
    try {
      return await this._detectPromise;
    } finally {
      setTimeout(() => { this._detectPromise = null; }, 5000);
    }
  }

  /** Полная диагностика для страницы «Подключение»: все кандидаты, мост, камеры. */
  async diag() {
    const probed = [];
    for (const cmd of this._candidates()) {
      const p = await this._probe(cmd);
      probed.push(p);
      if (p.ok && p.importOk) break; // нашли рабочую — дальше не дёргаем систему
    }
    this.probes = probed;
    const sel = probed.find((p) => p.ok && p.importOk) || probed.find((p) => p.ok) || null;
    this.pythonCmd = sel?.cmd || null;
    this.pyrealsense = !!sel?.importOk;
    this.lastError = sel
      ? (sel.importOk ? null : (sel.detail || 'модуль pyrealsense2 не найден'))
      : this.lastError;
    const alive = await this.ensure();
    let devices = [];
    if (alive) {
      try { const e = await this.enumerate(9000); devices = e.devices || []; } catch { /* не отвечает */ }
    }
    return {
      platform: process.platform,
      helper: HELPER,
      helperExists: fs.existsSync(HELPER),
      candidates: probed,
      pythonCmd: this.pythonCmd,
      pyrealsense: this.pyrealsense,
      bridgeAlive: alive,
      devices,
      lastError: this.lastError,
    };
  }

  async ensure() {
    if (this.proc && this.proc.exitCode === null) return true;
    const py = await this.detect();
    if (!py) return false;
    if (!fs.existsSync(HELPER)) {
      this.lastError = 'хелпер съёмки не найден: ' + HELPER;
      return false;
    }
    try {
      this.proc = spawn(py, [HELPER], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      this.lastError = String(err);
      return false;
    }
    this.buf = Buffer.alloc(0);
    this.proc.stdout.on('data', (chunk) => this._feed(chunk));
    this.proc.stderr.on('data', (d) => {
      const line = d.toString().trim();
      if (line) console.log('[capture]', line.slice(0, 300));
    });
    this.proc.on('exit', () => {
      this.ready = false;
      this.proc = null;
      this.devices = [];
    });
    this.proc.on('error', (err) => {
      this.lastError = String(err);
      this.ready = false;
    });
    const hello = await this.request({ cmd: 'hello' }, (e) => e.event === 'hello' || e.event === 'error', 6000);
    if (!hello || hello.event !== 'hello') {
      this.lastError = hello?.detail || 'хелпер не ответил';
      try { this.proc?.kill(); } catch { /* уже мёртв */ }
      return false;
    }
    this.ready = true;
    // сразу спрашиваем устройства, чтобы available() имел данные
    try {
      const devs = await this.enumerate(8000);
      this.devices = devs.devices || [];
      if (devs.error) this.lastError = devs.error + (devs.detail ? ': ' + devs.detail : '');
    } catch { /* устройства уточним позже */ }
    return true;
  }

  _feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (true) {
      if (this.buf.length < 5) return;
      const len = this.buf.readUInt32LE(0);
      if (this.buf.length < 4 + len) return;
      const kind = this.buf.readUInt8(4);
      const payload = this.buf.subarray(5, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      if (kind === 0) {
        try { this._emit(JSON.parse(payload.toString('utf8'))); } catch { /* мусор */ }
      } else if (kind === 1) {
        const count = payload.readUInt32LE(0);
        const floats = new Float32Array(payload.buffer.slice(payload.byteOffset + 4, payload.byteOffset + 4 + count * 24));
        this._emit({
          type: 'points', count,
          positions: floats.subarray(0, count * 3),
          colors: floats.subarray(count * 3, count * 6),
        });
      } else if (kind === 3) {
        const nv = payload.readUInt32LE(0);
        const nf = payload.readUInt32LE(4);
        const posBytes = nv * 12;
        const colBytes = nv * 12;
        const idxBytes = nf * 12;
        if (payload.length < 8 + posBytes + colBytes + idxBytes) return;
        const positions = new Float32Array(payload.buffer.slice(payload.byteOffset + 8, payload.byteOffset + 8 + posBytes));
        const colors = new Float32Array(payload.buffer.slice(payload.byteOffset + 8 + posBytes, payload.byteOffset + 8 + posBytes + colBytes));
        const idxRaw = payload.subarray(8 + posBytes + colBytes, 8 + posBytes + colBytes + idxBytes);
        const indices = new Uint32Array(idxRaw.buffer.slice(idxRaw.byteOffset, idxRaw.byteOffset + idxBytes));
        this._emit({ type: 'mesh', positions, colors, indices, nv, nf });
      }
    }
  }

  cmd(obj) {
    if (this.proc && this.proc.exitCode === null) {
      this.proc.stdin.write(JSON.stringify(obj) + '\n');
      return true;
    }
    return false;
  }

  request(obj, match, timeoutMs = 10000) {
    return new Promise((resolve) => {
      const p = { match, resolve, timer: null };
      p.timer = setTimeout(() => {
        const i = this.pending.indexOf(p);
        if (i >= 0) this.pending.splice(i, 1);
        resolve(null);
      }, timeoutMs);
      this.pending.push(p);
      if (!this.cmd(obj)) {
        clearTimeout(p.timer);
        const i = this.pending.indexOf(p);
        if (i >= 0) this.pending.splice(i, 1);
        resolve(null);
      }
    });
  }

  async enumerate(timeoutMs = 8000) {
    const res = await this.request({ cmd: 'enumerate' }, (e) => e.event === 'devices', timeoutMs);
    if (res) {
      this.devices = res.devices || [];
      this.devicesAt = Date.now();
      if (res.error) this.lastError = res.error + (res.detail ? ': ' + res.detail : '');
      else this.lastError = null;
    }
    return res || { event: 'devices', devices: [], error: 'timeout' };
  }

  /** Готов ли мост к реальной съёмке (устройство на шине). */
  async available() {
    const ok = await this.ensure();
    if (!ok) return false;
    // тестовый двойник (SENSE_CAPTURE_HELPER) не требует настоящего pyrealsense2
    if (!this.pyrealsense && !process.env.SENSE_CAPTURE_HELPER) return false;
    if (Date.now() - this.devicesAt > 6000) await this.enumerate();
    return this.devices.length > 0;
  }

  stopSession() {
    this.cmd({ cmd: 'stop' });
  }

  kill() {
    try { this.proc?.kill(); } catch { /* уже мёртв */ }
    this.proc = null;
    this.ready = false;
  }
}

process.on('exit', () => { try { bridge?.kill(); } catch { /* выходим */ } });

export const bridge = new CaptureBridge();
