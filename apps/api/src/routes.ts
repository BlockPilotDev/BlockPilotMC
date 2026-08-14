/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, audit } from './db.js';
import { config, projectRoot } from './config.js';
import { processManager } from './process-manager.js';
import { CONSOLE_ENCODINGS } from './console-encoding.js';
import { backupResponse, backupStoragePath, createBackup, deleteBackup, getBackupRow, pruneScheduledWorldBackups, restoreBackup } from './backup-service.js';
import { createLiveSafeBackup } from './live-backup-service.js';
import { listFiles, readText, writeText } from './file-service.js';
import {
  detectJavaInstallations, detectMinecraftLaunch, getCompatibleCoreVersions, getPaperCatalog, getSoftwareCatalog, installMinecraftServer, installPaperServer, recommendedJavaVersion,
  type PaperCatalog, type ServerSoftware, type SoftwareCatalog,
} from './minecraft-service.js';
import { readServerProperties, validateManagedProperties, writeServerProperties } from './server-properties-service.js';
import { addonCapability, analyzeAddonProject, checkAddonUpdates, installAddon, installCrossplay, listAddonVersions, listInstalledAddons, removeAddon, removeUnmanagedAddon, searchAddons, setAddonEnabled, setUnmanagedAddonEnabled, updateAddon, type AddonCoreType } from './addon-service.js';
import { curseForgeStatus, getCurseForgeGame } from './curseforge-service.js';
import { clearCurseForgeApiKey, curseForgeKeyStatus, saveCurseForgeApiKey } from './curseforge-key-store.js';
import { installModpack, listModpackVersions, resolveCurseForgeModpackUrl, resolveCurseForgeServerPack, searchModpacks } from './modpack-service.js';
import { systemMonitor } from './system-monitor.js';
import { createArchiveImportFromUpload, createArchiveImportFromUrl, discardArchiveImport, installImportedArchive } from './archive-import-service.js';
import { panelAccessUrls } from './network-access.js';
import {
  readAdminPanelSettings, readBackgroundImage, readPublicPanelSettings, removeBackgroundImage,
  saveBackgroundImage, updateAppearanceSettings, updateBackupStorageSettings, updateNetworkSettings,
} from './panel-settings.js';
import { discordBridge, listDiscordIntegrations, revealDiscordSecret, updateDiscordIntegration } from './discord-bridge.js';
import type { RuntimeDiscoveredCommand } from './discord-command-catalog.js';


function panelVersion(): string {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as { version?: string };
    return manifest.version?.trim() || '1.0.5';
  } catch {
    return '1.0.5';
  }
}

function operatingSystemVersion(): string {
  if (process.platform === 'linux') {
    try {
      const release = fs.readFileSync('/etc/os-release', 'utf8');
      const values = Object.fromEntries(release.split(/\r?\n/).flatMap((line) => {
        const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (!match) return [];
        return [[match[1]!, match[2]!.replace(/^['\"]|['\"]$/g, '')]];
      }));
      const distro = values.PRETTY_NAME || values.NAME;
      if (distro) return `${distro} (${os.arch()})`;
    } catch { /* fall through to kernel information */ }
  }
  return `${os.type()} ${os.release()} (${os.arch()})`;
}

function sqliteMemoryUsage(): { bytes: number; estimated: boolean } {
  try {
    const value = Number(db.pragma('memory_used', { simple: true }));
    if (Number.isFinite(value) && value > 0) return { bytes: value, estimated: false };
  } catch { /* Some SQLite builds omit PRAGMA memory_used. */ }

  try {
    const pageSize = Number(db.pragma('page_size', { simple: true })) || 4096;
    const pageCount = Number(db.pragma('page_count', { simple: true })) || 0;
    const cacheSize = Number(db.pragma('cache_size', { simple: true })) || -2000;
    const configuredCacheBytes = cacheSize < 0
      ? Math.abs(cacheSize) * 1024
      : Math.abs(cacheSize) * pageSize;
    const populatedBytes = Math.max(0, pageCount) * pageSize;
    return { bytes: Math.min(populatedBytes || configuredCacheBytes, configuredCacheBytes), estimated: true };
  } catch {
    return { bytes: 0, estimated: true };
  }
}

const instanceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  directory: z.string().trim().min(1),
  command: z.string().trim().max(4000).default(''),
  memoryMb: z.coerce.number().int().min(256).max(131072).optional(),
  minecraftVersion: z.string().trim().max(40).nullable().optional(),
  autoStart: z.boolean().default(false),
  coreType: z.enum(['auto', 'vanilla', 'paper', 'purpur', 'fabric', 'folia', 'forge', 'neoforge', 'velocity', 'modded', 'custom']).optional().default('auto'),
  inputEncoding: z.enum(CONSOLE_ENCODINGS).default('utf8'),
  outputEncoding: z.enum(CONSOLE_ENCODINGS).default('utf8'),
});


const directoryStatusSchema = z.object({
  directory: z.string().trim().min(1).max(2000),
  mode: z.enum(['install', 'existing']),
});

const launchDetectSchema = z.object({
  directory: z.string().trim().min(1),
  coreType: z.enum(['auto', 'vanilla', 'paper', 'purpur', 'fabric', 'folia', 'forge', 'neoforge', 'velocity', 'modded', 'custom']).optional().default('auto'),
  minMemoryMb: z.coerce.number().int().min(256).max(131072).default(1024),
  maxMemoryMb: z.coerce.number().int().min(512).max(131072).default(4096),
}).refine((value) => value.minMemoryMb <= value.maxMemoryMb, {
  message: '最小記憶體不能大於最大記憶體', path: ['minMemoryMb'],
});


const addonProviderSchema = z.enum(['modrinth', 'curseforge']);
const addonSourceQuerySchema = z.object({ source: addonProviderSchema.optional() });

const addonSearchSchema = z.object({
  provider: addonProviderSchema.default('modrinth'),
  q: z.string().trim().max(120).default(''),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(40).default(12),
  type: z.enum(['all', 'plugin', 'mod']).default('all'),
  index: z.enum(['relevance', 'downloads', 'follows', 'newest', 'updated']).default('downloads'),
});

const addonInstallSchema = z.object({
  provider: addonProviderSchema.default('modrinth'),
  projectId: z.string().trim().min(1).max(80),
  versionId: z.string().trim().min(1).max(80).nullable().optional(),
});

const addonToggleSchema = z.object({ enabled: z.boolean() });
const unmanagedAddonSchema = z.object({
  relativePath: z.string().trim().min(1, '請指定 JAR 檔案').max(1000, 'JAR 路徑過長'),
});
const unmanagedAddonToggleSchema = unmanagedAddonSchema.extend({ enabled: z.boolean() });
const accountPasswordSchema = z.string({ required_error: '請輸入密碼', invalid_type_error: '密碼格式不正確' })
  .min(8, '密碼至少需要 8 個字元')
  .max(128, '密碼最多只能有 128 個字元');

const discordIntegrationSchema = z.object({
  enabled: z.boolean().default(false),
  webhookUrl: z.string().trim().max(500).optional(),
  clearWebhook: z.boolean().default(false),
  displayName: z.string().trim().min(1).max(80).default('BlockPilotMC'),
  notifyServerStatus: z.boolean().default(true),
  notifyPlayerJoinLeave: z.boolean().default(true),
  notifyPlayerChat: z.boolean().default(true),
  notifyWarnings: z.boolean().default(false),
  botEnabled: z.boolean().default(false),
  botToken: z.string().trim().max(250).optional(),
  clearBotToken: z.boolean().default(false),
  botGuildId: z.string().trim().max(32).default(''),
  botChannelId: z.string().trim().max(32).default(''),
  relayDiscordToMinecraft: z.boolean().default(false),
  allowRemoteCommands: z.boolean().default(false),
  commandPrefix: z.string().trim().min(1).max(12).default('!bp'),
  playerRoleIds: z.string().trim().max(1000).default(''),
  adminRoleIds: z.string().trim().max(1000).default(''),
  allowedUserIds: z.string().trim().max(1000).default(''),
  enabledCommands: z.array(z.string().trim().min(1).max(80).regex(/^(?:[a-z0-9_-]+|runtime:[a-z0-9_:.+-]+)$/i, 'Discord 指令鍵格式不正確')).max(500).default([]),
  playerCommands: z.array(z.string().trim().min(1).max(80).regex(/^(?:[a-z0-9_-]+|runtime:[a-z0-9_:.+-]+)$/i, 'Discord 玩家指令鍵格式不正確')).max(500).default([]),
  channelTopicEnabled: z.boolean().default(false),
  channelTopicIntervalSeconds: z.coerce.number().int().refine((value) => [15, 30, 60].includes(value), '頻道主題更新間隔只能是 15、30 或 60 秒').default(30),
});


function cleanMinecraftHelpLine(value: string): string {
  return value
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/§[0-9A-FK-OR]/gi, '')
    .replace(/^\[[^\]]+\]\s*(?:\[[^\]]+\]\s*)*/, '')
    .trim();
}

function parseMinecraftHelpCommands(lines: string[]): RuntimeDiscoveredCommand[] {
  const found = new Map<string, RuntimeDiscoveredCommand>();
  for (const raw of lines) {
    if (raw.includes('[COMMAND]')) continue;
    const line = cleanMinecraftHelpLine(raw);
    const match = line.match(/(?:^|\s)\/([A-Za-z0-9_:.+-]{1,64})(?:\s+[^:：]{0,180})?(?:\s*[:：—-]\s*(.*))?$/);
    if (!match) continue;
    const command = match[1]!.toLowerCase();
    if (command === 'help' || command === '?') continue;
    const description = match[2]?.trim().slice(0, 240) || '由 Minecraft／插件／模組 help 清單偵測';
    if (!found.has(command)) found.set(command, { command, description, source: 'runtime-help' });
  }
  return [...found.values()].sort((a, b) => a.command.localeCompare(b.command));
}

function minecraftHelpPageCount(lines: string[]): number {
  const text = lines.map(cleanMinecraftHelpLine).join('\n');
  const english = text.match(/(?:help\s+)?page\s+\d+\s+(?:of|\/)\s*(\d+)/i);
  const localized = text.match(/第\s*\d+\s*[\/／]\s*(\d+)\s*頁/);
  const value = Number(english?.[1] ?? localized?.[1] ?? 1);
  return Number.isInteger(value) ? Math.max(1, Math.min(30, value)) : 1;
}

async function discoverMinecraftRuntimeCommands(instanceId: number): Promise<{ commands: RuntimeDiscoveredCommand[]; pages: number; running: boolean }> {
  if (!processManager.isRunning(instanceId)) return { commands: [], pages: 0, running: false };
  const allLines: string[] = [];
  const collect = async (command: string) => processManager.commandAndCollect(
    instanceId,
    command,
    (line) => !line.includes('[COMMAND]') && /\/[A-Za-z0-9_:.+-]+|help\s+page|第\s*\d+\s*[\/／]\s*\d+\s*頁/i.test(cleanMinecraftHelpLine(line)),
    5500,
    900,
    250,
  );

  // Help output frequently contains placeholders such as <target> and <amount>.
  // Temporarily suppress Discord console relay so these analysis lines cannot be
  // mistaken for player chat and flood the configured Discord channel.
  discordBridge.beginConsoleRelaySuppression(instanceId);
  try {
    const first = await collect('help');
    allLines.push(...first);
    const pages = minecraftHelpPageCount(first);
    for (let page = 2; page <= pages; page += 1) {
      const lines = await collect(`help ${page}`);
      allLines.push(...lines);
    }
    return { commands: parseMinecraftHelpCommands(allLines), pages, running: true };
  } finally {
    // Keep a short grace period for servers that flush the final help lines late.
    discordBridge.endConsoleRelaySuppression(instanceId, 1500);
  }
}

