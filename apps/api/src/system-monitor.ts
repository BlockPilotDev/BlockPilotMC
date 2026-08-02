/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import os from 'node:os';

export type HostMetricPoint = {
  at: number;
  cpu: number;
  memory: number;
  freeMemory: number;
  totalMemory: number;
};

type CpuSnapshot = { idle: number; total: number };

function cpuSnapshot(): CpuSnapshot {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

class SystemMonitor {
  private previousCpu = cpuSnapshot();
  private points: HostMetricPoint[] = [];
  private currentPoint: HostMetricPoint;
  private timer: NodeJS.Timeout;
  private readonly maxPoints = 240;

  constructor() {
    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();
    this.currentPoint = {
      at: Date.now(), cpu: 0, memory: Math.max(0, totalMemory - freeMemory), freeMemory, totalMemory,
    };
    this.points.push(this.currentPoint);
    this.timer = setInterval(() => this.sample(), 3000);
    this.timer.unref();
  }

  private sample() {
    const nextCpu = cpuSnapshot();
    const totalDelta = Math.max(0, nextCpu.total - this.previousCpu.total);
    const idleDelta = Math.max(0, nextCpu.idle - this.previousCpu.idle);
    this.previousCpu = nextCpu;
    const cpu = totalDelta > 0 ? Math.min(100, Math.max(0, (1 - idleDelta / totalDelta) * 100)) : this.currentPoint.cpu;
    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();
    const point: HostMetricPoint = {
      at: Date.now(),
      cpu: Number.isFinite(cpu) ? cpu : 0,
      memory: Math.max(0, totalMemory - freeMemory),
      freeMemory,
      totalMemory,
    };
    this.currentPoint = point;
    this.points.push(point);
    if (this.points.length > this.maxPoints) this.points.splice(0, this.points.length - this.maxPoints);
  }

  current() {
    return {
      ...this.currentPoint,
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      cpuModel: os.cpus()[0]?.model ?? 'Unknown CPU',
      cpuCount: os.cpus().length,
      uptime: os.uptime() * 1000,
    };
  }

  history(limit = 120) {
    const safeLimit = Math.max(1, Math.min(this.maxPoints, Math.floor(limit)));
    return this.points.slice(-safeLimit);
  }
}

export const systemMonitor = new SystemMonitor();
