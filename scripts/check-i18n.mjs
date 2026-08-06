/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：檢查英文介面翻譯表是否涵蓋前端原始碼中的中文 UI 字串。
 * 輸入輸出：讀取 apps/web/src/App.tsx 與 i18n.ts，成功時回傳結束碼 0；缺漏時回傳 1。
 * 維護原則：此檢查只分析字串常值，使用者資料、Minecraft 日誌與程式註解不列入翻譯要求。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSource = fs.readFileSync(path.join(root, 'apps/web/src/App.tsx'), 'utf8');
const i18nSource = fs.readFileSync(path.join(root, 'apps/web/src/i18n.ts'), 'utf8');


/**
 * TypeScript 允許物件常值重複鍵，但 tsc 會以 TS1117 阻止正式建置。
 * 逐一檢查 i18n.ts 中每個物件常值，避免新增翻譯時與既有鍵重複。
 */
const i18nAst = ts.createSourceFile('i18n.ts', i18nSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const duplicateDictionaryKeys = [];
function inspectObjectLiteral(node) {
  if (ts.isObjectLiteralExpression(node)) {
    const seen = new Map();
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = property.name;
      let key = null;
      if (ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
        key = name.text;
      } else if (ts.isIdentifier(name)) {
        key = name.text;
      }
      if (key === null) continue;
      const line = i18nAst.getLineAndCharacterOfPosition(name.getStart(i18nAst)).line + 1;
      const previous = seen.get(key);
      if (previous) duplicateDictionaryKeys.push({ key, firstLine: previous, duplicateLine: line });
      else seen.set(key, line);
    }
  }
  ts.forEachChild(node, inspectObjectLiteral);
}
inspectObjectLiteral(i18nAst);
if (duplicateDictionaryKeys.length) {
  console.error('[i18n] 發現重複的物件鍵，這會造成 TypeScript TS1117 建置失敗：');
  for (const item of duplicateDictionaryKeys) {
    console.error(`  - ${JSON.stringify(item.key)}：第 ${item.firstLine} 行與第 ${item.duplicateLine} 行`);
  }
  process.exitCode = 1;
}

// 擷取單引號、雙引號與模板字串中的中文內容；排除註解及僅供日誌分類使用的關鍵字。
const stringPattern = /(['"`])((?:\\.|(?!\1)[^\r\n])*?)\1/g;
const ignoredFragments = [
  '失敗|錯誤', '注意|警告', '啟動完成', '已綁定', '正在強制', '已送出 minecraft',
  '繁', '简', '} 建議 Java', '例如：C:\\Minecraft\\survival',
  '共  筆紀錄', '找到  個相容項目', '第 ／ 頁',
];
const candidates = new Set();
for (const match of appSource.matchAll(stringPattern)) {
  const value = match[2].replace(/\$\{[^}]+\}/g, '').trim();
  if (!/[\u3400-\u9fff]/.test(value) || /[<>]/.test(value)) continue;
  if (ignoredFragments.includes(value)) continue;
  candidates.add(value);
}

// EN 字典的鍵即是正式支援的繁中來源字串；動態句型則由 DYNAMIC_EN 處理。
const dictionaryKeys = new Set();
const dictionaryPattern = /^\s*["']([^"']*[\u3400-\u9fff][^"']*)["']\s*:/gm;
for (const match of i18nSource.matchAll(dictionaryPattern)) dictionaryKeys.add(match[1]);

/**
 * 伺服器匯入精靈屬於登入後最常使用的關鍵流程，這些文字必須有完整句子翻譯，
 * 不允許只依賴詞彙替換，避免再次出現「Untranslated text」或中英混排。
 */
const criticalExactTranslations = [
  '例如：生存主服',
  '例如：原有生存服',
  '例如：ATM10 模組服',
  '回到 Server 預設目錄',
  'Vanilla 一般伺服器',
  '其他模組服',
  '面板啟動時自動開服',
  '下載並建立',
  '安裝模組伺服器包',
  '留空時，加入面板前會自動偵測生成',
  '這是 Server 預設根目錄，請再選擇其中實際的伺服器子資料夾',
  '此資料夾目前是空的，請選擇已有核心檔案的伺服器資料夾',
];

const missingCritical = criticalExactTranslations.filter((value) => !dictionaryKeys.has(value));
if (missingCritical.length) {
  console.error('[i18n] 關鍵操作流程缺少完整英文翻譯：');
  for (const value of missingCritical) console.error(`  - ${value}`);
  process.exitCode = 1;
}

if (i18nSource.includes('Untranslated text')) {
  console.error('[i18n] 禁止使用「Untranslated text」作為使用者可見的翻譯結果。');
  process.exitCode = 1;
}

/**
 * 以 TypeScript 官方轉譯器載入真正的 translateText，驗證使用者回報的畫面文字。
 * 測試固定傳入 en，因此不需要瀏覽器的 localStorage 或 navigator 環境。
 */
const compiledI18n = ts.transpileModule(i18nSource, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const runtimeModuleUrl = `data:text/javascript;base64,${Buffer.from(compiledI18n).toString('base64')}`;
const { translateText } = await import(runtimeModuleUrl);
const runtimeCases = new Map([
  ['中文（繁體）', 'Traditional Chinese'],
  ['中文（简体）', 'Simplified Chinese'],
  ['例如：原有生存服', 'For example: Existing Survival Server'],
  ['留空時，加入面板前會自動偵測生成', 'Leave blank to detect and generate it automatically before import.'],
  ['這是 Server 預設根目錄，請再選擇其中實際的伺服器子資料夾', 'This is the default Server root. Select the actual server subdirectory inside it.'],
  ['資料夾已有 12 個項目；一鍵安裝只能使用空白資料夾', 'The directory contains 12 items. One-click installation requires an empty directory.'],
  ['可搜尋並安裝 Modrinth 的 .mrpack 模組包。', 'Search and install Modrinth .mrpack modpacks.'],
  ['找到 12,436 個模組包', '12,436 modpacks found'],
  ['第 1／1555 頁', 'Page 1 of 1555'],
  ['124.9K 次下載', '124.9K downloads'],
  ['最近 0 小時 3 分', 'Last 0 hr 3 min'],
  ['選定核心資訊', 'Selected Server Details'],
]);
for (const [source, expected] of runtimeCases) {
  const actual = translateText(source, 'en');
  if (actual !== expected) {
    console.error(`[i18n] 執行階段翻譯不符：${source}\n  預期：${expected}\n  實際：${actual}`);
    process.exitCode = 1;
  }
}

const missing = [...candidates].filter((value) => {
  if (dictionaryKeys.has(value)) return false;
  // 含動態值的句子可由詞彙表及 DOM 最終防漏機制處理，但仍要求至少有一個完整固定片段。
  return ![...dictionaryKeys].some((key) => key.length >= 2 && value.includes(key));
});

if (missing.length) {
  console.error('[i18n] 發現可能尚未加入英文翻譯的 UI 字串：');
  for (const value of missing.sort()) console.error(`  - ${value}`);
  process.exitCode = 1;
} else if (!process.exitCode) {
  console.log(`[i18n] 檢查完成：${candidates.size} 個中文 UI 字串均有翻譯覆蓋。`);
}
