/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { inflateRawSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { config } from './config.js';
import { detectMinecraftLaunch, getCompatibleCoreVersions, installMinecraftServer, type InstallServerOptions, type ServerSoftware } from './minecraft-service.js';
import { installLocalMrpack } from './modpack-service.js';
import {
  getCurseForgeDownloadUrl, getCurseForgeFile, getCurseForgeFiles,
  searchCurseForgeProjects, CURSEFORGE_MODPACK_CLASS_ID,
} from './curseforge-service.js';

const IMPORT_ROOT = path.join(config.dataDir, 'modpack-imports');
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_HTML_BYTES = 6 * 1024 * 1024;
const IMPORT_TTL_MS = 2 * 60 * 60 * 1000;

export type ArchiveImportKind = 'mrpack' | 'server-pack' | 'curseforge-export' | 'unknown-zip';

export type ArchiveImportInfo = {
  token: string;
  source: 'upload' | 'url';
  sourceUrl: string | null;
  fileName: string;
  sizeBytes: number;
  kind: ArchiveImportKind;
  packName: string;
  minecraftVersion: string | null;
  loader: 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt' | null;
  loaderVersion: string | null;
  installable: boolean;
  fileCount: number;
  warnings: string[];
  expiresAt: string;
};

export type ArchiveInstallOptions = Omit<InstallServerOptions, 'software' | 'version'> & {
  token: string;
  fallbackCoreType?: 'auto' | 'vanilla' | 'fabric' | 'forge' | 'neoforge';
  fallbackMinecraftVersion?: string;
  fallbackLoaderVersion?: string;
  /** CurseForge Server Packs should run the author's start script instead of installing a replacement core. */
  allowFallbackCore?: boolean;
  includeOptionalFiles?: boolean;
};


type StoredImport = {
  createdAt: number;
  archivePath: string;
  analysis: ArchiveImportInfo;
};

type ZipEntry = {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  externalAttributes: number;
};

type CurseManifest = {
  name?: string;
  version?: string;
  minecraft?: {
    version?: string;
    modLoaders?: Array<{ id?: string; primary?: boolean }>;
  };
  files?: Array<{ projectID?: number; fileID?: number; required?: boolean }>;
};

function ensureRoot() {
  fs.mkdirSync(IMPORT_ROOT, { recursive: true });
}

function metadataPath(token: string) { return path.join(IMPORT_ROOT, `${token}.json`); }
function archivePath(token: string) { return path.join(IMPORT_ROOT, `${token}.archive`); }

function safeToken(value: string) {
  if (!/^[a-f0-9-]{36}$/i.test(value)) throw new Error('模組包匯入憑證格式不正確');
  return value;
}

function cleanupExpiredImports() {
  ensureRoot();
  const now = Date.now();
  for (const name of fs.readdirSync(IMPORT_ROOT)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(IMPORT_ROOT, name);
    try {
      const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as StoredImport;
      if (!Number.isFinite(stored.createdAt) || now - stored.createdAt <= IMPORT_TTL_MS) continue;
      fs.rmSync(stored.archivePath, { force: true });
      fs.rmSync(file, { force: true });
    } catch {
      fs.rmSync(file, { force: true });
    }
  }
}

function saveStoredImport(stored: StoredImport) {
  fs.writeFileSync(metadataPath(stored.analysis.token), JSON.stringify(stored, null, 2), 'utf8');
}

function loadStoredImport(tokenValue: string) {
  cleanupExpiredImports();
  const token = safeToken(tokenValue);
  const file = metadataPath(token);
  if (!fs.existsSync(file)) throw new Error('模組包暫存檔不存在或已逾期，請重新上傳或抓取');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as StoredImport;
  if (Date.now() - stored.createdAt > IMPORT_TTL_MS || !fs.existsSync(stored.archivePath)) {
    fs.rmSync(stored.archivePath, { force: true });
    fs.rmSync(file, { force: true });
    throw new Error('模組包暫存檔已逾期，請重新上傳或抓取');
  }
  return stored;
}

function consumeStoredImport(stored: StoredImport) {
  fs.rmSync(stored.archivePath, { force: true });
  fs.rmSync(metadataPath(stored.analysis.token), { force: true });
}

export function discardArchiveImport(tokenValue: string) {
  const token = safeToken(tokenValue);
  fs.rmSync(archivePath(token), { force: true });
  fs.rmSync(metadataPath(token), { force: true });
}

function readFileRange(file: string, offset: number, length: number) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) throw new Error('ZIP 讀取範圍不正確');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(length);
    let read = 0;
    while (read < length) {
      const amount = fs.readSync(fd, buffer, read, length - read, offset + read);
      if (!amount) throw new Error('ZIP 檔案內容提前結束');
      read += amount;
    }
    return buffer;
  } finally { fs.closeSync(fd); }
}

