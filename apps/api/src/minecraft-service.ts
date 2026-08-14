/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, projectRoot } from './config.js';
import { refreshedSystemEnvironment } from './system-environment.js';

const PAPER_API = 'https://fill.papermc.io/v3';
const PURPUR_API = 'https://api.purpurmc.org/v2';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
const MOJANG_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const FORGE_METADATA = `${FORGE_MAVEN}/maven-metadata.xml`;
const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';
const NEOFORGE_METADATA = `${NEOFORGE_MAVEN}/maven-metadata.xml`;

export type JavaInstallation = {
  command: string;
  version: string;
  major: number;
  vendor?: string;
  source: 'PATH' | 'JAVA_HOME' | 'AUTO_DISCOVERY';
};

export type ServerSoftware = 'paper' | 'purpur' | 'vanilla' | 'fabric' | 'folia' | 'forge' | 'neoforge' | 'velocity';

export type SoftwareVersion = {
  version: string;
  minecraftVersion: string;
  recommendedJava: number;
  stable: boolean;
  note?: string;
};

export type SoftwareCatalog = {
  software: ServerSoftware;
  label: string;
  versions: SoftwareVersion[];
  fetchedAt: string;
  requiresEula: boolean;
};

export type PaperCatalog = {
  versions: Array<{ version: string; recommendedJava: number }>;
  fetchedAt: string;
};

export type InstallServerOptions = {
  software: ServerSoftware;
  name: string;
  directory: string;
  version: string;
  minMemoryMb: number;
  maxMemoryMb: number;
  serverPort: number;
  maxPlayers: number;
  motd: string;
  onlineMode: boolean;
  gameMode: 'survival' | 'creative' | 'adventure' | 'spectator';
  difficulty: 'peaceful' | 'easy' | 'normal' | 'hard';
  pvp: boolean;
  viewDistance: number;
  autoStart: boolean;
  acceptEula: boolean;
  loaderVersion?: string;
};

export type InstallPaperOptions = Omit<InstallServerOptions, 'software'>;

type DownloadArtifact = {
  build: string;
  url: string;
  filename: string;
  checksum?: string;
  checksumAlgorithm?: 'sha1' | 'sha256';
  kind?: 'server' | 'installer' | 'proxy';
  loaderVersion?: string;
  installerVersion?: string;
};

function parseJavaOutput(output: string) {
  const versionMatch = output.match(/version\s+"([^"]+)"/i) ?? output.match(/openjdk\s+([0-9][^\s]*)/i);
  if (!versionMatch) return null;
  const version = versionMatch[1]!;
  const first = Number(version.split(/[._-]/)[0]);
  const major = first === 1 ? Number(version.split('.')[1]) : first;
  if (!Number.isFinite(major)) return null;
  const vendor = output.split(/\r?\n/).find((line) => /runtime environment|openjdk|java\(tm\)/i.test(line))?.trim();
  return { version, major, vendor };
}

