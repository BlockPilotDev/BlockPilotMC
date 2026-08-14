/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { config } from './config.js';
import {
  analyzeCurseForgeProject, curseForgeFileHash, curseForgeFileLoaders, curseForgeMinecraftVersions, curseForgeReleaseType,
  getCurseForgeDownloadUrl, getCurseForgeFile, getCurseForgeFiles, getCurseForgeMod, searchCurseForgeProjects,
  CURSEFORGE_MOD_CLASS_ID, type CurseForgeFile,
} from './curseforge-service.js';

export type AddonCoreType = 'paper' | 'purpur' | 'folia' | 'velocity' | 'fabric' | 'forge' | 'neoforge' | 'vanilla' | 'modded' | 'custom' | 'auto';
export type AddonSource = 'modrinth' | 'curseforge' | 'geysermc';
export type AddonProvider = 'modrinth' | 'curseforge';
export type AddonProjectTypeFilter = 'all' | 'plugin' | 'mod';
export type AddonSearchIndex = 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated';

export type AddonRegistryEntry = {
  projectId: string;
  slug: string;
  title: string;
  versionId: string;
  versionNumber: string;
  filename: string;
  relativePath: string;
  sha512: string | null;
  loader: string;
  gameVersion: string | null;
  source: AddonSource;
  dependency: boolean;
  enabled: boolean;
  installedAt: string;
};

type Registry = { version: 1; entries: AddonRegistryEntry[] };

type AddonVersionChoiceInternal = {
  versionId: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha';
  publishedAt: string | null;
  gameVersions: string[];
  loaders: string[];
  filename: string;
  sizeBytes: number;
};

type ModrinthSearchHit = {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  icon_url?: string | null;
  downloads: number;
  follows: number;
  date_modified: string;
  project_type: string;
  all_project_types?: string[];
  categories: string[];
  display_categories?: string[];
  versions: string[];
  latest_version?: string;
  server_side?: string;
};

type ModrinthVersion = {
  id: string;
  project_id: string;
  name: string;
  version_number: string;
  version_type: 'release' | 'beta' | 'alpha';
  status?: string;
  game_versions: string[];
  loaders: string[];
  date_published?: string;
  files: Array<{
    hashes: { sha512?: string; sha1?: string };
    url: string;
    filename: string;
    primary?: boolean;
    size?: number;
    file_type?: string | null;
  }>;
  dependencies: Array<{
    version_id: string | null;
    project_id: string | null;
    file_name?: string | null;
    dependency_type: 'required' | 'optional' | 'incompatible' | 'embedded';
  }>;
};

const MODRINTH_API = 'https://api.modrinth.com/v2';
const GEYSER_API = 'https://download.geysermc.org/v2';
const registryDirectory = '.blockpilot';
const registryFilename = 'addons.json';

function headers() {
  return {
    'User-Agent': config.modrinthUserAgent,
    Accept: 'application/json',
  };
}

function safeDirectory(directory: string) {
  const resolved = path.resolve(directory);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error('伺服器資料夾不存在');
  return resolved;
}

function isInside(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function safeChildDirectory(directory: string, child: string, create = false) {
  const root = fs.realpathSync(safeDirectory(directory));
  const candidate = path.resolve(directory, child);
  if (!isInside(path.resolve(directory), candidate)) throw new Error('附加元件目錄超出伺服器資料夾');
  if (create) fs.mkdirSync(candidate, { recursive: true });
  if (!fs.existsSync(candidate)) return candidate;
  const stat = fs.lstatSync(candidate);
  if (stat.isSymbolicLink()) throw new Error(`拒絕使用符號連結目錄：${child}`);
  const real = fs.realpathSync(candidate);
  if (!isInside(root, real)) throw new Error(`附加元件目錄指向伺服器資料夾外：${child}`);
  return candidate;
}

function resolveAddonFile(directory: string, relativePath: string) {
  const normalized = validateRelativeAddonPath(relativePath);
  const target = path.resolve(directory, normalized);
  if (!isInside(path.resolve(directory), target)) throw new Error('附加元件檔案超出伺服器資料夾');
  const parentRelative = path.dirname(normalized);
  safeChildDirectory(directory, parentRelative, true);
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('拒絕操作符號連結 JAR');
  return target;
}

function registryPath(directory: string) {
  const metadataDirectory = safeChildDirectory(directory, registryDirectory, true);
  return path.join(metadataDirectory, registryFilename);
}

function readRegistry(directory: string): Registry {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath(directory), 'utf8')) as Registry;
    if (!Array.isArray(parsed.entries)) throw new Error('invalid registry');
    return { version: 1, entries: parsed.entries };
  } catch {
    return { version: 1, entries: [] };
  }
}

function writeRegistry(directory: string, registry: Registry) {
  const target = registryPath(directory);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, target);
}

