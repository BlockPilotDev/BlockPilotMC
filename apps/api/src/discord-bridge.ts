/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel - Discord integration
 *
 * The integration keeps backward-compatible Webhook encryption and adds a Discord Bot Gateway.
 * connection for Discord → Minecraft chat plus a small, role-restricted command set.
 * Secrets are encrypted with AES-256-GCM. Normal settings responses only expose masked hints;
 * an authenticated administrator may explicitly reveal one secret through a no-store endpoint.
 */

import crypto from 'node:crypto';
import { config } from './config.js';
import { audit, db } from './db.js';
import { detectServerRuntimeProfile, type TpsProbeResult } from './server-runtime-profile.js';
import { analyzeDiscordCommands, normalizeEnabledDiscordCommands, type DiscordCommandAnalysis, type DiscordCommandDescriptor, type DiscordCommandKey, type RuntimeDiscoveredCommand } from './discord-command-catalog.js';

export type DiscordBotState = 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error';

export type DiscordIntegrationSettings = {
  instanceId: number;
  instanceName: string;
  enabled: boolean;
  configured: boolean;
  webhookHint: string | null;
  displayName: string;
  notifyServerStatus: boolean;
  notifyPlayerJoinLeave: boolean;
  notifyPlayerChat: boolean;
  notifyWarnings: boolean;
  botEnabled: boolean;
  botConfigured: boolean;
  botTokenHint: string | null;
  botGuildId: string;
  botChannelId: string;
  relayDiscordToMinecraft: boolean;
  allowRemoteCommands: boolean;
  commandPrefix: string;
  playerRoleIds: string;
  adminRoleIds: string;
  allowedUserIds: string;
  enabledCommands: DiscordCommandKey[];
  playerCommands: DiscordCommandKey[];
  commandAnalysis: DiscordCommandAnalysis;
  commandAnalysisAt: string | null;
  channelTopicEnabled: boolean;
  channelTopicIntervalSeconds: 15 | 30 | 60;
  channelTopicLastUpdatedAt: string | null;
  channelTopicLastError: string | null;
  serverSoftware: string;
  serverSoftwareLabel: string;
  serverSoftwareDetectedBy: string;
  tpsSupported: boolean;
  tpsCommand: string | null;
  botState: DiscordBotState;
  botUserTag: string | null;
  botLastConnectedAt: string | null;
  botLastError: string | null;
  lastSentAt: string | null;
  lastError: string | null;
};

export type DiscordIntegrationUpdate = {
  enabled: boolean;
  webhookUrl?: string;
  clearWebhook?: boolean;
  displayName: string;
  notifyServerStatus: boolean;
  notifyPlayerJoinLeave: boolean;
  notifyPlayerChat: boolean;
  notifyWarnings: boolean;
  botEnabled: boolean;
  botToken?: string;
  clearBotToken?: boolean;
  botGuildId: string;
  botChannelId: string;
  relayDiscordToMinecraft: boolean;
  allowRemoteCommands: boolean;
  commandPrefix: string;
  playerRoleIds: string;
  adminRoleIds: string;
  allowedUserIds: string;
  enabledCommands: DiscordCommandKey[];
  playerCommands: DiscordCommandKey[];
  channelTopicEnabled: boolean;
  channelTopicIntervalSeconds: number;
};

export type DiscordBotActions = {
  relayChat(instanceId: number, author: string, content: string): Promise<string | void>;
  status(instanceId: number): Promise<string>;
  players(instanceId: number): Promise<string>;
  start(instanceId: number): Promise<string>;
  stop(instanceId: number): Promise<string>;
  restart(instanceId: number): Promise<string>;
  backup(instanceId: number, requestedBy: string): Promise<string>;
  seed(instanceId: number): Promise<string>;
  save(instanceId: number): Promise<string>;
  say(instanceId: number, message: string): Promise<string>;
  weather(instanceId: number, mode: string, duration?: string): Promise<string>;
  time(instanceId: number, value: string): Promise<string>;
  difficulty(instanceId: number, value: string): Promise<string>;
  whitelist(instanceId: number, action: string, player?: string): Promise<string>;
  tp(instanceId: number, args: string[]): Promise<string>;
  detected(instanceId: number, command: string, args: string[]): Promise<string>;
  tps(instanceId: number): Promise<TpsProbeResult>;
  runtime(instanceId: number): Promise<{ running: boolean; uptime: number; softwareLabel: string }>;
};

type DiscordIntegrationRow = {
  instanceId: number;
  instanceName: string;
  instanceDirectory: string;
  instanceCommand: string;
  instanceCoreType: string;
  enabled: number;
  webhookSecret: string | null;
  displayName: string;
  notifyServerStatus: number;
  notifyPlayerJoinLeave: number;
  notifyPlayerChat: number;
  notifyWarnings: number;
  botEnabled: number;
  botTokenSecret: string | null;
  botGuildId: string;
  botChannelId: string;
  relayDiscordToMinecraft: number;
  allowRemoteCommands: number;
  commandPrefix: string;
  playerRoleIds: string;
  adminRoleIds: string;
  allowedUserIds: string;
  enabledCommandsJson: string | null;
  playerCommandsJson: string | null;
  detectedCommandsJson: string | null;
  commandAnalysisAt: string | null;
  channelTopicEnabled: number;
  channelTopicIntervalSeconds: number;
  channelTopicLastUpdatedAt: string | null;
  channelTopicLastError: string | null;
  botState: DiscordBotState | null;
  botUserTag: string | null;
  botLastConnectedAt: string | null;
  botLastError: string | null;
  lastSentAt: string | null;
  lastError: string | null;
};

type DiscordEventKind = 'server-status' | 'player-join-leave' | 'player-chat' | 'warning';

type GatewayMessage = {
  id?: string;
  channel_id?: string;
  guild_id?: string;
  webhook_id?: string;
  content?: string;
  author?: {
    id?: string;
    username?: string;
    global_name?: string | null;
    bot?: boolean;
  };
  member?: {
    nick?: string | null;
    roles?: string[];
  };
  attachments?: Array<{ filename?: string; url?: string }>;
};

type GatewayPayload = {
  op: number;
  d: unknown;
  s?: number | null;
  t?: string | null;
};

type GatewayRoute = {
  row: DiscordIntegrationRow;
};

type SocketLike = {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: any) => void, options?: { once?: boolean }): void;
};

type SocketConstructor = new (url: string) => SocketLike;

const OFFICIAL_DISCORD_HOSTS = new Set([
  'discord.com',
  'canary.discord.com',
  'ptb.discord.com',
  'discordapp.com',
  'canary.discordapp.com',
  'ptb.discordapp.com',
]);
const WEBHOOK_SECRET_PREFIX = 'bp-discord-tv01-v1';
const BOT_SECRET_PREFIX = 'bp-discord-bot-v1';
const MAX_CONTENT_LENGTH = 1900;
const DISCORD_API = 'https://discord.com/api/v10';
const GATEWAY_INTENTS = (1 << 0) | (1 << 9) | (1 << 15); // GUILDS + GUILD_MESSAGES + MESSAGE_CONTENT
const legacyWebhookKeyContext = Buffer.from('426c6f636b50696c6f744d4320446973636f7264205456302e3100', 'hex');
const key = crypto.createHash('sha256')
  .update(legacyWebhookKeyContext)
  .update(config.jwtSecret, 'utf8')
  .digest();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function encryptSecret(value: string, prefix: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [prefix, iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.');
}

function decryptSecret(value: string, prefix: string): string {
  const [storedPrefix, encodedIv, encodedTag, encodedValue] = value.split('.');
  if (storedPrefix !== prefix || !encodedIv || !encodedTag || !encodedValue) throw new Error('Discord 加密資料格式不正確');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(encodedIv, 'base64url'));
  decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encodedValue, 'base64url')), decipher.final()]).toString('utf8');
}

