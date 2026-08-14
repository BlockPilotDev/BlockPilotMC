/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { config, envLoaded, envPath } from './config.js';

// Older builds could resolve ./runtime from the workspace directory. Migrate that
// legacy location once so existing instances/backups are not silently lost.
const legacyDataDir = path.join(path.dirname(config.dataDir), 'apps', 'api', 'runtime');
const targetDatabasePath = path.join(config.dataDir, 'blockpilot.sqlite');
const legacyDatabasePath = path.join(legacyDataDir, 'blockpilot.sqlite');
if (!fs.existsSync(targetDatabasePath) && fs.existsSync(legacyDatabasePath)) {
  fs.mkdirSync(path.dirname(config.dataDir), { recursive: true });
  fs.cpSync(legacyDataDir, config.dataDir, { recursive: true });
  console.log(`[bootstrap] migrated legacy runtime data from: ${legacyDataDir}`);
}

fs.mkdirSync(config.dataDir, { recursive: true });
export const databasePath = targetDatabasePath;

function corruptionMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDatabaseCorruption(error: unknown): boolean {
  const message = corruptionMessage(error).toLowerCase();
  return (
    message.includes('database disk image is malformed')
    || message.includes('file is not a database')
    || message.includes('database corruption')
    || message.includes('database malformed')
    || message.includes('sqlite_corrupt')
  );
}

function databaseQuickCheck(candidate: InstanceType<typeof Database>): void {
  const rows = candidate.pragma('quick_check') as Array<Record<string, unknown>>;
  const firstValue = rows[0] ? Object.values(rows[0])[0] : undefined;
  if (firstValue !== 'ok') {
    throw new Error(`SQLite quick_check failed: ${String(firstValue ?? 'unknown result')}`);
  }
}

function safeMove(source: string, destination: string): void {
  if (!fs.existsSync(source)) return;
  try {
    fs.renameSync(source, destination);
  } catch {
    fs.copyFileSync(source, destination);
    fs.rmSync(source, { force: true });
  }
}

function quarantineCorruptDatabase(error: unknown): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const recoveryDir = path.join(config.dataDir, 'recovery', `database-corrupt-${stamp}`);
  fs.mkdirSync(recoveryDir, { recursive: true });

  for (const suffix of ['', '-wal', '-shm']) {
    const source = `${databasePath}${suffix}`;
    const destination = path.join(recoveryDir, `blockpilot.sqlite${suffix}`);
    safeMove(source, destination);
  }

  fs.writeFileSync(
    path.join(recoveryDir, 'RECOVERY_INFO.txt'),
    [
      'BlockPilotMC SQLite automatic corruption recovery',
      `Time: ${new Date().toISOString()}`,
      `Original database: ${databasePath}`,
      `Reason: ${corruptionMessage(error)}`,
      '',
      'The original database and any WAL/SHM sidecars were preserved in this folder.',
      'BlockPilot created a new clean database so the panel could continue starting.',
      'Do not delete this recovery folder until you confirm the new panel is working.',
      '',
    ].join('\n'),
    'utf8',
  );

  return recoveryDir;
}

function openDatabaseWithRecovery(): InstanceType<typeof Database> {
  let candidate: InstanceType<typeof Database> | null = null;

  try {
    candidate = new Database(databasePath);
    databaseQuickCheck(candidate);
    return candidate;
  } catch (error) {
    try {
      candidate?.close();
    } catch {
      // Already failing; continue to recovery.
    }

    if (!isDatabaseCorruption(error)) throw error;

    const recoveryDir = quarantineCorruptDatabase(error);
    console.error(`[BlockPilot][Database] SQLite database is corrupted: ${corruptionMessage(error)}`);
    console.error(`[BlockPilot][Database] Original database preserved at: ${recoveryDir}`);
    console.warn('[BlockPilot][Database] Creating a new clean SQLite database and continuing startup.');

    const clean = new Database(databasePath);
    databaseQuickCheck(clean);
    return clean;
  }
}

