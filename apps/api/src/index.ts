/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import websocket from '@fastify/websocket';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { config, projectRoot } from './config.js';
import { audit, db } from './db.js';
import { routes } from './routes.js';
import { backupScheduler } from './backup-scheduler.js';
import { createBackup } from './backup-service.js';
import { createLiveSafeBackup } from './live-backup-service.js';
import { discordBridge } from './discord-bridge.js';
import { processManager } from './process-manager.js';
import type { ConsoleEncoding } from './console-encoding.js';
import { cleanTpsConsoleLine, detectServerRuntimeProfile, parseTpsConsole, tpsConsolePredicate, type TpsProbeResult } from './server-runtime-profile.js';
import { isAllowedCorsOrigin, panelAccessUrls } from './network-access.js';
import { consoleText } from './console-locale.js';

const app = Fastify({
  logger: true,
  // Dashboard polling can generate several successful requests per second. Keep the API console readable
  // by suppressing Fastify's automatic request start/completion records. Errors and slow requests remain visible.
  disableRequestLogging: true,
  bodyLimit: 3 * 1024 * 1024,
});

// 僅允許本機、目前網卡位址或管理員明確設定的瀏覽器來源。
// 同網段手機使用主機 LAN IP 開啟面板時，不再受單一 localhost Origin 限制。
await app.register(cors, {
  origin(origin, callback) {
    callback(null, isAllowedCorsOrigin(origin, config.webOrigins, config.port));
  },
  credentials: true,
});
await app.register(jwt, { secret: config.jwtSecret });
await app.register(websocket);
await app.register(multipart, { throwFileSizeLimit: true, limits: { files: 1, fileSize: 2 * 1024 * 1024 * 1024, fields: 8 } });

// API 回應禁止瀏覽器快取，並加入不影響現有前端的基本安全標頭。
app.addHook('onRequest', async (request, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (request.raw.url?.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
});

// Log only failed or unusually slow requests. Query strings are removed so secrets are not copied into logs.
app.addHook('onResponse', async (request, reply) => {
  const responseTime = Math.round(reply.elapsedTime);
  if (reply.statusCode < 400 && responseTime < 1_000) return;
  const details = {
    method: request.method,
    url: request.url.split('?', 1)[0],
    statusCode: reply.statusCode,
    responseTime,
  };
  if (reply.statusCode >= 400) request.log.warn(details, 'request failed');
  else request.log.info(details, 'slow request');
});

await app.register(routes);

/**
 * Discord integration receives commands through the Gateway, but the bridge itself does
 * not import ProcessManager. Injecting these actions here avoids a circular
 * dependency because ProcessManager already forwards console lines to the bridge.
 */
type DiscordInstanceRow = { id: number; name: string; directory: string; command: string; coreType: string; inputEncoding: ConsoleEncoding; outputEncoding: ConsoleEncoding };
const discordInstance = (id: number) => db.prepare("SELECT id, name, directory, command, COALESCE(core_type, 'custom') AS coreType, input_encoding AS inputEncoding, output_encoding AS outputEncoding FROM instances WHERE id=?").get(id) as DiscordInstanceRow | undefined;
const requireDiscordInstance = (id: number) => {
  const row = discordInstance(id);
  if (!row) throw new Error('找不到伺服器實體');
  return row;
};
const discordSleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanConsoleResponse = (entry: string) => entry
  .replace(/^\[[^\]]+\]\s*/, '')
  .replace(/^\[(?:JVM|WARN|ERR|STDERR)\]\s*/, '')
  .trim();
const formatDuration = (milliseconds: number) => {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [days ? `${days} 天` : '', hours ? `${hours} 小時` : '', minutes ? `${minutes} 分` : '', (!days && !hours) ? `${seconds} 秒` : ''].filter(Boolean).join(' ');
};
const formatMemory = (bytes: number) => `${(Math.max(0, bytes) / 1024 / 1024).toFixed(1)} MB`;


