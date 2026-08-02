/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案屬於面板原始碼；重要流程、輸入輸出與安全性判斷均應保留註解。
 * 維護原則：修改功能時同步更新相關註解，避免註解與實際行為不一致。
 */

import fs from 'node:fs';
import path from 'node:path';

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

const bool = (key: string, label: string, description: string, category: PropertyCategory, defaultValue: boolean, warning?: string): PropertyDefinition =>
  ({ key, label, description, category, type: 'boolean', defaultValue: String(defaultValue), warning });
const number = (key: string, label: string, description: string, category: PropertyCategory, defaultValue: number, min?: number, max?: number, step = 1, warning?: string): PropertyDefinition =>
  ({ key, label, description, category, type: 'number', defaultValue: String(defaultValue), min, max, step, warning });
const text = (key: string, label: string, description: string, category: PropertyCategory, defaultValue = '', type: PropertyType = 'text', warning?: string): PropertyDefinition =>
  ({ key, label, description, category, type, defaultValue, warning });
const select = (key: string, label: string, description: string, category: PropertyCategory, defaultValue: string, options: Array<[string, string]>): PropertyDefinition =>
  ({ key, label, description, category, type: 'select', defaultValue, options: options.map(([value, optionLabel]) => ({ value, label: optionLabel })) });

