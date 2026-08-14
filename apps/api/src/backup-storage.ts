/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 *
 * Central backup storage location management.
 * The configured directory is stored in panel_settings and applies immediately
 * to newly created backups. Existing backups keep their original storage path.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db } from './db.js';

const SETTING_KEY = 'backupStorageDirectory';

export type BackupStorageStatus = {
  backupStorageDirectory: string;
  backupStorageDefaultDirectory: string;
  backupStorageIsDefault: boolean;
  backupStorageExists: boolean;
  backupStorageWritable: boolean;
  backupStorageFreeBytes: number | null;
};

export function defaultBackupStorageDirectory(): string {
  return path.resolve(config.dataDir, 'backups');
}

function readStoredDirectory(): string {
  const row = db.prepare('SELECT value FROM panel_settings WHERE key=?').get(SETTING_KEY) as { value: string } | undefined;
  return row?.value?.trim() ?? '';
}

function writeStoredDirectory(value: string): void {
  db.prepare(`INSERT INTO panel_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`)
    .run(SETTING_KEY, value);
}

export function readBackupStorageDirectory(): string {
  const stored = readStoredDirectory();
  return stored ? path.resolve(stored) : defaultBackupStorageDirectory();
}

function storageFreeBytes(directory: string): number | null {
  try {
    const stat = fs.statfsSync(directory);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return null;
  }
}

function storageWritable(directory: string): boolean {
  try {
    fs.accessSync(directory, fs.constants.W_OK);
    return fs.statSync(directory).isDirectory();
  } catch {
    return false;
  }
}

export function readBackupStorageStatus(): BackupStorageStatus {
  const directory = readBackupStorageDirectory();
  const defaultDirectory = defaultBackupStorageDirectory();
  const exists = fs.existsSync(directory) && fs.statSync(directory).isDirectory();
  return {
    backupStorageDirectory: directory,
    backupStorageDefaultDirectory: defaultDirectory,
    backupStorageIsDefault: path.resolve(directory) === path.resolve(defaultDirectory),
    backupStorageExists: exists,
    backupStorageWritable: exists ? storageWritable(directory) : false,
    backupStorageFreeBytes: exists ? storageFreeBytes(directory) : null,
  };
}

function isWithin(parent: string, child: string): boolean {
  const parentResolved = path.resolve(parent);
  const childResolved = path.resolve(child);
  return childResolved === parentResolved || childResolved.startsWith(`${parentResolved}${path.sep}`);
}

function normalizeRequestedDirectory(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return defaultBackupStorageDirectory();
  if (!path.isAbsolute(trimmed)) throw new Error('備份儲存路徑必須使用完整絕對路徑');
  const resolved = path.resolve(trimmed);
  if (resolved === path.parse(resolved).root) throw new Error('備份儲存路徑不可直接指定磁碟或檔案系統根目錄');
  return resolved;
}

/**
 * Before changing the global root, remember the physical location of legacy
 * backup rows that predate backups.storage_path. This keeps old downloads,
 * restores and deletions working after the administrator changes the root.
 */
function freezeLegacyBackupPaths(previousRoot: string): void {
  const rows = db.prepare(`SELECT id, instance_id as instanceId, filename
                           FROM backups WHERE storage_path IS NULL OR TRIM(storage_path)=''`)
    .all() as Array<{ id: number; instanceId: number; filename: string }>;
  const update = db.prepare('UPDATE backups SET storage_path=? WHERE id=?');
  const transaction = db.transaction(() => {
    for (const row of rows) {
      update.run(path.join(previousRoot, String(row.instanceId), row.filename), row.id);
    }
  });
  transaction();
}

function validateNotInsideServerDirectory(directory: string): void {
  const rows = db.prepare('SELECT id, name, directory FROM instances').all() as Array<{ id: number; name: string; directory: string }>;
  for (const row of rows) {
    const serverDirectory = path.resolve(row.directory);
    if (isWithin(serverDirectory, directory)) {
      throw new Error(`備份儲存路徑不可位於 Minecraft 伺服器資料夾內：${row.name}`);
    }
  }
}

function ensureWritableDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true });
  if (!fs.statSync(directory).isDirectory()) throw new Error('指定的備份儲存路徑不是資料夾');

  const token = `.blockpilot-write-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const probe = path.join(directory, token);
  try {
    fs.writeFileSync(probe, 'BlockPilotMC backup storage write test\n', { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    throw new Error(`指定的備份儲存路徑無法寫入：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try { fs.rmSync(probe, { force: true }); } catch { /* best-effort probe cleanup */ }
  }
}

export function updateBackupStorageDirectory(value: string): BackupStorageStatus {
  const previousRoot = readBackupStorageDirectory();
  const nextRoot = normalizeRequestedDirectory(value);

  validateNotInsideServerDirectory(nextRoot);
  ensureWritableDirectory(nextRoot);
  freezeLegacyBackupPaths(previousRoot);

  const defaultDirectory = defaultBackupStorageDirectory();
  writeStoredDirectory(path.resolve(nextRoot) === path.resolve(defaultDirectory) ? '' : nextRoot);
  return readBackupStorageStatus();
}
