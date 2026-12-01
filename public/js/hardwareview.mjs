// Подключение и диагностика: бэкенды, USB-устройства, инструкции для Sense 1 и Sense 2,
// установщики для Linux и Windows.

import { icon, el } from './icons.mjs';
import { api } from './api.mjs';
import { toast, card, badge } from './widgets.mjs';
import { app } from './app.mjs';

const LINUX_ONELINER = 'curl -fsSL https://raw.githubusercontent.com/danilka-revin/micro-pide/main/public/install/sense-studio-linux.sh -o sense-studio-linux.sh && bash sense-studio-linux.sh';

function copyBtn(text) {
  const b = el(`<button class="iconbtn copy-btn" title="Скопировать">${icon('Copy', 14)}</button>`);
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Скопировано', 'ok', 1400);
    } catch {
      toast('Браузер не дал доступ к буферу обмена', 'err');
    }
  });
  return b;
}

const UDEV_RULE = `# /etc/udev/rules.d/99-sense.rules
# 3D Systems Sense (PrimeSense)
SUBSYSTEM=="usb", ATTRS{idVendor}=="1d27", MODE="0666"
# Intel RealSense (основа Sense 2)
SUBSYSTEM=="usb", ATTRS{idVendor}=="8086", ATTRS{idDevice}=="0b48", MODE="0666"
SUBSYSTEM=="usb", ATTRS{idVendor}=="8086", ATTRS{idDevice}=="0b80", MODE="0666"`;

const STEPS_SENSE1 = [
  ['Поставьте OpenNI2', 'Linux: пакет openni2 (в Debian/Ubuntu — сборка из исходников OpenNI 2.2, скрипт install.sh создаёт libOpenNI2.so в /usr/lib). Windows: установщик OpenNI 2.2 ставится в Program Files — студия найдёт его сама.'],
  ['udev-правило (только Linux)', 'Добавьте правило ниже и перечитайте правила: sudo udevadm control --reload-rules && sudo udevadm trigger.'],
  ['Воткните сканер в USB 3.0', 'Sense 1 — это PrimeSense Capri: студия увидит VID 1d27 в списке устройств.'],
  ['Проверка', 'Нажмите «Проверить снова»: устройство появится в списке, бэкенд OpenNI2 позеленеет, а чип в левом нижнем углу скажет «Sense 1». Если блокирует root-доступ — не хватает udev-правила.'],
  ['Съёмка', 'Детект Sense 1 работает, но пайплайн съёмки через OpenNI2 ещё в разработке — пока доступен демонстрационный сканер.'],
];

const STEPS_SENSE2 = [
  ['Проверьте камеру в системе', 'Windows: Диспетчер устройств → «Камеры» — там Intel RealSense SR300 (или R200). Затем откройте Intel RealSense Viewer из состава SDK 2.0 — если видит картинку глубины, всё готово. Linux: rs-enumerate-devices из консоли.'],
  ['Поставьте мост съёмки', 'Нужен Python 3.8–3.12 (python.org, галочка Add to PATH) и один пакет: pip install pyrealsense2. Через него студия получает кадры глубины и цвета.'],
  ['udev-правила (только Linux)', 'Скрипт scripts/setup_udev_rules.sh из состава SDK настраивает права автоматически.'],
  ['Воткните сканер в USB 3.0', 'Sense 2 — это Intel SR300 (PID 0b48) или R200 (0b80). Слабый USB 2.0 или удлинители — типовая причина «камера не видна».'],
  ['Проверка в студии', 'Нажмите «Проверить снова»: чип статуса скажет «Sense 2 · SR300», а на экране «Сканер» появится источник «Реальный сканер». Если что-то не так — карточка «Диагностика моста съёмки» покажет точную причину: нет Python, нет пакета pyrealsense2 или камера не отвечает.'],
  ['Частая ситуация', 'Если Python ставили ПОСЛЕ запуска студии — она его всё равно найдёт по стандартным путям установки, но перезапуск студии после установки пакета pyrealsense2 иногда нужен. Сама диагностика подскажет.'],
  ['Съёмка', '«Начать сканирование» снимает реальную вспышку ~2 с: держите камеру неподвижно — получится медианное облако и 2.5D-меш с цветом. Один снимок — одна сторона объекта; для 360° снимайте с нескольких ракурсов.'],
];

