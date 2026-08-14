/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ProcessEntry = {
  pid: number;
  parentPid: number;
  name: string;
  executable?: string | null;
  commandLine?: string | null;
  creationTimeMs?: number | null;
  cpuTime100ns?: number | null;
  memoryBytes?: number | null;
  /** Time when this OS process snapshot was actually collected. Cached rows keep the same value. */
  sampledAtMs?: number | null;
};

type WindowsProcessJson = {
  ProcessId?: number;
  ParentProcessId?: number;
  Name?: string;
  ExecutablePath?: string;
  CommandLine?: string;
  CreationTimeMs?: number | string;
  KernelModeTime?: number | string;
  UserModeTime?: number | string;
  WorkingSetSize?: number | string;
};

function windowsPowerShellObject(selectExpression: string) {
  return [
    '$ErrorActionPreference="Stop"',
    `$items = ${selectExpression}`,
    '$result = @($items | ForEach-Object {',
    '  $created = $null',
    '  if ($_.CreationDate) { try { $created = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } catch {} }',
    '  [PSCustomObject]@{',
    '    ProcessId = [int]$_.ProcessId',
    '    ParentProcessId = [int]$_.ParentProcessId',
    '    Name = [string]$_.Name',
    '    ExecutablePath = if ($_.ExecutablePath) { [string]$_.ExecutablePath } else { $null }',
    '    CommandLine = if ($_.CommandLine) { [string]$_.CommandLine } else { $null }',
    '    CreationTimeMs = $created',
    '    KernelModeTime = [string]$_.KernelModeTime',
    '    UserModeTime = [string]$_.UserModeTime',
    '    WorkingSetSize = [string]$_.WorkingSetSize',
    '  }',
    '})',
    '$result | ConvertTo-Json -Compress',
  ].join('\n');
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapWindowsRows(parsed: WindowsProcessJson | WindowsProcessJson[] | null, sampledAtMs: number): ProcessEntry[] {
  if (!parsed) return [];
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.map((row) => {
    const kernel = numberOrNull(row.KernelModeTime) ?? 0;
    const user = numberOrNull(row.UserModeTime) ?? 0;
    return {
      pid: Number(row.ProcessId),
      parentPid: Number(row.ParentProcessId),
      name: String(row.Name ?? ''),
      executable: row.ExecutablePath ? String(row.ExecutablePath) : null,
      commandLine: row.CommandLine ? String(row.CommandLine) : null,
      creationTimeMs: numberOrNull(row.CreationTimeMs),
      cpuTime100ns: kernel + user,
      memoryBytes: numberOrNull(row.WorkingSetSize),
      sampledAtMs,
    };
  }).filter((row) => Number.isInteger(row.pid) && row.pid > 0 && Number.isInteger(row.parentPid));
}

async function runWindowsProcessQuery(selectExpression: string): Promise<ProcessEntry[]> {
  const command = windowsPowerShellObject(selectExpression);
  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command,
  ], { windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' });
  const sampledAtMs = Date.now();
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  return mapWindowsRows(JSON.parse(trimmed) as WindowsProcessJson | WindowsProcessJson[] | null, sampledAtMs);
}

async function windowsProcesses(): Promise<ProcessEntry[]> {
  return runWindowsProcessQuery('Get-CimInstance Win32_Process');
}

async function windowsJavaProcesses(): Promise<ProcessEntry[]> {
  return runWindowsProcessQuery("Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^javaw?\\.exe$' }");
}

async function windowsProcess(pid: number): Promise<ProcessEntry | null> {
  const rows = await runWindowsProcessQuery(`Get-CimInstance Win32_Process -Filter \"ProcessId = ${pid}\"`);
  return rows[0] ?? null;
}

function readLinuxProcess(pid: number): ProcessEntry | null {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const commandLine = fs.readFileSync(`/proc/${pid}/cmdline`).toString('utf8').replace(/\0/g, ' ').trim();
    const executable = fs.realpathSync(`/proc/${pid}/exe`);
    const name = status.match(/^Name:\s+(.+)$/m)?.[1]?.trim() || path.basename(executable);
    const parentPid = Number(status.match(/^PPid:\s+(\d+)$/m)?.[1] ?? 0);
    const rssKb = Number(status.match(/^VmRSS:\s+(\d+)\s+kB$/m)?.[1] ?? 0);
    const closeParen = stat.lastIndexOf(')');
    const statFields = stat.slice(closeParen + 2).trim().split(/\s+/);
    const clockTicks = 100;
    const userTicks = Number(statFields[11] ?? 0);
    const kernelTicks = Number(statFields[12] ?? 0);
    return {
      pid, parentPid, name, executable, commandLine,
      cpuTime100ns: ((userTicks + kernelTicks) / clockTicks) * 10_000_000,
      memoryBytes: rssKb * 1024,
      sampledAtMs: Date.now(),
    };
  } catch {
    return null;
  }
}

async function unixProcesses(): Promise<ProcessEntry[]> {
  const entries = fs.readdirSync('/proc', { withFileTypes: true });
  return entries.flatMap((entry) => {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) return [];
    const row = readLinuxProcess(Number(entry.name));
    return row ? [row] : [];
  });
}

let processCache: { expires: number; value: ProcessEntry[] } | null = null;
let pending: Promise<ProcessEntry[]> | null = null;

export async function listProcesses(force = false): Promise<ProcessEntry[]> {
  if (!force && processCache && processCache.expires > Date.now()) return processCache.value;
  if (!force && pending) return pending;
  const task = (process.platform === 'win32' ? windowsProcesses() : unixProcesses())
    .then((value) => {
      processCache = { value, expires: Date.now() + 750 };
      return value;
    });
  if (force) return task;
  pending = task.finally(() => { pending = null; });
  return pending;
}

export async function listJavaProcesses(force = false): Promise<ProcessEntry[]> {
  if (process.platform === 'win32') return windowsJavaProcesses();
  const rows = await listProcesses(force);
  return rows.filter(isJavaProcess);
}

export async function getProcess(pid: number): Promise<ProcessEntry | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === 'win32') {
    // Reuse one short-lived Win32_Process snapshot for every instance status request.
    // This avoids starting one PowerShell/CIM process per Minecraft instance when
    // the dashboard refreshes, which previously made returning to the overview slow.
    const rows = await listProcesses();
    return rows.find((row) => row.pid === pid) ?? null;
  }
  return readLinuxProcess(pid);
}

export function descendantProcesses(rootPid: number, rows: ProcessEntry[]) {
  const children = new Map<number, ProcessEntry[]>();
  for (const row of rows) {
    const list = children.get(row.parentPid) ?? [];
    list.push(row);
    children.set(row.parentPid, list);
  }

  const descendants: ProcessEntry[] = [];
  const queue = [...(children.get(rootPid) ?? [])];
  const visited = new Set<number>();
  while (queue.length) {
    const current = queue.shift()!;
    if (visited.has(current.pid)) continue;
    visited.add(current.pid);
    descendants.push(current);
    queue.push(...(children.get(current.pid) ?? []));
  }
  return descendants;
}

export function isJavaProcess(row: ProcessEntry) {
  const candidates = [row.name, row.executable ?? ''];
  return candidates.some((value) => /(^|[\\/])javaw?(?:\.exe)?$/i.test(value.trim()) || /^javaw?(?:\.exe)?$/i.test(value.trim()));
}
