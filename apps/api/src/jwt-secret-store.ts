/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MIN_SECRET_LENGTH = 32;
const GENERATED_SECRET_BYTES = 64;
const CREDENTIAL_NAME = 'jwt-secret';

export type JwtSecretProvider =
  | 'systemd-credential'
  | 'docker-secret'
  | 'windows-dpapi'
  | 'systemd-creds'
  | 'protected-file';

export interface JwtSecretResult {
  secret: string;
  provider: JwtSecretProvider;
  created: boolean;
  migrated: boolean;
  warning?: string;
}

interface SecretStoreOptions {
  projectRoot: string;
  legacySecret?: string;
}

function normalizeSecret(value: string | Buffer | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = Buffer.isBuffer(value) ? value.toString('utf8') : value;
  const normalized = text.trim();
  if (normalized.length < MIN_SECRET_LENGTH) return undefined;
  return normalized;
}

function isKnownPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const normalized = value.trim().toLowerCase();
  return normalized.length < MIN_SECRET_LENGTH
    || normalized.includes('replace-this-secret')
    || normalized.includes('replace_with_at_least')
    || normalized === 'dev-only-change-me'
    || normalized === 'change-this-immediately';
}

function generateSecret(): string {
  return crypto.randomBytes(GENERATED_SECRET_BYTES).toString('base64url');
}

function ensureSecurityDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(directory, 0o700); } catch { /* Windows permissions are handled by DPAPI. */ }
}

function atomicWrite(file: string, value: string | Buffer, mode = 0o600): void {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, value, { mode });
  try { fs.chmodSync(temporary, mode); } catch { /* Best effort on Windows. */ }
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, mode); } catch { /* Best effort on Windows. */ }
}

function quarantineUnreadable(file: string): void {
  if (!fs.existsSync(file)) return;
  const suffix = new Date().toISOString().replace(/[:.]/g, '-');
  try { fs.renameSync(file, `${file}.unreadable-${suffix}`); } catch { /* Keep the original for manual recovery. */ }
}

function readExternalCredential(): { secret: string; provider: JwtSecretProvider } | undefined {
  const credentialDirectory = process.env.CREDENTIALS_DIRECTORY?.trim();
  const candidates: Array<{ file: string; provider: JwtSecretProvider }> = [];

  if (credentialDirectory) {
    candidates.push(
      { file: path.join(credentialDirectory, CREDENTIAL_NAME), provider: 'systemd-credential' },
      { file: path.join(credentialDirectory, 'blockpilot-jwt-secret'), provider: 'systemd-credential' },
    );
  }

  candidates.push(
    { file: '/run/secrets/blockpilot_jwt_secret', provider: 'docker-secret' },
    { file: '/run/secrets/jwt-secret', provider: 'docker-secret' },
  );

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate.file)) continue;
      const secret = normalizeSecret(fs.readFileSync(candidate.file));
      if (secret) return { secret, provider: candidate.provider };
    } catch {
      // Continue to the local secure store when a mounted credential is unreadable.
    }
  }
  return undefined;
}

function findPowerShell(): string | undefined {
  for (const executable of ['powershell.exe', 'pwsh.exe']) {
    const result = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8_000,
    });
    if (!result.error && result.status === 0) return executable;
  }
  return undefined;
}

function dpapiProtect(powerShell: string, secret: string): string | undefined {
  const script = [
    'Add-Type -AssemblyName System.Security;',
    '$plain=[Console]::In.ReadToEnd();',
    '$bytes=[Text.Encoding]::UTF8.GetBytes($plain);',
    '$protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Console]::Out.Write([Convert]::ToBase64String($protected));',
  ].join(' ');
  const result = spawnSync(powerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    input: secret,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) return undefined;
  return result.stdout.trim() || undefined;
}

function dpapiUnprotect(powerShell: string, encrypted: string): string | undefined {
  const script = [
    'Add-Type -AssemblyName System.Security;',
    '$cipher=[Console]::In.ReadToEnd().Trim();',
    '$bytes=[Convert]::FromBase64String($cipher);',
    '$plain=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain));',
  ].join(' ');
  const result = spawnSync(powerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    input: encrypted,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) return undefined;
  return normalizeSecret(result.stdout);
}

function hideOnWindows(file: string): void {
  try {
    spawnSync('attrib.exe', ['+H', '+S', file], { windowsHide: true, timeout: 5_000 });
  } catch {
    // The value remains DPAPI encrypted even if the hidden attribute cannot be applied.
  }
}

