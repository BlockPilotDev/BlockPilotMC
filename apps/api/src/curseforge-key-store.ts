/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * CurseForge Core API key storage. The key is encrypted at rest in SQLite and
 * is never returned by normal settings/status endpoints.
 */

import crypto from 'node:crypto';
import { config, legacyCurseForgeApiKeyForMigration } from './config.js';
import { db } from './db.js';
import { readOfficialCurseForgeBootstrapKey } from './curseforge-bootstrap.js';

const SETTING_KEY = 'curseforge_api_key_secret';
const PREFIX = 'bp-curseforge-core-v1';
const key = crypto.createHash('sha256')
  .update('BlockPilotMC CurseForge Core API secret\0', 'utf8')
  .update(config.jwtSecret, 'utf8')
  .digest();

function encrypt(value: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.');
}

function decrypt(value: string) {
  const [prefix, iv, tag, payload] = value.split('.');
  if (prefix !== PREFIX || !iv || !tag || !payload) throw new Error('CurseForge API Key 加密資料格式不正確');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(payload, 'base64url')), decipher.final()]).toString('utf8');
}

function storedSecret(): string | null {
  const row = db.prepare('SELECT value FROM panel_settings WHERE key=?').get(SETTING_KEY) as { value: string } | undefined;
  return row?.value || null;
}

function putSecret(secret: string) {
  db.prepare(`INSERT INTO panel_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`)
    .run(SETTING_KEY, secret);
}

export function readCurseForgeApiKey(): string {
  const secret = storedSecret();
  if (!secret) return '';
  try { return decrypt(secret).trim(); }
  catch { return ''; }
}

export function saveCurseForgeApiKey(value: string) {
  const normalized = value.trim();
  if (normalized.length < 20 || normalized.length > 512) throw new Error('CurseForge API Key 長度不正確');
  putSecret(encrypt(normalized));
  return curseForgeKeyStatus();
}

export function clearCurseForgeApiKey() {
  db.prepare('DELETE FROM panel_settings WHERE key=?').run(SETTING_KEY);
  return curseForgeKeyStatus();
}

export function curseForgeKeyStatus() {
  const value = readCurseForgeApiKey();
  return {
    curseForgeConfigured: Boolean(value),
    curseForgeKeyHint: value ? `••••••••${value.slice(-4)}` : null,
    curseForgeKeyStorage: 'encrypted-sqlite' as const,
  };
}

// One-time upgrade path from legacy builds. config.ts removes the old line
// from .env before normal operation continues; only the in-memory legacy value
// reaches this migration block.
if (!storedSecret() && legacyCurseForgeApiKeyForMigration) {
  try {
    putSecret(encrypt(legacyCurseForgeApiKeyForMigration));
    console.log('[BlockPilot][Security] CurseForge API Key migrated from .env to encrypted SQLite storage.');
  } catch (error) {
    console.warn(`[BlockPilot][WARN] CurseForge API Key migration failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}


// Official public-build bootstrap. Fresh installs import the bundled credential
// into device-local AES-256-GCM SQLite storage.
if (!storedSecret()) {
  try {
    const bundled = readOfficialCurseForgeBootstrapKey();
    if (bundled) {
      putSecret(encrypt(bundled));
      console.log('[BlockPilot][Security] Official CurseForge API credential initialized into local AES-256-GCM SQLite storage.');
    }
  } catch (error) {
    console.warn(`[BlockPilot][WARN] Official CurseForge credential bootstrap failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