const probeTps = async (row: DiscordInstanceRow): Promise<TpsProbeResult> => {
  const profile = detectServerRuntimeProfile(row.directory, row.command, row.coreType);
  const checkedAt = new Date().toISOString();
  if (!processManager.isRunning(row.id)) {
    return {
      supported: profile.tpsSupported, running: false, software: profile.software,
      softwareLabel: profile.label, detectedBy: profile.detectedBy, command: profile.tpsCommand,
      currentTps: null, mspt: null, lines: [], checkedAt,
      message: 'Minecraft 伺服器目前未運行。',
    };
  }
  if (!profile.tpsSupported || !profile.tpsCommand) {
    return {
      supported: false, running: true, software: profile.software,
      softwareLabel: profile.label, detectedBy: profile.detectedBy, command: null,
      currentTps: null, mspt: null, lines: [], checkedAt,
      message: '此核心沒有可辨識的內建 TPS 指令；Fabric／Vanilla 可安裝 spark 後再偵測。',
    };
  }
  const rawLines = await processManager.commandAndCollect(row.id, profile.tpsCommand, tpsConsolePredicate, 6_000, 850, 24);
  const lines = rawLines.map(cleanTpsConsoleLine).filter(Boolean);
  const parsed = parseTpsConsole(lines);
  return {
    supported: true, running: true, software: profile.software,
    softwareLabel: profile.label, detectedBy: profile.detectedBy, command: profile.tpsCommand,
    currentTps: parsed.currentTps, mspt: parsed.mspt, lines, checkedAt,
    message: lines.length ? 'TPS 指令已完成。' : '已送出 TPS 指令，但未在 6 秒內辨識到回應。',
  };
};

