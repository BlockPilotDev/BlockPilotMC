/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel - Discord integration
 * Static verification only. It never connects to Discord and never reads a saved token.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const packageJson = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const sources = {
  bridge: read('apps/api/src/discord-bridge.ts'),
  database: read('apps/api/src/db.ts'),
  index: read('apps/api/src/index.ts'),
  processManager: read('apps/api/src/process-manager.ts'),
  consoleEncoding: read('apps/api/src/console-encoding.ts'),
  runtimeProfile: read('apps/api/src/server-runtime-profile.ts'),
  commandCatalog: read('apps/api/src/discord-command-catalog.ts'),
  routes: read('apps/api/src/routes.ts'),
  app: read('apps/web/src/App.tsx'),
  types: read('apps/web/src/types.ts'),
  docs: read('docs/DISCORD.md'),
};

const checks = [
  ['release package version', packageJson.version === '1.0.4' && lock.version === '1.0.4'],
  ['per-instance Discord table', sources.database.includes('CREATE TABLE IF NOT EXISTS discord_integrations') && sources.database.includes('bot_token_secret')],
  ['backward-compatible Webhook encryption', sources.bridge.includes("WEBHOOK_SECRET_PREFIX = 'bp-discord-tv01-v1'") && sources.bridge.includes("426c6f636b50696c6f744d4320446973636f7264205456302e3100")],
  ['AES-256-GCM Bot Token storage', sources.bridge.includes("BOT_SECRET_PREFIX = 'bp-discord-bot-v1'") && sources.bridge.includes("createCipheriv('aes-256-gcm'")],
  ['official Webhook host allow-list', sources.bridge.includes('OFFICIAL_DISCORD_HOSTS') && sources.bridge.includes("url.protocol !== 'https:'")],
  ['Gateway heartbeat and resume', sources.bridge.includes('heartbeatAcked') && sources.bridge.includes('session_id') && sources.bridge.includes('resume_gateway_url')],
  ['required Gateway intents', sources.bridge.includes('(1 << 0) | (1 << 9) | (1 << 15)')],
  ['shared connection per Bot Token', sources.bridge.includes("createHash('sha256').update(token)") && sources.bridge.includes('groups = new Map')],
  ['Bot messages and webhooks disable mentions', sources.bridge.match(/allowed_mentions/g)?.length >= 2 && sources.bridge.includes('parse: []')],
  ['Discord to Minecraft tellraw action', sources.index.includes('tellraw @a') && sources.bridge.includes('relayDiscordToMinecraft')],
  ['remote command allow-list', sources.bridge.includes('allowedRoleIds') && sources.bridge.includes('allowedUserIds') && sources.bridge.includes('isAuthorized')],
  ['restricted command set', ['status', 'players', 'tps', 'seed', 'start', 'stop', 'restart', 'backup', 'save', 'say', 'tp', 'weather', 'time', 'difficulty', 'whitelist'].every((name) => sources.commandCatalog.includes(`'${name}'`)) && sources.bridge.includes('enabledCommand(row, normalized)')],
  ['players command waits for console response', sources.processManager.includes('commandAndWait') && sources.index.includes("'list'")],
  ['detected command catalog', sources.commandCatalog.includes('analyzeDiscordCommands') && sources.commandCatalog.includes('plugins 資料夾偵測到') && sources.commandCatalog.includes('mods 資料夾偵測到')],
  ['per-command database selection', sources.database.includes('enabled_commands_json') && sources.bridge.includes('enabledCommandsJson') && sources.routes.includes('enabledCommands: z.array')],
  ['command analysis endpoint and UI', sources.routes.includes('/api/discord/:id/analyze-commands') && sources.app.includes('Minecraft 全部指令偵測與 Discord 權限') && sources.app.includes('toggleDiscordCommand')],
  ['runtime modpack command discovery is explicit', sources.database.includes('detected_commands_json') && sources.routes.includes("collect('help')") && sources.commandCatalog.includes('runtime-help') && sources.bridge.includes('enabled.has(descriptor.key)') && sources.index.includes('async detected') && sources.index.includes('argumentText')],
  ['command discovery never relays help output to Discord', sources.routes.includes('beginConsoleRelaySuppression(instanceId)') && sources.routes.includes('endConsoleRelaySuppression(instanceId, 1500)') && sources.bridge.includes('isConsoleRelaySuppressed(instanceId)') && sources.bridge.includes('/^(?:\\[[^\\]]+\\]\\s*:\\s*)?')],
  ['command catalog remains two columns on panel widths', read('apps/web/src/styles.css').includes('grid-template-columns: repeat(2, minmax(0, 1fr));') && read('apps/web/src/styles.css').includes('@media (max-width: 720px)')],
  ['server software file detection', sources.runtimeProfile.includes("libraries', 'net', 'neoforged', 'neoforge") && sources.runtimeProfile.includes("libraries', 'net', 'minecraftforge', 'forge") && sources.runtimeProfile.includes('spark tps')],
  ['Forge and NeoForge TPS commands', sources.runtimeProfile.includes("tpsCommand = 'forge tps'") && sources.runtimeProfile.includes("tpsCommand = 'neoforge tps'")],
  ['TPS collection API', sources.processManager.includes('commandAndCollect') && sources.routes.includes("/api/discord/:id/tps") && sources.app.includes('查看 TPS')],
  ['normal stop hides code zero', sources.bridge.includes('Minecraft 伺服器已停止。') && !sources.bridge.includes('Minecraft 伺服器已停止（code=' )],
  ['channel topic schema and scheduler', sources.database.includes('channel_topic_interval_seconds') && sources.bridge.includes('updateDiscordChannelTopic') && sources.bridge.includes('tickChannelTopics')],
  ['channel topic interval options', ['15', '30', '60'].every((value) => sources.app.includes(`<option value="${value}">`)) && sources.routes.includes('[15, 30, 60]')],
  ['SQLite UTC timestamps are normalized for browser local time', sources.bridge.includes('function sqliteUtcIso') && sources.bridge.includes("replace(' ', 'T')") && sources.bridge.includes('channelTopicLastUpdatedAt: sqliteUtcIso') && sources.bridge.includes('botLastConnectedAt: sqliteUtcIso') && sources.bridge.includes('lastSentAt: sqliteUtcIso')],
  ['Discord uptime follows Java process creation time', sources.processManager.includes('private runtimeUptime(runtime: Runtime') && sources.processManager.includes('runtime.trackedJavaCreationTimeMs') && sources.processManager.includes('uptime = this.runtimeUptime(runtime, row.creationTimeMs')],
  ['high contrast delivery state', read('apps/web/src/styles.css').includes('.discord-delivery-state strong { color: var(--text); }') && read('apps/web/src/styles.css').includes('.discord-delivery-state small { color: var(--muted); opacity: 1;')],
  ['admin-only Discord API', sources.routes.includes("app.get('/api/discord', { preHandler: adminOnly }") && sources.routes.includes("app.put('/api/discord/:id', { preHandler: adminOnly }")],
  ['Webhook and Bot test endpoints', sources.routes.includes("/test-webhook'") && sources.routes.includes("/test-bot'")],
  ['bridge lifecycle hooks', sources.index.includes('await discordBridge.start()') && sources.index.includes('discordBridge.stop()')],
  ['separate Discord sidebar page', sources.app.includes('Discord 整合') && sources.app.includes('Discord → Minecraft 聊天')],
  ['typed bidirectional response', sources.types.includes("direction: 'bidirectional'") && sources.types.includes("version: '1.0.4'")],
  ['saved secrets remain masked in normal settings reads', sources.app.includes("const DISCORD_SECRET_MASK = '••••••••••••••••'") && sources.app.includes('entry.configured ? DISCORD_SECRET_MASK') && sources.app.includes('entry.botConfigured ? DISCORD_SECRET_MASK') && sources.app.includes('draft.webhookDirty ?') && sources.app.includes('draft.botTokenDirty ?')],
  ['admin-only explicit secret reveal', sources.routes.includes("/api/discord/:id/reveal-secret") && sources.routes.includes("z.enum(['webhookUrl', 'botToken'])") && sources.routes.includes("'Cache-Control', 'no-store, private, max-age=0'") && sources.bridge.includes('export function revealDiscordSecret')],
  ['secret eye buttons decrypt on demand', sources.app.includes('toggleDiscordSecret') && sources.app.includes("void toggleDiscordSecret(row, 'webhookUrl')") && sources.app.includes("void toggleDiscordSecret(row, 'botToken')") && sources.app.includes('revealingSecretKey')],
  ['TP is a recommended default', sources.commandCatalog.includes("item('tp'") && sources.commandCatalog.includes('true),\n    item(\'weather\'') && sources.database.includes('command_defaults_version')],
  ['collapsible Discord instances', sources.app.includes('expandedInstanceIds') && sources.app.includes('全部開啟') && sources.app.includes('開啟設定')],
  ['per-instance console encoding schema', sources.database.includes('input_encoding') && sources.database.includes('output_encoding') && sources.routes.includes('inputEncoding: z.enum(CONSOLE_ENCODINGS)') && sources.types.includes("export type ConsoleEncoding = 'utf8'")],
  ['all requested console encodings', ['utf8', 'utf16', 'gbk', 'gb2312', 'gb18030', 'big5', 'big5hkscs', 'shift_jis'].every((name) => sources.consoleEncoding.includes(`'${name}'`)) && sources.app.includes('BIG5-HKSCS') && sources.app.includes('Shift_JIS')],
  ['console output decoder and input encoder', sources.processManager.includes('createConsoleDecoder(outputEncoding)') && sources.processManager.includes('encodeConsoleInput') && sources.processManager.includes('runtime.inputEncoding')],
  ['UTF-8 JVM options avoid legacy Java conflicts', sources.consoleEncoding.includes("settings.inputEncoding !== 'utf8'") && sources.consoleEncoding.includes('-Dfile.encoding=UTF-8') && !sources.consoleEncoding.includes('-Dsun.stdin.encoding=')],
  ['encoding mismatch and JVM override warnings', sources.app.includes('輸入與輸出編碼不同') && sources.app.includes('啟動指令已包含 JVM 編碼參數')],
  ['console auto-scroll follows latest output', sources.app.includes('blockpilot_console_autoscroll_v2') && sources.app.includes('自動捲動：') && sources.app.includes('useLayoutEffect') && sources.app.includes("scrollToLatest('auto')") && sources.app.includes('Scrolling the console never changes the auto-scroll preference') && sources.app.includes('rapid WebSocket batches')],
  ['Discord documentation', sources.docs.includes('Message Content Intent') && sources.docs.includes('AES-256-GCM')],
];

const failed = checks.filter(([, passed]) => !passed);
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}`);
if (failed.length) {
  console.error(`\nBlockPilot Discord 整合 checks failed: ${failed.length}`);
  process.exit(1);
}
console.log(`\nBlockPilot Discord 整合 checks passed: ${checks.length}`);
