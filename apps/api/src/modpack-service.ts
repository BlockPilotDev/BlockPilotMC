/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import {
  CURSEFORGE_MODPACK_CLASS_ID, curseForgeFileLoaders, curseForgeMinecraftVersions, curseForgeReleaseType,
  getCurseForgeDownloadUrl, getCurseForgeFile, getCurseForgeFiles, getCurseForgeMod, searchCurseForgeProjects,
} from './curseforge-service.js';
import { detectMinecraftLaunch, installMinecraftServer, type InstallServerOptions, type ServerSoftware } from './minecraft-service.js';

const MODRINTH_API = 'https://api.modrinth.com/v2';
const DOWNLOAD_HOSTS = new Set(['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com']);

export type ModpackProvider = 'modrinth' | 'curseforge';

export type ModpackSearchResult = {
  provider: ModpackProvider;
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  follows: number;
  updatedAt: string;
  categories: string[];
  versions: string[];
  serverSide: string;
  projectUrl: string | null;
  distributionAllowed: boolean;
};

export type ModpackVersion = {
  provider: ModpackProvider;
  versionId: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha';
  publishedAt: string;
  downloads: number;
  gameVersions: string[];
  loaders: string[];
  filename: string;
  sizeBytes: number;
  serverPackAvailable?: boolean;
};

export type InstallModpackOptions = Omit<InstallServerOptions, 'software' | 'version'> & {
  projectId: string;
  versionId: string;
  includeOptionalFiles: boolean;
};

type ModrinthVersionFile = {
  hashes: { sha1?: string; sha512?: string };
  url: string;
  filename: string;
  primary?: boolean;
  size?: number;
};

type ModrinthVersionResponse = {
  id: string;
  project_id: string;
  name: string;
  version_number: string;
  version_type: 'release' | 'beta' | 'alpha';
  date_published: string;
  downloads: number;
  game_versions: string[];
  loaders: string[];
  files: ModrinthVersionFile[];
};

type MrpackFile = {
  path: string;
  hashes: { sha1?: string; sha512?: string };
  env?: { client?: 'required' | 'optional' | 'unsupported'; server?: 'required' | 'optional' | 'unsupported' };
  downloads: string[];
  fileSize?: number;
};

type MrpackIndex = {
  formatVersion: number;
  game: string;
  versionId: string;
  name: string;
  summary?: string;
  files: MrpackFile[];
  dependencies: Record<string, string>;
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

async function fetchJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': config.modrinthUserAgent, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Modrinth 回應 HTTP ${response.status}`);
    return await response.json() as T;
  } finally { clearTimeout(timer); }
}

function safeProjectId(value: string) {
  return encodeURIComponent(value.trim());
}

function curseForgeModpackResult(item: any): ModpackSearchResult {
  return {
    provider: 'curseforge',
    projectId: String(item.id),
    slug: item.slug,
    title: item.name,
    description: item.summary ?? '',
    author: item.authors?.map((author: any) => author.name).filter(Boolean).join(', ') || '',
    iconUrl: item.logo?.thumbnailUrl ?? item.logo?.url ?? null,
    downloads: Number(item.downloadCount ?? 0),
    follows: Number(item.thumbsUpCount ?? 0),
    updatedAt: item.dateModified ?? item.dateReleased ?? new Date(0).toISOString(),
    categories: (item.categories ?? []).map((category: any) => category.name ?? category.slug ?? '').filter(Boolean),
    versions: [...new Set<string>(
      (Array.isArray(item.latestFiles) ? item.latestFiles : [])
        .flatMap((file: any): string[] => curseForgeMinecraftVersions(file)),
    )],
    serverSide: 'unknown',
    projectUrl: item.links?.websiteUrl ?? null,
    distributionAllowed: item.allowModDistribution !== false,
  };
}

function parseCurseForgeModpackUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('CurseForge 模組包網址格式不正確'); }
  if (!/(^|\.)curseforge\.com$/i.test(url.hostname)) throw new Error('這不是 CurseForge 網址');
  const match = url.pathname.match(/^\/minecraft\/modpacks\/([^/]+)(?:\/(?:files|download)\/(\d+)|\/files\/all)?\/?$/i);
  if (!match) throw new Error('請貼上 CurseForge Minecraft Modpack 專案頁或 Files／Download 網址');
  return { slug: match[1]!, fileId: match[2] ? Number(match[2]) : null };
}

async function getAllCurseForgeModpackFiles(projectId: string) {
  const files: Awaited<ReturnType<typeof getCurseForgeFiles>>['data'] = [];
  const pageSize = 50;
  let index = 0;
  for (let page = 0; page < 20; page += 1) {
    const response = await getCurseForgeFiles(projectId, { index, pageSize });
    files.push(...response.data);
    const total = Number(response.pagination.totalCount ?? 0);
    if (!response.data.length || response.data.length < pageSize || (total > 0 && files.length >= total)) break;
    index += response.data.length;
  }
  return files;
}

function mapCurseForgeModpackVersions(files: Awaited<ReturnType<typeof getCurseForgeFiles>>['data']): ModpackVersion[] {
  return files
    .filter((file) => file.isAvailable !== false && file.fileName.toLowerCase().endsWith('.zip') && !file.isServerPack)
    .sort((a, b) => (a.releaseType ?? 1) - (b.releaseType ?? 1) || Date.parse(b.fileDate ?? '0') - Date.parse(a.fileDate ?? '0'))
    .map((file): ModpackVersion => ({
      provider: 'curseforge',
      versionId: String(file.id),
      name: file.displayName ?? file.fileName,
      versionNumber: file.displayName ?? file.fileName.replace(/\.zip$/i, ''),
      versionType: curseForgeReleaseType(file.releaseType),
      publishedAt: file.fileDate ?? new Date(0).toISOString(),
      downloads: Number(file.downloadCount ?? 0),
      gameVersions: curseForgeMinecraftVersions(file),
      loaders: curseForgeFileLoaders(file),
      filename: file.fileName,
      sizeBytes: Number(file.fileLength ?? 0),
      serverPackAvailable: Boolean(file.serverPackFileId),
    }));
}

export async function resolveCurseForgeModpackUrl(value: string) {
  const target = parseCurseForgeModpackUrl(value);
  const search = await searchCurseForgeProjects({
    query: '', offset: 0, limit: 10, index: 'relevance',
    classId: CURSEFORGE_MODPACK_CLASS_ID, slug: target.slug,
  });
  const rawProject = search.data.find((entry) => entry.slug.toLowerCase() === target.slug.toLowerCase()) ?? null;
  if (!rawProject) throw new Error(`CurseForge 官方 API 找不到模組包：${target.slug}`);
  const project = curseForgeModpackResult(rawProject);
  const files = await getAllCurseForgeModpackFiles(project.projectId);
  const versions = mapCurseForgeModpackVersions(files);

  let selectedVersionId: string | null = null;
  if (target.fileId) {
    const directFile = await getCurseForgeFile(project.projectId, target.fileId);
    const candidateId = directFile.isServerPack && directFile.parentProjectFileId != null
      ? String(directFile.parentProjectFileId)
      : String(directFile.id);
    if (versions.some((entry) => entry.versionId === candidateId)) selectedVersionId = candidateId;
  }
  if (!selectedVersionId) selectedVersionId = versions.find((entry) => entry.serverPackAvailable)?.versionId ?? versions[0]?.versionId ?? null;

  return { provider: 'curseforge' as const, project, versions, selectedVersionId, sourceUrl: value };
}

