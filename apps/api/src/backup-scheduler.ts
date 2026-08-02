/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import { audit, db } from './db.js';
import { createBackup, isBackupRunning, pruneScheduledWorldBackups } from './backup-service.js';
import { processManager } from './process-manager.js';

type ScheduledInstance = {
  id: number;
  name: string;
  directory: string;
  intervalMinutes: number;
  retention: number;
  lastAtMs: number | null;
};

class BackupScheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 30_000);
    this.timer.unref?.();
    setTimeout(() => void this.tick(), 5_000).unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const rows = db.prepare(`SELECT id, name, directory,
        auto_backup_interval_minutes as intervalMinutes,
        auto_backup_retention as retention,
        auto_backup_last_at_ms as lastAtMs
        FROM instances WHERE auto_backup_enabled=1`).all() as ScheduledInstance[];
      const now = Date.now();
      for (const row of rows) {
        const intervalMs = Math.max(15, row.intervalMinutes || 60) * 60_000;
        if (!processManager.isRunning(row.id)) continue;
        if (isBackupRunning(row.id)) continue;
        if (row.lastAtMs && now - row.lastAtMs < intervalMs) continue;
        await this.runWorldBackup(row, now);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async runWorldBackup(row: ScheduledInstance, startedAt: number) {
    let savesDisabled = false;
    try {
      processManager.command(row.id, 'save-off');
      processManager.command(row.id, 'save-all flush');
      savesDisabled = true;
      await new Promise((resolve) => setTimeout(resolve, 1800));
      const backup = await createBackup(row, {
        kind: 'scheduled-world', mode: 'worlds', note: '伺服器運行中定時世界存檔備份',
      });
      db.prepare('UPDATE instances SET auto_backup_last_at_ms=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
        .run(startedAt, row.id);
      pruneScheduledWorldBackups(row.id, row.retention || 24);
      audit(null, 'backup.scheduled-world.create', 'instance', String(row.id), backup);
    } catch (error: any) {
      audit(null, 'backup.scheduled-world.failed', 'instance', String(row.id), { message: error?.message ?? String(error) });
    } finally {
      if (savesDisabled && processManager.isRunning(row.id)) {
        try { processManager.command(row.id, 'save-on'); } catch { /* server stopped while backing up */ }
      }
    }
  }
}

export const backupScheduler = new BackupScheduler();
