/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import websocket from '@fastify/websocket';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { config, projectRoot } from './config.js';
import './db.js';
import { routes } from './routes.js';
import { backupScheduler } from './backup-scheduler.js';
import { isAllowedCorsOrigin, panelAccessUrls } from './network-access.js';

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

const releaseWeb = path.join(projectRoot, 'web');
const sourceWeb = path.join(projectRoot, 'apps/web/dist');
const webDist = fs.existsSync(path.join(releaseWeb, 'index.html')) ? releaseWeb : sourceWeb;
if (fs.existsSync(webDist)) {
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

app.addHook('onReady', async () => backupScheduler.start());
app.addHook('onClose', async () => backupScheduler.stop());

await app.listen({ port: config.port, host: config.host });

const access = panelAccessUrls(config.port, config.host);
console.log(`[BlockPilot][Network] 監聽位址：${config.host}:${config.port}`);
console.log(`[BlockPilot][Network] 本機網址：${access.localUrl}`);
for (const url of access.lanUrls) console.log(`[BlockPilot][Network] 區域網路：${url}`);
if (!access.lanUrls.length && ['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
  console.warn('[BlockPilot][WARN] 目前僅監聽本機；手機連線請將 HOST 設為 0.0.0.0。');
}
if (/^(12345678|password|admin|change-this-immediately|ChangeThisPassword_2026|replace-with-a-long-random-password)$/i.test(config.adminPassword)) {
  console.warn('[BlockPilot][WARN] 目前管理員密碼過於常見，請登入後立即變更。');
}

// 接收作業系統停止訊號時先關閉 HTTP/WebSocket 與排程，避免資料仍在寫入時直接中止。
let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[BlockPilot] 收到 ${signal}，正在安全關閉面板服務…`);
  try { await app.close(); }
  catch (error) { console.error('[BlockPilot][ERROR] 關閉服務時發生錯誤：', error); }
  finally { process.exit(0); }
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
