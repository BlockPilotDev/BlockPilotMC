#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# 功能說明：啟動 Linux 版 BlockPilot，並檢查 Node.js、相依套件與前端建置狀態。
# 維護原則：新增發行版相容處理時，必須註明適用環境與失敗後的處置方式。

set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

info() { printf '\033[90m[%(%H:%M:%S)T]\033[0m\033[92m[INFO]\033[0m %s\n' -1 "$*"; }
warn() { printf '\033[90m[%(%H:%M:%S)T]\033[0m\033[93m[WARN]\033[0m %s\n' -1 "$*"; }
fail() { printf '\033[90m[%(%H:%M:%S)T]\033[0m\033[91m[ERROR]\033[0m %s\n' -1 "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js was not found. Install Node.js 22–26 first."
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if (( NODE_MAJOR < 22 || NODE_MAJOR >= 27 )); then
  fail "Unsupported Node.js version: $(node -v). BlockPilot requires Node.js 22–26."
fi

PLATFORM_ID="$(node -p 'process.platform + \"-\" + process.arch')"
PLATFORM_FILE="node_modules/.blockpilot-platform"
INSTALLED_PLATFORM="$(cat "$PLATFORM_FILE" 2>/dev/null || true)"

if [[ ! -d node_modules ]] || [[ ! -f node_modules/.package-lock.json ]] || [[ "$INSTALLED_PLATFORM" != "$PLATFORM_ID" ]]; then
  command -v npm >/dev/null 2>&1 || fail "npm was not found."
  warn "Installing dependencies for $PLATFORM_ID. This is required once when moving from Windows to Linux..."
  rm -rf node_modules
  npm ci
  printf '%s\n' "$PLATFORM_ID" > "$PLATFORM_FILE"
elif ! node -e "require('better-sqlite3')" >/dev/null 2>&1; then
  command -v npm >/dev/null 2>&1 || fail "npm was not found."
  warn "Rebuilding native modules for Linux..."
  npm rebuild better-sqlite3 esbuild
fi

# GitHub 原始碼不提交 API dist；首次啟動或原始碼較新時自動重新建置 API。
API_ENTRY="apps/api/dist/index.js"
if [[ ! -f "$API_ENTRY" ]] || find apps/api/src -type f -newer "$API_ENTRY" -print -quit 2>/dev/null | grep -q .; then
  command -v npm >/dev/null 2>&1 || fail "npm was not found."
  warn "Building the BlockPilot API..."
  npm run build -w @blockpilot/api
fi

mkdir -p runtime Server
chmod 700 runtime 2>/dev/null || true
info "Starting BlockPilot with $(node -v) on $(uname -s)..."
exec node app.js