/** Only official Discord Incoming Webhook URLs are accepted to prevent arbitrary SSRF. */
export function normalizeDiscordWebhookUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error('Discord Webhook URL 格式不正確'); }
  if (url.protocol !== 'https:' || !OFFICIAL_DISCORD_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error('Webhook 必須使用 Discord 官方 HTTPS 網址');
  }
  if (url.username || url.password || (url.port && url.port !== '443')) throw new Error('Discord Webhook URL 不可包含帳號、密碼或自訂端口');
  if (!/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+\/?$/.test(url.pathname)) {
    throw new Error('這不是有效的 Discord Incoming Webhook URL');
  }
  const threadId = url.searchParams.get('thread_id');
  url.search = '';
  if (threadId && /^\d+$/.test(threadId)) url.searchParams.set('thread_id', threadId);
  url.hash = '';
  return url.toString();
}

function normalizeBotToken(value: string): string {
  const token = value.trim().replace(/^Bot\s+/i, '');
  if (token.length < 30 || token.length > 200 || /\s/.test(token)) throw new Error('Discord Bot Token 格式不正確');
  return token;
}

function normalizeSnowflake(value: string, label: string, required = false): string {
  const normalized = value.trim();
  if (!normalized && !required) return '';
  if (!/^\d{15,22}$/.test(normalized)) throw new Error(`${label} 格式不正確`);
  return normalized;
}

function normalizeSnowflakeList(value: string, label: string): string {
  const values = [...new Set(value.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean))];
  for (const id of values) if (!/^\d{15,22}$/.test(id)) throw new Error(`${label} 包含格式不正確的 ID`);
  return values.join(',');
}

function normalizeCommandPrefix(value: string): string {
  const prefix = value.trim() || '!bp';
  if (prefix.length > 12 || /\s/.test(prefix) || /[\r\n\u0000-\u001f]/.test(prefix)) throw new Error('Discord 指令前綴格式不正確');
  return prefix;
}

function webhookHint(secret: string | null): string | null {
  if (!secret) return null;
  try {
    const url = new URL(decryptSecret(secret, WEBHOOK_SECRET_PREFIX));
    const parts = url.pathname.split('/').filter(Boolean);
    const id = parts.at(-2) ?? '';
    return id.length >= 4 ? `Discord Webhook ····${id.slice(-4)}` : 'Discord Webhook 已安全儲存';
  } catch {
    return 'Discord Webhook 無法解密，請重新設定';
  }
}

function botTokenHint(secret: string | null): string | null {
  if (!secret) return null;
  try {
    decryptSecret(secret, BOT_SECRET_PREFIX);
    return 'Discord Bot Token 已安全儲存';
  } catch {
    return 'Discord Bot Token 無法解密，請重新設定';
  }
}

/** SQLite CURRENT_TIMESTAMP is UTC but has no timezone suffix. Normalize it to ISO UTC for browsers. */
function sqliteUtcIso(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) {
    return `${trimmed.replace(' ', 'T')}Z`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) return `${trimmed}Z`;
  return trimmed;
}

function parsedDetectedCommands(row: DiscordIntegrationRow): RuntimeDiscoveredCommand[] {
  if (!row.detectedCommandsJson) return [];
  try {
    const value = JSON.parse(row.detectedCommandsJson);
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is RuntimeDiscoveredCommand => Boolean(entry && typeof entry.command === 'string'));
  } catch { return []; }
}

function publicSettings(row: DiscordIntegrationRow): DiscordIntegrationSettings {
  const runtimeProfile = detectServerRuntimeProfile(row.instanceDirectory, row.instanceCommand, row.instanceCoreType);
  const commandAnalysis = analyzeDiscordCommands(row.instanceDirectory, row.instanceCommand, row.instanceCoreType, parsedDetectedCommands(row));
  let storedEnabledCommands: unknown = null;
  if (row.enabledCommandsJson !== null) {
    try { storedEnabledCommands = JSON.parse(row.enabledCommandsJson); } catch { storedEnabledCommands = null; }
  }
  const enabledCommands = normalizeEnabledDiscordCommands(storedEnabledCommands, commandAnalysis, row.enabledCommandsJson === null);
  let storedPlayerCommands: unknown = null;
  if (row.playerCommandsJson !== null) {
    try { storedPlayerCommands = JSON.parse(row.playerCommandsJson); } catch { storedPlayerCommands = null; }
  }
  const enabledSet = new Set(enabledCommands);
  const playerCommands = normalizeEnabledDiscordCommands(storedPlayerCommands, commandAnalysis, false)
    .filter((key) => enabledSet.has(key));
  const interval = [15, 30, 60].includes(Number(row.channelTopicIntervalSeconds))
    ? Number(row.channelTopicIntervalSeconds) as 15 | 30 | 60
    : 30;
  return {
    instanceId: row.instanceId,
    instanceName: row.instanceName,
    enabled: Boolean(row.enabled),
    configured: Boolean(row.webhookSecret),
    webhookHint: webhookHint(row.webhookSecret),
    displayName: row.displayName || 'BlockPilotMC',
    notifyServerStatus: Boolean(row.notifyServerStatus),
    notifyPlayerJoinLeave: Boolean(row.notifyPlayerJoinLeave),
    notifyPlayerChat: Boolean(row.notifyPlayerChat),
    notifyWarnings: Boolean(row.notifyWarnings),
    botEnabled: Boolean(row.botEnabled),
    botConfigured: Boolean(row.botTokenSecret),
    botTokenHint: botTokenHint(row.botTokenSecret),
    botGuildId: row.botGuildId || '',
    botChannelId: row.botChannelId || '',
    relayDiscordToMinecraft: Boolean(row.relayDiscordToMinecraft),
    allowRemoteCommands: Boolean(row.allowRemoteCommands),
    commandPrefix: row.commandPrefix || '!bp',
    playerRoleIds: row.playerRoleIds || '',
    adminRoleIds: row.adminRoleIds || '',
    allowedUserIds: row.allowedUserIds || '',
    enabledCommands,
    playerCommands,
    commandAnalysis,
    commandAnalysisAt: sqliteUtcIso(row.commandAnalysisAt),
    channelTopicEnabled: Boolean(row.channelTopicEnabled),
    channelTopicIntervalSeconds: interval,
    channelTopicLastUpdatedAt: sqliteUtcIso(row.channelTopicLastUpdatedAt),
    channelTopicLastError: row.channelTopicLastError,
    serverSoftware: runtimeProfile.software,
    serverSoftwareLabel: runtimeProfile.label,
    serverSoftwareDetectedBy: runtimeProfile.detectedBy,
    tpsSupported: runtimeProfile.tpsSupported,
    tpsCommand: runtimeProfile.tpsCommand,
    botState: row.botState ?? (row.botEnabled ? 'disconnected' : 'disabled'),
    botUserTag: row.botUserTag,
    botLastConnectedAt: sqliteUtcIso(row.botLastConnectedAt),
    botLastError: row.botLastError,
    lastSentAt: sqliteUtcIso(row.lastSentAt),
    lastError: row.lastError,
  };
}

