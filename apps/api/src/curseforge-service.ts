/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * CurseForge official Core API integration.
 *
 * This module intentionally talks only to https://api.curseforge.com and uses
 * the official x-api-key authentication header. It does not use website
 * scraping or a local mirror of the CurseForge catalog.
 */

import { config } from './config.js';
import { readCurseForgeApiKey } from './curseforge-key-store.js';
import {
  CURSEFORGE_API_V1,
  CURSEFORGE_API_V2,
  CURSEFORGE_MINECRAFT_GAME_ID,
  CURSEFORGE_MOD_CLASS_ID,
  CURSEFORGE_MODPACK_CLASS_ID,
  CurseForgeFileRelationType,
  CurseForgeFileReleaseType,
  CurseForgeHashAlgo,
  CurseForgeModLoaderType,
  CurseForgeModsSearchSortField,
  curseForgeRelationName,
} from './curseforge-api-reference.js';

export { CURSEFORGE_MINECRAFT_GAME_ID, CURSEFORGE_MOD_CLASS_ID, CURSEFORGE_MODPACK_CLASS_ID } from './curseforge-api-reference.js';

export type CurseForgeLoader = 'forge' | 'fabric' | 'quilt' | 'neoforge';

export type CurseForgeAuthor = {
  id?: number;
  name?: string;
  url?: string;
};

export type CurseForgeCategory = {
  id?: number;
  gameId?: number;
  name?: string;
  slug?: string;
  url?: string;
  iconUrl?: string | null;
  dateModified?: string;
  isClass?: boolean;
  classId?: number | null;
  parentCategoryId?: number | null;
  displayIndex?: number;
};

export type CurseForgeMod = {
  id: string | number;
  gameId?: number;
  name: string;
  slug: string;
  links?: { websiteUrl?: string; wikiUrl?: string; issuesUrl?: string; sourceUrl?: string };
  summary?: string;
  status?: number;
  downloadCount?: number;
  isFeatured?: boolean;
  primaryCategoryId?: number;
  categories?: CurseForgeCategory[];
  classId?: number | null;
  authors?: CurseForgeAuthor[];
  logo?: { id?: number; modId?: number; title?: string; description?: string; thumbnailUrl?: string; url?: string } | null;
  screenshots?: Array<{ id?: number; modId?: number; title?: string; description?: string; thumbnailUrl?: string; url?: string }>;
  mainFileId?: number;
  latestFiles?: CurseForgeFile[];
  latestFilesIndexes?: Array<{
    gameVersion?: string;
    fileId?: number;
    filename?: string;
    releaseType?: number;
    gameVersionTypeId?: number | null;
    modLoader?: number;
  }>;
  dateCreated?: string;
  dateModified?: string;
  dateReleased?: string;
  allowModDistribution?: boolean | null;
  gamePopularityRank?: number;
  isAvailable?: boolean;
  thumbsUpCount?: number;
  rating?: number;
};

export type CurseForgeFile = {
  id: string | number;
  gameId?: number;
  modId: string | number;
  isAvailable?: boolean;
  displayName?: string;
  fileName: string;
  releaseType?: number;
  fileStatus?: number;
  hashes?: Array<{ value: string; algo: number }>;
  fileDate?: string;
  fileLength?: number;
  downloadCount?: number;
  fileSizeOnDisk?: number;
  downloadUrl?: string | null;
  gameVersions?: string[];
  sortableGameVersions?: Array<{
    gameVersionName?: string;
    gameVersionPadded?: string;
    gameVersionReleaseDate?: string;
    gameVersionTypeId?: number | null;
  }>;
  dependencies?: Array<{ modId: string | number; relationType: number }>;
  exposeAsAlternative?: boolean | null;
  parentProjectFileId?: string | number | null;
  alternateFileId?: string | number | null;
  isServerPack?: boolean;
  serverPackFileId?: string | number | null;
  isEarlyAccessContent?: boolean;
  earlyAccessEndDate?: string | null;
  fileFingerprint?: number;
  modules?: Array<{ name?: string; fingerprint?: number }>;
};

type Pagination = { index?: number; pageSize?: number; resultCount?: number; totalCount?: number };
type ApiResponse<T> = { data: T; pagination?: Pagination };