function loaderProfile(coreType: AddonCoreType) {
  switch (coreType) {
    case 'paper': return { kind: 'plugin' as const, directory: 'plugins', loaders: ['paper', 'spigot', 'bukkit'] };
    case 'purpur': return { kind: 'plugin' as const, directory: 'plugins', loaders: ['purpur', 'paper', 'spigot', 'bukkit'] };
    case 'folia': return { kind: 'plugin' as const, directory: 'plugins', loaders: ['folia', 'paper'] };
    case 'velocity': return { kind: 'plugin' as const, directory: 'plugins', loaders: ['velocity'] };
    case 'fabric': return { kind: 'mod' as const, directory: 'mods', loaders: ['fabric'] };
    case 'forge': return { kind: 'mod' as const, directory: 'mods', loaders: ['forge'] };
    case 'neoforge': return { kind: 'mod' as const, directory: 'mods', loaders: ['neoforge'] };
    default: return null;
  }
}

function validateRelativeAddonPath(value: string) {
  const normalized = value.replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('../') || path.isAbsolute(value)) throw new Error('附加元件路徑不安全');
  return normalized;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: headers(), redirect: 'follow', signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`遠端服務回傳 HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

async function downloadVerified(url: string, target: string, expectedSha512?: string | null) {
  const response = await fetch(url, { headers: headers(), redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!response.ok || !response.body) throw new Error(`下載失敗：HTTP ${response.status}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.download-${crypto.randomUUID()}`;
  const hash = crypto.createHash('sha512');
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { hash.update(chunk); controller.enqueue(chunk); },
  });
  try {
    await pipeline(Readable.fromWeb(response.body.pipeThrough(transform) as any), fs.createWriteStream(temporary, { flags: 'wx' }));
    const actual = hash.digest('hex');
    if (expectedSha512 && actual.toLowerCase() !== expectedSha512.toLowerCase()) throw new Error('下載檔案 SHA-512 驗證失敗');
    fs.rmSync(target, { force: true });
    fs.renameSync(temporary, target);
    return actual;
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

async function downloadCurseForgeVerified(url: string, target: string, expected: ReturnType<typeof curseForgeFileHash>) {
  const response = await fetch(url, { headers: { 'User-Agent': config.curseForgeUserAgent }, redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!response.ok || !response.body) throw new Error(`CurseForge 檔案下載失敗：HTTP ${response.status}`);
  if (response.url && new URL(response.url).protocol !== 'https:') throw new Error('CurseForge 下載重新導向至不安全網址');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.download-${crypto.randomUUID()}`;
  const hash = expected ? crypto.createHash(expected.algorithm) : null;
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { hash?.update(chunk); controller.enqueue(chunk); },
  });
  try {
    await pipeline(Readable.fromWeb(response.body.pipeThrough(transform) as any), fs.createWriteStream(temporary, { flags: 'wx' }));
    if (expected && hash) {
      const actual = hash.digest('hex');
      if (actual.toLowerCase() !== expected.value.toLowerCase()) throw new Error(`CurseForge 檔案 ${expected.algorithm.toUpperCase()} 驗證失敗`);
    }
    fs.rmSync(target, { force: true });
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function curseForgeCompatibleFile(file: CurseForgeFile, minecraftVersion: string | null, loaders: string[]) {
  if (!file.isAvailable && file.isAvailable !== undefined) return false;
  if (!file.fileName.toLowerCase().endsWith('.jar')) return false;
  if (minecraftVersion && !(file.gameVersions ?? []).includes(minecraftVersion)) return false;
  const fileLoaders = curseForgeFileLoaders(file);
  if (fileLoaders.length && !fileLoaders.some((loader) => loaders.includes(loader))) return false;
  return true;
}

async function compatibleCurseForgeFiles(projectId: string, minecraftVersion: string | null, loaders: string[]) {
  const primaryLoader = loaders.find((loader) => ['forge', 'fabric', 'neoforge', 'quilt'].includes(loader)) ?? null;
  const response = await getCurseForgeFiles(projectId, { gameVersion: minecraftVersion, loader: primaryLoader, pageSize: 50 });
  return response.data
    .filter((file) => curseForgeCompatibleFile(file, minecraftVersion, loaders))
    .sort((a, b) => (a.releaseType ?? 1) - (b.releaseType ?? 1) || Date.parse(b.fileDate ?? '0') - Date.parse(a.fileDate ?? '0'));
}

function selectFile(version: ModrinthVersion) {
  const candidates = version.files.filter((file) => file.filename.toLowerCase().endsWith('.jar'));
  const selected = candidates.find((file) => file.primary)
    ?? candidates.find((file) => !/(sources|source|dev|javadoc|slim)/i.test(file.filename))
    ?? candidates[0];
  if (!selected) throw new Error('此版本沒有可安裝的伺服器 JAR');
  return selected;
}

function compareVersionChannel(value: ModrinthVersion) {
  return value.version_type === 'release' ? 0 : value.version_type === 'beta' ? 1 : 2;
}

async function compatibleVersions(projectId: string, minecraftVersion: string | null, loaders: string[]) {
  const query = new URLSearchParams({ include_changelog: 'false' });
  if (minecraftVersion) query.set('game_versions', JSON.stringify([minecraftVersion]));
  query.set('loaders', JSON.stringify(loaders));
  const versions = await fetchJson<ModrinthVersion[]>(`${MODRINTH_API}/project/${encodeURIComponent(projectId)}/version?${query}`);
  return versions
    .filter((version) => version.status == null || version.status === 'listed')
    .sort((a, b) => compareVersionChannel(a) - compareVersionChannel(b) || Date.parse(b.date_published ?? '0') - Date.parse(a.date_published ?? '0'));
}

async function projectInfo(projectId: string) {
  return fetchJson<{ id: string; slug: string; title: string; description?: string; icon_url?: string | null }>(`${MODRINTH_API}/project/${encodeURIComponent(projectId)}`);
}

function registryEntryState(directory: string, entry: AddonRegistryEntry) {
  const enabledPath = resolveAddonFile(directory, entry.relativePath);
  const disabledPath = `${enabledPath}.disabled`;
  if (fs.existsSync(enabledPath)) return { ...entry, enabled: true, missing: false, sizeBytes: fs.statSync(enabledPath).size };
  if (fs.existsSync(disabledPath)) return { ...entry, enabled: false, missing: false, sizeBytes: fs.statSync(disabledPath).size };
  return { ...entry, missing: true, sizeBytes: 0 };
}

export function addonCapability(coreType: AddonCoreType, minecraftVersion: string | null) {
  const profile = loaderProfile(coreType);
  return {
    supported: Boolean(profile),
    kind: profile?.kind ?? null,
    targetDirectory: profile?.directory ?? null,
    loaders: profile?.loaders ?? [],
    minecraftVersion,
    message: profile ? null : '此核心目前無法自動判斷插件或模組載入器',
  };
}

export async function searchAddons(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  query: string;
  offset: number;
  limit: number;
  projectType: AddonProjectTypeFilter;
  index: AddonSearchIndex;
  provider?: AddonProvider;
}) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組中心');
  const provider = options.provider ?? 'modrinth';
  const registry = readRegistry(directory);

  if (provider === 'curseforge') {
    if (profile.kind !== 'mod') throw new Error('CurseForge 官方 API 搜尋目前只提供 Forge／Fabric／NeoForge 模組伺服器使用');
    if (options.projectType === 'plugin') throw new Error('CurseForge 來源目前不提供伺服器插件搜尋；請切回 Modrinth');
    const loader = profile.loaders[0] ?? null;
    const response = await searchCurseForgeProjects({
      query: options.query,
      offset: options.offset,
      limit: options.limit,
      index: options.index,
      classId: CURSEFORGE_MOD_CLASS_ID,
      gameVersion: options.minecraftVersion,
      loader,
    });
    const installed = new Set(registry.entries.filter((entry) => entry.source === 'curseforge').map((entry) => entry.projectId));
    return {
      ...addonCapability(options.coreType, options.minecraftVersion),
      provider,
      offset: response.pagination.index,
      limit: response.pagination.pageSize,
      total: response.pagination.totalCount,
      projectType: options.projectType,
      index: options.index,
      results: response.data.map((hit) => ({
        provider,
        projectId: String(hit.id),
        slug: hit.slug,
        title: hit.name,
        description: hit.summary ?? '',
        author: hit.authors?.map((author) => author.name).filter(Boolean).join(', ') || '',
        iconUrl: hit.logo?.thumbnailUrl ?? hit.logo?.url ?? null,
        downloads: Number(hit.downloadCount ?? 0),
        follows: Number(hit.thumbsUpCount ?? 0),
        updatedAt: hit.dateModified ?? hit.dateReleased ?? new Date(0).toISOString(),
        categories: (hit.categories ?? []).map((category) => category.name ?? category.slug ?? '').filter(Boolean),
        projectType: 'mod',
        projectTypes: ['mod'],
        installed: installed.has(String(hit.id)),
        serverSide: 'unknown',
        projectUrl: hit.links?.websiteUrl ?? null,
        distributionAllowed: hit.allowModDistribution !== false,
      })),
    };
  }

  // Search both project families by default. The loader and Minecraft version
  // facets still ensure that only versions usable by this server are shown.
  const projectTypes = options.projectType === 'all'
    ? ['all_project_types:plugin', 'all_project_types:mod']
    : [`all_project_types:${options.projectType}`];
  const facets = [projectTypes, profile.loaders.map((loader) => `categories:${loader}`)];
  if (options.minecraftVersion) facets.push([`versions:${options.minecraftVersion}`]);
  const selectedIndex = options.query.trim() && options.index === 'downloads' ? 'relevance' : options.index;
  const query = new URLSearchParams({
    query: options.query,
    index: selectedIndex,
    offset: String(options.offset),
    limit: String(options.limit),
    facets: JSON.stringify(facets),
  });
  const response = await fetchJson<{ hits: ModrinthSearchHit[]; offset: number; limit: number; total_hits: number }>(`${MODRINTH_API}/search?${query}`);
  const installed = new Set(registry.entries.filter((entry) => entry.source === 'modrinth').map((entry) => entry.projectId));
  return {
    ...addonCapability(options.coreType, options.minecraftVersion),
    provider,
    offset: response.offset,
    limit: response.limit,
    total: response.total_hits,
    projectType: options.projectType,
    index: selectedIndex,
    results: response.hits.map((hit) => ({
      provider,
      projectId: hit.project_id,
      slug: hit.slug,
      title: hit.title,
      description: hit.description,
      author: hit.author,
      iconUrl: hit.icon_url ?? null,
      downloads: hit.downloads,
      follows: hit.follows,
      updatedAt: hit.date_modified,
      categories: hit.display_categories ?? hit.categories,
      projectType: hit.project_type,
      projectTypes: hit.all_project_types ?? [hit.project_type],
      installed: installed.has(hit.project_id),
      serverSide: hit.server_side ?? 'unknown',
      projectUrl: `https://modrinth.com/${hit.project_type}/${hit.slug}`,
      distributionAllowed: true,
    })),
  };
}