export async function searchModpacks(options: { provider?: ModpackProvider; query: string; offset: number; limit: number; index: string }) {
  const provider = options.provider ?? 'modrinth';
  if (provider === 'curseforge') {
    const response = await searchCurseForgeProjects({
      query: options.query,
      offset: options.offset,
      limit: options.limit,
      index: options.index,
      classId: CURSEFORGE_MODPACK_CLASS_ID,
    });
    return {
      offset: response.pagination.index,
      limit: response.pagination.pageSize,
      total: response.pagination.totalCount,
      results: response.data.map(curseForgeModpackResult),
    };
  }

  const facets = JSON.stringify([['project_type:modpack'], ['server_side:required', 'server_side:optional']]);
  const params = new URLSearchParams({
    query: options.query,
    offset: String(options.offset),
    limit: String(options.limit),
    index: options.index,
    facets,
  });
  const data = await fetchJson<{ hits: any[]; offset: number; limit: number; total_hits: number }>(`${MODRINTH_API}/search?${params}`);
  return {
    offset: data.offset,
    limit: data.limit,
    total: data.total_hits,
    results: data.hits.map((item): ModpackSearchResult => ({
      provider: 'modrinth',
      projectId: String(item.project_id),
      slug: String(item.slug ?? item.project_id),
      title: String(item.title ?? item.slug ?? item.project_id),
      description: String(item.description ?? ''),
      author: String(item.author ?? ''),
      iconUrl: item.icon_url ? String(item.icon_url) : null,
      downloads: Number(item.downloads ?? 0),
      follows: Number(item.follows ?? 0),
      updatedAt: String(item.date_modified ?? item.latest_version ?? new Date(0).toISOString()),
      categories: Array.isArray(item.display_categories) ? item.display_categories.map(String) : [],
      versions: Array.isArray(item.versions) ? item.versions.map(String) : [],
      serverSide: String(item.server_side ?? 'unknown'),
      projectUrl: `https://modrinth.com/modpack/${String(item.slug ?? item.project_id)}`,
      distributionAllowed: true,
    })),
  };
}

function primaryMrpackFile(version: ModrinthVersionResponse) {
  return version.files.find((file) => file.primary && file.filename.toLowerCase().endsWith('.mrpack'))
    ?? version.files.find((file) => file.filename.toLowerCase().endsWith('.mrpack'));
}

export async function listModpackVersions(projectId: string, provider: ModpackProvider = 'modrinth') {
  if (provider === 'curseforge') {
    const project = await getCurseForgeMod(projectId);
    const files = await getAllCurseForgeModpackFiles(projectId);
    const versions = mapCurseForgeModpackVersions(files);
    return { project, versions };
  }

  const versions = await fetchJson<ModrinthVersionResponse[]>(`${MODRINTH_API}/project/${safeProjectId(projectId)}/version`);
  return {
    project: null,
    versions: versions
      .map((version): ModpackVersion | null => {
        const file = primaryMrpackFile(version);
        if (!file) return null;
        return {
          provider: 'modrinth' as const,
          versionId: version.id,
          name: version.name,
          versionNumber: version.version_number,
          versionType: version.version_type,
          publishedAt: version.date_published,
          downloads: version.downloads,
          gameVersions: version.game_versions,
          loaders: version.loaders,
          filename: file.filename,
          sizeBytes: file.size ?? 0,
          serverPackAvailable: true,
        } satisfies ModpackVersion;
      })
      .filter((item): item is ModpackVersion => item !== null)
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)),
  };
}



export async function resolveCurseForgeServerPack(projectId: string, versionId: string) {
  const project = await getCurseForgeMod(projectId);
  if (project.allowModDistribution === false) throw new Error('此 CurseForge 模組包作者未允許第三方直接散布檔案');
  const selected = await getCurseForgeFile(projectId, versionId);
  if (String(selected.modId) !== String(project.id)) throw new Error('CurseForge 模組包版本與專案不相符');
  const serverFile = selected.isServerPack
    ? selected
    : selected.serverPackFileId
      ? await getCurseForgeFile(projectId, selected.serverPackFileId)
      : null;
  if (!serverFile) throw new Error('此 CurseForge 模組包版本沒有作者提供的 Server Pack；請改選其他版本或手動上傳 Server Pack ZIP');
  if (!serverFile.fileName.toLowerCase().endsWith('.zip')) throw new Error('CurseForge Server Pack 不是 ZIP 檔案');
  const downloadUrl = await getCurseForgeDownloadUrl(project.id, serverFile.id);
  return { project, selectedFile: selected, serverFile, downloadUrl };
}

