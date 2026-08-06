/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：檢查公開原始碼包是否混入執行資料、建置產物、二進位檔、舊版發行文件或不應公開的製作痕跡。
 * 維護原則：只檢查可由版本控制穩定判斷的規則，不讀取或輸出任何私密內容。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

/** 遞迴取得實際檔案；符號連結不跟隨，避免檢查跳出專案根目錄。 */
function filesUnder(directory) {
  if (!fs.existsSync(directory)) return [];
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) output.push(...filesUnder(target));
    if (entry.isFile()) output.push(target);
  }
  return output;
}

/** 這些路徑是執行資料、建置產物或舊版文件，不應存在於公開原始碼提交。 */
const forbiddenPaths = [
  '.env',
  'node.exe',
  'node_app.exe',
  'BlockPilot-Start.exe',
  'apps/api/dist',
  'apps/web/dist',
  'apps/web/tsconfig.app.tsbuildinfo',
  'release',
  'docs/releases',
  'CHANGELOG.md',
  'DEV_LOG.md',
  'DEVELOPMENT_LOG.md',
  'INTERNAL_NOTES.md',
  'REVIEW_NOTES.md',
  'docs/internal',
  'docs/review',
];
for (const relative of forbiddenPaths) {
  if (fs.existsSync(path.join(root, relative))) failures.push(`不應提交：${relative}`);
}

/** 公開倉庫必須提供三語 README、單一整體發行說明與 Windows 原始碼啟動器。 */
const requiredFiles = [
  'README.md',
  'README.zh-TW.md',
  'README.zh-CN.md',
  'RELEASE_NOTES.md',
  'LICENSE',
  'NOTICE',
  'THIRD_PARTY_NOTICES.md',
  'Start-BlockPilot.bat',
  'Start-BlockPilot-EN.bat',
  'Start-BlockPilot-TW.bat',
  'Start-BlockPilot-ZH.bat',
  'scripts/windows/Start-BlockPilot-API.cmd',
  'scripts/windows/Install-Dependencies.ps1',
];
for (const relative of requiredFiles) {
  if (!fs.existsSync(path.join(root, relative))) failures.push(`缺少必要公開文件：${relative}`);
}

/** 語言選擇器必須能正確轉交到英文、繁體中文與簡體中文啟動器。 */
const windowsSelectorPath = path.join(root, 'Start-BlockPilot.bat');
if (fs.existsSync(windowsSelectorPath)) {
  const selector = fs.readFileSync(windowsSelectorPath, 'utf8');
  if (!/^@echo off\r?\nREM SPDX-License-Identifier: Apache-2.0\r?\nREM BlockPilot Minecraft Panel/m.test(selector)) failures.push('Start-BlockPilot.bat 缺少 Apache-2.0 檔頭說明');
  if (!/Start-BlockPilot-EN\.bat/i.test(selector)) failures.push('Start-BlockPilot.bat 未連結英文啟動器');
  if (!/Start-BlockPilot-TW\.bat/i.test(selector)) failures.push('Start-BlockPilot.bat 未連結繁體中文啟動器');
  if (!/Start-BlockPilot-ZH\.bat/i.test(selector)) failures.push('Start-BlockPilot.bat 未連結簡體中文啟動器');
}