export type CurseForgeFingerprintMatch = {
  id: number;
  file: CurseForgeFile;
  latestFiles?: CurseForgeFile[];
};

export type CurseForgeFingerprintMatchesResult = {
  isCacheBuilt?: boolean;
  exactMatches?: CurseForgeFingerprintMatch[];
  exactFingerprints?: number[];
  partialMatches?: CurseForgeFingerprintMatch[];
  partialMatchFingerprints?: Record<string, unknown>;
  installedFingerprints?: number[];
  unmatchedFingerprints?: number[];
};

/**
 * CurseForge file fingerprint (MurmurHash2, seed 1) used by the official
 * /v1/fingerprints endpoints. CurseForge-compatible clients normalize a file
 * by removing ASCII TAB/LF/CR/SPACE bytes before hashing.
 */
export function computeCurseForgeFingerprint(input: Buffer | Uint8Array): number {
  const normalized = new Uint8Array(input.length);
  let normalizedLength = 0;
  for (const byte of input) {
    if (byte === 9 || byte === 10 || byte === 13 || byte === 32) continue;
    normalized[normalizedLength++] = byte;
  }
  if (normalizedLength === 0) return 0;

  const m = 0x5bd1e995;
  let h = (1 ^ normalizedLength) >>> 0;
  let index = 0;
  let remaining = normalizedLength;
  while (remaining >= 4) {
    let k = (
      normalized[index]! |
      (normalized[index + 1]! << 8) |
      (normalized[index + 2]! << 16) |
      (normalized[index + 3]! << 24)
    ) >>> 0;
    k = Math.imul(k, m) >>> 0;
    k ^= k >>> 24;
    k = Math.imul(k, m) >>> 0;
    h = Math.imul(h, m) >>> 0;
    h ^= k;
    index += 4;
    remaining -= 4;
  }
  if (remaining === 3) {
    h ^= normalized[index]! | (normalized[index + 1]! << 8);
    h ^= normalized[index + 2]! << 16;
    h = Math.imul(h, m) >>> 0;
  } else if (remaining === 2) {
    h ^= normalized[index]! | (normalized[index + 1]! << 8);
    h = Math.imul(h, m) >>> 0;
  } else if (remaining === 1) {
    h ^= normalized[index]!;
    h = Math.imul(h, m) >>> 0;
  }
  h ^= h >>> 13;
  h = Math.imul(h, m) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

export type CurseForgeProjectRelation = {
  name: string;
  slug: string | null;
  url: string | null;
  downloads: number;
  updated: string | null;
  relationType: string;
};

export type CurseForgeProjectAnalysis = {
  provider: 'curseforge';
  source: 'official';
  projectId: string;
  slug: string;
  title: string;
  author: string;
  basicInfo: string;
  projectUrl: string | null;
  categories: string[];
  license: string | null;
  relations: CurseForgeProjectRelation[];
  dependencies: CurseForgeProjectRelation[];
  dependents: CurseForgeProjectRelation[];
  relationsChecked: number;
  serverSupport: 'required' | 'optional' | 'unsupported' | 'unknown';
  serverSupportConfidence: 'high' | 'medium' | 'low';
  serverSupportReason: string;
  minecraftVersions: string[];
  loaders: string[];
  filesChecked: number;
  latestFile: { fileName: string; displayName: string; publishedAt: string | null } | null;
  targetMinecraftVersion: string | null;
  targetLoader: string | null;
  targetCompatibility: 'compatible' | 'no-match' | 'unknown';
  targetCompatibilityReason: string;
  warnings: string[];
  analyzedAt: string;
};

export function curseForgeIntegrationMode(): 'official' {
  return 'official';
}

export function curseForgeStatus() {
  const configured = Boolean(readCurseForgeApiKey());
  return {
    provider: 'curseforge' as const,
    mode: 'official' as const,
    configured,
    directInstall: configured,
    apiBase: CURSEFORGE_API_V1,
    message: configured
      ? 'CurseForge 官方 API 已設定，可使用即時搜尋、模組分析、版本瀏覽與允許的直接安裝。'
      : '尚未設定 CurseForge API Key；請到「設定 → CurseForge 官方 API」儲存 Key。',
  };
}

function requireOfficialApiKey() {
  const key = readCurseForgeApiKey();
  if (!key) throw new Error('尚未設定 CurseForge API Key，請到「設定 → CurseForge 官方 API」儲存 Key');
  return key;
}

function errorForStatus(status: number) {
  if (status === 400) return new Error('CurseForge API 拒絕此查詢條件（HTTP 400），請檢查 Minecraft 版本、Loader 或分頁參數');
  if (status === 401 || status === 403) return new Error('CurseForge API Key 無效、尚未啟用或沒有此 API 的存取權限');
  if (status === 404) return new Error('CurseForge 找不到指定的專案或檔案');
  if (status === 429) return new Error('CurseForge API 暫時達到請求限制，請稍後再試');
  return new Error(`CurseForge API 回傳 HTTP ${status}`);
}

async function curseForgeRequest<T>(path: string, options: { method?: 'GET' | 'POST'; body?: unknown; apiVersion?: 1 | 2 } = {}): Promise<T> {
  const key = requireOfficialApiKey();
  const base = options.apiVersion === 2 ? CURSEFORGE_API_V2 : CURSEFORGE_API_V1;
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'x-api-key': key,
      'User-Agent': config.curseForgeUserAgent,
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw errorForStatus(response.status);
  return response.json() as Promise<T>;
}

export function curseForgeLoaderType(loader: string | null | undefined): number | null {
  switch ((loader ?? '').trim().toLowerCase()) {
    case 'forge': return CurseForgeModLoaderType.Forge;
    case 'fabric': return CurseForgeModLoaderType.Fabric;
    case 'quilt': return CurseForgeModLoaderType.Quilt;
    case 'neoforge': return CurseForgeModLoaderType.NeoForge;
    default: return null;
  }
}

export function curseForgeLoaderName(value: number | null | undefined): CurseForgeLoader | null {
  switch (value) {
    case CurseForgeModLoaderType.Forge: return 'forge';
    case CurseForgeModLoaderType.Fabric: return 'fabric';
    case CurseForgeModLoaderType.Quilt: return 'quilt';
    case CurseForgeModLoaderType.NeoForge: return 'neoforge';
    default: return null;
  }
}

export function curseForgeReleaseType(value: number | null | undefined): 'release' | 'beta' | 'alpha' {
  if (value === CurseForgeFileReleaseType.Beta) return 'beta';
  if (value === CurseForgeFileReleaseType.Alpha) return 'alpha';
  return 'release';
}

function searchSortField(index: string): number | null {
  switch (index) {
    case 'updated': return CurseForgeModsSearchSortField.LastUpdated;
    case 'newest': return CurseForgeModsSearchSortField.ReleasedDate;
    case 'downloads': return CurseForgeModsSearchSortField.TotalDownloads;
    case 'follows': return CurseForgeModsSearchSortField.Popularity;
    case 'relevance':
    default: return null;
  }
}

function htmlToPlainText(value: string | null | undefined): string {
  let text = value?.trim() ?? '';
  if (!text) return '';
  text = text
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return text;
}

function compactBasicInfo(summary: string | undefined, descriptionHtml: string | null) {
  const headline = summary?.trim() ?? '';
  const description = htmlToPlainText(descriptionHtml);
  const body = description && !description.toLowerCase().startsWith(headline.toLowerCase()) ? description : '';
  const combined = [headline, body].filter(Boolean).join('\n\n').trim();
  if (!combined) return 'CurseForge 官方 API 尚未提供可顯示的公開簡介。';
  return combined.length > 1200 ? `${combined.slice(0, 1197).trimEnd()}...` : combined;
}

function projectUrl(project: CurseForgeMod) {
  if (project.links?.websiteUrl) return project.links.websiteUrl;
  const section = project.classId === CURSEFORGE_MODPACK_CLASS_ID ? 'modpacks' : 'mc-mods';
  return project.slug ? `https://www.curseforge.com/minecraft/${section}/${project.slug}` : null;
}

// ---- Official endpoint helpers ------------------------------------------------

export async function getCurseForgeGames(index = 0, pageSize = 50) {
  const params = new URLSearchParams({ index: String(Math.max(0, index)), pageSize: String(Math.max(1, Math.min(50, pageSize))) });
  return curseForgeRequest<ApiResponse<any[]>>(`/games?${params}`);
}

export async function getCurseForgeGame(gameId: number) {
  return (await curseForgeRequest<ApiResponse<any>>(`/games/${gameId}`)).data;
}

export async function getCurseForgeGameVersions(gameId: number) {
  return (await curseForgeRequest<ApiResponse<any[]>>(`/games/${gameId}/versions`)).data;
}

export async function getCurseForgeGameVersionTypes(gameId: number) {
  return (await curseForgeRequest<ApiResponse<any[]>>(`/games/${gameId}/version-types`)).data;
}

export async function getCurseForgeGameVersionsV2(gameId: number) {
  return (await curseForgeRequest<ApiResponse<any[]>>(`/games/${gameId}/versions`, { apiVersion: 2 })).data;
}

export async function getCurseForgeCategories(options: { gameId?: number; classId?: number | null; classesOnly?: boolean } = {}) {
  const params = new URLSearchParams({ gameId: String(options.gameId ?? CURSEFORGE_MINECRAFT_GAME_ID) });
  if (options.classId != null) params.set('classId', String(options.classId));
  if (options.classesOnly != null) params.set('classesOnly', String(options.classesOnly));
  return (await curseForgeRequest<ApiResponse<CurseForgeCategory[]>>(`/categories?${params}`)).data;
}

export async function searchCurseForgeProjects(options: {
  query: string;
  offset: number;
  limit: number;
  index: string;
  classId: number;
  gameVersion?: string | null;
  loader?: string | null;
  categoryId?: number | null;
  slug?: string | null;
}) {
  const params = new URLSearchParams({
    gameId: String(CURSEFORGE_MINECRAFT_GAME_ID),
    classId: String(options.classId),
    index: String(Math.max(0, options.offset)),
    pageSize: String(Math.max(1, Math.min(50, options.limit))),
  });
  if (options.query.trim()) params.set('searchFilter', options.query.trim());
  if (options.slug?.trim()) params.set('slug', options.slug.trim());
  if (options.categoryId != null) params.set('categoryId', String(options.categoryId));
  const gameVersion = options.gameVersion?.trim() ?? '';
  if (gameVersion) params.set('gameVersion', gameVersion);
  const loaderType = curseForgeLoaderType(options.loader);
  // CurseForge documents modLoaderType as coupled with gameVersion for Search Mods.
  if (loaderType != null && gameVersion) params.set('modLoaderType', String(loaderType));
  const field = searchSortField(options.index);
  if (field != null) {
    params.set('sortField', String(field));
    params.set('sortOrder', 'desc');
  }
  const response = await curseForgeRequest<ApiResponse<CurseForgeMod[]>>(`/mods/search?${params}`);
  return {
    data: response.data,
    pagination: {
      index: Number(response.pagination?.index ?? options.offset),
      pageSize: Number(response.pagination?.pageSize ?? options.limit),
      resultCount: Number(response.pagination?.resultCount ?? response.data.length),
      totalCount: Number(response.pagination?.totalCount ?? response.data.length),
    },
  };
}

export async function getCurseForgeFingerprintMatches(fingerprints: number[], gameId = CURSEFORGE_MINECRAFT_GAME_ID) {
  const values = [...new Set(fingerprints.map((value) => Number(value) >>> 0).filter((value) => value > 0))];
  if (!values.length) return { exactMatches: [], exactFingerprints: [], partialMatches: [], unmatchedFingerprints: [] } satisfies CurseForgeFingerprintMatchesResult;
  return (await curseForgeRequest<ApiResponse<CurseForgeFingerprintMatchesResult>>(`/fingerprints/${gameId}`, {
    method: 'POST', body: { fingerprints: values },
  })).data;
}

export async function getCurseForgeMod(modId: string | number) {
  return (await curseForgeRequest<ApiResponse<CurseForgeMod>>(`/mods/${encodeURIComponent(String(modId))}`)).data;
}

export async function getCurseForgeModsByIds(modIds: Array<string | number>, filterPcOnly: boolean | null = null) {
  const ids = [...new Set(modIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];
  if (!ids.length) return [] as CurseForgeMod[];
  const body: { modIds: number[]; filterPcOnly?: boolean | null } = { modIds: ids };
  if (filterPcOnly !== null) body.filterPcOnly = filterPcOnly;
  return (await curseForgeRequest<ApiResponse<CurseForgeMod[]>>('/mods', { method: 'POST', body })).data;
}

export async function getCurseForgeFeaturedMods(gameVersionTypeId?: number | null) {
  const body: { gameId: number; excludedModIds: number[]; gameVersionTypeId?: number } = {
    gameId: CURSEFORGE_MINECRAFT_GAME_ID,
    excludedModIds: [],
  };
  if (gameVersionTypeId != null) body.gameVersionTypeId = gameVersionTypeId;
  return curseForgeRequest<any>('/mods/featured', { method: 'POST', body });
}

export async function getCurseForgeModDescription(modId: string | number) {
  return (await curseForgeRequest<ApiResponse<string>>(`/mods/${encodeURIComponent(String(modId))}/description`)).data ?? '';
}

export async function getCurseForgeFiles(modId: string | number, options: {
  gameVersion?: string | null;
  loader?: string | null;
  gameVersionTypeId?: number | null;
  index?: number;
  pageSize?: number;
} = {}) {
  const params = new URLSearchParams({
    index: String(Math.max(0, options.index ?? 0)),
    pageSize: String(Math.max(1, Math.min(50, options.pageSize ?? 50))),
  });
  if (options.gameVersion?.trim()) params.set('gameVersion', options.gameVersion.trim());
  const loaderType = curseForgeLoaderType(options.loader);
  if (loaderType != null) params.set('modLoaderType', String(loaderType));
  if (options.gameVersionTypeId != null) params.set('gameVersionTypeId', String(options.gameVersionTypeId));
  const response = await curseForgeRequest<ApiResponse<CurseForgeFile[]>>(`/mods/${encodeURIComponent(String(modId))}/files?${params}`);
  return { data: response.data, pagination: response.pagination ?? {} };
}


export async function getCurseForgeFile(modId: string | number, fileId: string | number) {
  return (await curseForgeRequest<ApiResponse<CurseForgeFile>>(`/mods/${encodeURIComponent(String(modId))}/files/${encodeURIComponent(String(fileId))}`)).data;
}

export async function getCurseForgeFilesByIds(fileIds: Array<string | number>) {
  const ids = [...new Set(fileIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];
  if (!ids.length) return [] as CurseForgeFile[];
  return (await curseForgeRequest<ApiResponse<CurseForgeFile[]>>('/mods/files', { method: 'POST', body: { fileIds: ids } })).data;
}

export async function getCurseForgeFileChangelog(modId: string | number, fileId: string | number) {
  return (await curseForgeRequest<ApiResponse<string>>(`/mods/${encodeURIComponent(String(modId))}/files/${encodeURIComponent(String(fileId))}/changelog`)).data ?? '';
}

export async function getCurseForgeDownloadUrl(modId: string | number, fileId: string | number) {
  const response = await curseForgeRequest<ApiResponse<string | null>>(`/mods/${encodeURIComponent(String(modId))}/files/${encodeURIComponent(String(fileId))}/download-url`);
  if (!response.data) throw new Error('此 CurseForge 檔案沒有可供第三方取得的下載網址；可能是作者未允許第三方散布');
  const parsed = new URL(response.data);
  if (parsed.protocol !== 'https:') throw new Error('CurseForge 回傳了不安全的下載網址');
  return parsed.toString();
}

export async function getCurseForgeMinecraftVersions(sortDescending = true) {
  const params = new URLSearchParams({ sortDescending: String(sortDescending) });
  return (await curseForgeRequest<ApiResponse<any[]>>(`/minecraft/version?${params}`)).data;
}

export async function getCurseForgeMinecraftVersion(gameVersionString: string) {
  return (await curseForgeRequest<ApiResponse<any>>(`/minecraft/version/${encodeURIComponent(gameVersionString)}`)).data;
}

export async function getCurseForgeMinecraftModLoaders(options: { version?: string | null; includeAll?: boolean } = {}) {
  const params = new URLSearchParams();
  if (options.version?.trim()) params.set('version', options.version.trim());
  if (options.includeAll != null) params.set('includeAll', String(options.includeAll));
  const suffix = params.size ? `?${params}` : '';
  return (await curseForgeRequest<ApiResponse<any[]>>(`/minecraft/modloader${suffix}`)).data;
}

export async function getCurseForgeMinecraftModLoader(modLoaderName: string) {
  return (await curseForgeRequest<ApiResponse<any>>(`/minecraft/modloader/${encodeURIComponent(modLoaderName)}`)).data;
}

// ---- Analysis -----------------------------------------------------------------

function latestIndexLoaders(project: CurseForgeMod) {
  return (project.latestFilesIndexes ?? [])
    .map((entry) => curseForgeLoaderName(entry.modLoader))
    .filter((value): value is CurseForgeLoader => value !== null);
}

function latestIndexVersions(project: CurseForgeMod) {
  return (project.latestFilesIndexes ?? []).map((entry) => entry.gameVersion?.trim() ?? '').filter(Boolean);
}

async function buildRelations(files: CurseForgeFile[]) {
  const raw = new Map<string, { modId: string | number; relationType: number }>();
  for (const file of files) {
    for (const dependency of file.dependencies ?? []) {
      const key = `${dependency.modId}:${dependency.relationType}`;
      if (!raw.has(key)) raw.set(key, dependency);
      if (raw.size >= 50) break;
    }
    if (raw.size >= 50) break;
  }
  if (!raw.size) return [] as CurseForgeProjectRelation[];

  const dependencies = [...raw.values()];
  let mods: CurseForgeMod[] = [];
  try {
    mods = await getCurseForgeModsByIds(dependencies.map((item) => item.modId));
  } catch {
    // Relation metadata is useful even if the secondary batch lookup fails.
  }
  const byId = new Map(mods.map((mod) => [String(mod.id), mod]));
  return dependencies.map((dependency) => {
    const project = byId.get(String(dependency.modId));
    return {
      name: project?.name ?? `Mod ${dependency.modId}`,
      slug: project?.slug ?? null,
      url: project ? projectUrl(project) : null,
      downloads: Number(project?.downloadCount ?? 0),
      updated: project?.dateModified ?? null,
      relationType: curseForgeRelationName(dependency.relationType),
    } satisfies CurseForgeProjectRelation;
  });
}

export async function analyzeCurseForgeProject(modId: string | number, target: { minecraftVersion?: string | null; loader?: string | null } = {}): Promise<CurseForgeProjectAnalysis> {
  const targetMinecraftVersion = target.minecraftVersion?.trim() || null;
  const targetLoader = target.loader?.trim().toLowerCase() || null;

  const projectPromise = getCurseForgeMod(modId);
  const descriptionPromise = getCurseForgeModDescription(modId).catch(() => '');
  const filesPromise = getCurseForgeFiles(modId, { pageSize: 50 });
  const targetFilesPromise = targetMinecraftVersion || targetLoader
    ? getCurseForgeFiles(modId, { gameVersion: targetMinecraftVersion, loader: targetLoader, pageSize: 50 }).catch(() => ({ data: [] as CurseForgeFile[], pagination: {} }))
    : null;

  const [project, descriptionHtml, fileResponse, targetFileResponse] = await Promise.all([
    projectPromise,
    descriptionPromise,
    filesPromise,
    targetFilesPromise ?? Promise.resolve(null),
  ]);
  const files = fileResponse.data;
  const relations = await buildRelations(files);
  const minecraftVersions = [...new Set([
    ...latestIndexVersions(project),
    ...(project.latestFiles ?? []).flatMap((file) => curseForgeMinecraftVersions(file)),
    ...files.flatMap((file) => curseForgeMinecraftVersions(file)),
  ])].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  const loaders = [...new Set([
    ...latestIndexLoaders(project),
    ...(project.latestFiles ?? []).flatMap((file) => curseForgeFileLoaders(file)),
    ...files.flatMap((file) => curseForgeFileLoaders(file)),
  ])];

  let targetCompatibility: CurseForgeProjectAnalysis['targetCompatibility'] = 'unknown';
  let targetCompatibilityReason = '未指定 Minecraft 版本或 Loader，因此不執行目前伺服器相容性判斷。';
  if (targetMinecraftVersion || targetLoader) {
    const matching = targetFileResponse?.data ?? [];
    targetCompatibility = matching.length ? 'compatible' : files.length ? 'no-match' : 'unknown';
    targetCompatibilityReason = targetCompatibility === 'compatible'
      ? `CurseForge 官方 Get Mod Files 找到 ${matching.length} 個符合目前 Minecraft／Loader 條件的檔案。`
      : targetCompatibility === 'no-match'
        ? 'CurseForge 官方 Get Mod Files 沒有找到符合目前 Minecraft／Loader 條件的檔案。'
        : 'CurseForge 尚未提供足夠檔案資料可判定相容性。';
  }

  const latest = [...files].sort((a, b) => Date.parse(b.fileDate ?? '0') - Date.parse(a.fileDate ?? '0'))[0] ?? null;
  const dependencies = relations.filter((item) => item.relationType === 'RequiredDependency' || item.relationType === 'OptionalDependency');
  const warnings = [
    'CurseForge Core API 的 Get Mod（Details）與 Get Mod Description 都沒有正式 client/server Environment 欄位，因此官方 API 分析不會推測 Environment。',
    'CurseForge 官方 API 僅用於專案、版本、Loader、Dependencies 與檔案資訊；官方 schema 未提供 Environment。',
    '關聯專案來自 File.dependencies；官方 Core API 沒有提供反向 dependents 查詢，因此不會虛構「誰依賴此模組」。',
  ];

  return {
    provider: 'curseforge',
    source: 'official',
    projectId: String(project.id),
    slug: project.slug,
    title: project.name,
    author: project.authors?.map((item) => item.name).filter((value): value is string => Boolean(value)).join(', ') || '未知',
    basicInfo: compactBasicInfo(project.summary, descriptionHtml),
    projectUrl: projectUrl(project),
    categories: (project.categories ?? []).map((item) => item.name ?? item.slug ?? '').filter(Boolean),
    license: null,
    relations,
    dependencies,
    dependents: [],
    relationsChecked: relations.length,
    serverSupport: 'unknown',
    serverSupportConfidence: 'low',
    serverSupportReason: 'CurseForge 官方 Core API 無法直接判定 Client／Server side。',
    minecraftVersions,
    loaders,
    filesChecked: files.length,
    latestFile: latest ? {
      fileName: latest.fileName,
      displayName: latest.displayName ?? latest.fileName,
      publishedAt: latest.fileDate ?? null,
    } : null,
    targetMinecraftVersion,
    targetLoader,
    targetCompatibility,
    targetCompatibilityReason,
    warnings,
    analyzedAt: new Date().toISOString(),
  };
}

export function curseForgeFileHash(file: CurseForgeFile) {
  const sha1 = file.hashes?.find((item) => item.algo === CurseForgeHashAlgo.Sha1)?.value;
  if (sha1) return { algorithm: 'sha1' as const, value: sha1 };
  const md5 = file.hashes?.find((item) => item.algo === CurseForgeHashAlgo.Md5)?.value;
  if (md5) return { algorithm: 'md5' as const, value: md5 };
  return null;
}

export function curseForgeFileLoaders(file: CurseForgeFile) {
  const names = new Set<CurseForgeLoader>();
  for (const version of file.gameVersions ?? []) {
    const normalized = version.toLowerCase();
    if (normalized === 'forge') names.add('forge');
    else if (normalized === 'fabric') names.add('fabric');
    else if (normalized === 'quilt') names.add('quilt');
    else if (normalized === 'neoforge') names.add('neoforge');
  }
  return [...names];
}

export function curseForgeMinecraftVersions(file: CurseForgeFile): string[] {
  const loaders = new Set(['forge', 'fabric', 'quilt', 'neoforge', 'cauldron', 'liteloader']);
  return (file.gameVersions ?? []).filter((value) => !loaders.has(value.toLowerCase()));
}

export const CurseForgeRelationType = CurseForgeFileRelationType;
