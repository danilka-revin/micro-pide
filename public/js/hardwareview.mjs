// Подключение и диагностика: бэкенды, USB-устройства, инструкции для Sense 1 и Sense 2.

import { icon, el } from './icons.mjs';
import { api } from './api.mjs';
import { toast, card, badge } from './widgets.mjs';
import { app } from './app.mjs';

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
  ['Поставьте OpenNI2', 'Скачайте OpenNI 2.2 для своей системы (openni2 + NiViewer) и распакуйте, например, в /opt/OpenNI2.'],
  ['Библиотека в системе', 'Скрипт Install/OpenNI2-Linux-x64-2.2/install.sh создаст libOpenNI2.so в /usr/lib — студия найдёт её автоматически.'],
  ['udev-правило', 'Добавьте правило ниже и перезагрузите правила: sudo udevadm control --reload-rules && sudo udevadm trigger.'],
  ['Проверка', 'Вставьте Sense в USB 3.0, нажмите «Проверить снова» — устройство должно появиться в списке, а бэкенд OpenNI2 — позеленеть.'],
];

const STEPS_SENSE2 = [
  ['Поставьте librealsense2', 'SDK Intel RealSense 2.0: пакет librealsense2-dkms и librealsense2-dev либо сборка из исходников.'],
  ['Проверка камеры', 'Утилита rs-enumerate-devices должна увидеть SR300/R200 — это и есть камера Sense 2.'],
  ['udev-правило', 'Скрипт scripts/setup_udev_rules.sh из состава SDK настраивает права автоматически.'],
  ['Проверка', 'Нажмите «Проверить снова» — бэкенд librealsense2 станет зелёным.'],
];

export function renderHardwareView(root, { state }) {
  const page = el(`<div class="page fade-rise"><div class="page-inner">
    <h1 class="page-title">Подключение сканера</h1>
    <p class="page-sub">Sense Studio работает там, где воткнут сканер: сервер студии общается с устройством напрямую, браузер показывает картинку. Ни VPN, ни учётной записи производителя не нужно.</p>
    <div id="backends"></div>
    <div id="usbBlock"></div>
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
          <td>${known ? known.name : d.product || '—'}</td>
          <td>${known ? badge(known.hint, 'accent') : ''}</td>
        </tr>`);
        utbl.querySelector('tbody').appendChild(tr);
      }
      usbCard.appendChild(utbl);
    } else {
      usbCard.appendChild(el(`<p style="font-size:13px;color:var(--tx3)">Список USB недоступен на этой платформе или утилита lsusb не найдена. На Windows смотрите Диспетчер устройств — «Камеры» и «Устройства USB».</p>`));
    }
    if (report.devices.length) {
      usbCard.appendChild(el(`<p style="font-size:13px;color:var(--ok);margin-top:10px">${icon('Check')} Похоже, сканер подключён — VID ${report.devices[0].vid}. Если бэкенд ещё «не найден», поставьте соответствующую библиотеку ниже.</p>`));
    }
    page.querySelector('#usbBlock').innerHTML = '';
    page.querySelector('#usbBlock').appendChild(usbCard);
    usbCard.querySelector('#refreshBtn').addEventListener('click', () => { load(); toast('Опрос шины USB…', 'info', 1400); });

    // Инструкции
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
      <div class="label">udev-правило для доступа без root</div>
      <div class="code">${UDEV_RULE.replace(/</g, '&lt;')}</div>
    </div>`);
    codeWrap.querySelector('.code').appendChild(copyBtn(UDEV_RULE));
    insCard.appendChild(codeWrap);

    insCard.appendChild(el(`<p style="font-size:12.5px;color:var(--tx3);margin-top:14px">Пока ни одна 3D-камера не подключена — студия работает с демонстрационным сканером: тот же интерфейс, те же инструменты редактора, синтезированное облако точек.</p>`));
    page.querySelector('#instructions').innerHTML = '';
    page.querySelector('#instructions').appendChild(insCard);
  }

  load();
  return { destroy() {} };
}
