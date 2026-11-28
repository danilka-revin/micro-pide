@echo off
rem ============================================================
rem Sense Studio - установщик для Windows 10/11
rem Ставит Node.js (через winget или zip), скачивает приложение
rem с GitHub main, ставит зависимости и открывает веб-приложение.
rem Повторный запуск = обновление до последнего коммита main.
rem ============================================================
setlocal EnableDelayedExpansion
set "REPO=danilka-revin/micro-pide"
set "APPDIR=%LOCALAPPDATA%\SenseStudio"
set "PORT=3000"
set "NODEZIPVER=v22.11.0"

echo.
echo === Sense Studio: установка (Windows) ===
echo.

rem ---------- 1. Проверить curl и tar (встроены в Win10+) ----------
where curl.exe >nul 2>nul
if errorlevel 1 (
  echo [!] curl.exe не найден - нужен Windows 10 1803+ или Windows 11
  pause
  exit /b 1
)
where tar.exe >nul 2>nul
if errorlevel 1 (
  echo [!] tar.exe не найден - нужен Windows 10 1803+ или Windows 11
  pause
  exit /b 1
)

rem ---------- 2. Node.js >= 18 ----------
set "NODEOK="
where node >nul 2>nul
if not errorlevel 1 (
  for /f "tokens=1,2 delims=." %%a in ('node -v') do set "NODEV=%%a"
  set "NODEV=!NODEV:v=!"
  if !NODEV! GEQ 18 set "NODEOK=1"
)

if defined NODEOK (
  echo [ok] Node.js уже установлен: 
  node -v
) else (
  echo [..] Node.js не найден - ставлю LTS через winget
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements --silent
  rem winget ставит MSI, PATH обновится только для новых процессов:
  set "PATH=%PATH%;%ProgramFiles%\nodejs"
  where node >nul 2>nul
  if errorlevel 1 (
    echo [..] winget не сработал - качаю zip Node.js с nodejs.org
    if not exist "%APPDIR%\node" mkdir "%APPDIR%\node"
    curl.exe -fsSL -o "%TEMP%\sense-node.zip" "https://nodejs.org/dist/%NODEZIPVER%/node-%NODEZIPVER%-win-x64.zip"
    if errorlevel 1 (
      echo [!] Не удалось скачать Node.js. Установите Node 18+ вручную и повторите.
      pause
      exit /b 1
    )
    powershell -NoProfile -Command "Expand-Archive -LiteralPath '%TEMP%\sense-node.zip' -DestinationPath '%APPDIR%\node' -Force"
    set "PATH=%PATH%;%APPDIR%\node\node-%NODEZIPVER%-win-x64"
  )
  where node >nul 2>nul
  if errorlevel 1 (
    echo [!] Node.js установлен, но недоступен в этой сессии.
    echo     Закройте окно, откройте установщик заново - он продолжит.
    pause
    exit /b 1
  )
  echo [ok] Node.js: 
  node -v
)

rem ---------- 3. Остановить старый экземпляр ----------
taskkill /FI "WINDOWTITLE eq Sense Studio*" /F >nul 2>nul
rem WMIC есть не во всех Windows 11 (24H2+) — дублируем через PowerShell
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'SenseStudio' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>nul

rem ---------- 4. Скачать и заменить ----------
echo [..] Скачиваю Sense Studio (ветка main с GitHub)
if not exist "%TEMP%\sense-extract" mkdir "%TEMP%\sense-extract"
del /f /q "%TEMP%\sense-app.tgz" 2>nul
curl.exe -fsSL -o "%TEMP%\sense-app.tgz" "https://codeload.github.com/%REPO%/tar.gz/refs/heads/main"
if errorlevel 1 (
  echo [!] GitHub недоступен - проверьте сеть и повторите
  pause
  exit /b 1
)
rd /s /q "%TEMP%\sense-extract" 2>nul
mkdir "%TEMP%\sense-extract"
tar -xzf "%TEMP%\sense-app.tgz" -C "%TEMP%\sense-extract"
set "SRC="
for /d %%d in ("%TEMP%\sense-extract\*") do set "SRC=%%d"
if not defined SRC (
  echo [!] В архиве не нашёлся каталог исходников
  pause
  exit /b 1
)

rem Сохраняем данные (сканы) и версию
if exist "%APPDIR%\data" move "%APPDIR%\data" "%TEMP%\sense-keep-data" >nul
if exist "%APPDIR%" rd /s /q "%APPDIR%"
mkdir "%APPDIR%"
echo [..] Распаковываю
xcopy "%SRC%\*" "%APPDIR%\" /e /i /q /y >nul
if exist "%TEMP%\sense-keep-data" move "%TEMP%\sense-keep-data" "%APPDIR%\data" >nul

rem Записываем текущий коммит для кнопки обновления
echo [..] Определяю версию
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'https://api.github.com/repos/%REPO%/commits/main' -Headers @{ 'User-Agent' = 'sense-studio' }; if (-not (Test-Path '%APPDIR%\data')) { New-Item -ItemType Directory -Path '%APPDIR%\data' | Out-Null }; @{ sha = $r.sha; committedAt = $r.commit.committer.date; updatedAt = (Get-Date).ToString('o'); by = 'windows-installer' } | ConvertTo-Json | Set-Content -Path '%APPDIR%\data\version.json' -Encoding UTF8 } catch {}"

rem ---------- 5. Зависимости ----------
echo [..] Ставлю зависимости ^(npm install^)
pushd "%APPDIR%"
call npm install --omit=dev --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  echo [!] npm install завершился с ошибкой - смотрите сообщения выше
  pause
  popd
  exit /b 1
)

rem ---------- 6. Запуск ----------
echo [..] Открываю http://localhost:%PORT% в браузере
start "" cmd /c "title Sense Studio && set PORT=%PORT%&& node server\server.mjs"
timeout /t 2 /nobreak >nul
start "" "http://localhost:%PORT%"
popd

echo.
echo === Готово ===
echo Приложение:   %APPDIR%
echo Адрес:        http://localhost:%PORT%
echo Остановить:   закройте окно Sense Studio
echo Обновиться:   запустите этот файл ещё раз
echo.
pause
