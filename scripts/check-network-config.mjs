/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：檢查區域網路存取、Origin 驗證、面板連線設定與管理員密碼啟動規則是否仍存在。
 * 維護原則：這是原始碼層級的防退步檢查，不會開啟防火牆或修改使用者網路設定。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

const sources = {
  network: read('apps/api/src/network-access.ts'),
  config: read('apps/api/src/config.ts'),
  index: read('apps/api/src/index.ts'),
  routes: read('apps/api/src/routes.ts'),
  database: read('apps/api/src/db.ts'),
  panelSettings: read('apps/api/src/panel-settings.ts'),
  app: read('apps/web/src/App.tsx'),
  types: read('apps/web/src/types.ts'),
  env: read('.env.example'),
};

const checks = [
  ['LAN IPv4 discovery', sources.network.includes('localIpv4Addresses')],
  ['restricted dynamic CORS origin validation', sources.index.includes('isAllowedCorsOrigin') && sources.network.includes('trustedHosts')],
  ['multiple WEB_ORIGINS support', sources.config.includes('WEB_ORIGINS') && sources.env.includes('WEB_ORIGINS=')],
  ['HOST=0.0.0.0 example', sources.env.includes('HOST=0.0.0.0')],
  ['dashboard LAN access data', sources.routes.includes('lanAccessUrl') && sources.types.includes('lanAccessUrl: string | null')],
  ['dashboard copyable LAN URL', sources.app.includes('copyLanUrl') && sources.app.includes('複製 LAN 網址')],
  ['login throttling', sources.routes.includes('LOGIN_MAX_FAILURES') && sources.routes.includes('AUTH_RATE_LIMITED')],
  ['existing admin password preservation', sources.database.includes('existing admin account preserved') && !sources.database.includes('synchronized admin credentials from .env')],
  ['secure first-run admin password requirement', sources.database.includes('尚未設定安全的初始管理員密碼') && sources.config.includes("adminPassword: process.env.ADMIN_PASSWORD?.trim() ?? ''")],
  ['API no-store security headers', sources.index.includes("Cache-Control', 'no-store") && sources.index.includes('X-Content-Type-Options')],
  ['public panel settings endpoint', sources.routes.includes("app.get('/api/public/settings'") && sources.panelSettings.includes('readPublicPanelSettings')],
  ['admin network settings endpoint', sources.routes.includes("app.put('/api/settings/network'") && sources.panelSettings.includes('updateNetworkSettings')],
  ['PORT and bind IP validation', sources.routes.includes('.min(1).max(65535)') && sources.panelSettings.includes('net.isIP(bindIp)')],
  ['background upload signature validation', sources.routes.includes('validSignature') && sources.routes.includes('fileSize: 10 * 1024 * 1024')],
  ['network settings UI', sources.app.includes('面板連接端口 PORT') && sources.app.includes('面板綁定 IP')],
];

const failed = checks.filter(([, passed]) => !passed);
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}`);
if (failed.length) {
  console.error(`\nBlockPilot network checks failed: ${failed.length}`);
  process.exit(1);
}
console.log(`\nBlockPilot network checks passed: ${checks.length}`);
