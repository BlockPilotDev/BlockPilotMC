/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * Official public-build CurseForge bootstrap.
 *
 * The public package does not ship another machine's runtime DB/JWT secret.
 * The bundled AES-256-GCM envelope is decrypted in memory on first startup,
 * then immediately re-encrypted into local SQLite using the local JWT secret.
 * This is not DRM; derivative projects are prohibited from reusing the Key.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from './config.js';

type Envelope = {
  format: 'bp-curseforge-public-bootstrap-v1';
  algorithm: 'AES-256-GCM';
  iv: string;
  tag: string;
  ciphertext: string;
};

const FILE = path.join(projectRoot, 'config', 'curseforge-public-bootstrap.json');
const CONTEXT = 'BlockPilotMC Official Public CurseForge Bootstrap v1';

export function readOfficialCurseForgeBootstrapKey(): string {
  if (!fs.existsSync(FILE)) return '';
  try {
    const e = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Envelope;
    if (e.format !== 'bp-curseforge-public-bootstrap-v1' || e.algorithm !== 'AES-256-GCM') return '';
    const key = crypto.createHash('sha256').update(CONTEXT, 'utf8').digest();
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(e.iv, 'base64url'));
    d.setAuthTag(Buffer.from(e.tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(e.ciphertext, 'base64url')), d.final()]).toString('utf8').trim();
  } catch (error) {
    console.warn(`[BlockPilot][WARN] Official CurseForge bootstrap could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    return '';
  }
}