function resolveJavaExecutable(command: string, env: NodeJS.ProcessEnv) {
  if (path.isAbsolute(command) && fs.existsSync(command)) return command;
  try {
    const resolver = process.platform === 'win32' ? 'where.exe' : 'which';
    const result = spawnSync(resolver, [command], {
      encoding: 'utf8', windowsHide: true, timeout: 5000, env,
    });
    const first = String(result.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    return first || command;
  } catch { return command; }
}

function inspectJava(command: string, source: JavaInstallation['source'], env: NodeJS.ProcessEnv): JavaInstallation | null {
  try {
    const executable = resolveJavaExecutable(command, env);
    const result = spawnSync(executable, ['-version'], {
      encoding: 'utf8', windowsHide: true, timeout: 8000, env,
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const parsed = parseJavaOutput(output);
    if (!parsed) return null;
    return { command: executable, source, ...parsed };
  } catch {
    return null;
  }
}

function windowsJavaHomeCandidates(env: NodeJS.ProcessEnv) {
  if (process.platform !== 'win32') return [] as string[];

  const roots = [
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Java'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Eclipse Adoptium'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Microsoft'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Amazon Corretto'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Zulu'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'BellSoft'),
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Eclipse Adoptium') : '',
    env.USERPROFILE ? path.join(env.USERPROFILE, '.jdks') : '',
  ].filter(Boolean);

  const result: string[] = [];
  for (const root of roots) {
    try {
      if (!fs.statSync(root).isDirectory()) continue;
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const home = path.join(root, entry.name);
        const java = path.join(home, 'bin', 'java.exe');
        if (fs.existsSync(java)) result.push(java);
        const nestedJre = path.join(home, 'jre', 'bin', 'java.exe');
        if (fs.existsSync(nestedJre)) result.push(nestedJre);
      }
    } catch {
      // Missing vendor directories are normal.
    }
  }
  return result;
}

export function detectJavaInstallations(): JavaInstallation[] {
  // Read current machine/user environment every time. This deliberately avoids a startup
  // cache so Java installed while BlockPilotMC is running becomes visible immediately.
  const env = refreshedSystemEnvironment();
  const candidates: Array<{ command: string; source: JavaInstallation['source'] }> = [
    { command: 'java', source: 'PATH' },
  ];

  if (env.JAVA_HOME) {
    candidates.push({
      command: path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'),
      source: 'JAVA_HOME',
    });
  }

  for (const command of windowsJavaHomeCandidates(env)) {
    candidates.push({ command, source: 'AUTO_DISCOVERY' });
  }

  const seen = new Set<string>();
  const result: JavaInstallation[] = [];
  for (const candidate of candidates) {
    const detected = inspectJava(candidate.command, candidate.source, env);
    if (!detected) continue;
    const key = path.resolve(detected.command).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(detected);
  }
  return result.sort((a, b) => b.major - a.major || a.command.localeCompare(b.command));
}

export function recommendedJavaVersion(minecraftVersion: string) {
  const clean = minecraftVersion.trim();
  const yearStyle = Number(clean.split('.')[0]);
  if (yearStyle >= 26) return 25;
  const parts = clean.split('.').map(Number);
  if (parts[0] !== 1) return 21;
  const minor = parts[1] ?? 0;
  const patch = parts[2] ?? 0;
  if (minor > 20 || (minor === 20 && patch >= 5)) return 21;
  if (minor >= 17) return 17;
  if (minor === 16 && patch >= 5) return 16;
  if (minor >= 12) return 11;
  return 8;
}

function versionParts(version: string) {
  return version.split(/[.-]/).map((part) => Number(part.replace(/\D/g, '')) || 0);
}

function compareVersionsDesc(a: string, b: string) {
  const aa = versionParts(a);
  const bb = versionParts(b);
  for (let i = 0; i < Math.max(aa.length, bb.length); i += 1) {
    const diff = (bb[i] ?? 0) - (aa[i] ?? 0);
    if (diff) return diff;
  }
  return b.localeCompare(a);
}

async function fetchText(url: string, userAgent = config.paperUserAgent): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': userAgent, Accept: '*/*' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`下載服務回應 HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T>(url: string, userAgent = config.paperUserAgent): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`下載服務回應 HTTP ${response.status}`);
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

async function paperFetch<T>(endpoint: string): Promise<T> {
  return fetchJson<T>(`${PAPER_API}${endpoint}`);
}

async function paperProjectCatalog(project: 'paper' | 'folia' | 'velocity') {
  const data = await paperFetch<{ versions?: Record<string, string[]>; ok?: boolean; message?: string }>(`/projects/${project}`);
  if (data.ok === false) throw new Error(data.message || `無法取得 ${project} 版本`);
  return [...new Set(Object.values(data.versions ?? {}).flat())].sort(compareVersionsDesc);
}

function mavenVersions(xml: string) {
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((match) => match[1]!.trim()).filter(Boolean);
}

function forgeMinecraftVersion(version: string) {
  return version.split('-')[0] ?? version;
}

function neoForgeMinecraftVersion(version: string) {
  const match = version.match(/^(\d+)\.(\d+)(?:\.|$)/);
  if (!match) return version;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major >= 26 ? `${major}.${minor}` : `1.${major}.${minor}`;
}

function newestPerMinecraft(versions: string[], mapper: (version: string) => string, preferStable = false) {
  const grouped = new Map<string, string[]>();
  for (const version of versions) {
    const minecraft = mapper(version);
    if (!/^((1\.\d+)|2\d)(\.\d+)?$/.test(minecraft)) continue;
    const values = grouped.get(minecraft) ?? [];
    values.push(version);
    grouped.set(minecraft, values);
  }
  return [...grouped.entries()].map(([minecraftVersion, values]) => {
    const sorted = values.sort(compareVersionsDesc);
    const stable = preferStable ? sorted.find((value) => !/(beta|alpha|snapshot|rc)/i.test(value)) : sorted[0];
    return { minecraftVersion, version: stable ?? sorted[0]! };
  }).sort((a, b) => compareVersionsDesc(a.minecraftVersion, b.minecraftVersion)).slice(0, 120);
}

function softwareMinecraftVersion(software: ServerSoftware, version: string) {
  if (software === 'forge') return forgeMinecraftVersion(version);
  if (software === 'neoforge') return neoForgeMinecraftVersion(version);
  if (software === 'velocity') return version;
  return version;
}

function softwareRequiredJava(software: ServerSoftware, version: string) {
  if (software === 'velocity') return 21;
  return recommendedJavaVersion(softwareMinecraftVersion(software, version));
}


/**
 * Return loader/core versions compatible with one Minecraft version. The archive/modpack
 * converter uses this to preselect the detected version while still allowing an
 * administrator to choose another compatible build from the official repositories.
 */
export async function getCompatibleCoreVersions(
  software: 'vanilla' | 'fabric' | 'forge' | 'neoforge',
  minecraftVersion: string,
): Promise<string[]> {
  const mc = minecraftVersion.trim();
  if (!mc) return [];
  if (software === 'vanilla') return [mc];
  if (software === 'fabric') {
    const rows = await fetchJson<Array<{ loader?: { version?: string; stable?: boolean } }>>(`${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}`);
    return [...new Set(rows.map((row) => String(row.loader?.version ?? '').trim()).filter(Boolean))]
      .sort(compareVersionsDesc).slice(0, 100);
  }
  if (software === 'forge') {
    const xml = await fetchText(FORGE_METADATA);
    return mavenVersions(xml)
      .filter((version) => version.startsWith(`${mc}-`))
      .map((version) => version.slice(mc.length + 1))
      .sort(compareVersionsDesc).slice(0, 100);
  }
  const xml = await fetchText(NEOFORGE_METADATA);
  return mavenVersions(xml)
    .filter((version) => neoForgeMinecraftVersion(version) === mc)
    .sort(compareVersionsDesc).slice(0, 100);
}

export async function getPaperCatalog(): Promise<PaperCatalog> {
  const versions = (await paperProjectCatalog('paper'))
    .map((version) => ({ version, recommendedJava: recommendedJavaVersion(version) }));
  return { versions, fetchedAt: new Date().toISOString() };
}

export async function getSoftwareCatalog(software: ServerSoftware): Promise<SoftwareCatalog> {
  let versions: SoftwareVersion[] = [];
  if (software === 'paper' || software === 'folia') {
    versions = (await paperProjectCatalog(software)).map((version) => ({
      version, minecraftVersion: version, recommendedJava: recommendedJavaVersion(version), stable: true,
      note: software === 'folia' ? '區域多執行緒核心；插件必須明確支援 Folia' : undefined,
    }));
  } else if (software === 'velocity') {
    versions = (await paperProjectCatalog('velocity')).map((version) => ({
      version, minecraftVersion: version, recommendedJava: 21, stable: true,
      note: 'Minecraft 代理伺服器，不是獨立遊戲世界核心',
    }));
  } else if (software === 'purpur') {
    const data = await fetchJson<{ versions?: string[] }>(`${PURPUR_API}/purpur`);
    versions = (data.versions ?? []).sort(compareVersionsDesc).map((version) => ({
      version, minecraftVersion: version, recommendedJava: recommendedJavaVersion(version), stable: true,
    }));
  } else if (software === 'vanilla') {
    const data = await fetchJson<{ versions?: Array<{ id: string; type: string }> }>(MOJANG_MANIFEST);
    versions = (data.versions ?? []).filter((item) => item.type === 'release').slice(0, 120).map((item) => ({
      version: item.id, minecraftVersion: item.id, recommendedJava: recommendedJavaVersion(item.id), stable: true,
    }));
  } else if (software === 'fabric') {
    const data = await fetchJson<Array<{ version: string; stable: boolean }>>(`${FABRIC_META}/versions/game`);
    versions = data.filter((item) => item.stable).slice(0, 120).map((item) => ({
      version: item.version, minecraftVersion: item.version, recommendedJava: recommendedJavaVersion(item.version), stable: true,
      note: '安裝 Fabric Loader；多數模組另需 Fabric API',
    }));
  } else if (software === 'forge') {
    const xml = await fetchText(FORGE_METADATA);
    versions = newestPerMinecraft(mavenVersions(xml), forgeMinecraftVersion).map((item) => ({
      version: item.version, minecraftVersion: item.minecraftVersion,
      recommendedJava: recommendedJavaVersion(item.minecraftVersion), stable: true,
      note: `Forge ${item.version.slice(item.minecraftVersion.length + 1)}（每個 Minecraft 版本選最新建置）`,
    }));
  } else if (software === 'neoforge') {
    const xml = await fetchText(NEOFORGE_METADATA);
    versions = newestPerMinecraft(mavenVersions(xml), neoForgeMinecraftVersion, true).map((item) => ({
      version: item.version, minecraftVersion: item.minecraftVersion,
      recommendedJava: recommendedJavaVersion(item.minecraftVersion),
      stable: !/(beta|alpha|snapshot|rc)/i.test(item.version),
      note: `NeoForge ${item.version}${/(beta|alpha|snapshot|rc)/i.test(item.version) ? '（預覽版）' : ''}`,
    }));
  }
  const labels: Record<ServerSoftware, string> = {
    paper: 'Paper', purpur: 'Purpur', vanilla: 'Vanilla', fabric: 'Fabric', folia: 'Folia',
    forge: 'Forge', neoforge: 'NeoForge', velocity: 'Velocity',
  };
  return { software, label: labels[software], versions, fetchedAt: new Date().toISOString(), requiresEula: software !== 'velocity' };
}

async function resolveStablePaperBuild(project: 'paper' | 'folia' | 'velocity', version: string): Promise<DownloadArtifact> {
  const builds = await paperFetch<Array<any> | { ok?: boolean; message?: string }>(`/projects/${project}/versions/${encodeURIComponent(version)}/builds`);
  if (!Array.isArray(builds)) throw new Error(builds.message || `找不到 ${project} ${version}`);
  const stable = builds.find((build) => build.channel === 'STABLE' && build.downloads?.['server:default']?.url)
    ?? builds.find((build) => build.downloads?.['server:default']?.url);
  if (!stable) throw new Error(`${project} ${version} 目前沒有可下載建置`);
  return {
    build: String(stable.id ?? stable.number ?? ''),
    url: String(stable.downloads['server:default'].url),
    filename: project === 'velocity' ? 'velocity.jar' : `${project}.jar`,
    checksum: stable.downloads['server:default'].checksums?.sha256 as string | undefined,
    checksumAlgorithm: 'sha256',
    kind: project === 'velocity' ? 'proxy' : 'server',
  };
}

async function resolvePurpurBuild(version: string): Promise<DownloadArtifact> {
  const data = await fetchJson<{ builds?: { latest?: string | number; all?: Array<string | number> } }>(`${PURPUR_API}/purpur/${encodeURIComponent(version)}`);
  const build = String(data.builds?.latest ?? data.builds?.all?.at(-1) ?? 'latest');
  return {
    build,
    url: `${PURPUR_API}/purpur/${encodeURIComponent(version)}/${encodeURIComponent(build)}/download`,
    filename: 'purpur.jar', kind: 'server',
  };
}

async function resolveVanillaBuild(version: string): Promise<DownloadArtifact> {
  const manifest = await fetchJson<{ versions?: Array<{ id: string; url: string }> }>(MOJANG_MANIFEST);
  const selected = manifest.versions?.find((item) => item.id === version);
  if (!selected) throw new Error(`找不到 Minecraft Vanilla ${version}`);
  const metadata = await fetchJson<{ downloads?: { server?: { url: string; sha1?: string } } }>(selected.url);
  const server = metadata.downloads?.server;
  if (!server?.url) throw new Error(`Minecraft ${version} 沒有可下載的伺服器核心`);
  return {
    build: version, url: server.url, filename: 'server.jar', checksum: server.sha1,
    checksumAlgorithm: 'sha1', kind: 'server',
  };
}

async function resolveFabricBuild(version: string, requestedLoaderVersion?: string): Promise<DownloadArtifact> {
  const [loaders, installers] = await Promise.all([
    fetchJson<Array<{ version: string; stable: boolean }>>(`${FABRIC_META}/versions/loader`),
    fetchJson<Array<{ version: string; stable: boolean }>>(`${FABRIC_META}/versions/installer`),
  ]);
  const loader = requestedLoaderVersion
    ? loaders.find((item) => item.version === requestedLoaderVersion)
    : loaders.find((item) => item.stable) ?? loaders[0];
  const installer = installers.find((item) => item.stable) ?? installers[0];
  if (!loader || !installer) throw new Error(requestedLoaderVersion ? `找不到 Fabric Loader ${requestedLoaderVersion}` : '無法取得 Fabric Loader 或 Installer 版本');
  return {
    build: `loader-${loader.version}`,
    url: `${FABRIC_META}/versions/loader/${encodeURIComponent(version)}/${encodeURIComponent(loader.version)}/${encodeURIComponent(installer.version)}/server/jar`,
    filename: 'fabric-server.jar', kind: 'server', loaderVersion: loader.version, installerVersion: installer.version,
  };
}

async function resolveForgeInstaller(version: string): Promise<DownloadArtifact> {
  if (!/^.+-.+$/.test(version)) throw new Error('Forge 版本格式不正確');
  const filename = `forge-${version}-installer.jar`;
  const url = `${FORGE_MAVEN}/${encodeURIComponent(version)}/${filename}`;
  let checksum: string | undefined;
  try { checksum = (await fetchText(`${url}.sha1`)).trim().split(/\s+/)[0]; } catch { /* checksum service can be temporarily unavailable */ }
  return { build: version, url, filename, checksum, checksumAlgorithm: checksum ? 'sha1' : undefined, kind: 'installer' };
}

async function resolveNeoForgeInstaller(version: string): Promise<DownloadArtifact> {
  const filename = `neoforge-${version}-installer.jar`;
  const url = `${NEOFORGE_MAVEN}/${encodeURIComponent(version)}/${filename}`;
  let checksum: string | undefined;
  try { checksum = (await fetchText(`${url}.sha1`)).trim().split(/\s+/)[0]; } catch { /* checksum service can be temporarily unavailable */ }
  return { build: version, url, filename, checksum, checksumAlgorithm: checksum ? 'sha1' : undefined, kind: 'installer' };
}

async function resolveArtifact(software: ServerSoftware, version: string, loaderVersion?: string) {
  if (software === 'paper' || software === 'folia' || software === 'velocity') return resolveStablePaperBuild(software, version);
  if (software === 'purpur') return resolvePurpurBuild(version);
  if (software === 'vanilla') return resolveVanillaBuild(version);
  if (software === 'fabric') return resolveFabricBuild(version, loaderVersion);
  if (software === 'forge') return resolveForgeInstaller(version);
  return resolveNeoForgeInstaller(version);
}

function quoteCommand(value: string) {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function ensureInstallDirectory(directory: string) {
  const resolved = path.resolve(directory);
  const project = path.resolve(projectRoot);
  const protectedDirectories = [
    config.dataDir,
    path.join(projectRoot, 'apps'),
    path.join(projectRoot, 'docs'),
    path.join(projectRoot, 'scripts'),
    path.join(projectRoot, 'examples'),
    path.join(projectRoot, 'node_modules'),
  ].map((item) => path.resolve(item));
  const insideProtected = protectedDirectories.some((item) => resolved === item || resolved.startsWith(`${item}${path.sep}`));
  if (resolved === path.parse(resolved).root || resolved === project || insideProtected) {
    throw new Error('不能將 Minecraft 安裝到磁碟根目錄、面板程式目錄或資料庫目錄');
  }
  fs.mkdirSync(resolved, { recursive: true });
  const entries = fs.readdirSync(resolved).filter((entry) => !['desktop.ini', '.DS_Store'].includes(entry));
  if (entries.length > 0) throw new Error('一鍵安裝只能使用空白資料夾；既有伺服器請使用「匯入現有伺服器」');
  return resolved;
}

function propertiesText(options: InstallServerOptions) {
  const motd = options.motd.replace(/[\r\n]/g, ' ').slice(0, 120);
  return [
    '# Generated by BlockPilot Minecraft Panel',
    `server-port=${options.serverPort}`,
    `max-players=${options.maxPlayers}`,
    `motd=${motd}`,
    `online-mode=${options.onlineMode}`,
    `gamemode=${options.gameMode}`,
    `difficulty=${options.difficulty}`,
    `pvp=${options.pvp}`,
    `view-distance=${options.viewDistance}`,
    'simulation-distance=10',
    'enable-command-block=false',
    'spawn-protection=16',
    'white-list=false',
    'allow-flight=false',
    'enable-rcon=false',
    'enable-query=false',
    '',
  ].join('\n');
}

function velocityConfigText(options: InstallServerOptions) {
  const motd = options.motd.replace(/[\r\n"]/g, ' ').slice(0, 120);
  return [
    '# Generated by BlockPilot Minecraft Panel',
    'config-version = "2.7"',
    `bind = "0.0.0.0:${options.serverPort}"`,
    `motd = "${motd}"`,
    `show-max-players = ${options.maxPlayers}`,
    `online-mode = ${options.onlineMode}`,
    'force-key-authentication = true',
    'prevent-client-proxy-connections = false',
    'player-info-forwarding-mode = "NONE"',
    'forwarding-secret-file = "forwarding.secret"',
    'announce-forge = false',
    'kick-existing-players = false',
    'ping-passthrough = "DISABLED"',
    'enable-player-address-logging = true',
    '',
    '[servers]',
    '',
    '[forced-hosts]',
    '',
    '[advanced]',
    'compression-threshold = 256',
    'compression-level = -1',
    'login-ratelimit = 3000',
    'connection-timeout = 5000',
    'read-timeout = 30000',
    'haproxy-protocol = false',
    'tcp-fast-open = false',
    'bungee-plugin-message-channel = true',
    'show-ping-requests = false',
    'failover-on-unexpected-server-disconnect = true',
    'announce-proxy-commands = true',
    'log-command-executions = false',
    'log-player-connections = true',
    '',
  ].join('\n');
}

async function downloadArtifact(url: string, tempPath: string, checksum?: string, checksumAlgorithm?: 'sha1' | 'sha256') {
  const response = await fetch(url, { headers: { 'User-Agent': config.paperUserAgent } });
  if (!response.ok || !response.body) throw new Error(`核心下載失敗：HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(tempPath));
  if (checksum && checksumAlgorithm) {
    const digest = crypto.createHash(checksumAlgorithm).update(fs.readFileSync(tempPath)).digest('hex');
    if (digest.toLowerCase() !== checksum.toLowerCase()) throw new Error(`核心 ${checksumAlgorithm.toUpperCase()} 驗證失敗`);
  }
}

async function runModLoaderInstaller(java: JavaInstallation, installerPath: string, directory: string, software: 'forge' | 'neoforge') {
  const logPath = path.join(directory, 'blockpilot-installer.log');
  const output: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(java.command, ['-jar', path.basename(installerPath), '--installServer'], {
      cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let settled = false;
    const capture = (chunk: Buffer | string) => {
      output.push(String(chunk));
      if (output.join('').length > 4 * 1024 * 1024) output.splice(0, Math.max(1, Math.floor(output.length / 3)));
    };
    child.stdout?.on('data', capture);
    child.stderr?.on('data', capture);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`${software === 'forge' ? 'Forge' : 'NeoForge'} Installer 超過 15 分鐘未完成`));
    }, 15 * 60 * 1000);
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${software === 'forge' ? 'Forge' : 'NeoForge'} Installer 結束碼 ${code ?? 'unknown'}；請查看 blockpilot-installer.log`));
    });
  }).finally(() => fs.writeFileSync(logPath, output.join(''), 'utf8'));
  return logPath;
}

