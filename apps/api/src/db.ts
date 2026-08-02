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

// v0.1.2 could resolve ./runtime from the workspace directory. Migrate that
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
export const db = new Database(databasePath);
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
`);


function ensureColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

ensureColumn('instances', 'core_type', "TEXT NOT NULL DEFAULT 'custom'");
ensureColumn('instances', 'minecraft_version', 'TEXT');
ensureColumn('instances', 'memory_mb', 'INTEGER');
ensureColumn('instances', 'server_port', 'INTEGER');
ensureColumn('instances', 'auto_backup_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('instances', 'auto_backup_interval_minutes', 'INTEGER NOT NULL DEFAULT 60');
ensureColumn('instances', 'auto_backup_retention', 'INTEGER NOT NULL DEFAULT 24');
ensureColumn('instances', 'auto_backup_last_at_ms', 'INTEGER');
ensureColumn('backups', 'kind', "TEXT NOT NULL DEFAULT 'manual'");
ensureColumn('backups', 'note', 'TEXT');
ensureColumn('backups', 'file_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('backups', 'source_bytes', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('backups', 'manifest_json', 'TEXT');
ensureColumn('users', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'updated_at', 'TEXT');
ensureColumn('users', 'session_duration_minutes', 'INTEGER NOT NULL DEFAULT 720');
ensureColumn('users', 'idle_timeout_minutes', 'INTEGER NOT NULL DEFAULT 30');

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