const integrationSelect = `SELECT
  i.id AS instanceId,
  i.name AS instanceName,
  i.directory AS instanceDirectory,
  i.command AS instanceCommand,
  COALESCE(i.core_type, 'custom') AS instanceCoreType,
  COALESCE(d.enabled, 0) AS enabled,
  d.webhook_secret AS webhookSecret,
  COALESCE(d.display_name, 'BlockPilotMC') AS displayName,
  COALESCE(d.notify_server_status, 1) AS notifyServerStatus,
  COALESCE(d.notify_player_join_leave, 1) AS notifyPlayerJoinLeave,
  COALESCE(d.notify_player_chat, 1) AS notifyPlayerChat,
  COALESCE(d.notify_warnings, 0) AS notifyWarnings,
  COALESCE(d.bot_enabled, 0) AS botEnabled,
  d.bot_token_secret AS botTokenSecret,
  COALESCE(d.bot_guild_id, '') AS botGuildId,
  COALESCE(d.bot_channel_id, '') AS botChannelId,
  COALESCE(d.relay_discord_to_minecraft, 0) AS relayDiscordToMinecraft,
  COALESCE(d.allow_remote_commands, 0) AS allowRemoteCommands,
  COALESCE(d.command_prefix, '!bp') AS commandPrefix,
  COALESCE(d.player_role_ids, '') AS playerRoleIds,
  COALESCE(d.admin_role_ids, '') AS adminRoleIds,
  COALESCE(d.allowed_user_ids, '') AS allowedUserIds,
  d.enabled_commands_json AS enabledCommandsJson,
  d.player_commands_json AS playerCommandsJson,
  d.detected_commands_json AS detectedCommandsJson,
  d.command_analysis_at AS commandAnalysisAt,
  COALESCE(d.channel_topic_enabled, 0) AS channelTopicEnabled,
  COALESCE(d.channel_topic_interval_seconds, 30) AS channelTopicIntervalSeconds,
  d.channel_topic_last_updated_at AS channelTopicLastUpdatedAt,
  d.channel_topic_last_error AS channelTopicLastError,
  COALESCE(d.bot_state, 'disabled') AS botState,
  d.bot_user_tag AS botUserTag,
  d.bot_last_connected_at AS botLastConnectedAt,
  d.bot_last_error AS botLastError,
  d.last_sent_at AS lastSentAt,
  d.last_error AS lastError
FROM instances i
LEFT JOIN discord_integrations d ON d.instance_id=i.id`;

function integrationRow(instanceId: number): DiscordIntegrationRow | null {
  return (db.prepare(`${integrationSelect} WHERE i.id=?`).get(instanceId) as DiscordIntegrationRow | undefined) ?? null;
}

function requireIntegrationRow(instanceId: number): DiscordIntegrationRow {
  const row = integrationRow(instanceId);
  if (!row) throw new Error('找不到伺服器實體');
  return row;
}

export function listDiscordIntegrations(): DiscordIntegrationSettings[] {
  return (db.prepare(`${integrationSelect} ORDER BY i.id DESC`).all() as DiscordIntegrationRow[]).map(publicSettings);
}

export type DiscordSecretField = 'webhookUrl' | 'botToken';

/**
 * Decrypt one configured Discord secret only for the explicit administrator reveal action.
 * Callers must never write the returned value to logs, audit metadata, or regular settings responses.
 */
export function revealDiscordSecret(instanceId: number, field: DiscordSecretField): string {
  const row = requireIntegrationRow(instanceId);
  if (field === 'webhookUrl') {
    if (!row.webhookSecret) throw new Error('尚未設定 Discord Webhook URL');
    return decryptSecret(row.webhookSecret, WEBHOOK_SECRET_PREFIX);
  }
  if (!row.botTokenSecret) throw new Error('尚未設定 Discord Bot Token');
  return decryptSecret(row.botTokenSecret, BOT_SECRET_PREFIX);
}

export function updateDiscordIntegration(instanceId: number, input: DiscordIntegrationUpdate): DiscordIntegrationSettings {
  const current = requireIntegrationRow(instanceId);
  let webhookSecret = current.webhookSecret;
  if (input.clearWebhook) webhookSecret = null;
  if (input.webhookUrl?.trim()) webhookSecret = encryptSecret(normalizeDiscordWebhookUrl(input.webhookUrl), WEBHOOK_SECRET_PREFIX);
  if (input.enabled && !webhookSecret) throw new Error('啟用 Webhook 通知前，請先填入 Webhook URL');

  let botSecret = current.botTokenSecret;
  if (input.clearBotToken) botSecret = null;
  if (input.botToken?.trim()) botSecret = encryptSecret(normalizeBotToken(input.botToken), BOT_SECRET_PREFIX);

  const botGuildId = normalizeSnowflake(input.botGuildId, 'Discord 伺服器 ID');
  const botChannelId = normalizeSnowflake(input.botChannelId, 'Discord 頻道 ID', input.botEnabled);
  const playerRoleIds = normalizeSnowflakeList(input.playerRoleIds, '玩家權限身分組');
  const adminRoleIds = normalizeSnowflakeList(input.adminRoleIds, '管理員權限身分組');
  const allowedUserIds = normalizeSnowflakeList(input.allowedUserIds, '單獨允許使用者');
  const commandPrefix = normalizeCommandPrefix(input.commandPrefix);
  const commandAnalysis = analyzeDiscordCommands(current.instanceDirectory, current.instanceCommand, current.instanceCoreType, parsedDetectedCommands(current));
  const enabledCommands = normalizeEnabledDiscordCommands(input.enabledCommands, commandAnalysis, false);
  if (input.allowRemoteCommands && enabledCommands.length === 0) throw new Error('啟用遠端指令前，請至少勾選一個可用指令');
  const enabledSet = new Set(enabledCommands);
  const playerCommands = normalizeEnabledDiscordCommands(input.playerCommands, commandAnalysis, false)
    .filter((key) => enabledSet.has(key));
  const enabledCommandsJson = JSON.stringify(enabledCommands);
  const playerCommandsJson = JSON.stringify(playerCommands);
  const channelTopicIntervalSeconds = [15, 30, 60].includes(Number(input.channelTopicIntervalSeconds))
    ? Number(input.channelTopicIntervalSeconds)
    : 30;

  if (input.botEnabled && !botSecret) throw new Error('啟用 Discord Bot 前，請先填入 Bot Token');
  if ((input.relayDiscordToMinecraft || input.allowRemoteCommands) && !input.botEnabled) {
    throw new Error('Discord 雙向聊天或遠端指令需要先啟用 Discord Bot');
  }
  if (input.allowRemoteCommands && !playerRoleIds && !adminRoleIds && !allowedUserIds) {
    throw new Error('啟用遠端指令前，至少設定玩家權限身分組、管理員權限身分組或單獨允許使用者其中一項');
  }
  if (input.channelTopicEnabled && (!input.botEnabled || !botSecret || !botChannelId)) {
    throw new Error('自動更新 Discord 頻道主題需要啟用 Bot，並設定 Bot Token 與頻道 ID');
  }

  const displayName = input.displayName.trim() || 'BlockPilotMC';
  db.prepare(`INSERT INTO discord_integrations (
      instance_id, enabled, webhook_secret, display_name,
      notify_server_status, notify_player_join_leave, notify_player_chat, notify_warnings,
      bot_enabled, bot_token_secret, bot_guild_id, bot_channel_id,
      relay_discord_to_minecraft, allow_remote_commands, command_prefix,
      player_role_ids, admin_role_ids, allowed_user_ids, enabled_commands_json, player_commands_json,
      permission_model_version, channel_topic_enabled, channel_topic_interval_seconds,
      bot_state, bot_last_error, channel_topic_last_error,
      last_error, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL, NULL, NULL, CURRENT_TIMESTAMP)
    ON CONFLICT(instance_id) DO UPDATE SET
      enabled=excluded.enabled,
      webhook_secret=excluded.webhook_secret,
      display_name=excluded.display_name,
      notify_server_status=excluded.notify_server_status,
      notify_player_join_leave=excluded.notify_player_join_leave,
      notify_player_chat=excluded.notify_player_chat,
      notify_warnings=excluded.notify_warnings,
      bot_enabled=excluded.bot_enabled,
      bot_token_secret=excluded.bot_token_secret,
      bot_guild_id=excluded.bot_guild_id,
      bot_channel_id=excluded.bot_channel_id,
      relay_discord_to_minecraft=excluded.relay_discord_to_minecraft,
      allow_remote_commands=excluded.allow_remote_commands,
      command_prefix=excluded.command_prefix,
      player_role_ids=excluded.player_role_ids,
      admin_role_ids=excluded.admin_role_ids,
      allowed_user_ids=excluded.allowed_user_ids,
      enabled_commands_json=excluded.enabled_commands_json,
      player_commands_json=excluded.player_commands_json,
      permission_model_version=1,
      channel_topic_enabled=excluded.channel_topic_enabled,
      channel_topic_interval_seconds=excluded.channel_topic_interval_seconds,
      bot_state=excluded.bot_state,
      bot_last_error=NULL,
      channel_topic_last_error=NULL,
      last_error=NULL,
      updated_at=CURRENT_TIMESTAMP`).run(
    instanceId,
    input.enabled ? 1 : 0,
    webhookSecret,
    displayName,
    input.notifyServerStatus ? 1 : 0,
    input.notifyPlayerJoinLeave ? 1 : 0,
    input.notifyPlayerChat ? 1 : 0,
    input.notifyWarnings ? 1 : 0,
    input.botEnabled ? 1 : 0,
    botSecret,
    botGuildId,
    botChannelId,
    input.relayDiscordToMinecraft ? 1 : 0,
    input.allowRemoteCommands ? 1 : 0,
    commandPrefix,
    playerRoleIds,
    adminRoleIds,
    allowedUserIds,
    enabledCommandsJson,
    playerCommandsJson,
    input.channelTopicEnabled ? 1 : 0,
    channelTopicIntervalSeconds,
    input.botEnabled ? 'disconnected' : 'disabled',
  );
  return publicSettings(requireIntegrationRow(instanceId));
}

