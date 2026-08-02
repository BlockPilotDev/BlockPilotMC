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

export type AddonCoreType = 'paper' | 'purpur' | 'folia' | 'velocity' | 'fabric' | 'forge' | 'neoforge' | 'vanilla' | 'modded' | 'custom' | 'auto';
export type AddonSource = 'modrinth' | 'geysermc';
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
}) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組中心');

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
  const registry = readRegistry(directory);
  const installed = new Set(registry.entries.map((entry) => entry.projectId));
  return {
    ...addonCapability(options.coreType, options.minecraftVersion),
    offset: response.offset,
    limit: response.limit,
    total: response.total_hits,
    projectType: options.projectType,
    index: selectedIndex,
    results: response.hits.map((hit) => ({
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
    })),
  };
}

export async function listAddonVersions(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
}) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組版本瀏覽');
  const [project, compatible] = await Promise.all([
    projectInfo(options.projectId),
    compatibleVersions(options.projectId, options.minecraftVersion, profile.loaders),
  ]);
  const registry = readRegistry(directory);
  const current = registry.entries.find((entry) => entry.projectId === project.id) ?? null;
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
    project: { projectId: project.id, slug: project.slug, title: project.title, description: project.description ?? '', iconUrl: project.icon_url ?? null },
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
  const previous = registry.entries.find((entry) => entry.projectId === project.id);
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
  registry.entries = [...registry.entries.filter((item) => item.projectId !== entry.projectId), entry];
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

export async function installAddon(options: {
  directory: string;
  coreType: AddonCoreType;
  minecraftVersion: string | null;
  projectId: string;
  versionId?: string | null;
}) {
  return installModrinthProject(options);
}

export async function checkAddonUpdates(options: { directory: string; coreType: AddonCoreType; minecraftVersion: string | null }) {
  const directory = safeDirectory(options.directory);
  const profile = loaderProfile(options.coreType);
  if (!profile) throw new Error('此核心目前不支援插件／模組更新檢查');
  const registry = readRegistry(directory);
  const updates: Array<{ projectId: string; title: string; currentVersion: string; latestVersion: string; latestVersionId: string }> = [];
  for (const entry of registry.entries.filter((item) => item.source === 'modrinth')) {
    try {
      const versions = await compatibleVersions(entry.projectId, options.minecraftVersion, profile.loaders);
      const latest = versions[0];
      if (latest && latest.id !== entry.versionId) {
        updates.push({ projectId: entry.projectId, title: entry.title, currentVersion: entry.versionNumber, latestVersion: latest.version_number, latestVersionId: latest.id });
      }
    } catch {
      // A single unavailable project must not break the whole update check.
    }
  }
  return { updates, checked: registry.entries.filter((item) => item.source === 'modrinth').length };
}

export async function updateAddon(options: { directory: string; coreType: AddonCoreType; minecraftVersion: string | null; projectId: string }) {
  return installModrinthProject({ ...options, versionId: null });
}

export function setAddonEnabled(options: { directory: string; projectId: string; enabled: boolean }) {
  const directory = safeDirectory(options.directory);
  const registry = readRegistry(directory);
  const entry = registry.entries.find((item) => item.projectId === options.projectId);
  if (!entry) throw new Error('找不到已安裝附加元件');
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

export function removeAddon(options: { directory: string; projectId: string }) {
  const directory = safeDirectory(options.directory);
  const registry = readRegistry(directory);
  const entry = registry.entries.find((item) => item.projectId === options.projectId);
  if (!entry) throw new Error('找不到已安裝附加元件');
  const target = resolveAddonFile(directory, entry.relativePath);
  fs.rmSync(target, { force: true });
  fs.rmSync(`${target}.disabled`, { force: true });
  registry.entries = registry.entries.filter((item) => item.projectId !== options.projectId);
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
