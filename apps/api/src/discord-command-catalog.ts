/**
 * SPDX-License-Identifier: Apache-2.0
 * Detects Discord command candidates from the Minecraft instance files and from
 * the running server's `help` output. Only commands explicitly selected by an
 * administrator are accepted by the Discord bridge.
 */
import fs from 'node:fs';
import path from 'node:path';
import { detectServerRuntimeProfile } from './server-runtime-profile.js';

export const BUILTIN_DISCORD_COMMAND_KEYS = [
  'status', 'players', 'tps', 'seed',
  'start', 'stop', 'restart', 'backup',
  'save', 'say', 'tp', 'weather', 'time', 'difficulty', 'whitelist',
] as const;
export const DISCORD_COMMAND_KEYS = BUILTIN_DISCORD_COMMAND_KEYS;
export type BuiltinDiscordCommandKey = typeof BUILTIN_DISCORD_COMMAND_KEYS[number];
export type DiscordCommandKey = string;
export type DiscordCommandRisk = 'read-only' | 'server-control' | 'world-control' | 'player-control';
export type DiscordCommandCategory = 'panel-query' | 'panel-control' | 'minecraft-console';

export type RuntimeDiscoveredCommand = {
  command: string;
  description?: string;
  source?: string;
};

export type DiscordCommandDescriptor = {
  key: DiscordCommandKey;
  label: string;
  description: string;
  usage: string;
  category: DiscordCommandCategory;
  risk: DiscordCommandRisk;
  available: boolean;
  reason: string;
  requiresRunning: boolean;
  detectedCommand: string | null;
  recommended: boolean;
  dynamic?: boolean;
  source?: string;
};

export type DiscordCommandAnalysis = {
  analyzedAt: string;
  software: string;
  softwareLabel: string;
  detectedBy: string;
  evidence: string[];
  commands: DiscordCommandDescriptor[];
};

