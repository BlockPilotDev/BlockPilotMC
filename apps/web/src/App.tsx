/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案負責前端介面或元件邏輯，互動行為與狀態來源需以註解說明。
 * 維護原則：新增畫面文字時必須同步加入繁中、簡中與英文翻譯。
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, Archive, Box, Check, ChevronLeft, ChevronRight, CircleStop, Command, Copy,
  Cpu, Download, FileText, Gauge, HardDrive, Info, LoaderCircle, LogOut, Moon,
  Palette, Play, Plus, RefreshCw, RotateCcw, Save, Server, Settings, ShieldCheck, Bell, XCircle, Clock, Eye, EyeOff, Languages, ChevronDown,
  SlidersHorizontal, Sun, Terminal, Trash2, Puzzle, Search, Package, Wifi, Power, PowerOff, ArrowUpCircle, ArrowDownCircle, Users, UserRound, KeyRound, UserPlus, X, Upload, Link2,
  Github, MessageCircle, Image as ImageIcon, Network, Send,
} from 'lucide-react';
import { api, auth, downloadFile, rememberedCredentials, wsUrl, type AuthSessionInfo } from './api';
import { PROJECT_LINKS } from './project-links';
import {
  browserLocale, getAppLocale, installDomTranslator, localeOptionBadge, localeOptionLabel,
  localeOptions, setAppLocale, translateText, type AppLocale,
} from './i18n';
import type {
  AddonAnalysisResponse, AddonProvider, AddonSearchResponse, AddonSearchResult, AddonUpdate, AddonVersionsResponse, CrossplayInstallResponse, InstalledAddonResponse,
  AdminPanelSettings, ArchiveImportInfo, CurseForgeUrlResolveResponse, AuditResponse, ConsoleEncoding, DiscordCommandKey, DiscordIntegrationSettings, DiscordSecretRevealResponse, DiscordTpsResult, DiscordIntegrationResponse, BackupPolicy, BackupRecord, DashboardResponse, DirectoryStatus, FileItem, Instance, LaunchDetection, MetricPoint, ModpackProvider, ModpackProviderStatus, ModpackSearchResponse, ModpackSearchResult, ModpackVersion, PropertyCategory, PropertyDefinition, PublicPanelSettings, ServerPropertiesResponse, ServerSoftware, SoftwareCatalog, SystemDiagnostics, UserAccount,
} from './types';

type View = 'dashboard' | 'servers' | 'instance' | 'backups' | 'users' | 'audit' | 'settings' | 'discord' | 'about';
type Theme = 'dark' | 'light';
type CreateMode = 'install' | 'modpack' | 'existing';
type NoticeKind = 'success' | 'warning' | 'error' | 'info';
type ConsoleColor = 'colorful' | 'classic' | 'green' | 'amber' | 'blue' | 'white';
type NoticeItem = { id: number; message: string; kind: NoticeKind; createdAt: number };
type Notify = (message: string, kind?: NoticeKind) => void;

let panelHostTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function normalizePanelTimestamp(value: string | number | Date) {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  // SQLite CURRENT_TIMESTAMP is UTC but has no timezone suffix.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  return new Date(normalized);
}

function panelDateTime(value: string | number | Date, timeZone = panelHostTimeZone) {
  const date = normalizePanelTimestamp(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try { return date.toLocaleString(browserLocale(), { timeZone }); }
  catch { return date.toLocaleString(browserLocale()); }
}

function utcOffsetLabel(minutes: number) {
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

const CONSOLE_ENCODING_OPTIONS: Array<{ value: ConsoleEncoding; label: string }> = [
  { value: 'utf8', label: 'UTF-8' },
  { value: 'utf16', label: 'UTF-16' },
  { value: 'gbk', label: 'GBK' },
  { value: 'gb2312', label: 'GB2312' },
  { value: 'gb18030', label: 'GB18030' },
  { value: 'big5', label: 'BIG5' },
  { value: 'big5hkscs', label: 'BIG5-HKSCS' },
  { value: 'shift_jis', label: 'Shift_JIS' },
];

const DEFAULT_PUBLIC_SETTINGS: PublicPanelSettings = {
  loginTitle: 'Minecraft 伺服器管理中心',
  loginSubtitle: '開服、查看主控台、管理模組與備份，都可以在這裡完成。',
  backgroundUrl: null,
  backgroundOpacity: 18,
};

/**
 * 僅在頁面可見時執行輪詢，並避免上一個請求尚未完成時再次重複呼叫。
 * 這可降低背景分頁對本機 API、SQLite 與程序監控造成的不必要負擔；
 * 使用者切回分頁時會立即更新一次，不必等待下一個週期。
 */
function useVisiblePolling(task: () => void | Promise<void>, intervalMs: number, dependencyKey: string | number = 'default') {
  const taskRef = useRef(task);
  taskRef.current = task;

  useEffect(() => {
    let disposed = false;
    let running = false;

    const run = async () => {
      if (disposed || running || document.visibilityState !== 'visible') return;
      running = true;
      try { await taskRef.current(); }
      finally { running = false; }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void run();
    };

    void run();
    const timer = window.setInterval(() => void run(), intervalMs);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [intervalMs, dependencyKey]);
}

function bytes(value: number) {
  if (!value) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours} 小時 ${minutes} 分`;
}

function commandMemoryMb(command: string, flag: 'Xms' | 'Xmx', fallback: number) {
  const match = command.match(new RegExp(`-${flag}(\\d+(?:\\.\\d+)?)([KMG])`, 'i'));
  if (!match) return fallback;
  const value = Number(match[1]);
  const unit = match[2]?.toUpperCase();
  if (!Number.isFinite(value)) return fallback;
  if (unit === 'G') return Math.round(value * 1024);
  if (unit === 'K') return Math.max(1, Math.round(value / 1024));
  return Math.round(value);
}

function confidenceLabel(value: LaunchDetection['confidence']) {
  return value === 'high' ? '高可信度' : value === 'medium' ? '中等可信度' : '請人工確認';
}

function coreLabel(coreType?: string) {
  const labels: Record<string, string> = {
    paper: 'Paper', purpur: 'Purpur', vanilla: 'Vanilla', fabric: 'Fabric', folia: 'Folia', forge: 'Forge', neoforge: 'NeoForge', velocity: 'Velocity', modded: '模組服', custom: '自訂核心',
  };
  return labels[coreType ?? ''] ?? '自動偵測';
}

function executableName(value: string | null) {
  if (!value) return 'java';
  return value.split(/[\\/]/).filter(Boolean).at(-1) ?? value;
}


function trackingLabel(source: Instance['status']['trackingSource']) {
  const labels: Record<Instance['status']['trackingSource'], string> = {
    'spawned-java': '啟動時直接綁定',
    'child-java': '由啟動程序追蹤',
    'jar-command-match': '依 JAR 命令列匹配',
    'waiting-for-java': '等待 Java 啟動',
    unavailable: '無法取得程序資訊',
  };
  return labels[source];
}

function joinPath(base: string, name: string, platform: string) {
  const safe = name.trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').replace(/\s+/g, '-').slice(0, 60) || 'minecraft-server';
  const separator = platform === 'win32' ? '\\' : '/';
  return `${base.replace(/[\\/]$/, '')}${separator}${safe}`;
}

function metricLine(points: MetricPoint[], selector: (point: MetricPoint) => number, maxValue: number) {
  if (!points.length) return '';
  const denominator = Math.max(1, points.length - 1);
  const safeMax = Math.max(1, maxValue);
  const coordinates = points.map((point, index) => {
    const x = (index / denominator) * 100;
    const y = 100 - Math.min(100, Math.max(0, selector(point) / safeMax * 100));
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  return coordinates.length === 1 ? `0,${coordinates[0]!.split(',')[1]} 100,${coordinates[0]!.split(',')[1]}` : coordinates.join(' ');
}

function aggregateMetrics(instances: Instance[]): MetricPoint[] {
  const buckets = new Map<number, MetricPoint>();
  for (const instance of instances) {
    for (const point of instance.metrics ?? []) {
      const at = Math.round(point.at / 3000) * 3000;
      const current = buckets.get(at) ?? { at, cpu: 0, memory: 0 };
      current.cpu += point.cpu;
      current.memory += point.memory;
      buckets.set(at, current);
    }
  }
  return [...buckets.values()].sort((a, b) => a.at - b.at).slice(-80);
}

function Sparkline({ points, field, maxValue, className }: { points: MetricPoint[]; field: 'cpu' | 'memory'; maxValue: number; className: string }) {
  const line = metricLine(points, (point) => point[field], maxValue);
  return <svg className={`sparkline ${className}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" y1="25" x2="100" y2="25" /><line x1="0" y1="50" x2="100" y2="50" /><line x1="0" y1="75" x2="100" y2="75" />
    {line && <polyline points={line} />}
  </svg>;
}

function MiniResourceTrend({ item }: { item: Instance }) {
  const points = item.metrics ?? [];
  const memoryMax = Math.max((item.memoryMb ?? 0) * 1024 ** 2, ...points.map((point) => point.memory), 1);
  return <div className="mini-resource-trend">
    <div className="mini-trend-row"><span><i className="trend-dot cpu" />CPU</span><b>{item.status.cpu.toFixed(1)}%</b><Sparkline points={points} field="cpu" maxValue={100} className="cpu-spark" /></div>
    <div className="mini-trend-row"><span><i className="trend-dot memory" />RAM</span><b>{bytes(item.status.memory)}</b><Sparkline points={points} field="memory" maxValue={memoryMax} className="memory-spark" /></div>
  </div>;
}

function ResourceHistory({ points, memoryLimitBytes = 0, title = 'Java 資源趨勢', description = '顯示最近的 CPU 與記憶體使用狀況。', cpuLabel = 'Java CPU', memoryLabel = 'Java 記憶體 RSS', compact = false, historyRanges = [] }: { points: MetricPoint[]; memoryLimitBytes?: number; title?: string; description?: string; cpuLabel?: string; memoryLabel?: string; compact?: boolean; historyRanges?: number[] }) {
  const [historyRangeMinutes, setHistoryRangeMinutes] = useState(historyRanges[1] ?? historyRanges[0] ?? 0);
  const historyKey = historyRanges.join(',');
  useEffect(() => {
    if (!historyRanges.length) {
      if (historyRangeMinutes !== 0) setHistoryRangeMinutes(0);
      return;
    }
    if (!historyRanges.includes(historyRangeMinutes)) setHistoryRangeMinutes(historyRanges[1] ?? historyRanges[0]!);
  }, [historyKey, historyRangeMinutes]);

  const anchorAt = points.at(-1)?.at ?? Date.now();
  const visiblePoints = historyRangeMinutes > 0
    ? points.filter((point) => point.at >= anchorAt - historyRangeMinutes * 60_000)
    : points;
  const memoryMax = Math.max(memoryLimitBytes, ...visiblePoints.map((point) => point.memory), 1);
  const last = visiblePoints.at(-1);
  const first = visiblePoints[0];
  const range = first && last ? Math.max(0, last.at - first.at) : 0;
  return <section className={`resource-history ${compact ? 'compact-resource' : ''}`}>
    <div className="resource-history-head"><div><h2>{title}</h2><p>{description}</p></div>{historyRanges.length ? <div className="resource-history-range"><label>歷史區間<select value={historyRangeMinutes} onChange={(event) => setHistoryRangeMinutes(Number(event.target.value))}>{historyRanges.map((minutes) => <option value={minutes} key={minutes}>{minutes} 分鐘</option>)}</select></label><small>{visiblePoints.length ? `目前顯示 ${duration(range)}` : '等待第一筆取樣'}</small></div> : <span>{translateText(points.length ? `最近 ${duration(range)}` : '等待第一筆取樣')}</span>}</div>
    <div className="resource-chart-grid">
      <div className="resource-chart-panel"><div className="resource-chart-label"><span><i className="trend-dot cpu" />{cpuLabel}</span><strong>{last ? `${last.cpu.toFixed(1)}%` : '0.0%'}</strong></div><Sparkline points={visiblePoints} field="cpu" maxValue={100} className="cpu-spark" /><div className="resource-axis"><span>0%</span><span>100%</span></div></div>
      <div className="resource-chart-panel"><div className="resource-chart-label"><span><i className="trend-dot memory" />{memoryLabel}</span><strong>{last ? bytes(last.memory) : '0 B'}</strong></div><Sparkline points={visiblePoints} field="memory" maxValue={memoryMax} className="memory-spark" /><div className="resource-axis"><span>0 B</span><span>{bytes(memoryMax)}</span></div></div>
    </div>
  </section>;
}

function noticeLabel(kind: NoticeKind) {
  return kind === 'success' ? '完成' : kind === 'warning' ? '注意' : kind === 'error' ? '錯誤' : '資訊';
}

function NoticeGlyph({ kind }: { kind: NoticeKind }) {
  if (kind === 'success') return <Check />;
  if (kind === 'warning') return <AlertTriangle />;
  if (kind === 'error') return <XCircle />;
  return <Info />;
}

function InstallProgressRing({ value }: { value: number }) {
  const progress = Math.max(0, Math.min(100, Math.round(value)));
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - progress / 100);
  return <span className="install-progress-ring" role="progressbar" aria-label="安裝進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
    <svg viewBox="0 0 36 36">
      <circle className="install-progress-track" cx="18" cy="18" r={radius} />
      <circle
        className="install-progress-value"
        cx="18" cy="18" r={radius}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
      />
    </svg>
    <span>{progress}%</span>
  </span>;
}

function serverSideLabel(value: string) {
  const label = value === 'required' ? '伺服器端必裝'
    : value === 'optional' ? '伺服器端可選'
      : value === 'unsupported' ? '不支援伺服器端'
        : '伺服器相容性未知';
  return translateText(label);
}


function cleanConsoleLine(line: string) {
  return line.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/§[0-9A-FK-OR]/gi, '');
}

function consoleLineTone(line: string) {
  const value = line.toLowerCase();
  if (/\[err(?:or)?\]|\berror\b|exception|fatal|failed|失敗|錯誤/.test(value)) return 'error';
  if (/\[warn(?:ing)?\]|\bwarn(?:ing)?\b|注意|警告/.test(value)) return 'warning';
  if (/\[blockpilot\]|process exited|已綁定|正在強制|已送出 minecraft/.test(value)) return 'system';
  if (/\[command\]|^\s*>/.test(value)) return 'command';
  if (/\[info\]|done \(|server started|啟動完成|joined the game|left the game/.test(value)) return 'info';
  return 'normal';
}

function DirectoryStatusHint({ status, checking }: { status: DirectoryStatus | null; checking: boolean }) {
  if (checking) return <div className="directory-status is-info"><LoaderCircle className="spin" /><span>正在檢查資料夾…</span></div>;
  if (!status) return null;
  const icon = status.kind === 'success' ? <Check /> : status.kind === 'warning' ? <AlertTriangle /> : status.kind === 'error' ? <XCircle /> : <Info />;
  return <div className={`directory-status is-${status.kind}`}>{icon}<div><strong>{status.message}</strong><small>{status.directory}{status.insideDefaultRoot ? ' · 位於 BlockPilot Server 預設目錄' : ''}</small></div></div>;
}


function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const locale = getAppLocale();
  const [open, setOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const current = localeOptions.find((option) => option.value === locale) ?? localeOptions[0];
  const ariaLabel = locale === 'en' ? 'Change language' : locale === 'zh-CN' ? '切换语言' : '切換語言';

  useEffect(() => {
    if (!open) return undefined;

    /** 點擊選單外部或按下 Escape 時關閉選單，避免浮層持續遮住登入欄位。 */
    const closeWhenOutside = (event: MouseEvent) => {
      if (!switcherRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', closeWhenOutside);
    document.addEventListener('keydown', closeWithEscape);
    return () => {
      document.removeEventListener('mousedown', closeWhenOutside);
      document.removeEventListener('keydown', closeWithEscape);
    };
  }, [open]);

  return <div ref={switcherRef} className={`language-switcher ${compact ? 'compact' : ''}`} data-i18n-skip>
    <button type="button" className={`language-trigger ${compact ? 'icon-only' : ''}`} aria-label={ariaLabel} title={ariaLabel} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <Languages />{!compact && <><span>{localeOptionLabel(current, locale)}</span><ChevronDown className={open ? 'open' : ''} /></>}
    </button>
    {open && <div className="language-menu" role="menu">
      {localeOptions.map((option) => <button type="button" role="menuitemradio" aria-checked={option.value === locale} className={option.value === locale ? 'active' : ''} key={option.value} onClick={() => {
        // 再次點擊目前語言只關閉選單，避免不必要的整頁重新載入。
        if (option.value === locale) setOpen(false);
        else setAppLocale(option.value);
      }}>
        <span className="language-code">{localeOptionBadge(option, locale)}</span>
        <span>{localeOptionLabel(option, locale)}</span>
        {option.value === locale && <Check />}
      </button>)}
    </div>}
  </div>;
}

export function App() {
  const locale = useMemo<AppLocale>(() => getAppLocale(), []);
  const [loggedIn, setLoggedIn] = useState(Boolean(auth.token));
  const [session, setSession] = useState<AuthSessionInfo | null>(auth.session);
  const [loginMessage, setLoginMessage] = useState('');
  const [sessionWarning, setSessionWarning] = useState<number | null>(null);
  const [view, setView] = useState<View>('dashboard');
  const [selected, setSelected] = useState<number | null>(null);
  const [activeNotice, setActiveNotice] = useState<NoticeItem | null>(null);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => localStorage.getItem('blockpilot_theme') === 'light' ? 'light' : 'dark');
  const [panelSettings, setPanelSettings] = useState<PublicPanelSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [, setHostClockRevision] = useState(0);
  const sessionRef = useRef<AuthSessionInfo | null>(auth.session);
  const lastActivitySentRef = useRef(0);
  const notificationRegionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => installDomTranslator(locale), [locale]);

  /** 登入前先讀取公開品牌設定，讓自訂背景與登入文字不依賴已登入狀態。 */
  useEffect(() => {
    let disposed = false;
    void api<PublicPanelSettings>('/api/public/settings').then((settings) => {
      if (!disposed) setPanelSettings(settings);
    }).catch(() => undefined);
    return () => { disposed = true; };
  }, []);

  /** 以 CSS 變數套用背景，保留固定遮罩確保深色與淺色介面都能閱讀。 */
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--panel-background-image', panelSettings.backgroundUrl ? `url("${panelSettings.backgroundUrl}")` : 'none');
    root.style.setProperty('--panel-background-opacity', String(panelSettings.backgroundOpacity / 100));
    root.dataset.panelBackground = panelSettings.backgroundUrl ? 'custom' : 'none';
  }, [panelSettings.backgroundUrl, panelSettings.backgroundOpacity]);

  /* v1.0 BlockGrid：標記目前視覺系統，讓樣式能獨立演進且日後容易切換。 */
  useEffect(() => {
    document.documentElement.dataset.ui = 'block-grid';
    return () => { delete document.documentElement.dataset.ui; };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    /* BlockGrid 採用較深的主機監控底色，瀏覽器標題列顏色同步更新。 */
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#dfe5e1' : '#0b1012');
    localStorage.setItem('blockpilot_theme', theme);
  }, [theme]);

  useEffect(() => { sessionRef.current = session; }, [session]);

  useEffect(() => {
    const expired = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      auth.clear();
      sessionRef.current = null;
      setSession(null);
      setSessionWarning(null);
      setLoggedIn(false);
      setLoginMessage(detail?.message || '登入已逾時，請重新登入');
    };
    window.addEventListener('blockpilot:auth-expired', expired);
    return () => window.removeEventListener('blockpilot:auth-expired', expired);
  }, []);

  useEffect(() => {
    if (!loggedIn || !auth.token) return;
    void api<{ session: AuthSessionInfo }>('/api/me').then((result) => {
      auth.updateSession(result.session);
      sessionRef.current = result.session;
      setSession(result.session);
    }).catch(() => undefined);
  }, [loggedIn]);


  /** 所有面板時間以 BlockPilot 主機電腦的系統時區為準，而不是遠端瀏覽器時區。 */
  useEffect(() => {
    if (!loggedIn || !auth.token) return;
    let disposed = false;
    const sync = () => void api<{ nowMs: number; timezone: string; utcOffsetMinutes: number }>('/api/system/time').then((result) => {
      if (disposed) return;
      panelHostTimeZone = result.timezone || 'UTC';
      setHostClockRevision((value) => value + 1);
    }).catch(() => undefined);
    sync();
    const timer = window.setInterval(sync, 60_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [loggedIn]);

  useEffect(() => {
    if (!loggedIn || !session) return;
    let disposed = false;

    const setLocalActivity = (at: number) => {
      const current = sessionRef.current;
      if (!current) return;
      const next = {
        ...current,
        lastActiveAt: at,
        deadlineAt: Math.min(current.expiresAt, at + current.idleTimeoutMinutes * 60_000),
      };
      sessionRef.current = next;
      auth.updateSession(next);
      setSession(next);
      setSessionWarning(null);
    };

    const reportActivity = () => {
      const now = Date.now();
      setLocalActivity(now);
      if (now - lastActivitySentRef.current < 30_000) return;
      lastActivitySentRef.current = now;
      void api<{ session: AuthSessionInfo }>('/api/auth/activity', { method: 'POST' }).then((result) => {
        if (disposed) return;
        sessionRef.current = result.session;
        auth.updateSession(result.session);
        setSession(result.session);
      }).catch(() => undefined);
    };

    const checkDeadline = () => {
      const current = sessionRef.current;
      if (!current) return;
      const deadline = Math.min(current.expiresAt, current.lastActiveAt + current.idleTimeoutMinutes * 60_000);
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        window.dispatchEvent(new CustomEvent('blockpilot:auth-expired', { detail: { message: deadline === current.expiresAt ? '登入有效時間已到，請重新登入' : '因閒置過久已自動登出' } }));
        return;
      }
      setSessionWarning(remaining <= 60_000 ? Math.max(1, Math.ceil(remaining / 1000)) : null);
    };

    const activityEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    activityEvents.forEach((name) => window.addEventListener(name, reportActivity, { passive: true }));
    const visibility = () => { if (document.visibilityState === 'visible') reportActivity(); };
    document.addEventListener('visibilitychange', visibility);
    reportActivity();
    const timer = window.setInterval(checkDeadline, 1000);
    checkDeadline();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      activityEvents.forEach((name) => window.removeEventListener(name, reportActivity));
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [loggedIn, session?.id]);

  const pushNotice: Notify = (message, kind = 'success') => {
    const entry: NoticeItem = { id: Date.now() + Math.floor(Math.random() * 1000), message, kind, createdAt: Date.now() };
    setActiveNotice(entry);
    setNotices((current) => [entry, ...current].slice(0, 30));
  };

  useEffect(() => {
    if (!activeNotice) return;
    const timer = window.setTimeout(() => setActiveNotice((current) => current?.id === activeNotice.id ? null : current), 15000);
    return () => window.clearTimeout(timer);
  }, [activeNotice]);

  useEffect(() => {
    if (!notificationOpen) return undefined;

    /** 通知面板支援點擊外部與 Escape 關閉，避免遮住右上角操作區。 */
    const closeWhenOutside = (event: MouseEvent) => {
      if (!notificationRegionRef.current?.contains(event.target as Node)) setNotificationOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationOpen(false);
    };

    document.addEventListener('mousedown', closeWhenOutside);
    document.addEventListener('keydown', closeWithEscape);
    return () => {
      document.removeEventListener('mousedown', closeWhenOutside);
      document.removeEventListener('keydown', closeWithEscape);
    };
  }, [notificationOpen]);

  const endSession = async () => {
    try { await api<void>('/api/auth/logout', { method: 'POST' }); } catch { /* local logout still proceeds */ }
    auth.clear();
    sessionRef.current = null;
    setSession(null);
    setSessionWarning(null);
    setLoggedIn(false);
    setLoginMessage('');
  };

  if (!loggedIn) return <Login branding={panelSettings} notice={loginMessage} onLogin={(nextSession) => {
    sessionRef.current = nextSession;
    setSession(nextSession);
    setLoginMessage('');
    setLoggedIn(true);
  }} />;
  const openInstance = (id: number) => { setSelected(id); setView('instance'); };
  const openServers = () => { setSelected(null); setView('servers'); };
  const sessionDeadlineType = session && session.expiresAt <= session.lastActiveAt + session.idleTimeoutMinutes * 60_000 ? '登入期限' : '閒置逾時';

  return (
    <div className="shell">
      <aside className="sidebar">
        {/* BlockGrid 品牌區改用機櫃銘牌、模組編號與方塊切角，建立 BlockPilot 自有辨識度。 */}
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><span>BP</span></div>
          <div className="brand-copy"><strong>BlockPilot</strong><span>SERVER CONTROL</span><small>MINECRAFT SERVER PANEL</small></div>
        </div>
        <div className="nav-kicker"><span>SERVER MODULES</span><b>08</b></div>
        <nav>
          <button type="button" className={view === 'dashboard' ? 'active' : ''} aria-current={view === 'dashboard' ? 'page' : undefined} onClick={() => setView('dashboard')}><span className="nav-index">01</span><Gauge /><span className="nav-label">總覽</span></button>
          <button type="button" className={view === 'servers' ? 'active' : ''} aria-current={view === 'servers' ? 'page' : undefined} onClick={openServers}><span className="nav-index">02</span><Server /><span className="nav-label">我的伺服器</span></button>
          <button type="button" className={view === 'backups' ? 'active' : ''} aria-current={view === 'backups' ? 'page' : undefined} onClick={() => setView('backups')}><span className="nav-index">03</span><Archive /><span className="nav-label">備份中心</span></button>
          <button type="button" className={view === 'users' ? 'active' : ''} aria-current={view === 'users' ? 'page' : undefined} onClick={() => setView('users')}><span className="nav-index">04</span><Users /><span className="nav-label">帳號管理</span></button>
          <button type="button" className={view === 'audit' ? 'active' : ''} aria-current={view === 'audit' ? 'page' : undefined} onClick={() => setView('audit')}><span className="nav-index">05</span><ShieldCheck /><span className="nav-label">稽核紀錄</span></button>
          <button type="button" className={view === 'settings' ? 'active' : ''} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => setView('settings')}><span className="nav-index">06</span><Settings /><span className="nav-label">設定</span></button>
          <button type="button" className={view === 'discord' ? 'active' : ''} aria-current={view === 'discord' ? 'page' : undefined} onClick={() => setView('discord')}><span className="nav-index">07</span><MessageCircle /><span className="nav-label">Discord 整合</span></button>
          <button type="button" className={view === 'about' ? 'active' : ''} aria-current={view === 'about' ? 'page' : undefined} onClick={() => setView('about')}><span className="nav-index">08</span><Info /><span className="nav-label">關於</span></button>
        </nav>
        {/* 側欄狀態銘牌只呈現本機面板狀態，不額外呼叫 API，避免增加輪詢負擔。 */}
        <div className="sidebar-system" aria-label="BlockPilot status">
          <div className="sidebar-system-line"><i className="square-led" />PANEL ONLINE</div>
          <div className="sidebar-system-meta"><span>PANEL VERSION</span><b>v1.0.5</b></div>
        </div>
        <div className="sidebar-bottom"><LanguageSwitcher /><button type="button" onClick={() => void endSession()}><LogOut />登出</button></div>
      </aside>
      <main>
        {/* 工作區頂端狀態條建立 NOC／主機控制中心辨識度，並保留原有頁面內容結構。 */}
        <div className="workspace-topline">
          <span>BLOCKPILOT / SERVER CONTROL</span>
          <div className="workspace-actions">
            <div ref={notificationRegionRef} className="notification-region">
              <button type="button" className={`notification-trigger ${notificationOpen ? 'active' : ''}`} onClick={() => setNotificationOpen((current) => !current)} aria-label="通知中心" aria-haspopup="dialog" aria-expanded={notificationOpen} aria-controls="blockpilot-notification-center"><Bell />{notices.length > 0 && <span>{Math.min(99, notices.length)}</span>}</button>
              {notificationOpen && <section id="blockpilot-notification-center" className="notification-center" role="dialog" aria-label="通知中心">
                <div className="notification-center-head"><div><strong>通知中心</strong><span>{translateText(`最近 ${notices.length} 則操作訊息`)}</span></div><button type="button" className="ghost compact" disabled={!notices.length} onClick={() => { setNotices([]); setActiveNotice(null); }}>清除全部</button></div>
                <div className="notification-list">{notices.map((entry) => <article className={`notification-item ${entry.kind}`} key={entry.id}><div className="notification-icon"><NoticeGlyph kind={entry.kind} /></div><div><div><strong>{noticeLabel(entry.kind)}</strong><time>{new Date(entry.createdAt).toLocaleTimeString(browserLocale(), { hour: '2-digit', minute: '2-digit' })}</time></div><p>{entry.message}</p></div></article>)}{!notices.length && <div className="notification-empty"><Bell /><span>目前沒有通知</span></div>}</div>
              </section>}
            </div>
            <span className="node-status"><i />NODE ONLINE</span>
          </div>
        </div>
        {sessionWarning != null && <div className="session-warning" role="alert"><Clock /><span>{sessionDeadlineType}，將於 <strong>{sessionWarning}</strong> 秒後自動登出</span></div>}
        {activeNotice && <div className={`toast ${activeNotice.kind}`} key={activeNotice.id} role="status" aria-live="polite" onClick={() => setActiveNotice(null)}><span className="toast-icon"><NoticeGlyph kind={activeNotice.kind} /></span><span>{activeNotice.message}</span><div className="toast-progress" /></div>}
        {view === 'dashboard' && <Dashboard onOpen={openInstance} notify={pushNotice} />}
        {view === 'servers' && <ServersPage onOpen={openInstance} notify={pushNotice} />}
        {view === 'instance' && selected && <InstancePage id={selected} notify={pushNotice} />}
        {view === 'backups' && <Backups notify={pushNotice} />}
        {view === 'users' && <UserManagement notify={pushNotice} />}
        {view === 'audit' && <Audit />}
        {view === 'settings' && <SettingsPage theme={theme} setTheme={setTheme} onPublicSettingsChange={setPanelSettings} notify={pushNotice} />}
        {view === 'discord' && <DiscordTvPage notify={pushNotice} />}
        {view === 'about' && <AboutPage />}
      </main>
    </div>
  );
}