function findEndOfCentralDirectory(buffer: Buffer) {
  for (let offset = buffer.length - 22; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error('壓縮檔缺少 ZIP 中央目錄');
}

function zipEntries(file: string): ZipEntry[] {
  const size = fs.statSync(file).size;
  const tailSize = Math.min(size, 65_557);
  if (tailSize < 22) throw new Error('ZIP 檔案過小或已損毀');
  const tailOffset = size - tailSize;
  const tail = readFileRange(file, tailOffset, tailSize);
  const eocd = findEndOfCentralDirectory(tail);
  const total = tail.readUInt16LE(eocd + 10);
  const centralSize = tail.readUInt32LE(eocd + 12);
  const centralOffset = tail.readUInt32LE(eocd + 16);
  if (total === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('目前不支援 ZIP64 模組包');
  if (centralOffset + centralSize > size) throw new Error('ZIP 中央目錄超出檔案範圍');
  const central = readFileRange(file, centralOffset, centralSize);
  const result: ZipEntry[] = [];
  let cursor = 0;
  for (let index = 0; index < total; index += 1) {
    if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== 0x02014b50) throw new Error('ZIP 中央目錄損毀');
    const flags = central.readUInt16LE(cursor + 8);
    const method = central.readUInt16LE(cursor + 10);
    const compressedSize = central.readUInt32LE(cursor + 20);
    const uncompressedSize = central.readUInt32LE(cursor + 24);
    const nameLength = central.readUInt16LE(cursor + 28);
    const extraLength = central.readUInt16LE(cursor + 30);
    const commentLength = central.readUInt16LE(cursor + 32);
    const externalAttributes = central.readUInt32LE(cursor + 38);
    const localOffset = central.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > central.length) throw new Error('ZIP 檔名資料損毀');
    const name = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8').replace(/\\/g, '/');
    result.push({ name, method, flags, compressedSize, uncompressedSize, localOffset, externalAttributes });
    cursor = end;
  }
  return result;
}

function zipEntryBuffer(file: string, entry: ZipEntry) {
  if (entry.flags & 0x1) throw new Error(`壓縮檔包含加密項目：${entry.name}`);
  if (entry.uncompressedSize > 512 * 1024 * 1024) throw new Error(`壓縮檔單一檔案過大：${entry.name}`);
  const header = readFileRange(file, entry.localOffset, 30);
  if (header.readUInt32LE(0) !== 0x04034b50) throw new Error(`ZIP 本機檔頭損毀：${entry.name}`);
  const nameLength = header.readUInt16LE(26);
  const extraLength = header.readUInt16LE(28);
  const dataStart = entry.localOffset + 30 + nameLength + extraLength;
  const compressed = readFileRange(file, dataStart, entry.compressedSize);
  const value = entry.method === 0 ? compressed
    : entry.method === 8 ? inflateRawSync(compressed, { maxOutputLength: 512 * 1024 * 1024 })
      : (() => { throw new Error(`ZIP 使用不支援的壓縮方法 ${entry.method}`); })();
  if (value.length !== entry.uncompressedSize) throw new Error(`ZIP 解壓縮大小不符：${entry.name}`);
  return value;
}

function commonRoot(entries: ZipEntry[]) {
  const files = entries.filter((entry) => entry.name && !entry.name.endsWith('/'));
  if (!files.length) return '';
  const first = files[0]!.name.split('/')[0]!;
  return files.every((entry) => entry.name.startsWith(`${first}/`)) ? `${first}/` : '';
}

