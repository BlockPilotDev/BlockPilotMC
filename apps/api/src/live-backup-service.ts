/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * Direct live-world ZIP workflow for running Windows modpack servers.
 */

import { createBackup, type BackupMode } from './backup-service.js';
import { processManager } from './process-manager.js';

type InstanceRef = { id: number; name: string; directory: string };

function isSaveOffCompletion(line: string) {
  if (line.includes('[COMMAND]')) return false;
  return /Automatic saving is now disabled|自動儲存.*停用|自動保存.*禁用/i.test(line);
}

function isSaveFlushCompletion(line: string) {
  if (line.includes('[COMMAND]')) return false;
  return /Saved the game|Saved the world|All dimensions are saved|保存.*世界|儲存.*世界/i.test(line);
}

function releaseSaving(instanceId: number) {
  if (!processManager.isRunning(instanceId)) return;
  try { processManager.command(instanceId, 'save-on'); }
  catch { /* server may have stopped while ZIP was being created */ }
}

export async function createLiveSafeBackup(
  instance: InstanceRef,
  options: { kind?: string; note?: string; mode?: BackupMode } = {},
) {
  let savesDisabled = false;

  try {
    if (!processManager.isRunning(instance.id)) {
      return await createBackup(instance, options);
    }

    const saveOffLine = await processManager.commandAndWait(
      instance.id,
      'save-off',
      isSaveOffCompletion,
      5_000,
    );
    savesDisabled = true;
    if (!saveOffLine) await new Promise((resolve) => setTimeout(resolve, 500));

    const savedLine = await processManager.commandAndWait(
      instance.id,
      'save-all flush',
      isSaveFlushCompletion,
      12_000,
    );
    if (!savedLine) {
      throw new Error('Minecraft 未在期限內確認 save-all flush 完成，為避免不一致的世界備份，本次已取消');
    }

    return await createBackup(instance, {
      ...options,
      archiveFormat: options.mode === 'worlds' && process.platform === 'win32' ? 'zip' : 'tar.gz',
    });
  } finally {
    if (savesDisabled) releaseSaving(instance.id);
  }
}