/**
 * 登入失敗限制保存在記憶體中，不寫入密碼或其他敏感資料。
 * 同一來源與帳號在十分鐘內連續失敗五次後暫停三十秒，降低區域網路暴力嘗試風險。
 */
type LoginAttemptState = { failures: number; windowStartedAt: number; blockedUntil: number };
const loginAttempts = new Map<string, LoginAttemptState>();
const LOGIN_WINDOW_MS = 10 * 60_000;
const LOGIN_BLOCK_MS = 30_000;
const LOGIN_MAX_FAILURES = 5;

function loginAttemptKey(request: FastifyRequest, username: string): string {
  return `${request.ip}|${username.toLocaleLowerCase('en-US')}`;
}

function loginRetryAfterSeconds(key: string, now = Date.now()): number {
  const state = loginAttempts.get(key);
  if (!state) return 0;
  if (now - state.windowStartedAt > LOGIN_WINDOW_MS) {
    loginAttempts.delete(key);
    return 0;
  }
  return state.blockedUntil > now ? Math.max(1, Math.ceil((state.blockedUntil - now) / 1000)) : 0;
}

function recordLoginFailure(key: string, now = Date.now()): number {
  const current = loginAttempts.get(key);
  const state = !current || now - current.windowStartedAt > LOGIN_WINDOW_MS
    ? { failures: 0, windowStartedAt: now, blockedUntil: 0 }
    : current;
  state.failures += 1;
  if (state.failures >= LOGIN_MAX_FAILURES) state.blockedUntil = now + LOGIN_BLOCK_MS;
  loginAttempts.set(key, state);

  // 避免長時間運行時保留過多已失效來源；正常家用環境幾乎不會碰到此上限。
  if (loginAttempts.size > 500) {
    for (const [attemptKey, attempt] of loginAttempts) {
      if (now - attempt.windowStartedAt > LOGIN_WINDOW_MS) loginAttempts.delete(attemptKey);
    }
  }
  return loginRetryAfterSeconds(key, now);
}

const crossplayInstallSchema = z.object({
  installFloodgate: z.boolean().default(true),
  bedrockPort: z.coerce.number().int().min(1).max(65535).default(19132),
});

const installSchema = z.object({
  software: z.enum(['paper', 'purpur', 'vanilla', 'fabric', 'folia', 'forge', 'neoforge', 'velocity']).default('paper'),
  name: z.string().trim().min(1).max(80),
  directory: z.string().trim().min(1),
  version: z.string().trim().min(1).max(30),
  minMemoryMb: z.coerce.number().int().min(512).max(131072),
  maxMemoryMb: z.coerce.number().int().min(1024).max(131072),
  serverPort: z.coerce.number().int().min(1).max(65535),
  maxPlayers: z.coerce.number().int().min(1).max(10000),
  motd: z.string().max(120),
  onlineMode: z.boolean(),
  gameMode: z.enum(['survival', 'creative', 'adventure', 'spectator']),
  difficulty: z.enum(['peaceful', 'easy', 'normal', 'hard']),
  pvp: z.boolean(),
  viewDistance: z.coerce.number().int().min(2).max(32),
  autoStart: z.boolean().default(false),
  acceptEula: z.boolean().default(false),
}).superRefine((value, context) => {
  if (value.minMemoryMb > value.maxMemoryMb) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: '最小記憶體不能大於最大記憶體', path: ['minMemoryMb'] });
  }
  if (value.software !== 'velocity' && !value.acceptEula) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: '必須同意 Minecraft EULA 才能安裝', path: ['acceptEula'] });
  }
});

const modpackProviderApiSchema = z.enum(['modrinth', 'curseforge']);

const modpackSearchSchema = z.object({
  provider: modpackProviderApiSchema.default('modrinth'),
  q: z.string().trim().max(120).default(''),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(24).default(8),
  index: z.enum(['relevance', 'downloads', 'follows', 'newest', 'updated']).default('downloads'),
});

const modpackInstallSchema = z.object({
  provider: modpackProviderApiSchema.default('modrinth'),
  projectId: z.string().trim().min(1).max(80),
  versionId: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(80),
  directory: z.string().trim().min(1),
  minMemoryMb: z.coerce.number().int().min(1024).max(131072),
  maxMemoryMb: z.coerce.number().int().min(2048).max(131072),
  serverPort: z.coerce.number().int().min(1).max(65535),
  maxPlayers: z.coerce.number().int().min(1).max(10000),
  motd: z.string().max(120),
  onlineMode: z.boolean(),
  gameMode: z.enum(['survival', 'creative', 'adventure', 'spectator']),
  difficulty: z.enum(['peaceful', 'easy', 'normal', 'hard']),
  pvp: z.boolean(),
  viewDistance: z.coerce.number().int().min(2).max(32),
  autoStart: z.boolean().default(false),
  acceptEula: z.boolean(),
  includeOptionalFiles: z.boolean().default(false),
}).superRefine((value, context) => {
  if (value.minMemoryMb > value.maxMemoryMb) context.addIssue({ code: z.ZodIssueCode.custom, message: '最小記憶體不能大於最大記憶體', path: ['minMemoryMb'] });
  if (!value.acceptEula) context.addIssue({ code: z.ZodIssueCode.custom, message: '必須同意 Minecraft EULA 才能安裝模組包', path: ['acceptEula'] });
});

const archiveUrlSchema = z.object({
  url: z.string().trim().url().max(4000),
});

const archiveInstallSchema = z.object({
  token: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  directory: z.string().trim().min(1),
  minMemoryMb: z.coerce.number().int().min(1024).max(131072),
  maxMemoryMb: z.coerce.number().int().min(2048).max(131072),
  serverPort: z.coerce.number().int().min(1).max(65535),
  maxPlayers: z.coerce.number().int().min(1).max(10000),
  motd: z.string().max(120),
  onlineMode: z.boolean(),
  gameMode: z.enum(['survival', 'creative', 'adventure', 'spectator']),
  difficulty: z.enum(['peaceful', 'easy', 'normal', 'hard']),
  pvp: z.boolean(),
  viewDistance: z.coerce.number().int().min(2).max(32),
  autoStart: z.boolean().default(false),
  acceptEula: z.boolean(),
  includeOptionalFiles: z.boolean().default(false),
  fallbackCoreType: z.enum(['auto', 'vanilla', 'fabric', 'forge', 'neoforge']).default('auto'),
  fallbackMinecraftVersion: z.string().trim().max(40).default(''),
  fallbackLoaderVersion: z.string().trim().max(80).default(''),
}).superRefine((value, context) => {
  if (value.minMemoryMb > value.maxMemoryMb) context.addIssue({ code: z.ZodIssueCode.custom, message: '最小記憶體不能大於最大記憶體', path: ['minMemoryMb'] });
  if (!value.acceptEula) context.addIssue({ code: z.ZodIssueCode.custom, message: '必須同意 Minecraft EULA 才能安裝模組包', path: ['acceptEula'] });
});


const auditQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  action: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(10).max(100).default(25),
});


const instanceSelect = `SELECT id, name, directory, command, auto_start as autoStart,
  core_type as coreType, minecraft_version as minecraftVersion, memory_mb as memoryMb,
  input_encoding as inputEncoding, output_encoding as outputEncoding,
  server_port as serverPort, auto_backup_enabled as autoBackupEnabled,
  auto_backup_interval_minutes as autoBackupIntervalMinutes, auto_backup_retention as autoBackupRetention,
  auto_backup_last_at_ms as autoBackupLastAtMs, created_at as createdAt, updated_at as updatedAt
  FROM instances`;

type AuthSessionRow = {
  id: string;
  userId: number;
  username: string;
  role: 'admin' | 'operator';
  enabled: number;
  createdAtMs: number;
  expiresAtMs: number;
  lastActiveAtMs: number;
  idleTimeoutMinutes: number;
  revokedAtMs: number | null;
};

const authSessionSelect = `SELECT s.id, s.user_id as userId, u.username, u.role, u.enabled,
  s.created_at_ms as createdAtMs, s.expires_at_ms as expiresAtMs,
  s.last_active_at_ms as lastActiveAtMs, s.idle_timeout_minutes as idleTimeoutMinutes,
  s.revoked_at_ms as revokedAtMs
  FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?`;

function getAuthSession(id: string) {
  return db.prepare(authSessionSelect).get(id) as AuthSessionRow | undefined;
}

function sessionDeadline(row: AuthSessionRow) {
  return Math.min(row.expiresAtMs, row.lastActiveAtMs + row.idleTimeoutMinutes * 60_000);
}

function sessionResponse(row: AuthSessionRow) {
  return {
    id: row.id,
    createdAt: row.createdAtMs,
    expiresAt: row.expiresAtMs,
    lastActiveAt: row.lastActiveAtMs,
    idleTimeoutMinutes: row.idleTimeoutMinutes,
    deadlineAt: sessionDeadline(row),
  };
}

function validateAuthSession(id: string | undefined) {
  if (!id) return { ok: false as const, code: 'SESSION_INVALID', message: '登入工作階段無效，請重新登入' };
  const row = getAuthSession(id);
  if (!row || row.revokedAtMs != null || !row.enabled) {
    return { ok: false as const, code: 'SESSION_REVOKED', message: '登入工作階段已失效，請重新登入' };
  }
  const now = Date.now();
  if (now >= row.expiresAtMs) {
    db.prepare('UPDATE auth_sessions SET revoked_at_ms=? WHERE id=? AND revoked_at_ms IS NULL').run(now, row.id);
    return { ok: false as const, code: 'SESSION_EXPIRED', message: '登入時間已到，請重新登入' };
  }
  if (now >= row.lastActiveAtMs + row.idleTimeoutMinutes * 60_000) {
    db.prepare('UPDATE auth_sessions SET revoked_at_ms=? WHERE id=? AND revoked_at_ms IS NULL').run(now, row.id);
    return { ok: false as const, code: 'SESSION_IDLE_TIMEOUT', message: '因閒置過久已自動登出' };
  }
  return { ok: true as const, row };
}

async function auth(request: FastifyRequest, reply: FastifyReply) {
  try { await request.jwtVerify(); }
  catch { return reply.code(401).send({ message: '登入憑證無效，請重新登入', code: 'TOKEN_INVALID' }); }
  const checked = validateAuthSession(request.user.jti);
  if (!checked.ok) return reply.code(401).send({ message: checked.message, code: checked.code });
  request.user.sub = String(checked.row.userId);
  request.user.username = checked.row.username;
  request.user.role = checked.row.role;
}
async function adminOnly(request: FastifyRequest, reply: FastifyReply) {
  await auth(request, reply);
  if (reply.sent) return;
  if (request.user.role !== 'admin') return reply.code(403).send({ message: '只有管理員可以執行此操作' });
}
function instance(id: number) { return db.prepare(`${instanceSelect} WHERE id = ?`).get(id) as any; }
function userId(request: FastifyRequest) { return Number(request.user.sub); }

