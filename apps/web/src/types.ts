/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

export type ConsoleEncoding = 'utf8' | 'utf16' | 'gbk' | 'gb2312' | 'gb18030' | 'big5' | 'big5hkscs' | 'shift_jis';

export type MetricPoint = {
  at: number;
  cpu: number;
  memory: number;
};

export type RuntimeStatus = {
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
  trackingSource: 'spawned-java' | 'child-java' | 'jar-command-match' | 'waiting-for-java' | 'unavailable';
  trackingVerified: boolean;
  metricSource: 'java-pid-native' | 'warming-up' | 'waiting-for-java' | 'unavailable';
};

export type Instance = {
  id: number;
  name: string;
  directory: string;
  command: string;
  autoStart: number | boolean;
  coreType?: string;
  minecraftVersion?: string | null;
  memoryMb?: number | null;
  inputEncoding?: ConsoleEncoding;
  outputEncoding?: ConsoleEncoding;
  serverPort?: number | null;
  autoBackupEnabled?: number | boolean;
  autoBackupIntervalMinutes?: number;
  autoBackupRetention?: number;
  autoBackupLastAtMs?: number | null;
  status: RuntimeStatus;
  metrics?: MetricPoint[];
  logs?: string[];
};

export type FileItem = {
  name: string;
  path: string;
  directory: boolean;
  symlink?: boolean;
  size: number;
  modifiedAt: string;
};

export type JavaInstallation = {
  command: string;
  version: string;
  major: number;
  vendor?: string;
  source: 'PATH' | 'JAVA_HOME' | 'AUTO_DISCOVERY';
};

export type SystemDiagnostics = {
  platform: string;
  arch: string;
  hostname: string;
  cpuModel: string;
  cpuCount: number;
  totalMemory: number;
  freeMemory: number;
  java: JavaInstallation[];
  defaultBaseDirectory: string;
};

export type DirectoryStatus = {
  directory: string;
  defaultBaseDirectory: string;
  exists: boolean;
  isDirectory: boolean;
  entryCount: number;
  empty: boolean;
  alreadyManaged: boolean;
  managedInstanceId: number | null;
  protected: boolean;
  insideDefaultRoot: boolean;
  canUse: boolean;
  kind: 'success' | 'warning' | 'error' | 'info';
  message: string;
};

export type ServerSoftware = 'paper' | 'purpur' | 'vanilla' | 'fabric' | 'folia' | 'forge' | 'neoforge' | 'velocity';

export type SoftwareCatalog = {
  software: ServerSoftware;
  label: string;
  versions: Array<{ version: string; minecraftVersion: string; recommendedJava: number; stable: boolean; note?: string }>;
  fetchedAt: string;
  requiresEula: boolean;
};

export type PaperCatalog = {
  versions: Array<{ version: string; recommendedJava: number }>;
  fetchedAt: string;
};

export type PropertyCategory = 'basic' | 'world' | 'players' | 'network' | 'security' | 'remote' | 'resource-pack' | 'advanced';
export type PropertyType = 'boolean' | 'number' | 'text' | 'textarea' | 'password' | 'select';

export type PropertyDefinition = {
  key: string;
  label: string;
  description: string;
  category: PropertyCategory;
  type: PropertyType;
  defaultValue: string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
  warning?: string;
  source?: 'profile' | 'file';
};

export type ServerPropertyProfile = {
  id: 'paper' | 'purpur' | 'vanilla' | 'fabric' | 'folia' | 'forge' | 'neoforge' | 'velocity' | 'modded' | 'custom';
  label: string;
  detectedBy: string;
  minecraftVersion: string | null;
  definitionCount: number;
  curatedDefinitionCount: number;
  actualKeyCount: number;
  notes: string[];
};

export type ServerPropertiesResponse = {
  exists: boolean;
  definitions: PropertyDefinition[];
  profile: ServerPropertyProfile;
  values: Record<string, string>;
  unmanaged: Record<string, string>;
  presentKeys: string[];
  restartRequired: boolean;
};

export type BackupCategory = {
  key: string;
  label: string;
  files: number;
  bytes: number;
};

