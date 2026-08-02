/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：在成功完成 Vite 建置後寫入版本戳記，讓正式啟動器判斷前端是否需要重建。
 * 維護原則：戳記只在 dist 已存在時建立，版本來源固定讀取根目錄 package.json。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageMetadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const webDist = path.join(root, 'apps', 'web', 'dist');
const indexFile = path.join(webDist, 'index.html');

if (!fs.existsSync(indexFile)) {
  throw new Error(`找不到前端建置產物：${indexFile}`);
}

fs.writeFileSync(path.join(webDist, '.blockpilot-build'), `${packageMetadata.version}\n`, 'utf8');
console.log(`[BlockPilot] Frontend build stamp: ${packageMetadata.version}`);