/** 三個語言啟動器都必須具備 npm 偵測、相依套件安裝、建置與雙控制台啟動流程。 */
for (const relative of ['Start-BlockPilot-EN.bat', 'Start-BlockPilot-TW.bat', 'Start-BlockPilot-ZH.bat']) {
  const target = path.join(root, relative);
  if (!fs.existsSync(target)) continue;
  const launcher = fs.readFileSync(target, 'utf8');
  if (!/^@echo off\r?\nREM SPDX-License-Identifier: Apache-2.0\r?\nREM BlockPilot Minecraft Panel/m.test(launcher)) failures.push(`${relative} 缺少 Apache-2.0 檔頭說明`);
  if (!/where npm/i.test(launcher)) failures.push(`${relative} 缺少 npm 偵測`);
  if (!/Install-Dependencies\.ps1/i.test(launcher)) failures.push(`${relative} 缺少相依套件安裝輔助程式`);
  if (!/Start-BlockPilot-API\.cmd/i.test(launcher) || !/start "BlockPilotMC API/i.test(launcher)) failures.push(`${relative} 缺少獨立 API 控制台啟動流程`);
  if (!/WEB/i.test(launcher) || !/api\/health/i.test(launcher)) failures.push(`${relative} 缺少 WEB 控制台或 API 就緒檢查`);
}

const launcherLocales = new Map([
  ['Start-BlockPilot-EN.bat', 'en'],
  ['Start-BlockPilot-TW.bat', 'zh-TW'],
  ['Start-BlockPilot-ZH.bat', 'zh-CN'],
]);
for (const [relative, locale] of launcherLocales) {
  const launcher = fs.readFileSync(path.join(root, relative), 'utf8');
  if (!launcher.includes(`Start-BlockPilot-API.cmd" ${locale}`)) failures.push(`${relative} 未將 ${locale} 傳入 API 控制台`);
}


/** API 輔助啟動器必須直接執行 app.js，且 API 預設不得輸出高頻成功輪詢紀錄。 */
const windowsApiLauncher = fs.readFileSync(path.join(root, 'scripts/windows/Start-BlockPilot-API.cmd'), 'utf8');
const apiEntrySource = fs.readFileSync(path.join(root, 'apps/api/src/index.ts'), 'utf8');
if (!/node app\.js/i.test(windowsApiLauncher)) failures.push('Windows API 控制台未直接啟動 app.js');
if (!windowsApiLauncher.includes('BLOCKPILOT_LOCALE=%~1')) failures.push('Windows API 控制台未接收語言參數');
if (!fs.readFileSync(path.join(root, 'app.js'), 'utf8').includes('BLOCKPILOT_LOCALE')) failures.push('app.js 未依啟動器語言切換 API 訊息');
if (!apiEntrySource.includes('disableRequestLogging: true')) failures.push('API 未停用高頻預設請求紀錄');
if (!apiEntrySource.includes("request.url.split('?', 1)[0]")) failures.push('API 重要請求紀錄未移除查詢字串');

/** Windows dependency helper must keep verbose native-build logs out of the launcher and provide localized diagnostics. */
const windowsDependencyInstaller = fs.readFileSync(path.join(root, 'scripts/windows/Install-Dependencies.ps1'), 'utf8');
if (!windowsDependencyInstaller.includes('npm-install.log')) failures.push('Windows 相依套件安裝器未保存完整 npm 日誌');
if (!windowsDependencyInstaller.includes("@('ci', '--no-audit', '--fund=false')")) failures.push('Windows 相依套件安裝器未使用 package-lock 可重現安裝');
if (!windowsDependencyInstaller.includes('Test-PythonAvailable')) failures.push('Windows 相依套件安裝器缺少 Python 備援檢查');
if (!windowsDependencyInstaller.includes('Microsoft.VisualStudio.Component.VC.Tools.x86.x64')) failures.push('Windows 相依套件安裝器缺少 Visual C++ Build Tools 備援檢查');
if (!windowsDependencyInstaller.includes('zh-TW') || !windowsDependencyInstaller.includes('zh-CN')) failures.push('Windows 相依套件安裝器缺少繁中或簡中訊息');


/** 公開授權必須在 LICENSE、NOTICE、套件資訊與三語 README 中保持一致。 */
const licenseText = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
if (!/Apache License\s+Version 2\.0, January 2004/.test(licenseText)) failures.push('LICENSE 不是完整的 Apache License 2.0');
const noticeText = fs.readFileSync(path.join(root, 'NOTICE'), 'utf8');
if (!/BlockPilotMC/.test(noticeText) || !/Copyright 2026 BlockPilotDev/.test(noticeText)) failures.push('NOTICE 缺少 BlockPilotMC 授權聲明');
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (rootPackage.license !== 'Apache-2.0') failures.push('package.json license 必須是 Apache-2.0');
for (const relative of ['apps/api/package.json', 'apps/web/package.json']) {
  const metadata = JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
  if (metadata.license !== 'Apache-2.0') failures.push(`${relative} license 必須是 Apache-2.0`);
}
for (const relative of ['README.md', 'README.zh-TW.md', 'README.zh-CN.md']) {
  const readme = fs.readFileSync(path.join(root, relative), 'utf8');
  if (!/Apache(?:%20| )2\.0/.test(readme)) failures.push(`${relative} 缺少 Apache License 2.0 標示`);
}

/** runtime 與 Server 只能保留 .keep，避免資料庫、世界或金鑰被加入版本控制。 */

/** 公開設定文件只能包含範例值，不得揭露實際秘密或內部操作資料。 */
const configurationPath = path.join(root, 'docs/CONFIGURATION.md');
const envExamplePath = path.join(root, '.env.example');
for (const [label, target] of [['docs/CONFIGURATION.md', configurationPath], ['.env.example', envExamplePath]]) {
  if (!fs.existsSync(target)) {
    failures.push(`缺少公開設定文件：${label}`);
    continue;
  }
  const text = fs.readFileSync(target, 'utf8');
  if (/CURSEFORGE_API_KEY\s*=\s*[^\s<]+/i.test(text)) failures.push(`${label} 不得包含 CurseForge API Key 值`);
  if (/ADMIN_PASSWORD\s*=\s*(?!replace-with-a-long-random-password)[^\s<]+/i.test(text)) failures.push(`${label} 含非範例管理員密碼`);
  if (/BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/i.test(text)) failures.push(`${label} 含私人金鑰`);
  if (/\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}\b/.test(text)) failures.push(`${label} 含 GitHub Token`);
}
if (fs.existsSync(configurationPath)) {
  const configuration = fs.readFileSync(configurationPath, 'utf8');
  if (!configuration.includes('不應提交到 GitHub 的內容')) failures.push('CONFIGURATION.md 缺少公開提交安全清單');
  if (configuration.includes('apps/web/src/project-links.ts')) failures.push('CONFIGURATION.md 不應包含維護者專用的專案連結修改路徑');
  if (configuration.includes('runtime/security/')) failures.push('CONFIGURATION.md 不應公開不必要的安全儲存內部路徑');
}