function findEndOfCentralDirectory(buffer: Buffer) {
  const minimum = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error('MRPACK ZIP 缺少中央目錄');
}

function zipEntries(buffer: Buffer): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(buffer);
  const total = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (total === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('目前不支援 ZIP64 MRPACK');
  if (centralOffset + centralSize > buffer.length) throw new Error('MRPACK ZIP 中央目錄超出檔案範圍');
  const result: ZipEntry[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < total; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('MRPACK ZIP 中央目錄損毀');
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttributes = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > buffer.length) throw new Error('MRPACK ZIP 檔名資料損毀');
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8').replace(/\\/g, '/');
    result.push({ name, method, flags, compressedSize, uncompressedSize, localOffset, externalAttributes });
    cursor = end;
  }
  return result;
}

function zipEntryBuffer(archive: Buffer, entry: ZipEntry) {
  if (entry.flags & 0x1) throw new Error(`MRPACK 包含加密項目：${entry.name}`);
  if (entry.uncompressedSize > 256 * 1024 * 1024) throw new Error(`MRPACK 單一覆寫檔案過大：${entry.name}`);
  const offset = entry.localOffset;
  if (offset + 30 > archive.length || archive.readUInt32LE(offset) !== 0x04034b50) throw new Error(`MRPACK 本機檔頭損毀：${entry.name}`);
  const nameLength = archive.readUInt16LE(offset + 26);
  const extraLength = archive.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > archive.length) throw new Error(`MRPACK 壓縮資料超出範圍：${entry.name}`);
  const compressed = archive.subarray(dataStart, dataEnd);
  const value = entry.method === 0 ? Buffer.from(compressed)
    : entry.method === 8 ? inflateRawSync(compressed, { maxOutputLength: 256 * 1024 * 1024 })
      : (() => { throw new Error(`MRPACK 使用不支援的 ZIP 壓縮方法 ${entry.method}`); })();
  if (value.length !== entry.uncompressedSize) throw new Error(`MRPACK 解壓縮大小不符：${entry.name}`);
  return value;
}

function safeRelative(value: string) {
  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) throw new Error(`MRPACK 包含不安全路徑：${value}`);
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error(`MRPACK 包含不安全路徑：${value}`);
  return segments.join(path.sep);
}

function safeTarget(root: string, relative: string) {
  const target = path.resolve(root, safeRelative(relative));
  const base = path.resolve(root);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error(`MRPACK 路徑超出伺服器資料夾：${relative}`);
  return target;
}

function isSymlinkEntry(entry: ZipEntry) {
  const unixMode = (entry.externalAttributes >>> 16) & 0xffff;
  return (unixMode & 0o170000) === 0o120000;
}

function extractOverrideLayer(archive: Buffer, entries: ZipEntry[], prefix: string, directory: string) {
  let bytes = 0;
  let files = 0;
  const normalizedPrefix = `${prefix.replace(/\/$/, '')}/`;
  for (const entry of entries) {
    if (!entry.name.startsWith(normalizedPrefix) || entry.name.endsWith('/')) continue;
    if (isSymlinkEntry(entry)) throw new Error(`MRPACK 覆寫資料包含符號連結：${entry.name}`);
    const relative = entry.name.slice(normalizedPrefix.length);
    const target = safeTarget(directory, relative);
    const content = zipEntryBuffer(archive, entry);
    bytes += content.length;
    if (bytes > 1024 * 1024 * 1024) throw new Error('MRPACK 覆寫資料解壓縮後超過 1 GB');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    files += 1;
  }
  return files;
}

function validateDownloadUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !DOWNLOAD_HOSTS.has(url.hostname.toLowerCase())) throw new Error(`MRPACK 下載來源不在允許清單：${url.hostname}`);
  return url.toString();
}