export type BackupManifest = {
  mode: 'complete' | 'worlds';
  sourceDirectory: string;
  selectedEntries: string[];
  fileCount: number;
  sourceBytes: number;
  skippedSymlinks: number;
  skippedRuntimeFiles?: number;
  skippedRuntimePaths?: string[];
  categories: BackupCategory[];
  topLevelEntries: string[];
};

export type BackupRecord = {
  id: number;
  instanceId: number;
  instanceName: string;
  filename: string;
  sizeBytes: number;
  sourceBytes: number;
  fileCount: number;
  status: string;
  kind: string;
  note: string | null;
  errorMessage: string | null;
  createdAt: string;
  storagePath: string;
  manifest: BackupManifest | null;
};

export type BackupPolicy = {
  enabled: boolean;
  intervalMinutes: number;
  retention: number;
  onlyWhenRunning: true;
  mode: 'worlds';
  lastAtMs: number | null;
  nextAtMs: number | null;
};

export type LaunchDetection = {
  directory: string;
  command: string;
  coreType: 'vanilla' | 'paper' | 'purpur' | 'fabric' | 'folia' | 'forge' | 'neoforge' | 'velocity' | 'modded' | 'custom';
  minecraftVersion: string | null;
  minMemoryMb: number;
  maxMemoryMb: number;
  requiredJava: number | null;
  java: JavaInstallation;
  entryType: 'jar' | 'arguments-file' | 'script';
  entrypoint: string;
  confidence: 'high' | 'medium' | 'low';
  evidence: string[];
  warnings: string[];
  alternatives: Array<{ command: string; entrypoint: string; coreType: string }>;
};

export type AddonCapability = {
  supported: boolean;
  kind: 'plugin' | 'mod' | null;
  targetDirectory: 'plugins' | 'mods' | null;
  loaders: string[];
  minecraftVersion: string | null;
  message: string | null;
};

export type AddonProvider = 'modrinth' | 'curseforge';

export type AddonSearchResult = {
  provider: AddonProvider;
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  follows: number;
  updatedAt: string;
  categories: string[];
  projectType: string;
  projectTypes: string[];
  installed: boolean;
  serverSide: string;
  projectUrl: string | null;
  distributionAllowed: boolean;
};

export type AddonSearchResponse = AddonCapability & {
  provider: AddonProvider;
  offset: number;
  limit: number;
  total: number;
  projectType: 'all' | 'plugin' | 'mod';
  index: 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated';
  results: AddonSearchResult[];
};

export type AddonAnalysisResponse = {
  provider: 'curseforge';
  source: 'official';
  projectId: string;
  slug: string;
  title: string;
  author: string;
  basicInfo: string;
  projectUrl: string | null;
  categories: string[];
  license: string | null;
  relations: Array<{ name: string; slug: string | null; url: string | null; downloads: number; updated: string | null; relationType: string }>;
  dependencies: Array<{ name: string; slug: string | null; url: string | null; downloads: number; updated: string | null; relationType: string }>;
  dependents: Array<{ name: string; slug: string | null; url: string | null; downloads: number; updated: string | null; relationType: string }>;
  relationsChecked: number;
  serverSupport: 'required' | 'optional' | 'unsupported' | 'unknown';
  serverSupportConfidence: 'high' | 'medium' | 'low';
  serverSupportReason: string;
  minecraftVersions: string[];
  loaders: string[];
  filesChecked: number;
  latestFile: { fileName: string; displayName: string; publishedAt: string | null } | null;
  targetMinecraftVersion: string | null;
  targetLoader: string | null;
  targetCompatibility: 'compatible' | 'no-match' | 'unknown';
  targetCompatibilityReason: string;
  warnings: string[];
  analyzedAt: string;
};

export type AddonVersionChoice = {
  versionId: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha';
  publishedAt: string | null;
  gameVersions: string[];
  loaders: string[];
  filename: string;
  sizeBytes: number;
  relation: 'newer' | 'current' | 'older' | 'available';
};