export async function analyzeAddonProject(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
  provider?: AddonProvider;
}) {
  safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組分析');
  const provider = options.provider ?? 'modrinth';
  if (provider !== 'curseforge') throw new Error('目前線上模組分析使用 CurseForge 官方 API；請將來源切換為 CurseForge');
  if (profile.kind !== 'mod') throw new Error('CurseForge 模組分析目前只支援 Fabric／Forge／NeoForge 模組伺服器');
  return analyzeCurseForgeProject(options.projectId, {
    minecraftVersion: options.minecraftVersion,
    loader: profile.loaders[0] ?? null,
  });
}

export async function listAddonVersions(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
  provider?: AddonProvider;
}) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組版本瀏覽');
  const provider = options.provider ?? 'modrinth';
  const registry = readRegistry(directory);

  if (provider === 'curseforge') {
    if (profile.kind !== 'mod') throw new Error('CurseForge 官方 API 版本瀏覽目前只支援模組伺服器');
    const [project, compatible] = await Promise.all([
      getCurseForgeMod(options.projectId),
      compatibleCurseForgeFiles(options.projectId, options.minecraftVersion, profile.loaders),
    ]);
    const current = registry.entries.find((entry) => entry.source === 'curseforge' && entry.projectId === String(project.id)) ?? null;
    const versions: AddonVersionChoiceInternal[] = compatible.map((file) => ({
      versionId: String(file.id),
      name: file.displayName ?? file.fileName,
      versionNumber: file.displayName ?? file.fileName.replace(/\.jar$/i, ''),
      versionType: curseForgeReleaseType(file.releaseType),
      publishedAt: file.fileDate ?? null,
      gameVersions: curseForgeMinecraftVersions(file),
      loaders: curseForgeFileLoaders(file).length ? curseForgeFileLoaders(file) : [profile.loaders[0]!],
      filename: file.fileName,
      sizeBytes: Number(file.fileLength ?? 0),
    }));
    const currentIndex = current ? versions.findIndex((version) => version.versionId === current.versionId) : -1;
    return {
      provider,
      project: {
        projectId: String(project.id), slug: project.slug, title: project.name, description: project.summary ?? '',
        iconUrl: project.logo?.thumbnailUrl ?? project.logo?.url ?? null,
        projectUrl: project.links?.websiteUrl ?? null,
        distributionAllowed: project.allowModDistribution !== false,
      },
      minecraftVersion: options.minecraftVersion,
      loaders: profile.loaders,
      currentVersionId: current?.versionId ?? null,
      currentVersionNumber: current?.versionNumber ?? null,
      recommendedVersionId: versions[0]?.versionId ?? null,
      versions: versions.map((version, index) => ({
        ...version,
        relation: currentIndex < 0 ? 'available' : index < currentIndex ? 'newer' : index > currentIndex ? 'older' : 'current',
      })),
    };
  }

  const [project, compatible] = await Promise.all([
    projectInfo(options.projectId),
    compatibleVersions(options.projectId, options.minecraftVersion, profile.loaders),
  ]);
  const current = registry.entries.find((entry) => entry.source === 'modrinth' && entry.projectId === project.id) ?? null;
  const recommendedVersionId = compatible[0]?.id ?? null;
  const versions = compatible
    .map((version) => {
      try {
        const file = selectFile(version);
        return {
          versionId: version.id,
          name: version.name,
          versionNumber: version.version_number,
          versionType: version.version_type,
          publishedAt: version.date_published ?? null,
          gameVersions: version.game_versions,
          loaders: version.loaders.filter((loader) => profile.loaders.includes(loader)),
          filename: file.filename,
          sizeBytes: file.size ?? 0,
        };
      } catch {
        return null;
      }
    })
    .filter((version): version is AddonVersionChoiceInternal => version !== null)
    .sort((a, b) => Date.parse(b.publishedAt ?? '0') - Date.parse(a.publishedAt ?? '0'));
  const currentIndex = current ? versions.findIndex((version) => version.versionId === current.versionId) : -1;
  return {
    provider,
    project: { projectId: project.id, slug: project.slug, title: project.title, description: project.description ?? '', iconUrl: project.icon_url ?? null, projectUrl: `https://modrinth.com/project/${project.slug}`, distributionAllowed: true },
    minecraftVersion: options.minecraftVersion,
    loaders: profile.loaders,
    currentVersionId: current?.versionId ?? null,
    currentVersionNumber: current?.versionNumber ?? null,
    recommendedVersionId,
    versions: versions.map((version, index) => ({
      ...version,
      relation: currentIndex < 0 ? 'available' : index < currentIndex ? 'newer' : index > currentIndex ? 'older' : 'current',
    })),
  };
}