function logicalName(entry: ZipEntry, prefix: string) {
  return prefix && entry.name.startsWith(prefix) ? entry.name.slice(prefix.length) : entry.name;
}

function safeRelative(value: string) {
  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) throw new Error(`壓縮檔包含不安全路徑：${value}`);
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error(`壓縮檔包含不安全路徑：${value}`);
  return segments.join(path.sep);
}

function safeTarget(root: string, relative: string) {
  const target = path.resolve(root, safeRelative(relative));
  const base = path.resolve(root);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error(`壓縮檔路徑超出伺服器資料夾：${relative}`);
  return target;
}

function isSymlinkEntry(entry: ZipEntry) {
  const unixMode = (entry.externalAttributes >>> 16) & 0xffff;
  return (unixMode & 0o170000) === 0o120000;
}

function parseJsonEntry<T>(archiveFile: string, entry: ZipEntry | undefined): T | null {
  if (!entry) return null;
  try { return JSON.parse(zipEntryBuffer(archiveFile, entry).toString('utf8')) as T; }
  catch { return null; }
}

function loaderFromManifest(manifest: CurseManifest | null) {
  const loaderId = manifest?.minecraft?.modLoaders?.find((entry) => entry.primary)?.id
    ?? manifest?.minecraft?.modLoaders?.[0]?.id
    ?? '';
  const lower = loaderId.toLowerCase();
  const pair = loaderId.includes('-') ? loaderId.split(/-(.+)/) : [loaderId, ''];
  if (lower.startsWith('neoforge-')) return { loader: 'neoforge' as const, loaderVersion: pair[1] || null };
  if (lower.startsWith('fabric-')) return { loader: 'fabric' as const, loaderVersion: pair[1] || null };
  if (lower.startsWith('forge-')) return { loader: 'forge' as const, loaderVersion: pair[1] || null };
  if (lower.startsWith('quilt-')) return { loader: 'quilt' as const, loaderVersion: pair[1] || null };
  return { loader: manifest?.minecraft?.version ? 'vanilla' as const : null, loaderVersion: null };
}