function writeInstallMetadata(directory: string, data: Record<string, unknown>) {
  fs.writeFileSync(path.join(directory, 'blockpilot-install.json'), JSON.stringify({ ...data, installedAt: new Date().toISOString() }, null, 2), 'utf8');
}

export async function installMinecraftServer(options: InstallServerOptions) {
  const minecraftVersion = softwareMinecraftVersion(options.software, options.version);
  const requiredJava = softwareRequiredJava(options.software, options.version);
  const installations = detectJavaInstallations();
  const java = installations.filter((item) => item.major >= requiredJava).sort((a, b) => a.major - b.major)[0];
  if (!java) {
    const detected = installations.map((item) => `Java ${item.major}`).join('、') || '未偵測到 Java';
    throw new Error(`${options.software} ${options.version} 需要 Java ${requiredJava} 或更新版本，目前為：${detected}`);
  }
  if (options.software !== 'velocity' && !options.acceptEula) throw new Error('必須同意 Minecraft EULA 才能安裝');

  const directory = ensureInstallDirectory(options.directory);
  const artifact = await resolveArtifact(options.software, options.version, options.loaderVersion);
  const tempPath = path.join(directory, `${artifact.filename}.download`);
  const finalPath = path.join(directory, artifact.filename);
  let command = '';
  let installerLog: string | undefined;

  try {
    await downloadArtifact(artifact.url, tempPath, artifact.checksum, artifact.checksumAlgorithm);
    fs.renameSync(tempPath, finalPath);

    if (artifact.kind === 'installer') {
      installerLog = await runModLoaderInstaller(java, finalPath, directory, options.software as 'forge' | 'neoforge');
      fs.writeFileSync(path.join(directory, 'user_jvm_args.txt'), [
        '# Generated by BlockPilot Minecraft Panel',
        `-Xms${options.minMemoryMb}M`,
        `-Xmx${options.maxMemoryMb}M`,
        '',
      ].join('\n'), 'utf8');
      fs.writeFileSync(path.join(directory, 'eula.txt'), 'eula=true\n', 'utf8');
      fs.writeFileSync(path.join(directory, 'server.properties'), propertiesText(options), 'utf8');
      writeInstallMetadata(directory, {
        provider: options.software, minecraftVersion, build: artifact.build, requiredJava,
        installerFile: artifact.filename, installerLog: path.basename(installerLog),
      });
      const detected = detectMinecraftLaunch({ directory, coreType: options.software, minMemoryMb: options.minMemoryMb, maxMemoryMb: options.maxMemoryMb });
      command = detected.command;
    } else {
      if (options.software === 'velocity') {
        fs.writeFileSync(path.join(directory, 'velocity.toml'), velocityConfigText(options), 'utf8');
        if (!fs.existsSync(path.join(directory, 'forwarding.secret'))) fs.writeFileSync(path.join(directory, 'forwarding.secret'), `${crypto.randomBytes(32).toString('hex')}\n`, 'utf8');
      } else {
        fs.writeFileSync(path.join(directory, 'eula.txt'), 'eula=true\n', 'utf8');
        fs.writeFileSync(path.join(directory, 'server.properties'), propertiesText(options), 'utf8');
      }
      writeInstallMetadata(directory, {
        provider: options.software, minecraftVersion, build: artifact.build,
        loaderVersion: artifact.loaderVersion, installerVersion: artifact.installerVersion, requiredJava,
      });
      command = `${quoteCommand(java.command)} -Xms${options.minMemoryMb}M -Xmx${options.maxMemoryMb}M -jar ${artifact.filename}${options.software === 'velocity' ? '' : ' --nogui'}`;
    }
  } catch (error) {
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* installation directory was blank before this operation */ }
    throw error;
  }

  return {
    software: options.software, directory, command, build: artifact.build, filename: artifact.filename,
    java, requiredJava, minecraftVersion, installerLog,
  };
}