let catalogCache: { value: PaperCatalog; expires: number } | null = null;
const softwareCatalogCache = new Map<ServerSoftware, { value: SoftwareCatalog; expires: number }>();
const defaultServerRoot = path.join(projectRoot, 'Server');

function directoryKey(value: string) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLocaleLowerCase('en-US') : resolved;
}

function managedDirectory(value: string) {
  const key = directoryKey(value);
  return (db.prepare('SELECT id, name, directory FROM instances').all() as any[])
    .find((entry) => directoryKey(entry.directory) === key) ?? null;
}

function protectedDirectory(value: string) {
  const resolved = path.resolve(value);
  const restrictedTrees = [
    config.dataDir,
    path.join(projectRoot, 'apps'),
    path.join(projectRoot, 'docs'),
    path.join(projectRoot, 'scripts'),
    path.join(projectRoot, 'examples'),
    path.join(projectRoot, 'node_modules'),
  ].map((entry) => path.resolve(entry));
  if (resolved === path.parse(resolved).root || resolved === path.resolve(projectRoot)) return true;
  return restrictedTrees.some((entry) => resolved === entry || resolved.startsWith(`${entry}${path.sep}`));
}

try { fs.mkdirSync(defaultServerRoot, { recursive: true }); } catch { /* diagnostics will report an unusable path */ }

