/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as tar from 'tar';
import { createWindowsWorldZip, extractWindowsZip, listWindowsZipEntries } from './windows-zip.js';
import { config, projectRoot } from './config.js';
import { db } from './db.js';
import { readBackupStorageDirectory } from './backup-storage.js';

export type BackupMode = 'complete' | 'worlds';
export type BackupCategory = {
  key: 'worlds' | 'plugins' | 'mods' | 'config' | 'logs' | 'server' | 'other';
  label: string;
  files: number;
  bytes: number;
};

export type BackupManifest = {
  mode: BackupMode;
  sourceDirectory: string;
  selectedEntries: string[];
  fileCount: number;
  sourceBytes: number;
  skippedSymlinks: number;
  skippedRuntimeFiles: number;
  skippedRuntimePaths: string[];
  categories: BackupCategory[];
  topLevelEntries: string[];
};

type InstanceRef = { id: number; name: string; directory: string };

type BackupRow = {
  id: number;
  instanceId: number;
  instanceName: string;
  instanceDirectory: string;
  filename: string;
  sizeBytes: number;
  status: string;
  kind: string;
  note: string | null;
  fileCount: number;
  sourceBytes: number;
  manifestJson: string | null;
  errorMessage: string | null;
  createdAt: string;
  storedPath: string | null;
};

const activeBackups = new Set<number>();
const categoryLabels: Record<BackupCategory['key'], string> = {
  worlds: '世界存檔', plugins: '插件', mods: '模組', config: '設定檔', logs: '日誌', server: '核心與伺服器檔案', other: '其他檔案',
};

function configuredLevelName(directory: string) {
  const properties = path.join(directory, 'server.properties');
  if (!fs.existsSync(properties)) return 'world';
  const match = fs.readFileSync(properties, 'utf8').match(/^level-name=(.*)$/m);
  return match?.[1]?.trim() || 'world';
}

/**
 * session.lock is deliberately held by the running Minecraft process.
 * It is not world data and is recreated automatically when the server starts.
 * Excluding it is required for reliable live backups on Windows, where opening
 * an exclusively locked file can abort the whole tar stream.
 */
function isRuntimeOnlyWorldFile(relativePath: string) {
  const normalized = relativePath.replace(/\\/g, '/').toLowerCase();
  const basename = normalized.split('/').filter(Boolean).at(-1) ?? normalized;
  return basename === 'session.lock';
}

export function discoverWorldEntries(directory: string) {
  const resolved = path.resolve(directory);
  const levelName = configuredLevelName(resolved);
  const candidates = [
    levelName,
    `${levelName}_nether`,
    `${levelName}_the_end`,
    'world', 'world_nether', 'world_the_end',
  ];
  const unique = [...new Set(candidates)];
  return unique.filter((entry) => {
    const full = path.resolve(resolved, entry);
    if (full !== resolved && !full.startsWith(`${resolved}${path.sep}`)) return false;
    try { return fs.statSync(full).isDirectory() && !fs.lstatSync(full).isSymbolicLink(); }
    catch { return false; }
  });
}

function worldNames(directory: string) {
  const entries = discoverWorldEntries(directory);
  return new Set(entries.flatMap((name) => [name, name.toLowerCase()]));
}

function classify(relativePath: string, worlds: Set<string>): BackupCategory['key'] {
  const normalized = relativePath.replace(/\\/g, '/');
  const [top = '', ...rest] = normalized.split('/');
  const lowerTop = top.toLowerCase();
  const lowerName = (rest.at(-1) ?? top).toLowerCase();
  if (worlds.has(top) || worlds.has(lowerTop)) return 'worlds';
  if (lowerTop === 'plugins') return 'plugins';
  if (lowerTop === 'mods') return 'mods';
  if (lowerTop === 'config' || lowerTop === 'configs' || lowerTop === 'defaultconfigs'
      || /\.(?:properties|yml|yaml|json|toml|conf|cfg|ini)$/i.test(lowerName)) return 'config';
  if (lowerTop === 'logs' || lowerTop === 'crash-reports') return 'logs';
  if (/\.(?:jar|bat|cmd|sh)$/i.test(lowerName) || ['eula.txt', 'ops.json', 'whitelist.json', 'banned-ips.json', 'banned-players.json'].includes(lowerName)) return 'server';
  return 'other';
}