function compactText(value: string, max = MAX_CONTENT_LENGTH): string {
  const normalized = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r/g, '').trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, Math.max(0, max - 1))}…`;
}

function oneLine(value: string, max = 500): string {
  return compactText(value.replace(/\s*\n\s*/g, ' '), max);
}

function neutralizeMassMentions(value: string): string {
  return value.replace(/@(everyone|here)/gi, '@\u200b$1');
}

function safeLabel(value: string): string {
  return neutralizeMassMentions(compactText(value, 80)).replace(/([\\`*_{}\[\]()#+\-.!|>])/g, '\\$1');
}

function consoleMessage(line: string): string {
  return line
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^\[(?:JVM|WARN|ERR|STDERR)\]\s*/, '')
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/§[0-9A-FK-OR]/gi, '')
    .trim();
}

function eventEnabled(row: DiscordIntegrationRow, kind: DiscordEventKind): boolean {
  if (!row.enabled || !row.webhookSecret) return false;
  if (kind === 'server-status') return Boolean(row.notifyServerStatus);
  if (kind === 'player-join-leave') return Boolean(row.notifyPlayerJoinLeave);
  if (kind === 'player-chat') return Boolean(row.notifyPlayerChat);
  return Boolean(row.notifyWarnings);
}

async function discordRequest<T = unknown>(token: string, path: string, init: RequestInit = {}, attempt = 0): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bot ${token}`);
  headers.set('Content-Type', 'application/json');
  headers.set('User-Agent', 'BlockPilotMC/1.0.5');
  const response = await fetch(`${DISCORD_API}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({})) as T & { message?: string; retry_after?: number };
  if (response.status === 429 && attempt < 3) {
    const retryAfter = Number((body as { retry_after?: number }).retry_after ?? response.headers.get('retry-after') ?? 1);
    await sleep(Math.max(250, Math.min(30_000, Math.ceil(retryAfter * 1000))));
    return discordRequest<T>(token, path, init, attempt + 1);
  }
  if (!response.ok) throw new Error(`Discord API 請求失敗（HTTP ${response.status}${body && typeof body === 'object' && 'message' in body && body.message ? `：${body.message}` : ''}）`);
  return body;
}

async function sendBotMessage(token: string, channelId: string, content: string): Promise<void> {
  await discordRequest(token, `/channels/${channelId}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      content: neutralizeMassMentions(compactText(content, MAX_CONTENT_LENGTH)),
      allowed_mentions: { parse: [] as string[] },
    }),
  });
}


/** Updating a guild text/announcement channel topic requires the Discord Manage Channels permission. */
async function updateDiscordChannelTopic(token: string, channelId: string, topic: string): Promise<void> {
  await discordRequest(token, `/channels/${channelId}`, {
    method: 'PATCH',
    headers: { 'X-Audit-Log-Reason': encodeURIComponent('BlockPilotMC automatic Minecraft server status topic') },
    body: JSON.stringify({ topic: compactText(topic, 1024) }),
  });
}

function formatTopicDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [days ? `${days}天` : '', hours ? `${hours}小時` : '', minutes ? `${minutes}分` : '', `${seconds}秒`].filter(Boolean).join(' ');
}

function formatTpsMessage(instanceName: string, result: TpsProbeResult): string {
  if (!result.running) return `🔴 **${safeLabel(instanceName)}** 目前未運行，無法查看 TPS。`;
  if (!result.supported || !result.command) {
    return `⚠️ **${safeLabel(instanceName)}**（${safeLabel(result.softwareLabel)}）沒有可用的內建 TPS 指令。\n可在 Fabric／Vanilla 模組服安裝 spark 後再偵測。`;
  }
  const values = [
    `📊 **${safeLabel(instanceName)} TPS**`,
    `核心：${safeLabel(result.softwareLabel)}`,
    `指令：\`${result.command}\``,
    result.currentTps !== null ? `目前 TPS：**${result.currentTps.toFixed(3)}**` : '',
    result.mspt !== null ? `MSPT：**${result.mspt.toFixed(3)} ms**` : '',
  ].filter(Boolean);
  if (result.lines.length) values.push(`主控台回應：\n\`\`\`text\n${compactText(result.lines.join('\n'), 1200)}\n\`\`\``);
  else values.push(result.message);
  return values.join('\n');
}

async function executeWebhook(webhookUrl: string, displayName: string, content: string): Promise<void> {
  const url = new URL(webhookUrl);
  url.searchParams.set('wait', 'true');
  const payload = {
    content: neutralizeMassMentions(compactText(content, MAX_CONTENT_LENGTH)),
    username: compactText(displayName, 80) || 'BlockPilotMC',
    allowed_mentions: { parse: [] as string[] },
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'BlockPilotMC/1.0.5' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12_000),
    });
    if (response.ok) return;

    const body = await response.json().catch(() => ({})) as { message?: string; retry_after?: number };
    if (response.status === 429 && attempt === 0) {
      const headerSeconds = Number(response.headers.get('retry-after'));
      const retrySeconds = Number.isFinite(body.retry_after) ? Number(body.retry_after) : headerSeconds;
      await sleep(Math.max(250, Math.min(30_000, Math.ceil((Number.isFinite(retrySeconds) ? retrySeconds : 1) * 1000))));
      continue;
    }
    if (response.status >= 500 && attempt === 0) {
      await sleep(750);
      continue;
    }
    throw new Error(`Discord Webhook 傳送失敗（HTTP ${response.status}${body.message ? `：${body.message}` : ''}）`);
  }
}

class DiscordGatewayClient {
  private socket: SocketLike | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatAcked = true;
  private sequence: number | null = null;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private stopped = false;
  private reconnectAttempt = 0;
  private botTag: string | null = null;

  constructor(
    private readonly token: string,
    private routes: GatewayRoute[],
    private readonly onState: (routes: GatewayRoute[], state: DiscordBotState, botTag: string | null, error: string | null) => void,
    private readonly onMessage: (route: GatewayRoute, token: string, message: GatewayMessage) => Promise<void>,
  ) {}