export async function installPaperServer(options: InstallPaperOptions) {
  return installMinecraftServer({ ...options, software: 'paper' });
}

export type MinecraftCoreType = 'vanilla' | 'paper' | 'purpur' | 'fabric' | 'folia' | 'forge' | 'neoforge' | 'velocity' | 'modded' | 'custom';

export type LaunchDetection = {
  directory: string;
  command: string;
  coreType: MinecraftCoreType;
  minecraftVersion: string | null;
  minMemoryMb: number;
  maxMemoryMb: number;
  requiredJava: number | null;
  java: JavaInstallation;
  entryType: 'jar' | 'arguments-file' | 'script';
  entrypoint: string;
  confidence: 'high' | 'medium' | 'low';
  evidence: string[];
  warnings: string[];
  alternatives: Array<{ command: string; entrypoint: string; coreType: MinecraftCoreType }>;
};

type LaunchCandidate = {
  coreType: MinecraftCoreType;
  entryType: LaunchDetection['entryType'];
  entrypoint: string;
  score: number;
  version?: string | null;
  evidence: string;
};

function readableFile(filePath: string) {
  try { return fs.statSync(filePath).isFile(); } catch { return false; }
}

function readableDirectory(directory: string) {
  try { return fs.statSync(directory).isDirectory(); } catch { return false; }
}

