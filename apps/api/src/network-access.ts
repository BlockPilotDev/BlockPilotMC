/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：集中處理面板可用網址、區域網路位址與瀏覽器跨來源驗證。
 * 維護原則：只允許本機、目前主機名稱、實際網卡位址或管理員明確設定的來源，
 * 避免為了方便手機連線而直接反射所有 Origin。
 */

import os from 'node:os';

/** 回傳目前主機可供同網段裝置使用的非內部 IPv4 位址。 */
export function localIpv4Addresses(): string[] {
  const addresses = new Set<string>();
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) addresses.add(entry.address);
    }
  }
  const priority = (address: string): number => {
    if (address.startsWith('192.168.')) return 0;
    if (address.startsWith('10.')) return 1;
    const second = Number(address.split('.')[1]);
    if (address.startsWith('172.') && second >= 16 && second <= 31) return 2;
    if (address.startsWith('169.254.')) return 4;
    return 3;
  };
  return [...addresses].sort((left, right) => priority(left) - priority(right)
    || left.localeCompare(right, 'en-US', { numeric: true }));
}

/**
 * 將 WEB_ORIGINS 與舊版 WEB_ORIGIN 轉成去重後的完整來源清單。
 * 值可使用逗號、分號或換行分隔；路徑與尾端斜線會被移除。
 */
export function parseConfiguredOrigins(value: string | undefined, legacyValue: string | undefined): string[] {
  const origins = new Set<string>();
  const candidates = [value, legacyValue]
    .filter((item): item is string => Boolean(item?.trim()))
    .flatMap((item) => item.split(/[;,\r\n]+/));

  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      origins.add(parsed.origin);
    } catch {
      // 無效來源不應讓面板無法啟動；啟動時會由設定警告提示管理員修正。
    }
  }
  return [...origins];
}

/** 產生面板在本機與區域網路中可直接開啟的網址。 */
export function panelAccessUrls(port: number, host: string): {
  localUrl: string;
  lanUrls: string[];
  allUrls: string[];
} {
  const localUrl = `http://127.0.0.1:${port}`;
  const lanUrls = host === '127.0.0.1' || host === 'localhost' || host === '::1'
    ? []
    : localIpv4Addresses().map((address) => `http://${address}:${port}`);
  return { localUrl, lanUrls, allUrls: [localUrl, ...lanUrls] };
}

/**
 * 驗證瀏覽器 Origin 是否可信任。
 * 同一套面板由 Fastify 提供前端與 API，因此主要允許：
 * 1. 管理員在 WEB_ORIGINS / WEB_ORIGIN 明確設定的來源；
 * 2. localhost、127.0.0.1、主機名稱與目前實際 LAN IPv4；
 * 3. 沒有 Origin 的 CLI、健康檢查與同源非瀏覽器請求。
 */
export function isAllowedCorsOrigin(origin: string | undefined, configuredOrigins: string[], port: number): boolean {
  if (!origin) return true;
  if (configuredOrigins.includes(origin)) return true;

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

    const effectivePort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    if (effectivePort !== String(port)) return false;

    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const trustedHosts = new Set([
      'localhost',
      '127.0.0.1',
      '::1',
      os.hostname().toLowerCase(),
      ...localIpv4Addresses().map((address) => address.toLowerCase()),
    ]);
    return trustedHosts.has(hostname);
  } catch {
    return false;
  }
}