function analyzeArchiveFile(token: string, source: 'upload' | 'url', sourceUrl: string | null, fileName: string, target: string): ArchiveImportInfo {
  const stat = fs.statSync(target);
  if (stat.size <= 0) throw new Error('模組包壓縮檔是空的');
  if (stat.size > MAX_ARCHIVE_BYTES) throw new Error('模組包壓縮檔超過 2 GB 安全上限');
  const entries = zipEntries(target);
  let expandedBytes = 0;
  for (const entry of entries) {
    if (!entry.name || entry.name.endsWith('/')) continue;
    safeRelative(entry.name);
    if (entry.flags & 0x1) throw new Error(`壓縮檔包含加密項目：${entry.name}`);
    if (![0, 8].includes(entry.method)) throw new Error(`ZIP 使用不支援的壓縮方法 ${entry.method}：${entry.name}`);
    if (isSymlinkEntry(entry)) throw new Error(`壓縮檔包含符號連結：${entry.name}`);
    if (entry.uncompressedSize > 512 * 1024 * 1024) throw new Error(`壓縮檔單一檔案過大：${entry.name}`);
    expandedBytes += entry.uncompressedSize;
    if (expandedBytes > 8 * 1024 * 1024 * 1024) throw new Error('模組包解壓縮後超過 8 GB 安全上限');
  }
  const prefix = commonRoot(entries);
  const byLogical = new Map(entries.map((entry) => [logicalName(entry, prefix).toLowerCase(), entry]));
  const mrpackEntry = byLogical.get('modrinth.index.json');
  const manifestEntry = byLogical.get('manifest.json');
  const manifest = parseJsonEntry<CurseManifest>(target, manifestEntry);
  const loader = loaderFromManifest(manifest);
  const logicalFiles = [...byLogical.keys()];
  const hasActualMods = logicalFiles.some((name) => /^mods\/[^/]+\.jar$/i.test(name));
  const hasLaunchFiles = logicalFiles.some((name) => /(^|\/)(?:run|start|launch|server|start[-_]?server|server[-_]?start)\.(bat|cmd|sh)$/i.test(name)
    || /(^|\/)server[^/]*\.jar$/i.test(name)
    || name.includes('/win_args.txt') || name.includes('/unix_args.txt') || name === 'user_jvm_args.txt');
  const hasServerContent = hasActualMods || hasLaunchFiles || logicalFiles.some((name) => name.startsWith('libraries/') || name.startsWith('config/'));
  const warnings: string[] = [];
  let kind: ArchiveImportKind = 'unknown-zip';
  let installable = true;
  let packName = path.basename(fileName).replace(/\.(mrpack|zip)$/i, '') || 'Imported Modpack';
  let minecraftVersion: string | null = manifest?.minecraft?.version ? String(manifest.minecraft.version) : null;
  let detectedLoader = loader.loader;
  let loaderVersion = loader.loaderVersion;

  if (mrpackEntry) {
    kind = 'mrpack';
    const index = parseJsonEntry<any>(target, mrpackEntry);
    packName = String(index?.name ?? packName);
    minecraftVersion = typeof index?.dependencies?.minecraft === 'string' ? index.dependencies.minecraft : minecraftVersion;
    if (index?.dependencies?.neoforge) { detectedLoader = 'neoforge'; loaderVersion = String(index.dependencies.neoforge); }
    else if (index?.dependencies?.forge) { detectedLoader = 'forge'; loaderVersion = String(index.dependencies.forge); }
    else if (index?.dependencies?.['fabric-loader']) { detectedLoader = 'fabric'; loaderVersion = String(index.dependencies['fabric-loader']); }
    else if (index?.dependencies?.['quilt-loader']) { detectedLoader = 'quilt'; loaderVersion = String(index.dependencies['quilt-loader']); }
    else if (minecraftVersion) detectedLoader = 'vanilla';
    if (detectedLoader === 'quilt') {
      installable = false;
      warnings.push('此 MRPACK 使用 Quilt Loader，目前 BlockPilot 尚未支援自動安裝 Quilt 核心。');
    }
  } else if (manifestEntry && !hasServerContent) {
    kind = 'curseforge-export';
    packName = String(manifest?.name ?? packName);
    installable = false;
    warnings.push('這是一般 CurseForge 用戶端匯出包：manifest.json 只保存 Project ID／File ID，沒有實際模組 JAR。');
    warnings.push('請改上傳作者提供的 Server Pack ZIP，或從 CurseForge App 匯出完整伺服器檔案。');
  } else {
    kind = hasServerContent ? 'server-pack' : 'unknown-zip';
    packName = String(manifest?.name ?? packName);
    if (!hasLaunchFiles) warnings.push('壓縮檔內尚未辨識到啟動腳本或可直接啟動的核心。');
    if (!minecraftVersion) warnings.push('無法從壓縮檔判斷 Minecraft 版本，請在安裝前手動指定。');
  }

  return {
    token, source, sourceUrl, fileName, sizeBytes: stat.size, kind, packName,
    minecraftVersion, loader: detectedLoader, loaderVersion, installable,
    fileCount: entries.filter((entry) => entry.name && !entry.name.endsWith('/')).length,
    warnings, expiresAt: new Date(Date.now() + IMPORT_TTL_MS).toISOString(),
  };
}

async function writeStreamWithLimit(stream: AsyncIterable<Uint8Array>, target: string) {
  const output = fs.createWriteStream(target, { flags: 'wx' });
  let total = 0;
  try {
    for await (const raw of stream) {
      const chunk = Buffer.from(raw);
      total += chunk.length;
      if (total > MAX_ARCHIVE_BYTES) throw new Error('模組包壓縮檔超過 2 GB 安全上限');
      if (!output.write(chunk)) await new Promise<void>((resolve, reject) => {
        output.once('drain', resolve);
        output.once('error', reject);
      });
    }
    await new Promise<void>((resolve, reject) => {
      output.once('error', reject);
      output.end(resolve);
    });
    return total;
  } catch (error) {
    output.destroy();
    fs.rmSync(target, { force: true });
    throw error;
  }
}