function Login({ branding, onLogin, notice }: { branding: PublicPanelSettings; onLogin: (session: AuthSessionInfo) => void; notice?: string }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [savedCredentials, setSavedCredentials] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let disposed = false;
    void rememberedCredentials.load().then((saved) => {
      if (disposed || !saved) return;
      setUsername(saved.username);
      setPassword(saved.password);
      setRemember(true);
      setSavedCredentials(true);
    });
    return () => { disposed = true; };
  }, []);

  const clearSaved = () => {
    rememberedCredentials.clear();
    setSavedCredentials(false);
    setRemember(false);
    setPassword('');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = await api<{ token: string; session: AuthSessionInfo }>('/api/auth/login', {
        method: 'POST', body: JSON.stringify({ username, password }),
      });
      let persistentSession = remember;
      if (remember) {
        try {
          await rememberedCredentials.save(username.trim(), password);
          setSavedCredentials(true);
        } catch {
          rememberedCredentials.clear();
          setSavedCredentials(false);
          persistentSession = false;
        }
      } else {
        rememberedCredentials.clear();
        setSavedCredentials(false);
      }
      auth.setSession(result.token, result.session, persistentSession);
      onLogin(result.session);
    } catch (reason: any) { setError(reason.message); }
    finally { setSubmitting(false); }
  };

  return <div className="login-page">
    {/* 登入頁採左右分區：左側呈現伺服器工作台識別，右側只保留必要登入操作。 */}
    <section className="login-identity">
      <div className="login-identity-brand"><div className="login-logo">BP</div><div><strong>BlockPilot</strong><span>SERVER CONTROL</span></div></div>
      <div className="login-identity-copy"><span className="eyebrow">MINECRAFT SERVER PANEL</span><h1 data-i18n-skip>{branding.loginTitle}</h1><p data-i18n-skip>{branding.loginSubtitle}</p></div>
      <div className="login-rack" aria-hidden="true">
        <div><span>NODE 01</span><b>ONLINE</b><i /></div>
        <div><span>LOCAL API</span><b>READY</b><i /></div>
        <div><span>DATA STORE</span><b>SQLITE</b><i /></div>
      </div>
      <div className="login-capabilities"><span>本機優先</span><span>即時監控</span><span>跨平台</span></div>
    </section>
    <form className="login-card" onSubmit={submit}>
      <div className="login-language"><LanguageSwitcher compact /></div>
      <div className="login-form-head"><span className="eyebrow">SECURE ACCESS</span><h2>登入 BlockPilot</h2><p>輸入管理帳號以進入伺服器操作區。</p></div>
      {notice && <div className="login-notice"><Clock />{notice}</div>}
      <label>帳號<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" /></label>
      <label>密碼<div className="password-field"><input type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoFocus /><button type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? '隱藏密碼' : '顯示密碼'}>{showPassword ? <EyeOff /> : <Eye />}</button></div></label>
      <div className="login-options"><label className="checkbox"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />記住帳號與密碼，並在關閉瀏覽器後保持登入</label>{savedCredentials && <button type="button" className="clear-credentials" onClick={clearSaved}>清除已記住資料</button>}</div>
      <small className="credential-note">帳密會以此瀏覽器產生的裝置金鑰加密保存；共用電腦請勿勾選。</small>
      {error && <div className="error">{error}</div>}<button className="primary login-submit" type="submit" disabled={submitting}>{submitting ? <><LoaderCircle className="spin" />登入中…</> : '登入控制台'}</button>
    </form>
  </div>;
}

let dashboardSnapshot: DashboardResponse | null = null;

function Dashboard({ onOpen, notify }: { onOpen: (id: number) => void; notify: Notify }) {
  const [data, setData] = useState<DashboardResponse | null>(dashboardSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [deleting, setDeleting] = useState<Instance | null>(null);
  const [acting, setActing] = useState<number | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [panelClockOffset, setPanelClockOffset] = useState(0);

  const load = async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const next = await api<DashboardResponse>('/api/dashboard');
      dashboardSnapshot = next;
      setData(next);
      const receivedAt = Date.now();
      setPanelClockOffset(new Date(next.panel.currentTime).getTime() - receivedAt);
      setClock(receivedAt);
    } catch (reason: any) {
      if (manual || !dashboardSnapshot) notify(reason.message, 'error');
    } finally { if (manual) setRefreshing(false); }
  };

  // Dashboard 使用可見分頁輪詢：隱藏分頁暫停，回到頁面立即同步。
  useVisiblePolling(() => load(), 3000, 'dashboard');

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const cardAction = async (event: React.MouseEvent, item: Instance, action: 'start' | 'stop') => {
    event.stopPropagation();
    setActing(item.id);
    try {
      await api(`/api/instances/${item.id}/${action}`, { method: 'POST' });
      notify(action === 'start' ? `正在啟動 ${item.name}` : `正在停止 ${item.name}`);
      await load();
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setActing(null); }
  };

  if (!data) return <div className="dashboard-loading"><LoaderCircle className="spin" /><span>正在讀取主機與伺服器狀態…</span></div>;
  const { instances, host } = data;
  const runningInstances = instances.filter((item) => item.status.running);
  const running = runningInstances.length;
  // 總覽只統計目前運行中的 Minecraft Java 程序。
  // RSS 圖表上限使用所有運行中伺服器設定的 JVM 最大記憶體總和，
  // 因此每多啟動一台伺服器，記憶體刻度會跟著增加；若實際 RSS
  // 超過設定值，ResourceHistory 仍會以實際最高值自動擴張。
  const overallMetrics = aggregateMetrics(runningInstances);
  const runningJvmLimitBytes = runningInstances.reduce(
    (total, item) => total + Math.max(0, item.memoryMb ?? 0) * 1024 ** 2,
    0,
  );
  const hostMemoryPercent = host.totalMemory > 0 ? host.memory / host.totalMemory * 100 : 0;
  const serverTime = new Date(clock + panelClockOffset);

  /** 複製手機可用的 LAN 網址；舊瀏覽器則以暫存文字框降級處理。 */
  const copyLanUrl = async (value: string) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else {
        const input = document.createElement('textarea');
        input.value = value;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
      }
      notify('LAN 網址已複製');
    } catch {
      notify('無法複製 LAN 網址', 'error');
    }
  };

  const overviewItems: Array<{ label: string; value: string; note?: string; copyValue?: string }> = [
    { label: 'Node.js 版本', value: data.panel.nodeVersion },
    { label: '面板版本', value: data.panel.panelVersion },
    { label: '登入使用者', value: data.panel.loginUser },
    { label: '當前時間', value: panelDateTime(serverTime, data.panel.timezone), note: `${data.panel.timezone} · ${utcOffsetLabel(data.panel.utcOffsetMinutes)} · 主機電腦系統時間` },
    { label: '作業系統版本', value: data.panel.osVersion },
    { label: '面板監聽', value: data.panel.bindAddress, note: data.panel.lanAccessUrl ? '已允許區域網路連線' : '目前僅限本機連線' },
    { label: '區域網路網址', value: data.panel.lanAccessUrl ?? '僅限本機', note: data.panel.lanAccessUrl ? '手機可使用此網址連線' : '將 HOST 設為 0.0.0.0 後重新啟動', copyValue: data.panel.lanAccessUrl ?? undefined },
    { label: '控制台記憶體', value: bytes(data.panel.panelMemoryBytes), note: 'Node.js RSS' },
    { label: 'SQLite 記憶體', value: `${data.panel.sqliteMemoryEstimated ? translateText('約') + ' ' : ''}${bytes(data.panel.sqliteMemoryBytes)}`, note: data.panel.sqliteMemoryEstimated ? '估算值' : 'SQLite heap' },
  ];

  return <>
    <header><div><span className="eyebrow">SERVER STATUS</span><h1>伺服器總覽</h1><p>查看主機負載、伺服器狀態與備份使用量。</p></div><button className="primary inline" onClick={() => setShowCreate(true)}><Plus />新增伺服器</button></header>
    <section className="stats host-stats">
      <Stat icon={<Server />} label="伺服器實體" value={String(instances.length)} note={`${running} 台運行中`} />
      <Stat icon={<Cpu />} label="主機 CPU" value={`${host.cpu.toFixed(1)}%`} note={`${host.cpuCount} 執行緒 · ${host.cpuModel}`} />
      <Stat icon={<HardDrive />} label="主機 RAM" value={`${hostMemoryPercent.toFixed(1)}%`} note={`${bytes(host.memory)}／${bytes(host.totalMemory)}`} />
      <Stat icon={<Archive />} label="備份數量" value={String(data.backupCount)} note={bytes(data.backupBytes)} />
    </section>
    <div className="dashboard-resource-grid">
      <ResourceHistory compact points={host.history} memoryLimitBytes={host.totalMemory} title="主機資源狀態" description={`${host.hostname} · 系統已運行 ${duration(host.uptime)}`} cpuLabel="主機 CPU" memoryLabel="主機 RAM 使用量" />
      <ResourceHistory
        compact
        points={overallMetrics}
        memoryLimitBytes={runningJvmLimitBytes}
        title="Minecraft 資源趨勢"
        description={`所有運行中 Minecraft Java 程序的 CPU 與 RSS 記憶體合計。${running ? `目前 ${running} 台運行中${runningJvmLimitBytes > 0 ? ` · JVM 上限合計 ${bytes(runningJvmLimitBytes)}` : ''}` : '目前沒有運行中的伺服器。'}`}
      />
    </div>
    <section className="system-overview-card dashboard-system-overview">
      <div className="system-overview-head"><div><span className="eyebrow">PANEL DETAILS</span><h2>系統資訊</h2></div><span className="system-live"><i />LIVE</span></div>
      <dl className="system-overview-grid">
        {overviewItems.map((item) => <div className="system-overview-item" key={item.label}>
          <dt>{item.label}</dt>
          <div className="system-overview-value-row">
            <dd>{item.value}</dd>
            {item.copyValue && <button className="overview-copy" type="button" title="複製 LAN 網址" aria-label="複製 LAN 網址" onClick={() => void copyLanUrl(item.copyValue!)}><Copy /></button>}
          </div>
          {item.note && <small>{item.note}</small>}
        </div>)}
      </dl>
    </section>
    <section id="my-servers" className="section-head"><div><h2>我的伺服器</h2><p>新增伺服器、查看狀態，點選卡片即可進入管理。</p></div><button className="ghost" disabled={refreshing} onClick={() => void load(true)}><RefreshCw className={refreshing ? 'spin' : ''} />{refreshing ? '更新中…' : '重新整理'}</button></section>
    <div className="instance-grid">
      {instances.map((item) => <article className="instance-card" key={item.id} onClick={() => onOpen(item.id)}>
        <div className="instance-top">
          <div className="server-icon"><Box /></div>
          <div className="card-tools">
            <span className={`status ${item.status.running ? 'online' : ''}`}>{item.status.running ? '運行中' : '已停止'}</span>
            <div className="card-power-actions" aria-label={`${item.name} 電源控制`}>
              <button className="card-power start" title="開啟伺服器" aria-label={`開啟 ${item.name}`} disabled={item.status.running || acting === item.id} onClick={(event) => void cardAction(event, item, 'start')}><Play /></button>
              <button className="card-power stop" title="關閉伺服器" aria-label={`關閉 ${item.name}`} disabled={!item.status.running || acting === item.id} onClick={(event) => void cardAction(event, item, 'stop')}><PowerOff /></button>
            </div>
            <button className="card-delete" title="刪除伺服器" aria-label={`刪除 ${item.name}`} onClick={(event) => { event.stopPropagation(); setDeleting(item); }}><Trash2 /></button>
          </div>
        </div>
        <h3>{item.name}</h3>
        <div className="server-tags">
          <span>{coreLabel(item.coreType)}</span>
          {item.minecraftVersion && <span>{item.coreType === 'velocity' ? `Velocity ${item.minecraftVersion}` : `MC ${item.minecraftVersion}`}</span>}
          {item.serverPort && <span>:{item.serverPort}</span>}
          {item.status.javaPid && <span>PID {item.status.javaPid}</span>}
        </div>
        <MiniResourceTrend item={item} />
        <div className="card-footer"><span>{item.status.running ? duration(item.status.uptime) : '尚未啟動'}</span><ChevronRight /></div>
      </article>)}
      {!instances.length && <div className="empty"><Server /><h3>還沒有伺服器</h3><p>按下「新增伺服器」安裝核心、模組包，或匯入現有資料夾。</p><button className="primary inline" onClick={() => setShowCreate(true)}><Plus />新增伺服器</button></div>}
    </div>
    {showCreate && <CreateModal close={() => setShowCreate(false)} done={() => { setShowCreate(false); void load(); notify('Minecraft 伺服器已建立'); }} notify={notify} />}
    {deleting && <DeleteInstanceModal target={deleting} close={() => setDeleting(null)} done={() => { setDeleting(null); void load(); notify('伺服器實體已刪除'); }} />}
  </>;
}

function ServersPage({ onOpen, notify }: { onOpen: (id: number) => void; notify: Notify }) {
  const [data, setData] = useState<DashboardResponse | null>(dashboardSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [deleting, setDeleting] = useState<Instance | null>(null);
  const [acting, setActing] = useState<number | null>(null);

  const load = async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const next = await api<DashboardResponse>('/api/dashboard');
      dashboardSnapshot = next;
      setData(next);
    } catch (reason: any) {
      if (manual || !dashboardSnapshot) notify(reason.message, 'error');
    } finally {
      if (manual) setRefreshing(false);
    }
  };

  // 伺服器清單需要較即時的狀態，但背景分頁不持續請求本機 API。
  useVisiblePolling(() => load(), 1000, 'servers');

  const cardAction = async (event: React.MouseEvent, item: Instance, action: 'start' | 'stop') => {
    event.stopPropagation();
    setActing(item.id);
    try {
      await api(`/api/instances/${item.id}/${action}`, { method: 'POST' });
      notify(action === 'start' ? `正在啟動 ${item.name}` : `正在停止 ${item.name}`);
      await load();
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setActing(null); }
  };

  if (!data) return <div className="dashboard-loading"><LoaderCircle className="spin" /><span>正在讀取伺服器清單…</span></div>;

  const instances = data.instances;
  const running = instances.filter((item) => item.status.running).length;
  const stopped = instances.length - running;

  return <>
    <header>
      <div><span className="eyebrow">SERVER LIST</span><h1>我的伺服器</h1><p>每台伺服器的狀態與常用操作都在這裡。</p></div>
      <div className="header-actions">
        <button className="ghost" disabled={refreshing} onClick={() => void load(true)}><RefreshCw className={refreshing ? 'spin' : ''} />{refreshing ? '更新中…' : '重新整理'}</button>
        <button className="primary inline" onClick={() => setShowCreate(true)}><Plus />新增伺服器</button>
      </div>
    </header>
    <section className="stats compact server-library-stats">
      <Stat icon={<Server />} label="全部伺服器" value={String(instances.length)} note="已加入面板" />
      <Stat icon={<Activity />} label="運行中" value={String(running)} note="正在執行" />
      <Stat icon={<CircleStop />} label="已停止" value={String(stopped)} note="等待啟動" />
    </section>
    <div className="instance-grid server-library-grid">
      {instances.map((item) => <article className="instance-card" key={item.id} onClick={() => onOpen(item.id)}>
        <div className="instance-top">
          <div className="server-icon"><Box /></div>
          <div className="card-tools">
            <span className={`status ${item.status.running ? 'online' : ''}`}>{item.status.running ? '運行中' : '已停止'}</span>
            <div className="card-power-actions" aria-label={`${item.name} 電源控制`}>
              <button className="card-power start" title="開啟伺服器" aria-label={`開啟 ${item.name}`} disabled={item.status.running || acting === item.id} onClick={(event) => void cardAction(event, item, 'start')}><Play /></button>
              <button className="card-power stop" title="關閉伺服器" aria-label={`關閉 ${item.name}`} disabled={!item.status.running || acting === item.id} onClick={(event) => void cardAction(event, item, 'stop')}><PowerOff /></button>
            </div>
            <button className="card-delete" title="刪除伺服器" aria-label={`刪除 ${item.name}`} onClick={(event) => { event.stopPropagation(); setDeleting(item); }}><Trash2 /></button>
          </div>
        </div>
        <h3>{item.name}</h3>
        <div className="server-tags">
          <span>{coreLabel(item.coreType)}</span>
          {item.minecraftVersion && <span>{item.coreType === 'velocity' ? `Velocity ${item.minecraftVersion}` : `MC ${item.minecraftVersion}`}</span>}
          {item.serverPort && <span>:{item.serverPort}</span>}
          {item.status.javaPid && <span>PID {item.status.javaPid}</span>}
        </div>
        <MiniResourceTrend item={item} />
        <div className="card-footer"><span>{item.status.running ? duration(item.status.uptime) : '尚未啟動'}</span><ChevronRight /></div>
      </article>)}
      {!instances.length && <div className="empty"><Server /><h3>還沒有伺服器</h3><p>按下「新增伺服器」安裝核心、模組包，或匯入現有資料夾。</p><button className="primary inline" onClick={() => setShowCreate(true)}><Plus />新增伺服器</button></div>}
    </div>
    {showCreate && <CreateModal close={() => setShowCreate(false)} done={() => { setShowCreate(false); void load(); notify('Minecraft 伺服器已建立'); }} notify={notify} />}
    {deleting && <DeleteInstanceModal target={deleting} close={() => setDeleting(null)} done={() => { setDeleting(null); void load(); notify('伺服器實體已刪除'); }} />}
  </>;
}

function Stat({ icon, label, value, note }: { icon: React.ReactNode; label: string; value: string; note: string }) {
  return <div className="stat-card"><div className="stat-icon">{icon}</div><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></div>;
}

