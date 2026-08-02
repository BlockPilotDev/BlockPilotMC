/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此工具腳本用於安裝、檢查、封裝或維護工作。
 * 維護原則：命令副作用、檔案修改範圍與失敗處理必須以註解標示。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageMetadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(packageMetadata.version);
const releaseRoot = path.join(root, 'release');
const output = path.join(releaseRoot, `BlockPilot_Minecraft_Panel_v${version}`);

function copy(source, target) {
  if (!fs.existsSync(source)) return;
  fs.cpSync(source, target, { recursive: true, force: true, dereference: true });
}
function ensureEmpty(directory) {
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
}
function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const apiDist = path.join(root, 'apps', 'api', 'dist');
const webDist = path.join(root, 'apps', 'web', 'dist');
const modules = path.join(root, 'node_modules');
for (const required of [apiDist, webDist, modules]) {
  if (!fs.existsSync(required)) throw new Error(`缺少 ${required}，請先執行 npm install 與 npm run build。`);
}
if (process.platform !== 'win32') {
  throw new Error('package:windows 必須在 Windows 執行，才能把正確的 node.exe 複製成 node_app.exe。');
}

ensureEmpty(output);
copy(apiDist, path.join(output, 'app', 'api', 'dist'));
copy(webDist, path.join(output, 'web'));
// 發行包只有預先建置的 web 內容；版本戳記可避免啟動器誤判後嘗試存取不存在的前端原始碼。
fs.writeFileSync(path.join(output, 'web', '.blockpilot-build'), `${version}\n`, 'utf8');
copy(modules, path.join(output, 'node_modules'));
copy(path.join(root, 'app.js'), path.join(output, 'app.js'));
fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify({
  name: 'blockpilot-runtime',
  version,
  private: true,
  type: 'module',
  license: 'Apache-2.0',
}, null, 2) + '\n', 'utf8');
copy(path.join(root, '.env.example'), path.join(output, '.env.example'));
copy(path.join(root, 'LICENSE'), path.join(output, 'LICENSE'));
copy(path.join(root, 'NOTICE'), path.join(output, 'NOTICE'));
copy(path.join(root, 'THIRD_PARTY_NOTICES.md'), path.join(output, 'THIRD_PARTY_NOTICES.md'));
// 發行包保留三語 README，避免維護另一份容易過期的 Windows 專用說明。
copy(path.join(root, 'README.zh-TW.md'), path.join(output, 'README.md'));
copy(path.join(root, 'README.md'), path.join(output, 'README.en.md'));
copy(path.join(root, 'README.zh-CN.md'), path.join(output, 'README.zh-CN.md'));
copy(path.join(root, 'RELEASE_NOTES.md'), path.join(output, 'RELEASE_NOTES.md'));
fs.copyFileSync(process.execPath, path.join(output, 'node_app.exe'));
fs.mkdirSync(path.join(output, 'runtime'), { recursive: true });
fs.mkdirSync(path.join(output, 'Server'), { recursive: true });
fs.writeFileSync(path.join(output, 'runtime', '.keep'), '');
fs.writeFileSync(path.join(output, 'Server', '.keep'), '');
fs.writeFileSync(path.join(output, 'START.txt'), [
  `BlockPilot Minecraft Panel v${version}`, 
  '',
  '請在此資料夾開啟 PowerShell 或 CMD，執行：',
  'start node_app.exe app.js',
  '',
  '控制台：http://127.0.0.1:8787',
  '停止方式：回到控制台按 Ctrl+C',
].join('\r\n'));
fs.writeFileSync(path.join(output, 'RUNTIME_SHA256.txt'), `${sha256(path.join(output, 'node_app.exe'))}  node_app.exe\r\n`);

console.log(`\n[BlockPilot] 發行包已建立：\n${output}`);
console.log('[BlockPilot] 發行包內沒有任何 .cmd 檔案。');
console.log('[BlockPilot] 啟動：start node_app.exe app.js');