function sanitizeFileName(value: string) {
  return path.basename(value || 'modpack.zip').replace(/[^A-Za-z0-9._()\-\u4e00-\u9fff]+/g, '-').slice(0, 180) || 'modpack.zip';
}

export async function createArchiveImportFromUpload(stream: AsyncIterable<Uint8Array>, originalName: string) {
  cleanupExpiredImports();
  ensureRoot();
  const token = crypto.randomUUID();
  const target = archivePath(token);
  await writeStreamWithLimit(stream, target);
  try {
    const analysis = analyzeArchiveFile(token, 'upload', null, sanitizeFileName(originalName), target);
    saveStoredImport({ createdAt: Date.now(), archivePath: target, analysis });
    return analysis;
  } catch (error) {
    fs.rmSync(target, { force: true });
    throw error;
  }
}

function isPrivateAddress(address: string) {
  if (net.isIPv4(address)) {
    const [first = 0, second = 0] = address.split('.').map(Number);
    return first === 10 || first === 127 || first === 0
      || (first === 169 && second === 254)
      || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && second === 168)
      || (first === 100 && second >= 64 && second <= 127)
      || first >= 224;
  }
  const normalized = address.toLowerCase().split('%')[0]!;
  return normalized === '::' || normalized === '::1' || normalized.startsWith('fe80:')
    || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('ff')
    || normalized.startsWith('2001:db8:') || normalized.startsWith('::ffff:127.')
    || normalized.startsWith('::ffff:10.') || normalized.startsWith('::ffff:192.168.');
}

async function assertSafeRemoteUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error('遠端模組包只允許 HTTPS 網址');
  if (url.username || url.password) throw new Error('遠端網址不能包含帳號密碼');
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) throw new Error('不能從本機或內部網路網址抓取模組包');
  const addresses = await dns.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) throw new Error('遠端網址解析到內部、保留或不安全的 IP 位址');
  return url;
}

function curseForgeTarget(url: URL) {
  if (!/(^|\.)curseforge\.com$/i.test(url.hostname)) return null;
  const match = url.pathname.match(/^\/minecraft\/modpacks\/([^/]+)(?:\/(?:files|download)\/(\d+)|\/files\/all)?\/?$/i);
  if (!match) return null;
  return { slug: match[1]!, fileId: match[2] ? Number(match[2]) : null };
}

async function curseForgeOfficialDownloadUrl(pageUrl: URL) {
  const target = curseForgeTarget(pageUrl);
  if (!target) return null;

  const search = await searchCurseForgeProjects({
    query: '', offset: 0, limit: 5, index: 'relevance',
    classId: CURSEFORGE_MODPACK_CLASS_ID, slug: target.slug,
  });
  const project = search.data.find((entry) => entry.slug.toLowerCase() === target.slug.toLowerCase()) ?? search.data[0];
  if (!project) throw new Error(`CurseForge 官方 API 找不到模組包：${target.slug}`);
  if (project.allowModDistribution === false) {
    throw new Error('此 CurseForge 模組包作者未允許第三方散布，請改由原始 CurseForge 頁面下載後再上傳 Server Pack ZIP');
  }

  let selected = target.fileId ? await getCurseForgeFile(project.id, target.fileId) : null;
  if (!selected) {
    const response = await getCurseForgeFiles(project.id, { pageSize: 50 });
    selected = response.data.find((file) => file.isServerPack === true)
      ?? response.data.find((file) => file.serverPackFileId != null)
      ?? null;
  }
  if (!selected) throw new Error('CurseForge 官方 API 沒有找到可直接安裝的 Server Pack；請選擇有 Server Pack 的版本或手動上傳 ZIP');

  const serverFile = selected.serverPackFileId != null
    ? await getCurseForgeFile(project.id, selected.serverPackFileId)
    : selected;
  if (!serverFile.isServerPack && selected.serverPackFileId == null) {
    throw new Error('所選 CurseForge 檔案不是 Server Pack，且沒有 serverPackFileId；請改選提供 Server Pack 的版本');
  }
  return getCurseForgeDownloadUrl(project.id, serverFile.id);
}

