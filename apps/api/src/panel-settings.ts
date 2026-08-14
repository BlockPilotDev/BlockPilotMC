/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：集中管理公開品牌外觀、登入頁文字與需要重新啟動才會生效的面板網路設定。
 * 維護原則：背景檔案只允許安全的點陣圖片格式；PORT/HOST 寫入 .env 前必須完成格式驗證。
 */

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { config, envPath } from './config.js';
import { db } from './db.js';
import { localIpv4Addresses } from './network-access.js';
import { readBackupStorageStatus, updateBackupStorageDirectory } from './backup-storage.js';

const brandingDirectory = path.join(config.dataDir, 'branding');

export type PublicPanelSettings = {
  loginTitle: string;
  loginSubtitle: string;
  backgroundUrl: string | null;
  backgroundOpacity: number;
};

export type AdminPanelSettings = PublicPanelSettings & {
  port: number;
  bindIp: string;
  effectiveBindIp: string;
  availableIpv4: string[];
  restartRequired: boolean;
  backupStorageDirectory: string;
  backupStorageDefaultDirectory: string;
  backupStorageIsDefault: boolean;
  backupStorageExists: boolean;
  backupStorageWritable: boolean;
  backupStorageFreeBytes: number | null;
};

const defaults = {
  loginTitle: 'Minecraft 伺服器營運工作台',
  loginSubtitle: '伺服器、世界、模組與備份，在同一個操作網格內完成管理。',
  backgroundOpacity: '18',
  backgroundFile: '',
  backgroundMime: '',
  backgroundVersion: '0',
};

type SettingKey = keyof typeof defaults;

/** 讀取單一設定；找不到時使用程式內安全預設值。 */
function getSetting(key: SettingKey): string {
  const row = db.prepare('SELECT value FROM panel_settings WHERE key=?').get(key) as { value: string } | undefined;
  return row?.value ?? defaults[key];
}

/** 以 UPSERT 保存單一設定，避免介面設定散落在不同資料表。 */
function setSetting(key: SettingKey, value: string): void {
  db.prepare(`INSERT INTO panel_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`)
    .run(key, value);
}

function envValue(key: string): string | undefined {
  if (!fs.existsSync(envPath)) return undefined;
  const match = fs.readFileSync(envPath, 'utf8').match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, 'm'));
  return match?.[1]?.trim();
}

/**
 * 原子更新 .env 指定欄位，保留其他管理員自訂值與註解。
 * 先寫暫存檔再 rename，避免停電或磁碟錯誤留下半份設定。
 */
