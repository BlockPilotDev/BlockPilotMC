#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# 功能說明：將 BlockPilotMC 安裝到 systemd 主機，預先完成 Linux 相依套件安裝與正式建置。
# 安全說明：面板以專用 blockpilot 帳號執行；systemd 啟動階段不再執行 npm install 或前端編譯。
# 使用方式：sudo ./scripts/install-systemd.sh [安裝目錄]；預設為 /opt/blockpilot。

set -Eeuo pipefail

SOURCE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_ROOT="${1:-/opt/blockpilot}"
SERVICE_FILE="/etc/systemd/system/blockpilot.service"
NODE_BIN="$(command -v node || true)"

fail() { printf '[BlockPilotMC][ERROR] %s\n' "$*" >&2; exit 1; }
info() { printf '[BlockPilotMC][INFO] %s\n' "$*"; }

[[ "${EUID}" -eq 0 ]] || fail "請使用 sudo 執行此安裝程式。"
command -v systemctl >/dev/null 2>&1 || fail "此系統未使用 systemd。"
[[ -n "$NODE_BIN" ]] || fail "找不到 Node.js 22–26。"
command -v npm >/dev/null 2>&1 || fail "找不到 npm 10 以上版本。"

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
NPM_MAJOR="$(npm -v | cut -d. -f1)"
(( NODE_MAJOR >= 22 && NODE_MAJOR < 27 )) || fail "Node.js 版本不支援：$(node -v)，需要 22–26。"
[[ "$NPM_MAJOR" =~ ^[0-9]+$ ]] && (( NPM_MAJOR >= 10 )) || fail "npm 版本不支援：$(npm -v)，需要 10 以上。"

if ! id blockpilot >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /var/lib/blockpilot --shell /usr/sbin/nologin blockpilot
fi

# 更新前先停止既有服務，避免檔案正在讀取時被替換。
if systemctl list-unit-files blockpilot.service >/dev/null 2>&1; then
  systemctl stop blockpilot.service 2>/dev/null || true
fi

mkdir -p "$INSTALL_ROOT"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete \
    --exclude runtime \
    --exclude Server \
    --exclude .env \
    --exclude node_modules \
    --exclude apps/api/dist \
    --exclude apps/web/dist \
    --exclude release \
    "$SOURCE_ROOT/" "$INSTALL_ROOT/"
else
  # 沒有 rsync 時以 tar 複製原始碼，同樣保留既有執行資料與設定。
  tar -C "$SOURCE_ROOT" \
    --exclude='./runtime' \
    --exclude='./Server' \
    --exclude='./.env' \
    --exclude='./node_modules' \
    --exclude='./apps/api/dist' \
    --exclude='./apps/web/dist' \
    --exclude='./release' \
    -cf - . | tar -C "$INSTALL_ROOT" -xf -
fi

mkdir -p "$INSTALL_ROOT/runtime" "$INSTALL_ROOT/Server"
# 清除舊建置輸出，避免升級後留下已刪除的 JavaScript 或靜態資源。
rm -rf "$INSTALL_ROOT/apps/api/dist" "$INSTALL_ROOT/apps/web/dist"
chown -R blockpilot:blockpilot "$INSTALL_ROOT"
chmod +x "$INSTALL_ROOT/start-linux.sh"

info "正在安裝 Linux 相依套件並建置正式版本，第一次執行可能需要數分鐘…"
runuser -u blockpilot -- env HOME=/var/lib/blockpilot bash -lc "
  set -Eeuo pipefail
  cd '$INSTALL_ROOT'
  npm ci
  npm run build
  node -e \"require('better-sqlite3'); console.log('[BlockPilotMC] better-sqlite3: OK')\"
  node -p 'process.platform + \"-\" + process.arch' > node_modules/.blockpilot-platform
"

# 首次安裝自動建立 .env，帳密直接顯示在目前終端機；升級時保留既有設定。
if [[ ! -f "$INSTALL_ROOT/.env" ]]; then
  runuser -u blockpilot -- env HOME=/var/lib/blockpilot node "$INSTALL_ROOT/scripts/setup-env.mjs"
fi
chmod 600 "$INSTALL_ROOT/.env"
chown blockpilot:blockpilot "$INSTALL_ROOT/.env"

# 服務直接啟動已建置完成的 app.js，避免唯讀服務環境再次執行 npm 或 Vite。
SERVICE_TEMPLATE="$(cat "$SOURCE_ROOT/packaging/systemd/blockpilot.service")"
SERVICE_TEMPLATE="${SERVICE_TEMPLATE//@BLOCKPILOT_ROOT@/$INSTALL_ROOT}"
SERVICE_TEMPLATE="${SERVICE_TEMPLATE//@NODE_BIN@/$NODE_BIN}"
printf '%s\n' "$SERVICE_TEMPLATE" > "$SERVICE_FILE"

systemctl daemon-reload
systemctl reset-failed blockpilot.service 2>/dev/null || true
systemctl enable --now blockpilot.service
sleep 2

if ! systemctl is-active --quiet blockpilot.service; then
  systemctl --no-pager --full status blockpilot.service || true
  journalctl -u blockpilot.service -n 80 --no-pager || true
  fail "BlockPilotMC 服務啟動失敗，請查看上方日誌。"
fi

info "BlockPilotMC 已安裝並啟動。"
systemctl --no-pager --full status blockpilot.service || true