function safeRead(filePath: string, maxBytes = 512 * 1024) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return '';
    return fs.readFileSync(filePath, 'utf8');
  } catch { return ''; }
}

function safeJson(filePath: string): any | null {
  try { return JSON.parse(safeRead(filePath)); } catch { return null; }
}

function relativePath(directory: string, filePath: string) {
  return path.relative(directory, filePath).split(path.sep).join('/');
}

function quoteRelative(value: string) {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function quoteArgumentFile(value: string) {
  return /\s/.test(value) ? `@"${value.replace(/"/g, '\\"')}"` : `@${value}`;
}

function minecraftVersionFromText(value: string) {
  const matches = value.match(/(?:^|[^0-9])((?:1\.\d{1,2}(?:\.\d{1,2})?)|(?:2\d\.\d{1,2}(?:\.\d{1,2})?))(?:[^0-9]|$)/);
  return matches?.[1] ?? null;
}

function minecraftVersionFromLogs(directory: string) {
  const text = safeRead(path.join(directory, 'logs', 'latest.log'), 2 * 1024 * 1024);
  if (!text) return null;
  const patterns = [
    /Starting minecraft server version\s+([^\s]+)/i,
    /Loading Minecraft\s+([^\s]+)/i,
    /Minecraft Version:\s*([^\s]+)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].replace(/[,;].*$/, '');
  }
  return null;
}