async function responseTextWithLimit(response: Response, limit = MAX_HTML_BYTES) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) throw new Error('遠端回應內容過大，無法安全解析');
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function fileNameFromResponse(response: Response, url: URL) {
  const disposition = response.headers.get('content-disposition') ?? '';
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const basic = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  const candidate = utf8 ? decodeURIComponent(utf8) : basic ?? path.basename(url.pathname) ?? 'modpack.zip';
  return sanitizeFileName(candidate);
}

function directUrlFromHtml(html: string, pageUrl: URL) {
  const normalized = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const matches = normalized.match(/https:\/\/[^"'<>\s]+(?:\.mrpack|\.zip)(?:\?[^"'<>\s]*)?/gi) ?? [];
  const preferred = matches.find((value) => /cdn\.modrinth\.com|forgecdn\.net/i.test(value)) ?? matches[0];
  if (preferred) return new URL(preferred, pageUrl);
  const relative = normalized.match(/href=["']([^"']+\.(?:mrpack|zip)(?:\?[^"']*)?)["']/i)?.[1];
  return relative ? new URL(relative, pageUrl) : null;
}

async function fetchRemoteArchive(initialUrl: string, target: string) {
  let current = await assertSafeRemoteUrl(initialUrl);

  // CurseForge page URLs are resolved exclusively through the approved
  // official Core API. BlockPilot never scrapes CurseForge HTML/API pages.
  if (curseForgeTarget(current)) {
    const officialDownload = await curseForgeOfficialDownloadUrl(current);
    if (!officialDownload) throw new Error('無法由 CurseForge 官方 API 解析此模組包網址');
    current = await assertSafeRemoteUrl(officialDownload);
  }

  for (let redirect = 0; redirect < 10; redirect += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10 * 60_000);
    let response: Response;
    try {
      response = await fetch(current, {
        headers: {
          'User-Agent': config.remoteArchiveUserAgent || config.modrinthUserAgent,
          Accept: 'application/zip, application/octet-stream, application/json;q=0.9, text/html;q=0.8, */*;q=0.5',
        },
        redirect: 'manual', signal: controller.signal,
      });
    } finally { clearTimeout(timer); }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`遠端下載重新導向缺少 Location（HTTP ${response.status}）`);
      current = await assertSafeRemoteUrl(new URL(location, current).toString());
      continue;
    }

    if (!response.ok || !response.body) throw new Error(`遠端模組包下載失敗：HTTP ${response.status}`);

    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (type.includes('application/json')) {
      const text = await responseTextWithLimit(response, 12 * 1024 * 1024);
      let payload: any = null;
      try { payload = JSON.parse(text); } catch { /* handled below */ }
      const found = payload?.data?.downloadUrl ?? payload?.data?.url ?? payload?.downloadUrl ?? payload?.url ?? (typeof payload?.data === 'string' ? payload.data : null);
      if (typeof found === 'string' && /^https:\/\//i.test(found)) {
        current = await assertSafeRemoteUrl(found);
        continue;
      }
      throw new Error('遠端服務回傳 JSON，但沒有可用的模組包下載網址');
    }

    if (type.includes('text/html')) {
      const html = await responseTextWithLimit(response);
      const found = directUrlFromHtml(html, current);
      if (!found) throw new Error('此網頁沒有可辨識的 Server Pack 下載連結；請改貼直接 .zip／.mrpack 網址或上傳壓縮檔');
      current = await assertSafeRemoteUrl(found.toString());
      continue;
    }

    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_ARCHIVE_BYTES) throw new Error('遠端模組包壓縮檔超過 2 GB 安全上限');
    await writeStreamWithLimit(Readable.fromWeb(response.body as any), target);
    return { finalUrl: current.toString(), fileName: fileNameFromResponse(response, current) };
  }
  throw new Error('遠端模組包重新導向次數過多');
}

