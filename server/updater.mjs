// Обновление с GitHub: любой коммит в main = новая версия.
// Проверка: api.github.com/repos/<repo>/commits/main → сравнение SHA с установленным.
// Установка: tarball с codeload → распаковка (системный tar) → копирование файлов
// поверх (data и node_modules не трогаем) → npm install → перезапуск сервера.
// В git-клоне кнопка обновления отключена: там обновляются через git pull.

import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(APP_ROOT, 'data');
const UPDATE_DIR = path.join(DATA_DIR, 'update');
const VERSION_FILE = path.join(DATA_DIR, 'version.json');

function repoSlug() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
    const m = (pkg.repository?.url || pkg.repository || '').match(/github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/);
    if (m) return m[1];
  } catch { /* нет package.json */ }
  return process.env.SENSE_REPO || 'danilka-revin/micro-pide';
}

function readVersionFile() {
  try { return JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8')); } catch { return null; }
}

export function isGitCheckout() {
  return fs.existsSync(path.join(APP_ROOT, '.git'));
}

export function getBuildInfo() {
  const vf = readVersionFile();
  if (vf?.sha) {
    return { sha: vf.sha, shaShort: String(vf.sha).slice(0, 7), committedAt: vf.committedAt || null, updatedAt: vf.updatedAt || null, source: 'установка' };
  }
  if (isGitCheckout()) {
    try {
      const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: APP_ROOT, timeout: 2500 }).toString().trim();
      let date = null;
      try {
        date = execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: APP_ROOT, timeout: 2500 }).toString().trim();
      } catch { /* нет лога */ }
      return { sha, shaShort: sha.slice(0, 7), committedAt: date, updatedAt: null, source: 'git-клон' };
    } catch { /* git недоступен */ }
  }
  return { sha: null, shaShort: null, committedAt: null, updatedAt: null, source: 'неизвестно' };
}

// ---------- Проверка ----------

let lastCheck = { at: 0, result: null };
const CHECK_TTL = 60 * 1000;

// fetch может не пройти в сетях с перехватом TLS — тогда пробуем системный curl
async function fetchText(url, timeoutMs = 12000) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'sense-studio-updater', 'Accept': 'application/vnd.github+json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    const r = await new Promise((resolve) => {
      try {
        execFile('curl', ['-fsSL', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-H', 'User-Agent: sense-studio-updater', url], { timeout: timeoutMs + 3000 }, (e, stdout) => {
          if (e) resolve({ err: String(e.message || e) });
          else resolve({ body: String(stdout) });
        });
      } catch (e) {
        resolve({ err: String(e) });
      }
    });
    if (r.err) throw new Error(`GitHub недоступен (${err.message}; curl: ${r.err})`);
    return r.body;
  }
}

async function fetchLatestCommit() {
  const slug = repoSlug();
  const body = await fetchText(`https://api.github.com/repos/${slug}/commits/main`);
  let j;
  try { j = JSON.parse(body); } catch { throw new Error('GitHub вернул не JSON: ' + body.slice(0, 120)); }
  if (!j.sha) throw new Error('GitHub ответил без sha: ' + JSON.stringify(j).slice(0, 120));
  return {
    sha: j.sha,
    message: (j.commit?.message || '').split('\n')[0],
    committedAt: j.commit?.committer?.date || j.commit?.author?.date || null,
    htmlUrl: j.html_url || `https://github.com/${slug}/commits/main`,
  };
}

export async function checkUpdate({ force = false } = {}) {
  const now = Date.now();
  if (!force && lastCheck.result && now - lastCheck.at < CHECK_TTL) return lastCheck.result;

  const build = getBuildInfo();
  let result;
  try {
    const latest = await fetchLatestCommit();
    result = {
      ok: true,
      repo: repoSlug(),
      branch: 'main',
      current: build,
      latest: { sha: latest.sha, shaShort: latest.sha.slice(0, 7), message: latest.message, committedAt: latest.committedAt, htmlUrl: latest.htmlUrl },
      updateAvailable: !build.sha || build.sha !== latest.sha,
      gitCheckout: isGitCheckout(),
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    result = {
      ok: false,
      error: String(err.message || err),
      repo: repoSlug(),
      current: build,
      updateAvailable: false,
      gitCheckout: isGitCheckout(),
      checkedAt: new Date().toISOString(),
    };
  }
  lastCheck = { at: now, result };
  return result;
}

// ---------- Установка ----------

const job = {
  state: 'idle', // idle | running | done | error
  stage: '',
  log: [],
  targetSha: null,
  startedAt: null,
  finishedAt: null,
  error: null,
};

function setStage(stage, logLine = null) {
  job.stage = stage;
  if (logLine) {
    job.log.push(`[${new Date().toLocaleTimeString('ru-RU')}] ${logLine}`);
    if (job.log.length > 200) job.log.shift();
  }
}

export function updateStatus() {
  return {
    state: job.state,
    stage: job.stage,
    log: job.log.slice(-12),
    targetSha: job.targetSha,
    targetShaShort: job.targetSha ? job.targetSha.slice(0, 7) : null,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    error: job.error,
    running: job.state === 'running',
  };
}

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: APP_ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    let out = '';
    const collect = (d) => {
      out += d.toString();
      const lines = out.split('\n');
      while (lines.length > 1) setStage(job.stage, lines.shift().slice(0, 300));
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeout || 300000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output: out.slice(-4000) });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, output: String(err) });
    });
  });
}