function versionArgCandidate(directory: string, coreType: 'forge' | 'neoforge') {
  const root = coreType === 'forge'
    ? path.join(directory, 'libraries', 'net', 'minecraftforge', 'forge')
    : path.join(directory, 'libraries', 'net', 'neoforged', 'neoforge');
  if (!readableDirectory(root)) return null;
  const argumentName = process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt';
  const versions = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(compareVersionsDesc);
  for (const versionDirectory of versions) {
    const filePath = path.join(root, versionDirectory, argumentName);
    if (!readableFile(filePath)) continue;
    let minecraftVersion: string | null = null;
    if (coreType === 'forge') minecraftVersion = minecraftVersionFromText(versionDirectory);
    if (!minecraftVersion) minecraftVersion = minecraftVersionFromLogs(directory);
    return { filePath, versionDirectory, minecraftVersion };
  }
  return null;
}

function scriptCandidate(directory: string): LaunchCandidate | null {
  const extension = process.platform === 'win32' ? /\.(?:bat|cmd)$/i : /\.sh$/i;
  const preferred = /^(?:run|start|launch|server|start[-_]?server|server[-_]?start)\.(?:bat|cmd|sh)$/i;
  let names: string[] = [];
  try {
    names = fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && extension.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => {
        const aPreferred = preferred.test(a) ? 1 : 0;
        const bPreferred = preferred.test(b) ? 1 : 0;
        if (aPreferred !== bPreferred) return bPreferred - aPreferred;
        const rank = (name: string) => /start[-_]?server/i.test(name) ? 0 : /^run\./i.test(name) ? 1 : /^start\./i.test(name) ? 2 : 3;
        return rank(a) - rank(b) || a.localeCompare(b);
      });
  } catch { return null; }

  for (const name of names) {
    if (!preferred.test(name)) continue;
    const filePath = path.join(directory, name);
    if (!readableFile(filePath)) continue;
    const scriptText = safeRead(filePath).toLowerCase();
    const coreType: MinecraftCoreType = scriptText.includes('neoforge') ? 'neoforge'
      : scriptText.includes('minecraftforge') || scriptText.includes('forge') ? 'forge'
        : scriptText.includes('fabric') ? 'fabric' : scriptText.includes('velocity') ? 'velocity' : scriptText.includes('folia') ? 'folia' : 'custom';
    return {
      coreType,
      entryType: 'script',
      entrypoint: name,
      score: coreType === 'custom' ? 520 : 760,
      version: minecraftVersionFromText(scriptText) ?? minecraftVersionFromLogs(directory),
      evidence: `找到作者提供的啟動腳本 ${name}`,
    };
  }
  return null;
}