// Based on the current Paper server.properties reference. Unknown or plugin-added
// keys are preserved verbatim even when they are not represented below.
export const serverPropertyDefinitions: PropertyDefinition[] = [
  text('motd', '伺服器描述 MOTD', '顯示在 Minecraft 多人伺服器清單中的文字。', 'basic', 'A Minecraft Server'),
  text('server-ip', '綁定 IP', '留白會監聽所有網路介面；多數環境建議保持空白。', 'basic'),
  number('server-port', '遊戲連接埠', '玩家連線使用的 TCP 連接埠。', 'basic', 25565, 1, 65535),
  number('max-players', '最大玩家數', '可同時在線的玩家上限。', 'basic', 20, 1, 10000),
  bool('enable-status', '顯示伺服器狀態', '允許客戶端在伺服器清單查詢 MOTD、版本與玩家數。', 'basic', true),
  bool('hide-online-players', '隱藏在線玩家名單', '狀態查詢不回傳在線玩家名稱。', 'basic', false),
  text('bug-report-link', '錯誤回報網址', '顯示在客戶端「回報伺服器錯誤」按鈕的網址。', 'basic'),
  bool('enable-code-of-conduct', '啟用行為準則', '從 codeofconduct 資料夾載入各語言的伺服器行為準則。', 'basic', false),

  text('level-name', '世界資料夾名稱', '主要世界存檔的資料夾名稱。更改後會載入或建立另一個世界。', 'world', 'world', 'text', '更改此值不會自動搬移舊世界。'),
  text('level-seed', '世界種子碼', '留白會隨機產生；通常只在建立新世界前設定。', 'world'),
  select('level-type', '世界類型', '新世界使用的世界生成器類型。', 'world', 'minecraft:normal', [
    ['minecraft:normal', '一般（minecraft:normal）'], ['normal', '一般（舊格式）'], ['default', '預設（舊格式）'], ['minecraft:flat', '超平坦'], ['flat', '超平坦（舊格式）'], ['minecraft:large_biomes', '大型生態域'], ['large_biomes', '大型生態域（舊格式）'], ['minecraft:amplified', '放大化'], ['amplified', '放大化（舊格式）'], ['minecraft:single_biome_surface', '單一生態域'], ['single_biome_surface', '單一生態域（舊格式）'], ['buffet', 'Buffet（舊格式）'], ['default_1_1', 'Default 1.1（舊格式）'], ['customized', 'Customised（舊格式）'],
  ]),
  text('generator-settings', '生成器設定 JSON', '自訂世界生成器使用的 JSON 字串。', 'world', '{}', 'textarea'),
  bool('generate-structures', '生成結構', '新區塊是否生成村莊、要塞等結構。', 'world', true),
  number('max-world-size', '最大世界半徑', '限制新生成區塊可到達的最大世界半徑。', 'world', 29999984, 1, 29999984),
  text('initial-enabled-packs', '初始啟用資料包', '建立世界時預設啟用的資料包，以逗號分隔。', 'world', 'vanilla'),
  text('initial-disabled-packs', '初始停用資料包', '建立世界時不自動啟用的資料包，以逗號分隔。', 'world'),
  select('region-file-compression', '區域檔壓縮', '世界 region 檔案的壓縮方式。', 'world', 'deflate', [['deflate', 'Deflate'], ['lz4', 'LZ4'], ['gzip', 'Gzip（Paper）'], ['none', '不壓縮']]),
  bool('sync-chunk-writes', '同步寫入區塊', '同步寫入世界區塊；Paper 預設可能由其他系統設定控制。', 'world', true),

  select('gamemode', '預設遊戲模式', '新玩家首次加入時使用的遊戲模式。', 'players', 'survival', [['survival', '生存'], ['creative', '創造'], ['adventure', '冒險'], ['spectator', '旁觀']]),
  select('difficulty', '遊戲難度', '世界的預設難度。', 'players', 'easy', [['peaceful', '和平'], ['easy', '簡單'], ['normal', '普通'], ['hard', '困難']]),
  bool('hardcore', '極限模式', '玩家死亡後會切換為旁觀模式。', 'players', false),
  bool('force-gamemode', '強制預設模式', '玩家每次登入時重設為預設遊戲模式。', 'players', false),
  bool('pvp', '允許 PVP', '玩家之間可以互相造成傷害。', 'players', true),
  bool('white-list', '啟用白名單', '只有白名單中的玩家可以加入。', 'players', false),
  bool('enforce-whitelist', '立即強制白名單', '白名單移除玩家後，立即將其踢出伺服器。', 'players', false),
  bool('allow-flight', '允許飛行', '避免使用模組或插件飛行的玩家被伺服器踢出。', 'players', false),
  number('player-idle-timeout', '閒置踢出時間', '玩家閒置多少分鐘後踢出；0 表示停用。', 'players', 0, 0, 100000),
  number('spawn-protection', '出生點保護', '出生點周圍保護半徑；0 表示停用。', 'players', 16, 0, 10000),
  bool('enable-command-block', '啟用命令方塊', '允許命令方塊執行指令。', 'players', false),
  number('op-permission-level', 'OP 權限等級', '使用 /op 取得的預設權限等級。', 'players', 4, 0, 4),
  number('function-permission-level', '函數權限等級', '資料包函數的預設權限等級。', 'players', 2, 1, 4),
  bool('broadcast-console-to-ops', '向 OP 廣播控制台輸出', '將控制台指令輸出傳送給在線 OP。', 'players', true),
  bool('broadcast-rcon-to-ops', '向 OP 廣播 RCON 輸出', '將 RCON 指令輸出傳送給在線 OP。', 'players', true),

  number('view-distance', '視距', '傳送給玩家的世界區塊半徑。', 'network', 10, 3, 32),
  number('simulation-distance', '模擬距離', '實體與世界刻更新的區塊半徑。', 'network', 10, 3, 32),
  number('entity-broadcast-range-percentage', '實體廣播距離比例', '控制實體傳送給客戶端的距離比例。', 'network', 100, 10, 1000),
  number('network-compression-threshold', '封包壓縮門檻', '封包大於多少 Bytes 時壓縮；負數停用壓縮。', 'network', 256, -1, 65535),
  number('rate-limit', '封包速率限制', '允許的封包速率；0 表示停用。', 'network', 0, 0, 1000000),
  bool('use-native-transport', '原生網路傳輸', 'Linux 使用原生傳輸以改善網路效能。', 'network', true),
  bool('accept-transfers', '接受伺服器轉移', '允許其他伺服器透過 transfer 封包將玩家轉入。', 'network', false),
  number('pause-when-empty-seconds', '空服暫停秒數', '無玩家在線多久後暫停；-1 停用。插件伺服器通常建議停用。', 'network', -1, -1, 86400),

  bool('online-mode', '正版驗證', '向 Minecraft 帳號服務驗證玩家身分。公開伺服器建議啟用。', 'security', true, '關閉會允許未驗證身分加入，並增加冒名風險。'),
  bool('enforce-secure-profile', '強制安全玩家資料', '拒絕沒有 Mojang 簽署公開金鑰的玩家。', 'security', true),
  bool('prevent-proxy-connections', '阻擋代理連線差異', '比對驗證服務與玩家來源網路；可能造成誤判。', 'security', false),
  bool('log-ips', '記錄玩家 IP', '是否在伺服器日誌中記錄玩家 IP 位址。', 'security', true),
  number('chat-spam-threshold-seconds', '聊天洗頻門檻', '每秒訊息數達到此值時踢出；0 停用。', 'security', 10, 0, 10000),
  number('command-spam-threshold-seconds', '指令洗頻門檻', '每秒指令數達到此值時踢出；0 停用。', 'security', 10, 0, 10000),

  bool('enable-query', '啟用 Query', '提供 GameSpy4 Query 伺服器資訊查詢。', 'remote', false),
  number('query.port', 'Query 連接埠', 'Query 服務使用的 UDP 連接埠。', 'remote', 25565, 1, 65535),
  bool('enable-rcon', '啟用 RCON', '允許遠端程式存取伺服器控制台。', 'remote', false, 'RCON 沒有加密，請限制防火牆來源並使用高強度密碼。'),
  number('rcon.port', 'RCON 連接埠', 'RCON 服務監聽的 TCP 連接埠。', 'remote', 25575, 1, 65535),
  text('rcon.password', 'RCON 密碼', '啟用 RCON 時必須設定高強度密碼。', 'remote', '', 'password'),
  bool('enable-jmx-monitoring', '啟用 JMX 監控', '公開平均 Tick 時間等 JMX 指標，仍需 JVM 參數配合。', 'remote', false),
  bool('management-server-enabled', '啟用管理協定', '啟用 Minecraft Server Management Protocol。', 'remote', false, '這是進階管理介面，請確認 TLS、密鑰與防火牆。'),
  text('management-server-host', '管理協定主機', '管理協定綁定的主機名稱或 IP。', 'remote', 'localhost'),
  number('management-server-port', '管理協定連接埠', '0 代表由伺服器選擇連接埠。', 'remote', 0, 0, 65535),
  text('management-server-secret', '管理協定密鑰', '40 字元英數密鑰；留白時由伺服器自動產生。', 'remote', '', 'password'),
  bool('management-server-tls-enabled', '管理協定 TLS', '是否使用 TLS 保護管理協定。', 'remote', true),
  text('management-server-tls-keystore', 'TLS Keystore 路徑', '啟用管理協定 TLS 時使用的 Keystore 檔案。', 'remote'),
  text('management-server-tls-keystore-password', 'TLS Keystore 密碼', '管理協定 TLS Keystore 的密碼。', 'remote', '', 'password'),
  number('status-heartbeat-interval', '管理狀態心跳間隔', '管理協定發送狀態心跳的間隔；0 停用。', 'remote', 0, 0, 86400),

  text('resource-pack', '資源包網址', '玩家加入時下載的資源包 HTTPS 網址。', 'resource-pack'),
  text('resource-pack-id', '資源包 UUID', '伺服器資源包的 UUID。', 'resource-pack'),
  text('resource-pack-sha1', '資源包 SHA-1', '用於驗證玩家下載到正確資源包。', 'resource-pack'),
  text('resource-pack-prompt', '資源包提示文字', '提示玩家下載資源包時顯示的訊息。', 'resource-pack', '', 'textarea'),
  bool('require-resource-pack', '強制使用資源包', '拒絕不接受指定資源包的玩家。', 'resource-pack', false),

  number('max-tick-time', 'Watchdog 最大 Tick 時間', '單一 Tick 超過此毫秒數時強制關閉；-1 停用 Watchdog。', 'advanced', 60000, -1, 3600000, 1, '停用 Watchdog 可能讓卡死的伺服器無法自行結束。'),
  number('max-chained-neighbor-updates', '連鎖鄰居更新上限', '限制連續方塊鄰居更新數量；負數停用限制。', 'advanced', 1000000, -1, 2147483647),
  bool('debug', '除錯模式', '啟用更多伺服器除錯輸出。', 'advanced', false),
  text('text-filtering-config', '文字過濾設定路徑', '文字過濾服務設定檔路徑；留白停用。', 'advanced'),
  select('text-filtering-version', '文字過濾格式版本', '文字過濾設定檔格式版本。', 'advanced', '0', [['0', '版本 0'], ['1', '版本 1']]),
];

