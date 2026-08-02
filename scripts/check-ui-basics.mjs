/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：檢查 BlockGrid 介面的關鍵可用性、品牌結構與無障礙防退步標記。
 * 輸入輸出：讀取前端 React 與 CSS 原始碼；全部條件存在時結束碼為 0。
 * 維護原則：此腳本只檢查架構性保護，不取代瀏覽器中的人工視覺測試。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSource = fs.readFileSync(path.join(root, 'apps/web/src/App.tsx'), 'utf8');
const styleSource = fs.readFileSync(path.join(root, 'apps/web/src/styles.css'), 'utf8');
const projectLinksSource = fs.readFileSync(path.join(root, 'apps/web/src/project-links.ts'), 'utf8');

/** 每個條件都對應曾出現過或很容易再次發生的介面退步。 */
const checks = [
  ['背景分頁暫停輪詢', appSource.includes('function useVisiblePolling') && appSource.includes("document.visibilityState !== 'visible'")],
  ['通知面板可按 Escape 關閉', appSource.includes("if (event.key === 'Escape') setNotificationOpen(false)")],
  ['通知按鈕具有展開狀態', appSource.includes('aria-controls="blockpilot-notification-center"') && appSource.includes('aria-expanded={notificationOpen}')],
  ['通知按鈕位於狀態列且不遮擋 NODE ONLINE', appSource.includes('className="workspace-actions"') && appSource.includes('className="node-status"') && styleSource.includes('.notification-trigger {') && styleSource.includes('position: relative;')],
  ['側欄目前頁面具有 aria-current', appSource.includes("aria-current={view === 'dashboard' ? 'page' : undefined}")],
  ['鍵盤焦點樣式', styleSource.includes(':focus-visible') && styleSource.includes('outline: 2px solid var(--control-blue)')],
  ['減少動態效果偏好', styleSource.includes('@media (prefers-reduced-motion: reduce)')],
  ['長表格固定表頭', styleSource.includes('.table-card thead th') && styleSource.includes('position: sticky')],
  ['長精靈操作列固定可見', styleSource.includes('display: flex;') && styleSource.includes('flex: 0 0 auto;') && styleSource.includes('bottom: auto;')],
  ['新增伺服器來源軌為直列', styleSource.includes('grid-template-columns: 1fr;') && /source modes use one item per row/i.test(styleSource)],
  ['側欄狀態文字高對比', /raise contrast for LOCAL API/i.test(styleSource) && styleSource.includes('#e3ece6')],
  ['行動裝置安全區', styleSource.includes('env(safe-area-inset-bottom)')],
  ['主控台工具列高對比', appSource.includes('console-connection ${connected') && styleSource.includes(".console-toolbar > span") && styleSource.includes('.console-connection.is-connected')],
  ['BlockGrid 模組導覽', appSource.includes('className="nav-index">01') && styleSource.includes('.nav-index')],
  ['登入頁左右工作台', appSource.includes('className="login-identity"') && styleSource.includes('.login-rack')],
  ['新增伺服器側邊來源軌', appSource.includes('className="wizard-workbench"') && styleSource.includes('.wizard-rail')],
  ['設定頁包含背景與網路設定', appSource.includes('function SettingsPage') && appSource.includes('/api/settings/appearance/background') && appSource.includes('/api/settings/network')],
  ['背景選擇只預覽並等待明確儲存', appSource.includes('pendingBackgroundFile') && appSource.includes('新背景預覽（尚未儲存）') && appSource.includes('選擇圖片後只會在此頁預覽')],
  ['官方專案連結由原始碼集中管理', projectLinksSource.includes('PROJECT_LINKS') && !appSource.includes('<h2>專案連結</h2>')],
  ['關於頁與第 07 導覽', appSource.includes('function AboutPage') && appSource.includes('className="nav-index">07')],
  ['自訂背景維持可讀性遮罩', styleSource.includes('--panel-background-image') && styleSource.includes('--panel-background-opacity')],
  ['自訂背景覆寫 BlockGrid 的隱藏圖層', styleSource.includes("[data-ui='block-grid'][data-panel-background='custom'] body::before") && styleSource.includes('background: transparent var(--panel-background-image)') && styleSource.includes('z-index: 0;')],
  ['遊戲設定布林值使用高對比滑動開關', appSource.includes('className="property-toggle"') && appSource.includes('role="switch"') && styleSource.includes('background: #737d78 !important') && styleSource.includes('background: #2f9e44 !important') && styleSource.includes('.property-boolean input.property-toggle:checked::before')],
  ['伺服器卡片不公開本機路徑', !appSource.includes('className="mono truncate">{item.directory}') && appSource.includes('className="instance-header"') && appSource.includes('<p className="mono">{item.directory}</p>')],
];

const failed = checks.filter(([, passed]) => !passed);
if (failed.length) {
  console.error('[ui] 發現 BlockGrid 介面保護缺漏：');
  for (const [name] of failed) console.error(`  - ${name}`);
  process.exitCode = 1;
} else {
  console.log(`[ui] 檢查完成：${checks.length} 項介面與無障礙保護均存在。`);
}