async function downloadToFile(url: string, target: string, hashes: { sha1?: string; sha512?: string }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(validateDownloadUrl(url), {
      headers: { 'User-Agent': config.modrinthUserAgent },
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    validateDownloadUrl(response.url || url);
    await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(target));
    const buffer = fs.readFileSync(target);
    const algorithm = hashes.sha512 ? 'sha512' : hashes.sha1 ? 'sha1' : null;
    const expected = hashes.sha512 ?? hashes.sha1;
    if (!algorithm || !expected) throw new Error('檔案缺少 SHA-512／SHA-1');
    const actual = crypto.createHash(algorithm).update(buffer).digest('hex');
    if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error(`${algorithm.toUpperCase()} 驗證失敗`);
  } finally { clearTimeout(timer); }
}

async function downloadPackFile(file: MrpackFile, directory: string) {
  const target = safeTarget(directory, file.path);
  const temp = `${target}.blockpilot-download-${crypto.randomUUID()}`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let lastError: unknown = null;
  try {
    for (const url of file.downloads) {
      try {
        await downloadToFile(url, temp, file.hashes);
        fs.renameSync(temp, target);
        return;
      } catch (error) {
        lastError = error;
        fs.rmSync(temp, { force: true });
      }
    }
    throw lastError instanceof Error ? lastError : new Error('沒有可用下載來源');
  } finally { fs.rmSync(temp, { force: true }); }
}

async function runPool<T>(items: T[], worker: (item: T) => Promise<void>, concurrency = 4) {
  let cursor = 0;
  const tasks = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      if (item !== undefined) await worker(item);
    }
  });
  await Promise.all(tasks);
}