export type AddonVersionsResponse = {
  provider: AddonProvider;
  project: {
    projectId: string;
    slug: string;
    title: string;
    description: string;
    iconUrl: string | null;
    projectUrl: string | null;
    distributionAllowed: boolean;
  };
  minecraftVersion: string | null;
  loaders: string[];
  currentVersionId: string | null;
  currentVersionNumber: string | null;
  recommendedVersionId: string | null;
  versions: AddonVersionChoice[];
};

export type InstalledAddon = {
  projectId: string;
  slug: string;
  title: string;
  versionId: string;
  versionNumber: string;
  filename: string;
  relativePath: string;
  sha512: string | null;
  loader: string;
  gameVersion: string | null;
  source: 'modrinth' | 'curseforge' | 'geysermc';
  dependency: boolean;
  enabled: boolean;
  installedAt: string;
  missing?: boolean;
  sizeBytes: number;
};

export type UnmanagedAddon = {
  filename: string;
  relativePath: string;
  enabled: boolean;
  sizeBytes: number;
};

export type InstalledAddonResponse = AddonCapability & {
  entries: InstalledAddon[];
  unmanaged: UnmanagedAddon[];
};

export type AddonUpdate = {
  source: AddonProvider;
  projectId: string;
  title: string;
  currentVersion: string;
  latestVersion: string;
  latestVersionId: string;
};

export type CrossplayInstallResponse = {
  installed: InstalledAddon[];
  status: {
    installedAt: string;
    coreType: string;
    platform: string;
    minecraftVersion: string | null;
    bedrockPort: number;
    authType: string;
    restartRequired: boolean;
    nextSteps: string[];
  };
};

export type UserAccount = {
  id: number;
  username: string;
  role: 'admin' | 'operator';
  enabled: number | boolean;
  sessionDurationMinutes: number;
  idleTimeoutMinutes: number;
  activeSessions: number;
  createdAt: string;
  updatedAt: string;
};

export type HostStatus = {
  at: number;
  cpu: number;
  memory: number;
  freeMemory: number;
  totalMemory: number;
  hostname: string;
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCount: number;
  uptime: number;
  history: MetricPoint[];
};

export type PanelOverview = {
  nodeVersion: string;
  panelVersion: string;
  loginUser: string;
  currentTime: string;
  timezone: string;
  utcOffsetMinutes: number;
  osVersion: string;
  panelMemoryBytes: number;
  sqliteMemoryBytes: number;
  sqliteMemoryEstimated: boolean;
  bindAddress: string;
  accessUrls: string[];
  lanAccessUrl: string | null;
};

export type DashboardResponse = {
  instances: Instance[];
  backupCount: number;
  backupBytes: number;
  host: HostStatus;
  panel: PanelOverview;
};

export type ModpackProvider = 'modrinth' | 'curseforge' | 'archive';

export type ModpackProviderStatus = {
  provider: ModpackProvider;
  configured: boolean;
  message: string;
  mode?: 'official';
  directInstall?: boolean;
};

export type ModpackSearchResult = {
  provider: ModpackProvider;
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  follows: number;
  updatedAt: string;
  categories: string[];
  versions: string[];
  serverSide: string;
  projectUrl: string | null;
  distributionAllowed: boolean;
};

export type ModpackSearchResponse = {
  provider: ModpackProvider;
  configured: boolean;
  offset: number;
  limit: number;
  total: number;
  results: ModpackSearchResult[];
};

export type ModpackVersion = {
  provider: ModpackProvider;
  versionId: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha';
  publishedAt: string;
  downloads: number;
  gameVersions: string[];
  loaders: string[];
  filename: string;
  sizeBytes: number;
  serverPackAvailable?: boolean;
};

export type CurseForgeUrlResolveResponse = {
  provider: 'curseforge';
  project: ModpackSearchResult;
  versions: ModpackVersion[];
  selectedVersionId: string | null;
  sourceUrl: string;
};


export type ArchiveImportInfo = {
  token: string;
  source: 'upload' | 'url';
  sourceUrl: string | null;
  fileName: string;
  sizeBytes: number;
  kind: 'mrpack' | 'server-pack' | 'curseforge-export' | 'unknown-zip';
  packName: string;
  minecraftVersion: string | null;
  loader: 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt' | null;
  loaderVersion: string | null;
  installable: boolean;
  fileCount: number;
  warnings: string[];
  expiresAt: string;
};