  updateRoutes(routes: GatewayRoute[]) { this.routes = routes; }

  async start() {
    this.stopped = false;
    await this.connect(false);
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearHeartbeat();
    try { this.socket?.close(1000, 'BlockPilotMC settings reload'); } catch { /* already closed */ }
    this.socket = null;
  }

  private clearHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private send(payload: unknown) {
    if (!this.socket || this.socket.readyState !== 1) return;
    this.socket.send(JSON.stringify(payload));
  }

  private heartbeat() {
    if (!this.heartbeatAcked) {
      try { this.socket?.close(4000, 'Heartbeat ACK timeout'); } catch { /* reconnect below */ }
      return;
    }
    this.heartbeatAcked = false;
    this.send({ op: 1, d: this.sequence });
  }

  private identify() {
    this.send({
      op: 2,
      d: {
        token: this.token,
        intents: GATEWAY_INTENTS,
        properties: {
          os: process.platform,
          browser: 'BlockPilotMC',
          device: 'BlockPilotMC',
        },
      },
    });
  }

  private resume() {
    this.send({ op: 6, d: { token: this.token, session_id: this.sessionId, seq: this.sequence } });
  }

  private scheduleReconnect(error: string | null, delayOverride?: number) {
    if (this.stopped || this.reconnectTimer) return;
    this.onState(this.routes, 'disconnected', this.botTag, error);
    const base = delayOverride ?? Math.min(60_000, 1_000 * (2 ** Math.min(this.reconnectAttempt, 6)));
    const delay = Math.max(500, base + Math.floor(Math.random() * 750));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect(Boolean(this.sessionId && this.resumeUrl)).catch((reason) => {
        this.scheduleReconnect(reason instanceof Error ? reason.message : String(reason));
      });
    }, delay);
  }

  private async connect(preferResume: boolean) {
    if (this.stopped) return;
    this.onState(this.routes, 'connecting', this.botTag, null);

    let gatewayUrl = preferResume ? this.resumeUrl : null;
    if (!gatewayUrl) {
      const gateway = await discordRequest<{ url: string }>(this.token, '/gateway/bot', { method: 'GET' });
      gatewayUrl = gateway.url;
    }

    const Socket = (globalThis as unknown as { WebSocket?: SocketConstructor }).WebSocket;
    if (!Socket) throw new Error('目前 Node.js 不支援 WebSocket，請使用 Node.js 22 以上版本');
    const url = new URL(gatewayUrl);
    url.searchParams.set('v', '10');
    url.searchParams.set('encoding', 'json');
    const socket = new Socket(url.toString());
    this.socket = socket;

    socket.addEventListener('message', (event: { data?: unknown }) => {
      let payload: GatewayPayload;
      try { payload = JSON.parse(String(event.data ?? '')) as GatewayPayload; }
      catch { return; }
      if (typeof payload.s === 'number') this.sequence = payload.s;

      if (payload.op === 10) {
        const interval = Number((payload.d as { heartbeat_interval?: number })?.heartbeat_interval ?? 45_000);
        this.clearHeartbeat();
        this.heartbeatAcked = true;
        setTimeout(() => {
          if (this.stopped || this.socket !== socket) return;
          this.heartbeat();
          this.heartbeatTimer = setInterval(() => this.heartbeat(), interval);
        }, Math.floor(Math.random() * Math.max(1, interval)));
        if (preferResume && this.sessionId && this.sequence !== null) this.resume();
        else this.identify();
        return;
      }

      if (payload.op === 11) {
        this.heartbeatAcked = true;
        return;
      }

      if (payload.op === 1) {
        this.heartbeat();
        return;
      }

      if (payload.op === 7) {
        try { socket.close(4000, 'Discord requested reconnect'); } catch { /* close event will reconnect */ }
        return;
      }

      if (payload.op === 9) {
        const resumable = Boolean(payload.d);
        if (!resumable) {
          this.sessionId = null;
          this.resumeUrl = null;
          this.sequence = null;
        }
        try { socket.close(4000, 'Invalid session'); } catch { /* close event will reconnect */ }
        return;
      }

      if (payload.op !== 0) return;
      if (payload.t === 'READY') {
        const ready = payload.d as {
          session_id?: string;
          resume_gateway_url?: string;
          user?: { username?: string; discriminator?: string; global_name?: string | null };
        };
        this.sessionId = ready.session_id ?? null;
        this.resumeUrl = ready.resume_gateway_url ?? null;
        const username = ready.user?.global_name || ready.user?.username || 'Discord Bot';
        const discriminator = ready.user?.discriminator && ready.user.discriminator !== '0' ? `#${ready.user.discriminator}` : '';
        this.botTag = `${username}${discriminator}`;
        this.reconnectAttempt = 0;
        this.onState(this.routes, 'connected', this.botTag, null);
        return;
      }
      if (payload.t === 'RESUMED') {
        this.reconnectAttempt = 0;
        this.onState(this.routes, 'connected', this.botTag, null);
        return;
      }
      if (payload.t === 'MESSAGE_CREATE') {
        const message = payload.d as GatewayMessage;
        for (const route of this.routes) {
          if (route.row.botChannelId !== message.channel_id) continue;
          if (route.row.botGuildId && route.row.botGuildId !== message.guild_id) continue;
          void this.onMessage(route, this.token, message).catch((reason) => {
            console.warn(`[BlockPilot][Discord] ${reason instanceof Error ? reason.message : String(reason)}`);
          });
        }
      }
    });

    socket.addEventListener('close', (event: { code?: number; reason?: string }) => {
      if (this.socket === socket) this.socket = null;
      this.clearHeartbeat();
      if (this.stopped) return;
      const code = Number(event.code ?? 0);
      const reason = event.reason ? String(event.reason) : '';
      if ([4006, 4007, 4009].includes(code)) {
        this.sessionId = null;
        this.resumeUrl = null;
        this.sequence = null;
      }
      if ([4004, 4010, 4011, 4012, 4013, 4014].includes(code)) {
        const messages: Record<number, string> = {
          4004: 'Discord Bot Token 無效',
          4010: 'Discord Gateway 分片設定無效',
          4011: 'Discord Bot 規模需要使用 Gateway 分片；目前尚未支援',
          4012: 'Discord Gateway API 版本不受支援',
          4013: 'Discord Gateway Intents 設定無效',
          4014: 'Discord Message Content Intent 尚未在 Developer Portal 啟用',
        };
        this.onState(this.routes, 'error', this.botTag, messages[code] ?? `Discord Gateway 拒絕連線（${code}）`);
        return;
      }
      this.scheduleReconnect(reason || (code ? `Discord Gateway 已中斷（${code}）` : 'Discord Gateway 已中斷'));
    });

    socket.addEventListener('error', () => {
      if (this.stopped) return;
      this.onState(this.routes, 'disconnected', this.botTag, 'Discord Gateway 連線發生錯誤');
    });
  }
}

class DiscordBridge {
  private queues = new Map<number, Promise<void>>();
  private readyNotified = new Set<number>();
  private activeProcesses = new Set<number>();
  private gatewayClients = new Map<string, DiscordGatewayClient>();
  private actions: DiscordBotActions | null = null;
  private started = false;
  private topicTimer: NodeJS.Timeout | null = null;
  private topicLastAttempt = new Map<number, number>();
  private topicInFlight = new Set<number>();
  /** During help-based command discovery, console output is analysis data, not player chat. */
  private consoleRelaySuppression = new Map<number, number>();

  configureActions(actions: DiscordBotActions) { this.actions = actions; }

  beginConsoleRelaySuppression(instanceId: number): void {
    this.consoleRelaySuppression.set(instanceId, (this.consoleRelaySuppression.get(instanceId) ?? 0) + 1);
  }

