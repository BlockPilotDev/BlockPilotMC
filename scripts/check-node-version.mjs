/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此工具腳本用於安裝、檢查、封裝或維護工作。
 * 維護原則：命令副作用、檔案修改範圍與失敗處理必須以註解標示。
 */

const major = Number.parseInt(process.versions.node.split('.')[0] ?? '', 10);

if (!Number.isInteger(major) || major < 22 || major >= 27) {
  console.error(`BlockPilot requires Node.js 22–26. Detected: ${process.version}`);
  console.error('For production, use Node.js 22 or 24 LTS.');
  process.exit(1);
}

console.log(`BlockPilot: Node.js ${process.version} is supported.`);