export async function createArchiveImportFromUrl(sourceUrl: string) {
  cleanupExpiredImports();
  ensureRoot();
  const token = crypto.randomUUID();
  const target = archivePath(token);
  try {
    const downloaded = await fetchRemoteArchive(sourceUrl, target);
    const analysis = analyzeArchiveFile(token, 'url', downloaded.finalUrl, downloaded.fileName, target);
    saveStoredImport({ createdAt: Date.now(), archivePath: target, analysis });
    return analysis;
  } catch (error) {
    fs.rmSync(target, { force: true });
    throw error;
  }
}


function extractServerPack(archiveFile: string, directory: string) {
  const entries = zipEntries(archiveFile);
  const prefix = commonRoot(entries);
  let totalBytes = 0;
  let files = 0;
  for (const entry of entries) {
    if (!entry.name || entry.name.endsWith('/')) continue;
    if (isSymlinkEntry(entry)) throw new Error(`Server Pack 包含符號連結：${entry.name}`);
    const relative = logicalName(entry, prefix);
    if (!relative) continue;
    totalBytes += entry.uncompressedSize;
    if (totalBytes > 8 * 1024 * 1024 * 1024) throw new Error('Server Pack 解壓縮後超過 8 GB 安全上限');
    const target = safeTarget(directory, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, zipEntryBuffer(archiveFile, entry));
    files += 1;
  }
  return files;
}

function mergeServerProperties(directory: string, options: ArchiveInstallOptions) {
  const target = path.join(directory, 'server.properties');
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  const values = new Map<string, string>();
  for (const line of current.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    values.set(trimmed.slice(0, index), trimmed.slice(index + 1));
  }
  values.set('server-port', String(options.serverPort));
  values.set('max-players', String(options.maxPlayers));
  values.set('motd', options.motd.replace(/[\r\n]/g, ' ').slice(0, 120));
  values.set('online-mode', String(options.onlineMode));
  values.set('gamemode', options.gameMode);
  values.set('difficulty', options.difficulty);
  values.set('pvp', String(options.pvp));
  values.set('view-distance', String(options.viewDistance));
  fs.writeFileSync(target, ['# Managed by BlockPilot Minecraft Panel', ...[...values].map(([key, value]) => `${key}=${value}`), ''].join('\n'), 'utf8');
  fs.writeFileSync(path.join(directory, 'eula.txt'), 'eula=true\n', 'utf8');
}

function copyMissing(source: string, target: string) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) copyMissing(from, to);
    else if (!fs.existsSync(to)) fs.copyFileSync(from, to);
  }
}

async function fallbackSelection(analysis: ArchiveImportInfo, options: ArchiveInstallOptions) {
  const requested = options.fallbackCoreType && options.fallbackCoreType !== 'auto' ? options.fallbackCoreType : analysis.loader;
  if (requested === 'quilt') throw new Error('此模組包使用 Quilt Loader，目前尚未支援自動補核心');
  const software = (requested ?? 'auto') as 'auto' | ServerSoftware;
  const minecraftVersion = options.fallbackMinecraftVersion?.trim() || analysis.minecraftVersion || '';
  let loaderVersion = options.fallbackLoaderVersion?.trim() || analysis.loaderVersion || '';
  if (software === 'auto' || !minecraftVersion) {
    throw new Error('壓縮檔沒有可直接啟動的核心，且無法從模組包版本資料判斷 Loader／Minecraft 版本');
  }

  // Forge / NeoForge Server Pack ZIPs commonly omit the loader installer. If the pack/API only
  // tells us Loader + Minecraft version, resolve the latest compatible official loader build.
  // Fabric can also be resolved this way; this keeps CurseForge installation equivalent to the
  // Modrinth .mrpack path where the required runtime is installed before the pack files.
  if (!loaderVersion && (software === 'forge' || software === 'neoforge' || software === 'fabric')) {
    const compatible = await getCompatibleCoreVersions(software, minecraftVersion);
    loaderVersion = compatible[0] ?? '';
  }

  const version = software === 'forge'
    ? (loaderVersion ? `${minecraftVersion}-${loaderVersion}` : '')
    : software === 'neoforge' ? loaderVersion
      : minecraftVersion;
  if ((software === 'forge' || software === 'neoforge') && !version) {
    throw new Error(`找不到 Minecraft ${minecraftVersion} 可用的 ${software === 'forge' ? 'Forge' : 'NeoForge'} 核心版本`);
  }
  return { software, minecraftVersion, loaderVersion, version };
}