function CreateModal({ close, done, notify }: { close: () => void; done: () => void; notify: Notify }) {
  const [mode, setMode] = useState<CreateMode>('install');
  const [software, setSoftware] = useState<ServerSoftware>('paper');
  const [diagnostics, setDiagnostics] = useState<SystemDiagnostics | null>(null);
  const [catalog, setCatalog] = useState<SoftwareCatalog | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [installProgress, setInstallProgress] = useState(0);
  const [error, setError] = useState('');
  const [directoryEdited, setDirectoryEdited] = useState(false);
  const [installNameEdited, setInstallNameEdited] = useState(false);
  const [install, setInstall] = useState({
    name: '', directory: '', version: '', minMemoryMb: 1024, maxMemoryMb: 4096,
    serverPort: 25565, maxPlayers: 20, motd: 'A BlockPilot Minecraft Server',
    onlineMode: true, gameMode: 'survival', difficulty: 'normal', pvp: true,
    viewDistance: 10, autoStart: false, acceptEula: false,
  });
  const [existing, setExisting] = useState({
    name: '', directory: '', command: '', autoStart: false, coreType: 'auto', minMemoryMb: 1024, maxMemoryMb: 4096,
  });
  const [modpackQuery, setModpackQuery] = useState('');
  const [modpackProvider, setModpackProvider] = useState<ModpackProvider>('modrinth');
  const [modpackProviders, setModpackProviders] = useState<ModpackProviderStatus[]>([]);
  const [modpackSort, setModpackSort] = useState<'relevance' | 'downloads' | 'follows' | 'newest' | 'updated'>('downloads');
  const [modpackSearch, setModpackSearch] = useState<ModpackSearchResponse | null>(null);
  const [modpackSearching, setModpackSearching] = useState(false);
  const [modpackPage, setModpackPage] = useState(1);
  const [selectedModpack, setSelectedModpack] = useState<ModpackSearchResult | null>(null);
  const [modpackVersions, setModpackVersions] = useState<ModpackVersion[]>([]);
  const [modpackVersionId, setModpackVersionId] = useState('');
  const [modpackVersionLoading, setModpackVersionLoading] = useState(false);
  const [includeOptionalFiles, setIncludeOptionalFiles] = useState(false);
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [archiveUrl, setArchiveUrl] = useState('');
  const [archiveBrowserUrl, setArchiveBrowserUrl] = useState('');
  const [archiveInfo, setArchiveInfo] = useState<ArchiveImportInfo | null>(null);
  const [archiveCurseForgeResolved, setArchiveCurseForgeResolved] = useState(false);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveDragActive, setArchiveDragActive] = useState(false);
  const [archiveFallbackCore, setArchiveFallbackCore] = useState<'auto' | 'vanilla' | 'fabric' | 'forge' | 'neoforge'>('auto');
  const [archiveMinecraftVersion, setArchiveMinecraftVersion] = useState('');
  const [archiveLoaderVersion, setArchiveLoaderVersion] = useState('');
  const [launchDetection, setLaunchDetection] = useState<LaunchDetection | null>(null);
  const [detectingLaunch, setDetectingLaunch] = useState(false);
  const [directoryStatus, setDirectoryStatus] = useState<DirectoryStatus | null>(null);
  const [directoryChecking, setDirectoryChecking] = useState(false);

  useEffect(() => {
    if (!submitting || mode === 'existing') {
      if (!submitting) setInstallProgress(0);
      return;
    }

    const startedAt = performance.now();
    setInstallProgress((current) => Math.max(1, current));
    const timer = window.setInterval(() => {
      const elapsedSeconds = (performance.now() - startedAt) / 1000;
      let estimated = 1;
      if (elapsedSeconds <= 8) estimated = 1 + elapsedSeconds * 2.6;
      else if (elapsedSeconds <= 30) estimated = 22 + (elapsedSeconds - 8) * 1.45;
      else if (elapsedSeconds <= 120) estimated = 54 + (elapsedSeconds - 30) * 0.34;
      else if (elapsedSeconds <= 360) estimated = 85 + (elapsedSeconds - 120) * 0.04;
      else estimated = 95;
      setInstallProgress((current) => Math.max(current, Math.min(96, Math.floor(estimated))));
    }, 250);

    return () => window.clearInterval(timer);
  }, [submitting, mode]);

  useEffect(() => {
    let disposed = false;
    let initialized = false;

    const javaSignature = (system: SystemDiagnostics) =>
      system.java.map((item) => `${item.command}|${item.version}|${item.major}|${item.source}`).join('||');

    const refreshDiagnostics = (showError = false) => {
      api<SystemDiagnostics>('/api/system/diagnostics').then((system) => {
        if (disposed) return;
        setDiagnostics((current) => {
          if (!current) return system;
          return javaSignature(current) === javaSignature(system)
            ? current
            : { ...current, java: system.java };
        });

        if (!initialized) {
          initialized = true;
          setInstall((current) => ({
            ...current,
            directory: current.directory || joinPath(system.defaultBaseDirectory, current.name || 'minecraft-server', system.platform),
          }));
          setExisting((current) => ({ ...current, directory: current.directory || system.defaultBaseDirectory }));
        }
      }).catch((reason) => {
        if (!disposed && showError) setError(reason.message);
      });
    };

    refreshDiagnostics(true);
    const timer = window.setInterval(() => refreshDiagnostics(false), 4000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, []);


  useEffect(() => {
    api<{ providers: ModpackProviderStatus[] }>('/api/modpacks/providers')
      .then((result) => setModpackProviders(result.providers))
      .catch(() => setModpackProviders([
        { provider: 'modrinth', configured: true, message: 'Modrinth 可用' },
        { provider: 'curseforge', configured: false, message: '尚未在面板設定 CurseForge API Key' },
        { provider: 'archive', configured: true, message: '可上傳壓縮檔，或貼上 Server Pack 的下載網址。' },
      ]));
  }, []);

  useEffect(() => {
    const directory = mode === 'existing' ? existing.directory : install.directory;
    if (!directory.trim()) { setDirectoryStatus(null); setDirectoryChecking(false); return; }
    const controller = new AbortController();
    setDirectoryStatus(null);
    setDirectoryChecking(true);
    const timer = window.setTimeout(() => {
      api<DirectoryStatus>('/api/system/directory-status', {
        method: 'POST', signal: controller.signal,
        body: JSON.stringify({ directory, mode: mode === 'existing' ? 'existing' : 'install' }),
      }).then(setDirectoryStatus).catch((reason: any) => {
        if (reason?.name !== 'AbortError') setDirectoryStatus(null);
      }).finally(() => { if (!controller.signal.aborted) setDirectoryChecking(false); });
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [mode, install.directory, existing.directory]);

  useEffect(() => {
    if (mode !== 'install') { setLoadingCatalog(false); return; }
    setLoadingCatalog(true);
    setError('');
    api<SoftwareCatalog>(`/api/minecraft/software/${software}/versions`).then((versions) => {
      setCatalog(versions);
      const javaMajor = diagnostics?.java[0]?.major ?? 0;
      const preferred = versions.versions.find((item) => item.recommendedJava <= javaMajor)?.version
        ?? versions.versions[0]?.version ?? '';
      setInstall((current) => ({ ...current, version: preferred }));
    }).catch((reason) => {
      setCatalog(null);
      setError(reason.message);
    }).finally(() => setLoadingCatalog(false));
  }, [software, diagnostics, mode]);

  const selectedVersion = catalog?.versions.find((item) => item.version === install.version);
  const bestJava = selectedVersion
    ? [...(diagnostics?.java ?? [])].filter((item) => item.major >= selectedVersion.recommendedJava).sort((a, b) => a.major - b.major)[0]
    : diagnostics?.java[0];
  const javaReady = Boolean(bestJava && selectedVersion);

  const changeInstallName = (name: string, markEdited = true) => {
    if (markEdited) setInstallNameEdited(true);
    setInstall((current) => ({
      ...current,
      name,
      directory: !directoryEdited && diagnostics ? joinPath(diagnostics.defaultBaseDirectory, name || 'minecraft-server', diagnostics.platform) : current.directory,
    }));
  };

  const resetInstallDirectory = () => {
    if (!diagnostics) return;
    setDirectoryEdited(false);
    setInstall((current) => ({ ...current, directory: joinPath(diagnostics.defaultBaseDirectory, current.name || 'minecraft-server', diagnostics.platform) }));
  };

  const resetExistingDirectory = () => {
    if (!diagnostics) return;
    setExisting((current) => ({ ...current, directory: diagnostics.defaultBaseDirectory }));
    setLaunchDetection(null);
  };

  const selectSoftware = (value: ServerSoftware) => {
    setSoftware(value);
    setCatalog(null);
    setInstall((current) => ({
      ...current,
      version: '',
      serverPort: value === 'velocity' && current.serverPort === 25565 ? 25577
        : value !== 'velocity' && current.serverPort === 25577 ? 25565 : current.serverPort,
      acceptEula: value === 'velocity' ? false : current.acceptEula,
    }));
  };

  const detectExistingLaunch = async () => {
    if (!existing.directory.trim()) {
      setError('請先輸入伺服器資料夾');
      return null;
    }
    setDetectingLaunch(true);
    setError('');
    try {
      const result = await api<LaunchDetection>('/api/minecraft/detect-launch', {
        method: 'POST', body: JSON.stringify({
          directory: existing.directory, coreType: existing.coreType,
          minMemoryMb: existing.minMemoryMb, maxMemoryMb: existing.maxMemoryMb,
        }),
      });
      setLaunchDetection(result);
      setExisting((current) => ({
        ...current, command: result.command, coreType: result.coreType,
        minMemoryMb: result.minMemoryMb, maxMemoryMb: result.maxMemoryMb,
      }));
      return result;
    } catch (reason: any) {
      setError(reason.message);
      return null;
    } finally { setDetectingLaunch(false); }
  };

  const browseModpacks = async (page = 1) => {
    setModpackSearching(true);
    setError('');
    try {
      const pageSize = 8;
      const params = new URLSearchParams({
        q: modpackQuery,
        offset: String((Math.max(1, page) - 1) * pageSize),
        limit: String(pageSize),
        index: modpackSort,
        provider: modpackProvider,
      });
      const result = await api<ModpackSearchResponse>(`/api/modpacks/search?${params}`);
      setModpackSearch(result);
      setModpackPage(page);
    } catch (reason: any) { setError(reason.message); }
    finally { setModpackSearching(false); }
  };

  useEffect(() => {
    if (mode === 'modpack' && (modpackProvider === 'modrinth' || modpackProvider === 'curseforge') && !modpackSearch && !modpackSearching) void browseModpacks(1);
  }, [mode, modpackProvider]);

  const changeModpackProvider = (provider: ModpackProvider) => {
    setModpackProvider(provider);
    setModpackSearch(null);
    setSelectedModpack(null);
    setModpackVersions([]);
    setModpackVersionId('');
    setModpackPage(1);
    setArchiveInfo(null);
    setArchiveCurseForgeResolved(false);
    setArchiveFile(null);
    setArchiveUrl('');
    setArchiveBrowserUrl('');
    setArchiveFallbackCore('auto');
    setArchiveMinecraftVersion('');
    setArchiveLoaderVersion('');
    setError('');
  };

  const chooseModpack = async (pack: ModpackSearchResult) => {
    setSelectedModpack(pack);
    setModpackVersions([]);
    setModpackVersionId('');
    setModpackVersionLoading(true);
    setError('');
    if (!installNameEdited) changeInstallName(pack.title, false);
    try {
      const result = await api<{ projectId: string; versions: ModpackVersion[] }>(`/api/modpacks/${encodeURIComponent(pack.projectId)}/versions?provider=${encodeURIComponent(pack.provider)}`);
      setModpackVersions(result.versions);
      setModpackVersionId(result.versions[0]?.versionId ?? '');
      if (!result.versions.length) setError(pack.provider === 'curseforge' ? '此 CurseForge 模組包目前沒有可用的 ZIP 版本' : '此模組包目前沒有可安裝的 .mrpack 版本');
    } catch (reason: any) { setError(reason.message); }
    finally { setModpackVersionLoading(false); }
  };

  const applyArchiveInfo = (info: ArchiveImportInfo) => {
    setArchiveInfo(info);
    setArchiveFallbackCore(info.loader && info.loader !== 'quilt' ? info.loader : 'auto');
    setArchiveMinecraftVersion(info.minecraftVersion ?? '');
    setArchiveLoaderVersion(info.loaderVersion ?? '');
    if (!installNameEdited) changeInstallName(info.packName, false);
  };

  const selectArchiveFile = (file: File | null) => {
    setArchiveFile(file);
    setArchiveInfo(null);
    setArchiveCurseForgeResolved(false);
    setSelectedModpack(null);
    setModpackVersions([]);
    setModpackVersionId('');
    setArchiveBrowserUrl('');
    setError('');
    if (file && !/\.(zip|mrpack)$/i.test(file.name)) setError('只接受 .zip 或 .mrpack 模組包壓縮檔');
  };

  const analyzeArchiveUpload = async () => {
    if (!archiveFile) { setError('請先選擇 .zip 或 .mrpack 壓縮檔'); return; }
    setArchiveLoading(true);
    setArchiveInfo(null);
    setArchiveCurseForgeResolved(false);
    setSelectedModpack(null);
    setModpackVersions([]);
    setModpackVersionId('');
    setError('');
    try {
      const form = new FormData();
      form.append('file', archiveFile, archiveFile.name);
      const result = await api<ArchiveImportInfo>('/api/modpacks/import/upload', { method: 'POST', body: form });
      applyArchiveInfo(result);
    } catch (reason: any) { setError(reason.message); }
    finally { setArchiveLoading(false); }
  };

  const analyzeArchiveUrl = async () => {
    const value = archiveUrl.trim();
    if (!value) { setError('請先貼上 Server Pack 或 CurseForge 模組包網址'); return; }
    setArchiveLoading(true);
    setArchiveInfo(null);
    setArchiveCurseForgeResolved(false);
    setSelectedModpack(null);
    setModpackVersions([]);
    setModpackVersionId('');
    setArchiveBrowserUrl('');
    setError('');
    try {
      if (/^https:\/\/(?:www\.)?curseforge\.com\/minecraft\/modpacks\//i.test(value)) {
        const result = await api<CurseForgeUrlResolveResponse>('/api/modpacks/curseforge/resolve-url', {
          method: 'POST', body: JSON.stringify({ url: value }),
        });
        setSelectedModpack(result.project);
        setModpackVersions(result.versions);
        setModpackVersionId(result.selectedVersionId ?? '');
        setArchiveCurseForgeResolved(true);
        if (!installNameEdited) changeInstallName(result.project.title, false);
        if (!result.versions.length) setError('此 CurseForge 模組包沒有可辨識的版本檔案');
        else if (!result.versions.some((entry) => entry.serverPackAvailable)) setError('已取得版本清單，但目前沒有任何版本提供 Server Pack；請改選其他版本或手動上傳作者提供的 Server Pack ZIP。');
        return;
      }

      const result = await api<ArchiveImportInfo>('/api/modpacks/import/url', {
        method: 'POST', body: JSON.stringify({ url: value }),
      });
      applyArchiveInfo(result);
    } catch (reason: any) {
      setError(reason.message);
      if (/^https:\/\/(?:www\.)?curseforge\.com\//i.test(value)) setArchiveBrowserUrl(value);
    }
    finally { setArchiveLoading(false); }
  };


  const selectedModpackVersion = modpackVersions.find((version) => version.versionId === modpackVersionId) ?? null;
  const selectedProviderStatus = modpackProviders.find((entry) => entry.provider === modpackProvider);
  const isBrowseModpackProvider = modpackProvider === 'modrinth' || modpackProvider === 'curseforge';
  const selectedCurseForgeInstallBlocked = modpackProvider === 'curseforge' && selectedModpack !== null && (selectedProviderStatus?.directInstall === false || selectedModpack.distributionAllowed === false || selectedModpackVersion?.serverPackAvailable !== true);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setInstallProgress(mode === 'existing' ? 0 : 1);
    setSubmitting(true);
    try {
      if (mode === 'install') {
        await api('/api/minecraft/install', { method: 'POST', body: JSON.stringify({ ...install, software }) });
      } else if (mode === 'modpack') {
        if (modpackProvider === 'archive') {
          if (archiveCurseForgeResolved) {
            if (!selectedModpack || !modpackVersionId) throw new Error('請先選擇 CurseForge 模組包版本');
            if (selectedModpack.distributionAllowed === false) throw new Error('此 CurseForge 模組包作者未允許第三方直接安裝');
            if (!selectedModpackVersion?.serverPackAvailable) throw new Error('此 CurseForge 版本沒有作者提供的 Server Pack，請改選其他版本');
            await api('/api/modpacks/install', {
              method: 'POST',
              body: JSON.stringify({ ...install, provider: 'curseforge', projectId: selectedModpack.projectId, versionId: modpackVersionId, includeOptionalFiles: false }),
            });
          } else {
            if (!archiveInfo?.token || !archiveInfo.installable) throw new Error('請先上傳或抓取可安裝的模組包壓縮檔');
            await api('/api/modpacks/import/install', {
              method: 'POST',
              body: JSON.stringify({
                ...install,
                token: archiveInfo.token,
                includeOptionalFiles,
                fallbackCoreType: archiveFallbackCore,
                fallbackMinecraftVersion: archiveMinecraftVersion,
                fallbackLoaderVersion: archiveLoaderVersion,
              }),
            });
          }
        } else {
          if (!selectedModpack || !modpackVersionId) throw new Error('請先選擇模組包與版本');
          if (modpackProvider === 'curseforge' && selectedProviderStatus?.directInstall === false) throw new Error('CurseForge 官方 API 尚未設定，請到「設定 → CurseForge 官方 API」儲存 Key');
          if (modpackProvider === 'curseforge' && selectedModpack.distributionAllowed === false) throw new Error('此 CurseForge 模組包作者未允許第三方直接安裝');
          if (modpackProvider === 'curseforge' && !selectedModpackVersion?.serverPackAvailable) throw new Error('此 CurseForge 版本沒有作者提供的 Server Pack，請改選其他版本或手動上傳 Server Pack ZIP');
          await api('/api/modpacks/install', {
            method: 'POST',
            body: JSON.stringify({ ...install, provider: modpackProvider, projectId: selectedModpack.projectId, versionId: modpackVersionId, includeOptionalFiles: modpackProvider === 'modrinth' ? includeOptionalFiles : false }),
          });
        }
      } else {
        let detection = launchDetection;
        if (!existing.command.trim()) detection = await detectExistingLaunch();
        if (!existing.command.trim() && !detection) throw new Error('無法自動生成啟動指令');
        const command = existing.command.trim() || detection!.command;
        await api('/api/instances', { method: 'POST', body: JSON.stringify({
          ...existing, command,
          coreType: detection?.coreType ?? existing.coreType,
          minecraftVersion: detection?.minecraftVersion ?? null,
          memoryMb: detection?.maxMemoryMb ?? existing.maxMemoryMb,
        }) });
      }
      if (mode !== 'existing') {
        setInstallProgress(100);
        await new Promise((resolve) => window.setTimeout(resolve, 450));
      }
      done();
    } catch (reason: any) {
      setError(reason.message);
      setSubmitting(false);
      setInstallProgress(0);
    }
  };

  const softwareInfo: Record<ServerSoftware, { label: string; description: string }> = {
    paper: { label: 'Paper', description: '高效能插件服，適合大多數生存與小遊戲伺服器。' },
    purpur: { label: 'Purpur', description: '基於 Paper，提供更多玩法與行為調整選項。' },
    vanilla: { label: 'Vanilla', description: 'Mojang 官方原版核心，最接近原始遊戲行為。' },
    fabric: { label: 'Fabric', description: '輕量模組載入器，適合 Fabric 模組與效能模組。' },
    folia: { label: 'Folia', description: '區域多執行緒核心，適合經過評估的大型分散玩家伺服器。' },
    forge: { label: 'Forge', description: '傳統大型模組生態；自動下載並執行官方 Installer。' },
    neoforge: { label: 'NeoForge', description: '新世代模組核心；自動安裝並生成 arguments 啟動指令。' },
    velocity: { label: 'Velocity', description: '高效能群組服代理，連接多台後端 Minecraft 伺服器。' },
  };

  return <div className="modal-backdrop"><form className="modal modal-wide" onSubmit={submit}>
    <div className="modal-head"><div><span className="eyebrow">ADD SERVER</span><h2>新增 Minecraft 伺服器</h2><p>安裝新伺服器、加入模組包，或匯入現有資料夾。</p></div><button type="button" className="icon-button" onClick={close} disabled={submitting}>×</button></div>
    {/* 新增伺服器精靈改為左側來源軌＋右側工作區，避免一般 SaaS 頂部分頁外觀。 */}
    <div className="wizard-workbench">
      <aside className="wizard-rail">
        <span className="wizard-rail-kicker">INSTALL METHOD</span>
        <div className="mode-switch three-mode">
          <button type="button" disabled={submitting} className={mode === 'install' ? 'active' : ''} onClick={() => setMode('install')}><Download /><span>安裝伺服器</span></button>
          <button type="button" disabled={submitting} className={mode === 'modpack' ? 'active' : ''} onClick={() => setMode('modpack')}><Package /><span>模組包</span></button>
          <button type="button" disabled={submitting} className={mode === 'existing' ? 'active' : ''} onClick={() => setMode('existing')}><HardDrive /><span>匯入現有伺服器</span></button>
        </div>
        <div className="wizard-rail-foot"><i /><span>LOCAL INSTALL</span></div>
      </aside>
      <div className="wizard-body">
    {mode === 'install' ? <>
      <div className="software-picker">
        {(Object.keys(softwareInfo) as ServerSoftware[]).map((value) => <button type="button" key={value} className={`software-option ${software === value ? 'active' : ''}`} disabled={submitting} onClick={() => selectSoftware(value)}><strong>{softwareInfo[value].label}</strong><small>{softwareInfo[value].description}</small></button>)}
      </div>
      {loadingCatalog && <div className="info-box"><LoaderCircle className="spin" />正在讀取 Java 與 {softwareInfo[software].label} 版本…</div>}
      {!loadingCatalog && diagnostics && <div className={`java-check ${javaReady ? 'ready' : 'warning'}`}>
        <Cpu />
        <div><strong>{bestJava ? `已偵測 Java ${bestJava.major}` : '未偵測到 Java'}</strong><small>{selectedVersion ? `${software === 'velocity' ? `Velocity ${selectedVersion.version}` : `Minecraft ${selectedVersion.minecraftVersion}`} 建議 Java ${selectedVersion.recommendedJava}` : '請選擇版本'}</small><small>Java 安裝完成後會自動重新偵測，無須重新啟動 BlockPilotMC。</small></div>
        {javaReady ? <Check /> : <AlertTriangle />}
      </div>}
      <div className="form-grid two">
        <label>伺服器名稱<input required value={install.name} onChange={(event) => changeInstallName(event.target.value)} placeholder="例如：生存主服" /></label>
        <label>{software === 'velocity' ? 'Velocity 版本' : `Minecraft／${softwareInfo[software].label} 版本`}<select required value={install.version} onChange={(event) => setInstall({ ...install, version: event.target.value })} disabled={!catalog}>
          {(catalog?.versions ?? []).map((item) => <option key={item.version} value={item.version}>{software === 'forge' || software === 'neoforge' ? `${item.minecraftVersion} · ${item.note ?? item.version}` : software === 'velocity' ? `${item.version}（Java ${item.recommendedJava}）` : `${item.minecraftVersion}（Java ${item.recommendedJava}）`}</option>)}
        </select></label>
      </div>
      <label className="directory-field"><span className="field-label-row"><span>安裝資料夾</span><button type="button" className="text-button" onClick={resetInstallDirectory}><RotateCcw />使用 Server 預設路徑</button></span><input required value={install.directory} onChange={(event) => { setDirectoryEdited(true); setInstall({ ...install, directory: event.target.value }); }} placeholder="例如：C:\Minecraft\survival" /><small>預設會在 BlockPilot 資料夾內建立 Server，再依伺服器名稱新增獨立子資料夾。</small></label>
      <DirectoryStatusHint status={mode === 'install' ? directoryStatus : null} checking={directoryChecking} />
      <div className="form-grid four">
        <label>最小 RAM（MB）<input type="number" min="512" step="256" value={install.minMemoryMb} onChange={(event) => setInstall({ ...install, minMemoryMb: Number(event.target.value) })} /></label>
        <label>最大 RAM（MB）<input type="number" min="1024" step="256" value={install.maxMemoryMb} onChange={(event) => setInstall({ ...install, maxMemoryMb: Number(event.target.value) })} /></label>
        <label>{software === 'velocity' ? '代理連接埠' : '連接埠'}<input type="number" min="1" max="65535" value={install.serverPort} onChange={(event) => setInstall({ ...install, serverPort: Number(event.target.value) })} /></label>
        <label>最大玩家<input type="number" min="1" value={install.maxPlayers} onChange={(event) => setInstall({ ...install, maxPlayers: Number(event.target.value) })} /></label>
      </div>
      <label>伺服器描述 MOTD<input value={install.motd} onChange={(event) => setInstall({ ...install, motd: event.target.value })} /></label>
      {software !== 'velocity' && <div className="form-grid three">
        <label>遊戲模式<select value={install.gameMode} onChange={(event) => setInstall({ ...install, gameMode: event.target.value })}><option value="survival">生存</option><option value="creative">創造</option><option value="adventure">冒險</option><option value="spectator">旁觀</option></select></label>
        <label>難度<select value={install.difficulty} onChange={(event) => setInstall({ ...install, difficulty: event.target.value })}><option value="peaceful">和平</option><option value="easy">簡單</option><option value="normal">普通</option><option value="hard">困難</option></select></label>
        <label>視距<input type="number" min="2" max="32" value={install.viewDistance} onChange={(event) => setInstall({ ...install, viewDistance: Number(event.target.value) })} /></label>
      </div>}
      <div className="checkbox-row">
        <label className="checkbox"><input type="checkbox" checked={install.onlineMode} onChange={(event) => setInstall({ ...install, onlineMode: event.target.checked })} />正版驗證</label>
        {software !== 'velocity' && <label className="checkbox"><input type="checkbox" checked={install.pvp} onChange={(event) => setInstall({ ...install, pvp: event.target.checked })} />允許 PVP</label>}
        <label className="checkbox"><input type="checkbox" checked={install.autoStart} onChange={(event) => setInstall({ ...install, autoStart: event.target.checked })} />面板啟動時自動啟動</label>
      </div>
      {catalog?.requiresEula && <label className="eula-consent"><input type="checkbox" checked={install.acceptEula} onChange={(event) => setInstall({ ...install, acceptEula: event.target.checked })} /><span><strong>我已閱讀並同意 Minecraft EULA</strong><small>BlockPilot 只會在你勾選同意後建立 eula.txt。</small></span></label>}
      <div className="info-box"><Info />{
        software === 'paper' ? '下載 Paper 穩定核心並驗證 SHA-256。' :
        software === 'purpur' ? '下載 Purpur 最新建置，保留 Paper 插件相容性與更多設定。' :
        software === 'vanilla' ? '從 Mojang 官方版本資訊下載原版 server.jar 並驗證 SHA-1。' :
        software === 'fabric' ? '下載 Fabric 官方 Server Launcher；多數模組仍需另外安裝 Fabric API。' :
        software === 'folia' ? '下載 Folia 核心；只建議使用明確標示支援 Folia 的插件。' :
        software === 'forge' ? '下載 Forge 官方 Installer、驗證檔案、執行 --installServer 並生成 arguments 啟動指令。' :
        software === 'neoforge' ? '下載 NeoForge 官方 Installer、執行 --installServer 並保留安裝日誌。' :
        '下載 Velocity 代理核心，建立 velocity.toml 與隨機 forwarding secret；後端伺服器仍需另外設定。'
      } 系統會同時建立可追蹤 Java PID 的啟動指令。</div>
    </> : mode === 'modpack' ? <>
      <section className="modpack-browser">
        <div className="modpack-browser-head"><div><span className="eyebrow">MODPACK INSTALLER</span><h3>選擇模組包來源</h3><p>{modpackProvider === 'modrinth' ? '從 Modrinth 選擇模組包，系統會安裝可用的伺服器檔案與設定。' : modpackProvider === 'curseforge' ? '透過 CurseForge 官方 API 即時搜尋模組包；安裝時只使用作者允許第三方下載且有 Server Pack 的版本。' : '上傳 .mrpack 或 Server Pack ZIP；也可貼上 CurseForge 模組包頁面，由官方 API 解析所有可取得的版本。'}</p></div></div>
        <div className="modpack-provider-switch" role="tablist" aria-label="模組包來源"><button type="button" className={modpackProvider === 'modrinth' ? 'active' : ''} onClick={() => changeModpackProvider('modrinth')}>Modrinth 瀏覽</button><button type="button" className={modpackProvider === 'curseforge' ? 'active' : ''} disabled={modpackProviders.some((entry) => entry.provider === 'curseforge' && !entry.configured)} onClick={() => changeModpackProvider('curseforge')}>CurseForge 瀏覽</button><button type="button" className={modpackProvider === 'archive' ? 'active' : ''} onClick={() => changeModpackProvider('archive')}>壓縮檔／網址匯入</button></div>
        {/* Provider notices use an `is-*` state namespace so they never inherit
            the solid green styling reserved for action buttons. */}
        {selectedProviderStatus && <div className={`provider-status ${selectedProviderStatus.configured ? 'is-success' : 'is-warning'}`}>{selectedProviderStatus.configured ? <Check /> : <AlertTriangle />}<span>{selectedProviderStatus.message}</span></div>}
        {isBrowseModpackProvider ? <>
          <div className="modpack-search-row"><Search /><input value={modpackQuery} onChange={(event) => setModpackQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void browseModpacks(1); } }} placeholder="搜尋 Better MC、All the Mods、Cobblemon…" /><select value={modpackSort} onChange={(event) => setModpackSort(event.target.value as typeof modpackSort)}><option value="downloads">熱門下載</option><option value="updated">最近更新</option><option value="newest">最新發布</option><option value="follows">最多追蹤／人氣</option><option value="relevance">搜尋相關度</option></select><button type="button" className="primary" disabled={modpackSearching} onClick={() => void browseModpacks(1)}>{modpackSearching ? '搜尋中…' : '搜尋'}</button></div>
          {modpackSearch && <>
            <div className="modpack-search-summary"><span>{translateText(`找到 ${modpackSearch.total.toLocaleString()} 個模組包`)}</span><span>{translateText(`第 ${modpackPage}／${Math.max(1, Math.ceil(modpackSearch.total / modpackSearch.limit))} 頁`)}</span></div>
            <div className="modpack-grid">{modpackSearch.results.map((pack) => <button type="button" className={`modpack-card ${selectedModpack?.projectId === pack.projectId && selectedModpack?.provider === pack.provider ? 'selected' : ''}`} key={`${pack.provider}-${pack.projectId}`} onClick={() => void chooseModpack(pack)}>{pack.iconUrl ? <img src={pack.iconUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="modpack-placeholder"><Package /></div>}<div><div className="modpack-title-line"><strong>{pack.title}</strong><span className={`provider-badge ${pack.provider}`}>{pack.provider === 'curseforge' ? 'CurseForge' : 'Modrinth'}</span></div><small>by {pack.author}</small><p>{pack.description}</p><span>{translateText(`${compactNumber(pack.downloads)} 次下載`)} · {serverSideLabel(pack.serverSide)}{pack.provider === 'curseforge' && !pack.distributionAllowed ? ' · 第三方安裝受限' : ''}</span>{pack.projectUrl && <span className="modpack-project-link" onClick={(event) => { event.preventDefault(); event.stopPropagation(); window.open(pack.projectUrl!, '_blank', 'noopener,noreferrer'); }}>原始頁面</span>}</div></button>)}</div>
            <div className="modpack-pagination"><button type="button" className="ghost" disabled={modpackSearching || modpackPage <= 1} onClick={() => void browseModpacks(modpackPage - 1)}><ChevronLeft />上一頁</button><button type="button" className="ghost" disabled={modpackSearching || modpackPage >= Math.ceil(modpackSearch.total / modpackSearch.limit)} onClick={() => void browseModpacks(modpackPage + 1)}>下一頁<ChevronRight /></button></div>
          </>}
        </> : <div className="archive-import-panel">
          <div className="archive-import-grid">
            <section className="archive-source-card"><div className="archive-source-head"><Upload /><div><strong>上傳模組包壓縮檔</strong><small>支援 .mrpack、作者提供的 Server Pack ZIP，以及已包含 mods／核心的完整伺服器包。</small></div></div><label className={`archive-drop-zone ${archiveDragActive ? 'active' : ''}`} onDragEnter={(event) => { event.preventDefault(); setArchiveDragActive(true); }} onDragOver={(event) => { event.preventDefault(); setArchiveDragActive(true); }} onDragLeave={(event) => { event.preventDefault(); if (event.currentTarget === event.target) setArchiveDragActive(false); }} onDrop={(event) => { event.preventDefault(); setArchiveDragActive(false); selectArchiveFile(event.dataTransfer.files?.[0] ?? null); }}><Upload /><strong>{archiveFile ? archiveFile.name : '拖曳 .zip／.mrpack 到這裡'}</strong><small>{archiveFile ? `${bytes(archiveFile.size)} · 點擊可重新選擇` : '或點擊選擇本機壓縮檔'}</small><input type="file" accept=".zip,.mrpack,application/zip,application/octet-stream" onChange={(event) => selectArchiveFile(event.target.files?.[0] ?? null)} /></label><button type="button" className="primary" disabled={!archiveFile || archiveLoading || !/\.(zip|mrpack)$/i.test(archiveFile.name)} onClick={() => void analyzeArchiveUpload()}>{archiveLoading ? <><LoaderCircle className="spin" />分析中…</> : <><Upload />上傳並分析</>}</button></section>
            <section className="archive-source-card"><div className="archive-source-head"><Link2 /><div><strong>使用網址分析 Server Pack</strong><small>CurseForge 模組包頁面會透過官方 API 解析專案與版本清單；一般 .zip／.mrpack 直接網址仍會下載後分析。</small></div></div><input value={archiveUrl} onChange={(event) => { setArchiveUrl(event.target.value); setArchiveInfo(null); setArchiveCurseForgeResolved(false); setSelectedModpack(null); setModpackVersions([]); setModpackVersionId(''); setArchiveBrowserUrl(''); setError(''); }} placeholder="https://www.curseforge.com/minecraft/modpacks/example/files/1234567" /><button type="button" className="ghost" disabled={!archiveUrl.trim() || archiveLoading} onClick={() => void analyzeArchiveUrl()}>{archiveLoading ? <><LoaderCircle className="spin" />分析中…</> : <><Search />分析網址與版本</>}</button></section>
          </div>
          {archiveBrowserUrl && <div className="curseforge-browser-fallback"><AlertTriangle /><div><strong>CurseForge 網址分析失敗</strong><span>請確認官方 API Key、網址與作者散布設定；也可在瀏覽器開啟原頁面，手動下載 Server Pack ZIP 後再上傳。</span></div><button type="button" className="ghost inline" onClick={() => window.open(archiveBrowserUrl, '_blank', 'noopener,noreferrer')}><Link2 />在瀏覽器開啟</button></div>}
          {archiveInfo && <section className={`archive-analysis ${archiveInfo.installable ? 'ready' : 'blocked'}`}><div className="archive-analysis-head"><div className="archive-analysis-icon"><Package /></div><div><span className="eyebrow">{archiveInfo.kind === 'mrpack' ? 'MODRINTH MRPACK' : archiveInfo.kind === 'server-pack' ? 'SERVER PACK ZIP' : archiveInfo.kind === 'curseforge-export' ? 'CURSEFORGE CLIENT EXPORT' : 'GENERIC ZIP'}</span><h4>{archiveInfo.packName}</h4><p>{archiveInfo.fileName} · {bytes(archiveInfo.sizeBytes)} · {archiveInfo.fileCount.toLocaleString()} 個檔案</p></div><span className={`archive-install-status ${archiveInfo.installable ? 'ready' : 'blocked'}`}>{archiveInfo.installable ? '可安裝' : '無法直接安裝'}</span></div><dl><div><dt>Minecraft</dt><dd>{archiveInfo.minecraftVersion ?? '未辨識'}</dd></div><div><dt>Loader</dt><dd>{archiveInfo.loader ? `${archiveInfo.loader}${archiveInfo.loaderVersion ? ` ${archiveInfo.loaderVersion}` : ''}` : '未辨識'}</dd></div><div><dt>來源</dt><dd>{archiveInfo.source === 'upload' ? '本機上傳' : '遠端網址'}</dd></div><div><dt>暫存有效</dt><dd>{new Date(archiveInfo.expiresAt).toLocaleTimeString(browserLocale())}</dd></div></dl>{archiveInfo.warnings.map((warning) => <div className="archive-warning" key={warning}><AlertTriangle />{warning}</div>)}</section>}
          <div className="info-box"><Info />CurseForge 一般匯出的設定檔只記錄模組 ID，不包含 JAR。請改用作者提供的 Server Pack ZIP 或檔案下載網址。</div>
        </div>}
      </section>
      {(isBrowseModpackProvider || (modpackProvider === 'archive' && archiveCurseForgeResolved)) && selectedModpack && <section className="selected-modpack"><div>{selectedModpack.iconUrl ? <img src={selectedModpack.iconUrl} alt="" /> : <Package />}<div><div className="modpack-title-line"><strong>{selectedModpack.title}</strong><span className={`provider-badge ${selectedModpack.provider}`}>{selectedModpack.provider === 'curseforge' ? 'CurseForge' : 'Modrinth'}</span></div><span>{selectedModpack.description}</span>{modpackProvider === 'archive' && archiveCurseForgeResolved && <small>由 CurseForge 網址解析 · 已取得 {modpackVersions.length} 個版本</small>}{selectedModpack.projectUrl && <button type="button" className="text-button" onClick={() => window.open(selectedModpack.projectUrl!, '_blank', 'noopener,noreferrer')}>原始頁面</button>}</div></div><label>模組包版本<select value={modpackVersionId} onChange={(event) => setModpackVersionId(event.target.value)} disabled={modpackVersionLoading}>{modpackVersionLoading && <option>讀取版本中…</option>}{modpackVersions.map((version) => <option value={version.versionId} key={version.versionId}>{version.versionNumber} · MC {version.gameVersions.join('、') || '未標示'} · {version.loaders.join('／') || '未標示'}{version.provider === 'curseforge' ? version.serverPackAvailable ? ' · Server Pack' : ' · 無 Server Pack' : ''}</option>)}</select></label>{selectedModpackVersion && <small>{new Date(selectedModpackVersion.publishedAt).toLocaleDateString(browserLocale())} · {bytes(selectedModpackVersion.sizeBytes)} · {selectedModpackVersion.versionType.toUpperCase()}{selectedModpack.provider === 'curseforge' ? selectedModpack.distributionAllowed === false ? ' · 作者未允許第三方直接安裝' : selectedModpackVersion.serverPackAvailable ? ' · 可直接安裝 Server Pack' : ' · 此版本沒有 Server Pack' : ''}</small>}{selectedModpack.provider === 'curseforge' && selectedModpackVersion?.serverPackAvailable && <div className="info-box"><Info />CurseForge Server Pack 若包含 startserver.bat／start-server.bat 等作者啟動腳本，BlockPilot 會直接使用該腳本；第一次啟動時由模組包自己的流程安裝 Forge／NeoForge／其他必要核心，不會另外補核心。</div>}</section>}
      <div className="form-grid two"><label>伺服器名稱<input required value={install.name} onChange={(event) => changeInstallName(event.target.value)} placeholder="例如：ATM10 模組服" /></label><label>選定核心資訊<input value={modpackProvider === 'archive' ? archiveCurseForgeResolved && selectedModpackVersion ? `Minecraft ${selectedModpackVersion.gameVersions.join('、') || '未標示'} · ${selectedModpackVersion.loaders.join('／') || '未標示'}` : archiveInfo ? `Minecraft ${archiveInfo.minecraftVersion ?? '待指定'} · ${archiveInfo.loader ?? '待偵測'}` : '請先上傳、分析網址或抓取壓縮檔' : selectedModpackVersion ? `Minecraft ${selectedModpackVersion.gameVersions.join('、')} · ${selectedModpackVersion.loaders.join('／')}` : '請先選擇模組包版本'} readOnly /></label></div>
      {(modpackProvider === 'archive' && archiveInfo?.installable) && <div className="archive-fallback-settings"><div><strong>核心補全設定</strong><small>壓縮檔若已含可啟動核心會優先直接使用；只有偵測不到核心時才套用以下設定。</small></div><div className="form-grid three"><label>核心類型<select value={archiveFallbackCore} onChange={(event) => { const core = event.target.value as typeof archiveFallbackCore; setArchiveFallbackCore(core); if (core === 'auto') setArchiveLoaderVersion(''); }}><option value="auto">依壓縮檔自動判斷</option><option value="vanilla">Vanilla</option><option value="fabric">Fabric</option><option value="forge">Forge</option><option value="neoforge">NeoForge</option></select></label><label>Minecraft 版本<input value={archiveMinecraftVersion} onChange={(event) => setArchiveMinecraftVersion(event.target.value)} placeholder="例如 1.20.1" /></label><label>{archiveFallbackCore === 'vanilla' ? '核心版本' : 'Loader／核心版本'}<input value={archiveFallbackCore === 'vanilla' ? archiveMinecraftVersion : archiveLoaderVersion} onChange={(event) => setArchiveLoaderVersion(event.target.value)} placeholder={archiveFallbackCore === 'forge' ? '例如 47.2.0' : archiveFallbackCore === 'neoforge' ? '例如 20.4.237' : archiveFallbackCore === 'fabric' ? '例如 0.15.11' : '與 Minecraft 版本相同'} disabled={archiveFallbackCore === 'vanilla'} /><small>通常可留空</small></label></div></div>}
      <label className="directory-field"><span className="field-label-row"><span>安裝資料夾</span><button type="button" className="text-button" onClick={resetInstallDirectory}><RotateCcw />使用 Server 預設路徑</button></span><input required value={install.directory} onChange={(event) => { setDirectoryEdited(true); setInstall({ ...install, directory: event.target.value }); }} /><small>模組包核心、mods、config 與伺服器設定都會安裝在此獨立資料夾。</small></label>
      <DirectoryStatusHint status={directoryStatus} checking={directoryChecking} />
      <div className="form-grid four"><label>最小 RAM（MB）<input type="number" min="1024" step="256" value={install.minMemoryMb} onChange={(event) => setInstall({ ...install, minMemoryMb: Number(event.target.value) })} /></label><label>最大 RAM（MB）<input type="number" min="2048" step="256" value={install.maxMemoryMb} onChange={(event) => setInstall({ ...install, maxMemoryMb: Number(event.target.value) })} /></label><label>連接埠<input type="number" min="1" max="65535" value={install.serverPort} onChange={(event) => setInstall({ ...install, serverPort: Number(event.target.value) })} /></label><label>最大玩家<input type="number" min="1" value={install.maxPlayers} onChange={(event) => setInstall({ ...install, maxPlayers: Number(event.target.value) })} /></label></div>
      <label>伺服器描述 MOTD<input value={install.motd} onChange={(event) => setInstall({ ...install, motd: event.target.value })} /></label>
      <div className="form-grid three"><label>遊戲模式<select value={install.gameMode} onChange={(event) => setInstall({ ...install, gameMode: event.target.value })}><option value="survival">生存</option><option value="creative">創造</option><option value="adventure">冒險</option><option value="spectator">旁觀</option></select></label><label>難度<select value={install.difficulty} onChange={(event) => setInstall({ ...install, difficulty: event.target.value })}><option value="peaceful">和平</option><option value="easy">簡單</option><option value="normal">普通</option><option value="hard">困難</option></select></label><label>視距<input type="number" min="2" max="32" value={install.viewDistance} onChange={(event) => setInstall({ ...install, viewDistance: Number(event.target.value) })} /></label></div>
      <div className="checkbox-row"><label className="checkbox"><input type="checkbox" checked={install.onlineMode} onChange={(event) => setInstall({ ...install, onlineMode: event.target.checked })} />正版驗證</label><label className="checkbox"><input type="checkbox" checked={install.pvp} onChange={(event) => setInstall({ ...install, pvp: event.target.checked })} />允許 PVP</label>{(modpackProvider === 'modrinth' || (modpackProvider === 'archive' && archiveInfo?.kind === 'mrpack')) && <label className="checkbox"><input type="checkbox" checked={includeOptionalFiles} onChange={(event) => setIncludeOptionalFiles(event.target.checked)} />安裝伺服器端可選檔案</label>}<label className="checkbox"><input type="checkbox" checked={install.autoStart} onChange={(event) => setInstall({ ...install, autoStart: event.target.checked })} />面板啟動時自動啟動</label></div>
      <label className="eula-consent"><input type="checkbox" checked={install.acceptEula} onChange={(event) => setInstall({ ...install, acceptEula: event.target.checked })} /><span><strong>我已閱讀並同意 Minecraft EULA</strong><small>{modpackProvider === 'modrinth' || archiveInfo?.kind === 'mrpack' ? 'MRPACK 中的遠端檔案會依 SHA-512／SHA-1 驗證。' : modpackProvider === 'curseforge' || (modpackProvider === 'archive' && archiveCurseForgeResolved) ? 'CurseForge 只會安裝作者允許第三方下載且提供 Server Pack 的版本，下載後仍會經過壓縮檔安全檢查。' : 'Server Pack 會先經過路徑、符號連結、加密 ZIP 與解壓容量安全檢查。'}</small></span></label>
      <div className="info-box"><Info />{modpackProvider === 'modrinth' ? '支援 Fabric、Forge、NeoForge 與 Vanilla 類型的 MRPACK；目前不支援 Quilt。' : modpackProvider === 'curseforge' ? 'CurseForge 使用官方 API 即時搜尋，不建立全站本地資料庫；模組包安裝需要作者允許第三方散布並提供 Server Pack。' : archiveCurseForgeResolved ? `已透過 CurseForge 官方 API 解析 ${modpackVersions.length} 個版本；請選擇標示「Server Pack」的版本安裝。` : '直接上傳 Server Pack ZIP 最穩定；CurseForge 模組包頁面會先透過官方 API 解析可用版本。'}</div>
    </> : <>
      <label>伺服器名稱<input required value={existing.name} onChange={(event) => setExisting({ ...existing, name: event.target.value })} placeholder="例如：原有生存服" /></label>
      <label className="directory-field"><span className="field-label-row"><span>伺服器資料夾</span><button type="button" className="text-button" onClick={resetExistingDirectory}><RotateCcw />回到 Server 預設目錄</button></span><input required value={existing.directory} onChange={(event) => { setExisting({ ...existing, directory: event.target.value }); setLaunchDetection(null); }} /><small>請選擇實際包含核心 JAR、libraries 或啟動腳本的既有伺服器子資料夾。</small></label>
      <DirectoryStatusHint status={mode === 'existing' ? directoryStatus : null} checking={directoryChecking} />
      <div className="form-grid three"><label>伺服器核心類型<select value={existing.coreType} onChange={(event) => { setExisting({ ...existing, coreType: event.target.value }); setLaunchDetection(null); }}><option value="auto">自動偵測</option><option value="vanilla">Vanilla 一般伺服器</option><option value="paper">Paper</option><option value="purpur">Purpur</option><option value="fabric">Fabric</option><option value="folia">Folia</option><option value="forge">Forge</option><option value="neoforge">NeoForge</option><option value="velocity">Velocity</option><option value="modded">其他模組服</option><option value="custom">自訂核心</option></select></label><label>最小 RAM（MB）<input type="number" min="256" step="256" value={existing.minMemoryMb} onChange={(event) => setExisting({ ...existing, minMemoryMb: Number(event.target.value) })} /></label><label>最大 RAM（MB）<input type="number" min="512" step="256" value={existing.maxMemoryMb} onChange={(event) => setExisting({ ...existing, maxMemoryMb: Number(event.target.value) })} /></label></div>
      <div className="command-generator-head"><div><strong>啟動指令</strong><small>會在這個資料夾中尋找伺服器 JAR、Forge／NeoForge 參數檔或啟動腳本。</small></div><button type="button" className="ghost inline" onClick={detectExistingLaunch} disabled={detectingLaunch || directoryChecking || Boolean(directoryStatus && !directoryStatus.canUse)}><RefreshCw className={detectingLaunch ? 'spin' : ''} />{detectingLaunch ? '偵測中…' : '自動產生指令'}</button></div>
      <label><textarea rows={4} value={existing.command} onChange={(event) => setExisting({ ...existing, command: event.target.value })} placeholder="可留白，加入面板前會自動判斷。" /></label>
      {launchDetection && <div className={`launch-detection ${launchDetection.confidence}`}><div><strong>{coreLabel(launchDetection.coreType)} · {launchDetection.entrypoint}</strong><small>{confidenceLabel(launchDetection.confidence)} · Java {launchDetection.java.major}{launchDetection.minecraftVersion ? ` · Minecraft ${launchDetection.minecraftVersion}` : ''}</small></div>{launchDetection.evidence.map((item) => <span key={item}>{item}</span>)}{launchDetection.warnings.map((item) => <span className="warning-text" key={item}>{item}</span>)}</div>}
      <label className="checkbox"><input type="checkbox" checked={existing.autoStart} onChange={(event) => setExisting({ ...existing, autoStart: event.target.checked })} />面板啟動時自動開服</label>
    </>}

      {error && <div className="error">{error}</div>}
      </div>
    </div>
    <div className="actions"><button type="button" className="ghost" onClick={close} disabled={submitting}>取消</button><button className={`primary ${submitting && mode !== 'existing' ? 'installing-button' : ''}`} type="submit" disabled={submitting || directoryChecking || Boolean(directoryStatus && !directoryStatus.canUse) || (mode === 'install' && (!catalog || !javaReady || (catalog.requiresEula && !install.acceptEula))) || (mode === 'modpack' && (!install.acceptEula || (modpackProvider === 'archive' ? archiveCurseForgeResolved ? !selectedModpack || !modpackVersionId || selectedModpack.distributionAllowed === false || selectedModpackVersion?.serverPackAvailable !== true : !archiveInfo?.installable : !selectedModpack || !modpackVersionId || selectedCurseForgeInstallBlocked)))}>{submitting ? mode === 'existing' ? <><LoaderCircle className="spin" />加入中…</> : <><InstallProgressRing value={installProgress} /><span className="installing-copy"><strong>安裝中…</strong><small>{installProgress < 22 ? '準備安裝' : installProgress < 54 ? '下載必要檔案' : installProgress < 85 ? '解壓縮與安裝' : installProgress < 100 ? '完成設定' : '安裝完成'}</small></span></> : mode === 'install' ? <><Download />下載並建立</> : mode === 'modpack' ? <><Package />安裝模組伺服器包</> : '加入面板'}</button></div>
  </form></div>;
}

function DeleteInstanceModal({ target, close, done }: { target: Instance; close: () => void; done: () => void }) {
  const [deleteFiles, setDeleteFiles] = useState(true);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const canDelete = confirmation === target.name && !target.status.running && !submitting;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canDelete) return;
    setError(''); setSubmitting(true);
    try { await api<void>(`/api/instances/${target.id}?deleteFiles=${deleteFiles}`, { method: 'DELETE' }); done(); }
    catch (reason: any) { setError(reason.message); setSubmitting(false); }
  };

  return <div className="modal-backdrop"><form className="modal danger-modal" onSubmit={submit}>
    <div className="modal-head"><div><span className="eyebrow danger-text">DESTRUCTIVE ACTION</span><h2>刪除「{target.name}」？</h2><p>刪除卡片後無法復原；請確認是否一併永久刪除伺服器資料夾。</p></div><button type="button" className="icon-button" onClick={close}>×</button></div>
    {target.status.running && <div className="warning-box">這台伺服器仍在運行，請先停止後才能刪除。</div>}
    <div className="delete-path"><span>伺服器資料夾</span><code>{target.directory}</code></div>
    <label className="delete-option"><input type="checkbox" checked={deleteFiles} onChange={(event) => setDeleteFiles(event.target.checked)} /><span><strong>同時刪除資料夾內全部檔案</strong><small>{deleteFiles ? '世界、插件、模組及設定檔都會永久移除。' : '只移除面板卡片，原始伺服器檔案會保留。'}</small></span></label>
    <label>輸入伺服器名稱以確認<input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={target.name} autoComplete="off" /></label>
    {error && <div className="error">{error}</div>}
    <div className="actions"><button type="button" className="ghost" onClick={close}>取消</button><button className="danger inline" type="submit" disabled={!canDelete}><Trash2 />{submitting ? '刪除中…' : '永久刪除'}</button></div>
  </form></div>;
}

function InstancePage({ id, notify }: { id: number; notify: Notify }) {
  const [item, setItem] = useState<Instance | null>(null);
  const [tab, setTab] = useState<'console' | 'game' | 'addons' | 'files' | 'settings'>('console');
  const load = async () => setItem(await api<Instance>(`/api/instances/${id}`));
  // 切換實體時重新建立輪詢；背景分頁暫停，避免每秒無效取樣。
  useVisiblePolling(() => load(), 1000, id);
  const action = async (name: 'start' | 'stop' | 'restart' | 'force-stop') => {
    if (name === 'force-stop' && !window.confirm('強制關閉會立即終止啟動器與全部 Java 子程序，未完成寫入的世界資料可能遺失。確定繼續？')) return;
    try {
      await api(`/api/instances/${id}/${name}`, { method: 'POST' });
      const labels = { start: '啟動', stop: '正常停止', restart: '重新啟動', 'force-stop': '強制關閉' } as const;
      notify(`已送出${labels[name]}指令`, name === 'force-stop' ? 'warning' : 'success');
      await load();
    } catch (reason: any) { notify(reason.message, 'error'); }
  };
  if (!item) return <div className="loading">讀取中…</div>;
  return <>
    <header className="instance-header"><div><span className="eyebrow">INSTANCE #{id}</span><h1>{item.name}</h1><p className="mono">{item.directory}</p><div className="server-tags header-tags"><span>{coreLabel(item.coreType)}</span>{item.minecraftVersion && <span>{item.coreType === 'velocity' ? `Velocity ${item.minecraftVersion}` : `MC ${item.minecraftVersion}`}</span>}{item.serverPort && <span>Port {item.serverPort}</span>}</div></div><div className="header-actions">
      <button className="success" disabled={item.status.running} onClick={() => void action('start')}><Play />啟動</button>
      <button className="danger" disabled={!item.status.running} onClick={() => void action('stop')}><CircleStop />正常停止</button>
      <button className="force-stop" disabled={!item.status.running} onClick={() => void action('force-stop')}><PowerOff />強制關閉</button>
      <button className="ghost" disabled={!item.status.running} onClick={() => void action('restart')}><RefreshCw />重啟</button>
    </div></header>
    <section className="stats compact"><Stat icon={<Activity />} label="Minecraft Java PID" value={item.status.javaPid ? `PID ${item.status.javaPid}` : item.status.running ? '追蹤中' : '已停止'} note={item.status.javaPid ? `${executableName(item.status.javaExecutable)} · ${trackingLabel(item.status.trackingSource)}` : item.status.running ? '只接受 java.exe／javaw.exe，不使用 cmd.exe' : '—'} /><Stat icon={<Gauge />} label="Java CPU" value={`${item.status.cpu.toFixed(1)}%`} note={item.status.metricSource === 'warming-up' ? '第一次取樣中，約 3 秒後顯示' : item.status.javaPid ? 'Windows 原生 CPU 時間差值，僅此 PID' : item.status.running ? '尚未綁定 Java PID' : '未運行'} /><Stat icon={<HardDrive />} label="Java 記憶體 RSS" value={bytes(item.status.memory)} note={`開啟時間 ${item.status.running ? duration(item.status.uptime) : '未運行'} · JVM 上限 ${item.memoryMb ? `${item.memoryMb} MB` : '未設定'}`} /></section>
    <ResourceHistory points={item.metrics ?? []} memoryLimitBytes={(item.memoryMb ?? 0) * 1024 ** 2} title={`${item.name} 資源趨勢`} description="背景每 3 秒抓取目前 Minecraft Java PID 的 CPU 與 RSS 記憶體；離開此頁面仍會持續記錄。" historyRanges={[5, 15, 30, 60]} />
    <div className="tabs">
      <button className={tab === 'console' ? 'active' : ''} onClick={() => setTab('console')}><Terminal />主控台</button>
      <button className={tab === 'game' ? 'active' : ''} onClick={() => setTab('game')}><SlidersHorizontal />遊戲設定</button>
      <button className={tab === 'addons' ? 'active' : ''} onClick={() => setTab('addons')}><Puzzle />插件及模組</button>
      <button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}><FileText />檔案</button>
      <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}><Settings />實體設定</button>
    </div>
    {tab === 'console' && <Console id={id} running={item.status.running} />}
    {tab === 'game' && <GameSettingsPanel id={id} running={item.status.running} notify={notify} reloadInstance={load} />}
    {tab === 'addons' && <AddonsPanel item={item} notify={notify} />}
    {tab === 'files' && <Files id={id} notify={notify} />}
    {tab === 'settings' && <InstanceSettings item={item} reload={load} notify={notify} />}
  </>;
}


