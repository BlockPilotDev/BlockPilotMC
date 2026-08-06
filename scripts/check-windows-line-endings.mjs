/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：檢查 Windows 指令檔的換行與編碼，避免 cmd.exe 或 Windows PowerShell 5.1 錯誤解析中文內容。
 * 維護原則：BAT/CMD 必須為 UTF-8 無 BOM + CRLF；含中文的 PS1 必須為 UTF-8 BOM + CRLF。
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const targets = [];

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if ([".git", "node_modules", "runtime", "Server"].includes(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collect(absolute);
      continue;
    }
    if (/\.(?:bat|cmd|ps1)$/i.test(entry.name)) targets.push(absolute);
  }
}

function hasUtf8Bom(data) {
  return data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
}

function containsNonAscii(data) {
  const start = hasUtf8Bom(data) ? 3 : 0;
  for (let index = start; index < data.length; index += 1) {
    if (data[index] >= 0x80) return true;
  }
  return false;
}

function hasOnlyCrlf(data) {
  for (let index = 0; index < data.length; index += 1) {
    if (data[index] === 0x0a && (index === 0 || data[index - 1] !== 0x0d)) return false;
    if (data[index] === 0x0d && (index + 1 >= data.length || data[index + 1] !== 0x0a)) return false;
  }
  return true;
}

await collect(root);

const failures = [];
for (const file of targets) {
  const data = await readFile(file);
  const relative = path.relative(root, file);
  const extension = path.extname(file).toLowerCase();

  if (!hasOnlyCrlf(data)) failures.push(`${relative} must use CRLF line endings`);

  if (extension === ".bat" || extension === ".cmd") {
    if (hasUtf8Bom(data)) failures.push(`${relative} must be UTF-8 without BOM so @echo off is parsed correctly`);
  }

  if (extension === ".ps1" && containsNonAscii(data) && !hasUtf8Bom(data)) {
    failures.push(`${relative} contains non-ASCII text and must include a UTF-8 BOM for Windows PowerShell 5.1`);
  }
}

if (failures.length > 0) {
  console.error("Windows script encoding check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Windows script encoding: ${targets.length} files passed.`);