function copyTree(src, dest) {
  const SKIP = new Set(['node_modules', '.git', 'data']);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

export async function runUpdate() {
  if (job.state === 'running') return { ok: false, error: 'Обновление уже выполняется' };
  if (isGitCheckout()) {
    return { ok: false, error: 'Это git-клон: обновляйтесь через git pull, кнопка установки отключена' };
  }

  job.state = 'running';
  job.stage = 'проверка';
  job.log = [];
  job.error = null;
  job.startedAt = Date.now();
  job.finishedAt = null;

  (async () => {
    try {
      // 1. Проверка
      setStage('проверка', 'Запрашиваю последний коммит main на GitHub');
      const check = await checkUpdate({ force: true });
      if (!check.ok) throw new Error('GitHub недоступен: ' + check.error);
      if (!check.updateAvailable) {
        job.state = 'done';
        job.stage = 'актуальная версия';
        setStage('актуальная версия', `Обновление не требуется: установлена версия ${check.current.shaShort || '—'}, на main — ${check.latest.shaShort}`);
        job.finishedAt = Date.now();
        return;
      }
      job.targetSha = check.latest.sha;
      setStage('проверка', `Новый коммит ${check.latest.shaShort}: ${check.latest.message}`);

      // 2. Скачивание tarball (fetch, при неудаче — curl)
      fs.mkdirSync(UPDATE_DIR, { recursive: true });
      const slug = repoSlug();
      const tgzPath = path.join(UPDATE_DIR, `repo-${check.latest.shaShort}.tar.gz`);
      const tgzUrl = `https://codeload.github.com/${slug}/tar.gz/${check.latest.sha}`;
      setStage('скачивание', `Скачиваю ${tgzUrl}`);
      let buf = null;
      try {
        const res = await fetch(tgzUrl, { headers: { 'User-Agent': 'sense-studio-updater' }, signal: AbortSignal.timeout(120000) });
        if (!res.ok) throw new Error(`codeload ответил ${res.status}`);
        buf = Buffer.from(await res.arrayBuffer());
      } catch {
        setStage('скачивание', 'fetch не прошёл — качаю системным curl');
        const r = await new Promise((resolve) => {
          execFile('curl', ['-fsSL', '--max-time', '180', '-H', 'User-Agent: sense-studio-updater', tgzUrl, '-o', tgzPath], { timeout: 200000 }, (e) => resolve({ err: e ? String(e.message || e) : null }));
        });
        if (r.err) throw new Error('Не удалось скачать tarball: ' + r.err);
        buf = fs.readFileSync(tgzPath);
      }
      if (buf.length < 500 || buf[0] !== 0x1f || buf[1] !== 0x8b) throw new Error('Скачанный файл не похож на tar.gz');
      fs.writeFileSync(tgzPath, buf);
      setStage('скачивание', `Скачано ${Math.round(buf.length / 1024)} КБ`);

      // 3. Распаковка
      setStage('распаковка', 'Распаковываю архив системным tar');
      const extractDir = path.join(UPDATE_DIR, `extract-${check.latest.shaShort}`);
      fs.rmSync(extractDir, { recursive: true, force: true });
      fs.mkdirSync(extractDir, { recursive: true });
      const tarBin = process.platform === 'win32' ? 'tar.exe' : 'tar';
      const tarRes = await runCmd(tarBin, ['-xzf', tgzPath, '-C', extractDir], { timeout: 120000 });
      if (tarRes.code !== 0) throw new Error('tar не смог распаковать архив: ' + tarRes.output.slice(-300));
      const rootDir = fs.readdirSync(extractDir).find((f) => fs.statSync(path.join(extractDir, f)).isDirectory());
      if (!rootDir) throw new Error('В архиве не найден каталог с исходниками');
      const srcDir = path.join(extractDir, rootDir);
      setStage('распаковка', `Архив распакован: ${rootDir}/`);

      // 4. Копирование файлов поверх (data и node_modules не трогаем)
      setStage('установка файлов', 'Копирую новые файлы поверх установленных');
      copyTree(srcDir, APP_ROOT);
      setStage('установка файлов', 'Файлы обновлены (data и node_modules сохранены)');

      // 5. Зависимости
      setStage('зависимости', 'npm install --omit=dev');
      const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const npmRes = await runCmd(npmBin, ['install', '--omit=dev', '--no-audit', '--no-fund'], { timeout: 420000 });
      if (npmRes.code !== 0) {
        setStage('зависимости', 'npm install завершился с ошибкой — пробую продолжить');
        job.log.push(npmRes.output.slice(-500));
      } else {
        setStage('зависимости', 'Зависимости установлены');
      }

      // 6. Записать версию
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(VERSION_FILE, JSON.stringify({
        sha: check.latest.sha,
        committedAt: check.latest.committedAt,
        updatedAt: new Date().toISOString(),
      }, null, 2));
      setStage('перезапуск', `Установлен коммит ${check.latest.shaShort}. Перезапускаю сервер…`);

      // 7. Перезапуск: новый процесс подхватит порт, когда этот выйдет
      job.state = 'done';
      job.finishedAt = Date.now();
      const serverEntry = path.join(APP_ROOT, 'server', 'server.mjs');
      const child = spawn(process.execPath, [serverEntry], {
        cwd: APP_ROOT,
        env: process.env,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      setStage('перезапуск', 'Новый процесс запущен');
      setTimeout(() => process.exit(0), 600);
    } catch (err) {
      job.state = 'error';
      job.error = String(err.message || err);
      job.stage = 'ошибка';
      setStage('ошибка', job.error);
      job.finishedAt = Date.now();
    }
  })();

  return { ok: true, started: true };
}