async function addFallbackCore(directory: string, analysis: ArchiveImportInfo, options: ArchiveInstallOptions) {
  const selected = await fallbackSelection(analysis, options);
  const temporary = path.join(path.dirname(directory), `.blockpilot-core-${crypto.randomUUID()}`);
  try {
    await installMinecraftServer({
      ...options,
      directory: temporary,
      software: selected.software,
      version: selected.version,
      loaderVersion: selected.software === 'fabric' ? selected.loaderVersion || undefined : undefined,
    });
    copyMissing(temporary, directory);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  return selected;
}


export async function installImportedArchive(options: ArchiveInstallOptions) {
  if (!options.acceptEula) throw new Error('必須同意 Minecraft EULA 才能安裝模組伺服器包');
  const stored = loadStoredImport(options.token);
  if (!stored.analysis.installable) throw new Error(stored.analysis.warnings[0] || '此壓縮檔不能直接安裝');
  const directory = path.resolve(options.directory);
  fs.mkdirSync(directory, { recursive: true });
  const existing = fs.readdirSync(directory).filter((entry) => !['desktop.ini', '.DS_Store'].includes(entry));
  if (existing.length) throw new Error('模組包只能安裝到空白資料夾');
  try {
    if (stored.analysis.kind === 'mrpack') {
      const result = await installLocalMrpack({
        ...options,
        directory,
        includeOptionalFiles: options.includeOptionalFiles ?? false,
        archivePath: stored.archivePath,
        sourceName: stored.analysis.fileName,
      });
      consumeStoredImport(stored);
      return result;
    }
    const extractedFiles = extractServerPack(stored.archivePath, directory);
    let launch;
    let fallback: Awaited<ReturnType<typeof fallbackSelection>> | null = null;
    try {
      launch = detectMinecraftLaunch({ directory, coreType: 'auto', minMemoryMb: options.minMemoryMb, maxMemoryMb: options.maxMemoryMb });
    } catch (error: any) {
      if (options.allowFallbackCore === false) {
        throw new Error(error?.message || 'Server Pack 沒有可辨識的啟動腳本；BlockPilot 不會替 CurseForge Server Pack 自動補核心');
      }
      fallback = await addFallbackCore(directory, stored.analysis, options);
      launch = detectMinecraftLaunch({ directory, coreType: fallback.software, minMemoryMb: options.minMemoryMb, maxMemoryMb: options.maxMemoryMb });
    }
    mergeServerProperties(directory, options);
    const metadata = {
      provider: 'archive-import',
      source: stored.analysis.source,
      sourceUrl: stored.analysis.sourceUrl,
      sourceFile: stored.analysis.fileName,
      packName: stored.analysis.packName,
      minecraftVersion: launch.minecraftVersion ?? fallback?.minecraftVersion ?? stored.analysis.minecraftVersion,
      loader: launch.coreType,
      fallbackCoreVersion: fallback?.version ?? null,
      filesInstalled: extractedFiles,
      installedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(directory, 'blockpilot-modpack.json'), JSON.stringify(metadata, null, 2), 'utf8');
    const installMetadataPath = path.join(directory, 'blockpilot-install.json');
    let installMetadata: Record<string, unknown> = {};
    try { installMetadata = JSON.parse(fs.readFileSync(installMetadataPath, 'utf8')); } catch { /* optional */ }
    fs.writeFileSync(installMetadataPath, JSON.stringify({ ...installMetadata, ...metadata }, null, 2), 'utf8');
    consumeStoredImport(stored);
    return {
      directory,
      command: launch.command,
      coreType: launch.coreType,
      minecraftVersion: metadata.minecraftVersion,
      projectId: 'archive',
      versionId: stored.analysis.token,
      versionNumber: stored.analysis.fileName,
      packName: stored.analysis.packName,
      installedFiles: extractedFiles,
      skippedFiles: 0,
      overrideFiles: extractedFiles,
      provider: 'archive' as const,
    };
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
