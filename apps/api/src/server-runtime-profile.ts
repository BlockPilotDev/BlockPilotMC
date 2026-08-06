/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel - server runtime detection and TPS helpers.
 *
 * Detection is intentionally read-only. It inspects the configured launch command,
 * common server JAR names, Forge/NeoForge library layouts, and optional spark files.
 */

import fs from 'node:fs';
import path from 'node:path';

export type DetectedServerSoftware =
  | 'paper' | 'purpur' | 'folia' | 'spigot' | 'bukkit'
  | 'forge' | 'neoforge' | 'fabric' | 'vanilla' | 'velocity'
  | 'modded' | 'custom';

export type ServerRuntimeProfile = {
  software: DetectedServerSoftware;
  label: string;
  detectedBy: string;
  tpsSupported: boolean;
  tpsCommand: string | null;
  sparkDetected: boolean;
};

export type TpsProbeResult = {
  supported: boolean;
  running: boolean;
  software: DetectedServerSoftware;
  softwareLabel: string;
  detectedBy: string;
  command: string | null;
  currentTps: number | null;
  mspt: number | null;
  lines: string[];
  checkedAt: string;
  message: string;
};

const LABELS: Record<DetectedServerSoftware, string> = {
  paper: 'Paper',
  purpur: 'Purpur',
  folia: 'Folia',
  spigot: 'Spigot',
  bukkit: 'CraftBukkit',
  forge: 'Forge',
  neoforge: 'NeoForge',
  fabric: 'Fabric',
  vanilla: 'Vanilla',
  velocity: 'Velocity',
  modded: '其他模組核心',
  custom: '自訂／未辨識核心',
};

function safeDirectoryEntries(directory: string): fs.Dirent[] {
  try { return fs.readdirSync(directory, { withFileTypes: true }); }
  catch { return []; }
}

function exists(directory: string, ...parts: string[]): boolean {
  try { return fs.existsSync(path.join(directory, ...parts)); }
  catch { return false; }
}

function matchingFile(entries: fs.Dirent[], pattern: RegExp): string | null {
  return entries.find((entry) => entry.isFile() && pattern.test(entry.name))?.name ?? null;
}

function hasSpark(directory: string): boolean {
  for (const folder of ['plugins', 'mods']) {
    const entries = safeDirectoryEntries(path.join(directory, folder));
    if (entries.some((entry) => entry.isFile() && /^spark(?:[-_.].*)?\.jar$/i.test(entry.name))) return true;
  }
  return false;
}

function declaredSoftware(value: string | null | undefined): DetectedServerSoftware | null {
  const normalized = String(value ?? '').trim().toLowerCase();
  const supported = new Set<DetectedServerSoftware>([
    'paper', 'purpur', 'folia', 'forge', 'neoforge', 'fabric', 'vanilla', 'velocity', 'modded', 'custom',
  ]);
  return supported.has(normalized as DetectedServerSoftware) ? normalized as DetectedServerSoftware : null;
}

function profile(software: DetectedServerSoftware, detectedBy: string, sparkDetected: boolean): ServerRuntimeProfile {
  let tpsCommand: string | null = null;
  if (software === 'neoforge') tpsCommand = 'neoforge tps';
  else if (software === 'forge') tpsCommand = 'forge tps';
  else if (['paper', 'purpur', 'folia', 'spigot', 'bukkit'].includes(software)) tpsCommand = 'tps';
  else if (sparkDetected && software !== 'velocity') tpsCommand = 'spark tps';
  return {
    software,
    label: LABELS[software],
    detectedBy,
    tpsSupported: Boolean(tpsCommand),
    tpsCommand,
    sparkDetected,
  };
}