export function listInstalledAddons(options: { directory: string; coreType: AddonCoreType; minecraftVersion: string | null }) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  const registry = readRegistry(directory);
  const entries = registry.entries.map((entry) => registryEntryState(directory, entry));
  const knownPaths = new Set(entries.flatMap((entry) => [entry.relativePath.replace(/\\/g, '/'), `${entry.relativePath.replace(/\\/g, '/')}.disabled`]));
  const unmanaged: Array<{ filename: string; relativePath: string; enabled: boolean; sizeBytes: number }> = [];
  if (profile) {
    const target = safeChildDirectory(directory, profile.directory, false);
    if (fs.existsSync(target)) {
      for (const item of fs.readdirSync(target, { withFileTypes: true })) {
        if (!item.isFile() || !/\.jar(?:\.disabled)?$/i.test(item.name)) continue;
        const relativePath = `${profile.directory}/${item.name}`;
        if (knownPaths.has(relativePath)) continue;
        unmanaged.push({ filename: item.name.replace(/\.disabled$/i, ''), relativePath, enabled: !item.name.endsWith('.disabled'), sizeBytes: fs.statSync(path.join(target, item.name)).size });
      }
    }
  }
  return { ...addonCapability(options.coreType, options.minecraftVersion), entries, unmanaged };
}