function classifyJar(name: string): Omit<LaunchCandidate, 'entrypoint' | 'evidence'> | null {
  const lower = name.toLowerCase();
  if (!lower.endsWith('.jar')) return null;
  if (/(installer|sources|source|javadoc|client|api|dev-shadow|mapped|slim)/.test(lower)) return null;
  const version = minecraftVersionFromText(lower);
  if (lower.includes('folia')) return { coreType: 'folia', entryType: 'jar', score: 1010, version };
  if (lower.includes('velocity')) return { coreType: 'velocity', entryType: 'jar', score: 1005, version };
  if (lower.includes('purpur')) return { coreType: 'purpur', entryType: 'jar', score: 1000, version };
  if (lower.includes('paper') || lower.includes('paperclip')) return { coreType: 'paper', entryType: 'jar', score: 980, version };
  if (lower.includes('fabric-server-launch') || lower === 'fabric-server.jar') return { coreType: 'fabric', entryType: 'jar', score: 940, version };
  if (lower.includes('neoforge')) return { coreType: 'neoforge', entryType: 'jar', score: 900, version };
  if (/(^|[-_.])forge([-_.]|$)/.test(lower)) return { coreType: 'forge', entryType: 'jar', score: 880, version };
  if (lower === 'server.jar' || lower.startsWith('minecraft_server')) return { coreType: 'vanilla', entryType: 'jar', score: 820, version };
  if (lower.includes('server') || lower.includes('minecraft')) return { coreType: 'custom', entryType: 'jar', score: 360, version };
  return { coreType: 'custom', entryType: 'jar', score: 120, version };
}

function jarCandidates(directory: string) {
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return [] as LaunchCandidate[]; }
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.jar'))
    .map((entry) => {
      const classified = classifyJar(entry.name);
      return classified ? { ...classified, entrypoint: entry.name, evidence: `找到核心檔 ${entry.name}` } : null;
    })
    .filter((item): item is LaunchCandidate => Boolean(item));
}

function coreTypeFromFiles(directory: string): MinecraftCoreType | null {
  if (readableFile(path.join(directory, 'velocity.toml'))) return 'velocity';
  if (readableFile(path.join(directory, 'folia.yml')) || readableFile(path.join(directory, 'config', 'folia-global.yml'))) return 'folia';
  if (readableFile(path.join(directory, 'purpur.yml'))) return 'purpur';
  if (readableFile(path.join(directory, 'config', 'paper-global.yml')) || readableFile(path.join(directory, 'paper.yml'))) return 'paper';
  if (readableFile(path.join(directory, 'fabric-server-launcher.properties')) || readableDirectory(path.join(directory, '.fabric'))) return 'fabric';
  const log = safeRead(path.join(directory, 'logs', 'latest.log'), 2 * 1024 * 1024).toLowerCase();
  if (/velocity proxy|velocity version/.test(log)) return 'velocity';
  if (/folia/.test(log)) return 'folia';
  if (/purpur/.test(log)) return 'purpur';
  if (/papermc|paper version|this server is running paper/.test(log)) return 'paper';
  if (/neoforge/.test(log)) return 'neoforge';
  if (/minecraft forge|forge mod loader|forge version/.test(log)) return 'forge';
  if (/fabric loader|fabricloader/.test(log)) return 'fabric';
  return null;
}

function inferInstalledMetadata(directory: string) {
  const metadata = safeJson(path.join(directory, 'blockpilot-install.json'));
  const provider = String(metadata?.provider ?? '').toLowerCase();
  const coreType: MinecraftCoreType | null = ['paper', 'purpur', 'vanilla', 'fabric', 'folia', 'forge', 'neoforge', 'velocity', 'modded', 'custom'].includes(provider)
    ? provider as MinecraftCoreType : null;
  const minecraftVersion = typeof metadata?.minecraftVersion === 'string' ? metadata.minecraftVersion : null;
  return { coreType, minecraftVersion };
}

function candidateCommand(candidate: LaunchCandidate, java: JavaInstallation, minMemoryMb: number, maxMemoryMb: number, directory: string) {
  const javaCommand = quoteCommand(java.command);
  const memory = `-Xms${minMemoryMb}M -Xmx${maxMemoryMb}M`;
  if (candidate.entryType === 'jar') {
    return `${javaCommand} ${memory} -jar ${quoteRelative(candidate.entrypoint)}${candidate.coreType === 'velocity' ? '' : ' --nogui'}`;
  }
  if (candidate.entryType === 'arguments-file') {
    const userArgs = readableFile(path.join(directory, 'user_jvm_args.txt')) ? '@user_jvm_args.txt ' : '';
    return `${javaCommand} ${userArgs}${memory} ${quoteArgumentFile(candidate.entrypoint)} nogui`;
  }
  // Author-provided Server Pack scripts may bootstrap/install Forge/NeoForge on first launch.
  // Do not append custom arguments; execute the script exactly as the pack author shipped it.
  return process.platform === 'win32'
    ? quoteRelative(candidate.entrypoint)
    : `bash ${quoteRelative(candidate.entrypoint)}`;
}