function safeJarNames(directory: string, folder: 'plugins' | 'mods'): string[] {
  try {
    return fs.readdirSync(path.join(directory, folder), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.jar'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

function item(
  key: DiscordCommandKey,
  label: string,
  description: string,
  usage: string,
  category: DiscordCommandCategory,
  risk: DiscordCommandRisk,
  available: boolean,
  reason: string,
  requiresRunning: boolean,
  detectedCommand: string | null,
  recommended = false,
  dynamic = false,
  source?: string,
): DiscordCommandDescriptor {
  return { key, label, description, usage, category, risk, available, reason, requiresRunning, detectedCommand, recommended, dynamic, source };
}

function cleanCommandRoot(value: string): string | null {
  const root = value.trim().replace(/^\/+/, '').toLowerCase();
  return /^[a-z0-9_:.+-]{1,64}$/.test(root) ? root : null;
}

function riskForDetectedCommand(command: string): DiscordCommandRisk {
  if (/^(?:list|players?|tps|mspt|version|ver|plugins?|mods?|help|about|seed)$/i.test(command)) return 'read-only';
  if (/^(?:stop|restart|reload|save|save-all|backup)$/i.test(command)) return 'server-control';
  if (/^(?:world|weather|time|difficulty|gamerule|locate|forceload|setworldspawn)$/i.test(command)) return 'world-control';
  return 'player-control';
}

/** Convert stored/runtime help results into selectable descriptors without duplicating built-ins. */
function runtimeCommandDescriptors(discovered: RuntimeDiscoveredCommand[], existing: Set<string>): DiscordCommandDescriptor[] {
  const result: DiscordCommandDescriptor[] = [];
  const seen = new Set<string>();
  for (const candidate of discovered) {
    const command = cleanCommandRoot(candidate.command);
    if (!command || seen.has(command) || existing.has(command) || command === 'help' || command === '?') continue;
    seen.add(command);
    result.push(item(
      `runtime:${command}`,
      command,
      candidate.description?.trim().slice(0, 240) || '由伺服器 help 指令動態偵測；執行前仍需在此清單明確勾選。',
      `${command} [參數]`,
      'minecraft-console',
      riskForDetectedCommand(command),
      true,
      `由運行中的 Minecraft／模組包 help 清單偵測：${command}`,
      true,
      command,
      false,
      true,
      candidate.source || 'runtime-help',
    ));
  }
  return result.sort((a, b) => a.label.localeCompare(b.label));
}

export function analyzeDiscordCommands(
  directory: string,
  launchCommand: string,
  coreType?: string | null,
  discoveredCommands: RuntimeDiscoveredCommand[] = [],
): DiscordCommandAnalysis {
  const profile = detectServerRuntimeProfile(directory, launchCommand, coreType);
  const pluginJars = safeJarNames(directory, 'plugins');
  const modJars = safeJarNames(directory, 'mods');
  const isProxy = profile.software === 'velocity';
  const standardMinecraft = !isProxy;
  const evidence = [profile.detectedBy];
  if (pluginJars.length) evidence.push(`plugins 資料夾偵測到 ${pluginJars.length} 個 JAR，會在伺服器運行時透過 help 補充插件指令`);
  if (modJars.length) evidence.push(`mods 資料夾偵測到 ${modJars.length} 個 JAR，會在伺服器運行時透過 help 補充模組包指令`);
  if (profile.sparkDetected) evidence.push('偵測到 spark，可提供 TPS／MSPT 查詢');
  if (discoveredCommands.length) evidence.push(`已從運行中的伺服器 help 清單分析 ${discoveredCommands.length} 個指令入口`);
  if (isProxy) evidence.push('Velocity 為代理伺服器，世界與玩家遊戲控制指令不開放');

  const mcReason = standardMinecraft
    ? `由 ${profile.label} 核心判定支援 Minecraft 標準主控台指令`
    : '此實體偵測為 Velocity 代理，沒有世界主控台指令';

  const commands: DiscordCommandDescriptor[] = [
    item('status', '伺服器狀態', '查看運行狀態、CPU、記憶體、運作時間與 Java PID。', 'status', 'panel-query', 'read-only', true, '由 BlockPilotMC 程序監控提供', false, null, true),
    item('players', '在線玩家', '執行伺服器玩家清單查詢。', 'players', 'panel-query', 'read-only', standardMinecraft, standardMinecraft ? `${mcReason}：list` : mcReason, true, standardMinecraft ? 'list' : null, true),
    item('tps', 'TPS／MSPT', '依核心自動選擇 TPS 指令並分析回傳。', 'tps', 'panel-query', 'read-only', profile.tpsSupported, profile.tpsSupported ? `已分析可用指令：${profile.tpsCommand}` : '未偵測到核心內建 TPS 指令或 spark', true, profile.tpsCommand, profile.tpsSupported),
    item('seed', '世界種子', '查詢目前主要世界的種子。', 'seed', 'panel-query', 'read-only', standardMinecraft, mcReason, true, standardMinecraft ? 'seed' : null, false),
    item('start', '啟動伺服器', '從 Discord 啟動此 Minecraft 實體。', 'start', 'panel-control', 'server-control', true, '由 BlockPilotMC 實體管理提供', false, null, true),
    item('stop', '停止伺服器', '送出正常 stop，等待存檔後關閉。', 'stop', 'panel-control', 'server-control', true, '由 BlockPilotMC 程序管理提供', true, 'stop', true),
    item('restart', '重新啟動', '正常停止後依實體啟動設定重新啟動。', 'restart', 'panel-control', 'server-control', true, '由 BlockPilotMC 程序管理提供', false, null, true),
    item('backup', '立即備份', '先存檔再建立世界備份。', 'backup', 'panel-control', 'server-control', true, '由 BlockPilotMC 備份服務提供', false, 'save-all flush', true),
    item('save', '立即存檔', '執行 save-all flush，將世界資料寫入磁碟。', 'save', 'minecraft-console', 'world-control', standardMinecraft, mcReason, true, standardMinecraft ? 'save-all flush' : null),
    item('say', '伺服器公告', '由伺服器向線上玩家廣播訊息。', 'say <訊息>', 'minecraft-console', 'player-control', standardMinecraft, mcReason, true, standardMinecraft ? 'say' : null),
    item('tp', '傳送玩家（TP）', '傳送玩家至另一位玩家或指定座標；玩家、選擇器與座標會先驗證。', 'tp <目標> <玩家|x y z> [yaw pitch]', 'minecraft-console', 'player-control', standardMinecraft, mcReason, true, standardMinecraft ? 'tp' : null, true),
    item('weather', '天氣控制', '切換晴天、下雨或雷雨，參數會嚴格驗證。', 'weather <clear|rain|thunder> [秒數]', 'minecraft-console', 'world-control', standardMinecraft, mcReason, true, standardMinecraft ? 'weather' : null),
    item('time', '時間控制', '設定 day、night、noon、midnight 或 0–24000。', 'time <day|night|noon|midnight|數字>', 'minecraft-console', 'world-control', standardMinecraft, mcReason, true, standardMinecraft ? 'time set' : null),
    item('difficulty', '難度設定', '設定 peaceful、easy、normal 或 hard。', 'difficulty <peaceful|easy|normal|hard>', 'minecraft-console', 'world-control', standardMinecraft, mcReason, true, standardMinecraft ? 'difficulty' : null),
    item('whitelist', '白名單管理', '查看、啟閉、重新載入或新增／移除玩家。', 'whitelist <list|on|off|reload|add|remove> [玩家]', 'minecraft-console', 'player-control', standardMinecraft, mcReason, true, standardMinecraft ? 'whitelist' : null),
  ];

  const existing = new Set(commands.flatMap((entry) => [entry.key, entry.detectedCommand ?? '']).filter(Boolean));
  commands.push(...runtimeCommandDescriptors(discoveredCommands, existing));

  return {
    analyzedAt: new Date().toISOString(),
    software: profile.software,
    softwareLabel: profile.label,
    detectedBy: profile.detectedBy,
    evidence,
    commands,
  };
}

export function recommendedDiscordCommands(analysis: DiscordCommandAnalysis): DiscordCommandKey[] {
  return analysis.commands.filter((entry) => entry.available && entry.recommended).map((entry) => entry.key);
}

export function normalizeEnabledDiscordCommands(value: unknown, analysis: DiscordCommandAnalysis, useDefaults: boolean): DiscordCommandKey[] {
  if (value == null && useDefaults) return recommendedDiscordCommands(analysis);
  const source = Array.isArray(value) ? value : [];
  const available = new Set(analysis.commands.filter((entry) => entry.available).map((entry) => entry.key));
  return [...new Set(source.map(String).filter((key) => available.has(key)))];
}

export function isBuiltinDiscordCommandKey(value: string): value is BuiltinDiscordCommandKey {
  return (BUILTIN_DISCORD_COMMAND_KEYS as readonly string[]).includes(value);
}
