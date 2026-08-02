#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# 功能說明：在使用 systemd 的 Linux 發行版安裝 BlockPilot 服務。
# 安全說明：服務以專用 blockpilot 帳號執行，不使用 root 執行面板程序。
# 使用方式：sudo ./scripts/install-systemd.sh [安裝目錄]；預設為 /opt/blockpilot。
set -Eeuo pipefail

SOURCE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_ROOT="${1:-/opt/blockpilot}"
SERVICE_FILE="/etc/systemd/system/blockpilot.service"

[[ "${EUID}" -eq 0 ]] || { echo "請使用 sudo 執行此安裝程式。" >&2; exit 1; }
command -v systemctl >/dev/null 2>&1 || { echo "此系統未使用 systemd。" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "找不到 Node.js 22–26。" >&2; exit 1; }

# 建立無互動登入權限的專用服務帳號；既有帳號不會被修改。
if ! id blockpilot >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /var/lib/blockpilot --shell /usr/sbin/nologin blockpilot
fi

mkdir -p "$INSTALL_ROOT"
# rsync 可保留權限並排除執行中資料；若系統沒有 rsync，改用 cp 完成首次安裝。
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude runtime --exclude Server --exclude .env "$SOURCE_ROOT/" "$INSTALL_ROOT/"
else
  cp -a "$SOURCE_ROOT/." "$INSTALL_ROOT/"
fi
mkdir -p "$INSTALL_ROOT/runtime" "$INSTALL_ROOT/Server"
chown -R blockpilot:blockpilot "$INSTALL_ROOT"
chmod +x "$INSTALL_ROOT/start-linux.sh"

# 首次安裝先建立隨機管理員密碼，讓帳密直接顯示在安裝終端機而不是只留在 journal。
if [[ ! -f "$INSTALL_ROOT/.env" ]]; then
  runuser -u blockpilot -- node "$INSTALL_ROOT/scripts/setup-env.mjs"
fi

sed "s|@BLOCKPILOT_ROOT@|$INSTALL_ROOT|g" "$SOURCE_ROOT/packaging/systemd/blockpilot.service" > "$SERVICE_FILE"
systemctl daemon-reload
systemctl enable --now blockpilot.service
systemctl --no-pager --full status blockpilot.service || true