export type AuditRow = {
  id: number;
  username: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: string | null;
  createdAt: string;
};

export type AuditResponse = {
  rows: AuditRow[];
  total: number;
  page: number;
  limit: number;
  actions: string[];
};

/** 公開品牌設定可在登入前讀取，不包含管理員帳號或私密網路資料。 */
export type PublicPanelSettings = {
  loginTitle: string;
  loginSubtitle: string;
  backgroundUrl: string | null;
  backgroundOpacity: number;
};

/** 管理設定頁額外顯示 PORT、綁定 IP 與主機可用網卡位址。 */
export type AdminPanelSettings = PublicPanelSettings & {
  port: number;
  bindIp: string;
  effectiveBindIp: string;
  availableIpv4: string[];
  restartRequired: boolean;
  backupStorageDirectory: string;
  backupStorageDefaultDirectory: string;
  backupStorageIsDefault: boolean;
  backupStorageExists: boolean;
  backupStorageWritable: boolean;
  backupStorageFreeBytes: number | null;
  curseForgeConfigured: boolean;
  curseForgeKeyHint: string | null;
  curseForgeKeyStorage: 'encrypted-sqlite';
};

/** Discord integration response and per-instance bridge settings. */
export type DiscordBotState = 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error';


export type DiscordCommandKey = string;
export type DiscordCommandRisk = 'read-only' | 'server-control' | 'world-control' | 'player-control';
export type DiscordCommandCategory = 'panel-query' | 'panel-control' | 'minecraft-console';
export type DiscordCommandDescriptor = {
  key: DiscordCommandKey;
  label: string;
  description: string;
  usage: string;
  category: DiscordCommandCategory;
  risk: DiscordCommandRisk;
  available: boolean;
  reason: string;
  requiresRunning: boolean;
  detectedCommand: string | null;
  recommended: boolean;
  dynamic?: boolean;
  source?: string;
};
export type DiscordCommandAnalysis = {
  analyzedAt: string;
  software: string;
  softwareLabel: string;
  detectedBy: string;
  evidence: string[];
  commands: DiscordCommandDescriptor[];
};

export type DiscordIntegrationSettings = {
  instanceId: number;
  instanceName: string;
  enabled: boolean;
  configured: boolean;
  webhookHint: string | null;
  displayName: string;
  notifyServerStatus: boolean;
  notifyPlayerJoinLeave: boolean;
  notifyPlayerChat: boolean;
  notifyWarnings: boolean;
  botEnabled: boolean;
  botConfigured: boolean;
  botTokenHint: string | null;
  botGuildId: string;
  botChannelId: string;
  relayDiscordToMinecraft: boolean;
  allowRemoteCommands: boolean;
  commandPrefix: string;
  playerRoleIds: string;
  adminRoleIds: string;
  allowedUserIds: string;
  enabledCommands: DiscordCommandKey[];
  playerCommands: DiscordCommandKey[];
  commandAnalysis: DiscordCommandAnalysis;
  commandAnalysisAt: string | null;
  channelTopicEnabled: boolean;
  channelTopicIntervalSeconds: 15 | 30 | 60;
  channelTopicLastUpdatedAt: string | null;
  channelTopicLastError: string | null;
  serverSoftware: string;
  serverSoftwareLabel: string;
  serverSoftwareDetectedBy: string;
  tpsSupported: boolean;
  tpsCommand: string | null;
  botState: DiscordBotState;
  botUserTag: string | null;
  botLastConnectedAt: string | null;
  botLastError: string | null;
  lastSentAt: string | null;
  lastError: string | null;
};

export type DiscordIntegrationResponse = {
  version: '1.0.5';
  direction: 'bidirectional';
  integrations: DiscordIntegrationSettings[];
};

export type DiscordSecretRevealResponse = {
  field: 'webhookUrl' | 'botToken';
  value: string;
};


export type DiscordTpsResult = {
  supported: boolean;
  running: boolean;
  software: string;
  softwareLabel: string;
  detectedBy: string;
  command: string | null;
  currentTps: number | null;
  mspt: number | null;
  lines: string[];
  checkedAt: string;
  message: string;
};