/** Detect common server software from the actual instance directory before falling back to saved metadata. */
export function detectServerRuntimeProfile(directory: string, command: string, declaredCoreType?: string | null): ServerRuntimeProfile {
  const entries = safeDirectoryEntries(directory);
  const names = entries.map((entry) => entry.name).join('\n');
  const launch = `${command}\n${names}`.replace(/\\/g, '/').toLowerCase();
  const sparkDetected = hasSpark(directory);

  if (exists(directory, 'libraries', 'net', 'neoforged', 'neoforge') || /(?:^|[\s/@])neoforge(?:[-_.\d]|$)/i.test(launch)) {
    return profile('neoforge', '偵測到 NeoForge 啟動檔或 libraries/net/neoforged/neoforge', sparkDetected);
  }
  if (exists(directory, 'libraries', 'net', 'minecraftforge', 'forge') || /(?:^|[\s/@])forge(?:[-_.\d]|$)/i.test(launch)) {
    return profile('forge', '偵測到 Forge 啟動檔或 libraries/net/minecraftforge/forge', sparkDetected);
  }

  const jarRules: Array<[DetectedServerSoftware, RegExp, string]> = [
    ['folia', /^folia(?:[-_.].*)?\.jar$/i, '偵測到 Folia JAR'],
    ['purpur', /^purpur(?:[-_.].*)?\.jar$/i, '偵測到 Purpur JAR'],
    ['paper', /^paper(?:clip)?(?:[-_.].*)?\.jar$/i, '偵測到 Paper JAR'],
    ['velocity', /^velocity(?:[-_.].*)?\.jar$/i, '偵測到 Velocity JAR'],
    ['fabric', /^(?:fabric-server-launch|fabric-loader|fabric-server)(?:[-_.].*)?\.jar$/i, '偵測到 Fabric 啟動 JAR'],
    ['spigot', /^spigot(?:[-_.].*)?\.jar$/i, '偵測到 Spigot JAR'],
    ['bukkit', /^(?:craftbukkit|bukkit)(?:[-_.].*)?\.jar$/i, '偵測到 CraftBukkit JAR'],
  ];
  for (const [software, pattern, reason] of jarRules) {
    const filename = matchingFile(entries, pattern);
    if (filename) return profile(software, `${reason}：${filename}`, sparkDetected);
  }

  const declared = declaredSoftware(declaredCoreType);
  if (declared && declared !== 'custom' && declared !== 'modded') {
    return profile(declared, `使用實體設定的核心類型：${LABELS[declared]}`, sparkDetected);
  }
  if (matchingFile(entries, /^server\.jar$/i)) return profile('vanilla', '偵測到 server.jar', sparkDetected);
  if (exists(directory, 'mods')) return profile(declared === 'custom' ? 'custom' : 'modded', '偵測到 mods 資料夾，但無法確定模組載入器', sparkDetected);
  return profile(declared ?? 'custom', declared ? `使用實體設定的核心類型：${LABELS[declared]}` : '未找到可辨識的伺服器核心檔案', sparkDetected);
}

export function cleanTpsConsoleLine(entry: string): string {
  return entry
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^\[(?:JVM|WARN|ERR|STDERR)\]\s*/, '')
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/§[0-9A-FK-OR]/gi, '')
    .trim();
}

function firstFinite(matches: Array<string | undefined>): number | null {
  for (const value of matches) {
    if (!value) continue;
    const number = Number(value.replace(',', '.').replace(/[^0-9.+-]/g, ''));
    if (Number.isFinite(number)) return number;
  }
  return null;
}

/** Parse Paper/Purpur/Folia, Forge, NeoForge, and spark TPS console formats. */
export function parseTpsConsole(lines: string[]): { currentTps: number | null; mspt: number | null } {
  const text = lines.map(cleanTpsConsoleLine).join('\n');
  const paper = text.match(/TPS\s+from\s+last[^:]*:\s*\*?([0-9]+(?:[.,][0-9]+)?)/i);
  const mean = text.match(/Mean\s+TPS\s*:\s*([0-9]+(?:[.,][0-9]+)?)/i);
  const generic = text.match(/(?:Overall[^\n]*?|\b)([0-9]+(?:[.,][0-9]+)?)\s*TPS\b/i);
  const currentTps = firstFinite([paper?.[1], mean?.[1], generic?.[1]]);

  const meanTick = text.match(/Mean\s+tick\s+time\s*:\s*([0-9]+(?:[.,][0-9]+)?)/i);
  const genericMspt = text.match(/([0-9]+(?:[.,][0-9]+)?)\s*(?:mspt|ms\/tick|milliseconds per tick)\b/i);
  const paired = text.match(/TPS\s*[/|·-]\s*([0-9]+(?:[.,][0-9]+)?)\s*ms\b/i);
  const mspt = firstFinite([meanTick?.[1], genericMspt?.[1], paired?.[1]]);
  return { currentTps, mspt };
}

export function tpsConsolePredicate(entry: string): boolean {
  if (entry.includes('[COMMAND]')) return false;
  const line = cleanTpsConsoleLine(entry);
  return /\bTPS\b|MSPT|Mean tick time|ticks? per second|每秒刻|刻時間/i.test(line);
}