function updateEnv(updates: Record<string, string>): void {
  const newline = os.EOL;
  const source = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = source ? source.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(updates));
  const output = lines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (!match || !remaining.has(match[1]!)) return line;
    const value = remaining.get(match[1]!)!;
    remaining.delete(match[1]!);
    return `${match[1]}=${value}`;
  });
  for (const [key, value] of remaining) output.push(`${key}=${value}`);
  while (output.length && output.at(-1) === '') output.pop();
  output.push('');

  const content = output.join(newline);
  const temporaryPath = `${envPath}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporaryPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryPath, envPath);
  } catch (error) {
    // systemd 可將既有 .env 設為可寫、但維持安裝目錄唯讀；此時無法建立同層暫存檔。
    try { fs.rmSync(temporaryPath, { force: true }); } catch { /* Ignore cleanup failures. */ }
    const code = error instanceof Error && 'code' in error ? String(error.code) : '';
    if (!['EACCES', 'EPERM', 'EROFS'].includes(code) || !fs.existsSync(envPath)) throw error;
    fs.writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
  }
  try { fs.chmodSync(envPath, 0o600); } catch { /* Windows does not expose POSIX mode semantics. */ }
}

function safeBackgroundPath(): string | null {
  const name = path.basename(getSetting('backgroundFile'));
  if (!name) return null;
  const resolved = path.join(brandingDirectory, name);
  return fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? resolved : null;
}

export function readPublicPanelSettings(): PublicPanelSettings {
  const background = safeBackgroundPath();
  const opacity = Math.max(0, Math.min(80, Number(getSetting('backgroundOpacity')) || 18));
  const persistedVersion = getSetting('backgroundVersion');
  const backgroundVersion = persistedVersion !== '0'
    ? persistedVersion
    : background
      ? `${Math.floor(fs.statSync(background).mtimeMs)}-${fs.statSync(background).size}`
      : '0';
  return {
    loginTitle: getSetting('loginTitle'),
    loginSubtitle: getSetting('loginSubtitle'),
    backgroundUrl: background ? `/api/public/appearance/background?v=${encodeURIComponent(backgroundVersion)}` : null,
    backgroundOpacity: opacity,
  };
}

export function readAdminPanelSettings(): AdminPanelSettings {
  const publicSettings = readPublicPanelSettings();
  const configuredPort = Number(envValue('PORT') || config.port);
  const configuredHost = envValue('HOST') || config.host;
  return {
    ...publicSettings,
    ...readBackupStorageStatus(),
    port: Number.isInteger(configuredPort) && configuredPort >= 1 && configuredPort <= 65535 ? configuredPort : config.port,
    bindIp: configuredHost === '0.0.0.0' ? '' : configuredHost,
    effectiveBindIp: config.host,
    availableIpv4: localIpv4Addresses(),
    restartRequired: configuredPort !== config.port || configuredHost !== config.host,
  };
}

export function updateAppearanceSettings(input: {
  loginTitle: string;
  loginSubtitle: string;
  backgroundOpacity: number;
}): PublicPanelSettings {
  setSetting('loginTitle', input.loginTitle.trim());
  setSetting('loginSubtitle', input.loginSubtitle.trim());
  setSetting('backgroundOpacity', String(Math.max(0, Math.min(80, Math.round(input.backgroundOpacity)))));
  return readPublicPanelSettings();
}

export function updateBackupStorageSettings(input: { directory: string }): AdminPanelSettings {
  updateBackupStorageDirectory(input.directory);
  return readAdminPanelSettings();
}

export function updateNetworkSettings(input: { port: number; bindIp: string }): AdminPanelSettings {
  const bindIp = input.bindIp.trim();
  if (bindIp && net.isIP(bindIp) === 0) throw new Error('面板綁定 IP 格式不正確');
  const host = bindIp || '0.0.0.0';
  const localOrigins = [`http://localhost:${input.port}`, `http://127.0.0.1:${input.port}`];
  if (bindIp) localOrigins.push(`http://${bindIp}:${input.port}`);
  updateEnv({ PORT: String(input.port), HOST: host, WEB_ORIGINS: localOrigins.join(',') });
  return readAdminPanelSettings();
}

export function saveBackgroundImage(buffer: Buffer, extension: 'png' | 'jpg' | 'webp', mime: string): PublicPanelSettings {
  fs.mkdirSync(brandingDirectory, { recursive: true });
  for (const existing of fs.readdirSync(brandingDirectory)) {
    if (/^panel-background\./i.test(existing)) fs.rmSync(path.join(brandingDirectory, existing), { force: true });
  }
  const filename = `panel-background.${extension}`;
  fs.writeFileSync(path.join(brandingDirectory, filename), buffer, { mode: 0o600 });
  setSetting('backgroundFile', filename);
  setSetting('backgroundMime', mime);
  // 每次成功寫入都更新版本字串，確保瀏覽器立即請求新背景而不是沿用快取。
  setSetting('backgroundVersion', `${Date.now()}-${process.hrtime.bigint()}`);
  return readPublicPanelSettings();
}

export function removeBackgroundImage(): PublicPanelSettings {
  const current = safeBackgroundPath();
  if (current) fs.rmSync(current, { force: true });
  setSetting('backgroundFile', '');
  setSetting('backgroundMime', '');
  setSetting('backgroundVersion', `${Date.now()}-${process.hrtime.bigint()}`);
  return readPublicPanelSettings();
}

export function readBackgroundImage(): { buffer: Buffer; mime: string } | null {
  const file = safeBackgroundPath();
  if (!file) return null;
  return { buffer: fs.readFileSync(file), mime: getSetting('backgroundMime') || 'application/octet-stream' };
}
