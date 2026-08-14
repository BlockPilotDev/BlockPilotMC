/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadOrCreateJwtSecret } from './jwt-secret-store.js';
import { parseConfiguredOrigins } from './network-access.js';
import { consoleText, translateSecurityWarning } from './console-locale.js';

const sourceRoot = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const executableRoot = path.dirname(process.execPath);
const configuredRoot = process.env.BLOCKPILOT_ROOT?.trim();
export const projectRoot = configuredRoot
  ? path.resolve(configuredRoot)
  : fs.existsSync(path.join(executableRoot, 'app.js'))
    ? executableRoot
    : sourceRoot;
export const envPath = path.join(projectRoot, '.env');

// The project-local .env is authoritative for ordinary administrator settings.
const envResult = dotenv.config({ path: envPath, override: true });
export const envLoaded = !envResult.error && fs.existsSync(envPath);

const legacyJwtSecret = process.env.JWT_SECRET;
// Migrate a legacy CurseForge key out of .env into encrypted SQLite storage.
export const legacyCurseForgeApiKeyForMigration = process.env.CURSEFORGE_API_KEY?.trim() ?? '';
const hiddenEnvKeys = new Set([
  'JWT_SECRET',
  'DATA_DIR',
  'PAPER_USER_AGENT',
  'MODRINTH_USER_AGENT',
  'REMOTE_ARCHIVE_USER_AGENT',
  'CURSEFORGE_API_KEY',
]);

function removeInternalSettingsFromEnv(): void {
  if (!fs.existsSync(envPath)) return;
  try {
    const original = fs.readFileSync(envPath, 'utf8');
    const filtered = original
      .split(/\r?\n/)
      .filter((line) => {
        const assignment = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (assignment?.[1] && hiddenEnvKeys.has(assignment[1])) return false;
        if (/^\s*#\s*(PaperMC requires|Modrinth requests|User-Agent used when BlockPilot)/i.test(line)) return false;
        return true;
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+|\n+$/g, '');
    const normalized = filtered ? `${filtered}\n` : '';
    if (normalized !== original.replace(/\r\n/g, '\n')) {
      fs.writeFileSync(envPath, normalized, 'utf8');
    }
  } catch (error) {
    console.warn(`[BlockPilot][WARN] ${consoleText({ en: 'Unable to clean legacy internal settings from .env', zhTW: '無法清理舊版 .env 內部設定', zhCN: '无法清理旧版 .env 内部设置' })}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const jwtSecretResult = loadOrCreateJwtSecret({ projectRoot, legacySecret: legacyJwtSecret });
removeInternalSettingsFromEnv();
for (const key of hiddenEnvKeys) delete process.env[key];

const providerLabels: Record<typeof jwtSecretResult.provider, string> = {
  'systemd-credential': 'systemd Credential',
  'docker-secret': consoleText({ en: 'container secret', zhTW: '容器 Secret', zhCN: '容器 Secret' }),
  'windows-dpapi': 'Windows DPAPI',
  'systemd-creds': 'systemd-creds',
  'protected-file': consoleText({ en: 'locally protected file', zhTW: '本機受限檔案', zhCN: '本机受限文件' }),
};
const action = jwtSecretResult.created
  ? consoleText({ en: 'created automatically', zhTW: '已自動建立', zhCN: '已自动创建' })
  : jwtSecretResult.migrated
    ? consoleText({ en: 'migrated securely', zhTW: '已安全遷移', zhCN: '已安全迁移' })
    : consoleText({ en: 'loaded securely', zhTW: '已安全載入', zhCN: '已安全加载' });
console.log(`[BlockPilot][Security] ${consoleText({ en: 'JWT security key', zhTW: 'JWT 安全金鑰', zhCN: 'JWT 安全密钥' })} ${action} (${providerLabels[jwtSecretResult.provider]})`);
if (jwtSecretResult.warning) console.warn(`[BlockPilot][WARN] ${translateSecurityWarning(jwtSecretResult.warning)}`);

const configuredPort = Number(process.env.PORT ?? 8787);
const configuredHost = process.env.HOST?.trim() || '0.0.0.0';
const configuredWebOrigins = parseConfiguredOrigins(process.env.WEB_ORIGINS, process.env.WEB_ORIGIN);

export const config = {
  port: Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535 ? configuredPort : 8787,
  host: configuredHost,
  jwtSecret: jwtSecretResult.secret,
  adminUsername: process.env.ADMIN_USERNAME?.trim() || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD?.trim() ?? '',
  dataDir: path.join(projectRoot, 'runtime'),
  // WEB_ORIGINS 支援多個來源；WEB_ORIGIN 僅保留舊版相容。
  webOrigins: configuredWebOrigins,
  paperUserAgent: 'BlockPilot/1.0.5 (Minecraft server panel; contact: local administrator)',
  modrinthUserAgent: 'BlockPilot/1.0.5 (Minecraft server panel; contact: local administrator)',
  curseForgeUserAgent: 'BlockPilot/1.0.5 (Minecraft server panel; contact: local administrator)',
  remoteArchiveUserAgent: 'BlockPilot/1.0.5 (Minecraft server panel; contact: local administrator)',
};
