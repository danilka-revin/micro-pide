#!/usr/bin/env bash
# ============================================================
# Sense Studio — установщик для Linux
# Скачивает Node.js (если нет), приложение с GitHub main,
# ставит зависимости и открывает веб-приложение в браузере.
# Повторный запуск = обновление до последнего коммита main.
#
#   bash sense-studio-linux.sh            # установить и открыть
#   bash sense-studio-linux.sh --no-open  # не открывать браузер
# ============================================================
set -euo pipefail

REPO="${SENSE_STUDIO_REPO:-danilka-revin/micro-pide}"
BRANCH="${SENSE_STUDIO_BRANCH:-main}"
APP_DIR="${SENSE_STUDIO_HOME:-$HOME/.local/share/sense-studio}"
PORT="${SENSE_STUDIO_PORT:-3000}"
NODE_FALLBACK_VERSION="v22.11.0"
NO_OPEN=0
[ "${1:-}" = "--no-open" ] && NO_OPEN=1

say()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m !!\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m ==\033[0m %s\n' "$*"; exit 1; }

for tool in curl tar; do
  command -v "$tool" >/dev/null 2>&1 || die "Нужны утилиты curl и tar — установите их и повторите"
done

# ---------- 1. Node.js >= 18 ----------
node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local major
  major=$(node -v | sed 's/^v//' | cut -d. -f1)
  [ "${major:-0}" -ge 18 ]
}

ensure_node() {
  if node_ok; then say "Node.js уже установлен: $(node -v)"; return 0; fi
  say "Node.js не найден или старше 18 — устанавливаю"

  if command -v apt-get >/dev/null 2>&1; then
    say "Пробую apt (NodeSource)"
    (curl -fsSL "https://deb.nodesource.com/setup_22.x" | sudo -E bash - \
      && sudo apt-get install -y nodejs) \
      || sudo apt-get install -y nodejs npm \
      || warn "apt не сработал — попробую tarball с nodejs.org"
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y nodejs || warn "dnf не сработал — попробую tarball"
  elif command -v pacman >/dev/null 2>&1; then
    sudo pacman -S --noconfirm nodejs npm || warn "pacman не сработал — попробую tarball"
  elif command -v zypper >/dev/null 2>&1; then
    sudo zypper install -y nodejs20 || sudo zypper install -y nodejs || warn "zypper не сработал — попробую tarball"
  fi

  if ! node_ok; then
    say "Ставлю Node.js ${NODE_FALLBACK_VERSION} в ~/.local/opt/node (без прав root)"
    local arch narch
    arch=$(uname -m)
    case "$arch" in
      x86_64) narch=x64 ;;
      aarch64|arm64) narch=arm64 ;;
      *) die "Неизвестная архитектура: $arch" ;;
    esac
    local nv="${NODE_FALLBACK_VERSION}"
    mkdir -p "$HOME/.local/opt"
    curl -fsSL "https://nodejs.org/dist/${nv}/node-${nv}-linux-${narch}.tar.xz" -o /tmp/sense-node.txz
    rm -rf "$HOME/.local/opt/node"
    mkdir -p "$HOME/.local/opt/node"
    tar -xJf /tmp/sense-node.txz -C "$HOME/.local/opt/node" --strip-components=1
    export PATH="$HOME/.local/opt/node/bin:$PATH"
    node_ok || die "Node.js не установился — поставьте Node 18+ вручную и повторите"
  fi
  say "Node.js готов: $(node -v)"
}
ensure_node

# ---------- 2. Остановить старый экземпляр ----------
if [ -f "$APP_DIR/sense-studio.pid" ]; then
  OLDPID=$(cat "$APP_DIR/sense-studio.pid" 2>/dev/null || true)
  if [ -n "${OLDPID:-}" ] && kill -0 "$OLDPID" 2>/dev/null; then
    say "Останавливаю прежний сервер (pid $OLDPID)"
    kill "$OLDPID" 2>/dev/null || true
    sleep 1
  fi
fi
pkill -f "node .*sense-studio/server/server.mjs" 2>/dev/null || true

# ---------- 3. Скачать и заменить ----------
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

say "Скачиваю Sense Studio (ветка $BRANCH с GitHub)"
curl -fsSL "https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}" -o "$WORK/app.tgz"
tar -xzf "$WORK/app.tgz" -C "$WORK"
SRC=$(find "$WORK" -mindepth 1 -maxdepth 1 -type d | head -1)
[ -n "$SRC" ] || die "В архиве не нашёлся каталог исходников"

# Запоминаем коммит для кнопки обновления
say "Определяю версию (последний коммит main)"
API_JSON=$(curl -fsSL "https://api.github.com/repos/${REPO}/commits/${BRANCH}" || true)
SHA=$(printf '%s' "$API_JSON" | grep -m1 '"sha"' | cut -d'"' -f4 || true)
SHA=${SHA:-unknown}

# Сохраняем пользовательские данные (сканы) и node_modules
KEEP="$WORK/keep"
mkdir -p "$KEEP"
if [ -d "$APP_DIR" ]; then
  [ -d "$APP_DIR/data" ]    && mv "$APP_DIR/data" "$KEEP/data"
  [ -d "$APP_DIR/node_modules" ] && mv "$APP_DIR/node_modules" "$KEEP/node_modules"
fi

rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
cp -a "$SRC/." "$APP_DIR/"
if [ -d "$KEEP/data" ]; then mv "$KEEP/data" "$APP_DIR/data"; fi
if [ -d "$KEEP/node_modules" ]; then mv "$KEEP/node_modules" "$APP_DIR/node_modules"; fi

mkdir -p "$APP_DIR/data"
printf '{\n  "sha": "%s",\n  "updatedAt": "%s",\n  "by": "linux-installer"\n}\n' \
  "$SHA" "$(date -Iseconds)" > "$APP_DIR/data/version.json"

# ---------- 4. Зависимости ----------
say "Ставлю зависимости (npm install)"
(cd "$APP_DIR" && npm install --omit=dev --no-audit --no-fund --loglevel=error)

# ---------- 5. Запуск ----------
say "Запускаю Sense Studio на http://localhost:${PORT}"
cd "$APP_DIR"
PORT="$PORT" nohup node server/server.mjs > "$APP_DIR/sense-studio.log" 2>&1 &
echo $! > "$APP_DIR/sense-studio.pid"
disown || true
sleep 1.5

if command -v curl >/dev/null 2>&1; then
  if curl -fsS "http://localhost:${PORT}/api/health" >/dev/null 2>&1 \
     && kill -0 "$(cat "$APP_DIR/sense-studio.pid" 2>/dev/null)" 2>/dev/null; then
    say "Сервер отвечает"
  else
    warn "Сервер пока не ответил — смотрите лог: $APP_DIR/sense-studio.log"
  fi
fi

if [ "$NO_OPEN" -eq 0 ]; then
  (xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 \
    || open "http://localhost:${PORT}" >/dev/null 2>&1) \
    && say "Открыл браузер" || say "Откройте в браузере: http://localhost:${PORT}"
fi

cat <<EOF

Sense Studio установлен:  $APP_DIR
Версия (коммит main):     ${SHA:0:7}
Логи:                     $APP_DIR/sense-studio.log
Остановить:               kill \$(cat $APP_DIR/sense-studio.pid)
Обновиться:               запустите этот скрипт ещё раз

EOF