function compactNumber(value: number) {
  // 數字縮寫跟著目前介面語言，避免英文介面出現「萬」。
  return new Intl.NumberFormat(browserLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function AddonsPanel({ item, notify }: { item: Instance; notify: Notify }) {
  const pageSize = 15;
  const [installed, setInstalled] = useState<InstalledAddonResponse | null>(null);
  const [searchResult, setSearchResult] = useState<AddonSearchResponse | null>(null);
  const [query, setQuery] = useState('');
  const [projectType, setProjectType] = useState<'all' | 'plugin' | 'mod'>('all');
  const [addonProvider, setAddonProvider] = useState<AddonProvider>('modrinth');
  const [curseForgeConfigured, setCurseForgeConfigured] = useState(false);
  const [curseForgeMessage, setCurseForgeMessage] = useState('');
  const [curseForgeDirectInstall, setCurseForgeDirectInstall] = useState(true);
  const [sortIndex, setSortIndex] = useState<'relevance' | 'downloads' | 'follows' | 'newest' | 'updated'>('downloads');
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [updates, setUpdates] = useState<AddonUpdate[]>([]);
  const [crossplayOpen, setCrossplayOpen] = useState(false);
  const [bedrockPort, setBedrockPort] = useState(19132);
  const [installFloodgate, setInstallFloodgate] = useState(true);
  const [crossplayResult, setCrossplayResult] = useState<CrossplayInstallResponse | null>(null);
  const [versionProject, setVersionProject] = useState<{ projectId: string; title: string; provider: AddonProvider } | null>(null);
  const [versionData, setVersionData] = useState<AddonVersionsResponse | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState('');
  const [versionLoading, setVersionLoading] = useState(false);
  const [analysisProject, setAnalysisProject] = useState<{ projectId: string; title: string } | null>(null);
  const [analysisData, setAnalysisData] = useState<AddonAnalysisResponse | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [installedFilter, setInstalledFilter] = useState('');

  const loadInstalled = async () => {
    try { setInstalled(await api<InstalledAddonResponse>(`/api/instances/${item.id}/addons`)); }
    catch (reason: any) { notify(reason.message, 'error'); }
  };
  useEffect(() => { loadInstalled(); }, [item.id, item.coreType, item.minecraftVersion]);
  useEffect(() => {
    api<{ configured: boolean; message: string; mode?: 'official'; directInstall?: boolean }>('/api/curseforge/status')
      .then((status) => { setCurseForgeConfigured(status.configured); setCurseForgeMessage(status.message); setCurseForgeDirectInstall(status.directInstall !== false); })
      .catch(() => { setCurseForgeConfigured(false); setCurseForgeMessage('CurseForge API 尚未設定'); setCurseForgeDirectInstall(false); });
  }, []);

  const runSearch = async (targetPage = 1) => {
    try {
      setSearching(true);
      const effectivePageSize = pageSize;
      const params = new URLSearchParams({
        provider: addonProvider,
        q: query,
        offset: String(Math.max(0, targetPage - 1) * effectivePageSize),
        limit: String(effectivePageSize),
        type: projectType,
        index: sortIndex,
      });
      setSearchResult(await api<AddonSearchResponse>(`/api/instances/${item.id}/addons/search?${params}`));
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSearching(false); }
  };

  const search = (event: React.FormEvent) => {
    event.preventDefault();
    void runSearch(1);
  };

  const installVersion = async (provider: AddonProvider, projectId: string, title: string, versionId?: string | null) => {
    try {
      setBusy(`${provider}:${projectId}`);
      const result = await api<{ installed: Array<{ title: string; versionNumber: string }>; warnings: string[]; restartRequired: boolean }>(`/api/instances/${item.id}/addons/install`, {
        method: 'POST', body: JSON.stringify({ provider, projectId, versionId: versionId ?? null }),
      });
      await loadInstalled();
      setSearchResult((current) => current ? { ...current, results: current.results.map((entry) => entry.provider === provider && entry.projectId === projectId ? { ...entry, installed: true } : entry) } : current);
      setUpdates((current) => current.filter((entry) => !(entry.source === provider && entry.projectId === projectId)));
      setVersionProject(null);
      setVersionData(null);
      const primary = result.installed.find((entry) => entry.title === title) ?? result.installed[0];
      notify(`${title}${primary?.versionNumber ? ` ${primary.versionNumber}` : ''} 已安裝${result.restartRequired ? '，重新啟動伺服器後生效' : ''}${result.warnings.length ? `；${result.warnings[0]}` : ''}`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  const openVersions = async (provider: AddonProvider, projectId: string, title: string) => {
    setVersionProject({ projectId, title, provider });
    setVersionData(null);
    setSelectedVersionId('');
    try {
      setVersionLoading(true);
      const result = await api<AddonVersionsResponse>(`/api/instances/${item.id}/addons/project/${encodeURIComponent(projectId)}/versions?source=${encodeURIComponent(provider)}`);
      setVersionData(result);
      setSelectedVersionId(result.currentVersionId ?? result.recommendedVersionId ?? result.versions[0]?.versionId ?? '');
    } catch (reason: any) {
      setVersionProject(null);
      notify(reason.message, 'error');
    } finally { setVersionLoading(false); }
  };

  const openAnalysis = async (projectId: string, title: string) => {
    setAnalysisProject({ projectId, title });
    setAnalysisData(null);
    try {
      setAnalysisLoading(true);
      const result = await api<AddonAnalysisResponse>(`/api/instances/${item.id}/addons/project/${encodeURIComponent(projectId)}/analysis?source=curseforge`);
      setAnalysisData(result);
    } catch (reason: any) {
      setAnalysisProject(null);
      notify(reason.message, 'error');
    } finally { setAnalysisLoading(false); }
  };

  const toggle = async (source: AddonProvider, projectId: string, enabled: boolean) => {
    try {
      setBusy(`${source}:${projectId}`);
      const result = await api<{ restartRequired: boolean }>(`/api/instances/${item.id}/addons/${encodeURIComponent(projectId)}/enabled?source=${encodeURIComponent(source)}`, {
        method: 'PUT', body: JSON.stringify({ enabled }),
      });
      await loadInstalled();
      notify(`${enabled ? '已啟用' : '已停用'}，${result.restartRequired ? '重新啟動伺服器後生效' : '下次啟動時生效'}`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  const remove = async (source: AddonProvider, projectId: string, title: string) => {
    if (!window.confirm(`確定移除「${title}」的 JAR？\n\n插件／模組產生的設定及資料資料夾會保留。`)) return;
    try {
      setBusy(`${source}:${projectId}`);
      const result = await api<{ restartRequired: boolean }>(`/api/instances/${item.id}/addons/${encodeURIComponent(projectId)}?source=${encodeURIComponent(source)}`, { method: 'DELETE' });
      await loadInstalled();
      setUpdates((current) => current.filter((entry) => !(entry.source === source && entry.projectId === projectId)));
      setSearchResult((current) => current ? { ...current, results: current.results.map((entry) => entry.provider === source && entry.projectId === projectId ? { ...entry, installed: false } : entry) } : current);
      notify(`已移除 ${title}${result.restartRequired ? '，重新啟動伺服器後才會卸載' : ''}`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };


  const toggleManualAddon = async (relativePath: string, enabled: boolean) => {
    const key = `manual:${relativePath}`;
    try {
      setBusy(key);
      const result = await api<{ restartRequired: boolean }>(`/api/instances/${item.id}/addons/manual/state`, {
        method: 'PUT', body: JSON.stringify({ relativePath, enabled }),
      });
      await loadInstalled();
      notify(`手動 JAR 已${enabled ? '啟用' : '停用'}${result.restartRequired ? '，重新啟動伺服器後生效' : '，下次啟動時生效'}`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  const removeManualAddon = async (relativePath: string, filename: string) => {
    if (!window.confirm(`確定刪除「${filename}」？\n\n只會刪除 JAR 檔案，模組／插件產生的設定與資料夾會保留。`)) return;
    const key = `manual:${relativePath}`;
    try {
      setBusy(key);
      const result = await api<{ restartRequired: boolean }>(`/api/instances/${item.id}/addons/manual/remove`, {
        method: 'POST', body: JSON.stringify({ relativePath }),
      });
      await loadInstalled();
      notify(`已刪除 ${filename}${result.restartRequired ? '，重新啟動伺服器後才會完全卸載' : ''}`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  const checkUpdates = async () => {
    try {
      setBusy('updates');
      const result = await api<{ updates: AddonUpdate[]; checked: number }>(`/api/instances/${item.id}/addons/check-updates`, { method: 'POST' });
      setUpdates(result.updates);
      notify(result.updates.length ? `找到 ${result.updates.length} 項更新` : `已檢查 ${result.checked} 項，目前都是最新版本`, result.updates.length ? 'info' : 'success');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  const update = async (entry: AddonUpdate) => {
    try {
      setBusy(`${entry.source}:${entry.projectId}`);
      const result = await api<{ restartRequired: boolean }>(`/api/instances/${item.id}/addons/${encodeURIComponent(entry.projectId)}/update?source=${encodeURIComponent(entry.source)}`, { method: 'POST' });
      await loadInstalled();
      setUpdates((current) => current.filter((updateItem) => !(updateItem.source === entry.source && updateItem.projectId === entry.projectId)));
      notify(`${entry.title} 已更新至 ${entry.latestVersion}${result.restartRequired ? '，重新啟動後生效' : ''}`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  const installCrossplayNow = async () => {
    try {
      setBusy('crossplay');
      const result = await api<CrossplayInstallResponse>(`/api/instances/${item.id}/crossplay/install`, {
        method: 'POST', body: JSON.stringify({ installFloodgate, bedrockPort }),
      });
      setCrossplayResult(result);
      await loadInstalled();
      notify('Geyser 跨平台元件已安裝，請依畫面步驟重新啟動及開放 UDP 連接埠');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };

  if (!installed) return <div className="loading-inline"><LoaderCircle className="spin" />讀取插件／模組資訊…</div>;
  if (!installed.supported) return <div className="settings-card"><div className="warning-box"><AlertTriangle />{installed.message}</div><p>目前支援 Paper、Purpur、Folia、Velocity、Fabric、Forge 與 NeoForge。Vanilla 沒有插件／模組載入器。</p></div>;
  const updateMap = new Map(updates.map((entry) => [`${entry.source}:${entry.projectId}`, entry]));
  const crossplaySupported = ['paper', 'purpur', 'folia', 'velocity', 'fabric', 'neoforge'].includes(item.coreType ?? '');
  const currentPage = searchResult ? Math.floor(searchResult.offset / searchResult.limit) + 1 : 1;
  const totalPages = searchResult ? Math.max(1, Math.ceil(searchResult.total / searchResult.limit)) : 1;
  const pageCount = Math.min(5, totalPages);
  const pageStart = Math.max(1, Math.min(currentPage - 2, totalPages - pageCount + 1));
  const pages = Array.from({ length: pageCount }, (_, index) => pageStart + index);
  const selectedVersionIndex = versionData?.versions.findIndex((version) => version.versionId === selectedVersionId) ?? -1;
  const selectedVersion = selectedVersionIndex >= 0 ? versionData?.versions[selectedVersionIndex] ?? null : null;
  const installedTotal = installed.entries.length + installed.unmanaged.length;
  const showInstalledFilter = installedTotal >= 50;
  const installedFilterValue = installedFilter.trim().toLocaleLowerCase();
  const matchesInstalledFilter = (...values: Array<string | null | undefined>) =>
    !installedFilterValue || values.some((value) => String(value ?? '').toLocaleLowerCase().includes(installedFilterValue));
  const visibleInstalledEntries = installed.entries.filter((entry) => matchesInstalledFilter(
    entry.title, entry.slug, entry.filename, entry.relativePath, entry.versionNumber, entry.source,
  ));
  const visibleUnmanagedEntries = installed.unmanaged.filter((entry) => matchesInstalledFilter(
    entry.filename, entry.relativePath,
  ));
  const visibleInstalledTotal = visibleInstalledEntries.length + visibleUnmanagedEntries.length;
  const relationLabel = (relation: string) => relation === 'current' ? '目前安裝' : relation === 'newer' ? '較新版本' : relation === 'older' ? '較舊版本' : '可安裝';
  const channelLabel = (channel: string) => channel === 'release' ? '正式版' : channel === 'beta' ? '測試版' : 'Alpha';

  return <div className="addons-layout">
    <section className="addons-hero">
      <div><span className="eyebrow">MODRINTH + CURSEFORGE</span><h2>插件及模組中心</h2><p>搜尋同時涵蓋插件與模組，並依 {coreLabel(item.coreType)}{item.minecraftVersion ? `／Minecraft ${item.minecraftVersion}` : ''} 驗證 Loader 相容性；安裝檔存入 <code>{installed.targetDirectory}</code>。</p></div>
      <div className="addons-hero-actions"><button className="ghost" disabled={busy === 'updates'} onClick={checkUpdates}><RefreshCw />檢查更新</button>{crossplaySupported && <button className="primary inline" onClick={() => setCrossplayOpen((value) => !value)}><Wifi />基岩版跨平台</button>}</div>
    </section>

    {crossplayOpen && <section className="crossplay-card"><div className="settings-title"><div><h2>Geyser＋Floodgate 一鍵安裝</h2><p>安裝與目前核心相符的官方 JAR。Bedrock 使用 UDP 連接埠，仍需在防火牆及路由器開放。</p></div><Wifi /></div>
      <div className="form-grid two"><label>Bedrock UDP 連接埠<input type="number" min="1" max="65535" value={bedrockPort} onChange={(event) => setBedrockPort(Number(event.target.value))} /></label><label className="checkbox"><input type="checkbox" checked={installFloodgate} onChange={(event) => setInstallFloodgate(event.target.checked)} />同時安裝 Floodgate，讓基岩版玩家不需 Java 版帳號</label></div>
      <div className="actions"><button className="primary inline" disabled={busy === 'crossplay'} onClick={installCrossplayNow}><Download />{busy === 'crossplay' ? '下載中…' : '安裝跨平台元件'}</button></div>
      {crossplayResult && <div className="crossplay-result"><strong>接下來請完成：</strong>{crossplayResult.status.nextSteps.map((step) => <span key={step}><Check />{step}</span>)}</div>}
    </section>}

    <section className="installed-addons"><div className="section-head compact-head installed-addons-head"><div><h2>已安裝</h2><p>{installed.entries.length} 個由 BlockPilot 管理，另有 {installed.unmanaged.length} 個手動放入的 JAR。</p></div>{showInstalledFilter && <div className="installed-addon-filter"><Search /><input value={installedFilter} onChange={(event) => setInstalledFilter(event.target.value)} placeholder="搜尋已安裝模組／插件或 JAR" />{installedFilter && <button type="button" className="icon-button" title="清除搜尋" onClick={() => setInstalledFilter('')}><X /></button>}<span>{visibleInstalledTotal} / {installedTotal}</span></div>}</div>
      <div className="installed-addon-list">
        {visibleInstalledEntries.map((entry) => { const available = updateMap.get(`${entry.source}:${entry.projectId}`); const source = entry.source === 'curseforge' ? 'curseforge' : 'modrinth'; const busyKey = `${entry.source}:${entry.projectId}`; return <article className={`installed-addon ${entry.enabled ? '' : 'disabled'} ${entry.missing ? 'missing' : ''}`} key={`${entry.source}:${entry.projectId}`}>
          <div className="addon-avatar"><Package /></div><div className="addon-main"><div><h3>{entry.title}{entry.dependency && <small>相依</small>}</h3><p>{entry.filename}</p></div><div className="addon-meta"><span>{entry.source === 'modrinth' ? 'Modrinth' : entry.source === 'curseforge' ? 'CurseForge' : 'GeyserMC'}</span><span>{entry.versionNumber}</span><span>{bytes(entry.sizeBytes)}</span>{entry.missing && <span className="warning-text">檔案遺失</span>}</div></div>
          <div className="addon-actions">{available && <button className="success" disabled={busy === busyKey} onClick={() => update(available)}><ArrowUpCircle />更新 {available.latestVersion}</button>}{(entry.source === 'modrinth' || entry.source === 'curseforge') && <button className="ghost" disabled={busy === busyKey} onClick={() => openVersions(source, entry.projectId, entry.title)}><RefreshCw />版本</button>}<button className="ghost" disabled={busy === busyKey || entry.missing || entry.source === 'geysermc'} onClick={() => toggle(source, entry.projectId, !entry.enabled)}>{entry.enabled ? <><PowerOff />停用</> : <><Power />啟用</>}</button><button className="danger" disabled={busy === busyKey || entry.source === 'geysermc'} onClick={() => remove(source, entry.projectId, entry.title)}><Trash2 />移除</button></div>
        </article>; })}
        {installedTotal === 0 && <div className="empty small-empty"><Puzzle /><h3>尚未安裝任何項目</h3><p>從下方搜尋插件及模組。</p></div>}
        {showInstalledFilter && installedFilterValue && visibleInstalledTotal === 0 && <div className="empty small-empty"><Search /><h3>沒有符合搜尋的已安裝項目</h3><p>可搜尋模組名稱、JAR 檔名、版本或來源。</p></div>}
      </div>
      {installed.unmanaged.length > 0 && <details className="unmanaged-addons" open><summary>手動放入、尚未由 BlockPilot 管理的 JAR（{installedFilterValue ? `${visibleUnmanagedEntries.length} / ` : ''}{installed.unmanaged.length}）</summary><div className="unmanaged-addon-list">{visibleUnmanagedEntries.map((entry) => { const key = `manual:${entry.relativePath}`; return <article className={`unmanaged-addon-row ${entry.enabled ? '' : 'disabled'}`} key={entry.relativePath}><div className="unmanaged-addon-info"><code>{entry.relativePath}</code><span>{bytes(entry.sizeBytes)} · {entry.enabled ? '目前啟用' : '目前停用'}</span></div><div className="addon-actions"><button className="ghost" disabled={busy === key} onClick={() => toggleManualAddon(entry.relativePath, !entry.enabled)}>{entry.enabled ? <><PowerOff />停用</> : <><Power />啟用</>}</button><button className="danger" disabled={busy === key} onClick={() => removeManualAddon(entry.relativePath, entry.filename)}><Trash2 />刪除</button></div></article>; })}{installedFilterValue && visibleUnmanagedEntries.length === 0 && <div className="unmanaged-filter-empty">沒有符合搜尋的手動 JAR。</div>}</div></details>}
    </section>

    <section className="addon-market">
      <form className="addon-browser" onSubmit={search}>
        <div className="addon-search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜尋模組及插件，例如 LuckPerms、ViaVersion、Fabric API" /><button className="primary" disabled={searching}>{searching ? '搜尋中…' : '搜尋'}</button></div>
        <div className="addon-browser-filters">
          <label>來源<select value={addonProvider} onChange={(event) => { const provider = event.target.value as AddonProvider; setAddonProvider(provider); setSearchResult(null); if (provider === 'curseforge') setProjectType('mod'); }}><option value="modrinth">Modrinth</option><option value="curseforge" disabled={!curseForgeConfigured}>CurseForge{curseForgeConfigured ? '' : '（尚未設定 API Key）'}</option></select></label>
          <label>瀏覽類型<select value={projectType} onChange={(event) => setProjectType(event.target.value as typeof projectType)}><option value="all">插件及模組</option><option value="plugin" disabled={addonProvider === 'curseforge'}>只看插件</option><option value="mod">只看模組</option></select></label>
          <label>排序<select value={sortIndex} onChange={(event) => setSortIndex(event.target.value as typeof sortIndex)}><option value="downloads">熱門下載</option><option value="updated">最近更新</option><option value="newest">最新發布</option><option value="follows">最多追蹤</option><option value="relevance">搜尋相關度</option></select></label>
          <button type="button" className="ghost" disabled={searching} onClick={() => runSearch(1)}>套用並瀏覽</button>
        </div>
      </form>
      {!searchResult && <div className="addon-discovery"><button className="ghost" onClick={() => runSearch(1)}>瀏覽熱門插件及模組</button><p>{addonProvider === 'curseforge' ? curseForgeMessage : '結果會同時符合核心 Loader 與 Minecraft 版本。'}</p></div>}
      {searchResult && <>
        <div className="addon-result-summary"><span>{translateText(`找到 ${searchResult.total.toLocaleString()} 個相容項目`)}</span><span>{translateText(`第 ${currentPage.toLocaleString()}／${totalPages.toLocaleString()} 頁`)}</span></div>
        <div className="addon-result-grid">{searchResult.results.map((project) => <article className="addon-result" key={`${project.provider}:${project.projectId}`}>
          <div className="addon-result-head">{project.iconUrl ? <img className="addon-avatar addon-icon" src={project.iconUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="addon-avatar text-avatar">{project.title.slice(0, 2).toUpperCase()}</div>}<div><h3>{project.title}</h3><span>by {project.author}</span></div></div>
          <p>{project.description}</p>
          <div className="addon-tags">{project.projectTypes.filter((type) => type === 'plugin' || type === 'mod').map((type) => <span className="type-tag" key={type}>{type === 'plugin' ? '插件' : '模組'}</span>)}{project.categories.slice(0, 3).map((category) => <span key={category}>{category}</span>)}</div>
          <div className="addon-compatibility"><span className={`server-side ${project.serverSide}`}>{serverSideLabel(project.serverSide)}</span>{searchResult.minecraftVersion && <span>MC {searchResult.minecraftVersion}</span>}<span>{searchResult.loaders.slice(0, 2).join('／')}</span></div>
          <div className="addon-result-meta"><span>{compactNumber(project.downloads)} 次下載</span><span>{new Date(project.updatedAt).toLocaleDateString(browserLocale())}</span></div>
          <div className="addon-result-actions">{project.provider === 'curseforge' && <button type="button" className="ghost" disabled={analysisLoading && analysisProject?.projectId === project.projectId} onClick={() => void openAnalysis(project.projectId, project.title)}>{analysisLoading && analysisProject?.projectId === project.projectId ? <LoaderCircle className="spin" /> : <Info />}模組分析</button>}{project.projectUrl && <button type="button" className="ghost" onClick={() => window.open(project.projectUrl!, '_blank', 'noopener,noreferrer')}>原始頁面</button>}<button className="ghost" disabled={busy === `${project.provider}:${project.projectId}`} onClick={() => openVersions(project.provider, project.projectId, project.title)}><RefreshCw />選擇版本</button><button className={project.installed ? 'ghost' : 'primary'} disabled={busy === `${project.provider}:${project.projectId}` || !project.distributionAllowed || (project.provider === 'curseforge' && !curseForgeDirectInstall)} title={!project.distributionAllowed ? '作者未允許第三方直接安裝' : project.provider === 'curseforge' && !curseForgeDirectInstall ? 'CurseForge 官方 API 尚未設定' : undefined} onClick={() => installVersion(project.provider, project.projectId, project.title, null)}>{busy === `${project.provider}:${project.projectId}` ? '安裝中…' : project.provider === 'curseforge' && !curseForgeDirectInstall ? 'API 尚未設定' : !project.distributionAllowed ? '需前往原始頁面' : project.installed ? <><Download />重新安裝最新版</> : <><Download />安裝最新版</>}</button></div>
        </article>)}</div>
        {!searchResult.results.length && <div className="empty small-empty"><Search /><h3>沒有相容結果</h3><p>可切換插件／模組類型，或改用英文名稱與較短關鍵字。</p></div>}
        {totalPages > 1 && <nav className="addon-pagination" aria-label="插件及模組瀏覽分頁"><button className="ghost" disabled={searching || currentPage <= 1} onClick={() => runSearch(currentPage - 1)}><ChevronLeft />上一頁</button><div>{pages.map((page) => <button key={page} className={page === currentPage ? 'active' : ''} disabled={searching} onClick={() => runSearch(page)}>{page}</button>)}</div><button className="ghost" disabled={searching || currentPage >= totalPages} onClick={() => runSearch(currentPage + 1)}>下一頁<ChevronRight /></button></nav>}
      </>}
    </section>

    {analysisProject && <div className="modal-backdrop" onMouseDown={() => { if (!analysisLoading) { setAnalysisProject(null); setAnalysisData(null); } }}><section className="version-dialog addon-analysis-dialog" onMouseDown={(event) => event.stopPropagation()}>
      <div className="version-dialog-head"><div><span className="eyebrow">MOD ANALYSIS</span><h2>{analysisProject.title}</h2><p>透過 CurseForge 官方 Core API 查詢 Search Mods、Get Mod、Get Mod Description、Get Mod Files 與 File dependencies；顯示基本資訊、版本／Loader、相依專案與 dedicated server 支援判斷。</p></div><button className="icon-button" disabled={analysisLoading} onClick={() => { setAnalysisProject(null); setAnalysisData(null); }} aria-label="關閉"><X /></button></div>
      {analysisLoading && <div className="loading-inline version-loading"><LoaderCircle className="spin" />正在查詢並分析模組資料…</div>}
      {!analysisLoading && analysisData && <>
        <div className="addon-analysis-summary"><div><span className={`server-side ${analysisData.serverSupport}`}>{serverSideLabel(analysisData.serverSupport)}</span><h3>{analysisData.title}</h3><small>by {analysisData.author}</small></div><p>{analysisData.basicInfo}</p></div>
        <div className="addon-analysis-grid">
          <div><span>Environment</span><strong>官方 API 未提供</strong><small>CurseForge Get Mod（Details）目前沒有 Client / Server / Client & Server 欄位。</small></div>
          <div><span>伺服器支援</span><strong>{serverSideLabel(analysisData.serverSupport)}</strong><small>{analysisData.serverSupportReason}</small></div>
          <div><span>判斷信心</span><strong>{analysisData.serverSupportConfidence === 'high' ? '高' : analysisData.serverSupportConfidence === 'medium' ? '中' : '低'}</strong><small>沒有明確證據時維持未知，不強制猜測。</small></div>
          <div><span>目前伺服器相容性</span><strong>{analysisData.targetCompatibility === 'compatible' ? '找到相容版本' : analysisData.targetCompatibility === 'no-match' ? '最近版本未命中' : '未知'}</strong><small>{analysisData.targetCompatibilityReason}</small></div>
          <div><span>資料來源</span><strong>CurseForge 官方 API</strong><small>api.curseforge.com/v1</small></div>
        </div>
        <dl className="addon-analysis-meta"><div><dt>CurseForge Project ID</dt><dd>{analysisData.projectId || '未取得'}</dd></div><div><dt>Minecraft 版本</dt><dd>{analysisData.minecraftVersions.slice(0, 12).join('、') || '未取得'}</dd></div><div><dt>Loader</dt><dd>{analysisData.loaders.join('、') || '未取得'}</dd></div><div><dt>最近檔案</dt><dd>{analysisData.latestFile?.displayName ?? '未取得'}</dd></div><div><dt>分析檔案數</dt><dd>{analysisData.filesChecked}</dd></div><div><dt>分類</dt><dd>{analysisData.categories.slice(0, 8).join('、') || '未取得'}</dd></div><div><dt>授權</dt><dd>{analysisData.license || '官方 Core API 未提供'}</dd></div><div><dt>此模組依賴的專案</dt><dd>{analysisData.dependencies.length ? analysisData.dependencies.map((item) => item.name).join('、') : '未取得／無資料'}</dd></div><div><dt>其他關聯資料</dt><dd>{analysisData.relations.length ? analysisData.relations.map((item) => `${item.name} (${item.relationType})`).join('、') : '未取得／無資料'}</dd></div><div><dt>分析時間</dt><dd>{panelDateTime(analysisData.analyzedAt)}</dd></div></dl>
        {analysisData.warnings.length > 0 && <div className="addon-analysis-warnings">{analysisData.warnings.map((warning) => <p key={warning}><AlertTriangle />{warning}</p>)}</div>}
        <div className="version-dialog-actions">{analysisData.projectUrl && <button className="ghost" onClick={() => window.open(analysisData.projectUrl!, '_blank', 'noopener,noreferrer')}>原始頁面</button>}<button className="primary" onClick={() => { setAnalysisProject(null); setAnalysisData(null); }}>完成</button></div>
      </>}
    </section></div>}

    {versionProject && <div className="modal-backdrop" onMouseDown={() => { if (!busy) { setVersionProject(null); setVersionData(null); } }}><section className="version-dialog" onMouseDown={(event) => event.stopPropagation()}>
      <div className="version-dialog-head"><div><span className="eyebrow">VERSION BROWSER</span><h2>{versionProject.title} <small>{versionProject.provider === 'curseforge' ? 'CurseForge' : 'Modrinth'}</small></h2><p>{'可安裝最新版、切換舊版或升回較新版本；只列出相容 JAR，必要前置相依會在安裝時自動處理。'}</p></div><button className="icon-button" disabled={Boolean(busy)} onClick={() => { setVersionProject(null); setVersionData(null); }} aria-label="關閉"><X /></button></div>
      {versionLoading && <div className="loading-inline version-loading"><LoaderCircle className="spin" />正在讀取相容版本…</div>}
      {!versionLoading && versionData && <>
        <div className="version-current"><span>目前安裝</span><strong>{versionData.currentVersionNumber ?? '尚未安裝'}</strong><small>Minecraft {versionData.minecraftVersion ?? '自動'} · {versionData.loaders.join('／')}</small></div>
        {versionData.versions.length ? <>
          <label className="version-select">選擇插件／模組版本<select value={selectedVersionId} onChange={(event) => setSelectedVersionId(event.target.value)}>{versionData.versions.map((version) => <option value={version.versionId} key={version.versionId}>{version.versionNumber} · {channelLabel(version.versionType)} · {relationLabel(version.relation)}{version.publishedAt ? ` · ${new Date(version.publishedAt).toLocaleDateString(browserLocale())}` : ''}</option>)}</select></label>
          {selectedVersion && <div className="version-detail"><div><span className={`version-relation ${selectedVersion.relation}`}>{relationLabel(selectedVersion.relation)}</span><h3>{selectedVersion.versionNumber}</h3><p>{selectedVersion.name}</p></div><dl><div><dt>發布日期</dt><dd>{selectedVersion.publishedAt ? new Date(selectedVersion.publishedAt).toLocaleString(browserLocale()) : '未知'}</dd></div><div><dt>通道</dt><dd>{channelLabel(selectedVersion.versionType)}</dd></div><div><dt>檔案</dt><dd>{selectedVersion.filename}</dd></div><div><dt>大小</dt><dd>{bytes(selectedVersion.sizeBytes)}</dd></div><div><dt>Minecraft</dt><dd>{selectedVersion.gameVersions.join('、')}</dd></div><div><dt>Loader</dt><dd>{selectedVersion.loaders.join('、')}</dd></div></dl></div>}
          <div className="version-stepper"><button className="ghost" disabled={selectedVersionIndex <= 0} onClick={() => setSelectedVersionId(versionData.versions[selectedVersionIndex - 1]!.versionId)}><ChevronLeft />較新版本</button><span>{selectedVersionIndex + 1}／{versionData.versions.length}</span><button className="ghost" disabled={selectedVersionIndex < 0 || selectedVersionIndex >= versionData.versions.length - 1} onClick={() => setSelectedVersionId(versionData.versions[selectedVersionIndex + 1]!.versionId)}>較舊版本<ChevronRight /></button></div>
          <div className="version-dialog-actions"><button className="ghost" disabled={Boolean(busy)} onClick={() => { setVersionProject(null); setVersionData(null); }}>取消</button><button className="primary" disabled={!selectedVersion || selectedVersion.relation === 'current' || busy === `${versionProject.provider}:${versionProject.projectId}` || (versionProject.provider === 'curseforge' && !curseForgeDirectInstall)} onClick={() => selectedVersion && installVersion(versionProject.provider, versionProject.projectId, versionProject.title, selectedVersion.versionId)}>{versionProject.provider === 'curseforge' && !curseForgeDirectInstall ? 'API 尚未設定' : busy === `${versionProject.provider}:${versionProject.projectId}` ? '安裝中…' : selectedVersion?.relation === 'current' ? '目前已是此版本' : selectedVersion?.relation === 'older' ? '降級至此版本' : versionData.currentVersionId ? '切換至此版本' : '安裝此版本'}</button></div>
        </> : <div className="empty small-empty"><AlertTriangle /><h3>沒有相容版本</h3><p>此專案目前沒有符合伺服器 Minecraft 版本與 Loader 的可安裝 JAR。</p></div>}
      </>}
    </section></div>}
  </div>;
}

function Console({ id, running }: { id: number; running: boolean }) {
  const [lines, setLines] = useState<string[]>([]);
  const [command, setCommand] = useState('');
  const [connected, setConnected] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  const [followLatest, setFollowLatest] = useState(true);
  const [autoScroll, setAutoScroll] = useState(() => localStorage.getItem('blockpilot_console_autoscroll_v2') !== 'false');
  const [color, setColor] = useState<ConsoleColor>(() => {
    const saved = localStorage.getItem('blockpilot_console_color');
    return ['colorful', 'classic', 'green', 'amber', 'blue', 'white'].includes(saved ?? '') ? saved as ConsoleColor : 'colorful';
  });
  const socketRef = useRef<WebSocket | null>(null);
  const outputRef = useRef<HTMLDivElement | null>(null);
  const historyBufferRef = useRef<string[]>([]);

  const scrollToLatest = (behavior: ScrollBehavior = 'auto') => {
    const output = outputRef.current;
    if (!output) return;
    setFollowLatest(true);
    output.scrollTo({ top: output.scrollHeight, behavior });
    // Re-apply after layout so rapid WebSocket batches and wrapped lines cannot
    // leave the viewport one frame behind the newest console entry.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const current = outputRef.current;
        if (current) current.scrollTop = current.scrollHeight;
      });
    });
  };

  const scrollToBeginning = () => {
    setFollowLatest(false);
    outputRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    setLines([]);
    setConnected(false);
    setLoadingHistory(true);
    setRunStartedAt(null);
    setFollowLatest(true);
    historyBufferRef.current = [];

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const connect = () => {
      if (disposed) return;
      const socket = new WebSocket(wsUrl(`/ws/instances/${id}/console?token=${encodeURIComponent(auth.token)}`));
      socketRef.current = socket;
      socket.onopen = () => setConnected(true);
      socket.onclose = () => {
        setConnected(false);
        if (!disposed) reconnectTimer = setTimeout(connect, 1500);
      };
      socket.onerror = () => setConnected(false);
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === 'history-start') {
          historyBufferRef.current = [];
          setLines([]);
          setRunStartedAt(typeof message.startedAt === 'number' ? message.startedAt : null);
          setLoadingHistory(true);
          setFollowLatest(true);
          return;
        }
        if (message.type === 'history-batch' && Array.isArray(message.lines)) {
          historyBufferRef.current.push(...message.lines.map((line: unknown) => cleanConsoleLine(String(line))));
          return;
        }
        if (message.type === 'history-end') {
          setLines([...historyBufferRef.current]);
          setLoadingHistory(false);
          return;
        }
        if (message.type === 'history-reset') {
          historyBufferRef.current = [];
          setLines([]);
          setRunStartedAt(typeof message.startedAt === 'number' ? message.startedAt : Date.now());
          setLoadingHistory(false);
          setFollowLatest(true);
          return;
        }
        if (message.type === 'log') setLines((old) => [...old, cleanConsoleLine(String(message.line))]);
      };
    };
    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
  }, [id]);

  useLayoutEffect(() => {
    if (!autoScroll) return;
    scrollToLatest('auto');
  }, [lines.length, loadingHistory, autoScroll]);

  const handleConsoleScroll = () => {
    const output = outputRef.current;
    if (!output) return;
    const distanceFromBottom = output.scrollHeight - output.scrollTop - output.clientHeight;
    setFollowLatest(distanceFromBottom < 36);
    // Scrolling the console never changes the auto-scroll preference. DOM growth,
    // font rendering and programmatic scrolling can all emit scroll events; only
    // the explicit Auto-scroll button may turn following on or off.
  };

  const changeColor = (value: ConsoleColor) => {
    setColor(value);
    localStorage.setItem('blockpilot_console_color', value);
  };
  const toggleAutoScroll = () => {
    const next = !autoScroll;
    setAutoScroll(next);
    localStorage.setItem('blockpilot_console_autoscroll_v2', String(next));
    if (next) requestAnimationFrame(() => scrollToLatest('auto'));
  };
  const send = (event: React.FormEvent) => {
    event.preventDefault();
    if (!command.trim()) return;
    socketRef.current?.send(JSON.stringify({ type: 'command', command }));
    setCommand('');
  };
  const sessionLabel = runStartedAt
    ? `本次啟動：${new Date(runStartedAt).toLocaleString(browserLocale())} · 完整紀錄 ${lines.length.toLocaleString(browserLocale())} 行`
    : '尚未建立本次啟動紀錄';

  return <div className={`console-card console-theme-${color}`}>
    <div className="console-toolbar">
      <span><Command />即時主控台</span>
      <div className="console-toolbar-options">
        <div className="console-history-actions">
          <button type="button" className="console-jump-button" disabled={!lines.length} onClick={scrollToBeginning}><ArrowUpCircle />回到開頭</button>
          <button type="button" className={`console-jump-button ${autoScroll ? 'active' : ''}`} onClick={toggleAutoScroll}><RefreshCw />自動捲動：{autoScroll ? '開' : '關'}</button>
          <button type="button" className={`console-jump-button ${followLatest ? 'active' : ''}`} disabled={!lines.length} onClick={() => scrollToLatest()}><ArrowDownCircle />回到最新</button>
        </div>
        <label>字體顏色<select value={color} onChange={(event) => changeColor(event.target.value as ConsoleColor)}><option value="colorful">彩色（依訊息類型）</option><option value="classic">經典淡綠</option><option value="green">終端綠</option><option value="amber">琥珀黃</option><option value="blue">冰藍</option><option value="white">純白</option></select></label>
        {/* A semantic state class gives connected and connecting messages distinct, accessible colors. */}
        <small className={`console-connection ${connected ? 'is-connected' : 'is-connecting'}`}>{connected ? (running ? 'WebSocket 已連線' : '已連線，可瀏覽上次完整紀錄') : '主控台連線中…'}</small>
      </div>
    </div>
    <div className="console-session-strip"><span>{sessionLabel}</span>{!autoScroll && <b>自動捲動已關閉，可安心查看較早紀錄</b>}</div>
    <div className="console-output" ref={outputRef} onScroll={handleConsoleScroll}>
      {lines.map((line, index) => <div className={`console-line tone-${consoleLineTone(line)}`} key={index}>{line}</div>)}
      {loadingHistory && <span className="console-muted">正在載入本次啟動的完整主控台紀錄…</span>}
      {!loadingHistory && !lines.length && <span className="console-muted">等待伺服器啟動與輸出…</span>}
    </div>
    <form className="command-form" onSubmit={send}><span>&gt;</span><input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="輸入 Minecraft 指令，例如 say Hello" disabled={!running} /><button disabled={!running}>送出</button></form>
  </div>;
}

const propertyCategoryMeta: Record<PropertyCategory, { label: string; description: string }> = {
  basic: { label: '基本資訊', description: '伺服器名稱、連接埠與狀態顯示' },
  world: { label: '世界生成', description: '世界名稱、種子、生成器與存檔方式' },
  players: { label: '玩家與規則', description: '遊戲模式、白名單、權限與玩法規則' },
  network: { label: '網路與效能', description: '視距、模擬距離、壓縮與傳輸設定' },
  security: { label: '安全性', description: '正版驗證、安全玩家資料與洗頻限制' },
  remote: { label: '遠端管理', description: 'Query、RCON、JMX 與管理協定' },
  'resource-pack': { label: '資源包', description: '伺服器資源包下載與驗證' },
  advanced: { label: '進階設定', description: 'Watchdog、方塊更新與除錯選項' },
};

function GameSettingsPanel({ id, running, notify, reloadInstance }: { id: number; running: boolean; notify: Notify; reloadInstance: () => void }) {
  const [data, setData] = useState<ServerPropertiesResponse | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [original, setOriginal] = useState<Record<string, string>>({});
  const [category, setCategory] = useState<PropertyCategory>('basic');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const result = await api<ServerPropertiesResponse>(`/api/instances/${id}/server-properties`);
      setData(result);
      setValues(result.values);
      setOriginal(result.values);
    } catch (reason: any) { notify(reason.message, 'error'); }
  };
  useEffect(() => { load(); }, [id]);

  const changed = useMemo(() => Object.fromEntries(Object.entries(values).filter(([key, value]) => original[key] !== value)), [values, original]);
  const changedCount = Object.keys(changed).length;
  const filtered = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    return (data?.definitions ?? []).filter((definition) => {
      if (!normalized && definition.category !== category) return false;
      if (!normalized) return true;
      return `${definition.key} ${definition.label} ${definition.description}`.toLowerCase().includes(normalized);
    });
  }, [data, category, search]);

  const save = async () => {
    if (!changedCount) { notify('目前沒有需要儲存的變更', 'info'); return; }
    setSaving(true);
    try {
      const result = await api<{ restartRequired: boolean; values: Record<string, string> }>(`/api/instances/${id}/server-properties`, {
        method: 'PUT', body: JSON.stringify({ values: changed }),
      });
      notify(result.restartRequired ? `已儲存 ${changedCount} 項設定，重新啟動後生效` : `已儲存 ${changedCount} 項設定`);
      await load();
      reloadInstance();
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSaving(false); }
  };

  if (!data) return <div className="settings-card"><div className="loading-inline"><LoaderCircle className="spin" />讀取 server.properties…</div></div>;
  return <div className="settings-card game-settings-card full-width-card">
    <div className="settings-title"><div><h2>server.properties 完整設定</h2><p>{data.profile.id === 'paper' || data.profile.id === 'purpur' ? <>套用 <strong>{data.profile.label}</strong> 完整描述：{data.profile.curatedDefinitionCount} 項{data.profile.definitionCount > data.profile.curatedDefinitionCount ? `，另偵測 ${data.profile.definitionCount - data.profile.curatedDefinitionCount} 項檔案新增鍵值` : ''}。</> : <>依 <strong>{data.profile.label}</strong> 實際檔案顯示：共 {data.profile.definitionCount} 項，其中 {data.profile.curatedDefinitionCount} 項有完整中文描述{data.profile.definitionCount > data.profile.curatedDefinitionCount ? `、${data.profile.definitionCount - data.profile.curatedDefinitionCount} 項由檔案動態辨識` : ''}。</>}</p></div><SlidersHorizontal /></div>
    <div className="profile-banner"><div><strong>{data.profile.label}{data.profile.minecraftVersion ? ` · Minecraft ${data.profile.minecraftVersion}` : ''}</strong><span>判定方式：{data.profile.detectedBy}</span></div><code>{data.profile.id} · {data.profile.definitionCount} properties</code></div>
    {data.profile.notes.map((note) => <div className="info-box profile-note" key={note}><Info />{note}</div>)}
    {!data.exists && <div className="warning-box">尚未找到 server.properties，第一次儲存時會自動建立。</div>}
    {running && <div className="info-box"><Info />伺服器正在運行；設定可以儲存，但大部分項目需重新啟動才會生效。</div>}
    <div className="property-toolbar">
      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜尋設定名稱、鍵值或說明…" />
      <span>{changedCount ? `${changedCount} 項尚未儲存` : '設定已同步'}</span>
    </div>
    {!search && <div className="property-categories">
      {(Object.keys(propertyCategoryMeta) as PropertyCategory[]).map((key) => <button key={key} className={category === key ? 'active' : ''} onClick={() => setCategory(key)}>
        <strong>{propertyCategoryMeta[key].label}</strong><small>{propertyCategoryMeta[key].description}</small>
      </button>)}
    </div>}
    <div className="property-section-head">
      <div><h3>{search ? '搜尋結果' : propertyCategoryMeta[category].label}</h3><p>{search ? `找到 ${filtered.length} 項設定` : propertyCategoryMeta[category].description}</p></div>
      <code>{filtered.length} properties</code>
    </div>
    <div className="property-grid">
      {filtered.map((definition) => <PropertyField key={definition.key} definition={definition} value={values[definition.key] ?? definition.defaultValue}
        present={data.presentKeys.includes(definition.key)} dirty={original[definition.key] !== values[definition.key]}
        onChange={(value) => setValues((current) => ({ ...current, [definition.key]: value }))} />)}
      {!filtered.length && <div className="empty property-empty"><SlidersHorizontal /><h3>找不到符合的設定</h3><p>嘗試使用英文鍵值，例如 rcon、view-distance 或 resource-pack。</p></div>}
    </div>
    {Object.keys(data.unmanaged).length > 0 && <details className="unmanaged-properties">
      <summary>其他未納管設定（{Object.keys(data.unmanaged).length}）</summary>
      <p>這些可能來自其他 Minecraft 版本或自訂核心，BlockPilot 儲存時不會刪除或改寫。</p>
      <div>{Object.entries(data.unmanaged).map(([key, value]) => <code key={key}>{key}={value}</code>)}</div>
    </details>}
    <div className="actions sticky-actions">
      <button className="ghost inline" onClick={() => setValues(original)} disabled={!changedCount || saving}><RotateCcw />復原未儲存變更</button>
      <button className="primary inline" onClick={save} disabled={!changedCount || saving}><Save />{saving ? '儲存中…' : `儲存設定${changedCount ? `（${changedCount}）` : ''}`}</button>
    </div>
  </div>;
}

function PropertyField({ definition, value, present, dirty, onChange }: { definition: PropertyDefinition; value: string; present: boolean; dirty: boolean; onChange: (value: string) => void }) {
  const meta = <div className="property-meta"><code>{definition.key}</code><span className={dirty ? 'dirty' : definition.source === 'file' ? 'file-source' : ''}>{dirty ? '已修改' : definition.source === 'file' ? '檔案動態偵測' : present ? '檔案內已有' : '使用預設值'}</span></div>;
  if (definition.type === 'boolean') {
    return <label className={`property-card property-boolean ${dirty ? 'dirty-card' : ''}`}>
      {meta}<div className="property-copy"><strong>{definition.label}</strong><p>{definition.description}</p>{definition.warning && <small className="property-warning">{definition.warning}</small>}</div>
      {/* 布林值使用滑動開關呈現，保留原生 checkbox 的鍵盤與螢幕閱讀器操作能力。 */}
      <input
        className="property-toggle"
        type="checkbox"
        role="switch"
        aria-label={definition.label}
        checked={value === 'true'}
        onChange={(event) => onChange(String(event.target.checked))}
      />
    </label>;
  }
  return <label className={`property-card ${dirty ? 'dirty-card' : ''}`}>
    {meta}<div className="property-copy"><strong>{definition.label}</strong><p>{definition.description}</p>{definition.warning && <small className="property-warning">{definition.warning}</small>}</div>
    {definition.type === 'select' ? <select value={value} onChange={(event) => onChange(event.target.value)}>{definition.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      : definition.type === 'textarea' ? <textarea rows={3} value={value} onChange={(event) => onChange(event.target.value)} spellCheck={false} />
        : <input type={definition.type === 'number' ? 'number' : definition.type === 'password' ? 'password' : 'text'} value={value}
          min={definition.min} max={definition.max} step={definition.step} autoComplete={definition.type === 'password' ? 'new-password' : undefined}
          onChange={(event) => onChange(event.target.value)} />}
  </label>;
}

function Files({ id, notify }: { id: number; notify: Notify }) {
  const [currentPath, setCurrentPath] = useState('.');
  const [items, setItems] = useState<FileItem[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [originalContent, setOriginalContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = async (requestedPath = currentPath) => {
    setError('');
    try {
      setItems(await api<FileItem[]>(`/api/instances/${id}/files?path=${encodeURIComponent(requestedPath)}`));
      setCurrentPath(requestedPath);
    } catch (reason: any) { setError(reason.message); }
  };
  useEffect(() => { void load('.'); }, [id]);
  const open = async (item: FileItem) => {
    if (item.directory) return load(item.path);
    try {
      const result = await api<{ content: string }>(`/api/instances/${id}/file?path=${encodeURIComponent(item.path)}`);
      setEditing(item.path); setContent(result.content); setOriginalContent(result.content);
    } catch (reason: any) { setError(reason.message); }
  };
  const closeEditor = () => {
    if (content !== originalContent && !window.confirm('此檔案還有未儲存的變更，確定關閉？')) return;
    setEditing(null);
  };
  const parent = useMemo(() => currentPath === '.' ? '.' : currentPath.split(/[\\/]/).slice(0, -1).join('/') || '.', [currentPath]);
  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await api(`/api/instances/${id}/file`, { method: 'PUT', body: JSON.stringify({ path: editing, content }) });
      setOriginalContent(content);
      setEditing(null);
      await load();
      notify('檔案內容已儲存');
    } catch (reason: any) { setError(reason.message); }
    finally { setSaving(false); }
  };
  return <div className="file-layout"><div className="file-browser"><div className="file-toolbar"><button className="ghost" disabled={currentPath === '.'} onClick={() => void load(parent)}>← 上一層</button><span className="mono">/{currentPath === '.' ? '' : currentPath}</span></div>{error && <div className="error file-error">{error}</div>}<div className="file-list">{items.map((item) => <button key={item.path} onClick={() => void open(item)}><span className="file-name">{item.directory ? '📁' : '📄'} {item.name}</span><span>{item.directory ? '資料夾' : bytes(item.size)}</span><span>{new Date(item.modifiedAt).toLocaleString()}</span></button>)}</div></div>{editing && <div className="file-editor-backdrop" onMouseDown={closeEditor}><section className="file-editor-dialog" onMouseDown={(event) => event.stopPropagation()}><div className="file-editor-head"><div><span className="eyebrow">FILE EDITOR</span><h2>{editing.split(/[\\/]/).at(-1)}</h2><p className="mono">{editing}</p></div><button className="icon-button" onClick={closeEditor} aria-label="關閉編輯器"><X /></button></div><textarea className="floating-file-editor-input" value={content} onChange={(event) => setContent(event.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={`編輯檔案：${editing}`} autoFocus /><div className="file-editor-footer"><span>{content !== originalContent ? '有尚未儲存的變更' : '內容已同步'}</span><div><button className="ghost" onClick={closeEditor} disabled={saving}>取消</button><button className="primary inline" onClick={() => void save()} disabled={saving || content === originalContent}><Save />{saving ? '儲存中…' : '儲存'}</button></div></div></section></div>}</div>;
}

function InstanceSettings({ item, reload, notify }: { item: Instance; reload: () => void; notify: Notify }) {
  const initialMinMemory = commandMemoryMb(item.command, 'Xms', Math.min(1024, item.memoryMb ?? 4096));
  const initialMaxMemory = commandMemoryMb(item.command, 'Xmx', item.memoryMb ?? 4096);
  const [form, setForm] = useState({ name: item.name, directory: item.directory, command: item.command, autoStart: Boolean(item.autoStart), coreType: item.coreType || 'auto', minecraftVersion: item.minecraftVersion ?? null, memoryMb: initialMaxMemory, inputEncoding: item.inputEncoding ?? 'utf8' as ConsoleEncoding, outputEncoding: item.outputEncoding ?? 'utf8' as ConsoleEncoding });
  const [launchMinMemoryMb, setLaunchMinMemoryMb] = useState(initialMinMemory);
  const [launchMaxMemoryMb, setLaunchMaxMemoryMb] = useState(initialMaxMemory);
  const [launchDetection, setLaunchDetection] = useState<LaunchDetection | null>(null);
  const [detectingLaunch, setDetectingLaunch] = useState(false);
  const [policy, setPolicy] = useState<BackupPolicy | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  useEffect(() => {
    const minMemory = commandMemoryMb(item.command, 'Xms', Math.min(1024, item.memoryMb ?? 4096));
    const maxMemory = commandMemoryMb(item.command, 'Xmx', item.memoryMb ?? 4096);
    setForm({ name: item.name, directory: item.directory, command: item.command, autoStart: Boolean(item.autoStart), coreType: item.coreType || 'auto', minecraftVersion: item.minecraftVersion ?? null, memoryMb: maxMemory, inputEncoding: item.inputEncoding ?? 'utf8', outputEncoding: item.outputEncoding ?? 'utf8' });
    setLaunchMinMemoryMb(minMemory); setLaunchMaxMemoryMb(maxMemory); setLaunchDetection(null);
    api<BackupPolicy>(`/api/instances/${item.id}/backup-policy`).then(setPolicy).catch((reason) => notify(reason.message, 'error'));
  }, [item.id]);

  const detectLaunch = async () => {
    setDetectingLaunch(true);
    try {
      const result = await api<LaunchDetection>('/api/minecraft/detect-launch', {
        method: 'POST', body: JSON.stringify({
          directory: form.directory, coreType: form.coreType,
          minMemoryMb: launchMinMemoryMb, maxMemoryMb: launchMaxMemoryMb,
        }),
      });
      setLaunchDetection(result);
      setForm((current) => ({
        ...current, command: result.command, coreType: result.coreType,
        minecraftVersion: result.minecraftVersion, memoryMb: result.maxMemoryMb,
      }));
      notify(`已生成 ${coreLabel(result.coreType)} 啟動指令`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setDetectingLaunch(false); }
  };

  const save = async () => {
    try { await api(`/api/instances/${item.id}`, { method: 'PUT', body: JSON.stringify(form) }); notify('實體設定已儲存'); reload(); }
    catch (reason: any) { notify(reason.message, 'error'); }
  };
  const backup = async (mode: 'complete' | 'worlds') => {
    try {
      const result = await api<BackupRecord>(`/api/instances/${item.id}/backups`, { method: 'POST', body: JSON.stringify({ mode }) });
      notify(`${mode === 'worlds' ? '世界' : '完整'}備份完成：${result.filename}（${bytes(result.sizeBytes)}）`);
    } catch (reason: any) { notify(reason.message, 'error'); }
  };
  const nextBackupLabel = !policy?.enabled ? '未啟用'
    : !item.status.running ? '伺服器運行後依排程執行'
      : policy.nextAtMs && policy.nextAtMs > Date.now() ? new Date(policy.nextAtMs).toLocaleString()
        : '已到排程時間，最多 30 秒內檢查執行';
  const savePolicy = async () => {
    if (!policy) return;
    setSavingPolicy(true);
    try {
      await api(`/api/instances/${item.id}/backup-policy`, {
        method: 'PUT', body: JSON.stringify({ enabled: policy.enabled, intervalMinutes: policy.intervalMinutes, retention: policy.retention }),
      });
      const refreshed = await api<BackupPolicy>(`/api/instances/${item.id}/backup-policy`);
      setPolicy(refreshed);
      notify(policy.enabled ? '備份排程已儲存並啟用' : '備份排程已儲存並停用');
      reload();
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSavingPolicy(false); }
  };

  return <div className="settings-stack">
    <div className="settings-card"><h2>實體設定</h2><label>名稱<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label>資料夾<input value={form.directory} onChange={(event) => { setForm({ ...form, directory: event.target.value }); setLaunchDetection(null); }} /></label><label>核心類型<select value={form.coreType} onChange={(event) => { setForm({ ...form, coreType: event.target.value }); setLaunchDetection(null); }}><option value="auto">保留目前／自動偵測</option><option value="vanilla">Vanilla</option><option value="paper">Paper</option><option value="purpur">Purpur</option><option value="fabric">Fabric</option><option value="folia">Folia</option><option value="forge">Forge</option><option value="neoforge">NeoForge</option><option value="velocity">Velocity</option><option value="modded">其他模組服</option><option value="custom">自訂核心</option></select></label><div className="form-grid two"><label>最小 RAM（MB）<input type="number" min="256" step="256" value={launchMinMemoryMb} onChange={(event) => setLaunchMinMemoryMb(Number(event.target.value))} /></label><label>最大 RAM（MB）<input type="number" min="512" step="256" value={launchMaxMemoryMb} onChange={(event) => setLaunchMaxMemoryMb(Number(event.target.value))} /></label></div><div className="form-grid two console-encoding-grid"><label>輸出編碼<select value={form.outputEncoding} onChange={(event) => setForm({ ...form, outputEncoding: event.target.value as ConsoleEncoding })}>{CONSOLE_ENCODING_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><small>解碼 Minecraft 的 stdout／stderr；主控台歷史紀錄仍統一保存為 UTF-8。</small></label><label>輸入編碼<select value={form.inputEncoding} onChange={(event) => setForm({ ...form, inputEncoding: event.target.value as ConsoleEncoding })}>{CONSOLE_ENCODING_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><small>用於面板、Discord 與停止指令寫入 Minecraft stdin。</small></label></div>{form.inputEncoding !== form.outputEncoding && <div className="info-box warning"><AlertTriangle />輸入與輸出編碼不同。這是允許的，但大多數 Minecraft 伺服器應使用相同編碼；設定錯誤可能出現亂碼或指令字元被拒絕。</div>}{form.command.match(/-D(?:file|sun\.(?:stdin|stdout|stderr))\.encoding=/i) && <div className="info-box warning"><AlertTriangle />啟動指令已包含 JVM 編碼參數，可能覆蓋此處設定；請確認兩者一致，或移除指令中的 -Dfile.encoding／-Dsun.*.encoding。</div>}<div className="info-box"><Info />UTF-16 在主控台管線中採 UTF-16LE（不重複寫入 BOM）。非 UTF-8 選項只負責面板與程序管線轉碼，模組包或啟動器本身也必須使用相同編碼；修改後需重新啟動伺服器。</div><div className="command-generator-head"><div><strong>啟動指令</strong><small>依資料夾中的 JAR、Forge／NeoForge arguments file 或啟動腳本重新生成。</small></div><button type="button" className="ghost inline" onClick={detectLaunch} disabled={detectingLaunch || item.status.running}><RefreshCw className={detectingLaunch ? 'spin' : ''} />{detectingLaunch ? '偵測中…' : '自動偵測生成'}</button></div><label><textarea rows={4} value={form.command} onChange={(event) => setForm({ ...form, command: event.target.value })} /></label>{item.status.running && <div className="info-box"><Info />請先停止伺服器，才能重新生成及儲存啟動指令。</div>}{launchDetection && <div className={`launch-detection ${launchDetection.confidence}`}><div><strong>{coreLabel(launchDetection.coreType)} · {launchDetection.entrypoint}</strong><small>{confidenceLabel(launchDetection.confidence)} · Java {launchDetection.java.major}{launchDetection.minecraftVersion ? ` · Minecraft ${launchDetection.minecraftVersion}` : ''}</small></div>{launchDetection.evidence.map((entry) => <span key={entry}>{entry}</span>)}{launchDetection.warnings.map((entry) => <span className="warning-text" key={entry}>{entry}</span>)}{launchDetection.alternatives.length > 0 && <details><summary>其他候選啟動方式</summary>{launchDetection.alternatives.map((alternative) => <button type="button" className="launch-alternative" key={`${alternative.entrypoint}-${alternative.command}`} onClick={() => setForm({ ...form, command: alternative.command, coreType: alternative.coreType })}><b>{coreLabel(alternative.coreType)}</b><code>{alternative.command}</code></button>)}</details>}</div>}<label className="checkbox"><input type="checkbox" checked={form.autoStart} onChange={(event) => setForm({ ...form, autoStart: event.target.checked })} />面板啟動時自動開服</label><div className="actions"><button className="ghost" onClick={() => backup('worlds')}><Archive />立即備份地圖</button><button className="ghost" onClick={() => backup('complete')}><Archive />完整備份</button><button className="primary inline" onClick={save}><Save />儲存設定</button></div></div>
    <div className="settings-card backup-policy-card"><div className="settings-title"><div><h2>定時世界備份</h2><p>只在 Minecraft Java 伺服器運行時，先執行 save-all flush，再壓縮世界資料夾。</p></div><Archive /></div>
      {!policy ? <div className="loading-inline"><LoaderCircle className="spin" />讀取備份排程…</div> : <>
        <label className="backup-policy-toggle"><input type="checkbox" checked={policy.enabled} onChange={(event) => setPolicy({ ...policy, enabled: event.target.checked })} /><span><strong>啟用運行中自動備份地圖</strong><small>伺服器停止時會略過，不會為了備份自動開服。</small></span></label>
        <div className="form-grid two"><label>備份間隔<select value={policy.intervalMinutes} onChange={(event) => setPolicy({ ...policy, intervalMinutes: Number(event.target.value) })}><option value="15">每 15 分鐘</option><option value="30">每 30 分鐘</option><option value="60">每 1 小時</option><option value="120">每 2 小時</option><option value="360">每 6 小時</option><option value="720">每 12 小時</option><option value="1440">每天</option><option value="10080">每週</option></select></label><label>保留份數<input type="number" min="1" max="100" value={policy.retention} onChange={(event) => setPolicy({ ...policy, retention: Number(event.target.value) })} /></label></div>
        <div className="policy-summary"><span>備份內容：<b>僅世界／地圖資料夾</b></span><span>執行條件：<b>伺服器運行中</b></span><span>下次預計：<b>{nextBackupLabel}</b></span><span>最近完成：<b>{policy.lastAtMs ? new Date(policy.lastAtMs).toLocaleString() : '尚無'}</b></span></div>
        <div className="actions"><button className="primary inline" onClick={savePolicy} disabled={savingPolicy}><Save />{savingPolicy ? '儲存中…' : '儲存備份排程'}</button></div>
      </>}
    </div>
  </div>;
}

const DISCORD_SECRET_MASK = '••••••••••••••••';

type DiscordDraft = DiscordIntegrationSettings & {
  webhookUrl: string;
  webhookDirty: boolean;
  clearWebhook: boolean;
  showWebhook: boolean;
  botToken: string;
  botTokenDirty: boolean;
  clearBotToken: boolean;
  showBotToken: boolean;
};

/** Discord integration page for Webhook notifications, bidirectional chat, and restricted remote commands. */
function DiscordTvPage({ notify }: { notify: Notify }) {
  const [rows, setRows] = useState<DiscordDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [testingWebhookId, setTestingWebhookId] = useState<number | null>(null);
  const [testingBotId, setTestingBotId] = useState<number | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [checkingTpsId, setCheckingTpsId] = useState<number | null>(null);
  const [analyzingCommandsId, setAnalyzingCommandsId] = useState<number | null>(null);
  const [revealingSecretKey, setRevealingSecretKey] = useState<string | null>(null);
  const [tpsResults, setTpsResults] = useState<Record<number, DiscordTpsResult>>({});
  const [expandedInstanceIds, setExpandedInstanceIds] = useState<Set<number>>(() => new Set());

  const toDraft = (entry: DiscordIntegrationSettings): DiscordDraft => ({
    ...entry,
    // Normal settings reads only return a fixed mask. The eye button performs an explicit,
    // administrator-only reveal request and keeps the plaintext in browser memory for this page.
    webhookUrl: entry.configured ? DISCORD_SECRET_MASK : '',
    webhookDirty: false,
    clearWebhook: false,
    showWebhook: false,
    botToken: entry.botConfigured ? DISCORD_SECRET_MASK : '',
    botTokenDirty: false,
    clearBotToken: false,
    showBotToken: false,
  });

  const load = async () => {
    setLoading(true);
    try {
      const result = await api<DiscordIntegrationResponse>('/api/discord');
      setRows(result.integrations.map(toDraft));
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const updateRow = (id: number, patch: Partial<DiscordDraft>) => {
    setRows((current) => current.map((row) => row.instanceId === id ? { ...row, ...patch } : row));
  };

  const toggleDiscordSecret = async (draft: DiscordDraft, field: 'webhookUrl' | 'botToken') => {
    const isWebhook = field === 'webhookUrl';
    const showKey = isWebhook ? 'showWebhook' : 'showBotToken';
    const isShown = isWebhook ? draft.showWebhook : draft.showBotToken;
    const currentValue = isWebhook ? draft.webhookUrl : draft.botToken;
    const isConfigured = isWebhook ? draft.configured : draft.botConfigured;
    const pendingClear = isWebhook ? draft.clearWebhook : draft.clearBotToken;

    if (isShown) {
      updateRow(draft.instanceId, { [showKey]: false } as Partial<DiscordDraft>);
      return;
    }

    // Unsaved or already-revealed text can be shown locally without another API request.
    if (currentValue !== DISCORD_SECRET_MASK || !isConfigured || pendingClear) {
      updateRow(draft.instanceId, { [showKey]: true } as Partial<DiscordDraft>);
      return;
    }

    const requestKey = `${draft.instanceId}:${field}`;
    setRevealingSecretKey(requestKey);
    try {
      const result = await api<DiscordSecretRevealResponse>(`/api/discord/${draft.instanceId}/reveal-secret`, {
        method: 'POST',
        body: JSON.stringify({ field }),
      });
      if (result.field !== field || !result.value) throw new Error('Discord 機密資料回應格式不正確');
      updateRow(draft.instanceId, isWebhook
        ? { webhookUrl: result.value, webhookDirty: false, showWebhook: true }
        : { botToken: result.value, botTokenDirty: false, showBotToken: true });
    } catch (reason: any) {
      notify(reason.message || 'Discord 機密資料顯示失敗', 'error');
    } finally {
      setRevealingSecretKey(null);
    }
  };

  const saveRow = async (draft: DiscordDraft, silent = false): Promise<DiscordDraft | null> => {
    setSavingId(draft.instanceId);
    try {
      const result = await api<DiscordIntegrationSettings>(`/api/discord/${draft.instanceId}`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: draft.enabled,
          webhookUrl: draft.webhookDirty ? draft.webhookUrl.trim() || undefined : undefined,
          clearWebhook: draft.clearWebhook,
          displayName: draft.displayName,
          notifyServerStatus: draft.notifyServerStatus,
          notifyPlayerJoinLeave: draft.notifyPlayerJoinLeave,
          notifyPlayerChat: draft.notifyPlayerChat,
          notifyWarnings: draft.notifyWarnings,
          botEnabled: draft.botEnabled,
          botToken: draft.botTokenDirty ? draft.botToken.trim() || undefined : undefined,
          clearBotToken: draft.clearBotToken,
          botGuildId: draft.botGuildId,
          botChannelId: draft.botChannelId,
          relayDiscordToMinecraft: draft.relayDiscordToMinecraft,
          allowRemoteCommands: draft.allowRemoteCommands,
          commandPrefix: draft.commandPrefix,
          playerRoleIds: draft.playerRoleIds,
          adminRoleIds: draft.adminRoleIds,
          allowedUserIds: draft.allowedUserIds,
          enabledCommands: draft.enabledCommands,
          playerCommands: draft.playerCommands,
          channelTopicEnabled: draft.channelTopicEnabled,
          channelTopicIntervalSeconds: draft.channelTopicIntervalSeconds,
        }),
      });
      const next = toDraft(result);
      setRows((current) => current.map((row) => row.instanceId === draft.instanceId ? next : row));
      if (!silent) notify(`「${result.instanceName}」Discord 設定已儲存`);
      return next;
    } catch (reason: any) {
      notify(reason.message, 'error');
      return null;
    } finally { setSavingId(null); }
  };

  const testWebhook = async (draft: DiscordDraft) => {
    setTestingWebhookId(draft.instanceId);
    try {
      const target = await saveRow(draft, true);
      if (!target) return;
      if (!target.configured) return notify('請先填入並儲存 Discord Webhook URL', 'warning');
      await api<{ ok: true }>(`/api/discord/${draft.instanceId}/test-webhook`, { method: 'POST' });
      notify(`「${draft.instanceName}」Discord Webhook 測試訊息已送出`);
      await load();
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setTestingWebhookId(null); }
  };

  const testBot = async (draft: DiscordDraft) => {
    setTestingBotId(draft.instanceId);
    try {
      const target = await saveRow(draft, true);
      if (!target) return;
      if (!target.botConfigured) return notify('請先填入並儲存 Discord Bot Token', 'warning');
      if (!target.botChannelId) return notify('請先填入 Discord 頻道 ID', 'warning');
      await api<{ ok: true }>(`/api/discord/${draft.instanceId}/test-bot`, { method: 'POST' });
      notify(`「${draft.instanceName}」Discord Bot 測試訊息已送出`);
      await load();
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setTestingBotId(null); }
  };

  const checkTps = async (draft: DiscordDraft) => {
    setCheckingTpsId(draft.instanceId);
    try {
      const result = await api<DiscordTpsResult>(`/api/discord/${draft.instanceId}/tps`, { method: 'POST' });
      setTpsResults((current) => ({ ...current, [draft.instanceId]: result }));
      if (!result.running) notify(`「${draft.instanceName}」目前未運行`, 'warning');
      else if (!result.supported) notify(`「${draft.instanceName}」目前無可用的 TPS 指令`, 'warning');
      else notify(`「${draft.instanceName}」TPS 查詢完成`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setCheckingTpsId(null); }
  };

  const analyzeCommands = async (draft: DiscordDraft) => {
    setAnalyzingCommandsId(draft.instanceId);
    try {
      const result = await api<DiscordIntegrationSettings>(`/api/discord/${draft.instanceId}/analyze-commands`, { method: 'POST' });
      const available = new Set(result.commandAnalysis.commands.filter((entry) => entry.available).map((entry) => entry.key));
      const selected = draft.enabledCommands.filter((key) => available.has(key));
      const selectedSet = new Set(selected.length ? selected : result.enabledCommands);
      const playerSelected = draft.playerCommands.filter((key) => available.has(key) && selectedSet.has(key));
      updateRow(draft.instanceId, {
        commandAnalysis: result.commandAnalysis,
        serverSoftware: result.serverSoftware,
        serverSoftwareLabel: result.serverSoftwareLabel,
        serverSoftwareDetectedBy: result.serverSoftwareDetectedBy,
        tpsSupported: result.tpsSupported,
        tpsCommand: result.tpsCommand,
        enabledCommands: selected.length ? selected : result.enabledCommands,
        playerCommands: playerSelected,
      });
      const dynamicCount = result.commandAnalysis.commands.filter((entry) => entry.dynamic).length;
      notify(dynamicCount ? `「${draft.instanceName}」已分析全部指令，包含 ${dynamicCount} 個模組／插件指令` : `「${draft.instanceName}」指令分析完成；開服後可再偵測模組／插件 help 指令`);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setAnalyzingCommandsId(null); }
  };

  const toggleDiscordCommand = (draft: DiscordDraft, key: DiscordCommandKey, checked: boolean) => {
    const next = checked
      ? [...new Set([...draft.enabledCommands, key])]
      : draft.enabledCommands.filter((entry) => entry !== key);
    const playerCommands = checked ? draft.playerCommands : draft.playerCommands.filter((entry) => entry !== key);
    updateRow(draft.instanceId, { enabledCommands: next, playerCommands, ...(next.length ? {} : { allowRemoteCommands: false }) });
  };

  const togglePlayerDiscordCommand = (draft: DiscordDraft, key: DiscordCommandKey, checked: boolean) => {
    const enabledCommands = checked ? [...new Set([...draft.enabledCommands, key])] : draft.enabledCommands;
    const playerCommands = checked
      ? [...new Set([...draft.playerCommands, key])]
      : draft.playerCommands.filter((entry) => entry !== key);
    updateRow(draft.instanceId, { enabledCommands, playerCommands });
  };

  const applyRecommendedCommands = (draft: DiscordDraft) => {
    const enabledCommands = draft.commandAnalysis.commands.filter((entry) => entry.available && entry.recommended).map((entry) => entry.key);
    const playerCommands = draft.commandAnalysis.commands.filter((entry) => entry.available && entry.recommended && entry.risk === 'read-only').map((entry) => entry.key);
    updateRow(draft.instanceId, { enabledCommands, playerCommands });
  };

  const reconnect = async () => {
    setReconnecting(true);
    try {
      await api<{ ok: true }>('/api/discord/reconnect', { method: 'POST' });
      notify('Discord Gateway 已重新連線');
      window.setTimeout(() => void load(), 1800);
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setReconnecting(false); }
  };

  const toggleInstancePanel = (instanceId: number) => {
    setExpandedInstanceIds((current) => {
      const next = new Set(current);
      if (next.has(instanceId)) next.delete(instanceId);
      else next.add(instanceId);
      return next;
    });
  };

  const expandAllInstances = () => setExpandedInstanceIds(new Set(rows.map((row) => row.instanceId)));
  const collapseAllInstances = () => setExpandedInstanceIds(new Set());

  const botStateLabel = (row: DiscordDraft) => {
    if (!row.botEnabled) return 'Bot 已停用';
    if (row.botState === 'connected') return row.botUserTag ? `已連線：${row.botUserTag}` : 'Bot 已連線';
    if (row.botState === 'connecting') return 'Bot 連線中';
    if (row.botState === 'error') return 'Bot 連線錯誤';
    return 'Bot 尚未連線';
  };

  if (loading) return <div className="dashboard-loading"><LoaderCircle className="spin" /><span>正在讀取 Discord 整合設定…</span></div>;

  return <>
    <header><div><span className="eyebrow">DISCORD INTEGRATION</span><h1>Discord 整合</h1><p>保留 Minecraft → Discord 通知，並新增 Discord → Minecraft 聊天與受限管理指令。</p></div><div className="actions"><button type="button" className="ghost inline" onClick={expandAllInstances}><ChevronDown />全部開啟</button><button type="button" className="ghost inline" onClick={collapseAllInstances}><ChevronRight />全部關閉</button><button type="button" className="ghost inline" disabled={reconnecting} onClick={() => void reconnect()}>{reconnecting ? <LoaderCircle className="spin" /> : <Wifi />}{reconnecting ? '重新連線中…' : '重新連線 Bot'}</button><button type="button" className="ghost inline" onClick={() => void load()}><RefreshCw />重新整理</button></div></header>

    <section className="discord-banner">
      <div className="discord-mark"><MessageCircle /></div>
      <div><span>DISCORD INTEGRATION</span><h2>Discord Bot 雙向橋接</h2><p>Bot Token 只會加密保存在 API 後端。Discord → Minecraft 訊息會使用 tellraw 廣播；遠端管理指令必須通過使用者 ID 或身分組 ID 白名單。</p></div>
    </section>

    <div className="info-box discord-intent-note"><Info /><span><strong>Discord Developer Portal 必須啟用 Message Content Intent。</strong><br />Bot 在目標頻道至少需要 View Channel、Send Messages 權限；自動更新頻道主題還需要 Manage Channels。複製 ID 前，請先在 Discord 開啟開發者模式。</span></div>

    {!rows.length && <div className="empty"><Server /><h3>尚未建立 Minecraft 伺服器</h3><p>先建立或匯入伺服器，才可為個別實體設定 Discord 頻道。</p></div>}

    <div className="discord-grid">
      {rows.map((row) => {
        const webhookRevealKey = `${row.instanceId}:webhookUrl`;
        const botRevealKey = `${row.instanceId}:botToken`;
        const busy = savingId === row.instanceId || testingWebhookId === row.instanceId || testingBotId === row.instanceId;
        const tpsResult = tpsResults[row.instanceId];
        const botReadyClass = row.botState === 'connected' ? 'ready' : row.botState === 'error' ? 'error' : 'pending';
        const expanded = expandedInstanceIds.has(row.instanceId);
        return <section className={`settings-card discord-card ${expanded ? 'expanded' : 'collapsed'}`} key={row.instanceId}>
          <div className="discord-card-head">
            <div><span className="eyebrow">INSTANCE #{row.instanceId}</span><h2 data-i18n-skip>{row.instanceName}</h2><p>{expanded ? '設定已開啟，可編輯 Webhook、Bot 與指令。' : '設定已收合，避免多個伺服器同時展開造成畫面混亂。'}</p></div>
            <div className="discord-instance-controls"><div className="discord-badges"><span className={row.configured && !row.clearWebhook ? 'ready' : 'pending'}>{row.clearWebhook ? '等待清除 Webhook' : row.configured ? 'Webhook 已設定' : '尚未設定 Webhook'}</span><span className={botReadyClass}>{botStateLabel(row)}</span><span>v1.0.5</span></div><button type="button" className="ghost inline discord-instance-toggle" aria-expanded={expanded} onClick={() => toggleInstancePanel(row.instanceId)}>{expanded ? <ChevronDown /> : <ChevronRight />}{expanded ? '關閉設定' : '開啟設定'}</button></div>
          </div>

          {expanded && <>
          <div className="discord-section">
            <div className="discord-section-title"><div><span>PHASE 1</span><h3>Minecraft → Discord Webhook 通知</h3><p>伺服器狀態、玩家進出、聊天與錯誤摘要。</p></div><Send /></div>
            <label className="discord-master-toggle"><input type="checkbox" checked={row.enabled} onChange={(event) => updateRow(row.instanceId, { enabled: event.target.checked })} /><span><strong>啟用 Webhook 事件通知</strong><small>只有啟用且 Webhook 已儲存時才會傳送事件。</small></span></label>
            <div className="discord-form">
              <label>Discord Webhook URL<div className="secret-input"><input data-i18n-skip type={row.showWebhook ? 'text' : 'password'} autoComplete="off" value={row.webhookUrl} placeholder={row.clearWebhook ? '儲存後將清除 Webhook' : 'https://discord.com/api/webhooks/...'} onFocus={(event) => { if (row.webhookUrl === DISCORD_SECRET_MASK) event.currentTarget.select(); }} onChange={(event) => updateRow(row.instanceId, { webhookUrl: event.target.value, webhookDirty: true, clearWebhook: false })} /><button type="button" className="ghost icon-button" disabled={revealingSecretKey === webhookRevealKey} aria-label={row.showWebhook ? '隱藏 Webhook URL' : '顯示 Webhook URL'} onClick={() => void toggleDiscordSecret(row, 'webhookUrl')}>{revealingSecretKey === webhookRevealKey ? <LoaderCircle className="spin" /> : row.showWebhook ? <EyeOff /> : <Eye />}</button></div><small>{row.configured && !row.clearWebhook ? '已安全儲存並隱藏；按眼睛可由管理員顯示，或直接覆蓋此欄位更換。' : '用於 Minecraft → Discord 單向事件通知。'}</small></label>
              <label>Discord 顯示名稱<input value={row.displayName} maxLength={80} onChange={(event) => updateRow(row.instanceId, { displayName: event.target.value })} /></label>
            </div>
            <div className="discord-event-grid">
              <label><input type="checkbox" checked={row.notifyServerStatus} onChange={(event) => updateRow(row.instanceId, { notifyServerStatus: event.target.checked })} /><span><strong>伺服器狀態</strong><small>啟動、完成啟動、停止與異常結束</small></span></label>
              <label><input type="checkbox" checked={row.notifyPlayerJoinLeave} onChange={(event) => updateRow(row.instanceId, { notifyPlayerJoinLeave: event.target.checked })} /><span><strong>玩家加入／離開</strong><small>辨識 Vanilla、Paper 等常見主控台格式</small></span></label>
              <label><input type="checkbox" checked={row.notifyPlayerChat} onChange={(event) => updateRow(row.instanceId, { notifyPlayerChat: event.target.checked })} /><span><strong>玩家聊天</strong><small>將 &lt;玩家&gt; 訊息同步至 Discord</small></span></label>
              <label><input type="checkbox" checked={row.notifyWarnings} onChange={(event) => updateRow(row.instanceId, { notifyWarnings: event.target.checked })} /><span><strong>警告與錯誤</strong><small>可能較頻繁，預設關閉以避免洗版</small></span></label>
            </div>
            <div className="actions discord-actions"><button type="button" className="ghost danger-soft" disabled={busy || (!row.configured && !row.webhookUrl)} onClick={() => updateRow(row.instanceId, { clearWebhook: true, webhookUrl: '', webhookDirty: false, showWebhook: false, enabled: false })}><Trash2 />清除 Webhook</button><button type="button" className="ghost inline" disabled={busy || (!row.configured && !row.webhookUrl.trim()) || row.clearWebhook} onClick={() => void testWebhook(row)}>{testingWebhookId === row.instanceId ? <LoaderCircle className="spin" /> : <Send />}{testingWebhookId === row.instanceId ? '傳送中…' : '測試 Webhook'}</button></div>
          </div>

          <div className="discord-section bot-section">
            <div className="discord-section-title"><div><span>PHASE 2</span><h3>Discord Bot 雙向聊天與管理</h3><p>同一個 Bot Token 可用於多台實體；後端會共用單一 Gateway 連線，避免重複接收訊息。</p></div><MessageCircle /></div>
            <label className="discord-master-toggle"><input type="checkbox" checked={row.botEnabled} onChange={(event) => updateRow(row.instanceId, { botEnabled: event.target.checked, relayDiscordToMinecraft: event.target.checked ? row.relayDiscordToMinecraft : false, allowRemoteCommands: event.target.checked ? row.allowRemoteCommands : false, channelTopicEnabled: event.target.checked ? row.channelTopicEnabled : false })} /><span><strong>啟用 Discord Bot</strong><small>需要 Bot Token 與頻道 ID；接收訊息需啟用 Message Content Intent。</small></span></label>
            <div className="discord-bot-form">
              <label className="wide">Discord Bot Token<div className="secret-input"><input data-i18n-skip type={row.showBotToken ? 'text' : 'password'} autoComplete="new-password" value={row.botToken} placeholder={row.clearBotToken ? '儲存後將清除 Bot Token' : 'Paste bot token'} onFocus={(event) => { if (row.botToken === DISCORD_SECRET_MASK) event.currentTarget.select(); }} onChange={(event) => updateRow(row.instanceId, { botToken: event.target.value, botTokenDirty: true, clearBotToken: false })} /><button type="button" className="ghost icon-button" disabled={revealingSecretKey === botRevealKey} aria-label={row.showBotToken ? '隱藏 Bot Token' : '顯示 Bot Token'} onClick={() => void toggleDiscordSecret(row, 'botToken')}>{revealingSecretKey === botRevealKey ? <LoaderCircle className="spin" /> : row.showBotToken ? <EyeOff /> : <Eye />}</button></div><small>{row.botConfigured && !row.clearBotToken ? '已安全儲存並隱藏；按眼睛可由管理員顯示，或直接覆蓋此欄位更換。' : '請勿貼入 Client Secret 或 Public Key；此欄位只接受 Bot Token。'}</small></label>
              <label>Discord 伺服器 ID<input data-i18n-skip inputMode="numeric" value={row.botGuildId} placeholder="可留白；建議填入" onChange={(event) => updateRow(row.instanceId, { botGuildId: event.target.value.replace(/\D/g, '') })} /></label>
              <label>Discord 頻道 ID<input data-i18n-skip inputMode="numeric" value={row.botChannelId} placeholder="必填" onChange={(event) => updateRow(row.instanceId, { botChannelId: event.target.value.replace(/\D/g, '') })} /></label>
            </div>

            <div className="discord-event-grid">
              <label><input type="checkbox" checked={row.relayDiscordToMinecraft} disabled={!row.botEnabled} onChange={(event) => updateRow(row.instanceId, { relayDiscordToMinecraft: event.target.checked })} /><span><strong>Discord → Minecraft 聊天</strong><small>將指定頻道的一般訊息以 tellraw 廣播至遊戲</small></span></label>
              <label><input type="checkbox" checked={row.allowRemoteCommands} disabled={!row.botEnabled} onChange={(event) => updateRow(row.instanceId, { allowRemoteCommands: event.target.checked })} /><span><strong>允許遠端管理指令</strong><small>可分玩家身分組、管理員身分組與單獨允許使用者，預設關閉</small></span></label>
            </div>

            <div className="discord-topic-settings">
              <label className="discord-topic-toggle"><input type="checkbox" checked={row.channelTopicEnabled} disabled={!row.botEnabled} onChange={(event) => updateRow(row.instanceId, { channelTopicEnabled: event.target.checked })} /><span><strong>自動更新 Discord 頻道主題</strong><small>顯示 Minecraft 伺服器開啟狀態、核心類型與運作時間。</small></span></label>
              <label>主題更新間隔<select value={row.channelTopicIntervalSeconds} disabled={!row.botEnabled || !row.channelTopicEnabled} onChange={(event) => updateRow(row.instanceId, { channelTopicIntervalSeconds: Number(event.target.value) as 15 | 30 | 60 })}><option value="15">每 15 秒更新</option><option value="30">每 30 秒更新</option><option value="60">每 60 秒更新</option></select><small>Bot 需要「管理頻道」權限；啟用後會覆寫指定頻道目前的主題。</small></label>
            </div>

            {row.channelTopicEnabled && (row.channelTopicLastError || row.channelTopicLastUpdatedAt) && <div className={`discord-delivery-state ${row.channelTopicLastError ? 'error' : 'success'}`}>{row.channelTopicLastError ? <AlertTriangle /> : <Check />}<div><strong>{row.channelTopicLastError ? '最近一次頻道主題更新失敗' : '最近一次頻道主題更新成功'}</strong><small data-i18n-skip>{row.channelTopicLastError ?? (row.channelTopicLastUpdatedAt ? panelDateTime(row.channelTopicLastUpdatedAt) : '')}</small></div></div>}

            <div className="discord-command-analyzer">
              <div className="discord-command-analyzer-head">
                <div><span>COMMAND ANALYSIS</span><h4>Minecraft 全部指令偵測與 Discord 權限</h4><p>先分析核心、啟動檔與模組包；伺服器運行時再逐頁讀取 help，加入插件與模組實際註冊的指令。只有清單中勾選的指令能從 Discord 執行。</p></div>
                <button type="button" className="ghost inline" disabled={analyzingCommandsId === row.instanceId} onClick={() => void analyzeCommands(row)}>{analyzingCommandsId === row.instanceId ? <LoaderCircle className="spin" /> : <RefreshCw />}{analyzingCommandsId === row.instanceId ? '分析中…' : '偵測全部指令'}</button>
              </div>
              <div className="discord-command-summary">
                <span><small>偵測核心</small><strong data-i18n-skip>{row.commandAnalysis.softwareLabel}</strong></span>
                <span><small>可用指令</small><strong>{row.commandAnalysis.commands.filter((entry) => entry.available).length}／{row.commandAnalysis.commands.length}</strong></span>
                <span><small>管理員可用</small><strong>{row.enabledCommands.length}</strong></span>
                <span><small>玩家可用</small><strong>{row.playerCommands.length}</strong></span>
                <span><small>運行中分析時間</small><strong data-i18n-skip>{row.commandAnalysisAt ? panelDateTime(row.commandAnalysisAt) : '尚未執行'}</strong></span>
              </div>
              <div className="discord-command-evidence">{row.commandAnalysis.evidence.map((entry) => <span key={entry}><Check />{entry}</span>)}</div>
              <div className="actions discord-command-selection-actions">
                <button type="button" className="ghost inline" onClick={() => applyRecommendedCommands(row)}><ShieldCheck />套用安全建議</button>
                <button type="button" className="ghost inline" onClick={() => updateRow(row.instanceId, { playerCommands: [] })}><UserRound />清除玩家權限</button>
                <button type="button" className="ghost inline" onClick={() => updateRow(row.instanceId, { enabledCommands: [], playerCommands: [], allowRemoteCommands: false })}><XCircle />取消全部指令</button>
              </div>
              <div className="discord-command-catalog">
                {row.commandAnalysis.commands.map((entry) => {
                  const selected = row.enabledCommands.includes(entry.key);
                  const playerSelected = row.playerCommands.includes(entry.key);
                  const riskLabel = entry.risk === 'read-only' ? '唯讀' : entry.risk === 'server-control' ? '伺服器控制' : entry.risk === 'world-control' ? '世界控制' : '玩家控制';
                  const categoryLabel = entry.category === 'panel-query' ? '面板查詢' : entry.category === 'panel-control' ? '面板控制' : 'Minecraft 主控台';
                  return <div className={`discord-command-option ${entry.available ? '' : 'unavailable'} ${selected ? 'selected' : ''} ${playerSelected ? 'player-selected' : ''}`} key={entry.key}>
                    <div className="discord-command-permission-toggles">
                      <label className="discord-permission-switch">
                        <input type="checkbox" role="switch" aria-label={`${entry.label} 管理員可用`} checked={selected} disabled={!entry.available} onChange={(event) => toggleDiscordCommand(row, entry.key, event.target.checked)} />
                        <span className="discord-permission-switch-track" aria-hidden="true"><span /></span>
                        <span className="discord-permission-switch-label">管理員可用</span>
                      </label>
                      <label className="discord-permission-switch">
                        <input type="checkbox" role="switch" aria-label={`${entry.label} 玩家可用`} checked={playerSelected} disabled={!entry.available || !selected} onChange={(event) => togglePlayerDiscordCommand(row, entry.key, event.target.checked)} />
                        <span className="discord-permission-switch-track" aria-hidden="true"><span /></span>
                        <span className="discord-permission-switch-label">玩家可用</span>
                      </label>
                    </div>
                    <span className="discord-command-option-body">
                      <span className="discord-command-option-title"><strong>{entry.label}</strong><code data-i18n-skip>{row.commandPrefix} {entry.usage}</code></span>
                      <small>{entry.description}</small>
                      <span className="discord-command-option-meta"><em>{categoryLabel}</em><em className={`risk-${entry.risk}`}>{riskLabel}</em>{entry.dynamic && <em>模組／插件偵測</em>}{entry.requiresRunning && <em>需伺服器運行</em>}</span>
                      <span className="discord-command-reason">{entry.available ? <Check /> : <AlertTriangle />}<span>{entry.reason}{entry.detectedCommand ? `（${entry.detectedCommand}）` : ''}</span></span>
                    </span>
                  </div>;
                })}
              </div>
              <div className="info-box"><Info /><span><strong>權限規則：</strong>管理員權限身分組與單獨允許使用者可使用所有「管理員可用」指令；玩家權限身分組只能使用另外勾選為「玩家可用」的指令。動態偵測指令仍需管理員明確啟用。</span></div>
            </div>

            <div className="discord-command-form discord-permission-form">
              <label>指令前綴<input data-i18n-skip value={row.commandPrefix} maxLength={12} placeholder="!bp" onChange={(event) => updateRow(row.instanceId, { commandPrefix: event.target.value })} /><small>help 會依呼叫者權限，只列出目前可以使用的指令。</small></label>
              <label>玩家權限身分組<input data-i18n-skip value={row.playerRoleIds} placeholder="多個 Discord Role ID 以逗號分隔" onChange={(event) => updateRow(row.instanceId, { playerRoleIds: event.target.value })} /><small>這些身分組只能使用上方另外勾選為「玩家可用」的指令。</small></label>
              <label>管理員權限身分組<input data-i18n-skip value={row.adminRoleIds} placeholder="多個 Discord Role ID 以逗號分隔" onChange={(event) => updateRow(row.instanceId, { adminRoleIds: event.target.value })} /><small>這些身分組可使用所有已勾選「管理員可用」的指令。</small></label>
              <label>單獨允許使用者<input data-i18n-skip value={row.allowedUserIds} placeholder="多個 Discord User ID 以逗號分隔" onChange={(event) => updateRow(row.instanceId, { allowedUserIds: event.target.value })} /><small>單獨指定的使用者視為管理員權限，可使用所有已啟用指令。</small></label>
            </div>

            <div className="discord-runtime-card">
              <div className="discord-runtime-head"><div><span>SERVER RUNTIME</span><h4>伺服器核心與 TPS</h4><p>依實體資料夾中的啟動檔、JAR、Forge／NeoForge libraries 與 spark 檔案偵測。</p></div><Gauge /></div>
              <div className="discord-runtime-grid">
                <div><small>偵測到的核心</small><strong data-i18n-skip>{row.serverSoftwareLabel}</strong><span data-i18n-skip>{row.serverSoftwareDetectedBy}</span></div>
                <div><small>TPS 指令</small><strong data-i18n-skip>{row.tpsCommand ?? '不支援'}</strong><span>{row.tpsSupported ? '可從面板或 Discord 指令查詢' : '此核心沒有內建 TPS 指令；Fabric／Vanilla 可安裝 spark。'}</span></div>
              </div>
              <div className="actions discord-runtime-actions"><button type="button" className="ghost inline" disabled={checkingTpsId === row.instanceId || !row.tpsSupported} onClick={() => void checkTps(row)}>{checkingTpsId === row.instanceId ? <LoaderCircle className="spin" /> : <Activity />}{checkingTpsId === row.instanceId ? '查詢中…' : '查看 TPS'}</button></div>
              {tpsResult && <div className={`discord-tps-result ${tpsResult.running && tpsResult.supported ? 'success' : 'warning'}`}><div className="discord-tps-metrics"><span><small>目前 TPS</small><strong data-i18n-skip>{tpsResult.currentTps === null ? '—' : tpsResult.currentTps.toFixed(2)}</strong></span><span><small>MSPT</small><strong data-i18n-skip>{tpsResult.mspt === null ? '—' : `${tpsResult.mspt.toFixed(2)} ms`}</strong></span><span><small>檢查時間</small><strong data-i18n-skip>{panelDateTime(tpsResult.checkedAt)}</strong></span></div><p data-i18n-skip>{tpsResult.message}</p>{tpsResult.lines.length > 0 && <details><summary>主控台回應</summary><pre data-i18n-skip>{tpsResult.lines.join('\n')}</pre></details>}</div>}
            </div>

            {(row.botLastError || row.botLastConnectedAt || row.botUserTag) && <div className={`discord-delivery-state ${row.botLastError ? 'error' : 'success'}`}><span className={`discord-state-dot ${row.botState}`} /> <div><strong>{row.botLastError ? 'Discord Bot 最近錯誤' : botStateLabel(row)}</strong><small data-i18n-skip>{row.botLastError ?? (row.botLastConnectedAt ? `最近連線：${panelDateTime(row.botLastConnectedAt)}` : '')}</small></div></div>}

            <div className="actions discord-actions"><button type="button" className="ghost danger-soft" disabled={busy || (!row.botConfigured && !row.botToken)} onClick={() => updateRow(row.instanceId, { clearBotToken: true, botToken: '', botTokenDirty: false, showBotToken: false, botEnabled: false, relayDiscordToMinecraft: false, allowRemoteCommands: false, channelTopicEnabled: false })}><Trash2 />清除 Bot Token</button><button type="button" className="ghost inline" disabled={busy || (!row.botConfigured && !row.botToken.trim()) || !row.botChannelId || row.clearBotToken} onClick={() => void testBot(row)}>{testingBotId === row.instanceId ? <LoaderCircle className="spin" /> : <Send />}{testingBotId === row.instanceId ? '傳送中…' : '測試 Bot 傳送'}</button></div>
          </div>

          {(row.lastSentAt || row.lastError) && <div className={`discord-delivery-state ${row.lastError ? 'error' : 'success'}`}>{row.lastError ? <AlertTriangle /> : <Check />}<div><strong>{row.lastError ? '最近一次 Webhook 傳送失敗' : '最近一次 Webhook 傳送成功'}</strong><small data-i18n-skip>{row.lastError ?? (row.lastSentAt ? panelDateTime(row.lastSentAt) : '')}</small></div></div>}

          <div className="actions discord-save-actions"><button type="button" className="primary inline" disabled={busy} onClick={() => void saveRow(row)}>{savingId === row.instanceId ? <LoaderCircle className="spin" /> : <Save />}{savingId === row.instanceId ? '儲存中…' : '儲存 Discord 設定'}</button></div>
          </>}
        </section>;
      })}
    </div>
  </>;
}

/** 管理面板顏色、背景、登入頁文案，以及重新啟動後生效的 PORT／綁定 IP。 */
function SettingsPage({
  theme, setTheme, onPublicSettingsChange, notify,
}: {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  onPublicSettingsChange: (settings: PublicPanelSettings) => void;
  notify: Notify;
}) {
  const [settings, setSettings] = useState<AdminPanelSettings | null>(null);
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [savingNetwork, setSavingNetwork] = useState(false);
  const [savingBackupStorage, setSavingBackupStorage] = useState(false);
  const [savingCurseForge, setSavingCurseForge] = useState(false);
  const [testingCurseForge, setTestingCurseForge] = useState(false);
  const [curseForgeApiKeyInput, setCurseForgeApiKeyInput] = useState('');
  const [curseForgeTermsAccepted, setCurseForgeTermsAccepted] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [appearanceSaved, setAppearanceSaved] = useState(false);
  const [pendingBackgroundFile, setPendingBackgroundFile] = useState<File | null>(null);
  const [pendingBackgroundPreviewUrl, setPendingBackgroundPreviewUrl] = useState<string | null>(null);
  const [pendingBackgroundRemoval, setPendingBackgroundRemoval] = useState(false);

  /** 管理設定只在進入本頁時讀取；登入頁仍使用不含敏感資料的公開端點。 */
  useEffect(() => {
    let disposed = false;
    void api<AdminPanelSettings>('/api/settings').then((result) => {
      if (!disposed) setSettings(result);
    }).catch((reason: Error) => notify(reason.message, 'error'));
    return () => { disposed = true; };
  }, []);

  const updateLocal = (patch: Partial<AdminPanelSettings>) => {
    setSettings((current) => current ? { ...current, ...patch } : current);
  };

  /**
   * 本機預覽網址只存在目前瀏覽器分頁；更換或離開設定頁時必須釋放，
   * 避免管理員重複挑選大型圖片後累積 Blob URL 與記憶體。
   */
  useEffect(() => () => {
    if (pendingBackgroundPreviewUrl) URL.revokeObjectURL(pendingBackgroundPreviewUrl);
  }, [pendingBackgroundPreviewUrl]);

  /** 外觀欄位變更後重新顯示儲存按鈕狀態；網路欄位不共用此提示。 */
  const updateAppearanceLocal = (patch: Partial<AdminPanelSettings>) => {
    setAppearanceSaved(false);
    updateLocal(patch);
  };

  /**
   * 背景圖片與文字設定只在按下「儲存外觀設定」後送出。
   * 圖片先上傳、再保存文字及顯示強度；兩個步驟皆成功後才更新全域背景。
   */
  const saveAppearance = async () => {
    if (!settings) return;
    if (!settings.loginTitle.trim() || !settings.loginSubtitle.trim()) {
      notify('登入頁標題與說明不可留白', 'warning');
      return;
    }

    setSavingAppearance(true);
    setUploading(Boolean(pendingBackgroundFile || pendingBackgroundRemoval));
    try {
      if (pendingBackgroundFile) {
        const body = new FormData();
        body.append('background', pendingBackgroundFile);
        await api<PublicPanelSettings>('/api/settings/appearance/background', { method: 'POST', body });
      } else if (pendingBackgroundRemoval) {
        await api<PublicPanelSettings>('/api/settings/appearance/background', { method: 'DELETE' });
      }

      const result = await api<PublicPanelSettings>('/api/settings/appearance', {
        method: 'PUT',
        body: JSON.stringify({
          loginTitle: settings.loginTitle,
          loginSubtitle: settings.loginSubtitle,
          backgroundOpacity: settings.backgroundOpacity,
        }),
      });

      onPublicSettingsChange(result);
      setSettings((current) => current ? { ...current, ...result } : current);
      setPendingBackgroundFile(null);
      setPendingBackgroundPreviewUrl(null);
      setPendingBackgroundRemoval(false);
      setAppearanceSaved(true);
      window.setTimeout(() => setAppearanceSaved(false), 2200);
      notify('外觀設定已儲存並套用');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally {
      setSavingAppearance(false);
      setUploading(false);
    }
  };

  /** 選取圖片時只建立本機預覽，不會寫入伺服器或影響其他使用者。 */
  const selectBackground = (file: File | null) => {
    if (!file) return;
    const supported = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!supported.has(file.type)) {
      notify('背景圖片只支援 PNG、JPG 或 WebP', 'warning');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      notify('背景圖片不可超過 10 MB', 'warning');
      return;
    }

    setAppearanceSaved(false);
    setPendingBackgroundFile(file);
    setPendingBackgroundRemoval(false);
    setPendingBackgroundPreviewUrl(URL.createObjectURL(file));
  };

  /** 取消尚未保存的圖片選擇，回到目前已保存的背景。 */
  const cancelBackgroundSelection = () => {
    setPendingBackgroundFile(null);
    setPendingBackgroundPreviewUrl(null);
    setPendingBackgroundRemoval(false);
    setAppearanceSaved(false);
  };

  /** 移除背景同樣採等待儲存的流程，避免誤觸後立即刪除伺服器檔案。 */
  const stageBackgroundRemoval = () => {
    setPendingBackgroundFile(null);
    setPendingBackgroundPreviewUrl(null);
    setPendingBackgroundRemoval(true);
    setAppearanceSaved(false);
  };

  const saveBackupStorage = async () => {
    if (!settings) return;
    setSavingBackupStorage(true);
    try {
      const result = await api<AdminPanelSettings>('/api/settings/backup-storage', {
        method: 'PUT',
        body: JSON.stringify({ directory: settings.backupStorageDirectory }),
      });
      setSettings(result);
      notify('備份儲存路徑已更新；新的備份會立即使用此位置');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSavingBackupStorage(false); }
  };

  const saveNetwork = async () => {
    if (!settings) return;
    setSavingNetwork(true);
    try {
      const result = await api<AdminPanelSettings>('/api/settings/network', {
        method: 'PUT',
        body: JSON.stringify({ port: settings.port, bindIp: settings.bindIp }),
      });
      setSettings(result);
      notify('面板連線設定已儲存，重新啟動 BlockPilot 後生效', 'warning');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSavingNetwork(false); }
  };


  const saveCurseForge = async () => {
    if (!settings || !curseForgeApiKeyInput.trim()) { notify('請輸入 CurseForge API Key', 'warning'); return; }
    if (!curseForgeTermsAccepted) { notify('請先閱讀並確認 CurseForge API 使用規範', 'warning'); return; }
    setSavingCurseForge(true);
    try {
      const result = await api<AdminPanelSettings>('/api/settings/curseforge', {
        method: 'PUT', body: JSON.stringify({ apiKey: curseForgeApiKeyInput.trim(), acknowledgeTerms: true }),
      });
      setSettings(result);
      setCurseForgeApiKeyInput('');
      setCurseForgeTermsAccepted(false);
      notify('CurseForge API Key 已加密儲存於本機 SQLite');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSavingCurseForge(false); }
  };

  const clearCurseForge = async () => {
    if (!settings || !window.confirm('確定移除目前保存的 CurseForge API Key？')) return;
    setSavingCurseForge(true);
    try {
      const result = await api<AdminPanelSettings>('/api/settings/curseforge', { method: 'PUT', body: JSON.stringify({ clear: true }) });
      setSettings(result); setCurseForgeApiKeyInput(''); setCurseForgeTermsAccepted(false); notify('CurseForge API Key 已移除', 'warning');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setSavingCurseForge(false); }
  };

  const testCurseForge = async () => {
    setTestingCurseForge(true);
    try {
      const result = await api<{ ok: boolean; message: string }>('/api/settings/curseforge/test', { method: 'POST' });
      notify(result.message || 'CurseForge API 連線成功');
    } catch (reason: any) { notify(reason.message, 'error'); }
    finally { setTestingCurseForge(false); }
  };

  if (!settings) return <div className="dashboard-loading"><LoaderCircle className="spin" /><span>正在讀取面板設定…</span></div>;

  const backgroundPreviewUrl = pendingBackgroundPreviewUrl
    ?? (pendingBackgroundRemoval ? null : settings.backgroundUrl);
  const hasPendingBackgroundChange = Boolean(pendingBackgroundFile || pendingBackgroundRemoval);

  return <>
    <header><div><span className="eyebrow">PANEL SETTINGS</span><h1>設定</h1><p>調整主題、背景、登入頁文字、備份儲存位置與面板連線設定。</p></div></header>

    <div className="settings-page-grid">
      <section className="appearance-card settings-panel">
        <div className="appearance-head"><div><h2>顏色設定</h2><p>切換深色或淺色操作介面，選擇會保存在目前瀏覽器。</p></div><Palette /></div>
        <div className="theme-grid">
          <button type="button" className={`theme-option ${theme === 'dark' ? 'selected' : ''}`} onClick={() => setTheme('dark')}>
            <div className="theme-preview dark-preview"><div className="preview-side" /><div className="preview-content"><span /><span /><span /></div></div>
            <div className="theme-label"><span className="theme-icon"><Moon /></span><div><strong>深色介面</strong><small>適合長時間監控與主控台操作</small></div>{theme === 'dark' && <Check className="theme-check" />}</div>
          </button>
          <button type="button" className={`theme-option ${theme === 'light' ? 'selected' : ''}`} onClick={() => setTheme('light')}>
            <div className="theme-preview light-preview"><div className="preview-side" /><div className="preview-content"><span /><span /><span /></div></div>
            <div className="theme-label"><span className="theme-icon"><Sun /></span><div><strong>淺色介面</strong><small>適合明亮環境與一般管理工作</small></div>{theme === 'light' && <Check className="theme-check" />}</div>
          </button>
        </div>
      </section>

      <section className="settings-card settings-panel appearance-editor">
        <div className="settings-title"><div><h2>外觀設定</h2><p>選擇背景圖，並修改登入頁顯示的標題與說明。</p></div><ImageIcon /></div>
        <div className={`background-preview ${backgroundPreviewUrl ? 'has-image' : ''}`} style={backgroundPreviewUrl ? { backgroundImage: `url("${backgroundPreviewUrl}")` } : undefined}>
          <span>{pendingBackgroundFile ? '新背景預覽（尚未儲存）' : pendingBackgroundRemoval ? '背景將在儲存後移除' : backgroundPreviewUrl ? '目前已儲存背景' : '尚未設定背景圖片'}</span>
        </div>
        <div className="background-actions">
          <label className="upload-button"><Upload />{uploading ? '處理中…' : '選擇背景圖'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={savingAppearance} onChange={(event) => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ''; selectBackground(file); }} /></label>
          {hasPendingBackgroundChange
            ? <button type="button" className="ghost" disabled={savingAppearance} onClick={cancelBackgroundSelection}><RotateCcw />取消背景變更</button>
            : <button type="button" className="ghost" disabled={savingAppearance || !settings.backgroundUrl} onClick={stageBackgroundRemoval}><Trash2 />移除背景圖</button>}
        </div>
        <small>支援 PNG、JPG、WebP，檔案上限 10 MB。背景會套用於登入頁及面板工作區。</small>
        <div className="appearance-save-note"><Info /><span>選擇圖片後只會在此頁預覽；按下「儲存外觀設定」才會保存並立即套用。</span></div>
        <label>背景顯示強度 <b>{settings.backgroundOpacity}%</b><input type="range" min="0" max="80" step="1" value={settings.backgroundOpacity} onChange={(event) => updateAppearanceLocal({ backgroundOpacity: Number(event.target.value) })} /></label>
        <div className="form-grid two">
          <label>登入頁標題<input data-i18n-skip value={settings.loginTitle} maxLength={80} onChange={(event) => updateAppearanceLocal({ loginTitle: event.target.value })} /></label>
          <label>登入頁說明<input data-i18n-skip value={settings.loginSubtitle} maxLength={240} onChange={(event) => updateAppearanceLocal({ loginSubtitle: event.target.value })} /></label>
        </div>
        <div className="actions"><button type="button" className="primary inline" disabled={savingAppearance} onClick={() => void saveAppearance()}><Save />{savingAppearance ? '儲存中…' : appearanceSaved ? '已儲存' : '儲存外觀設定'}</button></div>
      </section>

      <section className="settings-card settings-panel curseforge-settings-card">
        <div className="settings-title"><div><h2>CurseForge 官方 API</h2><p>API Key 不寫入 .env；由 BlockPilot 加密保存於本機 SQLite。</p></div><KeyRound /></div>
        <div className={`directory-status ${settings.curseForgeConfigured ? 'is-success' : 'is-warning'}`}><ShieldCheck /><div><strong>{settings.curseForgeConfigured ? 'CurseForge API 已設定' : '尚未設定 CurseForge API Key'}</strong><small>{settings.curseForgeConfigured ? `${settings.curseForgeKeyHint ?? '已保存'} · AES-256-GCM 加密儲存` : '設定後可使用官方 Core API 搜尋、分析、版本瀏覽與允許的直接安裝。'}</small></div></div>
        <div className="curseforge-policy-warning"><AlertTriangle /><div><strong>CurseForge API 使用規範</strong><p>原始 BlockPilot Minecraft Panel 已獲 CurseForge 3rd Party API 核准；官方 BlockPilotMC 公開版可使用內建的 AES-256-GCM 加密 Key。Fork、衍生專案、Mirror、Docker 衍生版及重新發行版不得沿用官方 BlockPilotMC API Key，必須自行向 CurseForge 申請並替換成自己的 Key。</p><a href="https://support.curseforge.com/support/solutions/articles/9000207405-curse-forge-3rd-party-api-terms-and-conditions" target="_blank" rel="noreferrer">閱讀 CurseForge 3rd Party API Terms</a></div></div>
        <label>CurseForge API Key<input type="password" autoComplete="off" value={curseForgeApiKeyInput} placeholder={settings.curseForgeConfigured ? '輸入新 Key 可覆蓋目前設定' : '貼上 CurseForge 核發的 API Key'} onChange={(event) => setCurseForgeApiKeyInput(event.target.value)} /><small>原始 Key 不會由一般設定 API 回傳，也不會寫入 .env；只會以 AES-256-GCM 儲存在目前 BlockPilot 主機的 SQLite。</small></label>
        <label className="curseforge-terms-ack"><input type="checkbox" checked={curseForgeTermsAccepted} onChange={(event) => setCurseForgeTermsAccepted(event.target.checked)} /><span>我確認此 API Key 是本人／所屬組織合法取得並有權使用，且已閱讀並同意遵守 CurseForge 3rd Party API Terms、官方文件與相關限制。</span></label>
        <div className="actions curseforge-setting-actions"><button type="button" className="ghost" disabled={!settings.curseForgeConfigured || savingCurseForge || testingCurseForge} onClick={() => void testCurseForge()}><Wifi />{testingCurseForge ? '測試中…' : '測試連線'}</button><button type="button" className="ghost" disabled={!settings.curseForgeConfigured || savingCurseForge} onClick={() => void clearCurseForge()}><Trash2 />移除 Key</button><button type="button" className="primary inline" disabled={!curseForgeApiKeyInput.trim() || !curseForgeTermsAccepted || savingCurseForge} onClick={() => void saveCurseForge()}><Save />{savingCurseForge ? '儲存中…' : '儲存 API Key'}</button></div>
      </section>

      <section className="settings-card settings-panel backup-storage-settings-card">
        <div className="settings-title"><div><h2>備份儲存位置</h2><p>指定 BlockPilot 完整備份、世界備份與還原前安全快照要儲存的主機資料夾。</p></div><HardDrive /></div>
        <div className={`directory-status ${settings.backupStorageExists && settings.backupStorageWritable ? 'is-success' : 'is-warning'}`}><HardDrive /><div><strong>{settings.backupStorageExists ? settings.backupStorageWritable ? '目前備份路徑可正常寫入' : '目前備份路徑沒有寫入權限' : '目前備份路徑尚未建立'}</strong><small>{settings.backupStorageIsDefault ? '使用 BlockPilot 預設備份資料夾' : '使用管理員指定的自訂備份資料夾'}{settings.backupStorageFreeBytes !== null ? ` · 可用空間 ${bytes(settings.backupStorageFreeBytes)}` : ''}</small></div></div>
        <label>備份儲存資料夾<input value={settings.backupStorageDirectory} maxLength={1024} placeholder={settings.backupStorageDefaultDirectory} onChange={(event) => updateLocal({ backupStorageDirectory: event.target.value })} /><small>請輸入 BlockPilot 主機上的完整路徑，例如 Windows：D:\BlockPilotBackups；Linux：/mnt/blockpilot-backups。儲存時會自動建立資料夾並測試寫入權限。</small></label>
        <div className="info-box"><Info /><span>變更後只影響新建立的備份；既有備份會保留原本實際儲存位置，因此仍可從備份中心下載、還原或刪除。備份路徑不可設在 Minecraft 伺服器資料夾內。</span></div>
        <div className="network-summary"><span>預設位置：<b className="mono">{settings.backupStorageDefaultDirectory}</b></span><span>目前模式：<b>{settings.backupStorageIsDefault ? '預設' : '自訂'}</b></span></div>
        <div className="actions"><button type="button" className="ghost" disabled={savingBackupStorage || settings.backupStorageDirectory === settings.backupStorageDefaultDirectory} onClick={() => updateLocal({ backupStorageDirectory: settings.backupStorageDefaultDirectory })}><RotateCcw />使用預設路徑</button><button type="button" className="primary inline" disabled={savingBackupStorage || !settings.backupStorageDirectory.trim()} onClick={() => void saveBackupStorage()}><Save />{savingBackupStorage ? '儲存中…' : '儲存備份路徑'}</button></div>
      </section>

      <section className="settings-card settings-panel network-settings-card">
        <div className="settings-title"><div><h2>面板連線設定</h2><p>PORT 與綁定 IP 會寫入 .env，儲存後必須重新啟動 BlockPilot。</p></div><Network /></div>
        {settings.restartRequired && <div className="directory-status is-warning"><AlertTriangle /><div><strong>已有尚未生效的連線設定</strong><small>請重新啟動面板服務套用新的 PORT 或綁定 IP。</small></div></div>}
        <div className="form-grid two">
          <label>面板連接端口 PORT<input type="number" min="1" max="65535" value={settings.port} onChange={(event) => updateLocal({ port: Number(event.target.value) })} /></label>
          <label>面板綁定 IP<input list="blockpilot-bind-ip-list" value={settings.bindIp} placeholder="留白代表 0.0.0.0（建議）" onChange={(event) => updateLocal({ bindIp: event.target.value })} /><datalist id="blockpilot-bind-ip-list">{settings.availableIpv4.map((address) => <option value={address} key={address} />)}</datalist></label>
        </div>
        <div className="info-box"><Info /><span>此設定適用於主機擁有多張網路卡的情況。若只有一張網路卡，建議保持留白，讓面板監聽所有可用介面。</span></div>
        <div className="network-summary"><span>目前運行監聽：<b>{settings.effectiveBindIp}</b></span><span>儲存後端口：<b>{settings.port}</b></span></div>
        <div className="actions"><button type="button" className="primary inline" disabled={savingNetwork} onClick={() => void saveNetwork()}><Save />{savingNetwork ? '儲存中…' : '儲存連線設定'}</button></div>
      </section>

    </div>
  </>;
}

/** 顯示 BlockPilot 的定位、核心能力、目前版本與官方專案連結。 */
function AboutPage() {
  return <>
    <header><div><span className="eyebrow">08 / ABOUT</span><h1>關於 BlockPilotMC</h1><p>給 Minecraft Java 伺服器管理員使用的自架式控制板。</p></div></header>
    <section className="about-hero">
      <div className="about-mark" aria-hidden="true">BP</div>
      <div><span className="eyebrow">BLOCKPILOT MINECRAFT PANEL</span><h2>BlockPilotMC 是一套給 Minecraft Java 伺服器管理員使用的自架式控制板。</h2><p>你可以在瀏覽器裡開關伺服器、查看主控台、編輯檔案、安裝模組與建立備份。資料和伺服器檔案都留在自己的主機上。</p></div>
    </section>
    <div className="about-grid">
      <article><Server /><strong>伺服器管理</strong><p>建立或匯入 Paper、Purpur、Fabric、Forge、NeoForge、Velocity 等伺服器。</p></article>
      <article><Activity /><strong>即時監控</strong><p>查看 Java PID、CPU、記憶體、運行時間及完整主控台輸出。</p></article>
      <article><Archive /><strong>備份與還原</strong><p>手動備份、排程備份、下載與還原都能從面板操作。</p></article>
      <article><ShieldCheck /><strong>本機部署</strong><p>面板資料、帳號紀錄和伺服器檔案都由自己的主機保存。</p></article>
    </div>
    <section className="about-release">
      <div><span>目前版本</span><strong>v1.0.5</strong><small>Windows 與 Linux 正式版本</small></div>
      <div className="about-links">
        <a className="primary inline" href={PROJECT_LINKS.github} target="_blank" rel="noreferrer"><Github />GitHub</a>
        {PROJECT_LINKS.discord
          ? <a className="ghost inline" href={PROJECT_LINKS.discord} target="_blank" rel="noreferrer"><MessageCircle />Discord</a>
          : <button type="button" className="ghost inline" disabled title="尚未設定 Discord 邀請網址"><MessageCircle />Discord</button>}
      </div>
    </section>
  </>;
}

function Backups({ notify }: { notify: Notify }) {
  const [rows, setRows] = useState<BackupRecord[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [collapsedServers, setCollapsedServers] = useState<Set<number>>(new Set());
  const load = async () => {
    try { setRows(await api<BackupRecord[]>('/api/backups')); }
    catch (reason: any) { notify(reason.message, 'error'); }
  };
  useEffect(() => { void load(); }, []);

  const groups = useMemo(() => {
    const map = new Map<number, { instanceId: number; instanceName: string; rows: BackupRecord[]; bytes: number; completed: number; failed: number }>();
    for (const row of rows) {
      const group = map.get(row.instanceId) ?? { instanceId: row.instanceId, instanceName: row.instanceName, rows: [], bytes: 0, completed: 0, failed: 0 };
      group.rows.push(row);
      if (row.status === 'completed') { group.completed += 1; group.bytes += row.sizeBytes; }
      if (row.status === 'failed') group.failed += 1;
      map.set(row.instanceId, group);
    }
    return [...map.values()].sort((a, b) => (b.rows[0]?.id ?? 0) - (a.rows[0]?.id ?? 0));
  }, [rows]);

  const toggleServer = (id: number) => setCollapsedServers((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const download = async (row: BackupRecord) => {
    try { setBusy(row.id); await downloadFile(`/api/backups/${row.id}/download`, row.filename); notify('備份下載已開始'); }
    catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };
  const remove = async (row: BackupRecord) => {
    if (!window.confirm(`確定永久刪除備份「${row.filename}」？`)) return;
    try { setBusy(row.id); await api(`/api/backups/${row.id}`, { method: 'DELETE' }); await load(); notify('備份已刪除'); }
    catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };
  const restore = async (row: BackupRecord) => {
    if (!window.confirm(`將「${row.instanceName}」還原到此備份？\n\n伺服器必須停止。BlockPilot 會先建立還原前安全快照。${row.manifest?.mode === 'worlds' ? '此為世界備份，只會取代備份內的地圖資料夾，其餘插件、模組與設定不變。' : '此為完整備份，會以備份內容取代目前伺服器資料夾。'}`)) return;
    try { setBusy(row.id); await api(`/api/backups/${row.id}/restore`, { method: 'POST' }); await load(); notify('備份已還原，還原前安全快照也已建立'); }
    catch (reason: any) { notify(reason.message, 'error'); }
    finally { setBusy(null); }
  };
  const copyPath = async (path: string) => {
    try { await navigator.clipboard.writeText(path); notify('備份路徑已複製'); }
    catch { notify('無法存取剪貼簿，請手動複製路徑', 'warning'); }
  };

  return <>
    <header><div><span className="eyebrow">BACKUPS</span><h1>備份中心</h1><p>依伺服器分類查看備份；列表改為精簡卡片，需要時再展開詳細內容。</p></div><button className="ghost" onClick={() => void load()}><RefreshCw />重新整理</button></header>
    <div className="backup-explainer"><Archive /><div><strong>備份內容說明</strong><p>完整備份會保存世界、核心、插件、模組、設定和日誌；世界備份只保存目前世界與 Paper 的 Nether／End 世界。Windows 運行中世界備份使用 save-off → save-all flush → ZIP（排除 session.lock）→ save-on。</p></div></div>
    <div className="backup-groups">
      {groups.map((group) => {
        const collapsed = collapsedServers.has(group.instanceId);
        return <section className="backup-server-group" key={group.instanceId}>
          <button type="button" className="backup-server-head" onClick={() => toggleServer(group.instanceId)} aria-expanded={!collapsed}>
            <span className="backup-server-icon"><Server /></span>
            <span className="backup-server-copy"><strong>{group.instanceName}</strong><small>{group.rows.length} 份備份 · 完成 {group.completed}{group.failed ? ` · 失敗 ${group.failed}` : ''}</small></span>
            <span className="backup-server-total"><b>{bytes(group.bytes)}</b><small>已完成備份</small></span>
            <ChevronDown className={collapsed ? '' : 'open'} />
          </button>
          {!collapsed && <div className="backup-list compact-backup-list">
            {group.rows.map((row) => <article className={`backup-card compact-backup-card ${row.status === 'missing' ? 'missing' : ''} ${row.status === 'failed' ? 'failed' : ''}`} key={row.id}>
              <div className="backup-card-head"><div><span className={`status ${row.status === 'completed' ? 'online' : ''}`}>{row.status === 'completed' ? '備份完成' : row.status === 'missing' ? '檔案遺失' : row.status}</span><h3>{row.kind === 'scheduled-world' ? '定時世界備份' : row.kind === 'manual-world' ? '手動世界備份' : row.kind === 'pre-restore' ? '還原前安全快照' : '手動完整備份'}</h3><p className="mono backup-filename">{row.filename}</p></div><div className="backup-size"><strong>{bytes(row.sizeBytes)}</strong><span>{row.fileCount ? `${row.fileCount.toLocaleString()} 個檔案` : '舊版未建立內容索引'}</span></div></div>
              <div className="backup-meta compact"><span><Clock />{panelDateTime(row.createdAt)}</span><span>來源 {row.sourceBytes ? bytes(row.sourceBytes) : '未記錄'}</span></div>
              {row.status === 'failed' && row.errorMessage && <div className="backup-error"><AlertTriangle /><div><strong>備份失敗原因</strong><code>{row.errorMessage}</code></div></div>}
              {expanded === row.id && <div className="backup-expanded-panel">
                <div className="backup-categories">{row.manifest?.categories.map((category) => <span key={category.key}><b>{category.label}</b>{category.files.toLocaleString()} 個 · {bytes(category.bytes)}</span>)}{!row.manifest && <span><b>舊版備份</b>沒有內容索引</span>}</div>
                <div className="backup-path"><code>{row.storagePath}</code><button title="複製路徑" onClick={() => void copyPath(row.storagePath)}><Copy /></button></div>
                {row.manifest && <div className="backup-details"><strong>{row.manifest.mode === 'worlds' ? '世界備份包含的地圖資料夾' : '壓縮檔內最上層項目'}</strong><div>{(row.manifest.mode === 'worlds' ? row.manifest.selectedEntries : row.manifest.topLevelEntries).map((entry) => <code key={entry}>{entry}</code>)}</div>{row.manifest.skippedSymlinks > 0 && <p>已略過 {row.manifest.skippedSymlinks} 個符號連結。</p>}{(row.manifest.skippedRuntimeFiles ?? 0) > 0 && <p>已略過 {row.manifest.skippedRuntimeFiles} 個 session.lock；Minecraft 會自動重建。</p>}</div>}
              </div>}
              <div className="backup-actions compact-backup-actions">
                <button className="ghost" onClick={() => setExpanded(expanded === row.id ? null : row.id)}>{expanded === row.id ? '收合' : '詳細'}</button>
                <button className="ghost" disabled={busy === row.id || row.status !== 'completed'} onClick={() => void download(row)}><Download />下載</button>
                <button className="ghost" disabled={busy === row.id || row.status !== 'completed'} onClick={() => void restore(row)}><RotateCcw />還原</button>
                <button className="danger" disabled={busy === row.id} onClick={() => void remove(row)}><Trash2 />刪除</button>
              </div>
            </article>)}
          </div>}
        </section>;
      })}
      {!groups.length && <div className="empty"><Archive /><h3>還沒有備份</h3><p>進入伺服器設定，建立完整備份或啟用排程備份。</p></div>}
    </div>
  </>;
}

function minutesLabel(value: number) {
  if (value % 1440 === 0) return `${value / 1440} 天`;
  if (value % 60 === 0) return `${value / 60} 小時`;
  return `${value} 分鐘`;
}

function UserManagement({ notify }: { notify: Notify }) {
  const [rows, setRows] = useState<UserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<UserAccount | null>(null);
  const [form, setForm] = useState({
    username: '', password: '', role: 'operator' as 'admin' | 'operator', enabled: true,
    sessionDurationMinutes: 720, idleTimeoutMinutes: 30,
  });

  const load = async () => {
    try { setRows(await api<UserAccount[]>('/api/users')); }
    catch (reason: any) { notify(reason.message, 'error'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({ username: '', password: '', role: 'operator', enabled: true, sessionDurationMinutes: 720, idleTimeoutMinutes: 30 });
    setShowCreate(true);
  };
  const openEdit = (row: UserAccount) => {
    setEditing(row);
    setForm({
      username: row.username, password: '', role: row.role, enabled: Boolean(row.enabled),
      sessionDurationMinutes: row.sessionDurationMinutes || 720,
      idleTimeoutMinutes: row.idleTimeoutMinutes || 30,
    });
    setShowCreate(true);
  };
  const save = async () => {
    if ((!editing || form.password.length > 0) && form.password.length < 8) {
      notify('密碼至少需要 8 個字元', 'warning');
      return;
    }
    if (form.password.length > 128) {
      notify('密碼最多只能有 128 個字元', 'warning');
      return;
    }
    if (form.idleTimeoutMinutes > form.sessionDurationMinutes) {
      notify('閒置逾時不能大於登入有效時間', 'warning');
      return;
    }
    try {
      if (editing) {
        const result = await api<{ appliesOnNextLogin?: boolean }>(`/api/users/${editing.id}`, { method: 'PATCH', body: JSON.stringify({
          username: form.username, role: form.role, enabled: form.enabled,
          sessionDurationMinutes: form.sessionDurationMinutes,
          idleTimeoutMinutes: form.idleTimeoutMinutes,
          ...(form.password ? { password: form.password } : {}),
        }) });
        notify(result.appliesOnNextLogin ? '帳號設定已儲存；新的登入期限會在下次登入套用' : '帳號設定已儲存');
      } else {
        await api('/api/users', { method: 'POST', body: JSON.stringify({
          username: form.username, password: form.password, role: form.role,
          sessionDurationMinutes: form.sessionDurationMinutes,
          idleTimeoutMinutes: form.idleTimeoutMinutes,
        }) });
        notify('新帳號已建立');
      }
      setShowCreate(false);
      await load();
    } catch (reason: any) { notify(reason.message, 'error'); }
  };
  const revokeSessions = async (row: UserAccount) => {
    if (!window.confirm(`確定登出「${row.username}」在所有瀏覽器上的工作階段？`)) return;
    try {
      const result = await api<{ revoked: number }>(`/api/users/${row.id}/revoke-sessions`, { method: 'POST' });
      await load();
      notify(result.revoked ? `已登出 ${result.revoked} 個工作階段` : '此帳號目前沒有有效工作階段', result.revoked ? 'success' : 'info');
    } catch (reason: any) { notify(reason.message, 'error'); }
  };
  const remove = async (row: UserAccount) => {
    if (!window.confirm(`確定刪除帳號「${row.username}」？此動作無法復原。`)) return;
    try { await api(`/api/users/${row.id}`, { method: 'DELETE' }); await load(); notify('帳號已刪除'); }
    catch (reason: any) { notify(reason.message, 'error'); }
  };

  return <>
    <header><div><span className="eyebrow">ACCESS CONTROL</span><h1>帳號管理</h1><p>新增操作人員、設定限時登入與閒置登出、重設密碼及停用帳號。</p></div><button className="primary inline" onClick={openCreate}><UserPlus />新增帳號</button></header>
    <div className="account-summary"><Clock /><div><strong>登入期限與閒置保護</strong><p>登入有效時間是單次工作階段的最長期限；閒置期間不會被總覽自動更新延長，使用者沒有操作達到期限後會自動登出。</p></div></div>
    <div className="table-card account-table"><table><thead><tr><th>帳號</th><th>角色</th><th>登入限制</th><th>工作階段</th><th>狀態</th><th>建立時間</th><th>操作</th></tr></thead><tbody>
      {rows.map((row) => <tr key={row.id}><td><div className="account-name"><span>{row.username.slice(0, 1).toUpperCase()}</span><strong>{row.username}</strong></div></td><td><span className={`role-badge ${row.role}`}>{row.role === 'admin' ? '管理員' : '操作員'}</span></td><td><div className="session-limits"><strong>最長 {minutesLabel(row.sessionDurationMinutes)}</strong><small>閒置 {minutesLabel(row.idleTimeoutMinutes)} 登出</small></div></td><td><span className={`session-count ${row.activeSessions ? 'active' : ''}`}>{row.activeSessions ?? 0} 個有效登入</span></td><td><span className={`account-status ${row.enabled ? 'enabled' : 'disabled'}`}>{row.enabled ? '啟用' : '停用'}</span></td><td>{panelDateTime(row.createdAt)}</td><td><div className="row-actions"><button className="ghost compact" onClick={() => openEdit(row)}><KeyRound />編輯</button><button className="ghost compact" disabled={!row.activeSessions} onClick={() => void revokeSessions(row)}><LogOut />登出全部</button><button className="danger compact" onClick={() => remove(row)}><Trash2 />刪除</button></div></td></tr>)}
      {!rows.length && !loading && <tr><td colSpan={7}>尚無可顯示的帳號。</td></tr>}
    </tbody></table>{loading && <div className="loading-inline"><LoaderCircle className="spin" />載入帳號…</div>}</div>
    {showCreate && <div className="modal-backdrop"><div className="modal account-modal"><div className="modal-head"><div><span className="eyebrow">{editing ? 'EDIT ACCOUNT' : 'NEW ACCOUNT'}</span><h2>{editing ? '編輯帳號' : '新增帳號'}</h2></div><button className="icon-button" onClick={() => setShowCreate(false)}>×</button></div>
      <label>登入帳號<input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} placeholder="例如 operator01" /></label>
      <label>{editing ? '新密碼（留白代表不變）' : '登入密碼'}<input type="password" minLength={editing ? undefined : 8} maxLength={128} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="至少 8 個字元" /><small>密碼至少需要 8 個字元，最多 128 個字元。</small></label>
      <label>角色<select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as 'admin' | 'operator' })}><option value="operator">操作員</option><option value="admin">管理員</option></select></label>
      <div className="form-grid two session-settings"><label>單次登入最長時間<select value={form.sessionDurationMinutes} onChange={(event) => setForm({ ...form, sessionDurationMinutes: Number(event.target.value) })}><option value="30">30 分鐘</option><option value="60">1 小時</option><option value="120">2 小時</option><option value="360">6 小時</option><option value="720">12 小時</option><option value="1440">1 天</option><option value="4320">3 天</option><option value="10080">7 天</option></select></label><label>閒置自動登出<select value={form.idleTimeoutMinutes} onChange={(event) => setForm({ ...form, idleTimeoutMinutes: Number(event.target.value) })}><option value="5">5 分鐘</option><option value="10">10 分鐘</option><option value="15">15 分鐘</option><option value="30">30 分鐘</option><option value="60">1 小時</option><option value="120">2 小時</option><option value="240">4 小時</option><option value="1440">1 天</option></select></label></div>
      <div className="session-setting-note"><Info />新的登入期限會在該帳號下次登入時套用；修改密碼或停用帳號會立即撤銷既有登入。</div>
      {editing && <label className="checkbox"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />允許此帳號登入</label>}
      <div className="actions"><button className="ghost" onClick={() => setShowCreate(false)}>取消</button><button className="primary inline" onClick={save} disabled={!form.username.trim() || (!editing && form.password.length < 8) || form.idleTimeoutMinutes > form.sessionDurationMinutes}><Save />{editing ? '儲存變更' : '建立帳號'}</button></div>
    </div></div>}
  </>;
}

function Audit() {
  const [result, setResult] = useState<AuditResponse | null>(null);
  const [query, setQuery] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = async (targetPage = page, targetQuery = query, targetAction = action) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ q: targetQuery, action: targetAction, page: String(targetPage), limit: '25' });
      const data = await api<AuditResponse>(`/api/audit?${params}`);
      setResult(data);
      setPage(data.page);
    } catch (reason: any) { setError(reason.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(1); }, []);
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.limit)) : 1;
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => {
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    return start + index;
  }).filter((value) => value <= totalPages);
  const submit = (event: React.FormEvent) => { event.preventDefault(); void load(1); };
  return <>
    <header><div><span className="eyebrow">SECURITY</span><h1>操作稽核</h1><p>搜尋並追蹤登入、啟停、指令、安裝與設定修改。</p></div></header>
    <form className="audit-toolbar" onSubmit={submit}><div className="audit-search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜尋使用者、動作、目標 ID 或詳細內容" /></div><select value={action} onChange={(event) => setAction(event.target.value)}><option value="">所有動作</option>{(result?.actions ?? []).map((entry) => <option value={entry} key={entry}>{entry}</option>)}</select><button className="primary" disabled={loading}>{loading ? '搜尋中…' : '搜尋'}</button><button type="button" className="ghost" onClick={() => { setQuery(''); setAction(''); void load(1, '', ''); }}>清除</button></form>
    {error && <div className="error">{error}</div>}
    <div className="audit-summary"><span>{translateText(`共 ${result?.total.toLocaleString() ?? 0} 筆紀錄`)}</span><span>{translateText(`第 ${page}／${totalPages} 頁`)}</span></div>
    <div className="table-card audit-table"><table><thead><tr><th>使用者</th><th>動作</th><th>目標</th><th>詳細內容</th><th>時間</th></tr></thead><tbody>{(result?.rows ?? []).map((row) => <tr key={row.id}><td>{row.username ?? 'system'}</td><td className="mono">{row.action}</td><td>{row.targetType ?? '—'} {row.targetId ?? ''}</td><td>{row.detail ? <details className="audit-detail"><summary>查看</summary><code>{row.detail}</code></details> : '—'}</td><td>{panelDateTime(row.createdAt)}</td></tr>)}</tbody></table>{!loading && !result?.rows.length && <div className="empty small-empty"><ShieldCheck /><h3>沒有符合的稽核紀錄</h3><p>請調整搜尋文字或動作類型。</p></div>}</div>
    {totalPages > 1 && <nav className="audit-pagination"><button className="ghost" disabled={loading || page <= 1} onClick={() => void load(page - 1)}><ChevronLeft />上一頁</button><div>{pages.map((entry) => <button className={entry === page ? 'active' : ''} disabled={loading} onClick={() => void load(entry)} key={entry}>{entry}</button>)}</div><button className="ghost" disabled={loading || page >= totalPages} onClick={() => void load(page + 1)}>下一頁<ChevronRight /></button></nav>}
  </>;
}