function unmanagedAddonPaths(options: { directory: string; coreType: AddonCoreType; relativePath: string }) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組管理');
  const normalized = validateRelativeAddonPath(options.relativePath);
  const expectedDirectory = profile.directory.replace(/\\/g, '/');
  if (path.posix.dirname(normalized) !== expectedDirectory) throw new Error(`只能管理 ${expectedDirectory} 資料夾內的 JAR`);
  if (!/\.jar(?:\.disabled)?$/i.test(normalized)) throw new Error('只能管理 JAR 或 JAR.disabled 檔案');
  const enabledRelativePath = normalized.replace(/\.disabled$/i, '');
  const disabledRelativePath = `${enabledRelativePath}.disabled`;
  return {
    directory,
    enabledRelativePath,
    disabledRelativePath,
    enabledPath: resolveAddonFile(directory, enabledRelativePath),
    disabledPath: resolveAddonFile(directory, disabledRelativePath),
  };
}

export function setUnmanagedAddonEnabled(options: { directory: string; coreType: AddonCoreType; relativePath: string; enabled: boolean }) {
  const paths = unmanagedAddonPaths(options);
  if (options.enabled) {
    if (!fs.existsSync(paths.disabledPath)) throw new Error('找不到已停用的 JAR 檔案');
    if (fs.existsSync(paths.enabledPath)) throw new Error('啟用位置已有同名 JAR');
    fs.renameSync(paths.disabledPath, paths.enabledPath);
  } else {
    if (!fs.existsSync(paths.enabledPath)) throw new Error('找不到要停用的 JAR 檔案');
    if (fs.existsSync(paths.disabledPath)) throw new Error('停用位置已有同名 JAR');
    fs.renameSync(paths.enabledPath, paths.disabledPath);
  }
  const target = options.enabled ? paths.enabledPath : paths.disabledPath;
  const relativePath = options.enabled ? paths.enabledRelativePath : paths.disabledRelativePath;
  return {
    filename: path.basename(paths.enabledRelativePath),
    relativePath,
    enabled: options.enabled,
    sizeBytes: fs.statSync(target).size,
  };
}

export function removeUnmanagedAddon(options: { directory: string; coreType: AddonCoreType; relativePath: string }) {
  const paths = unmanagedAddonPaths(options);
  const existingPath = fs.existsSync(paths.enabledPath) ? paths.enabledPath : fs.existsSync(paths.disabledPath) ? paths.disabledPath : null;
  if (!existingPath) throw new Error('找不到要刪除的 JAR 檔案');
  const sizeBytes = fs.statSync(existingPath).size;
  fs.rmSync(paths.enabledPath, { force: true });
  fs.rmSync(paths.disabledPath, { force: true });
  return {
    removed: {
      filename: path.basename(paths.enabledRelativePath),
      relativePath: path.relative(paths.directory, existingPath).replace(/\\/g, '/'),
      enabled: existingPath === paths.enabledPath,
      sizeBytes,
    },
    keptDataDirectory: true,
  };
}

