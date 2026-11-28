# Sense Studio v0.2.0

Свободная студия 3D-сканирования для карманных сканеров **3D Systems Sense**:
управление сканером, живой облак точек, редактор меша и библиотека — в браузере,
без учётных записей, облаков и привязок производителя. Официальное приложение
Sense в ряде стран недоступно — эта студия работает полностью локально.

## Скриншоты

**Сканер — живой облак точек, лазерная линия уровня, «камера глубины»**

![Сканер](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/docs/screens/scanner-scan.png)

**Редактор меша — кисть выделения, правки, статистика**

![Редактор](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/docs/screens/editor-mesh.png)

**Библиотека сканов**

![Библиотека](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/docs/screens/library.png)

**Подключение сканера и установщики**

![Подключение](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/docs/screens/hardware-install.png)

**Настройки — светлая тема «Тёплая бумага»**

![Настройки](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/docs/screens/settings-light.png)

## Установка

Скачайте установщик под свою систему — он сам поставит Node.js, заберёт
приложение с GitHub, установит зависимости, запустит студию и откроет браузер.
Повторный запуск установщика = обновление до последнего коммита main.

**Установщики (файлы зафиксированы в теге v0.2.0):**

- **Linux**: [sense-studio-linux.sh](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/public/install/sense-studio-linux.sh) —
  `bash sense-studio-linux.sh`, или одной строкой:
  ```bash
  curl -fsSL https://raw.githubusercontent.com/danilka-revin/micro-pide/main/public/install/sense-studio-linux.sh -o sense-studio-linux.sh
  bash sense-studio-linux.sh
  ```
- **Windows 10/11**: [SenseStudio-Setup.cmd](https://raw.githubusercontent.com/danilka-revin/micro-pide/v0.2.0/public/install/SenseStudio-Setup.cmd) —
  сохранить и запустить двойным щелчком.
- **Из исходников**: `git clone && npm install && npm start` → http://localhost:3000

Подключение реального сканера — на экране «Подключение» студии: Sense 1
работает через OpenNI2 (PrimeSense, VID 1d27), Sense 2 — через librealsense2
(RealSense SR300/R200, VID 8086). Там же готовые udev-правила. Пока камеры
нет, студия работает с демонстрационным сканером — тем же интерфейсом.

## Что нового

- боковая панель сворачивается до иконок (кнопка в шапке), состояние запоминается;
- шрифты IBM Plex Sans + JetBrains Mono (variable, кириллица, офлайн, OFL 1.1);
- детект сканера: Linux читает `/sys/bus/usb` напрямую, Windows — PowerShell/pnputil,
  macOS — system_profiler; распознаёт PrimeSense и RealSense (SR300/R200/F200/D4xx);
- установщики Linux/Windows с автопостановкой Node.js и зависимостей;
- кнопка обновления: любой коммит в main = новая версия (проверка, tarball,
  npm install, перезапуск сервера, автообновление страницы; папка data сохраняется);
- сканер: проходы, шум датчика, пропуски, плотность точек, захват текстуры, seed;
- редактор: кисть/рамка/перемещение/линейка, сглаживание, заплатка дыр, уборка
  мелкого, упрощение, сварка, undo/redo, STL/OBJ/PLY экспорт, drag&drop импорт;
- библиотека с превью на сервере; 4 темы, свой акцент, мм/см, экспорт настроек.

## Проверено

- WS-поток сканера: 42 000 точек за 8 с, меш 12 021 треугольник;
- полный цикл обновления в изолированной установке (main → tarball → перезапуск);
- алгоритмы меша на 30 000 вершин (дыры, сглаживание, упрощение — десятки мс);
- SMESH save/load roundtrip через REST.

---

Шрифты: IBM Plex Sans © IBM (OFL 1.1), JetBrains Mono © JetBrains (OFL 1.1).
Дизайн выверен по навыку [unslop](https://github.com/heydamir/unslop) (CC BY 4.0).
