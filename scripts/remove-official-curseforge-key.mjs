/**
 * SPDX-License-Identifier: Apache-2.0
 * Fork / derivative release helper.
 *
 * Removes the original BlockPilotMC CurseForge credential from runtime SQLite.
 * Derivative projects must then configure their own CurseForge API Key.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const projectRoot = path.resolve(import.meta.dirname, '..');
const dbPath = path.join(projectRoot, 'runtime', 'blockpilot.sqlite');

if (!fs.existsSync(dbPath)) {
  console.log('[BlockPilot] runtime/blockpilot.sqlite 不存在；沒有官方 CurseForge Key 需要移除。');
  process.exit(0);
}

const db = new Database(dbPath);
try {
  const result = db.prepare(`DELETE FROM panel_settings WHERE key='curseforge_api_key_secret'`).run();
  console.log(`[BlockPilot] 已移除官方 CurseForge API Key (${result.changes} 筆)。`);
  console.log('[BlockPilot] 衍生專案必須自行申請並配置自己的 CurseForge API Key。');
} finally {
  db.close();
}