discordBridge.configureActions({
  async relayChat(instanceId, author, content) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `⚠️ **${row.name}** 目前未運行，訊息沒有送入遊戲。`;
    const tellraw = JSON.stringify([
      { text: '[Discord] ', color: 'dark_purple' },
      { text: `${author}: `, color: 'aqua' },
      { text: content, color: 'white' },
    ]);
    processManager.command(instanceId, `tellraw @a ${tellraw}`);
  },
  async status(instanceId) {
    const row = requireDiscordInstance(instanceId);
    const status = await processManager.status(instanceId);
    if (!status.running) return `🔴 **${row.name}** 目前未運行。`;
    return [
      `🟢 **${row.name}** 正在運行`,
      `CPU：${status.cpu.toFixed(1)}%`,
      `記憶體：${formatMemory(status.memory)}`,
      `運行時間：${formatDuration(status.uptime)}`,
      `Java PID：${status.javaPid ?? '偵測中'}`,
    ].join('\n');
  },
  async players(instanceId) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const entry = await processManager.commandAndWait(
      instanceId,
      'list',
      (line) => /There are \d+ of a max of \d+ players online|在線玩家|players online/i.test(line) && !line.includes('[COMMAND]'),
      4500,
    );
    return entry
      ? `👥 **${row.name}**\n${cleanConsoleResponse(entry)}`
      : `👥 已向 **${row.name}** 送出 \`list\`，但未在 4.5 秒內辨識到玩家清單回應。`;
  },
  async start(instanceId) {
    const row = requireDiscordInstance(instanceId);
    if (processManager.isRunning(instanceId)) return `🟡 **${row.name}** 已經在運行。`;
    processManager.start(instanceId, row.directory, row.command, { inputEncoding: row.inputEncoding, outputEncoding: row.outputEncoding });
    return `🟡 已從 Discord 啟動 **${row.name}**。`;
  },
  async stop(instanceId) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    await processManager.stop(instanceId);
    return `🔴 已從 Discord 正常停止 **${row.name}**。`;
  },
  async restart(instanceId) {
    const row = requireDiscordInstance(instanceId);
    if (processManager.isRunning(instanceId)) await processManager.restart(instanceId, row.directory, row.command, { inputEncoding: row.inputEncoding, outputEncoding: row.outputEncoding });
    else processManager.start(instanceId, row.directory, row.command, { inputEncoding: row.inputEncoding, outputEncoding: row.outputEncoding });
    return `🔄 已從 Discord 重新啟動 **${row.name}**。`;
  },
  async backup(instanceId, requestedBy) {
    const row = requireDiscordInstance(instanceId);
    const result = processManager.isRunning(instanceId)
      ? await createLiveSafeBackup(row, { kind: 'discord', note: `Discord 整合：${requestedBy}`, mode: 'worlds' })
      : await createBackup(row, { kind: 'discord', note: `Discord 整合：${requestedBy}`, mode: 'worlds' });
    audit(null, 'discord.backup.completed', 'instance', String(instanceId), { requestedBy, filename: result.filename, sizeBytes: result.sizeBytes });
    return `✅ **${row.name}** 世界備份完成\n檔案：\`${result.filename}\`\n大小：${formatMemory(result.sizeBytes)}`;
  },
  async seed(instanceId) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const entry = await processManager.commandAndWait(
      instanceId,
      'seed',
      (line) => /Seed:\s*\[?-?\d+\]?|種子|world seed/i.test(line) && !line.includes('[COMMAND]'),
      4500,
    );
    return entry ? `🌱 **${row.name}**\n${cleanConsoleResponse(entry)}` : `🌱 已送出 \`seed\`，但未在 4.5 秒內辨識到回應。`;
  },
  async save(instanceId) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    processManager.command(instanceId, 'save-all flush');
    return `💾 已要求 **${row.name}** 立即將世界資料寫入磁碟。`;
  },
  async say(instanceId, message) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const safe = message.replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!safe) throw new Error('用法：say <訊息>');
    processManager.command(instanceId, `say ${safe}`);
    return `📣 已向 **${row.name}** 玩家廣播：${safe}`;
  },
  async weather(instanceId, mode, duration) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const normalized = mode.toLowerCase();
    if (!['clear', 'rain', 'thunder'].includes(normalized)) throw new Error('用法：weather <clear|rain|thunder> [秒數]');
    let seconds = '';
    if (duration) {
      const value = Number(duration);
      if (!Number.isInteger(value) || value < 1 || value > 1_000_000) throw new Error('天氣秒數必須介於 1 到 1000000');
      seconds = ` ${value}`;
    }
    processManager.command(instanceId, `weather ${normalized}${seconds}`);
    return `🌦️ 已將 **${row.name}** 天氣設定為 \`${normalized}\`${seconds ? `，持續 ${seconds.trim()} 秒` : ''}。`;
  },
  async time(instanceId, value) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const normalized = value.toLowerCase();
    const aliases = new Set(['day', 'night', 'noon', 'midnight']);
    const number = Number(normalized);
    const valid = aliases.has(normalized) || (Number.isInteger(number) && number >= 0 && number <= 24000);
    if (!valid) throw new Error('用法：time <day|night|noon|midnight|0-24000>');
    processManager.command(instanceId, `time set ${normalized}`);
    return `🕒 已將 **${row.name}** 時間設定為 \`${normalized}\`。`;
  },
  async difficulty(instanceId, value) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const normalized = value.toLowerCase();
    if (!['peaceful', 'easy', 'normal', 'hard'].includes(normalized)) throw new Error('用法：difficulty <peaceful|easy|normal|hard>');
    processManager.command(instanceId, `difficulty ${normalized}`);
    return `🛡️ 已將 **${row.name}** 難度設定為 \`${normalized}\`。`;
  },
  async whitelist(instanceId, action, player) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const normalized = action.toLowerCase();
    if (!['list', 'on', 'off', 'reload', 'add', 'remove'].includes(normalized)) {
      throw new Error('用法：whitelist <list|on|off|reload|add|remove> [玩家]');
    }
    let playerPart = '';
    if (normalized === 'add' || normalized === 'remove') {
      if (!player || !/^[A-Za-z0-9_]{1,16}$/.test(player)) throw new Error(`whitelist ${normalized} 需要有效的 Minecraft 玩家名稱`);
      playerPart = ` ${player}`;
    }
    if (normalized === 'list') {
      const entry = await processManager.commandAndWait(
        instanceId,
        'whitelist list',
        (line) => /whitelist|whitelisted|白名單/i.test(line) && !line.includes('[COMMAND]'),
        4500,
      );
      return entry ? `📋 **${row.name}**\n${cleanConsoleResponse(entry)}` : `📋 已送出 \`whitelist list\`，但未在 4.5 秒內辨識到回應。`;
    }
    processManager.command(instanceId, `whitelist ${normalized}${playerPart}`);
    return `✅ 已對 **${row.name}** 執行 \`whitelist ${normalized}${playerPart}\`。`;
  },
  async tp(instanceId, args) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    const entity = /^(?:[A-Za-z0-9_]{1,16}|@[pares](?:\[[^\]\r\n]{0,180}\])?)$/;
    const coordinate = /^[~^]?(?:-?\d+(?:\.\d+)?)$/;
    const rotation = /^-?\d+(?:\.\d+)?$/;
    const safe = args.map((value) => value.replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim()).filter(Boolean);
    const entityToEntity = safe.length === 2 && entity.test(safe[0]!) && entity.test(safe[1]!);
    const entityToPosition = (safe.length === 4 || safe.length === 6)
      && entity.test(safe[0]!)
      && safe.slice(1, 4).every((value) => coordinate.test(value))
      && (safe.length === 4 || safe.slice(4).every((value) => rotation.test(value)));
    if (!entityToEntity && !entityToPosition) throw new Error('用法：tp <目標> <玩家>，或 tp <目標> <x> <y> <z> [yaw pitch]');
    processManager.command(instanceId, `tp ${safe.join(' ')}`);
    return `🧭 已對 **${row.name}** 執行 \`tp ${safe.join(' ')}\`。`;
  },
  async detected(instanceId, command, args) {
    const row = requireDiscordInstance(instanceId);
    if (!processManager.isRunning(instanceId)) return `🔴 **${row.name}** 目前未運行。`;
    if (!/^[A-Za-z0-9_:.+-]{1,64}$/.test(command)) throw new Error('偵測指令名稱格式不正確');
    const argumentText = args.join(' ').replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
    const line = argumentText ? `${command} ${argumentText}` : command;
    processManager.command(instanceId, line);
    return `✅ 已對 **${row.name}** 執行已勾選的模組／插件指令：\`${line}\``;
  },
  async tps(instanceId) {
    return probeTps(requireDiscordInstance(instanceId));
  },
  async runtime(instanceId) {
    const row = requireDiscordInstance(instanceId);
    const status = await processManager.status(instanceId);
    const profile = detectServerRuntimeProfile(row.directory, row.command, row.coreType);
    return { running: status.running, uptime: status.uptime, softwareLabel: profile.label };
  },
});