export type ServerProfileId = 'paper' | 'purpur' | 'folia' | 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'velocity' | 'modded' | 'custom';

export type ServerPropertyProfile = {
  id: ServerProfileId;
  label: string;
  detectedBy: string;
  minecraftVersion: string | null;
  definitionCount: number;
  curatedDefinitionCount: number;
  actualKeyCount: number;
  notes: string[];
};

const paperOnlyKeys = new Set(['chat-spam-threshold-seconds', 'command-spam-threshold-seconds']);
const versionMinimums: Record<string, string> = {
  'simulation-distance': '1.18',
  'enforce-secure-profile': '1.19',
  'accept-transfers': '1.20.5',
  'region-file-compression': '1.20.5',
};

function parseAll(content: string) {
  const parsed: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    parsed[line.slice(0, index).trim()] = line.slice(index + 1);
  }
  return parsed;
}

function compareVersions(left: string, right: string) {
  const a = left.match(/\d+/g)?.map(Number) ?? [];
  const b = right.match(/\d+/g)?.map(Number) ?? [];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function listTopLevel(directory: string) {
  try { return fs.readdirSync(directory, { withFileTypes: true }); }
  catch { return []; }
}

function hasPath(directory: string, relative: string) {
  return fs.existsSync(path.join(directory, ...relative.split('/')));
}

function readInstallMetadata(directory: string) {
  try { return JSON.parse(fs.readFileSync(path.join(directory, 'blockpilot-install.json'), 'utf8')) as Record<string, unknown>; }
  catch { return {}; }
}

function detectVersion(directory: string, configuredVersion?: string | null) {
  if (configuredVersion?.trim()) return configuredVersion.trim();
  const install = readInstallMetadata(directory);
  if (typeof install.minecraftVersion === 'string') return install.minecraftVersion;
  const log = path.join(directory, 'logs', 'latest.log');
  if (fs.existsSync(log)) {
    const tail = fs.readFileSync(log, 'utf8').slice(-1024 * 1024);
    const matches = [
      tail.match(/\(MC:\s*([0-9][\w.-]*)\)/i),
      tail.match(/Starting minecraft server version\s+([0-9][\w.-]*)/i),
      tail.match(/Minecraft Version:\s*([0-9][\w.-]*)/i),
    ];
    for (const match of matches) if (match?.[1]) return match[1];
  }
  return null;
}

export function detectServerProfile(directory: string, configuredCore?: string | null, configuredVersion?: string | null) {
  const resolved = path.resolve(directory);
  const entries = listTopLevel(resolved);
  const names = entries.map((entry) => entry.name.toLowerCase());
  const jars = names.filter((name) => name.endsWith('.jar'));
  const install = readInstallMetadata(resolved);
  const provider = typeof install.provider === 'string' ? install.provider.toLowerCase() : '';
  const stored = (configuredCore ?? '').toLowerCase();
  let id: ServerProfileId = 'custom';
  let detectedBy = '無法判定核心，依實際 server.properties 鍵值建立介面';

  const choose = (value: ServerProfileId, reason: string) => { id = value; detectedBy = reason; };
  if (provider === 'velocity' || stored === 'velocity' || names.includes('velocity.toml') || jars.some((name) => name.includes('velocity'))) choose('velocity', 'Velocity 設定檔、安裝紀錄或 JAR');
  else if (provider === 'folia' || stored === 'folia' || jars.some((name) => name.includes('folia'))) choose('folia', 'Folia 安裝紀錄、資料庫或 JAR');
  else if (provider === 'paper' || stored === 'paper' || jars.some((name) => name.includes('paper'))) choose('paper', 'BlockPilot 安裝紀錄、資料庫或 Paper JAR');
  else if (stored === 'purpur' || jars.some((name) => name.includes('purpur'))) choose('purpur', 'Purpur JAR 或資料庫核心類型');
  else if (stored === 'neoforge' || jars.some((name) => name.includes('neoforge')) || hasPath(resolved, 'libraries/net/neoforged')) choose('neoforge', 'NeoForge JAR／libraries 結構');
  else if (stored === 'forge' || jars.some((name) => /(^|[-_])forge/.test(name)) || hasPath(resolved, 'libraries/net/minecraftforge')) choose('forge', 'Forge JAR／libraries 結構');
  else if (stored === 'fabric' || jars.some((name) => name.includes('fabric')) || hasPath(resolved, '.fabric') || hasPath(resolved, 'libraries/net/fabricmc')) choose('fabric', 'Fabric Loader JAR／資料夾結構');
  else if (stored === 'vanilla') choose('vanilla', '資料庫核心類型');
  else if (names.includes('mods')) choose('modded', '偵測到 mods 資料夾，但無法判定模組載入器');
  else if (stored === 'custom') {
    if (names.includes('plugins') || hasPath(resolved, 'config/paper-global.yml') || names.includes('paper.yml')) choose('paper', '偵測到 Paper／Bukkit 插件與設定結構');
    else if (jars.length && fs.existsSync(path.join(resolved, 'server.properties'))) choose('vanilla', '偵測到一般 Minecraft Server JAR 與 server.properties');
  }

  const labels: Record<ServerProfileId, string> = {
    paper: 'Paper', purpur: 'Purpur（Paper 相容）', folia: 'Folia（Paper 設定相容）', vanilla: 'Vanilla 一般伺服器', fabric: 'Fabric 模組伺服器',
    forge: 'Forge 模組伺服器', neoforge: 'NeoForge 模組伺服器', velocity: 'Velocity 代理伺服器', modded: '未識別模組伺服器', custom: '自訂伺服器',
  };
  const notes: Record<ServerProfileId, string[]> = {
    paper: ['使用完整 71 項 Paper server.properties 描述；檔案中若出現新鍵值也會動態加入。Paper 額外設定仍位於 config/paper-global.yml 與世界設定檔。'],
    purpur: ['Purpur 相容完整 71 項 Paper server.properties 描述；Purpur 額外功能位於 purpur.yml。'],
    folia: ['Folia 使用 Paper 相容的 server.properties；Folia 區域執行緒設定與插件相容性需另外確認。'],
    vanilla: ['以這台 Vanilla 伺服器實際生成的 server.properties 全部鍵值為準，避免顯示其他版本不存在的項目。'],
    fabric: ['以這台 Fabric 伺服器實際生成的 server.properties 全部鍵值為準；各模組通常另外寫入 config/。'],
    forge: ['以這台 Forge 伺服器實際生成的 server.properties 全部鍵值為準；模組設定通常位於 config/ 與世界 serverconfig/。'],
    neoforge: ['以這台 NeoForge 伺服器實際生成的 server.properties 全部鍵值為準；模組設定通常位於 config/。'],
    velocity: ['Velocity 不使用 server.properties；代理設定位於 velocity.toml，本頁不會建立遊戲世界設定。'],
    modded: ['目前無法判定載入器；介面仍會完整顯示這台伺服器實際 server.properties 的所有鍵值。'],
    custom: ['只會加入安全的共通設定與 server.properties 內實際存在的鍵值。'],
  };
  return { id, label: labels[id], detectedBy, minecraftVersion: detectVersion(resolved, configuredVersion), notes: notes[id] };
}

function inferredDefinition(key: string, value: string): PropertyDefinition {
  const boolean = value === 'true' || value === 'false';
  const numeric = value.trim() !== '' && Number.isFinite(Number(value));
  return {
    key,
    label: key,
    description: '此設定由目前伺服器的 server.properties 實際檔案偵測，BlockPilot 尚未提供專用中文說明。',
    category: 'advanced',
    type: boolean ? 'boolean' : numeric ? 'number' : value.length > 100 ? 'textarea' : 'text',
    defaultValue: value,
    source: 'file',
  };
}

function profileDefinitions(profileId: ServerProfileId, version: string | null, parsed: Record<string, string>) {
  const paperCompatible = profileId === 'paper' || profileId === 'purpur' || profileId === 'folia';
  if (profileId === 'velocity') return [];
  const actualKeys = new Set(Object.keys(parsed));
  const safeCommonKeys = new Set([
    'motd', 'server-ip', 'server-port', 'max-players', 'level-name', 'level-seed', 'level-type', 'generator-settings',
    'generate-structures', 'gamemode', 'difficulty', 'hardcore', 'pvp', 'white-list', 'online-mode', 'allow-flight',
    'view-distance', 'simulation-distance', 'spawn-protection', 'enable-command-block', 'enable-rcon', 'rcon.port',
    'rcon.password', 'enable-query', 'query.port', 'max-tick-time', 'resource-pack', 'resource-pack-sha1',
  ]);

  // Paper and Purpur expose the full maintained Paper profile. Other server
  // types use their real server.properties as the source of truth because the
  // available keys vary primarily by Minecraft version and generated file,
  // not merely by the mod loader name.
  const definitions: PropertyDefinition[] = serverPropertyDefinitions.filter((definition) => {
    if (paperCompatible) return true;
    if (actualKeys.size > 0) return actualKeys.has(definition.key);
    return safeCommonKeys.has(definition.key);
  }).filter((definition) => {
    const minimum = versionMinimums[definition.key];
    if (!paperCompatible && actualKeys.size === 0 && version && minimum && compareVersions(version, minimum) < 0) return false;
    return true;
  }).map((definition) => {
    if (!paperCompatible && definition.key === 'region-file-compression') {
      return { ...definition, source: 'profile' as const, options: definition.options?.filter((option) => option.value !== 'gzip') };
    }
    return { ...definition, source: 'profile' as const };
  });

  const known = new Set(definitions.map((definition) => definition.key));
  for (const [key, value] of Object.entries(parsed)) {
    if (known.has(key)) continue;
    // Keep every key that the selected server actually generated, including
    // settings introduced by another Minecraft version or custom core.
    definitions.push(inferredDefinition(key, value));
  }
  return definitions;
}

export function readServerProperties(directory: string, configuredCore?: string | null, configuredVersion?: string | null) {
  const file = path.join(directory, 'server.properties');
  const exists = fs.existsSync(file);
  const content = exists ? fs.readFileSync(file, 'utf8') : '';
  const parsed = parseAll(content);
  const detected = detectServerProfile(directory, configuredCore, configuredVersion);
  const definitions = profileDefinitions(detected.id, detected.minecraftVersion, parsed);
  const values = Object.fromEntries(definitions.map((definition) => [definition.key, parsed[definition.key] ?? definition.defaultValue]));
  const definitionMap = new Map(definitions.map((definition) => [definition.key, definition]));
  const unmanaged = Object.fromEntries(Object.entries(parsed).filter(([key]) => !definitionMap.has(key)));
  const profile: ServerPropertyProfile = {
    ...detected,
    definitionCount: definitions.length,
    curatedDefinitionCount: definitions.filter((definition) => definition.source !== 'file').length,
    actualKeyCount: Object.keys(parsed).length,
  };
  return { exists, path: file, content, values, unmanaged, presentKeys: Object.keys(parsed), definitions, profile };
}

export function validateManagedProperties(input: unknown, definitions: PropertyDefinition[] = serverPropertyDefinitions) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('設定內容格式不正確');
  const definitionMap = new Map(definitions.map((definition) => [definition.key, definition]));
  const result: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const definition = definitionMap.get(key);
    if (!definition) continue;
    const value = String(raw ?? '').replace(/[\r\n]/g, ' ');
    if (definition.type === 'boolean' && value !== 'true' && value !== 'false') throw new Error(`${definition.label} 必須是開啟或關閉`);
    if (definition.type === 'number') {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) throw new Error(`${definition.label} 必須是數字`);
      if (definition.min != null && numeric < definition.min) throw new Error(`${definition.label} 不能小於 ${definition.min}`);
      if (definition.max != null && numeric > definition.max) throw new Error(`${definition.label} 不能大於 ${definition.max}`);
    }
    if (definition.type === 'select' && !definition.options?.some((option) => option.value === value)) throw new Error(`${definition.label} 的選項無效`);
    result[key] = value;
  }
  return result;
}

export function writeServerProperties(directory: string, patch: Record<string, string>, definitions: PropertyDefinition[]) {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'server.properties');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# Minecraft server properties\n';
  const safePatch = validateManagedProperties(patch, definitions);
  const written = new Set<string>();
  const lines = existing.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const index = line.indexOf('=');
    if (index < 1) return line;
    const key = line.slice(0, index).trim();
    if (!(key in safePatch)) return line;
    written.add(key);
    return `${key}=${safePatch[key]}`;
  });
  for (const [key, value] of Object.entries(safePatch)) if (!written.has(key)) lines.push(`${key}=${value}`);
  fs.writeFileSync(file, `${lines.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
  return true;
}
