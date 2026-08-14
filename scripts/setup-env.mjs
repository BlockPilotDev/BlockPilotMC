/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此工具腳本用於安裝、檢查、封裝或維護工作。
 * 維護原則：命令副作用、檔案修改範圍與失敗處理必須以註解標示。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, '.env');
const force = process.argv.includes('--force');
const args = process.argv.filter((value) => value !== '--force');
const username = (args[2] || 'admin').trim() || 'admin';

if (fs.existsSync(target) && !force) {
  console.error('[BlockPilot] .env 已存在，未覆蓋。需要重建時請加上 --force。');
  process.exit(1);
}

const password = crypto.randomBytes(24).toString('base64url');
const content = [
  'PORT=8787',
  'HOST=0.0.0.0',
  `ADMIN_USERNAME=${username}`,
  `ADMIN_PASSWORD=${password}`,
  '# 可選：多個外部分離前端來源以逗號分隔；一般同源與 LAN IP 會自動允許。',
  'WEB_ORIGINS=http://localhost:8787,http://127.0.0.1:8787',
  '# CurseForge 官方 Core API Key；真實值只放在本機 .env，不要提交 GitHub。',
  '',
].join('\n');

fs.writeFileSync(target, content, { encoding: 'utf8', flag: force ? 'w' : 'wx' });
console.log('[BlockPilot] .env 已建立');
console.log('[BlockPilot] JWT 安全金鑰會在第一次啟動時自動產生並由作業系統安全保存。');
console.log(`[BlockPilot] 管理員帳號：${username}`);
console.log(`[BlockPilot] 管理員密碼：${password}`);
console.log('[BlockPilot] 請先保存這組密碼，再啟動 BlockPilot。');