export const db = openDatabaseWithRecovery();
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS instances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  directory TEXT NOT NULL UNIQUE,
  command TEXT NOT NULL,
  auto_start INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(instance_id) REFERENCES instances(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  last_active_at_ms INTEGER NOT NULL,
  idle_timeout_minutes INTEGER NOT NULL,
  revoked_at_ms INTEGER,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions(expires_at_ms);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS panel_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS discord_integrations (
  instance_id INTEGER PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  webhook_secret TEXT,
  display_name TEXT NOT NULL DEFAULT 'BlockPilotMC',
  notify_server_status INTEGER NOT NULL DEFAULT 1,
  notify_player_join_leave INTEGER NOT NULL DEFAULT 1,
  notify_player_chat INTEGER NOT NULL DEFAULT 1,
  notify_warnings INTEGER NOT NULL DEFAULT 0,
  bot_enabled INTEGER NOT NULL DEFAULT 0,
  bot_token_secret TEXT,
  bot_guild_id TEXT NOT NULL DEFAULT '',
  bot_channel_id TEXT NOT NULL DEFAULT '',
  relay_discord_to_minecraft INTEGER NOT NULL DEFAULT 0,
  allow_remote_commands INTEGER NOT NULL DEFAULT 0,
  command_prefix TEXT NOT NULL DEFAULT '!bp',
  allowed_role_ids TEXT NOT NULL DEFAULT '',
  player_role_ids TEXT NOT NULL DEFAULT '',
  admin_role_ids TEXT NOT NULL DEFAULT '',
  allowed_user_ids TEXT NOT NULL DEFAULT '',
  enabled_commands_json TEXT,
  player_commands_json TEXT,
  permission_model_version INTEGER NOT NULL DEFAULT 1,
  detected_commands_json TEXT,
  command_analysis_at TEXT,
  command_defaults_version INTEGER NOT NULL DEFAULT 0,
  channel_topic_enabled INTEGER NOT NULL DEFAULT 0,
  channel_topic_interval_seconds INTEGER NOT NULL DEFAULT 30,
  channel_topic_last_updated_at TEXT,
  channel_topic_last_error TEXT,
  bot_state TEXT NOT NULL DEFAULT 'disabled',
  bot_user_tag TEXT,
  bot_last_connected_at TEXT,
  bot_last_error TEXT,
  last_sent_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(instance_id) REFERENCES instances(id) ON DELETE CASCADE
);
`);


function ensureColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

ensureColumn('instances', 'core_type', "TEXT NOT NULL DEFAULT 'custom'");
ensureColumn('instances', 'minecraft_version', 'TEXT');
ensureColumn('instances', 'memory_mb', 'INTEGER');
ensureColumn('instances', 'server_port', 'INTEGER');
ensureColumn('instances', 'input_encoding', "TEXT NOT NULL DEFAULT 'utf8'");
ensureColumn('instances', 'output_encoding', "TEXT NOT NULL DEFAULT 'utf8'");
db.prepare(`UPDATE instances SET input_encoding='utf8' WHERE input_encoding NOT IN ('utf8','utf16','gbk','gb2312','gb18030','big5','big5hkscs','shift_jis')`).run();
db.prepare(`UPDATE instances SET output_encoding='utf8' WHERE output_encoding NOT IN ('utf8','utf16','gbk','gb2312','gb18030','big5','big5hkscs','shift_jis')`).run();
ensureColumn('instances', 'auto_backup_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('instances', 'auto_backup_interval_minutes', 'INTEGER NOT NULL DEFAULT 60');
ensureColumn('instances', 'auto_backup_retention', 'INTEGER NOT NULL DEFAULT 24');
ensureColumn('instances', 'auto_backup_last_at_ms', 'INTEGER');
ensureColumn('backups', 'kind', "TEXT NOT NULL DEFAULT 'manual'");
ensureColumn('backups', 'note', 'TEXT');
ensureColumn('backups', 'file_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('backups', 'source_bytes', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('backups', 'manifest_json', 'TEXT');
ensureColumn('backups', 'error_message', 'TEXT');
ensureColumn('backups', 'storage_path', 'TEXT');
ensureColumn('users', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'updated_at', 'TEXT');
ensureColumn('users', 'session_duration_minutes', 'INTEGER NOT NULL DEFAULT 720');
ensureColumn('users', 'idle_timeout_minutes', 'INTEGER NOT NULL DEFAULT 30');
ensureColumn('discord_integrations', 'bot_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('discord_integrations', 'bot_token_secret', 'TEXT');
ensureColumn('discord_integrations', 'bot_guild_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_integrations', 'bot_channel_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_integrations', 'relay_discord_to_minecraft', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('discord_integrations', 'allow_remote_commands', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('discord_integrations', 'command_prefix', "TEXT NOT NULL DEFAULT '!bp'");
ensureColumn('discord_integrations', 'allowed_role_ids', "TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_integrations', 'player_role_ids', "TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_integrations', 'admin_role_ids', "TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_integrations', 'allowed_user_ids', "TEXT NOT NULL DEFAULT ''");
ensureColumn('discord_integrations', 'enabled_commands_json', 'TEXT');
ensureColumn('discord_integrations', 'player_commands_json', 'TEXT');
ensureColumn('discord_integrations', 'permission_model_version', 'INTEGER NOT NULL DEFAULT 0');

// 舊 allowed_role_ids 原本就是完整管理權限，因此只遷移到管理員身分組一次。
db.prepare(`UPDATE discord_integrations
  SET admin_role_ids=allowed_role_ids, permission_model_version=1
  WHERE permission_model_version < 1`).run();
ensureColumn('discord_integrations', 'detected_commands_json', 'TEXT');
ensureColumn('discord_integrations', 'command_analysis_at', 'TEXT');
ensureColumn('discord_integrations', 'command_defaults_version', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('discord_integrations', 'channel_topic_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('discord_integrations', 'channel_topic_interval_seconds', 'INTEGER NOT NULL DEFAULT 30');
ensureColumn('discord_integrations', 'channel_topic_last_updated_at', 'TEXT');
ensureColumn('discord_integrations', 'channel_topic_last_error', 'TEXT');
ensureColumn('discord_integrations', 'bot_state', "TEXT NOT NULL DEFAULT 'disabled'");
ensureColumn('discord_integrations', 'bot_user_tag', 'TEXT');
ensureColumn('discord_integrations', 'bot_last_connected_at', 'TEXT');
ensureColumn('discord_integrations', 'bot_last_error', 'TEXT');

// v1.0.5 adds TP to the recommended default command set. Apply it once to
// existing Discord command selections without re-enabling it after an administrator later disables it.
for (const row of db.prepare('SELECT instance_id, enabled_commands_json FROM discord_integrations WHERE command_defaults_version < 1').all() as Array<{ instance_id: number; enabled_commands_json: string | null }>) {
  let updated = row.enabled_commands_json;
  if (updated) {
    try {
      const commands = JSON.parse(updated);
      if (Array.isArray(commands) && !commands.includes('tp')) updated = JSON.stringify([...commands, 'tp']);
    } catch { /* Preserve malformed legacy data; normal settings validation will repair it when saved. */ }
  }
  db.prepare('UPDATE discord_integrations SET enabled_commands_json=?, command_defaults_version=1 WHERE instance_id=?').run(updated, row.instance_id);
}

// Remove long-expired or revoked sessions so the local database stays compact.
db.prepare('DELETE FROM auth_sessions WHERE expires_at_ms < ? OR (revoked_at_ms IS NOT NULL AND revoked_at_ms < ?)').run(Date.now() - 86_400_000, Date.now() - 86_400_000);

const existing = db.prepare('SELECT id, password_hash FROM users WHERE username = ? COLLATE NOCASE').get(config.adminUsername) as
  | { id: number; password_hash: string }
  | undefined;

if (!existing) {
  // 首次建立管理員時拒絕空白、過短或範例密碼，避免公開部署沿用可預測憑證。
  // 建議先執行 npm run setup-env；既有管理員不受此檢查影響。
  const knownPlaceholder = /^(12345678|password|admin|change-this-immediately|ChangeThisPassword_2026|replace-with-a-long-random-password)$/i;
  if (config.adminPassword.length < 12 || knownPlaceholder.test(config.adminPassword)) {
    throw new Error('尚未設定安全的初始管理員密碼。請先執行 npm run setup-env，或在 .env 設定至少 12 個字元的 ADMIN_PASSWORD。');
  }
  const hash = bcrypt.hashSync(config.adminPassword, 12);
  db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run(config.adminUsername, hash, 'admin');
  console.log(`[bootstrap] created admin user: ${config.adminUsername}`);
} else {
  // ADMIN_PASSWORD 僅用於第一次建立管理員。之後密碼以 SQLite 內的 bcrypt 雜湊為準，
  // 避免管理員在介面修改密碼後，面板重新啟動又被舊 .env 密碼覆寫。
  // 忘記密碼時請使用 scripts/reset-admin.mjs 明確重設並撤銷既有工作階段。
  db.prepare('UPDATE users SET username = ?, role = ? WHERE id = ?')
    .run(config.adminUsername, 'admin', existing.id);
  console.log(`[bootstrap] existing admin account preserved: ${config.adminUsername}`);
}

console.log(`[bootstrap] env file: ${envLoaded ? envPath : 'NOT FOUND (using defaults)'}`);
console.log(`[bootstrap] database: ${databasePath}`);
console.log(`[bootstrap] configured admin: ${config.adminUsername}`);

export function audit(userId: number | null, action: string, targetType?: string, targetId?: string, detail?: unknown) {
  db.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, detail)
              VALUES (?, ?, ?, ?, ?)`)
    .run(userId, action, targetType ?? null, targetId ?? null, detail ? JSON.stringify(detail) : null);
}
