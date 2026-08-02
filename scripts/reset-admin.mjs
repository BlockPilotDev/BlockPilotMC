/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此工具腳本用於安裝、檢查、封裝或維護工作。
 * 維護原則：命令副作用、檔案修改範圍與失敗處理必須以註解標示。
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

const projectRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const envPath = path.join(projectRoot, '.env');
dotenv.config({ path: envPath, override: true });

const username = String(process.argv[2] || process.env.ADMIN_USERNAME || 'admin').trim();
const password = String(process.argv[3] || process.env.ADMIN_PASSWORD || '');
if (!username) {
  console.error('[BlockPilot] 管理員帳號不可為空。');
  process.exit(1);
}
if (password.length < 12) {
  console.error('[BlockPilot] 管理員密碼至少需要 12 個字元。');
  process.exit(1);
}

const dataDir = path.join(projectRoot, 'runtime');
fs.mkdirSync(dataDir, { recursive: true });
const databasePath = path.join(dataDir, 'blockpilot.sqlite');
const db = new Database(databasePath);

db.exec(`CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);

const existing = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username);
const hash = bcrypt.hashSync(password, 12);
if (existing) {
  db.prepare('UPDATE users SET username = ?, password_hash = ?, role = ? WHERE id = ?')
    .run(username, hash, 'admin', existing.id);
} else {
  db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run(username, hash, 'admin');
}
db.close();

console.log('[BlockPilot] 管理員帳密已重設。');
console.log(`[BlockPilot] 帳號：${username}`);
console.log(`[BlockPilot] 資料庫：${databasePath}`);
