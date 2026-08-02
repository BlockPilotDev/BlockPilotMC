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
import { detectMinecraftLaunch, installMinecraftServer, type InstallServerOptions, type ServerSoftware } from './minecraft-service.js';
import { installLocalMrpack } from './modpack-service.js';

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
  const hasLaunchFiles = logicalFiles.some((name) => /(^|\/)(run|start|launch|server)\.(bat|cmd|sh)$/i.test(name)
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
    if (!hasLaunchFiles) warnings.push('壓縮檔內尚未辨識到可直接啟動的核心；安裝時會依偵測資訊或你指定的核心補全。');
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

const CURSEFORGE_BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';

function isCurseForgeHost(value: URL | string) {
  const hostname = typeof value === 'string' ? new URL(value).hostname : value.hostname;
  return /(^|\.)curseforge\.com$/i.test(hostname) || /(^|\.)forgecdn\.net$/i.test(hostname);
}

function curseForgeTarget(url: URL) {
  if (!/(^|\.)curseforge\.com$/i.test(url.hostname)) return null;
  const match = url.pathname.match(/^\/minecraft\/modpacks\/([^/]+)(?:\/(?:files|download)\/(\d+)|\/files\/all)?\/?$/i);
  if (!match) return null;
  return {
    slug: match[1]!,
    fileId: match[2] ? Number(match[2]) : null,
    projectBase: `/minecraft/modpacks/${match[1]}`,
  };
}

function curseForgeHeaders(referer?: string, accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7') {
  return {
    'User-Agent': CURSEFORGE_BROWSER_UA,
    Accept: accept,
    'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.7,en;q=0.6',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    ...(referer ? { Referer: referer } : {}),
  };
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
    if (total > limit) throw new Error('CurseForge 回應內容過大，無法安全解析');
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function projectIdFromHtml(html: string) {
  const normalized = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&quot;/g, '"');
  const patterns = [
    /["']projectId["']\s*:\s*(\d{4,})/i,
    /["']projectID["']\s*:\s*(\d{4,})/i,
    /["']identifier["']\s*:\s*["'](\d{4,})["']/i,
    /Project\s*ID[^0-9]{0,80}(\d{4,})/i,
  ];
  for (const pattern of patterns) {
    const found = normalized.match(pattern)?.[1];
    if (found) return Number(found);
  }
  return null;
}

async function fetchCurseForgeJson(url: URL, referer?: string) {
  try {
    const response = await fetch(url, {
      headers: curseForgeHeaders(referer, 'application/json,text/plain;q=0.9,*/*;q=0.6'),
      redirect: 'follow',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) return null;
    const text = await responseTextWithLimit(response, 12 * 1024 * 1024);
    return JSON.parse(text) as any;
  } catch { return null; }
}

async function resolveCurseForgeProjectId(url: URL) {
  const target = curseForgeTarget(url);
  if (!target) return null;
  const projectUrl = new URL(target.projectBase, url.origin);
  try {
    const response = await fetch(projectUrl, {
      headers: curseForgeHeaders(url.toString()), redirect: 'follow', signal: AbortSignal.timeout(30_000),
    });
    if (response.ok) {
      const found = projectIdFromHtml(await responseTextWithLimit(response));
      if (found) return found;
    }
  } catch { /* fall through to the public website JSON endpoint */ }

  const search = new URL('/api/v1/mods/search', url.origin);
  search.searchParams.set('gameId', '432');
  search.searchParams.set('slug', target.slug);
  search.searchParams.set('pageSize', '50');
  const payload = await fetchCurseForgeJson(search, projectUrl.toString());
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const exact = rows.find((entry: any) => String(entry?.slug ?? '').toLowerCase() === target.slug.toLowerCase()) ?? rows[0];
  const id = Number(exact?.id ?? exact?.projectId ?? 0);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function chooseCurseForgeServerFile(files: any[]) {
  const direct = files.find((entry) => entry?.isServerPack === true)
    ?? files.find((entry) => /(^|[\s._-])server([\s._-]|$)/i.test(`${entry?.displayName ?? ''} ${entry?.fileName ?? ''}`));
  const linkedId = Number(direct?.id ?? 0);
  if (Number.isInteger(linkedId) && linkedId > 0) return linkedId;
  for (const entry of files) {
    const serverPackId = Number(entry?.serverPackFileId ?? entry?.serverPackFileID ?? 0);
    if (Number.isInteger(serverPackId) && serverPackId > 0) return serverPackId;
  }
  return null;
}

async function curseForgeApiDownloadUrl(pageUrl: URL) {
  const target = curseForgeTarget(pageUrl);
  if (!target) return null;
  const projectId = await resolveCurseForgeProjectId(pageUrl);
  if (!projectId) return null;
  let fileId = target.fileId;
  if (!fileId) {
    const filesUrl = new URL(`/api/v1/mods/${projectId}/files`, pageUrl.origin);
    filesUrl.searchParams.set('pageIndex', '0');
    filesUrl.searchParams.set('pageSize', '50');
    filesUrl.searchParams.set('sort', 'dateCreated');
    filesUrl.searchParams.set('sortDescending', 'true');
    filesUrl.searchParams.set('removeAlphas', 'false');
    const payload = await fetchCurseForgeJson(filesUrl, new URL(target.projectBase, pageUrl.origin).toString());
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    fileId = chooseCurseForgeServerFile(rows);
  }
  if (!fileId) return null;
  return new URL(`/api/v1/mods/${projectId}/files/${fileId}/download`, pageUrl.origin);
}

function curseForgeRestrictedError(status: number, url: URL) {
  return new Error(`CurseForge 阻擋面板直接抓取（HTTP ${status}）。BlockPilot 已嘗試檔案頁與網站下載端點，但 CurseForge 現行下載限制仍拒絕伺服器端請求。請按「在瀏覽器開啟」下載 Server Pack ZIP，再拖曳上傳；原網址：${url.toString()}`);
}

function curseForgeDownloadPage(url: URL) {
  if (!/(^|\.)curseforge\.com$/i.test(url.hostname)) return null;
  const match = url.pathname.match(/^(\/minecraft\/modpacks\/[^/]+)\/files\/(\d+)\/?$/i);
  if (!match) return null;
  const next = new URL(url.toString());
  next.pathname = `${match[1]}/download/${match[2]}`;
  next.search = '';
  return next;
}

function fileNameFromResponse(response: Response, url: URL) {
  const disposition = response.headers.get('content-disposition') ?? '';
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const basic = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  const candidate = utf8 ? decodeURIComponent(utf8) : basic ?? path.basename(url.pathname) ?? 'modpack.zip';
  return sanitizeFileName(candidate);
}

function curseForgeProjectBase(pageUrl: URL) {
  if (!/(^|\.)curseforge\.com$/i.test(pageUrl.hostname)) return null;
  const match = pageUrl.pathname.match(/^(\/minecraft\/modpacks\/[^/]+)/i);
  return match?.[1] ?? null;
}

function directUrlFromHtml(html: string, pageUrl: URL) {
  const normalized = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const matches = normalized.match(/https:\/\/[^"'<>\s]+(?:\.mrpack|\.zip)(?:\?[^"'<>\s]*)?/gi) ?? [];
  const preferred = matches.find((value) => /forgecdn\.net|curseforge\.com|cdn\.modrinth\.com/i.test(value)) ?? matches[0];
  if (preferred) return new URL(preferred, pageUrl);

  const base = curseForgeProjectBase(pageUrl);
  if (base) {
    const serverPackFileId = normalized.match(/["']serverPackFileId["']\s*:\s*(\d+)/i)?.[1];
    if (serverPackFileId) return new URL(`${base}/download/${serverPackFileId}`, pageUrl.origin);

    const objectPatterns = [
      /["']id["']\s*:\s*(\d+)[^{}]{0,700}["']isServerPack["']\s*:\s*true/ig,
      /["']isServerPack["']\s*:\s*true[^{}]{0,700}["']id["']\s*:\s*(\d+)/ig,
    ];
    for (const pattern of objectPatterns) {
      const found = pattern.exec(normalized)?.[1];
      if (found) return new URL(`${base}/download/${found}`, pageUrl.origin);
    }

    const hrefPattern = /href=["']([^"']*\/files\/(\d+)[^"']*)["']/ig;
    for (const match of normalized.matchAll(hrefPattern)) {
      const index = match.index ?? 0;
      const context = normalized.slice(Math.max(0, index - 350), index + match[0].length + 350);
      if (/server\s*pack|server\s*files|伺服器/i.test(context)) return new URL(match[1]!, pageUrl);
    }
  }

  const relative = normalized.match(/href=["']([^"']*\/download\/\d+[^"']*)["']/i)?.[1];
  return relative ? new URL(relative, pageUrl) : null;
}

async function fetchRemoteArchive(initialUrl: string, target: string) {
  let current = await assertSafeRemoteUrl(initialUrl);
  let referer: string | undefined;
  let curseForgeApiAttempted = false;
  const cookies = new Map<string, string>();

  for (let redirect = 0; redirect < 10; redirect += 1) {
    if (!curseForgeApiAttempted && curseForgeTarget(current)) {
      curseForgeApiAttempted = true;
      const apiDownload = await curseForgeApiDownloadUrl(current);
      if (apiDownload) {
        referer = current.toString();
        current = await assertSafeRemoteUrl(apiDownload.toString());
      } else {
        const transformed = curseForgeDownloadPage(current);
        if (transformed) {
          referer = current.toString();
          current = await assertSafeRemoteUrl(transformed.toString());
        }
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10 * 60_000);
    let response: Response;
    try {
      const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
      response = await fetch(current, {
        headers: isCurseForgeHost(current)
          ? { ...curseForgeHeaders(referer, 'application/zip,application/octet-stream,application/json;q=0.9,text/html;q=0.8,*/*;q=0.5'), ...(cookie ? { Cookie: cookie } : {}) }
          : {
            'User-Agent': config.remoteArchiveUserAgent || config.modrinthUserAgent,
            Accept: 'application/zip, application/octet-stream, text/html;q=0.8, */*;q=0.5',
          },
        redirect: 'manual', signal: controller.signal,
      });
    } finally { clearTimeout(timer); }

    const getSetCookie = (response.headers as any).getSetCookie?.bind(response.headers);
    const setCookies: string[] = getSetCookie ? getSetCookie() : response.headers.get('set-cookie') ? [response.headers.get('set-cookie')!] : [];
    for (const raw of setCookies) {
      const pair = raw.split(';', 1)[0] ?? '';
      const separator = pair.indexOf('=');
      if (separator > 0) cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`遠端下載重新導向缺少 Location（HTTP ${response.status}）`);
      referer = current.toString();
      current = await assertSafeRemoteUrl(new URL(location, current).toString());
      continue;
    }

    if (!response.ok || !response.body) {
      if (isCurseForgeHost(current) && [401, 403, 429].includes(response.status)) throw curseForgeRestrictedError(response.status, current);
      throw new Error(`遠端模組包下載失敗：HTTP ${response.status}`);
    }

    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (type.includes('application/json')) {
      const text = await responseTextWithLimit(response, 12 * 1024 * 1024);
      let payload: any = null;
      try { payload = JSON.parse(text); } catch { /* handled below */ }
      const found = payload?.data?.downloadUrl ?? payload?.data?.url ?? payload?.downloadUrl ?? payload?.url ?? (typeof payload?.data === 'string' ? payload.data : null);
      if (typeof found === 'string' && /^https:\/\//i.test(found)) {
        referer = current.toString();
        current = await assertSafeRemoteUrl(found);
        continue;
      }
      throw new Error('遠端服務回傳 JSON，但沒有可用的模組包下載網址');
    }

    if (type.includes('text/html')) {
      const html = await responseTextWithLimit(response);
      const found = directUrlFromHtml(html, current);
      if (!found) {
        if (isCurseForgeHost(current)) throw curseForgeRestrictedError(403, current);
        throw new Error('此網頁沒有可辨識的 Server Pack 下載連結；請改貼直接 .zip／.mrpack 網址或上傳壓縮檔');
      }
      referer = current.toString();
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

function fallbackSelection(analysis: ArchiveImportInfo, options: ArchiveInstallOptions) {
  const requested = options.fallbackCoreType && options.fallbackCoreType !== 'auto' ? options.fallbackCoreType : analysis.loader;
  if (requested === 'quilt') throw new Error('此模組包使用 Quilt Loader，目前尚未支援自動補核心');
  const software = (requested ?? 'auto') as 'auto' | ServerSoftware;
  const minecraftVersion = options.fallbackMinecraftVersion?.trim() || analysis.minecraftVersion || '';
  const loaderVersion = options.fallbackLoaderVersion?.trim() || analysis.loaderVersion || '';
  if (software === 'auto' || !minecraftVersion) {
    throw new Error('壓縮檔沒有可直接啟動的核心；請指定核心類型與 Minecraft 版本後再安裝');
  }
  const version = software === 'forge'
    ? (loaderVersion ? `${minecraftVersion}-${loaderVersion}` : '')
    : software === 'neoforge' ? loaderVersion
      : minecraftVersion;
  if ((software === 'forge' || software === 'neoforge') && !version) throw new Error(`請提供 ${software === 'forge' ? 'Forge' : 'NeoForge'} Loader 版本`);
  return { software, minecraftVersion, loaderVersion, version };
}

async function addFallbackCore(directory: string, analysis: ArchiveImportInfo, options: ArchiveInstallOptions) {
  const selected = fallbackSelection(analysis, options);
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
    let fallback: ReturnType<typeof fallbackSelection> | null = null;
    try {
      launch = detectMinecraftLaunch({ directory, coreType: 'auto', minMemoryMb: options.minMemoryMb, maxMemoryMb: options.maxMemoryMb });
    } catch {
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