const releaseWeb = path.join(projectRoot, 'web');
const sourceWeb = path.join(projectRoot, 'apps/web/dist');
const sourceWebIndex = path.join(sourceWeb, 'index.html');
const releaseWebIndex = path.join(releaseWeb, 'index.html');

// 原始碼安裝若是直接覆蓋舊資料夾，可能殘留舊的 ./web。
// 只要最新 apps/web/dist 已存在，就優先提供該建置結果。
// 正式預建 Runtime 通常只有 ./web，因此仍會正常使用預建資源。
const webDist = fs.existsSync(sourceWebIndex)
  ? sourceWeb
  : fs.existsSync(releaseWebIndex)
    ? releaseWeb
    : sourceWeb;
if (fs.existsSync(webDist)) {
  console.log(`[BlockPilot][Web] Serving frontend from: ${webDist}`);
  await app.register(fastifyStatic, { root: webDist, wildcard: false });
  app.setNotFoundHandler((request, reply) => {
    if (request.raw.url?.startsWith('/api/') || request.raw.url?.startsWith('/ws/')) {
      return reply.code(404).send({ message: 'Not found' });
    }
    return reply.sendFile('index.html');
  });
}

app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  const normalized = error as Error & { statusCode?: number; issues?: Array<{ code?: string; message?: string; path?: Array<string | number>; minimum?: number }> };
  if (normalized.name === 'ZodError' || Array.isArray(normalized.issues)) {
    const issue = normalized.issues?.[0];
    const field = issue?.path?.at(-1);
    let message = issue?.message || '輸入資料格式不正確';
    if (field === 'password' && (issue?.code === 'too_small' || /at least 8|8 character/i.test(message))) message = '密碼至少需要 8 個字元';
    if (field === 'password' && issue?.code === 'too_big') message = '密碼最多只能有 128 個字元';
    return reply.code(400).send({ message, issues: normalized.issues });
  }
  return reply.code(normalized.statusCode ?? 500).send({ message: normalized.message || '伺服器錯誤' });
});

app.addHook('onReady', async () => {
  backupScheduler.start();
  await discordBridge.start();
});
app.addHook('onClose', async () => {
  discordBridge.stop();
  backupScheduler.stop();
});

await app.listen({ port: config.port, host: config.host });