function loadOrCreateWindowsSecret(securityDir: string, legacySecret?: string): JwtSecretResult {
  const encryptedFile = path.join(securityDir, 'jwt-secret.dpapi');
  const fallbackFile = path.join(securityDir, '.jwt-secret');
  const powerShell = findPowerShell();

  if (powerShell && fs.existsSync(encryptedFile)) {
    try {
      const secret = dpapiUnprotect(powerShell, fs.readFileSync(encryptedFile, 'utf8'));
      if (secret) return { secret, provider: 'windows-dpapi', created: false, migrated: false };
      quarantineUnreadable(encryptedFile);
    } catch {
      quarantineUnreadable(encryptedFile);
    }
  }

  if (fs.existsSync(fallbackFile)) {
    const existing = normalizeSecret(fs.readFileSync(fallbackFile));
    if (existing) {
      if (powerShell) {
        const encrypted = dpapiProtect(powerShell, existing);
        if (encrypted) {
          atomicWrite(encryptedFile, `${encrypted}\n`);
          hideOnWindows(encryptedFile);
          try { fs.rmSync(fallbackFile, { force: true }); } catch { /* Keep it if cleanup fails. */ }
          return { secret: existing, provider: 'windows-dpapi', created: false, migrated: true };
        }
      }
      return {
        secret: existing,
        provider: 'protected-file',
        created: false,
        migrated: false,
        warning: 'Windows DPAPI 無法使用，JWT 金鑰目前由本機受限檔案保存。',
      };
    }
  }

  const migratedSecret = !isKnownPlaceholder(legacySecret) ? normalizeSecret(legacySecret) : undefined;
  const secret = migratedSecret || generateSecret();

  if (powerShell) {
    const encrypted = dpapiProtect(powerShell, secret);
    if (encrypted) {
      atomicWrite(encryptedFile, `${encrypted}\n`);
      hideOnWindows(encryptedFile);
      return { secret, provider: 'windows-dpapi', created: !migratedSecret, migrated: Boolean(migratedSecret) };
    }
  }

  atomicWrite(fallbackFile, `${secret}\n`);
  hideOnWindows(fallbackFile);
  return {
    secret,
    provider: 'protected-file',
    created: !migratedSecret,
    migrated: Boolean(migratedSecret),
    warning: 'Windows DPAPI 無法使用，JWT 金鑰已改由本機受限檔案保存。',
  };
}

function systemdCredsAvailable(): boolean {
  const result = spawnSync('systemd-creds', ['--version'], {
    encoding: 'utf8',
    timeout: 5_000,
  });
  return !result.error && result.status === 0;
}

function systemdDecrypt(file: string): string | undefined {
  const result = spawnSync('systemd-creds', ['decrypt', file, '-'], {
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) return undefined;
  return normalizeSecret(result.stdout);
}

function systemdEncrypt(file: string, secret: string): boolean {
  const result = spawnSync('systemd-creds', ['encrypt', '--name=jwt-secret', '--with-key=auto', '-', file], {
    input: secret,
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) return false;
  try { fs.chmodSync(file, 0o600); } catch { /* Best effort. */ }
  return true;
}

function loadOrCreateUnixSecret(securityDir: string, legacySecret?: string): JwtSecretResult {
  const systemdDir = path.join(securityDir, 'systemd');
  const encryptedFile = path.join(systemdDir, CREDENTIAL_NAME);
  const protectedFile = path.join(securityDir, '.jwt-secret');
  const hasSystemdCreds = process.platform === 'linux' && systemdCredsAvailable();

  if (hasSystemdCreds && fs.existsSync(encryptedFile)) {
    const secret = systemdDecrypt(encryptedFile);
    if (secret) return { secret, provider: 'systemd-creds', created: false, migrated: false };
    quarantineUnreadable(encryptedFile);
  }

  if (fs.existsSync(protectedFile)) {
    const secret = normalizeSecret(fs.readFileSync(protectedFile));
    if (secret) {
      if (hasSystemdCreds) {
        ensureSecurityDirectory(systemdDir);
        if (systemdEncrypt(encryptedFile, secret)) {
          try { fs.rmSync(protectedFile, { force: true }); } catch { /* Keep it if cleanup fails. */ }
          return { secret, provider: 'systemd-creds', created: false, migrated: true };
        }
      }
      return { secret, provider: 'protected-file', created: false, migrated: false };
    }
  }

  const migratedSecret = !isKnownPlaceholder(legacySecret) ? normalizeSecret(legacySecret) : undefined;
  const secret = migratedSecret || generateSecret();

  if (hasSystemdCreds) {
    ensureSecurityDirectory(systemdDir);
    if (systemdEncrypt(encryptedFile, secret)) {
      return { secret, provider: 'systemd-creds', created: !migratedSecret, migrated: Boolean(migratedSecret) };
    }
  }

  atomicWrite(protectedFile, `${secret}\n`, 0o600);
  return {
    secret,
    provider: 'protected-file',
    created: !migratedSecret,
    migrated: Boolean(migratedSecret),
    warning: process.platform === 'linux'
      ? '目前無法使用 systemd-creds，JWT 金鑰已由權限 0600 的本機檔案保存。'
      : undefined,
  };
}

export function loadOrCreateJwtSecret(options: SecretStoreOptions): JwtSecretResult {
  const external = readExternalCredential();
  if (external) {
    return { secret: external.secret, provider: external.provider, created: false, migrated: false };
  }

  const securityDir = path.join(options.projectRoot, 'runtime', 'security');
  ensureSecurityDirectory(securityDir);

  if (process.platform === 'win32') {
    return loadOrCreateWindowsSecret(securityDir, options.legacySecret);
  }
  return loadOrCreateUnixSecret(securityDir, options.legacySecret);
}