export async function routes(app: FastifyInstance) {
  /** 公開外觀只包含登入頁與品牌顯示資料，不回傳任何管理員或網路私密設定。 */
  app.get('/api/public/settings', async () => readPublicPanelSettings());

  /** 背景圖片由 API 輸出，避免把執行資料放進可公開提交的前端目錄。 */
  app.get('/api/public/appearance/background', async (_request, reply) => {
    const image = readBackgroundImage();
    if (!image) return reply.code(404).send({ message: '尚未設定介面背景圖' });
    return reply.type(image.mime).header('Cache-Control', 'public, max-age=3600').send(image.buffer);
  });

  app.get('/api/settings', { preHandler: adminOnly }, async () => ({ ...readAdminPanelSettings(), ...curseForgeKeyStatus() }));

  app.put('/api/settings/curseforge', { preHandler: adminOnly }, async (request, reply) => {
    const body = z.object({
      apiKey: z.string().max(512).optional(),
      clear: z.boolean().optional().default(false),
      acknowledgeTerms: z.boolean().optional().default(false),
    }).parse(request.body ?? {});
    try {
      if (!body.clear && !body.acknowledgeTerms) {
        return reply.code(400).send({ message: '儲存 CurseForge API Key 前，必須確認已閱讀並同意 CurseForge 3rd Party API Terms。' });
      }
      const status = body.clear ? clearCurseForgeApiKey() : saveCurseForgeApiKey(body.apiKey ?? '');
      audit(userId(request), body.clear ? 'panel.settings.curseforge.clear' : 'panel.settings.curseforge.update', 'panel', 'curseforge', {
        configured: status.curseForgeConfigured,
        termsAcknowledged: body.clear ? undefined : true,
        termsReviewed: body.clear ? undefined : '2026-08-13',
      });
      return { ...readAdminPanelSettings(), ...status };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'CurseForge API Key 儲存失敗' });
    }
  });

  app.post('/api/settings/curseforge/test', { preHandler: adminOnly }, async (_request, reply) => {
    try {
      const game = await getCurseForgeGame(432);
      return { ok: true, message: `CurseForge Core API 連線成功：${game?.name ?? 'Minecraft'}` };
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || 'CurseForge Core API 連線測試失敗' });
    }
  });

  app.put('/api/settings/appearance', { preHandler: adminOnly }, async (request) => {
    const body = z.object({
      loginTitle: z.string().trim().min(1).max(80),
      loginSubtitle: z.string().trim().min(1).max(240),
      backgroundOpacity: z.coerce.number().int().min(0).max(80),
    }).parse(request.body);
    const settings = updateAppearanceSettings(body);
    audit(userId(request), 'panel.settings.appearance', 'panel', 'appearance', {
      backgroundOpacity: body.backgroundOpacity,
    });
    return settings;
  });

  app.post('/api/settings/appearance/background', { preHandler: adminOnly }, async (request, reply) => {
    const file = await request.file({ limits: { files: 1, fileSize: 10 * 1024 * 1024 } });
    if (!file) return reply.code(400).send({ message: '請選擇背景圖片' });
    const supported = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
    } as const;
    const extension = supported[file.mimetype as keyof typeof supported];
    if (!extension) return reply.code(415).send({ message: '背景圖片只支援 PNG、JPG 或 WebP' });
    const buffer = await file.toBuffer();
    if (!buffer.length) return reply.code(400).send({ message: '背景圖片內容為空' });
    // 除了瀏覽器提供的 MIME，再檢查檔頭，避免任意檔案偽裝成圖片後被公開輸出。
    const validSignature = extension === 'png'
      ? buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : extension === 'jpg'
        ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
        : buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!validSignature) return reply.code(415).send({ message: '背景圖片格式與檔案內容不一致' });
    const settings = saveBackgroundImage(buffer, extension, file.mimetype);
    audit(userId(request), 'panel.settings.background.upload', 'panel', 'appearance', {
      filename: file.filename, mime: file.mimetype, bytes: buffer.length,
    });
    return settings;
  });

  app.delete('/api/settings/appearance/background', { preHandler: adminOnly }, async (request) => {
    const settings = removeBackgroundImage();
    audit(userId(request), 'panel.settings.background.remove', 'panel', 'appearance');
    return settings;
  });

  app.put('/api/settings/backup-storage', { preHandler: adminOnly }, async (request, reply) => {
    const body = z.object({
      directory: z.string().trim().max(1024).default(''),
    }).parse(request.body ?? {});
    try {
      const settings = updateBackupStorageSettings(body);
      audit(userId(request), 'panel.settings.backup-storage', 'panel', 'backup-storage', {
        directory: settings.backupStorageDirectory,
        isDefault: settings.backupStorageIsDefault,
      });
      return { ...settings, ...curseForgeKeyStatus() };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '備份儲存路徑設定失敗' });
    }
  });

  app.put('/api/settings/network', { preHandler: adminOnly }, async (request) => {
    const body = z.object({
      port: z.coerce.number().int().min(1).max(65535),
      bindIp: z.string().trim().max(64).default(''),
    }).parse(request.body);
    const settings = updateNetworkSettings(body);
    audit(userId(request), 'panel.settings.network', 'panel', 'network', { port: body.port, bindIp: body.bindIp || '0.0.0.0' });
    return { ...settings, ...curseForgeKeyStatus() };
  });

  /** Normal Discord settings reads never return raw secrets. */
  app.get('/api/discord', { preHandler: adminOnly }, async () => ({
    version: '1.0.5',
    direction: 'bidirectional',
    integrations: listDiscordIntegrations(),
  }));

  app.post('/api/discord/:id/reveal-secret', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: '伺服器 ID 格式不正確' });
    const body = z.object({ field: z.enum(['webhookUrl', 'botToken']) }).parse(request.body);
    try {
      const value = revealDiscordSecret(id, body.field);
      reply.header('Cache-Control', 'no-store, private, max-age=0');
      reply.header('Pragma', 'no-cache');
      audit(userId(request), 'discord.secret.reveal', 'instance', String(id), { field: body.field });
      return { field: body.field, value };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'Discord 機密資料顯示失敗' });
    }
  });

  app.put('/api/discord/:id', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: '伺服器 ID 格式不正確' });
    const body = discordIntegrationSchema.parse(request.body);
    try {
      updateDiscordIntegration(id, body);
      await discordBridge.reloadBotConnections();
      await discordBridge.refreshChannelTopic(id, true);
      const settings = listDiscordIntegrations().find((entry) => entry.instanceId === id);
      if (!settings) return reply.code(404).send({ message: '找不到伺服器實體' });
      audit(userId(request), 'discord.update', 'instance', String(id), {
        enabled: body.enabled,
        webhookUpdated: Boolean(body.webhookUrl?.trim()),
        webhookCleared: body.clearWebhook,
        botEnabled: body.botEnabled,
        botTokenUpdated: Boolean(body.botToken?.trim()),
        botTokenCleared: body.clearBotToken,
        botGuildId: body.botGuildId || null,
        botChannelId: body.botChannelId || null,
        relayDiscordToMinecraft: body.relayDiscordToMinecraft,
        allowRemoteCommands: body.allowRemoteCommands,
        commandPrefix: body.commandPrefix,
        enabledCommands: body.enabledCommands,
        channelTopicEnabled: body.channelTopicEnabled,
        channelTopicIntervalSeconds: body.channelTopicIntervalSeconds,
      });
      return settings;
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'Discord 設定儲存失敗' });
    }
  });

  app.post('/api/discord/:id/test-webhook', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: '伺服器 ID 格式不正確' });
    try {
      await discordBridge.test(id);
      audit(userId(request), 'discord.test-webhook', 'instance', String(id));
      return { ok: true };
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || 'Discord Webhook 測試訊息傳送失敗' });
    }
  });

  app.post('/api/discord/:id/test-bot', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: '伺服器 ID 格式不正確' });
    try {
      await discordBridge.testBot(id);
      audit(userId(request), 'discord.test-bot', 'instance', String(id));
      return { ok: true };
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || 'Discord Bot 測試訊息傳送失敗' });
    }
  });

  app.post('/api/discord/:id/analyze-commands', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: '伺服器 ID 格式不正確' });
    const instance = db.prepare('SELECT id FROM instances WHERE id=?').get(id);
    if (!instance) return reply.code(404).send({ message: '找不到伺服器實體' });
    try {
      const discovery = await discoverMinecraftRuntimeCommands(id);
      if (discovery.running) {
        db.prepare(`INSERT INTO discord_integrations (instance_id, detected_commands_json, command_analysis_at, updated_at)
          VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT(instance_id) DO UPDATE SET
            detected_commands_json=excluded.detected_commands_json,
            command_analysis_at=CURRENT_TIMESTAMP,
            updated_at=CURRENT_TIMESTAMP`).run(id, JSON.stringify(discovery.commands));
      }
      const settings = listDiscordIntegrations().find((entry) => entry.instanceId === id);
      if (!settings) return reply.code(404).send({ message: '找不到伺服器實體' });
      audit(userId(request), 'discord.commands.analyze', 'instance', String(id), {
        running: discovery.running,
        helpPages: discovery.pages,
        runtimeDetected: discovery.commands.length,
        software: settings.commandAnalysis.software,
        available: settings.commandAnalysis.commands.filter((entry) => entry.available).map((entry) => entry.key),
      });
      return settings;
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'Minecraft 指令分析失敗' });
    }
  });

  app.post('/api/discord/:id/tps', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: '伺服器 ID 格式不正確' });
    try {
      const result = await discordBridge.queryTps(id);
      audit(userId(request), 'discord.tps', 'instance', String(id), {
        supported: result.supported,
        software: result.software,
        command: result.command,
        currentTps: result.currentTps,
        mspt: result.mspt,
      });
      return result;
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'TPS 查詢失敗' });
    }
  });

  app.post('/api/discord/reconnect', { preHandler: adminOnly }, async (request) => {
    await discordBridge.reloadBotConnections();
    audit(userId(request), 'discord.reconnect', 'discord', 'gateway');
    return { ok: true };
  });

  app.get('/api/health', async () => ({
    ok: true,
    version: panelVersion(),
    uptimeSeconds: Math.floor(process.uptime()),
    time: new Date().toISOString(),
  }));

  app.post('/api/auth/login', async (request, reply) => {
    const body = z.object({ username: z.string(), password: z.string() }).parse(request.body);
    const username = body.username.trim();
    const attemptKey = loginAttemptKey(request, username);
    const retryAfterSeconds = loginRetryAfterSeconds(attemptKey);
    if (retryAfterSeconds > 0) {
      return reply.header('Retry-After', String(retryAfterSeconds)).code(429).send({
        code: 'AUTH_RATE_LIMITED',
        message: '登入嘗試過多，請稍後再試',
        retryAfterSeconds,
      });
    }
    const user = db.prepare(`SELECT id, username, password_hash, role, enabled,
      session_duration_minutes as sessionDurationMinutes, idle_timeout_minutes as idleTimeoutMinutes
      FROM users WHERE username = ? COLLATE NOCASE`).get(username) as any;
    if (!user || user.enabled === 0 || !bcrypt.compareSync(body.password, user.password_hash)) {
      const blockedForSeconds = recordLoginFailure(attemptKey);
      audit(null, 'auth.login.failed', 'user', username || undefined, { ip: request.ip, blockedForSeconds });
      if (blockedForSeconds > 0) {
        return reply.header('Retry-After', String(blockedForSeconds)).code(429).send({
          code: 'AUTH_RATE_LIMITED',
          message: '登入嘗試過多，請稍後再試',
          retryAfterSeconds: blockedForSeconds,
        });
      }
      return reply.code(401).send({ message: '帳號或密碼錯誤' });
    }
    loginAttempts.delete(attemptKey);
    const now = Date.now();
    const sessionDurationMinutes = Math.max(5, Math.min(10080, Number(user.sessionDurationMinutes) || 720));
    const idleTimeoutMinutes = Math.max(1, Math.min(sessionDurationMinutes, Number(user.idleTimeoutMinutes) || 30));
    const sessionId = crypto.randomUUID();
    const expiresAt = now + sessionDurationMinutes * 60_000;
    db.prepare(`INSERT INTO auth_sessions
      (id, user_id, created_at_ms, expires_at_ms, last_active_at_ms, idle_timeout_minutes)
      VALUES (?, ?, ?, ?, ?, ?)`).run(sessionId, user.id, now, expiresAt, now, idleTimeoutMinutes);
    const token = app.jwt.sign({ sub: String(user.id), username: user.username, role: user.role, jti: sessionId }, { expiresIn: sessionDurationMinutes * 60 });
    const session = getAuthSession(sessionId)!;
    audit(user.id, 'auth.login', 'user', String(user.id), { sessionDurationMinutes, idleTimeoutMinutes });
    return { token, user: { id: user.id, username: user.username, role: user.role }, session: sessionResponse(session) };
  });

  app.post('/api/auth/logout', { preHandler: auth }, async (request, reply) => {
    const now = Date.now();
    db.prepare('UPDATE auth_sessions SET revoked_at_ms=? WHERE id=? AND revoked_at_ms IS NULL').run(now, request.user.jti);
    audit(userId(request), 'auth.logout', 'user', String(userId(request)));
    return reply.code(204).send();
  });

  app.post('/api/auth/activity', { preHandler: auth }, async (request) => {
    const now = Date.now();
    db.prepare('UPDATE auth_sessions SET last_active_at_ms=? WHERE id=? AND revoked_at_ms IS NULL').run(now, request.user.jti);
    return { session: sessionResponse(getAuthSession(request.user.jti)!) };
  });

  app.get('/api/me', { preHandler: auth }, async (request) => ({
    user: { id: Number(request.user.sub), username: request.user.username, role: request.user.role },
    session: sessionResponse(getAuthSession(request.user.jti)!),
  }));

  app.get('/api/users', { preHandler: adminOnly }, async () => db.prepare(`SELECT u.id, u.username, u.role,
    u.enabled, u.session_duration_minutes as sessionDurationMinutes,
    u.idle_timeout_minutes as idleTimeoutMinutes,
    u.created_at as createdAt, COALESCE(u.updated_at, u.created_at) as updatedAt,
    (SELECT COUNT(*) FROM auth_sessions s WHERE s.user_id=u.id AND s.revoked_at_ms IS NULL
      AND s.expires_at_ms > CAST(strftime('%s','now') AS INTEGER) * 1000
      AND s.last_active_at_ms + s.idle_timeout_minutes * 60000 > CAST(strftime('%s','now') AS INTEGER) * 1000) as activeSessions
    FROM users u ORDER BY CASE u.role WHEN 'admin' THEN 0 ELSE 1 END, u.username COLLATE NOCASE`).all());

  app.post('/api/users', { preHandler: adminOnly }, async (request, reply) => {
    const body = z.object({
      username: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9._-]+$/, '帳號只能使用英文、數字、句點、底線與連字號'),
      password: accountPasswordSchema,
      role: z.enum(['admin', 'operator']).default('operator'),
      sessionDurationMinutes: z.coerce.number().int().min(5).max(10080).default(720),
      idleTimeoutMinutes: z.coerce.number().int().min(1).max(1440).default(30),
    }).superRefine((value, context) => {
      if (value.idleTimeoutMinutes > value.sessionDurationMinutes) context.addIssue({ code: z.ZodIssueCode.custom, message: '閒置逾時不能大於登入有效時間', path: ['idleTimeoutMinutes'] });
    }).parse(request.body);
    try {
      const result = db.prepare(`INSERT INTO users
        (username, password_hash, role, enabled, session_duration_minutes, idle_timeout_minutes, updated_at)
        VALUES (?, ?, ?, 1, ?, ?, CURRENT_TIMESTAMP)`).run(
          body.username, bcrypt.hashSync(body.password, 12), body.role,
          body.sessionDurationMinutes, body.idleTimeoutMinutes,
        );
      audit(userId(request), 'user.create', 'user', String(result.lastInsertRowid), {
        username: body.username, role: body.role,
        sessionDurationMinutes: body.sessionDurationMinutes, idleTimeoutMinutes: body.idleTimeoutMinutes,
      });
      return reply.code(201).send({
        id: Number(result.lastInsertRowid), username: body.username, role: body.role, enabled: 1,
        sessionDurationMinutes: body.sessionDurationMinutes, idleTimeoutMinutes: body.idleTimeoutMinutes, activeSessions: 0,
      });
    } catch (error: any) {
      if (String(error.message).includes('UNIQUE')) return reply.code(409).send({ message: '此帳號名稱已存在' });
      throw error;
    }
  });

  app.patch('/api/users/:id', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const current = db.prepare(`SELECT id, username, role, enabled, password_hash,
      session_duration_minutes as sessionDurationMinutes, idle_timeout_minutes as idleTimeoutMinutes
      FROM users WHERE id=?`).get(id) as any;
    if (!current) return reply.code(404).send({ message: '找不到帳號' });
    const body = z.object({
      username: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9._-]+$/).optional(),
      password: accountPasswordSchema.optional(),
      role: z.enum(['admin', 'operator']).optional(),
      enabled: z.boolean().optional(),
      sessionDurationMinutes: z.coerce.number().int().min(5).max(10080).optional(),
      idleTimeoutMinutes: z.coerce.number().int().min(1).max(1440).optional(),
    }).parse(request.body);
    const nextRole = body.role ?? current.role;
    const nextEnabled = body.enabled === undefined ? Boolean(current.enabled) : body.enabled;
    const nextSessionDurationMinutes = body.sessionDurationMinutes ?? current.sessionDurationMinutes;
    const nextIdleTimeoutMinutes = body.idleTimeoutMinutes ?? current.idleTimeoutMinutes;
    if (nextIdleTimeoutMinutes > nextSessionDurationMinutes) {
      return reply.code(400).send({ message: '閒置逾時不能大於登入有效時間' });
    }
    if (id === userId(request) && (!nextEnabled || nextRole !== 'admin')) {
      return reply.code(400).send({ message: '不能停用自己或移除自己的管理員權限' });
    }
    if (current.role === 'admin' && (nextRole !== 'admin' || !nextEnabled)) {
      const admins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND enabled=1").get() as any;
      if (admins.count <= 1) return reply.code(400).send({ message: '系統至少需要一個啟用中的管理員帳號' });
    }
    try {
      db.prepare(`UPDATE users SET username=?, role=?, enabled=?, password_hash=?,
        session_duration_minutes=?, idle_timeout_minutes=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(
        body.username ?? current.username,
        nextRole,
        nextEnabled ? 1 : 0,
        body.password ? bcrypt.hashSync(body.password, 12) : current.password_hash,
        nextSessionDurationMinutes,
        nextIdleTimeoutMinutes,
        id,
      );
      if (body.password || body.enabled === false) {
        db.prepare('UPDATE auth_sessions SET revoked_at_ms=? WHERE user_id=? AND revoked_at_ms IS NULL').run(Date.now(), id);
      }
      audit(userId(request), 'user.update', 'user', String(id), {
        username: body.username, role: body.role, enabled: body.enabled, passwordReset: Boolean(body.password),
        sessionDurationMinutes: body.sessionDurationMinutes, idleTimeoutMinutes: body.idleTimeoutMinutes,
      });
      return { ok: true, appliesOnNextLogin: body.sessionDurationMinutes !== undefined || body.idleTimeoutMinutes !== undefined };
    } catch (error: any) {
      if (String(error.message).includes('UNIQUE')) return reply.code(409).send({ message: '此帳號名稱已存在' });
      throw error;
    }
  });

  app.post('/api/users/:id/revoke-sessions', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const current = db.prepare('SELECT id, username FROM users WHERE id=?').get(id) as any;
    if (!current) return reply.code(404).send({ message: '找不到帳號' });
    const now = Date.now();
    const result = db.prepare('UPDATE auth_sessions SET revoked_at_ms=? WHERE user_id=? AND revoked_at_ms IS NULL').run(now, id);
    audit(userId(request), 'user.sessions.revoke', 'user', String(id), { username: current.username, revoked: result.changes });
    return { ok: true, revoked: result.changes };
  });

  app.delete('/api/users/:id', { preHandler: adminOnly }, async (request, reply) => {
    const id = Number((request.params as any).id);
    if (id === userId(request)) return reply.code(400).send({ message: '不能刪除目前登入的帳號' });
    const current = db.prepare('SELECT id, username, role, enabled FROM users WHERE id=?').get(id) as any;
    if (!current) return reply.code(404).send({ message: '找不到帳號' });
    if (current.role === 'admin' && current.enabled) {
      const admins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND enabled=1").get() as any;
      if (admins.count <= 1) return reply.code(400).send({ message: '系統至少需要一個啟用中的管理員帳號' });
    }
    db.prepare('DELETE FROM users WHERE id=?').run(id);
    audit(userId(request), 'user.delete', 'user', String(id), { username: current.username });
    return reply.code(204).send();
  });

  app.get('/api/system/time', { preHandler: auth }, async () => {
    const now = new Date();
    return {
      nowMs: now.getTime(),
      currentTime: now.toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      utcOffsetMinutes: -now.getTimezoneOffset(),
    };
  });

  app.get('/api/system/diagnostics', { preHandler: auth }, async () => {
    fs.mkdirSync(defaultServerRoot, { recursive: true });
    return {
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      cpuModel: os.cpus()[0]?.model ?? 'Unknown',
      cpuCount: os.cpus().length,
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
      java: detectJavaInstallations(),
      defaultBaseDirectory: defaultServerRoot,
    };
  });

  app.post('/api/system/directory-status', { preHandler: auth }, async (request, reply) => {
    const body = directoryStatusSchema.parse(request.body);
    const directory = path.resolve(body.directory);
    const managed = managedDirectory(directory);
    const isProtected = protectedDirectory(directory);
    const directoryPathKey = directoryKey(directory);
    const defaultRootKey = directoryKey(defaultServerRoot);
    const insideDefaultRoot = directoryPathKey === defaultRootKey || directoryPathKey.startsWith(`${defaultRootKey}${path.sep}`);
    let exists = false;
    let isDirectory = false;
    let entryCount = 0;
    try {
      exists = fs.existsSync(directory);
      if (exists) {
        isDirectory = fs.statSync(directory).isDirectory();
        if (isDirectory) entryCount = fs.readdirSync(directory).filter((entry) => !['desktop.ini', '.DS_Store'].includes(entry)).length;
      }
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '無法讀取資料夾狀態' });
    }

    let kind: 'success' | 'warning' | 'error' | 'info' = 'info';
    let canUse = true;
    let message = '';
    if (isProtected) {
      kind = 'error'; canUse = false; message = '不能使用面板程式、資料庫或磁碟根目錄作為伺服器資料夾';
    } else if (managed) {
      kind = 'error'; canUse = false; message = `此資料夾已由「${managed.name}」加入面板`;
    } else if (body.mode === 'install') {
      if (!exists) {
        kind = 'success'; message = '建立伺服器時會自動新增此資料夾';
      } else if (!isDirectory) {
        kind = 'error'; canUse = false; message = '指定路徑不是資料夾';
      } else if (entryCount === 0) {
        kind = 'success'; message = '資料夾為空，可以安全安裝核心';
      } else {
        kind = 'error'; canUse = false; message = `資料夾已有 ${entryCount} 個項目；一鍵安裝只能使用空白資料夾`;
      }
    } else if (!exists) {
      kind = 'error'; canUse = false; message = '找不到此資料夾；匯入既有伺服器不會自動建立空資料夾';
    } else if (!isDirectory) {
      kind = 'error'; canUse = false; message = '指定路徑不是資料夾';
    } else if (directoryPathKey === defaultRootKey) {
      kind = 'warning'; canUse = false; message = '這是 Server 預設根目錄，請再選擇其中實際的伺服器子資料夾';
    } else if (entryCount === 0) {
      kind = 'warning'; canUse = false; message = '此資料夾目前是空的，請選擇已有核心檔案的伺服器資料夾';
    } else {
      kind = 'success'; message = `已找到資料夾，共 ${entryCount} 個項目，可進一步偵測啟動方式`;
    }

    return {
      directory, defaultBaseDirectory: defaultServerRoot, exists, isDirectory, entryCount,
      empty: isDirectory && entryCount === 0, alreadyManaged: Boolean(managed),
      managedInstanceId: managed?.id ?? null, protected: isProtected, insideDefaultRoot,
      canUse, kind, message,
    };
  });

  app.post('/api/minecraft/detect-launch', { preHandler: auth }, async (request, reply) => {
    const body = launchDetectSchema.parse(request.body);
    try {
      return detectMinecraftLaunch(body);
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '無法自動生成啟動指令' });
    }
  });

  app.get('/api/minecraft/paper/versions', { preHandler: auth }, async (_request, reply) => {
    try {
      if (!catalogCache || catalogCache.expires < Date.now()) {
        catalogCache = { value: await getPaperCatalog(), expires: Date.now() + 15 * 60 * 1000 };
      }
      return catalogCache.value;
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || '無法取得 Paper 版本清單' });
    }
  });



  app.get('/api/minecraft/software/:software/versions', { preHandler: auth }, async (request, reply) => {
    const parsed = z.enum(['paper', 'purpur', 'vanilla', 'fabric', 'folia', 'forge', 'neoforge', 'velocity']).safeParse((request.params as any).software);
    if (!parsed.success) return reply.code(400).send({ message: '不支援的伺服器核心' });
    const software = parsed.data as ServerSoftware;
    try {
      const cached = softwareCatalogCache.get(software);
      if (!cached || cached.expires < Date.now()) {
        softwareCatalogCache.set(software, { value: await getSoftwareCatalog(software), expires: Date.now() + 15 * 60 * 1000 });
      }
      return softwareCatalogCache.get(software)!.value;
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || `無法取得 ${software} 版本清單` });
    }
  });

  app.get('/api/modpacks/providers', { preHandler: auth }, async () => ({
    providers: [
      { provider: 'modrinth', configured: true, message: '可搜尋並安裝 Modrinth 的 .mrpack 模組包。' },
      curseForgeStatus(),
      { provider: 'archive', configured: true, message: '可上傳 .mrpack／Server Pack ZIP，或貼上直接下載網址。' },
    ],
  }));

  app.post('/api/modpacks/import/upload', { preHandler: auth }, async (request, reply) => {
    try {
      const file = await request.file();
      if (!file) return reply.code(400).send({ message: '請選擇要上傳的 .zip 或 .mrpack 檔案' });
      if (!/\.(zip|mrpack)$/i.test(file.filename)) return reply.code(400).send({ message: '只接受 .zip 或 .mrpack 模組包壓縮檔' });
      const result = await createArchiveImportFromUpload(file.file, file.filename);
      if (file.file.truncated) {
        discardArchiveImport(result.token);
        return reply.code(413).send({ message: '模組包壓縮檔超過 2 GB 上傳上限' });
      }
      return result;
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '模組包上傳或分析失敗' });
    }
  });

  app.post('/api/modpacks/curseforge/resolve-url', { preHandler: auth }, async (request, reply) => {
    const body = archiveUrlSchema.parse(request.body);
    try { return await resolveCurseForgeModpackUrl(body.url); }
    catch (error: any) { return reply.code(400).send({ message: error.message || '無法透過 CurseForge 官方 API 分析此模組包網址' }); }
  });

  app.post('/api/modpacks/import/url', { preHandler: auth }, async (request, reply) => {
    const body = archiveUrlSchema.parse(request.body);
    try { return await createArchiveImportFromUrl(body.url); }
    catch (error: any) { return reply.code(400).send({ message: error.message || '無法從網址取得模組包' }); }
  });

  app.post('/api/modpacks/import/install', { preHandler: auth }, async (request, reply) => {
    const body = archiveInstallSchema.parse(request.body);
    const resolvedDirectory = path.resolve(body.directory);
    if (protectedDirectory(resolvedDirectory)) return reply.code(400).send({ message: '不能把模組包安裝到面板程式、資料庫或磁碟根目錄' });
    const duplicate = managedDirectory(resolvedDirectory);
    if (duplicate) return reply.code(409).send({ message: '此資料夾已經加入面板' });
    try {
      const installed = await installImportedArchive({ ...body, directory: resolvedDirectory });
      const result = db.prepare(`INSERT INTO instances
        (name, directory, command, auto_start, core_type, minecraft_version, memory_mb, server_port)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(body.name, installed.directory, installed.command, body.autoStart ? 1 : 0,
          installed.coreType, installed.minecraftVersion, body.maxMemoryMb, body.serverPort);
      const id = Number(result.lastInsertRowid);
      audit(userId(request), 'modpack.archive.install', 'instance', String(id), {
        provider: installed.provider, sourceToken: body.token, packName: installed.packName,
        minecraftVersion: installed.minecraftVersion, coreType: installed.coreType,
        installedFiles: installed.installedFiles, skippedFiles: installed.skippedFiles,
      });
      return reply.code(201).send({ ...instance(id), installation: installed });
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '壓縮檔模組伺服器包安裝失敗' });
    }
  });

  app.get('/api/modpacks/search', { preHandler: auth }, async (request, reply) => {
    const query = modpackSearchSchema.parse(request.query);
    try {
      const status = query.provider === 'curseforge' ? curseForgeStatus() : { configured: true };
      return { provider: query.provider, configured: status.configured, ...(await searchModpacks({ provider: query.provider, query: query.q, offset: query.offset, limit: query.limit, index: query.index })) };
    } catch (error: any) { return reply.code(502).send({ message: error.message || '無法搜尋模組包' }); }
  });

  app.get('/api/modpacks/:projectId/versions', { preHandler: auth }, async (request, reply) => {
    const projectId = z.string().trim().min(1).max(80).parse((request.params as any).projectId);
    const provider = modpackProviderApiSchema.default('modrinth').parse((request.query as any)?.provider);
    try {
      const { versions } = await listModpackVersions(projectId, provider);
      return { provider, projectId, versions };
    } catch (error: any) { return reply.code(502).send({ message: error.message || '無法取得模組包版本' }); }
  });

  app.post('/api/modpacks/install', { preHandler: auth }, async (request, reply) => {
    const body = modpackInstallSchema.parse(request.body);
    const resolvedDirectory = path.resolve(body.directory);
    if (protectedDirectory(resolvedDirectory)) return reply.code(400).send({ message: '不能把模組包安裝到面板程式、資料庫或磁碟根目錄' });
    const duplicate = managedDirectory(resolvedDirectory);
    if (duplicate) return reply.code(409).send({ message: '此資料夾已經加入面板' });
    try {
      let installed: Awaited<ReturnType<typeof installModpack>> | Awaited<ReturnType<typeof installImportedArchive>>;
      let curseForgeSource: Awaited<ReturnType<typeof resolveCurseForgeServerPack>> | null = null;
      if (body.provider === 'curseforge') {
        curseForgeSource = await resolveCurseForgeServerPack(body.projectId, body.versionId);
        const imported = await createArchiveImportFromUrl(curseForgeSource.downloadUrl);
        if (!imported.installable) {
          discardArchiveImport(imported.token);
          throw new Error(imported.warnings[0] || '此 CurseForge Server Pack 無法直接安裝');
        }
        installed = await installImportedArchive({
          ...body,
          token: imported.token,
          directory: resolvedDirectory,
          includeOptionalFiles: false,
          // CurseForge Server Packs commonly include startserver.bat/start-server.bat.
          // The author's script may install the loader/core during the first launch, so do not
          // replace it or pre-install another Forge/Fabric/NeoForge runtime.
          allowFallbackCore: false,
        });
      } else {
        installed = await installModpack({ ...body, directory: resolvedDirectory });
      }
      const result = db.prepare(`INSERT INTO instances
        (name, directory, command, auto_start, core_type, minecraft_version, memory_mb, server_port)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(body.name, installed.directory, installed.command, body.autoStart ? 1 : 0,
          installed.coreType, installed.minecraftVersion, body.maxMemoryMb, body.serverPort);
      const id = Number(result.lastInsertRowid);
      audit(userId(request), 'modpack.install', 'instance', String(id), {
        provider: body.provider, projectId: body.projectId, versionId: body.versionId, versionNumber: body.provider === 'curseforge' ? curseForgeSource?.selectedFile.displayName ?? curseForgeSource?.selectedFile.fileName : installed.versionNumber,
        packName: body.provider === 'curseforge' ? curseForgeSource?.project.name ?? installed.packName : installed.packName, minecraftVersion: installed.minecraftVersion, coreType: installed.coreType,
        installedFiles: installed.installedFiles, skippedFiles: installed.skippedFiles, overrideFiles: installed.overrideFiles,
        curseForgeStartScriptMode: body.provider === 'curseforge',
      });
      return reply.code(201).send({ ...instance(id), installation: body.provider === 'curseforge' ? { ...installed, provider: 'curseforge', projectId: body.projectId, versionId: body.versionId, versionNumber: curseForgeSource?.selectedFile.displayName ?? curseForgeSource?.selectedFile.fileName ?? body.versionId, packName: curseForgeSource?.project.name ?? installed.packName } : installed });
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '模組伺服器包安裝失敗' });
    }
  });

  app.post('/api/minecraft/install', { preHandler: auth }, async (request, reply) => {
    const body = installSchema.parse(request.body);
    const resolvedDirectory = path.resolve(body.directory);
    if (protectedDirectory(resolvedDirectory)) return reply.code(400).send({ message: '不能把伺服器安裝到面板程式、資料庫或磁碟根目錄' });
    const duplicate = managedDirectory(resolvedDirectory);
    if (duplicate) return reply.code(409).send({ message: '此資料夾已經加入面板' });
    try {
      const installed = await installMinecraftServer({ ...body, directory: resolvedDirectory });
      const result = db.prepare(`INSERT INTO instances
        (name, directory, command, auto_start, core_type, minecraft_version, memory_mb, server_port)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(body.name, installed.directory, installed.command, body.autoStart ? 1 : 0,
          body.software, installed.minecraftVersion, body.maxMemoryMb, body.serverPort);
      const id = Number(result.lastInsertRowid);
      audit(userId(request), 'minecraft.install', 'instance', String(id), {
        provider: body.software, version: body.version, minecraftVersion: installed.minecraftVersion, build: installed.build,
        java: installed.java.version, directory: installed.directory, installerLog: installed.installerLog,
      });
      return reply.code(201).send({ ...instance(id), installation: installed });
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || `${body.software} 安裝失敗` });
    }
  });
  app.post('/api/minecraft/install/paper', { preHandler: auth }, async (request, reply) => {
    const body = installSchema.parse(request.body);
    const resolvedDirectory = path.resolve(body.directory);
    const duplicate = managedDirectory(resolvedDirectory);
    if (duplicate) return reply.code(409).send({ message: '此資料夾已經加入面板' });
    try {
      const { software: _software, ...paperOptions } = body;
      const installed = await installPaperServer({ ...paperOptions, directory: resolvedDirectory });
      const result = db.prepare(`INSERT INTO instances
        (name, directory, command, auto_start, core_type, minecraft_version, memory_mb, server_port)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(body.name, installed.directory, installed.command, body.autoStart ? 1 : 0,
          'paper', body.version, body.maxMemoryMb, body.serverPort);
      const id = Number(result.lastInsertRowid);
      audit(userId(request), 'minecraft.install', 'instance', String(id), {
        provider: 'paper', version: body.version, build: installed.build,
        java: installed.java.version, directory: installed.directory,
      });
      return reply.code(201).send({ ...instance(id), installation: installed });
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'Paper 安裝失敗' });
    }
  });

  app.get('/api/dashboard', { preHandler: auth }, async (request) => {
    const rows = db.prepare(`${instanceSelect} ORDER BY id DESC`).all() as any[];
    const instances = await Promise.all(rows.map(async (row) => {
      const status = await processManager.status(row.id);
      return { ...row, status, metrics: processManager.history(row.id, 80) };
    }));
    const backups = db.prepare('SELECT COUNT(*) as count, COALESCE(SUM(size_bytes), 0) as bytes FROM backups WHERE status = ?').get('completed') as any;
    const sqlite = sqliteMemoryUsage();
    const access = panelAccessUrls(config.port, config.host);
    const requestedOrigin = request.headers.host ? `${request.protocol}://${request.headers.host}` : null;
    const requestedLanUrl = requestedOrigin && access.lanUrls.includes(requestedOrigin) ? requestedOrigin : null;
    return {
      instances,
      backupCount: backups.count,
      backupBytes: backups.bytes,
      host: { ...systemMonitor.current(), history: systemMonitor.history(80) },
      panel: {
        nodeVersion: process.version,
        panelVersion: panelVersion(),
        loginUser: request.user.username,
        currentTime: new Date().toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        utcOffsetMinutes: -new Date().getTimezoneOffset(),
        osVersion: operatingSystemVersion(),
        panelMemoryBytes: process.memoryUsage().rss,
        sqliteMemoryBytes: sqlite.bytes,
        sqliteMemoryEstimated: sqlite.estimated,
        bindAddress: `${config.host}:${config.port}`,
        accessUrls: access.allUrls,
        lanAccessUrl: requestedLanUrl ?? access.lanUrls[0] ?? null,
      },
    };
  });

  app.get('/api/instances', { preHandler: auth }, async () => {
    const rows = db.prepare(`${instanceSelect} ORDER BY id DESC`).all() as any[];
    return Promise.all(rows.map(async (row) => {
      const status = await processManager.status(row.id);
      return { ...row, status, metrics: processManager.history(row.id, 80) };
    }));
  });

  app.post('/api/instances', { preHandler: auth }, async (request, reply) => {
    const body = instanceSchema.parse(request.body);
    const directory = path.resolve(body.directory);
    if (protectedDirectory(directory)) return reply.code(400).send({ message: '不能匯入面板程式、資料庫或磁碟根目錄' });
    const duplicate = managedDirectory(directory);
    if (duplicate) return reply.code(409).send({ message: `此資料夾已由「${duplicate.name}」加入面板` });
    let entries: string[];
    try {
      if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
        return reply.code(400).send({ message: '匯入既有伺服器時，資料夾必須已存在' });
      }
      if (directoryKey(directory) === directoryKey(defaultServerRoot)) {
        return reply.code(400).send({ message: '請選擇 Server 根目錄內實際的伺服器子資料夾' });
      }
      entries = fs.readdirSync(directory).filter((entry) => !['desktop.ini', '.DS_Store'].includes(entry));
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '無法讀取既有伺服器資料夾' });
    }
    if (!entries.length) return reply.code(400).send({ message: '此資料夾是空的，請選擇已有核心檔案的伺服器資料夾' });
    try {
      let detected: ReturnType<typeof detectMinecraftLaunch> | null = null;
      if (!body.command || body.coreType === 'auto') {
        try {
          detected = detectMinecraftLaunch({ directory, coreType: body.coreType, maxMemoryMb: body.memoryMb ?? 4096 });
        } catch (error) {
          if (!body.command) throw error;
        }
      }
      const command = body.command || detected!.command;
      const coreType = body.coreType === 'auto' ? detected?.coreType ?? 'custom' : body.coreType;
      const minecraftVersion = body.minecraftVersion ?? detected?.minecraftVersion ?? null;
      const memoryMb = body.memoryMb ?? detected?.maxMemoryMb ?? null;
      const result = db.prepare(`INSERT INTO instances
        (name, directory, command, auto_start, core_type, minecraft_version, memory_mb, input_encoding, output_encoding)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(body.name, directory, command, body.autoStart ? 1 : 0, coreType, minecraftVersion, memoryMb, body.inputEncoding, body.outputEncoding);
      audit(userId(request), 'instance.create', 'instance', String(result.lastInsertRowid), { ...body, command, coreType, minecraftVersion, memoryMb });
      return reply.code(201).send(instance(Number(result.lastInsertRowid)));
    } catch (error: any) {
      return reply.code(409).send({ message: error.message });
    }
  });

  app.get('/api/instances/:id', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const status = await processManager.status(id);
    return { ...row, status, metrics: processManager.history(id, 1200), logs: processManager.logs(id).slice(-300) };
  });

  app.put('/api/instances/:id', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const body = instanceSchema.parse(request.body);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    if (processManager.isRunning(id)) return reply.code(409).send({ message: '請先停止伺服器再修改' });
    const directory = path.resolve(body.directory);
    fs.mkdirSync(directory, { recursive: true });
    let detected: ReturnType<typeof detectMinecraftLaunch> | null = null;
    if (!body.command || body.coreType === 'auto') {
      try {
        detected = detectMinecraftLaunch({ directory, coreType: body.coreType, maxMemoryMb: body.memoryMb ?? row.memoryMb ?? 4096 });
      } catch (error) {
        if (!body.command) throw error;
      }
    }
    const command = body.command || detected!.command;
    const coreType = body.coreType === 'auto' ? detected?.coreType ?? row.coreType : body.coreType;
    const minecraftVersion = body.minecraftVersion ?? detected?.minecraftVersion ?? row.minecraftVersion ?? null;
    const memoryMb = body.memoryMb ?? detected?.maxMemoryMb ?? row.memoryMb ?? null;
    db.prepare('UPDATE instances SET name=?, directory=?, command=?, auto_start=?, core_type=?, minecraft_version=?, memory_mb=?, input_encoding=?, output_encoding=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(body.name, directory, command, body.autoStart ? 1 : 0, coreType, minecraftVersion, memoryMb, body.inputEncoding, body.outputEncoding, id);
    audit(userId(request), 'instance.update', 'instance', String(id), { ...body, command, coreType, minecraftVersion, memoryMb });
    return instance(id);
  });

  app.delete('/api/instances/:id', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    if (processManager.isRunning(id)) return reply.code(409).send({ message: '請先停止伺服器再刪除' });

    const deleteFiles = String((request.query as any).deleteFiles ?? 'false').toLowerCase() === 'true';
    const resolvedDirectory = path.resolve(row.directory);
    const driveRoot = path.parse(resolvedDirectory).root;
    const realDirectory = fs.existsSync(resolvedDirectory) ? fs.realpathSync(resolvedDirectory) : resolvedDirectory;
    const protectedPaths = [projectRoot, config.dataDir, os.homedir(), os.tmpdir(), process.env.SystemRoot,
      process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter((value): value is string => Boolean(value));
    const protectedDescendants = [config.dataDir, path.join(projectRoot, 'apps'), path.join(projectRoot, 'docs'),
      path.join(projectRoot, 'scripts'), path.join(projectRoot, 'examples'), path.join(projectRoot, 'node_modules')]
      .map((value) => path.resolve(value));
    const targetContains = (target: string, protectedPath: string) => {
      const normalizedTarget = path.resolve(target);
      const normalizedProtected = path.resolve(protectedPath);
      return normalizedTarget === normalizedProtected || normalizedProtected.startsWith(`${normalizedTarget}${path.sep}`);
    };

    if (deleteFiles) {
      const isLink = fs.existsSync(resolvedDirectory) && fs.lstatSync(resolvedDirectory).isSymbolicLink();
      const insideProtectedCode = protectedDescendants.some((protectedPath) =>
        resolvedDirectory === protectedPath || resolvedDirectory.startsWith(`${protectedPath}${path.sep}`)
        || realDirectory === protectedPath || realDirectory.startsWith(`${protectedPath}${path.sep}`));
      const unsafe = resolvedDirectory === driveRoot || realDirectory === path.parse(realDirectory).root || insideProtectedCode
        || protectedPaths.some((protectedPath) => targetContains(resolvedDirectory, protectedPath) || targetContains(realDirectory, protectedPath));
      if (unsafe || isLink) return reply.code(400).send({ message: '基於安全考量，不能刪除磁碟根目錄、系統目錄、面板目錄、資料庫目錄或符號連結' });
      try { fs.rmSync(resolvedDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); }
      catch (error: any) { return reply.code(500).send({ message: `伺服器檔案刪除失敗：${error.message}` }); }
    }

    fs.rmSync(path.join(config.dataDir, 'backups', String(id)), { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    db.prepare('DELETE FROM instances WHERE id = ?').run(id);
    audit(userId(request), 'instance.delete', 'instance', String(id), { name: row.name, directory: resolvedDirectory, deleteFiles });
    return reply.code(204).send();
  });

  for (const action of ['start', 'stop', 'restart'] as const) {
    app.post(`/api/instances/:id/${action}`, { preHandler: auth }, async (request, reply) => {
      const id = Number((request.params as any).id);
      const row = instance(id);
      if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
      try {
        if (action === 'start') processManager.start(id, row.directory, row.command, { inputEncoding: row.inputEncoding, outputEncoding: row.outputEncoding });
        if (action === 'stop') await processManager.stop(id);
        if (action === 'restart') await processManager.restart(id, row.directory, row.command, { inputEncoding: row.inputEncoding, outputEncoding: row.outputEncoding });
        audit(userId(request), `instance.${action}`, 'instance', String(id));
        return { ok: true, status: await processManager.status(id) };
      } catch (error: any) { return reply.code(409).send({ message: error.message }); }
    });
  }

  app.post('/api/instances/:id/force-stop', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    try {
      await processManager.forceStop(id);
      audit(userId(request), 'instance.force-stop', 'instance', String(id));
      return { ok: true, status: await processManager.status(id) };
    } catch (error: any) { return reply.code(409).send({ message: error.message }); }
  });

  app.post('/api/instances/:id/command', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const body = z.object({ command: z.string().min(1).max(1000) }).parse(request.body);
    try {
      processManager.command(id, body.command);
      audit(userId(request), 'instance.command', 'instance', String(id), { command: body.command });
      return { ok: true };
    } catch (error: any) { return reply.code(409).send({ message: error.message }); }
  });


  app.get('/api/curseforge/status', { preHandler: auth }, async () => curseForgeStatus());


  app.get('/api/instances/:id/addons/capability', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    return addonCapability((row.coreType || 'custom') as AddonCoreType, row.minecraftVersion ?? null);
  });

  app.get('/api/instances/:id/addons', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    try {
      return listInstalledAddons({ directory: row.directory, coreType: (row.coreType || 'custom') as AddonCoreType, minecraftVersion: row.minecraftVersion ?? null });
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '無法讀取插件／模組清單' });
    }
  });

  app.put('/api/instances/:id/addons/manual/state', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    const body = unmanagedAddonToggleSchema.parse(request.body);
    try {
      const entry = setUnmanagedAddonEnabled({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        relativePath: body.relativePath,
        enabled: body.enabled,
      });
      audit(userId(request), body.enabled ? 'addon.manual-enable' : 'addon.manual-disable', 'instance', String(id), { relativePath: body.relativePath });
      return { entry, restartRequired: processManager.isRunning(id) };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '手動 JAR 狀態切換失敗' });
    }
  });

  app.post('/api/instances/:id/addons/manual/remove', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    const body = unmanagedAddonSchema.parse(request.body);
    try {
      const result = removeUnmanagedAddon({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        relativePath: body.relativePath,
      });
      audit(userId(request), 'addon.manual-remove', 'instance', String(id), { relativePath: body.relativePath, filename: result.removed.filename });
      return { ...result, restartRequired: processManager.isRunning(id) };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '手動 JAR 刪除失敗' });
    }
  });

  app.get('/api/instances/:id/addons/search', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    const query = addonSearchSchema.parse(request.query);
    try {
      return await searchAddons({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        minecraftVersion: row.minecraftVersion ?? null,
        query: query.q,
        offset: query.offset,
        limit: query.limit,
        projectType: query.type,
        index: query.index,
        provider: query.provider,
      });
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || '無法搜尋插件／模組來源' });
    }
  });

  app.get('/api/instances/:id/addons/project/:projectId/analysis', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const projectId = String((request.params as any).projectId);
    const source = addonSourceQuerySchema.parse(request.query).source;
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    try {
      return await analyzeAddonProject({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        minecraftVersion: row.minecraftVersion ?? null,
        projectId,
        provider: source,
      });
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || '模組分析失敗' });
    }
  });

  app.get('/api/instances/:id/addons/project/:projectId/versions', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const projectId = String((request.params as any).projectId);
    const source = addonSourceQuerySchema.parse(request.query).source;
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    try {
      return await listAddonVersions({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        minecraftVersion: row.minecraftVersion ?? null,
        projectId,
        provider: source,
      });
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || '無法取得插件／模組版本' });
    }
  });

  app.post('/api/instances/:id/addons/install', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    const body = addonInstallSchema.parse(request.body);
    try {
      const result = await installAddon({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        minecraftVersion: row.minecraftVersion ?? null,
        projectId: body.projectId,
        versionId: body.versionId,
        provider: body.provider,
      });
      audit(userId(request), 'addon.install', 'instance', String(id), { provider: body.provider, projectId: body.projectId, installed: result.installed.map((entry) => entry.title), warnings: result.warnings });
      return reply.code(201).send({ ...result, restartRequired: processManager.isRunning(id) });
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '插件／模組安裝失敗' });
    }
  });

  app.post('/api/instances/:id/addons/check-updates', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    try {
      return await checkAddonUpdates({ directory: row.directory, coreType: (row.coreType || 'custom') as AddonCoreType, minecraftVersion: row.minecraftVersion ?? null });
    } catch (error: any) {
      return reply.code(502).send({ message: error.message || '更新檢查失敗' });
    }
  });

  app.post('/api/instances/:id/addons/:projectId/update', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const projectId = String((request.params as any).projectId);
    const source = addonSourceQuerySchema.parse(request.query).source;
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    try {
      const result = await updateAddon({ directory: row.directory, coreType: (row.coreType || 'custom') as AddonCoreType, minecraftVersion: row.minecraftVersion ?? null, projectId, source });
      audit(userId(request), 'addon.update', 'instance', String(id), { projectId, installed: result.installed.map((entry) => entry.versionNumber) });
      return { ...result, restartRequired: processManager.isRunning(id) };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '更新失敗' });
    }
  });

  app.put('/api/instances/:id/addons/:projectId/enabled', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const projectId = String((request.params as any).projectId);
    const source = addonSourceQuerySchema.parse(request.query).source;
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    const body = addonToggleSchema.parse(request.body);
    try {
      const result = setAddonEnabled({ directory: row.directory, projectId, source, enabled: body.enabled });
      audit(userId(request), body.enabled ? 'addon.enable' : 'addon.disable', 'instance', String(id), { projectId });
      return { entry: result, restartRequired: processManager.isRunning(id) };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '狀態切換失敗' });
    }
  });

  app.delete('/api/instances/:id/addons/:projectId', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const projectId = String((request.params as any).projectId);
    const source = addonSourceQuerySchema.parse(request.query).source;
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    try {
      const result = removeAddon({ directory: row.directory, projectId, source });
      audit(userId(request), 'addon.remove', 'instance', String(id), { projectId, filename: result.removed.filename });
      return { ...result, restartRequired: processManager.isRunning(id) };
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || '移除失敗' });
    }
  });

  app.post('/api/instances/:id/crossplay/install', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器' });
    const body = crossplayInstallSchema.parse(request.body);
    try {
      const result = await installCrossplay({
        directory: row.directory,
        coreType: (row.coreType || 'custom') as AddonCoreType,
        minecraftVersion: row.minecraftVersion ?? null,
        installFloodgate: body.installFloodgate,
        bedrockPort: body.bedrockPort,
      });
      audit(userId(request), 'crossplay.install', 'instance', String(id), { bedrockPort: body.bedrockPort, floodgate: body.installFloodgate, platform: result.status.platform });
      return reply.code(201).send(result);
    } catch (error: any) {
      return reply.code(400).send({ message: error.message || 'Geyser／Floodgate 安裝失敗' });
    }
  });

  app.get('/api/instances/:id/server-properties', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const result = readServerProperties(row.directory, row.coreType, row.minecraftVersion);
    if (row.coreType === 'custom' && result.profile.id !== 'custom') {
      db.prepare('UPDATE instances SET core_type=?, minecraft_version=COALESCE(minecraft_version, ?), updated_at=CURRENT_TIMESTAMP WHERE id=?')
        .run(result.profile.id, result.profile.minecraftVersion, id);
    }
    return {
      exists: result.exists,
      definitions: result.definitions,
      profile: result.profile,
      values: result.values,
      unmanaged: result.unmanaged,
      presentKeys: result.presentKeys,
      restartRequired: processManager.isRunning(id),
    };
  });

  app.put('/api/instances/:id/server-properties', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const body = z.object({ values: z.record(z.union([z.string(), z.number(), z.boolean()])) }).parse(request.body);
    let values: Record<string, string>;
    try {
      const propertyState = readServerProperties(row.directory, row.coreType, row.minecraftVersion);
      values = validateManagedProperties(body.values, propertyState.definitions);
      const currentValues = propertyState.values;
      const mergedValues = { ...currentValues, ...values };
      if (mergedValues['enable-rcon'] === 'true' && !mergedValues['rcon.password']?.trim()) {
        return reply.code(400).send({ message: '啟用 RCON 時必須設定 RCON 密碼' });
      }
    } catch (error: any) { return reply.code(400).send({ message: error.message }); }
    const propertyState = readServerProperties(row.directory, row.coreType, row.minecraftVersion);
    writeServerProperties(row.directory, values, propertyState.definitions);
    const result = readServerProperties(row.directory, row.coreType, row.minecraftVersion);
    const serverPort = Number(values['server-port']);
    if (Number.isInteger(serverPort)) {
      db.prepare('UPDATE instances SET server_port=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(serverPort, id);
    }
    audit(userId(request), 'minecraft.properties.update', 'instance', String(id), { keys: Object.keys(values) });
    return { ok: true, exists: result.exists, restartRequired: processManager.isRunning(id), values: result.values };
  });

  app.get('/api/instances/:id/files', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id); const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    try { return listFiles(row.directory, String((request.query as any).path ?? '.')); }
    catch (error: any) { return reply.code(400).send({ message: error.message }); }
  });

  app.get('/api/instances/:id/file', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id); const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    try { return { content: await readText(row.directory, String((request.query as any).path)) }; }
    catch (error: any) { return reply.code(400).send({ message: error.message }); }
  });

  app.put('/api/instances/:id/file', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id); const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const body = z.object({ path: z.string().min(1), content: z.string().max(2 * 1024 * 1024) }).parse(request.body);
    try {
      await writeText(row.directory, body.path, body.content);
      audit(userId(request), 'file.write', 'instance', String(id), { path: body.path });
      return { ok: true };
    } catch (error: any) { return reply.code(400).send({ message: error.message }); }
  });

  app.get('/api/instances/:id/backup-policy', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const enabled = Boolean(row.autoBackupEnabled);
    const intervalMinutes = Number(row.autoBackupIntervalMinutes || 60);
    const lastAtMs = row.autoBackupLastAtMs ? Number(row.autoBackupLastAtMs) : null;
    return {
      enabled,
      intervalMinutes,
      retention: Number(row.autoBackupRetention || 24),
      onlyWhenRunning: true,
      mode: 'worlds',
      lastAtMs,
      nextAtMs: enabled ? (lastAtMs ?? Date.now()) + intervalMinutes * 60_000 : null,
    };
  });

  app.put('/api/instances/:id/backup-policy', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const body = z.object({
      enabled: z.boolean(),
      intervalMinutes: z.coerce.number().int().min(15).max(10080),
      retention: z.coerce.number().int().min(1).max(100),
    }).parse(request.body);
    const enablingNow = body.enabled && !Boolean(row.autoBackupEnabled);
    const scheduleChanged = Number(row.autoBackupIntervalMinutes) !== body.intervalMinutes;
    const lastAtMs = enablingNow || scheduleChanged ? Date.now() : (row.autoBackupLastAtMs ?? Date.now());
    db.prepare(`UPDATE instances SET auto_backup_enabled=?, auto_backup_interval_minutes=?,
      auto_backup_retention=?, auto_backup_last_at_ms=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(body.enabled ? 1 : 0, body.intervalMinutes, body.retention, lastAtMs, id);
    pruneScheduledWorldBackups(id, body.retention);
    audit(userId(request), 'backup.policy.update', 'instance', String(id), body);
    return { ok: true, enabled: body.enabled, intervalMinutes: body.intervalMinutes, retention: body.retention, lastAtMs };
  });

  app.post('/api/instances/:id/backups', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id); const row = instance(id);
    if (!row) return reply.code(404).send({ message: '找不到伺服器實體' });
    const body = z.object({ mode: z.enum(['complete', 'worlds']).optional().default('complete') }).parse(request.body ?? {});
    try {
      const backup = processManager.isRunning(id)
        ? await createLiveSafeBackup(row, {
            kind: body.mode === 'worlds' ? 'manual-world' : 'manual',
            mode: body.mode,
            note: body.mode === 'worlds' ? '手動世界存檔備份' : '完整伺服器資料夾備份',
          })
        : await createBackup(row, {
            kind: body.mode === 'worlds' ? 'manual-world' : 'manual',
            mode: body.mode,
            note: body.mode === 'worlds' ? '手動世界存檔備份' : '完整伺服器資料夾備份',
          });
      audit(userId(request), 'backup.create', 'instance', String(id), backup);
      return reply.code(201).send(backup);
    } catch (error: any) {
      return reply.code(500).send({ message: error.message });
    }
  });

  app.get('/api/backups', { preHandler: auth }, async () => {
    const rows = db.prepare(`SELECT b.id, b.instance_id as instanceId, i.name as instanceName,
      i.directory as instanceDirectory, b.filename, b.size_bytes as sizeBytes, b.status,
      b.kind, b.note, b.file_count as fileCount, b.source_bytes as sourceBytes,
      b.manifest_json as manifestJson, b.error_message as errorMessage, b.created_at as createdAt,
      b.storage_path as storedPath
      FROM backups b JOIN instances i ON i.id=b.instance_id ORDER BY b.id DESC LIMIT 200`).all() as any[];
    return rows.map((row) => {
      const response = backupResponse(row);
      return fs.existsSync(response.storagePath) ? response : { ...response, status: response.status === 'completed' ? 'missing' : response.status };
    });
  });

  app.get('/api/backups/:id/download', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = getBackupRow(id);
    if (!row) return reply.code(404).send({ message: '找不到備份紀錄' });
    const file = backupStoragePath(row.instanceId, row.filename, row.storedPath);
    if (!fs.existsSync(file)) return reply.code(404).send({ message: '備份紀錄存在，但壓縮檔已遺失' });
    audit(userId(request), 'backup.download', 'backup', String(id));
    reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`);
    reply.type(/\.zip$/i.test(row.filename) ? 'application/zip' : 'application/gzip');
    return reply.send(fs.createReadStream(file));
  });

  app.delete('/api/backups/:id', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = getBackupRow(id);
    if (!row) return reply.code(404).send({ message: '找不到備份紀錄' });
    deleteBackup(id);
    audit(userId(request), 'backup.delete', 'backup', String(id), { filename: row.filename });
    return reply.code(204).send();
  });

  app.post('/api/backups/:id/restore', { preHandler: auth }, async (request, reply) => {
    const id = Number((request.params as any).id);
    const row = getBackupRow(id);
    if (!row) return reply.code(404).send({ message: '找不到備份紀錄' });
    if (processManager.isRunning(row.instanceId)) return reply.code(409).send({ message: '請先停止伺服器再還原備份' });
    const current = instance(row.instanceId);
    try {
      let safetyBackup: Awaited<ReturnType<typeof createBackup>> | null = null;
      if (current && fs.existsSync(current.directory)) {
        safetyBackup = await createBackup(current, { kind: 'pre-restore', note: `還原備份 #${id} 前的安全快照` });
      }
      await restoreBackup(row);
      audit(userId(request), 'backup.restore', 'backup', String(id), { filename: row.filename, safetyBackupId: safetyBackup?.id ?? null });
      return { ok: true, restoredBackupId: id, safetyBackup };
    } catch (error: any) {
      return reply.code(500).send({ message: `還原失敗：${error.message}` });
    }
  });

  app.get('/api/audit', { preHandler: auth }, async (request) => {
    const query = auditQuerySchema.parse(request.query);
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.q) {
      const like = `%${query.q}%`;
      where.push(`(COALESCE(u.username, 'system') LIKE ? COLLATE NOCASE OR a.action LIKE ? COLLATE NOCASE
        OR COALESCE(a.target_type, '') LIKE ? COLLATE NOCASE OR COALESCE(a.target_id, '') LIKE ? COLLATE NOCASE
        OR COALESCE(a.detail, '') LIKE ? COLLATE NOCASE)`);
      params.push(like, like, like, like, like);
    }
    if (query.action) { where.push('a.action = ?'); params.push(query.action); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((db.prepare(`SELECT COUNT(*) AS count FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ${clause}`).get(...params) as any).count ?? 0);
    const offset = (query.page - 1) * query.limit;
    const rows = db.prepare(`SELECT a.id, u.username, a.action,
      a.target_type as targetType, a.target_id as targetId, a.detail, a.created_at as createdAt
      FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ${clause}
      ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...params, query.limit, offset);
    const actions = (db.prepare('SELECT DISTINCT action FROM audit_logs ORDER BY action COLLATE NOCASE').all() as Array<{ action: string }>).map((entry) => entry.action);
    return { rows, total, page: query.page, limit: query.limit, actions };
  });

  app.get('/ws/instances/:id/console', { websocket: true }, (socket, request) => {
    const id = Number((request.params as any).id);
    const token = String((request.query as any).token ?? '');
    let wsUser: { sub: string; username: string; role: string; jti: string };
    try { wsUser = app.jwt.verify(token) as typeof wsUser; } catch { socket.close(1008, 'Unauthorized'); return; }
    const checkedSession = validateAuthSession(wsUser.jti);
    if (!checkedSession.ok) { socket.close(1008, checkedSession.message); return; }
    wsUser = { sub: String(checkedSession.row.userId), username: checkedSession.row.username, role: checkedSession.row.role, jti: checkedSession.row.id };
    const snapshot = processManager.consoleSnapshot(id);
    socket.send(JSON.stringify({
      type: 'history-start',
      runId: snapshot.runId,
      startedAt: snapshot.startedAt,
      endedAt: snapshot.endedAt,
      total: snapshot.lines.length,
    }));
    const historyBatchSize = 250;
    for (let offset = 0; offset < snapshot.lines.length; offset += historyBatchSize) {
      socket.send(JSON.stringify({ type: 'history-batch', lines: snapshot.lines.slice(offset, offset + historyBatchSize) }));
    }
    socket.send(JSON.stringify({ type: 'history-end', total: snapshot.lines.length }));

    const listener = (line: string) => socket.readyState === 1 && socket.send(JSON.stringify({ type: 'log', line }));
    const resetListener = (session: { runId: string; startedAt: number }) => socket.readyState === 1 && socket.send(JSON.stringify({
      type: 'history-reset', runId: session.runId, startedAt: session.startedAt,
    }));
    processManager.on(`log:${id}`, listener);
    processManager.on(`reset:${id}`, resetListener);
    const sessionTimer = setInterval(() => {
      const checked = validateAuthSession(wsUser.jti);
      if (!checked.ok && socket.readyState === 1) socket.close(1008, checked.message);
    }, 15_000);
    sessionTimer.unref?.();
    socket.on('message', (raw: any) => {
      try {
        const checked = validateAuthSession(wsUser.jti);
        if (!checked.ok) { socket.close(1008, checked.message); return; }
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'command' && typeof msg.command === 'string' && msg.command.length <= 1000) {
          processManager.command(id, msg.command);
          audit(Number(wsUser.sub), 'instance.command', 'instance', String(id), { command: msg.command, transport: 'websocket' });
        }
      } catch { /* ignore malformed messages */ }
    });
    socket.on('close', () => {
      clearInterval(sessionTimer);
      processManager.off(`log:${id}`, listener);
      processManager.off(`reset:${id}`, resetListener);
    });
  });

  app.addHook('onReady', async () => {
    const rows = db.prepare('SELECT id, directory, command, input_encoding AS inputEncoding, output_encoding AS outputEncoding FROM instances WHERE auto_start=1').all() as any[];
    for (const row of rows) {
      try { processManager.start(row.id, row.directory, row.command, { inputEncoding: row.inputEncoding, outputEncoding: row.outputEncoding }); }
      catch (error) { app.log.error(error); }
    }
  });
}

export { recommendedJavaVersion };
