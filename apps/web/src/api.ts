/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import { translateText } from './i18n';
const base = '';

export type AuthSessionInfo = {
  id: string;
  createdAt: number;
  expiresAt: number;
  lastActiveAt: number;
  idleTimeoutMinutes: number;
  deadlineAt: number;
};

const TOKEN_KEY = 'blockpilot_token';
const SESSION_KEY = 'blockpilot_session';
const CREDENTIAL_KEY = 'blockpilot_remembered_credentials';
const DEVICE_KEY = 'blockpilot_device_key';

function parseSession(value: string | null): AuthSessionInfo | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as AuthSessionInfo;
    return parsed?.id && Number.isFinite(parsed.expiresAt) ? parsed : null;
  } catch { return null; }
}

export const auth = {
  get token() { return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY) ?? ''; },
  get session() { return parseSession(sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY)); },
  setSession(token: string, session: AuthSessionInfo, persistent: boolean) {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SESSION_KEY);
    const storage = persistent ? localStorage : sessionStorage;
    storage.setItem(TOKEN_KEY, token);
    storage.setItem(SESSION_KEY, JSON.stringify(session));
  },
  updateSession(session: AuthSessionInfo) {
    const storage = localStorage.getItem(TOKEN_KEY) ? localStorage : sessionStorage;
    storage.setItem(SESSION_KEY, JSON.stringify(session));
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SESSION_KEY);
  },
};

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function deviceCryptoKey() {
  let encoded = localStorage.getItem(DEVICE_KEY);
  if (!encoded) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    encoded = toBase64(bytes);
    localStorage.setItem(DEVICE_KEY, encoded);
  }
  return crypto.subtle.importKey('raw', fromBase64(encoded), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export const rememberedCredentials = {
  async load(): Promise<{ username: string; password: string } | null> {
    const encoded = localStorage.getItem(CREDENTIAL_KEY);
    if (!encoded || !crypto?.subtle) return null;
    try {
      const payload = JSON.parse(encoded) as { iv: string; data: string };
      const key = await deviceCryptoKey();
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(payload.iv) }, key, fromBase64(payload.data));
      const parsed = JSON.parse(new TextDecoder().decode(plain)) as { username?: string; password?: string };
      return parsed.username && typeof parsed.password === 'string' ? { username: parsed.username, password: parsed.password } : null;
    } catch {
      localStorage.removeItem(CREDENTIAL_KEY);
      return null;
    }
  },
  async save(username: string, password: string) {
    if (!crypto?.subtle) throw new Error(translateText('此瀏覽器不支援安全儲存帳密'));
    const key = await deviceCryptoKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify({ username, password }));
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    localStorage.setItem(CREDENTIAL_KEY, JSON.stringify({ iv: toBase64(iv), data: toBase64(new Uint8Array(encrypted)) }));
  },
  clear() { localStorage.removeItem(CREDENTIAL_KEY); },
  exists() { return Boolean(localStorage.getItem(CREDENTIAL_KEY)); },
};

function notifyAuthExpired(message: string) {
  window.dispatchEvent(new CustomEvent('blockpilot:auth-expired', { detail: { message } }));
}


function localizedErrorMessage(body: any, status: number) {
  const issues = Array.isArray(body?.issues) ? body.issues : [];
  const first = issues[0];
  const field = Array.isArray(first?.path) ? first.path.at(-1) : null;
  if (field === 'password' && (first?.code === 'too_small' || /at least 8|8 character/i.test(String(first?.message ?? '')))) return translateText('密碼至少需要 8 個字元');
  if (field === 'password' && first?.code === 'too_big') return translateText('密碼最多只能有 128 個字元');
  const raw = typeof body?.message === 'string' ? body.message : '';
  if (raw.startsWith('[{') && raw.includes('"path":["password"]')) {
    try {
      const parsed = JSON.parse(raw);
      const issue = Array.isArray(parsed) ? parsed[0] : null;
      if (issue?.code === 'too_small') return translateText('密碼至少需要 8 個字元');
      if (issue?.code === 'too_big') return translateText('密碼最多只能有 128 個字元');
    } catch { /* use the normal message below */ }
  }
  return translateText(raw || `HTTP ${status}`);
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (auth.token) headers.set('Authorization', `Bearer ${auth.token}`);

  // Fastify rejects an empty request body when application/json is declared.
  // Only advertise JSON when the request actually contains a body.
  if (options.body != null && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const method = (options.method ?? 'GET').toUpperCase();
  const maxAttempts = method === 'GET' ? 4 : 1;
  let response: Response | null = null;
  let networkError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      response = await fetch(`${base}${path}`, { ...options, headers });
      if (response.ok || ![500, 502, 503, 504].includes(response.status) || attempt === maxAttempts) break;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      networkError = error;
      if (attempt === maxAttempts) throw error;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 250 * attempt));
  }

  if (!response) throw networkError instanceof Error ? networkError : new Error(translateText('無法連線至 BlockPilot API'));
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = localizedErrorMessage(body, response.status);
    if (response.status === 401 && path !== '/api/auth/login') notifyAuthExpired(message);
    throw new Error(message);
  }
  return body as T;
}

export function wsUrl(path: string) {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}${path}`;
}

export async function downloadFile(path: string, suggestedName?: string) {
  const headers = new Headers();
  if (auth.token) headers.set('Authorization', `Bearer ${auth.token}`);
  const response = await fetch(`${base}${path}`, { headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message = localizedErrorMessage(body, response.status);
    if (response.status === 401) notifyAuthExpired(message);
    throw new Error(message);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = suggestedName ?? 'download';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