export function buildBackupManifest(directory: string, mode: BackupMode = 'complete', selectedEntries?: string[]): BackupManifest {
  const resolved = path.resolve(directory);
  const worlds = worldNames(resolved);
  const selections = mode === 'worlds' ? (selectedEntries ?? discoverWorldEntries(resolved)) : ['.'];
  if (mode === 'worlds' && !selections.length) throw new Error('找不到可備份的世界資料夾，請確認 server.properties 的 level-name 與世界檔是否存在');
  const counters = new Map<BackupCategory['key'], { files: number; bytes: number }>();
  const topLevel = new Set<string>();
  let fileCount = 0;
  let sourceBytes = 0;
  let skippedSymlinks = 0;
  let skippedRuntimeFiles = 0;
  const skippedRuntimePaths: string[] = [];

  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const relative = path.relative(resolved, full);
      if (!relative || relative.startsWith('..')) continue;
      topLevel.add(relative.split(path.sep)[0]!);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) { skippedSymlinks += 1; continue; }
      if (stat.isDirectory()) { walk(full); continue; }
      if (!stat.isFile()) continue;
      if (mode === 'worlds' && isRuntimeOnlyWorldFile(relative)) {
        skippedRuntimeFiles += 1;
        if (skippedRuntimePaths.length < 100) skippedRuntimePaths.push(relative.replace(/\\/g, '/'));
        continue;
      }
      const key = mode === 'worlds' ? 'worlds' : classify(relative, worlds);
      const counter = counters.get(key) ?? { files: 0, bytes: 0 };
      counter.files += 1;
      counter.bytes += stat.size;
      counters.set(key, counter);
      fileCount += 1;
      sourceBytes += stat.size;
    }
  };

  if (mode === 'complete') walk(resolved);
  else for (const entry of selections) walk(path.join(resolved, entry));

  const order: BackupCategory['key'][] = ['worlds', 'plugins', 'mods', 'config', 'server', 'logs', 'other'];
  return {
    mode,
    sourceDirectory: resolved,
    selectedEntries: selections,
    fileCount,
    sourceBytes,
    skippedSymlinks,
    skippedRuntimeFiles,
    skippedRuntimePaths,
    categories: order.map((key) => ({ key, label: categoryLabels[key], ...(counters.get(key) ?? { files: 0, bytes: 0 }) })).filter((item) => item.files > 0),
    topLevelEntries: [...topLevel].sort((a, b) => a.localeCompare(b)).slice(0, 100),
  };
}

export function backupStoragePath(instanceId: number, filename: string, storedPath?: string | null) {
  if (storedPath?.trim()) return path.resolve(storedPath);
  return path.join(readBackupStorageDirectory(), String(instanceId), filename);
}

export function isBackupRunning(instanceId: number) { return activeBackups.has(instanceId); }

