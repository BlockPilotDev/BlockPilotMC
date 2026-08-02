/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此 JavaScript 檔案包含啟動或執行階段邏輯。
 * 維護原則：重要分支、跨平台處理與錯誤回復流程必須保留註解。
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(root, '.env');
let generatedInitialCredentials = null;

/**
 * 第一次啟動若沒有 .env，建立具隨機密碼且權限受限的本機設定。
 * 這避免完整發行包或原始碼直接使用可預測的預設管理員密碼。
 */
function ensureInitialEnvironment() {
  if (fs.existsSync(envPath)) return;
  const username = 'admin';
  const password = crypto.randomBytes(24).toString('base64url');
  const content = [
    'PORT=8787',
    'HOST=0.0.0.0',
    `ADMIN_USERNAME=${username}`,
    `ADMIN_PASSWORD=${password}`,
    '# 可選：前端與 API 分開部署時使用，多個來源以逗號分隔。',
    'WEB_ORIGINS=http://localhost:8787,http://127.0.0.1:8787',
    '',
  ].join('\n');
  fs.writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  generatedInitialCredentials = { username, password };
}

process.chdir(root);
process.env.BLOCKPILOT_ROOT = root;
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
ensureInitialEnvironment();
dotenv.config({ path: envPath, override: true });

const VERSION = '1.0.1';
const WEB_BUILD_REVISION = VERSION;
const PORT = Number(process.env.PORT || 8787);
const COLOR = process.stdout.isTTY && process.env.NO_COLOR !== '1';
const ansi = {
  reset: COLOR ? '\x1b[0m' : '',
  bold: COLOR ? '\x1b[1m' : '',
  cyan: COLOR ? '\x1b[96m' : '',
  green: COLOR ? '\x1b[92m' : '',
  yellow: COLOR ? '\x1b[93m' : '',
  red: COLOR ? '\x1b[91m' : '',
  gray: COLOR ? '\x1b[90m' : '',
  white: COLOR ? '\x1b[97m' : '',
};

function time() {
  return new Intl.DateTimeFormat('zh-TW', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date());
}

function log(level, message) {
  const colors = { INFO: ansi.green, WARN: ansi.yellow, ERROR: ansi.red };
  const levelColor = colors[level] || ansi.white;
  console.log(`${ansi.gray}[${time()}]${ansi.reset}${levelColor}[${level}]${ansi.reset} ${message}`);
}

function getLanAddresses() {
  const result = [];
  for (const items of Object.values(os.networkInterfaces())) {
    for (const item of items || []) {
      if (item.family === 'IPv4' && !item.internal) result.push(item.address);
    }
  }
  return [...new Set(result)];
}

function printBanner() {
  const logo = String.raw`
 ____  _            _    ____  _ _       _
| __ )| | ___   ___| | _|  _ \(_) | ___ | |_
|  _ \| |/ _ \ / __| |/ / |_) | | |/ _ \| __|
| |_) | | (_) | (__|   <|  __/| | | (_) | |_
|____/|_|\___/ \___|_|\_\_|   |_|_|\___/ \__|
`;
  console.clear();
  console.log(`${ansi.cyan}${ansi.bold}${logo}${ansi.reset}`);
  console.log(`${ansi.white}+ Copyright (C) 2026 BlockPilot Minecraft Panel${ansi.reset}`);
  console.log(`${ansi.white}+ Version ${VERSION}${ansi.reset}`);
  console.log('');
}

function webIndexPaths() {
  return [
    path.join(root, 'web', 'index.html'),
    path.join(root, 'apps', 'web', 'dist', 'index.html'),
  ];
}

function webBuildStampPaths() {
  return [
    path.join(root, 'web', '.blockpilot-build'),
    path.join(root, 'apps', 'web', 'dist', '.blockpilot-build'),
  ];
}

function sourceWebBuildStampPath() {
  return path.join(root, 'apps', 'web', 'dist', '.blockpilot-build');
}