for (const directory of ['runtime', 'Server']) {
  const files = filesUnder(path.join(root, directory));
  for (const file of files) {
    if (path.basename(file) !== '.keep') failures.push(`執行資料不得提交：${path.relative(root, file)}`);
  }
}

/** 可註解語言必須有檔頭說明；JSON 由相鄰文件描述，不在此檢查。 */
const commentRules = [
  { extensions: new Set(['.ts', '.tsx', '.js', '.mjs', '.css']), valid: (text) => /^\s*\/\*/.test(text) },
  { extensions: new Set(['.ps1']), valid: (text) => /^\s*#/.test(text) },
];
for (const base of ['apps', 'scripts']) {
  for (const file of filesUnder(path.join(root, base))) {
    const extension = path.extname(file).toLowerCase();
    const rule = commentRules.find((item) => item.extensions.has(extension));
    if (!rule) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (!rule.valid(text)) failures.push(`缺少檔頭註解：${path.relative(root, file)}`);
  }
}

for (const relative of ['start-linux.sh', 'scripts/install-systemd.sh', 'scripts/install-ubuntu.sh']) {
  const target = path.join(root, relative);
  if (!fs.existsSync(target)) {
    failures.push(`缺少必要 Shell 檔：${relative}`);
    continue;
  }
  const text = fs.readFileSync(target, 'utf8');
  if (!/^#!\/usr\/bin\/env bash\n#/.test(text)) failures.push(`Shell 檔缺少 shebang 或檔頭註解：${relative}`);
}


/** Linux 啟動與 systemd 安裝不得再次引入已知的引號或唯讀建置問題。 */
const linuxLauncher = fs.readFileSync(path.join(root, 'start-linux.sh'), 'utf8');
const systemdInstaller = fs.readFileSync(path.join(root, 'scripts/install-systemd.sh'), 'utf8');
const systemdService = fs.readFileSync(path.join(root, 'packaging/systemd/blockpilot.service'), 'utf8');
if (linuxLauncher.includes('process.platform + \\"-\\" + process.arch')) failures.push('start-linux.sh 含錯誤的 Node.js 引號跳脫');
if (!linuxLauncher.includes("process.platform + \"-\" + process.arch")) failures.push('start-linux.sh 缺少 Linux 平台識別檢查');
if (!systemdInstaller.includes('npm ci') || !systemdInstaller.includes('npm run build')) failures.push('systemd 安裝程式必須在啟用服務前完成安裝與建置');
if (!systemdService.includes('ExecStart=@NODE_BIN@ @BLOCKPILOT_ROOT@/app.js')) failures.push('systemd 服務必須直接啟動預先建置的 app.js');
if (!systemdService.includes('@BLOCKPILOT_ROOT@/.env')) failures.push('systemd 服務必須允許保存面板網路設定');

/**
 * 公開文件與自有原始碼不得留下外部製作工具或自動生成聲明。
 * package-lock.json、圖片與二進位檔不納入文字掃描，避免雜湊或第三方 metadata 造成誤判。
 */
const scannedRoots = [
  'README.md', 'README.zh-TW.md', 'README.zh-CN.md', 'RELEASE_NOTES.md',
  'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'THIRD_PARTY_NOTICES.md',
  'docs', 'apps', 'scripts', 'packaging', 'app.js', 'start-linux.sh',
  'Start-BlockPilot.bat', 'Start-BlockPilot-EN.bat', 'Start-BlockPilot-TW.bat', 'Start-BlockPilot-ZH.bat',
];
const forbiddenMarkers = [
  new RegExp(['Chat', 'GPT'].join(''), 'i'),
  new RegExp(['Open', String.fromCharCode(65, 73)].join(''), 'i'),
  new RegExp(['Co', 'dex'].join(''), 'i'),
  new RegExp(`${String.fromCharCode(65, 73)}[- ]generated`, 'i'),
  new RegExp(`generated by ${String.fromCharCode(65, 73)}`, 'i'),
];
for (const relative of scannedRoots) {
  const target = path.join(root, relative);
  const files = fs.existsSync(target) && fs.statSync(target).isDirectory() ? filesUnder(target) : fs.existsSync(target) ? [target] : [];
  for (const file of files) {
    const extension = path.extname(file).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.zip', '.exe', '.dll', '.db', '.sqlite'].includes(extension)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const marker of forbiddenMarkers) {
      if (marker.test(text)) failures.push(`公開內容含不應出現的製作標記：${path.relative(root, file)} (${marker.source})`);
    }
  }
}

if (failures.length) {
  console.error('[source] 公開原始碼整理檢查失敗：');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('[source] 公開原始碼整理檢查通過。');