export async function createBackup(instance: InstanceRef, options: { kind?: string; note?: string; mode?: BackupMode; archiveFormat?: 'tar.gz' | 'zip' } = {}) {
  if (activeBackups.has(instance.id)) throw new Error('此伺服器已有備份工作正在執行');
  activeBackups.add(instance.id);
  try {
    const mode = options.mode ?? 'complete';
    const sourceDirectory = path.resolve(instance.directory);
    if (!fs.existsSync(sourceDirectory) || !fs.statSync(sourceDirectory).isDirectory()) throw new Error('找不到伺服器資料夾');
    const backupDir = path.join(readBackupStorageDirectory(), String(instance.id));
    const resolvedBackupDir = path.resolve(backupDir);
    if (resolvedBackupDir === sourceDirectory || resolvedBackupDir.startsWith(`${sourceDirectory}${path.sep}`)) {
      throw new Error('備份儲存位置不能位於伺服器資料夾內，否則會將備份檔再次打包');
    }
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeName = instance.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const suffix = options.kind === 'pre-restore' ? '-pre-restore' : mode === 'worlds' ? '-worlds' : '-complete';
    const archiveFormat = options.archiveFormat ?? 'tar.gz';
    if (archiveFormat === 'zip' && mode !== 'worlds') throw new Error('ZIP 測試模式目前只支援世界備份');
    const filename = `${safeName}-${stamp}${suffix}.${archiveFormat === 'zip' ? 'zip' : 'tar.gz'}`;
    const full = path.join(backupDir, filename);
    const selectedEntries = mode === 'worlds' ? discoverWorldEntries(sourceDirectory) : ['.'];
    const manifest = buildBackupManifest(sourceDirectory, mode, selectedEntries);
    const row = db.prepare(`INSERT INTO backups
      (instance_id, filename, status, kind, note, file_count, source_bytes, manifest_json, storage_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        instance.id, filename, 'running', options.kind ?? 'manual', options.note ?? null,
        manifest.fileCount, manifest.sourceBytes, JSON.stringify(manifest), full,
      );
    try {
      if (archiveFormat === 'zip') {
        await createWindowsWorldZip(sourceDirectory, selectedEntries, full);
      } else {
        await tar.c({
          gzip: true,
          cwd: sourceDirectory,
          file: full,
          portable: true,
          filter: (entryPath, stat) => {
            const isSymlink = typeof (stat as { isSymbolicLink?: () => boolean }).isSymbolicLink === 'function'
              && (stat as { isSymbolicLink: () => boolean }).isSymbolicLink();
            if (isSymlink) return false;
            if (mode === 'worlds' && isRuntimeOnlyWorldFile(entryPath)) return false;
            return true;
          },
        }, selectedEntries);
      }

      const size = fs.statSync(full).size;
      db.prepare('UPDATE backups SET size_bytes = ?, status = ?, error_message = NULL, manifest_json = ? WHERE id = ?')
        .run(size, 'completed', JSON.stringify(manifest), row.lastInsertRowid);
      return {
        id: Number(row.lastInsertRowid), filename, sizeBytes: size, status: 'completed',
        kind: options.kind ?? 'manual', storagePath: full, manifest,
      };
    } catch (error: any) {
      const message = String(error?.message ?? error ?? '未知備份錯誤').slice(0, 2000);
      db.prepare('UPDATE backups SET status = ?, size_bytes = 0, error_message = ?, manifest_json = ? WHERE id = ?')
        .run('failed', message, JSON.stringify(manifest), row.lastInsertRowid);
      fs.rmSync(full, { force: true });
      throw error;
    }
  } finally {
    activeBackups.delete(instance.id);
  }
}

export function getBackupRow(id: number): BackupRow | undefined {
  return db.prepare(`SELECT b.id, b.instance_id as instanceId, i.name as instanceName,
    i.directory as instanceDirectory, b.filename, b.size_bytes as sizeBytes, b.status,
    b.kind, b.note, b.file_count as fileCount, b.source_bytes as sourceBytes,
    b.manifest_json as manifestJson, b.error_message as errorMessage, b.created_at as createdAt,
    b.storage_path as storedPath
    FROM backups b JOIN instances i ON i.id=b.instance_id WHERE b.id=?`).get(id) as BackupRow | undefined;
}

export function backupResponse(row: BackupRow) {
  let manifest: BackupManifest | null = null;
  try { manifest = row.manifestJson ? JSON.parse(row.manifestJson) as BackupManifest : null; } catch { manifest = null; }
  return {
    id: row.id,
    instanceId: row.instanceId,
    instanceName: row.instanceName,
    filename: row.filename,
    sizeBytes: row.sizeBytes,
    sourceBytes: row.sourceBytes,
    fileCount: row.fileCount,
    status: row.status,
    kind: row.kind,
    note: row.note,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    storagePath: backupStoragePath(row.instanceId, row.filename, row.storedPath),
    manifest,
  };
}

export function deleteBackup(id: number) {
  const row = getBackupRow(id);
  if (!row) return false;
  fs.rmSync(backupStoragePath(row.instanceId, row.filename, row.storedPath), { force: true });
  db.prepare('DELETE FROM backups WHERE id=?').run(id);
  return true;
}

export function pruneScheduledWorldBackups(instanceId: number, retention: number) {
  const keep = Math.max(1, Math.min(100, retention));
  const rows = db.prepare(`SELECT id FROM backups
    WHERE instance_id=? AND kind='scheduled-world' AND status='completed'
    ORDER BY id DESC`).all(instanceId) as Array<{ id: number }>;
  for (const row of rows.slice(keep)) deleteBackup(row.id);
}

async function validateArchive(file: string) {
  let unsafe: string | null = null;

  if (/\.zip$/i.test(file)) {
    const entries = await listWindowsZipEntries(file);
    for (const entry of entries) {
      const normalized = String(entry ?? '').replace(/\\/g, '/');
      const segments = normalized.split('/').filter(Boolean);
      if (!normalized || path.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized) || segments.includes('..')) {
        unsafe = normalized || '(unknown entry)';
        break;
      }
    }
  } else {
    await tar.t({
      file,
      onentry: (entry: any) => {
        const normalized = String(entry.path ?? '').replace(/\\/g, '/');
        const segments = normalized.split('/').filter(Boolean);
        if (path.isAbsolute(normalized) || segments.includes('..') || entry.type === 'SymbolicLink' || entry.type === 'Link') {
          unsafe = normalized || '(unknown entry)';
        }
      },
    });
  }

  if (unsafe) throw new Error(`備份包含不安全的路徑或連結：${unsafe}`);
}

export async function restoreBackup(row: BackupRow) {
  const archive = backupStoragePath(row.instanceId, row.filename, row.storedPath);
  if (!fs.existsSync(archive)) throw new Error('找不到備份壓縮檔');
  if (row.status !== 'completed') throw new Error('只有完成的備份可以還原');
  await validateArchive(archive);

  let manifest: BackupManifest | null = null;
  try { manifest = row.manifestJson ? JSON.parse(row.manifestJson) as BackupManifest : null; } catch { manifest = null; }
  const target = path.resolve(row.instanceDirectory);
  const driveRoot = path.parse(target).root;
  const protectedPaths = [config.dataDir, readBackupStorageDirectory(), os.homedir(), os.tmpdir(), process.env.SystemRoot,
    process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter((value): value is string => Boolean(value));
  const protectedCodePaths = [path.join(projectRoot, 'apps'), path.join(projectRoot, 'docs'),
    path.join(projectRoot, 'scripts'), path.join(projectRoot, 'examples'), path.join(projectRoot, 'node_modules')]
    .map((value) => path.resolve(value));
  const containsProtectedPath = (protectedPath: string) => {
    const normalizedProtected = path.resolve(protectedPath);
    return target === normalizedProtected || normalizedProtected.startsWith(`${target}${path.sep}`);
  };
  const insideProtectedCode = protectedCodePaths.some((protectedPath) =>
    target === protectedPath || target.startsWith(`${protectedPath}${path.sep}`));
  if (target === driveRoot || insideProtectedCode || protectedPaths.some(containsProtectedPath)) {
    throw new Error('基於安全考量，不能還原到磁碟根目錄、系統目錄、面板程式目錄或資料庫目錄');
  }
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('不能還原到符號連結資料夾');
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const staging = `${target}.blockpilot-restore-${token}`;
  const previous = `${target}.blockpilot-previous-${token}`;
  fs.mkdirSync(staging, { recursive: true });

  try {
    if (/\.zip$/i.test(archive)) {
      await extractWindowsZip(archive, staging);
    } else {
      await tar.x({ file: archive, cwd: staging, strict: true, preservePaths: false });
    }
    if (manifest?.mode === 'worlds') {
      const selections = manifest.selectedEntries?.length ? manifest.selectedEntries : manifest.topLevelEntries;
      if (!selections.length) throw new Error('世界備份沒有可還原的地圖資料夾');
      fs.mkdirSync(target, { recursive: true });
      fs.mkdirSync(previous, { recursive: true });
      const moved: string[] = [];
      try {
        for (const entry of selections) {
          const normalized = entry.replace(/\\/g, '/');
          const segments = normalized.split('/').filter(Boolean);
          if (!segments.length || segments.includes('..') || path.isAbsolute(normalized)) throw new Error(`不安全的世界路徑：${entry}`);
          const sourceEntry = path.resolve(staging, entry);
          const targetEntry = path.resolve(target, entry);
          const previousEntry = path.resolve(previous, entry);
          if (!sourceEntry.startsWith(`${path.resolve(staging)}${path.sep}`) || !targetEntry.startsWith(`${target}${path.sep}`)) throw new Error(`世界路徑超出伺服器資料夾：${entry}`);
          if (!fs.existsSync(sourceEntry)) throw new Error(`備份中找不到世界資料夾：${entry}`);
          fs.mkdirSync(path.dirname(previousEntry), { recursive: true });
          fs.mkdirSync(path.dirname(targetEntry), { recursive: true });
          const hadPrevious = fs.existsSync(targetEntry);
          if (hadPrevious) fs.renameSync(targetEntry, previousEntry);
          try {
            fs.renameSync(sourceEntry, targetEntry);
            moved.push(entry);
          } catch (error) {
            if (hadPrevious && fs.existsSync(previousEntry) && !fs.existsSync(targetEntry)) fs.renameSync(previousEntry, targetEntry);
            throw error;
          }
        }
        fs.rmSync(previous, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      } catch (error) {
        for (const entry of moved.reverse()) {
          const targetEntry = path.resolve(target, entry);
          const previousEntry = path.resolve(previous, entry);
          fs.rmSync(targetEntry, { recursive: true, force: true });
          if (fs.existsSync(previousEntry)) {
            fs.mkdirSync(path.dirname(targetEntry), { recursive: true });
            fs.renameSync(previousEntry, targetEntry);
          }
        }
        throw error;
      }
      fs.rmSync(staging, { recursive: true, force: true });
      return;
    }

    if (fs.existsSync(target)) fs.renameSync(target, previous);
    fs.renameSync(staging, target);
    fs.rmSync(previous, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (!fs.existsSync(target) && fs.existsSync(previous)) fs.renameSync(previous, target);
    throw error;
  }
}