export function renderHardwareView(root, { state }) {
  const page = el(`<div class="page fade-rise"><div class="page-inner">
    <h1 class="page-title">Подключение сканера</h1>
    <p class="page-sub">Sense Studio работает там, где воткнут сканер: сервер общается с устройством напрямую, браузер — пульт. Ни VPN, ни учётной записи производителя не нужно.</p>
    <div id="statusBanner"></div>
    <div id="backends"></div>
    <div id="usbBlock"></div>
    <div id="diagBlock"></div>
    <div id="installers"></div>
    <div id="instructions"></div>
  </div></div>`);
  root.appendChild(page);

  let tab = 'sense1';

  async function load() {
    let report;
    try {
      report = await api.devices();
    } catch (err) {
      page.querySelector('#backends').innerHTML = `<div class="card"><p style="color:var(--err);font-size:13px">Сервер недоступен: ${err.message}</p></div>`;
      return;
    }

    // Баннер состояния
    const banner = page.querySelector('#statusBanner');
    if (report.scannerReady) {
      const viaBridge = (report.captureDevices || []).length > 0;
      banner.innerHTML = `<div class="card" style="border-color:color-mix(in srgb, var(--ok) 35%, transparent)">
        <div class="row-between">
          <div class="row">${icon('Check')}<span>Сканер подключён: <b>${report.scannerHint}</b>${viaBridge ? ' <span style="color:var(--tx3)">· виден через мост pyrealsense2</span>' : ''}</span></div>
          ${badge('готов к съёмке', 'ok')}
        </div>
      </div>`;
    } else if (report.scannerBlocker) {
      banner.innerHTML = `<div class="card" style="border-color:color-mix(in srgb, var(--warn) 35%, transparent)">
        <div class="row">${icon('TriangleAlert')}<span style="color:var(--tx2)">${report.scannerBlocker}</span></div>
      </div>`;
    } else {
      banner.innerHTML = `<div class="card">
        <div class="row-between">
          <div class="row">${icon('Info')}<span style="color:var(--tx2)">3D-камера не найдена на этой машине — студия работает с демонстрационным сканером</span></div>
          ${badge('демо', 'accent')}
        </div>
      </div>`;
    }

    // Бэкенды
    const beCard = card('Источники данных', { ico: 'Cpu' });
    const tbl = el(`<table class="tbl"><thead><tr><th>Бэкенд</th><th>Устройство</th><th>Статус</th></tr></thead><tbody></tbody></table>`);
    for (const b of report.backends) {
      const tr = el(`<tr>
        <td style="color:var(--tx1)">${b.name}</td>
        <td>${b.device}<div style="font-size:12px;color:var(--tx3)">${b.detail}</div></td>
        <td>${b.status === 'ready' ? badge('готов', 'ok') : badge('не найден', 'err')}</td>
      </tr>`);
      tbl.querySelector('tbody').appendChild(tr);
    }
    beCard.appendChild(tbl);
    page.querySelector('#backends').innerHTML = '';
    page.querySelector('#backends').appendChild(beCard);

    // USB
    const usbCard = card('USB-устройства', {
      ico: 'Usb',
      sideHtml: `<button class="btn btn-sm" id="refreshBtn">${icon('RefreshCw')}Проверить снова</button>`,
    });
    if (report.usb.length) {
      const utbl = el(`<table class="tbl"><thead><tr><th>VID:PID</th><th>Устройство</th><th></th></tr></thead><tbody></tbody></table>`);
      for (const d of report.usb) {
        const known = report.devices.find((k) => k.vid === d.vid && (k.pid == null || k.pid === d.pid));
        const tr = el(`<tr>
          <td class="mono">${d.vid}:${d.pid}</td>
          <td>${known ? known.name : (d.product || '—')}</td>
          <td>${known ? badge(known.hint, 'accent') : ''}</td>
        </tr>`);
        utbl.querySelector('tbody').appendChild(tr);
      }
      usbCard.appendChild(utbl);
    } else {
      usbCard.appendChild(el(`<p style="font-size:13px;color:var(--tx3)">USB-устройства не найдены. ${report.platform === 'win32' ? 'Проверьте Диспетчер устройств — раздел «Камеры».' : 'Вставьте сканер и нажмите «Проверить снова».'}</p>`));
    }
    if (report.videoNodes?.length) {
      usbCard.appendChild(el(`<p class="mono" style="font-size:12px;color:var(--tx3);margin-top:10px">Видео-узлы: ${report.videoNodes.join(', ')}</p>`));
    }
    page.querySelector('#usbBlock').innerHTML = '';
    page.querySelector('#usbBlock').appendChild(usbCard);
    usbCard.querySelector('#refreshBtn').addEventListener('click', () => {
      load();
      app.refreshDeviceBadge();
      toast('Опрашиваю шину USB…', 'info', 1400);
    });

    renderDiag();
    renderInstallers();
    renderInstructions();
  }

  // ---------- Диагностика моста съёмки ----------
  function renderDiag(prev = null) {
    const box = page.querySelector('#diagBlock');
    box.innerHTML = '';
    const dc = card('Диагностика моста съёмки', {
      ico: 'Stethoscope',
      sideHtml: `<button class="btn btn-sm" id="diagBtn">${icon('Search')}${prev ? 'Повторить' : 'Запустить'}</button>`,
    });
    dc.appendChild(el(`<p style="font-size:13px;color:var(--tx2);margin-bottom:12px">Проверяет всю цепочку реальной съёмки Sense 2: Python → пакет pyrealsense2 → хелпер → камеру. Если сканер «не виден», здесь будет точная причина и что сделать.</p>`));
    const out = el(`<div class="diag-out"></div>`);
    dc.appendChild(out);
    box.appendChild(dc);
    dc.querySelector('#diagBtn').addEventListener('click', () => runDiag(out, dc));
    if (prev) paintDiag(out, prev);
  }

  async function runDiag(out, dc) {
    const btn = dc.querySelector('#diagBtn');
    btn.disabled = true;
    btn.innerHTML = `${icon('RefreshCw')}Проверяю…`;
    out.innerHTML = `<p class="mono" style="font-size:12px;color:var(--tx3);margin:0">Опрашиваю python, пакет pyrealsense2 и камеру — до 15 секунд…</p>`;
    try {
      const d = await api.captureDiag();
      paintDiag(out, d);
    } catch (err) {
      out.innerHTML = `<p style="font-size:13px;color:var(--err);margin:0">Сервер не ответил: ${err.message}</p>`;
    }
    btn.disabled = false;
    btn.innerHTML = `${icon('Search')}Повторить`;
  }

  function paintDiag(out, d) {
    out.innerHTML = '';
    const rowEl = (left, right, tone = '') => el(`<div class="row-between diag-row"><span class="mono" style="font-size:12px;color:var(--tx2)">${left}</span><span style="font-size:12px;color:${tone || 'var(--tx2)'}">${right}</span></div>`);
    // Python-кандидаты
    out.appendChild(el(`<div class="label" style="margin-top:4px">Python</div>`));
    if (d.candidates?.length) {
      for (const c of d.candidates) {
        const right = c.ok
          ? (c.importOk ? `<span style="color:var(--ok)">ok · pyrealsense2 есть</span>` : `нет pyrealsense2`)
          : `<span style="color:var(--tx3)">${c.detail || 'не найден'}</span>`;
        out.appendChild(rowEl(`${c.cmd}${c.version ? ' · ' + c.version : ''}`, right));
      }
    } else {
      out.appendChild(rowEl('кандидаты', 'не проверялись'));
    }
    // Мост
    out.appendChild(el(`<div class="label" style="margin-top:12px">Мост</div>`));
    out.appendChild(rowEl('хелпер', d.bridgeAlive
      ? `<span style="color:var(--ok)">работает</span>`
      : `<span style="color:var(--tx3)">не запустился${d.helperExists ? '' : ' — файл хелпера отсутствует'}</span>`));
    out.appendChild(rowEl('камеры моста', d.devices?.length
      ? d.devices.map((x) => `<span style="color:var(--ok)">${x.name}${x.serial ? ' · ' + x.serial : ''}</span>`).join(', ')
      : '—'));
    if (d.lastError) out.appendChild(rowEl('ошибка', `<span style="color:var(--tx3)">${d.lastError}</span>`));
    // Вердикт
    const lines = [];
    const pyOk = d.candidates?.some((c) => c.ok && c.importOk);
    if (d.devices?.length) {
      lines.push(`<span style="color:var(--ok)">Всё готово: мост видит ${d.devices[0].name}. На экране «Сканер» появится источник «Реальный сканер» — можно снимать.</span>`);
    } else if (!d.candidates?.some((c) => c.ok)) {
      lines.push(`Python не найден студией. Установите с python.org (3.8–3.12, галочка <b>Add to PATH</b>) и <b>перезапустите студию</b> — она видит только тот python, что был в системе при её запуске.`);
    } else if (!pyOk) {
      const cmd = d.pythonCmd || 'python';
      const c = d.candidates.find((x) => x.ok);
      const install = `${c?.cmd || cmd} -m pip install pyrealsense2`;
      const wrap = el(`<div style="margin-top:10px"><span style="font-size:13px;color:var(--tx2)">Python есть, пакета нет. Выполните в консоли: </span><span class="code" style="display:inline-flex;max-width:420px">${install}</span></div>`);
      wrap.querySelector('.code').appendChild(copyBtn(install));
      out.appendChild(wrap);
      lines.push(`После установки пакета нажмите «Повторить» — перезапуск студии не нужен.`);
    } else {
      lines.push(`Мост и пакет на месте, но камера не отвечает. Проверьте: USB 3.0 напрямую без хабов; в Диспетчере устройств камера видна; Intel RealSense Viewer показывает картинку глубины; другую программу, держащую камеру, закройте. Если камера воткнута «на горячую» — дайте ей 10 секунд и нажмите «Повторить».`);
    }
    out.appendChild(el(`<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--hairline);font-size:13px;color:var(--tx2)">${lines.join('<br>')}</div>`));
  }

  // ---------- Установщики ----------
  function renderInstallers() {
    const ins = card('Установить Sense Studio на другой компьютер', { ico: 'Download' });
    ins.appendChild(el(`<p style="font-size:13px;color:var(--tx2);margin-bottom:12px">Скрипт сам поставит Node.js, скачает приложение с GitHub, установит зависимости, запустит студию и откроет браузер. Повторный запуск — это обновление до последнего коммита.</p>`));
    const row = el(`<div class="row" style="gap:8px;flex-wrap:wrap">
      <a class="btn btn-primary" href="/install/sense-studio-linux.sh" download="sense-studio-linux.sh">${icon('Download')}Установщик Linux (.sh)</a>
      <a class="btn btn-primary" href="/install/SenseStudio-Setup.cmd" download="SenseStudio-Setup.cmd">${icon('Download')}Установщик Windows (.cmd)</a>
    </div>`);
    ins.appendChild(row);
    const wrap = el(`<div style="margin-top:14px">
      <div class="label">Linux — одной строкой из терминала</div>
      <div class="code">${LINUX_ONELINER}</div>
    </div>`);
    wrap.querySelector('.code').appendChild(copyBtn(LINUX_ONELINER));
    ins.appendChild(wrap);
    ins.appendChild(el(`<p style="font-size:12px;color:var(--tx3);margin-top:10px">Windows: скачайте .cmd и запустите двойным щелчком. Скрипт ставит Node.js через winget (или zip с nodejs.org), держит сканы в %LOCALAPPDATA%\\SenseStudio\\data, сервер крутится в отдельном окне — закройте его, чтобы остановить студию.</p>`));
    page.querySelector('#installers').innerHTML = '';
    page.querySelector('#installers').appendChild(ins);
  }

  // ---------- Инструкции ----------
  function renderInstructions() {
    const insCard = card('Как подключить реальный сканер', { ico: 'BookOpen' });
    const tabs = el(`<div class="segmented" style="max-width:320px;margin-bottom:16px">
      <button value="sense1" class="${tab === 'sense1' ? 'active' : ''}">Sense 1 · PrimeSense</button>
      <button value="sense2" class="${tab === 'sense2' ? 'active' : ''}">Sense 2 · RealSense</button>
    </div>`);
    insCard.appendChild(tabs);
    const stepsBox = el(`<div class="steps"></div>`);
    insCard.appendChild(stepsBox);
    const renderSteps = (steps) => {
      stepsBox.innerHTML = '';
      for (const [t, d] of steps) {
        stepsBox.appendChild(el(`<div class="step">
          <div class="step-num"></div>
          <div class="step-body"><div class="step-title">${t}</div><div class="step-text">${d}</div></div>
        </div>`));
      }
    };
    renderSteps(tab === 'sense1' ? STEPS_SENSE1 : STEPS_SENSE2);
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      tab = b.value;
      tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      renderSteps(tab === 'sense1' ? STEPS_SENSE1 : STEPS_SENSE2);
    });

    const codeWrap = el(`<div style="margin-top:16px">
      <div class="label">udev-правило для доступа без root (Linux)</div>
      <div class="code">${UDEV_RULE.replace(/</g, '&lt;')}</div>
    </div>`);
    codeWrap.querySelector('.code').appendChild(copyBtn(UDEV_RULE));
    insCard.appendChild(codeWrap);
    page.querySelector('#instructions').innerHTML = '';
    page.querySelector('#instructions').appendChild(insCard);
  }

  load();
  return { destroy() {} };
}