async function installModrinthProject(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
  versionId?: string | null;
  dependency?: boolean;
  visited?: Set<string>;
}): Promise<{ installed: AddonRegistryEntry[]; warnings: string[] }> {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組自動安裝');
  const visited = options.visited ?? new Set<string>();
  if (visited.has(options.projectId)) return { installed: [], warnings: [] };
  visited.add(options.projectId);

  let version: ModrinthVersion;
  if (options.versionId) {
    version = await fetchJson<ModrinthVersion>(`${MODRINTH_API}/version/${encodeURIComponent(options.versionId)}`);
    if (!version.loaders.some((loader) => profile.loaders.includes(loader))) throw new Error('指定版本與此伺服器核心不相容');
    if (options.minecraftVersion && !version.game_versions.includes(options.minecraftVersion)) throw new Error('指定版本與此 Minecraft 版本不相容');
  } else {
    const versions = await compatibleVersions(options.projectId, options.minecraftVersion, profile.loaders);
    if (!versions.length) throw new Error('找不到與此核心及 Minecraft 版本相容的版本');
    version = versions[0]!;
  }

  const project = await projectInfo(version.project_id);
  const file = selectFile(version);
  const filename = path.basename(file.filename);
  if (filename !== file.filename || !filename.toLowerCase().endsWith('.jar')) throw new Error('遠端檔名不安全');
  const targetDirectory = safeChildDirectory(directory, profile.directory, true);
  const target = path.join(targetDirectory, filename);
  const expectedHash = file.hashes.sha512 ?? null;
  const actualHash = await downloadVerified(file.url, target, expectedHash);
  const relativePath = `${profile.directory}/${filename}`;
  fs.rmSync(`${target}.disabled`, { force: true });

  const registry = readRegistry(directory);
  const previous = registry.entries.find((entry) => entry.source === 'modrinth' && entry.projectId === project.id);
  if (previous && previous.relativePath !== relativePath) {
    const previousPath = resolveAddonFile(directory, previous.relativePath);
    fs.rmSync(previousPath, { force: true });
    fs.rmSync(`${previousPath}.disabled`, { force: true });
  }
  const entry: AddonRegistryEntry = {
    projectId: project.id,
    slug: project.slug,
    title: project.title,
    versionId: version.id,
    versionNumber: version.version_number,
    filename,
    relativePath,
    sha512: expectedHash ?? actualHash,
    loader: version.loaders.find((loader) => profile.loaders.includes(loader)) ?? profile.loaders[0]!,
    gameVersion: options.minecraftVersion,
    source: 'modrinth',
    dependency: Boolean(options.dependency),
    enabled: true,
    installedAt: new Date().toISOString(),
  };
  registry.entries = [...registry.entries.filter((item) => !(item.source === entry.source && item.projectId === entry.projectId)), entry];
  writeRegistry(directory, registry);

  const installed = [entry];
  const warnings: string[] = [];
  for (const dependency of version.dependencies.filter((item) => item.dependency_type === 'required')) {
    if (!dependency.project_id) {
      warnings.push(`必要相依 ${dependency.file_name ?? dependency.version_id ?? '未知'} 無法自動解析`);
      continue;
    }
    try {
      const result = await installModrinthProject({
        directory,
        coreType: options.coreType,
        minecraftVersion: options.minecraftVersion,
        projectId: dependency.project_id,
        versionId: dependency.version_id,
        dependency: true,
        visited,
      });
      installed.push(...result.installed);
      warnings.push(...result.warnings);
    } catch (error: any) {
      warnings.push(`相依項目安裝失敗：${error.message}`);
    }
  }
  return { installed, warnings };
}

async function installCurseForgeProject(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
  versionId?: string | null;
  dependency?: boolean;
  visited?: Set<string>;
}): Promise<{ installed: AddonRegistryEntry[]; warnings: string[] }> {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile || profile.kind !== 'mod') throw new Error('CurseForge 官方 API 自動安裝目前只支援 Forge／Fabric／NeoForge 模組伺服器');
  const visitKey = `curseforge:${options.projectId}`;
  const visited = options.visited ?? new Set<string>();
  if (visited.has(visitKey)) return { installed: [], warnings: [] };
  visited.add(visitKey);

  const project = await getCurseForgeMod(options.projectId);
  if (project.allowModDistribution === false) throw new Error('此模組作者未允許透過第三方 CurseForge API 直接散布檔案');

  let file: CurseForgeFile;
  if (options.versionId) {
    file = await getCurseForgeFile(options.projectId, options.versionId);
    if (String(file.modId) !== String(project.id)) throw new Error('CurseForge 檔案與專案不相符');
    if (!curseForgeCompatibleFile(file, options.minecraftVersion, profile.loaders)) throw new Error('指定 CurseForge 版本與此伺服器的 Minecraft／Loader 不相容');
  } else {
    const compatible = await compatibleCurseForgeFiles(String(project.id), options.minecraftVersion, profile.loaders);
    if (!compatible.length) throw new Error('找不到與此 Minecraft 版本及 Loader 相容的 CurseForge JAR');
    file = compatible[0]!;
  }

  const filename = path.basename(file.fileName);
  if (filename !== file.fileName || !filename.toLowerCase().endsWith('.jar')) throw new Error('CurseForge 遠端檔名不安全或不是 JAR');
  const downloadUrl = await getCurseForgeDownloadUrl(project.id, file.id);
  const targetDirectory = safeChildDirectory(directory, profile.directory, true);
  const target = path.join(targetDirectory, filename);
  await downloadCurseForgeVerified(downloadUrl, target, curseForgeFileHash(file));
  const relativePath = `${profile.directory}/${filename}`;
  fs.rmSync(`${target}.disabled`, { force: true });

  const registry = readRegistry(directory);
  const previous = registry.entries.find((entry) => entry.source === 'curseforge' && entry.projectId === String(project.id));
  if (previous && previous.relativePath !== relativePath) {
    const previousPath = resolveAddonFile(directory, previous.relativePath);
    fs.rmSync(previousPath, { force: true });
    fs.rmSync(`${previousPath}.disabled`, { force: true });
  }
  const fileLoaders = curseForgeFileLoaders(file);
  const entry: AddonRegistryEntry = {
    projectId: String(project.id),
    slug: project.slug,
    title: project.name,
    versionId: String(file.id),
    versionNumber: file.displayName ?? file.fileName.replace(/\.jar$/i, ''),
    filename,
    relativePath,
    sha512: null,
    loader: fileLoaders.find((loader) => profile.loaders.includes(loader)) ?? profile.loaders[0]!,
    gameVersion: options.minecraftVersion,
    source: 'curseforge',
    dependency: Boolean(options.dependency),
    enabled: true,
    installedAt: new Date().toISOString(),
  };
  registry.entries = [...registry.entries.filter((item) => !(item.source === entry.source && item.projectId === entry.projectId)), entry];
  writeRegistry(directory, registry);

  const installed = [entry];
  const warnings: string[] = [];
  for (const dependency of (file.dependencies ?? []).filter((item) => item.relationType === 3)) {
    try {
      const dependencyProject = await getCurseForgeMod(dependency.modId);
      if (dependencyProject.allowModDistribution === false) {
        warnings.push(`必要相依 ${dependencyProject.name} 未允許第三方直接散布，請從 CurseForge 手動安裝`);
        continue;
      }
      const result = await installCurseForgeProject({
        directory,
        coreType: options.coreType,
        minecraftVersion: options.minecraftVersion,
        projectId: String(dependency.modId),
        versionId: null,
        dependency: true,
        visited,
      });
      installed.push(...result.installed);
      warnings.push(...result.warnings);
    } catch (error: any) {
      warnings.push(`CurseForge 相依項目安裝失敗：${error.message}`);
    }
  }
  return { installed, warnings };
}