  endConsoleRelaySuppression(instanceId: number, graceMs = 0): void {
    const release = () => {
      const remaining = (this.consoleRelaySuppression.get(instanceId) ?? 1) - 1;
      if (remaining > 0) this.consoleRelaySuppression.set(instanceId, remaining);
      else this.consoleRelaySuppression.delete(instanceId);
    };
    if (graceMs > 0) setTimeout(release, graceMs);
    else release();
  }

  private isConsoleRelaySuppressed(instanceId: number): boolean {
    return (this.consoleRelaySuppression.get(instanceId) ?? 0) > 0;
  }

  private ensureTopicScheduler() {
    if (!this.started || this.topicTimer) return;
    this.topicTimer = setInterval(() => void this.tickChannelTopics(false), 5_000);
  }

  private stopTopicScheduler() {
    if (this.topicTimer) clearInterval(this.topicTimer);
    this.topicTimer = null;
    this.topicLastAttempt.clear();
    this.topicInFlight.clear();
  }

  private channelTopicText(row: DiscordIntegrationRow, runtime: { running: boolean; uptime: number; softwareLabel: string }): string {
    const state = runtime.running ? '🟢 運行中' : '🔴 已停止';
    const uptime = runtime.running ? formatTopicDuration(runtime.uptime) : '0秒';
    const updatedAt = new Date().toLocaleString('zh-TW', { hour12: false });
    return `BlockPilotMC｜${row.instanceName}｜${state}｜核心：${runtime.softwareLabel}｜運作時間：${uptime}｜更新：${updatedAt}`;
  }

  /** Immediately refresh one configured channel topic. Errors are saved for the UI instead of breaking other Discord functions. */
  async refreshChannelTopic(instanceId: number, force = true): Promise<void> {
    const row = integrationRow(instanceId);
    if (!row || !row.channelTopicEnabled || !row.botEnabled || !row.botTokenSecret || !row.botChannelId) return;
    const intervalSeconds = [15, 30, 60].includes(Number(row.channelTopicIntervalSeconds)) ? Number(row.channelTopicIntervalSeconds) : 30;
    const now = Date.now();
    const lastAttempt = this.topicLastAttempt.get(instanceId) ?? 0;
    if (!force && now - lastAttempt < intervalSeconds * 1000) return;
    if (this.topicInFlight.has(instanceId)) return;
    this.topicLastAttempt.set(instanceId, now);
    this.topicInFlight.add(instanceId);
    try {
      if (!this.actions) throw new Error('Discord Bot 動作尚未初始化');
      const token = decryptSecret(row.botTokenSecret, BOT_SECRET_PREFIX);
      const runtime = await this.actions.runtime(instanceId);
      await updateDiscordChannelTopic(token, row.botChannelId, this.channelTopicText(row, runtime));
      db.prepare(`UPDATE discord_integrations SET channel_topic_last_updated_at=CURRENT_TIMESTAMP, channel_topic_last_error=NULL, updated_at=CURRENT_TIMESTAMP WHERE instance_id=?`).run(instanceId);
    } catch (error) {
      const message = compactText(error instanceof Error ? error.message : String(error), 500);
      db.prepare(`UPDATE discord_integrations SET channel_topic_last_error=?, updated_at=CURRENT_TIMESTAMP WHERE instance_id=?`).run(message, instanceId);
    } finally {
      this.topicInFlight.delete(instanceId);
    }
  }

  private async tickChannelTopics(force: boolean): Promise<void> {
    if (!this.started) return;
    const rows = db.prepare(`${integrationSelect} WHERE COALESCE(d.channel_topic_enabled,0)=1 ORDER BY i.id`).all() as DiscordIntegrationRow[];
    await Promise.allSettled(rows.map((row) => this.refreshChannelTopic(row.instanceId, force)));
  }

