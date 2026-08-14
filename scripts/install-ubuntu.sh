#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# 功能說明：在 Ubuntu 或 Debian 系統以一行指令安裝 BlockPilotMC v1.0.5。
# 使用方式：curl -fsSL <raw-url>/scripts/install-ubuntu.sh | sudo bash

set -Eeuo pipefail

REPOSITORY="${BLOCKPILOT_REPOSITORY:-https://github.com/BlockPilotDev/BlockPilotMC.git}"
REF="${BLOCKPILOT_REF:-v1.0.5}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

[[ "${EUID}" -eq 0 ]] || { echo "請使用 sudo 執行安裝程式。" >&2; exit 1; }
command -v apt-get >/dev/null 2>&1 || { echo "此安裝程式只支援 Ubuntu / Debian。" >&2; exit 1; }

apt-get update
apt-get install -y curl ca-certificates git rsync build-essential python3 openjdk-21-jre-headless

node_major=0
if command -v node >/dev/null 2>&1; then
  node_major="$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
fi
if (( node_major < 22 || node_major >= 27 )); then
  curl -fsSL https://deb.nodesource.com/setup_22.x -o "$WORK/nodesource_setup.sh"
  bash "$WORK/nodesource_setup.sh"
  apt-get install -y nodejs
fi

node -v
npm -v
git clone --branch "$REF" --depth 1 "$REPOSITORY" "$WORK/BlockPilotMC"
cd "$WORK/BlockPilotMC"
chmod +x scripts/install-systemd.sh
./scripts/install-systemd.sh