function mergeServerProperties(directory: string, options: Omit<InstallModpackOptions, 'projectId' | 'versionId'>) {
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

function loaderFromDependencies(dependencies: Record<string, string>) {
  const minecraftVersion = dependencies.minecraft;
  if (!minecraftVersion) throw new Error('模組包缺少 Minecraft 版本');
  if (dependencies['quilt-loader']) throw new Error('此模組包使用 Quilt Loader，目前尚未支援自動安裝');
  if (dependencies.neoforge) return { software: 'neoforge' as ServerSoftware, version: dependencies.neoforge, minecraftVersion };
  if (dependencies.forge) return { software: 'forge' as ServerSoftware, version: `${minecraftVersion}-${dependencies.forge}`, minecraftVersion };
  if (dependencies['fabric-loader']) return { software: 'fabric' as ServerSoftware, version: minecraftVersion, loaderVersion: dependencies['fabric-loader'], minecraftVersion };
  return { software: 'vanilla' as ServerSoftware, version: minecraftVersion, minecraftVersion };
}

type MrpackArchiveSource = {
  projectId: string;
  versionId: string;
  versionNumber: string;
  provider: 'modrinth' | 'archive';
  sourceName: string;
};

async function installMrpackArchive(options: Omit<InstallModpackOptions, 'projectId' | 'versionId'>, archive: Buffer, source: MrpackArchiveSource) {
  if (archive.length > 512 * 1024 * 1024) throw new Error('MRPACK 檔案超過 512 MB 安全上限');
  const entries = zipEntries(archive);
  const indexEntry = entries.find((entry) => entry.name === 'modrinth.index.json')
    ?? entries.find((entry) => entry.name.endsWith('/modrinth.index.json') && entry.name.split('/').length === 2);
  if (!indexEntry) throw new Error('MRPACK 缺少 modrinth.index.json');
  const index = JSON.parse(zipEntryBuffer(archive, indexEntry).toString('utf8')) as MrpackIndex;
  if (index.formatVersion !== 1 || index.game !== 'minecraft' || !Array.isArray(index.files) || !index.dependencies) throw new Error('MRPACK 索引格式不正確或尚未支援');
  const loader = loaderFromDependencies(index.dependencies);
  const directory = path.resolve(options.directory);
  const core = await installMinecraftServer({
    ...options,
    directory,
    software: loader.software,
    version: loader.version,
    loaderVersion: 'loaderVersion' in loader ? loader.loaderVersion : undefined,
  });
  try {
    const selectedFiles = index.files.filter((file) => {
      const side = file.env?.server;
      if (side === 'unsupported') return false;
      if (side === 'optional' && !options.includeOptionalFiles) return false;
      return true;
    });
    await runPool(selectedFiles, (file) => downloadPackFile(file, directory), 4);
    const rootPrefix = indexEntry.name === 'modrinth.index.json' ? '' : indexEntry.name.slice(0, -'modrinth.index.json'.length);
    const overrideFiles = extractOverrideLayer(archive, entries, `${rootPrefix}overrides`, directory);
    const serverOverrideFiles = extractOverrideLayer(archive, entries, `${rootPrefix}server-overrides`, directory);
    mergeServerProperties(directory, options);
    const metadata = {
      provider: source.provider === 'modrinth' ? 'modrinth-modpack' : 'archive-mrpack',
      projectId: source.projectId,
      versionId: source.versionId,
      versionNumber: source.versionNumber,
      sourceFile: source.sourceName,
      packName: index.name,
      minecraftVersion: loader.minecraftVersion,
      loader: loader.software,
      filesInstalled: selectedFiles.length,
      filesSkipped: index.files.length - selectedFiles.length,
      overrideFiles: overrideFiles + serverOverrideFiles,
      installedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(directory, 'blockpilot-modpack.json'), JSON.stringify(metadata, null, 2), 'utf8');
    const installMetadataPath = path.join(directory, 'blockpilot-install.json');
    let installMetadata: Record<string, unknown> = {};
    try { installMetadata = JSON.parse(fs.readFileSync(installMetadataPath, 'utf8')); } catch { /* generated by core installer unless overridden */ }
    fs.writeFileSync(installMetadataPath, JSON.stringify({ ...installMetadata, ...metadata }, null, 2), 'utf8');
    const launch = detectMinecraftLaunch({ directory, coreType: loader.software, minMemoryMb: options.minMemoryMb, maxMemoryMb: options.maxMemoryMb });
    return {
      directory,
      command: launch.command,
      coreType: loader.software,
      minecraftVersion: loader.minecraftVersion,
      java: core.java,
      projectId: source.projectId,
      versionId: source.versionId,
      versionNumber: source.versionNumber,
      packName: index.name,
      installedFiles: selectedFiles.length,
      skippedFiles: index.files.length - selectedFiles.length,
      overrideFiles: overrideFiles + serverOverrideFiles,
      provider: source.provider,
    };
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function installLocalMrpack(options: Omit<InstallModpackOptions, 'projectId' | 'versionId'> & { archivePath: string; sourceName: string }) {
  if (!options.acceptEula) throw new Error('必須同意 Minecraft EULA 才能安裝模組伺服器包');
  const archive = fs.readFileSync(options.archivePath);
  return installMrpackArchive(options, archive, {
    projectId: 'local-archive',
    versionId: crypto.createHash('sha1').update(archive).digest('hex').slice(0, 16),
    versionNumber: options.sourceName,
    provider: 'archive',
    sourceName: options.sourceName,
  });
}

export async function installModpack(options: InstallModpackOptions) {
  if (!options.acceptEula) throw new Error('必須同意 Minecraft EULA 才能安裝模組伺服器包');
  const version = await fetchJson<ModrinthVersionResponse>(`${MODRINTH_API}/version/${safeProjectId(options.versionId)}`);
  if (version.project_id !== options.projectId) throw new Error('模組包版本與專案不相符');
  const packFile = primaryMrpackFile(version);
  if (!packFile) throw new Error('此版本沒有可安裝的 .mrpack 檔案');
  const directory = path.resolve(options.directory);
  const parent = path.dirname(directory);
  fs.mkdirSync(parent, { recursive: true });
  const tempPack = path.join(parent, `.blockpilot-${crypto.randomUUID()}.mrpack`);
  try {
    await downloadToFile(packFile.url, tempPack, packFile.hashes);
    const archive = fs.readFileSync(tempPack);
    return await installMrpackArchive(options, archive, {
      projectId: options.projectId,
      versionId: version.id,
      versionNumber: version.version_number,
      provider: 'modrinth',
      sourceName: packFile.filename,
    });
  } finally {
    fs.rmSync(tempPack, { force: true });
  }
}