  private enqueue(instanceId: number, task: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(instanceId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.queues.set(instanceId, next);
    void next.finally(() => {
      if (this.queues.get(instanceId) === next) this.queues.delete(instanceId);
    }).catch(() => undefined);
    return next;
  }

  private async deliver(instanceId: number, kind: DiscordEventKind, content: string, force = false): Promise<void> {
    const row = requireIntegrationRow(instanceId);
    if (!row.webhookSecret || (!force && !eventEnabled(row, kind))) {
      if (force) throw new Error('尚未設定 Discord Webhook');
      return;
    }
    let webhookUrl: string;
    try { webhookUrl = decryptSecret(row.webhookSecret, WEBHOOK_SECRET_PREFIX); }
    catch { throw new Error('Discord Webhook 無法解密，請重新儲存設定'); }

    await this.enqueue(instanceId, async () => {
      try {
        await executeWebhook(webhookUrl, row.displayName, content);
        db.prepare(`UPDATE discord_integrations SET last_sent_at=CURRENT_TIMESTAMP, last_error=NULL WHERE instance_id=?`).run(instanceId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        db.prepare(`UPDATE discord_integrations SET last_error=?, updated_at=CURRENT_TIMESTAMP WHERE instance_id=?`).run(compactText(message, 500), instanceId);
        throw error;
      }
    });
  }

  async test(instanceId: number): Promise<void> {
    const row = requireIntegrationRow(instanceId);
    const content = `🧪 **${safeLabel(row.instanceName)}** Discord Webhook 測試成功。\nMinecraft → Discord 事件通知可正常送達。`;
    await this.deliver(instanceId, 'server-status', content, true);
  }

  async testBot(instanceId: number): Promise<void> {
    const row = requireIntegrationRow(instanceId);
    if (!row.botTokenSecret) throw new Error('尚未設定 Discord Bot Token');
    if (!row.botChannelId) throw new Error('尚未設定 Discord 頻道 ID');
    const token = decryptSecret(row.botTokenSecret, BOT_SECRET_PREFIX);
    await sendBotMessage(token, row.botChannelId, `🤖 **${safeLabel(row.instanceName)}** Discord Bot 測試成功。\nBot REST 傳送權限與頻道 ID 可正常使用。`);
  }


  async queryTps(instanceId: number): Promise<TpsProbeResult> {
    requireIntegrationRow(instanceId);
    if (!this.actions) throw new Error('Discord Bot 動作尚未初始化');
    return this.actions.tps(instanceId);
  }

  private updateGatewayState(routes: GatewayRoute[], state: DiscordBotState, botTag: string | null, error: string | null) {
    const statement = db.prepare(`UPDATE discord_integrations SET
      bot_state=?, bot_user_tag=COALESCE(?, bot_user_tag),
      bot_last_connected_at=CASE WHEN ?='connected' THEN CURRENT_TIMESTAMP ELSE bot_last_connected_at END,
      bot_last_error=?, updated_at=CURRENT_TIMESTAMP
      WHERE instance_id=?`);
    const transaction = db.transaction(() => {
      for (const route of routes) statement.run(state, botTag, state, error ? compactText(error, 500) : null, route.row.instanceId);
    });
    transaction();
  }

  async start(): Promise<void> {
    this.started = true;
    await this.reloadBotConnections();
  }

  stop(): void {
    this.started = false;
    this.stopTopicScheduler();
    for (const client of this.gatewayClients.values()) client.stop();
    this.gatewayClients.clear();
    db.prepare(`UPDATE discord_integrations SET bot_state=CASE WHEN bot_enabled=1 THEN 'disconnected' ELSE 'disabled' END`).run();
  }

  async reloadBotConnections(): Promise<void> {
    for (const client of this.gatewayClients.values()) client.stop();
    this.gatewayClients.clear();

    const rows = (db.prepare(`${integrationSelect} WHERE COALESCE(d.bot_enabled,0)=1 ORDER BY i.id`).all() as DiscordIntegrationRow[]);
    db.prepare(`UPDATE discord_integrations SET bot_state=CASE WHEN bot_enabled=1 THEN 'connecting' ELSE 'disabled' END, bot_last_error=NULL`).run();
    if (!this.started) return;

    const groups = new Map<string, { token: string; routes: GatewayRoute[] }>();
    for (const row of rows) {
      if (!row.botTokenSecret || !row.botChannelId) {
        this.updateGatewayState([{ row }], 'error', null, 'Discord Bot Token 或頻道 ID 尚未設定');
        continue;
      }
      let token: string;
      try { token = decryptSecret(row.botTokenSecret, BOT_SECRET_PREFIX); }
      catch {
        this.updateGatewayState([{ row }], 'error', null, 'Discord Bot Token 無法解密，請重新儲存設定');
        continue;
      }
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      const group = groups.get(hash) ?? { token, routes: [] };
      const duplicate = group.routes.some((route) => route.row.botChannelId === row.botChannelId
        && (route.row.botGuildId || '') === (row.botGuildId || ''));
      if (duplicate) {
        this.updateGatewayState([{ row }], 'error', null, '同一個 Bot Token 不可將同一個 Discord 頻道重複綁定到多台實體');
        continue;
      }
      group.routes.push({ row });
      groups.set(hash, group);
    }

    for (const [hash, group] of groups) {
      const client = new DiscordGatewayClient(
        group.token,
        group.routes,
        (routes, state, botTag, error) => this.updateGatewayState(routes, state, botTag, error),
        (route, token, message) => this.handleGatewayMessage(route, token, message),
      );
      this.gatewayClients.set(hash, client);
      void client.start().catch((error) => {
        this.updateGatewayState(group.routes, 'error', null, error instanceof Error ? error.message : String(error));
      });
    }
    this.ensureTopicScheduler();
    void this.tickChannelTopics(true);
  }

  private commandAccessLevel(row: DiscordIntegrationRow, message: GatewayMessage): 'none' | 'player' | 'admin' {
    const userId = message.author?.id ?? '';
    const memberRoles = new Set(message.member?.roles ?? []);
    const users = new Set(row.allowedUserIds.split(',').filter(Boolean));
    const adminRoles = row.adminRoleIds.split(',').filter(Boolean);
    const playerRoles = row.playerRoleIds.split(',').filter(Boolean);
    if (users.has(userId) || adminRoles.some((role) => memberRoles.has(role))) return 'admin';
    if (playerRoles.some((role) => memberRoles.has(role))) return 'player';
    return 'none';
  }

  private messageAuthor(message: GatewayMessage): string {
    return oneLine(message.member?.nick || message.author?.global_name || message.author?.username || 'Discord 使用者', 80);
  }

  private messageContent(message: GatewayMessage): string {
    const text = oneLine(message.content ?? '', 700);
    const attachments = (message.attachments ?? []).slice(0, 3)
      .map((item) => item.url ? `[附件：${oneLine(item.filename || 'file', 80)}] ${item.url}` : '')
      .filter(Boolean)
      .join(' ');
    return oneLine([text, attachments].filter(Boolean).join(' '), 900);
  }

  private playerCommandSet(row: DiscordIntegrationRow, analysis: DiscordCommandAnalysis, enabled: Set<DiscordCommandKey>) {
    let stored: unknown = null;
    if (row.playerCommandsJson !== null) {
      try { stored = JSON.parse(row.playerCommandsJson); } catch { stored = null; }
    }
    return new Set(normalizeEnabledDiscordCommands(stored, analysis, false).filter((key) => enabled.has(key)));
  }

  private helpText(row: DiscordIntegrationRow, accessLevel: 'player' | 'admin'): string {
    const prefix = row.commandPrefix || '!bp';
    const analysis = analyzeDiscordCommands(row.instanceDirectory, row.instanceCommand, row.instanceCoreType, parsedDetectedCommands(row));
    let stored: unknown = null;
    if (row.enabledCommandsJson !== null) {
      try { stored = JSON.parse(row.enabledCommandsJson); } catch { stored = null; }
    }
    const enabled = new Set(normalizeEnabledDiscordCommands(stored, analysis, row.enabledCommandsJson === null));
    const playerEnabled = this.playerCommandSet(row, analysis, enabled);
    const lines = analysis.commands
      .filter((entry) => entry.available && enabled.has(entry.key) && (accessLevel === 'admin' || playerEnabled.has(entry.key)))
      .map((entry) => `\`${prefix} ${entry.usage}\` — ${entry.description}`);
    return [
      `**BlockPilotMC 指令（${safeLabel(analysis.softwareLabel)} · ${accessLevel === 'admin' ? '管理員權限' : '玩家權限'}）**`,
      ...lines,
      `\`${prefix} help\` — 顯示目前已勾選的指令`,
    ].join('\n');
  }

  private enabledCommand(row: DiscordIntegrationRow, command: string, accessLevel: 'player' | 'admin'): { descriptor: DiscordCommandDescriptor; available: boolean; reason: string } | null {
    const aliases: Record<string, string> = { list: 'players', 'save-all': 'save' };
    const normalized = aliases[command] ?? command;
    const analysis = analyzeDiscordCommands(row.instanceDirectory, row.instanceCommand, row.instanceCoreType, parsedDetectedCommands(row));
    const descriptor = analysis.commands.find((entry) =>
      entry.key === normalized || entry.detectedCommand?.toLowerCase() === normalized.toLowerCase());
    if (!descriptor) return null;
    let stored: unknown = null;
    if (row.enabledCommandsJson !== null) {
      try { stored = JSON.parse(row.enabledCommandsJson); } catch { stored = null; }
    }
    const enabled = new Set(normalizeEnabledDiscordCommands(stored, analysis, row.enabledCommandsJson === null));
    const playerEnabled = this.playerCommandSet(row, analysis, enabled);
    const globallyEnabled = descriptor.available && enabled.has(descriptor.key);
    const permitted = accessLevel === 'admin' || playerEnabled.has(descriptor.key);
    return {
      descriptor,
      available: globallyEnabled && permitted,
      reason: !descriptor.available
        ? descriptor.reason
        : !enabled.has(descriptor.key)
          ? '此指令尚未在面板勾選啟用'
          : accessLevel === 'player' && !playerEnabled.has(descriptor.key)
            ? '此指令未開放給玩家權限身分組'
            : '可使用',
    };
  }

  private async handleGatewayMessage(route: GatewayRoute, token: string, message: GatewayMessage): Promise<void> {
    const row = integrationRow(route.row.instanceId);
    if (!row || !row.botEnabled || !row.botChannelId) return;
    if (message.author?.bot || message.webhook_id) return;
    const content = this.messageContent(message);
    if (!content) return;
    const author = this.messageAuthor(message);
    const prefix = row.commandPrefix || '!bp';

    const lowerContent = content.toLowerCase();
    const lowerPrefix = prefix.toLowerCase();
    if (lowerContent === lowerPrefix || lowerContent.startsWith(`${lowerPrefix} `)) {
      if (!row.allowRemoteCommands) return;
      const accessLevel = this.commandAccessLevel(row, message);
      if (accessLevel === 'none') {
        await sendBotMessage(token, row.botChannelId, `⛔ **${safeLabel(author)}** 沒有權限操作 **${safeLabel(row.instanceName)}**。`);
        audit(null, 'discord.command.denied', 'instance', String(row.instanceId), { discordUserId: message.author?.id ?? null, command: oneLine(content, 120) });
        return;
      }
      if (!this.actions) throw new Error('Discord Bot 動作尚未初始化');
      const commandLine = content.slice(prefix.length).trim();
      const parts = commandLine.split(/\s+/).filter(Boolean);
      const normalized = (parts.shift() || 'help').toLowerCase();
      const args = parts;
      let response: string;
      try {
        const access = normalized === 'help' ? null : this.enabledCommand(row, normalized, accessLevel);
        if (normalized !== 'help') {
          if (!access) {
            response = `❓ 不支援的指令：\`${safeLabel(normalized)}\`\n${this.helpText(row, accessLevel)}`;
            await sendBotMessage(token, row.botChannelId, response);
            return;
          }
          if (!access.available) {
            response = `⛔ 指令 \`${prefix} ${safeLabel(normalized)}\` 無法使用：${safeLabel(access.reason)}`;
            await sendBotMessage(token, row.botChannelId, response);
            return;
          }
        }
        if (normalized === 'status') response = await this.actions.status(row.instanceId);
        else if (normalized === 'players' || normalized === 'list') response = await this.actions.players(row.instanceId);
        else if (normalized === 'tps') response = formatTpsMessage(row.instanceName, await this.actions.tps(row.instanceId));
        else if (normalized === 'start') response = await this.actions.start(row.instanceId);
        else if (normalized === 'stop') response = await this.actions.stop(row.instanceId);
        else if (normalized === 'restart') response = await this.actions.restart(row.instanceId);
        else if (normalized === 'backup') response = await this.actions.backup(row.instanceId, `${author} (${message.author?.id ?? 'unknown'})`);
        else if (normalized === 'seed') response = await this.actions.seed(row.instanceId);
        else if (normalized === 'save' || normalized === 'save-all') response = await this.actions.save(row.instanceId);
        else if (normalized === 'say') response = await this.actions.say(row.instanceId, args.join(' '));
        else if (normalized === 'weather') response = await this.actions.weather(row.instanceId, args[0] ?? '', args[1]);
        else if (normalized === 'time') response = await this.actions.time(row.instanceId, args[0] ?? '');
        else if (normalized === 'difficulty') response = await this.actions.difficulty(row.instanceId, args[0] ?? '');
        else if (normalized === 'whitelist') response = await this.actions.whitelist(row.instanceId, args[0] ?? 'list', args[1]);
        else if (normalized === 'tp') response = await this.actions.tp(row.instanceId, args);
        else if (access?.descriptor.dynamic && access.descriptor.detectedCommand) response = await this.actions.detected(row.instanceId, access.descriptor.detectedCommand, args);
        else response = this.helpText(row, accessLevel);
        audit(null, `discord.command.${normalized}`, 'instance', String(row.instanceId), { discordUserId: message.author?.id ?? null, channelId: message.channel_id ?? null });
      } catch (error) {
        response = `❌ 指令執行失敗：${oneLine(error instanceof Error ? error.message : String(error), 700)}`;
        audit(null, `discord.command.${normalized}.failed`, 'instance', String(row.instanceId), { discordUserId: message.author?.id ?? null, error: oneLine(response, 700) });
      }
      await sendBotMessage(token, row.botChannelId, response);
      return;
    }

    if (!row.relayDiscordToMinecraft || !this.actions) return;
    try {
      const result = await this.actions.relayChat(row.instanceId, author, content);
      if (result) await sendBotMessage(token, row.botChannelId, result);
    } catch (error) {
      const messageText = oneLine(error instanceof Error ? error.message : String(error), 500);
      db.prepare(`UPDATE discord_integrations SET bot_last_error=?, updated_at=CURRENT_TIMESTAMP WHERE instance_id=?`).run(messageText, row.instanceId);
      await sendBotMessage(token, row.botChannelId, `⚠️ Discord 訊息未送入 **${safeLabel(row.instanceName)}**：${neutralizeMassMentions(messageText)}`);
    }
  }

  onProcessStarted(instanceId: number): void {
    this.activeProcesses.add(instanceId);
    this.readyNotified.delete(instanceId);
    void this.refreshChannelTopic(instanceId, true);
    const row = integrationRow(instanceId);
    if (!row || !eventEnabled(row, 'server-status')) return;
    void this.deliver(instanceId, 'server-status', `🟡 **${safeLabel(row.instanceName)}** 正在啟動 Minecraft 伺服器程序。`)
      .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
  }

  onProcessExited(instanceId: number, code: number | null, signal: NodeJS.Signals | null): void {
    if (!this.activeProcesses.delete(instanceId)) return;
    this.readyNotified.delete(instanceId);
    void this.refreshChannelTopic(instanceId, true);
    const row = integrationRow(instanceId);
    if (!row || !eventEnabled(row, 'server-status')) return;
    const normal = code === 0 || signal === 'SIGTERM';
    const suffix = signal ? `signal=${signal}` : `code=${code ?? 'unknown'}`;
    const message = normal
      ? `🔴 **${safeLabel(row.instanceName)}** Minecraft 伺服器已停止。`
      : `💥 **${safeLabel(row.instanceName)}** Minecraft 伺服器異常結束（${suffix}）。`;
    void this.deliver(instanceId, 'server-status', message)
      .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
  }

  onConsoleLine(instanceId: number, rawLine: string): void {
    // `help`/command discovery can print hundreds of usage lines containing <arguments>.
    // Never interpret those lines as Minecraft player chat or forward them to Discord.
    if (this.isConsoleRelaySuppressed(instanceId)) return;
    const row = integrationRow(instanceId);
    if (!row || !row.enabled || !row.webhookSecret) return;
    const line = consoleMessage(rawLine);
    if (!line || line.startsWith('[BlockPilot]')) return;

    if (!this.readyNotified.has(instanceId) && /\bDone \([^\r\n]+\)!\s*(?:For help|Type "help")?/i.test(line)) {
      this.readyNotified.add(instanceId);
      if (eventEnabled(row, 'server-status')) {
        void this.deliver(instanceId, 'server-status', `✅ **${safeLabel(row.instanceName)}** Minecraft 伺服器已完成啟動。`)
          .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
      }
      return;
    }

    const join = line.match(/(?:^|:\s)([A-Za-z0-9_]{1,16}) joined the game\b/i);
    if (join && eventEnabled(row, 'player-join-leave')) {
      void this.deliver(instanceId, 'player-join-leave', `➡️ **${safeLabel(join[1]!)}** 加入 **${safeLabel(row.instanceName)}**。`)
        .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
      return;
    }

    const leave = line.match(/(?:^|:\s)([A-Za-z0-9_]{1,16}) left the game\b/i);
    if (leave && eventEnabled(row, 'player-join-leave')) {
      void this.deliver(instanceId, 'player-join-leave', `⬅️ **${safeLabel(leave[1]!)}** 離開 **${safeLabel(row.instanceName)}**。`)
        .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
      return;
    }

    const chat = line.match(/^(?:\[[^\]]+\]\s*:\s*)?(?:\[Not Secure\]\s*)?<([A-Za-z0-9_]{1,16})>\s+(.+)$/i);
    if (chat && eventEnabled(row, 'player-chat')) {
      const message = neutralizeMassMentions(compactText(chat[2]!, 1500)).replace(/```/g, "''' ");
      void this.deliver(instanceId, 'player-chat', `💬 **[${safeLabel(row.instanceName)}] ${safeLabel(chat[1]!)}:** ${message}`)
        .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
      return;
    }

    if (eventEnabled(row, 'warning') && /\[(?:WARN|ERR|STDERR)\]|\b(?:warning|error|exception|fatal|failed)\b|警告|錯誤|失敗/i.test(rawLine)) {
      const excerpt = compactText(line.replace(/```/g, "'''"), 1450);
      void this.deliver(instanceId, 'warning', `⚠️ **${safeLabel(row.instanceName)}** 主控台警告／錯誤\n\`\`\`text\n${excerpt}\n\`\`\``)
        .catch((error) => console.warn(`[BlockPilot][Discord] ${error instanceof Error ? error.message : String(error)}`));
    }
  }
}

export const discordBridge = new DiscordBridge();