export function detectMinecraftLaunch(options: {
  directory: string;
  coreType?: 'auto' | MinecraftCoreType;
  minMemoryMb?: number;
  maxMemoryMb?: number;
}): LaunchDetection {
  const directory = path.resolve(options.directory);
  if (!readableDirectory(directory)) throw new Error('找不到伺服器資料夾，請先確認路徑');

  const minMemoryMb = Math.max(256, Math.round(options.minMemoryMb ?? 1024));
  const maxMemoryMb = Math.max(minMemoryMb, Math.round(options.maxMemoryMb ?? 4096));
  const metadata = inferInstalledMetadata(directory);
  const fileCoreType = coreTypeFromFiles(directory);
  const candidates: LaunchCandidate[] = [];
  const evidence: string[] = [];
  const warnings: string[] = [];

  const forgeArgs = versionArgCandidate(directory, 'forge');
  if (forgeArgs) candidates.push({
    coreType: 'forge', entryType: 'arguments-file', entrypoint: relativePath(directory, forgeArgs.filePath), score: 1100,
    version: forgeArgs.minecraftVersion, evidence: `找到 Forge ${path.basename(forgeArgs.filePath)}`,
  });
  const neoForgeArgs = versionArgCandidate(directory, 'neoforge');
  if (neoForgeArgs) candidates.push({
    coreType: 'neoforge', entryType: 'arguments-file', entrypoint: relativePath(directory, neoForgeArgs.filePath), score: 1120,
    version: neoForgeArgs.minecraftVersion, evidence: `找到 NeoForge ${path.basename(neoForgeArgs.filePath)}`,
  });
  candidates.push(...jarCandidates(directory));
  const script = scriptCandidate(directory);
  if (script) candidates.push(script);

  if (metadata.coreType) {
    for (const candidate of candidates) {
      if (candidate.coreType === metadata.coreType) candidate.score += 180;
    }
    evidence.push(`安裝紀錄標示核心為 ${metadata.coreType}`);
  }
  if (fileCoreType) {
    for (const candidate of candidates) {
      if (candidate.coreType === fileCoreType) candidate.score += 160;
    }
    evidence.push(`伺服器設定或日誌辨識為 ${fileCoreType}`);
  }
  if (options.coreType && options.coreType !== 'auto') {
    for (const candidate of candidates) {
      if (candidate.coreType === options.coreType) candidate.score += 140;
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.entrypoint.localeCompare(b.entrypoint));
  const selected = candidates[0];
  if (!selected) throw new Error('沒有找到可啟動的核心 JAR、Forge／NeoForge arguments file 或啟動腳本');

  let minecraftVersion = metadata.minecraftVersion ?? selected.version ?? minecraftVersionFromLogs(directory);
  if (minecraftVersion) minecraftVersion = minecraftVersion.replace(/[^0-9A-Za-z._+-].*$/, '');
  const requiredJava = minecraftVersion ? recommendedJavaVersion(minecraftVersion) : null;
  const installations = detectJavaInstallations();
  const java = (requiredJava ? installations.filter((item) => item.major >= requiredJava).sort((a, b) => a.major - b.major)[0] : installations[0]) ?? installations[0];
  if (!java) throw new Error('未偵測到 Java，請先安裝適合該 Minecraft 版本的 Java');

  evidence.push(selected.evidence);
  if (minecraftVersion) evidence.push(`辨識 Minecraft ${minecraftVersion}`);
  if (requiredJava && java.major < requiredJava) warnings.push(`Minecraft ${minecraftVersion} 建議 Java ${requiredJava}，目前選到 Java ${java.major}`);
  if (!minecraftVersion) warnings.push('無法從檔名、安裝紀錄或 latest.log 判斷 Minecraft 版本，已使用目前可用的最高版本 Java');
  if (selected.entryType === 'script') warnings.push('此核心只能可靠辨識到啟動腳本；啟動後 BlockPilot 會再追蹤腳本產生的 java.exe');
  if (selected.coreType === 'custom') warnings.push('核心檔名無法明確辨識，請在儲存前確認生成的啟動指令');

  const detectedCoreType = (metadata.coreType ?? fileCoreType) && ['custom', 'vanilla'].includes(selected.coreType)
    ? (metadata.coreType ?? fileCoreType)! : selected.coreType;
  const command = candidateCommand(selected, java, minMemoryMb, maxMemoryMb, directory);
  const alternatives = candidates.slice(1, 5).map((candidate) => ({
    command: candidateCommand(candidate, java, minMemoryMb, maxMemoryMb, directory),
    entrypoint: candidate.entrypoint,
    coreType: candidate.coreType,
  }));
  const confidence: LaunchDetection['confidence'] = selected.score >= 900 ? 'high' : selected.score >= 350 ? 'medium' : 'low';

  return {
    directory, command, coreType: detectedCoreType, minecraftVersion: minecraftVersion ?? null,
    minMemoryMb, maxMemoryMb, requiredJava, java, entryType: selected.entryType,
    entrypoint: selected.entrypoint, confidence, evidence, warnings, alternatives,
  };
}
