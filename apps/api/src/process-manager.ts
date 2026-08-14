/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { promisify } from 'node:util';
import {
  descendantProcesses, getProcess, isJavaProcess, listProcesses, type ProcessEntry,
} from './process-tree.js';
import { discordBridge } from './discord-bridge.js';
import {
  createConsoleDecoder, encodeConsoleInput, javaConsoleEncodingOptions, normalizeConsoleEncoding,
  type ConsoleEncoding, type ConsoleEncodingSettings,
} from './console-encoding.js';
import { refreshedSystemEnvironment } from './system-environment.js';

type TrackingSource = 'spawned-java' | 'child-java' | 'jar-command-match' | 'waiting-for-java' | 'unavailable';

const execFileAsync = promisify(execFile);

type Runtime = {
  process: ChildProcessWithoutNullStreams;
  startedAt: number;
  directory: string;
  command: string;
  logs: string[];
  runId: string;
  logFile: string;
  logStream: fs.WriteStream | null;
  directJava: boolean;
  expectedJarPath: string | null;
  expectedJarName: string | null;
  trackedJavaPid: number | null;
  trackedJavaCreationTimeMs: number | null;
  trackedJavaExecutable: string | null;
  trackedJavaCommandLine: string | null;
  trackingSource: TrackingSource;
  resolver: Promise<void> | null;
  metricSample: { pid: number; sampledAt: number; cpuTime100ns: number; cpu: number } | null;
  stopping: boolean;
  inputEncoding: ConsoleEncoding;
  outputEncoding: ConsoleEncoding;
};

type ConsoleSession = {
  runId: string;
  startedAt: number;
  endedAt: number | null;
  lines: string[];
  logFile: string;
};

export type MetricPoint = {
  at: number;
  cpu: number;
  memory: number;
};

type MetricStatus = {
  running: boolean;
  cpu: number;
  memory: number;
  uptime: number;
  pid: number | null;
  rootPid: number | null;
  processCount: number;
  javaPid: number | null;
  javaPids: number[];
  javaExecutable: string | null;
  javaCommandLine: string | null;
  jarPath: string | null;
  trackingSource: TrackingSource;
  trackingVerified: boolean;
  metricSource: 'java-pid-native' | 'warming-up' | 'waiting-for-java' | 'unavailable';
};

type JavaLaunch = {
  executable: string;
  args: string[];
  jarPath: string | null;
  jarName: string | null;
};

