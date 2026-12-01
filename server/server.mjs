// Sense Studio — сервер: статика клиента, REST API и WebSocket для потока сканера.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { getDeviceReport } from './devices.mjs';
import { startScan, stopScan, cleanup, OBJECT_LIST } from './scanner.mjs';
import { bridge } from './capture.mjs';
import { saveScan, listScans, readMesh, deleteScan, renameScan } from './scans.mjs';
import { checkUpdate, runUpdate, updateStatus, getBuildInfo } from './updater.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
let VERSION = '0.1.0';
try {
  VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || VERSION;
} catch { /* остаёмся на дефолте */ }
const STARTED = Date.now();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.sh': 'text/x-shellscript; charset=utf-8',
  '.cmd': 'text/plain; charset=utf-8',
  '.bat': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

// Виртуальные пути: /vendor/* отдаёт модули из node_modules
const VENDOR = [
  { prefix: '/vendor/three.module.js', file: path.join(ROOT, 'node_modules/three/build/three.module.js') },
  { prefix: '/vendor/three.core.js', file: path.join(ROOT, 'node_modules/three/build/three.core.js') },
  { prefix: '/vendor/lucide.umd.js', file: path.join(ROOT, 'node_modules/lucide/dist/umd/lucide.min.js') },
  { prefix: '/vendor/addons/', file: path.join(ROOT, 'node_modules/three/examples/jsm/') },
];

function resolveStatic(urlPath) {
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
  for (const v of VENDOR) {
    if (urlPath.startsWith(v.prefix)) {
      const rest = urlPath.slice(v.prefix.length);
      const f = path.normalize(path.join(v.file, rest));
      if (!f.startsWith(path.normalize(v.file))) return null;
      return f;
    }
  }
  const f = path.normalize(path.join(PUBLIC, urlPath));
  if (!f.startsWith(PUBLIC)) return null;
  return f;
}

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Слишком большой запрос')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/api/health') {
      const build = getBuildInfo();
      return json(res, 200, { ok: true, name: 'Sense Studio', version: VERSION, build, uptime: Math.round((Date.now() - STARTED) / 1000), node: process.version });
    }
    if (p === '/api/update/check' && req.method === 'GET') {
      return json(res, 200, await checkUpdate({ force: url.searchParams.has('force') }));
    }
    if (p === '/api/update/run' && req.method === 'POST') {
      const r = await runUpdate();
      return json(res, r.ok ? 200 : 409, r);
    }
    if (p === '/api/update/status' && req.method === 'GET') {
      return json(res, 200, updateStatus());
    }
    if (p === '/api/devices' && req.method === 'GET') {
      return json(res, 200, await getDeviceReport());
    }
    if (p === '/api/capture/diag' && req.method === 'GET') {
      return json(res, 200, await bridge.diag());
    }
    if (p === '/api/app/quit' && req.method === 'POST') {
      // Отвечаем сразу, затем аккуратно глушим приложение
      setTimeout(() => shutdownApp(), 300);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/objects' && req.method === 'GET') {
      return json(res, 200, { objects: OBJECT_LIST });
    }
    if (p === '/api/scans' && req.method === 'GET') {
      return json(res, 200, { scans: listScans() });
    }
    if (p === '/api/scans/save' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      const meta = saveScan(body);
      return json(res, 200, { ok: true, scan: meta });
    }
    let m;
    if ((m = p.match(/^\/api\/scans\/([a-z0-9-]+)\/mesh$/)) && req.method === 'GET') {
      const buf = readMesh(m[1]);
      if (!buf) return json(res, 404, { error: 'Скан не найден' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(buf);
    }
    if ((m = p.match(/^\/api\/scans\/([a-z0-9-]+)\/rename$/)) && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      const meta = renameScan(m[1], body.name);
      return meta ? json(res, 200, { ok: true, scan: meta }) : json(res, 404, { error: 'Скан не найден' });
    }
    if ((m = p.match(/^\/api\/scans\/([a-z0-9-]+)$/)) && req.method === 'DELETE') {
      const ok = deleteScan(m[1]);
      return json(res, ok ? 200 : 404, { ok });
    }

    // статика
    if (req.method === 'GET') {
      const file = resolveStatic(p);
      if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        // код интерфейса всегда свежий — приложение обновляется с GitHub и
        // перезагружает страницу; часовой кэш CSS/JS ломает обновление
        'Cache-Control': ['.html', '.css', '.js', '.mjs', '.json', '.map'].includes(ext) ? 'no-store' : 'public, max-age=86400',
      });
        return fs.createReadStream(file).pipe(res);
      }
      if (!p.startsWith('/api/')) {
        // SPA fallback
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
        return fs.createReadStream(path.join(PUBLIC, 'index.html')).pipe(res);
      }
    }
    return json(res, 404, { error: 'Не найдено' });
  } catch (err) {
    return json(res, 500, { error: String(err.message || err) });
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', async (data) => {
    let msg;
    try { msg = JSON.parse(data.toString('utf8')); } catch { return; }
    if (msg.type === 'scan-start') {
      await startScan(ws, msg.params || {});
    } else if (msg.type === 'scan-stop') {
      stopScan(ws);
    } else if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
    }
  });
  ws.on('close', () => cleanup(ws));
  ws.on('error', () => cleanup(ws));
});

const interval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
interval.unref();

// Остановка приложения (кнопка в настройках): мост, сокеты, сервер, процесс.
function shutdownApp() {
  console.log('Останавливаю Sense Studio…');
  try { bridge.kill(); } catch { /* уже мёртв */ }
  try { clearInterval(interval); } catch { /* ещё не тикал */ }
  try { for (const c of wss.clients) c.terminate(); } catch { /* пусто */ }
  try { server.close(() => process.exit(0)); } catch { /* уже закрыт */ }
  setTimeout(() => process.exit(0), 1000);
}

// Слушаем порт с повторами: updater перезапускает сервер, и новый процесс
// может стартовать, пока старый ещё не отпустил порт.
let listenAttempts = 20;
function listen() {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && listenAttempts-- > 0) {
      console.log(`Порт ${PORT} занят — повтор через 1 с (${listenAttempts} попыток осталось)`);
      setTimeout(listen, 1000);
    } else {
      console.error('Сервер не смог слушать порт:', err.message);
      process.exit(1);
    }
  });
  server.listen(PORT, HOST, () => {
    const build = getBuildInfo();
    console.log(`Sense Studio ${VERSION} — http://localhost:${PORT}`);
    console.log(`Сборка: ${build.shaShort || '—'} (${build.source}) · статика: ${PUBLIC}`);
  });
}
listen();