function webIsBuilt() {
  return webIndexPaths().some((file) => fs.existsSync(file));
}

function webBuildIsCurrent() {
  if (!webIsBuilt()) return false;
  return webBuildStampPaths().some((file) => {
    try { return fs.readFileSync(file, 'utf8').trim() === WEB_BUILD_REVISION; }
    catch { return false; }
  });
}

function buildWebIfNeeded() {
  const forceBuild = process.env.BLOCKPILOT_REBUILD_WEB === '1';
  const prebuiltService = process.env.BLOCKPILOT_PREBUILT === '1';
  if (webBuildIsCurrent() && !forceBuild) {
    log('INFO', '前端介面已就緒');
    return;
  }

  // systemd 安裝會在啟用服務前完成建置；正式服務不應在唯讀環境執行 npm 或 Vite。
  if (prebuiltService) {
    throw new Error('找不到目前版本的前端建置檔。請重新執行 scripts/install-systemd.sh 完成更新。');
  }

  const webRoot = path.join(root, 'apps', 'web');
  const viteEntry = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteEntry)) {
    throw new Error(`找不到前端建置程式：${viteEntry}`);
  }
  if (!fs.existsSync(path.join(webRoot, 'index.html'))) {
    throw new Error(`找不到前端原始檔：${webRoot}`);
  }

  log('WARN', forceBuild || webIsBuilt() ? '偵測到介面更新，正在重新建置，請稍候…' : '首次啟動正在建置前端介面，請稍候…');
  const result = spawnSync(process.execPath, [viteEntry, 'build'], {
    cwd: webRoot,
    env: { ...process.env, NODE_ENV: 'production' },
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`前端建置失敗（錯誤碼 ${result.status ?? 'unknown'}）${details ? `\n${details}` : ''}`);
  }
  if (!webIsBuilt()) {
    throw new Error('前端建置程序已完成，但找不到 apps\\web\\dist\\index.html');
  }
  fs.writeFileSync(sourceWebBuildStampPath(), `${WEB_BUILD_REVISION}\n`, 'utf8');
  log('INFO', '前端介面建置完成');
}

process.on('uncaughtException', (error) => {
  log('ERROR', `未捕捉錯誤：${error?.stack || error}`);
});
process.on('unhandledRejection', (error) => {
  log('ERROR', `Promise 錯誤：${error?.stack || error}`);
});

printBanner();
if (generatedInitialCredentials) {
  log('WARN', '首次啟動已建立 .env，請保存下列管理員帳密並於登入後變更密碼。');
  log('INFO', `初始管理員帳號：${generatedInitialCredentials.username}`);
  log('INFO', `初始管理員密碼：${generatedInitialCredentials.password}`);
}
log('INFO', '正在載入 BlockPilot 核心模組…');
log('INFO', `執行環境：Node.js ${process.version} / ${process.platform} ${process.arch}`);
log('INFO', `工作目錄：${root}`);

const releaseApi = new URL('./app/api/dist/index.js', import.meta.url);
const sourceApi = new URL('./apps/api/dist/index.js', import.meta.url);

try {
  buildWebIfNeeded();

  try {
    await import(releaseApi.href);
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    await import(sourceApi.href);
  }

  log('INFO', '==============================================');
  log('INFO', 'BlockPilot Minecraft Panel 已啟動');
  log('INFO', `面板網址：http://127.0.0.1:${PORT}`);
  log('INFO', `API 檢查：http://127.0.0.1:${PORT}/api/health`);
  for (const address of getLanAddresses()) {
    log('INFO', `區域網路：http://${address}:${PORT}`);
  }
  log('INFO', '5173 為開發模式連接埠，標準啟動不需使用');
  log('INFO', '關閉本程式請按 Ctrl+C');
  log('INFO', '==============================================');
} catch (error) {
  log('ERROR', `面板啟動失敗：${error?.stack || error}`);
  process.exitCode = 1;
}