function tokenizeCommand(command: string): string[] | null {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (const char of command.trim()) {
    if (escaped) { current += char; escaped = false; continue; }
    if (char === '\\' && quote === '"') { escaped = true; current += char; continue; }
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (/\s/.test(char)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += char;
  }
  if (quote) return null;
  if (current) tokens.push(current);
  return tokens;
}

function isJavaExecutable(value: string) {
  return /(^|[\\/])javaw?(?:\.exe)?$/i.test(value.trim()) || /^javaw?(?:\.exe)?$/i.test(value.trim());
}

function jarFromTokens(tokens: string[], directory: string) {
  const index = tokens.findIndex((token) => token.toLowerCase() === '-jar');
  const argument = index >= 0 ? tokens[index + 1] : null;
  if (!argument || /^[-@]/.test(argument)) return { jarPath: null, jarName: null };
  const resolved = path.isAbsolute(argument) ? path.normalize(argument) : path.resolve(directory, argument);
  return { jarPath: resolved, jarName: path.basename(resolved) };
}

function parseJavaLaunch(command: string, directory: string): JavaLaunch | null {
  if (/[|&<>\r\n]/.test(command)) return null;
  const tokens = tokenizeCommand(command);
  if (!tokens?.length || !isJavaExecutable(tokens[0]!)) return null;
  const jar = jarFromTokens(tokens, directory);
  return { executable: tokens[0]!, args: tokens.slice(1), ...jar };
}

function parseExpectedJar(command: string, directory: string) {
  const tokens = tokenizeCommand(command) ?? [];
  return jarFromTokens(tokens, directory);
}

function normalizedText(value: string | null | undefined) {
  return (value ?? '').replace(/["']/g, '').replace(/\\/g, '/').toLowerCase();
}

function sleep(ms: number) { return new Promise((resolve) => setTimeout(resolve, ms)); }


type ConsoleStream = 'stdout' | 'stderr';

type ConsoleClassification = {
  tag: '' | '[JVM]' | '[WARN]' | '[ERR]' | '[STDERR]';
  message: string;
};

function classifyConsoleLine(line: string, stream: ConsoleStream): ConsoleClassification {
  const message = line.trimEnd();
  const javaOptions = message.match(/^(?:NOTE:\s*)?Picked up\s+(JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS):\s*(.*)$/i);
  if (javaOptions) {
    const source = javaOptions[1]!.toUpperCase();
    const options = javaOptions[2]?.trim();
    return {
      tag: '[JVM]',
      message: options ? `已套用 ${source}：${options}` : `已套用 ${source}`,
    };
  }

  const value = message.toLowerCase();
  if (/\b(?:warning|warn)\b|警告|注意/.test(value)) return { tag: '[WARN]', message };
  if (/\b(?:error|exception|fatal|failed|failure)\b|失敗|錯誤/.test(value)) return { tag: '[ERR]', message };
  if (stream === 'stderr') return { tag: '[STDERR]', message };
  return { tag: '', message };
}

class ProcessManager extends EventEmitter {
  private runtimes = new Map<number, Runtime>();
  private histories = new Map<number, MetricPoint[]>();
  private consoleSessions = new Map<number, ConsoleSession>();
  // 3 秒一筆，1200 筆約可保留 60 分鐘的 Java PID CPU/RSS 歷史。
  private maxHistoryPoints = 1200;
  private metricSamplerBusy = false;
  private consoleHistoryDirectory = path.join(process.env.BLOCKPILOT_ROOT || process.cwd(), 'runtime', 'console-history');

  constructor() {
    super();
    // 沒有人開著實體頁面時仍持續抓 Minecraft Java PID 指標。
    const sampler = setInterval(() => void this.sampleRuntimeMetrics(), 3000);
    sampler.unref?.();
  }

  private async sampleRuntimeMetrics() {
    if (this.metricSamplerBusy || this.runtimes.size === 0) return;
    this.metricSamplerBusy = true;
    try {
      await Promise.all([...this.runtimes.keys()].map((id) => this.status(id).catch(() => null)));
    } finally {
      this.metricSamplerBusy = false;
    }
  }

  private appendLog(id: number, runtime: Runtime, entry: string) {
    runtime.logs.push(entry);
    try { runtime.logStream?.write(`${entry}\n`); } catch { /* console persistence is best-effort */ }
    this.emit(`log:${id}`, entry);
    discordBridge.onConsoleLine(id, entry);
  }

  private pushSystemLog(id: number, runtime: Runtime, text: string) {
    this.appendLog(id, runtime, `[${new Date().toISOString()}] [BlockPilot] ${text}`);
  }

  private closeConsoleSession(id: number, runtime: Runtime) {
    const session = this.consoleSessions.get(id);
    if (session?.runId === runtime.runId && session.endedAt === null) session.endedAt = Date.now();
    if (runtime.logStream) {
      try { runtime.logStream.end(); } catch { /* stream may already be closed */ }
      runtime.logStream = null;
    }
  }

  private claimedJavaPids(exceptId: number) {
    return new Set([...this.runtimes.entries()]
      .filter(([id]) => id !== exceptId)
      .map(([, runtime]) => runtime.trackedJavaPid)
      .filter((pid): pid is number => Boolean(pid)));
  }

  private bindJava(id: number, runtime: Runtime, row: ProcessEntry, source: TrackingSource) {
    if (!isJavaProcess(row)) return false;
    const changed = runtime.trackedJavaPid !== row.pid;
    runtime.trackedJavaPid = row.pid;
    runtime.trackedJavaCreationTimeMs = row.creationTimeMs ?? runtime.trackedJavaCreationTimeMs;
    runtime.trackedJavaExecutable = row.executable ?? row.name;
    runtime.trackedJavaCommandLine = row.commandLine ?? runtime.trackedJavaCommandLine;
    runtime.trackingSource = source;
    runtime.metricSample = null;
    if (changed) {
      const jar = runtime.expectedJarPath ? `，JAR：${runtime.expectedJarPath}` : '';
      this.pushSystemLog(id, runtime, `已綁定 Minecraft Java PID ${row.pid}${jar}`);
    }
    return true;
  }

  private scoreJavaCandidate(runtime: Runtime, row: ProcessEntry, descendantPids: Set<number>) {
    if (!isJavaProcess(row)) return -1;
    let score = 0;
    if (descendantPids.has(row.pid)) score += 200;
    if (row.creationTimeMs && row.creationTimeMs >= runtime.startedAt - 5000) score += 40;
    const commandLine = normalizedText(row.commandLine);
    if (runtime.expectedJarName && commandLine.includes(runtime.expectedJarName.toLowerCase())) score += 160;
    if (runtime.expectedJarPath && commandLine.includes(normalizedText(runtime.expectedJarPath))) score += 240;
    const launchTokens = (tokenizeCommand(runtime.command) ?? [])
      .filter((token) => token.startsWith('@') || /(?:forge|neoforge|fabric|paper|purpur|server).*\.(?:jar|txt)$/i.test(token))
      .map((token) => normalizedText(token));
    if (launchTokens.length && launchTokens.every((token) => commandLine.includes(path.basename(token)))) score += 80;
    return score;
  }

  private async resolveJavaOnce(id: number, runtime: Runtime) {
    const rootPid = runtime.process.pid;
    if (!rootPid) return false;
    const rows = await listProcesses(true);
    const descendants = descendantProcesses(rootPid, rows);
    const descendantPids = new Set(descendants.map((row) => row.pid));
    if (runtime.directJava) descendantPids.add(rootPid);
    const claimed = this.claimedJavaPids(id);
    const candidates = rows
      .filter((row) => isJavaProcess(row) && !claimed.has(row.pid))
      .map((row) => ({ row, score: this.scoreJavaCandidate(runtime, row, descendantPids) }))
      .filter(({ score }) => score >= 40)
      .sort((a, b) => b.score - a.score || (b.row.creationTimeMs ?? 0) - (a.row.creationTimeMs ?? 0));
    const best = candidates[0];
    if (!best) return false;
    const source: TrackingSource = descendantPids.has(best.row.pid) ? 'child-java' : 'jar-command-match';
    return this.bindJava(id, runtime, best.row, source);
  }

  private beginResolver(id: number, runtime: Runtime) {
    if (runtime.resolver) return;
    runtime.resolver = (async () => {
      const deadline = Date.now() + 30_000;
      while (this.runtimes.get(id) === runtime && !runtime.trackedJavaPid && Date.now() < deadline) {
        try {
          if (await this.resolveJavaOnce(id, runtime)) return;
        } catch {
          // The next poll retries. Process discovery is best-effort during JVM startup.
        }
        await sleep(350);
      }
    })().finally(() => { runtime.resolver = null; });
  }

  start(id: number, directory: string, command: string, encodingSettings: Partial<ConsoleEncodingSettings> = {}) {
    if (this.runtimes.has(id)) throw new Error('Instance is already running');
    this.histories.set(id, []);
    const startedAt = Date.now();
    const inputEncoding = normalizeConsoleEncoding(encodingSettings.inputEncoding);
    const outputEncoding = normalizeConsoleEncoding(encodingSettings.outputEncoding);
    const runId = `${id}-${startedAt}`;
    fs.mkdirSync(this.consoleHistoryDirectory, { recursive: true });
    const logFile = path.join(this.consoleHistoryDirectory, `instance-${id}-current.log`);
    const logStream = fs.createWriteStream(logFile, { flags: 'w', encoding: 'utf8' });
    logStream.on('error', () => { /* in-memory console history remains available */ });
    const session: ConsoleSession = { runId, startedAt, endedAt: null, lines: [], logFile };
    this.consoleSessions.set(id, session);
    this.emit(`reset:${id}`, { runId, startedAt });
    const java = parseJavaLaunch(command, directory);
    const expectedJar = java ?? parseExpectedJar(command, directory);
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const shellArgs = process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-lc', command];
    // Refresh PATH/JAVA_HOME at the moment the server is started. Windows installers
    // can add Java after BlockPilotMC has already been running for hours.
    const freshSystemEnv = refreshedSystemEnvironment();
    const consoleEnv = {
      ...freshSystemEnv,
      LANG: freshSystemEnv.LANG || 'zh_TW.UTF-8',
      LC_ALL: freshSystemEnv.LC_ALL || 'zh_TW.UTF-8',
      JAVA_TOOL_OPTIONS: [freshSystemEnv.JAVA_TOOL_OPTIONS, ...javaConsoleEncodingOptions({ inputEncoding, outputEncoding })]
        .filter(Boolean).join(' '),
    };
    const child = java
      ? spawn(java.executable, java.args, { cwd: directory, env: consoleEnv, stdio: 'pipe', windowsHide: true })
      : spawn(shell, shellArgs, { cwd: directory, env: consoleEnv, stdio: 'pipe', windowsHide: true });
    const runtime: Runtime = {
      process: child,
      startedAt,
      directory,
      command,
      logs: session.lines,
      runId,
      logFile,
      logStream,
      directJava: Boolean(java),
      expectedJarPath: expectedJar.jarPath,
      expectedJarName: expectedJar.jarName,
      trackedJavaPid: java ? (child.pid ?? null) : null,
      trackedJavaCreationTimeMs: null,
      trackedJavaExecutable: java ? java.executable : null,
      trackedJavaCommandLine: java ? command : null,
      trackingSource: java ? 'spawned-java' : 'waiting-for-java',
      resolver: null,
      metricSample: null,
      stopping: false,
      inputEncoding,
      outputEncoding,
    };
    this.runtimes.set(id, runtime);
    discordBridge.onProcessStarted(id);

    if (runtime.trackedJavaPid) {
      this.pushSystemLog(id, runtime, `啟動時直接取得 Java PID ${runtime.trackedJavaPid}${runtime.expectedJarPath ? `，JAR：${runtime.expectedJarPath}` : ''}`);
    } else {
      this.beginResolver(id, runtime);
    }

    const decoders = { stdout: createConsoleDecoder(outputEncoding), stderr: createConsoleDecoder(outputEncoding) };
    const pending = { stdout: '', stderr: '' };
    const emitLine = (line: string, stream: ConsoleStream) => {
      if (!line) return;
      const classified = classifyConsoleLine(line, stream);
      const tag = classified.tag ? ` ${classified.tag}` : '';
      const entry = `[${new Date().toISOString()}]${tag} ${classified.message}`;
      this.appendLog(id, runtime, entry);
    };
    const push = (chunk: Buffer, stream: 'stdout' | 'stderr') => {
      const text = pending[stream] + decoders[stream].write(chunk);
      const lines = text.split(/\r?\n/);
      pending[stream] = lines.pop() ?? '';
      for (const line of lines) emitLine(line, stream);
    };
    const flush = (stream: 'stdout' | 'stderr') => {
      const text = pending[stream] + decoders[stream].end();
      pending[stream] = '';
      if (text) emitLine(text, stream);
    };

    child.stdout.on('data', (c) => push(c, 'stdout'));
    child.stderr.on('data', (c) => push(c, 'stderr'));
    child.stdout.on('end', () => flush('stdout'));
    child.stderr.on('end', () => flush('stderr'));
    child.on('exit', (code, signal) => {
      this.appendLog(id, runtime, `[${new Date().toISOString()}] process exited (code=${code}, signal=${signal})`);
      this.closeConsoleSession(id, runtime);
      this.emit(`exit:${id}`, { code, signal });
      this.recordHistory(id, { at: Date.now(), cpu: 0, memory: 0 });
      if (this.runtimes.get(id) === runtime) this.runtimes.delete(id);
      // Remove the runtime before Discord updates the channel topic so the topic immediately shows stopped.
      discordBridge.onProcessExited(id, code, signal);
    });
    child.on('error', (error) => this.appendLog(id, runtime, `[${new Date().toISOString()}] [ERR] ${error.message}`));
    return { pid: child.pid, javaPid: runtime.trackedJavaPid, jarPath: runtime.expectedJarPath, directJava: Boolean(java) };
  }

  private async waitForRuntimeExit(id: number, runtime: Runtime, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    while (this.runtimes.get(id) === runtime && Date.now() < deadline) await sleep(200);
    return this.runtimes.get(id) !== runtime;
  }

  private async killProcessTree(rootPid: number | null, additionalPids: number[] = []) {
    const roots = [...new Set([rootPid, ...additionalPids]
      .filter((pid): pid is number => Number.isInteger(pid) && Number(pid) > 0 && Number(pid) !== process.pid))];
    if (!roots.length) return;

    if (process.platform === 'win32') {
      for (const pid of roots) {
        try {
          await execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
            windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 * 1024,
          });
        } catch {
          // taskkill returns an error when the process already exited; that is a successful end state.
        }
      }
      return;
    }

    let rows: ProcessEntry[] = [];
    try { rows = await listProcesses(true); } catch { /* best effort */ }
    const targets = new Set<number>();
    for (const pid of roots) {
      for (const child of descendantProcesses(pid, rows)) targets.add(child.pid);
      targets.add(pid);
    }
    for (const pid of [...targets].reverse()) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* already stopped */ }
    }
  }

  async forceStop(id: number) {
    const runtime = this.runtimes.get(id);
    if (!runtime) return false;
    runtime.stopping = true;
    this.pushSystemLog(id, runtime, '正在強制關閉啟動器與全部 Minecraft 子程序…');
    await this.killProcessTree(runtime.process.pid ?? null, runtime.trackedJavaPid ? [runtime.trackedJavaPid] : []);
    if (!(await this.waitForRuntimeExit(id, runtime, 3000))) {
      try { runtime.process.kill('SIGKILL'); } catch { /* already stopped */ }
      await this.waitForRuntimeExit(id, runtime, 1200);
    }
    if (this.runtimes.get(id) === runtime) {
      this.appendLog(id, runtime, `[${new Date().toISOString()}] [BlockPilot] 強制關閉完成`);
      this.closeConsoleSession(id, runtime);
      this.recordHistory(id, { at: Date.now(), cpu: 0, memory: 0 });
      this.runtimes.delete(id);
      this.emit(`exit:${id}`, { code: null, signal: 'SIGKILL' });
      discordBridge.onProcessExited(id, null, 'SIGKILL');
    }
    return true;
  }

  private writeCommand(runtime: Runtime, command: string) {
    const payload = encodeConsoleInput(`${command}\n`, runtime.inputEncoding);
    runtime.process.stdin.write(payload);
  }

  async stop(id: number, timeoutMs = 15000) {
    const runtime = this.runtimes.get(id);
    if (!runtime) return false;
    runtime.stopping = true;
    this.pushSystemLog(id, runtime, '已送出 Minecraft stop 指令，等待世界存檔與正常關閉…');
    try { this.writeCommand(runtime, 'stop'); }
    catch { return this.forceStop(id); }

    const exited = await this.waitForRuntimeExit(id, runtime, timeoutMs);
    if (!exited) {
      this.pushSystemLog(id, runtime, '正常停止逾時，將關閉啟動器程序樹，避免 ServerStarter 再次自動開服。');
      await this.forceStop(id);
    }
    return true;
  }

  async restart(id: number, directory: string, command: string, encodingSettings: Partial<ConsoleEncodingSettings> = {}) {
    await this.stop(id);
    await sleep(800);
    return this.start(id, directory, command, encodingSettings);
  }

  command(id: number, command: string) {
    const runtime = this.runtimes.get(id);
    if (!runtime) throw new Error('Instance is not running');
    this.appendLog(id, runtime, `[${new Date().toISOString()}] [COMMAND] > ${command}`);
    this.writeCommand(runtime, command);
  }

  /**
   * Register the listener before writing the command so fast console responses are not missed.
   * Used by Discord integration for the read-only `players` command.
   */
  async commandAndWait(id: number, command: string, predicate: (entry: string) => boolean, timeoutMs = 4000): Promise<string | null> {
    if (!this.runtimes.has(id)) throw new Error('Instance is not running');
    return new Promise<string | null>((resolve, reject) => {
      const eventName = `log:${id}`;
      let timer: NodeJS.Timeout | null = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        this.off(eventName, listener);
      };
      const listener = (entry: string) => {
        try {
          if (!predicate(entry)) return;
          cleanup();
          resolve(entry);
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      this.on(eventName, listener);
      timer = setTimeout(() => {
        cleanup();
        resolve(null);
      }, Math.max(250, timeoutMs));
      try { this.command(id, command); }
      catch (error) {
        cleanup();
        reject(error);
      }
    });
  }


  /**
   * Collect several matching console lines after a command. TPS commands from Forge and
   * NeoForge can emit one line per dimension plus an overall summary, so returning only
   * the first line would hide the useful result.
   */
  async commandAndCollect(
    id: number,
    command: string,
    predicate: (entry: string) => boolean,
    timeoutMs = 5500,
    quietMs = 700,
    maxLines = 20,
  ): Promise<string[]> {
    if (!this.runtimes.has(id)) throw new Error('Instance is not running');
    return new Promise<string[]>((resolve, reject) => {
      const eventName = `log:${id}`;
      const entries: string[] = [];
      let hardTimer: NodeJS.Timeout | null = null;
      let quietTimer: NodeJS.Timeout | null = null;
      let settled = false;
      const cleanup = () => {
        if (hardTimer) clearTimeout(hardTimer);
        if (quietTimer) clearTimeout(quietTimer);
        this.off(eventName, listener);
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(entries);
      };
      const listener = (entry: string) => {
        try {
          if (!predicate(entry)) return;
          entries.push(entry);
          if (entries.length >= Math.max(1, maxLines)) return finish();
          if (quietTimer) clearTimeout(quietTimer);
          quietTimer = setTimeout(finish, Math.max(150, quietMs));
        } catch (error) {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        }
      };
      this.on(eventName, listener);
      hardTimer = setTimeout(finish, Math.max(500, timeoutMs));
      try { this.command(id, command); }
      catch (error) {
        settled = true;
        cleanup();
        reject(error);
      }
    });
  }

  logs(id: number) { return this.consoleSessions.get(id)?.lines ?? []; }
  consoleSnapshot(id: number) {
    const session = this.consoleSessions.get(id);
    if (!session) return { runId: null, startedAt: null, endedAt: null, logFile: null, lines: [] as string[] };
    return { ...session, lines: [...session.lines] };
  }
  isRunning(id: number) { return this.runtimes.has(id); }

  private recordHistory(id: number, point: MetricPoint) {
    const rows = this.histories.get(id) ?? [];
    const last = rows.at(-1);
    // 歷史約 3 秒一筆；前端每秒讀取目前值不會快速塞滿歷史陣列。
    if (last && point.at - last.at < 3000) rows[rows.length - 1] = point;
    else rows.push(point);
    if (rows.length > this.maxHistoryPoints) rows.splice(0, rows.length - this.maxHistoryPoints);
    this.histories.set(id, rows);
  }

  history(id: number, limit = 120) {
    const safeLimit = Math.max(1, Math.min(this.maxHistoryPoints, Math.floor(limit)));
    return (this.histories.get(id) ?? []).slice(-safeLimit);
  }

  private capture(id: number, status: MetricStatus) {
    if (status.running) this.recordHistory(id, { at: Date.now(), cpu: status.cpu, memory: status.memory });
    return status;
  }

  private emptyStatus(running: boolean, uptime = 0, rootPid: number | null = null): MetricStatus {
    return {
      running, cpu: 0, memory: 0, uptime, pid: null, rootPid,
      processCount: 0, javaPid: null, javaPids: [], javaExecutable: null,
      javaCommandLine: null, jarPath: null, trackingSource: running ? 'waiting-for-java' : 'unavailable',
      trackingVerified: false, metricSource: running ? 'waiting-for-java' : 'unavailable',
    };
  }

  /** Prefer the Minecraft Java PID creation time; fall back to the panel launch timestamp until Java is detected. */
  private runtimeUptime(runtime: Runtime, creationTimeMs: number | null = runtime.trackedJavaCreationTimeMs) {
    const now = Date.now();
    const javaStartedAt = Number(creationTimeMs);
    const startedAt = Number.isFinite(javaStartedAt) && javaStartedAt > 0 && javaStartedAt <= now + 2_000
      ? javaStartedAt
      : runtime.startedAt;
    return Math.max(0, now - startedAt);
  }

  private cpuPercentage(
    runtime: Runtime,
    pid: number,
    cpuTime100ns: number | null | undefined,
    sampledAtMs: number | null | undefined,
  ) {
    const previous = runtime.metricSample;
    if (!Number.isFinite(cpuTime100ns)) {
      return { cpu: previous?.pid === pid ? previous.cpu : 0, warm: !previous || previous.pid !== pid };
    }

    const sampledAt = Number.isFinite(sampledAtMs) ? Number(sampledAtMs) : Date.now();
    const currentCpuTime = Number(cpuTime100ns);

    // listProcesses() deliberately caches one Win32_Process snapshot for a short period.
    // The instance page + overview + background sampler can all ask for status during that
    // same cache window. Consuming the identical cumulative CPU time twice used to produce:
    //   3.9% -> 0.0% -> 3.7% -> 0.0%
    // Keep the previously calculated percentage until a genuinely new OS snapshot arrives.
    if (previous && previous.pid === pid && sampledAt <= previous.sampledAt) {
      return { cpu: previous.cpu, warm: false };
    }

    if (!previous || previous.pid !== pid || sampledAt <= previous.sampledAt) {
      runtime.metricSample = { pid, sampledAt, cpuTime100ns: currentCpuTime, cpu: 0 };
      return { cpu: 0, warm: true };
    }

    const elapsed100ns = (sampledAt - previous.sampledAt) * 10_000;
    const used100ns = Math.max(0, currentCpuTime - previous.cpuTime100ns);
    const logicalProcessors = Math.max(1, os.cpus().length);
    const calculated = Math.min(100, (used100ns / elapsed100ns / logicalProcessors) * 100);
    const cpu = Number.isFinite(calculated) ? calculated : previous.cpu;
    runtime.metricSample = { pid, sampledAt, cpuTime100ns: currentCpuTime, cpu };
    return { cpu, warm: false };
  }

  async status(id: number): Promise<MetricStatus> {
    const runtime = this.runtimes.get(id);
    if (!runtime) return this.emptyStatus(false);
    const rootPid = runtime.process.pid ?? null;
    let uptime = this.runtimeUptime(runtime);
    if (!rootPid) return this.capture(id, this.emptyStatus(true, uptime, null));

    try {
      if (!runtime.trackedJavaPid) {
        await this.resolveJavaOnce(id, runtime).catch(() => false);
        if (!runtime.trackedJavaPid) {
          this.beginResolver(id, runtime);
          return this.capture(id, { ...this.emptyStatus(true, uptime, rootPid), jarPath: runtime.expectedJarPath });
        }
      }

      let row = await getProcess(runtime.trackedJavaPid);
      const creationMismatch = Boolean(
        row?.creationTimeMs && runtime.trackedJavaCreationTimeMs
        && Math.abs(row.creationTimeMs - runtime.trackedJavaCreationTimeMs) > 1500,
      );
      if (!row || !isJavaProcess(row) || creationMismatch) {
        runtime.trackedJavaPid = null;
        runtime.trackedJavaCreationTimeMs = null;
        runtime.metricSample = null;
        runtime.trackingSource = 'waiting-for-java';
        await this.resolveJavaOnce(id, runtime).catch(() => false);
        if (!runtime.trackedJavaPid) return this.capture(id, { ...this.emptyStatus(true, uptime, rootPid), jarPath: runtime.expectedJarPath });
        row = await getProcess(runtime.trackedJavaPid);
      }
      if (!row || !isJavaProcess(row)) return this.capture(id, { ...this.emptyStatus(true, uptime, rootPid), jarPath: runtime.expectedJarPath });

      runtime.trackedJavaCreationTimeMs = row.creationTimeMs ?? runtime.trackedJavaCreationTimeMs;
      uptime = this.runtimeUptime(runtime, row.creationTimeMs ?? runtime.trackedJavaCreationTimeMs);
      runtime.trackedJavaExecutable = row.executable ?? runtime.trackedJavaExecutable ?? row.name;
      runtime.trackedJavaCommandLine = row.commandLine ?? runtime.trackedJavaCommandLine;
      const measured = this.cpuPercentage(runtime, row.pid, row.cpuTime100ns, row.sampledAtMs);
      return this.capture(id, {
        running: true,
        cpu: Math.max(0, measured.cpu),
        memory: Math.max(0, Number(row.memoryBytes) || 0),
        uptime,
        pid: row.pid,
        rootPid,
        processCount: 1,
        javaPid: row.pid,
        javaPids: [row.pid],
        javaExecutable: runtime.trackedJavaExecutable,
        javaCommandLine: runtime.trackedJavaCommandLine,
        jarPath: runtime.expectedJarPath,
        trackingSource: runtime.trackingSource,
        trackingVerified: true,
        metricSource: measured.warm ? 'warming-up' : 'java-pid-native',
      });
    } catch {
      return this.capture(id, {
        ...this.emptyStatus(true, uptime, rootPid),
        jarPath: runtime.expectedJarPath,
        trackingSource: runtime.trackingSource === 'unavailable' ? 'unavailable' : runtime.trackingSource,
        metricSource: 'unavailable',
      });
    }
  }
}

export const processManager = new ProcessManager();