export async function installAddon(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
  versionId?: string | null;
  provider?: AddonProvider;
}) {
  return options.provider === 'curseforge' ? installCurseForgeProject(options) : installModrinthProject(options);
}

export async function checkAddonUpdates(options: { directory: string; coreType: AddonCoreType; minecraftVersion: string | null }) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組更新檢查');
  const registry = readRegistry(directory);
  const updates: Array<{ source: AddonProvider; projectId: string; title: string; currentVersion: string; latestVersion: string; latestVersionId: string }> = [];
  for (const entry of registry.entries.filter((item) => item.source === 'modrinth' || item.source === 'curseforge')) {
    try {
      if (entry.source === 'curseforge') {
        if (profile.kind !== 'mod') continue;
        const versions = await compatibleCurseForgeFiles(entry.projectId, options.minecraftVersion, profile.loaders);
        const latest = versions[0];
        if (latest && String(latest.id) !== entry.versionId) {
          updates.push({ source: 'curseforge', projectId: entry.projectId, title: entry.title, currentVersion: entry.versionNumber, latestVersion: latest.displayName ?? latest.fileName.replace(/\.jar$/i, ''), latestVersionId: String(latest.id) });
        }
      } else {
        const versions = await compatibleVersions(entry.projectId, options.minecraftVersion, profile.loaders);
        const latest = versions[0];
        if (latest && latest.id !== entry.versionId) {
          updates.push({ source: 'modrinth', projectId: entry.projectId, title: entry.title, currentVersion: entry.versionNumber, latestVersion: latest.version_number, latestVersionId: latest.id });
        }
      }
    } catch {
      // A single unavailable project must not break the whole update check.
    }
  }
  return { updates, checked: registry.entries.filter((item) => item.source === 'modrinth' || item.source === 'curseforge').length };
}

export async function updateAddon(options: { directory: string; coreType: AddonCoreType; minecraftVersion: string | null; projectId: string; source?: AddonProvider }) {
  const registry = readRegistry(options.directory);
  const entry = registry.entries.find((item) => item.projectId === options.projectId && (options.source ? item.source === options.source : (item.source === 'modrinth' || item.source === 'curseforge')));
  const source = options.source ?? (entry?.source === 'curseforge' ? 'curseforge' : 'modrinth');
  return source === 'curseforge' ? installCurseForgeProject({ ...options, versionId: null }) : installModrinthProject({ ...options, versionId: null });
}

function registryEntryBySource(registry: Registry, projectId: string, source?: AddonProvider) {
  const matches = registry.entries.filter((item) => item.projectId === projectId && (!source || item.source === source));
  if (!matches.length) throw new Error('找不到已安裝附加元件');
  if (!source && matches.length > 1) throw new Error('此專案 ID 同時存在於多個來源，請指定來源');
  return matches[0]!;
}