const access = panelAccessUrls(config.port, config.host);
console.log(`[BlockPilot][Network] ${consoleText({ en: 'Listening on', zhTW: '監聽位址', zhCN: '监听地址' })}: ${config.host}:${config.port}`);
console.log(`[BlockPilot][Network] ${consoleText({ en: 'Local URL', zhTW: '本機網址', zhCN: '本机网址' })}: ${access.localUrl}`);
for (const url of access.lanUrls) console.log(`[BlockPilot][Network] ${consoleText({ en: 'LAN URL', zhTW: '區域網路', zhCN: '局域网' })}: ${url}`);
if (!access.lanUrls.length && ['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
  console.warn(`[BlockPilot][WARN] ${consoleText({ en: 'The panel is listening only on localhost. Set HOST to 0.0.0.0 for phone or LAN access.', zhTW: '目前僅監聽本機；手機連線請將 HOST 設為 0.0.0.0。', zhCN: '当前仅监听本机；手机连接请将 HOST 设置为 0.0.0.0。' })}`);
}
if (/^(12345678|password|admin|change-this-immediately|ChangeThisPassword_2026|replace-with-a-long-random-password)$/i.test(config.adminPassword)) {
  console.warn(`[BlockPilot][WARN] ${consoleText({ en: 'The current administrator password is too common. Change it immediately after signing in.', zhTW: '目前管理員密碼過於常見，請登入後立即變更。', zhCN: '当前管理员密码过于常见，请登录后立即更改。' })}`);
}

// Windows 的 Ctrl+C 會送出 SIGINT。先由 API 程序本身詢問 Y/N，只有確認後才關閉
// HTTP/WebSocket 與排程；選 N 時服務必須繼續運作，避免 cmd.exe 的批次終止提示先把程序中斷。
let shuttingDown = false;
let shutdownPromptActive = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[BlockPilot] ${consoleText({ en: `Confirmed ${signal}; shutting down panel services safely…`, zhTW: `已確認 ${signal}，正在安全關閉面板服務…`, zhCN: `已确认 ${signal}，正在安全关闭面板服务…` })}`);
  try { await app.close(); }
  catch (error) { console.error(`[BlockPilot][ERROR] ${consoleText({ en: 'An error occurred while stopping services', zhTW: '關閉服務時發生錯誤', zhCN: '关闭服务时发生错误' })}:`, error); }
  finally { process.exit(0); }
};

const confirmSigintShutdown = async () => {
  if (shuttingDown) return;
  if (shutdownPromptActive) {
    console.log(`[BlockPilot] ${consoleText({ en: 'Shutdown confirmation is already waiting for Y/N.', zhTW: '正在等待關閉確認，請輸入 Y 或 N。', zhCN: '正在等待关闭确认，请输入 Y 或 N。' })}`);
    return;
  }

  shutdownPromptActive = true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (!shuttingDown) {
      const answer = (await rl.question(consoleText({
        en: '\n[BlockPilot] Ctrl+C detected. Stop BlockPilotMC panel services? [Y/N]: ',
        zhTW: '\n[BlockPilot] 偵測到 Ctrl+C。確定要關閉 BlockPilotMC 面板服務嗎？ [Y/N]: ',
        zhCN: '\n[BlockPilot] 检测到 Ctrl+C。确定要关闭 BlockPilotMC 面板服务吗？ [Y/N]: ',
      }))).trim().toLowerCase();

      if (answer === 'y' || answer === 'yes') {
        await shutdown('SIGINT');
        return;
      }
      if (answer === 'n' || answer === 'no' || answer === '') {
        console.log(`[BlockPilot] ${consoleText({ en: 'Shutdown cancelled. Panel services are still running.', zhTW: '已取消關閉，面板服務繼續運行。', zhCN: '已取消关闭，面板服务继续运行。' })}`);
        return;
      }
      console.log(`[BlockPilot] ${consoleText({ en: 'Please enter Y or N.', zhTW: '請輸入 Y 或 N。', zhCN: '请输入 Y 或 N。' })}`);
    }
  } catch (error) {
    console.error(`[BlockPilot][WARN] ${consoleText({ en: 'Unable to read shutdown confirmation; keeping panel services running.', zhTW: '無法讀取關閉確認，面板服務將繼續運行。', zhCN: '无法读取关闭确认，面板服务将继续运行。' })}`, error);
  } finally {
    rl.close();
    shutdownPromptActive = false;
  }
};

process.on('SIGINT', () => void confirmSigintShutdown());
// SIGTERM 通常來自 systemd、服務管理器或系統關機，無互動終端時不可等待 Y/N。
process.once('SIGTERM', () => void shutdown('SIGTERM'));