export function setAddonEnabled(options: { directory: string; projectId: string; source?: AddonProvider; enabled: boolean }) {
  const directory = safeDirectory(options.directory);
  const registry = readRegistry(directory);
  const entry = registryEntryBySource(registry, options.projectId, options.source);
  const enabledPath = resolveAddonFile(directory, entry.relativePath);
  const disabledPath = `${enabledPath}.disabled`;
  if (options.enabled) {
    if (!fs.existsSync(disabledPath)) throw new Error('找不到已停用的 JAR 檔案');
    if (fs.existsSync(enabledPath)) throw new Error('啟用位置已有同名檔案');
    fs.renameSync(disabledPath, enabledPath);
  } else {
    if (!fs.existsSync(enabledPath)) throw new Error('找不到要停用的 JAR 檔案');
    if (fs.existsSync(disabledPath)) throw new Error('停用位置已有同名檔案');
    fs.renameSync(enabledPath, disabledPath);
  }
  entry.enabled = options.enabled;
  writeRegistry(directory, registry);
  return registryEntryState(directory, entry);
}

export function removeAddon(options: { directory: string; projectId: string; source?: AddonProvider }) {
  const directory = safeDirectory(options.directory);
  const registry = readRegistry(directory);
  const entry = registryEntryBySource(registry, options.projectId, options.source);
  const target = resolveAddonFile(directory, entry.relativePath);
  fs.rmSync(target, { force: true });
  fs.rmSync(`${target}.disabled`, { force: true });
  registry.entries = registry.entries.filter((item) => !(item.projectId === entry.projectId && item.source === entry.source));
  writeRegistry(directory, registry);
  return { removed: entry, keptDataDirectory: true };
}

function crossplayPlatform(coreType: AddonCoreType) {
  if (['paper', 'purpur', 'folia'].includes(coreType)) return { platform: 'spigot', directory: 'plugins', geyserName: 'Geyser-Spigot.jar', floodgateName: 'floodgate-spigot.jar' };
  if (coreType === 'velocity') return { platform: 'velocity', directory: 'plugins', geyserName: 'Geyser-Velocity.jar', floodgateName: 'floodgate-velocity.jar' };
  if (coreType === 'fabric') return { platform: 'fabric', directory: 'mods', geyserName: 'Geyser-Fabric.jar', floodgateName: 'floodgate-fabric.jar' };
  if (coreType === 'neoforge') return { platform: 'neoforge', directory: 'mods', geyserName: 'Geyser-NeoForge.jar', floodgateName: 'floodgate-neoforge.jar' };
  return null;
}

export async function installCrossplay(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  installFloodgate: boolean;
  bedrockPort: number;
}) {
  const directory = safeDirectory(options.directory);
  const platform = crossplayPlatform(options.coreType);
  if (!platform) throw new Error('Geyser 一鍵安裝目前支援 Paper／Purpur／Folia、Velocity、Fabric、NeoForge');
  const targetDirectory = safeChildDirectory(directory, platform.directory, true);
  const installed: AddonRegistryEntry[] = [];
  const downloads = [
    { project: 'geyser', filename: platform.geyserName, title: 'Geyser' },
    ...(options.installFloodgate ? [{ project: 'floodgate', filename: platform.floodgateName, title: 'Floodgate' }] : []),
  ];
  for (const download of downloads) {
    const url = `${GEYSER_API}/projects/${download.project}/versions/latest/builds/latest/downloads/${platform.platform}`;
    const target = path.join(targetDirectory, download.filename);
    const hash = await downloadVerified(url, target, null);
    installed.push({
      projectId: `geysermc:${download.project}`,
      slug: download.project,
      title: download.title,
      versionId: 'latest',
      versionNumber: 'latest',
      filename: download.filename,
      relativePath: `${platform.directory}/${download.filename}`,
      sha512: hash,
      loader: platform.platform,
      gameVersion: options.minecraftVersion,
      source: 'geysermc',
      dependency: false,
      enabled: true,
      installedAt: new Date().toISOString(),
    });
  }
  const registry = readRegistry(directory);
  const ids = new Set(installed.map((entry) => entry.projectId));
  registry.entries = [...registry.entries.filter((entry) => !ids.has(entry.projectId)), ...installed];
  writeRegistry(directory, registry);
  const status = {
    installedAt: new Date().toISOString(),
    coreType: options.coreType,
    platform: platform.platform,
    minecraftVersion: options.minecraftVersion,
    bedrockPort: options.bedrockPort,
    authType: options.installFloodgate ? 'floodgate' : 'online',
    restartRequired: true,
    nextSteps: [
      '重新啟動伺服器，讓 Geyser 產生 config.yml。',
      `確認 Geyser 的 Bedrock UDP 連接埠設定為 ${options.bedrockPort}。`,
      ...(options.installFloodgate ? ['確認 Geyser config.yml 的 auth-type 設為 floodgate。'] : []),
      ...(['paper', 'purpur', 'folia', 'velocity'].includes(options.coreType) ? ['若伺服器不是 Geyser 目前支援的最新 Java 協定，請另外安裝 ViaVersion。'] : []),
      ...(['fabric', 'neoforge'].includes(options.coreType) ? ['Geyser 的 Fabric／NeoForge 模組通常只支援最新 Minecraft；舊版請改用 Velocity 或 Standalone。'] : []),
      `在 Windows 防火牆及路由器開放 UDP ${options.bedrockPort}。`,
    ],
  };
  const metadataDirectory = safeChildDirectory(directory, registryDirectory, true);
  fs.writeFileSync(path.join(metadataDirectory, 'crossplay.json'), `${JSON.stringify(status, null, 2)}\n`, 'utf8');
  return { installed, status };
}
